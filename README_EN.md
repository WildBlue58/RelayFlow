<div align="center">

# RelayFlow

**A Durable, Approvable, Reversible, and Evaluable Python AI Agent Workflow IDE**

Turn fragile, non-deterministic multi-step agent scripts into a production-grade visual orchestration workbench with **persistent checkpoints, 3-state HITL approvals, bidirectional FastMCP guardrails, 0-token deterministic replay, and automated A/B ablation evals**.

<p>
  <a href="https://WildBlue58.github.io/RelayFlow/"><img src="https://img.shields.io/badge/Live_Demo-GitHub_Pages-F97316?style=flat-square&logo=githubpages&logoColor=white" alt="Live Demo on GitHub Pages" /></a>
  <a href="./README.md"><img src="https://img.shields.io/badge/语言-简体中文-475569?style=flat-square" alt="简体中文" /></a>
  <a href="./README_EN.md"><img src="https://img.shields.io/badge/Language-English-2563EB?style=flat-square" alt="English" /></a>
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
  <a href="#why-relayflow"><strong>Why RelayFlow</strong></a> ·
  <a href="#live-screenshots"><strong>Screenshots</strong></a> ·
  <a href="#architecture"><strong>Architecture</strong></a> ·
  <a href="#key-engineering-capabilities"><strong>Capabilities</strong></a> ·
  <a href="#30-second-quickstart"><strong>Quickstart</strong></a> ·
  <a href="#guided-walkthroughs"><strong>Walkthroughs</strong></a> ·
  <a href="#api--project-structure"><strong>API & Structure</strong></a>
</p>

<br />

<img src="docs/screenshots/relayflow-demo.gif" alt="RelayFlow end-to-end demo: IDE workflow run, 3-state HITL Dry-Run approval, Grounding verification, FastMCP S2C redaction, and 20-case A/B evals" width="100%" />

<sub>Live recording: Run workflow → LangGraph durable interrupt & 3-state HITL approval (Dry-Run preview + TTL) → Resume & Grounding verification → FastMCP bidirectional S2C redaction → 20-case A/B ablation benchmark</sub>

</div>

---

## Why RelayFlow

Multi-step agents struggle in production for four concrete engineering reasons: **fragile state, unchecked side effects, expensive debugging loops, and unauditable outputs**.

| Common Agent Demo Pain Points | How RelayFlow Solves It at Runtime |
| :--- | :--- |
| **Crash = total amnesia**: process restarts wipe out in-flight context and pending approvals | **Durable LangGraph Checkpoints** (SQLite WAL / PostgreSQL) with pause/resume across restarts and node-level Time-Travel Forking |
| **Unchecked write tools**: a single hallucination triggers irreversible production mutations | **Physical Read/Write Separation + 3-State HITL Gate**: Dry-Run `Before → After` blast-radius preview, 300s TTL, `APPROVE / OVERRIDE / REJECT`, and 1-click idempotent **Mirror Undo** |
| **Porous tool boundaries**: prompt/SQL injection reaches privileged targets, or secrets leak back into LLM context | **Standalone-Process FastMCP Bidirectional Guardrails**: `C2S` allowlist / injection / capability-contract hard blocking + `S2C` real-time `[REDACTED:*]` scrubbing for DB credentials, API tokens, emails, and phones |
| **Expensive, unmeasurable iteration**: every prompt tweak burns tokens again with no regression metrics | **Host-Call Side-Effect Ledger + 0-Token Replay + 20-Case A/B Evals**: freeze recorded calls into deterministic replay snapshots and benchmark against a single-turn baseline |

---

## Live Screenshots

All screenshots below are captured from a live local stack running in default zero-API-key mode (real FastAPI + LangGraph + FastMCP + AG-UI execution, no static mocks):

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/hitl-dryrun-approval.png" alt="3-State HITL Approval Gate with Dry-Run Preview" width="100%" />
      <p><strong>3-State HITL Approval + Dry-Run Preview + TTL</strong><br />High-risk writes pause inside a zero-side-effect interrupt gate with <code>Before → After</code> telemetry impact preview, 300s TTL countdown, idempotency key, and live JSON argument editing (<code>OVERRIDE</code>).</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/mcp-bidirectional-guard.png" alt="Standalone FastMCP Bidirectional Guardrail Sandbox" width="100%" />
      <p><strong>Standalone FastMCP Bidirectional Sandbox</strong><br />Talks to an isolated FastMCP 4.x server over stdio with one-click red-team presets for <code>C2S</code> policy/SQLi hard blocking and <code>S2C</code> real-time <code>[REDACTED:*]</code> secret scrubbing.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/eval-ablation-benchmark.png" alt="20-Case Automated A/B Ablation Benchmark" width="100%" />
      <p><strong>20-Case Automated A/B Ablation Benchmark</strong><br />Side-by-side comparison of single-turn Baseline vs. RelayFlow across 5 categories: normal triage, low-confidence refusal, privilege hard-blocking, gateway fallback, and multi-step tool execution.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/hero-canvas-diff.png" alt="Time-Travel Forking and Canvas Node Diff" width="100%" />
      <p><strong>Time-Travel Forking + Canvas-Level Node Diff</strong><br />Fork from any historical checkpoint with overridden planner instructions, then toggle parent-vs-child Diff directly on canvas nodes (<code>Δ latency / Δ tokens / Output Changed</code>).</p>
    </td>
  </tr>
</table>

---

## Architecture

```mermaid
flowchart LR
    subgraph FE["Frontend Workbench (React 19 · React Flow · Tailwind v4)"]
        Canvas["IDE Canvas<br/>Structured Nodes / Hover Actions / Fork Diff"]
        Modal["3-State HITL Modal<br/>Dry-Run · TTL · OVERRIDE"]
        Console["Split Execution Console<br/>Steps / AG-UI Stream / Host-Call Ledger"]
        Sandbox["MCP Guardrail Sandbox & 20-Case Eval Dashboard"]
    end

    subgraph BE["Backend Runtime (FastAPI · LangGraph 1.3 · AG-UI 1.0)"]
        API["REST + SSE API<br/>(AG-UI 1.0 EventBus)"]
        subgraph DAG["6-Node Durable StateGraph"]
            N1["1. hybrid_retriever<br/>BM25 + Vector RRF"]
            N2["2. mcp_diagnostics<br/>Read-Only Telemetry"]
            N3["3. llm_planner<br/>Primary/Fallback Gateway"]
            N4["4. approval_gate<br/>Zero-Side-Effect interrupt()"]
            N5["5. mcp_execute_rollback<br/>Guarded Write + Idempotency"]
            N6["6. answer_verifier<br/>Grounding Citation Audit"]
            N1 --> N2 --> N3
            N3 -->|Write Required| N4
            N3 -->|Low Confidence / Read-Only| N6
            N4 -->|APPROVE / OVERRIDE| N5 --> N6
            N4 -->|REJECT| N6
        end
        Eval["Eval Runner<br/>20-Case A/B Ablation"]
    end

    subgraph BOUNDARY["Security · Persistence · Audit Boundary"]
        MCP["FastMCP 4.x Standalone Subprocess (stdio)<br/>C2S Policy/SQLi Blocking · S2C PII/Secret Redaction · Mirror Undo"]
        DB[("SQLite WAL / PostgreSQL<br/>Checkpoints · host_call_logs · replay_snapshots")]
        Bundle["SHA-256 Evidence Bundle<br/>Auditable Integrity Export"]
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

## Key Engineering Capabilities

### 1. IDE-Grade Workflow Canvas & Resizable Split Execution Console
- **Structured Node Cards**: Compact key-value parameter rows, animated striped running indicators, hover action bars (quick Trace / Time-Travel Fork), and dedicated Alt conditional branch handles.
- **Exact Branch Path Highlighting**: Highlights only actually traversed edges based on execution state, keeping untaken conditional paths muted and dashed.
- **Draggable Split Execution Console**: Freely resizable dock switching between **Node Steps / AG-UI Event Stream / Host-Call Ledger** on the left, paired with a live Output/Request JSON inspector on the right.

### 2. 3-State HITL Approval, Dry-Run Preview, TTL & Mirror Undo
- **Physical Gate/Execution Separation**: `approval_gate` performs a pure zero-side-effect `interrupt()`, completely isolating approval review from write execution (`mcp_execute_rollback`).
- **Pre-Execution Blast Radius + Expiry**: Displays `Before → After` impact metrics (version, error rate, P99 latency) and a 300-second TTL timer to block stale approvals.
- **3-State Resume & Reversibility**: Supports `APPROVE`, `OVERRIDE` (live JSON argument editing validated against security boundaries), and `REJECT`, plus one-click idempotent **Mirror Undo** after rollback execution.

### 3. Standalone FastMCP Bidirectional Security Guardrails
- **True Process Isolation**: `backend/mcp_server/server.py` runs as a persistent external subprocess over standard MCP `stdio` with live JSON Schema discovery.
- **C2S (Client → Server) Hard Blocking**: Enforces service allowlists, capability contracts (`ops.config.rollback.v1`), version validation, SQL injection blocking, and path traversal checks at the server boundary.
- **S2C (Server → Client) Real-Time Redaction**: Scrubs database credential URIs, Bearer/API tokens, email addresses, and phone numbers into `[REDACTED:*]` before responses reach LLM context.

### 4. Grounding Citation Audit & SHA-256 Evidence Bundle
- **Anti-Hallucination Citation Check**: `answer_verifier` verifies every `[KB-xxx]` citation in the diagnostic plan against the actual retrieval ledger (`VERIFIED` vs. degraded warning).
- **Tamper-Evident Audit Export**: Downloads a complete Evidence Bundle JSON containing run trajectory, HITL sign-off, grounding audit, host-call ledger, and a `SHA-256` digest.

### 5. Host-Call Recording, 0-Token Replay Snapshots & Time-Travel Fork Diff
- **Side-Effect Ledger**: Automatically persists every retriever, MCP, and LLM call into `host_call_logs`.
- **0-Token Deterministic Replay**: Saves any completed run into `replay_snapshots` and replays the entire DAG directly from recorded host calls with zero model token consumption.
- **Parent-vs-Child Canvas Diff**: Forks from any checkpoint with overridden instructions and renders node-level `Δ latency / Δ tokens / Output Changed` badges directly on the graph via `/api/runs/{run_id}/diff`.

### 6. 20-Case Automated A/B Ablation Evals & Zero-Key Boot
- **Built-In Benchmark Suite**: 20 curated cases (40 A/B evaluations) covering incident triage, low-confidence refusal, privilege blocking, model timeout fallback, and multi-step tool orchestration.
- **Zero-Key Full Stack**: Boots out of the box in `DEMO_MODE=replay` with no API keys required; set `DEMO_MODE=live` in `.env` to seamlessly connect DeepSeek or any OpenAI-compatible provider.

---

## Tech Stack

| Layer | Technologies | Responsibility |
| :--- | :--- | :--- |
| **Frontend Workbench** | React 19 · TypeScript · Vite 8 · Tailwind CSS v4 · `@xyflow/react` 13 · Motion | IDE canvas, node-level Diff, split Execution Console, MCP sandbox, Eval dashboard |
| **Runtime & Protocol** | FastAPI · LangGraph 1.3 · `ag-ui-protocol` 1.0 · Pydantic v2 | 6-node durable StateGraph, `interrupt()` / `Command(resume=...)`, standard AG-UI SSE |
| **Tool Boundary** | FastMCP 4.x (standalone `stdio` subprocess) | Cross-process schema discovery, C2S hard blocking, S2C redaction, idempotent write & Undo |
| **State & Observability** | SQLite WAL (default) / PostgreSQL `pgvector` + Redis Streams · Langfuse (optional) | Checkpoint persistence, Host-Call ledger, 0-token snapshots, optional production scaling |

---

## 30-Second Quickstart

> **Instant Live Demo**: Try **[https://WildBlue58.github.io/RelayFlow/](https://WildBlue58.github.io/RelayFlow/)** directly in your browser (runs in an in-browser sandbox covering the workflow IDE, 3-state HITL approval, Undo, MCP guardrails, and the 20-case A/B eval dashboard; run locally below for the full Python LangGraph + FastMCP `stdio` backend).

### Prerequisites
- **Python 3.12+** and [`uv`](https://docs.astral.sh/uv/)
- **Node.js 20+** and [`pnpm`](https://pnpm.io/)

### 1. Clone and start the Python backend (port `8000`)

```bash
git clone https://github.com/WildBlue58/RelayFlow.git
cd RelayFlow/backend
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

### 2. Start the frontend workbench (port `5173`)

In a second terminal:

```bash
cd RelayFlow/frontend
pnpm install
pnpm dev
```

Open **`http://localhost:5173`** in your browser. RelayFlow defaults to `REPLAY` zero-API-key mode so you can run every feature end-to-end immediately.

### Optional: Live LLM / PostgreSQL + Redis

```bash
cp .env.example .env
# Set DEMO_MODE=live and configure LLM_BASE_URL / LLM_API_KEY in .env
# To enable PostgreSQL (pgvector) + Redis Streams:
docker compose up -d
```

---

## Guided Walkthroughs

1. **3-State HITL + Dry-Run + Mirror Undo + Evidence Bundle**
   - Pick the `payment-gateway` 504 timeout preset and click **Run** → inspect the `Before → After` Dry-Run preview and TTL timer → expand the JSON override panel to test `OVERRIDE` (e.g., `v2.14.1`) or approve directly → click **Mirror Undo** in the top capsule to revert, and **Evidence Bundle** to download the SHA-256 audit JSON.
2. **Time-Travel Fork + Canvas Diff + 0-Token Snapshot**
   - Hover over any completed node and trigger **Fork** with modified planner instructions (or toggle primary model timeout to verify fallback) → click **Fork Diff** on the child run to inspect per-node deltas → click **Save Snapshot** and trigger **0-Tok Replay** from the left Snapshots tab.
3. **FastMCP Bidirectional Guardrail Red-Teaming**
   - Open the **MCP Guardrail** tab and run the presets for **S2C Redaction**, **Unauthorized DB Access**, **SQL Injection**, and **Mirror Undo** to observe live C2S block counts and `[REDACTED:*]` reports.
4. **20-Case A/B Ablation Evals**
   - Open the **Eval Benchmark** tab to compare single-turn Baseline vs. RelayFlow across pass rate, hard-block rate, refusal accuracy, latency, and token cost.

---

## API & Project Structure

<details>
<summary><strong>Core REST / SSE Endpoints (click to expand)</strong></summary>

| Category | Endpoints | Description |
| :--- | :--- | :--- |
| **Workflows & Runs** | `GET/POST /api/workflows`, `POST /api/runs`, `GET /api/runs/{run_id}` | Manage workflow specs, launch runs, inspect run state |
| **AG-UI Live Stream** | `GET /api/runs/{run_id}/events` | Standard AG-UI 1.0 SSE stream with replay on reconnect |
| **HITL & Undo** | `POST /api/runs/{run_id}/approve`, `POST /api/runs/{run_id}/undo` | 3-state resume (`approve/override/reject`) and idempotent Mirror Undo |
| **Time-Travel & Diff** | `GET /api/runs/{run_id}/checkpoints`, `POST /api/runs/{run_id}/fork`, `GET /api/runs/{run_id}/diff` | Inspect checkpoints, fork from node, compute parent/child node diffs |
| **Snapshots & Audit** | `GET /api/runs/{run_id}/host-calls`, `POST /api/runs/{run_id}/snapshot`, `POST /api/snapshots/{id}/replay`, `GET /api/runs/{run_id}/evidence-bundle` | Host-call ledger, 0-token replay snapshots, SHA-256 evidence bundle |
| **FastMCP Sandbox** | `GET /api/mcp/tools`, `POST /api/mcp/call` | Live tool schema discovery and guarded cross-process invocation |
| **Automated Evals** | `GET /api/evals`, `POST /api/evals/run`, `GET /api/evals/{eval_run_id}` | Run and inspect the 20-case A/B ablation suite |

</details>

<details>
<summary><strong>Repository Layout (click to expand)</strong></summary>

```text
RelayFlow/
├── backend/
│   ├── app/
│   │   ├── main.py            # FastAPI routes and lifespan hooks
│   │   ├── runtime.py         # LangGraph 1.3 StateGraph, HITL/Fork/Undo/Replay/Diff
│   │   ├── mcp_client.py      # Persistent stdio FastMCP client
│   │   ├── gateway.py         # Primary/Fallback LLM gateway with timeout handling
│   │   ├── event_bus.py       # AG-UI 1.0 event encoder & SSE broadcaster
│   │   ├── eval_runner.py     # 20-case A/B ablation evaluation engine
│   │   ├── storage.py         # SQLite WAL store (Runs / Host-Calls / Snapshots / Evals)
│   │   └── schemas.py         # Pydantic contracts
│   ├── mcp_server/
│   │   └── server.py          # Standalone FastMCP 4.x server (C2S + S2C + Mirror Undo)
│   └── pyproject.toml
├── frontend/
│   └── src/
│       ├── App.tsx            # Workbench shell, run state machine & SSE client
│       └── components/
│           ├── WorkflowNodeCard.tsx   # Structured IDE node cards, hover actions & Diff badges
│           ├── EventTimelineDock.tsx  # Resizable split Execution Console
│           ├── ApprovalDialog.tsx     # 3-state HITL modal, Dry-Run preview & TTL timer
│           ├── TracePopover.tsx       # Grounding audit & Time-Travel fork drawer
│           ├── McpSandbox.tsx         # Bidirectional FastMCP red-team sandbox
│           └── EvalDashboard.tsx      # 20-case A/B ablation benchmark UI
├── docs/screenshots/          # Live runtime screenshots & demo GIF
├── docker-compose.yml         # Optional PostgreSQL (pgvector) + Redis Streams
├── .env.example               # Environment template (defaults to zero-key replay)
├── LICENSE                    # MIT License
├── DESIGN.md                  # Visual & interaction design spec
└── PRODUCT.md                 # Product scope & boundaries
```

</details>

---

## License

Released under the [MIT License](./LICENSE).
