"""Minimal Unix-socket Docker Engine API client & Minecraft RCON allowlist helper."""
from __future__ import annotations

import http.client
import json
import os
import re
import socket
from typing import Any

DOCKER_SOCK = os.environ.get("DOCKER_SOCK_PATH", "/var/run/docker.sock")

MC_ALLOWED_PREFIXES = (
    "list",
    "whitelist on",
    "whitelist off",
    "whitelist list",
    "whitelist add ",
    "whitelist remove ",
    "op ",
    "deop ",
    "kick ",
    "say ",
    "save-all",
    "tps",
    "time set ",
    "weather ",
)


class _UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, sock_path: str, timeout: float = 8.0) -> None:
        super().__init__("localhost", timeout=timeout)
        self.sock_path = sock_path

    def connect(self) -> None:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(self.timeout)
        sock.connect(self.sock_path)
        self.sock = sock


def _docker_request(method: str, path: str, body: dict[str, Any] | None = None) -> tuple[int, Any]:
    if not hasattr(socket, "AF_UNIX") or not os.path.exists(DOCKER_SOCK):
        raise RuntimeError("Docker socket không khả dụng trong môi trường hiện tại.")
    conn = _UnixHTTPConnection(DOCKER_SOCK, timeout=10.0)
    try:
        headers = {"Host": "localhost"}
        payload = None
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        conn.request(method, path, body=payload, headers=headers)
        resp = conn.getresponse()
        raw = resp.read()
        if not raw:
            return resp.status, None
        try:
            return resp.status, json.loads(raw.decode("utf-8", errors="replace"))
        except json.JSONDecodeError:
            # Docker exec stream has 8-byte multiplexed header frames; strip control bytes cleanly
            cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", raw.decode("utf-8", errors="replace"))
            return resp.status, cleaned.strip()
    finally:
        conn.close()


def list_containers() -> list[dict[str, Any]]:
    code, data = _docker_request("GET", "/containers/json?all=1")
    if code != 200 or not isinstance(data, list):
        raise RuntimeError(f"Docker API error ({code})")
    out = []
    for c in data:
        names = [n.lstrip("/") for n in (c.get("Names") or [])]
        ports = []
        for p in c.get("Ports") or []:
            pub = p.get("PublicPort")
            priv = p.get("PrivatePort")
            proto = p.get("Type", "tcp")
            ports.append(f"{pub}->{priv}/{proto}" if pub else f"{priv}/{proto}")
        out.append({
            "id": (c.get("Id") or "")[:12],
            "name": names[0] if names else (c.get("Id") or "")[:12],
            "image": c.get("Image", ""),
            "state": c.get("State", "unknown"),
            "status": c.get("Status", ""),
            "ports": sorted(set(ports)),
        })
    out.sort(key=lambda x: x["name"])
    return out


def container_action(container_id: str, action: str) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_.-]{2,64}", container_id):
        raise ValueError("Container ID không hợp lệ.")
    if action not in ("start", "stop", "restart"):
        raise ValueError("Action phải là start, stop hoặc restart.")
    code, data = _docker_request("POST", f"/containers/{container_id}/{action}")
    if code not in (204, 304):
        raise RuntimeError(f"Không thể {action} container ({code}): {data}")
    return {"ok": True, "container": container_id, "action": action}


def validate_mc_command(cmd: str) -> str | None:
    c = (cmd or "").strip().lstrip("/")
    if not c:
        return "Lệnh Minecraft không được để trống."
    if any(ch in c for ch in (";", "&", "|", "`", "$", "\n", "\r", "\\")):
        return "Lệnh chứa ký tự không hợp lệ."
    low = c.lower()
    if not any(low == p.strip() or low.startswith(p) for p in MC_ALLOWED_PREFIXES):
        return "Lệnh không nằm trong danh sách RCON cho phép (list, whitelist, op, deop, kick, say, save-all, tps, time set, weather)."
    return None


def exec_mc_rcon(cmd: str) -> str:
    clean = (cmd or "").strip().lstrip("/")
    err = validate_mc_command(clean)
    if err:
        raise ValueError(err)
    code, created = _docker_request(
        "POST",
        "/containers/mc-server/exec",
        {"AttachStdout": True, "AttachStderr": True, "Cmd": ["rcon-cli", clean]},
    )
    if code != 201 or not isinstance(created, dict) or "Id" not in created:
        raise RuntimeError(f"Không tạo được RCON exec ({code}): {created}")
    exec_id = created["Id"]
    scode, out = _docker_request("POST", f"/exec/{exec_id}/start", {"Detach": False, "Tty": False})
    if scode != 200:
        raise RuntimeError(f"RCON exec lỗi ({scode})")
    # Strip ANSI escape codes from Paper/rcon-cli output
    ansi_clean = re.sub(r"\x1b\[[0-9;]*m", "", str(out or ""))
    return ansi_clean.strip()
