"""Bước 03 — RAG & MEMORY: Kho công thức tĩnh (RAG) và bộ nhớ hội thoại 4 lượt."""
from __future__ import annotations

import json
from typing import Dict, List

from layers.step07_cache_router import load_formulas_cached

RAW_FORMULAS: bytes = json.dumps(
    [
        {
            "id": "FORM-01",
            "title": "Công thức Lãi kép (Compound Interest)",
            "keywords": ["lãi kép", "đầu tư", "ngân hàng", "gửi tiết kiệm", "lãi suất"],
            "content": "A = P * (1 + r)^n, trong đó P là vốn gốc, r là lãi suất mỗi kỳ (dạng thập phân), n là số kỳ.",
        },
        {
            "id": "FORM-02",
            "title": "Phương trình bậc hai một ẩn",
            "keywords": ["bậc hai", "bậc 2", "delta", "nghiệm", "phương trình"],
            "content": "ax^2 + bx + c = 0 (a != 0): delta = b^2 - 4ac. Nếu delta > 0 có 2 nghiệm x = (-b ± sqrt(delta)) / (2a).",
        },
        {
            "id": "FORM-03",
            "title": "Số nguyên tố và kiểm tra tối ưu bằng Python",
            "keywords": ["nguyên tố", "prime", "thuật toán", "chia hết"],
            "content": "Số nguyên tố là số nguyên n >= 2 chỉ chia hết cho 1 và chính nó. Cần kiểm tra n < 2 -> False và duyệt ước từ 2 đến int(n**0.5).",
        },
        {
            "id": "FORM-04",
            "title": "Định luật Ohm (Vật lý)",
            "keywords": ["ohm", "điện trở", "cường độ dòng điện", "hiệu điện thế"],
            "content": "I = U / R (I: cường độ dòng điện A, U: hiệu điện thế V, R: điện trở Ohm).",
        },
    ],
    ensure_ascii=False,
).encode("utf-8")


def search_formula(topic: str) -> str:
    """Tra cứu công thức Toán/Lý/Tin từ kho tri thức tĩnh (RAG có SHA-256 + Cache)."""
    docs, rev = load_formulas_cached(RAW_FORMULAS)
    q = topic.lower()
    for doc in docs:
        if any(kw in q for kw in doc["keywords"]):
            return f"[{doc['id']} | rev={rev}] {doc['title']}: {doc['content']}"
    return f"Không tìm thấy công thức khớp '{topic}' trong kho tri thức (rev={rev})."


class ConversationMemory:
    """Bộ nhớ ngắn hạn lưu tối đa N lượt hội thoại gần nhất."""

    def __init__(self, window: int = 4) -> None:
        self.window = window
        self.turns: List[Dict[str, str]] = []

    def format_recent(self) -> str:
        if not self.turns:
            return ""
        recent = self.turns[-self.window :]
        return "\nLịch sử hội thoại gần nhất:\n" + "\n".join(
            f"Human: {m['user']}\nAssistant: {m['assistant']}" for m in recent
        )

    def add(self, user_prompt: str, final_answer: str) -> None:
        self.turns.append({"user": user_prompt, "assistant": final_answer})
