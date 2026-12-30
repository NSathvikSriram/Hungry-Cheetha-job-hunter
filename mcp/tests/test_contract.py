"""Contract tests: they call the real server like a client would, with NO LLM and NO internet.
Run:  python -m pytest -v
Each test gets its own temp data folder, and the search cache is pre-filled so save_job has jobs to work with."""
import asyncio
import json
import os
import sys
from pathlib import Path

import pytest
from mcp import Client, StdioServerParameters

ROOT = Path(__file__).resolve().parent.parent
JOBS = {f"rem-{n}": {"id": f"rem-{n}", "title": f"Engineer {n}", "company": f"Co{n}", "location": "Remote", "posted": "2026-12-01",
                     "link": f"https://example.com/{n}", "description": "python sql"} for n in range(1, 9)}


@pytest.fixture
def data(tmp_path):
    (tmp_path / "search_cache.json").write_text(json.dumps(JOBS), encoding="utf-8")
    return tmp_path / "saved_jobs.json"


def params(data: Path, scopes="jobs:read jobs:write"):
    env = {**os.environ, "JOBS_DATA_FILE": str(data), "JOBS_SCOPES": scopes}
    return StdioServerParameters(command=sys.executable, args=[str(ROOT / "server.py")], env=env)


def run(data, steps, scopes="jobs:read jobs:write"):
    """steps: a list of (tool, args). Returns a list of (is_error, text)."""
    async def go():
        async with Client(params(data, scopes)) as client:
            out = []
            for name, args in steps:
                r = await client.call_tool(name, args)
                out.append((r.is_error, r.content[0].text))
            return out
    return asyncio.run(go())


def saved_ids(data: Path):
    return [r["id"] for r in json.loads(data.read_text(encoding="utf-8"))] if data.exists() else []


# 1 ------------------------------------------------------------------------------------------------ the contract itself
def test_server_offers_the_six_tools_each_with_a_description(data):
    async def go():
        async with Client(params(data)) as c:
            return (await c.list_tools()).tools
    tools = asyncio.run(go())
    assert {t.name for t in tools} == {"search_jobs", "save_job", "list_saved_jobs", "update_saved_job", "remove_saved_job", "show_jobs_dashboard"}
    assert all(t.description and len(t.description) > 30 for t in tools)
    by = {t.name: t for t in tools}
    assert by["list_saved_jobs"].annotations.read_only_hint is True
    assert by["remove_saved_job"].annotations.destructive_hint is True


# 2 ------------------------------------------------------------------------------------------------ PERMISSION
def test_read_only_caller_is_refused_and_nothing_changes(data):
    run(data, [("save_job", {"job_ids": ["rem-1"]})])                               # an agent saves one job
    before = saved_ids(data)
    out = run(data, [("list_saved_jobs", {}), ("save_job", {"job_ids": ["rem-2"]}),
                     ("update_saved_job", {"job_id": "rem-1", "status": "Applied"}), ("remove_saved_job", {"job_ids": ["rem-1"]})],
              scopes="jobs:read")
    assert out[0][0] is False                                                        # reading is allowed
    for is_error, text in out[1:]:                                                   # every write is refused
        assert is_error and "Permission denied" in text and "Do not try again" in text
    assert saved_ids(data) == before == ["rem-1"]                                    # and the file is untouched


# 3 ------------------------------------------------------------------------------------------------ ERRORS tell the model what to do
def test_errors_say_what_to_do_next(data):
    out = run(data, [("save_job", {"job_ids": ["nope-1"]}), ("save_job", {"job_ids": []}), ("update_saved_job", {"job_id": "rem-1"}),
                     ("update_saved_job", {"job_id": "rem-1", "status": "Applied"}), ("remove_saved_job", {"job_ids": ["rem-1"]})])
    assert out[0][0] and "search_jobs" in out[0][1] and "nope-1" in out[0][1]
    assert out[1][0] and "empty" in out[1][1]
    assert out[2][0] and "Pass a status" in out[2][1]
    assert out[3][0] and "save a job first" in out[3][1]                             # empty list -> tells the model to save first
    assert out[4][0] and "list_saved_jobs" in out[4][1]


# 4 ------------------------------------------------------------------------------------------------ CRUD round trip
def test_create_read_update_delete_round_trip(data):
    out = run(data, [("save_job", {"job_ids": ["rem-1", "rem-2"]}), ("save_job", {"job_ids": ["rem-1"]}),
                     ("update_saved_job", {"job_id": "REM-1 ", "status": "Interview", "note": "call on Monday"}),
                     ("list_saved_jobs", {"status": "Interview"}), ("remove_saved_job", {"job_ids": ["rem-2"]}), ("list_saved_jobs", {})])
    assert not any(e for e, _ in out)
    assert json.loads(out[0][1])["total_saved"] == 2
    assert json.loads(out[1][1])["saved"] == [] and len(json.loads(out[1][1])["already_saved"]) == 1   # saving twice is harmless
    assert json.loads(out[3][1])["jobs"][0]["note"] == "call on Monday"                                # ids are case/space tolerant
    assert saved_ids(data) == ["rem-1"]


# 5 ------------------------------------------------------------------------------------------------ all-or-nothing
def test_one_bad_id_means_nothing_is_saved_or_removed(data):
    run(data, [("save_job", {"job_ids": ["rem-1"]})])
    out = run(data, [("save_job", {"job_ids": ["rem-2", "rem-99"]}), ("remove_saved_job", {"job_ids": ["rem-1", "rem-99"]})])
    assert out[0][0] and out[1][0]
    assert saved_ids(data) == ["rem-1"]


# 6 ------------------------------------------------------------------------------------------------ bad arguments, no internet needed
def test_bad_arguments_are_rejected_before_any_network_call(data):
    out = run(data, [("search_jobs", {"role": "x"}), ("search_jobs", {"role": "engineer", "limit": 500}),
                     ("save_job", {"job_ids": [f"rem-{n}" for n in range(30)]}), ("update_saved_job", {"job_id": "rem-1", "note": "a" * 301}),
                     ("update_saved_job", {"job_id": "rem-1", "status": "Maybe"}), ("show_jobs_dashboard", {"title": "t" * 100})])
    assert all(e for e, _ in out)
    assert "role is empty" in out[0][1] and "between 1 and 20" in out[1][1] and "limit is 20" in out[2][1]
    assert "limit is 300" in out[3][1] and "title is longer" in out[5][1]


# 7 ------------------------------------------------------------------------------------------------ many calls at once
def test_parallel_saves_do_not_lose_updates(data):
    async def go():
        async with Client(params(data)) as c:
            await asyncio.gather(*[c.call_tool("save_job", {"job_ids": [f"rem-{n}"]}) for n in range(1, 9)])
    asyncio.run(go())
    assert sorted(saved_ids(data)) == sorted(JOBS)


# 8 ------------------------------------------------------------------------------------------------ a damaged file
def test_damaged_file_gives_a_clear_error_not_a_crash(data):
    data.write_text("{ this is not json", encoding="utf-8")
    out = run(data, [("list_saved_jobs", {}), ("save_job", {"job_ids": ["rem-1"]})])
    assert all(e and "damaged" in t for e, t in out)


# 9 ------------------------------------------------------------------------------------------------ the UI tool
def test_dashboard_is_built_for_empty_and_filled_lists(data):
    empty = run(data, [("show_jobs_dashboard", {})])[0]
    page = data.with_name("dashboard.html")
    assert not empty[0] and "no jobs are saved yet" in empty[1] and "Nothing is saved yet" in page.read_text(encoding="utf-8")
    run(data, [("save_job", {"job_ids": ["rem-1"]}), ("update_saved_job", {"job_id": "rem-1", "status": "Applied"})])
    filled = run(data, [("show_jobs_dashboard", {"title": "My jobs"})])[0]
    html = page.read_text(encoding="utf-8")
    assert not filled[0] and json.loads(filled[1])["saved_count"] == 1
    assert "Engineer 1" in html and "My jobs" in html
