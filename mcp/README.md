# Hungry Cheetha - job MCP server

An MCP server (Python, `mcp` 2.x) that finds live job postings, keeps a saved-jobs list in a local JSON file, and shows it as a Prefab dashboard.
It is the tool layer for the "Hungry cheetha - job hunter" Chrome extension agent.

## Tools (one file each in `tools/`)

| Kind | Tool | What it does | Changes data? |
|---|---|---|---|
| Internet | `search_jobs(role, limit)` | Live postings from Remotive, filtered to the role. Returns ids like `rem-123` | No |
| File - Create | `save_job(job_ids)` | Saves 1-20 jobs to `saved_jobs.json`. One unknown id means nothing is saved | Yes |
| File - Read | `list_saved_jobs(status?)` | Lists saved jobs with status and note | No |
| File - Update | `update_saved_job(job_id, status?, note?)` | Sets status (Saved, Applied, Interview, Offer, Rejected) and/or a note | Yes |
| File - Delete | `remove_saved_job(job_ids)` | Permanently removes saved jobs. One unknown id means nothing is removed | Yes (destructive) |
| UI (Prefab) | `show_jobs_dashboard(title?)` | Builds a dashboard (cards, chart, searchable table) and returns its address | No |

Example prompt that uses all three kinds:
> Find the latest data engineer jobs, save the first two, and show me a dashboard.

Which tools run for it: `search_jobs` -> `save_job` -> `show_jobs_dashboard`.

## Setup
```bash
python -m venv .venv
.venv\Scripts\activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt   # needs Python 3.11+ and mcp 2.4+
```

## Run it
```bash
# Look at it with the MCP Inspector (stdio) - needs Node 22+
npx @modelcontextprotocol/inspector .venv\Scripts\python server.py

# Streamable HTTP on http://127.0.0.1:8765/mcp (what a Chrome extension connects to)
python server.py --http
```
The dashboard page is served at `http://127.0.0.1:8765/dashboard` (HTTP mode). Open it in a normal browser tab: Prefab loads its scripts from a CDN, which an extension page may not.

## Safety
- **Permissions.** Over HTTP every request needs `Authorization: Bearer <token>`. No token gives HTTP 401. `viewer-token` has only `jobs:read`; `agent-token` has `jobs:read` and `jobs:write`. `save_job`, `update_saved_job` and `remove_saved_job` check `jobs:write` and refuse a read-only caller ("Permission denied... Do not try again"). Over stdio the `JOBS_SCOPES` variable decides (default: both). Tokens can be changed in `.env` (see `.env.example`). The fixed demo tokens are for a local machine only; a real server would use OAuth.
- **Errors tell the model what to do next**, e.g. `Unknown job id(s): nope-1. Call search_jobs first and use the ids it returns.`
- **Writes are all-or-nothing and atomic.** A bad id in a batch changes nothing; files are written to a temp file and renamed; a lock stops two calls from overwriting each other; a damaged JSON file gives a clear error instead of a crash.
- **Input limits:** role 2+ characters, `limit` 1-20, at most 20 ids per call, note up to 300 characters, title up to 80.
- Secrets and personal data stay out of git: see `.gitignore` (`.env`, `saved_jobs.json`, `search_cache.json`, `dashboard.html`).

## Tests (no LLM, no internet)
```bash
python -m pytest -v
```
9 contract tests start the real server and call it like a client: tool list, read-only refusal (and the file stays untouched), error messages, a full create/read/update/delete round trip, all-or-nothing batches, bad arguments, 8 saves at the same time, a damaged file, and the dashboard (empty and filled).
`python test_client.py` walks through every tool and prints what the model would read.

## Files
```
server.py            builds the server and attaches the tools; /dashboard route; --http mode with tokens
common.py            file read/write, search cache, id checks, the permission check
tools/               one file per tool
tests/test_contract.py
test_client.py       a readable walkthrough of all tools
```
