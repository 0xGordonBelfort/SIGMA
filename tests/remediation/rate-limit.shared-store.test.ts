// H5: the shared-store path of the rate limiter, exercised offline.
//
// The store here is a stand-in for globalThis.fetch that answers the one
// script the limiter runs, the way the REST endpoint would. No request leaves
// the process: the stand-in stays in place for the life of this file's
// process, the host is under the reserved .invalid TLD, and each test asserts
// the stand-in is what got called.
// Run: npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { rateLimit, __resetRateLimitForTests } from "../../src/lib/rateLimit";

const storeUrl = "https://shared-store.invalid";
const dayMs = 86_400_000; // one window this long: a test cannot straddle its edge
const libraryDefaultTimeoutMs = 5_000; // what the limiter would wait without its own timeout
const refusedBoundMs = 300; // a refused connection: one 50 ms pause and a second try, far under the 1 s timeout

type Seen = { url: string; aborted: () => boolean };
type Script = (commands: unknown[][]) => unknown[];
type Store = Script | "hang" | "refuse" | { status: number; body: unknown };

/** Counts the way the limiter's sliding-window script does. One per "database". */
function slidingWindowStore(): Script {
  const counts = new Map<string, number>();
  return (commands) =>
    commands.map((cmd) => {
      const [name, , numKeys, ...rest] = cmd as [string, string, number | string, ...unknown[]];
      assert.match(name, /^evalsha$|^eval$/i);
      const keys = rest.slice(0, Number(numKeys)) as string[];
      const [tokens, now, windowSize, incrementBy] = rest.slice(Number(numKeys)).map(Number);
      const current = counts.get(keys[0]) ?? 0;
      const previous = Math.floor((1 - (now % windowSize) / windowSize) * (counts.get(keys[1]) ?? 0));
      if (previous + current >= tokens) return { result: [-1, tokens] };
      counts.set(keys[0], current + incrementBy);
      return { result: [tokens - (current + incrementBy + previous), tokens] };
    });
}

let store: Store = "refuse";
let seen: Seen[] = [];

const standInFetch = (async (input: unknown, init?: RequestInit) => {
  const signal = init?.signal;
  if (signal?.aborted) throw signal.reason; // as fetch does: nothing is sent
  const url = String(input);
  assert.ok(url.startsWith(storeUrl), `unexpected request to ${url}`);
  seen.push({ url, aborted: () => signal?.aborted === true });
  if (store === "refuse") throw new TypeError("fetch failed");
  if (store === "hang") {
    return new Promise<Response>((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }
  if (typeof store !== "function") {
    return new Response(JSON.stringify(store.body), { status: store.status });
  }
  const body = JSON.parse(String(init?.body)) as unknown[];
  const pipelined = Array.isArray(body[0]);
  const results = store((pipelined ? body : [body]) as unknown[][]);
  return new Response(JSON.stringify(pipelined ? results : results[0]), { status: 200 });
}) as typeof fetch;

/** Point the limiter at the stand-in store for the length of `run`. */
async function withStore(next: Store, run: (seen: Seen[], errors: unknown[][]) => Promise<void>): Promise<void> {
  const errors: unknown[][] = [];
  const realError = console.error;
  const realWarn = console.warn;
  store = next;
  seen = [];
  console.error = (...args: unknown[]) => void errors.push(args);
  console.warn = () => {};
  process.env.UPSTASH_REDIS_REST_URL = storeUrl;
  process.env.UPSTASH_REDIS_REST_TOKEN = "__UPSTASH_TEST_TOKEN__";
  __resetRateLimitForTests();
  try {
    await run(seen, errors);
  } finally {
    console.error = realError;
    console.warn = realWarn;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    __resetRateLimitForTests();
  }
}

// This file replaces globalThis.fetch. The Anchor suite's mocha glob
// (tests/**/*.ts) loads every file under tests/ into its own process, where
// that would reach the validator client, so under mocha this file replaces
// nothing and declares nothing.
const underMocha = typeof (globalThis as { describe?: unknown }).describe === "function";

if (!underMocha) {
  globalThis.fetch = standInFetch;

  test("shared store: one count across instances, denial carries retryAfterMs", async () => {
    await withStore(slidingWindowStore(), async (seen) => {
      const key = `t:shared:${Date.now()}`;
      const opts = { max: 2, windowMs: dayMs };
      assert.deepEqual(await rateLimit(key, opts), { ok: true });
      __resetRateLimitForTests(); // a second instance: fresh module state, same store
      assert.deepEqual(await rateLimit(key, opts), { ok: true });
      __resetRateLimitForTests(); // a third
      const denied = await rateLimit(key, opts);
      assert.equal(denied.ok, false);
      if (!denied.ok) assert.ok(denied.retryAfterMs > 0 && denied.retryAfterMs <= dayMs, `retryAfterMs ${denied.retryAfterMs} is outside the window`);
      assert.equal(seen.length, 3, "every call asked the store");
      // A different key is its own bucket.
      assert.deepEqual(await rateLimit(`${key}:other`, opts), { ok: true });
    });
  });

  test("shared store: a denied key is not asked again inside its window, and stays denied", async () => {
    await withStore(slidingWindowStore(), async (seen) => {
      const key = `t:cache:${Date.now()}`;
      const opts = { max: 1, windowMs: dayMs };
      assert.deepEqual(await rateLimit(key, opts), { ok: true });
      assert.equal((await rateLimit(key, opts)).ok, false);
      const asked = seen.length;
      assert.equal((await rateLimit(key, opts)).ok, false);
      assert.equal(seen.length, asked, "the repeat denial was answered without a request");
    });
  });

  test("store answers with an error: the per-instance limiter answers, not an open door", async () => {
    await withStore({ status: 401, body: { error: "WRONGPASS invalid or missing auth token" } }, async (seen, errors) => {
      const key = `t:error:${Date.now()}`;
      const opts = { max: 1, windowMs: 60_000 };
      assert.deepEqual(await rateLimit(key, opts), { ok: true });
      const second = await rateLimit(key, opts);
      assert.equal(second.ok, false, "the second event is refused by the in-memory limiter");
      if (!second.ok) assert.ok(second.retryAfterMs > 0, "the refusal carries a retryAfterMs");
      assert.ok(seen.length >= 2, "both calls tried the store first");
      assert.equal(errors.length, 1, "two failures inside the log interval make one line");
    });
  });

  test("store hangs: the call is released by the limiter's own timeout and the request is aborted", async () => {
    await withStore("hang", async (seen, errors) => {
      const key = `t:hang:${Date.now()}`;
      const started = Date.now();
      assert.deepEqual(await rateLimit(key, { max: 1, windowMs: 60_000 }), { ok: true });
      const waited = Date.now() - started;
      assert.ok(waited >= 900, `released after ${waited} ms: too early to have waited for the store`);
      assert.ok(waited < libraryDefaultTimeoutMs / 2, `released after ${waited} ms: the library default is in force`);
      assert.equal(seen.length, 1, "one request, not a retry loop");
      // The abort lands with the timeout; give its rejection a moment to arrive.
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(seen[0].aborted(), true, "the hung request was aborted, not left open");
      assert.equal(errors.length, 1, "the timeout is logged");
      // Still limited while the store is away.
      assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, "the second event is refused");
    });
  });

  test("store unreachable: one retry, then the per-instance limiter answers and the refusal is what gets logged", async () => {
    await withStore("refuse", async (seen, errors) => {
      const key = `t:refuse:${Date.now()}`;
      const started = Date.now();
      assert.deepEqual(await rateLimit(key, { max: 1, windowMs: 60_000 }), { ok: true });
      const waited = Date.now() - started;
      assert.ok(waited < refusedBoundMs, `answered after ${waited} ms: the retries ran on towards the timeout`);
      assert.equal(seen.length, 2, "the store was tried, then tried once more");
      assert.equal(errors.length, 1, "the failure is logged");
      assert.match(String(errors[0][1]), /fetch failed/, "the log line carries the store's own error, not the timeout");
      // Still limited while the store is away.
      assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, "the second event is refused");
      // Nothing is still retrying in the background once the call has answered.
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(seen.length, 4, "two requests per call, and none after it");
    });
  });

  test("a URL the client refuses does not throw: one log line, per-instance limiter", async () => {
    await withStore(slidingWindowStore(), async (seen, errors) => {
      process.env.UPSTASH_REDIS_REST_URL = '"https://quoted.invalid"';
      __resetRateLimitForTests();
      const key = `t:badurl:${Date.now()}`;
      assert.deepEqual(await rateLimit(key, { max: 1, windowMs: 60_000 }), { ok: true });
      assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, "the second event is refused");
      assert.equal(seen.length, 0, "no request was made");
      assert.equal(errors.length, 1, "logged once, not per call");
      assert.doesNotMatch(String(errors[0][0]), /quoted\.invalid/, "the value is not printed");
    });
  });
}
