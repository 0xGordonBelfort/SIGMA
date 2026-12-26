// Sigma Perps — the execution core, TESTNET only. ISOMORPHIC: no
// "server-only", no key, no env read. Two callers build a context and hand it
// in, and both run exactly this code:
//   - server/testnet.ts — the shared test wallet (env agent key, dev only);
//   - useTesterPerps.ts — each tester's own account, signed in their browser
//     by an agent key that never leaves that browser.
// Every guard below (the size check, the oracle band, rounding, TP/SL
// grouping, the builder field, the halt) is therefore the same for both.
// There is no per-order maximum (founder, 2026-11-22): the venue's own
// margin, minimum and open-interest limits are what bound an order.
//
// Moved out of server/testnet.ts WITHOUT a behaviour change: the bodies are
// the same, with `runtime()` / `exchange()` / `userAddress()` replaced by the
// context. The only new thing is marketLimitPx(), the oracle-band pricing that
// placeOrder and closeAllPositions each carried a copy of (same arithmetic,
// same order of operations, so the same float).
//
// MONEY: every figure here is the venue's own USDC figure (test USDC on the
// test network). The app shows them 1:1 as dollars; an order's size in $ is
// sent as USDC notional (sizeUsd / reference price = coin size). There is no
// conversion anywhere.
//
// Never log a key, an account object, or a raw SDK error (they can carry
// request bodies). Callers get `message` strings only.
import { ApiRequestError, TransportError, type ExchangeClient, type InfoClient } from "@nktkas/hyperliquid";
import { formatPrice, formatSize } from "@nktkas/hyperliquid/utils";
import { BUILDER_ADDRESS, BUILDER_FEE_TENTHS_BP } from "../config";
import { assertTestnetClient } from "./testnetClients";

/** The most leverage the app will ever set, whatever a market allows. The
 *  slider's ceiling (useTestnet.ts MAX_LEVERAGE) re-exports this number. */
export const MAX_LEVERAGE = 40;
/** A market order is sent as an immediate-or-cancel limit this far through
 *  the mark, which is how Hyperliquid's own front end does it. This is the
 *  allowance for a caller that names none (the ticket, and every close). */
const MARKET_SLIPPAGE = 0.02;
/** What a caller may ask for instead, in percent. The ticket no longer sends
 *  one (its slippage field is gone), so today every order takes
 *  MARKET_SLIPPAGE; the optional field is still accepted and still checked. */
export const MIN_SLIPPAGE_PCT = 0.05;
export const MAX_SLIPPAGE_PCT = 5;
export const validSlippagePct = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= MIN_SLIPPAGE_PCT && v <= MAX_SLIPPAGE_PCT;

export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message.slice(0, 300) : "Unknown error";

export type UniverseRow = { name: string; szDecimals: number; maxLeverage: number };

/** Everything the core needs from its caller. Nothing here takes a URL or a
 *  network: the clients come from testnetClients.ts, and every exchange call
 *  re-asserts the test network on the client it is about to use. */
export interface ExecContext {
  /** The signing client. Lazy: the server builds its singleton on first use. */
  exchange: () => ExchangeClient;
  info: InfoClient;
  /** The account every read and every close is keyed on, or null when none
   *  is configured (the shared path only; a tester's is always set). */
  user: () => `0x${string}` | null;
  /** App-side kill switch: while true, no order is sent. */
  isHalted: () => boolean;
  setHalted: (on: boolean) => void;
  /** The market list, cached by the caller (see universeCache). */
  universe: () => Promise<UniverseRow[]>;
  /** setLeverage reads meta NOW and hands the fresh list back to the cache. */
  storeUniverse: (u: UniverseRow[]) => void;
}

/** The minute-long market-list cache both callers used to keep inline. */
export function universeCache(info: InfoClient) {
  let meta: { at: number; universe: UniverseRow[] } | null = null;
  return {
    universe: async () => {
      if (!meta || Date.now() - meta.at > 60_000) {
        const m = await info.meta();
        meta = { at: Date.now(), universe: m.universe };
      }
      return meta.universe;
    },
    storeUniverse: (u: UniverseRow[]) => {
      meta = { at: Date.now(), universe: u };
    },
  };
}

/** The signer, re-checked as a TEST-network client before every use. */
function signer(ctx: ExecContext): ExchangeClient {
  const ex = ctx.exchange();
  assertTestnetClient(ex);
  return ex;
}

/** Sigma's builder code rides on every order once a builder is configured.
 *  `f` is tenths of a basis point; the address is already lowercase. */
const builderField = () =>
  BUILDER_ADDRESS ? { builder: { b: BUILDER_ADDRESS as `0x${string}`, f: BUILDER_FEE_TENTHS_BP } } : {};

/** A market order's limit price: `slippage` through the mid, then held inside
 *  the venue's oracle band. The venue refuses any price further than about
 *  1 / maxLeverage from its ORACLE ("Price too far from oracle"). That band is
 *  inferred from testnet behaviour, not documented, so the price is held just
 *  inside it. On testnet the oracle can sit outside the book, and then a
 *  "market" order rests at the band's edge instead of filling. Used by
 *  placeOrder and closeAllPositions alike. */
export function marketLimitPx(o: {
  mid: number;
  oracle: number;
  isBuy: boolean;
  maxLeverage: number;
  slippage: number;
}): number {
  let px = o.mid * (o.isBuy ? 1 + o.slippage : 1 - o.slippage);
  if (o.oracle > 0) {
    const band = (1 / o.maxLeverage) * 0.98;
    px = o.isBuy ? Math.min(px, o.oracle * (1 + band)) : Math.max(px, o.oracle * (1 - band));
  }
  return px;
}

export interface OrderInput {
  coin: string;
  side: "buy" | "sell";
  type: "limit" | "market";
  price: number | null;
  sizeUsd: number;
  /** Only ever shrinks an open position. Used to close. */
  reduceOnly?: boolean;
  /** MARKET orders only: how far through the mid the order may be priced, in
   *  percent (0.5 = 0.5%). Left out: MARKET_SLIPPAGE. It only ever replaces
   *  that allowance; the oracle band below still caps the price. Ignored for
   *  a limit order. */
  slippagePct?: number | null;
  /** Take Profit / Stop Loss trigger prices. Each one present is sent WITH
   *  the opening order, in the same action, as a reduce-only market trigger
   *  on the opposite side for the same size (see buildOrders). */
  takeProfit?: number | null;
  stopLoss?: number | null;
}

/** What became of one attached Take Profit or Stop Loss. */
export interface AttachedResult {
  kind: "tp" | "sl";
  ok: boolean;
  triggerPx: string;
  error?: string;
}

export interface OrderResult {
  status: "resting" | "filled";
  oid: number;
  price: string;
  /** The size SENT. */
  size: string;
  /** Set only when the venue filled LESS than `size` (a market order is
   *  immediate-or-cancel, and the venue answers "filled" for a part fill):
   *  what it did fill, or null when it did not say. */
  partFilled?: string | null;
  avgPx?: string;
  /** One entry per Take Profit / Stop Loss that was sent with the order, in
   *  the order sent. Absent when none was. */
  attached?: AttachedResult[];
}

/** A market trigger still carries a limit price: the worst price it may fill
 *  at once it fires. The SDK's types and README say nothing about what it
 *  should be; the venue's own front end and reference client price it 10%
 *  through the trigger, against the closing side, so that is used here. */
const TRIGGER_SLIPPAGE = 0.1;
/** A Take Profit or Stop Loss further than this from the reference price is
 *  a typing slip (a dropped or doubled digit), not a level. */
const MAX_TPSL_DISTANCE = 0.9;
const TPSL_NAME = { tp: "Take Profit", sl: "Stop Loss" } as const;

type OrderParams = Parameters<ExchangeClient["order"]>[0];

/** ONE Take Profit or Stop Loss, as the order that carries it out: checked
 *  against `refPx` and built as a reduce-only market trigger on the CLOSING
 *  side for size `s`. Shared by an order's attached levels (buildOrders) and
 *  a position's own (buildPositionTpsl), so the two can never be priced or
 *  checked differently. Pure; throws before anything is signed.
 *  `also` runs between the side check and the distance check (buildOrders'
 *  extra Stop Loss check for a limit order lives there, in its old place). */
function tpslChild(o: {
  kind: "tp" | "sl";
  raw: unknown;
  asset: number;
  szDecimals: number;
  /** The position (or the order that opens it) is a long. */
  long: boolean;
  refPx: number;
  /** What `refPx` is called in a refusal: "limit", "current", "mark". */
  refName: string;
  s: string;
  also?: (level: number, above: boolean) => void;
}): OrderParams["orders"][number] {
  const name = TPSL_NAME[o.kind];
  if (typeof o.raw !== "number" || !Number.isFinite(o.raw) || !(o.raw > 0)) {
    throw new Error(`${name} must be a price above zero.`);
  }
  let triggerPx: string;
  try {
    triggerPx = formatPrice(o.raw, o.szDecimals);
  } catch {
    throw new Error(`${name} must be a price above zero.`);
  }
  // Compared AFTER rounding, so rounding can never carry a level across
  // the reference price.
  const level = Number(triggerPx);
  // Profit is above the entry for a long and below it for a short; the
  // stop is the other way round.
  const above = (o.kind === "tp") === o.long;
  if (above ? !(level > o.refPx) : !(level < o.refPx)) {
    throw new Error(
      `${name} must be ${above ? "above" : "below"} the ${o.refName} price for a ${o.long ? "long" : "short"}.`
    );
  }
  o.also?.(level, above);
  if (Math.abs(level - o.refPx) / o.refPx > MAX_TPSL_DISTANCE) {
    throw new Error(`${name} is too far from the ${o.refName} price.`);
  }
  // The child closes: it sells a long and buys back a short. Its limit is
  // the trigger moved against that side.
  const closeIsBuy = !o.long;
  return {
    a: o.asset,
    b: closeIsBuy,
    p: formatPrice(level * (closeIsBuy ? 1 + TRIGGER_SLIPPAGE : 1 - TRIGGER_SLIPPAGE), o.szDecimals),
    s: o.s,
    r: true,
    t: { trigger: { isMarket: true, triggerPx, tpsl: o.kind } },
  };
}

/** The orders of ONE action: the opening order and, when asked for, its Take
 *  Profit and Stop Loss. Pure — it reads nothing and sends nothing — and it
 *  throws before anything is signed when a level is not usable.
 *  The children are fixed here and never taken from a caller: always
 *  reduce-only (they can shrink a position and can never open or grow one),
 *  always the opposite side, always exactly the parent's size string.
 *  `refPx` is what the levels are measured against: the limit price of a
 *  limit order, the current mid of a market order. */
export function buildOrders(o: {
  asset: number;
  szDecimals: number;
  isBuy: boolean;
  type: "limit" | "market";
  /** The parent's price and size, already formatted. */
  p: string;
  s: string;
  reduceOnly: boolean;
  refPx: number;
  /** LIMIT orders only: the current mid. A limit priced through the market
   *  fills at the market, not at its own price, so a Stop Loss that clears
   *  the limit price can still sit on the wrong side of where the fill
   *  happens and fire at once. With this given, the Stop Loss must clear
   *  the current price as well. */
  marketPx?: number | null;
  takeProfit?: number | null;
  stopLoss?: number | null;
}): { orders: OrderParams["orders"]; grouping: "na" | "normalTpsl"; kinds: ("tp" | "sl")[] } {
  const orders: OrderParams["orders"] = [
    {
      a: o.asset,
      b: o.isBuy,
      p: o.p,
      s: o.s,
      r: o.reduceOnly,
      t: { limit: { tif: o.type === "limit" ? "Gtc" : "FrontendMarket" } },
    },
  ];
  const kinds: ("tp" | "sl")[] = [];
  for (const kind of ["tp", "sl"] as const) {
    const raw = kind === "tp" ? o.takeProfit : o.stopLoss;
    if (raw == null) continue;
    const name = TPSL_NAME[kind];
    // A reduce-only order is a way out; it has no position of its own to protect.
    if (o.reduceOnly) throw new Error(`A reduce-only order takes no ${name}.`);
    orders.push(
      tpslChild({
        kind,
        raw,
        asset: o.asset,
        szDecimals: o.szDecimals,
        long: o.isBuy,
        refPx: o.refPx,
        refName: o.type === "limit" ? "limit" : "current",
        s: o.s,
        also: (level, above) => {
          if (kind === "sl" && o.type === "limit" && o.marketPx != null) {
            if (!(o.marketPx > 0)) throw new Error("No price for this market.");
            if (above ? !(level > o.marketPx) : !(level < o.marketPx)) {
              throw new Error(
                `${name} must be ${above ? "above" : "below"} the current price for a ${o.isBuy ? "long" : "short"}.`
              );
            }
          }
        },
      })
    );
    kinds.push(kind);
  }
  // "normalTpsl": the venue ties the children to this parent and keeps their
  // size fixed. Without children the action is exactly what it always was.
  return { orders, grouping: kinds.length ? "normalTpsl" : "na", kinds };
}

type OrderStatus =
  | { resting: { oid: number } }
  | { filled: { oid: number; avgPx: string; totalSz?: string } }
  | { error: string }
  | string
  | undefined;
const statusError = (st: OrderStatus) =>
  typeof st === "object" && st !== null && "error" in st && typeof st.error === "string" ? st.error : null;

/** The per-order statuses carried by an SDK error, or null when it has none.
 *  The SDK throws as soon as ANY status is an error, so with a grouped action
 *  this is the only place the answer for the other orders can be read. Only
 *  the statuses are taken: the rest of the error can carry the request. */
function statusesIn(e: unknown): OrderStatus[] | null {
  const list = (e as { response?: { response?: { data?: { statuses?: unknown } } } } | null)?.response?.response
    ?.data?.statuses;
  return Array.isArray(list) ? (list as OrderStatus[]) : null;
}

export async function placeOrder(ctx: ExecContext, input: OrderInput): Promise<OrderResult> {
  if (ctx.isHalted()) throw new Error("Trading is halted by the kill switch.");
  // No maximum (founder, 2026-11-22). Finite AND above zero: Infinity > 0 is
  // true, and the tester path calls this in the browser with no JSON hop.
  if (!Number.isFinite(input.sizeUsd) || !(input.sizeUsd > 0)) {
    throw new Error("Order size must be above $0.");
  }
  const uni = await ctx.universe();
  const asset = uni.findIndex((u) => u.name === input.coin);
  if (asset < 0) throw new Error("Unknown market.");
  const { szDecimals } = uni[asset];
  const isBuy = input.side === "buy";

  let px: number;
  // Size comes from the reference price, never from the slippage bound.
  let ref: number;
  // A limit order's Stop Loss is also held to the current price (buildOrders
  // says why), so that one case reads the mid; a plain limit reads nothing.
  let limitMid: number | null = null;
  if (input.type === "limit") {
    if (!(input.price && input.price > 0)) throw new Error("A limit order needs a price.");
    px = input.price;
    ref = px;
    if (input.stopLoss != null) {
      const [, ctxs] = await ctx.info.metaAndAssetCtxs();
      limitMid = Number(ctxs[asset]?.midPx ?? ctxs[asset]?.markPx);
      if (!(limitMid > 0)) throw new Error("No price for this market.");
    }
  } else {
    const [, ctxs] = await ctx.info.metaAndAssetCtxs();
    const mid = Number(ctxs[asset]?.midPx ?? ctxs[asset]?.markPx);
    const oracle = Number(ctxs[asset]?.oraclePx);
    if (!(mid > 0)) throw new Error("No price for this market.");
    // Checked here as well as in the route: a number outside the range must
    // never widen (or invert) the price, whoever the caller is.
    if (input.slippagePct != null && !validSlippagePct(input.slippagePct)) {
      throw new Error(`Slippage must be between ${MIN_SLIPPAGE_PCT}% and ${MAX_SLIPPAGE_PCT}%.`);
    }
    const slippage = input.slippagePct != null ? input.slippagePct / 100 : MARKET_SLIPPAGE;
    px = marketLimitPx({ mid, oracle, isBuy, maxLeverage: uni[asset].maxLeverage, slippage });
    ref = mid;
  }
  const p = formatPrice(px, szDecimals);
  const s = formatSize(input.sizeUsd / ref, szDecimals);
  if (!(Number(s) > 0)) throw new Error("Size is below this market's minimum.");

  // Refuses a Take Profit or Stop Loss that cannot stand, here, before
  // anything is signed. The children are reduce-only and exactly the
  // parent's size, so the parent's size check covers them.
  const { orders, grouping, kinds } = buildOrders({
    asset,
    szDecimals,
    isBuy,
    type: input.type,
    p,
    s,
    reduceOnly: input.reduceOnly === true,
    refPx: input.type === "limit" ? Number(p) : ref,
    marketPx: limitMid,
    takeProfit: input.takeProfit,
    stopLoss: input.stopLoss,
  });

  // ONE action, so nothing is half-sent by this app: the parent and its
  // children reach the venue together or not at all.
  let statuses: OrderStatus[];
  // Checked again: the reads above are network round trips, and a halt can
  // arrive during them (setLeverage does the same).
  if (ctx.isHalted()) throw new Error("Trading is halted by the kill switch.");
  try {
    const res = await signer(ctx).order({ orders, grouping, ...builderField() });
    statuses = res.response.data.statuses as OrderStatus[];
  } catch (e) {
    // An order with no children fails exactly as it always did. With
    // children the venue may have taken the parent and refused a child, and
    // that must be reported as placed — so the statuses are read from the
    // error instead of treating the whole action as refused.
    const partial = kinds.length ? statusesIn(e) : null;
    if (!partial) throw e;
    statuses = partial;
  }
  const st = statuses[0];
  const parentFilled = typeof st === "object" && st !== null && "filled" in st;
  // A market order is immediate-or-cancel: it can match PART of the size and
  // drop the rest, and the venue answers "filled" for that too (see
  // closeAllPositions). The venue places the children only once the parent
  // has filled in full, so a part fill leaves a position with NO Take Profit
  // or Stop Loss — it must never be reported as a clean fill with both set.
  const filledSz = parentFilled ? Number(st.filled.totalSz) : NaN;
  const partFill = parentFilled && !(filledSz >= Number(s));
  const attached: AttachedResult[] | undefined = kinds.length
    ? kinds.map((kind, i) => {
        const child = statuses[i + 1];
        const triggerPx = (orders[i + 1].t as { trigger: { triggerPx: string } }).trigger.triggerPx;
        // In place: "waitingForFill" beside a RESTING parent, and
        // "waitingForTrigger" or a resting oid beside a filled one. Beside a
        // filled parent "waitingForFill" means the venue has not armed the
        // child, so it is not counted as set.
        const error =
          child === undefined
            ? "No answer came back for it."
            : (statusError(child) ??
              (partFill
                ? "the order filled only in part."
                : parentFilled && child === "waitingForFill"
                  ? "it is not confirmed as active."
                  : null));
        return error ? { kind, ok: false, triggerPx, error } : { kind, ok: true, triggerPx };
      })
    : undefined;
  if (typeof st === "object" && st !== null && "resting" in st) {
    return { status: "resting", oid: st.resting.oid, price: p, size: s, ...(attached ? { attached } : {}) };
  }
  if (parentFilled) {
    return {
      status: "filled",
      oid: st.filled.oid,
      price: p,
      size: s,
      avgPx: st.filled.avgPx,
      ...(partFill ? { partFilled: Number.isFinite(filledSz) ? (st.filled.totalSz as string) : null } : {}),
      ...(attached ? { attached } : {}),
    };
  }
  // The parent was refused. A child's own refusal is often the real reason
  // (the venue answers each order of the group), so it is named too.
  const reasons = [
    statusError(st) ?? "Order was not accepted.",
    ...(attached ?? []).filter((c) => c.error && c.error !== statusError(st)).map((c) => `${TPSL_NAME[c.kind]}: ${c.error}`),
  ];
  throw new Error(reasons.join(" "));
}

export interface CloseResult {
  coin: string;
  ok: boolean;
  status?: "filled";
  oid?: number;
  /** The size SENT, in coin; `filled` is what went when that was less. */
  size?: string;
  filled?: string;
  price?: string;
  avgPx?: string;
  error?: string;
  /** Leftover Take Profit / Stop Loss triggers of this market removed after
   *  the close (see cancelLeftoverTriggers); absent when there were none. */
  triggersCancelled?: number;
  /** Set when they could NOT be removed: they are still resting. */
  triggerCancelError?: string;
}

/** What a resting order carries. The venue does not always send `children`, and
 *  the SDK passes the reply through unchecked. */
const childrenOf = (o: { children?: unknown }) => (Array.isArray(o.children) ? (o.children as { oid?: number }[]) : []);

/** The Take Profits and Stop Losses that resting orders carry, by id. The venue
 *  lists each of them twice: under its order, and as an order of its own beside
 *  it, reduce-only and on the closing side, with the same id (12 of 12 read on
 *  its test network, 2026-12-26). They wait for that order to fill, and are no
 *  levels of what is open. */
const carriedBy = (orders: readonly { children?: unknown }[]) => new Set(orders.flatMap((o) => childrenOf(o).map((child) => child.oid)));

/** After a market's position is closed: cancel that market's resting
 *  reduce-only trigger orders. The Take Profit / Stop Loss sent with an order
 *  are fixed-size triggers tied to that ORDER, and the venue does not remove
 *  them when the position goes (it does that only for position-level TP/SL).
 *  Reduce-only means one left behind cannot OPEN a position, but it can
 *  CLOSE the next one opened the same way, at a stale price and size — and
 *  every new order with levels would add another pair. Position-level ones
 *  are left to the venue, and those a resting order carries are that order's
 *  (carriedBy) and are not touched.
 *  Not reached by a position closed with an opposite ORDER: for that the
 *  Orders tab's Cancel list is the way, which is why it names triggers. */
async function cancelLeftoverTriggers(ctx: ExecContext, coin: string, asset: number) {
  const user = ctx.user();
  if (!user) return { cancelled: 0 };
  const open = await ctx.info.frontendOpenOrders({ user });
  const carried = carriedBy(open);
  const left = open.filter(
    (o) => o.coin === coin && o.isTrigger === true && o.reduceOnly === true && o.isPositionTpsl !== true && !carried.has(o.oid)
  );
  if (!left.length) return { cancelled: 0 };
  await signer(ctx).cancel({ cancels: left.map((o) => ({ a: asset, o: o.oid })) });
  return { cancelled: left.length };
}

/** A market name as a close request may carry it: letters and digits, with
 *  at most one "dex:" prefix (a builder-deployed market). Anything else is
 *  refused before the venue is asked. */
const CLOSE_COIN_RE = /^(?:[A-Za-z0-9]{1,16}:)?[A-Za-z0-9]{1,20}$/;

/** The close route's optional `coin`: absent means every position (Close
 *  All); a string must be a market name; anything else is refused. */
export function parseCloseCoin(v: unknown): { ok: true; coin: string | null } | { ok: false; error: string } {
  if (v === undefined) return { ok: true, coin: null };
  if (typeof v === "string" && CLOSE_COIN_RE.test(v)) return { ok: true, coin: v };
  return { ok: false, error: "Unknown market." };
}

/** WHICH positions a close sends for: every non-zero row, or with `coin`
 *  only that market's. `missing` is true when a coin was asked for and has
 *  no open position (the caller reports it; it is never an empty success).
 *  Pure: the rows are the venue's, read at send time. */
export function positionsToClose<T extends { coin: string; szi: string }>(
  rows: readonly T[],
  coin?: string | null
): { close: T[]; missing: boolean } {
  const open = rows.filter((p) => Number(p.szi) !== 0 && (coin == null || p.coin === coin));
  return { close: open, missing: coin != null && open.length === 0 };
}

/** Close every open position — or, with `opts.coin`, that market's only:
 *  one reduce-only immediate-or-cancel order per position, on the opposite
 *  side, for the position's whole size. A single-market close goes through
 *  exactly the same pricing, partial-fill and trigger-sweep steps; a market
 *  with no open position comes back as one failed result.
 *  NOT STOPPED BY THE KILL SWITCH, on purpose: the halt exists to stop NEW
 *  risk, and a close can only take risk off — a halted user must still be
 *  able to get flat.
 *  Nothing here comes from the caller: the positions are read from the venue
 *  at this moment, the size is the position's own, and `r: true` means the
 *  venue will not let the order open or grow anything.
 *  Priced as placeOrder prices a market order (marketLimitPx with
 *  MARKET_SLIPPAGE). The tif is plain "Ioc", so a close that cannot match is
 *  reported as failed instead of being left resting at the band's edge. Ioc
 *  can also match PART of the size and cancel the rest; the venue calls that
 *  "filled" too, so the filled size is compared with the size sent and a part
 *  close is reported as not done.
 *  One request per position: the SDK throws on any refused order, and a
 *  refusal on one market must not hide what happened on another. */
export async function closeAllPositions(ctx: ExecContext, opts?: { coin?: string | null }): Promise<CloseResult[]> {
  const user = ctx.user();
  if (!user) throw new Error("No test wallet address is configured.");
  const only = opts?.coin ?? null;
  const [uni, state, [, ctxs]] = await Promise.all([
    ctx.universe(),
    ctx.info.clearinghouseState({ user }),
    ctx.info.metaAndAssetCtxs(),
  ]);
  const { close: open, missing } = positionsToClose(
    state.assetPositions.map((p) => p.position),
    only
  );
  if (only != null && missing) return [{ coin: only, ok: false, error: "No open position on this market." }];
  const results: CloseResult[] = [];
  for (const pos of open) {
    const coin = pos.coin;
    try {
      const asset = uni.findIndex((u) => u.name === coin);
      if (asset < 0) throw new Error("Unknown market.");
      const { szDecimals, maxLeverage } = uni[asset];
      // A long is closed by selling, a short by buying.
      const isBuy = Number(pos.szi) < 0;
      const mid = Number(ctxs[asset]?.midPx ?? ctxs[asset]?.markPx);
      const oracle = Number(ctxs[asset]?.oraclePx);
      if (!(mid > 0)) throw new Error("No price for this market.");
      const px = marketLimitPx({ mid, oracle, isBuy, maxLeverage, slippage: MARKET_SLIPPAGE });
      const p = formatPrice(px, szDecimals);
      // The venue's own size string, sign dropped: no float in between, so
      // the close is for exactly the position and not a rounding of it.
      const s = formatSize(pos.szi.replace(/^-/, ""), szDecimals);
      const res = await signer(ctx).order({
        orders: [{ a: asset, b: isBuy, p, s, r: true, t: { limit: { tif: "Ioc" } } }],
        grouping: "na",
        // Same builder terms as every other order; nothing about the fee is
        // different for a close.
        ...builderField(),
      });
      const st = res.response.data.statuses[0] as
        | { resting: { oid: number } }
        | { filled: { oid: number; avgPx: string; totalSz?: string } }
        | { error: string }
        | string;
      if (typeof st === "object" && "filled" in st) {
        const filled = Number(st.filled.totalSz);
        if (filled >= Number(s)) {
          // The position is gone, so its leftover triggers go too. A failure
          // here does not make the close a failure; it is reported beside it.
          let swept: { triggersCancelled?: number; triggerCancelError?: string } = {};
          try {
            const { cancelled } = await cancelLeftoverTriggers(ctx, coin, asset);
            if (cancelled > 0) swept = { triggersCancelled: cancelled };
          } catch (e) {
            swept = { triggerCancelError: errorMessage(e) };
          }
          results.push({ coin, ok: true, status: "filled", oid: st.filled.oid, size: s, price: p, avgPx: st.filled.avgPx, ...swept });
        } else {
          // Part of the position is still open (or the venue did not say how
          // much filled): never report that as closed.
          results.push({
            coin,
            ok: false,
            oid: st.filled.oid,
            size: s,
            filled: st.filled.totalSz,
            price: p,
            avgPx: st.filled.avgPx,
            error: Number.isFinite(filled)
              ? `Partly closed: ${st.filled.totalSz} of ${s}`
              : "The filled size was not reported.",
          });
        }
      } else if (typeof st === "object" && "resting" in st) {
        // Cannot happen with Ioc; if it ever does, the position is still open.
        results.push({ coin, ok: false, size: s, price: p, error: "The close is resting, not filled." });
      } else {
        results.push({
          coin,
          ok: false,
          error: typeof st === "object" && "error" in st ? st.error : "Close was not accepted.",
        });
      }
    } catch (e) {
      // One market, and no answer came: whether it closed is not known, which
      // is the caller's to find out (every other send throws this too). In a
      // Close All it is this market's own line, and the rest go on.
      if (only != null && e instanceof TransportError) throw e;
      results.push({ coin, ok: false, error: errorMessage(e) });
    }
  }
  return results;
}

/** A position's own Take Profit / Stop Loss, as the new levels to set. Each
 *  one present replaces that position's current one(s) of its kind; null or
 *  left out means NONE (the existing ones of that kind are removed and
 *  nothing new is placed). */
export interface PositionTpslInput {
  coin: string;
  takeProfit?: number | null;
  stopLoss?: number | null;
  /** The trigger order ids the caller was SHOWN for this position (the
   *  card's TP / SL cell). When given, only those — and the venue's
   *  position-level ones — are replaced: a trigger that appeared after the
   *  caller last looked is left alone. Checked against the open orders read
   *  at send time; an id that is not one of the position's triggers there
   *  changes nothing. Left out: every trigger of the kind is replaced. */
  replace?: readonly number[];
}

export interface PositionTpslResult {
  coin: string;
  /** The position's earlier Take Profit / Stop Loss triggers removed. */
  cancelled: number;
  /** One entry per level placed, in the order sent (tp, then sl). A refused
   *  one leaves the earlier level(s) of its kind in place and says so. */
  set: AttachedResult[];
  /** Set when some earlier triggers could not be removed after the new
   *  levels were placed: the new levels stand, and those old ones still rest
   *  beside them (reduce-only, so they cannot open anything). */
  cancelError?: string;
}

/** The orders that put a Take Profit and/or Stop Loss on an OPEN POSITION.
 *  Pure — reads and sends nothing — and it throws before anything is signed
 *  when a level cannot stand. Every field of the orders is fixed here: the
 *  size is the position's own size string (sign dropped, never a float in
 *  between, never a caller's number), the side is the closing one, and each
 *  is reduce-only, so it can never open or grow a position. The levels are
 *  checked against the MARK, the price the venue triggers on, with the same
 *  rules and the same 10% worst-price convention as an order's attached
 *  levels (tpslChild). Grouped "positionTpsl": the venue's position-level
 *  TP/SL, which follows the position's size and is removed with it. */
export function buildPositionTpsl(o: {
  asset: number;
  szDecimals: number;
  /** The venue's signed position size string (negative is a short). */
  szi: string;
  markPx: number;
  takeProfit?: number | null;
  stopLoss?: number | null;
}): { orders: OrderParams["orders"]; grouping: "positionTpsl"; kinds: ("tp" | "sl")[] } {
  const signed = Number(o.szi);
  if (!Number.isFinite(signed) || signed === 0) throw new Error("No open position in this market.");
  if (!(Number.isFinite(o.markPx) && o.markPx > 0)) throw new Error("No price for this market.");
  const s = formatSize(o.szi.trim().replace(/^-/, ""), o.szDecimals);
  if (!(Number(s) > 0)) throw new Error("No open position in this market.");
  const long = signed > 0;
  const orders: OrderParams["orders"] = [];
  const kinds: ("tp" | "sl")[] = [];
  for (const kind of ["tp", "sl"] as const) {
    const raw = kind === "tp" ? o.takeProfit : o.stopLoss;
    if (raw == null) continue;
    orders.push(
      tpslChild({ kind, raw, asset: o.asset, szDecimals: o.szDecimals, long, refPx: o.markPx, refName: "mark", s })
    );
    kinds.push(kind);
  }
  return { orders, grouping: "positionTpsl", kinds };
}

/** Which of an account's open orders are a position's Take Profit / Stop
 *  Loss: triggers on that market, reduce-only, on the side that CLOSES it
 *  (a sell for a long). Position-level ones and fixed-size ones left by an
 *  order's attached levels alike — both are what the position card shows and
 *  what a new setting replaces. One that a resting order carries is that
 *  order's (carriedBy) and is not touched. Pure. */
export function positionTriggers<
  T extends { coin: string; side: string; oid: number; isTrigger?: boolean; reduceOnly?: boolean; children?: unknown },
>(orders: readonly T[], coin: string, long: boolean): T[] {
  const closeSide = long ? "A" : "B";
  const carried = carriedBy(orders);
  return orders.filter(
    (x) => x.coin === coin && x.isTrigger === true && x.reduceOnly === true && x.side === closeSide && !carried.has(x.oid)
  );
}

/** Which of a position's existing triggers (positionTriggers) a new setting
 *  of `kind` replaces: those of that kind the caller was shown (`replace`),
 *  plus the venue's position-level ones, which a new position-level level
 *  supersedes whoever placed them. No `replace`: all of that kind. Pure. */
export function triggersToReplace<T extends { oid: number; orderType?: string; isPositionTpsl?: boolean }>(
  triggers: readonly T[],
  kind: "tp" | "sl",
  replace?: readonly number[]
): T[] {
  return triggers.filter(
    (x) =>
      (typeof x.orderType === "string" && x.orderType.startsWith("Take Profit") ? "tp" : "sl") === kind &&
      (replace === undefined || x.isPositionTpsl === true || replace.includes(x.oid))
  );
}

/** Per-order answers to a cancel: true where the order is gone (cancelled
 *  now, or already filled or cancelled — either way it no longer rests),
 *  else the venue's reason. */
function cancelOutcomes(statuses: unknown[] | null, n: number): (true | string)[] {
  return Array.from({ length: n }, (_, i) => {
    const st = statuses?.[i];
    if (st === "success") return true;
    const err = statusError(st as OrderStatus);
    if (err && /already canceled|never placed/i.test(err)) return true;
    return err ?? "No answer came back for it.";
  });
}

/** Set (or clear) an open position's Take Profit and Stop Loss.
 *  Nothing here comes from the caller but the market, the two prices and
 *  which existing triggers it was shown: the position, its size and side,
 *  the mark and the existing triggers are read from the venue NOW. The new
 *  levels are checked in full before anything is sent.
 *  PLACE FIRST, THEN REMOVE. The new levels go out in ONE action; only then
 *  are the earlier triggers removed — and only those of a kind whose new
 *  level was ACCEPTED (or that the caller cleared). A refused level leaves
 *  the earlier one of its kind resting, so the position is never left
 *  without a stop it had. For the moment between the two actions both rest;
 *  both are reduce-only on the closing side, so the second can never open
 *  anything. A removal that fails is reported, not thrown: the new levels
 *  already stand.
 *  STOPPED BY THE KILL SWITCH, checked on entry and again right before each
 *  send (the reads are network round trips). */
export async function setPositionTpsl(ctx: ExecContext, input: PositionTpslInput): Promise<PositionTpslResult> {
  if (ctx.isHalted()) throw new Error("Trading is halted by the kill switch.");
  const user = ctx.user();
  if (!user) throw new Error("No test wallet address is configured.");
  if (typeof input.coin !== "string" || !input.coin) throw new Error("Unknown market.");
  const replace =
    input.replace === undefined
      ? undefined
      : Array.isArray(input.replace) && input.replace.every((n) => Number.isSafeInteger(n))
        ? input.replace
        : null;
  if (replace === null) throw new Error("The orders to replace are not order ids.");
  const [uni, state, [, ctxs], open] = await Promise.all([
    ctx.universe(),
    ctx.info.clearinghouseState({ user }),
    ctx.info.metaAndAssetCtxs(),
    ctx.info.frontendOpenOrders({ user }),
  ]);
  const asset = uni.findIndex((u) => u.name === input.coin);
  if (asset < 0) throw new Error("Unknown market.");
  const pos = state.assetPositions.map((p) => p.position).find((p) => p.coin === input.coin && Number(p.szi) !== 0);
  if (!pos) throw new Error("No open position in this market.");
  const markPx = Number(ctxs[asset]?.markPx ?? ctxs[asset]?.midPx);
  const { orders, grouping, kinds } = buildPositionTpsl({
    asset,
    szDecimals: uni[asset].szDecimals,
    szi: pos.szi,
    markPx,
    takeProfit: input.takeProfit ?? null,
    stopLoss: input.stopLoss ?? null,
  });
  const triggers = positionTriggers(open, input.coin, Number(pos.szi) > 0);
  const earlier = {
    tp: triggersToReplace(triggers, "tp", replace),
    sl: triggersToReplace(triggers, "sl", replace),
  };
  if (!earlier.tp.length && !earlier.sl.length && !orders.length) return { coin: input.coin, cancelled: 0, set: [] };

  // 1. Place the new levels.
  let set: AttachedResult[] = [];
  if (orders.length) {
    let statuses: OrderStatus[];
    if (ctx.isHalted()) throw new Error("Trading is halted by the kill switch.");
    try {
      const res = await signer(ctx).order({ orders, grouping, ...builderField() });
      statuses = res.response.data.statuses as OrderStatus[];
    } catch (e) {
      // No answer at all (a dropped connection or a timeout) is thrown as it
      // came, so the caller says "not known" rather than "not set".
      const partial = statusesIn(e);
      if (!partial) {
        if (!(e instanceof ApiRequestError)) throw e;
        // A definite refusal of the whole action: nothing was placed and
        // nothing has been removed.
        throw new Error(`${errorMessage(e)} The earlier TP/SL is unchanged.`);
      }
      statuses = partial;
    }
    set = kinds.map((kind, i) => {
      const triggerPx = (orders[i].t as { trigger: { triggerPx: string } }).trigger.triggerPx;
      const st = statuses[i];
      const error = st === undefined ? "No answer came back for it." : statusError(st);
      if (!error) return { kind, ok: true, triggerPx };
      const kept = earlier[kind].length ? " The earlier one is still in place." : "";
      return { kind, ok: false, triggerPx, error: `${error}${kept}` };
    });
  }

  // 2. Remove the earlier ones: of a kind cleared, or of a kind whose new
  // level was accepted. A refused level's predecessor stays.
  const remove = (["tp", "sl"] as const).flatMap((kind) => {
    const placed = set.find((x) => x.kind === kind);
    return !placed || placed.ok ? earlier[kind] : [];
  });
  if (!remove.length) return { coin: input.coin, cancelled: 0, set };
  if (ctx.isHalted()) {
    if (!set.length) throw new Error("Trading is halted by the kill switch.");
    return { coin: input.coin, cancelled: 0, set, cancelError: "Trading was halted; the earlier TP/SL was not removed." };
  }
  let outcomes: (true | string)[];
  try {
    const res = await signer(ctx).cancel({ cancels: remove.map((x) => ({ a: asset, o: x.oid })) });
    outcomes = cancelOutcomes(res.response.data.statuses, remove.length);
  } catch (e) {
    const partial = statusesIn(e);
    if (partial) {
      outcomes = cancelOutcomes(partial, remove.length);
    } else if (!set.length) {
      // Nothing was placed: this is the whole action, so it fails (or is
      // "not known") exactly as a cancel would.
      throw e;
    } else {
      const why = e instanceof ApiRequestError ? errorMessage(e) : "No reply came back.";
      return {
        coin: input.coin,
        cancelled: 0,
        set,
        cancelError: `The earlier TP/SL may still be in place: ${why}`,
      };
    }
  }
  const cancelled = outcomes.filter((x) => x === true).length;
  const left = remove.map((x, i) => ({ x, why: outcomes[i] })).filter((r) => r.why !== true);
  if (!left.length) return { coin: input.coin, cancelled, set };
  const names = [...new Set(left.map((r) => (r.x.orderType?.startsWith("Take Profit") ? "Take Profit" : "Stop Loss")))];
  const reasons = [...new Set(left.map((r) => r.why as string))].join(" ");
  const cancelError = `The earlier ${names.join(" and ")} could not be removed: ${reasons}`;
  if (!set.length) throw new Error(cancelled ? `${cancelError} Some were removed.` : cancelError);
  return { coin: input.coin, cancelled, set, cancelError };
}

/** The leverage the account has set for one market, as the venue holds it —
 *  it exists per market whether or not a position is open, which is why the
 *  position row alone cannot answer for a flat account. Public data read by
 *  address; no key is used. */
export async function accountLeverage(ctx: ExecContext, coin: string) {
  const user = ctx.user();
  if (!user) throw new Error("No test wallet address is configured.");
  const data = await ctx.info.activeAssetData({ user, coin });
  return { type: data.leverage.type, value: data.leverage.value };
}

/** Set the account's leverage for one market. CROSS margin only: this moves
 *  the multiple and never the margin mode. The venue's action carries the
 *  mode in the same field as the multiple, so sending it for a market the
 *  account holds on isolated margin would switch that market to cross as a
 *  side effect — the mode is read first and anything but cross is refused
 *  here, before anything is signed.
 *  Signed by the same agent client, and so the same nonce sequence, as an order.
 *  STOPPED BY THE KILL SWITCH, unlike a close: more leverage is more risk, and
 *  a halted account changes nothing but its way out. The halt is checked a
 *  second time right before the send: the reads above it are network round
 *  trips, and a halt can arrive during them.
 *  The ceiling is checked against meta read NOW, not the minute-old copy the
 *  order path keeps: the venue lowers a market's maximum from time to time and
 *  a stale ceiling would send a value it refuses. A refusal from the venue
 *  (for one, an open position that the new margin would not cover) is thrown
 *  with the venue's own words. */
export async function setLeverage(ctx: ExecContext, input: { coin: string; leverage: number }) {
  if (ctx.isHalted()) throw new Error("Trading is halted by the kill switch.");
  const meta = await ctx.info.meta();
  ctx.storeUniverse(meta.universe);
  const asset = meta.universe.findIndex((u) => u.name === input.coin);
  if (asset < 0) throw new Error("Unknown market.");
  const max = Math.min(meta.universe[asset].maxLeverage, MAX_LEVERAGE);
  if (!Number.isInteger(input.leverage) || input.leverage < 1 || input.leverage > max) {
    throw new Error(`Leverage must be a whole number from 1 to ${max}.`);
  }
  const current = await accountLeverage(ctx, input.coin);
  if (current.type !== "cross") throw new Error("This market is on isolated margin.");
  if (ctx.isHalted()) throw new Error("Trading is halted by the kill switch.");
  await signer(ctx).updateLeverage({ asset, isCross: true, leverage: input.leverage });
  return { coin: input.coin, leverage: input.leverage };
}

/** Everything resting, for the kill switch. The front-end list — the same
 *  one the Orders tab's Cancel list is drawn from — because it is the one
 *  known to carry untriggered Take Profit / Stop Loss orders; the halt must
 *  cancel exactly what that menu shows. */
async function openOrders(ctx: ExecContext) {
  const user = ctx.user();
  if (!user) return [];
  return ctx.info.frontendOpenOrders({ user });
}

export async function cancelOrder(ctx: ExecContext, coin: string, oid: number) {
  const asset = (await ctx.universe()).findIndex((u) => u.name === coin);
  if (asset < 0) throw new Error("Unknown market.");
  await signer(ctx).cancel({ cancels: [{ a: asset, o: oid }] });
}

/** Kill switch, venue side: halt, cancel everything resting on the account,
 *  and ask the venue to cancel anything that slips through a few seconds
 *  later. It never retires an agent: that needs the account owner's own
 *  signature. */
export async function killAll(ctx: ExecContext) {
  ctx.setHalted(true);
  const uni = await ctx.universe();
  const orders = await openOrders(ctx);
  let cancelled = 0;
  let cancelError: string | null = null;
  if (orders.length) {
    try {
      await signer(ctx).cancel({
        cancels: orders.map((o) => ({ a: uni.findIndex((u) => u.name === o.coin), o: o.oid })),
      });
      cancelled = orders.length;
    } catch (e) {
      cancelError = errorMessage(e);
    }
  }
  // scheduleCancel is a dead-man's switch. Hyperliquid only allows it for
  // accounts with enough traded volume, so a refusal here is reported, not fatal.
  let scheduled = false;
  let scheduleError: string | null = null;
  try {
    await signer(ctx).scheduleCancel({ time: Date.now() + 10_000 });
    scheduled = true;
  } catch (e) {
    scheduleError = errorMessage(e);
  }
  return { cancelled, cancelError, scheduled, scheduleError };
}

/** What kind of trigger an open order is, and its trigger price; null for a
 *  plain order. Takes `unknown` because the SDK types a parent's children
 *  that way. */
function triggerOf(o: unknown): { kind: "tp" | "sl"; price: number } | null {
  const t = o as { isTrigger?: unknown; orderType?: unknown; triggerPx?: unknown } | null;
  if (!t || t.isTrigger !== true || typeof t.orderType !== "string") return null;
  const price = Number(t.triggerPx);
  if (!(price > 0)) return null;
  return { kind: t.orderType.startsWith("Take Profit") ? "tp" : "sl", price };
}

/** The account as the app shows it. Same shape the /state route has always
 *  returned; readAccount below adds the venue's agent list beside it. */
export async function accountState(ctx: ExecContext) {
  return (await readAccount(ctx))?.account ?? null;
}

/** The account plus the venue's list of its extra agents (one read of each,
 *  shared). The tester path needs the list to know whether its own agent is
 *  still live. */
export async function readAccount(ctx: ExecContext) {
  const user = ctx.user();
  if (!user) return null;
  const [state, orders, fills, agents, maxFee] = await Promise.all([
    ctx.info.clearinghouseState({ user }),
    // The front-end list, not the plain one: it says which orders are
    // triggers (a Take Profit or Stop Loss), at what price, and which
    // children a resting parent carries. The venue removes a trigger when
    // its position closes only for position-level TP/SL, and these are
    // fixed-size ones tied to an order. Close All removes them itself
    // (cancelLeftoverTriggers); after a close by an opposite ORDER the
    // Orders tab's Cancel list is the way. One left behind is reduce-only,
    // so it cannot open a position — but it can close the NEXT one.
    ctx.info.frontendOpenOrders({ user }),
    // null, not []: a failed read must not look like "no fills" (mapAccount
    // says so in `fillsKnown`; fillEvents.ts would take an empty list, were it
    // the first a page gets, for the account's history and announce its last
    // fills as new on the next read that got them).
    ctx.info.userFills({ user }).catch(() => null),
    // null, not []: a failed read must not look like "no agent".
    ctx.info.extraAgents({ user }).catch(() => null),
    BUILDER_ADDRESS
      ? ctx.info.maxBuilderFee({ user, builder: BUILDER_ADDRESS as `0x${string}` }).catch(() => 0)
      : Promise.resolve(0),
  ]);
  return mapAccount(user, state, orders, fills, agents, maxFee);
}

type Info = InfoClient;

/** The venue marked a fill row as THIS account being liquidated: the row's
 *  liquidation mark names the account, or names nobody (a mark that does not
 *  say whose is read as the ledger's rule reads it, fillLedger.ts: such a
 *  row is not announced and not credited). No mark: an ordinary row. */
function ownLiquidation(mark: { liquidatedUser?: string } | null | undefined, user: string): boolean {
  if (mark == null) return false;
  const who = typeof mark.liquidatedUser === "string" ? mark.liquidatedUser : "";
  return who === "" || who.toLowerCase() === user.toLowerCase();
}

/** Pure: the venue's replies, mapped to what the app shows. Shared by the
 *  server's one-shot read above and the tester path's polls (which read the
 *  pieces at different rates). */
export function mapAccount(
  user: `0x${string}`,
  state: Awaited<ReturnType<Info["clearinghouseState"]>>,
  orders: Awaited<ReturnType<Info["frontendOpenOrders"]>>,
  /** Null when the venue's list could not be read. */
  fills: Awaited<ReturnType<Info["userFills"]>> | null,
  agents: readonly { address: string; name: string; validUntil: number }[] | null,
  maxFee: number
) {
  const account = {
    user,
    accountValue: Number(state.marginSummary.accountValue),
    withdrawable: Number(state.withdrawable),
    // The Account card's overview (the same reply, two more of its figures):
    // the maintenance margin the cross account's positions need, and their
    // total notional. Read-only; nothing here is used to size or send.
    maintenanceMargin: Number(state.crossMaintenanceMarginUsed),
    totalNotional: Number(state.marginSummary.totalNtlPos),
    positions: state.assetPositions
      .map((p) => p.position)
      .filter((p) => Number(p.szi) !== 0)
      .map((p) => ({
        coin: p.coin,
        size: Number(p.szi),
        entryPx: Number(p.entryPx),
        unrealizedPnl: Number(p.unrealizedPnl),
        // The rest of the venue's position row, for the position cards.
        positionValue: Number(p.positionValue),
        /** Unrealised PNL over the margin in use, as a fraction. */
        returnOnEquity: Number(p.returnOnEquity),
        /** Null when the venue gives none (a position that cannot be liquidated). */
        liquidationPx: p.liquidationPx == null ? null : Number(p.liquidationPx),
        marginUsed: Number(p.marginUsed),
        leverage: { type: p.leverage.type, value: p.leverage.value },
        /** The venue's own sign: what the position has PAID since it opened
         *  (negative when it has received). */
        cumFundingSinceOpen: Number(p.cumFunding.sinceOpen),
      })),
    orders: orders.map((o) => ({
      coin: o.coin,
      oid: o.oid,
      side: o.side === "B" ? ("buy" as const) : ("sell" as const),
      price: Number(o.limitPx),
      size: Number(o.sz),
      at: o.timestamp,
      trigger: triggerOf(o),
      /** Only ever shrinks a position (every Take Profit / Stop Loss is). */
      reduceOnly: o.reduceOnly === true,
      /** A position-level Take Profit / Stop Loss (follows the position's size). */
      positionTpsl: o.isPositionTpsl === true,
      // A resting parent's Take Profit / Stop Loss: they go when the parent is
      // cancelled. Each is in this list as an order too, with the same id.
      attached: childrenOf(o).flatMap((child) => {
        const level = triggerOf(child);
        return level ? [{ ...level, oid: child.oid }] : [];
      }),
    })),
    /** False when the venue's list of fills could not be read, and for as
     *  long as it stays unread: `fills` is then empty because nothing is
     *  known, not because there are none. The two readers built on
     *  accountReads.ts (the tester's in useTesterPerps.ts, the shared
     *  wallet's in server/testnet.ts) ask for it again after a few seconds,
     *  further apart each time, up to a minute; readAccount above reads once
     *  and asks for nothing again. */
    fillsKnown: fills !== null,
    fills: (fills ?? []).slice(0, 8).map((f) => ({
      coin: f.coin,
      side: f.side === "B" ? ("buy" as const) : ("sell" as const),
      price: Number(f.px),
      size: Number(f.sz),
      at: f.time,
      builderFee: "builderFee" in f && f.builderFee != null ? Number(f.builderFee) : null,
      // The venue's own identity of the row and what it did (read-only, for
      // fillEvents.ts): the trade's id, its order's id, the venue's wording
      // of the direction, and the position's signed size before it.
      tid: f.tid,
      oid: f.oid,
      dir: f.dir,
      startPosition: Number(f.startPosition),
      // The venue's own mark that THIS account was liquidated in the row,
      // whatever the wording says.
      forced: ownLiquidation(f.liquidation, user),
    })),
    agentApproved: (agents?.length ?? 0) > 0,
    builderFeeApproved: Number(maxFee),
  };
  return {
    account,
    agents: agents
      ? agents.map((x) => ({ address: x.address.toLowerCase(), name: x.name, validUntil: x.validUntil }))
      : null,
  };
}
