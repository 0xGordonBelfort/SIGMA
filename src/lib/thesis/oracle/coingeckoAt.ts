// CoinGecko's price history — the SIGMA leg's backup (founder 2026-12-11:
// "CoinGecko backs up gaps"). The parse only; ./sources does the fetch.
//
// /coins/{platform}/contract/{address}/market_chart/range answers
// { prices: [[ms, usd], ...] }, about every 5 minutes for a recent range. A
// point is therefore an APPROXIMATE reading of the deadline: the nearest one
// wins, and only within tolerance of the deadline.

export function nearestPricePoint(
  body: unknown,
  atMs: number,
  toleranceMs: number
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
    if (!Number.isFinite(t) || !Number.isFinite(v) || v <= 0) continue;
    if (!best || Math.abs(t - atMs) < Math.abs(best.observedAtMs - atMs)) {
      best = { priceUsd: v, observedAtMs: t };
    }
  }
  if (!best) {
    return { ok: false, code: "NO_POINTS", detail: "CoinGecko returned no usable price near the deadline." };
  }
  const gap = Math.abs(best.observedAtMs - atMs);
  if (gap > toleranceMs) {
    return {
      ok: false,
      code: "READING_OUT_OF_WINDOW",
      detail: `CoinGecko's nearest price is ${Math.round(gap / 60_000)} min from the deadline.`,
    };
  }
  return { ok: true, ...best };
}
