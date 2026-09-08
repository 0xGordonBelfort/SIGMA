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
import { computePatch } from "../src/lib/launchpad/aggregateSweep";
import { MARKET_ACCOUNT_DISCRIMINATOR } from "../src/lib/solana/marketDecode";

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
  const b = Buffer.alloc(8 + 190);
  Buffer.from(MARKET_ACCOUNT_DISCRIMINATOR).copy(b, 0);
  b[72] = 0; // launch_mode = FairLaunch
  b.writeBigUInt64LE(opts.virtualSol, 73);
  b.writeBigUInt64LE(opts.virtualToken, 81);
  b[161] = opts.graduated ? 1 : 0; // status
  b[162] = opts.graduated ? 1 : 0; // finalized
  return b;
}

const MINT = "So11111111111111111111111111111111111111112";

/** Just enough Prisma for the 24h-volume aggregation computePatch runs. Empty
 *  results — this test is about the graduation decision, not volume. */
const fakePrisma = {
  tokenTrade: { findMany: async () => [] },
  dexSwap: { findMany: async () => [] },
} as never;

function fakeConnection(data: Buffer) {
  return {
    getAccountInfo: async () => ({ data }),
  } as never;
}

const baseRow = {
  id: "row1",
  mint: MINT,
  kind: "FAIR_LAUNCH" as const,
  status: "LIVE" as never,
  graduatedAt: null,
  circulatingRaw: 0n,
  raisedLamports: 0n,
  virtualSolLamports: 30_000_000_000n,
  virtualTokenRaw: 1_073_000_000_000_000n,
  lastPriceUsd: null,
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
