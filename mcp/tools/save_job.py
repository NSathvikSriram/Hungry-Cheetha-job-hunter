# TOOL 2 - File CRUD: CREATE. Saves jobs to saved_jobs.json. Changes data.
from typing import Annotated

from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from pydantic import Field

import common


def save_job(job_ids: Annotated[list[str], Field(description="Ids from search_jobs, e.g. ['rem-123','rem-456']. 1-20 ids in ONE call.")]) -> dict:
    """Save one or several jobs to the user's saved-jobs file. This changes the user's data:
    only call it when the user asked you to save. If any id is unknown, nothing is saved.
    Saving the same job twice is harmless."""
    common.require("jobs:write")
    ids = common.clean_ids(job_ids)
    found, missing = common.find_cached(ids)
    if missing:
        raise ToolError(f"Nothing was saved. Unknown job id(s): {', '.join(missing[:10])}. Call search_jobs first and use the ids it returns.")

    try:
        with common._lock:
            rows = common.load_saved()
            have = {r["id"] for r in rows}
            added = []
            for j in found:
                if j["id"] not in have:
                    rows.append({**{k: v for k, v in j.items() if k != "description"}, "status": "Saved", "note": "",
                                 "saved_at": common.now(), "updated_at": common.now()})
                    added.append(j)
            if added:
                common.write_saved(rows)
    except OSError as e:
        raise ToolError(f"The saved-jobs file could not be written ({e}). Call list_saved_jobs to check what is saved before you try again.")

    added_ids = {j["id"] for j in added}
    return {"saved": [f"{j['title']} at {j['company']}" for j in found if j["id"] in added_ids],
            "already_saved": [f"{j['title']} at {j['company']}" for j in found if j["id"] not in added_ids],
            "total_saved": len(rows)}


def register(mcp) -> None:
    mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=True, open_world_hint=False))(save_job)
