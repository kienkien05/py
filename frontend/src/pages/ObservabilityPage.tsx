import { Fragment, useState } from "react";

const LAYER_LABELS = [
  ["system_prompt", "02. System Prompt"],
  ["rag", "03. RAG"],
  ["memory", "03. Memory"],
  ["tools", "04. Tools"],
  ["hitl", "05. RBAC & HITL"],
  ["guardrails", "06. Guardrails"],
  ["cache_router", "07. Cache & Router"],
  ["observability", "08. Observability"],
];

export default function ObservabilityPage({ obsData, onRefresh }) {
  const [onlyBlocked, setOnlyBlocked] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const logs = (obsData.logs || []).filter((l) => (!onlyBlocked ? true : l.blocked));

  return (
    <div className="page-stack">
      <div className="page-header">
        <h1>Observability & 8-Layer Inspector</h1>
        <p>Bấm vào từng dòng log để kiểm tra chi tiết 8 lớp AI Agent, Guardrails và các bước suy luận ReAct.</p>
      </div>

      <div className="kpi-strip">
        <div className="kpi-cell">
          <div className="kpi-label">Tổng Trace Log</div>
          <div className="kpi-value">{obsData.total || 0}</div>
        </div>
        <div className="kpi-cell">
          <div className="kpi-label">Bị Guardrails chặn</div>
          <div className="kpi-value" style={{ color: obsData.blocked_count ? "var(--danger)" : "var(--text)" }}>
            {obsData.blocked_count || 0}
          </div>
        </div>
      </div>

      <div className="toolbar">
o        <label className="checkbox-inline">
          <input type="checkbox" checked={onlyBlocked} onChange={(e) => setOnlyBlocked(e.target.checked)} />
          <span>Chỉ hiện bị Guardrails chặn</span>
        </label>
        <button className="btn-ghost toolbar-spacer" onClick={onRefresh}>Làm mới</button>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>User / Role</th>
              <th>Provider / Route</th>
              <th>Trạng thái</th>
              <th>Latency</th>
              <th>Prompt</th>
              <th>8 Layers</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => {
              const isOpen = selectedId === l.id;
              return (
                <Fragment key={l.id}>
                  <tr onClick={() => setSelectedId(isOpen ? null : l.id)} style={{ cursor: "pointer" }}>
                    <td>#{l.id}</td>
                    <td>{l.username} <span className="muted">({l.role})</span></td>
                    <td><code>{l.provider}</code></td>
                    <td>
                      <span className={`pill ${l.blocked ? "danger" : "ok"}`}>
                        <span className="status-dot" />
                        {l.blocked ? "BLOCKED" : "OK"}
                      </span>
                    </td>
                    <td>{l.latency_ms} ms</td>
                    <td className="truncate-cell">{l.query}</td>
                    <td>
                      <button type="button" className="btn-chip">
                        {isOpen ? "Ẩn" : "Xem"}
                      </button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={7} style={{ background: "var(--bg)" }}>
                        <div className="stack-sm">
                          <div className="badge-row">
                            <span className="pill ok">01. Model: {l.provider}</span>
                            {LAYER_LABELS.map(([key, label]) => {
                              const isGuardrailBlocked = key === "guardrails" && l.blocked;
                              const active = l.layers_state ? l.layers_state[key] !== false : true;
                              return (
                                <span
                                  key={key}
                                  className={`pill ${isGuardrailBlocked ? "danger" : active ? "ok" : "warn"}`}
                                >
                                  {label}: {isGuardrailBlocked ? "BLOCKED" : active ? "ON" : "OFF"}
                                </span>
                              );
                            })}
                          </div>
                          <div className="small"><strong>Câu trả lời cuối:</strong> {l.final_answer}</div>
                          {l.steps?.length > 0 && (
                            <div className="trace-list">
                              {l.steps.map((s, idx) => (
                                <div key={idx} className="trace-step">
                                  <code>Step {s.step || idx + 1}</code>
                                  <span>
                                    {s.action && s.action !== "None" ? `[${s.action}] ` : ""}
                                    {s.thought || ""}
                                    {s.observation ? ` → ${s.observation}` : ""}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
