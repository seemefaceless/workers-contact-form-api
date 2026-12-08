import { test } from "node:test";
import assert from "node:assert/strict";
import { validateContact } from "../src/validate.js";

test("accepts and trims valid input", () => {
  const r = validateContact({ name: "  Ada ", email: " ada@example.com ", message: "  Ten chars at least.  " });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { name: "Ada", email: "ada@example.com", message: "Ten chars at least." });
});

test("rejects non-object bodies", () => {
  for (const bad of [null, "text", 42, [], undefined]) assert.equal(validateContact(bad).ok, false);
});

test("rejects bad emails and wrong types", () => {
  for (const email of ["a", "a@b", "a b@example.com", 5, null]) {
    assert.ok(validateContact({ name: "A", email, message: "long enough message" }).errors?.email, String(email));
  }
});

test("enforces length limits", () => {
  assert.ok(validateContact({ name: "x".repeat(101), email: "a@example.com", message: "long enough message" }).errors.name);
  assert.ok(validateContact({ name: "A", email: "a@example.com", message: "x".repeat(2001) }).errors.message);
});
