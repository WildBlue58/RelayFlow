from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any

from fastmcp import Client
from fastmcp.client.transports import StdioTransport

SERVER_SCRIPT = Path(__file__).resolve().parents[1] / "mcp_server" / "server.py"


class RelayMCPClient:
    """常驻独立 FastMCP 子进程客户端：复用标准 stdio 协议连接，断线自动拉起。"""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._client: Client | None = None

    def _build_transport(self) -> StdioTransport:
        return StdioTransport(
            command=sys.executable,
            args=[str(SERVER_SCRIPT)],
            cwd=str(SERVER_SCRIPT.parent.parent),
        )

    async def _ensure_connected(self) -> Client:
        if self._client is None:
            client = Client(self._build_transport())
            await client.__aenter__()
            self._client = client
        return self._client

    async def close(self) -> None:
        async with self._lock:
            await self._reset_unlocked()

    async def list_tools(self) -> list[dict[str, Any]]:
        async with self._lock:
            for attempt in range(2):
                try:
                    client = await self._ensure_connected()
                    tools = await client.list_tools()
                    return [
                        {
                            "name": t.name,
                            "description": t.description or "",
                            "risk_level": "write" if "[write]" in (t.description or "") else "read",
                            "input_schema": t.inputSchema,
                        }
                        for t in tools
                    ]
                except Exception:  # noqa: BLE001
                    await self._reset_unlocked()
                    if attempt == 1:
                        raise
            return []

    async def call_tool(self, tool_name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        async with self._lock:
            for attempt in range(2):
                try:
                    client = await self._ensure_connected()
                    result = await client.call_tool(tool_name, arguments)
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
                except Exception:  # noqa: BLE001
                    await self._reset_unlocked()
                    if attempt == 1:
                        raise
            return {"status": "ERROR"}

    async def _reset_unlocked(self) -> None:
        if self._client is not None:
            try:
                await self._client.__aexit__(None, None, None)
            except Exception:  # noqa: BLE001
                pass
            self._client = None


mcp_client = RelayMCPClient()
