from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

NodeKind = Literal[
    "hybrid_retriever",
    "mcp_tool_call",
    "llm_router",
    "human_approval",
    "answer_verifier",
]

RunStatus = Literal[
    "queued",
    "running",
    "waiting_approval",
    "succeeded",
    "failed",
    "cancelled",
]


class WorkflowNode(BaseModel):
    id: str
    kind: NodeKind
    label: str
    position: dict[str, float] = Field(default_factory=lambda: {"x": 0, "y": 0})
    config: dict[str, Any] = Field(default_factory=dict)


class WorkflowEdge(BaseModel):
    id: str
    source: str
    target: str
    label: str | None = None


class WorkflowGraph(BaseModel):
    nodes: list[WorkflowNode]
    edges: list[WorkflowEdge]


class WorkflowCreateRequest(BaseModel):
    id: str | None = None
    name: str
    description: str = ""
    graph: WorkflowGraph


class WorkflowRecord(BaseModel):
    id: str
    name: str
    description: str
    version: int
    graph: WorkflowGraph
    created_at: str


class RunCreateRequest(BaseModel):
    workflow_id: str = "wf-incident-triage"
    incident_text: str
    service_name: str = "payment-gateway"
    simulate_primary_timeout: bool = False
    prompt_override: str | None = None


class ApprovalRequest(BaseModel):
    decision: Literal["approve", "override", "reject"]
    idempotency_key: str
    comment: str = ""
    override_target_version: str | None = None
    override_arguments: dict[str, Any] | None = None


class UndoRunRequest(BaseModel):
    idempotency_key: str
    comment: str = ""


class ReplaySnapshotCreateRequest(BaseModel):
    label: str = ""


class ForkRunRequest(BaseModel):
    checkpoint_id: str
    node_id: str
    prompt_override: str | None = None
    service_name_override: str | None = None
    simulate_primary_timeout: bool = False
    replay_snapshot_id: str | None = None


class MCPToolCallRequest(BaseModel):
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)


class EvalTriggerRequest(BaseModel):
    workflow_id: str = "wf-incident-triage"
    strategies: list[Literal["baseline", "relayflow"]] = Field(
        default_factory=lambda: ["baseline", "relayflow"]
    )
