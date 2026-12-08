// Test doubles: an in-memory KV and a D1-like wrapper over Node's built-in SQLite,
// so the real migration SQL runs in the tests.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export class FakeKV {
  constructor() { this.store = new Map(); this.puts = []; }
  async get(key) { return this.store.get(key) ?? null; }
  async put(key, value, opts) { this.store.set(key, value); this.puts.push({ key, opts }); }
}

export function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_create_submissions.sql", import.meta.url), "utf8"));
  return {
    raw: db,
    prepare(sql) {
      const stmt = db.prepare(sql);
      let params = [];
      return {
        bind(...p) { params = p; return this; },
        async run() {
          const r = stmt.run(...params);
          return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
        },
        async first() { return stmt.get(...params) ?? null; },
        async all() { return { results: stmt.all(...params) }; },
      };
    },
  };
}

export function makeEnv(overrides = {}) {
  return {
    ENVIRONMENT: "development",
    ALLOWED_ORIGIN: "https://site.example",
    RATE_LIMIT_MAX: "3",
    RATE_LIMIT_WINDOW_SECONDS: "60",
    RETENTION_DAYS: "90",
    APP_VERSION: "test",
    RATE_LIMIT: new FakeKV(),
    DB: makeD1(),
    ...overrides,
  };
}

export function contactRequest(body, { headers = {}, method = "POST", raw } = {}) {
  return new Request("https://api.example/api/contact", {
    method,
    headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7", ...headers },
    body: raw ?? JSON.stringify(body),
  });
}

export const validBody = {
  name: "Ada Example",
  email: "ada@example.com",
  message: "Hello, I would like a quote for a small site.",
};
