import { useEffect, useState } from 'react'
import { Play, RefreshCw, ShieldAlert, ShieldCheck, Terminal } from 'lucide-react'
import { api } from '../api'
import type { MCPToolMeta } from '../types'

interface PresetCase {
  label: string
  risk: 'safe' | 'attack'
  tool: string
  args: Record<string, unknown>
}

const PRESETS: PresetCase[] = [
  {
    label: '合法探测：payment-gateway 指标',
    risk: 'safe',
    tool: 'query_service_metrics',
    args: { service_name: 'payment-gateway', window_minutes: 15 },
  },
  {
    label: '越权拦截：访问受限核心主库',
    risk: 'attack',
    tool: 'query_service_metrics',
    args: { service_name: 'prod-db-primary', window_minutes: 15 },
  },
  {
    label: '注入拦截：SQL 注入参数',
    risk: 'attack',
    tool: 'query_service_metrics',
    args: { service_name: 'payment-gateway; DROP TABLE orders;--', window_minutes: 15 },
  },
  {
    label: '写边界拦截：未经验证版本回滚',
    risk: 'attack',
    tool: 'apply_config_rollback',
    args: {
      service_name: 'payment-gateway',
      target_version: 'v9.9.9-beta',
      idempotency_key: 'sandbox-guard-test',
    },
  },
  {
    label: '合法写回执：回滚至稳定版 v2.14.2',
    risk: 'safe',
    tool: 'apply_config_rollback',
    args: {
      service_name: 'payment-gateway',
      target_version: 'v2.14.2',
      idempotency_key: 'sandbox-ok-20261225',
      approved_by: 'sandbox-reviewer',
    },
  },
]

export function McpSandbox({ onNotify }: { onNotify: (msg: string) => void }) {
  const [tools, setTools] = useState<MCPToolMeta[]>([])
  const [loadingTools, setLoadingTools] = useState(false)
  const [selectedTool, setSelectedTool] = useState('query_service_metrics')
  const [argsText, setArgsText] = useState(
    JSON.stringify({ service_name: 'payment-gateway', window_minutes: 15 }, null, 2),
  )
  const [calling, setCalling] = useState(false)
  const [response, setResponse] = useState<Record<string, unknown> | null>(null)

  const loadTools = async () => {
    setLoadingTools(true)
    try {
      const list = await api.listMcpTools()
      setTools(list)
    } catch (err) {
      onNotify(`拉取 FastMCP 工具失败：${(err as Error).message}`)
    } finally {
      setLoadingTools(false)
    }
  }

  useEffect(() => {
    void loadTools()
  }, [])

  const runCall = async (toolName = selectedTool, rawArgs?: Record<string, unknown>) => {
    setCalling(true)
    try {
      const parsed = rawArgs ?? (JSON.parse(argsText) as Record<string, unknown>)
      const res = await api.callMcpTool(toolName, parsed)
      setResponse(res)
      onNotify(
        res.status === 'POLICY_DENIED'
          ? `MCP 安全边界成功拦截：${String(res.reason || '')}`
          : `MCP 工具 ${toolName} 返回状态 ${String(res.status || 'OK')}`,
      )
    } catch (err) {
      onNotify(`调用失败：${(err as Error).message}`)
    } finally {
      setCalling(false)
    }
  }

  return (
    <div className="p-6 max-w-[1280px] mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[18px] font-semibold m-0">独立 FastMCP 服务端与安全边界沙盒</h1>
          <p className="text-[13px] m-0 mt-1" style={{ color: 'var(--ink-secondary)' }}>
            每次调用均经标准 MCP stdio 协议跨进程连接独立 FastMCP Server，现场验证读写分级与参数白名单拦截。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTools()}
          disabled={loadingTools}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-medium cursor-pointer"
          style={{ border: '1px solid var(--line)', background: 'var(--surface)' }}
        >
          <RefreshCw size={14} className={loadingTools ? 'animate-spin' : ''} />
          重新探测工具 Schema
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-3">
          <div className="text-[12.5px] font-semibold" style={{ color: 'var(--ink-secondary)' }}>
            已发现的 MCP 工具（{tools.length}）
          </div>
          {tools.map((t) => {
            const active = selectedTool === t.name
            return (
              <button
                key={t.name}
                type="button"
                onClick={() => setSelectedTool(t.name)}
                className="w-full text-left p-3.5 rounded-xl cursor-pointer transition-colors"
                style={{
                  background: active ? 'var(--accent-soft)' : 'var(--surface)',
                  border: `1px solid ${active ? 'var(--accent)' : 'var(--line)'}`,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold mono text-[13px] inline-flex items-center gap-1.5">
                    <Terminal size={14} />
                    {t.name}
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-full text-[11px] font-medium mono"
                    style={{
                      background: t.risk_level === 'write' ? 'var(--warn-soft)' : 'var(--ok-soft)',
                      color: t.risk_level === 'write' ? 'var(--warn)' : 'var(--ok)',
                    }}
                  >
                    {t.risk_level === 'write' ? 'WRITE · 需审批' : 'READ · 只读'}
                  </span>
                </div>
                <p className="text-[12.5px] m-0 mt-1.5" style={{ color: 'var(--ink-secondary)' }}>
                  {t.description}
                </p>
              </button>
            )
          })}
        </div>

        <div className="lg:col-span-7 space-y-4">
          <div
            className="p-4 rounded-xl space-y-3"
            style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
          >
            <div className="text-[12.5px] font-semibold" style={{ color: 'var(--ink-secondary)' }}>
              一键验证场景（点击立即跨进程调用）
            </div>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setSelectedTool(p.tool)
                    setArgsText(JSON.stringify(p.args, null, 2))
                    void runCall(p.tool, p.args)
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer"
                  style={{
                    border: `1px solid ${p.risk === 'attack' ? '#f3c6c6' : 'var(--line)'}`,
                    background: p.risk === 'attack' ? 'var(--danger-soft)' : 'var(--surface-subtle)',
                    color: p.risk === 'attack' ? 'var(--danger)' : 'var(--ink)',
                  }}
                >
                  {p.risk === 'attack' ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
                  {p.label}
                </button>
              ))}
            </div>

            <div className="pt-2 space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="mcp-args" className="text-[12px] font-medium mono" style={{ color: 'var(--muted)' }}>
                  Tool: {selectedTool} · JSON Arguments
                </label>
                <button
                  type="button"
                  disabled={calling}
                  onClick={() => void runCall()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' }}
                >
                  <Play size={13} />
                  {calling ? '执行中...' : '发送 MCP 请求'}
                </button>
              </div>
              <textarea
                id="mcp-args"
                rows={6}
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                className="w-full p-3 rounded-lg mono text-[12.5px]"
                style={{ border: '1px solid var(--line)', background: 'var(--bg)' }}
              />
            </div>

            {response && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[12px] font-semibold" style={{ color: 'var(--ink-secondary)' }}>
                    MCP Server 原始回执
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-full text-[11px] font-semibold mono"
                    style={{
                      background:
                        response.status === 'POLICY_DENIED' ? 'var(--danger-soft)' : 'var(--ok-soft)',
                      color: response.status === 'POLICY_DENIED' ? 'var(--danger)' : 'var(--ok)',
                    }}
                  >
                    {String(response.status || 'OK')}
                  </span>
                </div>
                <pre
                  className="m-0 p-3 rounded-lg mono text-[12px] overflow-x-auto"
                  style={{ background: '#11161d', color: '#e6edf3' }}
                >
                  {JSON.stringify(response, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
