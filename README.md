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

## Privacy

With **Extract (normal)** the resume is processed locally and never uploaded or stored. With **Extract with AI**, the resume text is sent to the provider you chose (Google Gemini or Anthropic) using your own API key, only when you press the button; it is not stored by the extension. API keys are kept in Chrome extension storage on this device (not encrypted). Profile, saved jobs and the last fetch are kept in Chrome extension storage on this device (not encrypted). **Profile → Delete all saved data** clears everything. Requests go only to the job sites listed above and, if you use AI, the chosen provider (generativelanguage.googleapis.com or api.anthropic.com). Naukri, Indeed and Foundit searches open as background tabs in your browser and close automatically.

## Source and rebuild

Entry point `src.js`, modules in `src/` (`resume.js` parsing, `providers.js` job sources, `match.js` scoring and de-duplication, `analytics.js`, `store.js`, `util.js`, `ai.js` LLM calls with streaming, validation and retry, `evalset.js` baseline task set). `eval.js` powers the comparison page. With Node.js installed run `npm install` then `npm run build`; this writes `app.js` and `eval-app.js` and copies the PDF worker. If your default npm registry is unreachable, use `npm install --registry https://registry.npmjs.org/`. Third-party notices are in `licenses/`.

## Limitations

- Resume extraction is keyword-based and can miss skills or misread experience — that is why there is a confirmation step. Scanned PDFs need OCR and are not supported.
- Match % compares your skills and roles with the job title and whatever description the site returns; some sites return titles only.
- The extension never submits applications for you; Apply opens the employer's or site's own page.
