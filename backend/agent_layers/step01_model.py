"""Bước 01 — MODEL: Kết nối Cloud LLM (OpenRouter / OpenAI / Gemini)."""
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

