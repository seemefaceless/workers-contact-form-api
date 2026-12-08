import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { runDigest } from "../src/digest.js";
import { makeEnv } from "./helpers.js";

const NOW = Date.parse("2026-12-08T15:00:00Z");
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const DAY = 24 * 60 * 60 * 1000;

function seed(env) {
  const ins = env.DB.raw.prepare("INSERT INTO submissions (created_at, name, email, message) VALUES (?, ?, ?, ?)");
  ins.run(iso(1 * 60 * 60 * 1000), "Recent One", "a@example.com", "A recent message that is long enough to be shortened in the digest because it keeps going and going.");
  ins.run(iso(5 * 60 * 60 * 1000), "Recent Two", "b@example.com", "Another recent message.");
  ins.run(iso(3 * DAY), "Older", "c@example.com", "Three days old, outside the digest window but inside retention.");
  ins.run(iso(100 * DAY), "Expired", "d@example.com", "Past the 90 day retention window.");
}

test("digest counts the last 24h, posts to the webhook and applies retention", async () => {
  const env = makeEnv({ DIGEST_WEBHOOK_URL: "https://hooks.example/abc" });
  seed(env);
  const calls = [];
  const fakeFetch = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response("ok"); };

  const result = await runDigest(env, { fetch: fakeFetch, now: NOW });

  assert.deepEqual(result, { count: 2, delivered: "webhook", deleted: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://hooks.example/abc");
  assert.match(calls[0].body.text, /2 new submission\(s\)/);
  assert.match(calls[0].body.text, /Recent One: A recent message.*\.\.\./s);
  assert.equal(calls[0].body.text, calls[0].body.content);
  const remaining = env.DB.raw.prepare("SELECT name FROM submissions ORDER BY id").all().map((r) => r.name);
  assert.deepEqual(remaining, ["Recent One", "Recent Two", "Older"]);
});

test("digest logs instead of posting when no webhook is configured", async () => {
  const env = makeEnv();
  seed(env);
  const original = console.log;
  const logged = [];
  console.log = (...a) => logged.push(a.join(" "));
  try {
    const result = await runDigest(env, { now: NOW });
    assert.equal(result.delivered, "logged");
  } finally {
    console.log = original;
  }
  assert.match(logged.join("\n"), /2 new submission/);
});

test("a failing webhook is reported but retention still runs", async () => {
  const env = makeEnv({ DIGEST_WEBHOOK_URL: "https://hooks.example/abc" });
  seed(env);
  const result = await runDigest(env, { fetch: async () => new Response("no", { status: 500 }), now: NOW });
  assert.equal(result.delivered, "webhook-failed-500");
  assert.equal(result.deleted, 1);
});

test("scheduled() hands the digest to ctx.waitUntil", async () => {
  const env = makeEnv();
  const original = console.log;
  console.log = () => {};
  let pending;
  try {
    await worker.scheduled({}, env, { waitUntil: (p) => { pending = p; } });
    await pending;
  } finally {
    console.log = original;
  }
  assert.ok(pending instanceof Promise);
});
