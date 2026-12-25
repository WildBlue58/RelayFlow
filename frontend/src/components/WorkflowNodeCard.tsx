import { Handle, Position, type NodeProps } from '@xyflow/react'
import {
  BrainCircuit,
  CheckCircle2,
  Database,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Clock,
  AlertTriangle,
  XCircle,
} from 'lucide-react'
import type { NodeKind, NodeRuntimeStatus } from '../types'

export interface WorkflowNodeData extends Record<string, unknown> {
  label: string
  kind: NodeKind
  description: string
  runtimeStatus: NodeRuntimeStatus
  latencyMs?: number
  tokens?: number
  summary?: string
  selected?: boolean
}

const KIND_META: Record<NodeKind, { tag: string; Icon: typeof Database }> = {
  hybrid_retriever: { tag: 'Hybrid RRF', Icon: Database },
  mcp_tool_call: { tag: 'FastMCP', Icon: Terminal },
  llm_router: { tag: 'Gateway LLM', Icon: BrainCircuit },
  human_approval: { tag: 'HITL Gate', Icon: ShieldAlert },
  answer_verifier: { tag: 'Verifier', Icon: ShieldCheck },
}

const STATUS_STYLE: Record<
  NodeRuntimeStatus,
  { border: string; badgeBg: string; badgeText: string; label: string }
> = {
  idle: {
    border: 'var(--line)',
    badgeBg: 'var(--surface-subtle)',
    badgeText: 'var(--muted)',
    label: '待执行',
  },
  running: {
    border: 'var(--accent)',
    badgeBg: 'var(--accent-soft)',
    badgeText: 'var(--accent)',
    label: '执行中',
  },
  waiting: {
    border: 'var(--warn)',
    badgeBg: 'var(--warn-soft)',
    badgeText: 'var(--warn)',
    label: '等待审批',
  },
  succeeded: {
    border: 'var(--ok)',
    badgeBg: 'var(--ok-soft)',
    badgeText: 'var(--ok)',
    label: '已通过',
  },
  warning: {
    border: 'var(--warn)',
    badgeBg: 'var(--warn-soft)',
    badgeText: 'var(--warn)',
    label: '降级/提醒',
  },
  blocked: {
    border: 'var(--danger)',
    badgeBg: 'var(--danger-soft)',
    badgeText: 'var(--danger)',
    label: '安全拦截',
  },
  failed: {
    border: 'var(--danger)',
    badgeBg: 'var(--danger-soft)',
    badgeText: 'var(--danger)',
    label: '异常',
  },
}

function StatusIcon({ status }: { status: NodeRuntimeStatus }) {
  if (status === 'succeeded') return <CheckCircle2 size={13} strokeWidth={2} />
  if (status === 'waiting' || status === 'warning') return <AlertTriangle size={13} strokeWidth={2} />
  if (status === 'blocked' || status === 'failed') return <XCircle size={13} strokeWidth={2} />
  return <Clock size={13} strokeWidth={2} />
}

export function WorkflowNodeCard({ data, selected }: NodeProps) {
  const nodeData = data as WorkflowNodeData
  const meta = KIND_META[nodeData.kind] || KIND_META.llm_router
  const st = STATUS_STYLE[nodeData.runtimeStatus || 'idle']
  const Icon = meta.Icon

  return (
    <div
      style={{
        width: 236,
        background: 'var(--surface)',
        border: `1.5px solid ${selected ? 'var(--accent)' : st.border}`,
        borderRadius: 12,
        padding: '12px 14px',
        color: 'var(--ink)',
        transition: 'border-color 180ms ease-out, background-color 180ms ease-out',
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        style={{ width: 8, height: 8, background: 'var(--ink)', border: '2px solid var(--surface)' }}
      />

      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium mono" style={{ color: 'var(--muted)' }}>
          <Icon size={14} strokeWidth={1.75} style={{ color: 'var(--ink-secondary)' }} />
          {meta.tag}
        </span>
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
          style={{ background: st.badgeBg, color: st.badgeText }}
        >
          <StatusIcon status={nodeData.runtimeStatus || 'idle'} />
          {st.label}
        </span>
      </div>

      <div className="text-[14px] font-semibold leading-snug mb-1">{nodeData.label}</div>

      <div
        className="text-[12px] leading-relaxed line-clamp-2"
        style={{ color: 'var(--ink-secondary)' }}
      >
        {nodeData.summary || nodeData.description}
      </div>

      {(nodeData.latencyMs !== undefined || nodeData.tokens !== undefined) && (
        <div
          className="mt-2.5 pt-2 flex items-center justify-between text-[11px] mono"
          style={{ borderTop: '1px solid var(--line-soft)', color: 'var(--muted)' }}
        >
          <span>{nodeData.latencyMs !== undefined ? `${nodeData.latencyMs} ms` : '—'}</span>
          <span>{nodeData.tokens ? `${nodeData.tokens} tok` : '0 tok'}</span>
        </div>
      )}

      <Handle
        type="source"
        position={Position.Right}
        style={{ width: 8, height: 8, background: 'var(--accent)', border: '2px solid var(--surface)' }}
      />
    </div>
  )
}
