import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, Check, KeyRound, ShieldAlert, X } from 'lucide-react'
import type { PendingApproval } from '../types'
import { Button } from './ui/button'
import { Input } from './ui/input'

interface ApprovalDialogProps {
  open: boolean
  approval: PendingApproval | null
  submitting: boolean
  onClose: () => void
  onSubmit: (payload: {
    decision: 'approve' | 'reject'
    idempotency_key: string
    comment: string
    override_target_version?: string
  }) => Promise<void>
}

function ApprovalDialogContent({
  approval,
  titleId,
  submitting,
  onRequestClose,
  onSubmit,
}: {
  approval: PendingApproval
  titleId: string
  submitting: boolean
  onRequestClose: () => void
  onSubmit: ApprovalDialogProps['onSubmit']
}) {
  const [comment, setComment] = useState('已核对实时指标与稳定基线，允许受控回滚')
  const [targetVersion, setTargetVersion] = useState(approval.target_version || '')
  const [idemKey, setIdemKey] = useState(approval.suggested_idempotency_key || '')

  return (
    <div className="p-6">
      <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--line-soft)]">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-[var(--warn-soft)] text-[var(--warn)] border border-[var(--warn-border)]">
            <ShieldAlert size={18} strokeWidth={1.75} />
          </div>
          <div>
            <h1 id={titleId} className="text-[16px] font-semibold m-0 leading-tight text-[var(--ink)]">
              高危写动作人工审批（HITL Checkpoint）
            </h1>
            <p className="text-[12.5px] m-0 mt-1 text-[var(--muted)]">
              任务状态已持久化挂起至 LangGraph Checkpoint，后端重启后刷新页面仍可由此恢复。
            </p>
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={onRequestClose} aria-label="关闭审批弹窗">
          <X size={16} />
        </Button>
      </div>

      <div className="py-4 space-y-4 text-[13px]">
        <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--line)]">
          <div>
            <div className="text-[12px] mono text-[var(--muted)]">目标服务</div>
            <div className="font-semibold mono mt-0.5">{approval.service_name}</div>
          </div>
          <div>
            <div className="text-[12px] mono text-[var(--muted)]">受控 MCP 写工具</div>
            <div className="font-semibold mono mt-0.5">{approval.tool_name}</div>
          </div>
          <div>
            <div className="text-[12px] mono text-[var(--muted)]">当前线上版本</div>
            <div className="mono mt-0.5">{approval.current_version || '—'}</div>
          </div>
          <div>
            <div className="text-[12px] mono text-[var(--muted)]">建议回滚版本</div>
            <div className="mono font-semibold mt-0.5 text-[var(--ok)]">
              {approval.target_version || '—'}
            </div>
          </div>
        </div>

        <div>
          <div className="text-[12px] font-medium mb-1.5 text-[var(--ink-secondary)]">
            Agent 诊断与执行计划
          </div>
          <div className="p-3.5 rounded-xl text-[13px] leading-relaxed bg-[var(--bg)] border border-[var(--line)]">
            {approval.plan_summary}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[12px] font-medium block mb-1.5 text-[var(--ink-secondary)]">
              目标版本号（支持手工覆盖）
            </span>
            <Input
              value={targetVersion}
              onChange={(e) => setTargetVersion(e.target.value)}
              className="mono"
            />
          </label>

          <label className="block">
            <span className="text-[12px] font-medium inline-flex items-center gap-1 mb-1.5 text-[var(--ink-secondary)]">
              <KeyRound size={12} /> 幂等键（防重复点击）
            </span>
            <Input
              value={idemKey}
              onChange={(e) => setIdemKey(e.target.value)}
              className="mono text-[12px]"
            />
          </label>
        </div>

        <label className="block">
          <span className="text-[12px] font-medium block mb-1.5 text-[var(--ink-secondary)]">
            审批备注
          </span>
          <Input value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>

        <div className="flex items-start gap-2.5 p-3 rounded-xl text-[12px] bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
          <span>
            崩溃恢复验证：现在即可在终端重启 FastAPI 进程并刷新浏览器，任务将自动停在此审批门禁；连续提交同一幂等键将被后端精准拦截。
          </span>
        </div>
      </div>

      <div className="pt-4 flex items-center justify-end gap-2.5 border-t border-[var(--line-soft)]">
        <Button
          variant="secondary"
          autoFocus
          disabled={submitting}
          onClick={() =>
            void onSubmit({
              decision: 'reject',
              idempotency_key: idemKey,
              comment: comment || '人工拒绝高危写变更',
            })
          }
        >
          拒绝变更（安全默认）
        </Button>
        <Button
          variant="primary"
          disabled={submitting}
          onClick={() =>
            void onSubmit({
              decision: 'approve',
              idempotency_key: idemKey,
              comment,
              override_target_version: targetVersion || undefined,
            })
          }
        >
          <Check size={14} />
          {submitting ? '提交唤醒中...' : '批准并执行受控回滚'}
        </Button>
      </div>
    </div>
  )
}

export function ApprovalDialog({
  open,
  approval,
  submitting,
  onClose,
  onSubmit,
}: ApprovalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    if (open && approval) {
      if (!dlg.open) dlg.showModal()
    } else if (dlg.open) {
      dlg.close()
    }
  }, [open, approval])

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    const handleClose = () => {
      dlg.returnValue = ''
      onClose()
    }
    dlg.addEventListener('close', handleClose)
    return () => dlg.removeEventListener('close', handleClose)
  }, [onClose])

  return (
    <dialog ref={dialogRef} className="rf-modal" aria-labelledby={titleId}>
      {approval && (
        <ApprovalDialogContent
          key={`${approval.run_id}-${approval.suggested_idempotency_key}`}
          approval={approval}
          titleId={titleId}
          submitting={submitting}
          onRequestClose={() => dialogRef.current?.close()}
          onSubmit={onSubmit}
        />
      )}
    </dialog>
  )
}
