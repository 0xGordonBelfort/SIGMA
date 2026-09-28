#!/usr/bin/env tsx
/**
 * The treasury's held-fee total must not add two different assets together.
 *
 * ── THE FAILURE MODE ──
 * `Market.protocol_fee_reserve` is a u64 of the MARKET'S asset. On a quote
 * market it holds the PAIR ASSET's base units — buy_v2 and sell_v2 both do
 * `m.protocol_fee_reserve = m.protocol_fee_reserve.checked_add(treasury_cut)`
 * on the quote path, and `graduate`'s own docblock says so: "a u64 of the
 * MARKET'S asset — quote base units once a QuoteConfig exists, exactly as
 * real_sol_reserves is."
 *
 * `solanaHeldLamports` summed that column across every LIVE Solana market with
 * no denomination check, and `treasuryReport` then priced the total through
 * `nativeSpotToMicroUsd("SOLANA", ...)`. So one USDC of held protocol fee was
 * counted as 1_000_000 lamports = 0.001 SOL ≈ $0.09 instead of $1.
 *
 * ⚠️ WHY F217's GATE CANNOT SEE THIS. verify-transport-claims §2c censuses
 * consumers of mixed-unit DATABASE COLUMNS — its predicate is
 * `COLUMN = /solLamports|raisedLamports/`. `protocolFeeReserve` is neither: it
 * is decoded from a chain account. A census keyed on column names is
 * structurally blind to a field that never appears in the schema, which is the
 * same shape as round 3's aggregateSweep critical (a file with zero occurrences
 * of the word it was missing).
 *
 * So this drives the real summing function against fixtures and requires it to
 * SPLIT rather than add. Withholding, not conversion: there is no server-side
 * USD feed for a pair asset — QUOTE_ASSETS[].usdFeed is deliberately null for
 * some rows — which is the same reason aggregateSweep withholds instead of
 * pricing.
 *
 * Usage: npx tsx scripts/verify-treasury-denomination.ts
 */
import { sumHeldProtocolFees } from "../src/lib/treasury/report";
import { MARKET_ACCOUNT_DISCRIMINATOR } from "../src/lib/solana/marketDecode";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

/**
 * A Market account with a chosen `protocol_fee_reserve`.
 *
 * Offsets are ACCOUNT-relative (they include the 8-byte discriminator), which is
 * what marketDecode.ts's own layout comment says and what its readBigUInt64LE
 * calls use. protocol_fee_reserve is the last field, at 190, in an 8+190 account.
 */
function marketAccount(protocolFeeReserve: bigint): Buffer {
  const b = Buffer.alloc(8 + 190);
  // ⚠️ THE DISCRIMINATOR IS NOT OPTIONAL. decodeMarketAccount returns null without
  //    it, so an all-zero buffer decodes to NOTHING — which the first version of
  // this fixture did, making every assertion below pass over an empty sum. The
  // non-vacuity check on `scanned` is what caught it.
  MARKET_ACCOUNT_DISCRIMINATOR.forEach((byte, i) => {
    b[i] = byte;
  });
  b.writeBigUInt64LE(protocolFeeReserve, 190);
  return b;
}

const SOL_MINT = "So11111111111111111111111111111111111111112";
const QUOTE_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const ONE_UNIT = 1_000_000_000n;

(async () => {
  console.log("\n── 1. A quote market's held fee is NOT added to the SOL total ──");
  {
    const out = await sumHeldProtocolFees({
      markets: [
        { mint: SOL_MINT, data: marketAccount(ONE_UNIT) },
        { mint: QUOTE_MINT, data: marketAccount(ONE_UNIT) },
      ],
      isQuoteMarket: async (mint: string) => mint === QUOTE_MINT,
    });
    // ⚠️ NON-VACUITY FIRST. If the fixture contributed nothing, "the totals do
    // not add up wrongly" would pass over an empty sum.
    check(
      out.scanned === 1,
      `the SOL market was actually decoded and counted — scanned=${out.scanned}, expected 1`,
      "the fixture decoded to nothing; every assertion below would be vacuous"
    );
    check(
      out.lamports === ONE_UNIT,
      `and the total is the SOL market's reserve ALONE — ${out.lamports}, expected ${ONE_UNIT}`,
      `got ${out.lamports}. ${ONE_UNIT * 2n} means the quote market's pair-asset base units ` +
        "were added to lamports and the sum will be priced at the SOL rate."
    );
    check(
      out.quoteWithheld === 1,
      `and the quote market is COUNTED AS WITHHELD — ${out.quoteWithheld}, expected 1`,
      "a total that silently drops a market is an under-report wearing a precise " +
        "number; the leg must be able to say how many it could not price."
    );
  }

  console.log("\n── 2. FAIL CLOSED: an unresolved denomination is withheld, not assumed SOL ──");
  {
    // The rule classifyMarketDenomination exists to keep in one place: only a
    // DEFINITIVE absence means SOL. A transport failure must not be read as one.
    const out = await sumHeldProtocolFees({
      markets: [
        { mint: SOL_MINT, data: marketAccount(ONE_UNIT) },
        { mint: QUOTE_MINT, data: marketAccount(ONE_UNIT) },
      ],
      isQuoteMarket: async (mint: string) => {
        if (mint === QUOTE_MINT) throw new Error("rate limited");
        return false;
      },
    });
    check(
      out.lamports === ONE_UNIT && out.quoteWithheld === 1,
      `an inconclusive probe withholds rather than counting — lamports=${out.lamports}, withheld=${out.quoteWithheld}`,
      `got lamports=${out.lamports}, withheld=${out.quoteWithheld}. An RPC failure resolved ` +
        "to 'SOL' is how a pair asset's base units get priced as lamports."
    );
  }

  console.log("\n── 3. An all-SOL corpus is unchanged — the fix is not a blanket withhold ──");
  {
    const out = await sumHeldProtocolFees({
      markets: [
        { mint: SOL_MINT, data: marketAccount(ONE_UNIT) },
        { mint: "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm", data: marketAccount(2n * ONE_UNIT) },
      ],
      isQuoteMarket: async () => false,
    });
    check(
      out.lamports === 3n * ONE_UNIT && out.scanned === 2 && out.quoteWithheld === 0,
      `two SOL markets still sum normally — ${out.lamports}, scanned=${out.scanned}, withheld=${out.quoteWithheld}`,
      "the denomination split must not suppress the ordinary case"
    );
  }

  console.log("\n── 4. The split is not inert: a withheld market degrades the total ──");
  {
    // ⚠️ A FIELD NOBODY ACTS ON IS A COMMENT. `quoteWithheld` only means something
    //    if it reaches `degraded`, which is what makes `totalMicroUsd` null rather
    // than a short number presenting itself as complete — the same role
    // `poolsUnaccounted` plays. treasuryReport needs Prisma and an RPC so it cannot
    // be driven here; this asserts the wiring exists, and the reason text with it.
    const fs = await import("node:fs");
    const path = await import("node:path");
    const src = fs.readFileSync(
      path.join(__dirname, "..", "src/lib/treasury/report.ts"),
      "utf8"
    );
    const degradedBlock = /const degraded = legs\.some\(([\s\S]*?)\n  \);/.exec(src)?.[1] ?? "";
    check(
      degradedBlock.length > 0,
      "the degraded predicate was located",
      "could not find `const degraded = legs.some(` — the assertions below would be vacuous"
    );
    check(
      /heldQuoteWithheld\s*>\s*0/.test(degradedBlock),
      "and a withheld quote market degrades the report total",
      "heldQuoteWithheld is not in the degraded predicate, so the total still adds up " +
        "as though nothing were missing. The split would be reported and inert."
    );
    check(
      /quote-denominated market\(s\) hold fees in their pair asset/.test(src),
      "and the leg says WHY the total is short, not merely that it is",
      "no reason text names the withheld markets; a null total with no reason is the " +
        "defect this module's own comments record having fixed once already"
    );
  }

  console.log(
    failures === 0
      ? "\nThe treasury's held total is denomination-aware.\n"
      : `\n${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);
})();
