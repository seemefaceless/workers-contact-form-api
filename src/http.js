// Small response helpers shared by the handlers.

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
}

/** CORS headers for an allowed browser origin. Returns {} for same-origin or non-browser callers. */
export function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  if (!origin || !env.ALLOWED_ORIGIN || origin !== env.ALLOWED_ORIGIN) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

/** True when a browser sent an Origin header that is not the allowed one. */
export function isForbiddenOrigin(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return false; // curl, server-to-server
  return !env.ALLOWED_ORIGIN || origin !== env.ALLOWED_ORIGIN;
}
