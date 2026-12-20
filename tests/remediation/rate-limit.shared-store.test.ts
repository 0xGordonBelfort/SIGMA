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
import { inspect } from "node:util";
import { rateLimit, __resetRateLimitForTests } from "../../src/lib/rateLimit";

const storeUrl = "https://shared-store.invalid";
const storeToken = "__UPSTASH_TEST_TOKEN__";
// The two names the limiter reads a store value from, then the two its client's
// own loader also accepts, which the limiter leaves alone.
const storeVars = ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"] as const;
const dayMs = 86_400_000; // one window this long: a test cannot straddle its edge
const libraryDefaultTimeoutMs = 5_000; // what the limiter would wait without its own timeout
const refusedBoundMs = 300; // a refused connection: one 50 ms pause and a second try, far under the 1 s timeout
const skipAfterUnanswered = 3; // the limiter's SKIP_STORE_AFTER_UNANSWERED
const skipStoreMs = 10_000; // the limiter's SKIP_STORE_MS

type Seen = { url: string; authorization: string | null; aborted: () => boolean };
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

/** What fetch throws for a refused connection: its own TypeError, with the reason under it. */
function refusedConnection(): TypeError {
  const cause = Object.assign(new Error("connect ECONNREFUSED 203.0.113.7:443"), { code: "ECONNREFUSED" });
  return Object.assign(new TypeError("fetch failed"), { cause });
}

/** A console line as the log shows it: text as it is, anything else the way node prints it (an error with its stack and its cause). */
function printed(args: unknown[]): string {
  return args.map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: 8 }))).join(" ");
}

const standInFetch = (async (input: unknown, init?: RequestInit) => {
  // As fetch does, before anything is sent: a URL it cannot parse, a URL with a
  // user or a password in it and a header value with a line break in it are
  // refused here, each by a TypeError that quotes the value it refused.
  const request = new Request(String(input), { method: init?.method, headers: init?.headers, body: init?.body });
  const signal = init?.signal;
  if (signal?.aborted) throw signal.reason; // as fetch does: nothing is sent
  const url = String(input);
  assert.ok(url.startsWith(`${storeUrl}/`), `unexpected request to ${url}`);
  const authorization = request.headers.get("authorization");
  seen.push({ url, authorization, aborted: () => signal?.aborted === true });
  if (store === "refuse") throw refusedConnection();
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
async function withStore(
  next: Store,
  run: (seen: Seen[], errors: unknown[][], infos: unknown[][], warns: unknown[][]) => Promise<void>
): Promise<void> {
  const errors: unknown[][] = [];
  const infos: unknown[][] = [];
  const warns: unknown[][] = [];
  const realError = console.error;
  const realWarn = console.warn;
  const realInfo = console.info;
  store = next;
  seen = [];
  console.error = (...args: unknown[]) => void errors.push(args);
  console.warn = (...args: unknown[]) => void warns.push(args);
  console.info = (...args: unknown[]) => void infos.push(args);
  setStoreVars({ UPSTASH_REDIS_REST_URL: storeUrl, UPSTASH_REDIS_REST_TOKEN: storeToken });
  try {
    await run(seen, errors, infos, warns);
  } finally {
    console.error = realError;
    console.warn = realWarn;
    console.info = realInfo;
    setStoreVars({});
  }
}

/** Set exactly these store variables, clear the others, and start a fresh instance. */
function setStoreVars(values: Partial<Record<(typeof storeVars)[number], string>>): void {
  for (const name of storeVars) {
    const value = values[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  __resetRateLimitForTests();
}

/** Run with Date.now() movable: `advance` puts the limiter's clock forward without waiting. */
async function withClock(run: (advance: (ms: number) => void) => Promise<void>): Promise<void> {
  const realNow = Date.now;
  let ahead = 0;
  Date.now = () => realNow.call(Date) + ahead;
  try {
    await run((ms) => void (ahead += ms));
  } finally {
    Date.now = realNow;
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

  test("the first answer from the store is logged once per instance, and never while it fails", async () => {
    const opts = { max: 5, windowMs: dayMs };
    await withStore(slidingWindowStore(), async (_seen, _errors, infos) => {
      const key = `t:said:${Date.now()}`;
      await rateLimit(key, opts);
      await rateLimit(key, opts);
      await rateLimit(`${key}:other`, opts);
      assert.equal(infos.length, 1, "three answers on one instance make one line");
      assert.match(String(infos[0][0]), /shared store answered/);
      __resetRateLimitForTests(); // another instance
      await rateLimit(key, opts);
      assert.equal(infos.length, 2, "and one line on the next instance");
    });
    await withStore("refuse", async (seen, _errors, infos) => {
      await rateLimit(`t:said:down:${Date.now()}`, opts);
      assert.ok(seen.length > 0, "the store was tried");
      assert.equal(infos.length, 0, "a store that did not answer is not announced");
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
      // A third call left unanswered, and the store is left alone: the fourth does not wait.
      await rateLimit(key, { max: 1, windowMs: 60_000 });
      assert.equal(seen.length, skipAfterUnanswered, "three calls have asked the store");
      const before = Date.now();
      await rateLimit(key, { max: 1, windowMs: 60_000 });
      assert.equal(seen.length, skipAfterUnanswered, "the fourth call made no request");
      assert.ok(Date.now() - before < 500, "and did not wait for the timeout");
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
      assert.match(printed(errors[0]), /ECONNREFUSED/, "and the reason under it");
      // Still limited while the store is away.
      assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, "the second event is refused");
      // Nothing is still retrying in the background once the call has answered.
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(seen.length, 4, "two requests per call, and none after it");
    });
  });

  test("store stays unreachable: after three unanswered calls in a row it is left alone, then asked again", async () => {
    await withStore("refuse", async (seen) => {
      await withClock(async (advance) => {
        const key = `t:skip:${Date.now()}`;
        const opts = { max: skipAfterUnanswered + 1, windowMs: dayMs };
        for (let i = 0; i < skipAfterUnanswered; i++) assert.deepEqual(await rateLimit(key, opts), { ok: true });
        assert.equal(seen.length, 2 * skipAfterUnanswered, "each of the three calls tried the store, twice");
        // The pause: answered without a request, and still limited.
        assert.deepEqual(await rateLimit(key, opts), { ok: true });
        assert.equal((await rateLimit(key, opts)).ok, false, "the per-instance limit holds during the pause");
        assert.equal(seen.length, 2 * skipAfterUnanswered, "no request during the pause");
        advance(skipStoreMs - 1_000);
        await rateLimit(`${key}:other`, opts);
        assert.equal(seen.length, 2 * skipAfterUnanswered, "still none just before the pause ends");
        // After the pause the store is asked again, and one more unanswered call starts the next pause.
        advance(1_001);
        await rateLimit(`${key}:other`, opts);
        assert.equal(seen.length, 2 * skipAfterUnanswered + 2, "asked again once the pause is over");
        await rateLimit(`${key}:other`, opts);
        assert.equal(seen.length, 2 * skipAfterUnanswered + 2, "that unanswered call started the next pause");
      });
    });
  });

  test("store answers again after a pause: it is back in use, and one unanswered call later does not start a pause", async () => {
    await withStore("refuse", async (seen) => {
      await withClock(async (advance) => {
        const key = `t:back:${Date.now()}`;
        const opts = { max: 2, windowMs: dayMs };
        for (let i = 0; i < skipAfterUnanswered; i++) await rateLimit(`${key}:down:${i}`, opts);
        const asked = seen.length;
        advance(skipStoreMs + 1);
        store = slidingWindowStore(); // the store is back
        assert.deepEqual(await rateLimit(key, opts), { ok: true });
        assert.deepEqual(await rateLimit(key, opts), { ok: true });
        assert.equal(seen.length, asked + 2, "both calls asked the store");
        assert.equal((await rateLimit(key, opts)).ok, false, "and the store's count is what refuses the third");
        // The run is over: a single unanswered call later is just that call's.
        store = "refuse";
        await rateLimit(`${key}:blip`, opts);
        store = slidingWindowStore();
        const before = seen.length;
        await rateLimit(`${key}:after`, opts);
        assert.equal(seen.length, before + 1, "the next call asks the store: no pause after one unanswered call");
      });
    });
  });

  test("an error the store answers with never starts a pause, and does not end a run of unanswered calls", async () => {
    const wrongToken: Store = { status: 401, body: { error: "WRONGPASS invalid or missing auth token" } };
    await withStore(wrongToken, async (seen) => {
      const key = `t:answered:${Date.now()}`;
      const opts = { max: 100, windowMs: dayMs };
      for (let i = 0; i < 2 * skipAfterUnanswered; i++) await rateLimit(key, opts);
      assert.equal(seen.length, 2 * skipAfterUnanswered, "every call asked the store, once: an answered error is not retried and starts no pause");
      // Two unanswered calls, an answered error, a third unanswered call: the pause starts.
      store = "refuse";
      await rateLimit(key, opts);
      await rateLimit(key, opts);
      store = wrongToken;
      await rateLimit(key, opts);
      store = "refuse";
      await rateLimit(key, opts);
      const afterThird = seen.length;
      await rateLimit(key, opts);
      assert.equal(seen.length, afterThird, "the error in between did not end the run");
    });
  });

  test("a denial repeated from the library's own memory does not end a run of unanswered calls", async () => {
    await withStore(slidingWindowStore(), async (seen) => {
      const key = `t:run:${Date.now()}`;
      const opts = { max: 1, windowMs: dayMs };
      assert.deepEqual(await rateLimit(key, opts), { ok: true });
      assert.equal((await rateLimit(key, opts)).ok, false, "denied by the store, and remembered on this instance");
      store = "refuse";
      await rateLimit(`${key}:a`, opts);
      await rateLimit(`${key}:b`, opts);
      const asked = seen.length;
      assert.equal((await rateLimit(key, opts)).ok, false, "the remembered denial");
      assert.equal(seen.length, asked, "it was answered without asking the store");
      await rateLimit(`${key}:c`, opts); // the third unanswered call in a row
      const afterThird = seen.length;
      await rateLimit(`${key}:d`, opts);
      assert.equal(seen.length, afterThird, "so the pause has started");
    });
  });

  test("a URL the client refuses does not throw: one log line that says what to check, per-instance limiter", async () => {
    for (const refused of ['"https://quoted.invalid"', "rediss://default:secret@quoted.invalid:6379", "quoted.invalid"]) {
      await withStore(slidingWindowStore(), async (seen, errors) => {
        setStoreVars({ UPSTASH_REDIS_REST_URL: refused, UPSTASH_REDIS_REST_TOKEN: storeToken });
        const key = `t:badurl:${Date.now()}`;
        assert.deepEqual(await rateLimit(key, { max: 1, windowMs: 60_000 }), { ok: true });
        assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, "the second event is refused");
        assert.equal(seen.length, 0, "no request was made");
        assert.equal(errors.length, 1, "logged once, not per call");
        const line = String(errors[0][0]);
        assert.match(line, /quotes/, "the line names the quotes to look for");
        assert.match(line, /rediss:\/\//, "and the other URL the store has");
        assert.doesNotMatch(line, /quoted\.invalid|secret/, "the value is not printed");
      });
    }
  });

  test("a token with a line break inside it, or a URL with a user or a password in it, is refused before any request: one line, and neither value in it", async () => {
    const [firstHalf, secondHalf] = ["__TOKEN_FIRST_HALF__", "__TOKEN_SECOND_HALF__"];
    const password = "__URL_PASSWORD__";
    for (const [what, values, secrets, says] of [
      ["a line break inside the token", { UPSTASH_REDIS_REST_URL: storeUrl, UPSTASH_REDIS_REST_TOKEN: `${firstHalf}\n${secondHalf}` }, [firstHalf, secondHalf], /line break/],
      ["a carriage return inside the token", { UPSTASH_REDIS_REST_URL: storeUrl, UPSTASH_REDIS_REST_TOKEN: `${firstHalf}\r${secondHalf}` }, [firstHalf, secondHalf], /line break/],
      ["a user and a password in the URL", { UPSTASH_REDIS_REST_URL: `https://default:${password}@shared-store.invalid`, UPSTASH_REDIS_REST_TOKEN: storeToken }, [password, storeToken], /password/],
      ["a user alone in the URL", { UPSTASH_REDIS_REST_URL: `https://${password}@shared-store.invalid`, UPSTASH_REDIS_REST_TOKEN: storeToken }, [password, storeToken], /password/],
    ] as const) {
      await withStore(slidingWindowStore(), async (seen, errors, infos, warns) => {
        setStoreVars(values);
        const key = `t:unsendable:${Date.now()}`;
        assert.deepEqual(await rateLimit(key, { max: 1, windowMs: 60_000 }), { ok: true });
        assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, `${what}: the second event is refused`);
        assert.equal(seen.length, 0, `${what}: no request was made`);
        const lines = [...errors, ...warns, ...infos].map(printed);
        for (const secret of secrets) {
          assert.ok(lines.every((line) => !line.includes(secret)), `${what}: a log line carries the value`);
        }
        assert.deepEqual([errors.length, warns.length, infos.length], [1, 0, 0], `${what}: one line, logged once, and no call was tried`);
        assert.match(lines[0], says, `${what}: the line says what to check`);
        assert.match(lines[0], /per-instance/, `${what}: and what the limiter does meanwhile`);
      });
    }
  });

  test("a failure line carries the error's own words and the reason under it, never the store's URL or its token", async () => {
    const password = "__URL_PASSWORD__";
    // A URL fetch cannot parse (the port), with a password in it: fetch quotes the whole URL back.
    await withStore(slidingWindowStore(), async (seen, errors, infos, warns) => {
      setStoreVars({ UPSTASH_REDIS_REST_URL: `https://default:${password}@shared-store.invalid:99999`, UPSTASH_REDIS_REST_TOKEN: storeToken });
      const key = `t:quoted:url:${Date.now()}`;
      assert.deepEqual(await rateLimit(key, { max: 1, windowMs: 60_000 }), { ok: true });
      assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, "the second event is refused");
      assert.equal(seen.length, 0, "no request was made");
      assert.equal(errors.length, 1, "the failure is logged");
      const lines = [...errors, ...warns, ...infos].map(printed);
      assert.ok(lines.every((line) => !line.includes(password) && !line.includes(storeToken)), "a log line carries the URL's password or the token");
      assert.match(printed(errors[0]), /Failed to parse URL/, "the line still says what failed");
      assert.match(printed(errors[0]), /Invalid URL/, "and the reason under it");
    });
    // Something answering at the store's address that repeats the token back in its error, twice.
    await withStore({ status: 401, body: { error: `WRONGPASS ${storeToken} is not a token of this store (${storeToken})` } }, async (seen, errors, infos, warns) => {
      await rateLimit(`t:quoted:token:${Date.now()}`, { max: 1, windowMs: 60_000 });
      assert.equal(seen.length, 1, "the store was asked");
      assert.equal(errors.length, 1, "the failure is logged");
      const lines = [...errors, ...warns, ...infos].map(printed);
      assert.ok(lines.every((line) => !line.includes(storeToken) && !line.includes(storeUrl)), "a log line carries the token or the URL");
      assert.match(printed(errors[0]), /WRONGPASS/, "the line still carries the store's own error");
    });
  });

  test("a space or a line break pasted with a value is not part of it", async () => {
    await withStore(slidingWindowStore(), async (seen, errors, infos, warns) => {
      setStoreVars({ UPSTASH_REDIS_REST_URL: ` ${storeUrl}\n`, UPSTASH_REDIS_REST_TOKEN: `\t${storeToken} \r\n` });
      const key = `t:pasted:${Date.now()}`;
      const opts = { max: 1, windowMs: dayMs };
      assert.deepEqual(await rateLimit(key, opts), { ok: true });
      __resetRateLimitForTests(); // a second instance, same store
      assert.equal((await rateLimit(key, opts)).ok, false, "the store counted the first event");
      assert.equal(seen.length, 2, "both calls reached the store");
      assert.equal(seen[0].url, `${storeUrl}/pipeline`, "the URL went out without the stray characters");
      assert.equal(seen[0].authorization, `Bearer ${storeToken}`, "and so did the token");
      assert.deepEqual([errors.length, warns.length], [0, 0], "nothing to complain about");
    });
  });

  test("only its own two names switch the shared store on: a store under the client's other two is left alone", async () => {
    const otherToken = "__KV_TEST_TOKEN__";
    for (const [what, values] of [
      ["the other pair alone", { KV_REST_API_URL: storeUrl, KV_REST_API_TOKEN: otherToken }],
      ["its own URL and the other pair's token", { UPSTASH_REDIS_REST_URL: storeUrl, KV_REST_API_TOKEN: otherToken }],
      ["its own token and the other pair's URL", { UPSTASH_REDIS_REST_TOKEN: storeToken, KV_REST_API_URL: storeUrl }],
      ["its own URL and the whole other pair", { UPSTASH_REDIS_REST_URL: storeUrl, KV_REST_API_URL: storeUrl, KV_REST_API_TOKEN: otherToken }],
    ] as const) {
      await withStore(slidingWindowStore(), async (seen, errors, infos, warns) => {
        setStoreVars(values);
        const key = `t:names:${Date.now()}`;
        assert.deepEqual(await rateLimit(key, { max: 1, windowMs: 60_000 }), { ok: true });
        assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, `${what}: the per-instance limiter refuses the second event`);
        assert.equal(seen.length, 0, `${what}: no request was made, so no token went anywhere`);
        assert.deepEqual([warns.length, errors.length, infos.length], [1, 0, 0], `${what}: warned once, and only warned`);
        assert.doesNotMatch(String(warns[0][0]), /KV_REST_API/, "the warning names the two names to set, and no others");
      });
    }
    // Both of its own names set: that store, with its own token, whatever else is set.
    await withStore(slidingWindowStore(), async (seen, errors, infos, warns) => {
      setStoreVars({
        UPSTASH_REDIS_REST_URL: storeUrl,
        UPSTASH_REDIS_REST_TOKEN: storeToken,
        KV_REST_API_URL: "https://another-store.invalid",
        KV_REST_API_TOKEN: otherToken,
      });
      await rateLimit(`t:names:${Date.now()}`, { max: 5, windowMs: dayMs });
      assert.equal(seen.length, 1, "asked at its own URL (the stand-in refuses any other host)");
      assert.equal(seen[0].authorization, `Bearer ${storeToken}`);
      assert.deepEqual([errors.length, warns.length], [0, 0]);
    });
  });

  test("values that are missing or only spaces: one warning, per-instance limiter, no request", async () => {
    for (const values of [{}, { UPSTASH_REDIS_REST_URL: storeUrl }, { UPSTASH_REDIS_REST_URL: "  ", UPSTASH_REDIS_REST_TOKEN: " \n" }]) {
      await withStore(slidingWindowStore(), async (seen, errors, infos, warns) => {
        setStoreVars(values);
        const key = `t:unset:${Date.now()}`;
        assert.deepEqual(await rateLimit(key, { max: 1, windowMs: 60_000 }), { ok: true });
        assert.equal((await rateLimit(key, { max: 1, windowMs: 60_000 })).ok, false, "the second event is refused");
        assert.equal(seen.length, 0, "no request was made");
        assert.deepEqual([warns.length, errors.length, infos.length], [1, 0, 0], "warned once, and only warned");
      });
    }
  });
}
