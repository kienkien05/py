import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import { API_BASE, createApiClient } from "./api/client";
import Sidebar from "./components/Sidebar";
import AgentWidget from "./components/AgentWidget";
import OverviewPage from "./pages/OverviewPage";
import DockerPage from "./pages/DockerPage";
import MinecraftPage from "./pages/MinecraftPage";
import HostVpsPage from "./pages/HostVpsPage";
import NasPage from "./pages/NasPage";
import NetworkPage from "./pages/NetworkPage";
import UsersPage from "./pages/UsersPage";
import ObservabilityPage from "./pages/ObservabilityPage";
import SecurityUsersPage from "./pages/SecurityUsersPage";

const TAB_TITLES = {
  overview: "Tổng quan Hệ thống",
  docker: "Quản lý Docker & Power",
  minecraft: "Bảng điều khiển Minecraft Server",
  host: "Quản lý Host & VPS SSH",
  nas: "Cloud NAS Storage",
  network: "Mạng & Firewall",
  users: "Quản lý Người dùng & Phân quyền",
  obs: "Observability & Audit Log",
  security: "Bảo mật & Đổi mật khẩu",
};

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("homelab_token") || "");
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [authForm, setAuthForm] = useState({ username: "", password: "" });
  const [authError, setAuthError] = useState("");

  const [tab, setTab] = useState("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastSynced, setLastSynced] = useState("");

  const [approvals, setApprovals] = useState([]);
  const [hostData, setHostData] = useState({ metrics: null, vps_nodes: [] });
  const [nasData, setNasData] = useState({ quota_mb: 0, used_bytes: 0, files: [] });
  const [obsData, setObsData] = useState({ total: 0, blocked_count: 0, logs: [] });
  const [securityData, setSecurityData] = useState(null);
  const [usersList, setUsersList] = useState([]);
  const [containersData, setContainersData] = useState({ available: false, containers: [] });
  const [mcData, setMcData] = useState(null);
  const [netData, setNetData] = useState(null);

  const clearSession = useCallback(() => {
    localStorage.removeItem("homelab_token");
    setToken("");
    setUser(null);
    setSecurityData(null);
    setUsersList([]);
  }, []);

  const apiFetch = useMemo(
    () => createApiClient(() => tokenRef.current, clearSession),
    [clearSession]
  );

  async function handleLogout() {
    try {
      await apiFetch("/auth/logout/", { method: "POST" });
    } catch {
      // ignore if token already expired
    }
    clearSession();
  }

  const loadAll = useCallback(async () => {
    if (!tokenRef.current) return;
    try {
      const meRes = await apiFetch("/auth/me/");
      if (!meRes.ok) return clearSession();
      const me = await meRes.json();
      setUser(me);

      const isVpsOrAdmin = ["vps", "operator", "admin"].includes(me.role);
      const isNasAllowed = ["user", "nas", "operator", "admin"].includes(me.role);
      const reqs = [
        apiFetch("/agent/approvals/"),
        apiFetch("/observability/"),
      ];
      if (isNasAllowed) reqs.push(apiFetch("/nas/"));
      if (isVpsOrAdmin) {
        reqs.push(apiFetch("/host/"));
        reqs.push(apiFetch("/system/security/"));
        reqs.push(apiFetch("/containers/"));
        reqs.push(apiFetch("/minecraft/"));
        reqs.push(apiFetch("/network/"));
      }
      if (me.role === "admin") reqs.push(apiFetch("/users/"));

      const results = await Promise.all(reqs);
      let idx = 0;
      if (results[idx]?.ok) setApprovals((await results[idx].json()).approvals || []);
      idx++;
      if (results[idx]?.ok) setObsData(await results[idx].json());
      idx++;
      if (isNasAllowed) {
        if (results[idx]?.ok) setNasData(await results[idx].json());
        idx++;
      } else {
        setNasData({ quota_mb: 0, used_bytes: 0, files: [] });
      }
      if (isVpsOrAdmin) {
        if (results[idx]?.ok) setHostData(await results[idx].json());
        idx++;
        if (results[idx]?.ok) setSecurityData(await results[idx].json());
        idx++;
        if (results[idx]?.ok) setContainersData(await results[idx].json());
        idx++;
        if (results[idx]?.ok) setMcData(await results[idx].json());
        idx++;
        if (results[idx]?.ok) setNetData(await results[idx].json());
        idx++;
      }
      if (me.role === "admin" && results[idx]?.ok) {
        setUsersList((await results[idx].json()).users || []);
      }
      setLastSynced(new Date().toLocaleTimeString("vi-VN"));
    } catch {
      // handled in apiFetch
    }
  }, [apiFetch, clearSession]);

  useEffect(() => {
    if (token) loadAll();
  }, [token, loadAll]);

  useEffect(() => {
    if (!token || !autoRefresh) return undefined;
    const id = setInterval(() => loadAll(), 15000);
    return () => clearInterval(id);
  }, [token, autoRefresh, loadAll]);

  async function handleAuthSubmit(e) {
    e.preventDefault();
    setAuthError("");
    const endpoint = authMode === "login" ? "/auth/login/" : "/auth/register/";
    const res = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(authForm),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error || "Xác thực thất bại.");
      return;
    }
    localStorage.setItem("homelab_token", data.token);
    setToken(data.token);
    setUser({ username: data.username, role: data.role, quota_mb: data.quota_mb });
  }

  if (!token || !user) {
    return (
      <div className="auth-shell">
        <form className="auth-card" onSubmit={handleAuthSubmit}>
          <div className="brand-row">
            <div className="brand-mark">HL</div>
            <div>
              <h1>Homelab Ops</h1>
              <p className="muted">Production NAS · VPS · AI Agent Control Panel</p>
            </div>
          </div>

          <div className="auth-tabs">
            <button type="button" className={authMode === "login" ? "active" : ""} onClick={() => setAuthMode("login")}>
              Đăng nhập
            </button>
            <button type="button" className={authMode === "register" ? "active" : ""} onClick={() => setAuthMode("register")}>
              Đăng ký
            </button>
          </div>

          <div className="stack-sm">
            <input
              placeholder="Tên đăng nhập"
              value={authForm.username}
              onChange={(e) => setAuthForm({ ...authForm, username: e.target.value })}
              required
            />
            <input
              type="password"
              placeholder={authMode === "register" ? "Mật khẩu (>= 8 ký tự, chữ + số)" : "Mật khẩu"}
              value={authForm.password}
              onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
              required
            />
            {authError && <div className="pill danger">{authError}</div>}
            <button type="submit">{authMode === "login" ? "Vào Dashboard" : "Tạo tài khoản"}</button>
          </div>
          <p className="muted small top-gap">
            Tài khoản đầu tiên đăng ký trên hệ thống sẽ tự động làm Admin; sau đó đăng ký công khai có thể khóa trong cấu hình Production.
          </p>
        </form>
      </div>
    );
  }

  const pendingCount = approvals.filter((a) => a.status === "pending").length;

  return (
    <div className="app-layout">
      <Sidebar
        activeTab={tab}
        onSelectTab={setTab}
        user={user}
        pendingCount={pendingCount}
        onLogout={handleLogout}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="mobile-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Mở menu">
              ☰
            </button>
            <div>
              <h2>{TAB_TITLES[tab]}</h2>
            </div>
          </div>
          <div className="topbar-right">
            {lastSynced && <span className="muted small hide-sm">Cập nhật: {lastSynced}</span>}
            <label className="checkbox-inline hide-sm">
              <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
              <span>Auto 15s</span>
            </label>
            <span className="pill ok">Online</span>
            <button className="btn-ghost" onClick={loadAll}>Đồng bộ</button>
          </div>
        </header>

        <main className="page-content">
          {tab === "overview" && (
            <OverviewPage
              hostData={hostData}
              nasData={nasData}
              obsData={obsData}
              approvals={approvals}
              securityData={securityData}
              onNavigate={setTab}
            />
          )}
          {tab === "docker" && (
            <DockerPage user={user} containersData={containersData} apiFetch={apiFetch} onRefresh={loadAll} />
          )}
          {tab === "minecraft" && (
            <MinecraftPage user={user} mcData={mcData} apiFetch={apiFetch} onRefresh={loadAll} />
          )}
          {tab === "host" && (
            <HostVpsPage user={user} hostData={hostData} apiFetch={apiFetch} onRefresh={loadAll} />
          )}
          {tab === "nas" && (
            <NasPage nasData={nasData} token={token} apiFetch={apiFetch} onRefresh={loadAll} />
          )}
          {tab === "network" && (
            <NetworkPage user={user} netData={netData} onRefresh={loadAll} />
          )}
          {tab === "users" && (
            <UsersPage user={user} usersList={usersList} apiFetch={apiFetch} onRefresh={loadAll} />
          )}
          {tab === "obs" && <ObservabilityPage obsData={obsData} onRefresh={loadAll} />}
          {tab === "security" && (
            <SecurityUsersPage
              user={user}
              securityData={securityData}
              usersList={usersList}
              apiFetch={apiFetch}
              onRefresh={loadAll}
              onTokenRotated={(newTok) => {
                localStorage.setItem("homelab_token", newTok);
                setToken(newTok);
              }}
            />
          )}
        </main>
      </div>
      <AgentWidget user={user} approvals={approvals} apiFetch={apiFetch} onRefresh={loadAll} />
    </div>
  );
}
