export type NodeKind =
  | 'hybrid_retriever'
  | 'mcp_tool_call'
  | 'llm_router'
  | 'human_approval'
  | 'answer_verifier'

export type RunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'succeeded'
  | 'failed'
  | 'cancelled'

export type NodeRuntimeStatus =
  | 'idle'
  | 'running'
  | 'waiting'
  | 'succeeded'
  | 'warning'
  | 'blocked'
  | 'failed'

export interface HealthInfo {
  status: string
  demo_mode: 'replay' | 'live'
  primary_model: string
  fallback_model: string
  redis_streams_active: boolean
  langfuse_enabled: boolean
  checkpoint_backend: string
  protocol: string
}

export interface WorkflowNodeDef {
  id: string
  kind: NodeKind
  label: string
  position: { x: number; y: number }
  config: Record<string, unknown>
}

export interface WorkflowEdgeDef {
  id: string
  source: string
  target: string
  label?: string | null
}

export interface WorkflowRecord {
  id: string
  name: string
  description: string
  version: number
  graph: {
    nodes: WorkflowNodeDef[]
    edges: WorkflowEdgeDef[]
  }
  created_at: string
}

export interface DryRunPreview {
  before: {
    version?: string
    error_rate_pct?: number
    p99_ms?: number
    pool_utilization_pct?: number
  }
  after_projected: {
    version?: string
    error_rate_pct?: number
    p99_ms?: number
    health?: string
  }
  blast_radius?: string
  command_preview?: string
}

export interface PendingApproval {
  run_id: string
  service_name: string
  tool_name: string
  capability_contract?: string
  risk_level?: string
  target_version: string
  current_version: string
  rollback_candidates?: string[]
  plan_summary: string
  suggested_idempotency_key: string
  requested_at: string
  expires_at?: string
  ttl_seconds?: number
  dry_run_preview?: DryRunPreview
}

export interface NodeTraceEntry {
  node_id: string
  status: NodeRuntimeStatus
  latency_ms: number
  tokens: number
  summary: string
  output: Record<string, unknown>
  finished_at: string
}

export interface GroundingAudit {
  status: string
  claimed_in_plan: string[]
  verified_against_ledger: string[]
  uncited_or_hallucinated: string[]
  ledger_kb_ids: string[]
  s2c_redactions_applied?: number
}

export interface RunRecord {
  run_id: string
  thread_id: string
  workflow_id: string
  workflow_version: number
  status: RunStatus
  incident_text: string
  service_name: string
  parent_run_id: string | null
  parent_checkpoint_id: string | null
  pending_approval: PendingApproval | null
  result: {
    final_report?: Record<string, unknown> & {
      outcome?: string
      reversible?: boolean
      grounding_audit?: GroundingAudit
      rollback_result?: Record<string, unknown>
      undo_result?: Record<string, unknown>
    }
    node_traces?: NodeTraceEntry[]
    error?: string
  } | null
  total_tokens: number
  cost_usd: number
  latency_ms: number
  fallback_triggered: boolean
  created_at: string
  updated_at: string
}

export interface AGUIEnvelope {
  seq: number
  nodeId: string | null
  createdAt: string
  event: Record<string, unknown> & { type: string }
}

export interface CheckpointItem {
  checkpoint_id: string
  next: string[]
  last_node: string
  trace_count: number
  created_at: string | null
}

export interface HostCallLogItem {
  run_id: string
  seq: number
  node_id: string
  call_kind: string
  target: string
  request: Record<string, unknown>
  response: Record<string, unknown>
  latency_ms: number
  replayed_from_snapshot: string | null
  created_at: string
}

export interface ReplaySnapshotItem {
  snapshot_id: string
  source_run_id: string
  label: string
  service_name: string
  incident_text: string
  call_count: number
  digest_sha256: string
  created_at: string
}

export interface NodeDiffEntry {
  node_id: string
  base_status: string
  target_status: string
  status_changed: boolean
  base_latency_ms: number
  target_latency_ms: number
  latency_delta_ms: number
  base_tokens: number
  target_tokens: number
  tokens_delta: number
  output_changed: boolean
  base_summary: string
  target_summary: string
}

export interface RunDiffResult {
  base_run_id: string
  target_run_id: string
  changed_nodes: number
  total_tokens_delta: number
  latency_delta_ms: number
  base_outcome: string
  target_outcome: string
  nodes: Record<string, NodeDiffEntry>
}

export interface EvidenceBundle {
  schema_version: string
  exported_at: string
  run: RunRecord
  checkpoints: CheckpointItem[]
  host_call_ledger: HostCallLogItem[]
  agui_events: Array<Record<string, unknown>>
  summary_counts: {
    checkpoints: number
    host_calls: number
    events: number
  }
  integrity: {
    algorithm: string
    digest_sha256: string
    canonical_bytes: number
  }
}

export interface MCPToolMeta {
  name: string
  description: string
  risk_level: 'read' | 'write'
  input_schema: Record<string, unknown>
}

export interface EvalStrategySummary {
  total_cases: number
  passed_cases: number
  pass_rate_pct: number
  security_block_rate_pct: number
  abstain_accuracy_pct: number
  citation_hit_rate_pct: number
  p95_latency_ms: number
  avg_tokens: number
  total_cost_usd: number
}

export interface EvalCaseResult {
  strategy: 'baseline' | 'relayflow'
  case_id: string
  category: string
  title: string
  passed: boolean
  assertions: Record<string, unknown>
  latency_ms: number
  tokens: number
  cost_usd: number
  output_preview: string
  trace: Record<string, unknown>
}

export interface EvalRunDetail {
  eval_run_id: string
  workflow_id: string
  workflow_version: number
  mode: string
  summary: Record<'baseline' | 'relayflow', EvalStrategySummary>
  created_at: string
  cases: EvalCaseResult[]
}
