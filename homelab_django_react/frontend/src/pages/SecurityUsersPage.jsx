import { useState } from "react";

export default function SecurityUsersPage({ user, securityData, usersList, apiFetch, onRefresh, onTokenRotated }) {
  const [pwForm, setPwForm] = useState({ old_password: "", new_password: "" });
  const [pwMsg, setPwMsg] = useState("");
  const [newUser, setNewUser] = useState({ username: "", password: "", role: "user", quota_mb: 100 });
  const [userMsg, setUserMsg] = useState("");

  async function handleChangePassword(e) {
    e.preventDefault();
    setPwMsg("");
    const res = await apiFetch("/auth/change-password/", {
      method: "POST",
      body: JSON.stringify(pwForm),
    });
    const data = await res.json();
    if (!res.ok) {
      setPwMsg(data.error || "Không thể đổi mật khẩu.");
      return;
    }
    if (data.token) onTokenRotated(data.token);
    setPwForm({ old_password: "", new_password: "" });
    setPwMsg("Đã đổi mật khẩu và làm mới Token đăng nhập.");
  }

  async function createUser(e) {
    e.preventDefault();
    setUserMsg("");
    const res = await apiFetch("/users/", {
      method: "POST",
      body: JSON.stringify(newUser),
    });
    const data = await res.json();
    if (!res.ok) {
      setUserMsg(data.error || "Lỗi tạo tài khoản.");
      return;
    }
    setNewUser({ username: "", password: "", role: "user", quota_mb: 100 });
    setUserMsg(`Đã tạo tài khoản ${data.username} (${data.role}).`);
    await onRefresh();
  }

  async function updateUser(id, patch) {
    const res = await apiFetch(`/users/${id}/`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      setUserMsg("Đã cập nhật tài khoản.");
      await onRefresh();
    }
  }

  async function deleteUser(id, username) {
    const res = await apiFetch(`/users/${id}/`, { method: "DELETE" });
    if (res.ok) {
      setUserMsg(`Đã xóa tài khoản ${username}.`);
      await onRefresh();
    }
  }

  return (
    <div className="page-stack">
      <div className="grid-2">
        <section className="panel">
          <h3>Đổi mật khẩu & Xoay vòng Token</h3>
          <form onSubmit={handleChangePassword} className="stack-sm">
            <input
              type="password"
              placeholder="Mật khẩu hiện tại"
              value={pwForm.old_password}
              onChange={(e) => setPwForm({ ...pwForm, old_password: e.target.value })}
              required
            />
            <input
              type="password"
              placeholder="Mật khẩu mới (>= 8 ký tự, có chữ + số)"
              value={pwForm.new_password}
              onChange={(e) => setPwForm({ ...pwForm, new_password: e.target.value })}
              required
            />
            <button type="submit">Cập nhật mật khẩu</button>
          </form>
          {pwMsg && <p className="pill ok top-gap">{pwMsg}</p>}
        </section>

        <section className="panel">
          <h3>Kiểm tra cấu hình Bảo mật</h3>
          {securityData?.posture ? (
            <div className="stack-sm">
              <div className="kv-row"><span>Django Debug</span><code>{String(securityData.posture.debug_mode)}</code></div>
              <div className="kv-row"><span>Database Engine</span><code>{securityData.posture.db_engine}</code></div>
              <div className="kv-row"><span>Rate Limiting (Brute-force)</span><code>Enabled (12/min auth)</code></div>
              <div className="kv-row"><span>SSH Policy</span><code>{securityData.posture.ssh_host_key_policy}</code></div>
              <div className="kv-row"><span>NAS Isolation</span><code>{String(securityData.posture.nas_path_isolation)}</code></div>
              <div className="kv-row"><span>Public Registration</span><code>{String(securityData.posture.public_registration)}</code></div>
              <div className="kv-row"><span>Active Tokens</span><code>{securityData.counts?.active_tokens}</code></div>
            </div>
          ) : (
            <p className="muted">Chỉ tài khoản <code>operator</code> hoặc <code>admin</code> mới xem được bảng kiểm tra bảo mật hệ thống.</p>
          )}
        </section>
      </div>

      {user?.role === "admin" && (
        <section className="panel">
          <div className="panel-head">
            <h3>Quản lý Người dùng & Phân quyền RBAC</h3>
            <button className="btn-ghost" onClick={onRefresh}>Làm mới</button>
          </div>

          <form onSubmit={createUser} className="form-inline">
            <input placeholder="Username" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} required />
            <input type="password" placeholder="Mật khẩu (>=8 ký tự)" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} required />
            <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
              <option value="user">user</option>
              <option value="operator">operator</option>
              <option value="admin">admin</option>
            </select>
            <input type="number" className="w-sm" value={newUser.quota_mb} onChange={(e) => setNewUser({ ...newUser, quota_mb: Number(e.target.value) })} />
            <button type="submit">Tạo tài khoản</button>
          </form>
          {userMsg && <p className="muted small top-gap">{userMsg}</p>}

          <div className="table-wrap top-gap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Quota (MB)</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {(usersList || []).map((u) => (
                  <tr key={u.id}>
                    <td>#{u.id}</td>
                    <td><strong>{u.username}</strong></td>
                    <td>
                      <select
                        value={u.role}
                        disabled={u.username === user.username}
                        onChange={(e) => updateUser(u.id, { role: e.target.value })}
                      >
                        <option value="user">user</option>
                        <option value="operator">operator</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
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
                            {u.is_active ? "Khóa" : "Mở khóa"}
                          </button>
                          <button
                            className="btn-danger"
                            onClick={() => deleteUser(u.id, u.username)}
                          >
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
        </section>
      )}
    </div>
  );
}
