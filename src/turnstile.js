// Cloudflare Turnstile server-side verification.
// Docs: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * @returns {Promise<{ ok: boolean, skipped?: boolean, reason?: string }>}
 */
export async function verifyTurnstile(token, ip, env, fetchImpl = fetch) {
  if (!env.TURNSTILE_SECRET) {
    // Fail closed in production. Only skip when explicitly running in development.
    if (env.ENVIRONMENT === "development") return { ok: true, skipped: true };
    return { ok: false, reason: "misconfigured" };
  }
  if (!token || typeof token !== "string") return { ok: false, reason: "missing-token" };

  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip && ip !== "unknown") form.append("remoteip", ip);

  try {
    const res = await fetchImpl(VERIFY_URL, { method: "POST", body: form });
    const data = await res.json();
    return data.success ? { ok: true } : { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}
