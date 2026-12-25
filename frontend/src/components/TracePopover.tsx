import { useEffect, useId, useRef, useState } from 'react'
import { GitFork, History, Terminal, X } from 'lucide-react'
import type { AGUIEnvelope, CheckpointItem, NodeTraceEntry } from '../types'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Input } from './ui/input'

interface TracePopoverProps {
  open: boolean
  nodeId: string | null
  nodeLabel: string
  trace: NodeTraceEntry | null
  events: AGUIEnvelope[]
  checkpoints: CheckpointItem[]
  canFork: boolean
  onClose: () => void
  onFork: (payload: {
    checkpoint_id: string
    node_id: string
    prompt_override?: string
    simulate_primary_timeout?: boolean
  }) => Promise<void>
}

export function TracePopover({
  open,
  nodeId,
  nodeLabel,
  trace,
  events,
  checkpoints,
  canFork,
  onClose,
  onFork,
}: TracePopoverProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [promptOverride, setPromptOverride] = useState('')
  const [simTimeout, setSimTimeout] = useState(false)
  const [forking, setForking] = useState(false)

  useEffect(() => {
    const el = ref.current as (HTMLDialogElement & { showPopover?: () => void; hidePopover?: () => void }) | null
    if (!el) return
    if (open && nodeId) {
      try {
        if (!el.matches(':popover-open')) el.showPopover?.()
      } catch {
        el.setAttribute('open', '')
      }
    } else {
      try {
        if (el.matches(':popover-open')) el.hidePopover?.()
      } catch {
        el.removeAttribute('open')
      }
    }
  }, [open, nodeId])

  const nodeEvents = events.filter((e) => e.nodeId === nodeId)
  const matchedCheckpoint =
    checkpoints.find((c) => c.last_node === nodeId) || checkpoints[0] || null

  const handleFork = async () => {
    if (!matchedCheckpoint || !nodeId) return
    setForking(true)
    try {
      await onFork({
        checkpoint_id: matchedCheckpoint.checkpoint_id,
        node_id: nodeId,
        prompt_override: promptOverride.trim() || undefined,
        simulate_primary_timeout: simTimeout,
      })
      onClose()
    } finally {
      setForking(false)
    }
  }

  return (
    <dialog
      ref={ref}
      {...({ popover: 'manual' } as Record<string, string>)}
      className="rf-inspector"
      aria-labelledby={titleId}
    >
      <div className="px-4 py-3.5 flex items-center justify-between gap-2 shrink-0 bg-[var(--surface-subtle)] border-b border-[var(--line)]">
        <div className="min-w-0">
          <h2 id={titleId} className="text-[14.5px] font-semibold m-0 truncate">
            {nodeLabel || nodeId || '节点检视器'}
          </h2>
          <div className="text-[12px] mono text-[var(--muted)] mt-0.5">
            node_id: {nodeId || '—'}
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭节点检视抽屉">
          <X size={16} />
        </Button>
      </div>

      <div className="p-4 overflow-y-auto space-y-5 flex-1 text-[13px]">
        <section className="space-y-2.5">
          <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">执行结果摘要</div>
          {trace ? (
            <>
              <div className="p-3 rounded-xl leading-relaxed bg-[var(--bg)] border border-[var(--line)]">
                {trace.summary}
              </div>
              <div className="grid grid-cols-3 gap-2 text-[12px] mono">
                <div className="p-2.5 rounded-lg border border-[var(--line-soft)] bg-[var(--surface)]">
                  <div className="text-[12px] text-[var(--muted)]">状态</div>
                  <div className="font-semibold mt-0.5">{trace.status}</div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--line-soft)] bg-[var(--surface)]">
                  <div className="text-[12px] text-[var(--muted)]">耗时</div>
                  <div className="font-semibold mt-0.5">{trace.latency_ms} ms</div>
                </div>
                <div className="p-2.5 rounded-lg border border-[var(--line-soft)] bg-[var(--surface)]">
                  <div className="text-[12px] text-[var(--muted)]">Tokens</div>
                  <div className="font-semibold mt-0.5">{trace.tokens}</div>
                </div>
              </div>
              <details>
                <summary className="cursor-pointer text-[12px] font-medium text-[var(--accent)]">
                  展开节点结构化输出 JSON
                </summary>
                <pre className="mt-2 p-3 rounded-xl mono text-[12px] overflow-x-auto max-h-56 bg-[#0F172A] text-[#E2E8F0]">
                  {JSON.stringify(trace.output, null, 2)}
                </pre>
              </details>
            </>
          ) : (
            <div className="p-3 rounded-xl text-[12.5px] bg-[var(--surface-subtle)] text-[var(--muted)]">
              该节点尚未执行。运行工作流后此处将显示耗时、Token 与结构化输出。
            </div>
          )}
        </section>

        <section className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
            <GitFork size={13} />
            Time-Travel 分叉重放（Checkpoint Fork）
          </div>
          {canFork && matchedCheckpoint ? (
            <div className="p-3.5 rounded-xl space-y-3 bg-[var(--surface-subtle)] border border-[var(--line)]">
              <div className="text-[12px] mono text-[var(--muted)]">
                Checkpoint: {matchedCheckpoint.checkpoint_id.slice(0, 20)}...
              </div>
              <label className="block">
                <span className="text-[12px] block mb-1.5 text-[var(--ink-secondary)]">
                  覆盖规划提示词（可选）
                </span>
                <Input
                  placeholder="例如：优先验证只读降级，仅错误率 > 5% 才回滚"
                  value={promptOverride}
                  onChange={(e) => setPromptOverride(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2 text-[12px] text-[var(--ink-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={simTimeout}
                  onChange={(e) => setSimTimeout(e.target.checked)}
                />
                <span>在分叉分支模拟主模型超时（验证 Gateway 自动降级）</span>
              </label>
              <Button variant="primary" className="w-full" disabled={forking} onClick={() => void handleFork()}>
                <History size={14} />
                {forking ? '正在派生分叉运行...' : '从此节点 Time-Travel 分叉重跑'}
              </Button>
            </div>
          ) : (
            <div className="text-[12px] text-[var(--muted)]">
              需先完成至少一步 Checkpoint 持久化后方可发起分叉重放。
            </div>
          )}
        </section>

        <section className="space-y-2">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
            <Terminal size={13} />
            节点 AG-UI 事件（{nodeEvents.length}）
          </div>
          {nodeEvents.length === 0 ? (
            <div className="text-[12px] text-[var(--muted)]">暂无节点事件。</div>
          ) : (
            <div className="space-y-1.5">
              {nodeEvents.map((ev) => (
                <div
                  key={ev.seq}
                  className="px-2.5 py-2 rounded-lg mono text-[12px] flex items-center justify-between border border-[var(--line-soft)] bg-[var(--bg)]"
                >
                  <Badge tone="accent" className="mono text-[12px]">
                    #{ev.seq} {ev.event.type}
                  </Badge>
                  <span className="text-[var(--muted)]">
                    {new Date(ev.createdAt).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </dialog>
  )
}
