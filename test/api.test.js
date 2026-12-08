import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { handleContact } from "../src/contact.js";
import { makeEnv, contactRequest, validBody } from "./helpers.js";

const call = (req, env) => worker.fetch(req, env);
const count = (env) => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM submissions").get().n;

test("GET /api/health reports ok and the database status", async () => {
  const res = await call(new Request("https://api.example/api/health"), makeEnv());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "ok", db: "ok", version: "test" });
});

test("unknown paths return 404 JSON", async () => {
  const res = await call(new Request("https://api.example/nope"), makeEnv());
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "not_found");
});

test("GET /api/contact is 405 with an Allow header", async () => {
  const res = await call(new Request("https://api.example/api/contact"), makeEnv());
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "POST, OPTIONS");
});

test("valid submission is stored and returns 201 with an id", async () => {
  const env = makeEnv();
  const res = await call(contactRequest(validBody), env);
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.id, 1);
  const row = env.DB.raw.prepare("SELECT * FROM submissions").get();
  assert.equal(row.email, "ada@example.com");
  assert.match(row.created_at, /^\d{4}-\d{2}-\d{2}T/);
});

test("invalid fields return 422 with per-field errors and store nothing", async () => {
  const env = makeEnv();
  const res = await call(contactRequest({ name: "", email: "not-an-email", message: "short" }), env);
  assert.equal(res.status, 422);
  const data = await res.json();
  assert.deepEqual(Object.keys(data.fields).sort(), ["email", "message", "name"]);
  assert.equal(count(env), 0);
});

test("honeypot submissions look successful but are not stored", async () => {
  const env = makeEnv();
  const res = await call(contactRequest({ ...validBody, website: "http://spam.example" }), env);
  assert.equal(res.status, 201);
  assert.equal(count(env), 0);
});

test("non-JSON content type is rejected with 415", async () => {
  const res = await call(contactRequest(null, { headers: { "content-type": "text/plain" }, raw: "hi" }), makeEnv());
  assert.equal(res.status, 415);
});

test("malformed JSON is rejected with 400", async () => {
  const res = await call(contactRequest(null, { raw: "{not json" }), makeEnv());
  assert.equal(res.status, 400);
});

test("oversized bodies are rejected with 413", async () => {
  const res = await call(contactRequest({ ...validBody, message: "x".repeat(20000) }), makeEnv());
  assert.equal(res.status, 413);
});

test("rate limit returns 429 with Retry-After after the configured maximum", async () => {
  const env = makeEnv(); // max 3 per window
  for (let i = 0; i < 3; i++) assert.equal((await call(contactRequest(validBody), env)).status, 201);
  const res = await call(contactRequest(validBody), env);
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get("retry-after")) > 0);
  assert.equal(count(env), 3);
});

test("rate limit is tracked per IP", async () => {
  const env = makeEnv({ RATE_LIMIT_MAX: "1" });
  assert.equal((await call(contactRequest(validBody), env)).status, 201);
  assert.equal((await call(contactRequest(validBody), env)).status, 429);
  const other = contactRequest(validBody, { headers: { "cf-connecting-ip": "198.51.100.9" } });
  assert.equal((await call(other, env)).status, 201);
});

test("KV keys always get a TTL of at least 60 seconds", async () => {
  const env = makeEnv();
  await call(contactRequest(validBody), env);
  assert.ok(env.RATE_LIMIT.puts[0].opts.expirationTtl >= 60);
});

test("a disallowed browser Origin is rejected with 403", async () => {
  const res = await call(contactRequest(validBody, { headers: { origin: "https://evil.example" } }), makeEnv());
  assert.equal(res.status, 403);
});

test("the allowed Origin gets CORS headers, and preflight works", async () => {
  const env = makeEnv();
  const ok = await call(contactRequest(validBody, { headers: { origin: "https://site.example" } }), env);
  assert.equal(ok.status, 201);
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://site.example");
  const preflight = await call(
    new Request("https://api.example/api/contact", { method: "OPTIONS", headers: { origin: "https://site.example" } }),
    env,
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://site.example");
});

test("Turnstile: production without a secret fails closed (503)", async () => {
  const env = makeEnv({ ENVIRONMENT: "production" });
  const res = await call(contactRequest(validBody), env);
  assert.equal(res.status, 503);
  assert.equal(((await res.json()).error), "server_misconfigured");
});

test("Turnstile: a secret is set but the token is missing -> 403", async () => {
  const env = makeEnv({ ENVIRONMENT: "production", TURNSTILE_SECRET: "test-secret" });
  const res = await call(contactRequest(validBody), env);
  assert.equal(res.status, 403);
});

test("Turnstile: verification succeeds -> stored; fails -> 403", async () => {
  const env = makeEnv({ ENVIRONMENT: "production", TURNSTILE_SECRET: "test-secret" });
  const seen = [];
  const good = async (url, init) => { seen.push({ url, secret: init.body.get("secret"), response: init.body.get("response"), remoteip: init.body.get("remoteip") }); return Response.json({ success: true }); };
  const bad = async () => Response.json({ success: false, "error-codes": ["invalid-input-response"] });

  const body = { ...validBody, "cf-turnstile-response": "token-123" };
  const ok = await handleContact(contactRequest(body), env, { fetch: good });
  assert.equal(ok.status, 201);
  assert.equal(seen[0].url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.equal(seen[0].response, "token-123");
  assert.equal(seen[0].remoteip, "203.0.113.7");

  const denied = await handleContact(contactRequest(body), env, { fetch: bad });
  assert.equal(denied.status, 403);
  assert.equal(count(env), 1);
});

test("Turnstile: unreachable siteverify fails closed", async () => {
  const env = makeEnv({ ENVIRONMENT: "production", TURNSTILE_SECRET: "test-secret" });
  const boom = async () => { throw new Error("network"); };
  const res = await handleContact(contactRequest({ ...validBody, "cf-turnstile-response": "t" }), env, { fetch: boom });
  assert.equal(res.status, 403);
});
