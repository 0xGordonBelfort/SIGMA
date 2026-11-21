// Parsers for Hyperliquid's three live per-market feeds (bbo, trades,
// activeAssetCtx) and the pure fold that turns their ticks into a LivePrice.
// No I/O, no React, no clock: everything here can be replayed over a recorded
// dump. It must never invent a value — a field that is missing, not a plain
// decimal number, or (for a price) not above zero comes out as null, and a
// value whose source has gone quiet is dropped rather than held — and it must
// never smooth or tween a price.
import type { LivePrice } from "@/features/max-ai/core/analysisTypes";

// ── Parsed shapes ────────────────────────────────────────────────────────────

export interface LiveLevel {
  px: number;
  sz: number;
}

/** Best bid and offer. Either side is null when that side of the book is empty. */
export interface LiveBbo {
  coin: string;
  /** Exchange time, epoch ms. */
  time: number;
  bid: LiveLevel | null;
  ask: LiveLevel | null;
}

export interface LiveTrade {
  coin: string;
  /** "B" = the taker bought, "A" = the taker sold. */
  side: "B" | "A";
  px: number;
  sz: number;
  /** Exchange time, epoch ms. */
  time: number;
  tid: number;
}

/** The venue's per-market context. A field the venue left out is null. */
export interface LiveAssetCtx {
  coin: string;
  /** Hourly funding rate as a fraction. Positive = longs pay shorts. */
  funding: number | null;
  /** Mark premium to the oracle, as a fraction. */
  premium: number | null;
  /** Open interest in BASE units (coins), not USD. */
  openInterest: number | null;
  markPx: number | null;
  oraclePx: number | null;
  midPx: number | null;
  /** [impact bid, impact ask]. */
  impactPxs: [number, number] | null;
  prevDayPx: number | null;
  /** 24h notional volume, USD. */
  dayNtlVlm: number | null;
}

// ── Parsers ──────────────────────────────────────────────────────────────────
// Each takes the `data` of one websocket message (what ws.ts hands a handler).
// The venue sends every number as a string.

// Number() alone is too generous for a price feed: "" and " " become 0 and
// "0x10" becomes 16, each of which would read as a real quote. Only a plain
// decimal string (optional sign, optional exponent) counts as a number.
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

const num = (v: unknown): number | null => {
  if (typeof v === "string" && !DECIMAL.test(v)) return null;
  if (typeof v !== "string" && typeof v !== "number") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** A price: a number above zero. Zero or negative is a missing value, not a quote. */
const price = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};

/** A size: a number that is not negative. */
const size = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n >= 0 ? n : null;
};

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);

function parseLevel(raw: unknown): LiveLevel | null {
  if (!isObj(raw)) return null;
  const px = price(raw.px);
  const sz = size(raw.sz);
  return px != null && sz != null ? { px, sz } : null;
}

export function parseBbo(data: unknown): LiveBbo | null {
  if (!isObj(data) || typeof data.coin !== "string") return null;
  const time = num(data.time);
  if (time == null || !Array.isArray(data.bbo)) return null;
  return { coin: data.coin, time, bid: parseLevel(data.bbo[0]), ask: parseLevel(data.bbo[1]) };
}

/** A trades message is an array and can hold more than one trade; the first
 *  message after a subscribe is a backlog of recent trades (about 30), with
 *  nothing marking it as such. Malformed entries are dropped. */
export function parseTrades(data: unknown): LiveTrade[] {
  if (!Array.isArray(data)) return [];
  const out: LiveTrade[] = [];
  for (const raw of data) {
    if (!isObj(raw) || typeof raw.coin !== "string") continue;
    const px = price(raw.px);
    const sz = size(raw.sz);
    const time = num(raw.time);
    const tid = num(raw.tid);
    if (px == null || sz == null || time == null || tid == null) continue;
    if (raw.side !== "A" && raw.side !== "B") continue;
    out.push({ coin: raw.coin, side: raw.side, px, sz, time, tid });
  }
  return out;
}

export function parseAssetCtx(data: unknown): LiveAssetCtx | null {
  if (!isObj(data) || typeof data.coin !== "string" || !isObj(data.ctx)) return null;
  const c = data.ctx;
  const impact = Array.isArray(c.impactPxs) ? [price(c.impactPxs[0]), price(c.impactPxs[1])] : null;
  return {
    coin: data.coin,
    funding: num(c.funding),
    premium: num(c.premium),
    openInterest: size(c.openInterest),
    markPx: price(c.markPx),
    oraclePx: price(c.oraclePx),
    midPx: price(c.midPx),
    impactPxs: impact && impact[0] != null && impact[1] != null ? [impact[0], impact[1]] : null,
    prevDayPx: price(c.prevDayPx),
    dayNtlVlm: size(c.dayNtlVlm),
  };
}

// ── Fold ─────────────────────────────────────────────────────────────────────

export type LiveTick =
  | { kind: "bbo"; bbo: LiveBbo }
  | { kind: "trades"; trades: LiveTrade[] }
  /** activeAssetCtx carries no timestamp of its own, so the caller says when
   *  it was received (local clock, epoch ms). */
  | { kind: "ctx"; ctx: LiveAssetCtx; receivedAt: number }
  /** The socket was (re)opened. bbo is only sent when it changes and has no
   *  snapshot on subscribe, so whatever the book did during the outage is
   *  never replayed: the held book mid can no longer be trusted to be current. */
  | { kind: "reset" };

export interface LiveState {
  price: LivePrice;
  /** True while `price.mid` comes from a two-sided bbo. While false the mid
   *  follows activeAssetCtx's midPx instead. */
  midFromBook: boolean;
  /** Exchange time of the trade behind `price.last`. */
  lastTradeTime: number | null;
  /** True once `price.time` holds an exchange timestamp (bbo or trade) rather
   *  than the local receipt time of an activeAssetCtx. */
  exchangeTimed: boolean;
}

export const EMPTY_LIVE_PRICE: LivePrice = { mid: null, last: null, mark: null, oracle: null, time: null };
export const EMPTY_LIVE_STATE: LiveState = {
  price: EMPTY_LIVE_PRICE,
  midFromBook: false,
  lastTradeTime: null,
  exchangeTimed: false,
};

/** The next `price.time` after a tick stamped by the exchange. A receipt-time
 *  seed is replaced outright; exchange times only ever move forward. */
const stamp = (state: LiveState, t: number) =>
  state.exchangeTimed && state.price.time != null && state.price.time > t ? state.price.time : t;

/** Folds one tick into the state and returns a new state (never mutates).
 *
 *  mid    — midpoint of a two-sided bbo. Before the first one, while a side of
 *           the book is empty, and after a reconnect until the book next
 *           speaks, the venue's own midPx from activeAssetCtx — and null when
 *           the venue sends none. A mid is never held past its source.
 *  last   — the newest trade in a trades message. Taking only the newest is
 *           what makes the unmarked backlog safe: it acts as a seed and its
 *           older trades are never replayed as if they were live. A trade
 *           older than the one already held (a backlog re-sent after a
 *           reconnect) is ignored.
 *  mark / oracle — activeAssetCtx, as sent: a field the venue leaves out of a
 *           later message goes back to null rather than keeping the old value.
 *  time   — the latest EXCHANGE timestamp seen (bbo or trade). The receipt
 *           time of an activeAssetCtx is used only until the first of those
 *           arrives, so the local and exchange clocks are never compared.
 *           This means mark / oracle can change while `time` stands still on
 *           a quiet market: `time` says when the price last moved on the
 *           exchange, not whether the feed is alive. */
export function foldTick(state: LiveState, tick: LiveTick): LiveState {
  const p = state.price;
  switch (tick.kind) {
    case "bbo": {
      const { bid, ask, time } = tick.bbo;
      const nextTime = stamp(state, time);
      // Written as bid + half the spread so two huge quotes cannot overflow.
      const mid = bid && ask ? bid.px + (ask.px - bid.px) / 2 : null;
      if (mid != null && Number.isFinite(mid) && mid > 0) {
        return { ...state, exchangeTimed: true, midFromBook: true, price: { ...p, mid, time: nextTime } };
      }
      // One-sided book: there is no midpoint, so the old one is dropped. The
      // next activeAssetCtx (about one a second) supplies the venue's, if any.
      return { ...state, exchangeTimed: true, midFromBook: false, price: { ...p, mid: null, time: nextTime } };
    }
    case "trades": {
      let newest: LiveTrade | null = null;
      for (const t of tick.trades) if (!newest || t.time >= newest.time) newest = t;
      if (!newest) return state;
      if (state.lastTradeTime != null && newest.time < state.lastTradeTime) return state;
      return {
        ...state,
        exchangeTimed: true,
        lastTradeTime: newest.time,
        price: { ...p, last: newest.px, time: stamp(state, newest.time) },
      };
    }
    case "ctx": {
      const { ctx, receivedAt } = tick;
      return {
        ...state,
        price: {
          mid: state.midFromBook ? p.mid : ctx.midPx,
          last: p.last,
          mark: ctx.markPx,
          oracle: ctx.oraclePx,
          time: p.time ?? receivedAt,
        },
      };
    }
    case "reset":
      // The numbers stay (the caller reports the socket state separately) but
      // the mid stops being book-owned, so the activeAssetCtx snapshot that
      // answers the resubscribe replaces it instead of being ignored.
      return state.midFromBook ? { ...state, midFromBook: false } : state;
  }
}

export function foldTicks(ticks: Iterable<LiveTick>, from: LiveState = EMPTY_LIVE_STATE): LiveState {
  let state = from;
  for (const t of ticks) state = foldTick(state, t);
  return state;
}
