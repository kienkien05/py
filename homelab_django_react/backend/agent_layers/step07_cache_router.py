"""Bước 07 — CACHE + ROUTER: Đệm Runbook SHA-256, cache metric 5s, FAQ cache theo role và định tuyến model."""
from __future__ import annotations

import hashlib
import json
import os
import time
from functools import lru_cache
from typing import Any, Callable, Dict, List, Optional

_METRICS_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}
_RESPONSE_CACHE: Dict[str, Dict[str, Any]] = {}

_LIVE_OR_MUTATING_KEYWORDS = (
    "cpu", "ram", "disk", "host", "vps", "nas", "file", "tệp", "quota",
    "restart", "khởi động", "reboot", "docker", "minecraft", "metric",
)
_COMPLEX_KEYWORDS = (
    "phân tích", "so sánh", "tại sao", "nguyên nhân", "kế hoạch",
    "chi tiết", "tối ưu", "kiến trúc", "bảo mật", "debug",
)


@lru_cache(maxsize=4)
def load_runbooks_cached(raw: bytes) -> tuple[List[Dict[str, Any]], str]:
    return json.loads(raw.decode("utf-8")), hashlib.sha256(raw).hexdigest()[:12]


def get_cached_host_metrics(fetcher: Callable[[], Dict[str, Any]], ttl_seconds: float = 5.0) -> Dict[str, Any]:
    now = time.monotonic()
    if _METRICS_CACHE["data"] is not None and (now - _METRICS_CACHE["ts"]) < ttl_seconds:
        return _METRICS_CACHE["data"]
    data = fetcher()
    _METRICS_CACHE["ts"] = now
    _METRICS_CACHE["data"] = data
    return data


def is_cacheable_query(prompt: str) -> bool:
    low = (prompt or "").strip().lower()
    if not low:
        return False
    return not any(k in low for k in _LIVE_OR_MUTATING_KEYWORDS)


def _cache_key(role: str, prompt: str) -> str:
    norm = " ".join((prompt or "").strip().lower().split())
    digest = hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]
    return f"{role}:{digest}"


def get_cached_response(role: str, prompt: str, ttl_seconds: float = 300.0) -> Optional[Dict[str, Any]]:
    if not is_cacheable_query(prompt):
        return None
    entry = _RESPONSE_CACHE.get(_cache_key(role, prompt))
    if not entry:
        return None
    if (time.monotonic() - entry["ts"]) >= ttl_seconds:
        _RESPONSE_CACHE.pop(_cache_key(role, prompt), None)
        return None
    return entry


def set_cached_response(role: str, prompt: str, final_answer: str, provider_name: str) -> None:
    if not is_cacheable_query(prompt) or not final_answer:
        return
    if len(_RESPONSE_CACHE) >= 128:
        oldest_key = min(_RESPONSE_CACHE, key=lambda k: _RESPONSE_CACHE[k]["ts"])
        _RESPONSE_CACHE.pop(oldest_key, None)
    _RESPONSE_CACHE[_cache_key(role, prompt)] = {
        "ts": time.monotonic(),
        "final_answer": final_answer,
        "provider": provider_name,
    }


def select_model_tier(prompt: str) -> str:
    """Định tuyến: câu ngắn/FAQ dùng model nhỏ ('fast'), câu phức tạp dùng ('standard')."""
    low = (prompt or "").strip().lower()
    if len(low) <= 80 and not any(k in low for k in _COMPLEX_KEYWORDS):
        return "fast"
    return "standard"


def resolve_gemini_model_for_tier(tier: str) -> str:
    fast_m = os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash-lite")
    std_m = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite")
    return fast_m if tier == "fast" else std_m


def route_tools_description(registry_desc: str, enable_tools: bool = True, enable_rag: bool = True) -> str:
    if not enable_tools:
        return "(Không có công cụ nào được cấp)"
    if not enable_rag:
        return "\n".join(line for line in registry_desc.splitlines() if "search_runbook" not in line)
    return registry_desc
