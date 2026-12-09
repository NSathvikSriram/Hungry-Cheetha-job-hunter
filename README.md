# Hungry cheetha - job hunter

A Chrome extension that reads your resume, lets you confirm your roles and skills, and then pulls the latest matching jobs from several job sites into one list — with saved jobs, one-click apply and analytics.

## Install in Chrome

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select this `job-compass` folder (the one with `manifest.json`).
3. Click the extension icon → **Open dashboard**. After any code change, rebuild (below) and press reload on the extension card.

## The flow

1. **Upload resume** (PDF, DOCX or TXT, dropped or browsed). It is parsed on your device into target roles, skills, years of experience and city.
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

## Privacy

The resume is processed locally and never uploaded or stored. Profile, saved jobs and the last fetch are kept in Chrome extension storage on this device (not encrypted). **Profile → Delete all saved data** clears everything. Requests go only to the job sites listed above. Naukri, Indeed and Foundit searches open as background tabs in your browser and close automatically.

## Source and rebuild

Entry point `src.js`, modules in `src/` (`resume.js` parsing, `providers.js` job sources, `match.js` scoring and de-duplication, `analytics.js`, `store.js`, `util.js`). With Node.js installed run `npm install` then `npm run build`; this writes `app.js` and copies the PDF worker. If your default npm registry is unreachable, use `npm install --registry https://registry.npmjs.org/`. Third-party notices are in `licenses/`.

## Limitations

- Resume extraction is keyword-based and can miss skills or misread experience — that is why there is a confirmation step. Scanned PDFs need OCR and are not supported.
- Match % compares your skills and roles with the job title and whatever description the site returns; some sites return titles only.
- The extension never submits applications for you; Apply opens the employer's or site's own page.
