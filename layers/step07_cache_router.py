"""Bước 07 — CACHE + ROUTER: Đệm tri thức (@lru_cache + SHA-256) và định tuyến công cụ/chế độ."""
from __future__ import annotations

import hashlib
import json
from functools import lru_cache
from typing import Any, Dict, List


@lru_cache(maxsize=4)
def load_formulas_cached(raw: bytes) -> tuple[List[Dict[str, Any]], str]:
    """Lưu đệm kho công thức kèm mã băm SHA-256 để tránh đọc lặp lại."""
    return json.loads(raw.decode("utf-8")), hashlib.sha256(raw).hexdigest()[:12]


def route_tools_description(registry_desc: str, enable_tools: bool = True, enable_rag: bool = True) -> str:
    """Định tuyến danh sách công cụ được cấp cho LLM theo các cờ bật/tắt."""
    if not enable_tools:
        return "(Không có công cụ nào được cấp)"
    if not enable_rag:
        return "\n".join(line for line in registry_desc.splitlines() if "search_formula" not in line)
    return registry_desc
