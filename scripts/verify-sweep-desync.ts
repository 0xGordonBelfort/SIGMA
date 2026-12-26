#!/usr/bin/env tsx
/**
 * A desynced mirror must not produce a clean report.
 *
 * ── THE FAILURE MODE ──
 * computePatch decoded `snap.finalized` / `snap.status` from the Market account
 * and then asked the DB whether the market had graduated. A row still saying
 * LIVE for a market graduated on chain — one dropped Graduated event is enough,
 * and sigma-indexer logs and DISCARDS one for an unindexed mint — was priced
 * off virtual reserves that graduate() never touches. Frozen at the graduation
 * price, rewritten every sweep with a fresh updatedAt, so nothing ever looked
 * stale and the number stayed plausible.
 *
 * That is the swallowed-throw shape again: from the outside a stale price and a
 * correct one are the same shape, which is why source reading missed it. So
 * this drives the real function against a FAKE connection returning a graduated
 * account, and requires the patch to correct the row rather than price it.
 *
 * Usage: npx tsx scripts/verify-sweep-desync.ts
 */
import { PublicKey } from "@solana/web3.js";
import { Prisma } from "@prisma/client";
import { computePatch } from "../src/lib/launchpad/aggregateSweep";
import { MARKET_ACCOUNT_DISCRIMINATOR } from "../src/lib/solana/marketDecode";
import { deriveSigmaMarket, deriveSigmaQuoteConfig } from "../src/lib/solana/programs";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

/** A Market account laid out exactly as marketDecode.ts reads it.
 *  Offsets are ACCOUNT-relative (they include the 8-byte discriminator), which
 *  is what that file's own layout comment says — writing them struct-relative
 *  is how this fixture was wrong the first time, and the decoder then reported
 *  "not graduated" for a graduated account, which is the very confusion the
 *  test exists to catch. */
function marketAccount(opts: { graduated: boolean; virtualSol: bigint; virtualToken: bigint }) {
  const b = Buffer.alloc(8 + 206);
  Buffer.from(MARKET_ACCOUNT_DISCRIMINATOR).copy(b, 0);
  b[72] = 0; // launch_mode = FairLaunch
  b.writeBigUInt64LE(opts.virtualSol, 73);
  b.writeBigUInt64LE(opts.virtualToken, 81);
  b[161] = opts.graduated ? 1 : 0; // status
  b[162] = opts.graduated ? 1 : 0; // finalized
  b[163] = opts.graduated ? 1 : 0; // migrated — "graduated" here means the pool is live
  return b;
}

const MINT = "So11111111111111111111111111111111111111112";

/** Just enough Prisma for the 24h-volume aggregation computePatch runs. Empty
 *  results — this test is about the graduation decision, not volume. */
const fakePrisma = {
  tokenTrade: { findMany: async () => [] },
  dexSwap: { findMany: async () => [] },
} as never;

/** ⚠️ KEYED ON ADDRESS, AND IT HAD TO BE.
 *  This returned the same account for EVERY key. Harmless while computePatch read
 *  one PDA — and silently broken the moment it began probing ["quote", mint] to
 *  decide denomination: the fake would serve the MARKET account at the quote
 *  address too, so every case below would read as a quote market, withhold its
 *  USD fields, and the graduation assertions would pass for the wrong reason. A
 *  fixture that answers every question the same way cannot tell two apart. */
function fakeConnection(data: Buffer, extra: Record<string, Buffer | null> = {}) {
  const [marketPda] = deriveSigmaMarket(new PublicKey(MINT));
  return {
    getAccountInfo: async (key: PublicKey) => {
      const k = key.toBase58();
      if (k in extra) {
        const v = extra[k];
        return v === null ? null : { data: v };
      }
      if (k === marketPda.toBase58()) return { data };
      // Anything else — the quote probe included — is ABSENT unless a case says
      // otherwise. Absent is the honest default: these fixtures are SOL markets.
      return null;
    },
  } as never;
}

/** A mint account with `supply` base units: mint_authority COption[36], then the
 *  u64 (dexPoolDecode.decodeMintSupply). */
function mintAccount(supply: bigint): Buffer {
  const data = Buffer.alloc(82);
  data.writeBigUInt64LE(supply, 36);
  return data;
}

/** The quote probe's address for MINT, so a case can plant an account there. */
const quoteConfigAddress = () => deriveSigmaQuoteConfig(new PublicKey(MINT))[0].toBase58();

const baseRow = {
  id: "row1",
  mint: MINT,
  kind: "FAIR_LAUNCH" as const,
  status: "LIVE" as never,
  graduatedAt: null,
  raisedLamports: 0n,
  virtualSolLamports: 30_000_000_000n,
  virtualTokenRaw: 1_073_000_000_000_000n,
  lastPriceUsd: null,
  // Selected by computePatch so a quote transition can CLEAR them; null here
  // means "this fixture has never been priced", which is the honest default.
  marketCapUsd: null,
  volume24hUsd: null,
  change24hPct: null,
  createdAt: new Date(0),
};

async function main() {
  console.log("\n── 1. Graduated on chain, LIVE in the mirror ──");
  {
    const acc = marketAccount({
      graduated: true,
      virtualSol: 85_000_000_000n,
      virtualToken: 279_900_000_000_000n,
    });
    const patch = await computePatch(baseRow, 150, new Date(0), fakePrisma, fakeConnection(acc));
    check(patch.status === "GRADUATED", "the sweep CORRECTS the row from chain", JSON.stringify(patch.status));
    check(
      patch.lastPriceUsd === undefined,
      "and writes NO price — the pool is unreadable here, so it fails closed instead of using the frozen curve",
      `lastPriceUsd=${String(patch.lastPriceUsd)}`
    );
    check(patch.graduatedAt instanceof Date, "and stamps graduatedAt, which nothing else would");
  }

  console.log("\n── 2. Not graduated on chain, LIVE in the mirror ──");
  {
    const acc = marketAccount({
      graduated: false,
      virtualSol: 40_000_000_000n,
      virtualToken: 900_000_000_000_000n,
    });
    const patch = await computePatch(baseRow, 150, new Date(0), fakePrisma, fakeConnection(acc));
    check(patch.status === undefined, "no status correction — the chain agrees with the row");
    check(
      patch.lastPriceUsd !== undefined,
      "and the curve price IS written, because the curve is still the venue"
    );
  }

  console.log("\n── 2a. The market cap is the whole coin ──");
  {
    // 1B on the curve plus a 5% pre-launch, minted on top: 1.05B tokens, whoever
    // holds them. The cap used to count only the ones somebody had bought.
    const acc = marketAccount({ graduated: false, virtualSol: 40_000_000_000n, virtualToken: 900_000_000_000_000n });
    const conn = fakeConnection(acc, { [MINT]: mintAccount(1_050_000_000_000_000n) });
    const patch = await computePatch(baseRow, 150, new Date(0), fakePrisma, conn);
    const price = Number(patch.lastPriceUsd);
    const cap = Number(patch.marketCapUsd);
    check(
      price > 0 && Math.abs(cap / price / 1_050_000_000 - 1) < 1e-6,
      "cap ÷ price is every token the mint has, the pre-launch's included",
      `price ${price}, cap ${cap}, ratio ${cap / price}`
    );
    // The price can be known while the supply isn't. The last cap then stands.
    const noMint = await computePatch(baseRow, 150, new Date(0), fakePrisma, fakeConnection(acc));
    check(
      noMint.lastPriceUsd !== undefined && noMint.marketCapUsd === undefined,
      "a mint that can't be read leaves the last cap alone, and the price is still written",
      `price ${String(noMint.lastPriceUsd)}, cap ${String(noMint.marketCapUsd)}`
    );
  }

  console.log("\n── 2b. Sold out (finalized) but not graduated/migrated ──");
  {
    // `finalized` flips at curve SELLOUT; the pool only exists after
    // graduate + migrate. Promoting here routed every swap to dex.swap and a
    // pool that did not exist yet (platform-fixes F211).
    const acc = marketAccount({
      graduated: false,
      virtualSol: 85_000_000_000n,
      virtualToken: 279_900_000_000_000n,
    });
    acc[162] = 1; // finalized, status still Active, not migrated
    const patch = await computePatch(baseRow, 150, new Date(0), fakePrisma, fakeConnection(acc));
    check(patch.status === undefined, "a sold-out, un-migrated curve is NOT promoted to GRADUATED", JSON.stringify(patch.status));
    // The reverse: a row already written GRADUATED (pre-F211 indexer flipped at
    // graduate()/sellout) while the chain has no migrated pool is walked back.
    const gradAcc = Buffer.from(acc);
    gradAcc[161] = 1; // status graduated, still not migrated
    const back = await computePatch(
      { ...baseRow, status: "GRADUATED" as never },
      150,
      new Date(0),
      fakePrisma,
      fakeConnection(gradAcc)
    );
    check(back.status === "LIVE", "a GRADUATED row with no migrated pool is reverted to LIVE", JSON.stringify(back.status));
  }

  console.log("\n── 3. The account cannot be read at all ──");
  {
    const conn = { getAccountInfo: async () => null } as never;
    const patch = await computePatch(baseRow, 150, new Date(0), fakePrisma, conn);
    check(
      patch.status === undefined,
      "an unreadable account corrects NOTHING — a failed read is not evidence"
    );
  }

  console.log("\n── 3b. A failed read is UNKNOWN, and unknown is not FALSE ──");
  {
    // ⚠️ SECTION 3 ABOVE USES A `LIVE` ROW — THE ONE STATUS WHERE null AND false
    // BEHAVE IDENTICALLY, so it passes with `chainGraduated` collapsed from null
    // to false. `isGraduated = chainGraduated ?? (status === "GRADUATED")`: on a
    // LIVE row both give false, and the status correction does not fire either
    // way. The check asserted `patch.status === undefined` and nothing else.
    //
    // The row that separates them is one ALREADY GRADUATED whose read fails —
    // the transient case aggregateSweep itself logs as "on-chain read ... failed
    // (continuing)", and it is IN SCOPE because the sweep selects
    // `status: { in: ["LIVE", "GRADUATED"] }`.
    //
    //   chainGraduated = null   -> isGraduated falls back to the mirror -> TRUE
    //                              -> the curve fallback stays OFF. Correct.
    //   chainGraduated = false  -> isGraduated is FALSE
    //                              -> the graduated market is priced off the
    //                                 FROZEN virtual reserves graduate() never
    //                                 touches: pinned at its graduation price,
    //                                 rewritten every sweep with a fresh
    //                                 updatedAt so nothing ever looks stale.
    const gradRow = { ...baseRow, status: "GRADUATED" as never, graduatedAt: new Date(0) };

    // ⚠️ BOTH SHAPES OF "UNREADABLE", because they take DIFFERENT code paths and
    // only one of them reaches the catch. My first version of this section used
    // only the null-returning connection — and the defeating mutation lives in
    // the CATCH, so the two never met and the mutation passed. A test that
    // cannot reach the code it is aimed at is the same defect as a test that
    // reads the value it protects.
    const UNREADABLE: [string, unknown][] = [
      ["the account is absent", { getAccountInfo: async () => null }],
      [
        "the RPC throws",
        {
          getAccountInfo: async () => {
            throw new Error("503 from the RPC");
          },
        },
      ],
    ];
    for (const [how, conn] of UNREADABLE) {
      const patch = await computePatch(gradRow, 150, new Date(0), fakePrisma, conn as never);
      check(
        patch.lastPriceUsd === undefined,
        `a GRADUATED row is not priced off the frozen curve when ${how}`,
        `lastPriceUsd = ${String(patch.lastPriceUsd)}`
      );
      check(
        patch.marketCapUsd === undefined,
        `  and no market cap is derived from it either (${how})`,
        `marketCapUsd = ${String(patch.marketCapUsd)}`
      );
      check(
        patch.status === undefined,
        `  and its status is left alone (${how}) — a failed read corrects nothing in either direction`
      );
    }

    // And the LIVE twin must still be priced, or the guard above would be
    // satisfied by a sweep that simply stopped pricing anything.
    const liveConn = fakeConnection(
      marketAccount({
        graduated: false,
        virtualSol: 40_000_000_000n,
        virtualToken: 900_000_000_000_000n,
      })
    );
    const livePatch = await computePatch(baseRow, 150, new Date(0), fakePrisma, liveConn);
    check(
      livePatch.lastPriceUsd !== undefined,
      "while a LIVE row on a readable curve still IS priced — the rule is not 'price nothing'"
    );
  }

  console.log("\n── A QUOTE MARKET MUST NOT BE PRICED AT THE SOL RATE ──");
  {
    // ⚠️ THE ONE THIS HARNESS COULD NOT SEE BEFORE.
    // computePatch converts a u64 with `Number(raw) / LAMPORTS_PER_SOL` and
    // multiplies by the SOL/USD oracle. On a quote market those u64s count the
    // PAIR ASSET's base units at QuoteConfig.quote_decimals, so the figure is
    // wrong on the divisor AND on the price — and it lands in lastPriceUsd /
    // marketCapUsd / volume24hUsd with a fresh updatedAt, so it never looks
    // stale. The terminal board ranks and sorts on it.
    //
    // No server-side USD feed exists for a pair asset (see lpValuation.ts), so
    // the only truthful output is WITHHELD — the same rule the
    // /api/portfolio/lp fix follows. This is the caller that fix missed.
    const acc = marketAccount({
      graduated: false,
      virtualSol: 30_000_000_000n, // 30,000 units of a 6-decimal pair asset
      virtualToken: 1_073_000_000_000_000n,
    });
    const conn = fakeConnection(acc, { [quoteConfigAddress()]: Buffer.alloc(8 + 64) });
    const patch = await computePatch(baseRow, 150, new Date(0), fakePrisma, conn);
    check(
      patch.lastPriceUsd == null,
      "a quote market's lastPriceUsd is WITHHELD, not priced off SOL",
      `got ${String(patch.lastPriceUsd)} — that is reserves/1e9 x $150. The pair ` +
        `asset is not SOL and its price is unknown server-side, so any number ` +
        `here is fabricated, and it is written to the DB looking current.`
    );
    check(patch.marketCapUsd == null, "  \u2514 and so is marketCapUsd",
      `got ${String(patch.marketCapUsd)}`);
    check(patch.volume24hUsd == null, "  \u2514 and volume24hUsd",
      `got ${String(patch.volume24hUsd)}`);

    // And the SOL case in the same shape STILL prices, so the guard is a branch
    // and not a blanket off-switch that would blank the whole board.
    const solPatch = await computePatch(baseRow, 150, new Date(0), fakePrisma, fakeConnection(acc));
    check(
      solPatch.lastPriceUsd != null,
      "a SOL market in the same shape is still priced",
      `got ${String(solPatch.lastPriceUsd)} — the guard withheld a SOL market too.`
    );
  }

  console.log("\n── A STALE SOL-RATE PRICE MUST BE CLEARED, NOT LEFT BEHIND ──");
  {
    // ⚠️ THE HOLE NEXT TO THE FIX, AND MY OWN JUSTIFICATION FOR IT WAS WRONG.
    // 2d39f363 made the sweep WITHHOLD on a quote market, and its commit message
    // argued the stale-value case away: "a quote market never had a valid USD
    // figure anyway, since init_quote_config requires total_contributed == 0."
    //
    // init_quote_config requires no TRADES. It does not require no PRICE. This
    // sweep prices off VIRTUAL reserves, which start at INIT_VIRTUAL_SOL the
    // moment a market is created — so a launch with zero trades still gets
    // lastPriceUsd written on its first sweep. Then init_quote_config runs, the
    // sweep starts withholding, and that SOL-rate figure sits in the row
    // FOREVER: never recomputed, never cleared, with whatever updatedAt it had.
    //
    // Which is the exact failure mode the withhold was added to kill — a
    // plausible wrong number that no longer looks fresh but is still served.
    // Withholding has to CLEAR, not merely skip.
    const acc = marketAccount({
      graduated: false,
      virtualSol: 30_000_000_000n,
      virtualToken: 1_073_000_000_000_000n,
    });
    const stale = Object.assign({}, baseRow, {
      // What the previous sweep left behind while the market was still SOL.
      lastPriceUsd: new Prisma.Decimal("0.000004193849"),
    });
    const conn = fakeConnection(acc, { [quoteConfigAddress()]: Buffer.alloc(8 + 64) });
    const patch = await computePatch(stale, 150, new Date(0), fakePrisma, conn);
    check(
      patch.lastPriceUsd === null,
      "a market that has BECOME quote-denominated has its stale price CLEARED",
      `got ${String(patch.lastPriceUsd)} — undefined means the key was omitted, ` +
        `which leaves 0.000004193849 in the row for good. Withholding a new figure ` +
        `is not the same as retracting the old one.`
    );
  }

  console.log(
    failures === 0
      ? "\nA desynced mirror is corrected from chain, and never priced off the frozen curve.\n"
      : `\n${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
