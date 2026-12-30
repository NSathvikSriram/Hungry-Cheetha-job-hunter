# TOOL 5 - File CRUD: DELETE. Removes saved jobs. Changes data (destructive).
from typing import Annotated

from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from pydantic import Field

import common


def remove_saved_job(job_ids: Annotated[list[str], Field(description="Ids of saved jobs to remove, from list_saved_jobs. 1-20 ids.")]) -> dict:
    """PERMANENTLY remove jobs from the user's saved list. Only call it when the user asked to remove something.
    If any id is not saved, nothing is removed."""
    common.require("jobs:write")
    ids = common.clean_ids(job_ids)

    try:
        with common._lock:
            rows = common.load_saved()
            have = {r["id"] for r in rows}
            missing = [i for i in ids if i not in have]
            if missing:
                raise ToolError(f"Nothing was removed. Not in the saved list: {', '.join(missing[:10])}. "
                                "Call list_saved_jobs and use the ids it shows.")
            removed = [r for r in rows if r["id"] in ids]
            common.write_saved([r for r in rows if r["id"] not in ids])
    except OSError as e:
        raise ToolError(f"The saved-jobs file could not be written ({e}). Call list_saved_jobs to check what is still saved before you try again.")
    return {"removed": [f"{r['title']} at {r['company']}" for r in removed], "total_saved": len(rows) - len(removed)}


def register(mcp) -> None:
    mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=True, idempotent_hint=True, open_world_hint=False))(remove_saved_job)
