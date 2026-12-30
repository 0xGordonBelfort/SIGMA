// Self-check for an order in dollars, the page's side of it (dollars.ts), and for whose
// turn it is there (errand.ts).
// Run:
//   npx tsx src/lib/orders/dollars.check.ts          the stories, then the seeded runs
//   npx tsx src/lib/orders/dollars.check.ts 1234     the same, with one seeded run: 1234
//   DOLLAR_RUNS=20 npx tsx src/lib/orders/dollars.check.ts    ... with twenty times as many
// Pure: no browser, no network, no database. The desk runs as it is, and asks the real
// service over its store in memory, through the real way of sending a request. Made up
// are the wallets and their nodes, the app's swaps, the road between a page and the
// server, and time.
import { leftBy, less, lesser } from "./book";
import {
  BACK_AGAINS,
  BACK_AGAIN_MS,
  BACK_FROM_USD,
  EACH_TRADE,
  FEE_KEPT_BACK,
  LIMIT_ORDER_LASTS_MS,
  MONEY_SLACK,
  ORDER_LIMITS,
  PLACE_ANSWER_WITHIN_MS,
  SHOWN_AFTER_MS,
  SWAPPED_WAITS_MS,
  SWAPS_PER_ORDER,
  SWAP_BEGINS_WITHIN_MS,
  SWAP_FOR_MS,
  SWAP_LOOK_EVERY_MS,
  SWAP_NEVER_AFTER_MS,
  SWAP_SHOWN_WITHIN_MS,
  SWAP_TOLD_WITHIN_MS,
  SWAP_WAITED_FOR_MS,
  SWEEP_EVERY_MS,
} from "./constants";
import { OrdersError, sendUntilAnswered, type Sent } from "./client";
import { FUNDS_COPY, NOT_PLACED, refusal } from "./copy";
import { createSwapDesk, type CoinToSwap, type DollarSwaps, type SwapDesk } from "./dollars";
import { VISIT_MS, createErrand, inTime, inTurn } from "./errand";
import { orderExecutor } from "./executor";
import { toSpend } from "./hand/decide";
import { createMemoryOrderStore } from "./memoryStore";
import type { CoinBook, CoinSwap, EvidenceResult, NetworkScope, ResolvedAsset } from "./ports";
import { readCoinWords } from "./rules";
import { CHAIN_BEHIND_MS } from "./server/pricesDecide";
import { createOrderService, type PlacedOrder, type Result } from "./service";
import { ORDER_SIDE, assetKey, isLive, type CoinWords, type OrderAsset, type OrderKind, type OrderRecord, type OrderRefusal } from "./types";
import { baseUnits, coinDecimals, inWhole } from "./units";

let pass = 0;
let fail = 0;
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
const show = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x));
function check(name: string, ok: boolean, detail: unknown = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail === "" ? "" : `: ${typeof detail === "string" ? detail : show(detail)}`}`);
  }
}
const same = (a: unknown, b: unknown) => show(a) === show(b);
async function story(name: string, run: () => Promise<void>) {
  try {
    await run();
  } catch (e) {
    fail += 1;
    console.error(`FAIL ${name}: the story stopped: ${(e as Error).message}`);
  }
}

// ─────────────────────────── time ───────────────────────────
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
let now = Date.UTC(2026, 11, 29, 12);
const realImmediate = setImmediate;
const timers = new Map<number, { at: number; fn: () => void }>();
let timerIds = 0;
Object.assign(globalThis, {
  setTimeout: (fn: () => void, ms = 0) => {
    timers.set(++timerIds, { at: now + Math.max(0, ms), fn });
    return timerIds;
  },
  clearTimeout: (id: number) => void timers.delete(id),
});
Date.now = () => now;
const pause = (ms: number) => (ms > 0 ? new Promise<void>((goOn) => void setTimeout(goOn, ms)) : Promise.resolve());
const settle = () => new Promise<void>((goOn) => realImmediate(() => realImmediate(() => goOn())));
/** Looked at whenever anything has happened (`run`). */
let watch = () => {};
async function pass_(ms: number): Promise<void> {
  const end = now + ms;
  await settle();
  watch();
  for (;;) {
    let next: [number, { at: number; fn: () => void }] | null = null;
    for (const t of timers) if (t[1].at <= end && (!next || t[1].at < next[1].at)) next = t;
    if (!next) break;
    timers.delete(next[0]);
    now = Math.max(now, next[1].at);
    next[1].fn();
    await settle();
    watch();
  }
  now = end;
  await settle();
}
/** Until this has answered, or for as long as that. */
async function until<T>(work: Promise<T>, ms = HOUR): Promise<T> {
  const out: { is?: { value: T } | { error: unknown } } = {};
  void work.then(
    (value) => (out.is = { value }),
    (error: unknown) => (out.is = { error })
  );
  await settle();
  for (const end = now + ms; !out.is && now < end; ) await pass_(SEC);
  if (!out.is) throw new Error("it never answered");
  if ("error" in out.is) throw out.is.error;
  return out.is.value;
}
const never = <T>() => new Promise<T>(() => {});

// ─────────────────────────── the world ───────────────────────────
const SCOPE: NetworkScope = { evmChainId: 4_663, cluster: "mainnet-beta" };
const CHAINS = ["solana", "robinhood"] as const;
type Chain = (typeof CHAINS)[number];
const MEME = { chain: "solana", address: "MemeMint11111111111111111111111111111111111" } as const;
const GRAD = { chain: "solana", address: "GradMint11111111111111111111111111111111111" } as const;
const HOOD = { chain: "robinhood", address: "0x00000000000000000000000000000000000000aa" } as const;
const WALLETS = { ann: { solana: "WaLLet1111111111111111111111111111111111111", robinhood: "0x00000000000000000000000000000000000000a1" }, bob: { solana: "WaLLet2222222222222222222222222222222222222", robinhood: "0x00000000000000000000000000000000000000b2" } } as const;
type Who = keyof typeof WALLETS;
const ANN = WALLETS.ann.solana;
const isLaunch = (a: OrderAsset): ResolvedAsset => ({ kind: "launch", chain: a.chain as Chain, address: a.address, evmChainId: a.chain === "robinhood" ? SCOPE.evmChainId : null, cluster: a.chain === "solana" ? SCOPE.cluster : null, label: "MEME", state: "live", paired: false, mayBuy: true });
const keep = (chain: Chain) => baseUnits(FEE_KEPT_BACK[chain], coinDecimals(chain));
const each = (chain: Chain) => baseUnits(EACH_TRADE[chain], coinDecimals(chain));

/** What becomes of a swap. It comes in, and the app says so; or it fails, and the app says
 *  so. It says that it cannot tell yet, or never answers, and it comes in all the same. It
 *  throws before anything is made. Or it never answers, and nothing ever comes. */
type Ends = "comes" | "fails" | "unsure" | "hangs" | "throws" | "never";
interface Fate {
  is?: Ends;
  /** How long until it is in the wallet, or has left it. */
  ms?: number;
  /** How long after that until the app can say so. */
  told?: number;
  /** How much comes in of what was asked for. */
  brings?: number;
  /** How long until the app's own record has it. */
  heard?: number;
}
/** The least that the app swaps at all. */
const LEAST_SWAP_USD = 0.5;
const STILL_COMING = "Your dollars are still on their way. Try again in a moment.";
const NO_LUCK = "Your dollars couldn't be used for this just now.";
const NO_DOLLARS = "You don't have enough for this.";

interface Made extends CoinToSwap {
  back: boolean;
  /** What the app can say of it. */
  state: "under way" | "done" | "nothing";
  /** What came in, or left; and when that was. */
  moved: bigint;
  movedAt: number | null;
  begunAt: number;
}
/** A swap is made once, or an owner pays twice. Counted over everything here. */
let askedTwice = 0;

let trades = 0;
function world() {
  const store = createMemoryOrderStore();
  const rate: Record<Chain, number> = { solana: 100, robinhood: 2_000 };
  /** So many dollars of a chain's coin, in its base units; and back. */
  const units = (usd: number, chain: Chain = "solana") => baseUnits(usd / rate[chain], coinDecimals(chain));
  const worth = (n: bigint, chain: string = "solana") => inWhole(n, coinDecimals(chain)) * rate[chain as Chain];
  const prices = new Map<string, number>();
  const dollars: Record<Who, number> = { ann: Number.POSITIVE_INFINITY, bob: Number.POSITIVE_INFINITY };

  /** What is in each wallet of its chain's own coin, and what was there before. */
  const history: [wallet: string, units: bigint, at: number][] = [];
  const there = (wallet: string, at = now) => history.findLast((h) => h[0] === wallet && h[2] <= at)?.[1] ?? 0n;
  const put = (wallet: string, units: bigint) => void history.push([wallet, units, now]);
  const add = (wallet: string, units: bigint) => put(wallet, there(wallet) + units);
  /** A node that is so far behind, and says so; but for the last seconds of it. */
  const behind = { wallet: "", by: 0, until: 0, off: 0 };
  const downUntil = { purse: 0, moved: 0 };
  const takes = { purse: 0 };
  /** When what the server was last shown of a wallet was so. */
  const shown = new Map<string, { at: number; askedAt: number }[]>();
  async function look(chain: Chain, wallet: string) {
    const by = now < behind.until && behind.wallet === wallet ? behind.by : 0;
    const [askedAt, is] = [now, now < downUntil.purse || by > CHAIN_BEHIND_MS ? null : { at: now - Math.max(0, by - behind.off), units: there(wallet, now - by), usd: rate[chain], keep: keep(chain) }];
    if (is) shown.set(wallet, [...(shown.get(wallet) ?? []).filter((s) => s.askedAt > now - 10 * MIN), { at: now - by, askedAt }]);
    await pause(takes.purse);
    return is;
  }

  /** The routes' own count of what an account asks (constants.ts), where that is wanted. */
  const counts = { on: false, place: [] as number[], back: [] as number[] };
  const tooMany = (what: "place" | "back"): boolean => {
    if (!counts.on) return false;
    counts[what] = counts[what].filter((at) => at > now - ORDER_LIMITS[what].windowMs);
    if (counts[what].length >= ORDER_LIMITS[what].max) return true;
    counts[what].push(now);
    return false;
  };
  /** What the server says to a placement instead, where a story wants it to. */
  const says: { place: () => OrderRefusal | null } = { place: () => null };
  const proofs = new Map<string, EvidenceResult>();
  const ownerOf = (wallet: string) => (Object.keys(WALLETS) as Who[]).find((who) => Object.values(WALLETS[who]).includes(wallet as never));
  let tokens = 0;
  const service = createOrderService({
    store,
    assets: { normalize: (a) => a, resolve: async (a) => isLaunch(a) },
    prices: {
      sharesPerToken: async () => null,
      read: async (asked) => new Map(asked.map((a) => [assetKey(a), { ok: true, observation: { priceUsd: prices.get(assetKey(a)) ?? 100, observedAt: now, source: "solana-curve", coinUsd: rate[a.chain as Chain] } }])),
    },
    purses: {
      async read(_who, asset, wallet, side) {
        const coin = await look(asset.chain as Chain, wallet as string);
        return coin && { at: coin.at, coin, balance: null, tokens: side === "sell" ? 1_000 : null };
      },
      coin: (chain, wallet) => look(chain as Chain, wallet),
      // (Nobody here buys a stock.)
      freed: async () => null,
      each: (chain) => each(chain as Chain),
    },
    evidence: {
      check: async (_order, ref) => proofs.get(ref) ?? { state: "not-found" },
      discover: async () => ({ state: "not-found" }),
      knowsWallet: async (order, wallet) => ownerOf(wallet) === order.userId,
    },
    executor: orderExecutor({ announce: async () => {} }),
    switches: () => ({ placing: true, watching: true }),
    limitsPerAsset: 100,
    scope: SCOPE,
    now: () => now,
    newToken: () => `claim-token-${(tokens += 1)}-of-the-server`,
  });

  // ── the app's swaps, by their contract ──
  /** All that its record has: one for all devices of an account. */
  const made = new Map<string, Made>();
  const askedFor = new Set<string>();
  /** What was asked of them, in turn; and of which it was asked what came of them. */
  const asked: string[] = [];
  const wondered: string[] = [];
  /** What becomes of the ones that are asked for, where a story or a run says. */
  const fate: { of: (swap: CoinToSwap & { back: boolean }) => Fate } = { of: () => ({}) };
  /** ... with a word to say as it does: how much of the coin came of dollars, or went; and
   *  one when the server has looked at what goes back (`alone`: nobody asked it for
   *  anything else meanwhile). */
  const tell: { moved: (it: Made) => void; looked: (askedAt: number, alone: boolean) => Promise<void> } = { moved: () => {}, looked: async () => {} };
  /** How often it was asked for anything, and how much of that is still being done. */
  const work = { begun: 0, going: 0 };
  /** The name that each order was asked for under. */
  const askedAs = new Map<string, string>();
  const sums = (back: boolean) => [...made.values()].reduce((sum, m) => (m.back === back ? sum + m.moved : sum), 0n);
  /** So many were asked for, and it was too late then to sign anything of them. */
  let tooLate = 0;

  /** `clock`: of the phone that the page is on. */
  function swapsOf(who: Who, open: () => boolean, clock: () => number): DollarSwaps {
    async function make(swap: CoinToSwap, back: boolean): Promise<{ ok: true; units: bigint } | { ok: false; message: string }> {
      if (askedFor.has(swap.key)) askedTwice += 1;
      askedFor.add(swap.key);
      asked.push(`${back ? "after" : "before"} ${worth(swap.units, swap.chain).toFixed(2)}`);
      const { is = "comes", ms = 8 * SEC, told = 0, brings = 1.01, heard = 0 } = fate.of({ ...swap, back });
      if (is === "throws") throw new Error("no wallet kit");
      await pause(heard);
      // (Of a page that is closed nothing goes on: nothing of it was signed.)
      if (!open()) return never();
      if (clock() > swap.by) {
        tooLate += 1;
        return { ok: false, message: NO_LUCK };
      }
      const least = units(LEAST_SWAP_USD, swap.chain as Chain);
      const brought = (swap.units * BigInt(Math.round(brings * 1_000))) / 1_000n;
      const moved = back ? swap.units : brought > least ? brought : least;
      if (!back && worth(moved, swap.chain) > dollars[who]) return { ok: false, message: NO_DOLLARS };
      const it: Made = { ...swap, back, state: "under way", moved: 0n, movedAt: null, begunAt: now };
      made.set(swap.key, it);
      if (!back) dollars[who] -= worth(moved, swap.chain);
      const ends = pause(ms).then(async () => {
        const none = is === "fails" || is === "never" || (back && there(swap.wallet) < moved);
        if (back !== none) dollars[who] += worth(moved, swap.chain);
        if (!none) {
          Object.assign(it, { moved, movedAt: now });
          add(swap.wallet, back ? -moved : moved);
          tell.moved(it);
          await pause(told);
        }
        it.state = none ? "nothing" : "done";
      });
      if (is === "hangs" || is === "never") return never();
      if (is === "unsure") return { ok: false, message: STILL_COMING };
      await ends;
      return it.state === "done" ? { ok: true, units: it.moved } : { ok: false, message: NO_LUCK };
    }
    return {
      before: (swap) => make(swap, false),
      after: (swap) => make(swap, true),
      async movedBy(key) {
        wondered.push(key);
        if (now < downUntil.moved) return never();
        const it = made.get(key);
        return !it ? "never" : it.state === "under way" ? null : it.moved;
      },
    };
  }

  // ── orders ──
  function peek(id: string): OrderRecord {
    const o = store.all().find((x) => x.id === id);
    if (!o) throw new Error(`order ${id} is gone`);
    return o;
  }
  /** Orders whose money has left for their trade. */
  const paid = new Map<string, bigint>();
  /** An order's trade, by its owner's slide or by Sigma: so much of the coin leaves the
   *  wallet, or comes in. */
  async function trade(who: Who, id: string, { pays = 1, away = false, fee = 0n } = {}): Promise<bigint> {
    const o = peek(id);
    const claimId = `slide-of-${id}-at-${now}`;
    const begun = value(await service.beginFill(who, id, { claimId }), "the slide");
    const usd = "usd" in begun.plan.sizing ? begun.plan.sizing.usd * pays : 40;
    const [wallet, chain, buys] = [o.wallet as string, o.chain as Chain, begun.plan.side === "buy"];
    // (Sigma's own trade pays what is there beside what a trade costs: hand/decide.ts.)
    const spends = !buys ? units(usd, chain) : away ? toSpend(units(usd, chain), o.payMostRaw, there(wallet), each(chain)) : lesser(units(usd, chain), o.payMostRaw ?? 0n);
    if (spends === null) throw new Error(`${id} cannot be paid for: ${worth(there(wallet), chain).toFixed(2)} are there`);
    const quoteRaw = spends;
    const n = String((trades += 1));
    const txId = chain === "solana" ? n.replaceAll("0", "z").padStart(88, "A") : `0x${n.padStart(64, "0")}`;
    const ref = `${chain === "solana" ? "sig" : "tx"}:${txId}`;
    paid.set(id, quoteRaw);
    add(wallet, buys ? -quoteRaw - fee : quoteRaw);
    if (away) await store.move(id, { type: "fill", ref, at: now, priceUsd: o.levelUsd, tokensRaw: 1n, quoteRaw, tokens: 1, usd, wallet, away: true }, now);
    else {
      proofs.set(ref, { state: "confirmed", ref, at: now, tokensRaw: 1n, quoteRaw, wallet, size: { usd, coins: usd / rate[chain], tokens: usd / o.levelUsd, shareSold: null, shareLeft: null } });
      value(await service.reportFill(who, id, { claimId: begun.claimId, outcome: "sent", txId }), "the report");
    }
    return quoteRaw;
  }
  /** The price comes to an order's level, and is seen there twice. */
  async function reach(id: string): Promise<boolean> {
    prices.set(assetKey(peek(id)), peek(id).levelUsd);
    for (let i = 0; i < 4 && peek(id).status === "open"; i += 1) {
      await pass_(SWEEP_EVERY_MS);
      await service.sweep();
    }
    return peek(id).status === "triggered";
  }
  /** What is written of a wallet's coin. */
  const book = (wallet: string = ANN): Promise<CoinBook> => {
    const [userId, chain] = [ownerOf(wallet) as Who, wallet.startsWith("0x") ? "robinhood" : "solana"];
    return store.readBook({ userId, chain, network: String(chain === "solana" ? SCOPE.cluster : SCOPE.evmChainId), wallet }, now);
  };

  // ── pages ──
  /** By how much the clock of the phone it is on is wrong. */
  const clocks = new Map<string, number>();
  function page(who: Who, browser = who as string) {
    const its = { closed: false, offline: false, deaf: false, has: true, told: [] as string[], road: (): { goes?: number; comes?: number } => ({}) };
    /** Of a page that is closed nothing goes on. (But a request that is on its way is.) */
    const here = async <T>(run: () => Promise<T>): Promise<T> => {
      if (its.closed) return never();
      const is = await run().then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
      );
      if (its.closed) return never();
      if ("error" in is) throw is.error;
      return is.value;
    };
    const noAnswer = () => new OrdersError({ code: "NETWORK", status: 0, message: "Couldn't reach Sigma.", unanswered: true });
    /** The road to the server: a request that does not arrive, or an answer. */
    const road = <T>(what: "place" | "back", work: () => Promise<Result<T>>): Promise<T> =>
      here(async () => {
        if (its.offline) throw noAnswer();
        const { goes = 0, comes = 0 } = its.road();
        const answer = (async () => {
          await pause(goes);
          const r = tooMany(what) ? null : await work();
          await pause(comes);
          return { r };
        })();
        const { r } = await inTime(answer, what === "place" ? PLACE_ANSWER_WITHIN_MS : 45 * SEC).catch(() => Promise.reject(noAnswer()));
        if (its.deaf) throw noAnswer();
        if (r === null) throw new OrdersError({ code: "RATE_LIMITED", status: 429, message: "Too many tries. Try again in a moment." });
        if (r.ok) return r.value;
        const { code, status, message, swap, open } = r.refusal;
        throw new OrdersError({ code, status, message, swap, open });
      });
    const usd = (came: CoinWords["came"], chain: string) => came.map(({ units }) => ` ${worth(BigInt(units), chain).toFixed(2)}`).join("");
    const clock = () => clocks.get(browser) ?? 0;
    const app = swapsOf(who, () => !its.closed, () => now + clock());
    const swaps: DollarSwaps = { before: (s) => here(() => app.before(s)), after: (s) => here(() => app.after(s)), movedBy: (key) => here(() => app.movedBy(key)) };
    const desk: SwapDesk = createSwapDesk({
      swaps: () => (its.has ? swaps : null),
      askBack: (came, onlyLooks) => {
        its.told.push(`${onlyLooks ? "look" : "back"}${came.length ? `, came${usd(came, "solana")}` : ""}`);
        return road("back", async () => {
          // (As the route reads it: src/app/api/orders/_shape.ts.)
          const said = readCoinWords({ came, left: [] });
          if (!said) return { ok: false, refusal: refusal("INVALID_BODY") };
          const [askedAt, mine, others] = [now, (work.begun += 1), work.going];
          work.going += 1;
          const value = await service.back(who, said.came, onlyLooks);
          work.going -= 1;
          await tell.looked(askedAt, others === 0 && work.begun === mine);
          return { ok: true, value };
        });
      },
      now: () => now + clock(),
      sleep: (ms) => here(() => pause(ms)),
    });
    return {
      its,
      desk,
      swaps,
      close: () => void (its.closed = true),
      /** A slide that asks for this order. */
      place(tap: Tap): Promise<Sent<PlacedOrder>> {
        tap.tapped = now;
        const send = (coin: CoinWords | null) => {
          its.told.push(`ask${coin === null ? " with no word of coin" : ""}${coin?.came.length ? `, came${usd(coin.came, tap.chain)}` : ""}${coin?.left.length ? `, left ${coin.left.length}` : ""}`);
          const sentAt = now;
          return road("place", async () => {
            const instead = says.place();
            if (instead) return { ok: false, refusal: instead };
            work.begun += 1;
            work.going += 1;
            const r = await service.place(who, { ...tap.body, ...(coin === null ? {} : { coin }), sentAt, idempotencyKey: tap.key });
            if (r.ok) askedAs.set(r.value.order.id, tap.key);
            work.going -= 1;
            return r;
          });
        };
        const placing = desk.place(now + clock(), ORDER_SIDE[tap.body.kind as OrderKind] === "buy", async (from, coin) => {
          const sent = await sendUntilAnswered(() => send(coin), { from: from - clock(), late: { lostAt: tap.lostAt }, pause: (ms) => here(() => pause(ms)) });
          if (!sent.ok) tap.lostAt = sent.lostAt;
          return sent;
        });
        return here(() => placing);
      },
      /** What a trade by hand in this page may spend of a wallet's coin: what is there, but
       *  for a fee and for what the server says is for orders. */
      async free(chain: Chain): Promise<bigint> {
        const wallet = WALLETS[who][chain];
        return less(there(wallet), (await service.aside(who, chain, wallet)) + keep(chain));
      },
    };
  }

  /** When anything last came into this wallet, or left it. */
  const changedAt = (wallet: string) => history.findLast((h) => h[0] === wallet)?.[2] ?? 0;

  return { store, service, proofs, rate, units, worth, prices, dollars, there, changedAt, put, add, behind, downUntil, takes, shown, counts, says, made, asked, wondered, fate, tell, sums, tooLate: () => tooLate, askedAs, peek, paid, trade, reach, book, clocks, page };
}
type World = ReturnType<typeof world>;
type Page = ReturnType<World["page"]>;

/** An order that is asked for, for as long as its owner taps for that same one. */
interface Tap {
  key: string;
  chain: Chain;
  body: Record<string, unknown>;
  lostAt: number | null;
  tapped: number;
}
let keys = 0;
const tapFor = (who: Who, asset: OrderAsset, sizeUsd: number, over: Record<string, unknown> = {}): Tap => ({
  key: `dollars-key-${String((keys += 1)).padStart(5, "0")}`,
  chain: asset.chain as Chain,
  body: { asset, kind: "limit-buy", levelUsd: 90, sizeUsd, wallet: WALLETS[who][asset.chain as Chain], ...over },
  lostAt: null,
  tapped: 0,
});
const stopOn = (who: Who, asset: OrderAsset = MEME) => tapFor(who, asset, 0, { kind: "stop-loss", levelUsd: 80, sizeUsd: undefined });
function value<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`${what} was refused: ${r.refusal.code} "${r.refusal.message}"`);
  return r.value;
}
const stands = (r: Sent<PlacedOrder>, what = "the order"): string => {
  if (!r.ok) throw new Error(`${what} was not placed: ${r.error.code} "${r.error.message}"`);
  return r.value.order.id;
};
/** Their owner takes them down, some minutes after they were placed. */
async function over(w: World, ...ids: string[]) {
  await pass_(SWAPPED_WAITS_MS);
  for (const id of ids) value(await w.service.cancel("ann", id), "the cancel");
}
const near = (a: number, b: number, by = 0.006) => Math.abs(a - b) < by;
/** Sums of dollars, as a list of them was asked for. */
const nearly = (list: readonly string[], ...sums: [what: string, usd: number][]) => list.length === sums.length && list.every((l, i) => l.startsWith(`${sums[i][0]} `) && near(Number(l.split(" ")[1]), sums[i][1], 0.02));

// ─────────────────────────── before an order ───────────────────────────
async function beforeOne() {
  await story("an app with no swaps", async () => {
    const w = world();
    const p = w.page("ann");
    p.its.has = false;
    w.put(ANN, w.units(30));
    const r = await until(p.place(tapFor("ann", MEME, 100)));
    check("without swaps an order is asked for once, and refused as it was", !r.ok && !r.unsure && r.error.message === FUNDS_COPY.short(101, 30) && same(p.its.told, ["ask with no word of coin"]) && (await w.book()).swaps.length === 0, [r, p.its.told]);
    p.desk.look();
    await pass_(MIN);
    check("... and nothing is asked of what orders left", p.its.told.length === 1);
  });

  await story("the coin is there", async () => {
    const w = world();
    const p = w.page("ann");
    w.put(ANN, w.units(200));
    const id = stands(await until(p.place(tapFor("ann", MEME, 100))));
    check("a wallet that has enough: one request, and no swap", same(p.its.told, ["ask", "back"]) && w.asked.length === 0 && w.peek(id).swappedRaw === null);
    const none = await until(p.place(tapFor("ann", MEME, 100, { levelUsd: 0 })));
    check("... nor for an order that is refused for something else", !none.ok && none.error.code === "INVALID_LEVEL" && w.asked.length === 0 && (await w.book()).swaps.length === 0);
  });

  await story("too little of it", async () => {
    for (const asset of [MEME, HOOD]) {
      const w = world();
      const p = w.page("ann");
      const wallet = WALLETS.ann[asset.chain];
      const fee = FEE_KEPT_BACK[asset.chain] * w.rate[asset.chain];
      w.put(wallet, w.units(30, asset.chain));
      const tap = tapFor("ann", asset, 100);
      const placing = p.place(tap);
      await settle();
      const [it, ...more] = (await w.book(wallet)).swaps;
      check(`${asset.chain}: the server has a swap on its record before the app is asked for it`, more.length === 0 && it?.key === [...w.made.keys()][0] && it.moved === null && it.askKey === tap.key && near(w.worth(it.units, asset.chain), 70 + fee), [it, w.asked]);
      check("... and no order stands before its money is there", w.store.all().length === 0);
      const o = w.peek(stands(await until(placing)));
      check("... what is missing is swapped, and the order placed with it", nearly(w.asked, ["before", 70 + fee]) && same(p.its.told, ["ask", `ask, came ${((70 + fee) * 1.01).toFixed(2)}`, "back"]) && near(w.worth(o.payMostRaw as bigint, asset.chain), 100), [w.asked, p.its.told, o]);
      check("... all that came in is the order's, or no order's", o.swappedRaw === w.sums(false) && (await w.book(wallet)).rest === 0n && w.there(wallet) === w.units(30, asset.chain) + w.sums(false), o);
      const again = await until(p.place(tap));
      check("... tapped once more it is the same order, and no swap", stands(again) === o.id && w.asked.length === 1 && w.store.all().length === 1);
    }
  });

  await story("a stop whose wallet cannot pay its fee", async () => {
    const w = world();
    const p = w.page("ann");
    const id = stands(await until(p.place(stopOn("ann"))));
    check("a sell's network fee is swapped for it as well, and is nothing to its order", nearly(w.asked, ["before", 1]) && w.peek(id).swappedRaw === null, w.asked);
    await w.service.cancel("ann", id);
    p.desk.look();
    await pass_(HOUR);
    check("... which stays there: every order needs one", w.sums(true) === 0n && w.asked.length === 1);
    stands(await until(p.place(tapFor("ann", MEME, 20))));
    check("... and is the next one's", nearly(w.asked.slice(1), ["before", 20 - 0.01]), w.asked);
  });

  await story("several at once", async () => {
    for (const how of ["in one page", "in two tabs", "on two devices"] as const) {
      const w = world();
      const p = w.page("ann");
      const q = how === "in one page" ? p : w.page("ann", how === "in two tabs" ? "ann" : "laptop");
      w.put(ANN, w.units(50));
      const [a, b] = [p.place(tapFor("ann", MEME, 100)), q.place(tapFor("ann", GRAD, 100))];
      const [one, two] = [w.peek(stands(await until(a))), w.peek(stands(await until(b)))];
      const most = (one.payMostRaw as bigint) + (two.payMostRaw as bigint);
      check(`two ${how} do not count on the same coin: the wallet has the money of both`, near(w.worth(most), 200) && w.there(ANN) >= most + keep("solana") && w.asked.length === 2, [w.asked, w.worth(w.there(ANN))]);
      check("... and no more was swapped than they needed", w.worth(w.there(ANN)) < 201 * 1.01 && one.wallet === two.wallet, w.worth(w.there(ANN)));
    }
  });

  await story("the next order takes what is there", async () => {
    const w = world();
    const p = w.page("ann");
    const id = stands(await until(p.place(tapFor("ann", MEME, 100))));
    value(await w.service.cancel("ann", id), "the cancel");
    const next = w.peek(stands(await until(p.place(tapFor("ann", GRAD, 100)))));
    check("what an order left is the next one's, whatever it was swapped for: no swap", w.asked.length === 1 && next.swappedRaw === w.units(100) && w.there(ANN) === w.sums(false), [w.asked, next.swappedRaw]);
    value(await w.service.cancel("ann", next.id), "the cancel");
    const q = w.page("ann", "laptop");
    stands(await until(q.place(tapFor("ann", MEME, 130))));
    check("... on another of their devices as well, and only what is missing is swapped", nearly(w.asked.slice(1), ["before", 131 - 101 * 1.01]), w.asked);
  });
}

// ─────────────────────────── ... that goes wrong ───────────────────────────
async function goneWrong() {
  await story("a swap that comes to nothing", async () => {
    const w = world();
    const p = w.page("ann");
    w.put(ANN, w.units(41));
    const old = stands(await until(p.place(tapFor("ann", MEME, 40))));
    w.fate.of = () => ({ is: "fails" });
    const r = await until(p.place(tapFor("ann", MEME, 100, { replaces: old })));
    check("nothing is placed, its owner reads why, and the order that was to be changed stands as it did", !r.ok && !r.unsure && r.error.message === NO_LUCK && w.peek(old).status === "open" && w.store.all().length === 1, r);
    await pass_(MIN);
    const [it] = (await w.book()).swaps;
    check("... and the server has heard that nothing came of it", it?.moved === 0n && w.asked.length === 1, it);
    w.fate.of = () => ({});
    check("... tapped again there is another", (await until(p.place(tapFor("ann", MEME, 100, { replaces: old })))).ok && w.asked.length === 2);

    const poor = world();
    const q = poor.page("ann");
    poor.dollars.ann = 60;
    const none = await until(q.place(tapFor("ann", MEME, 100)));
    check("an owner with too few dollars reads what the app says of that", !none.ok && !none.unsure && none.error.message === NO_DOLLARS && poor.made.size === 0, none);
    // ... whatever came of one that they had asked for before, as soon as that is known. While
    // it is not, their dollars may be in that.
    for (const [came, dollars, size] of [[{}, 110, 200], [{ is: "fails" }, 60, 100], [{ is: "hangs", ms: HOUR }, 110, 200]] as [Fate, number, number][]) {
      const w = world();
      w.dollars.ann = dollars;
      w.fate.of = () => came;
      const first = w.page("ann");
      first.place(tapFor("ann", GRAD, 50)).catch(() => {});
      await pass_(2 * SEC);
      first.close();
      await pass_(MIN);
      const r = await until(w.page("ann").place(tapFor("ann", MEME, size)));
      const says = came.is === "hangs" ? NOT_PLACED : NO_DOLLARS;
      check(`... and so it is after an earlier swap that ${came.is ?? "came in"}`, !r.ok && r.error.message === says && w.wondered.length > 0, [r, w.wondered]);
    }
    await pass_(MIN);
    check("... which the app never heard of again, and nor does anybody wait for it", (await poor.book()).swaps[0]?.moved === 0n && (await until(q.place(tapFor("ann", MEME, 50)))).ok && poor.asked.length === 2, [poor.asked, await poor.book()]);
  });

  await story("a swap of which nobody can tell", async () => {
    for (const is of ["unsure", "hangs", "throws"] as const) {
      const w = world();
      const p = w.page("ann");
      w.fate.of = () => ({ is, ms: 20 * SEC });
      const tap = tapFor("ann", MEME, 100);
      const from = now;
      const r = await until(p.place(tap));
      if (is === "hangs") check("it hangs, and the app knows that it is there: the order is placed with it as soon as it says so", r.ok && now - from >= 20 * SEC && now - from <= 20 * SEC + SWAP_TOLD_WITHIN_MS && w.asked.length === 1, [r, now - from]);
      else check(`it ${is}: its owner is told, and nothing stands`, !r.ok && !r.unsure && r.error.message === (is === "unsure" ? STILL_COMING : NOT_PLACED) && w.store.all().length === 0 && now - from < 5 * SEC, [r, now - from]);
      if (is === "hangs") continue;
      w.fate.of = () => ({});
      const second = now;
      stands(await until(p.place(tap)));
      // (One that threw may be under way for all that anybody knows: not for long.)
      if (is === "unsure") check("... the same tap goes on from the same swap, as soon as it is there", w.asked.length === 1 && now - second < 25 * SEC, [w.asked, now - second]);
      else check("... nobody has ever heard of that one: another is made, when a minute is over", w.asked.length === 2 && w.made.size === 1 && now - second > SWAP_NEVER_AFTER_MS - 5 * SEC && now - second <= SWAP_NEVER_AFTER_MS + 12 * SEC, [w.asked, now - second]);
      await pass_(3 * MIN);
      check("... and nothing is left open", w.sums(false) < w.units(101 * 1.02) && (await w.book()).swaps.every((s) => s.moved !== null), await w.book());
    }
  });

  await story("the money came, and the order is refused", async () => {
    const w = world();
    const p = w.page("ann");
    const tap = tapFor("ann", MEME, 100);
    const placing = p.place(tap);
    await pass_(3 * SEC);
    w.prices.set(assetKey(MEME), 80);
    const r = await until(placing);
    const at = now;
    check("the price came to its level meanwhile: it is refused, as ever", !r.ok && !r.unsure && r.error.code === "LEVEL_NOT_UNDER_PRICE" && w.store.all().length === 0, r);
    await pass_(SWAPPED_WAITS_MS - 5 * SEC);
    check("... its money waits for a while, for they may set another", w.asked.length === 1 && (await w.book()).rest === w.sums(false));
    w.prices.clear();
    stands(await until(p.place(tapFor("ann", MEME, 100, { levelUsd: 70 }))));
    check("... which is placed with it", w.asked.length === 1);

    const x = world();
    const q = x.page("ann");
    const other = q.place(tapFor("ann", MEME, 100));
    await pass_(3 * SEC);
    x.prices.set(assetKey(MEME), 80);
    await until(other);
    await pass_(3 * MIN + 10 * SEC);
    check("where they do not, it goes back into dollars in a few minutes, but for a network fee", nearly(x.asked.slice(1), ["after", 101 * 1.01 - 1]) && x.there(ANN) === keep("solana") && x.sums(true) === x.sums(false) - keep("solana"), [x.asked, now - at]);
  });

  await story("what was asked for is about now", async () => {
    const w = world();
    const p = w.page("ann");
    w.put(ANN, w.units(41));
    const old = stands(await until(p.place(tapFor("ann", MEME, 40))));
    w.fate.of = () => ({ ms: SWAP_FOR_MS + 10 * SEC, is: "hangs" });
    const r = await until(p.place(tapFor("ann", MEME, 100, { replaces: old })));
    check("its money took longer than five minutes: nothing is placed, and what was to be changed stands", !r.ok && w.store.all().length === 1 && w.peek(old).status === "open", r);
    w.fate.of = () => ({});
    await pass_(15 * MIN);
    check("... and that money goes back when it is there, but for what that one's trade costs", w.sums(false) > 0n && w.there(ANN) === w.units(41) + each("solana") && w.sums(true) === w.sums(false) - each("solana"), [w.asked, w.worth(w.there(ANN))]);

    const x = world();
    const q = x.page("ann");
    const tap = tapFor("ann", MEME, 100);
    const placing = q.place(tap);
    await pass_(4 * SEC);
    // The phone is locked: the time goes by, and no timer runs.
    now += 2 * HOUR;
    const slept = await until(placing);
    check("a phone that was locked meanwhile has placed nothing by itself, hours later", !slept.ok && x.store.all().length === 0, slept);
    check("... and tapped again it is placed, with the money that is there", (await until(q.place(tap))).ok && x.asked.length === 1, x.asked);
  });

  await story("a word that is too old", async () => {
    // The server's answer was on the road for long: nobody would find a swap that is begun
    // now, for those who looked have been told that it never was.
    const w = world();
    const p = w.page("ann");
    const of = [{ comes: SWAP_BEGINS_WITHIN_MS - SEC }];
    p.its.road = () => of.shift() ?? {};
    const placing = p.place(tapFor("ann", MEME, 100));
    await pass_(SWAP_BEGINS_WITHIN_MS - 2 * SEC);
    // (The phone sleeps for some seconds, just before it has that answer.)
    now += 5 * SEC;
    stands(await until(placing));
    const [first, second] = (await w.book()).swaps;
    check("a swap is begun within half a minute of the word for it, or never: another is asked for", first?.moved === 0n && second?.moved !== 0n && w.asked.length === 1 && w.made.has(second?.key ?? ""), [w.asked, await w.book()]);
    check("... and the server hears of the first one that it never was, as it is asked again", p.its.told[1] === "ask, came 0.00", p.its.told);
  });

  await story("a second swap that would come too late", async () => {
    // The first one took nearly the five minutes and brought half of it: the word for the
    // other half comes when they are over.
    const w = world();
    const p = w.page("ann");
    w.fate.of = () => ({ ms: SWAP_FOR_MS - 10 * SEC, brings: 0.5 });
    const from = now;
    p.its.road = () => (now - from >= SWAP_FOR_MS - 10 * SEC + SHOWN_AFTER_MS ? { comes: 20 * SEC } : {});
    const r = await until(p.place(tapFor("ann", MEME, 100)));
    p.its.road = () => ({});
    const all = (await w.book()).swaps;
    check("it is not made: nothing is placed, and its owner may tap again", !r.ok && !r.unsure && r.error.message === NOT_PLACED && w.asked.length === 1 && all.length === 2 && w.store.all().length === 0, [r, w.asked, all]);
    await pass_(3 * SEC);
    check("... of which the server hears at once", (await w.book()).swaps.every((s) => s.moved !== null), await w.book());
  });

  await story("a node that is behind", async () => {
    const w = world();
    const p = w.page("ann");
    Object.assign(w.behind, { wallet: ANN, by: 9 * SEC, until: now + HOUR });
    const from = now;
    const r = await until(p.place(tapFor("ann", MEME, 100)));
    check("the coin is not seen there yet: it is asked again every other second, and placed", r.ok && w.asked.length === 1 && now - from > 15 * SEC && now - from < 8 * SEC + SWAP_SHOWN_WITHIN_MS + 3 * SEC, [p.its.told.length, now - from]);
    const x = world();
    const q = x.page("ann");
    Object.assign(x.behind, { wallet: ANN, by: MIN, until: now + 10 * MIN });
    const tap = tapFor("ann", GRAD, 100);
    const first = await until(q.place(tap));
    check("... it is still not seen: its owner is told to try again, and no second swap is made", !first.ok && !first.unsure && first.error.message === refusal("BALANCE_UNAVAILABLE").message && x.asked.length === 1, first);
    await pass_(MIN);
    check("... and placed once it is", (await until(q.place(tap))).ok && x.asked.length === 1, x.asked);

    // An order has just traded, and the next node that is asked does not show that yet.
    const z = world();
    const t = z.page("ann");
    const [one, two] = [stands(await until(t.place(tapFor("ann", MEME, 100)))), stands(await until(t.place(tapFor("ann", GRAD, 60))))];
    if (!(await z.reach(one))) throw new Error("it is not ready");
    await pass_(5 * MIN);
    z.rate.solana = 200;
    await z.trade("ann", one);
    await pass_(10 * SEC);
    Object.assign(z.behind, { wallet: ANN, by: 40 * SEC, until: now + MIN });
    t.desk.look();
    await pass_(5 * MIN);
    const has = (z.peek(two).payMostRaw as bigint) + keep("solana");
    check("what a trade took is not taken to be there: what is left of it goes back, and the other order has its money", z.sums(true) > z.units(99) && z.there(ANN) >= has && z.there(ANN) < has + keep("solana") * 2n, [z.asked, z.worth(z.there(ANN))]);
  });

  await story("the coin is worth less by the time it is there", async () => {
    for (const [falls, to] of [["a little", 93], ["a lot", 80]] as const) {
      const w = world();
      const p = w.page("ann");
      w.fate.of = () => ({ brings: 1 });
      const placing = p.place(tapFor("ann", MEME, 100));
      await pass_(4 * SEC);
      w.rate.solana = to;
      const o = w.peek(stands(await until(placing)));
      if (to === 93) check(`by ${falls}: the order pays what is there for it`, near(w.worth(o.payMostRaw as bigint), 101 * 0.93 - 0.93) && w.asked.length === 1, [w.worth(o.payMostRaw as bigint), w.asked]);
      else check(`by ${falls}: that is not the order they asked for, and what is missing is swapped too`, near(w.worth(o.payMostRaw as bigint), 100) && nearly(w.asked, ["before", 101], ["before", 100.8 - 80.8]), [w.worth(o.payMostRaw as bigint), w.asked]);
    }
    const w = world();
    const p = w.page("ann");
    // It goes on falling, whatever is swapped.
    w.fate.of = () => (void (w.rate.solana *= 0.7), { brings: 1 });
    const r = await until(p.place(tapFor("ann", MEME, 100)));
    check(`... ${SWAPS_PER_ORDER} times, and no more`, !r.ok && !r.unsure && r.error.message === NOT_PLACED && w.asked.length === SWAPS_PER_ORDER && w.store.all().length === 0, [r, w.asked]);
    await pass_(10 * MIN);
    check("... and all of that goes back", w.there(ANN) === keep("solana") && w.sums(true) === w.sums(false) - keep("solana"), w.asked);
  });

  await story("a balance that cannot be read", async () => {
    const w = world();
    const p = w.page("ann");
    const placing = p.place(tapFor("ann", MEME, 100));
    await pass_(4 * SEC);
    w.downUntil.purse = now + 9 * SEC;
    check("just as the order goes out with its money: it is asked again", (await until(placing)).ok && w.asked.length === 1);
    w.downUntil.purse = now + HOUR;
    const from = now;
    const r = await until(p.place(tapFor("ann", GRAD, 100)));
    check("... and where it still cannot be, its owner is told so in a moment", !r.ok && !r.unsure && r.error.message === refusal("BALANCE_UNAVAILABLE").message && w.asked.length === 1 && now - from <= SWAP_SHOWN_WITHIN_MS + 2 * SEC, [r, now - from]);

    // Something is traded by hand meanwhile. To wait for that is not to have asked in vain.
    const x = world();
    const q = x.page("ann");
    x.downUntil.purse = now + 25 * SEC;
    const beside = q.place(tapFor("ann", MEME, 100));
    await pass_(SEC);
    void q.desk.byHand(() => pause(15 * SEC));
    const waited = await until(beside);
    check("... but for the time that a trade by hand is waited for", waited.ok && x.asked.length === 1, [waited, x.asked]);
    x.downUntil.purse = now + HOUR;
    const then = now;
    const second = q.place(tapFor("ann", GRAD, 100));
    await pass_(SEC);
    void q.desk.byHand(() => pause(15 * SEC));
    const inVain = await until(second);
    check("... which it is told of all the same", !inVain.ok && inVain.error.code === "BALANCE_UNAVAILABLE" && now - then <= SWAP_SHOWN_WITHIN_MS + 22 * SEC, [inVain, now - then]);
  });

  await story("nobody answers", async () => {
    for (const how of ["offline", "deaf"] as const) {
      const w = world();
      const p = w.page("ann");
      const tap = tapFor("ann", MEME, 100);
      const placing = p.place(tap);
      await pass_(4 * SEC);
      p.its[how] = true;
      const r = await until(placing);
      check(`${how} once its money is there: nobody can tell whether it stands`, !r.ok && r.unsure && w.store.all().length === (how === "deaf" ? 1 : 0), r);
      p.its[how] = false;
      const id = stands(await until(p.place(tap)));
      check("... tapped again, it is asked for with the same money", w.asked.length === 1 && w.store.all().length === 1 && w.peek(id).swappedRaw === w.units(100), p.its.told);
      check("... of which the page still knows how much came in: the app is not asked for that again", w.wondered.length === 0, w.wondered);
    }
    // The word for the swap itself is lost on the way back.
    const w = world();
    const p = w.page("ann");
    p.its.deaf = true;
    const placing = p.place(tapFor("ann", MEME, 100));
    await settle();
    p.its.deaf = false;
    const from = now;
    stands(await until(placing));
    check("a swap that nobody was told of was never made, and there is another at once", w.asked.length === 1 && now - from <= 10 * SEC, [w.asked, now - from, p.its.told]);
    check("... and nobody waits for that one", (await w.book()).swaps.length === 2 && (await w.book()).swaps[0].moved === 0n, await w.book());
    // ... or that for the order, just as another page has begun a swap for its own.
    const v = world();
    const [q, other] = [v.page("ann"), v.page("ann", "laptop")];
    v.fate.of = () => ({ ms: 20 * SEC });
    const theirs = other.place(tapFor("ann", GRAD, 100));
    await pass_(SEC);
    q.its.deaf = true;
    const mine = q.place(tapFor("ann", MEME, 100));
    await settle();
    q.its.deaf = false;
    stands(await until(theirs));
    stands(await until(mine));
    check("one that another page has begun is waited for, as ever", v.asked.length === 2 && v.sums(false) >= v.units(201), [v.asked, q.its.told]);
  });

  await story("a page that is closed", async () => {
    // Between the swap and its order; before the swap has even answered; and just as the
    // order was asked for.
    for (const [what, at, deaf] of [["while its money is on its way", 3 * SEC, false], ["as its money comes in", 8 * SEC, false], ["once its order was asked for", 9 * SEC, true]] as const) {
      const w = world();
      const p = w.page("ann");
      const placing = p.place(tapFor("ann", MEME, 100));
      placing.catch(() => {});
      await pass_(SEC);
      if (deaf) p.its.deaf = true;
      if (at === 8 * SEC) w.tell.moved = () => p.close();
      await pass_(at);
      p.close();
      await pass_(MIN);
      const q = w.page("ann", "laptop");
      q.desk.look();
      await pass_(10 * MIN);
      if (deaf) check(`closed ${what}: its order stands, and has its money`, w.store.all().length === 1 && w.store.all()[0].swappedRaw === w.units(100) && w.sums(true) === 0n && w.wondered.length === 0, [w.store.all(), w.wondered]);
      else check(`closed ${what}: whichever page is next finds out what came in, and brings back all of that`, w.store.all().length === 0 && w.sums(false) > 0n && w.there(ANN) === keep("solana") && w.wondered.length > 0, [w.asked, w.wondered, await w.book()]);
    }
    // The next page is there at once, and wants the very same.
    const v = world();
    const [first, second] = [v.page("ann"), v.page("ann", "laptop")];
    first.place(tapFor("ann", MEME, 100)).catch(() => {});
    await pass_(3 * SEC);
    first.close();
    stands(await until(second.place(tapFor("ann", MEME, 100))));
    check("... or has an order placed with it", v.asked.length === 1);

    const w = world();
    const p = w.page("ann");
    w.fate.of = () => ({ is: "never", heard: 20 * SEC });
    p.place(tapFor("ann", MEME, 100)).catch(() => {});
    await pass_(3 * SEC);
    p.close();
    w.put(ANN, w.units(150));
    w.fate.of = () => ({});
    const q = w.page("ann");
    q.desk.look();
    await pass_(SWAP_NEVER_AFTER_MS / 2);
    check("one that the app has not heard of yet may still be made: nobody says that it never was", (await w.book()).swaps[0].moved === null);
    await pass_(10 * MIN);
    check("... and then it never was: nothing of their own coin is touched", (await w.book()).rest === 0n && w.sums(true) === 0n && w.there(ANN) === w.units(150) && w.asked.length === 1 && w.made.size === 0, [w.asked, await w.book()]);

    // Their own coin does for what they ask for on another device meanwhile.
    for (const ago of [2 * SEC, 20 * SEC]) {
      const x = world();
      x.put(ANN, x.units(150));
      x.fate.of = () => ({ heard: HOUR });
      const gone = x.page("ann");
      gone.place(tapFor("ann", MEME, 390)).catch(() => {});
      await pass_(ago);
      gone.close();
      x.dollars.ann = 0;
      const from = now;
      const id = stands(await until(x.page("ann", "laptop").place(tapFor("ann", GRAD, 100))));
      check(`a swap that was asked for ${ago / SEC} seconds ago and never begun keeps nobody from an order that their own coin pays for`, now - from <= SWAP_WAITED_FOR_MS && x.asked.length === 1 && x.made.size === 0 && near(x.worth(x.peek(id).payMostRaw as bigint), 100), [now - from, x.asked]);
    }
  });

  await story("a page that is loaded again in the middle of a slow swap", async () => {
    for (const [takes, dollars] of [[110 * SEC, 1_100], [170 * SEC, 1_100], [170 * SEC, 5_000]] as const) {
      const w = world();
      w.dollars.ann = dollars;
      w.fate.of = () => (w.asked.length === 1 ? { ms: takes } : {});
      const p = w.page("ann");
      p.place(tapFor("ann", MEME, 1_000)).catch(() => {});
      await pass_(30 * SEC);
      p.close();
      const [q, tap] = [w.page("ann"), tapFor("ann", MEME, 1_000)];
      const r = await until(q.place(tap));
      if (takes < SWAP_WAITED_FOR_MS) {
        check("one that comes in within two minutes is waited for: the order is placed with it", r.ok && w.asked.length === 1, [r, w.asked]);
        continue;
      }
      if (dollars > 2_000) {
        check("... after that the order has one of its own, where there are dollars for it", r.ok && w.asked.length === 2 && w.made.size === 2, [r, w.asked]);
        await pass_(15 * MIN);
        check("... and the first goes back", near(w.worth(w.there(ANN)), 1_001.5) && w.sums(true) > w.units(1_000), [w.asked, w.worth(w.there(ANN))]);
        continue;
      }
      check("... and where they are all in that one, its owner is told to try again, and never that they have too little", !r.ok && !r.unsure && r.error.message === NOT_PLACED && w.store.all().length === 0, r);
      await pass_(MIN);
      const again = await until(q.place(tap));
      check("... which they do: it is placed with the first", again.ok && w.made.size === 1, [again, w.asked]);
    }
  });

  await story("many of which nobody can tell", async () => {
    for (const n of [20, 21]) {
      const w = world();
      const p = w.page("ann");
      const book = { userId: "ann", chain: "solana", network: SCOPE.cluster as string, wallet: ANN };
      for (let i = 0; i < n; i += 1) {
        const { turn, rest } = await w.store.readBook(book, now);
        await w.store.keepBook(book, { turn, rest, booked: [], begins: { back: false, units: w.units(5), needs: w.units(5), askKey: `an-ask-of-old-${i}` } }, now);
      }
      w.downUntil.moved = now + DAY;
      await pass_(10 * MIN);
      const from = now;
      const r = await until(p.place(tapFor("ann", MEME, 100)));
      check(`${n} swaps of which nobody can tell: an order has one of its own`, r.ok && w.asked.length === 1 && now - from < SWAP_WAITED_FOR_MS, [r, w.asked, now - from]);
      w.fate.of = () => (w.asked.length === 2 ? { ms: 20 * MIN } : {});
      w.page("ann", "laptop").place(tapFor("ann", GRAD, 100)).catch(() => {});
      await pass_(5 * SEC);
      const second = await until(p.place(tapFor("ann", GRAD, 100)));
      check("... and so it has where another device begins one more meanwhile", second.ok && w.asked.length === 3, [second, w.asked]);
    }
  });

  await story("the moment until which a swap may be begun", async () => {
    for (const off of [0, -5 * HOUR, HOUR]) {
      const w = world();
      w.clocks.set("ann", off);
      const by: number[] = [];
      w.fate.of = (swap) => {
        by.push(swap.by - (now + off));
        return {};
      };
      const p = w.page("ann");
      const id = stands(await until(p.place(tapFor("ann", MEME, 100))));
      await over(w, id);
      p.desk.look();
      await pass_(MIN);
      check(`by a clock that is ${off / HOUR} hours off, the app has half a minute from the word for it`, w.asked.length === 2 && same(by, [SWAP_BEGINS_WITHIN_MS, SWAP_BEGINS_WITHIN_MS]), [by, w.asked]);
      // (The server counts from when it was asked, and that is not known here to the second.)
      p.its.road = () => ({ comes: 12 * SEC });
      await over(w, stands(await until(p.place(tapFor("ann", GRAD, 100)))));
      p.desk.look();
      await pass_(2 * MIN);
      const late = SWAP_BEGINS_WITHIN_MS - 12 * SEC;
      check("... counted from when the server was asked: a word that took its time leaves less", same(by.slice(2), [late, late]), by);
    }
    check("one that nobody has heard of is only given up as never made long after nothing of it could begin", SWAP_NEVER_AFTER_MS >= 2 * SWAP_BEGINS_WITHIN_MS);
    const x = world();
    const q = x.page("ann");
    x.fate.of = () => (x.asked.length === 1 ? { heard: 40 * SEC } : {});
    const tap = tapFor("ann", MEME, 100);
    const r = await until(q.place(tap));
    check("... it gets to it too late: nothing is signed, nothing is placed", !r.ok && !r.unsure && x.tooLate() === 1 && x.made.size === 0 && x.store.all().length === 0, r);
    const again = await until(q.place(tap));
    const [first] = (await x.book()).swaps;
    check("... the server has heard that nothing came, and there is another", again.ok && x.asked.length === 2 && first.moved === 0n, [again, x.asked, first]);
  });

  await story("an app that fails to answer, and swaps all the same", async () => {
    const w = world();
    const p = w.page("ann");
    const real = p.swaps.before;
    w.fate.of = () => ({ heard: 2 * SEC, ms: 8 * SEC });
    p.swaps.before = (swap) => {
      void real(swap);
      return Promise.reject(new Error("the wallet kit was restarted"));
    };
    const tap = tapFor("ann", MEME, 100);
    const r = await until(p.place(tap));
    check("nothing is placed at first", !r.ok && !r.unsure && r.error.message === NOT_PLACED && w.made.size === 0, r);
    check("... and the second tap makes no second swap: nobody can say yet that the first came to nothing", (await until(p.place(tap))).ok && w.asked.length === 1 && w.made.size === 1, w.asked);
  });

  await story("a swap that comes in late", async () => {
    for (const [what, late, clock] of [["25 minutes", 25 * MIN, 0], ["five hours", 5 * HOUR, 0], ["five hours, on a phone whose clock is three hours slow", 5 * HOUR, -3 * HOUR], ["25 minutes, on one that is fast", 25 * MIN, HOUR]] as const) {
      const w = world();
      const p = w.page("ann");
      w.clocks.set("ann", clock);
      w.fate.of = ({ back }) => (back ? {} : { ms: late, is: "unsure" });
      const r = await until(p.place(tapFor("ann", MEME, 1_000)));
      for (const end = now + late - 6 * MIN; now < end; await pass_(5 * MIN)) p.desk.look();
      check(`${what} late: it is not forgotten while nobody can tell what comes of it`, !r.ok && w.sums(false) === 0n && w.asked.length === 1 && (await w.book()).swaps[0]?.moved === null, [r, w.asked]);
      await pass_(10 * MIN);
      p.desk.look();
      await pass_(5 * MIN);
      check("... and goes back when it is there, all of it", w.sums(false) > 0n && w.there(ANN) === keep("solana") && w.sums(true) === w.sums(false) - keep("solana"), [w.asked, w.worth(w.there(ANN))]);
    }
    // Meanwhile they place another: it is not taken to be there before it is, nor is
    // anything else that they have taken for it.
    const w = world();
    const p = w.page("ann");
    w.put(ANN, w.units(60));
    w.fate.of = () => ({ ms: 25 * MIN, is: "unsure" });
    await until(p.place(tapFor("ann", MEME, 500)));
    w.fate.of = () => ({});
    const from = now;
    stands(await until(p.place(tapFor("ann", GRAD, 50))));
    check("an order that their own coin pays for is placed as ever, but for a moment", w.asked.length === 1 && now - from <= SWAP_WAITED_FOR_MS + 2 * SEC, [w.asked, now - from]);
    const second = now;
    stands(await until(p.place(tapFor("ann", GRAD, 80))));
    check("... and one that needs a swap has its own", w.asked.length === 2 && now - second <= SWAP_WAITED_FOR_MS + 10 * SEC, [w.asked, now - second]);
    await pass_(6 * MIN);
    const third = now;
    stands(await until(p.place(tapFor("ann", GRAD, 80))));
    check("... which waits for the late one no more once five minutes are over", w.asked.length === 3 && now - third <= 10 * SEC, [w.asked, now - third]);
  });

  await story("an app that cannot say what came of a swap", async () => {
    const w = world();
    const p = w.page("ann");
    w.fate.of = ({ back }) => (back ? {} : { is: "unsure" });
    w.downUntil.moved = now + 24 * HOUR;
    const none = await until(p.place(tapFor("ann", MEME, 100)));
    w.fate.of = () => ({});
    const from = now;
    const id = await until(p.place(tapFor("ann", GRAD, 50)));
    check("it is waited for a moment; then what its owner asks for meanwhile goes on, with a swap of its own", !none.ok && id.ok && now - from <= SWAP_WAITED_FOR_MS + SWAP_TOLD_WITHIN_MS + 10 * SEC && w.asked.length === 2, [w.asked, now - from]);
    await pass_(HOUR);
    const { swaps } = await w.book();
    const often = w.wondered.length;
    check("... it stays on the record, and is asked for a few more times", swaps[0].moved === null && often < 20 && w.sums(true) === 0n, [often, swaps]);
    w.downUntil.moved = 0;
    p.desk.look();
    await pass_(5 * MIN);
    check("... until the app can say: then what is more than that order needs goes back", (await w.book()).swaps.every((s) => s.moved !== null) && near(w.worth(w.sums(true)), w.worth(w.sums(false)) - 51.5), [w.asked, await w.book()]);
    value(await w.service.cancel("ann", stands(id)), "the cancel");
    p.desk.look();
    await pass_(5 * MIN);
    check("... and what that order was placed with, when it is over: it was made of dollars", w.there(ANN) === keep("solana"), [w.asked, w.worth(w.there(ANN))]);
  });

  await story("an app that breaks its word", async () => {
    const w = world();
    const p = w.page("ann");
    const real = { ...p.swaps };
    const gives = () => {
      throw new Error("not a promise at all");
    };
    Object.assign(p.swaps, { before: gives, after: gives, movedBy: gives });
    const tap = tapFor("ann", MEME, 100);
    const r = await until(p.place(tap));
    check("what throws where it should answer is no answer", !r.ok && !r.unsure && r.error.message === NOT_PLACED && w.store.all().length === 0, r);
    // (Nothing at all, where it should say what came of it.)
    const n = world();
    const t = n.page("ann");
    let asked = 0;
    Object.assign(t.swaps, { before: async () => undefined, movedBy: async () => ((asked += 1), await pause(50), null) });
    const nothing = await until(t.place(tapFor("ann", MEME, 100)));
    // (Once for the order, and once more as the page looks after it.)
    check("... and so is nothing at all: it is asked what came of that, and not without end", !nothing.ok && !nothing.unsure && nothing.error.message === NOT_PLACED && asked === 2, [nothing, asked]);
    const m = world();
    const s = m.page("ann");
    m.fate.of = () => ({ is: "unsure" });
    Object.assign(s.swaps, { movedBy: async () => undefined });
    await until(s.place(tapFor("ann", MEME, 100)));
    await pass_(10 * MIN);
    check("... where it should say what came of one, too: that is not taken for none", (await m.book()).swaps.length > 0 && (await m.book()).swaps.every((it) => it.moved === null), await m.book());
    const v = world();
    const u = v.page("ann");
    const its = u.swaps.before;
    u.swaps.before = async (swap) => ({ ...(await its(swap)), ok: true, units: -5_000n });
    const [other, once] = [tapFor("ann", MEME, 100), v.asked.length];
    await until(u.place(other));
    u.swaps.before = its;
    check("less than nothing cannot have come in: it is taken for nothing, and stands in nobody's way", once === 0 && (await until(u.place(other))).ok && v.asked.length === 1 && (await v.book()).swaps[0].moved === 0n, [v.asked, await v.book()]);
    Object.assign(p.swaps, { ...real, after: gives });
    const id = stands(await until(p.place(tap)));
    value(await w.service.cancel("ann", id), "the cancel");
    p.desk.look();
    await pass_(5 * MIN);
    Object.assign(p.swaps, real);
    p.desk.look();
    await pass_(5 * MIN);
    check("... on the way back as well: a later look brings it back", w.there(ANN) === keep("solana") && w.sums(false) > 0n, [w.asked, await w.book()]);
  });

  await story("a moment's trouble, once its money is there", async () => {
    const slow = { code: "RATE_LIMITED", status: 429, message: "Too many tries." } as unknown as OrderRefusal;
    for (const [what, refuses, ms] of [
      ["the price cannot be read", refusal("PRICE_UNAVAILABLE"), 40 * SEC],
      ["the wallet cannot be read", refusal("BALANCE_UNAVAILABLE"), 40 * SEC],
      ["something else is being done to it", refusal("BUSY"), 40 * SEC],
      ["too many requests", slow, 40 * SEC],
      ["the price cannot be read, for a second", refusal("PRICE_UNAVAILABLE"), SEC],
      ["something else is being done to it, for a second", refusal("BUSY"), SEC],
    ] as const) {
      const w = world();
      const p = w.page("ann");
      let over = 0;
      w.says.place = () => {
        if (w.sums(false) === 0n) return null;
        over ||= now + ms;
        return now < over ? refuses : null;
      };
      const tap = tapFor("ann", MEME, 1_000);
      const r = await until(p.place(tap));
      if (ms === SEC) check(`${what}: it is asked again, and placed`, r.ok && w.asked.length === 1, r);
      else {
        check(`${what}: its owner is told that, and its money waits`, !r.ok && r.error.message === refuses.message && w.sums(true) === 0n && w.sums(false) > 0n, r);
        await pass_(MIN);
        check("... they tap again: one order, and one swap", (await until(p.place(tap))).ok && w.asked.length === 1 && w.store.all().length === 1, w.asked);
      }
    }
    const x = world();
    const q = x.page("ann");
    x.put(ANN, x.units(200));
    x.says.place = () => refusal("BUSY");
    const from = now;
    const busy = await until(q.place(tapFor("ann", MEME, 100)));
    check("an order that needed no swap is not asked for again where its refusal says why", !busy.ok && now === from, [busy, now - from]);

    const w = world();
    const p = w.page("ann");
    w.counts.on = true;
    w.put(ANN, w.units(1_000));
    // Its owner moves one order about, one request each time, and then wants more of it.
    let id: string | null = null;
    for (let i = 0; i < ORDER_LIMITS.place.max - 1; i += 1) {
      id = stands(await until(p.place(tapFor("ann", MEME, 500, { levelUsd: 90 - i / 10, ...(id ? { replaces: id } : {}) }))));
      await pass_(5 * SEC);
    }
    const tap = tapFor("ann", MEME, 2_000, { levelUsd: 80, replaces: id });
    const r = await until(p.place(tap));
    check("the last request that they have goes out before its swap: the money waits", !r.ok && w.asked.length === 1 && w.sums(false) > 0n && w.sums(true) === 0n, [r, w.asked]);
    await pass_(MIN);
    w.counts.place.length = 0;
    check("... and the same tap places it", (await until(p.place(tap))).ok && w.asked.length === 1, w.asked);
  });

  await story("another account in the same browser", async () => {
    const w = world();
    const p = w.page("ann", "one phone");
    p.place(tapFor("ann", MEME, 100)).catch(() => {});
    await pass_(3 * SEC);
    p.close();
    const bobs = w.page("bob", "one phone");
    bobs.desk.look();
    await pass_(10 * MIN);
    check("another account's swap is none of its own: it is left where it is", w.sums(true) === 0n && w.asked.length === 1 && w.wondered.length === 0 && (await w.book()).swaps[0].moved === null);
    const back = w.page("ann", "one phone");
    back.desk.look();
    await pass_(10 * MIN);
    check("... until its owner is there again", w.there(ANN) === keep("solana") && w.sums(true) > 0n, w.asked);
  });
}

// ─────────────────────────── after an order ───────────────────────────
async function afterOne() {
  const fee = keep("solana");
  /** (What has just come in waits for an order for two minutes: these are older.) */
  await story("what goes back", async () => {
    const w = world();
    const p = w.page("ann");
    const id = stands(await until(p.place(tapFor("ann", MEME, 100))));
    p.desk.look();
    await pass_(10 * MIN);
    check("nothing while the order stands", w.sums(true) === 0n && w.asked.length === 1);
    await over(w, id);
    p.its.told.length = 0;
    p.desk.look();
    await pass_(MIN);
    check("taken down: all that was swapped for it at once, but for a network fee; and then there is no more", nearly(w.asked.slice(1), ["after", 101 * 1.01 - 1]) && w.there(ANN) === fee && nearly([p.its.told[1].replace("back, came", "after")], ["after", 101 * 1.01 - 1]) && p.its.told.slice(2).every((t) => t === "back") && p.its.told.length === 3 && w.peek(id).bookedAt !== null, [w.asked, p.its.told]);

    const two = stands(await until(p.place(tapFor("ann", MEME, 60))));
    await pass_(LIMIT_ORDER_LASTS_MS + HOUR);
    await w.service.sweep();
    p.desk.look();
    await pass_(MIN);
    check("its thirty days are over: the same", w.peek(two).status === "expired" && w.there(ANN) === fee && w.sums(true) === w.sums(false) - fee, [w.asked, w.worth(w.there(ANN))]);

    const three = stands(await until(p.place(tapFor("ann", MEME, 50))));
    w.rate.solana = 200;
    check("it comes to its price, with a coin that is worth twice as much now", await w.reach(three));
    const paid = await w.trade("ann", three);
    p.desk.look();
    await pass_(3 * MIN);
    check("... it buys for its dollars, and the rest of what was swapped goes back", near(w.worth(paid), 50) && w.there(ANN) === fee && w.sums(true) === w.sums(false) - fee - paid, [w.worth(w.there(ANN)), w.asked]);

    // Their own coin is never swapped, whatever goes back.
    const x = world();
    const q = x.page("ann");
    x.put(ANN, x.units(40));
    const four = stands(await until(q.place(tapFor("ann", MEME, 100))));
    await over(x, four);
    q.desk.look();
    await pass_(5 * MIN);
    check("what lay there before is their own, and stays", x.there(ANN) === x.units(40) && x.sums(true) === x.sums(false), [x.asked, x.worth(x.there(ANN))]);
  });

  await story("what was swapped beyond its dollars", async () => {
    // By the swap itself, which brings a little more than it was asked for; and by the
    // coin, which was worth more by the time that it was there.
    for (const [size, to, ms] of [[15_000, 100, 8 * SEC], [1_000, 110, 30 * SEC]] as const) {
      const w = world();
      const p = w.page("ann");
      w.fate.of = () => ({ ms });
      const placing = p.place(tapFor("ann", MEME, size));
      await pass_(ms / 2);
      w.rate.solana = to;
      const o = w.peek(stands(await until(placing)));
      const more = w.worth(w.sums(false) - (o.payMostRaw as bigint));
      check(`$${size}, and $${more.toFixed(0)} more than that was swapped: the order takes its dollars`, more > 80 && o.swappedRaw === o.payMostRaw, [w.worth(o.swappedRaw as bigint), w.asked]);
      await pass_(5 * MIN);
      check("... and what is more than that goes back while it stands", w.there(ANN) - (o.payMostRaw as bigint) >= fee && w.there(ANN) - (o.payMostRaw as bigint) <= fee * 2n && w.sums(true) > 0n, [w.asked, w.worth(w.there(ANN))]);
    }
  });

  await story("a coin that is worth more by now", async () => {
    const w = world();
    const p = w.page("ann");
    const one = stands(await until(p.place(tapFor("ann", MEME, 100))));
    w.rate.solana = 200;
    const two = stands(await until(p.place(tapFor("ann", GRAD, 100))));
    const both = [one, two].reduce((sum, id) => sum + (w.peek(id).payMostRaw as bigint), 0n);
    check("what one order has is not promised to a second for its being worth more than its dollars", w.asked.length === 2 && both + fee <= w.there(ANN), [w.asked, both, w.there(ANN)]);
  });

  await story("a stop that Sigma has sold by", async () => {
    const w = world();
    const p = w.page("ann");
    w.put(ANN, w.units(5));
    const id = stands(await until(p.place(stopOn("ann"))));
    if (!(await w.reach(id))) throw new Error("it is not ready");
    await w.trade("ann", id, { away: true });
    await pass_(3 * SEC);
    p.desk.look();
    await pass_(MIN);
    check("what it brought in is dollars as soon as its owner is there", nearly(w.asked, ["after", 40]) && w.there(ANN) === w.units(5), w.asked);
    const own = stands(await until(p.place(stopOn("ann", GRAD))));
    if (!(await w.reach(own))) throw new Error("it is not ready");
    await w.trade("ann", own);
    p.desk.look();
    await pass_(10 * MIN);
    check("... and one that they slid themselves is for that page to bring back", w.peek(own).status === "filled" && w.asked.length === 1, w.asked);
  });

  await story("an order that is changed", async () => {
    const w = world();
    const p = w.page("ann");
    w.fate.of = () => ({ brings: 1.001 });
    const one = stands(await until(p.place(tapFor("ann", MEME, 100))));
    const both = stands(await until(p.place(tapFor("ann", MEME, 100, { replaces: one, levelUsd: 85 }))));
    await pass_(10 * MIN);
    check("to another price: its money stays, and there is no swap at all", w.asked.length === 1 && w.sums(true) === 0n && w.peek(both).swappedRaw === w.units(100) && w.peek(one).status === "cancelled", [w.asked, w.peek(both).swappedRaw]);
    const more = stands(await until(p.place(tapFor("ann", MEME, 150, { replaces: both }))));
    check("to more: what is missing for that is swapped", nearly(w.asked.slice(1), ["before", 151 - 101.1]) && near(w.worth(w.peek(more).payMostRaw as bigint), 150), w.asked);
    const less_ = stands(await until(p.place(tapFor("ann", MEME, 40, { replaces: more }))));
    await pass_(10 * MIN);
    check("to less: the rest goes back", w.asked.length === 3 && near(w.worth(w.peek(less_).swappedRaw as bigint), 40) && w.there(ANN) >= w.units(41) && w.there(ANN) < w.units(42), [w.asked, w.worth(w.there(ANN))]);
    const no = await until(p.place(tapFor("ann", MEME, 40, { replaces: less_, levelUsd: 200 })));
    await pass_(10 * MIN);
    check("... a change that is refused moves nothing", !no.ok && w.asked.length === 3 && w.peek(less_).status === "open");
  });

  await story("several that are over", async () => {
    const w = world();
    const p = w.page("ann");
    const ids: string[] = [];
    for (const size of [30, 40, 50]) ids.push(stands(await until(p.place(tapFor("ann", size === 40 ? GRAD : MEME, size)))));
    const [first, ...rest] = ids;
    await over(w, first);
    p.desk.look();
    await pass_(MIN);
    check("one of three: what it had goes back, and the others keep theirs", w.there(ANN) >= w.units(40 + 50) + fee && w.there(ANN) < w.units(40 + 50) + 3n * fee && w.asked.length === 4, [w.asked, w.worth(w.there(ANN))]);
    await over(w, ...rest);
    w.fate.of = () => ({ is: "fails" });
    p.desk.look();
    p.desk.look();
    await pass_(MIN);
    check("... what the others had goes back in one, and one that fails is not tried again at once", w.asked.length === 5 && (await w.book()).rest === w.there(ANN), [w.asked, await w.book()]);
    w.fate.of = () => ({});
    await pass_(BACK_AGAIN_MS);
    check("... but in two minutes", w.asked.length === 6 && w.there(ANN) === fee, w.asked);
    p.desk.look();
    await pass_(10 * MIN);
    check("... and then there is nothing to do", w.asked.length === 6);
  });

  await story("both networks", async () => {
    const w = world();
    const p = w.page("ann");
    const ids = [stands(await until(p.place(tapFor("ann", MEME, 60)))), stands(await until(p.place(tapFor("ann", HOOD, 60))))];
    await over(w, ...ids);
    p.desk.look();
    await pass_(MIN);
    check("a wallet on each: one swap after the other", w.asked.filter((a) => a.startsWith("after")).length === 2 && w.there(ANN) === fee && w.there(WALLETS.ann.robinhood) === keep("robinhood"), w.asked);
    const spelled = tapFor("ann", HOOD, 60, { wallet: WALLETS.ann.robinhood.toUpperCase().replace("0X", "0x") });
    stands(await until(p.place(spelled)));
    check("... and an address is the same however it is spelled", w.store.all().at(-1)?.wallet === WALLETS.ann.robinhood && (await p.free("robinhood")) < w.units(3, "robinhood"));
  });

  await story("an order while money goes back", async () => {
    for (const [what, page, ms, atMost] of [["in the same page", "ann", 8 * SEC, 30 * SEC], ["on another device", "laptop", 8 * SEC, 30 * SEC], ["which takes its time", "laptop", 2 * MIN, SWAP_WAITED_FOR_MS + 15 * SEC]] as const) {
      const w = world();
      const p = w.page("ann");
      await over(w, stands(await until(p.place(tapFor("ann", MEME, 100)))));
      w.fate.of = ({ back }) => (back ? { ms } : {});
      p.desk.look();
      await pass_(2 * SEC);
      const [begun, from] = [w.asked.length === 2 && w.sums(true) === 0n, now];
      const q = page === "ann" ? p : w.page("ann", page);
      const o = w.peek(stands(await until(q.place(tapFor("ann", GRAD, 100)))));
      const took = now - from;
      await pass_(3 * MIN);
      check(`${what}: it is not placed on coin that is leaving, but on its own`, begun && took <= atMost && w.sums(true) > 0n && w.there(ANN) >= (o.payMostRaw as bigint) + fee, [took, w.asked, w.worth(w.there(ANN))]);
    }
    const w = world();
    const p = w.page("ann");
    await over(w, stands(await until(p.place(tapFor("ann", GRAD, 100)))));
    w.fate.of = ({ back }) => (back ? { is: "hangs", ms: 30 * SEC } : {});
    p.desk.look();
    await pass_(SEC);
    const from = now;
    const r = await until(p.place(stopOn("ann")));
    check("a stop loss needs its fee, which is always left there: it is placed at once", r.ok && now === from && w.asked.length === 2, [r, now - from, w.asked]);
  });

  await story("money goes back while an order is placed", async () => {
    // The page asks what goes back, and before it has heard that, its owner has another
    // order placed. The one swap is not begun, and the order has what it would have taken.
    const w = world();
    const p = w.page("ann");
    await over(w, stands(await until(p.place(tapFor("ann", MEME, 100)))));
    p.its.road = () => ({ comes: 5 * SEC });
    p.desk.look();
    await pass_(SEC);
    p.its.road = () => ({});
    const from = now;
    const o = w.peek(stands(await until(p.place(tapFor("ann", GRAD, 100)))));
    const took = now - from;
    await pass_(MIN);
    check("the order comes first, and has its money: nothing is swapped for it, or back", w.asked.length === 1 && o.swappedRaw === o.payMostRaw && w.there(ANN) >= (o.payMostRaw as bigint) + fee, [w.asked, p.its.told]);
    const named = (await w.book()).swaps.filter((s) => s.back);
    check("... as soon as the page hears which one that was, and says that it will not be made", named.length === 1 && named[0].moved === 0n && took < 10 * SEC, [named, took]);
    await over(w, o.id);
    p.desk.look();
    await pass_(5 * MIN);
    check("... and all goes back in the end", w.there(ANN) === fee && (await w.book()).rest === fee, [w.asked, await w.book()]);

    const x = world();
    x.fate.of = () => ({ ms: 8 * SEC });
    const q = x.page("ann");
    const placing = q.place(tapFor("ann", MEME, 100));
    await pass_(SEC);
    q.desk.look();
    await pass_(SEC);
    const back = () => q.its.told.filter((t) => t.startsWith("back")).length;
    const meanwhile = back();
    stands(await until(placing));
    await pass_(SEC);
    check("while it is being placed nobody asks what goes back, and then somebody does", meanwhile === 0 && back() === 1, q.its.told);
  });

  await story("an order that has its money and does not stand yet", async () => {
    const w = world();
    const p = w.page("ann");
    const one = tapFor("ann", MEME, 100);
    const placing = p.place(one);
    await pass_(5 * SEC);
    p.its.offline = true;
    const lost = await until(placing);
    p.its.offline = false;
    const q = w.page("ann", "laptop");
    const two = stands(await until(q.place(tapFor("ann", GRAD, 100))));
    check("another that is placed meanwhile has it: what lies there is the next one's", !lost.ok && lost.unsure && w.asked.length === 1, w.asked);
    const first = stands(await until(p.place(one)));
    const both = [first, two].reduce((sum, id) => sum + (w.peek(id).payMostRaw as bigint), 0n);
    check("... and the first, asked for again, has another swapped for it", w.asked.length === 2 && both + fee <= w.there(ANN), [w.asked, both]);

    // Bought by hand, between the swap and the order.
    const x = world();
    const s = x.page("ann");
    x.put(ANN, x.units(40));
    const held = now + 14 * SEC;
    x.says.place = () => (x.sums(false) > 0n && now < held ? refusal("PRICE_UNAVAILABLE") : null);
    const mine = s.place(tapFor("ann", MEME, 100));
    await pass_(SEC);
    const early = await s.free("solana");
    await pass_(9 * SEC);
    const free = await s.free("solana");
    x.add(ANN, -free);
    const o = x.peek(stands(await until(mine)));
    check("a trade by hand is told what is not its to spend, before that has come in and after", early === 0n && x.sums(false) > 0n && x.worth(free) < 40 && x.there(ANN) >= (o.payMostRaw as bigint) + fee, [early, x.worth(free), x.asked]);
    check("... nor is what waits for orders", (await s.free("solana")) < x.units(2));
    await pass_(10 * MIN);
    check("... nor what an order that is being paid for by hand has: that is its own", (await x.service.aside("ann", "solana", ANN, o.id)) === 0n && (await x.service.aside("ann", "solana", ANN)) === (o.payMostRaw as bigint) + each("solana"));
  });

  await story("what their owner has spent", async () => {
    const w = world();
    const p = w.page("ann");
    const other = stands(await until(p.place(tapFor("ann", GRAD, 100))));
    const id = stands(await until(p.place(tapFor("ann", MEME, 1_000))));
    await pass_(HOUR);
    w.add(ANN, -w.units(300));
    await over(w, id);
    p.desk.look();
    await pass_(5 * MIN);
    const left = w.there(ANN);
    check("what is there of it goes back now, and the order that stands has its own", w.sums(true) > w.units(700) && left >= (w.peek(other).payMostRaw as bigint) + fee && left < w.units(104), [w.worth(left), w.asked]);
    w.add(ANN, w.units(500));
    p.desk.look();
    await pass_(HOUR);
    await over(w, other);
    p.desk.look();
    await pass_(HOUR);
    check("... and what they send there themselves, later, is theirs", w.there(ANN) === w.units(500), w.worth(w.there(ANN)));

    // By hand on a page, or somewhere else and a page looks. It is written down then: so
    // what they send there later is theirs.
    for (const [how, by] of [["on a page", 0], ["on a page, and the node is ten seconds behind", 10 * SEC], ["somewhere else", 0]] as const) {
      const y = world();
      const s = y.page("ann");
      const id = stands(await until(s.place(tapFor("ann", MEME, 100))));
      await pass_(HOUR);
      Object.assign(y.behind, { wallet: ANN, by, until: now + HOUR });
      const spends = async () => y.add(ANN, -y.units(100));
      if (how === "somewhere else") {
        await spends();
        await pass_(MIN);
        s.desk.look();
      } else void s.desk.byHand(spends);
      await pass_(by + SWAP_SHOWN_WITHIN_MS);
      check(`what they have spent ${how} is no order's any more`, near(y.worth(y.peek(id).swappedRaw as bigint), 2.01), y.peek(id).swappedRaw);
      y.behind.until = 0;
      y.add(ANN, y.units(500));
      await over(y, id);
      s.desk.look();
      await pass_(10 * MIN);
      check("... and their own is left alone", y.there(ANN) === y.units(500), [y.asked, y.worth(y.there(ANN))]);
    }

    // As another order's money goes back, or right after another one has traded. Less is
    // there than was counted, and for a moment nobody can tell why.
    for (const how of ["goes back", "pays"]) {
      const v = world();
      const u = v.page("ann");
      const [gone, stays] = [stands(await until(u.place(tapFor("ann", MEME, 100)))), stands(await until(u.place(tapFor("ann", GRAD, 60))))];
      if (how === "pays") {
        await v.reach(gone);
        await v.trade("ann", gone, { pays: 1, away: true });
      } else await over(v, gone);
      v.fate.of = () => ({ ms: 4 * SEC });
      if (how === "pays") v.add(ANN, -v.units(40));
      u.desk.look();
      await pass_(3 * SEC);
      if (how !== "pays") v.add(ANN, -v.units(40));
      await pass_(2 * SEC);
      const [was, lacks] = [v.peek(stays).swappedRaw as bigint, v.units(60) - v.there(ANN)];
      await pass_(how === "pays" ? 3 * MIN : SHOWN_AFTER_MS + SWAP_LOOK_EVERY_MS);
      const backs = v.asked.filter((a) => a.startsWith("after")).length;
      check(`... where that ${how}: it is looked at once more ${how === "pays" ? "in a while" : "in some seconds"}, and written down`, was === v.units(60) && lacks > 0n && v.peek(stays).swappedRaw === v.there(ANN) && backs === (how === "pays" ? 0 : 1), [was, lacks, v.peek(stays).swappedRaw, v.there(ANN), v.asked]);
    }

    // All of it is spent. A new order has its own, though another is short of its money.
    const x = world();
    const q = x.page("ann");
    const short = stands(await until(q.place(tapFor("ann", GRAD, 100))));
    x.put(ANN, 0n);
    const own = x.peek(stands(await until(q.place(tapFor("ann", MEME, 30)))));
    check("an order pays for itself, and never for another whose money their owner has spent, but for what that one's trade costs", nearly(x.asked.slice(1), ["before", 31.5]) && near(x.worth(own.payMostRaw as bigint), 30) && x.peek(short).status === "open", x.asked);
    await over(x, short, own.id);
    q.desk.look();
    await pass_(5 * MIN);
    check("... and no more goes back than is there", x.there(ANN) === fee && (await x.book()).rest === fee, [x.asked, await x.book()]);
  });

  await story("beside a trade by hand", async () => {
    // What is swapped for that one comes in, and is spent a moment later.
    const w = world();
    const p = w.page("ann");
    const from = now;
    const traded = p.desk.byHand(async () => {
      w.add(ANN, w.units(200));
      await pause(4 * SEC);
      w.add(ANN, -w.units(200));
      return now;
    });
    await pass_(SEC);
    const o = w.peek(stands(await until(p.place(tapFor("ann", MEME, 100)))));
    check("an order waits until it is over, and has a swap of its own", nearly(w.asked, ["before", 101]) && w.there(ANN) >= (o.payMostRaw as bigint) + fee && now - from <= 4 * SEC + SHOWN_AFTER_MS + 2 * SWAP_LOOK_EVERY_MS + 8 * SEC, [w.asked, now - from]);
    check("... and the trade has its own answer at once", (await until(traded)) === from + 4 * SEC);
    const failed = await until(p.desk.byHand(() => Promise.reject(new Error("no"))).then(() => "done", (e: Error) => e.message));
    const second = now;
    check("... or its own trouble, which holds nobody up either", failed === "no" && (await until(p.place(tapFor("ann", GRAD, 50)))).ok && now - second <= SHOWN_AFTER_MS + SWAP_LOOK_EVERY_MS + 9 * SEC, [failed, now - second]);

    const x = world();
    const q = x.page("ann");
    x.put(ANN, x.units(200));
    void q.desk.byHand(() => never());
    const third = now;
    stands(await until(q.place(tapFor("ann", MEME, 100))));
    check("one that hangs holds an order up for two minutes, and no longer", now - third >= SWAP_WAITED_FOR_MS - SWAP_LOOK_EVERY_MS && now - third <= SWAP_WAITED_FOR_MS + SWAP_LOOK_EVERY_MS, now - third);
    const fourth = now;
    check("... and not the next one as well", (await until(q.place(tapFor("ann", GRAD, 50)))).ok && now === fourth, now - fourth);
    // (Each one counts for itself, however long after the last.)
    const z = world();
    const l = z.page("ann");
    await until(l.desk.byHand(async () => {}));
    await pass_(5 * MIN);
    void l.desk.byHand(async () => {
      z.add(ANN, z.units(200));
      await pause(4 * SEC);
      z.add(ANN, -z.units(200));
    });
    await pass_(SEC);
    const beside = z.peek(stands(await until(l.place(tapFor("ann", MEME, 100)))));
    check("the next trade by hand is waited for as the first one was", nearly(z.asked, ["before", 101]) && z.there(ANN) >= (beside.payMostRaw as bigint) + fee, [z.asked, z.worth(z.there(ANN))]);

    // Nothing goes back while it may be spending that.
    const y = world();
    const s = y.page("ann");
    await over(y, stands(await until(s.place(tapFor("ann", MEME, 100)))));
    let done!: () => void;
    void s.desk.byHand(() => new Promise<void>((goOn) => (done = goOn)));
    s.desk.look();
    await pass_(MIN);
    check("nothing goes back meanwhile", y.asked.length === 1, y.asked);
    done();
    await pass_(SHOWN_AFTER_MS + 10 * SEC);
    check("... but as soon as it is over, and the wallet shows it", y.asked.length === 2 && y.there(ANN) === fee, y.asked);

    const v = world();
    const u = v.page("ann");
    await over(v, stands(await until(u.place(tapFor("ann", MEME, 100)))));
    u.its.road = () => ({ comes: 2 * SEC });
    u.desk.look();
    await pass_(SEC);
    void u.desk.byHand(async () => v.add(ANN, -v.units(60)));
    await pass_(SEC + 500);
    const [asked, book] = [v.asked.length, await v.book()];
    check("... nor what was asked for just before it began", asked === 1 && book.swaps.at(-1)?.back === true, [v.asked, book]);
    await pass_(10 * MIN);
    check("... what is left then does, and no more", nearly(v.asked.slice(1), ["after", 41.01]) && v.there(ANN) === fee && (await v.book()).swaps.every((s) => s.moved !== null), [v.asked, await v.book()]);

    // A node shows what was there before, for some seconds.
    const t = world();
    const r = t.page("ann");
    t.put(ANN, t.units(150));
    await over(t, stands(await until(r.place(tapFor("ann", MEME, 250)))));
    Object.assign(t.behind, { wallet: ANN, by: 2 * SEC, until: now + HOUR });
    void r.desk.byHand(async () => t.add(ANN, -t.there(ANN)));
    await pass_(MIN);
    t.add(ANN, t.units(300));
    await pass_(10 * MIN);
    check("what a trade by hand has just spent is not asked for once more", t.asked.length === 1 && t.there(ANN) === t.units(300), [t.asked, t.worth(t.there(ANN))]);
  });

  await story("trades by hand, one right after the other", async () => {
    // An order is taken down while one is made. The next one spends what it left, and the one
    // after that is a sale, which brings in some of their own.
    for (const [gap, takes] of [[0, SEC], [0, 3 * SEC], [SEC, 3 * SEC], [2 * SEC, 3 * SEC], [4 * SEC, 3 * SEC], [20 * SEC, 3 * SEC]]) {
      const w = world();
      const p = w.page("ann");
      const id = stands(await until(p.place(tapFor("ann", MEME, 100))));
      w.add(ANN, w.units(30));
      await pass_(10 * MIN);
      const first = p.desk.byHand(() => pause(3 * SEC));
      await pass_(SEC);
      await over(w, id);
      p.desk.look();
      await until(first);
      await pass_(gap);
      await until(
        p.desk.byHand(async () => {
          await pause(3 * SEC);
          w.add(ANN, -(await p.free("solana")));
        })
      );
      await pass_(gap);
      await until(
        p.desk.byHand(async () => {
          await pause(takes);
          w.add(ANN, w.units(150));
        })
      );
      await pass_(15 * MIN);
      check(`${gap / SEC} s apart, the last of ${takes / SEC} s: what they brought in is their own, and stays`, w.there(ANN) >= w.units(150) && w.there(ANN) <= w.units(150) + fee && (await w.book()).rest <= fee, [w.asked, w.worth(w.there(ANN)), p.its.told]);
    }
    // Two are taken down. As the first one's money goes back they spend the second one's, and
    // sell something after that. (While a swap is still going nobody can tell what else is
    // gone: so not before it is over.)
    for (const takes of [2 * SEC, 8 * SEC, 25 * SEC, 60 * SEC]) {
      const w = world();
      const p = w.page("ann");
      const [one, two] = [stands(await until(p.place(tapFor("ann", MEME, 100)))), stands(await until(p.place(tapFor("ann", GRAD, 100))))];
      await pass_(10 * MIN);
      w.fate.of = ({ back }) => ({ ms: back ? takes : 8 * SEC });
      const wentBack = () => w.sums(true) > 0n;
      for (const id of [one, two]) {
        value(await w.service.cancel("ann", id), "the cancel");
        p.desk.look();
        await pass_(100);
      }
      await until(p.desk.byHand(async () => w.add(ANN, -(await p.free("solana")))));
      const midway = !wentBack();
      while (!wentBack()) await pass_(SEC);
      await pass_(SHOWN_AFTER_MS + SWAP_LOOK_EVERY_MS);
      await until(p.desk.byHand(async () => w.add(ANN, w.units(150))));
      await pass_(20 * MIN);
      check(`as money goes back for ${takes / SEC} s: what a sale brings in some seconds after that is their own, and stays`, midway && w.there(ANN) >= w.units(150) && w.there(ANN) <= w.units(150) + fee, [w.asked, w.worth(w.there(ANN)), p.its.told]);
    }
    // ... and on the other chain it is seen at once, also while the app is asked what came of
    // a swap and does not say. (Such a look is no more than that: it asks for no swap.)
    for (const beside of ["money goes back", "nobody says what came of a swap"]) {
      const w = world();
      const p = w.page("ann");
      const [one, two] = [stands(await until(p.place(tapFor("ann", MEME, 100)))), stands(await until(p.place(tapFor("ann", HOOD, 100))))];
      await pass_(10 * MIN);
      if (beside === "money goes back") {
        w.fate.of = ({ back }) => ({ ms: back ? 25 * SEC : 8 * SEC });
        value(await w.service.cancel("ann", two), "the cancel");
      } else {
        w.fate.of = () => ({ is: "unsure" });
        void p.place(tapFor("ann", { ...HOOD, address: `0x${"5".repeat(40)}` }, 60));
        await pass_(MIN);
        p.swaps.movedBy = () => never();
        await pass_(9 * MIN);
      }
      p.desk.look();
      await pass_(SEC);
      const from = p.its.told.length;
      const trade = p.desk.byHand(async () => {
        value(await w.service.cancel("ann", one), "the cancel");
        await pause(SEC);
        w.add(ANN, -(await p.free("solana")));
      });
      await until(trade);
      const spent = w.there(ANN);
      await pass_(3 * SEC);
      const [has, told] = [(await w.book()).rest, p.its.told.slice(from)];
      await until(p.desk.byHand(async () => w.add(ANN, w.units(150))));
      await pass_(20 * MIN);
      check(`beside that on the other chain, as ${beside}: what they spend is written down at once`, spent <= fee && has <= fee && told.length > 0 && told.every((t) => t === "look") && w.there(ANN) >= w.units(150) && w.there(ANN) <= w.units(150) + fee, [w.worth(spent), w.worth(has), w.worth(w.there(ANN)), w.asked, p.its.told]);
    }
    // They pay out what an order has, and put the phone away.
    const x = world();
    const q = x.page("ann");
    const id = stands(await until(q.place(tapFor("ann", MEME, 100))));
    await pass_(10 * MIN);
    await until(q.desk.byHand(async () => x.add(ANN, -x.units(100))));
    await pass_(SEC);
    q.close();
    x.add(ANN, x.units(300));
    await over(x, id);
    await pass_(HOUR);
    x.page("ann").desk.look();
    await pass_(10 * MIN);
    check("... nor does it take a page that is still there three seconds later", x.there(ANN) >= x.units(300) && x.there(ANN) <= x.units(300) + fee, [x.asked, x.worth(x.there(ANN))]);
  });

  await story("trades by hand while an order is being placed", async () => {
    // Another one was taken down, and its page was closed before that could go back. On the
    // next one an order is placed, whose own swap takes a while.
    for (const [asset, on] of [[HOOD, "on the other chain"], [GRAD, "in the same wallet"]] as const) {
      const w = world();
      const one = w.page("ann");
      const id = stands(await until(one.place(tapFor("ann", MEME, 100))));
      await pass_(10 * MIN);
      one.close();
      await over(w, id);
      w.fate.of = () => ({ ms: 40 * SEC });
      const p = w.page("ann");
      const placing = p.place(tapFor("ann", asset, 250));
      await pass_(5 * SEC);
      const free = w.there(ANN) - fee;
      await until(p.desk.byHand(async () => w.add(ANN, -free)));
      await pass_(5 * SEC);
      const has = (await w.book()).rest;
      w.add(ANN, w.units(300));
      const o = w.peek(stands(await until(placing)));
      await pass_(15 * MIN);
      const own = w.there(ANN) - (o.chain === "solana" ? (o.swappedRaw as bigint) : 0n);
      check(`${on}: what they spend is written down all the same, and what comes in after it is their own`, has <= fee && own >= w.units(300) && [...w.made.values()].every((m) => !m.back || m.chain !== "solana"), [w.worth(has), w.worth(own), w.asked, p.its.told]);
      check("... and nobody was asked for any of it to go back before that order stood", p.its.told.indexOf("back") > p.its.told.findIndex((t) => t.startsWith("ask, came")) && p.its.told.includes("look"), p.its.told);
    }

    // What has come in for the order that is being placed is told with it, and not before:
    // until then nobody else counts on it.
    for (const also of ["", ", as money goes back on the other chain"]) {
      const x = world();
      const q = x.page("ann");
      const old = stands(await until(q.place(tapFor("ann", HOOD, 100))));
      await pass_(10 * MIN);
      x.fate.of = ({ back }) => ({ ms: back ? MIN : 5 * SEC });
      if (also) {
        value(await x.service.cancel("ann", old), "the cancel");
        q.desk.look();
        await pass_(SEC);
      }
      q.its.told.length = 0;
      const placing = q.place(tapFor("ann", MEME, 100));
      await pass_(3 * SEC);
      const trade = q.desk.byHand(() => pause(10 * SEC));
      await pass_(6 * SEC);
      q.desk.look();
      await until(trade);
      stands(await until(placing));
      const looks = q.its.told.filter((t) => t.startsWith("look"));
      check(`what came in for an order is told with it, and not by a look beside it${also}`, looks.length > 0 && looks.every((t) => t === "look") && q.its.told.filter((t) => t.startsWith("ask, came")).length === 1 && x.sums(true) === 0n, q.its.told);
    }
  });

  await story("a stop beside trades by hand", async () => {
    // It takes a fee and no more, and the price may be falling.
    for (const how of ["one that hangs", "one every four seconds"]) {
      const w = world();
      const p = w.page("ann");
      w.put(ANN, w.units(50));
      let trades = true;
      const trading = async () => {
        while (trades) {
          void p.desk.byHand(() => (how === "one that hangs" ? never() : pause(2 * SEC)));
          await pause(4 * SEC);
        }
      };
      void trading();
      await pass_(SEC);
      const from = now;
      const stop = await until(p.place(stopOn("ann")));
      check(`${how}: the stop stands in some seconds`, stop.ok && now - from <= SWAP_SHOWN_WITHIN_MS + SWAP_LOOK_EVERY_MS, [stop, now - from]);
      const then = now;
      const buy = await until(p.place(tapFor("ann", MEME, 20)));
      check("... and a buy in two minutes", buy.ok && now - then >= SWAP_WAITED_FOR_MS - SWAP_LOOK_EVERY_MS && now - then <= SWAP_WAITED_FOR_MS + SWAP_LOOK_EVERY_MS, [buy, now - then]);
      trades = false;
      await pass_(MIN);
    }
    // Where it takes more than one try it is not waited for them each time.
    for (const [kind, why, most] of [["a stop", "a node that does not answer at first", 20 * SEC], ["a stop", "a fee that is to be swapped first", 26 * SEC], ["a buy", "its money is to be swapped first", SWAP_WAITED_FOR_MS + 14 * SEC]] as const) {
      const w = world();
      const p = w.page("ann");
      w.fate.of = () => ({ ms: 8 * SEC });
      if (why.startsWith("a node")) w.put(ANN, w.units(50));
      let trades = true;
      void (async () => {
        while (trades) {
          void p.desk.byHand(() => pause(2 * SEC));
          await pause(4 * SEC);
        }
      })();
      await pass_(SEC);
      const from = now;
      if (why.startsWith("a node")) w.downUntil.purse = now + SWAP_SHOWN_WITHIN_MS + 2 * SEC;
      const is = await until(p.place(kind === "a stop" ? stopOn("ann") : tapFor("ann", MEME, 100)));
      check(`${kind} beside them, and ${why}: they are waited for once`, is.ok && p.its.told.filter((t) => t.startsWith("ask")).length > 1 && now - from <= most, [is, now - from, p.its.told]);
      trades = false;
      await pass_(MIN);
    }
    const x = world();
    const q = x.page("ann");
    x.put(ANN, x.units(1.5));
    void q.desk.byHand(async () => {
      x.add(ANN, x.units(50));
      await pause(4 * SEC);
      x.add(ANN, -x.units(51.5));
    });
    await pass_(3 * SEC);
    const [from, stop] = [now, await until(q.place(stopOn("ann")))];
    check("one that is just being made is waited for: the stop does not count on a fee that is about to be spent", stop.ok && now - from <= SWAP_SHOWN_WITHIN_MS + 12 * SEC && x.asked.length === 1 && x.there(ANN) >= keep("solana") / 10n, [stop, now - from, x.asked, x.worth(x.there(ANN))]);
  });

  await story("a trade that nobody can prove", async () => {
    // It was made, and paid all that had been set aside for it.
    const made = async (w: World, p: Page, id: string) => {
      await w.reach(id);
      const { claimId } = value(await w.service.beginFill("ann", id, { claimId: `the-slide-of-${id}` }), "the slide");
      w.add(ANN, -(w.peek(id).payMostRaw as bigint));
      w.prices.clear();
      return claimId;
    };
    const sweeps = async (ms: number, until: () => boolean = () => false) => {
      for (const from = now; now - from < ms && !until(); ) {
        await pass_(MIN);
        await w0.service.sweep();
      }
    };
    let w0: World;
    for (const own of [0, 40, 300]) {
      const w = (w0 = world());
      const p = w.page("ann");
      const id = stands(await until(p.place(tapFor("ann", MEME, 100))));
      w.add(ANN, w.units(own));
      await pass_(10 * MIN);
      const claimId = await made(w, p, id);
      const txId = "B".repeat(88);
      w.proofs.set(`sig:${txId}`, { state: "unavailable", why: "its log was cut short", maybe: true });
      value(await w.service.reportFill("ann", id, { claimId, outcome: "sent", txId }), "the report");
      await sweeps(3 * HOUR, () => w.peek(id).status === "failed");
      await pass_(20 * HOUR);
      w.page("ann").desk.look();
      await pass_(20 * MIN);
      const more = w.made.get("swp_0001")!.moved - (w.peek(id).payMostRaw as bigint);
      check(`it ends without anybody knowing, and $${own} of their own lie there: they stay`, w.peek(id).status === "failed" && w.sums(true) <= more && w.there(ANN) >= w.units(own), [w.peek(id).status, w.asked, w.worth(w.there(ANN))]);
      check("... and it is no longer asked about", w.peek(id).bookedAt !== null || w.peek(id).swappedRaw === null, w.peek(id));
    }

    // Its page is gone before it could say anything. The order is taken down, what seems to be
    // left of it is spent by hand, and then some of their own comes in.
    const w = (w0 = world());
    const p = w.page("ann");
    const id = stands(await until(p.place(tapFor("ann", MEME, 100))));
    await pass_(10 * MIN);
    await w.reach(id);
    value(await w.service.beginFill("ann", id, { claimId: "a-slide-that-is-lost" }), "the slide");
    w.prices.clear();
    await sweeps(HOUR, () => w.peek(id).status !== "filling");
    const dark = w.peek(id);
    await over(w, id);
    p.desk.look();
    await pass_(10 * MIN);
    const kept = [...w.asked];
    await until(p.desk.byHand(async () => w.add(ANN, -w.units(90))));
    await pass_(MIN);
    const has = w.peek(id).swappedRaw as bigint;
    w.add(ANN, w.units(300));
    await sweeps(7 * HOUR);
    p.desk.look();
    await pass_(20 * MIN);
    check("one of which it is not known yet keeps what it has: no more goes back than had come in beside it", dark.attention !== null && nearly(kept, ["before", 101], ["after", 2.01]), [dark.status, dark.attention, kept]);
    check("... but what is spent of that is written down: in the end the rest of it goes back, and their own stays", near(w.worth(has), 10) && w.there(ANN) === w.units(300) && nearly(w.asked.slice(2), ["after", 10]), [w.worth(has), w.asked, w.worth(w.there(ANN))]);
  });

  await story("not free yet", async () => {
    const x = world();
    const q = x.page("ann");
    const gone = stands(await until(q.place(tapFor("ann", MEME, 100))));
    await pass_(5 * MIN);
    await over(x, gone);
    x.downUntil.purse = now + 24 * HOUR;
    q.its.told.length = 0;
    q.desk.look();
    await pass_(HOUR);
    check("a wallet that cannot be read is asked about three more times, and then no more", q.its.told.length === 1 + BACK_AGAINS, q.its.told);
    x.downUntil.purse = 0;
    q.desk.look();
    await pass_(MIN);
    check("... until something changes, or the next page", x.there(ANN) === fee && x.sums(true) > 0n);

    // Its last slide may have traded, with nobody knowing it yet.
    const w = world();
    const p = w.page("ann");
    const id = stands(await until(p.place(tapFor("ann", MEME, 100))));
    if (!(await w.reach(id))) throw new Error("it is not ready");
    value(await w.service.beginFill("ann", id, { claimId: "a-slide-of-which-nobody-heard" }), "the slide");
    await pass_(10 * MIN);
    await w.service.sweep();
    await over(w, id);
    p.desk.look();
    await pass_(30 * MIN);
    check("what an order had stays while nobody can say whether it traded", w.peek(id).attention !== null && w.there(ANN) === w.units(100) && w.peek(id).bookedAt === null, [w.asked, w.worth(w.there(ANN)), w.peek(id)]);
    await pass_(6 * HOUR);
    p.desk.look();
    await pass_(5 * MIN);
    check("... for six hours, and then what is there goes back", w.there(ANN) === fee && w.peek(id).bookedAt !== null, [w.asked, w.worth(w.there(ANN))]);
  });

  await story("the word that it is done gets lost", async () => {
    for (const [what, next] of [["the same page tells it again", null], ["a page on another device finds it out", "laptop"]] as const) {
      const w = world();
      const p = w.page("ann");
      await over(w, stands(await until(p.place(tapFor("ann", MEME, 100)))));
      p.desk.look();
      await pass_(4 * SEC);
      p.its.offline = true;
      await pass_(MIN);
      const unheard = w.sums(true) > 0n && (await w.book()).swaps.at(-1)?.moved === null;
      p.its.offline = false;
      if (next) p.close();
      w.add(ANN, w.units(500));
      const q = next ? w.page("ann", next) : p;
      q.desk.look();
      await pass_(5 * MIN);
      check(`${what}: nothing more leaves the wallet`, unheard && w.there(ANN) === w.units(500) + fee && w.asked.length === 2 && (await w.book()).swaps.every((s) => s.moved !== null) && w.wondered.length === (next ? 1 : 0), [w.asked, w.wondered, await w.book()]);
    }
  });

  await story("tried again in a while, and not at once", async () => {
    const backs = (p: Page) => p.its.told.filter((t) => t.startsWith("back")).length;
    const w = world();
    const p = w.page("ann");
    await over(w, stands(await until(p.place(tapFor("ann", MEME, 100)))));
    p.its.road = () => ({ comes: SWAP_BEGINS_WITHIN_MS + 2 * SEC });
    const before = backs(p);
    p.desk.look();
    await pass_(MIN);
    check("a swap back is not begun on an old word either, and nobody asks for another at once", w.sums(true) === 0n && w.asked.length === 1 && backs(p) === before + 1, [w.asked, p.its.told]);
    p.its.road = () => ({});
    await pass_(5 * MIN);
    check("... but in a while", w.there(ANN) === fee && w.asked.length === 2, w.asked);

    const x = world();
    const q = x.page("ann");
    await until(q.place(tapFor("ann", MEME, 100)));
    await pass_(MIN);
    q.its.road = () => ({ comes: 5 * SEC });
    const from = backs(q);
    q.desk.look();
    await pass_(SEC);
    q.desk.look();
    await pass_(2 * SEC);
    const first = backs(q) - from;
    await pass_(20 * SEC);
    check("two looks at once: the second asks when the first has its answer", first === 1 && backs(q) - from === 2, q.its.told);

    // Three times in vain, and the fourth goes; and as it does another is over, which
    // nobody has told this page.
    const y = world();
    const s = y.page("ann");
    const [one, two] = [stands(await until(s.place(tapFor("ann", MEME, 100)))), stands(await until(s.place(tapFor("ann", GRAD, 60))))];
    let tries = 0;
    y.fate.of = ({ back }) => (back && (tries += 1) <= 3 ? { is: "fails" } : {});
    await over(y, one);
    s.desk.look();
    const since = now;
    while (tries < 4 && now - since < 10 * MIN) await pass_(SEC);
    const tookThem = now - since;
    const inVain = y.sums(true) === 0n && tries === 4 && tookThem > 3 * BACK_AGAIN_MS && tookThem < 3 * BACK_AGAIN_MS + MIN;
    value(await y.service.cancel("ann", two), "the cancel");
    await pass_(15 * MIN);
    check("one that went after all is a new beginning: what is left then is seen to as well", inVain && y.there(ANN) === fee, [tries, y.asked, y.worth(y.there(ANN)), tookThem]);
  });

  await story("a swap back that takes its time", async () => {
    // It leaves at once, and the app does not say so for an hour.
    const w = world();
    const p = w.page("ann");
    w.put(ANN, w.units(20));
    await over(w, stands(await until(p.place(tapFor("ann", MEME, 100)))));
    w.fate.of = ({ back }) => (back ? { is: "hangs", ms: 20 * SEC } : {});
    p.desk.look();
    await pass_(SEC);
    w.downUntil.moved = now + HOUR;
    await pass_(SWAP_FOR_MS + MIN);
    const from = now;
    const o = w.peek(stands(await until(p.place(tapFor("ann", GRAD, 100)))));
    check("an order that is placed meanwhile goes by what is there", now - from < 90 * SEC && w.there(ANN) >= (o.payMostRaw as bigint) + fee, [now - from, w.asked]);
    await pass_(HOUR);
    p.desk.look();
    await pass_(5 * MIN);
    check("... and once it is known, nothing more goes", w.asked.length === 3 && w.there(ANN) >= (o.payMostRaw as bigint) + fee && (await w.book()).swaps.every((s) => s.moved !== null), [w.asked, await w.book()]);

    // Nothing ever comes of it, and nobody says so for a while.
    const x = world();
    const q = x.page("ann");
    await over(x, stands(await until(q.place(tapFor("ann", MEME, 100)))));
    x.fate.of = ({ back }) => (back ? { is: "never", ms: 10 * MIN } : {});
    q.desk.look();
    await pass_(12 * MIN);
    x.fate.of = () => ({});
    q.desk.look();
    await pass_(5 * MIN);
    check("one that comes to nothing is made anew, under another name", x.there(ANN) === fee && x.asked.length === 3 && x.made.size === 3, [x.asked, await x.book()]);

    // Two are over. What the second left waits for the first.
    const y = world();
    const s = y.page("ann");
    const [one, two, three] = [stands(await until(s.place(tapFor("ann", MEME, 100)))), stands(await until(s.place(tapFor("ann", GRAD, 60)))), stands(await until(s.place(tapFor("ann", GRAD, 50))))];
    await over(y, one);
    y.fate.of = ({ back }) => (back ? { ms: 3 * MIN } : {});
    s.desk.look();
    await pass_(SEC);
    await over(y, two);
    s.desk.look();
    y.page("ann", "laptop").desk.look();
    await pass_(MIN);
    const during = y.asked.length;
    await pass_(20 * MIN);
    check("what a second one left goes back too, and the order that stands has its money all along", during <= 5 && y.there(ANN) >= (y.peek(three).payMostRaw as bigint) + fee && y.there(ANN) <= (y.peek(three).payMostRaw as bigint) + 3n * fee, [during, y.asked, y.worth(y.there(ANN))]);
  });

  await story("two devices", async () => {
    const w = world();
    const [phone, laptop] = [w.page("ann", "phone"), w.page("ann", "laptop")];
    await over(w, stands(await until(phone.place(tapFor("ann", MEME, 100)))));
    w.add(ANN, w.units(300));
    phone.desk.look();
    laptop.desk.look();
    await pass_(5 * MIN);
    check("both see to it at once, and it goes back once", w.there(ANN) === w.units(300) && w.asked.length === 2, w.asked);
  });

  await story("a clock that is set back", async () => {
    const w = world();
    const p = w.page("ann");
    w.fate.of = () => ({ ms: 20 * SEC });
    const placing = p.place(tapFor("ann", MEME, 100));
    await pass_(5 * SEC);
    w.clocks.set("ann", -HOUR);
    const r = await until(placing, 20 * MIN);
    check("in the middle of a placement: how long ago it was asked for cannot be said, and nothing is placed", !r.ok && w.store.all().length === 0, r);
    await pass_(10 * MIN);
    check("... and what came in goes back", w.there(ANN) === fee && w.sums(false) > 0n, [w.asked, await w.book()]);

    // ... before the app's own record has the swap.
    const x = world();
    const q = x.page("ann");
    x.fate.of = ({ back }) => (back ? {} : { is: "hangs", heard: 20 * SEC, ms: 8 * SEC });
    const other = q.place(tapFor("ann", MEME, 100));
    await pass_(5 * SEC);
    x.clocks.set("ann", -2 * HOUR);
    await until(other, 20 * MIN);
    q.desk.look();
    await pass_(MIN);
    check("one that nobody has heard of yet is not said to have come to nothing", (await x.book()).swaps[0].moved === x.sums(false) && x.sums(false) > 0n, [x.asked, await x.book()]);
    await pass_(10 * MIN);
    check("... and is made dollars again", x.there(ANN) === fee && x.sums(true) > 0n, [x.asked, x.worth(x.there(ANN))]);

    const y = world();
    y.fate.of = ({ back }) => (back ? {} : { heard: 20 * SEC, ms: 8 * SEC });
    y.page("ann").place(tapFor("ann", MEME, 100)).catch(() => {});
    await pass_(2 * SEC);
    const on = y.page("ann", "laptop").place(tapFor("ann", GRAD, 100));
    await pass_(3 * SEC);
    y.clocks.set("laptop", -2 * HOUR);
    await until(on, 20 * MIN);
    const early = (await y.book()).swaps[0].moved;
    await pass_(MIN);
    const [first] = (await y.book()).swaps;
    check("... nor does another device say so, which waits for it", early === null && first.moved === y.made.get(first.key)?.moved && (first.moved ?? 0n) > 0n, [early, first, y.asked]);
  });

  await story("more than can be told at once", async () => {
    /** So many that came in for $5 each, and nobody has said so. */
    const old = async (w: World, chain: Chain, n: number) => {
      const [wallet, units] = [WALLETS.ann[chain], w.units(5, chain)];
      const book = { userId: "ann", chain, network: String(chain === "solana" ? SCOPE.cluster : SCOPE.evmChainId), wallet };
      for (let i = 0; i < n; i += 1) {
        const { turn, rest } = await w.store.readBook(book, now);
        const swap = await w.store.keepBook(book, { turn, rest, booked: [], begins: { back: false, units, needs: units, askKey: `an-ask-of-old-${i}` } }, now);
        if (swap) w.made.set(swap.key, { key: swap.key, chain, wallet, units, by: now, back: false, state: "done", moved: units, movedAt: now, begunAt: now });
      }
      w.add(wallet, units * BigInt(n));
    };
    const allSaid = async (w: World) => [...(await w.book()).swaps, ...(await w.book(WALLETS.ann.robinhood)).swaps].every((s) => s.moved !== null);

    const w = world();
    const p = w.page("ann");
    await old(w, "solana", 45);
    p.desk.look();
    await pass_(10 * MIN);
    check("45 swaps of which nobody has said what came of them: a page tells of all", (await allSaid(w)) && w.there(ANN) === fee, [w.asked, w.worth(w.there(ANN))]);

    const x = world();
    const q = x.page("ann");
    await old(x, "solana", 15);
    await old(x, "robinhood", 15);
    q.desk.look();
    await pass_(10 * MIN);
    check("... 30 of them, in two wallets", (await allSaid(x)) && x.there(ANN) === fee && x.there(WALLETS.ann.robinhood) === keep("robinhood"), [x.asked, q.its.told]);

    const y = world();
    const s = y.page("ann");
    await old(y, "solana", 45);
    const r = await until(s.place(tapFor("ann", MEME, 500)));
    const its = s.its.told.filter((t) => t.startsWith("ask"));
    check("... an order tells of all of them, and then of its own", r.ok && nearly(y.asked, ["before", 501 - 45 * 5]) && its.at(-1) === "ask, came 278.76, left 20", [r.ok, y.asked, its]);
  });
}

// ─────────────────────────── whose turn it is ───────────────────────────
// The tabs of a browser take turns by its locks; a tab that is closed gives its own up.
async function turns() {
  const lines = new Map<string, Promise<void>>();
  const locks = {
    async request<T>(name: string, { signal }: { signal: AbortSignal }, run: () => Promise<T>): Promise<T> {
      const before = lines.get(name) ?? Promise.resolve();
      let over!: () => void;
      const mine = new Promise<void>((done) => (over = done));
      lines.set(name, before.then(() => mine));
      try {
        await Promise.race([before, new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("aborted"))))]);
        return await run();
      } finally {
        over();
      }
    },
  };
  const haveLocks = (yes: boolean) => Object.defineProperty(globalThis, "navigator", { value: yes ? { locks } : {}, configurable: true });

  await story("in turn", async () => {
    const did: string[] = [];
    const work = (name: string, ms: number) => async () => {
      did.push(`${name} begins`);
      await pause(ms);
      did.push(`${name} ends`);
      return name;
    };
    haveLocks(true);
    const [a, b, c] = [inTurn("one line", MIN, work("a", 5 * SEC)), inTurn("one line", MIN, work("b", 5 * SEC)), inTurn("another", MIN, work("c", SEC))];
    await pass_(20 * SEC);
    check("the tabs of a browser take turns, under each name", same(did, ["a begins", "c begins", "c ends", "a ends", "b begins", "b ends"]) && same(await Promise.all([a, b, c]), ["a", "b", "c"]), did);

    did.length = 0;
    const from = now;
    void inTurn("a line that is stuck", MIN, () => never<void>());
    const waits = inTurn("a line that is stuck", MIN, work("late", 0));
    await pass_(MIN - SEC);
    const early = did.length;
    check("a turn is waited for so long, and no longer: that tab may be asleep", early === 0 && (await until(waits)) === "late" && now - from <= MIN + SEC, [did, now - from]);

    let runs = 0;
    const failing = inTurn("one that fails", MIN, async () => {
      runs += 1;
      throw new Error("its own trouble");
    });
    const said = await failing.then(() => "nothing", (e: Error) => e.message);
    check("what goes wrong in its turn is said, and not done twice", said === "its own trouble" && runs === 1, [said, runs]);

    haveLocks(false);
    did.length = 0;
    const both = Promise.all([inTurn("one line", MIN, work("a", 5 * SEC)), inTurn("one line", MIN, work("b", 5 * SEC))]);
    await pass_(6 * SEC);
    check("a browser with no locks has no turns", same(await both, ["a", "b"]) && same(did.slice(0, 2), ["a begins", "b begins"]), did);
  });

  await story("in time", async () => {
    const said = (work: Promise<string>) => inTime(work, 10 * SEC).then((v) => v, (e: Error) => `not: ${e.message}`);
    const [soon, late, bad] = [said(pause(9 * SEC).then(() => "here")), said(pause(11 * SEC).then(() => "here")), said(Promise.reject(new Error("no")))];
    await pass_(12 * SEC);
    check("no answer by then is none, and any other is passed on", same(await Promise.all([soon, late, bad]), ["here", "not: there was no answer in time", "not: no"]));
  });

  await story("an errand", async () => {
    const looks: boolean[] = [];
    const errand = createErrand((opened) => void looks.push(opened));
    errand.saw("MEME", "a");
    errand.saw("MEME", "a,b");
    errand.visit();
    errand.visit();
    check("it is set off as a page is opened, once, and by every change of the orders that stand", same(looks, [false, true]), looks);
    errand.saw("MEME", "a,b");
    errand.saw("GRAD", "a");
    check("... and by nothing else", looks.length === 2);
    await pass_(VISIT_MS);
    errand.visit();
    check("a page that is left open is a new visit after an hour", same(looks, [false, true, true]), looks);
  });
}

// ─────────────────────────── runs that nobody chose ───────────────────────────
/** A wallet's coin, by what it really is: the owner's own, or made of dollars. */
interface Coin {
  own: bigint;
  /** Made of dollars, and made dollars again; brought in by Sigma's own sales; and paid of
   *  it for tokens, as the orders have it. */
  came: bigint;
  went: bigint;
  sold: bigint;
  used: bigint;
  /** What is gone of that and has paid for no order: its owner spent it by hand, or it was
   *  a trade's network fee. */
  astray: bigint;
  /** ... which nobody can have written down yet; and for how much of it there was some of
   *  their own by the time that somebody could. (Then nobody can tell the two apart.) */
  unseen: bigint;
  owed: bigint;
  /** What a buy paid of its owner's own coin, and counted as made of dollars: it was placed
   *  while nobody could say yet what came of a swap, and that had not come in. So much of
   *  it may stay the coin that it was, and nobody has less for it. */
  lent: bigint;
  /** What the owner has spent by hand, and when; and when they last did on a page, while
   *  more is counted there than there is. */
  spent: { units: bigint; at: number }[];
  byHand: { at: number; page: Page } | null;
  /** ... and what they have sent there since a page last looked. It does for the network
   *  fees that some was swapped for, and nobody knows that yet. */
  sent: { units: bigint; at: number };
  /** So much of what they sent came in before a page could have seen that as much of what
   *  was swapped was gone (of which so much for what is unseen by now): and when some last
   *  went without anybody seeing it. */
  early: bigint;
  soon: bigint;
  goneAt: number;
  /** The buys that stand there, and what each pays at the most. By so much they may be
   *  short of their money: for their owner has spent it. (What comes in for another order
   *  makes that no less: that one has it, as soon as it is placed. Nor does one that ends:
   *  but for what it was to pay of its owner's own, as what was swapped for it goes back.) */
  stood: Map<string, bigint>;
  mayLack: bigint;
}
interface Asked {
  tap: Tap;
  page: Page;
  busy: boolean;
  /** Nothing else was done with its wallet meanwhile. */
  alone: boolean;
  /** What its owner has for it, in dollars and in the coin, all in all. */
  means: number;
}

async function run(seed: number, reached: Record<string, number>): Promise<string | null> {
  let state = (seed % 2147483646) + 1;
  const drawn = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const chance = (p: number) => drawn() < p;
  const oneOf = <T>(xs: readonly T[]): T => xs[Math.floor(drawn() * xs.length)];
  /** In half of them their owner also sells by hand, and trades quickly: one thing right
   *  after the other, on one page. (Drawn apart, so that the other half is what it was.) */
  let other = ((seed * 7 + 3) % 2147483646) + 1;
  const apart = () => (other = (other * 48271) % 2147483647) / 2147483647;
  const quick = apart() < 0.5;
  const count = (name: string, n = 1) => (reached[name] = (reached[name] ?? 0) + n);
  const w = world();
  /** In half of the runs the app, the road and the nodes do what they should. Then whoever
   *  has the money for an order gets it, and what it leaves is dollars again soon. */
  const calm = chance(0.5);
  const spends = chance(0.3);
  const rates = !calm && chance(0.5);
  const poor = chance(0.4);
  const browsers = chance(0.4) ? ["phone", "laptop"] : ["phone"];
  const tabs = oneOf([1, 2, 3]);
  w.counts.on = !calm && chance(0.4);
  if (poor) w.dollars.ann = oneOf([60, 200, 500]);
  const at = (what: string) => `seed ${seed}${calm ? " (calm)" : ""}, ${what}`;

  const coins = new Map<string, Coin>();
  const wallets = CHAINS.map((chain) => ({ chain, wallet: WALLETS.ann[chain] as string }));
  for (const { chain, wallet } of wallets) {
    const own = w.units(oneOf([0, 0, 0.5, 20, 60, 400]), chain);
    w.put(wallet, own);
    coins.set(wallet, { own, came: 0n, went: 0n, sold: 0n, used: 0n, astray: 0n, unseen: 0n, owed: 0n, lent: 0n, spent: [], byHand: null, sent: { units: 0n, at: 0 }, early: 0n, soon: 0n, goneAt: 0, stood: new Map(), mayLack: 0n });
  }
  // (And it has been there for a while.)
  await pass_(HOUR);
  const of = (wallet: string) => coins.get(wallet) as Coin;
  /** What is there of dollars. (Where the books count some of its owner's own as such, for
   *  want of anybody's word, that is still its owner's own.) */
  const ofDollars = (c: Coin) => c.came + c.sold - c.used - c.went - c.astray;
  /** So much leaves the wallet, and no order is paid with it: their own coin goes first. */
  const goes = (c: Coin, units: bigint) => {
    const gone = less(units, c.own);
    c.own = less(c.own, units);
    c.astray += gone;
    c.soon = lesser(c.soon, c.unseen);
    c.unseen += gone;
    if (gone > 0n) c.goneAt = now;
  };
  /** What of it is on its way back, and pays for nothing any more. */
  const goesOut = (swaps: readonly CoinSwap[]) => swaps.reduce((sum, s) => (s.back && s.moved === null && !w.made.get(s.key)?.movedAt ? sum + s.units : sum), 0n);
  /** The last time that anything was done, or a page was opened. */
  let doneAt = now;
  w.tell.moved = (it) => {
    const c = of(it.wallet);
    if (it.back) {
      // NOBODY'S OWN COIN IS EVER SWAPPED. (But for some that came in before anybody could
      // see that as much of the other was gone.)
      const [was, may] = [ofDollars(c), c.owed + c.unseen];
      const own = less(it.moved, was);
      if (own > may) wrong ??= `${w.worth(it.moved, it.chain)} dollars went back, and no more than ${w.worth(was, it.chain)} were there of dollars (or ${w.worth(may, it.chain)} more, for all that anybody could know)`;
      if (own > 0n) count("spentAndSent");
      // Where everything works, and they spend it on a page of the app alone, that is some
      // seconds.
      if (calm && !spends && w.worth(less(own, c.early), it.chain) > 1) wrong ??= `${w.worth(own, it.chain)} dollars of their own went, and a page had long had the time to see that they are`;
      c.early = less(c.early, own);
      // (So much of what was gone has been made up for.)
      c.own -= own;
      c.astray -= own;
      c.unseen = less(c.unseen, less(own, c.owed));
      c.owed = less(c.owed, own);
    }
    c[it.back ? "went" : "came"] += it.moved;
    doneAt = now;
    count(it.back ? "back" : "swaps");
    if (now - it.begunAt > SWAP_FOR_MS) count("late");
  };
  w.fate.of = ({ back }) => {
    doneAt = now;
    if (calm) return { ms: oneOf([2, 8, 8, 25]) * SEC, told: oneOf([0, 0, 0, 2]) * SEC, brings: oneOf([1, 1.001, 1.01, 1.03]), heard: oneOf([0, 0, 1, 4]) * SEC };
    // (One in ten comes in hours late. What goes has left by its time, or never does.)
    const ms = (chance(0.9) || back ? oneOf([2, 8, 8, 30, 90, 200]) : oneOf([400, 1_500, 9_000])) * SEC;
    return { ms, told: oneOf([0, 0, 2, 20, 400]) * SEC, brings: oneOf([1, 1.001, 1.01, 1.03]), heard: oneOf([0, 0, 3, 25]) * SEC, is: chance(0.75) ? "comes" : oneOf(["fails", "unsure", "hangs", "throws", "never"] as const) };
  };
  w.takes.purse = oneOf([0, 200, 2_000]);
  if (!calm) for (const browser of browsers) w.clocks.set(browser, oneOf([0, 0, -3 * MIN, HOUR, -26 * HOUR]));

  let open: { page: Page; browser: string; visitedAt: number }[] = [];
  let taps: Asked[] = [];
  /** Tapped for, and not known to stand: they may tap once more. */
  let again: Asked[] = [];
  let wrong: string | null = null;
  const live = (wallet?: string) => w.store.all().filter((o) => isLive(o.status) && (wallet === undefined || o.wallet === wallet));
  const isBuy = (o: OrderRecord) => ORDER_SIDE[o.kind] === "buy";
  /** What the buys that wait are to pay, with what each one's trade costs; and the last of
   *  them has all that a wallet keeps for a fee. */
  const set = (wallet: string, chain: Chain, but: string | null = null) => {
    const its = live(wallet).filter((o) => isBuy(o) && o.id !== but);
    return its.length ? its.reduce((sum, o) => sum + (o.payMostRaw ?? 0n) + each(chain), keep(chain) - each(chain)) : 0n;
  };
  /** (What is on its way back into dollars is not there for them. But a swap of more than
   *  there is by now comes to nothing.) */
  const leaving = (wallet: string) => [...w.made.values()].reduce((sum, m) => (m.back && m.wallet === wallet && m.state === "under way" && m.movedAt === null && m.units <= w.there(wallet) ? sum + m.units : sum), 0n);
  const lacks = (wallet: string, chain: Chain) => less(set(wallet, chain), less(w.there(wallet), leaving(wallet)));
  /** ... and of their owner's own coin alone, which is what they are to pay the rest with.
   *  (What came in for an order that is not placed yet is there for that one.) */
  const lacksOwn = (wallet: string, chain: Chain) => {
    const its = live(wallet).filter(isBuy);
    return its.length ? less(its.reduce((sum, o) => sum + less(o.payMostRaw ?? 0n, o.swappedRaw ?? 0n) + each(chain), keep(chain) - each(chain)), of(wallet).own) : 0n;
  };
  /** Something else was moving there as the last of it went, or is still: so no look could
   *  tell yet what was gone. (It is looked at again five seconds after that, on a node that
   *  may be two seconds behind.) */
  const unsettled = (wallet: string) => {
    const moves = [
      ...w.store.swapsOf(wallet).flatMap((s) => [s.begunAt, s.endedAt ?? now]),
      ...w.store.all().flatMap((o) => (o.wallet === wallet && o.filledAt !== null ? [o.filledAt] : [])),
    ];
    const last = Math.max(...moves);
    return last >= of(wallet).goneAt - 10 * SEC && now - last <= 10 * SEC;
  };
  /** They spend so much of it, or send so much there. (What a trade by hand on a page was
   *  told that it may take is not for any order.) */
  const spend = (chain: Chain, some: bigint, told: boolean) => {
    const wallet = WALLETS.ann[chain] as string;
    const c = of(wallet);
    const [before, own] = [lacks(wallet, chain), lacksOwn(wallet, chain)];
    w.add(wallet, -some);
    goes(c, some);
    c.spent.push({ units: some, at: now });
    for (const t of taps) t.alone = false;
    if (told && lacks(wallet, chain) > before) wrong ??= `a trade by hand on ${chain} was told that it may spend what is for an order`;
    const [more, ofOwn] = [less(lacks(wallet, chain), before), less(lacksOwn(wallet, chain), own)];
    c.mayLack += more > ofOwn ? more : ofOwn;
    doneAt = now;
  };
  const sends = (chain: Chain, some: bigint) => {
    const wallet = WALLETS.ann[chain] as string;
    const c = of(wallet);
    // (No more of it than is gone, and nobody has written down.)
    const more = lesser(some, less(c.unseen, c.soon));
    if (now - c.goneAt <= 2 * SEC || unsettled(wallet)) [c.early, c.soon] = [c.early + more, c.soon + more];
    w.add(wallet, some);
    c.own += some;
    c.sent = { units: c.sent.units + some, at: now };
    for (const t of taps) t.alone = false;
    doneAt = now;
  };
  const looks = () => {
    doneAt = now;
    for (const { page } of open) void pause(oneOf([0, 3]) * SEC).then(() => page.its.closed || page.desk.look());
  };
  const opens = (browser: string) => {
    const page = w.page("ann", browser);
    page.its.road = () => (calm ? { goes: oneOf([0, 0, 200, 900]), comes: oneOf([0, 200]) } : { goes: oneOf([0, 200, 3_000, 28_000]), comes: oneOf([0, 200, 20_000]) });
    open.push({ page, browser, visitedAt: now });
    page.desk.look();
    doneAt = now;
  };

  /** Nobody waits for word of a swap for longer than two minutes. What has come in by then
   *  is whoever's is first; and it is its own order's as well, as soon as there is word. */
  const takenTwice = (wallet: string) =>
    w.store.swapsOf(wallet).reduce((sum, s) => {
      const it = w.made.get(s.key);
      if (s.back || !it || it.movedAt === null) return sum;
      const from = Math.max(it.movedAt, s.begunAt + SWAP_WAITED_FOR_MS);
      const first = live(wallet).filter((o) => isBuy(o) && w.askedAs.get(o.id) !== s.askKey && o.createdAt > from && o.createdAt <= (s.endedAt ?? now));
      return sum + lesser(it.moved, first.reduce((all, o) => all + (o.swappedRaw ?? 0n), 0n));
    }, 0n);

  // NO ORDER STANDS WITHOUT ITS MONEY, but for what its owner has spent of it. Looked at
  // whenever anything has happened.
  watch = () => {
    for (const { chain, wallet } of wallets) {
      const [c, is] = [of(wallet), lacks(wallet, chain)];
      const stand = new Map(live(wallet).flatMap((o) => (isBuy(o) ? [[o.id, o.payMostRaw ?? 0n] as const] : [])));
      for (const [id, most] of c.stood) if (!stand.has(id) && w.peek(id).status !== "filled") c.mayLack = less(c.mayLack, less(most, w.peek(id).swappedRaw ?? 0n));
      if (stand.size === 0) c.mayLack = 0n;
      c.stood = stand;
      if (is <= c.mayLack) continue;
      // Nobody can see this: its owner spent some by hand while it was being placed.
      const seen = Math.min(...(w.shown.get(wallet) ?? []).filter((s) => s.askedAt > now - MIN).map((s) => s.at)) - SHOWN_AFTER_MS;
      const byHand = c.spent.reduce((sum, s) => (s.at >= seen ? sum + s.units : sum), 0n);
      // (Nor what has gone since anybody could last write it down: a trade's network fee, or
      // what they spent of what was swapped. The order has what was swapped for it.)
      const known = byHand + c.unseen;
      const twice = is - c.mayLack > known ? takenTwice(wallet) : 0n;
      if (twice > 0n) count("takenTwice");
      if (is - c.mayLack > known + twice) wrong ??= `an order stands on ${chain} and ${w.worth(is, chain).toFixed(2)} dollars of its money are not there (${w.worth(c.mayLack, chain).toFixed(2)} of them spent)`;
      count("unseenByHand");
      c.mayLack = is;
    }
  };

  /** What the books and the orders say is there of dollars, with what has come in and
   *  nobody has told of yet. */
  const counted = (wallet: string, { rest, swaps }: CoinBook) =>
    w.store
      .all()
      .filter((o) => o.wallet === wallet && o.bookedAt === null)
      .reduce(
        (sum, o) => sum + (isLive(o.status) ? (o.swappedRaw ?? 0n) : o.swappedRaw !== null ? less(o.swappedRaw, usedOf(o, w.paid.get(o.id) ?? 0n)) : (leftBy(o, now) ?? 0n)),
        swaps.reduce((sum, s) => (s.back || s.moved !== null ? sum : sum + (w.made.get(s.key)?.moved ?? 0n)), rest + goesOut(swaps))
      );
  // WHAT IS GONE IS WRITTEN DOWN BY THE FIRST LOOK THAT CAN SEE IT: when all has been said,
  // and the node shows what is there now.
  let over = false;
  w.tell.looked = async (askedAt, alone) => {
    if (!calm && !over) return;
    for (const { wallet } of wallets) {
      const c = of(wallet);
      const seen = (w.shown.get(wallet) ?? []).find((s) => s.askedAt >= askedAt);
      if (c.sent.units > 0n && seen && seen.at >= c.sent.at) {
        c.sent.units = 0n;
        doneAt = now;
      }
      const { swaps } = await w.book(wallet);
      const its = w.store.all().filter((o) => o.wallet === wallet);
      const lately = Math.max(w.changedAt(wallet) + 1, ...[...swaps.map((s) => s.endedAt ?? now), ...its.map((o) => o.filledAt ?? 0)].map((at) => at + SHOWN_AFTER_MS + 1));
      if (!seen || seen.at < lately || its.some((o) => o.status === "filling" || (isLive(o.status) && o.attention !== null))) continue;
      // (Where another was asked for at the same moment, one of the two wrote nothing down,
      // and its page looks again later.)
      if (!alone) continue;
      if (c.unseen > 0n) count("written");
      c.owed = lesser(c.owed + c.unseen, c.own);
      c.unseen = c.soon = 0n;
    }
  };

  /** What must hold at any moment. */
  const amiss = async (): Promise<string | null> => {
    if (wrong) return wrong;
    const all = w.store.all();
    for (const { chain, wallet } of wallets) {
      // What the books and the orders say was made of dollars was.
      const c = of(wallet);
      if (w.there(wallet) !== c.own + ofDollars(c)) return `${chain}: this run has lost count: ${show([w.there(wallet), c])}`;
      const book = await w.book(wallet);
      const { swaps } = book;
      const [says, may] = [counted(wallet, book), c.owed + c.unseen];
      if (says > ofDollars(c) + may) return `${chain}: ${w.worth(says, chain)} dollars are said to be there, and ${w.worth(ofDollars(c), chain)} are (${w.worth(may, chain)} more have gone unseen)`;
      const more = less(says, ofDollars(c));
      c.unseen = less(c.unseen, less(may, more));
      c.owed = less(more, c.unseen);
      c.early = lesser(c.early, c.owed + c.unseen);
      // WHAT NO ORDER NEEDS COMES HOME, soon where everything works and a page is open. (One
      // that was closed in the middle of a swap back leaves that to the next visit.)
      const soon = 9 * MIN + (swaps.some((s) => s.back && s.moved === null) ? VISIT_MS : 0);
      const lastDone = Math.max(doneAt, ...swaps.map((s) => s.endedAt ?? 0));
      // ... and what a trade by hand on a page has spent of it is written down soon: it is
      // looked at right after it, and once more where something else had just moved.
      if (says <= w.there(wallet)) c.byHand = null;
      else if (calm && c.byHand && !c.byHand.page.its.closed && swaps.every((s) => s.moved !== null) && now - Math.max(c.byHand.at, lastDone) > 4 * MIN && !taps.some((t) => t.busy)) return `${chain}: since a trade by hand ${w.worth(says - w.there(wallet), chain).toFixed(2)} dollars more are counted than there are`;
      if (calm && open.length > 0 && now - lastDone > soon && !taps.some((t) => t.busy)) {
        count("home");
        // (What was swapped for an order is its own for as long as that waits.)
        const its = live(wallet).reduce((sum, o) => sum + (o.swappedRaw ?? 0n), c.own);
        const left = lesser(less(w.there(wallet), its), less(less(w.there(wallet), c.sent.units), set(wallet, chain)));
        if (w.worth(less(left, keep(chain)), chain) > BACK_FROM_USD + 0.01) return `${chain}: nine minutes later ${w.worth(left, chain).toFixed(2)} dollars of what was swapped are still there`;
      }
    }
    // At one rate, an order that is taken is for its dollars.
    if (!rates) for (const o of all) if (isBuy(o) && w.worth(o.payMostRaw ?? 0n, o.chain) < (o.sizeUsd ?? 0) * (1 - MONEY_SLACK) - 0.01) return `order ${o.id} says ${o.sizeUsd}, and has ${w.worth(o.payMostRaw ?? 0n, o.chain)}`;
    return null;
  };

  function tapOn(page: Page, tap: Tap): void {
    const { chain, body } = tap;
    const [wallet, size] = [WALLETS.ann[chain] as string, Number(body.sizeUsd ?? 0)];
    const others = taps.filter((t) => t.busy);
    for (const t of others) t.alone = false;
    const onRoad = [...w.made.values()].reduce((sum, m) => (m.state === "under way" && m.movedAt === null && !m.back ? sum + w.worth(m.units, m.chain) : sum), 0);
    // (What has come in this very moment the node may not show yet.)
    const [alone, c] = [others.length === 0, of(wallet)];
    const isShown = c.sent.units === 0n || now - c.sent.at > SHOWN_AFTER_MS;
    // (The others' network fee does for this one too, where it is there.)
    const free = less(w.there(wallet), less(set(wallet, chain, (body.replaces as string) ?? null), keep(chain) - each(chain)));
    const t: Asked = { tap, page, busy: true, alone: alone && isShown, means: w.dollars.ann + w.worth(free, chain) + onRoad };
    taps.push(t);
    const from = now;
    doneAt = now;
    void page.place(tap).then((r) => {
      t.busy = false;
      doneAt = now;
      taps = taps.filter((x) => x !== t);
      again = [...again.filter((x) => x.tap !== tap), ...(r.ok ? [] : [t])];
      count(r.ok ? "placed" : r.unsure ? "unsure" : "refused");
      if (r.ok) looks();
      if (!calm) return;
      // WHO HAS THE MONEY GETS THEIR ORDER, where everything works.
      const needs = (size + w.worth(keep(chain), chain)) * 1.04 + LEAST_SWAP_USD;
      const moved = !r.ok && (r.error.code.startsWith("LEVEL_") || ((body.replaces !== undefined || body.kind !== "limit-buy") && ["CLOSED", "CHANGED_SINCE", "ALREADY_FILLED", "BUSY"].includes(r.error.code)));
      if (!r.ok && !moved && (!poor || (t.alone && t.means >= needs))) wrong ??= `$${size} on ${chain} was refused, "${r.error.message}" (${r.error.code}), and its owner has $${t.means.toFixed(2)}`;
      if (r.ok && !poor) count("paid");
      if (r.ok && poor) count("paidByThePoor");
      if (now - from > 3 * MIN) wrong ??= `$${size} on ${chain} took ${(now - from) / SEC} seconds`;
    });
  }

  for (let step = 0; step < 50; step += 1) {
    if (open.length === 0 || (open.length < tabs && chance(0.15))) opens(oneOf(browsers));
    for (const o of open) {
      if (now - o.visitedAt < VISIT_MS) continue;
      o.visitedAt = now;
      o.page.desk.look();
    }
    const { page } = oneOf(open);
    const what = drawn();
    if (what < 0.4) {
      const before = again.find((t) => t.page === page && now - t.tap.tapped < 10 * MIN);
      const asset = oneOf([MEME, MEME, GRAD, HOOD]);
      const old = live().filter((o) => o.kind === "limit-buy" && assetKey(o) === assetKey(asset) && o.status !== "filling");
      const tap = before && chance(0.7) ? before.tap : tapFor("ann", asset, oneOf([5, 20, 33.33, 60, 100, 250]), { levelUsd: oneOf([90, 85, 50]), ...(old.length && chance(0.5) ? { replaces: oneOf(old).id } : {}), ...(chance(0.12) ? { kind: "stop-loss", sizeUsd: undefined, replaces: undefined, levelUsd: 80 } : {}) });
      if (before?.tap === tap) count("tappedAgain");
      if (!taps.some((t) => t.tap === tap)) tapOn(page, tap);
    } else if (what < 0.54 && live().length) {
      if ((await w.service.cancel("ann", oneOf(live()).id)).ok) looks();
    } else if (what < 0.68 && live().length) {
      const o = oneOf(live());
      if (await w.reach(o.id)) {
        const c = of(o.wallet as string);
        const [is, away] = [w.peek(o.id), chance(0.5)];
        const itsFee = isBuy(is) ? (each(is.chain as Chain) * BigInt(Math.floor(drawn() * 101))) / 100n : 0n;
        if (is.status === "triggered" && (!isBuy(is) || w.there(is.wallet as string) >= (is.payMostRaw as bigint) + each(is.chain as Chain))) {
          const quote = await w.trade("ann", o.id, { pays: oneOf([1, 1, 0.98, 0.9]), away, fee: itsFee });
          if (isBuy(is)) {
            const said = usedOf(is, quote);
            const used = lesser(said, less(ofDollars(c), goesOut((await w.book(is.wallet as string)).swaps)));
            c.used += used;
            goes(c, quote - used + itsFee);
            c.lent += said - used;
            if (said > used) count(calm ? "lentInTheCalm" : "lent");
          } else {
            c[away ? "sold" : "own"] += quote;
            c.mayLack = less(c.mayLack, quote);
          }
          count(isBuy(is) ? "bought" : away ? "soldBySigma" : "sold");
          looks();
        }
      }
      w.prices.clear();
    } else if (what < 0.76) {
      const it = oneOf(open);
      const busy = taps.some((t) => t.busy && t.page === it.page);
      if (calm ? !busy && open.length > 1 : chance(0.5)) {
        it.page.close();
        if (busy) count("closedInTheMiddle");
        open = open.filter((x) => x !== it);
        taps = taps.filter((x) => x.page !== it.page);
        again = again.filter((x) => x.page !== it.page);
        doneAt = now;
      } else if (!calm) {
        const how = oneOf(["offline", "deaf"] as const);
        it.page.its[how] = !it.page.its[how];
      }
    } else if (what < 0.86) {
      // By hand. On a page of the app with what is not for any order; or elsewhere, where
      // nobody tells them what that is. Or they send some there.
      const { chain, wallet } = oneOf(wallets);
      const c = of(wallet);
      const how = oneOf(["trades", "trades", "sends", ...(spends ? (["spends"] as const) : [])] as const);
      const part = BigInt(Math.floor(drawn() * 101));
      if (how === "sends") {
        if (part > 0n && chance(0.3)) sends(chain, (w.units(100, chain) * part) / 100n);
        count(how);
      } else if (how === "spends") {
        spend(chain, (w.there(wallet) * part) / 100n, false);
        c.byHand = null;
        count(how);
      } else {
        // In half of them that coin is swapped for the trade first, and only passes through.
        const [passing, comesIn, goesOn] = [chance(0.5) ? w.units(oneOf([20, 150]), chain) : 0n, oneOf([5, 9]) * SEC, oneOf([1, 4]) * SEC];
        const only = calm && open.length === 1;
        const [opened, from] = [open.length, now];
        void page.desk.byHand(async () => {
          if (quick && passing === 0n && apart() < 0.4) {
            // They sell something, and what that brings in is theirs.
            await pause(1 + 4 * apart() * SEC);
            sends(chain, w.units(20 + 280 * apart(), chain));
            count("sells");
            return;
          }
          if (passing > 0n) {
            await pause(comesIn);
            sends(chain, passing);
            await pause(goesOn);
          }
          // (Asked for right before it is signed.)
          const free = await page.free(chain);
          if (page.its.closed) return;
          // (Unless another trade by hand has just had some of it.)
          const beside = less(w.there(wallet), leaving(wallet) + passing);
          if (only && open.length === opened && !c.spent.some((s) => s.at >= from) && less(set(wallet, chain), beside) > c.mayLack) wrong ??= `an order on ${chain} has the coin that was swapped for a trade by hand`;
          const some = free > passing ? passing + ((free - passing) * part) / 100n : free;
          if (some > 0n) spend(chain, some, true);
          c.byHand = { at: now, page };
          count(passing > 0n ? "passes" : how);
        });
      }
    } else if (what < 0.9 && rates) w.rate.solana = oneOf([100, 100, 80, 95, 130]);
    else if (what < 0.94) {
      // (A node that is a little behind is no trouble.)
      const by = oneOf(calm ? [1, 2] : [2, 10, 60]) * SEC;
      Object.assign(w.behind, { wallet: oneOf(wallets).wallet, by, off: Math.min(by, oneOf([0, SHOWN_AFTER_MS])), until: now + oneOf([3, 30, 300]) * SEC });
    } else if (!calm) {
      if (chance(0.5)) w.downUntil.moved = now + oneOf([5, 60, 3_600]) * SEC;
      else w.downUntil.purse = now + oneOf([5, 60]) * SEC;
      if (chance(0.2)) w.clocks.set(oneOf(browsers), oneOf([0, 5 * MIN, -2 * HOUR]));
    }
    const its = live().filter(isBuy);
    if (quick && its.length > 0 && apart() < 0.2) {
      // They trade by hand, and take an order or two down meanwhile. What those leave they
      // spend with the next trade, and the one after that is a sale: some seconds apart at
      // most.
      const o = its[Math.floor(apart() * its.length)];
      const chain = o.chain as Chain;
      const gap = () => pass_(Math.floor(4 * apart()) * SEC);
      const buysFor = (part: bigint) =>
        page.desk.byHand(async () => {
          await pause(2 * SEC);
          const some = ((await page.free(chain)) * part) / 100n;
          if (page.its.closed || some === 0n) return;
          spend(chain, some, true);
          of(o.wallet as string).byHand = { at: now, page };
        });
      void buysFor(10n);
      const another = its.find((x) => x !== o && x.wallet === o.wallet);
      for (const x of another && apart() < 0.5 ? [o, another] : [o]) {
        if ((await w.service.cancel("ann", x.id)).ok) looks();
        await pass_(3 * SEC);
        await gap();
      }
      void buysFor(100n);
      await pass_(3 * SEC);
      await gap();
      void page.desk.byHand(async () => {
        await pause(2 * SEC);
        sends(chain, w.units(50 + 250 * apart(), chain));
      });
      count("quickly");
    }
    await pass_(oneOf([1, 3, 10, 40, 120, 600, 3_600]) * SEC);
    if (chance(0.3)) await w.service.sweep();
    const is = await amiss();
    if (is) return at(`step ${step}: ${is}`);
  }

  // Everything is over: the trouble is, every order is taken down, and one page is open.
  for (const { page } of open) page.close();
  over = true;
  taps = [];
  w.fate.of = () => ({});
  Object.assign(w.behind, { until: 0 });
  Object.assign(w.downUntil, { moved: 0, purse: 0 });
  w.counts.on = false;
  w.clocks.clear();
  w.dollars.ann = Number.POSITIVE_INFINITY;
  await pass_(3 * HOUR);
  const page = w.page("ann", oneOf(browsers));
  // Nothing that has gone wrong stands in the way of the next order.
  for (const asset of [MEME, HOOD]) {
    const from = now;
    const r = await until(page.place(tapFor("ann", asset, 50)));
    if (!r.ok) return at(`in the end $50 on ${asset.chain} is refused: "${r.error.message}"`);
    if (now - from > 2 * MIN) return at(`in the end $50 on ${asset.chain} takes ${(now - from) / SEC} seconds`);
  }
  for (const o of live()) value(await w.service.cancel("ann", o.id), "the last cancel");
  page.desk.look();
  await pass_(20 * MIN);
  // (Once more, when all is quiet: the last swap has only just gone when it is looked at.)
  page.desk.look();
  await pass_(20 * MIN);
  const is = await amiss();
  if (is) return at(`after the last: ${is}`);
  for (const { chain, wallet } of wallets) {
    const { rest, swaps } = await w.book(wallet);
    if (swaps.some((s) => s.moved === null)) return at(`nobody has said what came of ${show(swaps.filter((s) => s.moved === null))}`);
    const c = of(wallet);
    if (c.unseen > 0n) return at(`${chain}: nobody has seen yet that ${w.worth(c.unseen, chain).toFixed(2)} dollars are gone`);
    const left = less(w.there(wallet), c.own + c.lent + keep(chain));
    if (w.worth(left, chain) > BACK_FROM_USD + 0.01) return at(`${chain}: ${w.worth(left, chain).toFixed(2)} dollars of what was swapped are left there`);
    const is = ofDollars(c);
    if (rest > is + c.owed || rest < is - c.lent) return at(`${chain}: the book says ${rest}, and it is ${is}, of which ${c.lent} was lent, and ${c.owed} more was gone unseen`);
    if (c.came > 0n) count(rest === is ? "exact" : rest < is ? "asLent" : "asOwed");
  }
  if (w.store.all().some((o) => o.bookedAt === null && (o.swappedRaw !== null || (o.filledAway && !isBuy(o))))) return at("what an order left was never looked at");
  return null;
}
/** What an order has paid out of what was swapped for it: what lay in the wallet before
 *  that goes first. */
const usedOf = (o: OrderRecord, paid: bigint): bigint => less(paid, less(o.payMostRaw ?? 0n, o.swappedRaw ?? 0n));

async function theRuns() {
  const one = Number(process.argv[2]);
  const runs = Number.isSafeInteger(one) && one > 0 ? [one] : Array.from({ length: 60 * Math.max(1, Number(process.env.DOLLAR_RUNS) || 1) }, (_, i) => 20261229 + i * 7919);
  const reached: Record<string, number> = {};
  const broke: string[] = [];
  for (const seed of runs) {
    try {
      const wrong = await run(seed, reached);
      if (wrong) broke.push(wrong);
    } catch (e) {
      broke.push(`seed ${seed} stopped: ${(e as Error).message}`);
    }
    watch = () => {};
  }
  check(`${runs.length} seeded runs: an order never stands without its money, whoever has it gets their order, and what was swapped is paid or back in dollars`, broke.length === 0, `${broke.length} runs broke a rule; the first: ${broke[0]}`);
  if (process.env.DOLLAR_RUNS || runs.length === 1) console.log("dollars:", show(reached), ...broke.slice(0, 12).map((b) => `\n  ${b}`));
  if (runs.length > 1) check("everything happened in them", ["placed", "paid", "paidByThePoor", "refused", "unsure", "tappedAgain", "bought", "sold", "soldBySigma", "closedInTheMiddle", "spends", "trades", "passes", "sends", "swaps", "back", "written", "late", "home", "exact"].every((name) => (reached[name] ?? 0) > 3), reached);
}

async function main() {
  await beforeOne();
  await goneWrong();
  await afterOne();
  await turns();
  await theRuns();
  check("no swap was ever asked for twice", askedTwice === 0, askedTwice);
  finished = true;
  console.log(`dollars: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}
void main();
