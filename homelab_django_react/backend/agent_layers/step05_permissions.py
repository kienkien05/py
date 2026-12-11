"""Bước 05 — PHÂN QUYỀN (RBAC + HITL): Kiểm tra vai trò user/operator/admin và tạo PendingApproval."""
from __future__ import annotations

from typing import Any, Dict, Tuple

from agent_layers.step04_tools_mcp import ToolRegistry

ROLE_LEVEL = {"user": 1, "nas": 1, "vps": 2, "operator": 2, "admin": 3}


def authorize_and_execute(
    registry: ToolRegistry,
    action: str,
    action_input: Dict[str, Any],
    role: str,
    username: str,
    enable_tools: bool = True,
    enable_rag: bool = True,
    enable_hitl: bool = True,
) -> Tuple[str, int | None]:
    """Trả về (observation_text, pending_approval_id_or_None)."""
    if not enable_tools or (not enable_rag and action == "search_runbook"):
        return f"Lỗi: Công cụ '{action}' đang bị tắt ở chế độ thử nghiệm.", None

    tool = registry.get(action)
    if not tool:
        return f"Lỗi: Không tồn tại công cụ '{action}'.", None

    if role not in tool.allowed_roles:
        return (
            f"Bị từ chối phân quyền (RBAC): Vai trò '{role}' không được phép dùng công cụ '{action}' "
            f"(chỉ cho phép: {', '.join(tool.allowed_roles)}).",
            None,
        )

    if enable_hitl and tool.requires_approval:
        from homelab.models import PendingApproval

        pending = PendingApproval.objects.create(
            username=username,
            role=role,
            action=action,
            action_input=action_input,
            status="pending",
        )
        return (
            f"CHỜ XÁC NHẬN HITL (#{pending.id}): Thao tác '{action}' với tham số {action_input} "
            f"đã được đưa vào hàng đợi phê duyệt của quản trị viên.",
            pending.id,
        )

    return registry.execute(action, **action_input), None
