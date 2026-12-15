import { useState } from "react";

const QUICK_RCON = ["list", "whitelist list", "save-all", "tps", "time set day", "weather clear"];

export default function MinecraftPage({ user, mcData, apiFetch, onRefresh }) {
  const [cmd, setCmd] = useState("list");
  const [rconOut, setRconOut] = useState("");
  const [playerName, setPlayerName] = useState("");

  const canView = ["vps", "operator", "admin"].includes(user?.role);
  if (!canView) {
    return (
      <div className="panel">
        <h3>Hạn chế quyền truy cập</h3>
        <p className="muted">Bảng điều khiển Minecraft Server chỉ dành cho <code>operator</code> hoặc <code>admin</code>.</p>
      </div>
    );
  }

  const hostIp = window.location.hostname || "100.92.194.216";

  async function runRcon(commandToRun) {
    const res = await apiFetch("/minecraft/rcon/", {
      method: "POST",
      body: JSON.stringify({ command: commandToRun }),
    });
    const data = await res.json();
    if (!res.ok) {
      setRconOut(`Lỗi: ${data.error}`);
      return;
    }
    setRconOut(`> ${data.command}\n${data.output || "(OK)"}`);
    await onRefresh();
  }

  return (
    <div className="page-stack">
      {mcData?.error && (
        <div className="notice-box">
          <strong>Chế độ Local / Chưa kết nối RCON Docker</strong>
          <p className="muted small">
            {mcData.error} Khi chạy trên server Ubuntu, trạng thái online, danh sách người chơi và RCON Console sẽ hoạt động trực tiếp.
          </p>
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Trạng thái Server</div>
          <div className="kpi-value">{mcData?.online ? "ONLINE" : "OFFLINE"}</div>
          <div className="kpi-sub">{mcData?.container_status || "unknown"}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Người chơi</div>
          <div className="kpi-value" style={{ fontSize: "1.05rem" }}>{mcData?.players || "Chưa có dữ liệu"}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Bản đồ 3D</div>
          <div className="kpi-value" style={{ fontSize: "1.1rem" }}>BlueMap (:8100)</div>
          <div className="kpi-sub">
            <a href={`http://${hostIp}:8100`} target="_blank" rel="noreferrer" style={{ color: "#93c5fd" }}>
              Mở Bản đồ 3D →
            </a>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <h3>Điều khiển nhanh & Whitelist</h3>
            <button className="btn-ghost" onClick={onRefresh}>Làm mới</button>
          </div>
          <div className="stack-sm">
            <div className="row-actions">
              <button onClick={() => runRcon("whitelist on")}>Bật Whitelist</button>
              <button className="btn-danger" onClick={() => runRcon("whitelist off")}>Tắt Whitelist</button>
              <button className="btn-ghost" onClick={() => runRcon("save-all")}>Save World</button>
            </div>
            <div className="form-inline top-gap">
              <input
                placeholder="Tên người chơi (vd: Steve)"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
              />
              <button type="button" onClick={() => playerName && runRcon(`whitelist add ${playerName}`)}>+ Whitelist</button>
              <button type="button" className="btn-ghost" onClick={() => playerName && runRcon(`op ${playerName}`)}>Cấp OP</button>
            </div>
            {mcData?.whitelist && <p className="muted small top-gap">{mcData.whitelist}</p>}
          </div>
        </section>

        <section className="panel">
          <h3>RCON Console (Allowlist)</h3>
          <div className="chip-row">
            {QUICK_RCON.map((c) => (
              <button key={c} type="button" className="btn-chip" onClick={() => setCmd(c)}>
                {c}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runRcon(cmd);
            }}
            className="form-inline top-gap"
          >
            <input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="Lệnh RCON..." />
            <button type="submit">Gửi RCON</button>
          </form>
          {rconOut && <pre className="terminal-box top-gap">{rconOut}</pre>}
        </section>
      </div>
    </div>
  );
}
