"""Bước 04 — TOOLS · MCP: Công cụ hạ tầng thật (psutil, Cloud NAS jail, VPS ORM, HITL)."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, Optional

import psutil

from agent_layers.step03_rag_memory import search_runbook
from agent_layers.step06_guardrails import resolve_user_nas_path
from agent_layers.step07_cache_router import get_cached_host_metrics

BASE_DIR = Path(__file__).resolve().parent.parent.parent
NAS_ROOT = BASE_DIR / "nas_storage"


def get_host_metrics() -> str:
    """Đọc CPU, RAM, Disk thực tế của máy chủ (có cache 5 giây)."""
    def _read():
        cpu = psutil.cpu_percent(interval=0.1)
        mem = psutil.virtual_memory()
        disk = psutil.disk_usage(str(BASE_DIR))
        return {
            "cpu_percent": cpu,
            "ram_used_gb": round(mem.used / (1024**3), 2),
            "ram_total_gb": round(mem.total / (1024**3), 2),
            "ram_percent": mem.percent,
            "disk_free_gb": round(disk.free / (1024**3), 2),
            "disk_percent": disk.percent,
        }

    data = get_cached_host_metrics(_read)
    return (
        f"CPU={data['cpu_percent']}%, "
        f"RAM={data['ram_used_gb']}/{data['ram_total_gb']} GB ({data['ram_percent']}%), "
        f"Disk còn {data['disk_free_gb']} GB (đã dùng {data['disk_percent']}%)"
    )


def list_nas_files(username: str) -> str:
    """Liệt kê tệp trong thư mục NAS riêng của user (chống path traversal)."""
    user_dir = resolve_user_nas_path(NAS_ROOT, username)
    user_dir.mkdir(parents=True, exist_ok=True)
    files = [p for p in user_dir.iterdir() if p.is_file()]
    total_kb = round(sum(p.stat().st_size for p in files) / 1024, 2)
    names = [p.name for p in files[:10]]
    return f"Thư mục '{username}' có {len(files)} tệp (tổng {total_kb} KB): {names}"


def list_vps_nodes() -> str:
    """Đọc danh sách VPS từ Django ORM."""
    from homelab.models import VPSNode

    nodes = list(VPSNode.objects.all().values("name", "host", "port", "status"))
    if not nodes:
        return "Chưa có VPS node nào được cấu hình."
    return json.dumps(nodes, ensure_ascii=False)


def restart_service(service_name: str) -> str:
    """Mô phỏng an toàn thao tác khởi động lại dịch vụ (chỉ chạy khi Admin duyệt HITL)."""
    allowed = {"nginx", "gunicorn", "docker", "nas-sync"}
    svc = service_name.strip().lower()
    if svc not in allowed:
        return f"Bị từ chối: Dịch vụ '{service_name}' không nằm trong danh sách cho phép ({sorted(allowed)})."
    return f"ĐÃ THỰC THI AN TOÀN: Khởi động lại dịch vụ '{svc}' thành công (status=active)."


@dataclass
class Tool:
    name: str
    description: str
    parameters: Dict[str, Any]
    func: Callable[..., str]
    allowed_roles: tuple[str, ...] = ("user", "nas", "vps", "operator", "admin")
    requires_approval: bool = False

    def to_schema_doc(self) -> str:
        hitl = " [CẦN DUYỆT HITL]" if self.requires_approval else ""
        return f"- {self.name}{hitl}: {self.description} | Schema: {json.dumps(self.parameters, ensure_ascii=False)}"


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: Dict[str, Tool] = {}

    def register(self, tool: Tool) -> None:
        self._tools[tool.name] = tool

    def get(self, name: str) -> Optional[Tool]:
        return self._tools.get(name)

    def describe_all(self) -> str:
        return "\n".join(t.to_schema_doc() for t in self._tools.values())

    def describe_for_role(self, role: str) -> str:
        allowed = [t.to_schema_doc() for t in self._tools.values() if role in t.allowed_roles]
        return "\n".join(allowed) if allowed else "(Không có công cụ nào cho vai trò này)"

    def execute(self, name: str, **kwargs: Any) -> str:
        tool = self._tools.get(name)
        if not tool:
            return f"Lỗi: Không tìm thấy công cụ '{name}'."
        try:
            return tool.func(**kwargs)
        except TypeError as exc:
            return f"Lỗi tham số khi gọi '{name}': {exc}"


def build_homelab_registry(username: str) -> ToolRegistry:
    reg = ToolRegistry()
    reg.register(
        Tool(
            name="list_nas_files",
            description="Liệt kê các tệp và dung lượng trong vùng Cloud NAS riêng của người dùng.",
            parameters={"type": "object", "properties": {}},
            func=lambda: list_nas_files(username=username),
            allowed_roles=("user", "nas", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="search_runbook",
            description="Tra cứu tài liệu Runbook hướng dẫn xử lý sự cố Homelab (RAG).",
            parameters={"type": "object", "properties": {"topic": {"type": "string"}}, "required": ["topic"]},
            func=search_runbook,
            allowed_roles=("user", "nas", "vps", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="get_host_metrics",
            description="Đọc thông số CPU, RAM, Disk thực tế của máy chủ Homelab.",
            parameters={"type": "object", "properties": {}},
            func=get_host_metrics,
            allowed_roles=("vps", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="list_vps_nodes",
            description="Xem danh sách các VPS node đã khai báo và trạng thái kết nối.",
            parameters={"type": "object", "properties": {}},
            func=list_vps_nodes,
            allowed_roles=("vps", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="restart_service",
            description="Khởi động lại dịch vụ hệ thống (nginx, gunicorn, docker, nas-sync).",
            parameters={"type": "object", "properties": {"service_name": {"type": "string"}}, "required": ["service_name"]},
            func=restart_service,
            allowed_roles=("admin",),
            requires_approval=True,
        )
    )
    return reg
