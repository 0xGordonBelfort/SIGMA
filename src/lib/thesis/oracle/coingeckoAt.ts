// CoinGecko's price history — DISPLAY and keeper cross-check only. It settles
// nothing (THESIS-RESOLUTION-SPEC "CoinGecko: cross-check only", decision 4
// as accepted 2026-12-11): the escrow cannot verify it, and for a thin Sigma
// token it prices off the same pool anyway. The parse only; ./sources fetches.
//
// /coins/{platform}/contract/{address}/market_chart/range answers
// { prices: [[ms, usd], ...] }, about one point every 5 minutes. On screen the
// spec shows the FIRST point at or after the deadline, never one from before
// betting closed.

/** How far after the deadline a point may sit and still be shown for it. */
export const COINGECKO_DISPLAY_WINDOW_MS = 10 * 60 * 1000;

export function firstPointAtOrAfter(
  body: unknown,
  atMs: number,
  maxAfterMs: number
): { ok: true; priceUsd: number; observedAtMs: number } | { ok: false; code: string; detail: string } {
  const prices = typeof body === "object" && body !== null ? (body as { prices?: unknown }).prices : undefined;
  if (!Array.isArray(prices)) {
    return { ok: false, code: "SOURCE_UNPARSEABLE", detail: "CoinGecko's response carried no prices array." };
  }
  let best: { priceUsd: number; observedAtMs: number } | null = null;
  for (const point of prices) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const t = Number(point[0]);
    const v = Number(point[1]);
    if (!Number.isFinite(t) || !Number.isFinite(v) || v <= 0 || t < atMs) continue;
    if (!best || t < best.observedAtMs) best = { priceUsd: v, observedAtMs: t };
  }
  if (!best) return { ok: false, code: "NO_POINTS", detail: "CoinGecko has no usable point at or after the deadline yet." };
  if (best.observedAtMs - atMs > maxAfterMs) {
    return {
      ok: false,
      code: "READING_OUT_OF_WINDOW",
      detail: `CoinGecko's first point after the deadline is ${Math.round((best.observedAtMs - atMs) / 60_000)} min late.`,
    };
  }
  return { ok: true, ...best };
}
