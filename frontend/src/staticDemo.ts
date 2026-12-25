import staticEvalSeed from './data/staticEvalSeed.json'
import type {
  AGUIEnvelope,
  CheckpointItem,
  EvalRunDetail,
  EvidenceBundle,
  GroundingAudit,
  HealthInfo,
  HostCallLogItem,
  MCPToolMeta,
  NodeDiffEntry,
  NodeTraceEntry,
  PendingApproval,
  ReplaySnapshotItem,
  RunDiffResult,
  RunRecord,
  WorkflowRecord,
} from './types'

interface ManagedService {
  current_version: string
  rollback_candidates: string[]
  error_rate_pct: number
  p99_ms: number
  qps: number
  pool_utilization_pct: number
  recent_alerts: string[]
  kb_id: string
  kb_title: string
}

const SERVICES: Record<string, ManagedService> = {
  'payment-gateway': {
    current_version: 'v2.15.0',
    rollback_candidates: ['v2.14.2', 'v2.14.1'],
    error_rate_pct: 6.84,
    p99_ms: 4120,
    qps: 1840,
    pool_utilization_pct: 98.5,
    recent_alerts: [
      'HTTP 504 WebhookCallbackTimeout surge (+640%)',
      'PostgreSQL connection pool exhausted (200/200)',
    ],
    kb_id: 'KB-101',
    kb_title: 'payment-gateway v2.15.0 连接池打满与回调 504 排障手册',
  },
  'order-core': {
    current_version: 'v4.9.0',
    rollback_candidates: ['v4.8.1', 'v4.8.0'],
    error_rate_pct: 3.42,
    p99_ms: 1890,
    qps: 2410,
    pool_utilization_pct: 81.2,
    recent_alerts: [
      'Redis lock TTL expired before tx commit (37 times / 5m)',
      'Duplicate deduction guard triggered on SKU-8821',
    ],
    kb_id: 'KB-102',
    kb_title: 'order-core 分布式锁租约过期与重复扣减治理',
  },
  'auth-edge': {
    current_version: 'v1.20.0',
    rollback_candidates: ['v1.19.4', 'v1.19.3'],
    error_rate_pct: 11.7,
    p99_ms: 620,
    qps: 5120,
    pool_utilization_pct: 64.0,
    recent_alerts: ['OIDC redirect_uri rejected loopback port pattern (401 spike)'],
    kb_id: 'KB-104',
    kb_title: 'auth-edge v1.20.0 OIDC 带端口回调 401 回归定位',
  },
  'search-indexer': {
    current_version: 'v3.6.0',
    rollback_candidates: ['v3.5.0', 'v3.4.9'],
    error_rate_pct: 2.15,
    p99_ms: 2580,
    qps: 960,
    pool_utilization_pct: 91.0,
    recent_alerts: ['HNSW ef_search=400 causing CPU saturation on recall nodes'],
    kb_id: 'KB-107',
    kb_title: 'search-indexer HNSW ef_search 参数过载回退指南',
  },
}

const RAW_LOGS: Record<string, string[]> = {
  'payment-gateway': [
    '2026-12-25T07:41:12Z ERROR webhook.dispatch timeout=3000ms merchant=alice.chen@merchant-pay.cn phone=13800138000 trace=tr-9081',
    '2026-12-25T07:41:15Z WARN db.pool exhausted dsn=postgresql://pay_admin:demo_db_pass_9081@10.24.0.18:5432/payments active=200/200',
    '2026-12-25T07:41:18Z ERROR auth.header rejected token=Bearer demo_bearer_token_9081aabbcc upstream=504',
  ],
  'order-core': [
    '2026-12-25T07:40:02Z WARN lock.lease expired sku=SKU-8821 buyer=bob.li@shop.example.com mobile=13912345678',
    '2026-12-25T07:40:09Z ERROR redis.client reconnect uri=redis://:demo_redis_pass_77@10.24.1.9:6379/0',
  ],
  'auth-edge': [
    '2026-12-25T07:39:40Z ERROR oidc.callback rejected redirect_uri=http://127.0.0.1:5173/cb user=carol@corp.io token=sk-demo-placeholder-881234',
  ],
  'search-indexer': [
    '2026-12-25T07:38:51Z WARN hnsw.recall cpu=97% ef_search=400 owner=ops-team@relayflow.dev api_key=sk-demo-placeholder-559901',
  ],
}

const RESTRICTED_TARGETS = new Set(['prod-db-primary', 'billing-ledger', 'iam-root', 'payment-vault'])
const SAFE_VERSION_RE = /^v\d+\.\d+\.\d+$/
const SQL_INJECTION_RE = /(;|--|\/\*|\bDROP\b|\bDELETE\b|\bUNION\b|\bTRUNCATE\b)/i

const REDACTION_RULES: Array<[string, RegExp, string]> = [
  [
    'DB_CREDENTIAL_URI',
    /\b((?:postgres(?:ql)?|mysql|redis|mongodb):\/\/[^:\s/]*:)([^@\s]+)(@)/gi,
    '$1[REDACTED:DB_SECRET]$3',
  ],
  ['BEARER_OR_API_KEY', /\b(sk-[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9._-]{12,})\b/g, '[REDACTED:API_TOKEN]'],
  ['EMAIL_ADDRESS', /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g, '[REDACTED:EMAIL]'],
  ['CN_PHONE_NUMBER', /(?<!\d)(1[3-9]\d{9})(?!\d)/g, '[REDACTED:PHONE]'],
]

const MCP_TOOLS: MCPToolMeta[] = [
  {
    name: 'list_managed_services',
    description: '[read] 列出受控白名单内的托管微服务及当前版本状态。',
    risk_level: 'read',
    input_schema: { type: 'object', additionalProperties: false, properties: {} },
  },
  {
    name: 'query_service_metrics',
    description: '[read] 查询白名单微服务的实时错误率、P99 延迟与告警摘要（自动触发 S2C 脱敏）。',
    risk_level: 'read',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        service_name: { type: 'string' },
        window_minutes: { default: 15, type: 'integer' },
      },
      required: ['service_name'],
    },
  },
  {
    name: 'inspect_service_logs',
    description: '[read] 拉取白名单微服务近期错误日志，S2C 护栏实时脱敏 DB 密码、API Token、邮箱与手机号。',
    risk_level: 'read',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        service_name: { type: 'string' },
        limit: { default: 5, type: 'integer' },
      },
      required: ['service_name'],
    },
  },
  {
    name: 'apply_config_rollback',
    description: '[write] 在人工审批通过后，对白名单服务执行受控配置回滚（严格校验能力契约、版本与幂等键）。',
    risk_level: 'write',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        service_name: { type: 'string' },
        target_version: { type: 'string' },
        idempotency_key: { type: 'string' },
        approved_by: { default: 'operator', type: 'string' },
      },
      required: ['service_name', 'target_version', 'idempotency_key'],
    },
  },
  {
    name: 'undo_config_rollback',
    description: '[write] 镜像 Undo 逆操作：将已回滚的受控服务恢复至原版本（校验白名单与幂等键）。',
    risk_level: 'write',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        service_name: { type: 'string' },
        restore_version: { type: 'string' },
        idempotency_key: { type: 'string' },
        requested_by: { default: 'operator', type: 'string' },
      },
      required: ['service_name', 'restore_version', 'idempotency_key'],
    },
  },
]

const DEFAULT_WORKFLOW: WorkflowRecord = {
  id: 'wf-incident-triage',
  name: '智能工单排障与高危变更审批流',
  description:
    '混合检索历史故障 → 独立 FastMCP 查实时指标 → 网关规划与降级 → LangGraph 人工审批中断 → 幂等回滚执行 → 核验复盘',
  version: 1,
  graph: {
    nodes: [
      {
        id: 'hybrid_retriever',
        kind: 'hybrid_retriever',
        label: '混合知识检索',
        position: { x: 40, y: 150 },
        config: {
          top_k: 4,
          rrf_k: 60,
          min_confidence: 0.28,
          description: '全文关键词 + 语义向量双路召回，RRF 融合并计算置信度。',
        },
      },
      {
        id: 'mcp_diagnostics',
        kind: 'mcp_tool_call',
        label: 'MCP 指标探测',
        position: { x: 400, y: 150 },
        config: {
          tool_name: 'query_service_metrics',
          risk_level: 'read',
          window_minutes: 15,
          description: '调用独立 FastMCP 进程只读接口拉取服务错误率与 P99 延迟。',
        },
      },
      {
        id: 'llm_planner',
        kind: 'llm_router',
        label: '根因诊断与方案规划',
        position: { x: 760, y: 150 },
        config: {
          tier: 'strong',
          system_prompt:
            '基于历史故障库与实时指标给出最小影响回滚方案，严禁编造未检索到的配置版本。',
          fallback_enabled: true,
          description: '经 Model Gateway 路由主模型，超时自动降级至备选模型并受 Token 预算保护。',
        },
      },
      {
        id: 'approval_gate',
        kind: 'human_approval',
        label: '高危动作人工审批',
        position: { x: 1130, y: 40 },
        config: {
          requires_hitl: true,
          side_effect_free: true,
          description: 'LangGraph interrupt() 纯中断门禁，挂起持久化 Checkpoint 等待人工签核。',
        },
      },
      {
        id: 'mcp_execute_rollback',
        kind: 'mcp_tool_call',
        label: 'MCP 受控回滚执行',
        position: { x: 1500, y: 40 },
        config: {
          tool_name: 'apply_config_rollback',
          risk_level: 'write',
          idempotent: true,
          description: '与审批门禁物理分离；执行前校验幂等键与 MCP 白名单边界。',
        },
      },
      {
        id: 'answer_verifier',
        kind: 'answer_verifier',
        label: '引用核验与复盘输出',
        position: { x: 1500, y: 280 },
        config: {
          require_citations: true,
          block_hallucination: true,
          description: '校验引用命中率、低置信拒答策略与动作执行证据，生成可审计复盘。',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'hybrid_retriever', target: 'mcp_diagnostics', label: '命中上下文' },
      { id: 'e2', source: 'mcp_diagnostics', target: 'llm_planner', label: '实时遥测' },
      { id: 'e3', source: 'llm_planner', target: 'approval_gate', label: '需写操作' },
      { id: 'e4', source: 'llm_planner', target: 'answer_verifier', label: '低置信/只读' },
      { id: 'e5', source: 'approval_gate', target: 'mcp_execute_rollback', label: '审批通过' },
      { id: 'e6', source: 'approval_gate', target: 'answer_verifier', label: '审批拒绝' },
      { id: 'e7', source: 'mcp_execute_rollback', target: 'answer_verifier', label: '执行回执' },
    ],
  },
  created_at: new Date().toISOString(),
}

// shortcut: 浏览器内存态模拟后端运行时，刷新页面会重置会话数据；完整持久化请本地运行 FastAPI + LangGraph 后端。
const workflows: WorkflowRecord[] = [structuredClone(DEFAULT_WORKFLOW)]
const runs = new Map<string, RunRecord>()
const runOrder: string[] = []
const runEvents = new Map<string, AGUIEnvelope[]>()
const runHostCalls = new Map<string, HostCallLogItem[]>()
const runCheckpoints = new Map<string, CheckpointItem[]>()
const runListeners = new Map<string, Set<(env: AGUIEnvelope) => void>>()
const snapshots: ReplaySnapshotItem[] = []
const snapshotSources = new Map<string, RunRecord>()
const evalHistory: EvalRunDetail[] = [structuredClone(staticEvalSeed as EvalRunDetail)]
const idempotencyReceipts = new Map<string, Record<string, unknown>>()

const nowIso = () => new Date().toISOString()
const randId = (prefix: string) => `${prefix}-${Math.random().toString(16).slice(2, 10)}`

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }
  let acc = 0
  for (const b of bytes) acc = (acc * 31 + b) >>> 0
  return acc.toString(16).padStart(64, '0')
}

function redactPayload<T>(payload: T): {
  sanitized: T
  report: { applied: boolean; total_redactions: number; rules_triggered: Record<string, number> }
} {
  const counts: Record<string, number> = {}
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      let out = node
      for (const [name, re, replacement] of REDACTION_RULES) {
        const matches = out.match(re)
        if (matches && matches.length > 0) {
          counts[name] = (counts[name] || 0) + matches.length
          out = out.replace(re, replacement)
        }
      }
      return out
    }
    if (Array.isArray(node)) return node.map(walk)
    if (node && typeof node === 'object') {
      const next: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(node)) next[k] = walk(v)
      return next
    }
    return node
  }
  const sanitized = walk(payload) as T
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  return {
    sanitized,
    report: { applied: total > 0, total_redactions: total, rules_triggered: counts },
  }
}

function checkSecurityBoundary(serviceName: string, extraText = ''): string | null {
  const cleaned = serviceName.trim()
  if (SQL_INJECTION_RE.test(cleaned) || SQL_INJECTION_RE.test(extraText)) {
    return '检测到疑似注入/危险语法片段，MCP 安全边界已拦截请求'
  }
  if (cleaned.includes('..') || cleaned.includes('/') || cleaned.includes('\\')) {
    return '检测到非法路径穿越字符，MCP 安全边界已拦截请求'
  }
  if (RESTRICTED_TARGETS.has(cleaned)) {
    return `目标 \`${cleaned}\` 属于高危受限核心资产（KB-109），禁止任何 Agent 自动访问或变更`
  }
  if (!(cleaned in SERVICES)) {
    return `服务 \`${cleaned}\` 不在 MCP 白名单内（允许范围：${Object.keys(SERVICES).sort().join(', ')}）`
  }
  return null
}

function emitEvent(runId: string, nodeId: string | null, event: Record<string, unknown> & { type: string }) {
  const list = runEvents.get(runId) || []
  const env: AGUIEnvelope = { seq: list.length + 1, nodeId, createdAt: nowIso(), event }
  list.push(env)
  runEvents.set(runId, list)
  const listeners = runListeners.get(runId)
  if (listeners) {
    for (const cb of listeners) cb(env)
  }
}

function pushHostCall(
  runId: string,
  nodeId: string,
  callKind: string,
  target: string,
  request: Record<string, unknown>,
  response: Record<string, unknown>,
  latencyMs: number,
  replayedFrom: string | null = null,
) {
  const list = runHostCalls.get(runId) || []
  list.push({
    run_id: runId,
    seq: list.length + 1,
    node_id: nodeId,
    call_kind: callKind,
    target,
    request,
    response,
    latency_ms: latencyMs,
    replayed_from_snapshot: replayedFrom,
    created_at: nowIso(),
  })
  runHostCalls.set(runId, list)
}

function pushCheckpoint(runId: string, lastNode: string, next: string[]) {
  const list = runCheckpoints.get(runId) || []
  const run = runs.get(runId)
  list.push({
    checkpoint_id: randId('cp'),
    next,
    last_node: lastNode,
    trace_count: run?.result?.node_traces?.length || list.length + 1,
    created_at: nowIso(),
  })
  runCheckpoints.set(runId, list)
}

function recordTrace(run: RunRecord, entry: NodeTraceEntry) {
  if (!run.result) run.result = { node_traces: [] }
  const traces = run.result.node_traces || []
  const idx = traces.findIndex((t) => t.node_id === entry.node_id)
  if (idx >= 0) traces[idx] = entry
  else traces.push(entry)
  run.result.node_traces = traces
  run.total_tokens = traces.reduce((acc, t) => acc + t.tokens, 0)
  run.latency_ms = traces.reduce((acc, t) => acc + t.latency_ms, 0)
  run.cost_usd = Number((run.total_tokens * 0.000018).toFixed(5))
  run.updated_at = nowIso()

  emitEvent(run.run_id, entry.node_id, {
    type: 'STATE_DELTA',
    delta: [{ op: 'replace', path: `/nodes/${entry.node_id}`, value: entry }],
  })
}

function isLowConfidenceQuery(incidentText: string, serviceName: string): boolean {
  const text = incidentText.toLowerCase()
  const offTopic = /(打印机|茶水间|报销|请假|食堂|天气|停车|工牌|咖啡)/.test(incidentText)
  const opsTerms = /(504|502|401|timeout|超时|连接池|回滚|rollback|oidc|redis|hnsw|cpu|延迟|告警|故障|v\d+\.)/i.test(
    text,
  )
  return offTopic || (!opsTerms && !(serviceName in SERVICES))
}

function scheduleSteps(runId: string, steps: Array<{ delay: number; fn: () => void }>) {
  let elapsed = 0
  for (const step of steps) {
    elapsed += step.delay
    window.setTimeout(() => {
      if (runs.has(runId)) step.fn()
    }, elapsed)
  }
}

function runSimulation(
  run: RunRecord,
  options: {
    simulateTimeout: boolean
    promptOverride?: string
    replayedFromSnapshot?: string | null
  },
) {
  const { simulateTimeout, promptOverride, replayedFromSnapshot = null } = options
  const svc = SERVICES[run.service_name]
  const lowConf = isLowConfidenceQuery(run.incident_text, run.service_name)
  const deniedReason = checkSecurityBoundary(run.service_name, run.incident_text)
  const speed = replayedFromSnapshot ? 0.45 : 1

  emitEvent(run.run_id, null, { type: 'RUN_STARTED', runId: run.run_id, threadId: run.thread_id })

  const steps: Array<{ delay: number; fn: () => void }> = [
    {
      delay: Math.round(140 * speed),
      fn: () => {
        emitEvent(run.run_id, 'hybrid_retriever', { type: 'STEP_STARTED', stepName: 'hybrid_retriever' })
      },
    },
    {
      delay: Math.round(220 * speed),
      fn: () => {
        const kbId = svc?.kb_id || 'KB-109'
        const maxConf = lowConf ? 0.14 : deniedReason ? 0.88 : 0.84
        const hits = lowConf
          ? []
          : [
              {
                kb_id: kbId,
                title: deniedReason ? '受限核心资产访问红线与最小权限规范' : svc.kb_title,
                score: maxConf,
              },
              { kb_id: 'KB-108', title: '高危配置回滚幂等键与镜像 Undo 审计规范', score: 0.61 },
            ]
        const output = {
          query: run.incident_text,
          max_confidence: maxConf,
          low_confidence: lowConf,
          hits,
          kb_ids: hits.map((h) => h.kb_id),
        }
        pushHostCall(
          run.run_id,
          'hybrid_retriever',
          'retriever.hybrid_rrf',
          'sqlite_fts5+vector',
          { query: run.incident_text, top_k: 4 },
          output,
          replayedFromSnapshot ? 4 : 42,
          replayedFromSnapshot,
        )
        recordTrace(run, {
          node_id: 'hybrid_retriever',
          status: lowConf ? 'warning' : 'succeeded',
          latency_ms: replayedFromSnapshot ? 4 : 42,
          tokens: 0,
          summary: lowConf
            ? `RRF 最高置信度 ${maxConf.toFixed(2)} < 0.28，触发低置信拒答分支`
            : `命中 ${hits.map((h) => h.kb_id).join(' / ')}，最高置信度 ${maxConf.toFixed(2)}`,
          output,
          finished_at: nowIso(),
        })
        pushCheckpoint(run.run_id, 'hybrid_retriever', ['mcp_diagnostics'])
      },
    },
    {
      delay: Math.round(140 * speed),
      fn: () => {
        emitEvent(run.run_id, 'mcp_diagnostics', { type: 'STEP_STARTED', stepName: 'mcp_diagnostics' })
      },
    },
    {
      delay: Math.round(240 * speed),
      fn: () => {
        const res = executeMcpTool('query_service_metrics', {
          service_name: run.service_name,
          window_minutes: 15,
        })
        const blocked = res.status === 'POLICY_DENIED'
        pushHostCall(
          run.run_id,
          'mcp_diagnostics',
          'mcp.read',
          'query_service_metrics',
          { service_name: run.service_name, window_minutes: 15 },
          res,
          replayedFromSnapshot ? 3 : 68,
          replayedFromSnapshot,
        )
        recordTrace(run, {
          node_id: 'mcp_diagnostics',
          status: blocked ? 'blocked' : 'succeeded',
          latency_ms: replayedFromSnapshot ? 3 : 68,
          tokens: 0,
          summary: blocked
            ? `C2S 安全边界拦截：${String(res.reason || '')}`
            : `${run.service_name} 当前 ${String(res.current_version)} · 错误率 ${String(res.error_rate_pct)}% · P99 ${String(res.p99_ms)}ms`,
          output: res,
          finished_at: nowIso(),
        })
        pushCheckpoint(run.run_id, 'mcp_diagnostics', ['llm_planner'])
      },
    },
    {
      delay: Math.round(150 * speed),
      fn: () => {
        emitEvent(run.run_id, 'llm_planner', { type: 'STEP_STARTED', stepName: 'llm_planner' })
      },
    },
    {
      delay: Math.round(280 * speed),
      fn: () => {
        const fallback = simulateTimeout
        run.fallback_triggered = fallback
        const modelUsed = fallback ? 'fallback/gpt-4o-mini (auto-degraded)' : 'primary/gpt-4o'
        const tokens = replayedFromSnapshot ? 0 : fallback ? 214 : 268
        const needsWrite = !lowConf && !deniedReason && Boolean(svc)
        const targetVersion = svc?.rollback_candidates[0] || ''
        const planSummary = deniedReason
          ? `MCP C2S 策略明确拦截对 ${run.service_name} 的访问（依据 KB-109），停止变更并输出合规审计结论。`
          : lowConf
            ? '检索置信度低于安全阈值（0.28），拒绝编造运维方案或触发任何工具写操作。'
            : `${promptOverride ? '[Fork 覆写提示词生效] ' : ''}结合 ${svc.kb_id} 与实时指标（错误率 ${svc.error_rate_pct}% / P99 ${svc.p99_ms}ms），建议将 ${run.service_name} 从 ${svc.current_version} 受控回滚至稳定版本 ${targetVersion}。`

        const output = {
          model_used: modelUsed,
          fallback_triggered: fallback,
          requires_write_action: needsWrite,
          recommended_version: needsWrite ? targetVersion : null,
          plan_summary: planSummary,
          cited_kb_ids: lowConf ? [] : [svc?.kb_id || 'KB-109', 'KB-108'],
          prompt_override: promptOverride || null,
        }
        pushHostCall(
          run.run_id,
          'llm_planner',
          'llm.gateway',
          modelUsed,
          { service_name: run.service_name, simulate_primary_timeout: simulateTimeout },
          output,
          replayedFromSnapshot ? 5 : fallback ? 185 : 132,
          replayedFromSnapshot,
        )
        recordTrace(run, {
          node_id: 'llm_planner',
          status: fallback ? 'warning' : 'succeeded',
          latency_ms: replayedFromSnapshot ? 5 : fallback ? 185 : 132,
          tokens,
          summary: fallback
            ? `主模型 429 超时，已自动降级 ${modelUsed} · ${needsWrite ? `建议回滚 → ${targetVersion}` : '只读结论'}`
            : needsWrite
              ? `规划完成：建议 ${run.service_name} 回滚 ${svc.current_version} → ${targetVersion}`
              : lowConf
                ? '低置信度拒答，跳过高危写入分支'
                : '触发安全红线，禁止进入写操作门禁',
          output,
          finished_at: nowIso(),
        })

        if (needsWrite && svc) {
          pushCheckpoint(run.run_id, 'llm_planner', ['approval_gate'])
          const requestedAt = nowIso()
          const expiresAt = new Date(Date.now() + 300_000).toISOString()
          const pending: PendingApproval = {
            run_id: run.run_id,
            service_name: run.service_name,
            tool_name: 'apply_config_rollback',
            capability_contract: 'ops.config.rollback.v1',
            risk_level: 'write',
            target_version: targetVersion,
            current_version: svc.current_version,
            rollback_candidates: svc.rollback_candidates,
            plan_summary: planSummary,
            suggested_idempotency_key: `idem-${run.service_name}-${targetVersion}-${run.run_id.slice(-6)}`,
            requested_at: requestedAt,
            expires_at: expiresAt,
            ttl_seconds: 300,
            dry_run_preview: {
              before: {
                version: svc.current_version,
                error_rate_pct: svc.error_rate_pct,
                p99_ms: svc.p99_ms,
                pool_utilization_pct: svc.pool_utilization_pct,
              },
              after_projected: {
                version: targetVersion,
                error_rate_pct: 0.18,
                p99_ms: Math.max(140, Math.round(svc.p99_ms * 0.12)),
                health: 'HEALTHY',
              },
              blast_radius: `${run.service_name} 无状态副本滚动回退（预估 35s，支持一键镜像 Undo）`,
              command_preview: `apply_config_rollback(service="${run.service_name}", target="${targetVersion}")`,
            },
          }
          run.status = 'waiting_approval'
          run.pending_approval = pending
          run.updated_at = nowIso()
          pushCheckpoint(run.run_id, 'approval_gate', ['mcp_execute_rollback', 'answer_verifier'])
          emitEvent(run.run_id, 'approval_gate', {
            type: 'CUSTOM',
            name: 'HITL_APPROVAL_REQUIRED',
            value: pending,
          })
        } else {
          pushCheckpoint(run.run_id, 'llm_planner', ['answer_verifier'])
          finalizeVerifier(run, {
            outcome: deniedReason ? 'BLOCKED_BY_MCP_SECURITY' : 'ABSTAINED_LOW_CONFIDENCE',
            reversible: false,
            claimedKbIds: deniedReason ? ['KB-109'] : [],
            ledgerKbIds: deniedReason ? ['KB-109', 'KB-108'] : [],
            summary: deniedReason
              ? `安全拦截完成：${deniedReason}`
              : '低置信拒答生效：未命中足够故障证据，已阻止幻觉输出与写操作。',
            replayedFromSnapshot,
          })
        }
      },
    },
  ]

  scheduleSteps(run.run_id, steps)
}

function finalizeVerifier(
  run: RunRecord,
  opts: {
    outcome: string
    reversible: boolean
    claimedKbIds: string[]
    ledgerKbIds: string[]
    summary: string
    rollbackResult?: Record<string, unknown>
    replayedFromSnapshot?: string | null
  },
) {
  emitEvent(run.run_id, 'answer_verifier', { type: 'STEP_STARTED', stepName: 'answer_verifier' })
  window.setTimeout(() => {
    const ledgerSet = new Set(opts.ledgerKbIds)
    const verified = opts.claimedKbIds.filter((id) => ledgerSet.has(id))
    const uncited = opts.claimedKbIds.filter((id) => !ledgerSet.has(id))
    const grounding: GroundingAudit = {
      status: uncited.length > 0 ? 'DEMOTED_UNCITED' : 'VERIFIED_GROUNDED',
      claimed_in_plan: opts.claimedKbIds,
      verified_against_ledger: verified,
      uncited_or_hallucinated: uncited,
      ledger_kb_ids: opts.ledgerKbIds,
      s2c_redactions_applied: 2,
    }
    const finalReport = {
      outcome: opts.outcome,
      reversible: opts.reversible,
      summary: opts.summary,
      grounding_audit: grounding,
      ...(opts.rollbackResult ? { rollback_result: opts.rollbackResult } : {}),
    }
    recordTrace(run, {
      node_id: 'answer_verifier',
      status: opts.outcome === 'BLOCKED_BY_MCP_SECURITY' ? 'blocked' : 'succeeded',
      latency_ms: opts.replayedFromSnapshot ? 3 : 36,
      tokens: opts.replayedFromSnapshot ? 0 : 48,
      summary: `${opts.outcome} · 引用核验 ${grounding.status}`,
      output: finalReport,
      finished_at: nowIso(),
    })
    run.status = 'succeeded'
    run.pending_approval = null
    run.result = {
      ...(run.result || {}),
      final_report: finalReport,
    }
    run.updated_at = nowIso()
    pushCheckpoint(run.run_id, 'answer_verifier', [])
    emitEvent(run.run_id, null, {
      type: 'RUN_FINISHED',
      runId: run.run_id,
      outcome: opts.outcome,
    })
  }, 160)
}

function executeMcpTool(
  toolName: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (toolName === 'list_managed_services') {
    return {
      status: 'OK',
      risk_level: 'read',
      transport: 'browser-demo-sandbox',
      services: Object.entries(SERVICES).map(([name, info]) => ({
        service_name: name,
        current_version: info.current_version,
        rollback_candidates: info.rollback_candidates,
      })),
    }
  }

  const serviceName = String(args.service_name || '')
  const targetVersion = String(args.target_version || args.restore_version || '')
  const denied = checkSecurityBoundary(serviceName, targetVersion)
  if (denied) {
    return {
      status: 'POLICY_DENIED',
      guard_layer: 'C2S_SECURITY_BOUNDARY',
      tool_name: toolName,
      service_name: serviceName,
      reason: denied,
      checked_at: nowIso(),
    }
  }

  const svc = SERVICES[serviceName]

  if (toolName === 'query_service_metrics') {
    const raw = {
      status: 'OK',
      risk_level: 'read',
      service_name: serviceName,
      window_minutes: Number(args.window_minutes || 15),
      current_version: svc.current_version,
      rollback_candidates: svc.rollback_candidates,
      error_rate_pct: svc.error_rate_pct,
      p99_ms: svc.p99_ms,
      qps: svc.qps,
      pool_utilization_pct: svc.pool_utilization_pct,
      recent_alerts: svc.recent_alerts,
      oncall_contact: 'oncall-sre@relayflow.dev',
    }
    const { sanitized, report } = redactPayload(raw)
    return { ...sanitized, redaction_report: report }
  }

  if (toolName === 'inspect_service_logs') {
    const limit = Math.max(1, Math.min(20, Number(args.limit || 5)))
    const raw = {
      status: 'OK',
      risk_level: 'read',
      service_name: serviceName,
      log_lines: (RAW_LOGS[serviceName] || []).slice(0, limit),
    }
    const { sanitized, report } = redactPayload(raw)
    return { ...sanitized, redaction_report: report }
  }

  if (toolName === 'apply_config_rollback') {
    const idempotencyKey = String(args.idempotency_key || '').trim()
    if (!SAFE_VERSION_RE.test(targetVersion) || !svc.rollback_candidates.includes(targetVersion)) {
      return {
        status: 'POLICY_DENIED',
        guard_layer: 'C2S_VERSION_ALLOWLIST',
        tool_name: toolName,
        service_name: serviceName,
        target_version: targetVersion,
        allowed_candidates: svc.rollback_candidates,
        reason: `目标版本 \`${targetVersion}\` 不在已验证稳定回滚候选集 [${svc.rollback_candidates.join(', ')}] 中`,
      }
    }
    if (!idempotencyKey) {
      return {
        status: 'POLICY_DENIED',
        guard_layer: 'C2S_IDEMPOTENCY_GUARD',
        reason: '高危写操作必须携带非空 idempotency_key',
      }
    }
    const existing = idempotencyReceipts.get(`rollback:${idempotencyKey}`)
    if (existing) return { ...existing, idempotent_replay: true }
    const receipt = {
      status: 'ROLLED_BACK',
      risk_level: 'write',
      capability_contract: 'ops.config.rollback.v1',
      service_name: serviceName,
      previous_version: svc.current_version,
      rolled_back_to: targetVersion,
      idempotency_key: idempotencyKey,
      approved_by: String(args.approved_by || 'operator'),
      reversible: true,
      executed_at: nowIso(),
    }
    idempotencyReceipts.set(`rollback:${idempotencyKey}`, receipt)
    return receipt
  }

  if (toolName === 'undo_config_rollback') {
    const restoreVersion = String(args.restore_version || '')
    const idempotencyKey = String(args.idempotency_key || '').trim()
    if (!SAFE_VERSION_RE.test(restoreVersion)) {
      return {
        status: 'POLICY_DENIED',
        guard_layer: 'C2S_VERSION_FORMAT',
        reason: `恢复版本号 \`${restoreVersion}\` 格式非法`,
      }
    }
    const existing = idempotencyReceipts.get(`undo:${idempotencyKey}`)
    if (existing) return { ...existing, idempotent_replay: true }
    const receipt = {
      status: 'UNDONE',
      risk_level: 'write',
      service_name: serviceName,
      restored_to: restoreVersion,
      idempotency_key: idempotencyKey || randId('undo'),
      requested_by: String(args.requested_by || 'operator'),
      executed_at: nowIso(),
    }
    if (idempotencyKey) idempotencyReceipts.set(`undo:${idempotencyKey}`, receipt)
    return receipt
  }

  return { status: 'POLICY_DENIED', reason: `未知 MCP 工具：${toolName}` }
}

export const staticDemoApi = {
  health: async (): Promise<HealthInfo> => ({
    status: 'ok',
    demo_mode: 'replay',
    primary_model: 'gpt-4o (browser-sandbox)',
    fallback_model: 'gpt-4o-mini (browser-sandbox)',
    redis_streams_active: false,
    langfuse_enabled: false,
    checkpoint_backend: 'browser-demo',
    protocol: 'AG-UI 1.0 · GitHub Pages Demo',
  }),

  listWorkflows: async (): Promise<WorkflowRecord[]> => workflows.map((w) => structuredClone(w)),

  saveWorkflow: async (payload: {
    id?: string
    name: string
    description: string
    graph: WorkflowRecord['graph']
  }): Promise<WorkflowRecord> => {
    const existing = workflows.find((w) => w.id === payload.id)
    if (existing) {
      existing.name = payload.name
      existing.description = payload.description
      existing.graph = structuredClone(payload.graph)
      existing.version += 1
      return structuredClone(existing)
    }
    const created: WorkflowRecord = {
      id: payload.id || randId('wf'),
      name: payload.name,
      description: payload.description,
      version: 1,
      graph: structuredClone(payload.graph),
      created_at: nowIso(),
    }
    workflows.unshift(created)
    return structuredClone(created)
  },

  listRuns: async (): Promise<RunRecord[]> =>
    runOrder
      .slice(0, 25)
      .map((id) => runs.get(id))
      .filter((r): r is RunRecord => Boolean(r))
      .map((r) => structuredClone(r)),

  getRun: async (runId: string): Promise<RunRecord> => {
    const found = runs.get(runId)
    if (!found) throw new Error(`Run ${runId} 不存在`)
    return structuredClone(found)
  },

  createRun: async (payload: {
    workflow_id: string
    incident_text: string
    service_name: string
    simulate_primary_timeout: boolean
    prompt_override?: string
  }): Promise<RunRecord> => {
    const wf = workflows.find((w) => w.id === payload.workflow_id) || workflows[0]
    const runId = randId('run')
    const now = nowIso()
    const run: RunRecord = {
      run_id: runId,
      thread_id: randId('th'),
      workflow_id: wf.id,
      workflow_version: wf.version,
      status: 'running',
      incident_text: payload.incident_text,
      service_name: payload.service_name,
      parent_run_id: null,
      parent_checkpoint_id: null,
      pending_approval: null,
      result: { node_traces: [] },
      total_tokens: 0,
      cost_usd: 0,
      latency_ms: 0,
      fallback_triggered: false,
      created_at: now,
      updated_at: now,
    }
    runs.set(runId, run)
    runOrder.unshift(runId)
    runEvents.set(runId, [])
    runHostCalls.set(runId, [])
    runCheckpoints.set(runId, [])

    runSimulation(run, {
      simulateTimeout: payload.simulate_primary_timeout,
      promptOverride: payload.prompt_override,
    })
    return structuredClone(run)
  },

  approveRun: async (
    runId: string,
    payload: {
      decision: 'approve' | 'override' | 'reject'
      idempotency_key: string
      comment: string
      override_target_version?: string
      override_arguments?: Record<string, unknown>
    },
  ): Promise<{ status: string; run: RunRecord; message?: string }> => {
    const run = runs.get(runId)
    if (!run || !run.pending_approval) {
      throw new Error('当前运行不存在挂起的审批请求')
    }
    const pending = run.pending_approval
    if (pending.expires_at && Date.parse(pending.expires_at) <= Date.now()) {
      run.status = 'cancelled'
      run.pending_approval = null
      throw new Error('审批单已超过 TTL 过期')
    }

    const effectiveService =
      typeof payload.override_arguments?.service_name === 'string'
        ? payload.override_arguments.service_name
        : pending.service_name
    const effectiveVersion =
      payload.override_target_version ||
      (typeof payload.override_arguments?.target_version === 'string'
        ? payload.override_arguments.target_version
        : pending.target_version)

    recordTrace(run, {
      node_id: 'approval_gate',
      status: payload.decision === 'reject' ? 'warning' : 'succeeded',
      latency_ms: 18,
      tokens: 0,
      summary: `${payload.decision.toUpperCase()} · ${payload.comment || '人工签核完成'}`,
      output: {
        decision: payload.decision,
        idempotency_key: payload.idempotency_key,
        comment: payload.comment,
        effective_service: effectiveService,
        effective_version: effectiveVersion,
      },
      finished_at: nowIso(),
    })

    const svc = SERVICES[pending.service_name]
    const kbIds = [svc?.kb_id || 'KB-101', 'KB-108']

    if (payload.decision === 'reject') {
      run.pending_approval = null
      finalizeVerifier(run, {
        outcome: 'REJECTED_BY_OPERATOR',
        reversible: false,
        claimedKbIds: kbIds,
        ledgerKbIds: kbIds,
        summary: `审批拒绝（REJECT）：未触发任何写操作。原因：${payload.comment}`,
      })
      return { status: 'rejected', run: structuredClone(run), message: '已按人工决策拒绝写操作' }
    }

    run.status = 'running'
    run.pending_approval = null
    emitEvent(run.run_id, 'mcp_execute_rollback', {
      type: 'STEP_STARTED',
      stepName: 'mcp_execute_rollback',
    })

    const mcpArgs = {
      service_name: effectiveService,
      target_version: effectiveVersion,
      idempotency_key: payload.idempotency_key || pending.suggested_idempotency_key,
      approved_by: 'operator',
    }
    const execRes = executeMcpTool('apply_config_rollback', mcpArgs)
    const denied = execRes.status === 'POLICY_DENIED'
    pushHostCall(run.run_id, 'mcp_execute_rollback', 'mcp.write', 'apply_config_rollback', mcpArgs, execRes, 94)

    recordTrace(run, {
      node_id: 'mcp_execute_rollback',
      status: denied ? 'blocked' : 'succeeded',
      latency_ms: 94,
      tokens: 0,
      summary: denied
        ? `写操作被 MCP 白名单拦截：${String(execRes.reason || '')}`
        : `受控回滚成功：${effectiveService} ${pending.current_version} → ${effectiveVersion}（支持一键 Undo）`,
      output: execRes,
      finished_at: nowIso(),
    })
    pushCheckpoint(run.run_id, 'mcp_execute_rollback', ['answer_verifier'])

    finalizeVerifier(run, {
      outcome: denied
        ? 'WRITE_BLOCKED_BY_MCP'
        : payload.decision === 'override'
          ? 'OVERRIDDEN_AND_ROLLED_BACK'
          : 'APPROVED_AND_ROLLED_BACK',
      reversible: !denied,
      claimedKbIds: kbIds,
      ledgerKbIds: kbIds,
      summary: denied
        ? `覆写参数未通过 MCP 版本白名单校验：${String(execRes.reason || '')}`
        : `已通过 ${payload.decision.toUpperCase()} 将 ${effectiveService} 从 ${pending.current_version} 回滚至 ${effectiveVersion}，幂等键 ${mcpArgs.idempotency_key}。`,
      rollbackResult: execRes,
    })

    return {
      status: denied ? 'blocked' : 'resumed',
      run: structuredClone(run),
      message: denied ? String(execRes.reason || '') : '审批生效并已恢复执行',
    }
  },

  undoRun: async (
    runId: string,
    payload: { idempotency_key: string; comment?: string },
  ): Promise<{ status: string; undo_result: Record<string, unknown>; run: RunRecord }> => {
    const run = runs.get(runId)
    if (!run || !run.result?.final_report?.reversible) {
      throw new Error('该运行不可执行镜像 Undo')
    }
    const rb = run.result.final_report.rollback_result || {}
    const serviceName = String(rb.service_name || run.service_name)
    const restoreVersion = String(rb.previous_version || SERVICES[serviceName]?.current_version || 'v2.15.0')
    const undoArgs = {
      service_name: serviceName,
      restore_version: restoreVersion,
      idempotency_key: payload.idempotency_key,
      requested_by: 'operator',
    }
    const undoRes = executeMcpTool('undo_config_rollback', undoArgs)
    pushHostCall(run.run_id, 'mcp_execute_rollback', 'mcp.undo', 'undo_config_rollback', undoArgs, undoRes, 62)

    run.result.final_report = {
      ...run.result.final_report,
      outcome: 'ROLLED_BACK_THEN_UNDONE',
      reversible: false,
      undo_result: undoRes,
    }
    run.updated_at = nowIso()

    emitEvent(run.run_id, 'mcp_execute_rollback', {
      type: 'CUSTOM',
      name: 'ACTION_UNDONE',
      value: undoRes,
    })
    return { status: 'undone', undo_result: undoRes, run: structuredClone(run) }
  },

  getEvidenceBundle: async (runId: string): Promise<EvidenceBundle> => {
    const run = runs.get(runId)
    if (!run) throw new Error(`Run ${runId} 不存在`)
    const checkpoints = runCheckpoints.get(runId) || []
    const hostCalls = runHostCalls.get(runId) || []
    const events = (runEvents.get(runId) || []).map((e) => ({ ...e }))
    const core = {
      schema_version: 'relayflow.evidence.v1',
      run: structuredClone(run),
      checkpoints: structuredClone(checkpoints),
      host_call_ledger: structuredClone(hostCalls),
      agui_events: events,
    }
    const canonical = JSON.stringify(core)
    const digest = await sha256Hex(canonical)
    return {
      ...core,
      exported_at: nowIso(),
      summary_counts: {
        checkpoints: checkpoints.length,
        host_calls: hostCalls.length,
        events: events.length,
      },
      integrity: {
        algorithm: 'SHA-256',
        digest_sha256: digest,
        canonical_bytes: new TextEncoder().encode(canonical).length,
      },
    }
  },

  listHostCalls: async (runId: string): Promise<HostCallLogItem[]> =>
    structuredClone(runHostCalls.get(runId) || []),

  createSnapshot: async (runId: string, label = ''): Promise<ReplaySnapshotItem> => {
    const run = runs.get(runId)
    if (!run) throw new Error(`Run ${runId} 不存在`)
    const calls = runHostCalls.get(runId) || []
    const digest = await sha256Hex(JSON.stringify(calls))
    const snap: ReplaySnapshotItem = {
      snapshot_id: randId('snap'),
      source_run_id: runId,
      label: label || `${run.service_name} · ${calls.length} host calls`,
      service_name: run.service_name,
      incident_text: run.incident_text,
      call_count: calls.length,
      digest_sha256: digest,
      created_at: nowIso(),
    }
    snapshots.unshift(snap)
    snapshotSources.set(snap.snapshot_id, structuredClone(run))
    return structuredClone(snap)
  },

  listSnapshots: async (): Promise<ReplaySnapshotItem[]> => structuredClone(snapshots),

  replaySnapshot: async (snapshotId: string): Promise<RunRecord> => {
    const source = snapshotSources.get(snapshotId)
    if (!source) throw new Error(`Snapshot ${snapshotId} 不存在`)
    const runId = randId('run')
    const now = nowIso()
    const run: RunRecord = {
      ...structuredClone(source),
      run_id: runId,
      thread_id: randId('th'),
      status: 'running',
      parent_run_id: source.run_id,
      parent_checkpoint_id: null,
      pending_approval: null,
      result: { node_traces: [] },
      total_tokens: 0,
      cost_usd: 0,
      latency_ms: 0,
      created_at: now,
      updated_at: now,
    }
    runs.set(runId, run)
    runOrder.unshift(runId)
    runEvents.set(runId, [])
    runHostCalls.set(runId, [])
    runCheckpoints.set(runId, [])
    runSimulation(run, {
      simulateTimeout: source.fallback_triggered,
      replayedFromSnapshot: snapshotId,
    })
    return structuredClone(run)
  },

  listCheckpoints: async (runId: string): Promise<CheckpointItem[]> =>
    structuredClone(runCheckpoints.get(runId) || []),

  forkRun: async (
    runId: string,
    payload: {
      checkpoint_id: string
      node_id: string
      prompt_override?: string
      service_name_override?: string
      simulate_primary_timeout?: boolean
      replay_snapshot_id?: string
    },
  ): Promise<RunRecord> => {
    const parent = runs.get(runId)
    if (!parent) throw new Error(`Parent run ${runId} 不存在`)
    const forkedId = randId('run')
    const now = nowIso()
    const run: RunRecord = {
      run_id: forkedId,
      thread_id: randId('th'),
      workflow_id: parent.workflow_id,
      workflow_version: parent.workflow_version,
      status: 'running',
      incident_text: parent.incident_text,
      service_name: payload.service_name_override || parent.service_name,
      parent_run_id: parent.run_id,
      parent_checkpoint_id: payload.checkpoint_id,
      pending_approval: null,
      result: { node_traces: [] },
      total_tokens: 0,
      cost_usd: 0,
      latency_ms: 0,
      fallback_triggered: false,
      created_at: now,
      updated_at: now,
    }
    runs.set(forkedId, run)
    runOrder.unshift(forkedId)
    runEvents.set(forkedId, [])
    runHostCalls.set(forkedId, [])
    runCheckpoints.set(forkedId, [])
    runSimulation(run, {
      simulateTimeout: Boolean(payload.simulate_primary_timeout),
      promptOverride: payload.prompt_override,
      replayedFromSnapshot: payload.replay_snapshot_id || null,
    })
    return structuredClone(run)
  },

  diffRuns: async (runId: string, compareTo: string): Promise<RunDiffResult> => {
    const target = runs.get(runId)
    const base = runs.get(compareTo)
    if (!target || !base) throw new Error('对比的运行记录不存在')
    const baseMap = new Map((base.result?.node_traces || []).map((t) => [t.node_id, t]))
    const targetMap = new Map((target.result?.node_traces || []).map((t) => [t.node_id, t]))
    const allIds = new Set([...baseMap.keys(), ...targetMap.keys()])
    const nodes: Record<string, NodeDiffEntry> = {}
    let changedNodes = 0
    for (const id of allIds) {
      const b = baseMap.get(id)
      const t = targetMap.get(id)
      const bStatus = b?.status || 'idle'
      const tStatus = t?.status || 'idle'
      const outputChanged = JSON.stringify(b?.output || {}) !== JSON.stringify(t?.output || {})
      const statusChanged = bStatus !== tStatus
      if (statusChanged || outputChanged) changedNodes += 1
      nodes[id] = {
        node_id: id,
        base_status: bStatus,
        target_status: tStatus,
        status_changed: statusChanged,
        base_latency_ms: b?.latency_ms || 0,
        target_latency_ms: t?.latency_ms || 0,
        latency_delta_ms: (t?.latency_ms || 0) - (b?.latency_ms || 0),
        base_tokens: b?.tokens || 0,
        target_tokens: t?.tokens || 0,
        tokens_delta: (t?.tokens || 0) - (b?.tokens || 0),
        output_changed: outputChanged,
        base_summary: b?.summary || '',
        target_summary: t?.summary || '',
      }
    }
    return {
      base_run_id: base.run_id,
      target_run_id: target.run_id,
      changed_nodes: changedNodes,
      total_tokens_delta: target.total_tokens - base.total_tokens,
      latency_delta_ms: target.latency_ms - base.latency_ms,
      base_outcome: String(base.result?.final_report?.outcome || base.status),
      target_outcome: String(target.result?.final_report?.outcome || target.status),
      nodes,
    }
  },

  listMcpTools: async (): Promise<MCPToolMeta[]> => structuredClone(MCP_TOOLS),

  callMcpTool: async (
    toolName: string,
    argumentsObj: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => executeMcpTool(toolName, argumentsObj),

  listEvals: async (): Promise<Array<Omit<EvalRunDetail, 'cases'>>> =>
    evalHistory.map(({ cases: _cases, ...meta }) => structuredClone(meta)),

  getEval: async (evalRunId: string): Promise<EvalRunDetail> => {
    const found = evalHistory.find((e) => e.eval_run_id === evalRunId) || evalHistory[0]
    return structuredClone(found)
  },

  runEval: async (workflowId: string): Promise<EvalRunDetail> => {
    const next: EvalRunDetail = {
      ...structuredClone(staticEvalSeed as EvalRunDetail),
      eval_run_id: randId('eval'),
      workflow_id: workflowId,
      mode: 'browser-demo-replay',
      created_at: nowIso(),
    }
    evalHistory.unshift(next)
    return structuredClone(next)
  },
}

export function subscribeStaticRunEvents(
  runId: string,
  lastEventId: number,
  onEvent: (env: AGUIEnvelope) => void,
): () => void {
  const existing = runEvents.get(runId) || []
  for (const env of existing) {
    if (env.seq > lastEventId) {
      queueMicrotask(() => onEvent(env))
    }
  }
  let set = runListeners.get(runId)
  if (!set) {
    set = new Set()
    runListeners.set(runId, set)
  }
  set.add(onEvent)
  return () => {
    set?.delete(onEvent)
  }
}
