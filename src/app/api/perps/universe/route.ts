// GET /api/perps/universe — every perps market mainnet lists, on every venue,
// for the Perps market list and search.
//
// { markets: UniverseMarket[], venues: string[], capsAt: number | null }
//
// READ-ONLY public data: mainnet's info endpoint (`perpDexs`, then one
// `metaAndAssetCtxs` per venue) and, for the crypto markets' market caps,
// CoinGecko's markets list. No key of ours, no wallet, no user data; nothing
// here can sign or send. Built here rather than in each browser so one read
// serves every viewer: a venue read is weighted, and eleven of them per
// viewer per poll would run into the venue's per-address limit.
//
// A builder venue that fails to answer is left out of that reply (the main
// venue must answer, or the route fails). Market caps are cached for ten
// minutes; when CoinGecko is not configured (no COINGECKO_API_KEY in
// production, see cgConfig) or fails, `marketCap` is null and the list sorts
// those markets by volume.
import { NextResponse } from "next/server";
import { HL_MAINNET_INFO_URL } from "@/features/perps/config";
import {
  parseVenue,
  venuesOf,
  type CapEntry,
  type RawUniverseCtx,
  type RawUniverseMeta,
  type UniverseMarket,
} from "@/features/perps/hl/universe";
import { cgConfig } from "@/lib/marketTokens/coingecko7d";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const TIMEOUT_MS = 6000;
// One read per instance at most this often; the CDN header below shares it
// across viewers too. Eleven venue reads of weight 20 every 20s is about
// 660 of the venue's 1,200 weight per minute per address.
const MARKETS_TTL_MS = 20_000;
const CAPS_TTL_MS = 10 * 60_000;
// After a failed CoinGecko read, wait this long before asking again.
const CAPS_RETRY_MS = 2 * 60_000;
// Two pages of 250: the top 500 coins by market cap.
const CAP_PAGES = 2;

async function hl<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch(HL_MAINNET_INFO_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`HL_${res.status}`);
  return (await res.json()) as T;
}

let caps: { at: number; bySymbol: Map<string, CapEntry> } | null = null;
let capsInFlight: Promise<void> | null = null;
let capsTriedAt = 0;

async function loadCaps(): Promise<void> {
  const cfg = cgConfig();
  if (!cfg) return;
  const bySymbol = new Map<string, CapEntry>();
  for (let page = 1; page <= CAP_PAGES; page++) {
    const res = await fetch(
      `${cfg.base}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${page}`,
      { headers: cfg.headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" }
    );
    if (!res.ok) throw new Error(`CG_${res.status}`);
    const rows = (await res.json()) as { symbol?: string; name?: string; market_cap?: number; current_price?: number }[];
    for (const r of rows) {
      if (typeof r.symbol !== "string" || typeof r.name !== "string") continue;
      if (!(Number(r.market_cap) > 0) || !(Number(r.current_price) > 0)) continue;
      const key = r.symbol.toUpperCase();
      // Largest first, so a shared symbol keeps the largest coin's entry;
      // capFor's price check then refuses it for a different coin.
      if (!bySymbol.has(key)) bySymbol.set(key, { cap: r.market_cap!, name: r.name, price: r.current_price! });
    }
  }
  caps = { at: Date.now(), bySymbol };
}

/** The cached caps, refreshed in the background when old. A failed refresh
 *  keeps the last good ones (and is tried again on a later request). */
async function currentCaps(): Promise<Map<string, CapEntry>> {
  const now = Date.now();
  const old = caps === null || now - caps.at > CAPS_TTL_MS;
  const first = capsTriedAt === 0;
  if (old && !capsInFlight && (first || now - capsTriedAt > CAPS_RETRY_MS)) {
    capsTriedAt = now;
    capsInFlight = loadCaps()
      .catch(() => {})
      .finally(() => {
        capsInFlight = null;
      });
  }
  // Only the very first attempt is waited for; every later read serves what
  // is cached (nothing, after a failure) and never waits on CoinGecko.
  if (first && capsInFlight) await capsInFlight;
  return caps?.bySymbol ?? new Map();
}

interface UniverseBody {
  markets: UniverseMarket[];
  venues: string[];
  capsAt: number | null;
}
let markets: { at: number; body: UniverseBody } | null = null;
let marketsInFlight: Promise<UniverseBody> | null = null;
const lastGoodByVenue = new Map<string, UniverseMarket[]>();

async function loadMarkets(): Promise<UniverseBody> {
  const [venues, capMap] = await Promise.all([
    hl<unknown>({ type: "perpDexs" }).then(venuesOf, () => [""]),
    currentCaps(),
  ]);
  const replies = await Promise.allSettled(
    venues.map((dex) =>
      hl<[RawUniverseMeta, RawUniverseCtx[]]>(dex ? { type: "metaAndAssetCtxs", dex } : { type: "metaAndAssetCtxs" })
    )
  );
  const main = replies[0];
  if (main.status !== "fulfilled") throw new Error("HL_MAIN_UNAVAILABLE");
  const rows: UniverseMarket[] = [];
  const answered: string[] = [];
  replies.forEach((r, i) => {
    const dex = venues[i];
    if (r.status === "fulfilled" && Array.isArray(r.value)) {
      const [meta, ctxs] = r.value;
      const parsed = parseVenue(dex, meta, ctxs, capMap);
      lastGoodByVenue.set(dex, parsed);
      rows.push(...parsed);
      answered.push(dex);
      return;
    }
    // A venue that failed this once keeps its last good rows, so a market
    // on screen does not vanish (and take its ticket with it) for a blip.
    const kept = lastGoodByVenue.get(dex);
    if (kept) rows.push(...kept);
  });
  rows.sort((a, b) => b.volume24h - a.volume24h);
  return { markets: rows, venues: answered, capsAt: caps?.at ?? null };
}

export async function GET() {
  try {
    if (!markets || Date.now() - markets.at > MARKETS_TTL_MS) {
      if (!marketsInFlight) {
        marketsInFlight = loadMarkets().finally(() => {
          marketsInFlight = null;
        });
      }
      const body = await marketsInFlight;
      markets = { at: Date.now(), body };
    }
    const fresh = markets;
    return NextResponse.json(fresh.body, {
      headers: { "Cache-Control": "public, s-maxage=20, stale-while-revalidate=60" },
    });
  } catch {
    // The last good list, if there is one, rather than nothing.
    if (markets) {
      return NextResponse.json(markets.body, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: "unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
