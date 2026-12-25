import { useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Layers,
  Radio,
  Terminal,
} from 'lucide-react'
import type { AGUIEnvelope, HostCallLogItem, NodeTraceEntry } from '../types'
import { Badge } from './ui/badge'
import { Button } from './ui/button'

interface EventTimelineDockProps {
  events: AGUIEnvelope[]
  traces: Record<string, NodeTraceEntry>
  hostCalls: HostCallLogItem[]
  activeRunId: string | null
  onSelectNode: (nodeId: string) => void
}

type DockMode = 'steps' | 'events' | 'host_calls'

function eventTone(type: string): 'accent' | 'ok' | 'warn' | 'danger' | 'neutral' {
  if (type.includes('ERROR')) return 'danger'
  if (type.includes('CUSTOM') || type.includes('INTERRUPT') || type.includes('UNDONE')) return 'warn'
  if (type.includes('FINISHED')) return 'ok'
  if (type.includes('TOOL') || type.includes('STEP_STARTED') || type.includes('TEXT_MESSAGE')) return 'accent'
  return 'neutral'
}

function traceTone(status: string): 'accent' | 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'succeeded') return 'ok'
  if (status === 'warning' || status === 'waiting') return 'warn'
  if (status === 'blocked' || status === 'failed') return 'danger'
  if (status === 'running') return 'accent'
  return 'neutral'
}

export function EventTimelineDock({
  events,
  traces,
  hostCalls,
  activeRunId,
  onSelectNode,
}: EventTimelineDockProps) {
  const [expanded, setExpanded] = useState(true)
  const [height, setHeight] = useState(208)
  const [dragging, setDragging] = useState(false)
  const [mode, setMode] = useState<DockMode>('steps')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [payloadView, setPayloadView] = useState<'output' | 'request'>('output')
  const [copied, setCopied] = useState(false)
  const dragStartRef = useRef<{ y: number; h: number } | null>(null)

  const traceList = useMemo(() => Object.values(traces), [traces])

  const startResize = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault()
    setDragging(true)
    setExpanded(true)
    dragStartRef.current = { y: ev.clientY, h: height }

    const onMove = (moveEv: PointerEvent) => {
      if (!dragStartRef.current) return
      const delta = dragStartRef.current.y - moveEv.clientY
      const next = Math.max(136, Math.min(440, dragStartRef.current.h + delta))
      setHeight(next)
    }
    const onUp = () => {
      setDragging(false)
      dragStartRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const inspectorPayload = useMemo(() => {
    if (mode === 'steps') {
      const target =
        traceList.find((t) => `step:${t.node_id}` === selectedKey) ||
        traceList[traceList.length - 1] ||
        null
      if (!target) return null
      return {
        title: `STEP · ${target.node_id}`,
        subtitle: `${target.latency_ms} ms · ${target.tokens} tok`,
        summary: target.summary,
        data: target.output,
        altData: {
          node_id: target.node_id,
          status: target.status,
          latency_ms: target.latency_ms,
          tokens: target.tokens,
          finished_at: target.finished_at,
        },
      }
    }
    if (mode === 'host_calls') {
      const target =
        hostCalls.find((c) => `hc:${c.seq}` === selectedKey) ||
        hostCalls[hostCalls.length - 1] ||
        null
      if (!target) return null
      return {
        title: `HOST-CALL #${target.seq} · ${target.target}`,
        subtitle: `${target.call_kind} · ${target.latency_ms} ms${target.replayed_from_snapshot ? ' · 0-TOK REPLAY' : ''}`,
        summary: `节点 ${target.node_id} 记录于 ${new Date(target.created_at).toLocaleTimeString()}`,
        data: target.response,
        altData: target.request,
      }
    }
    const target =
      events.find((e) => `ev:${e.seq}` === selectedKey) ||
      events[events.length - 1] ||
      null
    if (!target) return null
    return {
      title: `AG-UI #${target.seq} · ${target.event.type}`,
      subtitle: target.nodeId || 'run-level',
      summary: new Date(target.createdAt).toLocaleTimeString(),
      data: target.event,
      altData: {
        seq: target.seq,
        nodeId: target.nodeId,
        createdAt: target.createdAt,
      },
    }
  }, [events, hostCalls, mode, selectedKey, traceList])

  const shownJson = useMemo(() => {
    if (!inspectorPayload) return ''
    const obj = payloadView === 'output' ? inspectorPayload.data : inspectorPayload.altData
    return JSON.stringify(obj, null, 2)
  }, [inspectorPayload, payloadView])

  const handleCopy = async () => {
    if (!shownJson) return
    try {
      await navigator.clipboard.writeText(shownJson)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="shrink-0 border-t border-[var(--line)] bg-[var(--surface)] select-none">
      {/* Top Resize Grip */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="拖拽调整底部控制台高度"
        data-dragging={dragging}
        onPointerDown={startResize}
        className="rf-resize-handle"
      />

      {/* IDE Console Toolbar */}
      <div className="h-9 px-3.5 flex items-center justify-between gap-3 bg-[var(--surface-subtle)] border-b border-[var(--line-soft)]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink)] bg-transparent border-0 p-0 cursor-pointer"
          >
            <Terminal size={13} className="text-[var(--accent)]" />
            <span>Execution Console</span>
            {expanded ? (
              <ChevronDown size={14} className="text-[var(--muted)]" />
            ) : (
              <ChevronUp size={14} className="text-[var(--muted)]" />
            )}
          </button>

          <div className="flex items-center gap-1 pl-2 border-l border-[var(--line)]">
            {(
              [
                { key: 'steps', label: '节点步骤', count: traceList.length, Icon: Layers },
                { key: 'events', label: 'AG-UI 流', count: events.length, Icon: Radio },
                { key: 'host_calls', label: 'Host-Call 账本', count: hostCalls.length, Icon: Database },
              ] as const
            ).map(({ key, label, count, Icon }) => {
              const active = mode === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setMode(key)
                    setSelectedKey(null)
                    if (!expanded) setExpanded(true)
                  }}
                  className={`h-6 px-2 rounded-md border-0 text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                      : 'bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  <Icon size={11.5} />
                  {label}
                  <span className="mono text-[10.5px] opacity-80">({count})</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="hidden md:flex items-center gap-3 text-[11.5px] mono text-[var(--muted)]">
          <span>{activeRunId ? `stream:${activeRunId}` : 'idle'}</span>
          <span>拖拽顶边调高 · 悬停节点可分叉重跑</span>
        </div>
      </div>

      {/* Dual-Pane Sim-style Console Body */}
      {expanded && (
        <div
          style={{ height }}
          className="grid grid-cols-1 lg:grid-cols-12 overflow-hidden select-text"
        >
          {/* Left Execution / Event / Host-Call Table */}
          <div className="lg:col-span-6 overflow-y-auto border-r border-[var(--line-soft)] divide-y divide-[var(--line-soft)]">
            {mode === 'steps' &&
              (traceList.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12px] text-[var(--muted)] px-4">
                  启动工作流后，此处将按执行顺序展示每个节点的状态、耗时与 Token 指标。
                </div>
              ) : (
                traceList.map((tr) => {
                  const k = `step:${tr.node_id}`
                  const isActive =
                    selectedKey === k ||
                    (selectedKey === null && tr.node_id === traceList[traceList.length - 1]?.node_id)
                  return (
                    <button
                      key={tr.node_id}
                      type="button"
                      onClick={() => {
                        setSelectedKey(k)
                        onSelectNode(tr.node_id)
                      }}
                      className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left border-0 cursor-pointer transition-colors ${
                        isActive ? 'bg-[var(--accent-soft)]' : 'bg-transparent hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <Badge tone={traceTone(tr.status)} className="mono text-[11px] shrink-0">
                          {tr.status}
                        </Badge>
                        <div className="min-w-0">
                          <div className="mono text-[12px] font-semibold text-[var(--ink)] truncate">
                            {tr.node_id}
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-secondary)] truncate">
                            {tr.summary}
                          </div>
                        </div>
                      </div>
                      <div className="mono text-[11.5px] text-[var(--muted)] shrink-0 text-right">
                        <div>{tr.latency_ms} ms</div>
                        <div>{tr.tokens} tok</div>
                      </div>
                    </button>
                  )
                })
              ))}

            {mode === 'events' &&
              (events.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12px] text-[var(--muted)] px-4">
                  暂无 AG-UI 1.0 协议事件（支持断线 Last-Event-ID 补发）。
                </div>
              ) : (
                [...events].reverse().map((ev) => {
                  const k = `ev:${ev.seq}`
                  const isActive =
                    selectedKey === k ||
                    (selectedKey === null && ev.seq === events[events.length - 1]?.seq)
                  return (
                    <button
                      key={ev.seq}
                      type="button"
                      onClick={() => {
                        setSelectedKey(k)
                        if (ev.nodeId) onSelectNode(ev.nodeId)
                      }}
                      className={`w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left border-0 cursor-pointer transition-colors ${
                        isActive ? 'bg-[var(--accent-soft)]' : 'bg-transparent hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="mono text-[11.5px] text-[var(--muted)] w-7 shrink-0">
                          #{ev.seq}
                        </span>
                        <Badge tone={eventTone(ev.event.type)} className="mono text-[11px]">
                          {ev.event.type}
                        </Badge>
                        {ev.nodeId && (
                          <span className="mono text-[11.5px] text-[var(--ink-secondary)] truncate">
                            {ev.nodeId}
                          </span>
                        )}
                      </div>
                      <span className="mono text-[11.5px] text-[var(--muted)] shrink-0">
                        {new Date(ev.createdAt).toLocaleTimeString()}
                      </span>
                    </button>
                  )
                })
              ))}

            {mode === 'host_calls' &&
              (hostCalls.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12px] text-[var(--muted)] px-4">
                  暂无 Host-Call 录制账本。所有检索/MCP/LLM 副作用将自动落盘，可固化为零 Token Replay 快照。
                </div>
              ) : (
                hostCalls.map((hc) => {
                  const k = `hc:${hc.seq}`
                  const isActive =
                    selectedKey === k ||
                    (selectedKey === null && hc.seq === hostCalls[hostCalls.length - 1]?.seq)
                  return (
                    <button
                      key={hc.seq}
                      type="button"
                      onClick={() => {
                        setSelectedKey(k)
                        onSelectNode(hc.node_id)
                      }}
                      className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left border-0 cursor-pointer transition-colors ${
                        isActive ? 'bg-[var(--accent-soft)]' : 'bg-transparent hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="mono text-[11.5px] text-[var(--muted)] w-6 shrink-0">
                          #{hc.seq}
                        </span>
                        <Badge tone={hc.replayed_from_snapshot ? 'ok' : 'accent'} className="mono text-[11px]">
                          {hc.call_kind}
                        </Badge>
                        <span className="mono text-[12px] font-medium text-[var(--ink)] truncate">
                          {hc.target}
                        </span>
                        {hc.replayed_from_snapshot && (
                          <Badge tone="ok" className="mono text-[10.5px]">
                            0-TOK REPLAY
                          </Badge>
                        )}
                      </div>
                      <span className="mono text-[11.5px] text-[var(--muted)] shrink-0">
                        {hc.latency_ms} ms
                      </span>
                    </button>
                  )
                })
              ))}
          </div>

          {/* Right Structured Output / Payload Inspector */}
          <div className="lg:col-span-6 flex flex-col min-h-0 bg-[#FAFBFD]">
            {inspectorPayload ? (
              <>
                <div className="px-3.5 py-1.5 border-b border-[var(--line-soft)] flex items-center justify-between gap-2 bg-[var(--surface)] shrink-0">
                  <div className="min-w-0">
                    <span className="mono text-[11.5px] font-semibold text-[var(--ink)]">
                      {inspectorPayload.title}
                    </span>
                    <span className="mono text-[11px] text-[var(--muted)] ml-2">
                      {inspectorPayload.subtitle}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPayloadView('output')}
                      className={`h-6 px-2 rounded border-0 text-[11px] mono cursor-pointer ${
                        payloadView === 'output'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                          : 'bg-transparent text-[var(--muted)]'
                      }`}
                    >
                      Output
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayloadView('request')}
                      className={`h-6 px-2 rounded border-0 text-[11px] mono cursor-pointer ${
                        payloadView === 'request'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                          : 'bg-transparent text-[var(--muted)]'
                      }`}
                    >
                      {mode === 'host_calls' ? 'Request' : 'Meta'}
                    </button>
                    <Button variant="ghost" size="sm" className="h-6 px-1.5" onClick={() => void handleCopy()}>
                      {copied ? <Check size={12} className="text-[var(--ok)]" /> : <Copy size={12} />}
                    </Button>
                  </div>
                </div>
                <div className="p-2.5 overflow-y-auto flex-1">
                  <pre className="m-0 p-2.5 rounded-lg bg-[#0F172A] text-[#E2E8F0] mono text-[11.5px] overflow-x-auto leading-relaxed">
                    {shownJson}
                  </pre>
                </div>
              </>
            ) : (
              <div className="h-full flex items-center justify-center text-[12px] text-[var(--muted)]">
                选择左侧任意步骤、事件或 Host-Call 记录，实时检视结构化 JSON 载荷。
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
