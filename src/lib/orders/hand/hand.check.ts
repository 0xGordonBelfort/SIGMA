// Self-check for the hand (hand.ts): orders that fill by themselves, through the
// real service (service.ts), over the store kept in memory and a chain that is a
// script in this file.
// Run:
//   npx tsx src/lib/orders/hand/hand.check.ts            every scene, then the seeded stories
//   npx tsx src/lib/orders/hand/hand.check.ts 1234       only the story of seed 1234, told line by line
//   HAND_RUNS=20 npx tsx src/lib/orders/hand/hand.check.ts   ... with twenty times as many stories
// Pure: no network, no database, no key, no file written, and time is a clock
// moved by hand.
//
// What must hold whatever happens is in `holds`, and is asked after every scene
// and all through every story:
//   • an order trades once, and never has two trades out that could both land;
//   • nothing is sent that is not written down first, on the order and beside it;
//   • an order that says it filled did, and one that was taken down did not;
//   • a limit order and a take profit trade at their own price, a carried exit
//     sells its own tokens and no more, and only one of a pair sells;
//   • its owner is told once that an order is ready, and once that it filled.
import { isDeepStrictEqual } from "node:util";
import {
  FILL_LANDING_MS,
  FILL_LONGEST_MS,
  FILL_SHOWN_WITHIN_MS,
  HANDS_AT_ONCE,
  HAND_BACK_AFTER_TRIES,
  HAND_KIND_COMES_BY,
  HAND_ONE_NEEDS_MS,
  HAND_WATCH_MS,
  LATER_MOST_MS,
  LATER_MS,
  MONEY_SLACK,
  NEXT_TRY_MOST_MS,
  ORDER_SLIPPAGE_BPS,
  OWN_PRICE_WITHIN_BPS,
  PRIOR_SLIDE_SEARCH_MS,
  REARM_AFTER_MS,
  SOLD_BY_HAND_AFTER_MS,
  STOP_STEPS_BPS,
  SWEEP_EVERY_MS,
  TELL_AFTER_MS,
  TELL_AFTER_TRIES,
} from "../constants";
import { orderExecutor } from "../executor";
import { OWN_CLAIM, isOwnClaim } from "../machine";
import { createMemoryOrderStore, type MemoryOrderStore } from "../memoryStore";
import { orderNoticeLine } from "../notice";
import { grantedTo } from "../permit/grants";
import type { AssetResolver, EvidenceOrder, EvidenceResult, FillEvidence, NetworkScope, OrderStore, PriceReader, PurseReader, StockWitness } from "../ports";
import { firstTaken } from "../server/evidenceMatch";
import { createOrderService, type OrderService, type Result, type SweepResult } from "../service";
import { ORDER_SIDE, assetKey, isLive, type OrderAsset, type OrderKind, type OrderRecord, type OrderSide, type SpotOrderView, type TradeSize } from "../types";
import { baseUnits, coinDecimals, inWhole } from "../units";
import {
  COMES,
  afterTries,
  inTurn,
  offerOf,
  toSpend,
  triesOf,
  unitsToSell,
  unsigned,
  waitAfter,
  waitLater,
  waitedLong,
  wasTold,
  withinBps,
  worstUsd,
  type Money,
} from "./decide";
import type { Cannot, HandDeps, Offer, Signed, TradeAsk, Trader, Try, TryStore } from "./ports";

let pass = 0;
let fail = 0;
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, detail: unknown = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    const said = typeof detail === "string" ? detail : show(detail);
    console.error(`FAIL ${name}${said ? `: ${said}` : ""}`);
  }
}
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
async function scene(name: string, run: () => Promise<void>) {
  try {
    await run();
  } catch (e) {
    fail += 1;
    console.error(`FAIL ${name}: the scene stopped: ${(e as Error).message}`);
  }
}

const T0 = Date.UTC(2026, 11, 29, 12, 0, 0);
const SEC = 1_000;
const MIN = 60_000;
const SCOPE: NetworkScope = { evmChainId: 46_630, cluster: "devnet" };
const MEME: OrderAsset = { chain: "solana", address: "MemeMint11111111111111111111111111111111111" };
const GRAD: OrderAsset = { chain: "solana", address: "GradMint11111111111111111111111111111111111" };
const HOOD: OrderAsset = { chain: "robinhood", address: "0x00000000000000000000000000000000000000aa" };
const ASSETS = [MEME, GRAD, HOOD];
const STOCK: OrderAsset = { chain: "solana", address: "StockMint1111111111111111111111111111111111" };
const hexOf = (user: string) => Buffer.from(user).toString("hex");
const walletOf = (user: string, chain: string) => (chain === "solana" ? `WaLLet${hexOf(user).replaceAll("0", "z")}`.padEnd(43, "1") : `0x${hexOf(user).padStart(40, "0")}`);

// ─────────────────────────── the world ───────────────────────────

/** Every seam's calls go through one of these, so that a scene can cut anything
 *  in at any of them, and a story can run several servers at once. */
type Step = (name: string, when: "before" | "after") => Promise<void>;

/** What becomes of a trade once it is sent. `lands`: how long that takes, or
 *  null: it never does. */
interface Fate {
  lands: number | null;
  /** Its answer is lost: it is sent, and the hand's own call to send it never
   *  reached the network. */
  lost?: true;
}

/** A trade that was made for an order. */
interface Made {
  ref: string;
  order: string;
  by: "hand" | "owner";
  side: OrderSide;
  user: string;
  asset: OrderAsset;
  /** Dollars it spends, or tokens it sells. */
  pays: number;
  /** The least it is to bring: tokens, or dollars. */
  least: number;
  madeAt: number;
  deadline: number;
  firstSentAt: number | null;
  /** When the network takes it in, if it does. */
  landsAt: number | null;
  /** What became of it there. */
  end: "landed" | "failed" | null;
  endAt: number | null;
  size: TradeSize | null;
  brought: number;
  /** What one of the chain's coin was worth as it was made. */
  coinUsd: number;
}

interface Purse {
  usd: number;
  tokens: Map<string, number>;
  /** What it has held of each token, and since when. */
  was: Map<string, { at: number; tokens: number }[]>;
}

/** A token has six decimals here, and no wallet holds less than the last. */
const UNITS = 1e6;
const whole = (tokens: number) => Math.round(tokens * UNITS) / UNITS;

const NEVER = new Promise<never>(() => {});
/** What a call says that was made to fail. */
const LOST = "the connection was lost";
const lost = () => new Error(LOST);

/** `chance`: what settles a turn among equals (decide.ts `inTurn`). `slow`: who is asked
 *  about a stock's price, and how a bell is rung, where a scene has them take their time. */
function world(chance: () => number = () => 0, slow: { witness?: StockWitness; announce?: () => Promise<void> } = {}) {
  const clock = { now: T0 };
  const store: MemoryOrderStore = createMemoryOrderStore();
  const record = new Map<string, Try>();
  const market = {
    usd: new Map<string, number>(ASSETS.map((a) => [assetKey(a), 100])),
    /** What one of the chain's own coin is worth. */
    coinUsd: 200,
    /** What a trade itself moves the price by, as a part of it. */
    impact: 0,
    /** Prices cannot be read. */
    down: false,
  };
  const purses = new Map<string, Purse>();
  const purse = (user: string, chain: string): Purse => {
    const key = `${user} ${chain}`;
    const its = purses.get(key) ?? { usd: 100_000, tokens: new Map(), was: new Map() };
    purses.set(key, its);
    return its;
  };
  const chain = {
    made: [] as Made[],
    /** Its node answers nobody. */
    down: false,
    /** ... or not this one question: is it there, what was there since, can it still
     *  land, what is in the wallet? (Each is asked of a source of its own.) */
    mute: { proof: false, search: false, lands: false, purse: false },
    /** How long after it landed a trade is first shown. */
    lag: 0,
    fate: (): Fate => ({ lands: 800 }),
    /** What the next `make` runs into, if anything. */
    trouble: null as null | ((ask: TradeAsk) => Cannot | null),
    /** ... and what a question for a price does. */
    offerTrouble: null as null | ((ask: TradeAsk) => Cannot | null),
    /** Trades of its owner's by hand, that no order made. */
    byHand: [] as { ref: string; user: string; asset: OrderAsset; side: OrderSide; at: number; size: TradeSize }[],
    /** Can nobody read back what a wallet has held? (Just now, or ever.) */
    noHistory: false as boolean | "never",
    /** How far behind is the node that says what is in a wallet? */
    behind: 0,
    /** How often it was searched for a trade that nobody named. */
    searches: 0,
    /** What is answered of an order's own trade, whatever became of that. */
    says: new Map<string, EvidenceResult>(),
  };
  const rights = {
    on: true,
    /** The orders whose trade is allowed, by the order it is kept under, and until when. */
    given: new Map<string, number>(),
    /** Orders that Privy did not sign for, in turn, and what is found of their
     *  wallet's key and list then (permit/service.ts `book.refused`). */
    refused: [] as string[],
    finds: (): "stands" | "gone" | "later" => "stands",
    /** Orders whose permission cannot be read. */
    unread: new Set<string>(),
  };
  /** What was wrong at the very moment it happened. */
  const wrong: string[] = [];
  /** Orders that a look stumbled over, where nothing was made to fail: none. */
  const sweep = async (by: OrderService): Promise<SweepResult> => {
    const did = await by.sweep({ withinMs: 50_000 });
    if (did.trouble !== null && !did.trouble.includes(LOST)) wrong.push(`a look had trouble: ${did.trouble}`);
    return did;
  };
  const asks: TradeAsk[] = [];

  const priceOf = (a: OrderAsset) => market.usd.get(assetKey(a)) ?? 100;
  // Rule 2, the other half of it: a trade's name is given to its order only once
  // the trade itself is kept.
  const keepReport = store.keepReport.bind(store);
  store.keepReport = async (id, claimId, ref, now, unsent) => {
    const written = record.get(id)?.sent?.ref === ref;
    const kept = await keepReport(id, claimId, ref, now, unsent);
    if (kept && claimId.startsWith(OWN_CLAIM) && !written) wrong.push(`${ref} was named before it was written down`);
    return kept;
  };

  /** A trade that an owner's own browser makes and sends. */
  function byBrowser(o: OrderRecord, usd: number, tokens: number, lands: number | null): Made {
    const side = ORDER_SIDE[o.kind];
    const m: Made = {
      ref: `sig:${o.id}-own-${chain.made.length + 1}`,
      order: o.id,
      by: "owner",
      side,
      user: o.userId,
      asset: { chain: o.chain, address: o.address },
      pays: side === "buy" ? usd : tokens,
      least: 0,
      madeAt: clock.now,
      deadline: clock.now + MIN,
      firstSentAt: clock.now,
      landsAt: lands === null ? null : clock.now + lands,
      end: null,
      endAt: null,
      size: null,
      brought: 0,
      coinUsd: market.coinUsd,
    };
    chain.made.push(m);
    return m;
  }

  function setTokens(user: string, asset: OrderAsset, amount: number, at = clock.now) {
    const its = purse(user, asset.chain);
    const tokens = whole(amount);
    const key = assetKey(asset);
    its.tokens.set(key, tokens);
    its.was.set(key, [...(its.was.get(key) ?? []), { at, tokens }]);
  }
  const holds = (user: string, asset: OrderAsset) => purse(user, asset.chain).tokens.get(assetKey(asset)) ?? 0;

  /** The network takes in what has reached it, each at its own moment. */
  function settle() {
    const due = chain.made.filter((m) => m.end === null && m.landsAt !== null && m.landsAt <= clock.now && m.landsAt <= m.deadline).sort((a, b) => (a.landsAt as number) - (b.landsAt as number));
    for (const m of due) {
      const at = m.landsAt as number;
      const its = purse(m.user, m.asset.chain);
      const price = priceOf(m.asset);
      m.endAt = at;
      if (m.side === "buy") {
        const brings = whole(m.pays / (price * (1 + market.impact)));
        if (its.usd < m.pays || brings < m.least) {
          m.end = "failed";
          continue;
        }
        its.usd -= m.pays;
        setTokens(m.user, m.asset, holds(m.user, m.asset) + brings, at);
        m.brought = brings;
        m.size = { usd: m.pays, tokens: brings, shareSold: null, shareLeft: null };
      } else {
        const held = holds(m.user, m.asset);
        const brings = m.pays * price * (1 - market.impact);
        if (held < m.pays || brings < m.least) {
          m.end = "failed";
          continue;
        }
        setTokens(m.user, m.asset, held - m.pays, at);
        its.usd += brings;
        m.brought = brings;
        m.size = { usd: brings, tokens: m.pays, shareSold: m.pays / held, shareLeft: 1 - m.pays / held };
      }
      m.end = "landed";
      const twice = chain.made.filter((x) => x.order === m.order && x.end === "landed");
      if (twice.length > 1) wrong.push(`order ${m.order} traded twice: ${twice.map((x) => x.ref).join(" and ")}`);
    }
  }

  // ── the seams ──

  const assets: AssetResolver = {
    normalize: (a) => ({ chain: a.chain, address: a.address }),
    resolve: async (a) => a.address === STOCK.address ? { kind: "stock", chain: "solana", address: a.address, evmChainId: null, cluster: null, label: "NVDAX", mayBuy: true } : ({
      kind: "launch",
      chain: a.chain as "solana" | "robinhood",
      address: a.address,
      evmChainId: a.chain === "robinhood" ? SCOPE.evmChainId : null,
      cluster: a.chain === "solana" ? SCOPE.cluster : null,
      label: "MEME",
      state: "live",
      paired: false,
      mayBuy: true,
    }),
  };
  const prices: PriceReader = {
    sharesPerToken: async () => null,
    async read(asked) {
      settle();
      return new Map(
        asked.map((a) => [
          assetKey(a),
          market.down
            ? { ok: false as const, gap: "unreachable" as const, detail: "no answer" }
            : a.assetKind === "stock"
            ? { ok: true as const, observation: { priceUsd: priceOf(a), observedAt: clock.now, source: "stock-venue" as const, sharesPerToken: 1 } }
            : { ok: true as const, observation: { priceUsd: priceOf(a), observedAt: clock.now, source: a.chain === "solana" ? ("solana-curve" as const) : ("robinhood-curve" as const), coinUsd: market.coinUsd } },
        ])
      );
    },
  };
  /** What is in a wallet, in the chain's coin. */
  const coinOf = (user: string, chain: string) => ({ units: baseUnits(purse(user, chain).usd / market.coinUsd, coinDecimals(chain)), usd: market.coinUsd, keep: 0n });
  const purseReader: PurseReader = {
    async read(user, asset, _wallet, side) {
      settle();
      if (chain.down || chain.mute.purse) return null;
      const at = clock.now - chain.behind;
      const then = (purse(user, asset.chain).was.get(assetKey(asset)) ?? []).filter((x) => x.at <= at).sort((a, b) => a.at - b.at).at(-1)?.tokens ?? 0;
      const stock = asset.assetKind === "stock";
      return { at, coin: stock ? null : coinOf(user, asset.chain), balance: stock ? { usd: 1_000 } : null, tokens: side === "sell" ? then : null };
    },
    // (Nobody here has a page that brings anything back, and nobody is short of dollars.)
    coin: async () => null,
    freed: async () => null,
    each: () => 0n,
  };

  const DOWN: EvidenceResult = { state: "unavailable", why: "the node is down", unread: true };
  const shown = (m: Made) => m.end !== null && (m.endAt as number) + chain.lag <= clock.now;
  function judged(o: EvidenceOrder, m: Made): EvidenceResult {
    if (m.end === "failed") return { state: "rejected", why: "the trade failed" };
    if (m.user !== o.userId || assetKey(m.asset) !== assetKey(o) || m.side !== o.side) return { state: "rejected", why: "the trade is another's" };
    return { state: "confirmed", ref: m.ref, at: m.endAt as number, tokensRaw: 1n, quoteRaw: 1n, size: m.size, wallet: walletOf(m.user, m.asset.chain) };
  }
  /** (That a trade fills another order already is known to a search, and to the write of
   *  a fill. To ask for one by its name says nothing of it.) */
  const free = (o: { id: string }, ref: string) => !store.all().some((x) => x.id !== o.id && x.fillRef === ref);
  const evidence: FillEvidence = {
    async check(o, ref) {
      settle();
      const said = chain.says.get(o.id);
      if (said) return said;
      if (chain.down || chain.mute.proof) return DOWN;
      const m = chain.made.find((x) => x.ref === ref && shown(x));
      return m ? judged(o, m) : { state: "not-found" };
    },
    async discover(o, accept) {
      settle();
      chain.searches += 1;
      if (chain.down || chain.mute.search) return DOWN;
      // (From that slide on, and no later than its own trade can have been made.)
      const inItsTime = (at: number) => at >= o.fillStartedAt - 2_000 && at <= (o.notAfter ?? Number.POSITIVE_INFINITY);
      const its = chain.made.filter((m) => shown(m) && m.end === "landed" && m.user === o.userId && free(o, m.ref) && inItsTime(m.endAt as number)).map((m) => ({ at: m.endAt as number, r: judged(o, m) }));
      const hand = chain.byHand
        .filter((t) => t.user === o.userId && assetKey(t.asset) === assetKey(o) && t.side === o.side && free(o, t.ref) && inItsTime(t.at))
        .map((t) => ({ at: t.at, r: { state: "confirmed", ref: t.ref, at: t.at, tokensRaw: 1n, quoteRaw: 1n, size: t.size, wallet: walletOf(t.user, t.asset.chain) } as EvidenceResult }));
      const all = [...its, ...hand].sort((a, b) => a.at - b.at);
      return firstTaken({ candidates: all, judge: (x) => x.r, accept, limit: 100 });
    },
    knowsWallet: async () => true,
  };

  const isCannot = (r: Offer | Cannot): r is Cannot => "cannot" in r;
  const raw = (n: number) => BigInt(Math.max(0, Math.floor(n * UNITS)));
  const trader: Trader = {
    async offer(ask) {
      settle();
      asks.push(ask);
      if (chain.down || market.down) return { cannot: "later", why: "no answer" };
      const trouble = chain.offerTrouble?.(ask) ?? null;
      if (trouble) return trouble;
      const { order, sizing } = ask;
      const its = purse(order.userId, order.chain);
      const price = priceOf(order);
      const least = (brings: number, atWorst: number) => Math.max(brings * (1 - ask.withinBps / 10_000), atWorst);
      if (ORDER_SIDE[order.kind] === "buy") {
        const usd = "usd" in sizing ? sizing.usd : 0;
        if (its.usd < usd * 0.98) return { cannot: "owner", why: "there is not enough in the wallet" };
        const pays = Math.min(usd, its.usd);
        const brings = pays / (price * (1 + market.impact));
        const atWorst = ask.worstUsd === null ? 0 : pays / ask.worstUsd;
        return { pays: raw(pays), brings: raw(brings), least: raw(least(brings, atWorst)), priceUsd: pays / brings, meets: brings >= atWorst };
      }
      const held = holds(order.userId, order);
      if (held <= 0) return { cannot: "gone", why: "there is none of it" };
      const wants = "tokens" in sizing ? sizing.tokens : "pct" in sizing ? (held * sizing.pct) / 100 : sizing.usd / price;
      const pays = whole(Math.min(held, wants));
      if (pays === 0) return { cannot: "price", why: "it brings nothing" };
      const brings = pays * price * (1 - market.impact);
      const atWorst = ask.worstUsd === null ? 0 : pays * ask.worstUsd;
      return { pays: raw(pays), brings: raw(brings), least: raw(least(brings, atWorst)), priceUsd: brings / pays, meets: brings >= atWorst };
    },
    async make(ask, offer) {
      settle();
      const trouble = chain.trouble?.(ask) ?? null;
      if (trouble) return trouble;
      if (chain.down) return { cannot: "later", why: "no answer" };
      const now = await this.offer(ask);
      asks.pop();
      if (isCannot(now)) return now;
      if (now.brings < offer.least) return { cannot: "price", why: "the market moved" };
      if (!rights.given.has(grantedTo(ask.order))) return { cannot: "permit", why: "the list does not hold it" };
      const ref = `sig:${ask.order.id}-${chain.made.length + 1}`;
      const deadline = clock.now + MIN;
      chain.made.push({
        ref,
        order: ask.order.id,
        by: "hand",
        side: ORDER_SIDE[ask.order.kind],
        user: ask.order.userId,
        asset: { chain: ask.order.chain, address: ask.order.address },
        // (What it pays with is so much of the coin, whatever that is worth by now.)
        pays: ORDER_SIDE[ask.order.kind] === "buy" ? Math.min(Number(offer.pays) / UNITS, inWhole(ask.order.payMostRaw ?? 0n, coinDecimals(ask.order.chain)) * market.coinUsd) : Number(offer.pays) / UNITS,
        least: Number(offer.least) / UNITS,
        madeAt: clock.now,
        deadline,
        firstSentAt: null,
        landsAt: null,
        end: null,
        endAt: null,
        size: null,
        brought: 0,
        coinUsd: market.coinUsd,
      });
      return { ref, bytes: `bytes of ${ref}`, lastBlock: null, deadline };
    },
    async send(signed) {
      settle();
      const m = chain.made.find((x) => x.ref === signed.ref) as Made;
      const o = store.all().find((x) => x.id === m.order) as OrderRecord;
      if (signed.bytes !== `bytes of ${m.ref}`) wrong.push(`${m.ref} was sent as something else`);
      if (clock.now <= m.deadline) {
        // Rule 2: written down first, on the order and beside it. (One that has
        // landed by now is the same trade however often it is sent.)
        if (m.end === null && (o.status !== "filling" || o.fillReportedRef !== m.ref)) wrong.push(`${m.ref} was sent for an order that does not name it (${o.status}, ${o.fillReportedRef})`);
        if (m.end === null && record.get(o.id)?.sent?.ref !== m.ref) wrong.push(`${m.ref} was sent and is in no record`);
        // Rule 3: nothing else of this order's can still land.
        const others = chain.made.filter((x) => x.order === m.order && x !== m && x.firstSentAt !== null && (x.end === "landed" || (x.end === null && clock.now <= x.deadline)));
        if (others.length > 0) wrong.push(`${m.ref} was sent beside ${others.map((x) => x.ref).join()}`);
      }
      const fate = chain.fate();
      m.firstSentAt ??= clock.now;
      if (fate.lost || m.landsAt !== null) return;
      if (fate.lands !== null) m.landsAt = clock.now + fate.lands;
    },
    async mayLand(signed) {
      settle();
      if (chain.down || chain.mute.lands) return null;
      const m = chain.made.find((x) => x.ref === signed.ref) as Made;
      if (m.end !== null) return null;
      return clock.now <= m.deadline;
    },
    async heldSince(buy) {
      settle();
      if (chain.noHistory === "never") return "never";
      if (chain.down || chain.noHistory) return null;
      const at = chain.made.find((m) => m.ref === buy.fillRef)?.endAt ?? null;
      if (at === null) return null;
      const since = (purse(buy.userId, buy.chain).was.get(assetKey(buy)) ?? []).filter((x) => x.at >= at);
      const had = since.map((x) => x.tokens);
      return had.length === 0 ? null : { least: Math.min(...had), most: Math.max(...had), now: holds(buy.userId, buy) };
    },
  };
  const tries: TryStore = {
    of: async (ids) => new Map(ids.flatMap((id) => (record.has(id) ? [[id, { ...(record.get(id) as Try) }]] : []))),
    async put(one) {
      if ((record.get(one.orderId)?.slide ?? 0) <= one.slide) record.set(one.orderId, { ...one });
    },
  };

  let tokens = 0;
  /** One server. `step` is told of every call it makes, before and after; one
   *  that is killed makes no more, and hears no more answers. */
  function server(step: Step = async () => {}) {
    const life = { dead: false };
    let died = () => {};
    const gone = new Promise<"killed">((resolve) => (died = () => resolve("killed")));
    const at = async (name: string, when: "before" | "after") => {
      if (life.dead) return NEVER;
      await step(name, when);
      if (life.dead) return NEVER;
    };
    const through = <T extends object>(name: string, seam: T): T =>
      new Proxy(seam, {
        get(of, key, self) {
          const fn = Reflect.get(of, key, self) as unknown;
          if (typeof fn !== "function") return fn;
          // (These answer at once, and ask nobody.)
          if (name === "assets") return fn.bind(of);
          return async (...args: unknown[]) => {
            await at(`${name}.${String(key)}`, "before");
            const answer = await (fn as (...a: unknown[]) => unknown).apply(of, args);
            await at(`${name}.${String(key)}`, "after");
            return answer;
          };
        },
      });
    const hand: HandDeps = {
      on: () => rights.on,
      permits: through("permits", {
        async of(order: OrderRecord, now: number) {
          if (rights.unread.has(order.id)) throw new Error("the permission cannot be read");
          const until = rights.given.get(grantedTo(order));
          if (until === undefined || until <= now) return null;
          return {
            id: "p",
            wallet: { chain: order.chain as "solana" | "robinhood", network: "devnet", address: order.wallet as string },
            walletId: "w",
            seenAt: T0,
            grant: { order: grantedTo(order), token: order.address, side: ORDER_SIDE[order.kind], most: null, least: null, until: until / 1000, curve: true, pool: null, program: null },
          };
        },
        async refused(order: OrderRecord) {
          rights.refused.push(order.id);
          const found = rights.finds();
          if (found !== "gone") return found;
          // (Then it is so for every order of that wallet's.)
          const its = store.all().filter((o) => o.userId === order.userId && o.chain === order.chain);
          for (const o of its) rights.given.delete(grantedTo(o));
          await store.handTo(order.userId, its.map((o) => o.id), "signer", "notify", clock.now);
          return found;
        },
      }),
      trader: () => through("trader", trader),
      tries: through("tries", tries),
      random: chance,
      async sleep(ms) {
        clock.now += ms;
        await at("sleep", "after");
      },
    };
    const executor = orderExecutor({ announce: slow.announce ?? (() => {}), away: () => rights.on });
    const svc: OrderService = createOrderService({
      store: through("store", store as OrderStore),
      assets: through("assets", assets),
      prices: through("prices", prices),
      // (`each` is a figure, and asks nobody.)
      purses: { ...through("purses", purseReader), each: purseReader.each },
      evidence: through("evidence", evidence),
      executor,
      hand,
      ...(slow.witness ? { witness: slow.witness } : {}),
      switches: () => ({ placing: true, watching: true }),
      scope: SCOPE,
      now: () => clock.now,
      newToken: () => `token-${(tokens += 1)}`,
      limitsPerAsset: 12,
    });
    return {
      svc,
      /** Whatever this server is doing ends here, in the middle. */
      kill() {
        life.dead = true;
        died();
      },
      /** What it answers, or "killed". */
      run: <T>(call: Promise<T>): Promise<T | "killed"> => Promise.race([call, gone]),
    };
  }
  const main = server();
  return { clock, store, record, market, chain, rights, wrong, asks, priceOf, purse, setTokens, holds, settle, byBrowser, server, sweep, svc: main.svc };
}
type World = ReturnType<typeof world>;

let keys = 0;
function value<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`${what} was refused: ${r.refusal.code} "${r.refusal.message}"`);
  return r.value;
}
/** An order that its owner lets fill by itself: placed, and its permission seen. */
async function place(w: World, user: string, asset: OrderAsset, kind: OrderKind, levelUsd: number, over: Record<string, unknown> = {}, by: OrderService = w.svc): Promise<string> {
  if (ORDER_SIDE[kind] === "sell" && w.holds(user, asset) === 0) w.setTokens(user, asset, 1_000);
  const size = kind === "limit-buy" ? { sizeUsd: 100 } : kind === "limit-sell" ? { sizePct: 50 } : {};
  const body = { asset, kind, levelUsd, wallet: walletOf(user, asset.chain), idempotencyKey: `hand-check-${String((keys += 1)).padStart(6, "0")}`, ...size, ...over };
  const { order } = value(await by.place(user, body), `placing a ${kind}`);
  allow(w, order.id);
  await w.store.handTo(user, [order.id], "notify", "signer", w.clock.now);
  return order.id;
}
const allow = (w: World, order: string, until = w.clock.now + 90 * 24 * 60 * MIN) => void w.rights.given.set(order, until);
/** They do not want their orders to fill by themselves any more (permit/service.ts
 *  `off`). */
async function turnsOff(w: World, user: string): Promise<void> {
  const its = w.store.all().filter((o) => o.userId === user);
  for (const o of its) w.rights.given.delete(grantedTo(o));
  for (const from of ["signer", "handed"] as const) await w.store.handTo(user, its.map((o) => o.id), from, "notify", w.clock.now);
}
const peek = (w: World, id: string): OrderRecord => {
  const o = w.store.all().find((x) => x.id === id);
  if (!o) throw new Error(`order ${id} is gone`);
  return o;
};
const goes = (w: World, asset: OrderAsset, usd: number) => void w.market.usd.set(assetKey(asset), usd);
async function look(w: World, ms = SWEEP_EVERY_MS, by: OrderService = w.svc): Promise<SweepResult> {
  w.clock.now += ms;
  return w.sweep(by);
}
async function looks(w: World, forMs: number): Promise<void> {
  for (let left = forMs; left > 0; left -= SWEEP_EVERY_MS) await look(w);
}
const movesOf = (w: World, id: string) => w.store.events.filter((e) => e.orderId === id && e.move !== null).map((e) => e.move as string);
const linesOf = (w: World, id: string) => w.store.events.filter((e) => e.orderId === id).map((e) => e.type as string);
const bellsOf = (w: World, id: string) => w.store.events.filter((e) => e.orderId === id && e.notificationId !== null).map((e) => e.type as string);
const madeFor = (w: World, id: string) => w.chain.made.filter((m) => m.order === id);
const landedFor = (w: World, id: string) => madeFor(w, id).filter((m) => m.end === "landed");
const bellSays = (o: OrderRecord): string => orderNoticeLine({ ...o, levelUsd: String(o.levelUsd) });
const viewOf = async (w: World, user: string, id: string): Promise<SpotOrderView> => value(await w.svc.get(user, id), "the order");
const slidOnAt = async (w: World, id: string, priceUsd: number, part: number): Promise<void> => (goes(w, MEME, priceUsd), slidOn(w, id, part));
/** Ready, and its owner told. They slide, trade so much of it, and are gone. */
async function slidOn(w: World, id: string, part: number, begun: () => void = () => {}): Promise<void> {
  const o = peek(w, id);
  w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
  await looks(w, 6 * MIN);
  value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the slide");
  begun();
  w.byBrowser(peek(w, id), o.kind === "limit-buy" ? 100 * part : 0, w.holds("ann", MEME) * part, 2 * SEC);
  while (peek(w, id).status === "filling") await look(w);
  w.chain.trouble = null;
}
/** Its owner trades by hand, in no order of theirs: sells that share of what is there,
 *  or buys for so many dollars. */
function sellsByHand(w: World, asset: OrderAsset, share: number): void {
  const held = w.holds("ann", asset);
  w.chain.byHand.push({ ref: `sig:hand-${w.chain.byHand.length}`, user: "ann", asset, side: "sell", at: w.clock.now, size: { usd: null, tokens: held * share, shareSold: share, shareLeft: 1 - share } });
  w.setTokens("ann", asset, held * (1 - share));
}
function buysByHand(w: World, asset: OrderAsset, usd: number): void {
  const tokens = usd / w.priceOf(asset);
  w.chain.byHand.push({ ref: `sig:hand-${w.chain.byHand.length}`, user: "ann", asset, side: "buy", at: w.clock.now, size: { usd, tokens, shareSold: null, shareLeft: null } });
  w.setTokens("ann", asset, w.holds("ann", asset) + tokens);
}
/** Placed, and its price come: one more look trades. (The first look sees the
 *  level, the second confirms it.) */
async function atItsLevel(w: World, user: string, asset: OrderAsset, kind: OrderKind, levelUsd: number, over: Record<string, unknown> = {}): Promise<string> {
  const id = await place(w, user, asset, kind, levelUsd, over);
  goes(w, asset, levelUsd);
  await look(w);
  return id;
}

/** What must hold in any world, at any moment. */
function holds(w: World, where: string): void {
  w.settle();
  const said: string[] = [...w.wrong];
  for (const o of w.store.all()) {
    const mine = w.chain.made.filter((m) => m.order === o.id);
    const landed = mine.filter((m) => m.end === "landed");
    if (landed.length > 1) said.push(`${o.id} traded ${landed.length} times`);
    if (o.status === "filled" && !(landed.length === 1 && landed[0].ref === o.fillRef) && !w.chain.byHand.some((t) => t.ref === o.fillRef)) said.push(`${o.id} says it filled by ${o.fillRef}, and its trades are ${show(mine.map((m) => [m.ref, m.end]))}`);
    if (o.status === "cancelled" && o.closeReason === "user" && landed.length > 0) said.push(`${o.id} was taken down, and traded`);
    // A buy at its price, and a sell at its own: within what the hand allows.
    const near = OWN_PRICE_WITHIN_BPS / 10_000 + 1e-6;
    for (const m of landed.filter((x) => x.by === "hand")) {
      const price = m.side === "buy" ? m.pays / m.brought : m.brought / m.pays;
      if (o.kind === "limit-buy" && price > o.levelUsd * (1 + near)) said.push(`${o.id} bought at ${price}, and its level is ${o.levelUsd}`);
      if ((o.kind === "limit-sell" || o.kind === "take-profit") && price < o.levelUsd * (1 - near)) said.push(`${o.id} sold at ${price}, and its level is ${o.levelUsd}`);
      if (o.sizeTokens !== null && m.pays > o.sizeTokens * (1 + 1e-6)) said.push(`${o.id} sold ${m.pays} of its ${o.sizeTokens}`);
      if (o.kind === "limit-buy" && m.pays > (o.sizeUsd as number) * (1 + 1e-6)) said.push(`${o.id} spent ${m.pays} of its ${o.sizeUsd}`);
      // (Of a coin that has fallen, what was set aside for it and no more.)
      const setAside = inWhole(o.payMostRaw ?? 0n, coinDecimals(o.chain)) * m.coinUsd;
      if (o.kind === "limit-buy" && m.pays > setAside * (1 + 1e-6)) said.push(`${o.id} spent ${m.pays}, and ${setAside} was set aside for it`);
    }
    // Who made the trade that filled it: only what Sigma's own sale brought in is
    // Sigma's to bring back into dollars (book.ts).
    const byHand = landed.some((m) => m.by === "hand" && m.ref === o.fillRef);
    if (o.status === "filled" && o.filledAway !== byHand) said.push(`${o.id} says it was ${o.filledAway ? "" : "not "}filled by Sigma, by ${o.fillRef}`);
    // One of a pair sells.
    if (o.parentId !== null && landed.length > 0) {
      const beside = w.store.all().filter((x) => x.id !== o.id && x.parentId === o.parentId && w.chain.made.some((m) => m.order === x.id && m.end === "landed"));
      if (beside.length > 0) said.push(`${o.id} and ${beside[0].id} both sold what one buy brought in`);
    }
    // Told once that it is ready, for each time that it was, and once of its fill.
    const bells = w.store.events.filter((e) => e.orderId === o.id && e.notificationId !== null);
    let ready = 0;
    for (const e of w.store.events.filter((x) => x.orderId === o.id)) {
      if (e.move === "trigger") ready = 0;
      if ((e.move === "trigger" || e.move === "hand-back") && e.notificationId !== null) ready += 1;
      if (ready > 1) said.push(`${o.id}: its owner was told twice that it is ready`);
    }
    if (bells.filter((e) => e.type === "filled").length > 1) said.push(`${o.id}: its owner was told twice that it filled`);
    if (o.executor !== "notify" && o.status === "filled" && landed.length === 1 && landed[0].by === "hand" && !bells.some((e) => e.type === "filled")) said.push(`${o.id} filled by itself, and nobody was told`);
  }
  // What nobody may ever read.
  const wire = JSON.stringify(w.store.events);
  if (wire.includes(OWN_CLAIM)) said.push("a claim is in the history");
  check(`${where}: everything that must hold does`, said.length === 0, said.slice(0, 4).join("; "));
}

// ─────────────────────────── the decisions ───────────────────────────

function decisions() {
  const order = (kind: OrderKind, over: Partial<OrderRecord> = {}) => ({ id: "o", kind, levelUsd: 100, triggeredAt: T0, lastNotifiedAt: null, ...over }) as OrderRecord;
  const part = OWN_PRICE_WITHIN_BPS / 100;
  check("a buy may cost its level and a hair more, on the whole trade", Math.abs((worstUsd(order("limit-buy")) as number) - (100 + part)) < 1e-9);
  check("a limit sell and a take profit bring theirs, less a hair", (["limit-sell", "take-profit"] as const).every((k) => Math.abs((worstUsd(order(k)) as number) - (100 - part)) < 1e-9));
  check("a stop has no price of its own to hold out for", worstUsd(order("stop-loss")) === null);
  check("each try takes less than the one before it, down to an order's own slippage and no further", eq([0, 1, 2, 3, 4, 19].map(withinBps), [...STOP_STEPS_BPS, ORDER_SLIPPAGE_BPS, ORDER_SLIPPAGE_BPS]) && withinBps(-1) === STOP_STEPS_BPS[0]);
  check("the first that did not go through goes again at once; the next ones wait longer each, and never more than the most", eq([0, 1, 2, 3, 4, 5, 6, 20].map(waitAfter), [0, 0, 5_000, 10_000, 20_000, 40_000, NEXT_TRY_MOST_MS, NEXT_TRY_MOST_MS]));
  check("a stop comes first, then what takes a profit, then what buys", COMES["stop-loss"] < COMES["take-profit"] && COMES["take-profit"] < COMES["limit-sell"] && COMES["limit-sell"] < COMES["limit-buy"]);
  check("its owner is told after a few, and it is theirs after many", afterTries(TELL_AFTER_TRIES - 1) === "go-on" && afterTries(TELL_AFTER_TRIES) === "tell" && afterTries(HAND_BACK_AFTER_TRIES - 1) === "tell" && afterTries(HAND_BACK_AFTER_TRIES) === "hand-back");
  const sent: Signed = { ref: "sig:1", bytes: "b", lastBlock: 5, deadline: null };
  const kept: Try = { orderId: "o", readyAt: T0, tries: 3, nextAt: T0 + 9, slide: 4, sent, settled: false };
  check("the same readiness goes on with its tries", triesOf(order("stop-loss"), kept) === kept);
  check("ready anew, they count from nothing, and what is known of the last trade stays", eq(triesOf(order("stop-loss", { triggeredAt: T0 + 1 }), kept), { orderId: "o", readyAt: T0 + 1, tries: 0, nextAt: null, slide: 4, sent, settled: false }));
  check("with no record, there was none", eq(triesOf(order("stop-loss"), undefined), { orderId: "o", readyAt: T0, tries: 0, nextAt: null, slide: 0, sent: null, settled: false }));
  check("told is told of THIS readiness", !wasTold(order("stop-loss")) && !wasTold(order("stop-loss", { lastNotifiedAt: T0 - 1 })) && wasTold(order("stop-loss", { lastNotifiedAt: T0 })));
  check("a price that is there and cannot be had is waited for so long and no longer in silence", !waitedLong(order("limit-buy"), T0 + TELL_AFTER_MS - 1) && waitedLong(order("limit-buy"), T0 + TELL_AFTER_MS));
  check("what does not answer is asked again a little later, and less often the longer that goes on", eq([0, 10 * SEC, 20 * MIN, 24 * 60 * MIN].map(waitLater), [LATER_MS, LATER_MS, MIN, LATER_MOST_MS]));
  check("no signature: at Privy's own trouble it waits, at a refusal its permission is looked at, and one it cannot read is its owner's", eq((["later", "refused", "no-right", "wrong"] as const).map((trouble) => unsigned({ ok: false, trouble, said: "x" }).cannot), ["later", "refused", "refused", "owner"]));

  // ── In what turn ──
  const job = (userId: string, kind: OrderKind, over: Partial<OrderRecord> = {}) => ({ order: order(kind, { userId, status: "triggered", ...over }) });
  const turns = (jobs: ReturnType<typeof job>[], random = () => 0) => inTurn(jobs, random).map(({ order: o }) => `${o.userId}'s ${o.kind}${wasTold(o) ? ", told" : ""}${o.status === "filling" ? ", under way" : ""}`);
  const six = turns([job("a", "limit-buy"), job("b", "stop-loss", { lastNotifiedAt: T0 }), job("c", "take-profit"), job("d", "stop-loss"), job("e", "limit-sell"), job("f", "limit-buy", { status: "filling" })]);
  check(
    "what is under way and what gets out come first, then what takes a profit, then what buys, and last those whose owner has been told",
    eq([...six.slice(0, 2)].sort(), ["d's stop-loss", "f's limit-buy, under way"]) && eq(six.slice(2), ["c's take-profit", "e's limit-sell", "a's limit-buy", "b's stop-loss, told"]),
    six
  );
  const many = [...Array.from({ length: 30 }, (_, i) => job("a", "stop-loss", { triggeredAt: T0 - 1_000 + i })), job("b", "stop-loss"), job("c", "limit-buy"), job("d", "take-profit")];
  const turn = turns(many);
  check("everybody's first comes before anybody's second: thirty of one account's hold up nobody else's", turn.indexOf("b's stop-loss") <= 1 && turn.indexOf("d's take-profit") <= HAND_KIND_COMES_BY + 2 && turn.indexOf("c's limit-buy") <= 3 * HAND_KIND_COMES_BY + 3 && turn.length === many.length, turn);
  check("... and one account's own go oldest first", eq(inTurn(many, () => 0).filter((j) => j.order.userId === "a").map((j) => j.order.triggeredAt), many.slice(0, 30).map((j) => j.order.triggeredAt)));
  let draws = 0;
  const dice = [0.9, 0.1, 0.5];
  check("among equals it is by chance", eq(turns([job("a", "stop-loss"), job("b", "stop-loss"), job("c", "stop-loss")], () => dice[draws++]), ["b's stop-loss", "c's stop-loss", "a's stop-loss"]));

  // ── What a trade comes to: a coin of 6 places, paid for in one of 9 at $200 ──
  const money: Money = { decimals: 6, payDecimals: 9, payUsd: 200 };
  const asks = (kind: OrderKind, levelUsd: number, tries = 0, least: string | null = null) => {
    const o = order(kind, { levelUsd });
    return { order: o, permit: { grant: { least } }, worstUsd: worstUsd(o), withinBps: withinBps(tries) } as unknown as TradeAsk;
  };
  const SOL = 1_000_000_000n;
  const TOK = 1_000_000n;
  // $100 for 1,000 tokens: ten cents each, with an order for ten cents.
  const at = offerOf(asks("limit-buy", 0.1), money, SOL / 2n, 1_000n * TOK);
  check("a buy at its own price: a price in dollars, and it may bring as little less as its own price allows", Math.abs(at.priceUsd - 0.1) < 1e-12 && at.meets && at.least === BigInt(Math.ceil((100 / (0.1 * (1 + part / 100))) * 1e6)), at);
  check("... at that price and a hair it is still made", offerOf(asks("limit-buy", 0.1), money, SOL / 2n, at.least).meets && !offerOf(asks("limit-buy", 0.1), money, SOL / 2n, at.least - 1n).meets);
  const cheap = offerOf(asks("limit-buy", 0.2), money, SOL / 2n, 1_000n * TOK);
  check("a buy far under its price still takes what the market offers, less a few percent", cheap.least === (1_000n * TOK * BigInt(10_000 - STOP_STEPS_BPS[0])) / 10_000n, cheap);
  check("the fewest that the wallet's list allows is the fewest it takes", offerOf(asks("limit-buy", 0.1, 0, String(999n * TOK)), money, SOL / 2n, 1_000n * TOK).least === 999n * TOK && !offerOf(asks("limit-buy", 0.1, 0, String(1_001n * TOK)), money, SOL / 2n, 1_000n * TOK).meets);
  // 1,000 tokens for $100.
  const sells = offerOf(asks("take-profit", 0.1), money, 1_000n * TOK, SOL / 2n);
  check("a take profit brings its own price, less a hair, in the chain's coin", Math.abs(sells.priceUsd - 0.1) < 1e-12 && sells.meets && Math.abs(Number(sells.least) - (0.5e9 * (100 - part)) / 100) < 2, sells);
  check("... and is not made under it", !offerOf(asks("take-profit", 0.1), money, 1_000n * TOK, sells.least - 1n).meets);
  const stops = [0, 1, 2, 3, 9].map((t) => offerOf(asks("stop-loss", 0.1, t), money, 1_000n * TOK, SOL / 10n));
  check("a stop sells at the price there is, however low, and holds out for less on each try", stops.every((s) => s.meets) && eq(stops.map((s) => s.least), [...STOP_STEPS_BPS, STOP_STEPS_BPS[3]].map((bps) => ((SOL / 10n) * BigInt(10_000 - bps)) / 10_000n)), stops);
  check("where the market holds the least against another figure, that one is used", offerOf(asks("stop-loss", 0.1), money, 1_000n * TOK, SOL, SOL / 2n).least === ((SOL / 2n) * BigInt(10_000 - STOP_STEPS_BPS[0])) / 10_000n);
  check("a trade that brings nothing is none, and none asks for nothing", !offerOf(asks("stop-loss", 0.1), money, 1n, 0n).meets && offerOf(asks("stop-loss", 0.1), money, 1n, 1n).least === 1n);

  // ── How much it is ──
  const held = 1_234_567_891n;
  check("a share of what is held, to the last unit where it is all of it", unitsToSell({ pct: 100 }, held, 6) === held && unitsToSell({ pct: 50 }, held, 6) === held / 2n && unitsToSell({ pct: 12.5 }, held, 6) === (held * 1_250n) / 10_000n);
  check("so many tokens are so many, and never more than there are", unitsToSell({ tokens: 100 }, held, 6) === 100n * TOK && unitsToSell({ tokens: 5_000 }, held, 6) === held && unitsToSell({ tokens: 1_234 }, held, 6) === held);
  check("... and none of nothing", unitsToSell({ tokens: 0 }, held, 6) === 0n && unitsToSell({ pct: 100 }, 0n, 6) === 0n);
  check("so many dollars are for the market to say", unitsToSell({ usd: 5 }, held, 6) === null);
  const slack = (SOL * BigInt(Math.round(MONEY_SLACK * 10_000))) / 10_000n;
  check("a buy spends what it is for", toSpend(SOL, null, 2n * SOL, SOL / 100n) === SOL && toSpend(SOL, null, SOL + SOL / 100n, SOL / 100n) === SOL);
  check("... or what there is beside the network fee, where that is next to nothing less", toSpend(SOL, null, SOL, slack) === SOL - slack && toSpend(SOL, null, SOL, slack + 1n) === null && toSpend(SOL, null, 0n, 0n) === null && toSpend(SOL, null, 5n, 10n) === null);
  check("... and never more of the coin than was set aside for it, however much there is", toSpend(SOL, SOL / 2n, 9n * SOL, 0n) === SOL / 2n && toSpend(SOL, 2n * SOL, 9n * SOL, 0n) === SOL && toSpend(SOL, SOL, 9n * SOL, 0n) === SOL);
  check("... which is what must be there for it, and no more", toSpend(SOL, SOL / 2n, SOL / 2n, 0n) === SOL / 2n && toSpend(SOL, SOL / 2n, SOL / 4n, 0n) === null);
}

// ─────────────────────────── the scenes ───────────────────────────

async function scenes() {
  await scene("a limit buy, and the take profit and the stop it carries, with nobody there", async () => {
    const w = world();
    const buy = await place(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    check("placed: it fills by itself, and the screen is told so", (await viewOf(w, "ann", buy)).fillsItself);
    await look(w);
    check("its price is not there: nothing is asked of any market", w.asks.length === 0 && eq(linesOf(w, buy), ["placed", "handed"]));
    goes(w, MEME, 90);
    const first = await look(w);
    check("one sighting is not yet a price", first.sent === 0 && peek(w, buy).status === "open");
    const second = await look(w);
    const o = peek(w, buy);
    check("the second trades, at that same look", second.sent === 1 && second.triggered === 1 && second.filled === 1 && o.status === "filled" && landedFor(w, buy).length === 1, [second, o.status]);
    check("its story: reached, taken up, sent, filled", eq(linesOf(w, buy), ["placed", "handed", "triggered", "claimed", "reported", "filled"]), linesOf(w, buy));
    check("one bell: it filled", eq(bellsOf(w, buy), ["filled"]) && bellSays(o).includes("filled"));
    check("the dollars are gone and the tokens are there", Math.abs(w.purse("ann", "solana").usd - 99_900) < 1 && Math.abs(w.holds("ann", MEME) - 100 / 90) < 0.05);
    const exits = w.store.all().filter((x) => x.parentId === buy);
    check("its take profit and its stop have started, and fill by themselves on the same permission", exits.length === 2 && exits.every((x) => x.status === "open" && x.executor === "signer"));
    const stop = exits.find((x) => x.kind === "stop-loss") as OrderRecord;
    const tp = exits.find((x) => x.kind === "take-profit") as OrderRecord;
    // It was held before that its owner bought by hand: the stop leaves it.
    w.setTokens("ann", MEME, w.holds("ann", MEME) + 500);
    goes(w, MEME, stop.levelUsd * 0.99);
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("the stop has sold its own tokens, all of them and no others", peek(w, stop.id).status === "filled" && Math.abs(w.holds("ann", MEME) - 500) < 1e-3, [peek(w, stop.id).status, w.holds("ann", MEME)]);
    check("the take profit is over with it, quietly", peek(w, tp.id).status === "cancelled" && peek(w, tp.id).closeReason === "partner-filled" && bellsOf(w, tp.id).length === 0);
    check("and that is the second and last bell of all this", w.store.notifications.length === 2);
    holds(w, "a buy and its exits");
  });

  for (const [kind, level] of [["limit-buy", 90], ["limit-sell", 110], ["take-profit", 120], ["stop-loss", 80]] as const) {
    for (const asset of [MEME, HOOD]) {
      await scene(`a ${kind} on ${asset.chain}`, async () => {
        const w = world();
        const id = await atItsLevel(w, "ann", asset, kind, level);
        await look(w);
        check(`a ${kind} on ${asset.chain} fills by itself, with one bell`, peek(w, id).status === "filled" && eq(bellsOf(w, id), ["filled"]), [peek(w, id).status, linesOf(w, id)]);
        const ask = w.asks[w.asks.length - 1];
        check(`... asked for at its own price (${kind})`, eq(ask.worstUsd, worstUsd(peek(w, id))) && ask.withinBps === STOP_STEPS_BPS[0]);
        holds(w, `a ${kind} on ${asset.chain}`);
      });
    }
  }

  // A buy is in dollars, and what pays for it is so much of the chain's own coin, set
  // aside as it was placed.
  for (const asset of [MEME, HOOD]) {
    await scene(`the coin itself moves while a buy waits, on ${asset.chain}`, async () => {
      for (const [what, coinUsd, spends] of [["has risen", 260, 100], ["is where it was", 200, 100], ["has fallen by a tenth", 180, 90], ["has fallen by half", 100, 50]] as const) {
        const w = world();
        const id = await place(w, "ann", asset, "limit-buy", 90);
        const setAside = inWhole(peek(w, id).payMostRaw ?? 0n, coinDecimals(asset.chain));
        check(`$100 at $200 is half of one, on ${asset.chain}`, setAside === 0.5, setAside);
        w.market.coinUsd = coinUsd;
        goes(w, asset, 90);
        await looks(w, 2 * SWEEP_EVERY_MS);
        const [made] = landedFor(w, id);
        check(`the coin ${what}: the buy spends $${spends}, on ${asset.chain}`, peek(w, id).status === "filled" && Math.abs((made?.pays ?? 0) - spends) < 1e-6, [peek(w, id).status, made?.pays]);
        holds(w, `the coin ${what}, on ${asset.chain}`);
      }
    });
  }

  await scene("who made a sale is written with it", async () => {
    const w = world();
    const own = await atItsLevel(w, "ann", MEME, "take-profit", 120);
    await look(w);
    check("Sigma's own: what it brought in is Sigma's to bring back into dollars", peek(w, own).status === "filled" && peek(w, own).filledAway);
    goes(w, MEME, 100);
    const slid = await atItsLevel(w, "ann", MEME, "limit-sell", 120);
    await slidOn(w, slid, 0.5);
    check("its owner's: theirs", peek(w, slid).status === "filled" && !peek(w, slid).filledAway, linesOf(w, slid));
    goes(w, MEME, 100);
    w.chain.fate = () => ({ lands: null });
    const both = await atItsLevel(w, "ann", MEME, "limit-sell", 120);
    while (madeFor(w, both).length === 0) await look(w);
    await slidOn(w, both, 0.5);
    check("... and after a try of Sigma's that came to nothing as well", peek(w, both).status === "filled" && !peek(w, both).filledAway, linesOf(w, both));
    goes(w, MEME, 100);
    const still = await atItsLevel(w, "ann", MEME, "limit-sell", 120);
    while (madeFor(w, still).length === 0) await look(w);
    const { sent } = w.record.get(still) as Try;
    await slidOn(w, still, 0.5, () => w.record.set(still, { ...(w.record.get(still) as Try), sent }));
    check("... whatever name of one of Sigma's own is still on record: the trade has another", sent !== null && peek(w, still).status === "filled" && !peek(w, still).filledAway, linesOf(w, still));
    holds(w, "who made a sale");
  });

  await scene("a price that is there and cannot be had", async () => {
    for (const [kind, level] of [["limit-buy", 90], ["limit-sell", 110], ["take-profit", 120]] as const) {
      const w = world();
      // What the trade itself moves the price by is more than it may.
      w.market.impact = 0.05;
      const id = await atItsLevel(w, "ann", MEME, kind, level);
      await looks(w, 4 * MIN);
      const o = peek(w, id);
      check(`a ${kind} waits for its own price, and leaves no trace of having asked`, o.status === "triggered" && o.fillAttempts === 0 && eq(linesOf(w, id), ["placed", "handed", "triggered"]) && w.chain.made.length === 0 && w.asks.length > 4, linesOf(w, id));
      check(`... its owner is not told yet (${kind})`, bellsOf(w, id).length === 0 && (await viewOf(w, "ann", id)).fillsItself);
      await looks(w, 2 * MIN);
      check(`after some minutes they are, once, and the slide is theirs too (${kind})`, eq(bellsOf(w, id), ["handed-back"]) && peek(w, id).executor === "signer" && !(await viewOf(w, "ann", id)).fillsItself && bellSays(peek(w, id)).includes("Slide"), linesOf(w, id));
      await looks(w, 5 * MIN);
      check(`... and not a second time (${kind})`, bellsOf(w, id).length === 1 && linesOf(w, id).filter((l) => l === "handed-back").length === 1, linesOf(w, id));
      w.market.impact = 0;
      await look(w);
      check(`the moment that it can be had, it is (${kind})`, peek(w, id).status === "filled" && landedFor(w, id).length === 1);
      holds(w, `a ${kind} that could not be had at its price`);
    }
  });

  await scene("a price that goes while the order is taken up", async () => {
    for (const [kind, level] of [["limit-buy", 90], ["take-profit", 120]] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, kind, level);
      const asked: string[] = [];
      const s = w.server(async (name, when) => {
        if (when === "before" && name.startsWith("trader.")) asked.push(name);
        // (What was offered first can not be had any more.)
        if (when === "after" && name === "trader.offer") w.market.impact = 0.05;
      });
      w.clock.now += SWEEP_EVERY_MS;
      await w.sweep(s.svc);
      const offers = asked.filter((x) => x === "trader.offer").length;
      check(`it is priced once more, and no trade is even written (${kind})`, offers === 2 && !asked.includes("trader.make") && w.chain.made.length === 0, asked);
      check(`... and it is ready again, for the next look (${kind})`, peek(w, id).status === "triggered" && linesOf(w, id).includes("claimed") && linesOf(w, id).at(-1) === "released" && bellsOf(w, id).length === 0, linesOf(w, id));
      w.market.impact = 0;
      await looks(w, MIN);
      check(`... which makes it (${kind})`, peek(w, id).status === "filled" && landedFor(w, id).length === 1, linesOf(w, id));
      holds(w, `a ${kind} whose price went as it was taken up`);
    }
  });

  await scene("a stop gets out", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    // The price falls away under each of the first three tries.
    let falls = 3;
    w.chain.trouble = () => (falls-- > 0 ? { cannot: "price", why: "the market moved" } : null);
    await look(w);
    check("the second try is made at once", falls === 1 && peek(w, id).status === "triggered" && (w.record.get(id) as Try).tries === 2, [falls, w.record.get(id)]);
    await looks(w, MIN);
    check("each try takes less, and the last of them sells", peek(w, id).status === "filled" && landedFor(w, id).length === 1, linesOf(w, id));
    const steps = w.asks.map((a) => a.withinBps).filter((b, i, all) => i === 0 || b !== all[i - 1]);
    check("a few percent, then more, then more", eq(steps, STOP_STEPS_BPS.slice(0, 4)), steps);
    check("nobody was told that it tried", eq(bellsOf(w, id), ["filled"]));
    holds(w, "a stop that took four tries");
  });

  for (const [what, slow] of [
    ["what others say of a stock", "witness"],
    ["somebody's bell", "announce"],
  ] as const) {
    await scene(`a stop does not wait for ${what}`, async () => {
      const waiting: (() => void)[] = [];
      let answers = false;
      const later = <T>(is: T) => new Promise<T>((resolve) => (answers ? resolve(is) : void waiting.push(() => resolve(is))));
      const w = world(undefined, slow === "witness" ? { witness: { agrees: () => later(true) } } : { announce: () => later(undefined) });
      const asset = slow === "witness" ? STOCK : GRAD;
      goes(w, asset, 100);
      // (Bob's is his to slide.)
      const bobs = value(await w.svc.place("bob", { asset, kind: "limit-buy", levelUsd: 90, sizeUsd: 100, wallet: walletOf("bob", "solana"), idempotencyKey: `hand-check-${String((keys += 1)).padStart(6, "0")}` }), "Bob's order").order.id;
      const anns = await place(w, "ann", MEME, "stop-loss", 80);
      if (slow === "witness") goes(w, asset, 88);
      await looks(w, 45 * SEC);
      goes(w, asset, 88);
      goes(w, MEME, 79);
      await look(w);
      const going = look(w);
      for (let i = 0; i < 2_000 && peek(w, anns).status !== "filled"; i += 1) await new Promise((go) => setImmediate(go));
      check(`while ${what} takes its time, a stop beside it is sold`, waiting.length > 0 && peek(w, anns).status === "filled" && landedFor(w, anns).length === 1, [waiting.length, peek(w, anns).status, peek(w, bobs).status]);
      answers = true;
      for (const go of waiting) go();
      const did = await going;
      check("... and the look goes on until that is there too", peek(w, bobs).status === "triggered" && did.triggered === 2 && did.sent === 1 && did.errors === 0 && bellsOf(w, bobs).length === 1, did);
      holds(w, `(after ${what})`);
    });
  }

  await scene("a trade that fails on its chain", async () => {
    for (const [kind, level, worse] of [["limit-buy", 90, 1.2], ["stop-loss", 80, 0.8]] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, kind, level);
      // The price is another one by the time that the first of them gets there.
      let first = true;
      w.chain.fate = () => {
        if (first) goes(w, MEME, level * worse);
        return { lands: 500 };
      };
      const read = w.market.usd;
      const back = () => {
        if (!first || !w.chain.made.some((m) => m.end === "failed")) return;
        first = false;
        read.set(assetKey(MEME), level);
      };
      w.chain.trouble = () => (back(), null);
      await look(w);
      back();
      await looks(w, 4 * SWEEP_EVERY_MS);
      check(`a ${kind} is made again, and nobody hears that one failed`, peek(w, id).status === "filled" && madeFor(w, id).length === 2 && madeFor(w, id)[0].end === "failed" && eq(bellsOf(w, id), ["filled"]), [peek(w, id).status, linesOf(w, id)]);
      check(`... with nobody looking for a trade that is known to have failed (${kind})`, w.chain.searches === 0, w.chain.searches);
      holds(w, `a ${kind} that failed on its chain`);
    }
  });

  await scene("a trade that a look has left under way, and that fails after it", async () => {
    // The next look sees that, and makes the next one there and then.
    for (const [kind, level, worse] of [["limit-buy", 90, 1.2], ["stop-loss", 80, 0.8]] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, kind, level);
      w.chain.fate = () => ({ lands: HAND_WATCH_MS + 5 * SEC });
      await look(w);
      check(`(a ${kind} is under way)`, peek(w, id).status === "filling" && madeFor(w, id).length === 1, linesOf(w, id));
      // (The price is another one as it gets there, and back at the next look.)
      goes(w, MEME, level * worse);
      w.clock.now += HAND_WATCH_MS + 6 * SEC;
      w.settle();
      goes(w, MEME, level);
      w.chain.fate = () => ({ lands: 800 });
      await look(w, 0);
      check(`a ${kind} whose trade has failed since is made again in that very look`, madeFor(w, id).length === 2 && madeFor(w, id)[0].end === "failed" && peek(w, id).status === "filled" && eq(bellsOf(w, id), ["filled"]), [madeFor(w, id).map((m) => m.end), peek(w, id).status, linesOf(w, id)]);
      holds(w, `a ${kind} that failed after its look`);
    }
  });

  await scene("a limit order that the market keeps slipping away from", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "limit-buy", 90);
    w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
    await looks(w, 4 * MIN);
    check("it is taken up and let go as often as that, and none of it counts against it", peek(w, id).fillAttempts > TELL_AFTER_TRIES && (w.record.get(id) as Try).tries === 0 && bellsOf(w, id).length === 0, [peek(w, id).fillAttempts, w.record.get(id)]);
    await looks(w, 4 * MIN);
    check("after some minutes its owner hears that it is ready, once, and it goes on", eq(bellsOf(w, id), ["handed-back"]) && peek(w, id).executor === "signer");
    holds(w, "a market that slips away");
  });

  await scene("a stop that no market takes", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
    await looks(w, 90 * SEC);
    check("after a few its owner is told, and it goes on beside them", eq(bellsOf(w, id), ["handed-back"]) && peek(w, id).executor === "signer" && peek(w, id).status === "triggered");
    const before = w.asks.length;
    await looks(w, 5 * MIN);
    check("... it does go on", w.asks.length > before);
    await looks(w, 20 * MIN);
    check("after many it is theirs, and they are not told again", peek(w, id).executor === "handed" && bellsOf(w, id).length === 1 && (w.record.get(id) as Try).tries === HAND_BACK_AFTER_TRIES, [peek(w, id).executor, w.record.get(id)]);
    const asked = w.asks.length;
    await looks(w, 5 * MIN);
    check("nothing more is asked of any market", w.asks.length === asked);
    // The price goes away and comes back: it fills by itself again.
    w.chain.trouble = null;
    goes(w, MEME, 100);
    await looks(w, REARM_AFTER_MS + SWEEP_EVERY_MS);
    check("its price gone, it waits again, and by itself", peek(w, id).status === "open" && peek(w, id).executor === "signer");
    goes(w, MEME, 79);
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("back, and it sells", peek(w, id).status === "filled" && landedFor(w, id).length === 1);
    holds(w, "a stop that was handed back");
  });

  await scene("a permission that is not there, or that Privy will not honour", async () => {
    const w = world();
    const gone = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    w.rights.given.clear();
    await look(w);
    check("with none, its owner is told, and slides", eq(bellsOf(w, gone), ["handed-back"]) && peek(w, gone).executor === "notify" && w.chain.made.length === 0 && !(await viewOf(w, "ann", gone)).fillsItself);
    await looks(w, 3 * MIN);
    check("... once", bellsOf(w, gone).length === 1);

    const v = world();
    const over = await atItsLevel(v, "ann", MEME, "stop-loss", 80);
    v.rights.given.set(over, v.clock.now + 5 * SEC);
    await look(v);
    check("one whose permission has ended is its owner's", peek(v, over).executor === "notify" && bellsOf(v, over).length === 1 && v.chain.made.length === 0);

    const t = world();
    const other = await atItsLevel(t, "ann", MEME, "stop-loss", 80);
    t.chain.trouble = () => ({ cannot: "permit", why: "the coin is on another market" });
    await look(t);
    check("one that its permission does not reach is its owner's, and nobody asks Privy why", peek(t, other).executor === "notify" && bellsOf(t, other).length === 1 && t.rights.refused.length === 0);
    for (const x of [w, v, t]) holds(x, "an order with no permission");
  });

  await scene("one that Privy do not sign for", async () => {
    // Its key and its list are looked at, and what is found is the whole difference.
    for (const finds of ["stands", "gone", "later"] as const) {
      const w = world();
      const ids = [await place(w, "ann", MEME, "stop-loss", 80), await place(w, "ann", GRAD, "stop-loss", 80), await place(w, "ann", HOOD, "stop-loss", 80)];
      const [refused, beside, waits] = ids;
      w.rights.finds = () => finds;
      w.chain.trouble = (ask) => (ask.order.id === refused ? { cannot: "refused", why: "policy_violation" } : null);
      goes(w, MEME, 80);
      await looks(w, 2 * SWEEP_EVERY_MS);
      const [o, b] = [peek(w, refused), peek(w, beside)];
      check(`${finds}: it was taken up and let go, with nothing sent, and its permission was looked at`, madeFor(w, refused).length === 0 && eq(movesOf(w, refused).slice(0, 3), ["trigger", "claim", "release"]) && eq(w.rights.refused, finds === "later" ? w.rights.refused.map(() => refused) : [refused]), [linesOf(w, refused), w.rights.refused]);
      if (finds === "stands") {
        check("it is this one trade that they do not take: it is its owner's, who is told, and every other one goes on", o.executor === "notify" && bellsOf(w, refused).length === 1 && b.executor === "signer");
      } else if (finds === "gone") {
        check("the key is not there any more: then none of that wallet's fills by itself", o.executor === "notify" && bellsOf(w, refused).length === 1 && b.executor === "notify" && bellsOf(w, beside).length === 0);
      } else {
        check("nobody can say: it waits, and its owner hears of it only after some minutes", o.executor === "signer" && bellsOf(w, refused).length === 0 && b.executor === "signer");
        await looks(w, TELL_AFTER_MS);
        check("... once, and it goes on", bellsOf(w, refused).length === 1 && peek(w, refused).executor === "signer");
        w.chain.trouble = null;
        await looks(w, LATER_MOST_MS);
        check("... until they sign", peek(w, refused).status === "filled");
      }
      check(`${finds}: another wallet's are not touched by it`, peek(w, waits).executor === "signer");
      goes(w, GRAD, 80);
      goes(w, HOOD, 80);
      await looks(w, 3 * SWEEP_EVERY_MS);
      check(`${finds}: ... and sell when it is their turn`, peek(w, waits).status === "filled" && (finds === "gone" ? peek(w, beside).status === "triggered" && bellsOf(w, beside).length === 1 : peek(w, beside).status === "filled"), [peek(w, waits).status, peek(w, beside).status]);
      holds(w, `one that Privy do not sign for (${finds})`);
    }
  });

  await scene("a trade that nobody named, just as the hand is about to make one", async () => {
    // Its owner's own, of the slide before, or of the slide on the partner. The
    // node shows it only now; the one look before the next trade must find it.
    for (const whose of ["this order's own", "its partner's"] as const) {
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
      await look(w);
      const of = (kind: OrderKind) => (w.store.all().find((x) => x.parentId === buy && x.kind === kind) as OrderRecord).id;
      const [tp, stop] = [of("take-profit"), of("stop-loss")];
      const bought = w.holds("ann", MEME);
      w.setTokens("ann", MEME, bought + 1_000);
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      // One try of the hand's came to nothing, and that is known.
      const slidOn = whose === "this order's own" ? stop : tp;
      const price = slidOn === stop ? 70 : 140;
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      goes(w, MEME, 70);
      await looks(w, 2 * SWEEP_EVERY_MS);
      const tried = peek(w, stop).fillAttempts;
      check(`(the stop was tried: ${whose})`, tried > 0 && (w.record.get(stop) as Try).settled);
      // Then its owner slides, trades, and their browser goes away.
      if (slidOn === tp) {
        goes(w, MEME, price);
        await looks(w, 90 * SEC);
      }
      await looks(w, TELL_AFTER_MS);
      const slide = value(await w.svc.beginFill("ann", slidOn, { wallet: walletOf("ann", "solana") }), "the slide");
      w.chain.lag = 24 * 60 * MIN;
      const sold = "tokens" in slide.plan.sizing ? slide.plan.sizing.tokens : 0;
      w.byBrowser(peek(w, slidOn), 0, sold, SEC);
      // Let go in the end: nobody knows of any trade.
      while (peek(w, slidOn).status === "filling") await look(w);
      goes(w, MEME, 70);
      w.chain.trouble = null;
      const s = w.server(async (name, when) => {
        if (name === "evidence.discover" && when === "before") w.chain.lag = 0;
      });
      for (let i = 0; i < 12 && isLive(peek(w, stop).status); i += 1) {
        w.clock.now += SWEEP_EVERY_MS;
        await w.sweep(s.svc);
      }
      check(`${whose}: it is found, and the stop sells nothing on top of it`, peek(w, slidOn).status === "filled" && !isLive(peek(w, stop).status) && landedFor(w, stop).length + landedFor(w, tp).length === 1 && Math.abs(w.holds("ann", MEME) - 1_000) < 1e-3, [peek(w, stop).status, peek(w, tp).status, w.holds("ann", MEME)]);
      holds(w, `a trade that nobody named (${whose})`);
    }
  });

  await scene("a chain that says 'never', and shows the trade a moment later", async () => {
    // Which node answers is anybody's guess. One that was behind says of a trade
    // that it is not there and cannot come any more, and the next one has it.
    for (const when of ["before the last look", "after it"] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "limit-sell", 110);
      const held = w.holds("ann", MEME);
      w.chain.fate = () => ({ lands: null });
      await look(w);
      const [first] = madeFor(w, id);
      check(`(it is out: ${when})`, first !== undefined && first.firstSentAt !== null && peek(w, id).status === "filling");
      let never = false;
      const s = w.server(async (name, at) => {
        if (at !== "after") return;
        if (name === "trader.mayLand") never = w.clock.now > first.deadline;
        if (never && name === (when === "after it" ? "evidence.check" : "trader.mayLand")) first.landsAt ??= first.deadline;
      });
      for (let i = 0; i < 12 && peek(w, id).status !== "filled"; i += 1) {
        w.clock.now += SWEEP_EVERY_MS;
        await w.sweep(s.svc);
      }
      check(`${when}: that trade is what fills it, and there is no other`, never && peek(w, id).status === "filled" && peek(w, id).fillRef === first.ref && madeFor(w, id).length === 1 && Math.abs(w.holds("ann", MEME) - held / 2) < 1e-3, [peek(w, id).status, madeFor(w, id).map((m) => [m.ref, m.end])]);
      check(`${when}: it is let go only where the last look did not find it`, linesOf(w, id).includes("released") === (when === "after it"), linesOf(w, id));
      holds(w, `a chain that says 'never' (${when})`);
    }
  });

  await scene("two of a pair whose last slides have the same number", async () => {
    // What is known of the stop's own first slide says nothing of the take
    // profit's first one, which its owner made and nobody named.
    const w = world();
    const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    await look(w);
    const of = (kind: OrderKind) => (w.store.all().find((x) => x.parentId === buy && x.kind === kind) as OrderRecord).id;
    const [tp, stop] = [of("take-profit"), of("stop-loss")];
    const bought = w.holds("ann", MEME);
    w.setTokens("ann", MEME, bought + 1_000);
    w.clock.now += SOLD_BY_HAND_AFTER_MS;
    w.chain.trouble = () => ({ cannot: "later", why: "no answer" });
    goes(w, MEME, 70);
    await looks(w, 2 * SWEEP_EVERY_MS);
    // From here on nothing fills by itself for a while, and its owner sells.
    w.rights.on = false;
    goes(w, MEME, 140);
    await looks(w, 90 * SEC);
    const slide = value(await w.svc.beginFill("ann", tp, { wallet: walletOf("ann", "solana") }), "the slide");
    check("(one slide each)", peek(w, stop).fillAttempts === 1 && peek(w, tp).fillAttempts === 1 && (w.record.get(stop) as Try).settled);
    w.chain.lag = 24 * 60 * MIN;
    w.byBrowser(peek(w, tp), 0, "tokens" in slide.plan.sizing ? (slide.plan.sizing.tokens as number) : 0, SEC);
    while (peek(w, tp).status === "filling") await look(w);
    w.rights.on = true;
    w.chain.trouble = null;
    goes(w, MEME, 70);
    const s = w.server(async (name, when) => {
      if (name === "evidence.discover" && when === "before") w.chain.lag = 0;
    });
    for (let i = 0; i < 12 && isLive(peek(w, stop).status); i += 1) {
      w.clock.now += SWEEP_EVERY_MS;
      await w.sweep(s.svc);
    }
    check("the take profit's trade is found before the stop makes one", peek(w, tp).status === "filled" && !isLive(peek(w, stop).status) && madeFor(w, stop).length === 0 && Math.abs(w.holds("ann", MEME) - 1_000) < 1e-3, [peek(w, tp).status, peek(w, stop).status, madeFor(w, stop).length, w.holds("ann", MEME)]);
    holds(w, "two of a pair whose last slides have the same number");
  });

  await scene("a slide beside the hand's own trade says nothing of it", async () => {
    // Its owner slides on the coin's own sell while the hand's stop is out. What
    // became of the stop's trade is the hand's to say, with its bytes in hand.
    const w = world();
    const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { slPct: -20 });
    await look(w);
    const stop = (w.store.all().find((x) => x.parentId === buy) as OrderRecord).id;
    w.setTokens("ann", MEME, w.holds("ann", MEME) + 1_000);
    const mine = await place(w, "ann", MEME, "stop-loss", 75);
    await w.store.handTo("ann", [mine], "signer", "notify", w.clock.now);
    w.clock.now += SOLD_BY_HAND_AFTER_MS;
    w.chain.fate = () => ({ lands: null });
    goes(w, MEME, 70);
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("(both are at their level, and the hand's is out)", peek(w, stop).status === "filling" && peek(w, stop).fillReportedRef !== null && peek(w, mine).status === "triggered", [peek(w, stop).status, peek(w, mine).status]);
    w.chain.says.set(stop, { state: "rejected", why: "the trade failed" });
    await w.svc.beginFill("ann", mine, { wallet: walletOf("ann", "solana") });
    check("it stays the hand's", peek(w, stop).status === "filling" && !linesOf(w, stop).includes("released"), [peek(w, stop).status, linesOf(w, stop)]);
    const before = (w.record.get(stop) as Try).tries;
    await look(w);
    check("and the hand's next look counts it as one that did not go through", (w.record.get(stop) as Try).tries > before, w.record.get(stop));
  });

  await scene("a buy that was left to its owner, and what it carried", async () => {
    // There was not enough in the wallet, so the buy was theirs to slide. That
    // says nothing of its take profit and its stop.
    const w = world();
    const buy = await place(w, "ann", MEME, "limit-buy", 90, { slPct: -20 });
    w.purse("ann", "solana").usd = 10;
    goes(w, MEME, 90);
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("(it is theirs)", peek(w, buy).executor === "handed" && peek(w, buy).status === "triggered", [peek(w, buy).executor, peek(w, buy).status]);
    w.purse("ann", "solana").usd = 1_000;
    const slide = value(await w.svc.beginFill("ann", buy, { wallet: walletOf("ann", "solana") }), "the slide");
    w.byBrowser(peek(w, buy), 100, 0, SEC);
    w.clock.now += 2 * SEC;
    value(await w.svc.reportFill("ann", buy, { claimId: slide.claimId, outcome: "sent" }), "the report");
    const stop = w.store.all().find((x) => x.parentId === buy) as OrderRecord;
    check("it fills, and its stop fills by itself", peek(w, buy).status === "filled" && stop.executor === "signer", [peek(w, buy).status, stop?.executor]);
    w.clock.now += SOLD_BY_HAND_AFTER_MS;
    goes(w, MEME, 70);
    await looks(w, 3 * SWEEP_EVERY_MS);
    check("... and it does", peek(w, stop.id).status === "filled" && landedFor(w, stop.id).length === 1 && w.holds("ann", MEME) === 0, [peek(w, stop.id).status, w.holds("ann", MEME)]);
    holds(w, "a buy that was left to its owner, and what it carried");
  });

  await scene("a cancel while the hand is at it, and a sale of its owner's own beside it", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "limit-sell", 110);
    let down: Result<unknown> | null = null;
    const s = w.server(async (name, when) => {
      if (name !== "trader.make" || when !== "before" || down !== null) return;
      const held = w.holds("ann", MEME);
      w.setTokens("ann", MEME, held / 2);
      w.chain.byHand.push({ ref: "sig:by-hand", user: "ann", asset: MEME, side: "sell", at: w.clock.now, size: { usd: null, tokens: held / 2, shareSold: 0.5, shareLeft: 0.5 } });
      down = await w.svc.cancel("ann", id);
    });
    w.clock.now += SWEEP_EVERY_MS;
    await w.sweep(s.svc);
    await look(w);
    check("it is taken down, and that sale is not taken for its trade", (down as Result<unknown> | null)?.ok === true && peek(w, id).status === "cancelled" && peek(w, id).fillRef === null && landedFor(w, id).length === 0, [down, peek(w, id).status]);
    holds(w, "a cancel beside a sale by hand");
  });

  await scene("an owner is told of the readiness that it was tried for", async () => {
    const w = world();
    w.market.impact = 0.05;
    const id = await atItsLevel(w, "ann", MEME, "limit-buy", 90);
    await looks(w, TELL_AFTER_MS);
    let moved = false;
    const s = w.server(async (name, when) => {
      // It has gone back to waiting and is ready anew, just before they are told.
      if (name !== "store.move" || when !== "before" || moved) return;
      moved = true;
      await w.store.move(id, { type: "rearm" }, w.clock.now);
      await w.store.move(id, { type: "trigger", priceUsd: 90, notify: false }, w.clock.now);
    });
    w.clock.now += SWEEP_EVERY_MS;
    await w.sweep(s.svc);
    check("(it was ready anew)", moved && peek(w, id).triggerCount === 2);
    check("they are not told of the one that is over", bellsOf(w, id).length === 0, linesOf(w, id));
    // A little past its level it is ready still, and nothing is asked for it.
    goes(w, MEME, 90 * 1.004);
    const asked = w.asks.length;
    await looks(w, 4 * SWEEP_EVERY_MS);
    check("where the price is a hair past its level no trade is asked for", peek(w, id).status === "triggered" && w.asks.length === asked, [peek(w, id).status, w.asks.length - asked]);
    holds(w, "a readiness that was over");
  });

  await scene("a wallet that holds too little", async () => {
    const w = world();
    const id = await place(w, "ann", MEME, "limit-buy", 90);
    w.purse("ann", "solana").usd = 60;
    goes(w, MEME, 90);
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("a buy it cannot pay for is its owner's, and they are told", peek(w, id).executor === "handed" && eq(bellsOf(w, id), ["handed-back"]) && peek(w, id).fillAttempts === 0);
    w.purse("ann", "solana").usd = 1_000;
    goes(w, MEME, 95);
    await looks(w, REARM_AFTER_MS + SWEEP_EVERY_MS);
    goes(w, MEME, 89);
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("the next time its price comes, with the money there, it buys", peek(w, id).status === "filled");
    holds(w, "a wallet that held too little");
  });

  await scene("what its owner has sold by hand", async () => {
    const bought = async () => {
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
      await look(w);
      const stop = w.store.all().find((x) => x.parentId === buy && x.kind === "stop-loss") as OrderRecord;
      return { w, buy, stop, tokens: w.holds("ann", MEME) };
    };
    {
      const { w, stop, tokens } = await bought();
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      w.setTokens("ann", MEME, tokens * 0.4);
      // ... and has bought something else of it since, which is not the stop's.
      w.clock.now += MIN;
      w.setTokens("ann", MEME, tokens * 0.4 + 300);
      goes(w, MEME, 70);
      await looks(w, 2 * SWEEP_EVERY_MS);
      check("part of it: the stop sells what is left of its own", peek(w, stop.id).status === "filled" && Math.abs(w.holds("ann", MEME) - 300) < 1e-3, w.holds("ann", MEME));
      holds(w, "a buy that was sold in part");
    }
    {
      const { w, buy, stop, tokens } = await bought();
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      w.setTokens("ann", MEME, 0);
      w.clock.now += MIN;
      w.setTokens("ann", MEME, tokens * 3);
      goes(w, MEME, 70);
      await looks(w, 4 * SWEEP_EVERY_MS);
      check("all of it, and there is some again: only they know whether those are its own. The stop sells none of it, and says that it is ready", peek(w, stop.id).status === "triggered" && peek(w, stop.id).executor === "handed" && w.holds("ann", MEME) === whole(tokens * 3) && peek(w, buy).putAwayAt === null && eq(bellsOf(w, stop.id), ["handed-back"]) && madeFor(w, stop.id).length === 0, [peek(w, stop.id).status, peek(w, stop.id).executor, bellsOf(w, stop.id)]);
      holds(w, "a buy that was sold by hand, and bought again");
    }
    {
      const { w, buy, stop } = await bought();
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      w.setTokens("ann", MEME, 0);
      goes(w, MEME, 70);
      await looks(w, 2 * SWEEP_EVERY_MS);
      check("all of it, and there is none: the stop is over", !isLive(peek(w, stop.id).status) && peek(w, buy).putAwayAt !== null, [peek(w, stop.id).status, peek(w, stop.id).closeReason]);
      check("... with nobody told: they know what they sold", bellsOf(w, stop.id).length === 0);
      holds(w, "a buy that was sold by hand");
    }
    {
      const { w, buy, stop, tokens } = await bought();
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      // (A crumb that a sale of "all of it" has left behind.)
      w.setTokens("ann", MEME, tokens / 1_000);
      goes(w, MEME, 70);
      await looks(w, 2 * SWEEP_EVERY_MS);
      check("... and so it is where a crumb is left", !isLive(peek(w, stop.id).status) && peek(w, buy).putAwayAt !== null && bellsOf(w, stop.id).length === 0, [peek(w, stop.id).status, peek(w, stop.id).closeReason]);
    }
    {
      // To another wallet of theirs, and back.
      const { w, stop, tokens } = await bought();
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      w.setTokens("ann", MEME, 0);
      w.clock.now += MIN;
      w.setTokens("ann", MEME, tokens);
      goes(w, MEME, 70);
      await looks(w, 2 * SWEEP_EVERY_MS);
      check("moved away and back again: a stop never ends without a word while there is something for it to sell", peek(w, stop.id).status === "triggered" && eq(bellsOf(w, stop.id), ["handed-back"]));
      const slide = value(await w.svc.beginFill("ann", stop.id, { wallet: walletOf("ann", "solana") }), "the slide");
      check("... and its owner's slide sells its own number", "tokens" in slide.plan.sizing && Math.abs((slide.plan.sizing.tokens as number) - tokens) < 1e-6, slide.plan.sizing);
      holds(w, "tokens that were moved away and back");
    }
    {
      const { w, stop, tokens } = await bought();
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      w.setTokens("ann", MEME, tokens * 0.3);
      w.clock.now += MIN;
      w.setTokens("ann", MEME, tokens * 0.3 + 300);
      w.chain.fate = () => ({ lands: 40 * SEC });
      goes(w, MEME, 70);
      await looks(w, 2 * SWEEP_EVERY_MS);
      const o = peek(w, stop.id);
      check("while its trade is out, what it sells is on the order: that is what a later search goes by", o.status === "filling" && o.fillTokens !== null && Math.abs(o.fillTokens - tokens * 0.3) < 1e-6, [o.status, o.fillTokens, tokens]);
    }
    {
      const { w, stop } = await bought();
      w.setTokens("ann", MEME, 0);
      goes(w, MEME, 70);
      await looks(w, 2 * SWEEP_EVERY_MS);
      check("a wallet that shows none of it this soon after the buy is not yet believed", isLive(peek(w, stop.id).status) && bellsOf(w, stop.id).length === 0);
      await looks(w, SOLD_BY_HAND_AFTER_MS);
      check("... and is, a little later", !isLive(peek(w, stop.id).status) && bellsOf(w, stop.id).length === 0);
    }
    {
      const { w, stop, tokens } = await bought();
      w.chain.noHistory = true;
      w.setTokens("ann", MEME, tokens + 50);
      goes(w, MEME, 70);
      await looks(w, 2 * SWEEP_EVERY_MS);
      check("where nobody can read what it has held, the stop sells its own number", peek(w, stop.id).status === "filled" && Math.abs(w.holds("ann", MEME) - 50) < 1e-3);
      holds(w, "a wallet with no history");
    }
  });

  await scene("a trade whose answer was lost", async () => {
    for (const [what, fate, ends] of [
      ["it went out and landed late", { lands: 50 * SEC }, "filled"],
      ["it never reached the network, and is sent again", { lands: 500, lost: true }, "filled"],
    ] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
      let first = true;
      w.chain.fate = () => (first ? ((first = false), fate as Fate) : { lands: 500 });
      await looks(w, 2 * MIN);
      check(`${what}: one trade, and the order is ${ends}`, peek(w, id).status === ends && madeFor(w, id).length === 1 && landedFor(w, id).length === 1, [peek(w, id).status, madeFor(w, id).map((m) => [m.ref, m.end])]);
      check(`... and nobody was told anything but that (${what})`, eq(bellsOf(w, id), ["filled"]));
      holds(w, what);
    }
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    let drops = 2;
    w.chain.fate = () => (drops > 0 ? { lands: null } : { lands: 500 });
    const send = w.chain.made.length;
    await look(w);
    check("one that the network never takes in is out, and nothing is made beside it", peek(w, id).status === "filling" && w.chain.made.length === send + 1);
    await looks(w, 45 * SEC);
    check("... for as long as it could still land", peek(w, id).status === "filling" && w.chain.made.length === send + 1);
    drops = 0;
    // (The same bytes are sent again at every look, and one of those gets there.)
    await looks(w, 2 * MIN);
    check("then there is one trade, whichever way it went", peek(w, id).status === "filled" && landedFor(w, id).length === 1, madeFor(w, id));
    holds(w, "a trade that the network dropped");
  });

  await scene("a trade that never lands is over with its time, and another is made", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    const refs = new Set<string>();
    w.chain.fate = () => {
      for (const m of w.chain.made) refs.add(m.ref);
      return refs.size < 2 ? { lands: null } : { lands: 500 };
    };
    await looks(w, 3 * MIN);
    check("two trades were made, one after the other, and one landed", madeFor(w, id).length === 2 && landedFor(w, id).length === 1 && peek(w, id).status === "filled", madeFor(w, id));
    const [a, b] = madeFor(w, id);
    check("the second only once the first could not land any more", b.madeAt > a.deadline);
    check("... and its owner was told once: that it filled", eq(bellsOf(w, id), ["filled"]));
    holds(w, "a trade that never landed");
  });

  await scene("a chain that answers nobody", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    w.chain.fate = () => {
      w.chain.down = true;
      return { lands: 500 };
    };
    await look(w);
    check("the trade is out as the node goes down: the order is held", peek(w, id).status === "filling" && madeFor(w, id).length === 1);
    await looks(w, 60 * MIN);
    check("an hour later it still is, and nothing was made beside it", peek(w, id).status === "filling" && madeFor(w, id).length === 1 && bellsOf(w, id).length === 0);
    w.chain.down = false;
    await look(w);
    check("the node is back, and the order is filled by that trade", peek(w, id).status === "filled" && eq(bellsOf(w, id), ["filled"]));
    holds(w, "a node that was down for an hour");

    const v = world();
    const lost = await atItsLevel(v, "ann", MEME, "stop-loss", 80);
    v.chain.fate = () => {
      v.chain.down = true;
      return { lands: 500 };
    };
    await look(v);
    v.clock.now += FILL_LONGEST_MS;
    await looks(v, MIN);
    check("one that nobody could look for in six hours ends, and its owner is told", peek(v, lost).status === "failed" && eq(bellsOf(v, lost), ["failed"]) && madeFor(v, lost).length === 1, [peek(v, lost).status, bellsOf(v, lost)]);
    holds(v, "a node that never came back");
  });

  await scene("nobody watched for hours, and its trade never landed", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    w.chain.fate = () => ({ lands: null });
    await look(w);
    check("(it is out)", peek(w, id).status === "filling" && madeFor(w, id).length === 1);
    w.clock.now += 2 * FILL_LONGEST_MS;
    w.chain.fate = () => ({ lands: 500 });
    await looks(w, 3 * SWEEP_EVERY_MS);
    check("a stop is not over because that took long: its chain says that it never will, and it sells", peek(w, id).status === "filled" && madeFor(w, id).length === 2 && eq(bellsOf(w, id), ["filled"]), [peek(w, id).status, linesOf(w, id)]);
    holds(w, "a watcher that was away for hours");
  });

  await scene("one question that nobody answers, of three", async () => {
    // Whether it can still land.
    for (const [kind, level] of [["limit-buy", 90], ["stop-loss", 80]] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, kind, level);
      w.chain.fate = () => ({ lands: null });
      await look(w);
      w.chain.mute.lands = true;
      await looks(w, 30 * MIN);
      check(`a ${kind}: its time is over by the clock, it is not there, and its chain does not say that it never will be: nothing is made beside it`, peek(w, id).status === "filling" && madeFor(w, id).length === 1);
      w.clock.now += FILL_LONGEST_MS;
      w.chain.fate = () => ({ lands: 500 });
      await looks(w, 2 * SWEEP_EVERY_MS);
      check(`hours after its time it is still not there: then it is made again (${kind})`, peek(w, id).status === "filled" && madeFor(w, id).length === 2, [peek(w, id).status, madeFor(w, id).length]);
      holds(w, `a chain that does not say whether a trade can still land (${kind})`);
    }
    // Whether it is there. (The node that says "it never will" is behind the others,
    // and the trade had landed in its last moment.)
    for (const search of ["answers", "does not"] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "limit-sell", 110);
      const held = w.holds("ann", MEME);
      let never = false;
      w.chain.fate = () => ({ lands: null });
      await look(w);
      const [first] = madeFor(w, id);
      w.chain.mute.proof = true;
      w.chain.mute.search = search === "does not";
      const s = w.server(async (name, when) => {
        if (name === "trader.mayLand" && when === "after") never = w.clock.now > first.deadline;
        if (never) first.landsAt ??= first.deadline;
      });
      for (let i = 0; i < 8; i += 1) {
        w.clock.now += SWEEP_EVERY_MS;
        await w.sweep(s.svc);
      }
      check(`(its chain has said that it never will: the search ${search})`, never && first.end === "landed");
      if (search === "does not") {
        check("nobody could look for it: it says so, and nothing is made", peek(w, id).status === "triggered" && peek(w, id).attention === "unconfirmed-attempt" && madeFor(w, id).length === 1, [peek(w, id).status, peek(w, id).attention, madeFor(w, id).length]);
        w.chain.mute.search = false;
        await looks(w, 2 * MIN);
      }
      check(`that trade is what fills it, and there is no other (the search ${search})`, peek(w, id).status === "filled" && peek(w, id).fillRef === first.ref && madeFor(w, id).length === 1 && w.holds("ann", MEME) === held / 2, [peek(w, id).status, madeFor(w, id).map((m) => [m.ref, m.end]), w.holds("ann", MEME)]);
      w.chain.mute.proof = false;
      holds(w, `a proof that nobody can read (the search ${search})`);
    }
  });

  await scene("something of the hand's own cannot be read", async () => {
    for (const what of ["tries.of", "permits.of", "trader.offer", "trader.make"]) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
      let broken = true;
      const s = w.server(async (name, when) => {
        if (broken && name === what && when === "before") throw lost();
      });
      const upTo = async (ms: number) => {
        for (let left = ms; left > 0; left -= SWEEP_EVERY_MS) await look(w, SWEEP_EVERY_MS, s.svc);
      };
      await upTo(TELL_AFTER_MS - MIN);
      check(`${what}: nothing is said for some minutes`, bellsOf(w, id).length === 0 && isLive(peek(w, id).status));
      await upTo(2 * MIN);
      check(`${what}: then its owner hears that it is ready, once, and it goes on trying`, eq(bellsOf(w, id), ["handed-back"]) && peek(w, id).executor === "signer", [linesOf(w, id).slice(-4), peek(w, id).executor]);
      await upTo(5 * MIN);
      check(`${what}: ... once`, bellsOf(w, id).length === 1);
      broken = false;
      await upTo(MIN);
      check(`${what}: back again, it sells`, peek(w, id).status === "filled" && landedFor(w, id).length === 1, [peek(w, id).status, linesOf(w, id).slice(-5)]);
      holds(w, `${what} that could not be made`);
    }
  });

  await scene("more than a look has time for", async () => {
    const coin = (i: number): OrderAsset => ({ chain: "solana", address: `Coin${String(i).padStart(4, "0")}`.padEnd(43, "1") });
    // Every call takes its while, and they all run beside each other.
    const TAKES: Record<string, number> = { prices: 400, trader: 700, evidence: 500, store: 15, tries: 15, permits: 25 };
    const looksIn = async (w: World, forMs: number, r: () => number) => {
      const queue: { at: number; go: () => void }[] = [];
      const s = w.server(async (name, when) => {
        const takes = TAKES[name.split(".")[0]] ?? 0;
        if (when === "after" && takes > 0) await new Promise<void>((resolve) => queue.push({ at: w.clock.now + takes * (0.5 + r()), go: resolve }));
      });
      for (const ends = w.clock.now + forMs; w.clock.now < ends; ) {
        const began = w.clock.now;
        let done = false;
        const one = w.sweep(s.svc).finally(() => (done = true));
        while (!done) {
          await new Promise((resolve) => setImmediate(resolve));
          if (done || queue.length === 0) continue;
          queue.sort((a, b) => a.at - b.at);
          const next = queue.shift() as { at: number; go: () => void };
          w.clock.now = Math.max(w.clock.now, next.at);
          next.go();
        }
        await one;
        w.clock.now = Math.max(w.clock.now, began + SWEEP_EVERY_MS);
      }
    };
    {
      // One account with forty stops that no market takes, and everybody else's.
      const r = rng(7);
      const w = world(r);
      const dust: string[] = [];
      for (let i = 0; i < 40; i += 1) dust.push(await place(w, "ann", coin(i), "stop-loss", 80));
      const theirs: string[] = [];
      for (let i = 0; i < 40; i += 1) theirs.push(await place(w, `user${i}`, coin(100 + i), "stop-loss", 80));
      w.chain.trouble = (ask) => (ask.order.userId === "ann" ? { cannot: "price", why: "it brings nothing" } : null);
      for (let i = 0; i < 40; i += 1) {
        goes(w, coin(i), 80);
        goes(w, coin(100 + i), 80);
      }
      const from = w.clock.now;
      await looksIn(w, 75 * SEC, r);
      const slow = theirs.filter((id) => peek(w, id).status !== "filled");
      check("one account with many that nobody takes holds up nobody else's", slow.length === 0, [slow.length, (w.clock.now - from) / 1000]);
      holds(w, "one account with many that nobody takes");
    }
    {
      // A crowd whose trades nobody can make.
      const r = rng(11);
      const w = world(r);
      const ids: string[] = [];
      const which = (i: number) => (i + Math.floor(i / 130)) % 26;
      for (let i = 0; i < 260; i += 1) ids.push(await place(w, `user${i % 130}`, coin(which(i)), which(i) % 2 ? "stop-loss" : "take-profit", which(i) % 2 ? 80 : 120));
      w.chain.trouble = () => ({ cannot: "later", why: "429" });
      for (let i = 0; i < 26; i += 1) goes(w, coin(i), i % 2 ? 79 : 121);
      await looksIn(w, TELL_AFTER_MS + 90 * SEC, r);
      const untold = ids.filter((id) => peek(w, id).status === "triggered" && !wasTold(peek(w, id)));
      check("whatever holds them up, each owner has heard of theirs after some minutes", ids.every((id) => peek(w, id).status === "triggered" || peek(w, id).status === "filling") && untold.length === 0, [untold.length, ids.length]);
      w.chain.trouble = null;
      await looksIn(w, 10 * MIN, r);
      const left = ids.filter((id) => peek(w, id).status !== "filled");
      check("... and each of them is made once it can be", left.length === 0, left.map((id) => [id, peek(w, id).status, peek(w, id).executor]).slice(0, 5));
      holds(w, "a crowd whose trades nobody could make");
    }
  });

  await scene("something did not answer while the trade was being made", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    let down = true;
    w.chain.trouble = () => (down ? { cannot: "later", why: "429" } : null);
    await look(w);
    check("it is let go, and nothing counts against it", peek(w, id).status === "triggered" && (w.record.get(id) as Try).tries === 0);
    const asked = w.asks.length;
    await look(w, SEC);
    check("the next one waits a little", w.asks.length === asked && LATER_MS > SEC);
    await looks(w, 6 * MIN);
    check("after some minutes its owner is told, once", eq(bellsOf(w, id), ["handed-back"]) && peek(w, id).executor === "signer");
    down = false;
    await looks(w, MIN);
    check("back again, it sells", peek(w, id).status === "filled");
    holds(w, "a service that did not answer");
  });

  await scene("switched off", async () => {
    const w = world();
    const waits = await place(w, "ann", MEME, "stop-loss", 80);
    const flies = await place(w, "bob", GRAD, "stop-loss", 80);
    const isReady = await place(w, "cat", HOOD, "limit-buy", 90);
    w.market.impact = 0.05;
    goes(w, HOOD, 90);
    goes(w, GRAD, 80);
    // (It never reached the network the first time.)
    w.chain.fate = () => (w.rights.on ? { lands: 500, lost: true } : { lands: 20 * SEC });
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("(one is out, one is ready and cannot be had, one waits)", peek(w, flies).status === "filling" && peek(w, isReady).status === "triggered" && peek(w, waits).status === "open", [peek(w, flies).status, peek(w, isReady).status, peek(w, waits).status]);
    w.rights.on = false;
    check("off, no screen says that anything fills by itself", !(await viewOf(w, "ann", waits)).fillsItself && !w.svc.system().fillsWhileAway && w.svc.system().executor === "notify");
    goes(w, MEME, 79);
    const made = w.chain.made.length;
    await looks(w, 3 * SWEEP_EVERY_MS);
    check("the one that was out is seen to its end", peek(w, flies).status === "filled" && landedFor(w, flies).length === 1);
    check("the one that was ready is its owner's to slide, and they are told", eq(bellsOf(w, isReady), ["handed-back"]));
    check("one that becomes ready now rings as any order does", eq(bellsOf(w, waits), ["triggered"]) && peek(w, waits).status === "triggered");
    check("and no trade is made", w.chain.made.length === made);
    w.rights.on = true;
    w.chain.fate = () => ({ lands: 500 });
    await looks(w, 3 * SWEEP_EVERY_MS);
    check("on again, they fill by themselves", peek(w, waits).status === "filled");
    holds(w, "the switch");
  });

  await scene("turned off by its owner while a look writes down who fills it", async () => {
    /** One look, in the middle of which its owner turns it off. */
    const offAt = async (w: World, id: string, from: OrderRecord["executor"], moment: string, when: "before" | "after") => {
      let done = false;
      const s = w.server(async (name, is) => {
        if (done || name !== moment || is !== when) return;
        done = true;
        w.rights.given.clear();
        await w.store.handTo("ann", [id], from, "notify", w.clock.now);
      });
      w.clock.now += SWEEP_EVERY_MS;
      await w.sweep(s.svc);
      return done;
    };
    {
      // It was its owner's this once, and the price has left: it waits again.
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
      w.chain.trouble = () => ({ cannot: "owner", why: "selling this much of it now is taxed" });
      await look(w);
      check("(this once it is its owner's)", peek(w, id).executor === "handed", peek(w, id).executor);
      goes(w, MEME, 100);
      await looks(w, 45 * SEC);
      let done = false;
      for (let i = 0; i < 10 && !done; i += 1) done = await offAt(w, id, "handed", "store.move", "before");
      await looks(w, MIN);
      check("as it is put back to waiting: it stays off", done && peek(w, id).status === "open" && peek(w, id).executor === "notify", [done, peek(w, id).status, peek(w, id).executor]);
    }
    for (const [what, moment] of [["its price has been asked", "trader.offer"], ["it has been taken up", "store.move"]] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "limit-buy", 90);
      if (moment === "trader.offer") w.purse("ann", "solana").usd = 10;
      else w.chain.trouble = () => ({ cannot: "owner", why: "the chain turns it down" });
      const done = await offAt(w, id, "signer", moment, "after");
      check(`as soon as ${what}: it is not handed over as one that may come back`, done && peek(w, id).status === "triggered" && peek(w, id).executor === "notify", [done, peek(w, id).status, peek(w, id).executor]);
      await looks(w, MIN);
      check(`... and its owner is told once that it is ready (${what})`, peek(w, id).executor === "notify" && bellsOf(w, id).length === 1 && w.chain.made.length === 0, [peek(w, id).executor, bellsOf(w, id).length]);
    }
    {
      // The fifth that does not go through is the one its owner hears of.
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      while ((w.record.get(id)?.tries ?? 0) < TELL_AFTER_TRIES - 1) await look(w);
      let done = false;
      for (let i = 0; i < 10 && !done; i += 1) done = await offAt(w, id, "signer", "trader.make", "after");
      check("... nor does the word that it was tried so often turn it on again", done && (w.record.get(id)?.tries ?? 0) === TELL_AFTER_TRIES && peek(w, id).executor === "notify" && bellsOf(w, id).length === 1, [done, w.record.get(id)?.tries, peek(w, id).executor, bellsOf(w, id).length]);
      holds(w, "turned off in the middle of a look");
    }
  });

  await scene("turned off by its owner", async () => {
    const w = world();
    const flies = await place(w, "ann", GRAD, "stop-loss", 80);
    const isReady = await place(w, "ann", HOOD, "limit-buy", 90);
    const waits = await place(w, "ann", MEME, "stop-loss", 80);
    w.market.impact = 0.05;
    goes(w, HOOD, 90);
    goes(w, GRAD, 80);
    w.chain.fate = () => ({ lands: 20 * SEC });
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("(one is out, one is ready and cannot be had, one waits)", peek(w, flies).status === "filling" && peek(w, isReady).status === "triggered" && bellsOf(w, isReady).length === 0 && peek(w, waits).status === "open");
    await turnsOff(w, "ann");
    const made = w.chain.made.length;
    goes(w, MEME, 79);
    await looks(w, 4 * SWEEP_EVERY_MS);
    check("the one that was out is seen to its end", peek(w, flies).status === "filled" && landedFor(w, flies).length === 1);
    check("they are told of the one that was ready, once, and it is theirs to slide", eq(bellsOf(w, isReady), ["handed-back"]) && peek(w, isReady).executor === "notify" && !(await viewOf(w, "ann", isReady)).fillsItself);
    check("one that becomes ready now rings as any order does", eq(bellsOf(w, waits), ["triggered"]));
    check("and no trade is made", w.chain.made.length === made);
    holds(w, "an owner who turned it off");
  });

  await scene("the owner is there after all", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "limit-sell", 110);
    w.market.impact = 0.05;
    await looks(w, 6 * MIN);
    const slide = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the slide");
    w.market.impact = 0;
    await looks(w, 3 * SWEEP_EVERY_MS);
    check("they slide, and nothing is made beside that", w.chain.made.length === 0 && peek(w, id).status === "filling" && peek(w, id).fillClaimId === slide.claimId);
    value(await w.svc.reportFill("ann", id, { claimId: slide.claimId, outcome: "nothing-sent" }), "the report");
    await look(w);
    check("they let it go: it fills by itself", peek(w, id).status === "filled" && madeFor(w, id).length === 1, linesOf(w, id));
    holds(w, "an owner who was there");
  });

  await scene("one after the other from one wallet", async () => {
    const w = world();
    w.setTokens("ann", GRAD, 0.1);
    // Two buys, a stop, and by then not enough in the wallet for both.
    const first = await place(w, "ann", MEME, "limit-buy", 90);
    const other: OrderAsset = { chain: "solana", address: "AnotherMint111111111111111111111111111111111" };
    w.market.usd.set(assetKey(other), 100);
    const second = await place(w, "ann", other, "limit-buy", 90);
    const stop = await place(w, "ann", GRAD, "stop-loss", 80);
    // (Somebody else's orders are waiting too, so that nobody is watched for.)
    const others = await Promise.all(Array.from({ length: HANDS_AT_ONCE + 3 }, (_, i) => place(w, `user${i}`, HOOD, "stop-loss", 80)));
    w.purse("ann", "solana").usd = 150;
    for (const a of [MEME, other]) goes(w, a, 90);
    for (const a of [GRAD, HOOD]) goes(w, a, 80);
    w.chain.fate = () => ({ lands: 5 * SEC });
    await look(w);
    const did = await look(w);
    const [m1, m2, m3] = [first, second, stop].map((id) => madeFor(w, id)[0]);
    check("the stop is made first", m3 !== undefined && w.chain.made.filter((m) => m.user === "ann")[0] === m3);
    check("a buy waits for the trade before it", m1 === undefined && m2 === undefined && did.deferred >= 2, did);
    await looks(w, 4 * SWEEP_EVERY_MS);
    check("then the first buys, and the second finds too little and is its owner's", peek(w, first).status === "filled" && peek(w, second).status === "triggered" && peek(w, second).executor === "handed" && madeFor(w, second).length === 0, [peek(w, first).status, peek(w, second).status]);
    check("everybody else's stop has sold too", others.every((id) => peek(w, id).status === "filled"));
    holds(w, "several at once");
  });

  await scene("one order's trouble is its own", async () => {
    const w = world();
    const ids = await Promise.all(["ann", "bob", "cat"].map((u) => place(w, u, MEME, "stop-loss", 80)));
    const more = await place(w, "ann", GRAD, "stop-loss", 80);
    goes(w, MEME, 80);
    goes(w, GRAD, 80);
    w.rights.unread.add(ids[0]);
    await look(w);
    w.clock.now += SWEEP_EVERY_MS;
    const did = await w.svc.sweep({ withinMs: 50_000 });
    check("a permission that cannot be read is said to be, and nothing is concluded from it", did.errors === 1 && did.trouble === "the permission cannot be read" && peek(w, ids[0]).status === "triggered" && peek(w, ids[0]).executor === "signer" && bellsOf(w, ids[0]).length === 0, did);
    check("... and every other order has its trade", [...ids.slice(1), more].every((id) => peek(w, id).status === "filled"));
    w.rights.unread.clear();
    await look(w);
    check("... as it has when it can be read", peek(w, ids[0]).status === "filled");
    holds(w, "one order's trouble");
  });

  await scene("a trade that went through, and is not this order's to be filled by", async () => {
    for (const how of ["it fills another order", "another wallet's"] as const) {
      const w = world();
      const other = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
      await look(w);
      const id = await atItsLevel(w, "ann", GRAD, "stop-loss", 80);
      const filled = w.chain.made[0];
      w.chain.says.set(
        id,
        how === "it fills another order"
          ? { state: "confirmed", ref: filled.ref, at: filled.endAt as number, tokensRaw: 1n, quoteRaw: 1n, size: filled.size, wallet: walletOf("ann", "solana") }
          : { state: "rejected", why: "the trade was made by another wallet", traded: true }
      );
      await look(w);
      const o = peek(w, id);
      check(`${how}: it is its owner's now, who is told, and the warning stands`, o.status === "triggered" && o.executor === "handed" && o.attention === "unconfirmed-attempt" && eq(bellsOf(w, id), ["handed-back"]), [o.status, o.executor, o.attention, linesOf(w, id)]);
      check(`... with nothing made on top of it (${how})`, madeFor(w, id).length === 1);
      await looks(w, 5 * MIN);
      check(`... nor later (${how})`, madeFor(w, id).length === 1 && peek(w, other).status === "filled");
      check(`... and it is on the record as not settled (${how})`, w.record.get(id)?.settled === false);
    }
  });

  await scene("what is under way comes first, and holds up a buy only while it is young", async () => {
    const w = world();
    const first = await atItsLevel(w, "ann", MEME, "limit-buy", 90);
    w.chain.fate = () => ({ lands: 50 * SEC });
    await look(w);
    const second = await place(w, "ann", GRAD, "limit-buy", 90);
    const other = await place(w, "ann", HOOD, "limit-buy", 90);
    goes(w, GRAD, 90);
    goes(w, HOOD, 90);
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("a buy waits while the trade before it from that wallet is under way", madeFor(w, first).length === 1 && peek(w, first).status === "filling" && madeFor(w, second).length === 0);
    check("... and not for one from another wallet", madeFor(w, other).length === 1);
    w.chain.fate = () => ({ lands: 500 });
    await looks(w, 2 * SWEEP_EVERY_MS);
    check("once that is over it buys", peek(w, first).status === "filled" && peek(w, second).status === "filled", [peek(w, first).status, peek(w, second).status]);

    // One that nobody can read is not waited for as long as that takes.
    const v = world();
    const stuck = await atItsLevel(v, "ann", MEME, "limit-buy", 90);
    v.chain.says.set(stuck, { state: "unavailable", why: "the node does not answer", unread: true });
    await look(v);
    const next = await place(v, "ann", GRAD, "limit-buy", 90);
    goes(v, GRAD, 90);
    await looks(v, 2 * SWEEP_EVERY_MS);
    check("one that cannot be read holds up a buy at first", peek(v, stuck).status === "filling" && madeFor(v, next).length === 0);
    await looks(v, FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS);
    check("... and not for ever", peek(v, stuck).status === "filling" && peek(v, next).status === "filled", [peek(v, stuck).status, peek(v, next).status]);
    v.chain.says.clear();
    await look(v);
    check("... and is filled when it can be read", peek(v, stuck).status === "filled" && madeFor(v, stuck).length === 1);
    holds(w, "two buys, one after the other");
    holds(v, "a buy that could not be read");
  });

  await scene("a stop does not wait for a buy", async () => {
    const w = world();
    const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90);
    w.chain.fate = () => ({ lands: 50 * SEC });
    const stop = await place(w, "ann", GRAD, "stop-loss", 80);
    goes(w, GRAD, 80);
    await look(w);
    check("(the buy is under way)", peek(w, buy).status === "filling" && peek(w, stop).status === "open");
    w.chain.fate = () => ({ lands: 500 });
    await look(w);
    check("the stop sells beside it", peek(w, buy).status === "filling" && peek(w, stop).status === "filled");
    holds(w, "a stop beside a buy");
  });

  await scene("no trade is begun that could not be over in time", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80);
    w.clock.now += SWEEP_EVERY_MS;
    const did = await w.svc.sweep({ withinMs: HAND_ONE_NEEDS_MS + 9_000 });
    check("it is left for the next look, which begins with it", did.sent === 0 && did.deferred === 1 && peek(w, id).status === "triggered" && w.asks.length === 0, did);
    w.chain.fate = () => ({ lands: 50 * SEC });
    await look(w);
    check("... where it is made", peek(w, id).status === "filling");
    // A look whose time is up asks nobody anything, not even of one under way.
    let asked = 0;
    const late = w.server(async (name, when) => {
      if (name === "prices.read" && when === "after") w.clock.now += 55 * SEC;
      if (name === "evidence.check" && when === "before") asked += 1;
    });
    const none = await late.svc.sweep({ withinMs: 50_000 });
    check("a look whose time is up leaves it for the next", asked === 0 && none.deferred === 1 && peek(w, id).status === "filling", [asked, none]);
    await look(w);
    check("... which finds it filled", peek(w, id).status === "filled");
    // (And its owner hears of one that no look has had the time for, for minutes.)
    const v = world();
    const waits = await atItsLevel(v, "ann", MEME, "stop-loss", 80);
    for (const end = v.clock.now + TELL_AFTER_MS + MIN; v.clock.now < end; v.clock.now += SWEEP_EVERY_MS) await v.svc.sweep({ withinMs: HAND_ONE_NEEDS_MS + 9_000 });
    check("... and for minutes on end not without a word", v.asks.length === 0 && peek(v, waits).status === "triggered" && peek(v, waits).executor === "signer" && bellsOf(v, waits).length === 1, [v.asks.length, linesOf(v, waits)]);
  });

  await scene("the hand's own record is gone", async () => {
    // (A table that somebody emptied. The order still says which trade it was.)
    const flying = async (fate: Fate, size: Record<string, unknown> = {}) => {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "stop-loss", 80, size);
      w.chain.fate = () => fate;
      await look(w);
      w.record.clear();
      return { w, id };
    };
    {
      const { w, id } = await flying({ lands: 40 * SEC });
      await looks(w, MIN);
      check("its trade fills it all the same", peek(w, id).status === "filled" && madeFor(w, id).length === 1);
      holds(w, "a record that was lost, and a trade that landed");
    }
    {
      const { w, id } = await flying({ lands: null });
      await looks(w, FILL_LANDING_MS.launch);
      check("one that is nowhere is waited for, by the clock", peek(w, id).status === "filling" && madeFor(w, id).length === 1);
      w.chain.fate = () => ({ lands: 500 });
      await looks(w, FILL_SHOWN_WITHIN_MS + 2 * SWEEP_EVERY_MS);
      check("... and then another is made", peek(w, id).status === "filled" && madeFor(w, id).length === 2 && landedFor(w, id).length === 1);
      holds(w, "a record that was lost, and a trade that did not land");
    }
    {
      // By the clock alone it is over; nobody says that it cannot land any more.
      const { w, id } = await flying({ lands: null }, { sizePct: 50 });
      w.chain.mute.search = true;
      await looks(w, FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS + 5 * MIN);
      check("nobody can look for it: it is let go, that is noted on it, and nothing is made", peek(w, id).status === "triggered" && peek(w, id).attention === "unconfirmed-attempt" && madeFor(w, id).length === 1, [peek(w, id).status, peek(w, id).attention, madeFor(w, id).length]);
      w.chain.mute.search = false;
      w.chain.fate = () => ({ lands: 500 });
      await looks(w, LATER_MOST_MS);
      check("... until somebody has", peek(w, id).status === "filled" && madeFor(w, id).length === 2, [peek(w, id).status, madeFor(w, id).length]);
      holds(w, "a record that was lost, and a trade that nobody could look for");
    }
    {
      // (Of one that sells all there is, a second one can sell only what the first left.)
      const { w, id } = await flying({ lands: null });
      w.chain.mute.search = true;
      await looks(w, FILL_LANDING_MS.launch);
      w.chain.fate = () => ({ lands: 500 });
      await looks(w, FILL_SHOWN_WITHIN_MS + MIN);
      check("... and a stop of everything does not wait for that", peek(w, id).status === "filled" && landedFor(w, id).length === 1 && w.holds("ann", MEME) === 0, [peek(w, id).status, linesOf(w, id)]);
      holds(w, "a stop of everything whose first trade nobody could look for");
    }
    for (const late of ["between the two last looks", "as the next one is about to be made"] as const) {
      const { w, id } = await flying({ lands: SEC });
      w.chain.lag = 10 * 60 * MIN;
      w.clock.now += FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS + MIN;
      const s = w.server(async (name, when) => {
        if (late === "between the two last looks" ? name === "evidence.check" && when === "after" : name === "evidence.discover" && when === "before") w.chain.lag = 0;
      });
      await w.sweep(s.svc);
      await look(w);
      check(`one that first shows ${late} fills it`, peek(w, id).status === "filled" && madeFor(w, id).length === 1, [peek(w, id).status, madeFor(w, id).length]);
      holds(w, `a trade that first showed ${late}`);
    }
  });

  await scene("its owner slid, traded, and their browser said nothing", async () => {
    for (const kind of ["limit-buy", "stop-loss"] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, kind, kind === "limit-buy" ? 90 : 80);
      w.market.impact = kind === "limit-buy" ? 0.05 : 0;
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      await looks(w, 6 * MIN);
      const slide = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the slide");
      w.market.impact = 0;
      w.chain.trouble = null;
      const sizing = slide.plan.sizing;
      w.byBrowser(peek(w, id), "usd" in sizing ? sizing.usd : 0, w.holds("ann", MEME), 2 * SEC);
      await looks(w, 8 * MIN);
      check(`a ${kind}: their trade is found, and no other is made`, peek(w, id).status === "filled" && landedFor(w, id).length === 1 && landedFor(w, id)[0].by === "owner" && madeFor(w, id).length === 1, [peek(w, id).status, madeFor(w, id).map((m) => [m.by, m.end])]);
      holds(w, `an owner whose browser went away (${kind})`);
    }
  });

  await scene("its owner slid, and nobody can say whether what was traded since was for this", async () => {
    // A page that remembered an old balance or went back to an old form, and was then
    // closed: a trade of another size than the order's, and no word of it. Whether to
    // trade again is not Sigma's to say, but where there is only so much to sell.
    const PARTS: [string, OrderKind, Record<string, unknown>][] = [
      ["a limit buy", "limit-buy", {}],
      ["half of a holding, at a limit", "limit-sell", {}],
      ["so many dollars' worth", "limit-sell", { sizePct: undefined, sizeUsd: 5_000 }],
      ["a stop on half", "stop-loss", { sizePct: 50 }],
      ["a take profit on half", "take-profit", { sizePct: 50 }],
    ];
    const levels: Record<OrderKind, number> = { "limit-buy": 90, "limit-sell": 110, "take-profit": 120, "stop-loss": 80 };
    for (const [what, kind, over] of PARTS) {
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, kind, levels[kind], over);
      await slidOn(w, id, kind === "limit-buy" ? 0.2 : 0.01);
      const holds0 = w.holds("ann", MEME);
      await looks(w, 5 * MIN);
      const o = peek(w, id);
      check(`${what}: nothing is made on top of it, and it is its owner's`, o.status === "triggered" && o.executor === "handed" && o.attention === "unconfirmed-attempt" && madeFor(w, id).every((m) => m.by === "owner") && w.holds("ann", MEME) === holds0, [o.status, o.executor, o.attention, linesOf(w, id)]);
      // The price leaves, comes back, and that is hours ago.
      goes(w, MEME, 100);
      await looks(w, 7 * 60 * MIN);
      check(`${what}: (it waits again)`, peek(w, id).status === "open" && peek(w, id).executor === "signer", peek(w, id).status);
      check(`${what}: ... and nobody is told that it will fill by itself`, !(await viewOf(w, "ann", id)).fillsItself);
      const rang = bellsOf(w, id).length;
      goes(w, MEME, levels[kind]);
      await looks(w, MIN);
      check(`${what}: at its level again its owner is told, and nothing is made for them`, peek(w, id).status === "triggered" && peek(w, id).executor === "handed" && bellsOf(w, id).length === rang + 1 && madeFor(w, id).every((m) => m.by === "owner"), [peek(w, id).status, peek(w, id).executor, linesOf(w, id)]);
      // They slide on it again: that is their word.
      const again = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the second slide");
      const { sizing } = again.plan;
      const held = w.holds("ann", MEME);
      w.byBrowser(peek(w, id), "usd" in sizing ? sizing.usd : 0, "tokens" in sizing ? sizing.tokens : "pct" in sizing ? (held * sizing.pct) / 100 : sizing.usd / levels[kind], 2 * SEC);
      await looks(w, 8 * MIN);
      check(`${what}: a second slide of theirs fills it`, peek(w, id).status === "filled", [peek(w, id).status, linesOf(w, id)]);
    }
    // All that there is: a second trade sells what is left of it, and no more. A stop
    // goes on with that.
    const all = world();
    const whole = await atItsLevel(all, "ann", MEME, "stop-loss", 80);
    await slidOn(all, whole, 0.05);
    await looks(all, 2 * MIN);
    check("a stop on everything sells what is left", peek(all, whole).status === "filled" && all.holds("ann", MEME) === 0, [peek(all, whole).status, all.holds("ann", MEME)]);

    // A buy's own stop sells what that brought in. Where that wallet never held others,
    // whatever is there is what is left of that. Where it did, that may be the others.
    for (const others of [0, 1_000]) {
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
      await look(w);
      const exit = (w.store.all().find((x) => x.parentId === buy && x.kind === "stop-loss") as OrderRecord).id;
      const bought = w.holds("ann", MEME);
      w.setTokens("ann", MEME, bought + others);
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      goes(w, MEME, 70);
      await look(w);
      await slidOn(w, exit, (bought * 0.3) / (bought + others));
      w.chain.down = true;
      await looks(w, MIN);
      check(`(nothing can be read, and nothing is made: ${others})`, isLive(peek(w, exit).status) && madeFor(w, exit).length === 1, linesOf(w, exit));
      w.chain.down = false;
      w.chain.mute.purse = true;
      await looks(w, MIN);
      if (others === 0) {
        check("a buy's own stop in a wallet that never held others gets out with what is left, though nobody counts that", peek(w, exit).status === "filled" && w.holds("ann", MEME) === 0 && landedFor(w, exit).length === 2, [linesOf(w, exit), w.holds("ann", MEME)]);
        continue;
      }
      check("(nor while nobody can count what is there)", peek(w, exit).status === "triggered" && peek(w, exit).executor === "signer" && madeFor(w, exit).length === 1, linesOf(w, exit));
      w.chain.mute.purse = false;
      await looks(w, 2 * MIN);
      const o = peek(w, exit);
      check("a buy's own stop, some of what was there sold, and others beside it: it is its owner's", o.status === "triggered" && o.executor === "handed" && bellsOf(w, exit).length > 0 && madeFor(w, exit).length === 1 && w.holds("ann", MEME) >= bought * 0.7 + others - 1e-6, [o.status, o.executor, w.holds("ann", MEME)]);
    }

    // They slid on its take profit, and that sold all that the buy brought in. Nobody
    // can look for that trade, and the price falls to the stop. What is in the wallet is
    // not the buy's: there were others, or as many as those of another purchase.
    for (const [others, history] of [[400, true], [400, false], [5_000, false], [0, false]] as const) {
      const w = world();
      // (Everything trades at 0.1 here, so that $100 is a thousand of them.)
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { tpPct: 50, slPct: -20 });
      await look(w);
      const [tp, stop] = (["take-profit", "stop-loss"] as const).map((kind) => (w.store.all().find((x) => x.parentId === buy && x.kind === kind) as OrderRecord).id);
      const bought = w.holds("ann", MEME);
      w.clock.now += 10 * MIN;
      w.setTokens("ann", MEME, bought + others);
      w.chain.trouble = () => ({ cannot: "later", why: "Privy: no answer" });
      goes(w, MEME, 0.16);
      await looks(w, 6 * MIN);
      const slide = value(await w.svc.beginFill("ann", tp, { wallet: walletOf("ann", "solana") }), "the slide");
      w.byBrowser(peek(w, tp), 0, "tokens" in slide.plan.sizing ? (slide.plan.sizing.tokens as number) : 0, SEC);
      Object.assign(w.chain, { trouble: null, noHistory: !history });
      w.chain.mute.search = true;
      await look(w);
      check(`(their slide sold what the buy brought in, and nobody can say so: ${others})`, w.holds("ann", MEME) === others && isLive(peek(w, tp).status), [w.holds("ann", MEME), others]);
      goes(w, MEME, 0.07);
      await looks(w, 40 * MIN);
      check(`the stop of a buy whose own tokens are sold sells no others (${others}, ${history ? "its history can be read" : "nor can its history"})`, madeFor(w, stop).length === 0 && w.holds("ann", MEME) === others, [madeFor(w, stop).map((m) => m.pays), linesOf(w, stop)]);
      const o = peek(w, stop);
      if (others > 0) check("... its owner is told, and it is theirs where its chain says that there were others", o.status === "triggered" && o.executor === (history ? "handed" : "signer") && bellsOf(w, stop).length === 1, [o.status, o.executor, bellsOf(w, stop)]);
      else check("... and where there are none it is over", !isLive(o.status), o.status);
      if (others > 0 && !history) {
        w.chain.noHistory = false;
        await looks(w, MIN);
        check("... which it is as soon as it does, with no second bell", peek(w, stop).executor === "handed" && bellsOf(w, stop).length === 1 && madeFor(w, stop).length === 0 && w.holds("ann", MEME) === others, [peek(w, stop).executor, linesOf(w, stop)]);
      }
      holds(w, `a buy whose own tokens are sold (${others})`);
    }

    // They slid and nothing was traded. Nobody can look whether it was; but all that the
    // buy brought in is there, and nothing else is: nothing has been sold.
    {
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { slPct: -20 });
      await look(w);
      const stop = (w.store.all().find((x) => x.parentId === buy) as OrderRecord).id;
      const bought = w.holds("ann", MEME);
      w.clock.now += 10 * MIN;
      w.chain.trouble = () => ({ cannot: "later", why: "Privy: no answer" });
      goes(w, MEME, 70);
      await looks(w, 6 * MIN);
      const { claimId } = value(await w.svc.beginFill("ann", stop, { wallet: walletOf("ann", "solana") }), "the slide");
      w.chain.mute.search = true;
      w.clock.now += 5 * SEC;
      value(await w.svc.reportFill("ann", stop, { claimId, outcome: "nothing-sent", detail: "Transaction was not confirmed" }), "the report");
      w.chain.trouble = null;
      check("(nobody can say yet what came of it)", madeFor(w, stop).length === 0 && w.holds("ann", MEME) === bought && peek(w, stop).attention !== null, linesOf(w, stop));
      await looks(w, MIN);
      check("a stop whose buy's own tokens are all still there gets out at once, however little can be said of its slide", peek(w, stop).status === "filled" && w.holds("ann", MEME) === 0 && landedFor(w, stop).length === 1, [peek(w, stop).status, linesOf(w, stop)]);
      holds(w, "a stop with all its tokens there");
    }

    // The other one of a pair on half of a holding: what its owner sold may have been
    // for that half.
    for (const part of [50, 100]) {
      const w = world();
      const tp = await atItsLevel(w, "ann", MEME, "take-profit", 120, { sizePct: part });
      const sl = await place(w, "ann", MEME, "stop-loss", 80, { sizePct: part });
      check(`(one position, two orders: ${part}%)`, peek(w, tp).linkId !== null && peek(w, tp).linkId === peek(w, sl).linkId && (await viewOf(w, "ann", sl)).fillsItself);
      await slidOn(w, tp, 0.01);
      const both = value(await w.svc.list("ann", {}), "the list").filter((o) => o.id === tp || o.id === sl);
      const says = (id: string) => both.find((o) => o.id === id)?.fillsItself;
      if (part === 50) check("... and neither is said to fill by itself, on a list or alone", both.length === 2 && says(tp) === false && says(sl) === false && !(await viewOf(w, "ann", sl)).fillsItself, both.map((o) => [o.kind, o.status, o.fillsItself]));
      else check("... and the one that they did not slide on is said to, on a list and alone: it is for all there is", both.length === 2 && says(tp) === false && says(sl) === true && (await viewOf(w, "ann", sl)).fillsItself, both.map((o) => [o.kind, o.status, o.fillsItself]));
      {
        // They take down the one they slid on: that doubt goes with it.
        const u = world();
        const [its, other] = [await atItsLevel(u, "ann", MEME, "take-profit", 120, { sizePct: part }), await place(u, "ann", MEME, "stop-loss", 80, { sizePct: part })];
        await slidOn(u, its, 0.01);
        value(await u.svc.cancel("ann", its), "the cancel");
        const now = value(await u.svc.list("ann", {}), "the list").find((o) => o.id === other);
        check(`... until the one they slid on is taken down (${part}%)`, peek(u, its).status === "cancelled" && peek(u, its).attention !== null && now?.fillsItself === true, [peek(u, its).status, peek(u, its).attention, now?.fillsItself]);
        goes(u, MEME, 80);
        await looks(u, 2 * MIN);
        check(`... and then it does (${part}%)`, peek(u, other).status === "filled", linesOf(u, other));
      }
      goes(w, MEME, 80);
      await looks(w, 2 * MIN);
      const o = peek(w, sl);
      if (part === 50) check("the stop on the same half is its owner's too", o.status === "triggered" && o.executor === "handed" && madeFor(w, sl).length === 0 && bellsOf(w, sl).length === 1, [o.status, o.executor, linesOf(w, sl)]);
      else check("... and one on all there is gets out", o.status === "filled" && w.holds("ann", MEME) === 0, [o.status, o.executor, linesOf(w, sl)]);
    }
    // ... and where nobody can read yet what a slide on the other one did, it is waited
    // for, and not for ever.
    {
      const w = world();
      const tp = await atItsLevel(w, "ann", MEME, "take-profit", 120, { sizePct: 50 });
      const sl = await place(w, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      await looks(w, 6 * MIN);
      const slide = value(await w.svc.beginFill("ann", tp, { wallet: walletOf("ann", "solana") }), "the slide");
      w.byBrowser(peek(w, tp), 0, w.holds("ann", MEME) / 2, 2 * SEC);
      value(await w.svc.reportFill("ann", tp, { claimId: slide.claimId, outcome: "sent" }), "the report");
      w.chain.mute.proof = w.chain.mute.search = true;
      w.chain.trouble = null;
      goes(w, MEME, 80);
      await looks(w, 25 * MIN);
      check("while its owner's slide on the other one may still be told, nothing is made", peek(w, tp).status === "filling" && peek(w, sl).status === "triggered" && peek(w, sl).executor === "signer" && madeFor(w, sl).length === 0, [peek(w, tp).status, peek(w, sl).status, peek(w, sl).executor, linesOf(w, sl)]);
      await looks(w, 15 * MIN);
      check("... and after half an hour of that it is theirs", peek(w, tp).status === "filling" && peek(w, sl).status === "triggered" && peek(w, sl).executor === "handed" && madeFor(w, sl).length === 0 && bellsOf(w, sl).length === 1, [peek(w, tp).status, peek(w, sl).status, peek(w, sl).executor, linesOf(w, sl)]);
      w.chain.mute.proof = w.chain.mute.search = false;
      await looks(w, 2 * MIN);
      check("(what they sold filled the one they slid on, and that ends the other)", peek(w, tp).status === "filled" && !isLive(peek(w, sl).status) && landedFor(w, sl).length === 0, [peek(w, tp).status, peek(w, sl).status]);
    }
  });

  await scene("they slide again, and nobody has said yet what came of the slide before that", async () => {
    // The first traded less than the order's. The second is looked for, and there is no
    // such trade: that says nothing of the first.
    for (const [what, kind, level, part] of [["a limit buy", "limit-buy", 90, 0.6], ["half of a holding, at a limit", "limit-sell", 110, 0.15]] as const) {
      for (const ends of ["declined", "closed"] as const) {
        const w = world();
        const id = await atItsLevel(w, "ann", MEME, kind, level);
        await slidOn(w, id, part);
        const again = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the second slide");
        w.clock.now += 5 * SEC;
        if (ends === "declined") value(await w.svc.reportFill("ann", id, { claimId: again.claimId, outcome: "nothing-sent" }), "the report");
        goes(w, MEME, 100);
        const from = w.clock.now;
        const said: boolean[] = [];
        for (const hours of [1, 5, 7, 30]) {
          while (w.clock.now < from + hours * 60 * MIN) {
            // (The last look for a slide's trade is made within two minutes: service.ts.)
            await look(w, Math.abs(w.clock.now - from - PRIOR_SLIDE_SEARCH_MS) < 15 * MIN ? MIN : 5 * MIN);
            said.push((await viewOf(w, "ann", id)).fillsItself);
          }
          const [was, rang] = [peek(w, id), bellsOf(w, id).length];
          goes(w, MEME, level);
          await looks(w, 2 * MIN);
          const o = peek(w, id);
          check(`${what}, the second slide ${ends}, at its price ${hours} h later: its owner is told, and nothing is made for them`, was.status === "open" && o.status === "triggered" && o.executor === "handed" && bellsOf(w, id).length === rang + 1 && madeFor(w, id).every((m) => m.by === "owner"), [was.status, o.status, o.executor, o.attention, linesOf(w, id).slice(-6)]);
          goes(w, MEME, 100);
          await looks(w, 3 * MIN);
        }
        check(`${what}, the second slide ${ends}: nobody was told that it would fill by itself`, said.every((x) => !x), said.filter((x) => x).length);
        goes(w, MEME, level);
        await looks(w, 2 * MIN);
        const { sizing } = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the third slide").plan;
        w.byBrowser(peek(w, id), "usd" in sizing ? sizing.usd : 0, "pct" in sizing ? (w.holds("ann", MEME) * sizing.pct) / 100 : 0, 2 * SEC);
        await looks(w, 8 * MIN);
        check(`${what}, the second slide ${ends}: a third of theirs fills it`, peek(w, id).status === "filled", linesOf(w, id).slice(-6));
      }
    }
  });

  await scene("they slide on the take profit, decline, and sell some by hand", async () => {
    // What is left is the buy's own, where that wallet never held others.
    for (const [share, others] of [[0.1, 0], [0.45, 0], [0.6, 0], [0.8, 0], [0.3, 1_000]] as const) {
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { tpPct: 50, slPct: -20 });
      await look(w);
      const [tp, stop] = (["take-profit", "stop-loss"] as const).map((kind) => (w.store.all().find((x) => x.parentId === buy && x.kind === kind) as OrderRecord).id);
      w.clock.now += 10 * MIN;
      if (others > 0) w.setTokens("ann", MEME, w.holds("ann", MEME) + others);
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      goes(w, MEME, 0.16);
      await looks(w, 6 * MIN);
      const { claimId } = value(await w.svc.beginFill("ann", tp, { wallet: walletOf("ann", "solana") }), "the slide");
      w.clock.now += 5 * SEC;
      value(await w.svc.reportFill("ann", tp, { claimId, outcome: "nothing-sent" }), "the report");
      w.clock.now += MIN;
      sellsByHand(w, MEME, share);
      const left = w.holds("ann", MEME);
      goes(w, MEME, 0.12);
      w.chain.trouble = null;
      await looks(w, 10 * MIN);
      check(`what they sell by hand is not that slide's trade (${share} of it, ${others} others)`, peek(w, tp).status !== "filled" && isLive(peek(w, stop).status) && w.holds("ann", MEME) === left, [peek(w, tp).status, peek(w, stop).status]);
      const said = (await viewOf(w, "ann", stop)).fillsItself;
      goes(w, MEME, 0.07);
      await looks(w, 2 * MIN);
      const o = peek(w, stop);
      if (others === 0) check(`the stop gets out with what is left (${share} sold), as was said`, said && o.status === "filled" && w.holds("ann", MEME) === 0 && landedFor(w, stop).length === 1, [said, o.status, o.executor, w.holds("ann", MEME), linesOf(w, stop)]);
      else check("... and with others beside it, with the buy's own and none of those", said && o.status === "filled" && Math.abs(left - w.holds("ann", MEME) - (o.sizeTokens as number)) < 1e-6 && landedFor(w, stop).length === 1, [said, o.status, o.executor, left, w.holds("ann", MEME), linesOf(w, stop)]);
      holds(w, `a sale by hand after a slide that was declined (${share}, ${others})`);
    }

    // One node that does not say what the wallet has held is not the end of a stop.
    {
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { slPct: -20 });
      await look(w);
      const stop = (w.store.all().find((x) => x.parentId === buy) as OrderRecord).id;
      w.clock.now += 10 * MIN;
      w.chain.trouble = () => ({ cannot: "later", why: "Privy: no answer" });
      goes(w, MEME, 0.07);
      await looks(w, 6 * MIN);
      const { claimId } = value(await w.svc.beginFill("ann", stop, { wallet: walletOf("ann", "solana") }), "the slide");
      w.byBrowser(peek(w, stop), 0, 200, 2 * SEC);
      w.clock.now += 5 * SEC;
      w.chain.mute.search = true;
      value(await w.svc.reportFill("ann", stop, { claimId, outcome: "nothing-sent" }), "the report");
      Object.assign(w.chain, { trouble: null, noHistory: true });
      w.chain.mute.search = false;
      goes(w, MEME, 0.12);
      await looks(w, 5 * MIN);
      goes(w, MEME, 0.07);
      await looks(w, 3 * MIN);
      check("while its chain does not say what is left of them, it stays Sigma's, and nothing is made", peek(w, stop).status === "triggered" && peek(w, stop).executor === "signer" && bellsOf(w, stop).length === 1 && madeFor(w, stop).length === 1, [peek(w, stop).status, peek(w, stop).executor, linesOf(w, stop)]);
      const back = [w.clock.now, structuredClone(peek(w, stop))] as const;
      w.chain.noHistory = false;
      await look(w);
      check("... and once it does, the stop gets out", w.holds("ann", MEME) === 0 && peek(w, stop).status === "filled", [back, w.holds("ann", MEME), linesOf(w, stop)]);
    }
    // One that never says is not waited for without end.
    {
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { slPct: -20 });
      await look(w);
      const stop = (w.store.all().find((x) => x.parentId === buy) as OrderRecord).id;
      w.clock.now += 10 * MIN;
      w.chain.noHistory = true;
      await slidOnAt(w, stop, 0.07, 0.2);
      goes(w, MEME, 0.12);
      await looks(w, 5 * MIN);
      const rang = bellsOf(w, stop).length;
      goes(w, MEME, 0.07);
      await looks(w, TELL_AFTER_MS - MIN);
      check("(it waits for its chain's word)", peek(w, stop).status === "triggered" && peek(w, stop).executor === "signer" && bellsOf(w, stop).length === rang, [peek(w, stop).executor, linesOf(w, stop)]);
      await looks(w, 2 * MIN);
      check("where its chain does not say what is left of them, its owner is told after a few minutes, and nothing is made", peek(w, stop).status === "triggered" && peek(w, stop).executor === "signer" && !(await viewOf(w, "ann", stop)).fillsItself && bellsOf(w, stop).length === rang + 1 && madeFor(w, stop).length === 1, [peek(w, stop).executor, linesOf(w, stop)]);
      await looks(w, 60 * MIN);
      check("... once, and it stays Sigma's as well", peek(w, stop).executor === "signer" && bellsOf(w, stop).length === rang + 1 && madeFor(w, stop).length === 1, [peek(w, stop).executor, linesOf(w, stop)]);
      w.chain.noHistory = false;
      await looks(w, MIN);
      check("... which gets out with what is left, an hour later, once it does", peek(w, stop).status === "filled" && w.holds("ann", MEME) === 0 && landedFor(w, stop).length === 2, [peek(w, stop).status, w.holds("ann", MEME), linesOf(w, stop)]);
    }
    // And where it never can, that is known at once: it is not taken for one that is silent.
    {
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { slPct: -20 });
      await look(w);
      const stop = (w.store.all().find((x) => x.parentId === buy) as OrderRecord).id;
      w.clock.now += 10 * MIN;
      w.chain.noHistory = "never";
      await slidOnAt(w, stop, 0.07, 0.2);
      goes(w, MEME, 0.12);
      await looks(w, 5 * MIN);
      const rang = bellsOf(w, stop).length;
      goes(w, MEME, 0.07);
      await looks(w, 2 * SWEEP_EVERY_MS);
      check("where nobody can ever read what that wallet has held, its owner is told at once", peek(w, stop).status === "triggered" && peek(w, stop).executor === "handed" && bellsOf(w, stop).length === rang + 1 && madeFor(w, stop).length === 1, [peek(w, stop).executor, linesOf(w, stop)]);
      holds(w, "a history that cannot be read");
    }
    // Their slide was made because they had been told. So they have been, as its chain is
    // silent at one look, or for ten minutes; and what is left is sold all the same.
    for (const others of [0, 500]) {
      for (const silent of [SWEEP_EVERY_MS, 10 * MIN]) {
        const w = world();
        const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { slPct: -20 });
        await look(w);
        const stop = (w.store.all().find((x) => x.parentId === buy) as OrderRecord).id;
        w.clock.now += 10 * MIN;
        if (others > 0) w.setTokens("ann", MEME, w.holds("ann", MEME) + others);
        goes(w, MEME, 0.07);
        await slidOn(w, stop, 0.2);
        const [rang, left] = [bellsOf(w, stop).length, w.holds("ann", MEME)];
        check(`(told, slid, and nobody can say of the slide what came of it: ${others} others)`, peek(w, stop).status === "triggered" && peek(w, stop).attention !== null && wasTold(peek(w, stop)), [peek(w, stop).status, linesOf(w, stop)]);
        w.chain.noHistory = true;
        await looks(w, silent);
        check(`while its chain is silent it stays Sigma's (${others} others, ${silent / SEC} s)`, peek(w, stop).executor === "signer" && madeFor(w, stop).length === 1, [peek(w, stop).executor, linesOf(w, stop)]);
        w.chain.noHistory = false;
        await looks(w, 2 * SWEEP_EVERY_MS);
        const o = peek(w, stop);
        if (others === 0) check(`... and then it gets out (${silent / SEC} s)`, o.status === "filled" && w.holds("ann", MEME) === 0 && landedFor(w, stop).length === 2, [o.status, o.executor, linesOf(w, stop)]);
        else check(`... and with others beside it, it is theirs then (${silent / SEC} s)`, o.status === "triggered" && o.executor === "handed" && w.holds("ann", MEME) === left && bellsOf(w, stop).length === rang, [o.status, o.executor, linesOf(w, stop)]);
        // (What is left is a second trade of it, and the only one that may be.)
        if (others > 0) holds(w, `told already, and a silent chain (${others}, ${silent / SEC} s)`);
      }
    }
  });

  await scene("a slide of theirs that made nothing, and the price falls", async () => {
    // They declined it, or its trade failed on its chain. Nothing is in the way of the stop,
    // whichever of the two they slid on, and whatever that stop is for. Nor is what they sold
    // by hand a minute after it, though it is about as much as that slide would have sold.
    const plans = [["everything", 100, 0], ["half", 50, 0], ["a buy's own, with none beside it", null, 0], ["a buy's own, with others beside it", null, 500]] as const;
    for (const [what, sizePct, others, sold] of plans.flatMap((plan) => ([0, 0.3, 0.5] as const).map((part) => [...plan, part] as const))) {
      for (const on of ["take-profit", "stop-loss"] as const) {
        for (const ends of ["declined", "failed"] as const) {
          const w = world();
          let tp: string;
          let sl: string;
          if (sizePct !== null) {
            tp = await atItsLevel(w, "ann", MEME, "take-profit", 120, { sizePct });
            sl = await place(w, "ann", MEME, "stop-loss", 80, { sizePct });
          } else {
            const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 30, slPct: -10 });
            await look(w);
            [tp, sl] = (["take-profit", "stop-loss"] as const).map((kind) => (w.store.all().find((x) => x.parentId === buy && x.kind === kind) as OrderRecord).id);
            w.clock.now += 10 * MIN;
            if (others > 0) w.setTokens("ann", MEME, w.holds("ann", MEME) + others);
          }
          const slid = on === "take-profit" ? tp : sl;
          w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
          goes(w, MEME, on === "take-profit" ? 121 : 80);
          await looks(w, 6 * MIN);
          const { claimId } = value(await w.svc.beginFill("ann", slid, { wallet: walletOf("ann", "solana") }), "the slide");
          let report: Record<string, unknown> = { claimId, outcome: "nothing-sent" };
          if (ends === "failed") {
            const m = w.byBrowser(peek(w, slid), 0, 1, 2 * SEC);
            Object.assign(m, { least: 1e12, ref: "sig:".padEnd(4 + 88, "2") });
            report = { claimId, outcome: "sent", txId: m.ref.slice(4) };
          }
          w.clock.now += 3 * SEC;
          value(await w.svc.reportFill("ann", slid, report), "the report");
          await looks(w, 2 * SWEEP_EVERY_MS);
          check(`(${what}, ${ends}: they made nothing)`, peek(w, slid).status === "triggered" && peek(w, slid).attention === null && landedFor(w, slid).length === 0, [peek(w, slid).status, linesOf(w, slid)]);
          if (sold > 0) {
            w.clock.now += MIN;
            sellsByHand(w, MEME, sold);
            goes(w, MEME, 100);
            for (let i = 0; i < 24; i += 1) await look(w, 5 * MIN);
          }
          w.chain.trouble = null;
          const [left, says] = [w.holds("ann", MEME), sold === 0 || (await viewOf(w, "ann", sl)).fillsItself];
          goes(w, MEME, 79);
          await looks(w, MIN);
          const its = `${what}, they slid on the ${on}, ${ends}${sold > 0 ? `, and sold ${sold * 100}% by hand` : ""}`;
          const o = peek(w, sl);
          check(`the stop gets out at once: ${its}`, says && o.status === "filled" && landedFor(w, sl).length === 1 && o.fillRef === landedFor(w, sl)[0].ref && peek(w, tp).status === "cancelled", [says, o.status, o.executor, peek(w, tp).status, linesOf(w, sl)]);
          const own = sizePct !== null ? (left * sizePct) / 100 : others > 0 ? (o.sizeTokens as number) : left;
          check(`... with its own, and no more: ${its}`, Math.abs(left - w.holds("ann", MEME) - own) < 1e-5, [left, w.holds("ann", MEME), own]);
          holds(w, `a stop after a slide that made nothing (${its})`);
        }
      }
    }
  });

  await scene("the order that they slid on for nothing, and traded by hand after that", async () => {
    // As much as it is for, a minute later. Its price comes back two hours after that: it is
    // Sigma's to make, and what they did themselves is none of its.
    const orders = [
      ["a limit buy", "limit-buy", 90, {}, 0],
      ["half of a holding, at a limit", "limit-sell", 110, { sizePct: 50 }, 0.5],
      ["$5,000 of a holding, at a limit", "limit-sell", 110, { sizePct: undefined, sizeUsd: 5_000 }, 0.05],
      ["a stop on half", "stop-loss", 80, { sizePct: 50 }, 0.5],
      ["a stop on all of it", "stop-loss", 80, { sizePct: 100 }, 0.9],
    ] as const;
    for (const [what, kind, level, over, sold] of orders) {
      for (const ends of ["declined", "failed"] as const) {
        const w = world();
        const id = await atItsLevel(w, "ann", MEME, kind, level, over);
        w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
        await looks(w, 6 * MIN);
        const { claimId } = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the slide");
        let report: Record<string, unknown> = { claimId, outcome: "nothing-sent" };
        if (ends === "failed") {
          const m = w.byBrowser(peek(w, id), 100, 1, 2 * SEC);
          Object.assign(m, { least: 1e12, ref: "sig:".padEnd(4 + 88, "2") });
          report = { claimId, outcome: "sent", txId: m.ref.slice(4) };
        }
        w.clock.now += 3 * SEC;
        value(await w.svc.reportFill("ann", id, report), "the report");
        w.clock.now += MIN;
        if (kind === "limit-buy") buysByHand(w, MEME, 100);
        else sellsByHand(w, MEME, sold);
        goes(w, MEME, 100);
        w.chain.trouble = null;
        for (let i = 0; i < 24; i += 1) await look(w, 5 * MIN);
        const was = peek(w, id);
        check(`(${what}, ${ends}: it made nothing, and waits)`, was.status === "open" && was.attention === null && (await viewOf(w, "ann", id)).fillsItself, [was.status, was.attention, linesOf(w, id)]);
        goes(w, MEME, level);
        await looks(w, MIN);
        const o = peek(w, id);
        check(`${what}, ${ends}: it fills by its own trade`, o.status === "filled" && landedFor(w, id).length === 1 && o.fillRef === landedFor(w, id)[0].ref, [o.status, o.executor, o.fillRef, linesOf(w, id)]);
        holds(w, `traded by hand after a slide for nothing (${what}, ${ends})`);
      }
    }
  });

  await scene("a slide of theirs that went out twice, and the one that was named failed", async () => {
    // (The wallet's own screen has a Retry on Robinhood, and gives back the last one's name.)
    for (const [kind, level, over] of [["limit-buy", 90, {}], ["limit-sell", 110, { sizePct: 40 }], ["stop-loss", 80, { sizePct: 40 }]] as const) {
      const w = world();
      const id = await atItsLevel(w, "ann", HOOD, kind, level, over);
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      await looks(w, 6 * MIN);
      const { claimId } = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "robinhood") }), "the slide");
      const part = w.holds("ann", HOOD) * 0.4;
      const first = Object.assign(w.byBrowser(peek(w, id), 100, part, 2 * SEC), { ref: `tx:0x${"1".repeat(64)}` });
      const last = Object.assign(w.byBrowser(peek(w, id), 100, part, 4 * SEC), { ref: `tx:0x${"2".repeat(64)}`, least: 1e12 });
      w.clock.now += 6 * SEC;
      value(await w.svc.reportFill("ann", id, { claimId, outcome: "sent", txId: last.ref.slice(3) }), "the report");
      w.chain.trouble = null;
      await looks(w, 3 * MIN);
      const o = peek(w, id);
      check(`a ${kind} is filled by the one that went through, and Sigma makes none`, first.end === "landed" && last.end === "failed" && o.status === "filled" && o.fillRef === first.ref && landedFor(w, id).length === 1, [first.end, last.end, o.status, o.fillRef, linesOf(w, id)]);
      holds(w, `a slide that went out twice (${kind})`);
    }
  });

  await scene("a price that wavers about its level, and trades that never land", async () => {
    // It is a hair past it whenever a look finds that its last trade is over, and there again
    // at the next one. Its owner hears of that as they would of a price that stays.
    for (const asset of [MEME, HOOD]) {
      for (const [kind, level] of [["limit-buy", 90], ["stop-loss", 90], ["take-profit", 110]] as const) {
        const w = world();
        const id = await place(w, "ann", asset, kind, level);
        const past = kind === "take-profit" ? level / 1.002 : level * 1.002;
        w.chain.fate = () => ({ lands: null });
        let heard = 0;
        for (let i = 0; i < 480 && peek(w, id).executor !== "handed"; i += 1) {
          goes(w, asset, peek(w, id).status === "filling" ? past : level);
          await look(w);
          if (heard === 0 && bellsOf(w, id).length > 0) heard = madeFor(w, id).length;
        }
        const o = peek(w, id);
        check(`its owner hears of it after five of them (${kind}, ${asset.chain})`, heard > 0 && heard <= TELL_AFTER_TRIES + 1, [heard, linesOf(w, id).slice(-6)]);
        check(`... and it is theirs after twenty, and they are told once (${kind}, ${asset.chain})`, o.executor === "handed" && madeFor(w, id).length === HAND_BACK_AFTER_TRIES && eq(bellsOf(w, id), ["handed-back"]), [o.executor, madeFor(w, id).length, bellsOf(w, id)]);
        holds(w, `a price that wavers (${kind}, ${asset.chain})`);
      }
    }
  });

  await scene("a price that has left while its own trade was under way", async () => {
    // That trade comes to nothing. Nobody is told "it is ready, slide to fill it" of a price
    // that is not there any more; it goes back to waiting, and is made when that comes back.
    const ways = ["its chain is slow to say so", "they turn it off a moment before", "it was the fifth try"] as const;
    for (const [kind, level] of [["limit-buy", 90], ["take-profit", 110], ["stop-loss", 90]] as const) {
      for (const how of ways) {
        for (const asset of [MEME, HOOD]) {
          const w = world();
          const id = await place(w, "ann", asset, kind, level);
          let tries = 0;
          w.chain.fate = () => ({ lands: null });
          goes(w, asset, level);
          await look(w);
          for (let i = 0; i < 200 && peek(w, id).status !== "filling"; i += 1) await look(w);
          if (how === ways[2]) {
            for (let i = 0; i < 400 && tries < TELL_AFTER_TRIES; i += 1) {
              await look(w, 5 * SEC);
              tries = new Set(madeFor(w, id).filter((m) => m.firstSentAt !== null).map((m) => m.ref)).size;
            }
          }
          check(`(${kind}, ${asset.chain}, ${how}: one is under way, and nobody has been told)`, peek(w, id).status === "filling" && bellsOf(w, id).length === 0, [peek(w, id).status, tries, linesOf(w, id)]);
          if (how === ways[0]) w.chain.mute.lands = true;
          if (how === ways[1]) await turnsOff(w, "ann");
          goes(w, asset, 100);
          await looks(w, 7 * MIN);
          w.chain.mute.lands = false;
          await looks(w, 3 * MIN);
          const o = peek(w, id);
          check(`nobody is told that it is ready: ${kind}, ${asset.chain}, ${how}`, o.status === "open" && bellsOf(w, id).length === 0 && landedFor(w, id).length === 0, [o.status, o.executor, bellsOf(w, id), linesOf(w, id).slice(-8)]);
          w.chain.fate = () => ({ lands: 800 });
          goes(w, asset, level);
          await looks(w, MIN);
          const is = peek(w, id);
          if (how === ways[1]) check(`... till its price is back: ${kind}, ${asset.chain}, ${how}`, is.status === "triggered" && bellsOf(w, id).length === 1, [is.status, bellsOf(w, id)]);
          else check(`... and it is made when its price is back: ${kind}, ${asset.chain}, ${how}`, is.status === "filled" && landedFor(w, id).length === 1, [is.status, is.executor, linesOf(w, id).slice(-8)]);
          holds(w, `a price that left (${kind}, ${asset.chain}, ${how})`);
        }
      }
    }
  });

  await scene("of a pair, one is slid on and the page is gone", async () => {
    // For as long as nobody knows what came of it, the other one is not said to fill by
    // itself. (One slide has five minutes to say so.)
    for (const part of [50, 100]) {
      const w = world();
      const tp = await atItsLevel(w, "ann", MEME, "take-profit", 120, { sizePct: part });
      const sl = await place(w, "ann", MEME, "stop-loss", 80, { sizePct: part });
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      await looks(w, 6 * MIN);
      value(await w.svc.beginFill("ann", tp, { wallet: walletOf("ann", "solana") }), "the slide");
      w.chain.trouble = null;
      w.chain.mute.search = true;
      goes(w, MEME, 100);
      const says = async () => [(await viewOf(w, "ann", sl)).fillsItself, value(await w.svc.list("ann", {}), "the list").find((o) => o.id === sl)?.fillsItself];
      await looks(w, 4 * MIN);
      check(`while the slide on the other one may still end, a stop says as before (${part}%)`, eq(await says(), [true, true]), await says());
      await looks(w, 4 * MIN);
      check(`the slide has had its time, and it is still under way: the stop ${part === 50 ? "is not said to fill by itself" : "on everything is said to: it sells what is left"}`, peek(w, tp).status === "filling" && eq(await says(), part === 50 ? [false, false] : [true, true]), [peek(w, tp).status, await says()]);
      w.chain.mute.search = false;
      for (let i = 0; i < 80 && (peek(w, tp).status === "filling" || peek(w, tp).attention !== null); i += 1) await look(w, 5 * MIN);
      check(`... until it is known that there was none (${part}%)`, peek(w, tp).status === "open" && eq(await says(), [true, true]), [peek(w, tp).status, peek(w, tp).attention, await says()]);
    }
    // Nobody has looked for half an hour. The first look that is made lets that slide go,
    // finds that there was no such trade, and makes the stop.
    {
      const w = world();
      const tp = await atItsLevel(w, "ann", MEME, "take-profit", 120, { sizePct: 50 });
      const sl = await place(w, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      await looks(w, 6 * MIN);
      value(await w.svc.beginFill("ann", tp, { wallet: walletOf("ann", "solana") }), "the slide");
      goes(w, MEME, 79);
      await looks(w, MIN);
      check("(the stop waits for that slide)", peek(w, sl).status === "triggered" && peek(w, tp).status === "filling" && madeFor(w, sl).length === 0, [peek(w, sl).status, peek(w, tp).status]);
      w.chain.trouble = null;
      w.clock.now += 35 * MIN;
      await looks(w, MIN);
      check("a slide that this very look lets go is in the way of nothing, where there was no trade", peek(w, sl).status === "filled" && landedFor(w, sl).length === 1 && peek(w, tp).status === "cancelled", [peek(w, sl).status, peek(w, sl).executor, linesOf(w, sl)]);
      holds(w, "a slide that nobody looked at for half an hour");
    }
  });

  await scene("all there is, beside a plan, and a node that is behind", async () => {
    // They slide on it, and that sells two in five of theirs. Their page names the trade as
    // it goes out, and it lands some seconds later. What is left is counted in the wallet as
    // it is after that trade, and never as it was before it: the rest would be the plan's.
    for (const asset of [MEME, HOOD]) {
      for (const behind of [0, 5, 20, 50]) {
        const w = world();
        w.setTokens("ann", asset, 1_000);
        await atItsLevel(w, "ann", asset, "limit-buy", 0.1, { tpPct: 900, slPct: -90 });
        await look(w);
        const plans = w.holds("ann", asset) - 1_000;
        w.clock.now += 10 * MIN;
        const id = await place(w, "ann", asset, "stop-loss", 0.08, { sizePct: 100 });
        w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
        goes(w, asset, 0.08);
        await looks(w, 7 * MIN);
        const slide = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", asset.chain) }), "the slide");
        const asked = "tokens" in slide.plan.sizing ? slide.plan.sizing.tokens : 0;
        const m = w.byBrowser(peek(w, id), 0, asked * 0.4, 8 * SEC);
        m.ref = asset.chain === "solana" ? "sig:".padEnd(4 + 88, "3") : `tx:0x${"3".repeat(64)}`;
        w.clock.now += SEC;
        value(await w.svc.reportFill("ann", id, { claimId: slide.claimId, outcome: "sent", txId: m.ref.slice(asset.chain === "solana" ? 4 : 3) }), "the report");
        w.chain.trouble = null;
        w.chain.behind = behind * SEC;
        for (let i = 0; i < 40 && peek(w, id).status !== "filled"; i += 1) await look(w, 4 * SEC);
        check(`(${asset.chain}: the slide was for the thousand that are theirs, and sold four hundred)`, Math.abs(asked - 1_000) < 1e-3 && m.end === "landed", [asked, m.end]);
        check(`the plan's are left where they are, and the rest is sold (${asset.chain}, ${behind} s behind)`, peek(w, id).status === "filled" && Math.abs(w.holds("ann", asset) - plans) < 1e-3, [peek(w, id).status, w.holds("ann", asset), plans, linesOf(w, id)]);
      }
      // A try of its own on a node that is up to date comes to nothing, and the next node
      // does not have that slide's trade yet.
      const w = world();
      w.setTokens("ann", asset, 1_000);
      await atItsLevel(w, "ann", asset, "limit-buy", 0.1, { tpPct: 900, slPct: -90 });
      await look(w);
      const plans = w.holds("ann", asset) - 1_000;
      w.clock.now += 10 * MIN;
      const id = await place(w, "ann", asset, "limit-sell", 0.12, { sizePct: 100 });
      const moved = { cannot: "price", why: "the market moved" } as const;
      w.chain.trouble = () => moved;
      goes(w, asset, 0.121);
      await looks(w, 7 * MIN);
      const slide = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", asset.chain) }), "the slide");
      const m = w.byBrowser(peek(w, id), 0, 400, 5 * SEC);
      m.ref = asset.chain === "solana" ? "sig:".padEnd(4 + 88, "3") : `tx:0x${"3".repeat(64)}`;
      w.clock.now += 6 * SEC;
      value(await w.svc.reportFill("ann", id, { claimId: slide.claimId, outcome: "sent", txId: m.ref.slice(asset.chain === "solana" ? 4 : 3) }), "the report");
      let tries = 0;
      w.chain.trouble = (ask) => {
        if (ask.order.status !== "filling" || (tries += 1) > 1) return null;
        w.chain.behind = w.clock.now - (m.endAt ?? 0) + 17 * SEC;
        return moved;
      };
      w.clock.now += 3 * SEC;
      for (let i = 0; i < 40 && peek(w, id).status !== "filled"; i += 1) await look(w, i === 0 ? 0 : 4 * SEC);
      check(`nor does a try of its own in between make it forget (${asset.chain})`, tries > 1 && m.end === "landed" && peek(w, id).status === "filled" && Math.abs(w.holds("ann", asset) - plans) < 1e-3, [tries, m.end, peek(w, id).status, w.holds("ann", asset), plans, linesOf(w, id)]);
    }
  });

  await scene("all there is, beside a plan, after a slide that nobody can explain", async () => {
    for (const [kind, level] of [["stop-loss", 0.05], ["limit-sell", 0.2]] as const) {
      const start = async (): Promise<[World, string]> => {
        const w = world();
        w.setTokens("ann", MEME, 1_000);
        const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { tpPct: 500, slPct: -90 });
        await look(w);
        check(`(${kind}: a thousand of its own, and a thousand of the plan's)`, peek(w, buy).status === "filled" && Math.abs(w.holds("ann", MEME) - 2_000) < 1e-6, w.holds("ann", MEME));
        return [w, await place(w, "ann", MEME, kind, level, { sizePct: 100 })];
      };
      const plan = (w: World) => w.store.all().filter((x) => x.parentId !== null).map((x) => x.status).join();
      const near = (a: number, b: number) => Math.abs(a - b) < 1e-6 * b;
      {
        // They sold two hundred, and the page was closed.
        const [w, id] = await start();
        goes(w, MEME, level);
        await slidOn(w, id, 0.1);
        await looks(w, 5 * MIN);
        const o = peek(w, id);
        check(`${kind}: what is left of the rest is sold, and nothing of the plan's`, o.status === "filled" && landedFor(w, id).length === 2 && near(o.fillTokens ?? 0, 800) && near(w.holds("ann", MEME), 1_000) && plan(w) === "open,open", [o.status, o.executor, o.fillTokens, w.holds("ann", MEME), plan(w), linesOf(w, id)]);
      }
      {
        // Sigma has been at it since, in vain. Its owner slides again, and waits for none of
        // that, however far behind the node is that says what they hold.
        const [w, id] = await start();
        goes(w, MEME, level);
        await slidOn(w, id, 0.1);
        w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
        await looks(w, 2 * MIN);
        const o = peek(w, id);
        check(`(${kind}: tried since then, and still in doubt)`, o.status === "triggered" && o.fillAttempts > 1 && o.attention !== null, [o.status, o.fillAttempts, o.attention]);
        w.chain.behind = 40 * SEC;
        const r = await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") });
        check(`${kind}: a try of Sigma's own holds up no slide of its owner's`, r.ok, r.ok ? null : r.refusal.code);
      }
      {
        // Their page says that nothing was sent, and its chain does not answer.
        const [w, id] = await start();
        w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
        goes(w, MEME, level);
        await looks(w, 6 * MIN);
        const slide = value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the slide");
        w.chain.mute.search = true;
        w.clock.now += 3 * SEC;
        value(await w.svc.reportFill("ann", id, { claimId: slide.claimId, outcome: "nothing-sent" }), "the report");
        w.chain.trouble = null;
        await looks(w, MIN);
        check(`${kind}: nor does it wait for what nobody can say`, peek(w, id).status === "filled" && near(w.holds("ann", MEME), 1_000) && plan(w) === "open,open", [w.holds("ann", MEME), plan(w), linesOf(w, id)]);
      }
    }
  });

  await scene("something breaks as its own try is written down", async () => {
    // Nothing was sent. An hour later nobody may take what its owner sold by hand in the
    // meantime for that try's trade.
    for (const breaks of ["tries.put", "trader.make", "tries.put, as it lets go"]) {
      const w = world();
      const id = await place(w, "ann", MEME, "limit-sell", 110);
      const [at, letting] = breaks.split(",");
      let broke = 0;
      if (letting) w.chain.trouble = () => (goes(w, MEME, 100), { cannot: "price", why: "the market moved" });
      const s = w.server(async (name, when) => {
        if (broke > 0 || name !== at || when !== "before") return;
        broke += 1;
        goes(w, MEME, 100);
        throw lost();
      });
      goes(w, MEME, 111);
      for (let i = 0; i < 4 && broke === 0; i += 1) await look(w, SWEEP_EVERY_MS, s.svc);
      check(`(${breaks}: it had been taken up, and is let go)`, broke === 1 && peek(w, id).status === "triggered" && peek(w, id).fillAttempts === 1 && landedFor(w, id).length === 0, [broke, linesOf(w, id)]);
      const kept = w.record.get(id);
      check(`${breaks}: and that this try sent nothing is written down`, kept?.slide === 1 && kept.sent === null && kept.settled, kept);
      w.chain.trouble = null;
      await looks(w, MIN);
      sellsByHand(w, MEME, 0.5);
      await looks(w, 60 * MIN);
      goes(w, MEME, 111);
      await looks(w, 2 * MIN);
      check(`${breaks}: the order fills by its own trade`, peek(w, id).status === "filled" && landedFor(w, id).length === 1 && peek(w, id).fillRef === landedFor(w, id)[0].ref, [peek(w, id).fillRef, linesOf(w, id)]);
      holds(w, `something breaks (${breaks})`);
    }
  });

  await scene("it lands just as it is asked whether it still can", async () => {
    const w = world();
    const id = await atItsLevel(w, "ann", MEME, "limit-buy", 90);
    w.chain.fate = () => ({ lands: null });
    await look(w);
    const [first] = madeFor(w, id);
    const s = w.server(async (name, when) => {
      if (name !== "trader.mayLand" || when !== "after" || first.end !== null) return;
      first.landsAt = first.deadline;
      w.settle();
    });
    w.clock.now = first.deadline + SEC;
    await w.sweep(s.svc);
    check("it fills its order there and then", peek(w, id).status === "filled" && peek(w, id).fillRef === first.ref && !linesOf(w, id).includes("released"), linesOf(w, id));
    holds(w, "it lands just as it is asked whether it still can");
  });

  await scene("one look in which its price cannot be read", async () => {
    // It has been ready for longer than its owner is kept waiting, a hair past its level:
    // not where it can be had.
    for (const [kind, level, near] of [["stop-loss", 80, 80.5], ["limit-buy", 90, 90.6], ["take-profit", 120, 119.2]] as const) {
      const w = world();
      w.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      const id = await atItsLevel(w, "ann", MEME, kind, level);
      await look(w);
      goes(w, MEME, near);
      await looks(w, TELL_AFTER_MS + MIN);
      check(`(${kind}: ready, and not at its price)`, peek(w, id).status === "triggered" && bellsOf(w, id).length === 0, linesOf(w, id));
      w.market.down = true;
      await look(w);
      w.market.down = false;
      await looks(w, 2 * MIN);
      check(`${kind}: nobody is told to slide where a slide would be refused`, peek(w, id).status === "triggered" && bellsOf(w, id).length === 0, linesOf(w, id));
      goes(w, MEME, level);
      await looks(w, MIN);
      check(`${kind}: ... and they are, once, where it is at its price and cannot be had`, bellsOf(w, id).join() === "handed-back" && peek(w, id).executor === "signer", [bellsOf(w, id), peek(w, id).executor]);

      // The same for one whose owner has just turned that off.
      const v = world();
      v.chain.trouble = () => ({ cannot: "price", why: "the market moved" });
      const its = await atItsLevel(v, "ann", MEME, kind, level);
      await look(v);
      goes(v, MEME, near);
      await look(v);
      await turnsOff(v, "ann");
      v.market.down = true;
      await look(v);
      v.market.down = false;
      await looks(v, MIN);
      check(`${kind}: nor is one who has turned it off`, peek(v, its).status === "triggered" && bellsOf(v, its).length === 0, linesOf(v, its));
      goes(v, MEME, level);
      await look(v);
      check(`${kind}: ... until it is at its price, and it is theirs`, bellsOf(v, its).length === 1 && peek(v, its).executor === "notify", [bellsOf(v, its), peek(v, its).executor]);
    }
  });

  await scene("its price cannot be read any more, just as it was ready", async () => {
    for (const asset of [MEME, HOOD]) {
      const its = () => {
        const w = world();
        w.chain.trouble = () => ({ cannot: "later", why: "no answer" });
        return w;
      };
      const w = its();
      const id = await atItsLevel(w, "ann", asset, "stop-loss", 80);
      await look(w);
      const from = peek(w, id).triggeredAt as number;
      w.market.down = true;
      w.chain.trouble = null;
      while (w.clock.now < from + TELL_AFTER_MS - SWEEP_EVERY_MS) await look(w);
      const asked = w.asks.length;
      check(`${asset.chain}: its owner is not told at once`, peek(w, id).status === "triggered" && bellsOf(w, id).length === 0, linesOf(w, id));
      await looks(w, 2 * SWEEP_EVERY_MS);
      check(`${asset.chain}: ... and is after a few minutes, once`, peek(w, id).executor === "signer" && bellsOf(w, id).join() === "handed-back", [peek(w, id).executor, bellsOf(w, id)]);
      await looks(w, 2 * 60 * MIN);
      check(`${asset.chain}: ... nothing is asked of its market meanwhile, and nothing is made`, w.asks.length === asked && bellsOf(w, id).length === 1 && madeFor(w, id).length === 0, [w.asks.length - asked, bellsOf(w, id)]);
      w.market.down = false;
      goes(w, asset, 60);
      await looks(w, MIN);
      check(`${asset.chain}: read again, it fills`, peek(w, id).status === "filled" && landedFor(w, id).length === 1, [peek(w, id).status, linesOf(w, id)]);
      holds(w, `a price that nobody could read (${asset.chain})`);

      // One that is its owner's by now, and that nobody has told them of: at once.
      for (const how of ["turned off", "switched off"] as const) {
        const v = its();
        const one = await atItsLevel(v, "ann", asset, "stop-loss", 80);
        await look(v);
        v.market.down = true;
        if (how === "turned off") await turnsOff(v, "ann");
        else v.rights.on = false;
        await look(v);
        check(`${asset.chain}: ${how} meanwhile, its owner hears of it at the next look`, bellsOf(v, one).join() === "handed-back" && madeFor(v, one).length === 0, linesOf(v, one));
      }
    }
  });

  await scene("a slide that nobody heard of again, hours before its order fills by itself", async () => {
    // Its owner slid while it was theirs, closed the page, and traded nothing. For six
    // hours that trade is looked for, and each time there is none.
    for (const [kind, away, over] of [
      ["limit-buy", 100, {}],
      ["limit-sell", 100, { sizePct: 50 }],
      ["stop-loss", 100, { sizePct: 50 }],
    ] as const) {
      const level = { "limit-buy": 90, "limit-sell": 110, "stop-loss": 80 }[kind];
      for (const hours of [1, 7]) {
        const w = world();
        const id = await place(w, "ann", MEME, kind, level, over);
        await w.store.handTo("ann", [id], "signer", "notify", w.clock.now);
        goes(w, MEME, level);
        await look(w);
        await look(w);
        value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the slide");
        await looks(w, 12 * MIN);
        goes(w, MEME, away);
        await looks(w, 3 * MIN);
        check(`(${kind}: it was let go, and waits again with that noted)`, peek(w, id).status === "open" && peek(w, id).attention !== null, [peek(w, id).status, peek(w, id).attention]);
        await w.store.handTo("ann", [id], "notify", "signer", w.clock.now);
        await looks(w, hours * 60 * MIN);
        goes(w, MEME, level);
        await looks(w, MIN);
        check(`${kind}: ${hours} h later it fills by itself, as its owner was told`, peek(w, id).status === "filled" && landedFor(w, id).length === 1, [peek(w, id).status, peek(w, id).executor, linesOf(w, id)]);
        holds(w, `a slide that nobody heard of again (${kind}, ${hours} h)`);
      }
    }
  });

  await scene("one of its own tries that came to nothing, and what its owner then does by hand", async () => {
    // Its trade has a name: by that it is asked for, whatever else was sold meanwhile.
    for (const [asset, kind, there] of [
      [HOOD, "limit-sell", 111],
      [MEME, "limit-sell", 111],
      [HOOD, "stop-loss", 79],
    ] as const) {
      // It never lands, and its price is gone again; a minute later its owner sells some.
      const w = world();
      const id = await place(w, "ann", asset, kind, kind === "limit-sell" ? 110 : 80, { sizePct: 50 });
      w.chain.fate = () => ({ lands: null });
      goes(w, asset, there);
      while (madeFor(w, id).length === 0) await look(w);
      goes(w, asset, 100);
      await looks(w, MIN);
      sellsByHand(w, asset, 0.3);
      await looks(w, 9 * MIN);
      w.chain.fate = () => ({ lands: 500 });
      check(`(a ${kind} on ${asset.chain}: its try is over, and it waits for its price)`, peek(w, id).status === "open" && landedFor(w, id).length === 0, [peek(w, id).status, linesOf(w, id)]);
      await looks(w, 50 * MIN);
      const told = bellsOf(w, id).length;
      goes(w, asset, there);
      await looks(w, 5 * MIN);
      check(`a ${kind} on ${asset.chain}: what its owner sold by hand is not that try, and an hour later it fills by itself`, peek(w, id).status === "filled" && landedFor(w, id).length === 1 && peek(w, id).fillRef === landedFor(w, id)[0].ref && bellsOf(w, id).slice(told).join() === "filled", [peek(w, id).status, bellsOf(w, id), linesOf(w, id)]);
      holds(w, `its own try, and a sale by hand (${kind}, ${asset.chain})`);
    }
    // The other one of a pair: what the take profit tried says nothing against the stop,
    // whether that is known to have failed or its time was only over.
    for (const became of ["failed", "never landed"] as const) {
      const w = world();
      await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { tpPct: 50, slPct: -20 });
      await look(w);
      const [tp, stop] = ["take-profit", "stop-loss"].map((kind) => w.store.all().find((o) => o.parentId !== null && o.kind === kind)?.id as string);
      const brought = w.holds("ann", MEME);
      w.setTokens("ann", MEME, brought + 5_000);
      await looks(w, 5 * MIN);
      w.chain.fate = () => {
        if (became === "never landed") return { lands: null };
        goes(w, MEME, 0.14);
        return { lands: 500 };
      };
      goes(w, MEME, 0.151);
      while (madeFor(w, tp).length === 0) await look(w);
      goes(w, MEME, 0.13);
      await looks(w, 2 * MIN);
      check(`(the take profit's try ${became})`, madeFor(w, tp).length >= 1 && landedFor(w, tp).length === 0 && peek(w, tp).status !== "filling", [peek(w, tp).status, madeFor(w, tp).map((m) => m.end)]);
      sellsByHand(w, MEME, 0.3);
      w.chain.fate = () => ({ lands: 500 });
      await looks(w, 40 * MIN);
      goes(w, MEME, 0.078);
      await looks(w, 5 * MIN);
      check(`its take profit's try ${became}, and its owner sold some by hand: the stop sells what is its own, by itself`, peek(w, stop).status === "filled" && landedFor(w, stop).length === 1 && Math.abs(landedFor(w, stop)[0].pays - brought) < 1e-6 * brought && landedFor(w, tp).length === 0, [peek(w, stop).status, landedFor(w, stop).map((m) => m.pays), brought, linesOf(w, stop)]);
      holds(w, `a pair's other try, and a sale by hand (${became})`);
    }
  });

  await scene("one of its own tries that nobody could tell the end of", async () => {
    // Its time ends while nobody shows a trade, and the price leaves. As soon as it can be
    // asked for again, by its name, that is settled: hours later it fills by itself.
    for (const [asset, kind, level, size] of [
      [MEME, "limit-buy", 90, {}],
      [HOOD, "limit-buy", 90, {}],
      [MEME, "stop-loss", 80, { sizePct: 50 }],
      [MEME, "limit-sell", 110, { sizePct: 50 }],
    ] as const) {
      for (const hours of [0, 1, 7]) {
        const w = world();
        const id = await place(w, "ann", asset, kind, level, size);
        w.chain.fate = () => ({ lands: null });
        goes(w, asset, level);
        while (madeFor(w, id).length === 0) await look(w);
        w.chain.mute.proof = w.chain.mute.search = true;
        await looks(w, 3 * MIN);
        goes(w, asset, 100);
        await looks(w, 6 * MIN);
        check(`(a ${kind} on ${asset.chain}: it was let go with that noted)`, peek(w, id).status === "open" && peek(w, id).attention === "unconfirmed-attempt" && madeFor(w, id).length === 1, [peek(w, id).status, peek(w, id).attention]);
        w.chain.mute.proof = w.chain.mute.search = false;
        w.chain.fate = () => ({ lands: 500 });
        if (hours > 0) {
          await looks(w, 50 * MIN);
          check(`a ${kind} on ${asset.chain}: once it can be asked for again it is known that there is none, and nothing is noted any more`, peek(w, id).attention === null, peek(w, id).attention);
          await looks(w, hours * 60 * MIN - 50 * MIN);
        }
        const told = bellsOf(w, id).length;
        goes(w, asset, level);
        await looks(w, 3 * MIN);
        check(`a ${kind} on ${asset.chain}, ${hours} h later: it fills by itself, and its owner hears that it filled`, peek(w, id).status === "filled" && landedFor(w, id).length === 1 && bellsOf(w, id).slice(told).join() === "filled", [peek(w, id).status, bellsOf(w, id), linesOf(w, id)]);
        holds(w, `a try that nobody could tell the end of (${kind}, ${asset.chain}, ${hours} h)`);
      }
    }
    // ... and where it had landed after all, that is what fills it, with nothing on top.
    for (const kind of ["limit-buy", "limit-sell"] as const) {
      const w = world();
      const level = kind === "limit-buy" ? 90 : 110;
      const id = await place(w, "ann", MEME, kind, level);
      goes(w, MEME, level);
      w.chain.fate = () => ({ lands: null });
      while (madeFor(w, id).length === 0) await look(w);
      const [first] = madeFor(w, id);
      w.chain.mute.proof = w.chain.mute.search = true;
      while (peek(w, id).status === "filling") await look(w);
      // (The node that said it never will was behind: it had landed in its last moment.)
      first.landsAt = first.deadline;
      w.settle();
      goes(w, MEME, 100);
      await looks(w, 3 * MIN);
      check(`(a ${kind} landed, and nobody shows it: it was let go)`, peek(w, id).status === "open" && first.end === "landed", [peek(w, id).status, first.end]);
      w.chain.mute.proof = w.chain.mute.search = false;
      goes(w, MEME, level);
      await looks(w, MIN);
      check(`a ${kind} whose try had landed after all is filled by that, and trades no second time`, peek(w, id).status === "filled" && madeFor(w, id).length === 1 && peek(w, id).fillRef === madeFor(w, id)[0].ref, [peek(w, id).status, madeFor(w, id).length]);
      holds(w, `a try that had landed, and nobody showed it (${kind})`);
    }
    // ... unless its owner's page has named that very trade for another order of theirs,
    // which it filled. Then this one still has its own to make.
    const w = world();
    const other = await place(w, "ann", MEME, "take-profit", 110);
    await w.store.handTo("ann", [other], "signer", "notify", w.clock.now);
    const id = await atItsLevel(w, "ann", MEME, "limit-sell", 110);
    w.chain.fate = () => ({ lands: null });
    await look(w);
    const [first] = madeFor(w, id);
    w.chain.mute.proof = w.chain.mute.search = true;
    while (peek(w, id).status === "filling") await look(w);
    first.landsAt = first.deadline;
    w.settle();
    w.chain.mute.proof = w.chain.mute.search = false;
    const slide = value(await w.svc.beginFill("ann", other, { wallet: walletOf("ann", "solana") }), "the slide");
    const its = await w.store.move(other, { type: "fill", ref: first.ref, at: first.endAt as number, priceUsd: 110, tokensRaw: 1n, quoteRaw: 1n, tokens: first.pays, usd: first.brought, wallet: walletOf("ann", "solana") }, w.clock.now, { claimId: slide.claimId });
    w.chain.fate = () => ({ lands: 500 });
    await looks(w, 2 * MIN);
    check("a try whose trade fills another order is not waited for, nor taken for its own", its.ok && peek(w, id).status === "filled" && madeFor(w, id).length === 2 && peek(w, id).fillRef === madeFor(w, id)[1].ref, [its.ok, peek(w, id).status, peek(w, id).fillRef, linesOf(w, id)]);
  });

  await scene("whose trade that is, where Sigma's own are among those it could be of", async () => {
    /** Look after look until it has come to that, and no more than forty of them. */
    const until = async (w: World, there: () => boolean, by?: OrderService) => {
      for (let i = 0; i < 40 && !there(); i += 1) await look(w, SWEEP_EVERY_MS, by);
      if (!there()) throw new Error(`it never came to that: ${there.toString()}; ${show(w.store.all().map((o) => [o.id, o.kind, o.status, o.executor, linesOf(w, o.id).slice(-3)]))}`);
    };
    const nobodyShows = (w: World, is: boolean) => void (w.chain.mute.proof = w.chain.mute.search = is);
    /** Two buys of the same size, each with a take profit: the first one's is its
     *  owner's to slide, the second one's fills by itself. */
    const twoPlans = async (w: World) => {
      const its: string[] = [];
      for (let n = 0; n < 2; n += 1) {
        const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 50 });
        await until(w, () => peek(w, buy).status === "filled");
        its.push((w.store.all().find((o) => o.parentId === buy) as OrderRecord).id);
        goes(w, MEME, 100);
        w.clock.now += SOLD_BY_HAND_AFTER_MS;
      }
      await w.store.handTo("ann", [its[0]], "signer", "notify", w.clock.now);
      return its as [string, string];
    };
    const slides = async (w: World, id: string) => value(await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") }), "the slide");

    {
      // Sigma has taken its own up, and named nothing yet. Its owner sells as much by hand,
      // and slides on a sell of what is left beside it.
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 50 });
      await until(w, () => peek(w, buy).status === "filled");
      const own = (w.store.all().find((o) => o.parentId === buy) as OrderRecord).id;
      w.setTokens("ann", MEME, 3 * w.holds("ann", MEME));
      const rest = await place(w, "ann", MEME, "limit-sell", 130, { sizePct: 100 });
      await w.store.handTo("ann", [rest], "signer", "notify", w.clock.now);
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      goes(w, MEME, 136);
      let once = false;
      const s = w.server(async (name, when) => {
        if (once || name !== "trader.make" || when !== "before") return;
        once = true;
        check("(it is taken up, and nothing is named)", peek(w, own).status === "filling" && peek(w, own).fillReportedRef === null, peek(w, own).status);
        sellsByHand(w, MEME, 1 / 3);
        const slide = await slides(w, rest);
        check("a sell of the rest counts what is there without it", "tokens" in slide.plan.sizing && Math.abs((slide.plan.sizing.tokens as number) - w.holds("ann", MEME) / 2) < 1e-3, slide.plan.sizing);
      });
      await until(w, () => !isLive(peek(w, own).status), s.svc);
      check("what its owner sold by hand is not the trade that Sigma was about to make", once && peek(w, own).status === "filled" && peek(w, own).fillRef === landedFor(w, own)[0]?.ref, [once, peek(w, own).status, peek(w, own).fillRef]);
      holds(w, "taken up, and a sale by hand");
    }
    {
      // Nobody can tell the end of Sigma's try. Its owner sells as much by hand, and then
      // the stop beside it gets out.
      const w = world();
      const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
      await until(w, () => peek(w, buy).status === "filled");
      const [tp, stop] = ["take-profit", "stop-loss"].map((kind) => (w.store.all().find((o) => o.parentId === buy && o.kind === kind) as OrderRecord).id);
      w.setTokens("ann", MEME, 2 * w.holds("ann", MEME));
      w.clock.now += SOLD_BY_HAND_AFTER_MS;
      w.chain.fate = () => ({ lands: null });
      goes(w, MEME, 136);
      await until(w, () => madeFor(w, tp).length > 0);
      sellsByHand(w, MEME, 0.5);
      nobodyShows(w, true);
      await until(w, () => peek(w, tp).status !== "filling");
      w.chain.fate = () => ({ lands: 500 });
      goes(w, MEME, 71);
      await until(w, () => madeFor(w, stop).length > 0);
      nobodyShows(w, false);
      await looks(w, 5 * MIN);
      check("the stop has sold, and the take profit beside it is over: no sale by hand has filled it", peek(w, stop).status === "filled" && peek(w, tp).status === "cancelled" && peek(w, tp).fillRef === null && !bellsOf(w, tp).includes("filled"), [peek(w, stop).status, peek(w, tp).status, peek(w, tp).fillRef]);
      holds(w, "a try of a pair, a sale by hand, and the other one's sale");
    }
    for (const how of ["it is taken down", "its time is over"] as const) {
      // ... or its order ends: by its owner's word, or with its date.
      const w = world();
      const ends = w.clock.now + 15 * MIN;
      const id = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { expiresAt: new Date(ends).toISOString() });
      w.chain.fate = () => ({ lands: null });
      await until(w, () => madeFor(w, id).length > 0);
      buysByHand(w, MEME, 100);
      nobodyShows(w, true);
      await until(w, () => peek(w, id).status !== "filling");
      goes(w, MEME, 100);
      await looks(w, MIN);
      if (how === "its time is over") w.clock.now = ends + SEC;
      nobodyShows(w, false);
      if (how === "it is taken down") value(await w.svc.cancel("ann", id), "the cancel");
      await looks(w, 2 * MIN);
      check(`${how}: what its owner bought by hand has not filled it`, peek(w, id).status === (how === "it is taken down" ? "cancelled" : "expired") && peek(w, id).fillRef === null, [peek(w, id).status, peek(w, id).fillRef]);
      holds(w, `a try, a buy by hand, and ${how}`);
    }
    {
      // Whose slide the last one was cannot be read. Then nobody takes another trade for it,
      // and nothing is made on top of it.
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "limit-sell", 110);
      w.chain.fate = () => ({ lands: null });
      await until(w, () => madeFor(w, id).length > 0);
      sellsByHand(w, MEME, 0.5);
      nobodyShows(w, true);
      await until(w, () => peek(w, id).status !== "filling");
      nobodyShows(w, false);
      const s = w.server(async (name, when) => {
        if (name === "tries.of" && when === "before") throw lost();
      });
      const r = await s.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") });
      check("whose slide that was cannot be read: a new one waits, and a sale by hand fills nothing", !r.ok && r.refusal.code === "BUSY" && peek(w, id).status === "triggered" && peek(w, id).fillRef === null, [r.ok ? "accepted" : r.refusal.code, peek(w, id).status]);
      w.chain.fate = () => ({ lands: 500 });
      await looks(w, 5 * MIN);
      check("... and once it can be, Sigma makes its own", peek(w, id).status === "filled" && landedFor(w, id).length === 1, [peek(w, id).status, linesOf(w, id)]);
      holds(w, "whose slide that was cannot be read");
    }
    {
      // A node that is behind says that it is not there, and then nobody answers. For as
      // long as it can still turn up, nothing is made on top of it.
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "limit-buy", 90);
      w.chain.fate = () => ({ lands: null });
      await until(w, () => madeFor(w, id).length > 0);
      const [first] = madeFor(w, id);
      nobodyShows(w, true);
      await until(w, () => peek(w, id).status !== "filling");
      first.landsAt = first.deadline;
      w.settle();
      w.chain.lag = 24 * 60 * MIN;
      goes(w, MEME, 100);
      nobodyShows(w, false);
      const since = w.clock.now;
      await until(w, () => (peek(w, id).fillSearchedAt ?? 0) > since);
      check("(it had landed, and the first look says that it is not there)", first.end === "landed" && w.clock.now - (peek(w, id).fillEndedAt as number) < 3 * MIN, [first.end, w.clock.now - (peek(w, id).fillEndedAt as number)]);
      nobodyShows(w, true);
      w.chain.fate = () => ({ lands: 500 });
      goes(w, MEME, 90);
      await looks(w, MIN);
      check("one node was behind and the next is out: that one may still turn up, and nothing is made on top of it", madeFor(w, id).length === 1, [peek(w, id).status, madeFor(w, id).map((m) => m.end)]);
      w.chain.lag = 0;
      nobodyShows(w, false);
      await looks(w, 3 * MIN);
      check("... and as it is shown it fills it", peek(w, id).status === "filled" && peek(w, id).fillRef === first.ref && landedFor(w, id).length === 1, [peek(w, id).status, peek(w, id).fillRef]);
      holds(w, "one node behind, and the next one out");
    }
    {
      // Its owner slides on the first one and trades nothing. Sigma's own trade of the
      // other, of the same size and in the same minute, is not the first one's.
      const w = world();
      const [theirs, own] = await twoPlans(w);
      const s = w.server(async (name, when) => {
        if (name === "trader.make" && when === "before" && peek(w, theirs).status === "triggered") await slides(w, theirs);
      });
      w.chain.fate = () => ({ lands: null });
      goes(w, MEME, 136);
      await until(w, () => madeFor(w, own).length > 0, s.svc);
      nobodyShows(w, true);
      check("(both are under way, and Sigma's has gone out)", peek(w, theirs).status === "filling" && madeFor(w, own).length === 1, [peek(w, theirs).status, peek(w, own).status, linesOf(w, theirs)]);
      await until(w, () => peek(w, own).status !== "filling");
      const [first] = madeFor(w, own);
      first.landsAt = first.deadline;
      w.settle();
      goes(w, MEME, 100);
      await until(w, () => peek(w, own).status === "open");
      nobodyShows(w, false);
      await looks(w, 6 * MIN);
      check("Sigma's own trade fills the order that it was made for, and not the one beside it", peek(w, own).status === "filled" && peek(w, own).fillRef === madeFor(w, own)[0].ref && peek(w, theirs).status !== "filled", [peek(w, own).status, peek(w, own).fillRef, peek(w, theirs).status, peek(w, theirs).fillRef]);
      holds(w, "Sigma's own trade beside a slide of its owner's");
    }
    {
      // The other way about: its owner's trade, which nobody named, beside one of Sigma's
      // own that came to nothing.
      const w = world();
      const [theirs, own] = await twoPlans(w);
      const before = w.holds("ann", MEME);
      w.chain.trouble = () => ({ cannot: "later", why: "no answer" });
      goes(w, MEME, 136);
      await until(w, () => peek(w, own).fillAttempts > 0 && peek(w, theirs).status === "triggered");
      const slide = await slides(w, theirs);
      const sold = "tokens" in slide.plan.sizing ? (slide.plan.sizing.tokens as number) : 0;
      w.byBrowser(peek(w, theirs), 0, sold, SEC);
      goes(w, MEME, 100);
      await looks(w, 45 * SEC);
      check("(Sigma's own came to nothing, in the same minute)", peek(w, own).fillAttempts === 1 && (w.record.get(own) as Try).settled, [peek(w, own).fillAttempts, w.record.get(own)]);
      check("what its owner traded fills theirs at once: Sigma's own beside it is known to have traded nothing", peek(w, theirs).status === "filled" && isLive(peek(w, own).status) && Math.abs(w.holds("ann", MEME) - (before - sold)) < 1e-3, [peek(w, theirs).status, peek(w, own).status]);
      holds(w, "its owner's trade beside a try of Sigma's own");
    }
    {
      // The chain's record is out for seven hours. What a search does not reach back to any
      // more is still asked for by its name, whoever slides.
      const w = world();
      const id = await atItsLevel(w, "ann", MEME, "limit-buy", 90);
      w.chain.fate = () => ({ lands: null });
      await until(w, () => madeFor(w, id).length > 0);
      nobodyShows(w, true);
      await until(w, () => peek(w, id).status !== "filling");
      const [first] = madeFor(w, id);
      first.landsAt = first.deadline;
      await looks(w, 10 * MIN);
      w.clock.now += 7 * 60 * MIN;
      await looks(w, MIN);
      const r = await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") });
      check("seven hours without a record: nobody buys on top of it, its owner neither", !r.ok && r.refusal.code === "BUSY" && madeFor(w, id).length === 1, [r.ok ? "accepted" : r.refusal.code, peek(w, id).status, madeFor(w, id).length]);
      nobodyShows(w, false);
      const again = await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") });
      check("... and once there is one again it is filled by the first", !again.ok && peek(w, id).status === "filled" && peek(w, id).fillRef === first.ref, [again.ok ? "accepted" : again.refusal.code, peek(w, id).status]);
      holds(w, "seven hours without a record");
    }
  });

  await scene("a small market, and a sell beside a plan of its owner's", async () => {
    // To sell all that the wallet holds would bring less than its price; to sell what is
    // its own to sell would not. That is what a price is asked for, before anything is
    // written down.
    const IN_THE_POOL = 10_000;
    const small = (w: World) => (ask: TradeAsk): Cannot | null => {
      if (ask.worstUsd === null || ORDER_SIDE[ask.order.kind] === "buy") return null;
      const [held, price] = [w.holds("ann", MEME), w.market.usd.get(assetKey(MEME)) as number];
      const wants = "pct" in ask.sizing ? (held * ask.sizing.pct) / 100 : "tokens" in ask.sizing ? (ask.sizing.tokens as number) : ask.sizing.usd / price;
      const n = Math.min(held, wants);
      return price * (IN_THE_POOL / (IN_THE_POOL + n)) < ask.worstUsd ? { cannot: "price", why: "it would bring less" } : null;
    };
    for (const [kind, over] of [
      ["take-profit", {}],
      ["limit-sell", { sizePct: 100 }],
      ["limit-sell", { sizePct: undefined, sizeUsd: 15 }],
    ] as const) {
      const w = world();
      await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { tpPct: 400, slPct: -90 });
      await look(w);
      w.clock.now += 10 * MIN;
      const planned = w.holds("ann", MEME);
      w.setTokens("ann", MEME, planned + 100);
      const id = await place(w, "ann", MEME, kind, 0.15, over);
      w.chain.offerTrouble = small(w);
      goes(w, MEME, 0.151);
      await looks(w, MIN);
      const o = peek(w, id);
      const leaves = "sizeUsd" in over ? 100 - over.sizeUsd / 0.151 : 0;
      check(`${kind} ${JSON.stringify(over)}: what is its own is sold, at its price`, o.status === "filled" && Math.abs(w.holds("ann", MEME) - planned - leaves) < 1e-3 && bellsOf(w, id).join() === "filled", [o.status, w.holds("ann", MEME), planned, linesOf(w, id)]);
      check(`... and it was taken up once`, movesOf(w, id).filter((m) => m === "claim").length === 1, movesOf(w, id));
      holds(w, `a sell beside a plan (${kind})`);
    }
    // Where nothing is its own there, it is its owner's, and nothing is written of a try.
    const w = world();
    await atItsLevel(w, "ann", MEME, "limit-buy", 0.1, { tpPct: 400, slPct: -90 });
    await look(w);
    w.clock.now += 10 * MIN;
    const planned = w.holds("ann", MEME);
    w.setTokens("ann", MEME, planned + 100);
    const id = await place(w, "ann", MEME, "take-profit", 0.15);
    w.setTokens("ann", MEME, planned);
    w.chain.offerTrouble = small(w);
    goes(w, MEME, 0.151);
    await looks(w, MIN);
    check("nothing left there but the plan's: its owner is told, and nothing was taken up", peek(w, id).status === "triggered" && peek(w, id).executor === "handed" && bellsOf(w, id).length === 1 && !movesOf(w, id).includes("claim") && w.holds("ann", MEME) === planned, [peek(w, id).status, movesOf(w, id), linesOf(w, id)]);

    // Its owner slid on it once, for the few that were its own then. Since then the plan is
    // over, and all that is there is its to sell: a price is asked for that.
    const v = world();
    const buy = await atItsLevel(v, "ann", MEME, "limit-buy", 0.1, { tpPct: 400, slPct: -90 });
    await look(v);
    v.clock.now += 10 * MIN;
    v.setTokens("ann", MEME, v.holds("ann", MEME) + 100);
    const tp = await place(v, "ann", MEME, "take-profit", 0.15);
    v.chain.trouble = () => ({ cannot: "later", why: "no answer" });
    goes(v, MEME, 0.151);
    await looks(v, 6 * MIN);
    const slide = value(await v.svc.beginFill("ann", tp, { wallet: walletOf("ann", "solana") }), "the slide");
    value(await v.svc.reportFill("ann", tp, { claimId: slide.claimId, outcome: "nothing-sent" }), "the report");
    value(await v.svc.putAway("ann", buy), "putting the buy away");
    check("(it remembers the few that it was for)", peek(v, tp).fillTokens !== null && Math.abs((peek(v, tp).fillTokens as number) - 100) < 1e-3, peek(v, tp).fillTokens);
    Object.assign(v.chain, { trouble: null, offerTrouble: small(v) });
    const was = movesOf(v, tp).length;
    await looks(v, 10 * MIN);
    check("a price is asked for what it would sell today, and nothing is taken up that cannot be had", peek(v, tp).status === "triggered" && movesOf(v, tp).slice(was).every((m) => m !== "claim"), movesOf(v, tp).slice(was));
  });

  await scene("an order with an end date", async () => {
    const w = world();
    const id = await place(w, "ann", MEME, "limit-buy", 90, { expiresAt: new Date(w.clock.now + 10 * MIN).toISOString() });
    w.market.impact = 0.05;
    goes(w, MEME, 90);
    await looks(w, 12 * MIN);
    w.market.impact = 0;
    await looks(w, MIN);
    check("it ends as any order does, and buys nothing after", peek(w, id).status === "expired" && w.chain.made.length === 0, linesOf(w, id));
    holds(w, "an order that ended");
  });
}

// ─────────────────────────── cut in at every step ───────────────────────────

type Cut = "killed" | "an error before" | "an error after" | "taken down" | "another server" | "switched off" | "its owner turns it off" | "the owner slides" | "the exits' buy is put away";

/** The look that trades, with one thing happening at its `k`-th step. How many
 *  steps there were. */
async function cutAt(kind: OrderKind | "exit", cut: Cut | null, k: number, name: string): Promise<number> {
  const w = world();
  let id: string;
  if (kind === "exit") {
    const buy = await atItsLevel(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    await look(w);
    id = (w.store.all().find((x) => x.parentId === buy && x.kind === "stop-loss") as OrderRecord).id;
    w.clock.now += SOLD_BY_HAND_AFTER_MS;
    goes(w, MEME, 70);
    await look(w);
  } else {
    id = await atItsLevel(w, "ann", MEME, kind, { "limit-buy": 90, "limit-sell": 110, "take-profit": 120, "stop-loss": 80 }[kind]);
  }
  let steps = 0;
  let down: Result<unknown> | null = null;
  let slid: Result<{ claimId: string }> | null = null;
  let namedThen = false;
  const server = w.server(async (_name, when) => {
    const at = steps++;
    if (at !== k || cut === null) return;
    switch (cut) {
      case "killed":
        return server.kill();
      case "an error before":
      case "an error after":
        if ((when === "before") === (cut === "an error before")) throw lost();
        return;
      case "taken down":
        down = await w.svc.cancel("ann", id);
        return;
      case "another server":
        await w.sweep(w.server().svc);
        return;
      case "switched off":
        w.rights.on = false;
        return;
      case "the owner slides":
        slid = await w.svc.beginFill("ann", id, { wallet: walletOf("ann", "solana") });
        return;
      case "its owner turns it off":
        namedThen = peek(w, id).fillReportedRef !== null || peek(w, id).fillRef !== null;
        await turnsOff(w, "ann");
        return;
      case "the exits' buy is put away":
        namedThen = peek(w, id).fillReportedRef !== null || peek(w, id).fillRef !== null;
        await w.svc.putAway("ann", peek(w, id).parentId as string);
        return;
    }
  });
  w.clock.now += SWEEP_EVERY_MS;
  // (A look whose first reads fail is no look: it says so, and the next one is.)
  await server.run(w.sweep(server.svc)).catch((e) => {
    if ((e as Error).message !== LOST) throw e;
  });
  const made = steps;
  // A slide of its owner's that came in between is given up again.
  const slide = slid as Result<{ claimId: string }> | null;
  if (slide?.ok) await w.svc.reportFill("ann", id, { claimId: slide.value.claimId, outcome: "nothing-sent" });
  const wasDown = down as Result<unknown> | null;
  if (cut === "switched off") w.rights.on = true;
  await looks(w, 4 * MIN);
  const o = peek(w, id);
  const landed = landedFor(w, id).length;
  if (cut === "taken down" && wasDown !== null) {
    check(`${name}: taken down with nothing sent, or told that it is trading and filled once`, wasDown.ok ? o.status === "cancelled" && landed === 0 : o.status === "filled" && landed === 1, [wasDown.ok, o.status, landed]);
  } else if (cut === "its owner turns it off") {
    check(
      `${name}: nothing is sent and they are told once that it is ready, or, where its trade was named by then, filled once`,
      namedThen ? o.status === "filled" && landed === 1 : o.status === "triggered" && madeFor(w, id).every((m) => m.firstSentAt === null) && bellsOf(w, id).length === 1,
      [namedThen, o.status, landed, linesOf(w, id)]
    );
  } else if (cut === "the exits' buy is put away") {
    check(`${name}: over with nothing sold, or, where its trade was made by then, sold once`, namedThen ? o.status === "filled" && landed === 1 : !isLive(o.status) && landed === 0, [namedThen, o.status, o.closeReason, landed]);
  } else {
    check(`${name}: filled in the end, once`, o.status === "filled" && landed === 1, [o.status, linesOf(w, id), madeFor(w, id).map((m) => [m.ref, m.end])]);
  }
  // Nobody hears of anything but the end of it.
  if (cut === "killed" || cut === "an error before" || cut === "an error after" || cut === "another server") check(`${name}: one bell`, eq(bellsOf(w, id), ["filled"]), bellsOf(w, id));
  holds(w, name);
  return made;
}

async function everyStep() {
  const CUTS: Cut[] = ["killed", "an error before", "an error after", "taken down", "another server", "switched off", "its owner turns it off", "the owner slides"];
  let ran = 0;
  for (const kind of ["limit-buy", "stop-loss", "exit"] as const) {
    let steps = 0;
    await scene(`(${kind}: how many steps there are)`, async () => {
      steps = await cutAt(kind, null, -1, `a ${kind}, with nothing cut in`);
    });
    check(`a look that trades a ${kind} makes some tens of calls`, steps > 20 && steps < 200, steps);
    for (const cut of kind === "exit" ? [...CUTS, "the exits' buy is put away" as const] : CUTS) {
      for (let k = 0; k < steps; k += 1) {
        ran += 1;
        await scene(`a ${kind}, ${cut} at step ${k}`, async () => void (await cutAt(kind, cut, k, `a ${kind}, ${cut} at step ${k}`)));
      }
    }
  }
  check(`(moments that something was cut in at: ${ran})`, ran > 500, ran);
}

// ─────────────────────────── stories nobody chose ───────────────────────────

/** A small generator of numbers, the same for the same seed on any machine. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** Several servers' looks and their owners' taps at the same time, each call
 *  taking its own while and answering in any order; prices that move, nodes that
 *  go down, servers that are killed, trades that land late or never. */
async function story(seed: number, tell = false): Promise<Set<string>> {
  const rnd = rng(seed);
  /** (Where the chain's own coin goes: with numbers of its own.) */
  const coin = rng(seed ^ 0x5bd1e995);
  const w = world(rnd);
  const chance = (p: number) => rnd() < p;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)];
  const between = (a: number, b: number) => a + rnd() * (b - a);
  const met = new Set<string>();
  const say = (...what: unknown[]) => void (tell && console.log(`${((w.clock.now - T0) / 1000).toFixed(1).padStart(8)}s`, ...what));

  // ── who runs when ──
  const queue: { at: number; go: () => void }[] = [];
  const wait = (ms: number) => new Promise<void>((resolve) => queue.push({ at: w.clock.now + ms, go: resolve }));
  let quiet = false;
  const calm = () => quiet;
  const flow = { errors: 0.004, kills: 0.001 };
  let running = 0;
  const failures: string[] = [];
  function start(name: string, run: () => Promise<unknown>): void {
    running += 1;
    run()
      .catch((e) => {
        if ((e as Error).message !== LOST) failures.push(`${name}: ${(e as Error).stack}`);
      })
      .finally(() => {
        running -= 1;
      });
  }
  async function until(done: () => boolean): Promise<void> {
    for (let i = 0; i < 200_000 && !done(); i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      if (done()) return;
      if (queue.length === 0) continue;
      let due = queue.filter((q) => q.at <= w.clock.now);
      if (due.length === 0) {
        w.clock.now = Math.min(...queue.map((q) => q.at));
        due = queue.filter((q) => q.at <= w.clock.now);
      }
      const next = pick(due);
      queue.splice(queue.indexOf(next), 1);
      next.go();
    }
    if (!done()) throw new Error("the story never came to its end");
  }

  function aServer() {
    let s: ReturnType<World["server"]>;
    // eslint-disable-next-line prefer-const
    s = w.server(async (_name, when) => {
      await wait(chance(0.05) && !calm() ? between(500, 9_000) : between(0, 120));
      if (calm()) return;
      if (chance(flow.kills)) {
        met.add("a server was killed");
        s.kill();
        return;
      }
      if (chance(flow.errors)) {
        met.add(`a call failed ${when === "before" ? "before it was made" : "after it was made"}`);
        throw lost();
      }
    });
    return s;
  }

  w.chain.fate = () => {
    if (calm()) return { lands: between(300, 3_000) };
    const r = rnd();
    if (r < 0.55) return { lands: between(300, 3_000) };
    if (r < 0.75) return { lands: between(3_000, 58_000) };
    if (r < 0.88) return { lands: null };
    return { lands: between(300, 3_000), lost: true };
  };
  w.chain.trouble = () => {
    if (calm() || chance(0.85)) return null;
    return pick<Cannot>([
      { cannot: "price", why: "the market moved" },
      { cannot: "price", why: "the market moved" },
      { cannot: "later", why: "429" },
      { cannot: "permit", why: "the coin is on another market" },
      { cannot: "refused", why: "policy_violation" },
    ]);
  };
  w.rights.finds = () => {
    const found = pick(["stands", "gone", "later"] as const);
    met.add(`Privy did not sign: ${found}`);
    return found;
  };

  w.chain.lag = pick([0, 0, 1_500, 9_000]);
  const users = ["ann", "bob"];
  const assets = pick([ASSETS, [MEME], [MEME, HOOD]]);
  const front = w.server();
  const orders: string[] = [];
  for (const u of users) for (const a of assets) if (chance(0.7)) w.setTokens(u, a, between(5, 50));
  w.purse("ann", "solana").usd = between(50, 600);

  const minutes = Math.floor(between(4, 14));
  const end = T0 + minutes * MIN;
  let nextLook = w.clock.now + between(0, SWEEP_EVERY_MS);
  let nextTap = w.clock.now + between(0, 20_000);
  let nextMove = w.clock.now + between(0, 10_000);

  /** A look, and now and then a second one beside it: a lease that was lost. */
  const aLook = () => {
    const s = aServer();
    start("a look", () => s.run(w.sweep(s.svc)));
  };
  const aTap = () => {
    const user = pick(users);
    const r = rnd();
    const own = w.store.all().filter((o) => o.userId === user);
    if (r < 0.5 || own.length === 0) {
      const asset = pick(assets);
      const kind = pick<OrderKind>(["limit-buy", "limit-buy", "limit-sell", "take-profit", "stop-loss", "stop-loss"]);
      if (ORDER_SIDE[kind] === "sell" && w.holds(user, asset) <= 0) return;
      const price = w.priceOf(asset);
      const above = kind === "limit-sell" || kind === "take-profit";
      const level = price * (above ? between(1.01, 1.15) : between(0.85, 0.99));
      const carries = kind === "limit-buy" && chance(0.7) ? { ...(chance(0.8) ? { tpPct: between(5, 30) } : {}), ...(chance(0.8) ? { slPct: -between(5, 30) } : {}) } : {};
      start("a placement", async () => {
        try {
          const id = await place(w, user, asset, kind, level, { ...carries, ...(kind === "limit-buy" ? { sizeUsd: between(20, 200) } : {}) }, front.svc);
          orders.push(id);
          say(user, "places", kind, "at", level.toFixed(2), id);
        } catch (e) {
          if (!/was refused/.test((e as Error).message)) throw e;
        }
      });
    } else if (r < 0.65) {
      const o = pick(own);
      start("a cancel", async () => {
        const out = await front.svc.cancel(user, o.id);
        say(user, "takes down", o.id, out.ok ? "" : `refused: ${out.refusal.code}`);
        met.add(out.ok ? "an order was taken down" : "a cancel was refused");
      });
    } else if (r < 0.75) {
      const ready = own.filter((o) => o.status === "triggered");
      if (ready.length === 0) return;
      const o = pick(ready);
      start("a slide", async () => {
        const slide = await front.svc.beginFill(user, o.id, { wallet: walletOf(user, o.chain) });
        say(user, "slides on", o.id, slide.ok ? "" : `refused: ${slide.refusal.code}`);
        if (!slide.ok) return;
        met.add("an owner slid");
        await wait(between(200, 6_000));
        await front.svc.reportFill(user, o.id, { claimId: slide.value.claimId, outcome: "nothing-sent" });
      });
    } else if (r < 0.85) {
      const asset = pick(assets);
      const held = w.holds(user, asset);
      if (held <= 0) return;
      const share = pick([0.3, 0.8, 1]);
      w.setTokens(user, asset, held * (1 - share));
      w.chain.byHand.push({ ref: `sig:hand-${w.chain.byHand.length}`, user, asset, side: "sell", at: w.clock.now, size: { usd: null, tokens: held * share, shareSold: share, shareLeft: 1 - share } });
      say(user, "sells by hand", share, "of", asset.address.slice(0, 4));
      met.add("a sale by hand");
    } else if (r < 0.9) {
      w.rights.on = !w.rights.on;
      say("the switch is", w.rights.on ? "on" : "off");
      met.add("the switch was turned");
    } else if (r < 0.94) {
      const o = pick(own);
      if (chance(0.5)) w.rights.given.delete(grantedTo(o));
      else allow(w, grantedTo(o));
    } else if (r < 0.96) {
      start("turning it off", () => turnsOff(w, user));
      say(user, "turns it off");
      met.add("an owner turned it off");
    } else if (r < 0.98) {
      const which = pick(["chain", "market"] as const);
      w[which].down = !w[which].down;
      say("the", which, "is", w[which].down ? "down" : "up");
      met.add(`the ${which} was down`);
    } else {
      const which = pick(["proof", "search", "lands"] as const);
      w.chain.mute[which] = !w.chain.mute[which];
      say("nobody answers:", which, w.chain.mute[which] ? "any more" : "no longer so");
      met.add(`one question was not answered: ${which}`);
    }
  };

  let ticking = true;
  start("the hours", async () => {
    while (w.clock.now < end) {
      const at = Math.min(nextLook, nextTap, nextMove);
      await wait(Math.max(1, at - w.clock.now));
      if (w.clock.now >= nextMove) {
        const a = pick(assets);
        goes(w, a, Math.max(1, w.priceOf(a) * between(0.88, 1.13)));
        if (chance(0.2)) w.market.impact = pick([0, 0, 0.01, 0.05, 0.2]);
        if (coin() < 0.3) w.market.coinUsd *= 0.93 + coin() * 0.15;
        nextMove = w.clock.now + between(1_000, 25_000);
      }
      if (w.clock.now >= nextTap) {
        aTap();
        nextTap = w.clock.now + between(500, 25_000);
      }
      if (w.clock.now >= nextLook) {
        aLook();
        if (chance(0.15)) {
          aLook();
          met.add("two looks at once");
        }
        nextLook = w.clock.now + SWEEP_EVERY_MS;
      }
      if (w.wrong.length > 0) break;
    }
    ticking = false;
  });
  await until(() => !ticking);

  // ── and then nothing more goes wrong ──
  quiet = true;
  w.chain.down = w.market.down = false;
  w.chain.mute = { proof: false, search: false, lands: false, purse: false };
  w.market.impact = 0;
  w.rights.on = true;
  for (const o of w.store.all()) if (isLive(o.status)) allow(w, grantedTo(o));
  await until(() => running === 0);
  for (let i = 0; i < 40; i += 1) {
    w.clock.now += SWEEP_EVERY_MS;
    let done = false;
    const s = aServer();
    start("a last look", async () => {
      await w.sweep(s.svc);
      done = true;
    });
    await until(() => done || running === 0);
  }

  const name = `the story of seed ${seed}`;
  check(`${name}: nothing broke`, failures.length === 0, failures[0] ?? "");
  holds(w, name);
  const flying = w.store.all().filter((o) => o.status === "filling");
  check(`${name}: no order is left in the middle`, flying.length === 0, flying.map((o) => [o.id, o.fillClaimId, o.fillReportedRef]));
  // At its level with nothing in its way, it has filled; or its owner was told.
  const stuck = w.store.all().filter((o) => o.status === "triggered" && !wasTold(o));
  const still = stuck.filter((o) => {
    const price = w.priceOf(o);
    return o.kind === "limit-buy" || o.kind === "stop-loss" ? price <= o.levelUsd : price >= o.levelUsd;
  });
  check(`${name}: nothing that could fill still stands there with nobody told`, still.length === 0, still.map((o) => [o.id, o.kind, o.levelUsd, w.priceOf(o), w.record.get(o.id)]));
  if (tell) for (const o of w.store.all()) console.log(o.id, o.userId, o.kind, o.status, o.executor, linesOf(w, o.id).join(" "));

  for (const o of w.store.all()) {
    const mine = madeFor(w, o.id);
    if (o.status === "filled") met.add(`a ${o.kind} filled by itself${o.parentId ? ", of a buy" : ""}`);
    if (mine.filter((m) => m.firstSentAt !== null).length > 1) met.add("a trade that did not go through, and another");
    if (mine.some((m) => m.firstSentAt === null)) met.add("a trade that was made and never sent");
    if (o.executor === "handed") met.add("an order that was handed back");
    if (o.executor === "notify") met.add("an order with no permission");
    if (mine.some((m) => m.end === "failed")) met.add("a trade that failed on its chain");
    if (o.kind === "limit-buy" && mine.some((m) => m.end === "landed" && m.pays < (o.sizeUsd as number) * 0.999)) met.add("a buy with a coin that had fallen");
  }
  return met;
}

async function stories() {
  const runs = Math.max(1, Math.floor(Number(process.env.HAND_RUNS ?? "1") * 250));
  const met = new Map<string, number>();
  for (let i = 0; i < runs && fail < 20; i += 1) {
    const seed = 1 + i * 7919;
    try {
      for (const m of await story(seed)) met.set(m, (met.get(m) ?? 0) + 1);
    } catch (e) {
      check(`the story of seed ${seed} came to its end`, false, (e as Error).stack ?? "");
    }
  }
  const MUST = [
    ...(["limit-buy", "limit-sell", "take-profit", "stop-loss"] as const).map((k) => `a ${k} filled by itself`),
    ...(["take-profit", "stop-loss"] as const).map((k) => `a ${k} filled by itself, of a buy`),
    ...["a server was killed", "a call failed before it was made", "a call failed after it was made", "two looks at once", "an order was taken down", "a cancel was refused", "an owner slid", "a sale by hand", "the switch was turned", "an owner turned it off", "the chain was down", "the market was down"],
    ...["Privy did not sign: stands", "Privy did not sign: gone", "Privy did not sign: later", "one question was not answered: proof", "one question was not answered: search", "one question was not answered: lands"],
    ...["a trade that did not go through, and another", "a trade that was made and never sent", "an order that was handed back", "an order with no permission", "a trade that failed on its chain", "a buy with a coin that had fallen"],
  ];
  if (fail === 0) check(`the ${runs} stories between them came through everything there is`, MUST.every((m) => met.has(m)), MUST.filter((m) => !met.has(m)).join("; "));
}

async function main() {
  const only = Number(process.argv[2]);
  if (Number.isInteger(only) && only > 0) await story(only, true);
  else {
    decisions();
    await scenes();
    await everyStep();
    await stories();
    check("Sigma's own claims are told from a browser's", isOwnClaim({ fillClaimId: `${OWN_CLAIM}x` }) && !isOwnClaim({ fillClaimId: "x" }));
  }
  finished = true;
  console.log(`hand: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

void main();
