// Self-check for the one slide that fills a ready order (fillFlow.ts).
// Run:
//   npx tsx src/lib/orders/fillFlow.check.ts
// Pure: fetches nothing, stores nothing, trades nothing. The routes and the
// trade engine are fakes that keep what they were asked; every branch of the
// flow is driven through them, and what was reported to the server is read
// back body for body.
import { isDeepStrictEqual } from "node:util";
import type { PhoneTrade } from "@/components/token/phone/usePhoneTrade";
import { LATE_ASK_MS, OrdersError, REQUEST_LIMIT_MS, type FillReport } from "./client";
import { FILL_CLAIM_TTL_MS, FILL_LANDING_MS } from "./constants";
import { SLIDE_CHECKING } from "./copy";
import {
  BEGIN_ASK_FOR_MS,
  BEGIN_RESEND_WAITS_MS,
  CONFIRM_MARGIN_MS,
  OWED_AGAIN_MS,
  OWED_FOR_MS,
  REPORT_RETRY_WAITS_MS,
  SIGN_WITHIN_MS,
  SLIDE_GOOD_FOR_MS,
  owesReports,
  runFill,
  sendOwedReports,
  subscribeOwed,
  type FillApi,
  type FillResult,
  type RunFillArgs,
  type TradeLike,
  type TradeLikeOutcome,
  type TradeOpts,
} from "./fillFlow";
import type { BegunFill } from "./service";
import type { FillPlan, OrderAsset, OrderStatus, SpotOrderView } from "./types";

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

/** A few scenes wait in real time, for as long as the flow's own figures say.
 *  A figure that went wrong must fail this check, not leave it waiting. */
setTimeout(() => {
  finished = true;
  console.error("FAIL the check was still waiting after 60 seconds");
  process.exit(1);
}, 60_000).unref();

/** Anything as text, for a failure's detail (JSON has no word for a bigint). */
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);

// ── The phone page's engine fits the flow's, by its shape alone ──
// Checked by the compiler: if usePhoneTrade's `PhoneTrade` ever stops being a
// `TradeLike` in any way but the three it still owes, this file no longer
// builds. They are: its `sell` takes so many tokens; it asks `mayStillSign`
// before it signs, and says that it does; and it says which wallet it signs
// with. (What it says of a refusal, `mayHaveSent`, is its own.) Nothing of the
// phone's is loaded.
type PhoneEngine = Omit<PhoneTrade, "sell"> & {
  sell: (sizing: Parameters<PhoneTrade["sell"]>[0] | { tokens: number }, opts?: Parameters<PhoneTrade["sell"]>[1]) => ReturnType<PhoneTrade["sell"]>;
  asksBeforeSigning: true;
  wallet: string | null;
};
type PhoneEngineFits = PhoneEngine extends TradeLike ? true : never;
const phoneEngineFits: PhoneEngineFits = true;
void phoneEngineFits;
// An engine that lacks any of them does not build.
type Fits<T> = T extends TradeLike ? true : false;
const lacks: [
  Fits<Omit<PhoneEngine, "sell"> & Pick<PhoneTrade, "sell">>,
  Fits<Omit<PhoneEngine, "sell"> & { sell: (sizing: { pct: number } | { usd: number }) => Promise<TradeLikeOutcome> }>,
  Fits<Omit<PhoneEngine, "asksBeforeSigning">>,
  Fits<Omit<PhoneEngine, "asksBeforeSigning"> & { asksBeforeSigning: boolean }>,
  Fits<Omit<PhoneEngine, "wallet">>,
] = [false, false, false, false, false];
void lacks;
// And a refusal that does not say it does not build either.
// @ts-expect-error: `mayHaveSent` is not said
const unsaid: TradeLikeOutcome = { status: "refused", message: "No." };
void unsaid;

// ─────────────────────────── the fakes ───────────────────────────

const T0 = Date.parse("2026-12-23T12:00:00.000Z");
const CLAIM = "claim-1";
/** A Solana signature and an EVM hash, by their shapes. */
const SIG = "5".repeat(88);
const HASH = `0x${"ab".repeat(32)}`;

const MINT = "Mint1111111111111111111111111111111111111111";
/** The token the page's engine trades, as the page names it. */
const DOGE: OrderAsset = { chain: "solana", address: MINT };

function order(status: OrderStatus, over: Partial<SpotOrderView> = {}): SpotOrderView {
  return {
    id: "ord-1",
    kind: "stop-loss",
    side: "sell",
    status,
    asset: { kind: "launch", chain: "solana", address: MINT, label: "DOGE" },
    levelUsd: "0.12",
    sizeUsd: null,
    sizePct: 100,
    sizeTokens: null,
    tpPct: null,
    slPct: null,
    parentId: null,
    held: false,
    slippageBps: 2000,
    placedPriceUsd: "0.15",
    linkId: null,
    expiresAt: null,
    askedAt: new Date(T0 - 3_600_700).toISOString(),
    createdAt: new Date(T0 - 3_600_000).toISOString(),
    watch: { lastPriceUsd: null, lastPriceAt: null },
    trigger: { at: new Date(T0 - 60_000).toISOString(), priceUsd: "0.119", count: 1 },
    fill: { startedAt: status === "filling" ? new Date(T0).toISOString() : null, reported: false, ref: null, filledAt: null, tokens: null, usd: null, priceUsd: null },
    closed: { at: null, reason: null },
    executor: "notify",
    fillsItself: false,
    ...over,
  };
}

const SELL_ALL: FillPlan = { side: "sell", sizing: { pct: 100 }, slippagePct: 20, levelUsd: 0.12, priceUsd: 0.119 };
const SELL_USD: FillPlan = { side: "sell", sizing: { usd: 250 }, slippagePct: 5, levelUsd: 2, priceUsd: 2.01 };
/** The stop a limit buy carried: the 1,000 tokens it brought in. */
const SELL_TOKENS: FillPlan = { side: "sell", sizing: { tokens: 1_000 }, slippagePct: 20, levelUsd: 0.12, priceUsd: 0.119 };
const BUY: FillPlan = { side: "buy", sizing: { usd: 100 }, slippagePct: 20, levelUsd: 1400, priceUsd: 1399 };

function begun(plan: FillPlan, chain = "solana"): BegunFill {
  const base = order("filling");
  return {
    claimId: CLAIM,
    plan,
    claimExpiresAt: new Date(T0 + FILL_CLAIM_TTL_MS).toISOString(),
    order: { ...base, asset: { ...base.asset, chain } },
  };
}

const refusedBy = (code: OrdersError["code"], status: number, message: string, more: { priceUsd?: number; retryAfterMs?: number } = {}) =>
  new OrdersError({ code, status, message, ...more });
const noAnswer = () => new OrdersError({ code: "NETWORK", status: 0, message: "Couldn't reach Sigma. Check your connection and try again.", unanswered: true });

/** The server's word that this slide is not the one it holds. */
const MISMATCH = refusedBy("CLAIM_MISMATCH", 409, "That fill is no longer the one in progress.");

type Step<T> = T | Error;
const take = <T>(step: Step<T>): T => {
  if (step instanceof Error) throw step;
  return step;
};

/** The routes, as a script: what each try of the slide answers, what each try
 *  of the report answers (the last one of either repeats), and what the order
 *  reads as. `seq` is everything that was asked, in the order it was asked. */
function fakeApi(script: {
  begin: Step<BegunFill> | Step<BegunFill>[];
  reports?: Step<SpotOrderView>[];
  get?: Step<SpotOrderView> | null;
  /** While a request is on its way: a case moves its clock here. */
  onBegin?: () => void;
  onReport?: () => void;
}) {
  const log = { begins: 0, tokens: [] as string[], wallets: [] as (string | null)[], reports: [] as FillReport[], gets: 0, seq: [] as string[] };
  const begins = Array.isArray(script.begin) ? script.begin : [script.begin];
  const reports = script.reports ?? [order("filled")];
  const api: FillApi = {
    async beginFill(_id, token, wallet) {
      const step = begins[Math.min(log.begins, begins.length - 1)];
      log.begins += 1;
      log.tokens.push(token);
      log.wallets.push(wallet);
      log.seq.push("begin");
      script.onBegin?.();
      return take(step);
    },
    async reportFill(_id, body) {
      const i = Math.min(log.reports.length, reports.length - 1);
      log.reports.push(body);
      log.seq.push(`report ${body.outcome}`);
      script.onReport?.();
      return take(reports[i]);
    },
    ...(script.get === null
      ? {}
      : {
          async getOrder() {
            log.gets += 1;
            log.seq.push("get");
            return take(script.get ?? order("triggered"));
          },
        }),
  };
  return { api, log };
}

/** What an engine answers, having asked whether it may sign, as it promised; or
 *  what it does with the two things it is told with every trade before it
 *  answers. */
type Answer = TradeLikeOutcome | Error | "junk" | ((opts: TradeOpts) => TradeLikeOutcome | Promise<TradeLikeOutcome>);

const WALLET = "Wallet111111111111111111111111111111111111";

/** What an engine was asked, without the two questions that go with every trade
 *  (`mayStillSign`, `onSent`); it must have been given both. */
function asked(opts: TradeOpts & { confirmTotalMicro?: bigint }) {
  const { mayStillSign, onSent, ...rest } = opts;
  return typeof mayStillSign === "function" && typeof onSent === "function" ? rest : "an engine was not told whether it may still sign, or whom to give its trade's name";
}

/** The engine, as a script: one answer per call, in order. */
function fakeTrade(answers: Answer[], over: Partial<TradeLike> = {}) {
  const calls: { fn: "buy" | "sell"; args: unknown[] }[] = [];
  const next = async (opts: TradeOpts): Promise<TradeLikeOutcome> => {
    const a = answers[calls.length - 1];
    if (a === undefined) throw new Error("the engine was called more often than the script allows");
    if (typeof a === "function") return a(opts);
    opts.mayStillSign();
    if (a === "junk") return undefined as unknown as TradeLikeOutcome;
    if (a instanceof Error) throw a;
    return a;
  };
  const trade: TradeLike = {
    buy(usd, opts) {
      calls.push({ fn: "buy", args: [usd, asked(opts)] });
      return next(opts);
    },
    sell(sizing, opts) {
      calls.push({ fn: "sell", args: [sizing, asked(opts)] });
      return next(opts);
    },
    asksBeforeSigning: true,
    wallet: WALLET,
    ...over,
  };
  return { trade, calls };
}

const done = (id: string, over: Partial<{ side: "buy" | "sell"; usd: number }> = {}): TradeLikeOutcome => ({
  status: "done",
  done: { side: over.side ?? "sell", usd: over.usd ?? 250, id, diamonds: 12 },
});

/** A flow with every pause skipped (and kept), and a clock the case moves. */
function harness() {
  const waits: number[] = [];
  const clock = { at: T0 };
  return { waits, clock, wait: async (ms: number) => void waits.push(ms), now: () => clock.at };
}

/** Whatever an earlier case left owed is answered and gone. */
async function oweNothing(): Promise<void> {
  await sendOwedReports({ reportFill: async () => order("filled") }, () => Number.MAX_SAFE_INTEGER);
}

/** One slide on "ord-1", from the page of its own token, by a page that owes
 *  nothing from before. No pause is really waited out. */
async function slide(args: Pick<RunFillArgs, "api" | "trade"> & Partial<RunFillArgs>): Promise<FillResult> {
  await oweNothing();
  const r = await runFill({ asset: DOGE, orderId: "ord-1", wait: async () => undefined, ...args });
  hear(r);
  return r;
}

/** Every sentence any slide of this file ended with, by how it ended. Read at
 *  the end: THE OWNER READS WHAT IS CERTAIN, AND NOTHING ELSE. */
const heard = new Map<string, Set<string>>();
function hear(r: FillResult) {
  if (!("message" in r) || r.message === null) return;
  const how = r.status === "working" ? `working, sent ${r.sent}${r.recorded ? "" : ", not recorded"}` : r.status;
  heard.set(how, (heard.get(how) ?? new Set()).add(r.message));
}
/** Words of doubt, and words that send the owner to find out. */
const DOUBT =
  /\b(?:may|might|could) (?:or may not |still |already )?(?:have|be)\b|\bmay or may not\b|\b(?:couldn't|could not|can't|cannot) (?:be )?(?:confirm|match|record|tell|verif|find out)|\bcheck your\b|\b(?:perhaps|possibly|probably|maybe|unsure|not sure|unconfirmed|unclear|whether)\b|\bstill checking\b|\bis checking\b|\bkeep checking\b/i;

async function main() {
  // ─────────────────────────── a tab that was reloaded still owes its report ───────────────────────────
  // First of all the cases: what the tab keeps is read once, when it is first
  // asked for.
  {
    const KEY = "sigma:orders:reports";
    const tab = new Map<string, string>();
    const g = globalThis as { window?: unknown };
    let comesBack: ((e: { persisted: boolean }) => void) | null = null;
    g.window = {
      addEventListener: (type: string, fn: (e: { persisted: boolean }) => void) => {
        if (type === "pageshow") comesBack = fn;
      },
      sessionStorage: {
        getItem: (k: string) => tab.get(k) ?? null,
        setItem: (k: string, v: string) => void tab.set(k, v),
        removeItem: (k: string) => void tab.delete(k),
      },
    };
    const kept = { orderId: "ord-9", report: { claimId: "claim-9", outcome: "sent", txId: SIG }, since: T0, unheardAt: null };
    const junk = [null, 7, "x", { orderId: "", report: kept.report }, { orderId: "ord-8" }, { orderId: "ord-8", report: { claimId: "", outcome: "sent" } }, { orderId: "ord-8", report: { claimId: "c", outcome: "maybe" } }];
    tab.set(KEY, JSON.stringify([...junk, kept]));
    check("a page that was reloaded still owes the report it had not got through", owesReports());
    const sent: unknown[] = [];
    const r = await sendOwedReports({ reportFill: async (id, body) => (sent.push([id, body]), order("filled", { id })) });
    check("…it is sent as it was, and nothing else that was lying there is", same(sent, [["ord-9", kept.report]]) && r.answered === 1 && r.orders.length === 1 && r.orders[0].id === "ord-9", show([sent, r]));
    check("…and once it is answered the tab keeps nothing", !owesReports() && !tab.has(KEY), show([...tab]));

    let atFirstSend: string | undefined;
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filled")], onReport: () => (atFirstSend ??= tab.get(KEY)) });
    await slide({ api, trade: fakeTrade([done(SIG)]).trade });
    check("a report is written down before it is first sent: a page closed in the middle of sending it does not take it along", !!atFirstSend && same(JSON.parse(atFirstSend).map((o: { since: unknown }) => ({ ...o, since: typeof o.since })), [{ orderId: "ord-1", report: { claimId: CLAIM, outcome: "sent", txId: SIG }, since: "number", unheardAt: null }]), show(atFirstSend));
    check("…and struck out once it is answered", !tab.has(KEY), show([...tab]));

    {
      // This page owes one report, and is left. The pages after it send that
      // one, and leave one of their own. Then "back" brings this page back as
      // it was.
      const away = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
      await slide({ api: away.api, trade: fakeTrade([done(SIG)]).trade });
      const theirs = { orderId: "ord-7", report: { claimId: "claim-7", outcome: "nothing-sent" }, since: Date.now(), unheardAt: null };
      const mine = JSON.parse(tab.get(KEY) ?? "[]") as unknown[];
      const heard: string[] = [];
      const hear: Pick<FillApi, "reportFill"> = { reportFill: async (id) => (heard.push(id), order("filled", { id })) };
      const back = comesBack as ((e: { persisted: boolean }) => void) | null;
      tab.set(KEY, JSON.stringify([theirs]));
      back?.({ persisted: false });
      check("a page that is shown for the first time goes on from what it holds", owesReports() && back !== null);
      back?.({ persisted: true });
      await sendOwedReports(hear);
      check("a page brought back by the browser goes on from what the tab holds by then: what others sent is not sent again, and what they left is sent", same(heard, ["ord-7"]) && !owesReports() && !tab.has(KEY), show([heard, [...tab]]));
      // Nothing was sent meanwhile: what it held itself is still the same one.
      const slow: ((o: SpotOrderView) => void)[] = [];
      const held = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
      await slide({ api: held.api, trade: fakeTrade([done(SIG)]).trade });
      const first = sendOwedReports({ reportFill: () => new Promise((resolve) => slow.push(resolve)) });
      back?.({ persisted: true });
      const second = await sendOwedReports({ reportFill: () => new Promise((resolve) => slow.push(resolve)) });
      check("…and one that is on its way as the page comes back is not sent twice at once", mine.length === 1 && slow.length === 1 && second.answered === 0, show([slow.length, second]));
      slow[0](order("filled"));
      check("…its answer counts", (await first).answered === 1 && !owesReports() && !tab.has(KEY), show([...tab]));
    }

    {
      // The tab's storage is full: what this page owes is written down nowhere.
      // It is left all the same, and brought back.
      const back = comesBack as ((e: { persisted: boolean }) => void) | null;
      const { sessionStorage } = g.window as { sessionStorage: { setItem: (k: string, v: string) => void } };
      const writes = sessionStorage.setItem;
      sessionStorage.setItem = () => {
        throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
      };
      const away = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
      const r = await slide({ api: away.api, trade: fakeTrade([done(SIG)]).trade });
      back?.({ persisted: true });
      const heard: unknown[] = [];
      const still = owesReports();
      await sendOwedReports({ reportFill: async (id, body) => (heard.push([id, body.txId]), order("filled", { id })) });
      check("a page brought back still owes what it could write down nowhere", r.status === "working" && still && same(heard, [["ord-1", SIG]]) && !owesReports(), show([r.status, still, heard]));
      sessionStorage.setItem = writes;
    }

    g.window = {
      get sessionStorage(): never {
        throw new Error("blocked");
      },
    };
    const blocked = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const b = await slide({ api: blocked.api, trade: fakeTrade([done(SIG)]).trade });
    check("where the browser keeps nothing for the page, the page itself still owes it", b.status === "working" && !b.recorded && owesReports(), show(b));
    await oweNothing();
    delete g.window;
  }

  // ─────────────────────────── a sale of what one buy brought in ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: begun(SELL_TOKENS), reports: [order("filled")] });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("a buy's own stop: sell({ tokens }), so many as that buy brought in, once", r.status === "filled" && same(calls, [{ fn: "sell", args: [{ tokens: 1_000 }, { slippagePct: 20 }] }]) && log.reports.length === 1, show(calls));
  }

  // ─────────────────────────── the slide is refused ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: refusedBy("LEVEL_NOT_REACHED", 409, "The price moved back. Your order is waiting again.", { priceUsd: 0.131 }) });
    const { trade, calls } = fakeTrade([]);
    const r = await slide({ api, trade });
    check("a refused slide ends with the server's sentence", r.status === "refused" && r.code === "LEVEL_NOT_REACHED" && r.message === "The price moved back. Your order is waiting again." && r.priceUsd === 0.131, show(r));
    check("a refused slide trades nothing: the engine is never called", calls.length === 0);
    check("a refused slide reports nothing", log.begins === 1 && log.reports.length === 0 && log.gets === 0, show(log));
  }
  for (const code of ["NOT_READY", "FILL_IN_PROGRESS", "ALREADY_FILLED", "BUSY", "CLOSED", "ORDERS_DISABLED", "PRICE_UNAVAILABLE", "NOT_FOUND", "UNAUTHORIZED", "RATE_LIMITED"] as const) {
    const { api, log } = fakeApi({ begin: refusedBy(code, 409, `the server said ${code}`) });
    const { trade, calls } = fakeTrade([]);
    const r = await slide({ api, trade });
    check(`${code}: nothing is traded and nothing is reported`, r.status === "refused" && r.code === code && calls.length === 0 && log.reports.length === 0, show(r));
    check(`…asked for once, in the server's words, and nothing is owed`, r.status === "refused" && r.message === `the server said ${code}` && log.begins === 1 && !owesReports(), show([log.begins, r]));
  }
  {
    const { api, log } = fakeApi({ begin: noAnswer(), reports: [MISMATCH] });
    const { trade, calls } = fakeTrade([]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("a slide that got no answer trades nothing and says so", r.status === "refused" && r.code === "NETWORK" && /nothing was traded/.test(r.message) && calls.length === 0, show(r));
    check("…it was asked for again a few times, always with ONE token", log.begins === 1 + BEGIN_RESEND_WAITS_MS.length && new Set(log.tokens).size === 1 && same(h.waits, [...BEGIN_RESEND_WAITS_MS]), show([log.tokens, h.waits]));
    check("…and the server is told at once that nothing went out for that token", same(log.reports, [{ claimId: log.tokens[0], outcome: "nothing-sent", detail: "the slide was never answered" }]), show(log.reports));
  }
  {
    // Something that is not the routes' own error: still nothing is traded.
    const { api } = fakeApi({ begin: new TypeError("boom") });
    const { trade, calls } = fakeTrade([]);
    const r = await slide({ api, trade });
    check("a slide that failed some other way trades nothing", r.status === "refused" && calls.length === 0 && !/boom/.test(r.message), show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL) });
    const { trade, calls } = fakeTrade([done(SIG)], { practice: true });
    const r = await slide({ api, trade });
    check("a practice run is never handed an order: nothing is claimed, traded or reported", r.status === "refused" && r.code === "PRACTICE" && log.begins === 0 && calls.length === 0 && log.reports.length === 0, show(r));
  }
  for (const promise of [undefined, false, "yes"]) {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL) });
    const { trade, calls } = fakeTrade([done(SIG)], { asksBeforeSigning: promise as unknown as true });
    const r = await slide({ api, trade });
    check(`nor is an engine that does not promise to ask before it signs (${show(promise) ?? "says nothing"})`, r.status === "refused" && r.code === "NO_ENGINE" && /Nothing was traded/.test(r.message) && log.begins === 0 && calls.length === 0 && log.reports.length === 0, show(r));
  }
  for (const wallet of [WALLET, null]) {
    const { api, log } = fakeApi({ begin: [noAnswer(), refusedBy("WALLET_NOT_LINKED", 409, "This wallet isn't on your Sigma account yet, so nothing was traded. Link it first.")], reports: [MISMATCH] });
    const { trade, calls } = fakeTrade([done(SIG)], { wallet });
    const r = await slide({ api, trade });
    check(`the server is told which wallet will sign, with every ask (${wallet === null ? "none yet" : "its address"})`, same(log.wallets, [wallet, wallet]), show(log.wallets));
    check("…and where it will not have that wallet, nothing is traded, in its words", r.status === "refused" && r.code === "WALLET_NOT_LINKED" && /^This wallet isn't on your Sigma account/.test(r.message) && calls.length === 0, show(r));
  }

  // ─────────────────────────── the engine is called as the plan says ───────────────────────────
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL) });
    const { trade, calls } = fakeTrade([done(SIG)]);
    await slide({ api, trade });
    check("a sell by share: sell({ pct }) with the order's slippage, once", same(calls, [{ fn: "sell", args: [{ pct: 100 }, { slippagePct: 20 }] }]), show(calls));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_USD) });
    const { trade, calls } = fakeTrade([done(SIG)]);
    await slide({ api, trade });
    check("a sell by dollars: sell({ usd }) with the order's slippage, once", same(calls, [{ fn: "sell", args: [{ usd: 250 }, { slippagePct: 5 }] }]), show(calls));
  }
  {
    const { api } = fakeApi({ begin: begun(BUY) });
    const { trade, calls } = fakeTrade([done(SIG, { side: "buy", usd: 100 })]);
    await slide({ api, trade });
    check("a buy: buy(usd) with the order's slippage and no total, once", same(calls, [{ fn: "buy", args: [100, { slippagePct: 20 }] }]), show(calls));
  }
  {
    // A buy with no dollars cannot be traded (the routes never send one).
    const { api, log } = fakeApi({ begin: begun({ ...BUY, sizing: { pct: 50 } }), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([]);
    const r = await slide({ api, trade });
    check("a buy sized by share trades nothing and lets the order go", r.status === "ready-again" && r.sent === "no" && calls.length === 0 && same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "a buy with no dollar size" }]), show([r, log.reports]));
  }

  // ─────────────────────────── done ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filled")] });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("done: reported as sent, with the trade's id", same(log.reports, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]), show(log.reports));
    check("done, and the server has its proof: filled", r.status === "filled" && r.order.status === "filled" && r.done?.id === SIG, show(r));
    check("done: one call of the engine, one report", calls.length === 1 && log.reports.length === 1 && log.gets === 0);
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("done, and the server has no proof yet: working, NOT filled", r.status === "working" && r.recorded && r.sent === "yes" && r.retry === null && r.order.status === "filling" && r.done?.id === SIG, show(r));
    check("…with one report", log.reports.length === 1);
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")] });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("done, and the server's proof says it is not this order's: ready again, and said to be NOT filled", r.status === "ready-again" && r.sent === "yes" && r.message === "This order wasn't filled. It's ready again.", show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("open")] });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("... and where the price has gone back meanwhile: waiting again", r.status === "ready-again" && r.message === "This order wasn't filled. It's waiting for its price again.", show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade } = fakeTrade([done("")]);
    const r = await slide({ api, trade });
    check("done with no id: reported as sent, with no id", same(log.reports, [{ claimId: CLAIM, outcome: "sent" }]) && r.status === "working", show(log.reports));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade } = fakeTrade([done("order-4471")]);
    await slide({ api, trade });
    check("done with an id that is not a trade's on this chain: sent, with no id (the server looks itself)", same(log.reports, [{ claimId: CLAIM, outcome: "sent" }]), show(log.reports));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL, "robinhood"), reports: [order("filled")] });
    const { trade } = fakeTrade([done(HASH)]);
    await slide({ api, trade, asset: { chain: "robinhood", address: MINT } });
    check("done on Robinhood: the hash is the id", same(log.reports, [{ claimId: CLAIM, outcome: "sent", txId: HASH }]), show(log.reports));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL, "robinhood"), reports: [order("filling")] });
    const { trade } = fakeTrade([done(SIG)]);
    await slide({ api, trade, asset: { chain: "robinhood", address: MINT } });
    check("a Solana signature is not a Robinhood trade's id", same(log.reports, [{ claimId: CLAIM, outcome: "sent" }]), show(log.reports));
  }

  // ─────────────────────────── a stock's total ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("filled")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, done(SIG, { side: "buy", usd: 100 })]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("priced: a total to confirm, with the claim's end", r.status === "confirm" && r.totalMicro === 100_700_000n && r.usd === 100 && r.claimExpiresAt === begun(BUY).claimExpiresAt && r.order.status === "filling", show(r));
    check("priced: nothing is reported while the total waits, and the engine was asked once, for a price", log.reports.length === 0 && calls.length === 1, show([log.reports, calls]));
    if (r.status === "confirm") {
      h.clock.at = T0 + 30_000;
      const first = r.confirm();
      const second = r.confirm();
      const third = r.abandon();
      const [a, b, c] = await Promise.all([first, second, third]);
      check("confirm: the buy is made at exactly that total, with the order's slippage", same(calls[1], { fn: "buy", args: [100, { slippagePct: 20, confirmTotalMicro: 100_700_000n }] }), show(calls[1]));
      check("confirm twice, then abandon: ONE buy, ONE report, one answer for all three", calls.length === 2 && log.reports.length === 1 && a === b && b === c, show([calls.length, log.reports]));
      check("confirm: reported as sent, with the id; filled only because the server said so", same(log.reports, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]) && a.status === "filled", show([log.reports, a]));
    }
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]);
    const r = await slide({ api, trade });
    if (r.status === "confirm") {
      const a = await r.abandon();
      const b = await r.confirm();
      check("abandon: reported as nothing sent", same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "the total was not confirmed" }]), show(log.reports));
      check("abandon: ready again, nothing to say", a.status === "ready-again" && a.sent === "no" && a.message === null, show(a));
      check("abandon, then confirm: nothing is bought, and it is the same answer", calls.length === 1 && log.reports.length === 1 && a === b);
    } else check("priced gives a total to confirm", false, show(r));
  }
  {
    // The claim's time is nearly up: a buy now could land after the server
    // stopped waiting for it.
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    if (r.status === "confirm") {
      h.clock.at = T0 + FILL_CLAIM_TTL_MS - CONFIRM_MARGIN_MS;
      const a = await r.confirm();
      check("confirm too late: nothing is bought", calls.length === 1, show(calls));
      check("confirm too late: reported as nothing sent, and said", same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "the total was not confirmed in time" }]) && a.status === "ready-again" && a.sent === "no" && !!a.message && /nothing was bought/.test(a.message), show([log.reports, a]));
    } else check("priced gives a total to confirm", false, show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(BUY), reports: [order("filling")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, done(SIG, { side: "buy", usd: 100 })]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    if (r.status === "confirm") {
      h.clock.at = T0 + FILL_CLAIM_TTL_MS - CONFIRM_MARGIN_MS - 1;
      await r.confirm();
      check("confirm just inside the claim: the buy is made", calls.length === 2, show(calls));
    } else check("priced gives a total to confirm", false, show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, { status: "priced", totalMicro: 101_900_000n }]);
    const r = await slide({ api, trade });
    if (r.status === "confirm") {
      const a = await r.confirm();
      check("priced again after confirming: nothing was bought, and said", calls.length === 2 && same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "priced again: nothing was bought" }]) && a.status === "ready-again" && !!a.message && /total changed/.test(a.message), show([log.reports, a]));
    } else check("priced gives a total to confirm", false, show(r));
  }
  {
    // The screen's engine was rebuilt between the slide and the confirm.
    const { api } = fakeApi({ begin: begun(BUY), reports: [order("filled")] });
    const old = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]);
    const fresh = fakeTrade([done(SIG, { side: "buy", usd: 100 })]);
    const r = await slide({ api, trade: old.trade });
    if (r.status === "confirm") {
      await r.confirm(fresh.trade);
      check("confirm with the engine as it is now: that one buys, the old one is not asked again", old.calls.length === 1 && same(fresh.calls, [{ fn: "buy", args: [100, { slippagePct: 20, confirmTotalMicro: 100_700_000n }] }]), show([old.calls, fresh.calls]));
    } else check("priced gives a total to confirm", false, show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const old = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]);
    const fresh = fakeTrade([], { practice: true });
    const r = await slide({ api, trade: old.trade });
    if (r.status === "confirm") {
      const a = await r.confirm(fresh.trade);
      check("a practice engine handed in at the confirm buys nothing", fresh.calls.length === 0 && log.reports.length === 1 && log.reports[0].outcome === "nothing-sent" && a.status === "ready-again", show([log.reports, a]));
    } else check("priced gives a total to confirm", false, show(r));
  }
  // The slide was accepted for one wallet, and its owner has switched to another
  // before they say yes to the total. The server looks for the first one's trade.
  for (const [name, wallet] of [
    ["another wallet", "Wallet222222222222222222222222222222222222"],
    ["a wallet it cannot name", null],
  ] as const) {
    for (const how of ["handed in at the confirm", "in the engine that priced it"] as const) {
      const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
      const old = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]);
      const fresh = fakeTrade([], { wallet });
      const r = await slide({ api, trade: old.trade });
      if (r.status !== "confirm") {
        check("priced gives a total to confirm", false, show(r));
        continue;
      }
      if (how === "in the engine that priced it") Object.assign(old.trade, { wallet });
      const a = await (how === "handed in at the confirm" ? r.confirm(fresh.trade) : r.confirm());
      check(
        `${name}, ${how}: nothing is bought, and its owner is told why`,
        old.calls.length === 1 && fresh.calls.length === 0 && a.status === "ready-again" && a.sent === "no" && a.message === "Your wallet changed, so nothing was bought. Slide again when you're ready." &&
          same(log.wallets, [WALLET]) && same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "another wallet than the slide's" }]),
        show([a, log.reports])
      );
    }
  }
  {
    // An engine that could not say which wallet it signs with, and can by then.
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("filled")] });
    const old = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }], { wallet: null });
    const fresh = fakeTrade([done(SIG, { side: "buy", usd: 100 })]);
    const r = await slide({ api, trade: old.trade });
    const a = r.status === "confirm" ? await r.confirm(fresh.trade) : r;
    check("a slide that named no wallet is held to none", a.status === "filled" && fresh.calls.length === 1 && same(log.wallets, [null]), show([a, log.wallets]));
  }
  {
    // A sell that answers with a total: only a price was read.
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 1n }]);
    const r = await slide({ api, trade });
    check("a total where a sale was asked for: nothing sent, the order is let go", r.status === "ready-again" && r.sent === "no" && calls.length === 1 && same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "a total where none was asked for" }]), show([r, log.reports]));
  }
  // The total asked inside the flow.
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("filled")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, done(SIG, { side: "buy", usd: 100 })]);
    const asked: unknown[] = [];
    const r = await slide({ api, trade, confirmTotal: (ask) => (asked.push(ask), true) });
    check("the total asked inside the flow: the owner is shown it once", same(asked, [{ totalMicro: 100_700_000n, usd: 100, claimExpiresAt: begun(BUY).claimExpiresAt }]), show(asked));
    check("…yes: bought at that total, reported once", r.status === "filled" && calls.length === 2 && same(calls[1].args, [100, { slippagePct: 20, confirmTotalMicro: 100_700_000n }]) && same(log.reports, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]), show([r, calls, log.reports]));
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]);
    const r = await slide({ api, trade, confirmTotal: async () => false });
    check("…no: nothing is bought, reported as nothing sent", r.status === "ready-again" && calls.length === 1 && same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "the total was not confirmed" }]), show([r, log.reports]));
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]);
    const r = await slide({
      api,
      trade,
      confirmTotal: async () => {
        throw new Error("the sheet closed");
      },
    });
    check("…the asking fails: nothing is bought, reported as nothing sent", r.status === "ready-again" && calls.length === 1 && log.reports.length === 1 && log.reports[0].outcome === "nothing-sent", show([r, log.reports]));
  }

  // ─────────────────────────── pending ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("filling", { kind: "limit-buy", side: "buy" })] });
    const { trade, calls } = fakeTrade([{ status: "pending", message: "Sent — $100.00 of NVDAX is confirming." }]);
    const r = await slide({ api, trade });
    check("pending: reported as sent, with no id", same(log.reports, [{ claimId: CLAIM, outcome: "sent", detail: "Sent — $100.00 of NVDAX is confirming." }]), show(log.reports));
    check("pending: working, and all that is said is that it is being bought", r.status === "working" && r.recorded && r.sent === "yes" && r.message === "Buying…" && r.done === null, show(r));
    check("pending: one call, one report", calls.length === 1 && log.reports.length === 1);
  }

  // ─────────────────────────── refused by the engine ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "refused", message: "You don't hold any DOGE in this wallet.", mayHaveSent: false }]);
    const r = await slide({ api, trade });
    check("refused: reported as nothing sent, with the engine's sentence", same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "You don't hold any DOGE in this wallet." }]), show(log.reports));
    check("refused: ready again, in the engine's own words", r.status === "ready-again" && r.sent === "no" && r.message === "You don't hold any DOGE in this wallet." && r.order.status === "triggered", show(r));
    check("refused: one call, one report", calls.length === 1 && log.reports.length === 1);
  }
  {
    // The engine said nothing was sent, and the server found a trade that had
    // landed anyway: the server is the one believed.
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filled")] });
    const { trade } = fakeTrade([{ status: "refused", message: "Trade failed.", mayHaveSent: false }]);
    const r = await slide({ api, trade });
    check("refused, and the server found the trade: filled, on the server's word", r.status === "filled" && r.done === null, show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("open")] });
    const { trade } = fakeTrade([{ status: "refused", message: "Wallet not ready. Reconnect and try again.", mayHaveSent: false }]);
    const r = await slide({ api, trade });
    check("refused, and the price went back meanwhile: let go, and the order says it is waiting", r.status === "ready-again" && r.order.status === "open", show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("filling")] });
    const { trade, calls } = fakeTrade([{ status: "refused", message: "Couldn't confirm the NVDAX order — check your portfolio before buying again.", mayHaveSent: true }]);
    const r = await slide({ api, trade });
    check("refused, may have sent: reported as SENT with no id, never as nothing sent", same(log.reports, [{ claimId: CLAIM, outcome: "sent", detail: "Couldn't confirm the NVDAX order — check your portfolio before buying again." }]), show(log.reports));
    check("refused, may have sent: working, and the engine's own doubt is not repeated", r.status === "working" && r.sent === "unknown" && r.recorded && (r.message === "Selling…" || r.message === "Buying…"), show(r));
    check("refused, may have sent: one call, one report", calls.length === 1 && log.reports.length === 1);
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const { trade } = fakeTrade([{ status: "refused", message: "Nothing was charged.", mayHaveSent: false }]);
    await slide({ api, trade });
    check("refused, and the engine says that nothing went out: reported as nothing sent", log.reports.length === 1 && log.reports[0].outcome === "nothing-sent");
  }
  for (const unsure of [undefined, null, 0, "", "false"]) {
    // Whatever an engine forgets to say, or says some other way, is not a
    // promise. And its words are not repeated: it never thought of this.
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade } = fakeTrade([{ status: "refused", message: "Slippage was too low.", ...(unsure === undefined ? {} : { mayHaveSent: unsure }) } as unknown as TradeLikeOutcome]);
    const r = await slide({ api, trade });
    check(`refused, and nothing clear said of whether anything went out (${show(unsure) ?? "left out"}): taken as may have`, same(log.reports, [{ claimId: CLAIM, outcome: "sent", detail: "Slippage was too low." }]) && r.status === "working" && r.sent === "unknown" && r.message === "Selling…", show([log.reports, r]));
  }
  for (const [name, said, txId, body] of [
    ["may have, and it holds the trade's id", true, SIG, { claimId: CLAIM, outcome: "sent", txId: SIG, detail: "Confirm timed out." }],
    ["may have, and what it holds is no such id", true, "order-4471", { claimId: CLAIM, outcome: "sent", detail: "Confirm timed out." }],
    ["says nothing did, and yet holds the trade's id: the id is believed", false, SIG, { claimId: CLAIM, outcome: "sent", txId: SIG, detail: "Confirm timed out." }],
    ["says nothing did, and holds something that is no trade's id", false, "order-4471", { claimId: CLAIM, outcome: "nothing-sent", detail: "Confirm timed out." }],
    ["says nothing did, and holds an empty one", false, "  ", { claimId: CLAIM, outcome: "nothing-sent", detail: "Confirm timed out." }],
  ] as const) {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order(body.outcome === "sent" ? "filling" : "triggered")] });
    const { trade } = fakeTrade([{ status: "refused", message: "Confirm timed out.", mayHaveSent: said, txId }]);
    const r = await slide({ api, trade });
    check(`refused by an engine that ${name}`, same(log.reports, [body]), show(log.reports));
    check("…and an id is never said to be a trade that went out", r.status !== "filled" && "sent" in r && r.sent === (body.outcome === "sent" ? "unknown" : "no"), show(r));
  }
  for (const words of ["You cancelled the trade.", "Trade canceled.", "The wallet declined it.", "Transaction rejected by the network.", "Couldn't reach the network. Try again."]) {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade } = fakeTrade([{ status: "refused", message: words, mayHaveSent: true }]);
    const r = await slide({ api, trade });
    check(`refused, may have sent, in words that ask for another try or deny it ("${words}"): not repeated`, r.status === "working" && r.message === "Selling…", show(r));
  }
  {
    // A sentence that denies the very thing nobody knows is not repeated.
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade } = fakeTrade([{ status: "refused", message: "The trade couldn't be completed. Nothing was traded; try again.", mayHaveSent: true }]);
    const r = await slide({ api, trade });
    check("refused, may have sent, in words that say nothing was traded: still selling, as far as anybody knows", r.status === "working" && r.message === "Selling…", show(r));
  }

  {
    // An engine that refuses without a sentence it can be shown.
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")] });
    const { trade } = fakeTrade([{ status: "refused", message: undefined as unknown as string, mayHaveSent: false }]);
    const r = await slide({ api, trade });
    check("refused with no sentence: still reported once, with nothing to say", r.status === "ready-again" && r.message === null && same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent" }]), show([r, log.reports]));
  }

  // ─────────────────────────── handled ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "handled" }]);
    const r = await slide({ api, trade });
    check("handled: reported as nothing sent", same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "the slide did something else first" }]), show(log.reports));
    check("handled: ready again, with nothing to say", r.status === "ready-again" && r.sent === "no" && r.message === null, show(r));
    check("handled: one call, one report", calls.length === 1 && log.reports.length === 1);
  }

  // ─────────────────────────── the engine throws ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade, calls } = fakeTrade([new Error("socket hang up")]);
    const r = await slide({ api, trade });
    check("the engine throws: reported as SENT with no id (it cannot be said that nothing went out)", same(log.reports, [{ claimId: CLAIM, outcome: "sent", detail: "socket hang up" }]), show(log.reports));
    check("the engine throws: working, never filled and never ready again", r.status === "working" && r.sent === "unknown" && r.message === "Selling…", show(r));
    check("the engine throws: one call, one report", calls.length === 1 && log.reports.length === 1);
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade } = fakeTrade(["junk"]);
    const r = await slide({ api, trade });
    check("an answer that is not one of the engine's five is 'cannot say': reported as sent", same(log.reports, [{ claimId: CLAIM, outcome: "sent" }]) && r.status === "working" && r.sent === "unknown", show([log.reports, r]));
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("filling")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, new Error("lost")]);
    const r = await slide({ api, trade });
    if (r.status === "confirm") {
      const a = await r.confirm();
      check("the buy at a confirmed total throws: reported as sent, working", calls.length === 2 && same(log.reports, [{ claimId: CLAIM, outcome: "sent", detail: "lost" }]) && a.status === "working" && a.sent === "unknown", show([log.reports, a]));
    } else check("priced gives a total to confirm", false, show(r));
  }

  // ─────────────────────────── the report gets no answer ───────────────────────────
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer(), noAnswer(), order("filled")] });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("a report with no answer is sent again, the same body each time", log.reports.length === 3 && log.reports.every((b) => same(b, { claimId: CLAIM, outcome: "sent", txId: SIG })), show(log.reports));
    check("…with a longer pause each time", same(h.waits, [REPORT_RETRY_WAITS_MS[0], REPORT_RETRY_WAITS_MS[1]]), show(h.waits));
    check("…and the engine is not called again", calls.length === 1);
    check("…and what the server finally said is the result", r.status === "filled", show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("a report that never gets an answer: tried once and again a few times, then given up for now", log.reports.length === 1 + REPORT_RETRY_WAITS_MS.length && same(h.waits, [...REPORT_RETRY_WAITS_MS]), show([log.reports.length, h.waits]));
    check("…the result is that it is under way, and that its report is still owed", r.status === "working" && !r.recorded && r.sent === "yes" && r.message === "Selling…" && r.retry !== null, show(r));
    check("…it does NOT say the order filled, though the engine said done", r.status !== "filled" && r.status === "working" && r.order.status === "filling" && r.done?.id === SIG);
    check("…and the order is the last the server sent, not asked for again", log.gets === 0 && calls.length === 1);
    if (r.status === "working" && r.retry) {
      const again = await r.retry();
      check("…sending it again still gets nothing: still unrecorded, and it can be sent again", again.status === "working" && !again.recorded && again.retry !== null && log.reports.length === 2 * (1 + REPORT_RETRY_WAITS_MS.length), show(again));
    } else check("an unrecorded report can be sent again", false, show(r));
  }
  {
    // No answer at first; the page comes back and the report is sent again.
    const answers: Step<SpotOrderView>[] = [noAnswer(), noAnswer(), noAnswer(), noAnswer(), order("filled")];
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: answers });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    if (r.status === "working" && r.retry) {
      const [a, b] = await Promise.all([r.retry(), r.retry()]);
      check("the report sent again later: the same body, once for both askers", log.reports.length === 5 && same(log.reports[4], { claimId: CLAIM, outcome: "sent", txId: SIG }) && a === b, show(log.reports.length));
      check("…and the server's answer is the result", a.status === "filled", show(a));
      const c = await r.retry();
      check("…once answered it is not sent again", c === a && log.reports.length === 5 && calls.length === 1);
    } else check("an unrecorded report can be sent again", false, show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const { trade } = fakeTrade([{ status: "refused", message: "Wallet not ready. Reconnect and try again.", mayHaveSent: false }]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("nothing sent, and the report never gets an answer: said as nothing traded and on hold, not as ready again", r.status === "working" && !r.recorded && r.sent === "no" && /Nothing was traded/.test(r.message) && log.reports.every((b) => b.outcome === "nothing-sent"), show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const { trade } = fakeTrade([new Error("lost")]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("the engine threw, and the report never gets an answer: still under way, not recorded yet", r.status === "working" && !r.recorded && r.sent === "unknown" && r.message === "Selling…", show(r));
  }
  {
    // A fault with no decision in it is no answer either.
    const fault = new OrdersError({ code: "INTERNAL", status: 502, message: "Something went wrong. Try again in a moment.", unanswered: true });
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [fault, order("filling")] });
    const { trade } = fakeTrade([done(SIG)]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("a fault with no decision in it is sent again", log.reports.length === 2 && r.status === "working" && r.recorded, show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("RATE_LIMITED", 429, "Too many tries. Try again in 3 seconds.", { retryAfterMs: 3_000 }), order("filled")] });
    const { trade } = fakeTrade([done(SIG)]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("asked to wait: the report waits as long as it was asked, then is sent again", log.reports.length === 2 && same(h.waits, [3_000]) && r.status === "filled", show([h.waits, r]));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("RATE_LIMITED", 429, "Too many tries.", { retryAfterMs: 600_000 }), order("filled")] });
    const { trade } = fakeTrade([done(SIG)]);
    const h = harness();
    await slide({ api, trade, wait: h.wait, now: h.now });
    check("asked to wait for very long: it waits a few seconds, not ten minutes", h.waits.length === 1 && h.waits[0] <= 8_000 && h.waits[0] >= REPORT_RETRY_WAITS_MS[0], show(h.waits));
  }

  // ─────────────────────────── the report is refused ───────────────────────────
  {
    const { api, log } = fakeApi({
      begin: begun(SELL_ALL),
      reports: [refusedBy("CLAIM_MISMATCH", 409, "That fill is no longer the one in progress.")],
      get: order("triggered", { fill: { startedAt: null, reported: false, ref: null, filledAt: null, tokens: null, usd: null, priceUsd: null } }),
    });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const h = harness();
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("a refused report is an answer: it is NOT sent again", log.reports.length === 1 && h.waits.length === 0, show([log.reports.length, h.waits]));
    check("…what the order is now is asked, once", log.gets === 1 && calls.length === 1);
    check("…sent, and the server had let the order go: ready again, and said to be NOT filled", r.status === "ready-again" && r.sent === "yes" && r.message === "This order wasn't filled. It's ready again.", show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("CLAIM_MISMATCH", 409, "That fill is no longer the one in progress.")], get: order("filled") });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("a refused report, and the server had already proved the trade: filled, on the server's word", r.status === "filled", show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("CLAIM_MISMATCH", 409, "That fill is no longer the one in progress.")], get: order("triggered") });
    const { trade } = fakeTrade([{ status: "refused", message: "Wallet not ready. Reconnect and try again.", mayHaveSent: false }]);
    const r = await slide({ api, trade });
    check("nothing sent and the report refused: ready again, in the engine's words", r.status === "ready-again" && r.sent === "no" && r.message === "Wallet not ready. Reconnect and try again.", show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("CLAIM_MISMATCH", 409, "That fill is no longer the one in progress.")], get: noAnswer() });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("a refused report and no way to read the order: unrecorded, nothing more to send, NOT filled", r.status === "working" && !r.recorded && r.retry === null && r.sent === "yes" && log.gets === 1 && log.reports.length === 1, show(r));
    check("…and what became of the order is not guessed at: it is under way until the order itself is read", r.status === "working" && r.message === "Selling…" && r.retry === null, show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("CLAIM_MISMATCH", 409, "That fill is no longer the one in progress.")], get: null });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("…the same where the order cannot be asked for at all", r.status === "working" && !r.recorded && r.retry === null && log.reports.length === 1, show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("CLAIM_MISMATCH", 409, "That fill is no longer the one in progress.")], get: order("filling") });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("a refused report while another slide holds the order: working, unrecorded", r.status === "working" && !r.recorded && r.retry === null, show(r));
    check("…and here too", r.status === "working" && r.message === "Selling…", show(r));
  }
  for (const [name, get] of [
    ["another slide holds the order", order("filling")],
    ["the order cannot be read", noAnswer()],
  ] as const) {
    for (const [words, says] of [
      ["Your wallet said no.", "Your wallet said no."],
      ["", "Nothing was traded."],
    ]) {
      const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [MISMATCH], get });
      const { trade } = fakeTrade([{ status: "refused", message: words, mayHaveSent: false }]);
      const r = await slide({ api, trade });
      check(`nothing sent, the report refused and ${name}: the engine's words${words ? "" : ", or that nothing was traded"}, never "on hold"`, r.status === "working" && r.sent === "no" && r.message === says, show(r));
    }
  }
  {
    // Told that nothing went out, and the server has found a trade all the same.
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const { trade } = fakeTrade([{ status: "refused", message: "Your wallet said no.", mayHaveSent: false }]);
    const r = await slide({ api, trade });
    check("nothing sent, and the server goes on holding the order: it has found a trade, whatever the engine said, and it is under way", r.status === "working" && r.recorded && r.message === "Selling…", show(r));
  }

  // ─────────────────────────── the order ended meanwhile ───────────────────────────
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("CLAIM_MISMATCH", 409, "That fill is no longer the one in progress.")], get: order("cancelled") });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("sent, and the order was closed meanwhile: closed, and no more is said than that", r.status === "closed" && r.sent === "yes" && r.message === "This order is closed.", show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("expired")] });
    const { trade } = fakeTrade([{ status: "refused", message: "Trade failed.", mayHaveSent: false }]);
    const r = await slide({ api, trade });
    check("nothing sent, and the order ended meanwhile: closed, nothing was traded", r.status === "closed" && r.sent === "no" && /Nothing was traded/.test(r.message), show(r));
  }
  {
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("failed")] });
    const { trade } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade });
    check("given up on as unproved: closed, never filled", r.status === "closed" && r.order.status === "failed", show(r));
  }

  // ─────────────────────────── "filled" is only ever the server's word ───────────────────────────
  {
    const engineAnswers: Answer[] = [done(SIG), done(""), { status: "pending", message: "Sent." }, { status: "refused", message: "No.", mayHaveSent: false }, { status: "refused", message: "?", mayHaveSent: true }, { status: "handled" }, new Error("x"), "junk"];
    const serverSays: OrderStatus[] = ["open", "triggered", "filling", "filled", "failed", "cancelled", "expired"];
    let wrong = 0;
    let cases = 0;
    for (const answer of engineAnswers) {
      for (const status of serverSays) {
        cases += 1;
        const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order(status)] });
        const { trade, calls } = fakeTrade([answer]);
        const r: FillResult = await slide({ api, trade });
        const saysFilled = r.status === "filled";
        if (saysFilled !== (status === "filled")) wrong += 1;
        if (calls.length !== 1 || log.reports.length !== 1) wrong += 1;
        if ("order" in r && r.order.status !== status) wrong += 1;
      }
    }
    check(`whatever the engine says, the result is "filled" exactly when the server's order is (${cases} cases), with one call and one report each`, wrong === 0, `${wrong} wrong`);
  }

  // ─────────────────────────── a slide is the owner's word about NOW ───────────────────────────
  check("a slide is asked for again for thirty seconds and is good for forty-five", BEGIN_ASK_FOR_MS === 30_000 && SLIDE_GOOD_FOR_MS === 45_000, show([BEGIN_ASK_FOR_MS, SLIDE_GOOD_FOR_MS]));
  check("…so an answer that came inside its request's own time can still be used", REQUEST_LIMIT_MS.begin < SLIDE_GOOD_FOR_MS, show(REQUEST_LIMIT_MS));
  check("…and a slide is taken back for longer than one of its requests can live", LATE_ASK_MS >= REQUEST_LIMIT_MS.begin, show(LATE_ASK_MS));
  for (const [name, took, traded] of [
    ["44 seconds", SLIDE_GOOD_FOR_MS - 1_000, true],
    ["a moment over 45 seconds", SLIDE_GOOD_FOR_MS + 1, false],
    ["an hour (the phone slept)", 3_600_000, false],
  ] as const) {
    const h = harness();
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order(traded ? "filled" : "triggered")], onBegin: () => (h.clock.at += took) });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    if (traded) check(`a slide answered after ${name}: traded`, r.status === "filled" && calls.length === 1, show(r));
    else {
      check(`a slide answered after ${name}: the engine is never called`, calls.length === 0, show(calls));
      check("…the order is let go", same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "the slide took too long to be answered" }]), show(log.reports));
      check("…and it is said: too long, nothing traded, slide again", r.status === "ready-again" && r.sent === "no" && /took too long/.test(r.message ?? "") && /nothing was traded/.test(r.message ?? "") && /Slide again/.test(r.message ?? ""), show(r));
    }
  }
  {
    // The first ask hung for half a minute. It is not asked again for an owner
    // whose slide was that long ago.
    const h = harness();
    const { api, log } = fakeApi({ begin: noAnswer(), reports: [MISMATCH], onBegin: () => (h.clock.at += BEGIN_ASK_FOR_MS + 1) });
    const { trade, calls } = fakeTrade([]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("a slide that has gone stale is not asked for again", log.begins === 1 && calls.length === 0 && r.status === "refused" && /nothing was traded/.test(r.message), show([log, r]));
    check("…and its owner is told at once, with no pause first", h.waits.length === 0, show(h.waits));
  }
  {
    // The first ask failed at once and the phone fell asleep in the pause
    // before the second.
    const h = harness();
    const { api, log } = fakeApi({ begin: [noAnswer(), begun(SELL_ALL)], reports: [MISMATCH] });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const asleep = async (ms: number) => {
      h.waits.push(ms);
      h.clock.at += 3_600_000;
    };
    const r = await slide({ api, trade, wait: asleep, now: h.now });
    check("asleep between two asks: the second is not made when it wakes, and nothing is traded", log.begins === 1 && calls.length === 0 && r.status === "refused" && /nothing was traded/.test(r.message), show([log, r]));
  }
  // The margin itself: time for the buy's own steps, and the largest part of
  // the claim still the owner's to read the total in.
  check("a buy's total can be confirmed until half a minute or more before its claim ends, and for longer than that", CONFIRM_MARGIN_MS >= 30_000 && CONFIRM_MARGIN_MS <= FILL_CLAIM_TTL_MS / 3 && CONFIRM_MARGIN_MS < FILL_CLAIM_TTL_MS - SLIDE_GOOD_FOR_MS, show([CONFIRM_MARGIN_MS, FILL_CLAIM_TTL_MS]));
  for (const [name, at, bought] of [
    ["a moment before", FILL_CLAIM_TTL_MS - CONFIRM_MARGIN_MS - 1, true],
    ["at", FILL_CLAIM_TTL_MS - CONFIRM_MARGIN_MS, false],
  ] as const) {
    // The slide's answer was 40 seconds on its way. The claim is as old as the
    // slide, not as its answer.
    const h = harness();
    const { api } = fakeApi({ begin: begun(BUY), reports: [order(bought ? "filled" : "triggered")], onBegin: () => (h.clock.at += 40_000) });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, done(SIG, { side: "buy", usd: 100 })]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    if (r.status === "confirm") {
      h.clock.at = T0 + at;
      await r.confirm();
      check(`a total confirmed ${name} the claim's last moment, counted from the slide itself: ${bought ? "bought" : "not bought"}`, calls.length === (bought ? 2 : 1), show(calls));
    } else check("priced gives a total to confirm", false, show(r));
  }

  // ─────────────────────────── the engine asks once more before it signs ───────────────────────────
  // A phone can fall asleep between the slide and the signature, for hours. By
  // then the server has let that slide go, and its owner may have slid again.
  check(
    "whatever may still be signed has landed, or no longer can, while the server still holds the slide",
    SIGN_WITHIN_MS > SLIDE_GOOD_FOR_MS && SIGN_WITHIN_MS + FILL_LANDING_MS.launch <= FILL_CLAIM_TTL_MS && FILL_CLAIM_TTL_MS - CONFIRM_MARGIN_MS + SLIDE_GOOD_FOR_MS + FILL_LANDING_MS.stock <= FILL_CLAIM_TTL_MS,
    show([SIGN_WITHIN_MS, SLIDE_GOOD_FOR_MS, CONFIRM_MARGIN_MS, FILL_LANDING_MS, FILL_CLAIM_TTL_MS])
  );
  /** An engine that reads for `ms` (or whose phone sleeps), then asks. */
  const readsFor = (clock: { at: number }, ms: number, id = SIG): Answer => (opts) => {
    clock.at += ms;
    return opts.mayStillSign() ? done(id) : { status: "refused", message: "Too late to sign.", mayHaveSent: false };
  };
  for (const [name, ms, signs] of [
    ["two minutes, reading and asking its owner", SIGN_WITHIN_MS, true],
    ["a moment over two minutes", SIGN_WITHIN_MS + 1, false],
    ["an hour (the phone slept with the trade in hand)", 3_600_000, false],
    ["an hour, on a clock that was then set back by two", -3_600_000, false],
  ] as const) {
    for (const plan of [SELL_ALL, SELL_TOKENS, BUY]) {
      const h = harness();
      const { api, log } = fakeApi({ begin: begun(plan), reports: [order(signs ? "filled" : "triggered")] });
      const { trade, calls } = fakeTrade([readsFor(h.clock, ms)]);
      const r = await slide({ api, trade, wait: h.wait, now: h.now });
      if (signs) check(`an engine that took ${name}: it may sign (${plan.side})`, r.status === "filled" && calls.length === 1, show(r));
      else {
        check(`an engine that took ${name}: it may not (${plan.side})`, r.status === "ready-again" && r.sent === "no" && calls.length === 1 && same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "Too late to sign." }]), show([r, log.reports]));
        check("…and its owner is told why, in the flow's own words", r.status === "ready-again" && r.message === "That took too long, so nothing was traded. Slide again when you're ready.", show(r));
      }
    }
  }
  // Why it is the LAST thing asked. The engines below read, set the deadline
  // that ends their trade, ask, and hand it to the wallet; and the phone sleeps
  // for an hour in one of the gaps between those. Whichever it is, nothing is
  // signed that could still land once the server has stopped looking for it.
  {
    const landsUntil: { [order: string]: (number | null)[] } = { last: [], early: [] };
    for (const [order_, steps] of [
      ["last", ["read", "deadline", "ask", "sign"]],
      ["early", ["read", "ask", "deadline", "sign"]],
    ] as const) {
      for (let gap = 0; gap < steps.length; gap += 1) {
        const h = harness();
        const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
        let deadline = Number.NaN;
        let signed: number | null = null;
        const { trade } = fakeTrade([
          (opts) => {
            for (const [i, step] of steps.entries()) {
              if (i === gap) h.clock.at += 3_600_000;
              if (step === "deadline") deadline = h.clock.at + FILL_LANDING_MS.launch;
              if (step === "ask" && !opts.mayStillSign()) return { status: "refused", message: "Too late to sign.", mayHaveSent: false };
              if (step === "sign") signed = deadline;
            }
            return { status: "pending", message: "-" };
          },
        ]);
        await slide({ api, trade, wait: h.wait, now: h.now });
        landsUntil[order_].push(signed);
      }
    }
    const late = (until: (number | null)[]) => until.filter((t) => t !== null && t > T0 + FILL_CLAIM_TTL_MS).length;
    check("asked last, the deadline already set: wherever the phone sleeps, nothing is signed that can land once its slide is over", late(landsUntil.last) === 0 && landsUntil.last.length === 4, show(landsUntil));
    check("(asked before the deadline is set, one of those sleeps signs a trade that can)", late(landsUntil.early) === 1, show(landsUntil));
  }
  {
    // The time a slide's answer took is part of its age.
    const h = harness();
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")], onBegin: () => (h.clock.at += 40_000) });
    const { trade } = fakeTrade([readsFor(h.clock, SIGN_WITHIN_MS - 40_000 + 1)]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("…counted from the slide itself, not from its answer", r.status === "ready-again" && r.sent === "no", show(r));
  }
  {
    // An engine that was told no and refuses for a reason of its own, later.
    const h = harness();
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")] });
    const { trade } = fakeTrade([(opts) => (opts.mayStillSign() ? { status: "refused", message: "You don't hold any DOGE in this wallet.", mayHaveSent: false } : done(SIG))]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("an engine that may sign and refuses all the same: its own words", r.status === "ready-again" && r.message === "You don't hold any DOGE in this wallet.", show(r));
  }
  {
    // Told no, and it traded: what it did is what counts.
    const h = harness();
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filled")] });
    const { trade } = fakeTrade([(opts) => ((h.clock.at += 3_600_000), opts.mayStillSign() ? new Error("?") : done(SIG)) as unknown as TradeLikeOutcome]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("an engine that was told no and traded all the same: the trade is reported, not denied", r.status === "filled" && same(log.reports, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]), show([r, log.reports]));
  }
  for (const [name, ms, signs] of [
    ["45 seconds after the yes", SLIDE_GOOD_FOR_MS, true],
    ["a moment later", SLIDE_GOOD_FOR_MS + 1, false],
    ["an hour later", 3_600_000, false],
    ["before the yes (the clock was set back)", -1, false],
  ] as const) {
    // A stock: counted from the owner's yes to its total, which comes minutes
    // after the slide.
    const h = harness();
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order(signs ? "filled" : "triggered")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, readsFor(h.clock, ms)]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    if (r.status === "confirm") {
      h.clock.at = T0 + 180_000;
      const a = await r.confirm();
      check(`a stock's buy, asked about ${name}: ${signs ? "it may be signed" : "it may not"}`, calls.length === 2 && a.status === (signs ? "filled" : "ready-again") && log.reports.length === 1 && log.reports[0].outcome === (signs ? "sent" : "nothing-sent"), show([a, log.reports]));
      if (!signs) check("…and it is said that nothing was bought", a.status === "ready-again" && a.message === "That took too long, so nothing was bought. Slide again when you're ready.", show(a));
    } else check("priced gives a total to confirm", false, show(r));
  }
  {
    const h = harness();
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    if (r.status === "confirm") {
      h.clock.at = T0 - 3_600_000;
      const a = await r.confirm();
      check("a total confirmed on a clock that says it is before the slide: nothing is bought", calls.length === 1 && a.status === "ready-again" && a.sent === "no" && log.reports.length === 1, show(a));
    } else check("priced gives a total to confirm", false, show(r));
  }
  {
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("triggered")] });
    const fresh = fakeTrade([], { asksBeforeSigning: undefined as unknown as true });
    const r = await slide({ api, trade: fakeTrade([{ status: "priced", totalMicro: 100_700_000n }]).trade });
    if (r.status === "confirm") {
      const a = await r.confirm(fresh.trade);
      check("an engine that does not promise to ask, handed in at the confirm, buys nothing", fresh.calls.length === 0 && log.reports.length === 1 && log.reports[0].outcome === "nothing-sent" && a.status === "ready-again" && /Nothing was traded/.test(a.message ?? ""), show([log.reports, a]));
    } else check("priced gives a total to confirm", false, show(r));
  }
  {
    // The clock is set back between the slide and its answer.
    const h = harness();
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")], onBegin: () => (h.clock.at -= 3_600_000) });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("a slide that seems to lie ahead cannot be said to be recent: nothing is traded on it", calls.length === 0 && r.status === "ready-again" && log.reports.length === 1 && log.reports[0].outcome === "nothing-sent", show(r));
  }
  {
    // …and between two asks for it.
    const h = harness();
    const { api, log } = fakeApi({ begin: [noAnswer(), begun(SELL_ALL)], reports: [MISMATCH] });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade, wait: async () => void (h.clock.at -= 3_600_000), now: h.now });
    check("…nor is it asked for again", log.begins === 1 && calls.length === 0 && r.status === "refused", show([log.begins, r]));
  }

  // ─────────────────────────── a trade is named as soon as it has a name ───────────────────────────
  {
    // The network takes the trade; a while later it confirms it.
    let landed: (o: TradeLikeOutcome) => void = () => {};
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling"), order("filled")] });
    const { trade, calls } = fakeTrade([(opts) => (opts.onSent(SIG), new Promise<TradeLikeOutcome>((resolve) => (landed = resolve)))]);
    const going = slide({ api, trade });
    await new Promise((resolve) => setTimeout(resolve, 5));
    check("a trade the network has taken is named to the server at once, while the engine still waits for it", same(log.reports, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]) && calls.length === 1, show(log.reports));
    landed(done(SIG));
    const r = await going;
    check("…and said again when it is confirmed: that is when there is something to find", r.status === "filled" && log.reports.length === 2 && same(log.reports[1], log.reports[0]) && !owesReports(), show([r, log.reports]));
  }
  {
    // The page is closed, or the phone sleeps, before the engine answers.
    const tab = new Map<string, string>();
    const g = globalThis as { window?: unknown };
    g.window = { sessionStorage: { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v), removeItem: (k: string) => void tab.delete(k) } };
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    let answer: (o: TradeLikeOutcome) => void = () => {};
    const { trade } = fakeTrade([(opts) => (opts.onSent(SIG), new Promise<TradeLikeOutcome>((resolve) => (answer = resolve)))]);
    await oweNothing();
    const going = runFill({ api, trade, orderId: "ord-gone", asset: DOGE, wait: async () => undefined });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const kept = JSON.parse(tab.get("sigma:orders:reports") ?? "[]") as { report: unknown }[];
    check("…and where the server could not be told, the tab keeps it for the next page", log.reports.length === 1 && kept.length === 1 && same(kept[0].report, { claimId: CLAIM, outcome: "sent", txId: SIG }), show(kept));
    answer(done(SIG));
    await going;
    await oweNothing();
    delete g.window;
  }
  for (const [name, answer, body] of [
    ["says that nothing went out", { status: "refused", message: "Nothing was traded; try again.", mayHaveSent: false }, { claimId: CLAIM, outcome: "sent", txId: SIG, detail: "Nothing was traded; try again." }],
    ["cannot say", { status: "refused", message: "Confirm timed out.", mayHaveSent: true }, { claimId: CLAIM, outcome: "sent", txId: SIG, detail: "Confirm timed out." }],
    ["says it did something else", { status: "handled" }, { claimId: CLAIM, outcome: "sent", txId: SIG }],
    ["is still waiting", { status: "pending", message: "Confirming." }, { claimId: CLAIM, outcome: "sent", txId: SIG, detail: "Confirming." }],
    ["answers with a total", { status: "priced", totalMicro: 1n }, { claimId: CLAIM, outcome: "sent", txId: SIG, detail: "a total, after a trade was sent" }],
    ["gives no id", done(""), { claimId: CLAIM, outcome: "sent", txId: SIG }],
    ["throws", new Error("socket hang up"), { claimId: CLAIM, outcome: "sent", txId: SIG, detail: "socket hang up" }],
    ["gives no answer that can be read", "junk", { claimId: CLAIM, outcome: "sent", txId: SIG }],
  ] as [string, Exclude<Answer, (opts: TradeOpts) => unknown>, FillReport][]) {
    for (const plan of [SELL_ALL, BUY]) {
      const { api, log } = fakeApi({ begin: begun(plan), reports: [order("filling", plan.side === "buy" ? { kind: "limit-buy", side: "buy" } : {})] });
      const { trade, calls } = fakeTrade([
        (opts) => {
          opts.onSent(SIG);
          if (answer instanceof Error) throw answer;
          return (answer === "junk" ? undefined : answer) as TradeLikeOutcome;
        },
      ]);
      const r = await slide({ api, trade });
      check(`a trade that was named has gone out, though its engine then ${name} (${plan.side})`, calls.length === 1 && log.reports.every((b) => b.outcome === "sent" && b.txId === SIG) && same(log.reports[log.reports.length - 1], body), show(log.reports));
      check("…and it is Buying… or Selling…, nothing else", r.status === "working" && r.sent === "yes" && r.message === (plan.side === "buy" ? "Buying…" : "Selling…"), show(r));
    }
  }
  {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")] });
    const { trade } = fakeTrade([(opts) => (["order-4471", "", 7, null, HASH].forEach((id) => opts.onSent(id as string)), { status: "refused", message: "No.", mayHaveSent: false })]);
    const r = await slide({ api, trade });
    check("what is no trade's name on this chain names nothing", r.status === "ready-again" && r.sent === "no" && same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "No." }]), show(log.reports));
  }
  {
    // Said twice, and then another (one the engine signed anew).
    const other = "4".repeat(88);
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling"), order("filling"), order("filled")] });
    const { trade } = fakeTrade([(opts) => ([SIG, SIG, other].forEach((id) => opts.onSent(id)), done(other))]);
    const r = await slide({ api, trade });
    check("each name is said once as it comes, and the engine's last word last", r.status === "filled" && same(log.reports.map((b) => b.txId), [SIG, other, other]), show(log.reports));
  }
  {
    // Offline from the moment the trade went out: said once more when the engine
    // has answered, and owed once, not twice.
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const { trade } = fakeTrade([async (opts) => (opts.onSent(SIG), await new Promise((resolve) => setTimeout(resolve, 5)), done(SIG))]);
    const r = await slide({ api, trade });
    const before = log.reports.length;
    const later: FillReport[] = [];
    await sendOwedReports({ reportFill: async (_id, body) => (later.push(body), order("filled")) });
    check("a trade named to a server that does not answer is owed once, whatever was said of it", r.status === "working" && !r.recorded && before === 2 + REPORT_RETRY_WAITS_MS.length && same(later, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]) && !owesReports(), show([before, later]));
  }
  {
    // The screen stops waiting for an engine whose trade is out.
    const h = harness();
    const { api, log } = fakeApi({ begin: { ...begun(SELL_ALL), claimExpiresAt: new Date(T0 + 50).toISOString() }, reports: [order("filling")] });
    let answer: (o: TradeLikeOutcome) => void = () => {};
    const { trade } = fakeTrade([(opts) => (opts.onSent(SIG), new Promise<TradeLikeOutcome>((resolve) => (answer = resolve)))]);
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("an engine that has named its trade and does not answer: it is being sold, and the wallet is not blamed", r.status === "working" && r.sent === "yes" && r.message === "Selling…", show(r));
    const again = await runFill({ api, trade, orderId: "ord-1", asset: DOGE, wait: h.wait, now: h.now });
    check("…nor is it when the owner slides again: the last one is still being looked at", again.status === "refused" && again.code === "UNANSWERED" && again.message === SLIDE_CHECKING && log.begins === 1, show(again));
    answer(done(SIG));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  // ─────────────────────────── the page's engine trades ONE token ───────────────────────────
  for (const [name, asset] of [
    ["another token", { chain: "solana", address: "Else1111111111111111111111111111111111111111" }],
    ["the same address on another chain", { chain: "base", address: MINT }],
    ["a Solana address in another case (another token)", { chain: "solana", address: MINT.toLowerCase() }],
  ] as const) {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("triggered")] });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const r = await slide({ api, trade, asset });
    check(`an order slid from the page of ${name}: the engine is never called`, calls.length === 0, show(calls));
    check("…the order is let go at once, and named", same(log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "the page showed another token" }]) && r.status === "refused" && r.code === "OTHER_ASSET" && r.message === "This order is for DOGE. Open DOGE to fill it.", show([log.reports, r]));
  }
  {
    const evm = "0xAbCdEf0123456789abcdef0123456789ABCDEF01";
    const b = begun(SELL_ALL, "robinhood");
    const { api } = fakeApi({ begin: { ...b, order: { ...b.order, asset: { ...b.order.asset, address: evm.toLowerCase() } } }, reports: [order("filled")] });
    const { trade, calls } = fakeTrade([done(HASH)]);
    const r = await slide({ api, trade, asset: { chain: "robinhood", address: evm } });
    check("an EVM address in another case is the same token", r.status === "filled" && calls.length === 1, show(r));
  }
  {
    // A stock is paid for from Solana whatever chain it lives on.
    const b = begun(BUY, "base");
    const { api, log } = fakeApi({ begin: { ...b, order: { ...b.order, asset: { ...b.order.asset, kind: "stock" } } }, reports: [order("filled")] });
    const { trade } = fakeTrade([done(SIG, { side: "buy", usd: 100 })]);
    await slide({ api, trade, asset: { chain: "base", address: MINT } });
    check("a stock on Base bought with a Solana payment: that signature is its trade's id", same(log.reports, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]), show(log.reports));
  }

  // ─────────────────────────── a slide nobody answered is taken back ───────────────────────────
  {
    // The server made the slide and its answer was lost, three times over.
    const h = harness();
    const { api, log } = fakeApi({ begin: [noAnswer(), noAnswer(), noAnswer(), begun(SELL_ALL)], reports: [order("triggered"), order("triggered"), order("filled")] });
    const { trade, calls } = fakeTrade([done(SIG)]);
    const first = await slide({ api, trade, wait: h.wait, now: h.now });
    check("a slide the server made and could not say so: taken back, and nothing is traded", first.status === "refused" && calls.length === 0 && same(log.reports, [{ claimId: log.tokens[0], outcome: "nothing-sent", detail: "the slide was never answered" }]), show([first, log]));
    h.clock.at += 20_000;
    const second = await runFill({ api, trade, orderId: "ord-1", asset: DOGE, wait: h.wait, now: h.now });
    check("the next slide is a new one, with a token of its own", new Set(log.tokens.slice(0, 3)).size === 1 && log.tokens.length === 4 && log.tokens[3] !== log.tokens[0], show(log.tokens));
    check("…asked for only after the lost one was taken back again", same(log.seq.slice(3), ["report nothing-sent", "report nothing-sent", "begin", "report sent"]), show(log.seq));
    check("…and it trades once", second.status === "filled" && calls.length === 1, show(second));
  }
  {
    // A copy of the lost request may still be on its way: until it can no
    // longer be, the slide is taken back again with every look.
    const h = harness();
    const { api, log } = fakeApi({ begin: noAnswer(), reports: [MISMATCH] });
    await slide({ api, trade: fakeTrade([]).trade, wait: h.wait, now: h.now });
    await sendOwedReports(api, () => T0 + LATE_ASK_MS - 1);
    check("a slide taken back is taken back again while a late copy of it may still arrive", log.reports.length === 2 && owesReports(), show(log.reports.length));
    await sendOwedReports(api, () => T0 + LATE_ASK_MS);
    check("…and no longer than that", log.reports.length === 3 && !owesReports() && log.reports.every((b) => same(b, log.reports[0])), show(log.reports));
  }
  {
    // Lost once, then answered; and nothing was traded.
    const h = harness();
    const { api, log } = fakeApi({ begin: [noAnswer(), begun(SELL_ALL)], reports: [order("triggered")] });
    const r = await slide({ api, trade: fakeTrade([{ status: "refused", message: "Your wallet said no.", mayHaveSent: false }]).trade, wait: h.wait, now: h.now });
    check("a slide answered at its second ask is one slide: one token, one report", new Set(log.tokens).size === 1 && log.reports.length === 1 && r.status === "ready-again", show([log, r]));
    check("…let go again until its first ask can no longer arrive", owesReports(), "");
    await sendOwedReports(api, () => T0 + LATE_ASK_MS);
    check("…and then done with", !owesReports() && log.reports.every((b) => same(b, { claimId: CLAIM, outcome: "nothing-sent", detail: "Your wallet said no." })), show(log.reports));
  }
  {
    // Lost once, then answered; and a trade went out. A late copy of the lost
    // ask could hold the order again for nobody, so this too is said until it
    // no longer can arrive, and always as what it is.
    const h = harness();
    const { api, log } = fakeApi({ begin: [noAnswer(), begun(SELL_ALL)], reports: [order("filling")] });
    await slide({ api, trade: fakeTrade([done(SIG)]).trade, wait: h.wait, now: h.now });
    await sendOwedReports(api, () => T0 + LATE_ASK_MS - 1);
    const during = owesReports();
    await sendOwedReports(api, () => T0 + LATE_ASK_MS);
    check("…one that traded is said again just as long, and is never taken back", during && !owesReports() && log.reports.length === 3 && log.reports.every((b) => same(b, { claimId: CLAIM, outcome: "sent", txId: SIG })), show(log.reports));
  }
  {
    // The device's clock is set back an hour while something is still said again.
    const h = harness();
    const { api, log } = fakeApi({ begin: [noAnswer(), begun(SELL_ALL)], reports: [order("triggered")] });
    await slide({ api, trade: fakeTrade([{ status: "refused", message: "Your wallet said no.", mayHaveSent: false }]).trade, wait: h.wait, now: h.now });
    const before = log.reports.length;
    await sendOwedReports(api, () => T0 - 3_600_000);
    check("a device whose clock is set back does not go on saying it for an hour", !owesReports() && log.reports.length === before + 1, show(log.reports.length));
  }
  {
    // Two slides on one order from one page, in the same moment.
    await oweNothing();
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filled")] });
    const { trade, calls } = fakeTrade([done(SIG), done(SIG)]);
    const args = { api, trade, orderId: "ord-1", asset: DOGE };
    const [a, b] = await Promise.all([runFill(args), runFill(args)]);
    check("two slides on one order at once are one slide: one claim, one trade, one report", a === b && log.begins === 1 && calls.length === 1 && log.reports.length === 1, show([log.seq, calls.length]));
  }

  // ─────────────────────────── a report is owed until it is ANSWERED ───────────────────────────
  // What the server says of the moment is not its word on the report.
  for (const [code, status] of [
    ["UNAUTHORIZED", 401],
    ["INTERNAL", 403],
    ["RATE_LIMITED", 429],
    ["ORDERS_NOT_READY", 503],
    ["ORDERS_DISABLED", 503],
    ["PRICE_UNAVAILABLE", 503],
    ["BUSY", 409],
    // Orders are never deleted: another account is signed in for the moment.
    ["NOT_FOUND", 404],
  ] as const) {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy(code, status, `the server said ${code}`)] });
    const r = await slide({ api, trade: fakeTrade([done(SIG)]).trade });
    const tries = log.reports.length;
    check(`a report refused with ${code} (${status}) is still owed, and nothing is said to be filled or free`, r.status === "working" && !r.recorded && r.sent === "yes" && r.retry !== null && log.gets === 0 && owesReports(), show(r));
    const later: FillReport[] = [];
    const out = await sendOwedReports({ reportFill: async (_id, body) => (later.push(body), order("filled")) });
    check("…the next look sends the same report, trade and all", tries > 1 && same(later, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]) && out.answered === 1 && out.orders[0].status === "filled" && !owesReports(), show([later, out]));
  }
  for (const [code, status] of [
    ["CLAIM_MISMATCH", 409],
    ["INVALID_FILL_REF", 400],
    ["INVALID_BODY", 400],
  ] as const) {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy(code, status, `the server said ${code}`)] });
    await slide({ api, trade: fakeTrade([done(SIG)]).trade });
    check(`a report refused with ${code} has been answered: sent once, owed no more`, log.reports.length === 1 && log.gets === 1 && !owesReports(), show(log.seq));
  }
  {
    // While its own slide is between two tries, nobody else sends it.
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer(), noAnswer(), order("filled")] });
    let byALook = 0;
    const look = async () => {
      const before = log.reports.length;
      await sendOwedReports(api);
      byALook += log.reports.length - before;
    };
    const r = await slide({ api, trade: fakeTrade([done(SIG)]).trade, wait: look });
    check("a report its slide is still sending is not sent by the next look as well", byALook === 0 && log.reports.length === 3 && r.status === "filled", show([byALook, log.seq]));
  }
  {
    // Every try hangs to its limit. The slide hands back what it knows in
    // about the time of one, not of four.
    const h = harness();
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()], onReport: () => (h.clock.at += 35_000) });
    const r = await slide({ api, trade: fakeTrade([done(SIG)]).trade, wait: h.wait, now: h.now });
    check("a report that hangs is not sent four times over while its owner waits", log.reports.length === 1 && r.status === "working" && !r.recorded && owesReports(), show([log.seq, r]));
  }
  {
    // Nobody answers it for hours. A screen looks every other second whether
    // it is due.
    const h = harness();
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const r = await slide({ api, trade: fakeTrade([done(SIG)]).trade, wait: h.wait, now: h.now });
    const sentAt: number[] = [];
    const deaf: Pick<FillApi, "reportFill"> = { reportFill: async () => (sentAt.push(h.clock.at - T0), take<SpotOrderView>(refusedBy("UNAUTHORIZED", 401, "Sign in to use orders."))) };
    const during = async (ms: number) => {
      const until = h.clock.at + ms;
      while (h.clock.at < until) {
        h.clock.at += 2_000;
        await sendOwedReports(deaf, h.now, false);
      }
    };
    await during(3_600_000);
    const gaps = sentAt.map((at, i) => at - (sentAt[i - 1] ?? 0));
    check("a report nobody answers is sent again after ten seconds, then twice as long each time, and at least every ten minutes", same(gaps.slice(0, 8), [10_000, 20_000, 40_000, 80_000, 160_000, 320_000, 600_000, 600_000]) && OWED_AGAIN_MS.first === 10_000 && OWED_AGAIN_MS.most === 600_000, show(gaps));
    check("…ten times in an hour, not hundreds", sentAt.length === 10, show(sentAt.length));
    const one = sentAt.length;
    await sendOwedReports(deaf, h.now);
    check("…and at once, whatever its pause, when a screen is opened or come back to", sentAt.length === one + 1 && owesReports());
    await during(OWED_FOR_MS - 3_600_000 - 700_000);
    check("…it is still owed while the server itself would look for the trade", owesReports());
    await during(1_400_000);
    const last = sentAt.length;
    check("…and given up after that", !owesReports() && r.status === "working", show([h.clock.at - T0, OWED_FOR_MS]));
    await during(1_200_000);
    check("…for good", sentAt.length === last);
  }
  {
    // Asked to wait longer than its own pause; then the clock is set back.
    const h = harness();
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [refusedBy("RATE_LIMITED", 429, "Wait.", { retryAfterMs: 90_000 })] });
    await slide({ api, trade: fakeTrade([done(SIG)]).trade, wait: h.wait, now: h.now });
    let sends = 0;
    const slow: Pick<FillApi, "reportFill"> = { reportFill: async () => ((sends += 1), take<SpotOrderView>(refusedBy("RATE_LIMITED", 429, "Wait.", { retryAfterMs: 90_000 }))) };
    h.clock.at += 89_999;
    await sendOwedReports(slow, h.now, false);
    check("a report the server asked to wait for is not sent before that", sends === 0);
    h.clock.at += 1;
    await sendOwedReports(slow, h.now, false);
    check("…and is right after", sends === 1);
    h.clock.at -= 3_600_000;
    await sendOwedReports(slow, h.now, false);
    check("…and a clock set back an hour does not keep it waiting for an hour", sends === 2, show(sends));
  }

  // ─────────────────────────── no slide on top of a trade the server was not told of ───────────────────────────
  for (const [name, answer, refusedToo] of [
    ["a trade went out", done(SIG), true],
    ["a trade may have gone out", new Error("lost"), true],
    ["nothing went out", { status: "refused", message: "Your wallet said no.", mayHaveSent: false }, false],
  ] as [string, Answer, boolean][]) {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const { trade, calls } = fakeTrade([answer, done(SIG)]);
    await slide({ api, trade });
    const begins = log.begins;
    const r = await runFill({ api, trade, orderId: "ord-1", asset: DOGE, wait: async () => undefined });
    if (refusedToo) {
      check(`${name} and the server could not be told: a second slide is refused before it is asked for`, r.status === "refused" && r.code === "UNTOLD" && r.message === SLIDE_CHECKING && log.begins === begins && calls.length === 1, show([r, log.seq]));
      const other = await runFill({ api, trade: fakeTrade([done(SIG)]).trade, orderId: "ord-2", asset: DOGE, wait: async () => undefined });
      check("…another order's is not", other.status !== "refused", show(other));
    } else check(`${name} and the server could not be told: a second slide is the server's to judge`, log.begins === begins + 1 && calls.length === 2, show([r, log.seq]));
  }
  for (const [name, heard, goesOn] of [
    ["not answered", noAnswer(), false],
    ["answered", order("triggered"), true],
    ["answered with its last word", MISMATCH, true],
  ] as [string, Step<SpotOrderView>, boolean][]) {
    // A screen's own send of it is on its way as the owner slides again.
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const { trade, calls } = fakeTrade([done(SIG), done(SIG)]);
    await slide({ api, trade });
    const begins = log.begins;
    let answerIt = () => {};
    let sends = 0;
    const slow: FillApi = {
      ...api,
      reportFill: () => {
        sends += 1;
        return sends > 1 ? Promise.resolve(order("filled")) : new Promise((resolve, reject) => (answerIt = () => (heard instanceof Error ? reject(heard) : resolve(heard))));
      },
    };
    void sendOwedReports(slow);
    const second = runFill({ api: slow, trade, orderId: "ord-1", asset: DOGE, wait: async () => undefined });
    await new Promise((resolve) => setTimeout(resolve, 5));
    check("a report that is on its way is waited for before a new slide is asked for", log.begins === begins && sends === 1, show([log.begins, sends]));
    answerIt();
    const r = await second;
    check(`…and ${name}: ${goesOn ? "the slide goes on" : "nothing is traded"}`, goesOn ? log.begins === begins + 1 && calls.length === 2 : r.status === "refused" && r.code === "UNTOLD" && log.begins === begins && calls.length === 1, show([r, log.begins, calls.length]));
  }
  {
    // The screen's own "send it again" is between two tries as the owner slides again.
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [noAnswer()] });
    const { trade, calls } = fakeTrade([done(SIG), done(SIG)]);
    let slidAgain: Promise<FillResult> | null = null;
    let pauses = 0;
    const h = harness();
    const wait = async (ms: number) => {
      h.waits.push(ms);
      // The first pause of the second round of tries.
      if (h.waits.length === REPORT_RETRY_WAITS_MS.length + 1) {
        pauses += 1;
        slidAgain = runFill({ api, trade, orderId: "ord-1", asset: DOGE, wait: async () => undefined });
        await slidAgain;
      }
    };
    const r = await slide({ api, trade, wait, now: h.now });
    if (r.status === "working" && r.retry) await r.retry();
    const second = slidAgain ? await (slidAgain as Promise<FillResult>) : null;
    check("…nor while the screen is sending it again itself", pauses === 1 && second?.status === "refused" && second.code === "UNTOLD" && calls.length === 1 && log.begins === 1, show([pauses, second, calls.length]));
  }

  // ─────────────────────────── whose trade it is ───────────────────────────
  //
  // The phone page's engine makes one trade a side at a time: whoever comes
  // while one is running is given that one's answer. Here the owner is still
  // selling by hand when they slide on their stop.
  {
    let landed: (o: TradeLikeOutcome) => void = () => {};
    let running: Promise<TradeLikeOutcome> | null = null;
    let sales = 0;
    const engine: TradeLike = {
      buy: async () => done(SIG, { side: "buy" }),
      sell: (_sizing, opts) =>
        (running ??= (async () => {
          if (!opts.mayStillSign()) return { status: "refused", message: "Too late to sign.", mayHaveSent: false } as const;
          sales += 1;
          return new Promise<TradeLikeOutcome>((resolve) => (landed = resolve));
        })().finally(() => (running = null))),
      asksBeforeSigning: true,
      wallet: WALLET,
    };
    const byHand = engine.sell({ usd: 5 }, { slippagePct: 20, mayStillSign: () => true, onSent: () => undefined });
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const sliding = slide({ api, trade: engine });
    await new Promise((resolve) => setTimeout(resolve, 5));
    landed(done(SIG, { usd: 5 }));
    const [first, r] = await Promise.all([byHand, sliding]);
    check(
      "a slide that is given the answer to a sale its owner was making by hand: that sale's name is not passed on as the order's, nor what it sold",
      sales === 1 && first.status === "done" && same(log.reports, [{ claimId: CLAIM, outcome: "sent" }]) && r.status === "working" && r.sent === "unknown" && r.done === null && r.message === "Selling…",
      show([log.reports, r])
    );
    const own = fakeApi({ begin: begun(SELL_ALL), reports: [order("filled")] });
    const next = slide({ api: own.api, trade: engine });
    await new Promise((resolve) => setTimeout(resolve, 5));
    landed(done(SIG));
    const s = await next;
    check("…and with none running, the slide's own sale is", sales === 2 && s.status === "filled" && s.done?.id === SIG && same(own.log.reports, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]), show([own.log.reports, s]));
  }
  for (const [name, answer, detail] of [
    ["done", done(SIG), undefined],
    ["pending", { status: "pending", message: "Sent." }, "Sent."],
    ["refused, may have sent, with a trade's id", { status: "refused", message: "Timed out.", mayHaveSent: true, txId: SIG }, "Timed out."],
    ["refused, nothing sent, with a trade's id", { status: "refused", message: "Timed out.", mayHaveSent: false, txId: SIG }, "Timed out."],
  ] as [string, TradeLikeOutcome, string | undefined][]) {
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filling")] });
    const r = await slide({ api, trade: fakeTrade([() => answer]).trade });
    check(`an engine that never asked, and says ${name}: the server is told no name, and looks for itself`, same(log.reports, [{ claimId: CLAIM, outcome: "sent", ...(detail ? { detail } : {}) }]) && r.status === "working" && r.sent === "unknown" && r.done === null, show([log.reports, r]));
  }
  {
    // One that names the trade here has made it for this slide, whatever it asked.
    const { api, log } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filled")] });
    const r = await slide({ api, trade: fakeTrade([(opts) => (opts.onSent(SIG), done(SIG))]).trade });
    check("an engine that never asked and named the trade itself: it is this slide's", r.status === "filled" && r.done?.id === SIG && log.reports.every((b) => b.txId === SIG), show([log.reports, r]));
  }
  {
    // A stock's price is one call and its buy another: each asks for itself.
    const { api, log } = fakeApi({ begin: begun(BUY), reports: [order("filling")] });
    const r = await slide({ api, trade: fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, () => done(SIG, { side: "buy", usd: 100 })]).trade });
    const a = r.status === "confirm" ? await r.confirm() : null;
    check("an engine that asked when it priced a stock, and not when it bought: no name", a?.status === "working" && a.sent === "unknown" && same(log.reports, [{ claimId: CLAIM, outcome: "sent" }]), show([log.reports, a]));
  }

  // ─────────────────────────── an engine that does not answer ───────────────────────────
  {
    // A claim that ends in a twentieth of a second: the pause is a real one.
    const short = (plan: FillPlan, ms: number): BegunFill => ({ ...begun(plan), claimExpiresAt: new Date(T0 + ms).toISOString() });
    const h = harness();
    const { api, log } = fakeApi({ begin: [short(SELL_ALL, 50), begun(SELL_ALL)], reports: [order("filled")] });
    let answer: (o: TradeLikeOutcome) => void = () => {};
    let calls = 0;
    const trade: TradeLike = {
      buy: async () => done(SIG),
      sell: (_sizing, opts) => {
        calls += 1;
        opts.mayStillSign();
        return new Promise((resolve) => (answer = resolve));
      },
      asksBeforeSigning: true,
      wallet: WALLET,
    };
    const r = await slide({ api, trade, wait: h.wait, now: h.now });
    check("an engine that does not answer: once the server has stopped waiting, so does the screen", r.status === "working" && r.sent === "unknown" && !r.recorded && r.retry === null && /hasn't answered/.test(r.message) && r.order.status === "filling", show(r));
    check("…and nothing is reported on a guess", log.reports.length === 0 && !owesReports(), show(log.reports));
    const again = await runFill({ api, trade, orderId: "ord-1", asset: DOGE, wait: h.wait, now: h.now });
    check("…another slide on it is refused while the wallet may still be asking, and that is what is said", again.status === "refused" && again.code === "UNANSWERED" && /^Your wallet is still asking about your last slide/.test(again.message) && log.begins === 1 && calls === 1, show([again, log.begins]));
    answer(done(SIG));
    await new Promise((resolve) => setTimeout(resolve, 5));
    check("…what it says when it does answer is reported, trade and all", same(log.reports, [{ claimId: CLAIM, outcome: "sent", txId: SIG }]) && !owesReports(), show(log.reports));
    void runFill({ api, trade, orderId: "ord-1", asset: DOGE, wait: h.wait, now: h.now });
    await new Promise((resolve) => setTimeout(resolve, 5));
    check("…and then the order can be slid on again", log.begins === 2 && calls === 2, show([log.begins, calls]));
    answer({ status: "refused", message: "No.", mayHaveSent: false });
    await new Promise((resolve) => setTimeout(resolve, 5));

    // A stock's total that comes when the server has stopped waiting.
    const late = fakeApi({ begin: short(BUY, 50), reports: [order("triggered")] });
    let price: (o: TradeLikeOutcome) => void = () => {};
    let bought = 0;
    let asked = 0;
    const stock: TradeLike = {
      buy: (_usd, opts) => {
        if (opts.confirmTotalMicro !== undefined) bought += 1;
        return new Promise((resolve) => (price = resolve));
      },
      sell: async () => done(SIG),
      asksBeforeSigning: true,
      wallet: WALLET,
    };
    const t = await slide({ api: late.api, trade: stock, wait: h.wait, now: h.now, confirmTotal: () => ((asked += 1), true) });
    price({ status: "priced", totalMicro: 100_700_000n });
    await new Promise((resolve) => setTimeout(resolve, 5));
    check("a total that comes after that is put to nobody, buys nothing, and the order is let go", t.status === "working" && asked === 0 && bought === 0 && same(late.log.reports.map((b) => b.outcome), ["nothing-sent"]), show([t.status, asked, bought, late.log.reports]));

    // The owner is asked to confirm a total, and never answers.
    const silent = fakeApi({ begin: short(BUY, CONFIRM_MARGIN_MS + 50), reports: [order("triggered")] });
    let says: (yes: boolean) => void = () => {};
    const sheet = fakeTrade([{ status: "priced", totalMicro: 100_700_000n }, done(SIG, { side: "buy", usd: 100 })]);
    const s = await slide({ api: silent.api, trade: sheet.trade, wait: h.wait, now: h.now, confirmTotal: () => new Promise((resolve) => (says = resolve)) });
    check("a total its owner never answers: let go at the last moment it could have been bought, and said", s.status === "ready-again" && /took too long/.test(s.message ?? "") && same(silent.log.reports, [{ claimId: CLAIM, outcome: "nothing-sent", detail: "the total was not confirmed in time" }]), show([s, silent.log.reports]));
    says(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
    check("…and a yes after that buys nothing", sheet.calls.length === 1 && silent.log.reports.length === 1, show(sheet.calls));
  }
  {
    await oweNothing();
    let told = 0;
    const off = subscribeOwed(() => (told += 1));
    const { api } = fakeApi({ begin: begun(SELL_ALL), reports: [order("filled")] });
    await slide({ api, trade: fakeTrade([done(SIG)]).trade });
    const during = told;
    off();
    await slide({ api, trade: fakeTrade([done(SIG)]).trade });
    check("a screen is told when something is owed and when it no longer is", during === 2 && told === during, show([during, told]));
  }

  // ─────────────────────────── THE RULE: never "nothing sent" of a trade that may have gone out ───────────────────────────
  //
  // Every answer an engine can give, given to the slide or to the buy at a
  // confirmed total; every way the slide can have been answered; every answer
  // a report can get; then ten minutes of looks and another slide. Whatever
  // happens, of a trade that may have gone out the server only ever hears
  // "sent", and of one that certainly did not it never does.
  {
    const mayHaveGone: [string, Answer][] = [
      ["done", done(SIG)],
      ["done, no id", done("")],
      ["done, an id of another kind", done("order-4471")],
      ["pending", { status: "pending", message: "Sent." }],
      ["refused, may have sent", { status: "refused", message: "Your trade may have gone through.", mayHaveSent: true }],
      ["refused, may have sent, denied", { status: "refused", message: "Nothing was traded; try again.", mayHaveSent: true }],
      ["refused, and not said whether anything went out", { status: "refused", message: "Nothing was traded; try again." } as unknown as TradeLikeOutcome],
      ["refused, nothing sent, with the trade's id", { status: "refused", message: "Nothing was traded; try again.", mayHaveSent: false, txId: SIG }],
      ["threw", new Error("Nothing was traded.")],
      ["no answer at all", "junk"],
      ["an answer it does not know", { status: "queued" } as unknown as TradeLikeOutcome],
      ["done, with nothing in it", { status: "done" } as unknown as TradeLikeOutcome],
    ];
    const certainlyNot: [string, Answer][] = [
      ["refused", { status: "refused", message: "You don't hold any DOGE in this wallet.", mayHaveSent: false }],
      ["refused, not sent", { status: "refused", message: "Your wallet said no.", mayHaveSent: false }],
      ["handled", { status: "handled" }],
    ];
    const reportAnswers: [string, Step<SpotOrderView>[]][] = [
      ...(["open", "triggered", "filling", "filled", "failed", "cancelled", "expired"] as const).map((s): [string, Step<SpotOrderView>[]] => [s, [order(s)]]),
      ["no answer", [noAnswer()]],
      ["no answer, then filling", [noAnswer(), noAnswer(), noAnswer(), noAnswer(), noAnswer(), order("filling")]],
      ["signed out", [refusedBy("UNAUTHORIZED", 401, "Sign in.")]],
      ["stopped on the way", [refusedBy("INTERNAL", 403, "No.")]],
      ["asked to wait", [refusedBy("RATE_LIMITED", 429, "Wait.", { retryAfterMs: 60_000 })]],
      ["paused", [refusedBy("ORDERS_DISABLED", 503, "Paused.")]],
      ["not the slide it holds", [MISMATCH]],
    ];
    const begins: [string, Step<BegunFill>[]][] = [
      ["at once", [begun(BUY)]],
      ["at the third ask", [noAnswer(), noAnswer(), begun(BUY)]],
    ];
    const gets: (Step<SpotOrderView> | null)[] = [order("triggered"), order("filled"), noAnswer(), null];
    let cases = 0;
    const lied: string[] = [];
    const twice: string[] = [];
    for (const [went, answers] of [
      [true, mayHaveGone],
      [false, certainlyNot],
    ] as const) {
      for (const [engineSays, answer] of answers) {
        for (const atTotal of [false, true]) {
          for (const [begunHow, begin] of begins) {
            for (const [serverSays, reports] of reportAnswers) {
              for (const get of gets) {
                cases += 1;
                const name = `${engineSays}${atTotal ? " (at the total)" : ""}, begun ${begunHow}, then ${serverSays}`;
                const h = harness();
                const { api, log } = fakeApi({ begin, reports, get });
                const { trade, calls } = fakeTrade(atTotal ? [{ status: "priced", totalMicro: 100_700_000n }, answer] : [answer]);
                const r = await slide({ api, trade, wait: h.wait, now: h.now });
                if (r.status === "confirm") await r.confirm();
                for (let i = 0; i < 6; i += 1) {
                  h.clock.at += 100_000;
                  await sendOwedReports(api, h.now);
                }
                // The owner slides once more: what is owed goes first.
                await runFill({ api: { ...api, beginFill: async () => take<BegunFill>(refusedBy("FILL_IN_PROGRESS", 409, "This order is being filled right now.")) }, trade, orderId: "ord-1", asset: DOGE, wait: h.wait, now: h.now });
                if (log.reports.length === 0 || log.reports.some((b) => b.outcome !== (went ? "sent" : "nothing-sent"))) lied.push(name);
                if (calls.length !== (atTotal ? 2 : 1)) twice.push(name);
              }
            }
          }
        }
      }
    }
    check(`whatever happens, a trade that may have gone out is never reported as "nothing sent", nor one that did not as sent (${cases} cases)`, lied.length === 0, `${lied.length} wrong, the first: ${lied[0]}`);
    check(`…and the engine is never called again`, twice.length === 0, `${twice.length} wrong, the first: ${twice[0]}`);
  }

  // ─────────────────────────── what was said, in all of it ───────────────────────────
  {
    const all = [...heard].flatMap(([how, said]) => [...said].map((m) => ({ how, m })));
    const doubted = all.filter(({ m }) => DOUBT.test(m));
    check(`no slide ends with a doubt, or sends its owner to look (${all.length} sentences, ${heard.size} endings)`, doubted.length === 0, show(doubted));
    check("(the rule itself knows a doubt when it reads one)", ["The trade may have gone through. Sigma is checking.", "Check your position before sliding again.", "a fill of your stop loss couldn't be confirmed", "this order may or may not be placed", "Sigma couldn't match that trade"].every((m) => DOUBT.test(m)));
    const under = all.filter(({ how }) => how.startsWith("working") && !how.includes("sent no"));
    check("a trade that is out, or may be, is Buying… or Selling… and nothing else", under.length >= 4 && under.every(({ m }) => m === "Buying…" || m === "Selling…" || m === "Your wallet hasn't answered yet."), show(under));
    for (const ending of ["working, sent yes", "working, sent yes, not recorded", "working, sent unknown", "working, sent unknown, not recorded", "working, sent no", "working, sent no, not recorded", "ready-again", "refused", "closed"]) check(`(met: ${ending})`, heard.has(ending), show([...heard.keys()]));
  }

  finished = true;
  console.log(`fillFlow: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

void main().catch((e) => {
  finished = true;
  console.error(`FAIL the check itself threw: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  process.exit(1);
});
