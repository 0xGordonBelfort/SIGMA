// The SAMPLE liquidation heatmap: what the upgraded (Professional-plan)
// time × price picture looks like, for every visitor who turns the
// Liquidations menu's Data switch to Sample (or opens the page with
// ?liqPreview=heatmap). GET /api/max-ai/liquidations?…&sample=1 then answers
// the HEAT MAP from the documented-shape fixture the self-check uses
// (coinglassFixture.ts), rebuilt around the coin's current mainnet price and
// the current time so it lands on the chart. Totals (the recorded
// "Liquidated" row) and the extras still come from the real sources.
//
// It names itself a sample everywhere it is shown (sampleMode.ts) and never
// CoinGlass. It makes no CoinGlass request at all; its one outside read is
// the public mainnet mid prices (Hyperliquid's info endpoint, read-only),
// held for MIDS_FRESH_MS and shared by every coin and visitor, so many people
// toggling cannot hammer it.
import "server-only";
import { HL_MAINNET_INFO_URL } from "@/features/perps/config";
import { mapHeatmap } from "./coinglass";
import { FIXTURE_CANDLES, FIXTURE_CANDLE_SEC, FIXTURE_LAST_CLOSE, documentedHeatmapFixture } from "./coinglassFixture";
import { SAMPLE_SOURCE_ID, SAMPLE_SOURCE_LABEL, SAMPLE_SOURCE_NAME } from "./sampleMode";
import type { LiquidationSource, SourceHeatmap, SourceQuery, SourceResult } from "./source";

/** One allMids read serves every coin for this long. */
export const MIDS_FRESH_MS = 20_000;
/** A failed read is not retried sooner than this. */
export const MIDS_FAIL_MS = 5_000;

type Mids = Record<string, unknown>;
interface MidsEntry {
  at: number;
  mids: Mids | null;
  inflight: Promise<Mids | null> | null;
}
// On globalThis so a dev hot-reload keeps it, like the chain's cache.
const g = globalThis as typeof globalThis & { __maxAiSampleMids?: MidsEntry };
const mids: MidsEntry = (g.__maxAiSampleMids ??= { at: 0, mids: null, inflight: null });

/** For the self-check only. */
export function resetSampleMidsForCheck(): void {
  mids.at = 0;
  mids.mids = null;
  mids.inflight = null;
}

async function readAllMids(): Promise<Mids | null> {
  try {
    const res = await fetch(HL_MAINNET_INFO_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "allMids" }),
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as unknown;
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Mids) : null;
  } catch {
    return null;
  }
}

/** The coin's current mainnet mid, or null. Concurrent callers share the one
 *  read in flight; a settled read is reused for MIDS_FRESH_MS (MIDS_FAIL_MS
 *  after a failure). `now` and `read` are parameters for the self-check. */
export async function mainnetMid(coin: string, now: () => number = Date.now, read: () => Promise<Mids | null> = readAllMids): Promise<number | null> {
  const age = now() - mids.at;
  const fresh = mids.at > 0 && age < (mids.mids === null ? MIDS_FAIL_MS : MIDS_FRESH_MS);
  if (!fresh) {
    if (mids.inflight === null) {
      mids.inflight = read().then((m) => {
        mids.mids = m;
        mids.at = now();
        mids.inflight = null;
        return m;
      });
    }
    await mids.inflight;
  }
  const v = Number(mids.mids?.[coin]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** The fixture as CoinGlass would send it now for a coin at `mark`: the
 *  newest candle is the current five-minute candle, prices scaled so the
 *  newest close is `mark`. Pure (for the check). */
export function sampleHeatmap(q: SourceQuery, mark: number, nowMs: number) {
  const slot = Math.floor(nowMs / 1000 / FIXTURE_CANDLE_SEC) * FIXTURE_CANDLE_SEC;
  const t0 = slot - (FIXTURE_CANDLES - 1) * FIXTURE_CANDLE_SEC;
  const fixture = documentedHeatmapFixture({ t0, scale: mark / FIXTURE_LAST_CLOSE });
  const mapped = mapHeatmap(fixture, {
    range: q.range,
    target: { path: "/api/futures/liquidation/heatmap/model2", what: `sample ${q.coin}`, exchange: q.exchange },
  });
  if (mapped.kind !== "ok") return mapped;
  // The mapper's notes describe a CoinGlass reply; none of that is true of
  // the sample, so they are replaced, never shown under it.
  return { kind: "ok" as const, heat: { ...mapped.heat, assumptions: SAMPLE_ASSUMPTIONS } };
}

/** What the Signals card lists under the sample. Never says it is CoinGlass's. */
export const SAMPLE_ASSUMPTIONS: string[] = [
  "This is a SAMPLE heatmap, not market data: a fixed fixture written in CoinGlass's documented response shape, not a CoinGlass reply and not Sigma's estimate.",
  "Its prices are scaled so the newest close is the coin's current mainnet price, and its times end at the current five-minute candle, so it lands on the chart. The levels themselves are made up.",
  "Sizes are model intensity in the fixture, not dollar amounts, and are printed without a currency sign.",
  "The recorded liquidations and the figures beside the map are still the real source's; only the heatmap is the sample. Switch Data to Real for the live picture.",
];

/** A heat-map-only source answering the sample. Listed first only when the
 *  request asks for the sample; every other figure falls through to the
 *  configured (real) sources. The same picture for every exchange, so it is
 *  not split by exchange (one cache entry per coin and range). */
export function heatmapSampleSource(mid: (coin: string) => Promise<number | null> = (c) => mainnetMid(c)): LiquidationSource {
  return {
    id: SAMPLE_SOURCE_ID,
    label: SAMPLE_SOURCE_NAME,
    perExchange: false,
    sample: true,
    timeoutMs: 6_000,
    async fetchTotals() {
      return { kind: "none", reason: "The sample has no totals" };
    },
    async fetchHeatmap(q): Promise<SourceResult<SourceHeatmap>> {
      const mark = await mid(q.coin);
      if (mark === null) return { kind: "none", reason: "No mainnet price to build the sample around" };
      const mapped = sampleHeatmap(q, mark, Date.now());
      if (mapped.kind !== "ok") return { kind: "failed", error: "The sample could not be built" };
      return {
        kind: "ok",
        value: {
          heat: mapped.heat,
          extras: null,
          // kind "coinglass" = "an outside map on real-market prices, drawn as
          // a grid"; `sample` says whose it really is, and the label never
          // names CoinGlass. No attribution link: it is not CoinGlass's.
          source: { kind: "coinglass", network: "mainnet", label: SAMPLE_SOURCE_LABEL, fallbackReason: null, sample: true },
          asOf: Date.now(),
          asOfFrom: "fetch",
        },
      };
    },
  };
}
