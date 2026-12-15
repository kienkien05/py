import fs from "node:fs";
import http from "node:http";

const DOCKER_SOCK = process.env.DOCKER_SOCK_PATH || "/var/run/docker.sock";

const MC_ALLOWED_PREFIXES = [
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
];

export interface ContainerSummary {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string[];
}

function dockerRequest(method: string, reqPath: string, body: unknown = null): Promise<[number | undefined, unknown]> {
  return new Promise((resolve, reject) => {
    if (process.platform === "win32" || !fs.existsSync(DOCKER_SOCK)) {
      return reject(new Error("Docker socket không khả dụng trong môi trường hiện tại."));
    }
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        socketPath: DOCKER_SOCK,
        path: reqPath,
        method,
        timeout: 10000,
        headers: {
          Host: "localhost",
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf-8");
          if (!raw) return resolve([res.statusCode, null]);
          try {
            return resolve([res.statusCode, JSON.parse(raw)]);
          } catch {
            const cleaned = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").trim();
            return resolve([res.statusCode, cleaned]);
          }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("Docker socket timeout")));
    if (payload) req.write(payload);
    req.end();
  });
}

export async function listContainers(): Promise<ContainerSummary[]> {
  const [code, data] = await dockerRequest("GET", "/containers/json?all=1");
  if (code !== 200 || !Array.isArray(data)) throw new Error(`Docker API error (${code})`);
  return data
    .map((c: { Id?: string; Names?: string[]; Image?: string; State?: string; Status?: string; Ports?: Array<{ Type?: string; PublicPort?: number; PrivatePort?: number }> }) => {
      const name = ((c.Names || [])[0] || c.Id || "").replace(/^\//, "").slice(0, 64);
      const ports = new Set<string>();
      for (const p of c.Ports || []) {
        const proto = p.Type || "tcp";
        ports.add(p.PublicPort ? `${p.PublicPort}->${p.PrivatePort}/${proto}` : `${p.PrivatePort}/${proto}`);
      }
      return {
        id: (c.Id || "").slice(0, 12),
        name,
        image: c.Image || "",
        state: c.State || "unknown",
        status: c.Status || "",
        ports: [...ports].sort(),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function containerAction(containerId: string, action: string): Promise<{ ok: boolean; container: string; action: string }> {
  if (!/^[A-Za-z0-9_.-]{2,64}$/.test(containerId)) throw new Error("Container ID không hợp lệ.");
  if (!["start", "stop", "restart"].includes(action)) throw new Error("Action phải là start, stop hoặc restart.");
  const [code, data] = await dockerRequest("POST", `/containers/${containerId}/${action}`);
  if (code !== 204 && code !== 304) throw new Error(`Không thể ${action} container (${code}): ${JSON.stringify(data)}`);
  return { ok: true, container: containerId, action };
}

export function validateMcCommand(cmd: string): string | null {
  const clean = String(cmd || "").trim().replace(/^\/+/, "");
  if (!clean) return "Lệnh Minecraft không được để trống.";
  if (/[;&|`$\n\r\\]/.test(clean)) return "Lệnh chứa ký tự không hợp lệ.";
  const low = clean.toLowerCase();
  const ok = MC_ALLOWED_PREFIXES.some((p) => low === p.trim() || low.startsWith(p));
  if (!ok) {
    return "Lệnh không nằm trong danh sách RCON cho phép (list, whitelist, op, deop, kick, say, save-all, tps, time set, weather).";
  }
  return null;
}

export async function execMcRcon(cmd: string): Promise<{ ok: boolean; command: string; output: string }> {
  const clean = String(cmd || "").trim().replace(/^\/+/, "");
  const err = validateMcCommand(clean);
  if (err) {
    const e = new Error(err) as Error & { statusCode?: number };
    e.statusCode = 400;
    throw e;
  }
  const [code, created] = await dockerRequest("POST", "/containers/mc-server/exec", {
    AttachStdout: true,
    AttachStderr: true,
    Cmd: ["rcon-cli", clean],
  });
  const createdObj = created as { Id?: string } | null;
  if (code !== 201 || !createdObj?.Id) throw new Error(`Không tạo được RCON exec (${code})`);
  const [scode, out] = await dockerRequest("POST", `/exec/${createdObj.Id}/start`, { Detach: false, Tty: false });
  if (scode !== 200) throw new Error(`RCON exec lỗi (${scode})`);
  return { ok: true, command: clean, output: typeof out === "string" ? out : JSON.stringify(out) };
}
