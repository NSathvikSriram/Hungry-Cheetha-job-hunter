// Tools the job-hunting agent can call. The model never runs these: it asks, our code runs them
// and sends the result back. Every tool has a clear name, a described schema, ONE job, and errors
// that tell the model what was wrong and what to try next.

// ---------------------------------------------------------------- argument validation
/** Check tool arguments against the tool's schema. Returns a list of problems (empty = fine). */
export function validateArgs(schema, args) {
  const errs = [];
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return ['arguments must be a JSON object'];
  for (const key of schema.required || []) if (args[key] === undefined || args[key] === null || args[key] === '') errs.push(`missing required argument "${key}"`);
  for (const [key, val] of Object.entries(args)) {
    const spec = schema.properties?.[key];
    if (!spec) { errs.push(`unknown argument "${key}" (allowed: ${Object.keys(schema.properties || {}).join(', ') || 'none'})`); continue; }
    const t = Array.isArray(val) ? 'array' : typeof val;
    if (spec.type === 'number' && (t !== 'number' || !Number.isFinite(val))) errs.push(`"${key}" must be a number, you sent ${JSON.stringify(val)}`);
    else if (spec.type === 'string' && t !== 'string') errs.push(`"${key}" must be a string, you sent ${JSON.stringify(val)}`);
    else if (spec.type === 'array' && t !== 'array') errs.push(`"${key}" must be an array, you sent ${JSON.stringify(val)}`);
    else if (spec.type === 'number') {
      if (spec.minimum !== undefined && val < spec.minimum) errs.push(`"${key}" must be at least ${spec.minimum}, you sent ${val}`);
      if (spec.maximum !== undefined && val > spec.maximum) errs.push(`"${key}" must be at most ${spec.maximum}, you sent ${val}`);
    }
  }
  return errs;
}

// ---------------------------------------------------------------- safe calculator (no eval)
/** + - * / % ** ^ and parentheses, with a few helpers. Throws a teaching Error on bad input. */
export function calculate(expression) {
  const src = String(expression).replace(/\s+/g, '');
  if (!src) throw new Error('expression is empty. Example: "(72+85+64)/3"');
  if (!/^[0-9+\-*/%^().,a-z]+$/i.test(src)) throw new Error(`expression "${expression}" has characters I cannot use. Allowed: digits, + - * / % ^ ( ) and the functions avg, sum, min, max, round, sqrt, exp.`);
  let i = 0;
  const FN = {
    avg: a => a.reduce((x, y) => x + y, 0) / a.length, sum: a => a.reduce((x, y) => x + y, 0),
    min: a => Math.min(...a), max: a => Math.max(...a), round: a => Math.round(a[0]), sqrt: a => Math.sqrt(a[0]), exp: a => Math.exp(a[0])
  };
  const peek = () => src[i];
  function number() {
    const m = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (!m) throw new Error(`expected a number at position ${i + 1} of "${expression}"`);
    i += m[0].length; return Number(m[0]);
  }
  function primary() {
    if (peek() === '(') { i++; const v = sum(); if (peek() !== ')') throw new Error(`missing ")" in "${expression}"`); i++; return v; }
    if (peek() === '-') { i++; return -power(); }
    if (peek() === '+') { i++; return power(); }
    const name = /^[a-z]+/i.exec(src.slice(i));
    if (name) {
      const fn = FN[name[0].toLowerCase()];
      if (!fn) throw new Error(`unknown function "${name[0]}". Available: ${Object.keys(FN).join(', ')}`);
      i += name[0].length;
      if (peek() !== '(') throw new Error(`function ${name[0]} needs parentheses, e.g. ${name[0]}(1,2,3)`);
      i++; const args = [];
      if (peek() !== ')') { args.push(sum()); while (peek() === ',') { i++; args.push(sum()); } }
      if (peek() !== ')') throw new Error(`missing ")" after ${name[0]}(`);
      i++;
      if (!args.length) throw new Error(`${name[0]}() needs at least one number`);
      return fn(args);
    }
    return number();
  }
  function power() { let b = primary(); if (src.startsWith('**', i) || peek() === '^') { i += peek() === '^' ? 1 : 2; b = b ** power(); } return b; }
  function product() { let v = power(); for (;;) { const c = peek(); if (c === '*' && src[i + 1] !== '*') { i++; v *= power(); } else if (c === '/') { i++; const d = power(); if (d === 0) throw new Error('division by zero'); v /= d; } else if (c === '%') { i++; v %= power(); } else return v; } }
  function sum() { let v = product(); for (;;) { const c = peek(); if (c === '+') { i++; v += product(); } else if (c === '-') { i++; v -= product(); } else return v; } }
  const out = sum();
  if (i < src.length) throw new Error(`could not understand "${src.slice(i)}" in "${expression}"`);
  if (!Number.isFinite(out)) throw new Error('result is not a finite number');
  return Math.round(out * 1e6) / 1e6;
}

// ---------------------------------------------------------------- the tools
/**
 * env (supplied by the extension page):
 *   getProfile() → profile | null          search({role, location, hours}) → { jobs, platforms }
 *   score(job) → { percent, matched, expFit }      saveJob(job) → 'saved' | 'already'
 *   listSaved() → saved jobs         removeSaved(jobId) → 'removed' | 'not saved'
 * `memory` holds jobs found during this run, so later tools can refer to them by short id (J1, J2…).
 */
export function createTools(env) {
  const memory = { jobs: new Map(), order: [], saved: new Map() };   // J1… = found by search, S1… = already in Saved
  const hoursAgo = j => (j.postedAt ? Math.max(0, Math.round((Date.now() - j.postedAt) / 3600e3)) : null);
  const need = id => {
    const j = memory.jobs.get(String(id).toUpperCase());
    if (!j) throw new Error(`Job id "${id}" not found. ${memory.order.length ? `Valid ids from your last search: ${memory.order.slice(0, 12).join(', ')}${memory.order.length > 12 ? ', …' : ''}.` : 'No search has run yet — call search_jobs first.'}`);
    return j;
  };

  const tools = [
    {
      name: 'get_profile',
      description: 'Returns the user’s confirmed profile: target roles, skills, years of experience and preferred city. Read-only. Call this first so you know what to search for.',
      parameters: { type: 'object', properties: {}, required: [] },
      run: () => {
        const p = env.getProfile();
        if (!p) throw new Error('The user has not confirmed a profile yet. Ask them to upload a resume on the Profile page.');
        return { roles: p.roles, skills: p.skills, years_experience: p.experience, city: p.location || '' };
      }
    },
    {
      name: 'search_jobs',
      description: 'Fetches LIVE job postings for one role from the job sites the user enabled (LinkedIn, Foundit, career pages…). Read-only. Returns short job summaries with ids like J1. Call once per role.',
      parameters: {
        type: 'object',
        properties: {
          role: { type: 'string', description: 'Job title to search, e.g. "Java Developer"' },
          location: { type: 'string', description: 'City or "Remote", e.g. "Hyderabad". Optional — defaults to the profile city.' },
          hours: { type: 'number', minimum: 1, maximum: 720, description: 'Only jobs posted within this many hours. 24 = last day, 168 = last week. Default 24.' }
        },
        required: ['role']
      },
      run: async ({ role, location, hours = 24 }) => {
        const found = await env.search({ role, location, hours });
        found.jobs.forEach(j => {
          const key = `J${memory.order.length + 1}`;
          const dup = [...memory.jobs.entries()].find(([, x]) => x.id === j.id);
          if (dup) return;
          memory.jobs.set(key, j); memory.order.push(key);
        });
        const keys = [...memory.jobs.entries()].filter(([, j]) => found.jobs.some(f => f.id === j.id)).map(([k]) => k);
        return {
          found: found.jobs.length,
          sites: found.platforms,
          jobs: keys.slice(0, 15).map(k => { const j = memory.jobs.get(k); return { id: k, title: j.title, company: j.company, location: j.location || '', site: j.via || j.platform, posted_hours_ago: hoursAgo(j) }; }),
          note: found.jobs.length > 15 ? `Showing 15 of ${found.jobs.length}. Use rank_jobs to pick the best.` : found.jobs.length ? undefined : 'No jobs found. Try a broader role, a bigger hours value, or no location.'
        };
      }
    },
    {
      name: 'rank_jobs',
      description: 'Scores jobs from your earlier search against the user’s skills and roles (match percent 0-100) and returns the best ones, highest first. Read-only. Use after search_jobs.',
      parameters: {
        type: 'object',
        properties: {
          job_ids: { type: 'array', items: { type: 'string' }, description: 'Ids from search_jobs, e.g. ["J1","J2"]. Omit to rank every job found so far.' },
          top_n: { type: 'number', minimum: 1, maximum: 10, description: 'How many to return. Default 3.' }
        },
        required: []
      },
      run: ({ job_ids, top_n = 3 }) => {
        if (!memory.order.length) throw new Error('Nothing to rank yet — call search_jobs first.');
        const ids = job_ids && job_ids.length ? job_ids : memory.order;
        const ranked = ids.map(id => { const j = need(id); const s = env.score(j); return { id: String(id).toUpperCase(), title: j.title, company: j.company, site: j.via || j.platform, match_percent: s.percent, matched_skills: s.matched, experience_fit: s.expFit || 'unknown' }; })
          .sort((a, b) => b.match_percent - a.match_percent).slice(0, top_n);
        return { ranked };
      }
    },
    {
      name: 'save_job',
      description: 'Saves one OR SEVERAL jobs to the user’s Saved section so they can apply later. Pass all ids in ONE call. This changes the user’s data — only call it when the user asked you to save something. Needs ids from search_jobs.',
      parameters: { type: 'object', properties: { job_ids: { type: 'array', items: { type: 'string' }, description: 'Ids from search_jobs, e.g. ["J3"] or ["J3","J4","J5"]' } }, required: ['job_ids'] },
      run: async ({ job_ids }) => {
        if (!job_ids.length) throw new Error('job_ids is empty. Pass at least one id such as ["J1"].');
        const jobs = job_ids.map(need);   // throws a teaching error for the first unknown id, before saving anything
        const out = [];
        for (const j of jobs) out.push({ job: `${j.title} at ${j.company}`, result: (await env.saveJob(j)) === 'already' ? 'already saved' : 'saved' });
        return { saved_count: out.filter(o => o.result === 'saved').length, results: out };
      }
    },
    {
      name: 'list_saved_jobs',
      description: 'Lists the jobs already in the user’s Saved section, with ids like S1 and their status (Saved, Applied, Interview…). Read-only. Call this before removing anything, or to answer questions about what is saved.',
      parameters: { type: 'object', properties: {}, required: [] },
      run: () => {
        const items = env.listSaved();
        memory.saved.clear();
        items.forEach((j, i) => memory.saved.set(`S${i + 1}`, j));
        if (!items.length) return { count: 0, jobs: [], note: 'The Saved section is empty.' };
        return { count: items.length, jobs: items.slice(0, 30).map((j, i) => ({ id: `S${i + 1}`, title: j.title, company: j.company, status: j.status || 'Saved', site: j.via || j.platform })) };
      }
    },
    {
      name: 'remove_saved_job',
      description: 'Removes jobs from the user’s Saved section. This DELETES saved data — only call it when the user asked you to remove something. Needs ids from list_saved_jobs (S1, S2…) or search_jobs (J1…). Pass ["all"] only if the user asked to clear the whole list.',
      parameters: { type: 'object', properties: { job_ids: { type: 'array', items: { type: 'string' }, description: 'Ids to remove, e.g. ["S1","S3"], or ["all"] to empty the Saved list.' } }, required: ['job_ids'] },
      run: async ({ job_ids }) => {
        if (!job_ids.length) throw new Error('job_ids is empty. Pass at least one id such as ["S1"]. Call list_saved_jobs to see them.');
        let targets;
        if (job_ids.length === 1 && String(job_ids[0]).toLowerCase() === 'all') {
          if (!memory.saved.size) env.listSaved().forEach((j, i) => memory.saved.set(`S${i + 1}`, j));
          targets = [...memory.saved.values()];
        } else {
          targets = job_ids.map(id => {
            const key = String(id).toUpperCase();
            const j = memory.saved.get(key) || memory.jobs.get(key);
            if (!j) throw new Error(`Id "${id}" not found. ${memory.saved.size ? `Saved ids: ${[...memory.saved.keys()].slice(0, 15).join(', ')}.` : 'Call list_saved_jobs first to get ids.'}`);
            return j;
          });
        }
        const removed = [];
        for (const j of targets) if (await env.removeSaved(j.id) === 'removed') removed.push(`${j.title} at ${j.company}`);
        memory.saved.clear();   // ids shift after a removal — the model must list again
        return { removed_count: removed.length, removed, note: removed.length ? 'Ids changed. Call list_saved_jobs again if you need more ids.' : 'Nothing was removed — those jobs were not in the Saved list.' };
      }
    },
    {
      name: 'calculate',
      description: 'Evaluates an arithmetic expression exactly. Use it for ANY maths (averages, totals, percentages) instead of computing in your head. Supports + - * / % ^ ( ) and avg, sum, min, max, round, sqrt, exp.',
      parameters: { type: 'object', properties: { expression: { type: 'string', description: 'For example "avg(82,76,71)" or "(3*4)+2^3"' } }, required: ['expression'] },
      run: ({ expression }) => ({ expression, result: calculate(expression) })
    }
  ];
  return { tools, memory };
}

/**
 * Run one tool call the way the course teaches: unknown tool, bad arguments, or a thrown error
 * never crash the loop — they become a message the model can read and fix.
 */
export async function runTool(tools, name, args) {
  const tool = tools.find(t => t.name === name);
  if (!tool) return { ok: false, content: { error: `Unknown tool "${name}". Available tools: ${tools.map(t => t.name).join(', ')}.` } };
  const problems = validateArgs(tool.parameters, args ?? {});
  if (problems.length) return { ok: false, content: { error: `Bad arguments for ${name}: ${problems.join('; ')}. Expected: ${JSON.stringify(tool.parameters.properties)}` } };
  try { return { ok: true, content: await tool.run(args ?? {}) }; }
  catch (e) { return { ok: false, content: { error: `${name} failed: ${e.message}` } }; }
}
