// Job sources. Each provider returns normalized jobs:
// { title, company, location, url, postedAt, snippet, tags, experience, salary, via }
// Public job-site pages change often and some sites block automated access, so every provider
// fails independently and visibly.
import { enc, slug, norm, titleCase, parseRelative, htmlToText, safeUrl } from './util.js';
import { roleOverlap } from './match.js';

const TIMEOUT = 15000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getText(url, { headers, credentials = 'omit', signal } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  signal?.addEventListener('abort', () => ctrl.abort());
  try {
    const res = await fetch(url, { headers, credentials, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally { clearTimeout(timer); }
}
const getJson = async (url, opts) => JSON.parse(await getText(url, { ...opts, headers: { Accept: 'application/json', ...(opts?.headers || {}) } }));

/** Run one task per search term; succeed if at least one worked. */
async function collect(tasks) {
  const settled = await Promise.allSettled(tasks.map(t => t()));
  const ok = settled.filter(s => s.status === 'fulfilled');
  if (!ok.length && settled.length) throw settled[0].reason;
  return ok.flatMap(s => s.value);
}

const days = hours => Math.max(1, Math.ceil(hours / 24));
const asMs = v => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e11 ? v * 1000 : v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

// ---------------------------------------------------------------- LinkedIn (public guest listings)
// Requests are sequential and gently paced: LinkedIn throttles bursts (HTTP 429) quickly.
async function linkedinPage(url, signal) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await getText(url, { signal, credentials: 'include' }); }
    catch (e) {
      if (!/HTTP (429|999|503)/.test(String(e.message)) || attempt === 2) throw e;
      await sleep(1500 * (attempt + 1));
    }
  }
}

async function linkedin({ roles, location, hours, signal }) {
  const secs = Math.max(3600, Math.round(hours * 3600));
  const out = [];
  let firstError;
  for (const role of roles.slice(0, 3)) {
    for (const start of [0, 10, 20]) {
      const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${enc(role)}&location=${enc(location || 'India')}&f_TPR=r${secs}&sortBy=DD&start=${start}`;
      let cards;
      try {
        await sleep(start || out.length ? 700 : 0);
        const html = await linkedinPage(url, signal);
        cards = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('li')];
      } catch (e) { firstError ||= e; break; }
      for (const li of cards) {
        const a = li.querySelector('a.base-card__full-link');
        const time = li.querySelector('time');
        out.push({
          title: li.querySelector('.base-search-card__title')?.textContent.trim(),
          company: li.querySelector('.base-search-card__subtitle')?.textContent.trim(),
          location: li.querySelector('.job-search-card__location')?.textContent.trim(),
          url: a ? safeUrl(a.href.split('?')[0]) : '',
          postedAt: parseRelative(time?.textContent) || asMs(time?.getAttribute('datetime'))
        });
      }
      if (cards.length < 10) break;
    }
  }
  if (!out.length && firstError) throw firstError;
  return out;
}

// ---------------------------------------------------------------- Naukri / Indeed / Foundit
// These sites reject background requests (bot protection), so their search page is opened in a
// background tab of this browser — with your own session — and the results are read from the page.
// The extractors below run inside that page, so they must be self-contained.
function extractNaukri() {
  const text = (el, sel) => el.querySelector(sel)?.textContent.trim() || '';
  const blocked = /captcha|access denied|are you a robot|unusual traffic/i.test(document.title + ' ' + (document.body?.innerText || '').slice(0, 400));
  const cards = [...document.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, .jobTuple')];
  return { blocked, jobs: cards.map(c => {
    const a = c.querySelector('a.title');
    return { title: a?.textContent.trim(), url: a?.href, company: text(c, 'a.comp-name, .comp-name'), location: text(c, '.locWdth, .loc-wrap'),
      experience: text(c, '.expwdth, .exp-wrap'), salary: text(c, '.sal-wrap, .sal'), posted: text(c, '.job-post-day'), snippet: text(c, '.job-desc'),
      tags: [...c.querySelectorAll('.tags-gt li, .tag-li')].map(x => x.textContent.trim()) };
  }) };
}

function extractIndeed() {
  const text = (el, sel) => el.querySelector(sel)?.textContent.trim() || '';
  const blocked = /just a moment|captcha|verify you are human|access denied/i.test(document.title + ' ' + (document.body?.innerText || '').slice(0, 400));
  const cards = [...document.querySelectorAll('.job_seen_beacon, div.cardOutline')];
  return { blocked, jobs: cards.map(c => {
    const a = c.querySelector('h2.jobTitle a, a.jcs-JobTitle');
    const jk = a?.getAttribute('data-jk') || new URL(a?.href || 'https://x', location.href).searchParams.get('jk');
    return { title: text(c, 'h2.jobTitle') || a?.textContent.trim(), url: jk ? `${location.origin}/viewjob?jk=${jk}` : a?.href,
      company: text(c, '[data-testid="company-name"]'), location: text(c, '[data-testid="text-layout"]'), salary: text(c, '[class*="salary-snippet"], .salary-snippet-container'),
      posted: text(c, '[data-testid="myJobsStateDate"], .date').replace(/^(posted|active)\s*/i, ''), snippet: text(c, '.job-snippet, [class*="snippet"]') };
  }) };
}

function extractFoundit() {
  const text = (el, sel) => el.querySelector(sel)?.textContent.replace(/\s+/g, ' ').trim() || '';
  const blocked = /captcha|access denied|verify you are human|just a moment/i.test(document.title + ' ' + (document.body?.innerText || '').slice(0, 400));
  // Cards have no links; each card's id is the job id and /job/<id> opens the posting.
  const jobs = [...document.querySelectorAll('.cardContainer[id]')].map(c => ({
    title: text(c, '.jobTitle'), url: `${location.origin}/job/${c.id}`, company: text(c, '.companyName'),
    location: text(c, '.location'), experience: text(c, '.experienceSalary .details'),
    posted: text(c, '.cardFooter').replace(/^posted\s*/i, '')
  }));
  return { blocked, jobs };
}

async function scrapeTab(url, extractor, signal) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    for (let i = 0; i < 30 && !signal?.aborted; i++) {
      if ((await chrome.tabs.get(tab.id)).status === 'complete') break;
      await sleep(500);
    }
    let last = { jobs: [] };
    for (let i = 0; i < 10 && !signal?.aborted; i++) {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractor });
      last = res?.result || last;
      if (last.blocked || last.jobs.length) break;
      await sleep(1500);
    }
    if (last.blocked) throw new Error('The site is blocking automated access (bot check). If it opens normally in Chrome, sign in or pass the check once and try again — some sites, Indeed in particular, may stay blocked.');
    if (!last.jobs.length) throw new Error('No results read from the page (none posted, or the page layout changed).');
    return last.jobs;
  } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
}

const fromPage = j => ({ ...j, url: safeUrl(j.url), postedAt: parseRelative(j.posted) });

async function viaTabs(roles, makeUrl, extractor, signal) {
  const out = [];
  let firstError;
  for (const role of roles.slice(0, 2)) {   // sequential, so only one extra tab is open at a time
    try { out.push(...(await scrapeTab(makeUrl(role), extractor, signal)).map(fromPage)); } catch (e) { firstError ||= e; }
  }
  if (!out.length && firstError) throw firstError;
  return out;
}

const naukri = ({ roles, location, hours, signal }) => viaTabs(roles,
  role => `https://www.naukri.com/${slug(role)}-jobs${location ? `-in-${slug(location)}` : ''}?jobAge=${[1, 3, 7, 15, 30].find(d => d >= days(hours)) || 30}`, extractNaukri, signal);

const indeed = ({ roles, location, hours, signal }) => viaTabs(roles,
  role => `https://in.indeed.com/jobs?q=${enc(role)}&l=${enc(location || 'India')}&fromage=${[1, 3, 7, 14].find(d => d >= days(hours)) || 14}&sort=date`, extractIndeed, signal);

// Foundit: its own JSON search endpoint. It rejects requests from an extension origin (HTTP 400), so the
// calls are made from inside a foundit.in tab (same-origin), exactly as the website itself does.
async function foundit({ roles, location, hours, signal }) {
  const urls = roles.slice(0, 4).map(role => `/middleware/jobsearch?start=0&limit=25&query=${enc(role)}&locations=${enc(location || 'India')}&sort=1&jobFreshness=${days(hours)}&searchType=basic`);
  const tab = await chrome.tabs.create({ url: 'https://www.foundit.in/', active: false });
  let results;
  try {
    for (let i = 0; i < 30 && !signal?.aborted; i++) {
      if ((await chrome.tabs.get(tab.id)).status === 'complete') break;
      await sleep(500);
    }
    [{ result: results } = {}] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, args: [urls],
      func: async list => Promise.all(list.map(async u => {
        try { const r = await fetch(u, { headers: { accept: 'application/json' } }); if (!r.ok) return { error: 'HTTP ' + r.status }; return { data: (await r.json())?.jobSearchResponse?.data || [] }; }
        catch (e) { return { error: String(e.message || e) }; }
      }))
    });
  } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
  if (!results?.length) throw new Error('Foundit did not respond.');
  if (results.every(r => r.error)) throw new Error(`Foundit search failed (${results[0].error}).`);
  return results.flatMap(r => r.data || []).map(j => {
    const path = j.seoJdUrl || j.jdUrl || (j.jobId ? `/job/${j.jobId}` : '');
    const loc = Array.isArray(j.locations) ? j.locations.map(l => l.city || l).join(', ') : String(j.locations || '');
    return {
      platform: 'foundit', via: 'Foundit', title: j.title, company: j.companyName, location: loc,
      url: safeUrl(path.startsWith('http') ? path : `https://www.foundit.in${path.startsWith('/') ? '' : '/'}${path}`),
      postedAt: asMs(j.createdAt) || parseRelative(j.updatedAt),
      snippet: '', tags: String(j.skills || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 15),
      experience: j.exp || '', salary: j.salary && !/^0-0/.test(j.salary) ? j.salary : ''
    };
  }).filter(j => j.title && j.company && j.url);
}

// ---------------------------------------------------------------- Company career pages (public ATS boards)
export const DEFAULT_CAREER_PAGES = ['greenhouse:stripe', 'greenhouse:cloudflare', 'lever:palantir', 'ashby:notion'];

async function careers({ roles, skills, hours, signal, careerPages }) {
  const relevant = j => roleOverlap(j.title, roles) >= 0.5 || skills.some(s => norm(j.title).includes(norm(s)));
  const jobs = (careerPages || []).map(entry => {
    const [ats, token] = entry.split(':').map(s => s.trim());
    return { ats: norm(ats), token };
  }).filter(e => e.token);
  return collect(jobs.map(({ ats, token }) => async () => {
    const company = titleCase(token.replace(/[-_]+/g, ' '));
    let list = [];
    if (ats === 'greenhouse') {
      const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${enc(token)}/jobs`, { signal });
      list = (d.jobs || []).map(j => ({ title: j.title, company: j.company_name || company, location: j.location?.name, url: j.absolute_url, postedAt: asMs(j.updated_at) || asMs(j.first_published), via: 'Greenhouse' }));
    } else if (ats === 'lever') {
      const d = await getJson(`https://api.lever.co/v0/postings/${enc(token)}?mode=json`, { signal });
      list = d.map(j => ({ title: j.text, company, location: j.categories?.location, url: j.hostedUrl, postedAt: asMs(j.createdAt), snippet: String(j.descriptionPlain || '').slice(0, 500), via: 'Lever' }));
    } else if (ats === 'ashby') {
      const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${enc(token)}`, { signal });
      list = (d.jobs || []).map(j => ({ title: j.title, company, location: j.location, url: j.jobUrl, postedAt: asMs(j.publishedAt), snippet: String(j.descriptionPlain || '').slice(0, 500), via: 'Ashby' }));
    } else throw new Error(`Unknown career page type "${ats}"`);
    return list.filter(relevant);
  }));
}

// ---------------------------------------------------------------- Remote-first boards with open APIs
async function remotive({ roles, signal }) {
  return collect(roles.slice(0, 3).map(role => async () => {
    const d = await getJson(`https://remotive.com/api/remote-jobs?search=${enc(role)}&limit=40`, { signal });
    return (d.jobs || []).map(j => ({
      title: j.title, company: j.company_name, location: `Remote · ${j.candidate_required_location || 'Worldwide'}`, url: safeUrl(j.url),
      postedAt: asMs(j.publication_date), tags: j.tags || [], snippet: htmlToText(j.description, 500), salary: j.salary || ''
    }));
  }));
}

async function arbeitnow({ roles, skills, signal }) {
  const d = await getJson('https://www.arbeitnow.com/api/job-board-api', { signal });
  return (d.data || [])
    .filter(j => roleOverlap(j.title, roles) >= 0.5 || skills.some(s => norm(j.title).includes(norm(s))))
    .map(j => ({ title: j.title, company: j.company_name, location: j.remote ? `Remote · ${j.location}` : j.location, url: safeUrl(j.url), postedAt: asMs(j.created_at), tags: j.tags || [], snippet: htmlToText(j.description, 500) }));
}

export const PLATFORMS = [
  { id: 'linkedin', name: 'LinkedIn', color: '#0a66c2', run: linkedin, on: true },
  { id: 'naukri', name: 'Naukri', color: '#ff7555', run: naukri, on: true },
  { id: 'indeed', name: 'Indeed', color: '#7c3aed', run: indeed, on: true },
  { id: 'foundit', name: 'Foundit', color: '#d6247a', run: foundit, on: true },
  { id: 'careers', name: 'Career pages', color: '#059669', run: careers, on: true },
  { id: 'remotive', name: 'Remotive', color: '#d97706', run: remotive, on: true },
  { id: 'arbeitnow', name: 'Arbeitnow', color: '#64748b', run: arbeitnow, on: false }
];

/** A normal search page on the site, for platforms that can't be read automatically. */
export function searchUrl(id, { role, location, hours }) {
  const d = Math.max(1, Math.ceil(hours / 24));
  if (id === 'naukri') return `https://www.naukri.com/${slug(role)}-jobs${location ? `-in-${slug(location)}` : ''}?jobAge=${[1, 3, 7, 15, 30].find(x => x >= d) || 30}`;
  if (id === 'indeed') return `https://in.indeed.com/jobs?q=${enc(role)}&l=${enc(location || 'India')}&fromage=${[1, 3, 7, 14].find(x => x >= d) || 14}&sort=date`;
  if (id === 'foundit') return `https://www.foundit.in/srp/results?query=${enc(role)}${location ? `&locations=${enc(location)}` : ''}&jobFreshness=${d}`;
  if (id === 'linkedin') return `https://www.linkedin.com/jobs/search/?keywords=${enc(role)}&location=${enc(location || 'India')}&f_TPR=r${hours * 3600}&sortBy=DD`;
  return '';
}
export const platformById = id => PLATFORMS.find(p => p.id === id) || { id, name: id, color: '#64748b' };

function friendly(e) {
  const m = String(e?.message || e);
  if (/HTTP (401|403|406|429)/.test(m)) return 'Blocked by the site right now. Try again later or sign in to it in Chrome.';
  if (/error page/i.test(m)) return 'The site could not be opened from this browser or network (the page failed to load). Check that you can open it in Chrome.';
  if (/abort/i.test(m)) return 'Timed out.';
  if (/JSON|Unexpected token/.test(m)) return 'The site returned a page instead of data (blocked or changed).';
  if (/Failed to fetch|NetworkError/.test(m)) return 'Could not reach the site. Check your connection.';
  return m;
}

/** Fetch every enabled platform in parallel. Reports progress per platform; never throws. */
export async function fetchAll(ctx, enabled, onStatus) {
  const raw = [];
  await Promise.all(PLATFORMS.filter(p => enabled[p.id]).map(async p => {
    onStatus(p.id, { state: 'loading' });
    try {
      const urls = new Set();
      const jobs = (await p.run(ctx)).filter(j => j && j.title && j.url && !urls.has(j.url) && urls.add(j.url)).map(j => ({ ...j, platform: p.id }));
      raw.push(...jobs);
      onStatus(p.id, { state: 'ok', count: jobs.length });
    } catch (e) {
      onStatus(p.id, { state: 'error', message: friendly(e) });
    }
  }));
  return raw;
}
