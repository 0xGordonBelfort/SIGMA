// Rate limiter (audit H5). Fallback path runs offline; the Upstash path runs only when env is set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rateLimit, __resetRateLimitForTests } from "../../src/lib/rateLimit";
test("in-memory fallback when Upstash env missing: async, same shape", async () => {
  delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.UPSTASH_REDIS_REST_TOKEN;
  __resetRateLimitForTests();
  const k = `t:${Date.now()}`;
  assert.deepEqual(await rateLimit(k, { max: 2, windowMs: 60_000 }), { ok: true });
  assert.deepEqual(await rateLimit(k, { max: 2, windowMs: 60_000 }), { ok: true });
  const d = await rateLimit(k, { max: 2, windowMs: 60_000 });
  assert.equal(d.ok, false); if (!d.ok) assert.ok(d.retryAfterMs > 0);
});
test("shared store enforces across 'instances'", { skip: !process.env.UPSTASH_REDIS_REST_URL }, async () => {
  __resetRateLimitForTests();
  const k = `t:shared:${Date.now()}`;
  await rateLimit(k, { max: 1, windowMs: 60_000 });
  __resetRateLimitForTests(); // simulates a second instance (fresh module state)
  const d = await rateLimit(k, { max: 1, windowMs: 60_000 });
  assert.equal(d.ok, false);
});
