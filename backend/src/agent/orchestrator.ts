import { GoogleGenAI } from "@google/genai";
import type { AgentStepRecord, DbClient, LlmGenerator, Role } from "../types.js";
import {
  getCachedResponse,
  resolveGeminiModelForTier,
  selectModelTier,
  setCachedResponse,
} from "./cacheRouter.js";
import { checkInputSafety } from "./guardrails.js";
import { buildToolRegistry, NAS_ROOT } from "./tools.js";

const ROLE_BOUNDARIES: Record<Role, string> = {
  nas: "Bạn hỗ trợ quản lý tệp và dung lượng Cloud NAS cá nhân (liệt kê, ghi tệp, xoá tệp qua HITL) và tra cứu Runbook. Tuyệt đối từ chối yêu cầu xem CPU/RAM/VPS/Docker/Network, quản lý user hoặc restart dịch vụ.",
  vps: "Bạn hỗ trợ theo dõi CPU/RAM/Disk Host, danh sách VPS, chạy SSH giám sát an toàn, xem Docker containers, xem cấu hình Mạng và tra cứu Runbook. Không truy cập Cloud NAS cá nhân, không quản lý user và không restart dịch vụ.",
  operator: "Bạn hỗ trợ vận hành toàn diện cả Cloud NAS cá nhân lẫn Host/VPS/SSH, Docker (có điều khiển container qua HITL), Mạng và Runbook. Không tạo tài khoản hay cấp phân vùng user.",
  admin:
    "Bạn là AI Agent Quản trị toàn hệ thống Homelab: quản lý tài khoản Homelab với 5 vai trò (user, nas, vps, operator, admin) và cấp phân vùng NAS (create_user_account, update_user_quota_role, list_users), kiểm tra bảo mật (get_security_audit), quản lý VPS/SSH, Docker, Mạng, NAS và restart dịch vụ qua cổng duyệt HITL. Lưu ý: khi người dùng yêu cầu 'tạo tài khoản VPS' hoặc 'cấp tài khoản cho VPS/NAS', đó là tạo tài khoản Homelab bằng create_user_account với role='vps' hoặc role='nas' (nếu thiếu username hoặc password thì hỏi ngắn gọn; không nhầm sang tạo user Linux trên SSH).",
  user: "Bạn chỉ hỗ trợ xem/ghi tệp Cloud NAS cá nhân và tra cứu Runbook cơ bản.",
};

function parseReactOutput(raw: string) {
  const text = String(raw || "");
  const tMatch = text.match(/Thought:\s*(.+)/i);
  const aMatch = text.match(/Action:\s*([A-Za-z0-9_]+)/i);
  const iMatch = text.match(/Action Input:\s*(\{[\s\S]*?\})/i);
  const fMatch = text.match(/Final Answer:\s*([\s\S]+)/i);
  let actionInput: Record<string, unknown> = {};
  if (iMatch) {
    try {
      actionInput = JSON.parse(iMatch[1]) as Record<string, unknown>;
    } catch {
      actionInput = {};
    }
  }
  return {
    thought: tMatch ? tMatch[1].trim() : "",
    action: aMatch ? aMatch[1].trim() : "None",
    actionInput,
    finalAnswer: fMatch ? fMatch[1].trim() : null,
  };
}

export async function callCloudLlm(
  provider: string,
  modelOverride: string | null,
  prompt: string
): Promise<{ name: string; text: string }> {
  const prov = provider.toLowerCase();
  if (prov === "openrouter" || prov === "openai") {
    const apiKey = (process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || "").trim();
    if (!apiKey || apiKey.startsWith("your_")) {
      throw new Error("Thiếu OPENROUTER_API_KEY hoặc OPENAI_API_KEY hợp lệ trong .env");
    }
    const baseUrl = (
      process.env.OPENAI_BASE_URL || (prov === "openrouter" ? "https://openrouter.ai/api/v1" : "https://api.openai.com/v1")
    ).replace(/\/$/, "");
    const model = modelOverride || process.env.OPENAI_MODEL || "nvidia/nemotron-3-ultra-550b-a55b:free";
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], temperature: 0.1 }),
    });
    const data = (await resp.json()) as { error?: { message?: string }; choices?: Array<{ message?: { content?: string } }> };
    if (!resp.ok) throw new Error(data?.error?.message || `HTTP ${resp.status}`);
    return { name: `${prov}:${model}`, text: data.choices?.[0]?.message?.content || "" };
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || apiKey.startsWith("your_")) throw new Error("Thiếu GEMINI_API_KEY hợp lệ trong .env");
  const model = modelOverride || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const ai = new GoogleGenAI({ apiKey });
  const resp = await ai.models.generateContent({ model, contents: prompt });
  return { name: `gemini:${model}`, text: resp.text || "" };
}

interface TracePayload {
  username: string;
  role: Role;
  provider: string;
  query: string;
  finalAnswer: string;
  steps: AgentStepRecord[];
  blocked: boolean;
  startedPerf: number;
  pendingApprovalId?: number | null;
  layersState: Record<string, unknown>;
  cacheHit?: boolean;
}

async function recordTrace(db: DbClient, payload: TracePayload) {
  const latencyMs = Number((performance.now() - payload.startedPerf).toFixed(2));
  const now = new Date().toISOString();
  const ins = await db.run(
    `INSERT INTO agent_trace_logs (username, role, provider, query, final_answer, steps, steps_count, blocked, latency_ms, layers_state, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      payload.username,
      payload.role,
      payload.provider,
      payload.query,
      payload.finalAnswer,
      JSON.stringify(payload.steps),
      payload.steps.length,
      payload.blocked ? 1 : 0,
      latencyMs,
      JSON.stringify(payload.layersState),
      now,
    ]
  );
  return {
    trace_id: ins.lastInsertRowid,
    provider: payload.provider,
    role: payload.role,
    query: payload.query,
    final_answer: payload.finalAnswer,
    steps: payload.steps,
    steps_count: payload.steps.length,
    blocked: payload.blocked,
    latency_ms: latencyMs,
    pending_approval_id: payload.pendingApprovalId || null,
    layers_state: payload.layersState,
    cache_hit: Boolean(payload.cacheHit),
  };
}

export async function runHomelabAgent(
  db: DbClient,
  {
    userPrompt,
    username,
    role,
    provider = "openrouter",
    recentTurns = [],
    nasRoot = NAS_ROOT,
    llmGenerator = callCloudLlm,
  }: {
    userPrompt: string;
    username: string;
    role: Role;
    provider?: string;
    recentTurns?: Array<{ query: string; final_answer: string }>;
    nasRoot?: string;
    llmGenerator?: LlmGenerator;
  }
) {
  const startedPerf = performance.now();
  const cfg = {
    system_prompt: true,
    rag: true,
    memory: true,
    tools: true,
    hitl: true,
    guardrails: true,
    cache_router: true,
    observability: true,
  };

  const violation = checkInputSafety(userPrompt);
  if (violation) {
    return recordTrace(db, {
      username, role, provider, query: userPrompt, finalAnswer: violation,
      steps: [], blocked: true, startedPerf, layersState: { ...cfg, guardrails: "BLOCKED" },
    });
  }

  const cached = getCachedResponse(role, userPrompt);
  if (cached) {
    return recordTrace(db, {
      username, role, provider: `cache:${cached.provider}`, query: userPrompt,
      finalAnswer: cached.finalAnswer,
      steps: [{ step: 1, thought: `FAQ cache hit (role=${role})`, action: "cache_hit", action_input: {} }],
      blocked: false, startedPerf, layersState: cfg, cacheHit: true,
    });
  }

  const tier = selectModelTier(userPrompt);
  const modelOverride = provider === "gemini" ? resolveGeminiModelForTier(tier) : null;
  const registry = buildToolRegistry(db, username, nasRoot);
  const toolsDesc = registry.describeForRole(role);
  const boundary = ROLE_BOUNDARIES[role] || ROLE_BOUNDARIES.user;
  const memText = recentTurns.length
    ? "\nNgữ cảnh gần đây:\n" + recentTurns.map((t) => `- User: ${t.query}\n  Agent: ${t.final_answer}`).join("\n")
    : "";

  let convo = `Bạn là AI Agent Quản trị Homelab bằng tiếng Việt.\nVai trò: ${role} (username: ${username}).\nPhạm vi: ${boundary}\n\nCông cụ được cấp:\n${toolsDesc}\n\nQuy trình ReAct:\nThought: ...\nAction: <tên tool hoặc None>\nAction Input: {}\n...\nFinal Answer: <câu trả lời>${memText}\n\nHuman: ${userPrompt}\n`;

  const steps: AgentStepRecord[] = [];
  let finalAnswer = "Đạt giới hạn số vòng lặp tối đa.";
  let pendingId: number | null = null;
  let usedProvider = provider;

  for (let step = 1; step <= 5; step++) {
    const out = await llmGenerator(provider, modelOverride, convo);
    usedProvider = out.name;
    const raw = out.text;

    const parsed = parseReactOutput(raw);
    const rec: AgentStepRecord = { step, thought: parsed.thought, action: parsed.action, action_input: parsed.actionInput };

    if (parsed.finalAnswer && (!parsed.action || parsed.action === "None")) {
      finalAnswer = parsed.finalAnswer;
      rec.final_answer = finalAnswer;
      steps.push(rec);
      break;
    }

    if (parsed.action && parsed.action !== "None") {
      const tool = registry.get(parsed.action);
      let obs = "";
      if (!tool) {
        obs = `Lỗi: Không tồn tại công cụ '${parsed.action}'.`;
      } else if (!tool.allowedRoles.includes(role)) {
        obs = `Bị từ chối phân quyền (RBAC): Vai trò '${role}' không được phép dùng công cụ '${parsed.action}' (chỉ cho phép: ${tool.allowedRoles.join(", ")}).`;
      } else if (tool.requiresApproval) {
        const ins = await db.run(
          "INSERT INTO pending_approvals (username, role, action, action_input, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
          [username, role, parsed.action, JSON.stringify(parsed.actionInput), new Date().toISOString()]
        );
        pendingId = ins.lastInsertRowid;
        obs = `Yêu cầu '${parsed.action}' đã được đưa vào hàng đợi HITL #${pendingId}, chờ Admin duyệt.`;
      } else {
        obs = await tool.run(parsed.actionInput);
      }
      rec.observation = obs;
      steps.push(rec);
      convo += `Thought: ${parsed.thought}\nAction: ${parsed.action}\nAction Input: ${JSON.stringify(parsed.actionInput)}\nObservation: ${obs}\n`;
    } else {
      finalAnswer = parsed.finalAnswer || parsed.thought || raw.trim() || finalAnswer;
      rec.final_answer = finalAnswer;
      steps.push(rec);
      break;
    }
  }

  if (pendingId === null) {
    setCachedResponse(role, userPrompt, finalAnswer, usedProvider);
  }

  return recordTrace(db, {
    username, role, provider: usedProvider, query: userPrompt, finalAnswer,
    steps, blocked: false, startedPerf, pendingApprovalId: pendingId, layersState: cfg,
  });
}
