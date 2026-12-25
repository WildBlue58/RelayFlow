import { staticDemoApi, subscribeStaticRunEvents } from './staticDemo'
import type {
  AGUIEnvelope,
  CheckpointItem,
  EvalRunDetail,
  EvidenceBundle,
  HealthInfo,
  HostCallLogItem,
  MCPToolMeta,
  ReplaySnapshotItem,
  RunDiffResult,
  RunRecord,
  WorkflowRecord,
} from './types'

export const IS_STATIC_DEMO = import.meta.env.VITE_STATIC_DEMO === 'true'

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(body || `HTTP ${res.status}`)
  }
  return res.json() as Promise<T>
}

const remoteApi = {
  health: () => req<HealthInfo>('/api/health'),
  listWorkflows: () => req<WorkflowRecord[]>('/api/workflows'),
  saveWorkflow: (payload: {
    id?: string
    name: string
    description: string
    graph: WorkflowRecord['graph']
  }) =>
    req<WorkflowRecord>('/api/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listRuns: () => req<RunRecord[]>('/api/runs?limit=25'),
  getRun: (runId: string) => req<RunRecord>(`/api/runs/${runId}`),
  createRun: (payload: {
    workflow_id: string
    incident_text: string
    service_name: string
    simulate_primary_timeout: boolean
    prompt_override?: string
  }) =>
    req<RunRecord>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  approveRun: (
    runId: string,
    payload: {
      decision: 'approve' | 'override' | 'reject'
      idempotency_key: string
      comment: string
      override_target_version?: string
      override_arguments?: Record<string, unknown>
    },
  ) =>
    req<{ status: string; run: RunRecord; message?: string }>(`/api/runs/${runId}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  undoRun: (runId: string, payload: { idempotency_key: string; comment?: string }) =>
    req<{ status: string; undo_result: Record<string, unknown>; run: RunRecord }>(
      `/api/runs/${runId}/undo`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  getEvidenceBundle: (runId: string) => req<EvidenceBundle>(`/api/runs/${runId}/evidence-bundle`),
  listHostCalls: (runId: string) => req<HostCallLogItem[]>(`/api/runs/${runId}/host-calls`),
  createSnapshot: (runId: string, label = '') =>
    req<ReplaySnapshotItem>(`/api/runs/${runId}/snapshot`, {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  listSnapshots: () => req<ReplaySnapshotItem[]>('/api/snapshots'),
  replaySnapshot: (snapshotId: string) =>
    req<RunRecord>(`/api/snapshots/${snapshotId}/replay`, { method: 'POST' }),
  diffRuns: (runId: string, compareTo: string) =>
    req<RunDiffResult>(`/api/runs/${runId}/diff?compare_to=${encodeURIComponent(compareTo)}`),

  listCheckpoints: (runId: string) => req<CheckpointItem[]>(`/api/runs/${runId}/checkpoints`),
  forkRun: (
    runId: string,
    payload: {
      checkpoint_id: string
      node_id: string
      prompt_override?: string
      service_name_override?: string
      simulate_primary_timeout?: boolean
      replay_snapshot_id?: string
    },
  ) =>
    req<RunRecord>(`/api/runs/${runId}/fork`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listMcpTools: () => req<MCPToolMeta[]>('/api/mcp/tools'),
  callMcpTool: (tool_name: string, argumentsObj: Record<string, unknown>) =>
    req<Record<string, unknown>>('/api/mcp/call', {
      method: 'POST',
      body: JSON.stringify({ tool_name, arguments: argumentsObj }),
    }),

  listEvals: () => req<Array<Omit<EvalRunDetail, 'cases'>>>('/api/evals'),
  getEval: (evalRunId: string) => req<EvalRunDetail>(`/api/evals/${evalRunId}`),
  runEval: (workflow_id: string) =>
    req<EvalRunDetail>('/api/evals/run', {
      method: 'POST',
      body: JSON.stringify({ workflow_id, strategies: ['baseline', 'relayflow'] }),
    }),
}

export const api: typeof remoteApi = IS_STATIC_DEMO ? staticDemoApi : remoteApi

export function subscribeRunEvents(
  runId: string,
  lastEventId: number,
  onEvent: (env: AGUIEnvelope) => void,
  onError?: () => void,
): () => void {
  if (IS_STATIC_DEMO) {
    return subscribeStaticRunEvents(runId, lastEventId, onEvent)
  }
  const url = `/api/runs/${runId}/events?last_event_id=${lastEventId}`
  const es = new EventSource(url)
  es.addEventListener('agui', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data) as AGUIEnvelope
      onEvent(parsed)
    } catch {
      // ignore malformed frame
    }
  })
  es.onerror = () => {
    onError?.()
  }
  return () => es.close()
}
