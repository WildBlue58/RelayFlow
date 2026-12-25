from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from fastmcp import Client
from fastmcp.client.transports import StdioTransport

SERVER_SCRIPT = Path(__file__).resolve().parents[1] / "mcp_server" / "server.py"


class RelayMCPClient:
    """通过标准 MCP stdio 协议连接独立 FastMCP 进程，执行工具发现与受控调用。"""

    def _build_transport(self) -> StdioTransport:
        return StdioTransport(
            command=sys.executable,
            args=[str(SERVER_SCRIPT)],
            cwd=str(SERVER_SCRIPT.parent.parent),
        )

    async def list_tools(self) -> list[dict[str, Any]]:
        async with Client(self._build_transport()) as client:
            tools = await client.list_tools()
            results = []
            for t in tools:
                desc = t.description or ""
                risk = "write" if "[write]" in desc else "read"
                results.append(
                    {
                        "name": t.name,
                        "description": desc,
                        "risk_level": risk,
                        "input_schema": t.inputSchema,
                    }
                )
            return results

    async def call_tool(self, tool_name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        async with Client(self._build_transport()) as client:
            result = await client.call_tool(tool_name, arguments)
            # FastMCP 4.x CallToolResult.data 或 content[0].text
            if getattr(result, "data", None) is not None and isinstance(result.data, dict):
                return result.data
            content = getattr(result, "content", None) or []
            for item in content:
                text = getattr(item, "text", None)
                if text:
                    try:
                        parsed = json.loads(text)
                        if isinstance(parsed, dict):
                            return parsed
                    except json.JSONDecodeError:
                        return {"status": "OK", "raw": text}
            return {"status": "OK", "raw": str(result)}


mcp_client = RelayMCPClient()
