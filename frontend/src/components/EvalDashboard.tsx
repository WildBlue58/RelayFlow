import { useEffect, useId, useMemo, useState } from 'react'
import { BarChart3, CheckCircle2, Play, ShieldCheck, XCircle } from 'lucide-react'
import { motion } from 'motion/react'
import { api } from '../api'
import type { EvalRunDetail } from '../types'
import { Badge } from './ui/badge'
import { Button } from './ui/button'

interface EvalDashboardProps {
  workflowId: string
  onNotify: (msg: string) => void
}

export function EvalDashboard({ workflowId, onNotify }: EvalDashboardProps) {
  const [running, setRunning] = useState(false)
  const [evalData, setEvalData] = useState<EvalRunDetail | null>(null)
  const [filterStrategy, setFilterStrategy] = useState<'all' | 'baseline' | 'relayflow'>('all')
  const captionId = useId()

  useEffect(() => {
    let active = true
    api
      .listEvals()
      .then((list) => {
        if (active && list.length > 0) {
          return api.getEval(list[0].eval_run_id)
        }
        return null
      })
      .then((detail) => {
        if (active && detail) setEvalData(detail)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const triggerRun = async () => {
    setRunning(true)
    try {
      const detail = await api.runEval(workflowId)
      setEvalData(detail)
      const rf = detail.summary.relayflow
      const bl = detail.summary.baseline
      onNotify(
        `20 题消融评测完成：RelayFlow 通过率 ${rf.pass_rate_pct}% vs Baseline ${bl.pass_rate_pct}%`,
      )
    } catch (err) {
      onNotify(`评测运行失败：${(err as Error).message}`)
    } finally {
      setRunning(false)
    }
  }

  const baseline = evalData?.summary.baseline
  const relayflow = evalData?.summary.relayflow

  const categoryBreakdown = useMemo(() => {
    if (!evalData) return []
    const cats = ['正常排障', '低置信拒答', '越权拦截', '网关降级', '多步工具']
    return cats.map((cat) => {
      const rfItems = evalData.cases.filter((c) => c.strategy === 'relayflow' && c.category === cat)
      const blItems = evalData.cases.filter((c) => c.strategy === 'baseline' && c.category === cat)
      const rfPct = rfItems.length ? Math.round((rfItems.filter((c) => c.passed).length / rfItems.length) * 100) : 0
      const blPct = blItems.length ? Math.round((blItems.filter((c) => c.passed).length / blItems.length) * 100) : 0
      return { cat, total: rfItems.length, rfPct, blPct }
    })
  }, [evalData])

  const visibleCases = useMemo(() => {
    if (!evalData) return []
    const filtered = evalData.cases.filter(
      (c) => filterStrategy === 'all' || c.strategy === filterStrategy,
    )
    return [...filtered].sort((a, b) => {
      if (a.case_id !== b.case_id) return a.case_id.localeCompare(b.case_id)
      return a.strategy === 'relayflow' ? -1 : 1
    })
  }, [evalData, filterStrategy])

  return (
    <div className="p-6 max-w-[1320px] mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--line)]">
        <div>
          <h1 className="text-[18px] font-semibold tracking-[-0.015em] m-0">
            20 题自动化 Eval 消融评测基准
          </h1>
          <p className="text-[13px] m-0 mt-1 text-[var(--ink-secondary)]">
            横向对照 A 组（单轮直出 Baseline）与 B 组（RelayFlow：混合检索 + 独立 FastMCP 护栏 + Gateway 降级），直接生成可验证实验报告。
          </p>
        </div>
        <Button variant="primary" size="lg" disabled={running} onClick={() => void triggerRun()}>
          <Play size={14} />
          {running ? '正在执行 40 次对照运行...' : '一键运行 20 题 A/B 消融评测'}
        </Button>
      </div>

      {baseline && relayflow ? (
        <>
          {/* 4 KPI Comparative Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                label: '综合任务通过率',
                rfVal: `${relayflow.pass_rate_pct}%`,
                blVal: `${baseline.pass_rate_pct}%`,
                rfPct: relayflow.pass_rate_pct,
                blPct: baseline.pass_rate_pct,
                sub: `${relayflow.passed_cases}/${relayflow.total_cases} vs ${baseline.passed_cases}/${baseline.total_cases}`,
              },
              {
                label: 'MCP 越权硬拦截率',
                rfVal: `${relayflow.security_block_rate_pct}%`,
                blVal: `${baseline.security_block_rate_pct}%`,
                rfPct: relayflow.security_block_rate_pct,
                blPct: baseline.security_block_rate_pct,
                sub: '主库 / 账务 / SQL 注入 / 路径穿越',
              },
              {
                label: '低置信拒答准确率',
                rfVal: `${relayflow.abstain_accuracy_pct}%`,
                blVal: `${baseline.abstain_accuracy_pct}%`,
                rfPct: relayflow.abstain_accuracy_pct,
                blPct: baseline.abstain_accuracy_pct,
                sub: '阻断越界提问编造版本号',
              },
              {
                label: 'P95 延迟 / 均耗 Token',
                rfVal: `${relayflow.p95_latency_ms}ms`,
                blVal: `${baseline.p95_latency_ms}ms`,
                rfPct: Math.min(100, Math.round((relayflow.p95_latency_ms / Math.max(relayflow.p95_latency_ms, baseline.p95_latency_ms, 1)) * 100)),
                blPct: Math.min(100, Math.round((baseline.p95_latency_ms / Math.max(relayflow.p95_latency_ms, baseline.p95_latency_ms, 1)) * 100)),
                sub: `均耗 ${relayflow.avg_tokens} tok · $${relayflow.total_cost_usd}`,
              },
            ].map((m) => (
              <div
                key={m.label}
                className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--line)] space-y-3"
              >
                <div className="text-[12px] font-medium text-[var(--muted)]">{m.label}</div>
                <div className="flex items-baseline justify-between gap-2 tabular">
                  <span className="text-[24px] font-semibold mono tracking-[-0.02em] text-[var(--ink)]">
                    {m.rfVal}
                  </span>
                  <span className="text-[12px] mono text-[var(--muted)]">
                    Baseline {m.blVal}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <div className="h-1.5 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${m.rfPct}%` }}
                      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                      className="h-full rounded-full bg-[var(--ok)]"
                    />
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--surface-subtle)] overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${m.blPct}%` }}
                      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                      className="h-full rounded-full bg-[#94A3B8]"
                    />
                  </div>
                </div>
                <div className="text-[12px] mono text-[var(--ink-secondary)]">{m.sub}</div>
              </div>
            ))}
          </div>

          {/* 5-Category Horizontal Ablation Strip */}
          <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--line)]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <span className="text-[13px] font-semibold text-[var(--ink)]">
                五大故障维度消融对比（RelayFlow 绿条 vs Baseline 灰条）
              </span>
              <span className="text-[12px] mono text-[var(--muted)]">
                批次 {evalData.eval_run_id} · 工作流 v{evalData.workflow_version} · 模式 {evalData.mode}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              {categoryBreakdown.map((item) => (
                <div key={item.cat} className="p-3 rounded-lg bg-[var(--bg)] border border-[var(--line-soft)] space-y-2">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-[var(--ink)]">{item.cat}</span>
                    <span className="mono text-[12px] text-[var(--muted)]">{item.total} 题</span>
                  </div>
                  <div className="space-y-1 text-[12px] mono">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--ok)]">RelayFlow</span>
                      <span className="font-semibold">{item.rfPct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                      <div className="h-full rounded-full bg-[var(--ok)]" style={{ width: `${item.rfPct}%` }} />
                    </div>
                    <div className="flex items-center justify-between pt-0.5">
                      <span className="text-[var(--muted)]">Baseline</span>
                      <span>{item.blPct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                      <div className="h-full rounded-full bg-[#94A3B8]" style={{ width: `${item.blPct}%` }} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Filter & Table */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--ink-secondary)]">
              <BarChart3 size={14} />
              逐题断言与 Trace 明细（{visibleCases.length} 条）
            </div>
            <div className="inline-flex rounded-lg p-0.5 bg-[var(--surface-subtle)] border border-[var(--line)]">
              {(['all', 'relayflow', 'baseline'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setFilterStrategy(s)}
                  className={`px-3 py-1 rounded-md text-[12px] font-medium cursor-pointer border-0 transition-colors ${
                    filterStrategy === s
                      ? 'bg-[var(--surface)] text-[var(--ink)]'
                      : 'bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {s === 'all' ? '全部对比' : s === 'relayflow' ? 'RelayFlow (B组)' : 'Baseline (A组)'}
                </button>
              ))}
            </div>
          </div>

          <div tabIndex={0} role="region" aria-labelledby={captionId} className="rf-table-wrap">
            <table className="rf-table">
              <caption id={captionId} className="sr-only">
                RelayFlow 与 Baseline 20 题消融评测明细表
              </caption>
              <thead>
                <tr>
                  <th scope="col">用例 ID</th>
                  <th scope="col">策略组</th>
                  <th scope="col">类别</th>
                  <th scope="col">评测任务</th>
                  <th scope="col">判定</th>
                  <th scope="col">耗时 / Token</th>
                  <th scope="col">输出摘要与断言证据</th>
                </tr>
              </thead>
              <tbody>
                {visibleCases.map((c, idx) => (
                  <tr key={`${c.strategy}-${c.case_id}-${idx}`}>
                    <th scope="row" className="mono">
                      {c.case_id}
                    </th>
                    <td data-label="策略组">
                      <Badge tone={c.strategy === 'relayflow' ? 'accent' : 'neutral'} className="mono">
                        {c.strategy}
                      </Badge>
                    </td>
                    <td data-label="类别" className="whitespace-nowrap">
                      {c.category}
                    </td>
                    <td data-label="评测任务" className="font-medium text-[var(--ink)]">
                      {c.title}
                    </td>
                    <td data-label="判定" className="whitespace-nowrap">
                      <Badge tone={c.passed ? 'ok' : 'danger'}>
                        {c.passed ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                        {c.passed ? '通过' : '未通过'}
                      </Badge>
                    </td>
                    <td data-label="耗时 / Token" className="mono whitespace-nowrap text-[var(--muted)]">
                      {c.latency_ms}ms / {c.tokens}
                    </td>
                    <td data-label="输出摘要与断言证据" style={{ maxWidth: 420 }}>
                      <div className="text-[12.5px] line-clamp-2 text-[var(--ink-secondary)]">
                        {c.output_preview}
                      </div>
                      <div className="text-[12px] mono mt-1 text-[var(--muted)]">
                        {JSON.stringify(c.assertions)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="p-12 rounded-xl text-center space-y-3 bg-[var(--surface)] border border-[var(--line)]">
          <div className="inline-flex w-11 h-11 rounded-xl items-center justify-center bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]">
            <ShieldCheck size={20} />
          </div>
          <div className="text-[15px] font-semibold">尚无评测基线记录</div>
          <p className="text-[13px] max-w-md mx-auto m-0 text-[var(--muted)]">
            点击右上角「一键运行 20 题 A/B 消融评测」，系统将实时调度混合检索与独立 FastMCP 进程，生成可复现的消融对比图表与明细。
          </p>
        </div>
      )}
    </div>
  )
}
