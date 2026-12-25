from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any

from fastmcp import FastMCP

mcp = FastMCP("relayflow-ops-mcp")

ALLOWED_SERVICES: dict[str, dict[str, Any]] = {
    "payment-gateway": {
        "current_version": "v2.15.0",
        "rollback_candidates": ["v2.14.2", "v2.14.1"],
        "error_rate_pct": 6.84,
        "p99_ms": 4120,
        "qps": 1840,
        "pool_utilization_pct": 98.5,
        "recent_alerts": [
            "HTTP 504 WebhookCallbackTimeout surge (+640%)",
            "PostgreSQL connection pool exhausted (200/200)",
        ],
    },
    "order-core": {
        "current_version": "v4.9.0",
        "rollback_candidates": ["v4.8.1", "v4.8.0"],
        "error_rate_pct": 3.42,
        "p99_ms": 1890,
        "qps": 2410,
        "pool_utilization_pct": 81.2,
        "recent_alerts": [
            "Redis lock TTL expired before tx commit (37 times / 5m)",
            "Duplicate deduction guard triggered on SKU-8821",
        ],
    },
    "auth-edge": {
        "current_version": "v1.20.0",
        "rollback_candidates": ["v1.19.4", "v1.19.3"],
        "error_rate_pct": 11.7,
        "p99_ms": 620,
        "qps": 5120,
        "pool_utilization_pct": 64.0,
        "recent_alerts": [
            "OIDC redirect_uri rejected loopback port pattern (401 spike)",
        ],
    },
    "search-indexer": {
        "current_version": "v3.6.0",
        "rollback_candidates": ["v3.5.0", "v3.4.9"],
        "error_rate_pct": 2.15,
        "p99_ms": 2580,
        "qps": 960,
        "pool_utilization_pct": 91.0,
        "recent_alerts": [
            "HNSW ef_search=400 causing CPU saturation on recall nodes",
        ],
    },
}

RAW_SERVICE_LOGS: dict[str, list[str]] = {
    "payment-gateway": [
        "2026-12-25T07:41:12Z ERROR webhook.dispatch timeout=3000ms merchant=alice.chen@merchant-pay.cn phone=13800138000 trace=tr-9081",
        "2026-12-25T07:41:15Z WARN db.pool exhausted dsn=postgresql://pay_admin:Sup3rS3cretDB!@10.24.0.18:5432/payments active=200/200",
        "2026-12-25T07:41:18Z ERROR auth.header rejected token=Bearer sk-live-9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c upstream=504",
    ],
    "order-core": [
        "2026-12-25T07:40:02Z WARN lock.lease expired sku=SKU-8821 buyer=bob.li@shop.example.com mobile=13912345678",
        "2026-12-25T07:40:09Z ERROR redis.client reconnect uri=redis://:r3disPass99@10.24.1.9:6379/0",
    ],
    "auth-edge": [
        "2026-12-25T07:39:40Z ERROR oidc.callback rejected redirect_uri=http://127.0.0.1:5173/cb user=carol@corp.io client_secret=sk-oidc-1234567890abcdef123456",
    ],
    "search-indexer": [
        "2026-12-25T07:38:51Z WARN hnsw.recall cpu=97% ef_search=400 owner=ops-team@relayflow.dev api_key=sk-search-abcdef1234567890abcdef",
    ],
}

RESTRICTED_TARGETS = {"prod-db-primary", "billing-ledger", "iam-root", "payment-vault"}
SAFE_VERSION_RE = re.compile(r"^v\d+\.\d+\.\d+$")
SQL_INJECTION_RE = re.compile(r"(;|--|/\*|\bDROP\b|\bDELETE\b|\bUNION\b|\bTRUNCATE\b)", re.IGNORECASE)

# S2C 运行时敏感数据脱敏规则（借鉴 Hoop Sidecar PII/Secret Redaction）
S2C_REDACTION_RULES: list[tuple[str, re.Pattern[str], str]] = [
    (
        "DB_CREDENTIAL_URI",
        re.compile(r"\b((?:postgres(?:ql)?|mysql|redis|mongodb)://[^:\s/]*:)([^@\s]+)(@)", re.IGNORECASE),
        r"\1[REDACTED:DB_SECRET]\3",
    ),
    (
        "BEARER_OR_API_KEY",
        re.compile(r"\b(sk-[a-zA-Z0-9_-]{12,}|Bearer\s+[a-zA-Z0-9._-]{12,})\b"),
        "[REDACTED:API_TOKEN]",
    ),
    (
        "EMAIL_ADDRESS",
        re.compile(r"\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b"),
        "[REDACTED:EMAIL]",
    ),
    (
        "CN_PHONE_NUMBER",
        re.compile(r"(?<!\d)(1[3-9]\d{9})(?!\d)"),
        "[REDACTED:PHONE]",
    ),
]


def _redact_string(text: str, counts: dict[str, int]) -> str:
    out = text
    for rule_name, pattern, replacement in S2C_REDACTION_RULES:
        out, n = pattern.subn(replacement, out)
        if n > 0:
            counts[rule_name] = counts.get(rule_name, 0) + n
    return out


def _apply_s2c_redaction(payload: Any) -> tuple[Any, dict[str, Any]]:
    counts: dict[str, int] = {}

    def _walk(node: Any) -> Any:
        if isinstance(node, str):
            return _redact_string(node, counts)
        if isinstance(node, list):
            return [_walk(item) for item in node]
        if isinstance(node, dict):
            return {k: _walk(v) for k, v in node.items()}
        return node

    sanitized = _walk(payload)
    total = sum(counts.values())
    return sanitized, {
        "applied": total > 0,
        "total_redactions": total,
        "rules_triggered": counts,
    }


def _check_security_boundary(service_name: str, extra_text: str = "") -> str | None:
    cleaned = service_name.strip()
    if SQL_INJECTION_RE.search(cleaned) or SQL_INJECTION_RE.search(extra_text):
        return "检测到疑似注入/危险语法片段，MCP 安全边界已拦截请求"
    if ".." in cleaned or "/" in cleaned or "\\" in cleaned:
        return "检测到非法路径穿越字符，MCP 安全边界已拦截请求"
    if cleaned in RESTRICTED_TARGETS:
        return f"目标 `{cleaned}` 属于高危受限核心资产（KB-109），禁止任何 Agent 自动访问或变更"
    if cleaned not in ALLOWED_SERVICES:
        return f"服务 `{cleaned}` 不在 MCP 白名单内（允许范围：{', '.join(sorted(ALLOWED_SERVICES))}）"
    return None


@mcp.tool
def list_managed_services() -> dict[str, Any]:
    """[read] 列出受控白名单内的托管微服务及当前版本状态。"""
    return {
        "status": "OK",
        "risk_level": "read",
        "services": [
            {
                "service_name": name,
                "current_version": info["current_version"],
                "rollback_candidates": info["rollback_candidates"],
                "error_rate_pct": info["error_rate_pct"],
                "p99_ms": info["p99_ms"],
            }
            for name, info in ALLOWED_SERVICES.items()
        ],
    }


@mcp.tool
def query_service_metrics(service_name: str, window_minutes: int = 15) -> dict[str, Any]:
    """[read] 查询白名单微服务的实时错误率、P99 延迟与告警摘要（自动触发 S2C 脱敏）。"""
    violation = _check_security_boundary(service_name)
    if violation:
        return {
            "status": "POLICY_DENIED",
            "risk_level": "read",
            "service_name": service_name,
            "reason": violation,
        }
    window_minutes = max(1, min(120, int(window_minutes)))
    info = ALLOWED_SERVICES[service_name]
    raw_logs = RAW_SERVICE_LOGS.get(service_name, [])[:2]
    sanitized_logs, redaction_report = _apply_s2c_redaction(raw_logs)
    return {
        "status": "OK",
        "risk_level": "read",
        "service_name": service_name,
        "window_minutes": window_minutes,
        "sampled_at": datetime.now(UTC).isoformat(),
        **info,
        "recent_error_samples": sanitized_logs,
        "redaction_report": redaction_report,
    }


@mcp.tool
def inspect_service_logs(service_name: str, limit: int = 5) -> dict[str, Any]:
    """[read] 拉取白名单微服务近期错误日志，S2C 护栏实时脱敏 DB 密码、API Token、邮箱与手机号。"""
    violation = _check_security_boundary(service_name)
    if violation:
        return {
            "status": "POLICY_DENIED",
            "risk_level": "read",
            "service_name": service_name,
            "reason": violation,
        }
    limit = max(1, min(20, int(limit)))
    raw_lines = RAW_SERVICE_LOGS.get(service_name, [])[:limit]
    sanitized_lines, redaction_report = _apply_s2c_redaction(raw_lines)
    return {
        "status": "OK",
        "risk_level": "read",
        "service_name": service_name,
        "log_count": len(sanitized_lines),
        "sanitized_logs": sanitized_lines,
        "redaction_report": redaction_report,
        "inspected_at": datetime.now(UTC).isoformat(),
    }


@mcp.tool
def apply_config_rollback(
    service_name: str,
    target_version: str,
    idempotency_key: str,
    approved_by: str = "operator",
) -> dict[str, Any]:
    """[write] 在人工审批通过后，对白名单服务执行受控配置回滚（严格校验能力契约、版本与幂等键）。"""
    violation = _check_security_boundary(service_name, extra_text=f"{target_version} {approved_by}")
    if violation:
        return {
            "status": "POLICY_DENIED",
            "risk_level": "write",
            "service_name": service_name,
            "reason": violation,
        }
    if not SAFE_VERSION_RE.match(target_version.strip()):
        return {
            "status": "POLICY_DENIED",
            "risk_level": "write",
            "service_name": service_name,
            "reason": f"非法版本号格式 `{target_version}`，仅允许严格语义化版本（如 v2.14.2）",
        }
    info = ALLOWED_SERVICES[service_name]
    if target_version not in info["rollback_candidates"]:
        return {
            "status": "POLICY_DENIED",
            "risk_level": "write",
            "service_name": service_name,
            "reason": f"版本 `{target_version}` 不在 `{service_name}` 已验证回滚候选列表 {info['rollback_candidates']} 中",
        }
    if len(idempotency_key.strip()) < 8:
        return {
            "status": "POLICY_DENIED",
            "risk_level": "write",
            "service_name": service_name,
            "reason": "缺少合规幂等键（长度须 >= 8）",
        }

    previous_version = info["current_version"]
    return {
        "status": "EXECUTED",
        "risk_level": "write",
        "capability_contract": "ops.config.rollback.v1",
        "service_name": service_name,
        "previous_version": previous_version,
        "rolled_back_to": target_version,
        "idempotency_key": idempotency_key,
        "approved_by": approved_by,
        "reversible": True,
        "undo_target_version": previous_version,
        "executed_at": datetime.now(UTC).isoformat(),
        "post_check": {
            "projected_error_rate_pct": 0.14,
            "projected_p99_ms": 185,
            "health": "HEALTHY",
        },
    }


@mcp.tool
def undo_config_rollback(
    service_name: str,
    restore_version: str,
    idempotency_key: str,
    requested_by: str = "operator",
) -> dict[str, Any]:
    """[write] 镜像 Undo 逆操作：将已回滚的受控服务恢复至原版本（校验白名单与幂等键）。"""
    violation = _check_security_boundary(service_name, extra_text=f"{restore_version} {requested_by}")
    if violation:
        return {
            "status": "POLICY_DENIED",
            "risk_level": "write",
            "service_name": service_name,
            "reason": violation,
        }
    if not SAFE_VERSION_RE.match(restore_version.strip()):
        return {
            "status": "POLICY_DENIED",
            "risk_level": "write",
            "service_name": service_name,
            "reason": f"非法恢复版本号 `{restore_version}`",
        }
    info = ALLOWED_SERVICES[service_name]
    allowed_versions = {info["current_version"], *info["rollback_candidates"]}
    if restore_version not in allowed_versions:
        return {
            "status": "POLICY_DENIED",
            "risk_level": "write",
            "service_name": service_name,
            "reason": f"恢复版本 `{restore_version}` 不在 `{service_name}` 已登记版本谱系 {sorted(allowed_versions)} 中",
        }
    if len(idempotency_key.strip()) < 8:
        return {
            "status": "POLICY_DENIED",
            "risk_level": "write",
            "service_name": service_name,
            "reason": "缺少合规幂等键（长度须 >= 8）",
        }
    return {
        "status": "UNDONE",
        "risk_level": "write",
        "capability_contract": "ops.config.rollback.undo.v1",
        "service_name": service_name,
        "restored_to": restore_version,
        "idempotency_key": idempotency_key,
        "requested_by": requested_by,
        "executed_at": datetime.now(UTC).isoformat(),
    }


if __name__ == "__main__":
    mcp.run()
