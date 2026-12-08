import { json, corsHeaders, isForbiddenOrigin } from "./http.js";
import { validateContact } from "./validate.js";
import { checkRateLimit } from "./ratelimit.js";
import { verifyTurnstile } from "./turnstile.js";

const MAX_BODY_BYTES = 10 * 1024;

/** POST /api/contact */
export async function handleContact(request, env, deps = {}) {
  const cors = corsHeaders(request, env);

  if (isForbiddenOrigin(request, env)) {
    return json({ error: "origin_not_allowed" }, 403);
  }

  const ip = request.headers.get("cf-connecting-ip") || "unknown";

  // 1. Rate limit first, so rejected requests stay cheap.
  const rl = await checkRateLimit(env.RATE_LIMIT, ip, {
    max: parseInt(env.RATE_LIMIT_MAX || "5", 10),
    windowSeconds: parseInt(env.RATE_LIMIT_WINDOW_SECONDS || "60", 10),
  });
  if (!rl.allowed) {
    return json({ error: "rate_limited" }, 429, { ...cors, "retry-after": String(rl.retryAfter) });
  }

  // 2. Parse a bounded JSON body.
  const type = request.headers.get("content-type") || "";
  if (!type.toLowerCase().includes("application/json")) {
    return json({ error: "content_type_must_be_json" }, 415, cors);
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: "payload_too_large" }, 413, cors);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_json" }, 400, cors);
  }

  // 3. Honeypot: real users never fill the hidden "website" field. Pretend success, store nothing.
  if (body && typeof body.website === "string" && body.website.trim() !== "") {
    return json({ ok: true }, 201, cors);
  }

  // 4. Validate fields.
  const result = validateContact(body);
  if (!result.ok) return json({ error: "validation_failed", fields: result.errors }, 422, cors);

  // 5. Turnstile.
  const turnstile = await verifyTurnstile(body["cf-turnstile-response"], ip, env, deps.fetch);
  if (!turnstile.ok) {
    if (turnstile.reason === "misconfigured") return json({ error: "server_misconfigured" }, 503, cors);
    return json({ error: "turnstile_failed" }, 403, cors);
  }

  // 6. Store.
  const { name, email, message } = result.value;
  const res = await env.DB.prepare("INSERT INTO submissions (name, email, message) VALUES (?, ?, ?)")
    .bind(name, email, message)
    .run();

  return json({ ok: true, id: res.meta?.last_row_id ?? null }, 201, cors);
}
