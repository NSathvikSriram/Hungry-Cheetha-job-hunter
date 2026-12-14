# Results: Gemini Flash vs Claude Haiku

Task: from resume text, return `{roles, skills, years, location}` as schema-valid JSON.
Baseline set: 8 sample resumes (`src/evalset.js`). Success = right role, years within 1, at least 75% of expected skills found.

> Fill this in by running **Compare models** (`eval.html`) with your own API keys and pasting the generated table here.
> Do not edit the numbers by hand.

| Model | Task success | Valid JSON (1st try) | Valid JSON (after 1 retry) | Avg latency | Tokens in/out | Cost for 8 resumes |
|---|---|---|---|---|---|---|
| Gemini Flash | _run it_ | _run it_ | _run it_ | _run it_ | _run it_ | _run it_ |
| Claude Haiku | _run it_ | _run it_ | _run it_ | _run it_ | _run it_ | _run it_ |

Notes: date of run, model ids used, and which Gemini plan (free tier = $0 actual cost; the table shows the paid-plan estimate).
