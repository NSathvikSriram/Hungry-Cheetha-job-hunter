// Analytics page: plain HTML/CSS charts computed from the last fetch and your saved jobs.
import { esc, norm, ago, dayKey } from './util.js';
import { platformById } from './providers.js';
import { skillsIn } from './match.js';

const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0);

function hbars(rows, { suffix = '' } = {}) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return `<div class="hbars">${rows.map(r => `<div class="hbar"><span class="hb-label" title="${esc(r.label)}">${esc(r.label)}</span><div class="hb-track"><div class="hb-fill" style="width:${Math.max(2, (100 * r.value) / max)}%;--c:${r.color || 'var(--accent)'}"></div></div><b>${r.value}${suffix}</b></div>`).join('')}</div>`;
}

function columns(cols) {
  const max = Math.max(1, ...cols.map(c => c.values.reduce((a, b) => a + b, 0)));
  return `<div class="cols">${cols.map(c => {
    const total = c.values.reduce((a, b) => a + b, 0);
    return `<div class="col" title="${esc(c.title || c.label)}"><b class="col-n">${total || ''}</b><div class="col-stack" style="height:${(100 * total) / max}%">${c.values.map((v, i) => (v ? `<i style="flex:${v};background:${c.colors[i]}"></i>` : '')).join('')}</div><span>${esc(c.label)}</span></div>`;
  }).join('')}</div>`;
}

const card = (title, sub, body, cls = '') => `<section class="card chart ${cls}"><h3>${title}</h3>${sub ? `<p class="muted small">${sub}</p>` : ''}${body}</section>`;
const empty = text => `<p class="muted small chart-empty">${text}</p>`;

export function renderAnalytics(state) {
  const jobs = state.cache?.jobs || [];
  const saved = state.saved;
  const mine = (state.profile?.skills || []).map(norm);
  const applied = saved.filter(s => s.appliedAt).length;
  const interviews = saved.filter(s => s.interviewAt).length;
  const offers = saved.filter(s => s.offerAt).length;
  const avg = jobs.length ? Math.round(jobs.reduce((a, j) => a + j.percent, 0) / jobs.length) : 0;
  const strong = jobs.filter(j => j.percent >= 70).length;

  if (!jobs.length && !saved.length) {
    return `<div class="card empty-state"><h3>Nothing to analyse yet</h3><p class="muted">Get your first batch of jobs and save a few — your numbers will appear here.</p></div>`;
  }

  // ---- derived data
  const byPlatform = {};
  jobs.forEach(j => j.sources.forEach(s => { byPlatform[s.platform] = (byPlatform[s.platform] || 0) + 1; }));
  const platformRows = Object.entries(byPlatform).sort((a, b) => b[1] - a[1]).map(([id, value]) => ({ label: platformById(id).name, value, color: platformById(id).color }));

  const buckets = [['<1h', 1], ['1–3h', 3], ['3–6h', 6], ['6–12h', 12], ['12–24h', 24], ['1–3d', 72], ['3–7d', 168], ['7d+', Infinity]];
  const fresh = buckets.map(([label]) => ({ label, values: [0], colors: ['var(--accent)'] }));
  let unknown = 0;
  jobs.forEach(j => {
    if (!j.postedAt) { unknown++; return; }
    const h = (Date.now() - j.postedAt) / 3600e3;
    fresh[buckets.findIndex(([, max]) => h < max)].values[0]++;
  });

  const demand = {};
  jobs.forEach(j => skillsIn(`${j.title} ${j.snippet || ''} ${(j.tags || []).join(' ')}`).forEach(s => { demand[s] = (demand[s] || 0) + 1; }));
  const demandRows = Object.entries(demand).sort((a, b) => b[1] - a[1]).slice(0, 10)
    .map(([label, value]) => ({ label, value, color: mine.includes(norm(label)) ? 'var(--accent)' : 'var(--warn)', have: mine.includes(norm(label)) }));
  const gap = demandRows.filter(r => !r.have).slice(0, 3).map(r => r.label);

  const companies = {};
  jobs.forEach(j => { companies[j.company] = (companies[j.company] || 0) + 1; });
  const companyRows = Object.entries(companies).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value }));

  const days = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
  const activity = days.map(d => {
    const k = dayKey(d.getTime());
    return {
      label: String(d.getDate()), title: `${d.toDateString()}`,
      values: [saved.filter(s => dayKey(s.savedAt) === k).length, saved.filter(s => s.appliedAt && dayKey(s.appliedAt) === k).length],
      colors: ['var(--accent-2)', 'var(--good)']
    };
  });
  const activityTotal = activity.reduce((a, c) => a + c.values[0] + c.values[1], 0);

  const funnel = [
    { label: 'Saved', value: saved.length, color: 'var(--accent-2)' },
    { label: 'Applied', value: applied, color: 'var(--accent)' },
    { label: 'Interview', value: interviews, color: 'var(--good)' },
    { label: 'Offer', value: offers, color: '#0f9d58' }
  ];

  // ---- insights
  const insights = [];
  if (platformRows[0]) insights.push(`<b>${esc(platformRows[0].label)}</b> has the most openings for you right now (${platformRows[0].value} of ${jobs.length}).`);
  if (strong) insights.push(`<b>${strong}</b> job${strong === 1 ? '' : 's'} match you at 70% or more — start there.`);
  if (gap.length) insights.push(`Skills employers ask for that aren’t on your profile: <b>${gap.map(esc).join(', ')}</b>.`);
  if (applied && saved.length) insights.push(`You’ve applied to <b>${pct(applied, saved.length)}%</b> of the jobs you saved.`);

  const kpi = (label, value, sub) => `<div class="kpi"><span>${label}</span><b>${value}</b><small>${sub}</small></div>`;
  return `
    <div class="kpis">
      ${kpi('Jobs found', jobs.length, state.cache ? `Fetched ${ago(state.cache.fetchedAt)}` : '—')}
      ${kpi('Avg. match', `${avg}%`, `${strong} strong match${strong === 1 ? '' : 'es'}`)}
      ${kpi('Saved', saved.length, 'in your list')}
      ${kpi('Applied', applied, `${pct(applied, saved.length)}% of saved`)}
      ${kpi('Interviews', interviews, applied ? `${pct(interviews, applied)}% of applied` : 'no applications yet')}
    </div>
    ${insights.length ? `<div class="card insights"><h3>Highlights</h3><ul>${insights.map(i => `<li>${i}</li>`).join('')}</ul></div>` : ''}
    <div class="chart-grid">
      ${card('Jobs by platform', 'Where the latest matching jobs were found', platformRows.length ? hbars(platformRows) : empty('Fetch jobs to see this.'))}
      ${card('Application funnel', 'From saved to offer', saved.length ? hbars(funnel) : empty('Save a job to start your funnel.'))}
      ${card('How fresh are the results', `Hours since posting${unknown ? ` · ${unknown} without a date` : ''}`, jobs.length ? columns(fresh) : empty('Fetch jobs to see this.'))}
      ${card('Your activity · last 14 days', `<span class="legend"><i style="background:var(--accent-2)"></i>Saved <i style="background:var(--good)"></i>Applied</span>`, activityTotal ? columns(activity) : empty('Save or apply to jobs and your activity shows up here.'))}
      ${card('Skills in demand', `<span class="legend"><i style="background:var(--accent)"></i>You have it <i style="background:var(--warn)"></i>Not on your profile</span>`, demandRows.length ? hbars(demandRows) : empty('Fetch jobs with descriptions to see skill demand.'), 'wide')}
      ${card('Top hiring companies', 'Most openings in this batch', companyRows.length ? hbars(companyRows) : empty('Fetch jobs to see this.'))}
    </div>`;
}
