#!/usr/bin/env node
// An LP position's USD value must never come from the wrong asset's price.
//
// ── THE BUG THIS EXISTS FOR ──
// src/app/api/portfolio/lp/route.ts valued every pool as lamports at the SOL
// price:
//
//     const solSideUsd = (Number(p.solReserves) / 1e9) * solUsd;
//     valueUsd = share * solSideUsd * 2;
//
// `Pool.sol_reserves` counts the POOL'S OWN asset. On a quote-denominated pool it
// is the pair asset's base units at that mint's decimals — so the line divided by
// 1e9 when the mint might have 6, and multiplied by SOL's price when the asset
// might be USDC or a tokenised stock. A USDC pool holding 85,000 USDC reported
// roughly $15,300 against a true ~$170,000.
//
// verify-usd-chain.ts exists for exactly this class — "the USD display layer
// converts at the AMOUNT'S OWN chain rate" — but it only measures
// usdDisplay.ts's signature. Nothing measured a SERVER route doing the same
// multiplication by hand, which is where this one lived.
//
// ── WHY A GATE AND NOT A ROUTE TEST ──
// The route needs Prisma (the launch list) and a live RPC, and the founder rule
// here is NO DATABASE WRITES, so it cannot be driven end to end. That is why the
// arithmetic was lifted into src/lib/launchpad/lpValuation.ts: the decision is
// pure, so it runs with fakes in milliseconds, in CI, with no toolchain.
//
// Usage: npx tsx scripts/verify-lp-valuation.ts

import { lpPositionValueUsd, lpSharePct } from "../src/lib/launchpad/lpValuation";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    if (detail) console.log(`        ${detail}`);
  }
};

// A pool holding 85,000 units of its asset, wallet owns 10% of LP.
const WALLET = 100n;
const SUPPLY = 1_000n;

console.log("\n── 1. A SOL pool values at the SOL price, in lamports ──");
{
  const v = lpPositionValueUsd({
    walletLp: WALLET, lpSupply: SUPPLY,
    reserves: 85_000_000_000_000n, // 85,000 SOL in lamports
    assetUsd: 90, assetDecimals: 9, isQuotePool: false,
  });
  // 10% of 85,000 SOL = 8,500 SOL; × $90 × 2 legs = $1,530,000
  check(v === 1_530_000, "85,000 SOL pool, 10% share, $90/SOL => $1,530,000", `got ${v}`);
}

console.log("\n── 2. Oracle down withholds, it does not print 0 ──");
{
  const v = lpPositionValueUsd({
    walletLp: WALLET, lpSupply: SUPPLY,
    reserves: 85_000_000_000_000n, assetUsd: null, assetDecimals: 9, isQuotePool: false,
  });
  check(v === null, "assetUsd null => null, never 0", `got ${v}`);
}

console.log("\n── 3. A QUOTE POOL WITHHOLDS — the regression ──");
{
  // 85,000 USDC at 6 decimals. Before the fix this was read as 85,000e6/1e9 =
  // 85 "SOL" and multiplied by SOL's price.
  const reserves = 85_000_000_000n;
  const v = lpPositionValueUsd({
    walletLp: WALLET, lpSupply: SUPPLY,
    reserves, assetUsd: 90, assetDecimals: 6, isQuotePool: true,
  });
  check(
    v === null,
    "quote pool => null even when a price is supplied",
    `got ${v}. A quote pool has no server-side USD feed for its pair asset, so ` +
      `any figure here is fabricated. The old code produced ` +
      `${((Number(reserves) / 1e9) * 90 * (Number(WALLET) / Number(SUPPLY))) * 2} ` +
      `for this pool against a true ~${((Number(reserves) / 1e6) * 1 * (Number(WALLET) / Number(SUPPLY))) * 2} at $1/USDC.`
  );
}

console.log("\n── 4. And it withholds BEFORE looking at the price ──");
{
  // The ordering matters: a caller that passes SOL/USD "by default" must not be
  // able to price a quote pool. Same inputs as 3 but with a null price — both
  // must be null, and for the QUOTE reason, not the oracle one.
  const withPrice = lpPositionValueUsd({
    walletLp: WALLET, lpSupply: SUPPLY, reserves: 85_000_000_000n,
    assetUsd: 90, assetDecimals: 6, isQuotePool: true,
  });
  const withoutPrice = lpPositionValueUsd({
    walletLp: WALLET, lpSupply: SUPPLY, reserves: 85_000_000_000n,
    assetUsd: null, assetDecimals: 6, isQuotePool: true,
  });
  check(
    withPrice === null && withoutPrice === null,
    "a supplied price cannot re-enable a quote pool's valuation",
    `withPrice=${withPrice} withoutPrice=${withoutPrice}`
  );
}

console.log("\n── 5. Decimals are not assumed to be 9 ──");
{
  // Same asset, same price, different decimals => different value. If the
  // function ignored assetDecimals these would match, which is the other half
  // of the original bug.
  const six = lpPositionValueUsd({
    walletLp: WALLET, lpSupply: SUPPLY, reserves: 1_000_000_000n,
    assetUsd: 1, assetDecimals: 6, isQuotePool: false,
  });
  const nine = lpPositionValueUsd({
    walletLp: WALLET, lpSupply: SUPPLY, reserves: 1_000_000_000n,
    assetUsd: 1, assetDecimals: 9, isQuotePool: false,
  });
  check(
    six !== nine && six === 200 && nine === 0.2,
    "the same reserve at 6 vs 9 decimals values 1000x apart",
    `six=${six} nine=${nine}`
  );
}

console.log("\n── 6. An empty pool withholds instead of dividing by zero ──");
{
  const v = lpPositionValueUsd({
    walletLp: WALLET, lpSupply: 0n, reserves: 1n,
    assetUsd: 90, assetDecimals: 9, isQuotePool: false,
  });
  check(v === null, "lpSupply 0 => null, not NaN or Infinity", `got ${v}`);
  check(lpSharePct(WALLET, 0n) === null, "and lpSharePct agrees");
}

console.log("\n── 7. The route uses this module and does not re-derive it ──");
{
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");
  // ⚠️ STRIP COMMENTS FIRST, AND THIS CHECK CAUGHT ITSELF NOT DOING SO.
  // The route's docblock QUOTED the bug it fixed —
  // "(Number(p.solReserves) / 1e9) * solUsd" — so matching raw source flagged
  // the explanation as the defect. A gate that reads prose as code is the
  // failure mode scripts/lib/strip-comments.mjs exists for, and its header
  // records six gates that each got this wrong their own way. Use the one
  // stripper.
  const { stripComments } = require("./lib/strip-comments.mjs") as {
    stripComments: (src: string, path?: string) => string;
  };
  // The route decides whose wallets are read and hands the read to
  // readLpPositions (src/lib/portfolio/lpPositions.ts), which is where a pool
  // is valued. BOTH files are read, and both as CODE: the route's header names
  // lpPositionValueUsd in a comment, and a name in a comment is not a call.
  const ROUTE = "../src/app/api/portfolio/lp/route.ts";
  const HELPER = "../src/lib/portfolio/lpPositions.ts";
  const code = (file: string) =>
    stripComments(fs.readFileSync(path.resolve(__dirname, file), "utf8"), file).replace(/\s+/g, " ");
  const route = code(ROUTE);
  const helper = code(HELPER);
  check(
    /readLpPositions\(/.test(route),
    "portfolio/lp route reads through readLpPositions"
  );
  check(
    /lpPositionValueUsd\(/.test(helper),
    "readLpPositions values a pool with lpPositionValueUsd"
  );
  check(
    !/solReserves\s*\)\s*\/\s*1e9/.test(route) && !/solReserves\s*\)\s*\/\s*1e9/.test(helper),
    "and neither divides solReserves by a hardcoded 1e9",
    "the route or the shared read is doing its own lamport conversion again (in CODE, not a comment)"
  );
}

console.log("\n═════════════════════════════════════════════\n");
if (failures > 0) {
  console.error(`LP valuation: ${failures} check(s) FAILED.`);
  process.exit(1);
}
console.log("LP valuation holds: no pool is priced in an asset it does not hold.");
