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
  Camera,
  CheckCircle2,
  Download,
  GitBranch,
  GitCompare,
  GitFork,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Undo2,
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
import {
  WorkflowNodeCard,
  type NodeParamRow,
  type WorkflowNodeData,
} from './components/WorkflowNodeCard'
import type {
  AGUIEnvelope,
  CheckpointItem,
  HealthInfo,
  HostCallLogItem,
  NodeRuntimeStatus,
  NodeTraceEntry,
  ReplaySnapshotItem,
  RunDiffResult,
  RunRecord,
  WorkflowNodeDef,
  WorkflowRecord,
} from './types'

const nodeTypes = { workflowNode: WorkflowNodeCard }

type TabKey = 'canvas' | 'mcp' | 'eval'
type SidebarHistoryTab = 'runs' | 'snapshots'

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
    tag: 'HITL + Undo',
    service: 'payment-gateway',
    incident:
      'payment-gateway 升级 v2.15.0 后出现回调 504 超时激增，数据库连接池 100% 打满，请定位并安排受控回滚。',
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
    case 'cancelled':
      return { tone: 'warn', label: '已过期/取消' }
    case 'running':
      return { tone: 'accent', label: '执行中' }
    default:
      return { tone: 'neutral', label: status }
  }
}

function buildNodeParams(
  node: WorkflowNodeDef,
  trace?: NodeTraceEntry,
  activeService?: string,
): NodeParamRow[] {
  const out = (trace?.output || {}) as Record<string, unknown>
  if (node.id === 'hybrid_retriever') {
    const conf = typeof out.max_confidence === 'number' ? out.max_confidence.toFixed(3) : 'min 0.28'
    return [
      { key: 'fusion', value: `BM25 + Vec · RRF(${String(node.config.rrf_k ?? 60)})` },
      {
        key: 'confidence',
        value: conf,
        tone: out.low_confidence ? 'warn' : typeof out.max_confidence === 'number' ? 'ok' : 'neutral',
      },
    ]
  }
  if (node.id === 'mcp_diagnostics') {
    const red = ((out.redaction_report as Record<string, unknown> | undefined)?.total_redactions as number) || 0
    return [
      { key: 'tool', value: `${String(node.config.tool_name || 'query_service_metrics')} [read]` },
      {
        key: 'target',
        value: String(out.service_name || activeService || 'whitelist'),
        tone: out.status === 'POLICY_DENIED' ? 'danger' : 'accent',
      },
      ...(red > 0 ? [{ key: 's2c_guard', value: `REDACTED ${red} secrets`, tone: 'ok' as const }] : []),
    ]
  }
  if (node.id === 'llm_planner') {
    return [
      {
        key: 'model',
        value: String(out.model_used || 'primary → fallback'),
        tone: out.fallback_triggered ? 'warn' : 'accent',
      },
      {
        key: 'proposal',
        value: out.recommended_version ? `rollback → ${String(out.recommended_version)}` : 'advisory / abstain',
        tone: out.recommended_version ? 'ok' : 'neutral',
      },
    ]
  }
  if (node.id === 'approval_gate') {
    const dec = out.decision ? String(out.decision).toUpperCase() : 'TTL 300s · 3-state'
    return [
      { key: 'mode', value: 'APPROVE / OVERRIDE / REJECT' },
      {
        key: 'verdict',
        value: dec,
        tone: dec === 'APPROVE' || dec === 'OVERRIDE' ? 'ok' : dec === 'REJECT' ? 'warn' : 'neutral',
      },
    ]
  }
  if (node.id === 'mcp_execute_rollback') {
    return [
      { key: 'contract', value: 'ops.config.rollback.v1 [write]' },
      {
        key: 'result',
        value: out.rolled_back_to
          ? `→ ${String(out.rolled_back_to)} (Undoable)`
          : out.status === 'POLICY_DENIED'
            ? 'POLICY_DENIED'
            : 'idempotent write',
        tone: out.status === 'POLICY_DENIED' ? 'danger' : out.rolled_back_to ? 'ok' : 'neutral',
      },
    ]
  }
  const grounding = out.grounding_audit as { status?: string; verified_against_ledger?: string[] } | undefined
  return [
    {
      key: 'grounding',
      value: grounding?.status || 'ledger citation check',
      tone: grounding?.status === 'DEMOTED_UNCITED' ? 'warn' : grounding ? 'ok' : 'neutral',
    },
    {
      key: 'outcome',
      value: String(out.outcome || 'evidence bundle'),
      tone: out.outcome ? 'accent' : 'neutral',
    },
  ]
}

export default function App() {
  const [tab, setTab] = useState<TabKey>('canvas')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [historyTab, setHistoryTab] = useState<SidebarHistoryTab>('runs')

  const [health, setHealth] = useState<HealthInfo | null>(null)
  const [workflow, setWorkflow] = useState<WorkflowRecord | null>(null)
  const [runs, setRuns] = useState<RunRecord[]>([])
  const [snapshots, setSnapshots] = useState<ReplaySnapshotItem[]>([])
  const [activeRun, setActiveRun] = useState<RunRecord | null>(null)
  const [events, setEvents] = useState<AGUIEnvelope[]>([])
  const [checkpoints, setCheckpoints] = useState<CheckpointItem[]>([])
  const [hostCalls, setHostCalls] = useState<HostCallLogItem[]>([])
  const [nodeTraces, setNodeTraces] = useState<Record<string, NodeTraceEntry>>({})
  const [nodeStatuses, setNodeStatuses] = useState<Record<string, NodeRuntimeStatus>>({})

  const [diffEnabled, setDiffEnabled] = useState(false)
  const [runDiff, setRunDiff] = useState<RunDiffResult | null>(null)

  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id)
  const [serviceName, setServiceName] = useState(SCENARIOS[0].service)
  const [incidentText, setIncidentText] = useState(SCENARIOS[0].incident)
  const [simulateTimeout, setSimulateTimeout] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [savingGraph, setSavingGraph] = useState(false)
  const [undoing, setUndoing] = useState(false)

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

  const notify = useCallback((message: string) => {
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
  }, [])

  const refreshRuns = useCallback(async () => {
    const list = await api.listRuns()
    setRuns(list)
    return list
  }, [])

  const refreshSnapshots = useCallback(async () => {
    const list = await api.listSnapshots()
    setSnapshots(list)
    return list
  }, [])

  const loadRunArtifacts = useCallback(async (runId: string) => {
    const [cps, hcs] = await Promise.all([api.listCheckpoints(runId), api.listHostCalls(runId)])
    setCheckpoints(cps)
    setHostCalls(hcs)
  }, [])

  const attachRunStream = useCallback(
    (runId: string) => {
      unsubRef.current?.()
      setEvents([])
      setNodeStatuses({})
      setNodeTraces({})
      setHostCalls([])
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
            await loadRunArtifacts(runId)
            await refreshRuns()
          })()
        } else if (
          evType === 'RUN_FINISHED' ||
          evType === 'RUN_ERROR' ||
          (evType === 'CUSTOM' && env.event.name === 'ACTION_UNDONE')
        ) {
          void (async () => {
            const latest = await api.getRun(runId)
            setActiveRun(latest)
            await loadRunArtifacts(runId)
            await refreshRuns()
          })()
        }
      })
    },
    [loadRunArtifacts, refreshRuns],
  )

  const selectRun = useCallback(
    async (run: RunRecord) => {
      setActiveRun(run)
      setDiffEnabled(false)
      setRunDiff(null)
      attachRunStream(run.run_id)
      await loadRunArtifacts(run.run_id)
      if (run.status === 'waiting_approval' && run.pending_approval) {
        setApprovalOpen(true)
      }
    },
    [attachRunStream, loadRunArtifacts],
  )

  useEffect(() => {
    void (async () => {
      try {
        const [h, wfs, runList, snapList] = await Promise.all([
          api.health(),
          api.listWorkflows(),
          api.listRuns(),
          api.listSnapshots(),
        ])
        setHealth(h)
        setRuns(runList)
        setSnapshots(snapList)
        if (wfs.length > 0) {
          setWorkflow(wfs[0])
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
  }, [selectRun, notify])

  const handleQuickForkNode = useCallback(
    (nodeId: string) => {
      setSelectedNodeId(nodeId)
    },
    [],
  )

  // 将工作流定义、实时运行态、结构化参数与分叉 Diff 统一同步到 React Flow 画布
  useEffect(() => {
    if (!workflow) return
    const canForkNow = Boolean(activeRun && checkpoints.length > 0)
    setNodes((prevNodes) => {
      const posMap = new Map(prevNodes.map((n) => [n.id, n.position]))
      return workflow.graph.nodes.map((n) => {
        const tr = nodeTraces[n.id]
        const st = nodeStatuses[n.id] || 'idle'
        return {
          id: n.id,
          type: 'workflowNode',
          position: posMap.get(n.id) || n.position,
          data: {
            label: n.label,
            kind: n.kind,
            description: String(n.config.description || ''),
            runtimeStatus: st,
            latencyMs: tr?.latency_ms,
            tokens: tr?.tokens,
            summary: tr?.summary,
            params: buildNodeParams(n, tr, activeRun?.service_name || serviceName),
            diff: diffEnabled && runDiff ? runDiff.nodes[n.id] || null : null,
            canFork: canForkNow,
            hasErrorBranch: n.id === 'llm_planner' || n.id === 'approval_gate',
            onInspectNode: (nid: string) => setSelectedNodeId(nid),
            onQuickForkNode: handleQuickForkNode,
          } satisfies WorkflowNodeData,
        }
      })
    })

    setEdges(
      workflow.graph.edges.map((e) => {
        const isRunning = nodeStatuses[e.source] === 'running' || nodeStatuses[e.target] === 'running'
        const isBlocked = nodeStatuses[e.source] === 'blocked' || nodeStatuses[e.target] === 'blocked'
        const isAltBranch =
          (e.source === 'llm_planner' && e.target === 'answer_verifier') ||
          (e.source === 'approval_gate' && e.target === 'answer_verifier')
        const tookApproval = Boolean(nodeStatuses.approval_gate && nodeStatuses.approval_gate !== 'idle')
        const tookRollback = Boolean(
          nodeStatuses.mcp_execute_rollback && nodeStatuses.mcp_execute_rollback !== 'idle',
        )
        const skippedAlt =
          (e.source === 'llm_planner' && e.target === 'answer_verifier' && tookApproval) ||
          (e.source === 'approval_gate' && e.target === 'answer_verifier' && tookRollback)
        const isPassed =
          !skippedAlt &&
          (nodeStatuses[e.source] === 'succeeded' || nodeStatuses[e.source] === 'warning') &&
          Boolean(nodeStatuses[e.target]) &&
          nodeStatuses[e.target] !== 'idle'
        return {
          id: e.id,
          source: e.source,
          sourceHandle: isAltBranch ? 'alt' : undefined,
          target: e.target,
          label: e.label || undefined,
          animated: isRunning,
          style: {
            stroke: isRunning
              ? '#2563EB'
              : isBlocked
                ? '#DC2626'
                : isPassed
                  ? '#059669'
                  : '#CBD5E1',
            strokeWidth: isRunning || isPassed ? 2.2 : 1.5,
            strokeDasharray: isAltBranch && !isPassed ? '5 4' : undefined,
          },
          labelStyle: { fontSize: 11.5, fill: '#4B5563', fontWeight: 500 },
          labelBgStyle: { fill: '#F9FAFB', fillOpacity: 0.92 },
          labelBgPadding: [4, 2] as [number, number],
        }
      }),
    )
  }, [
    workflow,
    nodeStatuses,
    nodeTraces,
    activeRun,
    checkpoints.length,
    serviceName,
    diffEnabled,
    runDiff,
    handleQuickForkNode,
    setNodes,
    setEdges,
  ])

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
    decision: 'approve' | 'override' | 'reject'
    idempotency_key: string
    comment: string
    override_target_version?: string
    override_arguments?: Record<string, unknown>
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
          : `审批已提交（${payload.decision.toUpperCase()}），工作流正从 Checkpoint 断点恢复`,
      )
    } catch (err) {
      notify(`审批提交失败：${(err as Error).message}`)
    } finally {
      setApproving(false)
    }
  }

  const handleUndo = async () => {
    if (!activeRun) return
    setUndoing(true)
    try {
      const res = await api.undoRun(activeRun.run_id, {
        idempotency_key: `undo-${activeRun.run_id}`,
        comment: '工作台人工触发镜像 Undo',
      })
      setActiveRun(res.run)
      await loadRunArtifacts(activeRun.run_id)
      await refreshRuns()
      notify(`镜像 Undo 已执行：服务已恢复至 ${String(res.undo_result.restored_to || '原版本')}`)
    } catch (err) {
      notify(`镜像 Undo 失败：${(err as Error).message}`)
    } finally {
      setUndoing(false)
    }
  }

  const handleCreateSnapshot = async () => {
    if (!activeRun) return
    try {
      const snap = await api.createSnapshot(
        activeRun.run_id,
        `${activeRun.service_name} · ${activeRun.run_id}`,
      )
      await refreshSnapshots()
      setHistoryTab('snapshots')
      notify(`已固化确定性 Replay 快照 ${snap.snapshot_id}（含 ${snap.call_count} 条 Host-Call）`)
    } catch (err) {
      notify(`创建快照失败：${(err as Error).message}`)
    }
  }

  const handleReplaySnapshot = async (snapshotId: string) => {
    try {
      const run = await api.replaySnapshot(snapshotId)
      await refreshRuns()
      await selectRun(run)
      notify(`已从快照 ${snapshotId} 启动零 Token 字节级 Replay：${run.run_id}`)
    } catch (err) {
      notify(`快照回放失败：${(err as Error).message}`)
    }
  }

  const handleExportEvidence = async () => {
    if (!activeRun) return
    try {
      const bundle = await api.getEvidenceBundle(activeRun.run_id)
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `relayflow-evidence-${activeRun.run_id}.json`
      a.click()
      URL.revokeObjectURL(url)
      notify(`已导出签名证据包（SHA-256: ${bundle.integrity.digest_sha256.slice(0, 12)}...）`)
    } catch (err) {
      notify(`导出证据包失败：${(err as Error).message}`)
    }
  }

  const handleToggleDiff = async () => {
    if (!activeRun?.parent_run_id) return
    if (diffEnabled) {
      setDiffEnabled(false)
      return
    }
    try {
      const diff = await api.diffRuns(activeRun.run_id, activeRun.parent_run_id)
      setRunDiff(diff)
      setDiffEnabled(true)
      notify(
        `分叉 Diff 已开启：对比父运行 ${diff.base_run_id}，变更节点 ${diff.changed_nodes} 个`,
      )
    } catch (err) {
      notify(`加载分叉 Diff 失败：${(err as Error).message}`)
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
    notify(`Time-Travel 分叉已创建：${forked.run_id}（可点击顶部「分叉 Diff」对比父分支）`)
  }

  const selectedNodeLabel = useMemo(() => {
    if (!selectedNodeId || !workflow) return ''
    return workflow.graph.nodes.find((n) => n.id === selectedNodeId)?.label || selectedNodeId
  }, [selectedNodeId, workflow])

  const completedNodesCount = useMemo(
    () => Object.values(nodeStatuses).filter((s) => s !== 'idle' && s !== 'running').length,
    [nodeStatuses],
  )

  const finalReport = activeRun?.result?.final_report
  const canUndo = Boolean(activeRun?.status === 'succeeded' && finalReport?.reversible)
  const groundingStatus = finalReport?.grounding_audit?.status

  return (
    <div className="h-full flex flex-col bg-[var(--bg)]">
      {/* Top 52px Precision Command Header */}
      <header className="h-[52px] px-4 flex items-center justify-between gap-4 shrink-0 bg-[var(--surface)] border-b border-[var(--line)]">
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            {tab === 'canvas' && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setSidebarOpen((v) => !v)}
                aria-label={sidebarOpen ? '收起左侧控制栏' : '展开左侧控制栏'}
                title={sidebarOpen ? '收起左侧控制栏（放大画布）' : '展开左侧控制栏'}
              >
                {sidebarOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
              </Button>
            )}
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

          <nav
            aria-label="主视图切换"
            className="flex items-center gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--line)]"
          >
            {(
              [
                { key: 'canvas', label: '工作流画布 IDE', Icon: Activity },
                { key: 'mcp', label: 'MCP 双向护栏', Icon: Terminal },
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
            {/* Collapsible Compact 288px Workbench Sidebar */}
            {sidebarOpen && (
              <aside className="w-full lg:w-[292px] shrink-0 bg-[var(--surface-subtle)] border-b lg:border-b-0 lg:border-r border-[var(--line)] flex flex-col min-h-0">
                <div className="p-3.5 space-y-3 border-b border-[var(--line)] bg-[var(--surface)]">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-semibold text-[var(--ink)]">发起排障任务</span>
                    <Badge tone="accent" className="mono text-[11px]">
                      AG-UI 1.0
                    </Badge>
                  </div>

                  <label className="block">
                    <span className="text-[11.5px] font-medium block mb-1 text-[var(--muted)]">
                      预置演练场景
                    </span>
                    <select
                      value={scenarioId}
                      onChange={(e) => handleScenarioChange(e.target.value)}
                      className="w-full h-[32px] px-2.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] text-[12px] text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
                    >
                      {SCENARIOS.map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          [{sc.tag}] {sc.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-[11.5px] font-medium block mb-1 text-[var(--muted)]">
                      目标微服务
                    </span>
                    <Input
                      value={serviceName}
                      onChange={(e) => setServiceName(e.target.value)}
                      className="mono text-[12px] h-[32px] bg-[var(--bg)]"
                    />
                  </label>

                  <label className="block">
                    <span className="text-[11.5px] font-medium block mb-1 text-[var(--muted)]">
                      故障工单描述
                    </span>
                    <Textarea
                      rows={2}
                      value={incidentText}
                      onChange={(e) => setIncidentText(e.target.value)}
                      className="text-[12px] bg-[var(--bg)]"
                    />
                  </label>

                  <label className="flex items-center gap-2 text-[11.5px] text-[var(--ink-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={simulateTimeout}
                      onChange={(e) => setSimulateTimeout(e.target.checked)}
                    />
                    <span>模拟主模型超时（验证 Gateway 降级）</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      className="flex-1 h-[34px]"
                      disabled={launching}
                      onClick={() => void handleLaunchRun()}
                    >
                      <Play size={13.5} />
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
                      <Save size={14} />
                    </Button>
                  </div>
                </div>

                {/* Runs & Chidori Replay Snapshots Switcher */}
                <div className="p-3.5 flex-1 min-h-0 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[var(--surface)] border border-[var(--line)]">
                      <button
                        type="button"
                        onClick={() => setHistoryTab('runs')}
                        className={`px-2 py-1 rounded-md text-[11.5px] font-medium border-0 cursor-pointer inline-flex items-center gap-1 ${
                          historyTab === 'runs'
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'bg-transparent text-[var(--muted)]'
                        }`}
                      >
                        <History size={12} />
                        谱系 ({runs.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryTab('snapshots')}
                        className={`px-2 py-1 rounded-md text-[11.5px] font-medium border-0 cursor-pointer inline-flex items-center gap-1 ${
                          historyTab === 'snapshots'
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'bg-transparent text-[var(--muted)]'
                        }`}
                      >
                        <Camera size={12} />
                        快照 ({snapshots.length})
                      </button>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-1.5"
                      onClick={() => {
                        void refreshRuns()
                        void refreshSnapshots()
                      }}
                      aria-label="刷新记录"
                    >
                      <RefreshCw size={12} />
                    </Button>
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
                    {historyTab === 'runs' ? (
                      runs.length === 0 ? (
                        <div className="text-[12px] p-3 rounded-xl bg-[var(--surface)] text-[var(--muted)] border border-dashed border-[var(--line-strong)] leading-relaxed">
                          暂无运行记录。点击上方「运行工作流」即可实时观察节点流转与 Checkpoint 落盘。
                        </div>
                      ) : (
                        runs.map((r) => {
                          const st = runStatusBadge(r.status)
                          const active = activeRun?.run_id === r.run_id
                          return (
                            <button
                              key={r.run_id}
                              type="button"
                              onClick={() => void selectRun(r)}
                              className={`w-full text-left p-2.5 rounded-xl cursor-pointer transition-colors border ${
                                active
                                  ? 'bg-[var(--surface)] border-[var(--accent)] ring-2 ring-[var(--accent-soft)]'
                                  : 'bg-[var(--surface)] border-[var(--line)] hover:border-[var(--line-strong)]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="mono text-[11.5px] font-semibold text-[var(--ink)]">
                                  {r.run_id}
                                </span>
                                <Badge tone={st.tone}>{st.label}</Badge>
                              </div>
                              <div className="text-[11.5px] mt-1 truncate text-[var(--ink-secondary)]">
                                <span className="mono font-medium text-[var(--ink)]">{r.service_name}</span> ·{' '}
                                {r.incident_text}
                              </div>
                              <div className="flex items-center justify-between mt-1 text-[11px] mono text-[var(--muted)]">
                                <span className="inline-flex items-center gap-1 truncate">
                                  {r.parent_run_id ? (
                                    <>
                                      <GitFork size={10.5} className="text-[var(--accent)] shrink-0" />
                                      ⇐ {r.parent_run_id}
                                    </>
                                  ) : (
                                    `workflow v${r.workflow_version}`
                                  )}
                                </span>
                                <span className="shrink-0">{r.total_tokens} tok</span>
                              </div>
                            </button>
                          )
                        })
                      )
                    ) : snapshots.length === 0 ? (
                      <div className="text-[12px] p-3 rounded-xl bg-[var(--surface)] text-[var(--muted)] border border-dashed border-[var(--line-strong)] leading-relaxed">
                        暂无 Host-Call 录制快照。运行完成后点击画布顶部「存快照」，即可一键执行零 Token 字节级 Replay。
                      </div>
                    ) : (
                      snapshots.map((sn) => (
                        <div
                          key={sn.snapshot_id}
                          className="p-2.5 rounded-xl bg-[var(--surface)] border border-[var(--line)] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="mono text-[11.5px] font-semibold text-[var(--ink)] truncate">
                              {sn.snapshot_id}
                            </span>
                            <Badge tone="ok" className="mono text-[10.5px]">
                              {sn.call_count} calls
                            </Badge>
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-secondary)] truncate">
                            {sn.label}
                          </div>
                          <div className="flex items-center justify-between pt-1">
                            <span className="mono text-[10.5px] text-[var(--muted)]">
                              sha:{sn.digest_sha256.slice(0, 8)}
                            </span>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => void handleReplaySnapshot(sn.snapshot_id)}
                            >
                              <RotateCcw size={11} />
                              0-Tok 重放
                            </Button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </aside>
            )}

            {/* Right Primary Canvas Stage + Resizable Dual-Pane IDE Console */}
            <section className="flex-1 min-w-0 flex flex-col min-h-0 relative bg-[var(--canvas-bg)]">
              {/* Floating IDE Run Command Pill */}
              {activeRun && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-24px)]">
                  <div className="px-3 py-1.5 rounded-xl bg-[var(--surface)]/95 backdrop-blur-sm border border-[var(--line)] shadow-[0_8px_24px_rgba(15,23,42,0.08)] flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="mono font-semibold text-[var(--ink)]">{activeRun.run_id}</span>
                    <Badge tone={runStatusBadge(activeRun.status).tone}>
                      {runStatusBadge(activeRun.status).label}
                    </Badge>
                    <span className="mono text-[11.5px] text-[var(--muted)]">
                      {completedNodesCount}/{nodes.length || 6}步 · CP {checkpoints.length} · {activeRun.total_tokens} tok
                    </span>

                    {activeRun.fallback_triggered && (
                      <Badge tone="warn">
                        <Zap size={11} /> 降级
                      </Badge>
                    )}

                    {groundingStatus && (
                      <Badge tone={groundingStatus === 'DEMOTED_UNCITED' ? 'warn' : 'ok'} className="mono">
                        <ShieldCheck size={11} /> {groundingStatus}
                      </Badge>
                    )}

                    {activeRun.status === 'waiting_approval' && activeRun.pending_approval && (
                      <Button variant="warning" size="sm" onClick={() => setApprovalOpen(true)}>
                        <ShieldAlert size={13} />
                        立即审批签核
                      </Button>
                    )}

                    {canUndo && (
                      <Button
                        variant="dangerOutline"
                        size="sm"
                        disabled={undoing}
                        onClick={() => void handleUndo()}
                      >
                        <Undo2 size={13} />
                        {undoing ? '撤销中...' : '镜像 Undo'}
                      </Button>
                    )}

                    {activeRun.parent_run_id && (
                      <Button
                        variant={diffEnabled ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() => void handleToggleDiff()}
                      >
                        <GitCompare size={13} />
                        {diffEnabled ? '关闭 Diff' : '分叉 Diff'}
                      </Button>
                    )}

                    {hostCalls.length > 0 && (
                      <Button variant="secondary" size="sm" onClick={() => void handleCreateSnapshot()}>
                        <Camera size={13} />
                        存快照
                      </Button>
                    )}

                    <Button variant="ghost" size="sm" onClick={() => void handleExportEvidence()}>
                      <Download size={13} />
                      证据包
                    </Button>

                    {activeRun.status === 'succeeded' && finalReport?.outcome && (
                      <Badge tone="ok" className="mono">
                        <CheckCircle2 size={11} />
                        {String(finalReport.outcome)}
                      </Badge>
                    )}
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-[380px]">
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
                  proOptions={{ hideAttribution: true }}
                >
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1.1} color="#CBD5E1" />
                  <Controls />
                  <MiniMap pannable zoomable nodeColor="#CBD5E1" maskColor="rgba(246, 247, 249, 0.72)" />
                </ReactFlow>
              </div>

              <EventTimelineDock
                events={events}
                traces={nodeTraces}
                hostCalls={hostCalls}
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

      {/* Native <dialog> 3-State HITL Approval Modal */}
      <ApprovalDialog
        open={approvalOpen}
        approval={activeRun?.pending_approval || null}
        submitting={approving}
        onClose={() => setApprovalOpen(false)}
        onSubmit={handleApproveSubmit}
      />

      {/* Non-modal <dialog popover="manual"> Node Trace, Grounding & Fork Diff Inspector */}
      <TracePopover
        open={selectedNodeId !== null}
        nodeId={selectedNodeId}
        nodeLabel={selectedNodeLabel}
        trace={selectedNodeId ? nodeTraces[selectedNodeId] || null : null}
        nodeDiff={
          selectedNodeId && diffEnabled && runDiff ? runDiff.nodes[selectedNodeId] || null : null
        }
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
