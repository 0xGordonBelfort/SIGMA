// DEV-ONLY preview of the upgraded (Professional-plan) liquidation heatmap,
// so the founder can see the time × price picture before the plan is paid
// for: /launchpad?tab=perps&liqPreview=heatmap passes `liqPreview=heatmap` to
// GET /api/max-ai/liquidations, which then answers the HEAT MAP from the
// documented-shape fixture the self-check uses (coinglassFixture.ts), rebuilt
// around the coin's current mainnet price and the current time so it lands on
// the chart. Totals and extras still come from the configured sources.
//
// It must never answer in production: HEATMAP_PREVIEW_ENABLED is a
// build-time NODE_ENV test (Next inlines it, so the preview branch is dead in
// a production build), and the route and the registry each test it again.
// It names itself a preview fixture in its source label. It makes no
// CoinGlass request at all; its one outside read is the public mainnet mid
// price of the coin (Hyperliquid's info endpoint, read-only).
import "server-only";
import { HL_MAINNET_INFO_URL } from "@/features/perps/config";
import { mapHeatmap } from "./coinglass";
import { FIXTURE_CANDLES, FIXTURE_CANDLE_SEC, FIXTURE_LAST_CLOSE, documentedHeatmapFixture } from "./coinglassFixture";
import type { LiquidationSource, SourceHeatmap, SourceQuery, SourceResult } from "./source";

/** True only outside production builds. */
export const HEATMAP_PREVIEW_ENABLED = process.env.NODE_ENV !== "production";
/** The one value of `liqPreview` that turns the preview on. */
export const HEATMAP_PREVIEW_VALUE = "heatmap";

export const PREVIEW_SOURCE_LABEL = "Data Source: CoinGlass · PREVIEW: documented-shape fixture (dev only)";

/** The coin's current mainnet mid, or null. */
async function mainnetMid(coin: string, signal: AbortSignal): Promise<number | null> {
  try {
    const res = await fetch(HL_MAINNET_INFO_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "allMids" }),
      cache: "no-store",
      signal,
    });
    if (!res.ok) return null;
    const mids = (await res.json()) as unknown;
    if (typeof mids !== "object" || mids === null) return null;
    const v = Number((mids as Record<string, unknown>)[coin]);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** The fixture as CoinGlass would send it now for a coin at `mark`: the
 *  newest candle is the current five-minute candle, prices scaled so the
 *  newest close is `mark`. Pure (for the check). */
export function previewHeatmap(q: SourceQuery, mark: number, nowMs: number) {
  const slot = Math.floor(nowMs / 1000 / FIXTURE_CANDLE_SEC) * FIXTURE_CANDLE_SEC;
  const t0 = slot - (FIXTURE_CANDLES - 1) * FIXTURE_CANDLE_SEC;
  const fixture = documentedHeatmapFixture({ t0, scale: mark / FIXTURE_LAST_CLOSE });
  return mapHeatmap(fixture, {
    range: q.range,
    target: { path: "/api/futures/liquidation/heatmap/model2", what: `PREVIEW fixture ${q.coin}`, exchange: q.exchange },
  });
}

/** A heat-map-only source answering the fixture. Listed first in the preview
 *  chain; every other figure falls through to the configured sources. */
export function heatmapPreviewSource(): LiquidationSource {
  return {
    id: "coinglass-preview",
    label: "CoinGlass (preview fixture)",
    url: "https://www.coinglass.com",
    perExchange: true,
    timeoutMs: 6_000,
    async fetchTotals() {
      return { kind: "none", reason: "The preview fixture has no totals" };
    },
    async fetchHeatmap(q, signal): Promise<SourceResult<SourceHeatmap>> {
      if (!HEATMAP_PREVIEW_ENABLED) return { kind: "none", reason: "No preview in production" };
      const mark = await mainnetMid(q.coin, signal);
      if (mark === null) return { kind: "none", reason: "No mainnet price to build the preview around" };
      const mapped = previewHeatmap(q, mark, Date.now());
      if (mapped.kind !== "ok") return { kind: "failed", error: "The preview fixture could not be read" };
      return {
        kind: "ok",
        value: {
          heat: mapped.heat,
          extras: null,
          source: { kind: "coinglass", network: "mainnet", label: PREVIEW_SOURCE_LABEL, fallbackReason: null, url: "https://www.coinglass.com" },
          asOf: Date.now(),
          asOfFrom: "fetch",
        },
      };
    },
  };
}
