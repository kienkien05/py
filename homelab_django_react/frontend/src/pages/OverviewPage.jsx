function SemiGauge({ value, label, sub }) {
  const pct = Math.min(100, Math.max(0, Number(value) || 0));
  const r = 36;
  const circ = Math.PI * r;
  const offset = circ - (pct / 100) * circ;
  const stroke = pct > 85 ? "var(--danger)" : pct > 65 ? "var(--warn)" : "var(--accent)";

  return (
    <div className="gauge-wrap">
      <svg width="96" height="58" viewBox="0 0 96 58" aria-label={label}>
        <path
          d="M 12 50 A 36 36 0 0 1 84 50"
          fill="none"
          stroke="var(--bg-raised)"
          strokeWidth="8"
          strokeLinecap="round"
        />
        <path
          d="M 12 50 A 36 36 0 0 1 84 50"
          fill="none"
          stroke={stroke}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="gauge-val">{value === null ? "N/A" : `${pct}%`}</div>
      <div className="widget-sub">{sub}</div>
    </div>
  );
}

function parseMetrics(raw) {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  if (typeof raw !== "string") return null;
  const cpuM = raw.match(/CPU=([\d.]+)%/i);
  const ramM = raw.match(/RAM=([\d.]+)\/([\d.]+)\s*GB\s*\(([\d.]+)%\)/i);
  const diskFreeM = raw.match(/Disk\s*còn\s*([\d.]+)\s*GB/i);
  const diskPctM = raw.match(/đã dùng\s*([\d.]+)%/i);
  if (!cpuM && !ramM && !diskPctM) return null;
  return {
    cpu_percent: cpuM ? Number(cpuM[1]) : 0,
    memory_used_gb: ramM ? ramM[1] : "-",
    memory_total_gb: ramM ? ramM[2] : "-",
    memory_percent: ramM ? Number(ramM[3]) : 0,
    disk_free_gb: diskFreeM ? diskFreeM[1] : "-",
    disk_percent: diskPctM ? Number(diskPctM[1]) : 0,
  };
}

export default function OverviewPage({ hostData, nasData, obsData, approvals, securityData, onNavigate }) {
  const m = parseMetrics(hostData.metrics);
  const usedMb = ((nasData.used_bytes || 0) / (1024 * 1024)).toFixed(2);
  const quotaPct = nasData.quota_mb ? Math.min(100, Math.round(((nasData.used_bytes || 0) / (nasData.quota_mb * 1024 * 1024)) * 100)) : 0;
  const pendingCount = (approvals || []).filter((a) => a.status === "pending").length;
  const hostIp = window.location.hostname || "100.92.194.216";

  const recentLogs = (obsData.logs || []).slice(0, 8).reverse();
  const maxLat = Math.max(10, ...recentLogs.map((l) => Number(l.latency_ms) || 0));

  return (
    <div className="page-stack">
      <div className="page-header">
        <h1>Control Center</h1>
        <p>Sắp xếp theo cụm widget co giãn tự động: tài nguyên, dịch vụ, lưu trữ và giám sát.</p>
      </div>

      <div className="bento-grid">
        <div className="bento-widget w-span-3">
          <div className="widget-head">
            <div>
              <div className="widget-title">CPU Host</div>
              <div className="widget-sub">{m ? `${m.cpu_count || "-"} cores` : "operator/admin"}</div>
            </div>
            <span className="pill ok">Live</span>
          </div>
          <SemiGauge value={m ? m.cpu_percent : null} label="CPU" sub={m ? "Tải xử lý" : "Đã ẩn"} />
        </div>

        <div className="bento-widget w-span-3">
          <div className="widget-head">
            <div>
              <div className="widget-title">RAM Hệ thống</div>
              <div className="widget-sub">{m ? `${m.memory_used_gb ?? "-"} / ${m.memory_total_gb ?? "-"} GB` : "operator/admin"}</div>
            </div>
            <span className="pill warn">Mem</span>
          </div>
          <SemiGauge value={m ? m.memory_percent : null} label="RAM" sub={m ? "Bộ nhớ đang dùng" : "Đã ẩn"} />
        </div>

        <div className="bento-widget w-span-3">
          <div className="widget-head">
            <div>
              <div className="widget-title">Ổ cứng (Disk)</div>
              <div className="widget-sub">
                {m ? `Còn trống ${m.disk_free_gb ?? "-"} GB` : `${usedMb} / ${nasData.quota_mb} MB`}
              </div>
            </div>
            <button className="btn-chip" onClick={() => onNavigate(m ? "host" : "nas")}>
              {m ? "Host" : "NAS"}
            </button>
          </div>
          <SemiGauge
            value={m ? m.disk_percent : quotaPct}
            label="Disk"
            sub={m ? "Dung lượng ổ cứng" : "Dung lượng NAS cá nhân"}
          />
        </div>

        <div className="bento-widget w-span-3">
          <div className="widget-head">
            <div>
              <div className="widget-title">NAS Quota</div>
              <div className="widget-sub">{nasData.files?.length || 0} tệp cá nhân</div>
            </div>
            <button className="btn-chip" onClick={() => onNavigate("nas")}>Mở NAS</button>
          </div>
          <div className="kpi-value">{usedMb} MB</div>
          <div className="progress-track">
            <div className="progress-fill ok" style={{ width: `${quotaPct}%` }} />
          </div>
          <div className="widget-sub top-gap">Giới hạn {nasData.quota_mb} MB ({quotaPct}%)</div>
        </div>

        <div className="bento-widget w-span-5 w-row-2">
          <div className="widget-head">
            <div>
              <div className="widget-title">Dịch vụ Homelab</div>
              <div className="widget-sub">Truy cập nhanh các cổng dịch vụ</div>
            </div>
            <button className="btn-chip" onClick={() => onNavigate("docker")}>Docker</button>
          </div>
          <div className="widget-list">
            <a className="widget-list-row" href={`http://${hostIp}:5001`} target="_blank" rel="noreferrer">
              <div><strong>Dockge</strong><div className="widget-sub">Quản lý Compose Stacks</div></div>
              <code>:5001</code>
            </a>
            <a className="widget-list-row" href={`http://${hostIp}:8080`} target="_blank" rel="noreferrer">
              <div><strong>FileBrowser NAS</strong><div className="widget-sub">Kho dữ liệu 719GB</div></div>
              <code>:8080</code>
            </a>
            <a className="widget-list-row" href={`http://${hostIp}:3001`} target="_blank" rel="noreferrer">
              <div><strong>Uptime Kuma</strong><div className="widget-sub">Giám sát sống/chết</div></div>
              <code>:3001</code>
            </a>
            <a className="widget-list-row" href={`http://${hostIp}:8100`} target="_blank" rel="noreferrer">
              <div><strong>BlueMap 3D</strong><div className="widget-sub">Bản đồ Minecraft 26.3</div></div>
              <code>:8100</code>
            </a>
            <div className="widget-list-row" onClick={() => onNavigate("minecraft")} style={{ cursor: "pointer" }}>
              <div><strong>Minecraft Server</strong><div className="widget-sub">Paper + Whitelist + RCON</div></div>
              <code>:25565</code>
            </div>
          </div>
        </div>

        <div className="bento-widget w-span-7">
          <div className="widget-head">
            <div>
              <div className="widget-title">Độ trễ AI Agent (8 Layers)</div>
              <div className="widget-sub">8 phiên thực thi gần nhất (ms)</div>
            </div>
            <button className="btn-chip" onClick={() => onNavigate("obs")}>Chi tiết Log</button>
          </div>
          {recentLogs.length > 0 ? (
            <div className="spark-bars">
              {recentLogs.map((l) => {
                const h = Math.max(14, Math.round(((Number(l.latency_ms) || 5) / maxLat) * 100));
                return (
                  <div
                    key={l.id}
                    className="spark-bar"
                    style={{ height: `${h}%`, opacity: l.blocked ? 0.45 : 1 }}
                    title={`#${l.id}: ${l.latency_ms}ms (${l.blocked ? "BLOCKED" : "OK"})`}
                  />
                );
              })}
            </div>
          ) : (
            <div className="spark-bars">
              {[28, 45, 34, 62, 40, 75, 50, 38].map((h, i) => (
                <div key={i} className="spark-bar" style={{ height: `${h}%`, opacity: 0.35 }} />
              ))}
            </div>
          )}
          <div className="widget-sub top-gap">
            {recentLogs.length > 0 ? "Rê chuột lên cột để xem độ trễ từng request." : "Chưa có trace mới — đang hiển thị mẫu nhịp độ."}
          </div>
        </div>

        <div className="bento-widget w-span-3">
          <div className="widget-head">
            <div>
              <div className="widget-title">An ninh & HITL</div>
              <div className="widget-sub">Guardrails + Duyệt lệnh</div>
            </div>
            <button className="btn-chip" onClick={() => onNavigate("obs")}>Traces</button>
          </div>
          <div className="kpi-value">{obsData.blocked_count || 0} bị chặn</div>
          <div className="badge-row top-gap">
            <span className={`pill ${pendingCount > 0 ? "warn" : "ok"}`}>
              {pendingCount} chờ duyệt
            </span>
            <span className="pill ok">{obsData.total || 0} traces</span>
          </div>
        </div>

        <div className="bento-widget w-span-4">
          <div className="widget-head">
            <div>
              <div className="widget-title">Tư thế bảo mật & Hạ tầng</div>
              <div className="widget-sub">Kiểm tra tự động các lớp phòng vệ Production</div>
            </div>
            <button className="btn-chip" onClick={() => onNavigate("security")}>Bảo mật</button>
          </div>
          {securityData?.posture ? (
            <div className="badge-row">
              <span className={`pill ${!securityData.posture.debug_mode ? "ok" : "warn"}`}>DEBUG: {String(securityData.posture.debug_mode)}</span>
              <span className="pill ok">DB: {securityData.posture.db_engine}</span>
              <span className="pill ok">Rate Limit: 12/min</span>
              <span className="pill ok">SSH: {securityData.posture.ssh_host_key_policy}</span>
              <span className={`pill ${securityData.posture.public_registration ? "warn" : "ok"}`}>
                Reg: {securityData.posture.public_registration ? "Open" : "Locked"}
              </span>
            </div>
          ) : (
            <div className="badge-row">
              <span className="pill ok">Token Auth: Active</span>
              <span className="pill ok">NAS Isolation: Enforced</span>
              <span className="pill ok">Rate Limit: 12/min</span>
              <span className="pill warn">Chi tiết chỉ Admin/Operator</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
