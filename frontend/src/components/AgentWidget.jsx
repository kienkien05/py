import { useState } from "react";
import { NavIcon } from "./Icons";
import { DEFAULT_LAYERS, getRolePrompts } from "../api/agentPresets";

export default function AgentWidget({ user, approvals, apiFetch, onRefresh }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState("chat");
  const [provider, setProvider] = useState("gemini");
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);

  const pendingCount = (approvals || []).filter((a) => a.status === "pending").length;

  async function sendPrompt(e) {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || loading) return;
    setPrompt("");
    setMessages((prev) => [...prev, { role: "user", text }]);
    setLoading(true);
    try {
      const res = await apiFetch("/agent/chat/", {
        method: "POST",
        body: JSON.stringify({ prompt: text, provider, layers: DEFAULT_LAYERS }),
      });
      const data = await res.json();
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: data.final_answer || data.error || "Không có phản hồi.",
          blocked: !!data.blocked,
          pendingId: data.pending_approval_id || null,
          providerUsed: data.provider || provider,
          steps: data.steps || [],
        },
      ]);
      await onRefresh();
    } catch (err) {
      setMessages((prev) => [...prev, { role: "assistant", text: err.message || "Lỗi kết nối.", blocked: true }]);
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

  if (!open) {
    return (
      <button className="chatbot-fab" onClick={() => setOpen(true)} aria-label="Mở AI Agent">
        <NavIcon name="agent" />
        <span>AI Agent</span>
        {pendingCount > 0 && <span className="nav-badge">{pendingCount}</span>}
      </button>
    );
  }

  return (
    <div className="chatbot-panel" role="dialog" aria-label="Homelab AI Agent">
      <div className="chatbot-head">
        <div className="chatbot-title">
          <NavIcon name="agent" />
          <strong>AI Agent</strong>
        </div>
        <div className="row-actions">
          <select
            className="chatbot-select"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            aria-label="Provider"
          >
            <option value="openrouter">OpenRouter</option>
            <option value="gemini">Gemini</option>
          </select>
          <button
            type="button"
            className={`btn-chip ${view === "hitl" ? "active-chip" : ""}`}
            onClick={() => setView(view === "chat" ? "hitl" : "chat")}
          >
            HITL {pendingCount > 0 ? `(${pendingCount})` : ""}
          </button>
          <button type="button" className="btn-chip" onClick={() => setOpen(false)} aria-label="Thu gọn">
            ✕
          </button>
        </div>
      </div>

      {view === "hitl" ? (
        <div className="chatbot-body">
          {!approvals?.length ? (
            <p className="muted small">Không có yêu cầu HITL nào.</p>
          ) : (
            <div className="stack-sm">
              {approvals.map((item) => (
                <div key={item.id} className="approval-card">
                  <div className="panel-head">
                    <strong>#{item.id} · {item.action || item.tool_name}</strong>
                    <span className={`pill ${item.status === "approved" ? "ok" : item.status === "rejected" ? "danger" : "warn"}`}>
                      {item.status}
                    </span>
                  </div>
                  <div className="muted small">User: {item.username} · Input: <code>{JSON.stringify(item.action_input || {})}</code></div>
                  {item.execution_result && <div className="small top-gap">{item.execution_result}</div>}
                  {item.status === "pending" && user?.role === "admin" && (
                    <div className="row-actions top-gap">
                      <button type="button" onClick={() => decideApproval(item.id, "approve")}>Duyệt</button>
                      <button type="button" className="btn-danger" onClick={() => decideApproval(item.id, "reject")}>Từ chối</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="chatbot-body">
            {messages.length === 0 ? (
              <div className="stack-sm">
                <div className="muted small">
                  Xin chào <strong>{user?.username}</strong> ({user?.role}). Chọn nhanh tác vụ theo quyền của bạn:
                </div>
                <div className="row-actions" style={{ flexWrap: "wrap" }}>
                  {getRolePrompts(user?.role).map((q) => (
                    <button key={q} type="button" className="btn-chip" onClick={() => setPrompt(q)}>
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="stack-sm">
                {messages.map((m, i) => (
                  <div key={i} className={`chat-msg chat-${m.role}`}>
                    {m.blocked && <span className="pill danger" style={{ marginBottom: 4 }}>Guardrails Blocked</span>}
                    {m.pendingId && <span className="pill warn" style={{ marginBottom: 4 }}>Chờ HITL #{m.pendingId}</span>}
                    <div>{m.text}</div>
                    {m.role === "assistant" && m.providerUsed && (
                      <div className="muted" style={{ fontSize: 10.5, marginTop: 4 }}>
                        8 Layers · {m.providerUsed} · {m.steps?.length || 0} bước
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={sendPrompt} className="chatbot-input-row">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Nhập lệnh cho AI Agent..."
              disabled={loading}
            />
            <button type="submit" disabled={loading}>
              {loading ? "..." : "Gửi"}
            </button>
          </form>
        </>
      )}
    </div>
  );
}
