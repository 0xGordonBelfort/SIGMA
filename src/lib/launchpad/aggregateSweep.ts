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
// The sweep is intentionally tolerant — one launch failing doesn't
// abort the whole pass. Each row gets its own try/catch + a
// per-launch log line so operators can spot pattern failures.

import type { PrismaClient, TokenLaunch } from "@prisma/client";
import type { Connection } from "@solana/web3.js";
import { Prisma } from "@prisma/client";
import { PublicKey } from "@solana/web3.js";
import { deriveSigmaMarket } from "@/lib/solana/programs";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import { fetchSolUsd, SolOracleError } from "./solUsdOracle";

const LAMPORTS_PER_SOL = 1_000_000_000n;
const TOKEN_DECIMALS = 6; // matches the on-chain mint init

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
    where: { status: { in: ["LIVE", "GRADUATED"] } },
    select: {
      id: true,
      mint: true,
      kind: true,
      circulatingRaw: true,
      virtualSolLamports: true,
      virtualTokenRaw: true,
      lastPriceUsd: true,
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
  circulatingRaw: bigint;
  virtualSolLamports: bigint;
  virtualTokenRaw: bigint;
  lastPriceUsd: Prisma.Decimal | null;
  createdAt: Date;
}

async function computePatch(
  launch: LaunchRow,
  solUsd: number | null,
  cutoff24h: Date,
  prisma: PrismaClient,
  connection: Connection
): Promise<Partial<Prisma.TokenLaunchUpdateInput>> {
  const patch: Partial<Prisma.TokenLaunchUpdateInput> = {};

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
  // Bonding-curve spot price = virtual_sol / virtual_token.
  // Convert to USD using the oracle.
  const virtualSol =
    (patch.virtualSolLamports as bigint | undefined) ??
    launch.virtualSolLamports;
  const virtualToken =
    (patch.virtualTokenRaw as bigint | undefined) ??
    launch.virtualTokenRaw;

  if (virtualToken > 0n && solUsd !== null) {
    // priceSolPerToken = virtualSol / virtualToken, both in raw
    // base units (lamports + 6-decimal token raw). Convert each
    // side to whole units, then ratio.
    const solWhole = Number(virtualSol) / Number(LAMPORTS_PER_SOL);
    const tokensWhole = Number(virtualToken) / 10 ** TOKEN_DECIMALS;
    if (tokensWhole > 0 && Number.isFinite(solWhole)) {
      const priceSol = solWhole / tokensWhole;
      const priceUsd = priceSol * solUsd;
      if (Number.isFinite(priceUsd) && priceUsd > 0) {
        patch.lastPriceUsd = new Prisma.Decimal(priceUsd.toFixed(12));

        // Market cap = circulating × priceUsd. circulatingRaw is
        // in raw token units; same decimals conversion.
        const circulatingWhole =
          Number(launch.circulatingRaw) / 10 ** TOKEN_DECIMALS;
        const marketCap = circulatingWhole * priceUsd;
        if (Number.isFinite(marketCap) && marketCap >= 0) {
          patch.marketCapUsd = new Prisma.Decimal(marketCap.toFixed(6));
        }
      }
    }
  } else if (virtualToken === 0n) {
    // Defensive: zero virtual reserves shouldn't happen for LIVE
    // tokens but if it does we null the USD fields rather than
    // emitting Infinity.
    patch.lastPriceUsd = null;
    patch.marketCapUsd = null;
  }

  // ── volume24hUsd + change24hPct ────────────────────────
  // Rolling 24h volume — sum of solLamports across trades in the
  // window, converted to USD. We also pull the OLDEST trade's
  // pricePerToken to compute the 24h change vs the current spot
  // price.
  if (solUsd !== null) {
    const trades = await prisma.tokenTrade.findMany({
      where: { mint: launch.mint, createdAt: { gte: cutoff24h } },
      select: {
        solLamports: true,
        pricePerToken: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    });
    let volumeLamports = 0n;
    for (const t of trades) volumeLamports += t.solLamports;
    const volumeSol = Number(volumeLamports) / Number(LAMPORTS_PER_SOL);
    const volumeUsd = volumeSol * solUsd;
    if (Number.isFinite(volumeUsd) && volumeUsd >= 0) {
      patch.volume24hUsd = new Prisma.Decimal(volumeUsd.toFixed(6));
    }
    // 24h change — compare the earliest trade's price in the
    // window vs the current lastPriceUsd we just computed (or
    // the existing value if we didn't recompute).
    const currentUsd =
      patch.lastPriceUsd instanceof Prisma.Decimal
        ? Number(patch.lastPriceUsd)
        : launch.lastPriceUsd
          ? Number(launch.lastPriceUsd)
          : null;
    if (trades.length > 0 && currentUsd !== null && currentUsd > 0) {
      // pricePerToken is lamports-per-token × 1e12 (raw). Convert
      // to USD: (price/1e12) lamports/token * (1/1e9) SOL/lamport
      // / (1/10^6) tokens/raw = sol_per_whole_token * solUsd.
      const oldestRaw = Number(trades[0]!.pricePerToken);
      const oldestSolPerToken =
        oldestRaw / 1e12 / 1e9 / (1 / 10 ** TOKEN_DECIMALS);
      const oldestUsd = oldestSolPerToken * solUsd;
      if (oldestUsd > 0 && Number.isFinite(oldestUsd)) {
        const pct = ((currentUsd - oldestUsd) / oldestUsd) * 100;
        if (Number.isFinite(pct)) {
          patch.change24hPct = new Prisma.Decimal(pct.toFixed(4));
        }
      }
    } else if (trades.length === 0) {
      // No trades in the window → 0% change. Explicitly nulling
      // would also be defensible; we choose 0 so the UI's red/
      // green chip reads as flat rather than missing.
      patch.change24hPct = new Prisma.Decimal(0);
    }
  }

  return patch;
}
