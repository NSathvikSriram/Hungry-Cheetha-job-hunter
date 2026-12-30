// Offline checks for the agent: tools, teaching errors, the multi-call loop with growing history. No network or keys.
import assert from 'node:assert/strict';
import { calculate, createTools, runTool } from '../src/tools.js';
import { runAgent, runToMarkdown } from '../src/agent.js';

console.log = () => {};   // keep the agent's console logging out of the test output
const pass = msg => process.stdout.write(msg + '\n');

// ---- calculator
assert.equal(calculate('(72+85+64)/3'), 73.666667);
assert.equal(calculate('2^10'), 1024); assert.equal(calculate('2**3**2'), 512);
assert.equal(calculate('avg(82,76,71)'), 76.333333); assert.equal(calculate('-3+5*2'), 7);
for (const bad of ['', '2+', 'foo(1)', '1/0', 'process.exit()', '2 + abc']) assert.throws(() => calculate(bad), Error, bad);
assert.throws(() => calculate('1/0'), /division by zero/);

// ---- tools give teaching errors
const makeTools = () => {
  const jobs = [
    { id: 'a1', title: 'Java Developer', company: 'Acme', location: 'Hyderabad', platform: 'linkedin', via: 'LinkedIn', postedAt: Date.now() - 3 * 3600e3 },
    { id: 'b2', title: 'Backend Engineer', company: 'Globex', location: 'Pune', platform: 'foundit', via: 'Foundit', postedAt: Date.now() - 5 * 3600e3 }];
  const saved = [];
  const t = createTools({
    getProfile: () => ({ roles: ['Java Developer'], skills: ['Java', 'Kafka'], experience: 6, location: 'Hyderabad' }),
    search: async () => ({ jobs, platforms: { linkedin: '2 jobs', naukri: 'unavailable: blocked' } }),
    score: j => ({ percent: j.id === 'a1' ? 90 : 60, matched: ['Java'], expFit: 'fit' }),
    saveJob: async j => (saved.includes(j.id) ? 'already' : (saved.push(j.id), 'saved'))
  });
  return { ...t, saved };
};
const { tools: T, saved } = makeTools();
let r = await runTool(T, 'nope', {});
assert.ok(!r.ok && /Unknown tool "nope"\. Available tools: get_profile, search_jobs/.test(r.content.error));
r = await runTool(T, 'search_jobs', { hours: 'today' });
assert.ok(!r.ok && /missing required argument "role"/.test(r.content.error) && /"hours" must be a number, you sent "today"/.test(r.content.error));
r = await runTool(T, 'search_jobs', { role: 'x', hours: 9999 });
assert.ok(!r.ok && /at most 720/.test(r.content.error));
r = await runTool(T, 'save_job', { job_ids: ['J1'] });
assert.ok(!r.ok && /No search has run yet — call search_jobs first/.test(r.content.error));
r = await runTool(T, 'rank_jobs', {});
assert.ok(!r.ok && /call search_jobs first/.test(r.content.error));
r = await runTool(T, 'calculate', { expression: '1/0' });
assert.ok(!r.ok && /division by zero/.test(r.content.error));

// ---- happy path through the tools
r = await runTool(T, 'search_jobs', { role: 'Java Developer', hours: 24 });
assert.ok(r.ok && r.content.found === 2 && r.content.jobs[0].id === 'J1' && r.content.jobs[0].posted_hours_ago === 3);
r = await runTool(T, 'rank_jobs', { top_n: 2 });
assert.deepEqual(r.content.ranked.map(x => x.id), ['J1', 'J2']);
r = await runTool(T, 'save_job', { job_ids: ['J9'] });
assert.ok(!r.ok && /Valid ids from your last search: J1, J2/.test(r.content.error));
r = await runTool(T, 'save_job', { job_ids: ['j1'] });
assert.ok(r.ok && r.content.saved_count === 1); assert.deepEqual(saved, ['a1']);

// ---- list / remove saved jobs
{
  let store = [{ id: 'x1', title: 'Data Engineer', company: 'Initech', status: 'Saved', platform: 'linkedin' }, { id: 'x2', title: 'Analyst', company: 'Hooli', status: 'Applied', platform: 'foundit' }];
  const t = createTools({ getProfile: () => ({}), search: async () => ({ jobs: [], platforms: {} }), score: () => ({}), saveJob: async () => 'saved',
    listSaved: () => store, removeSaved: async id => { const n = store.length; store = store.filter(s => s.id !== id); return store.length < n ? 'removed' : 'not saved'; } });
  let q = await runTool(t.tools, 'remove_saved_job', { job_ids: ['S1'] });
  assert.ok(!q.ok && /call list_saved_jobs first/i.test(q.content.error));
  q = await runTool(t.tools, 'list_saved_jobs', {});
  assert.deepEqual(q.content.jobs.map(j => j.id + ':' + j.status), ['S1:Saved', 'S2:Applied']);
  q = await runTool(t.tools, 'remove_saved_job', { job_ids: ['S9'] });
  assert.ok(!q.ok && /Saved ids: S1, S2/.test(q.content.error));
  q = await runTool(t.tools, 'remove_saved_job', { job_ids: ['s1'] });
  assert.ok(q.ok && q.content.removed_count === 1 && store.length === 1 && store[0].id === 'x2');
  q = await runTool(t.tools, 'list_saved_jobs', {});
  q = await runTool(t.tools, 'remove_saved_job', { job_ids: ['all'] });
  assert.ok(q.ok && store.length === 0);
  q = await runTool(t.tools, 'list_saved_jobs', {});
  assert.equal(q.content.count, 0);
  q = await runTool(t.tools, 'remove_saved_job', { job_ids: [] });
  assert.ok(!q.ok && /job_ids is empty/.test(q.content.error));
}

// ---- the agent loop with a scripted Gemini: 4 LLM calls, history grows every time, one bad call is repaired
const fresh = () => createTools({
  getProfile: () => ({ roles: ['Java Developer'], skills: ['Java'], experience: 6, location: 'Hyderabad' }),
  search: async () => ({ jobs: [{ id: 'a1', title: 'Java Developer', company: 'Acme', platform: 'linkedin', via: 'LinkedIn', postedAt: Date.now() }], platforms: { linkedin: '1 job' } }),
  score: () => ({ percent: 88, matched: ['Java'], expFit: 'fit' }), saveJob: async () => 'saved' });
const script = [
  { parts: [{ functionCall: { name: 'get_profile', args: {} } }] },
  { parts: [{ text: 'Searching.' }, { functionCall: { name: 'search_jobs', args: { role: 'Java Developer', hours: 'one day' } } }] },
  { parts: [{ functionCall: { name: 'search_jobs', args: { role: 'Java Developer', hours: 24 } } }] },
  { parts: [{ text: 'Top job: Java Developer at Acme (88% match).' }] }];
let n = 0; const seenBodies = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body); seenBodies.push(body);
  return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', ...script[n++] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 } }), { status: 200 });
};
const steps = [];
const run = await runAgent('find me a job', { provider: 'gemini', model: 'm', key: 'k', tools: fresh().tools }, { onStep: s => steps.push(s.type) });
assert.ok(run.ok && run.rounds === 4 && /Acme/.test(run.answer));
assert.deepEqual(seenBodies.map(b => b.contents.length), [1, 3, 5, 7], 'history grows with every LLM call');
assert.equal(seenBodies[0].tools[0].functionDeclarations.length, 7);
assert.equal(seenBodies[0].tools[0].functionDeclarations[1].parameters.type, 'OBJECT');
const fr = seenBodies[2].contents.at(-1).parts[0].functionResponse;
assert.equal(fr.name, 'search_jobs'); assert.ok(/must be a number/.test(fr.response.error), 'the error went back to the model');
assert.equal(steps.filter(t => t === 'tool_call').length, 3);
const md = runToMarkdown(run, { provider: 'gemini', model: 'm' });
assert.ok(/Tools used: get_profile, search_jobs/.test(md) && /Round 4/.test(md) && /ERROR/.test(md));

// ---- Claude native tool use
let c = 0; const claudeBodies = [];
globalThis.fetch = async (url, init) => {
  claudeBodies.push(JSON.parse(init.body));
  const out = [[{ type: 'tool_use', id: 'tu_1', name: 'get_profile', input: {} }], [{ type: 'text', text: 'Your role is Java Developer.' }]][c++];
  return new Response(JSON.stringify({ content: out, usage: { input_tokens: 40, output_tokens: 8 } }), { status: 200 });
};
const run2 = await runAgent('who am i', { provider: 'claude', model: 'claude-haiku-5-5', key: 'k', tools: fresh().tools }, {});
assert.ok(run2.ok && run2.rounds === 2);
assert.equal(claudeBodies[1].messages.length, 3);
assert.equal(claudeBodies[1].messages[2].content[0].type, 'tool_result');
assert.equal(claudeBodies[1].messages[2].content[0].tool_use_id, 'tu_1');
assert.equal(claudeBodies[0].tools[0].input_schema.type, 'object');

// ---- follow-up: the SAME history array continues the chat, so the model sees the whole earlier conversation
const hist = [];
let k = 0; const fb = [];
const fscript = [
  { parts: [{ functionCall: { name: 'get_profile', args: {} } }] },
  { parts: [{ text: 'Your role is Java Developer.' }] },
  { parts: [{ text: 'Same role, as I said.' }] }];
globalThis.fetch = async (u, init) => { fb.push(JSON.parse(init.body)); return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', ...fscript[k++] } }] }), { status: 200 }); };
const ft = fresh().tools;
await runAgent('who am I?', { provider: 'gemini', model: 'm', key: 'k', tools: ft, history: hist }, {});
const lenAfterFirst = hist.length;
await runAgent('and what was my role again?', { provider: 'gemini', model: 'm', key: 'k', tools: ft, history: hist }, {});
assert.equal(lenAfterFirst, 4);   // user, model(call), tool result, model(answer)
assert.equal(fb[2].contents.length, 5, 'follow-up sends the earlier chat plus the new question');
assert.equal(fb[2].contents[0].parts[0].text, 'who am I?');
assert.equal(hist.length, 6);

// a run that fails midway must not corrupt the chat
const before = hist.length;
globalThis.fetch = async () => new Response('{"error":"x"}', { status: 500 });
await assert.rejects(() => runAgent('this will fail', { provider: 'gemini', model: 'm', key: 'k', tools: ft, history: hist }, {}), /HTTP 500/);
assert.equal(hist.length, before, 'history rolled back after the failure');

// ---- out of rounds: one final call with tools switched off gives a real answer, and the chat stays valid
{
  let m = 0; const bodies = [];
  globalThis.fetch = async (u, init) => {
    const b = JSON.parse(init.body); bodies.push(b);
    const parts = b.tools ? [{ functionCall: { name: 'get_profile', args: {} } }] : [{ text: 'Here is what I found so far.' }];
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts } }] }), { status: 200 });
  };
  const h = [];
  const r4 = await runAgent('too long', { provider: 'gemini', model: 'm', key: 'k', tools: fresh().tools, maxIterations: 3, history: h }, {});
  assert.ok(r4.ok && /found so far/.test(r4.answer) && r4.rounds === 4);
  assert.equal(bodies.length, 4); assert.ok(!bodies[3].tools, 'the last call has no tools');
  assert.ok(bodies[3].contents.at(-1).parts.some(p => /used all 3 tool rounds/.test(p.text || '')));
}

// ---- save several jobs in one call
{
  const done = [];
  const t = createTools({ getProfile: () => ({}), search: async () => ({ jobs: [{ id: 'p', title: 'A', company: 'X', platform: 'linkedin' }, { id: 'q', title: 'B', company: 'Y', platform: 'linkedin' }], platforms: {} }),
    score: () => ({}), saveJob: async j => { done.push(j.id); return 'saved'; }, listSaved: () => [], removeSaved: async () => 'removed' });
  await runTool(t.tools, 'search_jobs', { role: 'x' });
  let q = await runTool(t.tools, 'save_job', { job_ids: ['J1', 'J9'] });
  assert.ok(!q.ok && done.length === 0, 'nothing is saved if any id is wrong');
  q = await runTool(t.tools, 'save_job', { job_ids: ['J1', 'J2'] });
  assert.ok(q.ok && q.content.saved_count === 2 && done.join() === 'p,q');
}

// ---- the loop cannot run forever
globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'get_profile', args: {} } }] } }] }), { status: 200 });
const run3 = await runAgent('loop', { provider: 'gemini', model: 'm', key: 'k', tools: fresh().tools, maxIterations: 3 }, {});
assert.ok(!run3.ok && run3.rounds === 3 && /Stopped after 3 rounds/.test(run3.answer));

// ---- HTTP errors surface readably
globalThis.fetch = async () => new Response('{"error":"bad"}', { status: 401 });
await assert.rejects(() => runAgent('x', { provider: 'gemini', model: 'm', key: 'k', tools: fresh().tools }, {}), /HTTP 401.*API key/);
pass('agent.test: all checks passed');
