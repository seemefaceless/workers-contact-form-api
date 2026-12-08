import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRateLimit } from "../src/ratelimit.js";
import { FakeKV } from "./helpers.js";

test("allows up to max requests per window, then blocks", async () => {
  const kv = new FakeKV();
  const opts = { max: 2, windowSeconds: 60, now: 1_000_000 };
  assert.deepEqual((await checkRateLimit(kv, "1.1.1.1", opts)).remaining, 1);
  assert.deepEqual((await checkRateLimit(kv, "1.1.1.1", opts)).remaining, 0);
  const blocked = await checkRateLimit(kv, "1.1.1.1", opts);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfter >= 1 && blocked.retryAfter <= 60);
});

test("a new window resets the counter", async () => {
  const kv = new FakeKV();
  await checkRateLimit(kv, "1.1.1.1", { max: 1, windowSeconds: 60, now: 0 });
  assert.equal((await checkRateLimit(kv, "1.1.1.1", { max: 1, windowSeconds: 60, now: 0 })).allowed, false);
  assert.equal((await checkRateLimit(kv, "1.1.1.1", { max: 1, windowSeconds: 60, now: 61_000 })).allowed, true);
});
