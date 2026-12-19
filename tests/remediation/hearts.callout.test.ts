// The callout popover's heart (M2): what the callout's own heart route says,
// and what the popover does with it.
//
// The helper is run as it is, with a stand-in fetch: nothing here reaches a
// network. A demo callout must never be posted at all, so its test hands the
// helper a fetch that fails the test when it is called.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  OWN_CALLOUT_HEART,
  SIGN_IN_TO_HEART,
  calloutHeartVerdict,
  isDemoCalloutId,
  postCalloutHeart,
} from "../../src/lib/hearts/postCalloutHeart";
import { HEART_NOT_SAVED } from "../../src/lib/hearts/postCueHeart";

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
const mustNotBeCalled = (async () => {
  assert.fail("a demo callout was posted");
}) as unknown as typeof fetch;

const REAL_ID = "cm4x9k2p10001abcd3efgh456";

test("a real callout is a bare POST to its own heart route, not the cue ledger", async () => {
  const { fetchImpl, calls } = answering(200, { ok: true, hearts: 4 });
  const answer = await postCalloutHeart(REAL_ID, fetchImpl);
  assert.deepEqual(answer, { outcome: "saved", status: 200 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `/api/callouts/${REAL_ID}/heart`);
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.body, undefined);
});

test("a demo callout is never posted: the door answers for it without a request", async () => {
  for (const id of ["demo-callout-WIF-somebody", "demo-callout-market-somebody", "demo-callout-bonk"]) {
    assert.equal(isDemoCalloutId(id), true);
    const answer = await postCalloutHeart(id, mustNotBeCalled);
    assert.deepEqual(answer, { outcome: "local" });
    // Its heart stays local: nothing is undone and nothing is said.
    assert.deepEqual(calloutHeartVerdict(answer), { undo: false, hearted: true, clearStamp: false, message: null });
  }
  assert.equal(isDemoCalloutId(REAL_ID), false);
});

test("200: the heart stands", async () => {
  const answer = await postCalloutHeart(REAL_ID, answering(200, { ok: true, hearts: 4 }).fetchImpl);
  assert.deepEqual(calloutHeartVerdict(answer), { undo: false, hearted: true, clearStamp: false, message: null });
});

test("own callout: not recorded, so the +1 comes off; the heart stays lit and the reader is told", async () => {
  const answer = await postCalloutHeart(REAL_ID, answering(403, { error: "OWN_CALLOUT" }).fetchImpl);
  assert.deepEqual(answer, { outcome: "refused", status: 403, error: "OWN_CALLOUT" });
  assert.deepEqual(calloutHeartVerdict(answer), {
    undo: true,
    hearted: true,
    clearStamp: false,
    message: OWN_CALLOUT_HEART,
  });
});

test("signed out: the +1 comes off and the reader is told; the heart stays lit and the stamp stays, as after any refusal", async () => {
  const answer = await postCalloutHeart(REAL_ID, answering(401, { error: "UNAUTHORIZED" }).fetchImpl);
  assert.deepEqual(answer, { outcome: "refused", status: 401, error: "UNAUTHORIZED" });
  assert.deepEqual(calloutHeartVerdict(answer), {
    undo: true,
    hearted: true,
    clearStamp: false,
    message: SIGN_IN_TO_HEART,
  });
});

test("only a save that can be retried gives the stamp back: no refusal does", async () => {
  // The stamp is the popover's one tap gate for the hour, so it goes only
  // when the heart itself is undone. A heart that stays lit keeps its stamp.
  const refusals: [number, unknown][] = [
    [400, { error: "BAD_REQUEST" }],
    [401, { error: "UNAUTHORIZED" }],
    [403, { error: "OWN_CALLOUT" }],
    [403, { error: "FORBIDDEN" }],
    [404, { error: "NOT_FOUND" }],
    [429, { error: "HEART_COOLDOWN", retryAfterMs: 60_000 }],
    [429, { error: "RATE_LIMITED", retryAfterMs: 60_000 }],
  ];
  for (const [status, body] of refusals) {
    const verdict = calloutHeartVerdict(await postCalloutHeart(REAL_ID, answering(status, body).fetchImpl));
    assert.equal(verdict.hearted, true, `${status}: the heart stays lit`);
    assert.equal(verdict.clearStamp, false, `${status}: so its stamp stays`);
  }
  for (const answer of [await postCalloutHeart(REAL_ID, answering(500).fetchImpl), await postCalloutHeart(REAL_ID, offline)]) {
    const verdict = calloutHeartVerdict(answer);
    assert.equal(verdict.hearted, false);
    assert.equal(verdict.clearStamp, true, "the stamp goes only together with the heart");
  }
});

for (const [name, status, body] of [
  ["the hour's cooldown", 429, { error: "HEART_COOLDOWN", message: "One heart per hour — come back soon.", retryAfterMs: 60_000 }],
  ["a rate limit", 429, { error: "RATE_LIMITED", retryAfterMs: 60_000, retryAfterSeconds: 60 }],
  ["a callout that is gone", 404, { error: "NOT_FOUND" }],
  ["a refusal with no readable body", 400, undefined],
] as const) {
  test(`${name}: not recorded, so the +1 comes off; the heart stays lit and nothing is said`, async () => {
    const answer = await postCalloutHeart(REAL_ID, answering(status, body).fetchImpl);
    assert.equal(answer.outcome, "refused");
    assert.deepEqual(calloutHeartVerdict(answer), { undo: true, hearted: true, clearStamp: false, message: null });
  });
}

for (const status of [500, 502, 503]) {
  test(`${status}: the heart, the numbers and the stamp are undone so it can be retried, and the reader is told`, async () => {
    const answer = await postCalloutHeart(REAL_ID, answering(status, { error: "INTERNAL" }).fetchImpl);
    assert.deepEqual(answer, { outcome: "failed", status });
    assert.deepEqual(calloutHeartVerdict(answer), {
      undo: true,
      hearted: false,
      clearStamp: true,
      message: HEART_NOT_SAVED,
    });
  });
}

test("no answer at all (network error) is a failure that can be retried, never a silent success", async () => {
  const answer = await postCalloutHeart(REAL_ID, offline);
  assert.deepEqual(answer, { outcome: "failed", status: 0 });
  assert.deepEqual(calloutHeartVerdict(answer), {
    undo: true,
    hearted: false,
    clearStamp: true,
    message: HEART_NOT_SAVED,
  });
});

test("an id is sent as one path segment", async () => {
  const { fetchImpl, calls } = answering(404, { error: "NOT_FOUND" });
  await postCalloutHeart("a/b?c", fetchImpl);
  assert.equal(calls[0].url, "/api/callouts/a%2Fb%3Fc/heart");
});

test("the two refusal sentences are the ones the holders table already shows", () => {
  const view = readFileSync("src/components/launchpad/tradeViewV2/TradeViewV2.tsx", "utf8");
  assert.ok(view.includes(`"${OWN_CALLOUT_HEART}"`));
  assert.ok(view.includes(`"${SIGN_IN_TO_HEART}"`));
});
