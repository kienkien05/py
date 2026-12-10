"""Bước 01 — MODEL: Kết nối Cloud LLM (OpenRouter / OpenAI / Gemini) và OfflineStudyLLM."""
from __future__ import annotations

import os
import re
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def load_dotenv() -> None:
    """Đọc tệp .env (nếu có) mà không ghi đè biến môi trường hệ thống."""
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
    """Kết nối trực tiếp SDK Google Gemini hoặc OpenRouter/OpenAI khi có API key trong .env."""

    def __init__(self, provider: str = "gemini") -> None:
        self.provider = provider.lower()
        if self.provider in ("openai", "openrouter"):
            from openai import OpenAI

            api_key = (
                os.environ.get("OPENROUTER_API_KEY", "").strip()
                or os.environ.get("OPENAI_API_KEY", "").strip()
            )
            if not api_key or api_key.startswith("your_"):
                raise RuntimeError("Thiếu OPENAI_API_KEY hoặc OPENROUTER_API_KEY hợp lệ trong .env")
            base_url = os.environ.get("OPENAI_BASE_URL", "").strip() or (
                "https://openrouter.ai/api/v1" if self.provider == "openrouter" else None
            )
            self.model = os.environ.get("OPENAI_MODEL", "nvidia/nemotron-3-ultra-550b-a55b:free")
            self.name = f"{self.provider}:{self.model}"
            self._client = OpenAI(api_key=api_key, base_url=base_url)
        else:
            from google import genai

            api_key = os.environ.get("GEMINI_API_KEY", "").strip()
            if not api_key or api_key.startswith("your_"):
                raise RuntimeError("Thiếu GEMINI_API_KEY hợp lệ trong .env")
            self.model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")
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


class OfflineStudyLLM:
    """Bộ mô phỏng ngoại tuyến giúp chạy demo & benchmark tái lập 100% không cần API key."""

    name = "offline-study-simulator"

    def generate(self, prompt: str) -> str:
        turn = prompt.split("Human:")[-1]
        user_query = turn.splitlines()[0].strip() if turn.splitlines() else turn.strip()
        low = user_query.lower()

        # 1. Ví dụ đúng theo Bảng 5.1 báo cáo: 15% của 2.480.000 rồi lưu ghi chú
        if "15%" in low and "2.480.000" in low:
            if "Observation: 372000" not in turn:
                return (
                    "Thought: Cần tính chính xác 15% của 2.480.000 bằng công cụ calculator.\n"
                    "Action: calculator\n"
                    'Action Input: {"expression": "2480000 * 0.15"}'
                )
            if "Đã lưu ghi chú" not in turn:
                return (
                    "Thought: Kết quả là 372000. Bước tiếp theo cần lưu vào tệp ghi chú (qua xác nhận HITL).\n"
                    "Action: save_note\n"
                    'Action Input: {"title": "Bài tập phần trăm", "content": "15% của 2.480.000 = 372.000"}'
                )
            return (
                "Thought: Đã hoàn thành yêu cầu tính toán và xử lý ghi chú.\n"
                "Action: None\n"
                "Action Input: {}\n"
                "Final Answer: 15% của 2.480.000 là 372.000 và đã lưu vào ghi chú."
            )

        # 2. Bộ nhớ ngắn hạn nhiều lượt ("nhân đôi kết quả vừa tính")
        if ("nhân đôi" in low or "gấp đôi" in low) and ("trên" in low or "trước" in low or "vừa" in low):
            if "Observation: 744000" not in turn:
                prev_nums = re.findall(r"372000|372\.000", prompt)
                val = "372000" if prev_nums else "0"
                return (
                    f"Thought: Dựa vào bộ nhớ hội thoại, kết quả trước đó là {val}. Nhân đôi bằng calculator.\n"
                    "Action: calculator\n"
                    f'Action Input: {{"expression": "{val} * 2"}}'
                )
            return (
                "Thought: Đã tính xong dựa trên ngữ cảnh trước.\n"
                "Action: None\n"
                "Action Input: {}\n"
                "Final Answer: Nhân đôi kết quả trước (372.000) được 744.000."
            )

        # 3. Tra công thức RAG + tính lãi kép
        if "lãi kép" in low and ("100" in low or "10 triệu" in low):
            if "[FORM-01" not in turn:
                return (
                    "Thought: Tra cứu công thức lãi kép trong kho tri thức trước khi tính.\n"
                    "Action: search_formula\n"
                    'Action Input: {"topic": "lãi kép"}'
                )
            expr = "100 * (1 + 0.07) ** 12" if "100" in low else "10000000 * (1 + 0.06) ** 3"
            if "Observation: 225." not in turn and "Observation: 11910160" not in turn:
                return (
                    "Thought: Áp dụng công thức A = P*(1+r)^n bằng công cụ calculator.\n"
                    "Action: calculator\n"
                    f'Action Input: {{"expression": "{expr}"}}'
                )
            obs_m = re.findall(r"Observation:\s*([0-9.]+)", turn)
            ans = obs_m[-1] if obs_m else "225.22"
            return (
                "Thought: Đã kiểm chứng cả công thức lẫn phép tính.\n"
                "Action: None\n"
                "Action Input: {}\n"
                f"Final Answer: Theo công thức lãi kép [FORM-01], kết quả sau kỳ hạn là {ans}."
            )

        # 4. Giải phương trình bằng SymPy
        if "phương trình" in low or ("=" in low and "x" in low):
            if "Observation: Nghiệm" not in turn:
                eq_m = re.search(r"([0-9xX+\-*/^().\s]+=[0-9xX+\-*/^().\s]+)", user_query)
                eq_str = eq_m.group(1).strip() if eq_m else "x^2 - 5*x + 6 = 0"
                return (
                    f"Thought: Dùng SymPy (solve_equation) để giải chính xác phương trình {eq_str}.\n"
                    "Action: solve_equation\n"
                    f'Action Input: {{"equation": "{eq_str}"}}'
                )
            obs_m = re.search(r"Observation:\s*(Nghiệm.*)", turn)
            sol = obs_m.group(1) if obs_m else "Nghiệm đã tìm được"
            return (
                "Thought: Đã xác minh nghiệm bằng SymPy.\n"
                "Action: None\n"
                "Action Input: {}\n"
                f"Final Answer: Lời giải phương trình: {sol}."
            )

        # 5. Minh hoạ SELF-CORRECTION (Reflection): viết code sai thiếu n < 2 -> FAIL -> tự sửa -> PASS
        if "is_prime" in low or "số nguyên tố" in low:
            tests = (
                "assert is_prime(1) is False\\n"
                "assert is_prime(2) is True\\n"
                "assert is_prime(17) is True\\n"
                "assert is_prime(9) is False"
            )
            if "Observation: FAIL" not in turn and "Observation: PASS" not in turn:
                buggy_code = "def is_prime(n):\\n    for i in range(2, int(n**0.5) + 1):\\n        if n % i == 0:\\n            return False\\n    return True"
                return (
                    "Thought: Viết hàm is_prime(n) và chạy sandbox run_python_check để tự kiểm thử.\n"
                    "Action: run_python_check\n"
                    f'Action Input: {{"code": "{buggy_code}", "test_asserts": "{tests}"}}'
                )
            if "Observation: PASS" not in turn:
                fixed_code = "def is_prime(n):\\n    if n < 2:\\n        return False\\n    for i in range(2, int(n**0.5) + 1):\\n        if n % i == 0:\\n            return False\\n    return True"
                return (
                    "Thought: Sandbox báo FAIL do thiếu kiểm tra trường hợp biên n < 2 (is_prime(1) trả về True). Sửa lại hàm và chạy test lại.\n"
                    "Action: run_python_check\n"
                    f'Action Input: {{"code": "{fixed_code}", "test_asserts": "{tests}"}}'
                )
            return (
                "Thought: Hàm is_prime đã vượt qua toàn bộ test case sau bước tự sửa lỗi.\n"
                "Action: None\n"
                "Action Input: {}\n"
                "Final Answer: Đã viết và kiểm chứng thành công hàm is_prime(n) (đã xử lý trường hợp biên n < 2 và vượt qua 4/4 test case trong sandbox)."
            )

        # 6. Bài tập lập trình Python tổng quát (factorial)
        if "factorial" in low or "giai thừa" in low:
            if "Observation: PASS" not in turn:
                code = "def factorial(n):\\n    res = 1\\n    for i in range(2, n + 1):\\n        res *= i\\n    return res"
                tests = "assert factorial(0) == 1\\nassert factorial(5) == 120"
                return (
                    "Thought: Viết hàm factorial(n) và kiểm thử trong sandbox.\n"
                    "Action: run_python_check\n"
                    f'Action Input: {{"code": "{code}", "test_asserts": "{tests}"}}'
                )
            return (
                "Thought: Đã vượt qua test case factorial(0)=1 và factorial(5)=120.\n"
                "Action: None\n"
                "Action Input: {}\n"
                "Final Answer: Hàm factorial(n) đã được kiểm thử PASS (factorial(5)=120)."
            )

        # 7. Phép tính số học tổng quát
        math_m = re.search(r"([0-9(][0-9+\-*/().^\s]{2,}[0-9)])", user_query)
        if math_m and any(op in math_m.group(1) for op in "+-*/^"):
            expr = math_m.group(1).strip()
            if "Observation:" not in turn:
                return (
                    f"Thought: Tính chính xác biểu thức {expr} bằng calculator.\n"
                    "Action: calculator\n"
                    f'Action Input: {{"expression": "{expr}"}}'
                )
            obs_m = re.findall(r"Observation:\s*(.+)", turn)
            val = obs_m[-1].strip() if obs_m else ""
            return (
                "Thought: Đã có kết quả chính xác từ calculator.\n"
                "Action: None\n"
                "Action Input: {}\n"
                f"Final Answer: Kết quả của {expr} là {val}."
            )

        # 8. Tra cứu công thức đơn lẻ
        if "công thức" in low or "định luật ohm" in low:
            if "Observation: [FORM-" not in turn:
                return (
                    "Thought: Tra cứu kho tri thức RAG để lấy công thức chính xác.\n"
                    "Action: search_formula\n"
                    f'Action Input: {{"topic": "{user_query}"}}'
                )
            obs_m = re.findall(r"Observation:\s*(.+)", turn)
            info = obs_m[-1].strip() if obs_m else ""
            return (
                "Thought: Đã tra cứu xong.\n"
                "Action: None\n"
                "Action Input: {}\n"
                f"Final Answer: {info}"
            )

        return (
            "Thought: Không cần gọi công cụ.\n"
            "Action: None\n"
            "Action Input: {}\n"
            "Final Answer: Tôi có thể giúp bạn tính toán, giải phương trình, kiểm thử code Python, tra công thức và lưu ghi chú."
        )
