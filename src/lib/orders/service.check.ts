// Self-check for the service (service.ts): placing, watching, filling and
// every race between them, run over the store kept in memory.
// Run:
//   npx tsx src/lib/orders/service.check.ts            every scenario, then the seeded runs
//   npx tsx src/lib/orders/service.check.ts 1234       the same, with one seeded run of each kind: seed 1234
//   ORDER_RUNS=20 npx tsx src/lib/orders/service.check.ts   ... with twenty times as many seeded runs
// Pure: no network, no database, no file written. Every chain, price and proof
// here is a script in this file, and time is a clock moved by hand.
//
// What is under test is the service and, behind it, the contract of a store
// (ports.ts) as memoryStore.ts keeps it: the database store has to answer the
// same way, so the first section asks the store itself.
//
// The scenes named "audit" are what an independent audit of 2026-12-23 (and
// the reading that followed it) proved against earlier versions of the
// service: each one is the scenario that went wrong, asserting what happens
// now. The seeded runs at the end are not scenarios. They are thousands of
// steps nobody chose, with the rules that must hold whatever happens asserted
// after every one of them.
import { isDeepStrictEqual } from "node:util";
import {
  CONFIRM_AFTER_MS,
  CONFIRM_WITHIN_MS,
  FILL_CHECK_EVERY_MS,
  FILL_CLAIM_TTL_MS,
  FILL_DISCOVER_EVERY_MS,
  FILL_DISCOVER_SKEW_MS,
  FILL_OTHER_WITHIN_MS,
  FILL_EVIDENCE_SKEW_MS,
  FILL_EVIDENCE_WINDOW_MS,
  FILL_LANDING_MS,
  FILL_LONGEST_MS,
  FILL_SETTLING_CAP_MS,
  FILL_SHOWN_WITHIN_MS,
  FILL_UNKNOWN_CAP_MS,
  FOUND_BUY_MAX_RATIO,
  FOUND_BUY_MIN_RATIO,
  FOUND_TRADE_MAX_RATIO,
  FOUND_TRADE_MIN_RATIO,
  JUDGE_BUDGET_MS,
  JUDGE_LEAST_MS,
  LAST_LOOK_BEFORE_MS,
  MAX_CLOCK_SKEW_MS,
  MAX_LIMIT_ORDERS_PER_ASSET,
  MAX_LIVE_ORDERS_PER_USER,
  MAX_PRICE_AGE_MS,
  MAX_SLIDES_IN_FLIGHT,
  MAX_TRIGGERS_PER_ORDER,
  MIN_STOCK_ORDER_USD,
  NUDGES_AT_ONCE,
  ORDER_SLIPPAGE_BPS,
  PLACE_ANSWER_WITHIN_MS,
  PRIOR_SLIDE_SEARCH_MS,
  PRIOR_SLIDE_WAIT_MS,
  REARM_AFTER_MS,
  REARM_BAND_FRACTION,
  RENOTIFY_AFTER_MS,
  SEARCHES_PER_MINUTE,
  SETTLES_PER_ACCOUNT,
  SOLD_BY_HAND_AFTER_MS,
  SETTLE_BUDGET_MS,
  SETTLE_ROOM_MS,
  STOCK_CONFIRM_AFTER_MS,
  SWEEP_EVERY_MS,
  SWEEP_MAX_ORDERS,
  SWEEP_PAGE,
  LIMIT_ORDER_LASTS_MS,
} from "./constants";
import { BUY_IS_OPEN, CHANGED_BEFORE, EXIT_COPY, FUNDS_COPY, LEVEL_LEFT_WAITING, SLIDE_CHECKING, SLIDE_PAUSED, SLIDE_TOO_MANY, WALLET_NOT_YOURS, refusal } from "./copy";
import { orderExecutor } from "./executor";
import { countOf } from "./exits";
import { tokensOf, tokensToSell } from "./fill";
import { MOVES, MOVE_EVENT, type MoveInput, type MoveName } from "./machine";
import { createMemoryOrderStore, type MemoryMethod, type MemoryOrderStore } from "./memoryStore";
import type {
  AssetResolver,
  EvidenceOrder,
  EvidenceResult,
  FillEvidence,
  MoveGuard,
  NetworkScope,
  NewOrder,
  OrderStore,
  OrderSwitches,
  PriceReader,
  PurseReader,
  ResolvedAsset,
} from "./ports";
import { MIN_EXPIRY_AHEAD_MS } from "./rules";
import { firstTaken } from "./server/evidenceMatch";
import { createOrderService, type BegunFill, type OrderService, type PlacedOrder, type Result, type SweepResult } from "./service";
import {
  ORDER_KINDS,
  ORDER_SIDE,
  ORDER_WAITS_ABOVE,
  assetKey,
  isLive,
  type OrderAsset,
  type OrderKind,
  type OrderRecord,
  type OrderRefusalCode,
  type OrderSide,
  type OrderStatus,
  type PriceGap,
  type PriceRead,
  type SpotOrderView,
  type TradeSize,
} from "./types";
import { chartOrders, toView } from "./view";

let pass = 0;
let fail = 0;
/** A scene that waits for something that never comes would end this file in the
 *  middle, with nothing said and no error. */
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, detail = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}
/** One scenario. If it stops half way (a step it needed did not happen) that
 *  is one failure with its reason, and the scenarios after it still run. */
async function scene(name: string, run: () => Promise<void>) {
  try {
    await run();
  } catch (e) {
    fail += 1;
    console.error(`FAIL ${name}: the scenario stopped: ${(e as Error).message}`);
  }
}

const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
/** Did this call reject? With what? (A store that drops a statement rejects.) */
async function rejection(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
/** Wait for something another call is about to do, giving it many turns to do
 *  it in. False when it never did: a check that waits for what cannot happen
 *  fails, it does not hang. */
async function comesTrue(test: () => boolean, turns = 5_000): Promise<boolean> {
  for (let i = 0; i < turns && !test(); i += 1) await new Promise((resolve) => setImmediate(resolve));
  return test();
}

// ─────────────────────────── the world the service is run in ───────────────────────────

const T0 = Date.UTC(2026, 11, 23, 12, 0, 0);
const SEC = 1_000;
const MIN = 60_000;
/** How long a slide is waited for whose browser never says a word: the five
 *  minutes it has to speak in, the time its trade then has to land in, and one
 *  more to be shown. Written out, so that a change of any of the three is seen
 *  here. */
const SILENT = { launch: 8.5 * MIN, stock: 6.25 * MIN } as const;
/** How many limit orders an asset has room for in these scenes. Sigma's own
 *  figure is ONE, and has its scenes too ("the cap on one asset"): most of what
 *  follows is about how orders behave beside each other. */
const ROOM = 12;
/** Two wallets of an account's on Solana, and two on Robinhood. An order is
 *  placed for the first of its chain, unless a scene says otherwise. */
const WALLET_1 = "WaLLet1111111111111111111111111111111111111";
const WALLET_2 = "WaLLet2222222222222222222222222222222222222";
const EVM_WALLET = "0x00000000000000000000000000000000000000a1";
const EVM_WALLET_2 = "0x00000000000000000000000000000000000000a2";
const walletsOn = (asset: Pick<OrderAsset, "chain">): readonly [string, string] => (asset.chain === "solana" ? [WALLET_1, WALLET_2] : [EVM_WALLET, EVM_WALLET_2]);
/** This deployment: a Robinhood test network and Solana's devnet. */
const SCOPE: NetworkScope = { evmChainId: 46_630, cluster: "devnet" };
const OTHER_EVM = 4_663;
/** The other deployment on the same database: the two main networks. */
const MAIN_SCOPE: NetworkScope = { evmChainId: OTHER_EVM, cluster: "mainnet-beta" };

// Every asset a placement can meet. The first three trade; the rest are each
// one way an asset can refuse an order.
const MEME: OrderAsset = { chain: "solana", address: "MemeMint11111111111111111111111111111111111" };
const GRAD: OrderAsset = { chain: "solana", address: "GradMint11111111111111111111111111111111111" };
const RH: OrderAsset = { chain: "robinhood", address: "0x00000000000000000000000000000000000000aa" };
const PAIRED: OrderAsset = { chain: "solana", address: "PairedMint111111111111111111111111111111111" };
const PENDING: OrderAsset = { chain: "solana", address: "PendingMint11111111111111111111111111111111" };
const FAILED: OrderAsset = { chain: "solana", address: "FaiLedMint111111111111111111111111111111111" };
const STOCK: OrderAsset = { chain: "solana", address: "StockMint1111111111111111111111111111111111" };
const STOCK_BASE: OrderAsset = { chain: "base", address: "0x00000000000000000000000000000000000000bb" };
const STOCK_RH: OrderAsset = { chain: "robinhood", address: "0x00000000000000000000000000000000000000cc" };
const OUTSIDE: OrderAsset = { chain: "solana", address: "outsideMint11111111111111111111111111111111" };
const RH_ELSEWHERE: OrderAsset = { chain: "robinhood", address: "0x00000000000000000000000000000000000000dd" };
const ELSEWHERE: OrderAsset = { chain: "solana", address: "otherCLusterMint111111111111111111111111111" };

const launch = (a: OrderAsset, over: Partial<Extract<ResolvedAsset, { kind: "launch" }>> = {}): ResolvedAsset => ({
  kind: "launch",
  chain: a.chain as "solana" | "robinhood",
  address: a.address,
  evmChainId: a.chain === "robinhood" ? SCOPE.evmChainId : null,
  cluster: a.chain === "solana" ? SCOPE.cluster : null,
  label: "MEME",
  state: "live",
  paired: false,
  mayBuy: true,
  ...over,
});
const stock = (a: OrderAsset, label: string, mayBuy = true): ResolvedAsset => ({ kind: "stock", chain: a.chain as "solana" | "base" | "robinhood", address: a.address, evmChainId: null, cluster: null, label, mayBuy });

const SCRIPTED_ASSETS: [OrderAsset, ResolvedAsset][] = [
  [MEME, launch(MEME)],
  [GRAD, launch(GRAD, { label: "GRAD", state: "graduated" })],
  [RH, launch(RH, { label: "HOOD" })],
  [PAIRED, launch(PAIRED, { label: "PAIR", paired: true })],
  [PENDING, launch(PENDING, { label: "SOON", state: "pending" })],
  [FAILED, launch(FAILED, { label: "GONE", state: "failed" })],
  [STOCK, stock(STOCK, "NVDAX")],
  [STOCK_BASE, stock(STOCK_BASE, "TSLAX")],
  // One on a chain that this deployment moves no money on.
  [STOCK_RH, stock(STOCK_RH, "CRCL", false)],
  [RH_ELSEWHERE, { kind: "wrong-network", chain: "robinhood", address: RH_ELSEWHERE.address }],
  // A launch the records place on ANOTHER Solana cluster than this deployment's.
  [ELSEWHERE, launch(ELSEWHERE, { label: "MAIN", cluster: MAIN_SCOPE.cluster })],
];

// ── How much a trade was ──
/** A sell, as a share of what its owner held just before it. */
const soldShare = (pct: number): TradeSize => ({ usd: null, tokens: null, shareSold: pct / 100, shareLeft: 1 - pct / 100 });
/** Dollars, where the source says so itself. */
const worth = (usd: number): TradeSize => ({ usd, tokens: null, shareSold: null, shareLeft: null });
/** Whole tokens only, for the service to value at a price. */
const coins = (tokens: number): TradeSize => ({ usd: null, tokens, shareSold: null, shareLeft: null });
/** A size that is this order's own. */
const sizeOf = (o: Pick<OrderRecord, "sizeUsd" | "sizePct" | "sizeTokens">): TradeSize =>
  o.sizeUsd !== null ? worth(o.sizeUsd) : o.sizeTokens !== null ? coins(o.sizeTokens) : soldShare(o.sizePct ?? 100);

const NOT_FOUND: EvidenceResult = { state: "not-found" };
const SOURCE_DOWN: EvidenceResult = { state: "unavailable", why: "the node is down", unread: true };
/** ... of a trade its chain lists and cannot show yet. */
const LISTED_NOT_SHOWN: EvidenceResult = { state: "unavailable", why: "a trade since the slide could not be ruled out", maybe: true };
/** A proof. A trade the browser named needs no size; one the server found by
 *  itself fills nothing unless its size is the order's. */
const proved = (ref: string, at: number, size: TradeSize | null = null, names?: readonly string[], wallet?: string | null): EvidenceResult => ({
  state: "confirmed",
  ref,
  ...(names ? { names } : {}),
  at,
  tokensRaw: 1_000_000n,
  quoteRaw: 25_000_000n,
  ...(wallet === undefined ? {} : { wallet }),
  size,
});

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** A Solana signature for the number `n`: the number itself, written in the
 *  signature's own alphabet, so two numbers never make the same one. */
function sig(n: number): string {
  let text = "";
  for (let left = Math.floor(n); left > 0; left = Math.floor(left / 58)) text = BASE58[left % 58] + text;
  return text.padStart(88, "1");
}
/** An EVM hash for the number `n`, likewise. */
const hash = (n: number) => `0x${Math.floor(n).toString(16).padStart(64, "0")}`;

type Quote = { priceUsd: number; observedAt: number | null } | PriceGap;

/** A trade that happened, as every reader of the scripted chain (or, for a
 *  stock, of the scripted rail) meets it. */
interface Landed {
  /** The name it is proved under. */
  ref: string;
  /** Every name it goes by, where it has others: a stock buy is proved under
   *  its own record, and a browser names it by its transaction. */
  names?: readonly string[];
  userId: string;
  asset: OrderAsset;
  side: OrderSide;
  /** When it happened, by its own chain's clock (a stock buy: when it went
   *  out) ... */
  at: number;
  /** ... and when the source can first show it (a stock buy: when it settled.
   *  Until then its record says that it is on its way). */
  seenAt: number;
  size: TradeSize | null;
  /** The wallet it was made from, where the source says. */
  wallet?: string;
  /** Its chain lists it, and does not show it when it is asked for it. */
  unshown?: true;
}

interface WorldOptions {
  scope?: NetworkScope;
  /** What stands between the service and the store, where a check needs the
   *  store to answer as only a database with other requests beside it can (a
   *  move that lost its race and finds the order still where it was). */
  between?: (store: MemoryOrderStore) => OrderStore;
  /** Another deployment on the same database: its store and its clock. */
  beside?: { store: MemoryOrderStore; clock: { now: number } };
  /** Limit orders to an asset: `ROOM`, unless a scene is about the figure. Null:
   *  nothing said, as on the server, which leaves Sigma's own. */
  limitsPerAsset?: number | null;
}

function world(opts: WorldOptions = {}) {
  const clock = opts.beside?.clock ?? { now: T0 };
  const store: MemoryOrderStore = opts.beside?.store ?? createMemoryOrderStore();
  const switches: OrderSwitches = { placing: true, watching: true };

  // ── what each asset is ──
  const records = new Map<string, ResolvedAsset>(SCRIPTED_ASSETS.map(([a, r]) => [assetKey(a), r]));
  const recordsState = { down: false };
  /** The launches that sell to a list of buyers, and who is on each list. */
  const lists = new Map<string, Set<string>>();
  const assets: AssetResolver = {
    normalize(asset) {
      const chain = asset.chain.trim();
      const address = asset.address.trim();
      // The page's own key for a token is `chain:address`; an order names the
      // bare address, and the prefixed form is refused, not guessed at.
      if (address.includes(":")) return null;
      if (chain === "solana") return /^[A-Za-z0-9]{32,44}$/.test(address) ? { chain, address } : null;
      if (chain === "robinhood" || chain === "base") return /^0x[0-9a-fA-F]{40}$/.test(address) ? { chain, address: address.toLowerCase() } : null;
      return null;
    },
    async resolve(asset, userId) {
      if (recordsState.down) throw new Error("the records cannot be read");
      const found = records.get(assetKey(asset)) ?? { kind: "outside", chain: asset.chain, address: asset.address };
      const list = lists.get(assetKey(asset));
      return found.kind === "launch" && list ? { ...found, mayBuy: list.has(userId) } : found;
    },
  };

  // ── what each asset trades at ──
  const quotes = new Map<string, Quote>();
  const market = {
    /** How many shares one token of a stock stands for, as the process that
     *  read the price counts them: one, unless said. */
    shares: new Map<string, number>(),
    /** ... and by the token's own word, where it says another thing than that
     *  process does, or nothing (null). */
    word: new Map<string, number | null>(),
    /** The assets whose word was asked for. */
    wordAsked: [] as string[],
    /** The assets each read asked for, read by read; and whether that read
     *  asked for an answer that was not kept from before. */
    reads: [] as string[][],
    fresh: [] as boolean[],
    /** What happens while the next read is in flight (once). */
    during: null as null | (() => void | Promise<void>),
    /** How long each read takes, where several calls run at once. */
    pace: null as null | (() => Promise<void>),
    /** A venue read afresh at every look: stamped with the time of the look. */
    live(asset: OrderAsset, priceUsd: number) {
      quotes.set(assetKey(asset), { priceUsd, observedAt: null });
    },
    /** One reading, taken at a known time, handed back however often it is asked for. */
    taken(asset: OrderAsset, priceUsd: number, observedAt: number = clock.now) {
      quotes.set(assetKey(asset), { priceUsd, observedAt });
    },
    gap(asset: OrderAsset, gap: PriceGap) {
      quotes.set(assetKey(asset), gap);
    },
    /** Not even in the answer. */
    none(asset: OrderAsset) {
      quotes.delete(assetKey(asset));
    },
    /** What a read would say it costs now; null when there is no price. */
    usd(asset: OrderAsset): number | null {
      const q = quotes.get(assetKey(asset));
      return q && !("gap" in q) ? q.priceUsd : null;
    },
  };
  const prices: PriceReader = {
    async sharesPerToken(a) {
      const k = assetKey(a);
      market.wordAsked.push(k);
      if (a.assetKind !== "stock") return null;
      const word = market.word.get(k);
      return word === undefined ? (market.shares.get(k) ?? 1) : word;
    },
    async read(asked, opts) {
      market.reads.push(asked.map((a) => assetKey(a)));
      market.fresh.push(opts?.fresh === true);
      if (market.pace) await market.pace();
      if (market.during) {
        const happens = market.during;
        market.during = null;
        await happens();
      }
      const out = new Map<string, PriceRead>();
      for (const a of asked) {
        const q = quotes.get(assetKey(a));
        if (!q) continue;
        if ("gap" in q) out.set(assetKey(a), { ok: false, ...q });
        else {
          out.set(assetKey(a), {
            ok: true,
            observation: {
              priceUsd: q.priceUsd,
              observedAt: q.observedAt ?? clock.now,
              source: a.assetKind === "stock" ? "stock-venue" : a.chain === "solana" ? "solana-curve" : "robinhood-curve",
              ...(a.assetKind === "stock" ? { sharesPerToken: market.shares.get(assetKey(a)) ?? 1 } : {}),
            },
          });
        }
      }
      return out;
    },
  };

  // ── proof of a trade ──
  const proofs = {
    /** What the source says of a named trade, whoever asks. */
    ofRef: new Map<string, EvidenceResult>(),
    /** ... or of a named trade for ONE order (`${orderId} ${ref}`), which wins. */
    ofOrderRef: new Map<string, EvidenceResult>(),
    /** What a search for an order's trade meets. */
    ofOrder: new Map<string, EvidenceResult>(),
    /** Where none of those says anything: the trades that happened, judged as
     *  the real readers judge them, and gone through by the very walk the real
     *  readers use (server/evidenceMatch.ts `firstTaken`). The owner's own, of
     *  this asset, on this side, not from before the slide. */
    chain: [] as Landed[],
    /** The source cannot be read. */
    down: false,
    /** The source itself breaks. The port says it never throws; the service
     *  is written not to lean on that. */
    broken: false,
    /** The source answers a search without asking whether the trade is taken. */
    deaf: false,
    /** What happens while the next question is being answered (once). */
    during: null as null | (() => void | Promise<void>),
    /** How long each answer takes, where several calls run at once. */
    pace: null as null | (() => Promise<void>),
    /** Every question, and what was answered (null: nothing yet, or it broke). */
    asked: [] as { how: "check" | "discover"; order: EvidenceOrder; ref: string | null; answer: EvidenceResult | null }[],
    /** Every time the source said "confirmed": of which trade, for which
     *  order, asked how and by which name, and how much it was. */
    confirmed: [] as { orderId: string; ref: string; how: "check" | "discover"; asked: string | null; size: TradeSize | null; wallet: string | null }[],
    /** The wallets that are on nobody's record, and every one that was asked about. */
    strangers: new Set<string>(),
    askedWallets: [] as string[],
  };
  const answering = async () => {
    if (proofs.pace) await proofs.pace();
    if (!proofs.during) return;
    const happens = proofs.during;
    proofs.during = null;
    await happens();
  };
  /** The names under which trades already fill an order other than this one. */
  const heldElsewhere = (order: EvidenceOrder) => new Set(store.all().flatMap((o) => (o.id !== order.id && o.fillRef !== null ? [o.fillRef] : [])));
  /** Does this trade go by one of them? */
  const isHeld = (t: Landed, held: ReadonlySet<string>) => held.has(t.ref) || t.names?.some((name) => held.has(name)) === true;
  /** Is it in the source at all yet? A chain shows a trade once it has it; the
   *  rail has a record of a stock buy from the moment it goes out. */
  const isThere = (order: EvidenceOrder, t: Landed) => (order.assetKind === "stock" ? t.at : t.seenAt) <= clock.now;
  /** Is this landed trade the order's? `skew`: how much older than the slide
   *  it may be. How late it may be is the order's own `notAfter`, where it was
   *  given one. A stock's reader looks among the account's own buys only, so
   *  there another account's trade is not there at all. */
  function judged(order: EvidenceOrder, t: Landed, skew: number, held: ReadonlySet<string>): EvidenceResult {
    if (order.assetKind === "stock" && t.userId !== order.userId) return NOT_FOUND;
    if (t.at < order.fillStartedAt - skew) return { state: "rejected", why: "the trade is older than the slide" };
    if (typeof order.notAfter === "number" && t.at > order.notAfter) return { state: "rejected", why: "the trade came too long after the slide" };
    if (t.userId !== order.userId) return { state: "rejected", why: "the trade was not signed by one of this account's wallets", traded: true };
    if (t.asset.chain !== order.chain || t.asset.address !== order.address) return { state: "rejected", why: "the trade is of another asset" };
    if (t.side !== order.side) return { state: "rejected", why: `the trade is a ${t.side}, not a ${order.side}` };
    if (order.assetKind !== "stock") return proved(t.ref, t.at, t.size, t.names, t.wallet);
    // The rail's record is there from the moment the buy goes out. It says
    // what the buy is for, and the proof is dated when it settled.
    const met = { ref: t.ref, ...(t.names ? { names: t.names } : {}), madeAt: t.at, size: t.size };
    if (t.seenAt > clock.now) return { state: "unavailable", why: "the buy is still on its way", met, settling: true };
    if (isHeld(t, held)) return { state: "rejected", why: "the buy already filled another order" };
    return { ...(proved(t.ref, t.seenAt, t.size, t.names) as Extract<EvidenceResult, { state: "confirmed" }>), madeAt: t.at };
  }
  /** One question to the source: kept, timed, and answered by `answer`. */
  async function ask(how: "check" | "discover", order: EvidenceOrder, ref: string | null, answer: () => EvidenceResult | Promise<EvidenceResult>): Promise<EvidenceResult> {
    const question: (typeof proofs.asked)[number] = { how, order, ref, answer: null };
    proofs.asked.push(question);
    await answering();
    if (proofs.broken) throw new Error("the proof's source broke");
    const r = await answer();
    question.answer = r;
    if (r.state === "confirmed") proofs.confirmed.push({ orderId: order.id, ref: r.ref, how, asked: ref, size: r.size ?? null, wallet: r.wallet ?? null });
    return r;
  }
  const evidence: FillEvidence = {
    check: (order, ref) =>
      ask("check", order, ref, () => {
        const scripted = proofs.ofOrderRef.get(`${order.id} ${ref}`) ?? proofs.ofRef.get(ref);
        if (scripted) return scripted;
        if (proofs.down) return SOURCE_DOWN;
        const t = proofs.chain.find((x) => (x.ref === ref || x.names?.includes(ref) === true) && isThere(order, x) && !x.unshown);
        return t ? judged(order, t, FILL_EVIDENCE_SKEW_MS, heldElsewhere(order)) : NOT_FOUND;
      }),
    discover: (order, accept) =>
      ask("discover", order, null, () => {
        const scripted = proofs.ofOrder.get(order.id);
        if (scripted && (scripted.state !== "confirmed" || proofs.deaf)) return scripted;
        if (!scripted && proofs.down) return SOURCE_DOWN;
        const held = heldElsewhere(order);
        const candidates = scripted
          ? [scripted]
          : [...proofs.chain]
              .sort((a, b) => a.at - b.at)
              .filter((t) => isThere(order, t) && !isHeld(t, held))
              .filter((t) => order.named === undefined || t.ref === order.named || t.names?.includes(order.named) === true)
              .map((t) => (t.unshown ? LISTED_NOT_SHOWN : judged(order, t, order.named === undefined ? FILL_DISCOVER_SKEW_MS : FILL_EVIDENCE_SKEW_MS, held)));
        return firstTaken({ candidates, judge: (r) => r, accept: proofs.deaf ? undefined : accept, limit: candidates.length });
      }),
    knowsWallet: async (_order, wallet) => {
      proofs.askedWallets.push(wallet);
      return !proofs.strangers.has(wallet);
    },
  };

  /** Limit orders to an asset, for this world. */
  const room = { limits: opts.limitsPerAsset === undefined ? ROOM : opts.limitsPerAsset };

  // ── what is in a wallet, or on a balance ──
  const purse = {
    /** Dollars there are to spend: plenty, unless a scene says otherwise. */
    usd: 1_000_000,
    /** ... of which this much is kept for the network fee. */
    keep: 0,
    /** Tokens of an asset (its key, or its key and a wallet's): plenty of any
     *  that no scene named. */
    tokens: new Map<string, number>(),
    /** It cannot be read. */
    down: false,
    /** The moment its node has got to, where that is a little behind. (What it
     *  holds is then the scene's to say, as it was at that moment.) */
    asOf: null as number | null,
    /** Every reading that was asked for. */
    asked: [] as { userId: string; asset: string; wallet: string | null; side: OrderSide }[],
    /** What happens while the next one is being read (once). */
    during: null as null | (() => void | Promise<void>),
  };
  const purses: PurseReader = {
    async read(userId, asset, wallet, side) {
      const key = assetKey(asset);
      purse.asked.push({ userId, asset: key, wallet, side });
      if (purse.during) {
        const happens = purse.during;
        purse.during = null;
        await happens();
      }
      if (purse.down) return null;
      return { at: purse.asOf ?? clock.now, usd: purse.usd, keep: purse.keep, cost: (usd) => usd, tokens: side === "sell" ? inWallet(asset, wallet) : null };
    },
  };
  /** Tokens of this asset in this wallet. */
  const inWallet = (asset: OrderAsset, wallet: string | null) => purse.tokens.get(`${assetKey(asset)} ${wallet}`) ?? purse.tokens.get(assetKey(asset)) ?? 1e9;

  // ── the bell ──
  const bell = {
    down: false,
    rung: [] as { userId: string; notificationId: string }[],
    /** How long a nudge takes, where a check cares. */
    slow: null as null | (() => Promise<void>),
    /** Nudges on their way right now, and the most there ever were. */
    going: 0,
    most: 0,
  };
  const executor = orderExecutor({
    async announce(userId, notificationId) {
      bell.going += 1;
      bell.most = Math.max(bell.most, bell.going);
      try {
        if (bell.slow) await bell.slow();
        if (bell.down) throw new Error("the bell is down");
        bell.rung.push({ userId, notificationId });
      } finally {
        bell.going -= 1;
      }
    },
  });

  const claims: string[] = [];
  const svc: OrderService = createOrderService({
    store: opts.between ? opts.between(store) : store,
    assets,
    prices,
    purses,
    evidence,
    executor,
    switches: () => ({ ...switches }),
    get limitsPerAsset() {
      return room.limits ?? undefined;
    },
    scope: opts.scope ?? SCOPE,
    now: () => clock.now,
    newToken: () => {
      const token = `claim-${claims.length + 1}`;
      claims.push(token);
      return token;
    },
  });

  // Every asset that trades starts at a round hundred, read afresh at each look.
  for (const a of [MEME, GRAD, RH, STOCK, STOCK_BASE, ELSEWHERE]) market.live(a, 100);

  return {
    clock,
    store,
    svc,
    assets,
    switches,
    records,
    recordsState,
    lists,
    market,
    room,
    purse,
    inWallet,
    proofs,
    bell,
    claims,
    advance(ms: number) {
      clock.now += ms;
    },
    /** A trade happens, and every reader can find it: ann's sell of MEME,
     *  now, unless the script says otherwise. Returns when it happened. */
    lands(ref: string, size: TradeSize | null, over: Partial<Omit<Landed, "ref" | "size">> = {}): number {
      const at = over.at ?? clock.now;
      proofs.chain.push({ ref, size, userId: "ann", asset: MEME, side: "sell", at, seenAt: at, ...over });
      return at;
    },
  };
}
type World = ReturnType<typeof world>;

let keys = 0;
const newKey = () => `check-key-${String((keys += 1)).padStart(6, "0")}`;
/** A placement's body: the least each kind needs, and whatever is put over it.
 *  (A page names its wallet on a stock too, and is not asked for one there.) */
function body(asset: OrderAsset, kind: OrderKind, levelUsd: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  const size = kind === "limit-buy" ? { sizeUsd: 25 } : kind === "limit-sell" ? { sizePct: 25 } : {};
  return { asset, kind, levelUsd, wallet: walletsOn(asset)[0], idempotencyKey: newKey(), ...size, ...over };
}

function value<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`${what} was refused: ${r.refusal.code} "${r.refusal.message}"`);
  return r.value;
}
/** The code a result carries: "ok", or the refusal's. */
const codeOf = (r: Result<unknown>): OrderRefusalCode | "ok" => (r.ok ? "ok" : r.refusal.code);
/** The codes whose refusal may carry a truer sentence than the table's own. */
const OWN_WORDS: readonly OrderRefusalCode[] = ["INVALID_SIZE", "STOCK_SELL_NOT_AVAILABLE", "STOCK_BUY_NOT_AVAILABLE", "PRICE_UNAVAILABLE", "NOT_ENOUGH_FUNDS", "NOTHING_TO_SELL"];
/** Refused with this code, its HTTP answer and its sentence: the table's own,
 *  unless the check names a truer one. */
function refusedWith(name: string, r: Result<unknown>, code: OrderRefusalCode, message?: string) {
  const want = refusal(code);
  const words = message ?? (OWN_WORDS.includes(code) ? null : want.message);
  check(
    name,
    !r.ok && r.refusal.code === code && r.refusal.status === want.status && (words === null || r.refusal.message === words),
    r.ok ? "it was accepted" : `${r.refusal.code} (${r.refusal.status}) "${r.refusal.message}"`
  );
}

async function place(w: World, userId: string, asset: OrderAsset, kind: OrderKind, levelUsd: number, over: Record<string, unknown> = {}): Promise<PlacedOrder> {
  return value(await w.svc.place(userId, body(asset, kind, levelUsd, over)), `placing a ${kind} at ${levelUsd}`);
}
/** An order as the store has it now. Read past the service, and past anything
 *  armed on the store: looking at an order must not set anything off. */
function peek(w: World, id: string): OrderRecord {
  const o = w.store.all().find((x) => x.id === id);
  if (!o) throw new Error(`order ${id} is gone`);
  return o;
}
const record = async (w: World, id: string): Promise<OrderRecord> => peek(w, id);
/** What the server has not settled about an earlier slide of this order. It is
 *  on the order's own record, and in no answer to its owner. */
const flagged = (w: World, o: { id: string }) => peek(w, o.id).attention;
/** One look by the watcher, a sweep's pace after the last. */
async function look(w: World, ms: number = SWEEP_EVERY_MS): Promise<SweepResult> {
  w.advance(ms);
  return w.svc.sweep();
}
/** ... far enough after the last that a slide nobody has named a trade for is
 *  searched for again. */
const searchLook = (w: World) => look(w, FILL_DISCOVER_EVERY_MS);
/** The watcher at its own pace, for this long. */
async function watchFor(w: World, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= SWEEP_EVERY_MS) await look(w);
}
/** A level this share past today's price on the side the kind waits on. */
const levelFor = (kind: OrderKind, price: number, by = 0.1) => (ORDER_WAITS_ABOVE[kind] ? price * (1 + by) : price * (1 - by));

/** Place an order, bring the price to its level and look until it is ready:
 *  two looks for a launch, and for a stock as many as its rule asks. */
async function ready(w: World, userId: string, asset: OrderAsset, kind: OrderKind, levelUsd?: number, over: Record<string, unknown> = {}): Promise<string> {
  const level = levelUsd ?? levelFor(kind, 100);
  const placed = await place(w, userId, asset, kind, level, over);
  w.market.live(asset, level);
  for (let i = 0; i < 12 && peek(w, placed.order.id).status === "open"; i += 1) await look(w);
  const o = peek(w, placed.order.id);
  if (o.status !== "triggered") throw new Error(`the ${kind} did not become ready: it is ${o.status}`);
  return o.id;
}
/** When the last slide on this order began. */
function slideBegan(w: World, id: string): number {
  const at = peek(w, id).fillStartedAt;
  if (at === null) throw new Error(`nobody has slid on order ${id}`);
  return at;
}
interface Slide {
  id: string;
  claimId: string;
  began: number;
}
/** The one slide on a ready order. */
async function slideOn(w: World, userId: string, id: string): Promise<Slide> {
  const begun: BegunFill = value(await w.svc.beginFill(userId, id), "the slide");
  return { id, claimId: begun.claimId, began: slideBegan(w, id) };
}
/** Place an order, bring it to its level and slide on it: a fill in flight. */
async function sliding(w: World, userId: string, asset: OrderAsset, kind: OrderKind, levelUsd?: number, over: Record<string, unknown> = {}): Promise<Slide> {
  return slideOn(w, userId, await ready(w, userId, asset, kind, levelUsd, over));
}
/** What a browser says of its slide. */
const sent = (w: World, userId: string, s: Slide, txId?: string, detail?: string) =>
  w.svc.reportFill(userId, s.id, { claimId: s.claimId, outcome: "sent", ...(txId === undefined ? {} : { txId }), ...(detail === undefined ? {} : { detail }) });
const nothingSent = (w: World, userId: string, s: Slide, detail?: string) =>
  w.svc.reportFill(userId, s.id, { claimId: s.claimId, outcome: "nothing-sent", ...(detail === undefined ? {} : { detail }) });

const eventsOf = (w: World, id: string) => w.store.events.filter((e) => e.orderId === id);
const names = (w: World, id: string) => eventsOf(w, id).map((e) => e.type);
/** The last line of an order's history that is not a move. */
const lastNote = (w: World, id: string) => eventsOf(w, id).filter((e) => e.move === null).pop();
const bellsOf = (w: World, id: string) => w.store.notifications.filter((n) => n.orderId === id);
const iso = (ms: number) => new Date(ms).toISOString();
/** An order less what a look stamps on it: for "nothing else changed". */
const unstamped = (o: OrderRecord) => ({ ...o, lastCheckedAt: null, lastPriceUsd: null, lastPriceAt: null, fillSearchedAt: null, updatedAt: 0 });

// ─────────────────────────── the store's own contract ───────────────────────────
// Asked of the store directly, with no service in between: these are the
// answers the database store has to give too.

async function theStore() {
  const caps = { perUser: MAX_LIVE_ORDERS_PER_USER, limitsPerAsset: ROOM };
  /** (Asked for as it is placed, unless a scene says when.) */
  const base: Omit<NewOrder, "askedAt"> = {
    userId: "ann",
    assetKind: "launch",
    chain: "solana",
    evmChainId: null,
    cluster: "devnet",
    address: "Mint1",
    label: "MEME",
    kind: "limit-buy",
    levelUsd: 90,
    sizeUsd: 25,
    sizePct: null,
    sizeTokens: null,
    tpPct: null,
    slPct: null,
    parentId: null,
    slippageBps: 2_000,
    wallet: WALLET_1,
    placedPriceUsd: 100,
    sharesPerToken: null,
    placedPriceAt: T0 - 1_000,
    executor: "notify",
    expiresAt: null,
  };
  const exit = (kind: "take-profit" | "stop-loss", over: Partial<NewOrder> = {}): Partial<NewOrder> => ({ kind, levelUsd: kind === "take-profit" ? 150 : 80, sizeUsd: null, sizePct: 100, ...over });
  const fires = (priceUsd = 1, notify = false): MoveInput => ({ type: "trigger", priceUsd, notify });
  const fillBy = (ref: string, at = T0): MoveInput => ({ type: "fill", ref, at, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null });
  let n = 0;
  const put = (store: MemoryOrderStore, over: Partial<NewOrder> = {}, now = T0, c = caps, scope = SCOPE) =>
    store.place({ order: { ...base, askedAt: now, ...over }, idempotencyKey: `${over.userId ?? base.userId}:k${(n += 1)}`, caps: c, scope, now });
  const must = async (store: MemoryOrderStore, over: Partial<NewOrder> = {}, now = T0) => {
    const out = await put(store, over, now);
    if (!out.ok) throw new Error(`the store refused a placement: ${out.code}`);
    return out.order;
  };
  /** An order with a slide in flight, under this claim. */
  const slid = async (store: MemoryOrderStore, claimId: string, over: Partial<NewOrder> = {}, now = T0) => {
    const o = await must(store, over);
    await store.move(o.id, fires(), now);
    await store.move(o.id, { type: "claim", claimId, attention: null }, now);
    return o;
  };

  await scene("the store: a placement", async () => {
    const store = createMemoryOrderStore();
    const first: NewOrder = { ...base, askedAt: T0 - 700 };
    const out = await store.place({ order: first, idempotencyKey: "ann:first", caps, scope: SCOPE, now: T0 });
    check("a new order is kept and said to be new", out.ok && !out.replayed && out.replaced === null);
    if (!out.ok) return;
    const o = out.order;
    const { placedPriceAt, ...asked } = first;
    check(
      "it starts open, seen at the price it was placed at and at no other; nothing reached, reported or filled",
      eq(o, {
        ...asked,
        id: o.id,
        status: "open",
        linkId: null,
        pendingSince: null,
        pendingPriceUsd: null,
        lastCheckedAt: null,
        lastPriceUsd: asked.placedPriceUsd,
        lastPriceAt: placedPriceAt,
        triggeredAt: null,
        triggeredPriceUsd: null,
        triggerCount: 0,
        lastNotifiedAt: null,
        fillClaimId: null,
        fillWallet: null,
        fillTokens: null,
        fillStartedAt: null,
        fillEndedAt: null,
        fillAttempts: 0,
        fillReportedAt: null,
        fillReportedRef: null,
        fillSearchedAt: null,
        fillRef: null,
        attention: null,
        filledAt: null,
        filledPriceUsd: null,
        filledTokensRaw: null,
        filledQuoteRaw: null,
        filledTokens: null,
        filledUsd: null,
        filledWallet: null,
        soldAll: false,
        putAwayAt: null,
        closedAt: null,
        closeReason: null,
        createdAt: T0,
        updatedAt: T0,
      } satisfies OrderRecord),
      show(o)
    );
    check("its history opens with one line: placed", eq(store.events.map((e) => [e.orderId, e.type, e.move, e.at]), [[o.id, "placed", null, T0]]), show(store.events));
    check("it can be read back by its id and by its key", eq(await store.get(o.id), o) && eq(await store.getByKey("ann:first"), o));
    check("no such id, no such key: nothing", (await store.get("nope")) === null && (await store.getByKey("ann:nope")) === null);

    // Step 1: the same key again, whatever else is asked with it.
    const again = await store.place({ order: { ...first, levelUsd: 55, kind: "limit-sell", sizeUsd: null, sizePct: 10 }, idempotencyKey: "ann:first", caps, scope: SCOPE, now: T0 + 5_000 });
    check("the same key again is the same order, said to be a replay", again.ok && again.replayed && again.replaced === null && eq(again.order, o), show(again));
    check("... and nothing was written for it", store.all().length === 1 && store.events.length === 1);
    // A replay is answered before the caps are even counted.
    const full = await store.place({ order: first, idempotencyKey: "ann:first", caps: { perUser: 0, limitsPerAsset: 0 }, scope: SCOPE, now: T0 });
    check("a replay is answered even where a new order would be over the cap", full.ok && full.replayed);

    // What a call hands back is the order as it was then.
    const before = await store.get(o.id);
    await store.move(o.id, { type: "cancel", reason: "user" }, T0 + 1);
    check("an order handed back earlier does not change when the order does", before?.status === "open" && (await store.get(o.id))?.status === "cancelled");
    check("... and cannot be changed in place", (await rejection(async () => void ((before as OrderRecord).status = "filled"))) !== null);
  });

  await scene("the store: what the table itself would refuse", async () => {
    const store = createMemoryOrderStore();
    const refused: [string, Partial<NewOrder>][] = [
      ["a level of zero", { levelUsd: 0 }],
      ["a level that is not a number", { levelUsd: Number.NaN }],
      ["a buy with no dollars", { sizeUsd: null }],
      ["a buy sized as a share", { sizeUsd: null, sizePct: 50 }],
      ["a limit sell sized both ways", { kind: "limit-sell", levelUsd: 110, sizeUsd: 25, sizePct: 25 }],
      ["a limit sell with no size", { kind: "limit-sell", levelUsd: 110, sizeUsd: null, sizePct: null }],
      ["a take profit in dollars", { kind: "take-profit", levelUsd: 150, sizeUsd: 25, sizePct: null }],
      ["a stop loss on more than all of it", exit("stop-loss", { sizePct: 101 })],
      ["a network of 0", { chain: "robinhood", evmChainId: 0, cluster: null }],
      ["a cluster of nothing", { cluster: "" }],
      ["no price it was placed against", { placedPriceUsd: 0 }],
      ["a stock that does not say how many shares a token stands for", { assetKind: "stock", cluster: null }],
      ["... or says none", { assetKind: "stock", cluster: null, sharesPerToken: 0 }],
      ["a launch that says it has shares", { sharesPerToken: 8 }],
    ];
    for (const [what, over] of refused) {
      check(`${what} is not kept: the call fails`, (await rejection(() => put(store, over))) !== null);
    }
    check("... and none of them left anything behind", store.all().length === 0 && store.events.length === 0);
  });

  await scene("the store: the caps", async () => {
    const store = createMemoryOrderStore();
    const tight = { perUser: 3, limitsPerAsset: 2 };
    check("under both caps: kept", (await put(store, {}, T0, tight)).ok && (await put(store, {}, T0, tight)).ok);
    const third = await put(store, {}, T0, tight);
    check("a third on an asset capped at two is refused by the asset's cap", !third.ok && third.code === "TOO_MANY_ON_ASSET", show(third));
    check("... and a third on another asset is kept", (await put(store, { address: "Mint2" }, T0, tight)).ok);
    const fourth = await put(store, { address: "Mint3" }, T0, tight);
    check("a fourth for an account capped at three is refused by the account's cap", !fourth.ok && fourth.code === "TOO_MANY_ORDERS", show(fourth));
    // Over both at once: the account's is the one said.
    const both = await put(store, {}, T0, tight);
    check("over both caps, the account's cap is the one named", !both.ok && both.code === "TOO_MANY_ORDERS", show(both));
    check("another account is not counted", (await put(store, { userId: "bob" }, T0, tight)).ok);
    check("nothing refused was written", store.all().length === 4 && store.events.length === 4);

    // Only LIVE orders count: open, ready and mid-fill do; ended ones do not.
    const [first, second] = store.all();
    await store.move(first.id, fires(90), T0);
    await store.move(first.id, { type: "claim", claimId: "c", attention: null }, T0);
    check("an order that is mid-fill still counts", !(await put(store, { address: "Mint3" }, T0, tight)).ok);
    await store.move(second.id, { type: "cancel", reason: "user" }, T0);
    check("a cancelled one no longer does", (await put(store, { address: "Mint3" }, T0, tight)).ok);
  });

  await scene("the store: the caps are counted over one deployment's networks", async () => {
    // One database serves two deployments, and each lists an account the
    // orders of its own networks (and every stock). The caps count what that
    // list shows, or an account would be told to cancel orders it cannot see.
    const store = createMemoryOrderStore();
    const tight = { perUser: 3, limitsPerAsset: 2 };
    const here = (over: Partial<NewOrder> = {}) => put(store, over, T0, tight, SCOPE);
    const there = (over: Partial<NewOrder> = {}) => put(store, { cluster: MAIN_SCOPE.cluster, ...over }, T0, tight, MAIN_SCOPE);
    for (const address of ["Mint1", "Mint1", "Mint2"]) await here({ address });
    const over = await here({ address: "Mint3" });
    check("an account is full on this deployment", !over.ok && over.code === "TOO_MANY_ORDERS");
    check("... and has all its room on the other: the same address there is another asset, and counts apart", (await there()).ok && (await there()).ok);
    const third = await there();
    check("... where the asset's cap counts that network's orders on it", !third.ok && third.code === "TOO_MANY_ON_ASSET", show(third));
    // A stock belongs to no network, and is on every list.
    const aStock: Partial<NewOrder> = { assetKind: "stock", chain: "base", address: "0xbb", evmChainId: null, cluster: null, sharesPerToken: 1 };
    check("a stock order placed there takes the third place there", (await there(aStock)).ok && !(await there({ address: "Mint9" })).ok);
    const [first] = store.all();
    await store.move(first.id, { type: "cancel", reason: "user" }, T0);
    const still = await here({ address: "Mint3" });
    check("... and one here too: with one cancelled here, that stock still fills the place", !still.ok && still.code === "TOO_MANY_ORDERS", show(still));
    const listed = await store.listForUser("ann", { scope: SCOPE, statuses: ["open", "triggered", "filling"], limit: 100 });
    check("what is counted is exactly what the list shows", listed.length === 3);
    // Robinhood's two networks, the same way.
    const hood = createMemoryOrderStore();
    const on = (evmChainId: number | null, scope: NetworkScope) => put(hood, { chain: "robinhood", address: "0xaa", evmChainId, cluster: null }, T0, { perUser: 1, limitsPerAsset: 1 }, scope);
    check("a Robinhood order on one network leaves the other network's room alone", (await on(SCOPE.evmChainId, SCOPE)).ok && !(await on(SCOPE.evmChainId, SCOPE)).ok && (await on(OTHER_EVM, MAIN_SCOPE)).ok);
  });

  await scene("the store: one take profit and one stop loss, and their link", async () => {
    const store = createMemoryOrderStore();
    const limit = await must(store);
    const tp1 = await must(store, exit("take-profit"));
    check("a take profit alone has no link", tp1.linkId === null);
    const sl1 = await must(store, exit("stop-loss"));
    const tp1Now = await store.get(tp1.id);
    check("a stop loss placed beside it shares a new link with it", sl1.linkId !== null && tp1Now?.linkId === sl1.linkId, show([tp1Now?.linkId, sl1.linkId]));
    check("a limit order is never linked", (await store.get(limit.id))?.linkId === null);

    const out = await put(store, exit("take-profit", { levelUsd: 170 }), T0 + 1_000);
    check("a second take profit is kept", out.ok && !out.replayed);
    if (!out.ok) return;
    const old = await store.get(tp1.id);
    check("... the first is cancelled, as replaced, and handed back", old?.status === "cancelled" && old.closeReason === "replaced" && old.closedAt === T0 + 1_000 && eq(out.replaced, old), show(out.replaced));
    check("... its cancelling is in its history", eq(store.events.filter((e) => e.orderId === tp1.id).map((e) => [e.type, e.move, e.detail]), [["placed", null, null], ["cancelled", "cancel", "replaced"]]));
    check("... and the new one keeps the stop's link", out.order.linkId === sl1.linkId);
    check("the stop and the limit order were not touched", (await store.get(sl1.id))?.status === "open" && (await store.get(limit.id))?.status === "open");
    const live = store.all().filter((o) => isLive(o.status) && o.kind === "take-profit");
    check("there is one live take profit", live.length === 1 && live[0].id === out.order.id);

    // The same asset on another network, and another account, are not this one's.
    const elsewhere = await put(store, exit("take-profit", { cluster: MAIN_SCOPE.cluster }), T0, caps, MAIN_SCOPE);
    const others = await put(store, exit("take-profit", { userId: "bob" }));
    check("a take profit on another network replaces nothing here", elsewhere.ok && elsewhere.replaced === null && elsewhere.order.linkId === null);
    check("another account's take profit replaces nothing here", others.ok && others.replaced === null && others.order.linkId === null);
    check("... and this one is still live", (await store.get(out.order.id))?.status === "open");

    // A ready one is replaced like a waiting one; one that is mid-fill is not.
    await store.move(out.order.id, fires(170), T0 + 2_000);
    const third = await put(store, exit("take-profit", { levelUsd: 180 }), T0 + 3_000);
    check("a ready take profit is replaced too", third.ok && third.replaced?.id === out.order.id && third.replaced.closeReason === "replaced");
    if (!third.ok) return;
    await store.move(third.order.id, fires(180), T0 + 4_000);
    await store.move(third.order.id, { type: "claim", claimId: "c1", attention: null }, T0 + 5_000);
    const count = store.all().length;
    const lines = store.events.length;
    const fourth = await put(store, exit("take-profit", { levelUsd: 190 }), T0 + 6_000);
    check("a take profit that is mid-fill refuses its replacement", !fourth.ok && fourth.code === "FILL_IN_PROGRESS", show(fourth));
    check("... and the refusal wrote nothing", store.all().length === count && store.events.length === lines && (await store.get(third.order.id))?.status === "filling");
    // Its partner CAN still be replaced: only the one mid-fill is held.
    const sl2 = await put(store, exit("stop-loss", { levelUsd: 70 }), T0 + 7_000);
    check("the stop beside a take profit that is mid-fill can still be replaced, and keeps the link", sl2.ok && sl2.replaced?.id === sl1.id && sl2.order.linkId === sl1.linkId);
  });

  await scene("the store: who fills an order from now on", async () => {
    const store = createMemoryOrderStore();
    const open = await must(store);
    const readyNow = await must(store, { address: "Mint2" });
    await store.move(readyNow.id, fires(), T0);
    const flying = await slid(store, "c-1", { address: "Mint3" });
    const over = await must(store, { address: "Mint4" });
    await store.move(over.id, { type: "cancel", reason: "user" }, T0);
    const bobs = await must(store, { userId: "bob" });
    const all = [open, readyNow, flying, over, bobs].map((o) => o.id);
    const lines = store.events.length;
    check("a new order is its owner's to fill", store.all().every((o) => o.executor === "notify"));

    check("an account's own live orders are handed over, and are counted", (await store.handTo("ann", [...all, "nope"], "notify", "signer", T0 + 1_000)) === 3);
    const is = async (id: string) => (await store.get(id))?.executor;
    check("... the waiting, the ready and the one that is mid-fill", (await is(open.id)) === "signer" && (await is(readyNow.id)) === "signer" && (await is(flying.id)) === "signer");
    check("... and not one that is over, nor anybody else's", (await is(over.id)) === "notify" && (await is(bobs.id)) === "notify");
    check("one line of history each, of which none is a move or rings", eq(store.events.slice(lines).map((e) => [e.orderId, e.type, e.detail, e.at, e.move, e.notificationId]), [open, readyNow, flying].map((o) => [o.id, "handed", "signer", T0 + 1_000, null, null])), show(store.events.slice(lines)));
    check("nothing else of them has changed", (await store.get(readyNow.id))?.status === "triggered" && (await store.get(flying.id))?.fillClaimId === "c-1" && (await store.get(open.id))?.updatedAt === T0 + 1_000);

    const now = store.events.length;
    check("only from those that fill it now", (await store.handTo("ann", all, "notify", "signer", T0 + 2_000)) === 0 && store.events.length === now);
    check("only the ones that are named", (await store.handTo("ann", [open.id], "signer", "notify", T0 + 3_000)) === 1 && (await is(readyNow.id)) === "signer");
    check("of none, none", (await store.handTo("ann", [], "signer", "notify", T0 + 4_000)) === 0 && store.events.length === now + 1);

    // A move decides it too, where it says so, and leaves it where it does not.
    const back = await store.move(readyNow.id, { type: "hand-back", executor: "handed", notify: true, why: "it could not be made" }, T0 + 5_000, { notifiedAt: null });
    check("handed back: its owner's to slide this once, and told", back.ok && back.order.executor === "handed" && back.order.lastNotifiedAt === T0 + 5_000 && back.notificationId !== null);
    const twice = await store.move(readyNow.id, { type: "hand-back", executor: "handed", notify: true, why: "it could not be made" }, T0 + 6_000, { notifiedAt: null });
    check("... and by the second of two that decided it at once, not again", !twice.ok && twice.current?.lastNotifiedAt === T0 + 5_000);
    await store.move(readyNow.id, { type: "rearm", executor: "signer" }, T0 + 7_000);
    check("its price gone, it fills by itself again", (await is(readyNow.id)) === "signer");
    await store.move(readyNow.id, fires(), T0 + 8_000);
    await store.move(readyNow.id, { type: "rearm" }, T0 + 9_000);
    check("a move that says nothing of it leaves it", (await is(readyNow.id)) === "signer");

    // And one that was decided while somebody else filled it does not go.
    await store.move(readyNow.id, fires(), T0 + 10_000);
    const [count, stands] = [store.events.length, await store.get(readyNow.id)];
    const late = [
      await store.move(readyNow.id, { type: "rearm" }, T0 + 11_000, { executor: "notify" }),
      await store.move(readyNow.id, { type: "rearm", executor: "signer" }, T0 + 11_000, { executor: "handed" }),
      await store.move(readyNow.id, { type: "hand-back", executor: "handed", notify: true, why: "it could not be made" }, T0 + 11_000, { executor: "notify" }),
    ];
    check("a move that was decided while it was another's to fill is refused, and shows who fills it", late.every((l) => !l.ok && l.current?.executor === "signer") && store.events.length === count && eq(await store.get(readyNow.id), stands), show(late));
    check("... and goes once that is known", (await store.move(readyNow.id, { type: "rearm" }, T0 + 12_000, { executor: "signer" })).ok);
  });

  await scene("the store: at a cap, a take profit can still be moved", async () => {
    // ports.ts: the one about to be replaced is not counted (a replacement
    // adds nothing), and one that is mid-fill refuses before any counting.
    const store = createMemoryOrderStore();
    const tp = await must(store, exit("take-profit"));
    const full = { perUser: 1, limitsPerAsset: 1 };
    const moved = await put(store, exit("take-profit", { levelUsd: 160 }), T0 + 1_000, full);
    check("an account at both its caps can still give its take profit another level", moved.ok && moved.replaced?.id === tp.id && moved.order.levelUsd === 160, show(moved));
    const beside = await put(store, exit("stop-loss"), T0 + 2_000, { perUser: 1, limitsPerAsset: 12 });
    check("what is not a replacement is refused there", !beside.ok && beside.code === "TOO_MANY_ORDERS", show(beside));
    // Still over the cap without the one it would replace: refused, and the
    // one that stands is not taken down for nothing.
    await must(store, { address: "Mint2" });
    const count = store.all().length;
    const lines = store.events.length;
    const overAnyway = await put(store, exit("take-profit", { levelUsd: 170 }), T0 + 3_000, full);
    check("an account over its cap even without the one replaced is refused, and keeps the one it has", !overAnyway.ok && overAnyway.code === "TOO_MANY_ORDERS" && store.all().length === count && store.events.length === lines);
    const held = store.all().find((o) => o.kind === "take-profit" && isLive(o.status)) as OrderRecord;
    check("... still waiting at its own level", held.status === "open" && held.levelUsd === 160);
    await store.move(held.id, fires(160), T0 + 4_000);
    await store.move(held.id, { type: "claim", claimId: "c", attention: null }, T0 + 4_000);
    const midFill = await put(store, exit("take-profit", { levelUsd: 180 }), T0 + 5_000, { perUser: 0, limitsPerAsset: 0 });
    check("one that is mid-fill refuses its replacement by name, before any cap is counted", !midFill.ok && midFill.code === "FILL_IN_PROGRESS", show(midFill));
  });

  await scene("the store: a key belongs to its account", async () => {
    const store = createMemoryOrderStore();
    await store.place({ order: { ...base, askedAt: T0 }, idempotencyKey: "shared-key", caps, scope: SCOPE, now: T0 });
    const other = await rejection(() => store.place({ order: { ...base, askedAt: T0, userId: "bob" }, idempotencyKey: "shared-key", caps, scope: SCOPE, now: T0 }));
    check("a key that placed one account's order is never answered with it for another", other !== null);
  });

  await scene("the store: a move is a compare-and-set", async () => {
    const store = createMemoryOrderStore();
    const o = await must(store);
    const lines = () => store.events.length;

    check("no such order: nothing moved, nothing to show", eq(await store.move("nope", { type: "cancel", reason: "user" }, T0), { ok: false, current: null }));
    const wrongOwner = await store.move(o.id, { type: "cancel", reason: "user" }, T0, { userId: "bob" });
    check("someone else's order: the same answer as no order at all", eq(wrongOwner, { ok: false, current: null }));
    const wrongStatus = await store.move(o.id, { type: "claim", claimId: "c", attention: null }, T0);
    check("not where the move starts from: nothing moved, and the order as it stands is shown", !wrongStatus.ok && eq(wrongStatus.current, o), show(wrongStatus));
    check("none of those wrote anything", lines() === 1 && eq(await store.get(o.id), o));

    const told = await store.move(o.id, fires(89.5, true), T0 + 1_000);
    check("a trigger that tells the owner hands back the bell row's id", told.ok && typeof told.notificationId === "string" && eq(told.cancelledPartners, []));
    check("... the bell row is the owner's, for this order, at that time", told.ok && eq(store.notifications, [{ id: told.notificationId, userId: "ann", orderId: o.id, at: T0 + 1_000 }]), show(store.notifications));
    const line = store.events[store.events.length - 1];
    check("... and the history line carries it", told.ok && eq(line, { orderId: o.id, type: "triggered", detail: null, at: T0 + 1_000, priceUsd: 89.5, notificationId: told.notificationId, move: "trigger" }), show(line));
    check("the order is what the move's patch says", told.ok && told.order.status === "triggered" && told.order.triggeredAt === T0 + 1_000 && told.order.triggeredPriceUsd === 89.5 && told.order.triggerCount === 1 && told.order.lastNotifiedAt === T0 + 1_000);

    await store.move(o.id, { type: "rearm" }, T0 + 2_000);
    const quiet = await store.move(o.id, fires(89), T0 + 3_000);
    check("a trigger that says nothing writes no bell row and hands back none", quiet.ok && quiet.notificationId === null && store.notifications.length === 1 && quiet.order.lastNotifiedAt === T0 + 1_000);

    // The claim guard.
    await store.move(o.id, { type: "claim", claimId: "the-claim", attention: null }, T0 + 4_000);
    const stale = await store.move(o.id, { type: "release", attention: null, endedAt: T0 + 5_000 }, T0 + 5_000, { claimId: "an-older-claim" });
    check("a move guarded by a claim that is no longer the one in flight does not happen", !stale.ok && stale.current?.status === "filling" && stale.current.fillClaimId === "the-claim", show(stale));
    const notMine = await store.move(o.id, { type: "release", attention: null, endedAt: T0 + 5_000 }, T0 + 5_000, { userId: "bob", claimId: "the-claim" });
    check("the right claim on someone else's order is still no order at all", eq(notMine, { ok: false, current: null }));
    const before = lines();
    const right = await store.move(o.id, { type: "release", attention: "unconfirmed-attempt", endedAt: T0 + 5_000 }, T0 + 5_000, { userId: "ann", claimId: "the-claim" });
    check("guarded by its owner and its own claim, it happens", right.ok && right.order.status === "triggered" && right.order.fillClaimId === null && right.order.attention === "unconfirmed-attempt");
    check("a move writes exactly one history line, named for the move", lines() === before + 1 && store.events[before].type === MOVE_EVENT.release && store.events[before].move === "release");
    check("the claim itself is never written into the history", !store.events.some((e) => (e.detail ?? "").includes("the-claim")));

    // Every (status, move) pair the table forbids is refused by the store too.
    const slide = async (id: string) => {
      await store.move(id, fires(), T0);
      await store.move(id, { type: "claim", claimId: "x", attention: null }, T0);
    };
    const statuses: [OrderStatus, (id: string) => Promise<unknown>][] = [
      ["open", async () => {}],
      ["triggered", (id) => store.move(id, fires(), T0)],
      ["filling", slide],
      ["filled", async (id) => { await slide(id); await store.move(id, fillBy(`sig:${id}`), T0); }],
      ["failed", async (id) => { await slide(id); await store.move(id, { type: "fail", reason: "unconfirmed", endedAt: T0 }, T0); }],
      ["cancelled", (id) => store.move(id, { type: "cancel", reason: "user" }, T0)],
      ["expired", (id) => store.move(id, { type: "expire" }, T0)],
    ];
    const inputs: Record<MoveName, MoveInput> = {
      trigger: fires(1, true),
      rearm: { type: "rearm" },
      "hand-back": { type: "hand-back", executor: "handed", notify: true, why: "w" },
      claim: { type: "claim", claimId: "y", attention: null },
      recover: { type: "recover", claimId: "y", ref: "sig:late" },
      release: { type: "release", attention: null, endedAt: T0 },
      fill: fillBy("sig:never"),
      fail: { type: "fail", reason: "unconfirmed", endedAt: T0 },
      cancel: { type: "cancel", reason: "user" },
      expire: { type: "expire" },
    };
    const wrong: string[] = [];
    let forbidden = 0;
    for (const [status, bring] of statuses) {
      for (const move of Object.keys(MOVES) as MoveName[]) {
        if (MOVES[move].from.includes(status)) continue;
        forbidden += 1;
        const fresh = await must(store, { address: `Mint-${status}-${move}` });
        await bring(fresh.id);
        const standing = await store.get(fresh.id);
        const linesBefore = lines();
        const bells = store.notifications.length;
        const out = await store.move(fresh.id, inputs[move], T0 + 9_000);
        if (standing?.status !== status || out.ok || out.tradeUsed || !eq(out.current, standing) || lines() !== linesBefore || store.notifications.length !== bells) wrong.push(`${status} was asked to ${move}`);
        // Ended here, so that the account never meets its cap.
        if (standing && isLive(standing.status)) {
          if (standing.status === "filling") await store.move(fresh.id, { type: "release", attention: null, endedAt: T0 }, T0);
          await store.move(fresh.id, { type: "cancel", reason: "user" }, T0);
        }
      }
    }
    check(`every one of the ${forbidden} moves the table forbids is refused by the store, with nothing written`, forbidden > 40 && wrong.length === 0, wrong.join("; "));
  });

  await scene("the store: what a decision saw is compared in the write itself", async () => {
    // A look decides from the copy of the order it was handed. By the time it
    // writes, another look or the browser may have changed the order: then
    // the decision was about an order that no longer is, and is not made.
    const store = createMemoryOrderStore();
    async function notMade(name: string, id: string, input: MoveInput, guard: MoveGuard) {
      const standing = await store.get(id);
      const before = [store.events.length, store.notifications.length];
      const out = await store.move(id, input, T0 + 90_000, guard);
      check(`not made: ${name}`, !out.ok && out.tradeUsed === undefined && eq(out.current, standing) && eq(await store.get(id), standing) && eq([store.events.length, store.notifications.length], before), show(out));
    }

    const a = await must(store);
    await store.setPending(a.id, T0 + 1_000, 89.9, T0 + 1_000);
    await notMade("a trigger that confirmed another first sighting than the one on the order", a.id, fires(89, true), { pendingSince: T0 });
    await notMade("a trigger decided when the order had no sighting", a.id, fires(89, true), { pendingSince: null });
    await notMade("a trigger decided when the order had been ready once more", a.id, fires(89, true), { pendingSince: T0 + 1_000, triggerCount: 1 });
    const fired = await store.move(a.id, fires(89, true), T0 + 12_000, { pendingSince: T0 + 1_000, triggerCount: 0 });
    check("the same trigger, decided on the order as it is, is made", fired.ok && fired.order.status === "triggered");
    await notMade("a 'the price went back' decided before the order last became ready", a.id, { type: "rearm" }, { triggerCount: 0 });
    check("... and one decided since is", (await store.move(a.id, { type: "rearm" }, T0 + 80_000, { triggerCount: 1 })).ok);
    await notMade("a trigger on a sighting that has since been dropped", a.id, fires(89, true), { pendingSince: T0 + 1_000 });

    const b = await slid(store, "c", { address: "Mint2" });
    await store.keepReport(b.id, "c", null, T0 + 5_000);
    const ends: [string, MoveInput][] = [
      ["letting a slide go", { type: "release", attention: "unconfirmed-attempt", endedAt: T0 + 90_000 }],
      ["giving up on a slide", { type: "fail", reason: "unconfirmed", endedAt: T0 + 90_000 }],
    ];
    for (const [what, input] of ends) {
      await notMade(`${what}, decided while its browser had said nothing, once it has`, b.id, input, { claimId: "c", reportedAt: null });
      await notMade(`${what}, decided on an older word of its browser's`, b.id, input, { claimId: "c", reportedAt: T0 + 4_000 });
    }
    const seen = await store.move(b.id, ends[0][1], T0 + 90_000, { claimId: "c", reportedAt: T0 + 5_000 });
    check("decided on its browser's last word, it is made", seen.ok && seen.order.status === "triggered");

    // A slide, on an order that another one has been made of since.
    await notMade("a slide decided when the order had never been slid on", b.id, { type: "claim", claimId: "late", attention: null }, { fillAttempts: 0 });
    await notMade("a slide decided when the last one had left no warning, and now has", b.id, { type: "claim", claimId: "late", attention: null }, { fillAttempts: 1, attention: null });
    check("... and one that knows of the slide before it, and of its warning, is", (await store.move(b.id, { type: "claim", claimId: "next", attention: "unconfirmed-attempt" }, T0 + 95_000, { fillAttempts: 1, attention: "unconfirmed-attempt" })).ok);
  });

  await scene("the store: what each move of a slide keeps and what it clears", async () => {
    const store = createMemoryOrderStore();
    const o = await must(store);
    const fill = (x: OrderRecord | null) => x && { claim: x.fillClaimId, started: x.fillStartedAt, ended: x.fillEndedAt, tries: x.fillAttempts, reportedAt: x.fillReportedAt, told: x.fillReportedRef, by: x.fillRef, warning: x.attention };
    const now = async () => fill(await store.get(o.id));
    await store.move(o.id, fires(89), T0 + 10_000);
    await store.move(o.id, { type: "claim", claimId: "c1", attention: null }, T0 + 20_000);
    check("a slide: its claim, when it began, one attempt, nothing said of it", eq(await now(), { claim: "c1", started: T0 + 20_000, ended: null, tries: 1, reportedAt: null, told: null, by: null, warning: null }), show(await now()));
    await store.keepReport(o.id, "c1", "sig:one", T0 + 25_000);
    await store.move(o.id, { type: "release", attention: "unconfirmed-attempt", endedAt: T0 + 28_000 }, T0 + 30_000);
    check("let go: the claim and what the browser said are cleared, and WHEN IT BEGAN IS KEPT, and when it was over, for a trade that turns up late", eq(await now(), { claim: null, started: T0 + 20_000, ended: T0 + 28_000, tries: 1, reportedAt: null, told: null, by: null, warning: "unconfirmed-attempt" }), show(await now()));

    await store.move(o.id, { type: "recover", claimId: "c2", ref: "sig:late" }, T0 + 400_000);
    check("taken back: the same slide, not a new one. When it began, when it ended and the count stand; the trade it was told of is written", eq(await now(), { claim: "c2", started: T0 + 20_000, ended: T0 + 28_000, tries: 1, reportedAt: T0 + 400_000, told: "sig:late", by: null, warning: "unconfirmed-attempt" }), show(await now()));
    check("... with a history line of its own", store.events[store.events.length - 1].type === "recovered" && store.events[store.events.length - 1].move === "recover");
    check("(none of that has rung)", store.notifications.length === 0);
    const told = await store.move(o.id, { type: "release", attention: "unconfirmed-attempt", endedAt: T0 + 410_000, notify: true }, T0 + 410_000);
    check("let go by the server, its owner is told in the same write: a bell row, its id handed back and on the history line", told.ok && eq(store.notifications, [{ id: told.notificationId, userId: "ann", orderId: o.id, at: T0 + 410_000 }]) && store.events[store.events.length - 1].notificationId === told.notificationId, show(told));

    check("... and let go a second time, it was still over when it first was", (await store.get(o.id))?.fillEndedAt === T0 + 28_000);

    await store.move(o.id, { type: "claim", claimId: "c3", attention: "unconfirmed-attempt" }, T0 + 500_000);
    check("a second slide writes its own time over the first's, and starts with no end and nothing said. A warning about the slide before it stands, where that is not settled", eq(await now(), { claim: "c3", started: T0 + 500_000, ended: null, tries: 2, reportedAt: null, told: null, by: null, warning: "unconfirmed-attempt" }), show(await now()));
    await store.move(o.id, { type: "release", attention: null, endedAt: T0 + 501_000 }, T0 + 501_000);
    await store.move(o.id, { type: "claim", claimId: "c4", attention: null }, T0 + 502_000);
    check("... and is gone once a slide begins with it settled", eq(await now(), { claim: "c4", started: T0 + 502_000, ended: null, tries: 3, reportedAt: null, told: null, by: null, warning: null }), show(await now()));
    await store.keepReport(o.id, "c4", "sig:two", T0 + 510_000);
    const bells = store.notifications.length;
    const failed = await store.move(o.id, { type: "fail", reason: "unconfirmed", endedAt: T0 + 600_000 }, T0 + 5_000_000);
    check("given up on: the trade it was told of stays as its record, and it holds none; when its slide was over is kept", failed.ok && failed.order.status === "failed" && failed.order.closeReason === "unconfirmed" && eq(fill(failed.order), { claim: null, started: T0 + 502_000, ended: T0 + 600_000, tries: 3, reportedAt: T0 + 510_000, told: "sig:two", by: null, warning: null }), show(failed));
    check("... and its owner is told in the same write: a bell row, its id handed back and on the history line", failed.ok && store.notifications.length === bells + 1 && eq(store.notifications[bells], { id: failed.notificationId, userId: "ann", orderId: o.id, at: T0 + 5_000_000 }) && store.events[store.events.length - 1].notificationId === failed.notificationId);

    // Taken back from waiting: the price had gone back since, and a count of
    // sightings had begun again.
    const w = await slid(store, "w1", { address: "Mint2" }, T0 + 1_000);
    await store.move(w.id, { type: "release", attention: null, endedAt: T0 + 2_000 }, T0 + 2_000);
    await store.move(w.id, { type: "rearm" }, T0 + 3_000);
    await store.setPending(w.id, T0 + 4_000, 90, T0 + 4_000);
    const back = await store.move(w.id, { type: "recover", claimId: "w2", ref: null }, T0 + 5_000);
    check("a slide is taken back from an order that is waiting again too, and the count begun meanwhile is dropped", back.ok && back.order.status === "filling" && back.order.fillStartedAt === T0 + 1_000 && back.order.pendingSince === null && back.order.pendingPriceUsd === null && back.order.fillReportedAt === T0 + 5_000 && back.order.fillReportedRef === null, show(back));
  });

  await scene("the store: a fill cancels what shares its link", async () => {
    const store = createMemoryOrderStore();
    const limit = await must(store);
    const tp = await must(store, exit("take-profit"));
    const sl = await must(store, exit("stop-loss"));
    const otherAsset = await must(store, exit("stop-loss", { address: "Mint2" }));
    const bobs = await must(store, exit("stop-loss", { userId: "bob" }));
    await store.move(tp.id, fires(150), T0);
    await store.move(tp.id, { type: "claim", claimId: "c", attention: null }, T0 + 1_000);
    const out = await store.move(tp.id, { type: "fill", ref: "sig:tp", at: T0 + 1_500, priceUsd: 151, tokensRaw: 7n, quoteRaw: 9n, tokens: null, usd: null, wallet: null }, T0 + 2_000, { claimId: "c" });
    check("the fill happened", out.ok && out.order.status === "filled" && out.order.fillRef === "sig:tp" && out.order.filledAt === T0 + 1_500 && out.order.filledTokensRaw === 7n && out.order.filledQuoteRaw === 9n && out.order.closedAt === T0 + 2_000);
    const stop = await store.get(sl.id);
    check("its stop is cancelled with it, as partner-filled, and handed back", out.ok && stop?.status === "cancelled" && stop.closeReason === "partner-filled" && stop.closedAt === T0 + 2_000 && eq(out.cancelledPartners, [stop]), show(out.ok ? out.cancelledPartners : out));
    check("... with its own history line", eq(store.events.filter((e) => e.orderId === sl.id).map((e) => [e.type, e.detail, e.at]), [["placed", null, T0], ["cancelled", "partner-filled", T0 + 2_000]]));
    check("the limit order, the stop on another asset and another account's stop are untouched", [limit, otherAsset, bobs].every((o) => eq(store.all().find((x) => x.id === o.id), o)));

    // A partner that is itself mid-fill is left alone.
    const tp2 = await must(store, exit("take-profit", { address: "Mint5" }));
    const sl2 = await must(store, exit("stop-loss", { address: "Mint5" }));
    for (const o of [tp2, sl2]) {
      await store.move(o.id, fires(), T0);
      await store.move(o.id, { type: "claim", claimId: `c-${o.id}`, attention: null }, T0);
    }
    const second = await store.move(tp2.id, fillBy("sig:tp2"), T0);
    check("a partner that is mid-fill is left alone: only proof ends a fill", second.ok && eq(second.cancelledPartners, []) && (await store.get(sl2.id))?.status === "filling");

    // One trade proves one order, and a refused fill changes nothing.
    const tp3 = await must(store, exit("take-profit", { address: "Mint6" }));
    const sl3 = await must(store, exit("stop-loss", { address: "Mint6" }));
    await store.move(tp3.id, fires(), T0);
    await store.move(tp3.id, { type: "claim", claimId: "c3", attention: null }, T0);
    const standing = store.all();
    const lines = store.events.length;
    const twice = await store.move(tp3.id, fillBy("sig:tp"), T0);
    check("a fill by a trade that already fills another order is not made, and says why", eq(twice, { ok: false, current: standing.find((o) => o.id === tp3.id), tradeUsed: true }), show(twice));
    check("... and leaves everything as it was: the order still filling, its stop still armed", eq(store.all(), standing) && store.events.length === lines && (await store.get(sl3.id))?.status === "open");
    const gone = await store.move(tp3.id, fillBy("sig:tp"), T0, { claimId: "an-older-claim" });
    check("asked under a claim that is gone, it is told only that: the slide is no longer its own", !gone.ok && gone.tradeUsed === undefined);

    // A proof with no usable time is kept with the time it was found.
    const timeless = await store.move(tp3.id, fillBy("sig:tp3", Number.NaN), T0 + 8_000);
    check("a proof with no usable time is kept with the time it was found", timeless.ok && timeless.order.status === "filled" && timeless.order.filledAt === T0 + 8_000, show(timeless));
    const lastOf9999 = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
    const d = await slid(store, "c-d", { address: "Mint7" });
    const e = await slid(store, "c-e", { address: "Mint7" });
    const far = [await store.move(d.id, fillBy("sig:far", lastOf9999), T0 + 8_000), await store.move(e.id, fillBy("sig:farther", lastOf9999 + 1), T0 + 8_000)];
    check("... and so is one dated past the last year a table can keep, though not one in that year", eq(far.map((r) => r.ok && r.order.filledAt), [lastOf9999, T0 + 8_000]), show(far));

    // A filled order holds the trade that proves it: "none" is not one.
    const f = await slid(store, "c-f", { address: "Mint7" });
    const unnamed = store.all();
    check("a fill by a trade with no name fails outright, and changes nothing", (await rejection(() => store.move(f.id, fillBy(""), T0))) !== null && eq(store.all(), unnamed));
  });

  await scene("the store: the watcher's bookkeeping", async () => {
    const store = createMemoryOrderStore();
    const a = await must(store);
    const b = await must(store);
    const c = await must(store);
    check("a count starts on a waiting order", (await store.setPending(a.id, T0 + 1_000, 89.9, T0 + 1_500)) === true);
    const counting = await store.get(a.id);
    check("... with when and at what price", counting?.pendingSince === T0 + 1_000 && counting.pendingPriceUsd === 89.9 && counting.status === "open");
    check("a later first sighting starts it again", (await store.setPending(a.id, T0 + 200_000, 89.8, T0 + 200_000)) && (await store.get(a.id))?.pendingSince === T0 + 200_000);
    await store.move(b.id, fires(90), T0);
    const readyB = await store.get(b.id);
    check("no count starts on an order that is no longer waiting", (await store.setPending(b.id, T0, 90, T0)) === false && eq(await store.get(b.id), readyB));
    check("... or on one that does not exist", (await store.setPending("nope", T0, 90, T0)) === false);

    // A reading drops only a count that is no newer than itself: two looks can
    // overlap, and the slower one's reading is the older.
    await store.clearPending([a.id], T0 + 300_000, T0 + 199_999);
    check("a count started by a NEWER sighting than the reading is kept", (await store.get(a.id))?.pendingSince === T0 + 200_000 && (await store.get(a.id))?.pendingPriceUsd === 89.8);
    await store.clearPending([a.id, b.id, c.id, "nope"], T0 + 300_000, T0 + 200_000);
    const cleared = await store.get(a.id);
    check("one no newer than it is dropped", cleared?.pendingSince === null && cleared.pendingPriceUsd === null && cleared.status === "open");
    check("... and orders with none, or no longer waiting, are left exactly as they were", eq(await store.get(b.id), readyB) && eq(await store.get(c.id), c));

    await store.stampChecked([a.id, b.id], T0 + 400_000, { priceUsd: 95, observedAt: T0 + 399_000 });
    const stamped = await store.get(a.id);
    check("a look with a fresh price records the look, the price and when the price was read", stamped?.lastCheckedAt === T0 + 400_000 && stamped.lastPriceUsd === 95 && stamped.lastPriceAt === T0 + 399_000);
    await store.stampChecked([a.id], T0 + 500_000, null);
    const blind = await store.get(a.id);
    check("a look with no usable price records the look and keeps the older price and its time", blind?.lastCheckedAt === T0 + 500_000 && blind.lastPriceUsd === 95 && blind.lastPriceAt === T0 + 399_000);
    check("an order that was not named is not stamped", (await store.get(c.id))?.lastCheckedAt === null);
    check("stamping changes nothing else about an order", eq(unstamped(blind as OrderRecord), unstamped(cleared as OrderRecord)));

    // Two looks can overlap, and the slower one's reading is the older.
    await store.stampChecked([a.id], T0 + 510_000, { priceUsd: 70, observedAt: T0 + 398_999 });
    check("a reading older than the one the order was last judged against is not laid over it", eq(await store.get(a.id), blind));
    check("... nor does a sighting older than that reading start a count", (await store.setPending(a.id, T0 + 398_999, 70, T0 + 510_000)) === false && eq(await store.get(a.id), blind));
    check("the same reading again is recorded, and may start one", (await store.setPending(a.id, T0 + 399_000, 95, T0 + 520_000)) && (await store.get(a.id))?.pendingSince === T0 + 399_000);

    await store.move(c.id, { type: "cancel", reason: "user" }, T0 + 600_000);
    const ended = await store.get(c.id);
    await store.stampChecked([c.id, "nope"], T0 + 700_000, { priceUsd: 95, observedAt: T0 + 700_000 });
    check("a look is not recorded on an order that has ended", eq(await store.get(c.id), ended));

    // An order that is mid-fill is another call's to write: a look that
    // stamps many at once passes it over. The search for its own trade names
    // it alone.
    const held = await slid(store, "c-held", { address: "Mint2" });
    const beside = await must(store, { address: "Mint2" });
    const flying = await store.get(held.id);
    await store.stampChecked([held.id, beside.id], T0 + 710_000, { priceUsd: 95, observedAt: T0 + 710_000 });
    check("one that is mid-fill is passed over when it is named with others", eq(await store.get(held.id), flying) && (await store.get(beside.id))?.lastCheckedAt === T0 + 710_000);
    await store.stampChecked([held.id], T0 + 720_000, null);
    check("... and stamped when it is named alone", (await store.get(held.id))?.lastCheckedAt === T0 + 720_000);
    check("none of this wrote a history line", store.events.every((e) => e.type === "placed" || e.move !== null));
  });

  await scene("the store: what a browser reports is kept, and holds nothing", async () => {
    const store = createMemoryOrderStore();
    const a = await must(store);
    const b = await must(store, { userId: "bob" });
    for (const o of [a, b]) await store.move(o.id, fires(90), T0);
    check("nothing is kept on an order that is not mid-fill", (await store.keepReport(a.id, "c-a", "sig:one", T0)) === false);
    await store.move(a.id, { type: "claim", claimId: "c-a", attention: null }, T0);
    await store.move(b.id, { type: "claim", claimId: "c-b", attention: null }, T0);
    const standing = await store.get(a.id);
    check("nor under a claim that is not the one in flight", (await store.keepReport(a.id, "c-older", "sig:one", T0)) === false && eq(await store.get(a.id), standing));
    check("nor on an order that does not exist", (await store.keepReport("nope", "c-a", "sig:one", T0)) === false);

    // A trade of Sigma's own is named BEFORE it is sent, and one whose order has
    // come to its end, or does not fill by itself any more, is not sent. What a
    // browser says is of a trade that is out already: that is kept either way.
    const c0 = await slid(store, "c-0", { userId: "cat", expiresAt: T0 + 60_000 });
    check("a trade that is not sent yet is not named on an order that is its owner's to fill", (await store.keepReport(c0.id, "c-0", "sig:own", T0 + 1, true)) === false && (await store.get(c0.id))?.fillReportedRef === null);
    await store.handTo("cat", [c0.id], "notify", "signer", T0);
    check("... and it is on one that fills by itself, while that has time left", (await store.keepReport(c0.id, "c-0", "sig:own", T0 + 59_999, true)) === true);
    check("... and not from its end on", (await store.keepReport(c0.id, "c-0", "sig:own-2", T0 + 60_000, true)) === false && (await store.get(c0.id))?.fillReportedRef === "sig:own");
    check("... while what a browser says is kept all the same", (await store.keepReport(c0.id, "c-0", "sig:sent", T0 + 60_000)) === true && (await store.get(c0.id))?.fillReportedRef === "sig:sent");
    await store.handTo("ann", [a.id], "notify", "signer", T0);
    check("an order with no end date has no end to come", (await store.keepReport(a.id, "c-a", "sig:one", T0 + 10 ** 9, true)) === true);

    check("under the claim in flight it is kept, with when it was said", (await store.keepReport(a.id, "c-a", "sig:one", T0 + 1_000)) === true);
    const told = await store.get(a.id);
    check("... as what the browser said, not as proof: the order is still filling, and filled by nothing", told?.status === "filling" && told.fillReportedRef === "sig:one" && told.fillReportedAt === T0 + 1_000 && told.fillRef === null);
    check("a later word with no name moves the time and keeps the name", (await store.keepReport(a.id, "c-a", null, T0 + 2_000)) && (await store.get(a.id))?.fillReportedRef === "sig:one" && (await store.get(a.id))?.fillReportedAt === T0 + 2_000);
    check("a later name takes the earlier one's place", (await store.keepReport(a.id, "c-a", "sig:two", T0 + 3_000)) && (await store.get(a.id))?.fillReportedRef === "sig:two");

    // Nobody holds a trade's name by saying it first: it is refused to no one.
    check("another account's order can be told the very same trade", (await store.keepReport(b.id, "c-b", "sig:two", T0 + 500)) && (await store.get(b.id))?.fillReportedRef === "sig:two");
    check("... and that stops nothing: the trade still fills the order it is proved for", (await store.move(a.id, fillBy("sig:two"), T0 + 4_000, { claimId: "c-a" })).ok && (await store.get(a.id))?.fillRef === "sig:two");
    const bobs = await store.get(b.id);
    const second = await store.move(b.id, fillBy("sig:two"), T0 + 4_000, { claimId: "c-b" });
    check("only the FILL holds it: from then on it fills no other order", !second.ok && second.tradeUsed === true && eq(await store.get(b.id), bobs));
    await store.move(b.id, { type: "fail", reason: "unconfirmed", endedAt: T0 + 5_000 }, T0 + 5_000);
    const c = await slid(store, "c-c");
    check("an order that failed holds nothing either, whatever it had been told", (await store.keepReport(b.id, "c-b", "sig:three", T0)) === false && (await store.move(c.id, fillBy("sig:three"), T0)).ok);
    check("a report writes no history line by itself", store.events.every((e) => e.type === "placed" || e.type === "handed" || e.move !== null));

    await store.note(c.id, "reported", "the wallet said it was sent", T0 + 9_000);
    check("a note is a history line that is not a move", eq(store.events[store.events.length - 1], { orderId: c.id, type: "reported", detail: "the wallet said it was sent", at: T0 + 9_000, priceUsd: null, notificationId: null, move: null }));
    check("a note for an order that does not exist fails", (await rejection(() => store.note("nope", "reported", null, T0))) !== null);
  });

  await scene("the store: the lists", async () => {
    const store = createMemoryOrderStore();
    const here = SCOPE;
    const solana = await must(store, {}, T0);
    const otherCluster = await must(store, { cluster: MAIN_SCOPE.cluster }, T0 + 1);
    const hood = await must(store, { chain: "robinhood", address: "0xaa", evmChainId: SCOPE.evmChainId, cluster: null }, T0 + 2);
    const otherHood = await must(store, { chain: "robinhood", address: "0xaa", evmChainId: OTHER_EVM, cluster: null }, T0 + 3);
    const aStock = await must(store, { assetKind: "stock", chain: "base", address: "0xbb", evmChainId: null, cluster: null, sharesPerToken: 1 }, T0 + 4);
    const bobs = await must(store, { userId: "bob" }, T0 + 5);
    const elsewhere = await must(store, { chain: "base", address: "0xcc", evmChainId: null, cluster: null }, T0 + 6);
    const ids = (list: OrderRecord[]) => list.map((o) => o.id);

    // Whose orders a deployment sees.
    check("a watcher's orders: this cluster's, this Robinhood network's, and every stock", eq(ids(await store.listLive(100, here)), [solana.id, hood.id, aStock.id, bobs.id].sort()));
    check("the other network's watcher sees the other half, and the stock too", eq(ids(await store.listLive(100, MAIN_SCOPE)), [otherCluster.id, otherHood.id, aStock.id].sort()));
    check("with no Robinhood network here, no Robinhood order is this deployment's", eq(ids(await store.listLive(100, { evmChainId: null, cluster: "devnet" })), [solana.id, aStock.id, bobs.id].sort()));
    check("a launch on a chain no deployment watches is nobody's", !ids(await store.listLive(100, here)).includes(elsewhere.id));

    // The watcher walks its orders by id, a page at a time.
    const all = ids(await store.listLive(100, here));
    await store.stampChecked([all[3]], T0 + 20_000, null);
    await store.stampChecked([all[0]], T0 + 50_000, null);
    check("they come in the order of their ids, whichever was looked at last", eq(ids(await store.listLive(100, here)), all));
    check("a limit takes from the front, and none at all for a limit of nothing", eq(ids(await store.listLive(2, here)), all.slice(0, 2)) && (await store.listLive(0, here)).length === 0);
    check("the next page starts after the last id of the one before", eq(ids(await store.listLive(2, here, all[1])), all.slice(2)) && eq(ids(await store.listLive(100, here, all[3])), []) && eq(ids(await store.listLive(100, here, null)), all));
    await store.move(hood.id, fires(90), T0);
    await store.move(hood.id, { type: "claim", claimId: "c", attention: null }, T0);
    await store.move(bobs.id, { type: "cancel", reason: "user" }, T0);
    check("an order mid-fill is still the watcher's; an ended one is not", eq(ids(await store.listLive(100, here)), [solana.id, hood.id, aStock.id].sort()));

    // One account's orders.
    const mine = { scope: here, limit: 100 };
    check("an account's orders: only its own, of this deployment's networks, newest first", eq(ids(await store.listForUser("ann", mine)), [aStock.id, hood.id, solana.id]), show(ids(await store.listForUser("ann", mine))));
    check("another account's list is its own", eq(ids(await store.listForUser("bob", mine)), [bobs.id]) && (await store.listForUser("nobody", mine)).length === 0);
    check("by status", eq(ids(await store.listForUser("ann", { ...mine, statuses: ["filling"] })), [hood.id]) && eq(ids(await store.listForUser("bob", { ...mine, statuses: ["open", "triggered", "filling"] })), []));
    check("by asset", eq(ids(await store.listForUser("ann", { ...mine, asset: { chain: "solana", address: "Mint1" } })), [solana.id]) && eq(ids(await store.listForUser("ann", { ...mine, asset: { chain: "solana", address: "Mint9" } })), []));
    check("a limit takes the newest", eq(ids(await store.listForUser("ann", { ...mine, limit: 2 })), [aStock.id, hood.id]) && (await store.listForUser("ann", { ...mine, limit: 0 })).length === 0);
    const twins = createMemoryOrderStore();
    const one = await must(twins, {}, T0);
    const two = await must(twins, {}, T0);
    check("two placed in the same millisecond: the later first", eq(ids(await twins.listForUser("ann", mine)), [two.id, one.id]));
  });

  await scene("the store: a walk over the pages meets every order once", async () => {
    const store = createMemoryOrderStore();
    const placed: string[] = [];
    for (let i = 0; i < 9; i += 1) placed.push((await must(store, { address: `Mint${i}` })).id);
    const met: string[] = [];
    let after: string | null = null;
    for (;;) {
      const page: OrderRecord[] = await store.listLive(2, SCOPE, after);
      if (page.length === 0) break;
      met.push(...page.map((o) => o.id));
      after = page[page.length - 1].id;
      // Between two pages: what was just met is stamped (every look does), one
      // of it is cancelled, and new orders come in behind the walk.
      await store.stampChecked(met, T0 + met.length * SEC, null);
      await store.move(page[0].id, { type: "cancel", reason: "user" }, T0);
      if (placed.length < 12) placed.push((await must(store, { address: `Mint${placed.length}` })).id);
    }
    check("... however much is written between two of them", eq(met, placed) && new Set(met).size === 12, show(met));
  });

  await scene("the store: a write that fails", async () => {
    const store = createMemoryOrderStore();
    const a = await must(store);
    const b = await must(store);
    const standing = store.all();
    const lines = store.events.length;
    store.failNext("move", { orderId: a.id });
    check("a failure armed for one order does not touch another's write", (await store.move(b.id, fires(90), T0)).ok && store.armed() === 1);
    check("the armed write fails", (await rejection(() => store.move(a.id, fires(90, true), T0))) !== null && store.armed() === 0);
    check("... having written nothing: no status, no bell row, no history line", eq(await store.get(a.id), standing[0]) && store.notifications.length === 0 && store.events.length === lines + 1);
    check("the next try goes through", (await store.move(a.id, fires(90, true), T0)).ok);
    store.failNext("stampChecked", { times: 2 });
    const twice = [await rejection(() => store.stampChecked([a.id], T0, null)), await rejection(() => store.stampChecked([a.id], T0, null)), await rejection(() => store.stampChecked([a.id], T0, null))];
    check("a failure can be armed for more than one call, and then it is spent", twice[0] !== null && twice[1] !== null && twice[2] === null);

    // What another request did in between.
    let ran = 0;
    store.beforeNext("move", async () => {
      ran += 1;
      await store.move(b.id, { type: "cancel", reason: "user" }, T0);
    }, { orderId: b.id });
    const lost = await store.move(b.id, { type: "claim", claimId: "c", attention: null }, T0);
    check("what happened in between is what the move meets", ran === 1 && !lost.ok && lost.current?.status === "cancelled" && store.armed() === 0);
  });
}

// ─────────────────────────── the script itself ───────────────────────────

async function theScript() {
  await scene("the script: every asset is written in its stored form", async () => {
    const w = world();
    const every = [MEME, GRAD, RH, PAIRED, PENDING, FAILED, STOCK, STOCK_BASE, STOCK_RH, OUTSIDE, RH_ELSEWHERE, ELSEWHERE];
    const off = every.filter((a) => !eq(w.assets.normalize(a), a));
    check("each scripted asset is one the resolver takes as it is", off.length === 0, show(off));
    check("the page's own key for a token is not an address", w.assets.normalize({ chain: "solana", address: `solana:${MEME.address}` }) === null);
    check("two signatures or two hashes made for a check are never the same", new Set(Array.from({ length: 500 }, (_, i) => sig(i))).size === 500 && new Set(Array.from({ length: 500 }, (_, i) => hash(i))).size === 500);
  });
}

// ─────────────────────────── placing ───────────────────────────

async function placing() {
  await scene("placing: each kind on a launch", async () => {
    const w = world();
    const buy = await place(w, "ann", MEME, "limit-buy", 90);
    check(
      "a limit buy, as its owner is sent it",
      eq(buy, {
        order: {
          id: buy.order.id,
          kind: "limit-buy",
          side: "buy",
          status: "open",
          asset: { kind: "launch", chain: "solana", address: MEME.address, label: "MEME" },
          levelUsd: "90",
          sizeUsd: "25",
          sizePct: null,
          sizeTokens: null,
          tpPct: null,
          slPct: null,
          parentId: null,
          held: false,
          slippageBps: ORDER_SLIPPAGE_BPS,
          placedPriceUsd: "100",
          linkId: null,
          expiresAt: iso(T0 + LIMIT_ORDER_LASTS_MS),
          askedAt: iso(T0),
          createdAt: iso(T0),
          watch: { lastPriceUsd: "100", lastPriceAt: iso(T0) },
          trigger: { at: null, priceUsd: null, count: 0 },
          fill: { startedAt: null, reported: false, ref: null, filledAt: null, tokens: null, usd: null, priceUsd: null },
          closed: { at: null, reason: null },
          executor: "notify",
          fillsItself: false,
        },
        replayed: false,
        replacedId: null,
      } satisfies PlacedOrder),
      show(buy)
    );
    const kept = await record(w, buy.order.id);
    check("it is kept on the account that placed it, on this deployment's own cluster", kept.userId === "ann" && kept.cluster === SCOPE.cluster && kept.evmChainId === null && kept.assetKind === "launch");

    const sell = await place(w, "ann", MEME, "limit-sell", 110);
    check("a limit sell by share", sell.order.side === "sell" && sell.order.sizePct === 25 && sell.order.sizeUsd === null && sell.order.levelUsd === "110" && sell.order.linkId === null);
    const sellUsd = await place(w, "ann", MEME, "limit-sell", 120, { sizePct: undefined, sizeUsd: 250.5 });
    check("a limit sell in dollars", sellUsd.order.sizeUsd === "250.5" && sellUsd.order.sizePct === null);
    const tp = await place(w, "ann", MEME, "take-profit", 150);
    check("a take profit sells all of it unless less is asked, and stands alone", tp.order.side === "sell" && tp.order.sizePct === 100 && tp.order.sizeUsd === null && tp.order.linkId === null);
    const sl = await place(w, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
    const tpNow = value(await w.svc.get("ann", tp.order.id), "reading the take profit");
    check("a stop loss on half, linked to the take profit beside it", sl.order.sizePct === 50 && sl.order.linkId !== null && tpNow.linkId === sl.order.linkId, show([tpNow.linkId, sl.order.linkId]));
    check("the two limit orders stay unlinked", (await record(w, buy.order.id)).linkId === null && (await record(w, sell.order.id)).linkId === null);

    check("each has one history line: placed", [buy, sell, sellUsd, tp, sl].every((p) => eq(names(w, p.order.id), ["placed"])));
    check("no bell rings for a placement", w.store.notifications.length === 0 && w.bell.rung.length === 0);

    const all = value(await w.svc.list("ann"), "the list");
    check("the account's list is its orders, newest first", eq(all.map((o) => o.id), [sl, tp, sellUsd, sell, buy].map((p) => p.order.id)));
    check("the list can be asked for one asset", value(await w.svc.list("ann", { asset: MEME }), "the list").length === 5 && value(await w.svc.list("ann", { asset: GRAD }), "the list").length === 0);
    check("one order can be read by its id", eq(value(await w.svc.get("ann", buy.order.id), "the order"), buy.order));
    check(
      "what the server says of itself goes with it",
      eq(w.svc.system(), { placing: true, watching: true, executor: "notify", fillsWhileAway: false, checkEverySeconds: SWEEP_EVERY_MS / 1000 })
    );
  });

  await scene("placing: what a request cannot set", async () => {
    const w = world();
    // Everything here is something a browser might send and the server must
    // take from its own records or not at all.
    const p = await place(w, "ann", MEME, "limit-buy", 90, {
      userId: "mallory",
      label: "FAKE",
      status: "filled",
      executor: "auto",
      linkId: "mine",
      cluster: "mainnet-beta",
      evmChainId: 1,
      placedPriceUsd: 5,
      priceUsd: 5,
      fillRef: "sig:whatever",
      fillReportedRef: "sig:whatever",
      triggerCount: 49,
    });
    const o = await record(w, p.order.id);
    check("the account is the caller's, whatever the body says", o.userId === "ann");
    check("the ticker is the server's own, never the request's", o.label === "MEME" && p.order.asset.label === "MEME");
    check("the network is the server's own", o.cluster === SCOPE.cluster && o.evmChainId === null);
    check("it starts open, unlinked, unfilled, and with the server's price", o.status === "open" && o.linkId === null && o.fillRef === null && o.fillReportedRef === null && o.triggerCount === 0 && o.placedPriceUsd === 100 && o.executor === "notify");
  });

  await scene("placing: the other things that trade", async () => {
    const w = world();
    const grad = await place(w, "ann", GRAD, "stop-loss", 80);
    check("a graduated launch takes an order", grad.order.status === "open" && grad.order.asset.label === "GRAD");

    // A Robinhood address arrives in whatever case the page had it.
    const loud = { chain: "robinhood", address: `0x${RH.address.slice(2).toUpperCase()}` };
    const hood = await place(w, "ann", loud, "limit-sell", 110);
    const kept = await record(w, hood.order.id);
    check("a Robinhood launch is kept by its address in small letters, on this deployment's own network", kept.address === RH.address && kept.chain === "robinhood" && kept.evmChainId === SCOPE.evmChainId && kept.cluster === null);
    check("... and is found again however the address is written", value(await w.svc.list("ann", { asset: loud }), "the list").length === 1 && value(await w.svc.list("ann", { asset: RH }), "the list").length === 1);

    const nvda = await place(w, "ann", STOCK, "limit-buy", 90);
    const stockKept = await record(w, nvda.order.id);
    check("a limit buy on a stock is kept as a stock's, on no network of its own", nvda.order.asset.kind === "stock" && nvda.order.asset.label === "NVDAX" && stockKept.evmChainId === null && stockKept.cluster === null);
    check("a stock on Base too", (await place(w, "ann", STOCK_BASE, "limit-buy", 90)).order.asset.label === "TSLAX");
    const floor = await w.svc.place("ann", body(STOCK, "limit-buy", 90, { sizeUsd: MIN_STOCK_ORDER_USD - 0.01 }));
    check("a stock buy under the stock's own floor is refused, in the floor's own words", !floor.ok && floor.refusal.code === "INVALID_SIZE" && floor.refusal.message === "The smallest order is $2.", show(floor));
    check("... and at the floor it is kept", (await w.svc.place("ann", body(STOCK, "limit-buy", 90, { sizeUsd: MIN_STOCK_ORDER_USD }))).ok);
    check("the same dollars on a launch are fine", (await w.svc.place("ann", body(MEME, "limit-buy", 90, { sizeUsd: MIN_STOCK_ORDER_USD - 0.01 }))).ok);

    const until = T0 + 30 * MIN;
    const dated = await place(w, "ann", MEME, "limit-buy", 85, { expiresAt: iso(until), slippageBps: 150 });
    check("an end date of the owner's own is kept; what a request says of slippage is not", dated.order.expiresAt === iso(until) && dated.order.slippageBps === ORDER_SLIPPAGE_BPS);
    const odd = await place(w, "ann", GRAD, "limit-buy", 31.25);
    check("a level is sent back as the text of itself", odd.order.levelUsd === "31.25");
  });

  await scene("the list: every live order, then the newest that ended", async () => {
    // An order that can still ring its owner's bell must never be missing
    // from their list because two hundred newer ones have ended.
    const w = world();
    const old = await place(w, "ann", MEME, "stop-loss", 50);
    const ended: string[] = [];
    for (let i = 0; i < 201; i += 1) {
      w.advance(SEC);
      const id = (await place(w, "ann", [MEME, GRAD, RH][i % 3], "limit-buy", 40)).order.id;
      value(await w.svc.cancel("ann", id), "the cancel");
      ended.push(id);
    }
    const list = value(await w.svc.list("ann"), "the list").map((o) => o.id);
    check("201 orders ended since: the old live one is still in the list, in its own place", eq(list, [...ended.slice(1).reverse(), old.order.id]), `${list.length} orders, the live one ${list.includes(old.order.id) ? "in it" : "MISSING"}`);
    check("the live list is the live one alone", eq(value(await w.svc.list("ann", { liveOnly: true }), "the live list").map((o) => o.id), [old.order.id]));
    // And it ends itself, the oldest of them all, last: that is the news.
    w.advance(SEC);
    value(await w.svc.cancel("ann", old.order.id), "the cancel");
    const after = value(await w.svc.list("ann"), "the list").map((o) => o.id);
    check("the oldest of them ends after them all: it is in the list, and the one that ended longest ago has made room", eq(after, [...ended.slice(2).reverse(), old.order.id]), `${after.length} orders, the last to end ${after.includes(old.order.id) ? "in it" : "MISSING"}`);

    // The list is two reads. One that ends between them is in both.
    const twice = world();
    const ending = await place(twice, "ann", MEME, "stop-loss", 50);
    const staying = await place(twice, "ann", MEME, "take-profit", 150);
    twice.store.beforeNext("listForUser", () => {
      twice.store.beforeNext("listForUser", async () => void (await twice.svc.cancel("ann", ending.order.id)));
    });
    const both = value(await twice.svc.list("ann"), "the list");
    check("one that ends between the list's two reads is in it once, as it ended", twice.store.armed() === 0 && both.length === 2 && both.find((o) => o.id === ending.order.id)?.status === "cancelled" && both.find((o) => o.id === staying.order.id)?.status === "open", show(both.map((o) => [o.id, o.status])));
  });

  await scene("placing: a sub-cent token", async () => {
    const w = world();
    w.market.live(MEME, 0.00000042);
    const p = await place(w, "ann", MEME, "limit-buy", 0.00000031);
    const o = await record(w, p.order.id);
    check("a sub-cent level is kept as it was asked", o.levelUsd === 0.00000031 && o.placedPriceUsd === 0.00000042);
    check("... and the text sent for it reads back as the same level", Number(p.order.levelUsd) === 0.00000031 && Number(p.order.placedPriceUsd) === 0.00000042);
    refusedWith("a sub-cent level on the wrong side is told apart from the price", await w.svc.place("ann", body(MEME, "limit-buy", 0.00000043)), "LEVEL_NOT_UNDER_PRICE");
  });
}

// ─────────────────────────── what is refused, and why ───────────────────────────

async function refusals() {
  await scene("refusals: by what the asset is", async () => {
    const w = world();
    const cases: [string, OrderAsset, OrderKind, OrderRefusalCode][] = [
      ["a token launched outside Sigma", OUTSIDE, "limit-buy", "OUTSIDE_TOKEN"],
      ["a token launched outside Sigma, to sell", OUTSIDE, "stop-loss", "OUTSIDE_TOKEN"],
      ["a launch recorded on the other Robinhood network", RH_ELSEWHERE, "limit-buy", "WRONG_NETWORK"],
      ["a launch recorded on another Solana cluster", ELSEWHERE, "limit-buy", "WRONG_NETWORK"],
      ["a launch recorded on another Solana cluster, a stop", ELSEWHERE, "stop-loss", "WRONG_NETWORK"],
      ["a paired launch", PAIRED, "limit-buy", "PAIRED_MARKET"],
      ["a paired launch, a take profit", PAIRED, "take-profit", "PAIRED_MARKET"],
      ["a launch that never went live", PENDING, "limit-buy", "MARKET_NOT_OPEN"],
      ["a launch that failed", FAILED, "limit-sell", "MARKET_NOT_OPEN"],
      ["a limit sell on a stock", STOCK, "limit-sell", "STOCK_SELL_NOT_AVAILABLE"],
      ["a take profit on a stock", STOCK, "take-profit", "STOCK_SELL_NOT_AVAILABLE"],
      ["a stop loss on a stock", STOCK_BASE, "stop-loss", "STOCK_SELL_NOT_AVAILABLE"],
      ["a limit buy on a stock that cannot be bought here", STOCK_RH, "limit-buy", "STOCK_BUY_NOT_AVAILABLE"],
      ["a stop loss on a stock that cannot be bought here", STOCK_RH, "stop-loss", "STOCK_SELL_NOT_AVAILABLE"],
    ];
    for (const [what, asset, kind, code] of cases) {
      const level = ORDER_WAITS_ABOVE[kind] ? 110 : 90;
      refusedWith(`${what}: ${code}`, await w.svc.place("ann", body(asset, kind, level)), code);
    }
    check("nothing was kept for any of them", w.store.all().length === 0 && w.store.events.length === 0);
    // Every one of these is known from the server's own records: no venue is asked.
    check("and no price was read to refuse them", w.market.reads.length === 0);
    const named = await w.svc.place("ann", body(STOCK, "stop-loss", 90));
    check("a refused stop on a stock names the stock", !named.ok && named.refusal.message.includes("NVDAX"), named.ok ? "" : named.refusal.message);
  });

  await scene("refusals: a launch that is another network's", async () => {
    const w = world();
    // The records can answer "a launch" on a network that is not this
    // deployment's. An order kept there would be on no list this deployment
    // answers and under no watcher's look.
    w.records.set(assetKey(RH), launch(RH, { label: "HOOD", evmChainId: OTHER_EVM }));
    refusedWith("a Robinhood launch recorded as another network's takes no order", await w.svc.place("ann", body(RH, "limit-buy", 90)), "WRONG_NETWORK");
    refusedWith("a Solana launch recorded as another cluster's takes no order", await w.svc.place("ann", body(ELSEWHERE, "stop-loss", 80)), "WRONG_NETWORK");
    w.records.set(assetKey(MEME), launch(MEME, { cluster: null }));
    refusedWith("a Solana launch whose cluster was never recorded takes no order", await w.svc.place("ann", body(MEME, "limit-buy", 90)), "WRONG_NETWORK");
    check("none was kept, and no price was read to refuse them", w.store.all().length === 0 && w.market.reads.length === 0);

    // Whatever IS kept is under this deployment's watcher and on its owner's list.
    const here = world();
    const kept = [
      await place(here, "ann", MEME, "stop-loss", 80),
      await place(here, "ann", GRAD, "limit-buy", 90),
      await place(here, "ann", RH, "take-profit", 150),
      await place(here, "ann", STOCK, "limit-buy", 90),
      await place(here, "ann", STOCK_BASE, "limit-buy", 90),
    ];
    const watched = new Set((await here.store.listLive(100, SCOPE)).map((o) => o.id));
    const listed = new Set(value(await here.svc.list("ann"), "the list").map((o) => o.id));
    check("every order that is kept is under the watcher and on its owner's list", kept.every((p) => watched.has(p.order.id) && listed.has(p.order.id)));

    // A deployment with no Robinhood network at all.
    const solanaOnly: NetworkScope = { evmChainId: null, cluster: "devnet" };
    const none = world({ scope: solanaOnly });
    refusedWith("with no Robinhood network here, a Robinhood launch takes no order", await none.svc.place("ann", body(RH, "limit-buy", 90)), "WRONG_NETWORK");
    check("a stock is everyone's: it takes one all the same, and is watched", (await none.svc.place("ann", body(STOCK, "limit-buy", 90))).ok && (await none.store.listLive(10, solanaOnly)).length === 1);
    check("... and so does this cluster's own launch", (await none.svc.place("ann", body(MEME, "limit-buy", 90))).ok && (await none.store.listLive(10, solanaOnly)).length === 2);
  });

  await scene("what a screen is told it may offer", async () => {
    const w = world();
    const all = [...ORDER_KINDS];
    const answers: [string, OrderAsset, OrderKind[]][] = [
      ["a live launch", MEME, all],
      ["a graduated launch", GRAD, all],
      ["a Robinhood launch", RH, all],
      ["a paired launch", PAIRED, []],
      ["a launch that never went live", PENDING, []],
      ["a launch that failed", FAILED, []],
      ["a stock on Solana", STOCK, ["limit-buy"]],
      ["a stock on Base", STOCK_BASE, ["limit-buy"]],
      ["a stock that cannot be bought here", STOCK_RH, []],
      ["a token launched outside Sigma", OUTSIDE, []],
      ["a launch on the other Robinhood network", RH_ELSEWHERE, []],
      ["a launch on another Solana cluster", ELSEWHERE, []],
      ["the page's own key where the bare address is meant", { chain: "solana", address: `solana:${MEME.address}` }, []],
      ["a chain nobody has", { chain: "dogechain", address: MEME.address }, []],
    ];
    for (const [what, asset, kinds] of answers) {
      const told = await w.svc.placeable("ann", asset);
      check(`${what}: ${kinds.length ? kinds.join(", ") : "nothing"}`, eq(told, kinds), told.join());
    }
    check("the answer is found in the server's own records: no price is read and nothing is written", w.market.reads.length === 0 && w.store.all().length === 0);
    check("a Robinhood address is taken however it is written", eq(await w.svc.placeable("ann", { chain: "robinhood", address: `0x${RH.address.slice(2).toUpperCase()}` }), all));

    // What a screen is told it may offer is exactly what the server will keep.
    const disagree: string[] = [];
    for (const [what, asset] of answers) {
      const told = await w.svc.placeable("ann", asset);
      for (const kind of ORDER_KINDS) {
        const placed = await w.svc.place("ann", body(asset, kind, ORDER_WAITS_ABOVE[kind] ? 110 : 90));
        if (placed.ok !== told.includes(kind)) disagree.push(`${what}, ${kind}: offered ${told.includes(kind)}, placing answered ${codeOf(placed)}`);
      }
    }
    check("every kind a screen is told it may offer is kept when placed, and no other is", disagree.length === 0, disagree.slice(0, 3).join(" | "));

    // The switches are the system's own answer, not this one's.
    w.switches.placing = false;
    check("what CAN be placed on an asset does not change with the switch (the system says, apart, that placing is off)", eq(await w.svc.placeable("ann", MEME), all) && w.svc.system().placing === false);
    const solanaOnly = world({ scope: { evmChainId: null, cluster: "devnet" } });
    check("with no Robinhood network here, nothing is offered on a Robinhood launch", eq(await solanaOnly.svc.placeable("ann", RH), []) && eq(await solanaOnly.svc.placeable("ann", MEME), all) && eq(await solanaOnly.svc.placeable("ann", STOCK), ["limit-buy"]));
    w.recordsState.down = true;
    check("when the records cannot be read the question fails outright, rather than answering 'nothing' or 'everything'", (await rejection(() => w.svc.placeable("ann", MEME))) !== null);
  });



  await scene("refusals: a launch that sells to a list of buyers", async () => {
    // The curve itself turns away a buyer who is not on the list, so a limit
    // buy of theirs could never fill. Whoever holds the token may sell it.
    const w = world();
    w.lists.set(assetKey(MEME), new Set(["ann"]));
    check("an account on the list places what it likes", ORDER_KINDS.length === 4 && (await Promise.all(ORDER_KINDS.map((kind) => w.svc.place("ann", body(MEME, kind, levelFor(kind, 100)))))).every((r) => r.ok));
    const reads = w.market.reads.length;
    refusedWith("one that is not on it cannot place a limit buy", await w.svc.place("bob", body(MEME, "limit-buy", 90)), "BUYERS_LIST");
    check("... nothing was kept, and no price was read for it", w.store.all().every((o) => o.userId === "ann") && w.market.reads.length === reads);
    for (const kind of ["limit-sell", "take-profit", "stop-loss"] as const) check(`... a ${kind} it can`, (await w.svc.place("bob", body(MEME, kind, levelFor(kind, 100)))).ok);
    check("a screen is told so, account by account", eq(await w.svc.placeable("ann", MEME), [...ORDER_KINDS]) && eq(await w.svc.placeable("bob", MEME), ORDER_KINDS.filter((k) => k !== "limit-buy")));
    check("... and of this launch only", eq(await w.svc.placeable("bob", GRAD), [...ORDER_KINDS]));
    // The list was opened, or the account put on it.
    w.lists.delete(assetKey(MEME));
    check("once the launch sells to everyone, so does the limit buy", (await w.svc.place("bob", body(MEME, "limit-buy", 90))).ok);
  });

  await scene("refusals: no price to judge the level against", async () => {
    const w = world();
    const gaps: [PriceGap, OrderRefusalCode][] = [
      [{ gap: "presale" }, "PRESALE"],
      [{ gap: "paired-market" }, "PAIRED_MARKET"],
      [{ gap: "no-market" }, "MARKET_NOT_OPEN"],
      [{ gap: "not-open-yet" }, "MARKET_NOT_OPEN"],
      [{ gap: "wrong-network" }, "WRONG_NETWORK"],
      [{ gap: "not-listed" }, "UNKNOWN_ASSET"],
      [{ gap: "between-venues" }, "PRICE_UNAVAILABLE"],
      [{ gap: "unreachable", detail: "node timed out" }, "PRICE_UNAVAILABLE"],
      [{ gap: "no-rate", detail: "no SOL rate" }, "PRICE_UNAVAILABLE"],
    ];
    for (const [gap, code] of gaps) {
      w.market.gap(MEME, gap);
      refusedWith(`no price because "${gap.gap}": ${code}`, await w.svc.place("ann", body(MEME, "limit-buy", 90)), code);
    }
    w.market.none(MEME);
    refusedWith("the venue's answer does not even name the asset", await w.svc.place("ann", body(MEME, "limit-buy", 90)), "PRICE_UNAVAILABLE");

    // A reading that is there and cannot be used is no price either.
    w.market.taken(MEME, 100, T0 - MAX_PRICE_AGE_MS - 1);
    refusedWith("a reading one millisecond too old", await w.svc.place("ann", body(MEME, "limit-buy", 90)), "PRICE_UNAVAILABLE");
    w.market.taken(MEME, 100, T0 + MAX_CLOCK_SKEW_MS + 1);
    refusedWith("a reading stamped too far ahead", await w.svc.place("ann", body(MEME, "limit-buy", 90)), "PRICE_UNAVAILABLE");
    for (const price of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      w.market.taken(MEME, price);
      refusedWith(`a reading of ${price}`, await w.svc.place("ann", body(MEME, "limit-buy", 90)), "PRICE_UNAVAILABLE");
    }
    check("an order is only kept where it can be watched: none of these was", w.store.all().length === 0);

    w.market.taken(MEME, 100, T0 - MAX_PRICE_AGE_MS);
    check("a reading exactly as old as the limit is still a price", (await w.svc.place("ann", body(MEME, "limit-buy", 90))).ok);
    w.market.taken(MEME, 100, T0 + MAX_CLOCK_SKEW_MS);
    check("and so is one stamped as far ahead as a clock may be off", (await w.svc.place("ann", body(MEME, "limit-buy", 90))).ok);
  });

  await scene("refusals: a price that took its time", async () => {
    // The level is judged against the clock as it stands AFTER the read.
    const slow = world();
    slow.market.taken(MEME, 100, T0);
    slow.market.during = () => slow.advance(MAX_PRICE_AGE_MS + 1);
    refusedWith("a reading that went old while it was being fetched is not used", await slow.svc.place("ann", body(MEME, "limit-buy", 90)), "PRICE_UNAVAILABLE");

    const fresh = world();
    fresh.market.during = () => {
      fresh.advance(20 * SEC);
      fresh.market.taken(MEME, 100, fresh.clock.now);
    };
    const p = await fresh.svc.place("ann", body(MEME, "limit-buy", 90));
    check("a reading taken during a slow read is not mistaken for one from the future", p.ok, p.ok ? "" : p.refusal.code);
  });

  await scene("refusals: the records cannot be read", async () => {
    const w = world();
    w.recordsState.down = true;
    check("a placement fails outright rather than guessing what the asset is", (await rejection(() => w.svc.place("ann", body(MEME, "limit-buy", 90)))) !== null);
    check("and nothing was kept", w.store.all().length === 0);
  });
}

// ─────────────────────────── the side of the price ───────────────────────────

async function sides() {
  await scene("the level against the SERVER's price", async () => {
    const w = world();
    for (const kind of ORDER_KINDS) {
      const above = ORDER_WAITS_ABOVE[kind];
      const code = above ? "LEVEL_NOT_OVER_PRICE" : "LEVEL_NOT_UNDER_PRICE";
      const at = await w.svc.place("ann", body(MEME, kind, 100));
      refusedWith(`${kind}: a level AT the price does not wait`, at, code);
      check(`${kind}: ... and the refusal carries the server's price, so the screen can say which way to move it`, !at.ok && at.refusal.priceUsd === 100 && at.refusal.status === 422);
      refusedWith(`${kind}: a level on the wrong side`, await w.svc.place("ann", body(MEME, kind, above ? 99.99 : 100.01)), code);
      check(`${kind}: a level a hair on its own side is kept`, (await w.svc.place("ann", body(MEME, kind, above ? 100.01 : 99.99))).ok);
    }
    check("only the four that may stand were kept", w.store.all().length === 4);
  });

  await scene("the price a browser sends is never the one used", async () => {
    const w = world();
    // The screen believed the price was 200 and so allowed a buy at 150.
    const believed = await w.svc.place("ann", { ...body(MEME, "limit-buy", 150), priceUsd: 200, nowUsd: 200, price: 200 });
    refusedWith("a level the screen allowed and the server's own reading does not is refused", believed, "LEVEL_NOT_UNDER_PRICE");
    check("... with the server's price, not the screen's", !believed.ok && believed.refusal.priceUsd === 100);
    // And the other way: the screen believed 50, the server reads 100.
    const kept = await w.svc.place("ann", { ...body(MEME, "limit-buy", 90), priceUsd: 50 });
    check("a level the server's reading allows is kept whatever the screen believed", kept.ok && kept.value.order.placedPriceUsd === "100", show(kept));
    // The price moves between two placements: each is judged against its own read.
    w.market.live(MEME, 80);
    refusedWith("after the price falls, the same level no longer waits under it", await w.svc.place("ann", body(MEME, "limit-buy", 90)), "LEVEL_NOT_UNDER_PRICE");
    check("... and a take profit that was too low before is now over it", (await w.svc.place("ann", body(MEME, "take-profit", 90))).ok);
  });
}

// ─────────────────────────── switched off, and bodies that are not orders ───────────────────────────

async function switchesAndBodies() {
  await scene("placing switched off", async () => {
    const w = world();
    const standing = await place(w, "ann", MEME, "limit-buy", 90);
    const readyId = await ready(w, "ann", GRAD, "stop-loss", 80);
    w.switches.placing = false;
    const reads = w.market.reads.length;
    const off = await w.svc.place("ann", body(MEME, "limit-buy", 85));
    refusedWith("no new order is placed", off, "ORDERS_DISABLED");
    check("... and the refusal comes before anything is read", !off.ok && off.refusal.status === 503 && w.market.reads.length === reads && w.store.all().length === 2);
    const slide = await w.svc.beginFill("ann", readyId);
    refusedWith("a ready order is not filled, and is told so in the slide's own sentence", slide, "ORDERS_DISABLED", SLIDE_PAUSED);
    check("... nothing was TRADED (the placement's 'nothing was placed' would be untrue of a slide)", !slide.ok && !/placed/i.test(slide.refusal.message) && !off.ok && /Nothing was placed/.test(off.refusal.message), slide.ok ? "" : slide.refusal.message);
    check("... and it stays ready", (await record(w, readyId)).status === "triggered");
    check("the system says so", w.svc.system().placing === false && w.svc.system().watching === true);
    check("the list still answers", value(await w.svc.list("ann"), "the list").length === 2);
    // An owner can always take an order down, whatever else is paused.
    const cancelled = await w.svc.cancel("ann", standing.order.id);
    check("cancelling still works", cancelled.ok && cancelled.value.status === "cancelled" && cancelled.value.closed.reason === "user");
    // The watcher has its own switch.
    w.market.live(GRAD, 200);
    const swept = await look(w, REARM_AFTER_MS);
    check("the watcher still looks", swept.paused === false && swept.rearmed === 1 && (await record(w, readyId)).status === "open");
  });

  await scene("an order is only kept where it can be watched", async () => {
    // The watcher switched off; or known not to be running (the caller says
    // so: server/alive.ts). An order placed then would look armed and be
    // looked at by nobody.
    for (const [what, off, opts] of [
      ["placing is switched off", (w: World) => void (w.switches.placing = false), undefined],
      ["the watcher is switched off", (w: World) => void (w.switches.watching = false), undefined],
      ["the caller knows that the watcher is not running", () => {}, { watched: false }],
    ] as [string, (w: World) => void, { watched: boolean } | undefined][]) {
      const w = world();
      const justBefore = body(MEME, "limit-buy", 90);
      const kept = value(await w.svc.place("ann", justBefore), "an order just before");
      off(w);
      const reads = w.market.reads.length;
      const over = await w.svc.place("ann", body(MEME, "limit-buy", 85), opts);
      refusedWith(`${what}: no new order is placed`, over, "ORDERS_DISABLED");
      check(`${what}: refused before anything is read, and nothing kept`, w.market.reads.length === reads && w.store.all().length === 1);
      // An order that was placed a moment before WAS placed, and its retry
      // must not be told that nothing was.
      const retry = await w.svc.place("ann", justBefore, opts);
      check(`${what}: a retry of an order placed just before is answered with it`, retry.ok && retry.value.replayed && retry.value.order.id === kept.order.id, codeOf(retry));
      refusedWith(`${what}: ... and the same key with another order in it is no retry`, await w.svc.place("ann", { ...justBefore, levelUsd: 71 }, opts), "INVALID_KEY");
      refusedWith(`${what}: ... nor is it with another size in it`, await w.svc.place("ann", { ...justBefore, sizeUsd: 501 }, opts), "INVALID_KEY");
      check(`${what}: the list still answers, and an order can still be taken down`, value(await w.svc.list("ann"), "the list").length === 1 && (await w.svc.cancel("ann", kept.order.id)).ok);
    }
    const w = world();
    check("a caller that knows the watcher IS running changes nothing", (await w.svc.place("ann", body(MEME, "limit-buy", 90), { watched: true })).ok);
    const readyId = await ready(w, "ann", GRAD, "stop-loss", 80);
    w.switches.watching = false;
    check("an order that is already ready can still be slid on while the watcher is off", (await w.svc.beginFill("ann", readyId)).ok);
  });

  await scene("bodies that are not orders", async () => {
    const w = world();
    const good = () => body(MEME, "limit-buy", 90);
    const cases: [string, unknown, OrderRefusalCode][] = [
      ["nothing", null, "INVALID_BODY"],
      ["a number", 42, "INVALID_BODY"],
      ["text", JSON.stringify(good()), "INVALID_BODY"],
      ["an empty body", {}, "INVALID_KEY"],
      ["a list", [], "INVALID_KEY"],
      ["no asset", { ...good(), asset: undefined }, "INVALID_ASSET"],
      ["the page's own key where the bare address is meant", { ...good(), asset: { chain: "solana", address: `solana:${MEME.address}` } }, "INVALID_ASSET"],
      ["a chain nobody has", { ...good(), asset: { chain: "dogechain", address: MEME.address } }, "INVALID_ASSET"],
      ["an address that is not one", { ...good(), asset: { chain: "robinhood", address: "0x123" } }, "INVALID_ASSET"],
      ["no kind", { ...good(), kind: undefined }, "INVALID_KIND"],
      ["a kind nobody has", { ...good(), kind: "trailing-stop" }, "INVALID_KIND"],
      ["no level", { ...good(), levelUsd: undefined }, "INVALID_LEVEL"],
      ["a level of text", { ...good(), levelUsd: "90" }, "INVALID_LEVEL"],
      ["a level of zero", { ...good(), levelUsd: 0 }, "INVALID_LEVEL"],
      ["a buy with no dollars", { ...good(), sizeUsd: undefined }, "INVALID_SIZE"],
      ["a buy too large", { ...good(), sizeUsd: 1_000_000 }, "INVALID_SIZE"],
      ["a take profit in dollars", { ...body(MEME, "take-profit", 150), sizeUsd: 100 }, "INVALID_SIZE"],
      ["an end date already past", { ...good(), expiresAt: T0 - 1 }, "INVALID_EXPIRY"],
      ["an end date too soon to mean anything", { ...good(), expiresAt: T0 + MIN_EXPIRY_AHEAD_MS - 1 }, "INVALID_EXPIRY"],
      ["no key", { ...good(), idempotencyKey: undefined }, "INVALID_KEY"],
      ["a key too short", { ...good(), idempotencyKey: "short" }, "INVALID_KEY"],
      ["a key with a space in it", { ...good(), idempotencyKey: "a key with spaces" }, "INVALID_KEY"],
      ["a key with a colon in it", { ...good(), idempotencyKey: "x:abcdefgh" }, "INVALID_KEY"],
      ["a key longer than 128", { ...good(), idempotencyKey: "k".repeat(129) }, "INVALID_KEY"],
      ["a key that is a number", { ...good(), idempotencyKey: 123456789 }, "INVALID_KEY"],
    ];
    for (const [what, sent, code] of cases) refusedWith(`${what}: ${code}`, await w.svc.place("ann", sent), code);
    check("none of them was kept, and none had a price read for it", w.store.all().length === 0 && w.market.reads.length === 0);
    // A key that is no key is refused before anything is looked up under it.
    w.store.failNext("getByKey");
    refusedWith("a body whose key is not well formed is refused before the key is looked up", await w.svc.place("ann", { ...good(), idempotencyKey: "short" }), "INVALID_KEY");
    check("... it was not", w.store.armed() === 1);
    w.store.disarm();
    check("each is the caller's own mistake, said as one", (await Promise.all(cases.map(([, sent]) => w.svc.place("ann", sent)))).every((r) => !r.ok && r.refusal.status === 400));
    refusedWith("a list asked for an asset that is not one", await w.svc.list("ann", { asset: { chain: "solana", address: "solana:x" } }), "INVALID_ASSET");
    refusedWith("a look asked for an asset that is not one", await w.svc.check("ann", { chain: "nowhere", address: MEME.address }), "INVALID_ASSET");
  });
}

// ─────────────────────────── the same request twice ───────────────────────────

async function sameKey() {
  await scene("a retried placement is the same order", async () => {
    const w = world();
    const sent = body(MEME, "limit-buy", 90);
    const first = value(await w.svc.place("ann", sent), "the first try");
    const again = value(await w.svc.place("ann", sent), "the retry");
    check("the retry is answered with the same order, said to be a replay", again.replayed === true && again.order.id === first.order.id && again.replacedId === null && first.replayed === false);
    check("one order was kept, with one history line", w.store.all().length === 1 && w.store.events.length === 1);

    // The price moves so that the same level would now be refused.
    w.market.live(MEME, 80);
    refusedWith("a NEW order at that level is refused now", await w.svc.place("ann", body(MEME, "limit-buy", 90)), "LEVEL_NOT_UNDER_PRICE");
    const later = await w.svc.place("ann", sent);
    check("the retry is still the same order, whatever the price has done since", later.ok && later.value.replayed && later.value.order.id === first.order.id, show(later));

    // The venue goes dark and the asset drops out of the records.
    w.market.none(MEME);
    w.records.delete(assetKey(MEME));
    const dark = await w.svc.place("ann", sent);
    check("... and with no price and no record of the asset at all", dark.ok && dark.value.replayed && dark.value.order.id === first.order.id);
    w.records.set(assetKey(MEME), launch(MEME));
    w.market.live(MEME, 100);

    // The key is ONE order. The same key with a different order in it is a
    // mistake in the caller, and is said to be one: answering "ok" with some
    // other order would hide that nothing was placed.
    const others: [string, Record<string, unknown>][] = [
      ["another token", { asset: GRAD }],
      ["another kind", { kind: "stop-loss", sizeUsd: undefined }],
      ["another level", { levelUsd: 89.99 }],
      ["another order altogether", { ...body(GRAD, "take-profit", 150), sizeUsd: undefined }],
      ["no level at all", { levelUsd: undefined }],
      ["an asset that is not one", { asset: { chain: "nowhere", address: "x" } }],
    ];
    for (const [what, over] of others) refusedWith(`the same key sent with ${what} is refused, not answered with the first order`, await w.svc.place("ann", { ...sent, ...over, idempotencyKey: sent.idempotencyKey }), "INVALID_KEY");
    check("still one order, exactly as it was", w.store.all().length === 1 && w.store.events.length === 1);
    const shouted = await w.svc.place("ann", { ...sent, asset: { chain: " solana ", address: ` ${MEME.address} ` } });
    check("the same asset written with spaces round it is the same order", shouted.ok && shouted.value.replayed && shouted.value.order.id === first.order.id);
    // A replay shows the order as it is now.
    await w.svc.cancel("ann", first.order.id);
    const afterCancel = await w.svc.place("ann", sent);
    check("a retry after the order was cancelled shows it cancelled; it is not placed again", afterCancel.ok && afterCancel.value.replayed && afterCancel.value.order.status === "cancelled" && w.store.all().length === 1);
  });

  await scene("audit: a retry of an order at a very small level", async () => {
    // The level is kept to eighteen places. Held against the level as it was
    // ASKED, a retry of an order under about 5e-10 was not the same order as
    // itself, and an owner was told "Nothing was placed." of one that was.
    const w = world();
    for (const [price, level] of [[5e-6, 4.123456789e-6], [5e-10, 4.123456789e-10], [5e-11, 4.123456789e-11], [5e-12, 1.23456789e-12]]) {
      w.market.live(MEME, price);
      const sent = body(MEME, "limit-buy", level);
      const first = value(await w.svc.place("ann", sent), `an order at ${level}`);
      const again = await w.svc.place("ann", sent);
      check(`a retry at ${level} is the same order`, again.ok && again.value.replayed && again.value.order.id === first.order.id, codeOf(again));
      refusedWith(`... and another level beside ${level} is still another order`, await w.svc.place("ann", { ...sent, levelUsd: level * 0.99 }), "INVALID_KEY");
    }
  });

  await scene("a key is one account's", async () => {
    const w = world();
    const sent = body(MEME, "limit-buy", 90);
    const anns = value(await w.svc.place("ann", sent), "ann's order");
    const bobs = value(await w.svc.place("bob", sent), "bob's order");
    check("another account using the same key gets its own order", bobs.replayed === false && bobs.order.id !== anns.order.id && w.store.all().length === 2);
    check("... kept on that account", (await record(w, bobs.order.id)).userId === "bob" && (await record(w, anns.order.id)).userId === "ann");
    check("and each account's retry is its own order", value(await w.svc.place("bob", sent), "bob's retry").order.id === bobs.order.id && value(await w.svc.place("ann", sent), "ann's retry").order.id === anns.order.id);
  });

  await scene("two placements at once under one key", async () => {
    const w = world();
    const sent = body(MEME, "limit-buy", 90);
    const [a, b, c] = await Promise.all([w.svc.place("ann", sent), w.svc.place("ann", sent), w.svc.place("ann", sent)]);
    const placed = [a, b, c].map((r) => value(r, "a placement"));
    check("three at once are one order", w.store.all().length === 1 && new Set(placed.map((p) => p.order.id)).size === 1);
    check("exactly one of them is the placement; the others are replays of it", placed.filter((p) => !p.replayed).length === 1);

    // ... and with two different orders in it, one is placed and the other is
    // told so, not answered with an order it did not ask for.
    const x = world();
    const one = body(MEME, "limit-buy", 90);
    const quicker: PlacedOrder[] = [];
    x.market.during = async () => void quicker.push(value(await x.svc.place("ann", { ...one, levelUsd: 80 }), "the quicker one"));
    refusedWith("the same key at the same moment, with another level in it, is refused", await x.svc.place("ann", one), "INVALID_KEY");
    check("... and the quicker one is the order there is", x.store.all().length === 1 && quicker.length === 1 && x.store.all()[0].id === quicker[0].order.id && x.store.all()[0].levelUsd === 80);
  });
}

// ─────────────────────────── how many ───────────────────────────

async function caps() {
  await scene("the cap on one asset", async () => {
    const w = world();
    const placed: PlacedOrder[] = [];
    for (let i = 0; i < ROOM; i += 1) placed.push(await place(w, "ann", MEME, "limit-buy", 90 - i));
    check(`${ROOM} live orders on one asset are kept`, w.store.all().length === ROOM);
    const over = await w.svc.place("ann", body(MEME, "limit-buy", 50));
    refusedWith("one more is refused", over, "TOO_MANY_ON_ASSET");
    check("another asset is not counted", (await w.svc.place("ann", body(GRAD, "limit-buy", 90))).ok);
    check("another account is not counted", (await w.svc.place("bob", body(MEME, "limit-buy", 90))).ok);
    await w.svc.cancel("ann", placed[0].order.id);
    check("with one cancelled, there is room for one", (await w.svc.place("ann", body(MEME, "limit-buy", 50))).ok);
    refusedWith("and then for no more", await w.svc.place("ann", body(MEME, "limit-buy", 49)), "TOO_MANY_ON_ASSET");
  });

  await scene("a take profit can be moved by an account that is full", async () => {
    const w = world();
    const tp = await place(w, "ann", MEME, "take-profit", 150);
    const others = [MEME, GRAD, RH, STOCK, STOCK_BASE];
    for (let i = 1; i < MAX_LIVE_ORDERS_PER_USER; i += 1) await place(w, "ann", others[Math.floor(i / ROOM)], "limit-buy", 90 - (i % ROOM));
    refusedWith("a stop loss beside it would be one too many", await w.svc.place("ann", body(MEME, "stop-loss", 50)), "TOO_MANY_ORDERS");
    const moved = await w.svc.place("ann", body(MEME, "take-profit", 140));
    check("the take profit itself can still be given another level: it takes its own place", moved.ok && moved.value.replacedId === tp.order.id && w.store.all().filter((o) => isLive(o.status)).length === MAX_LIVE_ORDERS_PER_USER, codeOf(moved));
  });

  await scene("the cap on one account", async () => {
    const w = world();
    const assets = [MEME, GRAD, RH, STOCK, STOCK_BASE];
    const sent: Record<string, unknown>[] = [];
    for (let i = 0; i < MAX_LIVE_ORDERS_PER_USER; i += 1) {
      sent.push(body(assets[Math.floor(i / ROOM) % assets.length], "limit-buy", 90 - (i % ROOM)));
      value(await w.svc.place("ann", sent[i]), `placing order ${i + 1}`);
    }
    check(`${MAX_LIVE_ORDERS_PER_USER} live orders on one account are kept`, w.store.all().length === MAX_LIVE_ORDERS_PER_USER);
    const over = await w.svc.place("ann", body(STOCK_BASE, "limit-buy", 50));
    refusedWith("one more, anywhere, is refused", over, "TOO_MANY_ORDERS");
    check("... in a sentence that names the figure", !over.ok && over.refusal.status === 409 && over.refusal.message.includes(String(MAX_LIVE_ORDERS_PER_USER)));
    check("a retry of an order already placed is still answered", value(await w.svc.place("ann", sent[0]), "the retry").replayed);
    check("another account has its own count", (await w.svc.place("bob", body(MEME, "limit-buy", 90))).ok);
    // An order that has ended makes room; one that is ready or mid-fill does not.
    w.market.live(MEME, 79);
    await look(w);
    await look(w);
    const readyNow = w.store.all().filter((o) => o.userId === "ann" && o.status === "triggered");
    check("orders that became ready still count", readyNow.length === ROOM && !(await w.svc.place("ann", body(STOCK_BASE, "limit-buy", 50))).ok);
    value(await w.svc.beginFill("ann", readyNow[0].id), "a slide");
    check("an order that is mid-fill still counts", !(await w.svc.place("ann", body(STOCK_BASE, "limit-buy", 50))).ok);
    await w.svc.cancel("ann", readyNow[1].id);
    check("a cancelled one makes room", (await w.svc.place("ann", body(STOCK_BASE, "limit-buy", 50))).ok);
  });

  await scene("audit: the caps count what the account's own list shows it", async () => {
    // One database, two deployments. An account that filled its fifty on the
    // test networks was told by the main one, whose list showed it nothing,
    // "You can place up to 50 open orders at a time. Cancel some to place another."
    const test = world();
    const main = world({ scope: MAIN_SCOPE, beside: test });
    const assets = [MEME, GRAD, RH];
    for (let i = 0; i < 36; i += 1) await place(test, "ann", assets[Math.floor(i / 12)], "limit-buy", 90 - (i % 12));
    for (let i = 0; i < 14; i += 1) await place(test, "ann", [STOCK, STOCK_BASE][Math.floor(i / 12)], "limit-buy", 90 - (i % 12));
    refusedWith("the account is full on the test networks", await test.svc.place("ann", body(STOCK_BASE, "limit-buy", 40)), "TOO_MANY_ORDERS");
    const listed = value(await main.svc.list("ann", { liveOnly: true }), "the main list");
    check("the main deployment lists it the fourteen stock orders, which are everyone's, and nothing else", listed.length === 14 && listed.every((o) => o.asset.kind === "stock"));
    const there = await main.svc.place("ann", body(ELSEWHERE, "limit-buy", 90));
    check("... and takes its orders: only what that list shows is counted", there.ok, codeOf(there));
    for (let i = 1; i < 12; i += 1) await place(main, "ann", ELSEWHERE, "limit-buy", 90 - i);
    refusedWith("a token's own cap is that network's too", await main.svc.place("ann", body(ELSEWHERE, "limit-buy", 40)), "TOO_MANY_ON_ASSET");
    check("the twelve orders there are on the main list and under the main watcher, and on neither of the test deployment's", value(await main.svc.list("ann", { asset: ELSEWHERE }), "the list").length === 12 && value(await test.svc.list("ann", { asset: ELSEWHERE }), "the list").length === 0 && (await test.store.listLive(1_000, SCOPE)).every((o) => o.address !== ELSEWHERE.address));
    refusedWith("the test networks' orders are no orders at all to the main deployment's own placement", await main.svc.place("ann", body(MEME, "limit-buy", 90)), "WRONG_NETWORK");
  });
}

// ─────────────────────────── one take profit, one stop loss ───────────────────────────

async function replacing() {
  await scene("a second take profit takes the first one's place", async () => {
    const w = world();
    const limit = await place(w, "ann", MEME, "limit-sell", 120);
    const tp1 = await place(w, "ann", MEME, "take-profit", 150);
    const sl1 = await place(w, "ann", MEME, "stop-loss", 80);
    const untouched = [await record(w, limit.order.id), await record(w, sl1.order.id)];
    w.advance(5 * SEC);
    const tp2 = await place(w, "ann", MEME, "take-profit", 170);
    check("the second is kept and says which one it replaced", tp2.replacedId === tp1.order.id && tp2.replayed === false && tp2.order.status === "open");
    const old = value(await w.svc.get("ann", tp1.order.id), "the first take profit");
    check("the first is cancelled, as replaced", old.status === "cancelled" && old.closed.reason === "replaced" && old.closed.at === iso(w.clock.now));
    check("the new one keeps the stop's link", tp2.order.linkId !== null && tp2.order.linkId === sl1.order.linkId);
    check("the stop and the limit order are exactly as they were", eq([await record(w, limit.order.id), await record(w, sl1.order.id)], untouched));
    const live = value(await w.svc.list("ann", { asset: MEME, liveOnly: true }), "the live list");
    check("one live take profit and one live stop", live.filter((o) => o.kind === "take-profit").length === 1 && live.filter((o) => o.kind === "stop-loss").length === 1 && live.length === 3);

    const sl2 = await place(w, "ann", MEME, "stop-loss", 70);
    check("a second stop loss takes the first one's place too, and keeps the take profit's link", sl2.replacedId === sl1.order.id && sl2.order.linkId === tp2.order.linkId);
    // A take profit on another asset, and another account's, are their own.
    const elsewhere = await place(w, "ann", GRAD, "take-profit", 150);
    const bobs = await place(w, "bob", MEME, "take-profit", 150);
    check("a take profit on another asset replaces nothing", elsewhere.replacedId === null && elsewhere.order.linkId === null);
    check("another account's take profit replaces nothing", bobs.replacedId === null && (await record(w, tp2.order.id)).status === "open");
    // Limit orders stand side by side.
    const second = await place(w, "ann", MEME, "limit-sell", 125);
    check("a second limit sell replaces nothing", second.replacedId === null && (await record(w, limit.order.id)).status === "open");
  });

  await scene("a take profit that is mid-fill refuses its replacement", async () => {
    const w = world();
    const sl = await place(w, "ann", MEME, "stop-loss", 80);
    const slide = await sliding(w, "ann", MEME, "take-profit", 110);
    const { id } = slide;
    const standing = w.store.all();
    const lines = w.store.events.length;
    const refused = await w.svc.place("ann", body(MEME, "take-profit", 130));
    refusedWith("a new take profit is refused while the old one is being filled", refused, "FILL_IN_PROGRESS");
    // (That one was asked for is a line in its history: it may sell everything
    // before the same request comes again.)
    check("... and nothing changed: the old one still filling, the stop still armed, no new order", eq(w.store.all(), standing) && w.store.events.length === lines + 1 && (await record(w, id)).status === "filling" && (await record(w, sl.order.id)).status === "open");
    // Once the slide has ended with no trade, the replacement goes through.
    value(await nothingSent(w, "ann", slide), "the report");
    const now = await w.svc.place("ann", body(MEME, "take-profit", 130));
    check("when that fill has ended with no trade, the replacement is kept", now.ok && now.value.replacedId === id && (await record(w, id)).closeReason === "replaced");
  });

  await scene("a stop that is being filled sells everything as a new one is placed", async () => {
    // Between the look at what stands and the write. (It was not looked for, as
    // one that is being filled, and the new one stood over nothing.)
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.market.live(MEME, 100);
    w.lands(`sig:${sig(1)}`, soldShare(100));
    w.store.beforeNext("place", async () => void value(await sent(w, "ann", s, sig(1)), "the report"));
    const asked60 = body(MEME, "stop-loss", 60);
    refusedWith("a new stop, and the old one sells everything before it is written", await w.svc.place("ann", asked60), "ALREADY_FILLED", "Your stop loss already sold this position, so nothing new was placed.");
    refusedWith("... the same request come again is told the same", await w.svc.place("ann", asked60), "ALREADY_FILLED", "Your stop loss already sold this position, so nothing new was placed.");
    check("... and no stop stands over nothing", w.store.armed() === 0 && w.store.all().length === 1 && peek(w, s.id).soldAll, standing(w, s.id));
    const afresh = await place(w, "ann", MEME, "stop-loss", 60);
    check("... asked for once more it is placed: they may hold some elsewhere", afresh.replacedId === null && afresh.order.status === "open");
  });

  await scene("one of a pair is changed as the other one sells", async () => {
    // Its stop ends it by selling everything, before the new take profit is
    // written or before the page has heard of it.
    for (const pct of [100, 60]) {
      const w = world();
      const tp = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
      const s = await sliding(w, "ann", MEME, "stop-loss", 80);
      w.market.live(MEME, 100);
      w.lands(`sig:${sig(1)}`, soldShare(pct));
      w.store.beforeNext("place", async () => void value(await sent(w, "ann", s, sig(1)), "the report"));
      const changed = await w.svc.place("ann", body(MEME, "take-profit", 160));
      check("(the stop's fill ended the take profit)", w.store.armed() === 0 && peek(w, s.id).status === "filled" && peek(w, s.id).soldAll === (pct === 100) && peek(w, tp).closeReason === "partner-filled", standing(w, tp, s.id));
      if (pct === 100) {
        refusedWith("a take profit is changed, and its stop sells everything before that is written", changed, "ALREADY_FILLED", "Your stop loss already sold this position, so nothing new was placed.");
        refusedWith("... and named from a page that still shows it", await w.svc.place("ann", body(MEME, "take-profit", 160, { replaces: tp })), "ALREADY_FILLED", "Your stop loss already sold this position, so nothing new was placed.");
        check("... nothing stands over nothing", w.store.all().length === 2, standing(w, tp, s.id));
        const afresh = await place(w, "ann", MEME, "take-profit", 160);
        check("... asked for afresh it is placed, in nobody's place", afresh.replacedId === null && afresh.order.status === "open");
      } else {
        check("where the stop left something, the new take profit stands over that", changed.ok && changed.value.replacedId === null && changed.value.order.status === "open", codeOf(changed));
        const named = await w.svc.place("ann", body(MEME, "take-profit", 170, { replaces: tp }));
        check("... and one that names the old one takes the place of that", named.ok && changed.ok && named.value.replacedId === changed.value.order.id, codeOf(named));
      }
    }
    // A take profit that sold everything BEFORE this one was placed sold nothing
    // of what this one is for, though the three share a link.
    const w = world();
    const { tp, stopSlide } = await bothSlidTakeProfitFilled(w);
    w.advance(MIN);
    const later = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
    w.lands(`sig:${sig(2)}`, soldShare(60));
    value(await sent(w, "ann", stopSlide, sig(2)), "the stop's report");
    check("(the first one sold everything, and the stop, which left something, ended the second)", peek(w, tp).soldAll && !peek(w, stopSlide.id).soldAll && peek(w, later).closeReason === "partner-filled" && peek(w, later).linkId === peek(w, tp).linkId, standing(w, tp, stopSlide.id, later));
    const next = await w.svc.place("ann", body(MEME, "take-profit", 160, { replaces: later }));
    check("a sale from before it was placed does not stand in the way of its change", next.ok && next.value.order.status === "open", codeOf(next));
  });

  await scene("a limit order that takes another's place: how one is changed", async () => {
    // Taken down first, there was none for a moment; and where the new one was
    // refused, because its price had just been reached, there was none at all.
    for (const kind of ["limit-buy", "limit-sell"] as const) {
      const w = world();
      const [level, other] = kind === "limit-buy" ? [90, 85] : [110, 115];
      const old = (await place(w, "ann", MEME, kind, level)).order.id;
      const beside = (await place(w, "ann", MEME, kind, level)).order.id;
      for (let i = 2; i < ROOM; i += 1) await place(w, "ann", MEME, kind, level);
      w.advance(5 * SEC);
      const wrongSide = await w.svc.place("ann", body(MEME, kind, 100, { replaces: old }));
      refusedWith(`${kind}: the new one is refused`, wrongSide, kind === "limit-buy" ? "LEVEL_NOT_UNDER_PRICE" : "LEVEL_NOT_OVER_PRICE");
      check("... and the old one stands as it did", peek(w, old).status === "open" && w.store.all().length === ROOM, standing(w, old));
      const request = body(MEME, kind, other, { replaces: old });
      const next = value(await w.svc.place("ann", request), "the change");
      check("... on the right side it takes the old one's place, on a token that is full", next.replacedId === old && next.order.status === "open" && peek(w, old).status === "cancelled" && peek(w, old).closeReason === "replaced" && peek(w, beside).status === "open", standing(w, old, beside, next.order.id));
      const again = value(await w.svc.place("ann", request), "the same request again");
      check("... and the same request come again is that order", again.replayed && again.order.id === next.order.id && w.store.all().length === ROOM + 1);
    }

    // It has traded: a new one would trade a second time for the same wish.
    const w = world();
    const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    refusedWith("one that is being filled cannot be changed", await w.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: s.id })), "FILL_IN_PROGRESS");
    check("... and goes on", peek(w, s.id).status === "filling" && w.store.all().length === 1);
    w.lands(`sig:${sig(1)}`, worth(100), { side: "buy" });
    value(await sent(w, "ann", s, sig(1)), "the report");
    const late = body(MEME, "limit-buy", 85, { replaces: s.id });
    refusedWith("one that has filled cannot be changed", await w.svc.place("ann", late), "ALREADY_FILLED");
    refusedWith("... however often it is asked", await w.svc.place("ann", late), "ALREADY_FILLED");
    check("... and nothing is placed", w.store.all().length === 1);
    // It fills at the very moment.
    const race = world();
    const flying = await sliding(race, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    race.lands(`sig:${sig(1)}`, worth(100), { side: "buy" });
    race.store.beforeNext("place", async () => void value(await sent(race, "ann", flying, sig(1)), "the report"));
    refusedWith("one that fills just before the change is written", await race.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: flying.id })), "ALREADY_FILLED");
    check("... keeps its trade, and nothing is placed", race.store.armed() === 0 && race.store.all().length === 1 && peek(race, flying.id).fillRef === `sig:${sig(1)}`);
    // So does a stop, which sells everything: said in the words that say so.
    const soldIt = "Your stop loss already sold this position, so nothing new was placed.";
    const flat = world();
    const stop = await ready(flat, "ann", MEME, "stop-loss", 80);
    flat.store.beforeNext("place", async () => {
      const its = await slideOn(flat, "ann", stop);
      flat.lands(`sig:${sig(3)}`, soldShare(100));
      value(await sent(flat, "ann", its, sig(3)), "the report");
    });
    refusedWith("a stop that sells everything just before the new one is written", await flat.svc.place("ann", body(MEME, "stop-loss", 60)), "ALREADY_FILLED", soldIt);
    check("... and no stop stands over nothing", flat.store.armed() === 0 && flat.store.all().length === 1 && peek(flat, stop).soldAll, standing(flat, stop));
    // Named by a page that still shows it, while the one placed since waits for a trade of its own: what is known is said.
    flat.market.live(MEME, 100);
    const since = await unsettledSlide(flat, "ann", MEME, "stop-loss", 70);
    flat.proofs.ofOrder.set(since.id, LISTED_NOT_SHOWN);
    refusedWith("a stop that has sold everything is named, and the one placed since is not settled", await flat.svc.place("ann", body(MEME, "stop-loss", 55, { replaces: stop })), "ALREADY_FILLED", soldIt);
    check("... that one stands as it did", peek(flat, since.id).status === "triggered" && flat.store.all().length === 2, standing(flat, since.id));

    // Its last slide was let go, with nobody knowing what became of it: it ends
    // by the change, so its trade is looked for once more.
    const x = world();
    const u = await unsettledSlide(x, "ann", MEME, "limit-buy", 90, { sizeUsd: 100, slPct: -20 });
    x.lands(`sig:${sig(2)}`, worth(100), { side: "buy", at: u.began + 9 * SEC, seenAt: u.over + 5 * SEC });
    x.advance(20 * SEC);
    refusedWith("its slide had bought after all", await x.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: u.id })), "ALREADY_FILLED");
    check("... which is on the record now, and the stop it carried stands", peek(x, u.id).fillRef === `sig:${sig(2)}` && exitOf(x, u.id, "stop-loss")?.status === "open" && x.store.all().length === 2, standing(x, u.id));
    const y = world();
    const v = await unsettledSlide(y, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    y.proofs.ofOrder.set(v.id, LISTED_NOT_SHOWN);
    refusedWith("a trade is listed that may be its own: the change waits", await y.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: v.id })), "BUSY", SLIDE_CHECKING);
    const had = y.purse.usd;
    y.purse.usd = 0;
    refusedWith("... and where the money is gone too: that trade may be what spent it", await y.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: v.id })), "BUSY", SLIDE_CHECKING);
    y.purse.usd = had;
    y.proofs.ofOrder.delete(v.id);
    y.proofs.down = true;
    const over = await place(y, "ann", MEME, "limit-buy", 85, { replaces: v.id });
    check("... a chain that does not answer keeps nobody from changing it", over.replacedId === v.id && peek(y, v.id).status === "cancelled", standing(y, v.id));

    // One that has ended is in nobody's way, and leaves no place to take.
    const z = world();
    const ended = (await place(z, "ann", MEME, "limit-buy", 90)).order.id;
    value(await z.svc.cancel("ann", ended), "the cancel");
    const anew = await place(z, "ann", MEME, "limit-buy", 85, { replaces: ended });
    check("one its owner took down meanwhile: the new one is placed, in nobody's place", anew.replacedId === null && anew.order.status === "open" && peek(z, ended).closeReason === "user");

    // What is not its owner's to change this way is not there.
    const own = world();
    const mine = (await place(own, "ann", MEME, "limit-buy", 90)).order.id;
    const bobs = (await place(own, "bob", MEME, "limit-buy", 90)).order.id;
    const sells = (await place(own, "ann", MEME, "limit-sell", 110)).order.id;
    const grad = (await place(own, "ann", GRAD, "limit-buy", 90)).order.id;
    const profit = (await place(own, "ann", MEME, "take-profit", 150)).order.id;
    const count = own.store.all().length;
    for (const [what, id, asset, kind, level] of [
      ["another account's", bobs, MEME, "limit-buy", 85],
      ["one on another token", grad, MEME, "limit-buy", 85],
      ["a limit buy, by a stop", mine, MEME, "stop-loss", 60],
      ["a take profit, by a limit sell", profit, MEME, "limit-sell", 120],
      ["one that nobody placed", "nobody-placed-this", MEME, "limit-buy", 85],
    ] as const) {
      refusedWith(`an order to change that is ${what}`, await own.svc.place("ann", body(asset, kind, level, { replaces: id })), "NOT_FOUND");
    }
    check("... and all of them stand, with nothing placed", own.store.all().length === count && [mine, bobs, sells, grad, profit].every((id) => peek(own, id).status === "open"));
    // One address can be a token of its own on each of Robinhood's networks.
    const test = world();
    const main = world({ scope: MAIN_SCOPE, beside: test });
    main.records.set(assetKey(RH), launch(RH, { evmChainId: OTHER_EVM, label: "MAIN" }));
    const there = (await place(test, "ann", RH, "limit-buy", 90)).order.id;
    refusedWith("an order to change that is on another network, under the same address", await main.svc.place("ann", body(RH, "limit-buy", 85, { replaces: there })), "NOT_FOUND");
    check("... and it stands, alone", peek(test, there).status === "open" && test.store.all().length === 1);
    refusedWith("a name that is no order's at all", await own.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: "no order; at all" })), "INVALID_BODY");

    // A take profit or a stop needs no name. Given one, it takes the place of
    // the one that stands there, whichever it named; and one it named that has
    // sold everything since is said to have.
    const st = world();
    const first = (await place(st, "ann", MEME, "stop-loss", 80)).order.id;
    const second = await place(st, "ann", MEME, "stop-loss", 75);
    const third = await place(st, "ann", MEME, "stop-loss", 70, { replaces: first });
    check("a stop that names one that is gone takes the place of the one that stands", second.replacedId === first && third.replacedId === second.order.id && st.store.all().filter((o) => isLive(o.status)).length === 1, standing(st, first, second.order.id, third.order.id));
    await reach(st, MEME, third.order.id, 70);
    const sale = await slideOn(st, "ann", third.order.id);
    st.lands(`sig:${sig(3)}`, soldShare(100));
    value(await sent(st, "ann", sale, sig(3)), "the report");
    st.market.live(MEME, 100);
    refusedWith("... and one that names a stop that has sold everything stands over nothing", await st.svc.place("ann", body(MEME, "stop-loss", 60, { replaces: third.order.id })), "ALREADY_FILLED", "Your stop loss already sold this position, so nothing new was placed.");
    const free = await place(st, "ann", MEME, "stop-loss", 60);
    check("... one that names nothing is placed: they may hold some elsewhere", free.replacedId === null && free.order.status === "open");
    const part = world();
    const half = await sliding(part, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
    part.lands(`sig:${sig(4)}`, soldShare(50));
    value(await sent(part, "ann", half, sig(4)), "the report");
    part.market.live(MEME, 100);
    const rest = await place(part, "ann", MEME, "stop-loss", 60, { replaces: half.id });
    check("... and one that names a stop that sold half stands over the rest", rest.replacedId === null && rest.order.status === "open", standing(part, half.id, rest.order.id));
  });

  await scene("a ready take profit can be replaced", async () => {
    const w = world();
    const id = await ready(w, "ann", MEME, "take-profit", 110);
    const next = await place(w, "ann", MEME, "take-profit", 140);
    check("the ready one is cancelled as replaced; the new one waits", next.replacedId === id && (await record(w, id)).status === "cancelled" && next.order.status === "open");
    refusedWith("the replaced one can no longer be filled", await w.svc.beginFill("ann", id), "CLOSED");
  });
}

/** What the owner of a position that has been sold is told of a new take profit
 *  or stop, by the order that sold it. */
const soldBy = (what: "take profit" | "stop loss" | "limit sell") => `Your ${what} already sold this position, so nothing new was placed.`;

/** The asset's own take profit and stop are for the position, whoever sells it:
 *  a sale that left nothing of it ends them. And a new one that is asked for by
 *  a page that has not heard of that sale is not placed. */
async function soldOut() {
  for (const [what, over, size, ends] of [
    ["a limit sell of everything", { sizePct: 100 }, soldTokens(3, 100), true],
    ["... that left a part of it", { sizePct: 100 }, soldTokens(3, 60), false],
    ["a limit sell of three quarters, that left nothing", { sizePct: 75 }, soldTokens(3, 75, null, 0), true],
    ["... that left the other quarter", { sizePct: 75 }, soldTokens(3, 75), false],
  ] as const) {
    await scene(`sold out: ${what}`, async () => {
      const w = world();
      const tp = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
      const sl = (await place(w, "ann", MEME, "stop-loss", 60)).order.id;
      const rest = [
        (await place(w, "ann", MEME, "limit-sell", 140)).order.id,
        (await place(w, "ann", MEME, "limit-buy", 40)).order.id,
        (await place(w, "ann", GRAD, "stop-loss", 60)).order.id,
        (await place(w, "bob", MEME, "stop-loss", 60)).order.id,
      ];
      const id = await ready(w, "ann", MEME, "limit-sell", 110, over);
      const rung = w.store.notifications.length;
      const sale = await fills(w, "ann", MEME, id, size);
      const pair = [tp, sl].map((o) => peek(w, o));
      check(
        `${what}: the asset's own take profit and stop ${ends ? "are over, as with a partner's fill" : "stand"}`,
        sale.soldAll === ends && pair.every((o) => (ends ? o.status === "cancelled" && o.closeReason === "partner-filled" && o.closedAt === sale.closedAt : o.status === "open")),
        standing(w, id, tp, sl)
      );
      check(`${what}: limit orders are for a price, and stand; so does what is on another token, and another account's`, statusesOf(w, rest) === "open,open,open,open", standing(w, ...rest));
      check(`${what}: no bell rings for them`, w.store.notifications.length === rung);
      if (!ends) return;
      w.market.live(MEME, 55);
      await watchFor(w, 2 * MIN);
      check(`${what}: ... then or when the price comes to one`, statusesOf(w, [tp, sl]) === "cancelled,cancelled" && bellsOf(w, sl).length === 0);
    });
  }

  await scene("sold out: by the stop of one buy, the rest having been sold by hand", async () => {
    for (const [pct, ends] of [[100, true], [20, false]] as const) {
      const w = world();
      const { sl } = await boughtWith(w, "ann", MEME);
      const own = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
      if (!sl) return check("it began", false);
      await reach(w, MEME, sl.id, 71);
      await fills(w, "ann", MEME, sl.id, soldTokens(0.28, pct));
      check(`a buy's own stop leaves ${ends ? "nothing: the asset's own take profit is over too" : "something: the asset's own take profit stands"}`, peek(w, own).status === (ends ? "cancelled" : "open"), standing(w, sl.id, own));
    }
  });

  await scene("sold out: by a sale from before the new take profit was placed", async () => {
    const w = world();
    const s = await sliding(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 });
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, NOT_FOUND);
    w.advance(2 * SEC);
    const soldAt = w.clock.now;
    value(await sent(w, "ann", s, t.txId), "the report");
    w.advance(5 * SEC);
    w.market.live(MEME, 100);
    const since = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
    w.proofs.ofRef.set(t.ref, proved(t.ref, soldAt, soldTokens(3, 100)));
    await look(w);
    check("the sale is proved after it was placed, and was made before: it is for what was bought since, and stands", peek(w, s.id).soldAll && peek(w, since).status === "open", standing(w, s.id, since));
  });

  // One that is mid-slide as all of it is sold is left to finish: its own trade
  // may be on its way. If there was none it is over with its slide.
  for (const [what, size, ends] of [["everything", soldTokens(3, 100), true], ["a part", soldTokens(3, 60), false]] as const) {
    await scene(`sold out: ${what} is sold while the take profit is being slid on`, async () => {
      const w = world();
      const sells = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
      const s = await sliding(w, "ann", MEME, "take-profit", 110);
      await fills(w, "ann", MEME, sells, size);
      check(`${what} is sold: the slide goes on`, peek(w, s.id).status === "filling", standing(w, sells, s.id));
      const rung = w.store.notifications.length;
      w.advance(SEC);
      const o = value(await nothingSent(w, "ann", s), "the report");
      check(
        ends ? "it traded nothing, and is over with its slide: there is nothing for another one to sell" : "it traded nothing, and is ready again: there is something left",
        ends ? o.status === "cancelled" && o.closed.reason === "partner-filled" : o.status === "triggered",
        standing(w, s.id)
      );
      check("... no bell rings for that", w.store.notifications.length === rung);
      const next = await w.svc.beginFill("ann", s.id);
      check("... and it can be slid on again only where something is left", codeOf(next) === (ends ? "CLOSED" : "ok"), codeOf(next));
    });
  }

  // Two devices. One shows an order that has been changed on the other since,
  // and then everything was sold: by the one that took its place, by the other
  // of the pair, or by an order for a price.
  for (const [seller, who, words] of [
    ["stop-loss", "the stop that took its place", "stop loss"],
    ["take-profit", "the take profit beside it", "take profit"],
    ["limit-sell", "a limit sell", "limit sell"],
  ] as const) {
    await scene(`sold out: a page still shows a stop that was changed, and ${who} has sold everything`, async () => {
      const w = world();
      const ids = {
        "take-profit": (await place(w, "ann", MEME, "take-profit", 150)).order.id,
        "limit-sell": (await place(w, "ann", MEME, "limit-sell", 140, { sizePct: 100 })).order.id,
      };
      const first = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
      w.advance(5 * SEC);
      const second = value(await w.svc.place("ann", body(MEME, "stop-loss", 85, { replaces: first })), "the change").order.id;
      const sells = seller === "stop-loss" ? second : ids[seller];
      await reach(w, MEME, sells, seller === "stop-loss" ? 84 : 151);
      check("(it sold everything)", (await fills(w, "ann", MEME, sells, soldTokens(3, 100))).soldAll);
      w.market.live(MEME, 100);
      w.advance(3 * SEC);
      const orders = w.store.all().length;
      const again = body(MEME, "stop-loss", 70, { replaces: first });
      refusedWith("a new stop in the place of the one it shows is not placed, and its owner hears what sold it", await w.svc.place("ann", again), "ALREADY_FILLED", soldBy(words));
      refusedWith("... nor when the same request comes again", await w.svc.place("ann", again), "ALREADY_FILLED", soldBy(words));
      check("... no stop stands over nothing", w.store.all().length === orders && !w.store.all().some((o) => isLive(o.status) && o.kind !== "limit-sell"), standing(w, ...w.store.all().map((o) => o.id)));
      const free = await place(w, "ann", MEME, "stop-loss", 70);
      check("... one that names nothing is placed: they may hold some elsewhere", free.replacedId === null && free.order.status === "open");
    });
  }

  // A page that shows no stop, and the take profit beside where it would be.
  await scene("sold out: a first stop, asked for by a page that still shows the take profit", async () => {
    for (const [pct, left] of [[100, false], [60, true]] as const) {
      const w = world();
      const tp = await ready(w, "ann", MEME, "take-profit", 110);
      await fills(w, "ann", MEME, tp, soldTokens(3, pct));
      w.market.live(MEME, 100);
      w.advance(3 * SEC);
      const r = await w.svc.place("ann", body(MEME, "stop-loss", 80, { replaces: tp }));
      if (!left) refusedWith("the take profit has sold everything: no stop is placed", r, "ALREADY_FILLED", soldBy("take profit"));
      else check("the take profit has left something: the stop is placed for that, in nobody's place", r.ok && r.value.replacedId === null && r.value.order.status === "open", codeOf(r));
      check("... and that is all there is", w.store.all().length === (left ? 2 : 1));
    }

    // It stands: they are one pair, and nobody takes anybody's place.
    const w = world();
    const tp = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
    const sl = value(await w.svc.place("ann", body(MEME, "stop-loss", 80, { replaces: tp })), "the stop");
    check("the take profit stands: the stop is placed beside it, and linked to it", sl.replacedId === null && peek(w, tp).status === "open" && sl.order.linkId !== null && sl.order.linkId === peek(w, tp).linkId, standing(w, tp, sl.order.id));
    // It is being filled: the stop is placed, and ends with it.
    const x = world();
    const flying = await sliding(x, "ann", MEME, "take-profit", 110);
    x.market.live(MEME, 100);
    const beside = value(await x.svc.place("ann", body(MEME, "stop-loss", 80, { replaces: flying.id })), "the stop").order.id;
    x.lands(`sig:${sig(1)}`, soldShare(100));
    value(await sent(x, "ann", flying, sig(1)), "the report");
    check("the take profit is being filled: the stop stands until that has sold everything", peek(x, flying.id).status === "filled" && peek(x, beside).closeReason === "partner-filled", standing(x, flying.id, beside));
    // Its owner took it down, and sold everything another way.
    const y = world();
    const all = (await place(y, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
    const gone = (await place(y, "ann", MEME, "take-profit", 150)).order.id;
    value(await y.svc.cancel("ann", gone), "the cancel");
    const before = await y.svc.place("ann", body(MEME, "stop-loss", 80, { replaces: gone }));
    check("the take profit was taken down: a stop that names it is placed", before.ok && before.value.replacedId === null, codeOf(before));
    if (before.ok) value(await y.svc.cancel("ann", before.value.order.id), "the cancel");
    await reach(y, MEME, all, 111);
    await fills(y, "ann", MEME, all, soldTokens(3, 100));
    y.market.live(MEME, 100);
    refusedWith("... and once a limit sell has sold everything, it is not", await y.svc.place("ann", body(MEME, "stop-loss", 80, { replaces: gone })), "ALREADY_FILLED", soldBy("limit sell"));

    // Only what its owner has for sale there can be named.
    const z = world();
    const bobs = (await place(z, "bob", MEME, "take-profit", 150)).order.id;
    const grad = (await place(z, "ann", GRAD, "take-profit", 150)).order.id;
    const buy = (await place(z, "ann", MEME, "limit-buy", 90)).order.id;
    const count = z.store.all().length;
    for (const [what, id] of [["another account's", bobs], ["one on another token", grad], ["a limit buy", buy]] as const) {
      refusedWith(`a stop that names ${what}`, await z.svc.place("ann", body(MEME, "stop-loss", 80, { replaces: id })), "NOT_FOUND");
    }
    refusedWith("a limit sell that names a take profit", await z.svc.place("ann", body(GRAD, "limit-sell", 150, { replaces: grad })), "NOT_FOUND");
    check("... and nothing is placed", z.store.all().length === count);
  });

  // A page that shows neither of the asset's own: only what a buy carried, or a
  // limit sell of everything. That one it names, and the server says what has
  // become of it. It takes nobody's place.
  await scene("sold out: a first stop, asked for by a page that shows none of the asset's own", async () => {
    for (const [what, named] of [["the take profit that a buy carried", "tp"], ["the stop beside it", "sl"], ["a limit sell of everything", "price"]] as const) {
      for (const [pct, left] of [[100, false], [60, true]] as const) {
        const w = world();
        const { tp, sl } = await boughtWith(w, "ann", MEME);
        if (!tp || !sl) return check("it began", false);
        const price = (await place(w, "ann", MEME, "limit-sell", 150, { sizePct: 100 })).order.id;
        const ids = { tp: tp.id, sl: sl.id, price };
        // (Beside what the buy brought in there is one more token. The limit sell
        // is for that one; the buy's are for its own take profit and stop.)
        const [sells, words, size] = named === "price" ? [price, "limit sell", soldTokens(1, pct)] as const : [tp.id, "take profit", soldTokens(0.28, pct)] as const;
        w.purse.tokens.set(assetKey(MEME), 1.28);
        await reach(w, MEME, sells, 151);
        await fills(w, "ann", MEME, sells, size);
        w.market.live(MEME, 100);
        w.advance(3 * SEC);
        const [stands, orders] = [w.store.all().filter((o) => isLive(o.status)).map((o) => o.id), w.store.all().length];
        const r = await w.svc.place("ann", body(MEME, "stop-loss", 85, { replaces: ids[named] }));
        if (!left) refusedWith(`${what} is over, and everything is sold: no stop is placed`, r, "ALREADY_FILLED", soldBy(words));
        else check(`${what} is over, and something is left: the stop is placed for that, in nobody's place`, r.ok && r.value.replacedId === null && r.value.order.status === "open", codeOf(r));
        check("... whatever stood still does", w.store.all().length === orders + (left ? 1 : 0) && stands.every((id) => isLive(peek(w, id).status)), standing(w, ...w.store.all().map((o) => o.id)));
      }

      // It stands: the new one stands beside it, and has nothing to do with it.
      const w = world();
      const { tp, sl } = await boughtWith(w, "ann", MEME);
      const price = (await place(w, "ann", MEME, "limit-sell", 150, { sizePct: 100 })).order.id;
      const ids = { tp: (tp as OrderRecord).id, sl: (sl as OrderRecord).id, price };
      const own = value(await w.svc.place("ann", body(MEME, "stop-loss", 85, { replaces: ids[named] })), "the stop");
      check(`${what} stands: so does the new stop, in nobody's place and linked to nothing`, own.replacedId === null && own.order.linkId === null && Object.values(ids).every((id) => peek(w, id).status === "open"), standing(w, ...Object.values(ids), own.order.id));
    }

    // Its last slide was let go, and what became of that is not known. It is
    // looked into first, like one whose place is taken.
    for (const traded of [true, false]) {
      const v = world();
      const { tp } = await boughtWith(v, "ann", MEME);
      await reach(v, MEME, (tp as OrderRecord).id, 136);
      const s = await slideOn(v, "ann", (tp as OrderRecord).id);
      if (traded) v.lands(`sig:${sig(5)}`, soldTokens(0.28, 100), { side: "sell", at: s.began + 5 * SEC, seenAt: s.began + SILENT.launch + 40 * SEC });
      await watchFor(v, SILENT.launch + 30 * SEC);
      v.market.live(MEME, 100);
      v.advance(20 * SEC);
      check("(one that a buy carried was let go, its trade not known)", peek(v, s.id).status === "triggered" && flagged(v, s) !== null, standing(v, s.id));
      const first = await v.svc.place("ann", body(MEME, "stop-loss", 85, { replaces: s.id }));
      if (traded) refusedWith("its trade is found then, and it had sold everything: no stop is placed", first, "ALREADY_FILLED", soldBy("take profit"));
      else check("nothing is found: the stop is placed beside it", first.ok && first.value.replacedId === null && isLive(peek(v, s.id).status), codeOf(first));
    }

    // It is being filled as the stop is placed: that stands until everything is
    // sold.
    const x = world();
    const { tp } = await boughtWith(x, "ann", MEME);
    await reach(x, MEME, (tp as OrderRecord).id, 136);
    const flying = await slideOn(x, "ann", (tp as OrderRecord).id);
    x.market.live(MEME, 100);
    const beside = value(await x.svc.place("ann", body(MEME, "stop-loss", 85, { replaces: flying.id })), "the stop").order.id;
    x.advance(SEC);
    x.lands(`sig:${sig(1)}`, soldTokens(0.28, 100));
    value(await sent(x, "ann", flying, sig(1)), "the report");
    check("one that a buy carried is being filled: the stop stands until that has sold everything", peek(x, flying.id).status === "filled" && peek(x, beside).closeReason === "partner-filled", standing(x, flying.id, beside));

    // A limit sell stands when everything has been sold by another, and the page
    // that shows it then shows that sale. It answers for itself alone.
    const y = world();
    const price = (await place(y, "ann", MEME, "limit-sell", 150, { sizePct: 100 })).order.id;
    const sold = await ready(y, "ann", MEME, "take-profit", 110);
    await fills(y, "ann", MEME, sold, soldTokens(3, 100));
    y.market.live(MEME, 100);
    y.advance(3 * SEC);
    value(await y.svc.cancel("ann", price), "the cancel");
    const since = await y.svc.place("ann", body(MEME, "stop-loss", 80, { replaces: price }));
    check("a limit sell that was taken down after another order had sold everything: the stop is placed", since.ok && since.value.replacedId === null, codeOf(since));
  });

  // It is being filled when it is looked at, and let go before the new one is
  // written: it has not had its last look, and its trade may yet turn up.
  for (const [kind, level, next] of [["stop-loss", 80, 70], ["limit-buy", 90, 85]] as const) {
    await scene(`a ${kind} that is let go just before the new one is written is not replaced`, async () => {
      for (const traded of [true, false]) {
        const w = world();
        const s = await sliding(w, "ann", MEME, kind, level);
        if (traded) w.lands(`sig:${sig(5)}`, kind === "stop-loss" ? soldShare(100) : worth(25), { side: kind === "stop-loss" ? "sell" : "buy", at: s.began + 5 * SEC, seenAt: s.began + SILENT.launch + 40 * SEC });
        w.advance(SILENT.launch + 20 * SEC);
        w.market.live(MEME, 100);
        w.store.beforeNext("place", async () => void (await w.svc.sweep()));
        refusedWith("the change is refused", await w.svc.place("ann", body(MEME, kind, next, { replaces: s.id })), "FILL_IN_PROGRESS");
        check("... that one stands, let go, its trade not known", w.store.armed() === 0 && w.store.all().length === 1 && isLive(peek(w, s.id).status) && flagged(w, s) !== null, standing(w, s.id));
        w.advance(30 * SEC);
        const again = await w.svc.place("ann", body(MEME, kind, next, { replaces: s.id }));
        if (traded) refusedWith("asked again, it is looked for first: it had traded", again, "ALREADY_FILLED", kind === "stop-loss" ? soldBy("stop loss") : undefined);
        else check("asked again, it is looked for first: it had not, and is replaced", again.ok && again.value.replacedId === s.id, codeOf(again));
        check("... one order is its owner's", w.store.all().filter((o) => isLive(o.status) || o.status === "filled").length === 1, standing(w, ...w.store.all().map((o) => o.id)));
      }
    });
  }

  // Its owner takes it down, or changes it. The last look finds a trade of the
  // right size, made by hand; and its own browser names the slide's own just then.
  for (const how of ["cancels", "changes"] as const) {
    await scene(`its owner ${how} a buy as its browser names the trade`, async () => {
      const w = world();
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
      await watchFor(w, SILENT.launch + 30 * SEC);
      check("(it was let go, its trade not known)", peek(w, s.id).status === "triggered" && flagged(w, s) !== null, standing(w, s.id));
      const [own, byHand] = [`sig:${sig(1)}`, `sig:${sig(7)}`];
      w.lands(byHand, worth(101), { side: "buy", at: s.began + 40 * SEC, seenAt: w.clock.now });
      w.lands(own, worth(100), { side: "buy", at: s.began + 60 * SEC, seenAt: w.clock.now + 5 * SEC });
      w.proofs.during = async () => void value(await sent(w, "ann", s, sig(1)), "the late report");
      const r = how === "cancels" ? await w.svc.cancel("ann", s.id) : await w.svc.place("ann", body(MEME, "limit-buy", 85, { sizeUsd: 100, replaces: s.id }));
      refusedWith("the order is being filled", r, "FILL_IN_PROGRESS");
      check("... by the trade that its browser named, which cannot be seen yet: not by the other", w.store.all().length === 1 && peek(w, s.id).status === "filling" && peek(w, s.id).fillReportedRef === own, standing(w, s.id));
      await look(w);
      check("... and is filled by it when it can", peek(w, s.id).status === "filled" && peek(w, s.id).fillRef === own, standing(w, s.id));

      // The one that the look finds IS the one that its browser names just then,
      // to a node that has not got it yet.
      const v = world();
      const t = await sliding(v, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
      await watchFor(v, SILENT.launch + 30 * SEC);
      v.lands(own, worth(100), { side: "buy", at: t.began + 40 * SEC, seenAt: v.clock.now });
      v.proofs.ofRef.set(own, NOT_FOUND);
      v.proofs.during = async () => {
        value(await sent(v, "ann", t, sig(1)), "the late report");
        check("(it is a slide in flight again, by that name)", peek(v, t.id).status === "filling" && peek(v, t.id).fillReportedRef === own, standing(v, t.id));
      };
      const same = how === "cancels" ? await v.svc.cancel("ann", t.id) : await v.svc.place("ann", body(MEME, "limit-buy", 85, { sizeUsd: 100, replaces: t.id }));
      refusedWith("the same one is found as its browser names it: it has filled", same, "ALREADY_FILLED");
      check("... by that, there and then", v.store.all().length === 1 && peek(v, t.id).status === "filled" && peek(v, t.id).fillRef === own, standing(v, t.id));
    });
  }

  // An address is many nodes. The one that is asked for the trade may be behind
  // the one that is asked for the time: its "no such trade" is not the last
  // word. The search, which is held to one point of the chain, has that.
  for (const [what, says, status, letGo] of [
    ["the search finds it", "it", "filled", false],
    ["the search finds another one only", "another", "filled", true],
    ["the search finds nothing", NOT_FOUND, "triggered", true],
    ["the search cannot be made", SOURCE_DOWN, "filling", false],
    ["the search meets one that cannot be shown yet", LISTED_NOT_SHOWN, "filling", false],
  ] as const) {
    await scene(`a trade that was named, and is not there when its time is up: ${what}`, async () => {
      const w = world();
      const s = await sliding(w, "ann", MEME, "take-profit", 110);
      const [own, other] = [`sig:${sig(2)}`, `sig:${sig(3)}`];
      w.advance(2 * SEC);
      if (says === "it" || says === "another") w.lands(says === "it" ? own : other, soldShare(100));
      else w.proofs.ofOrder.set(s.id, says);
      w.proofs.ofRef.set(own, NOT_FOUND);
      value(await sent(w, "ann", s, sig(2)), "the report");
      const asked = (how: "check" | "discover") => w.proofs.asked.filter((q) => q.how === how && q.order.id === s.id).length;
      await watchFor(w, FILL_EVIDENCE_WINDOW_MS.launch - 15 * SEC);
      check("in its time it is asked for by its name, and nobody searches", peek(w, s.id).status === "filling" && asked("check") >= 10 && asked("discover") === 0, `${asked("check")} and ${asked("discover")}`);
      await watchFor(w, 90 * SEC);
      // (Another one is no word on the one that was named: the slide is let go,
      // and what it did is not known. A sale of its size made since then is
      // looked for as after any such slide, and this is one.)
      const o = peek(w, s.id);
      const released = eventsOf(w, s.id).filter((e) => e.type === "released").map((e) => e.detail);
      check(
        `then it is searched for: ${letGo ? "it is let go" : status}`,
        o.status === status && o.attention === (status === "triggered" ? "unconfirmed-attempt" : null) && o.fillRef === (says === "it" ? own : says === "another" ? other : null) && asked("discover") > 0 && eq(released, letGo ? ["unconfirmed-attempt", "the reported trade was never found"] : []),
        `${standing(w, s.id)}; ${asked("discover")} searches; ${released.join()}`
      );
      if (status !== "filling") return;
      // Now that each look costs a search, there are fewer.
      const [checks, searches] = [asked("check"), asked("discover")];
      await watchFor(w, 5 * MIN);
      check("... at the pace of searches", asked("check") - checks <= 10 && asked("discover") - searches >= 9 && asked("discover") - searches <= 10, `${asked("check") - checks} and ${asked("discover") - searches}`);
      w.proofs.ofOrder.delete(s.id);
      w.lands(own, soldShare(100), { at: s.began + 2 * SEC });
      await searchLook(w);
      check("... and is filled by it once it is found", peek(w, s.id).fillRef === own, standing(w, s.id));
    });
  }
}

/** A page waits for the answer to a placement so long and no longer. Then its
 *  owner has been told that nobody answered, and may have set another one: a
 *  placement that comes later than that is not carried out. */
async function inTime() {
  const LATE = PLACE_ANSWER_WITHIN_MS + 1;
  for (const [what, onItsWay, atWork, placed] of [
    ["comes in with its time just up", PLACE_ANSWER_WITHIN_MS, 0, true],
    ["comes in a moment after that", LATE, 0, false],
    ["is worked on until its time is just up", 0, PLACE_ANSWER_WITHIN_MS, true],
    ["is worked on a moment longer", 0, LATE, false],
    ["was on its way for some of it, and worked on for the rest", 20 * SEC, 10 * SEC, true],
    ["... and a moment longer", 20 * SEC, 10 * SEC + 1, false],
    ["says that it was sent later than it is here, and is worked on until its time is just up", -10 * SEC, PLACE_ANSWER_WITHIN_MS, true],
    ["... and a moment longer", -10 * SEC, LATE, false],
    ["does not say when it was sent, and is worked on until its time is just up", null, PLACE_ANSWER_WITHIN_MS, true],
    ["... and a moment longer", null, LATE, false],
  ] as const) {
    await scene(`in time: a placement that ${what}`, async () => {
      const w = world();
      const stands = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
      w.advance(MIN);
      const request = body(MEME, "stop-loss", 70, onItsWay === null ? {} : { sentAt: w.clock.now - onItsWay });
      if (atWork > 0) w.market.during = () => w.advance(atWork);
      const r = await w.svc.place("ann", request);
      if (placed) return check(`${what}: it is carried out`, r.ok && r.value.replacedId === stands, codeOf(r));
      refusedWith(`${what}: it is not carried out`, r, "BUSY");
      check("... the one that stood there still does", peek(w, stands).status === "open" && w.store.all().length === 1, standing(w, stands));
      // Its page, still asking, says when it sent this one.
      const again = await w.svc.place("ann", { ...request, sentAt: w.clock.now });
      check("... and the same one is placed when it is sent again", again.ok && !again.value.replayed && again.value.replacedId === stands, codeOf(again));
    });
  }

  await scene("in time: what is known is said, however late", async () => {
    const w = world();
    const request = body(MEME, "stop-loss", 80, { sentAt: w.clock.now });
    const first = value(await w.svc.place("ann", request), "the stop").order.id;
    w.advance(10 * MIN);
    const again = await w.svc.place("ann", request);
    check("one that was placed is answered with its order", again.ok && again.value.replayed && again.value.order.id === first, codeOf(again));
    await reach(w, MEME, first, 79);
    await fills(w, "ann", MEME, first, soldTokens(3, 100));
    w.market.live(MEME, 100);
    // (Its page may still be asking, and then this is the last word on it.)
    const old = body(MEME, "stop-loss", 70, { sentAt: w.clock.now - 2 * MIN });
    w.lands(`sig:${sig(9)}`, soldShare(100));
    const unsettled = await unsettledSlide(w, "ann", MEME, "stop-loss", 80);
    w.lands(`sig:${sig(8)}`, soldShare(100), { at: unsettled.began + 9 * SEC, seenAt: unsettled.over + 5 * SEC });
    w.advance(20 * SEC);
    w.market.live(MEME, 100);
    refusedWith("one in the place of a stop that is found to have sold everything is told that", await w.svc.place("ann", old), "ALREADY_FILLED", soldBy("stop loss"));
    check("... and nothing is placed", w.store.all().length === 2 && peek(w, unsettled.id).status === "filled", standing(w, first, unsettled.id));
    refusedWith("a time that is none", await w.svc.place("ann", body(MEME, "stop-loss", 70, { sentAt: "just now" })), "INVALID_BODY");
  });
}

// ─────────────────────────── a trade that its browser named ───────────────────────────

/** An address is many nodes: the one that is asked for a named trade may be far
 *  behind, and the search is not. What the search is for then is THAT trade,
 *  whatever its size and whichever wallet it was made from; and nothing else it
 *  meets says anything. */
async function namedTrades() {
  for (const [what, kind, level, over, size, wallet] of [
    ["of its own size", "limit-buy", 90, { sizeUsd: 100 }, worth(100), WALLET_1],
    ["a buy that was cut short", "limit-buy", 90, { sizeUsd: 100 }, worth(70), WALLET_1],
    ["a buy of far more", "limit-buy", 90, { sizeUsd: 100 }, worth(260), WALLET_1],
    ["a sale of more than its share", "limit-sell", 110, { sizePct: 25 }, soldShare(80), WALLET_1],
    ["of a size nobody can read", "stop-loss", 80, {}, null, WALLET_1],
    ["from another wallet than the slide said", "stop-loss", 80, {}, soldShare(100), WALLET_2],
  ] as const) {
    await scene(`a trade that was named, and that the search alone can see: ${what}`, async () => {
      const w = world();
      const s = await slideFrom(w, await ready(w, "ann", MEME, kind, level, over), WALLET_1);
      const [own, byHand] = [`sig:${sig(2)}`, `sig:${sig(3)}`];
      w.advance(2 * SEC);
      w.lands(own, size, { side: ORDER_SIDE[kind], wallet });
      w.proofs.ofRef.set(own, NOT_FOUND);
      // One of the order's own size, made by hand a moment before.
      w.lands(byHand, sizeOf(peek(w, s.id)), { side: ORDER_SIDE[kind], at: s.began + SEC });
      value(await sent(w, "ann", s, sig(2)), "the report");
      await watchFor(w, FILL_EVIDENCE_WINDOW_MS.launch + MIN);
      const o = peek(w, s.id);
      check("it fills the order, which is never offered again", o.status === "filled" && o.fillRef === own && o.fillAttempts === 1 && !names(w, s.id).includes("released"), standing(w, s.id));
    });
  }

  // It is looked for as it is checked: as far back as the order goes, and not
  // from the start of its last slide on.
  for (const between of [true, false]) {
    await scene(`a buy that was cut short, whose browser wakes after ${between ? "another slide on it" : "it was let go"} and names it, and that the search alone can see`, async () => {
      const w = world();
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
      const own = `sig:${sig(2)}`;
      w.advance(8 * SEC);
      w.lands(own, worth(70), { side: "buy" });
      await watchFor(w, SILENT.launch + 30 * SEC);
      check("(it was let go: no trade of its size was there)", peek(w, s.id).status === "triggered" && flagged(w, s) !== null, standing(w, s.id));
      if (between) {
        const second = await slideOn(w, "ann", s.id);
        w.advance(10 * SEC);
        value(await nothingSent(w, "ann", second), "the second slide's report");
      }
      w.advance(20 * SEC);
      w.proofs.ofRef.set(own, NOT_FOUND);
      value(await sent(w, "ann", s, sig(2)), "the first slide's report");
      await watchFor(w, FILL_EVIDENCE_WINDOW_MS.launch + MIN);
      check("it fills the order, which is not offered again", peek(w, s.id).status === "filled" && peek(w, s.id).fillRef === own, standing(w, s.id));
      const [asked] = w.proofs.asked.filter((q) => q.how === "discover" && q.order.named === own);
      check("... however late it was made", asked !== undefined && asked.order.notAfter === undefined, show(asked?.order));
    });
  }

  await scene("a stock buy that was named, and that the search alone can see, on its way still", async () => {
    const w = world();
    const s = await sliding(w, "ann", STOCK, "limit-buy", 90, { sizeUsd: 100 });
    const own = `sig:${sig(2)}`;
    w.advance(2 * SEC);
    w.lands("intent:slow", worth(100), { names: ["intent:slow", own], asset: STOCK, side: "buy", seenAt: w.clock.now + 90 * MIN });
    w.lands("intent:by-hand", worth(100), { asset: STOCK, side: "buy" });
    w.proofs.ofRef.set(own, NOT_FOUND);
    value(await sent(w, "ann", s, sig(2)), "the report");
    await watchFor(w, 80 * MIN);
    check("it is waited for, past the hour, and one made by hand is not taken for it", peek(w, s.id).status === "filling" && peek(w, s.id).fillRef === null, standing(w, s.id));
    await watchFor(w, 12 * MIN);
    check("... and fills the order when it has settled", peek(w, s.id).status === "filled" && peek(w, s.id).fillRef === "intent:slow", standing(w, s.id));
  });

  await scene("a trade that was named, and that is found to fill another order", async () => {
    const w = world();
    const { first, second } = await twoReady(w);
    const own = `sig:${sig(2)}`;
    const s = await slideOn(w, "ann", first);
    w.proofs.ofRef.set(own, NOT_FOUND);
    value(await sent(w, "ann", s, sig(2)), "the report");
    const o = await slideOn(w, "ann", second);
    w.proofs.ofOrderRef.set(`${second} ${own}`, proved(own, w.clock.now, soldShare(25)));
    value(await sent(w, "ann", o, sig(2)), "the other's report");
    w.proofs.ofOrder.set(first, proved(own, w.clock.now, soldShare(25)));
    await watchFor(w, FILL_EVIDENCE_WINDOW_MS.launch + 45 * SEC);
    check("this one is let go, and what its slide did is not known", peek(w, second).fillRef === own && peek(w, first).status === "triggered" && flagged(w, { id: first }) !== null, standing(w, first, second));
    check("... its history says why", eventsOf(w, first).some((e) => e.type === "released" && e.detail === "unconfirmed-attempt") && lastNote(w, first)?.detail === "the reported trade already fills another order", show(lastNote(w, first)));
  });

  await scene("a trade that was named and never landed, beside one of the owner's own that nobody can read", async () => {
    const w = world();
    const s = await slideFrom(w, await ready(w, "ann", MEME, "stop-loss", 80), WALLET_1);
    w.advance(2 * SEC);
    w.lands(`sig:${sig(3)}`, soldShare(10), { unshown: true });
    value(await sent(w, "ann", s, sig(2)), "the report");
    await watchFor(w, FILL_EVIDENCE_WINDOW_MS.launch + MIN);
    check("the stop is offered again in its usual time, and not an hour later", peek(w, s.id).status === "triggered" && flagged(w, s) === "unconfirmed-attempt", standing(w, s.id));
    const sought = w.proofs.asked.filter((q) => q.how === "discover" && q.order.id === s.id).map((q) => q.order.named);
    check("... after one search, which was told which one it is for; those that came after it are for any", sought.length > 1 && sought.every((name, i) => name === (i === 0 ? `sig:${sig(2)}` : undefined)), show(sought));
    // Under another name the slide's trade may have gone out all the same (a
    // wallet can send one again at a higher price): the next slide looks at
    // everything, and a sale waits for what it cannot read half an hour.
    refusedWith("the next slide waits for the one that nobody can read", await w.svc.beginFill("ann", s.id), "BUSY", SLIDE_CHECKING);
    w.clock.now = s.began + PRIOR_SLIDE_WAIT_MS + MIN;
    await look(w);
    const again = await w.svc.beginFill("ann", s.id);
    check("... for half an hour at most", again.ok, show(again));
  });

  // Its chain lists it and cannot show it, or nobody answers: the order is not
  // offered for a second trade on top of it, ever.
  for (const [what, says, cap] of [
    ["its chain lists it and cannot show it", LISTED_NOT_SHOWN, FILL_UNKNOWN_CAP_MS],
    ["nobody can make the search", SOURCE_DOWN, FILL_LONGEST_MS],
  ] as const) {
    await scene(`a trade that was named, and that nobody can read: ${what}`, async () => {
      const w = world();
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
      const own = `sig:${sig(2)}`;
      w.proofs.ofRef.set(own, NOT_FOUND);
      w.proofs.ofOrder.set(s.id, says);
      value(await sent(w, "ann", s, sig(2)), "the report");
      w.clock.now = s.began + cap - MIN;
      await searchLook(w);
      check("it is waited for as long as anything is", peek(w, s.id).status === "filling" && !names(w, s.id).includes("released"), standing(w, s.id));
      const rung = bellsOf(w, s.id).length;
      await watchFor(w, 2 * MIN);
      const o = peek(w, s.id);
      check("then the order is over, its owner is told, and nobody slides on it again", o.status === "failed" && o.closeReason === "unconfirmed" && o.fillAttempts === 1 && !names(w, s.id).includes("released") && bellsOf(w, s.id).length === rung + 1, standing(w, s.id));
      w.proofs.ofRef.set(own, proved(own, s.began + SEC, worth(100)));
      value(await sent(w, "ann", s, sig(2)), "the report, said again");
      check("... and is filled by it all the same, once it can be read", peek(w, s.id).status === "filled" && peek(w, s.id).fillRef === own, standing(w, s.id));
    });
  }
}

// ─────────────────────────── an order that ended with another one's sale ───────────────────────────

/** An order is not ended over a slide that nobody has settled, but for one that
 *  stands over nothing: a sale of everything takes it down there and then. Its
 *  last slide's trade is looked for right after, once. */
async function lookedAfter() {
  /** A stop whose last slide nobody has settled, and which waits again; and a
   *  limit sell of everything that is ready. */
  const beside = async (w: World, over: Record<string, unknown> = {}): Promise<{ stop: Slide; sale: string }> => {
    const sale = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100, ...over })).order.id;
    const stop = await unsettledSlide(w, "ann", MEME, "stop-loss", 80);
    await reach(w, MEME, sale, 111);
    for (let i = 0; i < 6 && peek(w, stop.id).status !== "open"; i += 1) await look(w);
    if (peek(w, stop.id).status !== "open" || flagged(w, stop) === null) throw new Error(`the stop does not wait unsettled: ${standing(w, stop.id)}`);
    return { stop, sale };
  };
  /** The trade of that slide turns up. */
  const turnsUp = (w: World, s: Slide, n: number, size: TradeSize) => w.lands(`sig:${sig(n)}`, size, { at: s.began + 5 * SEC, seenAt: w.clock.now });
  const searches = (w: World, id: string) => w.proofs.asked.filter((q) => q.how === "discover" && q.order.id === id).length;

  for (const traded of [true, false]) {
    await scene(`a stop that a sale of everything ends, its last slide not settled: it ${traded ? "had" : "had not"} traded`, async () => {
      const w = world();
      const { stop, sale } = await beside(w);
      if (traded) turnsUp(w, stop, 5, soldShare(100));
      const [rung, looked] = [bellsOf(w, stop.id).length, searches(w, stop.id)];
      await fills(w, "ann", MEME, sale, soldTokens(3, 100));
      const o = peek(w, stop.id);
      check("it is looked for right after, once", searches(w, stop.id) === looked + 1, `${searches(w, stop.id) - looked}`);
      if (!traded) return check("nothing is found: it ended with the sale, and rings nothing", o.status === "cancelled" && o.closeReason === "partner-filled" && bellsOf(w, stop.id).length === rung, standing(w, stop.id));
      check("it is filled by its own trade, and its owner is told", o.status === "filled" && o.fillRef === `sig:${sig(5)}` && bellsOf(w, stop.id).length === rung + 1 && w.bell.rung.some((r) => r.notificationId === bellsOf(w, stop.id)[rung].id), standing(w, stop.id));
      check("... and the sale is what it was", peek(w, sale).status === "filled" && peek(w, sale).fillRef !== o.fillRef, standing(w, sale));
    });
  }

  await scene("a stop that a sale of everything ends, and that has nothing unsettled", async () => {
    const w = world();
    const sale = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    value(await nothingSent(w, "ann", s), "the report");
    await reach(w, MEME, sale, 111);
    const looked = searches(w, s.id);
    await fills(w, "ann", MEME, sale, soldTokens(3, 100));
    check("nobody looks for anything", peek(w, s.id).status === "cancelled" && searches(w, s.id) === looked, standing(w, s.id));
  });

  await scene("the look after a sale fails: the sale stands", async () => {
    const w = world();
    const { stop, sale } = await beside(w);
    turnsUp(w, stop, 5, soldShare(100));
    // The first question is for the sale, and the second for the stop: that
    // one's fill is what cannot be written.
    w.proofs.during = () => {
      w.proofs.during = () => w.store.failNext("move");
    };
    const s = await slideOn(w, "ann", sale);
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, soldTokens(3, 100)));
    const told = await sent(w, "ann", s, t.txId);
    check("its owner is told that it sold, and the stop is over with it", w.store.armed() === 0 && told.ok && told.value.status === "filled" && peek(w, stop.id).status === "cancelled", standing(w, sale, stop.id));
  });

  // It is the last look anybody makes for that slide, at an order that ends.
  await scene("a stop that a sale of everything ends: its own trade, behind one that nobody can ever read", async () => {
    // Another order's slide could have made it as well, and it fits the stop's better.
    const w = world();
    const sale = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
    const other = await unsettledSlide(w, "ann", MEME, "limit-sell", 120, { sizePct: 100 });
    const stop = await unsettledSlide(w, "ann", MEME, "stop-loss", 80);
    await reach(w, MEME, sale, 111);
    w.lands(`sig:${sig(4)}`, null, { at: stop.began + 2 * SEC, seenAt: w.clock.now });
    turnsUp(w, stop, 5, soldShare(100));
    await fills(w, "ann", MEME, sale, soldTokens(3, 100));
    check("nothing more is waited for: it is filled by its own", peek(w, stop.id).fillRef === `sig:${sig(5)}` && peek(w, other.id).status !== "filled", standing(w, stop.id, other.id));
  });

  await scene("a stop that a sale of everything ends: a trade that fits a standing order as well, and was made nearer to its slide", async () => {
    const w = world();
    const sale = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
    const stop = await sliding(w, "ann", MEME, "stop-loss", 80);
    const other = await sliding(w, "ann", MEME, "limit-sell", 120, { sizePct: 100 });
    await leftUnsettled(w, "ann", stop);
    await leftUnsettled(w, "ann", other);
    await reach(w, MEME, sale, 111);
    w.lands(`sig:${sig(5)}`, soldShare(100), { at: other.began + 2 * SEC, seenAt: w.clock.now });
    await fills(w, "ann", MEME, sale, soldTokens(3, 100));
    check("it is left to the one that stands", peek(w, stop.id).status === "cancelled" && peek(w, stop.id).fillRef === null, standing(w, stop.id, other.id));
    for (let i = 0; i < 40 && peek(w, other.id).status !== "filled"; i += 1) await look(w);
    check("... which it fills", peek(w, other.id).fillRef === `sig:${sig(5)}`, standing(w, stop.id, other.id));
  });

  // The buys that a sale of everything puts away, each with a stop of its own
  // whose last slide nobody has settled.
  for (const [what, takes, found] of [
    ["with all the time it needs", 0, SETTLES_PER_ACCOUNT],
    ["with each look taking five seconds", 5 * SEC, 2],
    ["with each look taking longer than there is", 9 * SEC, 1],
  ] as const) {
    await scene(`four stops end with one sale, none of them settled: ${what}`, async () => {
      const w = world();
      const sale = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
      const stops: Slide[] = [];
      for (let i = 0; i < SETTLES_PER_ACCOUNT + 1; i += 1) {
        const { sl } = await boughtWith(w, "ann", MEME, { tpPct: null });
        if (!sl) throw new Error("the buy has no stop");
        await reach(w, MEME, sl.id, 71);
        const s = await slideOn(w, "ann", sl.id);
        await leftUnsettled(w, "ann", s);
        stops.push(s);
        w.advance(MIN);
      }
      w.market.live(MEME, 111);
      for (let i = 0; i < 6 && peek(w, sale).status === "open"; i += 1) await look(w);
      // (Not there yet as the sale is slid on: that looks at each of them too.)
      const s = await slideOn(w, "ann", sale);
      stops.forEach((s, i) => turnsUp(w, s, 5 + i, soldTokens(0.28, 10)));
      const t = aTrade(MEME);
      w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, soldTokens(3, 100)));
      // (From the question about the sale itself on.)
      let asked = 0;
      if (takes) w.proofs.pace = async () => void (asked++ > 0 && w.advance(takes));
      value(await sent(w, "ann", s, t.txId), "the report");
      const were = stops.map((x) => peek(w, x.id).status);
      check(`${found} of them are looked for, and filled by their own trades`, were.filter((x) => x === "filled").length === found && were.filter((x) => x === "cancelled").length === stops.length - found && peek(w, sale).status === "filled", were.join());
    });
  }

  await scene("a buy is put away, and the last slide on its stop is not settled", async () => {
    for (const traded of [true, false]) {
      const w = world();
      const { buy, tp, sl } = await boughtWith(w, "ann", MEME);
      if (!tp || !sl) return check("both began", false);
      await reach(w, MEME, sl.id, 71);
      const s = await slideOn(w, "ann", sl.id);
      await leftUnsettled(w, "ann", s);
      if (traded) turnsUp(w, s, 5, soldTokens(0.28, 100));
      const rung = bellsOf(w, sl.id).length;
      const r = await w.svc.putAway("ann", buy.id);
      check("it is put away, and answered so", r.ok && !r.value.held && peek(w, buy.id).putAwayAt === w.clock.now && peek(w, tp.id).status === "cancelled", codeOf(r));
      check(traded ? "its stop is filled by the trade that it had made, and its owner is told" : "its stop is over", peek(w, sl.id).status === (traded ? "filled" : "cancelled") && bellsOf(w, sl.id).length === rung + (traded ? 1 : 0), standing(w, sl.id));
      if (traded) check("... with the bell rung before the answer", w.bell.rung.some((b) => b.notificationId === bellsOf(w, sl.id)[rung].id));
    }
  });

  await scene("a buy is put away, and what its first exit had sold cannot be written", async () => {
    const w = world();
    const { buy, tp, sl } = await boughtWith(w, "ann", MEME);
    if (!tp || !sl) return check("both began", false);
    const slides: Slide[] = [];
    for (const [id, price] of [[tp.id, 136], [sl.id, 71]] as const) {
      await reach(w, MEME, id, price);
      const s = await slideOn(w, "ann", id);
      await leftUnsettled(w, "ann", s);
      slides.push(s);
    }
    slides.forEach((s, i) => turnsUp(w, s, 5 + i, soldTokens(0.28, 100)));
    w.store.failNext("move");
    const r = await w.svc.putAway("ann", buy.id);
    check("the buy is put away all the same, and answered so", w.store.armed() === 0 && r.ok && !r.value.held && peek(w, buy.id).putAwayAt === w.clock.now, codeOf(r));
    check("... and the other exit is looked for, and filled by its own trade", [tp.id, sl.id].map((id) => peek(w, id).status).sort().join() === "cancelled,filled", standing(w, tp.id, sl.id));
  });

  // The watcher's look has only so long, and what comes after a sale that it
  // proves is inside that.
  for (const [what, left, looks] of [["is up by then", 3 * SEC, false], ["has some left", 5 * SEC, true]] as const) {
    await scene(`the watcher proves a sale that ends a stop, and its time ${what}`, async () => {
      const w = world();
      const { stop, sale } = await beside(w);
      const s = await slideOn(w, "ann", sale);
      const t = aTrade(MEME);
      w.proofs.ofRef.set(t.ref, NOT_FOUND);
      value(await sent(w, "ann", s, t.txId), "the report");
      w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, soldTokens(3, 100)));
      turnsUp(w, stop, 5, soldShare(100));
      w.advance(FILL_CHECK_EVERY_MS);
      w.proofs.pace = async () => w.advance(4 * SEC);
      const did = await w.svc.sweep({ withinMs: SETTLE_ROOM_MS + left });
      check(`the sale is proved, and the stop ${looks ? "is looked for" : "is not looked for any more"}`, peek(w, sale).status === "filled" && peek(w, stop.id).status === (looks ? "filled" : "cancelled") && did.filled === (looks ? 2 : 1), `${standing(w, sale, stop.id)}; ${did.filled} filled`);
    });

    // The same where that sale's own slide was let go, and its trade is found by
    // one of the looks that follow, or by the last one, at its end date.
    for (const atItsEnd of [false, true]) {
      await scene(`the watcher finds the trade of a sale ${atItsEnd ? "at its end date" : "that was let go"}, it ends a stop, and its time ${what}`, async () => {
        const w = world();
        const end = w.clock.now + 20 * MIN;
        const { stop, sale } = await beside(w, atItsEnd ? { expiresAt: end } : {});
        // (Until the stop's own next look is minutes away.)
        for (const from = searches(w, stop.id); searches(w, stop.id) < from + 2; ) await look(w);
        const s = await slideOn(w, "ann", sale);
        await leftUnsettled(w, "ann", s);
        if (atItsEnd) await watchFor(w, end - w.clock.now - FILL_DISCOVER_EVERY_MS - SWEEP_EVERY_MS);
        const looked = searches(w, stop.id);
        w.clock.now = atItsEnd ? end : w.clock.now + MIN;
        w.lands(`sig:${sig(6)}`, soldShare(100), { at: s.began + 5 * SEC, seenAt: w.clock.now });
        turnsUp(w, stop, 5, soldShare(100));
        w.proofs.pace = async () => w.advance(4 * SEC);
        await w.svc.sweep({ withinMs: SETTLE_ROOM_MS + left });
        check(`the sale is filled by it, and the stop ${looks ? "is looked for" : "is not looked for any more"}`, peek(w, sale).fillRef === `sig:${sig(6)}` && searches(w, stop.id) - looked === (looks ? 1 : 0) && peek(w, stop.id).status === (looks ? "filled" : "cancelled"), standing(w, sale, stop.id));
      });
    }

    // ... and where a buy comes to nothing that had kept a sale from ending it.
    await scene(`the watcher finds that a buy came to nothing, which ends a stop, and its time ${what}`, async () => {
      const w = world();
      const { stop, sale } = await beside(w);
      const s = await slideOn(w, "ann", await ready(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 }));
      await reach(w, MEME, sale, 111);
      await fills(w, "ann", MEME, sale, soldTokens(3, 100));
      w.proofs.ofRef.set(`sig:${sig(9)}`, SOURCE_DOWN);
      value(await sent(w, "ann", s, sig(9)), "the report");
      for (const from = searches(w, stop.id); searches(w, stop.id) < from + 2; ) await look(w);
      const looked = searches(w, stop.id);
      check("(the stop stands: nobody knows yet what became of that buy)", isLive(peek(w, stop.id).status) && peek(w, s.id).status === "filling", standing(w, stop.id, s.id));
      w.proofs.ofRef.set(`sig:${sig(9)}`, { state: "rejected", why: "the trade failed" });
      turnsUp(w, stop, 5, soldShare(100));
      w.advance(FILL_CHECK_EVERY_MS);
      w.proofs.pace = async () => w.advance(4 * SEC);
      await w.svc.sweep({ withinMs: SETTLE_ROOM_MS + left });
      check(`the buy waits again, and the stop ${looks ? "is looked for" : "is not looked for any more"}`, isLive(peek(w, s.id).status) && peek(w, s.id).status !== "filling" && searches(w, stop.id) - looked === (looks ? 1 : 0) && peek(w, stop.id).status === (looks ? "filled" : "cancelled"), standing(w, stop.id, s.id));
    });

    await scene(`the watcher asks for a trade that was named, in vain, and its time ${what}`, async () => {
      const w = world();
      const s = await sliding(w, "ann", MEME, "stop-loss", 80);
      w.lands(`sig:${sig(2)}`, soldShare(100));
      w.proofs.ofRef.set(`sig:${sig(2)}`, NOT_FOUND);
      value(await sent(w, "ann", s, sig(2)), "the report");
      w.advance(FILL_EVIDENCE_WINDOW_MS.launch + SEC);
      w.proofs.pace = async () => w.advance(4 * SEC);
      const looked = peek(w, s.id).lastCheckedAt;
      const did = await w.svc.sweep({ withinMs: SETTLE_ROOM_MS + left });
      check(looks ? "it is searched for" : "the search is left to the next look", searches(w, s.id) === (looks ? 1 : 0) && peek(w, s.id).status === (looks ? "filled" : "filling"), standing(w, s.id));
      check(looks ? "... and nothing is left over" : "... which is said, and the order is not marked as looked at", did.deferred === (looks ? 0 : 1) && (looks || peek(w, s.id).lastCheckedAt === looked), show([did.deferred, peek(w, s.id).lastCheckedAt, looked]));
      w.proofs.pace = null;
      await look(w);
      check("... and it is filled", peek(w, s.id).status === "filled" && searches(w, s.id) === 1, standing(w, s.id));
    });

    // On Robinhood one that failed is followed by a look for another of the same slide's.
    await scene(`the watcher hears that a named trade failed, on Robinhood, and its time ${what}`, async () => {
      const w = world();
      const s = await sliding(w, "ann", RH, "stop-loss", 80);
      w.lands(`tx:${hash(1)}`, soldShare(100), { asset: RH });
      value(await sent(w, "ann", s, hash(2)), "the report");
      w.proofs.ofRef.set(`tx:${hash(2)}`, { state: "rejected", why: "the trade failed" });
      w.advance(FILL_CHECK_EVERY_MS);
      w.proofs.pace = async () => w.advance(4 * SEC);
      const [looked, asked] = [peek(w, s.id).lastCheckedAt, searches(w, s.id)];
      const did = await w.svc.sweep({ withinMs: SETTLE_ROOM_MS + left });
      check(looks ? "the other one is looked for" : "that is left to the next look, and said", searches(w, s.id) - asked === (looks ? 1 : 0) && peek(w, s.id).status === (looks ? "filled" : "filling") && did.deferred === (looks ? 0 : 1) && (looks || peek(w, s.id).lastCheckedAt === looked), show([standing(w, s.id), did.deferred]));
      w.proofs.pace = null;
      await look(w);
      check("... and it is filled by it", peek(w, s.id).fillRef === `tx:${hash(1)}`, standing(w, s.id));
    });
  }

  // (Marked as looked at, it had its turn after the others again, and again no
  // time was left: the order was not offered for a quarter of an hour.)
  await scene("two trades that were named, and a look with time for one search: the one that had none goes first in the next", async () => {
    const w = world();
    const slow = await sliding(w, "ann", MEME, "stop-loss", 80);
    const s = await sliding(w, "bob", GRAD, "stop-loss", 80);
    w.proofs.ofRef.set(`sig:${sig(1)}`, SOURCE_DOWN);
    w.proofs.ofRef.set(`sig:${sig(2)}`, NOT_FOUND);
    value(await sent(w, "ann", slow, sig(1)), "the first's report");
    value(await sent(w, "bob", s, sig(2)), "the second's report");
    w.advance(FILL_EVIDENCE_WINDOW_MS.launch + SEC);
    w.proofs.pace = async () => w.advance(2 * SEC);
    const after: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      await w.svc.sweep({ withinMs: SETTLE_ROOM_MS + 3 * SEC });
      after.push(peek(w, s.id).status);
      w.advance(FILL_DISCOVER_EVERY_MS);
    }
    check("its trade never landed, and it is ready again after two looks", after.join() === "filling,triggered" && searches(w, s.id) === 1, `${after.join()}; ${searches(w, s.id)} searches`);
  });

  // A slide that is over can end the asset's own stop, by a sale that it had kept
  // from doing so (exits.ts `salesToAskAgain`). That stop's last slide is looked
  // into then, like any other's.
  for (const [what, how] of [
    ["its owner declines", "declined"],
    ["the watcher finds that the trade failed that was named for", "failed"],
    ["the next slide's search finds another order's trade for", "used"],
  ] as const) {
    for (const traded of [true, false]) {
      await scene(`a buy that comes to nothing (${what} it), and a stop that a sale of everything had left standing for it, its last slide not settled: it ${traded ? "had" : "had not"} traded`, async () => {
        const w = world();
        const { stop, sale } = await beside(w);
        const id = await ready(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
        const theirs = `sig:${sig(8)}`;
        if (how === "used") {
          // (A first slide on it was declined. Another buy is made meanwhile, and
          // put away.)
          value(await nothingSent(w, "ann", await slideOn(w, "ann", id)), "the first slide's report");
          w.market.live(MEME, 100);
          const other = await ready(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100, tpPct: null, slPct: null });
          const s = await slideOn(w, "ann", other);
          w.lands(theirs, worth(100), { side: "buy" });
          value(await sent(w, "ann", s, sig(8)), "the other's report");
          value(await w.svc.putAway("ann", other), "the other is put away");
          await reach(w, MEME, sale, 111);
          const last = await slideOn(w, "ann", sale);
          w.market.live(MEME, 89);
          for (let i = 0; i < 6 && peek(w, id).status !== "triggered"; i += 1) await look(w);
          // That sale is written just as the buy is taken back, for a trade that
          // was nobody's yet as it was found.
          const t = aTrade(MEME);
          w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, soldTokens(3, 100)));
          w.proofs.ofOrder.set(id, proved(theirs, w.clock.now, worth(100)));
          w.proofs.deaf = true;
          const sold = async () => void value(await sent(w, "ann", last, t.txId), "the sale's report");
          const back = () => {
            w.proofs.deaf = false;
            w.store.beforeNext("move", sold, { orderId: id });
          };
          w.store.beforeNext("move", back, { orderId: id });
          if (traded) turnsUp(w, stop, 5, soldShare(100));
          await w.svc.beginFill("ann", id);
        } else {
          const s = await slideOn(w, "ann", id);
          await reach(w, MEME, sale, 111);
          await fills(w, "ann", MEME, sale, soldTokens(3, 100));
          check("(the stop stands: that buy is being made)", isLive(peek(w, stop.id).status) && peek(w, id).status === "filling", standing(w, stop.id, id));
          if (traded) turnsUp(w, stop, 5, soldShare(100));
          if (how === "declined") value(await nothingSent(w, "ann", s), "the report");
          else {
            w.proofs.ofRef.set(`sig:${sig(9)}`, SOURCE_DOWN);
            value(await sent(w, "ann", s, sig(9)), "the report");
            w.proofs.ofRef.set(`sig:${sig(9)}`, { state: "rejected", why: "the trade failed" });
            await look(w);
          }
        }
        const o = peek(w, stop.id);
        check(traded ? "it is filled by its own trade" : "it is over with that sale", peek(w, sale).soldAll && (traded ? o.status === "filled" && o.fillRef === `sig:${sig(5)}` : o.closeReason === "partner-filled"), standing(w, stop.id, sale, id));
      });
    }
  }
}

// ─────────────────────────── what an owner has asked for since ───────────────────────────

/** A request that was held up, or sent again by a page nobody is looking at any
 *  more, does not undo what its owner has asked for since. */
async function askedLater() {
  for (const [kind, one, two] of [["take-profit", 150, 160], ["stop-loss", 80, 70]] as const) {
    await scene(`asked for since: a ${kind} that arrives after a later one`, async () => {
      const w = world();
      const phone = body(MEME, kind, one, { askedAt: w.clock.now });
      w.advance(10 * SEC);
      const tablet = (await place(w, "ann", MEME, kind, two, { askedAt: w.clock.now })).order.id;
      w.advance(5 * SEC);
      refusedWith("it is not placed", await w.svc.place("ann", phone), "CHANGED_SINCE");
      check("... and the later one stands", w.store.all().length === 1 && peek(w, tablet).status === "open" && peek(w, tablet).levelUsd === two, standing(w, tablet));
      // (Nothing of it concerns the other kind, another token, or anybody else.)
      const other = kind === "stop-loss" ? "take-profit" : "stop-loss";
      for (const [who, asset, k] of [["ann", MEME, other], ["ann", GRAD, kind], ["bob", MEME, kind]] as const) {
        const r = await w.svc.place(who, body(asset, k, k === "stop-loss" ? 80 : 150, { askedAt: phone.askedAt }));
        check(`${who}'s ${k} on ${asset === MEME ? "that" : "another"} token, of the same moment, is placed`, r.ok, codeOf(r));
      }

      w.advance(5 * SEC);
      value(await w.svc.cancel("ann", tablet, w.clock.now), "the cancel");
      w.advance(5 * SEC);
      refusedWith("the later one is taken down: neither is the older one placed then", await w.svc.place("ann", { ...phone, idempotencyKey: newKey() }), "CHANGED_SINCE");
      const again = await w.svc.place("ann", body(MEME, kind, one, { askedAt: w.clock.now }));
      check("asked for once more, it is", again.ok && !again.value.replayed && peek(w, again.value.order.id).levelUsd === one, codeOf(again));
      refusedWith("... and the first request, come again, is not", await w.svc.place("ann", phone), "CHANGED_SINCE");
    });

    await scene(`asked for since: a ${kind} is taken down, and one asked for right after that arrives first`, async () => {
      const w = world();
      const old = (await place(w, "ann", MEME, kind, one)).order.id;
      w.advance(MIN);
      const asked = w.clock.now;
      w.advance(3 * SEC);
      const next = await place(w, "ann", MEME, kind, two, { askedAt: asked + SEC });
      check("(it takes the old one's place)", next.replacedId === old);
      value(await w.svc.cancel("ann", old, asked), "the cancel, held up");
      check("the cancel was for the old one: the new one stands", peek(w, next.order.id).status === "open" && peek(w, old).closeReason === "replaced", standing(w, old, next.order.id));
      // And the other way round: the cancel arrives first, long after its tap.
      const v = world();
      const was = (await place(v, "ann", MEME, kind, one)).order.id;
      v.advance(MIN);
      const tap = v.clock.now;
      v.advance(20 * SEC);
      value(await v.svc.cancel("ann", was, tap), "the cancel, held up");
      const since = await v.svc.place("ann", body(MEME, kind, two, { askedAt: tap + 3 * SEC }));
      check("a cancel that was held up does not stand in the way of what was asked for after it", since.ok && peek(v, was).askedAt === tap, codeOf(since));
    });
  }

  await scene("asked for since: two edits of one limit order", async () => {
    for (const [kind, first, one, two] of [["limit-buy", 90, 85, 80], ["limit-sell", 110, 115, 120]] as const) {
      const w = world();
      const old = (await place(w, "ann", MEME, kind, first)).order.id;
      w.advance(MIN);
      const edit = body(MEME, kind, one, { replaces: old, askedAt: w.clock.now });
      w.advance(10 * SEC);
      const later = await place(w, "ann", MEME, kind, two, { replaces: old, askedAt: w.clock.now });
      check(`(a ${kind} was changed)`, later.replacedId === old);
      refusedWith("the edit before that arrives, and is not made", await w.svc.place("ann", edit), "CHANGED_SINCE");
      check("... one order is its owner's, on the last terms asked for", w.store.all().filter((o) => isLive(o.status)).map((o) => o.levelUsd).join() === String(two), standing(w, old, later.order.id));
      const beside = await w.svc.place("ann", body(MEME, kind, one, { askedAt: edit.askedAt }));
      check("one that names none is an order of its own, whenever it was asked for", beside.ok && beside.value.replacedId === null, codeOf(beside));
    }
  });

  await scene("asked for since: that is said before anything else a page could only wait for", async () => {
    // Its page has stopped waiting for the answer.
    const w = world();
    const held = body(MEME, "stop-loss", 80, { askedAt: w.clock.now, sentAt: w.clock.now });
    w.advance(10 * SEC);
    await place(w, "ann", MEME, "stop-loss", 70);
    w.advance(PLACE_ANSWER_WITHIN_MS);
    refusedWith("a placement that comes too late, and after a later one", await w.svc.place("ann", held), "CHANGED_SINCE");
    // The one that stands there is being looked into.
    const v = world();
    const older = body(MEME, "stop-loss", 85, { askedAt: v.clock.now });
    v.advance(10 * SEC);
    const s = await unsettledSlide(v, "ann", MEME, "stop-loss", 80);
    v.proofs.ofOrder.set(s.id, LISTED_NOT_SHOWN);
    v.market.live(MEME, 100);
    refusedWith("(one asked for now has to wait for that)", await v.svc.place("ann", body(MEME, "stop-loss", 85)), "BUSY", SLIDE_CHECKING);
    refusedWith("a placement that is older than the one being looked into", await v.svc.place("ann", older), "CHANGED_SINCE");
    check("... which stands", v.store.all().length === 1 && isLive(peek(v, s.id).status), standing(v, s.id));
  });

  // Its owner cancels one that they have changed since the page they do it on
  // last read it. What stands is the one in its place, and they are told.
  for (const [kind, levels] of [["stop-loss", [80, 70, 60]], ["take-profit", [150, 160, 170]], ["limit-buy", [90, 85, 80]], ["limit-sell", [110, 115, 120]]] as const) {
    for (const times of [1, 2]) {
      await scene(`asked for since: a ${kind} is cancelled that was changed ${times === 1 ? "once" : "twice"} by then`, async () => {
        const w = world();
        const old = (await place(w, "ann", MEME, kind, levels[0])).order.id;
        // (One more beside it, that it has nothing to do with.)
        const beside = (await place(w, "ann", MEME, kind === "limit-sell" ? "limit-buy" : "limit-sell", kind === "limit-sell" ? 90 : 110)).order.id;
        let now = old;
        let before = w.clock.now;
        for (let i = 1; i <= times; i += 1) {
          w.advance(MIN);
          before = w.clock.now;
          w.advance(MIN);
          now = (await place(w, "ann", MEME, kind, levels[i], { replaces: now })).order.id;
        }
        check("(it was)", peek(w, old).closeReason === "replaced" && peek(w, now).status === "open", standing(w, old, now));
        const held = await w.svc.cancel("ann", old, before);
        check("a cancel from before the last change, held up on its way: the change is the later word", held.ok && held.value.id === old && peek(w, now).status === "open", codeOf(held));
        w.advance(SEC);
        refusedWith("one from after it: its owner is told that it has changed", await w.svc.cancel("ann", old), "CHANGED_SINCE", CHANGED_BEFORE);
        check("... and nothing was taken down", statusesOf(w, [now, beside]) === "open,open", standing(w, now, beside));
        // The two at once: the cancel had read it before it was changed.
        const later = levels[0] * (kind === "stop-loss" || kind === "limit-buy" ? 0.7 : 2);
        const at = now;
        w.store.beforeNext("move", async () => void (now = (await place(w, "ann", MEME, kind, later, { replaces: at })).order.id), { orderId: at });
        refusedWith("and one that is changed as it is being cancelled", await w.svc.cancel("ann", at), "CHANGED_SINCE", CHANGED_BEFORE);
        check("... stands as it was changed", now !== at && statusesOf(w, [now, beside]) === "open,open", standing(w, now, beside));
        // Checked, and cancelled as it stands.
        value(await w.svc.cancel("ann", now), "the cancel");
        check("then it is taken down, and the old one is cancelled too", codeOf(await w.svc.cancel("ann", old)) === "ok" && statusesOf(w, [now, beside]) === "cancelled,open", standing(w, now, beside));
        // Another one, placed since: a take profit or a stop is THE one there. A
        // limit order is an order of its own.
        w.advance(SEC);
        const next = (await place(w, "ann", MEME, kind, levels[1])).order.id;
        const again = await w.svc.cancel("ann", old);
        check(kind === "limit-buy" || kind === "limit-sell" ? "one placed since is not in its place" : "one placed since is in its place", codeOf(again) === (kind === "limit-buy" || kind === "limit-sell" ? "ok" : "CHANGED_SINCE") && peek(w, next).status === "open", codeOf(again));
      });
    }
  }

  await scene("asked for since: one is cancelled that was changed, and what it was changed for is gone. A buy's own exits stand beside it", async () => {
    const w = world();
    const { tp, sl } = await boughtWith(w, "ann", MEME);
    if (!tp || !sl) return check("both began", false);
    w.market.live(MEME, 100);
    for (const [kind, one, two] of [["take-profit", 150, 160], ["stop-loss", 80, 70]] as const) {
      const old = (await place(w, "ann", MEME, kind, one)).order.id;
      w.advance(MIN);
      value(await w.svc.cancel("ann", (await place(w, "ann", MEME, kind, two)).order.id), "the cancel");
      w.advance(SEC);
      const r = await w.svc.cancel("ann", old);
      check(`a ${kind}: nothing is in its place, and it is cancelled`, peek(w, old).closeReason === "replaced" && r.ok && r.value.id === old, codeOf(r));
    }
    check("... and the buy's own two stand", statusesOf(w, [tp.id, sl.id]) === "open,open", standing(w, tp.id, sl.id));

    // The other way about: the buy's own is taken down, and taken down again. The asset's stands there, and is no part of it.
    const mine = (await place(w, "ann", MEME, "stop-loss", 75)).order.id;
    w.advance(MIN);
    value(await w.svc.cancel("ann", sl.id), "the cancel");
    w.advance(SEC);
    const r = await w.svc.cancel("ann", sl.id);
    check("a buy's own stop, taken down twice, is cancelled: the asset's own is another one", r.ok && r.value.id === sl.id && peek(w, mine).status === "open", codeOf(r));
  });

  // Taken down on one page, and another set there. A page that still shows the
  // old one cancels that. A take profit or a stop is THE one there; a limit order
  // is an order of its own.
  for (const [kind, one, two] of [["stop-loss", 80, 70], ["take-profit", 150, 160], ["limit-buy", 90, 85], ["limit-sell", 110, 115]] as const) {
    await scene(`asked for since: a ${kind} is cancelled that had been taken down, and another set since`, async () => {
      const w = world();
      const old = (await place(w, "ann", MEME, kind, one)).order.id;
      w.advance(MIN);
      value(await w.svc.cancel("ann", old), "the cancel");
      w.advance(MIN);
      const before = w.clock.now;
      w.advance(MIN);
      const next = (await place(w, "ann", MEME, kind, two)).order.id;
      const held = await w.svc.cancel("ann", old, before);
      check("a cancel from before the new one, held up on its way: that is the later word", held.ok && held.value.id === old && peek(w, next).status === "open", codeOf(held));
      w.advance(SEC);
      const r = await w.svc.cancel("ann", old);
      if (ofPair(kind)) refusedWith("one from after it: its owner is told that it has changed", r, "CHANGED_SINCE", CHANGED_BEFORE);
      else check("one from after it: it is cancelled, and the new one has nothing to do with it", r.ok && r.value.id === old, codeOf(r));
      check("... and the new one stands", peek(w, next).status === "open", standing(w, old, next));
      value(await w.svc.cancel("ann", next), "the cancel");
      check("once that is taken down too, the old one is cancelled", codeOf(await w.svc.cancel("ann", old)) === "ok");
    });
  }

  await scene("asked for since: a stop is cancelled that had ended with its take profit, and another set since", async () => {
    const w = world();
    const old = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    await fills(w, "ann", MEME, await ready(w, "ann", MEME, "take-profit", 150), soldTokens(1, 100));
    check("(it ended)", peek(w, old).status === "cancelled" && peek(w, old).closeReason === "partner-filled", standing(w, old));
    w.advance(MIN);
    check("nothing is in its place yet: it is cancelled", codeOf(await w.svc.cancel("ann", old)) === "ok");
    const next = (await place(w, "ann", MEME, "stop-loss", 120)).order.id;
    w.advance(SEC);
    refusedWith("its owner is told that it has changed", await w.svc.cancel("ann", old), "CHANGED_SINCE", CHANGED_BEFORE);
    check("... and the new one stands", peek(w, next).status === "open", standing(w, next));
  });

  // What it was changed for has traded by then: "cancelled" would be untrue.
  for (const [kind, levels] of [["limit-buy", [90, 85, 80]], ["limit-sell", [110, 115, 120]], ["stop-loss", [80, 70, 60]], ["take-profit", [150, 160, 170]]] as const) {
    for (const times of [1, 2]) {
      await scene(`asked for since: a ${kind} is cancelled that was changed ${times === 1 ? "once" : "twice"}, and what it was changed for has filled`, async () => {
        const w = world();
        const old = (await place(w, "ann", MEME, kind, levels[0])).order.id;
        w.advance(MIN);
        const between = times === 1 ? old : (await place(w, "ann", MEME, kind, levels[1], { replaces: old })).order.id;
        w.advance(MIN);
        const before = w.clock.now;
        w.advance(MIN);
        const next = await ready(w, "ann", MEME, kind, levels[times], { replaces: between });
        await fills(w, "ann", MEME, next, kind === "limit-buy" ? boughtFor(25, 0.28) : soldTokens(1, kind === "limit-sell" ? 25 : 100));
        check("(it was)", peek(w, old).closeReason === "replaced" && peek(w, next).status === "filled", standing(w, old, next));
        const held = await w.svc.cancel("ann", old, before);
        check("a cancel from before the last change, held up on its way: the change is the later word", held.ok && held.value.id === old, codeOf(held));
        refusedWith("one from after it: its owner is told that it has filled", await w.svc.cancel("ann", old), "ALREADY_FILLED");
        if (!ofPair(kind)) return;
        // Another one set since is the one that stands there.
        w.advance(SEC);
        w.market.live(MEME, 100);
        const since = (await place(w, "ann", MEME, kind, levels[0])).order.id;
        w.advance(SEC);
        refusedWith("and once another is set there, that it has changed", await w.svc.cancel("ann", old), "CHANGED_SINCE", CHANGED_BEFORE);
        check("... which stands", peek(w, since).status === "open", standing(w, since));
      });
    }
  }

  await scene("asked for since: a cancel that loses a race, and then finds that the order has been changed", async () => {
    let races = false;
    let change = async () => {};
    const w = world({
      between: (real) => ({
        ...real,
        async move(id, input, now, guard) {
          if (input.type !== "cancel" || !races) return real.move(id, input, now, guard);
          races = false;
          const current = await real.get(id);
          await change();
          return { ok: false, current };
        },
      }),
    });
    const old = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    let next = "";
    change = async () => void (next = (await place(w, "ann", MEME, "stop-loss", 70)).order.id);
    w.advance(MIN);
    races = true;
    refusedWith("its owner is told", await w.svc.cancel("ann", old), "CHANGED_SINCE", CHANGED_BEFORE);
    check("... and the new one stands", peek(w, old).closeReason === "replaced" && peek(w, next).status === "open", standing(w, old, next));
  });

  await scene("asked for: when, as it is kept", async () => {
    const t = T0 + 5 * MIN;
    for (const [what, said, kept] of [
      ["as the page says", { askedAt: t - 20 * SEC, sentAt: t - 3 * SEC }, t - 20 * SEC],
      ["when it was sent, where the page says only that", { sentAt: t - 3 * SEC }, t - 3 * SEC],
      ["now, where it says nothing", {}, t],
      ["now, where the page says later than that", { askedAt: t + 60 * MIN }, t],
      ["never before there were clocks", { askedAt: -5 }, 0],
    ] as const) {
      const w = world();
      w.clock.now = t;
      const { order } = await place(w, "ann", MEME, "stop-loss", 80, said);
      check(`${what}`, peek(w, order.id).askedAt === kept && order.askedAt === iso(kept) && peek(w, order.id).createdAt === t, `${peek(w, order.id).askedAt - t}`);
    }
    // The cancel's own, in either of the two tries that it may take.
    for (const loses of [0, 1]) {
      let left = 0;
      const w = world({
        between: (real) => ({
          ...real,
          async move(id, input, now, guard) {
            if (input.type === "cancel" && left > 0) {
              left -= 1;
              return { ok: false, current: await real.get(id) };
            }
            return real.move(id, input, now, guard);
          },
        }),
      });
      for (const [what, said, kept] of [
        ["as the page says", t - 20 * SEC, t - 20 * SEC],
        ["now, where it says nothing", null, t],
        ["now, where the page says later than that", t + MIN, t],
        ["never earlier than its owner last asked for something of it", t - 9 * MIN, t - 4 * MIN],
      ] as const) {
        w.clock.now = t - 4 * MIN;
        const { order } = await place(w, "ann", MEME, "limit-buy", 80);
        w.clock.now = t;
        left = loses;
        value(await w.svc.cancel("ann", order.id, said), "the cancel");
        check(`a cancel${loses ? " that takes two tries" : ""}: ${what}`, left === 0 && peek(w, order.id).askedAt === kept && peek(w, order.id).closedAt === t, `${peek(w, order.id).askedAt - t}`);
      }
    }
  });
}

// ─────────────────────────── what a sale of everything has not taken ───────────────────────────

/** A sale is out of one wallet and of one moment. A buy that is held in another
 *  one, or was made after it, is still there to be sold, and so is the stop. */
async function stillHeld() {
  await scene("two wallets: one is sold out, and the other is not", async () => {
    const w = world();
    const here = await boughtWith(w, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_1);
    const there = await boughtWith(w, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_2);
    w.market.live(MEME, 100);
    const own = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const sale = await ready(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 });
    await fills(w, "ann", MEME, sale, soldTokens(3, 100), WALLET_1);
    check("what was bought into that one is over, with its own two", peek(w, here.buy.id).putAwayAt !== null && statusesOf(w, [here.tp?.id, here.sl?.id]) === "cancelled,cancelled");
    check("... what was bought into the other stands, with its own two and the token's own stop", peek(w, there.buy.id).putAwayAt === null && statusesOf(w, [there.tp?.id, there.sl?.id, own]) === "open,open,open", standing(w, own));
    w.market.live(MEME, 100);
    // (Its page may have shown one that is over by now.)
    const next = value(await w.svc.place("ann", body(MEME, "stop-loss", 55, { replaces: here.sl?.id })), "a new stop");
    check("a new stop is placed for that, in the old one's place", next.replacedId === own && peek(w, next.order.id).status === "open", standing(w, own, next.order.id));

    const rest = await ready(w, "ann", MEME, "limit-sell", 120, { sizePct: 100 });
    await fills(w, "ann", MEME, rest, soldTokens(3, 100), WALLET_2);
    check("the other is sold out too: everything is over", peek(w, there.buy.id).putAwayAt !== null && statusesOf(w, [there.tp?.id, there.sl?.id, next.order.id]) === "cancelled,cancelled,cancelled", standing(w, next.order.id));
    w.market.live(MEME, 100);
    const late = body(MEME, "stop-loss", 60, { replaces: next.order.id });
    refusedWith("... and a page that has not heard of it is told so", await w.svc.place("ann", late), "ALREADY_FILLED", soldBy("limit sell"));
    refusedWith("... that request again: the same", await w.svc.place("ann", late), "ALREADY_FILLED", soldBy("limit sell"));
    const more = await boughtWith(w, "ann", MEME, { tpPct: null, slPct: null }, boughtFor(25, 0.28), WALLET_1);
    w.market.live(MEME, 100);
    const since = await w.svc.place("ann", late);
    check("... until there is something to sell again", since.ok && !since.value.replayed && peek(w, more.buy.id).putAwayAt === null, codeOf(since));
  });

  for (const [what, buys, own] of [["and bought again since", "filled", "open"], ["while the next buy is being made", "filling", "open"], ["and nothing was bought since", null, "cancelled"]] as const) {
    await scene(`a sale of everything is proved minutes late, ${what}`, async () => {
      const w = world();
      const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
      const s = await sliding(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 });
      const t = aTrade(MEME);
      w.proofs.ofRef.set(t.ref, NOT_FOUND);
      w.advance(2 * SEC);
      const soldAt = w.clock.now;
      value(await sent(w, "ann", s, t.txId), "the report");
      w.advance(8 * SEC);
      const id = buys === null ? null : await ready(w, "ann", MEME, "limit-buy", 90);
      if (buys === "filled") await fills(w, "ann", MEME, id as string, boughtFor(25, 0.28));
      const flying = buys === "filling" ? await slideOn(w, "ann", id as string) : null;
      w.advance(5 * SEC);
      w.proofs.ofRef.set(t.ref, proved(t.ref, soldAt, soldTokens(3, 100)));
      await look(w);
      check(`the token's own stop ${own === "open" ? "stands: it is for that" : "is over"}`, peek(w, s.id).soldAll && peek(w, stop).status === own, standing(w, s.id, stop));
      if (!flying) return;
      const bought = aTrade(MEME);
      w.proofs.ofRef.set(bought.ref, proved(bought.ref, w.clock.now, boughtFor(25, 0.28)));
      value(await sent(w, "ann", flying, bought.txId), "the buy's report");
      check("... the buy is made, and held", peek(w, flying.id).status === "filled" && peek(w, flying.id).putAwayAt === null && peek(w, stop).status === "open", standing(w, flying.id, stop));
    });
  }

  // A buy that is being made as everything is sold may be made after that, and
  // nobody knows it yet: the stop stands till it is known what became of it. Then
  // it is asked about once more, by that same sale. A stop that was placed since
  // is not about what was sold.
  for (const [what, comes, wallet, own, since] of [
    ["is made, after it", "after", WALLET_1, "open", "open"],
    ["is found to have been made, before it", "before", WALLET_1, "cancelled", "open"],
    ["is found to have been made before it, in another wallet", "before", WALLET_2, "open", "open"],
    ["comes to nothing", "nothing", WALLET_1, "cancelled", "open"],
  ] as const) {
    for (const reset of [false, true]) {
      await scene(`everything is sold while a buy is being made, and that ${what}${reset ? "; the stop was set anew by then" : ""}`, async () => {
        const w = world();
        const first = (await place(w, "ann", MEME, "stop-loss", 20)).order.id;
        const tp = (await place(w, "ann", MEME, "take-profit", 300)).order.id;
        const sale = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
        const s = await slideFrom(w, await ready(w, "ann", MEME, "limit-buy", 90, { tpPct: null, slPct: null, wallet }), wallet);
        w.advance(2 * SEC);
        const early = w.clock.now;
        await reach(w, MEME, sale, 111);
        await fills(w, "ann", MEME, sale, soldTokens(3, 100), WALLET_1);
        check("for now the stop stands, and so does the take profit", statusesOf(w, [s.id, first, tp]) === "filling,open,open", standing(w, s.id, first, tp));
        w.advance(2 * SEC);
        const stop = reset ? (await place(w, "ann", MEME, "stop-loss", 30)).order.id : first;
        const rung = w.store.notifications.length;
        if (comes === "nothing") value(await nothingSent(w, "ann", s), "the report");
        else {
          const t = aTrade(MEME);
          w.proofs.ofRef.set(t.ref, proved(t.ref, comes === "after" ? w.clock.now : early, boughtFor(25, 0.28), undefined, wallet));
          value(await sent(w, "ann", s, t.txId), "the report");
        }
        check("... the buy is what it is", peek(w, s.id).status === (comes === "nothing" ? "triggered" : "filled") && (peek(w, s.id).putAwayAt !== null) === (comes === "before" && wallet === WALLET_1), standing(w, s.id));
        check(`... the stop ${(reset ? since : own) === "open" ? "stands" : "is over"}, and the take profit ${own === "open" ? "stands" : "is over"}`, statusesOf(w, [stop, tp]) === `${reset ? since : own},${own}` && [stop, tp].every((id) => isLive(peek(w, id).status) || peek(w, id).closeReason === "partner-filled"), standing(w, stop, tp));
        check("... and rings nothing", w.store.notifications.length === rung && [stop, tp].every((id) => bellsOf(w, id).length === 0));
      });
    }
  }

  await scene("everything is sold while a buy is being made, and nobody hears what became of that", async () => {
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 20)).order.id;
    const sale = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
    const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100, tpPct: null, slPct: null });
    w.advance(2 * SEC);
    const early = w.clock.now;
    await reach(w, MEME, sale, 111);
    await fills(w, "ann", MEME, sale, soldTokens(3, 100));
    await watchFor(w, SILENT.launch + MIN);
    check("it is let go, and may have bought: the stop stands", isLive(peek(w, s.id).status) && flagged(w, s) !== null && peek(w, stop).status === "open", standing(w, s.id, stop));
    // Its trade turns up, from before that sale: what it bought was sold with the rest.
    w.lands(`sig:${sig(4)}`, worth(100), { side: "buy", at: early, seenAt: w.clock.now });
    await watchFor(w, 10 * MIN);
    check("its trade turns up, made before that sale: it is over with what was sold, and so is the stop", peek(w, s.id).status === "filled" && peek(w, s.id).putAwayAt !== null && peek(w, stop).closeReason === "partner-filled", standing(w, s.id, stop));
  });

  // Two wallets, each sold out by an order of its own; and the first of the two
  // sales is known last. The stop was set between them.
  await scene("two wallets are sold out, and the first sale of the two is proved last", async () => {
    const w = world();
    const here = await boughtWith(w, "ann", MEME, { tpPct: null, slPct: null }, boughtFor(25, 0.28), WALLET_1);
    const there = await boughtWith(w, "ann", MEME, { tpPct: null, slPct: null }, boughtFor(25, 0.28), WALLET_2);
    w.market.live(MEME, 100);
    const rest = (await place(w, "ann", MEME, "limit-sell", 120, { sizePct: 100 })).order.id;
    const first = await sliding(w, "ann", MEME, "limit-sell", 110, { sizePct: 100, wallet: WALLET_2 });
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, NOT_FOUND);
    w.advance(2 * SEC);
    const soldAt = w.clock.now;
    value(await sent(w, "ann", first, t.txId), "the report");
    w.advance(5 * SEC);
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    await reach(w, MEME, rest, 121);
    await fills(w, "ann", MEME, rest, soldTokens(3, 100), WALLET_1);
    check("(as far as is known, the other wallet holds what it bought: the stop stands)", peek(w, here.buy.id).putAwayAt !== null && peek(w, there.buy.id).putAwayAt === null && peek(w, stop).status === "open", standing(w, stop));
    w.proofs.ofRef.set(t.ref, proved(t.ref, soldAt, soldTokens(3, 100), undefined, WALLET_2));
    await look(w);
    check("then that is known to be sold as well: nothing is held, and the stop is over", peek(w, first.id).status === "filled" && peek(w, there.buy.id).putAwayAt !== null && peek(w, stop).closeReason === "partner-filled", standing(w, first.id, stop));
  });

  // Mid-slide as everything is sold, a stop is left to finish; it is over as it
  // is let go, unless there is something it is for.
  for (const [what, other, ends] of [["and nothing else is held", false, true], ["and a buy is held in another wallet", true, false]] as const) {
    await scene(`everything is sold while the stop is being slid on, ${what}`, async () => {
      const w = world();
      if (other) await boughtWith(w, "ann", MEME, { tpPct: null, slPct: null }, boughtFor(25, 0.28), WALLET_2);
      w.market.live(MEME, 100);
      const sale = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
      const stop = await ready(w, "ann", MEME, "stop-loss", 80);
      const s = await slideFrom(w, stop, WALLET_1);
      await reach(w, MEME, sale, 111);
      await fills(w, "ann", MEME, sale, soldTokens(3, 100), WALLET_1);
      check("(the stop is being slid on still)", peek(w, stop).status === "filling", standing(w, stop));
      value(await nothingSent(w, "ann", s), "the report");
      check(ends ? "it is over with its slide" : "its slide came to nothing, and it stands", ends ? peek(w, stop).closeReason === "partner-filled" : isLive(peek(w, stop).status), standing(w, stop));
    });
  }
}

// ─────────────────────────── the watcher ───────────────────────────

/** The price a ready order must pass to wait again: its level and the band. */
const bandEdge = (kind: OrderKind, level: number) => (ORDER_WAITS_ABOVE[kind] ? level - level * REARM_BAND_FRACTION : level + level * REARM_BAND_FRACTION);
/** A hair past that edge. */
const pastBand = (kind: OrderKind, level: number) => (ORDER_WAITS_ABOVE[kind] ? bandEdge(kind, level) * 0.999 : bandEdge(kind, level) * 1.001);
const emptyTally = (over: Partial<SweepResult> = {}): SweepResult => ({ handedBack: 0, because: null, paused: false, scanned: 0, assets: 0, priced: 0, blind: 0, triggered: 0, rearmed: 0, expired: 0, filled: 0, released: 0, failed: 0, errors: 0, capped: 0, next: null, deferred: 0, sent: 0, trouble: null, unread: 0, ...over });

async function watching() {
  check("the watcher's own pace is slow enough for a second look to confirm the first, and fast enough to do it in time", SWEEP_EVERY_MS >= CONFIRM_AFTER_MS && SWEEP_EVERY_MS <= CONFIRM_WITHIN_MS);

  await scene("watching: one sighting, then a second", async () => {
    const w = world();
    const placed = await place(w, "ann", MEME, "stop-loss", 80);
    const id = placed.order.id;

    const quiet = await look(w);
    check("a look at a price short of the level: one order, one asset, priced, nothing moved", eq(quiet, emptyTally({ scanned: 1, assets: 1, priced: 1 })), show(quiet));
    const afterQuiet = await record(w, id);
    check("... and the look and its price are recorded on the order", afterQuiet.lastCheckedAt === w.clock.now && afterQuiet.lastPriceUsd === 100 && afterQuiet.lastPriceAt === w.clock.now && afterQuiet.status === "open" && afterQuiet.pendingSince === null);

    w.market.live(MEME, 79);
    const first = await look(w);
    const counting = await record(w, id);
    check("the first sighting past the level moves nothing", eq(first, emptyTally({ scanned: 1, assets: 1, priced: 1 })) && counting.status === "open" && counting.triggerCount === 0, show(first));
    check("... it only starts the count", counting.pendingSince === w.clock.now && counting.pendingPriceUsd === 79);
    check("... which is not told: its owner's screen is given the last price and the minute it was read in, nothing finer", eq(value(await w.svc.get("ann", id), "the order").watch, { lastPriceUsd: "79", lastPriceAt: iso(Math.floor(w.clock.now / MIN) * MIN) }), show(value(await w.svc.get("ann", id), "the order").watch));
    check("... and nobody is told", w.store.notifications.length === 0 && w.bell.rung.length === 0 && eq(names(w, id), ["placed"]));

    const second = await look(w);
    const readyNow = await record(w, id);
    check("the second sighting, a look later, makes it ready", eq(second, emptyTally({ scanned: 1, assets: 1, priced: 1, triggered: 1 })) && readyNow.status === "triggered", show(second));
    check("... at the price and time of that second look", readyNow.triggeredAt === w.clock.now && readyNow.triggeredPriceUsd === 79 && readyNow.triggerCount === 1 && readyNow.pendingSince === null && readyNow.pendingPriceUsd === null);
    check("exactly one bell row is written, for its owner and this order", eq(w.store.notifications.map((n) => [n.userId, n.orderId, n.at]), [["ann", id, w.clock.now]]), show(w.store.notifications));
    check("... the bell is rung once, with that row", eq(w.bell.rung, [{ userId: "ann", notificationId: w.store.notifications[0].id }]), show(w.bell.rung));
    check("... and the history line of the trigger carries it", eq(eventsOf(w, id).map((e) => [e.type, e.notificationId]), [["placed", null], ["triggered", w.store.notifications[0].id]]));
    const view = value(await w.svc.get("ann", id), "the order");
    check("the owner is sent a ready order", view.status === "triggered" && view.trigger.count === 1 && view.trigger.priceUsd === "79" && view.trigger.at === iso(w.clock.now));

    await look(w);
    await look(w);
    check("while it stays ready nothing more is written or rung", w.store.notifications.length === 1 && w.bell.rung.length === 1 && eq(names(w, id), ["placed", "triggered"]) && (await record(w, id)).triggerCount === 1);
  });

  await scene("watching: how long after the first sighting", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
    w.market.live(MEME, 151);
    await look(w);
    check("the count has started", (await record(w, id)).pendingSince === w.clock.now);
    await look(w, CONFIRM_AFTER_MS - 1);
    check("a second sighting one millisecond too soon does not make it ready", (await record(w, id)).status === "open" && w.store.notifications.length === 0);
    await look(w, 1);
    check("at exactly the wait it does", (await record(w, id)).status === "triggered" && w.store.notifications.length === 1);

    // Too late: the first sighting is too old to be confirmed, and the count starts again.
    const late = world();
    const lateId = (await place(late, "ann", MEME, "take-profit", 150)).order.id;
    late.market.live(MEME, 151);
    await look(late);
    late.market.none(MEME);
    await look(late, CONFIRM_WITHIN_MS + 1 - SWEEP_EVERY_MS);
    late.market.live(MEME, 151);
    const restarted = await look(late);
    const again = await record(late, lateId);
    check("a second sighting later than the window starts the count again", restarted.triggered === 0 && again.status === "open" && again.pendingSince === late.clock.now, show(again.pendingSince));
    await look(late);
    check("... and the next look confirms that one", (await record(late, lateId)).status === "triggered");
  });

  await scene("watching: a stock's two sightings are a minute apart", async () => {
    // A stock's price is one feed's, each answer of which is kept a minute:
    // two readings closer than that may be one answer, asked for twice by two
    // processes that each stamped it for themselves.
    const w = world();
    const id = (await place(w, "ann", STOCK, "limit-buy", 90)).order.id;
    const beside = (await place(w, "ann", MEME, "limit-buy", 90)).order.id;
    w.market.live(STOCK, 89);
    w.market.live(MEME, 89);
    await look(w);
    const first = w.clock.now;
    check("the first sighting starts both counts", peek(w, id).pendingSince === first && peek(w, beside).pendingSince === first);
    await look(w);
    check("a look later the launch is ready and the stock is not", peek(w, beside).status === "triggered" && peek(w, id).status === "open");
    while (w.clock.now + SWEEP_EVERY_MS < first + STOCK_CONFIRM_AFTER_MS) await look(w);
    w.clock.now = first + STOCK_CONFIRM_AFTER_MS - 1;
    await w.svc.sweep();
    check("every look inside the minute saw it past its level, the last one a millisecond short of it: still waiting, on the FIRST sighting", peek(w, id).status === "open" && peek(w, id).pendingSince === first && peek(w, id).lastPriceAt === w.clock.now);
    await look(w, 1);
    check("at the minute it is ready", peek(w, id).status === "triggered" && bellsOf(w, id).length === 1);

    // By the READINGS' own times, and not by when they were looked at.
    const kept = world();
    const kid = (await place(kept, "ann", STOCK, "limit-buy", 90)).order.id;
    kept.market.taken(STOCK, 89, T0);
    await look(kept);
    kept.market.taken(STOCK, 89, T0 + STOCK_CONFIRM_AFTER_MS - 1);
    await look(kept, 80 * SEC);
    check("a second reading taken inside the minute, met after it, confirms nothing", peek(kept, kid).status === "open" && peek(kept, kid).pendingSince === T0);
    kept.market.taken(STOCK, 89, T0 + STOCK_CONFIRM_AFTER_MS);
    await look(kept, SEC);
    check("... and one taken a minute after the first does", peek(kept, kid).status === "triggered");

    // The first sighting goes stale as any other does.
    const late = world();
    const lid = (await place(late, "ann", STOCK, "limit-buy", 90)).order.id;
    late.market.live(STOCK, 89);
    await look(late);
    late.market.none(STOCK);
    await look(late, CONFIRM_WITHIN_MS + 1 - SWEEP_EVERY_MS);
    late.market.live(STOCK, 89);
    await look(late);
    check("a second sighting later than the window starts the count again", peek(late, lid).status === "open" && peek(late, lid).pendingSince === late.clock.now);
    check("(a minute's wait always fits inside that window, with looks to spare)", STOCK_CONFIRM_AFTER_MS + 2 * SWEEP_EVERY_MS < CONFIRM_WITHIN_MS);
  });

  await scene("watching: a stock that splits", async () => {
    // Ten new shares for each old one. A token's own price does not move; the
    // price of a share is a tenth, for nobody's loss, and a buy that waits
    // under it must not take that for its level.
    const w = world();
    const splits = (perToken: number, priceUsd: number) => {
      w.market.shares.set(assetKey(STOCK), perToken);
      w.market.live(STOCK, priceUsd);
    };
    w.market.live(STOCK, 500);
    const id = (await place(w, "ann", STOCK, "limit-buy", 400)).order.id;
    const near = (await place(w, "ann", STOCK, "limit-buy", 480)).order.id;
    check("an order on a stock keeps how many shares a token stood for in its price, and one on a launch keeps none", peek(w, id).sharesPerToken === 1 && peek(w, (await place(w, "ann", MEME, "limit-buy", 90)).order.id).sharesPerToken === null);
    await look(w);
    splits(10, 50);
    const seen = await look(w);
    const o = peek(w, id);
    check("the look that sees the split puts the level in the new shares, and the price it was placed at", o.levelUsd === 40 && o.placedPriceUsd === 50 && o.sharesPerToken === 10 && o.lastPriceUsd === 50 && o.lastPriceAt === w.clock.now, show(o));
    check("... and it is not reached: no sighting, nothing ready, nobody told", o.status === "open" && o.pendingSince === null && seen.triggered === 0 && w.store.notifications.length === 0);
    check("its owner reads the new level, on the list and on the chart", value(await w.svc.list("ann", { asset: STOCK }), "the list").some((v) => v.id === id && v.levelUsd === "40" && v.placedPriceUsd === "50"));
    check("its history says it once", eq(w.store.events.filter((e) => e.orderId === id).map((e) => [e.type, e.detail, e.priceUsd]), [["placed", null, 500], ["split", "1 to 10 shares to the token", 40]]), show(w.store.events.filter((e) => e.orderId === id)));
    for (let i = 0; i < 8; i += 1) await look(w);
    check("however long it stays there, it waits", peek(w, id).status === "open" && peek(w, near).status === "open" && w.store.events.filter((e) => e.type === "split").length === 2);

    // Its level, in the new shares, is a level like any other.
    w.market.live(STOCK, 39);
    for (let i = 0; i < 12 && peek(w, id).status === "open"; i += 1) await look(w);
    check("the price of a new share falls to it: ready, both of them", peek(w, id).status === "triggered" && peek(w, near).status === "triggered" && peek(w, id).triggeredPriceUsd === 39);
    // Split again while it is ready.
    splits(20, 19.5);
    await look(w);
    check("a ready order goes into the new shares too, and stays ready", peek(w, id).status === "triggered" && peek(w, id).levelUsd === 20 && peek(w, id).triggeredPriceUsd === 19.5 && peek(w, id).triggerCount === 1, show(peek(w, id)));
    splits(20, 25);
    await look(w, REARM_AFTER_MS);
    check("... until the price goes back over its level", peek(w, id).status === "open" && peek(w, id).levelUsd === 20);

    // The same placement again, whose first answer never reached its browser,
    // is that order still, though its level reads otherwise by now.
    const again = world();
    const sent = body(STOCK, "limit-buy", 90);
    const first = value(await again.svc.place("ann", sent), "the placement").order.id;
    again.market.shares.set(assetKey(STOCK), 10);
    again.market.live(STOCK, 10);
    await look(again);
    const replay = await again.svc.place("ann", sent);
    check("a placement sent again after a split is answered with its order, at its new level", replay.ok && replay.value.replayed && replay.value.order.id === first && replay.value.order.levelUsd === "9" && again.store.all().length === 1, show(replay));
    refusedWith("... and another order under that key is refused still: one of another size", await again.svc.place("ann", { ...sent, sizeUsd: 26 }), "INVALID_KEY");
    refusedWith("... or at another level than a split makes", await again.svc.place("ann", { ...sent, levelUsd: 9.63 }), "INVALID_KEY");
    const launched = body(MEME, "limit-buy", 90);
    await again.svc.place("ann", launched);
    refusedWith("a launch does not split: another level is another order, however far off", await again.svc.place("ann", { ...launched, levelUsd: 9 }), "INVALID_KEY");

    // A reading nothing can be judged by says nothing of a split either.
    const stale = world();
    stale.market.live(STOCK, 500);
    const sid = (await place(stale, "ann", STOCK, "limit-buy", 400)).order.id;
    stale.advance(10 * MIN);
    stale.market.shares.set(assetKey(STOCK), 10);
    stale.market.taken(STOCK, 50, stale.clock.now - MAX_PRICE_AGE_MS - 1);
    stale.market.wordAsked.length = 0;
    const dim = await look(stale);
    check("a reading too old to judge by leaves an order in the shares it was in, and the token is not asked", stale.market.wordAsked.length === 0 && dim.blind === 1 && peek(stale, sid).levelUsd === 400 && peek(stale, sid).sharesPerToken === 1 && peek(stale, sid).lastPriceUsd === 500, show([dim, peek(stale, sid)]));

    // What moves the count and is no split leaves the level alone.
    const quiet = world();
    quiet.market.live(STOCK, 500);
    const kept = (await place(quiet, "ann", STOCK, "limit-buy", 400)).order.id;
    for (const dividend of [1.0028, 1.02, 1.118751]) {
      quiet.market.shares.set(assetKey(STOCK), dividend);
      quiet.market.live(STOCK, 500 / dividend);
      await look(quiet);
    }
    check("dividends move the count and not the level", peek(quiet, kept).levelUsd === 400 && peek(quiet, kept).sharesPerToken === 1 && peek(quiet, kept).lastPriceUsd === 500 / 1.118751);

    // One server that has the count right and one that has it wrong, taking
    // turns, and a token that says which, or does not answer. (Going by each
    // server's own count passed the order back and forth between them: every
    // look began the count of sightings again, and wrote a line of history.)
    for (const word of [8, null]) {
      const torn = world();
      const said = word === null ? "the token does not answer" : "the token says which is right";
      torn.market.word.set(assetKey(STOCK), word);
      torn.market.shares.set(assetKey(STOCK), 8);
      torn.market.live(STOCK, 100);
      const both = (await place(torn, "ann", STOCK, "limit-buy", 90)).order.id;
      let turn = 0;
      /** The next look, by one server or the other; a share at this price. */
      const lookBy = (usd: number) => {
        const wrong = (turn += 1) % 2 === 0;
        torn.market.shares.set(assetKey(STOCK), wrong ? 1 : 8);
        torn.market.live(STOCK, wrong ? usd * 8 : usd);
        return look(torn);
      };
      const lines = torn.store.events.length;
      let moved = 0;
      for (let i = 0; i < 40; i += 1) {
        await lookBy(100);
        const o = peek(torn, both);
        if (o.levelUsd !== 90 || o.sharesPerToken !== 8 || o.lastPriceUsd !== 100 || o.placedPriceUsd !== 100) moved += 1;
      }
      check(`two servers with two counts, ${said}: the order stays in the shares it was placed in, and each of them judges it there`, moved === 0 && peek(torn, both).status === "open" && torn.store.events.length === lines, `${moved} times not, ${show(peek(torn, both))}`);
      let looks = 0;
      while (peek(torn, both).status === "open" && looks < 12) {
        await lookBy(85);
        looks += 1;
      }
      check("... its price falls to it: ready in as many looks as any stock's", peek(torn, both).status === "triggered" && peek(torn, both).triggeredPriceUsd === 85 && looks <= STOCK_CONFIRM_AFTER_MS / SWEEP_EVERY_MS + 1, `${peek(torn, both).status} after ${looks} looks`);
      torn.market.shares.set(assetKey(STOCK), 1);
      torn.market.live(STOCK, 85 * 8);
      const yes = await torn.svc.beginFill("ann", both);
      check("... and a slide at the server that has it wrong is judged like any other", yes.ok && yes.value.plan.levelUsd === 90 && yes.value.plan.priceUsd === 85 && torn.store.events.every((e) => e.type !== "split"), show(yes));
    }

    // It splits while its order is being filled, ten for one. What is written
    // of that fill stands beside a level of $400, and is in the same shares.
    for (const how of ["named by its browser", "found by the watcher"] as const) {
      const mid = world();
      mid.market.live(STOCK, 500);
      const slid = await sliding(mid, "ann", STOCK, "limit-buy", 400);
      mid.market.shares.set(assetKey(STOCK), 10);
      mid.market.word.set(assetKey(STOCK), 10);
      mid.market.live(STOCK, 39);
      const ref = "intent:buyofasplitstock1";
      mid.lands(ref, worth(25), { asset: STOCK, side: "buy", seenAt: mid.clock.now + MIN, names: [ref, `sig:${sig(7)}`] });
      mid.advance(5 * SEC);
      if (how === "named by its browser") value(await mid.svc.reportFill("ann", slid.id, { claimId: slid.claimId, outcome: "sent", txId: sig(7) }), "the report");
      for (let i = 0; i < 40 && peek(mid, slid.id).status !== "filled"; i += 1) await look(mid);
      const o = peek(mid, slid.id);
      check(`a stock that splits while its order is being filled (${how}): the price of the fill is in the order's own shares`, o.status === "filled" && o.sharesPerToken === 1 && o.levelUsd === 400 && o.filledPriceUsd === 390, show([o.status, o.sharesPerToken, o.levelUsd, o.filledPriceUsd]));
    }

    // Everybody knows that it has split but the token, which does not answer.
    const mute = world();
    mute.market.live(STOCK, 500);
    const told = (await place(mute, "ann", STOCK, "limit-buy", 400)).order.id;
    mute.market.word.set(assetKey(STOCK), null);
    mute.market.shares.set(assetKey(STOCK), 10);
    mute.market.live(STOCK, 50);
    await look(mute);
    check("a split the token does not say: the order stays as it was placed, and is judged there", peek(mute, told).levelUsd === 400 && peek(mute, told).sharesPerToken === 1 && peek(mute, told).lastPriceUsd === 500 && peek(mute, told).pendingSince === null, show(peek(mute, told)));
    // One placed since is in the new ones. Each is judged in its own.
    const since = (await place(mute, "bob", STOCK, "limit-buy", 45)).order.id;
    mute.market.live(STOCK, 42);
    for (let i = 0; i < 12 && peek(mute, since).status === "open"; i += 1) await look(mute);
    check("two orders of one stock in two counts of its shares: each is judged, and keeps the price, in its own", peek(mute, since).status === "triggered" && peek(mute, since).lastPriceUsd === 42 && peek(mute, told).status === "open" && peek(mute, told).lastPriceUsd === 420, show([peek(mute, since).lastPriceUsd, peek(mute, told).lastPriceUsd]));
    mute.market.word.set(assetKey(STOCK), 10);
    await look(mute);
    await look(mute);
    check("... and when it says so, the first goes into the new ones, once", peek(mute, told).levelUsd === 40 && peek(mute, told).lastPriceUsd === 42 && mute.store.events.filter((e) => e.type === "split").length === 1);

    // The token is asked where the two differ by a split, and not otherwise.
    const calm = world();
    calm.market.shares.set(assetKey(STOCK), 1.02);
    calm.market.live(STOCK, 500);
    await place(calm, "ann", STOCK, "limit-buy", 480);
    calm.market.shares.set(assetKey(STOCK), 1.04);
    for (let i = 0; i < 5; i += 1) await look(calm);
    check("no split: the token is not asked", calm.market.wordAsked.length === 0, String(calm.market.wordAsked.length));

    // An order that moved between the look's read and its write is left to the
    // next look, and judged on nothing meanwhile.
    const raced = world();
    raced.market.live(STOCK, 500);
    const rid = (await place(raced, "ann", STOCK, "limit-buy", 400)).order.id;
    raced.market.shares.set(assetKey(STOCK), 10);
    raced.market.live(STOCK, 50);
    raced.store.beforeNext("putInShares", () => raced.store.move(rid, { type: "cancel", reason: "user" }, raced.clock.now).then(() => {}));
    await look(raced);
    check("one its owner took down at that moment stays as it was", raced.store.armed() === 0 && peek(raced, rid).status === "cancelled" && peek(raced, rid).levelUsd === 400 && raced.store.events.every((e) => e.type !== "split"));
    const failing = world();
    failing.market.live(STOCK, 500);
    const fid = (await place(failing, "ann", STOCK, "limit-buy", 400)).order.id;
    const other = (await place(failing, "bob", STOCK, "limit-buy", 480)).order.id;
    failing.market.shares.set(assetKey(STOCK), 10);
    failing.market.live(STOCK, 50);
    failing.store.failNext("putInShares", { orderId: fid });
    await look(failing);
    check("a write that fails stops nobody else's order, and judges nothing", peek(failing, fid).levelUsd === 400 && peek(failing, fid).status === "open" && peek(failing, fid).pendingSince === null && peek(failing, other).levelUsd === 48);
    await look(failing);
    check("... and the next look does it", peek(failing, fid).levelUsd === 40 && peek(failing, fid).status === "open");
  });

  await scene("sliding: a stock that split since the last look", async () => {
    const reached = async () => {
      const w = world();
      w.market.live(STOCK, 500);
      const id = (await place(w, "ann", STOCK, "limit-buy", 480)).order.id;
      w.market.live(STOCK, 470);
      for (let i = 0; i < 12 && peek(w, id).status === "open"; i += 1) await look(w);
      w.advance(5 * SEC);
      return { w, id };
    };
    // Still under its level, in the new shares.
    const under = await reached();
    under.w.market.shares.set(assetKey(STOCK), 10);
    under.w.market.live(STOCK, 47);
    const yes = await under.w.svc.beginFill("ann", under.id);
    check("the slide is judged in the new shares, and told the new level", yes.ok && yes.value.plan.levelUsd === 48 && yes.value.plan.priceUsd === 47 && yes.value.order.levelUsd === "48" && peek(under.w, under.id).status === "filling", show(yes));

    // Back over it, though far under the old figure.
    const over = await reached();
    over.w.market.shares.set(assetKey(STOCK), 10);
    over.w.market.live(STOCK, 48.1);
    const no = await over.w.svc.beginFill("ann", over.id);
    refusedWith("a price over the new level is not reached, however far under the old one", no, "LEVEL_NOT_REACHED");
    check("... it says the price, stays ready, and no slide began", !no.ok && no.refusal.priceUsd === 48.1 && peek(over.w, over.id).status === "triggered" && peek(over.w, over.id).fillAttempts === 0 && peek(over.w, over.id).levelUsd === 48);

    // Two percent over it, a minute after it became ready.
    const left = await reached();
    left.w.advance(REARM_AFTER_MS);
    left.w.market.shares.set(assetKey(STOCK), 10);
    left.w.market.live(STOCK, 49);
    const back = await left.w.svc.beginFill("ann", left.id);
    check("well past the new level it goes back to waiting, by the rule a look goes by", !back.ok && back.refusal.code === "LEVEL_NOT_REACHED" && peek(left.w, left.id).status === "open" && peek(left.w, left.id).levelUsd === 48, show([back, peek(left.w, left.id).status]));

    // Between two readings of it: the older one is no news of a split, and the
    // newer is what the slide is judged on.
    const behind = await reached();
    const before = behind.w.clock.now - 20 * SEC;
    behind.w.market.shares.set(assetKey(STOCK), 10);
    behind.w.market.taken(STOCK, 48.4, before);
    const old = await behind.w.svc.beginFill("ann", behind.id);
    check("a reading older than the last look's puts the order in no new shares, and decides nothing", old.ok && old.value.plan.levelUsd === 480 && old.value.plan.priceUsd === 470 && peek(behind.w, behind.id).sharesPerToken === 1, show(old));

    // Taken down while its price was being read.
    const gone = await reached();
    gone.w.market.shares.set(assetKey(STOCK), 10);
    gone.w.market.live(STOCK, 47);
    gone.w.store.beforeNext("putInShares", () => gone.w.store.move(gone.id, { type: "cancel", reason: "user" }, gone.w.clock.now).then(() => {}));
    const late = await gone.w.svc.beginFill("ann", gone.id);
    check("an order that moved at that very moment is not slid on", !late.ok && late.refusal.code === "BUSY" && peek(gone.w, gone.id).status === "cancelled" && peek(gone.w, gone.id).fillAttempts === 0, show(late));
  });

  await scene("placing: a chart and a server that count a stock's shares differently", async () => {
    // The owner sets a level on a chart. One process drew it, another takes the
    // order, and each has its own count of the shares: for a while after a
    // split nobody announced, one of the two may be the old one.
    const placing = async (priceUsd: number, counts: { server: number; token: number | null }, levelUsd: number, seenPriceUsd?: number) => {
      const w = world();
      w.market.shares.set(assetKey(STOCK), counts.server);
      w.market.word.set(assetKey(STOCK), counts.token);
      w.market.live(STOCK, priceUsd);
      const r = await w.svc.place("ann", body(STOCK, "limit-buy", levelUsd, seenPriceUsd === undefined ? {} : { seenPriceUsd }));
      return { w, r, o: w.store.all()[0] ?? null };
    };
    const kept = (o: OrderRecord | null) => show(o && [o.levelUsd, o.sharesPerToken, o.placedPriceUsd]);

    // Ten for one, and the server does not know yet: a share is $150 on the
    // chart and $1,500 here.
    const late = await placing(1_500, { server: 1, token: 10 }, 140);
    check("a level of $140 under $150, where the server still says $1,500: kept in the new shares", kept(late.o) === show([140, 10, 150]), kept(late.o));
    late.w.market.live(STOCK, 1_450);
    for (let i = 0; i < 8; i += 1) await look(late.w);
    check("... it waits at $145, whoever counts", peek(late.w, late.o.id).status === "open" && peek(late.w, late.o.id).lastPriceUsd === 145);
    late.w.market.shares.set(assetKey(STOCK), 10);
    late.w.market.live(STOCK, 139);
    for (let i = 0; i < 12 && peek(late.w, late.o.id).status === "open"; i += 1) await look(late.w);
    check("... and is ready at $139", peek(late.w, late.o.id).status === "triggered" && late.w.store.events.every((e) => e.type !== "split"));

    // One for ten.
    const joined = await placing(1_500, { server: 1, token: 0.1 }, 14_000);
    check("a level of $14,000 under $15,000, where the server still says $1,500: not refused, and kept in the new shares", kept(joined.o) === show([14_000, 0.1, 15_000]), show(joined.r));

    // Neither of the two knows it yet, and the token does.
    const neither = await placing(1_500, { server: 1, token: 10 }, 1_200);
    check("a level of $1,200 under $1,500, where both are the old ones: kept in the old shares", kept(neither.o) === show([1_200, 1, 1_500]), kept(neither.o));
    neither.w.market.shares.set(assetKey(STOCK), 10);
    neither.w.market.live(STOCK, 150);
    await look(neither.w);
    check("... and in the new ones since the server knows", peek(neither.w, neither.o.id).levelUsd === 120 && peek(neither.w, neither.o.id).sharesPerToken === 10);

    // Only the chart is the old one: the level is no longer under the price.
    const stale = await placing(150, { server: 10, token: 10 }, 1_400);
    refusedWith("a level of $1,400 set on an old chart, where a share is $150 by now: refused, with that price", stale.r, "LEVEL_NOT_UNDER_PRICE");
    check("... which is the server's", !stale.r.ok && stale.r.refusal.priceUsd === 150);

    // A level that is far from the price and means it.
    const far = await placing(1_500, { server: 1, token: 1 }, 300);
    check("a level a long way under the price is a level like any other", kept(far.o) === show([300, 1, 1_500]) && far.w.market.wordAsked.length === 1);
    const unsaid = await placing(1_500, { server: 1, token: null }, 300);
    check("... whether the token answers or not", kept(unsaid.o) === show([300, 1, 1_500]) && unsaid.w.market.wordAsked.length === 1);
    const close = await placing(1_500, { server: 1, token: 10 }, 1_400);
    check("one within a fifth of the price is in the server's shares, and the token is not asked", kept(close.o) === show([1_400, 1, 1_500]) && close.w.market.wordAsked.length === 0);
    const meme = world();
    await place(meme, "ann", MEME, "limit-buy", 9);
    check("nor is it for a launch, however far off", meme.market.wordAsked.length === 0 && meme.store.all()[0].levelUsd === 9);

    // Where the page says what its chart showed, nothing is guessed. Three for
    // two: the level of an old chart is under the new price all the same, and
    // was kept half as high again as its owner meant it.
    const again = await placing(1_000, { server: 1.5, token: 1.5 }, 945, 1_500);
    refusedWith("a level of $945 set under $1,500, where a share is $1,000 by now: its owner is to look at the price again", again.r, "PRICE_MOVED");
    check("... and is given it", !again.r.ok && again.r.refusal.priceUsd === 1_000);
    check("... and nothing is kept", again.w.store.all().length === 0);
    const knew = await placing(1_500, { server: 1, token: 1.5 }, 945, 1_000);
    check("the chart knew and the server did not: kept in the chart's shares", kept(knew.o) === show([945, 1.5, 1_000]), kept(knew.o));
    const nobody = await placing(1_000, { server: 1.5, token: null }, 945, 1_500);
    refusedWith("where the token does not answer, neither of the two is gone by", nobody.r, "PRICE_MOVED");
    // No split at all: a share simply fell by a fifth since that chart was
    // drawn. Told that there was no price, its owner tried again for an hour.
    const really = await placing(79, { server: 1, token: 1 }, 70, 100);
    refusedWith("a stock that fell from $100 to $79 since: told that the price has moved, and not that there is none", really.r, "PRICE_MOVED");
    check("... and set again by what it is now, it is placed", !really.r.ok && really.r.refusal.priceUsd === 79 && (await placing(79, { server: 1, token: 1 }, 70, 79)).r.ok);
    const deep = await placing(1_500, { server: 1, token: 10 }, 300, 1_490);
    check("a level a long way under a price that both agree on: the token is not asked", kept(deep.o) === show([300, 1, 1_500]) && deep.w.market.wordAsked.length === 0, kept(deep.o));
    const paid = await placing(1_500, { server: 1.02, token: 1.02 }, 1_400, 1_530);
    check("a dividend is no split", kept(paid.o) === show([1_400, 1.02, 1_500]), kept(paid.o));
    const quick = world();
    const asked = body(MEME, "limit-buy", 40, { seenPriceUsd: 250 });
    const fell = await quick.svc.place("ann", asked);
    check("a launch that fell by more than half since its chart was drawn is no split either", fell.ok && quick.store.all()[0].levelUsd === 40 && quick.market.wordAsked.length === 0, codeOf(fell));
    const same = await quick.svc.place("ann", { ...asked, seenPriceUsd: 90 });
    check("the same request with another price on its chart is the same request", same.ok && same.value.replayed && quick.store.all().length === 1, codeOf(same));
  });

  await scene("watching: time only runs forward", async () => {
    // Two nodes, one a little behind the other: a reading older than the one
    // an order was last judged against is no news, whatever it says.
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 95);
    await look(w);
    const judgedAt = w.clock.now;
    const judged = peek(w, id);
    w.market.taken(MEME, 70, judgedAt - 1);
    const t = await look(w);
    check("an older reading past the level starts no count: the order is left exactly as it was", t.priced === 1 && t.triggered === 0 && eq(peek(w, id), judged) && judged.lastPriceUsd === 95, show(t));
    w.market.taken(MEME, 70, judgedAt);
    await look(w, SEC);
    check("one of exactly that time is judged", peek(w, id).pendingSince === judgedAt);

    // It drops no count, and confirms none.
    const counting = world();
    const cid = (await place(counting, "ann", MEME, "stop-loss", 80)).order.id;
    counting.market.live(MEME, 79);
    await look(counting);
    const since = counting.clock.now;
    counting.market.live(MEME, 79.5);
    await look(counting, CONFIRM_AFTER_MS - 1);
    counting.market.taken(MEME, 95, since + SEC);
    await look(counting);
    check("an older reading short of the level does not drop a count", peek(counting, cid).pendingSince === since && peek(counting, cid).status === "open");
    counting.market.live(MEME, 79);
    await look(counting);
    check("... which the next new one confirms", peek(counting, cid).status === "triggered");

    // And it sends no ready order back.
    const back = world();
    const bid = await ready(back, "ann", MEME, "stop-loss", 80);
    await look(back, REARM_AFTER_MS + 10 * SEC);
    const at = back.clock.now;
    back.market.taken(MEME, 95, at - SEC);
    await look(back);
    check("an older reading far back past the level does not send a ready order back to waiting", peek(back, bid).status === "triggered" && eq(names(back, bid), ["placed", "triggered"]));
    back.market.live(MEME, 95);
    check("... and a new one does", (await look(back)).rearmed === 1);
  });

  await scene("watching: one answer read twice is one sighting", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    // The venue's answer is cached: every look gets the reading taken at T0.
    w.market.taken(MEME, 79, T0);
    for (let i = 0; i < 5; i += 1) await look(w);
    const o = await record(w, id);
    check("five looks at the same reading never make the order ready", o.status === "open" && o.triggerCount === 0 && w.store.notifications.length === 0);
    check("... the count stands where the one reading put it", o.pendingSince === T0 && o.lastPriceAt === T0 && o.lastCheckedAt === w.clock.now);
    w.market.taken(MEME, 79, w.clock.now);
    await look(w);
    check("a NEW reading, inside the window, confirms it", (await record(w, id)).status === "triggered");

    // The same reading handed back until it is old.
    const stale = world();
    const staleId = (await place(stale, "ann", MEME, "stop-loss", 80)).order.id;
    stale.market.taken(MEME, 79, T0);
    await look(stale);
    await look(stale, MAX_PRICE_AGE_MS);
    const old = await record(stale, staleId);
    check("once the one reading is old it is no price at all: looked at, not priced, not moved", old.status === "open" && old.pendingSince === T0 && old.lastCheckedAt === stale.clock.now && old.lastPriceAt === T0);
  });

  await scene("watching: no price is not a price", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    await look(w);
    const counting = await record(w, id);
    const lastSeen = { at: counting.lastPriceAt, price: counting.lastPriceUsd };

    // Each of these is a look that must decide nothing, on a count that any
    // usable reading at this price would confirm. The looks come five seconds
    // apart, so every reading below is stamped for the look that will meet it.
    const PACE = 5 * SEC;
    // `unread`: the price's SOURCE did not answer. A look in which that is
    // true of every order has watched nothing, and its job must not report
    // itself well; a market that simply has no price is not that.
    const blinds: [string, number, () => void][] = [
      ["the venue's answer does not name the asset", 1, () => w.market.none(MEME)],
      ["the venue cannot be reached", 1, () => w.market.gap(MEME, { gap: "unreachable", detail: "timeout" })],
      ["there is no dollar rate", 1, () => w.market.gap(MEME, { gap: "no-rate", detail: "stale" })],
      ["the market is between venues", 0, () => w.market.gap(MEME, { gap: "between-venues" })],
      ["the market is gone", 0, () => w.market.gap(MEME, { gap: "no-market" })],
      ["the reading is one millisecond too old", 0, () => w.market.taken(MEME, 50, w.clock.now + PACE - MAX_PRICE_AGE_MS - 1)],
      ["the reading is stamped too far ahead", 0, () => w.market.taken(MEME, 50, w.clock.now + PACE + MAX_CLOCK_SKEW_MS + 1)],
      ["the reading is zero", 0, () => w.market.taken(MEME, 0, w.clock.now + PACE)],
      ["the reading is not a number", 0, () => w.market.taken(MEME, Number.NaN, w.clock.now + PACE)],
    ];
    for (const [what, unread, make] of blinds) {
      make();
      const t = await look(w, PACE);
      const o = await record(w, id);
      check(`${what}: nothing moves`, eq(t, emptyTally({ scanned: 1, assets: 1, blind: 1, unread })) && o.status === "open" && o.pendingSince === counting.pendingSince, show(t));
      check(`${what}: the look is recorded, and the last real price stays`, o.lastCheckedAt === w.clock.now && o.lastPriceAt === lastSeen.at && o.lastPriceUsd === lastSeen.price);
    }
    check("nobody was told anything", w.store.notifications.length === 0 && eq(names(w, id), ["placed"]));
    w.market.live(MEME, 79);
    await look(w);
    check("when the price is back, the count it kept is confirmed", (await record(w, id)).status === "triggered");

    // The same, for an order that is READY: a blind watcher must not send it back.
    for (const [what, , make] of blinds) {
      make();
      await look(w, PACE);
      check(`${what}: a ready order stays ready`, (await record(w, id)).status === "triggered");
    }
    check("a ready order was never sent back by a look that could not see", eq(names(w, id), ["placed", "triggered"]) && w.store.notifications.length === 1);
  });

  await scene("watching: the price goes back", async () => {
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    const readyAt = w.clock.now;

    // For its first minute a ready order stays ready, wherever the price goes.
    w.market.live(MEME, 95);
    await look(w);
    w.clock.now = readyAt + REARM_AFTER_MS - 1;
    check("far back past its level inside its first minute: still ready", (await w.svc.sweep()).rearmed === 0 && peek(w, id).status === "triggered");
    w.market.taken(MEME, 95, readyAt + REARM_AFTER_MS - 1);
    check("a reading from inside that minute, met after it, does not send it back either", (await look(w)).rearmed === 0 && peek(w, id).status === "triggered");
    w.market.live(MEME, 80.4);
    check("after the minute, over the level but inside the band: still ready", (await look(w)).rearmed === 0 && peek(w, id).status === "triggered");
    w.market.live(MEME, bandEdge("stop-loss", 80));
    check("exactly at the band's edge: still ready", (await look(w)).rearmed === 0 && peek(w, id).status === "triggered");
    w.market.live(MEME, pastBand("stop-loss", 80));
    const back = await look(w);
    const open = peek(w, id);
    check("past the band: it waits again", back.rearmed === 1 && open.status === "open", show(back));
    check("... as an order that has not been reached, keeping how often it was and when its owner was told", open.triggeredAt === null && open.triggeredPriceUsd === null && open.pendingSince === null && open.triggerCount === 1 && open.lastNotifiedAt === readyAt);
    refusedWith("it cannot be filled while it waits, and is told why: the price moved back", await w.svc.beginFill("ann", id), "NOT_READY", LEVEL_LEFT_WAITING);

    // The next crossing needs its own two sightings ...
    w.market.live(MEME, 80);
    await look(w);
    check("one sighting of the level again is not enough", peek(w, id).status === "open" && bellsOf(w, id).length === 1);
    await look(w);
    const again = peek(w, id);
    check("two are: it is ready a second time", again.status === "triggered" && again.triggerCount === 2);
    // ... and rings its own bell: with nobody signing for the owner, the bell IS the stop.
    check("... and the bell rings a second time: a row, a nudge, and the time of it on the order", bellsOf(w, id).length === 2 && w.bell.rung.length === 2 && again.lastNotifiedAt === w.clock.now);
    check("each time's history line carries its own bell row", eq(eventsOf(w, id).filter((e) => e.type === "triggered").map((e) => e.notificationId), bellsOf(w, id).map((n) => n.id)));
    check("it can be filled", (await w.svc.beginFill("ann", id)).ok);

    // To the millisecond: the minute itself is long enough.
    const exact = world();
    const eid = await ready(exact, "ann", MEME, "take-profit", 110);
    exact.market.live(MEME, 90);
    exact.advance(REARM_AFTER_MS);
    check("exactly a minute after it became ready, a price far back sends it to waiting", (await exact.svc.sweep()).rearmed === 1 && peek(exact, eid).status === "open");
  });

  await scene("audit: every crossing rings, and no number of them freezes the order", async () => {
    // Fifty dips wrote four bell rows (one per ten quiet minutes); and after
    // the fiftieth the order stayed "ready" for good, drawn ready with the
    // price nowhere near, and silent when the real fall came.
    check("an order cannot become ready twice inside its last bell's quiet period", REARM_AFTER_MS + CONFIRM_AFTER_MS >= RENOTIFY_AFTER_MS);
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    let silent = 0;
    for (let i = 1; i <= 50; i += 1) {
      w.market.live(MEME, 79);
      await look(w);
      await look(w);
      if (peek(w, id).status !== "triggered" || bellsOf(w, id).length !== i || w.bell.rung.length !== i) silent += 1;
      w.market.live(MEME, 82);
      await watchFor(w, REARM_AFTER_MS);
    }
    const after = peek(w, id);
    check("fifty real crossings: ready fifty times, and fifty bells", silent === 0 && after.triggerCount === 50 && bellsOf(w, id).length === 50, `${silent} silent, ${bellsOf(w, id).length} rows`);
    check("... and after the fiftieth the order waits like any other", after.status === "open");
    w.market.live(MEME, 130);
    await watchFor(w, 30 * MIN);
    check("half an hour of the price far away: still waiting, not drawn as ready", peek(w, id).status === "open" && bellsOf(w, id).length === 50);
    w.market.live(MEME, 60);
    await look(w);
    await look(w);
    check("the real fall, after all of that: ready in two looks, and the bell rings", peek(w, id).status === "triggered" && bellsOf(w, id).length === 51);
  });

  await scene("audit: a second real fall, four minutes after a first touch", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    await look(w);
    await look(w);
    w.market.live(MEME, 83);
    // Ann opens the bell, sees the price is back, and puts the phone down.
    await watchFor(w, 3 * MIN + 30 * SEC);
    check("the first touch rang, and the order went back to waiting", peek(w, id).status === "open" && bellsOf(w, id).length === 1);
    w.market.live(MEME, 70);
    await look(w);
    await look(w);
    check("the fall that matters rings too", peek(w, id).status === "triggered" && bellsOf(w, id).length === 2 && eq(w.bell.rung.map((r) => r.userId), ["ann", "ann"]), `${bellsOf(w, id).length} bell rows`);
  });

  await scene("audit: a slide on a bounce, inside the order's first minute", async () => {
    // The slide sent the order back to waiting at once. Half a minute later
    // the real fall made it ready again, inside the quiet minute of the bell
    // that had just rung: a stop with the price through it, and no bell, then
    // or later.
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    w.advance(5 * SEC);
    w.market.live(MEME, 82);
    refusedWith("the slide is refused, and is not told that the order is waiting: it is not", await w.svc.beginFill("ann", id), "LEVEL_NOT_REACHED");
    check("... the order is still ready", peek(w, id).status === "triggered" && eq(names(w, id), ["placed", "triggered"]));
    w.market.live(MEME, 70);
    w.advance(10 * SEC);
    check("the real fall finds it ready: one slide, with nothing to confirm first", (await w.svc.beginFill("ann", id)).ok);

    // Once its first minute is over the same slide does send it back, says
    // so, and the next fall rings its own bell.
    const later = world();
    const lid = await ready(later, "ann", MEME, "stop-loss", 80);
    later.advance(REARM_AFTER_MS);
    later.market.live(MEME, 80.4);
    refusedWith("after the minute, inside the band: refused, and still ready", await later.svc.beginFill("ann", lid), "LEVEL_NOT_REACHED");
    check("... it is", peek(later, lid).status === "triggered");
    later.market.live(MEME, 82);
    const gone = await later.svc.beginFill("ann", lid);
    refusedWith("past the band: refused, and told that the order is waiting again", gone, "LEVEL_NOT_REACHED", LEVEL_LEFT_WAITING);
    check("... which it is, with the price the server read", peek(later, lid).status === "open" && !gone.ok && gone.refusal.priceUsd === 82);
    later.market.live(MEME, 70);
    await look(later);
    await look(later);
    check("... and the fall after it rings", peek(later, lid).status === "triggered" && bellsOf(later, lid).length === 2);
  });

  await scene("audit: a decision made on an old copy of the order", async () => {
    // The watcher judges each order from the copy it listed at the start of
    // its look. While a long look runs, an open page's looks can move the same
    // order twice.
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    await look(w);
    w.advance(11 * SEC);
    w.store.beforeNext("move", async () => {
      await w.svc.check("ann", MEME);
      w.advance(REARM_AFTER_MS);
      w.market.live(MEME, 85);
      await w.svc.check("ann", MEME);
    }, { orderId: id });
    const t = await w.svc.sweep();
    check("in between, the page's looks made it ready and let it go back", eq(names(w, id), ["placed", "triggered", "rearmed"]) && w.store.armed() === 0, show(names(w, id)));
    check("the watcher's own 'ready', decided before that, is refused: no second trigger, no second bell, the price is 5 dollars away", t.triggered === 0 && t.errors === 0 && peek(w, id).status === "open" && peek(w, id).triggerCount === 1 && bellsOf(w, id).length === 1, show(t));

    // The other way round: a look that read a price far back, and wrote late.
    const back = world();
    const bid = await ready(back, "ann", MEME, "stop-loss", 80);
    back.advance(REARM_AFTER_MS + SEC);
    back.market.live(MEME, 95);
    back.store.beforeNext("move", async () => {
      await back.svc.check("ann", MEME);
      back.market.live(MEME, 70);
      await back.svc.check("ann", MEME);
      back.advance(CONFIRM_AFTER_MS);
      await back.svc.check("ann", MEME);
    }, { orderId: bid });
    const u = await back.svc.sweep();
    check("in between, the page's looks sent it back and the real fall made it ready again", eq(names(back, bid), ["placed", "triggered", "rearmed", "triggered"]) && back.store.armed() === 0, show(names(back, bid)));
    check("the watcher's 'the price went back', decided before that, does not take the stop down again", u.rearmed === 0 && u.errors === 0 && peek(back, bid).status === "triggered" && bellsOf(back, bid).length === 2, show(u));

    // And a first sighting that a newer reading has already un-seen.
    const old = world();
    const oid = (await place(old, "ann", MEME, "stop-loss", 80)).order.id;
    old.advance(SWEEP_EVERY_MS);
    old.market.live(MEME, 79);
    old.store.beforeNext("setPending", async () => {
      old.advance(3 * SEC);
      old.market.live(MEME, 95);
      await old.svc.check("ann", MEME);
    }, { orderId: oid });
    await old.svc.sweep();
    check("a sighting older than a reading that has judged the order since starts no count", old.store.armed() === 0 && peek(old, oid).pendingSince === null && peek(old, oid).lastPriceUsd === 95);
    old.advance(12 * SEC);
    old.market.live(MEME, 79);
    check("... so the next sighting is a first one, and not a second", (await old.svc.sweep()).triggered === 0 && peek(old, oid).status === "open" && peek(old, oid).pendingSince === old.clock.now);
    check("... and the one after it is the second", (await look(old)).triggered === 1);
  });

  await scene("watching: an end date", async () => {
    const w = world();
    const until = T0 + 2 * MIN;
    const waiting = (await place(w, "ann", MEME, "limit-buy", 90, { expiresAt: until })).order.id;
    const forever = (await place(w, "ann", MEME, "limit-buy", 85)).order.id;
    const readyId = await ready(w, "ann", GRAD, "stop-loss", 80, { expiresAt: until });
    w.clock.now = until - 1;
    const before = await w.svc.sweep();
    check("one millisecond before its end date nothing ends", before.expired === 0 && (await record(w, waiting)).status === "open" && (await record(w, readyId)).status === "triggered");
    // No price at all: an end date needs none.
    w.market.none(MEME);
    w.market.gap(GRAD, { gap: "unreachable", detail: "down" });
    w.clock.now = until;
    const t = await w.svc.sweep();
    const ended = await record(w, waiting);
    check("at its end date a waiting order ends, with no price to judge it by", t.expired === 2 && ended.status === "expired" && ended.closeReason === "expired" && ended.closedAt === until, show(t));
    check("... and so does a ready one", (await record(w, readyId)).status === "expired");
    check("the order with no end date is still waiting, looked at and not priced", (await record(w, forever)).status === "open" && t.blind === 1);
    check("the history says so", eq(names(w, waiting), ["placed", "expired"]) && eq(names(w, readyId), ["placed", "triggered", "expired"]));
    refusedWith("an ended order cannot be filled", await w.svc.beginFill("ann", readyId), "CLOSED");
    refusedWith("... or cancelled", await w.svc.cancel("ann", readyId), "CLOSED");
    const after = await w.svc.sweep();
    check("the watcher no longer looks at them", after.scanned === 1 && after.expired === 0);
  });

  await scene("watching: a sighting that does not hold", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "limit-sell", 110)).order.id;
    w.market.live(MEME, 111);
    await look(w);
    check("the count starts", (await record(w, id)).pendingSince !== null);
    w.market.live(MEME, 109);
    await look(w);
    const o = await record(w, id);
    check("the price is back short of the level at the next look: the count is dropped", o.pendingSince === null && o.pendingPriceUsd === null && o.status === "open");
    w.market.live(MEME, 111);
    await look(w);
    check("the next sighting is a first sighting again", (await record(w, id)).status === "open" && (await record(w, id)).pendingSince === w.clock.now);
    await look(w);
    check("and needs its own second", (await record(w, id)).status === "triggered" && w.store.notifications.length === 1);
  });

  await scene("watching: each kind at exactly its level", async () => {
    for (const kind of ORDER_KINDS) {
      const w = world();
      const level = levelFor(kind, 100);
      const id = (await place(w, "ann", MEME, kind, level)).order.id;
      const hairShort = ORDER_WAITS_ABOVE[kind] ? level * (1 - 1e-9) : level * (1 + 1e-9);
      w.market.live(MEME, hairShort);
      await look(w);
      await look(w);
      await look(w);
      check(`${kind}: a price a hair short of the level, look after look, sets nothing off`, (await record(w, id)).status === "open" && (await record(w, id)).pendingSince === null);
      w.market.live(MEME, level);
      await look(w);
      await look(w);
      check(`${kind}: a price exactly at the level, for two looks, makes it ready`, (await record(w, id)).status === "triggered");
    }
  });

  await scene("watching: several orders, several assets, one look", async () => {
    const w = world();
    const annStop = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    const annBuy = (await place(w, "ann", MEME, "limit-buy", 70)).order.id;
    const bobTp = (await place(w, "bob", MEME, "take-profit", 130)).order.id;
    const hood = (await place(w, "bob", RH, "limit-sell", 120)).order.id;
    const stockBuy = (await place(w, "ann", STOCK, "limit-buy", 60)).order.id;
    const reads = w.market.reads.length;
    w.market.live(MEME, 75);
    w.market.none(STOCK);
    const t = await look(w);
    check("five orders on three assets: all scanned, each asset read once, in one read", eq(t, emptyTally({ scanned: 5, assets: 3, priced: 4, blind: 1, unread: 1 })) && w.market.reads.length === reads + 1, show(t));
    check("... the one read asked for each asset once", eq([...w.market.reads[w.market.reads.length - 1]].sort(), [assetKey(MEME), assetKey(RH), assetKey(STOCK)].sort()));
    check("the stop under which the price fell starts its count; the others do not", (await record(w, annStop)).pendingSince !== null && (await record(w, annBuy)).pendingSince === null && (await record(w, bobTp)).pendingSince === null);
    const unseen = await record(w, stockBuy);
    check("an order on an asset with no price is looked at and left, with the price it was placed at", unseen.lastCheckedAt === w.clock.now && unseen.lastPriceAt === unseen.createdAt && unseen.lastPriceUsd === 100);
    const second = await look(w);
    check("the next look makes that one order ready, and only its owner is told", second.triggered === 1 && (await record(w, annStop)).status === "triggered" && eq(w.bell.rung.map((r) => r.userId), ["ann"]) && (await record(w, hood)).status === "open");
  });

  await scene("watching: the bell is down", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.bell.down = true;
    w.market.live(MEME, 79);
    await look(w);
    const t = await look(w);
    check("the order becomes ready and its bell row is written all the same", t.triggered === 1 && t.errors === 0 && (await record(w, id)).status === "triggered" && w.store.notifications.length === 1);
    check("only the live nudge was lost", w.bell.rung.length === 0);
  });

  await scene("watching: many bells at once", async () => {
    // A market-wide fall makes many orders ready in one look. Their live
    // nudges go out a few at a time, and every one of them is waited for: a
    // function that returned with one still on its way might have it cut off.
    const w = world();
    const many = NUDGES_AT_ONCE * 2 + 7;
    for (let i = 0; i < many; i += 1) await place(w, `holder-${i}`, MEME, "stop-loss", 80);
    w.bell.slow = async () => {
      for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    w.market.live(MEME, 79);
    await look(w);
    const t = await look(w);
    check(`${many} orders ready in one look: every owner is nudged before the look ends`, t.triggered === many && t.errors === 0 && w.bell.rung.length === many && w.bell.going === 0 && new Set(w.bell.rung.map((r) => r.userId)).size === many, `${w.bell.rung.length} nudged, ${w.bell.going} still on their way`);
    check(`... never more than ${NUDGES_AT_ONCE} at the same time`, w.bell.most === NUDGES_AT_ONCE, String(w.bell.most));

    // Half of them fail: the rest still go out, and the rows are all written.
    const half = world();
    for (let i = 0; i < many; i += 1) await place(half, `holder-${i}`, MEME, "stop-loss", 80);
    let n = 0;
    half.bell.slow = async () => {
      n += 1;
      if (n % 2 === 0) throw new Error("the nudge was lost");
    };
    half.market.live(MEME, 79);
    await look(half);
    const u = await look(half);
    check("nudges that fail break nothing: no error, every row written, the others sent", u.triggered === many && u.errors === 0 && half.store.notifications.length === many && half.bell.rung.length === Math.ceil(many / 2) && half.bell.going === 0, show(u));

    // A page's look and a browser's report wait for theirs too.
    const page = world();
    const id = (await place(page, "ann", MEME, "stop-loss", 80)).order.id;
    page.bell.slow = w.bell.slow;
    page.market.live(MEME, 79);
    await look(page);
    page.advance(CONFIRM_AFTER_MS);
    value(await page.svc.check("ann", MEME), "the page's look");
    check("a page's look has nudged its owner by the time it answers", page.bell.rung.length === 1 && page.bell.going === 0);
    const slide = await slideOn(page, "ann", id);
    page.proofs.ofRef.set(`sig:${sig(1)}`, { state: "rejected", why: "the trade failed on chain" });
    value(await sent(page, "ann", slide, sig(1)), "the report");
    check("... and so has a report the server refutes at once", page.bell.rung.length === 2 && page.bell.going === 0);
  });

  await scene("watching: a look asked for by an open page", async () => {
    const w = world();
    const anns = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    const annsOther = (await place(w, "ann", GRAD, "stop-loss", 80)).order.id;
    const bobs = (await place(w, "bob", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    w.market.live(GRAD, 79);
    const bobBefore = await record(w, bobs);
    const otherBefore = await record(w, annsOther);

    const first = value(await w.svc.check("ann", MEME), "the look");
    check("the page is answered with this account's live orders on this asset", eq(first.map((o) => o.id), [anns]) && first[0].status === "open" && peek(w, anns).pendingSince === w.clock.now);
    check("only that account's orders on that asset were judged", eq(await record(w, bobs), bobBefore) && eq(await record(w, annsOther), otherBefore));
    check("one asset's price was read", eq(w.market.reads[w.market.reads.length - 1], [assetKey(MEME)]));

    w.advance(CONFIRM_AFTER_MS);
    const second = value(await w.svc.check("ann", MEME), "the look");
    check("ten seconds on, the page's own look makes the order ready", second[0].status === "triggered" && w.store.notifications.length === 1 && w.bell.rung[0].userId === "ann");
    check("... and still nothing of the other account's, or of the other asset, has moved", eq(await record(w, bobs), bobBefore) && eq(await record(w, annsOther), otherBefore));

    // Nothing live on the asset: nothing to answer, and nothing read.
    const reads = w.market.reads.length;
    check("an asset with no live orders: an empty answer, and no price read", eq(value(await w.svc.check("ann", RH), "the look"), []) && eq(value(await w.svc.check("carol", MEME), "the look"), []) && w.market.reads.length === reads);
    await w.svc.cancel("ann", anns);
    check("an asset whose only order has ended: empty too", eq(value(await w.svc.check("ann", MEME), "the look"), []) && w.market.reads.length === reads);
    // The watcher's own look and the page's never both ring the bell.
    const racing = world();
    const id = (await place(racing, "ann", MEME, "stop-loss", 80)).order.id;
    racing.market.live(MEME, 79);
    await look(racing);
    racing.advance(SWEEP_EVERY_MS);
    const [swept] = await Promise.all([racing.svc.sweep(), racing.svc.check("ann", MEME), racing.svc.check("ann", MEME)]);
    check("the watcher and two looks from the page at the same moment make the order ready ONCE", (await record(racing, id)).triggerCount === 1 && racing.store.notifications.length === 1 && racing.bell.rung.length === 1 && swept.errors === 0);
  });

  await scene("audit: a proof that does not come holds up nobody's stop", async () => {
    // A look settled each token's slides before it judged the next token's
    // orders, so a source slow to answer about bob's trade held up ann's stop.
    const w = world();
    const slide = await sliding(w, "bob", GRAD, "limit-buy", 90);
    const stop = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    await look(w);
    let came = false;
    let told = 0;
    w.proofs.during = async () => {
      came = await comesTrue(() => peek(w, stop).status === "triggered");
      told = w.bell.rung.filter((r) => r.userId === "ann").length;
    };
    const t = await look(w);
    check("the look that searches for bob's trade makes ann's stop ready before the search has answered", came && t.triggered === 1 && w.proofs.during === null, show(t));
    check("... and has told her", told === 1);
    check("... bob's slide is where it was", peek(w, slide.id).status === "filling");

    // An open page's look, the same: the account's own slide and its stop.
    const page = world();
    const own = await sliding(page, "ann", MEME, "limit-buy", 95);
    const below = (await place(page, "ann", MEME, "stop-loss", 80)).order.id;
    page.market.live(MEME, 79);
    page.advance(FILL_DISCOVER_EVERY_MS);
    await page.svc.check("ann", MEME);
    page.advance(FILL_DISCOVER_EVERY_MS);
    let first = false;
    page.proofs.during = async () => {
      first = await comesTrue(() => peek(page, below).status === "triggered");
    };
    value(await page.svc.check("ann", MEME), "the page's look");
    check("a page's look judges the account's orders before it looks for its slide's trade", first && peek(page, own.id).status === "filling");
  });

  await scene("audit: more live orders than one page", async () => {
    // A look took the thousand orders longest unlooked at. With eight thousand
    // live, two looks at one order were further apart than a sighting stays
    // good for, and no stop on the platform could ever become ready, silently.
    const w = world();
    const slide = await sliding(w, "bob", GRAD, "limit-buy", 90);
    const others = SWEEP_PAGE + 130;
    for (let i = 0; i < others; i += 1) await place(w, `holder-${Math.floor(i / ROOM)}`, MEME, "limit-buy", 10);
    const stop = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    const live = others + 2;
    w.market.live(MEME, 79);
    const first = await look(w);
    check("one look goes through every live order, however many pages they fill", eq(first, emptyTally({ scanned: live, assets: first.assets, priced: live - 1 })), show(first));
    check("... each of them judged in that look", w.store.all().every((o) => o.id === slide.id || o.lastCheckedAt === w.clock.now));
    // The stop is the last id of all, on the second page; the slide is on the first.
    let came = false;
    w.proofs.during = async () => {
      came = await comesTrue(() => peek(w, stop).status === "triggered");
    };
    const second = await look(w);
    check("a stop on the last page is ready after the same two looks as any other", second.triggered === 1 && second.scanned === live && peek(w, stop).status === "triggered" && bellsOf(w, stop).length === 1, show(second));
    check("... without waiting for the proof of a slide on the first page", came && w.proofs.during === null);

    // A look has a limit, and says so when it meets it, and where the next is
    // to go on: past it orders are looked at less often, and never the same
    // ones left out.
    let pages = 0;
    const proto = peek(w, stop);
    const endless = world({
      between: (real) => ({
        ...real,
        async listLive(limit) {
          const from = pages * limit;
          pages += 1;
          return Array.from({ length: limit }, (_, i) => ({ ...proto, id: `more-${String(from + i).padStart(9, "0")}`, status: "open" as const, triggeredAt: null }));
        },
      }),
    });
    endless.market.none(MEME);
    const capped = await endless.svc.sweep();
    check("a look that never runs out of orders stops at its limit, and says so", capped.capped === 1 && capped.scanned === SWEEP_MAX_ORDERS && pages === SWEEP_MAX_ORDERS / SWEEP_PAGE, show(capped));
    check("... and that the next is to go on after the last of them", capped.next === `more-${String(SWEEP_MAX_ORDERS - 1).padStart(9, "0")}`, String(capped.next));
    check("... having gone through every one up to there", capped.blind === SWEEP_MAX_ORDERS && capped.errors === 0);
  });

  await scene(`watching: an order becomes ready ${MAX_TRIGGERS_PER_ORDER} times and no more`, async () => {
    // The backstop against a history without end: most of a day of a price
    // crossing one level and its owner never acting.
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    const cross = async (x: World) => {
      x.market.live(MEME, 79);
      await look(x);
      await look(x);
      x.market.live(MEME, 95);
      return (await look(x, REARM_AFTER_MS)).rearmed;
    };
    let rearmed = 0;
    for (let i = 0; i < MAX_TRIGGERS_PER_ORDER + 3; i += 1) rearmed += await cross(w);
    const o = peek(w, id);
    check("it became ready as many times as it may", o.triggerCount === MAX_TRIGGERS_PER_ORDER, String(o.triggerCount));
    check("it went back to waiting every time but the last", rearmed === MAX_TRIGGERS_PER_ORDER - 1 && names(w, id).filter((n) => n === "rearmed").length === MAX_TRIGGERS_PER_ORDER - 1, String(rearmed));
    check("the bell rang every single time", bellsOf(w, id).length === MAX_TRIGGERS_PER_ORDER && w.bell.rung.length === MAX_TRIGGERS_PER_ORDER);
    check("after the last it stays ready, however far back the price is", o.status === "triggered" && (await look(w, REARM_AFTER_MS)).rearmed === 0 && peek(w, id).status === "triggered");

    // A slide with the price away is refused, and does not send it back either.
    const away = await w.svc.beginFill("ann", id);
    refusedWith("a slide while the price is away is refused, and is not told that the order is waiting", away, "LEVEL_NOT_REACHED");
    check("... the order is still ready", peek(w, id).status === "triggered" && !away.ok && away.refusal.priceUsd === 95);
    w.market.live(MEME, 80);
    check("when the price is back at the level, one slide fills it", (await w.svc.beginFill("ann", id)).ok && peek(w, id).status === "filling");

    // One short of the bound it is sent back like any other.
    const below = world();
    const other = (await place(below, "ann", MEME, "stop-loss", 80)).order.id;
    for (let i = 0; i < MAX_TRIGGERS_PER_ORDER - 2; i += 1) await cross(below);
    below.market.live(MEME, 79);
    await look(below);
    await look(below);
    below.advance(REARM_AFTER_MS);
    below.market.live(MEME, 95);
    refusedWith("one short of the bound, a slide with the price away sends it back to waiting", await below.svc.beginFill("ann", other), "LEVEL_NOT_REACHED", LEVEL_LEFT_WAITING);
    check("... where it is, having been ready one time fewer than it may", peek(below, other).status === "open" && peek(below, other).triggerCount === MAX_TRIGGERS_PER_ORDER - 1);
  });
}

// ─────────────────────────── a look that runs out of time ───────────────────────────

/** `n` launches nobody scripted by name, each trading at a hundred. */
function crowd(w: World, n: number): OrderAsset[] {
  return Array.from({ length: n }, (_, i) => {
    const a: OrderAsset = { chain: "solana", address: `Crowd${String(i).padStart(3, "0")}Mint`.padEnd(43, "1") };
    w.records.set(assetKey(a), launch(a));
    w.market.live(a, 100);
    return a;
  });
}
/** What a look asks of the store, for a check that gives each its time. */
type LookStep = "listLive" | "stampChecked" | "setPending" | "move";
/** A world whose store takes `takes(step)` milliseconds over each step. */
function slowWorld(takes: (step: LookStep) => number): World {
  const w: World = world({
    between: (real) => ({
      ...real,
      async listLive(limit, scope, after) {
        w.advance(takes("listLive"));
        return real.listLive(limit, scope, after);
      },
      async stampChecked(ids, now, price) {
        w.advance(takes("stampChecked"));
        return real.stampChecked(ids, now, price);
      },
      async setPending(id, since, priceUsd, now) {
        w.advance(takes("setPending"));
        return real.setPending(id, since, priceUsd, now);
      },
      async move(id, input, now, guard) {
        w.advance(takes("move"));
        return real.move(id, input, now, guard);
      },
    }),
  });
  return w;
}

async function limitedLooks() {
  await scene("a look that runs out of time", async () => {
    // Forty tokens, and a second to write down what was seen of each.
    const w = slowWorld((step) => (step === "stampChecked" ? SEC : 0));
    const ids: string[] = [];
    for (const [i, a] of crowd(w, 40).entries()) ids.push((await place(w, `holder-${i}`, a, "stop-loss", 80)).order.id);
    const lookedAt = () => ids.filter((id) => peek(w, id).lastCheckedAt !== null).length;
    const reach: number[] = [];
    let twice = 0;
    for (let i = 0; i < 3; i += 1) {
      w.advance(SWEEP_EVERY_MS);
      const began = w.clock.now;
      const stale = new Map(ids.map((id) => [id, peek(w, id).lastCheckedAt ?? 0]));
      const t = await w.svc.sweep({ withinMs: 30 * SEC });
      const now = new Set(ids.filter((id) => (peek(w, id).lastCheckedAt ?? 0) >= began));
      check(`look ${i + 1} of thirty seconds: it stops well inside them, and says that it was cut short`, t.capped === 1 && t.scanned === 40 && t.priced === now.size && now.size > 0 && now.size < 40 && w.clock.now - began <= 20 * SEC && t.errors === 0, show(t));
      check("... with one page of orders, the next starts from the beginning", t.next === null);
      // Whatever was left out had been looked at more lately than all that was not.
      const newestIn = Math.max(...[...now].map((id) => stale.get(id) as number));
      if (ids.some((id) => !now.has(id) && (stale.get(id) as number) < newestIn)) twice += 1;
      reach.push(lookedAt());
    }
    check("the ones longest unlooked go first: in three looks every order has been looked at, none twice while another waited", twice === 0 && reach[0] < reach[1] && reach[2] === 40, show(reach));

    // Told nothing of its time, a look has a limit of its own.
    const began = w.clock.now;
    const t = await w.svc.sweep();
    check("a look that is not told its time judges for no longer than its own limit", t.capped === 1 && w.clock.now - began >= JUDGE_BUDGET_MS && w.clock.now - began <= JUDGE_BUDGET_MS + SEC, `${(w.clock.now - began) / SEC}s`);
    const began2 = w.clock.now;
    await w.svc.sweep({ withinMs: 60 * MIN });
    check("... and neither does one that is told an hour", w.clock.now - began2 <= JUDGE_BUDGET_MS + SEC, `${(w.clock.now - began2) / SEC}s`);
  });

  await scene("prices that take longer to read than a look has", async () => {
    // Every source answers at its own pace, and a look waits for the slowest.
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    w.market.pace = async () => w.advance(17 * SEC);
    const first = await w.svc.sweep({ withinMs: 20 * SEC });
    check("the order is judged all the same", first.priced === 1 && first.capped === 0 && peek(w, id).pendingSince === w.clock.now, show(first));
    w.advance(SWEEP_EVERY_MS);
    check("... and is ready after the second such look", (await w.svc.sweep({ withinMs: 20 * SEC })).triggered === 1);

    const many = slowWorld((step) => (step === "stampChecked" ? SEC : 0));
    const ids: string[] = [];
    for (const [i, a] of crowd(many, 40).entries()) ids.push((await place(many, `holder-${i}`, a, "stop-loss", 80)).order.id);
    many.market.pace = async () => many.advance(17 * SEC);
    const began = many.clock.now;
    const t = await many.svc.sweep({ withinMs: 20 * SEC });
    check("with more of them than fit: as many as the least time for judging holds", t.priced === JUDGE_LEAST_MS / SEC && t.capped === 1 && many.clock.now - began === 17 * SEC + JUDGE_LEAST_MS, show(t));
    let looks = 1;
    for (; looks < 40 && ids.some((x) => peek(many, x).lastCheckedAt === null); looks += 1) {
      many.advance(SWEEP_EVERY_MS);
      await many.svc.sweep({ withinMs: 20 * SEC });
    }
    check("... and every one of them in turn", looks === Math.ceil(40 / (JUDGE_LEAST_MS / SEC)), `${looks} looks`);
  });

  await scene("one token's orders that take longer than a look", async () => {
    // A fall through one level that sixty owners share: each has a write of
    // its own, and a second passes over each.
    const w = slowWorld((step) => (step === "setPending" || step === "move" ? SEC : 0));
    const ids: string[] = [];
    for (let i = 0; i < 60; i += 1) ids.push((await place(w, `holder-${i}`, MEME, "stop-loss", 80)).order.id);
    w.market.live(MEME, 79);
    const readyNow = () => ids.filter((id) => peek(w, id).status === "triggered").length;
    let looks = 0;
    let longest = 0;
    for (; looks < 40 && readyNow() < 60; looks += 1) {
      w.advance(SWEEP_EVERY_MS);
      const began = w.clock.now;
      const t = await w.svc.sweep({ withinMs: 20 * SEC });
      longest = Math.max(longest, w.clock.now - began);
      if (looks === 0) check("the look is cut short among them, says so, and counts only the ones it judged", t.capped === 1 && t.priced === ids.filter((id) => peek(w, id).lastCheckedAt !== null).length && t.priced > 0 && t.priced < 60, show(t));
    }
    check("every one of them is ready within twelve looks, none of which ran over its time", readyNow() === 60 && looks <= 12 && longest <= 20 * SEC, `${readyNow()} ready after ${looks} looks, the longest ${longest / SEC}s`);
    check("... each once, and each with one bell", ids.every((id) => bellsOf(w, id).length === 1 && peek(w, id).triggerCount === 1) && w.bell.rung.length === 60);
  });

  await scene("several pages, and not the time to go through the first", async () => {
    // Where every look began at the beginning, or began again at the page it
    // was cut short in, the last page's orders were never looked at at all.
    const w = slowWorld((step) => (step === "stampChecked" ? SEC : 0));
    const tokens = crowd(w, 40);
    const slide = await sliding(w, "bob", GRAD, "limit-buy", 90);
    // Forty tokens on the first page, which take longer than a look has; ten
    // on the second, and at the very end of it ann's stop.
    for (let i = 0; i < SWEEP_PAGE + 129; i += 1) await place(w, `holder-${Math.floor(i / 40)}`, tokens[i < SWEEP_PAGE ? i % 40 : i % 10], "limit-buy", 10);
    const stop = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    const all = w.store.all().map((o) => o.id).sort();
    const looks: SweepResult[] = [];
    let next: string | null = null;
    for (let i = 0; i < 4; i += 1) {
      w.advance(5 * SEC);
      const t: SweepResult = await w.svc.sweep({ withinMs: 55 * SEC, after: next });
      looks.push(t);
      next = t.next;
      if (i === 0) check("the first look is cut short in the first page, and has looked at nothing of the second", t.capped === 1 && t.scanned === SWEEP_PAGE && all.slice(SWEEP_PAGE).every((id) => peek(w, id).lastCheckedAt === null), show(t));
    }
    check("the next look goes on with the page AFTER it, and the one after that from the beginning", looks[0].next === all[SWEEP_PAGE - 1] && looks[1].scanned === all.length - SWEEP_PAGE && looks[1].next === null && looks[1].capped === 0 && looks[2].scanned === SWEEP_PAGE, show(looks.map((t) => [t.scanned, t.next, t.capped])));
    check("... which starts with what the first one left out: after three looks every order has been looked at", w.store.all().every((o) => o.id === slide.id || o.lastCheckedAt !== null));
    check("a stop at the very end of the last page is ready by the fourth, as it had two looks in", peek(w, stop).status === "triggered" && bellsOf(w, stop).length === 1, peek(w, stop).status);
    check("... and the slide on the first page has been looked for meanwhile", w.proofs.asked.some((a) => a.order.id === slide.id));
  });

  await scene("audit: tokens that keep getting new orders, and looks with time for only a few", async () => {
    // An order nobody had looked at counted as waiting since 1970, so a token
    // with an order placed a second ago went before one that had waited an
    // hour: three busy tokens, and nobody else's order was ever looked at.
    for (const busy of [0, 2, 3, 4]) {
      const w = slowWorld((step) => (step === "stampChecked" ? SEC : 0));
      const tokens = crowd(w, 8);
      for (const [i, a] of tokens.entries()) await place(w, `holder-${i}`, a, "limit-buy", 10);
      const stop = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
      w.market.live(MEME, 79);
      let looks = 0;
      let longest = 0;
      for (; looks < 12 && peek(w, stop).status === "open"; looks += 1) {
        w.advance(5 * SEC);
        for (let b = 0; b < busy; b += 1) await place(w, `buyer-${looks}-${b}`, tokens[b], "limit-buy", 10);
        // The prices take half the look: what is left is the least there is for judging.
        w.market.pace = async () => w.advance(28 * SEC);
        const t = await w.svc.sweep({ withinMs: 55 * SEC });
        w.market.pace = null;
        longest = Math.max(longest, t.priced);
      }
      check(`${busy} tokens with a new order before every look: another token's stop is ready by the sixth`, peek(w, stop).status === "triggered" && looks <= 6 && longest < 9 + busy * looks, `after ${looks} looks it is ${peek(w, stop).status}`);
    }

    // Nor does a slide in flight keep its token first: a look does not write
    // on it, and its own settling may be put off again and again.
    const w = slowWorld((step) => (step === "stampChecked" ? SEC : 0));
    const tokens = crowd(w, 9);
    const flying: Slide[] = [];
    for (let i = 0; i < 3; i += 1) {
      const id = (await place(w, `slider-${i}`, tokens[i], "limit-buy", 90)).order.id;
      w.market.live(tokens[i], 89);
      for (let n = 0; n < 6 && peek(w, id).status === "open"; n += 1) await look(w);
      flying.push(await slideOn(w, `slider-${i}`, id));
      w.market.live(tokens[i], 100);
      await place(w, `slider-${i}`, tokens[i], "limit-buy", 10);
    }
    for (const [i, a] of tokens.slice(3).entries()) await place(w, `holder-${i}`, a, "limit-buy", 10);
    for (let i = 0; i < 4; i += 1) {
      w.advance(5 * SEC);
      w.market.pace = async () => w.advance(5 * SEC);
      await w.svc.sweep({ withinMs: 9 * SEC });
      w.market.pace = null;
    }
    check("three tokens with a slide whose settling is put off at every look: the other six have had theirs", flying.every((s) => peek(w, s.id).status === "filling") && w.store.all().every((o) => o.status === "filling" || o.lastCheckedAt !== null), show(w.store.all().map((o) => [o.status, o.lastCheckedAt])));
  });

  await scene("where a look is told to go on", async () => {
    const w = world();
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push((await place(w, "ann", MEME, "limit-buy", 90 - i)).order.id);
    ids.sort();
    const seenBy = async (after: string | null): Promise<string[]> => {
      w.advance(SWEEP_EVERY_MS);
      await w.svc.sweep({ after });
      return ids.filter((id) => peek(w, id).lastCheckedAt === w.clock.now);
    };
    check("after an order in the middle: only the ones after it", eq(await seenBy(ids[2]), ids.slice(3)));
    check("... and it was not cut short: the next look starts from the beginning", (await w.svc.sweep({ after: ids[2] })).next === null);
    check("from the beginning: all of them", eq(await seenBy(null), ids));
    check("after the last of them, or after one that is gone and everything behind it with it: from the beginning, in that same look", eq(await seenBy(ids[4]), ids) && eq(await seenBy("ord_9999"), ids));
    for (const id of ids.slice(3)) await w.svc.cancel("ann", id);
    check("orders that ended meanwhile are passed over", eq(await seenBy(ids[1]), [ids[2]]) && eq(await seenBy(ids[2]), ids.slice(0, 3)));
    for (const id of ids.slice(0, 3)) await w.svc.cancel("ann", id);
    const none = await w.svc.sweep({ after: ids[2] });
    check("with no live order left at all, a look told to go on somewhere finds nothing, and ends", eq(none, emptyTally()), show(none));
  });

  await scene("a look with no time left to look for proofs", async () => {
    const w = world();
    const slide = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.lands(`sig:${sig(1)}`, soldShare(100));
    w.advance(FILL_DISCOVER_EVERY_MS);
    const none = await w.svc.sweep({ withinMs: SETTLE_ROOM_MS });
    check("a slide whose proof is due is left for the next look, and counted", none.deferred === 1 && w.proofs.asked.length === 0 && peek(w, slide.id).status === "filling", show(none));
    const some = await w.svc.sweep({ withinMs: SETTLE_ROOM_MS + SEC });
    check("... which, with the time for it, finds the trade", some.filled === 1 && some.deferred === 0 && peek(w, slide.id).status === "filled", show(some));

    // Off, the watcher settles slides and nothing else: in its time as well.
    const off = world();
    await sliding(off, "ann", MEME, "stop-loss", 80);
    off.lands(`sig:${sig(1)}`, soldShare(100));
    off.switches.watching = false;
    off.advance(FILL_DISCOVER_EVERY_MS);
    check("the same while the watcher is switched off", (await off.svc.sweep({ withinMs: SETTLE_ROOM_MS })).deferred === 1 && (await off.svc.sweep({ withinMs: 55 * SEC })).filled === 1);
  });
}

// ─────────────────────────── the watcher switched off ───────────────────────────

async function paused() {
  await scene("a pause: waiting and ready orders are kept exactly as they are", async () => {
    const w = world();
    const counting = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    const dated = (await place(w, "ann", MEME, "limit-buy", 60, { expiresAt: T0 + 5 * MIN })).order.id;
    const readyId = await ready(w, "bob", GRAD, "limit-sell", 110);
    const hood = (await place(w, "bob", RH, "take-profit", 150)).order.id;
    w.market.live(MEME, 79);
    await look(w);
    check("before the pause: one counting, one ready", (await record(w, counting)).pendingSince !== null && (await record(w, readyId)).status === "triggered");

    w.switches.watching = false;
    const standing = w.store.all();
    const lines = w.store.events.length;
    const bells = w.store.notifications.length;
    const reads = w.market.reads.length;
    // Everything that would move them, were anyone looking: the stop's price
    // holds, the ready order's price runs far back, an end date passes, a
    // take profit's level is crossed.
    w.market.live(GRAD, 50);
    w.market.live(RH, 500);
    for (let i = 0; i < 30; i += 1) {
      const t = await look(w);
      if (i === 0) check("a paused look says it is paused, and how many orders it left alone", eq(t, emptyTally({ paused: true, scanned: 4 })), show(t));
    }
    check("thirty paused looks later every order is exactly as it was", eq(w.store.all(), standing));
    check("... nothing was cancelled, nothing ended, nothing became ready, nobody was told", w.store.events.length === lines && w.store.notifications.length === bells && w.bell.rung.length === bells);
    check("... and no price was read", w.market.reads.length === reads);
    check("an end date that passed during the pause has not ended the order yet", w.clock.now > T0 + 5 * MIN && (await record(w, dated)).status === "open");
    check("the system says the watcher is off", w.svc.system().watching === false && w.svc.system().placing === true);

    // A page's own look is paused too.
    const viaPage = value(await w.svc.check("ann", MEME), "the look");
    check("a look asked for by a page judges nothing either", viaPage.length === 2 && eq(w.store.all(), standing) && w.market.reads.length === reads);

    // Cancelling is never paused; placing waits for the watcher.
    check("an owner can still cancel during a pause", (await w.svc.cancel("bob", hood)).ok && (await record(w, hood)).closeReason === "user");
    refusedWith("... and cannot place: nobody would be watching the order", await w.svc.place("ann", body(GRAD, "limit-buy", 40)), "ORDERS_DISABLED");
    refusedWith("a ready order whose price has gone back cannot be slid on, pause or not", await w.svc.beginFill("bob", readyId), "LEVEL_NOT_REACHED", LEVEL_LEFT_WAITING);

    // Back on: each order is judged against the price THEN.
    w.switches.watching = true;
    const back = await look(w);
    check("when the watcher is back, the end date that passed ends its order at once", back.paused === false && back.expired === 1 && (await record(w, dated)).status === "expired", show(back));
    check("... and the count is judged against the price now, not fired from the pause", (await record(w, counting)).status === "open");
  });

  await scene("a short pause and a long one, over a first sighting", async () => {
    // What the switch promises (server/switches.ts): judged against the price
    // THEN, on two sightings at most two minutes apart, like any other.
    for (const [what, pause, status] of [
      ["a pause shorter than that: the sighting before it is the first of the two", MIN, "triggered"],
      ["a longer one: that sighting is too old, and the count starts again", CONFIRM_WITHIN_MS, "open"],
    ] as const) {
      const w = world();
      const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
      w.market.live(MEME, 79);
      await look(w);
      w.switches.watching = false;
      await look(w, pause);
      w.switches.watching = true;
      await look(w);
      check(what, peek(w, id).status === status && (status === "triggered" || peek(w, id).pendingSince === w.clock.now), peek(w, id).status);
    }
  });

  await scene("a pause does not freeze a fill in flight", async () => {
    const w = world();
    // A take profit with its stop, slid on and reported; a second order slid
    // on and never reported; a third whose reported trade cannot be found.
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const tp = await sliding(w, "ann", MEME, "take-profit", 110);
    const silent = await sliding(w, "bob", GRAD, "limit-buy", 90);
    const lost = await sliding(w, "bob", RH, "limit-sell", 120);
    value(await sent(w, "ann", tp, sig(1)), "the report");
    value(await sent(w, "bob", lost, hash(2)), "the report");
    const saidAt = w.clock.now;
    check("three fills are in flight", [tp.id, silent.id, lost.id].every((id) => peek(w, id).status === "filling"));

    w.switches.watching = false;
    const reads = w.market.reads.length;
    // The proof of the first arrives during the pause.
    w.proofs.ofRef.set(`sig:${sig(1)}`, proved(`sig:${sig(1)}`, w.clock.now));
    const t = await look(w);
    check("a paused look still proves a fill that can be proved", eq(t, emptyTally({ paused: true, scanned: 4, filled: 1 })), show(t));
    const filled = peek(w, tp.id);
    check("... the order is filled, on its proof, with no price read for it", filled.status === "filled" && filled.fillRef === `sig:${sig(1)}` && filled.filledPriceUsd === null && w.market.reads.length === reads);
    // The stop is cancelled because its partner FILLED, which is the fill's
    // own rule and not the pause's doing.
    const partner = peek(w, stop);
    check("... and its stop is cancelled as partner-filled, as with any fill", partner.status === "cancelled" && partner.closeReason === "partner-filled");

    // The other two are let go when their time is up, pause or not.
    w.clock.now = saidAt + FILL_EVIDENCE_WINDOW_MS.launch + 1;
    const second = await w.svc.sweep();
    check("a slide whose reported trade is never found is let go once its time is up", second.paused && second.released === 1 && peek(w, lost.id).status === "triggered" && peek(w, silent.id).status === "filling", show(second));
    w.clock.now = silent.began + SILENT.launch + 1;
    const third = await w.svc.sweep();
    check("... and so is one that reported nothing", third.paused && third.released === 1 && peek(w, silent.id).status === "triggered" && peek(w, silent.id).attention === "unconfirmed-attempt", show(third));
    check("no order is left filling by a pause", !w.store.all().some((o) => o.status === "filling"));
    check("... and all of it without one price read", w.market.reads.length === reads);
    check("the released ones are not judged while the watcher is off: both stay ready", (await look(w, REARM_AFTER_MS)).rearmed === 0 && peek(w, silent.id).status === "triggered");

    // A page's look during a pause settles its own fills the same way.
    const again = await slideOn(w, "bob", silent.id);
    const slid = w.market.reads.length;
    w.proofs.ofOrder.set(silent.id, proved("intent:found-by-the-server", w.clock.now, worth(25)));
    w.advance(FILL_DISCOVER_EVERY_MS);
    const viaPage = value(await w.svc.check("bob", GRAD), "the look");
    check("a page's look during a pause proves that account's fill", peek(w, silent.id).status === "filled" && peek(w, silent.id).fillRef === "intent:found-by-the-server" && viaPage.length === 1 && viaPage[0].id === silent.id && viaPage[0].held && again.claimId !== silent.claimId);
    check("... still with no price read", w.market.reads.length === slid);
  });
}

// ─────────────────────────── whose order it is ───────────────────────────

async function ownership() {
  await scene("another account's order is no order at all", async () => {
    const w = world();
    const waiting = (await place(w, "ann", MEME, "limit-buy", 90)).order.id;
    const readyId = await ready(w, "ann", GRAD, "stop-loss", 80);
    const inFlight = await sliding(w, "ann", RH, "limit-sell", 110);
    const done = await sliding(w, "ann", STOCK, "limit-buy", 90);
    w.proofs.ofOrder.set(done.id, proved("intent:anns-own-buy", w.clock.now, worth(25)));
    value(await sent(w, "ann", done), "ann's report");
    check("ann has an order waiting, one ready, one mid-fill and one filled", eq((await Promise.all([waiting, readyId, inFlight.id, done.id].map((id) => record(w, id)))).map((o) => o.status), ["open", "triggered", "filling", "filled"]));

    const standing = w.store.all();
    const lines = w.store.events.length;
    const bells = w.store.notifications.length;
    const asked = w.proofs.asked.length;
    const reads = w.market.reads.length;
    const claims = w.claims.length;
    const notFound = refusal("NOT_FOUND");

    const ids: [string, string][] = [
      ["a waiting order", waiting],
      ["a ready order", readyId],
      ["an order mid-fill", inFlight.id],
      ["a filled order", done.id],
      ["an order that does not exist", "ord_9999"],
    ];
    for (const [what, id] of ids) {
      const answers = [
        ["read", await w.svc.get("bob", id)],
        ["cancel", await w.svc.cancel("bob", id)],
        ["slide on", await w.svc.beginFill("bob", id)],
        ["report nothing sent for", await w.svc.reportFill("bob", id, { claimId: inFlight.claimId, outcome: "nothing-sent" })],
        ["report a trade for", await w.svc.reportFill("bob", id, { claimId: inFlight.claimId, outcome: "sent", txId: hash(7) })],
        ["report a trade with no id for", await w.svc.reportFill("bob", id, { claimId: done.claimId, outcome: "sent" })],
      ] as const;
      for (const [verb, r] of answers) {
        check(`bob cannot ${verb} ${what} of ann's: not found`, !r.ok && eq(r.refusal, notFound), r.ok ? "it was answered" : `${r.refusal.code} "${r.refusal.message}"`);
      }
    }
    check("every one of ann's orders is exactly as it was", eq(w.store.all(), standing));
    check("no history line, no bell row, no claim was made", w.store.events.length === lines && w.store.notifications.length === bells && w.claims.length === claims);
    check("no proof was asked for and no price read on bob's word", w.proofs.asked.length === asked && w.market.reads.length === reads);

    // The right claim does not help: it is the account that is checked first.
    check("holding ann's real claim is not holding ann's order", !(await w.svc.reportFill("bob", inFlight.id, { claimId: inFlight.claimId, outcome: "nothing-sent" })).ok && (await record(w, inFlight.id)).fillClaimId === inFlight.claimId);

    check("bob's own list is empty, by asset and without", eq(value(await w.svc.list("bob"), "the list"), []) && eq(value(await w.svc.list("bob", { asset: MEME, liveOnly: true }), "the list"), []));
    for (const asset of [MEME, GRAD, RH, STOCK]) await w.svc.check("bob", asset);
    check("bob's looks at those assets judge none of ann's orders", eq(w.store.all(), standing) && w.market.reads.length === reads);

    // And bob placing on the same assets touches nothing of ann's.
    await place(w, "bob", MEME, "take-profit", 150);
    await place(w, "bob", GRAD, "stop-loss", 70);
    check("bob's own take profit and stop replace, link and cap nothing of ann's", eq(w.store.all().filter((o) => o.userId === "ann"), standing));
    check("ann still reads her own", value(await w.svc.list("ann"), "the list").length === 4 && value(await w.svc.get("ann", waiting), "the order").id === waiting);
  });
}

// ─────────────────────────── the fill ───────────────────────────

/** Two of ann's limit sells on one token, a quarter of the position each
 *  unless said otherwise, both ready. */
async function twoReady(w: World, firstPct = 25, secondPct = 25): Promise<{ first: string; second: string }> {
  const first = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: firstPct })).order.id;
  const second = (await place(w, "ann", MEME, "limit-sell", 120, { sizePct: secondPct })).order.id;
  w.market.live(MEME, 120);
  await look(w);
  await look(w);
  if (peek(w, first).status !== "triggered" || peek(w, second).status !== "triggered") throw new Error("the two limit sells were not both ready");
  return { first, second };
}

async function filling() {
  await scene("the fill: one slide on a ready order", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "limit-buy", 90)).order.id;
    check("a new order is judged against a price read for it, not one that was kept", w.market.reads.length === 1 && w.market.fresh[0] === true);
    refusedWith("an order whose level has never been reached cannot be slid on", await w.svc.beginFill("ann", id), "NOT_READY");
    check("... and no claim was made for it", w.claims.length === 0);

    // The price falls through the level and keeps going: the slide is at the market.
    w.market.live(MEME, 89);
    await look(w);
    await look(w);
    w.market.live(MEME, 88);
    w.advance(3 * SEC);
    const reads = w.market.reads.length;
    const begun = value(await w.svc.beginFill("ann", id), "the slide");
    check("the slide is answered with its claim", begun.claimId === "claim-1" && eq(w.claims, ["claim-1"]));
    check(
      "... and the trade to prepare: the order's size and slippage, at the price the server just read",
      eq(begun.plan, { side: "buy", sizing: { usd: 25 }, slippagePct: ORDER_SLIPPAGE_BPS / 100, levelUsd: 90, priceUsd: 88 }),
      show(begun.plan)
    );
    check("the server read that price itself, for this slide, and took no answer that was kept from before", w.market.reads.length === reads + 1 && eq(w.market.reads[reads], [assetKey(MEME)]) && w.market.fresh[reads] === true && !w.market.fresh.slice(1, reads).includes(true));
    check("a first slide has no earlier one to look for: no proof was asked for", w.proofs.asked.length === 0);
    check("the browser is told how long it has to report", begun.claimExpiresAt === iso(w.clock.now + FILL_CLAIM_TTL_MS));
    const o = peek(w, id);
    check("the order is filling, held by that one claim", begun.order.status === "filling" && begun.order.fill.startedAt === iso(w.clock.now) && o.fillClaimId === "claim-1" && o.fillStartedAt === w.clock.now && o.fillAttempts === 1 && o.fillReportedAt === null && o.fillReportedRef === null && o.fillRef === null);
    check("the history says a slide was made", eq(names(w, id), ["placed", "triggered", "claimed"]));
    // The claim is for its holder alone.
    const everywhere = [show(begun.order), show(await w.svc.get("ann", id)), show(await w.svc.list("ann")), show(w.store.events)];
    check("the claim is in the answer to the slide and nowhere else", everywhere.every((text) => !text.includes("claim-1")));

    const sell = world();
    const stop = await ready(sell, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
    const plan = value(await sell.svc.beginFill("ann", stop), "the slide").plan;
    check("a stop loss on half prepares a sale of half, with Sigma's slippage", eq(plan, { side: "sell", sizing: { pct: 50 }, slippagePct: ORDER_SLIPPAGE_BPS / 100, levelUsd: 80, priceUsd: 80 }), show(plan));
  });

  await scene("the fill: a slide begins when it is accepted, not when it was asked for", async () => {
    // What is looked up before a slide is accepted can take seconds, and a
    // trade the owner makes by hand in those seconds must not fall inside it.
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    const asked = w.clock.now;
    w.market.during = () => w.advance(9 * SEC);
    const begun = value(await w.svc.beginFill("ann", id), "the slide");
    check("it begins after the price has been read", peek(w, id).fillStartedAt === asked + 9 * SEC && begun.order.fill.startedAt === iso(asked + 9 * SEC), `${slideBegan(w, id) - asked} ms after it was asked for`);
    check("... and the browser's time to report runs from there", begun.claimExpiresAt === iso(asked + 9 * SEC + FILL_CLAIM_TTL_MS));
    value(await nothingSent(w, "ann", { id, claimId: begun.claimId, began: asked }), "the report");
    // A second slide first looks for the first one's trade; that counts too.
    const again = w.clock.now;
    w.proofs.during = () => w.advance(12 * SEC);
    w.market.during = () => w.advance(3 * SEC);
    const second = value(await w.svc.beginFill("ann", id), "the second slide");
    check("a second slide, which looks for the first one's trade before it: the same", slideBegan(w, id) === again + 15 * SEC && second.claimExpiresAt === iso(again + 15 * SEC + FILL_CLAIM_TTL_MS));
  });

  await scene("the fill: the price went back before the slide", async () => {
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    const lines = w.store.events.length;

    w.market.live(MEME, 80.4);
    const inside = await w.svc.beginFill("ann", id);
    refusedWith("back over the level, inside the band: the slide is refused", inside, "LEVEL_NOT_REACHED");
    check("... with the price the server read", !inside.ok && inside.refusal.priceUsd === 80.4);
    check("... the order stays ready, and no trade was prepared", peek(w, id).status === "triggered" && w.claims.length === 0 && w.store.events.length === lines);

    for (const [what, make] of [
      ["no price can be read", () => w.market.none(MEME)],
      ["the venue cannot be reached", () => w.market.gap(MEME, { gap: "unreachable", detail: "down" })],
      ["the only reading is old", () => w.market.taken(MEME, 70, w.clock.now - MAX_PRICE_AGE_MS - 1)],
    ] as [string, () => void][]) {
      make();
      refusedWith(`${what}: the slide is refused`, await w.svc.beginFill("ann", id), "PRICE_UNAVAILABLE");
      check(`${what}: the order stays ready`, peek(w, id).status === "triggered" && w.claims.length === 0);
    }

    w.advance(REARM_AFTER_MS);
    w.market.live(MEME, pastBand("stop-loss", 80));
    refusedWith("past the band, its first minute over: the slide is refused, and says that the order is waiting again", await w.svc.beginFill("ann", id), "LEVEL_NOT_REACHED", LEVEL_LEFT_WAITING);
    const o = peek(w, id);
    check("... and it is", o.status === "open" && o.triggeredAt === null && eq(names(w, id), ["placed", "triggered", "rearmed"]));
    refusedWith("a second slide finds it waiting: not 'never reached', but reached and gone back", await w.svc.beginFill("ann", id), "NOT_READY", LEVEL_LEFT_WAITING);
    check("no trade was ever prepared", w.claims.length === 0 && o.fillAttempts === 0);
  });

  await scene("the fill: the price a slide is held against is the newest one known", async () => {
    // The slide reads the price for itself. Where the watcher has already
    // judged the order against a NEWER reading (the slide's own node is a few
    // seconds behind), the newer one is the price.
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    w.advance(REARM_AFTER_MS);
    w.market.live(MEME, 80.5);
    await look(w);
    const seenAt = w.clock.now;
    check("(the watcher saw the price a little over the stop, inside the band: still ready)", peek(w, id).status === "triggered" && peek(w, id).lastPriceAt === seenAt);
    w.market.taken(MEME, 78, seenAt - 3 * SEC);
    w.advance(2 * SEC);
    const behind = await w.svc.beginFill("ann", id);
    refusedWith("the slide's own reading, under the stop, is three seconds older than the watcher's: the watcher's holds, and the slide is refused", behind, "LEVEL_NOT_REACHED");
    check("... with the price it was refused on", !behind.ok && behind.refusal.priceUsd === 80.5 && peek(w, id).status === "triggered" && w.claims.length === 0);
    w.market.taken(MEME, 78, seenAt);
    check("one of exactly the watcher's time is the slide's own, and holds", value(await w.svc.beginFill("ann", id), "the slide").plan.priceUsd === 78);

    // The other way round: the older reading is the one far away.
    const far = world();
    const fid = await ready(far, "ann", MEME, "stop-loss", 80);
    far.advance(REARM_AFTER_MS);
    far.market.live(MEME, 79);
    await look(far);
    far.market.taken(MEME, 95, far.clock.now - 3 * SEC);
    const begun = value(await far.svc.beginFill("ann", fid), "the slide");
    check("an older reading with the price far back neither refuses the slide nor sends the order back to waiting: it is made at the newer price", begun.plan.priceUsd === 79 && eq(names(far, fid), ["placed", "triggered", "claimed"]), show(begun.plan));

    // What the watcher saw is no price once it is old, whatever the slide's
    // own reading is: with none of its own, the slide is refused.
    const none = world();
    const nid = await ready(none, "ann", MEME, "stop-loss", 80);
    none.market.none(MEME);
    refusedWith("the watcher's last figure does not stand in for a price that cannot be read", await none.svc.beginFill("ann", nid), "PRICE_UNAVAILABLE");
  });

  await scene("the fill: two slides", async () => {
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    const first = await w.svc.beginFill("ann", id);
    const second = await w.svc.beginFill("ann", id);
    check("the first slide is accepted", first.ok);
    refusedWith("the second, a moment later, is told a fill is in progress", second, "FILL_IN_PROGRESS");
    const o = peek(w, id);
    check("there is exactly one claim: the first one's", first.ok && o.fillClaimId === first.value.claimId && o.fillAttempts === 1 && names(w, id).filter((n) => n === "claimed").length === 1);

    // At the very same moment: two tabs, and then three devices.
    for (const taps of [2, 3]) {
      const at = world();
      const both = await ready(at, "ann", MEME, "stop-loss", 80);
      const answers = await Promise.all(Array.from({ length: taps }, () => at.svc.beginFill("ann", both)));
      const won = answers.filter((r) => r.ok);
      const held = peek(at, both);
      check(`${taps} slides at the same moment: exactly one is accepted`, won.length === 1 && answers.filter((r) => codeOf(r) === "FILL_IN_PROGRESS").length === taps - 1, show(answers.map(codeOf)));
      check(`${taps} slides at the same moment: one claim is held, and it is the winner's`, won.length === 1 && won[0].ok && held.fillClaimId === won[0].value.claimId && held.fillAttempts === 1 && names(at, both).filter((n) => n === "claimed").length === 1);
    }
  });

  await scene("the fill: the slide's own token", async () => {
    // The browser may make the slide's token itself. Then a slide whose first
    // answer was lost on the way back can be asked for again and is the SAME
    // slide: the order is not left held with nobody able to report on it, and
    // no second slide is made of it.
    const TOKEN = "slide-token-0123456789abcdef";
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
    const first = value(await w.svc.beginFill("ann", id, { claimId: TOKEN }), "the slide");
    const held = peek(w, id);
    check("a slide that brings its own token is claimed under it; the server makes none of its own", first.claimId === TOKEN && held.fillClaimId === TOKEN && held.fillAttempts === 1 && w.claims.length === 0);

    // The answer was lost; time passes; the price moves; the browser asks again.
    w.advance(40 * SEC);
    w.market.live(MEME, 95);
    const reads = w.market.reads.length;
    const lines = w.store.events.length;
    const again = value(await w.svc.beginFill("ann", id, { claimId: TOKEN }), "the same slide, asked for again");
    check("the same token asked again is answered with the same claim", again.claimId === TOKEN);
    check("... and no second slide: the order is exactly as it was, one attempt, one line in its history", eq(peek(w, id), held) && w.store.events.length === lines && names(w, id).filter((n) => n === "claimed").length === 1);
    check("... the same trade to prepare: side, size, slippage and level", again.plan.side === first.plan.side && eq(again.plan.sizing, first.plan.sizing) && again.plan.slippagePct === first.plan.slippagePct && again.plan.levelUsd === first.plan.levelUsd && eq(again.plan.sizing, { pct: 50 }));
    check("... the same time to report in, not a new one", again.claimExpiresAt === first.claimExpiresAt && again.claimExpiresAt === iso((held.fillStartedAt as number) + FILL_CLAIM_TTL_MS));
    check("... with no price read and the level not judged again (the slide was already accepted)", w.market.reads.length === reads && again.order.status === "filling");
    check("it can be asked for any number of times", value(await w.svc.beginFill("ann", id, { claimId: TOKEN }), "a third ask").claimId === TOKEN && eq(peek(w, id), held));

    // Anything else while it is filling is a second slide, and is told so.
    refusedWith("a different token while the order is filling is told a fill is in progress", await w.svc.beginFill("ann", id, { claimId: "another-token-0123456789abcd" }), "FILL_IN_PROGRESS");
    refusedWith("... and so is a slide with no token", await w.svc.beginFill("ann", id), "FILL_IN_PROGRESS");
    refusedWith("... and one whose body is not an object", await w.svc.beginFill("ann", id, TOKEN), "FILL_IN_PROGRESS");
    refusedWith("the same token from another account is no order at all", await w.svc.beginFill("bob", id, { claimId: TOKEN }), "NOT_FOUND");
    check("none of those changed the order", eq(peek(w, id), held));

    // The token is the claim: it is what the report is made under.
    refusedWith("a report under any other claim is refused", await w.svc.reportFill("ann", id, { claimId: "claim-1", outcome: "nothing-sent" }), "CLAIM_MISMATCH");
    const over = value(await w.svc.reportFill("ann", id, { claimId: TOKEN, outcome: "nothing-sent" }), "the report");
    check("the report is made under the browser's own token", over.status === "triggered");
    refusedWith("once the slide has ended, its token asked again finds the price gone, not an old claim", await w.svc.beginFill("ann", id, { claimId: TOKEN }), "LEVEL_NOT_REACHED");

    // A token nobody could guess is the point: a short or odd one is not
    // taken, and the server makes its own.
    const odd: [string, unknown][] = [
      ["shorter than sixteen characters", { claimId: "short-token-123" }],
      ["longer than 128", { claimId: "a".repeat(129) }],
      ["with a space in it", { claimId: "slide token 0123456789abcdef" }],
      ["with a colon in it", { claimId: "slide:token:0123456789abcdef" }],
      ["that is a number", { claimId: 1234567890123456 }],
      ["that is empty", { claimId: "" }],
    ];
    for (const [what, brought] of odd) {
      const one = world();
      const oid = await ready(one, "ann", MEME, "stop-loss", 80);
      const begun = value(await one.svc.beginFill("ann", oid, brought), "the slide");
      check(`a token ${what} is ignored: the server makes its own claim`, begun.claimId === "claim-1" && one.claims.length === 1 && peek(one, oid).fillClaimId === "claim-1");
      refusedWith(`... and asking again with it is a second slide, not the same one (${what})`, await one.svc.beginFill("ann", oid, brought), "FILL_IN_PROGRESS");
    }
    const exact = world();
    const eid = await ready(exact, "ann", MEME, "stop-loss", 80);
    check("sixteen characters is the shortest token taken", value(await exact.svc.beginFill("ann", eid, { claimId: "0123456789abcdef" }), "the slide").claimId === "0123456789abcdef" && exact.claims.length === 0);

    // Two asks under one token at the same moment (the retry overtakes the
    // first): one slide is made, and neither answer is another slide.
    const racing = world();
    const rid = await ready(racing, "ann", MEME, "stop-loss", 80);
    const both = await Promise.all([racing.svc.beginFill("ann", rid, { claimId: TOKEN }), racing.svc.beginFill("ann", rid, { claimId: TOKEN })]);
    const after = peek(racing, rid);
    check("two asks under one token at once make ONE slide", after.fillClaimId === TOKEN && after.fillAttempts === 1 && both.some((r) => r.ok) && both.every((r) => (r.ok ? r.value.claimId === TOKEN : codeOf(r) === "FILL_IN_PROGRESS")), show(both.map(codeOf)));
    check("... and asking once more is answered with that slide", value(await racing.svc.beginFill("ann", rid, { claimId: TOKEN }), "the ask after").claimId === TOKEN);

    // With placing switched off even the same slide is told orders are paused.
    racing.switches.placing = false;
    refusedWith("with orders switched off the same slide asked again is told they are paused", await racing.svc.beginFill("ann", rid, { claimId: TOKEN }), "ORDERS_DISABLED", SLIDE_PAUSED);
    check("... and the slide it already made is still the one in flight", eq(peek(racing, rid), after));
  });

  await scene("the fill: a cancel and a slide", async () => {
    // After the slide: a fill in flight cannot be cancelled.
    const after = world();
    const held = await sliding(after, "ann", MEME, "stop-loss", 80);
    const standing = peek(after, held.id);
    refusedWith("a cancel after the slide is refused: the trade may be on its way", await after.svc.cancel("ann", held.id), "FILL_IN_PROGRESS");
    check("... and the fill in flight is untouched", eq(peek(after, held.id), standing));

    // Before the slide: the cancel wins.
    const before = world();
    const id = await ready(before, "ann", MEME, "stop-loss", 80);
    const cancelled = await before.svc.cancel("ann", id);
    check("a cancel before the slide takes the order down", cancelled.ok && cancelled.value.status === "cancelled" && cancelled.value.closed.reason === "user");
    refusedWith("... and the slide is told the order is closed", await before.svc.beginFill("ann", id), "CLOSED");
    check("... no trade was prepared", before.claims.length === 0 && peek(before, id).fillAttempts === 0);
    check("cancelling it again is the answer the caller wanted", (await before.svc.cancel("ann", id)).ok && names(before, id).filter((n) => n === "cancelled").length === 1);

    // In between: the cancel lands while the slide is reading the price.
    const between = world();
    const racing = await ready(between, "ann", MEME, "stop-loss", 80);
    between.market.during = async () => {
      value(await between.svc.cancel("ann", racing), "the cancel");
    };
    refusedWith("a cancel that lands while the slide is reading the price wins", await between.svc.beginFill("ann", racing), "CLOSED");
    const o = peek(between, racing);
    check("... the order is cancelled, never claimed", o.status === "cancelled" && o.fillClaimId === null && o.fillAttempts === 0 && !names(between, racing).includes("claimed"));

    // In between, at the last possible moment: after the read, before the claim.
    const last = world();
    const lastId = await ready(last, "ann", MEME, "stop-loss", 80);
    last.store.beforeNext("move", async () => void (await last.svc.cancel("ann", lastId)), { orderId: lastId });
    refusedWith("a cancel that lands between the slide's read and its claim wins too", await last.svc.beginFill("ann", lastId), "CLOSED");
    check("... and again nothing was claimed", peek(last, lastId).status === "cancelled" && peek(last, lastId).fillAttempts === 0 && last.store.armed() === 0);

    // Both at once: whichever wins, the two answers and the order agree.
    const same = world();
    const sameId = await ready(same, "ann", MEME, "stop-loss", 80);
    const [slide, cancel] = await Promise.all([same.svc.beginFill("ann", sameId), same.svc.cancel("ann", sameId)]);
    const end = peek(same, sameId).status;
    check(
      "a cancel and a slide at the same moment: exactly one wins, and the other is told so",
      (slide.ok && !cancel.ok && codeOf(cancel) === "FILL_IN_PROGRESS" && end === "filling") || (cancel.ok && !slide.ok && codeOf(slide) === "CLOSED" && end === "cancelled"),
      `slide ${codeOf(slide)}, cancel ${codeOf(cancel)}, order ${end}`
    );
  });

  await scene("audit: a slide decided before another device's was made, and let go", async () => {
    // Two phones. The first one's price is slow to come; meanwhile the second
    // slides, trades, and is told that its confirmation timed out. The first
    // was then accepted: it had read the order as never slid on, so it had
    // looked for no trade.
    const otherDevice = async (w: World, id: string) => {
      const other = await slideOn(w, "ann", id);
      w.advance(4 * SEC);
      value(await nothingSent(w, "ann", other, "Transaction was not confirmed in 30 seconds"), "the other device's report");
      w.lands(`sig:${sig(1)}`, soldShare(100));
      w.advance(SEC);
    };
    for (const [when, arm] of [
      ["while the first is reading the price", (w: World, id: string) => void (w.market.during = () => otherDevice(w, id))],
      ["between the first one's read and its claim", (w: World, id: string) => w.store.beforeNext("move", () => otherDevice(w, id), { orderId: id })],
    ] as [string, (w: World, id: string) => void][]) {
      const w = world();
      const id = await ready(w, "ann", MEME, "stop-loss", 80);
      arm(w, id);
      refusedWith(`${when}: the first is refused, to be tried again`, await w.svc.beginFill("ann", id), "BUSY");
      check("... it holds nothing: one slide was made of the order, and not by it", peek(w, id).status === "triggered" && peek(w, id).fillAttempts === 1 && peek(w, id).fillClaimId === null && w.store.armed() === 0);
      refusedWith("... and its next try looks for that trade first, and finds it", await w.svc.beginFill("ann", id), "ALREADY_FILLED");
      check("... one slide, one trade, one fill", peek(w, id).fillRef === `sig:${sig(1)}` && peek(w, id).fillAttempts === 1);
    }

    // The other device's slide still in flight, or ended with the order: as ever.
    const flying = world();
    const fid = await ready(flying, "ann", MEME, "stop-loss", 80);
    flying.market.during = async () => void (await slideOn(flying, "ann", fid));
    refusedWith("with the other one still in flight, the first is told so", await flying.svc.beginFill("ann", fid), "FILL_IN_PROGRESS");
    const done = world();
    const did = await ready(done, "ann", MEME, "stop-loss", 80);
    done.market.during = async () => {
      const other = await slideOn(done, "ann", did);
      done.lands(`sig:${sig(1)}`, soldShare(100));
      value(await sent(done, "ann", other, sig(1)), "the other device's report");
    };
    refusedWith("with the order filled by it, that it is filled", await done.svc.beginFill("ann", did), "ALREADY_FILLED");
  });

  await scene("the fill: a move that loses its race and finds the order where it was", async () => {
    // Only a store with other requests beside it can answer "that did not
    // happen, and the order is still where your move starts from" (two moves
    // landed in between and left the status as it began). The store kept in
    // memory never does, so that answer is put in its mouth here.
    const lose = { cancel: 0, claim: 0 };
    const w = world({
      between: (real) => ({
        ...real,
        async move(id, input, now, guard) {
          if ((input.type === "cancel" || input.type === "claim") && lose[input.type] > 0) {
            lose[input.type] -= 1;
            return { ok: false, current: await real.get(id) };
          }
          return real.move(id, input, now, guard);
        },
      }),
    });
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    const standing = peek(w, id);
    lose.cancel = 2;
    refusedWith("a cancel that loses its race twice says the order just changed", await w.svc.cancel("ann", id), "BUSY");
    check("... an answer to try again on, with nothing changed and nothing claimed of the order", eq(peek(w, id), standing));
    lose.cancel = 1;
    const second = await w.svc.cancel("ann", id);
    check("a cancel that loses once tries once more, and wins", second.ok && second.value.status === "cancelled" && lose.cancel === 0);

    const other = await ready(w, "ann", GRAD, "stop-loss", 80);
    lose.claim = 1;
    refusedWith("a slide whose claim lost its race to moves that left the order ready says the same", await w.svc.beginFill("ann", other), "BUSY");
    check("... and it is not said to be filling: it is not", peek(w, other).status === "triggered" && peek(w, other).fillAttempts === 0);
    check("the next slide goes through", (await w.svc.beginFill("ann", other)).ok);
  });

  await scene("the fill: an end date at the slide", async () => {
    const w = world();
    const until = T0 + 5 * MIN;
    const id = await ready(w, "ann", MEME, "stop-loss", 80, { expiresAt: until });
    w.clock.now = until;
    const reads = w.market.reads.length;
    refusedWith("a slide at the order's end date is told it is closed", await w.svc.beginFill("ann", id), "CLOSED");
    check("... the order has ended, and no price was read for a trade that will not happen", peek(w, id).status === "expired" && w.market.reads.length === reads && w.claims.length === 0);

    // A fill already in flight is not ended under its owner. (The end date is
    // soon enough here that the slide is still inside the browser's own time
    // to report when it passes.)
    const dated = world();
    const soon = T0 + 2 * MIN;
    const slide = await sliding(dated, "ann", MEME, "stop-loss", 80, { expiresAt: soon });
    dated.clock.now = soon + 30 * SEC;
    dated.market.live(MEME, 200);
    const t = await dated.svc.sweep();
    check("an end date that passes while a fill is in flight does not end it, and neither does the price running away", t.expired === 0 && t.rearmed === 0 && peek(dated, slide.id).status === "filling");
    value(await nothingSent(dated, "ann", slide), "the report");
    check("when that fill ends with no trade the order is ready again for a moment", peek(dated, slide.id).status === "triggered");
    const next = await dated.svc.sweep();
    check("... and the next look ends it: its date has passed", next.expired === 1 && next.rearmed === 0 && peek(dated, slide.id).status === "expired");
  });

  await scene("the fill: what a report must be", async () => {
    const w = world();
    const held = await sliding(w, "ann", MEME, "stop-loss", 80);
    const standing = peek(w, held.id);
    const lines = w.store.events.length;
    const bad: [string, unknown][] = [
      ["nothing", null],
      ["text", "sent"],
      ["no claim", { outcome: "sent", txId: sig(1) }],
      ["an empty claim", { claimId: "", outcome: "sent", txId: sig(1) }],
      ["a claim that is a number", { claimId: 1, outcome: "nothing-sent" }],
      ["no outcome", { claimId: held.claimId }],
      ["an outcome nobody has", { claimId: held.claimId, outcome: "filled" }],
      ["an outcome that says it is proved", { claimId: held.claimId, outcome: "confirmed", txId: sig(1) }],
    ];
    for (const [what, report] of bad) refusedWith(`a report that is ${what} cannot be read`, await w.svc.reportFill("ann", held.id, report), "INVALID_BODY");
    refusedWith("a report under a claim that is not the one in flight", await w.svc.reportFill("ann", held.id, { claimId: "claim-999", outcome: "nothing-sent" }), "CLAIM_MISMATCH");
    check("none of them changed the order, wrote a line or asked for a proof", eq(peek(w, held.id), standing) && w.store.events.length === lines && w.proofs.asked.length === 0);

    // A trade's id that is not one, under the slide's own claim or an older one.
    for (const [what, txId] of [
      ["a word", "pending"],
      ["an EVM hash, on a Solana order", hash(1)],
      ["a signature cut short", sig(1).slice(0, 40)],
      ["a link to an explorer", `https://solscan.io/tx/${sig(1)}`],
    ] as [string, string][]) {
      refusedWith(`${what} is not a trade's id here`, await sent(w, "ann", held, txId), "INVALID_FILL_REF");
      refusedWith(`... nor under a claim that is gone (${what})`, await w.svc.reportFill("ann", held.id, { claimId: "claim-999", outcome: "sent", txId }), "INVALID_FILL_REF");
    }
    check("after those the order is still filling, told of no trade, with no proof asked for", eq(peek(w, held.id), standing) && w.store.events.length === lines && w.proofs.asked.length === 0);

    const hood = world();
    const onHood = await sliding(hood, "ann", RH, "limit-sell", 110);
    refusedWith("a Solana signature is not a trade's id on a Robinhood launch", await sent(hood, "ann", onHood, sig(1)), "INVALID_FILL_REF");
    check("... and that order is still filling", peek(hood, onHood.id).status === "filling" && peek(hood, onHood.id).fillReportedRef === null);
    // The same hash in capitals is the same trade, kept one way.
    const loud = `0x${hash(255).slice(2).toUpperCase()}`;
    hood.lands(`tx:${hash(255)}`, soldShare(25), { asset: RH });
    const done = value(await sent(hood, "ann", onHood, loud), "the report");
    check("a hash reported in capitals is kept, and proved, in small letters", done.status === "filled" && done.fill.ref === `tx:${hash(255)}` && peek(hood, onHood.id).fillReportedRef === `tx:${hash(255)}`);

    // A stock is bought on a rail that pays from Solana, whatever chain the
    // stock lives on: either kind of id may name its buy.
    for (const [what, asset, txId, kept] of [
      ["a stock on Base, named by a Solana signature", STOCK_BASE, sig(31), `sig:${sig(31)}`],
      ["a stock on Base, named by a hash", STOCK_BASE, hash(32), `tx:${hash(32)}`],
      ["a stock on Solana, named by a hash", STOCK, hash(33), `tx:${hash(33)}`],
    ] as const) {
      const s = world();
      const buy = await sliding(s, "ann", asset, "limit-buy", 90);
      const told = value(await sent(s, "ann", buy, txId), "the report");
      check(`${what}: kept, and checked`, told.status === "filling" && told.fill.reported && peek(s, buy.id).fillReportedRef === kept && eq(s.proofs.asked.map((a) => [a.how, a.ref]), [["check", kept]]));
    }
  });

  await scene("the fill: nothing was sent", async () => {
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    w.advance(20 * SEC);
    const r = value(await nothingSent(w, "ann", held, "x".repeat(500)), "the report");
    const o = peek(w, held.id);
    check("the order is ready again, with nothing to warn of", r.status === "triggered" && flagged(w, r) === null && r.fill.ref === null && r.fill.startedAt === null && r.fill.reported === false);
    check("... holding no claim, counted as one attempt, and remembering when that slide began", o.fillClaimId === null && o.fillStartedAt === held.began && o.fillAttempts === 1 && o.triggerCount === 1);
    check("the server looked once for a trade that landed anyway, and found none", eq(w.proofs.asked.map((a) => [a.how, a.order.id]), [["discover", held.id]]));
    check("the history: the release, and why in the browser's words, cut to a line", eq(names(w, held.id), ["placed", "triggered", "claimed", "released", "released"]) && lastNote(w, held.id)?.detail === "x".repeat(200));
    check("its stop is still armed", peek(w, stop).status === "open");
    refusedWith("the same report again finds no fill in flight", await nothingSent(w, "ann", held), "CLAIM_MISMATCH");

    // A second slide is a second attempt, under its own claim.
    w.advance(8 * SEC);
    const again = await slideOn(w, "ann", held.id);
    check("a second slide is accepted, under a new claim and its own time", again.claimId !== held.claimId && again.began === w.clock.now && peek(w, held.id).fillAttempts === 2);
    check("... after one more look for the first one's trade, held against the FIRST one's time", w.proofs.asked.length === 2 && w.proofs.asked[1].how === "discover" && w.proofs.asked[1].order.fillStartedAt === held.began);
    refusedWith("the first slide's browser, naming a trade nobody can see, is asked to say it again", await sent(w, "ann", held, sig(3)), "BUSY");
    check("... the trade it named is not taken for the second slide's, and is written down", peek(w, held.id).fillReportedRef === null && peek(w, held.id).fillClaimId === again.claimId && lastNote(w, held.id)?.detail === `an earlier slide's trade was reported late: sig:${sig(3)}`);
    const plain = value(await nothingSent(w, "ann", again), "the report");
    check("with no words from the browser the history says nothing was sent", plain.status === "triggered" && lastNote(w, held.id)?.detail === "nothing was sent");

    // The one look, by what it answers. A clean "no" leaves nothing to warn
    // of. A look that learned nothing either way warns before the next slide,
    // and so does one that saw a trade go through which it could not tie to
    // the owner, or to this order (a buy that finishes a curve is cut short by
    // it, and comes out another size).
    const answers: [string, EvidenceResult | "breaks", "unconfirmed-attempt" | null][] = [
      ["finds no trade", NOT_FOUND, null],
      ["finds only a trade that is not this slide's", { state: "rejected", why: "older than the slide" }, null],
      ["finds only a trade of another size", proved("sig:by-hand", T0, soldShare(10)), "unconfirmed-attempt"],
      ["finds a trade whose size nobody can tell", proved("sig:by-hand", T0, null), "unconfirmed-attempt"],
      ["finds a trade that went through from a wallet not on the owner's record", { state: "rejected", why: "by a wallet that is not on this account", traded: true }, "unconfirmed-attempt"],
      ["cannot be made: the source is down", SOURCE_DOWN, "unconfirmed-attempt"],
      ["cannot be made: the source breaks", "breaks", "unconfirmed-attempt"],
    ];
    for (const [what, answer, warning] of answers) {
      const one = world();
      const slide = await sliding(one, "ann", MEME, "stop-loss", 80);
      if (answer === "breaks") one.proofs.broken = true;
      else one.proofs.ofOrder.set(slide.id, answer);
      const r1 = await nothingSent(one, "ann", slide);
      const o1 = peek(one, slide.id);
      check(
        `nothing sent, and the server's one look ${what}: ready again, ${warning ? "WITH the warning that an earlier try may have gone through" : "with nothing to warn of"}`,
        r1.ok && o1.status === "triggered" && o1.attention === warning && o1.fillClaimId === null && o1.fillRef === null,
        `${codeOf(r1)}, ${o1.status}, attention ${o1.attention}`
      );
    }
  });

  await scene("the fill: a trade was named, and then nothing was sent", async () => {
    // A slide that has named its trade did send one. Whatever is said after
    // it, the order waits for what the chain says of that trade.
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    check("(the trade it names is not on chain yet)", value(await sent(w, "ann", held, sig(7)), "the report").status === "filling");
    const named = peek(w, held.id);
    w.advance(5 * SEC);
    const looks = w.proofs.asked.length;
    const r = value(await nothingSent(w, "ann", held), "the report");
    const o = peek(w, held.id);
    check("the order is still that slide's, and still waits for the trade it named", r.status === "filling" && o.fillClaimId === held.claimId && o.fillReportedRef === `sig:${sig(7)}` && o.fillReportedAt === named.fillReportedAt && o.attention === null, `${o.status}, ${o.fillReportedRef}, attention ${o.attention}`);
    check("... nobody goes looking for another one", w.proofs.asked.length === looks);
    refusedWith("... and it cannot be slid on a second time meanwhile", await w.svc.beginFill("ann", held.id), "FILL_IN_PROGRESS");
    await nothingSent(w, "ann", held);
    check("what was said is in the order's history, once", eventsOf(w, held.id).filter((e) => e.detail === "its browser named a trade and then said that nothing was sent").length === 1, show(eventsOf(w, held.id).map((e) => e.detail)));
    // The trade it named lands, and fills it.
    w.proofs.ofRef.set(`sig:${sig(7)}`, proved(`sig:${sig(7)}`, w.clock.now));
    w.advance(SWEEP_EVERY_MS);
    const swept = await look(w);
    check("the trade it named fills it, and its stop goes with it", swept.filled === 1 && peek(w, held.id).fillRef === `sig:${sig(7)}` && peek(w, stop).closeReason === "partner-filled", show(swept));
  });

  await scene("the fill: the browser says nothing was sent, and a trade landed", async () => {
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    w.advance(SEC);
    const at = w.lands(`sig:${sig(9)}`, soldShare(100));
    w.advance(5 * SEC);
    const r = value(await nothingSent(w, "ann", held), "the report");
    check("the order is filled on the proof, not offered for a second slide", r.status === "filled" && r.fill.ref === `sig:${sig(9)}` && r.fill.filledAt === iso(at));
    check("... and its stop is cancelled with it", peek(w, stop).closeReason === "partner-filled");
    check("the history has a fill and no release", eq(names(w, held.id), ["placed", "triggered", "claimed", "filled"]));

    // The write that records the landed trade fails. Whatever becomes of it,
    // the order is NOT put back to ready: a trade the server has seen land is
    // never offered for a second slide.
    const dropped = world();
    const dStop = (await place(dropped, "ann", MEME, "stop-loss", 50)).order.id;
    const dHeld = await sliding(dropped, "ann", MEME, "take-profit", 110);
    dropped.lands(`sig:${sig(1)}`, soldShare(100));
    dropped.store.failNext("move", { orderId: dHeld.id });
    const dr = await nothingSent(dropped, "ann", dHeld);
    const dOrder = peek(dropped, dHeld.id);
    check("the fill could not be written: the order is still filling, under the same slide, and its stop was not cancelled ahead of it", dropped.store.armed() === 0 && dr.ok && dr.value.status === "filling" && dOrder.status === "filling" && dOrder.fillClaimId === dHeld.claimId && peek(dropped, dStop).status === "open", `${codeOf(dr)}: ${dOrder.status}`);
    refusedWith("... so it cannot be slid on again", await dropped.svc.beginFill("ann", dHeld.id), "FILL_IN_PROGRESS");
    const next = await searchLook(dropped);
    check("... and the watcher's next search finds the trade again and fills it, and cancels its stop then", next.filled === 1 && peek(dropped, dHeld.id).fillRef === `sig:${sig(1)}` && peek(dropped, dStop).closeReason === "partner-filled", show(next));
  });

  await scene("the fill: sent, and proved", async () => {
    const w = world();
    const buy = (await place(w, "ann", MEME, "limit-buy", 60)).order.id;
    const sell = (await place(w, "ann", MEME, "limit-sell", 160)).order.id;
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const bobStop = (await place(w, "bob", MEME, "stop-loss", 50)).order.id;
    const other = (await place(w, "ann", GRAD, "stop-loss", 50)).order.id;
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    const untouched = [buy, sell, bobStop, other].map((id) => peek(w, id));
    const bells = w.store.notifications.length;
    check("the take profit and the stop are linked", peek(w, stop).linkId !== null && peek(w, stop).linkId === peek(w, held.id).linkId);

    // A trade the browser names needs no size: it was named.
    const tradeAt = w.clock.now + 2 * SEC;
    w.proofs.ofRef.set(`sig:${sig(1)}`, proved(`sig:${sig(1)}`, tradeAt));
    w.advance(5 * SEC);
    const reads = w.market.reads.length;
    const r = value(await sent(w, "ann", held, `  ${sig(1)}\n`, "confirmed in the wallet"), "the report");
    check("the order is filled", r.status === "filled" && r.fill.ref === `sig:${sig(1)}` && flagged(w, r) === null && r.fill.reported === false && r.fill.startedAt === null);
    check("... at the time its proof gives, closed at the time the proof was found, with no reason needed", r.fill.filledAt === iso(tradeAt) && r.closed.at === iso(w.clock.now) && r.closed.reason === null);
    const o = peek(w, held.id);
    check("... keeping what the proof gave, and no claim", o.filledTokensRaw === 1_000_000n && o.filledQuoteRaw === 25_000_000n && o.fillClaimId === null && o.filledPriceUsd === null);
    check("the proof was asked for this order: this account, this asset, this side, after this slide", eq(w.proofs.asked.map(({ how, ref, order }) => ({ how, ref, order })), [{ how: "check", ref: `sig:${sig(1)}`, order: { id: held.id, userId: "ann", assetKind: "launch", chain: "solana", evmChainId: null, cluster: "devnet", address: MEME.address, side: "sell", fillStartedAt: held.began } }]), show(w.proofs.asked));
    check("the history: slid, reported in the browser's words, filled", eq(names(w, held.id), ["placed", "triggered", "claimed", "reported", "filled"]) && eventsOf(w, held.id)[3].detail === "confirmed in the wallet");

    const partner = peek(w, stop);
    check("its linked stop is cancelled, as partner-filled, in the same moment", partner.status === "cancelled" && partner.closeReason === "partner-filled" && partner.closedAt === w.clock.now && eq(names(w, stop), ["placed", "cancelled"]));
    check("limit orders on the same asset, a stop on another asset and another account's stop are exactly as they were", eq([buy, sell, bobStop, other].map((id) => peek(w, id)), untouched));
    check("no bell rings for a fill the owner made, and no price is read", w.store.notifications.length === bells && w.market.reads.length === reads);

    refusedWith("a filled order cannot be cancelled", await w.svc.cancel("ann", held.id), "ALREADY_FILLED");
    refusedWith("... or slid on again", await w.svc.beginFill("ann", held.id), "ALREADY_FILLED");
    const swept = await look(w);
    check("the watcher has nothing more to do with it", swept.scanned === 4 && swept.filled === 0 && peek(w, held.id).status === "filled");
    // A new stop after the fill stands alone: there is no live take profit to link it to.
    const fresh = await place(w, "ann", MEME, "stop-loss", 40);
    check("a stop placed after the fill is linked to nothing", fresh.order.linkId === null && fresh.replacedId === null);
  });

  await scene("the fill: what is said after it", async () => {
    const w = world();
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    w.lands(`sig:${sig(1)}`, soldShare(100));
    const filled = value(await sent(w, "ann", held, sig(1)), "the report");
    const lines = names(w, held.id);
    for (const [what, again] of [
      ["the same report again", () => sent(w, "ann", held, sig(1))],
      ["a report with no id", () => sent(w, "ann", held)],
      ["an id that is not a trade's", () => sent(w, "ann", held, "pending")],
      ["'nothing was sent'", () => nothingSent(w, "ann", held)],
    ] as [string, () => Promise<Result<SpotOrderView>>][]) {
      const r = await again();
      check(`${what} is not an error: the order is shown filled, and nothing is written`, r.ok && eq(r.value, filled) && eq(names(w, held.id), lines), codeOf(r));
    }
    // The owner may have traded twice, and the history is where that shows.
    const other = await sent(w, "ann", held, sig(2));
    check("ANOTHER trade named after the fill: still not an error, still filled by its own", other.ok && eq(other.value, filled));
    check("... and it is written in the order's history", names(w, held.id).length === lines.length + 1 && eq([lastNote(w, held.id)?.type, lastNote(w, held.id)?.detail], ["reported", `after the fill, another trade was reported: sig:${sig(2)}`]), show(lastNote(w, held.id)));
    await sent(w, "ann", held, sig(2));
    check("... once, however often it is said", names(w, held.id).length === lines.length + 1);
    check("bob is told there is no such order, and nothing is written for him", codeOf(await sent(w, "bob", held, sig(4))) === "NOT_FOUND" && names(w, held.id).length === lines.length + 1);
    for (let i = 10; i < 40; i += 1) await sent(w, "ann", held, sig(i));
    check("... and a browser that names a new one every time does not fill the history", names(w, held.id).length <= lines.length + 5, `${names(w, held.id).length - lines.length} lines`);

    // A stock buy is proved under its own record's name, which no browser
    // knows: a signature named later may well be that same buy's.
    const s = world();
    const buy = await sliding(s, "ann", STOCK, "limit-buy", 90);
    s.lands("intent:the-rails-own-record", worth(25), { asset: STOCK, side: "buy" });
    check("(a stock buy, filled by the rail's own record)", value(await sent(s, "ann", buy), "the report").fill.ref === "intent:the-rails-own-record");
    const before = names(s, buy.id).length;
    const named = await sent(s, "ann", buy, sig(5));
    check("... a signature named after it is not called another trade", named.ok && named.value.status === "filled" && names(s, buy.id).length === before);
  });

  await scene("the fill: sent, and the trade failed", async () => {
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    w.proofs.ofRef.set(`sig:${sig(2)}`, { state: "rejected", why: "the trade failed on chain" });
    const r = value(await sent(w, "ann", held, sig(2)), "the report");
    const o = peek(w, held.id);
    check("the order is ready again, told of no trade and warning of nothing", r.status === "triggered" && r.fill.ref === null && flagged(w, r) === null && o.fillClaimId === null && o.fillReportedRef === null && o.fillReportedAt === null);
    check("the history says why, in the proof's words", eq(names(w, held.id), ["placed", "triggered", "claimed", "reported", "released", "released"]) && lastNote(w, held.id)?.detail === "the trade failed on chain");
    check("its stop is still armed", peek(w, stop).status === "open");
    // The trade it named is free to be named again (it proved nothing).
    const again = await slideOn(w, "ann", held.id);
    w.proofs.ofRef.set(`sig:${sig(2)}`, proved(`sig:${sig(2)}`, w.clock.now));
    const second = value(await sent(w, "ann", again, sig(2)), "the second report");
    check("a second slide can be proved", second.status === "filled" && peek(w, held.id).fillAttempts === 2 && peek(w, stop).closeReason === "partner-filled");

    // A trade of this asset DID go through after the slide, and could not be
    // tied to a wallet on the owner's record: it does not prove the order,
    // and the owner is warned before sliding a second time.
    const unlinked = world();
    const u = await sliding(unlinked, "ann", MEME, "stop-loss", 80);
    unlinked.lands(`sig:${sig(3)}`, soldShare(100), { userId: "a wallet nobody linked" });
    const ru = value(await sent(unlinked, "ann", u, sig(3)), "the report");
    check("a trade that went through and cannot be tied to the owner leaves the order ready again, and WARNED", ru.status === "triggered" && flagged(unlinked, ru) === "unconfirmed-attempt" && ru.fill.ref === null);
    check("... the history keeps the proof's own words", lastNote(unlinked, u.id)?.detail === "the trade was not signed by one of this account's wallets");
  });

  await scene("the fill: on Robinhood, one that failed need not be all that the slide has sent", async () => {
    // The wallet's own screen has a Retry there, and gives back the last one's name.
    const failed: EvidenceResult = { state: "rejected", why: "the trade failed on chain" };
    const searches = (w: World) => w.proofs.asked.filter((a) => a.how === "discover").length;
    for (const [kind, level, size] of [["limit-buy", 90, worth(25)], ["limit-sell", 110, soldShare(25)], ["stop-loss", 80, soldShare(100)]] as const) {
      const w = world();
      const s = await sliding(w, "ann", RH, kind, level);
      w.advance(2 * SEC);
      w.lands(`tx:${hash(1)}`, size, { asset: RH, side: kind === "limit-buy" ? "buy" : "sell" });
      w.advance(2 * SEC);
      w.proofs.ofRef.set(`tx:${hash(2)}`, failed);
      const r = value(await sent(w, "ann", s, hash(2)), "the report");
      check(`the one before it went through, and fills the ${kind}`, r.status === "filled" && r.fill.ref === `tx:${hash(1)}`, show([r.status, r.fill.ref]));
    }
    {
      const w = world();
      const s = await sliding(w, "ann", RH, "limit-buy", 90);
      w.proofs.ofRef.set(`tx:${hash(2)}`, failed);
      const r = value(await sent(w, "ann", s, hash(2)), "the report");
      check("where there was no other: ready again after that one look, and warning of nothing", r.status === "triggered" && flagged(w, r) === null && searches(w) === 1 && lastNote(w, s.id)?.detail === "the trade failed on chain", show([r.status, flagged(w, r), searches(w)]));
    }
    for (const [what, met] of [["could not be made", SOURCE_DOWN], ["met one that nobody could tie to its owner", { state: "rejected", why: "by a wallet that is not on this account", traded: true }]] as const) {
      const w = world();
      const s = await sliding(w, "ann", RH, "limit-buy", 90);
      w.proofs.ofRef.set(`tx:${hash(2)}`, failed);
      w.proofs.ofOrder.set(s.id, met);
      const r = value(await sent(w, "ann", s, hash(2)), "the report");
      check(`where that look ${what}: ready again, and WARNED`, r.status === "triggered" && flagged(w, r) === "unconfirmed-attempt", show([r.status, flagged(w, r)]));
    }
    // A node that has not got to where the named one failed need not show the one before it
    // yet. It is asked again, for a minute.
    for (const what of ["the one before it went through", "there was no other", "nobody can say"] as const) {
      const w = world();
      const s = await sliding(w, "ann", RH, "limit-buy", 90);
      if (what === "the one before it went through") w.lands(`tx:${hash(1)}`, worth(25), { asset: RH, side: "buy" });
      w.advance(2 * SEC);
      w.proofs.ofRef.set(`tx:${hash(2)}`, { state: "rejected", why: "the trade failed on chain", block: 41n });
      w.proofs.ofOrder.set(s.id, { state: "unavailable", why: "the node has not got there", unread: true, notReached: true });
      const r = value(await sent(w, "ann", s, hash(2)), "the report");
      const to = w.proofs.asked.find((a) => a.how === "discover")?.order.reaches;
      check(`where that look did not get to where the named one failed, it is in flight still (${what})`, r.status === "filling" && flagged(w, r) === null && to === 41n, show([r.status, flagged(w, r), to]));
      if (what === "nobody can say") {
        w.advance(FILL_SHOWN_WITHIN_MS - SWEEP_EVERY_MS - 1);
        await look(w);
        check("... for a minute", peek(w, s.id).status === "filling" && searches(w) === 2, show([peek(w, s.id).status, searches(w)]));
      } else w.proofs.ofOrder.delete(s.id);
      await look(w);
      const o = peek(w, s.id);
      const right =
        what === "the one before it went through" ? o.status === "filled" && o.fillRef === `tx:${hash(1)}` && o.attention === null
        : o.status === "triggered" && o.fillRef === null && o.attention === (what === "nobody can say" ? "unconfirmed-attempt" : null);
      check(`... and then: ${{ "the one before it went through": "filled by that one", "there was no other": "ready again, and warning of nothing", "nobody can say": "ready again, and WARNED" }[what]}`, right, show([o.status, o.fillRef, o.attention]));
    }
    // The chain takes what it is sent within 12 seconds. What its owner sells by hand later
    // than that is none of the slide's. (The watcher hears only then that the slide's own
    // has failed.)
    for (const [what, later, fills] of [["the one before it, twelve seconds later", 12 * SEC, true], ["a sale by hand after that", FILL_OTHER_WITHIN_MS + SEC, false]] as const) {
      const w = world();
      const s = await sliding(w, "ann", RH, "limit-sell", 110);
      check("(it is named, and not there yet)", value(await sent(w, "ann", s, hash(2)), "the report").status === "filling");
      w.advance(later);
      w.lands(`tx:${hash(3)}`, soldShare(25), { asset: RH });
      w.proofs.ofRef.set(`tx:${hash(2)}`, failed);
      await look(w);
      const o = peek(w, s.id);
      const right = fills ? o.status === "filled" && o.fillRef === `tx:${hash(3)}` : o.status === "triggered" && o.fillRef === null;
      check(`${what}: it ${fills ? "is the slide's" : "fills nothing"}`, right && o.attention === null && searches(w) === 1, show([o.status, o.fillRef, o.attention, searches(w)]));
    }
    {
      // The one it finds is another order's fill.
      const w = world();
      const one = await sliding(w, "ann", RH, "limit-buy", 90);
      w.lands(`tx:${hash(1)}`, worth(25), { asset: RH, side: "buy" });
      check("(a buy, filled)", value(await sent(w, "ann", one, hash(1)), "the report").status === "filled");
      w.market.live(RH, 100);
      const two = await sliding(w, "ann", RH, "limit-buy", 90);
      w.proofs.ofRef.set(`tx:${hash(2)}`, failed);
      w.proofs.ofOrder.set(two.id, proved(`tx:${hash(1)}`, w.clock.now, worth(25)));
      const r = value(await sent(w, "ann", two, hash(2)), "the report");
      check("one that fills another order fills no second", r.status === "triggered" && r.fill.ref === null && flagged(w, r) === null, show([r.status, r.fill.ref, flagged(w, r)]));
    }
    {
      const w = world();
      const s = await sliding(w, "ann", RH, "limit-buy", 90);
      value(await sent(w, "ann", s, hash(2)), "the report");
      w.proofs.ofRef.set(`tx:${hash(2)}`, failed);
      w.advance(FILL_CHECK_EVERY_MS);
      const cut = await w.svc.sweep({ withinMs: SETTLE_ROOM_MS });
      check("a look with no time left for that leaves it to the next", cut.deferred === 1 && peek(w, s.id).status === "filling", show([cut, peek(w, s.id).status]));
      const next = await look(w);
      check("... which looks, and lets go", next.released === 1 && peek(w, s.id).status === "triggered" && peek(w, s.id).attention === null, show([next, peek(w, s.id).status]));
    }
    {
      // On Solana what a wallet sends again is the same one.
      const w = world();
      const s = await sliding(w, "ann", MEME, "limit-buy", 90);
      w.proofs.ofRef.set(`sig:${sig(2)}`, failed);
      const r = value(await sent(w, "ann", s, sig(2)), "the report");
      check("on Solana it is, and nothing else is looked for", r.status === "triggered" && flagged(w, r) === null && searches(w) === 0, show([r.status, flagged(w, r), searches(w)]));
    }
  });

  await scene("the fill: sent, and the chain cannot show the trade", async () => {
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    w.advance(2 * MIN);
    const r = value(await sent(w, "ann", held, sig(3)), "the report");
    const saidAt = w.clock.now;
    check("the order stays filling: a trade is reported, and none has proved it", r.status === "filling" && r.fill.reported === true && r.fill.ref === null && peek(w, held.id).fillReportedRef === `sig:${sig(3)}` && peek(w, held.id).fillClaimId === held.claimId);
    refusedWith("it still cannot be cancelled", await w.svc.cancel("ann", held.id), "FILL_IN_PROGRESS");

    const asked = w.proofs.asked.length;
    for (let i = 0; i < 3; i += 1) await look(w);
    check("a trade that was NAMED is looked up at every look", eq(w.proofs.asked.slice(asked).map((a) => [a.how, a.ref]), Array.from({ length: 3 }, () => ["check", `sig:${sig(3)}`])));
    w.advance(FILL_CHECK_EVERY_MS - 1);
    await w.svc.check("ann", MEME);
    const sooner = w.proofs.asked.length;
    w.advance(1);
    await w.svc.check("ann", MEME);
    check("... though never sooner than ten seconds after the last time, whoever asks", sooner === asked + 3 && w.proofs.asked.length === asked + 4);

    // A launch's trade that has not shown by the time one without a name would be
    // let go has not landed: its deadline, or its blockhash, is long past. (It
    // was waited for ten minutes, and a stop whose sale a busy chain had dropped
    // could not be slid on again in a fall.) A stock buy's own record may hear of
    // its transaction much later than its browser did.
    check("a launch's named trade is waited for as one without a name is: three and a half minutes", FILL_EVIDENCE_WINDOW_MS.launch === 210 * SEC && FILL_EVIDENCE_WINDOW_MS.launch === FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS && FILL_EVIDENCE_WINDOW_MS.stock === 10 * MIN);
    for (const [asset, kind, window] of [
      [MEME, "take-profit", FILL_EVIDENCE_WINDOW_MS.launch],
      [STOCK, "limit-buy", FILL_EVIDENCE_WINDOW_MS.stock],
    ] as const) {
      for (const [what, at, status] of [
        ["its time runs from what the browser said, not from the slide", (began: number) => began + window + 1, "filling"],
        ["exactly at its end it is still filling", (_: number, said: number) => said + window, "filling"],
        ["one millisecond after, it is let go", (_: number, said: number) => said + window + 1, "triggered"],
      ] as [string, (began: number, said: number) => number, OrderStatus][]) {
        const x = world();
        const y = await sliding(x, "ann", asset, kind);
        x.advance(2 * MIN);
        value(await sent(x, "ann", y, sig(3)), "the report");
        x.clock.now = at(y.began, x.clock.now);
        const u = await x.svc.sweep();
        check(`${asset === STOCK ? "a stock buy" : "a launch"}: ${what}`, peek(x, y.id).status === status && u.released === (status === "triggered" ? 1 : 0), show(u));
      }
    }
    w.clock.now = saidAt + FILL_EVIDENCE_WINDOW_MS.launch + 1;
    const t = await w.svc.sweep();
    const o = peek(w, held.id);
    check("let go: ready again, and its owner warned", t.released === 1 && o.status === "triggered" && o.attention === "unconfirmed-attempt" && o.fillReportedRef === null && o.fillClaimId === null, show(t));
    check("the history says the trade was never found", lastNote(w, held.id)?.detail === "the reported trade was never found");
    check("the server keeps that in mind, and says nothing of it to the owner", flagged(w, held) === "unconfirmed-attempt" && !JSON.stringify(value(await w.svc.get("ann", held.id), "the order")).includes("unconfirmed-attempt"));
    check("its stop was never cancelled", peek(w, stop).status === "open");
    // The owner slides again, warned; the warning goes with the new slide.
    const again = await slideOn(w, "ann", held.id);
    check("a new slide starts with a clean sheet: the server has just looked for the last one's trade", peek(w, held.id).attention === null);
    w.lands(`sig:${sig(4)}`, soldShare(100));
    const done = value(await sent(w, "ann", again, sig(4)), "the second report");
    check("... and is proved by its own", done.status === "filled" && done.fill.ref === `sig:${sig(4)}` && flagged(w, done) === null);

    // The other way: the trade shows up while the order is still waiting on it.
    const late = world();
    const lateStop = (await place(late, "ann", MEME, "stop-loss", 50)).order.id;
    const waitingOn = await sliding(late, "ann", MEME, "take-profit", 110);
    value(await sent(late, "ann", waitingOn, sig(6)), "the report");
    await look(late);
    late.lands(`sig:${sig(6)}`, soldShare(100));
    late.market.live(MEME, 112);
    const found = await look(late);
    const filled = peek(late, waitingOn.id);
    check("a trade that shows up while the order waits on it is found by the watcher's next look", found.filled === 1 && filled.status === "filled" && filled.fillRef === `sig:${sig(6)}`, show(found));
    check("... which notes what the asset traded at when the proof was found", filled.filledPriceUsd === 112);
    check("... and cancels its stop", peek(late, lateStop).closeReason === "partner-filled");
  });

  await scene("the fill: sent, and the proof cannot even be looked for", async () => {
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    w.proofs.down = true;
    const saidAt = w.clock.now;
    const r = value(await sent(w, "ann", held, sig(4)), "the report");
    check("the order stays filling", r.status === "filling");

    w.clock.now = saidAt + FILL_EVIDENCE_WINDOW_MS.launch + 1;
    const early = await w.svc.sweep();
    check("past the window in which a missing trade is given up on, it is NOT let go: nothing was concluded", early.released === 0 && early.failed === 0 && peek(w, held.id).status === "filling");
    for (const [what, after, status] of [
      ["an hour of that, and it is still filling: the answer is there once the source is back", FILL_UNKNOWN_CAP_MS + 1, "filling"],
      ["exactly at six hours, the same", FILL_LONGEST_MS, "filling"],
      ["one millisecond after, it ends as unconfirmed", FILL_LONGEST_MS + 1, "failed"],
    ] as const) {
      const x = world();
      const y = await sliding(x, "ann", MEME, "take-profit", 110);
      x.proofs.down = true;
      value(await sent(x, "ann", y, sig(4)), "the report");
      x.advance(after);
      const u = await x.svc.sweep();
      check(what, peek(x, y.id).status === status && u.released === 0 && u.failed === (status === "failed" ? 1 : 0), show(u));
    }
    const bells = bellsOf(w, held.id).length;
    w.clock.now = saidAt + FILL_LONGEST_MS + 1;
    const t = await w.svc.sweep();
    const o = peek(w, held.id);
    check("six hours of that, and it is given up on", t.failed === 1 && t.released === 0 && o.status === "failed" && o.closeReason === "unconfirmed" && o.closedAt === w.clock.now, show(t));
    check("... with the trade it was told of on its record, proved by none, holding no claim", o.fillReportedRef === `sig:${sig(4)}` && o.fillRef === null && o.fillClaimId === null && eq(names(w, held.id), ["placed", "triggered", "claimed", "reported", "failed"]));
    check("its owner is told: a bell row, and the live nudge", bellsOf(w, held.id).length === bells + 1 && w.bell.rung[w.bell.rung.length - 1].notificationId === bellsOf(w, held.id)[bells].id);
    const partner = peek(w, stop);
    check("its stop is NOT cancelled: nothing proved the take profit sold", partner.status === "open" && partner.closedAt === null);
    const view = value(await w.svc.get("ann", held.id), "the order");
    check("the owner is shown why it ended, and no trade is claimed for it", view.status === "failed" && view.closed.reason === "unconfirmed" && view.fill.ref === null && view.fill.reported === false);
    refusedWith("it cannot be cancelled", await w.svc.cancel("ann", held.id), "CLOSED");
    refusedWith("... slid on", await w.svc.beginFill("ann", held.id), "CLOSED");
    refusedWith("... or reported against", await nothingSent(w, "ann", held), "CLAIM_MISMATCH");
    const after = await w.svc.sweep();
    check("the watcher leaves it, and still watches its stop", after.scanned === 1 && peek(w, held.id).status === "failed");

    // The source comes back before that: the usual answers apply again.
    const back = world();
    const again = await sliding(back, "ann", MEME, "take-profit", 110);
    back.proofs.down = true;
    value(await sent(back, "ann", again, sig(8)), "the report");
    back.advance(30 * MIN);
    await back.svc.sweep();
    back.proofs.down = false;
    const told = await searchLook(back);
    check("when the source answers again and has no such trade, long past the window, the order is let go with its warning", told.released === 1 && peek(back, again.id).status === "triggered" && peek(back, again.id).attention === "unconfirmed-attempt");
  });

  await scene("the fill: the browser never reports", async () => {
    // The server looks for the trade itself, about twice a minute. What waits
    // is only letting go: a prompt approved in the last second its browser has
    // still makes a trade, which has to land, and to be shown.
    check("a silent slide is waited for as long as its browser may speak, its trade land, and be shown", (["launch", "stock"] as const).every((k) => SILENT[k] === FILL_CLAIM_TTL_MS + FILL_LANDING_MS[k] + FILL_SHOWN_WITHIN_MS));
    const none = world();
    const held = await sliding(none, "ann", MEME, "stop-loss", 80);
    const standing = unstamped(peek(none, held.id));
    const paced: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      await look(none);
      paced.push(none.proofs.asked.length);
    }
    check("with no trade named the server searches at every other look, not at every one", eq(paced, [0, 1, 1, 2, 2, 3, 3, 4]), show(paced));
    for (let i = 0; i < 6; i += 1) {
      none.advance(10 * SEC);
      await none.svc.check("ann", MEME);
    }
    check("... and a page that asks every ten seconds does not make it search more often", none.proofs.asked.length === 6, String(none.proofs.asked.length));
    check("each search is for a sale of this asset by this account after this slide", none.proofs.asked.every((a) => a.how === "discover" && a.order.id === held.id && a.order.fillStartedAt === held.began && a.order.side === "sell" && a.order.userId === "ann"));
    check("having found nothing, none of them changed the order", eq(unstamped(peek(none, held.id)), standing));

    for (const [what, after, status] of [
      ["when the browser's time is up it is still filling", FILL_CLAIM_TTL_MS + 1, "filling"],
      ["... and to the last moment its trade can turn up", SILENT.launch, "filling"],
      ["one millisecond after, having found nothing again, it is let go", SILENT.launch + 1, "triggered"],
    ] as const) {
      const w = world();
      const s = await sliding(w, "ann", MEME, "stop-loss", 80);
      w.clock.now = s.began + after;
      const t = await w.svc.sweep();
      check(what, peek(w, s.id).status === status && t.released === (status === "triggered" ? 1 : 0), show(t));
      if (status === "triggered") {
        const o = peek(w, s.id);
        check("... ready again, its owner warned; its slide was over when its browser's time was", o.attention === "unconfirmed-attempt" && o.fillClaimId === null && o.fillEndedAt === s.began + FILL_CLAIM_TTL_MS);
        check("... and the history says so", lastNote(w, s.id)?.detail === "the slide ended with nothing reported and no trade found");
      }
    }

    // A trade found: at the next search, not minutes later.
    const found = world();
    const other = (await place(found, "ann", STOCK, "limit-buy", 40)).order.id;
    const buy = await sliding(found, "ann", STOCK, "limit-buy", 90);
    await searchLook(found);
    check("(a first search finds nothing yet: still filling)", peek(found, buy.id).status === "filling");
    const at = found.lands("intent:cmb1x2y3z0000abcd", worth(25), { asset: STOCK, side: "buy" });
    found.market.live(STOCK, 89.5);
    const f = await searchLook(found);
    const filled = peek(found, buy.id);
    check(
      "a stock buy the server finds by its own record is filled at the next search, long before the browser's time is up",
      f.filled === 1 && filled.status === "filled" && filled.fillRef === "intent:cmb1x2y3z0000abcd" && filled.filledAt === at && found.clock.now - buy.began < FILL_CLAIM_TTL_MS,
      show(f)
    );
    check("... noting what the stock traded at when the proof was found", filled.filledPriceUsd === 89.5);
    check("... asked for as a buy of this stock by this account, on no network of its own", eq({ ...found.proofs.asked[0].order, notAfter: null }, { id: buy.id, userId: "ann", assetKind: "stock", chain: "solana", evmChainId: null, cluster: null, address: STOCK.address, side: "buy", fillStartedAt: buy.began, reaches: undefined, notAfter: null }));
    check("another limit order on the stock is untouched", peek(found, other).status === "open");

    // The source cannot be read: never let go on that, whatever the time.
    for (const [what, after, status] of [
      ["a source that is down is not taken as 'no trade' when the slide's time is up", SILENT.launch + 1, "filling"],
      ["... nor past ten minutes", 10 * MIN + 1, "filling"],
      ["... nor past the hour", FILL_UNKNOWN_CAP_MS + 1, "filling"],
      ["... nor at six hours", FILL_LONGEST_MS, "filling"],
      ["... past which the order ends as unconfirmed, and is not offered again", FILL_LONGEST_MS + 1, "failed"],
    ] as const) {
      const w = world();
      const s = await sliding(w, "ann", MEME, "stop-loss", 80);
      w.proofs.down = true;
      w.clock.now = s.began + after;
      const t = await w.svc.sweep();
      check(what, peek(w, s.id).status === status && t.released === 0 && t.failed === (status === "failed" ? 1 : 0) && bellsOf(w, s.id).length === (status === "failed" ? 2 : 1), show(t));
    }

    // A source that breaks outright, against its own promise, is one that
    // could not be read. (For a trade that was NAMED it is that look's error.)
    const broken = world();
    const silent = await sliding(broken, "ann", MEME, "stop-loss", 80);
    const named = await sliding(broken, "bob", GRAD, "stop-loss", 80);
    value(await sent(broken, "bob", named, sig(1)), "bob's report");
    const before = [unstamped(peek(broken, silent.id)), unstamped(peek(broken, named.id))];
    broken.proofs.broken = true;
    broken.clock.now = silent.began + SILENT.launch + 5 * MIN;
    const eb = await broken.svc.sweep();
    check("a source that breaks concludes nothing and changes nothing, however long it has been", eb.released === 0 && eb.failed === 0 && eb.errors === 1 && eb.trouble === "the proof's source broke" && eq([unstamped(peek(broken, silent.id)), unstamped(peek(broken, named.id))], before), show(eb));

    // The search finds only a trade that is not this slide's.
    const wrong = world();
    const notMine = await sliding(wrong, "ann", MEME, "stop-loss", 80);
    wrong.proofs.ofOrder.set(notMine.id, { state: "rejected", why: "an older trade" });
    wrong.clock.now = notMine.began + SILENT.launch + 1;
    check("a search that finds only a trade that is not this slide's lets the order go with its warning once the time is up", (await wrong.svc.sweep()).released === 1 && peek(wrong, notMine.id).attention === "unconfirmed-attempt");
  });

  await scene("the fill: sent, with no id to give", async () => {
    const w = world();
    const held = await sliding(w, "ann", STOCK, "limit-buy", 90);
    const r = value(await sent(w, "ann", held), "the report");
    check("the order stays filling, and the server has already looked once", r.status === "filling" && r.fill.reported === true && r.fill.ref === null && eq(w.proofs.asked.map((a) => a.how), ["discover"]));
    check("the history says something was sent", eq(names(w, held.id), ["placed", "triggered", "claimed", "reported"]) && lastNote(w, held.id)?.detail === "sent, no id given");
    w.lands("intent:working-order-0001", worth(25), { asset: STOCK, side: "buy" });
    const t = await searchLook(w);
    check("the watcher's next search finds it once the buy has settled", t.filled === 1 && peek(w, held.id).fillRef === "intent:working-order-0001", show(t));

    // Found at once.
    const at = world();
    const now = await sliding(at, "ann", STOCK, "limit-buy", 90);
    at.lands("intent:settled-already-01", worth(25), { asset: STOCK, side: "buy" });
    const done = value(await sent(at, "ann", now, "   "), "the report");
    check("a buy that has already settled fills the order in the same breath", done.status === "filled" && done.fill.ref === "intent:settled-already-01");
    // Never found: the browser SAID it went out, and could not say which. It
    // is waited for while it can still land, and a minute more for a node that
    // is behind. Longer would find nothing: a trade made later is not the
    // slide's. (Not a word said: see above.)
    for (const [asset, kind, over] of [
      [STOCK, "limit-buy", {}],
      [MEME, "limit-buy", {}],
      [MEME, "stop-loss", { sizePct: 50 }],
      [RH, "limit-sell", { sizePct: 25 }],
    ] as [OrderAsset, OrderKind, Record<string, unknown>][]) {
      const line = (asset === STOCK ? 75 : 210) * SEC;
      for (const [when, late] of [["at the end of that it is still filling", 0], ["a millisecond later it is let go, with its warning", 1]] as const) {
        const never = world();
        const lost = await sliding(never, "ann", asset, kind, undefined, over);
        never.advance(20 * SEC);
        value(await sent(never, "ann", lost), "the report");
        const rung = bellsOf(never, lost.id).length;
        never.advance(line + late);
        const gave = await never.svc.sweep();
        const o = peek(never, lost.id);
        check(
          `a ${kind} ${asset === STOCK ? "of a stock " : ""}said to be sent, with no name, and never found: ${line / SEC} s after it was said, ${when}`,
          late
            ? gave.released === 1 && o.status === "triggered" && o.attention === "unconfirmed-attempt" && o.fillEndedAt === lost.began + 20 * SEC && bellsOf(never, lost.id).length === rung + 1 && lastNote(never, lost.id)?.detail === "a trade was reported and never found"
            : gave.released === 0 && o.status === "filling",
          `${o.status}, ${show(gave)}`
        );
      }
    }
    // A stock buy that is on its way is not "never found", however slow.
    const slow = world();
    const wait = await sliding(slow, "ann", STOCK, "limit-buy", 90);
    slow.lands("intent:slow-to-settle", worth(25), { asset: STOCK, side: "buy", at: wait.began + 3 * SEC, seenAt: wait.began + 20 * MIN });
    slow.advance(10 * SEC);
    value(await sent(slow, "ann", wait), "the report");
    await watchFor(slow, 15 * MIN);
    check("a stock buy that is still on its way is waited for past all that", peek(slow, wait.id).status === "filling", peek(slow, wait.id).status);
    await watchFor(slow, 6 * MIN);
    check("... and fills the order once it has settled", peek(slow, wait.id).fillRef === "intent:slow-to-settle", peek(slow, wait.id).status);
  });

  await scene("the fill: one trade proves one order", async () => {
    const w = world();
    const { first, second } = await twoReady(w);
    const a = await slideOn(w, "ann", first);
    w.lands(`sig:${sig(1)}`, soldShare(25));
    value(await sent(w, "ann", a, sig(1)), "the first report");
    const b = await slideOn(w, "ann", second);
    const again = value(await sent(w, "ann", b, sig(1)), "the second report");
    check("the same trade reported for a second order does not fill it: ready again, and what its own slide did is not known", again.status === "triggered" && again.fill.ref === null && flagged(w, again) === "unconfirmed-attempt");
    check("... its history says whose the trade is", lastNote(w, second)?.detail === "the reported trade already fills another order");
    check("the first order is still the one it proves", peek(w, first).status === "filled" && peek(w, first).fillRef === `sig:${sig(1)}`);
    // Found by the server instead of named, the answer is the same.
    const c = await slideOn(w, "ann", second);
    check("(the look before the next slide finds no trade of its own: that is settled)", peek(w, second).attention === null);
    w.proofs.ofOrder.set(second, proved(`sig:${sig(1)}`, w.clock.now, soldShare(25)));
    const clean = value(await nothingSent(w, "ann", c), "the third report");
    check("a landed trade the server finds, that already fills another order, does not fill this one either", clean.status === "triggered" && flagged(w, clean) === null && peek(w, second).fillRef === null);
    // With a trade of its own, the second fills.
    w.proofs.ofOrder.delete(second);
    const d = await slideOn(w, "ann", second);
    w.lands(`sig:${sig(2)}`, soldShare(25));
    const done = value(await sent(w, "ann", d, sig(2)), "the last report");
    check("with a trade of its own the second order fills", done.status === "filled" && done.fill.ref === `sig:${sig(2)}`);

    // Told to two orders before anything proved it: it fills one of them.
    const both = world();
    const pair = await twoReady(both);
    const x = await slideOn(both, "ann", pair.first);
    const y = await slideOn(both, "ann", pair.second);
    value(await sent(both, "ann", x, sig(7)), "the first report");
    value(await sent(both, "ann", y, sig(7)), "the second report");
    check("a trade nothing has proved yet can be told to two orders", [pair.first, pair.second].every((id) => peek(both, id).fillReportedRef === `sig:${sig(7)}` && peek(both, id).status === "filling"));
    both.lands(`sig:${sig(7)}`, soldShare(25));
    const proving = await look(both);
    const ends = [pair.first, pair.second].map((id) => peek(both, id));
    check("when it is proved it fills one, and the other is let go", proving.filled === 1 && proving.released === 1 && proving.errors === 0 && ends.filter((o) => o.fillRef === `sig:${sig(7)}`).length === 1 && ends.filter((o) => o.status === "triggered" && o.fillRef === null).length === 1, show(proving));
  });

  await scene("the fill: the watcher leaves a fill in flight alone", async () => {
    const w = world();
    const held = await sliding(w, "ann", MEME, "stop-loss", 80);
    const standing = peek(w, held.id);
    w.market.live(MEME, 500);
    const t = await look(w);
    check("a price far back past the band does not send a filling order anywhere", t.rearmed === 0 && t.priced === 0 && eq(peek(w, held.id), standing), show(t));
    w.market.none(MEME);
    const blind = await look(w);
    check("... nor does a look with no price", blind.blind === 0 && blind.released === 0 && eq(unstamped(peek(w, held.id)), unstamped(standing)));
  });
}

async function waitingRules() {
  await scene("the fill: only news is kept", async () => {
    // A browser that says the same thing again (a retry, a reload) must not
    // start the waiting over or send the server searching: a slide could
    // otherwise be held for as long as somebody kept talking.
    const w = world();
    const held = await sliding(w, "ann", STOCK, "limit-buy", 90);
    value(await sent(w, "ann", held), "the report");
    const saidAt = w.clock.now;
    w.advance(MIN);
    const same = async (what: string, txId?: string) => {
      const standing = peek(w, held.id);
      const before = [w.store.events.length, w.store.notifications.length];
      const looks = w.proofs.asked.length;
      const answers = [await sent(w, "ann", held, txId), await sent(w, "ann", held, txId, "in other words")];
      check(`${what}, said again: answered with the order, and nothing is changed or written`, answers.every((r) => r.ok && r.value.status === "filling") && eq(unstamped(peek(w, held.id)), unstamped(standing)) && eq([w.store.events.length, w.store.notifications.length], before));
      // A name is looked up each time it is said: the browser says it as the
      // trade goes out, and again once the network has confirmed it. Never a
      // search.
      const asked = w.proofs.asked.slice(looks);
      check(`... and ${txId ? "that trade is looked up, and nothing else" : "nothing is looked for"}`, asked.length === (txId ? 2 : 0) && asked.every((a) => a.how === "check" && a.ref === `sig:${txId}`), show(asked.map((a) => [a.how, a.ref])));
    };
    await same("'sent', with no name");
    check("(the waiting still runs from the first time it was said)", peek(w, held.id).fillReportedAt === saidAt);
    const asked = w.proofs.asked.length;
    value(await sent(w, "ann", held, sig(1)), "the name");
    check("a NAME given later is news: kept, looked up at once, and the waiting runs from it", peek(w, held.id).fillReportedRef === `sig:${sig(1)}` && peek(w, held.id).fillReportedAt === w.clock.now && eq(w.proofs.asked.slice(asked).map((a) => a.how), ["check"]));
    w.advance(MIN);
    await same("that name", sig(1));
    await same("'sent', with no name, after a name was given");
    check("(the name is still there)", peek(w, held.id).fillReportedRef === `sig:${sig(1)}`);
    value(await sent(w, "ann", held, sig(2)), "another name");
    check("another name is news again", peek(w, held.id).fillReportedRef === `sig:${sig(2)}` && peek(w, held.id).fillReportedAt === w.clock.now);
  });

  await scene("the fill: named as it goes out, and proved when it is said again", async () => {
    // The browser says a trade's name the moment the network has it. A second
    // later it is confirmed, and the browser says it once more: the owner reads
    // "filled" then, and not with the watcher's next look.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.advance(1_500);
    w.lands(`sig:${sig(3)}`, soldShare(100), { at: w.clock.now + 900, seenAt: w.clock.now + 900 });
    const first = value(await sent(w, "ann", s, sig(3)), "the name, as it goes out");
    check("there is nothing to find yet: the slide goes on, under that name", first.status === "filling" && first.fill.reported && peek(w, s.id).fillReportedRef === `sig:${sig(3)}`);
    w.advance(1_200);
    const second = value(await sent(w, "ann", s, sig(3)), "the same name, confirmed");
    check("said again a second later, it is found, and the order is filled in that answer", second.status === "filled" && second.fill.ref === `sig:${sig(3)}`, second.status);
  });

  await scene("the slide: only from a wallet that is on the account", async () => {
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    const standing = peek(w, id);
    const before = [w.store.events.length, w.proofs.asked.length];
    w.proofs.askedWallets.length = 0;
    w.proofs.strangers.add("Stranger");
    const token = "a-browser-slide-token-0001";
    const no = await w.svc.beginFill("ann", id, { claimId: token, wallet: "Stranger" });
    refusedWith("a slide from a wallet that is not on the account's record is refused by name", no, "WALLET_NOT_LINKED");
    check("... before anything is looked for or written", eq(peek(w, id), standing) && eq([w.store.events.length, w.proofs.asked.length], before));
    for (const wallet of [undefined, null, "", "  ", 7]) {
      const asked = w.proofs.askedWallets.length;
      const r = await w.svc.beginFill("ann", id, { claimId: token, wallet });
      check(`a slide that names none (${show(wallet) ?? "nothing said"}) is not asked about, and goes on`, r.ok && w.proofs.askedWallets.length === asked, codeOf(r));
      value(await w.svc.reportFill("ann", id, { claimId: token, outcome: "nothing-sent" }), "let go");
    }
    const yes = await w.svc.beginFill("ann", id, { claimId: token, wallet: ` ${WALLET_1} ` });
    check("one from the wallet it is for goes on", yes.ok && eq(w.proofs.askedWallets, ["Stranger", WALLET_1]), show([codeOf(yes), w.proofs.askedWallets]));
    // The same slide asked for again is answered, whatever the record says by now.
    w.proofs.strangers.add(WALLET_1);
    const again = await w.svc.beginFill("ann", id, { claimId: token, wallet: WALLET_1 });
    check("the same slide, asked for again, is answered as it was", again.ok && again.value.claimId === token, codeOf(again));
    const other = await w.svc.beginFill("bob", id, { wallet: "Stranger" });
    refusedWith("another account learns nothing by it", other, "NOT_FOUND");
  });

  await scene("the fill: nothing holds a slide for ever", async () => {
    // A new name every nine minutes is news every time.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    for (let i = 1; i < 60 && peek(w, s.id).status === "filling"; i += 1) {
      w.advance(9 * MIN);
      await sent(w, "ann", s, sig(i));
      await w.svc.sweep();
    }
    const held = w.clock.now - s.began;
    check("a slide given a new trade's name every nine minutes is let go once six hours have passed", peek(w, s.id).status === "triggered" && held > FILL_LONGEST_MS && held <= FILL_LONGEST_MS + 10 * MIN, `${held / MIN} minutes`);

    for (const [what, after, down, status] of [
      ["exactly six hours after the slide, with a name given a minute ago: still filling", FILL_LONGEST_MS, false, "filling"],
      ["a millisecond later: let go", FILL_LONGEST_MS + 1, false, "triggered"],
      ["... or, with a source that cannot be read, ended as unconfirmed", FILL_LONGEST_MS + 1, true, "failed"],
    ] as const) {
      const x = world();
      const y = await sliding(x, "ann", MEME, "stop-loss", 80);
      x.proofs.down = down;
      x.clock.now = y.began + after - MIN;
      value(await sent(x, "ann", y, sig(1)), "the report");
      x.clock.now = y.began + after;
      await x.svc.sweep();
      check(what, peek(x, y.id).status === status, peek(x, y.id).status);
    }
  });

  await scene("the fill: a slide the SERVER lets go of rings", async () => {
    // Its owner slid, may have closed the app since, and may believe the
    // order filled. One their own browser reports as over has them looking.
    const w = world();
    const s = await letGo(w, "ann", MEME, "stop-loss", 80);
    check("let go because nobody ever reported: a second bell row, and its nudge", bellsOf(w, s.id).length === 2 && eq(w.bell.rung.map((r) => r.notificationId), bellsOf(w, s.id).map((n) => n.id)) && eventsOf(w, s.id).find((e) => e.move === "release")?.notificationId === bellsOf(w, s.id)[1].id);

    const refuted = world();
    const r = await sliding(refuted, "ann", MEME, "stop-loss", 80);
    refuted.proofs.ofRef.set(`sig:${sig(1)}`, { state: "rejected", why: "the trade failed on chain" });
    value(await sent(refuted, "ann", r, sig(1)), "the report");
    check("let go because the trade it named failed: the same", peek(refuted, r.id).status === "triggered" && bellsOf(refuted, r.id).length === 2 && refuted.bell.rung.length === 2);

    const quiet = world();
    const q = await sliding(quiet, "ann", MEME, "stop-loss", 80);
    value(await nothingSent(quiet, "ann", q), "the report");
    check("'nothing was sent', from their own browser, does not ring", peek(quiet, q.id).status === "triggered" && bellsOf(quiet, q.id).length === 1 && quiet.bell.rung.length === 1);

    // Let go, and closed at once because its partner filled: there is nothing
    // for the owner to slide on, and no live nudge says there is.
    const pair = world();
    const { sl } = await bothSlidTakeProfitFilled(pair);
    const nudges = pair.bell.rung.length;
    const rows = bellsOf(pair, sl).length;
    pair.clock.now = slideBegan(pair, sl) + SILENT.launch + 1;
    await pair.svc.sweep();
    check("one that is closed at once, because its partner filled meanwhile, rings nothing", peek(pair, sl).status === "cancelled" && pair.bell.rung.length === nudges && bellsOf(pair, sl).length === rows);
  });

  await scene("audit: the bell of a slide let go does not silence the next one", async () => {
    // The release's bell was counted as the order's last ring. The price was
    // back over the stop, so the order went back to waiting; and the real fall
    // that followed, 45 seconds after that bell, was inside its quiet minute:
    // ready with no bell, then or ever.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.market.live(MEME, 85);
    w.clock.now = s.began + SILENT.launch + 1;
    await w.svc.sweep();
    await look(w);
    check("(let go with the price back over the stop, and then waiting again)", peek(w, s.id).status === "open");
    w.market.live(MEME, 70);
    await look(w);
    await look(w);
    const last = eventsOf(w, s.id).pop();
    check("(the real fall, 45 seconds after that bell: ready)", peek(w, s.id).status === "triggered" && last?.move === "trigger");
    check("the bell rings for it", last?.notificationId !== null, "ready again on a real fall, with no bell row for it");
  });

  await scene("the fill: how many slides one account may have in flight", async () => {
    const w = world();
    const ids: string[] = [];
    for (let i = 0; i <= MAX_SLIDES_IN_FLIGHT; i += 1) ids.push((await place(w, "ann", i % 2 ? GRAD : MEME, "limit-buy", 90 - i)).order.id);
    const bobs = (await place(w, "bob", MEME, "limit-buy", 90)).order.id;
    w.market.live(MEME, 80);
    w.market.live(GRAD, 80);
    await look(w);
    await look(w);
    const slides: Slide[] = [];
    for (const id of ids.slice(0, MAX_SLIDES_IN_FLIGHT)) slides.push(await slideOn(w, "ann", id));
    const one = ids[MAX_SLIDES_IN_FLIGHT];
    refusedWith(`${MAX_SLIDES_IN_FLIGHT} in flight, on whatever tokens: one more is refused, and says why`, await w.svc.beginFill("ann", one), "BUSY", SLIDE_TOO_MANY);
    check("... having claimed nothing", peek(w, one).status === "triggered" && peek(w, one).fillAttempts === 0);
    check("another account slides as ever", (await w.svc.beginFill("bob", bobs)).ok);
    value(await nothingSent(w, "ann", slides[0]), "one ends");
    check("once one has ended, there is room", (await w.svc.beginFill("ann", one)).ok);
  });

  await scene("the fill: how often one account may be searched for", async () => {
    // One search reads the owner's recent trades from the chain, a dozen
    // calls: one account must not spend everybody's share. Past its own, the
    // answer is "could not be read", which concludes nothing.
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    const bobs = await ready(w, "bob", GRAD, "stop-loss", 80);
    let slide = await slideOn(w, "ann", id);
    // Each turn searches twice: at the report, and before the next slide.
    for (let i = 0; i < SEARCHES_PER_MINUTE / 2; i += 1) {
      w.advance(SEC);
      value(await nothingSent(w, "ann", slide), "the report");
      slide = await slideOn(w, "ann", id);
    }
    check(`${SEARCHES_PER_MINUTE} searches for one account inside a minute are made`, w.proofs.asked.length === SEARCHES_PER_MINUTE, String(w.proofs.asked.length));
    const r = value(await nothingSent(w, "ann", slide), "the report");
    check("... and the next is not: nobody looked, so the order is ready again WITH its warning", w.proofs.asked.length === SEARCHES_PER_MINUTE && r.status === "triggered" && flagged(w, r) === "unconfirmed-attempt", `${w.proofs.asked.length} searches, attention ${flagged(w, r)}`);
    refusedWith("... and its next slide waits", await w.svc.beginFill("ann", id), "BUSY", SLIDE_CHECKING);
    value(await nothingSent(w, "bob", await slideOn(w, "bob", bobs)), "bob's report");
    check("another account is still searched for", w.proofs.asked[w.proofs.asked.length - 1].order.userId === "bob" && peek(w, bobs).attention === null);
    w.advance(MIN);
    check("a minute later it is searched for again, and the slide goes through", (await w.svc.beginFill("ann", id)).ok && w.proofs.asked[w.proofs.asked.length - 1].order.userId === "ann");
  });

  await scene("audit: a slide waits when its account's searches are used up", async () => {
    // Our own limit answered as a broken source does, and a source that is
    // down holds nobody up: so the slide went through with nobody having
    // looked for the last one's trade, on top of it.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
    w.advance(20 * SEC);
    const over = value(await nothingSent(w, "ann", s, "Transaction was not confirmed in 30 seconds"), "the report");
    check("(looked for once, not there: ready again, with no warning)", over.status === "triggered" && flagged(w, over) === null && w.proofs.asked.length === 1);
    w.market.live(MEME, 80.4);
    const taps: string[] = [];
    for (let i = 1; i < SEARCHES_PER_MINUTE; i += 1) {
      w.advance((50 * SEC) / SEARCHES_PER_MINUTE);
      taps.push(codeOf(await w.svc.beginFill("ann", s.id)));
    }
    check("(slides with the price a hair off its level: each looked first, and each was refused for the price)", taps.every((c) => c === "LEVEL_NOT_REACHED") && w.proofs.asked.length === SEARCHES_PER_MINUTE);
    w.lands(`sig:${sig(1)}`, soldShare(50));
    w.advance(5 * SEC);
    w.market.live(MEME, 79.9);
    refusedWith("the trade is on the chain, the price is at the level, and nobody may look for a minute: the slide waits", await w.svc.beginFill("ann", s.id), "BUSY", SLIDE_CHECKING);
    check("... nobody looked, and no second slide was made", w.proofs.asked.length === SEARCHES_PER_MINUTE && peek(w, s.id).status === "triggered" && peek(w, s.id).fillAttempts === 1);
    w.advance(MIN);
    refusedWith("a minute later it is looked for and found: the order is filled by it", await w.svc.beginFill("ann", s.id), "ALREADY_FILLED");
    check("... once", peek(w, s.id).status === "filled" && peek(w, s.id).fillRef === `sig:${sig(1)}` && peek(w, s.id).fillAttempts === 1);

    // However long ago that slide was. Half an hour on, a sell waits no more
    // for what cannot be told; this can be told within a minute.
    const long = world();
    const spare = await ready(long, "ann", GRAD, "limit-buy", 90);
    const old = await sliding(long, "ann", MEME, "limit-sell", 110, { sizePct: 40 });
    long.advance(3 * SEC);
    long.lands(`sig:${sig(2)}`, soldShare(40));
    long.proofs.down = true;
    value(await nothingSent(long, "ann", old), "the report");
    await watchFor(long, 35 * MIN);
    long.proofs.down = false;
    await spendSearches(long, spare);
    refusedWith("a sell whose last slide was thirty-five minutes ago waits for it all the same", await long.svc.beginFill("ann", old.id), "BUSY", SLIDE_CHECKING);
    check("... and no second sale is made", peek(long, old.id).status === "triggered" && peek(long, old.id).fillAttempts === 1, standing(long, old.id));
    long.advance(MIN);
    refusedWith("... whose trade is found a minute later", await long.svc.beginFill("ann", old.id), "ALREADY_FILLED");

    // Only a slide that has an earlier one to look for is held up by it.
    const other = world();
    const spent = await sliding(other, "ann", MEME, "stop-loss", 80);
    const first = await ready(other, "ann", GRAD, "stop-loss", 80);
    let again: Slide = { ...spent };
    for (let i = 0; other.proofs.asked.length < SEARCHES_PER_MINUTE; i += 1) {
      value(await nothingSent(other, "ann", again), "the report");
      if (other.proofs.asked.length < SEARCHES_PER_MINUTE) again = await slideOn(other, "ann", spent.id);
    }
    check("the same account's first slide on another order goes through at once", (await other.svc.beginFill("ann", first)).ok && other.proofs.asked.length === SEARCHES_PER_MINUTE);
  });

  await scene("audit: one account's slides do not use up everybody's look", async () => {
    // Every slide in flight was settled in every look, one after another,
    // however many an account had and however long each took.
    const w = world();
    const greedy: Slide[] = [];
    for (let i = 0; i < MAX_SLIDES_IN_FLIGHT; i += 1) {
      const s = await sliding(w, "greedy", i % 2 ? GRAD : MEME, "limit-buy", 90 - i);
      value(await sent(w, "greedy", s, sig(50 + i)), "a report");
      greedy.push(s);
    }
    const anns = await sliding(w, "ann", RH, "limit-sell", 110);
    value(await sent(w, "ann", anns, hash(60)), "ann's report");
    const askedFor = () => w.proofs.asked.splice(0).map((a) => a.order.id);
    askedFor();
    const first = await look(w);
    const one = askedFor();
    check(`${MAX_SLIDES_IN_FLIGHT} slides of one account and one of another: ${SETTLES_PER_ACCOUNT} of the first's are looked up, and the other's`, one.length === SETTLES_PER_ACCOUNT + 1 && one.filter((id) => id !== anns.id).length === SETTLES_PER_ACCOUNT && one.includes(anns.id), show(one));
    check("... the rest are counted as left for the next look", first.deferred === MAX_SLIDES_IN_FLIGHT - SETTLES_PER_ACCOUNT, show(first));
    await look(w);
    const two = askedFor();
    const left = greedy.map((s) => s.id).filter((id) => !one.includes(id));
    check("... where they go first", left.every((id) => two.includes(id)) && two.length === SETTLES_PER_ACCOUNT + 1, show({ left, two }));

    // The look's own time. Each look-up here takes three seconds.
    const slow = world();
    const owners = Array.from({ length: 6 }, (_, i) => `owner-${i}`);
    const theirs: Slide[] = [];
    for (const [i, owner] of owners.entries()) {
      const s = await sliding(slow, owner, i % 2 ? GRAD : MEME, "limit-buy", 90 - i);
      value(await sent(slow, owner, s, sig(70 + i)), "a report");
      theirs.push(s);
    }
    // ... and somebody else's stop is due to become ready in that same look.
    const carols = (await place(slow, "carol", RH, "stop-loss", 80)).order.id;
    slow.market.live(RH, 79);
    await look(slow);
    const takesThree = () => {
      slow.proofs.during = () => {
        slow.advance(3 * SEC);
        takesThree();
      };
    };
    takesThree();
    slow.proofs.asked.length = 0;
    const t = await look(slow);
    const started = Math.ceil(SETTLE_BUDGET_MS / (3 * SEC));
    check("none is started once the look's time for them is up", slow.proofs.asked.length === started && t.deferred === owners.length - started, `${slow.proofs.asked.length} started, ${t.deferred} left`);
    check("nobody's order is judged late for it: the stop became ready, and rang, before the first of them was looked up", peek(slow, carols).triggeredAt === slow.clock.now - started * 3 * SEC && slow.bell.rung.some((n) => n.userId === "carol"), show(t));
    const before = new Set(slow.proofs.asked.splice(0).map((a) => a.order.id));
    await look(slow);
    check("... and the ones that waited go first in the next", slow.proofs.asked.length === started && slow.proofs.asked.slice(0, owners.length - started).every((a) => !before.has(a.order.id)));
  });

  await scene("audit: an unnamed slide is not put last for ever", async () => {
    // Named trades went first, always; and they fall due again at every look.
    // So a slide nobody could name a trade for (every stock buy) was never
    // looked at while enough named ones were waiting.
    const w = world();
    const named: Slide[] = [];
    for (let i = 0; i < SETTLES_PER_ACCOUNT; i += 1) {
      const s = await sliding(w, "ann", MEME, "limit-buy", 90 - i);
      named.push(s);
    }
    const buy = await sliding(w, "ann", STOCK, "limit-buy", 90);
    // The chain cannot be read; the rail, which is the stock's source, can.
    for (const [i, s] of named.entries()) {
      w.proofs.ofRef.set(`sig:${sig(80 + i)}`, SOURCE_DOWN);
      value(await sent(w, "ann", s, sig(80 + i)), "a report");
    }
    value(await sent(w, "ann", buy), "the stock buy's report");
    w.lands("intent:settled-at-once-001", worth(25), { asset: STOCK, side: "buy" });
    await watchFor(w, 5 * MIN);
    check("a stock buy that settled at once is filled within five minutes, beside three named slides whose source is down", peek(w, buy.id).status === "filled", `it is ${peek(w, buy.id).status}`);

    // Across accounts, when the named ones use up the look's time.
    const busy = world();
    const crowd = 12;
    for (let i = 0; i < crowd; i += 1) {
      const s = await sliding(busy, `crowd-${i}`, MEME, "limit-buy", 90 - i);
      value(await sent(busy, `crowd-${i}`, s, sig(90 + i)), "a report");
    }
    const anns = await sliding(busy, "ann", GRAD, "limit-buy", 90, { sizeUsd: 500 });
    busy.lands(`sig:${sig(89)}`, worth(500), { asset: GRAD, side: "buy" });
    const slowly = () => {
      busy.proofs.during = () => {
        busy.advance(SEC);
        slowly();
      };
    };
    slowly();
    const began = busy.clock.now;
    while (busy.clock.now - began < 5 * MIN && peek(busy, anns.id).status === "filling") await look(busy, 7 * SEC);
    check("another account's landed $500 buy, never reported, is found within five minutes beside a dozen named slides at a second a look-up", peek(busy, anns.id).status === "filled", `it is ${peek(busy, anns.id).status}`);
  });
}

// ─────────────────────────── a write that fails ───────────────────────────

async function failingWrites() {
  await scene("a failing write on one order does not stop the others", async () => {
    const w = world();
    const anns = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    const bobs = (await place(w, "bob", MEME, "stop-loss", 80)).order.id;
    const carols = (await place(w, "carol", MEME, "stop-loss", 80)).order.id;
    const onGrad = (await place(w, "ann", GRAD, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    w.market.live(GRAD, 79);

    // The first sighting: one order's count cannot be written.
    w.store.failNext("setPending", { orderId: bobs });
    const first = await look(w);
    check("one order's count failing to be written is counted as one error, and what it said is kept for the job's log", first.errors === 1 && first.trouble === "memory store: setPending was made to fail" && w.store.armed() === 0, show(first));
    check("... and the other three, on two assets, still start theirs", [anns, carols, onGrad].every((id) => w.store.all().find((o) => o.id === id)?.pendingSince === w.clock.now) && (await record(w, bobs)).pendingSince === null);

    // The second look: one order's trigger cannot be written.
    w.store.failNext("move", { orderId: anns });
    const second = await look(w);
    check("one order's trigger failing is one error, and the others are still judged", second.errors === 1 && second.triggered === 2 && (await record(w, carols)).status === "triggered" && (await record(w, onGrad)).status === "triggered", show(second));
    const stuck = await record(w, anns);
    check("the order whose write failed is exactly where it was: waiting, its count kept, nobody told", stuck.status === "open" && stuck.pendingSince !== null && stuck.triggerCount === 0 && !w.store.notifications.some((n) => n.orderId === anns));
    check("the order that had missed its first sighting starts its count now", (await record(w, bobs)).pendingSince === w.clock.now);

    const third = await look(w);
    check("the next look does what the failed one could not", third.errors === 0 && third.trouble === null && third.triggered === 2 && (await record(w, anns)).status === "triggered" && (await record(w, bobs)).status === "triggered");
    check("everyone was told once", eq([...new Set(w.bell.rung.map((r) => r.userId))].sort(), ["ann", "bob", "carol"]) && w.store.notifications.length === 4);
  });

  await scene("a failing write of the look's own bookkeeping", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "limit-sell", 110)).order.id;
    const other = (await place(w, "ann", GRAD, "limit-sell", 110)).order.id;
    w.market.live(MEME, 111);
    w.market.live(GRAD, 111);
    await look(w);
    w.store.failNext("stampChecked");
    const t = await look(w);
    check("a look that cannot be recorded is an error, and the orders it made ready are still ready", t.errors === 1 && t.triggered === 2 && (await record(w, id)).status === "triggered" && (await record(w, other)).status === "triggered", show(t));
    check("... and the next look is recorded as ever", (await look(w)).errors === 0 && (await record(w, id)).lastCheckedAt === w.clock.now);
    // A count that has to be dropped, and cannot be.
    const again = world();
    const counting = (await place(again, "ann", MEME, "limit-sell", 110)).order.id;
    again.market.live(MEME, 111);
    await look(again);
    again.market.live(MEME, 109);
    again.store.failNext("clearPending");
    const dropped = await look(again);
    check("a count that cannot be dropped is an error, and stays for the next look to drop", dropped.errors === 1 && (await record(again, counting)).pendingSince !== null);
    check("the next look drops it", (await look(again)).errors === 0 && (await record(again, counting)).pendingSince === null);
  });

  await scene("a failing write while a fill is being proved", async () => {
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const held = await sliding(w, "ann", MEME, "take-profit", 110);
    value(await sent(w, "ann", held, sig(1)), "the report");
    w.lands(`sig:${sig(1)}`, soldShare(100));
    w.store.failNext("move", { orderId: held.id });
    const t = await look(w);
    check("a proved fill that cannot be written is an error; the order is still filling, still told of its trade", t.errors === 1 && t.filled === 0 && peek(w, held.id).status === "filling" && peek(w, held.id).fillReportedRef === `sig:${sig(1)}`, show(t));
    check("... and its stop has NOT been cancelled ahead of it", peek(w, stop).status === "open");
    const next = await look(w);
    check("the next look writes it", next.errors === 0 && next.filled === 1 && peek(w, held.id).status === "filled" && peek(w, stop).closeReason === "partner-filled");

    // The report's own write fails: the owner is told, and nothing is half done.
    const r = world();
    const again = await sliding(r, "ann", MEME, "stop-loss", 80);
    const standing = peek(r, again.id);
    const lines = r.store.events.length;
    r.store.failNext("keepReport");
    check("a report that cannot be kept fails outright", (await rejection(() => sent(r, "ann", again, sig(2)))) !== null);
    check("... leaving the fill in flight exactly as it was, to be reported again", eq(peek(r, again.id), standing) && r.store.events.length === lines);
    r.lands(`sig:${sig(2)}`, soldShare(100));
    check("the retry goes through", value(await sent(r, "ann", again, sig(2)), "the retry").status === "filled");
  });

  await scene("a write that is only bookkeeping, while a fill is being settled", async () => {
    // A history line, or the stamp that paces the search, that cannot be
    // written must not keep a slide from being settled.
    const w = world();
    const held = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.store.failNext("note", { orderId: held.id });
    w.lands(`sig:${sig(1)}`, soldShare(100));
    check("a report whose history line cannot be written still fills the order", value(await sent(w, "ann", held, sig(1)), "the report").status === "filled" && w.store.armed() === 0);

    const found = world();
    const f = await sliding(found, "ann", MEME, "stop-loss", 80);
    found.lands(`sig:${sig(2)}`, soldShare(100));
    found.store.failNext("stampChecked", { orderId: f.id });
    const t = await searchLook(found);
    check("a search whose stamp cannot be written still fills the order it found a trade for", t.filled === 1 && t.errors === 0 && found.store.armed() === 0, show(t));

    // The owner's other slides cannot be read: a found trade may be one of
    // theirs, so it is not taken. The next search takes it.
    const blind = world();
    const b = await sliding(blind, "ann", MEME, "stop-loss", 80);
    blind.lands(`sig:${sig(3)}`, soldShare(100));
    blind.store.failNext("listForUser");
    const first = await searchLook(blind);
    check("a found trade is not taken while it cannot be asked whose it might be", first.filled === 0 && first.released === 0 && first.errors === 0 && peek(blind, b.id).status === "filling" && blind.store.armed() === 0, show(first));
    check("... and is at the next search", (await searchLook(blind)).filled === 1);

    // A stop that is let go after its partner filled ends in that very write:
    // there is no moment, and no write to be lost, in which it stands ready.
    const pair = world();
    const { sl } = await bothSlidTakeProfitFilled(pair);
    pair.clock.now = slideBegan(pair, sl) + SILENT.launch + 1;
    pair.store.failNext("move", { orderId: sl });
    const u = await pair.svc.sweep();
    check("a stop whose letting go cannot be written, its partner filled: still the slide in flight, and not ready", u.errors === 1 && u.released === 0 && peek(pair, sl).status === "filling" && pair.store.armed() === 0, show(u));
    const v = await searchLook(pair);
    check("... and the next look ends it, for its partner filled", v.errors === 0 && v.released === 1 && peek(pair, sl).status === "cancelled" && peek(pair, sl).closeReason === "partner-filled", show(v));
  });

  await scene("the watcher cannot read its list", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
    w.market.live(MEME, 79);
    const standing = w.store.all();
    w.store.failNext("listLive");
    check("a look that cannot read its list fails as a whole", (await rejection(() => w.svc.sweep())) !== null);
    check("... having changed nothing", eq(w.store.all(), standing));
    await look(w);
    await look(w);
    check("the looks after it carry on", (await record(w, id)).status === "triggered");
  });

  await scene("the price cannot be read at all", async () => {
    // The port says a price read never throws. One that did would fail that
    // call and nothing more.
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    const standing = peek(w, id);
    w.market.during = () => {
      throw new Error("the venue broke");
    };
    check("a slide whose price read breaks fails outright, and claims nothing", (await rejection(() => w.svc.beginFill("ann", id))) !== null && eq(peek(w, id), standing) && w.claims.length === 0);
    check("the next one goes through", (await w.svc.beginFill("ann", id)).ok);
  });
}

// ─────────────────────────── found by these checks, and mended ───────────────────────────
// Each of these failed when it was first written and was reported to the lead;
// the service was changed, and they are plain checks now.

/** A take profit and its stop so close that both can be ready at once, both
 *  slid on, and the take profit proved: its stop, mid-fill, is left alone. */
async function bothReady(w: World): Promise<{ tp: string; sl: string }> {
  w.market.live(MEME, 100.2);
  const tp = (await place(w, "ann", MEME, "take-profit", 100.5)).order.id;
  const sl = (await place(w, "ann", MEME, "stop-loss", 99.9)).order.id;
  w.market.live(MEME, 100.6);
  await look(w);
  await look(w);
  w.market.live(MEME, 99.9);
  await look(w);
  await look(w);
  if ((await record(w, tp)).status !== "triggered" || (await record(w, sl)).status !== "triggered") throw new Error("the two were not ready at once");
  return { tp, sl };
}
/** ... both slid on, and the take profit filled while the stop is mid-fill. A
 *  slide on either waits for one in flight on the other; what is left is two
 *  made in the very same instant, each past its own look before the other is
 *  written down. */
async function bothSlidTakeProfitFilled(w: World): Promise<{ tp: string; sl: string; stopSlide: Slide }> {
  const { tp, sl } = await bothReady(w);
  const slides: Slide[] = [];
  w.store.beforeNext("move", async () => {
    w.market.live(MEME, 100.6);
    slides.push(await slideOn(w, "ann", tp));
  }, { orderId: sl });
  const stopSlide = await slideOn(w, "ann", sl);
  if (slides.length !== 1) throw new Error("the two were not slid on in the same instant");
  w.lands(`sig:${sig(1)}`, soldShare(100));
  value(await sent(w, "ann", slides[0], sig(1)), "the take profit's report");
  if ((await record(w, tp)).status !== "filled" || (await record(w, sl)).status !== "filling") throw new Error("the take profit did not fill with its stop mid-fill");
  return { tp, sl, stopSlide };
}

async function foundAndMended() {
  await scene("mended: a slide that ends with no trade after its partner filled", async () => {
    // The watcher lets the stop's slide go (nothing was ever reported).
    const w = world();
    const { tp, sl } = await bothSlidTakeProfitFilled(w);
    w.clock.now = slideBegan(w, sl) + SILENT.launch + 1;
    const t = await w.svc.sweep();
    const o = await record(w, sl);
    check("a stop let go by the watcher after its take profit filled is closed, not offered for another slide", t.released === 1 && o.status === "cancelled" && o.closeReason === "partner-filled", `${o.status} ${o.closeReason}`);
    check("... its history: let go and closed for its partner in one write, and why it was let go", eq(names(w, sl).slice(-3), ["released", "cancelled", "released"]) && (await record(w, tp)).status === "filled");
    refusedWith("... and it cannot be slid on", await w.svc.beginFill("ann", sl), "CLOSED");

    // The stop's own reported trade turns out to have failed.
    const failed = world();
    const pair = await bothSlidTakeProfitFilled(failed);
    failed.proofs.ofRef.set(`sig:${sig(2)}`, { state: "rejected", why: "the transaction failed on chain" });
    const r = value(await sent(failed, "ann", pair.stopSlide, sig(2)), "the stop's report");
    check("a stop whose own trade failed after its take profit filled is closed the same way", r.status === "cancelled" && r.closed.reason === "partner-filled");

    // With no partner filled, the same release leaves the order ready as ever.
    const alone = world();
    const stop = (await place(alone, "ann", MEME, "stop-loss", 50)).order.id;
    const held = await sliding(alone, "ann", MEME, "take-profit", 110);
    alone.clock.now = held.began + SILENT.launch + 1;
    await alone.svc.sweep();
    check("a take profit let go while its stop is merely waiting stays ready", (await record(alone, held.id)).status === "triggered" && (await record(alone, stop)).status === "open");
  });

  await scene("audit: a pair sells once", async () => {
    // The take profit and the stop of a pair sell the same position. A stop
    // slid in the seconds its take profit's proof took to find was accepted,
    // and could sell a second time what somebody had bought back meanwhile, or
    // was left standing beside its filled take profit.
    const w = world();
    const { tp, sl } = await bothReady(w);
    w.market.live(MEME, 100.6);
    const tpSlide = await slideOn(w, "ann", tp);
    w.market.live(MEME, 99.9);
    w.advance(3 * SEC);
    const asked = [w.proofs.asked.length, w.market.reads.length];
    refusedWith("while the take profit's slide is in flight, its stop's waits", await w.svc.beginFill("ann", sl), "BUSY", SLIDE_CHECKING);
    check("... having claimed nothing, looked for nothing and read no price", peek(w, sl).status === "triggered" && peek(w, sl).fillAttempts === 0 && eq([w.proofs.asked.length, w.market.reads.length], asked));
    w.lands(`sig:${sig(1)}`, soldShare(100));
    const meanwhile: string[] = [];
    w.proofs.during = async () => {
      w.advance(3 * SEC);
      meanwhile.push(codeOf(await w.svc.beginFill("ann", sl)));
      w.advance(2 * SEC);
    };
    value(await sent(w, "ann", tpSlide, sig(1)), "the take profit's report");
    check("... and in the seconds its proof takes to find as well", eq(meanwhile, ["BUSY"]), meanwhile.join());
    check("the take profit fills, and its stop is closed with it", peek(w, tp).status === "filled" && peek(w, sl).status === "cancelled" && peek(w, sl).closeReason === "partner-filled");

    // The other half slides while this one's price is being read ...
    for (const [what, ends, code] of [
      ["and is in flight", false, "BUSY"],
      ["trades, and is proved", true, "CLOSED"],
    ] as const) {
      const x = world();
      const both = await bothReady(x);
      x.market.during = async () => {
        x.market.live(MEME, 100.6);
        const s = await slideOn(x, "ann", both.tp);
        x.market.live(MEME, 99.9);
        if (!ends) return;
        x.lands(`sig:${sig(2)}`, soldShare(100));
        value(await sent(x, "ann", s, sig(2)), "the take profit's report");
      };
      const began = await x.svc.beginFill("ann", both.sl);
      check(`the take profit is slid on while the stop's own price is being read, ${what}: the stop's slide is refused`, codeOf(began) === code && peek(x, both.sl).fillAttempts === 0, codeOf(began));
    }

    // The take profit was slid on, its browser gone, and the server let it go
    // before its trade had shown. The stop's slide looks for THAT trade first:
    // it had sold everything, and the stop would have sold what was bought
    // back since.
    for (const [what, seenAfter, code] of [
      ["has shown by now", 9 * MIN, "CLOSED"],
      ["is there and nobody can measure it", 9 * MIN, "BUSY"],
      ["was never made", null, "ok"],
    ] as const) {
      const x = world();
      const both = await bothReady(x);
      x.market.live(MEME, 100.6);
      const s = await slideOn(x, "ann", both.tp);
      if (seenAfter !== null) x.lands(`sig:${sig(3)}`, code === "BUSY" ? null : soldShare(100), { at: s.began + 4 * MIN, seenAt: s.began + seenAfter });
      x.clock.now = s.began + SILENT.launch + 1;
      x.market.live(MEME, 99.9);
      await x.svc.sweep();
      check("(the take profit is let go, and the stop is ready beside it)", peek(x, both.tp).status !== "filling" && peek(x, both.sl).status === "triggered", statusesOf(x, [both.tp, both.sl]));
      x.clock.now = s.began + 9 * MIN + SEC;
      const next = codeOf(await x.svc.beginFill("ann", both.sl));
      check(`the last trade of the pair's other half ${what}: the stop's slide is ${code === "ok" ? "accepted" : "refused"}`, next === code, `${next}; ${standing(x, both.tp, both.sl)}`);
      if (code === "CLOSED") check("... the take profit is filled by it, and rings: its owner had been told that nothing came of it", peek(x, both.tp).fillRef === `sig:${sig(3)}` && peek(x, both.sl).closeReason === "partner-filled" && bellsOf(x, both.tp).length === 3, String(bellsOf(x, both.tp).length));
    }

    // What the other half's last slide left unsettled is the other half's.
    const hand = world();
    const h = await bothReady(hand);
    hand.market.live(MEME, 100.6);
    const hs = await slideOn(hand, "ann", h.tp);
    hand.lands(`sig:${sig(4)}`, soldShare(10), { at: hs.began + 2 * SEC });
    hand.advance(10 * SEC);
    value(await nothingSent(hand, "ann", hs, "User rejected the request"), "the take profit's report");
    hand.market.live(MEME, 99.9);
    check("a small sale made by hand during the take profit's slide: the stop's slide begins, with nothing of its own to settle", codeOf(await hand.svc.beginFill("ann", h.sl)) === "ok" && peek(hand, h.tp).attention === "unconfirmed-attempt" && peek(hand, h.sl).attention === null, standing(hand, h.tp, h.sl));
    // ... and a clean answer about it settles nothing about this one.
    const kept = world();
    const k = await bothReady(kept);
    kept.market.live(MEME, 100.6);
    const ks = await slideOn(kept, "ann", k.tp);
    kept.advance(5 * SEC);
    value(await nothingSent(kept, "ann", ks, "User rejected the request"), "the take profit's report");
    kept.market.live(MEME, 99.9);
    const stopped = await slideOn(kept, "ann", k.sl);
    kept.proofs.ofOrder.set(k.sl, SOURCE_DOWN);
    kept.advance(5 * SEC);
    value(await nothingSent(kept, "ann", stopped, "Transaction was not confirmed"), "the stop's report");
    kept.advance(PRIOR_SLIDE_WAIT_MS + MIN);
    kept.market.live(MEME, 99.9);
    check("the stop's own last slide cannot be looked into, and the take profit's is clean: the stop's stays unsettled", codeOf(await kept.svc.beginFill("ann", k.sl)) === "ok" && peek(kept, k.sl).attention === "earlier-attempt", standing(kept, k.tp, k.sl));

    // Two orders that are no pair wait for nothing of each other's.
    const free = world();
    const { first, second } = await twoReady(free);
    await slideOn(free, "ann", first);
    check("two sells that are no pair are slid on side by side", codeOf(await free.svc.beginFill("ann", second)) === "ok");
  });

  await scene("mended: a key never answers with another account's order", async () => {
    // Two accounts' kept keys can no longer spell the same thing (a key may
    // not hold a colon). And should the store ever hand back another
    // account's order for a key, the service does not pass it on.
    const someoneElses: { order: OrderRecord | null } = { order: null };
    const w = world({
      between: (real) => ({
        ...real,
        async getByKey(key) {
          return (await real.getByKey(key)) ?? someoneElses.order;
        },
      }),
    });
    refusedWith("a key with a colon in it is refused", await w.svc.place("ann", { ...body(MEME, "limit-buy", 90), idempotencyKey: "x:abcdefgh" }), "INVALID_KEY");
    const anns = await place(w, "ann", MEME, "limit-buy", 90);
    someoneElses.order = await record(w, anns.order.id);
    const bobs = await w.svc.place("bob", body(MEME, "limit-buy", 85));
    check("an order that is not the caller's is never answered as a replay", bobs.ok && !bobs.value.replayed && bobs.value.order.id !== anns.order.id && bobs.value.order.levelUsd === "85", show(bobs));
    check("... the caller's own order is placed instead, on the caller's account", bobs.ok && (await record(w, bobs.value.order.id)).userId === "bob" && w.store.all().length === 2);
  });

  await scene("mended: 'nothing sent' after the partner filled", async () => {
    // The stop's own slide ends with the browser saying nothing was sent, and
    // its take profit filled while that slide was in flight: the pair's
    // position is sold, and the stop is closed instead of offered again.
    const w = world();
    const { tp, sl, stopSlide } = await bothSlidTakeProfitFilled(w);
    const r = await nothingSent(w, "ann", stopSlide);
    const o = await record(w, sl);
    check("a stop whose slide ended with 'nothing sent', after its take profit filled, is closed and not ready again", o.status === "cancelled" && o.closeReason === "partner-filled", `the report answered ${codeOf(r)} and the stop is ${o.status}`);
    check("... and its owner is answered with the order as it then stands", r.ok && r.value.status === "cancelled" && r.value.closed.reason === "partner-filled");
    check("... its history: let go and closed for its partner in one write, and what its browser said", eq(names(w, sl).slice(-3), ["released", "cancelled", "released"]) && (await record(w, tp)).status === "filled");
  });

  await scene("mended: an order is not closed for a fill that happened before it was placed", async () => {
    // A link outlives the pair it was made for. A take profit placed AFTER the
    // first one filled, while the old stop is still mid-fill, is given that
    // stop's link, and so shares a link with a take profit it never stood
    // beside. When the new one's own slide ends with no trade it must simply
    // be ready again: only a partner that filled SINCE IT WAS PLACED closes it.
    const w = world();
    const { tp, sl } = await bothSlidTakeProfitFilled(w);
    const tp2 = await place(w, "ann", MEME, "take-profit", 101);
    check("(placed in the very millisecond the older one filled)", (await record(w, tp2.order.id)).createdAt === (await record(w, tp)).closedAt);
    check("the new take profit is given the link of the stop that is still mid-fill", tp2.order.linkId !== null && tp2.order.linkId === (await record(w, sl)).linkId && tp2.order.linkId === (await record(w, tp)).linkId && tp2.replacedId === null);
    w.market.live(MEME, 101);
    await look(w);
    await look(w);
    if ((await record(w, tp2.order.id)).status !== "triggered") throw new Error(`the new take profit is ${(await record(w, tp2.order.id)).status}`);
    refusedWith("... and its slide waits for that one to be over", await w.svc.beginFill("ann", tp2.order.id), "BUSY", SLIDE_CHECKING);
    w.clock.now = slideBegan(w, sl) + SILENT.launch + 1;
    await w.svc.sweep();
    // The old stop, whose take profit filled beside it, is closed.
    check("the old stop, whose partner filled since it was placed, is closed with its slide", (await record(w, sl)).status === "cancelled" && (await record(w, sl)).closeReason === "partner-filled");
    const its = await slideOn(w, "ann", tp2.order.id);
    w.clock.now = its.began + SILENT.launch + 1;
    await w.svc.sweep();
    const o = await record(w, tp2.order.id);
    check("a take profit whose own slide ended with no trade is ready again, not closed for an older take profit's fill", o.status === "triggered" && o.closeReason === null, `it is ${o.status}${o.closeReason ? `, closed as ${o.closeReason}` : ""}`);
    // The same through "nothing sent".
    const said = value(await nothingSent(w, "ann", await slideOn(w, "ann", tp2.order.id)), "the report");
    check("... and the same when its browser says nothing was sent", said.status === "triggered");
  });

  await scene("mended: 'nothing sent', and a trade that could not be tied to the owner", async () => {
    const w = world();
    const held = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.proofs.ofOrder.set(held.id, { state: "rejected", why: "by a wallet that is not on this account", traded: true });
    const r = value(await nothingSent(w, "ann", held), "the report");
    const o = await record(w, held.id);
    check("the owner is warned that an earlier try may have gone through, as on every other path", o.status === "triggered" && o.attention === "unconfirmed-attempt" && flagged(w, r) === "unconfirmed-attempt", `the order is ${o.status} with attention ${o.attention}`);
    // The watcher's own path gives the same warning for the same answer.
    const viaWatcher = world();
    const other = await sliding(viaWatcher, "ann", MEME, "stop-loss", 80);
    viaWatcher.proofs.ofOrder.set(other.id, { state: "rejected", why: "by a wallet that is not on this account", traded: true });
    viaWatcher.clock.now = other.began + SILENT.launch + 1;
    await viaWatcher.svc.sweep();
    check("... as the watcher warns for the same answer", (await record(viaWatcher, other.id)).attention === "unconfirmed-attempt");
  });

  await scene("mended: a launch of no known network", async () => {
    // "None" never matches "none": on a deployment with NO Robinhood network,
    // a Robinhood launch whose own network was never recorded would be kept
    // where both stores hold an order to be nobody's.
    const solanaOnly: NetworkScope = { evmChainId: null, cluster: "devnet" };
    const w = world({ scope: solanaOnly });
    w.records.set(assetKey(RH), launch(RH, { label: "HOOD", evmChainId: null }));
    const r = await w.svc.place("ann", body(RH, "limit-buy", 90));
    refusedWith("a Robinhood launch of no recorded network takes no order where there is no Robinhood network", r, "WRONG_NETWORK");
    check("... nothing was kept, and no price was read", w.store.all().length === 0 && w.market.reads.length === 0);
    // And on a deployment that HAS one, a launch of no recorded network is still not that network's.
    const here = world();
    here.records.set(assetKey(RH), launch(RH, { label: "HOOD", evmChainId: null }));
    refusedWith("a Robinhood launch of no recorded network takes no order where there is one, either", await here.svc.place("ann", body(RH, "limit-buy", 90)), "WRONG_NETWORK");
  });
}

// ─────────────────────────── what the audit proved about fills ───────────────────────────
// Each scene is one that went wrong: a trade that filled the wrong order, a
// trade that was lost, or an order offered for a second slide on top of a
// trade that had already gone through.

/** A slide nobody reports, let go when its time is up. */
async function letGo(w: World, userId: string, asset: OrderAsset, kind: OrderKind, levelUsd?: number, over: Record<string, unknown> = {}): Promise<Slide> {
  const s = await sliding(w, userId, asset, kind, levelUsd, over);
  w.clock.now = s.began + SILENT[peek(w, s.id).assetKind] + 1;
  await w.svc.sweep();
  const o = peek(w, s.id);
  if (o.status !== "triggered" || o.attention !== "unconfirmed-attempt") throw new Error(`the slide was not let go with its warning: ${o.status}, ${o.attention}`);
  return s;
}

async function auditedProofs() {
  await scene("audit: a stranger names your trade first", async () => {
    // A trade's name was held by the first order that reported it, proved or
    // not. Any account with a slide of its own in flight could name someone
    // else's trade the moment it showed on chain; the owner's order could then
    // neither keep it nor be found it: a landed sale, an order offered again,
    // its stop still armed.
    const strangers: [string, OrderAsset, OrderKind, number][] = [
      ["an order on another token, whose source throws the trade out", GRAD, "limit-sell", 110],
      ["a stock order, whose source has simply never heard of it", STOCK, "limit-buy", 90],
    ];
    for (const [what, asset, kind, level] of strangers) {
      for (const reports of [true, false]) {
        const w = world();
        const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
        const anns = await sliding(w, "ann", MEME, "take-profit", 110);
        const theirs = await sliding(w, "mallory", asset, kind, level);
        w.advance(2 * SEC);
        w.lands(`sig:${sig(77)}`, soldShare(100), { seenAt: w.clock.now + 4 * SEC });
        value(await sent(w, "mallory", theirs, sig(77)), "the stranger's report");
        check(`(${what}) the stranger's order is told ann's trade, and is filled by nothing`, peek(w, theirs.id).status === "filling" && peek(w, theirs.id).fillReportedRef === `sig:${sig(77)}` && peek(w, theirs.id).fillRef === null);
        w.advance(5 * SEC);
        if (reports) value(await sent(w, "ann", anns, sig(77)), "the owner's report");
        else await searchLook(w);
        const o = peek(w, anns.id);
        check(`(${what}) ann's order is filled by her own trade ${reports ? "at her report" : "at the server's next search, though her browser never reports"}, and her stop is cancelled`, o.status === "filled" && o.fillRef === `sig:${sig(77)}` && peek(w, stop).closeReason === "partner-filled", `${o.status}`);
        await watchFor(w, 12 * MIN);
        const t = peek(w, theirs.id);
        check(`(${what}) the stranger's is let go, having been filled by nothing`, t.status === "triggered" && t.fillRef === null && t.fillReportedRef === null && !names(w, theirs.id).includes("filled"));
      }
    }
    // On Robinhood, two orders on the same token and the same side.
    const hood = world();
    const hers = await sliding(hood, "ann", RH, "limit-sell", 110);
    const next = await sliding(hood, "mallory", RH, "limit-sell", 120);
    hood.lands(`tx:${hash(77)}`, soldShare(25), { asset: RH });
    const stolen = value(await sent(hood, "mallory", next, hash(77)), "the stranger's report");
    check("a stranger's order on the same token is told at once that the trade is not its own", stolen.status === "triggered" && stolen.fill.ref === null);
    check("... and the owner's is filled by it", value(await sent(hood, "ann", hers, hash(77)), "the owner's report").fill.ref === `tx:${hash(77)}`);
  });

  await scene("audit: a failed order holds nothing", async () => {
    // An order that ended unproved kept the name it had claimed, for good: the
    // trade's real owner could never be proved by it, however often they tried.
    const w = world();
    const theirs = await sliding(w, "mallory", GRAD, "limit-sell", 110);
    w.proofs.down = true;
    value(await sent(w, "mallory", theirs, sig(5)), "the stranger's report");
    w.advance(FILL_LONGEST_MS - 10 * MIN);
    const anns = await sliding(w, "ann", MEME, "limit-sell", 110);
    w.lands(`sig:${sig(5)}`, soldShare(25));
    value(await sent(w, "ann", anns, sig(5)), "the owner's report");
    w.advance(11 * MIN);
    await w.svc.sweep();
    check("after six hours of a source that is down, the stranger's order fails, on its record the trade it claimed", peek(w, theirs.id).status === "failed" && peek(w, theirs.id).fillReportedRef === `sig:${sig(5)}` && peek(w, anns.id).status === "filling");
    w.proofs.down = false;
    const t = await searchLook(w);
    check("... and when the source is back, that trade fills the order of the account that made it", t.filled === 1 && peek(w, anns.id).fillRef === `sig:${sig(5)}`, show(t));
  });

  await scene("audit: a small sale made by hand is not the slide's trade", async () => {
    // Any sale by the owner from about the slide on used to fill the order: a
    // take profit on everything, "filled" by a 10% sale, and its stop
    // cancelled with nine tenths of the position still held.
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const id = await ready(w, "ann", MEME, "take-profit", 110);
    w.lands(`sig:${sig(1)}`, soldShare(10));
    w.advance(10 * SEC);
    const s = await slideOn(w, "ann", id);
    w.advance(3 * SEC);
    const r = value(await nothingSent(w, "ann", s, "User rejected the request"), "the report");
    check("a 10% sale by hand ten seconds before the slide, then the wallet declined: the take profit is ready again, not filled", r.status === "triggered" && r.fill.ref === null);
    check("... its owner warned that something was traded", flagged(w, r) === "unconfirmed-attempt");
    check("... and its stop is still armed", peek(w, stop).status === "open");
    check("... and nobody is held up by it: the next slide goes through", (await w.svc.beginFill("ann", id)).ok && peek(w, stop).status === "open");

    const silent = world();
    const sStop = (await place(silent, "ann", MEME, "stop-loss", 50)).order.id;
    const t = await sliding(silent, "ann", MEME, "take-profit", 110);
    silent.advance(2 * MIN);
    silent.lands(`sig:${sig(2)}`, soldShare(5));
    await watchFor(silent, SILENT.launch - 2 * MIN + SWEEP_EVERY_MS);
    check("a 5% sale by hand two minutes into a slide nobody reports fills nothing either: let go, its owner warned", peek(silent, t.id).status === "triggered" && peek(silent, t.id).attention === "unconfirmed-attempt" && peek(silent, sStop).status === "open");

    const whole = world();
    const wStop = (await place(whole, "ann", MEME, "stop-loss", 50)).order.id;
    const f = await sliding(whole, "ann", MEME, "take-profit", 110);
    whole.advance(2 * MIN);
    whole.lands(`sig:${sig(3)}`, soldShare(100));
    await searchLook(whole);
    check("a sale of all of it, found by the server, IS the slide's: filled, and its stop cancelled", peek(whole, f.id).fillRef === `sig:${sig(3)}` && peek(whole, wStop).closeReason === "partner-filled");

    // A trade the browser named needs no such test: a buy is the slide's,
    // whatever came of it.
    const told = world();
    const n = await sliding(told, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    told.lands(`sig:${sig(4)}`, worth(10), { side: "buy" });
    check("a buy the browser NAMED is the slide's, whatever its size", value(await sent(told, "ann", n, sig(4)), "the report").status === "filled");
  });

  await scene("audit: a page that sold a share of an old balance", async () => {
    // A page kept the balance it had read at breakfast, and sold all of THAT:
    // a tenth of what was held by now. Named, and so taken without a look at
    // its size, it filled the take profit and took the stop down with nine
    // tenths of the position still there.
    for (const [what, over, size, fills] of [
      ["half of it", {}, soldShare(50), true],
      ["a hair less than half", {}, soldShare(49.9), false],
      ["a tenth", {}, soldShare(10), false],
      ["a tenth, which was all there was left", {}, { ...soldShare(10), shareLeft: 0 }, true],
      ["a tenth, and nobody can say what was left", {}, { ...soldShare(10), shareLeft: null }, true],
      ["a share nobody can tell", {}, null, true],
      ["a quarter, for an order on half", { sizePct: 50 }, soldShare(25), true],
      ["a fifth, for the same", { sizePct: 50 }, soldShare(20), false],
    ] as [string, Record<string, unknown>, TradeSize | null, boolean][]) {
      for (const late of [false, true]) {
        const w = world();
        const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
        const s = late ? await letGo(w, "ann", MEME, "take-profit", 110, over) : await sliding(w, "ann", MEME, "take-profit", 110, over);
        w.advance(5 * SEC);
        w.lands(`sig:${sig(4)}`, size);
        const r = await sent(w, "ann", s, sig(4));
        const o = peek(w, s.id);
        check(
          `a sale the browser NAMED${late ? ", late" : ""}, of ${what}: ${fills ? "fills the order, and its stop goes" : "is not what the order was for: ready again, and its stop stands"}`,
          fills ? o.status === "filled" && peek(w, stop).status === "cancelled" : o.status === "triggered" && o.fillRef === null && peek(w, stop).status === "open" && codeOf(r) === (late ? "CLAIM_MISMATCH" : "ok"),
          `${codeOf(r)}, ${standing(w, s.id)}, its stop ${peek(w, stop).status}`
        );
        if (!fills && !late) check("... and its history says why, and what that slide did stays in doubt", lastNote(w, s.id)?.detail === "the reported trade sold too little to be this order's" && peek(w, s.id).attention === "unconfirmed-attempt", [lastNote(w, s.id)?.detail ?? "nothing", peek(w, s.id).attention].join());
      }
    }
  });

  await scene("audit: how near a found trade must be to the order's size", async () => {
    /** What the server makes of a trade of this size that it found by itself:
     *  the order's, another size, or one nobody can measure. Told by what
     *  becomes of the order when its browser says that nothing was sent, and
     *  at the slide after that. The service tests the size itself: with a
     *  source that answers with any trade at all (`deaf`) nothing changes. */
    type Fit = "fits" | "another size" | "cannot be told";
    async function takenFor(kind: OrderKind, over: Record<string, unknown>, size: TradeSize | null, deaf: boolean): Promise<Fit | string> {
      const w = world();
      const s = await sliding(w, "ann", MEME, kind, undefined, over);
      w.proofs.deaf = deaf;
      w.lands(`sig:${sig(1)}`, size, { side: ORDER_SIDE[kind] });
      // The watcher, while the browser may still speak.
      await searchLook(w);
      if (peek(w, s.id).status === "filled") return "fits";
      if (peek(w, s.id).status !== "filling") return `the watcher made it ${peek(w, s.id).status}`;
      const over1 = value(await nothingSent(w, "ann", s), "the report");
      if (over1.status !== "triggered" || flagged(w, over1) !== "unconfirmed-attempt") return `at the report it is ${over1.status}, ${flagged(w, over1)}`;
      const next = codeOf(await w.svc.beginFill("ann", s.id));
      return next === "ok" ? "another size" : next === "BUSY" ? "cannot be told" : `its next slide is answered ${next}`;
    }
    const usd = 200;
    const [least, most] = [usd * FOUND_BUY_MIN_RATIO, usd * FOUND_BUY_MAX_RATIO];
    const [lowest, highest] = [usd * FOUND_TRADE_MIN_RATIO, usd * FOUND_TRADE_MAX_RATIO];
    const inDollars = { sizePct: undefined, sizeUsd: usd };
    /** The price a limit buy of these scenes is at when its trade is found. */
    const price = levelFor("limit-buy", 100);
    const cases: [string, OrderKind, Record<string, unknown>, TradeSize | null, Fit][] = [
      ["all of it, for an order on all of it", "stop-loss", {}, soldShare(100), "fits"],
      // Within a quarter of the order's own share, and never more than fifteen
      // points either way.
      ["fifteen points short of all of it", "stop-loss", {}, soldShare(85), "fits"],
      ["a hair more than that short", "stop-loss", {}, soldShare(84.9), "another size"],
      ["fifteen points over sixty", "stop-loss", { sizePct: 60 }, soldShare(75), "fits"],
      ["a hair more than that over", "stop-loss", { sizePct: 60 }, soldShare(75.1), "another size"],
      ["half, for an order on half", "stop-loss", { sizePct: 50 }, soldShare(50), "fits"],
      ["twelve and a half points over half", "stop-loss", { sizePct: 50 }, soldShare(62.5), "fits"],
      ["a hair more than that over half", "stop-loss", { sizePct: 50 }, soldShare(62.6), "another size"],
      ["a tenth, for an order on a tenth", "stop-loss", { sizePct: 10 }, soldShare(10), "fits"],
      ["7.5%, for an order on a tenth", "stop-loss", { sizePct: 10 }, soldShare(7.5), "fits"],
      ["12.5%, for the same", "stop-loss", { sizePct: 10 }, soldShare(12.5), "fits"],
      ["7.4%, for the same", "stop-loss", { sizePct: 10 }, soldShare(7.4), "another size"],
      ["12.6%, for the same", "stop-loss", { sizePct: 10 }, soldShare(12.6), "another size"],
      ["a thousandth, for the same", "stop-loss", { sizePct: 10 }, soldShare(0.1), "another size"],
      ["all of it, for an order on half", "stop-loss", { sizePct: 50 }, soldShare(100), "another size"],
      ["the source's own dollars, the order's exactly", "limit-buy", { sizeUsd: usd }, worth(usd), "fits"],
      // A buy spends what it is told to: only the coin's rate can have moved.
      [`$${least} spent, the least that fits a buy for $${usd}`, "limit-buy", { sizeUsd: usd }, worth(least), "fits"],
      ["a cent less", "limit-buy", { sizeUsd: usd }, worth(least - 0.01), "another size"],
      [`$${most} spent, the most that fits it`, "limit-buy", { sizeUsd: usd }, worth(most), "fits"],
      ["a cent more", "limit-buy", { sizeUsd: usd }, worth(most + 0.01), "another size"],
      // The price slips under a sale, and a long way on a small curve.
      ["a sell sized in dollars, by its dollars", "limit-sell", inDollars, worth(usd), "fits"],
      [`$${lowest} brought in, the least that fits a sell for $${usd}`, "limit-sell", inDollars, worth(lowest), "fits"],
      ["a cent less brought in", "limit-sell", inDollars, worth(lowest - 0.01), "another size"],
      [`$${highest} brought in, the most that fits it`, "limit-sell", inDollars, worth(highest), "fits"],
      ["a cent more brought in", "limit-sell", inDollars, worth(highest + 0.01), "another size"],
      // Tokens at today's price can bear a trade out. They never rule one out:
      // a large buy on a small curve moves that price by itself.
      ["tokens worth the order at today's price", "limit-buy", { sizeUsd: usd }, coins(usd / price), "fits"],
      ["tokens worth a tenth of it", "limit-buy", { sizeUsd: usd }, coins(usd / price / 10), "cannot be told"],
      ["tokens worth ten times it", "limit-buy", { sizeUsd: usd }, coins((usd / price) * 10), "cannot be told"],
      ["a sell sized in dollars, where only the share is known", "limit-sell", inDollars, soldShare(100), "cannot be told"],
      ["a share, where only the dollars are known", "stop-loss", {}, worth(usd), "cannot be told"],
      ["a trade whose size nobody can tell", "stop-loss", {}, null, "cannot be told"],
      ["a size that says nothing", "limit-buy", { sizeUsd: usd }, { usd: null, tokens: null, shareSold: null, shareLeft: null }, "cannot be told"],
      ["a size that is not a number", "stop-loss", {}, soldShare(Number.NaN), "cannot be told"],
      ["dollars that are not a number", "limit-buy", { sizeUsd: usd }, worth(Number.NaN), "cannot be told"],
    ];
    for (const [what, kind, over, size, want] of cases) {
      const heard = await takenFor(kind, over, size, false);
      const deaf = await takenFor(kind, over, size, true);
      check(`${what}: ${want}, whether or not the source asks`, heard === want && deaf === want, `asked first: ${heard}, not asked: ${deaf}`);
    }
  });

  await scene("audit: a found trade is worth what it is worth now", async () => {
    // A limit buy stays ready while the price keeps falling. $500 spent at 50
    // is ten tokens; valued at the 90 the order became ready at, ten tokens
    // were "$900", did not fit, and the landed buy was not seen: the order was
    // let go with NO warning, and a second $500 buy accepted.
    for (const [what, seenAfter] of [
      ["at the report", 0],
      ["by the next slide", 40 * SEC],
    ] as const) {
      const w = world();
      const id = await ready(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
      w.market.live(MEME, 50);
      await watchFor(w, 5 * MIN);
      const s = await slideOn(w, "ann", id);
      w.advance(5 * SEC);
      w.lands(`sig:${sig(5)}`, coins(10), { side: "buy", seenAt: w.clock.now + seenAfter });
      w.advance(30 * SEC);
      const r = value(await nothingSent(w, "ann", s, "Transaction was not confirmed in 30 seconds"), "the report");
      if (seenAfter) {
        check("(the trade has not shown when the browser gives up on it: ready again)", r.status === "triggered");
        w.advance(20 * SEC);
        refusedWith("the next slide is refused: this order already filled", await w.svc.beginFill("ann", id), "ALREADY_FILLED");
      }
      check(`a buy that landed far under the price the order became ready at is seen ${what}, and fills it`, peek(w, id).status === "filled" && peek(w, id).fillRef === `sig:${sig(5)}`, peek(w, id).status);
    }
    // With no price to be read, the price it became ready at is all there is;
    // the source's own dollars need none.
    const dark = world();
    const d = await sliding(dark, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    dark.market.none(MEME);
    dark.lands(`sig:${sig(6)}`, worth(500), { side: "buy" });
    check("with no price at all, a trade its source can put in dollars is still seen", value(await nothingSent(dark, "ann", d), "the report").status === "filled");
  });

  await scene("audit: a small buy made by hand does not hide the slide's own", async () => {
    // The search answered with ONE trade, the oldest that was the owner's, and
    // only then was its size looked at. A $20 buy made by hand ten seconds
    // before the slide hid the slide's own $500 buy for good.
    const w = world();
    const id = await ready(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    w.lands(`sig:${sig(1)}`, worth(20), { side: "buy" });
    w.advance(10 * SEC);
    const s = await slideOn(w, "ann", id);
    w.advance(5 * SEC);
    w.lands(`sig:${sig(2)}`, worth(500), { side: "buy" });
    await searchLook(w);
    check("the search passes over the small buy and finds the slide's own", peek(w, id).fillRef === `sig:${sig(2)}`, `${peek(w, id).status}`);
    check("... under the slide it belongs to", peek(w, id).fillStartedAt === s.began && peek(w, id).fillAttempts === 1);

    const late = world();
    const lid = await ready(late, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    late.lands(`sig:${sig(3)}`, worth(20), { side: "buy" });
    late.advance(10 * SEC);
    const t = await slideOn(late, "ann", lid);
    late.lands(`sig:${sig(4)}`, worth(500), { side: "buy", at: t.began + 4 * MIN, seenAt: t.began + SILENT.launch + MIN });
    await watchFor(late, SILENT.launch + 30 * SEC);
    check("(the slide's own buy shows only after the slide was let go)", peek(late, lid).status === "triggered" && peek(late, lid).attention === "unconfirmed-attempt");
    late.clock.now = t.began + SILENT.launch + MIN + SEC;
    refusedWith("the look before the next slide passes over the small one too: there is no second $500 buy", await late.svc.beginFill("ann", lid), "ALREADY_FILLED");
    check("... the order is filled by the first", peek(late, lid).fillRef === `sig:${sig(4)}` && peek(late, lid).fillAttempts === 1);
  });

  await scene("audit: 'sent', and still on its way", async () => {
    // A stock buy's browser says "sent" and gives no id, and the rail says the
    // buy is still working. That was let go after ten minutes; the buy filled
    // at twelve, and a second one could be slid on top of it.
    const w = world();
    const s = await sliding(w, "ann", STOCK, "limit-buy", 90, { sizeUsd: 100 });
    w.lands("intent:it-took-twelve-minutes", worth(100), { asset: STOCK, side: "buy", at: s.began + 5 * SEC, seenAt: s.began + 12 * MIN });
    w.advance(20 * SEC);
    const r = value(await sent(w, "ann", s, undefined, "Order placed. Filling."), "the report");
    check("a buy still on its way: the order is being filled", r.status === "filling" && r.fill.reported);
    await watchFor(w, 11 * MIN);
    check("eleven minutes on, still on its way: NOT let go", peek(w, s.id).status === "filling" && !names(w, s.id).includes("released"));
    refusedWith("... so no second buy can be slid on top of it", await w.svc.beginFill("ann", s.id), "FILL_IN_PROGRESS");
    await watchFor(w, 2 * MIN);
    check("when it settles, the order is filled by it", peek(w, s.id).fillRef === "intent:it-took-twelve-minutes");

    // It never settles: a person sees to it. The order waits a day for that,
    // ends as unconfirmed, its owner is told, and it is not offered again.
    for (const [what, after, status] of [
      ["an hour on it is still held: it settles by itself", FILL_UNKNOWN_CAP_MS + MIN, "filling"],
      ["... and six hours on", FILL_LONGEST_MS + MIN, "filling"],
      ["... and at the day", FILL_SETTLING_CAP_MS, "filling"],
      ["past the day it ends as unconfirmed, and the bell says so", FILL_SETTLING_CAP_MS + 1, "failed"],
    ] as const) {
      const never = world();
      const n = await sliding(never, "ann", STOCK, "limit-buy", 90, { sizeUsd: 100 });
      never.lands("intent:it-never-settles", worth(100), { asset: STOCK, side: "buy", at: n.began + 5 * SEC, seenAt: Number.POSITIVE_INFINITY });
      value(await sent(never, "ann", n), "the report");
      never.clock.now = n.began + after;
      await never.svc.sweep();
      check(`(a stock buy that never settles) ${what}`, peek(never, n.id).status === status && bellsOf(never, n.id).length === (status === "failed" ? 2 : 1) && !names(never, n.id).includes("released"), standing(never, n.id));
      if (status === "failed") refusedWith("... and it is not offered for a second slide", await never.svc.beginFill("ann", n.id), "CLOSED");
    }
  });

  await scene("audit: a report that lands while the slide is being let go", async () => {
    // The look had read "nothing reported, time over" and searched. The
    // browser's report arrived, was accepted ("filling", the trade kept), and
    // was then wiped by the letting go decided before it. A landed $500 buy
    // was never looked for again.
    const w = world();
    const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    w.clock.now = s.began + SILENT.launch + 2 * SEC;
    w.lands(`sig:${sig(4)}`, worth(500), { side: "buy", seenAt: w.clock.now + 3 * SEC });
    let answered: Result<SpotOrderView> | null = null;
    w.store.beforeNext("move", async () => {
      answered = await sent(w, "ann", s, sig(4));
    }, { orderId: s.id });
    const t = await w.svc.sweep();
    const a = answered as Result<SpotOrderView> | null;
    check("the report is accepted in the middle of the look", a !== null && a.ok && a.value.status === "filling" && a.value.fill.reported);
    check("... and wins: the letting go is refused, the order still filling with the trade it was told of", w.store.armed() === 0 && t.released === 0 && t.errors === 0 && peek(w, s.id).status === "filling" && peek(w, s.id).fillReportedRef === `sig:${sig(4)}` && peek(w, s.id).fillClaimId === s.claimId, show(t));
    check("the trade shows a few seconds later, and the next look fills the order by it", (await look(w)).filled === 1 && peek(w, s.id).fillRef === `sig:${sig(4)}`);

    // The report lands during the search itself.
    const during = world();
    const d = await sliding(during, "ann", MEME, "stop-loss", 80);
    during.clock.now = d.began + SILENT.launch + 1;
    during.proofs.during = async () => void (await sent(during, "ann", d));
    const u = await during.svc.sweep();
    check("one that lands while the search is running wins too", u.released === 0 && peek(during, d.id).status === "filling" && peek(during, d.id).fillReportedAt === during.clock.now, show(u));

    // The same for giving up on one that is there and cannot be judged: the
    // browser names another trade.
    const cap = world();
    const c = await sliding(cap, "ann", MEME, "stop-loss", 80);
    for (const n of [5, 55]) cap.proofs.ofRef.set(`sig:${sig(n)}`, LISTED_NOT_SHOWN);
    value(await sent(cap, "ann", c, sig(5)), "the report");
    cap.clock.now += FILL_UNKNOWN_CAP_MS + 1;
    cap.store.beforeNext("move", async () => void (await sent(cap, "ann", c, sig(55))), { orderId: c.id });
    const v = await cap.svc.sweep();
    check("one that lands while the order is being given up on wins as well: nothing failed, no bell", cap.store.armed() === 0 && v.failed === 0 && v.errors === 0 && peek(cap, c.id).status === "filling" && peek(cap, c.id).fillReportedRef === `sig:${sig(55)}` && bellsOf(cap, c.id).length === 1, show(v));

    // And for "nothing was sent", decided while another tab reports a trade.
    const tabs = world();
    const b = await sliding(tabs, "ann", MEME, "stop-loss", 80);
    tabs.store.beforeNext("move", async () => void (await sent(tabs, "ann", b, sig(6))), { orderId: b.id });
    refusedWith("'nothing sent' does not undo a trade another tab reports while it is being answered", await nothingSent(tabs, "ann", b), "CLAIM_MISMATCH");
    check("... the order is still filling, told of that trade", tabs.store.armed() === 0 && peek(tabs, b.id).status === "filling" && peek(tabs, b.id).fillReportedRef === `sig:${sig(6)}`);
  });

  await scene("audit: a trade that lands just after 'nothing was sent'", async () => {
    // An engine whose confirmation times out says nothing was sent. The
    // server's one look is made at that very moment, when such a trade is not
    // on the chain yet; it lands seconds later, and nobody looked again.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.advance(30 * SEC);
    const landed = w.lands(`sig:${sig(6)}`, soldShare(100), { at: w.clock.now + 4 * SEC, seenAt: w.clock.now + 5 * SEC });
    const r = value(await nothingSent(w, "ann", s, "The transaction was sent but not confirmed in time"), "the report");
    check("(at the report it has not landed: ready again)", r.status === "triggered" && flagged(w, r) === null);
    await watchFor(w, 2 * MIN);
    refusedWith("the next slide looks for the last one's trade first, and is told the order already filled", await w.svc.beginFill("ann", s.id), "ALREADY_FILLED");
    const o = peek(w, s.id);
    check("... by that trade, at the time it happened; and no second trade was prepared", o.status === "filled" && o.fillRef === `sig:${sig(6)}` && o.filledAt === landed && o.fillAttempts === 1 && o.fillStartedAt === s.began);
    check("the history: let go, taken back, filled", eq(names(w, s.id), ["placed", "triggered", "claimed", "released", "released", "recovered", "filled"]), show(names(w, s.id)));

    // The source was down at that one look: the owner is warned, and the next
    // slide waits until somebody can look.
    const down = world();
    const d = await sliding(down, "ann", MEME, "stop-loss", 80);
    down.proofs.down = true;
    const said = value(await nothingSent(down, "ann", d), "the report");
    check("(with the source down the order is ready again, warned)", said.status === "triggered" && flagged(down, said) === "unconfirmed-attempt");
    down.lands(`sig:${sig(7)}`, soldShare(100));
    down.advance(MIN);
    const standing = peek(down, d.id);
    refusedWith("while the source is still down, a warned order's next slide waits", await down.svc.beginFill("ann", d.id), "BUSY", SLIDE_CHECKING);
    check("... nothing was claimed and nothing changed", eq(peek(down, d.id), standing));
    down.proofs.down = false;
    refusedWith("once it can be read, the trade is found and the order already filled", await down.svc.beginFill("ann", d.id), "ALREADY_FILLED");
    check("... by it", peek(down, d.id).fillRef === `sig:${sig(7)}`);

    // Nothing suggested a trade the last time, and now nobody can look: the
    // owner is not held up.
    const clean = world();
    const c = await sliding(clean, "ann", MEME, "stop-loss", 80);
    value(await nothingSent(clean, "ann", c, "User rejected the request"), "the report");
    clean.proofs.down = true;
    check("an order with nothing to warn of does not wait for a source that is down", (await clean.svc.beginFill("ann", c.id)).ok);

    // For six hours after the slide.
    for (const [what, after, looks] of [
      ["six hours after the last slide its trade is still looked for", PRIOR_SLIDE_SEARCH_MS, 1],
      ["a millisecond later it no longer is", PRIOR_SLIDE_SEARCH_MS + 1, 0],
    ] as const) {
      const x = world();
      const y = await sliding(x, "ann", MEME, "stop-loss", 80);
      value(await nothingSent(x, "ann", y), "the report");
      x.clock.now = y.began + after;
      const asked = x.proofs.asked.length;
      check(what, (await x.svc.beginFill("ann", y.id)).ok && x.proofs.asked.length === asked + looks, `${x.proofs.asked.length - asked} looks`);
    }
  });

  await scene("audit: a report that comes after the server stopped waiting", async () => {
    // A wallet keeps its prompt open as long as it likes. Approved at six
    // minutes, the trade was real, its report was refused, and it was never
    // looked for: the order stayed offered.
    const w = world();
    const s = await letGo(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    w.advance(MIN);
    const landed = w.lands(`sig:${sig(1)}`, worth(500), { side: "buy" });
    w.advance(5 * SEC);
    const r = value(await sent(w, "ann", s, sig(1)), "the late report");
    check("it is checked against the slide it came from, and fills the order", r.status === "filled" && r.fill.ref === `sig:${sig(1)}` && r.fill.filledAt === iso(landed) && flagged(w, r) === null);
    check("... as that slide: no new attempt, and its own time kept", peek(w, s.id).fillAttempts === 1 && peek(w, s.id).fillStartedAt === s.began && eq(names(w, s.id).slice(-2), ["recovered", "filled"]));

    // The price had gone back meanwhile, and the order was waiting again. The
    // trade happened all the same, and its stop is for a position that is sold.
    const gone = world();
    const stop = (await place(gone, "ann", MEME, "stop-loss", 50)).order.id;
    const g = await letGo(gone, "ann", MEME, "take-profit", 110);
    gone.market.live(MEME, 100);
    await look(gone);
    check("(the price goes back, and the order is waiting again)", peek(gone, g.id).status === "open");
    gone.lands(`sig:${sig(2)}`, soldShare(100));
    const back = value(await sent(gone, "ann", g, sig(2)), "the late report");
    check("a late report fills an order that is waiting again, too", back.status === "filled" && back.fill.ref === `sig:${sig(2)}`);
    check("... and its stop is cancelled with it", peek(gone, stop).closeReason === "partner-filled");

    // Named, and not to be seen yet; or the source cannot be read. A READY
    // order's slide is taken back, so that nobody slides a second time on top
    // of a trade that may be landing.
    const unseen: [string, (x: World) => void][] = [
      ["its trade cannot be seen yet", () => {}],
      ["the source cannot be read", (x) => void (x.proofs.down = true)],
      ["the source breaks", (x) => void (x.proofs.broken = true)],
    ];
    for (const [what, make] of unseen) {
      const x = world();
      const y = await letGo(x, "ann", MEME, "stop-loss", 80);
      x.advance(MIN);
      make(x);
      const said = value(await sent(x, "ann", y, sig(3)), "the late report");
      const o = peek(x, y.id);
      check(`${what}: a ready order's slide is taken back, told of its trade, and still the same slide`, said.status === "filling" && said.fill.reported && o.fillReportedRef === `sig:${sig(3)}` && o.fillReportedAt === x.clock.now && o.fillStartedAt === y.began && o.fillAttempts === 1);
      refusedWith(`${what}: no second slide on top of it`, await x.svc.beginFill("ann", y.id), "FILL_IN_PROGRESS");
      x.proofs.down = false;
      x.proofs.broken = false;
      x.lands(`sig:${sig(3)}`, soldShare(100));
      check(`${what}: once it shows, the next look fills the order by it`, (await look(x)).filled === 1 && peek(x, y.id).fillRef === `sig:${sig(3)}`);
    }

    // ... for as long as the next slide would wait for it.
    for (const [what, after, status] of [
      ["half an hour after the slide, a trade that cannot be seen still takes it back", PRIOR_SLIDE_WAIT_MS, "filling"],
      ["a millisecond later it no longer does: the order stays as it is", PRIOR_SLIDE_WAIT_MS + 1, "triggered"],
    ] as const) {
      const x = world();
      const y = await letGo(x, "ann", MEME, "stop-loss", 80);
      x.clock.now = y.began + after;
      const standing = peek(x, y.id);
      const r = await sent(x, "ann", y, sig(3));
      check(what, peek(x, y.id).status === status && codeOf(r) === (status === "filling" ? "ok" : "CLAIM_MISMATCH") && (status === "filling" || eq(peek(x, y.id), standing)), `${codeOf(r)}, ${peek(x, y.id).status}`);
      check("... and its history has the trade's name either way", status === "filling" ? peek(x, y.id).fillReportedRef === `sig:${sig(3)}` : lastNote(x, y.id)?.detail === `an earlier slide's trade was reported late: sig:${sig(3)}`);
    }

    // It never shows: the usual wait, from the report. The server lets it go
    // and says so; and with the price back over the stop meanwhile, the order
    // goes back to waiting at the next look.
    for (const [what, after, released] of [
      ["a late trade that never shows is waited for like any other, from the report", FILL_EVIDENCE_WINDOW_MS.launch, 0],
      ["... then let go, warned, and its owner told", FILL_EVIDENCE_WINDOW_MS.launch + 1, 1],
    ] as const) {
      const never = world();
      const n = await letGo(never, "ann", MEME, "stop-loss", 80);
      const bells = bellsOf(never, n.id).length;
      never.market.live(MEME, 100);
      value(await sent(never, "ann", n, sig(4)), "the late report");
      never.advance(after);
      const t = await never.svc.sweep();
      const o = peek(never, n.id);
      check(what, t.released === released && (released ? o.status === "triggered" && o.attention === "unconfirmed-attempt" && bellsOf(never, n.id).length === bells + 1 : o.status === "filling" && bellsOf(never, n.id).length === bells), show(t));
      if (!released) continue;
      await look(never);
      check("... and with the price nowhere near its level it waits again at the next look, ringing nothing more", peek(never, n.id).status === "open" && bellsOf(never, n.id).length === bells + 1, peek(never, n.id).status);
    }

    // Shown to be something else, or naming nothing: nothing changes. What was
    // named is written down, once.
    const other = world();
    const o = await letGo(other, "ann", MEME, "stop-loss", 80);
    other.lands(`sig:${sig(5)}`, soldShare(100), { userId: "bob" });
    other.proofs.ofRef.set(`sig:${sig(6)}`, { state: "rejected", why: "the trade failed on chain" });
    const standing = peek(other, o.id);
    const lines = other.store.events.length;
    refusedWith("a late report with no trade named", await sent(other, "ann", o), "CLAIM_MISMATCH");
    refusedWith("a late 'nothing was sent'", await nothingSent(other, "ann", o), "CLAIM_MISMATCH");
    refusedWith("a late report of something that is no trade's name", await sent(other, "ann", o, "pending"), "INVALID_FILL_REF");
    check("... none of them changed the order or wrote a line", eq(peek(other, o.id), standing) && other.store.events.length === lines);
    refusedWith("a late report of someone else's trade", await sent(other, "ann", o, sig(5)), "CLAIM_MISMATCH");
    refusedWith("a late report of a trade that failed", await sent(other, "ann", o, sig(6)), "CLAIM_MISMATCH");
    check("... neither changes the order", eq(peek(other, o.id), standing));
    check("... and each is one line of its history", eq(eventsOf(other, o.id).slice(-2).map((e) => [e.type, e.detail]), [5, 6].map((n) => ["reported", `an earlier slide's trade was reported late: sig:${sig(n)}`])) && other.store.events.length === lines + 2);
    for (const n of [5, 6, 5]) await sent(other, "ann", o, sig(n));
    check("... however often it is said again", other.store.events.length === lines + 2);
    for (let n = 10; n < 40; n += 1) {
      other.proofs.ofRef.set(`sig:${sig(n)}`, { state: "rejected", why: "the trade failed on chain" });
      await sent(other, "ann", o, sig(n));
    }
    check("... and a browser with a new name every time writes a few lines, not thirty", other.store.events.length <= lines + 5, `${other.store.events.length - lines} lines`);
    refusedWith("another account's late report finds no order", await sent(other, "bob", o, sig(5)), "NOT_FOUND");

    // Its trade already fills another order: this one is left as it was, its
    // warning included, whether it is ready or waiting again.
    for (const where of ["triggered", "open"] as const) {
      const two = world();
      const { first, second } = await twoReady(two);
      const a = await slideOn(two, "ann", first);
      two.lands(`sig:${sig(7)}`, soldShare(25));
      value(await sent(two, "ann", a, sig(7)), "the first report");
      const b = await slideOn(two, "ann", second);
      two.clock.now = b.began + SILENT.launch + 1;
      await two.svc.sweep();
      if (where === "open") {
        two.market.live(MEME, 100);
        await look(two);
      }
      const before = unstamped(peek(two, second));
      check(`(the second slide is let go, warned, and the order is ${where})`, before.status === where && before.attention === "unconfirmed-attempt", before.status);
      const bells = bellsOf(two, second).length;
      await sent(two, "ann", b, sig(7));
      check(`a late report of a trade that already fills another order leaves this one as it was (${where}), warning and all, and rings nothing`, eq(unstamped(peek(two, second)), before) && peek(two, first).fillRef === `sig:${sig(7)}` && bellsOf(two, second).length === bells, show(peek(two, second)));
    }

  });

  await scene("audit: a trade that turns up after its order has ended", async () => {
    // The order's last slide was let go, or given up on, and it was cancelled,
    // or its date came. Then the trade it had made was named. It was written
    // down in a history nobody reads: the owner held a position their screen
    // knew nothing of, with no stop on it.
    const over: [string, OrderStatus, (w: World, s: Slide) => Promise<void>][] = [
      ["cancelled by its owner", "cancelled", async (w, s) => void value(await w.svc.cancel("ann", s.id), "the cancel")],
      ["ended by its date", "expired", async (w, s) => {
        w.clock.now = peek(w, s.id).expiresAt as number;
        w.market.live(MEME, 100);
        await look(w);
      }],
      ["given up on", "failed", async (w, s) => {
        w.clock.now = s.began + FILL_LONGEST_MS + 1;
        await w.svc.sweep();
      }],
    ];
    for (const [what, status, ends] of over) {
      const w = world();
      const until = T0 + 20 * MIN;
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500, tpPct: 50, slPct: -20, ...(status === "expired" ? { expiresAt: until } : {}) });
      if (status === "failed") w.proofs.down = true;
      else {
        w.clock.now = s.began + SILENT.launch + 1;
        await w.svc.sweep();
      }
      await ends(w, s);
      w.proofs.down = false;
      check(`(the order was ${what}, its slide's trade never found)`, peek(w, s.id).status === status && w.store.all().length === 1, standing(w, s.id));
      const rung = bellsOf(w, s.id).length;
      // Not to be seen yet: nothing changes, and the browser is to say it again.
      const before = peek(w, s.id);
      const early = await sent(w, "ann", s, sig(8));
      const soon = w.clock.now - s.began <= PRIOR_SLIDE_WAIT_MS;
      check(`${what}: a trade nobody can see yet changes nothing, and is ${soon ? "to be named again" : "named in vain, half an hour after its slide"}`, codeOf(early) === (soon ? "BUSY" : "CLAIM_MISMATCH") && eq(peek(w, s.id), before), codeOf(early));
      // Somebody else's: never.
      w.lands(`sig:${sig(7)}`, worth(500), { side: "buy", userId: "bob" });
      refusedWith(`${what}: another account's trade does not fill it`, await sent(w, "ann", s, sig(7)), "CLAIM_MISMATCH");
      // Its own.
      const landed = w.lands(`sig:${sig(8)}`, boughtFor(500, 5.5), { side: "buy", at: s.began + 30 * SEC, seenAt: w.clock.now });
      const r = value(await sent(w, "ann", s, sig(8)), "the late report");
      const o = peek(w, s.id);
      check(`${what}: its trade fills it all the same, at the time it was made`, r.status === "filled" && o.fillRef === `sig:${sig(8)}` && o.filledAt === landed && o.closeReason === null && names(w, s.id).pop() === "filled", standing(w, s.id));
      check(`${what}: its owner is told, once: the last they heard is that it had not traded`, bellsOf(w, s.id).length === rung + 1 && w.bell.rung[w.bell.rung.length - 1].notificationId === bellsOf(w, s.id)[rung].id);
      check(`${what}: the take profit and the stop it carried begin`, eq(w.store.all().filter((x) => x.parentId === s.id).map((x) => [x.kind, x.status, x.sizeTokens]), [["take-profit", "open", 5.5], ["stop-loss", "open", 5.5]]), show(w.store.all().filter((x) => x.parentId === s.id).map((x) => [x.kind, x.status])));
      check(`${what}: said again, it is the same answer, and rings nothing more`, value(await sent(w, "ann", s, sig(8)), "the report, said again").status === "filled" && bellsOf(w, s.id).length === rung + 1 && w.store.all().length === 3);
      refusedWith(`${what}: another account's report of it finds no order`, await sent(w, "bob", s, sig(8)), "NOT_FOUND");
    }

    // One that never was slid on has no trade to be named.
    const plain = world();
    const never = (await place(plain, "ann", MEME, "limit-buy", 90)).order.id;
    value(await plain.svc.cancel("ann", never), "the cancel");
    plain.lands(`sig:${sig(9)}`, worth(25), { side: "buy" });
    refusedWith("an order nobody slid on is filled by nothing", await sent(plain, "ann", { id: never, claimId: "never-a-claim", began: 0 }, sig(9)), "CLAIM_MISMATCH");
    // One that fills another order stays with that one.
    const used = world();
    const pair = await pairReady(used, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const gone = await slideOn(used, "ann", pair[0]);
    used.clock.now = gone.began + SILENT.launch + 1;
    await used.svc.sweep();
    value(await used.svc.cancel("ann", pair[0]), "the cancel");
    used.market.live(MEME, peek(used, pair[1]).levelUsd);
    const other = await slideOn(used, "ann", pair[1]);
    used.lands(`sig:${sig(9)}`, worth(100), { side: "buy" });
    value(await sent(used, "ann", other, sig(9)), "the other's report");
    refusedWith("an ended order whose browser names a trade that fills another order stays ended", await sent(used, "ann", gone, sig(9)), "CLAIM_MISMATCH");
    check("... and the other keeps it", peek(used, pair[0]).status === "cancelled" && peek(used, pair[1]).fillRef === `sig:${sig(9)}`);
  });

  await scene("audit: a late report does not disarm an order that is waiting again", async () => {
    // Taken back on a name alone, an order that was WAITING was a slide in
    // flight for ten more minutes, and no look judged it meanwhile: a real
    // fall in those minutes rang nothing.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    const noon = s.began;
    const at = (ms: number) => void (w.clock.now = noon + ms);
    w.market.live(MEME, 90);
    at(SILENT.launch + SEC);
    await w.svc.sweep();
    at(SILENT.launch + MIN);
    await w.svc.sweep();
    check("(slid at 12:00, let go at 12:08, and waiting again at 12:09)", peek(w, s.id).status === "open" && peek(w, s.id).attention === "unconfirmed-attempt");
    at(20 * MIN);
    await w.svc.sweep();
    const standing = peek(w, s.id);
    refusedWith("at 12:20 its browser names a trade nobody can see: it is asked to say it again", await sent(w, "ann", s, sig(1)), "BUSY");
    check("... it stays exactly as it is: armed", eq(peek(w, s.id), standing) && peek(w, s.id).status === "open");
    check("... and its history has the name", lastNote(w, s.id)?.detail === `an earlier slide's trade was reported late: sig:${sig(1)}`);
    const rung = w.bell.rung.length;
    at(21 * MIN);
    w.market.live(MEME, 70);
    await w.svc.sweep();
    at(21 * MIN + 15 * SEC);
    await w.svc.sweep();
    const o = peek(w, s.id);
    check("a real fall at 12:21 makes it ready, and rings, within the minute", o.status === "triggered" && o.triggeredAt === w.clock.now && w.bell.rung.length === rung + 1 && bellsOf(w, s.id).some((n) => n.at === w.clock.now), o.status);

    // The same with a source that is down; and the search before the next
    // slide still finds the trade, if there is one.
    const down = world();
    const d = await letGo(down, "ann", MEME, "stop-loss", 80);
    down.market.live(MEME, 90);
    await look(down);
    down.proofs.down = true;
    const waiting = peek(down, d.id);
    refusedWith("with the source down it is asked to say it again, too", await sent(down, "ann", d, sig(2)), "BUSY");
    check("... and the waiting order is left exactly as it is", eq(peek(down, d.id), waiting) && waiting.status === "open");
    const rang = bellsOf(down, d.id).length;
    down.lands(`sig:${sig(2)}`, soldShare(100), { at: d.began + 20 * SEC });
    down.proofs.down = false;
    down.market.live(MEME, 70);
    down.clock.now = d.began + 9 * MIN + SEC;
    await look(down);
    check("... and once it answers, the watcher's next look for that slide's trade finds it: the order is filled by it, and its owner told", peek(down, d.id).fillRef === `sig:${sig(2)}` && bellsOf(down, d.id).length > rang, `${peek(down, d.id).status}, ${peek(down, d.id).fillRef}`);
    refusedWith("... and there is no second slide", await down.svc.beginFill("ann", d.id), "ALREADY_FILLED");
    check("... of the two", peek(down, d.id).fillAttempts === 1);

    // Said again, once its trade can be seen: a waiting order is filled by it.
    const again = world();
    const stop = (await place(again, "ann", MEME, "stop-loss", 50)).order.id;
    const g = await letGo(again, "ann", MEME, "take-profit", 110);
    again.market.live(MEME, 100);
    await look(again);
    refusedWith("(a waiting order, and a trade that cannot be seen yet)", await sent(again, "ann", g, sig(3)), "BUSY");
    again.lands(`sig:${sig(3)}`, soldShare(100));
    again.advance(20 * SEC);
    check("said again, once its trade can be seen, it fills the waiting order", value(await sent(again, "ann", g, sig(3)), "the report, said again").fill.ref === `sig:${sig(3)}` && peek(again, stop).closeReason === "partner-filled");
    // For half an hour after the slide. Then the answer is the last word.
    for (const [what, after, code] of [["half an hour after the slide", PRIOR_SLIDE_WAIT_MS, "BUSY"], ["a millisecond later", PRIOR_SLIDE_WAIT_MS + 1, "CLAIM_MISMATCH"]] as const) {
      const old = world();
      const o = await letGo(old, "ann", MEME, "stop-loss", 80);
      old.market.live(MEME, 100);
      await look(old);
      old.clock.now = o.began + after;
      const before = peek(old, o.id);
      const answer = codeOf(await sent(old, "ann", o, sig(4)));
      check(`${what}, a name nobody can check is answered ${code === "BUSY" ? "with 'say it again'" : "for the last time"}, and the waiting order is left as it is`, answer === code && eq(peek(old, o.id), before) && before.status === "open", answer);
    }
  });

  await scene("audit: the write that records a late trade is dropped", async () => {
    // The server took a slide of its own to record the fill. When the fill's
    // write failed, the order was put back to ready under the NEW slide's
    // time: the trade was then "older than the slide", never found again, and
    // the next slide made a second $500 buy.
    for (const how of ["found by the look before the next slide", "named by a late report"]) {
      const drop = { fills: 0 };
      const w = world({
        between: (real) => ({
          ...real,
          async move(id, input, now, guard) {
            if (input.type === "fill" && drop.fills > 0) {
              drop.fills -= 1;
              throw new Error("the connection was dropped");
            }
            return real.move(id, input, now, guard);
          },
        }),
      });
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
      w.lands(`sig:${sig(9)}`, worth(500), { side: "buy", at: s.began + 20 * SEC, seenAt: s.began + 10 * MIN });
      w.clock.now = s.began + SILENT.launch + 1;
      await w.svc.sweep();
      w.clock.now = s.began + 11 * MIN;
      drop.fills = 1;
      if (how.startsWith("found")) refusedWith(`(${how}) the slide is refused: its earlier try is being checked`, await w.svc.beginFill("ann", s.id), "BUSY", SLIDE_CHECKING);
      else check(`(${how}) the report is answered with the order being filled`, value(await sent(w, "ann", s, sig(9)), "the late report").status === "filling");
      const o = peek(w, s.id);
      check(`(${how}) the order is NOT ready: it is that slide again, from the time it really began`, drop.fills === 0 && o.status === "filling" && o.fillStartedAt === s.began && o.fillAttempts === 1);
      refusedWith(`(${how}) ... so there is no second buy`, await w.svc.beginFill("ann", s.id), "FILL_IN_PROGRESS");
      const t = await searchLook(w);
      check(`(${how}) ... and the watcher's next look finishes it`, t.filled === 1 && peek(w, s.id).fillRef === `sig:${sig(9)}`, show(t));
    }
  });

  await scene("audit: two of the owner's sells in flight, and one trade lands", async () => {
    // Giving one slide the other's trade would put the other up for a slide
    // it had already made. While either browser may still name it, a trade the
    // server FOUND is given to neither.
    const w = world();
    const { first, second } = await twoReady(w);
    const a = await slideOn(w, "ann", first);
    w.advance(5 * SEC);
    const b = await slideOn(w, "ann", second);
    w.advance(2 * SEC);
    w.lands(`sig:${sig(1)}`, soldShare(25));
    const t = await searchLook(w);
    check("both are searched for, and neither is filled by a trade that may be the other's", t.filled === 0 && t.released === 0 && w.proofs.asked.filter((q) => q.how === "discover").length === 2 && [first, second].every((id) => peek(w, id).status === "filling" && peek(w, id).fillRef === null), show(t));
    check("the one whose browser NAMES it is filled by it", value(await sent(w, "ann", b, sig(1)), "the second's report").fill.ref === `sig:${sig(1)}`);
    await searchLook(w);
    check("... and the other's search no longer finds it", peek(w, first).status === "filling" && peek(w, first).fillRef === null);
    w.clock.now = a.began + SILENT.launch + 1;
    await w.svc.sweep();
    check("... it is let go by the usual clock, warned", peek(w, first).status === "triggered" && peek(w, first).attention === "unconfirmed-attempt");

    // Neither browser ever speaks. Once neither can, the one there is goes to
    // one of them.
    const mute = world();
    const m = await twoReady(mute);
    await slideOn(mute, "ann", m.first);
    mute.advance(5 * SEC);
    const n = await slideOn(mute, "ann", m.second);
    mute.lands(`sig:${sig(2)}`, soldShare(25));
    mute.clock.now = n.began + FILL_CLAIM_TTL_MS;
    await mute.svc.sweep();
    check("while the later slide's browser still has time, the trade is given to neither", [m.first, m.second].every((id) => peek(mute, id).status === "filling"));
    await searchLook(mute);
    check("... once it has none, one is filled by it", [m.first, m.second].filter((id) => peek(mute, id).fillRef === `sig:${sig(2)}`).length === 1);
    mute.clock.now = n.began + SILENT.launch + 1;
    await mute.svc.sweep();
    const ends = [m.first, m.second].map((id) => peek(mute, id));
    check("... and the other let go in its own time, warned", ends.filter((o) => o.fillRef === `sig:${sig(2)}`).length === 1 && ends.filter((o) => o.status === "triggered" && o.attention === "unconfirmed-attempt").length === 1, show(ends.map((o) => o.status)));

    // One that is not the other's size may be the other's all the same (cut
    // short by a curve's end, sold out of an old balance): it is waited for
    // while that browser may still name it, and no longer.
    const sizes = world();
    const z = await twoReady(sizes, 25, 60);
    await slideOn(sizes, "ann", z.first);
    const zz = await slideOn(sizes, "ann", z.second);
    sizes.lands(`sig:${sig(3)}`, soldShare(25));
    await searchLook(sizes);
    check("a trade that fits one of the two and not the other: while the other's browser may name it, it is nobody's", [z.first, z.second].every((id) => peek(sizes, id).status === "filling" && peek(sizes, id).fillRef === null));
    sizes.clock.now = zz.began + FILL_CLAIM_TTL_MS + 1;
    await sizes.svc.sweep();
    check("... and then it is the one's that it fits", peek(sizes, z.first).fillRef === `sig:${sig(3)}` && peek(sizes, z.second).fillRef === null, standing(sizes, z.first, z.second));

    const spoken = world();
    const p = await twoReady(spoken);
    const x = await slideOn(spoken, "ann", p.first);
    const y = await slideOn(spoken, "ann", p.second);
    value(await sent(spoken, "ann", x, sig(8)), "the first's report");
    spoken.lands(`sig:${sig(4)}`, soldShare(25));
    await searchLook(spoken);
    check("an order whose browser has named ANOTHER trade lays no claim to this one", peek(spoken, y.id).fillRef === `sig:${sig(4)}` && peek(spoken, x.id).status === "filling");
  });

  await scene("audit: a browser that sent nothing never takes what may be the other's", async () => {
    // Neither slide's browser has any time left to name a trade, which is
    // when the one there is may be taken. Not by the one whose own browser has
    // just said that it sent nothing.
    const w = world();
    const { first, second } = await twoReady(w);
    await slideOn(w, "ann", first);
    const b = await slideOn(w, "ann", second);
    w.advance(20 * SEC);
    w.lands(`sig:${sig(1)}`, soldShare(25));
    w.clock.now = b.began + FILL_CLAIM_TTL_MS + 5 * SEC;
    const r = value(await nothingSent(w, "ann", b, "Transaction was not confirmed"), "the second's report");
    check("it is ready again, with the warning, and holds no trade", r.status === "triggered" && flagged(w, r) === "unconfirmed-attempt" && r.fill.ref === null, `${r.status} ${flagged(w, r)}`);
    await w.svc.sweep();
    check("... and the trade fills the other", peek(w, first).fillRef === `sig:${sig(1)}`, peek(w, first).status);
  });

  await scene("audit: whose slides a found trade waits for", async () => {
    for (const [what, userId, asset, kind, level] of [
      ["the owner's BUY of the same token", "ann", MEME, "limit-buy", 90],
      ["the owner's sell of another token", "ann", GRAD, "take-profit", 110],
      ["another account's sell of the same token", "bob", MEME, "take-profit", 105],
    ] as const) {
      const w = world();
      const other = await sliding(w, userId, asset, kind, level);
      const s = await sliding(w, "ann", MEME, "take-profit", 110);
      w.lands(`sig:${sig(1)}`, soldShare(100));
      await searchLook(w);
      check(`${what}, in flight, holds up nothing`, peek(w, s.id).fillRef === `sig:${sig(1)}` && peek(w, other.id).status === "filling", `${peek(w, s.id).status}, ${peek(w, other.id).status}`);
    }

    // At "nothing was sent" the browser has spoken for its own slide: a trade
    // that may be the other's is then left to the other, with a warning.
    const w = world();
    const { first, second } = await twoReady(w);
    const a = await slideOn(w, "ann", first);
    const b = await slideOn(w, "ann", second);
    w.lands(`sig:${sig(2)}`, soldShare(25));
    const r = value(await nothingSent(w, "ann", b), "the second's report");
    check("'nothing sent', and a trade that may be the other slide's: ready again, WITH the warning", r.status === "triggered" && flagged(w, r) === "unconfirmed-attempt");
    refusedWith("... and its next slide waits while the other is in flight", await w.svc.beginFill("ann", second), "BUSY", SLIDE_CHECKING);
    check("... having claimed nothing", peek(w, second).status === "triggered" && peek(w, second).fillAttempts === 1);
    check("the other is filled by its own trade", value(await sent(w, "ann", a, sig(2)), "the first's report").status === "filled");
    check("... and then the next slide goes through", (await w.svc.beginFill("ann", second)).ok);

    // An order that FAILED after being told this very trade.
    const dead = world();
    const d = await twoReady(dead);
    const f = await slideOn(dead, "ann", d.first);
    dead.proofs.down = true;
    value(await sent(dead, "ann", f, sig(3)), "the first's report");
    const saidAt = dead.clock.now;
    dead.advance(MIN);
    const g = await slideOn(dead, "ann", d.second);
    dead.lands(`sig:${sig(3)}`, soldShare(25), { at: g.began + SEC });
    dead.clock.now = saidAt + FILL_LONGEST_MS - 10 * MIN;
    value(await sent(dead, "ann", g), "the second's report");
    dead.clock.now = saidAt + FILL_LONGEST_MS + 1;
    await dead.svc.sweep();
    check("(the first fails after six hours of a source that is down; the second is still in flight)", peek(dead, d.first).status === "failed" && peek(dead, d.second).status === "filling");
    dead.proofs.down = false;
    await searchLook(dead);
    check("a trade the failed order was told of does not fill the other", peek(dead, d.second).fillRef === null && !names(dead, d.second).includes("filled"));
    check("... for which it is as if it were not there: nothing found, and its time over, it is let go and warned", peek(dead, d.second).status === "triggered" && peek(dead, d.second).attention === "unconfirmed-attempt", `${peek(dead, d.second).status}, ${peek(dead, d.second).attention}`);
  });

  await scene("audit: two buys of one stock at once", async () => {
    // Neither browser names its buy. Two in flight both found the first
    // settled buy, and whichever asked first took it.
    async function twoBuys(first: number, second: number) {
      const w = world();
      const a = (await place(w, "ann", STOCK, "limit-buy", 95, { sizeUsd: first })).order.id;
      const b = (await place(w, "ann", STOCK, "limit-buy", 90, { sizeUsd: second })).order.id;
      w.market.live(STOCK, 89);
      for (let i = 0; i < 12 && peek(w, a).status === "open"; i += 1) await look(w);
      const sa = await slideOn(w, "ann", a);
      w.advance(8 * SEC);
      const sb = await slideOn(w, "ann", b);
      w.advance(5 * SEC);
      value(await sent(w, "ann", sa, undefined, "Order placed. Filling."), "the first's report");
      value(await sent(w, "ann", sb, undefined, "Order placed. Filling."), "the second's report");
      return { w, a, b };
    }
    const both = await twoBuys(50, 200);
    both.w.lands("intent:the-larger-buy-002", worth(200), { asset: STOCK, side: "buy" });
    both.w.lands("intent:the-smaller-buy-01", worth(50), { asset: STOCK, side: "buy" });
    await searchLook(both.w);
    check("a $50 and a $200 buy of one stock each fill their own order", peek(both.w, both.a).fillRef === "intent:the-smaller-buy-01" && peek(both.w, both.b).fillRef === "intent:the-larger-buy-002", show([peek(both.w, both.a).status, peek(both.w, both.b).status]));

    const twins = await twoBuys(100, 100);
    twins.w.lands("intent:one-hundred-first", worth(100), { asset: STOCK, side: "buy" });
    twins.w.lands("intent:one-hundred-second", worth(100), { asset: STOCK, side: "buy" });
    await searchLook(twins.w);
    await searchLook(twins.w);
    const refs = [twins.a, twins.b].map((id) => peek(twins.w, id).fillRef);
    check("two equal ones: both orders fill, by one trade each", new Set(refs).size === 2 && refs.every((r) => r !== null && r.startsWith("intent:one-hundred")), show(refs));

    const lone = await twoBuys(100, 100);
    lone.w.lands("intent:only-one-landed-1", worth(100), { asset: STOCK, side: "buy" });
    await searchLook(lone.w);
    check("two equal ones, and only one lands: one order fills, and the other is still looked for", [lone.a, lone.b].map((id) => peek(lone.w, id).status).sort().join() === "filled,filling");
    await watchFor(lone.w, FILL_EVIDENCE_WINDOW_MS.stock + MIN);
    const left = [lone.a, lone.b].map((id) => peek(lone.w, id)).find((o) => o.status !== "filled");
    check("... and is let go when its time is up, warned", left?.status === "triggered" && left.attention === "unconfirmed-attempt", show(left?.status));
  });

  await scene("audit: two equal buys of one stock, and one of them named by its transaction", async () => {
    // A browser names a stock buy by its transaction, and its proof names it
    // by its record. Held against the one name only, the named buy looked
    // like nobody's: the other order took it, the named order was told that
    // its trade was used, and its owner was led into a third purchase.
    const looks: [string, (w: World) => Promise<unknown>][] = [
      ["the watcher", (w) => w.svc.sweep()],
      ["an open page", (w) => w.svc.check("ann", STOCK)],
    ];
    const settles: [string, number, number][] = [["first", 20, 45], ["last", 45, 20], ["at the same moment", 30, 30]];
    const others: [string, null | ((w: World, s: Slide) => Promise<unknown>)][] = [
      ["never says a word", null],
      ["says at last only that it was sent", (w, s) => sent(w, "ann", s)],
      ["names its own at last", (w, s) => sent(w, "ann", s, sig(2))],
      ["says at last that nothing was sent", (w, s) => nothingSent(w, "ann", s)],
    ];
    const wrong: string[] = [];
    let runs = 0;
    for (const [who, looks1] of looks) {
      for (const [when, namedAfter, otherAfter] of settles) {
        for (const [what, says] of others) {
          for (const namedSlidFirst of [true, false]) {
            runs += 1;
            const w = world();
            const a = (await place(w, "ann", STOCK, "limit-buy", 95, { sizeUsd: 100 })).order.id;
            const b = (await place(w, "ann", STOCK, "limit-buy", 90, { sizeUsd: 100 })).order.id;
            w.market.live(STOCK, 89);
            for (let i = 0; i < 12 && peek(w, b).status === "open"; i += 1) await look(w);
            const slides = [await slideOn(w, "ann", a)];
            w.advance(8 * SEC);
            slides.push(await slideOn(w, "ann", b));
            const [named, other] = namedSlidFirst ? slides : [slides[1], slides[0]];
            const out = w.clock.now + 2 * SEC;
            w.lands("intent:the-named-ones-buy", worth(100), { asset: STOCK, side: "buy", at: named.began + 10 * SEC, seenAt: out + namedAfter * SEC, names: ["intent:the-named-ones-buy", `sig:${sig(1)}`] });
            w.lands("intent:the-other-ones-buy", worth(100), { asset: STOCK, side: "buy", at: other.began + 10 * SEC, seenAt: out + otherAfter * SEC, names: ["intent:the-other-ones-buy", `sig:${sig(2)}`] });
            w.advance(12 * SEC);
            await sent(w, "ann", named, sig(1));
            for (let i = 0; i < 60 && [a, b].some((id) => peek(w, id).status !== "filled"); i += 1) {
              w.advance(SWEEP_EVERY_MS);
              await looks1(w);
              if (says && i === 3) await says(w, other);
            }
            const ends = [peek(w, named.id), peek(w, other.id)];
            // Two buys, two filled orders, each slid on once and by its own.
            if (ends[0].fillRef !== "intent:the-named-ones-buy" || ends[1].fillRef !== "intent:the-other-ones-buy" || ends.some((o) => o.status !== "filled" || o.fillAttempts !== 1)) {
              wrong.push(`${who}, the named one settling ${when}${namedSlidFirst ? "" : ", slid second"}, the other's browser ${what}: ${show(ends.map((o) => [o.status, o.fillRef]))}`);
            }
          }
        }
      }
    }
    check(`whoever looks, whichever settles first and whatever the other's browser says (${runs} ways): two buys, two filled orders, each by its own`, runs === 48 && wrong.length === 0, `${wrong.length} went wrong: ${wrong.slice(0, 3).join(" | ")}`);

    // A proof with no other names is held against the one it has.
    const plain = world();
    const { first, second } = await twoReady(plain);
    const x = await slideOn(plain, "ann", first);
    await slideOn(plain, "ann", second);
    plain.proofs.ofRef.set(`sig:${sig(3)}`, NOT_FOUND);
    value(await sent(plain, "ann", x, sig(3)), "the first's report");
    plain.lands(`sig:${sig(3)}`, soldShare(25));
    await searchLook(plain);
    check("a launch's trade, which has one name: the order whose browser gave it keeps it", peek(plain, second).fillRef === null && peek(plain, first).status === "filling");
  });

  await scene("audit: a slide on top of a trade that is still on its way", async () => {
    // "Could not be read" was said of a source that is down, which holds
    // nobody up, and of a trade that is there and cannot be judged yet. The
    // next slide went through on top of the second kind as well.
    const w = world();
    const s = await sliding(w, "ann", STOCK, "limit-buy", 90, { sizeUsd: 100 });
    w.advance(10 * SEC);
    value(await nothingSent(w, "ann", s, "The wallet did not answer"), "the report");
    check("(looked for, not there: ready again, with no warning)", peek(w, s.id).status === "triggered" && peek(w, s.id).attention === null);
    // The prompt is approved late: the buy goes out, and settles in forty seconds.
    w.advance(2 * SEC);
    w.lands("intent:approved-too-late-1", worth(100), { asset: STOCK, side: "buy", seenAt: w.clock.now + 40 * SEC });
    w.advance(8 * SEC);
    const again = await w.svc.beginFill("ann", s.id);
    check("a buy that is on its way, by its own record: the next slide waits", !again.ok && again.refusal.code === "BUSY" && again.refusal.message === SLIDE_CHECKING && peek(w, s.id).fillAttempts === 1, `it is answered ${codeOf(again)}, slide ${peek(w, s.id).fillAttempts}`);
    check("... the order is as it was: ready, and no claim on it", peek(w, s.id).status === "triggered" && peek(w, s.id).fillClaimId === null);
    w.advance(33 * SEC);
    w.market.live(STOCK, 89);
    refusedWith("... and once it has settled, the order is filled by it", await w.svc.beginFill("ann", s.id), "ALREADY_FILLED");
    check("... one slide, one buy", peek(w, s.id).fillRef === "intent:approved-too-late-1" && peek(w, s.id).fillAttempts === 1);

    // A chain that lists a trade it cannot show yet.
    const lag = world();
    const l = await sliding(lag, "ann", MEME, "stop-loss", 80);
    lag.advance(30 * SEC);
    value(await nothingSent(lag, "ann", l, "Transaction was not confirmed in 30 seconds"), "the report");
    lag.proofs.ofOrder.set(l.id, LISTED_NOT_SHOWN);
    lag.advance(3 * SEC);
    const next = await lag.svc.beginFill("ann", l.id);
    check("a trade the chain lists and cannot show yet: the next slide waits", codeOf(next) === "BUSY" && peek(lag, l.id).fillAttempts === 1, `it is answered ${codeOf(next)}, slide ${peek(lag, l.id).fillAttempts}`);
    // Shown at last, and it is not one: the slide goes on.
    lag.proofs.ofOrder.set(l.id, NOT_FOUND);
    lag.advance(3 * SEC);
    lag.market.live(MEME, 79);
    check("... and once it is shown to be nothing of this order's, the slide goes on", (await lag.svc.beginFill("ann", l.id)).ok);

    // The same words from a source that is simply down hold nobody up.
    const dark = world();
    const d = await sliding(dark, "ann", MEME, "stop-loss", 80);
    dark.advance(10 * SEC);
    value(await nothingSent(dark, "ann", d, "User rejected the request"), "the report");
    dark.proofs.down = true;
    dark.advance(3 * SEC);
    check("a source that cannot be read at all, and no warning on the order: the slide goes on", (await dark.svc.beginFill("ann", d.id)).ok);
  });
}

/** Two of ann's orders on one asset, both reached and ready. Each is a kind
 *  and what is put over its body. */
async function pairReady(w: World, asset: OrderAsset, kind: OrderKind, one: Record<string, unknown>, two: Record<string, unknown>): Promise<[string, string]> {
  const level = levelFor(kind, 100, 0.05);
  const ids: string[] = [];
  for (const over of [one, two]) ids.push((await place(w, "ann", asset, kind, level, over)).order.id);
  w.market.live(asset, level);
  for (let i = 0; i < 12 && ids.some((id) => peek(w, id).status === "open"); i += 1) await look(w);
  if (ids.some((id) => peek(w, id).status !== "triggered")) throw new Error("the two orders did not become ready");
  return [ids[0], ids[1]];
}
/** How orders stand, in a few words: for the detail of a check. */
const standing = (w: World, ...ids: string[]) =>
  ids
    .map((id) => {
      const o = peek(w, id);
      return [o.status, o.fillRef ?? "no trade", ...(o.attention ? ["warned"] : []), `slid ${o.fillAttempts}x`].join(", ");
    })
    .join(" | ");
/** The next slide on an order whose price is still at its level. */
async function slideAgain(w: World, id: string): Promise<OrderRefusalCode | "ok"> {
  const o = peek(w, id);
  w.market.live({ chain: o.chain, address: o.address }, o.levelUsd);
  return codeOf(await w.svc.beginFill(o.userId, id));
}

async function settledRight() {
  await scene("audit: a landed trade whose size nobody can read", async () => {
    // It proves, and how much it was cannot be told. Taken for "no such
    // trade", the order was let go without a word, and slid on again on top
    // of a trade that had landed.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.advance(5 * SEC);
    w.lands(`sig:${sig(1)}`, null);
    w.advance(5 * SEC);
    const r = value(await nothingSent(w, "ann", s, "Transaction was not confirmed in 30 seconds"), "the report");
    check("its browser says that nothing was sent: ready again, WITH the warning", r.status === "triggered" && flagged(w, r) === "unconfirmed-attempt" && r.fill.ref === null, `${r.status}, ${flagged(w, r)}`);
    w.advance(20 * SEC);
    refusedWith("... and the next slide waits: a trade is there", await w.svc.beginFill("ann", s.id), "BUSY", SLIDE_CHECKING);
    check("... having claimed nothing", peek(w, s.id).status === "triggered" && peek(w, s.id).fillAttempts === 1);
    w.proofs.chain[0].size = soldShare(100);
    refusedWith("... until its size can be read: then it fills the order", await w.svc.beginFill("ann", s.id), "ALREADY_FILLED");

    for (const [who, deaf] of [["a source that asks", false], ["a source that does not ask", true]] as const) {
      const gone = world();
      const g = await sliding(gone, "ann", MEME, "stop-loss", 80);
      gone.proofs.deaf = deaf;
      gone.lands(`sig:${sig(2)}`, null, { at: gone.clock.now + 3 * SEC });
      await watchFor(gone, 45 * MIN);
      check(`the browser is gone, and ${who} whose it is: three quarters of an hour on, the order is held, never let go`, peek(gone, g.id).status === "filling" && !names(gone, g.id).includes("released"), names(gone, g.id).join());
      await watchFor(gone, 16 * MIN);
      check("... and past the hour it ends unconfirmed, its owner told", peek(gone, g.id).status === "failed" && bellsOf(gone, g.id).length === 2, peek(gone, g.id).status);
    }

    const told = world();
    const n = await sliding(told, "ann", MEME, "stop-loss", 80);
    told.lands(`sig:${sig(3)}`, null);
    check("one its browser NAMED fills the order all the same", value(await sent(told, "ann", n, sig(3)), "the report").status === "filled");
  });

  await scene("audit: one that can be read, beside an older one that cannot", async () => {
    // Nobody else has a claim on it: it is taken. If another order of the
    // owner's could have made it, the older one may be this order's own, and
    // nothing is concluded.
    const alone = world();
    const a = await sliding(alone, "ann", MEME, "stop-loss", 80);
    alone.lands(`sig:${sig(4)}`, null, { at: a.began + 2 * SEC, seenAt: a.began + 2 * SEC });
    alone.lands(`sig:${sig(5)}`, soldShare(100), { at: a.began + 4 * SEC, seenAt: a.began + 4 * SEC });
    await searchLook(alone);
    check("no other order could have made it: it fills this one", peek(alone, a.id).fillRef === `sig:${sig(5)}`, standing(alone, a.id));

    for (const deaf of [false, true]) {
      const w = world();
      const [first, second] = await pairReady(w, MEME, "limit-sell", { sizePct: 25 }, { sizePct: 25 });
      const b = await slideOn(w, "ann", first);
      w.proofs.deaf = deaf;
      w.lands(`sig:${sig(6)}`, null, { at: b.began + 5 * SEC, seenAt: b.began + 5 * SEC });
      w.advance(10 * SEC);
      const c = await slideOn(w, "ann", second);
      w.lands(`sig:${sig(7)}`, soldShare(25), { at: c.began + 5 * SEC, seenAt: c.began + 5 * SEC });
      await watchFor(w, 40 * MIN);
      check(`${deaf ? "(a source that does not ask) " : ""}two orders could have made it: forty minutes on, both are held, and neither has been filled or let go`, [first, second].every((id) => peek(w, id).status === "filling"), standing(w, first, second));
      w.proofs.chain.find((t) => t.ref === `sig:${sig(6)}`)!.size = soldShare(25);
      await searchLook(w);
      await searchLook(w);
      check("... and once the older one can be read, each is filled by one of them", new Set([first, second].map((id) => peek(w, id).fillRef)).size === 2 && [first, second].every((id) => peek(w, id).status === "filled" && peek(w, id).fillAttempts === 1), standing(w, first, second));
    }
  });

  await scene("audit: a sale made by hand after the slide was declined", async () => {
    // Every sale of the right size in the half hour after a slide was the
    // slide's. Half sold by hand, three minutes after its owner had declined
    // it: the take profit "filled", and its stop cancelled with half the
    // position still held.
    const w = world();
    const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
    const id = await ready(w, "ann", MEME, "take-profit", 110, { sizePct: 50 });
    const s = await slideOn(w, "ann", id);
    w.advance(5 * SEC);
    value(await nothingSent(w, "ann", s, "User rejected the request"), "the report");
    const declined = w.clock.now;
    check("(the order keeps when its slide was over)", peek(w, id).fillEndedAt === declined);
    w.advance(3 * MIN);
    w.lands(`sig:${sig(1)}`, soldShare(50));
    w.advance(30 * SEC);
    w.market.live(MEME, 110);
    const next = await w.svc.beginFill("ann", id);
    check("the next slide is accepted: that sale is not the last one's", next.ok, codeOf(next));
    check("... the take profit holds no trade, and its stop is still armed", peek(w, id).fillRef === null && peek(w, stop).status === "open", `${peek(w, id).status}, ${peek(w, stop).status}`);
    check("... and the new slide starts with no end", peek(w, id).fillEndedAt === null);
    await searchLook(w);
    check("... nor is it the new slide's, which began after it", peek(w, id).status === "filling" && peek(w, stop).status === "open");
  });

  await scene("audit: how long after a slide its own trade can still land", async () => {
    // From when the slide was over, as far as anybody knows: a trade is handed
    // to its chain and lands when it lands. Then an exact line, for each way a
    // slide can end or be spoken of.
    const launchLine = 150 * SEC;
    const lines: [string, OrderAsset, number, (w: World, s: Slide) => Promise<number>, "at the next slide" | "by the watcher"][] = [
      ["its browser said that nothing was sent", MEME, launchLine, async (w, s) => {
        w.advance(5 * SEC);
        value(await nothingSent(w, "ann", s), "the report");
        return w.clock.now;
      }, "at the next slide"],
      ["nobody said a word, and the watcher let it go three minutes late", MEME, launchLine, async (w, s) => {
        w.clock.now = s.began + SILENT.launch + 3 * MIN;
        await w.svc.sweep();
        return s.began + FILL_CLAIM_TTL_MS;
      }, "at the next slide"],
      ["its browser said only that something was sent, and the watcher let it go", MEME, launchLine, async (w, s) => {
        w.advance(20 * SEC);
        value(await sent(w, "ann", s), "the report");
        const said = w.clock.now;
        w.clock.now = said + launchLine + FILL_SHOWN_WITHIN_MS + 1;
        await w.svc.sweep();
        return said;
      }, "at the next slide"],
      ["in flight, its browser having said only that something was sent", MEME, launchLine, async (w, s) => {
        w.advance(20 * SEC);
        value(await sent(w, "ann", s), "the report");
        return w.clock.now;
      }, "by the watcher"],
      ["in flight through an outage, and nobody has said a word", MEME, launchLine, async (w, s) => {
        w.proofs.down = true;
        await watchFor(w, 20 * MIN);
        w.proofs.down = false;
        return s.began + FILL_CLAIM_TTL_MS;
      }, "by the watcher"],
      // A stock buy is written down before its owner is asked to sign.
      ["a stock buy whose browser said that nothing was sent", STOCK, 15 * SEC, async (w, s) => {
        w.advance(5 * SEC);
        value(await nothingSent(w, "ann", s), "the report");
        return w.clock.now;
      }, "at the next slide"],
    ];
    for (const [what, asset, line, ends, found] of lines) {
      for (const [when, late, is] of [["on the line", 0, true], ["a millisecond past it", 1, false]] as const) {
        const w = world();
        const [kind, level, over] = asset === STOCK ? (["limit-buy", 90, { sizeUsd: 100 }] as const) : (["stop-loss", 80, {}] as const);
        const s = await sliding(w, "ann", asset, kind, level, over);
        const from = await ends(w, s);
        w.lands("intent:made-late-enough", asset === STOCK ? worth(100) : soldShare(100), { asset, side: ORDER_SIDE[kind], at: from + line + late, seenAt: from + line + late });
        w.clock.now = Math.max(w.clock.now, from + line + late) + SEC;
        const asked = w.proofs.asked.length;
        if (found === "by the watcher") await searchLook(w);
        const next = found === "by the watcher" ? null : await slideAgain(w, s.id);
        const told = w.proofs.asked.slice(asked).filter((q) => q.how === "discover")[0]?.order.notAfter;
        check(`${what}: a trade ${when} (${line / SEC} s) ${is ? "may be the slide's, and fills the order" : "is not"}`, (peek(w, s.id).status === "filled") === is && (next === null || next === (is ? "ALREADY_FILLED" : "ok")), `${standing(w, s.id)}${next === null ? "" : `, the next slide: ${next}`}`);
        check("... the search having been told the last moment itself", told === from + line, `${told === undefined ? "nothing" : (told - from) / SEC} s`);
      }
    }

    // "Nothing was sent", said long after the server would have stopped
    // waiting (nobody has looked since): the browser was at it until then.
    const slow = world();
    const x = await sliding(slow, "ann", MEME, "stop-loss", 80);
    slow.clock.now = x.began + FILL_CLAIM_TTL_MS + FILL_LANDING_MS.launch + 5 * MIN;
    slow.lands(`sig:${sig(3)}`, soldShare(100), { at: slow.clock.now - 2 * SEC, seenAt: slow.clock.now - 2 * SEC });
    check("a browser that says so at last, twelve minutes in: a trade seconds old is its slide's all the same", value(await nothingSent(slow, "ann", x), "the report").status === "filled");

    // No such line for a trade that was NAMED.
    const late = world();
    const y = await sliding(late, "ann", MEME, "stop-loss", 80);
    late.advance(5 * SEC);
    value(await nothingSent(late, "ann", y, "Transaction was not confirmed in 30 seconds"), "the report");
    late.advance(FILL_LANDING_MS.launch + 10 * MIN);
    late.lands(`sig:${sig(4)}`, soldShare(100));
    check("a trade its own browser NAMES fills it however late", value(await sent(late, "ann", y, sig(4)), "the late report").status === "filled" && late.proofs.asked.pop()?.order.notAfter === undefined);
  });

  await scene("audit: a slide in flight through an outage, and a sale made by hand in it", async () => {
    // Forty minutes in which no proof can be read. The owner sells by hand at
    // minute thirty-five. When the source is back that sale is not the slide's:
    // it filled the take profit, and its stop was cancelled.
    for (const [what, says] of [["its browser never says a word", false], ["its browser said only that something was sent", true]] as const) {
      const w = world();
      const stop = (await place(w, "ann", MEME, "stop-loss", 50)).order.id;
      const id = await ready(w, "ann", MEME, "take-profit", 110, { sizePct: 50 });
      const s = await slideOn(w, "ann", id);
      w.proofs.down = true;
      w.advance(20 * SEC);
      if (says) value(await sent(w, "ann", s), "the report");
      await watchFor(w, 34 * MIN + 40 * SEC);
      w.lands(`sig:${sig(1)}`, soldShare(50));
      await watchFor(w, 5 * MIN);
      check(`(${what}) forty minutes on, nothing has been concluded`, peek(w, id).status === "filling" && peek(w, stop).status === "open", standing(w, id));
      w.proofs.down = false;
      await searchLook(w);
      check(`(${what}) the source is back: the hand-made sale fills nothing, and the slide is let go with its warning`, peek(w, id).status === "triggered" && peek(w, id).fillRef === null && peek(w, id).attention === "unconfirmed-attempt", standing(w, id));
      check(`(${what}) ... and its stop is still armed`, peek(w, stop).status === "open", peek(w, stop).status);

      // The slide's own, landed in the outage, is still its own.
      const own = world();
      const o = await sliding(own, "ann", MEME, "take-profit", 110, { sizePct: 50 });
      own.proofs.down = true;
      own.lands(`sig:${sig(2)}`, soldShare(50), { at: o.began + 9 * SEC, seenAt: o.began + 9 * SEC });
      own.advance(20 * SEC);
      if (says) value(await sent(own, "ann", o), "the report");
      await watchFor(own, 40 * MIN);
      own.proofs.down = false;
      await searchLook(own);
      check(`(${what}) one the slide made, landed in the outage, fills it once the source is back`, peek(own, o.id).fillRef === `sig:${sig(2)}`, standing(own, o.id));
    }
  });

  await scene("audit: a warning outlives a slide that sent nothing", async () => {
    // The first slide's trade went out from a wallet that is not on the
    // account, so nobody can say whose it is. The owner is warned, slides
    // again all the same, and declines. That clean end wiped the warning, and
    // the third slide was offered as if nothing had ever happened.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.advance(5 * SEC);
    w.lands(`sig:${sig(1)}`, soldShare(100), { userId: "a wallet nobody has linked" });
    w.advance(5 * SEC);
    value(await nothingSent(w, "ann", s, "Transaction was not confirmed"), "the first report");
    check("(the first slide leaves its warning)", peek(w, s.id).attention === "unconfirmed-attempt");
    w.advance(MIN);
    w.market.live(MEME, 80);
    const second = await slideOn(w, "ann", s.id);
    check("the second slide begins with it still standing, as one about a slide before the last", peek(w, s.id).attention === "earlier-attempt");
    const during = value(await w.svc.get("ann", s.id), "the order");
    check("... and a screen is not told of it while the slide is in flight", during.status === "filling" && !JSON.stringify(during).includes("-attempt"));
    w.advance(MIN);
    const after = value(await nothingSent(w, "ann", second, "User rejected the request"), "the second report");
    check("the second is declined: the warning about the first still stands, and is said again", after.status === "triggered" && flagged(w, after) === "earlier-attempt", `${after.status}, ${flagged(w, after)}`);
    // The looks that go on are for the second. That there is no such trade says nothing
    // of the first, whichever of them it is that finds out.
    w.market.live(MEME, 100);
    for (let t = 0; t < 7 * 60; t += 10) await look(w, 10 * MIN);
    check("... and however often that one's is looked for and not found, for good", peek(w, s.id).status === "open" && flagged(w, peek(w, s.id)) === "earlier-attempt", standing(w, s.id));
    await reach(w, MEME, s.id, 80);

    // A third slide that trades has nothing to do with it.
    w.market.live(MEME, 80);
    const third = await slideOn(w, "ann", s.id);
    w.lands(`sig:${sig(2)}`, soldShare(100));
    const filled = value(await sent(w, "ann", third, sig(2)), "the third report");
    check("one that trades fills the order", filled.status === "filled" && filled.fill.ref === `sig:${sig(2)}`);

    // A slide the SERVER lets go, its own trade shown to be none, settles
    // nothing about the one before it either.
    const failed = world();
    const f1 = await sliding(failed, "ann", MEME, "stop-loss", 80);
    failed.lands(`sig:${sig(1)}`, soldShare(100), { userId: "a wallet nobody has linked" });
    failed.advance(5 * SEC);
    value(await nothingSent(failed, "ann", f1, "Transaction was not confirmed"), "the first report");
    failed.advance(MIN);
    failed.market.live(MEME, 80);
    const f2 = await slideOn(failed, "ann", f1.id);
    failed.proofs.ofRef.set(`sig:${sig(2)}`, { state: "rejected", why: "the trade failed on chain" });
    failed.advance(5 * SEC);
    const told = value(await sent(failed, "ann", f2, sig(2)), "the second report");
    check("a second slide whose trade failed on chain: ready again, with the warning about the first still standing", told.status === "triggered" && flagged(failed, told) === "earlier-attempt", `${told.status}, ${flagged(failed, told)}`);

    // What settles it is the answer that there is no such trade.
    const settled = world();
    const t = await sliding(settled, "ann", MEME, "stop-loss", 80);
    settled.proofs.down = true;
    settled.advance(5 * SEC);
    value(await nothingSent(settled, "ann", t), "the report");
    check("(the source is down when a slide ends: warned)", peek(settled, t.id).attention === "unconfirmed-attempt");
    settled.proofs.down = false;
    settled.advance(10 * SEC);
    settled.market.live(MEME, 80);
    const again = await slideOn(settled, "ann", t.id);
    check("a source that answers again, and has no such trade, settles it: the next slide begins with no warning", peek(settled, t.id).attention === null);
    settled.advance(5 * SEC);
    check("... and one that is declined then leaves none", flagged(settled, value(await nothingSent(settled, "ann", again, "User rejected the request"), "the report")) === null);
  });

  await scene("audit: the trade of a slide that was let go, found long after", async () => {
    // Past half an hour nobody looked any more: the source had been down when
    // the slide ended, and came back later. The next slide went through on top
    // of the trade.
    async function dark(): Promise<{ w: World; id: string; began: number }> {
      const w = world();
      const s = await sliding(w, "ann", MEME, "stop-loss", 80);
      w.lands(`sig:${sig(1)}`, soldShare(100), { at: s.began + 9 * SEC, seenAt: s.began + 9 * SEC });
      w.proofs.down = true;
      w.advance(20 * SEC);
      value(await nothingSent(w, "ann", s, "Transaction was not confirmed"), "the report");
      return { w, id: s.id, began: s.began };
    }
    /** ... and one that left no warning: its trade had not landed yet at the
     *  one look, and its owner put the phone away. */
    async function quiet(): Promise<{ w: World; id: string; began: number }> {
      const w = world();
      const s = await sliding(w, "ann", MEME, "stop-loss", 80);
      w.advance(20 * SEC);
      w.lands(`sig:${sig(1)}`, soldShare(100), { at: s.began + 26 * SEC, seenAt: s.began + 28 * SEC });
      value(await nothingSent(w, "ann", s, "Transaction was not confirmed"), "the report");
      return { w, id: s.id, began: s.began };
    }
    const a = await dark();
    a.w.clock.now = a.began + PRIOR_SLIDE_WAIT_MS;
    check("half an hour after it, the source still down: the next slide waits", (await slideAgain(a.w, a.id)) === "BUSY" && peek(a.w, a.id).fillAttempts === 1);
    a.w.proofs.down = false;
    a.w.clock.now = a.began + 40 * MIN;
    check("forty minutes after it, the source back: its trade is looked for, and fills the order", (await slideAgain(a.w, a.id)) === "ALREADY_FILLED");
    check("... which was slid on once", peek(a.w, a.id).fillRef === `sig:${sig(1)}` && peek(a.w, a.id).fillAttempts === 1);

    const still = await dark();
    still.w.clock.now = still.began + PRIOR_SLIDE_WAIT_MS + 1;
    still.w.market.live(MEME, 80);
    const through = await still.w.svc.beginFill("ann", still.id);
    check("past half an hour, with a source that is still down, nobody is held up any longer", through.ok, codeOf(through));
    check("... and the warning is kept through that slide", peek(still.w, still.id).attention === "earlier-attempt" && flagged(still.w, value(await nothingSent(still.w, "ann", { id: still.id, claimId: through.ok ? through.value.claimId : "", began: 0 }), "the report")) === "earlier-attempt");

    // Warned or not: a trade that landed just after the one look left no
    // warning, and forty minutes later nobody looked for it.
    for (const [who, make, warned] of [["a slide that left a warning", dark, true], ["a slide that left none", quiet, false]] as const) {
      const later = await make();
      later.w.proofs.down = false;
      check(`(${who})`, peek(later.w, later.id).status === "triggered" && (peek(later.w, later.id).attention !== null) === warned, standing(later.w, later.id));
      later.w.clock.now = later.began + 45 * MIN;
      check(`${who}: three quarters of an hour after it, its trade is looked for, and fills the order`, (await slideAgain(later.w, later.id)) === "ALREADY_FILLED" && peek(later.w, later.id).fillAttempts === 1, standing(later.w, later.id));
      for (const [what, after, looked] of [["six hours after it", 0, true], ["a millisecond later", 1, false]] as const) {
        const old = await make();
        old.w.proofs.down = false;
        old.w.clock.now = old.began + PRIOR_SLIDE_SEARCH_MS + after;
        const asked = old.w.proofs.asked.length;
        const next = await slideAgain(old.w, old.id);
        check(`${who}: ${what} its trade is ${looked ? "still looked for" : "looked for no more"}`, old.w.proofs.asked.length === asked + (looked ? 1 : 0) && next === (looked ? "ALREADY_FILLED" : "ok"), next);
      }
    }
    // A slide that left no warning holds nobody up for a source that is down;
    // for a trade that is there and cannot be judged it does, half an hour.
    const free = await quiet();
    free.w.proofs.down = true;
    free.w.advance(MIN);
    check("with no warning, a source that is down holds nobody up", (await slideAgain(free.w, free.id)) === "ok");
    for (const [what, after, code] of [["half an hour after a slide", 0, "BUSY"], ["a millisecond later", 1, "ok"]] as const) {
      const unread = await quiet();
      unread.w.proofs.chain[0].size = null;
      unread.w.clock.now = unread.began + PRIOR_SLIDE_WAIT_MS + after;
      const next = await slideAgain(unread.w, unread.id);
      check(`${what}, a trade that is there and cannot be judged ${code === "BUSY" ? "holds the next one up" : "holds it up no longer"}`, next === code, next);
    }
  });

  await scene("audit: past half an hour, a trade of the right size that the search has just seen", async () => {
    // For half an hour the next slide waits for what cannot be told; after
    // that it goes ahead. It did so over trades it had in hand: a third buy
    // for two orders. (Three ways to it, each asked for on both sides of the
    // half hour. $100 and $100, slid ten seconds apart.)
    const buys = { sizeUsd: 100 };
    const at = (w: World, from: number, ms: number) => void (w.clock.now = from + ms);
    for (const [when, after] of [["29 minutes after its last slide", 29 * MIN], ["31 minutes after it", 31 * MIN], ["an hour and a half after it", 90 * MIN]] as const) {
      // One: the other slide is still in flight, through an outage; it is
      // settled at the watcher's next look.
      const w = world();
      const [a, b] = await pairReady(w, MEME, "limit-buy", buys, buys);
      const x = await slideOn(w, "ann", a);
      w.proofs.down = true;
      w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: x.began + 5 * SEC, seenAt: x.began + 5 * SEC });
      w.advance(10 * SEC);
      const y = await slideOn(w, "ann", b);
      w.lands(`sig:${sig(2)}`, worth(100), { side: "buy", at: y.began + 5 * SEC, seenAt: y.began + 5 * SEC });
      w.advance(20 * SEC);
      value(await nothingSent(w, "ann", y, "RPC error"), "the second's report");
      at(w, y.began, after);
      w.proofs.down = false;
      const first = await slideAgain(w, b);
      check(`${when}, another slide about to be settled may have made it: the next slide waits`, first === "BUSY" && peek(w, b).fillAttempts === 1 && peek(w, a).status === "filling", `${first}; ${standing(w, a, b)}`);
      await searchLook(w);
      const then = await slideAgain(w, b);
      check("... until that one is settled, and then each order is filled by one of the two trades", then === "ALREADY_FILLED" && new Set([a, b].map((id) => peek(w, id).fillRef)).size === 2 && [a, b].every((id) => peek(w, id).fillAttempts === 1), `${then}; ${standing(w, a, b)}`);
    }
    for (const [when, after, code] of [["half an hour after its last slide", PRIOR_SLIDE_WAIT_MS, "BUSY"], ["a millisecond later", PRIOR_SLIDE_WAIT_MS + 1, "ALREADY_FILLED"]] as const) {
      // Two: an older trade whose size nobody can ever read.
      const w = world();
      const [a, b] = await pairReady(w, MEME, "limit-buy", buys, buys);
      const x = await slideOn(w, "ann", a);
      w.lands(`sig:${sig(1)}`, null, { side: "buy", at: x.began + 5 * SEC, seenAt: x.began + 5 * SEC });
      w.advance(10 * SEC);
      const y = await slideOn(w, "ann", b);
      w.lands(`sig:${sig(2)}`, worth(100), { side: "buy", at: y.began + 5 * SEC, seenAt: y.began + 5 * SEC });
      w.advance(10 * SEC);
      value(await nothingSent(w, "ann", x, "RPC error"), "the first's report");
      value(await nothingSent(w, "ann", y, "RPC error"), "the second's report");
      at(w, y.began, after);
      const next = await slideAgain(w, b);
      check(`an older trade that nobody can read, and one of the right size: ${when} the next slide ${code === "BUSY" ? "waits" : "is refused, for that one fills the order"}`, next === code && peek(w, b).fillAttempts === 1 && peek(w, b).fillRef === (code === "BUSY" ? null : `sig:${sig(2)}`), `${next}; ${standing(w, a, b)}`);

      // Three: a stock buy that is stuck on its way, until a person sees to it.
      for (const own of [true, false]) {
        const s = world();
        const [c, d] = await pairReady(s, STOCK, "limit-buy", buys, buys);
        const u = await slideOn(s, "ann", c);
        s.lands("intent:stuck-on-its-way", worth(100), { asset: STOCK, side: "buy", at: u.began + 2 * SEC, seenAt: u.began + 5 * 24 * 60 * MIN });
        s.advance(10 * SEC);
        const v = await slideOn(s, "ann", d);
        if (own) s.lands("intent:settled-long-ago", worth(100), { asset: STOCK, side: "buy", at: v.began + 2 * SEC, seenAt: v.began + 30 * SEC });
        s.advance(10 * SEC);
        value(await nothingSent(s, "ann", u, "RPC error"), "the first's report");
        value(await nothingSent(s, "ann", v, "RPC error"), "the second's report");
        at(s, v.began, after);
        const then = await slideAgain(s, d);
        const want = code === "BUSY" || !own ? "BUSY" : "ALREADY_FILLED";
        check(
          `a stock buy that is stuck on its way, and ${own ? "one of the right size that has settled" : "no other"}: ${when} the next slide ${want === "BUSY" ? "waits: a second buy would be paid for" : "is refused, for that one fills the order"}`,
          then === want && peek(s, d).fillAttempts === 1 && (want === "ALREADY_FILLED" ? peek(s, d).fillRef === "intent:settled-long-ago" : peek(s, d).attention === "unconfirmed-attempt"),
          `${then}; ${standing(s, c, d)}`
        );
        // For as long as a search reaches back.
        if (own || code === "BUSY") continue;
        at(s, v.began, PRIOR_SLIDE_SEARCH_MS);
        const still = await slideAgain(s, d);
        at(s, v.began, PRIOR_SLIDE_SEARCH_MS + 1);
        const gone = await slideAgain(s, d);
        check("... for six hours after its last slide, and a millisecond later it goes ahead, its warning kept", still === "BUSY" && gone === "ok" && peek(s, d).attention === "earlier-attempt", `${still}, ${gone}`);
      }
    }
  });

  await scene("audit: a warning left while the next slide was being looked into", async () => {
    // The next slide had read the order: ready, nothing to warn of. Before it
    // was claimed, the last one's browser named a trade, late: the slide was
    // taken back, and let go again with a warning. The new slide was then
    // accepted over a warning that nobody had read, and wiped it.
    const w = world();
    const s = await sliding(w, "ann", MEME, "stop-loss", 80);
    w.advance(5 * SEC);
    value(await nothingSent(w, "ann", s, "Transaction was not confirmed"), "the report");
    check("(ready again, with nothing to warn of)", peek(w, s.id).status === "triggered" && peek(w, s.id).attention === null);
    w.advance(20 * SEC);
    w.market.live(MEME, 80);
    let taken: string | null = null;
    w.store.beforeNext("move", async () => {
      value(await sent(w, "ann", s, sig(1)), "the late report");
      taken = peek(w, s.id).status;
      // It shows: a sale of this asset, by a wallet nobody has linked.
      w.lands(`sig:${sig(1)}`, soldShare(100), { userId: "a wallet nobody has linked" });
      w.advance(FILL_CHECK_EVERY_MS);
      await w.svc.sweep();
    }, { orderId: s.id });
    const next = await w.svc.beginFill("ann", s.id);
    check("(in between, the last slide is taken back, and let go with a warning)", taken === "filling" && w.store.armed() === 0 && eq(names(w, s.id).slice(-3), ["recovered", "released", "released"]), show(names(w, s.id)));
    refusedWith("the new slide is refused", next, "BUSY");
    check("... no slide was made, and the warning stands", peek(w, s.id).status === "triggered" && peek(w, s.id).attention === "unconfirmed-attempt" && peek(w, s.id).fillAttempts === 1 && peek(w, s.id).fillClaimId === null, standing(w, s.id));
    w.advance(20 * SEC);
    w.market.live(MEME, 80);
    const read = await w.svc.beginFill("ann", s.id);
    check("asked for again, by an owner who has been shown it, it is accepted, with the warning kept", read.ok && peek(w, s.id).attention === "earlier-attempt", codeOf(read));
  });

  await scene("audit: a found trade and two slides that could have made it", async () => {
    // Both sizes take it, neither browser has named anything: it goes to the
    // order it is closest to, whichever is asked about first.
    const sells = (pct: number): Record<string, unknown> => ({ sizePct: pct });
    const buys = (usd: number): Record<string, unknown> => ({ sizeUsd: usd });
    const sellsFor = (usd: number): Record<string, unknown> => ({ sizePct: undefined, sizeUsd: usd });
    const cases: [string, OrderKind, Record<string, unknown>, Record<string, unknown>, TradeSize, 0 | 1][] = [
      ["29% sold, of orders for 25% and 30%", "limit-sell", sells(25), sells(30), soldShare(29), 1],
      ["26% sold, of the same two", "limit-sell", sells(25), sells(30), soldShare(26), 0],
      ["$118 bought, of orders for $100 and $120", "limit-buy", buys(100), buys(120), worth(118), 1],
      ["$101 bought, of the same two", "limit-buy", buys(100), buys(120), worth(101), 0],
      ["$135 brought in, of sells for $100 and $140", "limit-sell", sellsFor(100), sellsFor(140), worth(135), 1],
      ["$110 brought in, of the same two", "limit-sell", sellsFor(100), sellsFor(140), worth(110), 0],
      ["$100 brought in, of sells for $100 and $190", "limit-sell", sellsFor(100), sellsFor(190), worth(100), 0],
    ];
    for (const [what, kind, one, two, size, wins] of cases) {
      for (const first of [0, 1] as const) {
        const w = world();
        const ids = await pairReady(w, MEME, kind, one, two);
        await slideOn(w, "ann", ids[first]);
        w.advance(2 * SEC);
        const last = await slideOn(w, "ann", ids[1 - first]);
        w.lands(`sig:${sig(1)}`, size, { side: ORDER_SIDE[kind], at: last.began + 2 * SEC });
        w.clock.now = last.began + FILL_CLAIM_TTL_MS + 1;
        await w.svc.sweep();
        const [right, wrong] = [ids[wins], ids[1 - wins]];
        check(`${what}, the ${first ? "larger" : "smaller"} slid on first: it fills the closer one`, peek(w, right).fillRef === `sig:${sig(1)}`, standing(w, right));
        w.clock.now = last.began + SILENT.launch + 1;
        await w.svc.sweep();
        check("... and the other is let go in its own time, and warned", peek(w, wrong).status === "triggered" && peek(w, wrong).fillRef === null && peek(w, wrong).attention === "unconfirmed-attempt", standing(w, wrong));
      }
    }

    // Nothing to choose between the sizes: a slide that was accepted before the
    // trade was made comes before one accepted after it, however near (its own
    // can only seem to be older, by what two clocks differ); then the nearest.
    for (const [what, second, at, wins] of [
      ["made eight seconds after one slide and four before the other", 12 * SEC, 8 * SEC, 0],
      ["made after both, and nearer the second", 12 * SEC, 15 * SEC, 1],
      ["made before both, and nearer the first (two clocks)", 12 * SEC, -2 * SEC, 0],
    ] as const) {
      for (const asked of [0, 1] as const) {
        const w = world();
        const ids = await pairReady(w, MEME, "limit-buy", buys(100), buys(100));
        // (Whichever of the two was placed first.)
        const [one, other] = asked ? [ids[1], ids[0]] : ids;
        const a = await slideOn(w, "ann", one);
        w.advance(second);
        await slideOn(w, "ann", other);
        w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: a.began + at, seenAt: a.began + 20 * SEC });
        await watchFor(w, SILENT.launch + MIN);
        const [right, wrong] = wins ? [other, one] : [one, other];
        check(`two slides of one size, and a trade ${what}: it fills the ${wins ? "second" : "first"}, and the other is let go and warned`, peek(w, right).fillRef === `sig:${sig(1)}` && peek(w, wrong).status === "triggered" && peek(w, wrong).attention === "unconfirmed-attempt", standing(w, one, other));
      }
    }

    // Slid in the very same moment, there is nothing at all to choose between
    // them: one of the two has it, the same one whoever is asked about first.
    const won: string[] = [];
    for (const asked of [0, 1] as const) {
      const w = world();
      const ids = await pairReady(w, MEME, "limit-buy", buys(100), buys(100));
      const [a] = [await slideOn(w, "ann", ids[0]), await slideOn(w, "ann", ids[1])];
      w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: a.began + 2 * SEC, seenAt: a.began + 3 * SEC });
      w.clock.now = a.began + FILL_CLAIM_TTL_MS + MIN;
      // (The one looked at longest ago is asked about first.)
      await w.store.stampChecked([ids[asked]], w.clock.now - 3 * MIN, null);
      await w.store.stampChecked([ids[1 - asked]], w.clock.now - 2 * MIN, null);
      await w.svc.sweep();
      won.push(ids.map((id) => (peek(w, id).fillRef ? "filled" : peek(w, id).status)).join());
    }
    check("two slides of one size made in the same moment, and one trade: one of them has it, the same one whichever is asked about first", won[0] === won[1] && won[0].split(",").filter((s) => s === "filled").length === 1, won.join(" / "));

    // Each made one, and no browser names any. Whichever lands first and
    // whoever was slid on first, two trades fill two orders, each slid on
    // once; and where the sizes tell them apart, each by its own.
    const wrong: string[] = [];
    let ways = 0;
    for (const [what, kind, one, two, apart] of [
      ["$100 and $120", "limit-buy", buys(100), buys(120), true],
      ["$100 and $190", "limit-buy", buys(100), buys(190), true],
      ["sells for $100 and $190", "limit-sell", sellsFor(100), sellsFor(190), true],
      ["25% and 30%", "limit-sell", sells(25), sells(30), true],
      ["50% and 60%", "limit-sell", sells(50), sells(60), true],
      ["$100 and $104", "limit-buy", buys(100), buys(104), false],
      ["25% and 25%", "limit-sell", sells(25), sells(25), false],
    ] as [string, OrderKind, Record<string, unknown>, Record<string, unknown>, boolean][]) {
      for (const first of [0, 1] as const) {
        for (const landsFirst of [0, 1] as const) {
          for (const says of ["neither says a word", "both say only that something was sent"] as const) {
            ways += 1;
            const w = world();
            const ids = await pairReady(w, MEME, kind, one, two);
            const a = await slideOn(w, "ann", ids[first]);
            w.advance(3 * SEC);
            const b = await slideOn(w, "ann", ids[1 - first]);
            for (const i of [0, 1] as const) {
              const at = b.began + (i === landsFirst ? 5 : 11) * SEC;
              w.lands(`sig:${sig(i + 1)}`, sizeOf(peek(w, ids[i])), { side: ORDER_SIDE[kind], at, seenAt: at });
            }
            w.advance(15 * SEC);
            if (says !== "neither says a word") for (const s of [a, b]) value(await sent(w, "ann", s), "a report");
            await watchFor(w, FILL_CLAIM_TTL_MS + 2 * MIN);
            const both = new Set(ids.map((id) => peek(w, id).fillRef));
            const right = ids.every((id, i) => peek(w, id).status === "filled" && peek(w, id).fillAttempts === 1 && (!apart || peek(w, id).fillRef === `sig:${sig(i + 1)}`)) && both.size === 2;
            if (!right) wrong.push(`${what}, order ${first + 1} slid first, trade ${landsFirst + 1} landed first, ${says}: ${standing(w, ...ids)}`);
          }
        }
      }
    }
    check(`two slides, two trades, and nobody to say which is whose (${ways} ways): two filled orders, and each by its own where the sizes tell`, ways === 56 && wrong.length === 0, `${wrong.length} went wrong: ${wrong.slice(0, 3).join(" ;; ")}`);
  });

  await scene("audit: a trade that lands after its slide was let go, and another slide in flight", async () => {
    // The $100 slide's browser gave up on it before it had landed. It landed.
    // The $190 slide, whose browser is gone, took it (a hundred dollars was
    // enough of it), and the $100 order was traded a second time.
    for (const [what, kind, size] of [
      ["buys", "limit-buy", (usd: number) => ({ sizeUsd: usd })],
      ["sells in dollars", "limit-sell", (usd: number) => ({ sizePct: undefined, sizeUsd: usd })],
    ] as [string, OrderKind, (usd: number) => Record<string, unknown>][]) {
      const sale = kind === "limit-sell";
      const w = world();
      const [small, large] = await pairReady(w, MEME, kind, size(100), size(190));
      const s = await slideOn(w, "ann", small);
      w.advance(20 * SEC);
      value(await nothingSent(w, "ann", s, "Transaction was not confirmed"), "the small one's report");
      check(`(${what}: looked for, not there: ready again)`, peek(w, small).status === "triggered" && peek(w, small).attention === null);
      w.advance(5 * SEC);
      const l = await slideOn(w, "ann", large);
      w.advance(5 * SEC);
      w.lands(`sig:${sig(1)}`, worth(100), { side: ORDER_SIDE[kind] });
      await watchFor(w, 3 * MIN);
      check(`${what}: the $190 slide does not take the $100 one's trade`, peek(w, large).status === "filling" && peek(w, large).fillRef === null, standing(w, large));
      if (sale) {
        refusedWith(`${what}: while the $190 slide's browser may still name it, the $100 order's next slide waits`, await w.svc.beginFill("ann", small), "BUSY", SLIDE_CHECKING);
        check("... having claimed nothing", peek(w, small).status === "triggered" && peek(w, small).fillAttempts === 1);
      }
      w.clock.now = l.began + SILENT.launch + 1;
      await w.svc.sweep();
      check(`${what}: the $190 slide is let go in its own time, and warned`, peek(w, large).status === "triggered" && peek(w, large).fillRef === null && peek(w, large).attention === "unconfirmed-attempt", standing(w, large));
      check(`${what}: the $100 order's next slide finds its trade`, (await slideAgain(w, small)) === "ALREADY_FILLED", standing(w, small));
      check("... and it is filled by it, having been slid on once", peek(w, small).fillRef === `sig:${sig(1)}` && peek(w, small).fillAttempts === 1);
    }

    // Two of one size. The one in flight does not take the other's while its
    // own browser may still name one: it does, a moment later, and each order
    // has its own. (Taken at once, the late trade cancelled the take profit's
    // stop before the take profit had traded.)
    const alive = world();
    const [gone, now] = await pairReady(alive, MEME, "limit-sell", { sizePct: 25 }, { sizePct: 25 });
    const g = await slideOn(alive, "ann", gone);
    alive.advance(20 * SEC);
    value(await nothingSent(alive, "ann", g, "Transaction was not confirmed"), "the first's report");
    const n = await slideOn(alive, "ann", now);
    alive.advance(5 * SEC);
    alive.lands(`sig:${sig(2)}`, soldShare(25));
    await searchLook(alive);
    check("a late trade of a let-go order, and a slide of the same size whose browser may still name its own: it waits", peek(alive, now).status === "filling" && peek(alive, now).fillRef === null, standing(alive, now));
    alive.lands(`sig:${sig(3)}`, soldShare(25));
    check("... and is filled by the one its browser names", value(await sent(alive, "ann", n, sig(3)), "the second's report").fill.ref === `sig:${sig(3)}`);
    check("... and the first, at its next slide, by its own", (await slideAgain(alive, gone)) === "ALREADY_FILLED" && peek(alive, gone).fillRef === `sig:${sig(2)}`, standing(alive, gone, now));

    // An order that ended unproved has a claim like one that was let go.
    const dead = world();
    const [failed, live] = await pairReady(dead, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 120 });
    dead.proofs.down = true;
    const f = await slideOn(dead, "ann", failed);
    dead.lands(`sig:${sig(4)}`, worth(100), { side: "buy", at: f.began + 100 * SEC, seenAt: f.began + 100 * SEC });
    dead.advance(MIN);
    await slideOn(dead, "ann", live);
    dead.clock.now = f.began + FILL_LONGEST_MS + 1;
    await dead.svc.sweep();
    check("(six hours of a source that is down: the first has failed, the second is still in flight)", peek(dead, failed).status === "failed" && peek(dead, live).status === "filling", standing(dead, failed, live));
    dead.proofs.down = false;
    await searchLook(dead);
    check("a trade that is clearly nearer the FAILED order's size does not fill the other", peek(dead, live).fillRef === null && peek(dead, live).status === "triggered" && peek(dead, live).attention === "unconfirmed-attempt", standing(dead, live));
  });

  await scene("audit: an order that is about to be slid on again, and a trade that could be another's", async () => {
    // Confirmations are failing: the browsers of two orders of one size both
    // said that nothing was sent, and both had traded. Held against each trade
    // on its own, the OTHER order was the better one both times; it can take
    // only one of them. The first was slid on a second time, on top of its own
    // trade: three buys for two orders.
    for (const [what, one, two, coin] of [
      ["two orders for $100", 100, 100, 1],
      ["orders for $100 and $106, and a coin worth 6% more by the time it is read", 100, 106, 1.06],
      ["orders for $100 and $130, and a coin worth 15% more by the time it is read", 100, 130, 1.15],
    ] as const) {
      const w = world();
      const ids = await pairReady(w, MEME, "limit-buy", { sizeUsd: one }, { sizeUsd: two });
      const t0 = w.clock.now;
      const a = await slideOn(w, "ann", ids[0]);
      w.clock.now = t0 + 18 * SEC;
      value(await nothingSent(w, "ann", a, "RPC error"), "the first's report");
      w.clock.now = t0 + 28 * SEC;
      const b = await slideOn(w, "ann", ids[1]);
      w.clock.now = t0 + 46 * SEC;
      value(await nothingSent(w, "ann", b, "RPC error"), "the second's report");
      w.lands(`sig:${sig(1)}`, worth(one * coin), { side: "buy", at: t0 + 50 * SEC, seenAt: t0 + 50 * SEC });
      w.lands(`sig:${sig(2)}`, worth(two * coin), { side: "buy", at: t0 + 60 * SEC, seenAt: t0 + 60 * SEC });
      w.clock.now = t0 + 70 * SEC;
      const next = [await slideAgain(w, ids[0])];
      w.advance(20 * SEC);
      next.push(await slideAgain(w, ids[1]));
      check(`${what}, both landed after both browsers had given up: neither is slid on again, and each is filled by one of the two`, next.every((c) => c === "ALREADY_FILLED") && new Set(ids.map((id) => peek(w, id).fillRef)).size === 2, `the next slides: ${next.join(", ")}; ${standing(w, ...ids)}`);
    }

    // The first is still in flight, its browser gone; the proof's source has
    // been down, and is back before the watcher has looked again.
    const back = world();
    const pair = await pairReady(back, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const x = await slideOn(back, "ann", pair[0]);
    back.proofs.down = true;
    back.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: x.began + 5 * SEC, seenAt: x.began + 5 * SEC });
    back.advance(10 * SEC);
    const y = await slideOn(back, "ann", pair[1]);
    back.lands(`sig:${sig(2)}`, worth(100), { side: "buy", at: y.began + 10 * SEC, seenAt: y.began + 10 * SEC });
    back.advance(90 * SEC);
    value(await nothingSent(back, "ann", y, "RPC error"), "the second's report");
    await watchFor(back, 3 * MIN);
    back.clock.now = x.began + FILL_CLAIM_TTL_MS + 5 * SEC;
    back.proofs.down = false;
    const early = await slideAgain(back, pair[1]);
    check("the other is in flight, and nobody can name its trade any more: the next slide waits for it to be settled", early === "BUSY" && peek(back, pair[1]).fillAttempts === 1, `${early}; ${standing(back, ...pair)}`);
    await searchLook(back);
    const after = await slideAgain(back, pair[1]);
    check("... which the watcher does, and then each is filled by one of the two that landed", after === "ALREADY_FILLED" && new Set(pair.map((id) => peek(back, id).fillRef)).size === 2 && pair.every((id) => peek(back, id).status === "filled" && peek(back, id).fillAttempts === 1), `${after}; ${standing(back, ...pair)}`);

    // One trade, and two orders it fits as well: the other was declined in the
    // wallet, a moment before it landed, and nobody will ever slide on it
    // again. The order that made it was slid on on top of it, with no warning.
    const one = world();
    const two = await pairReady(one, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const p = await slideOn(one, "ann", two[0]);
    one.advance(18 * SEC);
    value(await nothingSent(one, "ann", p, "RPC error"), "the first's report");
    one.advance(10 * SEC);
    const q = await slideOn(one, "ann", two[1]);
    one.advance(4 * SEC);
    value(await nothingSent(one, "ann", q, "User rejected the request"), "the second's report");
    one.advance(8 * SEC);
    one.lands(`sig:${sig(1)}`, worth(100), { side: "buy" });
    one.advance(20 * SEC);
    const asks = await slideAgain(one, two[0]);
    check("a trade that fits two orders as well as each other fills the one that is about to be slid on again", asks === "ALREADY_FILLED" && peek(one, two[0]).fillRef === `sig:${sig(1)}`, `${asks}; ${standing(one, ...two)}`);
    check("... and nothing is left for the other, which can be slid on", (await slideAgain(one, two[1])) === "ok");

    // What fits another order's SIZE better is still left to that order.
    for (const [what, kind, one, two] of [
      ["$120 bought, of let-go orders for $100 and $120", "limit-buy", { sizeUsd: 100 }, { sizeUsd: 120 }],
      ["$120 brought in, of let-go sells for $90 and $120", "limit-sell", { sizePct: undefined, sizeUsd: 90 }, { sizePct: undefined, sizeUsd: 120 }],
    ] as [string, OrderKind, Record<string, unknown>, Record<string, unknown>][]) {
      const sizes = world();
      const [small, large] = await pairReady(sizes, MEME, kind, one, two);
      const u = await slideOn(sizes, "ann", small);
      sizes.advance(18 * SEC);
      value(await nothingSent(sizes, "ann", u, "User rejected the request"), "the small one's report");
      sizes.advance(10 * SEC);
      const v = await slideOn(sizes, "ann", large);
      sizes.advance(18 * SEC);
      value(await nothingSent(sizes, "ann", v, "RPC error"), "the large one's report");
      sizes.advance(4 * SEC);
      sizes.lands(`sig:${sig(1)}`, worth(120), { side: ORDER_SIDE[kind] });
      sizes.advance(20 * SEC);
      check(`${what}: the smaller one's next slide goes on past it`, (await slideAgain(sizes, small)) === "ok" && peek(sizes, small).fillRef === null, standing(sizes, small));
      check("... and the larger one's finds it", (await slideAgain(sizes, large)) === "ALREADY_FILLED" && peek(sizes, large).fillRef === `sig:${sig(1)}`, standing(sizes, large));
    }
  });

  await scene("audit: who has a claim on a found trade, and for how long", async () => {
    // An order that was let go has one on what was made in its slide's time,
    // and on nothing later: another order's trade is not held up for it.
    const w = world();
    const [old, mine] = await pairReady(w, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const a = await slideOn(w, "ann", old);
    w.advance(5 * SEC);
    value(await nothingSent(w, "ann", a, "User rejected the request"), "the first's report");
    w.clock.now = peek(w, old).fillEndedAt! + FILL_LANDING_MS.launch;
    w.market.live(MEME, peek(w, mine).levelUsd);
    const b = await slideOn(w, "ann", mine);
    w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: b.began + SEC, seenAt: b.began + 2 * SEC });
    await searchLook(w);
    check("a trade made after another order's slide could have made one is taken at the first look for it", peek(w, mine).fillRef === `sig:${sig(1)}`, standing(w, old, mine));

    // Nor on one from before its own slide: that one waits for nobody either.
    const before = world();
    const [first, second] = await pairReady(before, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const f = await slideOn(before, "ann", first);
    before.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: f.began + 2 * SEC, seenAt: f.began + 40 * SEC });
    before.clock.now = f.began + 2 * SEC + FILL_DISCOVER_SKEW_MS + SEC;
    await slideOn(before, "ann", second);
    before.clock.now = f.began + 45 * SEC;
    await searchLook(before);
    check("a trade made before another order was slid on is taken at the first look for it", peek(before, first).fillRef === `sig:${sig(1)}` && peek(before, second).status === "filling", standing(before, first, second));

    // A browser that says that nothing was sent will name nothing: between two
    // orders that were let go it is decided there and then.
    const both = world();
    const [x, y] = await pairReady(both, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const gone = await slideOn(both, "ann", x);
    both.advance(5 * SEC);
    value(await nothingSent(both, "ann", gone, "RPC error"), "the first's report");
    both.advance(5 * SEC);
    const now = await slideOn(both, "ann", y);
    both.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: now.began + 2 * SEC, seenAt: now.began + 3 * SEC });
    both.lands(`sig:${sig(2)}`, worth(100), { side: "buy", at: now.began + 8 * SEC, seenAt: now.began + 9 * SEC });
    both.advance(15 * SEC);
    const said = value(await nothingSent(both, "ann", now, "RPC error"), "the second's report");
    check("two trades, one order let go, and the other's browser says just now that nothing was sent: it is filled there and then", said.status === "filled" && peek(both, x).status === "triggered", standing(both, x, y));
    check("... and the first, at its next slide, by the other trade", (await slideAgain(both, x)) === "ALREADY_FILLED" && new Set([x, y].map((id) => peek(both, id).fillRef)).size === 2, standing(both, x, y));

    // One in flight comes before one whose browser said that nothing was sent,
    // though the trade was made nearer to that one's slide.
    const flying = world();
    const [silent, denied] = await pairReady(flying, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const long = await slideOn(flying, "ann", silent);
    flying.advance(20 * SEC);
    const no = await slideOn(flying, "ann", denied);
    flying.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: no.began + 2 * SEC, seenAt: no.began + 10 * SEC });
    flying.advance(4 * SEC);
    value(await nothingSent(flying, "ann", no, "User rejected the request"), "the second's report");
    flying.clock.now = long.began + FILL_CLAIM_TTL_MS + 1;
    await flying.svc.sweep();
    check("a trade that is either's: the one in flight has it, not the one whose browser said that nothing was sent", peek(flying, silent).fillRef === `sig:${sig(1)}` && peek(flying, denied).status === "triggered", standing(flying, silent, denied));
    check("... whose next slide is accepted: there is nothing left for it", (await slideAgain(flying, denied)) === "ok", standing(flying, silent, denied));

    // The search has found one its owner made by hand; before it is written
    // down, the slide's own browser names the slide's. The browser is right.
    const named = world();
    const n = await sliding(named, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    named.lands(`sig:${sig(7)}`, worth(100), { side: "buy", at: n.began + 3 * SEC, seenAt: n.began + 4 * SEC });
    named.advance(10 * SEC);
    named.proofs.during = async () => void value(await sent(named, "ann", n, sig(8)), "the report");
    await searchLook(named);
    check("one made by hand is found as the slide's own browser names another: it does not fill the order", peek(named, n.id).status === "filling" && peek(named, n.id).fillReportedRef === `sig:${sig(8)}`, standing(named, n.id));
    named.lands(`sig:${sig(8)}`, worth(100), { side: "buy" });
    await look(named);
    check("... which is filled by the one that was named", peek(named, n.id).fillRef === `sig:${sig(8)}`, standing(named, n.id));

    // One order, whose own stock buy is slow, and a buy of the same size its
    // owner makes by hand meanwhile, which settles first.
    const slow = world();
    const s = await sliding(slow, "ann", STOCK, "limit-buy", 90, { sizeUsd: 100 });
    slow.lands("intent:its-own", worth(100), { asset: STOCK, side: "buy", at: s.began + 2 * SEC, seenAt: s.began + 3 * MIN });
    slow.lands("intent:made-by-hand", worth(100), { asset: STOCK, side: "buy", at: s.began + 30 * SEC, seenAt: s.began + 40 * SEC });
    slow.advance(45 * SEC);
    await searchLook(slow);
    check("an older buy that is still on its way comes before a younger one that has settled", peek(slow, s.id).status === "filling", standing(slow, s.id));
    await watchFor(slow, 3 * MIN);
    check("... and fills the order when it has", peek(slow, s.id).fillRef === "intent:its-own", standing(slow, s.id));
  });

  await scene("audit: a trade made by hand while the slide's own is still being waited for", async () => {
    // Two orders of one size, seconds apart; the second's browser said that
    // something was sent, the first's says nothing. The first's trade may be
    // either's, so it was passed over for the time being, and the search went
    // on: to one the owner made by hand four minutes later, which only the
    // first could have made. The first was filled by the hand-made one, and
    // the second by the first's: marked as traded, having never traded.
    const w = world();
    const [other, mine] = await pairReady(w, MEME, "limit-sell", { sizePct: 25 }, { sizePct: 25 });
    const b = await slideOn(w, "ann", other);
    w.advance(8 * SEC);
    value(await sent(w, "ann", b), "the other's report");
    w.advance(2 * SEC);
    const a = await slideOn(w, "ann", mine);
    w.lands(`sig:${sig(1)}`, soldShare(25), { at: a.began + 5 * SEC, seenAt: a.began + 6 * SEC });
    w.lands(`sig:${sig(2)}`, soldShare(25), { at: a.began + 4 * MIN, seenAt: a.began + 4 * MIN });
    w.clock.now = a.began + 4 * MIN + 5 * SEC;
    await searchLook(w);
    check("(the source shows both, and the first's browser may still speak)", w.proofs.chain.filter((t) => t.seenAt <= w.clock.now).length === 2 && w.clock.now < a.began + FILL_CLAIM_TTL_MS);
    check("while its own is waited for, nothing made after it is taken", peek(w, mine).status === "filling" && peek(w, mine).fillRef === null && peek(w, other).fillRef === null, standing(w, other, mine));
    await watchFor(w, 2 * MIN);
    check("... then it is filled by its own", peek(w, mine).fillRef === `sig:${sig(1)}`, standing(w, mine));
    check("... and the other, which never traded, is ready again, and warned", peek(w, other).status === "triggered" && peek(w, other).fillRef === null && peek(w, other).attention === "unconfirmed-attempt", standing(w, other));
  });

  await scene("audit: the look before the next slide turns up a trade the report had not", async () => {
    // Landed six seconds before "nothing was sent", such a trade left its
    // warning; landed six seconds after, it was seen by the look before the
    // next slide, and nobody was ever told: that slide was declined, the order
    // offered a third time, and no search goes back past the last slide.
    for (const [what, kind, size, userId, after] of [
      ["one that came out at another size (a buy cut short by its curve)", "limit-buy", worth(200), "ann", 2 * MIN],
      ["one by a wallet nobody has linked", "limit-buy", worth(500), "a wallet nobody has linked", 2 * MIN],
      ["a sale nobody can measure, once it is waited for no longer", "limit-sell", null, "ann", PRIOR_SLIDE_WAIT_MS + MIN],
    ] as [string, OrderKind, TradeSize | null, string, number][]) {
      for (const [when, at] of [["before the report", 9 * SEC], ["just after it", 26 * SEC]] as const) {
        const w = world();
        const s = await sliding(w, "ann", MEME, kind, undefined, { sizePct: undefined, sizeUsd: 500 });
        w.lands(`sig:${sig(1)}`, size, { userId, side: ORDER_SIDE[kind], at: s.began + at, seenAt: s.began + at });
        w.advance(20 * SEC);
        const first = flagged(w, value(await nothingSent(w, "ann", s, "RPC error"), "the report"));
        w.clock.now = s.began + after;
        w.market.live(MEME, peek(w, s.id).levelUsd);
        const second = await slideOn(w, "ann", s.id);
        w.advance(5 * SEC);
        const seen = value(await nothingSent(w, "ann", second, "User rejected the request"), "the second report");
        check(`${what}, landed ${when}: the next slide is accepted, and declined, and its owner is warned of the trade`, seen.status === "triggered" && flagged(w, seen) === "earlier-attempt" && first === (at < 20 * SEC ? "unconfirmed-attempt" : null), `warned at the report: ${first}, at the end: ${flagged(w, seen)}`);
      }
    }
    // A buy waits on: it would be paid for twice.
    const paid = world();
    const once = await sliding(paid, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    paid.lands(`sig:${sig(1)}`, null, { side: "buy", at: once.began + 9 * SEC, seenAt: once.began + 9 * SEC });
    paid.advance(20 * SEC);
    value(await nothingSent(paid, "ann", once, "RPC error"), "the report");
    for (const [what, after, code] of [["half an hour and a minute after its slide", PRIOR_SLIDE_WAIT_MS + MIN, "BUSY"], ["six hours after it", PRIOR_SLIDE_SEARCH_MS, "BUSY"], ["a millisecond later", PRIOR_SLIDE_SEARCH_MS + 1, "ok"]] as const) {
      paid.clock.now = once.began + after;
      const next = await slideAgain(paid, once.id);
      check(`a buy nobody can measure, ${what}: the next slide ${code === "ok" ? "is accepted, its warning kept" : "still waits"}`, next === code && peek(paid, once.id).attention === (code === "ok" ? "earlier-attempt" : "unconfirmed-attempt"), next);
    }
    // A look that could not be made says nothing new, either way.
    const dark = world();
    const s = await sliding(dark, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    dark.advance(20 * SEC);
    value(await nothingSent(dark, "ann", s, "User rejected the request"), "the report");
    dark.proofs.down = true;
    dark.advance(MIN);
    dark.market.live(MEME, 90);
    await slideOn(dark, "ann", s.id);
    check("a look that could not be made gives no warning where there was none", peek(dark, s.id).attention === null);
  });

  await scene("audit: the last look before an order is given up on", async () => {
    // Nothing that can be told, for as long as that is waited for, and the
    // order ended unconfirmed with a trade that proves it in hand: held back
    // because an older one never arrived, or could never be read.
    // First: a buy of the stock its owner made by hand is stuck on its way, in
    // front of the slide's own, which has settled. The browser is gone.
    for (const own of [true, false]) {
      const w = world();
      const s = await sliding(w, "ann", STOCK, "limit-buy", 90, { sizeUsd: 100 });
      w.lands("intent:made-by-hand", worth(100), { asset: STOCK, side: "buy", at: s.began + SEC, seenAt: s.began + 5 * 24 * 60 * MIN });
      if (own) w.lands("intent:its-own", worth(100), { asset: STOCK, side: "buy", at: s.began + 3 * SEC, seenAt: s.began + 20 * SEC });
      for (const at of [6 * MIN, FILL_LONGEST_MS + MIN, FILL_SETTLING_CAP_MS]) {
        w.clock.now = s.began + at;
        await w.svc.sweep();
      }
      check(`a stock buy stuck on its way, and ${own ? "the slide's own, settled" : "no other"}: for a day the order is held`, peek(w, s.id).status === "filling" && w.proofs.asked.length >= 3, standing(w, s.id));
      const rung = bellsOf(w, s.id).length;
      await searchLook(w);
      const o = peek(w, s.id);
      if (own) check("... and past it the settled one fills it: it does not end as unconfirmed over a trade that proves it", o.status === "filled" && o.fillRef === "intent:its-own" && bellsOf(w, s.id).length === rung, standing(w, s.id));
      else check("... and past it the order ends as unconfirmed, its owner told; it is not put back to ready", o.status === "failed" && o.closeReason === "unconfirmed" && o.fillRef === null && bellsOf(w, s.id).length === rung + 1, standing(w, s.id));
    }
    // Then: a trade of another order's that nobody can ever read, and one that
    // either order could have made.
    for (const own of [true, false]) {
      const w = world();
      const [other, mine] = await pairReady(w, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
      await slideOn(w, "ann", other);
      w.advance(5 * SEC);
      const b = await slideOn(w, "ann", mine);
      w.lands(`sig:${sig(1)}`, null, { side: "buy", at: b.began + SEC, seenAt: b.began + SEC });
      if (own) w.lands(`sig:${sig(2)}`, worth(100), { side: "buy", at: b.began + 3 * SEC, seenAt: b.began + 20 * SEC });
      w.clock.now = b.began + FILL_UNKNOWN_CAP_MS;
      await w.svc.sweep();
      check(`a trade that nobody can read, and ${own ? "one of the right size" : "no other"}: at the hour the order is still held`, peek(w, mine).status === "filling", standing(w, other, mine));
      await searchLook(w);
      const o = peek(w, mine);
      check(`... and past it ${own ? "that one fills it" : "it ends as unconfirmed"}`, own ? o.fillRef === `sig:${sig(2)}` : o.status === "failed" && o.closeReason === "unconfirmed", standing(w, other, mine));
    }
    // One that turns out to be another order's by then: it ends all the same.
    const late = world();
    const [first, second] = await pairReady(late, STOCK, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const f = await slideOn(late, "ann", first);
    late.lands("intent:stuck", worth(100), { asset: STOCK, side: "buy", at: f.began + SEC, seenAt: f.began + 5 * 24 * 60 * MIN });
    late.lands("intent:settled", worth(100), { asset: STOCK, side: "buy", at: f.began + 3 * SEC, seenAt: f.began + 20 * SEC, names: ["intent:settled", `sig:${sig(9)}`] });
    late.clock.now = f.began + FILL_SETTLING_CAP_MS - 10 * SEC;
    late.market.live(STOCK, peek(late, second).levelUsd);
    await slideOn(late, "ann", second);
    const g = peek(late, second);
    late.clock.now = f.began + FILL_SETTLING_CAP_MS + SEC;
    late.store.beforeNext("move", async () => {
      // As the first is being filled by it, another tab's report gives the same
      // trade to the second. (Named, so not asked whose it is.)
      late.proofs.chain.find((t) => t.ref === "intent:settled")!.at = g.fillStartedAt as number;
      value(await late.svc.reportFill("ann", second, { claimId: g.fillClaimId, outcome: "sent", txId: sig(9) }), "the other's report");
    }, { orderId: first });
    await late.svc.sweep();
    check("one that fills another order by then: this one ends as unconfirmed, and is not put back to ready", late.store.armed() === 0 && peek(late, second).fillRef === "intent:settled" && peek(late, first).status === "failed", standing(late, first, second));
  });

  await scene("audit: a late report that names the trade of an EARLIER slide", async () => {
    // Two slides were made. The first one's trade was half cut short (it
    // finished the curve), so no search could say that it was this order's:
    // the owner was warned, slid again, and declined. Then the first one's
    // browser came back and NAMED it. Held against the second slide's start it
    // was "older than the slide", and thrown away.
    async function twice(between = 10 * MIN): Promise<{ w: World; id: string; first: Slide; second: Slide; at: number }> {
      const w = world();
      const first = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
      const at = w.lands(`sig:${sig(1)}`, worth(200), { side: "buy", at: first.began + 9 * SEC, seenAt: first.began + 9 * SEC });
      w.clock.now = first.began + SILENT.launch + 1;
      await w.svc.sweep();
      w.clock.now = first.began + between;
      w.market.live(MEME, 90);
      const second = await slideOn(w, "ann", first.id);
      w.advance(5 * SEC);
      value(await nothingSent(w, "ann", second, "User rejected the request"), "the second report");
      return { w, id: first.id, first, second, at };
    }
    const { w, id, first, at } = await twice();
    check("(slid on twice, ready again, and warned about the first)", peek(w, id).status === "triggered" && peek(w, id).fillAttempts === 2 && peek(w, id).attention === "earlier-attempt", standing(w, id));
    w.advance(MIN);
    const r = value(await sent(w, "ann", first, sig(1)), "the late report");
    check("it fills the order, at the time it was made", r.status === "filled" && r.fill.ref === `sig:${sig(1)}` && r.fill.filledAt === iso(at) && flagged(w, r) === null, standing(w, id));
    check("... which has still been slid on twice, and is not offered a third time", peek(w, id).fillAttempts === 2 && (await slideAgain(w, id)) === "ALREADY_FILLED");
    check("... the trade having been held against when the order was placed", w.proofs.asked.filter((q) => q.how === "check").every((q) => q.order.fillStartedAt === peek(w, id).createdAt));

    // While ANOTHER slide of the order is in flight. Proved, it fills the
    // order there and then: this order has traded, whatever that slide does.
    // (Only noted, it was lost: the next search starts from the last slide.)
    async function during(): Promise<{ w: World; first: Slide; second: Slide }> {
      const w = world();
      const first = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
      w.lands(`sig:${sig(1)}`, worth(200), { side: "buy", at: first.began + 9 * SEC, seenAt: first.began + 9 * SEC });
      w.clock.now = first.began + SILENT.launch + 1;
      await w.svc.sweep();
      w.clock.now = first.began + 10 * MIN;
      w.market.live(MEME, 90);
      const second = await slideOn(w, "ann", first.id);
      w.advance(5 * SEC);
      return { w, first, second };
    }
    const noted = `an earlier slide's trade was reported late: sig:${sig(1)}`;
    const d1 = await during();
    const told = value(await sent(d1.w, "ann", d1.first, sig(1)), "the late report");
    check("while a second slide is in flight, the first one's PROVED trade fills the order there and then", told.status === "filled" && told.fill.ref === `sig:${sig(1)}` && peek(d1.w, d1.first.id).fillAttempts === 2 && peek(d1.w, d1.first.id).fillClaimId === null, standing(d1.w, d1.first.id));
    check("... the second one's browser then finds a filled order, having sent nothing", value(await nothingSent(d1.w, "ann", d1.second, "User rejected the request"), "the second report").fill.ref === `sig:${sig(1)}`);
    const d2 = await during();
    value(await sent(d2.w, "ann", d2.first, sig(1)), "the late report");
    d2.w.lands(`sig:${sig(2)}`, worth(500), { side: "buy" });
    check("... or having traded as well: the order stands, and its history has the other trade", value(await sent(d2.w, "ann", d2.second, sig(2)), "the second report").fill.ref === `sig:${sig(1)}` && lastNote(d2.w, d2.first.id)?.detail === `after the fill, another trade was reported: sig:${sig(2)}`, lastNote(d2.w, d2.first.id)?.detail ?? "nothing");
    const d3 = await during();
    value(await sent(d3.w, "ann", d3.second, sig(2)), "the second report, of a trade that has not shown");
    check("... even one whose browser has named its own trade already", value(await sent(d3.w, "ann", d3.first, sig(1)), "the late report").fill.ref === `sig:${sig(1)}` && peek(d3.w, d3.first.id).fillReportedRef === `sig:${sig(2)}`, standing(d3.w, d3.first.id));

    // Anything short of proved is written down, and the slide goes on.
    // ("BUSY": say it again. "CLAIM_MISMATCH": that is the last word.)
    for (const [what, make, code] of [
      ["it cannot be shown yet", (x: World) => void (x.proofs.chain[0].seenAt = x.clock.now + MIN), "BUSY"],
      ["the source is down", (x: World) => void (x.proofs.down = true), "BUSY"],
      ["the source breaks", (x: World) => void (x.proofs.broken = true), "BUSY"],
      ["it is somebody else's", (x: World) => void (x.proofs.chain[0].userId = "bob"), "CLAIM_MISMATCH"],
      ["it was made before the order was placed", (x: World) => void (x.proofs.chain[0].at = x.store.all()[0].createdAt - FILL_EVIDENCE_SKEW_MS - SEC), "CLAIM_MISMATCH"],
    ] as [string, (x: World) => void, OrderRefusalCode][]) {
      const { w: x, first: one, second: two } = await during();
      make(x);
      const before = peek(x, one.id);
      const late = await sent(x, "ann", one, sig(1));
      check(`while a second slide is in flight, and ${what}: ${code === "BUSY" ? "the browser is asked to say it again" : "the late name is refused"}, the slide in flight is left as it is, and the history has it`, codeOf(late) === code && eq(peek(x, one.id), before) && before.fillClaimId === two.claimId && lastNote(x, one.id)?.detail === noted, `${codeOf(late)}, ${standing(x, one.id)}`);
    }
    const d4 = await during();
    d4.w.proofs.down = true;
    await sent(d4.w, "ann", d4.first, sig(1));
    d4.w.proofs.down = false;
    d4.w.advance(10 * SEC);
    check("... and said again once the source is back, it fills the order", value(await sent(d4.w, "ann", d4.first, sig(1)), "the late report, said again").fill.ref === `sig:${sig(1)}`, standing(d4.w, d4.first.id));
    check("... and no later slide is accepted", (await slideAgain(d4.w, d4.first.id)) === "ALREADY_FILLED" && peek(d4.w, d4.first.id).fillAttempts === 2);

    // One that already fills another order of the owner's is not this one's.
    const both = world();
    const [p1, p2] = await pairReady(both, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const s1 = await slideOn(both, "ann", p1);
    both.lands(`sig:${sig(1)}`, worth(100), { side: "buy" });
    value(await sent(both, "ann", s1, sig(1)), "the first order's report");
    const s2 = await slideOn(both, "ann", p2);
    both.advance(5 * SEC);
    value(await nothingSent(both, "ann", s2, "User rejected the request"), "the second order's first report");
    both.advance(MIN);
    both.market.live(MEME, 90);
    await slideOn(both, "ann", p2);
    refusedWith("a late name of a trade that already fills another order does not fill this one", await sent(both, "ann", s2, sig(1)), "CLAIM_MISMATCH");
    check("... whose slide goes on", peek(both, p2).status === "filling" && peek(both, p2).fillAttempts === 2 && peek(both, p1).fillRef === `sig:${sig(1)}`, standing(both, p1, p2));

    // The order may move while its trade is being looked up: slid on again on
    // another device, or that slide let go. A trade that had PROVED was then
    // only written down, and the order offered for a third slide.
    async function shortOnce(): Promise<{ w: World; first: Slide }> {
      const w = world();
      const first = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
      w.lands(`sig:${sig(1)}`, worth(200), { side: "buy", at: first.began + 9 * SEC, seenAt: first.began + 9 * SEC });
      w.clock.now = first.began + SILENT.launch + 1;
      await w.svc.sweep();
      w.clock.now = first.began + 10 * MIN;
      w.market.live(MEME, 90);
      return { w, first };
    }
    const m1 = await shortOnce();
    m1.w.proofs.during = async () => void (await slideOn(m1.w, "ann", m1.first.id));
    const slidMeanwhile = await sent(m1.w, "ann", m1.first, sig(1));
    check("slid on again while the late name is being looked up: its trade fills the order all the same", codeOf(slidMeanwhile) === "ok" && peek(m1.w, m1.first.id).fillRef === `sig:${sig(1)}` && peek(m1.w, m1.first.id).fillAttempts === 2, `${codeOf(slidMeanwhile)}, ${standing(m1.w, m1.first.id)}`);
    const m2 = await shortOnce();
    const later = await slideOn(m2.w, "ann", m2.first.id);
    m2.w.advance(5 * SEC);
    m2.w.proofs.during = async () => void value(await nothingSent(m2.w, "ann", later, "User rejected the request"), "the second report");
    const declinedMeanwhile = await sent(m2.w, "ann", m2.first, sig(1));
    check("the slide in flight is declined while the late name is being looked up: its trade fills the order all the same", codeOf(declinedMeanwhile) === "ok" && peek(m2.w, m2.first.id).fillRef === `sig:${sig(1)}`, `${codeOf(declinedMeanwhile)}, ${standing(m2.w, m2.first.id)}`);
    const m3 = await shortOnce();
    m3.w.proofs.during = async () => {
      m3.w.market.live(MEME, 100);
      for (let i = 0; i < 3; i += 1) await look(m3.w);
      if (peek(m3.w, m3.first.id).status !== "open") throw new Error("the order did not go back to waiting");
    };
    check("sent back to waiting while the late name is being looked up: its trade fills the order", value(await sent(m3.w, "ann", m3.first, sig(1)), "the late report").status === "filled", standing(m3.w, m3.first.id));
    // One that moves under every try, and there are three: slid on as it is to
    // be taken back, and that slide declined as the fill is to be written.
    const m4 = await shortOnce();
    let moves = 0;
    const moveIt = () =>
      m4.w.store.beforeNext("move", async () => {
        moves += 1;
        if (moves % 2 === 1) await slideOn(m4.w, "ann", m4.first.id);
        else value(await m4.w.svc.reportFill("ann", m4.first.id, { claimId: peek(m4.w, m4.first.id).fillClaimId, outcome: "nothing-sent" }), "a report");
        if (moves < 6) moveIt();
      }, { orderId: m4.first.id });
    moveIt();
    refusedWith("an order that moves each time the proof is about to be written: the browser is asked to say it again", await sent(m4.w, "ann", m4.first, sig(1)), "BUSY");
    check("... having moved six times, with nothing filled by halves", moves === 6 && peek(m4.w, m4.first.id).status === "triggered" && peek(m4.w, m4.first.id).fillAttempts === 4 && peek(m4.w, m4.first.id).fillRef === null, standing(m4.w, m4.first.id));
    check("... and said again, its trade fills the order", value(await sent(m4.w, "ann", m4.first, sig(1)), "the late report, said again").fill.ref === `sig:${sig(1)}`, standing(m4.w, m4.first.id));

    // One slide only: held against its start, as before. A trade from before
    // it is not its trade, whoever names it.
    const once = world();
    const only = await sliding(once, "ann", MEME, "limit-buy", 90, { sizeUsd: 500 });
    once.lands(`sig:${sig(3)}`, worth(500), { side: "buy", at: only.began - FILL_EVIDENCE_SKEW_MS - SEC, seenAt: only.began - MIN });
    once.advance(5 * SEC);
    value(await nothingSent(once, "ann", only, "User rejected the request"), "the report");
    refusedWith("an order slid on once: a trade from before that slide is refused, however late it is named", await sent(once, "ann", only, sig(3)), "CLAIM_MISMATCH");
    check("... and the order is as it was", peek(once, only.id).status === "triggered" && peek(once, only.id).fillRef === null);

    // Never one from before the order was placed.
    const old = await twice();
    old.w.lands(`sig:${sig(4)}`, worth(500), { side: "buy", at: peek(old.w, old.id).createdAt - FILL_EVIDENCE_SKEW_MS - SEC, seenAt: peek(old.w, old.id).createdAt });
    refusedWith("slid on twice: one from before the order was placed is refused", await sent(old.w, "ann", old.first, sig(4)), "CLAIM_MISMATCH");

    // Named while its source cannot show it: the slide is taken back, and what
    // was named is looked up until it shows.
    for (const [what, make] of [
      ["the source is down when it is named", (x: World) => void (x.proofs.down = true)],
      ["the source breaks when it is asked", (x: World) => void (x.proofs.broken = true)],
    ] as [string, (x: World) => void][]) {
      const t = await twice();
      t.w.advance(MIN);
      make(t.w);
      const said = value(await sent(t.w, "ann", t.first, sig(1)), "the late report");
      check(`(${what}: the slide is taken back, told of its trade)`, said.status === "filling" && peek(t.w, t.id).fillReportedRef === `sig:${sig(1)}`);
      t.w.proofs.down = false;
      t.w.proofs.broken = false;
      await look(t.w);
      check(`${what}: once it can be read, the next look fills the order by it`, peek(t.w, t.id).fillRef === `sig:${sig(1)}`, standing(t.w, t.id));
    }
  });

  await scene("audit: a slide taken back for a trade that turns out to be its take profit's", async () => {
    // The stop's slide was let go with a warning; its browser names, late, the
    // very trade that is filling the take profit at that moment. The stop was
    // taken back, let go again, and left standing beside its filled partner.
    for (const waiting of [false, true]) {
      const w = world();
      const { tp, sl } = await bothReady(w);
      const stopSlide = await slideOn(w, "ann", sl);
      w.proofs.down = true;
      value(await nothingSent(w, "ann", stopSlide, "Transaction was not confirmed in 30 seconds"), "the stop's report");
      w.proofs.down = false;
      check("(the stop is ready again, and warned)", peek(w, sl).status === "triggered" && peek(w, sl).attention === "unconfirmed-attempt");
      if (waiting) {
        // The price goes back, and the stop with it, to waiting.
        w.market.live(MEME, 101);
        for (let i = 0; i < 4 && peek(w, sl).status !== "open"; i += 1) await look(w);
        check("(the price goes back: the stop waits again)", peek(w, sl).status === "open" && peek(w, tp).status === "triggered", `${peek(w, sl).status}, ${peek(w, tp).status}`);
      }
      w.advance(5 * SEC);
      w.market.live(MEME, 100.6);
      const tpSlide = await slideOn(w, "ann", tp);
      w.advance(5 * SEC);
      w.lands(`sig:${sig(1)}`, soldShare(100));
      // Between the stop's taking back and its fill, the take profit's own
      // browser names the trade, and it is filled.
      w.store.beforeNext("move", () => {
        w.store.beforeNext("move", async () => void value(await sent(w, "ann", tpSlide, sig(1)), "the take profit's report"), { orderId: sl });
      }, { orderId: sl });
      const r = await w.svc.reportFill("ann", sl, { claimId: stopSlide.claimId, outcome: "sent", txId: sig(1) });
      check("the take profit is filled by its trade", peek(w, tp).fillRef === `sig:${sig(1)}` && w.store.armed() === 0);
      check(`... and the stop, which had been ${waiting ? "waiting" : "ready"}, is closed with it, not left to sell a second time`, peek(w, sl).status === "cancelled" && peek(w, sl).closeReason === "partner-filled", `${peek(w, sl).status}, answered ${r.ok ? r.value.status : codeOf(r)}`);
    }
  });

  await scene("audit: two equal buys of one stock, and the first is slow to settle", async () => {
    // The first order's search took the SECOND one's buy, the only settled
    // one. The second, let go with a warning, was slid on again: its own buy
    // filled another order, and the first one's was older than its slide. A
    // third buy.
    for (const [what, namesIt] of [
      ["the first's browser names its buy while the search is running", true],
      ["neither browser names anything", false],
    ] as const) {
      const w = world();
      const [a, b] = await pairReady(w, STOCK, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
      const first = await slideOn(w, "ann", a);
      const own = "intent:the-first-orders-buy";
      const others = "intent:the-second-orders-buy";
      w.lands(own, worth(100), { asset: STOCK, side: "buy", at: first.began + 4 * SEC, seenAt: first.began + 90 * SEC, names: [own, `sig:${sig(1)}`] });
      w.advance(30 * SEC);
      const second = await slideOn(w, "ann", b);
      w.lands(others, worth(100), { asset: STOCK, side: "buy", at: second.began + 4 * SEC, seenAt: second.began + 14 * SEC, names: [others, `sig:${sig(2)}`] });
      w.advance(20 * SEC);
      const timesOut = async () => void value(await nothingSent(w, "ann", second, "Transaction was not confirmed"), "the second's report");
      if (namesIt) {
        w.proofs.during = async () => {
          await timesOut();
          value(await sent(w, "ann", first, sig(1)), "the first's report");
        };
      } else await timesOut();
      await w.svc.sweep();
      check(`${what}: the first waits for its own, which is on its way`, peek(w, a).status === "filling" && peek(w, a).fillRef === null, standing(w, a));
      check("... and the second is ready again, warned", peek(w, b).status === "triggered" && peek(w, b).attention === "unconfirmed-attempt", standing(w, b));
      await watchFor(w, FILL_CLAIM_TTL_MS + MIN);
      check("... the first is filled by its own", peek(w, a).fillRef === own, standing(w, a));
      check("... and the second, at its next slide, by its own: two buys, two orders", (await slideAgain(w, b)) === "ALREADY_FILLED" && peek(w, b).fillRef === others, standing(w, b));
      check("... no third slide was made", peek(w, a).fillAttempts + peek(w, b).fillAttempts === 2);
    }

    // One on its way that is not this order's size holds up nothing, once the
    // slide that may have made it can no longer name what it made.
    const w = world();
    const [large, small] = await pairReady(w, STOCK, "limit-buy", { sizeUsd: 500 }, { sizeUsd: 50 });
    const l = await slideOn(w, "ann", large);
    w.lands("intent:the-large-ones-buy", worth(500), { asset: STOCK, side: "buy", at: l.began + 2 * SEC, seenAt: l.began + 10 * MIN });
    w.advance(5 * SEC);
    const s = await slideOn(w, "ann", small);
    w.lands("intent:the-small-ones-buy", worth(50), { asset: STOCK, side: "buy", at: s.began + 2 * SEC, seenAt: s.began + 20 * SEC });
    await watchFor(w, 2 * MIN);
    check("(while the $500 slide's browser may still name either buy, the $50 order waits)", peek(w, small).status === "filling" && peek(w, small).fillRef === null, standing(w, small, large));
    w.clock.now = l.began + FILL_CLAIM_TTL_MS + SEC;
    await w.svc.sweep();
    check("a $500 buy that is still on its way holds up nothing for a $50 order, whose own has settled", peek(w, small).fillRef === "intent:the-small-ones-buy" && peek(w, large).status === "filling", standing(w, small, large));
  });
}

// ─────────────────────────── a slide that was let go, and its order since ───────────────────────────

/** Slid on, and its browser said that nothing was sent at a moment when nobody
 *  could look whether something was: ready again, with that slide not settled.
 *  The source is back by the end. `over`: when that was. */
async function unsettledSlide(w: World, userId: string, asset: OrderAsset, kind: OrderKind, levelUsd?: number, over: Record<string, unknown> = {}): Promise<Slide & { over: number }> {
  const s = await sliding(w, userId, asset, kind, levelUsd, over);
  await leftUnsettled(w, userId, s);
  return { ...s, over: w.clock.now };
}
async function leftUnsettled(w: World, userId: string, s: Slide): Promise<void> {
  w.advance(20 * SEC);
  w.proofs.down = true;
  value(await nothingSent(w, userId, s, "Transaction was not confirmed"), "the report");
  w.proofs.down = false;
  if (peek(w, s.id).status !== "triggered" || peek(w, s.id).attention === null) throw new Error(`the slide was not let go unsettled: ${standing(w, s.id)}`);
}

async function lookedForSince() {
  const buy = { sizeUsd: 100 };

  await scene("a slide let go: when its trade is looked for again", async () => {
    for (const how of ["ready", "waiting again", "in a pause", "let go by the watcher"] as const) {
      const w = world();
      let over: number;
      if (how === "let go by the watcher") over = (await letGo(w, "ann", MEME, "limit-buy", 90, buy)).began + FILL_CLAIM_TTL_MS;
      else over = (await unsettledSlide(w, "ann", MEME, "limit-buy", 90, buy)).over;
      if (how === "waiting again") w.market.live(MEME, 100);
      if (how === "in a pause") w.switches.watching = false;
      const reads = w.market.reads.length;
      const at: number[] = [];
      const until = w.clock.now + 9 * 60 * MIN;
      while (w.clock.now < until) {
        const asked = w.proofs.asked.length;
        await look(w);
        for (let i = asked; i < w.proofs.asked.length; i += 1) at.push(Math.floor((w.clock.now - over) / MIN));
      }
      const later = [32, 62, 92, 122, 152, 182, 212, 242, 272, 302, 332];
      // (And the last of them just before those six hours are over, which are
      // counted from when the slide began.)
      const want = how === "let go by the watcher" ? [4, 8, 16, ...later, 353] : [1, 2, 4, 8, 16, ...later, 357];
      check(`${how}: at one, two, four, eight ... minutes after it was over, then every half hour, for six hours, and no more`, eq(at, want), show(at));
      const id = w.store.all()[0].id;
      check("... and the order stands as it did", peek(w, id).status === (how === "waiting again" ? "open" : "triggered") && peek(w, id).fillAttempts === 1, standing(w, id));
      check("... with nothing left to say of that slide: the last look found that it made no trade", peek(w, id).attention === null, standing(w, id));
      if (how === "in a pause") check("... with no price read for it", w.market.reads.length === reads);
    }
  });

  await scene("a slide let go: what is noted of it, once nobody looks for its trade any more", async () => {
    // The last look must be able to say that there is none.
    for (const [what, answers] of [
      ["the chain could not be read", SOURCE_DOWN],
      ["a trade is there that nobody can show", LISTED_NOT_SHOWN],
      ["a trade is there that could not be told to be its own", { state: "rejected", why: "another wallet's", traded: true }],
    ] as const) {
      const w = world();
      const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, buy);
      await watchFor(w, 5 * 60 * MIN);
      check(`(${what}: noted for as long as it is looked for)`, peek(w, s.id).attention !== null, standing(w, s.id));
      w.proofs.ofOrder.set(s.id, answers);
      await watchFor(w, 4 * 60 * MIN);
      check(`${what}, at the last look: it stands`, peek(w, s.id).attention !== null && peek(w, s.id).fillAttempts === 1, standing(w, s.id));
    }
    // A slide that began as that look was made has a story of its own.
    const w = world();
    const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, buy);
    const [was, at] = [peek(w, s.id), w.clock.now + 1];
    await w.store.stampSearched(s.id, at, was.fillAttempts - 1);
    check("what was found of an earlier slide says nothing of the last one", peek(w, s.id).attention !== null && peek(w, s.id).fillSearchedAt === at, standing(w, s.id));
    await w.store.stampSearched(s.id, at + 1, was.fillAttempts);
    check("... and what was found of the last one does", peek(w, s.id).attention === null && peek(w, s.id).fillSearchedAt === at + 1, standing(w, s.id));
  });

  await scene("a slide let go: its trade is found within half an hour of the chain's return", async () => {
    // However long the chain did not answer. A look that got no answer put the
    // next one off as long again, and after four hours there was none.
    for (const down of [10, 70, 130, 250, 320, 340, 355]) {
      const w = world();
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100, slPct: -20 });
      w.advance(3 * SEC);
      w.lands(`sig:${sig(1)}`, worth(100), { side: "buy" });
      w.proofs.down = true;
      value(await nothingSent(w, "ann", s), "the report");
      w.market.live(MEME, 100);
      await watchFor(w, down * MIN);
      w.proofs.down = false;
      const back = w.clock.now;
      while (peek(w, s.id).status !== "filled" && w.clock.now - back < 8 * 60 * MIN) await look(w);
      const o = peek(w, s.id);
      const took = Math.round((w.clock.now - back) / MIN);
      check(`the chain did not answer for ${down} minutes: its trade fills it ${took} minutes after, and the stop it carried stands`, o.fillRef === `sig:${sig(1)}` && took <= 30 && exitOf(w, s.id, "stop-loss")?.status === "open", standing(w, s.id));
    }
  });

  await scene("a slide let go: its trade turns up", async () => {
    for (const how of ["ready", "waiting again", "in a pause"] as const) {
      const w = world();
      const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, buy);
      const made = w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: s.began + 9 * SEC, seenAt: s.over + 3 * MIN });
      if (how === "waiting again") w.market.live(MEME, 100);
      if (how === "in a pause") w.switches.watching = false;
      while (w.clock.now < s.over + 4 * MIN - SWEEP_EVERY_MS) await look(w);
      const rung = bellsOf(w, s.id).length;
      check(`(${how}, a moment before the next look for it)`, peek(w, s.id).status === (how === "waiting again" ? "open" : "triggered"), standing(w, s.id));
      const t = await look(w);
      const o = peek(w, s.id);
      check(`${how}: that look fills the order by it, dated as it was made, and counts it`, o.fillRef === `sig:${sig(1)}` && o.filledAt === made && o.fillAttempts === 1 && t.filled === 1 && t.released === 0, `${standing(w, s.id)}, counted ${t.filled}`);
      const row = bellsOf(w, s.id).slice(rung);
      check("... and its owner is told, once", row.length === 1 && w.bell.rung.filter((r) => r.notificationId === row[0].id).length === 1, String(row.length));
    }
  });

  await scene("a slide let go: a look takes nothing in a hurry", async () => {
    // Two buys of one stock, and the one that settled is the younger. A look
    // while the order stands can wait for the older one; only the last look an
    // order gets takes what is in hand.
    const w = world();
    const [mine, other] = await pairReady(w, STOCK, "limit-buy", buy, buy);
    const b = await slideOn(w, "ann", other);
    w.advance(10 * SEC);
    const a = await slideOn(w, "ann", mine);
    w.lands("intent:the-older", worth(100), { asset: STOCK, side: "buy", at: a.began + 2 * SEC, seenAt: a.began + 10 * MIN });
    w.lands("intent:the-younger", worth(100), { asset: STOCK, side: "buy", at: a.began + 6 * SEC, seenAt: a.began + 8 * SEC });
    await leftUnsettled(w, "ann", a);
    w.proofs.down = true;
    value(await nothingSent(w, "ann", b, "Transaction was not confirmed"), "the other's report");
    w.proofs.down = false;
    await watchFor(w, 9 * MIN);
    check("while an older buy of that size is on its way, the younger one is given to neither", [mine, other].every((id) => peek(w, id).status === "triggered"), standing(w, mine, other));
    await watchFor(w, 8 * MIN);
    check("... and once it has settled, each of the two buys fills one of the two orders", new Set([mine, other].map((id) => peek(w, id).fillRef)).size === 2 && [mine, other].every((id) => peek(w, id).status === "filled" && peek(w, id).fillAttempts === 1), standing(w, mine, other));
  });

  await scene("a slide let go: the look before its order is taken down", async () => {
    const w = world();
    const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, { ...buy, tpPct: 50, slPct: -20 });
    w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: s.began + 9 * SEC, seenAt: s.over + 5 * SEC });
    w.advance(20 * SEC);
    const asked = w.proofs.asked.length;
    refusedWith("somebody else's cancel is refused", await w.svc.cancel("bob", s.id), "NOT_FOUND");
    check("... without a look", w.proofs.asked.length === asked && peek(w, s.id).status === "triggered");
    refusedWith("its owner's: the trade has shown since, and the order has filled", await w.svc.cancel("ann", s.id), "ALREADY_FILLED");
    check("... by that trade, and the stop it was to have is there", peek(w, s.id).fillRef === `sig:${sig(1)}` && exitOf(w, s.id, "stop-loss")?.status === "open", standing(w, s.id));

    for (const [what, make] of [
      ["there is no such trade", () => {}],
      ["the source does not answer", (x: World) => void (x.proofs.down = true)],
      ["the source breaks", (x: World) => void (x.proofs.broken = true)],
    ] as [string, (x: World) => void][]) {
      const x = world();
      const u = await unsettledSlide(x, "ann", MEME, "limit-buy", 90, buy);
      make(x);
      const before = x.proofs.asked.length;
      const down = value(await x.svc.cancel("ann", u.id), "the cancel");
      check(`${what}: it is looked for once, and the order is taken down`, down.status === "cancelled" && x.proofs.asked.length === before + 1, `${down.status}, ${x.proofs.asked.length - before} looks`);
    }
    // A trade that fits it is there, and a slide in flight may be the one that
    // made it. Taken down now, the order would say that it bought nothing, and
    // the stop it carried would never stand.
    const doubt = world();
    const [first, second] = await pairReady(doubt, MEME, "limit-buy", { sizeUsd: 400 }, { sizeUsd: 25, slPct: -20 });
    await slideOn(doubt, "ann", first);
    doubt.advance(5 * SEC);
    const mine = await slideOn(doubt, "ann", second);
    doubt.advance(3 * SEC);
    doubt.lands(`sig:${sig(9)}`, worth(25), { side: "buy" });
    doubt.advance(10 * SEC);
    value(await nothingSent(doubt, "ann", mine), "the report");
    doubt.advance(10 * SEC);
    refusedWith("a trade is there that may be its own: it is not taken down yet", await doubt.svc.cancel("ann", second), "BUSY", SLIDE_CHECKING);
    check("... and stands as it did", peek(doubt, second).status === "triggered", standing(doubt, second));
    await watchFor(doubt, 10 * MIN);
    check("... until whose it is is known: it has bought, and its stop stands", peek(doubt, second).fillRef === `sig:${sig(9)}` && exitOf(doubt, second, "stop-loss")?.status === "open", standing(doubt, second));

    // Its trade is there for anybody to see, and only this account's searches
    // for the minute are used up. Taken down now, it was never recorded, and
    // the stop it carried never stood.
    const spent = world();
    const spare = await ready(spent, "ann", RH, "limit-sell", 110);
    const lost = await unsettledSlide(spent, "ann", MEME, "limit-buy", 90, { ...buy, slPct: -20 });
    spent.lands(`sig:${sig(11)}`, worth(100), { side: "buy", at: lost.began + 9 * SEC, seenAt: lost.over + 5 * SEC });
    spent.advance(20 * SEC);
    await spendSearches(spent, spare);
    const looked = spent.proofs.asked.length;
    refusedWith("its account has no searches left for this minute: it is not taken down unlooked", await spent.svc.cancel("ann", lost.id), "BUSY", SLIDE_CHECKING);
    check("... and stands as it did", spent.proofs.asked.length === looked && peek(spent, lost.id).status === "triggered", standing(spent, lost.id));
    spent.advance(MIN);
    refusedWith("... a minute later it is looked for, and has bought", await spent.svc.cancel("ann", lost.id), "ALREADY_FILLED");
    check("... by that trade, and its stop stands", peek(spent, lost.id).fillRef === `sig:${sig(11)}` && exitOf(spent, lost.id, "stop-loss")?.status === "open", standing(spent, lost.id));

    // The chain answers, and lists a trade that it cannot show yet. It may be
    // this order's, and it will be shown in seconds: taken down over it, the
    // order said that it had bought nothing.
    const listed = world();
    const dim = await sliding(listed, "ann", MEME, "limit-buy", 90, { ...buy, slPct: -20 });
    listed.advance(30 * SEC);
    listed.proofs.ofOrder.set(dim.id, LISTED_NOT_SHOWN);
    value(await nothingSent(listed, "ann", dim, "Transaction was not confirmed in 30 seconds"), "the report");
    listed.advance(4 * SEC);
    refusedWith("its chain lists a trade that it cannot show yet: it is not taken down over that", await listed.svc.cancel("ann", dim.id), "BUSY", SLIDE_CHECKING);
    listed.proofs.ofOrder.delete(dim.id);
    listed.lands(`sig:${sig(12)}`, worth(100), { side: "buy", at: dim.began + 29 * SEC });
    refusedWith("... shown, it has filled the order", await listed.svc.cancel("ann", dim.id), "ALREADY_FILLED");
    check("... and its stop stands", peek(listed, dim.id).fillRef === `sig:${sig(12)}` && exitOf(listed, dim.id, "stop-loss")?.status === "open", standing(listed, dim.id));
    // Not for ever: once that slide's own would have been shown, its owner has
    // the word. (One that is listed since is not of that slide.)
    const forEver = world();
    const stuck = await sliding(forEver, "ann", MEME, "limit-buy", 90, buy);
    forEver.advance(30 * SEC);
    forEver.proofs.ofOrder.set(stuck.id, LISTED_NOT_SHOWN);
    const wasOver = forEver.clock.now;
    value(await nothingSent(forEver, "ann", stuck, "Transaction was not confirmed in 30 seconds"), "the report");
    forEver.clock.now = wasOver + FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS;
    refusedWith("... for as long as that slide's own trade could still be shown", await forEver.svc.cancel("ann", stuck.id), "BUSY", SLIDE_CHECKING);
    forEver.advance(1);
    check("... and not a millisecond longer", value(await forEver.svc.cancel("ann", stuck.id), "the cancel").status === "cancelled", standing(forEver, stuck.id));

    // Two buys of one stock. The first one's slide said nothing, and was let
    // go. The second one's buy is on its way, for hours over a bridge. Named by
    // the second one's browser it is that one's, and no reason to keep the
    // first. With no name it may be the first one's: that is waited for, for
    // half an hour from the slide.
    for (const named of [true, false]) {
      const x = world();
      const [gone, kept] = await pairReady(x, STOCK, "limit-buy", { sizeUsd: 500 }, { sizeUsd: 500 });
      const a = await slideOn(x, "ann", gone);
      await look(x, MIN);
      const b = await slideOn(x, "ann", kept);
      const ref = "intent:buyofthesecond1";
      x.lands(ref, worth(500), { asset: STOCK, side: "buy", at: x.clock.now + 5 * SEC, seenAt: x.clock.now + 20 * 60 * MIN, names: [ref, `sig:${sig(13)}`] });
      x.advance(10 * SEC);
      if (named) value(await sent(x, "ann", b, sig(13)), "the second's report");
      for (let i = 0; i < 60 && peek(x, gone).status === "filling"; i += 1) await look(x);
      const down = await x.svc.cancel("ann", gone);
      if (named) check("another order's buy is on its way, named by its browser: this one is taken down at once", down.ok && down.value.status === "cancelled", `${codeOf(down)}: ${standing(x, gone, kept)}`);
      else {
        refusedWith("... with no name, it may be this one's, and is waited for", down, "BUSY", SLIDE_CHECKING);
        x.clock.now = a.began + PRIOR_SLIDE_WAIT_MS;
        refusedWith("... for half an hour from the slide", await x.svc.cancel("ann", gone), "BUSY", SLIDE_CHECKING);
        x.advance(1);
        check("... and not a millisecond longer (on its way)", value(await x.svc.cancel("ann", gone), "the cancel").status === "cancelled", standing(x, gone, kept));
      }
      check("... and the other one goes on", peek(x, kept).status === "filling", standing(x, kept));
    }

    // Slid on and settled, or never slid on: nothing to look for.
    const plain = world();
    const waits = (await place(plain, "ann", MEME, "limit-buy", 90)).order.id;
    check("an order with no such slide is taken down at once", value(await plain.svc.cancel("ann", waits), "the cancel").status === "cancelled" && plain.proofs.asked.length === 0);

    // An order owns one trade. Both of these are nearer to the larger order's
    // size, and it can have only one of them.
    const two = world();
    const [small, large] = await pairReady(two, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 120 });
    const u = await slideOn(two, "ann", small);
    two.advance(5 * SEC);
    const v = await slideOn(two, "ann", large);
    await leftUnsettled(two, "ann", u);
    await leftUnsettled(two, "ann", v);
    for (const n of [1, 2]) two.lands(`sig:${sig(n)}`, worth(120), { side: "buy", at: v.began + n * SEC, seenAt: two.clock.now });
    refusedWith("two trades of $120, and orders for $100 and $120: the smaller one has filled, by the one that the larger cannot have", await two.svc.cancel("ann", small), "ALREADY_FILLED");
    check("... and the larger one by the other", (await slideAgain(two, large)) === "ALREADY_FILLED" && new Set([small, large].map((id) => peek(two, id).fillRef)).size === 2, standing(two, small, large));
  });

  await scene("a slide let go: the look before its order's end date", async () => {
    const until = T0 + 6 * MIN;
    async function dated(): Promise<{ w: World; s: Slide & { over: number } }> {
      const w = world();
      return { w, s: await unsettledSlide(w, "ann", MEME, "limit-buy", 90, { ...buy, expiresAt: until }) };
    }
    /** The watcher up to its end date, and half a minute past it: what those
     *  last looks counted. */
    async function pastIt(w: World): Promise<{ filled: number; expired: number }> {
      while (w.clock.now < until - SWEEP_EVERY_MS) await look(w);
      const counted = { filled: 0, expired: 0 };
      for (w.clock.now = until; w.clock.now <= until + FILL_DISCOVER_EVERY_MS; w.advance(SWEEP_EVERY_MS)) {
        const t = await w.svc.sweep();
        counted.filled += t.filled;
        counted.expired += t.expired;
      }
      return counted;
    }

    const found = await dated();
    found.w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: found.s.began + 9 * SEC, seenAt: until - 20 * SEC });
    const t = await pastIt(found.w);
    check("its trade has shown since the last look for it: it has filled, and has not ended", peek(found.w, found.s.id).fillRef === `sig:${sig(1)}` && t.filled === 1 && t.expired === 0, `${standing(found.w, found.s.id)}, ${t.filled} filled, ${t.expired} expired`);

    const none = await dated();
    const e = await pastIt(none.w);
    const row = bellsOf(none.w, none.s.id).pop();
    check("there is none: it ends within half a minute, and is counted", peek(none.w, none.s.id).status === "expired" && e.expired === 1 && e.filled === 0, standing(none.w, none.s.id));
    check("... and its owner is told", row !== undefined && row.at >= until && none.w.bell.rung.some((r) => r.notificationId === row.id));

    const down = await dated();
    while (down.w.clock.now < until - SWEEP_EVERY_MS) await look(down.w);
    down.w.proofs.down = true;
    const at: number[] = [];
    for (down.w.clock.now = until; down.w.clock.now < until + 3 * MIN; down.w.advance(SWEEP_EVERY_MS)) {
      const before = down.w.proofs.asked.length;
      await down.w.svc.sweep();
      if (down.w.proofs.asked.length > before) at.push(down.w.clock.now);
    }
    check("the source does not answer: it does not end over that", at.length > 0 && peek(down.w, down.s.id).status === "triggered", standing(down.w, down.s.id));
    check("... it is asked again every half minute, and not at every look", at.length >= 5 && at.slice(1).every((t, i) => t - at[i] === FILL_DISCOVER_EVERY_MS), show(at.map((t) => (t - until) / SEC)));
    refusedWith("... and nobody slides on it meanwhile", await down.w.svc.beginFill("ann", down.s.id), "BUSY", SLIDE_CHECKING);
    const again = down.w.proofs.down;
    down.w.proofs.down = false;
    await searchLook(down.w);
    check("... once it answers, it ends", again && peek(down.w, down.s.id).status === "expired", standing(down.w, down.s.id));

    // It answers, and lists a trade that it cannot show, for an hour and a half.
    const dim = await dated();
    while (dim.w.clock.now < until - SWEEP_EVERY_MS) await look(dim.w);
    dim.w.proofs.ofOrder.set(dim.s.id, LISTED_NOT_SHOWN);
    dim.w.clock.now = until;
    await watchFor(dim.w, 90 * MIN);
    check("its chain lists a trade that it cannot show: it does not end over that either", isLive(peek(dim.w, dim.s.id).status), standing(dim.w, dim.s.id));
    dim.w.proofs.ofOrder.delete(dim.s.id);
    dim.w.lands(`sig:${sig(14)}`, worth(100), { side: "buy", at: dim.s.began + 9 * SEC });
    await searchLook(dim.w);
    check("... shown, it fills the order", peek(dim.w, dim.s.id).fillRef === `sig:${sig(14)}`, standing(dim.w, dim.s.id));

    const never = await dated();
    never.w.proofs.down = true;
    never.w.clock.now = never.s.began + PRIOR_SLIDE_SEARCH_MS;
    await never.w.svc.sweep();
    check("a source that never answers keeps it for as long as a search reaches back", peek(never.w, never.s.id).status === "triggered");
    never.w.advance(1);
    await never.w.svc.sweep();
    check("... and no longer", peek(never.w, never.s.id).status === "expired", standing(never.w, never.s.id));

    const paused = await dated();
    paused.w.switches.watching = false;
    await pastIt(paused.w);
    await watchFor(paused.w, 5 * MIN);
    check("its date passes in a pause: it stands as it is", peek(paused.w, paused.s.id).status === "triggered", standing(paused.w, paused.s.id));
    paused.w.switches.watching = true;
    await searchLook(paused.w);
    check("... and ends when the watcher is back", peek(paused.w, paused.s.id).status === "expired", standing(paused.w, paused.s.id));
  });

  await scene("its trade is found, and the order has just ended", async () => {
    // Two at the same moment. The other one's look came before the chain showed
    // the trade, found nothing, and took the order down. This one's finds it. (It
    // was thrown away, and the trade was on nobody's record.)
    for (const what of ["a change", "a cancel", "a slide", "a look of the watcher's", "its end date"] as const) {
      const w = world();
      const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100, slPct: -20, ...(what === "its end date" ? { expiresAt: w.clock.now + 9 * MIN } : {}) });
      w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: s.began + 9 * SEC, seenAt: s.over + 5 * SEC });
      w.advance(what === "its end date" ? 10 * MIN : 20 * SEC);
      const count = w.store.all().length;
      w.proofs.during = async () => {
        const down = await w.store.move(s.id, { type: "cancel", reason: "user" }, w.clock.now, { userId: "ann" });
        if (!down.ok) throw new Error("it was not taken down in between");
      };
      if (what === "a change") refusedWith("a change: it has traded, and nothing is placed", await w.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: s.id })), "ALREADY_FILLED");
      else if (what === "a cancel") refusedWith("a cancel: it has traded", await w.svc.cancel("ann", s.id), "ALREADY_FILLED");
      else if (what === "a slide") refusedWith("a slide: it has traded, and there is no second one", await w.svc.beginFill("ann", s.id), "ALREADY_FILLED");
      else {
        for (let i = 0; i < 12 && w.proofs.during; i += 1) await searchLook(w);
        check(`${what}: counted as filled`, w.proofs.during === null);
      }
      check(`... ${what}: it is filled by that trade, its stop stands, and its owner's bell rings`, peek(w, s.id).status === "filled" && peek(w, s.id).fillRef === `sig:${sig(1)}` && exitOf(w, s.id, "stop-loss")?.status === "open" && w.store.all().length === count + 1 && bellsOf(w, s.id).length > 0, standing(w, s.id));
    }
    // Or it is being slid on once more, that slide's own look having come too
    // early as well. The first slide's trade fills it there and then: a look
    // for the second one's begins where that slide does, and would never find it.
    for (const what of ["a change", "a cancel", "a look of the watcher's"] as const) {
      const w = world();
      const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
      w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: s.began + 9 * SEC, seenAt: Number.POSITIVE_INFINITY });
      w.advance(20 * SEC);
      let second: BegunFill | null = null;
      w.proofs.during = async () => {
        second = value(await w.svc.beginFill("ann", s.id), "the second slide");
        w.proofs.chain[0].seenAt = w.clock.now;
      };
      if (what === "a change") refusedWith("a change, with a second slide just begun: it has traded", await w.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: s.id })), "ALREADY_FILLED");
      else if (what === "a cancel") refusedWith("a cancel, with a second slide just begun: it has traded", await w.svc.cancel("ann", s.id), "ALREADY_FILLED");
      else for (let i = 0; i < 12 && w.proofs.during; i += 1) await searchLook(w);
      check(`... ${what}: the first slide's trade fills it`, second !== null && peek(w, s.id).status === "filled" && peek(w, s.id).fillRef === `sig:${sig(1)}`, standing(w, s.id));
    }
    // That trade becomes another order's in between, or the fill cannot be
    // written: the order stays as it ended, and the change goes on.
    for (const why of ["the trade is another order's by then", "the fill cannot be written"] as const) {
      const w = world();
      const other = await sliding(w, "bob", RH, "limit-buy", 90, { sizeUsd: 100 });
      const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
      w.lands(`sig:${sig(1)}`, worth(100), { side: "buy", at: s.began + 9 * SEC, seenAt: s.over + 5 * SEC });
      w.advance(20 * SEC);
      let reached = false;
      const asItIsWritten = async () => {
        reached = true;
        if (why === "the fill cannot be written") return void w.store.failNext("move", { orderId: s.id });
        const took = await w.store.move(other.id, { type: "fill", ref: `sig:${sig(1)}`, at: s.began + 9 * SEC, priceUsd: null, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null }, w.clock.now, { claimId: other.claimId });
        if (!took.ok) throw new Error("the other order did not take it");
      };
      w.proofs.during = async () => {
        await w.store.move(s.id, { type: "cancel", reason: "user" }, w.clock.now, { userId: "ann" });
        // (The slide is to be taken back first, and cannot be. Then the fill.)
        w.store.beforeNext("move", () => w.store.beforeNext("move", asItIsWritten, { orderId: s.id }), { orderId: s.id });
      };
      const changed = await w.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: s.id }));
      check(`${why}: it stays as it ended, and the change goes on`, reached && w.store.armed() === 0 && peek(w, s.id).status === "cancelled" && peek(w, s.id).fillRef === null && changed.ok && changed.value.replacedId === null, `${reached} ${standing(w, s.id)} ${codeOf(changed)}`);
    }
  });

  await scene("a slide let go: the look before another order takes its place", async () => {
    const w = world();
    const tp = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
    const s = await unsettledSlide(w, "ann", MEME, "stop-loss", 80);
    w.lands(`sig:${sig(1)}`, soldShare(100), { at: s.began + 9 * SEC, seenAt: s.over + 5 * SEC });
    w.advance(20 * SEC);
    const there = w.store.all().length;
    const asked70 = body(MEME, "stop-loss", 70);
    const soldIt = "Your stop loss already sold this position, so nothing new was placed.";
    refusedWith("a new stop, and the old one turns out to have sold everything: none is placed, and its owner is told why", await w.svc.place("ann", asked70), "ALREADY_FILLED", soldIt);
    check("... the old one has filled, by the trade it made", peek(w, s.id).fillRef === `sig:${sig(1)}` && w.store.all().length === there, standing(w, s.id));
    check("... its take profit ended with it", peek(w, tp).status === "cancelled" && peek(w, tp).closeReason === "partner-filled", standing(w, tp));
    check("... and its owner's bell rings for it", bellsOf(w, s.id).at(-1)?.at === w.clock.now && w.bell.rung.some((r) => r.notificationId === bellsOf(w, s.id).at(-1)?.id));
    // That answer was lost on the way, and the page sends the same request
    // again. It is not its owner asking once more: a stop would stand over
    // nothing, and sell what they buy next.
    w.advance(3 * SEC);
    refusedWith("the same request come again is told the same", await w.svc.place("ann", asked70), "ALREADY_FILLED", soldIt);
    w.advance(20 * MIN);
    refusedWith("... however late it comes", await w.svc.place("ann", asked70), "ALREADY_FILLED", soldIt);
    check("... and it places nothing", w.store.all().length === there, standing(w, s.id));
    // (They may hold some elsewhere: asked for again, it is placed.)
    const next = await place(w, "ann", MEME, "stop-loss", 70);
    check("... asked for once more it is placed, and takes nothing's place", next.replacedId === null && peek(w, next.order.id).status === "open" && peek(w, s.id).status === "filled", standing(w, s.id, next.order.id));

    // Its connection drops while the old one is being looked into, and the page
    // sends the same request again: both are at the server at once. The second
    // to come lost the race for that sale, took it for "there is none", and was
    // placed over nothing.
    for (const when of ["while the old one's sale is being looked for", "as that sale is being written", "reading what stands as that sale is being written, and placed after it", "when it has been written, and nothing is said yet"] as const) {
      const x = world();
      const o = await unsettledSlide(x, "ann", MEME, "stop-loss", 80);
      x.lands(`sig:${sig(5)}`, soldShare(100), { at: o.began + 9 * SEC, seenAt: o.over + 5 * SEC });
      x.advance(20 * SEC);
      const request = body(MEME, "stop-loss", 70);
      const answers: string[] = [];
      const second: Promise<void>[] = [];
      const again = async () => void answers.push(codeOf(await x.svc.place("ann", request)));
      if (when === "while the old one's sale is being looked for") x.proofs.during = again;
      else if (when === "as that sale is being written") x.store.beforeNext("move", () => x.store.beforeNext("move", again, { orderId: o.id }), { orderId: o.id });
      else if (when === "reading what stands as that sale is being written, and placed after it") {
        // (The first is taken back, then filled: the second runs up to its own
        // write in between, and waits there for that fill.)
        let there = false;
        const between = async () => {
          x.store.beforeNext("place", async () => {
            there = true;
            if (!(await comesTrue(() => peek(x, o.id).status === "filled"))) throw new Error("the sale was never written");
          });
          second.push(again());
          if (!(await comesTrue(() => there))) throw new Error("the second never got to its write");
        };
        x.store.beforeNext("move", () => x.store.beforeNext("move", between, { orderId: o.id }), { orderId: o.id });
      } else {
        // (The first one's look ends with the bell, and the second waits for
        // that look: it gets as far as that while the bell is being rung.)
        x.bell.slow = async () => {
          x.bell.slow = null;
          second.push(again());
          await comesTrue(() => false, 50);
        };
      }
      answers.push(codeOf(await x.svc.place("ann", request)));
      await Promise.all(second);
      const want = when === "as that sale is being written" ? "FILL_IN_PROGRESS,ALREADY_FILLED" : "ALREADY_FILLED,ALREADY_FILLED";
      check(`the same request twice at once, the second ${when}: neither is placed, and what they are told is so`, answers.join() === want && x.store.armed() === 0 && x.store.all().length === 1 && peek(x, o.id).fillRef === `sig:${sig(5)}`, `${answers.join()}: ${standing(x, ...x.store.all().map((e) => e.id))}`);
    }

    // A sale that fits it is there, and a slide in flight may be the one that
    // made it. Whose it is will be known in minutes, and till then no new one
    // takes its place.
    const doubt = world();
    const above = (await place(doubt, "ann", MEME, "limit-sell", 110, { sizePct: 90 })).order.id;
    const old = await unsettledSlide(doubt, "ann", MEME, "stop-loss", 80);
    doubt.market.live(MEME, 110);
    for (let i = 0; i < 4 && peek(doubt, above).status === "open"; i += 1) await look(doubt);
    const flying = await slideOn(doubt, "ann", above);
    doubt.advance(3 * SEC);
    doubt.lands(`sig:${sig(3)}`, soldShare(90));
    doubt.advance(3 * SEC);
    refusedWith("a sale is there that may be the old one's: a new stop waits", await doubt.svc.place("ann", body(MEME, "stop-loss", 70)), "BUSY", SLIDE_CHECKING);
    check("... and the old one stands", isLive(peek(doubt, old.id).status) && peek(doubt, above).status === "filling", standing(doubt, old.id, above));
    check("(the sale was the other's)", value(await sent(doubt, "ann", flying, sig(3)), "the report").status === "filled");
    const since = await place(doubt, "ann", MEME, "stop-loss", 70);
    check("... then it takes the old one's place", since.replacedId === old.id && peek(doubt, old.id).status === "cancelled", standing(doubt, old.id, since.order.id));

    // The same while its account has no searches left for this minute.
    const spent = world();
    const spare = await ready(spent, "ann", RH, "limit-sell", 110);
    const held = await unsettledSlide(spent, "ann", MEME, "stop-loss", 80);
    spent.lands(`sig:${sig(4)}`, soldShare(100), { at: held.began + 9 * SEC, seenAt: held.over + 5 * SEC });
    spent.advance(20 * SEC);
    await spendSearches(spent, spare);
    refusedWith("the old one's sale cannot be looked for this minute: a new stop waits for that, too", await spent.svc.place("ann", body(MEME, "stop-loss", 70)), "BUSY", SLIDE_CHECKING);
    spent.advance(MIN);
    // (And that it was turned away cannot be written down: it is, all the same.)
    spent.store.failNext("note", { orderId: held.id });
    refusedWith("... then it is told that all is sold", await spent.svc.place("ann", body(MEME, "stop-loss", 70)), "ALREADY_FILLED", soldIt);
    check("... and nothing is placed", spent.store.armed() === 0 && spent.store.all().length === 2 && peek(spent, held.id).fillRef === `sig:${sig(4)}`, standing(spent, held.id));

    // It sold a part: there is something left for a new one to sell.
    const part = world();
    const p = await unsettledSlide(part, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
    part.lands(`sig:${sig(1)}`, soldShare(50), { at: p.began + 9 * SEC, seenAt: p.over + 5 * SEC });
    part.advance(20 * SEC);
    const rest = await place(part, "ann", MEME, "stop-loss", 70);
    check("a new stop, and the old one has sold half: that one has filled, and the new one stands", peek(part, p.id).fillRef === `sig:${sig(1)}` && !peek(part, p.id).soldAll && rest.replacedId === null && peek(part, rest.order.id).status === "open", standing(part, p.id, rest.order.id));

    // A buy's own stop is not replaced by it, so there is nothing to look for.
    const b = world();
    const { sl } = await boughtWith(b, "ann", MEME);
    const own = (sl as OrderRecord).id;
    await reach(b, MEME, own, 72);
    await leftUnsettled(b, "ann", await slideOn(b, "ann", own));
    const asked = b.proofs.asked.length;
    await place(b, "ann", MEME, "stop-loss", 60);
    check("a new stop for the asset: a buy's own stop stands, and is not looked into", b.proofs.asked.length === asked && peek(b, own).status === "triggered", standing(b, own));
  });

  await scene("a slide let go: its partner was placed after it was over", async () => {
    // Told that nothing was sold, its owner placed a stop. The sale turns up:
    // it was made before there was that stop, which is about what is held since.
    for (const [what, first] of [["placed after that slide was over", false], ["there from the start", true]] as const) {
      const w = world();
      const before = first ? (await place(w, "ann", MEME, "stop-loss", 70)).order.id : null;
      const s = await unsettledSlide(w, "ann", MEME, "take-profit", 110);
      w.advance(5 * SEC);
      const stop = before ?? (await place(w, "ann", MEME, "stop-loss", 70)).order.id;
      w.lands(`sig:${sig(1)}`, soldShare(100), { at: s.began + 9 * SEC, seenAt: w.clock.now + 5 * SEC });
      await watchFor(w, 2 * MIN);
      check("(the take profit's sale is found)", peek(w, s.id).fillRef === `sig:${sig(1)}` && peek(w, s.id).linkId !== null && peek(w, s.id).linkId === peek(w, stop).linkId, standing(w, s.id, stop));
      check(`a stop ${what} ${first ? "ends with it" : "stands"}`, peek(w, stop).status === (first ? "cancelled" : "open"), standing(w, stop));
      if (first) continue;
      // ... and through a slide of its own.
      await reach(w, MEME, stop, 70);
      const own = await slideOn(w, "ann", stop);
      w.advance(5 * SEC);
      check("... and is ready again after a slide of its own that sent nothing", value(await nothingSent(w, "ann", own, "User rejected the request"), "the stop's report").status === "triggered", standing(w, stop));
    }
  });

  await scene("a slide let go: a late name of a trade that is filling another order", async () => {
    const w = world();
    const [a, b] = await pairReady(w, MEME, "limit-buy", buy, buy);
    const one = await slideOn(w, "ann", a);
    w.advance(5 * SEC);
    value(await nothingSent(w, "ann", one, "User rejected the request"), "the first's report");
    check("(let go, with nothing left to settle)", peek(w, a).status === "triggered" && peek(w, a).attention === null, standing(w, a));
    const two = await slideOn(w, "ann", b);
    w.lands(`sig:${sig(1)}`, worth(100), { side: "buy" });
    w.advance(5 * SEC);
    // Between the first one's taking back and its fill, the other's browser
    // names the same trade, and it is that one's.
    w.store.beforeNext("move", () => {
      w.store.beforeNext("move", async () => void value(await sent(w, "ann", two, sig(1)), "the second's report"), { orderId: a });
    }, { orderId: a });
    await w.svc.reportFill("ann", a, { claimId: one.claimId, outcome: "sent", txId: sig(1) });
    check("it fills the other", w.store.armed() === 0 && peek(w, b).fillRef === `sig:${sig(1)}`, standing(w, a, b));
    check("... and what the first one's slide did is not known: it is ready again, and looked into", peek(w, a).status === "triggered" && peek(w, a).attention === "unconfirmed-attempt" && peek(w, a).fillAttempts === 1, standing(w, a));
  });

  await scene("a slide in flight is named a trade from before it", async () => {
    // It is held against its own beginning. (Only a name that comes LATE may be
    // an earlier slide's.)
    const w = world();
    const s = await sliding(w, "ann", MEME, "limit-buy", 90, buy);
    w.advance(5 * SEC);
    value(await nothingSent(w, "ann", s, "User rejected the request"), "the first report");
    w.advance(FILL_LANDING_MS.launch + 30 * SEC);
    w.lands(`sig:${sig(1)}`, worth(100), { side: "buy" });
    w.advance(FILL_EVIDENCE_SKEW_MS + 30 * SEC);
    w.market.live(MEME, 90);
    const second = await slideOn(w, "ann", s.id);
    w.advance(5 * SEC);
    const told = value(await sent(w, "ann", second, sig(1)), "the second report");
    check("one that its owner made by hand before it does not fill the order", told.status === "triggered" && peek(w, s.id).fillRef === null && peek(w, s.id).fillAttempts === 2, standing(w, s.id));
  });

  await scene("a trade that came out nearer to the size of a slide that was over by then", async () => {
    // $110, declined in the wallet; then $100, which traded, and its tab was
    // closed. What it bought came to $107.
    const w = world();
    const [declined, traded] = await pairReady(w, MEME, "limit-buy", { sizeUsd: 110 }, { sizeUsd: 100 });
    const a = await slideOn(w, "ann", declined);
    w.advance(5 * SEC);
    value(await nothingSent(w, "ann", a, "User rejected the request"), "the first's report");
    w.advance(15 * SEC);
    const b = await slideOn(w, "ann", traded);
    w.lands(`sig:${sig(1)}`, worth(107), { side: "buy", at: b.began + 5 * SEC });
    w.clock.now = b.began + FILL_CLAIM_TTL_MS + SEC;
    await w.svc.sweep();
    check("it is the second one's", peek(w, traded).fillRef === `sig:${sig(1)}` && peek(w, declined).status === "triggered", standing(w, declined, traded));

    // A browser that says after six minutes that nothing was sent was at it
    // until then: its slide was not over, however long ago the server would
    // have stopped waiting.
    const x = world();
    const [quick, slow] = await pairReady(x, MEME, "limit-buy", { sizeUsd: 110 }, { sizeUsd: 100 });
    const s = await slideOn(x, "ann", slow);
    x.clock.now = s.began + 4 * MIN;
    const q = await slideOn(x, "ann", quick);
    x.advance(5 * SEC);
    value(await nothingSent(x, "ann", q, "User rejected the request"), "the quick one's report");
    x.lands(`sig:${sig(2)}`, worth(107), { side: "buy", at: s.began + 5.5 * MIN, seenAt: s.began + 5.5 * MIN });
    x.clock.now = s.began + 6 * MIN;
    check("nor is one made in the last minutes of a long slide another's", value(await nothingSent(x, "ann", s, "Transaction was not confirmed"), "the slow one's report").status === "filled" && peek(x, slow).fillRef === `sig:${sig(2)}`, standing(x, quick, slow));
  });

  await scene("the slide: when it begins", async () => {
    // A launch's trade is dated by its chain, and a chain's clock may run
    // behind this one. A stock buy is dated by this server's own record.
    const w = world();
    const id = await ready(w, "ann", MEME, "stop-loss", 80);
    w.advance(MIN);
    const chain = w.clock.now - 40 * SEC;
    w.market.taken(MEME, 80, chain);
    const begun = value(await w.svc.beginFill("ann", id), "the slide");
    check("a launch's begins by its chain's clock, forty seconds behind", peek(w, id).fillStartedAt === chain && begun.claimExpiresAt === iso(chain + FILL_CLAIM_TTL_MS), show([peek(w, id).fillStartedAt, chain, begun.claimExpiresAt]));
    w.lands(`sig:${sig(1)}`, soldShare(100), { at: chain + 3 * SEC, seenAt: w.clock.now + 3 * SEC });
    await searchLook(w);
    check("... so the slide's own trade, which that clock dates before the slide by ours, is found", peek(w, id).fillRef === `sig:${sig(1)}`, standing(w, id));

    const x = world();
    const share = await ready(x, "ann", STOCK, "limit-buy", 90, buy);
    x.advance(MIN);
    x.market.taken(STOCK, 90, x.clock.now - 40 * SEC);
    const bought = value(await x.svc.beginFill("ann", share), "the slide");
    check("a stock's begins now, however old its price is", peek(x, share).fillStartedAt === x.clock.now && bought.claimExpiresAt === iso(x.clock.now + FILL_CLAIM_TTL_MS), show([peek(x, share).fillStartedAt, x.clock.now]));
  });

  await scene("a slow look, and a first sighting that was dropped meanwhile", async () => {
    const w = world();
    const id = (await place(w, "ann", MEME, "limit-buy", 90)).order.id;
    w.market.live(MEME, 90);
    await look(w);
    check("(seen at its level once)", peek(w, id).status === "open" && peek(w, id).pendingSince !== null);
    w.advance(SWEEP_EVERY_MS);
    // While this look's price is on its way, another look finds the price gone
    // back, and what it saw first no longer counts.
    w.market.during = async () => {
      w.market.live(MEME, 100);
      await w.svc.sweep();
      w.market.live(MEME, 90);
    };
    const t = await w.svc.sweep();
    check("it does not make the order ready on the strength of it", peek(w, id).status === "open" && t.triggered === 0, standing(w, id));
    await watchFor(w, MIN);
    check("... which two sightings since then do", peek(w, id).status === "triggered", standing(w, id));
  });
}

// ─────────────────────────── a limit buy's own take profit and stop ───────────────────────────

/** What a buy brought in, as its proof gives it. */
const boughtFor = (usd: number, tokens: number | null): TradeSize => ({ usd, tokens, shareSold: null, shareLeft: null });
/** A sell of so many tokens, out of a holding they were this share of; and
 *  what was left of it, where that is not simply the rest. */
const soldTokens = (tokens: number | null, pct: number | null, usd: number | null = null, left: number | null = pct === null ? null : 1 - pct / 100): TradeSize => ({
  usd,
  tokens,
  shareSold: pct === null ? null : pct / 100,
  shareLeft: left,
});

let trades = 90_000;
/** A new trade's name on this asset's chain: as a browser reports it, and as
 *  it is kept. */
function aTrade(asset: OrderAsset): { txId: string; ref: string } {
  trades += 1;
  return asset.chain === "solana" ? { txId: sig(trades), ref: `sig:${sig(trades)}` } : { txId: hash(trades), ref: `tx:${hash(trades)}` };
}
/** Slide on a ready order and make a trade of this size, which its browser names. */
async function fills(w: World, userId: string, asset: OrderAsset, id: string, size: TradeSize | null, wallet?: string): Promise<OrderRecord> {
  return landsOn(w, asset, await slideOn(w, userId, id), size, wallet);
}
/** The trade of a slide that is in flight. */
async function landsOn(w: World, asset: OrderAsset, s: Slide, size: TradeSize | null, wallet?: string): Promise<OrderRecord> {
  const t = aTrade(asset);
  w.advance(2 * SEC);
  w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, size, undefined, wallet));
  w.advance(SEC);
  value(await sent(w, peek(w, s.id).userId, s, t.txId), "the report");
  const o = peek(w, s.id);
  if (o.status !== "filled") throw new Error(`the ${o.kind} did not fill: it is ${o.status}`);
  return o;
}
interface Bought {
  buy: OrderRecord;
  tp: OrderRecord | null;
  sl: OrderRecord | null;
}
const exitOf = (w: World, buyId: string, kind: "take-profit" | "stop-loss") => w.store.all().find((o) => o.parentId === buyId && o.kind === kind) ?? null;
/** A limit buy at $90 for $25 that carries +50% and -20%, filled: a quarter
 *  of a token and a bit. `wallet`: the one it is for, and that its proof names. */
async function boughtWith(w: World, userId: string, asset: OrderAsset, over: Record<string, unknown> = {}, size: TradeSize | null = boughtFor(25, 0.28), wallet?: string): Promise<Bought> {
  w.market.live(asset, 100);
  const id = await ready(w, userId, asset, "limit-buy", 90, { tpPct: 50, slPct: -20, ...(wallet === undefined ? {} : { wallet }), ...over });
  const buy = await fills(w, userId, asset, id, size, wallet);
  return { buy, tp: exitOf(w, id, "take-profit"), sl: exitOf(w, id, "stop-loss") };
}
/** Bring the price here and look until this order is ready. */
async function reach(w: World, asset: OrderAsset, id: string, priceUsd: number): Promise<void> {
  w.market.live(asset, priceUsd);
  for (let i = 0; i < 6 && peek(w, id).status === "open"; i += 1) await look(w);
  if (peek(w, id).status !== "triggered") throw new Error(`the ${peek(w, id).kind} did not become ready at ${priceUsd}`);
}
const statusesOf = (w: World, ids: readonly (string | undefined)[]) => ids.map((id) => (id === undefined ? "none" : peek(w, id).status)).join();

async function carried() {
  await scene("exits: they begin with the buy's fill", async () => {
    const w = world();
    const placed = await place(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    check("a waiting buy carries them as two gains, and nothing else is kept", placed.order.tpPct === 50 && placed.order.slPct === -20 && !placed.order.held && placed.order.parentId === null && w.store.all().length === 1, show(placed.order));
    w.market.live(MEME, 90);
    await look(w);
    await look(w);
    check("ready, still nothing else: there is nothing to sell yet", peek(w, placed.order.id).status === "triggered" && w.store.all().length === 1);
    const s = await slideOn(w, "ann", placed.order.id);
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, boughtFor(25, 0.28)));
    const lines = w.store.events.length;
    const rung = w.store.notifications.length;
    const told = value(await sent(w, "ann", s, t.txId), "the report");
    const [buy, ...exits] = w.store.all();
    check("its fill says how many tokens it brought in, and it is held", told.status === "filled" && told.held && told.fill.tokens === "0.28" && buy.filledTokens === 0.28 && buy.putAwayAt === null, show(told));
    const about = (o: OrderRecord) => ({ kind: o.kind, level: o.levelUsd, usd: o.sizeUsd, pct: o.sizePct, tokens: o.sizeTokens, parent: o.parentId, ends: o.expiresAt, status: o.status, at: o.createdAt, by: o.userId, slippage: o.slippageBps, exits: [o.tpPct, o.slPct] });
    const same = { usd: null, pct: null, tokens: 0.28, parent: buy.id, ends: null, status: "open", at: w.clock.now, by: "ann", slippage: buy.slippageBps, exits: [null, null] };
    check(
      "the two are orders now: at the buy's level and its gains, of the tokens it brought in, with no end date though the buy had one",
      buy.expiresAt !== null && eq(exits.map(about), [{ kind: "take-profit", level: 135, ...same }, { kind: "stop-loss", level: 72, ...same }]),
      show(exits.map(about))
    );
    check("they are each other's, and not the buy's", exits.length === 2 && exits[0].linkId !== null && exits[0].linkId === exits[1].linkId && buy.linkId === null);
    check("each has its own history, opening with \"placed\"", eq(w.store.events.slice(lines).map((e) => [e.orderId, e.type]), [[buy.id, "reported"], [buy.id, "filled"], [exits[0].id, "placed"], [exits[1].id, "placed"]]), show(w.store.events.slice(lines)));
    check("no bell for any of it: its owner is looking at the screen", w.store.notifications.length === rung);
    const all = value(await w.svc.list("ann", {}), "the list");
    const drawn = chartOrders(all);
    check("the list has all three", eq(new Set(all.map((o) => o.id)), new Set([buy.id, exits[0].id, exits[1].id])));
    check("the chart has one: a trade that is held, with both", drawn.length === 1 && drawn[0].id === buy.id && drawn[0].tpPct === 50 && drawn[0].slPct === -20 && typeof drawn[0].filledAt === "number", show(drawn));
    check("a page's look answers with all three too, or its chart would lose the buy", eq(new Set(value(await w.svc.check("ann", MEME), "the look").map((o) => o.id)), new Set(all.map((o) => o.id))));
    check("a list of what can still act has the two and not the buy", eq(new Set(value(await w.svc.list("ann", { liveOnly: true }), "the list").map((o) => o.id)), new Set(exits.map((o) => o.id))));
    check("nobody else is shown any of them", value(await w.svc.list("bob", {}), "the list").length === 0);
    const again = value(await sent(w, "ann", s, t.txId), "the report");
    check("the same report again starts no second pair", again.status === "filled" && w.store.all().length === 3);
    await look(w);
    check("the watcher looks at both", exits.every((o) => peek(w, o.id).lastPriceUsd === 90));
  });

  await scene("exits: one that sells its buy ends it", async () => {
    const w = world();
    const ownTp = (await place(w, "ann", MEME, "take-profit", 200)).order.id;
    const ownSl = (await place(w, "ann", MEME, "stop-loss", 40)).order.id;
    const { buy, tp, sl } = await boughtWith(w, "ann", MEME);
    if (!tp || !sl) return check("both began", false);
    check("the asset's own pair is untouched by a buy's", statusesOf(w, [ownTp, ownSl]) === "open,open" && peek(w, ownTp).linkId !== tp.linkId);
    const rung = w.store.notifications.length;
    await reach(w, MEME, tp.id, 136);
    check("its take profit is reached and rings like any other", w.store.notifications.length === rung + 1 && w.store.notifications[rung].orderId === tp.id);
    const begun = value(await w.svc.beginFill("ann", tp.id), "the slide");
    check("it sells what the buy brought in: so many tokens", eq(begun.plan, { side: "sell", sizing: { tokens: 0.28 }, slippagePct: tp.slippageBps / 100, levelUsd: 135, priceUsd: 136 }), show(begun.plan));
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, soldTokens(0.28, 40)));
    const before = w.store.notifications.length;
    value(await w.svc.reportFill("ann", tp.id, { claimId: begun.claimId, outcome: "sent", txId: t.txId }), "the report");
    check("filled: its stop goes with it, and the buy is put away", statusesOf(w, [tp.id, sl.id, buy.id]) === "filled,cancelled,filled" && peek(w, sl.id).closeReason === "partner-filled" && peek(w, buy.id).putAwayAt === w.clock.now);
    check("the buy's history says so", names(w, buy.id).pop() === "put-away");
    check("the chart has neither line nor card left of it", chartOrders(value(await w.svc.list("ann", {}), "the list")).map((o) => o.id).sort().join() === [ownTp, ownSl].sort().join());
    check("no bell for what its owner just did", w.store.notifications.length === before);
    check("the asset's own pair still stands: this sold a part", statusesOf(w, [ownTp, ownSl]) === "open,open");
    await watchFor(w, MIN);
    check("and nothing of it comes back", statusesOf(w, [tp.id, sl.id, buy.id]) === "filled,cancelled,filled");
  });

  await scene("exits: a stop alone, a take profit alone, none", async () => {
    const w = world();
    const only = await boughtWith(w, "ann", MEME, { tpPct: null });
    check("a stop alone begins alone, and has no partner", only.tp === null && only.sl?.status === "open" && only.sl.linkId === null);
    const gain = await boughtWith(w, "ann", GRAD, { slPct: undefined });
    check("a take profit alone the same", gain.sl === null && gain.tp?.status === "open" && gain.tp.linkId === null);
    const none = await boughtWith(w, "ann", RH, { tpPct: null, slPct: null });
    check("a buy that carries none starts none, and is held all the same", none.tp === null && none.sl === null && none.buy.putAwayAt === null && value(await w.svc.check("ann", RH), "the look").some((o) => o.held));
  });

  await scene("exits: a buy that does not fill starts nothing", async () => {
    const w = world();
    const gone = (await place(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 })).order.id;
    value(await w.svc.cancel("ann", gone), "the cancel");
    const dated = (await place(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20, expiresAt: w.clock.now + 5 * MIN })).order.id;
    await look(w, 5 * MIN);
    const lost = await sliding(w, "ann", RH, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    value(await sent(w, "ann", lost), "the report");
    w.proofs.down = true;
    w.advance(FILL_LONGEST_MS + MIN);
    await look(w, FILL_DISCOVER_EVERY_MS);
    check("cancelled, ended by its date, given up on: three buys, and not one exit", statusesOf(w, [gone, dated, lost.id]) === "cancelled,expired,failed" && w.store.all().length === 3, statusesOf(w, [gone, dated, lost.id]));
    check("none of the three is held", value(await w.svc.list("ann", {}), "the list").every((o) => !o.held));
  });

  await scene("exits: a stop that was passed while the buy was being made", async () => {
    const w = world();
    const id = await ready(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    const s = await slideOn(w, "ann", id);
    w.market.live(MEME, 60);
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, boughtFor(25, 0.28)));
    value(await sent(w, "ann", s, t.txId), "the report");
    const sl = exitOf(w, id, "stop-loss");
    if (!sl) return check("the stop began", false);
    check("it begins, though the price is already under it", sl.status === "open" && sl.levelUsd === 72);
    await look(w);
    check("... is not ready at the first sighting", peek(w, sl.id).status === "open");
    await look(w);
    check("... and is at the second", peek(w, sl.id).status === "triggered" && w.store.notifications.some((n) => n.orderId === sl.id));
  });

  await scene("exits: where the proof cannot say how many tokens", async () => {
    const w = world();
    const { buy, tp, sl } = await boughtWith(w, "ann", MEME, {}, null);
    check("they are sized by the order's dollars at the price it filled at", buy.filledTokens === null && [tp, sl].every((o) => o !== null && Math.abs((o.sizeTokens as number) - 25 / 90) < 1e-12), show([tp?.sizeTokens, sl?.sizeTokens]));
  });

  await scene("exits: who may have them", async () => {
    const w = world();
    refusedWith("a stock's buy carries none: Sigma cannot sell one", await w.svc.place("ann", body(STOCK, "limit-buy", 90, { tpPct: 50 })), "STOCK_SELL_NOT_AVAILABLE", EXIT_COPY.notOnStock("NVDAX"));
    refusedWith("... nor a stop", await w.svc.place("ann", body(STOCK, "limit-buy", 90, { slPct: -20 })), "STOCK_SELL_NOT_AVAILABLE", EXIT_COPY.notOnStock("NVDAX"));
    check("... and is taken without them", codeOf(await w.svc.place("ann", body(STOCK, "limit-buy", 90, { tpPct: null, slPct: null }))) === "ok");
    refusedWith("a sell carries none", await w.svc.place("ann", body(MEME, "limit-sell", 110, { slPct: -20 })), "INVALID_EXITS", EXIT_COPY.buysOnly);
    refusedWith("a loss is not a take profit", await w.svc.place("ann", body(MEME, "limit-buy", 90, { tpPct: -5 })), "INVALID_EXITS", EXIT_COPY.badTakeProfit);
    check("nothing was kept for any of them", w.store.all().length === 1);
    // The same key: the same order, exits and all.
    const sentBody = body(MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    const first = value(await w.svc.place("ann", sentBody), "the order");
    const again = value(await w.svc.place("ann", sentBody), "the same again");
    check("sent again, the same buy with the same two", again.replayed && again.order.id === first.order.id && again.order.tpPct === 50);
    refusedWith("the same key with another stop is not that order", await w.svc.place("ann", { ...sentBody, slPct: -30 }), "INVALID_KEY");
    refusedWith("... nor with none", await w.svc.place("ann", { ...sentBody, tpPct: null, slPct: null }), "INVALID_KEY");
  });

  await scene("exits: beside the asset's own take profit and stop", async () => {
    const w = world();
    const { buy, tp, sl } = await boughtWith(w, "ann", MEME);
    if (!tp || !sl) return check("both began", false);
    w.market.live(MEME, 100);
    const ownTp = await place(w, "ann", MEME, "take-profit", 150, { sizePct: 50 });
    const ownSl = await place(w, "ann", MEME, "stop-loss", 60);
    check("the asset's own pair takes nobody's place", ownTp.replacedId === null && ownSl.replacedId === null && statusesOf(w, [tp.id, sl.id]) === "open,open");
    check("... and is linked to itself", peek(w, ownTp.order.id).linkId !== null && peek(w, ownTp.order.id).linkId === peek(w, ownSl.order.id).linkId && peek(w, ownTp.order.id).linkId !== tp.linkId);
    const newer = await place(w, "ann", MEME, "stop-loss", 55);
    check("a newer stop of the asset's takes the older one's place, and not the buy's", newer.replacedId === ownSl.order.id && statusesOf(w, [sl.id]) === "open");
    // Half of the REST is sold: the buy is still held, and its own pair stands.
    w.purse.tokens.set(assetKey(MEME), 10);
    await reach(w, MEME, tp.id, 151);
    if (peek(w, ownTp.order.id).status !== "triggered") await look(w);
    const half = await fills(w, "ann", MEME, ownTp.order.id, soldTokens(4.86, 48.6));
    check("the asset's own take profit on half sells half of what no buy's own exits are for", half.fillTokens === 4.86, show(half.fillTokens));
    check("the asset's own take profit on half fills: its stop goes, the buy and its pair stand", half.status === "filled" && statusesOf(w, [newer.order.id, tp.id, sl.id]) === "cancelled,triggered,open" && peek(w, buy.id).putAwayAt === null, statusesOf(w, [newer.order.id, tp.id, sl.id]));
  });

  // An order that is not theirs sells, and leaves nothing: they have nothing left
  // to sell. What was LEFT decides, whatever the order asked for; and what it
  // asked for, only where nobody can say what was left. The buys carried
  // nothing here, so such an order is for everything in the wallet.
  const sales = [
    ["a take profit on all of it", "take-profit", {}, soldTokens(3, 100), true],
    ["... whose proof cannot say what was left", "take-profit", {}, null, true],
    ["... whose proof shows that a part was kept", "take-profit", {}, soldTokens(3, 60), false],
    ["a limit sell of all of it", "limit-sell", { sizePct: 100 }, soldTokens(3, 99.6), true],
    ["... of a token that keeps a cut: 97 of a hundred arrived, and nothing was left", "limit-sell", { sizePct: 100 }, soldTokens(2.91, 97, null, 0), true],
    ["a limit sell of three quarters", "limit-sell", { sizePct: 75 }, soldTokens(2.25, 75), false],
    ["... that left nothing all the same", "limit-sell", { sizePct: 75 }, soldTokens(2.25, 75, null, 0), true],
    ["... whose proof cannot say what was left", "limit-sell", { sizePct: 75 }, null, false],
    ["a limit sell in dollars", "limit-sell", { sizePct: undefined, sizeUsd: 40 }, soldTokens(3, 50), false],
    ["... for all that the position was worth", "limit-sell", { sizePct: undefined, sizeUsd: 40 }, soldTokens(3, 100), true],
  ] as const;
  // Where they did carry their own, it is for the rest: three tokens are there,
  // 0.56 of them these two buys'. So it leaves those, and the two go on. Only a
  // wallet that is known to be empty all the same (its owner sold by hand
  // meanwhile) ends them.
  const rests = [
    ["a take profit on all of it", "take-profit", {}, 2.44, soldTokens(2.44, 81.3), false],
    ["... whose proof cannot say what was left", "take-profit", {}, 2.44, null, false],
    ["... that left nothing all the same", "take-profit", {}, 2.44, soldTokens(2.44, 100), true],
    ["a limit sell of all of it", "limit-sell", { sizePct: 100 }, 2.44, soldTokens(2.44, 81.3), false],
    ["... of a token that keeps a cut, and nothing was left", "limit-sell", { sizePct: 100 }, 2.44, soldTokens(2.3668, 97, null, 0), true],
    ["a limit sell of three quarters", "limit-sell", { sizePct: 75 }, 1.83, soldTokens(1.83, 61), false],
    ["a limit sell in dollars", "limit-sell", { sizePct: undefined, sizeUsd: 111 }, 1, soldTokens(1, 33.3), false],
    ["... of more than the rest is worth", "limit-sell", { sizePct: undefined, sizeUsd: 1_110 }, 2.44, soldTokens(2.44, 81.3), false],
  ] as const;
  for (const [what, kind, over, planned, size, ends] of [
    ...sales.map(([what, kind, over, size, ends]) => [what, kind, over, null, size, ends] as const),
    ...rests,
  ]) {
    const beside = planned === null ? "" : ", beside buys that carried their own";
    await scene(`exits: sold by ${what}${beside}`, async () => {
      const w = world();
      const none = planned === null ? { tpPct: null, slPct: null } : {};
      const first = await boughtWith(w, "ann", MEME, none);
      const second = await boughtWith(w, "ann", MEME, { ...none, tpPct: null });
      const elsewhere = await boughtWith(w, "ann", GRAD);
      const theirs = await boughtWith(w, "bob", MEME);
      w.market.live(MEME, 100);
      w.market.live(GRAD, 100);
      w.purse.tokens.set(assetKey(MEME), 3);
      // (For more than the rest is worth, it was placed while there was more.)
      if (typeof over === "object" && "sizeUsd" in over && over.sizeUsd > 200) w.purse.tokens.set(assetKey(MEME), 30);
      const id = (await place(w, "ann", MEME, kind, 110, over)).order.id;
      w.purse.tokens.set(assetKey(MEME), 3);
      await reach(w, MEME, id, 111);
      const s = await slideOn(w, "ann", id);
      check(`${what}${beside}: its slide is for ${planned === null ? "its own size" : `${planned} tokens`}`, peek(w, id).fillTokens === planned, show(peek(w, id).fillTokens));
      const t = aTrade(MEME);
      w.advance(SEC);
      const soldAt = w.clock.now;
      w.proofs.ofRef.set(t.ref, proved(t.ref, soldAt, size));
      const sale = value(await sent(w, "ann", s, t.txId), "the report");
      const own = [first.tp?.id, first.sl?.id, second.sl?.id].filter((x) => x !== undefined);
      check(`${what}${beside}: ${ends ? "every buy held here is over, and its exits with it" : "the buys here are held still"}`, sale.status === "filled" && own.length === (planned === null ? 0 : 3) && own.every((x) => peek(w, x).status === (ends ? "cancelled" : "open")) && [first, second].every((b) => (peek(w, b.buy.id).putAwayAt !== null) === ends), `${sale.status} ${statusesOf(w, own)}`);
      check(`${what}${beside}: another asset's and another account's are not touched`, statusesOf(w, [elsewhere.tp?.id, elsewhere.sl?.id, theirs.tp?.id, theirs.sl?.id]) === "open,open,open,open" && [elsewhere, theirs].every((b) => peek(w, b.buy.id).putAwayAt === null));
    });
  }

  await scene("exits: one buy's own exit sells all that was there", async () => {
    const w = world();
    const first = await boughtWith(w, "ann", MEME);
    const second = await boughtWith(w, "ann", MEME);
    if (!first.sl) return check("it began", false);
    await reach(w, MEME, first.sl.id, 71);
    await fills(w, "ann", MEME, first.sl.id, soldTokens(0.2, 100));
    check(
      "some was sold by hand before it, and its stop sold the rest: the other buy is over too, and has no stop left with nothing to sell",
      [first, second].every((b) => peek(w, b.buy.id).putAwayAt !== null) && statusesOf(w, [first.tp?.id, second.tp?.id, second.sl?.id]) === "cancelled,cancelled,cancelled",
      statusesOf(w, [first.tp?.id, second.tp?.id, second.sl?.id])
    );
  });

  // An account can hold a token in more than one of its wallets.
  for (const [what, from, ends] of [
    ["the wallet it was bought into", WALLET_1, true],
    ["another of the account's wallets", WALLET_2, false],
    ["a wallet that nobody could name", undefined, true],
  ] as const) {
    await scene(`exits: everything is sold out of ${what}`, async () => {
      const w = world();
      const { buy, tp, sl } = await boughtWith(w, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_1);
      check("the buy knows its wallet", buy.filledWallet === WALLET_1 && !buy.soldAll);
      w.market.live(MEME, 100);
      const all = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100, ...(from === undefined ? {} : { wallet: from }) })).order.id;
      await reach(w, MEME, all, 111);
      w.advance(SEC);
      const sale = await fills(w, "ann", MEME, all, soldTokens(3, 100), from);
      check(`${what}: the buy is ${ends ? "over" : "held, and its two stand: its tokens are where they were"}`, sale.soldAll && sale.filledWallet === (from ?? null) && (peek(w, buy.id).putAwayAt !== null) === ends && statusesOf(w, [tp?.id, sl?.id]) === (ends ? "cancelled,cancelled" : "open,open"), statusesOf(w, [tp?.id, sl?.id]));
    });
  }

  // The buy's trade is told only after everything has been sold again: the
  // node was behind, or the phone slept. What it brought in is gone, so there
  // is nothing for a take profit or a stop to sell.
  for (const [how, late] of [
    ["by the watcher, once the chain shows it", false],
    ["by a report that comes most of half an hour late", true],
  ] as const) {
    for (const [what, soldAfter, size, wallet, gone] of [
      ["everything was sold after it", true, soldTokens(3, 100), WALLET_1, true],
      ["everything was sold before it", false, soldTokens(3, 100), WALLET_1, false],
      ["a part was sold after it", true, soldTokens(3, 60), WALLET_1, false],
      ["everything in another wallet was sold after it", true, soldTokens(3, 100), WALLET_2, false],
    ] as const) {
      await scene(`exits: a buy that is proved after a sale, ${how}: ${what}`, async () => {
        const w = world();
        w.purse.tokens.set(assetKey(MEME), 3 / (size.shareSold as number));
        const all = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100, wallet })).order.id;
        const id = await ready(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
        const s = await slideOn(w, "ann", id);
        const buys = aTrade(MEME);
        const slidAt = w.clock.now;
        w.proofs.ofRef.set(buys.ref, NOT_FOUND);
        if (late) {
          w.advance(SILENT.launch);
          await look(w, FILL_DISCOVER_EVERY_MS);
          check("the silent slide was let go", peek(w, id).status === "triggered");
        }
        await reach(w, MEME, all, 111);
        const other = await slideOn(w, "ann", all);
        // (Said before that slide began, the sale would have waited for it.)
        if (!late) value(await sent(w, "ann", s, buys.txId), "the buy's report");
        const sells = aTrade(MEME);
        w.advance(2 * SEC);
        const soldAt = w.clock.now;
        w.proofs.ofRef.set(sells.ref, proved(sells.ref, soldAt, size, undefined, wallet));
        value(await sent(w, "ann", other, sells.txId), "the sale's report");
        check("the sale is known first", peek(w, all).status === "filled" && peek(w, id).status !== "filled");
        // And now the buy.
        w.advance(5 * SEC);
        const rung = w.store.notifications.length;
        w.proofs.ofRef.set(buys.ref, proved(buys.ref, soldAfter ? slidAt + SEC : soldAt + SEC, boughtFor(25, 0.28), undefined, WALLET_1));
        if (late) value(await sent(w, "ann", s, buys.txId), "the buy's late report");
        else await look(w);
        const o = peek(w, id);
        const exits = w.store.all().filter((x) => x.parentId === id);
        check("the buy is filled", o.status === "filled" && o.fillRef === buys.ref && o.filledTokens === 0.28, `${o.status} ${o.fillRef}`);
        if (gone) {
          check("what it bought is gone: it starts neither exit, and is over at once", exits.length === 0 && o.putAwayAt === w.clock.now, show([exits.length, o.putAwayAt]));
          check("... its history says both", eq(names(w, id).slice(-2), ["filled", "put-away"]), show(names(w, id)));
          check("... nothing of it is drawn", chartOrders(value(await w.svc.list("ann", {}), "the list")).length === 0 && !value(await w.svc.get("ann", id), "the order").held);
          w.market.live(MEME, 60);
          await watchFor(w, 2 * MIN);
          check("... and no stop is ever offered on it: the bell says that the buy filled, where its owner had heard that it had not, and nothing more", w.store.notifications.length === rung + (late ? 1 : 0) && w.store.all().filter((x) => x.parentId === id).length === 0);
        } else {
          check("what it bought is still there: it is held, with both", exits.length === 2 && exits.every((x) => x.status === "open") && o.putAwayAt === null, show([exits.length, o.putAwayAt]));
        }
      });
    }
  }

  await scene("exits: a buy that filled after the sale is not a part of it", async () => {
    const w = world();
    const old = await boughtWith(w, "ann", MEME);
    w.market.live(MEME, 100);
    const all = (await place(w, "ann", MEME, "limit-sell", 110, { sizePct: 100 })).order.id;
    await reach(w, MEME, all, 111);
    const s = await slideOn(w, "ann", all);
    w.advance(SEC);
    const soldAt = w.clock.now;
    // The sale is made, and not yet told; meanwhile another buy fills.
    w.advance(SEC);
    const late = await boughtWith(w, "ann", MEME);
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, proved(t.ref, soldAt, soldTokens(3, 100)));
    value(await sent(w, "ann", s, t.txId), "the report");
    check("the older buy is over, the newer one is held with both its exits", peek(w, old.buy.id).putAwayAt !== null && peek(w, late.buy.id).putAwayAt === null && statusesOf(w, [late.tp?.id, late.sl?.id]) === "open,open", statusesOf(w, [late.tp?.id, late.sl?.id]));
  });

  await scene("exits: their owner puts the buy away", async () => {
    const w = world();
    const { buy, tp, sl } = await boughtWith(w, "ann", MEME);
    if (!tp || !sl) return check("both began", false);
    refusedWith("a plain cancel of a buy that has filled is told so, and takes no stop down", await w.svc.cancel("ann", buy.id), "ALREADY_FILLED");
    check("... both stand", statusesOf(w, [tp.id, sl.id]) === "open,open");
    refusedWith("another account's buy is no buy at all", await w.svc.putAway("bob", buy.id), "NOT_FOUND");
    refusedWith("nor is one that does not exist", await w.svc.putAway("ann", "ord_9999"), "NOT_FOUND");
    refusedWith("an exit is not a buy that filled", await w.svc.putAway("ann", tp.id), "NOT_HELD");
    const waiting = (await place(w, "ann", GRAD, "limit-buy", 90, { slPct: -20 })).order.id;
    refusedWith("nor is a buy that waits: that one is cancelled", await w.svc.putAway("ann", waiting), "NOT_HELD");
    check("... and is left waiting", statusesOf(w, [waiting]) === "open");
    w.switches.placing = false;
    w.switches.watching = false;
    const rung = w.store.notifications.length;
    const out = value(await w.svc.putAway("ann", buy.id), "putting it away");
    check("put away, with everything switched off: no longer held, and both are cancelled", !out.held && out.status === "filled" && statusesOf(w, [tp.id, sl.id]) === "cancelled,cancelled" && [tp, sl].every((o) => peek(w, o.id).closeReason === "partner-filled"));
    check("... its owner is not told of what they did", w.store.notifications.length === rung);
    const at = peek(w, buy.id).putAwayAt;
    const lines = w.store.events.length;
    w.advance(MIN);
    check("put away again: the same answer, and nothing written", !value(await w.svc.putAway("ann", buy.id), "again").held && peek(w, buy.id).putAwayAt === at && w.store.events.length === lines);
    const bought = await fills(w, "ann", STOCK, await (async () => { w.switches.placing = w.switches.watching = true; return ready(w, "ann", STOCK, "limit-buy", 90); })(), boughtFor(25, 0.27));
    refusedWith("a stock's buy is over once it filled: there is nothing to put away", await w.svc.putAway("ann", bought.id), "NOT_HELD");
    check("... and it is not shown as held", !value(await w.svc.get("ann", bought.id), "the order").held);
  });

  await scene("exits: one that is mid-slide when its buy is over", async () => {
    for (const lands of [false, true]) {
      const w = world();
      const { buy, tp, sl } = await boughtWith(w, "ann", MEME);
      if (!tp || !sl) return check("both began", false);
      await reach(w, MEME, tp.id, 136);
      const s = await slideOn(w, "ann", tp.id);
      const rung = w.store.notifications.length;
      value(await w.svc.putAway("ann", buy.id), "putting it away");
      check("its slide is left alone: its trade may be on its way", statusesOf(w, [tp.id, sl.id]) === "filling,cancelled" && peek(w, tp.id).expiresAt === w.clock.now);
      w.advance(5 * SEC);
      if (lands) {
        const t = aTrade(MEME);
        w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, soldTokens(0.28, 40)));
        value(await sent(w, "ann", s, t.txId), "the report");
        check("a trade that did go out fills it all the same", statusesOf(w, [tp.id]) === "filled" && peek(w, buy.id).putAwayAt !== null);
      } else {
        const told = value(await nothingSent(w, "ann", s), "the report");
        check("once nothing came of it, it is over too, and is never offered again", told.status === "expired" && told.closed.reason === "partner-filled" && peek(w, tp.id).closedAt === w.clock.now, show(told));
        await watchFor(w, MIN);
        check("... for good", statusesOf(w, [tp.id]) === "expired");
      }
      check("no bell for any of it", w.store.notifications.length === rung);
    }
    // The closing write is lost: the watcher's next look ends it.
    const w = world();
    const { buy, tp } = await boughtWith(w, "ann", MEME);
    if (!tp) return check("it began", false);
    await reach(w, MEME, tp.id, 136);
    const s = await slideOn(w, "ann", tp.id);
    value(await w.svc.putAway("ann", buy.id), "putting it away");
    w.store.beforeNext("move", () => w.store.failNext("move", { orderId: tp.id }), { orderId: tp.id });
    await rejection(async () => void (await nothingSent(w, "ann", s)));
    w.store.disarm();
    const rung = w.store.notifications.length;
    await look(w);
    check("where a write was lost on the way, the watcher's next look ends it, quietly", ["expired", "filling"].includes(peek(w, tp.id).status) && w.store.notifications.length === rung, peek(w, tp.id).status);
  });

  await scene("exits: their owner takes one of them down", async () => {
    const w = world();
    const { buy, tp, sl } = await boughtWith(w, "ann", MEME);
    if (!tp || !sl) return check("both began", false);
    value(await w.svc.cancel("ann", tp.id), "the cancel");
    check("the other stands, and the buy is held", statusesOf(w, [tp.id, sl.id]) === "cancelled,open" && peek(w, buy.id).putAwayAt === null);
    const drawn = chartOrders(value(await w.svc.list("ann", {}), "the list"));
    check("the chart has the buy with the one that is left", drawn.length === 1 && drawn[0].slPct === -20 && !("tpPct" in drawn[0]), show(drawn));
    await reach(w, MEME, sl.id, 71);
    await fills(w, "ann", MEME, sl.id, soldTokens(0.27, 100));
    check("and it ends the buy when it fills", peek(w, buy.id).putAwayAt !== null && chartOrders(value(await w.svc.list("ann", {}), "the list")).length === 0);
  });

  // Rule 3, for a size in tokens: what a search may take for an exit's trade.
  for (const [what, size, fits] of [
    ["as many tokens", soldTokens(0.28, 40), true],
    ["a tenth fewer", soldTokens(0.2521, 36), true],
    ["fewer than that", soldTokens(0.2519, 36), false],
    ["half as many", soldTokens(0.14, 20), false],
    ["a tenth more", soldTokens(0.3079, 44), true],
    ["more than that", soldTokens(0.3081, 44), false],
    ["a tenth of them, which was everything there was", soldTokens(0.028, 100), true],
    ["ten times as many, which was everything there was", soldTokens(2.8, 100), false],
    ["a sale whose tokens cannot be told", soldTokens(null, 100, 38), false],
  ] as const) {
    await scene(`exits: a trade nobody named, of ${what}`, async () => {
      const w = world();
      const { tp } = await boughtWith(w, "ann", MEME);
      if (!tp) return check("it began", false);
      await reach(w, MEME, tp.id, 136);
      const s = await slideOn(w, "ann", tp.id);
      w.advance(3 * SEC);
      const ref = aTrade(MEME).ref;
      w.lands(ref, size);
      w.advance(2 * SEC);
      value(await sent(w, "ann", s), "the report");
      const o = peek(w, tp.id);
      check(`${what}: ${fits ? "fills it" : "does not"}`, fits ? o.status === "filled" && o.fillRef === ref : o.status !== "filled", `${o.status} ${o.fillRef}`);
    });
  }

  await scene("exits: they count, and a cap never stands in a fill's way", async () => {
    const w = world();
    const buys: string[] = [];
    for (let i = 0; i < ROOM; i += 1) buys.push((await place(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 })).order.id);
    refusedWith("the asset is full", await w.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET");
    w.market.live(MEME, 90);
    await look(w);
    await look(w);
    await fills(w, "ann", MEME, buys[0], boughtFor(25, 0.28));
    check("a buy that fills at the cap still starts both its exits", exitOf(w, buys[0], "take-profit") !== null && exitOf(w, buys[0], "stop-loss") !== null);
    refusedWith("... and the buy has its place until what it bought is sold: the asset is still full", await w.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    value(await w.svc.putAway("ann", buys[0]), "putting it away");
    check("put away, there is room for one", codeOf(await w.svc.place("ann", body(MEME, "limit-buy", 80))) === "ok");
  });

  await scene("exits: a buy that is held is never lost from its owner's list", async () => {
    const w = world();
    const { buy } = await boughtWith(w, "ann", MEME);
    // Three hundred newer orders come and go: more than a list holds.
    for (let i = 0; i < 300; i += 1) {
      w.advance(SEC);
      value(await w.svc.cancel("ann", (await place(w, "ann", GRAD, "limit-buy", 90)).order.id), "the cancel");
    }
    const all = value(await w.svc.list("ann", {}), "the list");
    check("it is there, with both its exits, however much has ended since", all.filter((o) => o.id === buy.id || o.parentId === buy.id).length === 3, String(all.length));
    value(await w.svc.putAway("ann", buy.id), "putting it away");
    check("put away, it is one of the ended ones and goes with their age", !value(await w.svc.list("ann", {}), "the list").some((o) => o.id === buy.id));

    // However many are held: more than a list of ended ones is long.
    const many = world({ limitsPerAsset: 500 });
    const held: string[] = [];
    for (let i = 0; i < 201; i += 1) held.push((await boughtWith(many, "ann", MEME, { tpPct: undefined, slPct: undefined })).buy.id);
    const listed = new Set(value(await many.svc.list("ann", {}), "the list").filter((o) => o.held).map((o) => o.id));
    const looked = new Set(value(await many.svc.check("ann", MEME), "the look").filter((o) => o.held).map((o) => o.id));
    check("two hundred and one buys are held, and all of them are listed, by a look as well", held.every((id) => listed.has(id) && looked.has(id)), `${listed.size}, ${looked.size}`);
  });

  await scene("exits: a list read while the buy fills", async () => {
    const w = world();
    const id = await ready(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    const s = await slideOn(w, "ann", id);
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, boughtFor(25, 0.28)));
    // Between the read of the live orders and the read of the held ones.
    let reads = 0;
    const between = () => {
      reads += 1;
      if (reads === 1) w.store.beforeNext("listForUser", between);
      else return sent(w, "ann", s, t.txId).then(() => undefined);
    };
    w.store.beforeNext("listForUser", between);
    const all = value(await w.svc.list("ann", { asset: MEME }), "the list");
    check("it has the buy as filled, and both its exits: none of the three is missing", all.length === 3 && all.some((o) => o.id === id && o.held) && all.filter((o) => o.parentId === id).length === 2, show(all.map((o) => [o.kind, o.status])));
  });
}

// ─────────────────────────── one to a chart ───────────────────────────

/** What a scene has of each token to begin with, and what it can spend. */
function wallet(w: World, usd: number, tokens: number, asset: OrderAsset = MEME): void {
  w.purse.usd = usd;
  w.purse.tokens.set(assetKey(asset), tokens);
}
const ONE_HERE = "You already have a limit order here. Change it or cancel it to set another.";

async function oneToAChart() {
  await scene("one limit order to a chart: Sigma's own figure", async () => {
    // Nothing said, as on the server.
    const w = world({ limitsPerAsset: null });
    check("the figure is one", MAX_LIMIT_ORDERS_PER_ASSET === 1);
    const buy = (await place(w, "ann", MEME, "limit-buy", 90)).order.id;
    refusedWith("a second limit buy is refused", await w.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET", ONE_HERE);
    refusedWith("... and so is a limit sell: the two share the one place", await w.svc.place("ann", body(MEME, "limit-sell", 120)), "TOO_MANY_ON_ASSET", ONE_HERE);
    check("the first stands as it was, alone", w.store.all().length === 1 && peek(w, buy).status === "open");
    check("a take profit and a stop go beside it", (await w.svc.place("ann", body(MEME, "take-profit", 150))).ok && (await w.svc.place("ann", body(MEME, "stop-loss", 60))).ok);
    check("another token has its own", (await w.svc.place("ann", body(GRAD, "limit-buy", 90))).ok);
    check("... and another account", (await w.svc.place("bob", body(MEME, "limit-sell", 120))).ok);
    value(await w.svc.cancel("ann", buy), "the cancel");
    const sell = await w.svc.place("ann", body(MEME, "limit-sell", 120));
    check("cancelled, its place is free: for a sell too", sell.ok, codeOf(sell));
    if (!sell.ok) return;
    w.market.live(MEME, 120);
    await look(w);
    await look(w);
    refusedWith("one that is ready has its place", await w.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET", ONE_HERE);
    const s = await slideOn(w, "ann", sell.value.order.id);
    refusedWith("... and one that is being filled", await w.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET", ONE_HERE);
    await landsOn(w, MEME, s, soldTokens(10, 25));
    check("a sell is over once it has filled", (await w.svc.place("ann", body(MEME, "limit-buy", 80))).ok);
  });

  await scene("one limit order to a chart: it is changed in one step, a buy into a sell too", async () => {
    const w = world({ limitsPerAsset: null });
    const first = (await place(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 })).order.id;
    const second = await w.svc.place("ann", body(MEME, "limit-buy", 85, { replaces: first }));
    check("another level", second.ok && second.value.replacedId === first && peek(w, first).closeReason === "replaced", codeOf(second));
    if (!second.ok) return;
    const third = await w.svc.place("ann", body(MEME, "limit-sell", 120, { replaces: second.value.order.id }));
    check("a buy becomes a sell", third.ok && third.value.replacedId === second.value.order.id && third.value.order.kind === "limit-sell", codeOf(third));
    if (!third.ok) return;
    const live = w.store.all().filter((o) => isLive(o.status));
    check("... in one write: there is one, and there was never none", live.length === 1 && live[0].id === third.value.order.id && live[0].createdAt === peek(w, second.value.order.id).closedAt && live[0].tpPct === null);
    const fourth = await w.svc.place("ann", body(MEME, "limit-buy", 80, { replaces: third.value.order.id }));
    check("... and a sell a buy", fourth.ok && fourth.value.replacedId === third.value.order.id, codeOf(fourth));
    if (!fourth.ok) return;
    // Its owner taps cancel on a card that still shows the sell.
    refusedWith("a cancel of the one that is gone, from a page that does not show the change yet, is told of it", await w.svc.cancel("ann", third.value.order.id), "CHANGED_SINCE", CHANGED_BEFORE);
    check("... and one that was tapped before the change has nothing left to do", (await w.svc.cancel("ann", third.value.order.id, w.clock.now - 5 * SEC)).ok);
    check("... either way what it was changed for stands", peek(w, fourth.value.order.id).status === "open");

    // One that is being filled is not changed, whatever into; nor one that has.
    const id = fourth.value.order.id;
    w.market.live(MEME, 80);
    await look(w);
    await look(w);
    const s = await slideOn(w, "ann", id);
    refusedWith("a buy that is being filled is not changed into a sell", await w.svc.place("ann", body(MEME, "limit-sell", 120, { replaces: id })), "FILL_IN_PROGRESS");
    await landsOn(w, MEME, s, boughtFor(25, 0.31));
    refusedWith("... nor is one that has filled", await w.svc.place("ann", body(MEME, "limit-sell", 120, { replaces: id })), "ALREADY_FILLED");
    check("... which is held", peek(w, id).status === "filled" && peek(w, id).putAwayAt === null);
  });

  await scene("one limit order to a chart: a buy that has filled keeps its place until it is sold", async () => {
    const w = world({ limitsPerAsset: null });
    const { buy, tp } = await boughtWith(w, "ann", MEME);
    refusedWith("held: no other limit buy", await w.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    refusedWith("... and no limit sell", await w.svc.place("ann", body(MEME, "limit-sell", 120)), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    check("the drawer's take profit and stop are not in question", (await w.svc.place("ann", body(MEME, "take-profit", 200))).ok);
    value(await w.svc.putAway("ann", buy.id), "putting it away");
    check("sold by hand and put away: there is room", (await w.svc.place("ann", body(MEME, "limit-buy", 80))).ok && tp !== null && peek(w, tp.id).status === "cancelled");

    // Its own take profit sells it.
    const x = world({ limitsPerAsset: null });
    const b = await boughtWith(x, "ann", MEME);
    if (!b.tp) return check("it began", false);
    await reach(x, MEME, b.tp.id, 136);
    await fills(x, "ann", MEME, b.tp.id, soldTokens(0.28, 100));
    check("its own take profit sold it: there is room", (await x.svc.place("ann", body(MEME, "limit-buy", 80))).ok);

    // A stock's is over with its fill: Sigma cannot sell one.
    const y = world({ limitsPerAsset: null });
    const id = await ready(y, "ann", STOCK, "limit-buy");
    refusedWith("a stock's limit buy has its place while it waits", await y.svc.place("ann", body(STOCK, "limit-buy", 70)), "TOO_MANY_ON_ASSET", ONE_HERE);
    await fills(y, "ann", STOCK, id, boughtFor(25, 0.28));
    check("... and not once it has filled", (await y.svc.place("ann", body(STOCK, "limit-buy", 70))).ok && !toShown(y, id).held);
  });

  await scene("one limit order to a chart: a buy that was sold by hand, and nobody said so", async () => {
    // The page sells it and puts it away: two steps, and it was closed in between.
    const w = world({ limitsPerAsset: null });
    const { buy, tp, sl } = await boughtWith(w, "ann", MEME);
    const again = () => w.svc.place("ann", body(MEME, "limit-buy", 80));
    wallet(w, 1_000, 0);
    refusedWith("a node may still show the wallet as it was before the fill: not yet", await again(), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    w.advance(SOLD_BY_HAND_AFTER_MS + SEC);
    w.market.live(MEME, 90);
    wallet(w, 1_000, 0.28);
    refusedWith("the tokens are there: it is held", await again(), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    wallet(w, 1_000, 0.1);
    refusedWith("... and so it is with some of them", await again(), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    w.purse.during = () => {
      // (The order's own reading is made; the one of the buy's wallet is not.)
      w.purse.during = () => void (w.purse.down = true);
    };
    wallet(w, 1_000, 0);
    refusedWith("a wallet that cannot be read says nothing either way: to be asked again in a moment", await again(), "BALANCE_UNAVAILABLE");
    w.purse.down = false;
    check("... and the buy is held as before, its stop standing", peek(w, buy.id).putAwayAt === null && statusesOf(w, [tp?.id, sl?.id]) === "open,open");
    const asked = w.purse.asked.length;
    const r = await again();
    check("none is left in the wallet that bought: it gives its place up", r.ok && peek(w, buy.id).putAwayAt === w.clock.now && statusesOf(w, [tp?.id, sl?.id]) === "cancelled,cancelled", codeOf(r));
    check("... the wallet it bought with was the one looked in, for what there is to sell", w.purse.asked.slice(asked).some((a) => a.side === "sell" && a.wallet === WALLET_1));
    check("... and there is one limit order there", w.store.all().filter((o) => o.kind === "limit-buy" && isLive(o.status)).length === 1);

    // What empties the wallet can be the buy's own stop, whose slide nobody could
    // settle: it ends with the buy, and its trade is looked for right after.
    const z = world({ limitsPerAsset: null });
    const own = await boughtWith(z, "ann", MEME);
    if (!own.sl) return check("it began", false);
    z.advance(SOLD_BY_HAND_AFTER_MS);
    await reach(z, MEME, own.sl.id, 70);
    const lost = await slideOn(z, "ann", own.sl.id);
    await leftUnsettled(z, "ann", lost);
    z.lands(`sig:${sig(64)}`, soldTokens(0.28, 100), { side: "sell", at: lost.began + 9 * SEC, seenAt: z.clock.now });
    z.market.live(MEME, 90);
    wallet(z, 1_000, 0);
    const room = await z.svc.place("ann", body(MEME, "limit-buy", 80));
    check("its own stop had sold it: the buy gives its place up, and the stop is on record as filled", room.ok && peek(z, own.buy.id).putAwayAt !== null && peek(z, own.sl.id).status === "filled" && peek(z, own.sl.id).fillRef === `sig:${sig(64)}`, [codeOf(room), standing(z, own.sl.id)].join(" "));

    // Dust is none; and it is the wallet that the proof names that is looked in.
    const x = world({ limitsPerAsset: null });
    await boughtWith(x, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_2);
    x.advance(SOLD_BY_HAND_AFTER_MS);
    x.market.live(MEME, 90);
    x.purse.tokens.set(`${assetKey(MEME)} ${WALLET_1}`, 0);
    x.purse.tokens.set(`${assetKey(MEME)} ${WALLET_2}`, 0.28);
    refusedWith("bought with the other wallet, and there it is", await x.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    x.purse.tokens.set(`${assetKey(MEME)} ${WALLET_2}`, 0.28 * 0.004);
    check("... and what rounding leaves of it is none", (await x.svc.place("ann", body(MEME, "limit-buy", 80))).ok);
    // A browser can name a trade that another of its owner's wallets made. The
    // proof's word goes before the wallet the buy was placed for.
    const p = world({ limitsPerAsset: null });
    const s = await sliding(p, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    const t = aTrade(MEME);
    p.proofs.ofRef.set(t.ref, proved(t.ref, p.clock.now, boughtFor(25, 0.28), undefined, WALLET_2));
    value(await sent(p, "ann", s, t.txId), "the report");
    check("placed for one wallet, and bought with the other", peek(p, s.id).status === "filled" && peek(p, s.id).wallet === WALLET_1 && peek(p, s.id).filledWallet === WALLET_2, standing(p, s.id));
    p.advance(SOLD_BY_HAND_AFTER_MS);
    p.market.live(MEME, 90);
    p.purse.tokens.set(`${assetKey(MEME)} ${WALLET_1}`, 5);
    p.purse.tokens.set(`${assetKey(MEME)} ${WALLET_2}`, 0.28);
    refusedWith("... which is where it is", await p.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    p.purse.tokens.set(`${assetKey(MEME)} ${WALLET_2}`, 0);
    check("... until it is not, whatever the first one holds", (await p.svc.place("ann", body(MEME, "limit-buy", 80))).ok && peek(p, s.id).putAwayAt !== null);
  });

  await scene("one limit order to a chart: a fill that came late can leave two, and neither is harmed", async () => {
    // A slide whose trade was not found in time: its order was given up on, its
    // owner set another, and then the trade turned up.
    const w = world({ limitsPerAsset: null });
    const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    const next = await w.svc.place("ann", body(MEME, "limit-buy", 80, { replaces: s.id }));
    check("nothing is found of it: it is changed", next.ok && next.value.replacedId === s.id, codeOf(next));
    if (!next.ok) return;
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, proved(t.ref, s.began + 9 * SEC, boughtFor(100, 1.1)));
    const told = await w.svc.reportFill("ann", s.id, { claimId: s.claimId, outcome: "sent", txId: t.txId });
    check("the trade is named after all: that buy is filled, and held beside the other", told.ok && peek(w, s.id).status === "filled" && peek(w, s.id).putAwayAt === null && peek(w, next.value.order.id).status === "open", codeOf(told));
    const third = await w.svc.place("ann", body(MEME, "limit-buy", 70, { replaces: next.value.order.id }));
    check("the one that waits can still be changed: it adds none", third.ok && third.value.replacedId === next.value.order.id, codeOf(third));
    refusedWith("... and there is no room for one more", await w.svc.place("ann", body(MEME, "limit-buy", 60)), "TOO_MANY_ON_ASSET", ONE_HERE);
  });

  await scene("the figure raised: the sentence names it, and a held buy counts as one", async () => {
    const w = world({ limitsPerAsset: 2 });
    const { buy } = await boughtWith(w, "ann", MEME);
    check("one is held, and there is room for one", (await w.svc.place("ann", body(MEME, "limit-buy", 80))).ok);
    refusedWith("one is held and one waits: no more", await w.svc.place("ann", body(MEME, "limit-buy", 70)), "TOO_MANY_ON_ASSET", BUY_IS_OPEN);
    value(await w.svc.putAway("ann", buy.id), "putting it away");
    check("one waits, and there is room for one", (await w.svc.place("ann", body(MEME, "limit-sell", 120))).ok);
    refusedWith("two wait: no more", await w.svc.place("ann", body(MEME, "limit-buy", 60)), "TOO_MANY_ON_ASSET", ONE_HERE);
  });
}
/** An order as its owner is shown it. */
const toShown = (w: World, id: string) => toView(peek(w, id));

// ─────────────────────────── the money for it ───────────────────────────

async function theMoney() {
  await scene("the money: a limit buy is placed only where it can be paid for", async () => {
    const w = world();
    w.purse.keep = 2;
    w.purse.usd = 101;
    refusedWith(
      "$100 and $2 for the network, out of $90",
      await ((w.purse.usd = 90), w.svc.place("ann", body(MEME, "limit-buy", 90, { sizeUsd: 100 }))),
      "NOT_ENOUGH_FUNDS",
      "You need $102.00 for this order with its fee, and you have $90.00."
    );
    check("nothing is kept, and nobody is told anything", w.store.all().length === 0 && w.store.events.length === 0 && w.store.notifications.length === 0);
    w.purse.usd = 100;
    check("the page and the server read the coin's rate each for itself: a hair short is there", (await w.svc.place("ann", body(MEME, "limit-buy", 90, { sizeUsd: 100 }))).ok);
    const asked = w.purse.asked.at(-1);
    check("the wallet that was asked about is the one the order is for, for what there is to spend", asked?.userId === "ann" && asked.wallet === WALLET_1 && asked.asset === assetKey(MEME) && asked.side === "buy");

    // One dollar is not promised to two orders.
    w.purse.usd = 150;
    refusedWith(
      "beside another that waits for the same money",
      await w.svc.place("ann", body(GRAD, "limit-buy", 90, { sizeUsd: 100 })),
      "NOT_ENOUGH_FUNDS",
      "Your other limit orders have $100.00 set aside. This one needs $102.00, and you have $150.00."
    );
    check("... another wallet of theirs has its own", (await w.svc.place("ann", body(GRAD, "limit-buy", 90, { sizeUsd: 100, wallet: WALLET_2 }))).ok);
    check("... and so has another chain's", (await w.svc.place("ann", body(RH, "limit-buy", 90, { sizeUsd: 100 }))).ok);
    check("... and another account", (await w.svc.place("bob", body(GRAD, "limit-buy", 90, { sizeUsd: 100 }))).ok);
    const stock = await w.svc.place("ann", body(STOCK, "limit-buy", 90, { sizeUsd: 100 }));
    check("a stock is paid for from the balance, which no launch's order waits for", stock.ok, codeOf(stock));
    // What is to be SOLD for dollars waits for tokens.
    const sells = world();
    wallet(sells, 100, 10, GRAD);
    value(await sells.svc.place("ann", body(GRAD, "limit-sell", 120, { sizePct: undefined, sizeUsd: 900 })), "the sell");
    check("an order that is to sell $900 sets no dollars aside", (await sells.svc.place("ann", body(MEME, "limit-buy", 90, { sizeUsd: 100 }))).ok);
    refusedWith("... and a second stock's is short beside it, on whichever chain", await w.svc.place("ann", body(STOCK_BASE, "limit-buy", 90, { sizeUsd: 100 })), "NOT_ENOUGH_FUNDS");

    // An order that is changed gives its own money back.
    const first = w.store.all().find((o) => o.userId === "ann" && o.address === MEME.address) as OrderRecord;
    refusedWith("a new one for more is short beside the one that stands", await w.svc.place("ann", body(MEME, "limit-buy", 80, { sizeUsd: 140 })), "NOT_ENOUGH_FUNDS");
    const more = await w.svc.place("ann", body(MEME, "limit-buy", 80, { sizeUsd: 140, replaces: first.id }));
    check("... and in its place it is not", more.ok && more.value.replacedId === first.id, codeOf(more));
    if (!more.ok) return;
    refusedWith("a change that cannot be paid for is refused", await w.svc.place("ann", body(MEME, "limit-buy", 80, { sizeUsd: 200, replaces: more.value.order.id })), "NOT_ENOUGH_FUNDS");
    check("... and the old one stands as it was", peek(w, more.value.order.id).status === "open" && peek(w, more.value.order.id).sizeUsd === 140);
  });

  await scene("the money: a buy whose trade has gone out has been paid for already", async () => {
    const w = world();
    w.purse.usd = 210;
    const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    w.purse.usd = 110;
    const next = (sizeUsd: number) => w.svc.place("ann", body(GRAD, "limit-buy", 90, { sizeUsd }));
    refusedWith("a slide that has begun may have been paid for and may not: that is known in a moment", await next(100), "BUSY", SLIDE_CHECKING);
    refusedWith("... and more than there is without it is too much either way", await next(120), "NOT_ENOUGH_FUNDS");
    w.purse.usd = 210;
    check("... and where there is enough for both, it is not waited for", (await next(110)).ok);
    await w.svc.cancel("ann", w.store.all().filter((o) => o.status === "open")[0].id);
    w.purse.usd = 110;
    w.proofs.ofRef.set(`sig:${sig(41)}`, LISTED_NOT_SHOWN);
    value(await sent(w, "ann", s, sig(41)), "the report");
    check("sent, and not proved yet", peek(w, s.id).status === "filling" && peek(w, s.id).fillReportedAt !== null);
    check("... what is there now is what is left after it", (await w.svc.place("ann", body(GRAD, "limit-buy", 90, { sizeUsd: 100 }))).ok);
  });

  await scene("the money: a sell is placed only where there is something to sell", async () => {
    const w = world();
    wallet(w, 5, 0);
    for (const [kind, level] of [["limit-sell", 120], ["take-profit", 150], ["stop-loss", 80]] as const) {
      refusedWith(`a ${kind}, with none in the wallet`, await w.svc.place("ann", body(MEME, kind, level)), "NOTHING_TO_SELL", "Your wallet holds none of this to sell.");
    }
    check("what there is to sell was asked for", w.purse.asked.every((a) => a.side === "sell" && a.wallet === WALLET_1));
    wallet(w, 5, 1);
    refusedWith("dollars of it that are not there at its level", await w.svc.place("ann", body(MEME, "limit-sell", 120, { sizePct: undefined, sizeUsd: 200 })), "NOT_ENOUGH_FUNDS", "What you hold here is worth $120.00 at that price. Enter less.");
    check("... at its level they are", (await w.svc.place("ann", body(MEME, "limit-sell", 200, { sizePct: undefined, sizeUsd: 200 }))).ok);
    w.purse.keep = 6;
    refusedWith("nothing left for the network", await w.svc.place("ann", body(MEME, "stop-loss", 80)), "NOT_ENOUGH_FUNDS", "Your wallet has too little left for the network fee. Add some funds to set this order.");
    w.purse.keep = 5;
    check("... just enough", (await w.svc.place("ann", body(MEME, "stop-loss", 80))).ok);
  });

  await scene("the money: a balance that cannot be read", async () => {
    const w = world();
    const one = body(MEME, "limit-buy", 90);
    const placed = value(await w.svc.place("ann", one), "placing it").order.id;
    w.purse.down = true;
    for (const [kind, level] of [["limit-buy", 85], ["limit-sell", 120], ["take-profit", 150]] as const) {
      refusedWith(`a ${kind} is not taken on trust`, await w.svc.place("ann", body(MEME, kind, level)), "BALANCE_UNAVAILABLE");
    }
    check("one that was placed is answered for all the same", value(await w.svc.place("ann", one), "the retry").replayed);
    check("... and can be taken down", (await w.svc.cancel("ann", placed)).ok);
    check("nothing else was kept", w.store.all().length === 1);
  });

  await scene("the money is said last: whatever else is wrong with an order is said first", async () => {
    const w = world({ limitsPerAsset: null });
    const first = (await place(w, "ann", MEME, "limit-buy", 90)).order.id;
    w.purse.usd = 0;
    refusedWith("on the wrong side of the price", await w.svc.place("ann", body(GRAD, "limit-buy", 120)), "LEVEL_NOT_UNDER_PRICE");
    refusedWith("a second one on this chart: more money would not help", await w.svc.place("ann", body(MEME, "limit-buy", 80)), "TOO_MANY_ON_ASSET", ONE_HERE);
    refusedWith("... and in its place it is the money", await w.svc.place("ann", body(MEME, "limit-buy", 80, { replaces: first })), "NOT_ENOUGH_FUNDS");
    w.purse.usd = 1_000;
    w.market.live(MEME, 90);
    await look(w);
    await look(w);
    const s = await slideOn(w, "ann", first);
    w.purse.usd = 0;
    refusedWith("in the place of one that is being filled", await w.svc.place("ann", body(MEME, "limit-buy", 80, { replaces: first })), "FILL_IN_PROGRESS");
    await landsOn(w, MEME, s, boughtFor(25, 0.28));
    refusedWith("... and of one that has filled: its money is spent, and that is not what is wrong", await w.svc.place("ann", body(MEME, "limit-buy", 80, { replaces: first })), "ALREADY_FILLED");
    const x = world();
    x.purse.usd = 0;
    x.switches.placing = false;
    refusedWith("orders are paused", await x.svc.place("ann", body(MEME, "limit-buy", 90)), "ORDERS_DISABLED");
    check("... and no wallet was read for that", x.purse.asked.length === 0);
  });
}

// ─────────────────────────── whose wallet ───────────────────────────

async function whoseWallet() {
  await scene("an order is for one wallet of its account's", async () => {
    const w = world();
    const stranger = "Str4nger1111111111111111111111111111111111";
    w.proofs.strangers.add(stranger);
    refusedWith("a wallet that is not on the account", await w.svc.place("ann", body(MEME, "limit-buy", 90, { wallet: stranger })), "WALLET_NOT_LINKED", WALLET_NOT_YOURS);
    check("... nothing is kept, and it was not even read", w.store.all().length === 0 && w.purse.asked.length === 0);
    refusedWith("none named", await w.svc.place("ann", body(MEME, "limit-buy", 90, { wallet: undefined })), "NO_WALLET");
    const one = await place(w, "ann", MEME, "limit-buy", 90);
    const two = await place(w, "ann", MEME, "limit-buy", 80, { wallet: WALLET_2 });
    check("each keeps its own", peek(w, one.order.id).wallet === WALLET_1 && peek(w, two.order.id).wallet === WALLET_2);
    const evm = await place(w, "ann", RH, "limit-buy", 90, { wallet: EVM_WALLET.toUpperCase().replace("0X", "0x") });
    check("Robinhood's is kept in small letters, however it was written", peek(w, evm.order.id).wallet === EVM_WALLET);
    const stock = await place(w, "ann", STOCK, "limit-buy", 90);
    check("a stock's is none: it is paid for from the balance, whatever its page named", peek(w, stock.order.id).wallet === null && w.purse.asked.at(-1)?.wallet === null);
    const key = newKey();
    value(await w.svc.place("ann", body(GRAD, "limit-buy", 90, { idempotencyKey: key })), "placing it");
    refusedWith("the same key for another wallet is another order", await w.svc.place("ann", body(GRAD, "limit-buy", 90, { idempotencyKey: key, wallet: WALLET_2 })), "INVALID_KEY");
    check("... and for the same one it is the same order", value(await w.svc.place("ann", body(GRAD, "limit-buy", 90, { idempotencyKey: key })), "the retry").replayed);
  });
}

// ─────────────────────────── each plan sells its own ───────────────────────────

async function ownTokensOnly() {
  await scene("each plan sells its own: the drawer's pair beside a buy's", async () => {
    const w = world({ limitsPerAsset: null });
    // Two tokens bought by hand, and a quarter of one by a limit buy.
    wallet(w, 1_000, 2);
    const own = (await place(w, "ann", MEME, "take-profit", 136)).order.id;
    const { tp } = await boughtWith(w, "ann", MEME);
    if (!tp) return check("it began", false);
    wallet(w, 1_000, 2.28);
    await reach(w, MEME, own, 137);
    check("both are ready at one price", peek(w, tp.id).status === "triggered");
    const s = value(await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "the slide");
    check("the drawer's sells the open trade: what the buy did not bring in", s.plan.side === "sell" && "tokens" in s.plan.sizing && Math.abs(s.plan.sizing.tokens - 2) < 1e-9, show(s.plan));
    const t = aTrade(MEME);
    w.proofs.ofRef.set(t.ref, proved(t.ref, w.clock.now, soldTokens(2, null, 274, 0.28 / 2.28), undefined, WALLET_1));
    value(await w.svc.reportFill("ann", own, { claimId: s.claimId, outcome: "sent", txId: t.txId }), "the report");
    check("... and the buy's own still stands: it was no part of that sale", peek(w, own).status === "filled" && peek(w, tp.id).status === "triggered");
    wallet(w, 1_000, 0.28);
    const its = value(await w.svc.beginFill("ann", tp.id, { wallet: WALLET_1 }), "its slide");
    check("which sells what the buy brought in", eq(its.plan.side === "sell" && its.plan.sizing, { tokens: 0.28 }), show(its.plan));
  });

  await scene("each plan sells its own: a new pair is only for what has none", async () => {
    const w = world({ limitsPerAsset: null });
    const { buy, sl } = await boughtWith(w, "ann", MEME);
    wallet(w, 1_000, 0.28);
    refusedWith("everything there was bought by the buy, and is planned for", await w.svc.place("ann", body(MEME, "stop-loss", 60)), "NOTHING_TO_SELL", "Everything you hold here already has its own take profit or stop loss.");
    wallet(w, 1_000, 1);
    check("some of it was bought by hand", (await w.svc.place("ann", body(MEME, "stop-loss", 60))).ok);
    // A buy that carries nothing has no plan: what it bought is the position's.
    const x = world({ limitsPerAsset: null });
    await boughtWith(x, "ann", MEME, { tpPct: undefined, slPct: undefined });
    wallet(x, 1_000, 0.28);
    check("a buy without a take profit and a stop: the drawer's sells it", (await x.svc.place("ann", body(MEME, "stop-loss", 60))).ok);
    // Its owner takes both down: the same.
    if (!sl) return;
    const y = world({ limitsPerAsset: null });
    const b = await boughtWith(y, "ann", MEME, { tpPct: undefined });
    wallet(y, 1_000, 0.28);
    refusedWith("while its stop stands", await y.svc.place("ann", body(MEME, "stop-loss", 60)), "NOTHING_TO_SELL");
    value(await y.svc.cancel("ann", (b.sl as OrderRecord).id), "the cancel");
    check("... and once that is taken down", (await y.svc.place("ann", body(MEME, "stop-loss", 60))).ok && peek(w, buy.id).status === "filled");
  });

  await scene("each plan sells its own: a sale waits for a buy that was sent and is not proved yet", async () => {
    // Its tokens may be in the wallet already, and be sold with the rest.
    const w = world({ limitsPerAsset: null });
    wallet(w, 1_000, 2);
    const own = (await place(w, "ann", MEME, "stop-loss", 90)).order.id;
    const s = await sliding(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    check("both are ready at one price", peek(w, own).status === "triggered");
    w.proofs.ofRef.set(`sig:${sig(77)}`, LISTED_NOT_SHOWN);
    value(await sent(w, "ann", s, sig(77)), "the report");
    refusedWith("the drawer's stop waits a moment", await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    check("... and is as it was", peek(w, own).status === "triggered" && peek(w, own).fillClaimId === null);
    w.proofs.ofRef.set(`sig:${sig(77)}`, proved(`sig:${sig(77)}`, w.clock.now, boughtFor(25, 0.28), undefined, WALLET_1));
    wallet(w, 1_000, 2.28);
    await look(w, FILL_DISCOVER_EVERY_MS);
    check("it is proved", peek(w, s.id).status === "filled");
    const slide = value(await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "the slide");
    check("... and the stop sells the rest", slide.plan.side === "sell" && "tokens" in slide.plan.sizing && Math.abs(slide.plan.sizing.tokens - 2) < 1e-9, show(slide.plan));

    // One that carries no plan sets nothing aside, and nobody waits for it.
    // Nor for ever for one that does: a stop is not held up for hours.
    for (const planned of [false, true]) {
      const x = world({ limitsPerAsset: null });
      wallet(x, 1_000, 2);
      const stop = (await place(x, "ann", MEME, "stop-loss", 90)).order.id;
      const b = await sliding(x, "ann", MEME, "limit-buy", 90, planned ? { slPct: -20 } : {});
      x.proofs.ofRef.set(`sig:${sig(78)}`, LISTED_NOT_SHOWN);
      value(await sent(x, "ann", b, sig(78)), "the report");
      const since = x.clock.now;
      if (planned) {
        x.clock.now = since + PRIOR_SLIDE_WAIT_MS;
        x.market.live(MEME, 90);
        refusedWith("a buy with a plan is waited for, for half an hour", await x.svc.beginFill("ann", stop, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
        x.advance(1);
      }
      const r = await x.svc.beginFill("ann", stop, { wallet: WALLET_1 });
      check(planned ? "... and no longer" : "a buy that carries no plan is not waited for", r.ok && peek(x, b.id).status === "filling", codeOf(r));
      check(planned ? "... and it is told how many are its own, as far as is known" : "... and the stop is for all of it", peek(x, stop).fillTokens === (planned ? 2 : null), show(peek(x, stop).fillTokens));
    }
  });

  // Three tokens of the open trade, and 0.28 that a limit buy brought in, whose
  // own stop is slid on and has gone out: the wallet holds three by then, and
  // that stop still has 0.28 set aside. The drawer's stop is slid seconds later.
  await scene("each plan sells its own: a sale waits for a buy's own exit that was sent and is not proved yet", async () => {
    const begun = async () => {
      const w = world({ limitsPerAsset: null });
      const { sl } = await boughtWith(w, "ann", MEME);
      wallet(w, 1_000, 3.28);
      const own = (await place(w, "ann", MEME, "stop-loss", 72)).order.id;
      const its = (sl as OrderRecord).id;
      await reach(w, MEME, its, 71);
      if (peek(w, own).status !== "triggered") await look(w);
      const s = await slideFrom(w, its, WALLET_1);
      const t = aTrade(MEME);
      w.proofs.ofRef.set(t.ref, LISTED_NOT_SHOWN);
      w.advance(2 * SEC);
      const at = w.clock.now;
      value(await sent(w, "ann", s, t.txId), "the report");
      wallet(w, 1_000, 3);
      w.advance(2 * SEC);
      return { w, own, its, show: () => w.proofs.ofRef.set(t.ref, proved(t.ref, at, soldTokens(0.28, null, 20, 3 / 3.28), undefined, WALLET_1)) };
    };
    const slid = (r: Result<BegunFill>) => (r.ok && r.value.plan.side === "sell" && "tokens" in r.value.plan.sizing ? r.value.plan.sizing.tokens : codeOf(r));

    const a = await begun();
    const stands = peek(a.w, a.own);
    refusedWith("nobody can tell yet: the drawer's stop waits a moment", await a.w.svc.beginFill("ann", a.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    check("... and is as it was", eq(peek(a.w, a.own), stands) && peek(a.w, a.its).status === "filling");
    a.show();
    const looks = a.w.proofs.asked.length;
    const sold = slid(await a.w.svc.beginFill("ann", a.own, { wallet: WALLET_1 }));
    check("the moment it can be proved, that slide proves it, and sells all three: nothing is set aside any more", sold === 3 && peek(a.w, a.its).status === "filled" && a.w.proofs.asked.length > looks, show(sold));

    const b = await begun();
    b.w.clock.now = (peek(b.w, b.its).fillReportedAt as number) + PRIOR_SLIDE_WAIT_MS;
    b.w.market.live(MEME, 71);
    refusedWith("it is waited for, for half an hour", await b.w.svc.beginFill("ann", b.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    b.w.advance(1);
    const late = slid(await b.w.svc.beginFill("ann", b.own, { wallet: WALLET_1 }));
    check("... and no longer: its tokens are left alone, as far as is known", late === countOf(2.72), show(late));

    // Asked for a stop where there is none, the same: "everything has one of its
    // own" is not said while that may have been sold.
    const c = await begun();
    wallet(c.w, 1_000, 0.28);
    refusedWith("a new stop, for as many as that one may have left", await c.w.svc.place("ann", body(MEME, "stop-loss", 60)), "BUSY", SLIDE_CHECKING);
    wallet(c.w, 1_000, 0);
    refusedWith("... and with nothing there at all, that is said at once", await c.w.svc.place("ann", body(MEME, "stop-loss", 60)), "NOTHING_TO_SELL");
    c.w.purse.tokens.set(`${assetKey(MEME)} ${WALLET_2}`, 1);
    c.w.purse.usd = 0;
    c.w.purse.keep = 1;
    refusedWith("... as is what that has nothing to do with", await c.w.svc.place("ann", body(MEME, "stop-loss", 60, { wallet: WALLET_2 })), "NOT_ENOUGH_FUNDS", FUNDS_COPY.noFee);
    c.w.purse.usd = 1_000;
    wallet(c.w, 1_000, 0.28);
    c.show();
    await look(c.w);
    check("... and once it is known, the stop is taken", peek(c.w, c.its).status === "filled" && (await c.w.svc.place("ann", body(MEME, "stop-loss", 60))).ok);
  });

  await scene("each sells its own: a new order, beside a buy's own that was let go before anybody knew what it sold", async () => {
    // 0.28 of a buy's and 0.2 of the open trade. The buy's own take profit
    // sells, and its browser says that nothing was sent, with nobody able to look
    // just then. "Everything has one of its own" was the answer to a stop for the
    // 0.2, with the 0.28 long gone.
    const slotted = async (beside: "nothing" | "a sale" | "a buy" | "a sale of another token") => {
      const w = world({ limitsPerAsset: 3 });
      const { tp } = await boughtWith(w, "ann", MEME);
      const its = (tp as OrderRecord).id;
      wallet(w, 1_000, 0.48);
      let other = (await place(w, "ann", MEME, "take-profit", 130)).order.id;
      // Another of theirs is being slid on already, and its browser says nothing.
      if (beside === "a buy" || beside === "a sale of another token") {
        if (beside === "a buy") other = await ready(w, "ann", MEME, "limit-buy", 85, { sizeUsd: 25 });
        else {
          wallet(w, 1_000, 10, GRAD);
          other = await ready(w, "ann", GRAD, "limit-sell", 110);
        }
        await slideFrom(w, other, WALLET_1);
      }
      await reach(w, MEME, its, 140);
      if (beside === "a sale") {
        if (peek(w, other).status !== "triggered") await look(w);
        await slideFrom(w, other, WALLET_1);
      }
      w.advance(4 * MIN);
      w.market.live(MEME, 140);
      const s = await slideFrom(w, its, WALLET_1);
      w.advance(2 * SEC);
      const t = aTrade(MEME);
      w.lands(t.ref, soldTokens(0.28, 58, 39, 0.42), { wallet: WALLET_1 });
      wallet(w, 1_000, 0.2);
      w.proofs.down = true;
      w.advance(3 * SEC);
      value(await w.svc.reportFill("ann", s.id, { claimId: s.claimId, outcome: "nothing-sent" }), "the report");
      return { w, its, other, over: w.clock.now, ref: t.ref };
    };
    const stop = (w: World) => w.svc.place("ann", body(MEME, "stop-loss", 120));

    const a = await slotted("nothing");
    check("(let go, with nobody able to say)", peek(a.w, a.its).status === "triggered" && peek(a.w, a.its).attention === "unconfirmed-attempt", standing(a.w, a.its));
    refusedWith("a stop for what is the owner's own waits a moment", await stop(a.w), "BUSY", SLIDE_CHECKING);
    const end = a.over + FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS;
    a.w.clock.now = end;
    a.w.market.live(MEME, 140);
    refusedWith("... for as long as that sale can turn up", await stop(a.w), "BUSY", SLIDE_CHECKING);
    a.w.advance(1);
    a.w.market.live(MEME, 140);
    refusedWith("... and no longer: as far as anybody can tell there was none", await stop(a.w), "NOTHING_TO_SELL");
    a.w.proofs.down = false;
    await look(a.w, FILL_DISCOVER_EVERY_MS);
    a.w.market.live(MEME, 140);
    check("found after all: the stop is taken", peek(a.w, a.its).fillRef === a.ref && (await stop(a.w)).ok, standing(a.w, a.its));

    // Where another of theirs is being slid on, a sale can be either's until that
    // one is over: longer than it takes a sale to turn up.
    for (const beside of ["a sale", "a buy", "a sale of another token"] as const) {
      const b = await slotted(beside);
      b.w.clock.now = b.over + FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS + 1;
      b.w.market.live(MEME, 140);
      check(`(${beside} is under way still)`, peek(b.w, b.other).status === "filling", standing(b.w, b.other));
      if (beside === "a sale") refusedWith("beside another sale of theirs it waits for that one too", await stop(b.w), "BUSY", SLIDE_CHECKING);
      else refusedWith(`... and not for ${beside}, which that trade cannot be`, await stop(b.w), "NOTHING_TO_SELL");
    }

    // The same for money. A buy that was let go long ago has its $100 set aside
    // still, and a slide that buys another token cannot be what it waits for.
    for (const same of [true, false]) {
      const w = world({ limitsPerAsset: 3 });
      wallet(w, 1_000, 0);
      const other = (await place(w, "ann", same ? MEME : GRAD, "limit-buy", 90, { sizeUsd: 25 })).order.id;
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
      await leftUnsettled(w, "ann", s);
      const over = w.clock.now;
      w.clock.now = over + FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS + 1 - MIN;
      await reach(w, same ? MEME : GRAD, other, 90);
      await slideFrom(w, other, WALLET_1);
      w.clock.now = over + FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS + 1;
      wallet(w, 160, 0);
      w.market.live(GRAD, 90);
      const said = await w.svc.place("ann", body(GRAD, "limit-buy", 80, { sizeUsd: 100 }));
      check(`(both stand: a buy that was let go, and one that is being slid on ${same ? "beside it" : "on another token"})`, peek(w, s.id).status === "triggered" && peek(w, other).status === "filling", standing(w, s.id, other));
      if (same) refusedWith("a buy beside it is being slid on: whether it has spent its dollars is known when that one is over", said, "BUSY", SLIDE_CHECKING);
      else refusedWith("... and one of another token says nothing of it", said, "NOT_ENOUGH_FUNDS");
    }
  });

  await scene("each sells its own: two stops of about one size in the same fall, and one sale that no browser names", async () => {
    // 0.28 of a buy's and 0.27 of the open trade. The drawer's stop is slid on,
    // and its tab closed with nothing signed. The buy's own sells, and its browser
    // says that nothing was sent. The two sizes are four parts in a hundred apart,
    // which was "the same": that sale was written down as the drawer's, and a stop
    // that had sold nothing was over.
    const w = world({ limitsPerAsset: null });
    const { sl } = await boughtWith(w, "ann", MEME);
    const its = (sl as OrderRecord).id;
    wallet(w, 1_000, 0.55);
    const own = (await place(w, "ann", MEME, "stop-loss", 72)).order.id;
    await reach(w, MEME, its, 71);
    if (peek(w, own).status !== "triggered") await look(w);
    await slideFrom(w, own, WALLET_1);
    const said = peek(w, own).fillTokens;
    w.advance(10 * SEC);
    const s = await slideFrom(w, its, WALLET_1);
    w.advance(2 * SEC);
    const t = aTrade(MEME);
    w.lands(t.ref, soldTokens(0.28, (100 * 0.28) / 0.55, 20, 0.27 / 0.55), { wallet: WALLET_1 });
    wallet(w, 1_000, 0.27);
    w.proofs.down = true;
    w.advance(3 * SEC);
    value(await w.svc.reportFill("ann", s.id, { claimId: s.claimId, outcome: "nothing-sent" }), "the report");
    w.proofs.down = false;
    check("(one is under way, for 0.27, and the other was let go)", said === 0.27 && peek(w, own).status === "filling" && peek(w, its).attention === "unconfirmed-attempt", `${show(said)}; ${standing(w, own, its)}`);
    const named = (peek(w, own).fillStartedAt as number) + FILL_CLAIM_TTL_MS;
    while (w.clock.now + SWEEP_EVERY_MS <= named) await look(w);
    check("while the drawer's browser may still name that sale, it is nobody's", peek(w, own).status === "filling" && peek(w, its).status !== "filled", standing(w, own, its));
    await look(w);
    check("the next look gives it to the one it matches to the token", peek(w, its).fillRef === t.ref && peek(w, own).status === "filling", standing(w, own, its));
    await watchFor(w, 10 * MIN);
    check("... and the drawer's stands, to be slid on again", peek(w, own).status === "triggered" && peek(w, own).fillRef === null, standing(w, own, its));
    const again = value(await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "the second slide");
    check("... for all that is left", "pct" in again.plan.sizing ? again.plan.sizing.pct === 100 : "tokens" in again.plan.sizing && again.plan.sizing.tokens === 0.27, show(again.plan.sizing));

    // Some tokens keep a cut of every transfer: what reaches the venue is less
    // than was sold, and nearer to the other one's count. And a sale can pay a tax
    // beside it: more leaves the wallet than was sold.
    for (const [what, mine, reached, gone] of [
      ["a token that keeps nothing", 0.27, 0.28, 0.28],
      ["a token that keeps one part in a hundred", 0.27, 0.28 * 0.99, 0.28],
      ["a token that keeps as much as it may", 0.27, 0.28 * 0.97, 0.28],
      ["a sale with a tax beside it, which comes to the other one's count", 0.3, 0.28, 0.3],
    ] as const) {
      for (const first of ["the drawer's", "the buy's own"] as const) {
        const v = world({ limitsPerAsset: null });
        const { sl: stop } = await boughtWith(v, "ann", MEME);
        const itsOwn = (stop as OrderRecord).id;
        const there = mine + 0.28;
        wallet(v, 1_000, there);
        const drawers = (await place(v, "ann", MEME, "stop-loss", 72)).order.id;
        await reach(v, MEME, itsOwn, 71);
        if (peek(v, drawers).status !== "triggered") await look(v);
        for (const id of first === "the drawer's" ? [drawers, itsOwn] : [itsOwn, drawers]) {
          await slideFrom(v, id, WALLET_1);
          v.advance(SEC);
        }
        const count = peek(v, drawers).fillTokens as number;
        const sold = aTrade(MEME);
        v.lands(sold.ref, soldTokens(reached, (100 * reached) / there, 20, (there - gone) / there), { wallet: WALLET_1 });
        wallet(v, 1_000, there - gone);
        await watchFor(v, 12 * MIN);
        check(`${what}, ${first} slid on first: the sale is the one's whose count it is`, Math.abs(count - mine) < 1e-9 && peek(v, itsOwn).fillRef === sold.ref && peek(v, drawers).status === "triggered", `${count}: ${standing(v, itsOwn, drawers)}`);
      }
    }

    // A sale of all there was fits an order for more. But one for just as many
    // fits better. The buy's own sells its 0.28, the last there is, and says
    // nothing; three are bought by hand; the drawer's stop is slid on for those,
    // and its prompt is left.
    const y = world({ limitsPerAsset: null });
    const { sl: last } = await boughtWith(y, "ann", MEME);
    const sells = (last as OrderRecord).id;
    wallet(y, 1_000, 3.28);
    const three = (await place(y, "ann", MEME, "stop-loss", 72)).order.id;
    wallet(y, 1_000, 0.28);
    await reach(y, MEME, sells, 71);
    if (peek(y, three).status !== "triggered") await look(y);
    const mistaken = await slideFrom(y, sells, WALLET_1);
    y.advance(2 * SEC);
    const all = aTrade(MEME);
    y.lands(all.ref, soldTokens(0.28, 100, 20), { wallet: WALLET_1 });
    y.proofs.down = true;
    y.advance(3 * SEC);
    value(await nothingSent(y, "ann", mistaken), "the report");
    y.proofs.down = false;
    y.proofs.ofOrder.set(sells, NOT_FOUND);
    wallet(y, 1_000, 3.28);
    y.advance(3 * SEC);
    await slideFrom(y, three, WALLET_1);
    y.proofs.ofOrder.delete(sells);
    check("(the drawer's stop is under way for three)", Math.abs((peek(y, three).fillTokens as number) - 3) < 1e-9, show(peek(y, three).fillTokens));
    await watchFor(y, 12 * MIN);
    check("all there was, sold just before: it is the one's whose count it was, and not the one's that is for more", peek(y, sells).fillRef === all.ref && peek(y, three).fillRef === null, standing(y, sells, three));
    // And before one that is for less: that one never sells more than its count.
    const z = world({ limitsPerAsset: null });
    const { sl: less } = await boughtWith(z, "ann", MEME);
    const smaller = (less as OrderRecord).id;
    wallet(z, 1_000, 1.28);
    const larger = (await place(z, "ann", MEME, "stop-loss", 72)).order.id;
    await reach(z, MEME, smaller, 71);
    if (peek(z, larger).status !== "triggered") await look(z);
    for (const id of [larger, smaller]) {
      await slideFrom(z, id, WALLET_1);
      z.advance(SEC);
    }
    const rest = aTrade(MEME);
    z.lands(rest.ref, soldTokens(0.38, 100, 27), { wallet: WALLET_1 });
    wallet(z, 1_000, 0);
    await watchFor(z, 12 * MIN);
    check("all there was, and less than one order's count and more than the other's: it is the first one's", peek(z, larger).fillRef === rest.ref && peek(z, smaller).fillRef === null, standing(z, larger, smaller));
  });

  // Two tokens of the open trade. A limit buy that carries its own is slid on,
  // and its browser has not said a word: it may have traded, or not.
  await scene("each plan sells its own: a sale looks for the trade of a buy that has said nothing", async () => {
    const begun = async (over: Record<string, unknown> = {}) => {
      const w = world({ limitsPerAsset: null });
      wallet(w, 1_000, 2);
      const own = (await place(w, "ann", MEME, "stop-loss", 90, over)).order.id;
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50, slPct: -20 });
      w.advance(5 * SEC);
      return { w, own, buy: s.id, slide: s };
    };
    // (To the millionth: what is taken from what is a hair off in binary.)
    const told = (w: World, r: Result<BegunFill>, id: string) => {
      const count = peek(w, id).fillTokens;
      return !r.ok ? codeOf(r) : count === null ? null : Math.round(count * 1e6) / 1e6;
    };

    const a = await begun();
    a.w.lands(`sig:${sig(91)}`, boughtFor(25, 0.28), { side: "buy", at: a.w.clock.now - SEC, seenAt: a.w.clock.now - SEC, wallet: WALLET_1 });
    wallet(a.w, 1_000, 2.28);
    const rest = told(a.w, await a.w.svc.beginFill("ann", a.own, { wallet: WALLET_1 }), a.own);
    check("it had: it is filled by that look, and what it brought in is left to its own", rest === 2 && peek(a.w, a.buy).fillRef === `sig:${sig(91)}` && a.w.store.all().filter((o) => o.parentId === a.buy && o.status === "open").length === 2, show(rest));

    // ... or its browser says so in that very moment, and the look's own find is
    // not written over that: it is out, and known in a moment.
    const m = await begun();
    m.w.lands(`sig:${sig(92)}`, boughtFor(25, 0.28), { side: "buy", at: m.w.clock.now - SEC, seenAt: m.w.clock.now - SEC, wallet: WALLET_1 });
    wallet(m.w, 1_000, 2.28);
    m.w.proofs.ofRef.set(`sig:${sig(92)}`, LISTED_NOT_SHOWN);
    m.w.proofs.during = async () => void (await sent(m.w, "ann", m.slide, sig(92)));
    refusedWith("its browser names it as it is being looked for: it waits a moment", await m.w.svc.beginFill("ann", m.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    check("... and nothing was made of it twice", peek(m.w, m.buy).status === "filling" && peek(m.w, m.buy).fillReportedRef === `sig:${sig(92)}` && peek(m.w, m.own).status === "triggered");

    // ... or another's browser does: that trade is the other's, which is filled
    // by it, and this buy has not traded.
    const u = world({ limitsPerAsset: 3 });
    wallet(u, 1_000, 2);
    const drawers = (await place(u, "ann", MEME, "stop-loss", 90)).order.id;
    const plain = (await place(u, "ann", MEME, "limit-buy", 90, { sizeUsd: 45 })).order.id;
    const looked = await sliding(u, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50 });
    await reach(u, MEME, plain, 90);
    const named = await slideFrom(u, plain, WALLET_1);
    u.advance(5 * SEC);
    u.lands(`sig:${sig(93)}`, boughtFor(25, 0.28), { side: "buy", at: u.clock.now - 2 * SEC, seenAt: u.clock.now - 2 * SEC, wallet: WALLET_1 });
    wallet(u, 1_000, 2.28);
    u.proofs.during = async () => void (await sent(u, "ann", named, sig(93)));
    const theirs = told(u, await u.svc.beginFill("ann", drawers, { wallet: WALLET_1 }), drawers);
    check("another's browser names it: it is that one's, and nobody waits for this one", theirs === 2.28 && peek(u, plain).fillRef === `sig:${sig(93)}` && peek(u, looked.id).fillRef === null, `${theirs}: ${standing(u, plain, looked.id)}`);

    const b = await begun();
    b.w.proofs.ofOrder.set(b.buy, LISTED_NOT_SHOWN);
    refusedWith("a trade is there that cannot be told yet: it waits a moment", await b.w.svc.beginFill("ann", b.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    // Nor can it where the source says nothing: for as long as that buy's own
    // trade can still turn up, and no longer.
    b.w.proofs.ofOrder.set(b.buy, SOURCE_DOWN);
    refusedWith("... and so it does for a source that says nothing", await b.w.svc.beginFill("ann", b.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    b.w.clock.now = slideBegan(b.w, b.buy) + FILL_CLAIM_TTL_MS + FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS;
    b.w.market.live(MEME, 90);
    refusedWith("... to the last moment at which its trade can turn up", await b.w.svc.beginFill("ann", b.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    b.w.advance(1);
    check("... and then no longer", (await b.w.svc.beginFill("ann", b.own, { wallet: WALLET_1 })).ok);

    // A buy that took all there was got less than it asked for. Nobody can say
    // that such a trade is its own, but its browser.
    const p = await begun();
    p.w.lands(`sig:${sig(95)}`, boughtFor(12, 0.133), { side: "buy", at: p.w.clock.now - SEC, seenAt: p.w.clock.now - SEC, wallet: WALLET_1 });
    wallet(p.w, 1_000, 2.133);
    refusedWith("a buy of another size is there, and its browser has said nothing: it waits", await p.w.svc.beginFill("ann", p.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    value(await sent(p.w, "ann", p.slide, sig(95)), "the report");
    const less = told(p.w, await p.w.svc.beginFill("ann", p.own, { wallet: WALLET_1 }), p.own);
    check("... and once it is named, what it brought in is left to its own", less === 2 && peek(p.w, p.buy).fillRef === `sig:${sig(95)}`, `${show(less)}: ${standing(p.w, p.buy)}`);
    const made = await begun();
    made.w.lands(`sig:${sig(96)}`, boughtFor(100, 1), { side: "buy", at: made.w.clock.now - SEC, seenAt: made.w.clock.now - SEC, wallet: WALLET_1 });
    wallet(made.w, 1_000, 3);
    made.w.clock.now = slideBegan(made.w, made.buy) + FILL_CLAIM_TTL_MS + FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS;
    made.w.market.live(MEME, 90);
    refusedWith("... to the last moment at which it could be named", await made.w.svc.beginFill("ann", made.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    made.w.advance(1);
    const byHand = told(made.w, await made.w.svc.beginFill("ann", made.own, { wallet: WALLET_1 }), made.own);
    check("... and then it was made by hand, and is sold with the rest", byHand === 3, show(byHand));
    // (Half an hour on it is waited for no more: only a server that was away has
    // left it lying till then.)
    const l = await begun();
    l.w.proofs.ofOrder.set(l.buy, LISTED_NOT_SHOWN);
    l.w.clock.now = slideBegan(l.w, l.buy) + PRIOR_SLIDE_WAIT_MS;
    l.w.market.live(MEME, 90);
    refusedWith("... which is for half an hour at the most", await l.w.svc.beginFill("ann", l.own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    l.w.advance(1);
    check("... and then no longer", (await l.w.svc.beginFill("ann", l.own, { wallet: WALLET_1 })).ok);
    // The look that is made then is the last, and takes what it finds. (An older
    // one that nobody could read stands before it, and another buy of about that
    // size was slid on at the time: till then that is reason to look again.)
    const z = world();
    wallet(z, 1_000, 2);
    const its = (await place(z, "ann", MEME, "stop-loss", 95)).order.id;
    await sliding(z, "ann", MEME, "limit-buy", 90, { sizeUsd: 24 });
    const silent = await sliding(z, "ann", MEME, "limit-buy", 89, { sizeUsd: 25, slPct: -20 });
    z.lands(`sig:${sig(93)}`, null, { side: "buy", at: silent.began + 2 * SEC, wallet: WALLET_1, unshown: true });
    z.lands(`sig:${sig(94)}`, boughtFor(25, 0.28), { side: "buy", at: silent.began + 5 * SEC, wallet: WALLET_1 });
    wallet(z, 1_000, 2.28);
    z.clock.now = silent.began + PRIOR_SLIDE_WAIT_MS;
    z.market.live(MEME, 88);
    refusedWith("two trades, and one of them unread: it waits", await z.svc.beginFill("ann", its, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    z.advance(1);
    const last = told(z, await z.svc.beginFill("ann", its, { wallet: WALLET_1 }), its);
    check("... and after half an hour the one that fits is taken, and set aside", last === 2 && peek(z, silent.id).fillRef === `sig:${sig(94)}`, `${show(last)}: ${standing(z, silent.id)}`);

    // Nothing is there. It may buy a second from now: so the stop is told how
    // many, and never "all of it".
    const c = await begun();
    const asked = c.w.proofs.asked.length;
    const count = told(c.w, await c.w.svc.beginFill("ann", c.own, { wallet: WALLET_1 }), c.own);
    check("nothing is there: the stop goes on, for the two that are", count === 2 && c.w.proofs.asked.slice(asked).some((q) => q.how === "discover" && q.order.id === c.buy) && peek(c.w, c.buy).status === "filling", show(count));
    const d = await begun({ sizePct: 50 });
    const half = told(d.w, await d.w.svc.beginFill("ann", d.own, { wallet: WALLET_1 }), d.own);
    check("... and half of them, where it is for half", half === 1, show(half));
    const e = await begun();
    e.w.purse.down = true;
    refusedWith("a wallet that cannot be read: nobody can say how many", await e.w.svc.beginFill("ann", e.own, { wallet: WALLET_1 }), "BALANCE_UNAVAILABLE");
    e.w.purse.down = false;
    wallet(e.w, 1_000, 0);
    refusedWith("... and an empty one has none to sell", await e.w.svc.beginFill("ann", e.own, { wallet: WALLET_1 }), "NOTHING_TO_SELL", refusal("NOTHING_TO_SELL").message);

    // One that only waits may be filled at any moment, too.
    for (const [what, plan, wanted] of [
      ["a buy that waits with a plan of its own", { tpPct: 50 }, 2],
      ["... and one that waits with none, whose tokens will be the position's", {}, null],
    ] as const) {
      const f = world({ limitsPerAsset: null });
      wallet(f, 1_000, 2);
      const own = (await place(f, "ann", MEME, "stop-loss", 90)).order.id;
      await place(f, "ann", MEME, "limit-buy", 50, plan);
      await reach(f, MEME, own, 89);
      const before = f.proofs.asked.length;
      const n = told(f, await f.svc.beginFill("ann", own, { wallet: WALLET_1 }), own);
      check(`${what}: the stop is for ${wanted === null ? "all of it" : "the two that are there now"}`, n === wanted && f.proofs.asked.length === before, show(n));
    }
    const g = world({ limitsPerAsset: null });
    const own = (await place(g, "ann", MEME, "stop-loss", 90)).order.id;
    await place(g, "ann", MEME, "limit-buy", 50, { tpPct: 50 });
    await reach(g, MEME, own, 89);
    g.purse.down = true;
    const n = told(g, await g.svc.beginFill("ann", own, { wallet: WALLET_1 }), own);
    check("... but a wallet that cannot be read holds no stop up over a buy that only waits", n === null, show(n));
    const h = world({ limitsPerAsset: null });
    h.purse.tokens.set(`${assetKey(MEME)} ${WALLET_1}`, 2);
    const mine = (await place(h, "ann", MEME, "stop-loss", 90)).order.id;
    await sliding(h, "ann", MEME, "limit-buy", 90, { tpPct: 50, wallet: WALLET_2 });
    const looks = h.proofs.asked.length;
    const all = told(h, await h.svc.beginFill("ann", mine, { wallet: WALLET_1 }), mine);
    check("... and what another wallet of theirs is buying is nothing to it", all === null && h.proofs.asked.length === looks, show(all));
  });

  await scene("each plan sells its own: a slide that was let go before anybody learned what became of it", async () => {
    // Its browser says that nothing was sent; nobody can look whether that is
    // so; and it had landed. The source is back a moment later.
    for (const after of [0, 2 * SEC, 59 * SEC]) {
      const w = world({ limitsPerAsset: null });
      wallet(w, 1_000, 2);
      const own = (await place(w, "ann", MEME, "stop-loss", 90)).order.id;
      const s = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50, slPct: -20 });
      w.lands(`sig:${sig(101)}`, boughtFor(25, 0.28), { side: "buy", at: w.clock.now + 2 * SEC, seenAt: w.clock.now + 2 * SEC, wallet: WALLET_1 });
      await leftUnsettled(w, "ann", s);
      wallet(w, 1_000, 2.28);
      w.advance(after);
      w.market.live(MEME, 90);
      value(await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "the slide");
      const count = peek(w, own).fillTokens as number;
      check(`a buy, ${after / SEC} seconds after: the look finds it, and what it brought in is left to its own`, Math.abs(count - 2) < 1e-9 && peek(w, s.id).fillRef === `sig:${sig(101)}` && w.store.all().filter((o) => o.parentId === s.id && o.status === "open").length === 2, `${count}: ${standing(w, s.id)}`);
    }

    const w = world({ limitsPerAsset: null });
    const { sl, tp } = await boughtWith(w, "ann", MEME, { sizeUsd: 9_000 }, boughtFor(9_000, 100));
    if (!sl || !tp) return check("the buy has its exits", false);
    wallet(w, 1_000, 300);
    const own = (await place(w, "ann", MEME, "stop-loss", 72)).order.id;
    await reach(w, MEME, own, 71);
    await reach(w, MEME, sl.id, 71);
    const s = await slideOn(w, "ann", sl.id);
    w.lands(`sig:${sig(102)}`, soldTokens(100, 33.3), { at: w.clock.now + 2 * SEC, seenAt: w.clock.now + 2 * SEC, wallet: WALLET_1 });
    await leftUnsettled(w, "ann", s);
    wallet(w, 1_000, 200);
    w.market.live(MEME, 71);
    value(await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "the slide");
    check("a buy's own stop: it had sold what it was for, and all that is left is the owner's", peek(w, own).fillTokens === 200 && peek(w, sl.id).fillRef === `sig:${sig(102)}` && peek(w, tp.id).status === "cancelled", `${peek(w, own).fillTokens}: ${standing(w, sl.id)}`);

    // Still nobody can look: for as long as its trade can still turn up.
    const d = world({ limitsPerAsset: null });
    wallet(d, 1_000, 2);
    const its = (await place(d, "ann", MEME, "stop-loss", 90)).order.id;
    const u = await sliding(d, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50 });
    await leftUnsettled(d, "ann", u);
    const ended = d.clock.now;
    d.proofs.ofOrder.set(u.id, SOURCE_DOWN);
    refusedWith("the source is still down: it waits", await d.svc.beginFill("ann", its, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    d.clock.now = ended + FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS;
    d.market.live(MEME, 90);
    refusedWith("... to the last moment at which that one can turn up", await d.svc.beginFill("ann", its, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    d.advance(1);
    check("... and then no longer", (await d.svc.beginFill("ann", its, { wallet: WALLET_1 })).ok);

    // Longer than that where the look is only put off: this account's searches
    // for the minute are used up. Half an hour from the slide at the most.
    for (const [after, waits] of [[PRIOR_SLIDE_WAIT_MS, true], [PRIOR_SLIDE_WAIT_MS + 1, false]] as const) {
      const h = world({ limitsPerAsset: null });
      wallet(h, 1_000, 2);
      const spare = await ready(h, "ann", RH, "limit-sell", 110);
      const drawers = (await place(h, "ann", MEME, "stop-loss", 90)).order.id;
      const lost = await sliding(h, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50 });
      await leftUnsettled(h, "ann", lost);
      h.clock.now = (peek(h, lost.id).fillStartedAt as number) + after;
      h.market.live(RH, 110);
      h.market.live(MEME, 90);
      await spendSearches(h, spare);
      const said = await h.svc.beginFill("ann", drawers, { wallet: WALLET_1 });
      if (waits) refusedWith("no searches left for this minute: it waits, to half an hour from that slide", said, "BUSY", SLIDE_CHECKING);
      else check("... and no longer", said.ok, codeOf(said));
    }

    // And where another buy is being slid on there: whose a trade is cannot be
    // told before that one is over, so a look that could not be made says nothing
    // for longer.
    const besideAnother = async (after: number) => {
      const w = world({ limitsPerAsset: 3 });
      wallet(w, 1_000, 2);
      const drawers = (await place(w, "ann", MEME, "stop-loss", 90)).order.id;
      const plain = (await place(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 })).order.id;
      const lost = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50 });
      await reach(w, MEME, plain, 90);
      await leftUnsettled(w, "ann", lost);
      w.clock.now = (peek(w, lost.id).fillStartedAt as number) + after - SEC;
      w.market.live(MEME, 90);
      const other = await slideFrom(w, plain, WALLET_1);
      w.advance(SEC);
      w.proofs.ofOrder.set(lost.id, SOURCE_DOWN);
      return { w, other, slid: () => w.svc.beginFill("ann", drawers, { wallet: WALLET_1 }) };
    };
    const near = await besideAnother(10 * MIN);
    refusedWith("ten minutes later, with another buy being slid on: it waits", await near.slid(), "BUSY", SLIDE_CHECKING);
    value(await nothingSent(near.w, "ann", near.other), "the other's report");
    check("... and not once that one is over", (await near.slid()).ok);
    check("... nor for more than half an hour, whatever is being slid on there", (await (await besideAnother(PRIOR_SLIDE_WAIT_MS + 1)).slid()).ok);
    // (Its browser has said that it sent nothing. One of another size that is
    // there is not taken for it, and holds nobody up.)
    const e = world({ limitsPerAsset: null });
    wallet(e, 1_000, 3);
    const mine = (await place(e, "ann", MEME, "stop-loss", 90)).order.id;
    const v = await sliding(e, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50 });
    e.lands(`sig:${sig(103)}`, boughtFor(100, 1), { side: "buy", at: e.clock.now + SEC, seenAt: e.clock.now + SEC, wallet: WALLET_1 });
    await leftUnsettled(e, "ann", v);
    value(await e.svc.beginFill("ann", mine, { wallet: WALLET_1 }), "the slide");
    check("... and a buy of another size, made by hand meanwhile, holds nobody up", peek(e, mine).fillTokens === 3 && peek(e, v.id).status === "triggered", standing(e, v.id));
    // An exit is for a count of tokens, and is never cut short: a sale of another
    // size is not its own, though its browser has said nothing.
    const x = world({ limitsPerAsset: null });
    const { sl: carried } = await boughtWith(x, "ann", MEME);
    const its2 = (carried as OrderRecord).id;
    wallet(x, 1_000, 2.28);
    const rest = (await place(x, "ann", MEME, "stop-loss", 73)).order.id;
    await reach(x, MEME, rest, 71);
    if (peek(x, its2).status !== "triggered") await look(x);
    await slideFrom(x, its2, WALLET_1);
    x.advance(5 * SEC);
    x.lands(aTrade(MEME).ref, soldTokens(1, 100 / 2.28, 71), { wallet: WALLET_1 });
    wallet(x, 1_000, 1.28);
    value(await x.svc.beginFill("ann", rest, { wallet: WALLET_1 }), "the slide");
    check("a buy's own stop is left lying in its prompt, and one is sold by hand: the drawer's goes ahead, for what is left", Math.abs((peek(x, rest).fillTokens as number) - 1) < 1e-9 && peek(x, its2).status === "filling", `${peek(x, rest).fillTokens}: ${standing(x, its2)}`);
    const g = world({ limitsPerAsset: null });
    const only = (await place(g, "ann", MEME, "stop-loss", 90)).order.id;
    const plain = await sliding(g, "ann", MEME, "limit-buy", 90, { sizeUsd: 25 });
    await leftUnsettled(g, "ann", plain);
    const before = [g.purse.asked.length, g.proofs.asked.length];
    check("a buy with no plan of its own is not looked for: what it brings in is the position's", (await g.svc.beginFill("ann", only, { wallet: WALLET_1 })).ok && eq([g.purse.asked.length, g.proofs.asked.length], before));
  });

  await scene("each plan sells its own: a sale that was handed its share of everything, before there was such a buy", async () => {
    const w = world({ limitsPerAsset: null });
    wallet(w, 1_000, 2);
    const s = await sliding(w, "ann", MEME, "stop-loss", 90);
    check("(nothing else was there: it is for all there is)", peek(w, s.id).fillTokens === null);
    w.market.live(MEME, 100);
    const buy = await ready(w, "ann", MEME, "limit-buy", 90, { tpPct: 50 });
    refusedWith("a buy with a plan of its own waits for it: it would sell what this one brings in", await w.svc.beginFill("ann", buy, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    check("... and nothing was begun", peek(w, buy).status === "triggered" && peek(w, buy).fillAttempts === 0);
    // In another wallet, on another token, for another account: nothing to it.
    const others: [string, string][] = [];
    for (const [what, who, asset, over] of [
      ["from another wallet of theirs", "ann", MEME, { wallet: WALLET_2 }],
      ["on another token", "ann", GRAD, {}],
      ["of another account", "bob", MEME, {}],
    ] as const) {
      const x = world({ limitsPerAsset: null });
      await sliding(x, "ann", MEME, "stop-loss", 90);
      x.market.live(MEME, 100);
      const id = await ready(x, who, asset, "limit-buy", 90, { tpPct: 50, ...over });
      others.push([what, codeOf(await x.svc.beginFill(who, id))]);
    }
    check("... and one from another wallet, on another token or of another account does not", others.every(([, r]) => r === "ok"), show(others));
    const plain = world({ limitsPerAsset: null });
    await sliding(plain, "ann", MEME, "stop-loss", 90);
    plain.market.live(MEME, 100);
    check("... nor does one with no plan, whose tokens are the position's", (await plain.svc.beginFill("ann", await ready(plain, "ann", MEME, "limit-buy", 90))).ok);
    value(await nothingSent(w, "ann", s), "the report");
    w.market.live(MEME, 90);
    check("once that sale has come to nothing, the buy goes on", (await w.svc.beginFill("ann", buy, { wallet: WALLET_1 })).ok);
    w.advance(5 * SEC);
    w.market.live(MEME, 90);
    value(await w.svc.beginFill("ann", s.id, { wallet: WALLET_1 }), "the slide");
    check("... and the sale, slid on again beside it, is handed a count", peek(w, s.id).fillTokens === 2, show(peek(w, s.id).fillTokens));
    // A sale that was handed a count is no reason to wait.
    const c = world({ limitsPerAsset: null });
    wallet(c, 1_000, 2);
    const waits = (await place(c, "ann", MEME, "limit-buy", 90, { tpPct: 50 })).order.id;
    const counted = await sliding(c, "ann", MEME, "take-profit", 110);
    check("(a sale that was handed a count, beside a buy that waits)", peek(c, counted.id).fillTokens === 2);
    c.advance(5 * SEC);
    await reach(c, MEME, waits, 90);
    check("... which holds no buy up", peek(c, counted.id).status === "filling" && (await c.svc.beginFill("ann", waits, { wallet: WALLET_1 })).ok);
  });

  await scene("each plan sells its own: a trade that lands while the wallet is read, and a node that is a little behind", async () => {
    const begun = async (): Promise<{ w: World; own: string; buy: Slide; lands: () => void }> => {
      const w = world({ limitsPerAsset: null });
      wallet(w, 1_000, 2);
      const own = (await place(w, "ann", MEME, "stop-loss", 90)).order.id;
      const buy = await sliding(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50, slPct: -20 });
      w.advance(5 * SEC);
      const lands = () => {
        w.lands(`sig:${sig(105)}`, boughtFor(25, 0.28), { side: "buy", at: w.clock.now, seenAt: w.clock.now, wallet: WALLET_1 });
        wallet(w, 1_000, 2.28);
      };
      return { w, own, buy, lands };
    };
    const count = (w: World, id: string) => Math.round((peek(w, id).fillTokens ?? Number.NaN) * 1e9) / 1e9;

    for (const where of ["purse", "proofs"] as const) {
      const { w, own, buy, lands } = await begun();
      w[where].during = lands;
      const what = where === "purse" ? "as the wallet is read" : "between that and the look for it";
      refusedWith(`the buy lands ${what}: known, and no older than the reading, so the slide is asked to come again`, await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
      check("... with the buy filled by it", peek(w, buy.id).fillRef === `sig:${sig(105)}`, standing(w, buy.id));
      w.advance(SEC);
      value(await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "the slide");
      check("... and a second later it is for the two that are the owner's own", count(w, own) === 2, show(count(w, own)));
    }
    // It lands after the wallet was read, and its chain does not list it yet.
    const late = await begun();
    late.w.proofs.ofOrder.set(late.buy.id, NOT_FOUND);
    late.w.proofs.during = () => wallet(late.w, 1_000, 2.28);
    value(await late.w.svc.beginFill("ann", late.own, { wallet: WALLET_1 }), "the slide");
    check("it lands after the wallet was read, and is not listed yet: what is handed out is what was there before", count(late.w, late.own) === 2, show(count(late.w, late.own)));

    // The buy is proved, and the wallet's node has not got to it.
    const { w, own, buy, lands } = await begun();
    lands();
    const at = w.clock.now;
    value(await sent(w, "ann", buy, sig(105)), "the report");
    check("(the buy is filled)", peek(w, buy.id).status === "filled" && peek(w, buy.id).filledAt === at);
    wallet(w, 1_000, 2);
    for (const asOf of [at - 3 * SEC, at]) {
      w.purse.asOf = asOf;
      refusedWith(`a wallet read as it was ${(at - asOf) / SEC} seconds before that buy: no count can be made of it`, await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);
    }
    wallet(w, 1_000, 2.28);
    w.purse.asOf = at + 1;
    value(await w.svc.beginFill("ann", own, { wallet: WALLET_1 }), "the slide");
    check("... and read as it was after it, it is for the two that are the owner's own", count(w, own) === 2, show(count(w, own)));

    // Another of theirs traded before that one, and is proved after it: the last
    // to be written down is not the last to have traded.
    const z = world({ limitsPerAsset: 3 });
    wallet(z, 1_000, 2);
    const mine = (await place(z, "ann", MEME, "stop-loss", 90)).order.id;
    const plain = (await place(z, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 })).order.id;
    const planned = await sliding(z, "ann", MEME, "limit-buy", 90, { sizeUsd: 25, tpPct: 50 });
    await reach(z, MEME, plain, 90);
    const first = await slideFrom(z, plain, WALLET_1);
    z.advance(SEC);
    z.lands(`sig:${sig(106)}`, boughtFor(100, 1.12), { side: "buy", wallet: WALLET_1 });
    z.advance(3 * SEC);
    const second = z.lands(`sig:${sig(107)}`, boughtFor(25, 0.28), { side: "buy", wallet: WALLET_1 });
    value(await sent(z, "ann", planned, sig(107)), "the report");
    z.advance(SEC);
    value(await sent(z, "ann", first, sig(106)), "the report");
    check("(both have filled, and the older trade was proved last)", peek(z, plain).filledAt === second - 3 * SEC && peek(z, planned.id).filledAt === second && (peek(z, plain).closedAt as number) > (peek(z, planned.id).closedAt as number), standing(z, plain, planned.id));
    wallet(z, 1_000, 3.12);
    z.purse.asOf = second - SEC;
    refusedWith("a wallet that shows the older of two trades and not the newer: no count can be made of it", await z.svc.beginFill("ann", mine, { wallet: WALLET_1 }), "BUSY", SLIDE_CHECKING);

    // The same as a sell is placed: all there is seems to be the buy's.
    const p = world({ limitsPerAsset: null });
    const { buy: bought } = await boughtWith(p, "ann", MEME);
    const then = bought.filledAt as number;
    p.market.live(MEME, 100);
    const put = () => p.svc.place("ann", body(MEME, "take-profit", 150));
    wallet(p, 1_000, 0.28);
    p.purse.asOf = then;
    refusedWith("a sell, and a wallet read no later than the buy: it is known in a moment", await put(), "BUSY", SLIDE_CHECKING);
    p.purse.asOf = then + 1;
    refusedWith("... and read later: all there is has its own exits", await put(), "NOTHING_TO_SELL", FUNDS_COPY.allPlanned);
    wallet(p, 1_000, 1.28);
    p.purse.asOf = then;
    check("... and where there is some of the owner's own in either case, it is placed", (await put()).ok);
  });

  await scene("each plan sells its own: a stop that its chain turns down every five seconds in a fall", async () => {
    // It is slid again each time, and each slide costs its account a few
    // searches. Beside whatever stands there, it is never told to wait for them.
    for (const beside of ["nothing", "a buy that lies in its wallet's prompt", "a buy's two exits, both let go"] as const) {
      const w = world({ limitsPerAsset: null });
      wallet(w, 1_000, 2);
      const tp = (await place(w, "ann", MEME, "take-profit", 110)).order.id;
      await reach(w, MEME, tp, 110);
      value(await nothingSent(w, "ann", await slideOn(w, "ann", tp)), "the report");
      w.market.live(MEME, 100);
      await watchFor(w, 90 * SEC);
      if (beside === "a buy's two exits, both let go") {
        const { tp: up, sl } = await boughtWith(w, "ann", MEME);
        if (!up || !sl) return check("the buy has its exits", false);
        wallet(w, 1_000, 2.28);
        await reach(w, MEME, up.id, 136);
        await leftUnsettled(w, "ann", await slideOn(w, "ann", up.id));
        w.market.live(MEME, 100);
        await watchFor(w, 90 * SEC);
        await reach(w, MEME, sl.id, 71);
        await leftUnsettled(w, "ann", await slideOn(w, "ann", sl.id));
      }
      const level = beside === "a buy's two exits, both let go" ? 70 : 90;
      const own = (await place(w, "ann", MEME, "stop-loss", level)).order.id;
      if (beside === "a buy that lies in its wallet's prompt") await sliding(w, "ann", MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 });
      await reach(w, MEME, own, level);
      w.advance(MIN);
      const asked = w.proofs.asked.length;
      const answers: string[] = [];
      for (let i = 0; i < 24; i += 1) {
        w.market.live(MEME, level);
        const r = await w.svc.beginFill("ann", own, { wallet: WALLET_1 });
        answers.push(codeOf(r));
        if (r.ok) value(await nothingSent(w, "ann", { id: own, claimId: r.value.claimId, began: 0 }), "the report");
        w.advance(5 * SEC);
      }
      check(`beside ${beside}: it goes through each of the twenty-four times`, answers.every((a) => a === "ok"), `${answers.join()} (${w.proofs.asked.length - asked} searches)`);
    }
  });

  // Two sells that are no buy's own, beside a plan: each is given its share of
  // the same rest.
  await scene("each plan sells its own: two sales of the rest, one after the other", async () => {
    for (const beside of [true, false]) {
      const w = world();
      if (beside) await boughtWith(w, "ann", MEME);
      wallet(w, 1_000, beside ? 2.28 : 2);
      const half = (await place(w, "ann", MEME, "limit-sell", 60, { sizePct: 50 }).catch(() => null))?.order.id;
      check("(a sell under the price is not taken)", half === undefined);
      w.market.live(MEME, 100);
      const sell = await ready(w, "ann", MEME, "limit-sell", 110, { sizePct: 50 });
      w.market.live(MEME, 100);
      const stop = (await place(w, "ann", MEME, "stop-loss", 99.9)).order.id;
      w.market.live(MEME, 99.9);
      await look(w);
      await look(w);
      w.market.live(MEME, 110);
      const s = value(await w.svc.beginFill("ann", sell, { wallet: WALLET_1 }), "the slide");
      w.market.live(MEME, 99.9);
      w.advance(5 * SEC);
      const r = await w.svc.beginFill("ann", stop, { wallet: WALLET_1 });
      if (!beside) {
        check("with no buy's plan there, nobody waits: each sells its share of what it finds", r.ok && peek(w, stop).fillTokens === null, codeOf(r));
        continue;
      }
      refusedWith("beside a buy's own, the second waits for the first", r, "BUSY", SLIDE_CHECKING);
      value(await w.svc.reportFill("ann", sell, { claimId: s.claimId, outcome: "nothing-sent" }), "the report");
      const next = await w.svc.beginFill("ann", stop, { wallet: WALLET_1 });
      check("... and goes on once that has come to nothing", next.ok && Math.abs((peek(w, stop).fillTokens ?? 0) - 2) < 1e-9, show([codeOf(next), peek(w, stop).fillTokens]));
    }
  });
}

async function endDates() {
  await scene("an order's end date", async () => {
    const w = world();
    const buy = (await place(w, "ann", MEME, "limit-buy", 50)).order;
    const sell = (await place(w, "ann", MEME, "limit-sell", 200)).order;
    const tp = (await place(w, "ann", MEME, "take-profit", 300)).order;
    const sl = (await place(w, "ann", MEME, "stop-loss", 40)).order;
    const end = T0 + LIMIT_ORDER_LASTS_MS;
    check("a limit order that is given none ends after its time; a take profit and a stop are good until cancelled", buy.expiresAt === iso(end) && sell.expiresAt === iso(end) && tp.expiresAt === null && sl.expiresAt === null, show([buy.expiresAt, sell.expiresAt, tp.expiresAt, sl.expiresAt]));
    w.clock.now = end - 1;
    await w.svc.sweep();
    check("a moment before, all four stand", statusesOf(w, [buy.id, sell.id, tp.id, sl.id]) === "open,open,open,open");
    w.clock.now = end;
    const t = await w.svc.sweep();
    check("at the moment, the two are over and the pair stands", t.expired === 2 && statusesOf(w, [buy.id, sell.id, tp.id, sl.id]) === "expired,expired,open,open", statusesOf(w, [buy.id, sell.id, tp.id, sl.id]));
    const rows = w.store.notifications.filter((n) => n.at === end);
    check("their owner is told of both: they believed that the orders stood", eq(new Set(rows.map((n) => n.orderId)), new Set([buy.id, sell.id])) && rows.every((n) => n.userId === "ann") && rows.every((n) => w.bell.rung.some((r) => r.notificationId === n.id)));
    await watchFor(w, MIN);
    check("... once", w.store.notifications.length === rows.length);
  });
}

/** Two silent-ish slides on two buys of different sizes, and both their trades
 *  land: the second's owner slides again. (An independent audit's third
 *  finding: the rule held, and nothing here asked it.) */
async function waitedFor() {
  for (const [a, b] of [[100, 120], [120, 100]] as const) {
    await scene(`a trade that is waited for: $${a}, then $${b}`, async () => {
      const w = world();
      const first = (await place(w, "ann", MEME, "limit-buy", 90, { sizeUsd: a })).order.id;
      const second = (await place(w, "ann", MEME, "limit-buy", 90, { sizeUsd: b })).order.id;
      w.market.live(MEME, 80);
      await look(w);
      await look(w);
      const one = await slideOn(w, "ann", first);
      w.advance(SEC);
      value(await sent(w, "ann", one), "the first one's report");
      w.advance(SEC);
      const two = await slideOn(w, "ann", second);
      w.advance(3 * SEC);
      value(await nothingSent(w, "ann", two), "the second one's report");
      w.advance(2 * SEC);
      const trades = [aTrade(MEME).ref, aTrade(MEME).ref];
      w.lands(trades[0], boughtFor(a, a / 90), { side: "buy" });
      w.advance(2 * SEC);
      w.lands(trades[1], boughtFor(b, b / 90), { side: "buy" });
      w.advance(3 * SEC);
      const again = await w.svc.beginFill("ann", second);
      check("the second order's next slide does not go out on top of its own landed trade", !again.ok, again.ok ? "it was accepted" : again.refusal.code);
      await watchFor(w, 2 * MIN);
      const later = await w.svc.beginFill("ann", second);
      check("... and once the first one's is known, that slide is told that it has filled", !later.ok && later.refusal.code === "ALREADY_FILLED", later.ok ? "it was accepted" : later.refusal.code);
      check("each order ends with its own trade", peek(w, first).fillRef === trades[0] && peek(w, second).fillRef === trades[1], statusesOf(w, [first, second]));
    });
  }
}

// ─────────────────────────── seeded runs ───────────────────────────
// Not scenarios: thousands of steps chosen by a seeded generator (so that a
// failure can be run again by its seed), with the rules that must hold
// whatever happens asserted after EVERY step. Two kinds:
//
//   one at a time   every call and every answer a source can give, true or
//                   not, one after another, each held to what it alone may do;
//   several at once a few owners with several tabs each over ONE truthful
//                   chain, two or three calls at the same moment with their
//                   steps interleaved, and no order may be traded twice.

function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIXED: (keyof OrderRecord)[] = ["id", "userId", "assetKind", "chain", "evmChainId", "cluster", "address", "label", "kind", "levelUsd", "sizeUsd", "sizePct", "sizeTokens", "tpPct", "slPct", "parentId", "slippageBps", "wallet", "placedPriceUsd", "sharesPerToken", "executor", "createdAt"];
const ENDED: OrderStatus[] = ["filled", "failed", "cancelled", "expired"];
/** Why an order in each status may say it ended. A filled order needs no reason. */
const REASONS: Record<OrderStatus, readonly (string | null)[]> = {
  open: [null],
  triggered: [null],
  filling: [null],
  filled: [null],
  failed: ["unconfirmed"],
  expired: ["expired", "partner-filled"],
  cancelled: ["user", "replaced", "partner-filled"],
};
/** A limit buy that has filled, of something that can be sold again here. */
const wasMade = (o: OrderRecord) => o.kind === "limit-buy" && o.assetKind === "launch" && o.status === "filled";
/** One account's holding of one asset. */
const spotOf = (o: OrderRecord) => `${o.userId} ${o.chain} ${o.address} ${o.evmChainId} ${o.cluster}`;
/** Is there a buy of theirs that this sale of everything has not taken? One that
 *  is held, and was made in that second or later, or into another wallet as far
 *  as both are known; or one that is being made. (`is`, `over`: how each order
 *  stands at the moment that is asked about.) */
function leftABuy(sale: OrderRecord, all: readonly OrderRecord[], is = (b: OrderRecord): OrderStatus | undefined => b.status, over = (b: OrderRecord) => b.putAwayAt !== null): boolean {
  return all.some((b) => {
    if (b.kind !== "limit-buy" || b.assetKind !== "launch" || spotOf(b) !== spotOf(sale)) return false;
    const held = is(b) === "filled" && !over(b) && b.id !== sale.parentId;
    if (!held) return is(b) === "filling";
    return (b.filledAt as number) >= (sale.filledAt as number) || (b.filledWallet !== null && sale.filledWallet !== null && b.filledWallet !== sale.filledWallet);
  });
}

/** Is a trade of this size this order's? Worked out here a second time, from
 *  the figures alone, for what the runs' chains hand out: dollars or a share. */
function rightSize(o: OrderRecord, size: TradeSize | null): boolean {
  if (!size) return false;
  const tokens = o.kind === "limit-buy" ? null : (o.sizeTokens ?? o.fillTokens);
  if (tokens !== null) {
    if (size.tokens === null) return false;
    const everything = size.shareLeft !== null && size.shareLeft <= 0.005;
    return size.tokens <= tokens * 1.5 && (size.tokens >= tokens * 0.5 || everything);
  }
  if (o.sizeUsd !== null) {
    const [least, most] = o.kind === "limit-buy" ? [0.8, 1.25] : [size.shareLeft !== null && size.shareLeft <= 0.005 ? 0 : 0.5, 1.5];
    return size.usd !== null && size.usd >= o.sizeUsd * least && size.usd <= o.sizeUsd * most;
  }
  const pct = o.sizePct ?? 100;
  return size.shareSold !== null && Math.abs(size.shareSold * 100 - pct) <= Math.min(15, pct / 4);
}

/** Was this trade made from another wallet than the order's last slide? */
const otherWallet = (o: OrderRecord, wallet: string | null | undefined) => o.fillWallet !== null && !!wallet && wallet !== o.fillWallet;

/** Less than half of the tokens, or of the share, that a sale was for, with
 *  something left: not what the order was placed to do, whoever names it.
 *  (Nothing left in ANOTHER wallet than the slide's says nothing of that.) */
function farTooLittle(o: OrderRecord, size: TradeSize | null | undefined, wallet?: string | null): boolean {
  if (!size || ORDER_SIDE[o.kind] !== "sell" || size.shareLeft === null || (size.shareLeft <= 0.005 && !otherWallet(o, wallet))) return false;
  const tokens = o.sizeTokens ?? o.fillTokens;
  if (tokens !== null) return size.tokens !== null && size.tokens < tokens / 2;
  return o.sizeUsd === null && size.shareSold !== null && size.shareSold * 200 < (o.sizePct ?? 100);
}

/** How many of a wallet's tokens are for the exits of buys: as many as each buy
 *  brought in, for as long as one of its two can still act. (Worked out here a
 *  second time.) */
function forOwnExits(all: readonly OrderRecord[], like: Pick<OrderRecord, "userId" | "chain" | "address" | "evmChainId" | "cluster">, wallet: string | null): number {
  let sum = 0;
  for (const buy of all) {
    if (buy.kind !== "limit-buy" || spotOf(buy) !== spotOf(like as OrderRecord)) continue;
    const its = all.filter((x) => x.parentId === buy.id && isLive(x.status) && (wallet === null || x.wallet === null || x.wallet === wallet));
    if (its.length) sum += Math.max(...its.map((x) => x.sizeTokens as number));
  }
  return sum;
}
/** So little of it that it is none. */
const crumb = (part: number, whole: number) => !(whole > 0) || part / whole <= 0.005;

/** What a new order is told of the money, going by the figures alone, or null
 *  where it is there. (Worked out here a second time: funds.ts.) `all`: the
 *  orders there are beside it. */
function moneyDue(w: World, o: OrderRecord, all: readonly OrderRecord[]): OrderRefusalCode | null {
  if (w.purse.down) return "BALANCE_UNAVAILABLE";
  if (o.kind === "limit-buy") {
    const alike = all.filter(
      (x) => x.id !== o.id && x.userId === o.userId && x.kind === "limit-buy" && isLive(x.status) && x.assetKind === o.assetKind && !(x.status === "filling" && x.fillReportedAt !== null) && (o.assetKind === "stock" || (x.chain === o.chain && x.wallet === o.wallet))
    );
    const needs = [o, ...alike].reduce((sum, x) => sum + (x.sizeUsd as number), 0) + w.purse.keep;
    return w.purse.usd >= needs - (o.assetKind === "stock" ? 0 : (o.sizeUsd as number) * 0.02) - 0.0001 ? null : "NOT_ENOUGH_FUNDS";
  }
  const beside = (these: readonly OrderRecord[]): OrderRefusalCode | null => {
    const held = w.inWallet(o, o.wallet);
    const own = held - forOwnExits(these, o, o.wallet);
    if (!(own > 0) || crumb(own, held)) return "NOTHING_TO_SELL";
    if (o.sizeUsd !== null && own * o.levelUsd < o.sizeUsd * 0.98 - 0.0001) return "NOT_ENOUGH_FUNDS";
    return w.purse.usd < w.purse.keep ? "NOT_ENOUGH_FUNDS" : null;
  };
  // (Not said over an exit that is being slid on, whose tokens may have gone.)
  const flying = all.filter((x) => x.status === "filling").map((x) => x.parentId);
  return beside(all) !== null && beside(all.filter((x) => x.parentId === null || !flying.includes(x.parentId))) === null ? "BUSY" : beside(all);
}
/** A buy that carries its own, or one of the two: what it brings in, or sells,
 *  is not for any other order to sell. */
const planned = (o: OrderRecord) => o.parentId !== null || (o.kind === "limit-buy" && (o.tpPct !== null || o.slPct !== null));
const MONEY_CODES: readonly string[] = ["BALANCE_UNAVAILABLE", "NOT_ENOUGH_FUNDS", "NOTHING_TO_SELL"];

/** (Of what an order is, a stock's figures are a SHARE's, and a split changes
 *  what a share is.) */
const IN_SHARES: readonly (keyof OrderRecord)[] = ["levelUsd", "placedPriceUsd", "sharesPerToken"];

/** What a placement's body asks for, as the order it would be: as much of it as
 *  the rules above look at. */
function readBack(sent: Record<string, unknown>, userId: string): OrderRecord {
  const a = sent.asset as OrderAsset;
  const stock = SCRIPTED_ASSETS.some(([x, r]) => assetKey(x) === assetKey(a) && r.kind === "stock");
  const evmChainId = !stock && a.chain === "robinhood" ? SCOPE.evmChainId : null;
  const cluster = !stock && a.chain === "solana" ? SCOPE.cluster : null;
  const { kind, levelUsd } = sent as { kind: OrderKind; levelUsd: number };
  return { id: "asked", userId, chain: a.chain, address: a.address, evmChainId, cluster, assetKind: stock ? "stock" : "launch", kind, levelUsd, sizeUsd: (sent.sizeUsd as number | undefined) ?? null, sizePct: (sent.sizePct as number | undefined) ?? null, wallet: stock ? null : (sent.wallet as string) } as OrderRecord;
}

/** The rules that hold whatever was called, by whom, and however many calls at
 *  once. Asked after every step: of the orders as they stand, and of what
 *  their history and the bell gained since it was last asked. The first rule
 *  that is broken, or null. `away`: the buys whose own owner has asked for
 *  them to be put away. `stood`: filled with the take profits and stops that a
 *  sale of everything left standing, each with that sale; and `over` with the
 *  ones of them that were to end by it after all. */
function rulesOf(w: World, users: readonly string[], away: ReadonlySet<string>, stood: Set<string>, over: Set<string>) {
  let statusBefore = new Map<string, OrderStatus>();
  let fixedBefore = new Map<string, string>();
  let sharesBefore = new Map<string, OrderRecord>();
  let linkBefore = new Map<string, string | null>();
  let overBefore = new Map<string, number | null>();
  let warnedBefore = new Map<string, boolean>();
  let endBefore = new Map<string, number | null>();
  let awayBefore = new Map<string, number | null>();
  let askedBefore = new Map<string, number>();
  /** The buys that are over. */
  const ended = new Set<string>();
  let linesSeen = 0;
  let rowsSeen = 0;
  const triggers = new Map<string, number>();
  const slides = new Map<string, number>();
  const rangAt = new Map<string, number>();
  const count = (m: Map<string, number>, id: string) => void m.set(id, (m.get(id) ?? 0) + 1);
  const proofsOf = (o: OrderRecord) => w.proofs.confirmed.filter((c) => c.orderId === o.id && c.ref === o.fillRef);
  /** Did this filled order leave nothing to sell? "either": its proof has been
   *  read twice, and said two things of that. */
  const leftNone = (o: OrderRecord): boolean | "either" => {
    if (ORDER_SIDE[o.kind] !== "sell") return false;
    const all = proofsOf(o).map((c) => (typeof c.size?.shareLeft === "number" ? c.size.shareLeft <= 0.005 : o.sizePct === 100 && o.fillTokens === null));
    return all.every(Boolean) ? true : all.some(Boolean) ? "either" : false;
  };
  /** Did it sell what that buy brought in? Its own exit did; so did any sale
   *  made after it, out of the same wallet, that left nothing. */
  const sold = (o: OrderRecord, buy: OrderRecord): boolean | "either" => {
    if (o.parentId === buy.id) return true;
    if (spotOf(o) !== spotOf(buy) || ORDER_SIDE[o.kind] !== "sell" || (buy.filledAt as number) >= (o.filledAt as number)) return false;
    if (o.filledWallet !== null && buy.filledWallet !== null && o.filledWallet !== buy.filledWallet) return false;
    return leftNone(o);
  };
  /** The sales that left nothing for this take profit or stop: the asset's own,
   *  placed before they were made. */
  const soldIts = (o: OrderRecord, all: readonly OrderRecord[]): OrderRecord[] =>
    o.parentId !== null || (o.kind !== "take-profit" && o.kind !== "stop-loss")
      ? []
      : all.filter((p) => p.id !== o.id && p.status === "filled" && spotOf(p) === spotOf(o) && (p.filledAt as number) > o.createdAt && leftNone(p) !== false);
  const fixedOf = (o: OrderRecord) => show(FIXED.map((k) => (o.sharesPerToken !== null && IN_SHARES.includes(k) ? "a share's" : o[k])));
  /** How many shares a token stands for: by the server that reads the price,
   *  and by the token's own word (null: it does not answer). */
  const counted = (o: OrderRecord) => w.market.shares.get(assetKey(o)) ?? 1;
  const said = (o: OrderRecord) => w.market.word.get(assetKey(o)) ?? (w.market.word.has(assetKey(o)) ? null : counted(o));

  return async function broken(): Promise<string | null> {
    const all = w.store.all();
    const byId = new Map(all.map((o) => [o.id, o]));
    const lines = w.store.events;
    if (lines.length < linesSeen) return "history lines disappeared";
    const added = lines.slice(linesSeen);
    const rows = w.store.notifications.slice(rowsSeen);

    // Status only changes along MOVES: this step's moves, replayed from where
    // each order stood, lead to where it stands.
    const at = new Map(statusBefore);
    for (const e of added) {
      const o = byId.get(e.orderId);
      if (!o) return `a history line for no order: ${e.orderId}`;
      if (e.type === "placed") at.set(o.id, "open");
      if (e.type === "put-away") {
        if (ended.has(o.id)) return `order ${o.id} was put away twice`;
        ended.add(o.id);
        // Its owner asked, or it was sold: by a fill of the same write; or,
        // where the buy's own fill is what was written, by one already known.
        const together = added.slice(0, added.indexOf(e)).filter((x) => x.move === "fill" && x.at === e.at);
        const sale = together.some((x) => (x.orderId === o.id ? all.some((s) => s.id !== o.id && at.get(s.id) === "filled" && sold(s, o) !== false) : sold(byId.get(x.orderId) as OrderRecord, o) !== false));
        if (!wasMade(o) || o.putAwayAt !== e.at || !(sale || away.has(o.id))) return `order ${o.id} was put away, a ${o.status} ${o.kind}, and nothing had ended it`;
      }
      if (e.move === null) {
        if (e.notificationId !== null) return `order ${o.id}: a line that is no move rang the bell`;
        continue;
      }
      const from = at.get(o.id);
      if (from === undefined) return `order ${o.id} made the move ${e.move} before it was placed`;
      // An order that has ended is moved by one thing alone: a trade of its
      // own that turned up after all.
      const late = e.move === "fill" && ENDED.includes(from);
      if (late ? from === "filled" : !MOVES[e.move].from.includes(from)) return `order ${o.id} made the move ${e.move} from ${from}`;
      if (MOVE_EVENT[e.move] !== e.type) return `the move ${e.move} was written as ${e.type}`;
      at.set(o.id, MOVES[e.move].to);

      // The asset's own take profit and stop, and a sale that left nothing: they
      // are over with it, or as their own slide is let go; but not while there is
      // a buy that it has not taken, and then not at all.
      const spared = (sale: OrderRecord) => leftABuy(sale, all, (b) => at.get(b.id), (b) => ended.has(b.id));
      if (e.move === "fill" && leftNone(o) === true && spared(o)) {
        for (const own of all) if (["open", "triggered"].includes(at.get(own.id) ?? "") && soldIts(own, all).includes(o)) stood.add(`${own.id} ${o.id}`);
      }
      const began = e.move === "fill" || e.move === "release" ? (lines.slice(0, lines.indexOf(e)).filter((x) => x.orderId === o.id && x.move === "claim").pop()?.at ?? 0) : 0;
      if (e.move === "release") {
        for (const sale of soldIts(o, all)) {
          const both = `${o.id} ${sale.id}`;
          if (at.get(sale.id) !== "filled") continue;
          if (spared(sale)) stood.add(both);
          else if ((sale.closedAt as number) >= began && stood.delete(both)) over.add(both);
        }
      }
      // ... and once it is known what became of a buy that was being made, or a
      // sale of everything is proved late, they are asked about again: by the
      // sales that were written while that slide went on, and with what this same
      // write has sold. (Not one that is mid-slide just then: exits.ts
      // `overMeanwhile`.)
      const known = e.move === "fill" ? wasMade(o) || leftNone(o) === true : e.move === "release" && e.detail === null && o.kind === "limit-buy" && o.assetKind === "launch";
      if (known && stood.size > 0) {
        const rest = added.slice(added.indexOf(e) + 1);
        const until = rest.findIndex((x) => x.type !== "put-away" && !(x.move === "cancel" && x.detail === "partner-filled"));
        const gone = new Set((until === -1 ? rest : rest.slice(0, until)).flatMap((x) => (x.type === "put-away" && !away.has(x.orderId) ? [x.orderId] : [])));
        const none = (sale: OrderRecord) => !leftABuy(sale, all, (b) => at.get(b.id), (b) => ended.has(b.id) || gone.has(b.id));
        for (const own of all) {
          if (spotOf(own) !== spotOf(o) || at.get(own.id) === "filling") continue;
          for (const sale of soldIts(own, all)) {
            const both = `${own.id} ${sale.id}`;
            if (!stood.has(both) || sale.id === o.id || at.get(sale.id) !== "filled" || leftNone(sale) !== true || (sale.closedAt as number) < began || !none(sale)) continue;
            stood.delete(both);
            over.add(both);
          }
        }
      }
      if (e.move === "cancel" && e.detail === "partner-filled" && o.parentId === null) {
        const linked = o.linkId !== null && all.some((x) => x.id !== o.id && x.linkId === o.linkId && x.userId === o.userId && at.get(x.id) === "filled");
        const sales = soldIts(o, all).filter((x) => at.get(x.id) === "filled");
        if (!linked && sales.length > 0 && sales.every(spared)) return `order ${o.id} was taken down, and a buy had outlived every sale that sold everything since it was placed`;
      }

      // The bell. Every time an order becomes ready, and every time one ends
      // unconfirmed, its owner is told: a row in the same write.
      if (e.notificationId !== null) {
        const row = rows.find((n) => n.id === e.notificationId);
        if (!row || row.orderId !== o.id || row.userId !== o.userId || row.at !== e.at) return `order ${o.id}: its ${e.type} line names a bell row that is not its own`;
      } else if (e.move === "trigger" || e.move === "fail" || (e.move === "expire" && o.parentId === null)) return `order ${o.id}: ${e.type}, and no bell row`;
      // ... and so is a fill by a trade that turned up after its slide was
      // over: the last its owner heard is that the order had not traded.
      if (e.move === "fill" && (e.notificationId !== null) !== (late || o.fillEndedAt !== null)) return `order ${o.id}: filled ${late || o.fillEndedAt !== null ? "after its slide was over, and its owner was not told" : "under its owner's eyes, and it rang the bell"}`;
      if (e.notificationId !== null && !["trigger", "fail", "release", "fill", ...(o.parentId === null ? ["expire"] : [])].includes(e.move)) return `order ${o.id}: ${e.type} rang the bell`;
      // Nothing is made of an exit once its buy is over.
      if ((e.move === "trigger" || e.move === "claim") && o.parentId !== null && ended.has(o.parentId)) return `order ${o.id}: ${e.type}, after its buy was over`;
      if (e.move === "trigger") {
        count(triggers, o.id);
        const last = rangAt.get(o.id);
        if (last !== undefined && e.at - last < RENOTIFY_AFTER_MS) return `order ${o.id} became ready twice inside a minute`;
        rangAt.set(o.id, e.at);
      }
      if (e.move === "claim") count(slides, o.id);
      // Reached, and slid on, by what its own shares cost, whoever counted
      // them. (Give or take what a dividend moves that by.)
      const usd = w.market.usd(o);
      if ((e.move === "trigger" || e.move === "claim") && o.sharesPerToken !== null && usd !== null) {
        const own = (usd * counted(o)) / o.sharesPerToken;
        if (ORDER_WAITS_ABOVE[o.kind] ? own < o.levelUsd * 0.97 : own > o.levelUsd * 1.03) return `order ${o.id}: ${e.type}, its level at $${o.levelUsd} and one of its shares at $${own}: ${o.sharesPerToken} to the token, and the server counts ${counted(o)}`;
      }

      // Filled only by proof; and by a trade the server found itself only if
      // that trade was the order's size.
      if (e.move === "fill") {
        const proof = w.proofs.confirmed.filter((c) => c.orderId === o.id && c.ref === e.detail);
        if (!proof.length) return `order ${o.id} is filled by ${e.detail}, which the proof's source never confirmed for it`;
        // (Or by a search, for the very trade that its browser had named.)
        if (!proof.some((c) => (c.how === "check" || c.ref === o.fillReportedRef ? !farTooLittle(o, c.size, c.wallet) : rightSize(o, c.size) && !otherWallet(o, c.wallet)))) return `order ${o.id} is filled by ${e.detail}, which nobody named and which is not its size: ${show(proof[0].size)}`;
        if (!proof.some((c) => (c.size?.tokens ?? null) === o.filledTokens && c.wallet === o.filledWallet)) return `order ${o.id} is filled with ${o.filledTokens} tokens by ${o.filledWallet}, which no proof of it said`;
        // A buy starts what it carried, in the same write, and nothing else
        // does. One whose tokens a sale known by now has taken starts nothing,
        // and is over.
        const after = added.slice(added.indexOf(e) + 1);
        const took = wasMade(o) ? all.filter((s) => s.id !== o.id && at.get(s.id) === "filled").map((s) => sold(s, o)) : [];
        const gone = took.includes(true);
        const began = after.filter((x) => x.type === "placed" && x.at === e.at && byId.get(x.orderId)?.parentId === o.id).length;
        const carries = wasMade(o) ? [o.tpPct, o.slPct].filter((pct) => pct !== null).length : 0;
        if (began !== (gone ? 0 : carries) && !(took.includes("either") && began === 0)) return `order ${o.id} filled carrying ${carries} exits, and ${began} began${gone ? ", though its tokens had been sold" : ""}`;
        if (gone && !after.some((x) => x.orderId === o.id && x.type === "put-away" && x.at === e.at)) return `order ${o.id} filled after its tokens had been sold, and is held`;
        // What it sold is over, of what had filled by then.
        const left = all.find((b) => wasMade(b) && at.get(b.id) === "filled" && !ended.has(b.id) && sold(o, b) === true && !after.some((x) => x.orderId === b.id && x.type === "put-away" && x.at === e.at));
        if (left) return `order ${o.id} filled, and order ${left.id}, which it sold, is held still`;
        // Every order of its link that can be cancelled AT THAT MOMENT is, in
        // the same write. (One that is itself mid-fill is left alone, and is
        // closed when its own slide ends with no trade.)
        if (o.linkId !== null) {
          for (const partner of all) {
            if (partner.id === o.id || partner.linkId !== o.linkId || partner.userId !== o.userId) continue;
            const then = at.get(partner.id);
            if (then !== "open" && then !== "triggered") continue;
            // (One placed after this one's slide was over is about what its
            // owner has held since: a trade made before it does not end it.)
            if (o.fillEndedAt !== null && partner.createdAt > o.fillEndedAt) continue;
            const cancelled = added.slice(added.indexOf(e) + 1).some((x) => x.orderId === partner.id && x.move === "cancel" && x.detail === "partner-filled" && x.at === e.at);
            if (!cancelled) return `order ${o.id} filled while order ${partner.id} of its link was ${then}, and that one was not cancelled with it`;
          }
        }
      }
    }
    if (rows.length !== added.filter((e) => e.notificationId !== null).length) return "a bell row that no history line names";

    const trades = new Set<string>();
    const exits = new Set<string>();
    const carried = new Set<string>();
    const pairs = new Map<string, string | null>();
    const live = new Map<string, number>();
    for (const o of all) {
      const before = statusBefore.get(o.id);
      if (before === undefined && !added.some((e) => e.orderId === o.id && e.type === "placed")) return `order ${o.id} appeared with no "placed" line`;
      if (at.get(o.id) !== o.status) return `order ${o.id} is ${o.status} but its history leads to ${at.get(o.id)}`;

      // What an order IS never changes; a link is given once and never changed.
      const fixed = fixedBefore.get(o.id);
      if (fixed !== undefined && fixed !== fixedOf(o)) return `order ${o.id}: a fixed field changed`;
      // A share's figures move with a split and with nothing else, once, by as
      // much as that moves a share: what a TOKEN costs at them stays.
      const split = added.filter((e) => e.orderId === o.id && e.type === "split");
      const was = sharesBefore.get(o.id);
      if (o.sharesPerToken === null ? split.length > 0 : !was && ![counted(o), said(o)].includes(o.sharesPerToken)) return `order ${o.id} is in ${o.sharesPerToken} shares to the token, where the server counts ${counted(o)} and the token says ${said(o)}`;
      if (split.length && o.sharesPerToken !== said(o)) return `order ${o.id} went into ${o.sharesPerToken} shares to the token, and the token says ${said(o)}`;
      if (was && o.sharesPerToken !== null && was.sharesPerToken !== null) {
        const by = was.sharesPerToken / o.sharesPerToken;
        if (split.length !== (by === 1 ? 0 : 1) || split.some((e) => e.priceUsd !== o.levelUsd)) return `order ${o.id} went from ${was.sharesPerToken} shares to the token to ${o.sharesPerToken}, and its history says ${show(split)}`;
        if ([[o.levelUsd, was.levelUsd], [o.placedPriceUsd, was.placedPriceUsd]].some(([is, then]) => (by === 1 ? is !== then : Math.abs(is / (then * by) - 1) > 1e-12))) return `order ${o.id} went from $${was.levelUsd} to $${o.levelUsd}, and its shares from ${was.sharesPerToken} to ${o.sharesPerToken}`;
      }
      if (o.triggeredPriceUsd !== null && (ORDER_WAITS_ABOVE[o.kind] ? o.triggeredPriceUsd < o.levelUsd : o.triggeredPriceUsd > o.levelUsd)) return `order ${o.id} was ready at $${o.triggeredPriceUsd}, and its level is $${o.levelUsd}`;
      const link = linkBefore.get(o.id);
      if (link !== undefined && link !== null && link !== o.linkId) return `order ${o.id}: its link changed from ${link} to ${o.linkId}`;
      // A pair is the asset's own, or one buy's.
      if (o.linkId !== null) {
        if (pairs.has(o.linkId) && pairs.get(o.linkId) !== o.parentId) return `order ${o.id} is linked to an exit that is not of its own pair`;
        pairs.set(o.linkId, o.parentId);
      }
      // A buy is put away once, and for good; and only a buy that was made.
      const putAway = awayBefore.get(o.id) ?? null;
      if (putAway !== null && o.putAwayAt !== putAway) return `order ${o.id} was put away at ${putAway}, and now at ${o.putAwayAt}`;
      if ((o.putAwayAt !== null) !== ended.has(o.id)) return `order ${o.id} is put away at ${o.putAwayAt}, and its history says ${ended.has(o.id)}`;
      // Its end date is set when it is placed. An exit has none, but for one
      // that was mid-slide when its buy was over: it ends with that buy.
      const end = endBefore.get(o.id);
      const buy = o.parentId === null ? undefined : byId.get(o.parentId);
      if (o.parentId === null && end !== undefined && end !== o.expiresAt) return `order ${o.id}: its end date changed from ${end} to ${o.expiresAt}`;
      if (o.parentId !== null) {
        if (!buy || !wasMade(buy) || spotOf(buy) !== spotOf(o)) return `order ${o.id} is the exit of ${o.parentId}, which is no buy of its owner's, made here`;
        const gain = o.kind === "take-profit" ? buy.tpPct : o.kind === "stop-loss" ? buy.slPct : null;
        const tokens = buy.filledTokens ?? (buy.sizeUsd as number) / (buy.filledPriceUsd ?? buy.triggeredPriceUsd ?? buy.levelUsd);
        const near = (n: number | null, to: number) => n !== null && Math.abs(n / to - 1) < 1e-9;
        if (gain === null || !near(o.levelUsd, buy.levelUsd * (1 + gain / 100)) || !near(o.sizeTokens, tokens)) return `order ${o.id} sells ${o.sizeTokens} at ${o.levelUsd}: its buy brought in ${tokens} at ${buy.levelUsd}, to be sold at ${gain}%`;
        if (o.createdAt !== buy.closedAt) return `order ${o.id} began at ${o.createdAt}, and its buy filled at ${buy.closedAt}`;
        if (carried.has(`${buy.id} ${o.kind}`)) return `order ${buy.id} has two ${o.kind}s of its own`;
        carried.add(`${buy.id} ${o.kind}`);
        if (o.expiresAt !== null && o.expiresAt !== buy.putAwayAt) return `order ${o.id} ends at ${o.expiresAt}, and its buy was over at ${buy.putAwayAt}`;
        if (buy.putAwayAt !== null && isLive(o.status) && o.expiresAt === null) return `order ${o.id} is ${o.status}, and its buy is over`;
      }

      // When its owner last asked for something of it: as it was placed (an exit:
      // as its buy was), and then as they took it down. Never earlier, and by
      // nobody else.
      const asked = askedBefore.get(o.id);
      const down = added.some((e) => e.orderId === o.id && e.move === "cancel" && e.detail === "user");
      if (o.askedAt > w.clock.now || (asked === undefined ? buy !== undefined && o.askedAt !== buy.askedAt : down ? o.askedAt < asked : o.askedAt !== asked)) return `order ${o.id} was last asked about at ${o.askedAt}, and before that at ${asked}`;

      // When its last slide was over is written once, when that slide is let
      // go: a trade is held against it, and what its owner does by hand later
      // must stay after it. Only a new slide starts it afresh.
      const slid = added.some((e) => e.orderId === o.id && e.move === "claim");
      const over = overBefore.get(o.id) ?? null;
      if (over !== null && !slid && o.fillEndedAt !== over) return `order ${o.id}: its last slide was over at ${over}, and now at ${o.fillEndedAt}`;
      if (o.fillEndedAt !== null && (o.fillStartedAt === null || o.fillEndedAt < o.fillStartedAt || o.fillEndedAt > w.clock.now)) return `order ${o.id}: its slide of ${o.fillStartedAt} was over at ${o.fillEndedAt}`;
      if ((o.status === "open" || o.status === "triggered") && (o.fillEndedAt === null) !== (o.fillAttempts === 0)) return `order ${o.id} is ${o.status} after ${o.fillAttempts} slides, the last of them over at ${o.fillEndedAt}`;
      // A warning stands until a new slide has looked into it, or the last look of six
      // hours has found nothing.
      const lastLook = o.fillSearchedAt !== null && o.fillStartedAt !== null && o.fillSearchedAt >= o.fillStartedAt + PRIOR_SLIDE_SEARCH_MS - LAST_LOOK_BEFORE_MS;
      if (warnedBefore.get(o.id) && o.attention === null && isLive(o.status) && !slid && !lastLook) return `order ${o.id}: its warning went away by itself`;

      // A trade's name is held by a FILLED order and by no other; no two hold one.
      if ((o.status === "filled") !== (o.fillRef !== null)) return `order ${o.id} is ${o.status} and holds the trade ${o.fillRef}`;
      if (o.status === "filled" && o.filledAt === null) return `order ${o.id} is filled at no known time`;
      if (o.fillRef !== null) {
        if (trades.has(o.fillRef)) return `two orders hold the trade ${o.fillRef}`;
        trades.add(o.fillRef);
      }
      // What a browser said is kept while its slide is in flight, and as the
      // record of one that ended; an order that can be slid on carries none.
      if ((o.fillReportedRef !== null || o.fillReportedAt !== null) && !["filling", "filled", "failed"].includes(o.status)) return `order ${o.id} is ${o.status} and still told of ${o.fillReportedRef}`;
      if (o.fillReportedRef !== null && o.fillReportedAt === null) return `order ${o.id} was told a name at no known time`;
      // Filling only under a claim, a claim only while filling, a count only while waiting.
      if (o.status === "filling" && (o.fillClaimId === null || o.fillStartedAt === null)) return `order ${o.id} is filling with no claim`;
      if (o.status !== "filling" && o.fillClaimId !== null) return `order ${o.id} is ${o.status} and still holds a claim`;
      if (o.pendingSince !== null && o.status !== "open") return `order ${o.id} is ${o.status} and still counting`;
      if (o.attention !== null && o.status === "filled") return `order ${o.id} is filled and still warns`;
      if (ENDED.includes(o.status) !== (o.closedAt !== null)) return `order ${o.id} is ${o.status} with closedAt ${o.closedAt}`;
      if (!REASONS[o.status].includes(o.closeReason)) return `order ${o.id} is ${o.status} with the reason ${o.closeReason}`;

      // The counters are the history's.
      if (o.triggerCount !== (triggers.get(o.id) ?? 0)) return `order ${o.id} counts ${o.triggerCount} times ready and its history has ${triggers.get(o.id) ?? 0}`;
      if (o.fillAttempts !== (slides.get(o.id) ?? 0)) return `order ${o.id} counts ${o.fillAttempts} slides and its history has ${slides.get(o.id) ?? 0}`;
      if (o.triggerCount > MAX_TRIGGERS_PER_ORDER) return `order ${o.id} became ready ${o.triggerCount} times`;

      // A partner is cancelled only by a proved fill of the other. (In the
      // same write, or later: when its own slide ended with no trade.) A
      // buy's own exits end with the buy too, whatever it was that ended it;
      // and only they do, or end by a date for that reason. The asset's own
      // two end with any sale that left them nothing.
      const withItsBuy = buy !== undefined && buy.putAwayAt !== null && buy.putAwayAt <= (o.closedAt ?? 0);
      if (o.closeReason === "partner-filled" && o.status !== before && !withItsBuy && !all.some((p) => p.id !== o.id && p.linkId !== null && p.linkId === o.linkId && p.userId === o.userId && p.status === "filled" && (p.closedAt as number) <= (o.closedAt as number)) && !soldIts(o, all).some((p) => (p.closedAt as number) <= (o.closedAt as number))) {
        return `order ${o.id} was closed as partner-filled, no order of its link had filled, and none had sold everything`;
      }
      // ... and none of them is armed after such a sale: it would sell what its
      // owner buys next. (Mid-slide as that was written, it ends with its slide.)
      const armed = o.status === "open" || o.status === "triggered" ? soldIts(o, all).find((p) => leftNone(p) === true && !stood.has(`${o.id} ${p.id}`)) : undefined;
      if (armed) return `order ${o.id} is ${o.status}, and order ${armed.id} has sold everything since it was placed`;
      if (o.status === "expired" && (o.closeReason === "partner-filled") !== (o.parentId !== null)) return `order ${o.id} is over by its date, for the reason ${o.closeReason}`;
      if (!isLive(o.status)) continue;
      // One live take profit and one live stop to an account and an asset; and
      // the caps. Beside them stand the exits its buys carried: a fill is
      // never refused for want of room.
      if (o.parentId !== null) continue;
      const spot = spotOf(o);
      if (o.kind === "take-profit" || o.kind === "stop-loss") {
        if (exits.has(`${spot} ${o.kind}`)) return `${o.userId} has two live ${o.kind}s on one asset`;
        exits.add(`${spot} ${o.kind}`);
      }
      count(live, o.userId);
      if (o.kind === "take-profit" || o.kind === "stop-loss") continue;
      count(live, spot);
      if ((live.get(spot) as number) > ROOM) return `${o.userId} has ${live.get(spot)} limit orders on one asset`;
    }
    for (const u of users) if ((live.get(u) ?? 0) > MAX_LIVE_ORDERS_PER_USER) return `${u} has ${live.get(u)} live orders`;
    // Every live order is one this deployment's watcher will look at.
    const watched = new Set((await w.store.listLive(10_000, SCOPE)).map((o) => o.id));
    const unwatched = all.find((o) => isLive(o.status) && !watched.has(o.id));
    if (unwatched) return `order ${unwatched.id} is live and under no watcher's look`;

    statusBefore = new Map(all.map((o) => [o.id, o.status]));
    fixedBefore = new Map(all.map((o) => [o.id, fixedOf(o)]));
    sharesBefore = new Map(all.map((o) => [o.id, o]));
    linkBefore = new Map(all.map((o) => [o.id, o.linkId]));
    overBefore = new Map(all.map((o) => [o.id, o.fillEndedAt]));
    warnedBefore = new Map(all.map((o) => [o.id, o.attention !== null]));
    endBefore = new Map(all.map((o) => [o.id, o.expiresAt]));
    awayBefore = new Map(all.map((o) => [o.id, o.putAwayAt]));
    askedBefore = new Map(all.map((o) => [o.id, o.askedAt]));
    linesSeen = lines.length;
    rowsSeen = w.store.notifications.length;
    return null;
  };
}

/** A day and more of looks with nobody doing anything: no slide may outlive
 *  them, whatever its source says; and but for a stock buy on its way none
 *  outlives six hours. What is still filling, or null. */
async function outlasts(w: World, broken: () => Promise<string | null>): Promise<string | null> {
  w.switches.watching = true;
  for (let ms = 0; ms <= FILL_SETTLING_CAP_MS + 20 * MIN; ) {
    const step = ms < FILL_LONGEST_MS + 20 * MIN ? 10 * MIN : 60 * MIN;
    ms += step;
    const t = await look(w, step);
    if (t.errors) return `${t.errors} errors with no failure armed: ${t.trouble}`;
    const rule = await broken();
    if (rule) return rule;
    const long = w.store.all().find((o) => o.status === "filling" && o.assetKind !== "stock" && w.clock.now - (o.fillStartedAt as number) > FILL_LONGEST_MS);
    if (long) return `order ${long.id} is still filling ${(w.clock.now - (long.fillStartedAt as number)) / MIN} minutes after its slide`;
  }
  const still = w.store.all().find((o) => o.status === "filling");
  const over = w.store.all().find((o) => o.parentId !== null && isLive(o.status) && peek(w, o.parentId).putAwayAt !== null);
  if (over) return `order ${over.id} is ${over.status} still, and its buy is over`;
  return still ? `order ${still.id} is still filling ${(w.clock.now - (still.fillStartedAt as number)) / MIN} minutes after its slide` : null;
}

// ── one at a time ──

interface Reached {
  steps: number;
  statuses: Set<OrderStatus>;
  reasons: Set<string>;
  answers: Set<string>;
  replays: number;
  replaced: number;
  /** ... of those, limit orders that another one named, to take its place. */
  changed: number;
  partnerCancels: number;
  bells: number;
  injected: number;
  sameSlide: number;
  /** Slides accepted after a look for the trade of the pair's other half. */
  pairLooks: number;
  /** Orders that had ended and were filled after all, by a trade named late. */
  afterEnd: number;
  /** Trades that the watcher went on looking for and found. */
  foundLater: number;
  /** Fills by a trade the browser named, by one the server found, by a report
   *  that came late, and by the look before the next slide. */
  named: number;
  found: number;
  late: number;
  /** ... of those, over a later slide in flight. */
  over: number;
  before: number;
  repeats: number;
  /** Exits that began with their buy's fill, and that filled in their turn. */
  exits: number;
  exitFills: number;
  /** Buys that were over: put away by their owners, sold by one of their own
   *  exits, and by an order for the whole position; and the exits that were
   *  mid-slide then, and ended once that slide was. */
  putAway: number;
  soldByOwn: number;
  soldWhole: number;
  endedLater: number;
  /** Buys that were known only after what they brought in had been sold. */
  overAtOnce: number;
  /** The asset's own take profits and stops that ended by a sale that was not
   *  their partner's; new ones placed beside the one they named (the other one
   *  of the pair, one that a buy carried, a limit sell); and new ones that were
   *  not, for want of anything left to sell, by what those had named. */
  pairOver: number;
  besidePair: number;
  besideCarried: number;
  besideSell: number;
  toldByPair: number;
  toldByCarried: number;
  toldBySell: number;
  /** ... those that a sale of everything left standing, because of a buy that it
   *  had not taken or that was being made; and the ones of them that it ended
   *  when it was known what became of that. */
  stoodFor: number;
  askedAgain: number;
  /** Requests that came after a later wish of their owner's; and cancels of an
   *  order that had been changed. */
  olderWishes: number;
  changedFirst: number;
  /** Orders put in new shares because their stock had split, and the ones of
   *  them that were ready. */
  splits: number;
  splitReady: number;
  /** Orders that were refused for want of money, or of anything to sell; and
   *  slides that were told how many tokens are theirs. */
  unfunded: number;
  counted: number;
  besidePlan: number;
  /** Limit orders refused because a buy that had filled had the one place, and
   *  buys that gave it up because what they brought in was gone. */
  heldInTheWay: number;
  foundSold: number;
}

/** What a dropped statement can be, under any call. */
const DROPPED: readonly MemoryMethod[] = ["move", "move", "setPending", "stampChecked", "clearPending", "keepReport", "note", "listForUser", "listLive", "get", "getByKey", "place", "putAway", "putAway", "putInShares"];
/** How many shares a token of the stock comes to stand for. (The second is a
 *  dividend, when it follows the first.) */
const SPLITS = [1, 1.02, 2, 10, 0.125] as const;

/** One seeded run. Returns the first rule broken, with enough to run it again. */
async function seededRun(seed: number, steps: number, reached: Reached): Promise<string | null> {
  const rand = prng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const chance = (p: number) => rand() < p;
  const w = world();
  // Half the runs meet a source that answers a search with any trade at all,
  // never asking whether its size is taken.
  w.proofs.deaf = chance(0.5);
  const users = ["ann", "bob"];
  const assets = [MEME, RH, STOCK];
  const price = new Map<string, number>(assets.map((a) => [assetKey(a), 100]));
  const away = new Set<string>();
  const stood = new Set<string>();
  const over = new Set<string>();
  const broken = rulesOf(w, users, away, stood, over);
  /** How long ago what is sent now was asked for, or nothing said of it. (Drawn
   *  apart, for the same reason as below.) */
  const heldUp = prng(seed ^ 0x2c9f1);
  const since = (): number | null => (heldUp() < 0.7 ? null : w.clock.now - [1, 5, 40, 150, 700][Math.floor(heldUp() * 5)] * SEC);
  /** The last claim each order's owner was handed. */
  const claimOf = new Map<string, string>();
  /** Which wallet an order is for, and which one its slide is made from: that
   *  one mostly, or the account's other one, or nothing said of it. (Drawn apart,
   *  so that the rest of a run is what it was.) */
  const purse = prng(seed ^ 0x3a11e7);
  const from = (o: OrderRecord | null): string | undefined => {
    const [one, two] = walletsOn(o ?? MEME);
    const its = o?.wallet ?? one;
    return ([its, its, its, its === one ? two : one, undefined] as const)[Math.floor(purse() * 5)];
  };
  /** Whether the stock splits, and into what. (Drawn apart as well.) */
  const apart = prng(seed ^ 0x5b117);
  /** What there is to spend and to sell, drawn afresh for each call that asks.
   *  (Apart too.) Plenty mostly. */
  const money = prng(seed ^ 0x77a31);
  const oneOf = <T>(xs: readonly T[]): T => xs[Math.floor(money() * xs.length)];
  const fillPurse = () => {
    w.purse.usd = money() < 0.85 ? 1_000_000 : oneOf([0, 24.4, 24.6, 40, 80]);
    w.purse.keep = money() < 0.5 ? 0 : 2;
    w.purse.down = money() < 0.03;
    w.purse.tokens.clear();
    for (const a of [MEME, RH]) if (money() < 0.4) w.purse.tokens.set(assetKey(a), oneOf([0, 0.28, 0.281, 0.56, 1, 3, 100]));
  };
  const refs: string[] = [];
  const sentKeys: { userId: string; sent: Record<string, unknown>; id: string }[] = [];
  let made = 0;

  const freshTx = (a: OrderAsset) => {
    made += 1;
    return a.chain === "solana" ? sig(seed * 1000 + made) : hash(seed * 1000 + made);
  };
  const anyOrder = () => {
    const all = w.store.all();
    return all.length ? pick(all) : null;
  };
  const anyWith = (statuses: OrderStatus[]) => {
    const some = w.store.all().filter((o) => statuses.includes(o.status));
    return some.length ? pick(some) : null;
  };
  /** What a source may say of a trade somebody named. Some it proves under
   *  another name than it was asked by, as it does a stock buy. */
  const recordOf = new Map<string, string>();
  const verdict = (ref: string): EvidenceResult => {
    const says = rand();
    // (How much it was, for what comes of the fill: a named trade is taken
    // whatever its size.)
    const size = pick([null, null, boughtFor(20, 0.3), soldTokens(7, 100), soldTokens(0.2, 40), soldTokens(6.8, 97, null, 0), soldTokens(0.2, 60, null, null)]);
    // Made a while before it is told, now and then: long enough for a sale of
    // everything to be known first. And out of either of two wallets.
    const at = w.clock.now - pick([0, 0, 0, 30 * SEC, 4 * MIN]);
    const which = pick([undefined, 0, 0, 0, 1] as const);
    const wallet = which === undefined ? undefined : walletsOn({ chain: ref.startsWith("tx:") ? "robinhood" : "solana" })[which];
    if (says < 0.35) return proved(ref, at, size, undefined, wallet);
    if (says < 0.5) {
      const own = recordOf.get(ref) ?? `intent:record-${seed}-${recordOf.size}`;
      recordOf.set(ref, own);
      return proved(own, at, size, [own, ref], wallet);
    }
    if (says < 0.6) return { state: "rejected", why: "the trade failed" };
    if (says < 0.65) return { state: "rejected", why: "by a wallet that is not on this account", traded: true };
    return says < 0.83 ? NOT_FOUND : SOURCE_DOWN;
  };

  /** Steps left before what was turned off comes back on. */
  const off = { placing: 0, watching: 0, source: 0 };
  /** An order to act on, and who acts: its owner most of the time, the other account the rest. */
  const target = (prefer: OrderStatus[], lean: number): { o: OrderRecord | null; id: string; actor: string } => {
    const o = chance(lean) ? (anyWith(prefer) ?? anyOrder()) : anyOrder();
    if (!o || chance(0.05)) return { o: null, id: "ord_0000", actor: pick(users) };
    return { o, id: o.id, actor: chance(0.8) ? o.userId : pick(users) };
  };
  const notTheirs = (o: OrderRecord | null, actor: string) => (o && o.userId !== actor ? " (not theirs)" : "");
  const countFills = (o: OrderRecord | null, where: "late" | "before" | null) => {
    const now = o ? peek(w, o.id) : null;
    if (!o || !now || o.status === "filled" || now.status !== "filled") return;
    if (where) reached[where] += 1;
    if (w.proofs.confirmed.some((c) => c.orderId === o.id && c.ref === now.fillRef && c.how === "check")) reached.named += 1;
    else reached.found += 1;
  };

  /** The buys that a placement here may find to have been sold by hand. */
  const maybeSold = (o: OrderRecord) =>
    wasMade(o) && o.putAwayAt === null && w.clock.now - (o.closedAt as number) >= SOLD_BY_HAND_AFTER_MS && crumb(w.inWallet(o, o.filledWallet ?? o.fillWallet ?? o.wallet), o.filledTokens ?? (o.sizeUsd as number) / (o.filledPriceUsd ?? o.triggeredPriceUsd ?? o.levelUsd));
  const isLimit = (kind: OrderKind) => kind === "limit-buy" || kind === "limit-sell";
  // Most runs begin with a few buys that have filled, so that what comes of a
  // held one (its exits reached, slid on, sold, put away) is met often.
  for (let buys = pick([0, 1, 2, 4]); buys > 0; buys -= 1) {
    const { buy } = await boughtWith(w, pick(users), pick([MEME, RH]), { tpPct: pick([5, 50]), slPct: pick([-5, -20, null]) }, pick([null, boughtFor(25, 0.28)]));
    const rule = await broken();
    if (rule) return `seed ${seed}, before its first step: order ${buy.id} filled: ${rule}`;
  }
  // Some begin with a take profit and a stop that are ready at once.
  if (chance(0.5)) await bothReady(w);
  // Some begin with a buy whose trade its chain cannot show yet, and a sale of
  // everything made after it that is known already. The first is shown in time.
  let unshown: { ref: string; answer: EvidenceResult } | null = null;
  if (chance(0.5)) {
    const [who, a] = [pick(users), pick([MEME, RH])];
    w.market.live(a, 100);
    const all = (await place(w, who, a, "limit-sell", 130, { sizePct: 100 })).order.id;
    const id = await ready(w, who, a, "limit-buy", 90, { tpPct: 50, slPct: -20 });
    const slide = await slideOn(w, who, id);
    const made = aTrade(a);
    unshown = { ref: made.ref, answer: proved(made.ref, w.clock.now, boughtFor(25, 0.28)) };
    refs.push(made.ref);
    claimOf.set(id, slide.claimId);
    w.proofs.ofRef.set(made.ref, NOT_FOUND);
    // (The sale's slide began before that browser said that a trade was out: a
    // sale waits for one it is known to be beside.)
    await reach(w, a, all, 131);
    const sale = await slideOn(w, who, all);
    value(await sent(w, who, slide, made.txId), "the report");
    w.advance(SEC);
    await landsOn(w, a, sale, soldTokens(3, 100));
    const rule = await broken();
    if (rule) return `seed ${seed}, before its first step: everything was sold: ${rule}`;
  }
  // And some with a sale of everything out of one wallet, a buy being held in the
  // other: the asset's own stop is for that. (Drawn apart as well.)
  const early = prng(seed ^ 0x51a7e);
  /** Is a buy of theirs that carries its own on its way there? A sale waits. */
  const onItsWay = (who: string, a: OrderAsset) => w.store.all().some((o) => o.userId === who && assetKey(o) === assetKey(a) && o.kind === "limit-buy" && o.status === "filling" && o.fillReportedAt !== null);
  if (early() < 0.5) {
    const [who, drawn] = [users[Math.floor(early() * users.length)], early() < 0.5 ? MEME : RH];
    const a = onItsWay(who, drawn) ? (drawn === MEME ? RH : MEME) : drawn;
    await boughtWith(w, who, a, { tpPct: 50, slPct: null }, boughtFor(25, 0.28), walletsOn(a)[1]);
    w.market.live(a, 100);
    const own = (await place(w, who, a, "stop-loss", 20)).order.id;
    const all = await ready(w, who, a, "limit-sell", 130, { sizePct: 100 });
    await fills(w, who, a, all, soldTokens(3, 100), walletsOn(a)[0]);
    const rule = await broken();
    if (rule) return `seed ${seed}, before its first step: one wallet was sold out: ${rule}`;
    if (peek(w, own).status !== "open") return `seed ${seed}, before its first step: one wallet was sold out, and the stop for the other is ${peek(w, own).status}`;
  }
  // And some with a sale of everything as a buy is being made: the stop is asked
  // about again when it is known what became of that.
  if (early() < 0.5) {
    const [who, drawn] = [users[Math.floor(early() * users.length)], early() < 0.5 ? MEME : RH];
    const a = onItsWay(who, drawn) ? (drawn === MEME ? RH : MEME) : drawn;
    w.market.live(a, 100);
    const own = (await place(w, who, a, "stop-loss", 20)).order.id;
    const all = (await place(w, who, a, "limit-sell", 130, { sizePct: 100 })).order.id;
    const s = await sliding(w, who, a, "limit-buy", 90, { tpPct: 50, slPct: null });
    claimOf.set(s.id, s.claimId);
    await reach(w, a, all, 131);
    await fills(w, who, a, all, soldTokens(3, 100), walletsOn(a)[0]);
    const rule = await broken();
    if (rule) return `seed ${seed}, before its first step: everything was sold as a buy was being made: ${rule}`;
    if (peek(w, own).status !== "open") return `seed ${seed}, before its first step: everything was sold as a buy was being made, and the stop is ${peek(w, own).status}`;
  }
  for (const a of assets) w.market.live(a, 100);

  // Two things that chance alone brings too seldom are helped along: a slide on
  // an order just as the trade of its last one has turned up, and a buy that is
  // put away while one of its exits is mid-slide.
  let turnedUp: string | null = null;
  for (let step = 0; step < steps; step += 1) {
    for (const which of ["placing", "watching"] as const) {
      if (off[which] > 0 && (off[which] -= 1) === 0) w.switches[which] = true;
    }
    if (off.source > 0 && (off.source -= 1) === 0) w.proofs.down = false;
    if (unshown && chance(0.05)) {
      w.proofs.ofRef.set(unshown.ref, unshown.answer);
      unshown = null;
    }
    const before = w.store.all();
    const linesBefore = w.store.events.length;
    let what = "";
    /** Whose call this step was; null for the watcher's, or for none. */
    let actor: string | null = null;
    let quiet = false;
    let pausedLook = false;
    let nothingReported = false;
    const at = `seed ${seed} step ${step}`;
    const found = turnedUp === null ? null : peek(w, turnedUp);
    turnedUp = null;
    const exitFlies = before.some((e) => e.status === "filling" && e.parentId !== null && peek(w, e.parentId).putAwayAt === null);
    const roll = found !== null ? 70 : exitFlies && apart() < 0.04 ? 62.5 : rand() * 100;
    // Now and then the store drops one statement of the call this step makes.
    const injected = roll >= 24 && roll < 91 && chance(0.05);
    if (injected) {
      reached.injected += 1;
      w.store.failNext(pick(DROPPED));
    }
    try {
      if (roll < 14) {
        // The price moves: a step, or straight onto (or just past) a live order's level.
        const a = pick(assets);
        const k = assetKey(a);
        const on = w.store.all().filter((o) => isLive(o.status) && assetKey(o) === k);
        let p = (price.get(k) as number) * pick([0.9, 0.97, 0.995, 1, 1.005, 1.03, 1.1]);
        if (on.length && chance(0.5)) {
          const o = pick(on);
          p = chance(0.5) ? o.levelUsd : o.levelUsd * (ORDER_WAITS_ABOVE[o.kind] ? pick([1.002, 1.02, 0.985]) : pick([0.998, 0.98, 1.015]));
        }
        p = Math.min(Math.max(p, 0.5), 5_000);
        what = `the price of ${a.chain} moves to ${p}`;
        if (a === STOCK && apart() < 0.25) {
          // Other shares for each old one: a token's price stays, a share's
          // does not. Not every server has heard of it, and not every time
          // does the token answer.
          const any = () => SPLITS[Math.floor(apart() * SPLITS.length)];
          const [was, stands] = [w.market.shares.get(k) ?? 1, any()];
          const is = apart() < 0.6 ? stands : any();
          w.market.word.set(k, apart() < 0.8 ? stands : null);
          w.market.shares.set(k, is);
          p = ((price.get(k) as number) * was) / is;
          what = `the stock of ${a.chain} stands for ${stands} shares to the token (${w.market.word.get(k) === null ? "which it does not say" : "it says"}); the server counts ${is}, and tells ${p}`;
        }
        price.set(k, p);
        w.market.live(a, p);
        quiet = true;
      } else if (roll < 24) {
        const ms = pick([SEC, 5 * SEC, CONFIRM_AFTER_MS, SWEEP_EVERY_MS, SWEEP_EVERY_MS, SWEEP_EVERY_MS, SWEEP_EVERY_MS, 30 * SEC, 30 * SEC, 2 * MIN, FILL_CLAIM_TTL_MS + 1, SILENT.launch + 1, FILL_EVIDENCE_WINDOW_MS.stock + 1, FILL_UNKNOWN_CAP_MS + 1]);
        w.advance(ms);
        what = `${ms / SEC}s pass`;
        quiet = true;
      } else if (roll < 44) {
        // One look, or two a pace apart (what it takes for a level to be confirmed).
        const looks = roll < 38 ? 1 : 2;
        what = looks === 1 ? "the watcher looks" : "the watcher looks twice, a pace apart";
        pausedLook = !w.switches.watching;
        for (let i = 0; i < looks; i += 1) {
          if (looks === 2) w.advance(SWEEP_EVERY_MS);
          const t = await w.svc.sweep();
          if (!injected && t.errors) return `${at}: ${what}: ${t.errors} errors with no failure armed: ${t.trouble}`;
          if ((t.errors > 0) !== (t.trouble !== null)) return `${at}: ${what}: ${t.errors} errors, and it says ${t.trouble}`;
          if (t.paused !== pausedLook) return `${at}: ${what}: paused is ${t.paused}`;
          if (t.paused && (t.priced || t.blind || t.triggered || t.rearmed || t.expired || t.assets)) return `${at}: ${what}: a paused look judged something: ${show(t)}`;
          // Nothing is waited for past the longest, once its turn to be looked at has come.
          const over = w.store.all().find((o) => {
            const then = before.find((x) => x.id === o.id)?.lastCheckedAt ?? 0;
            return o.status === "filling" && w.clock.now - (o.fillStartedAt as number) > FILL_LONGEST_MS && w.clock.now - then >= FILL_DISCOVER_EVERY_MS;
          });
          if (over && !injected && t.deferred === 0) return `${at}: ${what}: order ${over.id} is still filling six hours after its slide`;
        }
      } else if (roll < 49) {
        actor = pick(users);
        const a = pick(assets);
        const lists = chance(0.3);
        what = lists ? `${actor}'s page asks for its orders on ${a.chain}` : `${actor}'s page asks for a look at ${a.chain}`;
        pausedLook = !w.switches.watching;
        const r = lists ? await w.svc.list(actor, { asset: a }) : await w.svc.check(actor, a);
        if (!r.ok) return `${at}: ${what}: refused ${r.refusal.code}`;
        // What stands there: every order that can still act, and every buy
        // that is held, as each is now. (A list has the ended ones as well.)
        const theirs = w.store.all().filter((o) => o.userId === actor && o.chain === a.chain && o.address === a.address);
        const stands = theirs.filter((o) => isLive(o.status) || (wasMade(o) && o.putAwayAt === null));
        const answered = new Map(r.value.map((v) => [v.id, v]));
        if (answered.size !== r.value.length) return `${at}: ${what}: the answer held an order twice`;
        if (r.value.some((v) => !(lists ? theirs : stands).some((o) => o.id === v.id))) return `${at}: ${what}: the answer held an order that does not stand there`;
        const amiss = stands.find((o) => !eq(answered.get(o.id), toView(o)));
        if (amiss) return `${at}: ${what}: order ${amiss.id}, ${amiss.status}, was answered as ${show(answered.get(amiss.id))}`;
      } else if (roll < 62) {
        actor = pick(users);
        const a = pick(assets);
        const p = price.get(assetKey(a)) as number;
        // (Now and then the very kind that is mid-fill there: it cannot be replaced.)
        const flying = w.store.all().find((o) => o.userId === actor && o.status === "filling" && o.parentId === null && (o.kind === "take-profit" || o.kind === "stop-loss") && assetKey(o) === assetKey(a));
        const kind = flying && chance(0.5) ? flying.kind : a === STOCK && chance(0.8) ? "limit-buy" : pick(ORDER_KINDS);
        const side = pick(["right", "right", "right", "right", "wrong", "at"]);
        const by = pick([0.002, 0.004, 0.01, 0.03, 0.1]);
        const level = side === "at" ? p : side === "right" ? levelFor(kind, p, by) : levelFor(kind, p, -by);
        // Sometimes a key that has placed an order before: the same order
        // again, or the key put on another one.
        const again = sentKeys.length && chance(0.2) ? pick(sentKeys) : null;
        const changed = again !== null && chance(0.3);
        const carries = chance(kind !== "limit-buy" ? 0.02 : a === STOCK ? 0.1 : 0.75) ? { tpPct: pick([null, 1, 5, 50]), slPct: pick([-1, -5, -20, null]) } : {};
        // Some take the place of another: mostly one that it can take.
        const alike = before.filter((o) => o.userId === actor && mayName(kind, o) && assetKey(o) === assetKey(a));
        const among = alike.length > 0 && apart() < 0.85 ? (apart() < 0.7 && alike.some((o) => isLive(o.status)) ? alike.filter((o) => isLive(o.status)) : alike) : before;
        const named = again === null && among.length > 0 && apart() < 0.4 ? among[Math.floor(apart() * among.length)] : null;
        const fresh = body(a, kind, level, { ...(a !== STOCK && purse() < 0.2 ? { wallet: walletsOn(a)[1] } : {}), ...carries, ...(kind === "limit-sell" && apart() < 0.3 ? { sizePct: 100 } : {}), ...(chance(0.15) ? { expiresAt: w.clock.now + pick([2 * MIN, 10 * MIN, 30 * MIN]) } : {}), ...(named ? { replaces: named.id } : {}) });
        const wished = since();
        if (wished !== null) fresh.askedAt = wished;
        fillPurse();
        // Sigma's own figure, one, or a raised one.
        w.room.limits = oneOf([null, 2, ROOM]);
        // Now and then a buy that is held there turns out to be in its wallet no
        // more, and keeps the only place.
        if (isLimit(kind) && before.some((o) => o.userId === actor && wasMade(o) && o.putAwayAt === null && assetKey(o) === assetKey(a)) && money() < 0.4) {
          w.room.limits = null;
          w.purse.tokens.set(assetKey(a), 0);
        }
        const most = w.room.limits ?? MAX_LIMIT_ORDERS_PER_ASSET;
        const other = () => (chance(0.5) ? { levelUsd: Number(again?.sent.levelUsd) * 1.07 } : { slPct: again?.sent.slPct === -33 ? -34 : -33 });
        const sent = !again ? fresh : changed ? { ...again.sent, ...other() } : again.sent;
        what = `${actor} places a ${String(sent.kind)} at ${String(sent.levelUsd)} on ${(sent.asset as OrderAsset).chain}${again ? ` with ${again.userId}'s old key${changed ? ", on another order" : ""}` : ""}${named ? ` in the place of ${named.id}, ${named.status}` : ""}`;
        const gone = before.filter((o) => o.userId === actor && maybeSold(o)).map((o) => o.id);
        const r = await w.svc.place(actor, sent);
        reached.answers.add(`place ${codeOf(r)}`);
        // A held buy whose tokens are gone gives its place up: that is no
        // owner's word, and no sale that anybody proved.
        for (const id of gone) {
          if (peek(w, id).putAwayAt === null || away.has(id)) continue;
          if (!isLimit(sent.kind as OrderKind)) return `${at}: ${what}: put ${id} away, for a ${String(sent.kind)}`;
          away.add(id);
          reached.foundSold += 1;
        }
        const older = wishAmiss({ userId: actor, asset: sent.asset as OrderAsset, kind: sent.kind as OrderKind, askedAt: Number(sent.askedAt ?? w.clock.now) }, before.find((o) => o.id === sent.replaces) ?? null, r, before, w.store.all());
        if (older) return `${at}: ${what}: ${older}`;
        if (codeOf(r) === "CHANGED_SINCE") reached.olderWishes += 1;
        if (named) {
          const amiss = changeAmiss(named, peek(w, named.id), { userId: actor, asset: a, kind }, r, true, before, w.store.all());
          if (amiss) return `${at}: ${what}: ${amiss}`;
          if (r.ok && r.value.replacedId === named.id && (kind === "limit-buy" || kind === "limit-sell")) reached.changed += 1;
          const sort = named.kind === "limit-sell" ? "Sell" : named.parentId !== null ? "Carried" : "Pair";
          if (r.ok && !r.value.replayed && ofPair(kind) && (named.kind !== kind || named.parentId !== null)) reached[`beside${sort}`] += 1;
          if (!r.ok && r.refusal.code === "ALREADY_FILLED" && ofPair(kind) && (named.status !== "filled" || named.kind === "limit-sell")) reached[`toldBy${sort}`] += 1;
        }
        if (!r.ok && !injected) {
          const code = r.refusal.code;
          const asked = readBack(sent, actor);
          if (code === "TOO_MANY_ON_ASSET") {
            const theirs = w.store.all().filter((o) => spotOf(o) === spotOf(asked) && isLimit(o.kind));
            const lives = theirs.filter((o) => isLive(o.status)).length;
            const held = theirs.filter((o) => wasMade(o) && o.putAwayAt === null).length;
            if (!isLimit(asked.kind) || lives + held < most) return `${at}: ${what}: told of too many, with ${lives} live and ${held} held where there is room for ${most}`;
            if ((r.refusal.message === BUY_IS_OPEN) !== lives < most) return `${at}: ${what}: with ${lives} live and ${held} held it was told "${r.refusal.message}"`;
            if (lives < most) reached.heldInTheWay += 1;
          }
          if (MONEY_CODES.includes(code)) {
            // (Less the one whose place it takes. One that a take profit or a stop
            // only names stands on.)
            const itsPlace = (o: OrderRecord) => (isLimit(asked.kind) ? o.id === sent.replaces : o.kind === asked.kind && o.parentId === null && spotOf(o) === spotOf(asked));
            const due = moneyDue(w, asked, before.filter((o) => o.id !== asked.id && !itsPlace(o)));
            if (due !== code) return `${at}: ${what}: told ${code} "${r.refusal.message}", and it was due ${due}, with $${w.purse.usd} (${w.purse.keep} of it kept) and ${w.inWallet(asked, asked.wallet)} tokens there`;
            if (w.store.all().length !== before.length) return `${at}: ${what}: told ${code}, and something was kept`;
            reached.unfunded += 1;
          }
        }
        if (again && again.userId === actor) {
          // (Once its stock has split its level is elsewhere, and another one is
          // not told from it. Nor is its own, back within a dividend of where
          // it was by a second split: that is refused.)
          const splits = w.store.events.filter((e) => e.orderId === again.id && e.type === "split").length;
          if (changed && codeOf(r) !== "INVALID_KEY" && !(splits > 0 && sent.levelUsd !== again.sent.levelUsd)) return `${at}: ${what}: answered ${codeOf(r)}`;
          if (!changed && splits < 2 && !(r.ok && r.value.replayed)) return `${at}: ${what}: not answered with the order it placed: ${codeOf(r)}`;
        }
        if (r.ok) {
          if (r.value.replayed) reached.replays += 1;
          else sentKeys.push({ userId: actor, sent, id: r.value.order.id });
          if (r.value.replacedId) reached.replaced += 1;
          const kept = w.store.all().find((o) => o.id === r.value.order.id);
          if (!kept || kept.userId !== actor) return `${at}: ${what}: answered with an order that is not ${actor}'s`;
          // The limit orders there, and the buys of them that have filled and
          // are not sold yet: as many as there is room for. (Not one that takes
          // another's place.)
          const theirs = w.store.all().filter((o) => spotOf(o) === spotOf(kept) && isLimit(o.kind));
          const here = theirs.filter((o) => isLive(o.status) || (wasMade(o) && o.putAwayAt === null)).length;
          if (!r.value.replayed && isLimit(kept.kind) && r.value.replacedId === null && here > most) return `${at}: ${what}: taken as the ${here}th limit order on one asset, where there is room for ${most}`;
          const short = r.value.replayed ? null : moneyDue(w, kept, w.store.all());
          if (short !== null) return `${at}: ${what}: taken, and it was due ${short}, with $${w.purse.usd} (${w.purse.keep} of it kept) and ${w.inWallet(kept, kept.wallet)} tokens there`;
          if (!r.value.replayed && !(w.switches.placing && w.switches.watching)) return `${at}: ${what}: placed with placing ${w.switches.placing}, watching ${w.switches.watching}`;
        }
      } else if (roll < 63.5) {
        // A buy is put away: a held one mostly, by its owner mostly; and one
        // of whose exits is mid-slide, more often than chance would have it.
        const held = w.store.all().filter((o) => wasMade(o) && o.putAwayAt === null);
        const sliding = held.filter((b) => w.store.all().some((e) => e.parentId === b.id && e.status === "filling"));
        const o = sliding.length && chance(0.5) ? pick(sliding) : held.length && chance(0.75) ? pick(held) : anyOrder();
        const id = o && !chance(0.05) ? o.id : "ord_0000";
        actor = o && chance(0.8) ? o.userId : pick(users);
        what = `${actor} puts ${id} away${notTheirs(o, actor)}`;
        const theirs = o !== null && o.id === id && o.userId === actor;
        if (theirs) away.add(id);
        const r = await w.svc.putAway(actor, id);
        reached.answers.add(`put away ${codeOf(r)}`);
        const due = !theirs ? "NOT_FOUND" : wasMade(o) ? "ok" : "NOT_HELD";
        if (codeOf(r) !== due) return `${at}: ${what}: answered ${codeOf(r)}, not ${due}`;
        if (r.ok && (r.value.held || peek(w, id).putAwayAt === null)) return `${at}: ${what}: answered, and it is held still`;
        if ((due !== "ok" || o?.putAwayAt !== null) && !eq(w.store.all(), before)) return `${at}: ${what}: answered ${due}, and an order was changed`;
      } else if (roll < 68) {
        const t = target(["open", "triggered", "filling"], 0.7);
        actor = t.actor;
        what = `${actor} cancels ${t.id}${notTheirs(t.o, actor)}`;
        const tapped = since();
        const r = await w.svc.cancel(actor, t.id, tapped);
        reached.answers.add(`cancel ${codeOf(r)}`);
        if (t.o && t.o.userId === actor && t.o.status === "cancelled") {
          const instead = inItsPlace(w, t.o);
          if (instead !== "unclear") {
            const older = instead !== null && instead.askedAt <= (tapped ?? w.clock.now);
            const due = !older ? "ok" : isLive(instead.status) ? "CHANGED_SINCE" : instead.status === "filled" ? "ALREADY_FILLED" : "ok";
            if (codeOf(r) !== due) return `${at}: ${what}, which was ${t.o.closeReason}: answered ${codeOf(r)}, not ${due}`;
            if (due !== "ok") reached.changedFirst += 1;
          }
        }
        if (t.o && t.o.userId !== actor && codeOf(r) !== "NOT_FOUND") return `${at}: ${what}: answered ${codeOf(r)}`;
        if (r.ok && t.o && t.o.status === "filling") return `${at}: ${what}: a fill in flight was cancelled`;
      } else if (roll < 78) {
        // A slide: on a ready order mostly; sometimes on one already mid-fill.
        const t = found !== null ? { o: found, id: found.id, actor: found.userId } : chance(0.25) ? target(["filling"], 1) : target(["triggered"], 0.8);
        actor = t.actor;
        // Some slides bring the browser's own token; and some are the SAME
        // slide asked for again under it (its first answer was lost).
        const held = claimOf.get(t.id);
        const again = t.o !== null && t.o.status === "filling" && t.o.fillClaimId === held && held !== undefined && held.length >= 16 && chance(0.6);
        const token = again ? (held as string) : chance(0.45) ? `browser-slide-token-${seed}-${(made += 1)}` : null;
        what = `${actor} ${again ? "asks again for the slide on" : "slides on"} ${t.id}${token ? " with a token of the browser's own" : ""}${notTheirs(t.o, actor)}`;
        const asked = w.proofs.asked.length;
        fillPurse();
        const wallet = from(t.o);
        const r = await w.svc.beginFill(actor, t.id, token || wallet ? { ...(token ? { claimId: token } : {}), ...(wallet ? { wallet } : {}) } : undefined);
        reached.answers.add(`slide ${codeOf(r)}`);
        // An order trades from the wallet it is for, and from no other. A buy's
        // own exit is for the wallet that bought: the one its proof names, or the
        // one its slide said, or the one it was placed for.
        const itsBuy = t.o !== null && t.o.parentId !== null ? peek(w, t.o.parentId) : null;
        const is = itsBuy ? (itsBuy.filledWallet ?? itsBuy.fillWallet ?? itsBuy.wallet) : (t.o?.wallet ?? null);
        const wrong = wallet !== undefined && is !== null && is !== wallet;
        if (codeOf(r) === "OTHER_WALLET" && !wrong) return `${at}: ${what}: told of another wallet than ${is}, from ${wallet}`;
        if (r.ok && !again && (wrong || peek(w, t.id).fillWallet !== (wallet ?? is))) return `${at}: ${what}: from ${wallet}, for ${is}, and kept as ${peek(w, t.id).fillWallet}`;
        // What else stood there as this slide was asked for, in the same wallet.
        const own = t.o !== null && ORDER_SIDE[t.o.kind] === "sell" && t.o.parentId === null;
        const pays = wallet ?? is;
        const stood = (these: readonly OrderRecord[]) =>
          !own ? [] : these.filter((b) => b.id !== t.id && isLive(b.status) && spotOf(b) === spotOf(t.o as OrderRecord) && (b.wallet === null || pays === null || b.wallet === pays));
        const counts = stood(before).some(planned);
        const aside = own ? forOwnExits(w.store.all(), t.o as OrderRecord, pays) : 0;
        // Sigma cannot do without a count where some is set aside, or may be any moment.
        const must = aside > 0 || stood(w.store.all()).some((b) => b.status === "filling" && planned(b));
        if (r.ok) claimOf.set(t.id, r.value.claimId);
        // (With placing switched off every slide is told so, whoever asks and of whatever order.)
        if (t.o && t.o.userId !== actor && codeOf(r) !== "NOT_FOUND" && codeOf(r) !== "ORDERS_DISABLED") return `${at}: ${what}: answered ${codeOf(r)}`;
        if (r.ok && token && r.value.claimId !== token) return `${at}: ${what}: claimed under ${r.value.claimId}`;
        if (r.ok && t.o) {
          // What a buy's own exit sells: what the buy brought in, in tokens.
          // What any other sell does, beside a buy that carries its own, or the
          // exits of one, in that wallet: its size of the REST, counted out in
          // tokens as well.
          const { plan } = r.value;
          const now = peek(w, t.id);
          const tokens = t.o.sizeTokens ?? now.fillTokens;
          if (tokens !== null ? plan.side !== "sell" || !eq(plan.sizing, { tokens }) : "tokens" in plan.sizing) return `${at}: ${what}: to sell ${tokens} tokens, it was handed ${show(plan)}`;
          if (!again) {
            const rest = w.inWallet(t.o, pays) - aside;
            const due = !counts || w.purse.down ? null : t.o.sizeUsd !== null ? Math.min(rest, t.o.sizeUsd / plan.priceUsd) : (rest * (t.o.sizePct ?? 100)) / 100;
            const same = due === null || now.fillTokens === null ? due === now.fillTokens : due > 0 && Math.abs(now.fillTokens / due - 1) < 1e-9;
            if (!same) return `${at}: ${what}: with ${w.inWallet(t.o, pays)} tokens in its wallet and ${aside} of them for buys' own exits, it was to sell ${now.fillTokens}, not ${due}`;
            if (counts && w.purse.down && must) return `${at}: ${what}: accepted beside another plan, with a wallet that nobody could read`;
            if (due !== null) reached.counted += 1;
            // Never beside a trade that is out and that nobody can count yet; and
            // one whose browser has said nothing was looked for.
            for (const b of counts ? stood(before) : []) {
              const is = peek(w, b.id);
              if (b.status !== "filling" || is.status !== "filling") continue;
              const waits = w.clock.now - Math.max(b.fillStartedAt as number, b.fillReportedAt ?? 0) <= PRIOR_SLIDE_WAIT_MS;
              const told = w.proofs.asked.slice(asked).filter((q) => q.order.id === b.id);
              if (!planned(b) ? waits : b.fillReportedAt !== null && waits) return `${at}: ${what}: accepted while the trade of order ${b.id}, a ${b.kind}, was not proved yet`;
              if (planned(b) && told.length === 0) return `${at}: ${what}: accepted beside the slide on order ${b.id}, and nobody looked for that one's trade`;
              const last = told[told.length - 1]?.answer;
              if (planned(b) && waits && last?.state === "unavailable" && last.maybe) return `${at}: ${what}: accepted beside the slide on order ${b.id}, whose trade is there and cannot be told`;
              if (planned(b)) reached.besidePlan += 1;
            }
          }
        }
        if (!r.ok && !injected && MONEY_CODES.includes(r.refusal.code)) {
          const o = t.o as OrderRecord;
          const none = crumb(w.inWallet(o, pays) - aside, w.inWallet(o, pays)) || w.inWallet(o, pays) <= aside;
          const due = !counts ? null : w.purse.down ? (must ? "BALANCE_UNAVAILABLE" : null) : none ? "NOTHING_TO_SELL" : null;
          if (due !== r.refusal.code) return `${at}: ${what}: told ${r.refusal.code}, and it was due ${due}`;
          if (due === "NOTHING_TO_SELL" && (r.refusal.message === FUNDS_COPY.allPlanned) !== aside > 0) return `${at}: ${what}: with ${aside} set aside it was told "${r.refusal.message}"`;
          reached.unfunded += 1;
        }
        if (again && t.o && t.o.userId === actor && w.switches.placing) {
          // The same slide: the same claim, and nothing written.
          if (!r.ok || r.value.claimId !== held) return `${at}: ${what}: answered ${codeOf(r)}, not the slide it already made`;
          if (!eq(w.store.all(), before)) return `${at}: ${what}: asking again changed the order`;
          reached.sameSlide += 1;
        } else if (r.ok) {
          if (!t.o || t.o.status !== "triggered" || !w.switches.placing) return `${at}: ${what}: accepted on an order that was ${t.o?.status}, placing ${w.switches.placing}`;
          // A new slide starts from a clean sheet, at the moment it is accepted.
          const o = peek(w, t.id);
          if (o.fillStartedAt !== w.clock.now || o.fillEndedAt !== null || o.fillReportedAt !== null || o.fillReportedRef !== null || o.fillAttempts !== t.o.fillAttempts + 1) return `${at}: ${what}: the slide began with something of the last one's`;
          // But for a warning about the last one. The look before this slide
          // settles it with "there is no such trade", and makes one where it
          // saw a trade that could be the last slide's; a look that could not
          // be made leaves it as it was. (Many hours on nobody looks.) What stands
          // is about a slide before the last from now on, and no look settles that.
          const answer = w.proofs.asked.slice(asked).filter((q) => q.how === "discover" && q.order.id === t.id).pop()?.answer ?? null;
          if (answer === null && w.clock.now - (t.o.fillStartedAt ?? w.clock.now) <= PRIOR_SLIDE_SEARCH_MS && t.o.fillAttempts > 0) return `${at}: ${what}: accepted without a look for the last slide's trade`;
          // (A source that does not ask whose a trade is may have named one that the service then threw out.)
          if (answer?.state !== "confirmed") {
            const saw = answer !== null && (answer.state === "unavailable" ? answer.maybe === true : answer.state === "rejected" && answer.traded === true);
            const stands = saw || (t.o.attention !== null && (answer === null || answer.state === "unavailable" || t.o.attention === "earlier-attempt"));
            const warned = stands ? "earlier-attempt" : null;
            if (o.attention !== warned) return `${at}: ${what}: the slide began with the warning ${o.attention}, not ${warned}: the last one's was ${t.o.attention}, and the look before this one answered ${show(answer)}`;
          }
          // Never on top of a trade that is there and cannot be judged yet: a
          // buy for as long as there is anything to search, a sell for less.
          const met = w.proofs.ofOrder.get(t.id);
          const waits = ORDER_SIDE[t.o.kind] === "buy" ? PRIOR_SLIDE_SEARCH_MS : PRIOR_SLIDE_WAIT_MS;
          if (t.o.fillStartedAt !== null && w.clock.now - t.o.fillStartedAt <= waits && met?.state === "unavailable" && met.maybe) return `${at}: ${what}: accepted while a trade since the last slide could not be judged`;
          // A pair sells once: never beside a slide on the other half, and
          // not before the trade of that one's last slide was looked for.
          for (const p of before) {
            if (p.id === t.id || t.o.linkId === null || p.linkId !== t.o.linkId || !isLive(p.status)) continue;
            if (p.status === "filling") {
              // (One that nobody could settle for half an hour holds its pair
              // up no longer: a last look was made for it.)
              if (w.clock.now - Math.max(p.fillStartedAt as number, p.fillReportedAt ?? 0) <= PRIOR_SLIDE_WAIT_MS) return `${at}: ${what}: accepted while order ${p.id} of its pair was being filled`;
              if (!w.proofs.asked.slice(asked).some((q) => q.order.id === p.id)) return `${at}: ${what}: accepted past the slide on order ${p.id} of its pair, and nobody looked for that one's trade`;
              continue;
            }
            const looked = w.proofs.asked.slice(asked).some((q) => q.how === "discover" && q.order.id === p.id);
            if (p.fillAttempts > 0 && w.clock.now - (p.fillStartedAt as number) <= PRIOR_SLIDE_SEARCH_MS && !looked) return `${at}: ${what}: accepted without a look for the last trade of order ${p.id} of its pair`;
            if (!looked) continue;
            reached.pairLooks += 1;
          }
        }
        countFills(t.o, "before");
      } else if (roll < 91) {
        // Half the time for an order that has been slid on: most have not, and
        // a report on one of those can only be refused.
        // (And half of those for one that waits again, or was slid on again.)
        const slid = before.filter((x) => isLive(x.status) && x.fillAttempts > 0);
        const moved = slid.filter((x) => x.status === "open" || (x.status === "filling" && x.fillAttempts > 1));
        // (And a fifth of them for one that ended with its trade untold.)
        const gone = before.filter((x) => ENDED.includes(x.status) && x.status !== "filled" && x.fillAttempts > 0);
        const untold = gone.length && apart() < 0.2 ? gone[Math.floor(apart() * gone.length)] : null;
        const one = untold ?? (slid.length && chance(0.5) ? pick(moved.length && chance(0.5) ? moved : slid) : null);
        const t = one ? { o: one, id: one.id, actor: chance(0.9) ? one.userId : pick(users) } : target(["filling", "filling", "triggered", "open"], 0.85);
        actor = t.actor;
        const { o, id } = t;
        const asked = w.proofs.asked.length;
        const claimId = chance(one && one.fillAttempts > 1 ? 0.5 : 0.85) ? (claimOf.get(id) ?? "claim-0") : chance(0.5) ? "claim-0" : pick([...claimOf.values(), "claim-0"]);
        const shape = pick(["sent", "sent", "sent", "sent", "sent-no-id", "nothing", "nothing", "junk"]);
        let sent: Record<string, unknown> = { claimId, outcome: "nothing-sent" };
        let ref: string | null = null;
        if (shape === "junk") sent = { claimId, outcome: "done" };
        if (shape === "sent-no-id") sent = { claimId, outcome: "sent" };
        if (shape === "sent") {
          const chain = o ? o.chain : "solana";
          const prefix = chain === "solana" ? "sig:" : "tx:";
          const sameChain = refs.filter((r) => r.startsWith(prefix));
          const how = rand();
          let txId: string;
          if (how < 0.6 || !sameChain.length) {
            txId = freshTx({ chain, address: "" });
            ref = `${prefix}${txId}`;
            refs.push(ref);
            w.proofs.ofRef.set(ref, verdict(ref));
          } else if (how < 0.85) {
            ref = pick(sameChain);
            txId = ref.slice(prefix.length);
          } else if (how < 0.93) txId = "not-a-trade";
          else {
            // The other chain's shape: no launch's trade, but a stock's may be of either.
            txId = chain === "solana" ? hash(made + 1) : sig(made + 1);
            if (o?.assetKind === "stock") ref = `${chain === "solana" ? "tx:" : "sig:"}${txId}`;
          }
          sent = { claimId, outcome: "sent", txId };
        }
        nothingReported = shape === "nothing";
        what = `${actor} reports ${shape} for ${id}${notTheirs(o, actor)}`;
        const r = await w.svc.reportFill(actor, id, sent);
        reached.answers.add(`report ${codeOf(r)}`);
        if (o && o.userId !== actor && shape !== "junk" && codeOf(r) !== "NOT_FOUND") return `${at}: ${what}: answered ${codeOf(r)}`;
        const inFlight = o !== null && o.userId === actor && o.status === "filling" && o.fillClaimId === claimId;
        const now = o ? peek(w, o.id) : null;
        if (o && now && !injected) {
          // Only a slide's own claim reports on it; a report that comes late
          // counts for nothing but the trade it NAMES, and fills only by that
          // trade's proof. With a later slide in flight it does that, or
          // nothing at all.
          if (!inFlight && now.status !== o.status) {
            const overAnother = o.status === "filling" && (o.fillAttempts > 1 || o.fillEndedAt !== null) && now.status === "filled";
            const afterEnd = ENDED.includes(o.status) && now.status === "filled";
            if (o.fillStartedAt === null || (o.status !== "open" && o.status !== "triggered" && !overAnother && !afterEnd) || shape !== "sent" || ref === null) return `${at}: ${what}: moved an order that was ${o.status} to ${now.status}, under a claim that was not its own`;
            if (now.status === "filled" && !w.proofs.confirmed.some((c) => c.orderId === o.id && c.asked === ref && c.ref === now.fillRef)) return `${at}: ${what}: filled by a late report nothing proved`;
            if (now.status === "filling" && o.status === "open") return `${at}: ${what}: a waiting order was taken back on a name alone`;
            if (overAnother) reached.over += 1;
            if (afterEnd) reached.afterEnd += 1;
          }
          if (!inFlight && o.status === "filling" && now.status === "filling" && !eq(now, o)) return `${at}: ${what}: a late report changed a slide that is not its own`;
          if (!inFlight && o.userId === actor && shape === "sent" && ref !== null) {
            // What a late name is answered. "ok": it was taken up. "BUSY": it
            // cannot be told yet, say it again. "CLAIM_MISMATCH": the last word.
            const answer = w.proofs.asked.slice(asked).filter((q) => q.how === "check" && q.order.id === o.id).pop()?.answer ?? null;
            const counts = o.fillStartedAt !== null && (o.status !== "filling" || o.fillAttempts > 1 || o.fillEndedAt !== null);
            const untold = answer === null || answer.state === "not-found" || answer.state === "unavailable";
            const tooLittle = answer?.state === "confirmed" && farTooLittle(o, answer.size, answer.wallet);
            let due: string;
            // (One that proved and is another order's fill: this one is left
            // as it was, and either answer is the last word on it.)
            if (o.status === "filled") due = "ok";
            else if (!counts || answer?.state === "rejected" || tooLittle) due = "CLAIM_MISMATCH";
            else if (!untold && answer.state === "confirmed" && now.status !== "filled") due = codeOf(r) === "BUSY" ? "ok" : codeOf(r);
            else if (!untold) due = "ok";
            else if (w.clock.now - (o.fillStartedAt as number) > (answer?.state === "not-found" ? PRIOR_SLIDE_WAIT_MS : PRIOR_SLIDE_SEARCH_MS)) due = "CLAIM_MISMATCH";
            else due = o.status === "triggered" ? "ok" : "BUSY";
            if (codeOf(r) !== due) return `${at}: ${what}, late, for an order that was ${o.status}, the source answering ${show(answer)}: answered ${codeOf(r)}, not ${due}`;
            if (due !== "ok" && !eq(now, o)) return `${at}: ${what}, late: answered ${due}, and the order was changed`;
          }
          // Only news is kept: the same thing said again changes nothing.
          if (inFlight && o.fillReportedAt !== null && (shape === "sent-no-id" || (shape === "sent" && ref !== null && ref === o.fillReportedRef))) {
            // (A NAME said again is looked up again, and may have been proved, or
            // shown to be nothing, since.)
            const settled = shape === "sent" && now.status !== "filling";
            if (!settled && (!eq(unstamped(now), unstamped(o)) || w.store.events.length !== linesBefore)) return `${at}: ${what}: the same report again changed the order`;
            reached.repeats += 1;
          }
          // (One that had NAMED its trade is looked up until that is known.)
          if (inFlight && shape === "nothing" && now.status === "filling" && (o.fillReportedRef === null || !eq(now, o))) return `${at}: ${what}: still filling after its own browser said nothing was sent`;
        }
        countFills(o, !inFlight ? "late" : null);
      } else if (roll < 94) {
        // What the proof's source says changes: of a trade named earlier, or
        // of what a search would meet, right size or not.
        quiet = true;
        const searched = anyWith(["filling", "filling", "triggered"]);
        if (refs.length && chance(0.5)) {
          const ref = pick(refs);
          w.proofs.ofRef.set(ref, verdict(ref));
          what = `the proof's source changes its mind about ${ref.slice(-8)}`;
        } else if (searched) {
          const says = rand();
          const ref = refs.length && chance(0.25) ? pick(refs) : `intent:found${seed}x${(made += 1)}`;
          const size = chance(0.6) ? sizeOf(searched) : pick([null, soldShare(3), soldShare(100), worth(0.5), worth(14_000), coins(0.001), coins(900)]);
          w.proofs.ofOrder.set(searched.id, says < 0.5 ? proved(ref, w.clock.now, size) : says < 0.7 ? NOT_FOUND : says < 0.78 ? SOURCE_DOWN : says < 0.86 ? LISTED_NOT_SHOWN : { state: "rejected", why: "older than the slide", traded: chance(0.3) });
          what = `a search for ${searched.id}'s trade would now answer differently`;
          if (says < 0.5 && searched.status === "triggered" && searched.fillAttempts > 0 && apart() < 0.5) turnedUp = searched.id;
        } else what = "nothing";
      } else if (roll < 97) {
        quiet = true;
        const a = pick(assets);
        const k = assetKey(a);
        const how = pick(["live", "live", "none", "gap", "old"]);
        if (how === "live") w.market.live(a, price.get(k) as number);
        else if (how === "none") w.market.none(a);
        else if (how === "gap") w.market.gap(a, pick<PriceGap>([{ gap: "unreachable", detail: "down" }, { gap: "no-rate", detail: "stale" }, { gap: "between-venues" }]));
        else w.market.taken(a, price.get(k) as number, w.clock.now - MAX_PRICE_AGE_MS - 1);
        what = `the venue of ${a.chain} now answers: ${how}`;
      } else {
        // A switch, or the proof's source, goes off for a while and comes back by itself.
        quiet = true;
        const which = pick(["watching", "watching", "placing", "source"] as const);
        off[which] = pick([4, 8, 16]);
        if (which === "source") w.proofs.down = true;
        else w.switches[which] = false;
        what = `${which} is off for ${off[which]} steps`;
      }
    } catch (e) {
      if (!injected) return `${at}: ${what}: the call failed outright: ${(e as Error).message}`;
    }
    // Whatever was armed and not met must not lie in wait for a later step.
    w.store.disarm();

    const added = w.store.events.slice(linesBefore);
    const rule = await broken();
    if (rule) return `${at}: ${what}: ${rule}`;
    const all = w.store.all();
    // Nothing of one account's changes from another account's call.
    if (actor !== null) {
      for (const o of before) {
        if (o.userId !== actor && !eq(all.find((x) => x.id === o.id), o)) return `${at}: ${what}: ${actor}'s call changed order ${o.id} of ${o.userId}`;
      }
      if (added.some((e) => all.find((o) => o.id === e.orderId)?.userId !== actor)) return `${at}: ${what}: ${actor}'s call wrote a history line on someone else's order`;
    }
    // A step that is not a call on the service changes nothing at all.
    if (quiet && (!eq(all, before) || added.length)) return `${at}: ${what}: the orders changed with nobody calling`;
    // A paused look leaves every waiting and ready order exactly as it was,
    // but for a partner cancelled by a fill that was proved during the pause,
    // and for one whose last slide nobody has settled: its trade is looked for
    // all the same, and that look is stamped on it.
    if (pausedLook) {
      const changed = before.find((o) => {
        const now = all.find((x) => x.id === o.id) as OrderRecord;
        if ((o.status !== "open" && o.status !== "triggered") || eq(now, o) || now.closeReason === "partner-filled") return false;
        if (o.attention === null || o.fillAttempts === 0) return true;
        return now.status !== "filled" && now.status !== "filling" && !eq({ ...now, lastCheckedAt: o.lastCheckedAt, fillSearchedAt: o.fillSearchedAt, updatedAt: o.updatedAt }, o);
      });
      if (changed) return `${at}: ${what}: a paused look changed order ${changed.id}, which was ${changed.status}`;
    }
    // A slide the SERVER lets go of rings; one its own browser reports as over
    // does not, nor does one that was only taken back for a moment.
    const takenBack = new Set<string>();
    for (const e of added) {
      if (e.move === "recover") takenBack.add(e.orderId);
      if (e.move !== "release") continue;
      // (Nor does one that ended with its slide: its pair's other half had
      // filled, or its buy was over.)
      const ends = added.some((x) => x.orderId === e.orderId && (x.move === "cancel" || x.move === "expire") && x.at === e.at && added.indexOf(x) === added.indexOf(e) + 1);
      const byItself = !nothingReported && !takenBack.has(e.orderId) && !ends;
      if ((e.notificationId !== null) !== byItself) return `${at}: ${what}: order ${e.orderId} was let go ${byItself ? "by the server with no bell" : "with a bell nobody needed"}`;
    }

    // What the watcher found by itself of a slide that was over.
    if (actor === null && !quiet) for (const e of added) if (e.move === "recover" && peek(w, e.orderId).status === "filled") reached.foundLater += 1;
    for (const o of all) {
      reached.statuses.add(o.status);
      if (o.closeReason) reached.reasons.add(o.closeReason);
    }
    for (const e of added.filter((x) => x.type === "split")) {
      reached.splits += 1;
      if (before.find((o) => o.id === e.orderId)?.status === "triggered") reached.splitReady += 1;
    }
    for (const e of added.filter((x) => x.type === "put-away")) {
      if (what.includes(" puts ")) reached.putAway += 1;
      else if (added.some((x) => x.move === "fill" && x.orderId === e.orderId)) reached.overAtOnce += 1;
      else if (added.some((x) => x.move === "fill" && peek(w, x.orderId).parentId === e.orderId)) reached.soldByOwn += 1;
      else reached.soldWhole += 1;
    }
    reached.steps += 1;
  }
  const last = await outlasts(w, broken);
  if (last) return `seed ${seed}, over the day after its last step: ${last}`;
  reached.stoodFor += stood.size + over.size;
  reached.askedAgain += over.size;
  reached.bells += w.store.notifications.length;
  reached.partnerCancels += w.store.all().filter((o) => o.closeReason === "partner-filled").length;
  const exits = w.store.all().filter((o) => o.parentId !== null);
  reached.exits += exits.length;
  reached.exitFills += exits.filter((o) => o.status === "filled").length;
  reached.endedLater += exits.filter((o) => o.status === "expired").length;
  const every = w.store.all();
  reached.pairOver += every.filter((o) => o.closeReason === "partner-filled" && o.parentId === null && !every.some((p) => p.id !== o.id && p.linkId !== null && p.linkId === o.linkId && p.status === "filled")).length;
  return null;
}

// ── looks cut short ──

/** What the runs of cut-short looks reached. */
interface Cut {
  looks: number;
  /** Looks that ran out of time, and those that began where another stopped. */
  cut: number;
  onward: number;
  /** Looks whose place to go on had no order left behind it. */
  restarted: number;
  placed: number;
  ended: number;
  ready: number;
  filled: number;
  deferred: number;
  /** The most looks in a row that any order went unlooked at. */
  longest: number;
}

/**
 * A thousand live orders and more over a dozen tokens, and looks that are cut
 * short at moments nobody chose: each has six seconds or most of a minute,
 * its prices take none of it or more than all of it, and every write takes
 * its own while. In half the runs it is as slow as that all the way through;
 * in half, a few tokens get a new order before every look. Each look goes on
 * where the last one said. Orders are placed, ended and slid on between the
 * looks and in the middle of them.
 *
 * What must hold: no look meets an order twice or goes on for ever; one that
 * does not say it was cut short has left nothing out; and NO ORDER IS LEFT
 * UNLOOKED AT for more looks than it takes to give every token its turn.
 */
async function seededLooks(seed: number, looks: number, cut: Cut): Promise<string | null> {
  const rand = prng(seed ^ 0x100c5);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const chance = (p: number) => rand() < p;
  let wrong: string | null = null;
  let met = new Set<string>();
  let lists = 0;
  let looking = false;
  /** How slow this look's writes are, each. */
  let stampMs: readonly number[] = [0];
  let writeMs: readonly number[] = [0];

  const w: World = world({
    between: (real) => ({
      ...real,
      async listLive(limit, scope, after) {
        const page = await real.listLive(limit, scope, after);
        if (looking) {
          lists += 1;
          for (const o of page) {
            if (met.has(o.id)) wrong ??= `one look was handed order ${o.id} twice`;
            met.add(o.id);
          }
          w.advance(pick([0, 20, 200]));
        }
        return page;
      },
      async stampChecked(ids, now, price) {
        w.advance(pick(stampMs));
        if (looking && chance(0.02)) await comeAndGo();
        return real.stampChecked(ids, now, price);
      },
      async setPending(id, since, priceUsd, now) {
        w.advance(pick(writeMs));
        return real.setPending(id, since, priceUsd, now);
      },
      async move(id, input, now, guard) {
        w.advance(pick(writeMs));
        return real.move(id, input, now, guard);
      },
    }),
  });

  const TOKENS = 12;
  const tokens = crowd(w, TOKENS);
  const alwaysSlow = chance(0.5);
  const busy = chance(0.5) ? tokens.slice(0, 5) : [];
  let owners = 0;
  /** An order placed past the service (its own rules are not what is asked
   *  here): waiting far below the price, or close enough to be reached. */
  async function another(a = pick(tokens)): Promise<void> {
    const near = chance(0.1);
    owners += 1;
    const out = await w.store.place({
      order: { userId: `owner-${Math.floor(owners / 4)}`, assetKind: "launch", chain: a.chain, evmChainId: null, cluster: SCOPE.cluster, address: a.address, label: "MEME", kind: "limit-buy", levelUsd: near ? pick([95, 90]) : 10, sizeUsd: 25, sizePct: null, sizeTokens: null, tpPct: null, slPct: null, parentId: null, slippageBps: ORDER_SLIPPAGE_BPS, wallet: WALLET_1, placedPriceUsd: 100, sharesPerToken: null, placedPriceAt: w.clock.now, executor: "notify", expiresAt: null, askedAt: w.clock.now },
      idempotencyKey: `looks:${owners}`,
      caps: { perUser: MAX_LIVE_ORDERS_PER_USER, limitsPerAsset: ROOM },
      scope: SCOPE,
      now: w.clock.now,
    });
    if (!out.ok) throw new Error(`the store refused a placement: ${out.code}`);
    cut.placed += 1;
  }
  async function ends(o: OrderRecord): Promise<void> {
    if ((await w.store.move(o.id, { type: "cancel", reason: "user" }, w.clock.now)).ok) cut.ended += 1;
  }
  async function comeAndGo(): Promise<void> {
    if (chance(0.5)) await another();
    else {
      const live = w.store.all().filter((o) => o.status === "open" || o.status === "triggered");
      if (live.length) await ends(pick(live));
    }
  }

  // A page or two to begin with, and a part of the next.
  const size = SWEEP_PAGE * pick([1, 1, 2]) + 100;
  for (let i = 0; i < size; i += 1) await another();

  const unlooked = new Map<string, number>();
  let pages = 1;
  let next: string | null = null;
  for (let n = 0; n < looks; n += 1) {
    const at = `seed ${seed} look ${n} (cut short)`;
    w.advance(pick([1, 5, 15, 15, 15]) * SEC);
    // Prices move; a few orders come and go; sometimes a whole stretch ends.
    for (const a of tokens) if (chance(0.15)) w.market.live(a, pick([100, 100, 94, 89, 97]));
    for (let i = pick([0, 1, 2, 5]); i > 0; i -= 1) await comeAndGo();
    for (const a of busy) await another(a);
    if (chance(0.06)) {
      const live = w.store.all().filter((o) => isLive(o.status) && o.status !== "filling").sort((a, b) => (a.id < b.id ? -1 : 1));
      const from = Math.floor(rand() * live.length);
      // ... or all that the next look was to go on with.
      const onward = live.filter((o) => next !== null && o.id > next);
      const gone = onward.length > 0 && onward.length < 300 && chance(0.7) ? onward : live.slice(from, from + pick([50, 400, 1_200]));
      for (const o of gone) await ends(o);
    }
    const missing = size - w.store.all().filter((o) => isLive(o.status)).length;
    if (chance(0.3)) for (let i = 0; i < missing; i += 1) await another();
    // Now and then an owner slides on one that is ready, and trades.
    const readyOnes = w.store.all().filter((o) => o.status === "triggered");
    if (readyOnes.length && chance(0.2)) {
      const o = pick(readyOnes);
      const r = await w.svc.beginFill(o.userId, o.id);
      if (r.ok && chance(0.7)) w.lands(`sig:${sig(seed * 1_000 + n)}`, worth(25), { userId: o.userId, asset: { chain: o.chain, address: o.address }, side: "buy", at: w.clock.now });
    }

    // This look: how long it has, and how slow everything is.
    const within = alwaysSlow ? pick([55, 40, 25, 6]) : pick([undefined, 55, 55, 40, 25, 15, 6]);
    const readMs = alwaysSlow ? pick([28_000, 40_000]) : pick([0, 0, 300, 2_000, 12_000, 17_000, 40_000]);
    w.market.pace = async () => {
      if (looking) w.advance(readMs);
    };
    const slow = alwaysSlow ? 2 : pick([0, 1, 2]);
    stampMs = [[0, 5], [20, 80, 150], [300, 600, 900]][slow];
    writeMs = [[0], [0, 5], [5, 20]][slow];

    const before = w.store.all().filter((o) => isLive(o.status));
    met = new Set();
    lists = 0;
    looking = true;
    const began = w.clock.now;
    if (next !== null) {
      cut.onward += 1;
      const from: string = next;
      if (!before.some((o) => o.id > from)) cut.restarted += 1;
    }
    const wholeFrom: string | null = next !== null && before.some((o) => o.id > (next as string)) ? next : null;
    const t: SweepResult = await w.svc.sweep({ ...(within === undefined ? {} : { withinMs: within * SEC }), after: next });
    looking = false;
    w.market.pace = null;
    cut.looks += 1;
    cut.cut += t.capped;
    cut.ready += t.triggered;
    cut.filled += t.filled;
    cut.deferred += t.deferred;

    if (wrong) return `${at}: ${wrong}`;
    if (t.errors) return `${at}: ${t.errors} errors with no failure armed: ${t.trouble}`;
    if (t.scanned !== met.size) return `${at}: it counts ${t.scanned} orders and was handed ${met.size}`;
    if (lists > Math.ceil((before.length + 100) / SWEEP_PAGE) + 2) return `${at}: it asked for ${lists} pages of ${before.length} orders`;
    if (t.capped !== 0 && t.capped !== 1) return `${at}: capped is ${t.capped}`;
    // (It may be cut short in the last page, and say so with nothing after it.)
    if (t.next !== null && t.capped !== 1) return `${at}: it says where the next is to go on, and not that it was cut short`;
    if (t.scanned > 0 && t.priced + t.blind === 0 && before.some((o) => met.has(o.id) && o.status !== "filling")) return `${at}: it was handed ${t.scanned} orders and judged none`;

    // Looked at, by the order's own stamp; or no longer an order to look at.
    let most = 0;
    const stands = new Map(w.store.all().map((o) => [o.id, o]));
    for (const o of before) {
      if (o.status === "filling") continue;
      const now = stands.get(o.id) as OrderRecord;
      if (!isLive(now.status) || now.status === "filling" || (now.lastCheckedAt ?? 0) >= began) {
        unlooked.delete(o.id);
        continue;
      }
      if (t.capped === 0 && (wholeFrom === null || o.id > wholeFrom)) return `${at}: it was not cut short, and never looked at order ${o.id}`;
      const times = (unlooked.get(o.id) ?? 0) + 1;
      unlooked.set(o.id, times);
      most = Math.max(most, times);
    }
    cut.longest = Math.max(cut.longest, most);
    // The slowest look has time for three tokens (the least there is for
    // judging, at under a second each), of one page: so many looks to a page,
    // two to spare, and as many pages as there were at the most.
    pages = Math.max(pages, Math.ceil(before.length / SWEEP_PAGE));
    if (most > (TOKENS / 3 + 2) * pages) return `${at}: an order has gone ${most} looks without being looked at, with ${TOKENS} tokens on each of ${pages} pages`;
    next = t.next;
  }

  // With time enough, one look goes through every order there is.
  stampMs = [0];
  writeMs = [0];
  w.advance(SWEEP_EVERY_MS);
  const last = await w.svc.sweep({ after: next });
  if (last.next !== null || last.capped) return `seed ${seed} (cut short): a look with all the time it needs says that it was cut short`;
  w.advance(SWEEP_EVERY_MS);
  const began = w.clock.now;
  const stood = w.store.all().filter((o) => isLive(o.status)).length;
  const whole = await w.svc.sweep({ after: last.next });
  const left = w.store.all().filter((o) => isLive(o.status) && o.status !== "filling" && (o.lastCheckedAt ?? 0) < began).length;
  if (whole.capped || whole.scanned !== stood || left) return `seed ${seed} (cut short): a look with all the time it needs went through ${whole.scanned} of ${stood} orders, and left ${left}`;
  return null;
}

// ── several at once ──

interface Raced {
  steps: number;
  slides: number;
  trades: number;
  named: number;
  found: number;
  recovered: number;
  released: number;
  failed: number;
  /** Slides refused because the last one's trade was found first, and because
   *  it was still being looked for. */
  already: number;
  busy: number;
  /** Trades named in time that went on to fill an order; and the times the
   *  source could not be read for more than six hours. */
  kept: number;
  outages: number;
  /** Trades made by hand, just what an order was for. */
  byHand: number;
  /** Trades cut short; and names that came once their slide was over, or with
   *  another one in flight, of a trade that was there. */
  short: number;
  lateNames: number;
  /** ... of those, the ones whose order had ended. */
  endedNames: number;
  /** Slides accepted over a trade of the last one's that another order holds. */
  swapped: number;
  /** Exits that began with their buy's fill, that filled in their turn, and
   *  that were mid-slide when their buy was over. */
  exits: number;
  exitFills: number;
  overMidSlide: number;
  /** Buys that were over as they filled: what they brought in had been sold. */
  overAtOnce: number;
  /** Exits slid from another wallet than the one that bought. */
  otherWallet: number;
  /** Orders put in new shares because their stock had split. */
  splits: number;
  /** Limit orders that another one took the place of by naming them, and the
   *  times that the one named had traded, or may have. */
  changed: number;
  tooLateToChange: number;
  /** Take profits and stops that a sale of everything left standing for a buy
   *  that it had not taken; and requests that came after a later wish. */
  spared: number;
  askedAgain: number;
  heldUp: number;
}

/** A take profit or a stop: one of a pair. */
const ofPair = (kind: OrderKind): boolean => kind === "take-profit" || kind === "stop-loss";
/** Two limit orders, a buy or a sell; or two take profits, or two stops: a new
 *  one can take the place of the other. */
const sameSpot = (a: OrderKind, b: OrderKind): boolean => a === b || (!ofPair(a) && !ofPair(b));
/** May an order of this kind name that one? One whose place it can take; and a
 *  take profit or a stop any that sells. */
const mayName = (kind: OrderKind, other: OrderRecord): boolean => sameSpot(kind, other.kind) || (ofPair(kind) && other.kind !== "limit-buy");

/**
 * What a placement that names an order comes to, whatever else goes on: never
 * both of them and never none. `named` as it was when it was asked for, `now`
 * as it is once that is answered, `then` every order as it was when it was
 * asked for, and `after` once that is answered. Null when all is well.
 */
function changeAmiss(named: OrderRecord, now: OrderRecord, asked: { userId: string; asset: OrderAsset; kind: OrderKind }, r: Result<PlacedOrder>, alone: boolean, then: readonly OrderRecord[], after: readonly OrderRecord[]): string | null {
  const theirs = named.userId === asked.userId && mayName(asked.kind, named) && assetKey(named) === assetKey(asked.asset);
  if (!theirs) return codeOf(r) === "ok" ? `placed, though ${named.id} is not one that it can name` : null;
  // (A take profit or a stop takes the place of whichever stands there.)
  const limit = asked.kind === "limit-buy" || asked.kind === "limit-sell";
  if (r.ok && !r.value.replayed) {
    // (Whatever else it names stands beside it: so does one that a buy carried.)
    if (isLive(now.status) && sameSpot(named.kind, asked.kind) && named.parentId === null) return `placed, and ${named.id} still stands`;
    if (alone && !limit && (named.kind !== asked.kind || named.parentId !== null) && now.closeReason === "replaced" && named.closeReason !== "replaced") return `placed, and ${named.id} was taken down for it`;
    // A page that shows one that has ended has not heard what ended it. (A limit
    // sell is not ended by another's sale.)
    // (Nor does a sale say anything that a buy has outlived.)
    const by = limit || isLive(named.status) ? undefined : then.find((p) => p.userId === named.userId && assetKey(p) === assetKey(named) && p.status === "filled" && p.soldAll && (ofPair(named.kind) ? (p.closedAt as number) > named.createdAt : p.id === named.id) && !leftABuy(p, then) && !leftABuy(p, after));
    if (by) return `placed, though ${by.id} had sold everything since ${named.id} was placed`;
    if (limit && named.status === "filled") return `placed, though ${named.id} had traded`;
    if (limit && alone && now.status === "filled") return `placed, though ${named.id} was found to have traded`;
    if (limit && alone && r.value.replacedId !== (isLive(named.status) ? named.id : null)) return `placed, and it says that it took the place of ${r.value.replacedId}`;
  } else if (!r.ok && alone && now.closeReason === "replaced" && named.closeReason !== "replaced") return `refused with ${codeOf(r)}, and ${named.id} was taken down all the same`;
  if (!r.ok && alone && !limit && codeOf(r) === "ALREADY_FILLED") {
    const sales = after.filter((p) => p.userId === named.userId && assetKey(p) === assetKey(named) && p.status === "filled" && p.soldAll);
    if (sales.every((p) => leftABuy(p, then) && leftABuy(p, after))) return `told that all is sold, and there was a buy that outlived each of ${sales.length} such sales`;
  }
  return null;
}

/** Has its owner asked for something else since this was asked for? Of the
 *  asset's own of that kind, by placing one or taking one down; or, of a limit
 *  order, of the one that it names. */
type Asked = { userId: string; asset: OrderAsset; kind: OrderKind; askedAt: number };
function olderWish(asked: Asked, named: OrderRecord | null, orders: readonly OrderRecord[]): boolean {
  const since = (o: OrderRecord) => o.askedAt > asked.askedAt;
  const alike = orders.filter((o) => o.userId === asked.userId && assetKey(o) === assetKey(asked.asset) && sameSpot(o.kind, asked.kind));
  if (ofPair(asked.kind)) return alike.some((o) => o.parentId === null && since(o));
  return alike.some((o) => o.id === named?.id && (o.closeReason === "replaced" || (o.closeReason === "user" && since(o))));
}
/** What is, or was, in the place of an order that is cancelled. Of the asset's own
 *  take profit or stop: the one that stands there, whatever ended this one. Else
 *  what it was changed for, and that in its turn: its history has the two in one
 *  write. Null: there is none. (Two that began in one millisecond cannot be told
 *  apart by their times, and no two of an account's requests are that close:
 *  "unclear".) */
function inItsPlace(w: World, o: OrderRecord): OrderRecord | null | "unclear" {
  const alike = w.store.all().filter((x) => x.userId === o.userId && spotOf(x) === spotOf(o) && sameSpot(x.kind, o.kind));
  const stands = ofPair(o.kind) && o.parentId === null ? alike.find((x) => x.parentId === null && isLive(x.status)) : undefined;
  if (stands) return stands;
  const lines = w.store.events;
  let is = o;
  while (is.closeReason === "replaced") {
    if (alike.filter((x) => x.createdAt === is.closedAt).length !== 1) return "unclear";
    const at = lines.findIndex((e) => e.orderId === is.id && e.move === "cancel");
    is = peek(w, (lines.slice(at).find((e) => e.type === "placed") as { orderId: string }).orderId);
  }
  return is === o ? null : is;
}

/** Then that is what stands; and else nobody is told so. */
function wishAmiss(asked: Asked, named: OrderRecord | null, r: Result<PlacedOrder>, then: readonly OrderRecord[], after: readonly OrderRecord[]): string | null {
  if (r.ok && !r.value.replayed && olderWish(asked, named, then)) return "placed, though its owner has asked for something else since";
  if (codeOf(r) === "CHANGED_SINCE" && !olderWish(asked, named, then) && !olderWish(asked, named, after)) return "told that it has been changed since, and nothing has";
  return null;
}

/** The store with each call taking its own while, so that other calls run in
 *  between: what a database a few milliseconds away is. */
function takingTurns(real: OrderStore, pace: () => Promise<void>): OrderStore {
  return new Proxy(real, {
    get(target, name) {
      const held: unknown = Reflect.get(target, name);
      if (typeof held !== "function") return held;
      return async (...args: unknown[]) => {
        await pace();
        return held.apply(target, args);
      };
    },
  });
}

/**
 * Two owners, each with several tabs and a watcher that sometimes overlaps
 * itself. Every slide that is accepted goes to a browser of its own: it may
 * trade or not, after two seconds or five minutes; the chain may show the
 * trade at once or a minute and a half later (a stock buy's record is there
 * from the start, and says until then that it is on its way, a few of them for
 * good); and the browser
 * may name it (a stock buy by its transaction, which is not the name it is
 * proved under), say only that something was sent, say that nothing was (its
 * confirmation timed out), say it twice, or never say anything. A trade comes
 * out a few percent off its order's size; some are cut short, and the size of
 * some cannot be read. Several orders are of one size, or nearly. Each owner has
 * two wallets, slides from either, and trades by hand out of either as well,
 * some of it just what an order was for. The source cannot be read now and
 * then; in some runs once for more than six hours.
 *
 * On top of the rules every run is held to:
 *   AN ORDER IS NEVER OFFERED A SECOND SLIDE ON TOP OF A TRADE ITS LAST SLIDE
 *   MADE, once its source shows that trade and can be read, unless the trade
 *   came out at another size, or later than a slide's trade can, or (of a
 *   sell) half an hour on cannot be measured, or already fills another order;
 *   and then not while THAT one's own lies there for it (three trades for two
 *   orders);
 *   A TRADE ITS OWN BROWSER NAMES, AND THAT IS THERE, FILLS THE ORDER, however
 *   late, whatever has become of the order, whatever its size (but for a sale
 *   of less than half of what the order is for, with something left), and
 *   whatever slide is in flight by then;
 *   A TRADE ITS OWN BROWSER NAMED IN TIME FILLS AN ORDER, unless its source
 *   could not be read for so long that the order was given up on, or the order
 *   turned out to have traded in an earlier slide;
 *   A TRADE NOBODY NAMED fills no order whose slide was over long before it.
 */
async function seededRace(seed: number, steps: number, raced: Raced): Promise<string | null> {
  const rand = prng(seed ^ 0x5eed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const chance = (p: number) => rand() < p;
  const pace = async () => {
    for (let turns = pick([0, 0, 1, 2, 5, 20]); turns > 0; turns -= 1) await null;
  };
  const w = world({ between: (real) => takingTurns(real, pace) });
  w.market.pace = pace;
  w.proofs.pace = pace;
  const users = ["ann", "bob"];
  const assets = [MEME, STOCK];
  const purse = prng(seed ^ 0x3a11e7);
  /** The wallet an order is for; and the one a slide is made from: that one,
   *  but for a page that has the other open now and then. */
  const wallet = () => (purse() < 0.7 ? WALLET_1 : WALLET_2);
  const slidFrom = (o: OrderRecord) => {
    const its = o.wallet ?? wallet();
    return purse() < 0.9 ? its : its === WALLET_1 ? WALLET_2 : WALLET_1;
  };
  const away = new Set<string>();
  const stood = new Set<string>();
  const over = new Set<string>();
  const broken = rulesOf(w, users, away, stood, over);
  /** How long ago what is sent now was asked for, or nothing said of it. (Drawn
   *  apart, so that the rest of a run is what it was.) */
  const heldUp = prng(seed ^ 0x2c9f1);
  const since = (): number | null => (heldUp() < 0.7 ? null : w.clock.now - [1, 5, 40, 150, 700][Math.floor(heldUp() * 5)] * SEC);
  type Made = { ref: string; at: number; seenAt: number; settledAt: number; size: "right" | "short" | "unread" };
  const last = new Map<string, { began: number; trade: Made | null }>();
  /** When a browser last said that nothing was sent, by order. */
  const saidNothing = new Map<string, number>();
  /** Of this step: trades that were there when their own browsers named them. */
  let there: { ref: string; id: string }[] = [];
  /** The trades whose browsers named them while their slides were in flight. */
  const named: { ref: string; id: string }[] = [];
  /** The step at which the source goes away for more than six hours, or never. */
  const longOutage = chance(0.3) ? Math.floor(steps * (0.2 + rand() * 0.5)) : -1;
  let due: { at: number; say: () => Promise<unknown> }[] = [];
  let made = 0;
  let downFor = 0;
  let wrong: string | null = null;
  /** The stock: how many shares a token stands for, and what a token costs.
   *  (Drawn apart, so that the rest of a run is what it was.) */
  const apart = prng(seed ^ 0x5b117);
  let perToken = 1;
  let tokenUsd = 100;
  /** ... and how many this server counts. */
  let server = 1;

  /** What a trade for this order comes out at: the order's size, give or take
   *  what a fee, the price and the coin's own rate do to it, or some of it. */
  function comesOut(o: OrderRecord, size: Made["size"]): TradeSize | null {
    if (size === "unread") return null;
    const off = size === "short" ? 0.2 + rand() * 0.25 : 0.96 + rand() * 0.08;
    if (o.sizeTokens !== null) return { usd: null, tokens: o.sizeTokens * off, shareSold: 0.1, shareLeft: chance(0.15) ? 0 : 0.9 };
    if (o.sizeUsd !== null) return { usd: o.sizeUsd * off, tokens: o.kind === "limit-buy" ? (o.sizeUsd * off) / 100 : null, shareSold: null, shareLeft: null };
    return soldShare(Math.min(100, (o.sizePct ?? 100) * off));
  }

  /** One tap of the slider, and everything that browser goes on to do. */
  async function slide(userId: string, id: string): Promise<void> {
    made += 1;
    const n = made;
    const ended = peek(w, id).fillEndedAt;
    const from = slidFrom(peek(w, id));
    const r = await w.svc.beginFill(userId, id, { wallet: from, ...(chance(0.5) ? { claimId: `race-slide-token-${seed}-${n}` } : {}) });
    if (codeOf(r) === "ALREADY_FILLED") raced.already += 1;
    if (codeOf(r) === "BUSY") raced.busy += 1;
    if (codeOf(r) === "OTHER_WALLET") raced.otherWallet += 1;
    if (!r.ok) return;
    raced.slides += 1;
    const now = w.clock.now;
    const o = peek(w, id);
    const earlier = last.get(id);
    const inTime = (at: number) => ended === null || at <= ended + FILL_LANDING_MS[o.assetKind];
    const mine = earlier?.trade;
    if (earlier && mine && mine.seenAt <= now && inTime(mine.at) && !w.proofs.down && mine.size !== "short" && now - earlier.began <= (ORDER_SIDE[o.kind] === "buy" || (mine.size === "right" && mine.settledAt <= now) ? PRIOR_SLIDE_SEARCH_MS : PRIOR_SLIDE_WAIT_MS)) {
      const holder = w.store.all().find((x) => x.fillRef === mine.ref);
      if (!holder) wrong ??= `order ${id} was given a second slide on top of the trade its last one made ${(now - mine.seenAt) / SEC}s after the chain showed it`;
      else {
        raced.swapped += 1;
        const theirs = last.get(holder.id)?.trade;
        const alike = holder.sizeUsd === o.sizeUsd && holder.sizePct === o.sizePct && holder.sizeTokens === o.sizeTokens && holder.kind === o.kind;
        if (theirs && theirs.ref !== mine.ref && alike && theirs.size === "right" && theirs.settledAt <= now && theirs.at >= earlier.began - FILL_DISCOVER_SKEW_MS && inTime(theirs.at) && !w.store.all().some((x) => x.fillRef === theirs.ref)) {
          wrong ??= `order ${id} was given a second slide: its trade fills order ${holder.id}, whose own (${theirs.ref}) lies there for it`;
        }
      }
    }

    // What this browser does with it.
    const took = pick([2, 5, 12, 40, 100, 270, 330, 520]) * SEC;
    const trades = chance(0.6);
    const stock = o.assetKind === "stock";
    const onChain = sig(seed * 1_000 + n);
    const ref = stock ? `intent:race-${seed}-${n}` : `sig:${onChain}`;
    // (Now and then a stock buy is stuck on its way, until a person sees to it.)
    const seenAt = now + took + (stock && chance(0.04) ? 24 * 60 * MIN : pick([0, 2, 6, 25, 90]) * SEC);
    const size = pick<Made["size"]>(["right", "right", "right", "right", "right", "right", "right", "right", "right", "right", "right", "short", "unread"]);
    const came = trades ? comesOut(o, size) : null;
    // Named or not, it is no fill of this order: its browser sold far too little.
    const tooLittle = farTooLittle(o, came);
    if (trades) {
      raced.trades += 1;
      if (size === "short") raced.short += 1;
      w.lands(ref, came, { userId, asset: { chain: o.chain, address: o.address }, side: ORDER_SIDE[o.kind], at: now + took, seenAt, ...(stock ? { names: [ref, `sig:${onChain}`] } : { wallet: from }) });
    }
    last.set(id, { began: now, trade: trades ? { ref, at: now + took, seenAt: stock ? now + took : seenAt, settledAt: seenAt, size } : null });
    const claimId = r.value.claimId;
    const report = (outcome: "sent" | "nothing-sent", txId?: string) => async () => {
      if (outcome === "nothing-sent") saidNothing.set(id, w.clock.now);
      if (trades && !tooLittle && txId === onChain && seenAt <= w.clock.now && !w.proofs.down && peek(w, id).status !== "filled") {
        there.push({ ref, id });
        if (peek(w, id).fillClaimId !== claimId) raced.lateNames += 1;
        if (ENDED.includes(peek(w, id).status)) raced.endedNames += 1;
      }
      const r = await w.svc.reportFill(userId, id, { claimId, outcome, ...(txId ? { txId } : {}) });
      // Told in time, by the slide's own browser, of the trade it made.
      const now = peek(w, id);
      if (trades && !tooLittle && txId && r.ok && now.fillReportedRef === `sig:${txId}` && !named.some((t) => t.ref === ref)) named.push({ ref, id });
    };
    // A stock buy's browser knows its transaction only some of the time.
    const itsName = stock && chance(0.4) ? undefined : trades ? onChain : sig(seed * 1_000 + 500 + n);
    const says = rand();
    const say = trades
      ? says < 0.5 ? report("sent", itsName) : says < 0.62 ? report("sent") : says < 0.77 ? report("nothing-sent") : null
      : says < 0.6 ? report("nothing-sent") : says < 0.7 ? report("sent", itsName) : says < 0.8 ? report("sent") : null;
    if (!say) return;
    // (Now and then a phone that slept, and says it when it wakes.)
    const when = now + took + pick([-1, 0, 1, 3, 20]) * SEC + (chance(0.2) ? pick([9, 20, 60]) * MIN : 0);
    due.push({ at: when, say });
    if (chance(0.3)) due.push({ at: when + pick([0, 5, 60]) * SEC, say });
  }

  const sweeps = async () => {
    const t = await w.svc.sweep();
    if (t.errors) wrong ??= `${t.errors} errors in a look with no failure armed: ${t.trouble}`;
  };
  /** Place one order; or the same one from two tabs at once, which is one. */
  async function places(): Promise<void> {
    const userId = pick(users);
    if (w.store.all().filter((o) => o.userId === userId && isLive(o.status)).length >= 7) return;
    const asset = pick(assets);
    const kind = asset === STOCK ? "limit-buy" : pick(ORDER_KINDS);
    const level = (kind === "limit-buy" ? pick([95, 90]) : kind === "limit-sell" ? pick([105, 110]) : kind === "take-profit" ? 110 : 90) / (asset === STOCK ? (apart() < 0.5 ? perToken : server) : 1);
    const carries = asset === MEME && chance(0.6) ? { tpPct: pick([null, 5, 10]), slPct: pick([null, -5, -8]) } : {};
    const b = body(asset, kind, level, { ...(asset === MEME ? { wallet: wallet() } : {}), ...(kind === "limit-buy" ? { sizeUsd: pick([25, 25, 27, 40, 200]), ...carries } : kind === "limit-sell" ? { sizePct: pick([25, 25, 27, 60, 100]) } : {}) });
    // Some take the place of another, whatever has become of that one.
    const then = w.store.all();
    const alike = then.filter((o) => o.userId === userId && mayName(kind, o) && assetKey(o) === assetKey(asset));
    const named = alike.length > 0 && apart() < 0.4 ? alike[Math.floor(apart() * alike.length)] : null;
    if (named) b.replaces = named.id;
    const wished = since();
    if (wished !== null) b.askedAt = wished;
    const askedAt = wished ?? w.clock.now;
    const answers = await Promise.all(
      Array.from({ length: chance(0.3) ? 2 : 1 }, async () => {
        const r = await w.svc.place(userId, b);
        const older = wishAmiss({ userId, asset, kind, askedAt }, named, r, then, w.store.all());
        if (older) wrong ??= `a ${kind} of ${(w.clock.now - askedAt) / SEC}s ago: ${older}`;
        if (codeOf(r) === "CHANGED_SINCE") raced.heldUp += 1;
        if (named) {
          const amiss = changeAmiss(named, peek(w, named.id), { userId, asset, kind }, r, false, then, w.store.all());
          if (amiss) wrong ??= `a ${kind} in the place of another: ${amiss}`;
        }
        return r;
      })
    );
    if (named && (kind === "limit-buy" || kind === "limit-sell")) {
      if (answers.some((r) => r.ok && r.value.replacedId === named.id)) raced.changed += 1;
      if (answers.some((r) => ["ALREADY_FILLED", "BUSY", "FILL_IN_PROGRESS"].includes(codeOf(r)))) raced.tooLateToChange += 1;
    }
    // (One of the two may be refused: the older stop's slide ends in between.)
    const made = new Set(answers.flatMap((r) => (r.ok ? [r.value.order.id] : [])));
    if (made.size > 1) wrong ??= `one placement sent twice at once made two orders: ${[...made].join(", ")}`;
  }

  /** An order filled by a trade nobody named, that came too long after its
   *  slide was over, as far as anybody knew, to be that slide's. */
  let fillsSeen = 0;
  function tooLate(): string | null {
    const added = w.store.events.slice(fillsSeen);
    fillsSeen = w.store.events.length;
    for (const e of added) {
      if (e.move !== "fill" || w.proofs.confirmed.some((c) => c.orderId === e.orderId && c.ref === e.detail && c.how === "check")) continue;
      const [o, t] = [peek(w, e.orderId), w.proofs.chain.find((x) => x.ref === e.detail)];
      const over = o.fillEndedAt ?? o.fillReportedAt ?? (o.fillStartedAt as number) + FILL_CLAIM_TTL_MS;
      // (A browser that says at last that nothing was sent was at it until then.)
      const latest = Math.max(over + FILL_LANDING_MS[o.assetKind], saidNothing.get(o.id) ?? 0);
      if (t && t.at > latest) return `order ${o.id} is filled by ${e.detail}, which nobody named and which was made ${(t.at - over) / SEC}s after its slide was over`;
    }
    return null;
  }

  const at = (step: number | string) => `seed ${seed} step ${step} (several at once)`;
  // Some begin with a buy whose trade the chain shows late, and a sale of
  // everything made after it that is known already.
  if (apart() < 0.2) {
    const who = users[apart() < 0.5 ? 0 : 1];
    const all = (await place(w, who, MEME, "limit-sell", 130, { sizePct: 100 })).order.id;
    const slip = await slideOn(w, who, await ready(w, who, MEME, "limit-buy", 90, { tpPct: 50, slPct: -20 }));
    const bought = aTrade(MEME);
    w.lands(bought.ref, boughtFor(25, 0.28), { userId: who, side: "buy", at: w.clock.now + SEC, seenAt: w.clock.now + 2 * MIN });
    // (The sale's slide began before that browser said that a trade was out: a
    // sale waits for one it is known to be beside.)
    await reach(w, MEME, all, 131);
    const sale = await slideOn(w, who, all);
    value(await sent(w, who, slip, bought.txId), "the report");
    await landsOn(w, MEME, sale, soldTokens(3, 100));
    const rule = (await broken()) ?? tooLate();
    if (rule) return `${at("before the first")}: ${rule}`;
  }
  for (let step = 0; step < steps; step += 1) {
    w.advance(pick([0, 1, 2, 5, 10, 15, 15, 15, 30, 60]) * SEC);
    if (downFor > 0) downFor -= 1;
    else if (chance(0.03)) downFor = pick([2, 5, 20]);
    if (step === longOutage) {
      downFor = 40;
      raced.outages += 1;
    }
    // (Forty steps of ten minutes and more: longer than an unread source is waited for.)
    if (longOutage >= 0 && step >= longOutage && step < longOutage + 40) w.advance(10 * MIN);
    w.proofs.down = downFor > 0;
    if (chance(0.25)) {
      for (const a of assets) {
        const usd = pick([100, 100, 88, 88, 112, 112, 80, 120]);
        if (a === STOCK) tokenUsd = usd;
        w.market.live(a, a === STOCK ? usd / server : usd);
      }
    }
    if (apart() < 0.04) {
      const any = () => SPLITS[Math.floor(apart() * SPLITS.length)];
      perToken = any();
      server = apart() < 0.6 ? perToken : any();
      w.market.word.set(assetKey(STOCK), apart() < 0.8 ? perToken : null);
      w.market.shares.set(assetKey(STOCK), server);
      w.market.live(STOCK, tokenUsd / server);
    }
    // A trade made by hand: a small one, or just what a ready order was for.
    if (chance(0.05)) {
      const sells = chance(0.5);
      w.lands(`sig:${sig(seed * 1_000 + 700_000 + step)}`, sells ? soldShare(4) : worth(1), { userId: pick(users), side: sells ? "sell" : "buy", wallet: wallet() });
    }
    const alike = w.store.all().filter((o) => o.status === "triggered" && o.fillEndedAt !== null && o.assetKind === "launch");
    if (alike.length && chance(0.06)) {
      const o = pick(alike);
      w.lands(`sig:${sig(seed * 1_000 + 800_000 + step)}`, sizeOf(o), { userId: o.userId, asset: { chain: o.chain, address: o.address }, side: ORDER_SIDE[o.kind], wallet: wallet() });
      raced.byHand += 1;
    }

    const now = w.clock.now;
    const calls = due.filter((d) => d.at <= now).map((d) => d.say);
    due = due.filter((d) => d.at > now);
    for (let looks = pick([0, 1, 1, 1, 2]); looks > 0; looks -= 1) calls.push(sweeps);
    if (chance(0.3)) {
      const [who, a] = [pick(users), pick(assets)];
      calls.push(() => w.svc.check(who, a));
    }
    if (chance(0.4)) calls.push(places);
    for (const o of w.store.all()) {
      if (o.status === "triggered") for (let taps = pick([0, 0, 1, 1, 2]); taps > 0; taps -= 1) calls.push(() => slide(o.userId, o.id));
      // (An owner whose slide came to nothing gives up on the order more often.)
      if (isLive(o.status) && chance(o.attention === null ? 0.01 : 0.1)) calls.push(() => w.svc.cancel(o.userId, o.id, since()));
      if (wasMade(o) && o.putAwayAt === null && chance(0.02)) {
        away.add(o.id);
        for (let tabs = pick([1, 1, 2]); tabs > 0; tabs -= 1) calls.push(() => w.svc.putAway(o.userId, o.id));
      }
    }
    // In no particular order, all at the same moment.
    for (let i = calls.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [calls[i], calls[j]] = [calls[j], calls[i]];
    }
    try {
      await Promise.all(calls.map((call) => call()));
    } catch (e) {
      return `${at(step)}: a call failed outright: ${(e as Error).message}`;
    }
    for (const t of there) {
      const o = peek(w, t.id);
      if (o.status === "filled" || (o.status === "filling" && o.fillReportedRef !== null)) continue;
      if (!w.store.all().some((x) => x.fillRef === t.ref)) wrong ??= `order ${t.id}'s own browser named the trade ${t.ref}, which was there, and the order is ${o.status}`;
    }
    there = [];
    const rule = wrong ?? (await broken()) ?? tooLate();
    if (rule) return `${at(step)}: ${rule}`;
    raced.steps += 1;
  }

  // What was still to be said is said; then a day and more of looks.
  w.proofs.down = false;
  for (const d of due.sort((a, b) => a.at - b.at)) {
    w.clock.now = Math.max(w.clock.now, d.at);
    await d.say();
  }
  const rule = (await broken()) ?? (await outlasts(w, broken));
  if (rule) return `${at("after the last")}: ${rule}`;
  const holds = new Set(w.store.all().map((o) => o.fillRef));
  for (const t of named) {
    const o = peek(w, t.id);
    if (holds.has(t.ref)) raced.kept += 1;
    // (Or an earlier slide's, named late, filled the order first.)
    else if (o.status !== "failed" && !w.proofs.confirmed.some((c) => c.orderId === o.id && c.ref === o.fillRef && c.how === "check")) return `${at("after the last")}: the trade ${t.ref} was named in time by order ${t.id}'s own browser, and fills nothing; that order is ${peek(w, t.id).status}`;
  }

  for (const e of w.store.events) {
    if (e.move === "recover") raced.recovered += 1;
    if (e.move === "release") raced.released += 1;
    if (e.move === "fail") raced.failed += 1;
    if (e.move !== "fill") continue;
    if (w.proofs.confirmed.some((c) => c.orderId === e.orderId && c.ref === e.detail && c.how === "check")) raced.named += 1;
    else raced.found += 1;
  }
  const exits = w.store.all().filter((o) => o.parentId !== null);
  raced.exits += exits.length;
  raced.exitFills += exits.filter((o) => o.status === "filled").length;
  raced.overMidSlide += exits.filter((o) => o.expiresAt !== null).length;
  raced.overAtOnce += w.store.all().filter((o) => wasMade(o) && o.putAwayAt === o.closedAt).length;
  raced.splits += w.store.events.filter((e) => e.type === "split").length;
  raced.spared += stood.size + over.size;
  raced.askedAgain += over.size;
  return null;
}

// ─────────────────────────── the closing read ───────────────────────────
// Each of these is a story from the auditors' last reading of the service: a
// stop taken down by another wallet's sale, one held up by an outage, a trade
// that nobody went on looking for.

/** The one slide on a ready order, from this wallet. */
async function slideFrom(w: World, id: string, wallet: string): Promise<Slide> {
  const begun: BegunFill = value(await w.svc.beginFill(peek(w, id).userId, id, { wallet }), "the slide");
  return { id, claimId: begun.claimId, began: slideBegan(w, id) };
}

async function closingRead() {
  await scene("wallets: a buy's own exit is slid from the wallet that bought", async () => {
    // It is an order to sell what that buy brought in. From another wallet it
    // sold the little that one held, and the pair was over with 112 tokens
    // left in the first and nothing watching them.
    for (const [kind, priceUsd] of [["stop-loss", 70], ["take-profit", 140]] as const) {
      const w = world();
      const { buy, tp, sl } = await boughtWith(w, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_1);
      const exit = (kind === "stop-loss" ? sl : tp) as OrderRecord;
      await reach(w, MEME, exit.id, priceUsd);
      const ready = peek(w, exit.id);
      const [lines, asked, reads] = [w.store.events.length, w.proofs.asked.length, w.market.reads.length];
      refusedWith(`its ${kind} from another of the owner's wallets is refused, in words that say what to do`, await w.svc.beginFill("ann", exit.id, { wallet: WALLET_2 }), "OTHER_WALLET", "This order is for your other wallet, so nothing was traded. Switch to that wallet first.");
      check("... before anything is claimed, looked for, priced or written", eq(peek(w, exit.id), ready) && w.store.events.length === lines && w.proofs.asked.length === asked && w.market.reads.length === reads);
      const s = await slideFrom(w, exit.id, WALLET_1);
      check("... from the wallet that bought, it goes on, and the order knows which wallet that was", peek(w, exit.id).fillClaimId === s.claimId && peek(w, exit.id).fillWallet === WALLET_1);
      const t = aTrade(MEME);
      w.advance(3 * SEC);
      w.lands(t.ref, soldTokens(0.28, 100, 25), { wallet: WALLET_1 });
      const done = value(await sent(w, "ann", s, t.txId), "the report");
      check("... and it fills, and the buy is over", done.status === "filled" && peek(w, buy.id).putAwayAt !== null && statusesOf(w, [tp?.id, sl?.id]).split(",").sort().join() === "cancelled,filled", statusesOf(w, [tp?.id, sl?.id]));
    }

    const quiet = world();
    const q = await boughtWith(quiet, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_1);
    await reach(quiet, MEME, (q.sl as OrderRecord).id, 70);
    await slideOn(quiet, "ann", (q.sl as OrderRecord).id);
    check("a slide that names no wallet is taken to be made from the one that bought", peek(quiet, (q.sl as OrderRecord).id).fillWallet === WALLET_1);

    const unsaid = world();
    const u = await boughtWith(unsaid, "ann", MEME);
    await reach(unsaid, MEME, (u.sl as OrderRecord).id, 70);
    refusedWith("where the proof does not say which wallet bought, it is the one the buy was placed for", await unsaid.svc.beginFill("ann", (u.sl as OrderRecord).id, { wallet: WALLET_2 }), "OTHER_WALLET");
    await slideOn(unsaid, "ann", (u.sl as OrderRecord).id);
    check("... and its slide is made from that one", u.buy.filledWallet === null && peek(unsaid, (u.sl as OrderRecord).id).fillWallet === WALLET_1);
    // One from before an order named its wallet: any of the owner's will do.
    const older = world({ between: (real) => ({ ...real, place: (args) => real.place({ ...args, order: { ...args.order, wallet: null } }) }) });
    const its = (await boughtWith(older, "ann", MEME)).sl as OrderRecord;
    await reach(older, MEME, its.id, 70);
    await slideFrom(older, its.id, WALLET_2);
    check("... and where no order says either, any of the owner's will do", its.wallet === null && peek(older, its.id).fillWallet === WALLET_2);

    const own = world();
    const o = await boughtWith(own, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_1);
    own.market.live(MEME, 100);
    const byHand = (await place(own, "ann", MEME, "stop-loss", 75, { wallet: WALLET_2 })).order.id;
    await reach(own, MEME, byHand, 74);
    refusedWith("a stop that its owner placed for their other wallet is for that one, whichever a buy was made from", await own.svc.beginFill("ann", byHand, { wallet: WALLET_1 }), "OTHER_WALLET");
    await slideFrom(own, byHand, WALLET_2);
    check("... and is slid from there", o.buy.filledWallet === WALLET_1 && peek(own, byHand).fillWallet === WALLET_2);
    // So is every order: a buy was placed on the money of that wallet, and a
    // sell on what it held.
    for (const kind of ORDER_KINDS) {
      const any = world();
      const id = await ready(any, "ann", MEME, kind);
      const stands = peek(any, id);
      refusedWith(`a ${kind} is not slid from another wallet than the one it was placed for`, await any.svc.beginFill("ann", id, { wallet: WALLET_2 }), "OTHER_WALLET");
      check("... nothing is written", eq(peek(any, id), stands));
      await slideOn(any, "ann", id);
      check("... and a slide that names none is made from that one", peek(any, id).fillWallet === WALLET_1);
    }

    // An address on Robinhood is the same in whatever letters it is written,
    // and one on Solana is not.
    const hood = world();
    const inLower = "0x00000000000000000000000000000000000000ab";
    const h = await boughtWith(hood, "ann", RH, {}, boughtFor(25, 0.28), inLower);
    await reach(hood, RH, (h.sl as OrderRecord).id, 70);
    await slideFrom(hood, (h.sl as OrderRecord).id, ` ${inLower.toUpperCase().replace("0X", "0x")} `);
    check("a Robinhood address in capital letters is the same wallet", peek(hood, (h.sl as OrderRecord).id).fillWallet === inLower);
    const sol = world();
    const l = await boughtWith(sol, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_1);
    await reach(sol, MEME, (l.sl as OrderRecord).id, 70);
    refusedWith("... and a Solana one in other letters is another wallet", await sol.svc.beginFill("ann", (l.sl as OrderRecord).id, { wallet: WALLET_1.toLowerCase() }), "OTHER_WALLET");

    // The wallet goes with its slide: where the order is for none (a stock's, or
    // one from before an order named its wallet), the next may be made from another.
    const next = world({ between: (real) => ({ ...real, place: (args) => real.place({ ...args, order: { ...args.order, wallet: null } }) }) });
    const n = await ready(next, "ann", MEME, "limit-sell", 110);
    const first = await slideFrom(next, n, WALLET_1);
    value(await nothingSent(next, "ann", first), "the report");
    await slideOn(next, "ann", n);
    check("a later slide that names none does not keep the last one's", peek(next, n).fillWallet === null);
  });

  await scene("wallets: a trade made from another wallet is no slide's, unless it is named", async () => {
    // The stop is slid and its app closed at the prompt. Two minutes later its
    // owner clears, by hand, the little that another wallet holds: "everything
    // there was", and so of any order's size.
    for (const [what, wallet, named, taken] of [
      ["from another wallet than the slide's", WALLET_2, true, false],
      ["... and where the slide named none, from another than the one that bought", WALLET_2, false, false],
      ["from the slide's own wallet", WALLET_1, true, true],
    ] as const) {
      const w = world();
      const { buy, tp, sl } = await boughtWith(w, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_1);
      const stop = (sl as OrderRecord).id;
      await reach(w, MEME, stop, 70);
      if (named) await slideFrom(w, stop, WALLET_1);
      else await slideOn(w, "ann", stop);
      w.advance(2 * MIN);
      w.lands(`sig:${sig(51)}`, soldTokens(0.01, 100, 0.7), { wallet });
      await watchFor(w, 9 * MIN);
      check(
        `a sale by hand of all there was, ${what}: ${taken ? "it is the slide's" : "passed over, and the buy keeps its stop and its take profit"}`,
        taken
          ? peek(w, stop).fillRef === `sig:${sig(51)}` && peek(w, buy.id).putAwayAt !== null
          : peek(w, stop).status === "triggered" && peek(w, stop).attention === "unconfirmed-attempt" && statusesOf(w, [tp?.id]) === "open" && peek(w, buy.id).putAwayAt === null,
        standing(w, stop, buy.id)
      );
    }

    for (const [what, kind, over, size] of [
      ["an order to sell $400, and $5.60 of it sold out of another wallet that is then empty", "limit-sell", { sizePct: undefined, sizeUsd: 400 }, soldTokens(5, 100, 5.6)],
      ["a buy of $100, and one of $100 made by hand from another wallet", "limit-buy", { sizeUsd: 100 }, boughtFor(100, 1)],
    ] as const) {
      const w = world();
      const id = await ready(w, "ann", MEME, kind, undefined, over);
      await slideFrom(w, id, WALLET_1);
      w.advance(MIN);
      w.lands(`sig:${sig(52)}`, size, { side: ORDER_SIDE[kind], wallet: WALLET_2 });
      await watchFor(w, 9 * MIN);
      check(`${what}: not this order's`, peek(w, id).status === "triggered" && peek(w, id).fillRef === null, standing(w, id));
    }

    // Two orders of one size, slid ten seconds apart from two wallets. By the
    // clock the trade is the first one's; by its wallet it is the second's.
    const two = world();
    const [one, other] = await pairReady(two, MEME, "limit-sell", { sizePct: 25 }, { sizePct: 25, wallet: WALLET_2 });
    await slideFrom(two, one, WALLET_1);
    const at = two.clock.now + 4 * SEC;
    two.advance(10 * SEC);
    await slideFrom(two, other, WALLET_2);
    two.lands(`sig:${sig(53)}`, soldShare(25), { at, seenAt: two.clock.now, wallet: WALLET_2 });
    await watchFor(two, MIN);
    check("a trade that would fit either of two slides goes to the one made from its wallet, and at once: the other has no claim on it", peek(two, other).fillRef === `sig:${sig(53)}` && peek(two, one).status === "filling", standing(two, one, other));
    await watchFor(two, 9 * MIN);
    check("... which finds nothing", peek(two, one).status === "triggered" && peek(two, one).fillRef === null, standing(two, one, other));

    // Named, it is that slide's trade whichever wallet it came from: its own
    // browser says so. But a sale that emptied another wallet, of next to
    // nothing of what the order is for, is not what the order was placed to do.
    for (const [what, size, wallet, status] of [
      ["the whole of it, sold from another wallet than the page said", soldTokens(0.28, 60, 20), WALLET_2, "filled"],
      ["next to nothing, all that another wallet held", soldTokens(0.01, 100, 0.7), WALLET_2, "triggered"],
      ["next to nothing, all that its own wallet still held", soldTokens(0.01, 100, 0.7), WALLET_1, "filled"],
    ] as const) {
      const w = world();
      const { sl } = await boughtWith(w, "ann", MEME, {}, boughtFor(25, 0.28), WALLET_1);
      const stop = (sl as OrderRecord).id;
      await reach(w, MEME, stop, 70);
      const s = await slideFrom(w, stop, WALLET_1);
      w.advance(3 * SEC);
      const t = aTrade(MEME);
      w.lands(t.ref, size, { wallet });
      const r = value(await sent(w, "ann", s, t.txId), "the report");
      check(`a trade its own browser named: ${what}: ${status === "filled" ? "it fills the order" : "it does not"}`, r.status === status, standing(w, stop));
    }
  });

  await scene("a pair: one half waits half an hour for the other's slide, and no longer", async () => {
    // The take profit was slid, and nobody can say what came of it: its source
    // does not answer. The price falls to the stop. That one waited for as long
    // as the slide did, which is six hours.
    for (const says of ["its trade has a name", "nothing was said of it"] as const) {
      const w = world();
      const sl = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
      const s = await sliding(w, "ann", MEME, "take-profit", 110);
      w.proofs.down = true;
      if (says === "its trade has a name") {
        w.advance(5 * SEC);
        value(await sent(w, "ann", s, sig(61)), "the report");
      }
      const since = w.clock.now;
      await reach(w, MEME, sl, 79);
      refusedWith(`${says}: the stop waits for it`, await w.svc.beginFill("ann", sl), "BUSY", SLIDE_CHECKING);
      while (w.clock.now + SWEEP_EVERY_MS < since + PRIOR_SLIDE_WAIT_MS) await look(w);
      w.clock.now = since + PRIOR_SLIDE_WAIT_MS;
      const before = w.proofs.asked.length;
      refusedWith("... for exactly half an hour", await w.svc.beginFill("ann", sl), "BUSY", SLIDE_CHECKING);
      check("... which asks nobody anything", w.proofs.asked.length === before);
      w.advance(1);
      const r = await w.svc.beginFill("ann", sl);
      check("... and a millisecond later is slid on, after one more look for the other's trade", r.ok && peek(w, sl).status === "filling" && w.proofs.asked.slice(before).filter((q) => q.order.id === s.id).length === 1, codeOf(r));
      check("... which stands as it did: nothing was concluded about it", peek(w, s.id).status === "filling" && peek(w, s.id).fillClaimId === s.claimId);
    }

    // What that last look finds is what counts.
    for (const [what, size, code, statuses] of [
      ["its trade: the stop has nothing left to do", soldShare(100), "CLOSED", "filled,cancelled"],
      ["that there was none: the stop goes on", null, "ok", "triggered,filling"],
    ] as const) {
      const w = world();
      const sl = (await place(w, "ann", MEME, "stop-loss", 80)).order.id;
      const s = await sliding(w, "ann", MEME, "take-profit", 110);
      w.proofs.down = true;
      await reach(w, MEME, sl, 79);
      w.clock.now = s.began + PRIOR_SLIDE_WAIT_MS;
      if (size) w.lands(`sig:${sig(62)}`, size, { at: s.began + 9 * SEC });
      w.advance(1);
      w.proofs.down = false;
      const reads = w.market.reads.length;
      const r = await w.svc.beginFill("ann", sl);
      check(`the last look finds ${what}`, codeOf(r) === code && statusesOf(w, [s.id, sl]) === statuses && (r.ok || w.market.reads.length === reads), `${codeOf(r)}: ${standing(w, s.id, sl)}`);
    }

    // Two seconds into its slide, and half an hour after an older one: it is
    // THIS slide that is waited for.
    const again = world();
    const stop = (await place(again, "ann", MEME, "stop-loss", 80)).order.id;
    const old = await sliding(again, "ann", MEME, "take-profit", 110);
    value(await nothingSent(again, "ann", old), "the report");
    await watchFor(again, 40 * MIN);
    await slideOn(again, "ann", old.id);
    await reach(again, MEME, stop, 79);
    refusedWith("a new slide on the other half is waited for from its own beginning", await again.svc.beginFill("ann", stop), "BUSY", SLIDE_CHECKING);
  });

  await scene("five slides whose source says nothing keep a sixth waiting half an hour, not six", async () => {
    const w = world();
    const five: string[] = [];
    for (let i = 0; i < MAX_SLIDES_IN_FLIGHT; i += 1) five.push((await place(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 20 * 2 ** i })).order.id);
    w.market.live(MEME, 89);
    for (let i = 0; i < 4; i += 1) await look(w);
    const stop = await ready(w, "ann", GRAD, "stop-loss", 80);
    w.proofs.down = true;
    let first = 0;
    for (const [i, id] of five.entries()) {
      const s = await slideOn(w, "ann", id);
      w.advance(SEC);
      value(await sent(w, "ann", s, sig(70 + i)), "the report");
      first ||= w.clock.now;
      w.advance(SEC);
    }
    refusedWith("five are being checked, and the stop has to wait", await w.svc.beginFill("ann", stop), "BUSY", SLIDE_TOO_MANY);
    w.clock.now = first + PRIOR_SLIDE_WAIT_MS;
    refusedWith("... for half an hour from what was last said of the first of them", await w.svc.beginFill("ann", stop), "BUSY", SLIDE_TOO_MANY);
    w.advance(1);
    const r = await w.svc.beginFill("ann", stop);
    check("... and not a millisecond longer, though all five are still being checked", r.ok && five.every((id) => peek(w, id).status === "filling"), codeOf(r));
  });

  await scene("a cancel does not take another order's trade", async () => {
    // Two buys of $100, both slid and both apps closed. One of them bought, and
    // its chain shows it ten minutes later. The owner cancels the other.
    for (const [whose, at] of [["the one that is kept", 35 * SEC], ["the one that is cancelled", 4 * SEC]] as const) {
      const w = world();
      const [gone, kept] = await pairReady(w, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
      const a = await slideOn(w, "ann", gone);
      w.advance(30 * SEC);
      await slideOn(w, "ann", kept);
      w.lands(`sig:${sig(80)}`, worth(100), { side: "buy", at: a.began + at, seenAt: a.began + 10 * MIN });
      while (w.clock.now < a.began + 9.5 * MIN) await look(w);
      if (statusesOf(w, [gone, kept]) !== "triggered,triggered") throw new Error(`the two slides were not let go: ${standing(w, gone, kept)}`);
      w.clock.now = a.began + 10 * MIN + SEC;
      const r = await w.svc.cancel("ann", gone);
      if (whose === "the one that is kept") {
        check("the trade is the other's: the cancel goes through and leaves it", r.ok && r.value.status === "cancelled" && peek(w, gone).fillRef === null, codeOf(r));
        refusedWith("... and the other is not bought a second time", await w.svc.beginFill("ann", kept), "ALREADY_FILLED");
        check("... it is filled by its own", peek(w, kept).fillRef === `sig:${sig(80)}`, standing(w, gone, kept));
      } else {
        refusedWith("the trade is its own: the cancel is told that it has bought", r, "ALREADY_FILLED");
        check("... and the other is left as it was", peek(w, gone).fillRef === `sig:${sig(80)}` && peek(w, kept).status === "triggered" && peek(w, kept).fillRef === null, standing(w, gone, kept));
      }
    }

    // The other was slid seconds later, and its app has said nothing yet: it
    // may still name that trade as its own. That is known within minutes, and
    // nothing is cancelled over it until then.
    const w = world();
    const [gone, kept] = await pairReady(w, MEME, "limit-buy", { sizeUsd: 100 }, { sizeUsd: 100 });
    const a = await slideOn(w, "ann", gone);
    w.lands(`sig:${sig(81)}`, worth(100), { side: "buy", at: a.began + 4 * SEC, seenAt: a.began + 10 * SEC });
    w.advance(8 * SEC);
    const b = await slideOn(w, "ann", kept);
    w.advance(4 * SEC);
    value(await nothingSent(w, "ann", a), "the first's report");
    while (w.clock.now < a.began + FILL_LANDING_MS.launch + 2 * MIN) await look(w);
    check("(minutes on, nobody has said whose trade it is)", statusesOf(w, [gone, kept]) === "triggered,filling", standing(w, gone, kept));
    refusedWith("another slide may still name the trade: the cancel waits", await w.svc.cancel("ann", gone), "BUSY", SLIDE_CHECKING);
    value(await nothingSent(w, "ann", b), "the second's report");
    refusedWith("... that one's app says that it sent nothing: the trade is this one's, and it has bought", await w.svc.cancel("ann", gone), "ALREADY_FILLED");
    check("... and the other is ready as before", peek(w, gone).fillRef === `sig:${sig(81)}` && peek(w, kept).status === "triggered" && peek(w, kept).fillRef === null, standing(w, gone, kept));
  });

  await scene("a stop that was given up on, and the one placed since", async () => {
    // A stop for half is slid, its phone freezes with the sale gone out, and
    // its source does not answer for six hours: the order ends as unconfirmed.
    // Its owner places a new one for what is left. Then the phone wakes.
    const w = world();
    const tp = (await place(w, "ann", MEME, "take-profit", 150)).order.id;
    const s = await sliding(w, "ann", MEME, "stop-loss", 80, { sizePct: 50 });
    w.advance(3 * SEC);
    const madeAt = w.clock.now;
    w.proofs.down = true;
    while (peek(w, s.id).status === "filling") await look(w, 10 * MIN);
    check("(six hours on it is given up on, and its slide has an end)", peek(w, s.id).status === "failed" && peek(w, s.id).fillEndedAt === s.began + FILL_CLAIM_TTL_MS, standing(w, s.id));
    w.proofs.down = false;
    w.market.live(MEME, 100);
    await look(w);
    const since = (await place(w, "ann", MEME, "stop-loss", 70)).order.id;
    w.advance(20 * MIN);
    w.lands(`sig:${sig(90)}`, soldTokens(5, 50), { at: madeAt });
    const late = value(await sent(w, "ann", s, sig(90)), "the late report");
    check("its trade fills it after all, and its take profit ends with it", late.status === "filled" && peek(w, tp).closeReason === "partner-filled", standing(w, s.id, tp));
    check("... and the stop placed since stands: it is about what is left", peek(w, since).status === "open", standing(w, since));
    w.market.live(MEME, 50);
    await look(w);
    await look(w);
    check("... and rings when it is reached", peek(w, since).status === "triggered" && bellsOf(w, since).length === 1);
  });

  await scene("a look for a let-go slide's trade that was put off is still to be made", async () => {
    // Five slides inside a minute, all silent, all bought, and a chain that
    // shows it twenty minutes later. Three to an account and look: the two put
    // off were due no more a quarter of a minute later, and were never looked
    // for again.
    const w = world();
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push((await place(w, "ann", MEME, "limit-buy", 90 - i / 100, { sizeUsd: 50 * 2 ** i, slPct: -10 })).order.id);
    w.market.live(MEME, 85);
    for (let i = 0; i < 4; i += 1) await look(w);
    const began = w.clock.now;
    for (const [i, id] of ids.entries()) {
      await slideOn(w, "ann", id);
      w.lands(`sig:${sig(100 + i)}`, worth(50 * 2 ** i), { side: "buy", at: w.clock.now + SEC, seenAt: began + 20 * MIN });
      w.advance(5 * SEC);
    }
    const filledAt = new Map<string, number>();
    while (w.clock.now < began + 60 * MIN) {
      await look(w);
      for (const id of ids) if (peek(w, id).status === "filled" && !filledAt.has(id)) filledAt.set(id, w.clock.now);
    }
    const after = ids.map((id) => (filledAt.has(id) ? ((filledAt.get(id) as number) - began) / MIN : null));
    check("all five are found, the last of them within moments of the first", after.every((m) => m !== null && m <= 22) && ids.every((id) => exitOf(w, id, "stop-loss") !== null), show(after));

    // An order that was let go looks for its trade again, and finds one that
    // another's slide may still name. Its look is due until that one is over, and
    // it goes last: three such orders took this account's three turns in every
    // look, and the slides they waited for had none for six hours.
    const fall = world({ limitsPerAsset: null });
    const three: { landed: number; own: string; ref: string }[] = [];
    for (const asset of [MEME, GRAD, RH]) {
      const from = walletsOn(asset)[0];
      const { sl } = await boughtWith(fall, "ann", asset, { wallet: from }, boughtFor(25, 0.28), from);
      const its = (sl as OrderRecord).id;
      wallet(fall, 1_000, 0.55, asset);
      const own = (await place(fall, "ann", asset, "stop-loss", 72, { wallet: from })).order.id;
      await reach(fall, asset, its, 71);
      if (peek(fall, own).status !== "triggered") await look(fall);
      const declined = await slideFrom(fall, its, from);
      fall.advance(2 * SEC);
      await slideFrom(fall, own, from);
      fall.advance(SEC);
      const ref = aTrade(asset).ref;
      three.push({ landed: fall.lands(ref, soldTokens(0.27, (100 * 0.27) / 0.55, 20), { wallet: from, asset }), own, ref });
      wallet(fall, 1_000, 0.28, asset);
      fall.advance(2 * SEC);
      value(await nothingSent(fall, "ann", declined, "declined"), "the report");
    }
    const until = fall.clock.now + 10 * MIN;
    const found = new Map<string, number>();
    while (fall.clock.now < until) {
      for (const asset of [MEME, GRAD, RH]) fall.market.live(asset, 71);
      await look(fall);
      for (const { own, ref } of three) if (peek(fall, own).fillRef === ref && !found.has(own)) found.set(own, fall.clock.now);
    }
    check("three that wait for another's slide go behind those three slides, which are settled in minutes", three.every(({ own, landed }) => (found.get(own) ?? Number.POSITIVE_INFINITY) - landed < 6 * MIN), show(three.map(({ own, landed }) => ((found.get(own) ?? Number.NaN) - landed) / MIN)));

    // Last, but not before its time: at one, two and four minutes, as ever.
    const inTurn = world({ limitsPerAsset: 3 });
    const beside = (await place(inTurn, "ann", MEME, "limit-buy", 90, { sizeUsd: 400 })).order.id;
    const early = await sliding(inTurn, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    await reach(inTurn, MEME, beside, 90);
    await leftUnsettled(inTurn, "ann", early);
    inTurn.market.live(MEME, 90);
    await slideOn(inTurn, "ann", beside);
    const before = inTurn.proofs.asked.length;
    await watchFor(inTurn, 6 * MIN);
    const looks = inTurn.proofs.asked.slice(before).filter((a) => a.order.id === early.id).length;
    check("beside a slide of its owner's it is looked for no oftener than without one", looks === 3 && peek(inTurn, beside).status === "filling", `${looks}: ${standing(inTurn, beside)}`);
    // And a stranger's slide there is nothing to it: the longest due goes first.
    const crowd = world();
    const bobs = (await place(crowd, "bob", MEME, "limit-buy", 90, { sizeUsd: 100 })).order.id;
    const anns = await sliding(crowd, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    await reach(crowd, MEME, bobs, 90);
    await leftUnsettled(crowd, "ann", anns);
    crowd.market.live(MEME, 90);
    await slideOn(crowd, "bob", bobs);
    await look(crowd, 40 * SEC);
    const from = crowd.proofs.asked.length;
    await look(crowd, 35 * SEC);
    const turns = crowd.proofs.asked.slice(from).map((a) => a.order.id);
    check("... and beside a stranger's it goes by how long it has been due", eq(turns, [anns.id, bobs]), show([turns, anns.id, bobs]));
    // Nor is one of its owner's that has named its trade: nothing waits for that.
    const told = world({ limitsPerAsset: 3 });
    const named = (await place(told, "ann", MEME, "limit-buy", 90, { sizeUsd: 400 })).order.id;
    const nameless = await sliding(told, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    await leftUnsettled(told, "ann", nameless);
    told.market.live(MEME, 90);
    const later = await slideOn(told, "ann", named);
    value(await sent(told, "ann", later, sig(77)), "the report of a trade the chain does not show yet");
    // A named one is asked about every ten seconds, the other a minute after it was over.
    await look(told, 55 * SEC);
    const start = told.proofs.asked.length;
    await look(told, 12 * SEC);
    const went = told.proofs.asked.slice(start).map((a) => a.order.id);
    check("... and so it does beside one of its owner's that has named its trade", eq(went, [nameless.id, named]), show([went, nameless.id, named]));

    // One among many: twenty-four other slides that cannot be settled, each
    // asked about twice a minute, and a source that takes a second to answer.
    const full = world();
    const lost = await sliding(full, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    full.lands(`sig:${sig(120)}`, worth(100), { side: "buy", at: lost.began + SEC, seenAt: lost.began + 10 * MIN });
    for (let i = 0; i < 24; i += 1) {
      const id = await ready(full, `user-${Math.floor(i / 3)}`, GRAD, "limit-buy", 90, { sizeUsd: 30 + i });
      full.proofs.ofOrder.set(id, LISTED_NOT_SHOWN);
      await slideOn(full, `user-${Math.floor(i / 3)}`, id);
      full.market.live(GRAD, 100);
    }
    full.proofs.pace = async () => full.advance(SEC);
    let putOff = 0;
    while (full.clock.now < lost.began + 40 * MIN && peek(full, lost.id).status !== "filled") putOff += (await look(full)).deferred;
    check("one whose turn is put off again and again is found all the same, as the longest waiting", peek(full, lost.id).fillRef === `sig:${sig(120)}` && putOff > 24 && full.clock.now - lost.began < 20 * MIN, `${standing(full, lost.id)}, ${((full.clock.now - lost.began) / MIN).toFixed(1)} min, ${putOff} put off`);

    // One that this account had no more searches for was not made.
    const spent = world();
    const more = await ready(spent, "ann", RH, "limit-sell", 110);
    const u = await unsettledSlide(spent, "ann", MEME, "limit-buy", 90, { sizeUsd: 100 });
    spent.lands(`sig:${sig(130)}`, worth(100), { side: "buy", at: u.began + 9 * SEC, seenAt: u.over + 150 * SEC });
    while (spent.clock.now < u.over + 4 * MIN - SWEEP_EVERY_MS) await look(spent);
    await spendSearches(spent, more);
    await look(spent);
    check("(four minutes after the slide was over, with no searches left)", peek(spent, u.id).status === "triggered" && peek(spent, u.id).fillRef === null, standing(spent, u.id));
    spent.advance(MIN);
    await look(spent);
    check("a look that could not be made is made as soon as it can be, and not only when the next one is due", peek(spent, u.id).fillRef === `sig:${sig(130)}`, standing(spent, u.id));
  });

  await scene("an end date that comes when the last look cannot be made", async () => {
    // Its trade shows two minutes before its end, and its owner's searches for
    // that minute are used up. It ended, with the trade it had made on chain.
    const w = world();
    const spare = await ready(w, "ann", RH, "limit-sell", 110);
    const s = await unsettledSlide(w, "ann", MEME, "limit-buy", 90, { sizeUsd: 100, slPct: -10, expiresAt: w.clock.now + 60 * MIN });
    const end = peek(w, s.id).expiresAt as number;
    w.lands(`sig:${sig(140)}`, worth(100), { side: "buy", at: s.began + 9 * SEC, seenAt: end - 2 * MIN });
    while (w.clock.now < end - SWEEP_EVERY_MS) await look(w);
    w.clock.now = end + FILL_DISCOVER_EVERY_MS;
    await spendSearches(w, spare);
    const looked = w.proofs.asked.length;
    await w.svc.sweep();
    check("it is not ended over a slide that nobody could look for", w.proofs.asked.length === looked && isLive(peek(w, s.id).status) && peek(w, s.id).fillRef === null, standing(w, s.id));
    w.advance(MIN);
    await look(w);
    check("... and a minute later its trade fills it, and its stop begins", peek(w, s.id).fillRef === `sig:${sig(140)}` && exitOf(w, s.id, "stop-loss")?.status === "open", standing(w, s.id));

    // Nor by its owner, who slides on it again after that date. (A sell: half
    // an hour on, its slide no longer waits for the last one's trade.)
    const again = world();
    const sale = await sliding(again, "ann", MEME, "limit-sell", 110, { sizePct: 100, expiresAt: again.clock.now + 45 * MIN });
    again.advance(5 * SEC);
    again.lands(`sig:${sig(142)}`, soldShare(100));
    again.proofs.down = true;
    value(await nothingSent(again, "ann", sale), "the report");
    await watchFor(again, 46 * MIN);
    check("(its date has passed, and the chain has not answered since its slide)", peek(again, sale.id).status === "triggered" && again.clock.now > (peek(again, sale.id).expiresAt as number), standing(again, sale.id));
    refusedWith("a slide on it is told that the last one is being checked", await again.svc.beginFill("ann", sale.id), "BUSY", SLIDE_CHECKING);
    check("... and does not end it either", peek(again, sale.id).status === "triggered", standing(again, sale.id));
    again.proofs.down = false;
    await watchFor(again, MIN);
    check("... so its trade fills it when the chain answers", peek(again, sale.id).fillRef === `sig:${sig(142)}`, standing(again, sale.id));

    // Its own last slide can be looked for, and made no trade; the one of the
    // take profit it is paired with cannot. That is no reason to keep it.
    const pair = world();
    const above = (await place(pair, "ann", MEME, "take-profit", 110)).order.id;
    const below = (await place(pair, "ann", MEME, "stop-loss", 90, { expiresAt: pair.clock.now + 70 * MIN })).order.id;
    await reach(pair, MEME, above, 110);
    await leftUnsettled(pair, "ann", await slideOn(pair, "ann", above));
    pair.advance(35 * MIN);
    await reach(pair, MEME, below, 90);
    await leftUnsettled(pair, "ann", await slideOn(pair, "ann", below));
    pair.clock.now = (peek(pair, below).expiresAt as number) + SEC;
    check("(both unsettled, and the stop's end date is over)", [above, below].every((id) => isLive(peek(pair, id).status) && peek(pair, id).attention !== null), standing(pair, above, below));
    pair.proofs.ofOrder.set(above, SOURCE_DOWN);
    refusedWith("a slide on it finds that the last one made no trade: it has ended", await pair.svc.beginFill("ann", below), "CLOSED");
    check("... whatever nobody can say of the other", peek(pair, below).status === "expired" && isLive(peek(pair, above).status), standing(pair, above, below));

    // Nor over a trade that a slide in flight may be about to name.
    const two = world();
    const [ending, flying] = await pairReady(two, MEME, "limit-buy", { sizeUsd: 100, expiresAt: two.clock.now + 30 * MIN }, { sizeUsd: 100 });
    const date = peek(two, ending).expiresAt as number;
    while (two.clock.now < date - 3 * MIN) await look(two);
    await leftUnsettled(two, "ann", await slideOn(two, "ann", ending));
    const other = await slideOn(two, "ann", flying);
    two.advance(2 * SEC);
    two.lands(`sig:${sig(141)}`, worth(100), { side: "buy" });
    two.clock.now = date;
    await two.svc.sweep();
    check("one like it was slid on since, and may still name that trade: the end waits", isLive(peek(two, ending).status) && peek(two, flying).status === "filling", standing(two, ending, flying));
    value(await sent(two, "ann", other, sig(141)), "the other's report");
    await look(two, FILL_DISCOVER_EVERY_MS);
    check("... until it has: then this one ends, with nothing", peek(two, flying).fillRef === `sig:${sig(141)}` && peek(two, ending).status === "expired", standing(two, ending, flying));
  });
}

/** This account's searches for the minute, all used up: a slide on another
 *  order of its own (a ready one), declined and made again until it is told to
 *  wait. */
async function spendSearches(w: World, id: string): Promise<void> {
  const { userId } = peek(w, id);
  for (let i = 0; i <= SEARCHES_PER_MINUTE; i += 1) {
    const r = await w.svc.beginFill(userId, id);
    if (!r.ok) {
      if (r.refusal.code !== "BUSY") throw new Error(`the searches were not used up: ${r.refusal.code}`);
      return;
    }
    value(await w.svc.reportFill(userId, id, { claimId: r.value.claimId, outcome: "nothing-sent" }), "the report");
  }
  throw new Error("the searches were never used up");
}

// ─────────────────────────── one wallet that moves ───────────────────────────
//
// One owner, one token, one wallet, and what is in it MOVES with every trade
// that lands, as the engine makes it. Prompts are left lying and signed late,
// reports are lost or wrong, searches cannot be made, the wallet's node is some
// seconds behind. Every sale that is no buy's own is held against what was truly
// the owner's own at that moment: what is there, less what each buy with a plan
// brought in and has not sold.

interface Walk {
  what: string;
  /** Limit orders to the token. */
  limits: number | null;
  /** The chance that a report is lost, or says that nothing was sent when it was. */
  lost: number;
  /** ... that a search cannot be made. */
  unread: number;
  /** ... that the wallet's node is behind. */
  behind: number;
  /** ... that a limit buy carries no plan of its own. */
  plain: number;
  /** What the token keeps of every transfer, as a part of it. */
  keeps: number;
  /** Trades by hand beside them. */
  byHand: boolean;
}

async function aWalletThatMoves(seed: number, how: Walk, met: Map<string, number>): Promise<string | null> {
  const rand = prng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const chance = (p: number) => rand() < p;
  const w = world({ limitsPerAsset: how.limits });
  const began = w.clock.now;
  let first: string | null = null;
  const broken = (what: string) => (first ??= `${what} (${how.what}, seed ${seed}, ${Math.round((w.clock.now - began) / SEC)} s in)`);
  const count = (what: string) => met.set(what, (met.get(what) ?? 0) + 1);

  const key = assetKey(MEME);
  let held = 0;
  const was: { at: number; held: number }[] = [];
  const holds = (n: number) => {
    held = n;
    was.push({ at: w.clock.now, held });
    w.purse.tokens.set(key, held);
  };
  holds(3);
  let price = 100;
  w.market.live(MEME, price);
  /** What each buy with a plan brought in, and has not sold: by the buy's id. */
  const brought = new Map<string, number>();
  const stands = (id: string) => (peek(w, id).status === "filled" ? w.store.all().some((o) => o.parentId === id && isLive(o.status)) : isLive(peek(w, id).status));
  const own = () => Math.max(0, held - [...brought].reduce((sum, [id, n]) => sum + (stands(id) ? n : 0), 0));
  /** So little that it is what a sale of "all of it" leaves behind. */
  const crumb = () => held * 0.006 + 1e-9;

  interface Flight {
    id: string;
    claimId: string;
    plan: BegunFill["plan"];
    tx: { txId: string; ref: string };
    landsAt: number | null;
    /** What its browser will say, and when. */
    says: "sent" | "nothing-sent" | null;
    saysAt: number | null;
  }
  const flights: Flight[] = [];

  const land = (f: Flight) => {
    f.landsAt = null;
    const o = peek(w, f.id);
    const before = held;
    const { sizing } = f.plan;
    const there = { at: w.clock.now, seenAt: w.clock.now, wallet: WALLET_1 };
    if ("usd" in sizing) {
      const tokens = (sizing.usd / price) * (1 - how.keeps);
      if (o.tpPct !== null || o.slPct !== null) brought.set(o.id, tokens);
      holds(before + tokens);
      w.lands(f.tx.ref, boughtFor(sizing.usd, tokens), { side: "buy", ...there });
      return count("bought");
    }
    const sold = "tokens" in sizing ? tokensToSell(sizing.tokens, before) : (before * sizing.pct) / 100;
    if (!(sold > 0)) {
      // Its engine finds nothing to sell, and says so.
      f.says = "nothing-sent";
      f.saysAt = w.clock.now;
      return;
    }
    if (o.parentId === null) {
      if (sold > own() + crumb()) broken(`a ${o.kind} sold ${sold} of the ${before} there were, and only ${own()} were the owner's own`);
      count("sold of the rest");
    } else {
      brought.delete(o.parentId);
      count("sold by a buy's own");
    }
    holds(before - sold < 1e-9 ? 0 : before - sold);
    if (held === 0) brought.clear();
    const reached = sold * (1 - how.keeps);
    w.lands(f.tx.ref, soldTokens(reached, (100 * reached) / before, reached * price, held / before), { side: "sell", ...there });
  };
  /** Is every sale written down as the order's that made it? (Not asked of two
   *  that are for a share, or for about one count: nobody can tell those.) */
  const rightly = () => {
    for (const o of w.store.all()) {
      const by = o.fillRef === null ? undefined : flights.find((f) => f.tx.ref === o.fillRef);
      const count = tokensOf(o);
      if (!by || by.id === o.id || count === null || !("tokens" in by.plan.sizing)) continue;
      if (Math.abs(by.plan.sizing.tokens / count - 1) > 0.05) broken(`a sale of ${by.plan.sizing.tokens} was written down as that of the ${o.kind} that was for ${count}`);
    }
  };
  const say = async (f: Flight) => {
    const outcome = f.says as "sent" | "nothing-sent";
    f.saysAt = null;
    w.proofs.down = chance(how.unread);
    await w.svc.reportFill("ann", f.id, { claimId: f.claimId, outcome, ...(outcome === "sent" ? { txId: f.tx.txId } : {}) });
    w.proofs.down = false;
  };
  /** Time goes on, and what is due in it happens in its order. */
  const pass = async (ms: number) => {
    const until = w.clock.now + ms;
    for (;;) {
      const due = flights
        .flatMap((f) => [
          { at: f.landsAt ?? Infinity, run: async () => land(f) },
          { at: f.saysAt ?? Infinity, run: () => say(f) },
        ])
        .sort((a, b) => a.at - b.at)[0];
      if (!due || due.at > until) break;
      w.clock.now = Math.max(w.clock.now, due.at);
      await due.run();
    }
    w.clock.now = until;
  };

  const slide = async (o: OrderRecord) => {
    const ofTheRest = ORDER_SIDE[o.kind] === "sell" && o.parentId === null;
    const rest = own();
    w.proofs.down = chance(how.unread);
    if (chance(how.behind)) {
      const asOf = w.clock.now - pick([300, 1_500, 4_000]);
      w.purse.asOf = asOf;
      w.purse.tokens.set(key, (was.filter((x) => x.at <= asOf).pop() ?? was[0]).held);
    }
    const r = await w.svc.beginFill("ann", o.id, { wallet: WALLET_1 });
    w.proofs.down = false;
    w.purse.asOf = null;
    w.purse.tokens.set(key, held);
    if (!r.ok) {
      if (ofTheRest) count(r.refusal.code);
      if (ofTheRest && r.refusal.code === "NOTHING_TO_SELL" && rest > crumb()) broken(`a ${o.kind} was told that there was nothing of the owner's own, and ${rest} of ${held} were`);
      return;
    }
    const { plan, claimId } = r.value;
    if (ofTheRest) {
      const due = (rest * (o.sizePct ?? 100)) / 100;
      const handed = "tokens" in plan.sizing ? plan.sizing.tokens : "pct" in plan.sizing ? (held * plan.sizing.pct) / 100 : Number.NaN;
      if (!(Math.abs(handed - due) <= crumb())) broken(`a ${o.kind} was handed ${handed} of the ${held} there were, and ${due} was its share of the owner's own`);
      count("tokens" in plan.sizing ? "handed a count" : "handed a share");
    }
    // One in six is not signed; one in six of the rest only after a while.
    const lands = chance(5 / 6) ? w.clock.now + Math.round((chance(5 / 6) ? 1 + rand() * 5 : 20 + rand() * 90) * SEC) : null;
    const lost = lands !== null ? chance(how.lost) : chance(0.5);
    // Named about a second before it lands, or some seconds after. Its browser
    // gives a slow one up, and says that nothing was sent.
    const wrong = lands !== null && lost && chance(0.4);
    flights.push({
      id: o.id,
      claimId,
      plan,
      tx: aTrade(MEME),
      landsAt: lands,
      says: wrong || lands === null ? "nothing-sent" : "sent",
      saysAt: lost && !wrong ? null : lands === null ? w.clock.now + Math.round((2 + rand() * 20) * SEC) : lands + Math.round((chance(0.7) && !wrong ? -rand() : rand() * 8) * SEC),
    });
  };

  for (let i = 0; i < 220 && first === null; i += 1) {
    const act = rand();
    if (act < 0.1) {
      const [kind, level] = chance(0.5) ? (["stop-loss", price * (1 - pick([0.05, 0.1, 0.15]))] as const) : (["take-profit", price * (1 + pick([0.05, 0.1, 0.2]))] as const);
      const r = await w.svc.place("ann", body(MEME, kind, level, { sizePct: chance(0.8) ? 100 : 50 }));
      if (!r.ok && r.refusal.code === "NOTHING_TO_SELL" && own() > crumb()) broken(`a ${kind} was not kept for want of anything to sell, and ${own()} of ${held} were the owner's own`);
    } else if (act < 0.2) {
      const plan = chance(how.plain) ? {} : { tpPct: pick([10, 25, null]), slPct: -10 };
      // (Never two at once for one amount. Where neither's browser has said
      // anything, nobody can tell whose of them a trade is.)
      const sizes = [50, 100, 200, 400].filter((usd) => !w.store.all().some((o) => isLive(o.status) && o.sizeUsd === usd));
      await w.svc.place("ann", body(MEME, "limit-buy", price * (1 - pick([0.05, 0.1, 0.15])), { sizeUsd: pick(sizes), ...plan }));
    } else if (act < 0.24) {
      await w.svc.place("ann", body(MEME, "limit-sell", price * (1 + pick([0.05, 0.1])), { sizePct: pick([50, 100]) }));
    } else if (act < 0.4) {
      price = Math.max(20, Math.min(400, price * (1 + pick([-0.12, -0.07, -0.04, 0.04, 0.07, 0.12]))));
      w.market.live(MEME, price);
    } else if (act < 0.62) {
      await look(w, 0);
    } else if (how.byHand && act < 0.64) {
      const all = w.store.all();
      if (chance(0.5)) holds(held + 1);
      else if (flights.every((f) => f.landsAt === null) && !all.some((o) => isLive(o.status) && (o.status === "filling" || o.attention !== null))) {
        // Everything is sold on the page, which puts the buys away and takes the
        // orders over it down; and then some is bought again. (Not in the middle
        // of a slide: a page can put nothing away before that is over.)
        holds(0);
        brought.clear();
        for (const o of all) {
          if (o.kind === "limit-buy" && o.status === "filled" && o.putAwayAt === null) await w.svc.putAway("ann", o.id);
          if (o.parentId === null && ORDER_SIDE[o.kind] === "sell" && isLive(o.status)) await w.svc.cancel("ann", o.id);
        }
        holds(3);
      }
    } else {
      const ready = w.store.all().filter((o) => o.status === "triggered");
      if (ready.length > 0) await slide(pick(ready));
    }
    await pass(Math.round((chance(0.7) ? 1 + rand() * 4 : 5 + rand() * 25) * SEC));
    rightly();
    if (held < 0.05 && chance(0.3)) {
      // Some is bought by hand. Nobody but the wallet knows of that, so the next
      // slide is no sooner than every node of it can show it.
      holds(3);
      await pass(5 * SEC);
    }
  }
  return first;
}

async function seededRuns() {
  const asked = process.argv[2] ? Number(process.argv[2]) : Number.NaN;
  const one = Number.isFinite(asked);
  const times = Math.max(1, Math.floor(Number(process.env.ORDER_RUNS)) || 1);
  const some = (n: number) => (one ? [asked] : Array.from({ length: n * times }, (_, i) => 20261223 + i * 7919));
  const again = "(run it again with: npx tsx src/lib/orders/service.check.ts <seed>)";
  /** Each seed through one of the runs; the first rule each of them broke. */
  const through = async (seeds: readonly number[], run: (seed: number) => Promise<string | null>) => {
    const broke: string[] = [];
    for (const seed of seeds) {
      const first = await run(seed);
      if (first) broke.push(first);
    }
    return broke;
  };

  const alone = some(72);
  const STEPS = 400;
  const reached: Reached = { steps: 0, statuses: new Set(), reasons: new Set(), answers: new Set(), replays: 0, replaced: 0, changed: 0, partnerCancels: 0, bells: 0, injected: 0, sameSlide: 0, pairLooks: 0, afterEnd: 0, foundLater: 0, named: 0, found: 0, late: 0, over: 0, before: 0, repeats: 0, exits: 0, exitFills: 0, putAway: 0, soldByOwn: 0, soldWhole: 0, endedLater: 0, overAtOnce: 0, pairOver: 0, besidePair: 0, besideCarried: 0, besideSell: 0, toldByPair: 0, toldByCarried: 0, toldBySell: 0, stoodFor: 0, askedAgain: 0, olderWishes: 0, changedFirst: 0, splits: 0, splitReady: 0, unfunded: 0, counted: 0, besidePlan: 0, heldInTheWay: 0, foundSold: 0 };
  const broken = await through(alone, (seed) => seededRun(seed, STEPS, reached));
  check(`${alone.length} seeded runs of ${STEPS} steps, one call at a time: every rule held after every step`, broken.length === 0, `${broken.length} runs broke a rule; the first: ${broken[0]} ${again}`);

  const together = some(32);
  const RACE_STEPS = 250;
  const raced: Raced = { steps: 0, slides: 0, trades: 0, named: 0, found: 0, recovered: 0, released: 0, failed: 0, already: 0, busy: 0, kept: 0, outages: 0, byHand: 0, short: 0, lateNames: 0, endedNames: 0, swapped: 0, exits: 0, exitFills: 0, overMidSlide: 0, overAtOnce: 0, otherWallet: 0, splits: 0, changed: 0, tooLateToChange: 0, spared: 0, askedAgain: 0, heldUp: 0 };
  const tangled = await through(together, (seed) => seededRace(seed, RACE_STEPS, raced));
  check(`${together.length} seeded runs of ${RACE_STEPS} steps, several calls at once: every rule held, no order was offered a second slide on top of its own trade, and no trade that was named in time went unclaimed`, tangled.length === 0, `${tangled.length} runs broke a rule; the first: ${tangled[0]} ${again}`);

  const short = some(3);
  const LOOKS = 40;
  const cut: Cut = { looks: 0, cut: 0, onward: 0, restarted: 0, placed: 0, ended: 0, ready: 0, filled: 0, deferred: 0, longest: 0 };
  const missed = await through(short, (seed) => seededLooks(seed, LOOKS, cut));
  check(`${short.length} seeded runs of ${LOOKS} looks cut short anywhere, over a thousand orders and more: every order had its turn, and no look met one twice or went on for ever`, missed.length === 0, `${missed.length} runs broke a rule; the first: ${missed[0]} ${again}`);

  const usual = { limits: null, lost: 0.25, unread: 0.2, behind: 0, plain: 0.15, keeps: 0, byHand: false };
  const walks: Walk[] = [
    { ...usual, what: "one limit order" },
    { ...usual, what: "one, of a token that keeps a cut of every transfer", keeps: 0.03 },
    { ...usual, what: "one, and trades by hand", byHand: true },
    { ...usual, what: "one, and a wallet that is read behind its chain", behind: 0.4, plain: 0 },
    // (Not with a wallet read behind its chain, too: what that needs is said
    // where the number is, at MAX_LIMIT_ORDERS_PER_ASSET.)
    { ...usual, what: "three limit orders", limits: 3 },
  ];
  const moved = new Map<string, number>();
  const paths = some(24);
  for (const walk of walks) {
    const wrong = await through(paths, (seed) => aWalletThatMoves(seed, walk, moved));
    check(`${paths.length} walks with a wallet that moves (${walk.what}): every sale was of what was the owner's own, all of its share of it, and written down as its own order's, and nobody was told that there was none`, wrong.length === 0, `${wrong.length} went wrong; the first: ${wrong[0]} ${again}`);
  }
  if (one) return;

  // A run that never got anywhere proves nothing: say what these reached.
  check("... and enough was met on them", ["bought", "sold of the rest", "sold by a buy's own", "handed a count", "handed a share", "BUSY"].every((what) => (moved.get(what) ?? 0) >= 40), show(Object.fromEntries(moved)));
  check("the runs took every step they were given", reached.steps === alone.length * STEPS && raced.steps === together.length * RACE_STEPS && cut.looks === short.length * LOOKS, `${reached.steps}, ${raced.steps} and ${cut.looks}`);
  const statuses: OrderStatus[] = ["open", "triggered", "filling", "filled", "failed", "cancelled", "expired"];
  check("orders were seen in every status", statuses.every((s) => reached.statuses.has(s)), [...reached.statuses].join());
  check("orders ended for every reason", ["user", "replaced", "partner-filled", "expired", "unconfirmed"].every((r) => reached.reasons.has(r)), [...reached.reasons].join());
  const wanted = [
    "place ok", "place LEVEL_NOT_UNDER_PRICE", "place LEVEL_NOT_OVER_PRICE", "place STOCK_SELL_NOT_AVAILABLE", "place PRICE_UNAVAILABLE", "place ORDERS_DISABLED", "place FILL_IN_PROGRESS", "place INVALID_KEY", "place INVALID_EXITS", "place NOT_FOUND", "place ALREADY_FILLED", "place CHANGED_SINCE", "place TOO_MANY_ON_ASSET", "place NOT_ENOUGH_FUNDS", "place NOTHING_TO_SELL", "place BALANCE_UNAVAILABLE",
    "put away ok", "put away NOT_FOUND", "put away NOT_HELD",
    "cancel ok", "cancel NOT_FOUND", "cancel CHANGED_SINCE", "cancel FILL_IN_PROGRESS", "cancel ALREADY_FILLED", "cancel CLOSED",
    "slide ok", "slide OTHER_WALLET", "slide NOT_FOUND", "slide NOT_READY", "slide LEVEL_NOT_REACHED", "slide FILL_IN_PROGRESS", "slide ALREADY_FILLED", "slide CLOSED", "slide PRICE_UNAVAILABLE", "slide ORDERS_DISABLED", "slide BUSY", "slide NOTHING_TO_SELL", "slide BALANCE_UNAVAILABLE",
    "report ok", "report NOT_FOUND", "report CLAIM_MISMATCH", "report BUSY", "report INVALID_BODY", "report INVALID_FILL_REF",
  ];
  const missing = wanted.filter((a) => !reached.answers.has(a));
  check("every answer a caller can be given was given", missing.length === 0, `never seen: ${missing.join(", ")}`);
  const met = Object.entries({ ...reached, ...raced, named: Math.min(reached.named, raced.named), found: Math.min(reached.found, raced.found), exits: Math.min(reached.exits, raced.exits), exitFills: Math.min(reached.exitFills, raced.exitFills), overAtOnce: Math.min(reached.overAtOnce, raced.overAtOnce), askedAgain: reached.askedAgain + raced.askedAgain, splits: Math.min(reached.splits, raced.splits), changed: Math.min(reached.changed, raced.changed) }).filter((e): e is [string, number] => typeof e[1] === "number");
  check("retries, replacements, orders changed by another that names them, linked cancels, dropped writes, slides asked for twice, reports said twice, orders given up on, fills of every kind (named, found, late, before the next slide, taken back), buys' own exits begun, filled, sold out, put away and ended mid-slide, buys known only once what they brought in was sold, a take profit or a stop that stands because a buy outlived the sale, or was being made and is over once that is known, requests older than their owner's last wish, cancels of an order that had been changed, stocks that split, orders without the money for them, sells told how many tokens are theirs, and held buys that kept a new one out or were found to be sold, all happened", met.every(([, n]) => n > 0), show([reached, raced]));
  check("... and looks cut short, gone on with, and started afresh for want of anything left; orders placed, ended, made ready and filled meanwhile", Object.values(cut).every((n: number) => n > 0), show(cut));
}

async function main() {
  await theScript();
  await theStore();
  await placing();
  await refusals();
  await sides();
  await switchesAndBodies();
  await sameKey();
  await caps();
  await replacing();
  await soldOut();
  await inTime();
  await namedTrades();
  await lookedAfter();
  await askedLater();
  await stillHeld();
  await watching();
  await limitedLooks();
  await paused();
  await ownership();
  await filling();
  await waitingRules();
  await failingWrites();
  await foundAndMended();
  await auditedProofs();
  await settledRight();
  await lookedForSince();
  await carried();
  await oneToAChart();
  await theMoney();
  await whoseWallet();
  await ownTokensOnly();
  await endDates();
  await waitedFor();
  await closingRead();
  await seededRuns();

  finished = true;
  console.log(`service: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  finished = true;
  console.error(`FAIL the check itself stopped: ${(e as Error).stack ?? e}`);
  process.exit(1);
});
