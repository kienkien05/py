export const LAYER_DEFS = [
  ["model", "01. Model (OpenRouter / Gemini)"],
  ["system_prompt", "02. System Prompt"],
  ["rag", "03. RAG Runbook"],
  ["memory", "03b. Session Memory"],
  ["tools", "04. 16 Tools & MCP"],
  ["rbac", "05. Phân quyền RBAC"],
  ["hitl", "05b. Duyệt HITL (khóa cứng)"],
  ["guardrails", "06. Guardrails (khóa cứng)"],
  ["cache_router", "07. Cache & Router"],
  ["observability", "08. Observability"],
];

export const DEFAULT_LAYERS = Object.fromEntries(LAYER_DEFS.map(([k]) => [k, true]));

const ROLE_PROMPTS = {
  admin: [
    "Kiểm tra CPU, RAM và ổ đĩa host hiện tại",
    "Tạo tài khoản sinhvien02 role nas 500MB",
    "Kiểm tra bảo mật security audit hệ thống",
    "Liệt kê danh sách tài khoản và phân vùng NAS",
  ],
  operator: [
    "Kiểm tra CPU, RAM và ổ đĩa host hiện tại",
    "Kiểm tra danh sách Docker container",
    "Kiểm tra trạng thái mạng và các cổng mở",
  ],
  vps: [
    "Kiểm tra CPU, RAM và trạng thái các VPS node",
    "Kiểm tra danh sách Docker container",
    "Kiểm tra trạng thái mạng và các cổng mở",
  ],
  nas: [
    "Liệt kê tệp và kiểm tra dung lượng quota NAS của tôi",
    "Tạo tệp ghi chú agent_note.txt trong vùng NAS",
    "Tra cứu runbook xử lý sự cố full disk",
  ],
  user: [
    "Tra cứu runbook xử lý sự cố Homelab",
    "Giới thiệu các dịch vụ và quyền hạn của tôi",
  ],
};

export function getRolePrompts(role) {
  return ROLE_PROMPTS[role] || ROLE_PROMPTS.user;
}
