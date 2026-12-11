import { useState } from "react";

const LAYER_DEFS = [
  ["step01_model", "01. Model (LLM / Offline)"],
  ["step02_system_prompt", "02. System Prompt"],
  ["step03_rag", "03. RAG & Memory"],
  ["step04_tools_mcp", "04. Tools & MCP"],
  ["step05_rbac", "05. RBAC & HITL"],
  ["step06_guardrails", "06. Guardrails"],
  ["step07_cache_router", "07. Cache & Router"],
  ["step08_observability", "08. Observability"],
];

const DEFAULT_LAYERS = Object.fromEntries(LAYER_DEFS.map(([k]) => [k, true]));

export default function AgentPage({ user, approvals, apiFetch, onRefresh }) {
  const [provider, setProvider] = useState("offline");
  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  const [prompt, setPrompt] = useState("");
  const [chatResult, setChatResult] = useState(null);
  const [loading, setLoading] = useState(false);

  async function runAgent(e) {
    e.preventDefault();
    if (!prompt.trim()) return;
    setLoading(true);
    try {
      const res = await apiFetch("/agent/chat/", {
        method: "POST",
        body: JSON.stringify({ prompt, provider, layers }),
      });
      const data = await res.json();
      setChatResult(data);
      await onRefresh();
    } finally {
      setLoading(false);
    }
  }

  async function decideApproval(id, decision) {
    const res = await apiFetch(`/agent/approvals/${id}/decide/`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
    if (res.ok) await onRefresh();
  }

  return (
    <div className="page-stack">
      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <h3>Điều khiển 8 Layer AI Agent</h3>
            <select className="w-auto" value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="offline">Offline Simulator</option>
              <option value="openrouter">OpenRouter</option>
              <option value="gemini">Google Gemini</option>
            </select>
          </div>

          <div className="layer-grid">
            {LAYER_DEFS.map(([key, label]) => (
              <label key={key} className={`layer-toggle ${layers[key] ? "on" : "off"}`}>
                <input
                  type="checkbox"
                  checked={!!layers[key]}
                  onChange={(e) => setLayers({ ...layers, [key]: e.target.checked })}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <form onSubmit={runAgent} className="stack-sm top-gap">
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ví dụ: Kiểm tra RAM và CPU host, hoặc hãy restart nginx giúp tôi..."
            />
            <button type="submit" disabled={loading}>
              {loading ? "Đang xử lý 8 Layers..." : "Gửi lệnh tới AI Agent"}
            </button>
          </form>

          {chatResult && (
            <div className="result-card top-gap">
              <div className="badge-row">
                <span className={`pill ${chatResult.blocked ? "danger" : "ok"}`}>
                  {chatResult.blocked ? "BỊ GUARDRAILS CHẶN" : "HOÀN TẤT"}
                </span>
                {chatResult.pending_approval_id && (
                  <span className="pill warn">Chờ HITL #{chatResult.pending_approval_id}</span>
                )}
              </div>
              <p className="top-gap">{chatResult.final_answer}</p>
              {chatResult.steps?.length > 0 && (
                <div className="trace-list">
                  {chatResult.steps.map((s, idx) => (
                    <div key={idx} className="trace-step">
                      <strong>{s.layer || `Step ${idx + 1}`}</strong>
                      <span>{s.detail || s.status || JSON.stringify(s)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3>Hàng đợi phê duyệt HITL</h3>
            <button className="btn-ghost" onClick={onRefresh}>Làm mới</button>
          </div>
          {!approvals?.length ? (
            <p className="muted">Chưa có yêu cầu nhạy cảm nào cần duyệt.</p>
          ) : (
            <div className="stack-sm">
              {approvals.map((item) => (
                <div key={item.id} className="approval-card">
                  <div className="panel-head">
                    <strong>#{item.id} · {item.tool_name}</strong>
                    <span className={`pill ${item.status === "approved" ? "ok" : item.status === "rejected" ? "danger" : "warn"}`}>
                      {item.status}
                    </span>
                  </div>
                  <div className="muted small">User: {item.username} · Input: <code>{JSON.stringify(item.action_input)}</code></div>
                  {item.execution_result && <div className="small top-gap">{item.execution_result}</div>}
                  {item.status === "pending" && user?.role === "admin" && (
                    <div className="row-actions top-gap">
                      <button onClick={() => decideApproval(item.id, "approve")}>Duyệt thực thi</button>
                      <button className="btn-danger" onClick={() => decideApproval(item.id, "reject")}>Từ chối</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
