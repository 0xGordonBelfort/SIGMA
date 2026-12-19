// Rate limiter (H5). The fallback path runs offline; the real-store path runs
// only when the store's URL and token are set, and then it asks that store.
// Run: npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { rateLimit, __resetRateLimitForTests } from "../../src/lib/rateLimit";

// The store's variables as they were when this file loaded. The first test
// takes them away to reach the fallback and has to put them back: the second
// test is the one meant for the real store.
// (The limiter reads each value under two names; all four are handled here.)
const storeVars = ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"] as const;
const atLoad = storeVars.map((name) => process.env[name]);
const [url, token, otherUrl, otherToken] = atLoad.map((value) => Boolean(value?.trim()));
const storeIsSet = (url || otherUrl) && (token || otherToken);
function setStoreVars(values: readonly (string | undefined)[]): void {
  storeVars.forEach((name, i) => {
    if (values[i] === undefined) delete process.env[name];
    else process.env[name] = values[i];
  });
}
// The Anchor suite's mocha glob (tests/**/*.ts) loads this file into its own
// process. The real store is only ever asked when the file is run on its own.
const underMocha = typeof (globalThis as { describe?: unknown }).describe === "function";

test("in-memory fallback when Upstash env missing: async, same shape", async () => {
  setStoreVars(storeVars.map(() => undefined));
  __resetRateLimitForTests();
  try {
    const k = `t:${Date.now()}`;
    assert.deepEqual(await rateLimit(k, { max: 2, windowMs: 60_000 }), { ok: true });
    assert.deepEqual(await rateLimit(k, { max: 2, windowMs: 60_000 }), { ok: true });
    const d = await rateLimit(k, { max: 2, windowMs: 60_000 });
    assert.equal(d.ok, false); if (!d.ok) assert.ok(d.retryAfterMs > 0);
  } finally {
    setStoreVars(atLoad);
    __resetRateLimitForTests();
  }
});

const skipRealStore = underMocha
  ? "not from inside the Anchor suite"
  : !storeIsSet && `needs ${storeVars[0]} and ${storeVars[1]}`;
test("shared store enforces across 'instances'", { skip: skipRealStore }, async () => {
  setStoreVars(atLoad);
  // One window a day long: the two calls cannot fall either side of its edge.
  // Each run leaves one counter in the store; it expires by itself two days on.
  const opts = { max: 1, windowMs: 86_400_000 };
  const said: string[] = [];
  const realInfo = console.info;
  console.info = (...args: unknown[]) => void said.push(args.map(String).join(" "));
  try {
    __resetRateLimitForTests();
    const k = `t:shared:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    assert.deepEqual(await rateLimit(k, opts), { ok: true });
    assert.equal(
      said.filter((line) => line.includes("shared store answered")).length,
      1,
      "the store did not answer: this call was counted in memory (the limiter logs why)"
    );
    __resetRateLimitForTests(); // simulates a second instance (fresh module state)
    const d = await rateLimit(k, opts);
    assert.equal(d.ok, false, "a second instance must refuse the second event: the count is in the store");
  } finally {
    console.info = realInfo;
    __resetRateLimitForTests();
  }
});
