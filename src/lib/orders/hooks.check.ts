// Self-check for the two hooks a screen reads orders through (useSpotOrders.ts,
// useAccountOrders.ts), mounted with the real React and run for real.
// Run:
//   npx tsx src/lib/orders/hooks.check.ts
// Pure: no browser, no server, no network. The page is a stand-in just big
// enough for React to mount a component that draws nothing; the server is a
// small model of the routes, answered through a stand-in fetch; the clock is
// moved by hand, so two minutes of polling take no time at all.
//
// What it holds the hooks to: nothing is said to be placed, cancelled or
// filled before the server said so; one key per order, however often the
// request is sent again; one read at a time; nothing asked while the page is
// hidden, little where nothing is live, and ever less where the server has
// refused, but never nothing for good: a page comes right by itself; never an
// answer about one asset shown on another, nor a trade of one asset for
// another's order; a few refused reads never take a live order off its
// owner's screen; no request that hangs holds up anything else; a read never
// undoes what was written while it was on its way; and what a slide still
// owes the server outlives the page it was made on.
//
// And with them what they give on as `permission` (usePermission.ts), over the
// app's own bridge to its wallet kit (PrivySdkHost.tsx) as it is, with a stand-in
// for the kit alone.

// A module, not a script: nothing below may leak into the other files' names.
export {};

// ───────────── the page ─────────────
type Listener = (e: unknown) => void;
class Target {
  listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type });
  }
}
class FakeNode extends Target {
  nodeType = 1;
  nodeName = "DIV";
  tagName = "DIV";
  namespaceURI = "http://www.w3.org/1999/xhtml";
  textContent = "";
  style: Record<string, unknown> = {};
  firstChild = null;
  lastChild = null;
  childNodes: unknown[] = [];
  ownerDocument: FakeDocument;
  parentNode: unknown = null;
  constructor(doc: FakeDocument) {
    super();
    this.ownerDocument = doc;
  }
  appendChild(c: unknown) { this.childNodes.push(c); return c; }
  removeChild(c: unknown) { this.childNodes = this.childNodes.filter((x) => x !== c); return c; }
  insertBefore(c: unknown) { this.childNodes.push(c); return c; }
  setAttribute() {}
  removeAttribute() {}
  contains() { return false; }
}
class FakeDocument extends Target {
  nodeType = 9;
  nodeName = "#document";
  visibilityState: "visible" | "hidden" = "visible";
  documentElement: FakeNode;
  body: FakeNode;
  defaultView: unknown = globalThis;
  activeElement = null;
  constructor() {
    super();
    this.documentElement = new FakeNode(this);
    this.body = new FakeNode(this);
  }
  createElement() { return new FakeNode(this); }
  createElementNS() { return new FakeNode(this); }
  createTextNode(text: string) { return { nodeType: 3, nodeValue: text, ownerDocument: this }; }
  createComment(text: string) { return { nodeType: 8, nodeValue: text, ownerDocument: this }; }
}
const doc = new FakeDocument();
const g = globalThis as Record<string, unknown>;
g.document = doc;
g.window = globalThis;
g.self = globalThis;
if (!g.navigator) Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node" }, configurable: true });
// What the page's own window has: a store that outlives the page, and the word
// that another tab wrote to it.
const windowEvents = new Target();
g.addEventListener = windowEvents.addEventListener.bind(windowEvents);
g.removeEventListener = windowEvents.removeEventListener.bind(windowEvents);
const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
});
g.HTMLElement = FakeNode;
g.HTMLIFrameElement = class {};
g.IS_REACT_ACT_ENVIRONMENT = true;
function setVisible(v: boolean) {
  doc.visibilityState = v ? "visible" : "hidden";
  doc.dispatch("visibilitychange");
}
function container() { return new FakeNode(doc); }

// Which network this build is for, as `permit/places.ts` reads it.
process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID = "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma";
process.env.NEXT_PUBLIC_PLATFORM_TREASURY = "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma";
process.env.NEXT_PUBLIC_SOLANA_NETWORK = "devnet";
process.env.NEXT_PUBLIC_ROBINHOOD_NETWORK = "testnet";

// React is loaded AFTER the page above exists (react-dom looks for one as it
// loads), which an import statement could not promise: they all run first.
/* eslint-disable @typescript-eslint/no-require-imports */
const React = require("react") as typeof import("react");
const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
/** The app's wallet kit, as its provider hands it on (src/lib/privy). */
type Kit = import("./permit/browser").PermitHands;
const privy = {
  is: { ready: false, authenticated: false, orderPermission: null as unknown as Kit },
  tell: new Set<() => void>(),
  set(orderPermission: Kit | null, signedIn = orderPermission !== null) {
    privy.is = { ready: orderPermission !== null, authenticated: signedIn, orderPermission: orderPermission as Kit };
    for (const tell of [...privy.tell]) tell();
  },
};
const provider = require.resolve("@/lib/privy/PrivyAppProvider");
require.cache[provider] = {
  id: provider,
  filename: provider,
  loaded: true,
  exports: {
    usePrivySnapshot: () =>
      React.useSyncExternalStore(
        (tell) => {
          privy.tell.add(tell);
          return () => void privy.tell.delete(tell);
        },
        () => privy.is
      ),
  },
} as unknown as NodeJS.Module;
let spot = require("./useSpotOrders") as typeof import("./useSpotOrders");
let acct = require("./useAccountOrders") as typeof import("./useAccountOrders");
let money = require("./useDollars") as typeof import("./useDollars");
/** The hooks as a page has them that has just been loaded: of what they keep for as
 *  long as a page lives, there is nothing yet. */
function newPage() {
  for (const file of ["./errand", "./usePermission", "./useDollars", "./useSpotOrders", "./useAccountOrders"]) delete require.cache[require.resolve(file)];
  spot = require("./useSpotOrders") as typeof import("./useSpotOrders");
  acct = require("./useAccountOrders") as typeof import("./useAccountOrders");
  money = require("./useDollars") as typeof import("./useDollars");
}
const { owesReports } = require("./fillFlow") as typeof import("./fillFlow");
const { CHANGED_BEFORE, refusal, SLIDE_CHECKING } = require("./copy") as typeof import("./copy");
const { LIMIT_ORDER_LASTS_MS, ORDER_SLIPPAGE_BPS, SWAP_WAITED_FOR_MS } = require("./constants") as typeof import("./constants");
const { ONE_PER_ASSET } = require("./types") as typeof import("./types");
const { RULES_VERSION } = require("./permit/types") as typeof import("./permit/types");
const { KIT_LIMIT_MS, TURN_LIMIT_MS } = require("./usePermission") as typeof import("./usePermission");
const { VISIT_MS } = require("./errand") as typeof import("./errand");
const { SEE_TO_IT_EVERY_MS, dueNow, heardThat } = require("./permit/due") as typeof import("./permit/due");
const { listRequest } = require("./permit/request") as typeof import("./permit/request");
const { networkOf, placesOn } = require("./permit/places") as typeof import("./permit/places");
const { PERMIT_ASK_MS } = require("./constants") as typeof import("./constants");
const { LATE_ASK_MS, LONGEST_PAUSE_MS, OrdersError, REQUEST_LIMIT_MS, RESEND_FOR_MS, RESEND_WAITS_MS, askBack, coinInOrders, placeOrder, sendUntilAnswered, serverNow } = require("./client") as typeof import("./client");
/* eslint-enable @typescript-eslint/no-require-imports */
const { act } = React;
const { ACCOUNT_ORDERS_POLL_MS: ACCOUNT_POLL_MS } = acct;
const { QUIET_EVERY_MS: QUIET_MS } = spot;
type Root = import("react-dom/client").Root;
type SpotOrders = ReturnType<typeof spot.useSpotOrders>;
type AccountOrders = ReturnType<typeof acct.useAccountOrders>;
type View = SpotOrders["orders"][number];
/** The wallet that the drafts here are for. */
const W = "WaLLet1111111111111111111111111111111111111";
const HOOD = "0xabcdef0000000000000000000000000000000001";
type PermitAnswer = import("./permit/types").PermitAnswer;
type DollarSwaps = import("./dollars").DollarSwaps;

let pass = 0;
let fail = 0;
let last = "nothing";
function check(name: string, ok: boolean, detail: unknown = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    const said = typeof detail === "string" ? detail : JSON.stringify(detail, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x));
    console.error(`FAIL ${name}${detail !== "" ? `: ${said}` : ""}`);
  }
}

/** A scene that waits for something that never comes would end this file in the
 *  middle, with nothing said. */
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});

// ───────────── fake clock ─────────────
const [realImmediate, realTimeout] = [setImmediate, setTimeout];
const T0 = Date.parse("2026-12-23T12:00:00.000Z");
let nowMs = T0;
let timerSeq = 0;
const timers = new Map<number, { at: number; fn: () => void; every: number | null }>();
g.setTimeout = (fn: () => void, ms = 0) => {
  const id = ++timerSeq;
  timers.set(id, { at: nowMs + Math.max(0, ms), fn, every: null });
  return id;
};
g.setInterval = (fn: () => void, ms = 0) => {
  const id = ++timerSeq;
  timers.set(id, { at: nowMs + Math.max(1, ms), fn, every: Math.max(1, ms) });
  return id;
};
g.clearTimeout = (id: number) => void timers.delete(id);
g.clearInterval = (id: number) => void timers.delete(id);
Date.now = () => nowMs;
const settle = () => new Promise<void>((r) => realImmediate(() => realImmediate(() => r())));
async function flush() {
  await act(async () => {
    await settle();
  });
}
async function advance(ms: number) {
  const end = nowMs + ms;
  for (;;) {
    let next: { id: number; t: { at: number; fn: () => void; every: number | null } } | null = null;
    for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next.t.at || (t.at === next.t.at && id < next.id))) next = { id, t };
    if (!next) break;
    nowMs = Math.max(nowMs, next.t.at);
    if (next.t.every === null) timers.delete(next.id);
    else next.t.at += next.t.every;
    const fn = next.t.fn;
    await act(async () => {
      fn();
      await settle();
    });
  }
  nowMs = end;
  await flush();
}
/** The device's clock is set. No timer goes by that one. */
function setClock(ms: number) {
  nowMs += ms;
  for (const t of timers.values()) t.at += ms;
}

// ───────────── fake server ─────────────
interface Req { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null; at: number; aborted: boolean; keepalive: boolean }
interface Res { status: number; json?: unknown; text?: string; headers?: Record<string, string> }
const log: Req[] = [];
let readsInFlight = 0;
let maxReadsInFlight = 0;
const KINDS = ["limit-buy", "limit-sell", "take-profit", "stop-loss"];
const claims = new Map<string, string>();
const SYSTEM = { placing: true, watching: true, executor: "notify", fillsWhileAway: false, checkEverySeconds: 15 };
const A = { chain: "solana", address: "MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" };
const B = { chain: "robinhood", address: "0x00000000000000000000000000000000000000bb" };
let idSeq = 0;
function mkOrder(over: Partial<View> & { asset?: View["asset"] } = {}): View {
  idSeq += 1;
  return {
    id: `ord-${idSeq}`,
    kind: "limit-buy",
    side: "buy",
    status: "open",
    asset: { kind: "launch", chain: A.chain, address: A.address, label: "DOGE" },
    levelUsd: "0.1",
    sizeUsd: "100",
    sizePct: null,
    sizeTokens: null,
    tpPct: null,
    slPct: null,
    parentId: null,
    held: false,
    slippageBps: 2000,
    placedPriceUsd: "0.12",
    linkId: null,
    expiresAt: null,
    askedAt: new Date(nowMs + (server.skewMs ?? 0)).toISOString(),
    createdAt: new Date(nowMs + idSeq).toISOString(),
    watch: { lastPriceUsd: null, lastPriceAt: null },
    trigger: { at: null, priceUsd: null, count: 0 },
    fill: { startedAt: null, reported: false, ref: null, filledAt: null, tokens: null, usd: null, priceUsd: null },
    closed: { at: null, reason: null },
    executor: "notify",
    fillsItself: false,
    ...over,
  } as View;
}
const server = {
  orders: [] as View[],
  keys: new Map<string, View>(),
  /** What took the place of an order that was changed. */
  instead: new Map<string, View>(),
  /** Overrides: return a Res (or a promise of one) to answer instead of the model; return undefined to fall through. */
  intercept: null as null | ((req: Req) => Res | Promise<Res | "network" | undefined> | undefined | "network"),
  onCheck: null as null | (() => void),
  onReport: null as null | ((o: View, body: Record<string, unknown>) => void),
  system: { ...SYSTEM },
  /** The kinds the server says can be placed on the asset asked about. */
  placeable: [...KINDS] as string[],
  /** The fetch ignores its stop signal: a stopped request still answers. */
  deaf: false,
  /** The server's clock, as an offset from the browser's; null sends no date. */
  skewMs: null as number | null,
  /** How long ago (by the server's clock) a look last priced the orders. */
  pricedAgoMs: 0,
  /** What the account has said of orders that fill by themselves, and what there
   *  is for its browser to do. */
  permit: noPermit(),
  /** Dollars' worth of the chain's coin in the owner's wallet; null: always enough. */
  purse: null as number | null,
  /** What is on its book of that wallet (book.ts), in dollars: each swap that it has asked
   *  a page for, and what is said to have come of it; what each order has of what came in;
   *  and what none has. */
  swaps: [] as { key: string; back: boolean; units: string; askKey: string | null; at: number; moved: string | null }[],
  swapped: new Map<string, number>(),
  rest: 0,
  /** What is said to wait for orders in a wallet; and what of it is to go back, where that
   *  is not what this server knows. */
  aside: "0" as unknown,
  left: null as Record<string, unknown> | null,
};
/** So many dollars, in SOL's base units: here one is worth a hundred. */
const coins = (usd: number) => String(Math.round(usd * 10_000_000));
/** The server is told what came of these. */
function hears(came: unknown) {
  for (const { key, units } of (came ?? []) as { key: string; units: string }[]) {
    const it = server.swaps.find((s) => s.key === key);
    if (!it || it.moved !== null) continue;
    it.moved = units;
    server.rest += (it.back ? Number(it.units) - Number(units) : Number(units)) / 10_000_000;
  }
}
/** ... and asks for another. */
function asksFor(back: boolean, usd: number, askKey: string | null = null) {
  const it = { key: `swap-${server.swaps.filter((s) => s.key.startsWith("swap-")).length + 1}`, back, units: coins(usd), askKey, at: nowMs, moved: null };
  server.swaps.push(it);
  return { key: it.key, chain: A.chain, wallet: W, units: it.units };
}
const stillOpen = (askKey?: string) => server.swaps.filter((s) => s.moved === null).map((s) => ({ key: s.key, ago: nowMs - s.at, ...(askKey !== undefined && s.askKey === askKey ? { its: true } : {}) }));
function noPermit() {
  return { state: "new" as PermitAnswer["state"], wallets: [{ chain: "solana", network: "devnet", address: W }, { chain: "robinhood", network: "46630", address: HOOD }] as PermitAnswer["wallets"], sign: [] as PermitAnswer["sign"], remove: [] as PermitAnswer["remove"], onGiven: null as null | (() => void) };
}
function resetServer() {
  server.orders = [];
  server.keys = new Map();
  server.instead = new Map();
  server.intercept = null;
  server.onCheck = null;
  server.onReport = null;
  server.deaf = false;
  server.system = { ...SYSTEM };
  server.placeable = [...KINDS];
  server.skewMs = null;
  server.pricedAgoMs = 0;
  server.permit = noPermit();
  server.purse = null;
  Object.assign(server, { swaps: [], swapped: new Map(), rest: 0, aside: "0", left: null });
  log.length = 0;
  kept.clear();
}
const live = (o: View) => o.status === "open" || o.status === "triggered" || o.status === "filling";
/** An order fills, as the server has it: a buy is held from then on, and the
 *  exits it carried begin. */
function fillIt(o: View, ref = "intent:abcdefgh") {
  o.status = "filled";
  o.held = o.kind === "limit-buy";
  o.fill = { ...o.fill, startedAt: null, reported: false, ref, filledAt: new Date(nowMs).toISOString() };
  o.closed = { at: new Date(nowMs).toISOString(), reason: null };
  for (const [kind, gain] of [["take-profit", o.tpPct], ["stop-loss", o.slPct]] as const) {
    if (!o.held || gain === null) continue;
    server.orders.push(mkOrder({ kind, side: "sell", asset: o.asset, levelUsd: String(Number(o.levelUsd) * (1 + gain / 100)), sizeUsd: null, sizeTokens: "1000", parentId: o.id }));
  }
}
const SHORT = { status: refusal("NOT_ENOUGH_FUNDS").status, json: { error: "NOT_ENOUGH_FUNDS", message: refusal("NOT_ENOUGH_FUNDS").message } };
const SOLD = { status: 409, json: { error: "ALREADY_FILLED", message: "This order already filled." } };
const CHANGED = { status: 409, json: { error: "CHANGED_SINCE", message: refusal("CHANGED_SINCE").message } };
const CHANGED_FIRST = { status: 409, json: { error: "CHANGED_SINCE", message: CHANGED_BEFORE } };
/** An order sells all there is: every take profit and stop there is over with
 *  it, as the server has it. */
function sellsAll(o: View) {
  const at = new Date(nowMs + idSeq + 1).toISOString();
  Object.assign(o, { status: "filled", closed: { at, reason: null } });
  for (const p of server.orders) {
    if (live(p) && ONE_PER_ASSET[p.kind] && p.asset.address === o.asset.address) Object.assign(p, { status: "cancelled", closed: { at, reason: "partner-filled" } });
  }
}
function model(req: Req): Res {
  const seg = req.path.split("/").filter(Boolean); // api, orders, ...
  if (req.path === "/api/orders" && req.method === "GET") {
    const chain = req.query.get("chain");
    const address = req.query.get("address");
    let list = server.orders.slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    if (chain && address) list = list.filter((o) => o.asset.chain === chain && o.asset.address === address);
    if (req.query.get("live") === "1") list = list.filter(live);
    // A list of one asset also says which kinds can be placed on it.
    const one = chain !== null && address !== null;
    return { status: 200, json: { orders: list, system: server.system, ...(one ? { placeable: server.placeable } : {}) } };
  }
  if (req.path === "/api/orders" && req.method === "POST") {
    const b = req.body ?? {};
    const key = String(b.idempotencyKey ?? "");
    const coin = b.coin as { came: unknown; left: string[] } | undefined;
    hears(coin?.came);
    const before = server.keys.get(key);
    if (before) return { status: 200, json: { order: before, replayed: true, replacedId: null, system: server.system } };
    const asset = b.asset as { chain: string; address: string };
    const kind = b.kind as View["kind"];
    let replacedId: string | null = null;
    const named = b.replaces == null ? undefined : server.orders.find((o) => o.id === b.replaces);
    if (b.replaces != null && !named) return { status: 404, json: { error: "NOT_FOUND", message: "That order doesn't exist." } };
    // It was on its way for longer than its page waits for the answer.
    if (b.sentAt != null && nowMs + (server.skewMs ?? 0) - Number(b.sentAt) > REQUEST_LIMIT_MS.place) return { status: 409, json: { error: "BUSY", message: refusal("BUSY").message } };
    if (named && !live(named)) {
      // A limit order that has traded is done. And for a take profit or a stop:
      // has everything been sold since the one it names was placed? (A limit
      // sell answers for itself alone.)
      const sold = (o: View) => o.status === "filled" && o.side === "sell" && (o.sizePct ?? 100) === 100 && o.asset.address === asset.address;
      const since = (o: View) => o === named || (ONE_PER_ASSET[named.kind] && Date.parse(o.closed.at ?? "") > Date.parse(named.createdAt));
      if (ONE_PER_ASSET[kind] ? server.orders.some((o) => sold(o) && since(o)) : named.status === "filled") return SOLD;
    }
    // Its owner has asked for something else since: of the asset's own of that
    // kind, or of the one that this was to take the place of.
    const serverTime = nowMs + (server.skewMs ?? 0);
    const askedAt = Math.min(serverTime, Number(b.askedAt ?? b.sentAt ?? serverTime));
    const later = (o: View) => Date.parse(o.askedAt) > askedAt;
    const own = (o: View) => o.kind === kind && o.asset.address === asset.address && o.parentId === null;
    if (ONE_PER_ASSET[kind] ? server.orders.some((o) => own(o) && later(o)) : named && (named.closed.reason === "replaced" || (named.closed.reason === "user" && later(named)))) return CHANGED;
    const old = ONE_PER_ASSET[kind] ? server.orders.find((o) => own(o) && live(o)) : named && live(named) ? named : undefined;
    if (old?.status === "filling") return { status: 409, json: { error: "FILL_IN_PROGRESS", message: "This order is being filled right now." } };
    const needs = (kind === "limit-buy" ? Number(b.sizeUsd) : 0) + 1;
    const missing = server.purse === null ? 0 : needs - server.purse;
    if (missing > 0) {
      if (!coin) return SHORT;
      const open = stillOpen(key).filter((s) => !coin.left.includes(s.key));
      return { ...SHORT, json: { ...SHORT.json, ...(open.length > 0 ? { open } : { swap: asksFor(false, missing, key) }) } };
    }
    if (old) {
      old.status = "cancelled";
      old.closed = { at: new Date(nowMs).toISOString(), reason: "replaced" };
      replacedId = old.id;
    }
    const o = mkOrder({
      kind,
      side: kind === "limit-buy" ? "buy" : "sell",
      asset: { kind: "launch", chain: asset.chain, address: asset.address, label: "DOGE" },
      levelUsd: String(b.levelUsd),
      sizeUsd: b.sizeUsd == null ? null : String(b.sizeUsd),
      sizePct: b.sizePct == null ? (kind === "take-profit" || kind === "stop-loss" ? 100 : null) : Number(b.sizePct),
      tpPct: b.tpPct == null ? null : Number(b.tpPct),
      slPct: b.slPct == null ? null : Number(b.slPct),
      // What is left out is the server's own (rules.ts), by its own clock.
      slippageBps: ORDER_SLIPPAGE_BPS,
      askedAt: new Date(askedAt).toISOString(),
      createdAt: new Date(nowMs + (server.skewMs ?? 0) + idSeq).toISOString(),
      expiresAt: b.expiresAt != null ? new Date(Number(b.expiresAt)).toISOString() : ONE_PER_ASSET[kind] ? null : new Date(nowMs + (server.skewMs ?? 0) + LIMIT_ORDER_LASTS_MS).toISOString(),
    });
    server.orders.push(o);
    server.keys.set(key, o);
    server.swapped.set(o.id, server.rest);
    server.rest = 0;
    if (old) server.instead.set(old.id, o);
    return { status: 201, json: { order: o, replayed: false, replacedId, system: server.system } };
  }
  if (req.path === "/api/orders/check" && req.method === "POST") {
    server.onCheck?.();
    const b = req.body ?? {};
    const list = server.orders.filter((o) => o.asset.chain === b.chain && o.asset.address === b.address && (live(o) || o.held));
    const serverTime = nowMs + (server.skewMs ?? 0);
    // The time of the last price is sent to the minute (view.ts).
    const pricedAt = new Date(Math.floor((serverTime - server.pricedAgoMs) / 60_000) * 60_000).toISOString();
    for (const o of list) o.watch = { lastPriceAt: pricedAt, lastPriceUsd: "0.11" };
    return { status: 200, json: { orders: list, system: server.system } };
  }
  if (req.path === "/api/orders/permission" && req.method === "POST") {
    const { permit } = server;
    const what = req.body?.do;
    if (what === "give") {
      permit.sign = permit.sign.filter((s) => s.askId !== req.body?.askId);
      permit.onGiven?.();
      return { status: 200, json: { given: "done" } };
    }
    if (what === "on" || what === "off") permit.state = what;
    const { state, wallets, sign, remove } = permit;
    return { status: 200, json: { permission: { state, wallets: state === "none" ? [] : wallets, sign: state === "on" ? sign : [], remove, later: false } } };
  }
  if (req.path === "/api/orders/back" && req.method === "POST") {
    const b = req.body ?? {};
    if (b.do === "aside") return { status: 200, json: { units: server.aside } };
    if (server.left !== null) return { status: 200, json: server.left };
    if (b.do !== "back" && b.do !== "look") return { status: 400, json: { error: "INVALID_BODY", message: "The request couldn't be read." } };
    hears(b.came);
    const open = stillOpen();
    for (const x of server.orders.filter((o) => !live(o))) {
      server.rest += server.swapped.get(x.id) ?? 0;
      server.swapped.delete(x.id);
    }
    const swap = server.rest >= 2 && open.length === 0 && b.do === "back" ? asksFor(true, server.rest) : null;
    if (swap) server.rest = 0;
    return { status: 200, json: { swap, open, later: open.length > 0 } };
  }
  const o = server.orders.find((x) => x.id === seg[2]);
  if (!o) return { status: 404, json: { error: "NOT_FOUND", message: "That order doesn't exist." } };
  if (seg.length === 3 && req.method === "GET") return { status: 200, json: { order: o } };
  if (seg.length === 3 && req.method === "DELETE" && req.query.get("held") === "1") {
    // Putting a buy away, and its exits with it.
    if (o.kind !== "limit-buy" || o.status !== "filled") return { status: 409, json: { error: "NOT_HELD", message: "This isn't a filled limit buy." } };
    o.held = false;
    for (const e of server.orders) if (e.parentId === o.id && (e.status === "open" || e.status === "triggered")) e.status = "cancelled";
    return { status: 200, json: { order: { ...o } } };
  }
  if (seg.length === 3 && req.method === "DELETE") {
    if (o.status === "filled") return { status: 409, json: { error: "ALREADY_FILLED", message: "This order has already filled." } };
    if (o.status === "filling") return { status: 409, json: { error: "FILL_IN_PROGRESS", message: "This order is being filled right now." } };
    const serverTime = nowMs + (server.skewMs ?? 0);
    const said = req.query.get("askedAt");
    const askedAt = Math.min(serverTime, said === null ? serverTime : Number(said));
    if (o.status === "open" || o.status === "triggered") {
      o.status = "cancelled";
      o.closed = { at: new Date(nowMs).toISOString(), reason: "user" };
      o.askedAt = new Date(Math.max(Date.parse(o.askedAt), askedAt)).toISOString();
    } else {
      // One that has been changed since: what stands, or has filled, is in its
      // place, and its owner is told. So is a take profit or a stop that was set
      // anew. (Unless they asked for that one after this.)
      let is = o;
      for (let next = server.instead.get(is.id); next; next = server.instead.get(is.id)) is = next;
      if (ONE_PER_ASSET[o.kind] && o.parentId === null) is = server.orders.find((x) => live(x) && x.kind === o.kind && x.parentId === null && x.asset.address === o.asset.address) ?? is;
      if (is !== o && Date.parse(is.askedAt) <= askedAt) {
        if (live(is)) return CHANGED_FIRST;
        if (is.status === "filled") return { status: 409, json: { error: "ALREADY_FILLED", message: refusal("ALREADY_FILLED").message } };
      }
    }
    return { status: 200, json: { order: o } };
  }
  if (seg[3] === "fill" && seg.length === 4) {
    // The slide's own token, made by the browser: asked again with the same
    // one, the same slide is answered.
    const token = String(req.body?.claimId ?? "");
    const again = o.status === "filling" && token !== "" && claims.get(o.id) === token;
    if (!again && o.status !== "triggered") return { status: 409, json: { error: o.status === "filling" ? "FILL_IN_PROGRESS" : "NOT_READY", message: "This order's price hasn't been reached yet." } };
    o.status = "filling";
    o.fill = { ...o.fill, startedAt: new Date(nowMs).toISOString() };
    const sizing = o.sizeUsd !== null ? { usd: Number(o.sizeUsd) } : { pct: o.sizePct ?? 100 };
    claims.set(o.id, token || `claim-${o.id}`);
    return { status: 200, json: { claimId: claims.get(o.id), plan: { side: o.side, sizing, slippagePct: 20, levelUsd: Number(o.levelUsd), priceUsd: 0.1 }, claimExpiresAt: new Date(nowMs + 300_000).toISOString(), order: { ...o } } };
  }
  if (seg[3] === "fill" && seg[4] === "report") {
    const b = req.body ?? {};
    if (o.status !== "filling" || b.claimId !== claims.get(o.id)) {
      if (o.status === "filled") return { status: 200, json: { order: o } };
      return { status: 409, json: { error: "CLAIM_MISMATCH", message: "That fill is no longer the one in progress." } };
    }
    if (server.onReport) server.onReport(o, b);
    else if (b.outcome === "sent") {
      fillIt(o, b.txId ? `sig:${b.txId}` : undefined);
    } else {
      o.status = "triggered";
      o.fill = { ...o.fill, startedAt: null };
    }
    return { status: 200, json: { order: { ...o } } };
  }
  return { status: 404, text: "<html>not found</html>" };
}
/** Placements and cancels that did not say when they were asked for, though the
 *  page had been told the time by then (or that named a time to come: later
 *  than the page has ever had it. No two taps are said to be of one moment, and
 *  here a whole scene's are). */
const undated: string[] = [];
let dated = 0;
let timeTold = false;
let latest = 0;
g.fetch = async (input: unknown, init?: { method?: string; body?: string; signal?: AbortSignal; keepalive?: boolean }) => {
  const url = new URL(String(input), "http://sigma.test");
  const req: Req = { method: init?.method ?? "GET", path: url.pathname, query: url.searchParams, body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null, at: nowMs, aborted: false, keepalive: init?.keepalive === true };
  log.push(req);
  latest = Math.max(latest, serverNow());
  if (timeTold && (isPlacing(req) || (req.method === "DELETE" && req.query.get("held") === null))) {
    const said = isPlacing(req) ? req.body?.askedAt : req.query.get("askedAt");
    if (said == null || !(Number(said) <= latest + 100)) undated.push(`${req.method} ${String(said)} at ${latest}, after: ${last}`);
    else dated += 1;
  }
  // (With a fetch that cannot be stopped, a request the hook has let go of still counts as open here: not counted. And the list
  // that taking a kind down goes by is that tap's own.)
  const isRead = !server.deaf && ((req.method === "GET" && req.path === "/api/orders" && req.query.get("live") !== "1") || req.path === "/api/orders/check");
  let open = false;
  const close = () => {
    if (open) readsInFlight -= 1;
    open = false;
  };
  if (isRead) {
    open = true;
    readsInFlight += 1;
    maxReadsInFlight = Math.max(maxReadsInFlight, readsInFlight);
  }
  const signal = init?.signal;
  const stopped = new Promise<never>((_r, reject) => {
    const stop = () => {
      // A stopped request is over the moment it is stopped.
      close();
      req.aborted = true;
      const e = new Error("The operation was aborted.");
      e.name = "AbortError";
      reject(e);
    };
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop);
  });
  stopped.catch(() => {});
  try {
    const answer = async (): Promise<Res> => {
      const over = server.intercept ? await server.intercept(req) : undefined;
      if (over === "network") throw new TypeError("Failed to fetch");
      return over ?? model(req);
    };
    const res = await (server.deaf ? answer() : Promise.race([answer(), stopped]));
    const dated: Record<string, string> = server.skewMs === null ? {} : { date: new Date(nowMs + server.skewMs).toUTCString() };
    timeTold ||= server.skewMs !== null;
    return new Response(res.text ?? JSON.stringify(res.json), { status: res.status, headers: { "content-type": "application/json", ...dated, ...(res.headers ?? {}) } });
  } finally {
    close();
  }
};
/** What was asked for. (The time that a cancel was asked for at is looked at on
 *  its own.) */
const paths = (from = 0) =>
  log.slice(from).map((r) => {
    const query = new URLSearchParams(r.query);
    query.delete("askedAt");
    return `${r.method} ${r.path}${query.toString() ? `?${query.toString()}` : ""}`;
  });
/** Is everything asked since `from` a plain list, and how far apart were they (in seconds, counted from `since`)? */
const pacing = (from: number, since: number) => {
  let last = since;
  const all = log.slice(from).every((r) => r.method === "GET" && r.path === "/api/orders");
  return all ? log.slice(from).map((r) => [(r.at - last) / 1000, (last = r.at)][0]).join() : `not only lists: ${paths(from).join()}`;
};
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

// ───────────── mounting ─────────────
let STRICT = false;
const wrap = (el: React.ReactElement) => (STRICT ? React.createElement(React.StrictMode, null, el) : el);
function mountSpot(asset: { chain: string; address: string } | null, opts?: { enabled?: boolean; pollMs?: number; dollars?: DollarSwaps }) {
  const out = { current: null as unknown as SpotOrders, seen: [] as SpotOrders[] };
  let props = { asset, opts };
  function Probe(p: typeof props) {
    out.current = spot.useSpotOrders(p.asset, p.opts);
    out.seen.push(out.current);
    return null;
  }
  const root: Root = createRoot(container() as unknown as Element);
  return {
    out,
    async mount() {
      await act(async () => {
        root.render(wrap(React.createElement(Probe, props)));
        await settle();
      });
    },
    async set(next: Partial<typeof props>) {
      props = { ...props, ...next };
      await act(async () => {
        root.render(wrap(React.createElement(Probe, props)));
        await settle();
      });
    },
    async unmount() {
      await act(async () => {
        root.unmount();
        await settle();
      });
    },
  };
}
function mountAccount(opts?: { enabled?: boolean; pollMs?: number; dollars?: DollarSwaps }) {
  const out = { current: null as unknown as AccountOrders, seen: [] as AccountOrders[] };
  function Probe() {
    out.current = acct.useAccountOrders(opts);
    out.seen.push(out.current);
    return null;
  }
  const root: Root = createRoot(container() as unknown as Element);
  return {
    out,
    async mount() {
      await act(async () => {
        root.render(React.createElement(Probe));
        await settle();
      });
    },
    async unmount() {
      await act(async () => {
        root.unmount();
        await settle();
      });
    },
  };
}
/** What the page knows of the server's time lasts from one scene to the next, and
 *  a server says its time in whole seconds. What follows is on a phone whose
 *  clock is right, and whose page knows it to the millisecond: from an answer at
 *  the very end of a second, and one at the beginning of the next. */
async function rightTime() {
  resetServer();
  server.skewMs = 0;
  setClock(1_999 - (nowMs % 1_000));
  const h = mountSpot(A);
  await h.mount();
  await flush();
  await advance(1);
  await doing(() => h.out.current.refresh());
  await flush();
  await h.unmount();
  resetServer();
  latest = 0;
}
/** Run something that sets state, inside act, and give its value back. */
async function doing<T>(run: () => Promise<T>): Promise<T> {
  let value!: T;
  await act(async () => {
    value = await run();
    await settle();
  });
  return value;
}
/** Start something without waiting for it (so a deferred answer can be held). */
function start<T>(run: () => Promise<T>): { done: boolean; value: T | undefined; promise: Promise<T> } {
  const box = { done: false, value: undefined as T | undefined, promise: null as unknown as Promise<T> };
  box.promise = run().then((v) => {
    box.done = true;
    box.value = v;
    return v;
  });
  return box;
}

const SIG = "5".repeat(88);
/** An answer that never comes. */
const never = new Promise<Res>(() => {});
/** How many times a write that is refused at once by the network goes out, and
 *  until when. */
const TRIES = 1 + RESEND_WAITS_MS.length;
const UNHEARD_MS = RESEND_WAITS_MS.reduce((sum, ms) => sum + ms, 0);
const isRead = (req: Req) => (req.method === "GET" && req.path === "/api/orders") || req.path === "/api/orders/check";
const isPlacing = (req: Req) => req.method === "POST" && req.path === "/api/orders";
const isReport = (req: Req) => req.path.endsWith("/fill/report");
const isBegin = (req: Req) => req.path.endsWith("/fill");
const reportsIn = (from = 0) => log.slice(from).filter(isReport);
const SIGNED_OUT: Res = { status: 401, json: { error: "UNAUTHORIZED" } };
const NOT_READY: Res = { status: 503, json: { error: "ORDERS_NOT_READY", message: "Orders aren't available right now." } };
const PAUSED: Res = { status: 503, json: { error: "ORDERS_DISABLED", message: "Orders are paused right now. Nothing was placed." } };
const aStop = (over: Partial<View> = {}) => mkOrder({ kind: "stop-loss", side: "sell", sizeUsd: null, sizePct: 100, levelUsd: "0.05", ...over });
const sold = () => ({ status: "done", done: { side: "sell", usd: 40, id: SIG, diamonds: 3 } });
/** An answer as it stands now, whatever happens to the orders after. */
const asItIs = (res: Res): Res => JSON.parse(JSON.stringify(res)) as Res;
type Trade = Parameters<SpotOrders["fill"]>[1];
/** An engine, and what it was asked: less the two questions that go with every
 *  trade (`mayStillSign`, `onSent`), which are functions. It asks the first
 *  before it answers, as it promises. */
function tradeOf(answer: () => unknown, counter: { calls: unknown[][] }): Trade {
  const asks = (opts: unknown) => void (opts as { mayStillSign: () => boolean }).mayStillSign();
  const plain = (args: unknown[]) => JSON.parse(JSON.stringify(args, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x))) as unknown[];
  return {
    buy: async (...args: unknown[]) => {
      counter.calls.push(["buy", ...plain(args)]);
      asks(args[1]);
      return answer();
    },
    sell: async (...args: unknown[]) => {
      counter.calls.push(["sell", ...plain(args)]);
      asks(args[1]);
      return answer();
    },
    asksBeforeSigning: true,
    wallet: "Wallet111111111111111111111111111111111111",
  } as unknown as Trade;
}

async function main() {
  // ── S1: an asset with no orders ──
  {
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const first = h.out.seen[0];
    check("S1 before the first answer: loading, and nothing is offered", first.loading && !first.available && !first.canPlace("limit-buy") && first.orders.length === 0 && first.error === null, first);
    check("S1 one list for this asset, all statuses", paths().join() === `GET /api/orders?chain=solana&address=${A.address}`, paths());
    check("S1 available after the first ok list", h.out.current.available && !h.out.current.loading && h.out.current.error === null && h.out.current.orders.length === 0 && h.out.current.system?.watching === true, h.out.current);
    const since = nowMs;
    await advance(180_000);
    check("S1 nothing live: no look is asked for, and the list once a minute", pacing(1, since) === "60,60,60", pacing(1, since));
    // the owner places one on another device
    server.orders.push(mkOrder());
    await advance(60_000);
    check("S1 an order placed on another device shows up by itself, within the minute", h.out.current.orders.length === 1 && h.out.current.chart.length === 1, h.out.current.orders.length);
    const n = log.length;
    await advance(10_000);
    check("S1 …and is looked at from then on, at the page's own pace", paths(n).join() === "POST /api/orders/check", paths(n));
    await h.unmount();
  }
  // ── S2/S3: not on offer ──
  for (const [name, res] of [
    ["signed out", { status: 401, json: { error: "UNAUTHORIZED" } }],
    ["tables not there", { status: 503, json: { error: "ORDERS_NOT_READY", message: "Orders aren't available right now." } }],
    ["switched off", { status: 503, json: { error: "ORDERS_DISABLED", message: "Orders are paused right now. Nothing was placed." } }],
    ["no such route in this build", { status: 404, text: "<!DOCTYPE html><html>404</html>" }],
    ["an asset the server takes no order for", { status: 400, json: { error: "INVALID_ASSET", message: "That isn't a token Sigma can place an order on." } }],
  ] as const) {
    resetServer();
    server.intercept = () => res as Res;
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check(`S2 ${name}: not available, nothing shown, no error line`, !h.out.current.available && !h.out.current.loading && h.out.current.error === null && h.out.current.orders.length === 0, h.out.current);
    const since = nowMs;
    await advance(20 * 60_000);
    check(`S2 ${name}: asked again once soon, and then ever more seldom`, pacing(1, since) === "5,120,240,300,300", pacing(1, since));
    // back on screen: asked once more
    const asked = log.length;
    await act(async () => {
      setVisible(false);
      await settle();
    });
    server.intercept = null;
    await act(async () => {
      setVisible(true);
      await settle();
    });
    await flush();
    check(`S2 ${name}: back on screen it is asked again, and now answers`, log.length === asked + 1 && h.out.current.available, paths(asked));
    await h.unmount();
    // refused only the first time (a session being renewed as the page opened)
    resetServer();
    server.orders.push(mkOrder());
    let n = 0;
    server.intercept = (req) => (isRead(req) && (n += 1) === 1 ? (res as Res) : undefined);
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    const dark = !h2.out.current.available;
    await advance(5_000);
    check(`S2 ${name}, only as the page opened: it comes right by itself in seconds`, dark && h2.out.current.available && h2.out.current.chart.length === 1, [dark, h2.out.current.available]);
    await h2.unmount();
  }
  // ── S4: the first list fails for a moment ──
  {
    resetServer();
    let n = 0;
    server.intercept = () => ((n += 1) <= 2 ? "network" : undefined);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("S4 first list failed: not available, with a sentence, not loading", !h.out.current.available && !h.out.current.loading && /Couldn't reach Sigma/.test(h.out.current.error ?? ""), h.out.current);
    await advance(4_999);
    check("S4 not asked again before five seconds", log.length === 1, paths());
    await advance(2);
    check("S4 asked again after five seconds", log.length === 2 && !h.out.current.available, paths());
    await advance(20_000);
    check("S4 and again, slower; then it answers and orders are available", log.length === 3 && h.out.current.available && h.out.current.error === null, [paths(), h.out.current.available, h.out.current.error]);
    await h.unmount();
  }
  // ── S5: placing ──
  {
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (req.method === "POST" && req.path === "/api/orders") await gate.promise;
      return undefined;
    };
    const p = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 100, pct: null, wallet: W }));
    await flush();
    const post = log.find((r) => r.method === "POST");
    check("S5 the placement's body", !!post && JSON.stringify({ ...post.body, idempotencyKey: "K" }) === JSON.stringify({ asset: A, kind: "limit-buy", levelUsd: 0.1, sizeUsd: 100, wallet: W, idempotencyKey: "K" }), post?.body);
    check("S5 a key was made for it", typeof post?.body?.idempotencyKey === "string" && /^[A-Za-z0-9_.:-]{8,128}$/.test(String(post?.body?.idempotencyKey)), post?.body?.idempotencyKey);
    check("S5 nothing on the chart before the server answers", !p.done && h.out.current.orders.length === 0 && h.out.current.chart.length === 0);
    const before = log.length;
    gate.resolve();
    const r = await doing(() => p.promise);
    check("S5 ok only after the server answered ok", r.ok === true && r.ok && r.order.status === "open", r);
    check("S5 then the list is read again from the server", paths(before).join() === `GET /api/orders?chain=solana&address=${A.address}`, paths(before));
    check("S5 the order is on the chart, in the chart's shape", h.out.current.orders.length === 1 && JSON.stringify(Object.keys(h.out.current.chart[0]).sort()) === JSON.stringify(["at", "id", "kind", "pct", "priceUsd", "usd"]) && h.out.current.chart[0].priceUsd === 0.1 && h.out.current.chart[0].usd === 100, h.out.current.chart);
    await h.unmount();
  }
  // ── S6: no answer to a placement ──
  {
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let posts = 0;
    server.intercept = (req) => (req.method === "POST" && req.path === "/api/orders" && (posts += 1) <= 2 ? "network" : undefined);
    const p = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    await advance(600);
    await advance(1_800);
    const r = await doing(() => p.promise);
    const keys = log.filter((x) => x.method === "POST" && x.path === "/api/orders").map((x) => x.body?.idempotencyKey);
    check("S6 a placement with no answer is sent again with the SAME key", keys.length === 3 && new Set(keys).size === 1 && r.ok === true, keys);
    check("S6 and one order exists", server.orders.length === 1);
    // never answered
    posts = -100;
    server.intercept = (req) => (req.method === "POST" && req.path === "/api/orders" ? "network" : undefined);
    const from = log.length;
    const p2 = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.09, usd: 50, pct: null, wallet: W }));
    await flush();
    await advance(UNHEARD_MS - 1);
    check("S6 while nobody answers, it goes on being asked for, and nothing is said yet", !p2.done && log.slice(from).filter(isPlacing).length === TRIES - 1, log.slice(from).filter(isPlacing).length);
    await advance(1);
    const r2 = await doing(() => p2.promise);
    const keys2 = log.slice(from).filter(isPlacing).map((x) => x.body?.idempotencyKey);
    check("S6 two minutes, one key, NOT ok, and its owner is told to try again", UNHEARD_MS > 100_000 && UNHEARD_MS <= RESEND_FOR_MS && keys2.length === TRIES && new Set(keys2).size === 1 && r2.ok === false && !r2.ok && r2.message === "Sigma didn't answer. Try again in a moment." && r2.code === "UNANSWERED" && r2.unsure === true, [keys2, r2]);
    check("S6 a new call is a new key", keys2[0] !== keys[0]);
    await flush();
    check("S6 the list is asked for after an unanswered placement", paths(from).some((x) => x.startsWith("GET /api/orders?")), paths(from));
    await h.unmount();
    // the server placed it, and neither its answer nor the list after it got through
    resetServer();
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    let placed = false;
    let dark = true;
    server.intercept = (req) => {
      if (isPlacing(req)) {
        if (!placed) model(req);
        placed = true;
        return "network";
      }
      return isRead(req) && dark ? "network" : undefined;
    };
    const p3 = start(() => h2.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    await advance(UNHEARD_MS);
    const told = p3.value;
    const unseen = h2.out.current.chart.length === 0 && h2.out.current.error !== null;
    dark = false;
    await advance(60_000);
    check("S6 an order the server did place shows by itself, though the list behind the placement was lost too", told?.ok === false && unseen && h2.out.current.chart.length === 1 && h2.out.current.error === null, [told, unseen, h2.out.current.chart.length, h2.out.current.error]);
    await h2.unmount();
    // and while it is still being asked for, the list alone shows it
    resetServer();
    const h3 = mountSpot(A);
    await h3.mount();
    await flush();
    let once = false;
    server.intercept = (req) => {
      if (!isPlacing(req)) return undefined;
      if (!once) model(req);
      once = true;
      return "network";
    };
    const p4 = start(() => h3.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    await advance(60_000);
    check("S6 placed and never heard of: on the chart from the next list, while its placement is still being asked for", !p4.done && h3.out.current.chart.length === 1 && server.orders.length === 1, [p4.done, h3.out.current.chart.length]);
    server.intercept = null;
    await advance(30_000);
    check("S6 …and once anybody answers, it is placed: that same one", p4.done && p4.value?.ok === true && p4.value.ok && p4.value.order.id === server.orders[0].id && server.orders.length === 1 && h3.out.current.chart.length === 1, p4.value);
    await h3.unmount();
  }
  // ── S7: a refused placement ──
  {
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (req.method === "POST" ? { status: 422, json: { error: "LEVEL_NOT_UNDER_PRICE", message: "Set it under today's price", priceUsd: 0.12 } } : undefined);
    const r = await doing(() => h.out.current.place({ kind: "limit-buy", priceUsd: 5, usd: 50, pct: null, wallet: W }));
    check("S7 refused: the server's sentence, its code and its price; one request, no retry", r.ok === false && !r.ok && r.message === "Set it under today's price" && r.code === "LEVEL_NOT_UNDER_PRICE" && r.priceUsd === 0.12 && log.filter((x) => x.method === "POST").length === 1, r);
    check("S7 nothing on the chart", h.out.current.orders.length === 0);
    server.intercept = (req) => (req.method === "POST" ? { status: 429, json: { error: "RATE_LIMITED", retryAfterMs: 12_000 }, headers: { "retry-after": "12" } } : undefined);
    const r2 = await doing(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    check("S7 rate limited: says when to try again", r2.ok === false && !r2.ok && r2.message === "Too many tries. Try again in 12 seconds." && r2.code === "RATE_LIMITED", r2);
    const lists = log.filter(isRead).length;
    check("S7 a level refused is the draft's own fault: the list is not read again for it", log.slice(0, log.findIndex(isPlacing) + 1).filter(isRead).length === 1 && lists === 2, paths());
    // signed out meanwhile: every answer says so
    server.intercept = () => SIGNED_OUT;
    const r3 = await doing(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    check("S7 signed out while placing: refused by name, and the list is asked too", r3.ok === false && !r3.ok && r3.message === "Sign in to use orders." && log.filter(isRead).length === lists + 1, [r3, paths()]);
    check("S7 …one refusal of a tap and one of the list behind it are not three: the controls stay, with the reason", h.out.current.available && h.out.current.error === "Sign in to use orders.", [h.out.current.available, h.out.current.error]);
    await advance(10_000);
    check("S7 …nor is the list's second", h.out.current.available && h.out.current.error !== null, h.out.current.error);
    await advance(20_000);
    check("S7 …heard from the list a third time, the controls go", !h.out.current.available && !h.out.current.canPlace("limit-buy") && h.out.current.error === null, h.out.current);
    const quiet = log.length;
    const since = nowMs;
    await advance(300_000);
    check("S7 …and it is asked for ever more seldom", pacing(quiet, since) === "5,120", pacing(quiet, since));
    await h.unmount();
    // a few quick taps while the session is being renewed
    resetServer();
    server.orders.push(aStop());
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    server.intercept = () => SIGNED_OUT;
    const from = h2.out.seen.length;
    for (let i = 0; i < 4; i += 1) {
      await doing(() => h2.out.current.cancel(server.orders[0].id));
      await doing(() => h2.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
      await doing(() => h2.out.current.clear("stop-loss"));
      await advance(1_000);
    }
    const reads = log.filter(isRead).length;
    server.intercept = null;
    await advance(10_000);
    check("S7 a dozen refused taps in four seconds, and a refused list behind each: one refusal, and the stop never leaves the chart", reads > 8 && h2.out.seen.slice(from).every((v) => v.available && v.chart.length === 1) && h2.out.current.error === null, [reads, h2.out.seen.slice(from).filter((v) => !v.available).length, h2.out.current.error]);
    await h2.unmount();
  }
  // ── S8: sizes ──
  {
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const bodyOf = async (draft: Parameters<SpotOrders["place"]>[0]) => {
      const first = log.length;
      await doing(() => h.out.current.place(draft));
      const b = { ...(log.slice(first).find((x) => x.method === "POST")?.body ?? {}) };
      delete b.idempotencyKey;
      delete b.asset;
      from = b.wallet;
      delete b.wallet;
      return JSON.stringify(b);
    };
    /** The wallet that the last of them named. */
    let from: unknown = null;
    // (No answer has had a date so far: nothing says when it was sent.)
    check("S8 a take profit with no size sends neither", (await bodyOf({ kind: "take-profit", priceUsd: 2, usd: null, pct: null, wallet: W })) === JSON.stringify({ kind: "take-profit", levelUsd: 2 }));
    check("S8 a stop with a share sends the share, and names the take profit beside it", (await bodyOf({ kind: "stop-loss", priceUsd: 0.05, usd: null, pct: 50, wallet: W })) === JSON.stringify({ kind: "stop-loss", levelUsd: 0.05, sizePct: 50, replaces: server.orders[0].id }));
    check("S8 a limit sell with no size is all of it", (await bodyOf({ kind: "limit-sell", priceUsd: 2, usd: null, pct: null, wallet: W })) === JSON.stringify({ kind: "limit-sell", levelUsd: 2, sizePct: 100 }));
    check("S8 a limit sell by dollars", (await bodyOf({ kind: "limit-sell", priceUsd: 2, usd: 250, pct: null, wallet: W })) === JSON.stringify({ kind: "limit-sell", levelUsd: 2, sizeUsd: 250 }));
    check("S8 so does the price on the chart", (await bodyOf({ kind: "limit-buy", priceUsd: 0.1, usd: 10, pct: null, wallet: W, seenUsd: 0.12 })) === JSON.stringify({ kind: "limit-buy", levelUsd: 0.1, sizeUsd: 10, seenPriceUsd: 0.12 }));
    for (const none of [null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      check(`S8 a chart that shows no price says nothing (${none})`, (await bodyOf({ kind: "limit-buy", priceUsd: 0.1, usd: 10, pct: null, wallet: W, seenUsd: none })) === JSON.stringify({ kind: "limit-buy", levelUsd: 0.1, sizeUsd: 10 }));
    }
    check("S8 an end date rides along when given", (await bodyOf({ kind: "limit-buy", priceUsd: 0.1, usd: 10, pct: null, wallet: W, expiresAt: T0 + 86_400_000 })) === JSON.stringify({ kind: "limit-buy", levelUsd: 0.1, sizeUsd: 10, expiresAt: T0 + 86_400_000 }));
    check("S8 every order names the wallet it is for", from === W);
    await bodyOf({ kind: "limit-buy", priceUsd: 0.1, usd: 11, pct: null, wallet: null });
    check("S8 ... and one that is for none, a stock's, names none", from === undefined);
    check("S8 a second take profit took the first one's place, and the list shows one live", h.out.current.chart.filter((o) => o.kind === "take-profit").length === 1);
    await doing(() => h.out.current.place({ kind: "take-profit", priceUsd: 3, usd: null, pct: null, wallet: W }));
    check("S8 …still one live take profit after another", h.out.current.chart.filter((o) => o.kind === "take-profit").length === 1 && h.out.current.chart.find((o) => o.kind === "take-profit")?.priceUsd === 3, h.out.current.chart);
    await h.unmount();
  }
  // ── S9–S13: looking again ──
  {
    resetServer();
    server.orders.push(mkOrder());
    const h = mountSpot(A, { pollMs: 1_000 });
    await h.mount();
    await flush();
    check("S9 a live order is listed", h.out.current.orders.length === 1 && h.out.current.chart.length === 1);
    await advance(4_999);
    check("S9 never faster than five seconds, whatever was asked", log.length === 1, paths());
    await advance(1);
    check("S9 then the server is asked to look", paths(1).join() === "POST /api/orders/check" && JSON.stringify(log[1].body) === JSON.stringify(A), [paths(1), log[1]?.body]);
    check("S10 watched once a fresh look came back", h.out.current.watched(h.out.current.orders[0]) === true);
    await advance(5_000);
    check("S9 and again every five seconds", log.length === 3, paths());
    await act(async () => {
      setVisible(false);
      await settle();
    });
    await advance(60_000);
    check("S9 hidden: nothing is asked", log.length === 3, paths());
    await act(async () => {
      setVisible(true);
      await settle();
    });
    await flush();
    check("S9 back on screen: the list is read at once", paths(3).join() === `GET /api/orders?chain=solana&address=${A.address}`, paths(3));
    await advance(5_000);
    check("S9 and looking resumes", paths(4).join() === "POST /api/orders/check", paths(4));
    // S10: becomes ready
    server.onCheck = () => {
      server.orders[0].status = "triggered";
    };
    await advance(5_000);
    check("S10 the order became ready within one look", h.out.current.orders[0].status === "triggered" && h.out.current.chart.length === 1);
    server.onCheck = null;
    // S13: failures back off
    server.intercept = () => "network";
    const from = log.length;
    await advance(5_000);
    check("S13 a failed look leaves the orders as they were, with a sentence", log.length === from + 1 && h.out.current.orders.length === 1 && h.out.current.available && /Couldn't reach Sigma/.test(h.out.current.error ?? ""), [paths(from), h.out.current.error]);
    await advance(9_999);
    check("S13 the next look waits longer", log.length === from + 1, paths(from));
    await advance(1);
    check("S13 …ten seconds after the first failure", log.length === from + 2, paths(from));
    await advance(19_999);
    check("S13 …and longer again", log.length === from + 2, paths(from));
    await advance(1);
    check("S13 …twenty after the second", log.length === from + 3, paths(from));
    // S10: with no fresh look for three minutes, the order is not being watched
    await advance(180_000);
    check("S10 with no fresh look for three minutes the order is NOT watched, though its status still says ready", h.out.current.orders[0].status === "triggered" && h.out.current.watched(h.out.current.orders[0]) === false);
    server.intercept = null;
    await advance(60_000);
    check("S13 it answers again: watched again, no error", h.out.current.watched(h.out.current.orders[0]) === true && h.out.current.error === null);
    const n = log.length;
    await advance(5_000);
    check("S13 and the pace is back to normal", log.length === n + 1, paths(n));
    // S22: asked to wait
    server.intercept = (req) => (req.path === "/api/orders/check" ? { status: 429, json: { error: "RATE_LIMITED", retryAfterMs: 30_000, retryAfterSeconds: 30 }, headers: { "retry-after": "30" } } : undefined);
    const m = log.length;
    await advance(5_000);
    check("S22 told to wait", log.length === m + 1);
    await advance(29_000);
    check("S22 …it waits as long as it was told", log.length === m + 1, paths(m));
    server.intercept = null;
    await advance(1_500);
    check("S22 …then asks", log.length === m + 2, paths(m));
    // S11: the order ended elsewhere
    server.orders[0].status = "filled";
    server.orders[0].fill = { ...server.orders[0].fill, filledAt: new Date(nowMs).toISOString(), ref: "sig:x" };
    const k = log.length;
    await advance(5_000);
    check("S11 an order no longer live: the look is followed by the whole list", paths(k).join() === `POST /api/orders/check,GET /api/orders?chain=solana&address=${A.address}`, paths(k));
    check("S11 and it shows as it ended, off the chart", h.out.current.orders[0].status === "filled" && h.out.current.chart.length === 0);
    const z = log.length;
    await advance(120_000);
    check("S11 nothing live any more: no more looks, only the list, once a minute", log.length === z + 2 && log.slice(z).every((r) => r.method === "GET") && log[z + 1].at - log[z].at === 60_000, paths(z));
    await h.unmount();
  }
  {
    // S11b: the only live order ends elsewhere, and the list that would say how is lost
    resetServer();
    const stop = aStop();
    server.orders.push(stop);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.orders[0].status = "cancelled";
    let lost = 0;
    server.intercept = (req) => (req.method === "GET" && req.path === "/api/orders" && (lost += 1) === 1 ? "network" : undefined);
    await advance(10_000);
    const off = h.out.current.chart.length === 0 && h.out.current.orders.length === 0 && h.out.current.error !== null;
    await advance(10_000);
    check("S11 an order that ended elsewhere, and the list behind it lost: asked for again within seconds, and it shows as it ended", off && h.out.current.orders[0]?.status === "cancelled" && h.out.current.error === null, [off, h.out.current.orders.map((o) => o.status), h.out.current.error]);
    await h.unmount();
  }
  {
    // S12a: a look that takes too long every time
    resetServer();
    const stop = aStop();
    server.orders.push(stop);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (req.path === "/api/orders/check" ? never : undefined);
    await advance(20_000);
    server.orders[0].status = "cancelled";
    await advance(60_000);
    check("S12 a look that always takes too long: the plain list is read in between, and the page still follows the server", h.out.current.chart.length === 0 && h.out.current.orders[0]?.status === "cancelled", [h.out.current.orders.map((o) => o.status), paths()]);
    await h.unmount();
  }
  // ── S10b: the phone's clock is wrong ──
  {
    resetServer();
    server.orders.push(mkOrder());
    server.skewMs = 10 * 60_000; // the phone is ten minutes slow
    server.pricedAgoMs = 4 * 60_000; // and nothing has priced the order for four
    const h = mountSpot(A);
    await h.mount();
    await flush();
    await advance(10_000);
    check("S10b a slow phone clock does not make a stale order look watched", h.out.current.orders[0].watch.lastPriceAt !== null && h.out.current.watched(h.out.current.orders[0]) === false, h.out.current.orders[0].watch);
    server.pricedAgoMs = 30_000;
    await advance(10_000);
    check("S10b and a freshly priced one is watched", h.out.current.watched(h.out.current.orders[0]) === true);
    await h.unmount();
    resetServer();
    server.orders.push(mkOrder());
    server.skewMs = -10 * 60_000; // the phone is ten minutes fast
    server.pricedAgoMs = 30_000;
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    await advance(10_000);
    check("S10b a fast phone clock does not make a fresh order look unwatched", h2.out.current.watched(h2.out.current.orders[0]) === true);
    server.pricedAgoMs = 4 * 60_000;
    await advance(10_000);
    check("S10b and a stale one is not watched", h2.out.current.watched(h2.out.current.orders[0]) === false);
    await h2.unmount();
    await rightTime();
  }
  // ── S12: never two at once ──
  {
    resetServer();
    server.orders.push(mkOrder());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (req.path === "/api/orders/check") await gate.promise;
      return undefined;
    };
    await advance(10_000);
    const n = log.length;
    await advance(14_000);
    check("S12 a look that has not answered is not followed by another", log.length === n, paths());
    const r = start(() => h.out.current.refresh());
    await flush();
    check("S12 a refresh asked meanwhile waits its turn", log.length === n && !r.done);
    gate.resolve();
    await doing(() => r.promise);
    check("S12 …and runs after it", paths(n).join() === `GET /api/orders?chain=solana&address=${A.address}`, paths(n));
    await h.unmount();
  }
  // ── S12b: a look that never answers is let go ──
  {
    resetServer();
    server.orders.push(mkOrder());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (req.path === "/api/orders/check" ? never : undefined);
    await advance(10_000);
    const n = log.length;
    const r = start(() => h.out.current.refresh());
    await advance(14_999);
    check("S12b a look that hangs holds the line for its fifteen seconds and no longer", log.length === n && !r.done && !log[n - 1].aborted, paths(n));
    await advance(1);
    check("S12b then it is stopped, and what waited behind it runs", log[n - 1].aborted && r.done && paths(n).join() === `GET /api/orders?chain=solana&address=${A.address}`, [paths(n), r.done]);
    await advance(20_000);
    check("S12b and the looking goes on", log.filter((x) => x.path === "/api/orders/check").length === 2, paths(n));
    await advance(15_000);
    check("S12b the orders stay as they were, with the reason said", h.out.current.available && h.out.current.chart.length === 1 && h.out.current.error === "Sigma took too long to answer. Try again in a moment.", h.out.current.error);
    server.intercept = null;
    await advance(60_000);
    check("S12b until it answers again", h.out.current.error === null);
    await h.unmount();
  }
  // ── S14: the asset changes under a request ──
  {
    resetServer();
    server.orders.push(mkOrder());
    server.orders.push(mkOrder({ asset: { kind: "launch", chain: B.chain, address: B.address, label: "PEPE" } }));
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (req.query.get("address") === A.address) await gate.promise;
      return undefined;
    };
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("S14 the first asset is still loading", h.out.current.loading && !h.out.current.available);
    await h.set({ asset: B });
    await flush();
    check("S14 the first asset's request was stopped", log[0].aborted === true);
    check("S14 the second asset's orders are shown", h.out.current.available && h.out.current.orders.length === 1 && h.out.current.orders[0].asset.address === B.address, h.out.current.orders);
    gate.resolve();
    await flush();
    check("S14 a late answer for the first asset changes nothing", h.out.current.orders.length === 1 && h.out.current.orders[0].asset.address === B.address);
    // a new object with the same two strings is the same asset
    const n = log.length;
    await h.set({ asset: { ...B } });
    await flush();
    check("S14 the same asset as a new object asks nothing", log.length === n, paths(n));
    // S15: leaving
    const gate2 = deferred<void>();
    server.intercept = async (req) => {
      if (req.path === "/api/orders/check") await gate2.promise;
      return undefined;
    };
    await advance(10_000);
    const inFlight = log[log.length - 1];
    await h.unmount();
    check("S15 leaving stops the request in flight", inFlight.path === "/api/orders/check" && inFlight.aborted === true, inFlight);
    gate2.resolve();
    const m = log.length;
    await advance(120_000);
    check("S15 and nothing is asked after leaving", log.length === m, paths(m));
  }
  // ── S14b: the asset changes, and the stopped request answers anyway ──
  {
    resetServer();
    server.deaf = true;
    server.orders.push(mkOrder());
    server.orders.push(mkOrder({ asset: { kind: "launch", chain: B.chain, address: B.address, label: "PEPE" } }));
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (req.query.get("address") === A.address) await gate.promise;
      return undefined;
    };
    const h = mountSpot(A);
    await h.mount();
    await flush();
    await h.set({ asset: B });
    await flush();
    check("S14b the second asset's orders are shown", h.out.current.available && h.out.current.orders.length === 1 && h.out.current.orders[0].asset.address === B.address, h.out.current.orders);
    gate.resolve();
    await flush();
    check("S14b the first asset's answer arrives late and is dropped", h.out.current.orders.length === 1 && h.out.current.orders[0].asset.address === B.address, h.out.current.orders.map((o) => o.asset.address));
    // and after leaving altogether
    const gate2 = deferred<void>();
    server.intercept = async (req) => {
      if (req.path === "/api/orders/check") await gate2.promise;
      return undefined;
    };
    await advance(10_000);
    await h.unmount();
    gate2.resolve();
    await flush();
    const m = log.length;
    await advance(120_000);
    check("S14b nothing is asked after leaving, though the last answer came late", log.length === m, paths(m));
  }
  // ── S16/S17: cancelling ──
  {
    resetServer();
    const tp = mkOrder({ kind: "take-profit", side: "sell", sizeUsd: null, sizePct: 100, levelUsd: "2" });
    const sl = mkOrder({ kind: "stop-loss", side: "sell", sizeUsd: null, sizePct: 100, levelUsd: "0.05" });
    const buy = mkOrder();
    server.orders.push(tp, sl, buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (req.method === "DELETE") await gate.promise;
      return undefined;
    };
    const c = start(() => h.out.current.cancel(buy.id));
    await flush();
    check("S16 still on the chart until the server answers", !c.done && h.out.current.chart.length === 3);
    gate.resolve();
    const n = log.length;
    const r = await doing(() => c.promise);
    check("S16 cancelled only after the server answered, then the list is read again", r.ok === true && r.ok && r.order.status === "cancelled" && paths(n).join() === `GET /api/orders?chain=solana&address=${A.address}` && h.out.current.chart.length === 2, [r, paths(n)]);
    server.intercept = null;
    const m = log.length;
    const cl = await doing(() => h.out.current.clear("take-profit"));
    await flush();
    const liveList = `GET /api/orders?chain=solana&address=${A.address}&live=1`;
    check("S17 clear: the live list is asked for, the take profit is cancelled, and it is asked again that none is left", cl.ok === true && cl.ok && cl.cancelled === 1 && paths(m).join() === [liveList, `DELETE /api/orders/${tp.id}`, liveList, `GET /api/orders?chain=solana&address=${A.address}`].join(), [cl, paths(m)]);
    check("S17 the stop is untouched", h.out.current.chart.length === 1 && h.out.current.chart[0].kind === "stop-loss");
    const cl2 = await doing(() => h.out.current.clear("take-profit"));
    check("S17 clearing what is not there is ok, with nothing cancelled", cl2.ok === true && cl2.ok && cl2.cancelled === 0);
    server.intercept = (req) => (req.method === "DELETE" ? { status: 409, json: { error: "FILL_IN_PROGRESS", message: "This order is being filled right now." } } : undefined);
    const r2 = await doing(() => h.out.current.cancel(sl.id));
    check("S16 a refused cancel says why and changes nothing", r2.ok === false && !r2.ok && r2.message === "This order is being filled right now." && h.out.current.chart.length === 1, r2);
    {
      // Nothing is placed by a cancel. So what the server says of the next try is its answer, though one was lost just before.
      let lost = false;
      server.intercept = (req) => {
        if (req.method !== "DELETE") return undefined;
        if (lost) return { status: 409, json: { error: "FILL_IN_PROGRESS", message: "This order is being filled right now." } };
        lost = true;
        return "network";
      };
      const from = log.length;
      const c = start(() => h.out.current.cancel(sl.id));
      await flush();
      await advance(5_000);
      check("S16 ... and at once, though a try of it was lost just before", lost && c.done && c.value?.ok === false && c.value.code === "FILL_IN_PROGRESS" && log.slice(from).filter((x) => x.method === "DELETE").length === 2, [c.done, c.value]);
      server.intercept = (req) => (req.method === "DELETE" ? { status: 409, json: { error: "FILL_IN_PROGRESS", message: "This order is being filled right now." } } : undefined);
    }
    const k = log.length;
    const cl3 = await doing(() => h.out.current.clear("stop-loss"));
    await flush();
    check("S17 a clear that is refused says why, and does not ask twice", cl3.ok === false && !cl3.ok && cl3.message === "This order is being filled right now." && log.slice(k).filter((x) => x.method === "DELETE").length === 1, [cl3, paths(k)]);
    check("S17 …and the list is read again, to show what stands", paths(k).at(-1) === `GET /api/orders?chain=solana&address=${A.address}`, paths(k));
    await h.unmount();
  }
  // ── S17b: a stop placed from another tab while this one is clearing ──
  for (const [times, ok] of [[1, true], [99, false]] as const) {
    resetServer();
    server.orders.push(aStop());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let placed = 0;
    server.intercept = (req) => {
      if (req.method !== "DELETE" || placed >= times) return undefined;
      placed += 1;
      const answer = asItIs(model(req));
      server.orders.push(aStop({ levelUsd: `0.0${placed}` }));
      return answer;
    };
    const cl = await doing(() => h.out.current.clear("stop-loss"));
    await flush();
    const standing = server.orders.filter(live).length;
    if (ok) check("S17b one placed in between is cancelled too, and only then is it cleared", cl.ok && cl.cancelled === 2 && standing === 0 && h.out.current.chart.length === 0, [cl, standing]);
    else check("S17b one that keeps coming back: NOT cleared, and its owner is told one is open", !cl.ok && cl.message === "One of these orders is still open. Try again in a moment." && standing === 1 && h.out.current.chart.length === 1 && log.filter((x) => x.method === "DELETE").length === 2, [cl, standing]);
    await h.unmount();
  }
  {
    // S17c: the cancel's answers are lost
    resetServer();
    server.orders.push(aStop());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => {
      if (req.method !== "DELETE") return undefined;
      model(req); // carried out, and nobody hears of it
      return "network";
    };
    const c = start(() => h.out.current.clear("stop-loss"));
    await flush();
    await advance(UNHEARD_MS - 1);
    check("S17c while nobody answers a cancel, nothing is said", !c.done);
    await advance(1);
    check("S17c the cancel was carried out and its answer lost: the list says none is left, so it is cleared", c.done && c.value?.ok === true && h.out.current.chart.length === 0, c.value);
    // and where the list cannot be read either
    server.orders.push(aStop());
    let listed = 0;
    server.intercept = (req) => (req.method === "DELETE" ? "network" : req.query.get("live") === "1" && (listed += 1) > 1 ? "network" : undefined);
    const c2 = start(() => h.out.current.clear("stop-loss"));
    await flush();
    await advance(RESEND_FOR_MS);
    check("S17c nothing answered, in two minutes for all of it: it is not said to be cleared, and its owner is told to try again", c2.done && c2.value?.ok === false && !c2.value.ok && c2.value.message === "Sigma didn't answer. Try again in a moment." && c2.value.unsure === true && c2.value.code === "UNANSWERED", c2.value);
    check("S17c …and the list is read again, to show what stands", paths().at(-1) === `GET /api/orders?chain=solana&address=${A.address}` && h.out.current.chart.length === 1, paths().slice(-3));
    await h.unmount();
  }
  {
    // S17d: what stands there is what nobody would say
    resetServer();
    server.orders.push(aStop());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (req.query.get("live") === "1" ? "network" : undefined);
    const c = start(() => h.out.current.clear("stop-loss"));
    await flush();
    await advance(RESEND_FOR_MS);
    check("S17d nothing was sent but the question: nothing was cancelled, and its owner is not left to wonder", c.done && c.value?.ok === false && !c.value.ok && c.value.code === "NETWORK" && c.value.unsure === undefined && !log.some((x) => x.method === "DELETE") && h.out.current.chart.length === 1, c.value);
    server.intercept = null;
    await h.unmount();
  }
  // ── A limit buy that carries its own take profit and stop ──
  const listed = `GET /api/orders?chain=solana&address=${A.address}`;
  /** A buy at 10 cents that carries both. */
  const carrying = (over: Partial<View> = {}) => mkOrder({ tpPct: 50, slPct: -20, ...over });
  /** ... that has filled: held, with both of its exits standing. */
  const aHeld = (over: Partial<View> = {}): View => {
    const o = carrying(over);
    server.orders.push(o);
    fillIt(o);
    return o;
  };
  const standing = () => server.orders.filter(live).map((o) => `${o.kind}${o.parentId ? ` of ${o.parentId}` : ""}`).join();
  {
    // E1: placed
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const bodyOf = async (draft: Parameters<SpotOrders["place"]>[0]) => {
      const from = log.length;
      const r = await doing(() => h.out.current.place(draft));
      const b = { ...(log.slice(from).find(isPlacing)?.body ?? {}) };
      delete b.idempotencyKey;
      delete b.asset;
      delete b.sentAt; // (K24)
      delete b.askedAt; // (K26)
      return [r.ok, JSON.stringify(b)].join();
    };
    const both = await bodyOf({ kind: "limit-buy", priceUsd: 0.1, usd: 100, pct: null, wallet: W, tpPct: 50, slPct: -20 });
    check("E1 a buy's two gains are sent with it", both === `true,${JSON.stringify({ kind: "limit-buy", levelUsd: 0.1, sizeUsd: 100, wallet: W, tpPct: 50, slPct: -20 })}`, both);
    const [order] = h.out.current.chart;
    check("E1 it is ONE order on the chart, with its two gains", h.out.current.chart.length === 1 && order.tpPct === 50 && order.slPct === -20 && order.filledAt === undefined, h.out.current.chart);
    const none = await bodyOf({ kind: "limit-buy", priceUsd: 0.1, usd: 100, pct: null, wallet: W, tpPct: null, slPct: null });
    check("E1 a gain that was not set is not sent at all", none === `true,${JSON.stringify({ kind: "limit-buy", levelUsd: 0.1, sizeUsd: 100, wallet: W })}`, none);
    const alone = await bodyOf({ kind: "limit-buy", priceUsd: 0.1, usd: 100, pct: null, wallet: W, slPct: -5 });
    check("E1 a stop alone is sent alone", alone === `true,${JSON.stringify({ kind: "limit-buy", levelUsd: 0.1, sizeUsd: 100, wallet: W, slPct: -5 })}`, alone);
    await h.unmount();
  }
  {
    // E2: it fills while the page is open, and is held
    resetServer();
    const buy = carrying();
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.onCheck = () => {
      server.onCheck = null;
      fillIt(buy);
    };
    await advance(10_000);
    const [order] = h.out.current.chart;
    check("E2 filled, it is still ONE order on the chart: a trade that is held, with its two gains", h.out.current.chart.length === 1 && order.id === buy.id && order.filledAt === nowMs && order.tpPct === 50 && order.slPct === -20, h.out.current.chart);
    check("E2 its two exits are orders in the list, which name it", h.out.current.orders.filter((o) => o.parentId === buy.id).map((o) => o.kind).sort().join() === "stop-loss,take-profit", h.out.current.orders.map((o) => o.id));
    const n = log.length;
    await advance(10_000);
    check("E2 and they are watched from this page like any other", paths(n).join() === "POST /api/orders/check" && h.out.current.chart.length === 1, paths(n));
    // One exit fills: the buy is over, and the look no longer holds it.
    const [tp, sl] = server.orders.filter((o) => o.parentId === buy.id);
    fillIt(tp, `sig:${SIG}`);
    sl.status = "cancelled";
    buy.held = false;
    await advance(10_000);
    check("E2 its take profit fills: nothing of it is left on the chart", h.out.current.chart.length === 0 && h.out.current.orders.length === 3, h.out.current.chart);
    await h.unmount();
  }
  {
    // E3: putting a held buy away
    resetServer();
    const buy = aHeld();
    const own = aStop({ levelUsd: "0.03" });
    server.orders.push(own);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const before = h.out.current.chart.length;
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (req.method === "DELETE") await gate.promise;
      return undefined;
    };
    const n = log.length;
    const c = start(() => h.out.current.putAway(buy.id));
    await flush();
    check("E3 a held buy stays on the chart until the server has answered", before === 2 && !c.done && h.out.current.chart.length === 2, h.out.current.chart);
    // The list behind the answer hangs: what the answer says is enough.
    server.intercept = (req) => (isRead(req) ? never : undefined);
    gate.resolve();
    await flush();
    check("E3 it is put away BY NAME, and with one request", c.value?.ok === true && paths(n).filter((x) => x.startsWith("DELETE")).join() === `DELETE /api/orders/${buy.id}?held=1`, paths(n));
    check("E3 its exits leave the chart with it, at once, and the asset's own stop stays", h.out.current.chart.map((o) => o.id).join() === own.id && standing() === "stop-loss", [h.out.current.chart, standing()]);
    await h.unmount();
  }
  {
    // E4: cancelled on this screen while it was filling on the server
    resetServer();
    const buy = carrying();
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    fillIt(buy);
    const n = log.length;
    const r = await doing(() => h.out.current.cancel(buy.id));
    await flush();
    check("E4 a cancel of a buy that has just filled is a cancel, and is told that it filled", !r.ok && r.code === "ALREADY_FILLED" && paths(n)[0] === `DELETE /api/orders/${buy.id}`, [r, paths(n)]);
    check("E4 its owner's stop on what was just bought is still there", standing() === `take-profit of ${buy.id},stop-loss of ${buy.id}` && h.out.current.chart.length === 1 && typeof h.out.current.chart[0].filledAt === "number", [standing(), h.out.current.chart]);
    // Shown as held by now, and cancelled once more: still a cancel, and its stop still stands.
    const m = log.length;
    const again = await doing(() => h.out.current.cancel(buy.id));
    await flush();
    check("E4 however it is shown, a cancel never puts a bought position's stop away", !again.ok && again.code === "ALREADY_FILLED" && paths(m)[0] === `DELETE /api/orders/${buy.id}` && standing() === `take-profit of ${buy.id},stop-loss of ${buy.id}`, [again, standing()]);
    const away = await doing(() => h.out.current.putAway(buy.id));
    check("E4 putting it away does", away.ok && standing() === "" && h.out.current.chart.length === 0, [away, standing()]);
    // And the other way about.
    const waiting = mkOrder();
    server.orders.push(waiting);
    await doing(() => h.out.current.refresh());
    const no = await doing(() => h.out.current.putAway(waiting.id));
    check("E4 an order that waits cannot be put away: it is not taken down by it", !no.ok && no.code === "NOT_HELD" && waiting.status === "open" && h.out.current.chart.length === 1, no);
    await h.unmount();
  }
  {
    // E4b: a cancel whose answer was lost, of a buy that fills before it is asked again
    resetServer();
    const buy = carrying();
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let tries = 0;
    server.intercept = (req) => {
      if (req.method !== "DELETE") return undefined;
      tries += 1;
      if (tries < 4) return "network";
      return undefined;
    };
    const n = log.length;
    const c = start(() => h.out.current.cancel(buy.id));
    await flush();
    fillIt(buy);
    await advance(60_000); // the page has read that it is held by now
    const asked = log.slice(n).filter((x) => x.method === "DELETE");
    check("E4b a cancel is the same request however often it is sent: the buy filled meanwhile, and its stop is not taken down with it", c.done && c.value?.ok === false && asked.length === 4 && asked.every((x) => !x.query.has("held")) && standing() === `take-profit of ${buy.id},stop-loss of ${buy.id}`, [c.value, paths(n), standing()]);
    await h.unmount();
  }
  {
    // E5: clearing the asset's own stop leaves a buy's
    resetServer();
    const buy = aHeld();
    const own = aStop({ levelUsd: "0.03" });
    server.orders.push(own);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const n = log.length;
    const r = await doing(() => h.out.current.clear("stop-loss"));
    check("E5 clearing a stop takes down the asset's own, and not the one a buy carries", r.ok && r.cancelled === 1 && paths(n).filter((x) => x.startsWith("DELETE")).join() === `DELETE /api/orders/${own.id}` && standing() === `take-profit of ${buy.id},stop-loss of ${buy.id}`, [r, standing()]);
    const none = await doing(() => h.out.current.clear("take-profit"));
    check("E5 with only a buy's own there is nothing to clear, and nothing is taken down", none.ok && none.cancelled === 0 && standing() === `take-profit of ${buy.id},stop-loss of ${buy.id}`, [none, standing()]);
    await h.unmount();
  }
  {
    // E6: orders are paused, and all its owner has is a buy that is held
    resetServer();
    server.system = { ...SYSTEM, placing: false, watching: false };
    const buy = aHeld({ tpPct: null, slPct: null });
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("E6 a held buy alone keeps the controls there, though nothing can be placed", h.out.current.available && !h.out.current.canPlace("limit-buy") && h.out.current.chart.length === 1, h.out.current);
    const n = log.length;
    const since = nowMs;
    await advance(180_000);
    check("E6 nothing of it is watched, so the page asks for the list only, once a minute", pacing(n, since) === "60,60,60", pacing(n, since));
    const r = await doing(() => h.out.current.putAway(buy.id));
    check("E6 put away, nothing is on offer any more", r.ok && !h.out.current.available && h.out.current.chart.length === 0, r);
    await h.unmount();
  }
  {
    // E7: looks, with another order live beside a held buy
    resetServer();
    const buy = aHeld({ tpPct: null, slPct: null });
    server.orders.push(mkOrder());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    await advance(30_000);
    check("E7 a look answers with the held buy as well: it stays on the chart", log.filter((r) => r.path === "/api/orders/check").length === 3 && h.out.current.chart.some((o) => o.id === buy.id) && h.out.current.chart.length === 2, h.out.current.chart);
    // Another tab puts it away.
    buy.held = false;
    const n = log.length;
    await advance(10_000);
    check("E7 put away in another tab, it leaves this one's chart at the next look, and the list is read to learn how", h.out.current.chart.length === 1 && paths(n).join() === `POST /api/orders/check,${listed}`, [h.out.current.chart, paths(n)]);
    await h.unmount();
  }
  {
    // E8: a fill is announced once
    resetServer();
    const buy = carrying();
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("E8 a waiting order is no news", h.out.current.justFilled.length === 0);
    fillIt(buy);
    await advance(10_000);
    check("E8 an order that has filled is news", h.out.current.justFilled.map((o) => o.id).join() === buy.id, h.out.current.justFilled);
    const same = h.out.current.justFilled;
    await advance(10_000);
    check("E8 until the page has shown it", h.out.current.justFilled.length === 1 && h.out.current.justFilled[0].id === same[0].id);
    await act(async () => {
      h.out.current.sawFill(buy.id);
      h.out.current.sawFill(buy.id);
      await settle();
    });
    check("E8 shown, it is news no more, at once", h.out.current.justFilled.length === 0);
    await h.unmount();
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    check("E8 nor to the next page of this browser, which shows it as held", h2.out.current.justFilled.length === 0 && h2.out.current.chart.length === 1, h2.out.current.justFilled);
    // Its take profit fills, with this page open and another tab too.
    const tp = server.orders.find((o) => o.parentId === buy.id && o.kind === "take-profit") as View;
    fillIt(tp, `sig:${SIG}`);
    await advance(10_000);
    check("E8 each fill is news of its own", h2.out.current.justFilled.map((o) => o.id).join() === tp.id, h2.out.current.justFilled);
    const KEY = "sigma:orders:fills-shown";
    check("E8 (what was shown is kept under the app's own prefix, which signing out sweeps)", kept.has(KEY) && [...kept.keys()].every((k) => k.startsWith("sigma:")), [...kept.keys()]);
    kept.set(KEY, JSON.stringify([...(JSON.parse(kept.get(KEY) ?? "[]") as string[]), tp.id]));
    await act(async () => {
      windowEvents.dispatch("storage");
      await settle();
    });
    check("E8 shown by another tab, it is not shown by this one", h2.out.current.justFilled.length === 0, h2.out.current.justFilled);
    // Another tab has shown one more, and this page has not heard of that yet: what it writes keeps it.
    kept.set(KEY, JSON.stringify([...(JSON.parse(kept.get(KEY) ?? "[]") as string[]), "shown-elsewhere"]));
    await act(async () => {
      h2.out.current.sawFill("shown-here");
      await settle();
    });
    check("E8 what this tab writes keeps what another has written", ["shown-elsewhere", "shown-here", tp.id, buy.id].every((id) => (JSON.parse(kept.get(KEY) ?? "[]") as string[]).includes(id)), kept.get(KEY));
    // "Back" brings this page back as it was: what others showed meanwhile is read again.
    const sl = mkOrder({ kind: "limit-sell", side: "sell", sizeUsd: null, sizePct: 25 });
    server.orders.push(sl);
    fillIt(sl, "sig:another");
    await doing(() => h2.out.current.refresh());
    const news = h2.out.current.justFilled.map((o) => o.id).join();
    kept.set(KEY, JSON.stringify([...(JSON.parse(kept.get(KEY) ?? "[]") as string[]), sl.id]));
    await act(async () => {
      windowEvents.dispatch("pageshow");
      await settle();
    });
    check("E8 nor by a page that 'back' has brought back", news === sl.id && h2.out.current.justFilled.length === 0, [news, h2.out.current.justFilled.map((o) => o.id)]);
    await h2.unmount();
  }
  {
    // E8b: it fills while its owner's phone is off, for the night
    resetServer();
    const buy = carrying();
    const never1 = mkOrder({ status: "filled", held: false, kind: "limit-sell", side: "sell" });
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("E8b (it is on screen as waiting, and noted as that)", h.out.current.chart.length === 1 && (kept.get("sigma:orders:stood") ?? "").includes(buy.id), kept.get("sigma:orders:stood"));
    await h.unmount();
    fillIt(buy);
    never1.fill = { ...never1.fill, filledAt: new Date(nowMs).toISOString(), ref: "sig:old" };
    server.orders.push(never1);
    await advance(10 * 3_600_000);
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    check("E8b ten hours later it is news all the same: this browser last showed it as waiting. One it never showed is not", h2.out.current.justFilled.map((o) => o.id).join() === buy.id, h2.out.current.justFilled.map((o) => o.id));
    await act(async () => {
      h2.out.current.sawFill(buy.id);
      await settle();
    });
    check("E8b shown once, that is all", h2.out.current.justFilled.length === 0 && !(kept.get("sigma:orders:stood") ?? "").includes(buy.id), kept.get("sigma:orders:stood"));
    await h2.unmount();
  }
  {
    // E9: old news, and what is no fill
    // (An answer says its server's time to the second: two seconds over the hour.)
    resetServer();
    const long = mkOrder({ status: "filled", held: true, fill: { startedAt: null, reported: false, ref: "sig:a", filledAt: new Date(nowMs - 3_602_000).toISOString(), tokens: null, usd: null, priceUsd: null } });
    const late = mkOrder({ status: "filled", held: true, fill: { startedAt: null, reported: false, ref: "sig:b", filledAt: new Date(nowMs - 3_570_000).toISOString(), tokens: null, usd: null, priceUsd: null } });
    const newer = mkOrder({ status: "filled", held: true, fill: { startedAt: null, reported: false, ref: "sig:c", filledAt: new Date(nowMs - 1_000).toISOString(), tokens: null, usd: null, priceUsd: null } });
    server.orders.push(long, late, newer, mkOrder({ status: "cancelled" }), mkOrder({ status: "failed" }), mkOrder({ status: "expired" }));
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("E9 the latest fill first, none from over an hour ago, and nothing that did not fill", h.out.current.justFilled.map((o) => o.id).join() === [newer.id, late.id].join(), h.out.current.justFilled.map((o) => o.id));
    await advance(60_000);
    check("E9 and after an hour it is news no more, shown or not", h.out.current.justFilled.map((o) => o.id).join() === newer.id, h.out.current.justFilled.map((o) => o.id));
    await h.unmount();
  }
  {
    // E10: a browser that keeps nothing
    resetServer();
    const store = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("blocked"); } });
    const buy = aHeld();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const news = h.out.current.justFilled.length;
    await act(async () => {
      h.out.current.sawFill(buy.id);
      await settle();
    });
    await advance(20_000);
    check("E10 where the browser keeps nothing, a fill shown is not shown again for as long as the page lives", news === 1 && h.out.current.justFilled.length === 0, [news, h.out.current.justFilled]);
    await h.unmount();
    Object.defineProperty(globalThis, "localStorage", store);
    // Junk where the list of them should be.
    kept.set("sigma:orders:fills-shown", '{"not":"a list"}');
    const next = aHeld();
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    check("E10 and what is not a list of fills there is no reason to hide one", h2.out.current.justFilled.some((o) => o.id === next.id), h2.out.current.justFilled);
    await h2.unmount();
  }
  {
    // E11: an exit that is ready is slid like any other order, for its tokens
    resetServer();
    const buy = aHeld();
    const sl = server.orders.find((o) => o.parentId === buy.id && o.kind === "stop-loss") as View;
    sl.status = "triggered";
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => {
      if (!isBegin(req)) return undefined;
      const res = model(req) as { status: number; json: { plan: Record<string, unknown> } };
      res.json.plan = { ...res.json.plan, sizing: { tokens: 1_000 } };
      return res;
    };
    const drawn = h.out.current.chart[0];
    check("E11 the chart has it on the buy it belongs to, by its own id, and that it is ready", h.out.current.chart.length === 1 && drawn.id === buy.id && JSON.stringify(drawn.held?.exits.map((e) => [e.id, e.kind, e.status])) === JSON.stringify([[server.orders.find((o) => o.kind === "take-profit")?.id, "take-profit", "open"], [sl.id, "stop-loss", "triggered"]]), drawn);
    // Every picture drawn from here on: never a buy with no stop, nor its stop beside it.
    const from = h.out.seen.length;
    const list = deferred<void>();
    let filled = false;
    server.onReport = (o, b) => {
      filled = true;
      fillIt(o, `sig:${String(b.txId)}`);
      buy.held = false;
      for (const e of server.orders) if (e.parentId === buy.id && e.id !== o.id) e.status = "cancelled";
    };
    const begin = server.intercept;
    server.intercept = async (req) => {
      if (isRead(req) && filled) await list.promise;
      return begin(req);
    };
    const counter = { calls: [] as unknown[][] };
    const r = await doing(() => h.out.current.fill(sl.id, tradeOf(sold, counter)));
    check("E11 a buy's own stop is slid from the page, and sells the tokens that buy brought in", r.status === "filled" && JSON.stringify(counter.calls) === JSON.stringify([["sell", { tokens: 1_000 }, { slippagePct: 20 }]]), [r, counter.calls]);
    const wrong = () => h.out.seen.slice(from).filter((v) => v.chart.some((o) => o.id !== buy.id || (o.tpPct === undefined) !== (o.slPct === undefined)));
    check("E11 until the list has come, the buy is drawn as it was: never beside its own stop, nor with one of the two gone", h.out.current.chart.length === 1 && wrong().length === 0, wrong().map((v) => v.chart));
    list.resolve();
    await flush();
    check("E11 …and then nothing of it is left", h.out.current.chart.length === 0 && wrong().length === 0, h.out.current.chart);
    await h.unmount();
  }
  {
    // E12: a limit buy that carries both is slid by hand, and the list behind it is slow
    resetServer();
    const buy = carrying({ status: "triggered" });
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const from = h.out.seen.length;
    const list = deferred<void>();
    let filled = false;
    server.onReport = (o, b) => {
      filled = true;
      fillIt(o, `sig:${String(b.txId)}`);
    };
    server.intercept = async (req) => {
      if (isRead(req) && filled) await list.promise;
      return undefined;
    };
    const bought = () => ({ status: "done", done: { side: "buy", usd: 100, id: SIG, diamonds: 3 } });
    const r = await doing(() => h.out.current.fill(buy.id, tradeOf(bought, { calls: [] })));
    const naked = () => h.out.seen.slice(from).filter((v) => v.chart.some((o) => typeof o.filledAt === "number" && (o.slPct === undefined || o.tpPct === undefined)));
    check("E12 bought: its owner is told at once, and it is not drawn as a position without its stop meanwhile", r.status === "filled" && h.out.current.chart.length === 1 && naked().length === 0, [r.status, h.out.current.chart]);
    list.resolve();
    await flush();
    const [order] = h.out.current.chart;
    check("E12 …the list has all three at once", h.out.current.chart.length === 1 && typeof order.filledAt === "number" && order.tpPct === 50 && order.slPct === -20 && order.held?.exits.length === 2 && naked().length === 0, h.out.current.chart);
    // Is what is drawn watched? A buy that is held is judged by its exits.
    await advance(10_000);
    check("E12 …and it is watched: by the look at its two exits, not at the buy, which waits for nothing", h.out.current.watched(order) && h.out.current.orders.filter((o) => o.parentId === buy.id).every((o) => h.out.current.watched(o)), h.out.current.orders.map((o) => [o.id, o.watch.lastPriceAt]));
    server.intercept = (req) => (isRead(req) ? "network" : undefined);
    await advance(300_000);
    check("E12 …until no look has priced them for a while", !h.out.current.watched(order));
    await h.unmount();
  }
  // ── S18–S20: the slide ──
  {
    resetServer();
    const sl = mkOrder({ kind: "stop-loss", side: "sell", sizeUsd: null, sizePct: 100, levelUsd: "0.05", status: "triggered" });
    server.orders.push(sl);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    const trade = tradeOf(() => ({ status: "done", done: { side: "sell", usd: 40, id: SIG, diamonds: 3 } }), counter);
    const n = log.length;
    const [r1, r2] = await doing(() => Promise.all([h.out.current.fill(sl.id, trade), h.out.current.fill(sl.id, trade)]));
    check("S18 two slides at once are one: one claim, one trade, one report", r1 === r2 && counter.calls.length === 1 && paths(n).filter((x) => x.endsWith("/fill")).length === 1 && paths(n).filter((x) => x.endsWith("/report")).length === 1, paths(n));
    check("S18 the server is told which wallet will sign", log.slice(n).filter(isBegin).map((x) => x.body?.wallet).join() === trade.wallet, log.slice(n).filter(isBegin).map((x) => x.body));
    check("S18 the engine was called as the plan says", JSON.stringify(counter.calls[0]) === JSON.stringify(["sell", { pct: 100 }, { slippagePct: 20 }]), counter.calls);
    const report = log.slice(n).find((x) => x.path.endsWith("/report"));
    check("S18 the report's body", JSON.stringify(report?.body) === JSON.stringify({ claimId: claims.get(sl.id), outcome: "sent", txId: SIG }), report?.body);
    check("S18 filled, on the server's word, and the list shows it", r1.status === "filled" && h.out.current.orders[0].status === "filled" && h.out.current.chart.length === 0, r1.status);
    check("S18 the list was read again afterwards", paths(n).at(-1) === `GET /api/orders?chain=solana&address=${A.address}`, paths(n));
    await h.unmount();
  }
  {
    // S18b: an engine that cannot say which wallet will sign
    resetServer();
    server.orders.push(aStop({ status: "triggered" }));
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    const r = await doing(() => h.out.current.fill(server.orders[0].id, { ...tradeOf(sold, counter), wallet: null } as Trade));
    const body = log.find(isBegin)?.body ?? {};
    check("S18b then none is named, and the slide is made", r.status === "filled" && counter.calls.length === 1 && Object.keys(body).join() === "claimId", body);
    await h.unmount();
  }
  // S18c: a plan the engine could not tell the size of, or that no order is for
  for (const [name, kind, sizing] of [
    ["two sizes", "limit-sell", { usd: 100, pct: 50 }],
    ["two sizes, one of them tokens", "stop-loss", { pct: 100, tokens: 1_000 }],
    ["no size", "stop-loss", {}],
    ["a size of nothing", "stop-loss", { pct: 0 }],
    ["more than all of it", "stop-loss", { pct: 101 }],
    ["a size in words", "stop-loss", { usd: "100" }],
    ["a buy of so many tokens", "limit-buy", { tokens: 1_000 }],
    ["a buy of a share", "limit-buy", { pct: 50 }],
  ] as const) {
    resetServer();
    server.orders.push(kind === "stop-loss" ? aStop({ status: "triggered" }) : mkOrder({ kind, side: kind === "limit-buy" ? "buy" : "sell", status: "triggered" }));
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => {
      if (!isBegin(req)) return undefined;
      const res = asItIs(model(req)) as { status: number; json: { plan: Record<string, unknown> } };
      res.json.plan.sizing = sizing;
      return res;
    };
    const counter = { calls: [] as unknown[][] };
    const f = start(() => h.out.current.fill(server.orders[0].id, tradeOf(sold, counter)));
    await flush();
    await advance(120_000);
    check(`S18c a plan with ${name} is no plan: nothing is traded, and the order is ready again`, f.done && f.value?.status === "refused" && counter.calls.length === 0 && (server.orders[0].status as string) === "triggered" && !owesReports(), [f.value, counter.calls, server.orders[0].status, owesReports()]);
    await h.unmount();
  }
  {
    // S19: the report gets no answer, and is sent again by the page
    resetServer();
    const sl = mkOrder({ kind: "stop-loss", side: "sell", sizeUsd: null, sizePct: 100, levelUsd: "0.05", status: "triggered" });
    server.orders.push(sl);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    const trade = tradeOf(() => ({ status: "done", done: { side: "sell", usd: 40, id: SIG, diamonds: 3 } }), counter);
    server.intercept = (req) => (req.path.endsWith("/report") ? "network" : undefined);
    const f = start(() => h.out.current.fill(sl.id, trade));
    await flush();
    await advance(500);
    await advance(1_500);
    await advance(4_000);
    const r = await doing(() => f.promise);
    check("S19 the report never got through: working, not recorded, NOT filled", r.status === "working" && !r.recorded && r.sent === "yes" && log.filter((x) => x.path.endsWith("/report")).length === 4, r.status);
    check("S19 the list shows the order as being filled, not as ready", h.out.current.orders[0].status === "filling", h.out.current.orders[0].status);
    server.intercept = null;
    const n = log.length;
    await advance(10_000);
    check("S19 ten seconds later the page sends the same report again by itself", reportsIn(n).length === 1 && JSON.stringify(reportsIn(n)[0].body) === JSON.stringify({ claimId: claims.get(sl.id), outcome: "sent", txId: SIG }), paths(n));
    check("S19 and the order is filled once the server has it", h.out.current.orders[0].status === "filled" && counter.calls.length === 1, h.out.current.orders[0].status);
    const m = log.length;
    await advance(60_000);
    check("S19 it is not sent a third time, and nothing is owed any more", reportsIn(m).length === 0 && !owesReports(), paths(m));
    await h.unmount();
  }
  {
    // S20: a stock's total, and a page that leaves without answering
    resetServer();
    const buy = mkOrder({ status: "triggered" });
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    const trade = tradeOf(() => ({ status: "priced", totalMicro: 100_700_000n }), counter);
    const r = await doing(() => h.out.current.fill(buy.id, trade));
    check("S20 a total to confirm; the order shows as being filled meanwhile", r.status === "confirm" && h.out.current.orders[0].status === "filling" && counter.calls.length === 1, r.status);
    const n = log.length;
    await h.unmount();
    await flush();
    const report = log.slice(n).find((x) => x.path.endsWith("/report"));
    check("S20 the page left: the server is told nothing was sent, and the engine bought nothing", JSON.stringify(report?.body) === JSON.stringify({ claimId: claims.get(buy.id), outcome: "nothing-sent", detail: "the total was not confirmed" }) && counter.calls.length === 1 && (server.orders[0].status as string) === "triggered", [report?.body, server.orders[0].status]);
    if (r.status === "confirm") {
      const late = await r.confirm();
      check("S20 confirming after that buys nothing", counter.calls.length === 1 && late.status === "ready-again", late.status);
    }
  }
  {
    // S20c: the page leaves while the total is still being read
    resetServer();
    const buy = mkOrder({ status: "triggered" });
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    const total = deferred<unknown>();
    const f = start(() => h.out.current.fill(buy.id, tradeOf(() => total.promise, counter)));
    await flush();
    await h.unmount();
    check("S20c while the total is being read nothing is said yet", reportsIn().length === 0 && (server.orders[0].status as string) === "filling");
    total.resolve({ status: "priced", totalMicro: 100_700_000n });
    await flush();
    check("S20c the total arrives with nobody left to confirm it: the order is let go at once, and nothing is bought", reportsIn().length === 1 && reportsIn()[0].body?.outcome === "nothing-sent" && (server.orders[0].status as string) === "triggered" && counter.calls.length === 1 && f.value?.status === "ready-again", [reportsIn().map((x) => x.body), server.orders[0].status, f.value?.status]);
  }
  {
    // S20d: the flow itself asks for the total, and the page leaves before the owner answers
    resetServer();
    const buy = mkOrder({ status: "triggered" });
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    const yes = deferred<boolean>();
    let asked = 0;
    const f = start(() =>
      h.out.current.fill(buy.id, tradeOf(() => ({ status: "priced", totalMicro: 100_700_000n }), counter), {
        confirmTotal: () => {
          asked += 1;
          return yes.promise;
        },
      })
    );
    await flush();
    check("S20d the owner is asked once, and nothing is bought meanwhile", asked === 1 && counter.calls.length === 1 && !f.done);
    await h.unmount();
    await flush();
    check("S20d the page left: that is a no, told at once", reportsIn().length === 1 && reportsIn()[0].body?.outcome === "nothing-sent" && (server.orders[0].status as string) === "triggered" && f.value?.status === "ready-again", [reportsIn().map((x) => x.body), f.value?.status]);
    yes.resolve(true);
    await flush();
    check("S20d a yes that comes after it buys nothing", counter.calls.length === 1);
  }
  {
    // S20e: what was asking the owner breaks
    resetServer();
    const buy = mkOrder({ status: "triggered" });
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    const r = await doing(() =>
      h.out.current.fill(buy.id, tradeOf(() => ({ status: "priced", totalMicro: 100_700_000n }), counter), {
        confirmTotal: () => {
          throw new Error("gone");
        },
      })
    );
    check("S20e a total nobody could be asked about is not bought", r.status === "ready-again" && counter.calls.length === 1 && reportsIn().length === 1 && reportsIn()[0].body?.outcome === "nothing-sent", [r.status, reportsIn().map((x) => x.body)]);
    await h.unmount();
  }
  {
    // S20b: confirm through the hook
    resetServer();
    const buy = mkOrder({ status: "triggered" });
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    let step = 0;
    const trade = tradeOf(() => ((step += 1) === 1 ? { status: "priced", totalMicro: 100_700_000n } : { status: "done", done: { side: "buy", usd: 100, id: SIG, diamonds: 1 } }), counter);
    const r = await doing(() => h.out.current.fill(buy.id, trade));
    if (r.status === "confirm") {
      const n = log.length;
      const done = await doing(() => r.confirm());
      check("S20b confirm: bought at the total, reported, filled, and the list read again", done.status === "filled" && JSON.stringify(counter.calls[1], (_k, x) => (typeof x === "bigint" ? `${x}n` : x)) === JSON.stringify(["buy", 100, { slippagePct: 20, confirmTotalMicro: "100700000n" }]) && h.out.current.orders[0].status === "filled" && paths(n).at(-1)?.startsWith("GET /api/orders?") === true, [done.status, paths(n)]);
    } else check("S20b priced gives a total", false, r.status);
    await h.unmount();
    const m = log.length;
    await flush();
    check("S20b leaving after the answer reports nothing more", !paths(m).some((x) => x.endsWith("/report")), paths(m));
  }
  // ── S21: switched off by the caller ──
  {
    resetServer();
    const h = mountSpot(A, { enabled: false });
    await h.mount();
    await flush();
    check("S21 not enabled: nothing asked, not available, not loading", log.length === 0 && !h.out.current.available && !h.out.current.loading);
    const r = await doing(() => h.out.current.place({ kind: "limit-buy", priceUsd: 1, usd: 5, pct: null, wallet: W }));
    check("S21 placing with no asset is refused here, and nothing is sent", r.ok === false && log.length === 0 && !r.ok && r.message === "Orders aren't available right now.", r);
    await h.set({ opts: { enabled: true } });
    await flush();
    check("S21 enabled: asked", log.length === 1 && h.out.current.available);
    await h.set({ asset: null });
    await flush();
    check("S21 no asset: nothing shown", !h.out.current.available && h.out.current.orders.length === 0 && !h.out.current.loading);
    await h.unmount();
  }
  check("no two reads were ever in flight at once", maxReadsInFlight <= 1, maxReadsInFlight);

  // ── Switched off: the list still answers, and says so ──
  {
    resetServer();
    server.system = { ...SYSTEM, placing: false, watching: false };
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("OFF placing off and nothing live: nothing is offered, and it is not an error", !h.out.current.available && !h.out.current.loading && h.out.current.error === null && h.out.current.system?.placing === false, h.out.current);
    const n = log.length;
    const since = nowMs;
    await advance(300_000);
    check("OFF …and the server is asked only once a minute", pacing(n, since) === "60,60,60,60,60", pacing(n, since));
    server.system = { ...SYSTEM };
    await advance(60_000);
    check("OFF …which is how the page learns that orders are back", h.out.current.available && h.out.current.canPlace("limit-buy"), h.out.current.system);
    await h.unmount();

    resetServer();
    server.system = { ...SYSTEM, placing: false, watching: false };
    const kept = mkOrder({ kind: "stop-loss", side: "sell", sizeUsd: null, sizePct: 100 });
    server.orders.push(kept);
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    check("OFF placing off but a live order of the owner's: it is shown, so it can be taken down", h2.out.current.available && h2.out.current.chart.length === 1 && h2.out.current.system?.placing === false);
    check("OFF …and it is NOT watched", h2.out.current.watched(h2.out.current.orders[0]) === false);
    await advance(10_000);
    check("OFF …still not watched after a look (the watcher is off)", h2.out.current.watched(h2.out.current.orders[0]) === false);
    server.intercept = (req) => (req.method === "POST" && req.path === "/api/orders" ? { status: 503, json: { error: "ORDERS_DISABLED", message: "Orders are paused right now. Nothing was placed." } } : undefined);
    const r = await doing(() => h2.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 10, pct: null, wallet: W }));
    check("OFF …placing is refused in the server's words, and the order shown stays", r.ok === false && !r.ok && r.message === "Orders are paused right now. Nothing was placed." && h2.out.current.available && h2.out.current.chart.length === 1, r);
    server.intercept = null;
    const c = await doing(() => h2.out.current.cancel(kept.id));
    check("OFF …cancelling works; then there is nothing live and nothing is offered", c.ok === true && !h2.out.current.available && h2.out.current.chart.length === 0, [c, h2.out.current.available]);
    await h2.unmount();
  }
  // ── Strict mode: every effect is run, undone and run again on mount ──
  {
    STRICT = true;
    resetServer();
    const waiting = mkOrder({ status: "triggered", kind: "stop-loss", side: "sell", sizeUsd: null, sizePct: 100 });
    server.orders.push(waiting);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("SM the list answers and the order shows", h.out.current.available && h.out.current.orders.length === 1 && !h.out.current.loading, [paths(), h.out.current.available]);
    check("SM the effect that was undone never reached the network: one request, not two", log.length === 1 && !log[0].aborted, log.map((r) => r.aborted));
    const n = log.length;
    await advance(10_000);
    check("SM one look per tick, not two", paths(n).join() === "POST /api/orders/check", paths(n));
    const r = await doing(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 10, pct: null, wallet: W }));
    check("SM placing works", r.ok === true && h.out.current.orders.length === 2);
    const counter = { calls: [] as unknown[][] };
    const res = await doing(() => h.out.current.fill(waiting.id, tradeOf(() => ({ status: "done", done: { side: "sell", usd: 5, id: SIG, diamonds: 1 } }), counter)));
    check("SM a slide fills once", res.status === "filled" && counter.calls.length === 1 && log.filter((x) => x.path.endsWith("/report")).length === 1);
    await h.unmount();
    const m = log.length;
    await advance(60_000);
    check("SM nothing after leaving", log.length === m, paths(m));
    STRICT = false;
  }
  check("in strict mode too: no two reads in flight at once", maxReadsInFlight <= 1, maxReadsInFlight);

  // ── One refused read is not believed ──
  for (const [name, res] of [["a session that could not be read", SIGNED_OUT], ["a server that could not say", NOT_READY], ["orders paused, as a read hears it", PAUSED]] as const) {
    resetServer();
    server.orders.push(aStop());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let n = 0;
    server.intercept = (req) => (isRead(req) && (n += 1) === 1 ? res : undefined);
    await advance(10_000);
    check(`R1 ${name}, once: the stop stays on the chart, with the reason said`, n === 1 && h.out.current.available && h.out.current.chart.length === 1 && h.out.current.error !== null, [n, h.out.current.available, h.out.current.chart.length, h.out.current.error]);
    await advance(20_000);
    check(`R1 ${name}: asked again by itself, and the reason goes with the answer`, n === 2 && h.out.current.error === null && h.out.current.chart.length === 1, [n, h.out.current.error]);
    // two refusals, an answer, two refusals, an answer …
    n = 0;
    const from = h.out.seen.length;
    server.intercept = (req) => (isRead(req) && (n += 1) % 3 !== 0 ? res : undefined);
    await advance(10 * 60_000);
    check(`R2 ${name}, never three times running: the stop never leaves the chart`, n > 6 && h.out.seen.slice(from).every((v) => v.available && v.chart.length === 1), [n, h.out.seen.slice(from).filter((v) => !v.available).length]);
    server.intercept = null;
    await advance(60_000);
    n = 0;
    server.intercept = (req) => (isRead(req) ? ((n += 1), res) : undefined);
    await advance(10_000);
    await advance(20_000);
    check(`R3 ${name}, twice running: still shown`, n === 2 && h.out.current.available && h.out.current.chart.length === 1, n);
    await advance(40_000);
    check(`R3 ${name}, three times running: believed, and nothing is shown that the server would not back`, n === 3 && !h.out.current.available && h.out.current.chart.length === 0 && h.out.current.error === null, [n, h.out.current.available]);
    const m = log.length;
    const since = nowMs;
    await advance(600_000);
    check(`R3 ${name}: and then it is asked ever more seldom`, pacing(m, since) === "5,120,240" || pacing(m, since) === "5,120,240,300", pacing(m, since));
    server.intercept = null;
    await advance(300_000);
    check(`R3 ${name}: once the server answers, the stop is back on the chart by itself`, h.out.current.available && h.out.current.chart.length === 1 && h.out.current.error === null, [h.out.current.available, h.out.current.chart.length]);
    await h.unmount();
  }
  {
    // nothing live, so little is asked on a timer; but a refusal is asked about again soon
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let n = 0;
    server.intercept = (req) => (isRead(req) && (n += 1) === 1 ? SIGNED_OUT : undefined);
    await act(async () => {
      setVisible(false);
      await settle();
    });
    await act(async () => {
      setVisible(true);
      await settle();
    });
    await flush();
    check("R4 back on screen, refused once, nothing live: still on offer", n === 1 && h.out.current.available && h.out.current.canPlace("limit-buy") && h.out.current.error === "Sign in to use orders.", [n, h.out.current.available, h.out.current.error]);
    await advance(10_000);
    check("R4 …and asked again by itself, which clears it", n === 2 && h.out.current.available && h.out.current.error === null, [n, h.out.current.error]);
    const m = log.length;
    const since = nowMs;
    await advance(120_000);
    check("R4 …and then it is quiet again", pacing(m, since) === "60,60", pacing(m, since));
    await h.unmount();
  }
  {
    // refused twice, then a list answers, then refused again
    resetServer();
    server.orders.push(aStop());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isRead(req) ? SIGNED_OUT : undefined);
    await advance(10_000);
    await advance(20_000);
    server.intercept = null;
    await doing(() => h.out.current.refresh());
    check("R5 refused twice, then a list is answered: the reason goes", h.out.current.available && h.out.current.error === null, h.out.current.error);
    let n = 0;
    server.intercept = (req) => (isRead(req) ? ((n += 1), SIGNED_OUT) : undefined);
    await advance(40_000);
    check("R5 …and the next refusal is the first again", n === 1 && h.out.current.available && h.out.current.chart.length === 1 && h.out.current.error !== null, [n, h.out.current.available, h.out.current.error]);
    await h.unmount();
  }
  // ── A new order is taken only where something is watching ──
  {
    resetServer();
    server.system = { ...SYSTEM, watching: false };
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("W1 placing is on and nothing is watching: no new order is offered, and that is not an error", !h.out.current.available && KINDS.every((k) => !h.out.current.canPlace(k as View["kind"])) && h.out.current.error === null, h.out.current.system);
    await h.unmount();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    check("W2 …the owner's ready order is shown all the same, and not as watched", h2.out.current.available && !h2.out.current.canPlace("stop-loss") && h2.out.current.chart.length === 1 && !h2.out.current.watched(h2.out.current.orders[0]));
    const counter = { calls: [] as unknown[][] };
    const r = await doing(() => h2.out.current.fill(ready.id, tradeOf(sold, counter)));
    check("W2 …and it can be slid", r.status === "filled" && counter.calls.length === 1, r.status);
    await h2.unmount();
  }
  // ── Nothing that hangs holds up anything else ──
  {
    resetServer();
    const tp = mkOrder({ kind: "take-profit", side: "sell", sizeUsd: null, sizePct: 100, levelUsd: "2" });
    const ready = mkOrder({ status: "triggered" });
    server.orders.push(tp, ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isRead(req) ? never : undefined);
    await advance(10_000); // a look is out, and nothing will ever come back
    const p = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 100, pct: null, wallet: W }));
    await flush();
    check("H1 a look that hangs does not hold a placement's answer", p.done && p.value?.ok === true && h.out.current.chart.length === 3, [p.done, h.out.current.chart.length]);
    const c = start(() => h.out.current.cancel(tp.id));
    await flush();
    check("H1 …nor a cancel's", c.done && c.value?.ok === true && !h.out.current.chart.some((o) => o.id === tp.id), c.value);
    const counter = { calls: [] as unknown[][] };
    const f = start(() => h.out.current.fill(ready.id, tradeOf(() => ({ status: "priced", totalMicro: 100_700_000n }), counter)));
    await flush();
    check("H1 …nor a stock's total", f.done && f.value?.status === "confirm", f.value?.status);
    if (f.value?.status === "confirm") {
      const total = f.value;
      const a = await doing(() => total.abandon());
      check("H1 …nor the answer to it", a.status === "ready-again", a.status);
    }
    await h.unmount();
  }
  {
    // a placement that hangs: each try has its own time, and all are one order
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isPlacing(req) ? never : undefined);
    const p = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 100, pct: null, wallet: W }));
    await flush();
    await advance(126_000);
    check("H2 a placement that hangs is tried for two minutes, half a minute each time", !p.done && log.filter(isPlacing).length === 4 && new Set(log.filter(isPlacing).map((x) => x.body?.idempotencyKey)).size === 1, log.filter(isPlacing).map((x) => x.at - T0));
    await advance(1_000);
    check("H2 …and then its owner is told to try again", p.done && p.value?.ok === false && !p.value.ok && p.value.message === "Sigma didn't answer. Try again in a moment.", p.value);
    await h.unmount();
    // a slide that hangs
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    server.intercept = (req) => (isBegin(req) ? never : undefined);
    const counter = { calls: [] as unknown[][] };
    const f = start(() => h2.out.current.fill(ready.id, tradeOf(sold, counter)));
    await flush();
    await advance(35_000);
    check("H3 a slide that hangs is let go after its time, once, and trades nothing", f.done && f.value?.status === "refused" && f.value.message === "Sigma didn't answer, so nothing was traded. Slide again in a moment." && log.filter(isBegin).length === 1 && counter.calls.length === 0, [f.value?.status, log.filter(isBegin).length]);
    server.intercept = null;
    await advance(120_000);
    check("H3 …and it is taken back until no copy of it can still arrive", reportsIn().length > 1 && reportsIn().every((x) => x.body?.outcome === "nothing-sent" && x.body.claimId === log.find(isBegin)?.body?.claimId) && !owesReports(), reportsIn().length);
    await h2.unmount();
  }
  {
    // a report that hangs, and a cancel that hangs
    resetServer();
    const ready = aStop({ status: "triggered" });
    const waiting = mkOrder();
    server.orders.push(ready, waiting);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let reportsOut = 0;
    let mostReportsOut = 0;
    server.intercept = (req) => {
      if (isReport(req)) {
        const stoppedBefore = log.filter((x) => isReport(x) && x.aborted).length;
        reportsOut = reportsIn().length - stoppedBefore;
        mostReportsOut = Math.max(mostReportsOut, reportsOut);
        return never;
      }
      return req.method === "DELETE" ? never : undefined;
    };
    const counter = { calls: [] as unknown[][] };
    const f = start(() => h.out.current.fill(ready.id, tradeOf(sold, counter)));
    await flush();
    await advance(34_999);
    const looks = log.filter((x) => x.path === "/api/orders/check").length;
    check("H4 while a report hangs, the orders go on being looked at", !f.done && looks >= 3, [f.done, looks]);
    await advance(1);
    check("H4 a report that hangs is let go after its time: what the browser knows is said, and the report stays owed", f.done && f.value?.status === "working" && !f.value.recorded && f.value.sent === "yes" && owesReports() && reportsIn().length === 1, [f.value?.status, reportsIn().length]);
    await advance(120_000);
    check("H4 …and it is sent again, one at a time, with the looks never held up", reportsIn().length > 1 && mostReportsOut === 1 && log.filter((x) => x.path === "/api/orders/check").length >= looks + 11, [reportsIn().length, mostReportsOut, log.filter((x) => x.path === "/api/orders/check").length]);
    const c = start(() => h.out.current.cancel(waiting.id));
    await flush();
    await advance(126_000);
    check("H5 a cancel that hangs is tried for two minutes, half a minute each time", !c.done && log.filter((x) => x.method === "DELETE").length === 4, log.filter((x) => x.method === "DELETE").length);
    await advance(1_000);
    check("H5 …and then its owner is told to try again, and the order is still shown", c.done && c.value?.ok === false && !c.value.ok && c.value.message === "Sigma didn't answer. Try again in a moment." && h.out.current.chart.some((o) => o.id === waiting.id), c.value);
    server.intercept = null;
    await advance(180_000);
    check("H4 once it gets through, the order is filled", (server.orders[0].status as string) === "filled" && counter.calls.length === 1 && !owesReports(), server.orders[0].status);
    check("a report may finish after its page is closed, and nothing else does", reportsIn().length > 0 && log.every((x) => x.keepalive === isReport(x)), log.filter((x) => x.keepalive !== isReport(x)).map((x) => x.path));
    await h.unmount();
  }
  {
    // a request the browser does not stop when it is told to
    resetServer();
    server.orders.push(mkOrder());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.deaf = true;
    let n = 0;
    server.intercept = (req) => (isRead(req) && (n += 1) === 1 ? never : undefined);
    await advance(10_000);
    const r = start(() => h.out.current.refresh());
    await advance(15_000);
    check("H6 a request that cannot even be stopped is let go after its time all the same", n >= 2 && r.done, [n, r.done]);
    await h.unmount();
  }
  {
    // the phone slept while a look was on its way: no timer ran, and the
    // answer it wakes to is an hour old
    resetServer();
    server.orders.push(mkOrder());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const gate = deferred<void>();
    let n = 0;
    server.intercept = async (req) => {
      if (!isRead(req) || (n += 1) > 1) return undefined;
      const answer = asItIs(model(req));
      await gate.promise;
      return answer;
    };
    await advance(10_000);
    nowMs += 3_600_000;
    server.orders[0].status = "cancelled";
    gate.resolve();
    await flush();
    check("H7 an answer an hour old is not taken for how things are now", n === 1 && /took too long/.test(h.out.current.error ?? ""), [n, h.out.current.error]);
    await advance(20_000);
    check("H7 …it is asked again, and the order that ended meanwhile is gone from the chart", h.out.current.chart.length === 0 && h.out.current.error === null, h.out.current.chart);
    await h.unmount();
  }
  // ── A placement whose first try got no answer ──
  for (const [name, res] of [
    ["signed out", SIGNED_OUT],
    ["told to slow down", { status: 429, json: { error: "RATE_LIMITED", retryAfterMs: 12_000 } }],
    ["stopped by a firewall", { status: 403, text: "<html>Forbidden</html>" }],
    ["told the server could not say", NOT_READY],
    ["told that it could not be read", { status: 400, json: { error: "INVALID_BODY", message: "That order couldn't be read. Nothing was placed." } }],
    ["told to come back in an hour", { status: 429, json: { error: "RATE_LIMITED", retryAfterMs: 3_600_000 } }],
  ] as const) {
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let posts = 0;
    server.intercept = (req) => {
      if (!isPlacing(req)) return undefined;
      posts += 1;
      if (posts > 1) return res as Res;
      model(req); // it is placed, and nobody hears of it
      return "network";
    };
    const p = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    await advance(600);
    const forAnHour = name === "told to come back in an hour";
    check(`K1 the second try is ${name}: nobody has looked for the first one, so nothing is said of it yet`, posts === 2 && p.done === forAnHour, [posts, p.value]);
    await advance(UNHEARD_MS);
    check(`K1 ${name} for two minutes: it is NOT said that nothing was placed`, p.done && p.value?.ok === false && !p.value.ok && p.value.unsure === true && p.value.code === "UNANSWERED" && p.value.message === "Sigma didn't answer. Try again in a moment." && (forAnHour ? posts === 2 : posts > 3), [posts, p.value]);
    await flush();
    check(`K1 ${name}: and the list is read, where the order is`, h.out.current.chart.length === 1 && server.orders.length === 1, paths());
    await h.unmount();
    if (forAnHour) continue;
    // For a moment only: the next try settles it.
    resetServer();
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    let n = 0;
    server.intercept = (req) => {
      if (!isPlacing(req)) return undefined;
      n += 1;
      if (n === 1) model(req);
      return n === 1 ? "network" : n === 2 ? (res as Res) : undefined;
    };
    const q = start(() => h2.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    await advance(15_000);
    check(`K1 ${name} for a moment: the next try says what became of it, and it is placed`, n === 3 && q.done && q.value?.ok === true && server.orders.length === 1, [n, q.value]);
    await h2.unmount();
  }
  for (const [name, res, message] of [
    ["paused", PAUSED, "Orders are paused right now. Nothing was placed."],
    ["the level", { status: 422, json: { error: "LEVEL_NOT_UNDER_PRICE", message: "Set it under today's price.", priceUsd: 0.12 } }, "Set it under today's price."],
    ["not on the launch's list", { status: 422, json: { error: "BUYERS_LIST", message: refusal("BUYERS_LIST").message } }, refusal("BUYERS_LIST").message],
  ] as const) {
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let posts = 0;
    server.intercept = (req) => (isPlacing(req) ? ((posts += 1) === 1 ? "network" : (res as Res)) : undefined);
    const from = nowMs;
    const p = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    await advance(600);
    const early = p.done;
    for (let s = 0; s < 58; s += 1) await advance(1_000);
    check(`K2 the second try is refused (${name}): the server may still be at work on the first, so nothing is said yet`, posts > 2 && !early && !p.done, [posts, p.value]);
    for (let s = 0; s < 3; s += 1) await advance(1_000);
    check(`K2 ... and once it cannot be, that refusal is said as it is (${name})`, p.done && p.value?.ok === false && !p.value.ok && p.value.message === message && p.value.unsure === undefined && nowMs - from <= LATE_ASK_MS + 2_000, [nowMs - from, p.value]);
    await h.unmount();
    // Nobody had to ask twice: said at once.
    resetServer();
    const h2 = mountSpot(A);
    await h2.mount();
    await flush();
    server.intercept = (req) => (isPlacing(req) ? (res as Res) : undefined);
    const at = log.length;
    const q = start(() => h2.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    check(`K2 the first try is refused (${name}): that is said at once`, q.done && q.value?.ok === false && !q.value.ok && q.value.message === message && log.slice(at).filter(isPlacing).length === 1, q.value);
    await h2.unmount();
  }
  {
    // The first try is lost, and the server is at work on it for four seconds more. What its owner is told is what
    // becomes of the order, and the stop that one takes the place of does not end behind a "not placed".
    for (const [name, no] of [
      ["the price could not be read", { status: 503, json: { error: "PRICE_UNAVAILABLE", message: "Live price unavailable. Try again in a moment." } }],
      ["it stood on the wrong side of the price", { status: 422, json: { error: "LEVEL_NOT_UNDER_PRICE", message: "Set it under today's price", priceUsd: 0.09 } }],
      ["too many", { status: 409, json: { error: "TOO_MANY_ORDERS", message: "You have 50 open orders." } }],
      ["something else was going on", { status: 409, json: { error: "BUSY", message: SLIDE_CHECKING } }],
    ] as const) {
      resetServer();
      server.orders.push(aStop({ levelUsd: "0.08" }));
      const h = mountSpot(A);
      await h.mount();
      await flush();
      let posts = 0;
      let done = false;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        posts += 1;
        if (posts === 1) setTimeout(() => void ((done = true), model(req)), 4_000);
        return posts === 1 ? "network" : done ? undefined : (no as Res);
      };
      const p = start(() => h.out.current.place({ kind: "stop-loss", priceUsd: 0.09, usd: null, pct: 100, wallet: W }));
      await flush();
      await advance(2_500);
      const early = p.done;
      for (let s = 0; s < 6; s += 1) await advance(1_000);
      const stops = server.orders.filter((o) => o.kind === "stop-loss").map((o) => `${o.levelUsd} ${o.status}`).join();
      check(`K10 the first try is carried out after the second was refused (${name}): it is said to be placed, and there is one`, !early && p.done && p.value?.ok === true && stops === "0.08 cancelled,0.09 open", [early, p.value, stops]);
      await h.unmount();
    }
    // What is wrong with the request itself was wrong with every try of it.
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    let posts = 0;
    server.intercept = (req) => (isPlacing(req) ? ((posts += 1) === 1 ? "network" : { status: 422, json: { error: "INVALID_SIZE", message: "Enter a size." } }) : undefined);
    const p = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 0, pct: null, wallet: W }));
    await flush();
    await advance(600);
    check("K10 a request the server cannot take is not asked again", posts === 2 && p.done && p.value?.ok === false && p.value.message === "Enter a size." && p.value.unsure === undefined, [posts, p.value]);
    await h.unmount();
  }
  // ── "Try again" is safe: the same order, placed again, is the same placement ──
  {
    const draft = { kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W, tpPct: 20, slPct: -10 } as const;
    const DAY = 86_400_000;
    /** When an order ends, in days after it was placed: thirty where nothing was said of it, and a stop never. */
    const daysOf = (o: View) => (o.expiresAt === null ? "none" : String(Math.round((Date.parse(o.expiresAt) - Date.parse(o.createdAt)) / DAY)));
    const keysOf = () => log.filter(isPlacing).map((x) => String(x.body?.idempotencyKey));
    /** One call of `place`, seen to its end. */
    const placing = async (h: ReturnType<typeof mountSpot>, d: Parameters<typeof h.out.current.place>[0]) => {
      const from = keysOf().length;
      const p = start(() => h.out.current.place(d));
      await flush();
      for (let s = 0; s < 150 && !p.done; s += 1) await advance(1_000);
      const r = await doing(() => p.promise);
      await flush();
      return { r, keys: [...new Set(keysOf().slice(from))] };
    };
    /** A page on which one placement got no answer: carried out all the same, or lost on the way. */
    const unheard = async (carriedOut: boolean, d: Parameters<SpotOrders["place"]>[0] = draft) => {
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      let tries = 0;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        tries += 1;
        if (carriedOut && tries === 1) model(req);
        return "network";
      };
      const first = await placing(h, d);
      server.intercept = null;
      return { h, first };
    };

    for (const carriedOut of [true, false]) {
      const { h, first } = await unheard(carriedOut);
      const again = await placing(h, draft);
      check(`K3 ${carriedOut ? "placed and not heard of" : "never placed"}, then asked for again: under the same key, and there is ONE order`, !first.r.ok && first.keys.length === 1 && again.r.ok && again.keys.length === 1 && again.keys[0] === first.keys[0] && server.orders.length === 1 && h.out.current.chart.length === 1, [first.keys, again.keys, server.orders.length]);
      const third = await placing(h, draft);
      check(`K3 ... and once it is placed, the same again is another order (${carriedOut})`, third.r.ok && third.keys[0] !== first.keys[0] && server.orders.length === 2, [third.keys, server.orders.length]);
      await h.unmount();
    }
    {
      // The chart has moved on between the two taps.
      const { h, first } = await unheard(true);
      const again = await placing(h, { ...draft, seenUsd: 0.13 });
      check("K3 the price on the chart is not what makes an order the same", again.r.ok && again.keys.length === 1 && again.keys[0] === first.keys[0] && server.orders.length === 1, [first.keys, again.keys, server.orders.length]);
      await h.unmount();
    }
    {
      // Something else about it is another order.
      const { h, first } = await unheard(true);
      for (const [name, d] of [
        ["level", { ...draft, priceUsd: 0.09 }],
        ["size", { ...draft, usd: 51 }],
        ["take profit", { ...draft, tpPct: 21 }],
        ["stop", { ...draft, slPct: null }],
        ["kind", { kind: "limit-sell", priceUsd: 0.1, usd: 50, pct: null, wallet: W }],
      ] as const) {
        const other = await placing(h, d);
        check(`K4 another ${name} is another order, under its own key`, other.r.ok && other.keys[0] !== first.keys[0], other.keys);
      }
      await h.unmount();
    }
    {
      // Its end date does not make it another order (a screen counts one from now), but it is kept as it was asked for
      // last: the one that was placed with another is taken down for one that has this.
      const month = nowMs + 30 * DAY;
      const terms = (o: View) => `${o.status} ${o.expiresAt === null ? "none" : Math.round((Date.parse(o.expiresAt) - month) / DAY)}`;
      const stop = { kind: "stop-loss" as const, priceUsd: 0.09, usd: null, pct: 100, wallet: W };
      const first = async (d: Parameters<ReturnType<typeof mountSpot>["out"]["current"]["place"]>[0] = { ...draft, expiresAt: month }, skewMs = 0) => {
        resetServer();
        server.skewMs = skewMs;
        const h = mountSpot(A);
        await h.mount();
        await flush();
        let tries = 0;
        server.intercept = (req) => {
          if (!isPlacing(req)) return undefined;
          if ((tries += 1) === 1) model(req);
          return "network";
        };
        const p = await placing(h, d);
        server.intercept = null;
        return { h, key: p.keys[0] };
      };
      // (Left out is the server's own, and not "whichever": an owner who takes the end date away asks for none.)
      for (const [name, d, asked, over, kept, posts] of [
        ["nothing else", draft, { expiresAt: month }, { expiresAt: month }, "open 0", 1],
        ["a date counted from now", draft, { expiresAt: month }, { expiresAt: month + 3 * 60_000 }, "open 0", 1],
        ["another end date", draft, { expiresAt: month }, { expiresAt: month - 29 * DAY }, "cancelled 0,open -29", 2],
        ["no end date of its own", draft, { expiresAt: month - 29 * DAY }, {}, "cancelled -29,open 0", 2],
        ["none said, as the first time", draft, {}, {}, "open 0", 1],
        ["a day's end date after none was said", draft, {}, { expiresAt: month - 29 * DAY }, "cancelled 0,open -29", 2],
        ["a stop's end date taken away", stop, { expiresAt: month - 29 * DAY }, {}, "cancelled -29,open none", 2],
        ["a stop's end date given", stop, {}, { expiresAt: month - 29 * DAY }, "cancelled none,open -29", 2],
        ["a stop as it was", stop, {}, {}, "open none", 1],
      ] as const) {
        const { h, key } = await first({ ...d, ...asked });
        const again = await placing(h, { ...d, ...over });
        const all = server.orders.map(terms).join();
        check(`K4 asked for again with ${name}: ONE order stands, on the terms asked for last`, again.r.ok && again.r.order.id === server.orders[server.orders.length - 1].id && all === kept && again.keys.length === posts && again.keys[0] === key && h.out.current.chart.length === 1, [again.keys, all, h.out.current.chart.length]);
        await h.unmount();
      }
      for (const skewMs of [-3_600_000, 3_600_000]) {
        // The usual end date is counted by the server's clock, whatever the phone's says.
        const { h } = await first(draft, skewMs);
        const again = await placing(h, draft);
        check(`K4 ... on a phone whose clock is an hour ${skewMs < 0 ? "ahead" : "behind"}, too`, again.r.ok && server.orders.length === 1 && again.keys.length === 1, [server.orders.map(terms), again.keys]);
        await h.unmount();
      }
      await rightTime();
      {
        // It cannot be replaced (it is being filled): nothing else is placed, and its owner is told why.
        const { h, key } = await first();
        server.orders[0].status = "filling";
        const again = await placing(h, { ...draft, expiresAt: month - 29 * DAY });
        check("K4 ... and one that cannot be replaced stays the only one", !again.r.ok && again.r.message === "This order is being filled right now." && again.keys[0] === key && server.orders.length === 1 && server.orders[0].status === "filling", [again.r, again.keys]);
        await h.unmount();
      }
    }
    {
      // It had been placed; its owner saw it in the list and took it down. Placing it again is a new order, not that one back.
      const { h, first } = await unheard(true);
      const there = h.out.current.chart[0];
      const down = await doing(() => h.out.current.cancel(there.id));
      await flush();
      const again = await placing(h, draft);
      check("K5 an order that ended since is not answered with: a new one is placed", down.ok && again.r.ok && again.r.order.id !== there.id && again.keys.length === 2 && again.keys[0] === first.keys[0] && server.orders.filter(live).length === 1 && h.out.current.chart.length === 1, [again.keys, server.orders.map((o) => o.status)]);
      await h.unmount();
    }
    {
      // Refused before anybody looked for the first one (asked too often): the key is kept. Refused by the service: it is not.
      const { h, first } = await unheard(true);
      server.intercept = (req) => (isPlacing(req) ? { status: 429, json: { error: "RATE_LIMITED", message: "Slow down." } } : undefined);
      const slow = await placing(h, draft);
      server.intercept = null;
      const again = await placing(h, draft);
      check("K6 told to slow down in between: still the same placement", !slow.r.ok && slow.keys[0] === first.keys[0] && again.r.ok && again.keys[0] === first.keys[0] && server.orders.length === 1, [slow, again.keys]);
      await h.unmount();
      const s = await unheard(true);
      let slowed = 0;
      server.intercept = (req) => (isPlacing(req) && (slowed += 1) < 3 ? { status: 429, json: { error: "RATE_LIMITED", message: "Slow down." } } : undefined);
      const found = await placing(s.h, draft);
      check("K6 ... which says nothing of the first one either: it is asked for again, and found", slowed === 3 && found.r.ok && found.r.order.id === server.orders[0].id && server.orders.length === 1, [slowed, found.r]);
      await s.h.unmount();
      const b = await unheard(false);
      server.intercept = (req) => (isPlacing(req) ? { status: 422, json: { error: "LEVEL_NOT_UNDER_PRICE", message: "Set it under today's price" } } : undefined);
      const asked = nowMs;
      const no = await placing(b.h, draft);
      const took = nowMs - asked;
      server.intercept = null;
      const later = await placing(b.h, draft);
      check("K6 refused on its merits in between: that settles it, once the last of the first tries cannot be at work any more, and the next is a new placement", !no.r.ok && no.r.message === "Set it under today's price" && took > LATE_ASK_MS - 5_000 && took <= LATE_ASK_MS + 2_000 && no.keys[0] === b.first.keys[0] && later.r.ok && later.keys[0] !== b.first.keys[0] && server.orders.length === 1, [took, no.keys, later.keys]);
      await b.h.unmount();
      // The same, two minutes later: at once.
      const c = await unheard(false);
      await advance(120_000);
      server.intercept = (req) => (isPlacing(req) ? { status: 422, json: { error: "LEVEL_NOT_UNDER_PRICE", message: "Set it under today's price" } } : undefined);
      const from = log.length;
      const soon = start(() => c.h.out.current.place(draft));
      await flush();
      check("K6 ... and at once where that was over before it was asked for again", soon.done && soon.value?.ok === false && log.slice(from).filter(isPlacing).length === 1, soon.value);
      await c.h.unmount();
    }
    {
      // Refused for as long as the two minutes last, the last lost try being too late in them to be over: not known, and
      // the key is kept, so that the next tap still finds out.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      let lost = true;
      let slow: Req | null = null;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        if (lost) slow = req;
        return lost ? "network" : { status: 503, json: { error: "PRICE_UNAVAILABLE", message: "Live price unavailable. Try again in a moment." } };
      };
      const p = start(() => h.out.current.place(draft));
      await flush();
      for (let s = 0; s < 100; s += 1) await advance(1_000);
      lost = false;
      for (let s = 0; s < 25; s += 1) await advance(1_000);
      check("K11 refused, with a try lost less than a minute before: it is not said that nothing was placed", p.done && p.value?.ok === false && p.value.unsure === true && p.value.code === "UNANSWERED", p.value);
      const again = start(() => h.out.current.place(draft));
      await flush();
      await advance(1_000);
      const early = again.done;
      model(slow as unknown as Req); // carried out after all
      server.intercept = null;
      for (let s = 0; s < 10; s += 1) await advance(1_000);
      check("K11 ... its owner tries again and is refused at first: still the same placement, and what becomes of it is what is said", !early && again.done && again.value?.ok === true && server.orders.length === 1 && new Set(keysOf()).size === 1, [early, again.value, server.orders.length, [...new Set(keysOf())]]);
      await h.unmount();
    }
    const NOT_UNDER: Res = { status: 422, json: { error: "LEVEL_NOT_UNDER_PRICE", message: "Set it under today's price" } };
    {
      // What counts is when it was ASKED: this answer comes after that minute, to a question from before its end, and the
      // first try was carried out in between. (It could not say when it was sent. The server drops one that does.)
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const from = nowMs;
      let slowOnes = 0;
      server.intercept = async (req) => {
        if (!isPlacing(req)) return undefined;
        if (nowMs === from) {
          setTimeout(() => void model({ ...req, body: { ...req.body, sentAt: null } }), LATE_ASK_MS - 100);
          return "network";
        }
        if (server.orders.length > 0) return undefined;
        if (nowMs - from >= LATE_ASK_MS - 2_000) {
          slowOnes += 1;
          await new Promise<void>((r) => void setTimeout(r, 5_000));
        }
        return NOT_UNDER;
      };
      const p = start(() => h.out.current.place(draft));
      await flush();
      for (let s = 0; s < 70; s += 1) await advance(1_000);
      check("K12 refused in answer to a question from before that minute was over: it is asked once more, and is there", slowOnes === 1 && p.done && p.value?.ok === true && server.orders.length === 1 && new Set(keysOf()).size === 1, [slowOnes, p.value, server.orders.length]);
      await h.unmount();
    }
    for (const carriedOut of [true, false]) {
      // The phone sets its clock back an hour between the two: how much of that minute is over cannot be told.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      let slow: Req | null = null;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        slow = req;
        return "network";
      };
      await placing(h, draft);
      setClock(-3_600_000);
      server.intercept = (req) => (isPlacing(req) && server.orders.length === 0 ? NOT_UNDER : undefined);
      const asked = nowMs;
      const again = start(() => h.out.current.place(draft));
      await flush();
      await advance(1_000);
      const early = again.done;
      if (carriedOut) model(slow as unknown as Req);
      for (let s = 0; s < 150 && !again.done; s += 1) await advance(1_000);
      const took = nowMs - asked;
      check(`K12 a clock set back since the last try was lost: all of that minute is waited for${carriedOut ? ", and it is there" : ", and no more"}`, !early && again.done && (carriedOut ? again.value?.ok === true && server.orders.length === 1 : again.value?.ok === false && again.value.message === "Set it under today's price" && again.value.unsure === undefined && took >= LATE_ASK_MS && took <= LATE_ASK_MS + 2_000), [early, again.value, took]);
      setClock(3_600_000);
      await h.unmount();
    }
    {
      // Refused too soon to count, and the phone is asleep until its two minutes are over: nobody knows, and the key is kept.
      const { h, first } = await unheard(false);
      server.intercept = (req) => (isPlacing(req) ? NOT_UNDER : undefined);
      const p = start(() => h.out.current.place(draft));
      await flush();
      await advance(100);
      const early = p.done;
      nowMs += RESEND_FOR_MS;
      await advance(10_000);
      server.intercept = null;
      const again = await placing(h, draft);
      check("K12 refused too soon to count, and then out of time: it is not said that nothing was placed, and the next is still the same one", !early && p.done && p.value?.ok === false && p.value.unsure === true && p.value.code === "UNANSWERED" && again.r.ok && again.keys[0] === first.keys[0] && server.orders.length === 1, [early, p.value, again.keys]);
      await h.unmount();
    }
    for (const anotherFirst of [false, true]) {
      // Asleep for eleven minutes with a try on its way, and tapped as it wakes (or once another order has been placed
      // first): that try is not over.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const gate = deferred<void>();
      let tries = 0;
      server.intercept = async (req) => {
        if (!isPlacing(req) || (tries += 1) > 1) return undefined;
        model(req);
        await gate.promise;
        return "network";
      };
      const one = start(() => h.out.current.place(draft));
      await flush();
      nowMs += spot.PLACE_AGAIN_MS + 60_000;
      const another = anotherFirst ? start(() => h.out.current.place({ ...draft, priceUsd: 0.05 })) : null;
      const two = start(() => h.out.current.place(draft));
      await flush();
      const early = one.done || two.done;
      gate.resolve();
      await flush();
      const mine = () => server.orders.filter((o) => o.levelUsd === "0.1").length;
      const keys = () => new Set(log.filter((r) => isPlacing(r) && r.body?.levelUsd === 0.1).map((r) => r.body?.idempotencyKey)).size;
      check(`K12 asleep for eleven minutes with a try on its way, and tapped as it wakes${anotherFirst ? ", another order first" : ""}: that tap is about now, is asked for now, and there is ONE order`, !early && one.done && one.value?.ok === false && one.value.unsure === true && two.done && two.value?.ok === true && keys() === 1 && mine() === 1 && (another === null || another.value?.ok === true), [early, one.value, two.value, keysOf(), server.orders.length]);
      await h.unmount();
    }
    {
      // Two taps, and then asleep for three minutes: neither is about now any more, and that nothing was placed is not known.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const gate = deferred<void>();
      let tries = 0;
      server.intercept = async (req) => {
        if (!isPlacing(req) || (tries += 1) > 1) return undefined;
        model(req);
        await gate.promise;
        return "network";
      };
      const taps = [start(() => h.out.current.place(draft)), start(() => h.out.current.place(draft))];
      await flush();
      nowMs += 3 * 60_000;
      gate.resolve();
      await flush();
      await advance(10_000);
      check("K12 tapped twice, and then asleep for three minutes: nothing goes out when it wakes, and neither is told that nothing was placed", tries === 1 && taps.every((p) => p.done && p.value?.ok === false && p.value.unsure === true && p.value.code === "UNANSWERED"), [tries, taps.map((p) => p.value)]);
      const again = await placing(h, draft);
      check("K12 ... and the next tap finds the one that was", again.r.ok && server.orders.length === 1 && new Set(keysOf()).size === 1, [again.r, server.orders.length]);
      await h.unmount();
    }
    for (const taps of [1, 2]) {
      // Carried out, and then asleep for eleven minutes before the answer: its owner is told to try again only now, and the
      // ten minutes in which that is the same placement begin now.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const gate = deferred<void>();
      let tries = 0;
      server.intercept = async (req) => {
        if (!isPlacing(req) || (tries += 1) > 1) return undefined;
        model(req);
        await gate.promise;
        return "network";
      };
      const told = Array.from({ length: taps }, () => start(() => h.out.current.place(draft)));
      await flush();
      nowMs += spot.PLACE_AGAIN_MS + 60_000;
      gate.resolve();
      await flush();
      await advance(5_000);
      const often = taps === 1 ? "once" : "twice";
      check(`K12 tapped ${often}, and asleep for eleven minutes before the answer: nothing goes out when it wakes, and it is not said that nothing was placed`, tries === 1 && told.every((p) => p.done && p.value?.ok === false && p.value.unsure === true && p.value.code === "UNANSWERED"), [tries, told.map((p) => p.value)]);
      const again = await placing(h, draft);
      check(`K12 ... tried again a moment later, there is ONE (tapped ${often})`, again.r.ok && server.orders.length === 1 && new Set(keysOf()).size === 1, [again.r, server.orders.length, keysOf()]);
      await h.unmount();
    }
    const NO_SUCH_DATE = "That end date can't be used for an order.";
    const BAD_DATE: Res = { status: 400, json: { error: "INVALID_EXPIRY", message: NO_SUCH_DATE } };
    /** A date that no order can have: long over. */
    const LONG_AGO = 1;
    /** Has the server placed an order under this request's key? Then it says so, whatever else is in the request. */
    const known = (req: Req) => server.keys.has(String(req.body?.idempotencyKey));
    for (const carriedOut of [true, false]) {
      // Nobody answered, and its last try is still at work. The next tap has an end date no order can have, which says
      // nothing of the first one's.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      let late: Req | null = null;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        late = req;
        return "network";
      };
      await placing(h, draft);
      const asked = nowMs;
      server.intercept = (req) => (isPlacing(req) && req.body?.expiresAt === LONG_AGO && !known(req) ? BAD_DATE : undefined);
      const bad = start(() => h.out.current.place({ ...draft, expiresAt: LONG_AGO }));
      await flush();
      for (let s = 0; s < 20; s += 1) await advance(1_000);
      const early = bad.done;
      if (carriedOut) model(late as unknown as Req);
      for (let s = 0; s < 100 && !bad.done; s += 1) await advance(1_000);
      const took = nowMs - asked;
      const which = carriedOut ? "is placed after all" : "never was";
      check(`K12 an end date no order can have, with an earlier try still at work that ${which}: told so, once that one is known of`, !early && bad.done && took <= LATE_ASK_MS + 2_000 && bad.value?.ok === false && bad.value.code === "INVALID_EXPIRY" && !bad.value.unsure, [early, took, bad.value]);
      const again = await placing(h, draft);
      check(`K12 ... and the usual one after that: there is ONE (the first ${which})`, again.r.ok && server.orders.filter(live).length === 1 && server.orders.length === 1, [again.r, server.orders.length, keysOf()]);
      await h.unmount();
    }
    {
      // An end date that was far enough ahead for the first try, which is still at work, and is not for the next.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      let late: Req | null = null;
      server.intercept = (req) => {
        if (!isPlacing(req) || known(req)) return undefined;
        if (late === null) {
          late = req;
          return "network";
        }
        return { status: 400, json: { error: "INVALID_EXPIRY", message: "That end date can't be used for an order." } };
      };
      const p = start(() => h.out.current.place({ ...draft, expiresAt: nowMs + 61_000 }));
      await flush();
      for (let s = 0; s < 10; s += 1) await advance(1_000);
      const early = p.done;
      model(late as unknown as Req);
      for (let s = 0; s < 60 && !p.done; s += 1) await advance(1_000);
      check("K12 an end date that is too near by the second try, and the first is still at work: it is there, and said to be", !early && p.value?.ok === true && server.orders.length === 1, [early, p.value]);
      await h.unmount();
    }
    {
      // Two taps, the first with an end date no order can have: what is wrong with that one is not said of the other.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      server.intercept = (req) => (isPlacing(req) && req.body?.expiresAt === LONG_AGO ? BAD_DATE : undefined);
      const taps = [start(() => h.out.current.place({ ...draft, expiresAt: LONG_AGO })), start(() => h.out.current.place(draft))];
      await flush();
      await advance(1_000);
      check("K12 what is wrong with one tap's own terms is not said of the next one's", taps[0].value?.ok === false && taps[0].value.code === "INVALID_EXPIRY" && taps[1].value?.ok === true && server.orders.length === 1, taps.map((p) => p.value));
      await h.unmount();
    }
    /** The same order, for a week. */
    const shorter = { ...draft, expiresAt: nowMs + 7 * DAY };
    const standing = () => server.orders.filter(live).map((o) => `${o.id} ${daysOf(o)}`);
    const toldOf = (p: { value: Awaited<ReturnType<ReturnType<typeof mountSpot>["out"]["current"]["place"]>> | undefined }) => (p.value?.ok ? `${p.value.order.id} ${daysOf(p.value.order)}` : `no: ${p.value?.message}`);
    {
      // Placed and not heard of, and asked for on other terms with a double tap: one of the two does what that takes, for both.
      const { h } = await unheard(true);
      const taps = [start(() => h.out.current.place(shorter)), start(() => h.out.current.place(shorter))];
      await flush();
      for (let s = 0; s < 10; s += 1) await advance(1_000);
      check("K13 asked for again on other terms, and tapped twice: ONE order stands, on those terms, and both are told of it", standing().length === 1 && standing()[0].endsWith(" 7") && taps.every((p) => toldOf(p) === standing()[0]), [standing(), taps.map(toldOf)]);
      await h.unmount();
    }
    for (const lost of [false, true]) {
      // The first is still on its way, and two taps on other terms come behind it.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const gate = deferred<void>();
      let tries = 0;
      server.intercept = async (req) => {
        if (!isPlacing(req) || (tries += 1) > 1) return undefined;
        const said = model(req);
        await gate.promise;
        return lost ? "network" : said;
      };
      const taps = [start(() => h.out.current.place(draft))];
      await flush();
      taps.push(start(() => h.out.current.place(shorter)), start(() => h.out.current.place(shorter)));
      await flush();
      gate.resolve();
      await flush();
      for (let s = 0; s < 10; s += 1) await advance(1_000);
      check(`K13 two taps on other terms behind one that is on its way${lost ? ", and lost" : ""}: ONE order stands, on the terms asked for last, and they are told of it`, standing().length === 1 && standing()[0].endsWith(" 7") && taps[0].value?.ok === true && taps.slice(1).every((p) => toldOf(p) === standing()[0]), [standing(), taps.map(toldOf)]);
      await h.unmount();
    }
    /** Is this the request that puts one in the place of another? */
    const isInstead = (req: Req) => isPlacing(req) && req.body?.replaces != null;
    const PRICE_THERE: Res = { status: 422, json: { error: "LEVEL_NOT_UNDER_PRICE", message: "Set it under today's price" } };
    for (const carriedOut of [false, true]) {
      // Two minutes for all of its steps: the server is away, but for one answer a minute and a half in.
      const { h, first } = await unheard(true);
      const from = nowMs;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        if (req.body?.idempotencyKey === first.keys[0]) return nowMs - from >= 80_000 ? undefined : "network";
        if (carriedOut) model(req);
        return "network";
      };
      const p = start(() => h.out.current.place(shorter));
      await flush();
      for (let s = 0; s < 300 && !p.done; s += 1) await advance(1_000);
      const took = nowMs - from;
      const name = carriedOut ? "the new one is placed, and nobody hears of it" : "the new one is not placed";
      check(`K14 nobody answers, and ${name}: over after two minutes from the tap, and not from that step`, p.done && took <= RESEND_FOR_MS + 2_000 && p.value?.ok === false && p.value.unsure === true && p.value.code === "UNANSWERED", [took, p.value]);
      check(`K14 ... ONE stands (${name})`, standing().length === 1 && standing()[0].endsWith(carriedOut ? " 7" : " 30"), standing());
      server.intercept = null;
      const again = await placing(h, shorter);
      check(`K14 ... and tried again, there is ONE, on the terms asked for last (${name})`, again.r.ok && standing().length === 1 && standing()[0] === `${again.r.order.id} 7`, [standing(), again.r]);
      await h.unmount();
    }
    {
      // A tap on other terms behind one that is placed, and nobody answers when it is to take that one's place: that one
      // stands, and the next tap still knows it for the same.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const gate = deferred<void>();
      server.intercept = async (req) => {
        if (isInstead(req)) return "network";
        if (isPlacing(req)) await gate.promise;
        return undefined;
      };
      const taps = [start(() => h.out.current.place(draft)), start(() => h.out.current.place(shorter))];
      await flush();
      gate.resolve();
      await flush();
      for (let s = 0; s < 130 && !taps[1].done; s += 1) await advance(1_000);
      const between = standing();
      server.intercept = null;
      const again = await placing(h, shorter);
      check("K15 a tap on other terms, and nobody answers it: the one that stands does so still, the next tap replaces it, and there is ONE", taps[0].value?.ok === true && taps[1].value?.ok === false && taps[1].value.unsure === true && between.length === 1 && between[0].endsWith(" 30") && again.r.ok && standing().length === 1 && standing()[0] === `${again.r.order.id} 7`, [between, standing(), again.r]);
      await h.unmount();
    }
    for (const kind of ["limit-buy", "stop-loss"] as const) {
      // Three taps at once after one that was placed unheard: the first wants other terms, and is refused, for the price has
      // just come to the level. The one that stands is untouched. The second would have it as it is, and is told of it.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const asIs = kind === "limit-buy" ? draft : { kind, priceUsd: 0.09, usd: null, pct: 100, wallet: W };
      const other = { ...asIs, expiresAt: nowMs + 7 * DAY };
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        model(req);
        return "network";
      };
      await placing(h, asIs);
      const was = standing();
      const from = log.length;
      server.intercept = (req) => (isPlacing(req) && !server.keys.has(String(req.body?.idempotencyKey)) ? PRICE_THERE : undefined);
      const taps = [other, asIs, other].map((d) => start(() => h.out.current.place(d)));
      await flush();
      await advance(1_000);
      check(`K17 the price has come to a ${kind}'s level as its terms are changed: whoever wants others is told so, and whoever wants it as it is, that it stands`, was.length === 1 && standing().join() === was.join() && toldOf(taps[0]) === "no: Set it under today's price" && toldOf(taps[1]) === was[0] && toldOf(taps[2]) === "no: Set it under today's price", [was, standing(), taps.map(toldOf)]);
      check(`K17 ... and it was never taken down (${kind})`, log.slice(from).every((r) => r.method !== "DELETE"), paths());
      server.intercept = null;
      const again = await placing(h, other);
      check(`K17 ... tried again, there is ONE, on the terms asked for last (${kind})`, again.r.ok && standing().length === 1 && standing()[0] === `${again.r.order.id} 7`, [standing(), again.r]);
      await h.unmount();
    }
    {
      // Refused so, and the next tap hears only that it is to slow down: that says nothing of the one that stands, which is
      // still the one the tap after it finds.
      const { h } = await unheard(true);
      server.intercept = (req) => (isInstead(req) ? PRICE_THERE : undefined);
      const no = await placing(h, shorter);
      let slowed = 0;
      server.intercept = (req) => (isPlacing(req) && (slowed += 1) < 3 ? { status: 429, json: { error: "RATE_LIMITED", message: "Slow down." } } : undefined);
      const found = await placing(h, draft);
      check("K17 ... and told to slow down in between: it is asked for again, and is there", !no.r.ok && slowed === 3 && found.r.ok && standing().length === 1 && standing()[0] === `${found.r.order.id} 30`, [no.r, slowed, found.r, standing()]);
      await h.unmount();
    }
    {
      // The same where nothing was ever lost: the first of two taps is answered at once, and the other terms of the second are
      // refused.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      server.intercept = (req) => (isInstead(req) ? PRICE_THERE : undefined);
      const [one, two] = [draft, shorter].map((d) => start(() => h.out.current.place(d)));
      await flush();
      await advance(1_000);
      const was = standing();
      let slowed = 0;
      server.intercept = (req) => (isPlacing(req) && (slowed += 1) < 3 ? { status: 429, json: { error: "RATE_LIMITED", message: "Slow down." } } : undefined);
      const found = await placing(h, draft);
      check("K17 ... nor is it the last word on one whose answer came at once", one.value?.ok === true && two.value?.ok === false && was.length === 1 && slowed === 3 && found.r.ok && standing().join() === was.join(), [one, two, slowed, found.r, standing()]);
      await h.unmount();
    }
    for (const [why, ready] of [
      ["is told to slow down", null],
      ["has no time left to go out", 119_000],
    ] as const) {
      // A change that was never carried out is not what the next tap asks for: that one wants the order as it stands.
      const { h } = await unheard(true);
      const was = standing();
      const from = nowMs;
      const gate = deferred<void>();
      server.intercept = async (req) => {
        if (isInstead(req)) return { status: 429, json: { error: "RATE_LIMITED", message: "Slow down." } };
        if (!isPlacing(req) || ready === null) return undefined;
        if (nowMs - from < ready) return "network";
        await gate.promise;
        return undefined;
      };
      const no = start(() => h.out.current.place(shorter));
      await flush();
      for (let s = 0; ready !== null && s < 121; s += 1) await advance(1_000);
      gate.resolve();
      await flush();
      const went = log.filter(isInstead).length;
      server.intercept = (req) => (isInstead(req) ? PRICE_THERE : undefined);
      const found = await placing(h, draft);
      check(`K17 a change that ${why}: the next tap, which wants the order as it stands, is told that it stands`, no.done && no.value?.ok === false && went === (ready === null ? 1 : 0) && found.r.ok && log.filter(isInstead).length === went && standing().join() === was.join(), [no.value, went, found.r, standing(), was]);
      await h.unmount();
    }
    for (const dates of [
      [7, 14, 7],
      [7, 14, 7, 14, 14],
    ]) {
      // One draft, and its owner changes their mind while the first is on its way: the last word is the last tap's.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const gate = deferred<void>();
      let tries = 0;
      server.intercept = async (req) => {
        if (!isPlacing(req) || (tries += 1) > 1) return undefined;
        const said = model(req);
        await gate.promise;
        return said;
      };
      const taps = dates.map((days) => start(() => h.out.current.place({ ...draft, expiresAt: nowMs + days * DAY })));
      await flush();
      gate.resolve();
      await flush();
      await advance(1_000);
      const last = dates[dates.length - 1];
      check(`K17 tapped for ${dates.join(", ")} days, all in one moment: ONE stands, on the terms of the last tap, and each is told of one on its own`, standing().length === 1 && standing()[0].endsWith(` ${last}`) && toldOf(taps[taps.length - 1]) === standing()[0] && taps.every((p, i) => toldOf(p).endsWith(` ${dates[i]}`)), [standing(), taps.map(toldOf)]);
      await h.unmount();
    }
    for (const [what, wants] of [
      ["wants the order as it stands", {}],
      ["wants others still", { expiresAt: nowMs + 14 * DAY }],
      ["wants others that no order can have", { expiresAt: LONG_AGO }],
    ] as const) {
      // A change is lost on its way, and the price comes to the level.
      const { h } = await unheard(true);
      const was = standing();
      server.intercept = (req) => (isInstead(req) ? "network" : undefined);
      const lost = await placing(h, shorter);
      server.intercept = (req) => (!isPlacing(req) || known(req) ? undefined : req.body?.expiresAt === LONG_AGO ? BAD_DATE : PRICE_THERE);
      const next = await placing(h, { ...draft, ...wants });
      const right = "expiresAt" in wants ? !next.r.ok && !next.r.unsure && next.r.message === (wants.expiresAt === LONG_AGO ? NO_SUCH_DATE : "Set it under today's price") : next.r.ok && toldOf({ value: next.r }) === was[0];
      check(`K17 a change is lost, and the price is at the level by then. The next tap ${what}: it is told what is so, and that order stands`, !lost.r.ok && lost.r.unsure === true && right && standing().join() === was.join(), [was, standing(), next.r]);
      let slowed = 0;
      server.intercept = (req) => (isPlacing(req) && (slowed += 1) < 3 ? { status: 429, json: { error: "RATE_LIMITED", message: "Slow down." } } : isPlacing(req) && !known(req) ? PRICE_THERE : undefined);
      const found = await placing(h, draft);
      check(`K17 ... and the tap after it, told to slow down first, finds it (${what})`, ("expiresAt" in wants ? found.r.ok && toldOf({ value: found.r }) === was[0] : true) && standing().join() === was.join(), [found.r, standing()]);
      await h.unmount();
    }
    {
      // The same, and what is heard first of the one that stands is to slow down: it is asked for again.
      const { h } = await unheard(true);
      const was = standing();
      server.intercept = (req) => (isInstead(req) ? "network" : undefined);
      await placing(h, shorter);
      let slowed = 0;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        if (!known(req)) return PRICE_THERE;
        return (slowed += 1) < 3 ? { status: 429, json: { error: "RATE_LIMITED", message: "Slow down." } } : undefined;
      };
      const next = await placing(h, draft);
      check("K17 ... told to slow down as it asks for the one that stands: it is asked for again, and is there", next.r.ok && toldOf({ value: next.r }) === was[0] && slowed === 3 && standing().join() === was.join(), [next.r, slowed, standing()]);
      await h.unmount();
    }
    {
      // The same of one whose own answer came at once: nothing of IT was ever lost.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      server.intercept = (req) => (isInstead(req) ? "network" : undefined);
      const [one, two] = [draft, shorter].map((d) => start(() => h.out.current.place(d)));
      await flush();
      for (let s = 0; s < 130 && !two.done; s += 1) await advance(1_000);
      const was = standing();
      let slowed = 0;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        if (!known(req)) return PRICE_THERE;
        return (slowed += 1) < 3 ? { status: 429, json: { error: "RATE_LIMITED", message: "Slow down." } } : undefined;
      };
      const next = await placing(h, draft);
      check("K17 ... and of one whose own answer came at once", one.value?.ok === true && two.value?.ok === false && two.value.unsure === true && was.length === 1 && next.r.ok && toldOf({ value: next.r }) === was[0] && slowed === 3 && standing().join() === was.join(), [toldOf(one), toldOf(two), next.r, slowed, standing()]);
      await h.unmount();
    }
    {
      // A change that nobody answers, twice, though it was carried out: that one is what the next tap asks for, and not
      // the one it took the place of, which has ended.
      const { h } = await unheard(true);
      let sent = 0;
      server.intercept = (req) => {
        if (!isInstead(req)) return undefined;
        if ((sent += 1) === 1) model(req);
        return "network";
      };
      const lost = [await placing(h, shorter), await placing(h, shorter)];
      server.intercept = null;
      const next = await placing(h, shorter);
      check("K17 a change that nobody answers, asked for twice: ONE stands, and the next tap is told of it", lost.every((p) => !p.r.ok && p.r.unsure === true) && next.r.ok && standing().length === 1 && toldOf({ value: next.r }) === standing()[0] && server.orders.length === 2, [next.r, standing()]);
      await h.unmount();
    }
    {
      // Its owner comes back to it nine minutes later, and is refused other terms. That was about this order too: two
      // minutes on, it is still the one that the next tap finds.
      const { h } = await unheard(true);
      const was = standing();
      nowMs += 9 * 60_000;
      server.intercept = (req) => (isInstead(req) ? PRICE_THERE : undefined);
      const no = await placing(h, shorter);
      nowMs += 2 * 60_000;
      server.intercept = null;
      const next = await placing(h, draft);
      check("K17 refused other terms nine minutes after it was placed unheard, and two minutes later: the next tap finds the one that stands", !no.r.ok && no.r.message === "Set it under today's price" && next.r.ok && toldOf({ value: next.r }) === was[0] && standing().join() === was.join(), [no.r, next.r, standing()]);
      await h.unmount();
    }
    {
      // A change is lost, and the order trades: the next tap is told that, and no other is placed.
      const { h } = await unheard(true);
      server.intercept = (req) => (isInstead(req) ? "network" : undefined);
      await placing(h, shorter);
      server.orders[0].status = "filled";
      server.intercept = null;
      const next = await placing(h, draft);
      check("K17 a change is lost, and the order trades: the next tap is told so, and nothing new is placed", !next.r.ok && next.r.code === "ALREADY_FILLED" && server.orders.length === 1, [next.r, server.orders.length]);
      const after = await placing(h, draft);
      check("K17 ... its owner has been told, and the tap after that is for a new one", after.r.ok && after.r.order.status === "open" && standing().length === 1 && server.orders.length === 2, [after.r, standing()]);
      await h.unmount();
    }
    {
      // Nobody answers, though it took the other's place: the next tap that asks for the same is told of the one there is.
      const { h } = await unheard(true);
      server.intercept = (req) => {
        if (!isInstead(req)) return undefined;
        model(req);
        return "network";
      };
      const one = start(() => h.out.current.place(shorter));
      await flush();
      await advance(60_000);
      const two = start(() => h.out.current.place(shorter));
      await flush();
      server.intercept = null;
      for (let s = 0; s < 130 && !two.done; s += 1) await advance(1_000);
      check("K17 ... and where nobody answers, though it took the other's place: ONE stands, and both are told of it", standing().length === 1 && standing()[0].endsWith(" 7") && [one, two].every((p) => toldOf(p) === standing()[0]), [standing(), [one, two].map(toldOf)]);
      await h.unmount();
    }
    {
      // The same, and the tap behind it has thought better of it: the usual end date after all.
      const { h } = await unheard(true);
      server.intercept = (req) => {
        if (!isInstead(req)) return undefined;
        model(req);
        return "network";
      };
      const one = start(() => h.out.current.place(shorter));
      await flush();
      await advance(60_000);
      const two = start(() => h.out.current.place(draft));
      await flush();
      server.intercept = null;
      for (let s = 0; s < 130 && !two.done; s += 1) await advance(1_000);
      check("K17 ... and where the tap behind it wants the usual end date back: ONE stands, on that", one.value?.ok === true && standing().length === 1 && standing()[0].endsWith(" 30") && toldOf(two) === standing()[0], [standing(), [one, two].map(toldOf)]);
      await h.unmount();
    }
    {
      // The one that stands trades as its terms are changed, by three taps at once. All are told so: a tap behind the first
      // one, that went on by itself, found it ended and placed another, which would have traded a second time.
      const { h } = await unheard(true);
      const [stood] = standing();
      server.intercept = (req) => {
        if (isInstead(req)) for (const o of server.orders.filter(live)) Object.assign(o, { status: "filled" });
        return undefined;
      };
      const taps = [shorter, draft, shorter].map((d) => start(() => h.out.current.place(d)));
      await flush();
      for (let s = 0; s < 10; s += 1) await advance(1_000);
      check("K17 the one that stands trades as its terms are changed, three taps at once: all are told so, and no other is placed", stood.endsWith(" 30") && standing().length === 0 && server.orders.length === 1 && taps.every((p) => p.value?.ok === false && p.value.code === "ALREADY_FILLED"), [stood, standing(), taps.map(toldOf)]);
      server.intercept = null;
      const more = await placing(h, draft);
      check("K17 ... asked for once more, it is placed", more.r.ok && standing().length === 1, [standing(), more.r]);
      await h.unmount();
    }
    {
      // A take profit or a stop takes the place of the one there, and the page names the one it shows: its own, of that kind.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const stop = { kind: "stop-loss" as const, priceUsd: 0.09, usd: null, pct: 100, wallet: W };
      const names = () => log.filter(isPlacing).map((r) => r.body?.replaces ?? "none");
      const first = await placing(h, stop);
      const id = first.r.ok ? first.r.order.id : "";
      await placing(h, { ...stop, kind: "take-profit", priceUsd: 0.2 });
      await placing(h, draft);
      await placing(h, { ...draft, priceUsd: 0.08 });
      check("K19 the first of a pair names nothing, and the other one names that; one limit order does not name the next; and all of them stand", names().join() === `none,${id},none,none` && standing().length === 4, [names(), standing()]);
      const moved = await placing(h, { ...stop, priceUsd: 0.085 });
      const now = moved.r.ok ? moved.r.order.id : "";
      check("K19 a new stop names the one the page shows, and takes its place", moved.r.ok && names().at(-1) === id && standing().length === 4 && server.orders.find((o) => o.id === id)?.status === "cancelled", [names(), standing()]);

      // The server has filled it since, and the page still shows it.
      sellsAll(server.orders.find((o) => o.id === now) as View);
      const from = log.length;
      const over = await placing(h, { ...stop, priceUsd: 0.08 });
      check("K19 ... and where that one has sold the position since: its owner is told so, and no stop stands over nothing", !over.r.ok && over.r.code === "ALREADY_FILLED" && log.slice(from).filter(isPlacing).every((r) => r.body?.replaces === now) && server.orders.filter((o) => o.kind === "stop-loss" && live(o)).length === 0, [over.r, names()]);
      const more = await placing(h, { ...stop, priceUsd: 0.08 });
      check("K19 ... asked for once more, with the page showing that sale, it names nothing and is placed", more.r.ok && names().at(-1) === "none" && server.orders.filter((o) => o.kind === "stop-loss" && live(o)).length === 1, [more.r, names()]);

      // Nobody answers the first try, and the one it names sells while it is asked for again: it goes on naming that one.
      const last = more.r.ok ? more.r.order.id : "";
      let tries = 0;
      server.intercept = (req) => {
        if (!isPlacing(req) || (tries += 1) > 1) return undefined;
        sellsAll(server.orders.find((o) => o.id === last) as View);
        return "network";
      };
      const p = start(() => h.out.current.place({ ...stop, priceUsd: 0.07 }));
      await flush();
      await act(async () => void (await h.out.current.refresh()));
      for (let s = 0; s < 150 && !p.done; s += 1) await advance(1_000);
      const showed = h.out.current.orders.find((o) => o.id === last)?.status;
      check("K19 ... which it goes on naming, however often the request goes out, though the page has seen the sale by then", tries > 1 && showed === "filled" && p.value?.ok === false && p.value.code === "ALREADY_FILLED" && names().slice(-tries).every((n) => n === last) && server.orders.filter((o) => o.kind === "stop-loss" && live(o)).length === 0, [tries, showed, p.value, names().slice(-tries)]);
      server.intercept = null;
      await h.unmount();
    }
    {
      // Where the page shows none of the pair, a new one names another that would have ended with the position: one that a buy
      // carried first, then a limit sell of everything. That one keeps its place. A limit sell of a part says nothing of the rest.
      resetServer();
      const h = mountSpot(A);
      const sells = { side: "sell", sizeUsd: null } as const;
      server.orders.push(mkOrder({ kind: "limit-buy", side: "buy", status: "filled", held: true, slPct: -10 }));
      server.orders.push(mkOrder({ ...sells, kind: "limit-sell", sizePct: 25 }));
      server.orders.push(mkOrder({ ...sells, kind: "limit-sell", sizePct: 100 }));
      server.orders.push(mkOrder({ ...sells, kind: "stop-loss", sizePct: null, sizeTokens: "3", parentId: server.orders[0].id }));
      const [, part, all, carried] = server.orders;
      await h.mount();
      await flush();
      const named: unknown[] = [];
      const kept: number[] = [];
      for (const ends of [null, carried, all, part]) {
        if (ends) Object.assign(ends, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "user" } });
        await act(async () => void (await h.out.current.refresh()));
        const was = standing().length;
        const own = await placing(h, { kind: "stop-loss", priceUsd: 0.09, usd: null, pct: 100, wallet: W });
        named.push(log.filter(isPlacing).at(-1)?.body?.replaces ?? "nothing");
        kept.push(standing().length - was);
        const mine = own.r.ok ? own.r.order.id : "";
        await act(async () => void (await h.out.current.cancel(mine)));
      }
      check("K19 a page that shows none of the pair names one that a buy carried, or else a limit sell of everything; one that sells a part is not named", named.join() === [carried.id, all.id, "nothing", "nothing"].join(), named);
      check("K19 ... and whatever it names keeps its place", kept.join() === "1,1,1,1", kept);

      // Of several the one that has stood longest, and not one that is mid-slide: that one outlasts a sale of everything.
      const carries = { ...sells, kind: "take-profit", sizePct: null, sizeTokens: "3", parentId: server.orders[0].id } as const;
      const before = server.orders.length;
      server.orders.push(mkOrder(carries));
      await advance(1_000);
      const mine = await placing(h, { kind: "take-profit", priceUsd: 0.3, usd: null, pct: 100, wallet: W });
      await advance(1_000);
      server.orders.push(mkOrder(carries));
      const [oldest, middle, newest] = server.orders.slice(before);
      const names: string[] = [];
      for (const flying of [[], [oldest], [oldest, middle], [oldest, middle, newest]]) {
        for (const o of flying) o.status = "filling";
        await act(async () => void (await h.out.current.refresh()));
        const own = await placing(h, { kind: "stop-loss", priceUsd: 0.09, usd: null, pct: 100, wallet: W });
        names.push(String(log.filter(isPlacing).at(-1)?.body?.replaces));
        const id = own.r.ok ? own.r.order.id : "";
        await act(async () => void (await h.out.current.cancel(id)));
      }
      check("K19 ... of several the one that has stood longest, and one that is mid-slide only where there is no other", mine.r.ok && names.join() === [oldest.id, middle.id, newest.id, oldest.id].join(), [names, server.orders.slice(before).map((o) => o.id)]);

      // The asset's own of that kind goes before any that a buy carried, however long that one has stood: its place is taken.
      for (const o of server.orders) if (live(o)) Object.assign(o, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "user" } });
      server.orders.push(mkOrder({ ...carries, kind: "stop-loss" }));
      await advance(1_000);
      const its = await placing(h, { kind: "stop-loss", priceUsd: 0.09, usd: null, pct: 100, wallet: W });
      const next = await placing(h, { kind: "stop-loss", priceUsd: 0.085, usd: null, pct: 100, wallet: W });
      check("K19 ... but the asset's own of that kind before any that a buy carried", its.r.ok && next.r.ok && log.filter(isPlacing).at(-1)?.body?.replaces === its.r.order.id && standing().length === 2, [log.filter(isPlacing).at(-1)?.body, standing()]);

      // Of several limit sells of everything the one that is reached first, wherever it stands in the list. It is the one that
      // may have sold it all.
      for (const o of server.orders) if (live(o)) Object.assign(o, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "user" } });
      const reached: unknown[] = [];
      for (const levels of [["12", "9", "10.5"], ["9", "10.5"], ["10.5", "9"]]) {
        const all = levels.map((levelUsd) => mkOrder({ ...sells, kind: "limit-sell", sizePct: 100, levelUsd }));
        server.orders.push(...all);
        await act(async () => void (await h.out.current.refresh()));
        const first = await placing(h, { kind: "stop-loss", priceUsd: 0.09, usd: null, pct: 100, wallet: W });
        reached.push(first.r.ok && all.find((o) => o.id === log.filter(isPlacing).at(-1)?.body?.replaces)?.levelUsd);
        for (const o of server.orders) if (live(o)) Object.assign(o, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "replaced" } });
      }
      check("K19 of several limit sells of everything it names the one with the lowest price", reached.join() === "9,9,9", reached);
      await h.unmount();
    }
    const stop = { kind: "stop-loss", priceUsd: 0.09, usd: null, pct: 100, wallet: W } as const;
    const own = () => server.orders.filter((o) => o.parentId === null);
    for (const [what, d, then] of [
      ["a buy", draft, draft],
      ["a buy, wanted on other terms by then", draft, shorter],
      ["a stop", stop, stop],
    ] as const) {
      // Placed, and nobody answered; and it has traded when its owner asks for it again. They wanted ONE. What they ask for
      // once they have been told of it is another.
      const { h } = await unheard(true, d);
      const [first] = server.orders;
      if (first.side === "sell") sellsAll(first);
      else fillIt(first);
      const told = await placing(h, then);
      check(`K20 ${what} is placed, unheard, and has traded when it is asked for again: its owner is told of that one, and there is ONE`, told.r.ok && told.r.order.id === first.id && told.r.order.status === "filled" && own().length === 1, [told.r, own().map((o) => `${o.kind} ${o.status}`)]);
      const next = await placing(h, then);
      check(`K20 ... and the tap after that is for another (${what})`, next.r.ok && next.r.order.id !== first.id && next.r.order.status === "open" && own().length === 2 && !told.keys.some((k) => next.keys.includes(k)), [next.r, own().map((o) => `${o.kind} ${o.status}`)]);
      await h.unmount();
    }
    for (const [sold, seen] of [[true, false], [true, true], [false, false], [false, true]] as const) {
      // Placed, and nobody answered; and it has ended when its owner asks for it again, as the take profit sold everything, or
      // because they took it down on another device. The page may have seen that by then, and shows it no more.
      const { h } = await unheard(true, stop);
      const [first] = server.orders;
      server.orders.push(mkOrder({ kind: "take-profit", side: "sell", sizeUsd: null, sizePct: 100 }));
      if (sold) sellsAll(server.orders[1]);
      else Object.assign(first, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "user" } });
      if (seen) await act(async () => void (await h.out.current.refresh()));
      const again = await placing(h, stop);
      const names = log.filter(isPlacing).at(-1)?.body?.replaces;
      const stands = server.orders.filter((o) => o.kind === "stop-loss" && live(o)).length;
      if (sold) check(`K20 a stop is placed, unheard, and everything has been sold when it is asked for again: its owner is told so, and none is placed${seen ? " (the page has seen that)" : ""}`, !again.r.ok && again.r.code === "ALREADY_FILLED" && names === first.id && stands === 0 && again.keys.length === 2, [again.r, names, stands]);
      else check(`K20 ... or was taken down since: a new one is placed${seen ? " (the page has seen that)" : ""}`, again.r.ok && again.r.order.id !== first.id && names === first.id && stands === 1, [again.r, names, stands]);
      await h.unmount();
    }
    {
      // The stop there sells everything as a new one is asked for, and no try of that is answered. By the next tap the page has
      // heard of the sale and shows that stop no more. It is the same request, and names the same order.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      await placing(h, stop);
      const [first] = server.orders;
      const lower = { ...stop, priceUsd: 0.085 };
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        if (first.status !== "filled") sellsAll(first);
        model(req);
        return "network";
      };
      const lost = await placing(h, lower);
      server.intercept = null;
      await act(async () => void (await h.out.current.refresh()));
      const shows = h.out.current.orders.find((o) => o.id === first.id)?.status;
      const again = await placing(h, lower);
      const named = log.filter(isPlacing).slice(1).map((r) => r.body?.replaces);
      check("K21 a new stop is asked for as the old one sells everything, and nobody answers: the next tap is told that all is sold, though the page has seen that sale by then", !lost.r.ok && lost.r.unsure === true && shows === "filled" && !again.r.ok && again.r.code === "ALREADY_FILLED" && named.every((id) => id === first.id) && server.orders.length === 1, [lost.r, shows, again.r, named]);
      const next = await placing(h, lower);
      check("K21 ... and the tap after that is for a new one", next.r.ok && log.filter(isPlacing).at(-1)?.body?.replaces === undefined && server.orders.filter(live).length === 1, [next.r, log.filter(isPlacing).at(-1)?.body]);
      await h.unmount();
    }
    for (const [what, over] of [
      ["the take profit beside it", { kind: "take-profit" }],
      ["the take profit that a buy carried", { kind: "take-profit", sizePct: null, sizeTokens: "3", parentId: "ord-of-a-buy" }],
      ["a limit sell of everything", { kind: "limit-sell" }],
    ] as const) {
      // The page shows no stop. What it shows for sale there has sold everything since it last read its list.
      resetServer();
      server.orders.push(mkOrder({ side: "sell", sizeUsd: null, sizePct: 100, levelUsd: "0.2", ...over }));
      const h = mountSpot(A);
      await h.mount();
      await flush();
      sellsAll(server.orders[0]);
      // (Though a try was lost just before: it is so for that one as well, and nobody waits for a minute to be told.)
      let lost = false;
      server.intercept = (req) => {
        if (lost || !isPlacing(req)) return undefined;
        lost = true;
        return "network";
      };
      const asked = nowMs;
      const none = await placing(h, stop);
      const took = nowMs - asked;
      server.intercept = null;
      check(`K23 a first stop, and ${what}, which its page still shows, has sold everything: none is placed, and its owner is told at once`, lost && took <= 5_000 && !none.r.ok && none.r.code === "ALREADY_FILLED" && server.orders.length === 1, [none.r, standing(), took]);
      const shows = h.out.current.orders.map((o) => o.status).join();
      const next = await placing(h, stop);
      check(`K23 ... the page shows that sale by then, and the tap after that is for a new one (${what})`, shows === "filled" && next.r.ok && server.orders.length === 2, [shows, next.r]);
      await h.unmount();
    }
    {
      // Every try says when it was sent, by the server's clock, whatever the device's says.
      resetServer();
      server.skewMs = 5 * 60_000;
      const h = mountSpot(A);
      await h.mount();
      await flush();
      let tries = 0;
      server.intercept = (req) => (isPlacing(req) && (tries += 1) < 4 ? "network" : undefined);
      const placed = await placing(h, stop);
      const off = log.filter(isPlacing).map((r) => Number(r.body?.sentAt) - r.at);
      check("K24 each try of a placement says when that try was sent, by the server's clock", placed.r.ok && off.length === 4 && off.every((ms) => ms > 299_000 && ms <= 300_000) && placed.keys.length === 1, off);

      // One is held up on its way for two minutes and a half. Its owner has been told that nobody answered, and has set
      // another: that one stands.
      const said: number[] = [];
      let first = true;
      server.intercept = async (req) => {
        if (!isPlacing(req)) return undefined;
        if (!first) return "network";
        first = false;
        await new Promise<void>((r) => setTimeout(r, 150_000));
        const answer = model(req);
        said.push(answer.status);
        return answer;
      };
      const lost = await placing(h, { ...stop, priceUsd: 0.08 });
      server.intercept = null;
      const since = await placing(h, { ...stop, priceUsd: 0.085 });
      await advance(60_000);
      check("K24 a try that comes in after its owner has set another one since: it is not carried out", !lost.r.ok && lost.r.unsure === true && since.r.ok && said.join() === "409" && server.orders.filter(live).map((o) => o.levelUsd).join() === "0.085", [lost.r, since.r, said, server.orders.map((o) => `${o.levelUsd} ${o.status}`)]);
      await h.unmount();
    }
    {
      // ── K26: what its owner asked for LAST is what stands, whichever request comes in last ──
      const CHANGED_WORDS = "Your order has changed since you set this. Check it and set it again.";
      const levels = (kind: View["kind"]) => server.orders.filter((o) => live(o) && o.kind === kind).map((o) => o.levelUsd).join();
      /** A page on the asset, the server's clock known to it (to the millisecond, or, where that is `skewMs` ahead of the
       *  phone's, to the second). */
      const onA = async (skewMs = 0) => {
        await rightTime();
        server.skewMs = skewMs;
        const h = mountSpot(A);
        await h.mount();
        await flush();
        return h;
      };
      /** From now on this request, and no other, waits on its way IN: it reaches the server when what this gives is called.
       *  (`travels`: how long every other one is on its way.) */
      const heldUp = (which: (req: Req) => boolean, travels = 0) => {
        const gate = deferred<void>();
        let first = true;
        server.intercept = async (req) => {
          if (!first || !which(req)) return travels > 0 ? new Promise<undefined>((r) => setTimeout(() => r(undefined), travels)) : undefined;
          first = false;
          await gate.promise;
          return model(req);
        };
        return () => gate.resolve();
      };
      /** Asked for, and waited for as long as that takes on this network. */
      const within = async <T>(ms: number, run: () => Promise<T>): Promise<T | undefined> => {
        const box = start(run);
        await flush();
        await advance(ms);
        return box.value;
      };
      const atLevel = (level: number) => (req: Req) => isPlacing(req) && req.body?.levelUsd === level;
      /** Placed from the owner's other phone, `asked` ms from now. */
      const elsewhere = (over: Partial<View> = {}) => {
        const o = aStop(over);
        for (const was of server.orders) {
          if (!live(was) || was.kind !== o.kind) continue;
          Object.assign(was, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "replaced" } });
          server.instead.set(was.id, o);
        }
        server.orders.push(o);
        return o;
      };

      {
        // Every try of a placement, and each of its steps, says when it was tapped: the same time, by the server's clock.
        const h = await onA(5 * 60_000);
        let tries = 0;
        server.intercept = (req) => (isPlacing(req) && (tries += 1) < 4 ? "network" : undefined);
        const at = nowMs;
        const placed = await placing(h, stop);
        const said = log.filter(isPlacing).map((r) => Number(r.body?.askedAt));
        check("K26 every try of a placement says when it was asked for: at the tap, by the server's clock", placed.r.ok && said.length === 4 && new Set(said).size === 1 && said[0] - at > 299_000 && said[0] - at <= 300_000, [said.map((ms) => ms - at)]);
        // On other terms, after nobody answered: two steps, one tap.
        server.intercept = (req) => (isPlacing(req) ? (model(req), "network") : undefined);
        await placing(h, { ...stop, priceUsd: 0.0815 });
        let lost = 0;
        server.intercept = (req) => (isPlacing(req) && req.body?.expiresAt != null && (lost += 1) < 3 ? "network" : undefined);
        await advance(7_000);
        const from = log.length;
        const then = nowMs;
        const changed = await placing(h, { ...stop, priceUsd: 0.0815, expiresAt: nowMs + 7 * DAY });
        const steps = log.slice(from).filter(isPlacing);
        check("K26 ... and so does each step of one tap", changed.r.ok && changed.keys.length === 2 && steps.length >= 4 && new Set(steps.map((r) => r.body?.askedAt)).size === 1 && Number(steps[0].body?.askedAt) - then > 299_000, steps.map((r) => [Number(r.body?.askedAt) - then, r.body?.expiresAt]));
        await h.unmount();
      }
      {
        // Its owner sets a stop on a bad network, and then another one on their other phone. The first page's retry comes in last.
        const h = await onA();
        let tries = 0;
        server.intercept = (req) => (isPlacing(req) && (tries += 1) < 4 ? "network" : undefined);
        const old = start(() => h.out.current.place({ ...stop, priceUsd: 0.09 }));
        await flush();
        await advance(3_000);
        const newer = elsewhere({ levelUsd: "0.07" });
        await advance(20_000);
        await flush();
        check("K26 a stop whose request finds no answer, and one set since on another phone: the later one stands", tries >= 4 && old.done && levels("stop-loss") === "0.07" && newer.status === "open", [tries, server.orders.map((o) => `${o.levelUsd} ${o.status}`)]);
        check("K26 ... the tap is told, and the page shows the one that stands", old.value?.ok === false && old.value.code === "CHANGED_SINCE" && old.value.message === CHANGED_WORDS && old.value.unsure === undefined && h.out.current.chart.map((o) => o.priceUsd).join() === "0.07", [old.value, h.out.current.chart]);
        // Asked for again, it is this one that is the later word: a new placement.
        const next = await placing(h, { ...stop, priceUsd: 0.09 });
        check("K26 ... and tapped again it takes that one's place", next.r.ok && levels("stop-loss") === "0.09", [next.r, levels("stop-loss")]);
        await h.unmount();
      }
      {
        // Two taps on one page, for two stops. The first one's request is held up on its way.
        const h = await onA();
        const arrive = heldUp(atLevel(0.09));
        const one = start(() => h.out.current.place({ ...stop, priceUsd: 0.09 }));
        await flush();
        await advance(4_000);
        const two = await placing(h, { ...stop, priceUsd: 0.0821 });
        arrive();
        await flush();
        check("K26 two stops tapped one after the other, and the first comes in last: the second stands", two.r.ok && one.done && one.value?.ok === false && one.value.code === "CHANGED_SINCE" && levels("stop-loss") === "0.0821" && h.out.current.chart.map((o) => o.priceUsd).join() === "0.0821", [one.value, levels("stop-loss")]);
        // In the order they were tapped: the second as well.
        const three = await placing(h, { ...stop, priceUsd: 0.07 });
        await advance(4_000);
        const four = await placing(h, { ...stop, priceUsd: 0.06 });
        check("K26 ... and in the order they were tapped, the last one too", three.r.ok && four.r.ok && levels("stop-loss") === "0.06", levels("stop-loss"));
        await h.unmount();
      }
      {
        // A LIMIT order is edited twice, and both name the one that is there. The first edit never gets through until the second has.
        const h = await onA();
        const first = await placing(h, draft);
        const id = first.r.ok ? first.r.order.id : "";
        const arrive = heldUp(atLevel(0.0821));
        const edit1 = start(() => h.out.current.place({ ...draft, priceUsd: 0.0821, replaces: id }));
        await flush();
        await advance(4_000);
        const edit2 = await placing(h, { ...draft, priceUsd: 0.07, replaces: id });
        arrive();
        await flush();
        check("K26 a limit buy changed twice, and the first change comes in last: ONE stands, the second", edit2.r.ok && edit1.done && edit1.value?.ok === false && edit1.value.code === "CHANGED_SINCE" && levels("limit-buy") === "0.07", [edit1.value, server.orders.map((o) => `${o.levelUsd} ${o.status}`)]);
        // Lost on its way instead, and sent again by the page: the same.
        const now = server.orders.filter(live)[0].id;
        let tries = 0;
        server.intercept = (req) => (atLevel(0.06)(req) && (tries += 1) < 4 ? "network" : undefined);
        const edit3 = start(() => h.out.current.place({ ...draft, priceUsd: 0.06, replaces: now }));
        await flush();
        await advance(2_000);
        const edit4 = await placing(h, { ...draft, priceUsd: 0.05, replaces: now });
        await advance(30_000);
        check("K26 ... and where the page sends the first one again", edit4.r.ok && edit3.done && edit3.value?.ok === false && edit3.value.code === "CHANGED_SINCE" && levels("limit-buy") === "0.05", [tries, edit3.value, levels("limit-buy")]);
        await h.unmount();
      }
      for (const gap of [1_500, 0]) {
        // However close the two taps are, and though the page has the server's time a second late.
        const h = await onA(900);
        await placing(h, stop);
        await advance(10_000);
        const arrive = heldUp(atLevel(0.09), 20);
        const one = start(() => h.out.current.place({ ...stop, priceUsd: 0.09 }));
        await flush();
        await advance(gap);
        const two = await within(60, () => h.out.current.place({ ...stop, priceUsd: 0.0821 }));
        arrive();
        await flush();
        await advance(60);
        check(`K26 two stops tapped ${gap} ms apart, and the first comes in last: the second stands`, two?.ok === true && one.value?.ok === false && one.value.code === "CHANGED_SINCE" && levels("stop-loss") === "0.0821", [one.value, two, levels("stop-loss")]);
        // And in the order they were tapped, on a network that loses nothing: none is refused.
        server.intercept = null;
        const said: boolean[] = [];
        for (const priceUsd of [0.07, 0.06, 0.05]) said.push((await placing(h, { ...stop, priceUsd })).r.ok);
        check(`K26 ... and three more in one moment, in their order: the last of them (${gap} ms)`, said.every(Boolean) && levels("stop-loss") === "0.05", [said, levels("stop-loss")]);
        await h.unmount();
      }
      {
        // An answer gives its time in whole seconds. At the end of a second it says one that is nearly over, and the next tap is no
        // earlier for that. Not where the phone's clock is put right by that much just before, either.
        for (const what of ["on a clock that is right", "as the phone's clock is put right by 0.9 seconds"]) {
          const right = what === "on a clock that is right";
          const h = await onA(right ? 0 : 900);
          await advance(100);
          await doing(() => h.out.current.refresh());
          await flush();
          const ahead = serverNow() - nowMs;
          if (!right) {
            setClock(900);
            server.skewMs = 0;
          }
          await advance(950 - (nowMs % 1_000));
          const said: boolean[] = [];
          for (const priceUsd of right ? [0.0911, 0.0812, 0.0713] : [0.0921, 0.0822, 0.0723]) {
            said.push((await placing(h, { ...stop, priceUsd })).r.ok);
            await advance(10);
          }
          check(`K26 three stops in quick succession at the end of a second, ${what}: the last of them`, ahead === (right ? 0 : 900) && said.join() === "true,true,true" && levels("stop-loss") === (right ? "0.0713" : "0.0723"), [ahead, said, levels("stop-loss")]);
          await h.unmount();
        }
      }
      for (const kind of ["stop-loss", "limit-buy"] as const) {
        for (const gap of [4_000, 1_000, 0]) {
          // Changed on a bad network, and then taken down.
          const h = await onA();
          const d = kind === "stop-loss" ? stop : draft;
          const first = await placing(h, d);
          const id = first.r.ok ? first.r.order.id : "";
          await advance(10_000);
          const arrive = heldUp(atLevel(0.0821), 20);
          const edit = start(() => h.out.current.place({ ...d, priceUsd: 0.0821, ...(kind === "limit-buy" ? { replaces: id } : {}) }));
          await flush();
          await advance(gap);
          const down = await within(200, async (): Promise<{ ok: boolean }> => (kind === "stop-loss" ? h.out.current.clear("stop-loss") : h.out.current.cancel(id)));
          arrive();
          await flush();
          await advance(60);
          check(`K27 a ${kind} is changed, and taken down ${gap} ms later, before that has come in: none stands`, down?.ok === true && edit.done && edit.value?.ok === false && edit.value.code === "CHANGED_SINCE" && levels(kind) === "", [down, edit.value, server.orders.map((o) => `${o.levelUsd} ${o.status} ${o.closed.reason}`)]);
          await h.unmount();
        }
      }
      for (const [what, waits] of [["its first request", (req: Req) => req.query.get("live") === "1"], ["its cancel", (req: Req) => req.method === "DELETE"]] as const) {
        // Cleared, and a new one set a second later; and the clearing is slow.
        const h = await onA();
        await placing(h, stop);
        await advance(10_000);
        const arrive = heldUp(waits, 20);
        const down = start(() => h.out.current.clear("stop-loss"));
        await flush();
        await advance(1_000);
        const next = await within(60, () => h.out.current.place({ ...stop, priceUsd: 0.0821 }));
        arrive();
        await flush();
        await advance(200);
        check(`K27 a stop is cleared, and another set a second later; of the clearing, ${what} comes in last: that one stands`, down.value?.ok === true && next?.ok === true && levels("stop-loss") === "0.0821", [down.value, next, server.orders.map((o) => `${o.levelUsd} ${o.status} ${o.closed.reason}`)]);
        await h.unmount();
      }
      for (const [what, lost] of [["slow to arrive", 0], ["lost once, and sent again", 1]] as const) {
        // The other way about, on an uplink that is slow: taken down, and a new one set three seconds later. The two come in
        // together, half a minute on. The cancel is of its own tap, so the new one is the later word.
        const h = await onA();
        const first = await placing(h, stop);
        const id = first.r.ok ? first.r.order.id : "";
        await advance(10_000);
        const gate = deferred<void>();
        let gone = 0;
        server.intercept = async (req) => {
          if (req.method !== "DELETE" && !isPlacing(req)) return undefined;
          if (req.method === "DELETE" && (gone += 1) <= lost) return "network";
          await gate.promise;
          return model(req);
        };
        const at = nowMs;
        const down = start(() => h.out.current.cancel(id));
        await flush();
        await advance(3_000);
        const next = start(() => h.out.current.place({ ...stop, priceUsd: 0.0821 }));
        await flush();
        await advance(20_000);
        gate.resolve();
        await flush();
        await advance(1_000);
        const said = log.filter((r) => r.method === "DELETE").map((r) => Number(r.query.get("askedAt")) - at);
        check(`K27 a stop is taken down (${what}), and another set three seconds later: that one stands`, down.value?.ok === true && next.value?.ok === true && levels("stop-loss") === "0.0821", [down.value, next.value, server.orders.map((o) => `${o.levelUsd} ${o.status} ${o.askedAt}`)]);
        check(`K27 ... every try of the cancel says when it was tapped (${what})`, said.length === lost + 1 && new Set(said).size === 1 && said[0] <= 0 && said[0] > -1_000, said);
        await h.unmount();
      }
      {
        // `clear`: one that its owner has set since stands. One that was asked for before it, and came in after, goes.
        const h = await onA();
        const old = elsewhere({ levelUsd: "0.05" });
        await doing(() => h.out.current.refresh());
        await flush();
        const gate = deferred<void>();
        server.intercept = async (req) => {
          if (req.query.get("live") !== "1") return undefined;
          await gate.promise;
          return asItIs(model(req));
        };
        const c = start(() => h.out.current.clear("stop-loss"));
        await flush();
        await advance(5_000);
        const newer = elsewhere({ levelUsd: "0.07" });
        gate.resolve();
        await flush();
        check("K28 a stop is cleared, and before that is carried out another one is set on another phone: that one stands, and nothing is said to be wrong", c.done && c.value?.ok === true && c.value.cancelled === 0 && old.status === "cancelled" && newer.status === "open" && !log.some((r) => r.method === "DELETE"), [c.value, newer.status]);
        server.intercept = null;
        // It goes by when each was asked for, and not by when it was placed.
        for (const [when, off, left] of [["before it", -3_000, ""], ["in the same moment", 0, ""], ["a moment after it", 1, "0.06"], ["after it", 2_500, "0.06"]] as const) {
          for (const o of server.orders) if (live(o)) Object.assign(o, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "replaced" } });
          server.orders.push(aStop({ levelUsd: "0.07" }));
          const taken = deferred<void>();
          let late: View | null = null;
          server.intercept = async (req) => {
            if (req.method !== "DELETE" || late !== null) return undefined;
            const answer = asItIs(model(req));
            const at = Number(req.query.get("askedAt"));
            late = aStop({ levelUsd: "0.06", askedAt: new Date(at + off).toISOString(), createdAt: new Date(at + 5_000).toISOString() });
            server.orders.push(late);
            await taken.promise;
            return answer;
          };
          const c2 = start(() => h.out.current.clear("stop-loss"));
          await flush();
          await advance(6_000);
          taken.resolve();
          await flush();
          check(`K28 ... and one that came in while it was being cleared, and was asked for ${when}, ${left ? "stands" : "goes too"}`, c2.done && c2.value?.ok === true && c2.value.cancelled === (left ? 1 : 2) && levels("stop-loss") === left, [c2.value, levels("stop-loss")]);
        }
        // Changed on another phone before the tap, which comes in only once the page has read what is there: the server says
        // that it has changed, and what stands in its place is cleared as well.
        server.intercept = null;
        for (const o of server.orders) if (live(o)) Object.assign(o, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "user" } });
        elsewhere({ levelUsd: "0.07" });
        await advance(5_000);
        const tappedAt = nowMs - 1_000;
        let moved = false;
        server.intercept = (req) => {
          if (req.method === "DELETE" && !moved) {
            moved = true;
            elsewhere({ levelUsd: "0.04", askedAt: new Date(tappedAt).toISOString() });
          }
          return undefined;
        };
        const from = log.length;
        const c3 = await doing(() => h.out.current.clear("stop-loss"));
        check("K28 one that is changed just before it is taken down: what stands in its place goes too, and nothing is said to be wrong", c3.ok && c3.cancelled === 1 && levels("stop-loss") === "" && log.slice(from).filter((r) => r.method === "DELETE").length === 2, [c3, levels("stop-loss"), paths(from)]);
        await h.unmount();
      }
      for (const [what, page] of [["the token's page", () => mountSpot(A)], ["the account's page", () => mountAccount()]] as const) {
        // One that was changed on another phone is cancelled on a page that has not heard of it.
        await rightTime();
        server.skewMs = 0;
        const was = elsewhere({ kind: "limit-buy", side: "buy", sizeUsd: "50", sizePct: null, levelUsd: "0.09" });
        const h = page();
        await h.mount();
        await flush();
        await advance(1_000);
        elsewhere({ kind: "limit-buy", side: "buy", sizeUsd: "50", sizePct: null, levelUsd: "0.07" });
        await advance(1_000);
        const showed = h.out.current.orders.filter(live).map((o) => o.levelUsd).join();
        const no = await doing(() => h.out.current.cancel(was.id));
        await flush();
        const shows = h.out.current.orders.filter(live).map((o) => o.levelUsd).join();
        check(`K32 an order that was changed elsewhere is cancelled on ${what}: its owner is told, it stands, and the page shows it`, showed === "0.09" && !no.ok && no.code === "CHANGED_SINCE" && no.message === CHANGED_BEFORE && no.unsure === undefined && levels("limit-buy") === "0.07" && shows === "0.07", [showed, no, levels("limit-buy"), shows]);
        const now = server.orders.find(live)?.id ?? "";
        const yes = await doing(() => h.out.current.cancel(now));
        check(`K32 ... checked, and cancelled as it stands (${what})`, yes.ok && levels("limit-buy") === "", yes);
        await h.unmount();
      }
      for (const [what, filled] of [["what it was changed for has filled", true], ["another was set there since", false]] as const) {
        // The same for a stop that was changed, and that has sold by then; and for one that was taken down, and set anew.
        await rightTime();
        server.skewMs = 0;
        const was = elsewhere({ levelUsd: "0.09" });
        const h = mountSpot(A);
        await h.mount();
        await flush();
        await advance(1_000);
        if (!filled) Object.assign(was, { status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "user" } });
        await advance(1_000);
        const next = elsewhere({ levelUsd: "0.07" });
        if (filled) sellsAll(next);
        await advance(1_000);
        const showed = h.out.current.chart.map((o) => o.priceUsd).join();
        const no = await doing(() => h.out.current.cancel(was.id));
        await flush();
        check(`K32 a stop is cancelled on a page that still shows it, and ${what}: its owner is told, and the page shows what is so`, showed === "0.09" && !no.ok && no.code === (filled ? "ALREADY_FILLED" : "CHANGED_SINCE") && no.message === (filled ? "This order already filled." : CHANGED_BEFORE) && no.unsure === undefined && h.out.current.chart.map((o) => o.priceUsd).join() === (filled ? "" : "0.07"), [showed, no, h.out.current.chart]);
        await h.unmount();
      }

      // ── K33: set, taken down or moved, and set again, all of it while the first setting's answer is on its way back ──
      // The third tap found the first one's call under way, and was told "placed" of the order that had been taken down since.
      /** The next placement is carried out at once, and its answer is on its way back until what this gives is called. */
      const slowToAnswer = (alsoHeld: (req: Req) => boolean = () => false) => {
        const [answered, arrived] = [deferred<void>(), deferred<void>()];
        let first = true;
        server.intercept = async (req) => {
          if (alsoHeld(req)) {
            await arrived.promise;
            return asItIs(model(req));
          }
          if (!first || !isPlacing(req)) return undefined;
          first = false;
          const answer = asItIs(model(req));
          await answered.promise;
          return answer;
        };
        return { answer: () => answered.resolve(), arrive: () => arrived.resolve() };
      };
      const placings = () => log.filter(isPlacing);
      let level = 0.0301;
      for (const kind of ["stop-loss", "limit-buy"] as const) {
        for (const [what, slow, taps] of [["", false, 1], [", and the taking down comes in last", true, 1], [", three times in a row", false, 3]] as const) {
          const h = await onA();
          level += 0.0001;
          const d = { ...(kind === "stop-loss" ? stop : draft), priceUsd: level };
          const net = slowToAnswer((req) => slow && req.method === "DELETE");
          const one = start(() => h.out.current.place(d));
          await flush();
          await advance(1_000);
          const first = server.orders.at(-1)?.id ?? "";
          const down = start(async (): Promise<{ ok: boolean }> => (kind === "stop-loss" ? h.out.current.clear("stop-loss") : h.out.current.cancel(first)));
          await flush();
          await advance(1_000);
          const again: ReturnType<typeof start<Awaited<ReturnType<SpotOrders["place"]>>>>[] = [];
          for (let i = 0; i < taps; i += 1) {
            again.push(start(() => h.out.current.place(d)));
            await flush();
            await advance(200);
          }
          net.answer();
          await flush();
          await advance(1_000);
          net.arrive();
          await flush();
          await advance(1_000);
          const stands = server.orders.filter((o) => live(o) && o.kind === kind);
          check(
            `K33 a ${kind} is set, taken down, and set again before the first setting is answered${what}: ONE stands, the last tap's, and it is told of that one`,
            one.done && down.value?.ok === true && stands.length === 1 && stands[0].id !== first && stands[0].levelUsd === String(level) && again.every((p) => p.value?.ok === true && p.value.order.id === stands[0].id) && placings().length === 2 && h.out.current.chart.map((o) => o.priceUsd).join() === String(level),
            [one.value, down.value, again.map((p) => p.value), server.orders.map((o) => `${o.id} ${o.levelUsd} ${o.status} ${o.closed.reason}`), placings().length]
          );
          await h.unmount();
        }
      }
      {
        // Moved, and moved back.
        const h = await onA();
        const net = slowToAnswer();
        const d = { ...stop, priceUsd: 0.0311 };
        const one = start(() => h.out.current.place(d));
        await flush();
        await advance(1_000);
        const two = await within(500, () => h.out.current.place({ ...stop, priceUsd: 0.0322 }));
        const three = start(() => h.out.current.place(d));
        await flush();
        net.answer();
        await flush();
        await advance(1_000);
        const stands = server.orders.filter(live);
        check("K33 a stop is set, moved, and moved back before the first setting is answered: the last tap's stands, and it is told of that one", one.done && two?.ok === true && stands.length === 1 && stands[0].levelUsd === "0.0311" && three.value?.ok === true && three.value.order.id === stands[0].id && server.orders.length === 3, [three.value, server.orders.map((o) => `${o.id} ${o.levelUsd} ${o.status}`)]);
        await h.unmount();
      }
      {
        // A limit buy, edited as soon as the list has it, and asked for again as it was. It has been changed: its owner is
        // told, and one more tap is for a new order.
        const h = await onA();
        const net = slowToAnswer();
        const d = { ...draft, priceUsd: 0.0333 };
        const one = start(() => h.out.current.place(d));
        await flush();
        await advance(1_000);
        const first = server.orders.at(-1)?.id ?? "";
        const two = await within(500, () => h.out.current.place({ ...draft, priceUsd: 0.0344, replaces: first }));
        const three = start(() => h.out.current.place(d));
        await flush();
        net.answer();
        await flush();
        await advance(1_000);
        check("K33 a limit buy is set, edited, and asked for again as it was before the first is answered: its owner is told that it has changed, and the edit stands", one.done && two?.ok === true && three.value?.ok === false && three.value.code === "CHANGED_SINCE" && three.value.message === CHANGED_WORDS && levels("limit-buy") === "0.0344", [three.value, levels("limit-buy")]);
        const four = await placing(h, d);
        check("K33 ... and one more tap places it", four.r.ok && levels("limit-buy") === "0.0344,0.0333", [four.r, levels("limit-buy")]);
        await h.unmount();
      }
      for (const names of [true, false]) {
        // Made a limit SELL as soon as the list has it, and a buy again as it was. A buy and a sell share one place, so the
        // sell has ended the first buy. A page that names the sell gets a new buy in its place. One that names nothing asks
        // for the first again, and is told that it has changed: never that it stands.
        const h = await onA();
        const net = slowToAnswer();
        const d = { ...draft, priceUsd: names ? 0.0355 : 0.0366 };
        const one = start(() => h.out.current.place(d));
        await flush();
        await advance(1_000);
        const first = server.orders.at(-1)?.id ?? "";
        const two = await within(500, () => h.out.current.place({ kind: "limit-sell", priceUsd: 0.3, usd: null, pct: 50, wallet: W, replaces: first }));
        const sell = two?.ok ? two.order.id : "";
        const three = start(() => h.out.current.place(names ? { ...d, replaces: sell } : d));
        await flush();
        net.answer();
        await flush();
        await advance(1_000);
        const stands = server.orders.filter(live).map((o) => o.id);
        const told = three.value;
        check(
          `K33 a limit buy is set, made a limit sell, and asked for again before the first is answered${names ? ", in the sell's place: that one stands, and it is told of it" : ": its owner is told that it has changed, and the sell stands"}`,
          one.done && two?.ok === true && stands.length === 1 && (names ? told?.ok === true && told.order.id === stands[0] && stands[0] !== first && stands[0] !== sell : told?.ok === false && told.code === "CHANGED_SINCE" && stands[0] === sell),
          [one.value, two, told, server.orders.map((o) => [o.kind, o.id, o.status])]
        );
        await h.unmount();
      }
      {
        // Another order in between, which ends no other: it is the same tap twice, and that is one request.
        const h = await onA();
        const net = slowToAnswer();
        const d = { ...draft, priceUsd: 0.0355 };
        const one = start(() => h.out.current.place(d));
        await flush();
        const two = await within(500, () => h.out.current.place({ ...draft, priceUsd: 0.0366 }));
        const three = start(() => h.out.current.place(d));
        await flush();
        net.answer();
        await flush();
        check("K33 a limit buy tapped twice, and another one in between: one request for it, ONE order, and both are told of it", two?.ok === true && placings().length === 2 && one.value?.ok === true && three.value?.ok === true && one.value.order.id === three.value.order.id && levels("limit-buy") === "0.0355,0.0366", [placings().length, levels("limit-buy")]);
        await h.unmount();
      }
      {
        // Taken down on the account's page, which is another screen of the same page.
        const h = await onA();
        const net = slowToAnswer();
        const d = { ...stop, priceUsd: 0.0377 };
        const one = start(() => h.out.current.place(d));
        await flush();
        await advance(1_000);
        const first = server.orders.at(-1)?.id ?? "";
        const all = mountAccount();
        await all.mount();
        await flush();
        const down = await within(500, () => all.out.current.cancel(first));
        const three = start(() => h.out.current.place(d));
        await flush();
        net.answer();
        await flush();
        await advance(1_000);
        const stands = server.orders.filter(live);
        check("K33 a stop is set, taken down on the account's page, and set again before the first setting is answered: the last tap's stands", one.done && down?.ok === true && stands.length === 1 && stands[0].id !== first && three.value?.ok === true && three.value.order.id === stands[0].id, [down, three.value, server.orders.map((o) => `${o.id} ${o.levelUsd} ${o.status}`)]);
        await all.unmount();
        await h.unmount();
      }
      {
        // Nobody answers the first at all; it is taken down, and that is slow to arrive. The same again finds the first one
        // standing still, and must not be content with that.
        const h = await onA();
        const d = { ...stop, priceUsd: 0.0388 };
        server.intercept = (req) => (isPlacing(req) ? (model(req), "network") : undefined);
        const lost = await placing(h, d);
        const gate = deferred<void>();
        server.intercept = async (req) => {
          if (req.method !== "DELETE") return undefined;
          await gate.promise;
          return asItIs(model(req));
        };
        const first = server.orders.at(-1)?.id ?? "";
        const down = start(() => h.out.current.cancel(first));
        await flush();
        await advance(1_000);
        const again = await within(500, () => h.out.current.place(d));
        gate.resolve();
        await flush();
        await advance(500);
        const stands = server.orders.filter(live);
        check("K33 a stop is placed unheard, taken down, and set again before that has come in: the last tap's stands, and it is told of that one", !lost.r.ok && lost.r.unsure === true && down.value?.ok === true && stands.length === 1 && stands[0].id !== first && again?.ok === true && again.order.id === stands[0].id, [lost.r, down.value, again, server.orders.map((o) => `${o.id} ${o.levelUsd} ${o.status}`)]);
        await h.unmount();
      }

      // ── K34: what one tap can end is an order of its own asset and kind ──
      // One slide sets a take profit and a stop. Each was taken for something by which the other may have ended: the same slide
      // again, with the answers to the first still on their way, put a new one of each in the place of the first.
      {
        const h = await onA();
        const gate = deferred<void>();
        server.intercept = async (req) => {
          if (!isPlacing(req)) return undefined;
          const answer = asItIs(model(req));
          await gate.promise;
          return answer;
        };
        const slide = [{ ...stop, kind: "take-profit" as const, priceUsd: 0.91 }, { ...stop, priceUsd: 0.0401 }];
        const taps: ReturnType<typeof start<Awaited<ReturnType<SpotOrders["place"]>>>>[] = [];
        for (const d of [...slide, ...slide]) {
          taps.push(start(() => h.out.current.place(d)));
          await flush();
          await advance(500);
        }
        gate.resolve();
        await flush();
        await advance(1_000);
        check("K34 one slide sets a take profit and a stop, and comes again before either is answered: each is placed ONCE, and every tap is told of the one that stands", placings().length === 2 && server.orders.length === 2 && server.orders.every(live) && taps.every((t, i) => t.value?.ok === true && t.value.order.id === server.orders[i % 2].id), [placings().length, taps.map((t) => t.value), server.orders.map((o) => `${o.id} ${o.kind} ${o.levelUsd} ${o.status}`)]);
        await h.unmount();
      }
      let its = 0.0401;
      type Page = ReturnType<typeof mountSpot>;
      const ENDS_ANOTHER: readonly [string, (h: Page, other: Page, shown: Record<"profit" | "buy", string>) => Promise<{ ok: boolean }>][] = [
        ["the take profit that is shown there is cancelled", (h, _other, shown) => h.out.current.cancel(shown.profit)],
        ["the take profit is cleared", (h) => h.out.current.clear("take-profit")],
        ["another take profit is set", (h) => h.out.current.place({ ...stop, kind: "take-profit", priceUsd: 0.94 })],
        ["a limit buy is changed", (h, _other, shown) => h.out.current.place({ ...draft, priceUsd: its - 0.03, replaces: shown.buy })],
        ["a stop is set on another token", (_h, other) => other.out.current.place({ ...stop, priceUsd: its })],
      ];
      for (const [what, between] of ENDS_ANOTHER) {
        const h = await onA();
        its = Math.round((its + 0.0001) * 1e4) / 1e4;
        const d = { ...stop, priceUsd: its };
        const profit = await placing(h, { ...stop, kind: "take-profit", priceUsd: 0.93 });
        const buy = await placing(h, { ...draft, priceUsd: its - 0.02 });
        const other = mountSpot(B);
        await other.mount();
        await flush();
        const shown = { profit: profit.r.ok ? profit.r.order.id : "", buy: buy.r.ok ? buy.r.order.id : "" };
        const net = slowToAnswer();
        const one = start(() => h.out.current.place(d));
        await flush();
        await advance(500);
        const did = await within(500, () => between(h, other, shown));
        const two = start(() => h.out.current.place(d));
        await flush();
        net.answer();
        await flush();
        await advance(1_000);
        const mine = server.orders.filter((o) => o.kind === "stop-loss" && o.asset.address === A.address);
        check(`K34 a stop is tapped twice before it is answered, and in between ${what}: ONE stop, placed once, and both taps are told of it`, did?.ok === true && mine.length === 1 && live(mine[0]) && [one, two].every((t) => t.value?.ok === true && t.value.order.id === mine[0].id), [did, one.value, two.value, server.orders.map((o) => `${o.id} ${o.kind} ${o.levelUsd} ${o.status}`)]);
        await other.unmount();
        await h.unmount();
      }
      {
        // Tapped again while the first tap's request is out, and its owner had set another one in between: the first is the
        // older wish, the second is the later word, and goes on by itself.
        const h = await onA();
        let tries = 0;
        server.intercept = (req) => (isPlacing(req) && (tries += 1) < 4 ? "network" : undefined);
        const one = start(() => h.out.current.place({ ...stop, priceUsd: 0.09 }));
        await flush();
        await advance(3_000);
        elsewhere({ levelUsd: "0.07" });
        await advance(3_000);
        server.intercept = null;
        const two = start(() => h.out.current.place({ ...stop, priceUsd: 0.09 }));
        await flush();
        await advance(2_000);
        check("K29 the same tap again, and another stop set in between: the first tap is told, the second is placed", one.value?.ok === false && one.value.code === "CHANGED_SINCE" && two.value?.ok === true && levels("stop-loss") === "0.09", [one.value, two.value, levels("stop-loss")]);
        await h.unmount();
      }
      {
        // The same order out of another wallet is another order: a key of its own, and the wallet said.
        const h = await onA();
        const mine = { ...draft, priceUsd: 0.0617 };
        server.intercept = (req) => (isPlacing(req) ? "network" : undefined);
        const unheard = await placing(h, mine);
        server.intercept = null;
        const other = await placing(h, { ...mine, wallet: "WaLLet2222222222222222222222222222222222222" });
        const sentLast = log.filter(isPlacing).at(-1)?.body;
        check("K32 the same order for another wallet is another order", !unheard.r.ok && other.r.ok && !unheard.keys.includes(other.keys[0]) && sentLast?.wallet === "WaLLet2222222222222222222222222222222222222", [unheard.keys, other.keys, sentLast]);
        await h.unmount();
      }
      {
        // A limit buy that nobody heard of stands all the same; its owner sees it, makes a limit sell of it, and then thinks
        // better of that. The buy they set last is a new wish, not the first one's request sent again.
        const h = await onA();
        const mine = { ...draft, priceUsd: 0.0619 };
        server.intercept = (req) => (isPlacing(req) ? (model(req), "network") : undefined);
        const unheard = await placing(h, mine);
        server.intercept = null;
        await doing(() => h.out.current.refresh());
        const there = server.orders.filter(live).map((o) => [o.kind, o.id]);
        await advance(3_000);
        const sell = await placing(h, { kind: "limit-sell", priceUsd: 0.3, usd: null, pct: 50, wallet: W, replaces: there[0]?.[1] });
        const sold = server.orders.filter(live).map((o) => o.kind).join();
        await advance(3_000);
        const back = await placing(h, { ...mine, replaces: sell.r.ok ? sell.r.order.id : undefined });
        const stands = server.orders.filter(live);
        check("K33 a limit buy is made a limit sell in one step", !unheard.r.ok && there.length === 1 && sell.r.ok && sold === "limit-sell" && log.filter(isInstead).length >= 1, [there, sell.r, sold]);
        check("K33 ... and that a buy again, the same as the first: a new order under a key of its own, and ONE stands", back.r.ok && stands.length === 1 && stands[0].kind === "limit-buy" && stands[0].id !== there[0]?.[1] && !unheard.keys.includes(back.keys[0]) && h.out.current.chart.length === 1, [back.r, back.keys, unheard.keys, stands.map((o) => o.id)]);
        await h.unmount();
      }
      {
        // A limit buy was placed and nobody heard it; asked for again for a week only, it is found and is to be changed. Just
        // then its owner changes it on another phone. The tap is told so, and that is the end of it: the next one is for a new
        // order, and does not go after the old one again.
        const h = await onA();
        const mine = { ...draft, priceUsd: 0.0613 };
        server.intercept = (req) => (isPlacing(req) ? (model(req), "network") : undefined);
        const unheard = await placing(h, mine);
        server.intercept = (req) => {
          if (isPlacing(req) && req.body?.replaces && !server.orders.some((o) => o.levelUsd === "0.07")) elsewhere({ kind: "limit-buy", side: "buy", sizeUsd: "50", sizePct: null, levelUsd: "0.07" });
          return undefined;
        };
        await advance(3_000);
        const week = nowMs + 7 * DAY;
        const told = await placing(h, { ...mine, expiresAt: week });
        const stands = levels("limit-buy");
        const then = await placing(h, { ...mine, expiresAt: week });
        check("K31 a limit buy that was changed elsewhere as a tap was changing it: the tap is told, and nothing is placed", !unheard.r.ok && unheard.r.unsure === true && !told.r.ok && told.r.code === "CHANGED_SINCE" && told.keys.length === 2 && stands === "0.07", [unheard.r, told.r, told.keys.length, stands]);
        check("K31 ... the next tap is for a new one: one request, under a key of its own, and it is placed", then.r.ok && then.keys.length === 1 && !told.keys.includes(then.keys[0]) && !unheard.keys.includes(then.keys[0]), [then.r, then.keys, told.keys, unheard.keys]);
        await h.unmount();
      }
      {
        // The page's own idea of the server's time: how many seconds ahead of the phone's it is. An answer that was long on its way
        // back says a time that is over, and one whose request was long on its way there says nothing amiss. Neither moves what
        // is known. Where an answer cannot be squared with that, the phone's clock has been set.
        const h = await onA(60_000);
        /** The list is read again, by a server whose clock is `off` ahead; `there` and `back`: how long each way takes. */
        const read = async (off: number, there = 0, back = 0) => {
          const takes = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : undefined);
          server.intercept = async (req) => {
            if (!isRead(req)) return undefined;
            await takes(there);
            const answer = { ...asItIs(model(req)), headers: { date: new Date(nowMs + off).toUTCString() } };
            await takes(back);
            return answer;
          };
          await within(there + back, () => h.out.current.refresh());
          server.intercept = null;
          return serverNow() - nowMs - off;
        };
        setClock(1_000 - (nowMs % 1_000)); // a whole second, as the header has it
        const seen = [await read(60_000), await read(60_000, 0, 12_000), await read(60_000, 12_000, 0), await read(60_000, 6_000, 6_000), await read(62_000)];
        check("K30 the page keeps the server's time as it knows it, however long an answer was on its way, and takes one that is truer", seen.join() === "0,0,0,0,0", seen);
        const set: number[] = [];
        for (const [ms, off] of [[5_000, 57_000], [3_600_000, -3_543_000], [-3_600_000, 57_000], [-3_000, 60_000]] as const) {
          setClock(ms);
          set.push(await read(off, 0, 200));
        }
        check("K30 ... and follows a phone's clock that is set, by seconds or by an hour, either way: never ahead of the server's, and a second behind it at most", set.length === 4 && set.every((ms) => ms <= 0 && ms >= -1_200), set);
        await h.unmount();
      }
      for (const [what, moves] of [["is moved", true], ["is cleared", false]] as const) {
        // The list is twelve seconds on its way back, and says the time it was made at. A stop that was set in between is not
        // younger than the next tap for that.
        const h = await onA();
        await placing(h, stop);
        await flush();
        const back = deferred<void>();
        let first = true;
        server.intercept = async (req) => {
          if (!first || !isRead(req)) return undefined;
          first = false;
          const answer = { ...asItIs(model(req)), headers: { date: new Date(nowMs).toUTCString() } };
          await back.promise;
          return answer;
        };
        const slow = start(() => h.out.current.refresh());
        await flush();
        await advance(8_000);
        const set = await placing(h, { ...stop, priceUsd: 0.07 });
        await advance(4_000);
        const held = !first && !slow.done;
        back.resolve();
        await flush();
        const then = moves ? await doing(() => h.out.current.place({ ...stop, priceUsd: 0.0821 })) : await doing(() => h.out.current.clear("stop-loss"));
        check(`K30 a stop ${what} just after an answer came in that had been long on its way back`, held && set.r.ok && then.ok && levels("stop-loss") === (moves ? "0.0821" : ""), [held, then, levels("stop-loss")]);
        await h.unmount();
      }
      for (const [what, setRight] of [["the answer says so", false], ["it is set right again before anybody has answered", true]] as const) {
        // The phone's clock was an hour fast when a stop was tapped. Once an answer has told the page the time, the next taps are
        // of now again, and in their order.
        const h = await onA();
        setClock(3_600_000);
        server.skewMs = -3_600_000;
        let lost = !setRight;
        server.intercept = (req) => {
          if (lost || !isPlacing(req)) return undefined;
          lost = true;
          return "network";
        };
        const early = start(() => h.out.current.place(stop));
        await flush();
        const said = [Number(log.filter(isPlacing)[0]?.body?.askedAt) - (nowMs - 3_600_000)];
        if (setRight) {
          setClock(-3_600_000);
          server.skewMs = 0;
        }
        await advance(5_000);
        await doing(() => h.out.current.refresh());
        const arrive = heldUp(atLevel(0.09), 20);
        const one = start(() => h.out.current.place({ ...stop, priceUsd: 0.09 }));
        await flush();
        await advance(1_500);
        const two = await within(60, () => h.out.current.place({ ...stop, priceUsd: 0.0821 }));
        arrive();
        await flush();
        await advance(60);
        said.push(...log.filter(isPlacing).slice(-2).map((r) => Number(r.body?.askedAt) - (r.at + (server.skewMs ?? 0))));
        check(`K30 a tap on a clock that is an hour fast (${what}), and then two more: the later one is still the later one`, early.done && early.value?.ok === !setRight && two?.ok === true && one.value?.ok === false && one.value.code === "CHANGED_SINCE" && levels("stop-loss") === "0.0821" && said.length === 3 && said[0] > 3_599_000 && said.slice(1).every((ms) => ms <= 0 && ms > -1_000), [early.value, one.value, two, levels("stop-loss"), said]);
        if (!setRight) setClock(-3_600_000);
        await h.unmount();
      }
      await rightTime();
    }
    {
      // An order is CHANGED: the new one takes the place of the one it names, in one request, however often that goes out.
      const { h, first } = await unheard(true);
      server.intercept = null;
      await placing(h, draft);
      const old = server.orders.filter(live)[0].id;
      const moved = { ...draft, priceUsd: 0.07, replaces: old };
      const at = () => server.orders.filter(live).map((o) => o.levelUsd).join();
      server.intercept = (req) => (isPlacing(req) ? PRICE_THERE : undefined);
      const no = await placing(h, moved);
      check("K18 an order is changed, and the new one is refused: the old one stands, at the server and on the screen", !no.r.ok && no.r.message === "Set it under today's price" && at() === "0.1" && h.out.current.orders.filter((o) => o.status === "open").map((o) => o.levelUsd).join() === "0.1", [no.r, at(), h.out.current.orders.map((o) => `${o.levelUsd} ${o.status}`)]);
      let lost = 0;
      server.intercept = (req) => {
        if (!isPlacing(req) || (lost += 1) > 1) return undefined;
        model(req);
        return "network";
      };
      const from = log.length;
      const yes = start(() => h.out.current.place(moved));
      await flush();
      await advance(1_000);
      const sent = log.slice(from).filter(isPlacing);
      check("K18 ... and where it is taken: it has the old one's place, though its first answer was lost", yes.value?.ok === true && at() === "0.07" && sent.length === 2 && sent.every((r) => r.body?.replaces === old) && new Set(sent.map((r) => r.body?.idempotencyKey)).size === 1 && first.keys[0] !== sent[0].body?.idempotencyKey, [yes.value, at(), sent.map((r) => r.body)]);
      check("K18 ... on the screen too", h.out.current.orders.filter((o) => o.status === "open").map((o) => o.levelUsd).join() === "0.07", h.out.current.orders.map((o) => `${o.levelUsd} ${o.status}`));
      // And that one on other terms still, with the last answer lost: it takes the place of the one that stands NOW.
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        model(req);
        return "network";
      };
      const last = { ...moved, priceUsd: 0.06, replaces: server.orders.filter(live)[0].id };
      await placing(h, last);
      const now = server.orders.filter(live)[0].id;
      server.intercept = null;
      const changed = await placing(h, { ...last, expiresAt: nowMs + 7 * DAY });
      check("K18 ... changed once more, unheard, and then on other terms: ONE stands, on those", changed.r.ok && at() === "0.06" && standing()[0] === `${changed.r.order.id} 7` && changed.r.order.id !== now && log.filter(isPlacing).at(-1)?.body?.replaces === now, [changed.r, standing(), log.filter(isPlacing).at(-1)?.body]);
      // The same figures as an order of its own are another wish, and not the one that was to take a place.
      const figures = { ...draft, priceUsd: 0.05 };
      server.intercept = (req) => (isPlacing(req) && req.body?.replaces ? (model(req), "network") : undefined);
      await placing(h, { ...figures, replaces: standing()[0].split(" ")[0] });
      const one = standing().length === 1 && at() === "0.05";
      const beside = await placing(h, figures);
      check("K18 ... changed, and nobody answered: the same figures as an order of its own are a second one", one && beside.r.ok && at() === "0.05,0.05" && log.filter(isPlacing).at(-1)?.body?.replaces === undefined, [one, standing(), beside.r]);
      await h.unmount();
    }
    {
      // A date counted from the tap: a second tap a minute and a half behind the first asks for the same.
      const { h } = await unheard(true);
      server.orders[0].status = "cancelled";
      const from = nowMs;
      server.intercept = (req) => (isPlacing(req) && nowMs - from < 80_000 ? "network" : undefined);
      const inAMonth = () => ({ ...draft, expiresAt: nowMs + 30 * 86_400_000 });
      const one = start(() => h.out.current.place(inAMonth()));
      await flush();
      await advance(79_000);
      const gate = deferred<void>();
      server.intercept = async (req) => {
        if (!isPlacing(req)) return undefined;
        const said = model(req);
        if (said.status === 201) await gate.promise;
        return said;
      };
      await advance(11_000);
      const two = start(() => h.out.current.place(inAMonth()));
      await flush();
      gate.resolve();
      await flush();
      await advance(1_000);
      check("K16 two taps a minute and a half apart, each with a date counted from itself: ONE order, placed once", server.orders.length === 2 && standing().length === 1 && [one, two].every((p) => toldOf(p) === standing()[0]), [server.orders.map((o) => `${o.id} ${o.status}`), [one, two].map(toldOf)]);
      await h.unmount();
    }
    for (const [what, d, held, left] of [
      ["the answer that the first one had ended", draft, isPlacing, []],
      ["the answer that the first one stands on other terms", shorter, isPlacing, ["30"]],
    ] as const) {
      // What a tap asks for is about now, whichever of its steps the page sleeps in: nothing more goes out when it wakes.
      const { h } = await unheard(true);
      if (d === draft) server.orders[0].status = "cancelled";
      const gate = deferred<void>();
      server.intercept = async (req) => {
        if (!held(req)) return undefined;
        const said = asItIs(model(req));
        await gate.promise;
        return said;
      };
      const p = start(() => h.out.current.place(d));
      await flush();
      await advance(100);
      nowMs += 3 * 60_000;
      const before = log.length;
      gate.resolve();
      server.intercept = null;
      await flush();
      await advance(10_000);
      const wrote = log.slice(before).filter((r) => r.method === "DELETE" || isPlacing(r)).length;
      const now = standing().map((x) => x.split(" ")[1]);
      check(`K13 asleep for three minutes with ${what} on its way: nothing goes out when it wakes, and its owner is told to try again`, wrote === 0 && now.join() === left.join() && p.done && p.value?.ok === false && p.value.message === "Sigma didn't answer. Try again in a moment.", [wrote, now, p.value]);
      const again = await placing(h, d);
      check(`K13 ... and tried again, there is ONE, on the terms asked for (${what})`, again.r.ok && standing().length === 1 && standing()[0] === `${again.r.order.id} ${d === draft ? 30 : 7}`, [standing(), again.r]);
      await h.unmount();
    }
    {
      const { h, first } = await unheard(false);
      await advance(spot.PLACE_AGAIN_MS + 60_000);
      const again = await placing(h, draft);
      check("K7 after ten minutes it is a new placement", again.r.ok && again.keys[0] !== first.keys[0], [first.keys, again.keys]);
      await h.unmount();
    }
    {
      // The phone sets its clock back an hour between the two.
      const { h, first } = await unheard(true);
      setClock(-3_600_000);
      const again = await placing(h, draft);
      check("K7 on a clock that was set back it is still the same placement, and ONE order", again.r.ok && again.keys[0] === first.keys[0] && server.orders.length === 1, [first.keys, again.keys, server.orders.length]);
      setClock(3_600_000);
      await h.unmount();
    }
    {
      // Told to try again each time, its owner does: the ten minutes are from the last time, and not from the first.
      const { h, first } = await unheard(true);
      const since = nowMs;
      server.intercept = (req) => (isPlacing(req) ? "network" : undefined);
      for (let n = 0; n < 3; n += 1) {
        await advance(4 * 60_000);
        await placing(h, draft);
      }
      server.intercept = null;
      const last = await placing(h, draft);
      check("K7 its owner keeps trying for longer than that: still the same placement, and ONE order", nowMs - since > spot.PLACE_AGAIN_MS && last.r.ok && last.keys[0] === first.keys[0] && server.orders.length === 1, [first.keys, last.keys, server.orders.length]);
      await h.unmount();
    }
    {
      // Tapped twice, the second time before the first is answered.
      resetServer();
      const h = mountSpot(A);
      await h.mount();
      await flush();
      const gate = deferred<void>();
      server.intercept = async (req) => {
        if (isPlacing(req)) await gate.promise;
        return undefined;
      };
      const [one, two] = [start(() => h.out.current.place(draft)), start(() => h.out.current.place(draft))];
      await flush();
      const early = one.done || two.done;
      gate.resolve();
      await flush();
      const ids = [one, two].map((p) => (p.value?.ok ? p.value.order.id : "none"));
      check("K8 tapped twice while the first is on its way: asked for once, ONE order, and both are told of it", !early && keysOf().length === 1 && server.orders.length === 1 && ids.every((id) => id === server.orders[0].id), [keysOf(), ids]);
      const third = await placing(h, draft);
      check("K8 ... and the next one after that is another", third.r.ok && server.orders.length === 2 && new Set(keysOf()).size === 2, keysOf());
      await h.unmount();
    }
    {
      // Tapped again while the page waits to ask once more: it is asked now. And one that had been placed and ended by
      // then is what both taps are told of: nobody asked for two.
      for (const ended of [false, true]) {
        resetServer();
        const h = mountSpot(A);
        await h.mount();
        await flush();
        let tries = 0;
        server.intercept = (req) => {
          if (!isPlacing(req)) return undefined;
          if ((tries += 1) === 1) model(req);
          return tries < 6 ? "network" : undefined;
        };
        const one = start(() => h.out.current.place(draft));
        await flush();
        for (let s = 0; s < 20; s += 1) await advance(1_000); // five tries are lost, the next one is ten seconds away
        const before = [tries, one.done];
        if (ended) server.orders[0].status = "cancelled";
        const two = start(() => h.out.current.place(draft));
        await flush();
        const ids = [one, two].map((p) => (p.value?.ok ? p.value.order.id : "none"));
        check(`K8 tapped again in a pause${ended ? ", the first one having ended" : ""}: it is asked for at once, and both are told the same`, before.join() === "5,false" && tries === 6 && ids.every((id) => id === server.orders[0].id) && server.orders.length === 1, [before, tries, ids, server.orders.length]);
        await h.unmount();
      }
    }
    {
      // The page was left while the first was on its way, and opened again.
      resetServer();
      const h1 = mountSpot(A);
      await h1.mount();
      await flush();
      let tries = 0;
      server.intercept = (req) => {
        if (!isPlacing(req)) return undefined;
        if ((tries += 1) === 1) model(req); // placed, and nobody hears of it
        return "network";
      };
      const p = start(() => h1.out.current.place(draft));
      await flush();
      await h1.unmount();
      const h2 = mountSpot(A);
      await h2.mount();
      server.intercept = null;
      const again = await placing(h2, draft);
      await advance(RESEND_FOR_MS);
      check("K9 left while it is on its way, and asked for again on the page opened next: the same placement, and ONE order", again.r.ok && again.keys.length === 1 && new Set(keysOf()).size === 1 && server.orders.length === 1 && p.done, [keysOf(), server.orders.length]);
      await h2.unmount();
    }
  }
  // ── The page stands still between two tries ──
  // What a tap asks for is about now. A phone that is locked in one of the
  // pauses sends nothing when it wakes: its owner may have done something else
  // about that order since, on another screen.
  {
    /** The clock goes on, and no timer fires before the page wakes. */
    const sleep = (ms: number) => void (nowMs += ms);
    const isTakingDown = (req: Req) => req.method === "DELETE";
    const WRITES = [
      ["a limit buy being placed", isPlacing, (h: ReturnType<typeof mountSpot>) => h.out.current.place({ kind: "limit-buy", priceUsd: 0.07, usd: 61, pct: null, wallet: W })],
      ["an order being cancelled", isTakingDown, (h: ReturnType<typeof mountSpot>) => h.out.current.cancel(server.orders[0].id)],
      ["the stop loss being taken off", isTakingDown, (h: ReturnType<typeof mountSpot>) => h.out.current.clear("stop-loss")],
      ["a filled buy being put away", isTakingDown, (h: ReturnType<typeof mountSpot>) => h.out.current.putAway(server.orders[1].id)],
    ] as const;
    for (const [what, passes, goesOut] of [
      ["sleeps for three hours", () => sleep(3 * 3_600_000), false],
      ["sleeps until its two minutes are over", () => sleep(RESEND_FOR_MS), false],
      ["has its clock set back by an hour", () => setClock(-3_600_000), false],
      ["sleeps for half a minute", () => sleep(30_000), true],
    ] as const) {
      for (const [name, isIt, run] of WRITES) {
        resetServer();
        const bought = mkOrder({ status: "filled", held: true });
        server.orders.push(aStop(), bought, aStop({ parentId: bought.id, sizePct: null, sizeTokens: "1000" }));
        const h = mountSpot(A);
        await h.mount();
        await flush();
        const standing = () => server.orders.map((o) => `${o.kind} ${o.status}${o.held ? " held" : ""}`).join();
        const before = standing();
        let tries = 0;
        let lost = true;
        server.intercept = (req) => {
          if (!isIt(req)) return undefined;
          tries += 1;
          return lost ? "network" : undefined;
        };
        const p: { done: boolean; value: { ok: boolean; code?: string; message?: string; unsure?: true } | undefined } = start<{ ok: boolean; code?: string; message?: string; unsure?: true }>(() => run(h));
        await flush();
        await advance(100);
        check(`(W1 the first try of ${name} is lost)`, tries === 1 && !p.done, [tries, p.value]);
        lost = false;
        passes();
        await advance(10_000);
        const v = p.value;
        if (goesOut) check(`W1 the page ${what} with ${name}: it is still about now, and is done`, p.done && v?.ok === true && tries === 2 && standing() !== before, [tries, v, standing()]);
        else {
          check(`W1 the page ${what} with ${name}: nothing goes out when it wakes, and everything stands as it did`, tries === 1 && standing() === before, [tries, standing()]);
          check(`W1 ... and its owner is told that nobody answered, and to try again (${what}, ${name})`, p.done && v?.ok === false && v.code === "UNANSWERED" && v.unsure === true && v.message === "Sigma didn't answer. Try again in a moment.", v);
        }
        await h.unmount();
        if (what === "has its clock set back by an hour") setClock(3_600_000);
      }
    }
  }
  // A request its own page has stopped is over: nobody is waiting for it.
  {
    let runs = 0;
    const p = start(() =>
      sendUntilAnswered(() => {
        runs += 1;
        return Promise.reject(new OrdersError({ code: "ABORTED", status: 0, message: "-", unanswered: true }));
      })
    );
    await flush();
    await advance(RESEND_FOR_MS);
    check("W2 a request that was stopped is not sent again, and may have been carried out", runs === 1 && p.done && p.value?.ok === false && p.value.unsure === true, [runs, p.value]);
  }
  // A step of something longer (an order, once its money was swapped) whose turn comes too
  // late is not taken: it was not carried out, and that is said.
  {
    let runs = 0;
    const p = start(() => sendUntilAnswered(() => Promise.resolve((runs += 1)), { from: Date.now() - RESEND_FOR_MS - 1 }));
    await flush();
    const is = p.value;
    check("W3 a step whose turn comes too late is not taken, and says that it took too long", runs === 0 && p.done && is?.ok === false && !is.unsure && is.error.message === "Sigma took too long to answer. Try again in a moment.", [runs, is]);
  }
  // ── Paused while placing: the controls go at once ──
  {
    resetServer();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const before = h.out.current.canPlace("limit-buy");
    server.system = { ...SYSTEM, placing: false, watching: false };
    const list = deferred<void>();
    server.intercept = async (req) => {
      if (isPlacing(req)) return PAUSED;
      if (isRead(req)) await list.promise;
      return undefined;
    };
    const r = await doing(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    check("P1 a placement that was refused is not said to be the list's trouble", h.out.current.available && h.out.current.error === null, [h.out.current.available, h.out.current.error]);
    list.resolve();
    await flush();
    check("P1 paused meanwhile: refused in the server's words, and nothing more is offered", before && r.ok === false && !r.ok && r.code === "ORDERS_DISABLED" && !h.out.current.available && !h.out.current.canPlace("limit-buy") && h.out.current.error === null, [r, h.out.current.available]);
    await h.unmount();
  }
  // ── A read never undoes what was written while it was on its way ──
  {
    resetServer();
    const tp = mkOrder({ kind: "take-profit", side: "sell", sizeUsd: null, sizePct: 100, levelUsd: "2" });
    server.orders.push(tp);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const gates = [deferred<void>(), deferred<void>()];
    let held = 0;
    server.intercept = async (req) => {
      const gate = isRead(req) ? gates[held] : undefined;
      if (!gate) return undefined;
      held += 1;
      const answer = asItIs(model(req)); // decided now, heard later
      await gate.promise;
      return answer;
    };
    await advance(10_000);
    const placed = await doing(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    const cancelled = await doing(() => h.out.current.cancel(tp.id));
    const right = () => h.out.current.chart.length === 1 && placed.ok && h.out.current.chart[0].id === placed.order.id;
    check("V1 placed and cancelled while a look is out: the chart shows both at once", held === 1 && placed.ok && cancelled.ok && right(), h.out.current.chart);
    gates[0].resolve();
    await flush();
    check("V1 the look's older answer takes neither back, while the list behind it is still on its way", held === 2 && right(), [held, h.out.current.chart.map((o) => o.id)]);
    gates[1].resolve();
    await flush();
    check("V1 …nor after it", right(), h.out.current.chart.map((o) => o.id));
    check("V1 …and the list is read once more", paths().at(-1) === `GET /api/orders?chain=solana&address=${A.address}`, paths());
    await h.unmount();
  }
  // ── An order is only handed to the engine of its own token ──
  {
    resetServer();
    const theirs = aStop({ status: "triggered", asset: { kind: "launch", chain: B.chain, address: B.address, label: "PEPE" } });
    server.orders.push(theirs);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    const r = await doing(() => h.out.current.fill(theirs.id, tradeOf(sold, counter)));
    check("N1 an order for another token than the page's: refused by its name, and the engine is not called", r.status === "refused" && r.code === "OTHER_ASSET" && r.message === "This order is for PEPE. Open PEPE to fill it." && counter.calls.length === 0, r);
    check("N1 …and let go at once, ready to be slid on its own page", (server.orders[0].status as string) === "triggered" && reportsIn().length === 1 && reportsIn()[0].body?.outcome === "nothing-sent", reportsIn().map((x) => x.body));
    await h.unmount();
    const h2 = mountSpot(null);
    await h2.mount();
    const n = log.length;
    const r2 = await doing(() => h2.out.current.fill(theirs.id, tradeOf(sold, counter)));
    check("N2 a page with no token fills nothing and asks nothing", r2.status === "refused" && r2.code === "OTHER_ASSET" && counter.calls.length === 0 && log.length === n, r2);
    await h2.unmount();
  }
  // ── A slide nobody answered ──
  {
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => {
      if (!isBegin(req)) return undefined;
      model(req); // the server holds the order for it, and nobody hears
      return "network";
    };
    const counter = { calls: [] as unknown[][] };
    const f = start(() => h.out.current.fill(ready.id, tradeOf(sold, counter)));
    await flush();
    await advance(2_400);
    const asked = log.filter(isBegin).map((x) => x.body?.claimId);
    check("L1 a slide nobody answered is asked for three times with one token, and trades nothing", f.done && f.value?.status === "refused" && asked.length === 3 && new Set(asked).size === 1 && counter.calls.length === 0, [f.value?.status, asked.length]);
    check("L1 …and it is taken back at once: the order is ready again", (server.orders[0].status as string) === "triggered" && reportsIn()[0]?.body?.claimId === asked[0] && reportsIn()[0]?.body?.outcome === "nothing-sent", [server.orders[0].status, reportsIn().map((x) => x.body)]);
    server.intercept = null;
    const r = await doing(() => h.out.current.fill(ready.id, tradeOf(sold, counter)));
    check("L2 the next slide is a new one, and fills", r.status === "filled" && counter.calls.length === 1 && log.filter(isBegin).at(-1)?.body?.claimId !== asked[0], r.status);
    await advance(70_000);
    check("L2 …and then nothing is owed", !owesReports());
    await h.unmount();
  }
  // ── An earlier try is still being looked at ──
  {
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const counter = { calls: [] as unknown[][] };
    server.intercept = (req) => (isBegin(req) ? { status: 409, json: { error: "BUSY", message: SLIDE_CHECKING } } : undefined);
    const r = await doing(() => h.out.current.fill(ready.id, tradeOf(sold, counter)));
    check("B1 a slide while the last one is still being looked at: refused in the server's words, once, and nothing is traded", r.status === "refused" && r.code === "BUSY" && r.message === SLIDE_CHECKING && counter.calls.length === 0 && log.filter(isBegin).length === 1 && !owesReports(), r);
    check("B1 …and the order stays on the chart, ready", h.out.current.chart.length === 1 && h.out.current.orders[0].status === "triggered", h.out.current.orders.map((o) => o.status));
    // the last one's trade has been found
    server.intercept = (req) => {
      if (!isBegin(req)) return undefined;
      server.orders[0].status = "filled";
      return { status: 409, json: { error: "ALREADY_FILLED", message: refusal("ALREADY_FILLED").message } };
    };
    const r2 = await doing(() => h.out.current.fill(ready.id, tradeOf(sold, counter)));
    await flush();
    check("B2 …and once its trade is found: told that it filled, off the chart, and nothing is traded twice", r2.status === "refused" && r2.code === "ALREADY_FILLED" && counter.calls.length === 0 && h.out.current.chart.length === 0 && h.out.current.orders[0]?.status === "filled", [r2, h.out.current.orders.map((o) => o.status)]);
    await h.unmount();
  }
  // ── What a slide owes the server outlives its page ──
  {
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const counter = { calls: [] as unknown[][] };
    const f = start(() => h.out.current.fill(ready.id, tradeOf(sold, counter)));
    await flush();
    await h.unmount(); // the owner opened another token while the wallet was signing
    await advance(10_000);
    check("O1 the page went and the report never got through: it is still owed", f.done && f.value?.status === "working" && !f.value.recorded && owesReports(), f.value?.status);
    // another token's page, with nothing live on it
    const h2 = mountSpot(B);
    await h2.mount();
    await flush();
    const n = log.length;
    await advance(60_000);
    check("O2 a page with nothing live sends what is owed, again and again, and asks no more than it would otherwise", reportsIn(n).length === 2 && log.length === n + 3 && !paths(n).includes("POST /api/orders/check"), paths(n));
    server.intercept = null;
    await advance(60_000);
    check("O2 …until the server has it: the order is filled, by the trade's own id", (server.orders[0].status as string) === "filled" && reportsIn().at(-1)?.body?.txId === SIG && !owesReports(), server.orders[0].status);
    await advance(60_000);
    const quiet = log.length;
    await advance(300_000);
    check("O2 …and then that page is quiet again", log.length === quiet + 5 && log.slice(quiet).every(isRead) && counter.calls.length === 1, paths(quiet));
    await h2.unmount();
  }
  for (const [name, res] of [["signed out", SIGNED_OUT], ["stopped on the way", { status: 403, text: "<html>no</html>" }], ["a fault", { status: 500, json: { error: "INTERNAL" } }]] as [string, Res][]) {
    // O2b: the server takes no report for a while, for a reason that is not about this one
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? res : undefined);
    const f = start(() => h.out.current.fill(ready.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(10_000);
    const n = log.length;
    await advance(600_000);
    const sent = reportsIn(n).map((r) => r.at);
    const gaps = sent.slice(1).map((at, i) => at - sent[i]);
    check(`O2 a report the server cannot take for now (${name}): sent ever more seldom, not with every look`, f.value?.status === "working" && owesReports() && sent.length === 5 && gaps.every((g, i) => i === 0 || g >= 2 * gaps[i - 1] - 2_000), gaps);
    server.intercept = null;
    await h.unmount(); // the page leaving sends it
    await flush();
    check(`O2 …and it is taken as soon as it can be (${name})`, (server.orders[0].status as string) === "filled" && !owesReports(), server.orders[0].status);
  }
  {
    // the next page to open sends it, before anything is looked at
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const counter = { calls: [] as unknown[][] };
    const f = start(() => h.out.current.fill(ready.id, tradeOf(sold, counter)));
    await flush();
    await advance(10_000);
    const inHand = f.value;
    // the owner slides again while it is still owed
    server.intercept = null;
    const n = log.length;
    const again = await doing(() => h.out.current.fill(ready.id, tradeOf(sold, counter)));
    check("O3 a second slide sends the first one's report before it asks for itself, and trades nothing more", inHand?.status === "working" && isReport(log[n]) && log[n].body?.txId === SIG && isBegin(log[n + 1]) && again.status === "refused" && counter.calls.length === 1 && (server.orders[0].status as string) === "filled", [paths(n), again.status]);
    await h.unmount();
  }
  {
    // back on screen
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? NOT_READY : undefined);
    const f = start(() => h.out.current.fill(ready.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(10_000);
    check("O4 a report the server could not take at that moment is owed, not dropped", f.done && f.value?.status === "working" && owesReports(), f.value?.status);
    await act(async () => {
      setVisible(false);
      await settle();
    });
    const n = log.length;
    await advance(20 * 60_000);
    check("O4 hidden: nothing is asked", log.length === n, paths(n));
    server.intercept = null;
    await act(async () => {
      setVisible(true);
      await settle();
    });
    await flush();
    check("O4 back on screen, twenty minutes later: it is sent at once, however old", reportsIn(n).length === 1 && (server.orders[0].status as string) === "filled" && !owesReports(), paths(n));
    await h.unmount();
  }
  {
    // leaving
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const f = start(() => h.out.current.fill(ready.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(6_000); // its own four tries are over
    server.intercept = null;
    const n = log.length;
    await h.unmount();
    await flush();
    check("O5 a page that is leaving sends what is owed as it goes", f.value?.status === "working" && reportsIn(n).length === 1 && (server.orders[0].status as string) === "filled" && !owesReports(), [f.value?.status, paths(n)]);
  }
  {
    // the next page to open sends it, another token's and with nothing live
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const f = start(() => h.out.current.fill(ready.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(6_000);
    await h.unmount(); // nothing gets through as it leaves either
    await flush();
    const list = deferred<void>();
    server.intercept = async (req) => {
      if (isRead(req)) await list.promise;
      return undefined;
    };
    const n = log.length;
    const h2 = mountSpot(B);
    await h2.mount();
    await flush();
    check("O6 the next page to open sends it as it opens, without waiting for its own list", f.value?.status === "working" && reportsIn(n).length === 1 && (server.orders[0].status as string) === "filled" && !owesReports() && h2.out.current.loading, [paths(n), h2.out.current.loading]);
    check("O6 …and does not show that order as one of its own", h2.out.current.orders.length === 0, h2.out.current.orders);
    list.resolve();
    await flush();
    check("O6 …then or later", h2.out.current.available && h2.out.current.orders.length === 0, h2.out.current.orders);
    await h2.unmount();
  }
  // ── A write on the token the page has left ──
  {
    resetServer();
    server.orders.push(mkOrder({ asset: { kind: "launch", chain: B.chain, address: B.address, label: "PEPE" } }));
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const answered = deferred<void>();
    const looked = deferred<void>();
    server.intercept = async (req) => {
      if (isPlacing(req)) await answered.promise;
      if (req.path === "/api/orders/check") await looked.promise;
      return undefined;
    };
    const p = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    await h.set({ asset: B });
    await advance(10_000); // the new token's look is out, and slow
    answered.resolve(); // and only now is the old token's placement answered
    await flush();
    check("G1 a placement answered after the page moved on is still told, and shows on no other token", p.done && p.value?.ok === true && h.out.current.orders.length === 1 && h.out.current.orders[0].asset.address === B.address, [p.value, h.out.current.orders.length]);
    const n = log.length;
    const r = start(() => h.out.current.refresh());
    await flush();
    looked.resolve();
    await flush();
    check("G2 …and does not take the new token's place in the queue: a refresh still reads", r.done && paths(n).join() === `GET /api/orders?chain=robinhood&address=${B.address}`, paths(n));
    await h.unmount();
  }
  {
    // G3: a tap made on one token's screen, carried out once the page shows another
    resetServer();
    const [ours, theirs] = [aStop(), aStop({ asset: { kind: "launch", chain: B.chain, address: B.address, label: "PEPE" } })];
    server.orders.push(ours, theirs);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const tapped = h.out.current;
    await h.set({ asset: B });
    await flush();
    const n = log.length;
    const placed = await doing(() => tapped.place({ kind: "limit-buy", priceUsd: 0.1, usd: 50, pct: null, wallet: W }));
    await flush();
    const asset = log.slice(n).find(isPlacing)?.body?.asset;
    check("G3 a draft made on one token's screen is an order for that token, whatever is shown by then", placed.ok && JSON.stringify(asset) === JSON.stringify(A) && placed.order.asset.address === A.address, [asset, placed]);
    const cleared = await doing(() => tapped.clear("stop-loss"));
    await flush();
    check("G3 …and the stop taken off is that token's", cleared.ok && cleared.cancelled === 1 && (ours.status as string) === "cancelled" && theirs.status === "open", [cleared, ours.status, theirs.status]);
    const stop = await doing(() => tapped.place({ kind: "stop-loss", priceUsd: 0.05, usd: null, pct: 100, wallet: W }));
    await flush();
    const asked = log.filter(isPlacing).at(-1)?.body;
    check("G3 …and a stop placed for it names nothing of the token that is shown by then", stop.ok && stop.order.asset.address === A.address && asked?.replaces === undefined && theirs.status === "open", [stop, asked]);
    check("G3 …and nothing of either shows on the token that is on screen", h.out.current.orders.map((o) => o.id).join() === theirs.id && h.out.current.chart.length === 1, h.out.current.orders.map((o) => o.id));
    await h.unmount();
  }
  check("still: no two reads were ever in flight at once, whatever hung", maxReadsInFlight <= 1, maxReadsInFlight);

  // ── The account's view ──
  {
    resetServer();
    const waiting = mkOrder();
    const ready = mkOrder({ status: "triggered" });
    const filling = mkOrder({ status: "filling", asset: { kind: "launch", chain: B.chain, address: B.address, label: "PEPE" } });
    const oldEnd = mkOrder({ status: "cancelled", closed: { at: new Date(T0 - 86_400_000).toISOString(), reason: "user" } });
    const newEnd = mkOrder({ status: "filled", fill: { startedAt: null, reported: false, ref: "sig:x", filledAt: new Date(T0 - 60_000).toISOString(), tokens: null, usd: null, priceUsd: null }, closed: { at: new Date(T0 - 60_000).toISOString(), reason: null } });
    server.orders.push(waiting, oldEnd, ready, newEnd, filling);
    const h = mountAccount();
    await h.mount();
    await flush();
    check("A1 one list of everything", paths().join() === "GET /api/orders", paths());
    check("A1 live first (ready, being filled, waiting), then ended, most recent first", h.out.current.orders.map((o) => o.id).join() === [ready.id, filling.id, waiting.id, newEnd.id, oldEnd.id].join() && h.out.current.live.length === 3 && h.out.current.ended.length === 2 && h.out.current.available, h.out.current.orders.map((o) => `${o.id}:${o.status}`));
    await advance(29_999);
    check("A2 gently: not before thirty seconds", log.length === 1);
    await advance(1);
    check("A2 then the list again, never a look", paths(1).join() === "GET /api/orders", paths(1));
    await act(async () => {
      setVisible(false);
      await settle();
    });
    await advance(120_000);
    check("A2 hidden: nothing", log.length === 2);
    await act(async () => {
      setVisible(true);
      await settle();
    });
    await flush();
    check("A2 back on screen: read once", log.length === 3, paths());
    const n = log.length;
    const r = await doing(() => h.out.current.cancel(waiting.id));
    check("A3 cancel: ok after the server, then the list", r.ok === true && paths(n).join() === `DELETE /api/orders/${waiting.id},GET /api/orders` && h.out.current.live.length === 2, [r, paths(n)]);
    server.intercept = () => SIGNED_OUT;
    await advance(30_000);
    await advance(60_000);
    check("A4 refused twice running: what was read stays, with the reason said", h.out.current.available && h.out.current.live.length === 2 && h.out.current.error === "Sign in to use orders.", [h.out.current.available, h.out.current.error]);
    await advance(120_000);
    check("A4 refused three times running: signed out, and nothing is shown", !h.out.current.available && h.out.current.orders.length === 0 && h.out.current.error === null, [h.out.current.available, h.out.current.orders.length]);
    const m = log.length;
    await advance(600_000);
    check("A4 and asked for ever more seldom", log.length - m >= 2 && log.length - m <= 4 && log.slice(m).every(isRead), paths(m));
    server.intercept = null;
    await advance(300_000);
    check("A4 once the server answers, the orders are back by themselves", h.out.current.available && h.out.current.live.length === 2, [h.out.current.available, h.out.current.live.length]);
    await h.unmount();
  }
  {
    // two refusals, an answer, two refusals, an answer …
    resetServer();
    server.orders.push(aStop());
    const h = mountAccount();
    await h.mount();
    await flush();
    let n = 0;
    const from = h.out.seen.length;
    server.intercept = (req) => (isRead(req) && (n += 1) % 3 !== 0 ? SIGNED_OUT : undefined);
    await advance(20 * 60_000);
    check("A9 refused again and again, never three times running: the stop never leaves the account's view", n > 6 && h.out.seen.slice(from).every((v) => v.available && v.live.length === 1), [n, h.out.seen.slice(from).filter((v) => !v.available).length]);
    await h.unmount();
  }
  {
    // the account's view: a list that hangs, and one that is older than a cancel
    resetServer();
    const stop = aStop();
    server.orders.push(stop, mkOrder());
    const h = mountAccount();
    await h.mount();
    await flush();
    const gates = [deferred<void>(), deferred<void>()];
    let held = 0;
    server.intercept = async (req) => {
      const gate = isRead(req) ? gates[held] : undefined;
      if (!gate) return undefined;
      held += 1;
      const answer = asItIs(model(req));
      await gate.promise;
      return answer;
    };
    await advance(30_000);
    const c = start(() => h.out.current.cancel(stop.id));
    await flush();
    check("A6 a list that hangs does not hold a cancel's answer", held === 1 && c.done && c.value?.ok === true && h.out.current.live.length === 1, [c.done, h.out.current.live.length]);
    gates[0].resolve();
    await flush();
    check("A6 …and its older answer does not bring the order back, while the list behind it is still on its way", held === 2 && h.out.current.live.length === 1 && h.out.current.ended[0]?.id === stop.id, [held, h.out.current.live.length]);
    gates[1].resolve();
    await flush();
    check("A6 …nor after it", h.out.current.live.length === 1 && h.out.current.ended[0]?.id === stop.id, h.out.current.live.length);
    server.intercept = (req) => (isRead(req) ? never : undefined);
    const n = log.length;
    await advance(180_000);
    check("A6 a list that never answers is let go, and asked for again", log.slice(n).filter(isRead).length >= 2 && h.out.current.live.length === 1 && h.out.current.error === "Sigma took too long to answer. Try again in a moment.", [paths(n), h.out.current.error]);
    await h.unmount();
  }
  {
    // the account's view sends what a token's page could not
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const page = mountSpot(A);
    await page.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const f = start(() => page.out.current.fill(ready.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(10_000);
    await page.unmount();
    await flush();
    server.intercept = null;
    const n = log.length;
    const h = mountAccount();
    await h.mount();
    await flush();
    check("A7 the account's view sends what a token's page could not, as it opens, and shows the order filled", f.value?.status === "working" && reportsIn(n).length === 1 && h.out.current.ended.length === 1 && h.out.current.ended[0].status === "filled" && !owesReports(), [paths(n), h.out.current.orders.map((o) => o.status)]);
    await h.unmount();
  }
  {
    // what is owed is answered while the account's first list is on its way
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const page = mountSpot(A);
    await page.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const f = start(() => page.out.current.fill(ready.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(6_000);
    await page.unmount();
    const list = deferred<void>();
    let held = 0;
    server.intercept = async (req) => {
      if (!isRead(req) || (held += 1) > 1) return undefined;
      const answer = asItIs(model(req)); // still being filled, as it says
      await list.promise;
      return answer;
    };
    const h = mountAccount();
    await h.mount();
    await flush();
    check("A11 the account's first list is slow, and the report is answered meanwhile", f.value?.status === "working" && !owesReports() && h.out.current.loading, [owesReports(), h.out.current.loading]);
    list.resolve();
    await flush();
    check("A11 …that list is older than the answer: it is read again, and the order is shown filled", held === 2 && !h.out.current.loading && h.out.current.available && h.out.current.live.length === 0 && h.out.current.ended[0]?.status === "filled", [held, h.out.current.loading, h.out.current.orders.map((o) => o.status)]);
    await h.unmount();
  }
  for (const [name, ended] of [
    ["the order is still being filled", false],
    ["the order has ended and nothing is live", true],
  ] as const) {
    // the account's view is open already, and the server cannot be told yet
    resetServer();
    const ready = aStop({ status: "triggered" });
    server.orders.push(ready);
    const page = mountSpot(A);
    await page.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const f = start(() => page.out.current.fill(ready.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(6_000);
    await page.unmount();
    if (ended) server.orders[0].status = "failed";
    const h = mountAccount();
    await h.mount();
    await flush();
    const n = log.length;
    await advance(29_000);
    check(`A7 ${name}: what is owed is sent again by the account's view`, f.value?.status === "working" && reportsIn(n).length === 1 && owesReports(), paths(n));
    server.intercept = null;
    await advance(120_000);
    check(`A7 ${name}: …until the server has answered it`, !owesReports(), paths(n));
    await h.unmount();
  }
  {
    // a cancel nobody answered, from the account's view
    resetServer();
    const stop = aStop();
    server.orders.push(stop);
    const h = mountAccount();
    await h.mount();
    await flush();
    server.intercept = (req) => (req.method === "DELETE" ? "network" : undefined);
    const c = start(() => h.out.current.cancel(stop.id));
    await flush();
    await advance(UNHEARD_MS);
    check("A10 a cancel nobody answered: its owner is told to try again, and the order is still shown", c.done && c.value?.ok === false && !c.value.ok && c.value.message === "Sigma didn't answer. Try again in a moment." && h.out.current.live.length === 1, c.value);
    await h.unmount();
  }
  {
    resetServer();
    server.system = { ...SYSTEM, watching: false };
    const h = mountAccount();
    await h.mount();
    await flush();
    check("A8 nothing is watching and nothing is live: the account's view offers nothing", !h.out.current.available && h.out.current.error === null, h.out.current.system);
    await h.unmount();
  }
  {
    resetServer();
    server.system = { ...SYSTEM, placing: false, watching: false };
    server.orders.push(mkOrder({ status: "filled" }));
    const h = mountAccount();
    await h.mount();
    await flush();
    check("A5 placing off and nothing live: the account's view offers nothing", !h.out.current.available && h.out.current.error === null && h.out.current.ended.length === 1);
    await h.unmount();
    resetServer();
    server.system = { ...SYSTEM, placing: false, watching: false };
    server.orders.push(mkOrder());
    const h2 = mountAccount();
    await h2.mount();
    await flush();
    check("A5 placing off with a live order: shown, so it can be taken down", h2.out.current.available && h2.out.current.live.length === 1);
    await h2.unmount();
  }
  {
    resetServer();
    server.orders.push(mkOrder({ status: "cancelled" }));
    const h = mountAccount({ pollMs: 1 });
    await h.mount();
    await flush();
    const since = nowMs;
    await advance(120_000);
    check("A2 nothing live: read once a minute", pacing(1, since) === "60,60", pacing(1, since));
    server.orders.push(aStop());
    await advance(60_000);
    check("A2 …and an order placed on another device shows up by itself", h.out.current.live.length === 1, h.out.current.live.length);
    await h.unmount();
  }
  {
    // the account's view: buys that are held
    resetServer();
    const older = aHeld();
    await advance(1_000);
    const newer = aHeld({ asset: { kind: "launch", chain: B.chain, address: B.address, label: "PEPE" }, tpPct: null });
    const waiting = mkOrder();
    const over = mkOrder({ status: "cancelled", closed: { at: new Date(nowMs).toISOString(), reason: "user" } });
    server.orders.push(waiting, over);
    const h = mountAccount();
    await h.mount();
    await flush();
    const v = h.out.current;
    check("A12 what is live, then what is held (the latest first), then what has ended", v.held.map((o) => o.id).join() === [newer.id, older.id].join() && v.live.length === 4 && v.ended.map((o) => o.id).join() === over.id && v.orders.length === 7 && v.orders.slice(4, 6).every((o) => o.held), v.orders.map((o) => [o.id, o.status, o.held]));
    check("A12 both fills are news here too", v.justFilled.length === 2 && v.justFilled[0].id === newer.id, v.justFilled.map((o) => o.id));
    const n = log.length;
    const kept1 = await doing(() => h.out.current.cancel(older.id));
    check("A12 a cancel never puts a held buy away", !kept1.ok && paths(n)[0] === `DELETE /api/orders/${older.id}` && h.out.current.held.length === 2 && h.out.current.live.length === 4, [kept1, paths(n)]);
    const m = log.length;
    server.intercept = (req) => (isRead(req) ? never : undefined);
    const r = await doing(() => h.out.current.putAway(older.id));
    check("A12 putting it away takes its exits off the screen at once, before the list behind it has come", r.ok && h.out.current.held.length === 1 && h.out.current.live.length === 2, h.out.current.live.map((o) => o.id));
    server.intercept = null;
    await advance(16_000);
    check("A12 a held buy is put away by name, and its exits go with it", r.ok && paths(m)[0] === `DELETE /api/orders/${older.id}?held=1` && h.out.current.held.length === 1 && h.out.current.live.every((o) => o.parentId !== older.id) && h.out.current.live.length === 2, [paths(n), h.out.current.live.map((o) => o.id)]);
    const c = await doing(() => h.out.current.cancel(waiting.id));
    check("A12 and one that waits is cancelled", c.ok && paths().at(-2) === `DELETE /api/orders/${waiting.id}` && h.out.current.live.length === 1, paths().slice(-3));
    await act(async () => {
      h.out.current.sawFill(newer.id);
      h.out.current.sawFill(older.id);
      await settle();
    });
    check("A12 a fill that was shown is no news", h.out.current.justFilled.length === 0);
    await h.unmount();
    // Orders are off, and one buy is held: its owner can still put it away.
    resetServer();
    server.system = { ...SYSTEM, placing: false, watching: false };
    aHeld({ tpPct: null, slPct: null });
    const h2 = mountAccount();
    await h2.mount();
    await flush();
    check("A12 a held buy alone keeps the account's view there", h2.out.current.available && h2.out.current.held.length === 1 && h2.out.current.live.length === 0);
    await h2.unmount();
  }
  check("still: no two reads were ever in flight at once", maxReadsInFlight <= 1, maxReadsInFlight);

  // ── What can be placed here is the server's to say ──
  {
    resetServer();
    server.placeable = ["limit-buy"];
    const h = mountSpot({ ...A });
    await h.mount();
    await flush();
    const v = h.out.current;
    check("a stock: a limit buy is offered and no sell is", v.available && v.canPlace("limit-buy") && !v.canPlace("limit-sell") && !v.canPlace("take-profit") && !v.canPlace("stop-loss"), v.placeable);
    await h.unmount();
  }
  {
    resetServer();
    server.placeable = [];
    const h = mountSpot({ ...A });
    await h.mount();
    await flush();
    check("a token no order can be placed on: nothing is offered", !h.out.current.available && !h.out.current.canPlace("limit-buy") && h.out.current.error === null, h.out.current);
    const n = log.length;
    const since = nowMs;
    await advance(15 * 60_000);
    check("... and it is asked about again only every five minutes", pacing(n, since) === "300,300,300", pacing(n, since));
    await h.unmount();
    resetServer();
    server.placeable = [];
    server.orders.push(mkOrder());
    const h2 = mountSpot({ ...A });
    await h2.mount();
    await flush();
    check("... unless the owner has a live order there: shown, so it can be taken down", h2.out.current.available && !h2.out.current.canPlace("limit-buy"), h2.out.current.placeable);
    await h2.unmount();
  }
  {
    resetServer();
    server.system = { ...SYSTEM, placing: false };
    const h = mountSpot({ ...A });
    await h.mount();
    await flush();
    check("orders paused: no kind can be placed, whatever the asset takes", !h.out.current.canPlace("limit-buy") && !h.out.current.available, h.out.current);
    await h.unmount();
  }

  // ── What an answer changes is on screen with it, before the next list ──
  {
    // W1: the owner's own stop, filled by a slide, while no read gets through
    resetServer();
    const stop = aStop({ status: "triggered" });
    server.orders.push(stop);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isRead(req) ? never : undefined);
    const r = await doing(() => h.out.current.fill(stop.id, tradeOf(sold, { calls: [] })));
    check("W1 a slide that filled its order takes it off the chart and is news at once", r.status === "filled" && h.out.current.chart.length === 0 && h.out.current.justFilled.map((o) => o.id).join() === stop.id, [r.status, h.out.current.chart, h.out.current.justFilled.length]);
    await h.unmount();
  }
  {
    // W2: another stop takes the place of the one that stands
    resetServer();
    const old = aStop();
    server.orders.push(old);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isRead(req) ? never : undefined);
    const p = await doing(() => h.out.current.place({ kind: "stop-loss", priceUsd: 0.08, usd: null, pct: null, wallet: W }));
    check("W2 the stop it takes the place of leaves the chart with it", p.ok && h.out.current.chart.length === 1 && p.ok && h.out.current.chart[0].id === p.order.id, h.out.current.chart);
    await h.unmount();
  }
  {
    // W3: a report that was owed is answered
    resetServer();
    const stop = aStop({ status: "triggered" });
    server.orders.push(stop);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const f = start(() => h.out.current.fill(stop.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(10_000);
    const before = h.out.current.orders[0]?.status;
    server.intercept = (req) => (isRead(req) ? never : undefined);
    const n = log.length;
    await advance(60_000);
    check("W3 the answer to a report that was still owed is shown as it comes, not with the next list", f.value?.status === "working" && before === "filling" && reportsIn(n).length === 1 && h.out.current.chart.length === 0 && h.out.current.justFilled.length === 1, [before, h.out.current.orders.map((o) => o.status), reportsIn(n).length]);
    await h.unmount();
  }
  {
    // W4: put away on another device, while this one looks
    resetServer();
    const buy = aHeld();
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const drawn = h.out.current.chart.length;
    buy.held = false;
    for (const e of server.orders) if (e.parentId === buy.id) e.status = "cancelled";
    server.intercept = (req) => (req.method === "GET" ? never : undefined);
    await advance(10_000);
    check("W4 a held buy that a look does not name any more is off the chart at once", drawn === 1 && h.out.current.chart.length === 0 && paths().at(-1) === listed, [h.out.current.chart, paths().slice(-2)]);
    await h.unmount();
  }
  {
    // W5: the report never gets through, and meanwhile a list says how the order ended
    resetServer();
    const stop = aStop({ status: "triggered" });
    server.orders.push(stop);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const f = start(() => h.out.current.fill(stop.id, tradeOf(sold, { calls: [] })));
    await flush();
    await advance(1_000);
    fillIt(server.orders[0]); // the watcher found the trade by itself
    await doing(() => h.out.current.refresh());
    const known = h.out.current.orders[0]?.status;
    const out = f.done;
    server.intercept = (req) => (isReport(req) ? "network" : isRead(req) ? never : undefined);
    await advance(8_000);
    check("W5 the order a slide began with is not laid over the list that says it has filled", !out && known === "filled" && f.done && f.value?.status === "working" && h.out.current.orders[0]?.status === "filled" && h.out.current.chart.length === 0, [out, known, f.value?.status, h.out.current.orders.map((o) => o.status)]);
    server.intercept = null;
    await advance(120_000);
    await h.unmount();
  }
  {
    // W6: the same in the account's view: a buy that filled is not laid in without the stop that began with its fill
    resetServer();
    const buy = carrying({ status: "triggered" });
    server.orders.push(buy);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.intercept = (req) => (isReport(req) ? "network" : undefined);
    const f = start(() => h.out.current.fill(buy.id, tradeOf(() => ({ status: "done", done: { side: "buy", usd: 100, id: SIG, diamonds: 1 } }), { calls: [] })));
    await flush();
    await advance(10_000);
    await h.unmount();
    await advance(1_000);
    const a = mountAccount();
    await a.mount();
    await flush();
    const mid = a.out.current.live.map((o) => o.status).join();
    const seen = a.out.seen.length;
    server.intercept = (req) => (isRead(req) ? never : undefined);
    await advance(60_000);
    const pictures = a.out.seen.slice(seen).map((v) => [v.held.length, v.live.length].join("/"));
    check("W6 the account's view never shows a buy as held before the stop on it is there too", f.value?.status === "working" && mid === "filling" && !owesReports() && pictures.every((x) => x !== "1/0"), [mid, pictures]);
    await a.unmount();
  }
  {
    // W7: this browser showed it as waiting; the page that did is long gone
    resetServer();
    const o = mkOrder({ kind: "limit-sell", side: "sell", status: "filled", fill: { startedAt: null, reported: false, ref: "sig:x", filledAt: new Date(nowMs - 10 * 60 * 60_000).toISOString(), tokens: null, usd: null, priceUsd: null } });
    const other = mkOrder({ kind: "limit-sell", side: "sell", status: "filled", fill: { startedAt: null, reported: false, ref: "sig:y", filledAt: new Date(nowMs - 10 * 60 * 60_000).toISOString(), tokens: null, usd: null, priceUsd: null } });
    server.orders.push(o, other);
    kept.set("sigma:orders:stood", JSON.stringify([o.id]));
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("W7 a fill of the night is news to the browser that last showed the order as waiting, and only that one is", h.out.current.justFilled.map((x) => x.id).join() === o.id, h.out.current.justFilled.map((x) => x.id));
    await h.unmount();
  }
  // ── How long things may take ──
  {
    // T1: the claim is counted from the slide, not from the answer to it
    resetServer();
    const stop = aStop({ status: "triggered" });
    server.orders.push(stop);
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (!isBegin(req)) return undefined;
      const answer = asItIs(model(req));
      await gate.promise;
      return answer;
    };
    const f = start(() => h.out.current.fill(stop.id, tradeOf(() => new Promise(() => {}), { calls: [] })));
    await flush();
    await advance(20_000);
    gate.resolve();
    await flush();
    server.intercept = null;
    await advance(279_000);
    const early = f.done;
    await advance(1_500);
    check("T1 an engine that never answers is waited for until the server's own hold ends: five minutes from the slide", !early && f.done && f.value?.status === "working", [early, f.value?.status]);
    await h.unmount();
  }
  {
    // T2: clearing: two minutes for all of it
    resetServer();
    server.orders.push(aStop());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const began = nowMs;
    server.intercept = (req) => (req.query.get("live") === "1" ? (nowMs - began < 50_000 ? "network" : undefined) : req.method === "DELETE" ? "network" : undefined);
    const c = start(() => h.out.current.clear("stop-loss"));
    await flush();
    await advance(RESEND_FOR_MS + 1_000);
    const sent = log.filter((r) => r.method === "DELETE");
    check("T2 the list took most of a minute, and the cancel is not given two more of its own; the list read after it says that the stop still stands, and so does the answer", c.done && c.value?.ok === false && !c.value.ok && c.value.code === "BUSY" && c.value.unsure === undefined && sent.length > 0 && sent.every((r) => r.at - began <= RESEND_FOR_MS), [c.done, c.value, sent.map((r) => r.at - began)]);
    server.intercept = null;
    await h.unmount();
  }
  {
    // T3: told to come back in an hour, and in a second
    resetServer();
    server.orders.push(mkOrder());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const later = (seconds: string): Res => ({ status: 429, json: { error: "RATE_LIMITED" }, headers: { "retry-after": seconds } });
    server.intercept = (req) => (isRead(req) ? later("3600") : undefined);
    await advance(10_000);
    const n = log.length;
    server.intercept = null;
    await advance(LONGEST_PAUSE_MS - 1_000);
    const waited = log.length === n;
    await advance(2_000);
    check("T3 told to come back in an hour: it is asked again after ten minutes", waited && log.length === n + 1 && h.out.current.error === null, paths(n));
    // Another token's page starts afresh.
    server.orders.push(mkOrder({ asset: { kind: "launch", chain: B.chain, address: B.address, label: "PEPE" } }));
    server.intercept = (req) => (isRead(req) ? later("300") : undefined);
    await advance(10_000);
    server.intercept = null;
    await h.set({ asset: B });
    await flush();
    const m = log.length;
    await advance(10_000);
    check("T3 a pause asked for on one token's page is not kept for the next: its order is looked at in ten seconds", paths(m).join() === "POST /api/orders/check", paths(m));
    await h.unmount();
    const a = mountAccount();
    await a.mount();
    await flush();
    server.intercept = (req) => (isRead(req) ? later("100") : undefined);
    await advance(ACCOUNT_POLL_MS);
    const k = log.length;
    await advance(98_000);
    const quiet = log.length === k;
    await advance(3_000);
    check("T3 the account's view waits as long as it was told, too", quiet && log.length === k + 1, paths(k));
    await a.unmount();
  }
  check("still: no two reads were ever in flight at once", maxReadsInFlight <= 1, maxReadsInFlight);

  // ── P: orders that fill by themselves, and their owner's permission ──
  const asked = (from = 0) => log.slice(from).filter((r) => r.path === "/api/orders/permission").map((r) => String(r.body?.do));
  const away = { ...SYSTEM, executor: "signer", fillsWhileAway: true };
  const toSign = (askId: string, key: PermitAnswer["sign"][number]["key"] = "add"): PermitAnswer["sign"][number] => ({ askId, wallet: { chain: "solana", network: "devnet", address: W }, listId: "list1", signerId: "sigma1", grants: [], expiresAt: nowMs + 120_000, key });
  /** What the kit was asked to do. */
  const did: string[] = [];
  const kitOf = (over: Partial<Kit> = {}): Kit => ({
    putKeyOn: async (wallet, signerId, listId) => void did.push(`puts ${signerId} on ${wallet.chain} for ${listId}`),
    takeKeysOff: async (wallet) => void did.push(`takes it off ${wallet.chain}`),
    signList: async (wallet, listId) => {
      did.push(`signs ${listId} for ${wallet.chain}`);
      return "c2lnbmF0dXJlLW9mLWl0cy1vd25lcg==";
    },
    ...over,
  });
  const locks = (is: unknown) => Object.defineProperty((globalThis as { navigator: object }).navigator, "locks", { value: is, configurable: true });
  const page = () => {
    resetServer();
    did.length = 0;
    locks(undefined);
    privy.set(null);
    newPage();
  };
  {
    // P1: not here
    page();
    server.orders.push(aStop({ fillsItself: true }));
    const h = mountSpot(A);
    const a = mountAccount();
    await h.mount();
    await a.mount();
    await flush();
    const first = h.out.seen[0].permission;
    check("P1 before a list has said: nobody knows", first.of(W) === null && first.of(null) === null && !first.busy, first.of(W));
    check("P1 where nothing fills by itself there is nothing to show or to ask", h.out.current.permission.of(W) === "none" && h.out.current.permission.of(null) === "none" && a.out.current.permission.of(W) === "none");
    check("P1 ... and an order that says it fills itself does not: it gets its slide", h.out.current.orders[0].fillsItself === false && a.out.current.orders[0].fillsItself === false);
    await advance(3 * 60_000);
    await doing(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.08, usd: 50, pct: null, wallet: W }));
    await flush();
    check("P1 ... nor is the server ever asked", asked().length === 0, asked());
    await h.unmount();
    await a.unmount();
  }
  {
    // P2: a visit
    page();
    server.system = { ...away };
    server.orders.push(aStop({ fillsItself: true }));
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (req.path === "/api/orders/permission") await gate.promise;
      return undefined;
    };
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("P2 while the server has not said, that is not 'never asked'", h.out.current.permission.of(W) === null && h.out.current.permission.busy, h.out.current.permission.of(W));
    check("P2 an order that fills itself says so", h.out.current.orders[0].fillsItself === true && h.out.current.system?.fillsWhileAway === true);
    gate.resolve();
    await flush();
    server.intercept = null;
    const { permission } = h.out.current;
    check("P2 an account that was never asked, from its own wallets", permission.of(W) === "new" && permission.of(HOOD) === "new" && permission.of(HOOD.toUpperCase().replace("0X", "0x")) === "new", [permission.of(W), permission.of(HOOD)]);
    check("P2 ... but not from another wallet, a stock's, or one that is spelled like it", permission.of("SomebodyElse1111111111111111111111111111111") === "none" && permission.of(null) === "none" && permission.of(W.toLowerCase()) === "none");
    check("P2 it was asked once, and says which rules this page has", asked().join() === "ask" && log.find((r) => r.path === "/api/orders/permission")?.body?.rules === RULES_VERSION, asked());
    await advance(10 * 60_000);
    await h.set({ asset: B });
    await flush();
    const other = mountSpot(A);
    const a = mountAccount();
    await other.mount();
    await a.mount();
    await flush();
    check("P2 another token's page, a second screen and the account's view are the same visit", asked().join() === "ask" && other.out.current.permission.of(W) === "new" && a.out.current.permission.of(W) === "new", asked());
    await other.unmount();
    await a.unmount();
    await act(async () => {
      setVisible(false);
      await settle();
    });
    await advance(VISIT_MS);
    check("P2 a page nobody looks at asks nothing", asked().join() === "ask", asked());
    await act(async () => {
      setVisible(true);
      await settle();
    });
    await flush();
    check("P2 one that is come back to after an hour is a new visit", asked().join() === "ask,ask", asked());
    await doing(() => h.out.current.place({ kind: "stop-loss", priceUsd: 0.05, usd: null, pct: 100, wallet: W }));
    await flush();
    const withKeys = log.filter((r) => r.path === "/api/orders/permission").map((r) => r.body?.keys === true);
    check("P2 as a page is opened it has the keys on the wallets looked at, and not with every order after that", withKeys.join() === "true,true,false", withKeys);
    await h.unmount();
  }
  {
    // P3: its owner agrees, with their first slide
    page();
    server.system = { ...away };
    privy.set(kitOf());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.permit.sign = [toSign("ask-1")];
    server.permit.onGiven = () => {
      for (const o of server.orders) Object.assign(o, { executor: "signer", fillsItself: true });
    };
    const from = log.length;
    const [said, placed] = await doing(() => Promise.all([h.out.current.permission.allow(), h.out.current.place({ kind: "limit-buy", priceUsd: 0.08, usd: 50, pct: null, wallet: W })]));
    await flush();
    await advance(3_000);
    check("P3 it is heard, and the order is placed beside it", said.ok && said.state === "on" && placed.ok && h.out.current.permission.of(W) === "on", [said, placed]);
    check("P3 the key goes on with its list, the list is signed, and handed in", did.join() === "puts sigma1 on solana for list1,signs list1 for solana" && asked(from)[0] === "on" && asked(from).includes("give"), [did, asked(from)]);
    check("P3 the order is seen to fill by itself at once, and not with the next look", h.out.current.orders[0]?.fillsItself === true && !h.out.current.permission.busy, h.out.current.orders);
    await h.unmount();
  }
  {
    // P4: what sets it off
    page();
    server.system = { ...away };
    server.permit.state = "on";
    privy.set(kitOf());
    const h = mountSpot(A);
    const a = mountAccount();
    await h.mount();
    await a.mount();
    await flush();
    let from = log.length;
    const since = () => {
      const what = asked(from).join();
      from = log.length;
      return what;
    };
    await advance(2 * ACCOUNT_POLL_MS);
    check("P4 (a page where nothing changes asks nothing more)", since() === "");
    const placed = await doing(() => h.out.current.place({ kind: "stop-loss", priceUsd: 0.05, usd: null, pct: 100, wallet: W }));
    await advance(2 * ACCOUNT_POLL_MS);
    const [here, both] = [since(), h.out.current.orders.length === 1 && a.out.current.orders.length === 1];
    check("P4 an order was placed", placed.ok && both && here.startsWith("ask"), here);
    server.orders[0].status = "triggered";
    server.pricedAgoMs = 1_000;
    await advance(2 * ACCOUNT_POLL_MS);
    check("P4 ... it is ready: it needs what it needed", since() === "" && h.out.current.orders[0].status === "triggered");
    if (placed.ok) await doing(() => h.out.current.cancel(placed.order.id));
    await advance(2 * ACCOUNT_POLL_MS);
    check("P4 ... it was taken down", since().startsWith("ask"));
    server.orders.push(aStop());
    await advance(2 * QUIET_MS);
    check("P4 one that another device placed, once this page sees it", since().startsWith("ask") && h.out.current.orders.length === 2);
    fillIt(server.orders[1], `sig:${SIG}`);
    await advance(2 * QUIET_MS);
    check("P4 one that has filled", since().startsWith("ask"));
    // The page has moved on by the time the server answers.
    await a.unmount();
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (isPlacing(req)) await gate.promise;
      return undefined;
    };
    const late = start(() => h.out.current.place({ kind: "limit-buy", priceUsd: 0.08, usd: 50, pct: null, wallet: W }));
    await flush();
    await h.set({ asset: B });
    await flush();
    const quiet = since();
    gate.resolve();
    await flush();
    await advance(1_000);
    check("P4 one that was placed as the page moved on", quiet === "" && late.done && since() === "ask", quiet);
    server.intercept = null;
    await h.unmount();
  }
  // (Some of these had two screens open, each with reads of its own.)
  maxReadsInFlight = 0;
  {
    // P5: the kit comes later than the question
    page();
    server.system = { ...away };
    server.permit.state = "on";
    server.permit.sign = [toSign("ask-1", "there")];
    const h = mountSpot(A);
    await h.mount();
    await flush();
    await advance(1_000);
    const before = [...did];
    await act(async () => {
      privy.set(kitOf(), false);
      await settle();
    });
    await flush();
    check("P5 a kit that nobody is signed in to is none", did.length === 0 && asked().join() === "ask", [did, asked()]);
    await act(async () => {
      privy.set(kitOf());
      await settle();
    });
    await flush();
    check("P5 where it waits for the wallet kit, it goes on as soon as that is there", before.length === 0 && did.join() === "signs list1 for solana" && asked().join() === "ask,ask,give", [did, asked()]);
    await act(async () => {
      privy.set(null);
      await settle();
      privy.set(kitOf());
      await settle();
    });
    await flush();
    check("P5 ... and where nothing waits for it, that is no news", asked().join() === "ask,ask,give", asked());
    // One that never answers.
    server.permit.sign = [toSign("ask-2", "there")];
    did.length = 0;
    await act(async () => {
      privy.set(kitOf({ signList: () => new Promise(() => did.push("asked")) }));
      await settle();
    });
    await doing(() => h.out.current.place({ kind: "stop-loss", priceUsd: 0.05, usd: null, pct: 100, wallet: W }));
    await advance(KIT_LIMIT_MS - 2_000);
    const waiting = h.out.current.permission.busy && did.length === 1;
    await advance(3_000);
    check("P5 a kit that does not answer is given up on after a minute, and asked again later", waiting && !h.out.current.permission.busy, [waiting, did]);
    await advance(10_000);
    check("P5 ... (it is)", did.length === 2, did);
    await h.unmount();
  }
  {
    // P6: off, and nobody answers
    page();
    server.system = { ...away };
    server.permit.state = "on";
    privy.set(kitOf());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    server.permit.remove = [{ chain: "solana", network: "devnet", address: W }];
    server.intercept = (req) => (req.path === "/api/orders/permission" ? "network" : undefined);
    const off = start(() => h.out.current.permission.turnOff());
    await flush();
    await advance(1_000);
    const still = [off.done, h.out.current.permission.of(W)];
    server.intercept = null;
    await advance(3_000);
    server.permit.remove = [];
    check("P6 it is said until somebody has heard it, and not before", still.join() === "false,on" && off.done && off.value?.ok === true && off.value.state === "off" && h.out.current.permission.of(W) === "off", [still, off.value]);
    check("P6 ... and then the key comes off", did[0] === "takes it off solana", did);
    await advance(10_000);
    server.intercept = (req) => (req.path === "/api/orders/permission" ? "network" : undefined);
    const never = start(() => h.out.current.permission.allow());
    await flush();
    await advance(RESEND_FOR_MS + 1_000);
    check("P6 nobody ever answers: it says so, in the words of every other control", never.done && never.value?.ok === false && never.value.unsure === true && never.value.message === "Sigma didn't answer. Try again in a moment." && h.out.current.permission.of(W) === "off", never.value);
    server.intercept = (req) => (req.path === "/api/orders/permission" ? SIGNED_OUT : undefined);
    const out = await doing(() => h.out.current.permission.allow());
    check("P6 a refusal is said at once, in its own", !out.ok && out.code === "UNAUTHORIZED" && out.unsure === undefined, out);
    server.intercept = null;
    await h.unmount();
  }
  {
    // P7: turns
    page();
    server.system = { ...away };
    const line: { grant: () => void; name: string }[] = [];
    let fails = false;
    const inLine = (name: string, opts: { signal: AbortSignal }, run: () => Promise<unknown>) =>
      fails
        ? Promise.reject(new Error("not in this window"))
        : new Promise((done, fail) => {
            line.push({ name, grant: () => done(run()) });
            opts.signal.addEventListener("abort", () => fail(new Error("waited long enough")));
          });
    locks({ request: inLine });
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const waits = asked().length === 0 && line.length === 1;
    await act(async () => {
      line[0].grant();
      await settle();
    });
    await flush();
    check("P7 with other tabs of this browser it takes turns", waits && line[0].name === "sigma:orders:permission" && asked().join() === "ask", [waits, asked()]);
    await doing(() => h.out.current.place({ kind: "stop-loss", priceUsd: 0.05, usd: null, pct: 100, wallet: W }));
    await advance(TURN_LIMIT_MS - 1_000);
    const patient = asked().join() === "ask" && line.length === 2;
    await advance(2_000);
    check("P7 a tab that sleeps through its turn holds nobody up for ever", patient && asked().join() === "ask,ask", [line.length, asked()]);
    // (What fails in its turn has had it.)
    server.intercept = (req) => (req.path === "/api/orders/permission" ? "network" : undefined);
    const from = log.length;
    await doing(() => h.out.current.cancel(server.orders[0].id));
    await act(async () => {
      line[2].grant();
      await settle();
    });
    await flush();
    check("P7 what fails in its turn is not done once more beside it", asked(from).join() === "ask", asked(from));
    server.intercept = null;
    await advance(5_000);
    fails = true;
    await act(async () => {
      line[3]?.grant();
      await settle();
    });
    await flush();
    const after = log.length;
    await doing(() => h.out.current.place({ kind: "stop-loss", priceUsd: 0.05, usd: null, pct: 100, wallet: W }));
    await flush();
    check("P7 ... and a browser that has no turns to give goes on without", asked(after).join() === "ask", asked(after));
    await h.unmount();
    locks(undefined);
  }
  /** What the page said, and for when. */
  const sayings = (from = 0) => log.slice(from).filter((r) => r.path === "/api/orders/permission" && r.body?.do !== "give" && r.body?.do !== "ask").map((r) => ({ what: String(r.body?.do), at: r.body?.askedAt as number | undefined }));
  const markOf = (address: string) => `sigma:orders:permission:seen:${address.toLowerCase()}`;
  const MARK = markOf(W);
  /** This account's, and another one's that signs in to the same browser. */
  const [OURS, THEIRS] = [[W, HOOD], ["TheirWa11et111111111111111111111111111111111", "0x00000000000000000000000000000000000000dd"]];
  {
    // P8: what its owner said last is what holds
    page();
    server.system = { ...away };
    privy.set(kitOf());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const { permission } = h.out.current;
    // A yes that is lost on its way, and a no while the page waits to say it again.
    server.intercept = (req) => (req.path === "/api/orders/permission" && req.body?.do === "on" ? "network" : undefined);
    let from = log.length;
    const yes = start(() => permission.allow());
    await flush();
    await advance(1);
    const no = await doing(() => permission.turnOff());
    server.intercept = null;
    await advance(RESEND_FOR_MS + 1_000);
    const first = sayings(from);
    check("P8 a yes that nobody heard is not said again after a no", first.map((s) => s.what).join() === "on,off" && no.ok && no.state === "off" && permission.of(W) === "new" && h.out.current.permission.of(W) === "off", first);
    check("P8 ... and whoever waits for it is told what holds", yes.done && yes.value?.ok === true && yes.value.state === "off", yes.value);
    check("P8 ... each says when it was said, by the server's clock, and the later one is the later", typeof first[0].at === "number" && first[1].at! > first[0].at!, first);
    // The other way round, and both of them lost more than once.
    let lose = 0;
    server.intercept = (req) => (req.path === "/api/orders/permission" && lose-- > 0 ? "network" : undefined);
    from = log.length;
    lose = 3;
    const off = start(() => h.out.current.permission.turnOff());
    await flush();
    await advance(3_000);
    const on = start(() => h.out.current.permission.allow());
    await flush();
    await advance(10_000);
    const second = sayings(from);
    const [nos, yeses] = [second.filter((s) => s.what === "off"), second.filter((s) => s.what === "on")];
    check("P8 the same the other way round", second.map((s) => s.what).join() === "off,off,off,on" && off.done && on.done && off.value?.ok === true && off.value.state === "on" && on.value?.ok === true && on.value.state === "on" && h.out.current.permission.of(W) === "on", [second, off.value, on.value]);
    check("P8 ... every try of one says the same time", new Set(nos.map((s) => s.at)).size === 1 && yeses[0].at! > nos[0].at!, second);
    // Two at once, and the answers change places on their way.
    const gate = deferred<void>();
    server.intercept = async (req) => {
      if (req.path !== "/api/orders/permission" || req.body?.do !== "off") return undefined;
      const said = model(req);
      await gate.promise;
      return said;
    };
    const slow = start(() => h.out.current.permission.turnOff());
    await flush();
    const quick = await doing(() => h.out.current.permission.allow());
    const between = h.out.current.permission.of(W);
    gate.resolve();
    await flush();
    await advance(1_000);
    check("P8 an old answer that comes late changes nothing on the screen", quick.ok && between === "on" && slow.done && slow.value?.ok === true && slow.value.state === "on" && h.out.current.permission.of(W) === "on", [between, slow.value, h.out.current.permission.of(W)]);
    server.intercept = null;
    await h.unmount();
  }
  {
    // P9: the mark that a browser keeps, for the days on which no screen with orders is opened
    page();
    const at = () => kept.get(MARK);
    check("P9 a browser that has seen nobody agree has none, and nothing is due in it", at() === undefined && !dueNow(OURS) && at() === undefined);
    const begun = nowMs;
    heardThat("on", OURS);
    const marked = at();
    check("P9 once somebody has agreed there is one, and it is not due that day", marked === String(begun) && !dueNow(OURS) && at() === marked, at());
    nowMs += SEE_TO_IT_EVERY_MS - 1;
    const early = dueNow(OURS);
    nowMs += 1;
    check("P9 a day later it is due, once", !early && dueNow(OURS) && !dueNow(OURS) && at() === String(nowMs), [early, at()]);
    heardThat("none", OURS);
    const stays = at();
    heardThat("off", OURS);
    const offed = at();
    heardThat("on", OURS);
    heardThat("new", OURS);
    check("P9 where orders fill by themselves no longer the mark stays; where its owner says no it goes, as in an account that was never asked", stays !== undefined && offed === undefined && at() === undefined, [stays, offed, at()]);
    kept.set(MARK, "no time at all");
    check("P9 (what cannot be read is due)", dueNow(OURS) && at() === String(nowMs));
    nowMs -= 2 * SEE_TO_IT_EVERY_MS;
    check("P9 (and so is one that lies a day ahead)", dueNow(OURS) && at() === String(nowMs));
    nowMs += 2 * SEE_TO_IT_EVERY_MS;
    for (const state of ["new", "off", "none"] as const) heardThat(state, THEIRS);
    check("P9 what another account says in this browser takes nothing from this one", !dueNow(THEIRS) && dueNow(OURS), at());
    const store = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("this browser keeps nothing"); } });
    let quiet = true;
    try {
      heardThat("on", OURS);
      heardThat("off", OURS);
      quiet = !dueNow(OURS);
    } catch {
      quiet = false;
    }
    Object.defineProperty(globalThis, "localStorage", store);
    check("P9 a browser that keeps nothing is no fault, and nothing is due in it", quiet);
    // What the screens hear is what is marked.
    page();
    server.system = { ...away };
    server.permit.state = "on";
    privy.set(kitOf());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    const seen = at();
    await doing(() => h.out.current.permission.turnOff());
    const gone = at();
    await doing(() => h.out.current.permission.allow());
    check("P9 the screens keep it as they hear it", seen !== undefined && gone === undefined && at() !== undefined, [seen, gone, at()]);
    await h.unmount();
  }
  {
    // P10: seen to from the app's shell, with no screen open
    page();
    server.system = { ...away };
    server.permit.state = "on";
    server.permit.sign = [toSign("ask-1", "there")];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const its = require("./usePermission") as typeof import("./usePermission");
    its.renewPermission(kitOf());
    await flush();
    check("P10 a list that is due is signed on whatever page its owner opens", did.join() === "signs list1 for solana" && asked().join() === "ask,give" && kept.has(MARK), [did, asked()]);
    its.renewPermission(kitOf());
    await flush();
    check("P10 ... once to a visit", asked().join() === "ask,give", asked());
    await advance(VISIT_MS);
    its.renewPermission(kitOf());
    await flush();
    check("P10 ... and again on the next", asked().join() === "ask,give,ask", asked());
    const h = mountSpot(A);
    await h.mount();
    await flush();
    check("P10 a screen that is opened then is the same visit, and shows what was heard", asked().join() === "ask,give,ask" && h.out.current.permission.of(W) === "on", [asked(), h.out.current.permission.of(W)]);
    await h.unmount();
    server.permit.state = "off";
    await advance(VISIT_MS);
    its.renewPermission(kitOf());
    await flush();
    check("P10 where it has been turned off on another device the mark goes, and nothing is due here any more", !kept.has(MARK) && !dueNow(OURS), kept.get(MARK));
  }
  {
    // P11: the real bridge to the wallet kit (src/lib/privy/PrivySdkHost.tsx), with a kit that answers as its papers say
    page();
    const HOOD_AS_KIT = "0xAbCDeF0000000000000000000000000000000001";
    const its = {
      ready: true,
      authenticated: false,
      solana: [{ address: W }] as { address: string }[],
      evm: [{ address: HOOD_AS_KIT, walletClientType: "privy" }, { address: "0x00000000000000000000000000000000000000ee", walletClientType: "metamask" }] as { address: string; walletClientType: string }[],
      tell: new Set<() => void>(),
      calls: [] as [string, unknown][],
      fails: null as string | null,
    };
    const useIts = () => {
      const [, again] = React.useReducer((n: number) => n + 1, 0);
      React.useEffect(() => {
        its.tell.add(again);
        return () => void its.tell.delete(again);
      }, []);
      return its;
    };
    const call = (name: string, answer: unknown = {}) => async (input?: unknown) => {
      its.calls.push([name, input]);
      if (its.fails === name) throw new Error(`the kit says no to ${name}`);
      return answer;
    };
    const none = () => ({});
    const inside = ({ children }: { children: React.ReactNode }) => children;
    const kitIs = (id: string, exports: unknown) => {
      const path = require.resolve(id);
      require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module;
    };
    kitIs("@privy-io/react-auth", {
      PrivyProvider: inside,
      usePrivy: () => {
        const { ready, authenticated } = useIts();
        return { ready, authenticated, user: authenticated ? {} : null };
      },
      useWallets: () => ({ wallets: its.evm }),
      useFundWallet: none,
      useConnectWallet: none,
      useImportWallet: none,
      useSendTransaction: none,
      useSignTypedData: none,
      useSigners: () => ({ addSigners: call("addSigners"), removeSigners: call("removeSigners") }),
      useAuthorizationSignature: () => ({ generateAuthorizationSignature: call("sign", { signature: "c2lnbmVkLWJ5LWl0cy1vd25lcg==" }) }),
      useUser: () => ({ refreshUser: call("refreshUser") }),
    });
    kitIs("@privy-io/react-auth/smart-wallets", { SmartWalletsProvider: inside, useSmartWallets: none });
    kitIs("@privy-io/react-auth/solana", { useWallets: () => ({ wallets: its.solana }), useSignTransaction: none, useSignAndSendTransaction: none, useFundWallet: none, useCreateWallet: none });
    kitIs("@/lib/supabase/client", { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }) });
    const { info } = console;
    console.info = () => {};
    // (Next puts it in by itself where a file is written in JSX.)
    g.React = React;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Host = (require("@/lib/privy/PrivySdkHost") as typeof import("@/lib/privy/PrivySdkHost")).default;
    const shown: { ready: boolean; authenticated: boolean; orderPermission: Kit }[] = [];
    const root: Root = createRoot(container() as unknown as Element);
    await act(async () => {
      root.render(React.createElement(Host, { appId: "app-of-this-test", onSnapshot: (s) => void shown.push(s) }));
      await settle();
    });
    await flush();
    const { orderPermission } = shown[shown.length - 1];
    const calls = () => {
      const were = its.calls;
      its.calls = [];
      return were;
    };
    /** What becomes of it: what it came to, or what was said. */
    const outcome = async (run: () => Promise<unknown>) => run().then((v) => ({ ok: true, v }), (e: unknown) => ({ ok: false, v: e instanceof Error ? e.message : String(e) }));
    const [sol, hood] = [{ chain: "solana", network: networkOf("solana"), address: W }, { chain: "robinhood", network: networkOf("robinhood"), address: HOOD }] as const;

    let is = await outcome(() => orderPermission.putKeyOn(sol, "sigma1", "list1"));
    check("P11 a key goes on together with its list, and on nothing else", is.ok && JSON.stringify(calls()) === JSON.stringify([["addSigners", { address: W, signers: [{ signerId: "sigma1", policyIds: ["list1"] }] }]]), is);
    is = await outcome(() => orderPermission.putKeyOn(hood, "sigma1", "list2"));
    check("P11 a Robinhood wallet is named as the kit spells it", is.ok && (calls()[0][1] as { address: string }).address === HOOD_AS_KIT, is);
    const bare = [await outcome(() => orderPermission.putKeyOn(sol, "sigma1", "")), await outcome(() => orderPermission.putKeyOn(sol, "", "list1"))];
    check("P11 never a key without its list", bare.every((b) => !b.ok) && calls().length === 0, bare);
    const strange = [
      await outcome(() => orderPermission.putKeyOn({ ...sol, address: "SomebodyElse1111111111111111111111111111111" }, "sigma1", "list1")),
      await outcome(() => orderPermission.putKeyOn({ ...hood, address: "0x00000000000000000000000000000000000000ee" }, "sigma1", "list1")),
      await outcome(() => orderPermission.takeKeysOff({ ...sol, address: W.toLowerCase() })),
      await outcome(() => orderPermission.signList({ ...sol, address: "SomebodyElse1111111111111111111111111111111" }, "listlist1", [], nowMs + PERMIT_ASK_MS)),
      await outcome(() => orderPermission.signList({ ...hood, address: "0x00000000000000000000000000000000000000ee" }, "listlist1", [], nowMs + PERMIT_ASK_MS)),
    ];
    check("P11 a wallet that is not this account's own is refused, and so is one that Privy do not keep", strange.every((s) => !s.ok) && calls().length === 0, strange);
    is = await outcome(() => orderPermission.takeKeysOff(hood));
    check("P11 the keys come off the wallet that was named", is.ok && JSON.stringify(calls()) === JSON.stringify([["removeSigners", { address: HOOD_AS_KIT }]]), is);
    its.fails = "addSigners";
    is = await outcome(() => orderPermission.putKeyOn(sol, "sigma1", "list1"));
    const readAnew = calls().map(([name]) => name).join();
    its.fails = "removeSigners";
    const offFails = await outcome(() => orderPermission.takeKeysOff(sol));
    const andAnew = calls().map(([name]) => name).join();
    its.fails = null;
    check("P11 where the kit cannot, what it knows of its user is read anew, and that it could not is said", !is.ok && is.v === "the kit says no to addSigners" && readAnew === "addSigners,refreshUser" && !offFails.ok && andAnew === "removeSigners,refreshUser", [is, readAnew, offFails, andAnew]);

    // One list, signed: the very request, word for word.
    const expiresAt = nowMs + PERMIT_ASK_MS;
    const places = placesOn("solana");
    is = await outcome(() => orderPermission.signList(sol, "listlist1", [], expiresAt));
    check("P11 what is signed is the one request, for this app, this list and until then", places !== null && is.ok && is.v === "c2lnbmVkLWJ5LWl0cy1vd25lcg==" && JSON.stringify(calls()) === JSON.stringify([["sign", listRequest({ appId: "app-of-this-test", wallet: sol, places: places!, listId: "listlist1", grants: [], expiresAt })]]), is);
    const refusedLists = [
      await outcome(() => orderPermission.signList({ ...sol, network: "mainnet-beta" }, "listlist1", [], expiresAt)),
      await outcome(() => orderPermission.signList(sol, "listlist1", [], nowMs + 2 * 24 * 60 * 60_000)),
      await outcome(() => orderPermission.signList(sol, "listlist1", [], Number.NaN)),
      await outcome(() => orderPermission.signList(sol, "../wallets/x", [], expiresAt)),
    ];
    check("P11 not for another network, not for days, and not for anything that is no list", refusedLists.every((r) => !r.ok) && calls().length === 0, refusedLists);

    // The shell sees to a permission that is due, on whatever page it is opened.
    server.system = { ...away };
    server.permit.state = "on";
    server.permit.sign = [{ ...toSign("ask-1", "there"), listId: "listlist1" }];
    const nobodyYet = asked().length;
    kept.set(MARK, String(nowMs - SEE_TO_IT_EVERY_MS));
    await act(async () => {
      its.authenticated = true;
      for (const tell of [...its.tell]) tell();
      await settle();
    });
    /** The shell fetches that part of the app each time, and a busy machine takes its
     *  time over that. So what is to come is waited for, and then a little longer: no
     *  more is to come. */
    const comes = async (want: string): Promise<boolean> => {
      const moment = async () => {
        await new Promise<void>((r) => void realTimeout(r, 5));
        await flush();
      };
      for (let i = 0; i < 1_000 && asked().join() !== want; i += 1) await moment();
      for (let i = 0; i < 10; i += 1) await moment();
      return asked().join() === want;
    };
    const came = await comes("ask,give");
    check("P11 a permission that is due is made to last anew as its owner comes by, once they are signed in", nobodyYet === 0 && came && calls().map(([name]) => name).join() === "sign" && kept.get(MARK) === String(nowMs), [nobodyYet, asked(), kept.get(MARK)]);
    const again = async (want: string) => {
      await act(async () => {
        setVisible(false);
        await settle();
        setVisible(true);
        await settle();
      });
      return comes(want);
    };
    check("P11 ... and not again that day", await again("ask,give"), asked());
    await advance(SEE_TO_IT_EVERY_MS);
    const slept = asked().join();
    check("P11 ... but on the next, as soon as the page is looked at", slept === "ask,give" && (await again("ask,give,ask")), [slept, asked()]);
    for (const address of OURS) kept.delete(markOf(address));
    kept.set(markOf(THEIRS[0]), "0");
    await advance(3 * SEE_TO_IT_EVERY_MS);
    check("P11 an account whose owner has not agreed asks nothing at all, whoever else has agreed in this browser", await again("ask,give,ask"), asked());
    await act(async () => {
      root.unmount();
      await settle();
    });
    kept.set(MARK, String(nowMs - SEE_TO_IT_EVERY_MS));
    check("P11 nor does a page that is gone", await again("ask,give,ask"), asked());
    console.info = info;
  }

  // ── M: an order in dollars ──
  // (What the swaps come to, and what goes wrong between them, is dollars.check.ts'.
  // Here: the hooks set it off, what is said on the road, and an app that has no swaps is
  // as it was.)
  /** What the app's swaps were asked for. */
  const swapsAsked: string[] = [];
  let swapping: Promise<unknown> = Promise.resolve();
  /** What has come of each, by its key: the app's own books. (Null: that is not known
   *  yet.) */
  const swapped = new Map<string, bigint | null>();
  const before: DollarSwaps["before"] = async ({ key, chain, wallet, units }) => {
    swapsAsked.push(`${key} in, ${units} of ${chain} for ${wallet}`);
    swapped.set(key, null);
    await swapping;
    server.purse = (server.purse ?? 0) + Number(units) / 10_000_000;
    swapped.set(key, units);
    return { ok: true, units };
  };
  const dollars: DollarSwaps = {
    before,
    after: async ({ key, units }) => {
      swapsAsked.push(`${key} out, ${units}`);
      server.purse = (server.purse ?? 0) - Number(units) / 10_000_000;
      swapped.set(key, units);
      return { ok: true, units };
    },
    movedBy: async (key) => {
      swapsAsked.push(`${key}?`);
      const units = swapped.get(key);
      return units === undefined ? "never" : units;
    },
  };
  /** The swaps that the app was asked for, and not what it was asked about them. */
  const swapsMade = () => swapsAsked.filter((it) => !it.endsWith("?"));
  const words = (came: unknown) => (came as { key: string; units: string }[]).map((c) => `${c.key}: ${c.units}`);
  const backs = (from = 0) => log.slice(from).filter((r) => r.path === "/api/orders/back").map((r) => [r.body?.do, ...words(r.body?.came ?? [])].join(" "));
  /** What was said of the coin with each placement. */
  const coinSaid = (from = 0) => log.slice(from).filter(isPlacing).map(({ body }) => (body?.coin === undefined ? "nothing" : [...words((body.coin as { came: unknown }).came), ...(body.coin as { left: string[] }).left.map((key) => `${key} left`)].join()));
  const buyFor50 = { kind: "limit-buy", priceUsd: 0.08, usd: 50, pct: null, wallet: W } as const;
  /** The app's shell, on a page that has no orders on it. */
  const mountShell = async (given?: DollarSwaps) => {
    const Shell = () => (money.useBringBack(given), null);
    const root: Root = createRoot(container() as unknown as Element);
    await act(async () => {
      root.render(React.createElement(Shell));
      await settle();
    });
    return () =>
      act(async () => {
        root.unmount();
        await settle();
      });
  };
  /** A page that is closed: nothing that it waited for comes to it. */
  const closes = () => {
    timers.clear();
    newPage();
  };
  const moneyPage = (purse: number | null) => {
    closes();
    page();
    swapsAsked.length = 0;
    swapped.clear();
    dollars.before = before;
    swapping = Promise.resolve();
    server.purse = purse;
  };
  {
    moneyPage(20);
    const h = mountSpot(A, { dollars });
    const a = mountAccount({ dollars });
    await h.mount();
    await a.mount();
    await flush();
    check("M1 a page that is opened asks once what orders have left, whatever screens it has", backs().join() === "back", backs());
    const gate = deferred<void>();
    swapping = gate.promise;
    const p = start(() => h.out.current.place(buyFor50));
    await flush();
    const first = log.filter(isPlacing);
    const key = String(first[0]?.body?.idempotencyKey);
    check("M1 the wallet has too little of the coin: what is missing is made of dollars, and nothing stands yet", swapsAsked.join() === `swap-1 in, ${coins(31)} of solana for ${W}` && !p.done && first.length === 1 && server.orders.length === 0 && h.out.current.orders.length === 0, [swapsAsked, p.done]);
    await advance(20_000);
    gate.resolve();
    await flush();
    const both = log.filter(isPlacing).map((r) => r.body ?? {});
    check("M1 then it is the same order that is asked for, as of the same tap, and says how much has come in", p.done && p.value?.ok === true && both.length === 2 && both[1].idempotencyKey === key && both[1].askedAt === both[0].askedAt && coinSaid().join("; ") === `; swap-1: ${coins(31)}` && Number(both[1].sentAt) - Number(both[0].sentAt) === 20_000, [p.value, both]);
    await advance(3_000);
    check("M1 ... which stands, and what was swapped for it is its own", h.out.current.chart.length === 1 && server.rest === 0 && swapsMade().length === 1 && backs().every((b) => b === "back"), [swapsAsked, backs()]);
    check("M1 ... and this browser keeps nothing of it", ![...kept].flat().some((it) => it.includes("swap")), [...kept]);

    const from = log.length;
    const { id } = server.orders[0];
    const c = await doing(() => h.out.current.cancel(id));
    await advance(10_000);
    check("M2 taken down, its money goes back into dollars, and the server is told", c.ok && swapsMade()[1] === `swap-2 out, ${coins(31)}` && backs(from).join() === `back,back swap-2: ${coins(31)},back` && server.purse === 20, [c, swapsAsked, backs(from)]);
    await advance(2 * ACCOUNT_POLL_MS);
    check("M2 ... once, and looked at once more", swapsMade().length === 2 && backs(from).length === 3, [swapsAsked, backs(from)]);

    let n = log.length;
    server.purse = 60;
    const plain = await doing(() => h.out.current.place(buyFor50));
    check("M3 a wallet that has enough: one request, and no swap", plain.ok && coinSaid(n).join("; ") === "" && log.slice(n).filter(isPlacing).length === 1 && swapsMade().length === 2);
    server.purse = 20;
    dollars.before = async () => ({ ok: false, message: "You have $3.10 in dollars." });
    const no = await doing(() => h.out.current.place({ ...buyFor50, priceUsd: 0.07 }));
    check("M3 there are too few dollars: it is not placed, and its owner reads what the swap says", !no.ok && !no.unsure && no.code === "NOT_ENOUGH_FUNDS" && no.message === "You have $3.10 in dollars." && server.orders.filter(live).length === 1, no);
    await advance(5_000);
    check("M3 ... and the server is told that nothing came of it", server.swaps.every((it) => it.moved !== null) && backs().at(-1) === "back swap-3: 0", backs());

    // A sell needs its network fee.
    dollars.before = before;
    server.purse = 0.25;
    n = log.length;
    swapsAsked.length = 0;
    const thin = await doing(() => h.out.current.place({ kind: "stop-loss", priceUsd: 0.04, usd: null, pct: 100, wallet: W }));
    const [asked, again] = log.slice(n).filter(isPlacing).map((r) => r.body ?? {});
    check("M3 a stop whose network fee is not there: that much is made of dollars", thin.ok && swapsAsked.join() === `swap-4 in, ${coins(0.75)} of solana for ${W}` && again.idempotencyKey === asked.idempotencyKey && coinSaid(n).at(-1) === `swap-4: ${coins(0.75)}`, [thin, swapsAsked, again]);
    await h.unmount();
    await a.unmount();
  }
  {
    // Another device of theirs has a swap under way for that wallet, and one of which
    // nobody has said what came of it.
    moneyPage(20);
    const at = nowMs - 40_000;
    server.swaps.push({ key: "theirs", back: false, units: coins(9), askKey: "another", at, moved: null }, { key: "lost", back: false, units: coins(5), askKey: "a-third", at, moved: null });
    swapped.set("lost", null);
    swapped.set("theirs", null);
    const h = mountSpot(A, { dollars });
    await h.mount();
    await flush();
    swapsAsked.length = 0;
    swapped.set("lost", BigInt(coins(5)));
    const from = log.length;
    server.purse = 25;
    const p = start(() => h.out.current.place(buyFor50));
    await flush();
    check("M4 what came of the earlier ones is found out first", !p.done && swapsAsked.slice(0, 2).join() === "theirs?,lost?" && server.orders.length === 0, swapsAsked);
    await advance(SWAP_WAITED_FOR_MS - 10_000);
    const early = p.done;
    await advance(20_000);
    check("M4 ... for so long; and then it has a swap of its own", !early && p.done && p.value?.ok === true && swapsMade().join() === `swap-1 in, ${coins(26)} of solana for ${W}`, [early, p.value, swapsAsked]);
    check("M4 ... which is all said with the same order", coinSaid(from).join("; ") === `; lost: ${coins(5)},theirs left,lost left; swap-1: ${coins(26)},theirs left,lost left`, coinSaid(from));
    await h.unmount();
  }
  {
    // The answer that asked for a swap is lost on its way.
    moneyPage(20);
    const h = mountSpot(A, { dollars });
    await h.mount();
    await flush();
    let lost = 0;
    server.intercept = (req) => {
      if (!isPlacing(req) || lost > 0) return undefined;
      lost += 1;
      model(req);
      return "network";
    };
    const from = log.length;
    const began = nowMs;
    const p = start(() => h.out.current.place(buyFor50));
    let took = 0;
    while (!p.done && took < 60) {
      await advance(1_000);
      took += 1;
    }
    check("M5 the word for a swap was lost on its way: it is never made, and the order has another at once", p.done && p.value?.ok === true && took <= 3 && swapsAsked.join() === `swap-2 in, ${coins(31)} of solana for ${W}` && coinSaid(from).join("; ") === `; ; swap-1: 0,swap-1 left; swap-2: ${coins(31)},swap-1 left`, [p.value, took, nowMs - began, swapsAsked, coinSaid(from)]);
    await h.unmount();
  }
  {
    moneyPage(20);
    const h = mountSpot(A);
    const a = mountAccount();
    await h.mount();
    await a.mount();
    await flush();
    const no = await doing(() => h.out.current.place(buyFor50));
    check("M6 an app that has no swaps: refused, as the server says it", !no.ok && no.code === "NOT_ENOUGH_FUNDS" && no.message === refusal("NOT_ENOUGH_FUNDS").message && coinSaid().join() === "nothing", no);
    server.purse = 60;
    const placed = await doing(() => h.out.current.place(buyFor50));
    if (placed.ok) await doing(() => h.out.current.cancel(placed.order.id));
    await advance(2 * ACCOUNT_POLL_MS);
    check("M6 ... and nobody asks what an order has left", placed.ok && server.orders.every((o) => o.status === "cancelled") && backs().length === 0, backs());

    // What waits for orders, asked by the page's own ticket.
    const from = log.length;
    server.aside = "123456789012345678901";
    const waits = [await doing(() => coinInOrders("robinhood", W)), await doing(() => coinInOrders("solana", W, { but: "an-order" }))];
    const sent = log.slice(from).map((r) => [r.method, r.path, JSON.stringify(r.body)].join(" "));
    check("M6 how much of a wallet's coin waits for orders: asked with that wallet alone, and read to the last unit", waits.every((n) => n === 123_456_789_012_345_678_901n) && sent.join() === [`{"do":"aside","chain":"robinhood","wallet":"${W}"}`, `{"do":"aside","chain":"solana","wallet":"${W}","but":"an-order"}`].map((b) => `POST /api/orders/back ${b}`).join(), [waits.map(String), sent]);
    const odd = [];
    for (const units of [null, 5, "", "-1", "1.5"]) {
      server.aside = units;
      odd.push(await doing(() => coinInOrders("solana", W).then(String, (e: unknown) => (e instanceof OrdersError ? e.code : e))));
    }
    check("M6 ... and an answer that is no such figure is none", odd.every((o) => o === "BAD_ANSWER"), odd);

    // An answer that asks for a swap, or names one.
    const swap = { key: "a-swap", chain: "solana", wallet: W, units: "5" };
    const oddSwaps = [{ ...swap, units: 5 }, { ...swap, units: "-5" }, { ...swap, wallet: "" }, { ...swap, key: undefined }, { ...swap, chain: 7 }, "a swap", []];
    const oddOpen = [null, {}, [null], [{ key: 7, ago: 5 }], [{ key: "", ago: 5 }], [{ key: "a-swap" }], [{ key: "a-swap", ago: "5" }]];
    const wrong = [...oddSwaps.map((it) => ({ swap: it, open: [], later: false })), ...oddOpen.map((open) => ({ swap: null, open, later: false })), { swap: null, open: [] }];
    const read = [];
    for (const left of [{ swap, open: [{ key: "another", ago: 5 }], later: true }, ...wrong]) {
      server.left = left;
      read.push(await doing(() => askBack([]).then((it) => `${it.swap?.units} of ${it.swap?.key}, ${it.open.map((o) => o.key)}, ${it.later}`, (e: unknown) => (e instanceof OrdersError ? e.code : e))));
    }
    server.left = null;
    check("M6 what is to go back is read as it was sent, and what cannot be read is no answer at all", read.join("; ") === ["5 of a-swap, another, true", ...wrong.map(() => "BAD_ANSWER")].join("; "), read);
    const told = [];
    for (const more of [{ swap }, { open: [{ key: "another", ago: 5, its: true }] }, ...oddSwaps.map((it) => ({ swap: it })), ...oddOpen.map((open) => ({ open }))]) {
      server.intercept = (req) => (isPlacing(req) ? { ...SHORT, json: { ...SHORT.json, ...more } } : undefined);
      const e = await doing(() => placeOrder({ asset: A, kind: "limit-buy", levelUsd: 0.05, sizeUsd: 50, wallet: W, idempotencyKey: "a-key-of-its-own", askedAt: serverNow() }).then(() => null, (e: unknown) => e as InstanceType<typeof OrdersError>));
      told.push([e?.code, e?.swap?.key, e?.open?.map((o) => o.key)].join());
    }
    server.intercept = null;
    check("M6 ... and so it is with a refusal, which is one all the same", told.join("; ") === ["NOT_ENOUGH_FUNDS,a-swap,", "NOT_ENOUGH_FUNDS,,another", ...[...oddSwaps, ...oddOpen].map(() => "NOT_ENOUGH_FUNDS,,")].join("; "), told);
    await h.unmount();
    await a.unmount();
  }
  {
    // A page that is left open, with nothing going on.
    moneyPage(80);
    const h = mountSpot(A, { dollars });
    await h.mount();
    await advance(VISIT_MS - 60_000);
    const once = backs().length;
    await advance(120_000);
    check("M7 a page that is left open asks what orders have left again, an hour later", once === 1 && backs().join() === "back,back", backs());
    await h.unmount();
    await advance(2 * VISIT_MS);
    check("M7 ... and not once it is gone", backs().length === 2, backs());
  }
  {
    // A page that has no orders on it: what a stop has sold goes back all the same.
    moneyPage(80);
    const sale = aStop({ status: "filled" });
    server.orders.push(sale);
    server.swapped.set(sale.id, 40);
    const none = await mountShell();
    await flush();
    check("M8 a shell that has no swaps asks nothing", backs().length === 0, backs());
    await none();
    const gone = await mountShell(dollars);
    const too = await mountShell(dollars);
    await flush();
    await advance(10_000);
    check("M8 the app's shell sets it off by itself, once in a visit", swapsAsked.join() === `swap-1 out, ${coins(40)}` && backs().join() === `back,back swap-1: ${coins(40)},back`, [swapsAsked, backs()]);

    // A page that is closed in the middle of a swap.
    dollars.before = async (it) => {
      void before(it);
      return new Promise<never>(() => {});
    };
    const gate = deferred<void>();
    swapping = gate.promise;
    server.purse = 0;
    swapsAsked.length = 0;
    const h = mountSpot(A, { dollars });
    await h.mount();
    await flush();
    void h.out.current.place(buyFor50);
    await flush();
    await h.unmount();
    await gone();
    await too();
    closes();
    let from = log.length;
    const next = await mountShell(dollars);
    await flush();
    check("M9 its page is gone: the next one is told of that swap, and asks the app what came of it", backs(from).join() === "back" && swapsAsked.join() === `swap-2 in, ${coins(51)} of solana for ${W},swap-2?`, [backs(from), swapsAsked]);
    // (It comes in after all, with nobody there who waits for it.)
    gate.resolve();
    await flush();
    from = log.length;
    await advance(10 * 60_000);
    check("M9 ... again after a while, and what came in goes back", backs(from).join() === ["back", `back swap-2: ${coins(51)}`, `back swap-3: ${coins(51)}`, "back"].join() && swapsAsked.slice(2).join() === ["swap-2?", `swap-3 out, ${coins(51)}`].join() && server.purse === 0, [backs(from), swapsAsked, server.purse]);
    await advance(VISIT_MS / 2);
    check("M9 ... once", backs(from).length === 4 && swapsAsked.length === 4, [backs(from), swapsAsked]);
    await next();
  }
  {
    // Something is traded by hand, in the app's own hook, while an order leaves its money.
    moneyPage(80);
    const h = mountSpot(A, { dollars });
    await h.mount();
    await flush();
    const sale = aStop({ status: "filled" });
    server.orders.push(sale);
    server.swapped.set(sale.id, 40);
    const from = log.length;
    const gate = deferred<string>();
    const trade = start(() => money.byHand(() => gate.promise));
    await flush();
    h.out.current.cancel(sale.id).catch(() => {});
    await flush();
    check("M10 a trade by hand: nothing is swapped beside it", swapsAsked.length === 0 && !trade.done, [backs(from), swapsAsked]);
    gate.resolve("its receipt");
    await flush();
    check("M10 ... as soon as it is over the server looks at what is gone, and is not asked for any yet", trade.value === "its receipt" && backs(from).at(-1) === "look" && backs(from).every((b) => b === "look") && swapsAsked.length === 0, [trade.value, backs(from), swapsAsked]);
    const then = log.length;
    await advance(60_000);
    check("M10 ... and once the wallet shows it, what an order has left goes back", backs(then).slice(0, 2).join() === ["back", `back swap-1: ${coins(40)}`].join() && backs(then).every((b) => !b.startsWith("look")) && swapsAsked.join() === `swap-1 out, ${coins(40)}`, [backs(then), swapsAsked]);
    const lost = await doing(() => money.byHand(async () => Promise.reject(new Error("no signature"))).then(() => "made", (e: Error) => e.message));
    check("M10 one that comes to nothing ends as it ended", lost === "no signature", lost);
    await advance(60_000);
    await h.unmount();
  }
  check("... nor here, to the end", maxReadsInFlight <= 1, maxReadsInFlight);
  check("and every placement and every cancel said when it was asked for, once the page knew the time", undated.length === 0 && dated > 300, [dated, undated.slice(0, 5)]);

  finished = true;
  console.log(`hooks: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}
void main().catch((e) => {
  finished = true;
  console.error("FAIL the harness threw:", e);
  process.exit(1);
});
