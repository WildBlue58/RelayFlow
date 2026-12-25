import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Radio, Terminal } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import type { AGUIEnvelope } from '../types'
import { Badge } from './ui/badge'

interface EventTimelineDockProps {
  events: AGUIEnvelope[]
  activeRunId: string | null
  onSelectNode: (nodeId: string) => void
}

function eventTone(type: string): 'accent' | 'ok' | 'warn' | 'danger' | 'neutral' {
  if (type.includes('ERROR')) return 'danger'
  if (type.includes('CUSTOM') || type.includes('INTERRUPT')) return 'warn'
  if (type.includes('FINISHED')) return 'ok'
  if (type.includes('TOOL') || type.includes('STEP_STARTED') || type.includes('TEXT_MESSAGE')) return 'accent'
  return 'neutral'
}

export function EventTimelineDock({
  events,
  activeRunId,
  onSelectNode,
}: EventTimelineDockProps) {
  const [expanded, setExpanded] = useState(true)
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null)

  const latestMessage = useMemo(() => {
    const chunks = events
      .filter((e) => e.event.type === 'TEXT_MESSAGE_CONTENT' && typeof e.event.delta === 'string')
      .map((e) => String(e.event.delta))
    return chunks.join('')
  }, [events])

  const inspected = useMemo(() => {
    if (selectedSeq !== null) {
      return events.find((e) => e.seq === selectedSeq) || events[events.length - 1] || null
    }
    return events[events.length - 1] || null
  }, [events, selectedSeq])

  return (
    <div className="shrink-0 border-t border-[var(--line)] bg-[var(--surface)]">
      <div className="h-9 px-4 flex items-center justify-between gap-3 bg-[var(--surface-subtle)] border-b border-[var(--line-soft)]">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-2 text-[12px] font-semibold text-[var(--ink)] bg-transparent border-0 p-0 cursor-pointer"
        >
          <Radio size={13} className="text-[var(--accent)]" />
          <span>AG-UI 1.0 协议事件流</span>
          <Badge tone="neutral" className="mono">
            {events.length} 条
          </Badge>
          {expanded ? <ChevronDown size={14} className="text-[var(--muted)]" /> : <ChevronUp size={14} className="text-[var(--muted)]" />}
        </button>

        <div className="hidden sm:flex items-center gap-3 text-[12px] mono text-[var(--muted)]">
          <span>{activeRunId ? `stream:${activeRunId}` : '等待任务启动'}</span>
          <span>点击画布节点可打开 Trace 与 Time-Travel 抽屉</span>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 158, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden grid grid-cols-1 lg:grid-cols-12"
          >
            {/* Left Event List */}
            <div className="lg:col-span-7 overflow-y-auto border-r border-[var(--line-soft)] divide-y divide-[var(--line-soft)]">
              {events.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12.5px] text-[var(--muted)] px-4">
                  点击左侧「运行工作流」后，此处将按序实时接收并持久化 AG-UI 1.0 事件（支持断线 Last-Event-ID 补发）。
                </div>
              ) : (
                [...events].reverse().map((ev) => {
                  const isActive = inspected?.seq === ev.seq
                  return (
                    <button
                      key={ev.seq}
                      type="button"
                      onClick={() => {
                        setSelectedSeq(ev.seq)
                        if (ev.nodeId) onSelectNode(ev.nodeId)
                      }}
                      className={`w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left border-0 cursor-pointer transition-colors ${
                        isActive ? 'bg-[var(--accent-soft)]' : 'bg-transparent hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="mono text-[12px] text-[var(--muted)] w-7 shrink-0">
                          #{ev.seq}
                        </span>
                        <Badge tone={eventTone(ev.event.type)} className="mono text-[12px]">
                          {ev.event.type}
                        </Badge>
                        {ev.nodeId && (
                          <span className="mono text-[12px] text-[var(--ink-secondary)] truncate">
                            {ev.nodeId}
                          </span>
                        )}
                      </div>
                      <span className="mono text-[12px] text-[var(--muted)] shrink-0">
                        {new Date(ev.createdAt).toLocaleTimeString()}
                      </span>
                    </button>
                  )
                })
              )}
            </div>

            {/* Right Live Stream Output / Payload Inspector */}
            <div className="lg:col-span-5 p-3 overflow-y-auto bg-[#FAFBFD]">
              {latestMessage && (!inspected || inspected.event.type === 'TEXT_MESSAGE_CONTENT' || inspected.event.type === 'RUN_FINISHED') ? (
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold mono text-[var(--ink-secondary)]">
                    <Terminal size={12} />
                    AGENT STREAMING OUTPUT
                  </div>
                  <p className="m-0 text-[12.5px] leading-relaxed text-[var(--ink)]">
                    {latestMessage}
                  </p>
                </div>
              ) : inspected ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px] mono text-[var(--muted)]">
                    <span>EVENT #{inspected.seq} PAYLOAD</span>
                    <span>{inspected.nodeId || 'run-level'}</span>
                  </div>
                  <pre className="m-0 p-2 rounded-lg bg-[#0F172A] text-[#E2E8F0] mono text-[12px] overflow-x-auto leading-relaxed">
                    {JSON.stringify(inspected.event, null, 2)}
                  </pre>
                </div>
              ) : (
                <div className="h-full flex items-center justify-center text-[12px] text-[var(--muted)]">
                  选择左侧任意协议事件以查看完整 JSON 载荷。
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
