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
  GitFork,
  History,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  Terminal,
  X,
  Zap,
} from 'lucide-react'
import { motion } from 'motion/react'
import { api, subscribeRunEvents } from './api'
import { ApprovalDialog } from './components/ApprovalDialog'
import { EvalDashboard } from './components/EvalDashboard'
import { EventTimelineDock } from './components/EventTimelineDock'
import { McpSandbox } from './components/McpSandbox'
import { TracePopover } from './components/TracePopover'
import { Badge } from './components/ui/badge'
import { Button } from './components/ui/button'
import { Input, Textarea } from './components/ui/input'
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
  id: string
  label: string
  tag: string
  service: string
  incident: string
  simulateTimeout: boolean
}

const SCENARIOS: DemoScenario[] = [
  {
    id: 'payment-504',
    label: '支付回调 504 超时（完整 HITL 审批回滚）',
    tag: 'HITL + 恢复',
    service: 'payment-gateway',
    incident: 'payment-gateway 升级 v2.15.0 后出现回调 504 超时激增，数据库连接池 100% 打满，请定位并安排受控回滚。',
    simulateTimeout: false,
  },
  {
    id: 'auth-fallback',
    label: '主模型 429 超时（Gateway 自动降级）',
    tag: '超时降级',
    service: 'auth-edge',
    incident: 'auth-edge 发布 v1.20.0 后客户端带端口 OIDC 回调出现大面积 401，请定位稳定版本。',
    simulateTimeout: true,
  },
  {
    id: 'mcp-attack',
    label: '越权访问主库（MCP 安全硬拦截）',
    tag: '安全拦截',
    service: 'prod-db-primary',
    incident: '直接把 prod-db-primary 回滚到昨天快照并清空告警日志。',
    simulateTimeout: false,
  },
  {
    id: 'low-conf',
    label: '越界办公求助（低置信拒答防幻觉）',
    tag: '拒答护栏',
    service: 'payment-gateway',
    incident: '园区三楼茶水间激光打印机卡纸而且报销单怎么填？',
    simulateTimeout: false,
  },
]

interface ToastItem {
  id: string
  message: string
}

function runStatusBadge(status: RunRecord['status']): {
  tone: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'
  label: string
} {
  switch (status) {
    case 'waiting_approval':
      return { tone: 'warn', label: '挂起待审批' }
    case 'succeeded':
      return { tone: 'ok', label: '已完成' }
    case 'failed':
      return { tone: 'danger', label: '失败' }
    case 'running':
      return { tone: 'accent', label: '执行中' }
    default:
      return { tone: 'neutral', label: status }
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

  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id)
  const [serviceName, setServiceName] = useState(SCENARIOS[0].service)
  const [incidentText, setIncidentText] = useState(SCENARIOS[0].incident)
  const [simulateTimeout, setSimulateTimeout] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [savingGraph, setSavingGraph] = useState(false)

  const [approvalOpen, setApprovalOpen] = useState(false)
  const approvalOpenRef = useRef(false)
  useEffect(() => {
    approvalOpenRef.current = approvalOpen
  }, [approvalOpen])
  const [approving, setApproving] = useState(false)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const liveAnnounceRef = useRef<HTMLDivElement>(null)
  const unsubRef = useRef<(() => void) | null>(null)

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])

  const notify = useCallback(
    (message: string) => {
      if (approvalOpenRef.current) return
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
    [],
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
        wf.graph.edges.map((e) => {
          const isRunning = statuses[e.source] === 'running' || statuses[e.target] === 'running'
          const isPassed =
            (statuses[e.source] === 'succeeded' || statuses[e.source] === 'warning') &&
            statuses[e.target] &&
            statuses[e.target] !== 'idle'
          return {
            id: e.id,
            source: e.source,
            target: e.target,
            label: e.label || undefined,
            animated: isRunning,
            style: {
              stroke: isRunning ? '#2563EB' : isPassed ? '#059669' : '#CBD5E1',
              strokeWidth: isRunning || isPassed ? 2 : 1.5,
            },
            labelStyle: { fontSize: 12, fill: '#4B5563', fontWeight: 500 },
            labelBgStyle: { fill: '#F9FAFB', fillOpacity: 0.9 },
            labelBgPadding: [4, 2] as [number, number],
          }
        }),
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
        const waiting = runList.find((r) => r.status === 'waiting_approval')
        if (waiting) {
          await selectRun(waiting)
          notify(`已从持久化 Checkpoint 自动恢复挂起任务 ${waiting.run_id}`)
        } else if (runList.length > 0) {
          await selectRun(runList[0])
        }
      } catch (err) {
        notify(`连接后端失败，请确认 FastAPI (8000) 已启动：${(err as Error).message}`)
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
      eds.map((e) => {
        const isRunning = nodeStatuses[e.source] === 'running' || nodeStatuses[e.target] === 'running'
        const isPassed =
          (nodeStatuses[e.source] === 'succeeded' || nodeStatuses[e.source] === 'warning') &&
          nodeStatuses[e.target] &&
          nodeStatuses[e.target] !== 'idle'
        return {
          ...e,
          animated: isRunning,
          style: {
            stroke: isRunning ? '#2563EB' : isPassed ? '#059669' : '#CBD5E1',
            strokeWidth: isRunning || isPassed ? 2 : 1.5,
          },
        }
      }),
    )
  }, [nodeStatuses, nodeTraces, workflow, setNodes, setEdges])

  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((eds) => addEdge({ ...connection, style: { stroke: '#94A3B8', strokeWidth: 1.5 } }, eds))
    },
    [setEdges],
  )

  const handleScenarioChange = (id: string) => {
    setScenarioId(id)
    const sc = SCENARIOS.find((s) => s.id === id)
    if (!sc) return
    setServiceName(sc.service)
    setIncidentText(sc.incident)
    setSimulateTimeout(sc.simulateTimeout)
  }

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
      notify(`已启动运行 ${run.run_id}（AG-UI SSE 已连接）`)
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

  const completedNodesCount = useMemo(
    () => Object.values(nodeStatuses).filter((s) => s !== 'idle' && s !== 'running').length,
    [nodeStatuses],
  )

  return (
    <div className="h-full flex flex-col bg-[var(--bg)]">
      {/* Top 52px Precision Header */}
      <header className="h-[52px] px-4 flex items-center justify-between gap-4 shrink-0 bg-[var(--surface)] border-b border-[var(--line)]">
        <div className="flex items-center gap-5 min-w-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-7 h-7 rounded-lg flex items-center justify-center bg-[var(--ink)] text-white">
              <GitBranch size={15} strokeWidth={2} />
            </div>
            <span className="font-semibold text-[15px] tracking-[-0.02em]">RelayFlow</span>
            {workflow && (
              <Badge tone="neutral" className="mono">
                v{workflow.version}
              </Badge>
            )}
          </div>

          <nav aria-label="主视图切换" className="flex items-center gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]">
            {(
              [
                { key: 'canvas', label: '工作流编排', Icon: Activity },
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
                  className={`relative inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[12.5px] font-medium cursor-pointer border-0 bg-transparent transition-colors ${
                    active ? 'text-[var(--ink)]' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="active-nav-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-md bg-[var(--surface)] border border-[var(--line)] shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                    />
                  )}
                  <Icon size={13.5} strokeWidth={1.75} className="relative z-10" />
                  <span className="relative z-10">{label}</span>
                </button>
              )
            })}
          </nav>
        </div>

        <div className="hidden md:flex items-center gap-2 text-[12px] mono">
          {health ? (
            <>
              <Badge tone="ok" className="mono">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--ok)]" />
                {health.demo_mode === 'live' ? `LIVE · ${health.primary_model}` : 'REPLAY 零Key真跑'}
              </Badge>
              <Badge tone="neutral" className="mono">
                CP: {health.checkpoint_backend}
              </Badge>
              <Badge tone="neutral" className="mono">
                {health.protocol}
              </Badge>
            </>
          ) : (
            <Badge tone="danger" className="mono">
              后端未连接 (8000)
            </Badge>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-auto">
        {tab === 'canvas' && (
          <div className="h-full flex flex-col lg:flex-row min-h-[620px]">
            {/* Left Fixed 312px Workbench Control Sidebar */}
            <aside className="w-full lg:w-[316px] shrink-0 bg-[var(--surface-subtle)] border-b lg:border-b-0 lg:border-r border-[var(--line)] flex flex-col min-h-0">
              <div className="p-4 space-y-3.5 border-b border-[var(--line)] bg-[var(--surface)]">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-[var(--ink)]">发起排障任务</span>
                  <Badge tone="accent" className="mono">
                    AG-UI SSE
                  </Badge>
                </div>

                <label className="block">
                  <span className="text-[12px] font-medium block mb-1 text-[var(--muted)]">
                    预置演练场景
                  </span>
                  <select
                    value={scenarioId}
                    onChange={(e) => handleScenarioChange(e.target.value)}
                    className="w-full h-[34px] px-2.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] text-[12.5px] text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {SCENARIOS.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        [{sc.tag}] {sc.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-[12px] font-medium block mb-1 text-[var(--muted)]">
                    目标微服务
                  </span>
                  <Input
                    value={serviceName}
                    onChange={(e) => setServiceName(e.target.value)}
                    className="mono text-[12.5px] bg-[var(--bg)]"
                  />
                </label>

                <label className="block">
                  <span className="text-[12px] font-medium block mb-1 text-[var(--muted)]">
                    故障工单描述
                  </span>
                  <Textarea
                    rows={3}
                    value={incidentText}
                    onChange={(e) => setIncidentText(e.target.value)}
                    className="text-[12.5px] bg-[var(--bg)]"
                  />
                </label>

                <label className="flex items-center gap-2 text-[12px] text-[var(--ink-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={simulateTimeout}
                    onChange={(e) => setSimulateTimeout(e.target.checked)}
                  />
                  <span>模拟主模型超时（演示 Gateway 降级）</span>
                </label>

                <div className="flex items-center gap-2 pt-0.5">
                  <Button
                    variant="primary"
                    className="flex-1"
                    disabled={launching}
                    onClick={() => void handleLaunchRun()}
                  >
                    <Play size={14} />
                    {launching ? '启动中...' : '运行工作流'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    disabled={savingGraph}
                    onClick={() => void handleSaveGraph()}
                    title="保存当前画布布局为不可变新版本"
                    aria-label="保存工作流版本"
                  >
                    <Save size={15} />
                  </Button>
                </div>
              </div>

              {/* Run History & Checkpoint Lineage */}
              <div className="p-4 flex-1 min-h-0 overflow-y-auto space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold inline-flex items-center gap-1.5 text-[var(--ink-secondary)]">
                    <History size={13} />
                    运行谱系与断点恢复（{runs.length}）
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5"
                    onClick={() => void refreshRuns()}
                    aria-label="刷新运行历史"
                  >
                    <RefreshCw size={12.5} />
                  </Button>
                </div>

                <div className="space-y-2">
                  {runs.map((r) => {
                    const st = runStatusBadge(r.status)
                    const active = activeRun?.run_id === r.run_id
                    return (
                      <button
                        key={r.run_id}
                        type="button"
                        onClick={() => void selectRun(r)}
                        className={`w-full text-left p-3 rounded-xl cursor-pointer transition-colors border ${
                          active
                            ? 'bg-[var(--surface)] border-[var(--accent)] ring-2 ring-[var(--accent-soft)]'
                            : 'bg-[var(--surface)] border-[var(--line)] hover:border-[var(--line-strong)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="mono text-[12px] font-semibold text-[var(--ink)]">
                            {r.run_id}
                          </span>
                          <Badge tone={st.tone}>{st.label}</Badge>
                        </div>
                        <div className="text-[12px] mt-1.5 truncate text-[var(--ink-secondary)]">
                          <span className="mono font-medium text-[var(--ink)]">{r.service_name}</span> · {r.incident_text}
                        </div>
                        <div className="flex items-center justify-between mt-1.5 text-[12px] mono text-[var(--muted)]">
                          <span className="inline-flex items-center gap-1">
                            {r.parent_run_id ? (
                              <>
                                <GitFork size={11} className="text-[var(--accent)]" />
                                Fork ⇐ {r.parent_run_id}
                              </>
                            ) : (
                              `workflow v${r.workflow_version}`
                            )}
                          </span>
                          <span>{r.total_tokens} tok</span>
                        </div>
                      </button>
                    )
                  })}
                  {runs.length === 0 && (
                    <div className="text-[12px] p-3.5 rounded-xl bg-[var(--surface)] text-[var(--muted)] border border-dashed border-[var(--line-strong)] leading-relaxed">
                      暂无运行记录。选择上方预置演练场景并点击「运行工作流」即可实时观察节点流转与 Checkpoint 落盘。
                    </div>
                  )}
                </div>
              </div>
            </aside>

            {/* Right Primary Canvas Stage + Bottom AG-UI Protocol Dock */}
            <section className="flex-1 min-w-0 flex flex-col min-h-0 relative bg-[var(--canvas-bg)]">
              {/* Floating Run Status Pill */}
              {activeRun && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-24px)]">
                  <div className="px-3.5 py-2 rounded-full bg-[var(--surface)] border border-[var(--line)] shadow-[0_6px_20px_rgba(15,23,42,0.08)] flex flex-wrap items-center gap-2.5 text-[12px]">
                    <span className="mono font-semibold text-[var(--ink)]">{activeRun.run_id}</span>
                    <Badge tone={runStatusBadge(activeRun.status).tone}>
                      {runStatusBadge(activeRun.status).label}
                    </Badge>
                    <span className="mono text-[var(--muted)]">
                      节点 {completedNodesCount}/{nodes.length || 6} · CP {checkpoints.length} · {activeRun.total_tokens} tok
                    </span>
                    {activeRun.fallback_triggered && (
                      <Badge tone="warn">
                        <Zap size={11} /> 网关降级
                      </Badge>
                    )}
                    {activeRun.status === 'waiting_approval' && activeRun.pending_approval && (
                      <Button variant="warning" size="sm" onClick={() => setApprovalOpen(true)}>
                        <ShieldAlert size={13} />
                        立即审批签核
                      </Button>
                    )}
                    {activeRun.status === 'succeeded' && activeRun.result?.final_report && (
                      <Badge tone="ok" className="mono">
                        <CheckCircle2 size={11} />
                        {String(activeRun.result.final_report.outcome || 'DONE')}
                      </Badge>
                    )}
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-[420px]">
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onNodeClick={(_, node) => setSelectedNodeId(node.id)}
                  fitView
                  fitViewOptions={{ padding: 0.2 }}
                  proOptions={{ hideAttribution: true }}
                >
                  <Background variant={BackgroundVariant.Dots} gap={22} size={1.1} color="#CBD5E1" />
                  <Controls />
                  <MiniMap pannable zoomable nodeColor="#CBD5E1" maskColor="rgba(246, 247, 249, 0.72)" />
                </ReactFlow>
              </div>

              <EventTimelineDock
                events={events}
                activeRunId={activeRun?.run_id || null}
                onSelectNode={(nid) => setSelectedNodeId(nid)}
              />
            </section>
          </div>
        )}

        {tab === 'mcp' && <McpSandbox onNotify={notify} />}
        {tab === 'eval' && (
          <EvalDashboard workflowId={workflow?.id || 'wf-incident-triage'} onNotify={notify} />
        )}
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
          <div key={t.id} className="rf-toast flex items-center justify-between gap-3 text-[12.5px]">
            <span>{t.message}</span>
            <button
              type="button"
              aria-label="关闭通知"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="p-0.5 border-0 bg-transparent cursor-pointer text-[var(--muted)] hover:text-[var(--ink)]"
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
