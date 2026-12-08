#!/usr/bin/env bash
# End-to-end smoke test against the real Workers runtime (workerd) running locally.
# Uses local, throw-away KV and D1 state. No Cloudflare account or credentials are needed.
set -euo pipefail

PORT="${PORT:-8787}"
STATE=".wrangler/smoke-state"
LOG="$(mktemp)"
BASE="http://127.0.0.1:${PORT}"
export WRANGLER_SEND_METRICS=false

if curl -fsS "$BASE/api/health" >/dev/null 2>&1; then
  echo "Something is already listening on port ${PORT}. Stop it or set PORT=<other>."; exit 1
fi

rm -rf "$STATE"
npx wrangler d1 migrations apply DB --local --persist-to "$STATE" >/dev/null

# setsid puts wrangler and workerd in their own process group so cleanup can stop both.
setsid npx wrangler dev --local --port "$PORT" --persist-to "$STATE" --test-scheduled \
  --var ENVIRONMENT:development --var "ALLOWED_ORIGIN:${BASE}" --var RATE_LIMIT_MAX:3 >"$LOG" 2>&1 &
PID=$!
trap 'kill -- -$PID 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS "$BASE/api/health" >/dev/null || { echo "Worker did not start. Log:"; cat "$LOG"; exit 1; }

fail() { echo "FAIL: $1"; echo "--- worker log ---"; cat "$LOG"; exit 1; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
post() { curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/contact" -H 'content-type: application/json' -H "cf-connecting-ip: ${IP:-203.0.113.7}" -d "$1"; }

echo "GET /api/health"
curl -fsS "$BASE/api/health"; echo
[ "$(status "$BASE/api/health")" = 200 ] || fail "health"

echo "POST /api/contact (valid)"
[ "$(post '{"name":"Ada Example","email":"ada@example.com","message":"Hello, I would like a quote for a small site."}')" = 201 ] || fail "valid submission"

echo "POST /api/contact (invalid)"
[ "$(post '{"name":"","email":"nope","message":"short"}')" = 422 ] || fail "validation"

echo "POST /api/contact (honeypot)"
[ "$(post '{"name":"Bot","email":"bot@example.com","message":"Buy cheap things now please","website":"http://spam.example"}')" = 201 ] || fail "honeypot"

echo "POST /api/contact (rate limit: 3rd allowed, 4th blocked for the same IP)"
IP=198.51.100.50
for expected in 201 201 201 429; do
  got="$(post '{"name":"Rate Test","email":"rate@example.com","message":"Testing the rate limiter."}')"
  [ "$got" = "$expected" ] || fail "rate limit: expected $expected got $got"
  echo "  -> $got"
done

echo "Wrong origin is rejected"
[ "$(status -X POST "$BASE/api/contact" -H 'origin: https://evil.example' -H 'content-type: application/json' -d '{}')" = 403 ] || fail "origin"

echo "Unknown path"
[ "$(status "$BASE/nope")" = 404 ] || fail "404"

echo "Trigger the cron handler"
[ "$(status "$BASE/__scheduled?cron=0+15+*+*+*")" = 200 ] || fail "scheduled"
for _ in $(seq 1 15); do
  grep -q "Contact form digest: 4 new submission(s)" "$LOG" && break
  sleep 1
done
grep -q "Contact form digest: 4 new submission(s)" "$LOG" || fail "digest log line not found"
grep "Contact form digest" "$LOG" | head -1

echo
echo "Smoke test passed."
