#!/usr/bin/env tsx
/**
 * The fee-tier memo must be size-aware, and every cache must be bounded.
 *
 * ── TWO DIFFERENT DEFECTS, OFTEN CONFLATED ──
 * 1. CORRECTNESS. tierCache was keyed `${chain}:${token}` with NO size, so the
 *    winning tier discovered at ONE amount was binding on every other amount for
 *    an hour. nativeSpotToMicroUsd made that acute: it quotes a fixed 0.01 ETH
 *    reference on every call — from the treasury cron and the market indexer —
 *    at which impact is ~0 and the winner is decided almost purely by fee. The
 *    fast path then re-quotes that same shallow pool for the treasury's ENTIRE
 *    balance and returns as soon as `out > 0n`, the four-tier comparison never
 *    re-running.
 * 2. MEMORY. priceCache/failureCache ARE keyed by amount, so they grew without
 *    bound in the long-lived indexer process. That is a different cache and was
 *    capped separately.
 *
 * Both are proved here by execution rather than argued.
 *
 * Usage: npx tsx scripts/verify-price-cache.ts
 */
import {
  MAX_CACHE_ENTRIES,
  prune,
  sizeBucket,
  tierKey,
} from "../src/lib/execution/priceEvmToken";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
const E = 10n ** 18n;

console.log("\n── 1. A reference-sized quote does not decide a treasury-sized one ──");
{
  const ref = tierKey("ethereum", WETH, E / 100n); // 0.01 ETH — the spot reference
  const big = tierKey("ethereum", WETH, 800n * E); // the treasury's balance
  check(ref !== big, "0.01 ETH and 800 ETH land in DIFFERENT tier buckets", `${ref} vs ${big}`);
  check(
    tierKey("ethereum", WETH, E) === tierKey("ethereum", WETH, 9n * E),
    "while 1 ETH and 9 ETH share one — the memo stays useful within a decade"
  );
  // ⚠️ SELF-NEUTRALISING. The `.toLowerCase()` on the LEFT operand did the
  // normalisation the CHECK was supposed to be testing tierKey for — so
  // deleting tierKey's own `.toLowerCase()` left both sides equal and the check
  // green, while a checksummed and a lowercase address memoised to different
  // tiers and every mixed-case caller got a cache miss.
  check(
    tierKey("ethereum", WETH, E) === tierKey("ethereum", WETH.toLowerCase(), E),
    "and the token address is case-normalised BY tierKey, not by the test"
  );
  check(
    tierKey("ethereum", WETH.toUpperCase().replace("0X", "0x"), E) ===
      tierKey("ethereum", WETH.toLowerCase(), E),
    "  including an all-caps spelling of the same address"
  );
  check(
    tierKey("base", WETH, E) !== tierKey("ethereum", WETH, E),
    "chains do not share a memo"
  );
}

console.log("\n── 2. The key space is BOUNDED, not one entry per amount ──");
{
  // Without a bucket this is one distinct key per distinct amount — the shape
  // that made the OTHER caches grow without bound.
  const keys = new Set<string>();
  const naive = new Set<string>();
  for (let i = 0; i < 100_000; i += 1) {
    const amt = BigInt(i) * 7919n + 1n; // 100k distinct amounts
    keys.add(tierKey("ethereum", WETH, amt));
    naive.add(`ethereum:${WETH.toLowerCase()}:${amt}`);
  }
  check(naive.size === 100_000, `the un-bucketed key would hold ${naive.size} entries`);
  check(
    keys.size <= 80,
    `the bucketed key holds ${keys.size} — bounded by decades, not by traffic`
  );
  check(
    sizeBucket(0n) === 0 && sizeBucket(9n) === 0 && sizeBucket(10n) === 1 && sizeBucket(10n ** 30n) === 30,
    "sizeBucket is the decade count, and 0 does not blow up"
  );
}

console.log("\n── 3. prune() caps a cache that would otherwise grow forever ──");
{
  const cache = new Map<string, { at: number }>();
  const now = Date.now();
  // 10,000 fresh entries: none expire, so only the CAP can bound this.
  for (let i = 0; i < 10_000; i += 1) {
    cache.set(`k${i}`, { at: now });
    prune(cache, 60_000);
  }
  check(
    cache.size <= MAX_CACHE_ENTRIES,
    `10,000 fresh inserts leave ${cache.size} entries, capped at ${MAX_CACHE_ENTRIES}`
  );
  check(cache.has("k9999"), "and the NEWEST entry survives — eviction is oldest-first");
  check(!cache.has("k0"), "while the oldest is gone");
}

console.log("\n── 4. Expired entries are dropped even under the cap ──");
{
  const cache = new Map<string, { at: number }>();
  cache.set("stale", { at: Date.now() - 120_000 });
  cache.set("fresh", { at: Date.now() });
  prune(cache, 60_000);
  check(!cache.has("stale") && cache.has("fresh"), "TTL is enforced on write, not only checked on read");
}

console.log(
  failures === 0
    ? "\nThe tier memo is size-aware, and every cache is bounded.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
