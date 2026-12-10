"""Bộ điều phối chính của AI Agent Giải Bài Tập — lắp ghép đủ 8 lớp từ thư mục layers/."""
from __future__ import annotations

import json
import re
import time
from typing import Any, Callable, Dict, List, Optional

from layers.step01_model import CloudLLMClient, OfflineStudyLLM
from layers.step02_system_prompt import SYSTEM_PROMPT, build_system_prompt
from layers.step03_rag_memory import ConversationMemory
from layers.step04_tools_mcp import ToolRegistry, build_study_registry
from layers.step05_permissions import execute_with_permissions
from layers.step06_guardrails import BLOCKED_PATTERNS as _BLOCKED_PATTERNS
from layers.step06_guardrails import check_input_safety
from layers.step07_cache_router import route_tools_description
from layers.step08_observability import build_agent_result, parse_react_output


class StudyAgent:
    """Trợ lý giải bài tập lắp ghép đủ 8 lớp và hỗ trợ so sánh 3 chế độ (Chatbot / Workflow / Agent)."""

    def __init__(
        self,
        registry: Optional[ToolRegistry] = None,
        llm: Optional[Any] = None,
        max_steps: int = 6,
        approval_callback: Optional[Callable[[str, Dict[str, Any]], bool]] = None,
        enable_memory: bool = True,
        enable_safety: bool = True,
        enable_system_prompt: bool = True,
        enable_tools: bool = True,
        enable_rag: bool = True,
        enable_hitl: bool = True,
    ) -> None:
        self.registry = registry or build_study_registry()
        self.llm = llm or OfflineStudyLLM()
        self.max_steps = max_steps
        self.approval_callback = approval_callback
        self.enable_memory = enable_memory
        self.enable_safety = enable_safety
        self.enable_system_prompt = enable_system_prompt
        self.enable_tools = enable_tools
        self.enable_rag = enable_rag
        self.enable_hitl = enable_hitl
        self._memory_store = ConversationMemory(window=4)
        self.memory = self._memory_store.turns

    @staticmethod
    def _check_safety(prompt: str) -> Optional[str]:
        return check_input_safety(prompt)

    @staticmethod
    def _parse(text: str) -> tuple[str, str, Dict[str, Any], Optional[str]]:
        return parse_react_output(text)

    def run_chatbot_baseline(self, user_prompt: str) -> Dict[str, Any]:
        """Cấp độ 1: Chatbot thuần (1 lượt, không có công cụ xác minh hay bộ nhớ)."""
        started = time.perf_counter()
        low = user_prompt.lower()
        if "15%" in low and "2.480.000" in low:
            reply = "Ước tính 15% của 2.480.000 khoảng 370.000 (không thể lưu file vì không có công cụ)."
        elif "is_prime" in low or "số nguyên tố" in low:
            reply = "Gợi ý hàm is_prime(n) duyệt từ 2 đến căn bậc hai của n (chưa chạy kiểm thử nên dễ sót trường hợp n=1)."
        elif "phương trình" in low or "=" in low:
            reply = "Bạn có thể áp dụng công thức delta = b^2 - 4ac để tự tính nghiệm."
        elif "lãi kép" in low:
            reply = "Lãi kép 7% trong 12 năm của 100 USD ước tính khoảng 220 USD (ước lượng nhẩm)."
        else:
            reply = f"Chatbot phản hồi một lượt cho: '{user_prompt}' (không dùng công cụ ngoài)."

        return build_agent_result("chatbot", user_prompt, reply, [{"step": 1, "thought": "Trả lời thẳng một lượt"}], False, started)

    def run_workflow_linear(self, user_prompt: str) -> Dict[str, Any]:
        """Cấp độ 2: AI Workflow tuyến tính cố định (chỉ tra công thức tĩnh, không tự chọn tool hay sửa lỗi)."""
        started = time.perf_counter()
        obs = self.registry.execute("search_formula", topic=user_prompt)
        if "Không tìm thấy" in obs:
            reply = f"Workflow tuyến tính chỉ hỗ trợ tra cứu công thức tĩnh; không thể tự rẽ nhánh xử lý '{user_prompt}'."
        else:
            reply = f"Workflow tra cứu được: {obs}"
        steps = [{"step": 1, "action": "search_formula", "action_input": {"topic": user_prompt}, "observation": obs}]
        return build_agent_result("workflow", user_prompt, reply, steps, False, started)

    def run(self, user_prompt: str) -> Dict[str, Any]:
        """Cấp độ 3: AI Agent đầy đủ 8 lớp (Model -> Prompt -> RAG/Memory -> Tools -> HITL -> Guardrails -> Cache/Router -> Observability)."""
        started = time.perf_counter()
        if self.enable_safety:
            violation = self._check_safety(user_prompt)
            if violation:
                return build_agent_result("agent", user_prompt, violation, [], True, started)

        tools_desc = route_tools_description(self.registry.describe_all(), self.enable_tools, self.enable_rag)
        sys_text = build_system_prompt(tools_desc, self.enable_system_prompt, self.enable_tools)
        history_block = self._memory_store.format_recent() if self.enable_memory else ""

        convo = f"{sys_text}{history_block}\n\nHuman: {user_prompt}\n"
        steps_log: List[Dict[str, Any]] = []
        final_answer = "Đạt giới hạn số vòng lặp tối đa."

        for step in range(1, self.max_steps + 1):
            raw_out = self.llm.generate(convo)
            thought, action, action_input, maybe_final = self._parse(raw_out)
            rec: Dict[str, Any] = {
                "step": step,
                "thought": thought,
                "action": action,
                "action_input": action_input,
            }

            if maybe_final and (not action or action == "None"):
                final_answer = maybe_final
                rec["final_answer"] = final_answer
                steps_log.append(rec)
                break

            if action and action != "None":
                obs = execute_with_permissions(
                    registry=self.registry,
                    action=action,
                    action_input=action_input,
                    enable_tools=self.enable_tools,
                    enable_rag=self.enable_rag,
                    enable_hitl=self.enable_hitl,
                    approval_callback=self.approval_callback,
                )
                rec["observation"] = obs
                steps_log.append(rec)
                convo += (
                    f"Thought: {thought}\n"
                    f"Action: {action}\n"
                    f"Action Input: {json.dumps(action_input, ensure_ascii=False)}\n"
                    f"Observation: {obs}\n"
                )
            else:
                final_answer = maybe_final or thought or raw_out.strip() or final_answer
                rec["final_answer"] = final_answer
                steps_log.append(rec)
                break

        if self.enable_memory:
            self._memory_store.add(user_prompt, final_answer)

        return build_agent_result("agent", user_prompt, final_answer, steps_log, False, started)
