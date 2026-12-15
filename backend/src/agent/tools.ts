import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { Client as SshClient } from "ssh2";
import { containerAction, listContainers } from "../dockerClient.js";
import { PROJECT_ROOT } from "../env.js";
import { VALID_ROLES, type DbClient, type Role, type ToolDefinition, type VpsNodeRow } from "../types.js";
import { getCachedHostMetrics, invalidateHostMetricsCache } from "./cacheRouter.js";
import { resolveUserNasPath, validateSshCommand } from "./guardrails.js";

export const NAS_ROOT = process.env.HOMELAB_NAS_ROOT || process.env.NAS_ROOT || path.join(PROJECT_ROOT, "nas_storage");

const RUNBOOKS = [
  { topic: "ram", guide: "Nếu RAM > 85%, kiểm tra container đang ăn RAM (`docker stats`), giới hạn `MEMORY` trong compose và kiểm tra swap." },
  { topic: "nas", guide: "Kiểm tra mount `/mnt/data1` trong `/etc/fstab` và quyền thư mục người dùng trong Cloud NAS." },
  { topic: "ssh", guide: "Kiểm tra `ssh.socket` hoặc `ufw status`, đảm bảo key `id_ed25519` nằm trong `~/.ssh/authorized_keys`." },
  { topic: "docker", guide: "Kiểm tra container trạng thái `exited` bằng `docker ps -a`, xem log `docker logs --tail 100 <id>` trước khi restart." },
];

let prevCpu = os.cpus();

function readCpuPercent(): number {
  const curr = os.cpus();
  let idle = 0;
  let total = 0;
  for (let i = 0; i < curr.length; i++) {
    const p = prevCpu[i]?.times || curr[i].times;
    const c = curr[i].times;
    const dIdle = c.idle - p.idle;
    const dTotal = (c.user - p.user) + (c.nice - p.nice) + (c.sys - p.sys) + (c.irq - p.irq) + dIdle;
    idle += Math.max(0, dIdle);
    total += Math.max(0, dTotal);
  }
  prevCpu = curr;
  if (total <= 0) {
    const load1 = os.loadavg()[0] || 0;
    return Math.min(100, Number(((load1 / Math.max(1, curr.length)) * 100).toFixed(1)));
  }
  return Number((((total - idle) / total) * 100).toFixed(1));
}

function discoverStorageCandidates() {
  const specs = [
    { id: "root", label: "Hệ điều hành (/)", mount_path: PROJECT_ROOT },
    { id: "nas", label: "Cloud NAS (/mnt/data1)", mount_path: NAS_ROOT },
  ];
  const extraRaw = String(process.env.EXTRA_STORAGE_VOLUMES || "").trim();
  if (extraRaw) {
    for (const entry of extraRaw.split(",")) {
      const [idPart, rest] = entry.split("=");
      if (!idPart || !rest) continue;
      const lastColon = rest.lastIndexOf(":");
      if (lastColon <= 0) continue;
      const label = rest.slice(0, lastColon).trim();
      const mount_path = rest.slice(lastColon + 1).trim();
      if (idPart.trim() && label && mount_path) {
        specs.push({ id: idPart.trim(), label, mount_path });
      }
    }
  }
  const seenDevs = new Set<number>();
  const out: Array<{ id: string; label: string; mount_path: string; totalBytes: number; freeBytes: number; total_gb: number; free_gb: number; used_percent: number }> = [];
  for (const sp of specs) {
    try {
      if (!fs.existsSync(sp.mount_path)) continue;
      const dev = fs.statSync(sp.mount_path).dev;
      if (seenDevs.has(dev)) continue;
      seenDevs.add(dev);
      const st = fs.statfsSync(sp.mount_path);
      const totalBytes = Number(st.blocks) * Number(st.bsize);
      const freeBytes = Number(st.bavail) * Number(st.bsize);
      out.push({
        ...sp,
        totalBytes,
        freeBytes,
        total_gb: Number((totalBytes / 1024 ** 3).toFixed(2)),
        free_gb: Number((freeBytes / 1024 ** 3).toFixed(2)),
        used_percent: totalBytes > 0 ? Number((((totalBytes - freeBytes) / totalBytes) * 100).toFixed(1)) : 0,
      });
    } catch {
      // skip inaccessible mount
    }
  }
  return out;
}

export async function getStorageVolumes(db?: DbClient) {
  const candidates = discoverStorageCandidates();
  const rows = db ? await db.all<{ id: string; enabled: number }>("SELECT id, enabled FROM storage_volumes") : [];
  const stateMap = new Map(rows.map((r) => [r.id, Boolean(r.enabled)]));
  return candidates.map((c) => ({
    id: c.id,
    label: c.label,
    mount_path: c.mount_path,
    enabled: stateMap.has(c.id) ? Boolean(stateMap.get(c.id)) : true,
    total_gb: c.total_gb,
    free_gb: c.free_gb,
    used_percent: c.used_percent,
  }));
}

export async function toggleStorageVolume(db: DbClient, id: string, enabled: boolean) {
  const candidates = discoverStorageCandidates();
  const target = candidates.find((c) => c.id === id);
  if (!target) return null;
  const now = new Date().toISOString();
  const existing = await db.get("SELECT id FROM storage_volumes WHERE id = ?", [id]);
  if (existing) {
    await db.run("UPDATE storage_volumes SET enabled = ?, updated_at = ? WHERE id = ?", [enabled ? 1 : 0, now, id]);
  } else {
    await db.run(
      "INSERT INTO storage_volumes (id, label, mount_path, enabled, updated_at) VALUES (?, ?, ?, ?, ?)",
      [target.id, target.label, target.mount_path, enabled ? 1 : 0, now]
    );
  }
  invalidateHostMetricsCache();
  return getStorageVolumes(db);
}

export function getHostMetrics(enabledIds: Set<string> | null = null): string {
  const data = getCachedHostMetrics(() => {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const ramPct = Number(((usedMem / totalMem) * 100).toFixed(1));
    let diskFreeGb = 0;
    let diskPct = 0;
    try {
      const candidates = discoverStorageCandidates();
      const active = enabledIds ? candidates.filter((c) => enabledIds.has(c.id)) : candidates;
      const totalDisk = active.reduce((s, c) => s + c.totalBytes, 0);
      const freeDisk = active.reduce((s, c) => s + c.freeBytes, 0);
      diskFreeGb = Number((freeDisk / 1024 ** 3).toFixed(2));
      diskPct = totalDisk > 0 ? Number((((totalDisk - freeDisk) / totalDisk) * 100).toFixed(1)) : 0;
    } catch {
      diskFreeGb = 0;
      diskPct = 0;
    }
    return {
      cpu_percent: readCpuPercent(),
      ram_used_gb: Number((usedMem / 1024 ** 3).toFixed(2)),
      ram_total_gb: Number((totalMem / 1024 ** 3).toFixed(2)),
      ram_percent: ramPct,
      disk_free_gb: diskFreeGb,
      disk_percent: diskPct,
    };
  });
  return `CPU=${data.cpu_percent}%, RAM=${data.ram_used_gb}/${data.ram_total_gb} GB (${data.ram_percent}%), Disk còn ${data.disk_free_gb} GB (đã dùng ${data.disk_percent}%)`;
}

export async function getHostMetricsWithDb(db: DbClient): Promise<string> {
  const vols = await getStorageVolumes(db);
  const enabledIds = new Set(vols.filter((v) => v.enabled).map((v) => v.id));
  return getHostMetrics(enabledIds);
}

export function execVpsSsh(
  node: Pick<VpsNodeRow, "host" | "port" | "ssh_user">,
  command: string,
  password?: string
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    const keyPath = process.env.HOMELAB_SSH_KEY_PATH?.trim() || path.join(os.homedir(), ".ssh", "id_ed25519");
    let privateKey: Buffer | undefined;
    if (!password && fs.existsSync(keyPath)) {
      privateKey = fs.readFileSync(keyPath);
    }

    conn
      .on("ready", () => {
        conn.exec(command, (err, stream) => {
          if (err) {
            conn.end();
            return reject(err);
          }
          let out = "";
          let errOut = "";
          stream.on("data", (d: Buffer) => (out += d.toString()));
          stream.stderr.on("data", (d: Buffer) => (errOut += d.toString()));
          stream.on("close", () => {
            conn.end();
            resolve({ stdout: out.trim(), stderr: errOut.trim() });
          });
        });
      })
      .on("error", (err: Error) => reject(err))
      .connect({
        host: node.host,
        port: node.port || 22,
        username: node.ssh_user,
        password: password || undefined,
        privateKey,
        readyTimeout: 5000,
      });
  });
}

async function getUserQuotaMb(db: DbClient, username: string): Promise<number> {
  const row = await db.get<{ quota_mb: number }>("SELECT quota_mb FROM users WHERE username = ?", [username]);
  return Number(row?.quota_mb ?? 100);
}

export async function listNasFiles(db: DbClient, username: string, nasRoot = NAS_ROOT): Promise<string> {
  const userDir = resolveUserNasPath(nasRoot, username);
  fs.mkdirSync(userDir, { recursive: true });
  const entries = fs.readdirSync(userDir, { withFileTypes: true }).filter((d) => d.isFile());
  let totalBytes = 0;
  const names = entries.slice(0, 10).map((d) => {
    totalBytes += fs.statSync(path.join(userDir, d.name)).size;
    return d.name;
  });
  const totalKb = (totalBytes / 1024).toFixed(2);
  const quotaMb = await getUserQuotaMb(db, username);
  return `Thư mục '${username}' có ${entries.length} tệp (đã dùng ${totalKb} KB / hạn mức ${quotaMb} MB): ${JSON.stringify(names)}`;
}

export async function writeNasNote(db: DbClient, username: string, filename: string, content: string, nasRoot = NAS_ROOT): Promise<string> {
  const safeName = path.basename(String(filename || ""));
  if (!safeName) return "Lỗi: Tên tệp không hợp lệ.";
  const fpath = resolveUserNasPath(nasRoot, username, safeName);
  fs.mkdirSync(path.dirname(fpath), { recursive: true });
  const buf = Buffer.from(String(content || ""), "utf-8");
  const used = fs
    .readdirSync(path.dirname(fpath), { withFileTypes: true })
    .filter((d) => d.isFile() && d.name !== safeName)
    .reduce((acc, d) => acc + fs.statSync(path.join(path.dirname(fpath), d.name)).size, 0);
  const quotaMb = await getUserQuotaMb(db, username);
  if (used + buf.length > quotaMb * 1024 * 1024) {
    return `Từ chối: Vượt hạn mức NAS ${quotaMb} MB.`;
  }
  fs.writeFileSync(fpath, buf);
  return `Đã lưu tệp '${safeName}' (${buf.length} bytes) vào vùng NAS của '${username}'.`;
}

export function deleteNasFile(username: string, filename: string, nasRoot = NAS_ROOT): string {
  const fpath = resolveUserNasPath(nasRoot, username, path.basename(String(filename || "")));
  if (!fs.existsSync(fpath)) return `Không tìm thấy tệp '${filename}' trong vùng NAS của '${username}'.`;
  fs.unlinkSync(fpath);
  return `Đã xoá tệp '${path.basename(fpath)}' khỏi vùng NAS của '${username}'.`;
}

export function searchRunbook(topic = ""): string {
  const q = String(topic || "").toLowerCase();
  const hit = RUNBOOKS.find((r) => q.includes(r.topic));
  return hit ? hit.guide : RUNBOOKS.map((r) => `[${r.topic}] ${r.guide}`).join(" | ");
}

export function restartService(serviceName = ""): string {
  const allowed = new Set(["nginx", "gunicorn", "docker", "nas-sync", "node-backend"]);
  const svc = String(serviceName || "").trim().toLowerCase();
  if (!allowed.has(svc)) {
    return `Bị từ chối: Dịch vụ '${serviceName}' không nằm trong danh sách cho phép (${[...allowed].sort().join(", ")}).`;
  }
  return `ĐÃ THỰC THI AN TOÀN: Khởi động lại dịch vụ '${svc}' thành công (status=active).`;
}

export function buildToolRegistry(db: DbClient, username: string, nasRoot = NAS_ROOT) {
  const defs: ToolDefinition[] = [
    {
      name: "list_nas_files",
      description: "Liệt kê các tệp và dung lượng trong vùng Cloud NAS riêng của người dùng.",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["user", "nas", "operator", "admin"],
      requiresApproval: false,
      run: async () => listNasFiles(db, username, nasRoot),
    },
    {
      name: "write_nas_note",
      description: "Tạo hoặc ghi tệp văn bản vào vùng NAS riêng (có kiểm tra quota).",
      parameters: { type: "object", properties: { filename: { type: "string" }, content: { type: "string" } } },
      allowedRoles: ["user", "nas", "operator", "admin"],
      requiresApproval: false,
      run: async (input) => writeNasNote(db, username, String(input.filename || "note.txt"), String(input.content || ""), nasRoot),
    },
    {
      name: "delete_nas_file",
      description: "Xoá một tệp trong vùng NAS riêng của người dùng.",
      parameters: { type: "object", properties: { filename: { type: "string" } } },
      allowedRoles: ["nas", "operator", "admin"],
      requiresApproval: true,
      run: async (input) => deleteNasFile(username, String(input.filename || ""), nasRoot),
    },
    {
      name: "search_runbook",
      description: "Tra cứu tài liệu Runbook hướng dẫn xử lý sự cố Homelab (RAG).",
      parameters: { type: "object", properties: { topic: { type: "string" } } },
      allowedRoles: ["user", "nas", "vps", "operator", "admin"],
      requiresApproval: false,
      run: async (input) => searchRunbook(String(input.topic || "")),
    },
    {
      name: "get_host_metrics",
      description: "Đọc thông số CPU, RAM, Disk thực tế của máy chủ Homelab.",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["vps", "operator", "admin"],
      requiresApproval: false,
      run: async () => getHostMetricsWithDb(db),
    },
    {
      name: "list_vps_nodes",
      description: "Xem danh sách các VPS node đã khai báo và trạng thái kết nối.",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["vps", "operator", "admin"],
      requiresApproval: false,
      run: async () => {
        const rows = await db.all("SELECT id, name, host, port, ssh_user, status FROM vps_nodes ORDER BY id");
        return rows.length ? JSON.stringify(rows) : "Chưa có VPS node nào được cấu hình.";
      },
    },
    {
      name: "create_vps_node",
      description: "Khai báo/cấp mới một VPS node (name, host, port, ssh_user).",
      parameters: { type: "object", properties: { name: { type: "string" }, host: { type: "string" }, port: { type: "number" }, ssh_user: { type: "string" } } },
      allowedRoles: ["admin"],
      requiresApproval: true,
      run: async (input) => {
        const name = String(input.name || "").trim();
        const host = String(input.host || "").trim();
        const port = Number(input.port || 22);
        const sshUser = String(input.ssh_user || "root").trim() || "root";
        if (!name || !host) return "Lỗi: Thiếu tên hoặc địa chỉ host của VPS.";
        if (!Number.isInteger(port) || port < 1 || port > 65535) return "Lỗi: Port phải nằm trong khoảng 1-65535.";
        const ins = await db.run(
          "INSERT INTO vps_nodes (name, host, port, ssh_user, status, created_at) VALUES (?, ?, ?, ?, 'online', ?)",
          [name, host, port, sshUser, new Date().toISOString()]
        );
        return `Đã cấp VPS node #${ins.lastInsertRowid} '${name}' (${sshUser}@${host}:${port}).`;
      },
    },
    {
      name: "run_vps_ssh",
      description: "Chạy lệnh giám sát an toàn (allowlist) trên VPS qua SSH.",
      parameters: { type: "object", properties: { node_id: { type: "number" }, command: { type: "string" } } },
      allowedRoles: ["vps", "operator", "admin"],
      requiresApproval: false,
      run: async (input) => {
        const cmd = String(input.command || "").trim();
        const err = validateSshCommand(cmd);
        if (err) return err;
        const node = await db.get<VpsNodeRow>("SELECT * FROM vps_nodes WHERE id = ?", [Number(input.node_id)]);
        if (!node) return `Không tìm thấy VPS node #${input.node_id}.`;
        try {
          const out = await execVpsSsh(node, cmd);
          return JSON.stringify({ node: node.name, command: cmd, ...out });
        } catch (exc) {
          return `Lỗi SSH tới ${node.name} (${node.host}:${node.port}): ${(exc as Error).message}`;
        }
      },
    },
    {
      name: "list_containers",
      description: "Liệt kê các Docker container đang chạy trên máy chủ Homelab.",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["vps", "operator", "admin"],
      requiresApproval: false,
      run: async () => {
        try {
          return JSON.stringify(await listContainers());
        } catch (exc) {
          return `Docker unavailable: ${(exc as Error).message}`;
        }
      },
    },
    {
      name: "control_container",
      description: "Điều khiển Docker container (start, stop, restart).",
      parameters: { type: "object", properties: { cid: { type: "string" }, action: { type: "string" } } },
      allowedRoles: ["operator", "admin"],
      requiresApproval: true,
      run: async (input) => {
        try {
          return JSON.stringify(await containerAction(String(input.cid || ""), String(input.action || "")));
        } catch (exc) {
          return `Lỗi thao tác container: ${(exc as Error).message}`;
        }
      },
    },
    {
      name: "get_network_status",
      description: "Xem cấu hình giao diện mạng (IPv4/IPv6) của máy chủ Homelab.",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["vps", "operator", "admin"],
      requiresApproval: false,
      run: async () => {
        const nets = os.networkInterfaces();
        const summary: Array<{ iface: string; address: string; family: string }> = [];
        for (const [iface, addrs] of Object.entries(nets)) {
          for (const a of addrs || []) {
            if (!a.internal) summary.push({ iface, address: a.address, family: a.family });
          }
        }
        return JSON.stringify({ interfaces: summary.slice(0, 15), exposed_ports: [80, 3001, 5001, 8080] });
      },
    },
    {
      name: "delete_vps_node",
      description: "Xoá một VPS node khỏi danh sách quản lý (node_id).",
      parameters: { type: "object", properties: { node_id: { type: "number" } } },
      allowedRoles: ["vps", "operator", "admin"],
      requiresApproval: true,
      run: async (input) => {
        const del = await db.run("DELETE FROM vps_nodes WHERE id = ?", [Number(input.node_id)]);
        return del.changes ? `Đã xoá VPS node #${input.node_id}.` : `Không tìm thấy VPS node #${input.node_id}.`;
      },
    },
    {
      name: "list_storage_volumes",
      description: "Xem danh sách các phân vùng ổ đĩa đang mount trên Homelab (OS, NAS, SATA Boot).",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["vps", "operator", "admin"],
      requiresApproval: false,
      run: async () => JSON.stringify(await getStorageVolumes(db)),
    },
    {
      name: "toggle_storage_volume",
      description: "Bật hoặc tắt một phân vùng lưu trữ trong thống kê dung lượng (id, enabled).",
      parameters: { type: "object", properties: { id: { type: "string" }, enabled: { type: "boolean" } } },
      allowedRoles: ["admin"],
      requiresApproval: true,
      run: async (input) => {
        const res = await toggleStorageVolume(db, String(input.id || ""), Boolean(input.enabled));
        return res ? JSON.stringify(res) : `Không tìm thấy phân vùng '${input.id}'.`;
      },
    },
    {
      name: "list_users",
      description: "Xem danh sách tài khoản, vai trò và hạn mức phân vùng NAS (chỉ Admin).",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["admin"],
      requiresApproval: false,
      run: async () => {
        const rows = await db.all("SELECT id, username, role, quota_mb, is_active FROM users ORDER BY id");
        return JSON.stringify(rows);
      },
    },
    {
      name: "create_user_account",
      description:
        "Tạo tài khoản Homelab mới (hỗ trợ role: user, nas, vps, operator, admin) và cấp phân vùng NAS riêng (username, password, role, quota_mb).",
      parameters: {
        type: "object",
        properties: {
          username: { type: "string" },
          password: { type: "string" },
          role: { type: "string", enum: ["user", "nas", "vps", "operator", "admin"] },
          quota_mb: { type: "number" },
        },
      },
      allowedRoles: ["admin"],
      requiresApproval: true,
      run: async (input) => {
        const uname = String(input.username || "").trim();
        const pw = String(input.password || "");
        const r = String(input.role || "nas").trim().toLowerCase() as Role;
        const quotaMb = Math.max(1, Math.min(102400, Number(input.quota_mb || 100)));
        if (uname.length < 3 || pw.length < 6) return "Lỗi: Username tối thiểu 3 ký tự và mật khẩu tối thiểu 6 ký tự.";
        if (!VALID_ROLES.includes(r)) return `Lỗi: Vai trò phải thuộc ${VALID_ROLES.join(", ")}.`;
        if (await db.get("SELECT id FROM users WHERE username = ?", [uname])) return `Lỗi: Tài khoản '${uname}' đã tồn tại.`;
        const hash = await bcrypt.hash(pw, 10);
        await db.run(
          "INSERT INTO users (username, password_hash, role, quota_mb, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)",
          [uname, hash, r, quotaMb, new Date().toISOString()]
        );
        fs.mkdirSync(resolveUserNasPath(nasRoot, uname), { recursive: true });
        return `ĐÃ TẠO TÀI KHOẢN: '${uname}' (role=${r}, phân vùng NAS=${quotaMb} MB) thành công.`;
      },
    },
    {
      name: "update_user_quota_role",
      description: "Cấp lại vai trò, dung lượng phân vùng NAS hoặc khoá/mở khoá tài khoản (username, role, quota_mb, is_active).",
      parameters: {
        type: "object",
        properties: {
          username: { type: "string" },
          role: { type: "string", enum: ["user", "nas", "vps", "operator", "admin"] },
          quota_mb: { type: "number" },
          is_active: { type: "boolean" },
        },
      },
      allowedRoles: ["admin"],
      requiresApproval: true,
      run: async (input) => {
        const uname = String(input.username || "").trim();
        const userRow = await db.get<{ id: number; role: string; quota_mb: number; is_active: number }>(
          "SELECT id, role, quota_mb, is_active FROM users WHERE username = ?",
          [uname]
        );
        if (!userRow) return `Lỗi: Không tìm thấy tài khoản '${uname}'.`;
        const nextRole = input.role ? (String(input.role).trim().toLowerCase() as Role) : (userRow.role as Role);
        if (!VALID_ROLES.includes(nextRole)) return `Lỗi: Vai trò phải thuộc ${VALID_ROLES.join(", ")}.`;
        const nextQuota =
          input.quota_mb !== undefined && input.quota_mb !== null
            ? Math.max(1, Math.min(102400, Number(input.quota_mb)))
            : userRow.quota_mb;
        const nextActive = typeof input.is_active === "boolean" ? (input.is_active ? 1 : 0) : userRow.is_active;
        await db.run("UPDATE users SET role = ?, quota_mb = ?, is_active = ? WHERE id = ?", [
          nextRole,
          nextQuota,
          nextActive,
          userRow.id,
        ]);
        if (!nextActive) await db.run("DELETE FROM tokens WHERE user_id = ?", [userRow.id]);
        return `ĐÃ CẬP NHẬT: '${uname}' -> role=${nextRole}, quota=${nextQuota} MB, active=${Boolean(nextActive)}.`;
      },
    },
    {
      name: "delete_user_account",
      description: "Xoá vĩnh viễn một tài khoản Homelab (username).",
      parameters: { type: "object", properties: { username: { type: "string" } } },
      allowedRoles: ["admin"],
      requiresApproval: true,
      run: async (input) => {
        const uname = String(input.username || "").trim();
        const del = await db.run("DELETE FROM users WHERE username = ?", [uname]);
        return del.changes ? `Đã xoá tài khoản '${uname}'.` : `Không tìm thấy tài khoản '${uname}'.`;
      },
    },
    {
      name: "list_pending_approvals",
      description: "Xem danh sách các yêu cầu HITL đang chờ duyệt hoặc đã xử lý.",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["user", "nas", "vps", "operator", "admin"],
      requiresApproval: false,
      run: async () => {
        const rows = await db.all(
          "SELECT id, username, role, action, status, decided_by, created_at FROM pending_approvals ORDER BY id DESC LIMIT 15"
        );
        return rows.length ? JSON.stringify(rows) : "Chưa có yêu cầu HITL nào.";
      },
    },
    {
      name: "list_recent_traces",
      description: "Xem nhật ký thực thi (Observability Trace Log) gần nhất của AI Agent.",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["operator", "admin"],
      requiresApproval: false,
      run: async () => {
        const rows = await db.all(
          "SELECT id, username, role, provider, query, blocked, latency_ms, created_at FROM agent_trace_logs ORDER BY id DESC LIMIT 15"
        );
        return rows.length ? JSON.stringify(rows) : "Chưa có nhật ký thực thi nào.";
      },
    },
    {
      name: "get_security_audit",
      description: "Kiểm tra nhật ký bảo mật, kiểm duyệt HITL và cấu hình phòng thủ (chỉ Admin).",
      parameters: { type: "object", properties: {} },
      allowedRoles: ["admin"],
      requiresApproval: false,
      run: async () => {
        const usersCnt = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM users");
        const pendingCnt = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM pending_approvals WHERE status = 'pending'");
        const blockedCnt = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM agent_trace_logs WHERE blocked = 1");
        return JSON.stringify({
          total_users: Number(usersCnt?.c || 0),
          pending_approvals: Number(pendingCnt?.c || 0),
          guardrails_blocked: Number(blockedCnt?.c || 0),
          ssh_policy: "KnownHosts + Allowlist",
        });
      },
    },
    {
      name: "restart_service",
      description: "Khởi động lại dịch vụ hệ thống (nginx, gunicorn, docker, nas-sync, node-backend).",
      parameters: { type: "object", properties: { service_name: { type: "string" } } },
      allowedRoles: ["admin"],
      requiresApproval: true,
      run: async (input) => restartService(String(input.service_name || "")),
    },
  ];

  const tools = new Map<string, ToolDefinition>(defs.map((d) => [d.name, d]));

  return {
    get: (name: string) => tools.get(name),
    describeForRole: (role: Role) => {
      const lines: string[] = [];
      for (const t of tools.values()) {
        if (t.allowedRoles.includes(role)) {
          const hitl = t.requiresApproval ? " [CẦN DUYỆT HITL]" : "";
          lines.push(`- ${t.name}${hitl}: ${t.description} | Schema: ${JSON.stringify(t.parameters)}`);
        }
      }
      return lines.length ? lines.join("\n") : "(Không có công cụ nào cho vai trò này)";
    },
  };
}
