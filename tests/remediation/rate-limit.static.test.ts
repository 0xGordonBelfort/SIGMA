// H5: static guard that the rate limiter is wired to a shared store. Offline.
// Run: npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("H5: rate limiter uses a shared store", () => {
  assert.match(readFileSync("src/lib/rateLimit.ts", "utf8"), /@upstash\/ratelimit/);
});
