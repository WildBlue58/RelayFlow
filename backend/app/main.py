from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app.config import settings
from app.eval_runner import eval_runner
from app.event_bus import event_bus
from app.mcp_client import mcp_client
from app.runtime import runtime
from app.schemas import (
    ApprovalRequest,
    EvalTriggerRequest,
    ForkRunRequest,
    MCPToolCallRequest,
    ReplaySnapshotCreateRequest,
    RunCreateRequest,
    UndoRunRequest,
    WorkflowCreateRequest,
)
from app.storage import storage


@asynccontextmanager
async def lifespan(_: FastAPI):
    await storage.init()
    await event_bus.init()
    await runtime.init()
    yield
    await runtime.close()
    await mcp_client.close()


app = FastAPI(
    title="RelayFlow Runtime API",
    version="0.1.0",
    description="可恢复、可审批、可评测的 Python AI Agent 工作流编排后端（LangGraph + FastMCP + AG-UI）",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "demo_mode": "live" if settings.is_live_llm else "replay",
        "primary_model": settings.llm_primary_model,
        "fallback_model": settings.llm_fallback_model,
        "redis_streams_active": event_bus.redis_active,
        "langfuse_enabled": settings.langfuse_enabled,
        "checkpoint_backend": "postgres" if settings.database_url else "sqlite-wal",
        "protocol": "AG-UI 1.0 + FastMCP 4.x",
    }


@app.get("/api/workflows")
async def list_workflows() -> list[dict[str, Any]]:
    return await storage.list_workflows()


@app.get("/api/workflows/{workflow_id}")
async def get_workflow(workflow_id: str, version: int | None = None) -> dict[str, Any]:
    wf = await storage.get_workflow(workflow_id, version=version)
    if not wf:
        raise HTTPException(status_code=404, detail="工作流不存在")
    return wf


@app.post("/api/workflows")
async def save_workflow(req: WorkflowCreateRequest) -> dict[str, Any]:
    return await storage.save_workflow(
        workflow_id=req.id,
        name=req.name,
        description=req.description,
        graph=req.graph,
    )


@app.get("/api/runs")
async def list_runs(limit: int = Query(default=25, ge=1, le=100)) -> list[dict[str, Any]]:
    return await storage.list_runs(limit=limit)


@app.post("/api/runs")
async def create_run(req: RunCreateRequest) -> dict[str, Any]:
    try:
        return await runtime.start_run(
            workflow_id=req.workflow_id,
            incident_text=req.incident_text,
            service_name=req.service_name,
            simulate_primary_timeout=req.simulate_primary_timeout,
            prompt_override=req.prompt_override,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/runs/{run_id}")
async def get_run(run_id: str) -> dict[str, Any]:
    rec = await storage.get_run(run_id)
    if not rec:
        raise HTTPException(status_code=404, detail="运行记录不存在")
    return rec


@app.get("/api/runs/{run_id}/events")
async def stream_run_events(
    run_id: str,
    last_event_id_q: int = Query(default=0, alias="last_event_id"),
    last_event_id_hdr: str | None = Header(default=None, alias="Last-Event-ID"),
) -> StreamingResponse:
    rec = await storage.get_run(run_id)
    if not rec:
        raise HTTPException(status_code=404, detail="运行记录不存在")
    after_seq = last_event_id_q
    if last_event_id_hdr and last_event_id_hdr.isdigit():
        after_seq = max(after_seq, int(last_event_id_hdr))
    return StreamingResponse(
        event_bus.subscribe(run_id, last_event_id=after_seq),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/runs/{run_id}/checkpoints")
async def list_checkpoints(run_id: str) -> list[dict[str, Any]]:
    rec = await storage.get_run(run_id)
    if not rec:
        raise HTTPException(status_code=404, detail="运行记录不存在")
    return await runtime.list_checkpoints(run_id)


@app.post("/api/runs/{run_id}/approve")
async def approve_run(run_id: str, req: ApprovalRequest) -> dict[str, Any]:
    try:
        return await runtime.resume_approval(
            run_id,
            decision=req.decision,
            idempotency_key=req.idempotency_key,
            comment=req.comment,
            override_target_version=req.override_target_version,
            override_arguments=req.override_arguments,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/runs/{run_id}/undo")
async def undo_run(run_id: str, req: UndoRunRequest) -> dict[str, Any]:
    try:
        return await runtime.undo_executed_rollback(
            run_id,
            idempotency_key=req.idempotency_key,
            comment=req.comment,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/runs/{run_id}/evidence-bundle")
async def get_evidence_bundle(run_id: str) -> dict[str, Any]:
    try:
        return await runtime.build_evidence_bundle(run_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/runs/{run_id}/host-calls")
async def list_run_host_calls(run_id: str) -> list[dict[str, Any]]:
    rec = await storage.get_run(run_id)
    if not rec:
        raise HTTPException(status_code=404, detail="运行记录不存在")
    return await storage.list_host_calls(run_id)


@app.post("/api/runs/{run_id}/snapshot")
async def create_run_snapshot(run_id: str, req: ReplaySnapshotCreateRequest) -> dict[str, Any]:
    try:
        return await runtime.create_replay_snapshot(run_id, label=req.label)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/snapshots")
async def list_snapshots() -> list[dict[str, Any]]:
    return await storage.list_replay_snapshots()


@app.post("/api/snapshots/{snapshot_id}/replay")
async def replay_snapshot(snapshot_id: str) -> dict[str, Any]:
    try:
        return await runtime.replay_from_snapshot(snapshot_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/runs/{run_id}/diff")
async def diff_runs(run_id: str, compare_to: str = Query(...)) -> dict[str, Any]:
    try:
        return await runtime.diff_runs(base_run_id=compare_to, target_run_id=run_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/runs/{run_id}/fork")
async def fork_run(run_id: str, req: ForkRunRequest) -> dict[str, Any]:
    try:
        return await runtime.fork_from_checkpoint(
            run_id,
            checkpoint_id=req.checkpoint_id,
            node_id=req.node_id,
            prompt_override=req.prompt_override,
            service_name_override=req.service_name_override,
            simulate_primary_timeout=req.simulate_primary_timeout,
            replay_snapshot_id=req.replay_snapshot_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/mcp/tools")
async def list_mcp_tools() -> list[dict[str, Any]]:
    return await mcp_client.list_tools()


@app.post("/api/mcp/call")
async def call_mcp_tool(req: MCPToolCallRequest) -> dict[str, Any]:
    return await mcp_client.call_tool(req.tool_name, req.arguments)


@app.get("/api/evals")
async def list_evals() -> list[dict[str, Any]]:
    return await storage.list_eval_runs()


@app.post("/api/evals/run")
async def trigger_eval(req: EvalTriggerRequest) -> dict[str, Any]:
    return await eval_runner.run_suite(workflow_id=req.workflow_id, strategies=req.strategies)


@app.get("/api/evals/{eval_run_id}")
async def get_eval(eval_run_id: str) -> dict[str, Any]:
    rec = await storage.get_eval_run(eval_run_id)
    if not rec:
        raise HTTPException(status_code=404, detail="评测记录不存在")
    return rec
