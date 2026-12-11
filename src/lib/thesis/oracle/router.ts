// The thesis price router (founder 2026-12-11; THESIS-RESOLUTION-SPEC keeper
// and app change 12, accepted). Pure: every source is injected (./sources
// wires the real ones).
//
// SETTLEMENT EVIDENCE — thesisPriceAt — is EXACT only:
//   MAJOR  the Pyth crossing print for the anchor (prev_publish_time < anchor
//          <= publish_time). An unusable print comes back UNUSABLE_PRINT with
//          its publish_time, so the ladder can move the anchor. No Pyth key,
//          no read: majors are display-only until the plan is active.
//   STOCK  the first Chainlink round at or after the deadline (the rule both
//          escrows settle by). Pyth's US-equity feed cross-checks it: a gap
//          over the band raises an ALERT and never blocks, delays or replaces
//          the resolve (keeper change 6).
//   SIGMA  refused: POOL_ACCUMULATOR_REQUIRED. The chain keeps no pool price
//          history, a reserve read is the price when someone calls resolve,
//          and CoinGecko settles nothing — pool-priced markets stay play-money
//          until the on-chain accumulator ships (decision 4).
//
// DISPLAY — thesisDisplayPrice — may show a live pool read or CoinGecko's
// first point at or after the deadline. It is never evidence.

import type { CrossingRead } from "@/lib/predictions/oracle/pythCrossing";
import { THESIS_RESOLUTION_POLICY } from "./resolutionPolicy";
import { PYTH_EQUITY_FEEDS, crossCheckStock, type PythRead } from "./stockCrossCheck";
import type { PriceReading, PriceResult, SigmaAsset, ThesisAsset } from "./types";

export interface ThesisSettlementDeps {
  pythCrossing(feedId: string, anchorS: number): Promise<CrossingRead>;
  chainlink(underlying: string, atMs: number): Promise<PriceResult>;
}

export interface ThesisDisplayDeps {
  sigmaPoolNow(asset: SigmaAsset, nowMs: number): Promise<PriceResult>;
  coingeckoAfter(asset: SigmaAsset, atMs: number): Promise<PriceResult>;
}

export type ThesisPrice = PriceResult & { tried: string[]; alerts: string[] };

const iso = (ms: number) => new Date(ms).toISOString();

/** Settlement evidence for `anchorMs` (the deadline, unless an unusable
 *  print has moved the anchor). */
export async function thesisPriceAt(
  asset: ThesisAsset,
  anchorMs: number,
  nowMs: number,
  deps: ThesisSettlementDeps,
  options: { stockCrossCheckBand?: number } = {}
): Promise<ThesisPrice> {
  if (!Number.isFinite(anchorMs) || anchorMs > nowMs) {
    return { ok: false, code: "NOT_YET", detail: "The anchor has not passed.", tried: [], alerts: [] };
  }
  const band = options.stockCrossCheckBand ?? THESIS_RESOLUTION_POLICY.stockCrossCheckBand;
  const result = await settle(asset, anchorMs, deps, band);
  if (result.ok && result.reading.exactness !== "EXACT") {
    // Defensive: nothing APPROXIMATE is ever settlement evidence.
    return { ok: false, code: "NOT_EVIDENCE", detail: "Only an exact reading can settle.", tried: result.tried, alerts: result.alerts };
  }
  return result;
}

async function settle(asset: ThesisAsset, anchorMs: number, deps: ThesisSettlementDeps, band: number): Promise<ThesisPrice> {
  const anchorS = Math.ceil(anchorMs / 1000);
  switch (asset.category) {
    case "MAJOR": {
      const read = await deps.pythCrossing(asset.pythFeedId, anchorS);
      if (!read.ok) return { ...read, tried: ["pyth"], alerts: [] };
      const p = read.print;
      return {
        ok: true,
        reading: {
          priceUsd: p.priceUsd,
          observedAtMs: p.publishTimeS * 1000,
          exactness: "EXACT",
          source: `Pyth ${asset.pythFeedId.replace(/^0x/, "").slice(0, 8)}… crossing print for anchor ${iso(anchorS * 1000)}`,
          evidence: `${asset.label} = $${p.priceUsd} ± $${p.confUsd}; publish_time ${p.publishTimeS}, prev_publish_time ${p.prevPublishTimeS}`,
        },
        tried: ["pyth"],
        alerts: [],
      };
    }
    case "STOCK": {
      const tried = ["chainlink"];
      const source = await deps.chainlink(asset.underlying, anchorMs);
      if (!source.ok) return { ...source, tried, alerts: [] };
      const feed = PYTH_EQUITY_FEEDS[asset.underlying];
      let pyth: PythRead | null = null;
      if (feed) {
        tried.push("pyth-equity");
        const c = await deps.pythCrossing(feed, anchorS);
        pyth = c.ok ? { ok: true, priceUsd: c.print.priceUsd } : { ok: false, code: c.code, detail: c.detail };
      }
      const check = crossCheckStock(source.reading, pyth, band);
      const alerts = check.kind === "DIVERGED" ? [`CROSS_CHECK_DIVERGED_${asset.underlying}`] : [];
      const note = check.kind === "DIVERGED" ? `Pyth cross-check ALERT: ${check.detail}` : check.note;
      return { ok: true, reading: { ...source.reading, evidence: `${source.reading.evidence}; ${note}` }, tried, alerts };
    }
    case "SIGMA":
      return {
        ok: false,
        code: "POOL_ACCUMULATOR_REQUIRED",
        detail: "Pool-priced markets stay play-money until the on-chain price accumulator ships (decision 4); a reserve read is not evidence and CoinGecko settles nothing.",
        tried: [],
        alerts: [],
      };
  }
}

/** For the screen only: a Sigma token's live pool price before the deadline;
 *  after it, CoinGecko's first point at or after the deadline, else the pool. */
export async function thesisDisplayPrice(
  asset: SigmaAsset,
  deadlineMs: number,
  nowMs: number,
  deps: ThesisDisplayDeps
): Promise<ThesisPrice> {
  if (nowMs >= deadlineMs) {
    const cg = await deps.coingeckoAfter(asset, deadlineMs);
    if (cg.ok) return { ...cg, tried: ["coingecko"], alerts: [] };
    const pool = await deps.sigmaPoolNow(asset, nowMs);
    return { ...pool, tried: ["coingecko", "pool"], alerts: [] };
  }
  return { ...(await deps.sigmaPoolNow(asset, nowMs)), tried: ["pool"], alerts: [] };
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
