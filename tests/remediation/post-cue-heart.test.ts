// Cue hearts (M2): what the ledger's answer does to a heart.
//
// The helper is run as it is, with a stand-in fetch and a stand-in store:
// nothing here reaches a network or a browser.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  HEART_COOLDOWN_MS,
  HEART_NOT_SAVED,
  cueHeartKey,
  cueHeartVerdict,
  heartCooldownSentence,
  postCueHeart,
  saveCueHeart,
  type HeartStampStore,
} from "../../src/lib/hearts/postCueHeart";

const MINUTE = 60_000;
const NOW = 1_800_000_000_000;

/** A fetch that answers every call with one status and body, and keeps the calls. */
function answering(status: number, body: unknown = {}) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const offline = (async () => {
  throw new TypeError("fetch failed");
}) as unknown as typeof fetch;

/** A store holding the stamp the tap wrote, as the surface leaves it before the request. */
function stamped(id: string, at: number) {
  const items = new Map<string, string>([[cueHeartKey(id), String(at)]]);
  const store: HeartStampStore = {
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
  return { store, read: () => items.get(cueHeartKey(id)) };
}
const save = (id: string, fetchImpl: typeof fetch, store: HeartStampStore) =>
  saveCueHeart(id, { fetchImpl, store, now: () => NOW });

test("the request is a JSON POST of { id } to /api/cue-hearts", async () => {
  const { fetchImpl, calls } = answering(200, { ok: true, count: 1 });
  await postCueHeart("mint-a", fetchImpl);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/cue-hearts");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { id: "mint-a" });
  assert.equal(new Headers(calls[0].init?.headers).get("content-type"), "application/json");
});

test("200: the heart stands, and the ledger's raw count is not handed to the surface", async () => {
  const answer = await postCueHeart("mint-a", answering(200, { ok: true, count: 7 }).fetchImpl);
  // No count on the answer: a surface showing a baseline plus its own taps has
  // nothing to overwrite its number with.
  assert.deepEqual(answer, { outcome: "saved", status: 200 });
  const { store, read } = stamped("mint-a", NOW);
  const verdict = await save("mint-a", answering(200, { ok: true, count: 7 }).fetchImpl, store);
  assert.deepEqual(verdict, { undo: false, hearted: true, stampAt: undefined, message: null });
  assert.equal(read(), String(NOW), "the tap's stamp is left as it was written");
});

test("401: the local heart stays exactly as tapped, and nothing is said", async () => {
  const { store, read } = stamped("mint-a", NOW);
  const verdict = await save("mint-a", answering(401, { error: "UNAUTHORIZED" }).fetchImpl, store);
  assert.deepEqual(verdict, { undo: false, hearted: true, stampAt: undefined, message: null });
  assert.equal(read(), String(NOW));
});

test("429 cooldown: the +1 comes off, the heart stays lit, the stamp moves to the server's window", async () => {
  const { store, read } = stamped("mint-a", NOW);
  const left = 10 * MINUTE;
  const verdict = await save("mint-a", answering(429, { error: "COOLDOWN", remainingMs: left }).fetchImpl, store);
  assert.equal(verdict.undo, true);
  assert.equal(verdict.hearted, true);
  // Fifty minutes of the hour are already gone on the server, so the local
  // stamp reads fifty minutes old and the local gate reopens with the server's.
  assert.equal(verdict.stampAt, NOW - (HEART_COOLDOWN_MS - left));
  assert.equal(read(), String(NOW - (HEART_COOLDOWN_MS - left)));
  assert.equal(verdict.message, "One heart per hour — come back soon. 10m");
});

test("429 flood limit: the same path, on the window the route sends with it", async () => {
  const { store, read } = stamped("mint-a", NOW);
  const body = { error: "RATE_LIMITED", retryAfterMs: 20_000, remainingMs: 20_000 };
  const verdict = await save("mint-a", answering(429, body).fetchImpl, store);
  assert.equal(verdict.undo, true);
  assert.equal(verdict.hearted, true);
  assert.equal(read(), String(NOW - (HEART_COOLDOWN_MS - 20_000)));
  assert.equal(verdict.message, "One heart per hour — come back soon. 1m");
});

test("429 with no usable window is read as the whole hour; a window is kept inside 0..1h", async () => {
  for (const body of [{}, { remainingMs: "soon" }, { remainingMs: Number.NaN }]) {
    const answer = await postCueHeart("mint-a", answering(429, body).fetchImpl);
    assert.deepEqual(answer, { outcome: "cooldown", status: 429, remainingMs: HEART_COOLDOWN_MS });
  }
  const over = await postCueHeart("mint-a", answering(429, { remainingMs: 9 * HEART_COOLDOWN_MS }).fetchImpl);
  assert.deepEqual(over, { outcome: "cooldown", status: 429, remainingMs: HEART_COOLDOWN_MS });
  const under = await postCueHeart("mint-a", answering(429, { remainingMs: -5 }).fetchImpl);
  assert.deepEqual(under, { outcome: "cooldown", status: 429, remainingMs: 0 });
  assert.equal(cueHeartVerdict(under, NOW).stampAt, NOW - HEART_COOLDOWN_MS, "an elapsed window reopens the gate at once");
  assert.equal(heartCooldownSentence(0), "One heart per hour — come back soon. <1m");
});

for (const status of [400, 403, 404, 500, 502, 503]) {
  test(`${status}: the +1 comes off, the heart is undone, the stamp is cleared for a retry`, async () => {
    const { store, read } = stamped("mint-a", NOW);
    const verdict = await save("mint-a", answering(status, { error: "X" }).fetchImpl, store);
    assert.deepEqual(verdict, { undo: true, hearted: false, stampAt: null, message: HEART_NOT_SAVED });
    assert.equal(read(), undefined, "no stamp is left to lock the heart out for an hour");
  });
}

test("no answer at all (network error) is a failure, never a silent success", async () => {
  assert.deepEqual(await postCueHeart("mint-a", offline), { outcome: "failed", status: 0 });
  const { store, read } = stamped("mint-a", NOW);
  const verdict = await save("mint-a", offline, store);
  assert.deepEqual(verdict, { undo: true, hearted: false, stampAt: null, message: HEART_NOT_SAVED });
  assert.equal(read(), undefined);
});

test("a store that refuses the write, or no store at all, does not break the verdict", async () => {
  const refusing: HeartStampStore = {
    setItem: () => {
      throw new Error("quota");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  const failed = await save("mint-a", answering(500).fetchImpl, refusing);
  assert.equal(failed.undo, true);
  const cooled = await saveCueHeart("mint-a", {
    fetchImpl: answering(429, { remainingMs: MINUTE }).fetchImpl,
    store: null,
    now: () => NOW,
  });
  assert.equal(cooled.hearted, true);
});

test("the stamp is the app-wide sigma:heart:<id> key", () => {
  assert.equal(cueHeartKey("So11111111111111111111111111111111111111112"), "sigma:heart:So11111111111111111111111111111111111111112");
});

test("the two sentences are the ones useCardEngagement already shows", () => {
  const hook = readFileSync("src/components/cuecards/useCardEngagement.tsx", "utf8");
  // The hook writes them in JSX, so its apostrophe is the entity.
  assert.ok(hook.includes(HEART_NOT_SAVED.replace("'", "&apos;")), "the not-saved sentence is the hook's");
  assert.ok(hook.includes("One heart per hour — come back soon."), "the cooldown sentence is the hook's");
  assert.ok(heartCooldownSentence(42 * MINUTE).startsWith("One heart per hour — come back soon. "));
  assert.equal(heartCooldownSentence(42 * MINUTE), "One heart per hour — come back soon. 42m");
  assert.equal(heartCooldownSentence(42 * MINUTE + 1), "One heart per hour — come back soon. 43m");
});
