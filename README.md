# Hungry cheetha - job hunter

A Chrome extension that reads your resume, lets you confirm your roles and skills, and then pulls the latest matching jobs from several job sites into one list — with saved jobs, one-click apply and analytics.

## Install in Chrome

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select this `job-compass` folder (the one with `manifest.json`).
3. Click the extension icon → **Open dashboard**. After any code change, rebuild (below) and press reload on the extension card.

## The flow

1. **Upload resume** (PDF, DOCX or TXT, dropped or browsed), then choose how to read it: **Extract (normal)** — keyword matching on your device, or **Extract with AI** — an AI model returns roles, skills, years and city (see below).
2. **Confirm** — edit the role and skill chips, experience and location. Nothing is searched until you confirm.
3. **Jobs** — choose how recent (1h, 6h, 12h, **24h**, 3d, 7d, 30d), pick platforms, press **Get latest jobs**. Results are merged, de-duplicated (the same job on two sites becomes one card tagged with both) and ranked by match to your profile. Filter by search, location and minimum match.
4. **Save** jobs with the bookmark. **Apply** opens the original posting in a new tab; you can then mark it applied.
5. **Saved** — track each job as Saved / Applied / Interview / Offer / Rejected, with notes.
6. **Analytics** — jobs by platform, freshness, application funnel, 14-day activity, skills in demand vs your skills, top hiring companies.

## Sources

| Source | How it is read | Notes |
|---|---|---|
| LinkedIn | public guest search listings | date filter applied by LinkedIn; requests are paced because LinkedIn throttles bursts |
| Naukri | its search page, opened in a background tab of your browser | needs naukri.com to load in your Chrome |
| Indeed (India) | its search page, opened in a background tab | Cloudflare often blocks automated access |
| Foundit | its search page, opened in a background tab | best effort |
| Career pages | public Greenhouse / Lever / Ashby job boards | edit the company list in **Profile → Company career pages** |
| Remotive, Arbeitnow | open APIs | remote-first boards; Arbeitnow is off by default |

These job sites have no official public job-search API, so the first four are read the way a browser would, and **any of them can stop working or return nothing when the site changes, throttles or blocks the request**. Each platform reports its own status on the chips above the list, so one failing never breaks the rest. When a platform fails, a banner offers a link to run the same search on that site directly. Check each site's terms before relying on automated access. Career pages and the remote boards use their documented public APIs and are the most dependable.

## Extract with AI (Gemini Flash / Claude Haiku)

1. Upload a resume, choose a model, paste your API key (Gemini: free key from Google AI Studio; Claude: key from console.anthropic.com), press **Extract with AI**.
2. The reply **streams** into a panel while it arrives.
3. The model must return JSON `{"roles": string[], "skills": string[], "years": number, "location": string}` (Gemini: JSON mode with a response schema; Claude: instructed JSON). **Every reply is validated** (`src/ai.js`, `validateProfile`). If it fails, the model is asked **once more**, with the validation errors included in the message. If it still fails you see the errors and can use **Extract (normal)**.
4. The boxes on the confirm step fill in; you review and edit them before any job search.

### Model comparison

Open **Compare models** (link on the extraction step, or `eval.html`). It runs a baseline task set (`src/evalset.js`: 8 sample resumes with known roles, skills and years) on two models and reports task success, valid-JSON rate (first try and after retry), average latency, tokens and cost. A sample counts as a success when the right role is found, years are within 1, and at least 75% of the expected skills are present. Copy the generated table into `RESULTS.md`. Prices on that page are editable estimates — check the providers' pricing pages.

Offline checks of the streaming, validation and retry logic (no keys needed): `npm test`.

## Job agent (Session 3 assignment)

The **Agent** page turns the extension into an agentic plugin. You type a goal in plain English; the AI decides which tools to call, the extension runs them, and every step is shown on screen. The AI cannot see live job postings, so it has to use tools instead of making jobs up.

**The loop** (`src/agent.js`): call the LLM → it asks for a tool → we run it → we send the result back → call the LLM again with the **whole history** (your request, every earlier reply, tool call and tool result) → repeat until it gives a final answer, capped at 8 rounds (if it runs out, it is asked once for a final answer from what it gathered). Uses native tool-calling for Gemini (function declarations) and Claude Haiku (tools). Unknown tools, bad arguments and failing tools never crash the loop: they become an error message the model can read and fix.

**Tools** (`src/tools.js`), each with one job, a described schema and a teaching error message:

| Tool | What it does | Changes data? |
|---|---|---|
| `get_profile` | your confirmed roles, skills, years, city | no |
| `search_jobs(role, location?, hours?)` | live jobs from the platforms you enabled, as short summaries with ids J1, J2… | no |
| `rank_jobs(job_ids?, top_n?)` | match % against your skills, best first | no |
| `save_job(job_ids)` | saves one or several jobs to Saved in one call (only when you ask) | yes |
| `list_saved_jobs` | the jobs already in your Saved section, with status | no |
| `remove_saved_job(job_ids)` | removes jobs from Saved (only when you ask) | yes |
| `calculate(expression)` | exact arithmetic (no `eval`), e.g. `avg(90,70)` | no |

**Logs:** every run is stored; **Download log** writes `agent-logs.md` (the conversation, tool calls and results) for the repository. The browser console also prints `[Agent]` lines for each LLM call and tool result.

**Example runs** — replace the "tools used" column with what your own runs actually used (see `agent-logs.md`):

| Example request | Tools the agent used |
|---|---|
| Find the latest jobs for my profile from the last 24 hours, rank them, and tell me the top 3. | _fill in from your log_ |
| Search my first role in my city for the last 3 days, then calculate the average match of the top 3. | _fill in from your log_ |
| Find jobs from the last week for my first two roles and save the single best match. | _fill in from your log_ |

Offline checks of the tools, the loop and the error messages: `npm test`.

## Privacy

With **Extract (normal)** the resume is processed locally and never uploaded or stored. With **Extract with AI**, the resume text is sent to the provider you chose (Google Gemini or Anthropic) using your own API key, only when you press the button; it is not stored by the extension. API keys are kept in Chrome extension storage on this device (not encrypted). Profile, saved jobs and the last fetch are kept in Chrome extension storage on this device (not encrypted). **Profile → Delete all saved data** clears everything. Requests go only to the job sites listed above and, if you use AI, the chosen provider (generativelanguage.googleapis.com or api.anthropic.com). Naukri, Indeed and Foundit searches open as background tabs in your browser and close automatically.

## Source and rebuild

Entry point `src.js`, modules in `src/` (`resume.js` parsing, `providers.js` job sources, `match.js` scoring and de-duplication, `analytics.js`, `store.js`, `util.js`, `agent.js` agent loop, `tools.js` agent tools, `agentui.js` agent page, `ai.js` LLM calls with streaming, validation and retry, `evalset.js` baseline task set). `eval.js` powers the comparison page. With Node.js installed run `npm install` then `npm run build`; this writes `app.js` and `eval-app.js` and copies the PDF worker. If your default npm registry is unreachable, use `npm install --registry https://registry.npmjs.org/`. Third-party notices are in `licenses/`.

## Limitations

- Resume extraction is keyword-based and can miss skills or misread experience — that is why there is a confirmation step. Scanned PDFs need OCR and are not supported.
- Match % compares your skills and roles with the job title and whatever description the site returns; some sites return titles only.
- The extension never submits applications for you; Apply opens the employer's or site's own page.
