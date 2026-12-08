// Scheduled job: send a daily summary and delete old submissions.

/**
 * @param {object} env Worker bindings
 * @param {{ fetch?: typeof fetch, now?: number }} deps injectable for tests
 */
export async function runDigest(env, { fetch: fetchImpl = fetch, now = Date.now() } = {}) {
  const since = new Date(now - 24 * 60 * 60 * 1000).toISOString();

  const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM submissions WHERE created_at >= ?")
    .bind(since)
    .first();
  const count = countRow?.n ?? 0;

  const latest = await env.DB.prepare(
    "SELECT name, message FROM submissions WHERE created_at >= ? ORDER BY id DESC LIMIT 5",
  )
    .bind(since)
    .all();

  const lines = [`Contact form digest: ${count} new submission(s) in the last 24 hours.`];
  for (const row of latest.results ?? []) {
    const snippet = row.message.length > 80 ? `${row.message.slice(0, 80)}...` : row.message;
    lines.push(`- ${row.name}: ${snippet}`);
  }
  const text = lines.join("\n");

  let delivered = "logged";
  if (env.DIGEST_WEBHOOK_URL) {
    // "text" works for Slack-compatible webhooks, "content" for Discord-compatible ones.
    const res = await fetchImpl(env.DIGEST_WEBHOOK_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, content: text }),
    });
    delivered = res.ok ? "webhook" : `webhook-failed-${res.status}`;
  } else {
    console.log(text);
  }

  // Retention: delete submissions older than RETENTION_DAYS.
  const days = parseInt(env.RETENTION_DAYS || "90", 10);
  const cutoff = new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
  const del = await env.DB.prepare("DELETE FROM submissions WHERE created_at < ?").bind(cutoff).run();

  return { count, delivered, deleted: del.meta?.changes ?? 0 };
}
