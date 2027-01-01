// Spot orders: the browser's side of the orders routes. Client-safe: no React,
// nothing kept, nothing decided. One fetcher per route, and ONE error for every
// way a request can end badly, so a hook or a screen never has to catch
// anything else.
//
// ── WHAT A CALLER MAY TAKE FROM AN ANSWER ──
// A fetcher resolves ONLY with what the server sent after it answered ok. Every
// other ending (signed out, refused, rate limited, offline, an answer that
// could not be read, a request the page stopped) is an `OrdersError`:
//
//   code         the server's own code where it gave one; otherwise what
//                happened here ("NETWORK", "BAD_ANSWER", "ABORTED")
//   status       the HTTP answer, or 0 when there was none
//   message      the server's sentence when it sent one; otherwise the same
//                table's sentence for that code (copy.ts), or a plain one for
//                the situation. Always fit to show a trader
//   priceUsd     the price a level was judged against, where the refusal is
//                about which side of the price it stands on
//   swap, open   where the coin that pays for the order is not there: what the page is
//                to swap for it, or to find out first (dollars.ts)
//   unavailable  orders are not on offer to this viewer right now (signed out,
//                not switched on, or paused as a READ sees it): the screen
//                hides its order controls
//   unanswered   the browser never got an answer it could read, so the request
//                MAY OR MAY NOT have been carried out. Never read as "it did
//                not happen": a placement is retried with the SAME key, and a
//                fill's report is sent again
//
// EVERY REQUEST HAS A TIME LIMIT (REQUEST_LIMIT_MS). A phone that changes
// networks can leave one hanging for as long as the browser puts up with it,
// and whatever waits behind it hangs too. Past its limit a request is stopped
// and is "no answer", like one whose answer was lost. So is an answer that is
// only READ past the limit (a phone that slept with it in hand): what it says
// was true minutes ago, and nothing may be traded or drawn on it.
//
// The routes, one to one with the service's entry points (service.ts):
//   GET    /api/orders?chain=&address=&live=1   listOrders
//   POST   /api/orders                          placeOrder
//   GET    /api/orders/[id]                     getOrder
//   DELETE /api/orders/[id]                     cancelOrder
//   DELETE /api/orders/[id]?held=1              putAwayOrder
//   POST   /api/orders/[id]/fill                beginFill
//   POST   /api/orders/[id]/fill/report         reportFill
//   POST   /api/orders/check                    checkOrders
//   POST   /api/orders/permission               askPermission, givePermission
//   POST   /api/orders/back                     askBack, coinInOrders

import { PLACE_ANSWER_WITHIN_MS, REQUEST_RUNS_MS } from "./constants";
import { REFUSAL_CODES, refusal } from "./copy";
import type { PermitAnswer, PermitGiven, PermitRequest } from "./permit/types";
import type { BegunFill, CoinsBack, PlacedOrder } from "./service";
import {
  ORDER_KINDS,
  ORDER_STATUSES,
  type FillPlan,
  type OrderAsset,
  type OrderKind,
  type OrderRefusalCode,
  type OrderSystemView,
  type PlaceOrderInput,
  type SpotOrderView,
  type SwapAsked,
  type SwapEnd,
  type SwapOpen,
} from "./types";

// ─────────────────────────── the one error ───────────────────────────

export type OrdersErrorCode =
  | OrderRefusalCode
  | "UNAUTHORIZED"
  | "RATE_LIMITED"
  | "INTERNAL"
  /** No answer at all: offline, or the request or its answer was lost. */
  | "NETWORK"
  /** An answer came and could not be read. */
  | "BAD_ANSWER"
  /** The caller stopped the request (the page moved on). */
  | "ABORTED";

export class OrdersError extends Error {
  readonly code: OrdersErrorCode;
  /** The HTTP answer. 0 when there was none. */
  readonly status: number;
  /** The price the server judged a level against, where the refusal says
   *  which side of it the level stands on. */
  readonly priceUsd?: number;
  /** What the page is to swap for it, and what it is to find out first. */
  readonly swap?: SwapAsked;
  readonly open?: readonly SwapOpen[];
  /** How long the server asked the caller to wait, when it said. */
  readonly retryAfterMs: number | null;
  /** Orders are not on offer to this viewer right now. */
  readonly unavailable: boolean;
  /** No answer the browser could read: the request may or may not have been
   *  carried out. */
  readonly unanswered: boolean;

  constructor(init: {
    code: OrdersErrorCode;
    status: number;
    message: string;
    priceUsd?: number;
    swap?: SwapAsked;
    open?: readonly SwapOpen[];
    retryAfterMs?: number | null;
    unavailable?: boolean;
    unanswered?: boolean;
  }) {
    super(init.message);
    this.name = "OrdersError";
    this.code = init.code;
    this.status = init.status;
    if (init.priceUsd !== undefined) this.priceUsd = init.priceUsd;
    if (init.swap !== undefined) this.swap = init.swap;
    if (init.open !== undefined) this.open = init.open;
    this.retryAfterMs = init.retryAfterMs ?? null;
    this.unavailable = init.unavailable ?? false;
    this.unanswered = init.unanswered ?? false;
  }
}

// ── The sentences said when the server sent none ──

const SIGNED_OUT = "Sign in to use orders.";
const NO_ANSWER = "Couldn't reach Sigma. Check your connection and try again.";
const TOO_SLOW = "Sigma took too long to answer. Try again in a moment.";
const UNREADABLE = "Sigma's answer couldn't be read. Try again in a moment.";
const SOMETHING_ELSE = "Something went wrong. Try again in a moment.";
const STOPPED = "That request was stopped.";

/** "Too many tries. Try again in 12 seconds." */
function waitSentence(retryAfterMs: number | null): string {
  if (retryAfterMs === null) return "Too many tries. Try again in a moment.";
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  if (seconds < 60) return `Too many tries. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
  const minutes = Math.ceil(seconds / 60);
  return `Too many tries. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

/** Anything thrown, as the one error. A fetcher here only ever throws an
 *  `OrdersError`; this is for a caller that also catches its own code. */
export function asOrdersError(e: unknown): OrdersError {
  if (e instanceof OrdersError) return e;
  return new OrdersError({ code: "INTERNAL", status: 0, message: SOMETHING_ELSE });
}

// ─────────────────────────── one request ───────────────────────────

/** How long each kind of request may take. All but a read: before it answers
 *  one of those the server may read a price and look for a trade. */
export const REQUEST_LIMIT_MS = { read: 15_000, place: PLACE_ANSWER_WITHIN_MS, begin: 35_000, report: 35_000, cancel: 30_000, permission: 45_000, back: 45_000 } as const;

export interface CallOptions {
  /** Stops the request. The fetcher then throws an `OrdersError` "ABORTED". */
  signal?: AbortSignal;
}

interface Call {
  method: "GET" | "POST" | "DELETE";
  path: string;
  body?: unknown;
  signal?: AbortSignal;
  /** Past this it is stopped, and counts as no answer. */
  limitMs: number;
  /** A read. "Orders are paused" as a read hears it means there is nothing to
   *  offer; as a write hears it, only that this one thing was not done. */
  reads: boolean;
  /** Let it finish even if the page is closed meanwhile. */
  outlivesPage?: boolean;
}

type Json = Record<string, unknown>;

const SERVER_CODES: ReadonlySet<string> = new Set<string>([...REFUSAL_CODES, "UNAUTHORIZED", "RATE_LIMITED", "INTERNAL"]);
const TABLE_CODES: ReadonlySet<string> = new Set<string>(REFUSAL_CODES);

function wasStopped(e: unknown, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted) return true;
  return !!e && typeof e === "object" && (e as { name?: unknown }).name === "AbortError";
}

function noAnswer(e: unknown, signal: AbortSignal | undefined, status = 0): OrdersError {
  if (wasStopped(e, signal)) return new OrdersError({ code: "ABORTED", status, message: STOPPED, unanswered: true });
  return new OrdersError({ code: "NETWORK", status, message: NO_ANSWER, unanswered: true });
}

const tooSlow = () => new OrdersError({ code: "NETWORK", status: 0, message: TOO_SLOW, unanswered: true });

/** The longest pause the server is given, whatever it asks for: a figure too
 *  large for a timer would be no pause at all, and one of a day would leave a
 *  page that reads nothing for a day. */
export const LONGEST_PAUSE_MS = 10 * 60_000;

/** How long the server asked for, no longer than LONGEST_PAUSE_MS. */
function retryAfter(res: Response, body: Json | null): number | null {
  const ms = askedFor(res, body);
  return ms === null ? null : Math.min(ms, LONGEST_PAUSE_MS);
}

/** From its `retry-after` (seconds, or a date) and, failing that, from the
 *  figure the house's own 429 carries. */
function askedFor(res: Response, body: Json | null): number | null {
  const header = res.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
    const at = Date.parse(header);
    if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  }
  const ms = body?.retryAfterMs;
  if (typeof ms === "number" && Number.isFinite(ms) && ms >= 0) return Math.ceil(ms);
  const s = body?.retryAfterSeconds;
  if (typeof s === "number" && Number.isFinite(s) && s >= 0) return Math.ceil(s * 1000);
  return null;
}

function refused(res: Response, body: Json | null, reads: boolean): OrdersError {
  const named = body && typeof body.error === "string" && SERVER_CODES.has(body.error) ? body.error : null;
  const code = (named ??
    (res.status === 401
      ? "UNAUTHORIZED"
      : res.status === 429
        ? "RATE_LIMITED"
        : // Not found, and not in the orders routes' own words: this build has
          // no such route. Orders are not there to offer.
          res.status === 404 && !body
          ? "ORDERS_NOT_READY"
          : "INTERNAL")) as OrdersErrorCode;
  const wait = code === "RATE_LIMITED" ? retryAfter(res, body) : null;
  const said = body && typeof body.message === "string" && body.message.trim() ? body.message.trim() : null;
  const message =
    said ??
    (TABLE_CODES.has(code)
      ? refusal(code as OrderRefusalCode).message
      : code === "UNAUTHORIZED"
        ? SIGNED_OUT
        : code === "RATE_LIMITED"
          ? waitSentence(wait)
          : SOMETHING_ELSE);
  const priceUsd = body && typeof body.priceUsd === "number" && Number.isFinite(body.priceUsd) ? body.priceUsd : undefined;
  return new OrdersError({
    code,
    status: res.status,
    message,
    priceUsd,
    swap: isSwap(body?.swap) ? body.swap : undefined,
    open: areOpen(body?.open) ? body.open : undefined,
    retryAfterMs: wait,
    unavailable: code === "UNAUTHORIZED" || code === "ORDERS_NOT_READY" || (reads && code === "ORDERS_DISABLED"),
    // A fault with no decision in it: whether the request was carried out is
    // not known.
    unanswered: code === "INTERNAL" && res.status >= 500,
  });
}

// ── The server's clock ──
// "Is this order being watched?" compares a time the SERVER stamped with now.
// A phone whose clock is minutes slow would make an order that nothing has
// priced lately look freshly priced. So every answer's own date is kept as an
// offset, and the hooks ask for the time as the server has it. (Null: there has
// been no answer yet.)
let clockOffsetMs: number | null = null;
/** The time of the last tap, as `tapTime` gave it. */
let lastTap = 0;
/** The orders that this page was asked for, each with its asset and place, until
 *  it is asked for something by which that one may end. */
const wanted = new Map<string, string>();

/** An answer was made after its request was sent and before it came in. So how
 *  far the server's clock is ahead of this one lies between two figures, and
 *  what is known of it already is kept for as long as it does: one that was long
 *  on its way back says next to nothing. Where it does not, it was not known so
 *  well before, or the browser's own clock has been set since; then it is the
 *  lower of the two, by which the server's time is never put ahead of what it
 *  is. */
function noteServerTime(res: Response, sentAt: number): void {
  // An answer that sat in a cache carries the date it was made, not now.
  const age = Number(res.headers.get("age") ?? "0");
  if (Number.isFinite(age) && age > 0) return;
  const at = Date.parse(res.headers.get("date") ?? "");
  if (!Number.isFinite(at)) return;
  const least = at - Date.now();
  // (An answer gives its time in whole seconds.)
  const most = at + 1_000 - sentAt;
  if (clockOffsetMs === null || clockOffsetMs < least || clockOffsetMs > most) clockOffsetMs = least;
  // No tap was made later than now. An answer tells the time to a second either
  // way: one that is further ahead than that was made on a clock that was wrong
  // just then, and the taps after it are not to go by it.
  if (lastTap > serverNow() + 2_000) lastTap = serverNow();
}

/** Now, by the server's clock as its answers showed it (to the second). The
 *  browser's own clock until there has been an answer. */
export function serverNow(): number {
  return Date.now() + (clockOffsetMs ?? 0);
}

/** When a tap was made, for the server to hold against whatever else its owner
 *  has asked for (rules.ts `askedAgain`): by its own clock, and later than the
 *  tap before it on this page, however close the two have come. Null until there
 *  has been an answer. (`sort`: the asset and the place of what was tapped, or
 *  null where the page does not know. `draft`: the order that is asked for, if
 *  it is one. `ends`: another of that sort may end by it, as one that is taken
 *  down does, and one whose place is taken. Never one of another sort: a slide
 *  that sets a take profit and a stop is two taps, and both stand.) */
export function tapTime(sort: string | null, draft: string | null = null, ends = true): number | null {
  if (ends) for (const [other, its] of wanted) if (sort === null || its === sort) wanted.delete(other);
  if (draft !== null && sort !== null) wanted.set(draft, sort);
  if (clockOffsetMs === null) return null;
  lastTap = Math.max(lastTap + 1, serverNow());
  return lastTap;
}

/** Has this page been asked for that order, and for nothing since by which it
 *  may have ended? */
export const stillWanted = (draft: string): boolean => wanted.has(draft);

/** An ok answer: its body, and the status it came with. */
interface Answer {
  body: Json;
  status: number;
}

/** One request, inside its time limit. Resolves with the answer's body when
 *  the server answered ok with an object; throws an `OrdersError` for every
 *  other ending, that one included. */
async function call(c: Call): Promise<Answer> {
  // One stop for the two reasons to stop: the caller's, and the limit.
  const stop = new AbortController();
  const askedAt = Date.now();
  let release = () => {};
  const ended = new Promise<never>((_resolve, reject) => {
    const end = (error: OrdersError) => {
      stop.abort();
      reject(error);
    };
    const timer = setTimeout(() => end(tooSlow()), c.limitMs);
    const stopped = () => end(noAnswer(null, c.signal));
    if (c.signal?.aborted) stopped();
    else c.signal?.addEventListener("abort", stopped, { once: true });
    release = () => {
      clearTimeout(timer);
      c.signal?.removeEventListener("abort", stopped);
    };
  });
  try {
    // Raced, not only stopped: the limit holds whatever becomes of the fetch.
    return await Promise.race([ask(c, stop.signal, askedAt), ended]);
  } finally {
    release();
  }
}

async function ask(c: Call, signal: AbortSignal, askedAt: number): Promise<Answer> {
  // By the clock as well as by the timer: a page that slept has neither run
  // its timers nor noticed the time.
  const inTime = () => !signal.aborted && Date.now() - askedAt <= c.limitMs;
  let res: Response;
  try {
    res = await fetch(c.path, {
      method: c.method,
      credentials: "same-origin",
      cache: "no-store",
      headers:
        c.body === undefined
          ? { accept: "application/json" }
          : { accept: "application/json", "content-type": "application/json" },
      body: c.body === undefined ? undefined : JSON.stringify(c.body),
      signal,
      ...(c.outlivesPage ? { keepalive: true } : {}),
    });
  } catch (e) {
    throw noAnswer(e, signal);
  }
  if (!inTime()) throw tooSlow();
  noteServerTime(res, askedAt);
  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    // The answer began and was cut off.
    throw noAnswer(e, signal, res.status);
  }
  if (!inTime()) throw tooSlow();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Json) : null;
  if (!res.ok) throw refused(res, body, c.reads);
  if (!body) throw unreadable(res.status);
  return { body, status: res.status };
}

/** An ok answer that is not the shape its route sends. The server did what it
 *  did; the browser cannot say what. */
function unreadable(status: number): OrdersError {
  return new OrdersError({ code: "BAD_ANSWER", status, message: UNREADABLE, unanswered: true });
}

// ─────────────────────────── reading an answer ───────────────────────────
//
// Light checks, so that a screen never draws from a body that is not an order:
// enough that `toChartOrder`, `isWatched` and a status switch cannot be handed
// something else. The figures themselves are the server's.

const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** So much of a coin, in base units. */
const isUnits = (v: unknown): v is string => typeof v === "string" && /^\d{1,30}$/.test(v);
const isSwap = (v: unknown): v is SwapAsked => isObject(v) && [v.key, v.chain, v.wallet].every((s) => typeof s === "string" && s) && isUnits(v.units);
const areOpen = (v: unknown): v is SwapOpen[] => Array.isArray(v) && v.every((it) => isObject(it) && typeof it.key === "string" && it.key && finite(it.ago));
/** A gain in percent, or none. */
const isGain = (v: unknown) => v === null || v === undefined || finite(v);

function isOrderView(v: unknown): v is SpotOrderView {
  if (!isObject(v)) return false;
  if (typeof v.id !== "string" || !v.id) return false;
  if (typeof v.kind !== "string" || !(ORDER_KINDS as readonly string[]).includes(v.kind)) return false;
  if (typeof v.status !== "string" || !(ORDER_STATUSES as readonly string[]).includes(v.status)) return false;
  if (v.side !== "buy" && v.side !== "sell") return false;
  if (typeof v.levelUsd !== "string" || typeof v.createdAt !== "string") return false;
  if (!isGain(v.tpPct) || !isGain(v.slPct)) return false;
  const asset = v.asset;
  if (!isObject(asset) || typeof asset.chain !== "string" || typeof asset.address !== "string" || typeof asset.label !== "string") {
    return false;
  }
  return isObject(v.watch) && isObject(v.trigger) && isObject(v.fill) && isObject(v.closed);
}

function isSystemView(v: unknown): v is OrderSystemView {
  return (
    isObject(v) &&
    typeof v.placing === "boolean" &&
    typeof v.watching === "boolean" &&
    typeof v.fillsWhileAway === "boolean" &&
    typeof v.executor === "string" &&
    typeof v.checkEverySeconds === "number"
  );
}

/** The trade a fill hands the engine, rebuilt from the answer so that it
 *  carries exactly one sizing (dollars, a share, or so many tokens) and nothing
 *  else: the engines tell them apart by which one is there. Null when the
 *  answer is not a plan. */
function readPlan(v: unknown): FillPlan | null {
  if (!isObject(v)) return null;
  if (v.side !== "buy" && v.side !== "sell") return null;
  if (!finite(v.slippagePct) || v.slippagePct < 0) return null;
  if (!finite(v.levelUsd) || !finite(v.priceUsd)) return null;
  const sizing = v.sizing;
  if (!isObject(sizing)) return null;
  const named = (["usd", "pct", "tokens"] as const).filter((k) => sizing[k] !== undefined && sizing[k] !== null);
  const by = named.length === 1 ? named[0] : null;
  const size = by === null ? null : sizing[by];
  if (by === null || !finite(size) || size <= 0 || (by === "pct" && size > 100)) return null;
  // A buy spends dollars: there is no position to take a share of.
  if (v.side === "buy" && by !== "usd") return null;
  return {
    side: v.side,
    sizing: by === "usd" ? { usd: size } : by === "pct" ? { pct: size } : { tokens: size },
    slippagePct: v.slippagePct,
    levelUsd: v.levelUsd,
    priceUsd: v.priceUsd,
  };
}

export interface OrdersList {
  orders: SpotOrderView[];
  system: OrderSystemView;
  /** For a list of ONE asset: the kinds of order that can be placed on it
   *  right now. Absent for the account's whole list and for a look. */
  placeable?: OrderKind[];
}

/** What a placement answers: the order as kept, whether this key had already
 *  placed it, the take profit or stop loss it took the place of, and what the
 *  system will and will not do right now. */
export interface PlacedOrderAnswer extends PlacedOrder {
  system: OrderSystemView;
}

/** What the browser tells the server after a slide. A CLAIM, kept so the
 *  proof can be looked for; never itself the proof. */
export interface FillReport {
  claimId: string;
  /** "sent": a trade went out, or may have. "nothing-sent": nothing left the
   *  wallet. */
  outcome: "sent" | "nothing-sent";
  /** The trade's signature or hash, when the engine gave one. */
  txId?: string;
  /** A few words for the order's history. */
  detail?: string;
}

/** What a list said last of what the system does right now: the answers about one
 *  order do not say. */
let lately: OrderSystemView | null = null;

/** Nothing fills by itself where nothing does right now, whatever an order says of
 *  who fills it: a screen that has no slide for one that waits for nobody would
 *  leave its owner with neither. */
const asItIs = (order: SpotOrderView, system = lately): SpotOrderView => ({ ...order, fillsItself: order.fillsItself === true && system?.fillsWhileAway !== false });

function readList({ body, status }: Answer): OrdersList {
  if (!Array.isArray(body.orders) || !body.orders.every(isOrderView) || !isSystemView(body.system)) throw unreadable(status);
  const { system } = body;
  lately = system;
  const kinds = Array.isArray(body.placeable)
    ? body.placeable.filter((k): k is OrderKind => typeof k === "string" && (ORDER_KINDS as readonly string[]).includes(k))
    : undefined;
  return { orders: body.orders.map((o) => asItIs(o, system)), system, ...(kinds ? { placeable: kinds } : {}) };
}

function readOrder({ body, status }: Answer): SpotOrderView {
  if (!isOrderView(body.order)) throw unreadable(status);
  return asItIs(body.order);
}

const orderPath = (id: string) => `/api/orders/${encodeURIComponent(id)}`;

// ─────────────────────────── the fetchers ───────────────────────────

/** The account's orders, newest first. With an asset: that asset's only.
 *  `liveOnly`: only those that can still act. */
export async function listOrders(
  filter: { asset?: OrderAsset | null; liveOnly?: boolean } = {},
  opts: CallOptions = {}
): Promise<OrdersList> {
  const query = new URLSearchParams();
  if (filter.asset) {
    query.set("chain", filter.asset.chain);
    query.set("address", filter.asset.address);
  }
  if (filter.liveOnly) query.set("live", "1");
  const qs = query.toString();
  return readList(await call({ method: "GET", path: qs ? `/api/orders?${qs}` : "/api/orders", signal: opts.signal, limitMs: REQUEST_LIMIT_MS.read, reads: true }));
}

/**
 * Place an order. `input.idempotencyKey` is the CALLER'S, made once for this
 * order (`newOrderKey`): a request that is sent again after no answer carries
 * the same key and is the same order, never a second one. Nothing here makes a
 * key, so nothing here can turn a retry into a new order. Every try says when it
 * was sent, once there is a clock to say it by: one that is held up on its way
 * for longer than its answer is waited for is not carried out.
 */
export async function placeOrder(input: PlaceOrderInput, opts: CallOptions = {}): Promise<PlacedOrderAnswer> {
  if (typeof input.idempotencyKey !== "string" || !input.idempotencyKey) {
    throw new OrdersError({ code: "INVALID_KEY", status: 0, message: refusal("INVALID_KEY").message });
  }
  const { body, status } = await call({
    method: "POST",
    path: "/api/orders",
    body: clockOffsetMs === null ? input : { ...input, sentAt: serverNow() },
    signal: opts.signal,
    limitMs: REQUEST_LIMIT_MS.place,
    reads: false,
  });
  if (!isOrderView(body.order) || !isSystemView(body.system)) throw unreadable(status);
  lately = body.system;
  return {
    order: asItIs(body.order),
    replayed: body.replayed === true,
    replacedId: typeof body.replacedId === "string" && body.replacedId ? body.replacedId : null,
    system: body.system,
  };
}

export async function getOrder(id: string, opts: CallOptions = {}): Promise<SpotOrderView> {
  return readOrder(await call({ method: "GET", path: orderPath(id), signal: opts.signal, limitMs: REQUEST_LIMIT_MS.read, reads: true }));
}

/** Cancel an order. Resolves with the order as the server left it; cancelling
 *  one that is already cancelled is that same answer. `askedAt`: when its owner
 *  asked for that (`tapTime`), the same with every try. */
export async function cancelOrder(id: string, opts: CallOptions & { askedAt?: number | null } = {}): Promise<SpotOrderView> {
  const said = opts.askedAt == null ? "" : `?askedAt=${Math.round(opts.askedAt)}`;
  return readOrder(await call({ method: "DELETE", path: `${orderPath(id)}${said}`, signal: opts.signal, limitMs: REQUEST_LIMIT_MS.cancel, reads: false }));
}

/** Put a limit buy that has filled away: it is no longer shown as a trade that
 *  is held, and its own take profit and stop end with it. Resolves with the buy
 *  as the server left it; one that is put away already is that same answer. */
export async function putAwayOrder(id: string, opts: CallOptions = {}): Promise<SpotOrderView> {
  return readOrder(
    await call({ method: "DELETE", path: `${orderPath(id)}?held=1`, signal: opts.signal, limitMs: REQUEST_LIMIT_MS.cancel, reads: false })
  );
}

/** The owner slid on a ready order. Resolves with the one claim in flight and
 *  the trade to hand the engine; a refusal means nothing may be traded. */
export async function beginFill(id: string, claimId: string, wallet: string | null, opts: CallOptions = {}): Promise<BegunFill> {
  // `claimId` is the CALLER'S token for this slide (`newOrderKey`), made once
  // and sent again with every retry: the same token is the same slide, so a
  // slide whose answer was lost can be asked for again and is never a second.
  // `wallet`: the address that will sign, where there is one.
  const { body, status } = await call({
    method: "POST",
    path: `${orderPath(id)}/fill`,
    body: { claimId, ...(wallet ? { wallet } : {}) },
    signal: opts.signal,
    limitMs: REQUEST_LIMIT_MS.begin,
    reads: false,
  });
  const plan = readPlan(body.plan);
  if (typeof body.claimId !== "string" || !body.claimId || typeof body.claimExpiresAt !== "string" || !plan || !isOrderView(body.order)) {
    throw unreadable(status);
  }
  return { claimId: body.claimId, plan, claimExpiresAt: body.claimExpiresAt, order: asItIs(body.order) };
}

/** Tell the server how the slide ended. Resolves with the order as the server
 *  has it after looking: only its `status` says whether it filled. */
export async function reportFill(id: string, report: FillReport, opts: CallOptions = {}): Promise<SpotOrderView> {
  return readOrder(
    await call({
      method: "POST",
      path: `${orderPath(id)}/fill/report`,
      body: report,
      signal: opts.signal,
      limitMs: REQUEST_LIMIT_MS.report,
      reads: false,
      // What became of a trade is the one thing worth telling the server
      // after its owner has closed the page.
      outlivesPage: true,
    })
  );
}

/** Ask the server to look at this account's orders on one asset now, so an
 *  open page need not wait for the watcher's next look. Resolves with what
 *  stands on the asset after that look: its live orders, and the buys that have
 *  filled and are still held. */
export async function checkOrders(asset: OrderAsset, opts: CallOptions = {}): Promise<OrdersList> {
  return readList(
    await call({
      method: "POST",
      path: "/api/orders/check",
      body: { chain: asset.chain, address: asset.address },
      signal: opts.signal,
      limitMs: REQUEST_LIMIT_MS.read,
      // It writes nothing of the caller's: what it hears about the system is
      // what a list hears.
      reads: true,
    })
  );
}

const PERMIT_STATES: readonly unknown[] = ["none", "new", "on", "off"] satisfies PermitAnswer["state"][];
const PERMIT_GIVEN: readonly unknown[] = ["done", "ask-again", "later", "refused"] satisfies PermitGiven[];

const isPermitWallet = (v: unknown): boolean =>
  isObject(v) && (v.chain === "solana" || v.chain === "robinhood") && typeof v.network === "string" && typeof v.address === "string";

function isPermitAnswer(v: unknown): v is PermitAnswer {
  if (!isObject(v) || !PERMIT_STATES.includes(v.state) || typeof v.later !== "boolean") return false;
  const { wallets, sign, remove } = v;
  return (
    Array.isArray(wallets) &&
    wallets.every(isPermitWallet) &&
    Array.isArray(remove) &&
    remove.every(isPermitWallet) &&
    Array.isArray(sign) &&
    sign.every(
      (s) =>
        isObject(s) &&
        isPermitWallet(s.wallet) &&
        [s.askId, s.listId, s.signerId].every((name) => typeof name === "string" && name) &&
        finite(s.expiresAt) &&
        (s.key === "there" || s.key === "add" || s.key === "replace") &&
        // (What each of them says is read where the rules are made of it.)
        Array.isArray(s.grants) &&
        s.grants.every(isObject)
    )
  );
}

const permission = (body: PermitRequest, opts: CallOptions) =>
  call({ method: "POST", path: "/api/orders/permission", body, signal: opts.signal, limitMs: REQUEST_LIMIT_MS.permission, reads: false });

/** What there is for this browser to sign so that its owner's orders fill by
 *  themselves, or what they say of it: "on", "off". */
export async function askPermission(body: Exclude<PermitRequest, { do: "give" }>, opts: CallOptions = {}): Promise<PermitAnswer> {
  const { body: said, status } = await permission(body, opts);
  if (!isPermitAnswer(said.permission)) throw unreadable(status);
  return said.permission;
}

/** Hand in a list that its owner's browser has signed. */
export async function givePermission(askId: string, signature: string, opts: CallOptions = {}): Promise<PermitGiven> {
  const { body: said, status } = await permission({ do: "give", askId, signature }, opts);
  if (!PERMIT_GIVEN.includes(said.given)) throw unreadable(status);
  return said.given as PermitGiven;
}

const back = (body: unknown, opts: CallOptions) => call({ method: "POST", path: "/api/orders/back", body, signal: opts.signal, limitMs: REQUEST_LIMIT_MS.back, reads: false });

/** Say what has come of these swaps, and hear what of the coin in this account's wallets
 *  is to be made dollars again; or have what is gone of it written down, and nothing more. */
export async function askBack(came: readonly SwapEnd[], { onlyLooks = false, ...opts }: CallOptions & { onlyLooks?: boolean } = {}): Promise<CoinsBack> {
  const { body, status } = await back({ do: onlyLooks ? "look" : "back", came }, opts);
  const { swap, open, later } = body;
  if ((swap !== null && !isSwap(swap)) || !areOpen(open) || typeof later !== "boolean") throw unreadable(status);
  return { swap, open, later };
}

/**
 * How much of its chain's own coin in this wallet is for its owner's limit buys, or on its
 * way in or out for one, in base units. That is not there for anything else: what swaps
 * coin back into dollars, what tops a wallet up, and what a screen calls MAX leave so much
 * alone. `but`: the order that is being paid for right now, which is not counted.
 */
export async function coinInOrders(chain: string, wallet: string, { but, ...opts }: CallOptions & { but?: string } = {}): Promise<bigint> {
  const { body, status } = await back({ do: "aside", chain, wallet, but }, opts);
  if (!isUnits(body.units)) throw unreadable(status);
  return BigInt(body.units);
}

// ─────────────────────────── sending again ───────────────────────────

/** The pauses before a request that got no answer is sent again. Two minutes of
 *  them: an order placed, taken down or put away IS or IS NOT, and its owner is
 *  told which. Until then the control goes on saying what it is doing. */
export const RESEND_WAITS_MS: readonly number[] = [600, 1_800, 4_000, 8_000, 15_000, 30_000, 30_000, 30_000];
/** And no try is BEGUN later than this after the first, however long the pause
 *  before it really took: a page stands still while its phone is locked. */
export const RESEND_FOR_MS = 120_000;
/** For how long after a try went unanswered that same request may still be on
 *  its way to the server, or at work there: as long as the server lets any
 *  request run. */
export const LATE_ASK_MS = REQUEST_RUNS_MS;

export type Sent<T> =
  | { ok: true; value: T }
  /** `unsure`: whether it was carried out is NOT KNOWN. Some try of it went
   *  unanswered (it may have been carried out then), and nothing heard since
   *  settles it. `lostAt`: when the last such try was given up on. */
  | { ok: false; error: OrdersError; unsure: boolean; lostAt: number | null };

export interface SendOptions {
  /** When it was asked for, for one that is a step of something longer: a step
   *  whose turn comes too late is not taken at all. */
  from?: number;
  /** For a request that may still be carried out after a later try of it was
   *  refused: a placement, whose price can be read a moment later, or is back
   *  on the other side of its level. A refusal is then the last word only once
   *  no earlier try can be at work any more (LATE_ASK_MS), and until then it is
   *  asked for again. `lostAt`: when a try that an earlier call made of this
   *  same request was given up on. */
  late?: { lostAt: number | null };
  /** How a pause is taken, for a caller that may have to end one. */
  pause?: (ms: number) => Promise<void>;
}

/**
 * Was this refusal given before the server had looked at whether it had
 * carried this very request out already? Who is asking, how often, whether
 * there is anything to ask and whether the request can be read at all are
 * decided first, and an answer about one of those says nothing about an
 * earlier try of the same request. Neither does a refusal in words that are
 * not the service's (a firewall's page). Every other refusal comes from the
 * service, which looks for what the earlier try did first. (Not for one that is
 * still at work: SendOptions `late`.)
 */
function refusedUnseen(error: OrdersError): boolean {
  return !TABLE_CODES.has(error.code) || error.code === "ORDERS_NOT_READY" || error.code === "INVALID_BODY";
}

/** Is this refusal the last word on EVERY try of the request, one that is
 *  still at work too? Where the order itself is wrong, it is wrong with all of
 *  them (its end date is not: that is each tap's own, and one that was far
 *  enough ahead a minute ago may not be now). And what it was
 *  to take the place of has traded for all of them, or its owner has asked for
 *  something else since: the server looks at both once more as it writes. */
const forEveryTry = ({ code }: OrdersError): boolean =>
  code === "ALREADY_FILLED" || code === "CHANGED_SINCE" || (code.startsWith("INVALID_") && code !== "INVALID_EXPIRY");

/**
 * Run one request, and run it again while it gets NO ANSWER (offline, a lost
 * answer, a fault with no decision in it), and once that has happened also
 * while what comes back settles nothing about the try that was lost
 * (`refusedUnseen`, and for a placement `late`). Any other refusal is an answer
 * and is returned at once. Never throws.
 *
 * WHAT WAS ASKED FOR IS ABOUT NOW, so the clock is read before every try. (Read
 * only before the pauses, a phone locked in one of them sent its write when it
 * woke, hours later: a stop its owner had set since was cancelled by a tap from
 * the morning.)
 *
 * Only for a request that is the same request when sent twice: a placement
 * with its one key, a cancel, a read. `run` must close over the SAME body
 * every time; this never builds one. (Signing out, or into another account,
 * loads a new page in the tab it is done in. Another tab goes on, for whoever is
 * signed in by then, as it does with every request in the app.)
 */
export async function sendUntilAnswered<T>(run: () => Promise<T>, { from = Date.now(), late, pause = rest }: SendOptions = {}): Promise<Sent<T>> {
  let lostAt = late?.lostAt ?? null;
  /** An earlier try that nobody answered may have been carried out: one of this
   *  call, or of the call before it. */
  let unheard = lostAt !== null;
  // (What is said where its turn came too late, and it was not sent at all.)
  let error = tooSlow();
  const inTime = (wait = 0) => {
    const gone = Date.now() - from;
    return gone >= 0 && gone + wait <= RESEND_FOR_MS;
  };
  for (let attempt = 0; inTime(); attempt += 1) {
    const askedAt = Date.now();
    // (On a clock that was set back, how much of that minute is over cannot be
    // said: none of it.)
    if (lostAt !== null && lostAt > askedAt) lostAt = askedAt;
    try {
      return { ok: true, value: await run() };
    } catch (e) {
      error = asOrdersError(e);
      if (error.unanswered) {
        unheard = true;
        lostAt = Date.now();
      }
      const unseen = error.unanswered || refusedUnseen(error);
      // Any other refusal than `forEveryTry` is the last word on the try that
      // was lost once that one cannot be at work any more. (One that names a swap is no
      // last word at all: the order is asked for again after it, dollars.ts.)
      const goesOn = error.swap !== undefined || error.open !== undefined;
      const early = !!late && !unseen && !goesOn && lostAt !== null && askedAt - lostAt < LATE_ASK_MS && !forEveryTry(error);
      if (!early && !(unheard && unseen)) return { ok: false, error, unsure: false, lostAt };
      let wait = attempt < RESEND_WAITS_MS.length ? Math.max(RESEND_WAITS_MS[attempt], error.retryAfterMs ?? 0) : Number.POSITIVE_INFINITY;
      // Asked for the last time as soon as that minute is over.
      if (early && lostAt !== null) wait = Math.min(wait, Math.max(lostAt + LATE_ASK_MS - Date.now(), RESEND_WAITS_MS[0]));
      if (error.code === "ABORTED" || !inTime(wait)) break;
      await pause(wait);
    }
  }
  return { ok: false, error, unsure: unheard, lostAt };
}

const rest = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a screen tells an owner whose request was not carried out, or of which
 *  nobody has said whether it was. */
export interface NotDone {
  ok: false;
  message: string;
  /** The server's own, or this file's ("NETWORK"). "UNANSWERED" with `unsure`,
   *  whatever its last try came to. */
  code: string;
  /** Two minutes went by and nobody answered: the server may have done it. The
   *  list shows it as soon as it can be read, and asking for the same again is
   *  the same request. For the code, not for the owner to read. */
  unsure?: true;
}

/** What is said of a write that got no answer. Trying it again is safe, and is
 *  all its owner has to do: a cancel sent twice is one cancel, and the same
 *  order placed again goes out as the SAME placement (useSpotOrders.ts `place`),
 *  so the server answers with the one it already made, if it did. */
export const NOT_ANSWERED = "Sigma didn't answer. Try again in a moment.";

export const notDone = ({ error, unsure }: { error: OrdersError; unsure: boolean }): NotDone => ({
  ok: false,
  // What the last try ran into says nothing of the one before it, which may
  // have been carried out: a code that means "refused" would say it was not.
  code: unsure ? "UNANSWERED" : error.code,
  message: unsure ? NOT_ANSWERED : error.message,
  ...(unsure ? { unsure: true as const } : {}),
});

// ─────────────────────────── the caller's key ───────────────────────────

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * A key for ONE order, made by the caller before its first request and sent
 * again with every retry of it. A random id where the browser has one; where
 * it does not (a page served without https has no `randomUUID`), sixteen
 * random bytes; and only where there is no source of randomness at all, the
 * clock and a counter, which is still unique to this page.
 */
export function newOrderKey(): string {
  const c: Crypto | undefined = typeof crypto === "undefined" ? undefined : crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  if (c && typeof c.getRandomValues === "function") return hex(c.getRandomValues(new Uint8Array(16)));
  fallbackCount += 1;
  return `k-${Date.now().toString(36)}-${fallbackCount.toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
let fallbackCount = 0;
