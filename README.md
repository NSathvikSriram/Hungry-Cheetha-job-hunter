# Hungry Cheetha Job Hunter

A Chrome extension (Manifest V3) that hunts jobs for you without the repetitive work. Save jobs from any job site into a queue, upload your resume once, and see how well each job matches you. The extension opens each saved job and autofills the application form. You review every application and click Apply yourself.

> **Status:** In development (v0.1). Built as a course project for learning Chrome extension development.

## Why

Applying to many jobs means typing the same details again and again (name, phone, experience, notice period, links) and guessing which jobs actually fit your resume. Hungry Cheetha Job Hunter removes the repetition and shows a match percentage, while keeping you in control of what gets submitted.

## Features

### Version 1 (current scope)
- **Save to queue:** save a job from any job page with one click or a right-click menu. Title, company, description and URL are captured.
- **Resume upload:** upload your PDF resume once. Text is extracted locally in the browser (pdf.js) and your skills, experience and contact details are stored in your profile.
- **Match percentage:** each saved job gets a score based on matched skills, experience and title similarity, plus a list of matched and missing skills.
- **Apply queue:** open saved jobs one by one in new tabs. Form fields are autofilled from your profile, and missing required fields are highlighted.
- **Human in the loop:** you review and click Apply on every job. Nothing is submitted automatically.
- **Tracker:** each job has a status (saved, in progress, applied, skipped) and optional notes.

### Planned (AI integration)
- LLM-based match analysis with reasons and suggestions
- Tailored cover letter for each job
- AI answers for custom application questions
- Job discovery from public job APIs, ranked against your resume

## How the match percentage works

```
score = 0.7 x skill match + 0.2 x experience fit + 0.1 x title similarity
skill match = skills found in both resume and job / skills the job asks for
```

The rule-based score runs instantly on every job. An AI-powered analysis (planned) will run on demand and catch related terms that keywords miss.

## Supported sites

Works best on LinkedIn, Naukri and Indeed. A generic fallback (page metadata and structured job data) is used for other job pages. Site layouts change often, so site-specific selectors may need updates.

## How it works

1. **Save:** `capture.js` reads the job details from the page and stores them in the queue.
2. **Match:** `matcher.js` compares the job with your parsed resume and calculates the match percentage.
3. **Apply:** `background.js` opens the next saved job. `autofill.js` fills the form using your profile and shows a small panel with Applied, Skip and Next buttons.
4. **Track:** status updates are saved, and the popup shows a summary.

## Project structure

```
Hungry-Cheetha-job-hunter/
├── manifest.json        # Permissions, supported sites, entry files
├── background.js        # Queue engine, tab control, message handling
├── popup.html / .js     # Queue list, match scores, Start applying button
├── options.html / .js   # Edit profile and upload resume
├── content/
│   ├── capture.js       # Reads job details from the page
│   └── autofill.js      # Fills forms, shows the floating panel
└── lib/
    ├── storage.js       # Save and read jobs and profile
    ├── fieldMap.js      # Maps form labels to profile fields
    ├── resumeParser.js  # Extracts text and skills from PDF resumes
    ├── matcher.js       # Calculates the match percentage
    ├── pdf.min.js       # Bundled pdf.js library
    └── ai.js            # Planned: AI match analysis, cover letters, answers
```

## Installation (development)

1. Clone the repository:
   ```
   git clone https://github.com/NSathvikSriram/Hungry-Cheetha-job-hunter.git
   ```
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the project folder.
5. Pin the extension and open **Options** to fill in your profile and upload your resume.

## Usage

1. Fill in your profile and upload your resume on the Options page.
2. Browse to a job page and click **Save to queue** (or right-click and choose it).
3. Open the popup to see each job's match percentage.
4. Click **Start applying**, review the autofilled form, click Apply on the site, then mark the job as Applied or Skip in the panel.

## Privacy

- Your profile, resume text and saved jobs are stored locally in your browser (`chrome.storage`). PDF parsing happens in the browser.
- Nothing is sent anywhere unless you enable the optional AI features, which will send only what is needed for that request.

## Responsible use

Many job sites restrict automated applications in their terms of service. Hungry Cheetha Job Hunter is designed as an assistant: it fills forms, but you decide and submit each application yourself. Use it in line with the terms of the sites you use.

## Roadmap

- [ ] Project skeleton and manifest
- [ ] Save job from page (capture.js)
- [ ] Profile page and storage
- [ ] PDF resume parsing
- [ ] Match percentage (rule-based)
- [ ] Autofill with field matching
- [ ] Queue runner and floating panel
- [ ] Tracker with statuses and notes
- [ ] Export queue to CSV
- [ ] AI match analysis
- [ ] AI cover letter and question answering
- [ ] Job discovery from public APIs

## Tech stack

JavaScript, Chrome Extensions API (Manifest V3), `chrome.storage`, content scripts, service worker, pdf.js.

## Author

[NSathvikSriram](https://github.com/NSathvikSriram)

## License

MIT
