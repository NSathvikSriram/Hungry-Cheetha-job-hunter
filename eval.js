// Baseline runner: the same task set on two models → success, valid-JSON rate, latency, cost.
import { extractProfile, PROVIDERS } from './src/ai.js';
import { SAMPLES, scoreSample } from './src/evalset.js';
import { state, load, persist } from './src/store.js';
import { esc } from './src/util.js';

const $ = id => document.getElementById(id);
const pct = (n, d) => `${Math.round((100 * n) / d)}%`;
// Estimated paid-tier prices in USD per 1M tokens — editable on the page, verify on the provider's pricing page.
const PRICE = { gemini: [0.30, 2.50], claude: [1.00, 5.00] };
let running = false;

function paintSide(w, provider) {
  const a = state.settings.ai;
  $(`${w}-provider`).value = provider;
  $(`${w}-model`).value = a[provider].model;
  $(`${w}-key`).value = a[provider].key || '';
  $(`${w}-pin`).value = PRICE[provider][0]; $(`${w}-pout`).value = PRICE[provider][1];
}

(async function init() {
  await load();
  paintSide('a', 'gemini'); paintSide('b', 'claude');
  for (const w of ['a', 'b']) $(`${w}-provider`).addEventListener('change', e => paintSide(w, e.target.value));
})();

const cfgOf = w => ({ provider: $(`${w}-provider`).value, model: $(`${w}-model`).value.trim(), key: $(`${w}-key`).value.trim(),
  pin: Number($(`${w}-pin`).value) || 0, pout: Number($(`${w}-pout`).value) || 0 });

async function runModel(cfg, label, onProgress) {
  const rows = [];
  for (let i = 0; i < SAMPLES.length; i++) {
    const s = SAMPLES[i];
    onProgress(`${label}: sample ${i + 1}/${SAMPLES.length} (${s.id})…`);
    try {
      const r = await extractProfile(s.text, cfg);
      const score = r.ok ? scoreSample(r.profile, s.expect) : { success: false, skillRecall: 0 };
      rows.push({ id: s.id, ...r, ...score });
    } catch (e) {
      rows.push({ id: s.id, ok: false, error: e.message, attempts: 0, validFirstTry: false, latencyMs: 0, usage: { input: 0, output: 0 }, success: false, skillRecall: 0 });
      if (i === 0) break;   // bad key / unreachable: stop instead of repeating the same error 8 times
    }
  }
  return rows;
}

function summarize(cfg, rows) {
  const n = SAMPLES.length, done = rows.filter(r => !r.error);
  const inTok = done.reduce((a, r) => a + r.usage.input, 0), outTok = done.reduce((a, r) => a + r.usage.output, 0);
  return {
    name: `${PROVIDERS[cfg.provider].label} (${cfg.model})`, n, errored: n - done.length,
    success: rows.filter(r => r.success).length,
    validFirst: done.filter(r => r.validFirstTry).length,
    validFinal: done.filter(r => r.ok).length,
    retried: done.filter(r => r.attempts === 2 && r.ok).length,
    avgMs: done.length ? Math.round(done.reduce((a, r) => a + r.latencyMs, 0) / done.length) : null,
    inTok, outTok,
    cost: `$${((inTok * cfg.pin + outTok * cfg.pout) / 1e6).toFixed(4)}`
  };
}

function render(results) {
  const sums = results.map(r => summarize(r.cfg, r.rows));
  const sec = s => (s.avgMs == null ? '—' : `${(s.avgMs / 1000).toFixed(1)} s`);
  $('out').hidden = false;
  $('summary').innerHTML = `<tr><th>Model</th><th>Task success</th><th>Valid JSON (1st try)</th><th>Valid JSON (after retry)</th><th>Avg latency</th><th>Tokens in / out</th><th>Cost (run)</th></tr>` +
    sums.map(s => `<tr><td><b>${esc(s.name)}</b>${s.errored ? `<br><span class="error small">${s.errored} request(s) failed</span>` : ''}</td><td>${s.success}/${s.n} (${pct(s.success, s.n)})</td><td>${s.validFirst}/${s.n} (${pct(s.validFirst, s.n)})</td><td>${s.validFinal}/${s.n} (${pct(s.validFinal, s.n)})${s.retried ? ` · ${s.retried} fixed by retry` : ''}</td><td>${sec(s)}</td><td>${s.inTok} / ${s.outTok}</td><td>${s.cost}</td></tr>`).join('');

  $('md').textContent = `| Model | Task success | Valid JSON (1st try) | Valid JSON (after 1 retry) | Avg latency | Tokens in/out | Cost for 8 resumes |\n|---|---|---|---|---|---|---|\n` +
    sums.map(s => `| ${s.name} | ${s.success}/${s.n} | ${s.validFirst}/${s.n} | ${s.validFinal}/${s.n} | ${sec(s)} | ${s.inTok}/${s.outTok} | ${s.cost} |`).join('\n');

  $('detail').innerHTML = `<tr><th>Sample</th>${sums.map(s => `<th>${esc(s.name)}</th>`).join('')}</tr>` +
    SAMPLES.map((smp, i) => `<tr><td>${esc(smp.id)}</td>${results.map(r => {
      const x = r.rows[i];
      if (!x) return '<td>—</td>';
      if (x.error) return `<td class="no">${esc(x.error)}</td>`;
      return `<td><span class="${x.success ? 'ok' : 'no'}">${x.success ? 'pass' : 'fail'}</span> · skills ${Math.round(x.skillRecall * 100)}% · ${x.attempts === 2 ? 'retried' : 'clean'} · ${(x.latencyMs / 1000).toFixed(1)}s</td>`;
    }).join('')}</tr>`).join('');
}

$('run').addEventListener('click', async () => {
  if (running) return;
  running = true; $('run').disabled = true;
  const prog = $('progress');
  try {
    const cfgs = [cfgOf('a'), cfgOf('b')];
    for (const c of cfgs) { state.settings.ai[c.provider] = { model: c.model, key: c.key }; }
    await persist('settings');
    const results = [];
    for (const [i, cfg] of cfgs.entries()) {
      results.push({ cfg, rows: await runModel(cfg, `Model ${'AB'[i]}`, t => { prog.className = 'helper'; prog.textContent = t; }) });
      render(results);
    }
    const err = results.flatMap(r => r.rows).find(r => r.error);
    prog.className = err ? 'helper error' : 'helper';
    prog.textContent = err ? `A request failed: ${err.error}` : 'Done — copy the markdown into RESULTS.md.';
  } finally { running = false; $('run').disabled = false; }
});

$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('md').textContent); $('copy').textContent = 'Copied'; setTimeout(() => ($('copy').textContent = 'Copy markdown'), 1500); } catch { /* ignore */ }
});
