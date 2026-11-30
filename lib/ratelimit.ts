// A small in-memory limiter (one app process). It slows password guessing across many accounts and floods of requests.
const g = globalThis as unknown as { __rl?: Map<string, number[]> };
const hits: Map<string, number[]> = (g.__rl ??= new Map());

/** True when this key has already used up `max` attempts within the window (the attempt is not counted then). */
export function limited(key: string, max: number, windowMs: number, count = true): boolean {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    hits.set(key, arr);
    return true;
  }
  if (!count) return false; // just looking
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return false;
}

/**
 * Who is calling. Only trust the proxy headers (Cloudflare / IIS) when TRUST_PROXY=1 is set, because anyone
 * can fake them when the app is reached directly. Without a proxy all callers share one bucket ("direct").
 */
export function clientKey(headers: Record<string, any> | Headers | undefined): string {
  if (process.env.TRUST_PROXY !== "1" || !headers) return "direct";
  const get = (k: string): string => {
    const v = headers instanceof Headers ? headers.get(k) : headers[k];
    return String(Array.isArray(v) ? v[0] : v ?? "").split(",")[0].trim();
  };
  return get("cf-connecting-ip") || get("x-forwarded-for") || "unknown";
}
