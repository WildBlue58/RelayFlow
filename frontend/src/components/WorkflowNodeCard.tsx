import { Handle, Position, type NodeProps } from '@xyflow/react'
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Clock,
  Database,
  Eye,
  GitFork,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react'
import { cn } from '../lib/utils'
import type { NodeDiffEntry, NodeKind, NodeRuntimeStatus } from '../types'
import { Badge } from './ui/badge'

export interface NodeParamRow {
  key: string
  value: string
  tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'
}

export interface WorkflowNodeData extends Record<string, unknown> {
  label: string
  kind: NodeKind
  description: string
  runtimeStatus: NodeRuntimeStatus
  latencyMs?: number
  tokens?: number
  summary?: string
  params?: NodeParamRow[]
  diff?: NodeDiffEntry | null
  canFork?: boolean
  hasErrorBranch?: boolean
  onInspectNode?: (nodeId: string) => void
  onQuickForkNode?: (nodeId: string) => void
}

const KIND_META: Record<NodeKind, { tag: string; Icon: typeof Database; iconTone: string }> = {
  hybrid_retriever: {
    tag: 'HYBRID RRF',
    Icon: Database,
    iconTone: 'bg-[#EFF6FF] text-[#2563EB] border-[#BFDBFE]',
  },
  mcp_tool_call: {
    tag: 'FASTMCP',
    Icon: Terminal,
    iconTone: 'bg-[#F1F5F9] text-[#0F172A] border-[#CBD5E1]',
  },
  llm_router: {
    tag: 'GATEWAY LLM',
    Icon: BrainCircuit,
    iconTone: 'bg-[#EEF2FF] text-[#4338CA] border-[#C7D2FE]',
  },
  human_approval: {
    tag: 'HITL GATE',
    Icon: ShieldAlert,
    iconTone: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
  },
  answer_verifier: {
    tag: 'VERIFIER',
    Icon: ShieldCheck,
    iconTone: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]',
  },
}

const STATUS_META: Record<
  NodeRuntimeStatus,
  {
    tone: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'
    border: string
    label: string
  }
> = {
  idle: { tone: 'neutral', border: 'border-[var(--line)]', label: '就绪' },
  running: { tone: 'accent', border: 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)]', label: '运行中' },
  waiting: { tone: 'warn', border: 'border-[var(--warn)] ring-2 ring-[var(--warn-soft)]', label: '待审批' },
  succeeded: { tone: 'ok', border: 'border-[var(--ok-border)]', label: '已通过' },
  warning: { tone: 'warn', border: 'border-[var(--warn-border)]', label: '降级/提醒' },
  blocked: { tone: 'danger', border: 'border-[var(--danger-border)]', label: '已拦截' },
  failed: { tone: 'danger', border: 'border-[var(--danger)]', label: '异常' },
}

const PARAM_VALUE_TONE: Record<NonNullable<NodeParamRow['tone']>, string> = {
  neutral: 'text-[var(--ink)]',
  accent: 'text-[var(--accent)]',
  ok: 'text-[var(--ok)]',
  warn: 'text-[var(--warn)]',
  danger: 'text-[var(--danger)]',
}

function StatusGlyph({ status }: { status: NodeRuntimeStatus }) {
  if (status === 'running') {
    return <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--accent)] rf-pulse-dot" />
  }
  if (status === 'succeeded') return <CheckCircle2 size={11} strokeWidth={2.2} />
  if (status === 'waiting' || status === 'warning') return <AlertTriangle size={11} strokeWidth={2.2} />
  if (status === 'blocked' || status === 'failed') return <XCircle size={11} strokeWidth={2.2} />
  return <Clock size={11} strokeWidth={2} />
}

export function WorkflowNodeCard({ id, data, selected }: NodeProps) {
  const nodeData = data as WorkflowNodeData
  const kindMeta = KIND_META[nodeData.kind] || KIND_META.llm_router
  const status = nodeData.runtimeStatus || 'idle'
  const st = STATUS_META[status]
  const Icon = kindMeta.Icon
  const params = nodeData.params || []
  const diff = nodeData.diff || null

  return (
    <div className="group relative">
      {/* Sim-style Floating Node Action Bar on Hover / Select */}
      <div
        className={cn(
          'absolute -top-9 right-0 z-20 flex items-center gap-1 px-1.5 py-1 rounded-lg bg-[var(--surface)] border border-[var(--line)] shadow-[0_6px_16px_rgba(15,23,42,0.1)] transition-all duration-150',
          selected
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-1 pointer-events-none group-hover:opacity-100 group-hover:translate-y-0 group-hover:pointer-events-auto',
        )}
      >
        <button
          type="button"
          title="查看节点输入/输出与 Trace"
          onClick={(ev) => {
            ev.stopPropagation()
            nodeData.onInspectNode?.(id)
          }}
          className="h-6 px-2 rounded-md border-0 bg-transparent hover:bg-[var(--surface-subtle)] text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] inline-flex items-center gap-1 cursor-pointer"
        >
          <Eye size={12} />
          Trace
        </button>
        {nodeData.canFork && (
          <button
            type="button"
            title="从此节点发起 Time-Travel 分叉重跑"
            onClick={(ev) => {
              ev.stopPropagation()
              nodeData.onQuickForkNode?.(id)
            }}
            className="h-6 px-2 rounded-md border-0 bg-transparent hover:bg-[var(--accent-soft)] text-[11.5px] font-medium text-[var(--accent)] inline-flex items-center gap-1 cursor-pointer"
          >
            <GitFork size={12} />
            分叉重跑
          </button>
        )}
      </div>

      {/* Main Node Card */}
      <div
        className={cn(
          'w-[274px] rounded-xl bg-[var(--surface)] border text-[var(--ink)] overflow-hidden transition-all duration-150 shadow-[0_1px_3px_rgba(15,23,42,0.04)]',
          selected
            ? 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)] shadow-[0_8px_22px_rgba(37,99,235,0.1)]'
            : diff?.output_changed
              ? 'border-[var(--warn)] ring-1 ring-[var(--warn-border)]'
              : st.border,
        )}
      >
        {/* Top Sim-style Running / Waiting Hatch Progress Strip */}
        {(status === 'running' || status === 'waiting') && (
          <div
            className={cn(
              'h-[4px] w-full',
              status === 'running' ? 'rf-running-hatch' : 'rf-waiting-hatch',
            )}
          />
        )}

        <Handle
          type="target"
          position={Position.Left}
          className="!w-2.5 !h-2.5 !bg-[var(--ink)] !border-2 !border-[var(--surface)]"
        />

        {/* Compact IDE Block Header */}
        <div className="px-3 py-2.5 border-b border-[var(--line-soft)] flex items-center justify-between gap-2 bg-[#FCFDFE]">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                'w-6 h-6 rounded-md border flex items-center justify-center shrink-0',
                kindMeta.iconTone,
              )}
            >
              <Icon size={13.5} strokeWidth={1.85} />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold leading-tight tracking-[-0.01em] text-[var(--ink)] truncate">
                {nodeData.label}
              </div>
              <div className="mono text-[10.5px] leading-tight text-[var(--muted)] mt-0.5 truncate">
                {kindMeta.tag} · {id}
              </div>
            </div>
          </div>
          <Badge tone={st.tone} className="shrink-0">
            <StatusGlyph status={status} />
            {st.label}
          </Badge>
        </div>

        {/* Sim SubBlockRowView-style Structured Key-Value Rows */}
        <div className="px-3 py-2 space-y-1 bg-[var(--surface)]">
          {params.length > 0 && (
            <div className="rounded-lg border border-[var(--line-soft)] bg-[#FAFBFD] divide-y divide-[var(--line-soft)]">
              {params.slice(0, 3).map((row) => (
                <div
                  key={row.key}
                  className="px-2 py-1 flex items-center justify-between gap-2 text-[11.5px] mono"
                >
                  <span className="text-[var(--muted)] shrink-0">{row.key}</span>
                  <span
                    className={cn(
                      'font-medium truncate text-right',
                      PARAM_VALUE_TONE[row.tone || 'neutral'],
                    )}
                  >
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          <p className="m-0 pt-1 text-[11.5px] leading-relaxed text-[var(--ink-secondary)] line-clamp-2">
            {nodeData.summary || nodeData.description}
          </p>

          {/* Fork Diff Inline Pill */}
          {diff && (
            <div className="pt-1 flex flex-wrap items-center gap-1 text-[11px] mono">
              <Badge tone={diff.output_changed ? 'warn' : 'neutral'} className="mono text-[10.5px]">
                {diff.output_changed ? 'DIFF CHANGED' : 'DIFF SAME'}
              </Badge>
              <span className="text-[var(--muted)]">
                Δ{diff.latency_delta_ms >= 0 ? `+${diff.latency_delta_ms}` : diff.latency_delta_ms}ms
              </span>
              {diff.tokens_delta !== 0 && (
                <span className="text-[var(--accent)]">
                  Δ{diff.tokens_delta > 0 ? `+${diff.tokens_delta}` : diff.tokens_delta} tok
                </span>
              )}
            </div>
          )}
        </div>

        {/* Telemetry Footer + Error/Fallback Indicator */}
        <div className="px-3 py-1.5 border-t border-[var(--line-soft)] bg-[#F8FAFC] flex items-center justify-between text-[11.5px] mono text-[var(--muted)]">
          <span>{nodeData.latencyMs !== undefined ? `${nodeData.latencyMs} ms` : 'READY'}</span>
          <div className="flex items-center gap-2">
            <span>{nodeData.tokens ? `${nodeData.tokens} tok` : '0 tok'}</span>
            {nodeData.hasErrorBranch && (
              <span className="text-[10.5px] text-[var(--warn)]">ALT ↘</span>
            )}
          </div>
        </div>

        <Handle
          type="source"
          position={Position.Right}
          className="!w-2.5 !h-2.5 !bg-[var(--accent)] !border-2 !border-[var(--surface)]"
        />
        {nodeData.hasErrorBranch && (
          <Handle
            id="alt"
            type="source"
            position={Position.Bottom}
            className="!w-2.5 !h-2.5 !bg-[var(--warn)] !border-2 !border-[var(--surface)]"
          />
        )}
      </div>
    </div>
  )
}
