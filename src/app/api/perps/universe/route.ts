// GET /api/perps/universe — every perps market mainnet lists, on every venue,
// for the Perps market list and search.
//
// { markets: UniverseMarket[], venues: string[], capsAt: number | null }
//
// READ-ONLY public data: mainnet's info endpoint (`perpDexs`, then one
// `metaAndAssetCtxs` per venue, and `perpCategories` for what each builder
// market is) and, for the crypto markets' market caps, CoinGecko's markets
// list. No key of ours, no wallet, no user data; nothing here can sign or
// send. Built here rather than in each browser so one read serves every
// viewer: a venue read is weighted, and eleven of them per viewer per poll
// would run into the venue's per-address limit.
//
// A builder venue that fails to answer keeps its last good rows, and a failed
// read of the venue list uses the last good list; the main venue must answer,
// and some venue list must be known, or the load fails: the route then serves
// its last good reply uncached (or an error) and waits one interval before
// reading again. A reply missing a venue that has no last good rows (a fresh
// instance) is marked incomplete and goes out uncached. Market caps are
// cached for ten minutes; when CoinGecko is not configured (no COINGECKO_API_KEY in
// production, see cgConfig) or fails, `marketCap` is null and the list sorts
// those markets by volume. The same row carries the coin's image, which is
// passed on as the market's `logo` (the header's pair shows it): an https
// address or nothing, never one made up here. The venue's categories decide each row's `kind`
// (the list's All / Crypto / Stocks filter); they are cached for ten minutes
// too, and without them the name table's kinds decide.
import { NextResponse } from "next/server";
import { HL_MAINNET_INFO_URL } from "@/features/perps/config";
import {
  categoriesOf,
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
    const rows = (await res.json()) as { symbol?: string; name?: string; market_cap?: number; current_price?: number; image?: unknown }[];
    for (const r of rows) {
      if (typeof r.symbol !== "string" || typeof r.name !== "string") continue;
      if (!(Number(r.market_cap) > 0) || !(Number(r.current_price) > 0)) continue;
      const key = r.symbol.toUpperCase();
      // Largest first, so a shared symbol keeps the largest coin's entry;
      // capFor's price check then refuses it for a different coin.
      if (!bySymbol.has(key))
        bySymbol.set(key, {
          cap: r.market_cap!,
          name: r.name,
          price: r.current_price!,
          // Only a plain https address is passed on to be drawn.
          image: typeof r.image === "string" && /^https:\/\/[^\s"'<>]+$/.test(r.image) ? r.image : null,
        });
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

// The venue's own category per builder market ("xyz:NVDA" → "stocks"). They
// change only when a market lists, so they are read at most every ten
// minutes; a failed read keeps the last good map and is tried again after
// two, and with no map at all the name table's kinds decide (they agree
// with the venue's for every market listed when this was written). Like the
// caps, only an instance's very first read is waited for, and it runs beside
// the venue list's read; a refresh happens in the background and never holds
// the list up.
const CATEGORIES_TTL_MS = 10 * 60_000;
const CATEGORIES_RETRY_MS = 2 * 60_000;
const NO_CATEGORIES: ReadonlyMap<string, string> = new Map();
let categories: { at: number; byCoin: Map<string, string> } | null = null;
let categoriesInFlight: Promise<void> | null = null;
let categoriesTriedAt = 0;

async function currentCategories(): Promise<ReadonlyMap<string, string>> {
  const now = Date.now();
  const first = categoriesTriedAt === 0;
  const fresh = categories !== null && now - categories.at < CATEGORIES_TTL_MS;
  if (!fresh && !categoriesInFlight && (first || now - categoriesTriedAt > CATEGORIES_RETRY_MS)) {
    categoriesTriedAt = now;
    categoriesInFlight = hl<unknown>({ type: "perpCategories" })
      .then((reply) => {
        const byCoin = categoriesOf(reply);
        if (byCoin.size > 0) categories = { at: Date.now(), byCoin };
      })
      .catch(() => {
        /* the last good map, or the name table, decides meanwhile */
      })
      .finally(() => {
        categoriesInFlight = null;
      });
  }
  if (first && categoriesInFlight) await categoriesInFlight;
  return categories?.byCoin ?? NO_CATEGORIES;
}

interface UniverseBody {
  markets: UniverseMarket[];
  venues: string[];
  capsAt: number | null;
  /** Every venue on the list answered or kept its last good rows. False when
   *  a venue could not be read and had none (a fresh instance): the reply then
   *  goes out uncached, and the client keeps a complete list it already has
   *  rather than take this one. */
  complete: boolean;
}
let markets: { at: number; body: UniverseBody } | null = null;
let marketsInFlight: Promise<UniverseBody> | null = null;
// After a failed load the next one waits this long, and the last good list
// (or an error) is served meanwhile: an outage then costs each instance one
// round of reads per interval, as a healthy one does, not one per request.
const FAILURE_BACKOFF_MS = MARKETS_TTL_MS;
let failedAt = 0;
const lastGoodByVenue = new Map<string, UniverseMarket[]>();
// The venues the last good `perpDexs` read listed. A read that fails, or
// answers with anything but a list naming at least one builder venue (an
// empty list, [null]: far likelier a bad answer than every venue closing),
// uses these instead, so every builder venue is still read (or keeps its
// last good rows) rather than the reply shrinking to the main venue's crypto.
let lastVenues: string[] | null = null;

async function loadMarkets(): Promise<UniverseBody> {
  const [listed, capMap, categoryMap] = await Promise.all([
    hl<unknown>({ type: "perpDexs" }).then(
      (reply) => {
        const v = Array.isArray(reply) ? venuesOf(reply) : null;
        return v && v.length > 1 ? v : null;
      },
      () => null
    ),
    currentCaps(),
    currentCategories(),
  ]);
  if (listed) lastVenues = listed;
  const venues = listed ?? lastVenues;
  // No venue list at all (an instance whose first read failed): the builder
  // venues cannot be read, and a crypto-only list must not go out as the
  // universe (the CDN would hand it to every viewer). Fail instead: GET then
  // serves the last good list, or an error the client retries in 20 s.
  if (!venues) throw new Error("HL_VENUES_UNAVAILABLE");
  const replies = await Promise.allSettled(
    venues.map((dex) =>
      hl<[RawUniverseMeta, RawUniverseCtx[]]>(dex ? { type: "metaAndAssetCtxs", dex } : { type: "metaAndAssetCtxs" })
    )
  );
  const main = replies[0];
  if (main.status !== "fulfilled") throw new Error("HL_MAIN_UNAVAILABLE");
  const rows: UniverseMarket[] = [];
  const answered: string[] = [];
  let missing = 0;
  replies.forEach((r, i) => {
    const dex = venues[i];
    if (r.status === "fulfilled" && Array.isArray(r.value)) {
      const [meta, ctxs] = r.value;
      const parsed = parseVenue(dex, meta, ctxs, capMap, categoryMap);
      lastGoodByVenue.set(dex, parsed);
      rows.push(...parsed);
      answered.push(dex);
      return;
    }
    // A venue that failed this once keeps its last good rows, so a market
    // on screen does not vanish (and take its ticket with it) for a blip.
    const kept = lastGoodByVenue.get(dex);
    if (kept) rows.push(...kept);
    else missing += 1;
  });
  rows.sort((a, b) => b.volume24h - a.volume24h);
  return { markets: rows, venues: answered, capsAt: caps?.at ?? null, complete: missing === 0 };
}

export async function GET() {
  const now = Date.now();
  const current = markets !== null && now - markets.at <= MARKETS_TTL_MS;
  if (!current && now - failedAt >= FAILURE_BACKOFF_MS) {
    try {
      if (!marketsInFlight) {
        marketsInFlight = loadMarkets().finally(() => {
          marketsInFlight = null;
        });
      }
      const body = await marketsInFlight;
      markets = { at: Date.now(), body };
    } catch {
      failedAt = Date.now();
    }
  }
  if (!markets) {
    return NextResponse.json({ error: "unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  // A complete, current list is shared through the CDN. A partial one, or the
  // last good list served while reads are failing, goes out uncached.
  const shared = markets.body.complete && Date.now() - markets.at <= MARKETS_TTL_MS;
  return NextResponse.json(markets.body, {
    headers: { "Cache-Control": shared ? "public, s-maxage=20, stale-while-revalidate=60" : "no-store" },
  });
}
