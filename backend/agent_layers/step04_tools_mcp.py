"""Bước 04 — TOOLS · MCP: Công cụ hạ tầng toàn hệ thống (Users, NAS, VPS/SSH, Docker, Network, Security, HITL)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, Optional

import psutil

from agent_layers.step03_rag_memory import search_runbook
from agent_layers.step06_guardrails import resolve_user_nas_path, validate_ssh_command
from agent_layers.step07_cache_router import get_cached_host_metrics

BASE_DIR = Path(__file__).resolve().parent.parent.parent
NAS_ROOT = Path(os.environ.get("HOMELAB_NAS_ROOT", str(BASE_DIR / "nas_storage")))
VALID_ROLES = {"user", "nas", "vps", "operator", "admin"}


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
    """Liệt kê tệp và hạn mức trong thư mục NAS riêng của user (chống path traversal)."""
    from django.contrib.auth.models import User
    from homelab.models import UserProfile

    user_dir = resolve_user_nas_path(NAS_ROOT, username)
    user_dir.mkdir(parents=True, exist_ok=True)
    files = [p for p in user_dir.iterdir() if p.is_file()]
    total_kb = round(sum(p.stat().st_size for p in files) / 1024, 2)
    quota_mb = 100
    u = User.objects.filter(username=username).first()
    if u:
        prof = UserProfile.objects.filter(user=u).first()
        if prof:
            quota_mb = prof.quota_mb
    names = [p.name for p in files[:10]]
    return f"Thư mục '{username}' có {len(files)} tệp (đã dùng {total_kb} KB / hạn mức {quota_mb} MB): {names}"


def write_nas_note(username: str, filename: str, content: str) -> str:
    """Tạo hoặc ghi tệp văn bản vào vùng NAS riêng (có kiểm tra quota và path jail)."""
    from django.contrib.auth.models import User
    from homelab.models import UserProfile

    safe_name = Path(filename).name
    if not safe_name:
        return "Lỗi: Tên tệp không hợp lệ."
    fpath = resolve_user_nas_path(NAS_ROOT, username, safe_name)
    fpath.parent.mkdir(parents=True, exist_ok=True)
    data = content.encode("utf-8")
    used = sum(p.stat().st_size for p in fpath.parent.iterdir() if p.is_file() and p.name != safe_name)
    quota_mb = 100
    u = User.objects.filter(username=username).first()
    if u:
        prof = UserProfile.objects.filter(user=u).first()
        if prof:
            quota_mb = prof.quota_mb
    if used + len(data) > quota_mb * 1024 * 1024:
        return f"Từ chối: Vượt hạn mức NAS {quota_mb} MB."
    fpath.write_bytes(data)
    return f"Đã lưu tệp '{safe_name}' ({len(data)} bytes) vào vùng NAS của '{username}'."


def delete_nas_file(username: str, filename: str) -> str:
    """Xoá tệp trong vùng NAS riêng của user (cần HITL)."""
    fpath = resolve_user_nas_path(NAS_ROOT, username, Path(filename).name)
    if not fpath.is_file():
        return f"Không tìm thấy tệp '{filename}' trong vùng NAS của '{username}'."
    fpath.unlink()
    return f"Đã xoá tệp '{fpath.name}' khỏi vùng NAS của '{username}'."


def list_vps_nodes() -> str:
    """Đọc danh sách VPS từ Django ORM."""
    from homelab.models import VPSNode

    nodes = list(VPSNode.objects.all().values("id", "name", "host", "port", "ssh_user", "status"))
    if not nodes:
        return "Chưa có VPS node nào được cấu hình."
    return json.dumps(nodes, ensure_ascii=False)


def create_vps_node(name: str, host: str, port: int = 22, ssh_user: str = "root") -> str:
    """Cấp mới một VPS node trong Django ORM (cần HITL)."""
    from homelab.models import VPSNode

    if not name.strip() or not host.strip():
        return "Lỗi: Thiếu tên hoặc địa chỉ host của VPS."
    port_i = int(port)
    if not (1 <= port_i <= 65535):
        return "Lỗi: Port phải nằm trong khoảng 1-65535."
    node = VPSNode.objects.create(
        name=name.strip(),
        host=host.strip(),
        port=port_i,
        ssh_user=ssh_user.strip() or "root",
        status="online",
    )
    return f"Đã cấp VPS node #{node.id} '{node.name}' ({node.ssh_user}@{node.host}:{node.port})."


def run_vps_ssh(node_id: int, command: str, password: str = "") -> str:
    """Chạy lệnh giám sát an toàn trên VPS qua Paramiko (allowlist + RejectPolicy)."""
    import paramiko
    from homelab.models import VPSNode

    err = validate_ssh_command(command)
    if err:
        return err
    node = VPSNode.objects.filter(pk=node_id).first()
    if not node:
        return f"Không tìm thấy VPS node #{node_id}."
    client = paramiko.SSHClient()
    client.load_system_host_keys()
    client.set_missing_host_key_policy(paramiko.RejectPolicy())
    try:
        client.connect(
            hostname=node.host,
            port=node.port,
            username=node.ssh_user,
            password=password or None,
            timeout=5,
            allow_agent=False,
            look_for_keys=True,
        )
        _, stdout, stderr = client.exec_command(command, timeout=8)
        out = stdout.read().decode("utf-8", errors="replace").strip()
        err_out = stderr.read().decode("utf-8", errors="replace").strip()
        return json.dumps({"node": node.name, "command": command, "stdout": out, "stderr": err_out}, ensure_ascii=False)
    except Exception as exc:
        return f"Lỗi kết nối SSH tới {node.name} ({node.host}:{node.port}): {exc}"
    finally:
        client.close()


def list_users() -> str:
    """Liệt kê tài khoản, vai trò và hạn mức phân vùng NAS (chỉ Admin)."""
    from django.contrib.auth.models import User
    from homelab.models import UserProfile

    items = []
    for u in User.objects.order_by("id"):
        prof = UserProfile.objects.filter(user=u).first()
        items.append({
            "id": u.id,
            "username": u.username,
            "role": prof.role if prof else "user",
            "quota_mb": prof.quota_mb if prof else 100,
            "is_active": u.is_active,
        })
    return json.dumps(items, ensure_ascii=False)


def create_user_account(username: str, password: str, role: str = "nas", quota_mb: int = 100) -> str:
    """Tạo tài khoản người dùng mới và cấp phân vùng NAS riêng (cần HITL)."""
    from django.contrib.auth.models import User
    from homelab.models import UserProfile

    uname = username.strip()
    r = role.strip().lower()
    if len(uname) < 3 or len(password) < 6:
        return "Lỗi: Username tối thiểu 3 ký tự và mật khẩu tối thiểu 6 ký tự."
    if r not in VALID_ROLES:
        return f"Lỗi: Vai trò phải thuộc {sorted(VALID_ROLES)}."
    if User.objects.filter(username=uname).exists():
        return f"Lỗi: Tài khoản '{uname}' đã tồn tại."
    q_mb = max(1, min(102400, int(quota_mb)))
    user = User.objects.create_user(username=uname, password=password)
    UserProfile.objects.create(user=user, role=r, quota_mb=q_mb)
    resolve_user_nas_path(NAS_ROOT, uname).mkdir(parents=True, exist_ok=True)
    return f"ĐÃ TẠO TÀI KHOẢN: '{uname}' (role={r}, phân vùng NAS={q_mb} MB) thành công."


def update_user_quota_role(username: str, role: str = "", quota_mb: int | None = None) -> str:
    """Cấp lại vai trò hoặc dung lượng phân vùng NAS cho tài khoản (cần HITL)."""
    from django.contrib.auth.models import User
    from homelab.models import UserProfile

    u = User.objects.filter(username=username.strip()).first()
    if not u:
        return f"Lỗi: Không tìm thấy tài khoản '{username}'."
    prof, _ = UserProfile.objects.get_or_create(user=u, defaults={"role": "user", "quota_mb": 100})
    if role:
        r = role.strip().lower()
        if r not in VALID_ROLES:
            return f"Lỗi: Vai trò phải thuộc {sorted(VALID_ROLES)}."
        prof.role = r
    if quota_mb is not None:
        prof.quota_mb = max(1, min(102400, int(quota_mb)))
    prof.save()
    return f"ĐÃ CẬP NHẬT '{u.username}': role={prof.role}, quota_mb={prof.quota_mb} MB."


def list_containers_tool() -> str:
    """Liệt kê các Docker container trên máy chủ."""
    from homelab.docker_client import list_containers

    try:
        items = list_containers()
        return json.dumps(items, ensure_ascii=False)
    except Exception as exc:
        return f"Docker daemon chưa khả dụng trên máy này: {exc}"


def control_container(cid: str, action: str) -> str:
    """Start/Stop/Restart Docker container (cần HITL)."""
    from homelab.docker_client import container_action

    try:
        res = container_action(cid.strip(), action.strip().lower())
        return json.dumps(res, ensure_ascii=False)
    except Exception as exc:
        return f"Lỗi điều khiển container '{cid}': {exc}"


def get_network_status() -> str:
    """Đọc thống kê lưu lượng mạng từ psutil."""
    net = psutil.net_io_counters()
    return (
        f"Mạng máy chủ: Đã gửi {round(net.bytes_sent / (1024**2), 2)} MB, "
        f"Đã nhận {round(net.bytes_recv / (1024**2), 2)} MB, "
        f"Lỗi gói tin={net.errin + net.errout}."
    )


def get_security_audit() -> str:
    """Tổng hợp nhanh tình hình bảo mật, HITL đang chờ và ca bị Guardrails chặn (chỉ Admin)."""
    from homelab.models import AgentTraceLog, PendingApproval

    return json.dumps(
        {
            "pending_approvals": PendingApproval.objects.filter(status="pending").count(),
            "blocked_prompts": AgentTraceLog.objects.filter(blocked=True).count(),
            "total_traces": AgentTraceLog.objects.count(),
        },
        ensure_ascii=False,
    )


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
    # 1. NAS & Runbook
    reg.register(
        Tool(
            name="list_nas_files",
            description="Liệt kê các tệp và hạn mức dung lượng trong vùng Cloud NAS riêng.",
            parameters={"type": "object", "properties": {}},
            func=lambda: list_nas_files(username=username),
            allowed_roles=("user", "nas", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="write_nas_note",
            description="Tạo hoặc ghi tệp văn bản vào vùng Cloud NAS riêng (kiểm tra quota & path jail).",
            parameters={"type": "object", "properties": {"filename": {"type": "string"}, "content": {"type": "string"}}, "required": ["filename", "content"]},
            func=lambda filename, content: write_nas_note(username=username, filename=filename, content=content),
            allowed_roles=("nas", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="delete_nas_file",
            description="Xoá tệp trong vùng Cloud NAS riêng.",
            parameters={"type": "object", "properties": {"filename": {"type": "string"}}, "required": ["filename"]},
            func=lambda filename: delete_nas_file(username=username, filename=filename),
            allowed_roles=("nas", "operator", "admin"),
            requires_approval=True,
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
    # 2. Host, VPS, Docker & Network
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
            description="Xem danh sách các VPS node đã khai báo và trạng thái.",
            parameters={"type": "object", "properties": {}},
            func=list_vps_nodes,
            allowed_roles=("vps", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="create_vps_node",
            description="Cấp mới một VPS node (name, host, port, ssh_user).",
            parameters={"type": "object", "properties": {"name": {"type": "string"}, "host": {"type": "string"}, "port": {"type": "integer"}, "ssh_user": {"type": "string"}}, "required": ["name", "host"]},
            func=create_vps_node,
            allowed_roles=("operator", "admin"),
            requires_approval=True,
        )
    )
    reg.register(
        Tool(
            name="run_vps_ssh",
            description="Chạy lệnh giám sát an toàn (allowlist) trên VPS node qua Paramiko SSH.",
            parameters={"type": "object", "properties": {"node_id": {"type": "integer"}, "command": {"type": "string"}, "password": {"type": "string"}}, "required": ["node_id", "command"]},
            func=run_vps_ssh,
            allowed_roles=("vps", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="list_containers",
            description="Liệt kê các Docker container trên máy chủ Homelab.",
            parameters={"type": "object", "properties": {}},
            func=list_containers_tool,
            allowed_roles=("vps", "operator", "admin"),
        )
    )
    reg.register(
        Tool(
            name="control_container",
            description="Điều khiển Docker container (start, stop, restart).",
            parameters={"type": "object", "properties": {"cid": {"type": "string"}, "action": {"type": "string"}}, "required": ["cid", "action"]},
            func=control_container,
            allowed_roles=("operator", "admin"),
            requires_approval=True,
        )
    )
    reg.register(
        Tool(
            name="get_network_status",
            description="Xem lưu lượng mạng và lỗi gói tin của máy chủ Homelab.",
            parameters={"type": "object", "properties": {}},
            func=get_network_status,
            allowed_roles=("vps", "operator", "admin"),
        )
    )
    # 3. Admin Users, Quotas, Security & Services
    reg.register(
        Tool(
            name="list_users",
            description="Xem danh sách tài khoản, vai trò và dung lượng phân vùng NAS (chỉ Admin).",
            parameters={"type": "object", "properties": {}},
            func=list_users,
            allowed_roles=("admin",),
        )
    )
    reg.register(
        Tool(
            name="create_user_account",
            description="Tạo tài khoản mới và cấp phân vùng NAS riêng (username, password, role, quota_mb).",
            parameters={"type": "object", "properties": {"username": {"type": "string"}, "password": {"type": "string"}, "role": {"type": "string"}, "quota_mb": {"type": "integer"}}, "required": ["username", "password"]},
            func=create_user_account,
            allowed_roles=("admin",),
            requires_approval=True,
        )
    )
    reg.register(
        Tool(
            name="update_user_quota_role",
            description="Cấp lại vai trò hoặc dung lượng phân vùng NAS cho tài khoản.",
            parameters={"type": "object", "properties": {"username": {"type": "string"}, "role": {"type": "string"}, "quota_mb": {"type": "integer"}}, "required": ["username"]},
            func=update_user_quota_role,
            allowed_roles=("admin",),
            requires_approval=True,
        )
    )
    reg.register(
        Tool(
            name="get_security_audit",
            description="Xem thống kê an ninh, số ca Guardrails chặn và hàng đợi HITL.",
            parameters={"type": "object", "properties": {}},
            func=get_security_audit,
            allowed_roles=("admin",),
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
