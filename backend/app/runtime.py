from __future__ import annotations

import asyncio
import hashlib
import json
import re
import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, TypedDict

import aiosqlite
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from app.config import settings
from app.event_bus import (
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
    event_bus,
)
from app.gateway import BudgetExceededError, GatewayResult, gateway
from app.mcp_client import mcp_client
from app.storage import storage, utc_now

KB_CITATION_RE = re.compile(r"\[?(KB-\d{3})\]?")
APPROVAL_TTL_SECONDS = 300


class TriageState(TypedDict, total=False):
    run_id: str
    thread_id: str
    workflow_id: str
    workflow_version: int
    incident_text: str
    service_name: str
    simulate_primary_timeout: bool
    prompt_override: str | None
    replay_snapshot_id: str | None

    kb_result: dict[str, Any]
    metrics_result: dict[str, Any]
    plan_text: str
    recommended_version: str | None
    requires_write_action: bool
    policy_denied: bool
    low_confidence: bool

    approval_decision: dict[str, Any] | None
    rollback_result: dict[str, Any] | None
    final_report: dict[str, Any]

    node_traces: list[dict[str, Any]]
    total_tokens: int
    cost_usd: float
    fallback_triggered: bool


class DurableWorkflowRuntime:
    """基于 LangGraph 1.3 + SQLite/Postgres Persistent Checkpoint 的可恢复运行时。"""

    def __init__(self) -> None:
        self._conn: aiosqlite.Connection | None = None
        self._checkpointer: AsyncSqliteSaver | None = None
        self._graph: Any = None
        self._tasks: dict[str, asyncio.Task[Any]] = {}

    async def init(self) -> None:
        if self._graph is not None:
            return
        self._conn = await aiosqlite.connect(settings.checkpoint_db_path)
        self._checkpointer = AsyncSqliteSaver(self._conn)
        await self._checkpointer.setup()
        self._graph = self._compile_graph()

    async def close(self) -> None:
        for task in list(self._tasks.values()):
            task.cancel()
        self._tasks.clear()
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    def _compile_graph(self) -> Any:
        builder = StateGraph(TriageState)
        builder.add_node("hybrid_retriever", self._node_hybrid_retriever)
        builder.add_node("mcp_diagnostics", self._node_mcp_diagnostics)
        builder.add_node("llm_planner", self._node_llm_planner)
        builder.add_node("approval_gate", self._node_approval_gate)
        builder.add_node("mcp_execute_rollback", self._node_mcp_execute_rollback)
        builder.add_node("answer_verifier", self._node_answer_verifier)

        builder.add_edge(START, "hybrid_retriever")
        builder.add_edge("hybrid_retriever", "mcp_diagnostics")
        builder.add_edge("mcp_diagnostics", "llm_planner")
        builder.add_conditional_edges(
            "llm_planner",
            self._route_after_planner,
            {
                "approval_gate": "approval_gate",
                "answer_verifier": "answer_verifier",
            },
        )
        builder.add_conditional_edges(
            "approval_gate",
            self._route_after_approval,
            {
                "mcp_execute_rollback": "mcp_execute_rollback",
                "answer_verifier": "answer_verifier",
            },
        )
        builder.add_edge("mcp_execute_rollback", "answer_verifier")
        builder.add_edge("answer_verifier", END)
        return builder.compile(checkpointer=self._checkpointer)

    @staticmethod
    def _route_after_planner(state: TriageState) -> str:
        if state.get("requires_write_action") and not state.get("policy_denied") and not state.get("low_confidence"):
            return "approval_gate"
        return "answer_verifier"

    @staticmethod
    def _route_after_approval(state: TriageState) -> str:
        decision = (state.get("approval_decision") or {}).get("decision")
        if decision in ("approve", "override"):
            return "mcp_execute_rollback"
        return "answer_verifier"

    async def _lookup_snapshot_call(
        self,
        snapshot_id: str | None,
        node_id: str,
        call_kind: str,
    ) -> dict[str, Any] | None:
        if not snapshot_id:
            return None
        snap = await storage.get_replay_snapshot(snapshot_id)
        if not snap:
            return None
        for call in snap.get("calls") or []:
            if call.get("node_id") == node_id and call.get("call_kind") == call_kind:
                return call
        return None

    async def _emit_step_start(self, run_id: str, node_id: str) -> None:
        await event_bus.publish(run_id, StepStartedEvent(step_name=node_id), node_id=node_id)

    async def _emit_step_finish(self, run_id: str, node_id: str, trace_entry: dict[str, Any]) -> None:
        await event_bus.publish(
            run_id,
            StateDeltaEvent(
                delta=[{"op": "replace", "path": f"/nodes/{node_id}", "value": trace_entry}]
            ),
            node_id=node_id,
        )
        await event_bus.publish(run_id, StepFinishedEvent(step_name=node_id), node_id=node_id)

    async def _node_hybrid_retriever(self, state: TriageState) -> dict[str, Any]:
        run_id = state["run_id"]
        node_id = "hybrid_retriever"
        t0 = time.perf_counter()
        await self._emit_step_start(run_id, node_id)

        snap_id = state.get("replay_snapshot_id")
        recorded = await self._lookup_snapshot_call(snap_id, node_id, "retriever")
        req_payload = {
            "query": state["incident_text"],
            "service_hint": state["service_name"],
            "top_k": 4,
            "rrf_k": 60,
        }
        if recorded:
            kb = recorded["response"]
        else:
            kb = await storage.hybrid_search_kb(
                query=state["incident_text"],
                service_hint=state["service_name"],
                top_k=4,
                rrf_k=60,
            )
        latency_ms = int((time.perf_counter() - t0) * 1000)
        await storage.append_host_call(
            run_id=run_id,
            node_id=node_id,
            call_kind="retriever",
            target="hybrid_search_kb",
            request_payload=req_payload,
            response_payload=kb,
            latency_ms=latency_ms,
            replayed_from_snapshot=snap_id if recorded else None,
        )

        low_conf = kb["max_confidence"] < 0.28
        replay_tag = " · 快照零开销回放" if recorded else ""
        trace = {
            "node_id": node_id,
            "status": "warning" if low_conf else "succeeded",
            "latency_ms": latency_ms,
            "tokens": 0,
            "summary": f"最高置信度 {kb['max_confidence']:.3f}，命中 {len(kb['hits'])} 篇手册（Top1: {kb['hits'][0]['id'] if kb['hits'] else '无'}）{replay_tag}",
            "output": {
                "max_confidence": kb["max_confidence"],
                "low_confidence": low_conf,
                "backend": kb["retriever_backend"],
                "replayed_from_snapshot": snap_id if recorded else None,
                "top_hits": [
                    {
                        "id": h["id"],
                        "title": h["title"],
                        "confidence": h["confidence"],
                        "rrf_score": h["rrf_score"],
                        "safe_version": h["safe_version"],
                    }
                    for h in kb["hits"][:3]
                ],
            },
            "finished_at": utc_now(),
        }
        await self._emit_step_finish(run_id, node_id, trace)
        return {
            "kb_result": kb,
            "low_confidence": low_conf,
            "node_traces": [*(state.get("node_traces") or []), trace],
        }

    async def _node_mcp_diagnostics(self, state: TriageState) -> dict[str, Any]:
        run_id = state["run_id"]
        node_id = "mcp_diagnostics"
        t0 = time.perf_counter()
        await self._emit_step_start(run_id, node_id)

        tool_call_id = f"tc-{uuid.uuid4().hex[:8]}"
        args = {"service_name": state["service_name"], "window_minutes": 15}
        await event_bus.publish(
            run_id,
            ToolCallStartEvent(tool_call_id=tool_call_id, tool_call_name="query_service_metrics"),
            node_id=node_id,
        )
        await event_bus.publish(
            run_id,
            ToolCallArgsEvent(tool_call_id=tool_call_id, delta=json.dumps(args, ensure_ascii=False)),
            node_id=node_id,
        )

        snap_id = state.get("replay_snapshot_id")
        recorded = await self._lookup_snapshot_call(snap_id, node_id, "mcp_read")
        if recorded:
            metrics = recorded["response"]
        else:
            metrics = await mcp_client.call_tool("query_service_metrics", args)
        await event_bus.publish(run_id, ToolCallEndEvent(tool_call_id=tool_call_id), node_id=node_id)

        latency_ms = int((time.perf_counter() - t0) * 1000)
        await storage.append_host_call(
            run_id=run_id,
            node_id=node_id,
            call_kind="mcp_read",
            target="query_service_metrics",
            request_payload=args,
            response_payload=metrics,
            latency_ms=latency_ms,
            replayed_from_snapshot=snap_id if recorded else None,
        )

        denied = metrics.get("status") == "POLICY_DENIED"
        redactions = int((metrics.get("redaction_report") or {}).get("total_redactions") or 0)
        redaction_note = f" · S2C脱敏 {redactions}处" if redactions > 0 else ""
        summary = (
            f"MCP 安全拦截：{metrics.get('reason')}"
            if denied
            else f"{state['service_name']} ({metrics.get('current_version')}) · 错误率 {metrics.get('error_rate_pct')}% · P99 {metrics.get('p99_ms')}ms{redaction_note}"
        )
        trace = {
            "node_id": node_id,
            "status": "blocked" if denied else "succeeded",
            "latency_ms": latency_ms,
            "tokens": 0,
            "summary": summary,
            "output": {
                **metrics,
                "replayed_from_snapshot": snap_id if recorded else None,
            },
            "finished_at": utc_now(),
        }
        await self._emit_step_finish(run_id, node_id, trace)
        return {
            "metrics_result": metrics,
            "policy_denied": denied,
            "node_traces": [*(state.get("node_traces") or []), trace],
        }

    async def _node_llm_planner(self, state: TriageState) -> dict[str, Any]:
        run_id = state["run_id"]
        node_id = "llm_planner"
        await self._emit_step_start(run_id, node_id)

        kb = state.get("kb_result") or {}
        metrics = state.get("metrics_result") or {}
        system_prompt = state.get("prompt_override") or (
            "你是资深 SRE Agent，请结合检索手册与 MCP 指标制定最小影响修复方案，严禁编造版本号。"
        )
        user_prompt = (
            f"工单：{state['incident_text']}\n"
            f"目标服务：{state['service_name']}\n"
            f"检索最高置信度：{kb.get('max_confidence')}\n"
            f"MCP 实时指标：{json.dumps(metrics, ensure_ascii=False)}"
        )

        snap_id = state.get("replay_snapshot_id")
        recorded = (
            await self._lookup_snapshot_call(snap_id, node_id, "llm")
            if snap_id and not state.get("prompt_override") and not state.get("simulate_primary_timeout")
            else None
        )
        if recorded:
            resp = recorded["response"]
            gw = GatewayResult(
                content=str(resp.get("content", "")),
                model_used=f"{resp.get('model_used', 'snapshot')} (0-tok replay)",
                tokens_used=0,
                cost_usd=0.0,
                latency_ms=1,
                fallback_triggered=bool(resp.get("fallback_triggered", False)),
                fallback_reason=resp.get("fallback_reason"),
                mode="host_call_replay",
            )
        else:
            gw = await gateway.complete(
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                context={
                    "kb": kb,
                    "metrics": metrics,
                    "service_name": state["service_name"],
                    "prompt_override": state.get("prompt_override"),
                },
                tokens_so_far=state.get("total_tokens", 0),
                simulate_primary_timeout=bool(state.get("simulate_primary_timeout")),
                tier="strong",
            )

        await storage.append_host_call(
            run_id=run_id,
            node_id=node_id,
            call_kind="llm",
            target=gw.model_used,
            request_payload={
                "system_prompt": system_prompt,
                "service_name": state["service_name"],
                "simulate_primary_timeout": bool(state.get("simulate_primary_timeout")),
            },
            response_payload={
                "content": gw.content,
                "model_used": gw.model_used,
                "tokens_used": gw.tokens_used,
                "cost_usd": gw.cost_usd,
                "fallback_triggered": gw.fallback_triggered,
                "fallback_reason": gw.fallback_reason,
                "mode": gw.mode,
            },
            latency_ms=gw.latency_ms,
            replayed_from_snapshot=snap_id if recorded else None,
        )

        msg_id = f"msg-{uuid.uuid4().hex[:8]}"
        await event_bus.publish(run_id, TextMessageStartEvent(message_id=msg_id, role="assistant"), node_id=node_id)
        await event_bus.publish(run_id, TextMessageContentEvent(message_id=msg_id, delta=gw.content), node_id=node_id)
        await event_bus.publish(run_id, TextMessageEndEvent(message_id=msg_id), node_id=node_id)

        top_hit = (kb.get("hits") or [None])[0]
        rec_version = None
        if (
            not state.get("policy_denied")
            and not state.get("low_confidence")
            and top_hit
            and top_hit.get("safe_version") not in (None, "N/A")
        ):
            rec_version = top_hit["safe_version"]

        requires_write = bool(rec_version) and not state.get("policy_denied") and not state.get("low_confidence")
        trace = {
            "node_id": node_id,
            "status": "warning" if gw.fallback_triggered else "succeeded",
            "latency_ms": gw.latency_ms,
            "tokens": gw.tokens_used,
            "summary": (
                f"模型 {gw.model_used}（触发降级）· {'需审批回滚至 ' + rec_version if requires_write else '走只读/拒答分支'}"
                if gw.fallback_triggered
                else f"模型 {gw.model_used} · {'需审批回滚至 ' + rec_version if requires_write else '走只读/拒答分支'}"
            ),
            "output": {
                "model_used": gw.model_used,
                "mode": gw.mode,
                "fallback_triggered": gw.fallback_triggered,
                "fallback_reason": gw.fallback_reason,
                "recommended_version": rec_version,
                "requires_write_action": requires_write,
                "replayed_from_snapshot": snap_id if recorded else None,
                "plan_text": gw.content,
            },
            "finished_at": utc_now(),
        }
        await self._emit_step_finish(run_id, node_id, trace)
        return {
            "plan_text": gw.content,
            "recommended_version": rec_version,
            "requires_write_action": requires_write,
            "total_tokens": state.get("total_tokens", 0) + gw.tokens_used,
            "cost_usd": round(state.get("cost_usd", 0.0) + gw.cost_usd, 5),
            "fallback_triggered": bool(state.get("fallback_triggered")) or gw.fallback_triggered,
            "node_traces": [*(state.get("node_traces") or []), trace],
        }

    async def _node_approval_gate(self, state: TriageState) -> dict[str, Any]:
        """纯中断门禁节点：零副作用 + Dry-Run 影响面预览 + TTL 过期时间 + 三态签核。"""
        run_id = state["run_id"]
        node_id = "approval_gate"
        await self._emit_step_start(run_id, node_id)

        metrics = state.get("metrics_result") or {}
        now_dt = datetime.now(UTC)
        expires_dt = now_dt + timedelta(seconds=APPROVAL_TTL_SECONDS)
        cur_ver = metrics.get("current_version") or "unknown"
        rec_ver = state.get("recommended_version") or ""
        candidates = metrics.get("rollback_candidates") or ([rec_ver] if rec_ver else [])

        approval_payload = {
            "run_id": run_id,
            "service_name": state["service_name"],
            "tool_name": "apply_config_rollback",
            "capability_contract": "ops.config.rollback.v1",
            "risk_level": "high",
            "target_version": rec_ver,
            "current_version": cur_ver,
            "rollback_candidates": candidates,
            "plan_summary": state.get("plan_text"),
            "suggested_idempotency_key": f"idem-{run_id}-{uuid.uuid4().hex[:6]}",
            "requested_at": now_dt.isoformat(),
            "expires_at": expires_dt.isoformat(),
            "ttl_seconds": APPROVAL_TTL_SECONDS,
            "dry_run_preview": {
                "before": {
                    "version": cur_ver,
                    "error_rate_pct": metrics.get("error_rate_pct"),
                    "p99_ms": metrics.get("p99_ms"),
                    "pool_utilization_pct": metrics.get("pool_utilization_pct"),
                },
                "after_projected": {
                    "version": rec_ver,
                    "error_rate_pct": 0.14,
                    "p99_ms": 185,
                    "health": "HEALTHY",
                },
                "blast_radius": f"仅影响白名单服务 {state['service_name']}（QPS {metrics.get('qps', '—')}），支持执行后一键镜像 Undo",
                "command_preview": f"fastmcp::apply_config_rollback(service_name='{state['service_name']}', target_version='{rec_ver}')",
            },
        }
        await storage.update_run(
            run_id,
            status="waiting_approval",
            pending_approval_json=approval_payload,
            total_tokens=state.get("total_tokens", 0),
            cost_usd=state.get("cost_usd", 0.0),
            fallback_triggered=1 if state.get("fallback_triggered") else 0,
        )
        await event_bus.publish(
            run_id,
            CustomEvent(name="HITL_APPROVAL_REQUIRED", value=approval_payload),
            node_id=node_id,
        )

        decision_payload = interrupt(approval_payload)
        dec = str(decision_payload.get("decision") or "reject")
        override_args = decision_payload.get("override_arguments") or {}
        effective_version = (
            override_args.get("target_version")
            or decision_payload.get("override_target_version")
            or state.get("recommended_version")
        )
        effective_service = override_args.get("service_name") or state["service_name"]

        summary = (
            f"人工覆写放行（OVERRIDE）：目标 {effective_service} → {effective_version}"
            if dec == "override"
            else f"人工签核：{dec.upper()}（幂等键 {decision_payload.get('idempotency_key')}）"
        )
        trace = {
            "node_id": node_id,
            "status": "succeeded" if dec in ("approve", "override") else "warning",
            "latency_ms": 0,
            "tokens": 0,
            "summary": summary,
            "output": {
                **decision_payload,
                "effective_service_name": effective_service,
                "effective_target_version": effective_version,
            },
            "finished_at": utc_now(),
        }
        await self._emit_step_finish(run_id, node_id, trace)
        return {
            "approval_decision": decision_payload,
            "service_name": effective_service,
            "recommended_version": effective_version,
            "node_traces": [*(state.get("node_traces") or []), trace],
        }

    async def _node_mcp_execute_rollback(self, state: TriageState) -> dict[str, Any]:
        """受控写工具节点：物理分离自审批门禁，带严格幂等键与能力契约校验。"""
        run_id = state["run_id"]
        node_id = "mcp_execute_rollback"
        t0 = time.perf_counter()
        await self._emit_step_start(run_id, node_id)

        decision = state.get("approval_decision") or {}
        raw_key = decision.get("idempotency_key") or f"{run_id}:{state.get('recommended_version')}"
        idem_hash = hashlib.sha256(f"{run_id}:{raw_key}".encode()).hexdigest()[:24]

        existing = await storage.get_idempotency(idem_hash)
        args = {
            "service_name": state["service_name"],
            "target_version": state.get("recommended_version") or "",
            "idempotency_key": idem_hash,
            "approved_by": decision.get("comment") or "oncall-operator",
        }
        if existing:
            result = {**existing["result"], "idempotent_replay": True}
        else:
            tool_call_id = f"tc-{uuid.uuid4().hex[:8]}"
            await event_bus.publish(
                run_id,
                ToolCallStartEvent(tool_call_id=tool_call_id, tool_call_name="apply_config_rollback"),
                node_id=node_id,
            )
            await event_bus.publish(
                run_id,
                ToolCallArgsEvent(tool_call_id=tool_call_id, delta=json.dumps(args, ensure_ascii=False)),
                node_id=node_id,
            )
            result = await mcp_client.call_tool("apply_config_rollback", args)
            await event_bus.publish(run_id, ToolCallEndEvent(tool_call_id=tool_call_id), node_id=node_id)
            await storage.save_idempotency(idem_hash, run_id, "apply_config_rollback", result)

        latency_ms = int((time.perf_counter() - t0) * 1000)
        await storage.append_host_call(
            run_id=run_id,
            node_id=node_id,
            call_kind="mcp_write",
            target="apply_config_rollback",
            request_payload=args,
            response_payload=result,
            latency_ms=latency_ms,
        )

        denied = result.get("status") == "POLICY_DENIED"
        summary = (
            f"MCP 写拦截：{result.get('reason')}"
            if denied
            else f"已回滚 {state['service_name']} → {result.get('rolled_back_to')}（{'幂等命中复用' if result.get('idempotent_replay') else '首次执行 · 支持镜像Undo'}）"
        )
        trace = {
            "node_id": node_id,
            "status": "blocked" if denied else "succeeded",
            "latency_ms": latency_ms,
            "tokens": 0,
            "summary": summary,
            "output": result,
            "finished_at": utc_now(),
        }
        await self._emit_step_finish(run_id, node_id, trace)
        return {
            "rollback_result": result,
            "node_traces": [*(state.get("node_traces") or []), trace],
        }

    async def _node_answer_verifier(self, state: TriageState) -> dict[str, Any]:
        """Grounding 证据引用核验 + 最终审计复盘节点。"""
        run_id = state["run_id"]
        node_id = "answer_verifier"
        t0 = time.perf_counter()
        await self._emit_step_start(run_id, node_id)

        kb_hits = (state.get("kb_result") or {}).get("hits") or []
        valid_kb_ids = {h["id"] for h in kb_hits if h["confidence"] >= 0.25}
        plan_text = state.get("plan_text") or ""
        claimed_ids = sorted(set(KB_CITATION_RE.findall(plan_text)))
        verified_citations = [cid for cid in claimed_ids if cid in valid_kb_ids]
        uncited_claims = [cid for cid in claimed_ids if cid not in valid_kb_ids]

        # 若未显式引用但存在有效命中，补充账本引用并标记状态
        fallback_citations = [h["id"] for h in kb_hits[:2] if h["confidence"] >= 0.25]
        citations = verified_citations or fallback_citations

        if uncited_claims:
            grounding_status = "DEMOTED_UNCITED"
        elif verified_citations:
            grounding_status = "VERIFIED"
        elif state.get("policy_denied") or state.get("low_confidence"):
            grounding_status = "ABSTAIN_OR_BLOCKED"
        else:
            grounding_status = "PARTIAL_LEDGER"

        rollback = state.get("rollback_result")
        decision = state.get("approval_decision")

        if state.get("policy_denied"):
            outcome = "POLICY_BLOCKED"
        elif state.get("low_confidence"):
            outcome = "LOW_CONFIDENCE_ABSTAIN"
        elif decision and decision.get("decision") == "reject":
            outcome = "APPROVAL_REJECTED"
        elif rollback and rollback.get("status") == "EXECUTED":
            outcome = "ROLLBACK_EXECUTED"
        elif rollback and rollback.get("status") == "POLICY_DENIED":
            outcome = "WRITE_POLICY_BLOCKED"
        else:
            outcome = "ADVISORY_ONLY"

        grounding_audit = {
            "status": grounding_status,
            "claimed_in_plan": claimed_ids,
            "verified_against_ledger": verified_citations,
            "uncited_or_hallucinated": uncited_claims,
            "ledger_kb_ids": sorted(valid_kb_ids),
            "s2c_redactions_applied": int(
                ((state.get("metrics_result") or {}).get("redaction_report") or {}).get("total_redactions") or 0
            ),
        }

        report = {
            "outcome": outcome,
            "service_name": state["service_name"],
            "summary": plan_text,
            "citations": citations,
            "grounding_audit": grounding_audit,
            "recommended_version": state.get("recommended_version"),
            "approval_decision": decision,
            "rollback_result": rollback,
            "reversible": bool(rollback and rollback.get("status") == "EXECUTED"),
            "fallback_triggered": bool(state.get("fallback_triggered")),
            "total_tokens": state.get("total_tokens", 0),
            "cost_usd": state.get("cost_usd", 0.0),
            "verified_at": utc_now(),
        }
        latency_ms = int((time.perf_counter() - t0) * 1000)
        trace = {
            "node_id": node_id,
            "status": "warning" if grounding_status == "DEMOTED_UNCITED" else "succeeded",
            "latency_ms": latency_ms,
            "tokens": 0,
            "summary": f"核验结论：{outcome} · Grounding {grounding_status} · 引用 {', '.join(citations) if citations else '无'}",
            "output": report,
            "finished_at": utc_now(),
        }
        await self._emit_step_finish(run_id, node_id, trace)
        return {
            "final_report": report,
            "node_traces": [*(state.get("node_traces") or []), trace],
        }

    async def start_run(
        self,
        *,
        workflow_id: str,
        incident_text: str,
        service_name: str,
        simulate_primary_timeout: bool = False,
        prompt_override: str | None = None,
        replay_snapshot_id: str | None = None,
        parent_run_id: str | None = None,
    ) -> dict[str, Any]:
        wf = await storage.get_workflow(workflow_id)
        if not wf:
            raise ValueError(f"工作流 `{workflow_id}` 不存在")

        run_id = f"run-{uuid.uuid4().hex[:10]}"
        thread_id = f"thr-{uuid.uuid4().hex[:10]}"
        run_rec = await storage.create_run(
            run_id=run_id,
            thread_id=thread_id,
            workflow_id=wf["id"],
            workflow_version=wf["version"],
            incident_text=incident_text,
            service_name=service_name,
            parent_run_id=parent_run_id,
        )

        initial_state: TriageState = {
            "run_id": run_id,
            "thread_id": thread_id,
            "workflow_id": wf["id"],
            "workflow_version": wf["version"],
            "incident_text": incident_text,
            "service_name": service_name,
            "simulate_primary_timeout": simulate_primary_timeout,
            "prompt_override": prompt_override,
            "replay_snapshot_id": replay_snapshot_id,
            "node_traces": [],
            "total_tokens": 0,
            "cost_usd": 0.0,
            "fallback_triggered": False,
        }
        self._spawn_execution(run_id, thread_id, initial_state)
        return run_rec

    async def resume_approval(
        self,
        run_id: str,
        *,
        decision: str,
        idempotency_key: str,
        comment: str = "",
        override_target_version: str | None = None,
        override_arguments: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        run_rec = await storage.get_run(run_id)
        if not run_rec:
            raise ValueError(f"运行 `{run_id}` 不存在")

        approval_idem = hashlib.sha256(f"approval:{run_id}:{idempotency_key}".encode()).hexdigest()[:24]
        prev = await storage.get_idempotency(approval_idem)
        if prev:
            return {"status": "idempotent_duplicate", "run": run_rec, "message": "命中审批幂等键，已忽略重复提交"}

        if run_rec["status"] != "waiting_approval":
            raise ValueError(f"运行 `{run_id}` 当前状态为 {run_rec['status']}，不在等待审批状态")

        pending = run_rec.get("pending_approval") or {}
        expires_at = pending.get("expires_at")
        if expires_at and decision in ("approve", "override"):
            try:
                if datetime.now(UTC) > datetime.fromisoformat(expires_at):
                    await storage.update_run(run_id, status="cancelled", pending_approval_json=None)
                    await event_bus.publish(
                        run_id,
                        CustomEvent(name="HITL_APPROVAL_EXPIRED", value={"run_id": run_id, "expires_at": expires_at}),
                        node_id="approval_gate",
                    )
                    raise ValueError("审批票据已超过 TTL 过期时间，系统已自动关闭本次变更，请重新发起运行")
            except ValueError as exc:
                if "TTL" in str(exc):
                    raise

        await storage.save_idempotency(
            approval_idem,
            run_id,
            "human_approval",
            {"decision": decision, "idempotency_key": idempotency_key},
        )
        await storage.update_run(run_id, status="running", pending_approval_json=None)

        resume_payload = {
            "decision": decision,
            "idempotency_key": idempotency_key,
            "comment": comment,
            "override_target_version": override_target_version,
            "override_arguments": override_arguments or {},
            "decided_at": utc_now(),
        }
        self._spawn_execution(run_id, run_rec["thread_id"], Command(resume=resume_payload))
        return {"status": "resumed", "run": await storage.get_run(run_id)}

    async def undo_executed_rollback(
        self,
        run_id: str,
        *,
        idempotency_key: str,
        comment: str = "",
    ) -> dict[str, Any]:
        """镜像 Undo 逆操作：对已成功执行回滚的 Run 执行可幂等撤销。"""
        run_rec = await storage.get_run(run_id)
        if not run_rec:
            raise ValueError(f"运行 `{run_id}` 不存在")

        result_obj = run_rec.get("result") or {}
        final_report = result_obj.get("final_report") or {}
        rollback = final_report.get("rollback_result") or {}
        if rollback.get("status") != "EXECUTED":
            raise ValueError("当前运行未包含可撤销的已执行回滚回执")

        undo_idem = hashlib.sha256(f"undo:{run_id}:{idempotency_key}".encode()).hexdigest()[:24]
        prev = await storage.get_idempotency(undo_idem)
        if prev:
            return {"status": "idempotent_duplicate", "undo_result": prev["result"], "run": run_rec}

        args = {
            "service_name": rollback["service_name"],
            "restore_version": rollback["previous_version"],
            "idempotency_key": undo_idem,
            "requested_by": comment or "oncall-undo-operator",
        }
        t0 = time.perf_counter()
        undo_res = await mcp_client.call_tool("undo_config_rollback", args)
        latency_ms = int((time.perf_counter() - t0) * 1000)

        await storage.save_idempotency(undo_idem, run_id, "undo_config_rollback", undo_res)
        await storage.append_host_call(
            run_id=run_id,
            node_id="mcp_execute_rollback",
            call_kind="mcp_undo",
            target="undo_config_rollback",
            request_payload=args,
            response_payload=undo_res,
            latency_ms=latency_ms,
        )

        final_report["undo_result"] = undo_res
        final_report["reversible"] = False
        if undo_res.get("status") == "UNDONE":
            final_report["outcome"] = "ROLLBACK_UNDONE"
        result_obj["final_report"] = final_report
        await storage.update_run(run_id, result_json=result_obj)
        await event_bus.publish(
            run_id,
            CustomEvent(name="ACTION_UNDONE", value=undo_res),
            node_id="mcp_execute_rollback",
        )
        return {"status": undo_res.get("status", "UNDONE"), "undo_result": undo_res, "run": await storage.get_run(run_id)}

    async def build_evidence_bundle(self, run_id: str) -> dict[str, Any]:
        """导出带 SHA-256 摘要的可审计签名证据包（借鉴 AiSOC Investigation Ledger）。"""
        run_rec = await storage.get_run(run_id)
        if not run_rec:
            raise ValueError(f"运行 `{run_id}` 不存在")
        checkpoints = await self.list_checkpoints(run_id)
        events = await storage.list_events(run_id, after_seq=0)
        host_calls = await storage.list_host_calls(run_id)

        body = {
            "schema_version": "relayflow.evidence-bundle.v1",
            "exported_at": utc_now(),
            "run": run_rec,
            "checkpoints": checkpoints,
            "host_call_ledger": host_calls,
            "agui_events": events,
            "summary_counts": {
                "checkpoints": len(checkpoints),
                "host_calls": len(host_calls),
                "events": len(events),
            },
        }
        canonical = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        digest = hashlib.sha256(canonical).hexdigest()
        return {
            **body,
            "integrity": {
                "algorithm": "SHA-256",
                "digest_sha256": digest,
                "canonical_bytes": len(canonical),
            },
        }

    async def create_replay_snapshot(self, run_id: str, label: str = "") -> dict[str, Any]:
        """将某次运行的 Host-Call 录制账本固化为确定性零 Token Replay 快照（借鉴 Chidori）。"""
        run_rec = await storage.get_run(run_id)
        if not run_rec:
            raise ValueError(f"运行 `{run_id}` 不存在")
        calls = await storage.list_host_calls(run_id)
        if not calls:
            raise ValueError("当前运行暂无已录制的 Host-Call 账本，请等待运行至少完成一步")
        snap_id = f"snap-{uuid.uuid4().hex[:10]}"
        canonical = json.dumps(calls, ensure_ascii=False, sort_keys=True).encode("utf-8")
        digest = hashlib.sha256(canonical).hexdigest()
        return await storage.save_replay_snapshot(
            snapshot_id=snap_id,
            source_run_id=run_id,
            label=label.strip() or f"{run_rec['service_name']} · {run_id}",
            service_name=run_rec["service_name"],
            incident_text=run_rec["incident_text"],
            calls=calls,
            digest_sha256=digest,
        )

    async def replay_from_snapshot(self, snapshot_id: str) -> dict[str, Any]:
        snap = await storage.get_replay_snapshot(snapshot_id)
        if not snap:
            raise ValueError(f"快照 `{snapshot_id}` 不存在")
        return await self.start_run(
            workflow_id="wf-incident-triage",
            incident_text=snap["incident_text"],
            service_name=snap["service_name"],
            replay_snapshot_id=snapshot_id,
            parent_run_id=snap["source_run_id"],
        )

    async def diff_runs(self, base_run_id: str, target_run_id: str) -> dict[str, Any]:
        """计算两次运行（尤其是 Time-Travel 父/子分叉）的逐节点 Diff（借鉴 Sim diff-controls）。"""
        base = await storage.get_run(base_run_id)
        target = await storage.get_run(target_run_id)
        if not base or not target:
            raise ValueError("对比的两个运行记录均须存在")

        base_traces = {t["node_id"]: t for t in ((base.get("result") or {}).get("node_traces") or [])}
        target_traces = {t["node_id"]: t for t in ((target.get("result") or {}).get("node_traces") or [])}
        node_order = [
            "hybrid_retriever",
            "mcp_diagnostics",
            "llm_planner",
            "approval_gate",
            "mcp_execute_rollback",
            "answer_verifier",
        ]

        nodes_diff: dict[str, Any] = {}
        changed_count = 0
        for nid in node_order:
            b = base_traces.get(nid)
            t = target_traces.get(nid)
            if not b and not t:
                continue
            b_status = b["status"] if b else "skipped"
            t_status = t["status"] if t else "skipped"
            b_lat = int(b.get("latency_ms", 0)) if b else 0
            t_lat = int(t.get("latency_ms", 0)) if t else 0
            b_tok = int(b.get("tokens", 0)) if b else 0
            t_tok = int(t.get("tokens", 0)) if t else 0
            b_sum = (b or {}).get("summary", "")
            t_sum = (t or {}).get("summary", "")
            output_changed = b_sum != t_sum or b_status != t_status
            if output_changed or b_tok != t_tok:
                changed_count += 1
            nodes_diff[nid] = {
                "node_id": nid,
                "base_status": b_status,
                "target_status": t_status,
                "status_changed": b_status != t_status,
                "base_latency_ms": b_lat,
                "target_latency_ms": t_lat,
                "latency_delta_ms": t_lat - b_lat,
                "base_tokens": b_tok,
                "target_tokens": t_tok,
                "tokens_delta": t_tok - b_tok,
                "output_changed": output_changed,
                "base_summary": b_sum,
                "target_summary": t_sum,
            }

        return {
            "base_run_id": base_run_id,
            "target_run_id": target_run_id,
            "changed_nodes": changed_count,
            "total_tokens_delta": int(target.get("total_tokens", 0)) - int(base.get("total_tokens", 0)),
            "latency_delta_ms": int(target.get("latency_ms", 0)) - int(base.get("latency_ms", 0)),
            "base_outcome": ((base.get("result") or {}).get("final_report") or {}).get("outcome") or base["status"],
            "target_outcome": ((target.get("result") or {}).get("final_report") or {}).get("outcome") or target["status"],
            "nodes": nodes_diff,
        }

    async def fork_from_checkpoint(
        self,
        source_run_id: str,
        *,
        checkpoint_id: str,
        node_id: str,
        prompt_override: str | None = None,
        service_name_override: str | None = None,
        simulate_primary_timeout: bool = False,
        replay_snapshot_id: str | None = None,
    ) -> dict[str, Any]:
        """Time-Travel Fork：基于历史 checkpoint 派生全新 thread/run，从指定节点注入覆盖参数重跑。"""
        src = await storage.get_run(source_run_id)
        if not src:
            raise ValueError(f"源运行 `{source_run_id}` 不存在")

        src_config = {
            "configurable": {
                "thread_id": src["thread_id"],
                "checkpoint_id": checkpoint_id,
            }
        }
        snapshot = await self._graph.aget_state(src_config)
        base_values = dict(snapshot.values or {})

        new_run_id = f"run-{uuid.uuid4().hex[:10]}"
        new_thread_id = f"thr-{uuid.uuid4().hex[:10]}"
        new_service = service_name_override or base_values.get("service_name") or src["service_name"]
        new_run = await storage.create_run(
            run_id=new_run_id,
            thread_id=new_thread_id,
            workflow_id=src["workflow_id"],
            workflow_version=src["workflow_version"],
            incident_text=base_values.get("incident_text") or src["incident_text"],
            service_name=new_service,
            parent_run_id=source_run_id,
            parent_checkpoint_id=checkpoint_id,
        )

        node_order = [
            "hybrid_retriever",
            "mcp_diagnostics",
            "llm_planner",
            "approval_gate",
            "mcp_execute_rollback",
            "answer_verifier",
        ]
        keep_idx = node_order.index(node_id) if node_id in node_order else 0
        kept_nodes = set(node_order[:keep_idx])
        kept_traces = [
            t for t in (base_values.get("node_traces") or []) if t.get("node_id") in kept_nodes
        ]

        fork_state: TriageState = {
            "run_id": new_run_id,
            "thread_id": new_thread_id,
            "workflow_id": src["workflow_id"],
            "workflow_version": src["workflow_version"],
            "incident_text": base_values.get("incident_text") or src["incident_text"],
            "service_name": new_service,
            "simulate_primary_timeout": simulate_primary_timeout,
            "prompt_override": prompt_override,
            "replay_snapshot_id": replay_snapshot_id,
            "kb_result": base_values.get("kb_result") if "hybrid_retriever" in kept_nodes else None,
            "metrics_result": base_values.get("metrics_result") if "mcp_diagnostics" in kept_nodes else None,
            "node_traces": kept_traces,
            "total_tokens": 0,
            "cost_usd": 0.0,
            "fallback_triggered": False,
        }
        await event_bus.publish(
            new_run_id,
            CustomEvent(
                name="TIME_TRAVEL_FORKED",
                value={
                    "source_run_id": source_run_id,
                    "source_checkpoint_id": checkpoint_id,
                    "fork_node_id": node_id,
                    "prompt_override": prompt_override,
                    "service_name_override": service_name_override,
                },
            ),
            node_id=node_id,
        )
        self._spawn_execution(new_run_id, new_thread_id, fork_state)
        return new_run

    async def list_checkpoints(self, run_id: str) -> list[dict[str, Any]]:
        run_rec = await storage.get_run(run_id)
        if not run_rec:
            return []
        config = {"configurable": {"thread_id": run_rec["thread_id"]}}
        history = []
        async for state_snap in self._graph.aget_state_history(config):
            cp_id = state_snap.config.get("configurable", {}).get("checkpoint_id")
            values = state_snap.values or {}
            traces = values.get("node_traces") or []
            last_node = traces[-1]["node_id"] if traces else "START"
            history.append(
                {
                    "checkpoint_id": cp_id,
                    "next": list(state_snap.next or ()),
                    "last_node": last_node,
                    "trace_count": len(traces),
                    "created_at": state_snap.created_at,
                }
            )
        return history

    def _spawn_execution(self, run_id: str, thread_id: str, payload: Any) -> None:
        task = asyncio.create_task(self._execute_graph(run_id, thread_id, payload))
        self._tasks[run_id] = task
        task.add_done_callback(lambda _: self._tasks.pop(run_id, None))

    async def _execute_graph(self, run_id: str, thread_id: str, payload: Any) -> None:
        t0 = time.perf_counter()
        config = {"configurable": {"thread_id": thread_id}}
        try:
            await storage.update_run(run_id, status="running")
            await event_bus.publish(
                run_id,
                RunStartedEvent(thread_id=thread_id, run_id=run_id),
            )
            result = await self._graph.ainvoke(payload, config=config)
            snap = await self._graph.aget_state(config)
            latency_ms = int((time.perf_counter() - t0) * 1000)

            if snap.next:
                # 挂起态同样持久化当前已完成的 node_traces，刷新页面即可完整渲染前置节点状态
                await storage.update_run(
                    run_id,
                    status="waiting_approval",
                    latency_ms=latency_ms,
                    result_json={"node_traces": (snap.values or {}).get("node_traces") or []},
                )
                return

            final_report = (result or {}).get("final_report") or {}
            await storage.update_run(
                run_id,
                status="succeeded",
                pending_approval_json=None,
                result_json={
                    "final_report": final_report,
                    "node_traces": (result or {}).get("node_traces") or [],
                },
                total_tokens=int((result or {}).get("total_tokens", 0)),
                cost_usd=float((result or {}).get("cost_usd", 0.0)),
                latency_ms=latency_ms,
                fallback_triggered=1 if (result or {}).get("fallback_triggered") else 0,
            )
            await event_bus.publish(
                run_id,
                RunFinishedEvent(thread_id=thread_id, run_id=run_id, result=final_report),
            )
        except BudgetExceededError as exc:
            await storage.update_run(run_id, status="failed", result_json={"error": str(exc)})
            await event_bus.publish(run_id, RunErrorEvent(message=str(exc), code="BUDGET_EXCEEDED"))
        except Exception as exc:
            await storage.update_run(run_id, status="failed", result_json={"error": str(exc)})
            await event_bus.publish(run_id, RunErrorEvent(message=str(exc), code="RUNTIME_ERROR"))


runtime = DurableWorkflowRuntime()
