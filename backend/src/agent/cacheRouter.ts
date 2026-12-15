import crypto from "node:crypto";

interface MetricsSnapshot {
  cpu_percent: number;
  ram_used_gb: number;
  ram_total_gb: number;
  ram_percent: number;
  disk_free_gb: number;
  disk_percent: number;
}

interface CacheEntry {
  ts: number;
  finalAnswer: string;
  provider: string;
}

const metricsCache: { ts: number; data: MetricsSnapshot | null } = { ts: 0, data: null };
const responseCache = new Map<string, CacheEntry>();

const LIVE_OR_MUTATING_KEYWORDS = [
  "cpu", "ram", "disk", "host", "vps", "nas", "file", "tệp", "quota",
  "restart", "khởi động", "reboot", "docker", "container", "mạng", "network",
  "tài khoản", "user", "phân vùng", "bảo mật", "security", "audit", "metric",
];
const COMPLEX_KEYWORDS = [
  "phân tích", "so sánh", "tại sao", "nguyên nhân", "kế hoạch",
  "chi tiết", "tối ưu", "kiến trúc", "bảo mật", "debug",
];

export function getCachedHostMetrics(fetcher: () => MetricsSnapshot, ttlMs = 5000): MetricsSnapshot {
  const now = Date.now();
  if (metricsCache.data && now - metricsCache.ts < ttlMs) return metricsCache.data;
  const data = fetcher();
  metricsCache.ts = now;
  metricsCache.data = data;
  return data;
}

export function invalidateHostMetricsCache(): void {
  metricsCache.ts = 0;
  metricsCache.data = null;
}

export function isCacheableQuery(prompt: string): boolean {
  const low = String(prompt || "").trim().toLowerCase();
  if (!low) return false;
  return !LIVE_OR_MUTATING_KEYWORDS.some((k) => low.includes(k));
}

function cacheKey(role: string, prompt: string): string {
  const norm = String(prompt || "").trim().toLowerCase().replace(/\s+/g, " ");
  const hash = crypto.createHash("sha256").update(norm).digest("hex").slice(0, 16);
  return `${role}:${hash}`;
}

export function getCachedResponse(role: string, prompt: string, ttlMs = 300000): CacheEntry | null {
  if (!isCacheableQuery(prompt)) return null;
  const key = cacheKey(role, prompt);
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts >= ttlMs) {
    responseCache.delete(key);
    return null;
  }
  return entry;
}

export function setCachedResponse(role: string, prompt: string, finalAnswer: string, providerName: string): void {
  if (!isCacheableQuery(prompt) || !finalAnswer) return;
  if (responseCache.size >= 128) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) responseCache.delete(oldestKey);
  }
  responseCache.set(cacheKey(role, prompt), {
    ts: Date.now(),
    finalAnswer,
    provider: providerName,
  });
}

export function selectModelTier(prompt: string): "fast" | "standard" {
  const low = String(prompt || "").trim().toLowerCase();
  if (low.length <= 80 && !COMPLEX_KEYWORDS.some((k) => low.includes(k))) return "fast";
  return "standard";
}

export function resolveGeminiModelForTier(tier: "fast" | "standard"): string {
  const fastM = process.env.GEMINI_FAST_MODEL || "gemini-3.5-flash-lite";
  const stdM = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  return tier === "fast" ? fastM : stdM;
}
