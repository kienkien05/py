export default function Toast({ toast, onDismiss }) {
  if (!toast) return null;
  return (
    <div className={`toast toast-${toast.type || "ok"}`} role="status">
      <span>{toast.message}</span>
      <button className="toast-close" onClick={onDismiss} aria-label="Đóng thông báo">
        ✕
      </button>
    </div>
  );
}
