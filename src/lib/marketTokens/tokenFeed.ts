// What the board's market feed says about one token, beside its chart: its
// trades (the phone token page's Activity tab) and the facts of its About tab.
//
// Founder, 2026-12-24, with six reference screenshots of those tabs: "Pipe all
// that in for our tabs with the correct data lines". A Sigma launch has its
// own ledger; everything else on the board and every registry stock is read
// from the feed its chart is already drawn from (priceHistory.ts names the
// vendor). Read off the live API before this was written (2026-12-24):
//
//   /networks/{net}/pools/{pool}/trades?token={token}
//     up to 300 of the last 24 hours, newest first. With `token` named, `kind`
//     is about THAT token, whichever side of the pool it is.
//   /networks/{net}/pools/{pool}?include=base_token,quote_token,dex
//                                &include_volume_breakdown=true
//     buys, sells, buyers, sellers and both volumes for 5m, 1h and 24h; the
//     pool's liquidity; when it was made; what it is paired with.
//   /networks/{net}/tokens/{token}/info
//     description, links, how many hold it and how much of it the top ones do.
//   /networks/{net}/tokens/{token}
//     supply, market cap, the token's volume over every pool.
//
// Pure: JSON in, plain values out. A field the feed left out is null, never a
// zero, so the page draws a dash and not a wrong figure.

type Json = Record<string, unknown>;

const obj = (v: unknown): Json | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** One trade of the token, newest first in every list. */
export interface FeedTrade {
  id: string;
  side: "buy" | "sell";
  /** The wallet the transaction was sent from. */
  wallet: string;
  usd: number;
  /** The price it traded at, in dollars: a token's, or a stock's per share. */
  priceUsd: number | null;
  /** When, in milliseconds. */
  at: number;
}

const same = (a: string, b: string) => a === b || (a.startsWith("0x") && a.toLowerCase() === b.toLowerCase());

/** Where a pool's trades are read, and how long one answer serves everyone. The
 *  Activity tab and the chart's seconds ask by these, so one read is both's. */
export const TRADES_TTL_S = 20;
export const tradesPath = (network: string, pool: string, token: string): string =>
  `/networks/${network}/pools/${encodeURIComponent(pool)}/trades?token=${encodeURIComponent(token)}`;

export function parseTrades(json: unknown, token: string, per = 1): FeedTrade[] {
  const rows = obj(json)?.data;
  if (!Array.isArray(rows)) return [];
  const out: FeedTrade[] = [];
  for (const row of rows) {
    const id = text(obj(row)?.id);
    const a = obj(obj(row)?.attributes);
    if (!id || !a) continue;
    const side = a.kind === "buy" || a.kind === "sell" ? a.kind : null;
    const wallet = text(a.tx_from_address);
    const usd = num(a.volume_in_usd);
    const at = Date.parse(text(a.block_timestamp) ?? "");
    if (!side || !wallet || usd === null || usd < 0 || !Number.isFinite(at)) continue;
    const from = text(a.from_token_address);
    const to = text(a.to_token_address);
    // The token's own leg of the swap has its price; a feed row that names
    // neither leg as the token gives none.
    const raw = from && same(from, token) ? num(a.price_from_in_usd) : to && same(to, token) ? num(a.price_to_in_usd) : null;
    out.push({ id, side, wallet, usd, priceUsd: raw !== null && raw > 0 ? raw / per : null, at });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Both sides of the tape over one window. */
export interface TapeWindow {
  buys: number;
  sells: number;
  buyers: number | null;
  sellers: number | null;
  buyUsd: number | null;
  sellUsd: number | null;
}
export type TapeKey = "5m" | "1h" | "24h";

export interface TokenAbout {
  description: string | null;
  website: string | null;
  xHandle: string | null;
  telegram: string | null;
  holders: {
    total: number | null;
    /** Shares of the supply, largest holders first, in percent. */
    split: { label: string; pct: number }[];
  } | null;
  tape: Record<TapeKey, TapeWindow> | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  /** Whole tokens in existence; a stock's, in shares. */
  supply: number | null;
  /** When its pool was made, in milliseconds. */
  createdAt: number | null;
  /** What it is traded against. */
  pair: { symbol: string; address: string } | null;
  /** The venue: "Raydium". */
  venue: string | null;
}

const WINDOWS: readonly [TapeKey, string][] = [
  ["5m", "m5"],
  ["1h", "h1"],
  ["24h", "h24"],
];

/** A description as prose. Some are sent inside quote marks, under the heading
 *  of the page they were copied from ("About Nvidia ... (NVDAc)"). */
function prose(v: unknown): string | null {
  const all = text(v);
  if (all === null) return null;
  const inner = /^["“]([^"“”]*)["”]$/.exec(all)?.[1] ?? all;
  return inner.trim().replace(/^About [^\n]{1,120}\n+/i, "").trim() || null;
}

function tapeOf(a: Json): TokenAbout["tape"] {
  const tx = obj(a.transactions);
  if (!tx) return null;
  const buy = obj(a.buy_volume_usd);
  const sell = obj(a.sell_volume_usd);
  const out = {} as Record<TapeKey, TapeWindow>;
  for (const [key, k] of WINDOWS) {
    const w = obj(tx[k]);
    const buys = num(w?.buys);
    const sells = num(w?.sells);
    if (buys === null || sells === null) return null;
    out[key] = { buys, sells, buyers: num(w?.buyers), sellers: num(w?.sellers), buyUsd: num(buy?.[k]), sellUsd: num(sell?.[k]) };
  }
  return out;
}

/** The other side of every count when the token is the pool's quote: a buy of
 *  the base is a sale of it. */
const flip = (w: TapeWindow): TapeWindow => ({
  buys: w.sells,
  sells: w.buys,
  buyers: w.sellers,
  sellers: w.buyers,
  buyUsd: w.sellUsd,
  sellUsd: w.buyUsd,
});

/** "top_10", "11_20", "11_30": as the page writes them. "rest" is what is
 *  left, and comes last. */
function splitOf(v: unknown): { label: string; pct: number }[] {
  const d = obj(v);
  if (!d) return [];
  return Object.entries(d)
    .flatMap(([k, share]) => {
      const pct = num(share);
      if (pct === null || pct < 0) return [];
      const top = /^top_(\d+)$/.exec(k);
      const range = /^(\d+)_(\d+)$/.exec(k);
      if (top) return [{ at: 0, label: `Top ${top[1]}`, pct }];
      if (range) return [{ at: Number(range[1]), label: `${range[1]} to ${range[2]}`, pct }];
      return k === "rest" ? [{ at: Number.MAX_SAFE_INTEGER, label: "Everyone else", pct }] : [];
    })
    .sort((a, b) => a.at - b.at)
    .map(({ label, pct }) => ({ label, pct }));
}

/** A handle or a link to one, as the handle alone. */
const handleOf = (v: unknown): string | null =>
  text(v)?.replace(/^https?:\/\/(www\.)?(x\.com|twitter\.com|t\.me)\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "") || null;
/** A link the page may open: http(s) only, never a `javascript:` one. */
const linkOf = (v: unknown): string | null => {
  const t = text(v);
  return t && /^https?:\/\/[^\s]+$/i.test(t) ? t : null;
};

/** The About tab's facts, from the feed's three answers. Any of them may be
 *  missing (null): what it would have said is null too. */
export function parseAbout(info: unknown, token: unknown, pool: unknown, address: string, per = 1): TokenAbout {
  const i = obj(obj(obj(info)?.data)?.attributes);
  const t = obj(obj(obj(token)?.data)?.attributes);
  const p = obj(obj(obj(pool)?.data)?.attributes);
  const included = obj(pool)?.included;
  const rows = Array.isArray(included) ? included.map(obj) : [];
  const tokens = rows.filter((r) => r?.type === "token").map((r) => obj(r?.attributes));
  const other = tokens.find((r) => {
    const a = text(r?.address);
    return a !== null && !same(a, address);
  });
  const baseId = text(obj(obj(obj(obj(obj(pool)?.data)?.relationships)?.base_token)?.data)?.id);
  // "solana_EKpQ…": the network, then the address.
  const isQuote = baseId !== null && !same(baseId.slice(baseId.indexOf("_") + 1), address);
  const tape = p ? tapeOf(p) : null;
  const h = obj(i?.holders);
  const total = num(h?.count);
  const split = splitOf(h?.distribution_percentage);
  const sites = Array.isArray(i?.websites) ? i.websites : [];
  const supply = num(t?.normalized_total_supply);
  const created = Date.parse(text(p?.pool_created_at) ?? "");
  const pairSymbol = text(other?.symbol);
  const pairAddress = text(other?.address);
  return {
    description: prose(i?.description),
    website: sites.map(linkOf).find((s) => s !== null) ?? null,
    xHandle: handleOf(i?.twitter_handle),
    telegram: handleOf(i?.telegram_handle),
    holders: total !== null || split.length > 0 ? { total, split } : null,
    tape: tape && isQuote ? { "5m": flip(tape["5m"]), "1h": flip(tape["1h"]), "24h": flip(tape["24h"]) } : tape,
    marketCapUsd: num(t?.market_cap_usd) ?? num(t?.fdv_usd),
    volume24hUsd: num(obj(t?.volume_usd)?.h24) ?? num(obj(p?.volume_usd)?.h24),
    liquidityUsd: num(p?.reserve_in_usd),
    supply: supply !== null ? supply * per : null,
    createdAt: Number.isFinite(created) ? created : null,
    pair: pairSymbol && pairAddress ? { symbol: pairSymbol.replace(/^\$/, ""), address: pairAddress } : null,
    venue: rows.filter((r) => r?.type === "dex").map((r) => text(obj(r?.attributes)?.name))[0] ?? null,
  };
}
