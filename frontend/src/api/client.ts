export const API_BASE = "/api";

export function createApiClient(getToken: () => string, onUnauthorized?: () => void) {
  return async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
    const token = getToken();
    const headers: Record<string, string> = {
      ...((options.headers as Record<string, string>) || {}),
    };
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
