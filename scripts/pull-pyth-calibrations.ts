#!/usr/bin/env node
// Pull asset_USD from Pyth Hermes, run the calibration rule, write the rows.
//
// ── THE WHOLE POINT: ONE RUN, NO CODE CHANGES ──
//   PYTH_HERMES_URL=... npx tsx scripts/pull-pyth-calibrations.ts --write
// It reads src/lib/launchpad/pythFeeds.ts, fetches each feed, applies
// calibrationFor(assetUsdMicros, decimals), and rewrites
// src/lib/launchpad/quoteAssets.generated.ts. That file is already spread into
// QUOTE_ASSETS, so nothing else needs editing.
//
// ── IT REFUSES TO GUESS, BY CONSTRUCTION ──
// An asset with no entry in PYTH_FEEDS is SKIPPED, never resolved by ticker.
// resolvers.ts records why: two rows symbolled "SOL" at $0.0000002886 and
// $101.73, neither of them Solana. A key does not tell you which feed is
// APPLX; only the feed map does.
//
// ── AND IT REFUSES AN IMPLAUSIBLE NUMBER ──
// These values become immutable constructor arguments. One corrupt reading is
// permanent, so a price outside the band is dropped with a reason rather than
// written.
//
// Default is a DRY RUN. `--write` is required to touch the file.

import fs from "node:fs";
import path from "node:path";
import { PUMP_PAIRS } from "../src/lib/launchpad/pumpPairs";
import { QUOTE_ASSETS, calibrationFor } from "../src/lib/launchpad/quoteAssets";
import { PYTH_FEEDS, normaliseFeedId } from "../src/lib/launchpad/pythFeeds";

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "src/lib/launchpad/quoteAssets.ts");
const BEGIN = "  // ── GENERATED: BEGIN ─";
const END = "  // ── GENERATED: END ─";
const WRITE = process.argv.includes("--write");
const HERMES = process.env.PYTH_HERMES_URL ?? "https://hermes.pyth.network";
const API_KEY = process.env.PYTH_API_KEY ?? null;

// A price this far outside sanity is a corrupt reading, not a cheap asset.
const MIN_USD = 1e-9;
const MAX_USD = 1e7;

type Priced = { key: string; symbol: string; decimals: number; usdMicros: bigint; usd: number; feedId: string };
type Skipped = { key: string; symbol: string; reason: string };

async function fetchPrices(ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  // Hermes takes repeated ids[] params; chunk so a long URL never truncates.
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const qs = chunk.map((id) => `ids[]=${id}`).join("&");
    const url = `${HERMES}/v2/updates/price/latest?${qs}&parsed=true`;
    const res = await fetch(url, {
      headers: API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {},
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Hermes ${res.status} ${res.statusText} for ${chunk.length} id(s)`);
    const body: any = await res.json();
    for (const p of body?.parsed ?? []) {
      // Pyth returns price as an integer `price` plus a negative `expo`.
      const raw = Number(p?.price?.price);
      const expo = Number(p?.price?.expo);
      if (!Number.isFinite(raw) || !Number.isFinite(expo)) continue;
      out.set(normaliseFeedId(String(p.id)), raw * 10 ** expo);
    }
  }
  return out;
}

(async () => {
  console.log(`\nHermes: ${HERMES}${API_KEY ? "  (api key present)" : "  (no PYTH_API_KEY set)"}`);
  const registered = new Set(QUOTE_ASSETS.map((a) => a.key));
  const candidates = PUMP_PAIRS.filter((p) => p.address !== null && !registered.has(p.key));
  console.log(`catalogue pairs needing a registry row: ${candidates.length}`);

  const withFeed = candidates.filter((p) => PYTH_FEEDS[p.key]);
  const noFeed: Skipped[] = candidates
    .filter((p) => !PYTH_FEEDS[p.key])
    .map((p) => ({ key: p.key, symbol: p.symbol, reason: "no verified Pyth feed id in PYTH_FEEDS" }));

  console.log(`  with a feed id : ${withFeed.length}`);
  console.log(`  without        : ${noFeed.length}  (skipped, never guessed by ticker)`);

  if (withFeed.length === 0) {
    console.log(
      "\n⚠ NOTHING TO PULL. PYTH_FEEDS is empty, so a key alone changes nothing —\n" +
        "  the feed-id map is the second required input. See src/lib/launchpad/pythFeeds.ts.\n"
    );
    process.exit(0);
  }

  const ids = withFeed.map((p) => normaliseFeedId(PYTH_FEEDS[p.key].feedId));
  let prices: Map<string, number>;
  try {
    prices = await fetchPrices(ids);
  } catch (e: any) {
    console.log(`\n✗ Hermes fetch failed: ${e.message}\n  Nothing written.\n`);
    process.exit(1);
  }

  const priced: Priced[] = [];
  for (const p of withFeed) {
    const id = normaliseFeedId(PYTH_FEEDS[p.key].feedId);
    const usd = prices.get(id);
    if (usd === undefined) { noFeed.push({ key: p.key, symbol: p.symbol, reason: "Hermes returned no price for that feed" }); continue; }
    if (!(usd > MIN_USD && usd < MAX_USD)) { noFeed.push({ key: p.key, symbol: p.symbol, reason: `implausible price ${usd}` }); continue; }
    const usdMicros = BigInt(Math.round(usd * 1e6));
    if (usdMicros <= 0n) { noFeed.push({ key: p.key, symbol: p.symbol, reason: `price rounds to zero at micro-dollar resolution (${usd})` }); continue; }
    priced.push({ key: p.key, symbol: p.symbol, decimals: p.decimals, usdMicros, usd, feedId: id });
  }

  console.log(`\npriced: ${priced.length}   skipped: ${noFeed.length}`);
  for (const r of priced.slice(0, 10)) {
    console.log(`  ${r.symbol.padEnd(9)} $${r.usd.toFixed(6).padStart(14)}  ${r.decimals}dp  -> ${calibrationFor(r.usdMicros, r.decimals)}`);
  }
  if (priced.length > 10) console.log(`  … and ${priced.length - 10} more`);

  const today = new Date().toISOString().slice(0, 10);
  const rows = priced.map((r) => {
    const pair = PUMP_PAIRS.find((p) => p.key === r.key)!;
    return `  {
    key: ${JSON.stringify(r.key)},
    chain: "solana",
    class: ${JSON.stringify(pair.class === "native" ? "native" : pair.class === "stable" ? "stable" : "equity")},
    symbol: ${JSON.stringify(pair.symbol)},
    address: ${JSON.stringify(pair.address)},
    decimals: ${pair.decimals},
    tokenProgram: ${JSON.stringify(pair.tokenProgram)},
    hazards: [],
    initVirtualQuoteRaw: ${calibrationFor(r.usdMicros, r.decimals)}n,
    minBuyQuoteRaw: null,
    usdFeed: ${JSON.stringify(`pyth:${r.feedId}`)},
    verification: {
      method: "pyth-hermes",
      feedId: ${JSON.stringify(r.feedId)},
      priceUsd: ${r.usd},
      checkedOn: ${JSON.stringify(today)},
    },
  },`;
  });

  // Splice between the markers. The registry file keeps its zero imports and
  // stays the one place a reader looks; only the marked span is machine-owned.
  const current = fs.readFileSync(OUT, "utf8");
  const b = current.indexOf(BEGIN);
  const e = current.indexOf(END);
  if (b < 0 || e < 0 || e < b) {
    console.log("\n✗ GENERATED markers not found in quoteAssets.ts. Nothing written.\n");
    process.exit(1);
  }
  const endOfEndLine = current.indexOf("\n", e);
  const header =
    `${BEGIN}────────────────────────────────────────────────────\n` +
    `  // ${priced.length} row(s) from ${HERMES} on ${today}; ${noFeed.length} skipped.\n` +
    `  // Each initVirtualQuoteRaw is calibrationFor(assetUsdMicros, decimals).\n` +
    `  // DO NOT EDIT BY HAND — the next pull overwrites this span.\n`;
  const spliced =
    current.slice(0, b) + header + rows.join("\n") + "\n" +
    current.slice(e, endOfEndLine + 1) + current.slice(endOfEndLine + 1);

  if (!WRITE) {
    console.log(`\nDRY RUN — ${OUT} not modified. Re-run with --write to apply.\n`);
    process.exit(0);
  }
  fs.writeFileSync(OUT, spliced, "utf8");
  console.log(`\nwrote ${OUT} (${priced.length} rows)\n`);
  console.log("Next: npm run verify:all   — §3b re-derives every row from the rule.\n");
})();
