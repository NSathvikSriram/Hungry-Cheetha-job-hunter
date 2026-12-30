# TOOL 1 - Internet. Searches live job postings. Read-only.
import re

import httpx2
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations

import common


def search_jobs(role: str, limit: int = 5) -> dict:
    """Search LIVE job postings on the internet (Remotive) for one role. Read-only.
    Returns an id, title, company, location, posted date and link for each job.
    Use the ids with save_job.

    Args:
        role: Job title or keywords, for example "data engineer"
        limit: How many jobs to return, between 1 and 20
    """
    role = role.strip()
    if len(role) < 2:
        raise ToolError("role is empty. Pass a job title such as 'data engineer'. Ask the user what job they want.")
    if not 1 <= limit <= 20:
        raise ToolError(f"limit must be between 1 and 20, you sent {limit}. Try 5.")

    try:
        reply = httpx2.get("https://remotive.com/api/remote-jobs", params={"search": role}, timeout=15)
        reply.raise_for_status()
        jobs = reply.json()["jobs"]
    except Exception as e:
        raise ToolError(f"The job site did not answer ({e}). Tell the user to try again in a minute. Do not invent jobs.")

    # Remotive's own search is loose, so keep only jobs whose title or tags contain every word of the role.
    words = [w for w in re.split(r"\W+", role.lower()) if w]
    rows = []
    for j in jobs:
        text = " ".join([j.get("title", ""), j.get("category", ""), " ".join(j.get("tags") or [])]).lower()
        if all(w in text for w in words):
            rows.append({"id": f"rem-{j['id']}", "title": j["title"], "company": j["company_name"],
                         "location": j.get("candidate_required_location") or "Remote", "posted": j["publication_date"][:10],
                         "link": j["url"], "description": re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", j.get("description", "")))[:1200]})
    if not rows:
        raise ToolError(f"No jobs found for '{role}'. Try a shorter or different title, for example one or two words.")

    rows = rows[:limit]
    common.remember_jobs(rows)   # so save_job can find them by id later
    return {"count": len(rows), "jobs": [{k: v for k, v in r.items() if k != "description"} for r in rows]}


def register(mcp) -> None:
    """Called once by server.py to attach this tool to the server."""
    mcp.tool(annotations=ToolAnnotations(read_only_hint=True, open_world_hint=True))(search_jobs)
