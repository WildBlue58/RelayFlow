import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, Check, KeyRound, ShieldAlert, X } from 'lucide-react'
import type { PendingApproval } from '../types'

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

export function ApprovalDialog({
  open,
  approval,
  submitting,
  onClose,
  onSubmit,
}: ApprovalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [comment, setComment] = useState('已核对实时指标与稳定基线，允许受控回滚')
  const [targetVersion, setTargetVersion] = useState('')
  const [idemKey, setIdemKey] = useState('')

  useEffect(() => {
    if (approval) {
      setTargetVersion(approval.target_version || '')
      setIdemKey(approval.suggested_idempotency_key || '')
    }
  }, [approval])

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    if (open && approval) {
      if (!dlg.open) {
        dlg.showModal()
      }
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
        <div className="p-6">
          <div className="flex items-start justify-between gap-4 pb-4" style={{ borderBottom: '1px solid var(--line-soft)' }}>
            <div className="flex items-start gap-3">
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
              >
                <ShieldAlert size={18} strokeWidth={1.75} />
              </div>
              <div>
                <h1 id={titleId} className="text-[16px] font-semibold m-0 leading-tight">
                  高危写动作人工审批（HITL Checkpoint）
                </h1>
                <p className="text-[12.5px] m-0 mt-1" style={{ color: 'var(--muted)' }}>
                  当前任务已持久化挂起至 LangGraph Checkpoint，进程重启后依然可由此处继续。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="关闭审批弹窗"
              className="p-1.5 rounded-md border-0 bg-transparent cursor-pointer"
              style={{ color: 'var(--muted)' }}
            >
              <X size={16} />
            </button>
          </div>

          <div className="py-4 space-y-3.5 text-[13px]">
            <div
              className="grid grid-cols-2 gap-3 p-3 rounded-lg"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--line)' }}
            >
              <div>
                <div className="text-[11px] mono" style={{ color: 'var(--muted)' }}>目标服务</div>
                <div className="font-semibold mono mt-0.5">{approval.service_name}</div>
              </div>
              <div>
                <div className="text-[11px] mono" style={{ color: 'var(--muted)' }}>受控 MCP 写工具</div>
                <div className="font-semibold mono mt-0.5">{approval.tool_name}</div>
              </div>
              <div>
                <div className="text-[11px] mono" style={{ color: 'var(--muted)' }}>当前版本</div>
                <div className="mono mt-0.5">{approval.current_version || '—'}</div>
              </div>
              <div>
                <div className="text-[11px] mono" style={{ color: 'var(--muted)' }}>建议回滚目标</div>
                <div className="mono font-semibold mt-0.5" style={{ color: 'var(--ok)' }}>
                  {approval.target_version || '—'}
                </div>
              </div>
            </div>

            <div>
              <div className="text-[12px] font-medium mb-1" style={{ color: 'var(--ink-secondary)' }}>
                Agent 诊断与执行计划
              </div>
              <div
                className="p-3 rounded-lg text-[13px] leading-relaxed"
                style={{ background: 'var(--bg)', border: '1px solid var(--line)' }}
              >
                {approval.plan_summary}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[12px] font-medium block mb-1" style={{ color: 'var(--ink-secondary)' }}>
                  目标版本号（可手工覆盖）
                </span>
                <input
                  type="text"
                  value={targetVersion}
                  onChange={(e) => setTargetVersion(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg mono text-[13px]"
                  style={{ border: '1px solid var(--line)', background: 'var(--surface)' }}
                />
              </label>

              <label className="block">
                <span className="text-[12px] font-medium inline-flex items-center gap-1 mb-1" style={{ color: 'var(--ink-secondary)' }}>
                  <KeyRound size={12} /> 幂等键（防重复点击执行）
                </span>
                <input
                  type="text"
                  value={idemKey}
                  onChange={(e) => setIdemKey(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg mono text-[12px]"
                  style={{ border: '1px solid var(--line)', background: 'var(--surface)' }}
                />
              </label>
            </div>

            <label className="block">
              <span className="text-[12px] font-medium block mb-1" style={{ color: 'var(--ink-secondary)' }}>
                审批意见
              </span>
              <input
                type="text"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-[13px]"
                style={{ border: '1px solid var(--line)', background: 'var(--surface)' }}
              />
            </label>

            <div
              className="flex items-start gap-2 p-2.5 rounded-lg text-[12px]"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span>
                验收提示：你可以先在终端重启 FastAPI 后端再刷新页面，审批弹窗仍可恢复；保持同一幂等键连续点击两次批准，后端将拦截重复副作用。
              </span>
            </div>
          </div>

          <div
            className="pt-4 flex items-center justify-end gap-2.5"
            style={{ borderTop: '1px solid var(--line-soft)' }}
          >
            <button
              type="button"
              autoFocus
              disabled={submitting}
              onClick={() =>
                onSubmit({
                  decision: 'reject',
                  idempotency_key: idemKey,
                  comment: comment || '人工拒绝高危写变更',
                })
              }
              className="px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer disabled:opacity-50"
              style={{
                border: '1px solid var(--line)',
                background: 'var(--surface)',
                color: 'var(--ink)',
              }}
            >
              拒绝变更（安全默认）
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() =>
                onSubmit({
                  decision: 'approve',
                  idempotency_key: idemKey,
                  comment,
                  override_target_version: targetVersion || undefined,
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-[13px] font-medium cursor-pointer disabled:opacity-50"
              style={{
                border: '1px solid var(--accent)',
                background: 'var(--accent)',
                color: '#ffffff',
              }}
            >
              <Check size={14} />
              {submitting ? '提交唤醒中...' : '批准并执行受控回滚'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  )
}
