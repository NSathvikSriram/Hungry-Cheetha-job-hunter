# TOOL 4 - File CRUD: UPDATE. Changes the status or note of one saved job. Changes data.
from typing import Annotated, Literal

from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from pydantic import Field

import common


def update_saved_job(
    job_id: Annotated[str, Field(description="Id of a saved job, from list_saved_jobs")],
    status: Annotated[Literal["Saved", "Applied", "Interview", "Offer", "Rejected"] | None, Field(description="New status")] = None,
    note: Annotated[str | None, Field(description="A short note, up to 300 characters")] = None,
) -> dict:
    """Change the status or note of ONE saved job, for example mark it Applied. Give a status, a note, or both.
    Only call it when the user asked for the change."""
    common.require("jobs:write")
    if status is None and note is None:
        raise ToolError("Nothing to update. Pass a status (Saved, Applied, Interview, Offer, Rejected), a note, or both.")
    if note is not None and len(note) > 300:
        raise ToolError(f"note is {len(note)} characters but the limit is 300. Shorten it.")
    job_id = common.clean_ids([job_id], "job_id")[0]

    try:
        with common._lock:
            rows = common.load_saved()
            row = next((r for r in rows if r["id"] == job_id), None)
            if row is None:
                have = [r["id"] for r in rows]
                raise ToolError(f"Job '{job_id}' is not in the saved list. " +
                                (f"Saved ids: {', '.join(have[:10])}. Call list_saved_jobs to see them." if have
                                 else "The list is empty, so save a job first."))
            if status is not None:
                row["status"] = status
            if note is not None:
                row["note"] = note
            row["updated_at"] = common.now()
            common.write_saved(rows)
    except OSError as e:
        raise ToolError(f"The saved-jobs file could not be written ({e}). Call list_saved_jobs to check before you try again.")
    return row


def register(mcp) -> None:
    mcp.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=True, open_world_hint=False))(update_saved_job)
