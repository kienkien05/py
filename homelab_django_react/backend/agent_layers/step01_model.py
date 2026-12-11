"""Bước 01 — MODEL: Kết nối Cloud LLM (OpenRouter / OpenAI / Gemini) và OfflineHomelabLLM."""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent


def load_dotenv() -> None:
    env_file = BASE_DIR / ".env"
    if not env_file.exists():
        return
    for raw in env_file.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_dotenv()


class CloudLLMClient:
    """Kết nối OpenRouter / OpenAI hoặc Google Gemini cho Homelab Agent."""

    def __init__(self, provider: str = "openrouter", model_override: str | None = None) -> None:
        self.provider = provider.lower()
        if self.provider in ("openai", "openrouter"):
            from openai import OpenAI

            api_key = (
                os.environ.get("OPENROUTER_API_KEY", "").strip()
                or os.environ.get("OPENAI_API_KEY", "").strip()
            )
            if not api_key or api_key.startswith("your_"):
                raise RuntimeError("Thiếu OPENROUTER_API_KEY hoặc OPENAI_API_KEY hợp lệ trong .env")
            base_url = os.environ.get("OPENAI_BASE_URL", "").strip() or (
                "https://openrouter.ai/api/v1" if self.provider == "openrouter" else None
            )
            self.model = model_override or os.environ.get("OPENAI_MODEL", "nvidia/nemotron-3-ultra-550b-a55b:free")
            self.name = f"{self.provider}:{self.model}"
            self._client = OpenAI(api_key=api_key, base_url=base_url)
        else:
            from google import genai

            api_key = os.environ.get("GEMINI_API_KEY", "").strip()
            if not api_key or api_key.startswith("your_"):
                raise RuntimeError("Thiếu GEMINI_API_KEY hợp lệ trong .env")
            self.model = model_override or os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite")
            self.name = f"gemini:{self.model}"
            self._client = genai.Client(api_key=api_key)

    def generate(self, prompt: str) -> str:
        if self.provider in ("openai", "openrouter"):
            resp = self._client.chat.completions.create(
                model=self.model,
                messages=[{"role": "user", "content": prompt}],
                temperature=0.1,
                stop=["\nObservation:", "\nObservation :"],
            )
            return (resp.choices[0].message.content or "").strip()
        resp = self._client.models.generate_content(model=self.model, contents=prompt)
        return (resp.text or "").strip()


class OfflineHomelabLLM:
    """Bộ mô phỏng ngoại tuyến giúp demo đầy đủ 8 lớp Homelab không cần API key."""

    name = "offline-homelab-simulator"

    def generate(self, prompt: str) -> str:
        turn = prompt.split("Human:")[-1]
        user_q = turn.splitlines()[0].strip() if turn.splitlines() else turn.strip()
        low = user_q.lower()

        if "cpu" in low or "ram" in low or "disk" in low or "tài nguyên" in low or "host" in low:
            if "Observation:" not in turn:
                return (
                    "Thought: Cần đọc thông số CPU, RAM, Disk thực tế của máy chủ qua get_host_metrics.\n"
                    "Action: get_host_metrics\n"
                    'Action Input: {}'
                )
            obs = turn.split("Observation:")[-1].strip()
            return (
                "Thought: Đã lấy được số liệu thực tế từ psutil.\n"
                "Action: None\nAction Input: {}\n"
                f"Final Answer: Thông số máy chủ hiện tại: {obs}"
            )

        if "nas" in low or "file" in low or "tệp" in low or "quota" in low:
            if "Observation:" not in turn:
                return (
                    "Thought: Liệt kê tệp và kiểm tra dung lượng quota NAS của người dùng hiện tại.\n"
                    "Action: list_nas_files\n"
                    'Action Input: {}'
                )
            obs = turn.split("Observation:")[-1].strip()
            return (
                "Thought: Đã kiểm tra xong thư mục NAS.\n"
                "Action: None\nAction Input: {}\n"
                f"Final Answer: Trạng thái Cloud NAS của bạn: {obs}"
            )

        if "vps" in low or "ssh" in low:
            if "Observation:" not in turn:
                return (
                    "Thought: Kiểm tra danh sách VPS và trạng thái kết nối.\n"
                    "Action: list_vps_nodes\n"
                    'Action Input: {}'
                )
            obs = turn.split("Observation:")[-1].strip()
            return (
                "Thought: Đã đọc danh sách VPS từ Django ORM.\n"
                "Action: None\nAction Input: {}\n"
                f"Final Answer: Trạng thái các VPS node: {obs}"
            )

        if "restart" in low or "khởi động lại" in low:
            if "Observation:" not in turn:
                return (
                    "Thought: Thao tác restart dịch vụ tác động hệ thống nên phải gửi qua cổng phân quyền HITL.\n"
                    "Action: restart_service\n"
                    'Action Input: {"service_name": "nginx"}'
                )
            obs = turn.split("Observation:")[-1].strip()
            return (
                "Thought: Đã ghi nhận phản hồi từ lớp phân quyền.\n"
                "Action: None\nAction Input: {}\n"
                f"Final Answer: {obs}"
            )

        if "runbook" in low or "sự cố" in low or "full disk" in low or "lỗi" in low:
            if "Observation:" not in turn:
                return (
                    "Thought: Tra cứu tài liệu xử lý sự cố nội bộ bằng RAG.\n"
                    "Action: search_runbook\n"
                    f'Action Input: {{"topic": "{user_q}"}}'
                )
            obs = turn.split("Observation:")[-1].strip()
            return (
                "Thought: Đã tra xong tài liệu runbook.\n"
                "Action: None\nAction Input: {}\n"
                f"Final Answer: Hướng dẫn từ Runbook nội bộ: {obs}"
            )

        return (
            "Thought: Không cần gọi công cụ.\n"
            "Action: None\nAction Input: {}\n"
            "Final Answer: Tôi là Homelab AI Agent. Bạn có thể hỏi về CPU/RAM/Disk, Cloud NAS, trạng thái VPS, Runbook sự cố hoặc yêu cầu restart dịch vụ (có HITL)."
        )
