# workers-contact-form-api

[![CI and deploy](https://github.com/seemefaceless/workers-contact-form-api/actions/workflows/ci.yml/badge.svg)](https://github.com/seemefaceless/workers-contact-form-api/actions/workflows/ci.yml)

A **demo project**: a small contact-form backend on **Cloudflare Workers**. It validates input, blocks bots with a honeypot and **Cloudflare Turnstile**, rate-limits by IP with **Workers KV**, stores submissions in **D1**, and runs a **cron trigger** that sends a daily digest and enforces data retention.

It is written for a made-up site (Saltgrass Studio). There are no real clients, users or numbers in this repo.

## What this shows

| Skill | Where to look |
|---|---|
| Worker with routing, JSON API design, CORS and clear status codes | [`src/index.js`](src/index.js), [`src/contact.js`](src/contact.js) |
| Turnstile server-side verification that fails closed | [`src/turnstile.js`](src/turnstile.js) |
| KV-backed fixed-window rate limiting | [`src/ratelimit.js`](src/ratelimit.js) |
| D1 schema and migrations | [`migrations/`](migrations/) |
| Cron trigger: daily digest and retention | [`src/digest.js`](src/digest.js), `[triggers]` in [`wrangler.toml`](wrangler.toml) |
| Secrets handled as Worker secrets, never in git | [`wrangler.toml`](wrangler.toml), [`.dev.vars.example`](.dev.vars.example) |
| 28 unit tests plus an end-to-end smoke test on the real Workers runtime | [`test/`](test/), [`scripts/smoke.sh`](scripts/smoke.sh) |
| CI with a credential-guarded deploy | [`.github/workflows/ci.yml`](.github/workflows/ci.yml) |
| Example SPF, DKIM and DMARC records for a sending domain | [`docs/dns-email-auth.md`](docs/dns-email-auth.md) |

## Architecture

```mermaid
flowchart TD
  browser[Browser form on the allowed origin] -->|POST /api/contact, JSON| worker[Cloudflare Worker]
  worker --> origin{Origin allowed?}
  origin -- no --> r403[403]
  origin -- yes --> rl[KV: rate limit per IP]
  rl -- over limit --> r429[429 + Retry-After]
  rl --> parse[Parse JSON, 10 KB cap]
  parse --> hp{Honeypot filled?}
  hp -- yes --> fake[201, nothing stored]
  hp -- no --> val[Validate fields]
  val -- invalid --> r422[422 with field errors]
  val --> ts[Turnstile siteverify]
  ts -- fail --> r403b[403]
  ts --> d1[(D1: submissions)]
  d1 --> r201[201 + id]
  cron[Cron trigger, daily 15:00 UTC] --> digest[Digest job]
  digest --> d1
  digest -->|optional| hook[Webhook, Slack/Discord-compatible]
  digest --> ret[Delete rows older than RETENTION_DAYS]
```

## API

### `POST /api/contact`

Request (JSON):

```json
{
  "name": "Ada Example",
  "email": "ada@example.com",
  "message": "Hello, I would like a quote for a small site.",
  "cf-turnstile-response": "<token from the Turnstile widget>",
  "website": ""
}
```

`website` is a hidden honeypot field. Real users leave it empty.

| Status | Meaning |
|---|---|
| `201` | Stored. Body: `{"ok":true,"id":1}` |
| `400` | Invalid JSON |
| `403` | Origin not allowed, or Turnstile failed |
| `413` | Body larger than 10 KB |
| `415` | Content-Type is not `application/json` |
| `422` | Validation failed. Body: `{"error":"validation_failed","fields":{...}}` |
| `429` | Rate limited. `Retry-After` header says how long to wait |
| `503` | Production deployment without a `TURNSTILE_SECRET` (fails closed) |

Field rules: `name` 1-100 characters, `email` valid and up to 254 characters, `message` 10-2000 characters.

### `GET /api/health`

```json
{"status":"ok","db":"ok","version":"1.0.0"}
```

Returns `503` with `"status":"degraded"` if the D1 check fails.

### Browser snippet (Turnstile widget)

```html
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
<form id="contact">
  <input name="name" required>
  <input name="email" type="email" required>
  <textarea name="message" required minlength="10"></textarea>
  <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
  <div class="cf-turnstile" data-sitekey="YOUR_TURNSTILE_SITE_KEY"></div>
  <button>Send</button>
</form>
<script>
  document.getElementById("contact").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const res = await fetch("https://YOUR-WORKER.workers.dev/api/contact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: f.get("name"), email: f.get("email"), message: f.get("message"),
        website: f.get("website"), "cf-turnstile-response": f.get("cf-turnstile-response"),
      }),
    });
    console.log(res.status, await res.json());
  });
</script>
```

## Run it locally (no Cloudflare account needed)

Requires Node 20+ (22 is pinned in `.nvmrc`; the tests use Node's built-in `node:sqlite`, so use 22.13 or newer).

```bash
git clone https://github.com/seemefaceless/workers-contact-form-api.git
cd workers-contact-form-api
npm ci

npm test          # 28 unit tests
npm run smoke     # starts the real Workers runtime locally, with throw-away KV and D1, and calls the API
```

To play with it by hand:

```bash
cp .dev.vars.example .dev.vars              # sets ENVIRONMENT=development so Turnstile can be skipped locally
npm run db:migrate:local
npm run dev                                 # http://localhost:8787

curl -i -X POST http://localhost:8787/api/contact \
  -H 'content-type: application/json' \
  -d '{"name":"Ada Example","email":"ada@example.com","message":"Hello, I would like a quote."}'
```

To try the cron handler locally: `npx wrangler dev --test-scheduled`, then `curl "http://localhost:8787/__scheduled?cron=0+15+*+*+*"`.

Sample output of `npm run smoke` is saved in [`docs/smoke-test-output.txt`](docs/smoke-test-output.txt).

## Deploy to your own Cloudflare account

Nothing in this repo is deployed. Placeholders in `wrangler.toml` must be replaced first.

```bash
npx wrangler login
npx wrangler kv namespace create RATE_LIMIT          # copy the id into wrangler.toml
npx wrangler d1 create contact-form-demo              # copy the database_id into wrangler.toml
npx wrangler d1 migrations apply DB --remote

# Create a Turnstile widget in the dashboard, then store its secret key:
npx wrangler secret put TURNSTILE_SECRET
# Optional digest webhook (Slack- or Discord-compatible incoming webhook):
npx wrangler secret put DIGEST_WEBHOOK_URL

# Set ALLOWED_ORIGIN in wrangler.toml to your site's origin, then:
npx wrangler deploy
```

### Configuration

| Name | Type | Purpose |
|---|---|---|
| `ALLOWED_ORIGIN` | var | The one browser origin allowed to call the API (CORS and Origin check) |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_SECONDS` | var | Requests allowed per IP per window (default 5 per 60 s) |
| `RETENTION_DAYS` | var | Submissions older than this are deleted by the daily job (default 90) |
| `TURNSTILE_SECRET` | secret | Turnstile secret key. **Required in production** |
| `DIGEST_WEBHOOK_URL` | secret | Optional. Without it the digest is only written to the Worker logs |
| `RATE_LIMIT` | KV binding | Rate-limit counters |
| `DB` | D1 binding | Submissions |

### GitHub Actions secrets for automatic deploys

The workflow's deploy job needs these repository secrets. **Until they are set, and while `wrangler.toml` still has placeholder ids, the deploy job skips with a notice and CI stays green.**

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Token with Workers Scripts: Edit, D1: Edit and Workers KV Storage: Edit on the account |
| `CLOUDFLARE_ACCOUNT_ID` | Your Cloudflare account ID |

## Design notes and limits

- **Fail closed.** Without `TURNSTILE_SECRET`, production returns `503` rather than accepting unverified submissions. Only `ENVIRONMENT=development` skips Turnstile.
- **KV rate limiting is best-effort.** KV is eventually consistent, so concurrent requests from many locations can slightly exceed the limit. For strict limits use Durable Objects or Cloudflare's rate limiting rules. KV also enforces a 60-second minimum TTL, which the code respects. Rate-limit keys expire by TTL, so the cron job does not need to clean them up.
- **Privacy.** IP addresses are used only as short-lived rate-limit keys and are never written to D1. The digest includes names and message snippets, so send it only to a destination you trust, or remove the snippets in `src/digest.js`.
- **Free-tier note.** Every request writes a KV counter, and the free plan limits KV writes per day. High-traffic sites should use a different limiter.

## Honest status

- Unit tests (28) pass locally and in CI. The smoke test runs the real Workers runtime (`workerd`) locally with local KV and D1, so the cron handler, bindings and migration are exercised.
- **Not tested against live Cloudflare services:** the real Turnstile siteverify call (it is stubbed in tests), the deploy job, and remote D1/KV. This demo was built without Cloudflare credentials, and nothing was signed up for or paid for.

## License

MIT. See [LICENSE](LICENSE).
