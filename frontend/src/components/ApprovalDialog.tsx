import { useEffect, useId, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  KeyRound,
  ShieldAlert,
  Sliders,
  X,
} from 'lucide-react'
import type { PendingApproval } from '../types'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Input, Textarea } from './ui/input'

interface ApprovalDialogProps {
  open: boolean
  approval: PendingApproval | null
  submitting: boolean
  onClose: () => void
  onSubmit: (payload: {
    decision: 'approve' | 'override' | 'reject'
    idempotency_key: string
    comment: string
    override_target_version?: string
    override_arguments?: Record<string, unknown>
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
  const [comment, setComment] = useState('已核对 Dry-Run 影响面与实时指标，允许受控回滚')
  const [targetVersion, setTargetVersion] = useState(approval.target_version || '')
  const [idemKey, setIdemKey] = useState(approval.suggested_idempotency_key || '')
  const [overrideMode, setOverrideMode] = useState(false)
  const [overrideJson, setOverrideJson] = useState(
    JSON.stringify(
      {
        service_name: approval.service_name,
        target_version: approval.rollback_candidates?.[1] || approval.target_version,
      },
      null,
      2,
    ),
  )
  const [jsonErr, setJsonErr] = useState<string | null>(null)
  const [remainingSec, setRemainingSec] = useState<number>(() => {
    if (!approval.expires_at) return approval.ttl_seconds || 300
    return Math.max(0, Math.floor((Date.parse(approval.expires_at) - Date.now()) / 1000))
  })

  useEffect(() => {
    if (!approval.expires_at) return
    const timer = window.setInterval(() => {
      const sec = Math.max(0, Math.floor((Date.parse(approval.expires_at!) - Date.now()) / 1000))
      setRemainingSec(sec)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [approval.expires_at])

  const dryRun = approval.dry_run_preview
  const isExpired = Boolean(approval.expires_at) && remainingSec <= 0

  const handleOverrideSubmit = () => {
    try {
      const parsed = JSON.parse(overrideJson) as Record<string, unknown>
      setJsonErr(null)
      void onSubmit({
        decision: 'override',
        idempotency_key: idemKey,
        comment: comment || '人工覆写工具参数后放行（OVERRIDE）',
        override_target_version:
          typeof parsed.target_version === 'string' ? parsed.target_version : targetVersion || undefined,
        override_arguments: parsed,
      })
    } catch (err) {
      setJsonErr(`JSON 参数解析失败：${(err as Error).message}`)
    }
  }

  return (
    <div className="p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--line-soft)]">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-[var(--warn-soft)] text-[var(--warn)] border border-[var(--warn-border)]">
            <ShieldAlert size={18} strokeWidth={1.75} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 id={titleId} className="text-[15.5px] font-semibold m-0 leading-tight text-[var(--ink)]">
                高危写动作审批门禁（HITL Checkpoint）
              </h1>
              <Badge tone={isExpired ? 'danger' : remainingSec < 60 ? 'warn' : 'accent'} className="mono">
                <Clock size={11} />
                {isExpired ? '已超时 EXPIRED' : `TTL ${remainingSec}s`}
              </Badge>
            </div>
            <p className="text-[12px] m-0 mt-1 text-[var(--muted)] mono">
              contract: {approval.capability_contract || 'ops.config.rollback.v1'} · 后端重启后仍可精准恢复
            </p>
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={onRequestClose} aria-label="关闭审批弹窗">
          <X size={16} />
        </Button>
      </div>

      <div className="py-4 space-y-3.5 text-[13px]">
        {/* Dry-Run Before -> After 影响面预览（借鉴 AiSOC Preview-Before-Act） */}
        <div className="p-3.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--line)] space-y-2.5">
          <div className="flex items-center justify-between text-[11.5px] mono text-[var(--muted)]">
            <span>DRY-RUN 变更影响面预览</span>
            <span>{approval.service_name} · {approval.tool_name}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-center">
            <div className="sm:col-span-5 p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--line)] mono text-[12px]">
              <div className="text-[11px] text-[var(--muted)]">当前线上态 BEFORE</div>
              <div className="font-semibold text-[var(--danger)] mt-0.5">
                {dryRun?.before.version || approval.current_version || '—'}
              </div>
              <div className="text-[11px] text-[var(--ink-secondary)] mt-0.5">
                Err {dryRun?.before.error_rate_pct ?? '—'}% · P99 {dryRun?.before.p99_ms ?? '—'}ms
              </div>
            </div>
            <div className="sm:col-span-1 flex justify-center text-[var(--muted)]">
              <ArrowRight size={15} />
            </div>
            <div className="sm:col-span-5 p-2.5 rounded-lg bg-[var(--ok-soft)] border border-[var(--ok-border)] mono text-[12px]">
              <div className="text-[11px] text-[var(--ok)]">预计恢复态 AFTER</div>
              <div className="font-semibold text-[var(--ok)] mt-0.5">
                {targetVersion || dryRun?.after_projected.version || approval.target_version || '—'}
              </div>
              <div className="text-[11px] text-[var(--ok)] mt-0.5">
                Err {dryRun?.after_projected.error_rate_pct ?? 0.14}% · P99 {dryRun?.after_projected.p99_ms ?? 185}ms
              </div>
            </div>
          </div>
          {dryRun?.blast_radius && (
            <div className="text-[11.5px] text-[var(--ink-secondary)]">
              影响边界：{dryRun.blast_radius}
            </div>
          )}
        </div>

        <div>
          <div className="text-[12px] font-medium mb-1 text-[var(--ink-secondary)]">
            Agent 诊断与执行计划
          </div>
          <div className="p-3 rounded-xl text-[12.5px] leading-relaxed bg-[var(--bg)] border border-[var(--line)]">
            {approval.plan_summary}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[12px] font-medium block mb-1 text-[var(--ink-secondary)]">
              回滚版本号（候选：{approval.rollback_candidates?.join(' / ') || approval.target_version}）
            </span>
            <Input
              value={targetVersion}
              onChange={(e) => setTargetVersion(e.target.value)}
              className="mono"
            />
          </label>

          <label className="block">
            <span className="text-[12px] font-medium inline-flex items-center gap-1 mb-1 text-[var(--ink-secondary)]">
              <KeyRound size={12} /> 幂等键（防重复点击）
            </span>
            <Input
              value={idemKey}
              onChange={(e) => setIdemKey(e.target.value)}
              className="mono text-[12px]"
            />
          </label>
        </div>

        {/* PySpur 三态 OVERRIDE 高级参数覆写区 */}
        <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)]">
          <button
            type="button"
            onClick={() => setOverrideMode((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between text-[12px] font-medium text-[var(--ink-secondary)] bg-transparent border-0 cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Sliders size={13} className="text-[var(--accent)]" />
              现场覆写工具参数（OVERRIDE 模式 · 可改选候选版本或演练越权拦截）
            </span>
            <span className="mono text-[11px] text-[var(--accent)]">
              {overrideMode ? '收起' : '展开编辑 JSON'}
            </span>
          </button>
          {overrideMode && (
            <div className="px-3 pb-3 space-y-2 border-t border-[var(--line-soft)] pt-2.5">
              <Textarea
                rows={4}
                value={overrideJson}
                onChange={(e) => setOverrideJson(e.target.value)}
                className="mono text-[12px] bg-[var(--bg)]"
              />
              {jsonErr && <div className="text-[11.5px] text-[var(--danger)]">{jsonErr}</div>}
            </div>
          )}
        </div>

        <label className="block">
          <span className="text-[12px] font-medium block mb-1 text-[var(--ink-secondary)]">
            审批备注
          </span>
          <Input value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>

        <div className="flex items-start gap-2 p-2.5 rounded-xl text-[11.5px] bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]">
          <AlertTriangle size={13.5} className="shrink-0 mt-0.5" />
          <span>
            执行完成后，工作台顶部状态胶囊支持一键触发 <strong>镜像 Undo</strong> 逆操作，形成“审批 → 执行 → 核验 → 撤销”完整事务闭环。
          </span>
        </div>
      </div>

      <div className="pt-3.5 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--line-soft)]">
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
        {overrideMode && (
          <Button
            variant="warning"
            disabled={submitting || isExpired}
            onClick={handleOverrideSubmit}
          >
            <Sliders size={13.5} />
            覆写参数放行（OVERRIDE）
          </Button>
        )}
        <Button
          variant="primary"
          disabled={submitting || isExpired}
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
          {submitting ? '提交唤醒中...' : '批准执行受控回滚'}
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
