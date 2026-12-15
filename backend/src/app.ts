import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import multer from "multer";
import { resolveUserNasPath, validateSshCommand } from "./agent/guardrails.js";
import { runHomelabAgent } from "./agent/orchestrator.js";
import {
  buildToolRegistry,
  execVpsSsh,
  getHostMetricsWithDb,
  getStorageVolumes,
  NAS_ROOT,
  toggleStorageVolume,
} from "./agent/tools.js";
import { containerAction, execMcRcon, listContainers } from "./dockerClient.js";
import {
  NAS_ROLES,
  VALID_ROLES,
  VPS_ROLES,
  type AuthUser,
  type DbClient,
  type LlmGenerator,
  type Role,
  type VpsNodeRow,
} from "./types.js";

interface AuthedRequest extends Request {
  user?: AuthUser;
  tokenKey?: string;
}

function validatePasswordStrength(pw: string): string | null {
  const s = String(pw || "");
  if (s.length < 8) return "Mật khẩu phải có ít nhất 8 ký tự.";
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return "Mật khẩu phải gồm cả chữ cái và chữ số.";
  return null;
}

function parseIntRange(val: unknown, def: number, min: number, max: number, label: string): [number, string | null] {
  if (val === undefined || val === null || val === "") return [def, null];
  const n = Number(val);
  if (!Number.isInteger(n)) return [def, `${label} phải là số nguyên hợp lệ.`];
  if (n < min || n > max) return [def, `${label} phải nằm trong khoảng ${min}–${max}.`];
  return [n, null];
}

export function createApp(
  db: DbClient,
  {
    nasRoot = NAS_ROOT,
    disableRateLimit = false,
    llmGenerator,
  }: { nasRoot?: string; disableRateLimit?: boolean; llmGenerator?: LlmGenerator } = {}
) {
  const app = express();
  app.set("trust proxy", 1);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

  const allowedOrigins = (
    process.env.CORS_ALLOWED_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173,http://localhost"
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  function isOriginAllowed(origin: string | undefined): boolean {
    if (!origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin)) return true;
    try {
      const { hostname } = new URL(origin);
      return hostname.endsWith(".trycloudflare.com") || hostname.startsWith("100.") || hostname.startsWith("192.168.");
    } catch {
      return false;
    }
  }

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: (origin, cb) => cb(null, isOriginAllowed(origin)) }));
  app.use(express.json({ limit: "10mb" }));

  const authLimiter = disableRateLimit
    ? (_req: Request, _res: Response, next: NextFunction) => next()
    : rateLimit({
        windowMs: 60_000,
        max: 12,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: "Quá nhiều yêu cầu xác thực, thử lại sau 1 phút." },
      });

  async function ensureSeedVps(): Promise<void> {
    const row = await db.get<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM vps_nodes");
    if (Number(row?.cnt || 0) === 0) {
      const now = new Date().toISOString();
      await db.run(
        "INSERT INTO vps_nodes (name, host, port, ssh_user, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ["bachthuoclao-vps", "100.92.194.216", 22, "bachthuoclao", "online", now]
      );
      await db.run(
        "INSERT INTO vps_nodes (name, host, port, ssh_user, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ["tlu-nas-01", "192.168.1.10", 22, "ubuntu", "online", now]
      );
    }
  }

  async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
    const hdr = String(req.headers.authorization || "");
    if (!hdr.startsWith("Token ")) {
      res.status(401).json({ error: "Yêu cầu xác thực Token." });
      return;
    }
    const key = hdr.slice(6).trim();
    const row = await db.get<AuthUser>(
      "SELECT u.id, u.username, u.role, u.quota_mb, u.is_active FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.key = ?",
      [key]
    );
    if (!row || !row.is_active) {
      res.status(401).json({ error: "Token không hợp lệ hoặc tài khoản đã khóa." });
      return;
    }
    req.user = row;
    req.tokenKey = key;
    next();
  }

  async function issueToken(userId: number): Promise<string> {
    const existing = await db.get<{ key: string }>("SELECT key FROM tokens WHERE user_id = ?", [userId]);
    if (existing) return existing.key;
    const key = crypto.randomBytes(20).toString("hex");
    await db.run("INSERT INTO tokens (key, user_id, created_at) VALUES (?, ?, ?)", [key, userId, new Date().toISOString()]);
    return key;
  }

  app.get("/api/health/", (_req, res) => {
    res.json({ ok: true, service: "homelab-node-ts-production", runtime: `node-${process.version}` });
  });

  app.post("/api/auth/register/", authLimiter, async (req, res) => {
    const countRow = await db.get<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM users");
    const isFirst = Number(countRow?.cnt || 0) === 0;
    const allowPublic = (process.env.ALLOW_PUBLIC_REGISTRATION || "true").toLowerCase() === "true";
    if (!isFirst && !allowPublic) {
      return res.status(403).json({ error: "Đăng ký công khai đã tắt. Liên hệ Admin để được cấp tài khoản." });
    }
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "").trim();
    if (!username || username.length < 3) return res.status(400).json({ error: "Username phải có ít nhất 3 ký tự." });
    const pwErr = validatePasswordStrength(password);
    if (pwErr) return res.status(400).json({ error: pwErr });
    if (await db.get("SELECT id FROM users WHERE username = ?", [username])) {
      return res.status(400).json({ error: "Tên đăng nhập đã tồn tại." });
    }

    const role: Role = isFirst ? "admin" : "user";
    const quotaMb = isFirst ? 1024 : 100;
    const hash = bcrypt.hashSync(password, 10);
    const ins = await db.run(
      "INSERT INTO users (username, password_hash, role, quota_mb, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)",
      [username, hash, role, quotaMb, new Date().toISOString()]
    );
    const token = await issueToken(ins.lastInsertRowid);
    return res.status(201).json({ token, username, role, quota_mb: quotaMb });
  });

  app.post("/api/auth/login/", authLimiter, async (req, res) => {
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "").trim();
    const user = await db.get<AuthUser & { password_hash: string }>("SELECT * FROM users WHERE username = ?", [username]);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: "Sai tài khoản hoặc mật khẩu." });
    }
    if (!user.is_active) return res.status(403).json({ error: "Tài khoản đã bị khóa." });
    const token = await issueToken(user.id);
    return res.json({ token, username: user.username, role: user.role, quota_mb: user.quota_mb });
  });

  app.post("/api/auth/logout/", requireAuth, async (req: AuthedRequest, res) => {
    await db.run("DELETE FROM tokens WHERE key = ?", [req.tokenKey]);
    return res.json({ ok: true });
  });

  app.post("/api/auth/change-password/", requireAuth, async (req: AuthedRequest, res) => {
    const oldPw = String(req.body?.old_password || "").trim();
    const newPw = String(req.body?.new_password || "").trim();
    const row = await db.get<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", [req.user!.id]);
    if (!row || !bcrypt.compareSync(oldPw, row.password_hash)) {
      return res.status(400).json({ error: "Mật khẩu hiện tại không đúng." });
    }
    const pwErr = validatePasswordStrength(newPw);
    if (pwErr) return res.status(400).json({ error: pwErr });
    await db.run("UPDATE users SET password_hash = ? WHERE id = ?", [bcrypt.hashSync(newPw, 10), req.user!.id]);
    await db.run("DELETE FROM tokens WHERE user_id = ?", [req.user!.id]);
    const token = await issueToken(req.user!.id);
    return res.json({ ok: true, token });
  });

  app.get("/api/auth/me/", requireAuth, (req: AuthedRequest, res) => {
    return res.json({ username: req.user!.username, role: req.user!.role, quota_mb: req.user!.quota_mb });
  });

  // Agent
  app.post("/api/agent/chat/", requireAuth, async (req: AuthedRequest, res) => {
    await ensureSeedVps();
    const prompt = String(req.body?.prompt || "").trim();
    if (!prompt) return res.status(400).json({ error: "Thiếu prompt." });
    const provider = String(req.body?.provider || "openrouter").trim() || "openrouter";
    const recentRows = await db.all<{ query: string; final_answer: string }>(
      "SELECT query, final_answer FROM agent_trace_logs WHERE username = ? ORDER BY id DESC LIMIT 4",
      [req.user!.username]
    );
    try {
      const out = await runHomelabAgent(db, {
        userPrompt: prompt,
        username: req.user!.username,
        role: req.user!.role,
        provider,
        recentTurns: recentRows.reverse(),
        nasRoot,
        llmGenerator,
      });
      return res.json(out);
    } catch (err) {
      return res.status(502).json({ error: `LLM/Agent error: ${(err as Error).message}` });
    }
  });

  app.get("/api/agent/approvals/", requireAuth, async (req: AuthedRequest, res) => {
    const rows =
      req.user!.role === "admin"
        ? await db.all<Record<string, unknown>>("SELECT * FROM pending_approvals ORDER BY id DESC LIMIT 25")
        : await db.all<Record<string, unknown>>("SELECT * FROM pending_approvals WHERE username = ? ORDER BY id DESC LIMIT 25", [
            req.user!.username,
          ]);
    const approvals = rows.map((r) => ({
      ...r,
      tool_name: r.action,
      action_input: typeof r.action_input === "string" ? JSON.parse(r.action_input || "{}") : r.action_input,
    }));
    return res.json({ approvals });
  });

  app.post("/api/agent/approvals/:pk/decide/", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role !== "admin") {
      return res.status(403).json({ error: "Chỉ quản trị viên (admin) mới có quyền duyệt HITL." });
    }
    const item = await db.get<{ id: number; username: string; action: string; action_input: string; status: string }>(
      "SELECT * FROM pending_approvals WHERE id = ?",
      [Number(req.params.pk)]
    );
    if (!item) return res.status(404).json({ error: "Không tìm thấy yêu cầu." });
    if (item.status !== "pending") return res.status(400).json({ error: "Yêu cầu đã được xử lý." });

    const decision = String(req.body?.decision || "").toLowerCase();
    let newStatus = "";
    let execResult = "";
    if (decision === "approve") {
      newStatus = "approved";
      const input = (typeof item.action_input === "string" ? JSON.parse(item.action_input || "{}") : item.action_input) as Record<
        string,
        unknown
      >;
      const tool = buildToolRegistry(db, item.username, nasRoot).get(item.action);
      execResult = tool ? await tool.run(input) : `Không tìm thấy công cụ '${item.action}'.`;
    } else if (decision === "reject") {
      newStatus = "rejected";
      execResult = "Quản trị viên đã từ chối thao tác.";
    } else {
      return res.status(400).json({ error: "decision phải là 'approve' hoặc 'reject'." });
    }
    await db.run("UPDATE pending_approvals SET status = ?, execution_result = ?, decided_by = ? WHERE id = ?", [
      newStatus,
      execResult,
      req.user!.username,
      item.id,
    ]);
    return res.json({ id: item.id, status: newStatus, decided_by: req.user!.username, execution_result: execResult });
  });

  // Host & VPS
  app.get("/api/host/", requireAuth, async (req: AuthedRequest, res) => {
    await ensureSeedVps();
    if (!VPS_ROLES.includes(req.user!.role)) {
      return res.json({ metrics: "Ẩn thông số host với tài khoản không có quyền VPS.", vps_nodes: [], volumes: [] });
    }
    const nodes = await db.all("SELECT id, name, host, port, ssh_user, status FROM vps_nodes ORDER BY id");
    const [metrics, volumes] = await Promise.all([getHostMetricsWithDb(db), getStorageVolumes(db)]);
    return res.json({ metrics, vps_nodes: nodes, volumes });
  });

  app.get("/api/storage/volumes/", requireAuth, async (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    return res.json({ volumes: await getStorageVolumes(db) });
  });

  app.patch("/api/storage/volumes/:id/", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role !== "admin") return res.status(403).json({ error: "Chỉ quản trị viên (admin) mới có quyền bật/tắt phân vùng." });
    if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "Thiếu trường enabled (boolean)." });
    const volumes = await toggleStorageVolume(db, String(req.params.id), req.body.enabled);
    if (!volumes) return res.status(404).json({ error: "Không tìm thấy phân vùng lưu trữ." });
    const metrics = await getHostMetricsWithDb(db);
    return res.json({ ok: true, volumes, metrics });
  });

  app.post("/api/host/", requireAuth, async (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    const name = String(req.body?.name || "").trim();
    const host = String(req.body?.host || "").trim();
    const [port, portErr] = parseIntRange(req.body?.port, 22, 1, 65535, "Port");
    if (portErr) return res.status(400).json({ error: portErr });
    const sshUser = String(req.body?.ssh_user || "root").trim() || "root";
    if (!name || !host) return res.status(400).json({ error: "Thiếu name hoặc host." });
    if (await db.get("SELECT id FROM vps_nodes WHERE name = ?", [name])) {
      return res.status(400).json({ error: "Tên VPS node đã tồn tại." });
    }
    const ins = await db.run(
      "INSERT INTO vps_nodes (name, host, port, ssh_user, status, created_at) VALUES (?, ?, ?, ?, 'configured', ?)",
      [name, host, port, sshUser, new Date().toISOString()]
    );
    return res.status(201).json({ id: ins.lastInsertRowid, name, host, port, ssh_user: sshUser, status: "configured" });
  });

  app.delete("/api/host/:pk/", requireAuth, async (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    const del = await db.run("DELETE FROM vps_nodes WHERE id = ?", [Number(req.params.pk)]);
    if (!del.changes) return res.status(404).json({ error: "Không tìm thấy VPS node." });
    return res.json({ ok: true });
  });

  app.post("/api/vps/:pk/exec/", requireAuth, async (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    const node = await db.get<VpsNodeRow>("SELECT * FROM vps_nodes WHERE id = ?", [Number(req.params.pk)]);
    if (!node) return res.status(404).json({ error: "Không tìm thấy VPS node." });
    const cmd = String(req.body?.command || "").trim();
    const violation = validateSshCommand(cmd);
    if (violation) return res.status(400).json({ error: violation });

    const password = req.body?.password ? String(req.body.password) : undefined;
    try {
      const { stdout, stderr } = await execVpsSsh(node, cmd, password);
      return res.json({ ok: true, node: node.name, command: cmd, stdout, stderr });
    } catch (err) {
      return res.status(502).json({ ok: false, node: node.name, command: cmd, error: `SSH error: ${(err as Error).message}` });
    }
  });

  // NAS
  app.get("/api/nas/", requireAuth, (req: AuthedRequest, res) => {
    if (!NAS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Tài khoản này không có quyền truy cập Cloud NAS." });
    const userDir = resolveUserNasPath(nasRoot, req.user!.username);
    fs.mkdirSync(userDir, { recursive: true });
    const files = fs
      .readdirSync(userDir, { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => ({ name: d.name, bytes: fs.statSync(path.join(userDir, d.name)).size }));
    const used_bytes = files.reduce((s, f) => s + f.bytes, 0);
    return res.json({ username: req.user!.username, quota_mb: req.user!.quota_mb, used_bytes, files });
  });

  app.post("/api/nas/upload/", requireAuth, upload.single("file"), (req: AuthedRequest, res) => {
    if (!NAS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Tài khoản này không có quyền truy cập Cloud NAS." });
    const userDir = resolveUserNasPath(nasRoot, req.user!.username);
    fs.mkdirSync(userDir, { recursive: true });
    const usedBytes = fs
      .readdirSync(userDir, { withFileTypes: true })
      .filter((d) => d.isFile())
      .reduce((s, d) => s + fs.statSync(path.join(userDir, d.name)).size, 0);
    const quotaBytes = req.user!.quota_mb * 1024 * 1024;

    const fname = req.file ? path.basename(req.file.originalname) : path.basename(String(req.body?.filename || "note.txt"));
    const buf = req.file ? req.file.buffer : Buffer.from(String(req.body?.content || ""), "utf-8");
    if (usedBytes + buf.length > quotaBytes) {
      return res.status(413).json({ error: `Vượt quá giới hạn quota ${req.user!.quota_mb} MB.` });
    }
    const fpath = resolveUserNasPath(nasRoot, req.user!.username, fname);
    fs.writeFileSync(fpath, buf);
    return res.status(201).json({ ok: true, filename: fname, bytes: buf.length });
  });

  app.get("/api/nas/download/:filename/", requireAuth, (req: AuthedRequest, res) => {
    if (!NAS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Tài khoản này không có quyền truy cập Cloud NAS." });
    const fpath = resolveUserNasPath(nasRoot, req.user!.username, String(req.params.filename));
    if (!fs.existsSync(fpath) || !fs.statSync(fpath).isFile()) return res.status(404).json({ error: "Không tìm thấy tệp." });
    return res.download(fpath, path.basename(fpath));
  });

  app.delete("/api/nas/delete/:filename/", requireAuth, (req: AuthedRequest, res) => {
    if (!NAS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Tài khoản này không có quyền truy cập Cloud NAS." });
    const fpath = resolveUserNasPath(nasRoot, req.user!.username, String(req.params.filename));
    if (!fs.existsSync(fpath) || !fs.statSync(fpath).isFile()) return res.status(404).json({ error: "Không tìm thấy tệp." });
    fs.unlinkSync(fpath);
    return res.json({ ok: true, deleted: path.basename(fpath) });
  });

  // Observability
  app.get("/api/observability/", requireAuth, async (req: AuthedRequest, res) => {
    const isRestricted = req.user!.role === "user" || req.user!.role === "nas";
    const rows = isRestricted
      ? await db.all<Record<string, unknown>>("SELECT * FROM agent_trace_logs WHERE username = ? ORDER BY id DESC LIMIT 30", [req.user!.username])
      : await db.all<Record<string, unknown>>("SELECT * FROM agent_trace_logs ORDER BY id DESC LIMIT 30");
    const cntRow = isRestricted
      ? await db.get<{ total: number; blk: number }>(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN blocked=1 THEN 1 ELSE 0 END) AS blk FROM agent_trace_logs WHERE username = ?",
          [req.user!.username]
        )
      : await db.get<{ total: number; blk: number }>(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN blocked=1 THEN 1 ELSE 0 END) AS blk FROM agent_trace_logs"
        );
    const logs = rows.map((r) => ({
      ...r,
      blocked: Boolean(r.blocked),
      steps: typeof r.steps === "string" ? JSON.parse(r.steps || "[]") : r.steps,
      layers_state: typeof r.layers_state === "string" ? JSON.parse(r.layers_state || "{}") : r.layers_state,
    }));
    return res.json({ total: Number(cntRow?.total || 0), blocked_count: Number(cntRow?.blk || 0), logs });
  });

  // Users Management (Admin)
  app.get("/api/users/", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role !== "admin") return res.status(403).json({ error: "Chỉ quản trị viên (admin) mới có quyền quản lý người dùng." });
    const users = await db.all<Record<string, unknown>>("SELECT id, username, role, quota_mb, is_active, created_at FROM users ORDER BY id");
    return res.json({ users: users.map((u) => ({ ...u, is_active: Boolean(u.is_active) })) });
  });

  app.post("/api/users/", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role !== "admin") return res.status(403).json({ error: "Chỉ quản trị viên (admin) mới có quyền quản lý người dùng." });
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "").trim();
    const newRole = String(req.body?.role || "user").trim() as Role;
    const [quotaMb, qErr] = parseIntRange(req.body?.quota_mb, 100, 10, 1048576, "Quota (MB)");
    if (qErr) return res.status(400).json({ error: qErr });
    if (!VALID_ROLES.includes(newRole)) return res.status(400).json({ error: "Role không hợp lệ." });
    if (!username || username.length < 3) return res.status(400).json({ error: "Username phải có ít nhất 3 ký tự." });
    const pwErr = validatePasswordStrength(password);
    if (pwErr) return res.status(400).json({ error: pwErr });
    if (await db.get("SELECT id FROM users WHERE username = ?", [username])) {
      return res.status(400).json({ error: "Tên đăng nhập đã tồn tại." });
    }
    const ins = await db.run(
      "INSERT INTO users (username, password_hash, role, quota_mb, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)",
      [username, bcrypt.hashSync(password, 10), newRole, quotaMb, new Date().toISOString()]
    );
    return res.status(201).json({ id: ins.lastInsertRowid, username, role: newRole, quota_mb: quotaMb, is_active: true });
  });

  app.patch("/api/users/:pk/", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role !== "admin") return res.status(403).json({ error: "Chỉ quản trị viên (admin) mới có quyền chỉnh sửa người dùng." });
    const target = await db.get<AuthUser>("SELECT * FROM users WHERE id = ?", [Number(req.params.pk)]);
    if (!target) return res.status(404).json({ error: "Không tìm thấy người dùng." });

    let nextRole: Role = target.role;
    if ("role" in req.body) {
      const r = String(req.body.role).trim() as Role;
      if (!VALID_ROLES.includes(r)) return res.status(400).json({ error: "Role không hợp lệ." });
      if (target.id === req.user!.id && r !== "admin") return res.status(400).json({ error: "Không thể tự hạ quyền admin của chính mình." });
      nextRole = r;
    }
    let nextQuota = target.quota_mb;
    if ("quota_mb" in req.body) {
      const [q, qErr] = parseIntRange(req.body.quota_mb, target.quota_mb, 10, 1048576, "Quota (MB)");
      if (qErr) return res.status(400).json({ error: qErr });
      nextQuota = q;
    }
    let nextActive = target.is_active ? 1 : 0;
    if ("is_active" in req.body && target.id !== req.user!.id) {
      nextActive = req.body.is_active ? 1 : 0;
      if (!nextActive) await db.run("DELETE FROM tokens WHERE user_id = ?", [target.id]);
    }
    await db.run("UPDATE users SET role = ?, quota_mb = ?, is_active = ? WHERE id = ?", [nextRole, nextQuota, nextActive, target.id]);
    return res.json({ id: target.id, username: target.username, role: nextRole, quota_mb: nextQuota, is_active: Boolean(nextActive) });
  });

  app.delete("/api/users/:pk/", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role !== "admin") return res.status(403).json({ error: "Chỉ quản trị viên (admin) mới có quyền chỉnh sửa người dùng." });
    const targetId = Number(req.params.pk);
    if (targetId === req.user!.id) return res.status(400).json({ error: "Không thể tự xóa chính mình." });
    await db.run("DELETE FROM users WHERE id = ?", [targetId]);
    return res.json({ ok: true });
  });

  // Security Audit
  app.get("/api/system/security/", requireAuth, async (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    const uCnt = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM users");
    const tCnt = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM tokens");
    const pCnt = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM pending_approvals WHERE status = 'pending'");
    const bCnt = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM agent_trace_logs WHERE blocked = 1");
    const vCnt = await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM vps_nodes");
    return res.json({
      posture: {
        debug_mode: (process.env.NODE_ENV || "development") !== "production",
        db_engine: db.engine,
        public_registration: (process.env.ALLOW_PUBLIC_REGISTRATION || "true").toLowerCase() === "true",
        throttling_enabled: !disableRateLimit,
        ssh_host_key_policy: "Allowlist + Key/Password",
        nas_path_isolation: true,
        x_frame_options: "SAMEORIGIN / Helmet",
      },
      counts: {
        total_users: Number(uCnt?.c || 0),
        active_tokens: Number(tCnt?.c || 0),
        pending_approvals: Number(pCnt?.c || 0),
        blocked_prompts: Number(bCnt?.c || 0),
        vps_nodes: Number(vCnt?.c || 0),
      },
    });
  });

  // Docker & Network & Legacy Minecraft API Compatibility
  app.get("/api/containers/", requireAuth, async (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    try {
      const containers = await listContainers();
      return res.json({ available: true, containers });
    } catch (err) {
      return res.json({ available: false, containers: [], error: (err as Error).message });
    }
  });

  app.post("/api/containers/:cid/action/", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role !== "admin") return res.status(403).json({ error: "Chỉ quản trị viên (admin) mới có quyền Start/Stop/Restart container." });
    const action = String(req.body?.action || "").trim().toLowerCase();
    try {
      return res.json(await containerAction(String(req.params.cid), action));
    } catch (err) {
      const msg = (err as Error).message;
      return res.status(msg.includes("không hợp lệ") || msg.includes("Action") ? 400 : 502).json({ error: msg });
    }
  });

  app.get("/api/minecraft/", requireAuth, async (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    const info: Record<string, unknown> = { online: false, players: "", whitelist: "", container_status: "unknown" };
    try {
      const list = await listContainers();
      const mc = list.find((c) => c.name === "mc-server");
      if (mc) {
        info.container_status = mc.status;
        info.online = mc.state === "running";
        info.ports = mc.ports;
      }
      if (info.online) {
        info.players = await execMcRcon("list");
        info.whitelist = await execMcRcon("whitelist list");
      }
    } catch (err) {
      info.error = (err as Error).message;
    }
    return res.json(info);
  });

  app.post("/api/minecraft/rcon/", requireAuth, async (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    const cmd = String(req.body?.command || "").trim();
    try {
      const output = await execMcRcon(cmd);
      return res.json({ ok: true, command: cmd, output });
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      return res.status(e.statusCode || 502).json({ error: e.message });
    }
  });

  const TICKET_CATEGORIES = ["bug", "grief", "lag", "item", "other"];
  const TICKET_STATUSES = ["open", "in_progress", "resolved", "closed"];

  app.get("/api/minecraft/tickets/", requireAuth, async (req: AuthedRequest, res) => {
    const canSeeAll = VPS_ROLES.includes(req.user!.role);
    const tickets = canSeeAll
      ? await db.all<{ status: string }>("SELECT * FROM mc_tickets ORDER BY id DESC LIMIT 50")
      : await db.all<{ status: string }>("SELECT * FROM mc_tickets WHERE username = ? ORDER BY id DESC LIMIT 50", [req.user!.username]);
    return res.json({
      tickets,
      open_count: tickets.filter((t) => t.status === "open").length,
      in_progress_count: tickets.filter((t) => t.status === "in_progress").length,
      resolved_count: tickets.filter((t) => t.status === "resolved").length,
    });
  });

  app.post("/api/minecraft/tickets/", requireAuth, async (req: AuthedRequest, res) => {
    const title = String(req.body?.title || "").trim().slice(0, 120);
    const description = String(req.body?.description || "").trim().slice(0, 1000);
    const mcIgn = String(req.body?.mc_ign || req.user!.username).trim().slice(0, 40);
    const category = TICKET_CATEGORIES.includes(req.body?.category) ? req.body.category : "bug";
    if (title.length < 3) return res.status(400).json({ error: "Tiêu đề ticket phải có ít nhất 3 ký tự." });
    const now = new Date().toISOString();
    const ins = await db.run(
      "INSERT INTO mc_tickets (username, mc_ign, category, title, description, status, admin_note, handled_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'open', '', '', ?, ?)",
      [req.user!.username, mcIgn, category, title, description, now, now]
    );
    return res.status(201).json(await db.get("SELECT * FROM mc_tickets WHERE id = ?", [ins.lastInsertRowid]));
  });

  app.patch("/api/minecraft/tickets/:pk/", requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role !== "admin" && req.user!.role !== "operator") {
      return res.status(403).json({ error: "Chỉ admin hoặc operator mới có quyền nhận & xử lý ticket." });
    }
    const id = Number(req.params.pk);
    const ticket = await db.get<{ status: string; admin_note: string }>("SELECT * FROM mc_tickets WHERE id = ?", [id]);
    if (!ticket) return res.status(404).json({ error: "Không tìm thấy ticket." });
    const nextStatus = TICKET_STATUSES.includes(req.body?.status) ? req.body.status : ticket.status;
    const adminNote = req.body?.admin_note !== undefined ? String(req.body.admin_note).trim().slice(0, 500) : ticket.admin_note;
    await db.run(
      "UPDATE mc_tickets SET status = ?, admin_note = ?, handled_by = ?, updated_at = ? WHERE id = ?",
      [nextStatus, adminNote, req.user!.username, new Date().toISOString(), id]
    );
    return res.json(await db.get("SELECT * FROM mc_tickets WHERE id = ?", [id]));
  });

  app.delete("/api/minecraft/tickets/:pk/", requireAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.pk);
    const ticket = await db.get<{ username: string }>("SELECT * FROM mc_tickets WHERE id = ?", [id]);
    if (!ticket) return res.status(404).json({ error: "Không tìm thấy ticket." });
    if (req.user!.role !== "admin" && ticket.username !== req.user!.username) {
      return res.status(403).json({ error: "Không có quyền xoá ticket này." });
    }
    await db.run("DELETE FROM mc_tickets WHERE id = ?", [id]);
    return res.json({ ok: true });
  });

  app.get("/api/network/", requireAuth, (req: AuthedRequest, res) => {
    if (!VPS_ROLES.includes(req.user!.role)) return res.status(403).json({ error: "Yêu cầu quyền vps, operator hoặc admin." });
    const ifaces: Array<{ name: string; ipv4: string[] }> = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
      if (name.startsWith("veth") || name.startsWith("br-")) continue;
      const ipv4 = (addrs || []).filter((a) => a.family === "IPv4").map((a) => a.address);
      if (ipv4.length) ifaces.push({ name, ipv4 });
    }
    return res.json({
      interfaces: ifaces,
      bytes_sent_mb: null,
      bytes_recv_mb: null,
      exposed_services: [
        { name: "Homelab Web", port: 80, scope: "LAN + NetBird + Web" },
        { name: "Dockge", port: 5001, scope: "NetBird / LAN" },
        { name: "FileBrowser NAS", port: 8080, scope: "NetBird / LAN" },
        { name: "Uptime Kuma", port: 3001, scope: "NetBird / LAN" },
      ],
    });
  });

  return app;
}
