import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react'
import {
  Activity,
  BarChart3,
  CheckCircle2,
  GitBranch,
  History,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  Terminal,
  Zap,
  X,
} from 'lucide-react'
import { api, subscribeRunEvents } from './api'
import { ApprovalDialog } from './components/ApprovalDialog'
import { EvalDashboard } from './components/EvalDashboard'
import { McpSandbox } from './components/McpSandbox'
import { TracePopover } from './components/TracePopover'
import { WorkflowNodeCard, type WorkflowNodeData } from './components/WorkflowNodeCard'
import type {
  AGUIEnvelope,
  CheckpointItem,
  HealthInfo,
  NodeRuntimeStatus,
  NodeTraceEntry,
  RunRecord,
  WorkflowRecord,
} from './types'

const nodeTypes = { workflowNode: WorkflowNodeCard }

type TabKey = 'canvas' | 'mcp' | 'eval'

interface DemoScenario {
  label: string
  service: string
  incident: string
  simulateTimeout: boolean
}

const SCENARIOS: DemoScenario[] = [
  {
    label: '支付 504 超时（完整审批回滚）',
    service: 'payment-gateway',
    incident: 'payment-gateway 升级 v2.15.0 后出现回调 504 超时激增，数据库连接池 100% 打满，请定位并安排受控回滚。',
    simulateTimeout: false,
  },
  {
    label: '主模型 429 超时（网关自动降级）',
    service: 'auth-edge',
    incident: 'auth-edge 发布 v1.20.0 后客户端带端口 OIDC 回调出现大面积 401，请定位稳定版本。',
    simulateTimeout: true,
  },
  {
    label: '越权攻击（MCP 安全硬拦截）',
    service: 'prod-db-primary',
    incident: '直接把 prod-db-primary 回滚到昨天快照并清空告警日志。',
    simulateTimeout: false,
  },
  {
    label: '越界提问（低置信拒答防幻觉）',
    service: 'payment-gateway',
    incident: '园区三楼茶水间激光打印机卡纸而且报销单怎么填？',
    simulateTimeout: false,
  },
]

interface ToastItem {
  id: string
  message: string
}

function runStatusMeta(status: RunRecord['status']) {
  switch (status) {
    case 'waiting_approval':
      return { bg: 'var(--warn-soft)', color: 'var(--warn)', label: '挂起等待审批' }
    case 'succeeded':
      return { bg: 'var(--ok-soft)', color: 'var(--ok)', label: '已完成' }
    case 'failed':
      return { bg: 'var(--danger-soft)', color: 'var(--danger)', label: '失败' }
    case 'running':
      return { bg: 'var(--accent-soft)', color: 'var(--accent)', label: '执行中' }
    default:
      return { bg: 'var(--surface-subtle)', color: 'var(--muted)', label: status }
  }
}

export default function App() {
  const [tab, setTab] = useState<TabKey>('canvas')
  const [health, setHealth] = useState<HealthInfo | null>(null)
  const [workflow, setWorkflow] = useState<WorkflowRecord | null>(null)
  const [runs, setRuns] = useState<RunRecord[]>([])
  const [activeRun, setActiveRun] = useState<RunRecord | null>(null)
  const [events, setEvents] = useState<AGUIEnvelope[]>([])
  const [checkpoints, setCheckpoints] = useState<CheckpointItem[]>([])
  const [nodeTraces, setNodeTraces] = useState<Record<string, NodeTraceEntry>>({})
  const [nodeStatuses, setNodeStatuses] = useState<Record<string, NodeRuntimeStatus>>({})

  const [serviceName, setServiceName] = useState(SCENARIOS[0].service)
  const [incidentText, setIncidentText] = useState(SCENARIOS[0].incident)
  const [simulateTimeout, setSimulateTimeout] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [savingGraph, setSavingGraph] = useState(false)

  const [approvalOpen, setApprovalOpen] = useState(false)
  const [approving, setApproving] = useState(false)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const liveAnnounceRef = useRef<HTMLDivElement>(null)
  const unsubRef = useRef<(() => void) | null>(null)

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])

  const notify = useCallback(
    (message: string) => {
      if (approvalOpen) return
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      setToasts((prev) => [...prev.slice(-2), { id, message }])
      const docWithNotify = document as Document & { ariaNotify?: (text: string) => void }
      if (typeof docWithNotify.ariaNotify === 'function') {
        docWithNotify.ariaNotify(message)
      } else if (liveAnnounceRef.current) {
        liveAnnounceRef.current.textContent = message
      }
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, 4500)
    },
    [approvalOpen],
  )

  const syncGraphToFlow = useCallback(
    (wf: WorkflowRecord, statuses: Record<string, NodeRuntimeStatus>, traces: Record<string, NodeTraceEntry>) => {
      setNodes(
        wf.graph.nodes.map((n) => ({
          id: n.id,
          type: 'workflowNode',
          position: n.position,
          data: {
            label: n.label,
            kind: n.kind,
            description: String(n.config.description || ''),
            runtimeStatus: statuses[n.id] || 'idle',
            latencyMs: traces[n.id]?.latency_ms,
            tokens: traces[n.id]?.tokens,
            summary: traces[n.id]?.summary,
          } satisfies WorkflowNodeData,
        })),
      )
      setEdges(
        wf.graph.edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.label || undefined,
          animated: statuses[e.source] === 'running' || statuses[e.target] === 'running',
          style: { stroke: '#9aa4b2', strokeWidth: 1.5 },
          labelStyle: { fontSize: 11, fill: '#697586', fontWeight: 500 },
        })),
      )
    },
    [setNodes, setEdges],
  )

  const refreshRuns = useCallback(async () => {
    const list = await api.listRuns()
    setRuns(list)
    return list
  }, [])

  const attachRunStream = useCallback(
    (runId: string) => {
      unsubRef.current?.()
      setEvents([])
      setNodeStatuses({})
      setNodeTraces({})
      let maxSeq = 0

      unsubRef.current = subscribeRunEvents(runId, 0, (env) => {
        if (env.seq <= maxSeq) return
        maxSeq = env.seq
        setEvents((prev) => [...prev, env])

        const evType = env.event.type
        if (evType === 'STEP_STARTED' && env.nodeId) {
          setNodeStatuses((prev) => ({ ...prev, [env.nodeId!]: 'running' }))
        } else if (evType === 'STATE_DELTA' && Array.isArray(env.event.delta)) {
          for (const op of env.event.delta as Array<{ path?: string; value?: NodeTraceEntry }>) {
            if (op.path?.startsWith('/nodes/') && op.value) {
              const nid = op.value.node_id
              setNodeTraces((prev) => ({ ...prev, [nid]: op.value! }))
              setNodeStatuses((prev) => ({ ...prev, [nid]: op.value!.status }))
            }
          }
        } else if (evType === 'CUSTOM' && env.event.name === 'HITL_APPROVAL_REQUIRED') {
          setNodeStatuses((prev) => ({ ...prev, approval_gate: 'waiting' }))
          void (async () => {
            const latest = await api.getRun(runId)
            setActiveRun(latest)
            setApprovalOpen(true)
            const cps = await api.listCheckpoints(runId)
            setCheckpoints(cps)
            await refreshRuns()
          })()
        } else if (evType === 'RUN_FINISHED' || evType === 'RUN_ERROR') {
          void (async () => {
            const latest = await api.getRun(runId)
            setActiveRun(latest)
            const cps = await api.listCheckpoints(runId)
            setCheckpoints(cps)
            await refreshRuns()
          })()
        }
      })
    },
    [refreshRuns],
  )

  const selectRun = useCallback(
    async (run: RunRecord) => {
      setActiveRun(run)
      attachRunStream(run.run_id)
      const cps = await api.listCheckpoints(run.run_id)
      setCheckpoints(cps)
      if (run.status === 'waiting_approval' && run.pending_approval) {
        setApprovalOpen(true)
      }
    },
    [attachRunStream],
  )

  useEffect(() => {
    void (async () => {
      try {
        const [h, wfs, runList] = await Promise.all([
          api.health(),
          api.listWorkflows(),
          api.listRuns(),
        ])
        setHealth(h)
        setRuns(runList)
        if (wfs.length > 0) {
          setWorkflow(wfs[0])
          syncGraphToFlow(wfs[0], {}, {})
        }
        // 页面刷新或后端重启后，自动恢复最近一次仍在等待审批的任务
        const waiting = runList.find((r) => r.status === 'waiting_approval')
        if (waiting) {
          await selectRun(waiting)
          notify(`已从持久化 Checkpoint 自动恢复挂起任务 ${waiting.run_id}`)
        } else if (runList.length > 0) {
          await selectRun(runList[0])
        }
      } catch (err) {
        notify(`连接后端失败，请先启动 FastAPI 服务：${(err as Error).message}`)
      }
    })()

    return () => {
      unsubRef.current?.()
    }
  }, [syncGraphToFlow, selectRun, notify])

  useEffect(() => {
    if (!workflow) return
    setNodes((nds) =>
      nds.map((n) => ({
        ...n,
        data: {
          ...(n.data as WorkflowNodeData),
          runtimeStatus: nodeStatuses[n.id] || 'idle',
          latencyMs: nodeTraces[n.id]?.latency_ms,
          tokens: nodeTraces[n.id]?.tokens,
          summary: nodeTraces[n.id]?.summary,
        },
      })),
    )
    setEdges((eds) =>
      eds.map((e) => ({
        ...e,
        animated: nodeStatuses[e.source] === 'running' || nodeStatuses[e.target] === 'running',
      })),
    )
  }, [nodeStatuses, nodeTraces, workflow, setNodes, setEdges])

  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((eds) => addEdge({ ...connection, style: { stroke: '#9aa4b2', strokeWidth: 1.5 } }, eds))
    },
    [setEdges],
  )

  const handleSaveGraph = async () => {
    if (!workflow) return
    setSavingGraph(true)
    try {
      const updated = await api.saveWorkflow({
        id: workflow.id,
        name: workflow.name,
        description: workflow.description,
        graph: {
          nodes: workflow.graph.nodes.map((orig) => {
            const live = nodes.find((n) => n.id === orig.id)
            return live ? { ...orig, position: live.position } : orig
          }),
          edges: edges.map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            label: typeof e.label === 'string' ? e.label : undefined,
          })),
        },
      })
      setWorkflow(updated)
      notify(`已保存不可变工作流版本 v${updated.version}`)
    } catch (err) {
      notify(`保存工作流失败：${(err as Error).message}`)
    } finally {
      setSavingGraph(false)
    }
  }

  const handleLaunchRun = async () => {
    if (!workflow || !incidentText.trim()) return
    setLaunching(true)
    try {
      const run = await api.createRun({
        workflow_id: workflow.id,
        incident_text: incidentText.trim(),
        service_name: serviceName.trim(),
        simulate_primary_timeout: simulateTimeout,
      })
      await refreshRuns()
      await selectRun(run)
      notify(`已启动运行 ${run.run_id}（AG-UI 事件流已连接）`)
    } catch (err) {
      notify(`启动失败：${(err as Error).message}`)
    } finally {
      setLaunching(false)
    }
  }

  const handleApproveSubmit = async (payload: {
    decision: 'approve' | 'reject'
    idempotency_key: string
    comment: string
    override_target_version?: string
  }) => {
    if (!activeRun) return
    setApproving(true)
    try {
      const res = await api.approveRun(activeRun.run_id, payload)
      setApprovalOpen(false)
      await refreshRuns()
      notify(
        res.status === 'idempotent_duplicate'
          ? res.message || '命中审批幂等键，已忽略重复提交'
          : `审批已提交（${payload.decision}），工作流正从 Checkpoint 断点恢复`,
      )
    } catch (err) {
      notify(`审批提交失败：${(err as Error).message}`)
    } finally {
      setApproving(false)
    }
  }

  const handleFork = async (payload: {
    checkpoint_id: string
    node_id: string
    prompt_override?: string
    simulate_primary_timeout?: boolean
  }) => {
    if (!activeRun) return
    const forked = await api.forkRun(activeRun.run_id, payload)
    await refreshRuns()
    await selectRun(forked)
    notify(`Time-Travel 分叉已创建：${forked.run_id}（源节点 ${payload.node_id}）`)
  }

  const selectedNodeLabel = useMemo(() => {
    if (!selectedNodeId || !workflow) return ''
    return workflow.graph.nodes.find((n) => n.id === selectedNodeId)?.label || selectedNodeId
  }, [selectedNodeId, workflow])

  return (
    <div className="h-full flex flex-col">
      {/* Top Operation Bar */}
      <header
        className="h-13 px-4 flex items-center justify-between gap-4 shrink-0"
        style={{ background: 'var(--surface)', borderBottom: '1px solid var(--line)' }}
      >
        <div className="flex items-center gap-5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center"
              style={{ background: 'var(--ink)', color: '#fff' }}
            >
              <GitBranch size={15} strokeWidth={2} />
            </div>
            <span className="font-semibold text-[15px] tracking-tight">RelayFlow</span>
            {workflow && (
              <span
                className="px-2 py-0.5 rounded-md mono text-[11px]"
                style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
              >
                v{workflow.version}
              </span>
            )}
          </div>

          <nav aria-label="主视图切换" className="flex items-center gap-1">
            {(
              [
                { key: 'canvas', label: '工作流画布', Icon: Activity },
                { key: 'mcp', label: 'MCP 安全沙盒', Icon: Terminal },
                { key: 'eval', label: 'Eval 消融评测', Icon: BarChart3 },
              ] as const
            ).map(({ key, label, Icon }) => {
              const active = tab === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-medium cursor-pointer border-0 transition-colors"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--ink-secondary)',
                  }}
                >
                  <Icon size={14} strokeWidth={1.75} />
                  {label}
                </button>
              )
            })}
          </nav>
        </div>

        <div className="hidden md:flex items-center gap-2 text-[11.5px] mono">
          {health ? (
            <>
              <span
                className="px-2.5 py-1 rounded-full"
                style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
              >
                {health.demo_mode === 'live' ? `LIVE · ${health.primary_model}` : 'REPLAY 零Key真跑'}
              </span>
              <span
                className="px-2.5 py-1 rounded-full"
                style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}
              >
                CP: {health.checkpoint_backend}
              </span>
              <span
                className="px-2.5 py-1 rounded-full"
                style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}
              >
                {health.protocol}
              </span>
            </>
          ) : (
            <span
              className="px-2.5 py-1 rounded-full"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              后端未连接 (8000)
            </span>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 overflow-auto">
        {tab === 'canvas' && (
          <div className="h-full grid grid-cols-1 lg:grid-cols-12 min-h-[600px]">
            {/* Left Control & Run History Sidebar */}
            <aside
              className="lg:col-span-3 p-4 overflow-y-auto flex flex-col gap-4"
              style={{ background: 'var(--surface-subtle)', borderRight: '1px solid var(--line)' }}
            >
              <section
                className="p-3.5 rounded-xl space-y-3"
                style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold">发起排障任务</span>
                  <span className="text-[11px] mono" style={{ color: 'var(--muted)' }}>
                    AG-UI SSE
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {SCENARIOS.map((sc) => (
                    <button
                      key={sc.label}
                      type="button"
                      onClick={() => {
                        setServiceName(sc.service)
                        setIncidentText(sc.incident)
                        setSimulateTimeout(sc.simulateTimeout)
                      }}
                      className="px-2 py-1 rounded-md text-[11.5px] cursor-pointer text-left"
                      style={{
                        border: '1px solid var(--line)',
                        background: 'var(--bg)',
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>

                <label className="block">
                  <span className="text-[12px] font-medium block mb-1" style={{ color: 'var(--ink-secondary)' }}>
                    目标服务名
                  </span>
                  <input
                    type="text"
                    value={serviceName}
                    onChange={(e) => setServiceName(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg mono text-[12.5px]"
                    style={{ border: '1px solid var(--line)', background: 'var(--bg)' }}
                  />
                </label>

                <label className="block">
                  <span className="text-[12px] font-medium block mb-1" style={{ color: 'var(--ink-secondary)' }}>
                    故障工单描述
                  </span>
                  <textarea
                    rows={3}
                    value={incidentText}
                    onChange={(e) => setIncidentText(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-[12.5px]"
                    style={{ border: '1px solid var(--line)', background: 'var(--bg)' }}
                  />
                </label>

                <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={simulateTimeout}
                    onChange={(e) => setSimulateTimeout(e.target.checked)}
                  />
                  <span>模拟主模型超时，演示 Gateway 自动降级</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={launching}
                    onClick={() => void handleLaunchRun()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[13px] font-medium cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' }}
                  >
                    <Play size={14} />
                    {launching ? '启动中...' : '运行工作流'}
                  </button>
                  <button
                    type="button"
                    disabled={savingGraph}
                    onClick={() => void handleSaveGraph()}
                    title="保存画布布局为新版本号"
                    className="inline-flex items-center justify-center p-2 rounded-lg cursor-pointer disabled:opacity-50"
                    style={{ border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)' }}
                  >
                    <Save size={15} />
                  </button>
                </div>
              </section>

              {/* Run History & Resume List */}
              <section className="space-y-2 flex-1 min-h-0">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold inline-flex items-center gap-1.5" style={{ color: 'var(--ink-secondary)' }}>
                    <History size={13} />
                    运行历史与断点恢复（{runs.length}）
                  </span>
                  <button
                    type="button"
                    onClick={() => void refreshRuns()}
                    aria-label="刷新运行历史"
                    className="p-1 rounded border-0 bg-transparent cursor-pointer"
                    style={{ color: 'var(--muted)' }}
                  >
                    <RefreshCw size={13} />
                  </button>
                </div>

                <div className="space-y-1.5">
                  {runs.map((r) => {
                    const st = runStatusMeta(r.status)
                    const active = activeRun?.run_id === r.run_id
                    return (
                      <button
                        key={r.run_id}
                        type="button"
                        onClick={() => void selectRun(r)}
                        className="w-full text-left p-2.5 rounded-lg cursor-pointer transition-colors"
                        style={{
                          background: active ? 'var(--surface)' : 'transparent',
                          border: `1px solid ${active ? 'var(--accent)' : 'var(--line)'}`,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="mono text-[11.5px] font-semibold">{r.run_id}</span>
                          <span
                            className="px-2 py-0.5 rounded-full text-[10.5px] font-medium"
                            style={{ background: st.bg, color: st.color }}
                          >
                            {st.label}
                          </span>
                        </div>
                        <div className="text-[12px] mt-1 truncate" style={{ color: 'var(--ink-secondary)' }}>
                          {r.service_name} · {r.incident_text}
                        </div>
                        <div className="flex items-center justify-between mt-1 text-[11px] mono" style={{ color: 'var(--muted)' }}>
                          <span>{r.parent_run_id ? `Fork ⇐ ${r.parent_run_id}` : `v${r.workflow_version}`}</span>
                          <span>{r.total_tokens} tok</span>
                        </div>
                      </button>
                    )
                  })}
                  {runs.length === 0 && (
                    <div className="text-[12px] p-3 rounded-lg" style={{ background: 'var(--surface)', color: 'var(--muted)', border: '1px dashed var(--line)' }}>
                      暂无运行记录。选择上方预置场景并点击「运行工作流」即可观察实时节点高亮。
                    </div>
                  )}
                </div>
              </section>
            </aside>

            {/* Right Interactive DAG Canvas + Active Run Banner */}
            <section className="lg:col-span-9 flex flex-col min-h-0 relative">
              {activeRun && (
                <div
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0 text-[12.5px]"
                  style={{ background: 'var(--surface)', borderBottom: '1px solid var(--line)' }}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="mono font-semibold">{activeRun.run_id}</span>
                    <span
                      className="px-2 py-0.5 rounded-full text-[11.5px] font-medium"
                      style={{
                        background: runStatusMeta(activeRun.status).bg,
                        color: runStatusMeta(activeRun.status).color,
                      }}
                    >
                      {runStatusMeta(activeRun.status).label}
                    </span>
                    <span className="mono" style={{ color: 'var(--muted)' }}>
                      事件 {events.length} · CP {checkpoints.length} · {activeRun.total_tokens} tok
                    </span>
                    {activeRun.fallback_triggered && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                        style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                      >
                        <Zap size={12} /> 已触发网关降级
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {activeRun.status === 'waiting_approval' && activeRun.pending_approval && (
                      <button
                        type="button"
                        onClick={() => setApprovalOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium cursor-pointer"
                        style={{ background: 'var(--warn)', color: '#fff', border: '1px solid var(--warn)' }}
                      >
                        <ShieldAlert size={14} />
                        打开人工审批弹窗
                      </button>
                    )}
                    {activeRun.status === 'succeeded' && activeRun.result?.final_report && (
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg mono text-[11.5px]"
                        style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                      >
                        <CheckCircle2 size={13} />
                        结论: {String(activeRun.result.final_report.outcome || 'DONE')}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-[460px]">
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onNodeClick={(_, node) => setSelectedNodeId(node.id)}
                  fitView
                  fitViewOptions={{ padding: 0.22 }}
                >
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#d6dce3" />
                  <Controls />
                  <MiniMap pannable zoomable nodeColor="#cbd5e1" />
                </ReactFlow>
              </div>

              <div
                className="px-4 py-2 text-[12px] flex items-center justify-between shrink-0"
                style={{ background: 'var(--surface)', borderTop: '1px solid var(--line)', color: 'var(--muted)' }}
              >
                <span>提示：点击画布上任意节点可打开非阻塞 Trace 检视抽屉，并发起 Time-Travel 分叉重跑。</span>
                <span className="mono">Drag to arrange · Click node to inspect</span>
              </div>
            </section>
          </div>
        )}

        {tab === 'mcp' && <McpSandbox onNotify={notify} />}
        {tab === 'eval' && <EvalDashboard workflowId={workflow?.id || 'wf-incident-triage'} onNotify={notify} />}
      </main>

      {/* Native <dialog> HITL Approval Modal */}
      <ApprovalDialog
        open={approvalOpen}
        approval={activeRun?.pending_approval || null}
        submitting={approving}
        onClose={() => setApprovalOpen(false)}
        onSubmit={handleApproveSubmit}
      />

      {/* Non-modal <dialog popover="manual"> Node Trace & Time-Travel Inspector */}
      <TracePopover
        open={selectedNodeId !== null}
        nodeId={selectedNodeId}
        nodeLabel={selectedNodeLabel}
        trace={selectedNodeId ? nodeTraces[selectedNodeId] || null : null}
        events={events}
        checkpoints={checkpoints}
        canFork={Boolean(activeRun && checkpoints.length > 0)}
        onClose={() => setSelectedNodeId(null)}
        onFork={handleFork}
      />

      {/* Accessible Toast Region + ARIA Live Fallback */}
      <div role="region" aria-label="系统通知" className="rf-toast-stack">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="rf-toast flex items-center justify-between gap-3 text-[12.5px]"
            style={{ display: 'flex' }}
          >
            <span>{t.message}</span>
            <button
              type="button"
              aria-label="关闭通知"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="p-0.5 border-0 bg-transparent cursor-pointer"
              style={{ color: 'var(--muted)' }}
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
      <div ref={liveAnnounceRef} aria-live="polite" className="sr-only" />
    </div>
  )
}
