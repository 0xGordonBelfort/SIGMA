// Live smoke for the CoinGlass liquidation source, through the same chain the
// route uses (registry → chain → coinglassSource → coinglass.ts):
//
//   NODE_OPTIONS=--conditions=react-server npx tsx --env-file=<path to .env.local> scripts/coinglass-liquidations-smoke.ts
//
// It reads COINGLASS_API_KEY only through the client (never here) and prints
// REDUCED figures only: no key, no header, no upstream message, no payload.
// It spends about four upstream requests per selection and waits between
// selections, so three selections stay under eight requests a minute — the
// plan's 30 a minute is per ACCOUNT and production shares it.
import { getLiquidationsResponse } from "../src/features/max-ai/liquidations/registry";
import type { SourceQuery } from "../src/features/max-ai/liquidations/source";

const SELECTIONS: SourceQuery[] = [
  { coin: "BTC", exchange: "all", range: "24h" },
  { coin: "BTC", exchange: "binance", range: "1w" },
  { coin: "SOL", exchange: "hyperliquid", range: "1m" },
];
const GAP_MS = 35_000;

const m = (v: number | null | undefined) => (typeof v === "number" ? `$${(v / 1e6).toFixed(1)}M` : "—");

async function main() {
  if (!process.env.COINGLASS_API_KEY?.trim()) {
    console.log("COINGLASS_API_KEY is not set: nothing asked.");
    return;
  }
  for (let i = 0; i < SELECTIONS.length; i += 1) {
    if (i > 0) await new Promise((r) => setTimeout(r, GAP_MS));
    const q = SELECTIONS[i];
    const r = await getLiquidationsResponse(q);
    const t = r.totals;
    const x = r.extras;
    console.log(
      JSON.stringify({
        selection: `${q.coin} ${q.exchange} ${q.range}`,
        bands: r.heat === null ? `Sigma estimate (${r.source.fallbackReason ?? "no reason"})` : "CoinGlass map",
        totals: t.estimated
          ? `none (${t.error ?? "no reason"})`
          : `${t.basis ?? "standing"} · longs ${m(t.longUsd)} · shorts ${m(t.shortUsd)} · window ${t.window} · ${t.asOfFrom} ${new Date(t.asOf ?? 0).toISOString()} · venues ${t.venues ?? "—"}${t.stale ? " · STALE" : ""}`,
        ratio: x?.accountRatio ? `${x.accountRatio.long.toFixed(1)}% long / ${x.accountRatio.short.toFixed(1)}% short` : "none",
        openInterest: x?.openInterestUsd != null ? `$${(x.openInterestUsd / 1e9).toFixed(2)}B` : "none",
      })
    );
  }
}

main().catch(() => {
  // The error could quote a reply; only that it failed is printed.
  console.log("smoke failed");
  process.exit(1);
});
