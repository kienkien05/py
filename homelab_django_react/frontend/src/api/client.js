export const API_BASE = "/api";

export function createApiClient(getToken, onUnauthorized) {
  return async function apiFetch(path, options = {}) {
    const token = getToken();
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Token ${token}`;
    if (!(options.body instanceof FormData) && options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    if (res.status === 401) {
      onUnauthorized?.();
      throw new Error("Phiên đăng nhập đã hết hạn.");
    }
    return res;
  };
}
