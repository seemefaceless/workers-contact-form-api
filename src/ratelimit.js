// Fixed-window rate limiter backed by Workers KV.
//
// KV is eventually consistent, so this is a best-effort brake against bursts and
// simple abuse, not an exact counter. For strict limits use Durable Objects or
// Cloudflare's rate limiting rules. Keys expire on their own (TTL), so no cleanup job is needed.

/**
 * @param {{ get(key: string): Promise<string|null>, put(key: string, value: string, opts?: object): Promise<void> }} kv
 * @param {string} ip
 * @param {{ max: number, windowSeconds: number, now?: number }} opts
 */
export async function checkRateLimit(kv, ip, { max, windowSeconds, now = Date.now() }) {
  const windowId = Math.floor(now / 1000 / windowSeconds);
  const key = `rl:${ip}:${windowId}`;
  const current = parseInt((await kv.get(key)) ?? "0", 10) || 0;
  const retryAfter = windowSeconds - (Math.floor(now / 1000) % windowSeconds);

  if (current >= max) return { allowed: false, remaining: 0, retryAfter };

  // KV requires expirationTtl >= 60 seconds.
  await kv.put(key, String(current + 1), { expirationTtl: Math.max(60, windowSeconds * 2) });
  return { allowed: true, remaining: max - current - 1, retryAfter };
}
