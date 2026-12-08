import { json, corsHeaders } from "./http.js";
import { handleContact } from "./contact.js";
import { runDigest } from "./digest.js";

export default {
  /** HTTP entry point. */
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/health" && request.method === "GET") {
      let db = "not-bound";
      if (env.DB) {
        try {
          await env.DB.prepare("SELECT 1").first();
          db = "ok";
        } catch {
          db = "error";
        }
      }
      return json({ status: db === "error" ? "degraded" : "ok", db, version: env.APP_VERSION ?? "dev" }, db === "error" ? 503 : 200);
    }

    if (pathname === "/api/contact") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST, OPTIONS" });
      return handleContact(request, env);
    }

    return json({ error: "not_found" }, 404);
  },

  /** Cron trigger entry point (see [triggers] in wrangler.toml). */
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      runDigest(env).then((r) => console.log("digest result", JSON.stringify(r))),
    );
  },
};
