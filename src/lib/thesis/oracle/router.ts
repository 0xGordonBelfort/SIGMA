// The thesis price router: one entry point, three paths (founder 2026-12-11).
// Pure: every source is injected (./sources wires the real ones), so the
// fallback rules are checked without a network.
//
//   MAJOR  Pyth, EXACT, or refuse. No fallback: a major's real-money market
//          settles on chain from Pyth itself (prediction-escrow PRICE_PYTH), so
//          an off-chain substitute could only disagree with it.
//   STOCK  the EVM oracle (the first Chainlink round at or after the deadline,
//          the rule both escrows settle by), EXACT, cross-checked against
//          Pyth's US-equity feed for the deadline (./stockCrossCheck). A divergence refuses; a share with no
//          verified Pyth feed, or a Pyth read that fails, skips the check and
//          says so.
//   SIGMA  the token's own pool, read live: APPROXIMATE, and only within the
//          policy's live-read window, because a pool read cannot look back in
//          time. A GAP (the pool could not be read) falls back to CoinGecko's
//          history. A THIN pool does not: CoinGecko prices a thin Sigma token
//          off that same pool, so falling back would launder the very price
//          the liquidity floor refused.

import { THESIS_RESOLUTION_POLICY } from "./resolutionPolicy";
import { PYTH_EQUITY_FEEDS, crossCheckStock } from "./stockCrossCheck";
import type { PriceReading, PriceResult, SigmaAsset, ThesisAsset } from "./types";

/** The default live-read window: two 5-minute cron cycles, the same bound as
 *  the prediction resolvers' APPROXIMATE_TOLERANCE_MS. The policy can move it. */
export const THESIS_APPROXIMATE_TOLERANCE_MS = THESIS_RESOLUTION_POLICY.liveReadToleranceMs;

/** Pool refusals that mean "could not read", not "read and refused". Only
 *  these fall back to CoinGecko. */
export const POOL_GAP_CODES: ReadonlySet<string> = new Set([
  "SOURCE_UNREACHABLE",
  "POOL_NOT_FOUND",
  "POOL_UNREADABLE",
  "QUOTE_USD_UNAVAILABLE",
]);

export interface ThesisPriceDeps {
  pyth(feedId: string, atMs: number): Promise<{ ok: true; priceUsd: number } | { ok: false; code: string; detail: string }>;
  chainlink(underlying: string, atMs: number): Promise<PriceResult>;
  sigmaPoolNow(asset: SigmaAsset, nowMs: number): Promise<PriceResult>;
  coingecko(asset: SigmaAsset, atMs: number): Promise<PriceResult>;
}

export interface ThesisPriceOptions {
  liveReadToleranceMs?: number;
  stockCrossCheckBand?: number;
}

export type ThesisPrice = PriceResult & { tried: string[] };

export async function thesisPriceAt(
  asset: ThesisAsset,
  atMs: number,
  nowMs: number,
  deps: ThesisPriceDeps,
  options: ThesisPriceOptions = {}
): Promise<ThesisPrice> {
  if (!Number.isFinite(atMs) || atMs > nowMs) {
    return { ok: false, code: "NOT_YET", detail: "The deadline has not passed.", tried: [] };
  }
  const window = options.liveReadToleranceMs ?? THESIS_RESOLUTION_POLICY.liveReadToleranceMs;
  const band = options.stockCrossCheckBand ?? THESIS_RESOLUTION_POLICY.stockCrossCheckBand;
  const result = await route(asset, atMs, nowMs, deps, window, band);
  // Whatever answered APPROXIMATE must have been observed near the deadline to
  // be an answer to it.
  if (result.ok && result.reading.exactness === "APPROXIMATE" && Math.abs(result.reading.observedAtMs - atMs) > window) {
    return {
      ok: false,
      code: "READING_OUT_OF_WINDOW",
      detail: `The reading was taken ${Math.round(Math.abs(result.reading.observedAtMs - atMs) / 60_000)} min from the deadline.`,
      tried: result.tried,
    };
  }
  return result;
}

async function route(
  asset: ThesisAsset,
  atMs: number,
  nowMs: number,
  deps: ThesisPriceDeps,
  window: number,
  band: number
): Promise<ThesisPrice> {
  switch (asset.category) {
    case "MAJOR": {
      const r = await deps.pyth(asset.pythFeedId, atMs);
      if (!r.ok) return { ...r, tried: ["pyth"] };
      return {
        ok: true,
        reading: {
          priceUsd: r.priceUsd,
          observedAtMs: atMs,
          exactness: "EXACT",
          source: `Pyth ${asset.pythFeedId.replace(/^0x/, "").slice(0, 8)}… at ${new Date(atMs).toISOString()}`,
          evidence: `${asset.label} = $${r.priceUsd}`,
        },
        tried: ["pyth"],
      };
    }
    case "STOCK": {
      const tried = ["chainlink"];
      const source = await deps.chainlink(asset.underlying, atMs);
      if (!source.ok) return { ...source, tried };
      const feed = PYTH_EQUITY_FEEDS[asset.underlying];
      if (feed) tried.push("pyth-equity");
      const check = crossCheckStock(source.reading, feed ? await deps.pyth(feed, atMs) : null, band);
      if (check.kind === "DIVERGED") return { ok: false, code: "CROSS_CHECK_DIVERGED", detail: check.detail, tried };
      return { ok: true, reading: { ...source.reading, evidence: `${source.reading.evidence}; ${check.note}` }, tried };
    }
    case "SIGMA": {
      const tried: string[] = [];
      let poolCode: string | null = null;
      if (nowMs - atMs <= window) {
        tried.push("pool");
        const pool = await deps.sigmaPoolNow(asset, nowMs);
        if (pool.ok || !POOL_GAP_CODES.has(pool.code)) return { ...pool, tried };
        poolCode = pool.code;
      }
      tried.push("coingecko");
      const cg = await deps.coingecko(asset, atMs);
      if (cg.ok || !poolCode) return { ...cg, tried };
      return { ok: false, code: cg.code, detail: `${cg.detail} (pool: ${poolCode})`, tried };
    }
  }
}

export type Comparator = "GTE" | "LTE";

/** YES/NO for a price condition, or null when the threshold is not a price. */
export function thesisOutcome(
  condition: { comparator: Comparator; thresholdUsd: number },
  reading: PriceReading
): "YES" | "NO" | null {
  const { comparator, thresholdUsd } = condition;
  if (!Number.isFinite(thresholdUsd) || thresholdUsd <= 0) return null;
  const p = reading.priceUsd;
  if (comparator === "GTE") return p >= thresholdUsd ? "YES" : "NO";
  return p <= thresholdUsd ? "YES" : "NO";
}
