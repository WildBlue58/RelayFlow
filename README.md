<div align="center">

# RelayFlow

**可恢复、可审批、可撤销、可评测的 Python AI Agent 工作流编排 IDE**

将多步 Agent 从“不可复现的黑盒脚本”，升级为具备 **持久化断点、三态人工审批、双向 MCP 护栏、0-Token 确定性回放与自动化消融评测** 的生产级编排工作台。

<p>
  <a href="https://WildBlue58.github.io/RelayFlow/"><img src="https://img.shields.io/badge/在线体验-GitHub_Pages_Demo-F97316?style=flat-square&logo=githubpages&logoColor=white" alt="在线体验 GitHub Pages Demo" /></a>
  <a href="./README.md"><img src="https://img.shields.io/badge/语言-简体中文-2563EB?style=flat-square" alt="简体中文" /></a>
  <a href="./README_EN.md"><img src="https://img.shields.io/badge/Language-English-475569?style=flat-square" alt="English" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="License: MIT" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Python-3.12+-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.12+" />
  <img src="https://img.shields.io/badge/FastAPI-0.115+-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/LangGraph-1.3-1C3C3C?style=flat-square" alt="LangGraph 1.3" />
  <img src="https://img.shields.io/badge/FastMCP-4.x_stdio-6D28D9?style=flat-square" alt="FastMCP 4.x" />
  <img src="https://img.shields.io/badge/AG--UI-1.0_SSE-0F766E?style=flat-square" alt="AG-UI 1.0" />
  <img src="https://img.shields.io/badge/React-19_+_React_Flow-2563EB?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/Demo-Zero_API_Key-16A34A?style=flat-square" alt="Zero API Key" />
</p>

<p>
  <a href="#为什么做-relayflow"><strong>为什么做</strong></a> ·
  <a href="#产品实景"><strong>产品实景</strong></a> ·
  <a href="#系统架构"><strong>系统架构</strong></a> ·
  <a href="#核心工程能力"><strong>核心能力</strong></a> ·
  <a href="#30-秒快速上手"><strong>快速上手</strong></a> ·
  <a href="#核心验收剧本"><strong>验收剧本</strong></a> ·
  <a href="#api-与项目结构"><strong>API 与目录</strong></a>
</p>

<br />

<img src="docs/screenshots/relayflow-demo.gif" alt="RelayFlow 完整实操演示：IDE 画布运行 → 三态 HITL 审批预览 → Grounding 核验 → FastMCP S2C 脱敏 → 20 题 A/B 消融评测" width="100%" />

<sub>实机录屏：一键发起工作流 → LangGraph 断点挂起与三态 HITL 审批（Dry-Run 预览 + TTL）→ 恢复执行与 Grounding 证据核验 → FastMCP 双向护栏 S2C 脱敏 → 20 题 A/B 消融评测</sub>

</div>

---

## 为什么做 RelayFlow

生产环境里的多步 Agent 往往因为四个工程难题难以落地：**状态脆弱、写操作失控、调试烧钱、结论不可审计**。

| 常见 Agent Demo 的痛点 | RelayFlow 的运行时解法 |
| :--- | :--- |
| **进程重启即失忆**：等待人工审批或服务重启后上下文全部丢失 | **LangGraph 持久化 Checkpoint**（SQLite WAL / PostgreSQL），支持中断挂起、进程恢复与任意节点 Time-Travel 分叉 |
| **高危工具裸奔**：模型幻觉直接触发变更写操作，出事无法回滚 | **读写物理隔离 + 三态 HITL 门禁**：审批前提供 Dry-Run `Before → After` 影响面与 TTL，支持 `APPROVE / OVERRIDE / REJECT` 及一键幂等 **镜像 Undo** |
| **工具边界形同虚设**：Prompt 注入、SQL 注入越权访问，或日志泄密回流给 LLM | **独立进程 FastMCP 双向护栏**：`C2S` 侧白名单/注入/契约硬拦截，`S2C` 侧实时将 DB 密码、Token、邮箱与手机号脱敏为 `[REDACTED:*]` |
| **调试与评测成本高**：改一行提示词就重跑整条链路，且无法量化改动收益 | **Host-Call 副作用录制 + 0-Token Replay + 20 题 A/B 消融**：录制所有外部调用固化为确定性快照，并内置 Baseline 对比评测看板 |

---

## 产品实景

以下截图均来自本地真实前后端运行态（默认零 API Key 模式全链路真跑，无静态 Mock 拼图）：

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/hitl-dryrun-approval.png" alt="三态 HITL 审批门禁与 Dry-Run 预览" width="100%" />
      <p><strong>三态 HITL 审批 + Dry-Run 影响面 + TTL</strong><br />高危写操作在纯中断节点挂起，审批弹窗展示 <code>Before → After</code> 指标预览、300s TTL 倒计时、幂等键及 JSON 参数现场覆写（<code>OVERRIDE</code>）。</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/mcp-bidirectional-guard.png" alt="独立进程 FastMCP 双向安全护栏沙盒" width="100%" />
      <p><strong>独立进程 FastMCP 双向护栏沙盒</strong><br />跨进程 stdio 调用真实 FastMCP 4.x Server，内置一键红队演练：验证 <code>C2S</code> 越权/SQL 注入硬拦截与 <code>S2C</code> 实时 <code>[REDACTED:*]</code> 脱敏报告。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/eval-ablation-benchmark.png" alt="20 题自动化 A/B 消融评测看板" width="100%" />
      <p><strong>20 题自动化 A/B 消融评测基准</strong><br />横向对比单轮 Baseline 与 RelayFlow 编排引擎在正常排障、低置信拒答、越权拦截、网关降级与多步工具 5 大维度的通过率、延迟与 Token 成本。</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/hero-canvas-diff.png" alt="Time-Travel 分叉重跑与画布级 Diff" width="100%" />
      <p><strong>Time-Travel 分叉重跑 + 画布级节点 Diff</strong><br />从任意历史 Checkpoint 修改规划提示词发起分叉，顶部一键开启父子 Diff，在画布节点上直接查看 <code>Δ latency / Δ tokens / Output Changed</code>。</p>
    </td>
  </tr>
</table>

---

## 系统架构

```mermaid
flowchart LR
    subgraph FE["Frontend Workbench (React 19 · React Flow · Tailwind v4)"]
        Canvas["IDE 画布<br/>结构化节点 / 悬浮操作栏 / 分叉 Diff"]
        Modal["三态 HITL 弹窗<br/>Dry-Run · TTL · OVERRIDE"]
        Console["双栏 Execution Console<br/>步骤 / AG-UI 流 / Host-Call 账本"]
        Sandbox["MCP 双向沙盒 & 20 题 Eval 看板"]
    end

    subgraph BE["Backend Runtime (FastAPI · LangGraph 1.3 · AG-UI 1.0)"]
        API["REST + SSE API<br/>(AG-UI 1.0 EventBus)"]
        subgraph DAG["6-Node Durable StateGraph"]
            N1["1. hybrid_retriever<br/>BM25 + Vector RRF"]
            N2["2. mcp_diagnostics<br/>只读探测"]
            N3["3. llm_planner<br/>Primary/Fallback Gateway"]
            N4["4. approval_gate<br/>零副作用 interrupt()"]
            N5["5. mcp_execute_rollback<br/>受控写操作 + 幂等键"]
            N6["6. answer_verifier<br/>Grounding 实证核验"]
            N1 --> N2 --> N3
            N3 -->|需写操作| N4
            N3 -->|低置信/只读| N6
            N4 -->|APPROVE / OVERRIDE| N5 --> N6
            N4 -->|REJECT| N6
        end
        Eval["Eval Runner<br/>20-Case A/B Ablation"]
    end

    subgraph BOUNDARY["Security · Persistence · Audit Boundary"]
        MCP["FastMCP 4.x 独立子进程 (stdio)<br/>C2S 白名单/注入拦截 · S2C PII/密钥脱敏 · 镜像 Undo"]
        DB[("SQLite WAL / PostgreSQL<br/>Checkpoints · host_call_logs · replay_snapshots")]
        Bundle["SHA-256 Evidence Bundle<br/>可审计完整证据包"]
    end

    FE <-->|"REST / AG-UI SSE"| API
    API --> DAG
    API --> Eval
    N2 <-->|"MCP stdio"| MCP
    N5 <-->|"MCP stdio"| MCP
    Sandbox <-->|"MCP stdio"| MCP
    DAG <--> DB
    DB --> Bundle
```

---

## 核心工程能力

### 1. IDE 级工作流画布与可拖拽双栏 Console
- **高信息密度节点卡片**：每个节点内置结构化参数 KV 行、顶部斜纹运行推进条、悬浮 Action Bar（一键打开 Trace 或发起分叉重跑）以及独立 Alt 条件分支句柄。
- **精确分支路径着色**：依据实际执行轨迹高亮已通过连线，未命中的条件旁路保持虚线灰态，避免视觉误导。
- **可拖拽双栏 Execution Console**：支持自由调整高度，左侧在 **节点步骤 / AG-UI 协议流 / Host-Call 录制账本** 间切换，右侧提供结构化 Output / Request JSON 预览与一键复制。

### 2. 三态 HITL 审批、Dry-Run 预览、TTL 与镜像 Undo
- **中断门禁与执行物理分离**：`approval_gate` 为零副作用纯 `interrupt()` 节点，杜绝“审批阶段误触发写操作”；写工具独立封装在 `mcp_execute_rollback`。
- **事前预览 + 时效管控**：审批弹窗实时渲染 `Before → After` 影响面（版本号、错误率、P99 延迟）及 300 秒 TTL 倒计时，超时自动阻断脏审批。
- **三态恢复与一键撤销**：支持 `APPROVE`、`OVERRIDE`（现场修改工具 JSON 参数，校验安全边界后放行）与 `REJECT`；回滚落地后可在顶部一键触发幂等 **镜像 Undo** 恢复变更前版本。

### 3. 独立进程 FastMCP 双向安全护栏
- **真实跨进程隔离**：`backend/mcp_server/server.py` 通过标准 MCP `stdio` 协议作为独立常驻子进程运行，运行时动态探测工具 JSON Schema。
- **C2S（Client → Server）策略硬拦截**：对服务白名单、能力契约（`ops.config.rollback.v1`）、版本号合法性、SQL 注入与路径穿越进行服务端强校验。
- **S2C（Server → Client）敏感信息实时脱敏**：在工具返回进入 LLM 上下文前，自动将数据库连接串密码、Bearer/API Token、邮箱与手机号替换为 `[REDACTED:*]` 并附带脱敏统计报告。

### 4. Grounding 证据引用校验与 SHA-256 签名证据包
- **防幻觉引用实证**：`answer_verifier` 逐条比对诊断结论中的 `[KB-xxx]` 引用与实际检索账本，全部命中标记 `VERIFIED`，存在未实证引用或超低置信度时自动降级警示。
- **可审计证据包导出**：一键下载包含运行轨迹、审批签核记录、Grounding 核验结果、Host-Call 账本与 `SHA-256` 完整性摘要的 JSON Evidence Bundle。

### 5. Host-Call 录制、0-Token 确定性快照与 Time-Travel 分叉 Diff
- **副作用录制账本**：所有混合检索、MCP 读写与 LLM Gateway 调用自动落库至 `host_call_logs`。
- **0-Token 确定性 Replay**：将任意已完成任务固化为 `replay_snapshots`，后续回放直接从录制账本重演整条 DAG，零模型 Token 消耗且结果可复现。
- **父子分叉画布 Diff**：从任意 Checkpoint 修改规划提示词分叉重跑后，调用 `/api/runs/{run_id}/diff` 自动计算节点级 `Δ latency / Δ tokens / Output Changed` 并直接标注在画布节点上。

### 6. 20 题自动化 A/B 消融评测与零 Key 真跑
- **内置可复现评测集**：覆盖正常排障、低置信拒答、越权拦截、模型超时降级与多步工具编排 5 类共 20 道评测题（40 条 A/B 对照记录）。
- **零门槛体验与平滑切真**：默认 `DEMO_MODE=replay` 无需任何 API Key 即可跑通完整 FastAPI + LangGraph + FastMCP + AG-UI 链路；配置 `.env` 设 `DEMO_MODE=live` 即可无缝接入 DeepSeek / OpenAI 兼容模型。

---

## 技术栈选型

| 层级 | 核心技术 | 工程职责 |
| :--- | :--- | :--- |
| **前端工作台** | React 19 · TypeScript · Vite 8 · Tailwind CSS v4 · `@xyflow/react` 13 · Motion | IDE 画布编排、分叉 Diff 可视化、双栏 Execution Console、MCP 沙盒与 Eval 看板 |
| **编排与流协议** | FastAPI · LangGraph 1.3 · `ag-ui-protocol` 1.0 · Pydantic v2 | 6 节点持久化状态机、`interrupt()` / `Command(resume=...)`、标准 AG-UI SSE 事件推送 |
| **工具安全边界** | FastMCP 4.x (`stdio` 独立子进程) | 跨进程工具发现、C2S 策略硬拦截、S2C 敏感脱敏、幂等写操作与镜像 Undo |
| **状态与可观测** | SQLite WAL（默认）/ PostgreSQL `pgvector` + Redis Streams · Langfuse（可选） | Checkpoint 持久化、Host-Call 录制账本、0-Token 快照与可选生产级扩展 |

---

## 30 秒快速上手

> **免安装在线试玩**：直接打开 **[https://WildBlue58.github.io/RelayFlow/](https://WildBlue58.github.io/RelayFlow/)**（浏览器内置沙盒模式，支持完整交互体验画布、三态审批、Undo、MCP 双向护栏与 20 题 A/B 评测；如需真实 SQLite WAL 持久化与跨进程 FastMCP `stdio` 后端，请按下方本地启动）。

### 环境要求
- **Python 3.12+** 与 [`uv`](https://docs.astral.sh/uv/)
- **Node.js 20+** 与 [`pnpm`](https://pnpm.io/)

### 1. 克隆项目并启动 Python 后端（端口 `8000`）

```bash
git clone https://github.com/WildBlue58/RelayFlow.git
cd RelayFlow/backend
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

### 2. 启动前端工作台（端口 `5173`）

新开一个终端：

```bash
cd RelayFlow/frontend
pnpm install
pnpm dev
```

打开浏览器访问 **`http://localhost:5173`**，默认处于 `REPLAY 零 Key 真跑` 模式，无需任何 API Key 即可完整体验全部功能。

### 可选：切换真实大模型 / PostgreSQL + Redis

```bash
cp .env.example .env
# 在 .env 中设置 DEMO_MODE=live 并填写 LLM_BASE_URL / LLM_API_KEY
# 如需切换 PostgreSQL (pgvector) + Redis Streams，先执行：
docker compose up -d
```

---

## 核心验收剧本

启动后建议按以下 4 个场景亲自体验：

1. **三态审批 + Dry-Run + 镜像 Undo + 证据包**
   - 选择预设场景「支付回调 504 超时」点击 **运行工作流** → 在自动弹出的审批门禁中核对 `Before → After` 预览与 TTL → 展开「现场覆写工具参数」尝试 `OVERRIDE` 改写目标版本为 `v2.14.1` 并放行 → 完成后点击顶部 **镜像 Undo** 恢复原版本，点击 **证据包** 下载 SHA-256 审计包。
2. **Time-Travel 分叉 + 画布 Diff + 0-Token 快照**
   - 悬停画布上任意已完成节点，点击悬浮操作栏的 **分叉重跑**，调整规划提示词或勾选「模拟主模型超时」→ 在新分叉运行顶部点击 **分叉 Diff** 观察节点耗时、Token 与输出变更标注 → 点击 **存快照** 并在左侧「快照」栏触发 **0-Tok 重放**。
3. **FastMCP 双向护栏红队演练**
   - 切换到顶部 **MCP 双向护栏** 标签页，依次点击 **S2C 实时脱敏**、**红队越权**、**红队注入** 与 **镜像 Undo 演练**，观察 C2S 拦截计数与 S2C `[REDACTED:*]` 脱敏明细。
4. **20 题 A/B 消融评测**
   - 切换到 **Eval 消融评测** 标签页，点击运行全量 40 条对照评测，查看综合通过率、越权硬拦截率、低置信拒答率与逐题 Trace 断言详情。

---

## API 与项目结构

<details>
<summary><strong>核心 REST / SSE 接口一览（点击展开）</strong></summary>

| 分类 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| **工作流与运行** | `GET/POST /api/workflows`, `POST /api/runs`, `GET /api/runs/{run_id}` | 工作流定义管理、发起运行与查询详情 |
| **AG-UI 实时流** | `GET /api/runs/{run_id}/events` | 标准 AG-UI 1.0 SSE 事件流（支持断线重放） |
| **HITL 与撤销** | `POST /api/runs/{run_id}/approve`, `POST /api/runs/{run_id}/undo` | 三态审批恢复（`approve/override/reject`）与幂等镜像 Undo |
| **时间旅行与 Diff** | `GET /api/runs/{run_id}/checkpoints`, `POST /api/runs/{run_id}/fork`, `GET /api/runs/{run_id}/diff` | Checkpoint 查询、节点分叉重跑与父子运行 Diff |
| **录制、快照与审计** | `GET /api/runs/{run_id}/host-calls`, `POST /api/runs/{run_id}/snapshot`, `POST /api/snapshots/{id}/replay`, `GET /api/runs/{run_id}/evidence-bundle` | Host-Call 账本、0-Token 确定性快照回放与 SHA-256 证据包 |
| **FastMCP 沙盒** | `GET /api/mcp/tools`, `POST /api/mcp/call` | 动态探测独立 FastMCP 工具 Schema 与实时双向护栏调用 |
| **自动化评测** | `GET /api/evals`, `POST /api/evals/run`, `GET /api/evals/{eval_run_id}` | 运行并查询 20 题 A/B 消融评测报告 |

</details>

<details>
<summary><strong>仓库目录结构（点击展开）</strong></summary>

```text
RelayFlow/
├── backend/
│   ├── app/
│   │   ├── main.py            # FastAPI 路由与生命周期管理
│   │   ├── runtime.py         # LangGraph 1.3 状态机、HITL/Fork/Undo/Replay/Diff
│   │   ├── mcp_client.py      # 独立 FastMCP stdio 常驻客户端
│   │   ├── gateway.py         # LLM Primary/Fallback 路由与超时降级
│   │   ├── event_bus.py       # AG-UI 1.0 事件编码与 SSE 广播
│   │   ├── eval_runner.py     # 20 题 A/B 消融评测引擎
│   │   ├── storage.py         # SQLite WAL 持久化（Runs / Host-Calls / Snapshots / Evals）
│   │   └── schemas.py         # Pydantic 数据契约
│   ├── mcp_server/
│   │   └── server.py          # 独立进程 FastMCP 4.x Server（C2S 拦截 + S2C 脱敏 + Undo）
│   └── pyproject.toml
├── frontend/
│   └── src/
│       ├── App.tsx            # 工作台主框架、状态机与 SSE 订阅
│       └── components/
│           ├── WorkflowNodeCard.tsx   # IDE 风格节点卡片、悬浮操作栏与 Diff 徽章
│           ├── EventTimelineDock.tsx  # 可拖拽双栏 Execution Console
│           ├── ApprovalDialog.tsx     # 三态审批、Dry-Run 预览与 TTL 倒计时
│           ├── TracePopover.tsx       # Grounding 核验与节点级 Time-Travel 分叉抽屉
│           ├── McpSandbox.tsx         # FastMCP 双向护栏红队沙盒
│           └── EvalDashboard.tsx      # 20 题 A/B 消融评测看板
├── docs/screenshots/          # 真实运行态实景截图与演示 GIF
├── docker-compose.yml         # 可选 PostgreSQL (pgvector) + Redis Streams
├── .env.example               # 环境变量模板（默认零 Key 真跑）
├── LICENSE                    # MIT 开源协议
├── DESIGN.md                  # 视觉与交互设计规范
└── PRODUCT.md                 # 产品定义与边界说明
```

</details>

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎学习、二次开发与交流。
