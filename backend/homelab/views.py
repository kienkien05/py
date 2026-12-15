"""Production DRF API views cho Homelab: Token Auth, RBAC, NAS Quota CRUD, VPS SSH, Agent 8 lớp."""
from __future__ import annotations

from pathlib import Path
from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.models import User
from django.http import FileResponse
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, parser_classes, permission_classes, throttle_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

from agent_layers.orchestrator import run_homelab_agent
from agent_layers.step04_tools_mcp import NAS_ROOT, get_host_metrics, restart_service
from agent_layers.step06_guardrails import resolve_user_nas_path, validate_ssh_command
from homelab.docker_client import container_action, exec_mc_rcon, list_containers
from homelab.models import AgentTraceLog, PendingApproval, UserProfile, VPSNode


VALID_ROLES = ("user", "nas", "vps", "operator", "admin")
VPS_ROLES = ("vps", "operator", "admin")
NAS_ROLES = ("user", "nas", "operator", "admin")


def _get_role_and_quota(user: User) -> tuple[str, int]:
    profile, _ = UserProfile.objects.get_or_create(
        user=user,
        defaults={"role": "admin" if user.is_superuser else "user", "quota_mb": 100},
    )
    return profile.role, profile.quota_mb


def _ensure_seed_vps() -> None:
    if not VPSNode.objects.exists():
        VPSNode.objects.bulk_create([
            VPSNode(name="tlu-nas-01", host="192.168.1.10", port=22, ssh_user="ubuntu", status="online"),
            VPSNode(name="tlu-vps-edge", host="103.18.42.15", port=22, ssh_user="root", status="online"),
        ])


class AuthRateThrottle(ScopedRateThrottle):
    scope = "auth"


def _validate_password_strength(password: str) -> str | None:
    if len(password) < 8:
        return "Mật khẩu phải có ít nhất 8 ký tự."
    if not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password):
        return "Mật khẩu phải gồm cả chữ cái và chữ số."
    return None


def _parse_int(value, default: int, min_val: int, max_val: int, field_name: str) -> tuple[int | None, str | None]:
    if value is None or value == "":
        return default, None
    try:
        num = int(value)
    except (TypeError, ValueError):
        return None, f"{field_name} phải là số nguyên hợp lệ."
    if num < min_val or num > max_val:
        return None, f"{field_name} phải nằm trong khoảng {min_val}–{max_val}."
    return num, None


@api_view(["GET"])
@permission_classes([AllowAny])
def health_view(request):
    return Response({"ok": True, "service": "homelab-django-production"})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthRateThrottle])
def register_view(request):
    is_first_user = not User.objects.exists()
    if not is_first_user and not settings.ALLOW_PUBLIC_REGISTRATION:
        return Response(
            {"error": "Đăng ký công khai đã tắt. Liên hệ Admin để được cấp tài khoản."},
            status=status.HTTP_403_FORBIDDEN,
        )

    username = str(request.data.get("username", "")).strip()
    password = str(request.data.get("password", "")).strip()
    if not username or len(username) < 3:
        return Response({"error": "Username phải có ít nhất 3 ký tự."}, status=status.HTTP_400_BAD_REQUEST)
    pw_err = _validate_password_strength(password)
    if pw_err:
        return Response({"error": pw_err}, status=status.HTTP_400_BAD_REQUEST)
    if User.objects.filter(username=username).exists():
        return Response({"error": "Tên đăng nhập đã tồn tại."}, status=status.HTTP_400_BAD_REQUEST)

    user = User.objects.create_user(username=username, password=password, is_superuser=is_first_user, is_staff=is_first_user)
    role = "admin" if is_first_user else "user"
    quota = 1024 if is_first_user else 100
    profile = UserProfile.objects.create(user=user, role=role, quota_mb=quota)
    token, _ = Token.objects.get_or_create(user=user)
    return Response(
        {"token": token.key, "username": user.username, "role": profile.role, "quota_mb": profile.quota_mb},
        status=status.HTTP_201_CREATED,
    )


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthRateThrottle])
def login_view(request):
    username = str(request.data.get("username", "")).strip()
    password = str(request.data.get("password", "")).strip()
    user = authenticate(username=username, password=password)
    if not user:
        return Response({"error": "Sai tài khoản hoặc mật khẩu."}, status=status.HTTP_401_UNAUTHORIZED)
    if not user.is_active:
        return Response({"error": "Tài khoản đã bị khóa."}, status=status.HTTP_403_FORBIDDEN)
    role, quota_mb = _get_role_and_quota(user)
    token, _ = Token.objects.get_or_create(user=user)
    return Response({"token": token.key, "username": user.username, "role": role, "quota_mb": quota_mb})


@api_view(["POST"])
def logout_view(request):
    if request.auth:
        request.auth.delete()
    return Response({"ok": True})


@api_view(["POST"])
def change_password_view(request):
    old_pw = str(request.data.get("old_password", "")).strip()
    new_pw = str(request.data.get("new_password", "")).strip()
    if not request.user.check_password(old_pw):
        return Response({"error": "Mật khẩu hiện tại không đúng."}, status=status.HTTP_400_BAD_REQUEST)
    pw_err = _validate_password_strength(new_pw)
    if pw_err:
        return Response({"error": pw_err}, status=status.HTTP_400_BAD_REQUEST)
    request.user.set_password(new_pw)
    request.user.save()
    Token.objects.filter(user=request.user).delete()
    new_token = Token.objects.create(user=request.user)
    return Response({"ok": True, "token": new_token.key})


@api_view(["GET"])
def me_view(request):
    role, quota_mb = _get_role_and_quota(request.user)
    return Response({"username": request.user.username, "role": role, "quota_mb": quota_mb})


@api_view(["POST"])
def agent_chat_view(request):
    _ensure_seed_vps()
    prompt = str(request.data.get("prompt", "")).strip()
    if not prompt:
        return Response({"error": "Thiếu prompt."}, status=status.HTTP_400_BAD_REQUEST)

    role, _ = _get_role_and_quota(request.user)
    provider = str(request.data.get("provider", "openrouter")).strip() or "openrouter"
    layers_state = request.data.get("layers") or {}

    recent_logs = list(AgentTraceLog.objects.filter(username=request.user.username).order_by("-id")[:4])
    recent_turns = [{"user": x.query, "assistant": x.final_answer} for x in reversed(recent_logs)]

    try:
        res = run_homelab_agent(
            user_prompt=prompt,
            username=request.user.username,
            role=role,
            provider=provider,
            layers_state=layers_state,
            recent_turns=recent_turns,
        )
        return Response(res)
    except Exception as exc:
        return Response({"error": f"LLM/Agent error: {exc}"}, status=status.HTTP_502_BAD_GATEWAY)


@api_view(["GET"])
def approvals_list_view(request):
    role, _ = _get_role_and_quota(request.user)
    qs = PendingApproval.objects.order_by("-id")
    if role != "admin":
        qs = qs.filter(username=request.user.username)
    return Response({"approvals": list(qs[:25].values())})


@api_view(["POST"])
def approval_decide_view(request, pk: int):
    role, _ = _get_role_and_quota(request.user)
    if role != "admin":
        return Response({"error": "Chỉ quản trị viên (admin) mới có quyền duyệt HITL."}, status=status.HTTP_403_FORBIDDEN)
    try:
        item = PendingApproval.objects.get(pk=pk)
    except PendingApproval.DoesNotExist:
        return Response({"error": "Không tìm thấy yêu cầu."}, status=status.HTTP_404_NOT_FOUND)
    if item.status != "pending":
        return Response({"error": "Yêu cầu đã được xử lý."}, status=status.HTTP_400_BAD_REQUEST)

    decision = str(request.data.get("decision", "")).lower()
    if decision == "approve":
        item.status = "approved"
        from agent_layers.step04_tools_mcp import build_homelab_registry

        reg = build_homelab_registry(username=item.username)
        item.execution_result = reg.execute(item.action, **(item.action_input or {}))
    elif decision == "reject":
        item.status = "rejected"
        item.execution_result = "Quản trị viên đã từ chối thao tác."
    else:
        return Response({"error": "decision phải là 'approve' hoặc 'reject'."}, status=status.HTTP_400_BAD_REQUEST)
    item.decided_by = request.user.username
    item.save()
    return Response({"id": item.id, "status": item.status, "decided_by": item.decided_by, "execution_result": item.execution_result})


@api_view(["GET", "POST"])
def host_and_vps_view(request):
    _ensure_seed_vps()
    role, _ = _get_role_and_quota(request.user)
    if request.method == "POST":
        if role not in VPS_ROLES:
            return Response({"error": "Yêu cầu quyền vps, operator hoặc admin."}, status=status.HTTP_403_FORBIDDEN)
        name = str(request.data.get("name", "")).strip()
        host = str(request.data.get("host", "")).strip()
        port, port_err = _parse_int(request.data.get("port"), 22, 1, 65535, "Port")
        if port_err:
            return Response({"error": port_err}, status=status.HTTP_400_BAD_REQUEST)
        ssh_user = str(request.data.get("ssh_user", "root")).strip() or "root"
        if not name or not host:
            return Response({"error": "Thiếu name hoặc host."}, status=status.HTTP_400_BAD_REQUEST)
        node, created = VPSNode.objects.get_or_create(
            name=name, defaults={"host": host, "port": port, "ssh_user": ssh_user, "status": "configured"}
        )
        if not created:
            return Response({"error": "Tên VPS node đã tồn tại."}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"id": node.id, "name": node.name, "host": node.host, "port": node.port, "ssh_user": node.ssh_user, "status": node.status}, status=status.HTTP_201_CREATED)

    if role not in VPS_ROLES:
        return Response({"metrics": "Ẩn thông số host với tài khoản không có quyền VPS.", "vps_nodes": []})
    nodes = list(VPSNode.objects.all().values("id", "name", "host", "port", "ssh_user", "status"))
    metrics = get_host_metrics()
    return Response({"metrics": metrics, "vps_nodes": nodes})


@api_view(["DELETE"])
def vps_delete_view(request, pk: int):
    role, _ = _get_role_and_quota(request.user)
    if role not in VPS_ROLES:
        return Response({"error": "Yêu cầu quyền vps, operator hoặc admin."}, status=status.HTTP_403_FORBIDDEN)
    deleted, _ = VPSNode.objects.filter(pk=pk).delete()
    if not deleted:
        return Response({"error": "Không tìm thấy VPS node."}, status=status.HTTP_404_NOT_FOUND)
    return Response({"ok": True})


@api_view(["POST"])
def vps_exec_view(request, pk: int):
    role, _ = _get_role_and_quota(request.user)
    if role not in VPS_ROLES:
        return Response({"error": "Yêu cầu quyền vps, operator hoặc admin."}, status=status.HTTP_403_FORBIDDEN)
    try:
        node = VPSNode.objects.get(pk=pk)
    except VPSNode.DoesNotExist:
        return Response({"error": "Không tìm thấy VPS node."}, status=status.HTTP_404_NOT_FOUND)

    cmd = str(request.data.get("command", "")).strip()
    violation = validate_ssh_command(cmd)
    if violation:
        return Response({"error": violation}, status=status.HTTP_400_BAD_REQUEST)

    password = request.data.get("password") or None
    try:
        import paramiko

        ssh = paramiko.SSHClient()
        ssh.set_missing_host_key_policy(paramiko.RejectPolicy())
        ssh.connect(hostname=node.host, port=node.port, username=node.ssh_user, password=password, timeout=4)
        _, stdout, stderr = ssh.exec_command(cmd, timeout=5)
        out = stdout.read().decode("utf-8", errors="replace").strip()
        err = stderr.read().decode("utf-8", errors="replace").strip()
        ssh.close()
        return Response({"ok": True, "node": node.name, "command": cmd, "stdout": out, "stderr": err})
    except Exception as exc:
        return Response({"ok": False, "node": node.name, "command": cmd, "error": f"SSH error: {exc}"}, status=status.HTTP_502_BAD_GATEWAY)


@api_view(["GET"])
def nas_list_view(request):
    role, quota_mb = _get_role_and_quota(request.user)
    if role not in NAS_ROLES:
        return Response({"error": "Tài khoản này không có quyền truy cập Cloud NAS."}, status=status.HTTP_403_FORBIDDEN)
    user_dir = resolve_user_nas_path(NAS_ROOT, request.user.username)
    user_dir.mkdir(parents=True, exist_ok=True)
    files = [{"name": p.name, "bytes": p.stat().st_size} for p in user_dir.iterdir() if p.is_file()]
    used_bytes = sum(f["bytes"] for f in files)
    return Response({
        "username": request.user.username,
        "quota_mb": quota_mb,
        "used_bytes": used_bytes,
        "files": files,
    })


@api_view(["POST"])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def nas_upload_view(request):
    role, quota_mb = _get_role_and_quota(request.user)
    if role not in NAS_ROLES:
        return Response({"error": "Tài khoản này không có quyền truy cập Cloud NAS."}, status=status.HTTP_403_FORBIDDEN)
    user_dir = resolve_user_nas_path(NAS_ROOT, request.user.username)
    user_dir.mkdir(parents=True, exist_ok=True)

    used_bytes = sum(p.stat().st_size for p in user_dir.iterdir() if p.is_file())
    quota_bytes = quota_mb * 1024 * 1024

    if "file" in request.FILES:
        up = request.FILES["file"]
        raw_bytes = up.read()
        fname = Path(up.name).name
    else:
        fname = Path(str(request.data.get("filename", "note.txt"))).name
        raw_bytes = str(request.data.get("content", "")).encode("utf-8")

    if used_bytes + len(raw_bytes) > quota_bytes:
        return Response({"error": f"Vượt quá giới hạn quota {quota_mb} MB."}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)

    try:
        fpath = resolve_user_nas_path(NAS_ROOT, request.user.username, fname)
    except PermissionError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_403_FORBIDDEN)

    fpath.write_bytes(raw_bytes)
    return Response({"ok": True, "filename": fname, "bytes": len(raw_bytes)}, status=status.HTTP_201_CREATED)


@api_view(["GET"])
def nas_download_view(request, filename: str):
    role, _ = _get_role_and_quota(request.user)
    if role not in NAS_ROLES:
        return Response({"error": "Tài khoản này không có quyền truy cập Cloud NAS."}, status=status.HTTP_403_FORBIDDEN)
    try:
        fpath = resolve_user_nas_path(NAS_ROOT, request.user.username, Path(filename).name)
    except PermissionError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_403_FORBIDDEN)
    if not fpath.is_file():
        return Response({"error": "Không tìm thấy tệp."}, status=status.HTTP_404_NOT_FOUND)
    return FileResponse(open(fpath, "rb"), as_attachment=True, filename=fpath.name)


@api_view(["DELETE"])
def nas_delete_view(request, filename: str):
    role, _ = _get_role_and_quota(request.user)
    if role not in NAS_ROLES:
        return Response({"error": "Tài khoản này không có quyền truy cập Cloud NAS."}, status=status.HTTP_403_FORBIDDEN)
    try:
        fpath = resolve_user_nas_path(NAS_ROOT, request.user.username, Path(filename).name)
    except PermissionError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_403_FORBIDDEN)
    if not fpath.is_file():
        return Response({"error": "Không tìm thấy tệp."}, status=status.HTTP_404_NOT_FOUND)
    fpath.unlink()
    return Response({"ok": True, "deleted": fpath.name})


@api_view(["GET"])
def observability_logs_view(request):
    role, _ = _get_role_and_quota(request.user)
    qs = AgentTraceLog.objects.order_by("-id")
    if role == "user":
        qs = qs.filter(username=request.user.username)
    return Response({
        "total": qs.count(),
        "blocked_count": qs.filter(blocked=True).count(),
        "logs": list(qs[:30].values()),
    })


@api_view(["GET", "POST"])
def users_manage_view(request):
    role, _ = _get_role_and_quota(request.user)
    if role != "admin":
        return Response({"error": "Chỉ quản trị viên (admin) mới có quyền quản lý người dùng."}, status=status.HTTP_403_FORBIDDEN)

    if request.method == "POST":
        username = str(request.data.get("username", "")).strip()
        password = str(request.data.get("password", "")).strip()
        new_role = str(request.data.get("role", "user")).strip()
        quota_mb, q_err = _parse_int(request.data.get("quota_mb"), 100, 10, 1048576, "Quota (MB)")
        if q_err:
            return Response({"error": q_err}, status=status.HTTP_400_BAD_REQUEST)
        if new_role not in VALID_ROLES:
            return Response({"error": "Role không hợp lệ."}, status=status.HTTP_400_BAD_REQUEST)
        if not username or len(username) < 3:
            return Response({"error": "Username phải có ít nhất 3 ký tự."}, status=status.HTTP_400_BAD_REQUEST)
        pw_err = _validate_password_strength(password)
        if pw_err:
            return Response({"error": pw_err}, status=status.HTTP_400_BAD_REQUEST)
        if User.objects.filter(username=username).exists():
            return Response({"error": "Tên đăng nhập đã tồn tại."}, status=status.HTTP_400_BAD_REQUEST)

        u = User.objects.create_user(username=username, password=password, is_staff=(new_role == "admin"))
        p = UserProfile.objects.create(user=u, role=new_role, quota_mb=max(10, quota_mb))
        return Response(
            {"id": u.id, "username": u.username, "role": p.role, "quota_mb": p.quota_mb, "is_active": u.is_active},
            status=status.HTTP_201_CREATED,
        )

    users = []
    for u in User.objects.select_related("profile").order_by("id"):
        r, q = _get_role_and_quota(u)
        users.append({
            "id": u.id,
            "username": u.username,
            "role": r,
            "quota_mb": q,
            "is_active": u.is_active,
            "last_login": u.last_login,
        })
    return Response({"users": users})


@api_view(["PATCH", "DELETE"])
def user_detail_view(request, pk: int):
    role, _ = _get_role_and_quota(request.user)
    if role != "admin":
        return Response({"error": "Chỉ quản trị viên (admin) mới có quyền chỉnh sửa người dùng."}, status=status.HTTP_403_FORBIDDEN)
    try:
        target = User.objects.get(pk=pk)
    except User.DoesNotExist:
        return Response({"error": "Không tìm thấy người dùng."}, status=status.HTTP_404_NOT_FOUND)

    if request.method == "DELETE":
        if target.id == request.user.id:
            return Response({"error": "Không thể tự xóa chính mình."}, status=status.HTTP_400_BAD_REQUEST)
        target.delete()
        return Response({"ok": True})

    profile, _ = UserProfile.objects.get_or_create(user=target, defaults={"role": "user", "quota_mb": 100})
    if "role" in request.data:
        new_role = str(request.data["role"]).strip()
        if new_role not in VALID_ROLES:
            return Response({"error": "Role không hợp lệ."}, status=status.HTTP_400_BAD_REQUEST)
        if target.id == request.user.id and new_role != "admin":
            return Response({"error": "Không thể tự hạ quyền admin của chính mình."}, status=status.HTTP_400_BAD_REQUEST)
        profile.role = new_role
    if "quota_mb" in request.data:
        quota_val, q_err = _parse_int(request.data["quota_mb"], profile.quota_mb, 10, 1048576, "Quota (MB)")
        if q_err:
            return Response({"error": q_err}, status=status.HTTP_400_BAD_REQUEST)
        profile.quota_mb = quota_val
    profile.save()

    if "is_active" in request.data and target.id != request.user.id:
        target.is_active = bool(request.data["is_active"])
        target.save(update_fields=["is_active"])
        if not target.is_active:
            Token.objects.filter(user=target).delete()

    return Response({
        "id": target.id,
        "username": target.username,
        "role": profile.role,
        "quota_mb": profile.quota_mb,
        "is_active": target.is_active,
    })


@api_view(["GET"])
def security_audit_view(request):
    role, _ = _get_role_and_quota(request.user)
    if role not in VPS_ROLES:
        return Response({"error": "Yêu cầu quyền vps, operator hoặc admin."}, status=status.HTTP_403_FORBIDDEN)

    db_engine = settings.DATABASES["default"]["ENGINE"].rsplit(".", 1)[-1]
    return Response({
        "posture": {
            "debug_mode": settings.DEBUG,
            "db_engine": db_engine,
            "public_registration": settings.ALLOW_PUBLIC_REGISTRATION,
            "throttling_enabled": True,
            "ssh_host_key_policy": "RejectPolicy + Allowlist",
            "nas_path_isolation": True,
            "x_frame_options": getattr(settings, "X_FRAME_OPTIONS", "DENY"),
        },
        "counts": {
            "total_users": User.objects.count(),
            "active_tokens": Token.objects.count(),
            "pending_approvals": PendingApproval.objects.filter(status="pending").count(),
            "blocked_prompts": AgentTraceLog.objects.filter(blocked=True).count(),
            "vps_nodes": VPSNode.objects.count(),
        },
        "recent_blocked": list(
            AgentTraceLog.objects.filter(blocked=True).order_by("-id")[:10].values(
                "id", "created_at", "username", "query", "final_answer"
            )
        ),
    })


@api_view(["GET"])
def containers_list_view(request):
    role, _ = _get_role_and_quota(request.user)
    if role not in VPS_ROLES:
        return Response({"error": "Yêu cầu quyền vps, operator hoặc admin."}, status=status.HTTP_403_FORBIDDEN)
    try:
        items = list_containers()
        return Response({"available": True, "containers": items})
    except Exception as exc:
        return Response({"available": False, "containers": [], "error": str(exc)})


@api_view(["POST"])
def container_action_view(request, cid: str):
    role, _ = _get_role_and_quota(request.user)
    if role != "admin":
        return Response({"error": "Chỉ quản trị viên (admin) mới có quyền Start/Stop/Restart container."}, status=status.HTTP_403_FORBIDDEN)
    action = str(request.data.get("action", "")).strip().lower()
    try:
        res = container_action(cid, action)
        return Response(res)
    except ValueError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception as exc:
        return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)


@api_view(["GET"])
def minecraft_status_view(request):
    role, _ = _get_role_and_quota(request.user)
    if role not in VPS_ROLES:
        return Response({"error": "Yêu cầu quyền vps, operator hoặc admin."}, status=status.HTTP_403_FORBIDDEN)
    info = {"online": False, "players": "", "whitelist": "", "container_status": "unknown"}
    try:
        for c in list_containers():
            if c["name"] == "mc-server":
                info["container_status"] = c["status"]
                info["online"] = c["state"] == "running"
                info["ports"] = c["ports"]
                break
        if info["online"]:
            info["players"] = exec_mc_rcon("list")
            info["whitelist"] = exec_mc_rcon("whitelist list")
    except Exception as exc:
        info["error"] = str(exc)
    return Response(info)


@api_view(["POST"])
def minecraft_rcon_view(request):
    role, _ = _get_role_and_quota(request.user)
    if role not in VPS_ROLES:
        return Response({"error": "Yêu cầu quyền vps, operator hoặc admin."}, status=status.HTTP_403_FORBIDDEN)
    cmd = str(request.data.get("command", "")).strip()
    try:
        output = exec_mc_rcon(cmd)
        return Response({"ok": True, "command": cmd, "output": output})
    except ValueError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception as exc:
        return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)


@api_view(["GET"])
def network_info_view(request):
    role, _ = _get_role_and_quota(request.user)
    if role not in VPS_ROLES:
        return Response({"error": "Yêu cầu quyền vps, operator hoặc admin."}, status=status.HTTP_403_FORBIDDEN)
    import psutil

    interfaces = []
    for name, addrs in psutil.net_if_addrs().items():
        if name.startswith("veth") or name.startswith("br-"):
            continue
        ipv4 = [a.address for a in addrs if getattr(a.family, "name", "") == "AF_INET"]
        if ipv4:
            interfaces.append({"name": name, "ipv4": ipv4})
    io = psutil.net_io_counters()
    return Response({
        "interfaces": interfaces,
        "bytes_sent_mb": round(io.bytes_sent / (1024 * 1024), 2),
        "bytes_recv_mb": round(io.bytes_recv / (1024 * 1024), 2),
        "exposed_services": [
            {"name": "Homelab Web", "port": 80, "scope": "LAN + NetBird + Web"},
            {"name": "Minecraft Server", "port": 25565, "scope": "Public + NetBird"},
            {"name": "BlueMap 3D", "port": 8100, "scope": "NetBird / LAN"},
            {"name": "Dockge", "port": 5001, "scope": "NetBird / LAN"},
            {"name": "FileBrowser NAS", "port": 8080, "scope": "NetBird / LAN"},
            {"name": "Uptime Kuma", "port": 3001, "scope": "NetBird / LAN"},
        ],
    })
