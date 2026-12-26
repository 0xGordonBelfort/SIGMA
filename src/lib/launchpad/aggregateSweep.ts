// aggregateSweep — recomputes the cached USD-denominated aggregates
// (lastPriceUsd, marketCapUsd, volume24hUsd, change24hPct) on every
// TokenLaunch row. Runs from the indexer's periodic 5-minute tick.
//
// Why a periodic recompute when we have a live event stream?
//   • lastPriceUsd derives from on-chain virtual reserves + the
//     SOL/USD oracle — the oracle moves continuously, so even if
//     no trades happened in 5 minutes, the USD value should refresh.
//   • volume24hUsd is a rolling-window aggregate, not a counter —
//     trades older than 24h need to fall OUT of the window, which
//     no event-driven path can express. Periodic recompute is the
//     correct shape.
//   • Self-healing: if a TradeEvent was missed (WS drop, partial
//     RPC reply), the sweep reconciles by reading the canonical
//     on-chain Market account state.
//
// GRADUATED TOKENS TRADE ON THE AMM, NOT THE CURVE. The program
// finalizes the virtual reserves at graduation and the TokenTrade tape
// stops there, so a curve-only sweep froze every graduated token's
// price, market cap and 24h volume at the graduation moment while it
// kept trading. Spot price therefore comes from the on-chain DEX pool
// reserves once a launch is GRADUATED, and the 24h aggregates sum BOTH
// tapes (TokenTrade + DexSwap). Same reasoning — and the same unit
// conventions — as /api/launchpad/[mint]/trades.
//
// The sweep is intentionally tolerant — one launch failing doesn't
// abort the whole pass. Each row gets its own try/catch + a
// per-launch log line so operators can spot pattern failures.

import type {
  PrismaClient,
  TokenLaunch,
  TokenLaunchStatus,
} from "@prisma/client";
import type { Connection } from "@solana/web3.js";
import { Prisma } from "@prisma/client";
import { PublicKey } from "@solana/web3.js";
import { deriveSigmaMarket, deriveSigmaQuoteConfig } from "@/lib/solana/programs";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import { classifyMarketDenomination } from "@/lib/launchpad/quoteDenomination";
import { deriveDexPool, isDexConfigured } from "@/lib/solana/dexPrograms";
import { decodeMintSupply, decodePoolAccount } from "@/lib/solana/dexPoolDecode";
import { fetchSolUsd, SolOracleError } from "./solUsdOracle";

const LAMPORTS_PER_SOL = 1_000_000_000n;
const TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS

export interface SweepStats {
  launchesScanned: number;
  launchesUpdated: number;
  errors: number;
  solUsd: number | null;
}

export async function runAggregateSweep(
  prisma: PrismaClient,
  connection: Connection
): Promise<SweepStats> {
  // SOL/USD up front — if the oracle is dead we still run the
  // sweep but emit nullable USD fields. Holders + circulating
  // counts don't depend on USD so the row update is partial-safe.
  let solUsd: number | null = null;
  try {
    solUsd = await fetchSolUsd();
  } catch (e) {
    if (e instanceof SolOracleError) {
      console.warn(`[sweep] SOL/USD oracle failed (${e.code}): ${e.message}`);
    } else {
      console.warn("[sweep] SOL/USD oracle failed:", e);
    }
  }

  const launches = await prisma.tokenLaunch.findMany({
    // ⚠️ SOLANA ONLY. This sweep prices from Solana Market/pool accounts and
    // sums the Solana trade tapes. Without the filter it also walked Robinhood
    // rows, found no Solana state and no tape, and NULLED the price and market
    // cap the EVM indexer had just written — two writers, one column, opposite
    // answers, last one wins. /api/launchpad/evm/cron/sync owns chain 4663.
    where: { status: { in: ["LIVE", "GRADUATED"] }, chain: "solana" },
    select: {
      id: true,
      mint: true,
      kind: true,
      status: true,
      graduatedAt: true,
      raisedLamports: true,
      virtualSolLamports: true,
      virtualTokenRaw: true,
      lastPriceUsd: true,
      // Selected so a market that BECOMES quote-denominated can have its stale
      // SOL-rate figures CLEARED rather than merely not-rewritten. See the
      // isQuoteMarket block below.
      marketCapUsd: true,
      volume24hUsd: true,
      change24hPct: true,
      createdAt: true,
    },
  });

  let updated = 0;
  let errors = 0;
  const cutoff24h = new Date(Date.now() - 24 * 60 * 60_000);

  for (const launch of launches) {
    try {
      const patch = await computePatch(
        launch,
        solUsd,
        cutoff24h,
        prisma,
        connection
      );
      if (patch && Object.keys(patch).length > 0) {
        await prisma.tokenLaunch.update({
          where: { id: launch.id },
          data: patch,
        });
        updated++;
      }
    } catch (e) {
      errors++;
      console.warn(
        `[sweep] update for mint ${launch.mint} failed:`,
        (e as Error).message
      );
    }
  }

  return {
    launchesScanned: launches.length,
    launchesUpdated: updated,
    errors,
    solUsd,
  };
}

/* ── Per-launch patch computation ──────────────────────────── */

interface LaunchRow {
  id: string;
  mint: string;
  kind: "PUMP_MAX" | "FAIR_LAUNCH";
  status: TokenLaunchStatus;
  /** Stamped when the row first learns of graduation; used to avoid
   *  re-stamping a row the sweep is correcting from chain. */
  graduatedAt: Date | null;
  raisedLamports: bigint;
  virtualSolLamports: bigint;
  virtualTokenRaw: bigint;
  lastPriceUsd: Prisma.Decimal | null;
  marketCapUsd: Prisma.Decimal | null;
  volume24hUsd: Prisma.Decimal | null;
  change24hPct: Prisma.Decimal | null;
  createdAt: Date;
}

/** Exported for scripts/verify-sweep-desync.ts — the desync case cannot be
 *  reached through runAggregateSweep without a live DB, and a guard whose
 *  failure mode is "reports a plausible number" has to be exercised, not read. */
export async function computePatch(
  launch: LaunchRow,
  solUsd: number | null,
  cutoff24h: Date,
  prisma: PrismaClient,
  connection: Connection
): Promise<Partial<Prisma.TokenLaunchUpdateInput>> {
  const patch: Partial<Prisma.TokenLaunchUpdateInput> = {};
  /**
   * Graduation as the CHAIN reports it. Null when the Market account could not
   * be read at all — which is different from "not graduated" and must not be
   * collapsed into it.
   */
  let chainGraduated: boolean | null = null;

  // ── On-chain reconciliation ────────────────────────────
  // Read the canonical Market account so an in-flight WS gap
  // doesn't leave our virtual reserves stale.
  try {
    const [marketPda] = deriveSigmaMarket(new PublicKey(launch.mint));
    const acc = await connection.getAccountInfo(marketPda, "confirmed");
    if (acc) {
      const snap = decodeMarketAccount(acc.data);
      if (snap) {
        // Only patch if the on-chain values differ from what we
        // have in the DB — saves write traffic on quiet tokens.
        if (snap.virtualSol !== launch.virtualSolLamports) {
          patch.virtualSolLamports = snap.virtualSol;
        }
        if (snap.virtualToken !== launch.virtualTokenRaw) {
          patch.virtualTokenRaw = snap.virtualToken;
        }
        // ⚠️ GRADUATION COMES FROM THE CHAIN, NOT THE MIRROR.
        // This function decoded `snap.finalized` / `snap.status` here and then
        // asked the DB whether the market had graduated, 100 lines later. A row
        // still saying LIVE for a market that graduated on chain — a dropped
        // Graduated event is enough, and sigma-indexer logs and DISCARDS one for
        // an unindexed mint — was priced off virtual reserves that graduate()
        // never touches. Frozen at the graduation price, rewritten every sweep
        // with a fresh updatedAt so nothing looked stale.
        //
        // The DB is a cache. Read the chain, and HEAL the mirror while here:
        // the sweep already writes a patch, and a status correction is additive.
        //
        // ⚠️ GRADUATED MEANS THE POOL EXISTS, NOT THE CURVE SOLD OUT. Since
        // review L-4 the program sets `finalized` at SELLOUT, while `status`
        // stays Active until graduate() and the DEX pool is seeded only by
        // migrate(). GRADUATED flips every swap panel to dex.swap
        // (useTokenTrade isAmm), so promoting at sellout routed trades to a
        // pool that did not exist yet (POOL_NOT_FOUND) for the whole window
        // until the keeper ran graduate + init_pool + migrate. A sold-out,
        // un-migrated market keeps its row as is; its curve price is final.
        chainGraduated = snap.status === "graduated" && snap.migrated;
        if (chainGraduated && launch.status !== "GRADUATED") {
          console.warn(
            `[sweep] ${launch.mint} is graduated on chain but the row says ${launch.status} — correcting`
          );
          patch.status = "GRADUATED";
          if (!launch.graduatedAt) patch.graduatedAt = new Date();
        } else if (!chainGraduated && launch.status === "GRADUATED") {
          // The reverse heal, for rows written GRADUATED before the pool
          // existed (the pre-F211 indexer flipped at graduate() / sellout).
          // Only on a SUCCESSFUL read that says not-migrated — a failed read
          // leaves `snap` null and never reaches here. `migrated` is one-way
          // on chain, so this cannot oscillate.
          console.warn(
            `[sweep] ${launch.mint} row says GRADUATED but the chain has no migrated pool — reverting to LIVE`
          );
          patch.status = "LIVE";
        }
        // ── THE PRESALE RAISE, WHICH NOTHING ELSE EVER WRITES ──
        // raisedLamports drives the curve-fill / raise bar (terminal board,
        // launchpad newest, metadata). Its ONLY writer is the indexer's
        // handleTrade increment, and a fixed-raise presale never emits a
        // Traded event — lib.rs:195-229 emits PresaleContributed and returns.
        // So a presale's bar sat at 0 no matter how much had actually been
        // raised. total_contributed is the on-chain truth and it is right
        // here in the snapshot.
        //
        // ABSOLUTE, never increment. Setting the on-chain value is replay-safe
        // by construction: running this sweep twice writes the same number,
        // which is the property the raisedLamports double-count finding
        // (F-series, handleTrade) exists because increments do not have.
        //
        // ⚠️ GATED ON launchMode, NOT ON launch.kind. The DB has two kinds and
        // the program has THREE modes (state.rs:5-12): the indexer maps
        // buf[72] === 0 ? FAIR_LAUNCH : PUMP_MAX, so PresaleFixed=1 AND
        // PresaleWhitelist=2 both land on PUMP_MAX. PresaleWhitelist is a real
        // bonding-curve launch — it emits Traded events, so handleTrade DOES
        // accumulate its raisedLamports — while total_contributed is written
        // only inside the PresaleFixed branch (lib.rs:221) and stays 0 for it
        // forever. Keying on kind would therefore overwrite a whitelist
        // launch's real raise with 0 on every single sweep. No such launch
        // exists today (useSigma.ts:567 — "both UI modes today create with a
        // zeroed root"), so this is latent, and it would activate the moment
        // that follow-up ships.
        const LAUNCH_MODE_PRESALE_FIXED = 1;
        if (snap.launchMode === LAUNCH_MODE_PRESALE_FIXED) {
          if (snap.totalContributed !== launch.raisedLamports) {
            patch.raisedLamports = snap.totalContributed;
          }
        } else if (snap.realSolReserves !== launch.raisedLamports) {
          // ── CURVE MODES (FairLaunch=0, PresaleWhitelist=2) ──
          // The other half of the same field, and the half that had NO
          // reconciler. handleTrade's delta could not agree with chain even in
          // principle: lib.rs buy() emits sol_amount = sol_for_curve + fee but
          // adds only sol_for_curve to real_sol_reserves, and sell() emits
          // sol_amount = sol_out (fee-net) while subtracting sol_out_gross.
          // The fee goes to the treasury in a separate transfer both ways, so
          // the summed deltas run ABOVE chain by trade_fee_bps of cumulative
          // volume (1.30% at the constants.rs default) and grow with churn.
          //
          // real_sol_reserves is not a nicety here: graduate() requires
          // `real_sol >= config.graduation_sol_threshold` (85 SOL), and that is
          // the exact denominator /api/terminal/board and /api/launchpad/newest
          // divide this column by. Drift therefore fills the bar to 100% on a
          // market graduate() still refuses.
          //
          // ABSOLUTE, never increment — same replay-safety argument as the
          // PresaleFixed branch. Safe for GRADUATED rows: real_sol_reserves is
          // written in exactly three places (create sets 0, buy adds, sell
          // subtracts); neither graduate() nor migrate() decrements it, so a
          // graduated launch keeps its ~85 SOL and no historical raise is
          // zeroed. Launches with no on-chain Market account (seeds, fixtures)
          // never reach here — the enclosing `if (acc)` skips them.
          patch.raisedLamports = snap.realSolReserves;
        }
      }
    }
  } catch (e) {
    // RPC failures here are non-fatal; we fall back to the cached
    // virtual reserves we already have.
    console.warn(
      `[sweep] on-chain read for ${launch.mint} failed (continuing):`,
      (e as Error).message
    );
  }

  // ── lastPriceUsd ───────────────────────────────────────
  // Spot price in SOL per whole token, then converted to USD with the
  // oracle. The AMM pool wins whenever it can be read: once a launch
  // GRADUATES the curve's virtual reserves are finalized on chain, so
  // pricing off them pins the token to its graduation price forever.
  // Same source of truth as the pricing decision below — this used to read
  // launch.status independently, so a desynced mirror skipped the pool read AND
  // fell through to the curve.
  const ammPriceSol = await fetchDexPoolPriceSol(launch, connection, chainGraduated);

  const virtualSol =
    (patch.virtualSolLamports as bigint | undefined) ??
    launch.virtualSolLamports;
  const virtualToken =
    (patch.virtualTokenRaw as bigint | undefined) ??
    launch.virtualTokenRaw;

  // ⚠️ A GRADUATED MARKET MUST NEVER FALL BACK TO THE CURVE.
  // The comment above says exactly why the AMM has to win — and then this used
  // to be `ammPriceSol ?? reserveSpotPriceSol(...)`, which does the opposite the
  // moment the pool read fails. fetchDexPoolPriceSol returns null for four
  // different reasons (DEX program id unset, missing account, decode failure,
  // RPC throw) and the caller cannot tell them apart, so an unset
  // NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID silently pinned every graduated token to
  // its graduation price — rewritten every sweep with a fresh updatedAt, so
  // nothing ever looked stale, while portfolios valued the position off it.
  //
  // Fail closed: leave the previous figure alone and let the next sweep try
  // again. This is the same rule the EVM indexer already follows with
  // GRADUATED_POOL_UNKNOWN; the Solana half wrote instead of skipping.
  // Chain first; the mirror only when the chain could not be read. A failed
  // read is not evidence of anything, so it falls back rather than deciding.
  const isGraduated = chainGraduated ?? launch.status === "GRADUATED";

  // ── WHICH ASSET ARE THESE u64s IN? ────────────────────────────────────────
  // ⚠️ THIS FILE PRICED EVERY MARKET AT THE SOL RATE, AND IT IS THE PRODUCT'S
  //    ONLY PRICE SOURCE.
  // `reserveSpotPriceSol` does `Number(raw) / LAMPORTS_PER_SOL` and the caller
  // multiplies by the SOL/USD oracle. On a quote-denominated market
  // `virtual_sol`, `pool.sol_reserves` and `TokenTrade.solLamports` all count the
  // PAIR ASSET's base units at QuoteConfig.quote_decimals — so the figure was
  // wrong on the divisor AND on the price. A 6-decimal pair asset came out ~1,200x
  // off, and it was written to lastPriceUsd / marketCapUsd / volume24hUsd with a
  // fresh updatedAt, so it never looked stale while the terminal board ranked on it.
  //
  // /api/portfolio/lp was fixed for exactly this and THIS CALLER WAS MISSED —
  // lpValuation.ts states the rule it left unapplied: "the same rule applies to a
  // figure derived from the wrong ASSET, not just a stale price."
  //
  // WITHHELD, not converted: no server-side USD feed exists for a pair asset
  // (QUOTE_ASSETS[].usdFeed is deliberately null for some, and the Pyth key is
  // still an open input). Withholding leaves the previous value alone rather than
  // writing 0 — a quote market never had a valid USD figure to begin with, since
  // init_quote_config requires total_contributed == 0.
  //
  // FAIL CLOSED. classifyMarketDenomination answers "sol" only on a DEFINITIVE
  // absence and propagates everything else, so an RPC failure lands in the catch
  // below and withholds rather than pricing — the same rule the keeper's probe
  // follows, and the reason that classifier exists instead of a local try/catch.
  let isQuoteMarket: boolean;
  try {
    const [quoteConfigPda] = deriveSigmaQuoteConfig(new PublicKey(launch.mint));
    const denom = await classifyMarketDenomination({
      quoteConfigPda,
      getAccountInfo: (k) => connection.getAccountInfo(k, "confirmed"),
      // Existence is the whole question here; nothing downstream reads the
      // fields, so the decode is trivial. The "only a definitive null means SOL"
      // rule stays in one place.
      decodeQuoteConfig: () => ({ quoteMint: quoteConfigPda, quoteTokenProgram: quoteConfigPda }),
    });
    isQuoteMarket = denom.kind === "quote";
  } catch (e) {
    console.warn(
      `[sweep] ${launch.mint}: could not establish denomination, withholding USD figures:`,
      e instanceof Error ? e.message : e
    );
    isQuoteMarket = true; // unresolved is NOT "SOL"
  }

  // ⚠️ WITHHOLDING A NEW FIGURE IS NOT THE SAME AS RETRACTING THE OLD ONE, AND
  //    THE COMMIT THAT ADDED THE WITHHOLD GOT THIS WRONG.
  // 2d39f363 argued the stale case away: "a quote market never had a valid USD
  // figure anyway, since init_quote_config requires total_contributed == 0."
  // That requires no TRADES. It does not require no PRICE. This sweep prices off
  // VIRTUAL reserves, which start at INIT_VIRTUAL_SOL when the market is created,
  // so a launch with zero trades still gets lastPriceUsd written on its FIRST
  // sweep. init_quote_config then runs, the gates below start skipping, and that
  // SOL-rate figure stays in the row forever — never recomputed, never cleared,
  // carrying whatever updatedAt it already had.
  //
  // Which is precisely the failure mode the withhold exists to kill: a plausible
  // wrong number, still served. So CLEAR the four columns, and clear only the
  // ones actually set, so a quote market does not take a pointless write on every
  // sweep.
  if (isQuoteMarket) {
    if (launch.lastPriceUsd !== null) patch.lastPriceUsd = null;
    if (launch.marketCapUsd !== null) patch.marketCapUsd = null;
    if (launch.volume24hUsd !== null) patch.volume24hUsd = null;
    if (launch.change24hPct !== null) patch.change24hPct = null;
  }
  const priceSol =
    ammPriceSol ??
    (!isGraduated && virtualToken > 0n
      ? reserveSpotPriceSol(virtualSol, virtualToken)
      : null);

  if (!isQuoteMarket && priceSol !== null && solUsd !== null) {
    const priceUsd = priceSol * solUsd;
    if (Number.isFinite(priceUsd) && priceUsd > 0) {
      patch.lastPriceUsd = new Prisma.Decimal(priceUsd.toFixed(12));

      // Market cap = the whole coin × price (founder 2026-12-25): every token
      // the mint has, what the curve and the pool still hold included, and a
      // pre-launch's or a Zero Capital grant's extra tokens too. It is what the
      // contracts count (Big Red's automatic fire, the Zero Capital unlock, the
      // large pool's fee line), so a coin reaches a cap on screen when it
      // reaches it on chain. A mint that can't be read leaves the last cap alone.
      const supply = await fetchMintSupply(launch.mint, connection);
      if (supply !== null) {
        const marketCap = (Number(supply) / 10 ** TOKEN_DECIMALS) * priceUsd;
        if (Number.isFinite(marketCap)) {
          patch.marketCapUsd = new Prisma.Decimal(marketCap.toFixed(6));
        }
      }
    }
  } else if (priceSol === null && virtualToken === 0n) {
    // Defensive: zero virtual reserves shouldn't happen for LIVE
    // tokens but if it does we null the USD fields rather than
    // emitting Infinity. A graduated token with a readable pool never
    // lands here — its reserves are supposed to be spent.
    patch.lastPriceUsd = null;
    patch.marketCapUsd = null;
  }

  // ── volume24hUsd + change24hPct ────────────────────────
  // Rolling 24h volume — sum of the SOL leg across BOTH tapes in the
  // window, converted to USD. We also pull the OLDEST fill's price to
  // compute the 24h change vs the current spot price.
  //
  // Both tapes are read for EVERY launch, not just GRADUATED ones: the
  // status flip is indexer-driven and can land mid-window, so gating
  // the DexSwap read on status would silently drop the AMM fills of a
  // token that graduated between sweeps.
  if (!isQuoteMarket && solUsd !== null) {
    const [curveFills, swapFills] = await Promise.all([
      prisma.tokenTrade.findMany({
        where: { mint: launch.mint, createdAt: { gte: cutoff24h } },
        select: {
          solLamports: true,
          pricePerToken: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.dexSwap.findMany({
        where: { mint: launch.mint, createdAt: { gte: cutoff24h } },
        select: {
          solLamports: true,
          tokensRaw: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    let volumeLamports = 0n;
    for (const t of curveFills) volumeLamports += t.solLamports;
    for (const s of swapFills) volumeLamports += s.solLamports;
    const volumeSol = Number(volumeLamports) / Number(LAMPORTS_PER_SOL);
    const volumeUsd = volumeSol * solUsd;
    if (Number.isFinite(volumeUsd) && volumeUsd >= 0) {
      patch.volume24hUsd = new Prisma.Decimal(volumeUsd.toFixed(6));
    }
    // 24h change — compare the earliest fill's price in the
    // window vs the current lastPriceUsd we just computed (or
    // the existing value if we didn't recompute).
    const currentUsd =
      patch.lastPriceUsd instanceof Prisma.Decimal
        ? Number(patch.lastPriceUsd)
        : launch.lastPriceUsd
          ? Number(launch.lastPriceUsd)
          : null;
    const oldestCurve = curveFills[0];
    const oldestSwap = swapFills[0];
    let oldestSolPerToken: number | null = null;
    if (
      oldestCurve &&
      (!oldestSwap ||
        oldestCurve.createdAt.getTime() <= oldestSwap.createdAt.getTime())
    ) {
      // pricePerToken is lamports-per-token × 1e12 (raw). Convert
      // to USD: (price/1e12) lamports/token * (1/1e9) SOL/lamport
      // / (1/10^6) tokens/raw = sol_per_whole_token * solUsd.
      const oldestRaw = Number(oldestCurve.pricePerToken);
      oldestSolPerToken = oldestRaw / 1e12 / 1e9 / (1 / 10 ** TOKEN_DECIMALS);
    } else if (oldestSwap) {
      // DexSwap carries no price column — derive the realized rate
      // from the fill itself (SOL in/out over tokens out/in), the same
      // derivation /api/launchpad/[mint]/trades uses.
      const tokensWhole = Number(oldestSwap.tokensRaw) / 10 ** TOKEN_DECIMALS;
      if (tokensWhole > 0) {
        oldestSolPerToken =
          Number(oldestSwap.solLamports) /
          Number(LAMPORTS_PER_SOL) /
          tokensWhole;
      }
    }
    if (oldestSolPerToken !== null && currentUsd !== null && currentUsd > 0) {
      const oldestUsd = oldestSolPerToken * solUsd;
      if (oldestUsd > 0 && Number.isFinite(oldestUsd)) {
        const pct = ((currentUsd - oldestUsd) / oldestUsd) * 100;
        if (Number.isFinite(pct)) {
          // ── CLAMP: THIS FIELD SHARES AN UPDATE WITH THE PRICE ITSELF ──
          // change24hPct is Decimal(8,4), so |pct| >= 10000 (a 101x move — a
          // routine outcome for a token whose oldest in-window fill is its
          // FIRST curve buy) raises `numeric field overflow`. The per-launch
          // catch then logs and moves on, and because lastPriceUsd,
          // marketCapUsd, volume24hUsd, virtualSolLamports and virtualTokenRaw
          // all ship in the SAME update, NONE of them land.
          //
          // The result is the worst possible shape: the hottest token on the
          // platform has its price, market cap and volume FROZEN while it keeps
          // trading, recomputing identically every 5-minute sweep until the
          // fill ages past the 24h cutoff. The board ranks off frozen columns,
          // holdings are valued off a frozen lastPriceUsd, and alerts stop
          // firing on it.
          //
          // Clamping degrades ONE display field at the extreme instead of
          // dropping the whole patch. Widening the column to Decimal(10,4) to
          // match MarketToken.change24hPct would raise the ceiling, but the
          // clamp is what makes an overflow non-catastrophic either way.
          const bounded = Math.max(-9999.9999, Math.min(9999.9999, pct));
          patch.change24hPct = new Prisma.Decimal(bounded.toFixed(4));
        }
      }
    } else if (curveFills.length === 0 && swapFills.length === 0) {
      // No fills in the window on either tape → 0% change. Explicitly
      // nulling would also be defensible; we choose 0 so the UI's red/
      // green chip reads as flat rather than missing.
      patch.change24hPct = new Prisma.Decimal(0);
    }
  }

  return patch;
}

/** Spot price in SOL per whole token from a reserve pair, with both
 *  sides converted out of raw base units (lamports + 6-decimal token
 *  raw). Serves the bonding curve (virtual reserves) and the AMM pool
 *  (real reserves) alike — both price at the reserve ratio. */
function reserveSpotPriceSol(
  solRaw: bigint,
  tokenRaw: bigint
): number | null {
  const solWhole = Number(solRaw) / Number(LAMPORTS_PER_SOL);
  const tokensWhole = Number(tokenRaw) / 10 ** TOKEN_DECIMALS;
  if (!(tokensWhole > 0) || !Number.isFinite(solWhole)) return null;
  const priceSol = solWhole / tokensWhole;
  return Number.isFinite(priceSol) && priceSol > 0 ? priceSol : null;
}

/** Every token the mint has, in raw base units, or null when it can't be read.
 *  Read each time and never assumed: a pre-launch or a Zero Capital grant is
 *  minted on top of the curve's supply, and a burn takes some away. */
async function fetchMintSupply(mint: string, connection: Connection): Promise<bigint | null> {
  try {
    const acc = await connection.getAccountInfo(new PublicKey(mint), "confirmed");
    return acc ? decodeMintSupply(acc.data) : null;
  } catch (e) {
    console.warn(`[sweep] mint read for ${mint} failed (continuing):`, (e as Error).message);
    return null;
  }
}

/** Post-graduation spot price, SOL per whole token, from the sigma-dex
 *  pool's on-chain reserves (constant product ⇒ spot = sol/token).
 *
 *  Returns null — leaving the caller on the curve price — for anything
 *  that isn't a graduated token with a readable pool: pre-graduation
 *  launches, an unconfigured DEX program id, or an RPC/decode failure.
 *  A null must never be mistaken for "price is zero". */
async function fetchDexPoolPriceSol(
  launch: LaunchRow,
  connection: Connection,
  /** Graduation as the CHAIN reports it; null when it could not be read. */
  chainGraduated: boolean | null
): Promise<number | null> {
  // The chain decides, the mirror is the fallback. Reading launch.status here
  // independently meant a desynced row skipped the pool read AND then fell
  // through to the frozen curve — the same wrong answer twice, from two places.
  const graduated = chainGraduated ?? launch.status === "GRADUATED";
  if (!graduated || !isDexConfigured()) return null;
  try {
    const [poolPda] = deriveDexPool(new PublicKey(launch.mint));
    const acc = await connection.getAccountInfo(poolPda, "confirmed");
    if (!acc) return null;
    const pool = decodePoolAccount(acc.data);
    if (!pool) return null;
    return reserveSpotPriceSol(pool.solReserves, pool.tokenReserves);
  } catch (e) {
    console.warn(
      `[sweep] DEX pool read for ${launch.mint} failed (continuing):`,
      (e as Error).message
    );
    return null;
  }
}
