from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass
from typing import Any

import httpx

from app.config import settings


class BudgetExceededError(RuntimeError):
    """单次运行超过 Token 预算上限触发熔断。"""


@dataclass
class GatewayResult:
    content: str
    model_used: str
    tokens_used: int
    cost_usd: float
    latency_ms: int
    fallback_triggered: bool
    fallback_reason: str | None = None
    mode: str = "replay"


class ModelGateway:
    """多模型路由、超时自动降级、Token 预算熔断与可选 Langfuse 遥测网关。"""

    def __init__(self) -> None:
        self._langfuse: Any = None
        if settings.langfuse_enabled:
            try:
                from langfuse import Langfuse

                self._langfuse = Langfuse(
                    public_key=settings.langfuse_public_key,
                    secret_key=settings.langfuse_secret_key,
                    host=settings.langfuse_host,
                )
            except Exception:
                self._langfuse = None

    async def complete(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        context: dict[str, Any],
        tokens_so_far: int = 0,
        simulate_primary_timeout: bool = False,
        tier: str = "strong",
    ) -> GatewayResult:
        if tokens_so_far >= settings.run_max_tokens:
            raise BudgetExceededError(
                f"已消耗 {tokens_so_far} tokens，超过单任务熔断阈值 {settings.run_max_tokens}"
            )

        t0 = time.perf_counter()
        primary_model = settings.llm_primary_model
        fallback_model = settings.llm_fallback_model

        if settings.is_live_llm and not simulate_primary_timeout:
            try:
                return await self._call_openai_compat(
                    model=primary_model,
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    fallback_triggered=False,
                    fallback_reason=None,
                )
            except Exception as exc:
                return await self._call_openai_compat(
                    model=fallback_model,
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    fallback_triggered=True,
                    fallback_reason=f"主模型 {primary_model} 异常 ({type(exc).__name__})，自动降级至 {fallback_model}",
                )

        # Replay / 降级演示模式：零 API Key 真实走完完整调度与故障切换语义
        fallback_triggered = False
        fallback_reason: str | None = None
        model_used = primary_model

        if simulate_primary_timeout:
            await asyncio.sleep(0.28)
            fallback_triggered = True
            fallback_reason = (
                f"主模型 {primary_model} 触发 {settings.llm_timeout_seconds:.0f}s 超时（模拟 429/Timeout），"
                f"Gateway 指数退避后自动降级至 {fallback_model}"
            )
            model_used = fallback_model
        else:
            await asyncio.sleep(0.18)

        content = self._synthesize_replay_plan(context, system_prompt)
        latency_ms = int((time.perf_counter() - t0) * 1000)
        tokens_used = max(210, min(680, len(user_prompt) // 2 + len(content)))
        cost_usd = round(tokens_used * (0.0000018 if tier == "strong" else 0.0000008), 5)

        self._report_langfuse(model_used, system_prompt, user_prompt, content, tokens_used, latency_ms)
        return GatewayResult(
            content=content,
            model_used=model_used,
            tokens_used=tokens_used,
            cost_usd=cost_usd,
            latency_ms=latency_ms,
            fallback_triggered=fallback_triggered,
            fallback_reason=fallback_reason,
            mode="replay",
        )

    async def _call_openai_compat(
        self,
        *,
        model: str,
        system_prompt: str,
        user_prompt: str,
        fallback_triggered: bool,
        fallback_reason: str | None,
    ) -> GatewayResult:
        t0 = time.perf_counter()
        url = settings.llm_base_url.rstrip("/") + "/chat/completions"
        headers = {
            "Authorization": f"Bearer {settings.llm_api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": model,
            "temperature": 0.2,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds) as client:
            resp = await client.post(url, headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()

        content = data["choices"][0]["message"]["content"]
        usage = data.get("usage", {})
        tokens_used = int(usage.get("total_tokens", 320))
        latency_ms = int((time.perf_counter() - t0) * 1000)
        cost_usd = round(tokens_used * 0.000002, 5)
        self._report_langfuse(model, system_prompt, user_prompt, content, tokens_used, latency_ms)
        return GatewayResult(
            content=content,
            model_used=model,
            tokens_used=tokens_used,
            cost_usd=cost_usd,
            latency_ms=latency_ms,
            fallback_triggered=fallback_triggered,
            fallback_reason=fallback_reason,
            mode="live",
        )

    @staticmethod
    def _synthesize_replay_plan(context: dict[str, Any], system_prompt: str) -> str:
        kb = context.get("kb", {})
        metrics = context.get("metrics", {})
        service = context.get("service_name", "unknown")
        max_conf = float(kb.get("max_confidence", 0.0))
        hits = kb.get("hits", [])
        top_hit = hits[0] if hits else None
        prompt_note = f"（已应用自定义规划约束：{system_prompt[:42]}）" if context.get("prompt_override") else ""

        if metrics.get("status") == "POLICY_DENIED":
            return (
                f"MCP 安全边界已拦截对受限目标 `{service}` 的探测请求：{metrics.get('reason')}。"
                "严禁绕过白名单执行写动作，已转入只读审计复盘。"
            )

        if max_conf < 0.28 or not top_hit or top_hit.get("safe_version") == "N/A":
            return (
                f"当前工单与知识库最高匹配度仅 {max_conf:.2f}（低于拒答阈值 0.28），"
                "为防止幻觉与误操作，系统按 [KB-110] 原则触发低置信拒答，建议转交值班 SRE 人工研判。"
            )

        safe_ver = top_hit["safe_version"]
        kb_id = top_hit["id"]
        err_rate = metrics.get("error_rate_pct", 0.0)
        p99 = metrics.get("p99_ms", 0)
        cur_ver = metrics.get("current_version", "unknown")
        return (
            f"根因定位{prompt_note}：依据 [{kb_id}]《{top_hit['title']}》，并结合 MCP 实时遥测"
            f"（{service} 当前版本 {cur_ver}，错误率 {err_rate}%，P99 延迟 {p99}ms），"
            f"判定为近期版本引入的回归故障。建议在人工审批通过后，执行受控回滚至已验证稳定版 {safe_ver}。"
        )

    def _report_langfuse(
        self,
        model: str,
        system_prompt: str,
        user_prompt: str,
        output: str,
        tokens: int,
        latency_ms: int,
    ) -> None:
        if self._langfuse is None:
            return
        try:
            trace = self._langfuse.trace(name="relayflow-gateway-call")
            trace.generation(
                name="llm-complete",
                model=model,
                input={"system": system_prompt[:300], "user": user_prompt[:500]},
                output=output[:500],
                usage={"total": tokens},
                metadata={"latency_ms": latency_ms},
            )
        except Exception:
            pass


gateway = ModelGateway()
