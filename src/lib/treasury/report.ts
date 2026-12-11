import "server-only";

import { platformFeeCollectedTotal, platformFeeTotal } from "@/lib/ledger/accounts";
import { nativeSpotToMicroUsd } from "@/lib/gas/usdQuote";
import { CHAINS } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { prisma } from "@/lib/prisma";
import { ROBINHOOD_ROWS_OF_THIS_NETWORK } from "@/lib/launchpad/evmNetwork";

/**
 * The treasury, both chains, in ONE USD number.
 *
 * ── WHY THIS IS THREE NUMBERS AND NOT ONE BALANCE ──
 * Sigma's treasury income arrives in three different states and conflating them
 * would overstate what is actually spendable:
 *
 *   BOOKED    — in the USD ledger (LedgerAccount PLATFORM_FEE) but NOT
 *               collected: rail fees whose USDC still sits in the buyer's own
 *               wallet. It keeps growing: every cross-chain fee (non-stock
 *               Quick Buys and Base / Robinhood stocks — no leg exists for
 *               them yet), every Solana stock fee while RAIL_FEE_TREASURY_SOLANA
 *               is unset or its leg fell back, and every rail fee before
 *               2026-12-11. Posted by settlement.ts.
 *   COLLECTED — rail fees the buy transaction itself paid to the fee treasury
 *               (src/lib/execution/feeLeg.ts). Ledger-derived
 *               (platformFeeCollectedTotal), and disjoint from BOOKED by
 *               construction: a collected fee nets out of PLATFORM_FEE.
 *   UNCLAIMED — earned on chain and sitting in a contract's `claimable` mapping
 *               or a Solana treasury wallet, not yet swept. Real, but it has
 *               not moved.
 *   TOTAL     — the sum, which is the honest "what has Sigma earned" figure.
 *
 * ── IT FAILS CLOSED ──
 * ⚠️ THE CONVERTER NAMED HERE IS NOT THE ONE USED. This said
 * `nativeToMicroUsd`; every call site in this file uses `nativeSpotToMicroUsd`,
 * and usdQuote.ts's own header records that the similarly-named function is the
 * one whose behaviour produced an understated treasury headline. Naming the
 * wrong one in the fail-closed paragraph points the next reader at the wrong
 * function to audit.
 * Every native figure is converted through nativeSpotToMicroUsd, which returns
 * `ok:false` when the rate is unavailable. When any leg cannot be priced the
 * whole report is marked `degraded` and that leg is `null` — NOT zero. A zero
 * would read as "no revenue" on a dashboard, which is the one wrong answer that
 * looks like a right one. This is the product's fail-closed rule applied to the
 * revenue surface rather than only to trading.
 *
 * ── FIRST CONSUMER OF platformFeeTotal() ──
 * That function has carried a comment saying it had no callers and warning that
 * the first revenue dashboard is exactly where the single-shard mistake gets
 * made (FEE_SHARDS is 16, so reading one row under-reports by up to 16x while
 * looking plausible). This is that first caller, and it imports rather than
 * re-derives — which is what the warning asked for.
 */

export type TreasuryLeg = {
  chain: "solana" | "robinhood";
  /** Unclaimed on-chain balance in micro-USD, or null when unpriceable. */
  unclaimedMicroUsd: bigint | null;
  /** Graduated EVM markets whose pool claimable was actually read. */
  poolsScanned: number;
  /**
   * Graduated EVM markets whose pool fees could NOT be counted — no
   * poolAddress recorded, or the read failed.
   *
   * ⚠️ NON-ZERO MEANS THE TOTAL IS AN UNDER-REPORT. Post-graduation house fees
   * accrue in each SigmaPool's own `claimable[treasury]`, not on the curve, so
   * a pool this reader cannot reach is revenue the dashboard cannot see.
   */
  poolsUnaccounted: number;
  /** True when the pool scan hit HELD_SCAN_LIMIT, so fees past the bound are
   *  missing from this leg — the same signal the held leg already carries. */
  poolsTruncated: boolean;
  /**
   * The protocol leg still HELD in live markets, in micro-USD.
   *
   * ⚠️ THIS EXISTS BECAUSE THE REPORT WENT BLIND. The LP-reserve rule moved
   * the held protocol leg — then still booked as referral+treasury, under the
   * retired four-leg model; it is the treasury leg alone now — out of the
   * treasury's claimable balance and into each market's protocol_fee_reserve,
   * released only at graduation. The reader was
   * not updated, so every fee earned during bonding — the majority of a
   * launch's life — vanished from the total while the number still looked
   * plausible. Earned-but-held is a real, separate state and is reported as
   * one.
   */
  heldMicroUsd: bigint | null;
  /** How many markets were summed for `heldMicroUsd`. A bound, stated. */
  heldMarketsScanned: number;
  /** True when the scan hit its limit, so more markets hold fees than this
   *  figure includes. A silent truncation is an under-report with a precise
   *  number attached. */
  heldTruncated: boolean;
  /**
   * Markets whose held fee is NOT in `heldMicroUsd` because it is not lamports.
   *
   * `Market.protocol_fee_reserve` is a u64 of the MARKET'S asset, so on a
   * quote-denominated market it holds the pair asset's base units. Those cannot
   * be priced here — there is no server-side USD feed for a pair asset — so they
   * are withheld and counted, the same choice aggregateSweep makes. A nonzero
   * value degrades the total, exactly as `poolsUnaccounted` does: it is revenue
   * this figure cannot see.
   */
  heldQuoteWithheld: number;
  /** Why a figure is null. Present only when one is. */
  reason?: string;
};

/** Markets read per chain when summing the held leg. Bounded because this is a
 *  request-path read; a deployment past this needs paging, not a bigger loop. */
const HELD_SCAN_LIMIT = 100;

export type TreasuryReport = {
  /** Booked, not collected — see the header. */
  bookedMicroUsd: bigint;
  /** Collected on chain by the buy's own fee leg — see the header. */
  collectedMicroUsd: bigint;
  legs: TreasuryLeg[];
  /** booked + collected + every priceable leg. null when ANY leg failed — a
   *  partial total presented as a total is the same lie as a zero. */
  totalMicroUsd: bigint | null;
  degraded: boolean;
};

const MARKETS_ABI = [
  {
    type: "function",
    name: "markets",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "token", type: "address" },
      { name: "creator", type: "address" },
      { name: "virtualQuote", type: "uint256" },
      { name: "virtualToken", type: "uint256" },
      { name: "realQuoteReserves", type: "uint256" },
      { name: "realTokenReserves", type: "uint256" },
      { name: "lpReservedTokens", type: "uint256" },
      { name: "lpFeeReserve", type: "uint256" },
      { name: "protocolFeeReserve", type: "uint256" },
      { name: "lpReservedQuote", type: "uint256" },
      // ⚠️ THIS SLOT IS `createdAt` ON CHAIN, NOT lastActivityAt.
      // SigmaBondingCurve's Market declares createdAt here and lastActivityAt
      // AFTER migrated; both sibling copies of this ABI have it right. The
      // decode is positional, so a mislabelled name is latent rather than
      // broken today — until someone reads the field by the name it is given.
      { name: "createdAt", type: "uint64" },
      { name: "bigRed", type: "address" },
      { name: "graduated", type: "bool" },
      { name: "finalized", type: "bool" },
      { name: "migrated", type: "bool" },
      { name: "lastActivityAt", type: "uint64" },
      { name: "pool", type: "address" },
      // Appended with Market.tradingStartsAt (E3, the on-chain launch delay).
      // verify-indexer requires THIS file to mirror the struct exactly — the other
      // two positional consumers may declare a prefix — and it caught the omission
      // as "17 vs 18" rather than letting a short tuple decode silently.
      { name: "tradingStartsAt", type: "uint64" },
    ],
  },
] as const;

const CLAIMABLE_ABI = [
  {
    type: "function",
    name: "claimable",
    stateMutability: "view",
    inputs: [{ name: "who", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

/**
 * Treasury wei sitting in GRADUATED markets' pools.
 *
 * ⚠️ THIS IS WHERE ROBINHOOD REVENUE GOES AFTER GRADUATION, AND IT WAS INVISIBLE.
 * SigmaPool._routeFee credits `claimable[treasury] += houseCut` on every swap —
 * 0.40% of the 1.30% fee, in EVERY referrer state, because the team-wallet
 * slice is carved out of the CREATOR's leg and folds back to the creator when
 * nobody is named (this said "0.30%, or 0.40% when an unreferred trade folds
 * the referral leg back into house" — both halves of the retired model: house
 * was never 30, and it never absorbs the slice) — and the reader looked only
 * at the curve. A comment
 * there acknowledged the omission in as many words, while the report still
 * returned degraded:false and presented the total as complete. Documenting a
 * hole is not closing it, and verify-indexer §4c is strict enough that even
 * restating that sentence here fails the gate — hence this paraphrase.
 * The gap grows without bound as markets graduate: the more successful the
 * platform, the more the revenue dashboard understates it. This is the same
 * blindness the HELD leg was added to fix, one lifecycle stage later.
 *
 * A graduated market with no recorded poolAddress is counted as UNACCOUNTED
 * rather than skipped, because "we could not look" and "there was nothing
 * there" are different facts and only one of them is safe to report as zero.
 */
async function evmPoolFeesWei(
  treasury: `0x${string}`
): Promise<{ wei: bigint | null; scanned: number; unaccounted: number; truncated: boolean }> {
  try {
    const rows = await prisma.tokenLaunch.findMany({
      // Graduated Robinhood markets of THIS network — the pinned scope, plus the
      // network row filter (a testnet row on production has no pool to read).
      where: { chain: "robinhood", status: "GRADUATED", AND: [ROBINHOOD_ROWS_OF_THIS_NETWORK] },
      select: { poolAddress: true },
      orderBy: { createdAt: "desc" },
      take: HELD_SCAN_LIMIT,
    });
    if (rows.length === 0) return { wei: 0n, scanned: 0, unaccounted: 0, truncated: false };
    const { createPublicClient, http } = await import("viem");
    const client = createPublicClient({ chain: robinhoodChain, transport: http() });
    let total = 0n;
    let scanned = 0;
    let unaccounted = 0;
    for (const r of rows) {
      if (!r.poolAddress || !/^0x[0-9a-fA-F]{40}$/.test(r.poolAddress)) {
        unaccounted += 1;
        continue;
      }
      try {
        total += await client.readContract({
          address: r.poolAddress as `0x${string}`,
          abi: CLAIMABLE_ABI,
          functionName: "claimable",
          args: [treasury],
        });
        scanned += 1;
      } catch {
        unaccounted += 1;
      }
    }
    // ⚠️ THE BOUND, REPORTED. The held leg beside this one already returns
    // `truncated` when it hits HELD_SCAN_LIMIT; this scan was bounded the same
    // way and said nothing, so pool fees past the 100th graduated market
    // vanished from the total with no signal at all.
    return {
      wei: total,
      scanned,
      unaccounted,
      truncated: rows.length >= HELD_SCAN_LIMIT,
    };
  } catch {
    return { wei: null, scanned: 0, unaccounted: 0, truncated: false };
  }
}

/** Unclaimed EVM treasury wei across the contracts that credit it. */
async function evmUnclaimedWei(treasury: `0x${string}`): Promise<bigint | null> {
  const curve = launchpadAddress();
  if (!curve) return null;
  try {
    const { createPublicClient, http } = await import("viem");
    const meta = CHAINS.robinhood;
    const client = createPublicClient({
      chain: {
        id: meta.evmChainId as number,
        name: meta.label,
        nativeCurrency: { name: meta.nativeSymbol, symbol: meta.nativeSymbol, decimals: 18 },
        rpcUrls: { default: { http: [evmRpcUrl("robinhood")] } },
      },
      transport: http(),
    });
    // The CURVE's claimable only. Post-graduation pool fees are read separately
    // by evmPoolFeesWei() and added by the caller — they used to be omitted
    // entirely while the total still reported itself complete.
    return await client.readContract({
      address: curve,
      abi: CLAIMABLE_ABI,
      functionName: "claimable",
      args: [treasury],
    });
  } catch {
    // A failed read is NOT zero. Returning null propagates to `degraded`.
    return null;
  }
}

/**
 * Sum protocol_fee_reserve across live Robinhood markets.
 *
 * Bounded to HELD_SCAN_LIMIT and the count is REPORTED, so an under-count is
 * visible rather than silent — the same discipline as the indexer's block
 * window. Returns null on any read failure, never 0.
 */
async function evmHeldWei(): Promise<{ wei: bigint | null; scanned: number; truncated: boolean }> {
  const curve = launchpadAddress();
  if (!curve) return { wei: null, scanned: 0, truncated: false };
  try {
  const rows = await prisma.tokenLaunch.findMany({
    where: { chain: "robinhood", AND: [ROBINHOOD_ROWS_OF_THIS_NETWORK], contractAddress: { not: null }, status: { not: "GRADUATED" } },
    select: { contractAddress: true },
    take: HELD_SCAN_LIMIT,
  });
  if (rows.length === 0) return { wei: 0n, scanned: 0, truncated: false };
    const { createPublicClient, http } = await import("viem");
    const client = createPublicClient({ chain: robinhoodChain, transport: http() });
    let total = 0n;
    for (const r of rows) {
      const m = await client.readContract({
        address: curve,
        abi: MARKETS_ABI,
        functionName: "markets",
        args: [r.contractAddress as `0x${string}`],
      });
      total += m[8]; // protocolFeeReserve
    }
    // `truncated` when we filled the bound exactly: there may be more markets
    // whose held fees are NOT in this figure, and a total that cannot say so is
    // an under-report wearing a precise number.
    return { wei: total, scanned: rows.length, truncated: rows.length >= HELD_SCAN_LIMIT };
  } catch {
    // Includes the DB read: it used to sit outside this block, so a Prisma
    // failure 500'd the entire treasury report instead of degrading one leg.
    return { wei: null, scanned: 0, truncated: false };
  }
}

/** Same for Solana: protocol_fee_reserve lives in each Market PDA. */
/** One market's Market-account bytes, or null when the account was unreadable. */
export type HeldMarketAccount = { mint: string; data: Buffer | Uint8Array | null };

/**
 * Sum `protocol_fee_reserve` across markets.
 *
 * Extracted from `solanaHeldLamports` so it can be driven against fixtures
 * rather than a live chain and a live database — the same reason
 * `aggregateSweep.computePatch` is exported and takes its connection in.
 */
export async function sumHeldProtocolFees(args: {
  markets: readonly HeldMarketAccount[];
  /**
   * Resolves true when the market is quote-denominated.
   *
   * MUST REJECT rather than resolve `false` on an inconclusive read — only a
   * definitive absence of the QuoteConfig account means SOL. A reader that
   * swallows its own errors into `false` puts the bug back one layer down, which
   * is the rule `classifyMarketDenomination` exists to hold in one place.
   */
  isQuoteMarket: (mint: string) => Promise<boolean>;
}): Promise<{ lamports: bigint; scanned: number; quoteWithheld: number }> {
  const { decodeMarketAccount } = await import("@/lib/solana/marketDecode");
  let lamports = 0n;
  let scanned = 0;
  let quoteWithheld = 0;
  for (const m of args.markets) {
    if (!m.data) continue;
    const decoded = decodeMarketAccount(m.data);
    if (!decoded) continue;
    // ⚠️ protocol_fee_reserve IS A u64 OF THE MARKET'S ASSET, NOT ALWAYS LAMPORTS.
    // On a quote market it holds the PAIR ASSET's base units: buy_v2 and sell_v2
    // both do `m.protocol_fee_reserve = m.protocol_fee_reserve.checked_add(
    // treasury_cut)` on the quote path, and graduate's own docblock says it is
    // "a u64 of the MARKET'S asset — quote base units once a QuoteConfig exists,
    // exactly as real_sol_reserves is."
    //
    // This loop used to add them all together, and treasuryReport then priced the
    // sum through nativeSpotToMicroUsd("SOLANA", ...). One USDC of held fee was
    // counted as 1_000_000 lamports = 0.001 SOL, so the treasury under-reported
    // a 6-decimal pair asset by ~1000x before the oracle even ran.
    //
    // WITHHELD, not converted: there is no server-side USD feed for a pair asset
    // — QUOTE_ASSETS[].usdFeed is deliberately null for some rows and the Pyth key
    // is still an open input — which is the same reason aggregateSweep withholds
    // a quote market's USD figures rather than pricing them off SOL.
    //
    // FAIL CLOSED: an unresolved probe withholds too. Counting an RPC failure as
    // SOL is exactly how a pair asset's base units get priced as lamports.
    let isQuote: boolean;
    try {
      isQuote = await args.isQuoteMarket(m.mint);
    } catch {
      isQuote = true;
    }
    if (isQuote) {
      quoteWithheld += 1;
      continue;
    }
    lamports += decoded.protocolFeeReserve;
    scanned += 1;
  }
  return { lamports, scanned, quoteWithheld };
}

async function solanaHeldLamports(): Promise<{
  lamports: bigint | null;
  scanned: number;
  truncated: boolean;
  /** Markets whose held fee is NOT in `lamports` because it is not lamports. */
  quoteWithheld: number;
  /** Why `lamports` is null, so the leg's reason can name it. */
  failure?: "no-rpc" | "undecodable" | "read-failed";
}> {
  try {
    // ⚠️ INSIDE THE TRY. This read sat OUTSIDE it — the exact bug the comment in
    // evmHeldWei above says was already fixed there. One half of a pair fixed,
    // the other left, so a transient Prisma error threw past this whole
    // function into the outer catch and nulled the Solana leg after the
    // getBalance and oracle reads had already succeeded.
    //
    // ⚠️ AND `LIVE`, NOT `not: GRADUATED`. The old filter admitted PENDING and
    // FAILED rows — and janitor.ts manufactures FAILED rows continuously from
    // abandoned drafts. With `take: 100` and NO orderBy, once a hundred such
    // rows exist an arbitrary hundred of them can be all that comes back; none
    // has a Market PDA, so `scanned === 0`, this returns null, and the whole
    // report degrades to `totalMicroUsd: null` PERMANENTLY while live markets
    // hold real fees. A launch only has a Market account once it is LIVE, so
    // that is the filter — and an explicit order makes the page deterministic
    // rather than whatever Postgres returns.
    const rows = await prisma.tokenLaunch.findMany({
      where: { chain: "solana", status: "LIVE" },
      select: { mint: true },
      orderBy: { createdAt: "desc" },
      take: HELD_SCAN_LIMIT,
    });
    if (rows.length === 0) return { lamports: 0n, scanned: 0, truncated: false, quoteWithheld: 0 };
    const { Connection, PublicKey } = await import("@solana/web3.js");
    const { deriveSigmaMarket } = await import("@/lib/solana/programs");
    const { decodeMarketAccount } = await import("@/lib/solana/marketDecode");
    const rpc = process.env.SOLANA_MAINNET_RPC_URL ?? process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
    if (!rpc) return { lamports: null, scanned: 0, truncated: false, quoteWithheld: 0, failure: "no-rpc" };
    const conn = new Connection(rpc, "confirmed");
    const pdas = rows.map((r) => deriveSigmaMarket(new PublicKey(r.mint))[0]);
    // Batched: getMultipleAccounts caps at 100, which is also HELD_SCAN_LIMIT.
    const infos = await conn.getMultipleAccountsInfo(pdas);
    const { deriveSigmaQuoteConfig } = await import("@/lib/solana/programs");
    const { classifyMarketDenomination } = await import("@/lib/launchpad/quoteDenomination");
    const { lamports: total, scanned, quoteWithheld } = await sumHeldProtocolFees({
      markets: rows.map((r, i) => ({ mint: r.mint, data: infos[i]?.data ?? null })),
      // One classifier, one rule: "sol" only on a definitive absence. Anything
      // else — a rejected read, a decode that throws — propagates, and the caller
      // above withholds. Existence is the whole question, so the decode is trivial.
      isQuoteMarket: async (mint) => {
        const [quoteConfigPda] = deriveSigmaQuoteConfig(new PublicKey(mint));
        const denom = await classifyMarketDenomination({
          quoteConfigPda,
          getAccountInfo: (k) => conn.getAccountInfo(k, "confirmed"),
          decodeQuoteConfig: () => ({
            quoteMint: quoteConfigPda,
            quoteTokenProgram: quoteConfigPda,
          }),
        });
        return denom.kind === "quote";
      },
    });
    // NOT zero when nothing decoded. Rows existed but no Market account was
    // readable, which is "could not measure", and reporting $0.00 for it is the
    // same false-precision this module exists to avoid.
    // ⚠️ scanned === 0 NOW HAS TWO CAUSES AND THEY ARE NOT THE SAME ANSWER.
    // It used to mean only "rows existed but no Market account decoded", which is
    // "could not measure" — null, because reporting $0.00 for it is the false
    // precision this module exists to avoid. Since the denomination split it ALSO
    // happens when every market decoded fine and all of them were quote-denominated,
    // which is a real measurement: zero lamports are held, and N markets are
    // withheld. Returning "undecodable" for that would report a failure where there
    // is none, and hide the withheld count behind a null.
    if (scanned === 0 && quoteWithheld === 0) {
      return { lamports: null, scanned: 0, truncated: false, quoteWithheld: 0, failure: "undecodable" };
    }
    return {
      lamports: total,
      scanned,
      truncated: rows.length >= HELD_SCAN_LIMIT,
      quoteWithheld,
    };
  } catch {
    return { lamports: null, scanned: 0, truncated: false, quoteWithheld: 0, failure: "read-failed" };
  }
}

export async function treasuryReport(): Promise<TreasuryReport> {
  const [booked, collected] = await Promise.all([platformFeeTotal(), platformFeeCollectedTotal()]);
  const legs: TreasuryLeg[] = [];

  // ── Robinhood ──
  const evmTreasury = process.env.NEXT_PUBLIC_PLATFORM_TREASURY_EVM;
  if (evmTreasury && /^0x[0-9a-fA-F]{40}$/.test(evmTreasury)) {
    const wei = await evmUnclaimedWei(evmTreasury as `0x${string}`);
    const held = await evmHeldWei();
    // Post-graduation house fees live in each SigmaPool, not on the curve. A
    // null on either side makes the WHOLE unclaimed figure null: adding a
    // readable half to an unreadable one produces a confident under-report,
    // which is the failure this module exists to avoid.
    const pools = await evmPoolFeesWei(evmTreasury as `0x${string}`);
    const curveAndPools = wei === null || pools.wei === null ? null : wei + pools.wei;
    const unclaimed =
      curveAndPools === null ? null : await nativeSpotToMicroUsd("ROBINHOOD", curveAndPools);
    const heldUsd = held.wei === null ? null : await nativeSpotToMicroUsd("ROBINHOOD", held.wei);
    legs.push({
      chain: "robinhood",
      unclaimedMicroUsd: unclaimed && unclaimed.ok ? unclaimed.microUsd : null,
      heldMicroUsd: heldUsd && heldUsd.ok ? heldUsd.microUsd : null,
      heldMarketsScanned: held.scanned,
      heldTruncated: held.truncated,
      // ⚠️ NOT YET SPLIT ON THIS CHAIN, AND THE ZERO IS A PLACEHOLDER RATHER THAN A
      // MEASUREMENT. evmHeldWei sums the same protocolFeeReserve field across every
      // Robinhood market and prices it through nativeSpotToMicroUsd("ROBINHOOD"),
      // so a non-native EVM pair has the identical defect at 1e18/1e6 = 1e12. It is
      // unreachable today (TRANSPORT_SUPPORT.robinhood.nonNative is false) and the
      // probe is a contract read rather than a PDA existence check, which is a
      // different piece of work; tracked rather than faked.
      heldQuoteWithheld: 0,
      poolsScanned: pools.scanned,
      poolsUnaccounted: pools.unaccounted,
      poolsTruncated: pools.truncated,
      // A pool we could not reach is revenue this figure cannot see, so it has
      // to carry a reason like any other partial read.
      //
      // ⚠️ AND SO DOES A SCAN THAT STOPPED AT ITS BOUND. poolsTruncated and
      // heldTruncated both degrade the total (see `degraded` below), and this
      // reason considered neither: a report short ONLY because a scan hit
      // HELD_SCAN_LIMIT published `total: null`, `degraded: true` and no reason
      // at all — withholding a number for a cause the code knew and never said.
      ...(() => {
        const reasons: string[] = [];
        if (pools.unaccounted > 0) {
          reasons.push(
            `${pools.unaccounted} graduated market(s) have no readable pool — post-graduation fees are missing from this total.`
          );
        }
        if (pools.truncated) {
          reasons.push(
            `The pool scan stopped at its limit of ${HELD_SCAN_LIMIT} graduated markets — fees in any beyond it are missing from this total.`
          );
        }
        if (held.truncated) {
          reasons.push(
            `The held-fee scan stopped at its limit of ${HELD_SCAN_LIMIT} live markets — fees held in any beyond it are missing from this total.`
          );
        }
        if (!(unclaimed && unclaimed.ok && heldUsd && heldUsd.ok)) {
          reasons.push("Could not read or price part of the Robinhood treasury.");
        }
        return reasons.length > 0 ? { reason: reasons.join(" ") } : {};
      })(),
    });
  } else {
    legs.push({
      chain: "robinhood",
      unclaimedMicroUsd: null,
      heldMicroUsd: null,
      heldMarketsScanned: 0,
      heldTruncated: false,
      heldQuoteWithheld: 0,
      poolsScanned: 0,
      poolsUnaccounted: 0,
      poolsTruncated: false,
      reason: "NEXT_PUBLIC_PLATFORM_TREASURY_EVM is not set.",
    });
  }

  // ── Solana ──
  // The treasury is a plain wallet, so its unclaimed balance IS its lamport
  // balance — the program pays it directly rather than accruing a claim. It is
  // read through the same conversion so both chains land in one unit.
  const solTreasury = process.env.NEXT_PUBLIC_PLATFORM_TREASURY;
  if (!solTreasury) {
    legs.push({
      chain: "solana",
      unclaimedMicroUsd: null,
      heldMicroUsd: null,
      heldMarketsScanned: 0,
      heldTruncated: false,
      heldQuoteWithheld: 0,
      poolsScanned: 0,
      poolsUnaccounted: 0,
      poolsTruncated: false,
      reason: "NEXT_PUBLIC_PLATFORM_TREASURY is not set.",
    });
  } else {
    try {
      const { Connection, PublicKey } = await import("@solana/web3.js");
      const rpc = process.env.SOLANA_MAINNET_RPC_URL ?? process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
      if (!rpc) throw new Error("no Solana RPC configured");
      const lamports = await new Connection(rpc, "confirmed").getBalance(new PublicKey(solTreasury));
      const priced = await nativeSpotToMicroUsd("SOLANA", BigInt(lamports));
      const held = await solanaHeldLamports();
      const heldUsd = held.lamports === null ? null : await nativeSpotToMicroUsd("SOLANA", held.lamports);
      legs.push({
        chain: "solana",
        unclaimedMicroUsd: priced.ok ? priced.microUsd : null,
        heldMicroUsd: heldUsd && heldUsd.ok ? heldUsd.microUsd : null,
        heldMarketsScanned: held.scanned,
        heldTruncated: held.truncated,
        heldQuoteWithheld: held.quoteWithheld,
        poolsScanned: 0,
        poolsUnaccounted: 0,
        poolsTruncated: false,
        // ⚠️ THE REASON NAMES WHAT FAILED. This said "SOL/USD rate unavailable."
        // whenever the held figure was missing — including when the held READ
        // failed a moment after the same oracle had priced the treasury
        // balance, so an operator went to check an oracle that was healthy. And
        // it said nothing of a held scan stopped at its bound.
        ...(() => {
          const reasons: string[] = [];
          if (!priced.ok || (heldUsd !== null && !heldUsd.ok)) reasons.push("SOL/USD rate unavailable.");
          if (held.lamports === null) {
            reasons.push(
              held.failure === "no-rpc"
                ? "No Solana RPC is configured, so the fees held in live markets could not be read."
                : held.failure === "undecodable"
                  ? "Live markets exist but no Market account decoded — the fees they hold are unmeasured."
                  : "The held-fee read failed (database or RPC) — the fees held in live markets are unmeasured."
            );
          }
          if (held.truncated) {
            reasons.push(
              `The held-fee scan stopped at its limit of ${HELD_SCAN_LIMIT} live markets — fees held in any beyond it are missing from this total.`
            );
          }
          // ⚠️ A WITHHELD MARKET IS REVENUE THIS FIGURE CANNOT SEE, so it carries a
          // reason like any other partial read. Before the denomination split those
          // markets were not withheld at all: their pair-asset base units were added
          // straight into the lamport total and priced at the SOL rate, so the number
          // was complete-looking and wrong rather than short and honest.
          if (held.quoteWithheld > 0) {
            reasons.push(
              `${held.quoteWithheld} quote-denominated market(s) hold fees in their pair asset, not lamports — ` +
                "withheld because no server-side USD feed exists for a pair asset, so they are not in this total."
            );
          }
          return reasons.length > 0 ? { reason: reasons.join(" ") } : {};
        })(),
      });
    } catch (e) {
      legs.push({
        chain: "solana",
        unclaimedMicroUsd: null,
        heldMicroUsd: null,
        heldMarketsScanned: 0,
      heldTruncated: false,
      heldQuoteWithheld: 0,
      poolsScanned: 0,
      poolsUnaccounted: 0,
      poolsTruncated: false,
        reason: `Could not read the treasury balance: ${(e as Error).message}`,
      });
    }
  }

  // Degraded if EITHER figure on any leg is missing. Held is not optional
  // colour: during bonding it IS the protocol's earnings, so a total that
  // silently omits it is the same understatement the reader had before.
  // ⚠️ poolsUnaccounted BELONGS HERE, and the field's own docstring says so:
  // "NON-ZERO MEANS THE TOTAL IS AN UNDER-REPORT". It was excluded, so a report
  // that had ALREADY ADMITTED it could not see some pools published a
  // `totalMicroUsd` as if it were complete — a number the reader has no way to
  // know is short, produced by code that knows exactly how short it is.
  //
  // Post-graduation house fees accrue in each SigmaPool's own
  // claimable[treasury], not on the curve, so one unreachable pool is revenue
  // missing from the total with nothing on the surface to say so.
  // ⚠️ AND heldTruncated BELONGS HERE TOO — IT WAS THE LARGER LEG LEFT OPEN.
  // poolsTruncated was added to close the pool half of exactly this hole, and
  // its own docstring says it is "the same signal the held leg already
  // carries". The held leg's docstring is even plainer: "A silent truncation is
  // an under-report with a precise number attached." Both were true, and only
  // one was wired in. A held scan that stopped at HELD_SCAN_LIMIT therefore
  // published `totalMicroUsd` as a complete figure while `heldTruncated: true`
  // sat in the same JSON response — 150 live markets at 0.1 ETH each report 10
  // ETH of a real 15 and call it the total. Fixing one of two call sites and
  // leaving the bigger one is the shape of defect this whole pass keeps finding.
  const degraded = legs.some(
    (l) =>
      l.unclaimedMicroUsd === null ||
      l.heldMicroUsd === null ||
      l.heldTruncated ||
      l.poolsUnaccounted > 0 ||
      l.poolsTruncated ||
      // ⚠️ A WITHHELD QUOTE MARKET DEGRADES THE TOTAL, exactly as an unreadable pool
      // does. Both are revenue the figure cannot see, and this list is what stops a
      // short total presenting itself as complete. Without this line the split would
      // be inert: heldQuoteWithheld would be reported and the total would still add
      // up as though nothing were missing — which is the failure the previous
      // behaviour had, just relabelled.
      l.heldQuoteWithheld > 0
  );
  const totalMicroUsd = degraded
    ? null
    : booked +
      collected +
      legs.reduce((a, l) => a + (l.unclaimedMicroUsd ?? 0n) + (l.heldMicroUsd ?? 0n), 0n);

  return { bookedMicroUsd: booked, collectedMicroUsd: collected, legs, totalMicroUsd, degraded };
}
