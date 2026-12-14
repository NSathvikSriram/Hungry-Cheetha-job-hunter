// Offline checks for the AI module: streaming, schema validation, one retry, scoring. No network or keys needed.
import assert from 'node:assert/strict';
import { extractProfile, validateProfile, parseJsonLoose } from '../src/ai.js';
import { SAMPLES, scoreSample } from '../src/evalset.js';

const enc = new TextEncoder();
const stream = chunks => new Response(new ReadableStream({ start(c) { chunks.forEach(x => c.enqueue(enc.encode(x))); c.close(); } }), { status: 200 });
const ev = o => `data: ${JSON.stringify(o)}\n\n`;
const gemini = (...t) => stream([...t.map(x => ev({ candidates: [{ content: { parts: [{ text: x }] } }] })), ev({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 40 } })]);
const claude = (...t) => stream([ev({ type: 'message_start', message: { usage: { input_tokens: 90 } } }),
  ...t.map(x => ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: x } })), ev({ type: 'message_delta', usage: { output_tokens: 30 } }), ev({ type: 'message_stop' })]);

const good = '{"roles":["Java Developer"],"skills":["Java","Kafka"],"years":6,"location":"Hyderabad"}';
const bad = '{"roles":"Java Developer","skills":["Java"],"years":"six"}';

// validation
assert.deepEqual(validateProfile(JSON.parse(good)), []);
const errs = validateProfile(JSON.parse(bad));
assert.ok(errs.some(e => e.includes('roles')) && errs.some(e => e.includes('years')) && errs.some(e => e.includes('location')), errs.join('|'));
assert.deepEqual(parseJsonLoose('```json\n' + good + '\n```'), JSON.parse(good));
assert.ok(validateProfile({ ...JSON.parse(good), extra: 1 }).some(e => e.includes('unexpected')));

// Gemini: streams, valid first try
let calls = [];
globalThis.fetch = async (url, init) => { calls.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return gemini(good.slice(0, 30), good.slice(30)); };
let seen = [];
let r = await extractProfile('resume', { provider: 'gemini', model: 'm', key: 'k' }, { onToken: (p, full) => seen.push(full) });
assert.ok(r.ok && r.validFirstTry && r.attempts === 1 && seen.length === 2 && seen.at(-1) === good, 'streams in pieces');
assert.equal(r.usage.input, 100); assert.equal(calls.length, 1);
assert.ok(calls[0].url.includes(':streamGenerateContent?alt=sse'));
assert.equal(calls[0].headers['x-goog-api-key'], 'k');

// Claude: streams, valid first try, sends the browser-access header
calls = [];
globalThis.fetch = async (url, init) => { calls.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return claude(good.slice(0, 25), good.slice(25)); };
r = await extractProfile('resume', { provider: 'claude', model: 'claude-haiku-5-5', key: 'sk' });
assert.ok(r.ok && r.validFirstTry && r.usage.input === 90 && r.usage.output === 30);
assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
assert.equal(calls[0].headers['anthropic-dangerous-direct-browser-access'], 'true');
assert.equal(calls[0].body.stream, true);

// bad reply → exactly ONE retry that carries the validation error → good
for (const mk of [gemini, claude]) {
  calls = []; let n = 0;
  globalThis.fetch = async (url, init) => { calls.push(JSON.parse(init.body)); return mk(n++ === 0 ? bad : good); };
  r = await extractProfile('resume', { provider: mk === gemini ? 'gemini' : 'claude', model: 'm', key: 'k' });
  assert.ok(r.ok && !r.validFirstTry && r.attempts === 2 && calls.length === 2);
  const last = (calls[1].contents ? calls[1].contents.at(-1).parts[0].text : calls[1].messages.at(-1).content);
  assert.ok(/invalid/.test(last) && /roles/.test(last) && /years/.test(last), last);
}

// invalid twice → gives up after exactly one retry
calls = [];
globalThis.fetch = async () => { calls.push(1); return claude(bad); };
r = await extractProfile('resume', { provider: 'claude', model: 'm', key: 'k' });
assert.ok(!r.ok && r.attempts === 2 && calls.length === 2 && r.errors.length);

// HTTP / key problems are readable
globalThis.fetch = async () => new Response('{"error":"bad key"}', { status: 401 });
await assert.rejects(() => extractProfile('r', { provider: 'gemini', model: 'x', key: 'k' }), /HTTP 401.*API key/);
await assert.rejects(() => extractProfile('r', { provider: 'claude', model: 'x', key: '' }), /Anthropic API key/);

// scoring: the expected answer scores as success; an empty answer fails
for (const s of SAMPLES) {
  const perfect = { roles: s.expect.roles, skills: s.expect.skills, experience: s.expect.years, location: s.expect.location };
  assert.ok(scoreSample(perfect, s.expect).success, s.id);
  assert.ok(!scoreSample({ roles: [], skills: [], experience: null, location: '' }, s.expect).success, s.id);
}
console.log('ai.test: all checks passed');
