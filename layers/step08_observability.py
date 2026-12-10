"""Bước 08 — OBSERVABILITY: Phân tích đầu ra ReAct/JSON và ghi nhật ký truy vết từng bước."""
from __future__ import annotations

import json
import re
import time
from typing import Any, Dict, List, Optional


def parse_react_output(text: str) -> tuple[str, str, Dict[str, Any], Optional[str]]:
    """Hỗ trợ bóc tách cả định dạng ReAct text lẫn JSON thuần từ LLM."""
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```(?:json)?\s*", "", stripped)
    if stripped.startswith("{"):
        try:
            obj, _ = json.JSONDecoder().raw_decode(stripped)
            if isinstance(obj, dict) and ("action" in obj or "final_answer" in obj):
                ai = obj.get("action_input")
                return (
                    str(obj.get("thought") or "").strip(),
                    str(obj.get("action") or "None").strip(),
                    ai if isinstance(ai, dict) else {},
                    str(obj["final_answer"]).strip() if obj.get("final_answer") else None,
                )
        except Exception:
            pass

    t_m = re.search(r"(?:\*\*)?Thought:(?:\*\*)?\s*(.*?)(?=\n(?:\*\*)?Action:|\n(?:\*\*)?Final Answer:|$)", text, re.DOTALL)
    a_m = re.search(r"(?:\*\*)?Action:(?:\*\*)?\s*([a-zA-Z0-9_]+)", text)
    f_m = re.search(r"(?:\*\*)?Final Answer:(?:\*\*)?\s*(.*)", text, re.DOTALL)
    action_input: Dict[str, Any] = {}
    ai_m = re.search(r"(?:\*\*)?Action Input:(?:\*\*)?\s*", text)
    if ai_m:
        rest = text[ai_m.end():].lstrip()
        if rest.startswith("```"):
            rest = re.sub(r"^```(?:json)?\s*", "", rest)
        brace_idx = rest.find("{")
        if brace_idx != -1:
            try:
                parsed, _ = json.JSONDecoder().raw_decode(rest[brace_idx:])
                if isinstance(parsed, dict):
                    action_input = parsed
            except Exception:
                action_input = {}
    return (
        t_m.group(1).strip() if t_m else "",
        a_m.group(1).strip() if a_m else "None",
        action_input,
        f_m.group(1).strip() if f_m else None,
    )


def build_agent_result(
    mode: str,
    query: str,
    final_answer: str,
    steps: List[Dict[str, Any]],
    blocked: bool,
    started_perf: float,
) -> Dict[str, Any]:
    """Đóng gói nhật ký truy vết (trace) và độ trễ chuẩn cho demo & benchmark."""
    return {
        "mode": mode,
        "query": query,
        "final_answer": final_answer,
        "steps": steps,
        "steps_count": len(steps),
        "blocked": blocked,
        "latency_ms": round((time.perf_counter() - started_perf) * 1000, 2),
    }
