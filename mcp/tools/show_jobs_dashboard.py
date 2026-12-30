# TOOL 6 - UI. Builds a Prefab dashboard page of the saved jobs and returns its address. Read-only.
import os
from collections import Counter
from typing import Annotated

from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from prefab_ui.app import PrefabApp
from prefab_ui.components import Card, CardContent, Column, DataTable, DataTableColumn, Grid, H3, Metric, Muted
from prefab_ui.components.charts import BarChart, ChartSeries
from pydantic import Field

import common


def build_dashboard(title: str, saved: list[dict]) -> PrefabApp:
    """Read this top to bottom and you can see the page: a title, four number cards, a chart and a table."""
    by_status = Counter(j.get("status", "Saved") for j in saved)
    with PrefabApp(title=title) as app:
        with Column(gap=4, css_class="p-6"):
            H3(title)
            Muted(f"{len(saved)} saved job{'s' if len(saved) != 1 else ''} - built {common.now()}")
            if not saved:
                Muted("Nothing is saved yet. Ask the agent to search for jobs and save the best ones, then show this again.")
            else:
                with Grid(columns=4, gap=4):
                    for label, value in [("Saved jobs", len(saved)), ("Applied", by_status["Applied"]),
                                         ("Interviews", by_status["Interview"]), ("Offers", by_status["Offer"])]:
                        with Card():
                            with CardContent(css_class="p-4"):
                                Metric(label=label, value=value)
                BarChart(data=[{"status": s, "jobs": by_status[s]} for s in common.STATUSES],
                         series=[ChartSeries(data_key="jobs", label="Jobs")], xAxis="status", height=200, animate=False)
                keys = [("title", "Title"), ("company", "Company"), ("location", "Location"), ("status", "Status"),
                        ("posted", "Posted"), ("note", "Note"), ("link", "Link")]
                DataTable(columns=[DataTableColumn(key=k, header=h, sortable=True) for k, h in keys],
                          rows=[{k: str(j.get(k, "")) for k, _ in keys} for j in saved], search=True)
    return app


def show_jobs_dashboard(title: Annotated[str, Field(description="Heading for the dashboard, up to 80 characters")] = "My saved jobs") -> dict:
    """Show the user's saved jobs as a visual dashboard (number cards, a chart and a searchable table).
    The page opens on the user's screen, so do not list the jobs again in your answer unless asked."""
    common.require("jobs:read")
    title = (title or "").strip() or "My saved jobs"
    if len(title) > 80:
        raise ToolError("title is longer than 80 characters. Use a shorter heading.")
    saved = common.load_saved()
    try:
        common.DASHBOARD_FILE.write_text(build_dashboard(title, saved).html(), encoding="utf-8")
    except OSError as e:
        raise ToolError(f"The dashboard page could not be written ({e}). Tell the user.")
    base = os.environ.get("JOBS_PUBLIC_URL", "http://127.0.0.1:8765")
    return {"url": f"{base}/dashboard", "file": str(common.DASHBOARD_FILE), "saved_count": len(saved),
            "message": "Dashboard is ready." if saved else "Dashboard is ready, but no jobs are saved yet, so it shows an empty state."}


def register(mcp) -> None:
    mcp.tool(annotations=ToolAnnotations(read_only_hint=True, open_world_hint=False))(show_jobs_dashboard)
