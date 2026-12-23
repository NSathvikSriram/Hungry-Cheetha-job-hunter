// Hungry cheetha - job hunter: dashboard entry point.
// Flow: upload resume → confirm parsed roles/skills/experience → fetch latest jobs from many sites
// → save interesting ones → apply on the original site → analytics.
import { $, esc, norm, ago, safeUrl, openUrl, toast } from './src/util.js';
import { extractText, parseResume } from './src/resume.js';
import { PLATFORMS, platformById, fetchAll, searchUrl } from './src/providers.js';
import { buildJobs, scoreJob } from './src/match.js';
import { state, STATUSES, load, persist, wipe } from './src/store.js';
import { renderAnalytics } from './src/analytics.js';
import { extractProfile, PROVIDERS } from './src/ai.js';
import { initAgent } from './src/agentui.js';

const TIME_OPTIONS = [[1, '1 hour'], [6, '6 hours'], [12, '12 hours'], [24, '24 hours'], [72, '3 days'], [168, '7 days'], [720, '30 days']];
const ICON_BOOKMARK = filled => `<svg viewBox="0 0 24 24" width="18" height="18" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>`;
const ICON_EXT = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></svg>';

let page = 'profile';
let fetching = false;
let liveStatus = {};
let savedFilter = 'All';
let draftSource = '';
let resumeText = '';   // text of the resume being reviewed — kept in memory only, never stored

// ------------------------------------------------------------------ chips input
function chipsInput(root, id, placeholder) {
  let values = [];
  const input = document.createElement('input');
  input.id = id;
  input.placeholder = placeholder;
  const paint = () => {
    root.replaceChildren(...values.map(v => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.append(document.createTextNode(v));
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'chip-x'; x.setAttribute('aria-label', `Remove ${v}`); x.textContent = '×';
      x.addEventListener('click', () => { values = values.filter(a => a !== v); paint(); input.focus(); });
      chip.append(x);
      return chip;
    }), input);
  };
  const add = () => {
    for (const part of input.value.split(',').map(s => s.trim()).filter(Boolean)) {
      if (!values.some(v => norm(v) === norm(part))) values.push(part);
    }
    input.value = '';
    paint();
    input.focus();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
    else if (e.key === 'Backspace' && !input.value && values.length) { values.pop(); paint(); input.focus(); }
  });
  input.addEventListener('blur', () => { if (input.value.trim()) add(); });
  root.addEventListener('click', e => { if (e.target === root) input.focus(); });
  paint();
  return { get: () => [...values], set: v => { values = [...v]; paint(); } };
}
const rolesBox = chipsInput($('roles-chips'), 'roles-input', 'e.g. .NET Developer');
const skillsBox = chipsInput($('skills-chips'), 'skills-input', 'Add a skill…');

// ------------------------------------------------------------------ navigation
function go(next) {
  if (!state.profile && next !== 'profile') next = 'profile';
  page = next;
  document.querySelectorAll('.page').forEach(el => { el.hidden = el.id !== `page-${next}`; });
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.page === next));
  if (next === 'profile') showProfile();
  if (next === 'jobs') renderJobs();
  if (next === 'saved') renderSaved();
  if (next === 'agent') agent.paint();
  if (next === 'analytics') $('analytics').innerHTML = renderAnalytics(state);
  window.scrollTo(0, 0);
}

function paintShell() {
  const ready = Boolean(state.profile);
  document.querySelectorAll('[data-lock]').forEach(b => { b.disabled = !ready; });
  const c = $('saved-count');
  c.hidden = !state.saved.length;
  c.textContent = state.saved.length;
}
document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => go(b.dataset.page)));

// ------------------------------------------------------------------ profile: upload → confirm
function setStep(n) {
  document.querySelectorAll('.step').forEach(s => {
    const i = Number(s.dataset.step);
    s.classList.toggle('done', i < n);
    s.classList.toggle('current', i === n);
  });
}

function fillForm(p) {
  rolesBox.set(p.roles || []);
  skillsBox.set(p.skills || []);
  $('experience').value = p.experience ?? '';
  $('location').value = p.location || '';
}

function showProfile() {
  const confirmed = Boolean(state.profile);
  $('stepper').hidden = confirmed;
  $('settings-cards').hidden = !confirmed;
  $('reupload').hidden = false;
  if (confirmed) {
    $('step-upload').hidden = true; $('step-extract').hidden = true;
    $('step-confirm').hidden = false;
    $('confirm-title').textContent = 'Your profile';
    $('confirm-sub').textContent = 'Edit anything and save. Your next job search uses these details.';
    $('confirm-btn').textContent = 'Save changes';
    $('parse-banner').hidden = true;
    fillForm(state.profile);
    $('career-pages').value = state.settings.careerPages.join('\n');
  } else if ($('step-confirm').hidden) {
    $('step-upload').hidden = false;
    setStep(1);
  }
  $('profile-status').textContent = '';
}

async function handleFile(file) {
  if (!file) return;
  const status = $('resume-status');
  status.className = 'helper center';
  status.textContent = 'Reading your resume on this device…';
  try {
    const text = await extractText(file);
    if (!text.trim()) throw new Error('No readable text found. Scanned PDFs need OCR — enter your details manually instead.');
    resumeText = text;
    draftSource = file.name;
    $('step-upload').hidden = true;
    $('step-extract').hidden = false;
    $('extract-file').textContent = file.name;
    resetAiPanel();
    setStep(1);
    status.textContent = '';
  } catch (e) {
    status.className = 'helper center error';
    status.textContent = `Could not read resume: ${e.message}`;
  }
}

// Both buttons end here: show the confirm step with the extracted details.
function showConfirm(found, bannerHtml) {
  if (!state.profile) setStep(2);
  $('step-extract').hidden = true;
  $('step-confirm').hidden = false;
  $('confirm-title').textContent = 'Confirm your details';
  $('confirm-sub').textContent = 'Check what we found. Add, remove or edit anything — job search uses exactly this.';
  $('confirm-btn').textContent = state.profile ? 'Save changes' : 'Looks right — find jobs';
  fillForm({ ...found, location: found.location || state.profile?.location || '' });
  const banner = $('parse-banner');
  banner.hidden = false;
  banner.innerHTML = bannerHtml;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Button 1 — normal (keyword) extraction, on this device.
$('ex-normal').addEventListener('click', () => {
  const found = parseResume(resumeText);
  showConfirm(found, `<b>Read ${esc(draftSource)} (normal extraction).</b> Found ${plural(found.roles.length, 'role')}, ${plural(found.skills.length, 'skill')}${found.experience != null ? ` and about ${found.experience} years of experience` : ''}. This is keyword-based — please review everything below.`);
});

// Button 2 — AI extraction (streaming, schema-validated, one retry).
function paintAi() {
  const a = state.settings.ai, p = a.provider;
  $('ai-provider').value = p;
  $('ai-key').value = a[p].key || '';
  $('ai-model').value = a[p].model || PROVIDERS[p].model;
  $('ai-key-help').textContent = `· ${PROVIDERS[p].keyHelp}`;
}
function resetAiPanel() { paintAi(); $('ai-status').textContent = ''; $('ai-stream').hidden = true; $('ai-stream').textContent = ''; }
$('ai-provider').addEventListener('change', async e => { state.settings.ai.provider = e.target.value; paintAi(); await persist('settings'); });
$('ai-model').addEventListener('change', async e => { const a = state.settings.ai; a[a.provider].model = e.target.value.trim() || PROVIDERS[a.provider].model; await persist('settings'); });
$('ai-key').addEventListener('change', async e => { const a = state.settings.ai; a[a.provider].key = e.target.value.trim(); await persist('settings'); });

$('ex-ai').addEventListener('click', async () => {
  const status = $('ai-status'), pre = $('ai-stream'), btn = $('ex-ai'), a = state.settings.ai;
  a[a.provider].key = $('ai-key').value.trim();
  a[a.provider].model = $('ai-model').value.trim() || PROVIDERS[a.provider].model;
  const cfg = { provider: a.provider, model: a[a.provider].model || PROVIDERS[a.provider].model, key: a[a.provider].key };
  btn.disabled = true; pre.hidden = false; pre.textContent = '';
  status.className = 'helper'; status.textContent = `Reading your resume with ${PROVIDERS[cfg.provider].label}…`;
  try {
    await persist('settings');
    const r = await extractProfile(resumeText, cfg, {
      onToken: (_, full) => { pre.textContent = full; pre.scrollTop = pre.scrollHeight; },
      onAttempt: (n, errors) => { if (n === 2) { pre.textContent = ''; status.textContent = `The reply didn’t match the format (${errors.join('; ')}). Retrying once…`; } }
    });
    if (!r.ok) {
      status.className = 'helper error';
      status.textContent = `The AI reply was still invalid after one retry (${r.errors.join('; ')}). Try again, or use “Extract (normal)”.`;
      return;
    }
    showConfirm(r.profile, `<b>Filled in by AI — ${esc(PROVIDERS[cfg.provider].label)}</b> in ${(r.latencyMs / 1000).toFixed(1)} s${r.attempts === 2 ? ' (fixed on retry)' : ''}. Found ${plural(r.profile.roles.length, 'role')} and ${plural(r.profile.skills.length, 'skill')}. AI can make mistakes — please review everything below.`);
  } catch (e) {
    status.className = 'helper error';
    status.textContent = /failed to fetch/i.test(e.message) ? 'Could not reach the AI service. Check your internet connection.' : e.message;
  } finally { btn.disabled = false; }
});
$('ex-back').addEventListener('click', () => { $('step-extract').hidden = true; $('step-upload').hidden = false; $('resume-status').textContent = ''; });

$('resume').addEventListener('change', async e => { await handleFile(e.target.files[0]); e.target.value = ''; });
const dz = $('dropzone');
['dragenter', 'dragover'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.remove('over'); }));
dz.addEventListener('drop', e => handleFile(e.dataTransfer.files[0]));
$('manual').addEventListener('click', () => {
  $('step-upload').hidden = true; $('step-confirm').hidden = false; setStep(2);
  $('parse-banner').hidden = true; fillForm({}); rolesBox.set([]); skillsBox.set([]);
  $('confirm-btn').textContent = 'Looks right — find jobs';
});
$('reupload').addEventListener('click', () => {
  $('step-upload').hidden = false; $('step-extract').hidden = true; $('step-confirm').hidden = true; $('stepper').hidden = Boolean(state.profile);
  $('settings-cards').hidden = true; $('resume-status').textContent = ''; setStep(1);
});

$('profile-form').addEventListener('submit', async e => {
  e.preventDefault();
  const roles = rolesBox.get(), skills = skillsBox.get();
  const status = $('profile-status');
  if (!roles.length && !skills.length) { status.className = 'helper error'; status.textContent = 'Add at least one target role or skill so we know what to search for.'; return; }
  const exp = $('experience').value;
  const first = !state.profile;
  state.profile = { roles, skills, experience: exp === '' ? null : Number(exp), location: $('location').value.trim(), confirmedAt: Date.now(), source: draftSource || state.profile?.source || '' };
  try {
    await persist('profile');
    paintShell();
    status.textContent = '';
    toast(first ? 'Profile confirmed. Searching for jobs…' : 'Profile saved.');
    go('jobs');
    if (first || !state.cache) fetchJobs();
  } catch { status.className = 'helper error'; status.textContent = 'Could not save. Please try again.'; }
});

$('save-career').addEventListener('click', async e => {
  e.preventDefault();
  state.settings.careerPages = $('career-pages').value.split('\n').map(s => s.trim()).filter(s => /^[a-z]+:[\w.-]+$/i.test(s));
  $('career-pages').value = state.settings.careerPages.join('\n');
  await persist('settings');
  toast('Career pages saved. They’ll be included in your next search.');
});

$('clear').addEventListener('click', async () => {
  if (!confirm('Delete your profile, saved jobs and fetched results from this browser? This cannot be undone.')) return;
  await wipe();
  fillForm({}); draftSource = '';
  $('step-confirm').hidden = true; $('step-upload').hidden = false;
  paintShell(); go('profile'); toast('All saved data deleted.');
});

// ------------------------------------------------------------------ jobs
const hue = id => parseInt(id, 36) % 360;
const savedItem = id => state.saved.find(s => s.id === id);

function platformTag(src, { link = false } = {}) {
  const p = platformById(src.platform);
  const label = `${esc(p.name)}${src.via ? ` · ${esc(src.via)}` : ''}`;
  return link
    ? `<button class="ptag link" style="--c:${p.color}" data-act="open" data-url="${esc(safeUrl(src.url))}" title="Open on ${esc(p.name)}"><i></i>${label}</button>`
    : `<span class="ptag" style="--c:${p.color}"><i></i>${label}</span>`;
}

function jobCard(j, { tracking = false } = {}) {
  const sv = savedItem(j.id);
  const tone = j.percent >= 70 ? 'good' : j.percent >= 45 ? 'mid' : 'low';
  const chips = [];
  chips.push(`<span class="mchip">${esc(ago(j.postedAt))}</span>`);
  if (j.experience) chips.push(`<span class="mchip ${j.expFit === 'fit' ? 'good' : ''}">${esc(j.experience)}${j.expFit === 'fit' ? ' · fits you' : ''}</span>`);
  if (j.salary) chips.push(`<span class="mchip">${esc(j.salary)}</span>`);
  const skills = (j.matched || []).slice(0, 5).map(s => `<span class="skill">${esc(s)}</span>`).join('');
  const extra = j.sources.slice(1).map(s => platformTag(s, { link: true })).join('');
  const side = tracking
    ? `<label class="status-pick"><span class="sr">Status</span><select data-act="status" data-id="${j.id}">${STATUSES.map(s => `<option ${s === sv.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
       <div class="job-actions"><button class="btn primary" data-act="apply" data-id="${j.id}">Apply ${ICON_EXT}</button><button class="btn ghost danger-text" data-act="remove" data-id="${j.id}">Remove</button></div>`
    : `<div class="job-actions"><button class="icon-btn ${sv ? 'on' : ''}" data-act="save" data-id="${j.id}" aria-label="${sv ? 'Remove from saved' : 'Save job'}" aria-pressed="${Boolean(sv)}" title="${sv ? 'Saved' : 'Save job'}">${ICON_BOOKMARK(Boolean(sv))}</button><button class="btn primary" data-act="apply" data-id="${j.id}">Apply ${ICON_EXT}</button></div>`;
  return `<article class="job" data-job="${j.id}">
    <div class="avatar" style="--h:${hue(j.id)}" aria-hidden="true">${esc((j.company || '?').trim().charAt(0).toUpperCase())}</div>
    <div class="job-main">
      <div class="job-top"><h3>${esc(j.title)}</h3>${j.isNew && !tracking ? '<span class="new">New</span>' : ''}</div>
      <p class="job-sub">${esc(j.company)}${j.location ? ` · ${esc(j.location)}` : ''}</p>
      <div class="meta">${chips.join('')}</div>
      ${skills ? `<div class="skills">${skills}</div>` : ''}
      <div class="ptags">${platformTag(j.sources[0])}${extra ? `<span class="also">also on</span>${extra}` : ''}</div>
      ${tracking ? `<details class="notes"${sv.notes ? ' open' : ''}><summary>Notes${sv.notes ? ' ·' : ''}</summary><textarea data-act="notes" data-id="${j.id}" rows="2" placeholder="Recruiter, referral, follow-up date…">${esc(sv.notes || '')}</textarea></details>
      <p class="helper">Saved ${esc(ago(sv.savedAt))}${sv.appliedAt ? ` · Applied ${esc(ago(sv.appliedAt))}` : ''}</p>` : ''}
    </div>
    <div class="job-side"><div class="ring ${tone}" style="--p:${j.percent}" title="Match with your profile"><b>${j.percent}%</b><small>match</small></div>${side}</div>
  </article>`;
}

function visibleJobs() {
  const s = state.settings;
  const q = norm($('search').value), loc = norm($('job-location').value);
  const cutoff = Date.now() - s.hours * 3600e3 - 3600e3;
  const list = (state.cache?.jobs || []).filter(j =>
    j.sources.some(src => s.platforms[src.platform]) &&
    (!j.postedAt || j.postedAt >= cutoff) &&
    j.percent >= s.minMatch &&
    (!q || norm(`${j.title} ${j.company} ${(j.tags || []).join(' ')} ${j.snippet || ''}`).includes(q)) &&
    (!loc || norm(j.location).includes(loc) || /remote/i.test(j.location || '')));
  return list.sort(s.sort === 'new' ? (a, b) => (b.postedAt || 0) - (a.postedAt || 0) : (a, b) => b.percent - a.percent || (b.postedAt || 0) - (a.postedAt || 0));
}

function renderPlatformChips() {
  const status = fetching ? liveStatus : (state.cache?.status || {});
  $('platform-chips').innerHTML = PLATFORMS.map(p => {
    const st = status[p.id];
    const on = state.settings.platforms[p.id];
    let badge = '';
    if (on && st) badge = st.state === 'loading' ? '<span class="spin" aria-label="Searching"></span>' : st.state === 'ok' ? `<em>${st.count}</em>` : `<em class="err" title="${esc(st.message)}">!</em>`;
    return `<button class="pchip ${on ? 'on' : ''}" style="--c:${p.color}" data-act="platform" data-id="${p.id}" aria-pressed="${on}" ${st?.state === 'error' && on ? `title="${esc(p.name)}: ${esc(st.message)}"` : ''}><i></i>${esc(p.name)}${badge}</button>`;
  }).join('');
}

function renderJobs() {
  const p = state.profile;
  if (!p) return;
  $('jobs-sub').textContent = `${(p.roles.length ? p.roles : p.skills.slice(0, 2)).slice(0, 3).join(' · ')} · ${$('job-location').value.trim() || p.location || 'Any location'}`;
  $('time-seg').innerHTML = TIME_OPTIONS.map(([h, label]) => `<button class="${state.settings.hours === h ? 'on' : ''}" data-act="hours" data-id="${h}" aria-pressed="${state.settings.hours === h}">${label}</button>`).join('');
  $('min-match').value = String(state.settings.minMatch);
  $('sort').value = state.settings.sort;
  renderPlatformChips();
  const hint = $('range-hint');
  const wider = state.cache && state.settings.hours > state.cache.hours;
  hint.hidden = !wider;
  if (wider) hint.textContent = `Your results were fetched for the last ${state.cache.hours} hours. Press “Get latest jobs” to search the wider range.`;

  const failedPlatforms = Object.entries(state.cache?.status || {}).filter(([id, s]) => !fetching && s.state === 'error' && state.settings.platforms[id]);
  const fl = $('fail-links');
  fl.hidden = !failedPlatforms.length;
  if (failedPlatforms.length) {
    const q = { role: p.roles[0] || p.skills[0] || '', location: state.cache.location || p.location, hours: state.settings.hours };
    fl.innerHTML = `<b>Couldn’t load ${failedPlatforms.map(([id]) => esc(platformById(id).name)).join(', ')} automatically.</b> Search them directly in your browser: ${failedPlatforms.map(([id]) => searchUrl(id, q) ? `<button class="ptag link" style="--c:${platformById(id).color}" data-act="open" data-url="${esc(searchUrl(id, q))}"><i></i>${esc(platformById(id).name)} ${ICON_EXT}</button>` : '').join(' ')}`;
  }

  const list = $('job-list');
  if (fetching) {
    $('jobs-meta').textContent = 'Searching job sites for the latest postings…';
    list.innerHTML = '<div class="job skeleton"></div>'.repeat(4);
    return;
  }
  if (!state.cache) {
    $('jobs-meta').textContent = '';
    list.innerHTML = `<div class="card empty-state"><h3>Ready when you are</h3><p class="muted">We’ll search LinkedIn, Naukri, Indeed, Foundit and company career pages for jobs posted in the last ${esc(TIME_OPTIONS.find(o => o[0] === state.settings.hours)?.[1] || '24 hours')} that match your roles and skills.</p><button class="btn primary lg" data-act="fetch">Get latest jobs</button></div>`;
    return;
  }
  const rows = visibleJobs();
  const hidden = state.cache.jobs.length - rows.length;
  $('jobs-meta').innerHTML = `<b>${rows.length}</b> job${rows.length === 1 ? '' : 's'}${hidden > 0 ? ` <span class="muted">· ${hidden} hidden by filters</span>` : ''} <span class="muted">· fetched ${esc(ago(state.cache.fetchedAt))}</span>`;
  if (!rows.length) {
    list.innerHTML = `<div class="card empty-state"><h3>No jobs match right now</h3><p class="muted">${state.cache.jobs.length ? 'Try a lower minimum match, a longer time range, or clear the search.' : 'Nothing was returned. Try a longer time range, add more roles, or fetch again in a while.'}</p>${failedPlatforms.length ? `<ul class="errs">${failedPlatforms.map(([id, s]) => `<li><b>${esc(platformById(id).name)}</b> — ${esc(s.message)}</li>`).join('')}</ul>` : ''}</div>`;
    return;
  }
  list.innerHTML = rows.map(j => jobCard(j)).join('');
}

async function fetchJobs() {
  if (fetching || !state.profile) return;
  const p = state.profile, s = state.settings;
  const enabled = s.platforms;
  if (!PLATFORMS.some(x => enabled[x.id])) { toast('Turn on at least one platform.'); return; }
  const hours = s.hours;
  const location = $('job-location').value.trim() || p.location;
  fetching = true; liveStatus = {};
  $('fetch').disabled = true; $('fetch-label').textContent = 'Searching…';
  go('jobs');
  const ctx = {
    roles: p.roles.length ? p.roles : p.skills.slice(0, 2), skills: p.skills, location, hours,
    careerPages: s.careerPages
  };
  const raw = await fetchAll(ctx, enabled, (id, st) => { liveStatus[id] = st; if (page === 'jobs') renderPlatformChips(); });
  const seen = new Set(state.seen);
  const jobs = buildJobs(raw, p, hours).map(j => ({ ...j, isNew: !seen.has(j.id) }));
  jobs.forEach(j => seen.add(j.id));
  state.seen = [...seen].slice(-4000);
  state.cache = { fetchedAt: Date.now(), hours, location, jobs, status: liveStatus };
  fetching = false;
  $('fetch').disabled = false; $('fetch-label').textContent = 'Get latest jobs';
  try { await persist('cache', 'seen'); } catch { toast('Results could not be stored, but are shown for this session.'); }
  if (page === 'jobs') renderJobs();
  const ok = Object.values(liveStatus).filter(x => x.state === 'ok').length, bad = Object.values(liveStatus).filter(x => x.state === 'error').length;
  toast(`${jobs.length} job${jobs.length === 1 ? '' : 's'} found${bad ? ` · ${bad} source${bad === 1 ? '' : 's'} unavailable` : ''}${ok === 0 && bad ? ' — see the platform chips for why' : ''}`);
}

// ------------------------------------------------------------------ saved / apply
const findJob = id => state.cache?.jobs.find(j => j.id === id) || savedItem(id);

async function toggleSave(id) {
  const existing = savedItem(id);
  if (existing) state.saved = state.saved.filter(s => s.id !== id);
  else {
    const j = state.cache?.jobs.find(x => x.id === id);
    if (!j) return;
    const { isNew, ...rest } = j;
    state.saved.unshift({ ...rest, status: 'Saved', savedAt: Date.now(), notes: '' });
  }
  await persist('saved');
  paintShell();
}

function setStatus(item, status) {
  const now = Date.now();
  item.status = status;
  if (['Applied', 'Interview', 'Offer'].includes(status)) item.appliedAt ||= now;
  if (['Interview', 'Offer'].includes(status)) item.interviewAt ||= now;
  if (status === 'Offer') item.offerAt ||= now;
}

async function applyTo(id) {
  const j = findJob(id);
  if (!j || !safeUrl(j.url)) { toast('This job has no apply link.'); return; }
  if (!savedItem(id)) await toggleSave(id);
  openUrl(j.url);
  const item = savedItem(id);
  if (item && item.status === 'Saved') {
    toast('Opened the apply page in a new tab.', { label: 'Mark as applied', run: async () => { setStatus(item, 'Applied'); await persist('saved'); refreshPage(); toast('Marked as applied.'); } });
  }
  refreshPage();
}

function renderSaved() {
  const counts = Object.fromEntries(STATUSES.map(s => [s, state.saved.filter(x => x.status === s).length]));
  $('saved-tabs').innerHTML = ['All', ...STATUSES].map(s => `<button class="${savedFilter === s ? 'on' : ''}" data-act="saved-filter" data-id="${s}" aria-pressed="${savedFilter === s}">${s}<em>${s === 'All' ? state.saved.length : counts[s]}</em></button>`).join('');
  const rows = state.saved.filter(x => savedFilter === 'All' || x.status === savedFilter);
  $('saved-list').innerHTML = rows.length ? rows.map(j => jobCard(j, { tracking: true })).join('')
    : `<div class="card empty-state"><h3>${state.saved.length ? `Nothing marked “${esc(savedFilter)}”` : 'No saved jobs yet'}</h3><p class="muted">${state.saved.length ? 'Change a job’s status to see it here.' : 'Tap the bookmark on any job you like and it will wait for you here.'}</p>${state.saved.length ? '' : '<button class="btn primary" data-act="to-jobs">Browse jobs</button>'}</div>`;
}

function refreshPage() {
  paintShell();
  if (page === 'jobs') renderJobs();
  if (page === 'saved') renderSaved();
  if (page === 'analytics') $('analytics').innerHTML = renderAnalytics(state);
}

// ------------------------------------------------------------------ events
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id } = el.dataset;
  if (act === 'fetch') fetchJobs();
  else if (act === 'save') { await toggleSave(id); refreshPage(); }
  else if (act === 'apply') applyTo(id);
  else if (act === 'open') openUrl(el.dataset.url);
  else if (act === 'remove') { state.saved = state.saved.filter(s => s.id !== id); await persist('saved'); refreshPage(); toast('Removed from saved.'); }
  else if (act === 'platform') { state.settings.platforms[id] = !state.settings.platforms[id]; await persist('settings'); renderJobs(); }
  else if (act === 'hours') { state.settings.hours = Number(id); await persist('settings'); renderJobs(); }
  else if (act === 'saved-filter') { savedFilter = id; renderSaved(); }
  else if (act === 'to-jobs') go('jobs');
});
document.addEventListener('change', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.dataset.act === 'status') {
    const item = savedItem(el.dataset.id);
    if (item) { setStatus(item, el.value); await persist('saved'); renderSaved(); paintShell(); }
  } else if (el.dataset.act === 'notes') {
    const item = savedItem(el.dataset.id);
    if (item) { item.notes = el.value.trim(); await persist('saved'); }
  }
});
$('fetch').addEventListener('click', fetchJobs);
let searchTimer;
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderJobs, 150); });
$('job-location').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderJobs, 150); });
$('min-match').addEventListener('change', async e => { state.settings.minMatch = Number(e.target.value); await persist('settings'); renderJobs(); });
$('sort').addEventListener('change', async e => { state.settings.sort = e.target.value; await persist('settings'); renderJobs(); });

const agent = initAgent({ state, persist, fetchAll, buildJobs, scoreJob, toast, paintShell });

// ------------------------------------------------------------------ start
(async () => {
  try { await load(); } catch { toast('Could not load saved data.'); }
  paintShell();
  go(state.profile ? 'jobs' : 'profile');
})();
