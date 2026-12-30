# TOOL 3 - File CRUD: READ. Lists the saved jobs. Read-only.
from typing import Annotated, Literal

from mcp_types import ToolAnnotations
from pydantic import Field

import common


def list_saved_jobs(status: Annotated[Literal["Saved", "Applied", "Interview", "Offer", "Rejected"] | None,
                                      Field(description="Only jobs with this status. Leave out for all.")] = None) -> dict:
    """List the jobs saved in the user's file, with their id, status and note.
    Call this before updating or removing a job, or to answer questions about what is saved."""
    common.require("jobs:read")
    rows = [r for r in common.load_saved() if status is None or r.get("status") == status]
    note = "" if rows else ("Nothing is saved yet. Search for jobs and save some." if status is None else f"No saved job has status '{status}'.")
    return {"count": len(rows), "jobs": rows, "note": note}


def register(mcp) -> None:
    mcp.tool(annotations=ToolAnnotations(read_only_hint=True, open_world_hint=False))(list_saved_jobs)
