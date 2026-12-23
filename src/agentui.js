// The "Job agent" page: type a goal, watch the agent call tools, read the final answer.
import { createTools } from './tools.js';
import { runAgent, runToMarkdown } from './agent.js';
import { PROVIDERS } from './ai.js';
import { $, esc } from './util.js';

const EXAMPLES = [
  'Find the latest jobs for my profile from the last 24 hours, rank them, and tell me the top 3.',
  'Search my first role in my city for the last 3 days, then calculate the average match percent of the top 3.',
  'Find jobs from the last week for my first two roles and save the single best match.'
];

export function initAgent(deps) {
  const { state, persist, fetchAll, buildJobs, scoreJob, toast, paintShell } = deps;
  let running = false;
  let session = null;   // { messages, tools, provider, model, turns } — one ongoing chat, so follow-ups remember everything
  let log = [];   // markdown of runs, newest last — kept so it can be downloaded for the assignment repo

  chrome.storage.local.get('agentLog').then(d => { log = Array.isArray(d.agentLog) ? d.agentLog : []; paintButtons(); }).catch(() => {});

  const env = () => ({
    getProfile: () => state.profile,
    search: async ({ role, location, hours }) => {
      const p = state.profile, statuses = {};
      const ctx = { roles: [role], skills: p.skills, location: location || p.location, hours, careerPages: state.settings.careerPages };
      const raw = await fetchAll(ctx, state.settings.platforms, (id, st) => { statuses[id] = st; });
      const sites = Object.fromEntries(Object.entries(statuses).filter(([, s]) => s.state !== 'loading').map(([id, s]) => [id, s.state === 'ok' ? `${s.count} jobs` : `unavailable: ${s.message}`]));
      return { jobs: buildJobs(raw, p, hours), platforms: sites };
    },
    score: job => scoreJob(job, state.profile),
    listSaved: () => state.saved,
    removeSaved: async id => {
      const before = state.saved.length;
      state.saved = state.saved.filter(s => s.id !== id);
      if (state.saved.length === before) return 'not saved';
      await persist('saved'); paintShell();
      return 'removed';
    },
    saveJob: async j => {
      if (state.saved.some(s => s.id === j.id)) return 'already';
      const { isNew, ...rest } = j;
      state.saved.unshift({ ...rest, status: 'Saved', savedAt: Date.now(), notes: '' });
      await persist('saved'); paintShell();
      return 'saved';
    }
  });

  // ---------------------------------------------------------------- settings (shared with the AI extraction card)
  function paintSettings() {
    const a = state.settings.ai, p = a.provider;
    $('ag-provider').value = p;
    $('ag-model').value = a[p].model || PROVIDERS[p].model;
    $('ag-key').value = a[p].key || '';
  }
  $('ag-provider').addEventListener('change', async e => { state.settings.ai.provider = e.target.value; paintSettings(); await persist('settings'); });
  $('ag-model').addEventListener('change', async e => { const a = state.settings.ai; a[a.provider].model = e.target.value.trim() || PROVIDERS[a.provider].model; await persist('settings'); });
  $('ag-key').addEventListener('change', async e => { const a = state.settings.ai; a[a.provider].key = e.target.value.trim(); await persist('settings'); });
  $('ag-examples').innerHTML = EXAMPLES.map((t, i) => `<button type="button" class="pchip" data-ex="${i}">${esc(t)}</button>`).join('');
  $('ag-examples').addEventListener('click', e => { const b = e.target.closest('[data-ex]'); if (b) { $('ag-query').value = EXAMPLES[b.dataset.ex]; $('ag-query').focus(); } });

  function paintButtons() { $('ag-export').disabled = !log.length; $('ag-clear-log').disabled = false; $('ag-log-count').textContent = log.length ? `${log.length} run${log.length === 1 ? '' : 's'} saved in the log` : ''; }

  // ---------------------------------------------------------------- rendering the reasoning chain
  const short = (o, n = 700) => { const s = JSON.stringify(o, null, 2); return s.length > n ? s.slice(0, n) + '\n… (' + (s.length - n) + ' more characters)' : s; };
  const argText = a => { const s = JSON.stringify(a); return s === '{}' ? '()' : `(${s.slice(1, -1).replace(/"([a-z_]+)":/g, '$1: ')})`; };

  function stepHtml(s) {
    if (s.type === 'user') return `<div class="ag-step user"><div class="ag-tag">You</div><div class="ag-body">${esc(s.text)}</div></div>`;
    if (s.type === 'llm') return `<div class="ag-step llm"><div class="ag-tag">AI · round ${s.round}</div><div class="ag-body">${s.text ? esc(s.text) : '<span class="muted">decided to use a tool</span>'}<div class="ag-meta">LLM call ${s.round} · saw ${s.historyLength} earlier message${s.historyLength === 1 ? '' : 's'} · ${(s.ms / 1000).toFixed(1)} s</div></div></div>`;
    if (s.type === 'tool_call') return `<div class="ag-step call"><div class="ag-tag">🔧 Tool call</div><div class="ag-body"><code>${esc(s.name)}${esc(argText(s.args))}</code></div></div>`;
    if (s.type === 'tool_result') return `<div class="ag-step result ${s.ok ? '' : 'bad'}"><div class="ag-tag">${s.ok ? '↳ Result' : '⚠ Error'}</div><div class="ag-body"><details ${s.ok ? '' : 'open'}><summary>${esc(s.name)} ${s.ok ? 'returned' : 'failed'}</summary><pre>${esc(short(s.content))}</pre></details></div></div>`;
    if (s.type === 'final') return `<div class="ag-step final"><div class="ag-tag">✅ Answer</div><div class="ag-body">${esc(s.text).replace(/\n/g, '<br>')}</div></div>`;
    return `<div class="ag-step bad"><div class="ag-tag">Stopped</div><div class="ag-body">${esc(s.text)}</div></div>`;
  }
  const chain = () => $('ag-chain');
  function addStep(s) {
    $('ag-pending')?.remove();
    chain().insertAdjacentHTML('beforeend', stepHtml(s));
    if (s.type !== 'final' && s.type !== 'stopped') chain().insertAdjacentHTML('beforeend', '<div id="ag-pending" class="ag-pending"><i></i><i></i><i></i> working…</div>');
    chain().lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // The run button and hint change once a chat is going.
  function paintMode() {
    const chatting = Boolean(session && session.messages.length);
    $('ag-run').textContent = chatting ? 'Send follow-up' : 'Run agent';
    $('ag-query').placeholder = chatting ? 'Ask a follow-up, e.g. “save the best one” or “only remote jobs”' : 'e.g. Find the latest jobs for my profile from the last 24 hours and tell me the top 3.';
    $('ag-query-label').textContent = chatting ? 'Your follow-up (the agent remembers this chat)' : 'What should the agent do?';
  }

  // ---------------------------------------------------------------- run
  $('ag-run').addEventListener('click', async () => {
    if (running) return;
    const query = $('ag-query').value.trim(), status = $('ag-status'), a = state.settings.ai;
    status.className = 'helper';
    if (!state.profile) { status.className = 'helper error'; status.textContent = 'Confirm your profile first (Profile page) — the agent searches with it.'; return; }
    if (!query) { status.className = 'helper error'; status.textContent = 'Type what you want the agent to do, or pick an example.'; return; }
    a[a.provider].key = $('ag-key').value.trim(); a[a.provider].model = $('ag-model').value.trim() || PROVIDERS[a.provider].model;
    running = true; $('ag-run').disabled = true; status.textContent = '';
    const cfg = { provider: a.provider, model: a[a.provider].model, key: a[a.provider].key };
    try {
      await persist('settings');
      // A different model can't read another model's history, so switching starts a fresh chat.
      if (session && (session.provider !== cfg.provider || session.model !== cfg.model)) { session = null; chain().innerHTML = ''; toast('Model changed — started a new chat.'); }
      if (!session) { session = { messages: [], tools: createTools(env()).tools, provider: cfg.provider, model: cfg.model, turns: 0 }; chain().innerHTML = ''; }
      session.turns++;
      $('ag-query').value = '';
      const run = await runAgent(query, { ...cfg, tools: session.tools, history: session.messages, maxIterations: 6 }, { onStep: addStep });
      $('ag-pending')?.remove();
      log.push(runToMarkdown(run, { provider: cfg.provider, model: cfg.model, turn: session.turns }));
      log = log.slice(-30);
      await chrome.storage.local.set({ agentLog: log }); paintButtons();
      status.textContent = `Done in ${run.rounds} LLM call${run.rounds === 1 ? '' : 's'} · ${run.usage.input + run.usage.output} tokens. Ask a follow-up below, or Clear to start a new chat.`;
      paintMode();
    } catch (e) {
      $('ag-pending')?.remove();
      if (session && !session.messages.length) session = null;   // first message failed: nothing to continue
      $('ag-query').value = query;                                // give the text back so it can be retried
      status.className = 'helper error';
      status.textContent = /failed to fetch/i.test(e.message) ? 'Could not reach the AI service. Check your internet connection.' : e.message;
    } finally { running = false; $('ag-run').disabled = false; }
  });
  $('ag-query').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('ag-run').click(); });

  $('ag-export').addEventListener('click', () => {
    const head = `# Hungry cheetha — agent logs\n\nCopy of the conversation, tool calls and tool results from the job agent. Exported ${new Date().toLocaleString()}.\n\n`;
    const url = URL.createObjectURL(new Blob([head + log.join('\n\n---\n\n') + '\n'], { type: 'text/markdown' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'agent-logs.md' });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
  $('ag-clear-log').addEventListener('click', async () => {
    if (running) return;
    log = []; await chrome.storage.local.remove('agentLog');
    session = null; chain().innerHTML = ''; $('ag-status').textContent = '';   // new chat: forget the conversation and clear the screen
    paintMode();
    paintButtons(); toast('Started a new chat. The saved log was cleared too.');
  });

  return { paint: paintSettings };
}
