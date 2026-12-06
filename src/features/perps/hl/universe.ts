// The perps market list's WHOLE universe: every market mainnet lists on every
// venue — the main venue's crypto markets and each builder venue's (stocks
// such as xyz:NVDA, indexes, commodities, currencies, pre-IPO companies),
// each filed under the venue's own category for it (perpCategories).
// READ-ONLY public data: no key, no wallet, no signature. Built on the server
// (src/app/api/perps/universe) so every viewer shares one read; the parsing
// here is pure so the check can run it on canned replies.
import { baseSymbol, describeCoin, type MarketKind } from "../marketNames";

export interface UniverseMarket {
  /** The venue's own name: "BTC" on the main venue, "xyz:NVDA" on a builder
   *  venue. This is the key everything else (chart, book, strip) uses. */
  coin: string;
  /** The builder venue ("xyz"), or "" for the main venue. */
  dex: string;
  /** Plain name to search by and show ("Nvidia", "Bitcoin"); null if none. */
  name: string | null;
  kind: MarketKind;
  markPx: number;
  /** Percent; null when the venue sent no previous-day price. */
  change24h: number | null;
  /** 24h notional volume, USD. */
  volume24h: number;
  /** USD (contracts × mark). */
  openInterest: number;
  /** USD, crypto only, from the market-cap source; null when it has none. */
  marketCap: number | null;
  /** The coin's logo: an https address from the market-cap source's own row
   *  for it — the same row its market cap and name come from, matched the
   *  same way (by symbol AND price, capFor) — or null when that source has
   *  no row for it. So only a main-venue crypto market can have one: no
   *  source the app reads has a logo for a builder venue's stock, index,
   *  commodity or currency. */
  logo: string | null;
  maxLeverage: number;
  szDecimals: number;
  marginTableId: number;
}

export interface RawUniverseMeta {
  universe: {
    name: string;
    szDecimals: number;
    maxLeverage: number;
    marginTableId?: number;
    isDelisted?: boolean;
  }[];
}
export interface RawUniverseCtx {
  markPx?: string | null;
  prevDayPx?: string | null;
  dayNtlVlm?: string | null;
  openInterest?: string | null;
}

const num = (v: string | null | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** One coin's market cap and name from the market-cap source, by symbol. */
export interface CapEntry {
  cap: number;
  name: string;
  /** The source's USD price, to check that the symbol is the same coin. */
  price: number;
  /** The source's own image for the coin (an https address), when it gave
   *  one. */
  image?: string | null;
}

/** A source entry belongs to a venue coin only when their prices agree to
 *  within a factor of 1.5 (after the venue's "k" = thousands unit). Symbols
 *  are not unique across crypto: without this a small coin could be handed a
 *  large coin's market cap. */
export function capFor(coin: string, markPx: number, caps: ReadonlyMap<string, CapEntry>): CapEntry | null {
  const { symbol, unit } = baseSymbol(coin);
  const hit = caps.get(symbol.toUpperCase());
  if (!hit || !(hit.price > 0) || !(markPx > 0)) return null;
  const ratio = markPx / unit / hit.price;
  return ratio > 1 / 1.5 && ratio < 1.5 ? hit : null;
}

/** The venue's own category for each builder-venue market, from its
 *  `perpCategories` reply: [coin, category] pairs such as
 *  ["xyz:NVDA", "stocks"]. The venue's spelling varies ("stocks" and
 *  "stock", "fx" and "FX"), so categories are lower-cased here. Anything
 *  that is not a pair of strings is skipped. */
export function categoriesOf(reply: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!Array.isArray(reply)) return out;
  for (const e of reply) {
    if (!Array.isArray(e) || typeof e[0] !== "string" || typeof e[1] !== "string") continue;
    out.set(e[0], e[1].trim().toLowerCase());
  }
  return out;
}

/** The list's kind for one of the venue's categories, or null for one this
 *  does not know (the name table's kind is used then). Treasury yields
 *  ("rates") are indexes; a pre-IPO company keeps its own kind and is still
 *  listed under Stocks (marketNames.ts inFilter). */
export function kindOfCategory(category: string | undefined): MarketKind | null {
  switch (category?.trim().toLowerCase()) {
    case "crypto":
      return "crypto";
    case "stock":
    case "stocks":
      return "stock";
    case "preipo":
    case "pre-ipo":
      return "preipo";
    case "index":
    case "indices":
    case "rates":
      return "index";
    case "commodity":
    case "commodities":
      return "commodity";
    case "fx":
    case "forex":
    case "currency":
    case "currencies":
      return "fx";
    default:
      return null;
  }
}

const NO_CATEGORIES: ReadonlyMap<string, string> = new Map();

/** One venue's reply, as list rows. Delisted markets and markets with no
 *  positive mark are left out. `dex` is "" for the main venue. Market caps
 *  apply to the main venue's crypto markets only. A builder-venue market's
 *  kind is the venue's own category for it (`categories`, from
 *  categoriesOf) when it has one, else the name table's; every main-venue
 *  market is crypto. */
export function parseVenue(
  dex: string,
  meta: RawUniverseMeta,
  ctxs: readonly RawUniverseCtx[],
  caps: ReadonlyMap<string, CapEntry>,
  categories: ReadonlyMap<string, string> = NO_CATEGORIES
): UniverseMarket[] {
  const out: UniverseMarket[] = [];
  if (!Array.isArray(meta?.universe) || !Array.isArray(ctxs)) return out;
  meta.universe.forEach((u, i) => {
    const c = ctxs[i];
    if (!c || u.isDelisted || typeof u.name !== "string") return;
    const mark = num(c.markPx);
    if (mark === null || mark <= 0) return;
    const prev = num(c.prevDayPx);
    const oi = num(c.openInterest);
    const cap = dex === "" ? capFor(u.name, mark, caps) : null;
    const described = describeCoin(u.name, cap?.name ?? null);
    const name = described.name;
    const kind = dex === "" ? described.kind : (kindOfCategory(categories.get(u.name)) ?? described.kind);
    out.push({
      coin: u.name,
      dex,
      name,
      kind,
      markPx: mark,
      change24h: prev !== null && prev > 0 ? ((mark - prev) / prev) * 100 : null,
      volume24h: num(c.dayNtlVlm) ?? 0,
      openInterest: oi !== null ? oi * mark : 0,
      marketCap: cap ? cap.cap : null,
      logo: cap?.image ?? null,
      maxLeverage: u.maxLeverage,
      szDecimals: u.szDecimals,
      marginTableId: u.marginTableId ?? u.maxLeverage,
    });
  });
  return out;
}

/** The venues in a `perpDexs` reply, main venue ("") first. */
export function venuesOf(reply: unknown): string[] {
  if (!Array.isArray(reply)) return [""];
  const out = [""];
  for (const d of reply) {
    const name = d && typeof d === "object" ? (d as { name?: unknown }).name : null;
    if (typeof name === "string" && /^[A-Za-z0-9]{1,12}$/.test(name) && !out.includes(name)) out.push(name);
  }
  return out;
}
