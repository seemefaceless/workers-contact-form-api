# DNS and email authentication: example records

The daily digest in this project can be delivered by email (for example through a webhook-to-email tool). Any domain that sends mail should publish **SPF**, **DKIM** and **DMARC** records so receiving servers can verify the mail is genuine.

> **These records are documentation examples only.** They use the reserved example domain `saltgrass.example` and made-up values. Nothing here is live, and the DKIM key is a placeholder. Never copy a DKIM public key from an example. Your email provider generates the real one.

Replace `saltgrass.example` with your domain and use the values your email provider gives you.

## SPF: who may send for the domain

| Type | Name | Value |
|---|---|---|
| TXT | `saltgrass.example` | `v=spf1 include:_spf.mail-provider.example -all` |

- Only **one** SPF record may exist per domain. Merge providers into a single record with several `include:` terms.
- `-all` rejects everything not listed. Use `~all` (soft fail) while testing.
- SPF is limited to 10 DNS lookups. Each `include:` counts.

## DKIM: a signature the receiver can check

| Type | Name | Value |
|---|---|---|
| TXT (or CNAME, per provider) | `selector1._domainkey.saltgrass.example` | `v=DKIM1; k=rsa; p=PLACEHOLDER_PUBLIC_KEY_FROM_YOUR_PROVIDER` |

- The selector name (`selector1`) and the value both come from your email provider.
- Many providers ask for a `CNAME` instead of a `TXT` so they can rotate keys for you.

## DMARC: what to do when SPF or DKIM fails, and where to send reports

Start in monitoring mode:

| Type | Name | Value |
|---|---|---|
| TXT | `_dmarc.saltgrass.example` | `v=DMARC1; p=none; rua=mailto:dmarc-reports@saltgrass.example; adkim=s; aspf=s` |

Tighten gradually once reports show that all legitimate mail passes:

1. `p=none`: monitor only (weeks).
2. `p=quarantine; pct=25`, then 50, then 100.
3. `p=reject` when confident.

Jumping straight to `reject` can block legitimate mail from a service you forgot about.

## Checking the records

```bash
dig +short TXT saltgrass.example
dig +short TXT _dmarc.saltgrass.example
dig +short TXT selector1._domainkey.saltgrass.example
```

Then send a test message to a mailbox you control and read the original headers. You are looking for `spf=pass`, `dkim=pass` and `dmarc=pass`.

## Cloudflare DNS notes
- In Cloudflare DNS, `TXT` values are entered without surrounding quotes.
- Records for mail (`MX`, `TXT`, DKIM `CNAME`) must be **DNS only** (grey cloud). Cloudflare cannot proxy mail traffic.
