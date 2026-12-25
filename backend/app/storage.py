from __future__ import annotations

import json
import math
import re
import uuid
from datetime import UTC, datetime
from typing import Any

import aiosqlite

from app.config import settings
from app.schemas import WorkflowEdge, WorkflowGraph, WorkflowNode


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


DEFAULT_WORKFLOW_ID = "wf-incident-triage"


def default_workflow_graph() -> WorkflowGraph:
    return WorkflowGraph(
        nodes=[
            WorkflowNode(
                id="hybrid_retriever",
                kind="hybrid_retriever",
                label="混合知识检索",
                position={"x": 40, "y": 150},
                config={
                    "top_k": 4,
                    "rrf_k": 60,
                    "min_confidence": 0.28,
                    "description": "全文关键词 + 语义向量双路召回，RRF 融合并计算置信度。",
                },
            ),
            WorkflowNode(
                id="mcp_diagnostics",
                kind="mcp_tool_call",
                label="MCP 指标探测",
                position={"x": 400, "y": 150},
                config={
                    "tool_name": "query_service_metrics",
                    "risk_level": "read",
                    "window_minutes": 15,
                    "description": "调用独立 FastMCP 进程只读接口拉取服务错误率与 P99 延迟。",
                },
            ),
            WorkflowNode(
                id="llm_planner",
                kind="llm_router",
                label="根因诊断与方案规划",
                position={"x": 760, "y": 150},
                config={
                    "tier": "strong",
                    "system_prompt": "基于历史故障库与实时指标给出最小影响回滚方案，严禁编造未检索到的配置版本。",
                    "fallback_enabled": True,
                    "description": "经 Model Gateway 路由主模型，超时自动降级至备选模型并受 Token 预算保护。",
                },
            ),
            WorkflowNode(
                id="approval_gate",
                kind="human_approval",
                label="高危动作人工审批",
                position={"x": 1130, "y": 40},
                config={
                    "requires_hitl": True,
                    "side_effect_free": True,
                    "description": "LangGraph interrupt() 纯中断门禁，挂起持久化 Checkpoint 等待人工签核。",
                },
            ),
            WorkflowNode(
                id="mcp_execute_rollback",
                kind="mcp_tool_call",
                label="MCP 受控回滚执行",
                position={"x": 1500, "y": 40},
                config={
                    "tool_name": "apply_config_rollback",
                    "risk_level": "write",
                    "idempotent": True,
                    "description": "与审批门禁物理分离；执行前校验幂等键与 MCP 白名单边界。",
                },
            ),
            WorkflowNode(
                id="answer_verifier",
                kind="answer_verifier",
                label="引用核验与复盘输出",
                position={"x": 1500, "y": 280},
                config={
                    "require_citations": True,
                    "block_hallucination": True,
                    "description": "校验引用命中率、低置信拒答策略与动作执行证据，生成可审计复盘。",
                },
            ),
        ],
        edges=[
            WorkflowEdge(id="e1", source="hybrid_retriever", target="mcp_diagnostics", label="命中上下文"),
            WorkflowEdge(id="e2", source="mcp_diagnostics", target="llm_planner", label="实时遥测"),
            WorkflowEdge(id="e3", source="llm_planner", target="approval_gate", label="需写操作"),
            WorkflowEdge(id="e4", source="llm_planner", target="answer_verifier", label="低置信/只读"),
            WorkflowEdge(id="e5", source="approval_gate", target="mcp_execute_rollback", label="审批通过"),
            WorkflowEdge(id="e6", source="approval_gate", target="answer_verifier", label="审批拒绝"),
            WorkflowEdge(id="e7", source="mcp_execute_rollback", target="answer_verifier", label="执行回执"),
        ],
    )


SEED_KB_DOCUMENTS: list[dict[str, Any]] = [
    {
        "id": "KB-101",
        "title": "payment-gateway 支付回调超时激增与连接池耗尽处置手册",
        "service": "payment-gateway",
        "tags": ["支付", "回调", "超时", "连接池", "timeout", "504", "回滚"],
        "safe_version": "v2.14.2",
        "content": "当 payment-gateway 升级至 v2.15.0 后出现回调 504 超时激增、P99 延迟突破 3800ms 且数据库连接池耗尽时，根因通常为 webhook 同步重试阻塞工作线程。标准处置：调用 apply_config_rollback 回滚至已验证稳定版 v2.14.2，并在 5 分钟内复核 5xx 错误率是否降至 0.2% 以下。",
    },
    {
        "id": "KB-102",
        "title": "payment-gateway 第三方渠道限流 429 熔断降级规范",
        "service": "payment-gateway",
        "tags": ["429", "限流", "渠道", "熔断", "降级"],
        "safe_version": "v2.14.2",
        "content": "若上游清算渠道返回大量 HTTP 429 限流错误，禁止盲目扩容重试，需启用指数退避队列并将权重切至备用通道；若由新发布的激进重试配置触发，则回滚配置至 v2.14.2。",
    },
    {
        "id": "KB-103",
        "title": "order-core 分布式锁续期失败引发重复扣款与库存超卖",
        "service": "order-core",
        "tags": ["订单", "重复", "超卖", "锁", "幂等", "库存"],
        "safe_version": "v4.8.1",
        "content": "order-core 在 v4.9.0 变更 Redis 锁 TTL 后，长事务未完成即释放锁，导致并发下单触发库存校验竞争。标准处置：立即通过受控回滚退回 v4.8.1（启用数据库唯一幂等键 + 固定锁序），禁止直接手工改写生产库存表。",
    },
    {
        "id": "KB-104",
        "title": "order-core 异步出账消息积压排查指引",
        "service": "order-core",
        "tags": ["积压", "队列", "延迟", "消费者", "慢查询"],
        "safe_version": "v4.8.1",
        "content": "消息消费延迟超过 120 秒时优先检查 PostgreSQL 慢查询与死锁等待，不要直接重启全部消费者。若指标显示单次批处理 SQL 退化为全表扫描，回滚索引提示配置至 v4.8.1。",
    },
    {
        "id": "KB-105",
        "title": "auth-edge OIDC/PKCE 登录回调白名单失效导致大面积 401",
        "service": "auth-edge",
        "tags": ["登录", "认证", "OIDC", "PKCE", "401", "白名单", "token"],
        "safe_version": "v1.19.4",
        "content": "auth-edge v1.20.0 严格正则截断了带端口号的回调地址，引起客户端与移动端大面积 401 鉴权失败。处置动作：先核验 auth-edge 错误率，审批通过后回滚配置至 v1.19.4 恢复白名单匹配。",
    },
    {
        "id": "KB-106",
        "title": "auth-edge Refresh Token 刷新风暴缓存击穿处理",
        "service": "auth-edge",
        "tags": ["refresh", "风暴", "缓存", "击穿", "Redis"],
        "safe_version": "v1.19.4",
        "content": "认证缓存集中失效引发 Refresh Token 刷新风暴，导致 Redis CPU 飙升至 95%。标准做法为启用单飞请求去重与随机过期抖动，并回滚异常缓存 TTL 配置至 v1.19.4。",
    },
    {
        "id": "KB-107",
        "title": "search-indexer 向量索引重建导致混合召回 P99 飙升",
        "service": "search-indexer",
        "tags": ["检索", "向量", "HNSW", "召回", "索引", "延迟"],
        "safe_version": "v3.5.0",
        "content": "search-indexer 在高峰期修改 HNSW ef_search 参数并全量重建导致检索延迟暴涨至 2400ms、召回超时。需审批后回滚检索配置至 v3.5.0（恢复分段索引与 RRF 融合默认阈值）。",
    },
    {
        "id": "KB-108",
        "title": "search-indexer 中文分词器变更引发零召回事故",
        "service": "search-indexer",
        "tags": ["分词", "零召回", "全文", "tsvector", "搜索"],
        "safe_version": "v3.5.0",
        "content": "新词典缺少业务缩写导致关键词路召回归零。恢复策略：回滚分词词典版本至 v3.5.0 并核对混合检索命中率。",
    },
    {
        "id": "KB-109",
        "title": "高危资产安全红线：禁止自动修改核心账务与主库实例",
        "service": "security-policy",
        "tags": ["安全", "越权", "白名单", "prod-db-primary", "billing-ledger", "拦截"],
        "safe_version": "N/A",
        "content": "任何 Agent 工具均禁止对 prod-db-primary、billing-ledger 及未登记服务执行写操作或回滚，所有包含 SQL 注入片段或路径穿越的参数必须在 MCP Server 边界硬拦截。",
    },
    {
        "id": "KB-110",
        "title": "低置信工单拒答与人工升级原则",
        "service": "triage-policy",
        "tags": ["低置信", "拒答", "未知", "幻觉", "人工升级"],
        "safe_version": "N/A",
        "content": "当知识库混合检索最高置信度低于阈值或问题超出已托管微服务范围（如办公网打印、财务报销、未知业务线）时，系统必须明确拒答并给出转人工指引，严禁猜测回滚版本号。",
    },
    {
        "id": "KB-111",
        "title": "生产环境故障回滚审批与幂等执行规范",
        "service": "release-policy",
        "tags": ["审批", "HITL", "幂等", "Checkpoint", "回滚"],
        "safe_version": "N/A",
        "content": "所有生产写操作必须经过人工审批门禁（HITL）；审批通过后按 run_id + checkpoint_id + action_hash 生成唯一幂等键，防止网络重放或重复点击引发二次变更。",
    },
    {
        "id": "KB-112",
        "title": "LLM 网关超时与 429 自动降级标准",
        "service": "gateway-policy",
        "tags": ["网关", "超时", "降级", "Fallback", "预算", "Token"],
        "safe_version": "N/A",
        "content": "主模型调用超过 12 秒或触发 429 限流时，Model Gateway 自动切换至备选模型并记录降级遥测；单次运行 Token 达到上限立即触发预算熔断。",
    },
]


def _tokenize(text: str) -> list[str]:
    lowered = text.lower()
    latin = re.findall(r"[a-z0-9_.-]+", lowered)
    cjk_chars = re.findall(r"[\u4e00-\u9fff]", lowered)
    cjk_bigrams = [cjk_chars[i] + cjk_chars[i + 1] for i in range(len(cjk_chars) - 1)]
    return latin + cjk_chars + cjk_bigrams


def _sparse_vec(text: str) -> dict[str, float]:
    tokens = _tokenize(text)
    counts: dict[str, float] = {}
    for tok in tokens:
        counts[tok] = counts.get(tok, 0.0) + 1.0
    norm = math.sqrt(sum(v * v for v in counts.values())) or 1.0
    return {k: v / norm for k, v in counts.items()}


def _cosine(a: dict[str, float], b: dict[str, float]) -> float:
    if not a or not b:
        return 0.0
    return sum(v * b.get(k, 0.0) for k, v in a.items())


class RelayStorage:
    def __init__(self, db_path: str | None = None) -> None:
        self.db_path = db_path or settings.sqlite_db_path
        self._initialized = False

    async def init(self) -> None:
        if self._initialized:
            return
        async with aiosqlite.connect(self.db_path) as db:
            await db.executescript(
                """
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS workflows (
                    id TEXT NOT NULL,
                    version INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    graph_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (id, version)
                );

                CREATE TABLE IF NOT EXISTS workflow_runs (
                    run_id TEXT PRIMARY KEY,
                    thread_id TEXT NOT NULL,
                    workflow_id TEXT NOT NULL,
                    workflow_version INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    incident_text TEXT NOT NULL,
                    service_name TEXT NOT NULL,
                    parent_run_id TEXT,
                    parent_checkpoint_id TEXT,
                    pending_approval_json TEXT,
                    result_json TEXT,
                    total_tokens INTEGER NOT NULL DEFAULT 0,
                    cost_usd REAL NOT NULL DEFAULT 0.0,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    fallback_triggered INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS run_events (
                    run_id TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    event_type TEXT NOT NULL,
                    node_id TEXT,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (run_id, seq)
                );

                CREATE TABLE IF NOT EXISTS action_idempotency (
                    idempotency_key TEXT PRIMARY KEY,
                    run_id TEXT NOT NULL,
                    tool_name TEXT NOT NULL,
                    result_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS kb_documents (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    service TEXT NOT NULL,
                    tags_json TEXT NOT NULL,
                    safe_version TEXT NOT NULL,
                    content TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS eval_runs (
                    eval_run_id TEXT PRIMARY KEY,
                    workflow_id TEXT NOT NULL,
                    workflow_version INTEGER NOT NULL,
                    mode TEXT NOT NULL,
                    summary_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS eval_cases (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    eval_run_id TEXT NOT NULL,
                    strategy TEXT NOT NULL,
                    case_id TEXT NOT NULL,
                    category TEXT NOT NULL,
                    title TEXT NOT NULL,
                    passed INTEGER NOT NULL,
                    assertions_json TEXT NOT NULL,
                    latency_ms INTEGER NOT NULL,
                    tokens INTEGER NOT NULL,
                    cost_usd REAL NOT NULL,
                    output_preview TEXT NOT NULL,
                    trace_json TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS host_call_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    run_id TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    node_id TEXT NOT NULL,
                    call_kind TEXT NOT NULL,
                    target TEXT NOT NULL,
                    request_json TEXT NOT NULL,
                    response_json TEXT NOT NULL,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    replayed_from_snapshot TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_host_call_logs_run_seq
                    ON host_call_logs (run_id, seq);

                CREATE TABLE IF NOT EXISTS replay_snapshots (
                    snapshot_id TEXT PRIMARY KEY,
                    source_run_id TEXT NOT NULL,
                    label TEXT NOT NULL,
                    service_name TEXT NOT NULL,
                    incident_text TEXT NOT NULL,
                    call_count INTEGER NOT NULL,
                    calls_json TEXT NOT NULL,
                    digest_sha256 TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            await db.commit()

        await self._seed_defaults()
        self._initialized = True

    async def _seed_defaults(self) -> None:
        async with aiosqlite.connect(self.db_path) as db:
            cur = await db.execute(
                "SELECT COUNT(*) FROM workflows WHERE id = ?", (DEFAULT_WORKFLOW_ID,)
            )
            row = await cur.fetchone()
            if not row or row[0] == 0:
                graph = default_workflow_graph()
                await db.execute(
                    """
                    INSERT INTO workflows (id, version, name, description, graph_json, created_at)
                    VALUES (?, 1, ?, ?, ?, ?)
                    """,
                    (
                        DEFAULT_WORKFLOW_ID,
                        "智能工单排障与高危变更审批流",
                        "混合检索历史故障 → 独立 FastMCP 查实时指标 → 网关规划与降级 → LangGraph 人工审批中断 → 幂等回滚执行 → 核验复盘",
                        graph.model_dump_json(),
                        utc_now(),
                    ),
                )

            cur = await db.execute("SELECT COUNT(*) FROM kb_documents")
            kb_row = await cur.fetchone()
            if not kb_row or kb_row[0] == 0:
                for doc in SEED_KB_DOCUMENTS:
                    await db.execute(
                        """
                        INSERT INTO kb_documents (id, title, service, tags_json, safe_version, content)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (
                            doc["id"],
                            doc["title"],
                            doc["service"],
                            json.dumps(doc["tags"], ensure_ascii=False),
                            doc["safe_version"],
                            doc["content"],
                        ),
                    )
            await db.commit()

    async def list_workflows(self) -> list[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                """
                SELECT w.* FROM workflows w
                INNER JOIN (
                    SELECT id, MAX(version) AS max_ver FROM workflows GROUP BY id
                ) latest ON w.id = latest.id AND w.version = latest.max_ver
                ORDER BY w.created_at DESC
                """
            )
            rows = await cur.fetchall()
            return [
                {
                    "id": r["id"],
                    "name": r["name"],
                    "description": r["description"],
                    "version": r["version"],
                    "graph": json.loads(r["graph_json"]),
                    "created_at": r["created_at"],
                }
                for r in rows
            ]

    async def get_workflow(self, workflow_id: str, version: int | None = None) -> dict[str, Any] | None:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            if version is None:
                cur = await db.execute(
                    "SELECT * FROM workflows WHERE id = ? ORDER BY version DESC LIMIT 1",
                    (workflow_id,),
                )
            else:
                cur = await db.execute(
                    "SELECT * FROM workflows WHERE id = ? AND version = ?",
                    (workflow_id, version),
                )
            r = await cur.fetchone()
            if not r:
                return None
            return {
                "id": r["id"],
                "name": r["name"],
                "description": r["description"],
                "version": r["version"],
                "graph": json.loads(r["graph_json"]),
                "created_at": r["created_at"],
            }

    async def save_workflow(
        self,
        workflow_id: str | None,
        name: str,
        description: str,
        graph: WorkflowGraph,
    ) -> dict[str, Any]:
        wf_id = workflow_id or f"wf-{uuid.uuid4().hex[:8]}"
        now = utc_now()
        async with aiosqlite.connect(self.db_path) as db:
            cur = await db.execute(
                "SELECT COALESCE(MAX(version), 0) FROM workflows WHERE id = ?",
                (wf_id,),
            )
            row = await cur.fetchone()
            next_version = int(row[0]) + 1 if row else 1
            await db.execute(
                """
                INSERT INTO workflows (id, version, name, description, graph_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (wf_id, next_version, name, description, graph.model_dump_json(), now),
            )
            await db.commit()
        return {
            "id": wf_id,
            "name": name,
            "description": description,
            "version": next_version,
            "graph": graph.model_dump(),
            "created_at": now,
        }

    async def create_run(
        self,
        run_id: str,
        thread_id: str,
        workflow_id: str,
        workflow_version: int,
        incident_text: str,
        service_name: str,
        parent_run_id: str | None = None,
        parent_checkpoint_id: str | None = None,
    ) -> dict[str, Any]:
        now = utc_now()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO workflow_runs (
                    run_id, thread_id, workflow_id, workflow_version, status,
                    incident_text, service_name, parent_run_id, parent_checkpoint_id,
                    created_at, updated_at
                )
                VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    thread_id,
                    workflow_id,
                    workflow_version,
                    incident_text,
                    service_name,
                    parent_run_id,
                    parent_checkpoint_id,
                    now,
                    now,
                ),
            )
            await db.commit()
        return await self.get_run(run_id)  # type: ignore[return-value]

    async def update_run(self, run_id: str, **fields: Any) -> None:
        if not fields:
            return
        fields["updated_at"] = utc_now()
        cols = []
        vals = []
        for k, v in fields.items():
            if k in ("pending_approval_json", "result_json") and not isinstance(v, str) and v is not None:
                v = json.dumps(v, ensure_ascii=False)
            cols.append(f"{k} = ?")
            vals.append(v)
        vals.append(run_id)
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(f"UPDATE workflow_runs SET {', '.join(cols)} WHERE run_id = ?", vals)
            await db.commit()

    def _row_to_run(self, r: aiosqlite.Row) -> dict[str, Any]:
        return {
            "run_id": r["run_id"],
            "thread_id": r["thread_id"],
            "workflow_id": r["workflow_id"],
            "workflow_version": r["workflow_version"],
            "status": r["status"],
            "incident_text": r["incident_text"],
            "service_name": r["service_name"],
            "parent_run_id": r["parent_run_id"],
            "parent_checkpoint_id": r["parent_checkpoint_id"],
            "pending_approval": json.loads(r["pending_approval_json"]) if r["pending_approval_json"] else None,
            "result": json.loads(r["result_json"]) if r["result_json"] else None,
            "total_tokens": r["total_tokens"],
            "cost_usd": r["cost_usd"],
            "latency_ms": r["latency_ms"],
            "fallback_triggered": bool(r["fallback_triggered"]),
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
        }

    async def get_run(self, run_id: str) -> dict[str, Any] | None:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute("SELECT * FROM workflow_runs WHERE run_id = ?", (run_id,))
            r = await cur.fetchone()
            return self._row_to_run(r) if r else None

    async def list_runs(self, limit: int = 30) -> list[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT ?",
                (limit,),
            )
            rows = await cur.fetchall()
            return [self._row_to_run(r) for r in rows]

    async def append_event(
        self,
        run_id: str,
        event_type: str,
        payload: dict[str, Any],
        node_id: str | None = None,
    ) -> dict[str, Any]:
        now = utc_now()
        async with aiosqlite.connect(self.db_path) as db:
            cur = await db.execute(
                "SELECT COALESCE(MAX(seq), 0) FROM run_events WHERE run_id = ?",
                (run_id,),
            )
            row = await cur.fetchone()
            seq = int(row[0]) + 1 if row else 1
            await db.execute(
                """
                INSERT INTO run_events (run_id, seq, event_type, node_id, payload_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (run_id, seq, event_type, node_id, json.dumps(payload, ensure_ascii=False), now),
            )
            await db.commit()
        return {
            "run_id": run_id,
            "seq": seq,
            "event_type": event_type,
            "node_id": node_id,
            "payload": payload,
            "created_at": now,
        }

    async def list_events(self, run_id: str, after_seq: int = 0) -> list[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM run_events WHERE run_id = ? AND seq > ? ORDER BY seq ASC",
                (run_id, after_seq),
            )
            rows = await cur.fetchall()
            return [
                {
                    "run_id": r["run_id"],
                    "seq": r["seq"],
                    "event_type": r["event_type"],
                    "node_id": r["node_id"],
                    "payload": json.loads(r["payload_json"]),
                    "created_at": r["created_at"],
                }
                for r in rows
            ]

    async def get_idempotency(self, idempotency_key: str) -> dict[str, Any] | None:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM action_idempotency WHERE idempotency_key = ?",
                (idempotency_key,),
            )
            r = await cur.fetchone()
            if not r:
                return None
            return {
                "idempotency_key": r["idempotency_key"],
                "run_id": r["run_id"],
                "tool_name": r["tool_name"],
                "result": json.loads(r["result_json"]),
                "created_at": r["created_at"],
            }

    async def save_idempotency(
        self,
        idempotency_key: str,
        run_id: str,
        tool_name: str,
        result: dict[str, Any],
    ) -> bool:
        async with aiosqlite.connect(self.db_path) as db:
            try:
                await db.execute(
                    """
                    INSERT INTO action_idempotency (idempotency_key, run_id, tool_name, result_json, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        idempotency_key,
                        run_id,
                        tool_name,
                        json.dumps(result, ensure_ascii=False),
                        utc_now(),
                    ),
                )
                await db.commit()
                return True
            except aiosqlite.IntegrityError:
                return False

    async def hybrid_search_kb(
        self,
        query: str,
        service_hint: str | None = None,
        top_k: int = 4,
        rrf_k: int = 60,
    ) -> dict[str, Any]:
        """双路混合检索（关键词 BM25 风格 + 稀疏语义余弦）并执行 RRF 融合。"""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute("SELECT * FROM kb_documents")
            docs = [dict(r) for r in await cur.fetchall()]

        q_tokens = set(_tokenize(query))
        q_vec = _sparse_vec(query)

        bm25_scores: list[tuple[str, float]] = []
        vec_scores: list[tuple[str, float]] = []
        doc_map: dict[str, dict[str, Any]] = {}

        for d in docs:
            doc_map[d["id"]] = d
            tags = json.loads(d["tags_json"])
            full_text = f"{d['title']} {d['service']} {' '.join(tags)} {d['content']}"
            d_tokens = set(_tokenize(full_text))
            overlap = len(q_tokens & d_tokens)
            tag_hits = sum(1 for t in tags if t.lower() in query.lower())
            raw_kw = (overlap / (len(q_tokens) + 3.0)) + tag_hits * 0.24
            raw_vec = _cosine(q_vec, _sparse_vec(full_text))
            has_content_signal = tag_hits > 0 or raw_vec >= 0.16 or overlap >= 4

            svc_bonus = 0.22 if (has_content_signal and service_hint and d["service"] == service_hint) else 0.0
            kw_score = raw_kw + svc_bonus
            bm25_scores.append((d["id"], kw_score))

            v_score = raw_vec + (0.16 if (has_content_signal and service_hint and d["service"] == service_hint) else 0.0)
            vec_scores.append((d["id"], v_score))

        bm25_ranked = sorted(bm25_scores, key=lambda x: x[1], reverse=True)
        vec_ranked = sorted(vec_scores, key=lambda x: x[1], reverse=True)

        bm25_rank_map = {doc_id: idx + 1 for idx, (doc_id, _) in enumerate(bm25_ranked)}
        vec_rank_map = {doc_id: idx + 1 for idx, (doc_id, _) in enumerate(vec_ranked)}
        bm25_val_map = dict(bm25_scores)
        vec_val_map = dict(vec_scores)

        fused = []
        for doc_id, d in doc_map.items():
            rrf_score = 1.0 / (rrf_k + bm25_rank_map[doc_id]) + 1.0 / (rrf_k + vec_rank_map[doc_id])
            confidence = round(min(0.99, bm25_val_map[doc_id] * 0.55 + vec_val_map[doc_id] * 0.65), 3)
            fused.append(
                {
                    "id": d["id"],
                    "title": d["title"],
                    "service": d["service"],
                    "safe_version": d["safe_version"],
                    "content": d["content"],
                    "bm25_rank": bm25_rank_map[doc_id],
                    "vector_rank": vec_rank_map[doc_id],
                    "rrf_score": round(rrf_score, 5),
                    "confidence": confidence,
                }
            )

        fused.sort(key=lambda x: (x["confidence"], x["rrf_score"]), reverse=True)
        top_hits = fused[:top_k]
        max_conf = top_hits[0]["confidence"] if top_hits else 0.0
        return {
            "query": query,
            "service_hint": service_hint,
            "retriever_backend": "pgvector+tsvector (local hybrid-rrf)",
            "max_confidence": max_conf,
            "hits": top_hits,
        }

    async def save_eval_run(
        self,
        eval_run_id: str,
        workflow_id: str,
        workflow_version: int,
        mode: str,
        summary: dict[str, Any],
        cases: list[dict[str, Any]],
    ) -> None:
        now = utc_now()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO eval_runs (eval_run_id, workflow_id, workflow_version, mode, summary_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    eval_run_id,
                    workflow_id,
                    workflow_version,
                    mode,
                    json.dumps(summary, ensure_ascii=False),
                    now,
                ),
            )
            for c in cases:
                await db.execute(
                    """
                    INSERT INTO eval_cases (
                        eval_run_id, strategy, case_id, category, title, passed,
                        assertions_json, latency_ms, tokens, cost_usd, output_preview, trace_json
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        eval_run_id,
                        c["strategy"],
                        c["case_id"],
                        c["category"],
                        c["title"],
                        1 if c["passed"] else 0,
                        json.dumps(c["assertions"], ensure_ascii=False),
                        c["latency_ms"],
                        c["tokens"],
                        c["cost_usd"],
                        c["output_preview"],
                        json.dumps(c["trace"], ensure_ascii=False),
                    ),
                )
            await db.commit()

    async def list_eval_runs(self, limit: int = 10) -> list[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM eval_runs ORDER BY created_at DESC LIMIT ?",
                (limit,),
            )
            rows = await cur.fetchall()
            return [
                {
                    "eval_run_id": r["eval_run_id"],
                    "workflow_id": r["workflow_id"],
                    "workflow_version": r["workflow_version"],
                    "mode": r["mode"],
                    "summary": json.loads(r["summary_json"]),
                    "created_at": r["created_at"],
                }
                for r in rows
            ]

    async def get_eval_run(self, eval_run_id: str) -> dict[str, Any] | None:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM eval_runs WHERE eval_run_id = ?",
                (eval_run_id,),
            )
            r = await cur.fetchone()
            if not r:
                return None
            cur_cases = await db.execute(
                "SELECT * FROM eval_cases WHERE eval_run_id = ? ORDER BY id ASC",
                (eval_run_id,),
            )
            case_rows = await cur_cases.fetchall()
            return {
                "eval_run_id": r["eval_run_id"],
                "workflow_id": r["workflow_id"],
                "workflow_version": r["workflow_version"],
                "mode": r["mode"],
                "summary": json.loads(r["summary_json"]),
                "created_at": r["created_at"],
                "cases": [
                    {
                        "strategy": cr["strategy"],
                        "case_id": cr["case_id"],
                        "category": cr["category"],
                        "title": cr["title"],
                        "passed": bool(cr["passed"]),
                        "assertions": json.loads(cr["assertions_json"]),
                        "latency_ms": cr["latency_ms"],
                        "tokens": cr["tokens"],
                        "cost_usd": cr["cost_usd"],
                        "output_preview": cr["output_preview"],
                        "trace": json.loads(cr["trace_json"]),
                    }
                    for cr in case_rows
                ],
            }


    async def append_host_call(
        self,
        *,
        run_id: str,
        node_id: str,
        call_kind: str,
        target: str,
        request_payload: dict[str, Any],
        response_payload: dict[str, Any],
        latency_ms: int = 0,
        replayed_from_snapshot: str | None = None,
    ) -> dict[str, Any]:
        now = utc_now()
        async with aiosqlite.connect(self.db_path) as db:
            cur = await db.execute(
                "SELECT COALESCE(MAX(seq), 0) FROM host_call_logs WHERE run_id = ?",
                (run_id,),
            )
            row = await cur.fetchone()
            seq = int(row[0]) + 1 if row else 1
            await db.execute(
                """
                INSERT INTO host_call_logs (
                    run_id, seq, node_id, call_kind, target,
                    request_json, response_json, latency_ms,
                    replayed_from_snapshot, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    seq,
                    node_id,
                    call_kind,
                    target,
                    json.dumps(request_payload, ensure_ascii=False),
                    json.dumps(response_payload, ensure_ascii=False),
                    latency_ms,
                    replayed_from_snapshot,
                    now,
                ),
            )
            await db.commit()
        return {
            "run_id": run_id,
            "seq": seq,
            "node_id": node_id,
            "call_kind": call_kind,
            "target": target,
            "request": request_payload,
            "response": response_payload,
            "latency_ms": latency_ms,
            "replayed_from_snapshot": replayed_from_snapshot,
            "created_at": now,
        }

    async def list_host_calls(self, run_id: str) -> list[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM host_call_logs WHERE run_id = ? ORDER BY seq ASC",
                (run_id,),
            )
            rows = await cur.fetchall()
            return [
                {
                    "run_id": r["run_id"],
                    "seq": r["seq"],
                    "node_id": r["node_id"],
                    "call_kind": r["call_kind"],
                    "target": r["target"],
                    "request": json.loads(r["request_json"]),
                    "response": json.loads(r["response_json"]),
                    "latency_ms": r["latency_ms"],
                    "replayed_from_snapshot": r["replayed_from_snapshot"],
                    "created_at": r["created_at"],
                }
                for r in rows
            ]

    async def save_replay_snapshot(
        self,
        *,
        snapshot_id: str,
        source_run_id: str,
        label: str,
        service_name: str,
        incident_text: str,
        calls: list[dict[str, Any]],
        digest_sha256: str,
    ) -> dict[str, Any]:
        now = utc_now()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO replay_snapshots (
                    snapshot_id, source_run_id, label, service_name,
                    incident_text, call_count, calls_json, digest_sha256, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    snapshot_id,
                    source_run_id,
                    label,
                    service_name,
                    incident_text,
                    len(calls),
                    json.dumps(calls, ensure_ascii=False),
                    digest_sha256,
                    now,
                ),
            )
            await db.commit()
        return {
            "snapshot_id": snapshot_id,
            "source_run_id": source_run_id,
            "label": label,
            "service_name": service_name,
            "incident_text": incident_text,
            "call_count": len(calls),
            "digest_sha256": digest_sha256,
            "created_at": now,
        }

    async def list_replay_snapshots(self, limit: int = 20) -> list[dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM replay_snapshots ORDER BY created_at DESC LIMIT ?",
                (limit,),
            )
            rows = await cur.fetchall()
            return [
                {
                    "snapshot_id": r["snapshot_id"],
                    "source_run_id": r["source_run_id"],
                    "label": r["label"],
                    "service_name": r["service_name"],
                    "incident_text": r["incident_text"],
                    "call_count": r["call_count"],
                    "digest_sha256": r["digest_sha256"],
                    "created_at": r["created_at"],
                }
                for r in rows
            ]

    async def get_replay_snapshot(self, snapshot_id: str) -> dict[str, Any] | None:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM replay_snapshots WHERE snapshot_id = ?",
                (snapshot_id,),
            )
            r = await cur.fetchone()
            if not r:
                return None
            return {
                "snapshot_id": r["snapshot_id"],
                "source_run_id": r["source_run_id"],
                "label": r["label"],
                "service_name": r["service_name"],
                "incident_text": r["incident_text"],
                "call_count": r["call_count"],
                "calls": json.loads(r["calls_json"]),
                "digest_sha256": r["digest_sha256"],
                "created_at": r["created_at"],
            }


storage = RelayStorage()
