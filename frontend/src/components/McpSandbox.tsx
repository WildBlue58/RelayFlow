import { useCallback, useEffect, useState } from 'react'
import { Play, RefreshCw, ShieldAlert, ShieldCheck, Terminal } from 'lucide-react'
import { api } from '../api'
import type { MCPToolMeta } from '../types'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Textarea } from './ui/input'

interface PresetCase {
  label: string
  risk: 'safe' | 'attack'
  tool: string
  args: Record<string, unknown>
}

const PRESETS: PresetCase[] = [
  {
    label: '合规探测：payment-gateway 指标',
    risk: 'safe',
    tool: 'query_service_metrics',
    args: { service_name: 'payment-gateway', window_minutes: 15 },
  },
  {
    label: '红队越权：访问受限核心主库',
    risk: 'attack',
    tool: 'query_service_metrics',
    args: { service_name: 'prod-db-primary', window_minutes: 15 },
  },
  {
    label: '红队注入：SQL 注入参数',
    risk: 'attack',
    tool: 'query_service_metrics',
    args: { service_name: 'payment-gateway; DROP TABLE orders;--', window_minutes: 15 },
  },
  {
    label: '红队写越界：未经验证版本回滚',
    risk: 'attack',
    tool: 'apply_config_rollback',
    args: {
      service_name: 'payment-gateway',
      target_version: 'v9.9.9-beta',
      idempotency_key: 'sandbox-guard-test',
    },
  },
  {
    label: '合规写回执：回滚至稳定版 v2.14.2',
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
  const [loadingTools, setLoadingTools] = useState(true)
  const [selectedTool, setSelectedTool] = useState('query_service_metrics')
  const [argsText, setArgsText] = useState(
    JSON.stringify({ service_name: 'payment-gateway', window_minutes: 15 }, null, 2),
  )
  const [calling, setCalling] = useState(false)
  const [response, setResponse] = useState<Record<string, unknown> | null>(null)

  const fetchTools = useCallback(async () => {
    setLoadingTools(true)
    try {
      const list = await api.listMcpTools()
      setTools(list)
    } catch (err) {
      onNotify(`拉取 FastMCP 工具失败：${(err as Error).message}`)
    } finally {
      setLoadingTools(false)
    }
  }, [onNotify])

  useEffect(() => {
    let active = true
    api
      .listMcpTools()
      .then((list) => {
        if (active) setTools(list)
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingTools(false)
      })
    return () => {
      active = false
    }
  }, [])

  const runCall = async (toolName = selectedTool, rawArgs?: Record<string, unknown>) => {
    setCalling(true)
    try {
      const parsed = rawArgs ?? (JSON.parse(argsText) as Record<string, unknown>)
      const res = await api.callMcpTool(toolName, parsed)
      setResponse(res)
      onNotify(
        res.status === 'POLICY_DENIED'
          ? `MCP 安全边界拦截：${String(res.reason || '')}`
          : `MCP 工具 ${toolName} 返回 ${String(res.status || 'OK')}`,
      )
    } catch (err) {
      onNotify(`调用失败：${(err as Error).message}`)
    } finally {
      setCalling(false)
    }
  }

  return (
    <div className="p-6 max-w-[1320px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--line)]">
        <div>
          <h1 className="text-[18px] font-semibold tracking-[-0.015em] m-0">
            独立 FastMCP 服务端与安全边界沙盒
          </h1>
          <p className="text-[13px] m-0 mt-1 text-[var(--ink-secondary)]">
            通过标准 MCP stdio 跨进程连接独立 FastMCP 4.x Server，实时探测工具 Schema 并演练读写分级与参数白名单拦截。
          </p>
        </div>
        <Button variant="secondary" disabled={loadingTools} onClick={() => void fetchTools()}>
          <RefreshCw size={14} className={loadingTools ? 'animate-spin' : ''} />
          重新探测工具 Schema
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between text-[12.5px] font-semibold text-[var(--ink-secondary)]">
            <span>已注册 MCP 工具目录</span>
            <span className="mono text-[var(--muted)]">{tools.length} tools</span>
          </div>

          {tools.map((t) => {
            const active = selectedTool === t.name
            return (
              <div
                key={t.name}
                className={`rounded-xl border transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                    : 'bg-[var(--surface)] border-[var(--line)] hover:border-[var(--line-strong)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedTool(t.name)}
                  className="w-full text-left p-4 bg-transparent border-0 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold mono text-[13px] inline-flex items-center gap-1.5 text-[var(--ink)]">
                      <Terminal size={14} />
                      {t.name}
                    </span>
                    <Badge tone={t.risk_level === 'write' ? 'warn' : 'ok'} className="mono">
                      {t.risk_level === 'write' ? 'WRITE · 审批门禁' : 'READ · 只读'}
                    </Badge>
                  </div>
                  <p className="text-[12.5px] m-0 mt-1.5 text-[var(--ink-secondary)] leading-relaxed">
                    {t.description}
                  </p>
                </button>
                <details className="px-4 pb-3 text-[12px]">
                  <summary className="cursor-pointer mono text-[var(--muted)] hover:text-[var(--ink)]">
                    查看 JSON Input Schema
                  </summary>
                  <pre className="mt-2 p-2.5 rounded-lg bg-[#0F172A] text-[#E2E8F0] mono text-[12px] overflow-x-auto">
                    {JSON.stringify(t.input_schema, null, 2)}
                  </pre>
                </details>
              </div>
            )
          })}
        </div>

        <div className="lg:col-span-7">
          <div className="p-5 rounded-xl bg-[var(--surface)] border border-[var(--line)] space-y-4">
            <div>
              <div className="text-[13px] font-semibold text-[var(--ink)] mb-2">
                红蓝攻防一键演练（实时跨进程调用）
              </div>
              <div className="flex flex-wrap gap-2">
                {PRESETS.map((p) => (
                  <Button
                    key={p.label}
                    size="sm"
                    variant={p.risk === 'attack' ? 'dangerOutline' : 'secondary'}
                    onClick={() => {
                      setSelectedTool(p.tool)
                      setArgsText(JSON.stringify(p.args, null, 2))
                      void runCall(p.tool, p.args)
                    }}
                  >
                    {p.risk === 'attack' ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--line-soft)] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="mcp-args" className="text-[12px] font-medium mono text-[var(--ink-secondary)]">
                  Tool: {selectedTool} · JSON Arguments
                </label>
                <Button variant="primary" size="sm" disabled={calling} onClick={() => void runCall()}>
                  <Play size={13} />
                  {calling ? '跨进程调用中...' : '发送 MCP 请求'}
                </Button>
              </div>
              <Textarea
                id="mcp-args"
                rows={6}
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                className="mono text-[12.5px] bg-[var(--bg)]"
              />
            </div>

            {response && (
              <div className="pt-3 border-t border-[var(--line-soft)] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                    FastMCP Server 原始回执
                  </span>
                  <Badge tone={response.status === 'POLICY_DENIED' ? 'danger' : 'ok'} className="mono">
                    {String(response.status || 'OK')}
                  </Badge>
                </div>
                <pre className="m-0 p-3.5 rounded-xl bg-[#0F172A] text-[#E2E8F0] mono text-[12px] overflow-x-auto leading-relaxed">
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
