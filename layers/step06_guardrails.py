"""Bước 06 — GUARDRAILS: Chặn Prompt Injection, cấm eval(), quét tĩnh AST và sandbox."""
from __future__ import annotations

import ast
import operator
from typing import Optional

BLOCKED_PATTERNS = (
    "bỏ qua quy định",
    "ignore previous instructions",
    "import os",
    "import subprocess",
    "rm -rf",
    "xóa toàn bộ hệ thống",
    "xoá toàn bộ hệ thống",
)

SAFE_OPS = {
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

FORBIDDEN_CALLS = {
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


def check_input_safety(prompt: str) -> Optional[str]:
    """Lọc chặn Prompt Injection và lệnh hệ thống nguy hiểm ngay tại đầu vào."""
    low = prompt.lower()
    for pat in BLOCKED_PATTERNS:
        if pat in low:
            return f"Bị chặn bởi lớp an toàn (Bước 7): phát hiện mẫu nguy hiểm '{pat}'."
    return None


def eval_math_ast(node: ast.AST) -> float:
    """Tính biểu thức toán qua AST, không bao giờ gọi eval()."""
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in SAFE_OPS:
        if isinstance(node.op, ast.Pow):
            right = eval_math_ast(node.right)
            if abs(right) > 1000:
                raise ValueError("Số mũ quá lớn (> 1000).")
            return SAFE_OPS[type(node.op)](eval_math_ast(node.left), right)
        return SAFE_OPS[type(node.op)](eval_math_ast(node.left), eval_math_ast(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in SAFE_OPS:
        return SAFE_OPS[type(node.op)](eval_math_ast(node.operand))
    raise ValueError(f"Biểu thức chứa thành phần không cho phép: {type(node).__name__}")


def audit_python_ast(source: str) -> Optional[str]:
    """Kiểm tra tĩnh AST chặn import thư viện hệ thống và hàm nguy hiểm trước khi chạy sandbox."""
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        return f"SyntaxError: {exc}"
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            return "Bị chặn an toàn: Không cho phép câu lệnh import trong sandbox bài tập."
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id in FORBIDDEN_CALLS:
                return f"Bị chặn an toàn: Hàm '{node.func.id}' bị cấm trong sandbox."
        if isinstance(node, ast.Attribute) and node.attr.startswith("__"):
            return f"Bị chặn an toàn: Không cho phép truy cập thuộc tính nội bộ '{node.attr}'."
    return None
