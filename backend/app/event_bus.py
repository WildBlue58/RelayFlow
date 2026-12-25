from __future__ import annotations

import asyncio
import json
from collections import defaultdict
from collections.abc import AsyncIterator
from typing import Any

from ag_ui.core import (
    BaseEvent,
    CustomEvent,
    RunErrorEvent,
    RunFinishedEvent,
    RunStartedEvent,
    StateDeltaEvent,
    StepFinishedEvent,
    StepStartedEvent,
    TextMessageContentEvent,
    TextMessageEndEvent,
    TextMessageStartEvent,
    ToolCallArgsEvent,
    ToolCallEndEvent,
    ToolCallStartEvent,
)

from app.config import settings
from app.storage import storage


class AGUIEventBus:
    """AG-UI 1.0 事件总线：PostgreSQL/SQLite 为 SSOT，支持可选 Redis Streams 与 Last-Event-ID 断线补发。"""

    def __init__(self) -> None:
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)
        self._redis: Any = None

    async def init(self) -> None:
        if settings.redis_url:
            try:
                import redis.asyncio as aioredis

                client = aioredis.from_url(settings.redis_url, decode_responses=True)
                await client.ping()
                self._redis = client
            except Exception:
                self._redis = None

    @property
    def redis_active(self) -> bool:
        return self._redis is not None

    async def publish(
        self,
        run_id: str,
        event: BaseEvent,
        node_id: str | None = None,
    ) -> dict[str, Any]:
        payload = event.model_dump(mode="json", by_alias=True, exclude_none=True)
        record = await storage.append_event(
            run_id=run_id,
            event_type=str(payload.get("type", "CUSTOM")),
            payload=payload,
            node_id=node_id,
        )

        if self._redis is not None:
            try:
                stream_key = f"relayflow:events:{run_id}"
                await self._redis.xadd(
                    stream_key,
                    {"seq": str(record["seq"]), "data": json.dumps(record, ensure_ascii=False)},
                    maxlen=500,
                )
                await self._redis.expire(stream_key, 3600)
            except Exception:
                pass

        for q in list(self._subscribers.get(run_id, ())):
            try:
                q.put_nowait(record)
            except asyncio.QueueFull:
                pass
        return record

    async def subscribe(self, run_id: str, last_event_id: int = 0) -> AsyncIterator[str]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        self._subscribers[run_id].add(queue)
        sent_seq = last_event_id
        try:
            # 1) 优先从 SSOT 回放断线期间错过的历史事件
            history = await storage.list_events(run_id, after_seq=last_event_id)
            for rec in history:
                sent_seq = rec["seq"]
                yield self._format_sse(rec)

            # 2) 订阅实时增量事件，同时定期发送心跳保活
            while True:
                try:
                    rec = await asyncio.wait_for(queue.get(), timeout=15.0)
                    if rec["seq"] <= sent_seq:
                        continue
                    sent_seq = rec["seq"]
                    yield self._format_sse(rec)
                except TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            self._subscribers[run_id].discard(queue)
            if not self._subscribers[run_id]:
                self._subscribers.pop(run_id, None)

    @staticmethod
    def _format_sse(record: dict[str, Any]) -> str:
        envelope = {
            "seq": record["seq"],
            "nodeId": record["node_id"],
            "createdAt": record["created_at"],
            "event": record["payload"],
        }
        return f"id: {record['seq']}\nevent: agui\ndata: {json.dumps(envelope, ensure_ascii=False)}\n\n"


event_bus = AGUIEventBus()

__all__ = [
    "CustomEvent",
    "RunErrorEvent",
    "RunFinishedEvent",
    "RunStartedEvent",
    "StateDeltaEvent",
    "StepFinishedEvent",
    "StepStartedEvent",
    "TextMessageContentEvent",
    "TextMessageEndEvent",
    "TextMessageStartEvent",
    "ToolCallArgsEvent",
    "ToolCallEndEvent",
    "ToolCallStartEvent",
    "event_bus",
]
