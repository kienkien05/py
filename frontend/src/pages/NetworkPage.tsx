export default function NetworkPage({ user, netData, onRefresh }) {
  const canView = ["vps", "operator", "admin"].includes(user?.role);
  if (!canView) {
    return (
      <div className="panel">
        <h3>Hạn chế quyền truy cập</h3>
        <p className="muted">Thông tin mạng & cổng dịch vụ chỉ dành cho <code>operator</code> hoặc <code>admin</code>.</p>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Lưu lượng Gửi (TX)</div>
          <div className="kpi-value">{netData?.bytes_sent_mb ?? "-"} MB</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Lưu lượng Nhận (RX)</div>
          <div className="kpi-value">{netData?.bytes_recv_mb ?? "-"} MB</div>
        </div>
      </div>

      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <h3>Card mạng & Địa chỉ IP</h3>
            <button className="btn-ghost" onClick={onRefresh}>Làm mới</button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Interface</th>
                  <th>IPv4</th>
                </tr>
              </thead>
              <tbody>
                {(netData?.interfaces || []).map((ifc) => (
                  <tr key={ifc.name}>
                    <td><strong>{ifc.name}</strong></td>
                    <td>{(ifc.ipv4 || []).map((ip) => <code key={ip} style={{ marginRight: 6 }}>{ip}</code>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <h3>Cổng dịch vụ & Phạm vi Firewall</h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Dịch vụ</th>
                  <th>Port</th>
                  <th>Phạm vi</th>
                </tr>
              </thead>
              <tbody>
                {(netData?.exposed_services || []).map((s) => (
                  <tr key={s.name}>
                    <td><strong>{s.name}</strong></td>
                    <td><code>:{s.port}</code></td>
                    <td><span className="pill ok">{s.scope}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
