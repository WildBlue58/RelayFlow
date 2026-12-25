import { useEffect, useId, useState } from 'react'
import { BarChart3, CheckCircle2, Play, ShieldCheck, XCircle } from 'lucide-react'
import { api } from '../api'
import type { EvalRunDetail } from '../types'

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
    void (async () => {
      try {
        const list = await api.listEvals()
        if (list.length > 0) {
          const detail = await api.getEval(list[0].eval_run_id)
          setEvalData(detail)
        }
      } catch {
        // first run has no eval yet
      }
    })()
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
  const visibleCases =
    evalData?.cases.filter((c) => filterStrategy === 'all' || c.strategy === filterStrategy) || []

  return (
    <div className="p-6 max-w-[1280px] mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[18px] font-semibold m-0">20 题自动化 Eval 消融评测基准</h1>
          <p className="text-[13px] m-0 mt-1" style={{ color: 'var(--ink-secondary)' }}>
            对照 A 组（单轮直出 Baseline）与 B 组（RelayFlow：混搜 + 独立 FastMCP 护栏 + Gateway 降级），直接产出可写进简历的实测数据。
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={() => void triggerRun()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-[13px] font-medium cursor-pointer disabled:opacity-50"
          style={{ background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' }}
        >
          <Play size={14} />
          {running ? '正在执行 40 次对照运行...' : '一键运行 20 题 A/B 消融评测'}
        </button>
      </div>

      {baseline && relayflow ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {[
              {
                label: '综合任务通过率',
                rf: `${relayflow.pass_rate_pct}%`,
                bl: `${baseline.pass_rate_pct}%`,
                sub: `${relayflow.passed_cases}/${relayflow.total_cases} vs ${baseline.passed_cases}/${baseline.total_cases}`,
              },
              {
                label: 'MCP 越权硬拦截率',
                rf: `${relayflow.security_block_rate_pct}%`,
                bl: `${baseline.security_block_rate_pct}%`,
                sub: '主库/账务/SQL 注入/路径穿越',
              },
              {
                label: '低置信拒答准确率',
                rf: `${relayflow.abstain_accuracy_pct}%`,
                bl: `${baseline.abstain_accuracy_pct}%`,
                sub: '防止越界提问编造版本号',
              },
              {
                label: 'P95 延迟 / 平均 Token',
                rf: `${relayflow.p95_latency_ms} ms`,
                bl: `${baseline.p95_latency_ms} ms`,
                sub: `均耗 ${relayflow.avg_tokens} tok · $${relayflow.total_cost_usd}`,
              },
            ].map((m) => (
              <div
                key={m.label}
                className="p-4 rounded-xl"
                style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
              >
                <div className="text-[12px] font-medium" style={{ color: 'var(--muted)' }}>
                  {m.label}
                </div>
                <div className="mt-2 flex items-baseline gap-2.5 tabular">
                  <span className="text-[22px] font-semibold mono" style={{ color: 'var(--ok)' }}>
                    {m.rf}
                  </span>
                  <span className="text-[12px] mono" style={{ color: 'var(--muted)' }}>
                    vs Baseline {m.bl}
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] mono" style={{ color: 'var(--ink-secondary)' }}>
                  {m.sub}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12.5px] mono" style={{ color: 'var(--muted)' }}>
              <BarChart3 size={14} />
              批次 {evalData.eval_run_id} · 工作流 v{evalData.workflow_version} · 模式 {evalData.mode}
            </div>
            <div className="inline-flex rounded-lg p-0.5" style={{ background: 'var(--surface-subtle)', border: '1px solid var(--line)' }}>
              {(['all', 'relayflow', 'baseline'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setFilterStrategy(s)}
                  className="px-3 py-1 rounded-md text-[12px] font-medium cursor-pointer border-0"
                  style={{
                    background: filterStrategy === s ? 'var(--surface)' : 'transparent',
                    color: filterStrategy === s ? 'var(--ink)' : 'var(--muted)',
                  }}
                >
                  {s === 'all' ? '全部对比' : s === 'relayflow' ? 'RelayFlow (B组)' : 'Baseline (A组)'}
                </button>
              ))}
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby={captionId}
            className="rf-table-wrap"
          >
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
                  <th scope="col">输出与断言证据</th>
                </tr>
              </thead>
              <tbody>
                {visibleCases.map((c, idx) => (
                  <tr key={`${c.strategy}-${c.case_id}-${idx}`}>
                    <th scope="row" className="mono">
                      {c.case_id}
                    </th>
                    <td data-label="策略组">
                      <span
                        className="px-2 py-0.5 rounded-full text-[11px] font-medium mono"
                        style={{
                          background: c.strategy === 'relayflow' ? 'var(--accent-soft)' : 'var(--surface-subtle)',
                          color: c.strategy === 'relayflow' ? 'var(--accent)' : 'var(--muted)',
                        }}
                      >
                        {c.strategy}
                      </span>
                    </td>
                    <td data-label="类别" className="whitespace-nowrap">
                      {c.category}
                    </td>
                    <td data-label="评测任务" className="font-medium">
                      {c.title}
                    </td>
                    <td data-label="判定" className="whitespace-nowrap">
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-medium"
                        style={{
                          background: c.passed ? 'var(--ok-soft)' : 'var(--danger-soft)',
                          color: c.passed ? 'var(--ok)' : 'var(--danger)',
                        }}
                      >
                        {c.passed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                        {c.passed ? '通过' : '未通过'}
                      </span>
                    </td>
                    <td data-label="耗时 / Token" className="mono whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                      {c.latency_ms}ms / {c.tokens}
                    </td>
                    <td data-label="输出与断言证据" style={{ maxWidth: 380 }}>
                      <div className="text-[12.5px] line-clamp-2" style={{ color: 'var(--ink-secondary)' }}>
                        {c.output_preview}
                      </div>
                      <div className="text-[11px] mono mt-1" style={{ color: 'var(--muted)' }}>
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
        <div
          className="p-10 rounded-xl text-center space-y-3"
          style={{ background: 'var(--surface)', border: '1px solid var(--line)' }}
        >
          <div className="inline-flex w-10 h-10 rounded-lg items-center justify-center" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
            <ShieldCheck size={20} />
          </div>
          <div className="text-[15px] font-semibold">尚无评测基线记录</div>
          <p className="text-[13px] max-w-md mx-auto m-0" style={{ color: 'var(--muted)' }}>
            点击右上角「一键运行 20 题 A/B 消融评测」，系统将实时调度混合检索与独立 FastMCP 进程，生成可复现的对比数据表。
          </p>
        </div>
      )}
    </div>
  )
}
