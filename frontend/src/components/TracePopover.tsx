import { useEffect, useId, useRef, useState } from 'react'
import { GitFork, History, Terminal, X } from 'lucide-react'
import type { AGUIEnvelope, CheckpointItem, NodeTraceEntry } from '../types'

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
        if (!el.matches(':popover-open')) {
          el.showPopover?.()
        }
      } catch {
        el.setAttribute('open', '')
      }
    } else {
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover?.()
        }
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
      <div
        className="px-4 py-3 flex items-center justify-between gap-2 shrink-0"
        style={{ background: 'var(--surface-subtle)', borderBottom: '1px solid var(--line)' }}
      >
        <div>
          <h2 id={titleId} className="text-[14px] font-semibold m-0">
            {nodeLabel || nodeId || '节点检视器'}
          </h2>
          <div className="text-[11px] mono" style={{ color: 'var(--muted)' }}>
            node_id: {nodeId || '—'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭节点检视抽屉"
          className="p-1.5 rounded-md border-0 bg-transparent cursor-pointer"
          style={{ color: 'var(--ink-secondary)' }}
        >
          <X size={16} />
        </button>
      </div>

      <div className="p-4 overflow-y-auto space-y-4 flex-1 text-[13px]">
        <section>
          <div className="text-[12px] font-semibold mb-1.5" style={{ color: 'var(--ink-secondary)' }}>
            执行结果摘要
          </div>
          {trace ? (
            <div className="space-y-2">
              <div
                className="p-3 rounded-lg leading-relaxed"
                style={{ background: 'var(--bg)', border: '1px solid var(--line)' }}
              >
                {trace.summary}
              </div>
              <div className="grid grid-cols-3 gap-2 text-[12px] mono">
                <div className="p-2 rounded-md" style={{ border: '1px solid var(--line-soft)' }}>
                  <div style={{ color: 'var(--muted)' }}>状态</div>
                  <div className="font-semibold mt-0.5">{trace.status}</div>
                </div>
                <div className="p-2 rounded-md" style={{ border: '1px solid var(--line-soft)' }}>
                  <div style={{ color: 'var(--muted)' }}>耗时</div>
                  <div className="font-semibold mt-0.5">{trace.latency_ms} ms</div>
                </div>
                <div className="p-2 rounded-md" style={{ border: '1px solid var(--line-soft)' }}>
                  <div style={{ color: 'var(--muted)' }}>Tokens</div>
                  <div className="font-semibold mt-0.5">{trace.tokens}</div>
                </div>
              </div>
              <details>
                <summary className="cursor-pointer text-[12px] font-medium" style={{ color: 'var(--accent)' }}>
                  查看结构化输出 JSON
                </summary>
                <pre
                  className="mt-2 p-2.5 rounded-lg mono text-[11.5px] overflow-x-auto max-h-56"
                  style={{ background: '#11161d', color: '#e6edf3' }}
                >
                  {JSON.stringify(trace.output, null, 2)}
                </pre>
              </details>
            </div>
          ) : (
            <div
              className="p-3 rounded-lg text-[12.5px]"
              style={{ background: 'var(--surface-subtle)', color: 'var(--muted)' }}
            >
              该节点尚未产生执行记录。点击顶部「运行工作流」后可实时观察节点 Trace。
            </div>
          )}
        </section>

        <section>
          <div className="flex items-center gap-1.5 text-[12px] font-semibold mb-1.5" style={{ color: 'var(--ink-secondary)' }}>
            <GitFork size={13} />
            Time-Travel 分叉重放（Checkpoint Fork）
          </div>
          {canFork && matchedCheckpoint ? (
            <div
              className="p-3 rounded-lg space-y-2.5"
              style={{ background: 'var(--surface-subtle)', border: '1px solid var(--line)' }}
            >
              <div className="text-[11.5px] mono" style={{ color: 'var(--muted)' }}>
                基线 Checkpoint: {matchedCheckpoint.checkpoint_id.slice(0, 18)}...
              </div>
              <label className="block">
                <span className="text-[12px] block mb-1" style={{ color: 'var(--ink-secondary)' }}>
                  覆盖规划提示词（可选，验证策略变更）
                </span>
                <input
                  type="text"
                  placeholder="例如：优先验证只读降级方案，仅在错误率>5%时回滚"
                  value={promptOverride}
                  onChange={(e) => setPromptOverride(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-md text-[12.5px]"
                  style={{ border: '1px solid var(--line)', background: 'var(--surface)' }}
                />
              </label>
              <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={simTimeout}
                  onChange={(e) => setSimTimeout(e.target.checked)}
                />
                <span>在分叉分支模拟主模型 429 超时，触发 Gateway 自动降级</span>
              </label>
              <button
                type="button"
                disabled={forking}
                onClick={handleFork}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[12.5px] font-medium cursor-pointer disabled:opacity-50"
                style={{ background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' }}
              >
                <History size={14} />
                {forking ? '正在派生分叉运行...' : '从此节点 Time-Travel 分叉重跑'}
              </button>
            </div>
          ) : (
            <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
              需先完成至少一步 Checkpoint 落盘后方可从此节点发起分叉重放。
            </div>
          )}
        </section>

        <section>
          <div className="flex items-center gap-1.5 text-[12px] font-semibold mb-1.5" style={{ color: 'var(--ink-secondary)' }}>
            <Terminal size={13} />
            AG-UI 1.0 协议事件流（{nodeEvents.length}）
          </div>
          {nodeEvents.length === 0 ? (
            <div className="text-[12px]" style={{ color: 'var(--muted)' }}>暂无节点事件。</div>
          ) : (
            <div className="space-y-1.5">
              {nodeEvents.map((ev) => (
                <div
                  key={ev.seq}
                  className="p-2 rounded-md mono text-[11px]"
                  style={{ border: '1px solid var(--line-soft)', background: 'var(--bg)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold" style={{ color: 'var(--accent)' }}>
                      #{ev.seq} {ev.event.type}
                    </span>
                    <span style={{ color: 'var(--muted)' }}>
                      {new Date(ev.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </dialog>
  )
}
