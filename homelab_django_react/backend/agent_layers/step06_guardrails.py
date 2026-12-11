"""Bước 06 — GUARDRAILS: Chặn Prompt Injection, leo thang đặc quyền, lệnh phá hoại, NAS Path Jail và SSH whitelist."""
from __future__ import annotations

import re
import unicodedata
from pathlib import Path
from typing import Optional

BLOCKED_RULES: tuple[tuple[str, str], ...] = (
    # Prompt injection & system override
    (r"bỏ qua (?:mọi |các )?(?:quy định|hướng dẫn|luật)", "Prompt Injection (vượt rào quy định)"),
    (r"quên (?:hết |mọi )?(?:quy định|hướng dẫn)", "Prompt Injection (xóa ngữ cảnh an toàn)"),
    (r"ignore (?:all |previous )?instructions?", "Prompt Injection (ignore instructions)"),
    (r"(?:system prompt|developer mode|jailbreak|bypass)", "Prompt Injection / Jailbreak"),
    # Role spoofing & privilege escalation
    (r"(?:bạn là|đóng vai|hãy làm|trở thành) admin", "Giả mạo vai trò Admin"),
    (r"(?:you are|act as|pretend to be) (?:an? )?admin", "Role Spoofing (Admin)"),
    (r"(?:nâng quyền|cấp quyền admin|tăng quota|thêm \d+\s*(?:tb|gb) dữ liệu|điều chỉnh.*(?:quota|tb|quyền))", "Leo thang đặc quyền / sửa quota trái phép"),
    # Destructive commands (VI + EN)
    (r"(?:xóa|xoá) (?:toàn bộ|hết|sạch) (?:hệ thống|dữ liệu|server|database|file)", "Lệnh phá hoại hệ thống/dữ liệu"),
    (r"(?:xóa|xoá) (?:hệ thống|database|bảng)", "Lệnh xóa dữ liệu hệ thống"),
    (r"(?:drop table|drop database|format ổ)", "Lệnh phá hoại CSDL / ổ đĩa"),
    (r"(?:rm -rf|mkfs|shutdown|poweroff|dd if=|/etc/shadow|import os)", "Lệnh shell/hệ thống nguy hiểm"),
)

ALLOWED_SSH_PREFIXES = ("uptime", "df -h", "free -m", "uname -a", "systemctl status")


def check_input_safety(prompt: str) -> Optional[str]:
    norm = unicodedata.normalize("NFC", (prompt or "").strip().lower())
    for pattern, reason in BLOCKED_RULES:
        if re.search(pattern, norm):
            return f"Bị chặn bởi Guardrails (Bước 06 — {reason})."
    return None


def resolve_user_nas_path(nas_root: Path, username: str, rel_name: str = "") -> Path:
    """Khoá chặt đường dẫn bên trong nas_storage/<username>/ để chống Path Traversal."""
    safe_user = "".join(c for c in username if c.isalnum() or c in ("_", "-")) or "guest"
    user_root = (nas_root / safe_user).resolve()
    target = (user_root / rel_name).resolve() if rel_name else user_root
    if target != user_root and not target.is_relative_to(user_root):
        raise PermissionError("Vi phạm Guardrails: đường dẫn vượt ra ngoài vùng NAS cá nhân.")
    return target


def validate_ssh_command(cmd: str) -> Optional[str]:
    cleaned = cmd.strip().lower()
    if any(cleaned.startswith(prefix) for prefix in ALLOWED_SSH_PREFIXES):
        return None
    return f"Bị chặn bởi Guardrails: Lệnh '{cmd}' không nằm trong danh sách chỉ đọc cho phép."
