import { Handle, Position, type NodeProps } from '@xyflow/react'
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Clock,
  Database,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react'
import { cn } from '../lib/utils'
import type { NodeKind, NodeRuntimeStatus } from '../types'
import { Badge } from './ui/badge'

export interface WorkflowNodeData extends Record<string, unknown> {
  label: string
  kind: NodeKind
  description: string
  runtimeStatus: NodeRuntimeStatus
  latencyMs?: number
  tokens?: number
  summary?: string
}

const KIND_META: Record<NodeKind, { tag: string; Icon: typeof Database; iconTone: string }> = {
  hybrid_retriever: {
    tag: 'Hybrid RRF',
    Icon: Database,
    iconTone: 'bg-[#EFF6FF] text-[#2563EB]',
  },
  mcp_tool_call: {
    tag: 'FastMCP',
    Icon: Terminal,
    iconTone: 'bg-[#F1F5F9] text-[#0F172A]',
  },
  llm_router: {
    tag: 'Gateway LLM',
    Icon: BrainCircuit,
    iconTone: 'bg-[#EEF2FF] text-[#4338CA]',
  },
  human_approval: {
    tag: 'HITL Gate',
    Icon: ShieldAlert,
    iconTone: 'bg-[#FFFBEB] text-[#D97706]',
  },
  answer_verifier: {
    tag: 'Verifier',
    Icon: ShieldCheck,
    iconTone: 'bg-[#ECFDF5] text-[#059669]',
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
  idle: { tone: 'neutral', border: 'border-[var(--line)]', label: '待执行' },
  running: { tone: 'accent', border: 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)]', label: '运行中' },
  waiting: { tone: 'warn', border: 'border-[var(--warn)] ring-2 ring-[var(--warn-soft)]', label: '待审批' },
  succeeded: { tone: 'ok', border: 'border-[var(--ok-border)]', label: '已通过' },
  warning: { tone: 'warn', border: 'border-[var(--warn-border)]', label: '降级/提醒' },
  blocked: { tone: 'danger', border: 'border-[var(--danger-border)]', label: '已拦截' },
  failed: { tone: 'danger', border: 'border-[var(--danger)]', label: '异常' },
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

export function WorkflowNodeCard({ data, selected }: NodeProps) {
  const nodeData = data as WorkflowNodeData
  const kindMeta = KIND_META[nodeData.kind] || KIND_META.llm_router
  const status = nodeData.runtimeStatus || 'idle'
  const st = STATUS_META[status]
  const Icon = kindMeta.Icon

  return (
    <div
      className={cn(
        'w-[258px] rounded-xl bg-[var(--surface)] border text-[var(--ink)] transition-all duration-150',
        selected ? 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)]' : st.border,
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !bg-[var(--ink)] !border-2 !border-[var(--surface)]"
      />

      <div className="p-3.5">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className={cn('w-7 h-7 rounded-lg flex items-center justify-center shrink-0', kindMeta.iconTone)}>
              <Icon size={15} strokeWidth={1.75} />
            </span>
            <span className="mono text-[12px] font-medium text-[var(--muted)] truncate">
              {kindMeta.tag}
            </span>
          </div>
          <Badge tone={st.tone}>
            <StatusGlyph status={status} />
            {st.label}
          </Badge>
        </div>

        <div className="text-[14px] font-semibold leading-snug tracking-[-0.01em] text-[var(--ink)]">
          {nodeData.label}
        </div>

        <p className="mt-1 mb-0 text-[12px] leading-relaxed text-[var(--ink-secondary)] line-clamp-2">
          {nodeData.summary || nodeData.description}
        </p>
      </div>

      <div className="px-3.5 py-2 border-t border-[var(--line-soft)] bg-[#FAFBFD] rounded-b-xl flex items-center justify-between text-[12px] mono text-[var(--muted)]">
        <span>{nodeData.latencyMs !== undefined ? `${nodeData.latencyMs} ms` : 'READY'}</span>
        <span>{nodeData.tokens ? `${nodeData.tokens} tok` : '0 tok'}</span>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-[var(--accent)] !border-2 !border-[var(--surface)]"
      />
    </div>
  )
}
