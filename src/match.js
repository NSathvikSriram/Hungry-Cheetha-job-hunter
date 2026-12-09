// Scoring, de-duplication and filtering of fetched jobs against the confirmed profile.
import { norm, hasTerm, hash } from './util.js';
import { SKILLS } from './skills.js';

const STOP = new Set(['senior', 'sr', 'junior', 'jr', 'lead', 'principal', 'staff', 'i', 'ii', 'iii', 'iv', 'associate', 'the', 'a', 'and', 'of', 'for', 'to', 'in']);
const SYN = { engineer: 'dev', developer: 'dev', programmer: 'dev', swe: 'dev' };

const tokens = s => norm(s).split(/[\s,/()|\-–—:]+/).map(t => t.replace(/\.+$/, '')).filter(t => t && !STOP.has(t)).map(t => SYN[t] || t);

/** 0..1 — how much of the wanted role appears in the job title. */
export function roleOverlap(title, roles) {
  const tt = new Set(tokens(title));
  let best = 0;
  for (const role of roles) {
    const rt = tokens(role);
    if (!rt.length) continue;
    best = Math.max(best, rt.filter(t => tt.has(t)).length / rt.length);
  }
  return best;
}

const ALL_SKILL_TERMS = SKILLS.map(([name, ...aliases]) => ({ name, terms: [name, ...aliases] }));

/** Skills (from the whole dictionary) mentioned in a block of job text. */
export function skillsIn(text) {
  return ALL_SKILL_TERMS.filter(s => s.terms.some(t => hasTerm(text, t))).map(s => s.name);
}

function parseExperience(str) {
  const m = String(str || '').match(/(\d+)\s*(?:-|to|–)\s*(\d+)/) || String(str || '').match(/(\d+)\s*\+/);
  if (!m) return null;
  return m[2] ? { min: Number(m[1]), max: Number(m[2]) } : { min: Number(m[1]), max: 99 };
}

export function scoreJob(job, profile) {
  const text = `${job.title} ${job.snippet || ''} ${(job.tags || []).join(' ')}`;
  const mine = profile.skills || [];
  const matched = mine.filter(s => {
    const entry = ALL_SKILL_TERMS.find(e => norm(e.name) === norm(s));
    return (entry ? entry.terms : [s]).some(t => hasTerm(text, t));
  });
  let role = roleOverlap(job.title, profile.roles || []);
  if (mine.some(s => hasTerm(job.title, s))) role = Math.max(role, 0.6);
  const hasBody = Boolean(job.snippet || (job.tags && job.tags.length));
  const skill = hasBody && mine.length ? Math.min(1, matched.length / Math.min(4, mine.length)) : null;
  const percent = skill === null ? Math.round(role * 88) : Math.round(100 * (0.55 * role + 0.45 * skill));
  const exp = parseExperience(job.experience);
  let expFit = null;
  if (exp && profile.experience !== null && profile.experience !== '' && profile.experience !== undefined) {
    const y = Number(profile.experience);
    expFit = y < exp.min - 1 ? 'under' : y > exp.max + 2 ? 'over' : 'fit';
  }
  return { percent: Math.max(0, Math.min(100, percent)), matched, expFit };
}

const PRIORITY = ['linkedin', 'naukri', 'indeed', 'foundit', 'careers', 'remotive', 'arbeitnow'];

/** Merge the same role at the same company seen on several platforms into one card. */
export function dedupe(rawJobs) {
  const map = new Map();
  for (const j of rawJobs) {
    const key = hash(`${norm(j.company)}|${norm(j.title).replace(/\s+/g, ' ')}`);
    const src = { platform: j.platform, via: j.via, url: j.url };
    if (!map.has(key)) { map.set(key, { ...j, id: key, sources: [src] }); continue; }
    const cur = map.get(key);
    if (!cur.sources.some(s => s.platform === src.platform && s.url === src.url)) cur.sources.push(src);
    if (!cur.snippet && j.snippet) cur.snippet = j.snippet;
    if (!cur.experience && j.experience) cur.experience = j.experience;
    if (!cur.salary && j.salary) cur.salary = j.salary;
    if (j.postedAt && (!cur.postedAt || j.postedAt > cur.postedAt)) cur.postedAt = j.postedAt;
    if ((j.tags || []).length) cur.tags = [...new Set([...(cur.tags || []), ...j.tags])];
  }
  for (const j of map.values()) {
    j.sources.sort((a, b) => PRIORITY.indexOf(a.platform) - PRIORITY.indexOf(b.platform));
    j.platform = j.sources[0].platform;
    j.via = j.sources[0].via;
    j.url = j.sources[0].url;
  }
  return [...map.values()];
}

export function buildJobs(raw, profile, hours) {
  const cutoff = Date.now() - hours * 3600e3 - 3600e3;
  const fresh = raw.filter(j => j.title && j.company && j.url && (!j.postedAt || j.postedAt >= cutoff));
  return dedupe(fresh).map(j => ({ ...j, ...scoreJob(j, profile) }));
}
