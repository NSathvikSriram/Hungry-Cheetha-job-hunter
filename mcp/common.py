# Shared helpers used by the tool files. Tools never touch the disk directly; they use these.
import json
import os
import threading
from datetime import datetime, timezone
from pathlib import Path

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.mcpserver.exceptions import ToolError

# The file that the four "saved jobs" tools read and write. (Tests point JOBS_DATA_FILE at a temp file.)
DATA_FILE = Path(os.environ.get("JOBS_DATA_FILE") or Path(__file__).parent / "saved_jobs.json")
CACHE_FILE = DATA_FILE.with_name("search_cache.json")     # jobs found by search_jobs, so save_job can use just an id
DASHBOARD_FILE = DATA_FILE.with_name("dashboard.html")    # the page built by show_jobs_dashboard

STATUSES = ("Saved", "Applied", "Interview", "Offer", "Rejected")
_lock = threading.RLock()   # two calls at the same time must not overwrite each other


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def _read(path: Path, default):
    if not path.exists():
        return default
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, type(default)):
            raise ValueError("wrong shape")
        return data
    except ValueError:
        raise ToolError(f"{path.name} is damaged and cannot be read. Tell the user to fix or delete that file.")


def _write(path: Path, data) -> None:
    """Write to a temp file first, then rename, so a crash can never leave a half-written file."""
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


# ---------------------------------------------------------------- saved jobs (the CRUD file)
def load_saved() -> list[dict]:
    with _lock:
        return _read(DATA_FILE, [])


def write_saved(rows: list[dict]) -> None:
    with _lock:
        _write(DATA_FILE, rows)


# ---------------------------------------------------------------- search cache
def remember_jobs(jobs: list[dict]) -> None:
    with _lock:
        cache = _read(CACHE_FILE, {})
        for j in jobs:
            cache.pop(j["id"], None)
            cache[j["id"]] = j
        while len(cache) > 300:             # keep the file small: drop the oldest
            cache.pop(next(iter(cache)))
        _write(CACHE_FILE, cache)


def find_cached(ids: list[str]) -> tuple[list[dict], list[str]]:
    """Returns (jobs found, ids not found)."""
    with _lock:
        cache = _read(CACHE_FILE, {})
    found, missing = [], []
    for i in ids:
        (found.append(cache[i]) if i in cache else missing.append(i))
    return found, missing


# ---------------------------------------------------------------- input checks shared by the id-based tools
def clean_ids(job_ids, name: str = "job_ids", maximum: int = 20) -> list[str]:
    ids = list(dict.fromkeys(str(i).strip().lower() for i in (job_ids or []) if str(i).strip()))
    if not ids:
        raise ToolError(f"{name} is empty. Pass at least one id such as ['rem-123']. Ids come from search_jobs or list_saved_jobs.")
    if len(ids) > maximum:
        raise ToolError(f"{name} has {len(ids)} ids but the limit is {maximum} per call. Split them into batches of {maximum}.")
    return ids


def require(scope: str) -> None:
    """Stop the call if this caller lacks the permission. Used by every tool that changes data."""
    caller = get_access_token()   # set when called over HTTP, None over stdio
    scopes = caller.scopes if caller else os.environ.get("JOBS_SCOPES", "jobs:read jobs:write").split()
    if scope not in scopes:
        raise ToolError(f"Permission denied: this connection does not have '{scope}' (it is read-only). "
                        "Do not try again. Tell the user that changing saved jobs is switched off.")
