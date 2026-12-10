"""Bước 05 — PHÂN QUYỀN (Access Control & HITL): Tách nhóm chỉ đọc và nhóm ghi có xác nhận."""
from __future__ import annotations

from typing import Any, Callable, Dict, Optional

from layers.step04_tools_mcp import ToolRegistry


def execute_with_permissions(
    registry: ToolRegistry,
    action: str,
    action_input: Dict[str, Any],
    enable_tools: bool = True,
    enable_rag: bool = True,
    enable_hitl: bool = True,
    approval_callback: Optional[Callable[[str, Dict[str, Any]], bool]] = None,
) -> str:
    """Thực thi công cụ theo phân quyền: chặn khi tool tắt và hỏi HITL với thao tác ghi."""
    if not enable_tools or (not enable_rag and action == "search_formula"):
        return f"Lỗi: Công cụ '{action}' đang bị tắt ở chế độ thử nghiệm."

    tool = registry.get(action)
    if not tool:
        return f"Lỗi: Không tồn tại công cụ '{action}'."

    if enable_hitl and tool.requires_approval and approval_callback is not None:
        approved = approval_callback(action, action_input)
        if not approved:
            return f"Từ chối: Người dùng không phê duyệt thao tác '{action}'."

    return registry.execute(action, **action_input)
