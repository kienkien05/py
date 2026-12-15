import { NavIcon } from "./Icons";

const NAV_GROUPS = [
  {
    label: "HẠ TẦNG & VPS",
    items: [
      { id: "overview", label: "Tổng quan", roles: ["user", "nas", "vps", "operator", "admin"] },
      { id: "docker", label: "Docker & Power", roles: ["vps", "operator", "admin"] },
      // Tạm ẩn Minecraft Server
      // { id: "minecraft", label: "Minecraft Server", roles: ["vps", "operator", "admin"] },
      { id: "host", label: "Host & VPS SSH", roles: ["vps", "operator", "admin"] },
      { id: "nas", label: "NAS Storage", roles: ["user", "nas", "operator", "admin"] },
      { id: "network", label: "Mạng & Firewall", roles: ["vps", "operator", "admin"] },
    ],
  },
  {
    label: "GIÁM SÁT & TÀI KHOẢN",
    items: [
      { id: "users", label: "Quản lý Users", roles: ["admin"] },
      { id: "obs", label: "Observability", roles: ["user", "nas", "vps", "operator", "admin"] },
      { id: "security", label: "Bảo mật", roles: ["user", "nas", "vps", "operator", "admin"] },
    ],
  },
];

export default function Sidebar({
  activeTab,
  onSelectTab,
  user,
  pendingCount: _pendingCount,
  onLogout,
  open,
  onClose,
}: {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  user: any;
  pendingCount?: number;
  onLogout: () => void;
  open: boolean;
  onClose: () => void;
}) {
  const role = user?.role || "user";

  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose} />}
      <aside className={`sidebar ${open ? "open" : ""}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">HL</div>
          <div>
            <div className="brand-title">Homelab Ops</div>
            <div className="brand-sub">Control Panel</div>
          </div>
          <button className="mobile-close" onClick={onClose} aria-label="Đóng menu">
            ✕
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((i) => i.roles.includes(role));
            if (!visibleItems.length) return null;
            return (
              <div key={group.label} className="nav-group">
                <div className="nav-group-label">{group.label}</div>
                {visibleItems.map((item) => (
                  <button
                    key={item.id}
                    className={`nav-item ${activeTab === item.id ? "active" : ""}`}
                    onClick={() => {
                      onSelectTab(item.id);
                      onClose();
                    }}
                  >
                    <span className="nav-icon">
                      <NavIcon name={item.id} />
                    </span>
                    <span className="nav-text">{item.label}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="user-card">
            <div className="user-avatar">{(user?.username || "U")[0].toUpperCase()}</div>
            <div className="user-meta">
              <div className="user-name">{user?.username}</div>
              <div className="user-role">
                <span className={`role-pill role-${role}`}>{role}</span>
                <span>{user?.quota_mb} MB</span>
              </div>
            </div>
          </div>
          <button className="btn-logout" onClick={onLogout}>
            Đăng xuất
          </button>
        </div>
      </aside>
    </>
  );
}
