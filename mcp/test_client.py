# Walks through all 6 tools like an agent would, and shows the errors. Uses a TEMP data file, so your real saved_jobs.json is untouched.
#   python test_client.py
import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path

from mcp import Client, StdioServerParameters

HERE = Path(__file__).parent
TMP = Path(tempfile.mkdtemp()) / "saved_jobs.json"


def server(scopes: str = "jobs:read jobs:write"):
    env = {**os.environ, "JOBS_DATA_FILE": str(TMP), "JOBS_SCOPES": scopes}
    return StdioServerParameters(command=sys.executable, args=[str(HERE / "server.py")], env=env)


async def show(client, name, **args):
    """Call a tool, print what the model would read (the text part), and return the parsed data."""
    r = await client.call_tool(name, args)
    text = r.content[0].text
    print(f"\n> {name}({args})\n  error={r.is_error}  {text[:330].replace(chr(10), ' ')}")
    return None if r.is_error else json.loads(text)


async def main():
    async with Client(server()) as client:
        print("TOOLS:", [t.name for t in (await client.list_tools()).tools])
        found = await show(client, "search_jobs", role="engineer", limit=3)
        ids = [j["id"] for j in found["jobs"]]
        await show(client, "list_saved_jobs")                                    # empty at first
        await show(client, "save_job", job_ids=["nope-1"])                       # FAIL: unknown id
        await show(client, "save_job", job_ids=ids[:2])                          # CREATE
        await show(client, "save_job", job_ids=ids[:2])                          # again: harmless
        await show(client, "update_saved_job", job_id=ids[0], status="Applied", note="sent cv")   # UPDATE
        await show(client, "update_saved_job", job_id="rem-0")                   # FAIL: nothing to update
        await show(client, "list_saved_jobs", status="Applied")                  # READ
        dash = await show(client, "show_jobs_dashboard", title="My jobs")        # UI
        print("  dashboard file exists:", Path(dash["file"]).exists(), "|", dash["url"])
        await show(client, "remove_saved_job", job_ids=[ids[1], "rem-0"])        # FAIL: nothing removed
        await show(client, "remove_saved_job", job_ids=[ids[1]])                 # DELETE
        await show(client, "list_saved_jobs")
        await show(client, "search_jobs", role="engineer", limit=500)            # FAIL: bad limit

    print("\n===== same server, READ-ONLY caller =====")
    async with Client(server("jobs:read")) as client:
        await show(client, "list_saved_jobs")                                    # allowed
        await show(client, "save_job", job_ids=ids[:1])                          # REFUSED
        await show(client, "remove_saved_job", job_ids=ids[:1])                  # REFUSED


if __name__ == "__main__":
    asyncio.run(main())
