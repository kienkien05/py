"""Bước 04 — TOOLS · MCP: Định nghĩa công cụ JSON Schema, bộ thực thi và ToolRegistry."""
from __future__ import annotations

import ast
import datetime
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from sympy import Eq, Symbol, solve
from sympy.parsing.sympy_parser import (
    implicit_multiplication_application,
    parse_expr,
    standard_transformations,
)

from layers.step03_rag_memory import search_formula
from layers.step06_guardrails import audit_python_ast, eval_math_ast

BASE_DIR = Path(__file__).resolve().parent.parent
NOTES_FILE = BASE_DIR / "ghi_chu_bai_tap.txt"


def calculator(expression: str) -> str:
    """Tính giá trị biểu thức số học an toàn bằng cây cú pháp AST (không dùng eval thô)."""
    try:
        cleaned = expression.strip().replace("^", "**").replace(",", "")
        tree = ast.parse(cleaned, mode="eval")
        result = eval_math_ast(tree.body)
        if isinstance(result, float) and result.is_integer():
            return str(int(result))
        return f"{round(result, 6):g}" if isinstance(result, float) else str(result)
    except Exception as exc:
        return f"Lỗi tính toán: {exc}"


def solve_equation(equation: str) -> str:
    """Giải phương trình đại số một ẩn x bằng thư viện SymPy."""
    try:
        cleaned = equation.strip().replace("^", "**").replace(" ", "")
        if not re.fullmatch(r"[0-9xX+\-*/().=]+", cleaned):
            return "Lỗi: Phương trình chỉ hỗ trợ biến x và các phép toán cơ bản."
        cleaned = cleaned.replace("X", "x")
        x = Symbol("x")
        transforms = standard_transformations + (implicit_multiplication_application,)
        if "=" in cleaned:
            lhs_s, rhs_s = cleaned.split("=", 1)
            expr = Eq(parse_expr(lhs_s, transformations=transforms), parse_expr(rhs_s, transformations=transforms))
        else:
            expr = parse_expr(cleaned, transformations=transforms)
        roots = solve(expr, x)
        if not roots:
            return "Phương trình vô nghiệm (hoặc nghiệm phức không xác định)."
        return f"Nghiệm x = {[str(r) for r in roots]}"
    except Exception as exc:
        return f"Lỗi giải phương trình: {exc}"


def run_python_check(code: str, test_asserts: str) -> str:
    """Chạy kiểm thử mã Python giải bài tập trong tiến trình con có giới hạn thời gian 3 giây."""
    combined = f"{code.strip()}\n\n{test_asserts.strip()}\nprint('ALL_TESTS_PASSED')\n"
    violation = audit_python_ast(combined)
    if violation:
        return violation
    try:
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", "-I", "-c", combined],
            capture_output=True,
            text=True,
            timeout=3,
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode == 0 and "ALL_TESTS_PASSED" in proc.stdout:
            return "PASS: Tất cả test case đều đạt."
        err = (proc.stderr or proc.stdout).strip().splitlines()
        short_err = err[-1] if err else f"Exit code {proc.returncode}"
        return f"FAIL: {short_err}"
    except subprocess.TimeoutExpired:
        return "FAIL: Chương trình vượt quá thời gian chạy tối đa (3 giây - nghi lặp vô hạn)."


def get_current_time() -> str:
    """Trả về ngày giờ hiện tại của hệ thống."""
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def save_note(title: str, content: str, target_path: Optional[Path] = None) -> str:
    """Lưu ghi chú bài tập vào tệp cục bộ (yêu cầu xác nhận HITL trước khi gọi)."""
    path = target_path or NOTES_FILE
    stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    entry = f"[{stamp}] {title.strip()}\n{content.strip()}\n" + "-" * 40 + "\n"
    if path.exists():
        existing = path.read_text(encoding="utf-8")
    else:
        existing = ""
    path.write_text(existing + entry, encoding="utf-8")
    return f"Đã lưu ghi chú '{title}' vào {path.name}."


@dataclass
class Tool:
    name: str
    description: str
    parameters: Dict[str, Any]
    func: Callable[..., str]
    requires_approval: bool = False

    def to_schema_doc(self) -> str:
        flag = " [CẦN XÁC NHẬN HITL]" if self.requires_approval else ""
        return f"- {self.name}{flag}: {self.description} | Schema: {json.dumps(self.parameters, ensure_ascii=False)}"


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: Dict[str, Tool] = {}

    def register(self, tool: Tool) -> None:
        self._tools[tool.name] = tool

    def get(self, name: str) -> Optional[Tool]:
        return self._tools.get(name)

    def describe_all(self) -> str:
        return "\n".join(t.to_schema_doc() for t in self._tools.values())

    def execute(self, name: str, **kwargs: Any) -> str:
        tool = self._tools.get(name)
        if not tool:
            return f"Lỗi: Không tìm thấy công cụ '{name}'."
        try:
            return tool.func(**kwargs)
        except TypeError as exc:
            return f"Lỗi tham số khi gọi '{name}': {exc}"


def build_study_registry(notes_path: Optional[Path] = None) -> ToolRegistry:
    """Khởi tạo đủ 6 công cụ cho bài toán Giải Bài Tập."""
    reg = ToolRegistry()
    reg.register(
        Tool(
            name="calculator",
            description="Tính chính xác biểu thức số học (+, -, *, /, **, phần trăm).",
            parameters={"type": "object", "properties": {"expression": {"type": "string"}}, "required": ["expression"]},
            func=calculator,
        )
    )
    reg.register(
        Tool(
            name="solve_equation",
            description="Giải phương trình đại số một ẩn x bằng SymPy (ví dụ: 'x^2 - 5*x + 6 = 0').",
            parameters={"type": "object", "properties": {"equation": {"type": "string"}}, "required": ["equation"]},
            func=solve_equation,
        )
    )
    reg.register(
        Tool(
            name="run_python_check",
            description="Chạy kiểm thử mã Python giải bài tập trong sandbox an toàn, trả về PASS hoặc FAIL.",
            parameters={
                "type": "object",
                "properties": {"code": {"type": "string"}, "test_asserts": {"type": "string"}},
                "required": ["code", "test_asserts"],
            },
            func=run_python_check,
        )
    )
    reg.register(
        Tool(
            name="search_formula",
            description="Tra cứu công thức Toán, Lý, Tin học từ kho tri thức tĩnh (RAG).",
            parameters={"type": "object", "properties": {"topic": {"type": "string"}}, "required": ["topic"]},
            func=search_formula,
        )
    )
    reg.register(
        Tool(
            name="get_current_time",
            description="Xem ngày giờ hiện tại để ghi nhãn bài tập.",
            parameters={"type": "object", "properties": {}},
            func=get_current_time,
        )
    )
    reg.register(
        Tool(
            name="save_note",
            description="Lưu tóm tắt bài giải hoặc công thức vào tệp ghi chú cục bộ.",
            parameters={
                "type": "object",
                "properties": {"title": {"type": "string"}, "content": {"type": "string"}},
                "required": ["title", "content"],
            },
            func=lambda title, content: save_note(title, content, target_path=notes_path),
            requires_approval=True,
        )
    )
    return reg
