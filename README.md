# RelayFlow

**可恢复、可审批、可撤销、可评测的 Python AI Agent 工作流编排 IDE**（FastAPI + LangGraph 1.3 + FastMCP 4.x + AG-UI 1.0 + React 19 / React Flow）。

## 核心特性

- **IDE 级工作流画布与可拖拽双栏 Console**：React Flow 节点内置结构化参数行、顶部斜纹运行推进条、悬浮 Action Bar（快捷 Trace / 分叉重跑）与独立 Alt 分支句柄；底部 Console 支持拖拽调高，三视角切换「节点步骤 / AG-UI 协议流 / Host-Call 录制账本」，右侧实时预览结构化 Output/Request JSON。
- **三态 HITL 审批 + Dry-Run 预览 + TTL + 镜像 Undo**：`approval_gate`（零副作用纯中断）与 `mcp_execute_rollback`（写工具）物理分离；审批弹窗展示 `Before → After` 影响面与 TTL 倒计时，支持 **APPROVE / OVERRIDE（现场编辑 JSON 覆写参数）/ REJECT**；执行回滚后支持一键触发幂等 **镜像 Undo** 恢复原版本。
- **独立进程 FastMCP 双向安全护栏**：`backend/mcp_server/server.py` 经标准 MCP stdio 独立运行——**C2S 侧**执行白名单、SQL 注入、路径穿越与版本号硬拦截；**S2C 侧**实时将日志与指标中的数据库密码、Bearer/API Token、邮箱与手机号脱敏为 `[REDACTED:*]`。
- **Grounding 证据引用校验 + SHA-256 签名证据包**：`answer_verifier` 逐条校验诊断结论中的 `[KB-xxx]` 引用是否真实命中检索账本，未实证则标黄降级；工作台支持一键导出带 `SHA-256` 摘要的完整可审计 Evidence Bundle JSON。
- **Host-Call 录制快照 + Time-Travel 分叉 Diff**：所有检索、MCP 与 LLM 副作用自动记录为 `host_call_logs`，可一键固化为确定性 **0-Token Replay 快照**；从任意 Checkpoint 分叉重跑后，可在画布与节点抽屉开启 **父子分叉 Diff**，直观查看 `Δ latency / Δ tokens / Output Changed`。
- **20 题 A/B 消融评测看板 & 零 Key 完整真跑**：默认 `DEMO_MODE=replay` 零 API Key 即可跑通全部链路，填 `.env` 并设 `DEMO_MODE=live` 无缝切换真实大模型。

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

## 推荐亲自验收的 4 个核心场景

1. **三态审批 + Dry-Run + 镜像 Undo**：运行「支付回调 504 超时」→ 在审批弹窗核对 `Before → After` 预览与 TTL → 展开「现场覆写工具参数」体验 `OVERRIDE` 或直接批准 → 完成后点击顶部「镜像 Undo」撤销回滚并点击「证据包」下载 SHA-256 审计包。
2. **Time-Travel 分叉 + 画布 Diff + 0-Token 快照**：悬停任意节点点击「分叉重跑」修改规划提示词 → 在新分叉上点击顶部「分叉 Diff」对比节点耗时/Token/输出变化 → 点击「存快照」后在左侧「快照」栏一键触发 `0-Tok 重放`。
3. **FastMCP 双向护栏**：切到「MCP 双向护栏」，依次点击「S2C 实时脱敏」「红队越权」「红队注入」「镜像 Undo 演练」，查看 C2S 拦截计数与 S2C `[REDACTED:*]` 脱敏回执。
4. **20 题 A/B 消融评测**：切到「Eval 消融评测」，一键对比 Baseline 与 RelayFlow 各项指标。
