import type {
  AGUIEnvelope,
  CheckpointItem,
  EvalRunDetail,
  HealthInfo,
  MCPToolMeta,
  RunRecord,
  WorkflowRecord,
} from './types'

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

export const api = {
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
      decision: 'approve' | 'reject'
      idempotency_key: string
      comment: string
      override_target_version?: string
    },
  ) =>
    req<{ status: string; run: RunRecord; message?: string }>(`/api/runs/${runId}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listCheckpoints: (runId: string) => req<CheckpointItem[]>(`/api/runs/${runId}/checkpoints`),
  forkRun: (
    runId: string,
    payload: {
      checkpoint_id: string
      node_id: string
      prompt_override?: string
      service_name_override?: string
      simulate_primary_timeout?: boolean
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

export function subscribeRunEvents(
  runId: string,
  lastEventId: number,
  onEvent: (env: AGUIEnvelope) => void,
  onError?: () => void,
): () => void {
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
