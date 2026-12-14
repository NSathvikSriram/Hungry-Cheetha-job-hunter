// Optional AI step: extract a job-seeker profile from resume text with an LLM.
// Providers: Google Gemini Flash and Anthropic Claude Haiku, each with the user's own API key.
// Replies are streamed, must be JSON matching the profile shape, are validated, and get ONE retry
// that feeds the validation errors back to the model.

export const PROVIDERS = {
  gemini: { label: 'Gemini Flash', model: 'gemini-3.5-flash-lite', keyHelp: 'free key from Google AI Studio' },
  claude: { label: 'Claude Haiku', model: 'claude-haiku-5-5', keyHelp: 'key from console.anthropic.com (paid credits)' }
};

const SYSTEM = `You extract a job-seeker profile from resume text.
Reply with ONE JSON object and nothing else, exactly in this shape:
{"roles": string[], "skills": string[], "years": number, "location": string}
- roles: 1 to 8 job titles the person should be searching for
- skills: up to 40 technical or professional skills found in the resume
- years: total years of professional experience as a number (0 if unknown)
- location: current city (empty string if unknown)
Use only information present in the resume. No markdown, no commentary.`;

const FIELDS = ['roles', 'skills', 'years', 'location'];

/** Returns a list of human-readable problems; an empty list means the reply is valid. */
export function validateProfile(v) {
  const errs = [];
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ['reply must be a JSON object'];
  const strArr = (key, min, max) => {
    if (!Array.isArray(v[key])) return errs.push(`"${key}" must be an array of strings`);
    if (v[key].some(x => typeof x !== 'string' || !x.trim())) errs.push(`"${key}" must contain only non-empty strings`);
    if (v[key].length < min) errs.push(`"${key}" must have at least ${min} item${min === 1 ? '' : 's'}`);
    if (v[key].length > max) errs.push(`"${key}" must have at most ${max} items`);
  };
  strArr('roles', 1, 8);
  strArr('skills', 0, 40);
  if (typeof v.years !== 'number' || !Number.isFinite(v.years)) errs.push('"years" must be a number');
  else if (v.years < 0 || v.years > 60) errs.push('"years" must be between 0 and 60');
  if (typeof v.location !== 'string') errs.push('"location" must be a string');
  const extra = Object.keys(v).filter(k => !FIELDS.includes(k));
  if (extra.length) errs.push(`unexpected field(s): ${extra.join(', ')}`);
  return errs;
}

export const normalizeProfile = v => ({
  roles: [...new Set(v.roles.map(s => s.trim()))],
  skills: [...new Set(v.skills.map(s => s.trim()))],
  experience: v.years,
  location: v.location.trim()
});

// ---------------------------------------------------------------- streaming transport
/** Read a streaming response body line by line. */
async function* lines(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); }
    if (done) break;
  }
  if (buf.trim()) yield buf;
}

/** Server-sent events: yields the parsed JSON of every `data:` line. */
async function* sse(res) {
  for await (const line of lines(res)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try { yield JSON.parse(payload); } catch { /* ignore partial line */ }
  }
}

async function httpError(res, who) {
  let detail = '';
  try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
  const keyHint = [400, 401, 403].includes(res.status) ? ' Check your API key.' : '';
  const credit = who === 'Claude' && /credit/i.test(detail) ? ' Your Anthropic account may be out of credit.' : '';
  return new Error(`${who} returned HTTP ${res.status}.${keyHint}${credit} ${detail}`.trim());
}

/** Gemini: streamGenerateContent over SSE, JSON mode with a response schema. */
async function streamGemini({ model, key, messages, onToken, signal }) {
  if (!key) throw new Error('Add your Gemini API key first.');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: {
        temperature: 0, responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT', required: FIELDS,
          properties: { roles: { type: 'ARRAY', items: { type: 'STRING' } }, skills: { type: 'ARRAY', items: { type: 'STRING' } }, years: { type: 'NUMBER' }, location: { type: 'STRING' } }
        }
      }
    })
  });
  if (!res.ok) throw await httpError(res, 'Gemini');
  let text = '', usage = null;
  for await (const evt of sse(res)) {
    const piece = (evt.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    if (piece) { text += piece; onToken?.(piece, text); }
    if (evt.usageMetadata) usage = { input: evt.usageMetadata.promptTokenCount || 0, output: evt.usageMetadata.candidatesTokenCount || 0 };
  }
  return { text, usage };
}

/** Claude: Messages API with stream:true (SSE). The JSON shape is enforced by the prompt + our validator. */
async function streamClaude({ model, key, messages, onToken, signal }) {
  if (!key) throw new Error('Add your Anthropic API key first.');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal,
    headers: {
      'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'   // required for calls made from a browser page
    },
    body: JSON.stringify({ model, max_tokens: 1024, temperature: 0, stream: true, system: SYSTEM, messages })
  });
  if (!res.ok) throw await httpError(res, 'Claude');
  let text = '';
  const usage = { input: 0, output: 0 };
  for await (const evt of sse(res)) {
    if (evt.type === 'message_start') usage.input = evt.message?.usage?.input_tokens || 0;
    if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta') { text += evt.delta.text; onToken?.(evt.delta.text, text); }
    if (evt.type === 'message_delta' && evt.usage?.output_tokens != null) usage.output = evt.usage.output_tokens;
    if (evt.type === 'error') throw new Error(`Claude: ${evt.error?.message || 'stream error'}`);
  }
  return { text, usage };
}

const TRANSPORTS = { gemini: streamGemini, claude: streamClaude };

/** Models sometimes wrap JSON in ```fences``` or add a sentence; recover the object if possible. */
export function parseJsonLoose(text) {
  const t = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t); } catch { /* try the outermost braces */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('reply was not JSON');
}

/**
 * Extract a profile from resume text.
 * cfg: { provider: 'gemini'|'claude', model, key }   hooks: { onToken(piece, full), onAttempt(n, errors), signal }
 * Model mistakes never throw — they come back in the report. Network/key problems do throw.
 * Report: { ok, profile, attempts, validFirstTry, errors, raw, latencyMs, usage:{input,output} }
 */
const log = (...a) => console.log('%c[AI]', 'color:#6d5ef0;font-weight:bold', ...a);

export async function extractProfile(resumeText, cfg, hooks = {}) {
  const transport = TRANSPORTS[cfg.provider];
  if (!transport) throw new Error(`Unknown provider "${cfg.provider}"`);
  const started = performance.now();
  log(`start → ${cfg.provider} / ${cfg.model}`);
  const messages = [{ role: 'user', content: `Resume text:\n"""\n${String(resumeText).slice(0, 12000)}\n"""` }];
  const usage = { input: 0, output: 0 };
  let raw = '', errors = [];

  for (let attempt = 1; attempt <= 2; attempt++) {
    hooks.onAttempt?.(attempt, errors);
    log(`attempt ${attempt}/2 — sending request (streaming)`);
    const out = await transport({ ...cfg, messages, onToken: hooks.onToken, signal: hooks.signal });
    raw = out.text;
    if (out.usage) { usage.input += out.usage.input; usage.output += out.usage.output; }
    let parsed = null;
    try { parsed = parseJsonLoose(raw); errors = validateProfile(parsed); }
    catch (e) { errors = [e.message]; }
    log(`attempt ${attempt} raw reply:`, raw);
    log(`attempt ${attempt} validation:`, errors.length ? `INVALID → ${errors.join('; ')}` : 'VALID ✓', parsed || '');
    if (!errors.length) {
      log(`done ✓ valid on attempt ${attempt} in ${Math.round(performance.now() - started)} ms · tokens in/out ${usage.input}/${usage.output}`, normalizeProfile(parsed));
      return { ok: true, profile: normalizeProfile(parsed), attempts: attempt, validFirstTry: attempt === 1, errors: [], raw, usage, latencyMs: Math.round(performance.now() - started) };
    }
    if (attempt === 1) {
      // The one retry: show the model its own reply and exactly what was wrong with it.
      messages.push({ role: 'assistant', content: raw });
      messages.push({ role: 'user', content: `Your reply was invalid: ${errors.join('; ')}. Return corrected JSON only.` });
      log('retrying once, sending the validation error back to the model:', messages.at(-1).content);
    }
  }
  log('gave up after one retry — still invalid:', errors);
  return { ok: false, profile: null, attempts: 2, validFirstTry: false, errors, raw, usage, latencyMs: Math.round(performance.now() - started) };
}
