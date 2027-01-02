// A pretend exchange, for the checks of a model's perps account. The app never imports it.
//
// It takes what really goes over the wire, and does what decides about money:
//
//  · who sent something is worked out from the signature. Only a key that this very account let
//    in may trade there, and no such key can move its money;
//  · it takes a number once from a key, and nothing after the time that was written on it;
//  · what is put in is set aside, a trade stands on that alone, and orders and levels go off
//    when the price gets there.
//
// And it does what a real one does on a bad day: it says nothing, loses its answer after it took
// the order, gets one a minute late, fills a part, or refuses a stop loss alone.
//
// Loading it replaces `fetch` for that one address, and the clock: a wait passes at once. It has to
// be the first thing a check loads: it says how the app is set up.

import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { ApproveAgentTypes, ApproveBuilderFeeTypes, UsdSendTypes } from "@nktkas/hyperliquid/api/exchange";
import { createL1ActionHash } from "@nktkas/hyperliquid/signing";
import { recoverTypedDataAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { AgentRecord } from "@/features/perps/client/agentStore";
import type { TestnetApprovalRequest } from "@/features/perps/hl/approvals";
import type { Around, Sent } from "./hand";
import type { PerpDone } from "./types";

Object.assign(process.env, {
  NEXT_PUBLIC_SIGMA_PERPS: "1",
  NEXT_PUBLIC_SIGMA_PERPS_TESTNET_EXECUTION: "1",
  NEXT_PUBLIC_SIGMA_PERPS_REGION_GATE: "open",
  NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS: `0x${"b".repeat(40)}`,
  NEXT_PUBLIC_SIGMA_PERPS_BUILDER_FEE_TENTHS_BP: "50",
});
const load = createRequire(__filename);

/* ───────────── counting ───────────── */

let passed = 0;
const failed: string[] = [];
const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x));
const out = console.log.bind(console);
/** `got`: what there was instead. */
export function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed.push(what);
  out(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${text(got)}`}`);
}
export const same = (what: string, got: unknown, want: unknown) => check(what, text(got) === text(want), got);
/** No check takes longer than this. */
const MOST_MS = 240_000;
/** Runs the stories one after the other. ONLY=<part of a title>, LOUD=1 shows what the app logs. */
export async function run(stories: Record<string, () => unknown>) {
  if (!process.env.LOUD) for (const k of ["log", "warn", "error"] as const) console[k] = () => {}; // the app says why in the log
  // A story without an end is stopped from beside it: a loop that never rests hears no timer of its
  // own and no signal, and would go on alone when whoever started it is gone.
  const stops = `setTimeout(() => { require("node:fs").writeSync(1, "\\n  FAIL it never ends\\n"); process.kill(${process.pid}, "SIGKILL"); }, ${MOST_MS})`;
  new Worker(stops, { eval: true }).unref();
  // And one that waits for nothing any more would pass for a good one.
  let through = false;
  process.on("exit", () => {
    if (through) return;
    out("\n  FAIL it stopped in the middle of a story");
    process.exitCode = 1;
  });
  for (const [title, story] of Object.entries(stories)) {
    if (!title.includes(process.env.ONLY ?? "")) continue;
    out(`\n${title}`);
    try {
      await story();
    } catch (e) {
      check(title, false, e instanceof Error ? e.stack : e);
    }
  }
  out(`\n${passed} ok, ${failed.length} failed${failed.length ? `:\n  ${failed.join("\n  ")}` : ""}`);
  through = true;
  process.exit(failed.length ? 1 : 0);
}

/* ───────────── the clock ───────────── */

const RealDate = Date;
const realNow = Date.now.bind(Date);
let ahead = 0;
class Clock extends RealDate {
  constructor(...at: unknown[]) {
    // Everything that Date takes, and now as it is here.
    super(...((at.length ? at : [realNow() + ahead]) as [number]));
  }
  static now = () => realNow() + ahead;
  static [Symbol.hasInstance] = (v: unknown) => Object.prototype.toString.call(v) === "[object Date]";
}
globalThis.Date = Clock as DateConstructor;
export const clock = {
  now: () => Date.now(),
  /** Time goes on, and what was late arrives. */
  async on(ms: number) {
    ahead += ms;
    await venue.arrive();
  },
};
/** What the app waits out for a second or so passes at once, and the time with it. */
const wait = globalThis.setTimeout;
const PASSES = new Set([1_500]);
globalThis.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) =>
  PASSES.has(ms ?? 0) ? wait(() => void clock.on(ms as number).then(f), 0) : wait(f, ms, ...rest)) as typeof setTimeout;

/* ───────────── the exchange ───────────── */

type Hex = `0x${string}`;
type Wire = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Kind = "tp" | "sl";

export interface Order {
  oid: number;
  user: string;
  coin: string;
  buy: boolean;
  px: number;
  /** What is left of it, and how much it was. */
  sz: number;
  of: number;
  tif: string;
  /** It can only close. */
  only: boolean;
  at: number;
  cloid: Hex | null;
  trigger: { px: number; kind: Kind; whole: boolean } | null;
  /** The order it came with and waits for. */
  parent: number | null;
  status: string;
}
interface Open {
  /** Below zero is a short. */
  szi: number;
  entry: number;
  /** What was put in and is still there. */
  margin: number;
  leverage: number;
}
interface Account {
  cash: number;
  open: Map<string, Open>;
  leverage: Map<string, { type: "isolated" | "cross"; value: number }>;
  keys: Map<string, { name: string; from: number; until: number }>;
  /** The share it lets Sigma take, in tenths of a hundredth of a percent. */
  share: number;
  fills: Wire[];
}
interface Market {
  name: string;
  szDecimals: number;
  maxLeverage: number;
  px: number;
  was: number;
}

/** What becomes of a request. "drop": it never gets there. "lose": it does, and its answer
 *  doesn't come back. "busy": it was asked too much. { late }: it gets there only so much later,
 *  and nobody hears of it. { say }: this is the answer, and nothing else happens. */
export type Fate = "drop" | "lose" | "busy" | { late: number } | { say: unknown } | undefined | void;
/** `kind`: an action's type, or what was asked. */
export interface Asked {
  to: "exchange" | "info";
  kind: string;
  body: Wire;
}

const TAKER = 0.00045;
const MAKER = 0.00015;
const DAY = 86_400_000;
const low = (s: string) => s.toLowerCase();
const num = (n: number) => String(Number(n.toFixed(8)));
const sideOf = (buy: boolean) => (buy ? "B" : "A");
const wrong = (said: string) => ({ status: "err", response: said });
const fine = (type: string, data?: object) => ({ status: "ok", response: { type, ...(data ? { data } : {}) } });

export const venue = {
  markets: [] as Market[],
  accounts: new Map<string, Account>(),
  orders: [] as Order[],
  numbers: new Map<string, Set<number>>(),
  usedKeys: new Set<string>(),
  late: [] as { due: number; go: () => Promise<unknown> }[],
  /** Everything it was asked, in order. */
  heard: [] as Asked[],
  next: 1_000,

  /* ── its bad days ── */
  fate: (() => undefined) as (a: Asked) => Fate,
  /** So much of an order that is made now finds somebody. */
  takes: 1,
  /** One that is made now rests instead of being dropped. */
  rests: false,
  /** It refuses this level of an order, and takes the order. */
  refuses: null as Kind | null,
  /** So many times it doesn't know of an order yet. */
  slow: 0,
  /** A key that was let in is listed, and good, only so many milliseconds later. */
  lets: 0,
  /** What waits has its share taken off what can be withdrawn. */
  setsAside: true,
  /** Its two long lists are this much behind, in milliseconds. */
  behind: 0,
  /** All that it shows is this old: it knows of no order that came after. */
  stands: 0,
  /** How it writes down an order that was cut short: with what was left of it, without, or, where it
   *  was made at once, as one that was filled. Nobody has it in writing which. */
  cut: "left" as "left" | "zero" | "filled",

  fresh() {
    Object.assign(venue, { accounts: new Map(), orders: [], numbers: new Map(), usedKeys: new Set(), late: [], heard: [], next: 1_000, fate: () => undefined, takes: 1, rests: false, refuses: null, slow: 0, lets: 0, setsAside: true, behind: 0, stands: 0, cut: "left" });
    venue.markets = [
      { name: "BTC", szDecimals: 5, maxLeverage: 40, px: 64_000, was: 62_000 },
      { name: "ETH", szDecimals: 4, maxLeverage: 25, px: 3_000, was: 3_100 },
      { name: "SOL", szDecimals: 2, maxLeverage: 10, px: 150, was: 140 },
      { name: "kPEPE", szDecimals: 0, maxLeverage: 10, px: 0.01, was: 0.011 },
      { name: "DOGE", szDecimals: 0, maxLeverage: 10, px: 0.2, was: 0.2 },
    ];
  },
  market: (coin: string) => venue.markets.find((m) => m.name === coin) as Market,
  account: (of: string) => venue.accounts.get(low(of)) as Account,
  /** Somebody has an account with so many dollars in it. */
  fund(of: string, usd: number) {
    venue.accounts.set(low(of), { cash: usd, open: new Map(), leverage: new Map(), keys: new Map(), share: 0, fills: [] });
  },
  /** What is there of an account's, and was ever sent for it. */
  resting: (of: string) => venue.orders.filter((o) => o.user === low(of) && o.status === "open" && !o.trigger),
  levels: (of: string) => venue.orders.filter((o) => o.user === low(of) && o.status === "open" && o.trigger && o.parent === null).map((o) => [o.trigger!.kind, o.trigger!.px] as const),
  sent: (kind: string) => venue.heard.filter((a) => a.to === "exchange" && a.kind === kind),

  async arrive() {
    const due = venue.late.filter((l) => l.due <= Date.now());
    venue.late = venue.late.filter((l) => !due.includes(l));
    for (const l of due) await l.go();
  },

  /* ── money ── */

  worth(a: Account) {
    let held = 0;
    for (const [coin, p] of a.open) held += p.margin + p.szi * (venue.market(coin).px - p.entry);
    return { value: a.cash + held, used: held };
  },
  aside: (of: string) => venue.resting(of).filter((o) => !o.only).reduce((n, o) => n + (o.sz * o.px) / (venue.account(of).leverage.get(o.coin)?.value ?? 20), 0),

  /** So many of an order are traded at this price. */
  trade(o: Order, sz: number, px: number, crossed: boolean, share: number) {
    const a = venue.account(o.user);
    const p = a.open.get(o.coin) ?? { szi: 0, entry: 0, margin: 0, leverage: a.leverage.get(o.coin)?.value ?? 20 };
    const start = p.szi;
    const way = o.buy ? 1 : -1;
    const closes = start * way < 0 ? Math.min(Math.abs(start), sz) : 0;
    const opens = sz - closes;
    const made = closes * (px - p.entry) * Math.sign(start);
    if (closes > 0) {
      const part = closes / Math.abs(start);
      a.cash += p.margin * part + made;
      p.margin *= 1 - part;
    }
    if (opens > 0) {
      const has = Math.abs(start) - closes;
      const margin = (opens * px) / p.leverage;
      p.entry = (has * p.entry + opens * px) / (has + opens);
      p.margin += margin;
      a.cash -= margin;
    }
    p.szi = Number((start + way * sz).toFixed(8));
    const fee = sz * px * ((crossed ? TAKER : MAKER) + share / 100_000);
    a.cash -= fee;
    if (p.szi === 0) a.open.delete(o.coin);
    else a.open.set(o.coin, p);
    o.sz = Number((o.sz - sz).toFixed(8));
    if (o.sz === 0) o.status = o.trigger ? "triggered" : "filled";
    a.fills.unshift({
      coin: o.coin, px: num(px), sz: num(sz), side: sideOf(o.buy), time: Date.now(), startPosition: num(start), dir: "", closedPnl: num(made), hash: `0x${"0".repeat(64)}`,
      oid: o.oid, crossed, fee: num(fee), tid: ++venue.next, feeToken: "USDC",
    });
    if (o.sz === 0) for (const c of venue.orders) if (c.parent === o.oid) c.parent = null;
    // A level on the whole of it goes with it. One of a fixed size stays behind.
    if (p.szi === 0) for (const t of venue.orders) if (t.user === o.user && t.coin === o.coin && t.status === "open" && t.trigger?.whole) t.status = "reduceOnlyCanceled";
  },
  liquidation(coin: string, p: Open) {
    const keep = 1 / (2 * venue.market(coin).maxLeverage);
    const size = Math.abs(p.szi);
    return p.szi > 0 ? (p.entry * size - p.margin) / (size * (1 - keep)) : (p.entry * size + p.margin) / (size * (1 + keep));
  },

  /** The price of something changes, and everything that waited for it goes off. */
  moves(coin: string, px: number) {
    const m = venue.market(coin);
    const fell = px < m.px;
    m.px = px;
    const due = (o: Order) => o.coin === coin && o.status === "open" && o.parent === null;
    for (const o of venue.orders.filter((o) => due(o) && !o.trigger && (o.buy ? px <= o.px : px >= o.px))) {
      const part = Number((o.sz * venue.takes).toFixed(m.szDecimals));
      if (part > 0) venue.trade(o, part, o.px, false, 0);
    }
    for (const [user, a] of venue.accounts) {
      const p = a.open.get(coin);
      if (p && (p.szi > 0 ? px <= venue.liquidation(coin, p) : px >= venue.liquidation(coin, p))) {
        // What was put into it is gone, and nothing else is.
        a.open.delete(coin);
        a.fills.unshift({ coin, px: num(px), sz: num(Math.abs(p.szi)), side: sideOf(p.szi < 0), time: Date.now(), startPosition: num(p.szi), dir: "Liquidated", closedPnl: num(-p.margin), hash: "0x", oid: ++venue.next, crossed: true, fee: "0", tid: ++venue.next, feeToken: "USDC" });
        for (const t of venue.orders) if (t.user === user && t.coin === coin && t.status === "open" && t.trigger?.whole) t.status = "liquidatedCanceled";
      }
    }
    for (const t of venue.orders.filter((o) => due(o) && o.trigger)) {
      const { px: at, kind } = t.trigger!;
      // It sells a long, and buys a short back.
      const above = (kind === "tp") === !t.buy;
      if (t.status !== "open" || (above ? px < at : px > at) || (above ? fell : !fell)) continue;
      const has = venue.account(t.user).open.get(coin);
      if (!has || has.szi > 0 === t.buy) {
        t.status = "reduceOnlyCanceled";
        continue;
      }
      t.sz = t.of = Math.min(t.trigger!.whole ? Infinity : t.sz, Math.abs(has.szi));
      venue.trade(t, t.sz, px, true, 0);
    }
  },

  /* ── orders ── */

  place(user: string, w: Wire, share: number, grouping: string, parent: Order | null): Wire | string {
    const a = venue.account(user);
    const m = venue.markets[w.a as number];
    const px = Number(w.p);
    const sz = Number(w.s);
    const trigger = w.t.trigger as { isMarket: boolean; triggerPx: string; tpsl: Kind } | undefined;
    if (!m) return { error: "Unknown asset." };
    if (num(Number(px.toPrecision(5))) !== num(px) && !Number.isInteger(px)) return { error: `Price must be divisible by tick size. asset=${w.a}` };
    if (!(sz > 0) || num(Number(sz.toFixed(m.szDecimals))) !== num(sz)) return { error: `Order has invalid size. asset=${w.a}` };
    const has = a.open.get(m.name)?.szi ?? 0;
    const order: Order = {
      oid: ++venue.next, user, coin: m.name, buy: w.b, px, sz, of: sz, tif: w.t.limit?.tif ?? "", only: w.r, at: Date.now(), cloid: w.c ?? null,
      trigger: trigger ? { px: Number(trigger.triggerPx), kind: trigger.tpsl, whole: grouping === "positionTpsl" } : null,
      parent: null, status: "open",
    };
    if (trigger) {
      if (venue.refuses === trigger.tpsl) return { error: `Invalid TP/SL price. asset=${w.a}` };
      const base = parent?.px && parent.status === "open" ? parent.px : m.px;
      const above = (trigger.tpsl === "tp") === !w.b;
      if (above ? order.trigger!.px <= base : order.trigger!.px >= base) return { error: `Invalid TP/SL price. asset=${w.a}` };
      if (!parent && has * (w.b ? 1 : -1) >= 0) return { error: `Reduce only order would increase position. asset=${w.a}` };
      if (parent?.status === "open") order.parent = parent.oid;
      // All of the order it came with has to be traded, or it is dropped.
      else if (parent && parent.status !== "filled") return { error: "The order it belongs to was not filled." };
      venue.orders.push(order);
      return order.parent === null ? { resting: { oid: order.oid } } : "waitingForFill";
    }
    if (w.r && has * (w.b ? 1 : -1) >= 0) return { error: `Reduce only order would increase position. asset=${w.a}` };
    if (sz * px < 10 && !(w.r && sz >= Math.abs(has))) return { error: `Order must have minimum value of $10. asset=${w.a}` };
    if (Math.abs(px / m.px - 1) > 0.95) return { error: `Order price too far from oracle asset=${w.a}` };
    const value = a.leverage.get(m.name)?.value ?? 20;
    if (!w.r && (sz * (w.b ? Math.min(px, m.px) : Math.max(px, m.px))) / value > a.cash - venue.aside(user) + 1e-9) return { error: `Insufficient margin to place order. asset=${w.a}` };

    const now = order.tif !== "Gtc";
    const meets = w.b ? px >= m.px : px <= m.px;
    const part = meets && !venue.rests ? Math.min(w.r ? Math.abs(has) : Infinity, Number((sz * venue.takes).toFixed(m.szDecimals))) : 0;
    if (part === 0 && now && !venue.rests) return { error: `Order could not immediately match against any resting orders. asset=${w.a}` };
    venue.orders.push(order);
    if (part === 0) return { resting: { oid: order.oid, ...(order.cloid ? { cloid: order.cloid } : {}) } };
    venue.trade(order, part, m.px, true, share);
    if (order.sz > 0 && now) order.status = "canceled";
    return { filled: { totalSz: num(part), avgPx: num(m.px), oid: order.oid } };
  },
  act(user: string, action: Wire): Wire {
    const a = venue.account(user);
    if (action.type === "order") {
      const share = (action.builder?.f as number | undefined) ?? 0;
      if (share > a.share) return wrong("Builder fee has not been approved.");
      const [first, ...rest] = action.orders as Wire[];
      const grouped = action.grouping === "normalTpsl";
      const is = venue.place(user, first, share, action.grouping, null);
      const parent = grouped ? (venue.orders.find((o) => o.oid === ((is as Wire).resting?.oid ?? (is as Wire).filled?.oid)) ?? null) : null;
      const more = rest.map((w) => (grouped && !parent ? is : venue.place(user, w, share, action.grouping, parent)));
      return fine("order", { statuses: [is, ...more] });
    }
    if (action.type === "cancel") {
      return fine("cancel", {
        statuses: (action.cancels as Wire[]).map((c) => {
          const o = venue.orders.find((x) => x.oid === c.o && x.user === user && x.coin === venue.markets[c.a]?.name && x.status === "open");
          if (!o) return { error: `Order was never placed, already canceled, or filled. asset=${c.a}` };
          for (const x of venue.orders) if (x === o || x.parent === o.oid) x.status = "canceled";
          return "success";
        }),
      });
    }
    if (action.type === "updateLeverage") {
      const m = venue.markets[action.asset];
      if (!m || action.leverage > m.maxLeverage) return wrong("Invalid leverage value");
      a.leverage.set(m.name, { type: action.isCross ? "cross" : "isolated", value: action.leverage });
      const p = a.open.get(m.name);
      if (p) p.leverage = action.leverage;
      return fine("default");
    }
    return wrong(`User or API Wallet can't do that: ${action.type}`);
  },

  /** What the signature says: nobody has to say who they are. */
  async signer({ action, signature, nonce, vaultAddress, expiresAfter }: Wire): Promise<Hex> {
    const own = { approveAgent: ApproveAgentTypes, approveBuilderFee: ApproveBuilderFeeTypes, usdSend: UsdSendTypes }[action.type as "usdSend"] as Record<string, { name: string; type: string }[]> | undefined;
    const sig = `${signature.r}${signature.s.slice(2)}${signature.v.toString(16)}` as Hex;
    const verifyingContract = `0x${"0".repeat(40)}` as Hex;
    if (own) {
      const [primaryType] = Object.keys(own);
      const message = Object.fromEntries(own[primaryType].map((f) => [f.name, action[f.name]]));
      return recoverTypedDataAddress({ domain: { name: "HyperliquidSignTransaction", version: "1", chainId: Number(action.signatureChainId), verifyingContract }, types: own, primaryType, message, signature: sig });
    }
    return recoverTypedDataAddress({
      domain: { name: "Exchange", version: "1", chainId: 1337, verifyingContract },
      types: { Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }] },
      primaryType: "Agent",
      message: { source: "b", connectionId: createL1ActionHash({ action, nonce, vaultAddress: vaultAddress ?? undefined, expiresAfter }) },
      signature: sig,
    });
  },
  async take(body: Wire): Promise<Wire> {
    const { action, nonce, expiresAfter } = body;
    const by = low(await venue.signer(body));
    const own = ["approveAgent", "approveBuilderFee", "usdSend"].includes(action.type);
    const good = (k: { from: number; until: number } | undefined) => k !== undefined && k.from <= Date.now() && k.until > Date.now();
    const user = own ? by : [...venue.accounts].find(([, a]) => good(a.keys.get(by)))?.[0];
    if (!user) return wrong(`User or API Wallet ${by} does not exist.`);
    if (own && (action.hyperliquidChain !== "Testnet" || (action.nonce ?? action.time) !== nonce)) return wrong("Invalid signature");
    if (expiresAfter !== undefined && Date.now() > expiresAfter) return wrong("This action has expired.");
    if (nonce < Date.now() - 2 * DAY || nonce > Date.now() + DAY) return wrong(`Invalid nonce: ${nonce} is not a current time`);
    const used = venue.numbers.get(by) ?? new Set<number>();
    if (used.has(nonce)) return wrong("Invalid nonce: duplicate nonce");
    if (used.size > 0 && nonce < Math.min(...[...used].sort((x, y) => y - x).slice(0, 100))) return wrong("Invalid nonce: nonce too low");
    venue.numbers.set(by, used.add(nonce));
    const a = venue.accounts.get(user);
    if (!a || venue.worth(a).value <= 0) return wrong(`Must deposit before performing actions. User: ${user}`);
    if (action.type === "approveBuilderFee") {
      a.share = Math.round(Number.parseFloat(action.maxFeeRate) * 1_000);
      return fine("default");
    }
    if (action.type === "approveAgent") {
      const key = low(action.agentAddress);
      const [name, until] = String(action.agentName).split(" valid_until ");
      if (venue.usedKeys.has(key)) return wrong("Extra agent already used.");
      for (const [at, k] of a.keys) if (k.name === name || k.until <= Date.now()) a.keys.delete(at);
      if (a.keys.size >= 3) return wrong("Too many extra agents.");
      venue.usedKeys.add(key);
      a.keys.set(key, { name, from: Date.now() + venue.lets, until: Number(until) });
      return fine("default");
    }
    if (action.type === "usdSend") {
      const usd = Number(action.amount);
      if (usd > a.cash - venue.aside(user) + 1e-9) return wrong("Insufficient balance for transfer");
      const to = low(action.destination);
      const first = !venue.accounts.has(to);
      if (first && usd <= 1) return wrong("Insufficient balance for the fee of a new account");
      if (first) venue.fund(to, 0);
      a.cash -= usd;
      venue.account(to).cash += usd - (first ? 1 : 0);
      if (venue.worth(a).value < 0.01) a.keys.clear();
      return fine("default");
    }
    return venue.act(user, action);
  },

  /* ── what it tells ── */

  row(o: Order): Wire {
    const kind = o.trigger && (o.trigger.kind === "tp" ? "Take Profit Market" : "Stop Market");
    return {
      coin: o.coin, side: sideOf(o.buy), limitPx: num(o.px), sz: num(o.sz), oid: o.oid, timestamp: o.at, origSz: num(o.of), triggerCondition: "N/A", isTrigger: !!o.trigger, triggerPx: num(o.trigger?.px ?? 0),
      children: o.trigger ? [] : venue.orders.filter((c) => c.parent === o.oid && c.status === "open").map(venue.row), isPositionTpsl: o.trigger?.whole ?? false, reduceOnly: o.only, orderType: kind ?? "Limit", tif: o.trigger ? null : o.tif, cloid: o.cloid,
    };
  },
  tell({ type, user, ...q }: Wire): unknown {
    const a = typeof user === "string" ? venue.accounts.get(low(user)) : undefined;
    const ctxs = venue.markets.map((m) => ({ markPx: num(m.px), midPx: num(m.px), oraclePx: num(m.px), prevDayPx: num(m.was), dayNtlVlm: num(m.px * 1_000), openInterest: "100", funding: "0.0000125", premium: "0", impactPxs: [num(m.px), num(m.px)], dayBaseVlm: "1" }));
    const meta = { universe: venue.markets.map(({ name, szDecimals, maxLeverage }) => ({ name, szDecimals, maxLeverage, marginTableId: maxLeverage })), marginTables: [], collateralToken: 0 };
    switch (type) {
      case "meta":
        return meta;
      case "metaAndAssetCtxs":
        return [meta, ctxs];
      case "clearinghouseState": {
        const { value, used } = a ? venue.worth(a) : { value: 0, used: 0 };
        const sum = { accountValue: num(value), totalNtlPos: "0", totalRawUsd: num(a?.cash ?? 0), totalMarginUsed: num(used) };
        return {
          marginSummary: sum, crossMarginSummary: sum, crossMaintenanceMarginUsed: "0", time: Date.now() - venue.stands,
          withdrawable: num(a ? Math.max(0, a.cash - (venue.setsAside ? venue.aside(user) : 0)) : 0),
          assetPositions: [...(a?.open ?? [])].map(([coin, p]) => {
            const { px, maxLeverage } = venue.market(coin);
            const profit = p.szi * (px - p.entry);
            return {
              type: "oneWay",
              position: {
                coin, szi: num(p.szi), leverage: { type: "isolated", value: p.leverage, rawUsd: "0" }, entryPx: num(p.entry), positionValue: num(Math.abs(p.szi) * px), unrealizedPnl: num(profit), returnOnEquity: num(profit / p.margin),
                liquidationPx: num(Number(venue.liquidation(coin, p).toPrecision(6))), marginUsed: num(p.margin + profit), maxLeverage, cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
              },
            };
          }),
        };
      }
      case "frontendOpenOrders":
        return venue.orders.filter((o) => o.user === low(user) && o.status === "open" && o.at <= Date.now() - venue.behind).map(venue.row).reverse();
      case "userFillsByTime":
        return (a?.fills ?? []).filter((f) => f.time >= q.startTime && f.time <= Date.now() - venue.behind);
      case "orderStatus": {
        const o = venue.orders.find((x) => x.user === low(user) && (x.oid === q.oid || (x.cloid !== null && x.cloid === q.oid)));
        if (!o || venue.slow-- > 0 || (venue.stands > 0 && o.at > Date.now() - venue.stands)) return { status: "unknownOid" };
        const short = o.status === "canceled" && o.sz > 0 ? venue.cut : "left";
        return { status: "order", order: { order: { ...venue.row(o), ...(short === "zero" ? { sz: "0.0" } : {}) }, status: short === "filled" && o.sz < o.of && o.tif !== "Gtc" ? "filled" : o.status, statusTimestamp: Date.now() } };
      }
      case "activeAssetData":
        return { user, coin: q.coin, leverage: { rawUsd: "0", ...(a?.leverage.get(q.coin) ?? { type: "cross", value: 20 }) }, maxTradeSzs: ["0", "0"], availableToTrade: ["0", "0"], markPx: num(venue.market(q.coin).px) };
      case "extraAgents":
        return [...(a?.keys ?? [])].filter(([, k]) => k.from <= Date.now()).map(([address, k]) => ({ address, name: k.name, validUntil: k.until }));
      case "maxBuilderFee":
        return a?.share ?? 0;
      case "userRole":
        return { role: a ? "user" : "missing" };
    }
    throw new Error(`the pretend exchange is not asked for ${type}`);
  },

  /** One request, over the wire. */
  async answer(to: Asked["to"], body: Wire): Promise<unknown> {
    await venue.arrive();
    const asked: Asked = { to, kind: to === "exchange" ? body.action.type : body.type, body };
    venue.heard.push(asked);
    const now = venue.fate(asked);
    const go = async () => (to === "exchange" ? venue.take(body) : venue.tell(body));
    if (now === "drop") throw new TypeError("fetch failed");
    if (now === "busy") return new Response("", { status: 429 });
    if (typeof now === "object" && "late" in now) {
      venue.late.push({ due: Date.now() + now.late, go });
      throw new TypeError("fetch failed");
    }
    if (typeof now === "object") return now.say;
    const is = await go();
    if (now === "lose") throw new TypeError("fetch failed");
    return is;
  },
};
venue.fresh();

/** Who was asked that should not have been. */
export const strays: string[] = [];
const wire = globalThis.fetch;
/** `others`: who answers for every other address. Left out, nobody does but the pretend servers
 *  that other checks have on this machine. */
export function plugIn(others?: typeof fetch) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), "http://app.test");
    if (url.host !== "api.hyperliquid-testnet.xyz") {
      const ask = others ?? (url.hostname === "127.0.0.1" ? wire : null);
      if (ask) return ask(input as string, init);
      strays.push(url.host);
      throw new TypeError("fetch failed");
    }
    const is = await venue.answer(url.pathname.slice(1) as Asked["to"], JSON.parse(String(init?.body)));
    return is instanceof Response ? is : new Response(JSON.stringify(is), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}
plugIn();

/* ───────────── wallets and devices ───────────── */

/** Somebody's wallet, and how it signs. */
export function wallet() {
  const key = generatePrivateKey();
  const is = privateKeyToAccount(key);
  return { address: low(is.address) as Hex, sign: (td: object) => is.signTypedData(td as Parameters<typeof is.signTypedData>[0]) };
}
export type Wallet = ReturnType<typeof wallet>;

/** A phone with this wallet in it. `opened()`: the page is opened again, and what it kept in
 *  memory is gone. */
export function device(w: Wallet) {
  const keys = new Map<string, AgentRecord>();
  const told = new Map<string, PerpDone>();
  const moves = new Map<string, Sent>();
  const under = new Map<string, Promise<unknown>>();
  const around: Around = {
    keys: { writable: async () => {}, get: async (of) => keys.get(of) ?? null, put: async (r) => void keys.set(r.master, r) },
    alone: (name, work) => {
      const is = (under.get(name) ?? Promise.resolve()).catch(() => {}).then(work); // the one before says so itself
      under.set(name, is);
      return is;
    },
    told: { get: (id) => told.get(id) ?? null, put: (id, is) => void told.set(id, is) },
    moves: { get: (of) => moves.get(of) ?? null, put: (of, is) => void (is ? moves.set(of, JSON.parse(JSON.stringify(is))) : moves.delete(of)) },
    now: () => Date.now(),
    wait: (ms) => clock.on(ms),
  };
  /** As PrivySdkHost has the wallet sign one of the two approvals. */
  const approve = async ({ address, request }: { address: string; request: TestnetApprovalRequest }) => {
    const { buildTestnetApproval, checkedSignature } = load("@/features/perps/hl/approvals") as typeof import("@/features/perps/hl/approvals");
    if (low(address) !== w.address) throw new Error("EVM_EMBEDDED_WALLET_NOT_FOUND");
    const { action, typedData } = buildTestnetApproval(request);
    return { action, signature: await checkedSignature(typedData, await w.sign(typedData), w.address), nonce: action.nonce };
  };
  return { around, approve, keys, told, moves };
}
export type Device = ReturnType<typeof device>;
