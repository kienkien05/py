import { useState } from "react";

const QUICK_CMDS = ["uptime", "free -h", "df -h", "docker ps"];

export default function HostVpsPage({ user, hostData, apiFetch, onRefresh }) {
  const [vpsForm, setVpsForm] = useState({ name: "", host: "", port: 22, ssh_user: "root" });
  const [sshTarget, setSshTarget] = useState(() => (hostData.vps_nodes?.[0] ? String(hostData.vps_nodes[0].id) : ""));
  const [sshCmd, setSshCmd] = useState("uptime");
  const [sshPass, setSshPass] = useState("");
  const [sshOutput, setSshOutput] = useState(null);
  const [msg, setMsg] = useState("");

  const canManage = ["vps", "operator", "admin"].includes(user?.role);
  const m = (() => {
    const raw = hostData.metrics;
    if (!raw) return null;
    if (typeof raw === "object") return raw;
    if (typeof raw !== "string") return null;
    const cpuM = raw.match(/CPU=([\d.]+)%/i);
    const ramM = raw.match(/RAM=[\d.]+\/[\d.]+\s*GB\s*\(([\d.]+)%\)/i);
    const diskM = raw.match(/đã dùng\s*([\d.]+)%/i);
    if (!cpuM && !ramM) return null;
    return {
      cpu_percent: cpuM ? Number(cpuM[1]) : 0,
      memory_percent: ramM ? Number(ramM[1]) : 0,
      disk_percent: diskM ? Number(diskM[1]) : 0,
    };
  })();

  async function addVpsNode(e) {
    e.preventDefault();
    setMsg("");
    const res = await apiFetch("/host/", { method: "POST", body: JSON.stringify(vpsForm) });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Không thể thêm VPS node.");
      return;
    }
    setVpsForm({ name: "", host: "", port: 22, ssh_user: "root" });
    setSshTarget(String(data.id));
    setMsg(`Đã thêm node ${data.name}.`);
    await onRefresh();
  }

  async function deleteVpsNode(id, name) {
    const res = await apiFetch(`/host/${id}/`, { method: "DELETE" });
    if (res.ok) {
      setMsg(`Đã xóa node ${name}.`);
      await onRefresh();
    }
  }

  async function execSsh(e) {
    e.preventDefault();
    const targetId = sshTarget || (hostData.vps_nodes?.[0] ? String(hostData.vps_nodes[0].id) : "");
    if (!targetId) return;
    setSshOutput({ loading: true });
    const res = await apiFetch(`/vps/${targetId}/exec/`, {
      method: "POST",
      body: JSON.stringify({ command: sshCmd, password: sshPass || undefined }),
    });
    const data = await res.json();
    setSshOutput(data);
  }

  if (!canManage) {
    return (
      <div className="panel">
        <h3>Hạn chế quyền truy cập</h3>
        <p className="muted">Thông số Host và quản lý VPS SSH chỉ dành cho tài khoản có quyền <code>operator</code> hoặc <code>admin</code>.</p>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <section className="panel">
        <div className="panel-head">
          <h3>Thông số Host vật lý</h3>
          <button className="btn-ghost" onClick={onRefresh}>Làm mới</button>
        </div>
        {m ? (
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">CPU</div>
              <div className="kpi-value">{m.cpu_percent}%</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">RAM</div>
              <div className="kpi-value">{m.memory_percent}%</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Disk</div>
              <div className="kpi-value">{m.disk_percent}%</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">VPS Nodes</div>
              <div className="kpi-value">{hostData.vps_nodes?.length || 0}</div>
            </div>
          </div>
        ) : (
          <p className="muted">{String(hostData.metrics)}</p>
        )}
      </section>

      <div className="grid-2">
        <section className="panel">
          <h3>Danh sách VPS Nodes</h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tên</th>
                  <th>Địa chỉ</th>
                  <th>User</th>
                  <th>Trạng thái</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {(hostData.vps_nodes || []).map((n) => (
                  <tr key={n.id}>
                    <td><strong>{n.name}</strong></td>
                    <td><code>{n.host}:{n.port}</code></td>
                    <td>{n.ssh_user}</td>
                    <td><span className="pill ok">{n.status}</span></td>
                    <td>
                      <button className="btn-danger" onClick={() => deleteVpsNode(n.id, n.name)}>Xóa</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={addVpsNode} className="form-inline top-gap">
            <input placeholder="Tên node" value={vpsForm.name} onChange={(e) => setVpsForm({ ...vpsForm, name: e.target.value })} required />
            <input placeholder="Host / IP" value={vpsForm.host} onChange={(e) => setVpsForm({ ...vpsForm, host: e.target.value })} required />
            <input placeholder="User" value={vpsForm.ssh_user} onChange={(e) => setVpsForm({ ...vpsForm, ssh_user: e.target.value })} />
            <input type="number" className="w-sm" value={vpsForm.port} onChange={(e) => setVpsForm({ ...vpsForm, port: Number(e.target.value) })} />
            <button type="submit">Thêm Node</button>
          </form>
          {msg && <p className="muted small top-gap">{msg}</p>}
        </section>

        <section className="panel">
          <h3>SSH Terminal (Allowlist + RejectPolicy)</h3>
          <div className="chip-row">
            {QUICK_CMDS.map((c) => (
              <button key={c} type="button" className="btn-chip" onClick={() => setSshCmd(c)}>
                {c}
              </button>
            ))}
          </div>
          <form onSubmit={execSsh} className="stack-sm top-gap">
            <select value={sshTarget || (hostData.vps_nodes?.[0]?.id ?? "")} onChange={(e) => setSshTarget(e.target.value)}>
              {(hostData.vps_nodes || []).map((n) => (
                <option key={n.id} value={n.id}>{n.name} ({n.host})</option>
              ))}
            </select>
            <input value={sshCmd} onChange={(e) => setSshCmd(e.target.value)} placeholder="Lệnh trong allowlist (vd: uptime, df -h)" />
            <input type="password" value={sshPass} onChange={(e) => setSshPass(e.target.value)} placeholder="Mật khẩu SSH (nếu không dùng key)" />
            <button type="submit">Thực thi SSH</button>
          </form>
          {sshOutput && (
            <pre className="terminal-box top-gap">
              {sshOutput.loading ? "Đang kết nối SSH..." : JSON.stringify(sshOutput, null, 2)}
            </pre>
          )}
        </section>
      </div>
    </div>
  );
}
