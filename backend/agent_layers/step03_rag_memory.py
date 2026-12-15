"""Bước 03 — RAG & MEMORY: Kho Runbook xử lý sự cố Homelab và bộ nhớ hội thoại."""
from __future__ import annotations

import json
from typing import Dict, List

from agent_layers.step07_cache_router import load_runbooks_cached

RAW_RUNBOOKS: bytes = json.dumps(
    [
        {
            "id": "RB-01",
            "title": "Xử lý đầy ổ đĩa (Disk > 85%)",
            "keywords": ["disk", "đầy ổ", "dung lượng", "full disk", "dọn dẹp"],
            "content": "Kiểm tra thư mục lớn bằng df -h; dọn log Docker/journald cũ; kiểm tra quota từng user trên Cloud NAS.",
        },
        {
            "id": "RB-02",
            "title": "Chẩn đoán VPS mất kết nối SSH",
            "keywords": ["ssh", "vps", "kết nối", "timeout", "mất kết nối"],
            "content": "Kiểm tra ping/port 22, xác minh public key id_ed25519 trong authorized_keys và kiểm tra firewall ufw.",
        },
        {
            "id": "RB-03",
            "title": "Quá tải CPU / RAM trên Node",
            "keywords": ["cpu", "ram", "quá tải", "chậm", "restart", "nginx"],
            "content": "Đọc top tiến trình tiêu thụ cao qua psutil; kiểm tra worker Nginx/Gunicorn; chỉ restart dịch vụ sau khi admin duyệt HITL.",
        },
    ],
    ensure_ascii=False,
).encode("utf-8")


def search_runbook(topic: str) -> str:
    """Tra cứu tài liệu Runbook xử lý sự cố nội bộ (RAG)."""
    docs, rev = load_runbooks_cached(RAW_RUNBOOKS)
    q = topic.lower()
    for doc in docs:
        if any(kw in q for kw in doc["keywords"]):
            return f"[{doc['id']} | rev={rev}] {doc['title']}: {doc['content']}"
    return f"Không tìm thấy hướng dẫn phù hợp cho '{topic}' trong Runbook (rev={rev})."


class SessionMemory:
    """Bộ nhớ ngắn hạn lưu tối đa 4 lượt hội thoại gần nhất theo phiên."""

    def __init__(self, turns: List[Dict[str, str]] | None = None, window: int = 4) -> None:
        self.turns = list(turns or [])
        self.window = window

    def format_recent(self) -> str:
        if not self.turns:
            return ""
        recent = self.turns[-self.window :]
        return "\nLịch sử hội thoại gần nhất:\n" + "\n".join(
            f"Human: {t['user']}\nAssistant: {t['assistant']}" for t in recent
        )
