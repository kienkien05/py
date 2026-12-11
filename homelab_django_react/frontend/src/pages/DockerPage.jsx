import { useState } from "react";

export default function DockerPage({ user, containersData, apiFetch, onRefresh }) {
  const [busyId, setBusyId] = useState("");
  const [msg, setMsg] = useState("");
  const [query, setQuery] = useState("");
  const [filterState, setFilterState] = useState("all");

  const canView = ["vps", "operator", "admin"].includes(user?.role);
  const isAdmin = user?.role === "admin";

  if (!canView) {
    return (
      <div className="panel">
        <h3>Hạn chế quyền truy cập</h3>
        <p className="muted">Quản lý Docker Containers chỉ dành cho <code>operator</code> hoặc <code>admin</code>.</p>
      </div>
    );
  }

  async function doAction(cid, action) {
    setBusyId(`${cid}:${action}`);
    setMsg("");
    try {
      const res = await apiFetch(`/containers/${encodeURIComponent(cid)}/action/`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg(data.error || "Thao tác thất bại.");
      } else {
        setMsg(`Đã gửi lệnh ${action.toUpperCase()} tới ${cid}.`);
        await onRefresh();
      }
    } finally {
      setBusyId("");
    }
  }

  const allList = containersData?.containers || [];
  const filtered = allList.filter((c) => {
    const matchState = filterState === "all" || (filterState === "running" ? c.state === "running" : c.state !== "running");
    const matchQ = !query.trim() || c.name.toLowerCase().includes(query.toLowerCase()) || c.image.toLowerCase().includes(query.toLowerCase());
    return matchState && matchQ;
  });

  return (
    <div className="page-stack">
      <div className="page-header">
        <h1>{allList.length} Containers</h1>
        <p>Quản lý các dịch vụ Docker đang chạy trên máy chủ và điều khiển nguồn (Start / Stop / Restart).</p>
      </div>

      <div className="toolbar">
        <input
          className="toolbar-search"
          placeholder="Tìm theo tên container hoặc image..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="segmented">
          <button type="button" className={filterState === "all" ? "active" : ""} onClick={() => setFilterState("all")}>Tất cả</button>
          <button type="button" className={filterState === "running" ? "active" : ""} onClick={() => setFilterState("running")}>Running</button>
          <button type="button" className={filterState === "stopped" ? "active" : ""} onClick={() => setFilterState("stopped")}>Stopped</button>
        </div>
        <button type="button" className="btn-ghost" onClick={onRefresh}>Làm mới</button>
        {msg && <span className="pill ok toolbar-spacer">{msg}</span>}
      </div>

      {!containersData?.available ? (
        <div className="notice-box">
          <strong>Chế độ Local / Chưa gắn Docker Socket</strong>
          <p className="muted small">
            {containersData?.error || "Docker socket chưa kết nối."} Khi chạy trên server Ubuntu qua Docker Compose, danh sách container sẽ hiển thị tại đây.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Container</th>
                <th>Image</th>
                <th>Trạng thái</th>
                <th>Ports</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong>
                    <div className="muted small"><code>{c.id}</code></div>
                  </td>
                  <td className="truncate-cell"><code>{c.image}</code></td>
                  <td>
                    <span className={`pill ${c.state === "running" ? "ok" : "danger"}`}>
                      <span className="status-dot" />
                      {c.state}
                    </span>
                    <div className="muted small">{c.status}</div>
                  </td>
                  <td>
                    <div className="badge-row">
                      {(c.ports || []).map((p) => <code key={p}>{p}</code>)}
                    </div>
                  </td>
                  <td>
                    {isAdmin ? (
                      <div className="row-actions">
                        <button className="btn-ghost" disabled={!!busyId || c.state === "running"} onClick={() => doAction(c.name, "start")}>Start</button>
                        <button className="btn-ghost" disabled={!!busyId} onClick={() => doAction(c.name, "restart")}>Restart</button>
                        <button className="btn-danger" disabled={!!busyId || c.state !== "running"} onClick={() => doAction(c.name, "stop")}>Stop</button>
                      </div>
                    ) : (
                      <span className="muted small">Chỉ Admin</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
