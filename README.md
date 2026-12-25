# RelayFlow

**可恢复、可审批、可评测的 Python AI Agent 工作流编排工作台**（FastAPI + LangGraph 1.3 + FastMCP 4.x + AG-UI 1.0 + React 19 / React Flow）。

## 核心特性

- **Durable Execution 与崩溃恢复**：基于 `LangGraph` 持久化 Checkpoint，高危写动作在 `approval_gate` 节点挂起（与 `mcp_execute_rollback` 写节点物理分离）；重启 FastAPI 后刷新页面可精确恢复至原审批节点，并通过幂等键防止重复点击引发二次写操作。
- **Time-Travel 分叉重放**：点击画布上任意历史节点打开非阻塞 Trace 抽屉，覆盖规划 Prompt 或开启超时模拟后直接从该 Checkpoint 派生新分支对比轨迹。
- **独立进程 FastMCP 安全边界**：`backend/mcp_server/server.py` 通过标准 MCP stdio 协议独立运行，按 `[read]` / `[write]` 风险分级，对受限核心资产（`prod-db-primary`、`billing-ledger`）、SQL 注入、路径穿越与未验证版本号执行硬拦截。
- **AG-UI 1.0 标准事件流**：后端通过 `ag-ui-protocol` 推送 `RUN_*` / `STEP_*` / `TOOL_CALL_*` / `TEXT_MESSAGE_*` / `STATE_DELTA` 事件，支持 `Last-Event-ID` 断线补发（可选接入 Redis Streams）。
- **20 题 A/B 消融评测看板**：一键对比 A 组（单轮直出 Baseline）与 B 组（RelayFlow：双路混合检索 RRF + 独立 MCP 护栏 + Gateway 超时降级），输出通过率、越权拦截率、低置信拒答率、P95 延迟与 Token 成本。
- **零 Key 完整真跑**：默认 `DEMO_MODE=replay`（FastAPI / LangGraph Checkpoint / 独立 FastMCP / AG-UI SSE 100% 真实运行，仅模型输出确定性回放）；在 `.env` 填入任意 OpenAI-compatible Key 并设 `DEMO_MODE=live` 即可切换真实大模型。

## 快速启动（30 秒本地体验）

### 1. 启动 Python 后端（端口 `8000`）

```bash
cd D:/Projects/RelayFlow/backend
uv run uvicorn app.main:app --reload --port 8000
```

### 2. 启动前端工作台（端口 `5173`）

新开一个终端：

```bash
cd D:/Projects/RelayFlow/frontend
pnpm dev
```

打开浏览器访问 `http://localhost:5173`。

> 可选进阶：若需启用 PostgreSQL (`pgvector`) 与 Redis Streams，在根目录执行 `docker compose up -d` 并参考 `.env.example` 配置 `.env`。

## 推荐亲自验收的 3 个核心场景

1. **崩溃恢复 + 幂等审批**：在「工作流画布」选择「支付 504 超时（完整审批回滚）」运行 → 停在审批弹窗时直接关闭并重启 `uvicorn` → 刷新浏览器，验证任务自动恢复至审批弹窗 → 批准后观察受控回滚回执。
2. **MCP 越权硬拦截**：切到「MCP 安全沙盒」，依次点击「越权拦截：访问受限核心主库」「注入拦截：SQL 注入参数」「写边界拦截：未经验证版本回滚」，核验独立 FastMCP 进程返回的 `POLICY_DENIED`。
3. **20 题 A/B 消融评测**：切到「Eval 消融评测」，点击「一键运行 20 题 A/B 消融评测」，查看 Baseline 与 RelayFlow 的实时对照数据与断言证据。
