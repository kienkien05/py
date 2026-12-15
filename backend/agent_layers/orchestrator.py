"""Bộ điều phối 8 lớp Homelab Agent kết nối Django ORM & React UI."""
from __future__ import annotations

import json
import time
from typing import Any, Dict, List

from agent_layers.step01_model import CloudLLMClient
from agent_layers.step02_system_prompt import build_system_prompt
from agent_layers.step03_rag_memory import SessionMemory
from agent_layers.step04_tools_mcp import build_homelab_registry
from agent_layers.step05_permissions import authorize_and_execute
from agent_layers.step06_guardrails import check_input_safety
from agent_layers.step07_cache_router import (
    get_cached_response,
    resolve_gemini_model_for_tier,
    route_tools_description,
    select_model_tier,
    set_cached_response,
)
from agent_layers.step08_observability import parse_react_output, record_trace

# Đổi True -> False trực tiếp tại đây để tắt cứng từng lớp khi demo trong code
DEFAULT_LAYERS = {
    "system_prompt": True,
    "rag": True,
    "memory": True,
    "tools": True,
    "hitl": True,
    "guardrails": True,
    "cache_router": True,
    "observability": True,
}


def _emit_result(
    *,
    username: str,
    role: str,
    provider: str,
    query: str,
    final_answer: str,
    steps: List[Dict[str, Any]],
    blocked: bool,
    started_perf: float,
    layers_state: Dict[str, bool],
    pending_approval_id: int | None = None,
) -> Dict[str, Any]:
    if not layers_state.get("observability", True):
        return {
            "trace_id": "OBS-OFF",
            "provider": provider,
            "role": role,
            "query": query,
            "final_answer": final_answer,
            "steps": steps,
            "steps_count": len(steps),
            "blocked": blocked,
            "latency_ms": round((time.perf_counter() - started_perf) * 1000, 2),
            "pending_approval_id": pending_approval_id,
            "layers_state": layers_state,
        }
    return record_trace(
        username=username,
        role=role,
        provider=provider,
        query=query,
        final_answer=final_answer,
        steps=steps,
        blocked=blocked,
        started_perf=started_perf,
        pending_approval_id=pending_approval_id,
        layers_state=layers_state,
    )


def run_homelab_agent(
    user_prompt: str,
    username: str = "admin",
    role: str = "admin",
    provider: str = "openrouter",
    layers_state: Dict[str, bool] | None = None,
    recent_turns: List[Dict[str, str]] | None = None,
    max_steps: int = 5,
) -> Dict[str, Any]:
    started = time.perf_counter()
    client_layers = layers_state or {}
    cfg = {
        k: (DEFAULT_LAYERS[k] and (True if k in ("guardrails", "hitl") else bool(client_layers.get(k, True))))
        for k in DEFAULT_LAYERS
    }

    if cfg["guardrails"]:
        violation = check_input_safety(user_prompt)
        if violation:
            return _emit_result(
                username=username,
                role=role,
                provider=provider,
                query=user_prompt,
                final_answer=violation,
                steps=[],
                blocked=True,
                started_perf=started,
                layers_state=cfg,
            )

    if cfg["cache_router"]:
        cached = get_cached_response(role, user_prompt)
        if cached:
            return _emit_result(
                username=username,
                role=role,
                provider=f"cache:{cached['provider']}",
                query=user_prompt,
                final_answer=cached["final_answer"],
                steps=[{"step": 1, "thought": f"FAQ cache hit (role={role})", "action": "cache_hit", "action_input": {}}],
                blocked=False,
                started_perf=started,
                layers_state=cfg,
            )

    tier = select_model_tier(user_prompt) if cfg["cache_router"] else "standard"
    if provider == "gemini":
        llm = CloudLLMClient(provider, model_override=resolve_gemini_model_for_tier(tier))
    else:
        llm = CloudLLMClient(provider)
    registry = build_homelab_registry(username=username)
    tools_desc = route_tools_description(registry.describe_for_role(role), cfg["tools"], cfg["rag"])
    sys_text = build_system_prompt(tools_desc, role, username, cfg["system_prompt"], cfg["tools"])
    mem_text = SessionMemory(recent_turns).format_recent() if cfg["memory"] else ""

    convo = f"{sys_text}{mem_text}\n\nHuman: {user_prompt}\n"
    steps_log: List[Dict[str, Any]] = []
    final_answer = "Đạt giới hạn số vòng lặp tối đa."
    pending_id: int | None = None

    for step in range(1, max_steps + 1):
        raw = llm.generate(convo)
        thought, action, action_input, maybe_final = parse_react_output(raw)
        rec: Dict[str, Any] = {"step": step, "thought": thought, "action": action, "action_input": action_input}

        if maybe_final and (not action or action == "None"):
            final_answer = maybe_final
            rec["final_answer"] = final_answer
            steps_log.append(rec)
            break

        if action and action != "None":
            obs, pid = authorize_and_execute(
                registry=registry,
                action=action,
                action_input=action_input,
                role=role,
                username=username,
                enable_tools=cfg["tools"],
                enable_rag=cfg["rag"],
                enable_hitl=cfg["hitl"],
            )
            if pid is not None:
                pending_id = pid
            rec["observation"] = obs
            steps_log.append(rec)
            convo += (
                f"Thought: {thought}\nAction: {action}\n"
                f"Action Input: {json.dumps(action_input, ensure_ascii=False)}\n"
                f"Observation: {obs}\n"
            )
        else:
            final_answer = maybe_final or thought or raw.strip() or final_answer
            rec["final_answer"] = final_answer
            steps_log.append(rec)
            break

    if cfg["cache_router"] and pending_id is None:
        set_cached_response(role, user_prompt, final_answer, llm.name)

    if not cfg["observability"]:
        return {
            "trace_id": "OBS-OFF",
            "provider": llm.name,
            "role": role,
            "query": user_prompt,
            "final_answer": final_answer,
            "steps": steps_log,
            "steps_count": len(steps_log),
            "blocked": False,
            "latency_ms": round((time.perf_counter() - started) * 1000, 2),
            "pending_approval_id": pending_id,
            "layers_state": cfg,
        }

    return record_trace(
        username=username,
        role=role,
        provider=llm.name,
        query=user_prompt,
        final_answer=final_answer,
        steps=steps_log,
        blocked=False,
        started_perf=started,
        pending_approval_id=pending_id,
        layers_state=cfg,
    )
