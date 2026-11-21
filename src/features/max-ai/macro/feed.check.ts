// Runnable self-check for the macro feed's kept copy (keepLast):
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/max-ai/macro/feed.check.ts
//
// Every value here is made up for the check. It calls keepLast only —
// getMacroFeed is never run — and global fetch is replaced with one that
// fails the run, so it cannot touch the network.
import assert from "node:assert/strict";
import { keepLast } from "./feed";

globalThis.fetch = (() => {
  throw new Error("the feed check must not touch the network");
}) as typeof fetch;

const T0 = 1_795_000_000_000;
const KEEP = 15 * 60_000;
type Reading = { value: number; stale?: boolean };
let n = 0;
// A key per case: the kept copies live on globalThis.
const key = () => `check-${process.pid}-${(n += 1)}`;

let passed = 0;
function test(name: string, run: () => void) {
  run();
  passed += 1;
  console.log(`ok  ${name}`);
}

test("a fresh reading is passed through untouched", () => {
  const fresh: Reading = { value: 41 };
  const out = keepLast(key(), fresh, KEEP, T0);
  assert.equal(out, fresh);
  assert.equal(out?.stale, undefined);
});

test("nothing kept and nothing read: null, never a stand-in", () => {
  assert.equal(keepLast<Reading>(key(), null, KEEP, T0), null);
});

test("a failed read inside the window: the last good reading, marked stale", () => {
  const k = key();
  const good: Reading = { value: 41 };
  keepLast(k, good, KEEP, T0);
  const out = keepLast<Reading>(k, null, KEEP, T0 + KEEP);
  assert.deepEqual(out, { value: 41, stale: true });
  // The kept reading itself is not marked: the next good read starts clean.
  assert.equal(good.stale, undefined);
});

test("past the window the kept reading is dropped", () => {
  const k = key();
  keepLast<Reading>(k, { value: 41 }, KEEP, T0);
  assert.equal(keepLast<Reading>(k, null, KEEP, T0 + KEEP + 1), null);
});

test("the window runs from the last GOOD read, not from the first failure", () => {
  const k = key();
  keepLast<Reading>(k, { value: 41 }, KEEP, T0);
  assert.notEqual(keepLast<Reading>(k, null, KEEP, T0 + KEEP - 1), null);
  // A failure does not refresh the copy's age.
  assert.equal(keepLast<Reading>(k, null, KEEP, T0 + KEEP + 1), null);
});

test("a good read after failures replaces the kept one and clears the mark", () => {
  const k = key();
  keepLast<Reading>(k, { value: 41 }, KEEP, T0);
  keepLast<Reading>(k, null, KEEP, T0 + 1_000);
  const next: Reading = { value: 12 };
  assert.equal(keepLast(k, next, KEEP, T0 + 2_000), next);
  assert.deepEqual(keepLast<Reading>(k, null, KEEP, T0 + 3_000), { value: 12, stale: true });
});

test("keys do not share a copy", () => {
  const a = key();
  keepLast<Reading>(a, { value: 41 }, KEEP, T0);
  assert.equal(keepLast<Reading>(key(), null, KEEP, T0 + 1), null);
});

console.log(`\n${passed} feed checks passed`);
