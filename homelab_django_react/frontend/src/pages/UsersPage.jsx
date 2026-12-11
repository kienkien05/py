import { useState } from "react";

const ROLE_DESC = {
  nas: "Chỉ dùng Cloud NAS",
  vps: "Chỉ quản lý VPS / Docker / Minecraft",
  operator: "Cả NAS + VPS (không quản lý Users)",
  admin: "Toàn quyền hệ thống",
  user: "Tài khoản cơ bản",
};

export default function UsersPage({ user, usersList, apiFetch, onRefresh }) {
  const [newUser, setNewUser] = useState({ username: "", password: "", role: "nas", quota_mb: 100 });
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [msg, setMsg] = useState("");

  if (user?.role !== "admin") {
    return (
      <div className="panel">
        <h3>Hạn chế quyền truy cập</h3>
        <p className="muted">Quản lý & cấp phát tài khoản chỉ dành cho quản trị viên (<code>admin</code>).</p>
      </div>
    );
  }

  async function createUser(e) {
    e.preventDefault();
    setMsg("");
    const res = await apiFetch("/users/", {
      method: "POST",
      body: JSON.stringify(newUser),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.error || "Lỗi tạo tài khoản.");
      return;
    }
    setNewUser({ username: "", password: "", role: "nas", quota_mb: 100 });
    setMsg(`Đã cấp tài khoản ${data.username} (role: ${data.role}).`);
    await onRefresh();
  }

  async function updateUser(id, patch) {
    const res = await apiFetch(`/users/${id}/`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      setMsg("Đã cập nhật tài khoản.");
      await onRefresh();
    }
  }

  async function deleteUser(id, username) {
    const res = await apiFetch(`/users/${id}/`, { method: "DELETE" });
    if (res.ok) {
      setMsg(`Đã xóa tài khoản ${username}.`);
      await onRefresh();
    }
  }

  const list = (usersList || []).filter((u) => {
    const matchRole = roleFilter === "all" || u.role === roleFilter;
    const matchQ = !search.trim() || u.username.toLowerCase().includes(search.toLowerCase());
    return matchRole && matchQ;
  });

  return (
    <div className="page-stack">
      <div className="page-header">
        <h1>{(usersList || []).length} Users</h1>
        <p>Admin tạo tài khoản và phân quyền riêng theo nhu cầu dùng Cloud NAS (`nas`) hoặc quản trị VPS (`vps`).</p>
      </div>

      <section className="panel">
        <h3>Cấp tài khoản mới</h3>
        <form onSubmit={createUser} className="form-inline">
          <input
            placeholder="Tên đăng nhập"
            value={newUser.username}
            onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
            required
          />
          <input
            type="password"
            placeholder="Mật khẩu (>=8 ký tự, chữ + số)"
            value={newUser.password}
            onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
            required
          />
          <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
            <option value="nas">nas — Chỉ dùng NAS</option>
            <option value="vps">vps — Chỉ dùng VPS</option>
            <option value="operator">operator — NAS + VPS</option>
            <option value="admin">admin — Toàn quyền</option>
            <option value="user">user — Cơ bản</option>
          </select>
          <input
            type="number"
            className="w-sm"
            min={10}
            value={newUser.quota_mb}
            onChange={(e) => setNewUser({ ...newUser, quota_mb: Number(e.target.value) })}
            title="Quota NAS (MB)"
          />
          <button type="submit">+ Cấp tài khoản</button>
        </form>
        {msg && <p className="pill ok top-gap">{msg}</p>}
      </section>

      <div className="toolbar">
        <input
          className="toolbar-search"
          placeholder="Tìm theo username..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="segmented">
          {["all", "nas", "vps", "operator", "admin", "user"].map((r) => (
            <button key={r} type="button" className={roleFilter === r ? "active" : ""} onClick={() => setRoleFilter(r)}>
              {r === "all" ? "Tất cả" : r}
            </button>
          ))}
        </div>
        <button type="button" className="btn-ghost" onClick={onRefresh}>Làm mới</button>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Username</th>
              <th>Role</th>
              <th>Phạm vi quyền</th>
              <th>Quota NAS (MB)</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {list.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.username}</strong></td>
                <td>
                  <select
                    value={u.role}
                    disabled={u.username === user.username}
                    onChange={(e) => updateUser(u.id, { role: e.target.value })}
                  >
                    <option value="nas">nas</option>
                    <option value="vps">vps</option>
                    <option value="operator">operator</option>
                    <option value="admin">admin</option>
                    <option value="user">user</option>
                  </select>
                </td>
                <td className="muted small">{ROLE_DESC[u.role] || u.role}</td>
                <td>
                  <input
                    type="number"
                    className="w-sm"
                    defaultValue={u.quota_mb}
                    min={10}
                    onBlur={(e) => {
                      const val = Number(e.target.value);
                      if (val >= 10 && val !== u.quota_mb) updateUser(u.id, { quota_mb: val });
                    }}
                  />
                </td>
                <td>
                  <span className={`pill ${u.is_active ? "ok" : "danger"}`}>
                    <span className="status-dot" />
                    {u.is_active ? "Active" : "Locked"}
                  </span>
                </td>
                <td>
                  {u.username !== user.username && (
                    <div className="row-actions">
                      <button
                        className={u.is_active ? "btn-danger" : "btn-ghost"}
                        onClick={() => updateUser(u.id, { is_active: !u.is_active })}
                      >
                        {u.is_active ? "Khóa" : "Mở"}
                      </button>
                      <button className="btn-danger" onClick={() => deleteUser(u.id, u.username)}>
                        Xóa
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
