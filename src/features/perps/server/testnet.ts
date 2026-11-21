// Sigma Perps — TESTNET execution, server side. This is the only file that
// can place or cancel an order or set leverage, and it can only do so on
// Hyperliquid testnet.
//
// What it holds: the AGENT key (HL_TESTNET_AGENT_PRIVATE_KEY). An agent can
// place and cancel orders and cannot withdraw. The test wallet's main key is
// never read here — approvals are signed by scripts/perps-testnet-setup.mjs.
//
// Never log a key, an account object, or a raw SDK error (they can carry
// request bodies). Callers get `message` strings only.
import "server-only";
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { formatPrice, formatSize } from "@nktkas/hyperliquid/utils";
import { privateKeyToAccount } from "viem/accounts";
import {
  BUILDER_ADDRESS,
  BUILDER_FEE_TENTHS_BP,
  PERPS_NETWORK,
  PERPS_TESTNET_EXECUTION,
  PERPS_TRADING_REGION,
  SIGMA_PERPS,
} from "../config";

/** Hard ceiling on one testnet order, whatever the client sends. Per-user
 *  caps are a production item; this is the floor under them. */
export const MAX_ORDER_USD = 1000;
/** The most leverage the app will ever set, whatever a market allows. The
 *  slider's ceiling (useTestnet.ts MAX_LEVERAGE) is the same number; keep the
 *  two in step. */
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

/** Why execution is unavailable, or null when every switch is on. */
export function executionBlockedReason(): string | null {
  if (!SIGMA_PERPS) return "Perps is switched off.";
  if (PERPS_NETWORK !== "testnet") return "Only the test network is allowed.";
  if (!PERPS_TESTNET_EXECUTION) return "Testnet execution is switched off.";
  if (PERPS_TRADING_REGION !== "open") return "Trading is blocked by the region gate.";
  // One shared test wallet behind an unauthenticated route: a developer's
  // machine only. A deployment needs per-user agents first.
  if (process.env.NODE_ENV === "production") return "Testnet execution runs in development only.";
  if (!process.env.HL_TESTNET_AGENT_PRIVATE_KEY) return "No agent key is configured.";
  if (!userAddress()) return "No test wallet address is configured.";
  return null;
}

/** Only this app's own page may call a write route. Several of them take a
 *  constant or guessable body, so without this any other page open in the
 *  same browser could send one blind as a "simple" cross-site POST. Requiring
 *  a JSON content type forces a preflight (which no route answers), and a
 *  browser's Origin, when it sends one, must be this host. Used by all five
 *  write routes (order, cancel, close, kill, leverage). */
export function fromThisApp(req: Request) {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return false;
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

export const userAddress = () =>
  (process.env.HL_TESTNET_USER_ADDRESS?.toLowerCase() as `0x${string}` | undefined) ?? null;

interface Runtime {
  exchange: ExchangeClient | null;
  info: InfoClient;
  /** App-side kill switch: while true, no order is sent. */
  halted: boolean;
  meta: { at: number; universe: { name: string; szDecimals: number; maxLeverage: number }[] } | null;
}

// ONE agent client per process (the SDK keeps an atomic millisecond nonce per
// address). Kept on globalThis so dev hot-reload does not create a second.
const g = globalThis as unknown as { __sigmaPerpsTestnet?: Runtime };
function runtime(): Runtime {
  if (!g.__sigmaPerpsTestnet) {
    const transport = new HttpTransport({ isTestnet: true });
    g.__sigmaPerpsTestnet = {
      exchange: null,
      info: new InfoClient({ transport }),
      halted: false,
      meta: null,
    };
  }
  return g.__sigmaPerpsTestnet;
}

function exchange(): ExchangeClient {
  const rt = runtime();
  if (!rt.exchange) {
    const key = process.env.HL_TESTNET_AGENT_PRIVATE_KEY as `0x${string}`;
    rt.exchange = new ExchangeClient({
      transport: new HttpTransport({ isTestnet: true }),
      wallet: privateKeyToAccount(key),
    });
  }
  return rt.exchange;
}

async function universe() {
  const rt = runtime();
  if (!rt.meta || Date.now() - rt.meta.at > 60_000) {
    const meta = await rt.info.meta();
    rt.meta = { at: Date.now(), universe: meta.universe };
  }
  return rt.meta.universe;
}

export const isHalted = () => runtime().halted;
export const setHalted = (on: boolean) => {
  runtime().halted = on;
};

export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message.slice(0, 300) : "Unknown error";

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
    if (typeof raw !== "number" || !Number.isFinite(raw) || !(raw > 0)) {
      throw new Error(`${name} must be a price above zero.`);
    }
    let triggerPx: string;
    try {
      triggerPx = formatPrice(raw, o.szDecimals);
    } catch {
      throw new Error(`${name} must be a price above zero.`);
    }
    // Compared AFTER rounding, so rounding can never carry a level across
    // the reference price.
    const level = Number(triggerPx);
    // Profit is above the entry for a long and below it for a short; the
    // stop is the other way round.
    const above = (kind === "tp") === o.isBuy;
    if (above ? !(level > o.refPx) : !(level < o.refPx)) {
      throw new Error(
        `${name} must be ${above ? "above" : "below"} the ${o.type === "limit" ? "limit" : "current"} price for a ${o.isBuy ? "long" : "short"}.`
      );
    }
    if (kind === "sl" && o.type === "limit" && o.marketPx != null) {
      if (!(o.marketPx > 0)) throw new Error("No price for this market.");
      if (above ? !(level > o.marketPx) : !(level < o.marketPx)) {
        throw new Error(
          `${name} must be ${above ? "above" : "below"} the current price for a ${o.isBuy ? "long" : "short"}.`
        );
      }
    }
    if (Math.abs(level - o.refPx) / o.refPx > MAX_TPSL_DISTANCE) {
      throw new Error(`${name} is too far from the ${o.type === "limit" ? "limit" : "current"} price.`);
    }
    // The child closes: it sells a long and buys back a short. Its limit is
    // the trigger moved against that side.
    const closeIsBuy = !o.isBuy;
    orders.push({
      a: o.asset,
      b: closeIsBuy,
      p: formatPrice(level * (closeIsBuy ? 1 + TRIGGER_SLIPPAGE : 1 - TRIGGER_SLIPPAGE), o.szDecimals),
      s: o.s,
      r: true,
      t: { trigger: { isMarket: true, triggerPx, tpsl: kind } },
    });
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

export async function placeOrder(input: OrderInput): Promise<OrderResult> {
  const rt = runtime();
  if (rt.halted) throw new Error("Trading is halted by the kill switch.");
  if (!(input.sizeUsd > 0) || input.sizeUsd > MAX_ORDER_USD) {
    throw new Error(`Order size must be between $0 and $${MAX_ORDER_USD}.`);
  }
  const uni = await universe();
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
      const [, ctxs] = await rt.info.metaAndAssetCtxs();
      limitMid = Number(ctxs[asset]?.midPx ?? ctxs[asset]?.markPx);
      if (!(limitMid > 0)) throw new Error("No price for this market.");
    }
  } else {
    const [, ctxs] = await rt.info.metaAndAssetCtxs();
    const mid = Number(ctxs[asset]?.midPx ?? ctxs[asset]?.markPx);
    const oracle = Number(ctxs[asset]?.oraclePx);
    if (!(mid > 0)) throw new Error("No price for this market.");
    // Checked here as well as in the route: a number outside the range must
    // never widen (or invert) the price, whoever the caller is.
    if (input.slippagePct != null && !validSlippagePct(input.slippagePct)) {
      throw new Error(`Slippage must be between ${MIN_SLIPPAGE_PCT}% and ${MAX_SLIPPAGE_PCT}%.`);
    }
    const slippage = input.slippagePct != null ? input.slippagePct / 100 : MARKET_SLIPPAGE;
    px = mid * (isBuy ? 1 + slippage : 1 - slippage);
    // The venue refuses any price further than about 1 / maxLeverage from its
    // ORACLE ("Price too far from oracle"). That band is inferred from testnet
    // behaviour, not documented, so the price is held just inside it. On
    // testnet the oracle can sit outside the book, and then a "market" order
    // rests at the band's edge instead of filling.
    if (oracle > 0) {
      const band = (1 / uni[asset].maxLeverage) * 0.98;
      px = isBuy ? Math.min(px, oracle * (1 + band)) : Math.max(px, oracle * (1 - band));
    }
    ref = mid;
  }
  const p = formatPrice(px, szDecimals);
  const s = formatSize(input.sizeUsd / ref, szDecimals);
  if (!(Number(s) > 0)) throw new Error("Size is below this market's minimum.");

  // Refuses a Take Profit or Stop Loss that cannot stand, here, before
  // anything is signed. MAX_ORDER_USD above is the parent's cap alone: the
  // children are reduce-only and exactly its size.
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
  if (rt.halted) throw new Error("Trading is halted by the kill switch.");
  try {
    const res = await exchange().order({
      orders,
      grouping,
      // Sigma's builder code rides on every order once a builder is configured.
      // `f` is tenths of a basis point; the address is already lowercase.
      ...(BUILDER_ADDRESS
        ? { builder: { b: BUILDER_ADDRESS as `0x${string}`, f: BUILDER_FEE_TENTHS_BP } }
        : {}),
    });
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
  size?: string;
  price?: string;
  avgPx?: string;
  error?: string;
  /** Leftover Take Profit / Stop Loss triggers of this market removed after
   *  the close (see cancelLeftoverTriggers); absent when there were none. */
  triggersCancelled?: number;
  /** Set when they could NOT be removed: they are still resting. */
  triggerCancelError?: string;
}

/** After a market's position is closed: cancel that market's resting
 *  reduce-only trigger orders. The Take Profit / Stop Loss sent with an order
 *  are fixed-size triggers tied to that ORDER, and the venue does not remove
 *  them when the position goes (it does that only for position-level TP/SL).
 *  Reduce-only means one left behind cannot OPEN a position, but it can
 *  CLOSE the next one opened the same way, at a stale price and size — and
 *  every new order with levels would add another pair. Position-level ones
 *  are left to the venue. A trigger still held by a resting parent is not in
 *  this list (it is that order's child) and is not touched.
 *  Not reached by a position closed with an opposite ORDER: for that the
 *  account menu's Cancel list is the way, which is why it names triggers. */
async function cancelLeftoverTriggers(coin: string, asset: number) {
  const user = userAddress();
  if (!user) return { cancelled: 0 };
  const left = (await runtime().info.frontendOpenOrders({ user })).filter(
    (o) => o.coin === coin && o.isTrigger === true && o.reduceOnly === true && o.isPositionTpsl !== true
  );
  if (!left.length) return { cancelled: 0 };
  await exchange().cancel({ cancels: left.map((o) => ({ a: asset, o: o.oid })) });
  return { cancelled: left.length };
}

/** Close every open position: one reduce-only immediate-or-cancel order per
 *  position, on the opposite side, for the position's whole size.
 *  NOT STOPPED BY THE KILL SWITCH, on purpose: the halt exists to stop NEW
 *  risk, and a close can only take risk off — a halted user must still be
 *  able to get flat.
 *  NOT HELD TO MAX_ORDER_USD either, and that is why nothing here comes from
 *  the caller: the positions are read from the venue at this moment, the size
 *  is the position's own, and `r: true` means the venue will not let the
 *  order open or grow anything. The cap on ordinary orders (placeOrder) is
 *  untouched.
 *  Priced as placeOrder prices a market order (MARKET_SLIPPAGE through the
 *  mid, held inside the oracle band); keep the two in step. The tif is plain
 *  "Ioc", so a close that cannot match is reported as failed instead of being
 *  left resting at the band's edge. Ioc can also match PART of the size and
 *  cancel the rest; the venue calls that "filled" too, so the filled size is
 *  compared with the size sent and a part close is reported as not done.
 *  One request per position: the SDK throws on any refused order, and a
 *  refusal on one market must not hide what happened on another. */
export async function closeAllPositions(): Promise<CloseResult[]> {
  const user = userAddress();
  if (!user) throw new Error("No test wallet address is configured.");
  const rt = runtime();
  const [uni, state, [, ctxs]] = await Promise.all([
    universe(),
    rt.info.clearinghouseState({ user }),
    rt.info.metaAndAssetCtxs(),
  ]);
  const open = state.assetPositions.map((p) => p.position).filter((p) => Number(p.szi) !== 0);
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
      let px = mid * (isBuy ? 1 + MARKET_SLIPPAGE : 1 - MARKET_SLIPPAGE);
      if (oracle > 0) {
        const band = (1 / maxLeverage) * 0.98;
        px = isBuy ? Math.min(px, oracle * (1 + band)) : Math.max(px, oracle * (1 - band));
      }
      const p = formatPrice(px, szDecimals);
      // The venue's own size string, sign dropped: no float in between, so
      // the close is for exactly the position and not a rounding of it.
      const s = formatSize(pos.szi.replace(/^-/, ""), szDecimals);
      const res = await exchange().order({
        orders: [{ a: asset, b: isBuy, p, s, r: true, t: { limit: { tif: "Ioc" } } }],
        grouping: "na",
        // Same builder terms as every other order; nothing about the fee is
        // different for a close.
        ...(BUILDER_ADDRESS
          ? { builder: { b: BUILDER_ADDRESS as `0x${string}`, f: BUILDER_FEE_TENTHS_BP } }
          : {}),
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
            const { cancelled } = await cancelLeftoverTriggers(coin, asset);
            if (cancelled > 0) swept = { triggersCancelled: cancelled };
          } catch (e) {
            swept = { triggerCancelError: errorMessage(e) };
          }
          results.push({ coin, ok: true, status: "filled", size: s, price: p, avgPx: st.filled.avgPx, ...swept });
        } else {
          // Part of the position is still open (or the venue did not say how
          // much filled): never report that as closed.
          results.push({
            coin,
            ok: false,
            size: s,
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
      results.push({ coin, ok: false, error: errorMessage(e) });
    }
  }
  return results;
}

/** The leverage the test account has set for one market, as the venue holds
 *  it — it exists per market whether or not a position is open, which is why
 *  the position row alone cannot answer for a flat account. Public data read
 *  by address; no key is used. */
export async function accountLeverage(coin: string) {
  const user = userAddress();
  if (!user) throw new Error("No test wallet address is configured.");
  const data = await runtime().info.activeAssetData({ user, coin });
  return { type: data.leverage.type, value: data.leverage.value };
}

/** Set the test account's leverage for one market. CROSS margin only: this
 *  moves the multiple and never the margin mode. The venue's action carries
 *  the mode in the same field as the multiple, so sending it for a market the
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
export async function setLeverage(input: { coin: string; leverage: number }) {
  const rt = runtime();
  if (rt.halted) throw new Error("Trading is halted by the kill switch.");
  const meta = await rt.info.meta();
  rt.meta = { at: Date.now(), universe: meta.universe };
  const asset = meta.universe.findIndex((u) => u.name === input.coin);
  if (asset < 0) throw new Error("Unknown market.");
  const max = Math.min(meta.universe[asset].maxLeverage, MAX_LEVERAGE);
  if (!Number.isInteger(input.leverage) || input.leverage < 1 || input.leverage > max) {
    throw new Error(`Leverage must be a whole number from 1 to ${max}.`);
  }
  const current = await accountLeverage(input.coin);
  if (current.type !== "cross") throw new Error("This market is on isolated margin.");
  if (rt.halted) throw new Error("Trading is halted by the kill switch.");
  await exchange().updateLeverage({ asset, isCross: true, leverage: input.leverage });
  return { coin: input.coin, leverage: input.leverage };
}

/** Everything resting, for the kill switch. The front-end list — the same
 *  one the account menu's Cancel list is drawn from — because it is the one
 *  known to carry untriggered Take Profit / Stop Loss orders; the halt must
 *  cancel exactly what that menu shows. */
async function openOrders() {
  const user = userAddress();
  if (!user) return [];
  return runtime().info.frontendOpenOrders({ user });
}

export async function cancelOrder(coin: string, oid: number) {
  const asset = (await universe()).findIndex((u) => u.name === coin);
  if (asset < 0) throw new Error("Unknown market.");
  await exchange().cancel({ cancels: [{ a: asset, o: oid }] });
}

/** Kill switch, venue side: halt the app, cancel everything resting, and ask
 *  Hyperliquid to cancel anything that slips through a few seconds later.
 *  Revoking the agent needs the test wallet's signature, so that step is the
 *  setup script's `revoke-agent` — the main key never comes into the app. */
export async function killAll() {
  setHalted(true);
  const uni = await universe();
  const orders = await openOrders();
  let cancelled = 0;
  let cancelError: string | null = null;
  if (orders.length) {
    try {
      await exchange().cancel({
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
    await exchange().scheduleCancel({ time: Date.now() + 10_000 });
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

export async function accountState() {
  const user = userAddress();
  if (!user) return null;
  const rt = runtime();
  const [state, orders, fills, agents, maxFee] = await Promise.all([
    rt.info.clearinghouseState({ user }),
    // The front-end list, not the plain one: it says which orders are
    // triggers (a Take Profit or Stop Loss), at what price, and which
    // children a resting parent carries. The venue removes a trigger when
    // its position closes only for position-level TP/SL, and these are
    // fixed-size ones tied to an order. Close All removes them itself
    // (cancelLeftoverTriggers); after a close by an opposite ORDER the
    // account menu's Cancel list is the way. One left behind is reduce-only,
    // so it cannot open a position — but it can close the NEXT one.
    rt.info.frontendOpenOrders({ user }),
    rt.info.userFills({ user }).catch(() => []),
    rt.info.extraAgents({ user }).catch(() => []),
    BUILDER_ADDRESS
      ? rt.info.maxBuilderFee({ user, builder: BUILDER_ADDRESS as `0x${string}` }).catch(() => 0)
      : Promise.resolve(0),
  ]);
  return {
    user,
    accountValue: Number(state.marginSummary.accountValue),
    withdrawable: Number(state.withdrawable),
    positions: state.assetPositions
      .map((p) => p.position)
      .filter((p) => Number(p.szi) !== 0)
      .map((p) => ({
        coin: p.coin,
        size: Number(p.szi),
        entryPx: Number(p.entryPx),
        unrealizedPnl: Number(p.unrealizedPnl),
        // The rest of the venue's position row, for the position strip.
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
      // A resting parent's Take Profit / Stop Loss, not yet orders of their
      // own: they go when the parent is cancelled.
      // The venue does not always send `children`, and the SDK passes the
      // reply through unchecked.
      attached: (Array.isArray(o.children) ? o.children : []).map(triggerOf).filter((t) => t != null),
    })),
    fills: fills.slice(0, 8).map((f) => ({
      coin: f.coin,
      side: f.side === "B" ? ("buy" as const) : ("sell" as const),
      price: Number(f.px),
      size: Number(f.sz),
      at: f.time,
      builderFee: "builderFee" in f && f.builderFee != null ? Number(f.builderFee) : null,
    })),
    agentApproved: agents.length > 0,
    builderFeeApproved: Number(maxFee),
  };
}
