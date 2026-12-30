# Hungry Cheetha MCP server. It only creates the server and attaches the six tool files.
#   python server.py           -> stdio  (a client starts it, e.g. test_client.py)
#   python server.py --http    -> Streamable HTTP on http://127.0.0.1:8765/mcp  (the Chrome extension connects here)
import logging
import os
import sys

from dotenv import load_dotenv
from mcp.server import MCPServer
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from starlette.responses import HTMLResponse

import common
from tools import list_saved_jobs, remove_saved_job, save_job, search_jobs, show_jobs_dashboard, update_saved_job

load_dotenv()
# Over stdio, stdout belongs to the protocol. Log to stderr. Never use print().
logging.basicConfig(level=logging.WARNING)

PORT = int(os.environ.get("JOBS_PORT", "8765"))
HTTP = "--http" in sys.argv

# --- Who is calling? (HTTP only). Fixed demo tokens are fine on 127.0.0.1; change them in .env if you like.
AGENT_TOKEN = os.environ.get("JOBS_AGENT_TOKEN", "agent-token")     # may read and write
VIEWER_TOKEN = os.environ.get("JOBS_VIEWER_TOKEN", "viewer-token")  # may only read
CALLERS = {
    VIEWER_TOKEN: AccessToken(token=VIEWER_TOKEN, client_id="viewer", scopes=["jobs:read"]),
    AGENT_TOKEN: AccessToken(token=AGENT_TOKEN, client_id="agent", scopes=["jobs:read", "jobs:write"]),
}


class DemoVerifier:
    async def verify_token(self, token: str) -> AccessToken | None:
        return CALLERS.get(token)


auth = {}
if HTTP:
    auth = {"token_verifier": DemoVerifier(),
            "auth": AuthSettings(issuer_url="https://auth.example.com", resource_server_url=f"http://127.0.0.1:{PORT}/mcp",
                                 required_scopes=["jobs:read"], validate_token_resource=False)}

mcp = MCPServer("hungry-cheetha-jobs", version="1.0.0",
                instructions="Find live job postings, keep a saved-jobs list in a local file, and show it as a dashboard. "
                             "Job ids look like rem-123 and come from search_jobs. Search before you save.", **auth)

# One line per tool file.
search_jobs.register(mcp)
save_job.register(mcp)
list_saved_jobs.register(mcp)
update_saved_job.register(mcp)
remove_saved_job.register(mcp)
show_jobs_dashboard.register(mcp)


@mcp.custom_route("/dashboard", methods=["GET"])
async def dashboard_page(request):
    """Serves the page that show_jobs_dashboard last built. Open it in a normal browser tab."""
    if not common.DASHBOARD_FILE.exists():
        return HTMLResponse("<h3>No dashboard yet. Ask the agent to show your jobs dashboard first.</h3>", status_code=404)
    return HTMLResponse(common.DASHBOARD_FILE.read_text(encoding="utf-8"))


if __name__ == "__main__":
    if HTTP:
        mcp.run(transport="streamable-http", host="127.0.0.1", port=PORT)
    else:
        mcp.run(transport="stdio")
