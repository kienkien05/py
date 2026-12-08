"""Bộ công cụ an toàn cho AI Agent Giải Bài Tập (Toán, Lập trình Python, Công thức RAG, Ghi chú)."""
from __future__ import annotations

import ast
import datetime
import hashlib
import json
import operator
import re
import subprocess
import sys
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from sympy import Eq, Symbol, solve
from sympy.parsing.sympy_parser import (
    implicit_multiplication_application,
    parse_expr,
    standard_transformations,
)

BASE_DIR = Path(__file__).resolve().parent
NOTES_FILE = BASE_DIR / "ghi_chu_bai_tap.txt"

_SAFE_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}

_FORBIDDEN_CALLS = {
    "open",
    "eval",
    "exec",
    "compile",
    "__import__",
    "input",
    "getattr",
    "setattr",
    "delattr",
    "globals",
    "locals",
    "vars",
    "breakpoint",
}

_RAW_FORMULAS = json.dumps(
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


@lru_cache(maxsize=4)
def _load_formulas(raw: bytes) -> tuple[List[Dict[str, Any]], str]:
    return json.loads(raw.decode("utf-8")), hashlib.sha256(raw).hexdigest()[:12]


def search_formula(topic: str) -> str:
    """Tra cứu công thức Toán/Lý/Tin từ kho tri thức tĩnh (RAG)."""
    docs, rev = _load_formulas(_RAW_FORMULAS)
    q = topic.lower()
    for doc in docs:
        if any(kw in q for kw in doc["keywords"]):
            return f"[{doc['id']} | rev={rev}] {doc['title']}: {doc['content']}"
    return f"Không tìm thấy công thức khớp '{topic}' trong kho tri thức (rev={rev})."


def _eval_ast(node: ast.AST) -> float:
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_OPS:
        if isinstance(node.op, ast.Pow):
            right = _eval_ast(node.right)
            if abs(right) > 1000:
                raise ValueError("Số mũ quá lớn (> 1000).")
            return _SAFE_OPS[type(node.op)](_eval_ast(node.left), right)
        return _SAFE_OPS[type(node.op)](_eval_ast(node.left), _eval_ast(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_OPS:
        return _SAFE_OPS[type(node.op)](_eval_ast(node.operand))
    raise ValueError(f"Biểu thức chứa thành phần không cho phép: {type(node).__name__}")


def calculator(expression: str) -> str:
    """Tính giá trị biểu thức số học an toàn bằng cây cú pháp AST (không dùng eval thô)."""
    try:
        cleaned = expression.strip().replace("^", "**").replace(",", "")
        tree = ast.parse(cleaned, mode="eval")
        val = _eval_ast(tree.body)
        if isinstance(val, float) and val.is_integer():
            return str(int(val))
        return str(round(val, 6) if isinstance(val, float) else val)
    except Exception as exc:
        return f"Lỗi tính toán: {exc}"


def solve_equation(equation: str) -> str:
    """Giải phương trình đại số một ẩn x bằng SymPy (có kiểm tra ký tự an toàn)."""
    expr_str = equation.strip().replace("^", "**")
    if not re.match(r"^[0-9xX+\-*/().=\s]+$", expr_str):
        return "Lỗi an toàn: Phương trình chỉ được chứa số, biến x và toán tử + - * / ^ ( ) =."
    try:
        x = Symbol("x")
        transforms = standard_transformations + (implicit_multiplication_application,)
        expr_str = expr_str.replace("X", "x")
        if "=" in expr_str:
            lhs_s, rhs_s = expr_str.split("=", 1)
            lhs = parse_expr(lhs_s, local_dict={"x": x}, transformations=transforms)
            rhs = parse_expr(rhs_s, local_dict={"x": x}, transformations=transforms)
            roots = solve(Eq(lhs, rhs), x)
        else:
            lhs = parse_expr(expr_str, local_dict={"x": x}, transformations=transforms)
            roots = solve(lhs, x)
        return f"Nghiệm x = {[str(r) for r in roots]}"
    except Exception as exc:
        return f"Lỗi giải phương trình: {exc}"


def _audit_python_ast(source: str) -> Optional[str]:
    """Kiểm tra tĩnh AST chặn import thư viện hệ thống và hàm nguy hiểm trước khi chạy sandbox."""
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        return f"SyntaxError: {exc}"
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            return "Bị chặn an toàn: Không cho phép câu lệnh import trong sandbox bài tập."
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id in _FORBIDDEN_CALLS:
                return f"Bị chặn an toàn: Hàm '{node.func.id}' bị cấm trong sandbox."
        if isinstance(node, ast.Attribute) and node.attr.startswith("__"):
            return f"Bị chặn an toàn: Không cho phép truy cập thuộc tính nội bộ '{node.attr}'."
    return None


def run_python_check(code: str, test_asserts: str) -> str:
    """Chạy kiểm thử mã Python giải bài tập trong tiến trình con có giới hạn thời gian 3 giây."""
    combined = f"{code.strip()}\n\n{test_asserts.strip()}\nprint('ALL_TESTS_PASSED')\n"
    violation = _audit_python_ast(combined)
    if violation:
        return violation
    try:
        proc = subprocess.run(
            [sys.executable, "-I", "-c", combined],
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
    """Lấy ngày giờ hiện tại của hệ thống."""
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def save_note(title: str, content: str, target_path: Optional[Path] = None) -> str:
    """Lưu lời giải bài tập vào tệp ghi chú kèm mốc thời gian (thao tác ghi cần HITL)."""
    path = target_path or NOTES_FILE
    timestamp = get_current_time()
    entry = f"[{timestamp}] {title.strip()}\n{content.strip()}\n{'-' * 50}\n"
    with path.open("a", encoding="utf-8") as fh:
        fh.write(entry)
    return f"Đã lưu ghi chú '{title.strip()}' vào {path.name}."


# ---------------------------------------------------------------------------
# JSON SCHEMA & TOOL REGISTRY (Bước 3 trong Báo cáo)
# ---------------------------------------------------------------------------

@dataclass
class Tool:
    name: str
    description: str
    input_schema: Dict[str, Any]
    func: Callable[..., str]
    requires_approval: bool = False

    def to_schema_doc(self) -> str:
        flag = " [CẦN XÁC NHẬN HITL]" if self.requires_approval else ""
        return f"- {self.name}{flag}: {self.description}\n  Schema: {json.dumps(self.input_schema, ensure_ascii=False)}"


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
            return str(tool.func(**kwargs))
        except Exception as exc:
            return f"Lỗi thực thi '{name}': {exc}"


def build_study_registry(notes_path: Optional[Path] = None) -> ToolRegistry:
    reg = ToolRegistry()
    reg.register(
        Tool(
            name="calculator",
            description="Tính giá trị biểu thức số học chính xác bằng AST.",
            input_schema={"type": "object", "properties": {"expression": {"type": "string"}}, "required": ["expression"]},
            func=calculator,
        )
    )
    reg.register(
        Tool(
            name="solve_equation",
            description="Giải phương trình đại số một ẩn x bằng SymPy (vd: 'x^2 - 5*x + 6 = 0').",
            input_schema={"type": "object", "properties": {"equation": {"type": "string"}}, "required": ["equation"]},
            func=solve_equation,
        )
    )
    reg.register(
        Tool(
            name="run_python_check",
            description="Chạy kiểm thử hàm Python giải bài tập trong sandbox an toàn để xác minh kết quả.",
            input_schema={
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
            description="Tra cứu công thức Toán/Lý/Tin từ kho tri thức tĩnh (RAG).",
            input_schema={"type": "object", "properties": {"topic": {"type": "string"}}, "required": ["topic"]},
            func=search_formula,
        )
    )
    reg.register(
        Tool(
            name="get_current_time",
            description="Lấy ngày giờ hiện tại của hệ thống.",
            input_schema={"type": "object", "properties": {}},
            func=get_current_time,
        )
    )
    reg.register(
        Tool(
            name="save_note",
            description="Lưu lời giải bài tập vào tệp ghi_chu_bai_tap.txt (bắt buộc người dùng xác nhận).",
            input_schema={
                "type": "object",
                "properties": {"title": {"type": "string"}, "content": {"type": "string"}},
                "required": ["title", "content"],
            },
            func=lambda title, content: save_note(title, content, target_path=notes_path),
            requires_approval=True,
        )
    )
    return reg
