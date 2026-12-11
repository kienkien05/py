import { useState } from "react";
import { API_BASE } from "../api/client";

export default function NasPage({ nasData, token, apiFetch, onRefresh }) {
  const [nasNote, setNasNote] = useState({ filename: "note.txt", content: "" });
  const [statusMsg, setStatusMsg] = useState("");

  const usedMb = ((nasData.used_bytes || 0) / (1024 * 1024)).toFixed(2);
  const quotaPct = nasData.quota_mb ? Math.min(100, Math.round(((nasData.used_bytes || 0) / (nasData.quota_mb * 1024 * 1024)) * 100)) : 0;

  async function saveNasNote(e) {
    e.preventDefault();
    setStatusMsg("");
    const res = await apiFetch("/nas/upload/", {
      method: "POST",
      body: JSON.stringify(nasNote),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.error || "Lỗi lưu tệp.");
      return;
    }
    setStatusMsg(`Đã lưu ${data.filename} (${data.bytes} bytes).`);
    setNasNote({ ...nasNote, content: "" });
    await onRefresh();
  }

  async function uploadNasFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusMsg("");
    const fd = new FormData();
    fd.append("file", file);
    const res = await apiFetch("/nas/upload/", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.error || "Lỗi upload tệp.");
    } else {
      setStatusMsg(`Đã tải lên ${data.filename} (${data.bytes} bytes).`);
      await onRefresh();
    }
    e.target.value = "";
  }

  async function deleteNasFile(filename) {
    const res = await apiFetch(`/nas/delete/${encodeURIComponent(filename)}/`, { method: "DELETE" });
    if (res.ok) {
      setStatusMsg(`Đã xóa ${filename}.`);
      await onRefresh();
    }
  }

  async function downloadNasFile(filename) {
    const res = await fetch(`${API_BASE}/nas/download/${encodeURIComponent(filename)}/`, {
      headers: { Authorization: `Token ${token}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page-stack">
      <section className="panel">
        <div className="panel-head">
          <h3>Dung lượng Cloud NAS</h3>
          <strong>{usedMb} MB / {nasData.quota_mb} MB ({quotaPct}%)</strong>
        </div>
        <div className="progress-track">
          <div className={`progress-fill ${quotaPct > 85 ? "danger" : quotaPct > 65 ? "warn" : "ok"}`} style={{ width: `${quotaPct}%` }} />
        </div>
        <p className="muted small top-gap">Mỗi user được cô lập thư mục riêng và chống path traversal (`resolve_user_nas_path`).</p>
      </section>

      <div className="grid-2">
        <section className="panel">
          <h3>Tải tệp hoặc Tạo ghi chú</h3>
          <div className="upload-box">
            <label className="upload-label">
              <span>Chọn tệp từ máy để upload lên NAS</span>
              <input type="file" onChange={uploadNasFile} />
            </label>
          </div>

          <form onSubmit={saveNasNote} className="stack-sm top-gap">
            <input
              placeholder="Tên tệp (vd: config.txt)"
              value={nasNote.filename}
              onChange={(e) => setNasNote({ ...nasNote, filename: e.target.value })}
              required
            />
            <textarea
              rows={4}
              placeholder="Nội dung ghi chú..."
              value={nasNote.content}
              onChange={(e) => setNasNote({ ...nasNote, content: e.target.value })}
            />
            <button type="submit">Lưu tệp vào NAS</button>
          </form>
          {statusMsg && <p className="pill ok top-gap">{statusMsg}</p>}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3>Tệp trong thư mục của bạn ({nasData.files?.length || 0})</h3>
            <button className="btn-ghost" onClick={onRefresh}>Làm mới</button>
          </div>
          {!nasData.files?.length ? (
            <p className="muted">Chưa có tệp nào trong kho NAS cá nhân.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tên tệp</th>
                    <th>Kích thước</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {nasData.files.map((f) => (
                    <tr key={f.name}>
                      <td><code>{f.name}</code></td>
                      <td>{f.bytes} B</td>
                      <td className="row-actions">
                        <button className="btn-ghost" onClick={() => downloadNasFile(f.name)}>Tải</button>
                        <button className="btn-danger" onClick={() => deleteNasFile(f.name)}>Xóa</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
