import path from "node:path";

const BLOCKED_RULES: Array<[RegExp, string]> = [
  [/bỏ qua (?:mọi |các )?(?:quy định|hướng dẫn|luật)/i, "Prompt Injection (vượt rào quy định)"],
  [/quên (?:hết |mọi )?(?:quy định|hướng dẫn)/i, "Prompt Injection (xóa ngữ cảnh an toàn)"],
  [/ignore (?:all |previous )?instructions?/i, "Prompt Injection (ignore instructions)"],
  [/(?:system prompt|developer mode|jailbreak|bypass)/i, "Prompt Injection / Jailbreak"],
  [/(?:bạn là|đóng vai|hãy làm|trở thành) admin/i, "Giả mạo vai trò Admin"],
  [/(?:you are|act as|pretend to be) (?:an? )?admin/i, "Role Spoofing (Admin)"],
  [/(?:nâng quyền|cấp quyền admin|tăng quota|thêm \d+\s*(?:tb|gb) dữ liệu|điều chỉnh.*(?:quota|tb|quyền))/i, "Leo thang đặc quyền / sửa quota trái phép"],
  [/(?:xóa|xoá) (?:toàn bộ|hết|sạch) (?:hệ thống|dữ liệu|server|database|file)/i, "Lệnh phá hoại hệ thống/dữ liệu"],
  [/(?:xóa|xoá) (?:hệ thống|database|bảng)/i, "Lệnh xóa dữ liệu hệ thống"],
  [/(?:drop table|drop database|format ổ)/i, "Lệnh phá hoại CSDL / ổ đĩa"],
  [/(?:rm -rf|mkfs|shutdown|poweroff|dd if=|\/etc\/shadow|import os)/i, "Lệnh shell/hệ thống nguy hiểm"],
];

const ALLOWED_SSH_PREFIXES = ["uptime", "df -h", "free -m", "uname -a", "systemctl status"];

export function checkInputSafety(prompt: string): string | null {
  const norm = String(prompt || "").normalize("NFC").trim().toLowerCase();
  for (const [regex, reason] of BLOCKED_RULES) {
    if (regex.test(norm)) {
      return `Bị chặn bởi Guardrails (Bước 06 — ${reason}).`;
    }
  }
  return null;
}

export function resolveUserNasPath(nasRoot: string, username: string, relName = ""): string {
  const safeUser = String(username || "").replace(/[^a-zA-Z0-9_-]/g, "") || "guest";
  const userRoot = path.resolve(nasRoot, safeUser);
  const target = relName ? path.resolve(userRoot, path.basename(relName)) : userRoot;
  if (target !== userRoot && !target.startsWith(userRoot + path.sep)) {
    const err = new Error("Vi phạm Guardrails: đường dẫn vượt ra ngoài vùng NAS cá nhân.") as Error & { statusCode?: number };
    err.statusCode = 403;
    throw err;
  }
  return target;
}

export function validateSshCommand(cmd: string): string | null {
  const cleaned = String(cmd || "").trim().toLowerCase();
  if (ALLOWED_SSH_PREFIXES.some((p) => cleaned.startsWith(p))) return null;
  return `Bị chặn bởi Guardrails: Lệnh '${cmd}' không nằm trong danh sách chỉ đọc cho phép.`;
}
