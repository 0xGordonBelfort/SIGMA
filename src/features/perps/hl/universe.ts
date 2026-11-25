// The perps market list's WHOLE universe: every market mainnet lists on every
// venue — the main venue's crypto markets and each builder venue's (stocks
// such as xyz:NVDA, indexes, commodities, currencies, pre-IPO companies).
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

/** One venue's reply, as list rows. Delisted markets and markets with no
 *  positive mark are left out. `dex` is "" for the main venue. Market caps
 *  apply to the main venue's crypto markets only. */
export function parseVenue(
  dex: string,
  meta: RawUniverseMeta,
  ctxs: readonly RawUniverseCtx[],
  caps: ReadonlyMap<string, CapEntry>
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
    const { name, kind } = describeCoin(u.name, cap?.name ?? null);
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
