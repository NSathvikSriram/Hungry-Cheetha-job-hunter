// The agent loop: call the LLM, run the tool it asks for, send the result back, repeat until it answers.
// Every LLM call carries the WHOLE history: query → reply → tool call → tool result → reply → … → answer.
// Uses each provider's native tool-calling format (Gemini functionDeclarations / Claude tools).
import { runTool } from './tools.js';

const SYSTEM = () => `You are the job-hunting agent inside the "Hungry cheetha" Chrome extension.
You help the user find and shortlist jobs using TOOLS. You cannot see live job postings yourself — never invent jobs,
companies or numbers; get them from tools. Do any arithmetic with the calculate tool.
Plan briefly, call one tool at a time, read each result, then decide the next step.
Be efficient: save_job and remove_saved_job accept several ids in ONE call, and you may request several independent tool calls in the same turn.
Only call save_job or remove_saved_job when the user explicitly asked you to save or remove something (call list_saved_jobs first to get ids before removing).
If a tool returns an error, read it, fix your arguments and try again.
When you have what you need, reply with a short final answer (no tool call) that names the jobs, companies and match percentages you found.
The conversation may continue over several user messages; job ids (J1, J2…) from earlier searches stay valid, so use them for follow-ups instead of searching again.
Today is ${new Date().toDateString()}.`;

const log = (...a) => console.log('%c[Agent]', 'color:#d9791c;font-weight:bold', ...a);

// ---------------------------------------------------------------- provider adapters
const upper = s => (Array.isArray(s) ? s.map(upper) : s && typeof s === 'object'
  ? Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === 'type' && typeof v === 'string' ? v.toUpperCase() : upper(v)])) : s);

async function post(url, headers, body, signal, who) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  if (!res.ok) {
    let detail = ''; try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
    throw new Error(`${who} returned HTTP ${res.status}.${[400, 401, 403].includes(res.status) ? ' Check your API key and model id.' : ''} ${detail}`.trim());
  }
  return res.json();
}

async function callGemini({ model, key, messages, tools, signal }) {
  if (!key) throw new Error('Add your Gemini API key first.');
  const contents = messages.map(m => {
    if (m.role === 'user') return { role: 'user', parts: [{ text: m.text }] };
    if (m.role === 'assistant') return m.raw;   // sent back exactly as received (keeps any thought signatures)
    return { role: 'user', parts: [...m.results.map(r => ({ functionResponse: { ...(r.hasId ? { id: r.id } : {}), name: r.name, response: r.ok ? { result: r.content } : r.content } })), ...(m.note ? [{ text: m.note }] : [])] };
  });
  const data = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { 'x-goog-api-key': key },
    { systemInstruction: { parts: [{ text: SYSTEM() }] }, contents, ...(tools.length ? { tools: [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, parameters: upper(t.parameters) })) }] } : {}), generationConfig: { temperature: 0 } },
    signal, 'Gemini');
  const cand = data.candidates?.[0];
  if (!cand?.content?.parts?.length) throw new Error(`Gemini returned no content${cand?.finishReason ? ` (finish reason: ${cand.finishReason})` : ''}${data.promptFeedback?.blockReason ? ` — blocked: ${data.promptFeedback.blockReason}` : ''}.`);
  const parts = cand.content.parts;
  return {
    text: parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim(),
    calls: parts.filter(p => p.functionCall).map((p, i) => ({ id: p.functionCall.id || `call_${i + 1}`, hasId: Boolean(p.functionCall.id), name: p.functionCall.name, args: p.functionCall.args || {} })),
    raw: { role: 'model', parts },
    usage: { input: data.usageMetadata?.promptTokenCount || 0, output: data.usageMetadata?.candidatesTokenCount || 0 }
  };
}

async function callClaude({ model, key, messages, tools, signal }) {
  if (!key) throw new Error('Add your Anthropic API key first.');
  const msgs = messages.map(m => {
    if (m.role === 'user') return { role: 'user', content: m.text };
    if (m.role === 'assistant') return { role: 'assistant', content: m.raw.content };
    return { role: 'user', content: [...m.results.map(r => ({ type: 'tool_result', tool_use_id: r.id, content: JSON.stringify(r.content), is_error: !r.ok })), ...(m.note ? [{ type: 'text', text: m.note }] : [])] };
  });
  const data = await post('https://api.anthropic.com/v1/messages',
    { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    { model, max_tokens: 1500, temperature: 0, system: SYSTEM(), messages: msgs, ...(tools.length ? { tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}) },
    signal, 'Claude');
  const blocks = data.content || [];
  return {
    text: blocks.filter(b => b.type === 'text').map(b => b.text).join('').trim(),
    calls: blocks.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, args: b.input || {} })),
    raw: { role: 'assistant', content: blocks },
    usage: { input: data.usage?.input_tokens || 0, output: data.usage?.output_tokens || 0 }
  };
}

const ADAPTERS = { gemini: callGemini, claude: callClaude };

// ---------------------------------------------------------------- the loop
/**
 * cfg: { provider, model, key, tools, maxIterations = 8, signal, history }
 * history: the messages array of an ongoing chat. Pass the same array again to CONTINUE the conversation —
 *   the new question is added to it and the model sees everything said before. Omit it for a fresh chat.
 * hooks.onStep(step) is called live: { type: 'user'|'llm'|'tool_call'|'tool_result'|'final'|'stopped', ... }
 * Resolves with { ok, answer, steps, messages, rounds, usage }.  Network/key errors throw.
 */
export async function runAgent(query, cfg, hooks = {}) {
  const call = ADAPTERS[cfg.provider];
  if (!call) throw new Error(`Unknown provider "${cfg.provider}"`);
  const max = cfg.maxIterations || 8;
  const messages = cfg.history || [];
  const base = messages.length;   // if a run fails midway we roll back to here so the chat stays valid
  messages.push({ role: 'user', text: query });
  const steps = [];
  const usage = { input: 0, output: 0 };
  const emit = s => { const step = { ...s, at: Date.now() }; steps.push(step); hooks.onStep?.(step); return step; };

  emit({ type: 'user', text: query });
  log(base ? `follow-up (chat already has ${base} message(s)):` : 'start:', query);

  try {
  for (let round = 1; round <= max; round++) {
    log(`round ${round}/${max} — calling the LLM with ${messages.length} message(s) of history`);
    const t0 = performance.now();
    const out = await call({ model: cfg.model, key: cfg.key, messages, tools: cfg.tools, signal: cfg.signal });
    usage.input += out.usage.input; usage.output += out.usage.output;
    messages.push({ role: 'assistant', text: out.text, calls: out.calls, raw: out.raw });
    log(`round ${round} LLM reply:`, { text: out.text, tool_calls: out.calls.map(c => `${c.name}(${JSON.stringify(c.args)})`) });
    emit({ type: 'llm', round, text: out.text, calls: out.calls.map(c => ({ name: c.name, args: c.args })), ms: Math.round(performance.now() - t0), historyLength: messages.length - 1 });

    if (!out.calls.length) {
      const answer = out.text || '(The model returned an empty answer.)';
      emit({ type: 'final', round, text: answer });
      log('final answer:', answer);
      return { ok: true, answer, steps, messages, rounds: round, usage };
    }

    const results = [];
    for (const c of out.calls) {
      emit({ type: 'tool_call', round, name: c.name, args: c.args });
      const r = await runTool(cfg.tools, c.name, c.args);
      log(`tool ${c.name} →`, r.ok ? 'ok' : 'ERROR', r.content);
      results.push({ id: c.id, hasId: c.hasId, name: c.name, ok: r.ok, content: r.content });
      emit({ type: 'tool_result', round, name: c.name, ok: r.ok, content: r.content });
    }
    messages.push({ role: 'tool', results });
  }

  // Out of rounds. Instead of giving up, ask ONCE for a final answer from what was gathered, with tools switched off.
  const safe = messages.length;
  messages.at(-1).note = `You have used all ${max} tool rounds. Do not call any more tools. Give your final answer now, using the results above. If the task is unfinished, say what is done and what is left.`;
  log('out of rounds — asking for a final answer with tools switched off');
  const t0 = performance.now();
  const last = await call({ model: cfg.model, key: cfg.key, messages, tools: [], signal: cfg.signal });
  usage.input += last.usage.input; usage.output += last.usage.output;
  if (last.text && !last.calls.length) {
    messages.push({ role: 'assistant', text: last.text, calls: [], raw: last.raw });
    emit({ type: 'llm', round: max + 1, text: '', calls: [], ms: Math.round(performance.now() - t0), historyLength: safe });
    emit({ type: 'final', round: max + 1, text: last.text });
    log('final answer (after the round limit):', last.text);
    return { ok: true, answer: last.text, steps, messages, rounds: max + 1, usage };
  }
  delete messages.at(-1).note; messages.length = safe;   // keep the chat valid for a follow-up
  } catch (e) { messages.length = base; throw e; }

  const note = `Stopped after ${max} rounds without a final answer. Try a simpler request.`;
  emit({ type: 'stopped', text: note });
  log(note);
  return { ok: false, answer: note, steps, messages, rounds: max, usage };
}

// ---------------------------------------------------------------- log export (for the assignment repo)
const fence = o => '```json\n' + JSON.stringify(o, null, 2) + '\n```';

export function runToMarkdown(run, meta = {}) {
  const out = [`## Run — ${meta.when || new Date().toLocaleString()}${meta.turn > 1 ? ` (follow-up #${meta.turn - 1} in the same chat)` : ''}`, '', `- Model: ${meta.provider || ''} / ${meta.model || ''}`, `- Rounds (LLM calls): ${run.rounds}`, `- Tokens in/out: ${run.usage.input}/${run.usage.output}`,
    `- Tools used: ${[...new Set(run.steps.filter(s => s.type === 'tool_call').map(s => s.name))].join(', ') || 'none'}`, ''];
  for (const s of run.steps) {
    if (s.type === 'user') out.push('**User:**', '', `> ${s.text}`, '');
    else if (s.type === 'llm') out.push(`### Round ${s.round} — LLM call (${s.ms} ms, sees ${s.historyLength} earlier message${s.historyLength === 1 ? '' : 's'})`, '', s.text ? `**LLM said:** ${s.text}` : '**LLM said:** _(no text, only a tool call)_', '');
    else if (s.type === 'tool_call') out.push(`**Tool call:** \`${s.name}\``, '', fence(s.args), '');
    else if (s.type === 'tool_result') out.push(`**Tool result** (${s.ok ? 'ok' : 'ERROR'}):`, '', fence(s.content), '');
    else if (s.type === 'final') out.push('**Final answer:**', '', `> ${s.text.replace(/\n/g, '\n> ')}`, '');
    else if (s.type === 'stopped') out.push(`**Stopped:** ${s.text}`, '');
  }
  return out.join('\n');
}
