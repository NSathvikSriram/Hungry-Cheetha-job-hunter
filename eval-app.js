(() => {
  // src/ai.js
  var PROVIDERS = {
    gemini: { label: "Gemini Flash", model: "gemini-3.5-flash-lite", keyHelp: "free key from Google AI Studio" },
    claude: { label: "Claude Haiku", model: "claude-haiku-5-5", keyHelp: "key from console.anthropic.com (paid credits)" }
  };
  var SYSTEM = `You extract a job-seeker profile from resume text.
Reply with ONE JSON object and nothing else, exactly in this shape:
{"roles": string[], "skills": string[], "years": number, "location": string}
- roles: 1 to 8 job titles the person should be searching for
- skills: up to 40 technical or professional skills found in the resume
- years: total years of professional experience as a number (0 if unknown)
- location: current city (empty string if unknown)
Use only information present in the resume. No markdown, no commentary.`;
  var FIELDS = ["roles", "skills", "years", "location"];
  function validateProfile(v) {
    const errs = [];
    if (!v || typeof v !== "object" || Array.isArray(v)) return ["reply must be a JSON object"];
    const strArr = (key2, min, max) => {
      if (!Array.isArray(v[key2])) return errs.push(`"${key2}" must be an array of strings`);
      if (v[key2].some((x) => typeof x !== "string" || !x.trim())) errs.push(`"${key2}" must contain only non-empty strings`);
      if (v[key2].length < min) errs.push(`"${key2}" must have at least ${min} item${min === 1 ? "" : "s"}`);
      if (v[key2].length > max) errs.push(`"${key2}" must have at most ${max} items`);
    };
    strArr("roles", 1, 8);
    strArr("skills", 0, 40);
    if (typeof v.years !== "number" || !Number.isFinite(v.years)) errs.push('"years" must be a number');
    else if (v.years < 0 || v.years > 60) errs.push('"years" must be between 0 and 60');
    if (typeof v.location !== "string") errs.push('"location" must be a string');
    const extra = Object.keys(v).filter((k) => !FIELDS.includes(k));
    if (extra.length) errs.push(`unexpected field(s): ${extra.join(", ")}`);
    return errs;
  }
  var normalizeProfile = (v) => ({
    roles: [...new Set(v.roles.map((s) => s.trim()))],
    skills: [...new Set(v.skills.map((s) => s.trim()))],
    experience: v.years,
    location: v.location.trim()
  });
  async function* lines(res) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (; ; ) {
      const { value, done } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        yield buf.slice(0, i).replace(/\r$/, "");
        buf = buf.slice(i + 1);
      }
      if (done) break;
    }
    if (buf.trim()) yield buf;
  }
  async function* sse(res) {
    for await (const line of lines(res)) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        yield JSON.parse(payload);
      } catch {
      }
    }
  }
  async function httpError(res, who) {
    let detail = "";
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
    }
    const keyHint = [400, 401, 403].includes(res.status) ? " Check your API key." : "";
    const credit = who === "Claude" && /credit/i.test(detail) ? " Your Anthropic account may be out of credit." : "";
    return new Error(`${who} returned HTTP ${res.status}.${keyHint}${credit} ${detail}`.trim());
  }
  async function streamGemini({ model, key: key2, messages, onToken, signal }) {
    if (!key2) throw new Error("Add your Gemini API key first.");
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key2 },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            required: FIELDS,
            properties: { roles: { type: "ARRAY", items: { type: "STRING" } }, skills: { type: "ARRAY", items: { type: "STRING" } }, years: { type: "NUMBER" }, location: { type: "STRING" } }
          }
        }
      })
    });
    if (!res.ok) throw await httpError(res, "Gemini");
    let text = "", usage = null;
    for await (const evt of sse(res)) {
      const piece = (evt.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
      if (piece) {
        text += piece;
        onToken?.(piece, text);
      }
      if (evt.usageMetadata) usage = { input: evt.usageMetadata.promptTokenCount || 0, output: evt.usageMetadata.candidatesTokenCount || 0 };
    }
    return { text, usage };
  }
  async function streamClaude({ model, key: key2, messages, onToken, signal }) {
    if (!key2) throw new Error("Add your Anthropic API key first.");
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key2,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
        // required for calls made from a browser page
      },
      body: JSON.stringify({ model, max_tokens: 1024, temperature: 0, stream: true, system: SYSTEM, messages })
    });
    if (!res.ok) throw await httpError(res, "Claude");
    let text = "";
    const usage = { input: 0, output: 0 };
    for await (const evt of sse(res)) {
      if (evt.type === "message_start") usage.input = evt.message?.usage?.input_tokens || 0;
      if (evt.type === "content_block_delta" && evt.delta?.type === "text_delta") {
        text += evt.delta.text;
        onToken?.(evt.delta.text, text);
      }
      if (evt.type === "message_delta" && evt.usage?.output_tokens != null) usage.output = evt.usage.output_tokens;
      if (evt.type === "error") throw new Error(`Claude: ${evt.error?.message || "stream error"}`);
    }
    return { text, usage };
  }
  var TRANSPORTS = { gemini: streamGemini, claude: streamClaude };
  function parseJsonLoose(text) {
    const t = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try {
      return JSON.parse(t);
    } catch {
    }
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("reply was not JSON");
  }
  var log = (...a) => console.log("%c[AI]", "color:#6d5ef0;font-weight:bold", ...a);
  async function extractProfile(resumeText, cfg, hooks = {}) {
    const transport = TRANSPORTS[cfg.provider];
    if (!transport) throw new Error(`Unknown provider "${cfg.provider}"`);
    const started = performance.now();
    log(`start \u2192 ${cfg.provider} / ${cfg.model}`);
    const messages = [{ role: "user", content: `Resume text:
"""
${String(resumeText).slice(0, 12e3)}
"""` }];
    const usage = { input: 0, output: 0 };
    let raw = "", errors = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      hooks.onAttempt?.(attempt, errors);
      log(`attempt ${attempt}/2 \u2014 sending request (streaming)`);
      const out = await transport({ ...cfg, messages, onToken: hooks.onToken, signal: hooks.signal });
      raw = out.text;
      if (out.usage) {
        usage.input += out.usage.input;
        usage.output += out.usage.output;
      }
      let parsed = null;
      try {
        parsed = parseJsonLoose(raw);
        errors = validateProfile(parsed);
      } catch (e) {
        errors = [e.message];
      }
      log(`attempt ${attempt} raw reply:`, raw);
      log(`attempt ${attempt} validation:`, errors.length ? `INVALID \u2192 ${errors.join("; ")}` : "VALID \u2713", parsed || "");
      if (!errors.length) {
        log(`done \u2713 valid on attempt ${attempt} in ${Math.round(performance.now() - started)} ms \xB7 tokens in/out ${usage.input}/${usage.output}`, normalizeProfile(parsed));
        return { ok: true, profile: normalizeProfile(parsed), attempts: attempt, validFirstTry: attempt === 1, errors: [], raw, usage, latencyMs: Math.round(performance.now() - started) };
      }
      if (attempt === 1) {
        messages.push({ role: "assistant", content: raw });
        messages.push({ role: "user", content: `Your reply was invalid: ${errors.join("; ")}. Return corrected JSON only.` });
        log("retrying once, sending the validation error back to the model:", messages.at(-1).content);
      }
    }
    log("gave up after one retry \u2014 still invalid:", errors);
    return { ok: false, profile: null, attempts: 2, validFirstTry: false, errors, raw, usage, latencyMs: Math.round(performance.now() - started) };
  }

  // src/util.js
  var esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  var norm = (s) => String(s ?? "").trim().toLowerCase();
  var enc = encodeURIComponent;
  var slug = (s) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  function safeUrl(u) {
    try {
      const x = new URL(u);
      return x.protocol === "https:" || x.protocol === "http:" ? x.href : "";
    } catch {
      return "";
    }
  }
  function titleCase(s) {
    return s.replace(/\b([a-z])([a-z]*)/g, (m, a, b) => a.toUpperCase() + b);
  }
  function parseRelative(text, now = Date.now()) {
    const t = norm(text);
    if (!t) return null;
    if (/just now|moments? ago|few (seconds|minutes)/.test(t)) return now;
    if (/few hours|today/.test(t)) return now - 3 * 36e5;
    if (/yesterday/.test(t)) return now - 30 * 36e5;
    const m = t.match(/(\d+)\+?\s*(second|sec|minute|min|hour|hr|day|week|month)s?/);
    if (!m) return null;
    const unit = { second: 1e3, sec: 1e3, minute: 6e4, min: 6e4, hour: 36e5, hr: 36e5, day: 864e5, week: 6048e5, month: 2592e6 }[m[2]];
    return now - Number(m[1]) * unit;
  }
  function htmlToText(html, max = 700) {
    if (!html) return "";
    const doc = new DOMParser().parseFromString(String(html), "text/html");
    return (doc.body.textContent || "").replace(/\s+/g, " ").trim().slice(0, max);
  }

  // src/skills.js
  var SKILLS = [
    // languages
    ["C#", "c sharp"],
    ["C++"],
    ["Java"],
    ["JavaScript", "es6"],
    ["TypeScript"],
    ["Python"],
    ["Go", "golang"],
    ["Rust"],
    ["PHP"],
    ["Ruby"],
    ["Kotlin"],
    ["Swift"],
    ["Scala"],
    ["SQL"],
    ["PL/SQL", "plsql"],
    ["T-SQL", "tsql"],
    ["Bash", "shell scripting"],
    ["PowerShell"],
    ["MATLAB"],
    // front end
    ["React", "react.js", "reactjs"],
    ["Angular", "angularjs", "angular js"],
    ["Vue", "vue.js", "vuejs"],
    ["Next.js", "nextjs"],
    ["Svelte"],
    ["HTML", "html5"],
    ["CSS", "css3"],
    ["Sass", "scss"],
    ["Tailwind", "tailwind css"],
    ["Bootstrap"],
    ["Redux"],
    ["jQuery"],
    ["Webpack"],
    ["React Native"],
    ["Flutter"],
    // back end
    ["Node.js", "nodejs", "node js"],
    ["Express", "express.js"],
    [".NET", "dotnet", ".net core", ".net framework"],
    ["ASP.NET", "asp.net core", "asp.net mvc"],
    ["Entity Framework", "ef core"],
    ["LINQ"],
    ["Web API", "webapi", "asp.net web api"],
    ["WCF"],
    ["Spring Boot"],
    ["Spring"],
    ["Django"],
    ["Flask"],
    ["FastAPI"],
    ["Laravel"],
    ["REST API", "rest apis", "restful", "rest"],
    ["GraphQL"],
    ["gRPC"],
    ["Microservices", "microservice"],
    ["Kafka"],
    ["RabbitMQ"],
    ["SignalR"],
    // data
    ["SQL Server", "mssql", "ms sql"],
    ["Oracle"],
    ["MySQL"],
    ["PostgreSQL", "postgres"],
    ["MongoDB"],
    ["Redis"],
    ["Elasticsearch"],
    ["Cassandra"],
    ["DynamoDB"],
    ["Snowflake"],
    ["Databricks"],
    ["Spark", "pyspark", "apache spark"],
    ["Hadoop"],
    ["Airflow"],
    ["ETL"],
    ["Power BI", "powerbi"],
    ["Tableau"],
    ["Excel", "ms excel"],
    ["Pandas"],
    ["NumPy"],
    // ml
    ["Machine Learning"],
    ["Deep Learning"],
    ["TensorFlow"],
    ["PyTorch"],
    ["Scikit-learn", "sklearn"],
    ["NLP"],
    ["LLM", "llms"],
    ["Generative AI", "genai", "gen ai"],
    // cloud / devops
    ["AWS", "amazon web services"],
    ["Azure"],
    ["GCP", "google cloud"],
    ["Docker"],
    ["Kubernetes", "k8s"],
    ["Terraform"],
    ["Jenkins"],
    ["CI/CD", "cicd", "ci cd"],
    ["GitHub Actions"],
    ["Git"],
    ["Linux"],
    ["Ansible"],
    ["Prometheus"],
    ["Grafana"],
    // testing & process
    ["Selenium"],
    ["Cypress"],
    ["Playwright"],
    ["JUnit"],
    ["NUnit"],
    ["xUnit"],
    ["Postman"],
    ["Jest"],
    ["Unit Testing", "unit tests"],
    ["Agile"],
    ["Scrum"],
    ["Jira"],
    ["Figma"],
    ["SAP"],
    ["Salesforce"],
    ["Android"],
    ["iOS"],
    ["OOP", "object oriented"],
    ["Design Patterns"],
    ["System Design"]
  ];

  // src/match.js
  var STOP = /* @__PURE__ */ new Set(["senior", "sr", "junior", "jr", "lead", "principal", "staff", "i", "ii", "iii", "iv", "associate", "the", "a", "and", "of", "for", "to", "in"]);
  var SYN = { engineer: "dev", developer: "dev", programmer: "dev", swe: "dev" };
  var tokens = (s) => norm(s).split(/[\s,/()|\-–—:]+/).map((t) => t.replace(/\.+$/, "")).filter((t) => t && !STOP.has(t)).map((t) => SYN[t] || t);
  function roleOverlap(title, roles) {
    const tt = new Set(tokens(title));
    let best = 0;
    for (const role of roles) {
      const rt = tokens(role);
      if (!rt.length) continue;
      best = Math.max(best, rt.filter((t) => tt.has(t)).length / rt.length);
    }
    return best;
  }
  var ALL_SKILL_TERMS = SKILLS.map(([name, ...aliases]) => ({ name, terms: [name, ...aliases] }));

  // src/evalset.js
  var SAMPLES = [
    {
      id: "java-backend",
      text: `Ravi Kumar \u2014 Senior Java Developer, Hyderabad
6 years experience. Built microservices with Java, Spring Boot and Kafka for a payments platform.
Deployed on AWS (EC2, S3) with Docker and Kubernetes. Databases: PostgreSQL, Redis.`,
      expect: { roles: ["Java Developer"], skills: ["Java", "Spring Boot", "Kafka", "AWS", "Docker", "Kubernetes", "PostgreSQL", "Redis"], years: 6, location: "Hyderabad" }
    },
    {
      id: "frontend",
      text: `Ananya Rao | Frontend Engineer | Bengaluru
4 years building web apps with React, TypeScript and Redux. Styling with Tailwind CSS. Unit tests with Jest.
Improved Lighthouse performance score from 55 to 92. Worked with REST and GraphQL APIs.`,
      expect: { roles: ["Frontend Engineer"], skills: ["React", "TypeScript", "Redux", "Tailwind CSS", "Jest", "GraphQL"], years: 4, location: "Bengaluru" }
    },
    {
      id: "data-analyst",
      text: `Meera Nair \u2014 Data Analyst, Chennai
3 years of experience. SQL, Python (pandas, NumPy), Power BI and Tableau dashboards.
Automated weekly reporting with Excel macros, cutting effort by 70%. Strong in A/B testing and statistics.`,
      expect: { roles: ["Data Analyst"], skills: ["SQL", "Python", "pandas", "NumPy", "Power BI", "Tableau", "Excel"], years: 3, location: "Chennai" }
    },
    {
      id: "devops",
      text: `Karthik S, DevOps Engineer, Pune. 7 years in infrastructure.
Terraform, Ansible, Jenkins, GitHub Actions, Docker, Kubernetes, Helm, Prometheus and Grafana.
Managed multi-account AWS and Azure environments. Linux administration and Bash scripting.`,
      expect: { roles: ["DevOps Engineer"], skills: ["Terraform", "Ansible", "Jenkins", "GitHub Actions", "Docker", "Kubernetes", "Prometheus", "Grafana", "AWS", "Azure", "Linux"], years: 7, location: "Pune" }
    },
    {
      id: "ml-engineer",
      text: `Priya Menon | Machine Learning Engineer | Mumbai
5 years. PyTorch, TensorFlow, scikit-learn, Hugging Face Transformers. Built recommendation and NLP models.
Productionised models with FastAPI, Docker and MLflow on GCP.`,
      expect: { roles: ["Machine Learning Engineer"], skills: ["PyTorch", "TensorFlow", "scikit-learn", "FastAPI", "Docker", "MLflow", "GCP"], years: 5, location: "Mumbai" }
    },
    {
      id: "qa",
      text: `Suresh Babu \u2014 QA Automation Engineer, Noida
8 years in testing. Selenium, Cypress, Playwright, TestNG, Postman, JMeter. CI with Jenkins.
Wrote API and UI test frameworks in Java and JavaScript. ISTQB certified.`,
      expect: { roles: ["QA Automation Engineer"], skills: ["Selenium", "Cypress", "Playwright", "TestNG", "Postman", "JMeter", "Jenkins", "Java", "JavaScript"], years: 8, location: "Noida" }
    },
    {
      id: "fullstack-fresher",
      text: `Divya Reddy. Full Stack Developer (fresher), Hyderabad.
Internship (6 months) and 2 academic projects. Node.js, Express, MongoDB, React, HTML, CSS.
Built an e-commerce site with JWT authentication.`,
      expect: { roles: ["Full Stack Developer"], skills: ["Node.js", "Express", "MongoDB", "React", "HTML", "CSS"], years: 0.5, location: "Hyderabad" }
    },
    {
      id: "product-manager",
      text: `Arjun Verma \u2014 Product Manager, Gurugram
9 years across fintech and e-commerce. Roadmapping, PRDs, Jira, Figma, SQL, Mixpanel, stakeholder management.
Led a team of 12 and launched 3 products reaching 2M users.`,
      expect: { roles: ["Product Manager"], skills: ["Jira", "Figma", "SQL", "Mixpanel"], years: 9, location: "Gurugram" }
    }
  ];
  var key = (s) => String(s).toLowerCase().replace(/[^a-z0-9+#.]/g, "");
  function scoreSample(profile, expect) {
    const got = new Set((profile.skills || []).map(key));
    const hit = expect.skills.filter((s) => got.has(key(s))).length;
    const skillRecall = expect.skills.length ? hit / expect.skills.length : 1;
    const roleOk = (profile.roles || []).some((r) => roleOverlap(r, expect.roles) >= 0.5);
    const yearsOk = profile.experience != null && Math.abs(Number(profile.experience) - expect.years) <= 1;
    return { skillRecall, roleOk, yearsOk, success: roleOk && yearsOk && skillRecall >= 0.75 };
  }

  // src/providers.js
  var TIMEOUT = 15e3;
  var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function getText(url, { headers, credentials = "omit", signal } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
    signal?.addEventListener("abort", () => ctrl.abort());
    try {
      const res = await fetch(url, { headers, credentials, signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }
  var getJson = async (url, opts) => JSON.parse(await getText(url, { ...opts, headers: { Accept: "application/json", ...opts?.headers || {} } }));
  async function collect(tasks) {
    const settled = await Promise.allSettled(tasks.map((t) => t()));
    const ok = settled.filter((s) => s.status === "fulfilled");
    if (!ok.length && settled.length) throw settled[0].reason;
    return ok.flatMap((s) => s.value);
  }
  var days = (hours) => Math.max(1, Math.ceil(hours / 24));
  var asMs = (v) => {
    if (v == null || v === "") return null;
    if (typeof v === "number") return v < 1e11 ? v * 1e3 : v;
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  };
  async function linkedinPage(url, signal) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await getText(url, { signal, credentials: "include" });
      } catch (e) {
        if (!/HTTP (429|999|503)/.test(String(e.message)) || attempt === 2) throw e;
        await sleep(1500 * (attempt + 1));
      }
    }
  }
  async function linkedin({ roles, location: location2, hours, signal }) {
    const secs = Math.max(3600, Math.round(hours * 3600));
    const out = [];
    let firstError;
    for (const role of roles.slice(0, 3)) {
      for (const start of [0, 10, 20]) {
        const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${enc(role)}&location=${enc(location2 || "India")}&f_TPR=r${secs}&sortBy=DD&start=${start}`;
        let cards;
        try {
          await sleep(start || out.length ? 700 : 0);
          const html = await linkedinPage(url, signal);
          cards = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("li")];
        } catch (e) {
          firstError ||= e;
          break;
        }
        for (const li of cards) {
          const a = li.querySelector("a.base-card__full-link");
          const time = li.querySelector("time");
          out.push({
            title: li.querySelector(".base-search-card__title")?.textContent.trim(),
            company: li.querySelector(".base-search-card__subtitle")?.textContent.trim(),
            location: li.querySelector(".job-search-card__location")?.textContent.trim(),
            url: a ? safeUrl(a.href.split("?")[0]) : "",
            postedAt: parseRelative(time?.textContent) || asMs(time?.getAttribute("datetime"))
          });
        }
        if (cards.length < 10) break;
      }
    }
    if (!out.length && firstError) throw firstError;
    return out;
  }
  function extractNaukri() {
    const text = (el, sel) => el.querySelector(sel)?.textContent.trim() || "";
    const blocked = /captcha|access denied|are you a robot|unusual traffic/i.test(document.title + " " + (document.body?.innerText || "").slice(0, 400));
    const cards = [...document.querySelectorAll(".srp-jobtuple-wrapper, article.jobTuple, .jobTuple")];
    return { blocked, jobs: cards.map((c) => {
      const a = c.querySelector("a.title");
      return {
        title: a?.textContent.trim(),
        url: a?.href,
        company: text(c, "a.comp-name, .comp-name"),
        location: text(c, ".locWdth, .loc-wrap"),
        experience: text(c, ".expwdth, .exp-wrap"),
        salary: text(c, ".sal-wrap, .sal"),
        posted: text(c, ".job-post-day"),
        snippet: text(c, ".job-desc"),
        tags: [...c.querySelectorAll(".tags-gt li, .tag-li")].map((x) => x.textContent.trim())
      };
    }) };
  }
  function extractIndeed() {
    const text = (el, sel) => el.querySelector(sel)?.textContent.trim() || "";
    const blocked = /just a moment|captcha|verify you are human|access denied/i.test(document.title + " " + (document.body?.innerText || "").slice(0, 400));
    const cards = [...document.querySelectorAll(".job_seen_beacon, div.cardOutline")];
    return { blocked, jobs: cards.map((c) => {
      const a = c.querySelector("h2.jobTitle a, a.jcs-JobTitle");
      const jk = a?.getAttribute("data-jk") || new URL(a?.href || "https://x", location.href).searchParams.get("jk");
      return {
        title: text(c, "h2.jobTitle") || a?.textContent.trim(),
        url: jk ? `${location.origin}/viewjob?jk=${jk}` : a?.href,
        company: text(c, '[data-testid="company-name"]'),
        location: text(c, '[data-testid="text-layout"]'),
        salary: text(c, '[class*="salary-snippet"], .salary-snippet-container'),
        posted: text(c, '[data-testid="myJobsStateDate"], .date').replace(/^(posted|active)\s*/i, ""),
        snippet: text(c, '.job-snippet, [class*="snippet"]')
      };
    }) };
  }
  async function scrapeTab(url, extractor, signal) {
    const tab = await chrome.tabs.create({ url, active: false });
    try {
      for (let i = 0; i < 30 && !signal?.aborted; i++) {
        if ((await chrome.tabs.get(tab.id)).status === "complete") break;
        await sleep(500);
      }
      let last = { jobs: [] };
      for (let i = 0; i < 10 && !signal?.aborted; i++) {
        const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractor });
        last = res?.result || last;
        if (last.blocked || last.jobs.length) break;
        await sleep(1500);
      }
      if (last.blocked) throw new Error("The site is blocking automated access (bot check). If it opens normally in Chrome, sign in or pass the check once and try again \u2014 some sites, Indeed in particular, may stay blocked.");
      if (!last.jobs.length) throw new Error("No results read from the page (none posted, or the page layout changed).");
      return last.jobs;
    } finally {
      chrome.tabs.remove(tab.id).catch(() => {
      });
    }
  }
  var fromPage = (j) => ({ ...j, url: safeUrl(j.url), postedAt: parseRelative(j.posted) });
  async function viaTabs(roles, makeUrl, extractor, signal) {
    const out = [];
    let firstError;
    for (const role of roles.slice(0, 2)) {
      try {
        out.push(...(await scrapeTab(makeUrl(role), extractor, signal)).map(fromPage));
      } catch (e) {
        firstError ||= e;
      }
    }
    if (!out.length && firstError) throw firstError;
    return out;
  }
  var naukri = ({ roles, location: location2, hours, signal }) => viaTabs(
    roles,
    (role) => `https://www.naukri.com/${slug(role)}-jobs${location2 ? `-in-${slug(location2)}` : ""}?jobAge=${[1, 3, 7, 15, 30].find((d) => d >= days(hours)) || 30}`,
    extractNaukri,
    signal
  );
  var indeed = ({ roles, location: location2, hours, signal }) => viaTabs(
    roles,
    (role) => `https://in.indeed.com/jobs?q=${enc(role)}&l=${enc(location2 || "India")}&fromage=${[1, 3, 7, 14].find((d) => d >= days(hours)) || 14}&sort=date`,
    extractIndeed,
    signal
  );
  async function foundit({ roles, location: location2, hours, signal }) {
    const urls = roles.slice(0, 4).map((role) => `/middleware/jobsearch?start=0&limit=25&query=${enc(role)}&locations=${enc(location2 || "India")}&sort=1&jobFreshness=${days(hours)}&searchType=basic`);
    const tab = await chrome.tabs.create({ url: "https://www.foundit.in/", active: false });
    let results;
    try {
      for (let i = 0; i < 30 && !signal?.aborted; i++) {
        if ((await chrome.tabs.get(tab.id)).status === "complete") break;
        await sleep(500);
      }
      [{ result: results } = {}] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [urls],
        func: async (list) => Promise.all(list.map(async (u) => {
          try {
            const r = await fetch(u, { headers: { accept: "application/json" } });
            if (!r.ok) return { error: "HTTP " + r.status };
            return { data: (await r.json())?.jobSearchResponse?.data || [] };
          } catch (e) {
            return { error: String(e.message || e) };
          }
        }))
      });
    } finally {
      chrome.tabs.remove(tab.id).catch(() => {
      });
    }
    if (!results?.length) throw new Error("Foundit did not respond.");
    if (results.every((r) => r.error)) throw new Error(`Foundit search failed (${results[0].error}).`);
    return results.flatMap((r) => r.data || []).map((j) => {
      const path = j.seoJdUrl || j.jdUrl || (j.jobId ? `/job/${j.jobId}` : "");
      const loc = Array.isArray(j.locations) ? j.locations.map((l) => l.city || l).join(", ") : String(j.locations || "");
      return {
        platform: "foundit",
        via: "Foundit",
        title: j.title,
        company: j.companyName,
        location: loc,
        url: safeUrl(path.startsWith("http") ? path : `https://www.foundit.in${path.startsWith("/") ? "" : "/"}${path}`),
        postedAt: asMs(j.createdAt) || parseRelative(j.updatedAt),
        snippet: "",
        tags: String(j.skills || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 15),
        experience: j.exp || "",
        salary: j.salary && !/^0-0/.test(j.salary) ? j.salary : ""
      };
    }).filter((j) => j.title && j.company && j.url);
  }
  var DEFAULT_CAREER_PAGES = ["greenhouse:stripe", "greenhouse:cloudflare", "lever:palantir", "ashby:notion"];
  async function careers({ roles, skills, hours, signal, careerPages }) {
    const relevant = (j) => roleOverlap(j.title, roles) >= 0.5 || skills.some((s) => norm(j.title).includes(norm(s)));
    const jobs = (careerPages || []).map((entry) => {
      const [ats, token] = entry.split(":").map((s) => s.trim());
      return { ats: norm(ats), token };
    }).filter((e) => e.token);
    return collect(jobs.map(({ ats, token }) => async () => {
      const company = titleCase(token.replace(/[-_]+/g, " "));
      let list = [];
      if (ats === "greenhouse") {
        const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${enc(token)}/jobs`, { signal });
        list = (d.jobs || []).map((j) => ({ title: j.title, company: j.company_name || company, location: j.location?.name, url: j.absolute_url, postedAt: asMs(j.updated_at) || asMs(j.first_published), via: "Greenhouse" }));
      } else if (ats === "lever") {
        const d = await getJson(`https://api.lever.co/v0/postings/${enc(token)}?mode=json`, { signal });
        list = d.map((j) => ({ title: j.text, company, location: j.categories?.location, url: j.hostedUrl, postedAt: asMs(j.createdAt), snippet: String(j.descriptionPlain || "").slice(0, 500), via: "Lever" }));
      } else if (ats === "ashby") {
        const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${enc(token)}`, { signal });
        list = (d.jobs || []).map((j) => ({ title: j.title, company, location: j.location, url: j.jobUrl, postedAt: asMs(j.publishedAt), snippet: String(j.descriptionPlain || "").slice(0, 500), via: "Ashby" }));
      } else throw new Error(`Unknown career page type "${ats}"`);
      return list.filter(relevant);
    }));
  }
  async function remotive({ roles, signal }) {
    return collect(roles.slice(0, 3).map((role) => async () => {
      const d = await getJson(`https://remotive.com/api/remote-jobs?search=${enc(role)}&limit=40`, { signal });
      return (d.jobs || []).map((j) => ({
        title: j.title,
        company: j.company_name,
        location: `Remote \xB7 ${j.candidate_required_location || "Worldwide"}`,
        url: safeUrl(j.url),
        postedAt: asMs(j.publication_date),
        tags: j.tags || [],
        snippet: htmlToText(j.description, 500),
        salary: j.salary || ""
      }));
    }));
  }
  async function arbeitnow({ roles, skills, signal }) {
    const d = await getJson("https://www.arbeitnow.com/api/job-board-api", { signal });
    return (d.data || []).filter((j) => roleOverlap(j.title, roles) >= 0.5 || skills.some((s) => norm(j.title).includes(norm(s)))).map((j) => ({ title: j.title, company: j.company_name, location: j.remote ? `Remote \xB7 ${j.location}` : j.location, url: safeUrl(j.url), postedAt: asMs(j.created_at), tags: j.tags || [], snippet: htmlToText(j.description, 500) }));
  }
  var PLATFORMS = [
    { id: "linkedin", name: "LinkedIn", color: "#0a66c2", run: linkedin, on: true },
    { id: "naukri", name: "Naukri", color: "#ff7555", run: naukri, on: true },
    { id: "indeed", name: "Indeed", color: "#7c3aed", run: indeed, on: true },
    { id: "foundit", name: "Foundit", color: "#d6247a", run: foundit, on: true },
    { id: "careers", name: "Career pages", color: "#059669", run: careers, on: true },
    { id: "remotive", name: "Remotive", color: "#d97706", run: remotive, on: true },
    { id: "arbeitnow", name: "Arbeitnow", color: "#64748b", run: arbeitnow, on: false }
  ];

  // src/store.js
  var state = {
    profile: null,
    // { roles[], skills[], experience, location, confirmedAt }
    saved: [],
    // job objects + { status, savedAt, appliedAt, interviewAt, offerAt, notes }
    cache: null,
    // { fetchedAt, hours, location, jobs[], status{} }
    seen: [],
    // ids of jobs already shown, to mark new ones
    settings: {
      hours: 24,
      minMatch: 40,
      sort: "match",
      platforms: Object.fromEntries(PLATFORMS.map((p) => [p.id, p.on])),
      careerPages: DEFAULT_CAREER_PAGES,
      ai: { provider: "gemini", gemini: { model: "gemini-3.5-flash-lite", key: "" }, claude: { model: "claude-haiku-5-5", key: "" } }
    }
  };
  var KEYS = ["profile", "saved", "cache", "seen", "settings"];
  async function load() {
    const data = await chrome.storage.local.get(KEYS);
    state.profile = data.profile && data.profile.confirmedAt ? data.profile : null;
    state.saved = Array.isArray(data.saved) ? data.saved : [];
    state.cache = data.cache || null;
    state.seen = Array.isArray(data.seen) ? data.seen : [];
    const s = data.settings || {};
    state.settings = {
      ...state.settings,
      ...s,
      platforms: { ...state.settings.platforms, ...s.platforms || {} },
      ai: { ...state.settings.ai, ...s.ai || {}, gemini: { ...state.settings.ai.gemini, ...s.ai?.gemini || {} }, claude: { ...state.settings.ai.claude, ...s.ai?.claude || {} } }
    };
    if (state.settings.ai.gemini.model === "gemini-2.5-flash") state.settings.ai.gemini.model = "gemini-3.5-flash-lite";
  }
  var persist = (...keys) => chrome.storage.local.set(Object.fromEntries((keys.length ? keys : KEYS).map((k) => [k, state[k]])));

  // eval.js
  var $ = (id) => document.getElementById(id);
  var pct = (n, d) => `${Math.round(100 * n / d)}%`;
  var PRICE = { gemini: [0.3, 2.5], claude: [1, 5] };
  var running = false;
  function paintSide(w, provider) {
    const a = state.settings.ai;
    $(`${w}-provider`).value = provider;
    $(`${w}-model`).value = a[provider].model;
    $(`${w}-key`).value = a[provider].key || "";
    $(`${w}-pin`).value = PRICE[provider][0];
    $(`${w}-pout`).value = PRICE[provider][1];
  }
  (async function init() {
    await load();
    paintSide("a", "gemini");
    paintSide("b", "claude");
    for (const w of ["a", "b"]) $(`${w}-provider`).addEventListener("change", (e) => paintSide(w, e.target.value));
  })();
  var cfgOf = (w) => ({
    provider: $(`${w}-provider`).value,
    model: $(`${w}-model`).value.trim(),
    key: $(`${w}-key`).value.trim(),
    pin: Number($(`${w}-pin`).value) || 0,
    pout: Number($(`${w}-pout`).value) || 0
  });
  async function runModel(cfg, label, onProgress) {
    const rows = [];
    for (let i = 0; i < SAMPLES.length; i++) {
      const s = SAMPLES[i];
      onProgress(`${label}: sample ${i + 1}/${SAMPLES.length} (${s.id})\u2026`);
      try {
        const r = await extractProfile(s.text, cfg);
        const score = r.ok ? scoreSample(r.profile, s.expect) : { success: false, skillRecall: 0 };
        rows.push({ id: s.id, ...r, ...score });
      } catch (e) {
        rows.push({ id: s.id, ok: false, error: e.message, attempts: 0, validFirstTry: false, latencyMs: 0, usage: { input: 0, output: 0 }, success: false, skillRecall: 0 });
        if (i === 0) break;
      }
    }
    return rows;
  }
  function summarize(cfg, rows) {
    const n = SAMPLES.length, done = rows.filter((r) => !r.error);
    const inTok = done.reduce((a, r) => a + r.usage.input, 0), outTok = done.reduce((a, r) => a + r.usage.output, 0);
    return {
      name: `${PROVIDERS[cfg.provider].label} (${cfg.model})`,
      n,
      errored: n - done.length,
      success: rows.filter((r) => r.success).length,
      validFirst: done.filter((r) => r.validFirstTry).length,
      validFinal: done.filter((r) => r.ok).length,
      retried: done.filter((r) => r.attempts === 2 && r.ok).length,
      avgMs: done.length ? Math.round(done.reduce((a, r) => a + r.latencyMs, 0) / done.length) : null,
      inTok,
      outTok,
      cost: `$${((inTok * cfg.pin + outTok * cfg.pout) / 1e6).toFixed(4)}`
    };
  }
  function render(results) {
    const sums = results.map((r) => summarize(r.cfg, r.rows));
    const sec = (s) => s.avgMs == null ? "\u2014" : `${(s.avgMs / 1e3).toFixed(1)} s`;
    $("out").hidden = false;
    $("summary").innerHTML = `<tr><th>Model</th><th>Task success</th><th>Valid JSON (1st try)</th><th>Valid JSON (after retry)</th><th>Avg latency</th><th>Tokens in / out</th><th>Cost (run)</th></tr>` + sums.map((s) => `<tr><td><b>${esc(s.name)}</b>${s.errored ? `<br><span class="error small">${s.errored} request(s) failed</span>` : ""}</td><td>${s.success}/${s.n} (${pct(s.success, s.n)})</td><td>${s.validFirst}/${s.n} (${pct(s.validFirst, s.n)})</td><td>${s.validFinal}/${s.n} (${pct(s.validFinal, s.n)})${s.retried ? ` \xB7 ${s.retried} fixed by retry` : ""}</td><td>${sec(s)}</td><td>${s.inTok} / ${s.outTok}</td><td>${s.cost}</td></tr>`).join("");
    $("md").textContent = `| Model | Task success | Valid JSON (1st try) | Valid JSON (after 1 retry) | Avg latency | Tokens in/out | Cost for 8 resumes |
|---|---|---|---|---|---|---|
` + sums.map((s) => `| ${s.name} | ${s.success}/${s.n} | ${s.validFirst}/${s.n} | ${s.validFinal}/${s.n} | ${sec(s)} | ${s.inTok}/${s.outTok} | ${s.cost} |`).join("\n");
    $("detail").innerHTML = `<tr><th>Sample</th>${sums.map((s) => `<th>${esc(s.name)}</th>`).join("")}</tr>` + SAMPLES.map((smp, i) => `<tr><td>${esc(smp.id)}</td>${results.map((r) => {
      const x = r.rows[i];
      if (!x) return "<td>\u2014</td>";
      if (x.error) return `<td class="no">${esc(x.error)}</td>`;
      return `<td><span class="${x.success ? "ok" : "no"}">${x.success ? "pass" : "fail"}</span> \xB7 skills ${Math.round(x.skillRecall * 100)}% \xB7 ${x.attempts === 2 ? "retried" : "clean"} \xB7 ${(x.latencyMs / 1e3).toFixed(1)}s</td>`;
    }).join("")}</tr>`).join("");
  }
  $("run").addEventListener("click", async () => {
    if (running) return;
    running = true;
    $("run").disabled = true;
    const prog = $("progress");
    try {
      const cfgs = [cfgOf("a"), cfgOf("b")];
      for (const c of cfgs) {
        state.settings.ai[c.provider] = { model: c.model, key: c.key };
      }
      await persist("settings");
      const results = [];
      for (const [i, cfg] of cfgs.entries()) {
        results.push({ cfg, rows: await runModel(cfg, `Model ${"AB"[i]}`, (t) => {
          prog.className = "helper";
          prog.textContent = t;
        }) });
        render(results);
      }
      const err = results.flatMap((r) => r.rows).find((r) => r.error);
      prog.className = err ? "helper error" : "helper";
      prog.textContent = err ? `A request failed: ${err.error}` : "Done \u2014 copy the markdown into RESULTS.md.";
    } finally {
      running = false;
      $("run").disabled = false;
    }
  });
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("md").textContent);
      $("copy").textContent = "Copied";
      setTimeout(() => $("copy").textContent = "Copy markdown", 1500);
    } catch {
    }
  });
})();
