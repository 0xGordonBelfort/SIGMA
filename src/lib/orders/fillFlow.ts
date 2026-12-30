// Spot orders: the one slide that fills a ready order, from the browser's
// side. Client-safe and engine-agnostic: no React, no request of its own, no
// knowledge of which chain or wallet trades. It is handed the orders routes
// (`api`) and the page's own trade engine (`trade`) and walks one fill from
// the slide to what the SERVER says became of it. fillFlow.check.ts drives
// every branch below with a fake of each.
//
// ── THE ONE RULE ──
// The browser never decides that an order filled. An engine saying "done" is
// the browser's knowledge of a TRADE; whether the ORDER is filled is the
// server's, from proof it found itself (service.ts `settle`). So every result
// here carries the order as the server last sent it, and a screen reads
// "filled" from `status: "filled"` (which is only ever built from the server's
// own `order.status`), never from `done`.
//
// ── THE WALK ──
//   1. `api.beginFill`. The server reads the price again and makes this slide
//      the ONE fill in flight. A refusal ends it here: nothing is traded. So
//      does an order that is for another token than the page's engine trades.
//   2. The engine is called ONCE, exactly as the plan says: `buy(usd)` or
//      `sell(sizing)`, with the order's own slippage. (A stock's first answer
//      is its all-in total, which sends nothing; the buy at that total is the
//      one trade.)
//   3. What the engine answered is REPORTED, whatever it was and even when it
//      threw:
//        done                      "sent", with the trade's id when it is one
//        pending                   "sent", no id (the server looks for it)
//        refused, and the engine   "nothing-sent", with its sentence
//        says nothing went out
//        refused otherwise         "sent", with the trade's id if it has one
//        handled                   "nothing-sent" (sign-in, funding, connect)
//        the engine threw, or      "sent", no id: it cannot be said that
//        answered something else   nothing went out, so the server looks
//      NEVER "nothing-sent" ON A GUESS: an order let go while its trade is on
//      the way could be slid twice. So a refusal counts as "something may have
//      gone out" until the engine itself says that nothing did
//      (`mayHaveSent: false`).
//
// ── HOW OLD A SLIDE MAY BE ──
// A slide is the owner's word about NOW. Its request can die in a pocket and
// its answer can be read when the phone wakes, minutes or hours later, when
// the price is somewhere else. So a slide is asked for again only for
// BEGIN_ASK_FOR_MS, and the engine is never called for one older than
// SLIDE_GOOD_FOR_MS: the server is told that nothing was sent, and the owner
// slides again if they still want to.
//
// AND THE ENGINE ASKS ONCE MORE BEFORE IT SIGNS (`mayStillSign`). It reads the
// chain first, and may put a question of its own to the owner. A phone can fall
// asleep in the middle of that, and by the time it goes on the server may have
// let the slide go and its owner have slid again elsewhere: a trade made then
// is a second trade. So it is the LAST thing asked, with the blockhash or the
// deadline already set: from then on that is what ends a trade nobody confirms.
// (Read after the question, it is a fresh one, however long ago the slide was.)
//
// ── A TRADE IS NAMED AS SOON AS IT HAS A NAME ──
// The engine says a trade's signature or hash as soon as the network has been
// handed it (`onSent`), and the server is told there and then. So the server
// looks for that trade and no other, whatever becomes of this page: closed,
// asleep or offline while it was waiting. A trade that was named has gone out,
// and nothing the engine says after it is taken as "nothing was sent".
//
// AND ONLY THIS SLIDE'S OWN TRADE IS NAMED. An engine can run one trade a side
// at a time and give whoever comes meanwhile the answer to that one (the phone
// page's does: the owner is still buying by hand when they slide). Its name on
// this slide's report would fill the order with a trade of any size. So what an
// engine says of a trade is taken for this slide's only where it asked, in this
// call, whether it may sign, or named the trade here itself. Of any other the
// server is told no name: it looks for the slide's own trade, by its own rules.
//
// ── A SLIDE NOBODY ANSWERED IS TAKEN BACK ──
// The browser makes each slide's token, and asks again with the same one:
// "no answer" is not "not received", and the server may have made the slide
// when only its answer was lost. If no answer comes at all, the server may be
// holding the order for a slide that will never trade. Nothing was handed to
// the engine, so that is certain, and it is said: "nothing-sent", for that
// token. The order is ready again as soon as that gets through, and the
// owner's next slide is a new one, on a price the server has just read.
//
// ── WHAT IS OWED ──
// A report is written down (in this page and in the tab's own storage) before
// it is first sent, and stays until the server has answered it. So a report
// that got no answer is not lost with the page that made it: any screen of
// orders sends what is owed (`sendOwedReports`), however late, and so does
// the next slide on that order before it asks for itself. A late report that
// names a trade can still fill its order (service.ts reportFill). And while the
// server could not be told that a trade went out, or may have, no other slide
// is made on that order from here.
//
// ── AN ENGINE THAT DOES NOT ANSWER ──
// Nothing here times the engine out. A trade that is still being signed when
// a clock runs down may yet go out, and reporting before the engine has
// answered is the guess step 3 forbids. A slide the browser never reports is
// the server's to settle (design §7: after the claim's time it looks for the
// trade itself). So at the end of that time the SCREEN is answered, with what
// is known; what the engine says later is still reported; and until it has
// said it, this page makes no other slide on that order, because its wallet
// may still be asking.

import { LATE_ASK_MS, OrdersError, newOrderKey, type FillReport } from "./client";
import { FILL_CLAIM_TTL_MS, PRIOR_SLIDE_SEARCH_MS } from "./constants";
import { SLIDE_CHECKING } from "./copy";
import { makeFillRef } from "./fill";
import type { BegunFill } from "./service";
import { ORDER_SIDE, type FillSizing, type OrderAsset, type SpotOrderView } from "./types";

// ─────────────────────────── the engine's shape ───────────────────────────

/** A trade that happened. The phone page's own `TradeDone`, field for field. */
export interface TradeLikeDone {
  side: "buy" | "sell";
  /** Dollars, as the order was sized. */
  usd: number;
  /** The signature, hash or order id. */
  id: string;
  diamonds: number | null;
}

/** The phone page's `TradeOutcome`, and one answer more: "priced". */
export type TradeLikeOutcome =
  | { status: "done"; done: TradeLikeDone }
  /** From an engine that shows a stock's all-in total first and wants a yes to it.
   *  Nothing is locked. (The phone's does not: its one slide buys what was typed.) */
  | { status: "priced"; totalMicro: bigint }
  /** Sent, and not filled yet (a stock order still working). */
  | { status: "pending"; message: string }
  | {
      status: "refused";
      message: string;
      /** Can anything have gone out by then? FALSE IS A PROMISE that nothing
       *  did: it was refused before anything was signed, or declined in the
       *  wallet. The order is offered for another slide on that word. An
       *  engine that cannot tell says true (a send that failed, a confirmation
       *  that timed out, a signed order whose answer was lost), and anything
       *  but false is taken as true. */
      mayHaveSent: boolean;
      /** The trade's own signature or hash, where the engine holds it (a
       *  confirmation that timed out knows what it was waiting for). Left out
       *  where there are several, or it may not be the trade's. */
      txId?: string;
    }
  /** The slide did something else first: sign-in, funding, a wallet connect. */
  | { status: "handled" };

/** What an order tells the engine with its trade. */
export interface TradeOpts {
  /** Percent, for the engine's own slippage guard. */
  slippagePct: number;
  /** MAY IT STILL SIGN? The last thing asked before the wallet is: once
   *  everything that will be signed is set, THE BLOCKHASH OR THE DEADLINE
   *  INCLUDED, and once more for each signature. A page can stand still in any
   *  read (a phone that is locked), and one made after this question would put
   *  a deadline of now on a slide of an hour ago. On false it signs nothing, and
   *  answers "refused" with `mayHaveSent: false`. A trade it never asked about
   *  is not taken for this slide's. */
  mayStillSign: () => boolean;
  /** To be called with the trade's own signature or hash as soon as the network
   *  has been handed it (or may have been), before it is waited for. (Where a second
   *  one may be out for the same slide, `SentTx.another` in evmTradeCore.ts, only once
   *  it is known which of them went through.) */
  onSent: (txId: string) => void;
}

/**
 * The trade engine's shape: the phone page's own (usePhoneTrade.ts `PhoneTrade`
 * / `TradeOutcome`), and what an order needs of one besides. Not imported: the
 * phone's folder belongs to its own session. fillFlow.check.ts holds the two
 * together, and the compiler does: `buy` and `sell` are written as properties
 * and not as methods, so that an engine which cannot take every size and heed
 * every option here is no `TradeLike`.
 */
export interface TradeLike {
  /** `usd`: ALL that the buy takes. A stock's has Sigma's fee in it (useStockBuy.ts
   *  `amountIsTotal`): put on top, it would ask for more than the order says, and than
   *  its owner's balance was found to have. */
  buy: (usd: number, opts: TradeOpts & { confirmTotalMicro?: bigint }) => Promise<TradeLikeOutcome>;
  /** `tokens`: so many whole tokens, what one buy brought in. The engine reads
   *  what is held AS IT TRADES and sells that many of them, or all there is
   *  (fill.ts `tokensToSell`). */
  sell: (sizing: FillSizing, opts: TradeOpts) => Promise<TradeLikeOutcome>;
  /** The engine's own promise that it asks `mayStillSign`, as said there. One
   *  that does not say so is handed no order: a trade it signed minutes after
   *  the slide could be the order's second. */
  asksBeforeSigning: true;
  /** The address it signs with, null while there is none. A slide from one that
   *  is not on the account's record is refused before anything is traded. */
  wallet: string | null;
  /** A walk-through that sends nothing and answers as if it had (the phone
   *  page's practice run). It can prove no order, so it is never handed one:
   *  the flow ends before anything is claimed. */
  practice?: boolean;
}

// ─────────────────────────── the routes it needs ───────────────────────────

export interface FillApi {
  /** `claimId` is this slide's own token, made here and sent again with every
   *  retry: the same token is the same slide. `wallet`: the engine's own. */
  beginFill(orderId: string, claimId: string, wallet: string | null): Promise<BegunFill>;
  reportFill(orderId: string, report: FillReport): Promise<SpotOrderView>;
  /** The order as the server has it now. Asked once, and only when a report
   *  was refused, to learn what became of the order instead of assuming. */
  getOrder?(orderId: string): Promise<SpotOrderView>;
}

// ─────────────────────────── what a screen gets ───────────────────────────

/** What the BROWSER knows of the trade. Never proof of a fill. */
export type TradeSent = "yes" | "no" | "unknown";

export type FillResult =
  /** The server has proof of the trade: `order.status` is "filled". The only
   *  result that means the order filled. `done` is what the engine said of
   *  the trade, when it said it. */
  | { status: "filled"; order: SpotOrderView; done: TradeLikeDone | null }
  /**
   * The server holds this slide and has not proved a trade yet. The caller
   * keeps asking (the check route) until the order moves.
   *   message   "Buying…" or "Selling…": the control goes on saying so until
   *             the order moves. Only two things are said instead: that
   *             nothing was traded (the order is then back in a moment), and
   *             that the wallet has not answered yet.
   *   recorded  false: the report itself did not get through. `order` is then
   *             the last the server sent (still being filled).
   *   retry     send the same report again now; null when sending it again
   *             could change nothing. It need not be called: what is owed is
   *             sent by itself with a screen's next look (`sendOwedReports`).
   */
  | {
      status: "working";
      order: SpotOrderView;
      sent: TradeSent;
      recorded: boolean;
      message: string;
      done: TradeLikeDone | null;
      retry: (() => Promise<FillResult>) | null;
    }
  /**
   * The slide was let go and the order is live again: ready (`triggered`), or
   * back to waiting (`open`) when the price went back meanwhile. `message` is
   * the engine's own sentence where nothing was sent; null where there is
   * nothing to say (the engine opened sign-in or funding, or the owner chose
   * not to confirm a total).
   */
  | { status: "ready-again"; order: SpotOrderView; sent: TradeSent; message: string | null; done: TradeLikeDone | null }
  /**
   * A stock's all-in total, to be shown before it is spent. Nothing has been
   * bought. The claim is held meanwhile: until `claimExpiresAt`
   * (FILL_CLAIM_TTL_MS after the slide was accepted), after which the server
   * stops waiting and looks for a trade itself. So one of the two is called,
   * once:
   *   confirm()  buys at exactly this total, reports, and resolves with what
   *              became of the order. Past the last moment a buy could still
   *              be proved inside the claim it buys nothing and lets go. (The
   *              claim is counted from when the slide was first asked for, not
   *              from when its answer got here.)
   *              `fresh` is the engine as it is NOW, where the screen's own
   *              has been rebuilt since the slide.
   *   abandon()  reports that nothing was sent; the order is ready again.
   * Whichever is called first is the answer; the other then returns the same.
   */
  | {
      status: "confirm";
      order: SpotOrderView;
      usd: number;
      totalMicro: bigint;
      claimExpiresAt: string;
      confirm: (fresh?: TradeLike) => Promise<FillResult>;
      abandon: () => Promise<FillResult>;
    }
  /** The slide was not accepted, or the order is not for this page's token
   *  (`code` "OTHER_ASSET"), or its engine cannot fill one ("PRACTICE",
   *  "NO_ENGINE"), or what became of the last slide on it is not known yet
   *  ("UNTOLD", "UNANSWERED"). NOTHING was traded on this slide and the engine
   *  was never called for it. `message` is the sentence to show. */
  | { status: "refused"; code: string; message: string; priceUsd?: number }
  /** The order ended some other way while this slide was out (cancelled from
   *  another device, its end date, or given up on as unproved). */
  | { status: "closed"; order: SpotOrderView; sent: TradeSent; message: string };

export interface RunFillArgs {
  api: FillApi;
  trade: TradeLike;
  orderId: string;
  /** The token the page's engine trades. An order for any other is not handed
   *  to it: a plan names a side and a size, and an engine would sell whatever
   *  its own page is showing. */
  asset: OrderAsset;
  /**
   * A stock's all-in total, asked of the owner INSIDE the flow: resolve true
   * to buy at that total, false to let the order go. Without it the flow
   * returns a "confirm" result and the screen calls its `confirm()` or
   * `abandon()`. Either way the claim is held only until `claimExpiresAt`.
   */
  confirmTotal?: (ask: { totalMicro: bigint; usd: number; claimExpiresAt: string }) => Promise<boolean> | boolean;
  /** For the self-check: the pauses, and the clock. */
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

// ─────────────────────────── the figures ───────────────────────────

/** The pauses before a slide that got no answer is asked for again. */
export const BEGIN_RESEND_WAITS_MS: readonly number[] = [600, 1_800];
/** A slide older than this is not asked for again. */
export const BEGIN_ASK_FOR_MS = 30_000;
/** And for one older than this the engine is never called. */
export const SLIDE_GOOD_FOR_MS = 45_000;
/** How long after the slide the engine may still sign: it reads the chain
 *  first, and may have something of its own to ask the owner. Signed at the
 *  last moment, the trade has landed (or no longer can) while the server is
 *  still waiting for this slide. A yes to a stock's total comes later in the
 *  claim, and leaves less of it: that buy is signed within SLIDE_GOOD_FOR_MS
 *  of the yes. */
export const SIGN_WITHIN_MS = 120_000;
/** The pauses before a report that got no answer is sent again. */
export const REPORT_RETRY_WAITS_MS: readonly number[] = [500, 1_500, 4_000];
/** The longest one of those pauses is stretched to when the server asks for more. */
const REPORT_MAX_WAIT_MS = 8_000;
/** How long a slide goes on sending its report before it hands back what it
 *  knows. The report stays owed, and is sent again by the screens. */
const REPORT_TRY_FOR_MS = 20_000;
/** The pause before a screen sends an owed report again: it doubles from the
 *  first to the most while there is no answer. */
export const OWED_AGAIN_MS = { first: 10_000, most: 10 * 60_000 } as const;
/** How long a report nobody answers is owed: as long as the server itself
 *  would still look for the trade. */
export const OWED_FOR_MS = PRIOR_SLIDE_SEARCH_MS;
/** A total is not bought once less than this of the claim is left: the buy
 *  must go out, land and be found before the server stops waiting for it. */
export const CONFIRM_MARGIN_MS = 60_000;

// ─────────────────────────── the sentences ───────────────────────────
//
// THE OWNER READS WHAT IS CERTAIN, AND NOTHING ELSE (the founder's rule,
// 2026-12-24). A trade ends as made or not made. While that is being found out
// the answer is "Buying…" or "Selling…", and finding out is the server's work.
// So no sentence here says that a trade may have happened, says that Sigma
// could not tell, or sends the owner to look for themselves. What the browser
// does not know is in the result's `sent`: that is for the code, not the
// screen.

const SAID = {
  practice: "This is a practice run, so it can't fill a real order.",
  notBegun: "Sigma didn't answer, so nothing was traded. Slide again in a moment.",
  slideTooLate: "That took too long, so nothing was traded. Slide again when you're ready.",
  nothingYetOnHold: "Nothing was traded. Your order will be back in a moment.",
  noWord: "Your wallet hasn't answered yet.",
  unanswered: "Your wallet is still asking about your last slide, so nothing was traded now. Answer it there, or reload this page.",
  nothingTraded: "Nothing was traded.",
  readyAgain: "This order wasn't filled. It's ready again.",
  waitingAgain: "This order wasn't filled. It's waiting for its price again.",
  closedNothing: "This order is closed. Nothing was traded.",
  closed: "This order is closed.",
  tooLate: "That took too long, so nothing was bought. Slide again when you're ready.",
  totalChanged: "The total changed, so nothing was bought. Slide again to see the new one.",
  walletChanged: "Your wallet changed, so nothing was bought. Slide again when you're ready.",
  unreadablePlan: "This order couldn't be read, so nothing was traded.",
  noEngine: "This order can't be filled from here. Nothing was traded.",
} as const;

const otherAsset = (label: string) => `This order is for ${label}. Open ${label} to fill it.`;

/** While a trade is being made, or looked for. */
const underWay = (order: SpotOrderView) => (ORDER_SIDE[order.kind] === "buy" ? "Buying…" : "Selling…");

// ─────────────────────────── what this page owes the server ───────────────────────────

/** What the server said to one report: the order as it has it; its last word
 *  against the report; or nothing that ends it. */
type Reported = { got: "order"; order: SpotOrderView } | { got: "refusal"; error: OrdersError } | { got: "nothing"; error: OrdersError };

/** One report, until the server has answered it. */
interface Owed {
  orderId: string;
  report: FillReport;
  /** When it was first owed. */
  since: number;
  /** When one of its slide's own asks last went unanswered. A late copy of
   *  that ask may still reach the server, so the report is said again until it
   *  no longer can (LATE_ASK_MS), whatever is answered. Null: the first answer
   *  ends it. */
  unheardAt: number | null;
  /** When it was last sent; how long a pause the server then asked for; and
   *  how many times in a row a screen has sent it and got no answer. */
  sentAt: number;
  asked: number;
  misses: number;
  /** Its own slide is still sending it, so no screen does meanwhile. */
  busy: boolean;
  /** One send at a time, shared by whoever asks. */
  sending: Promise<Reported> | null;
  /** What ended it, for whoever still holds this. */
  answer: Reported | null;
}

/** Kept per tab, and only until answered. Under the app's own prefix, which
 *  signing out sweeps (src/lib/clearUserLocalState.ts). */
const OWED_KEY = "sigma:orders:reports";
/** Null until the tab's storage has been read. */
let owedReports: Owed[] | null = null;
const owedWatchers = new Set<() => void>();

/** The tab's own storage, or null where it is blocked or there is none. */
function tabStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : (window.sessionStorage ?? null);
  } catch {
    return null;
  }
}

const newOwed = (orderId: string, report: FillReport, since: number, unheardAt: number | null): Owed => ({
  orderId,
  report,
  since,
  unheardAt,
  sentAt: 0,
  asked: 0,
  misses: 0,
  busy: false,
  sending: null,
  answer: null,
});

/** Have `ms` passed since `from`? A moment that lies ahead was noted before the
 *  device's clock was set back, and nothing is waited for on its account. */
const passed = (from: number, ms: number, at: number) => at < from || at - from >= ms;

/** The pause before a screen sends this one again. */
const pauseOf = (o: Owed) => Math.max(o.asked, Math.min(OWED_AGAIN_MS.most, OWED_AGAIN_MS.first * 2 ** o.misses));

/** A kept report, checked: anything else in the tab's storage is left out. */
function soundOwed(v: unknown): Owed | null {
  if (!v || typeof v !== "object") return null;
  const { orderId, report, since, unheardAt } = v as {
    orderId?: unknown;
    report?: Partial<FillReport> | null;
    since?: unknown;
    unheardAt?: unknown;
  };
  const time = (t: unknown): t is number => typeof t === "number" && Number.isFinite(t);
  if (typeof orderId !== "string" || !orderId || !report || typeof report !== "object") return null;
  if (typeof report.claimId !== "string" || !report.claimId) return null;
  if (report.outcome !== "sent" && report.outcome !== "nothing-sent") return null;
  return newOwed(
    orderId,
    {
      claimId: report.claimId,
      outcome: report.outcome,
      ...(typeof report.txId === "string" && report.txId ? { txId: report.txId } : {}),
      ...(typeof report.detail === "string" && report.detail ? { detail: report.detail } : {}),
    },
    time(since) ? since : Date.now(),
    time(unheardAt) ? unheardAt : null
  );
}

/** What the tab's storage says is owed. Null where it cannot be read. */
function keptOwed(): Owed[] | null {
  const store = tabStorage();
  if (!store) return null;
  try {
    const kept: unknown = JSON.parse(store.getItem(OWED_KEY) ?? "[]");
    return Array.isArray(kept) ? kept.map(soundOwed).filter((o): o is Owed => o !== null) : [];
  } catch {
    // Not what this page wrote: nothing is owed from before.
    return [];
  }
}

function owedList(): Owed[] {
  if (owedReports) return owedReports;
  owedReports = keptOwed() ?? [];
  if (typeof window !== "undefined") window.addEventListener?.("pageshow", broughtBack);
  return owedReports;
}

/** This page was left, and "back" or "forward" has brought it back as it was.
 *  The pages in between may have sent what it owed, and may have left more in
 *  the tab's storage: that is the list it goes on from. One it holds itself
 *  stays the same one. */
function broughtBack(e: Event): void {
  if ((e as PageTransitionEvent).persisted !== true || !owedReports) return;
  const kept = keptOwed();
  if (!kept) return;
  const held = owedReports;
  const id = (o: Owed) => [o.orderId, o.report.claimId, o.report.outcome, o.report.txId].join(" ");
  owedReports = kept.map((k) => held.find((h) => id(h) === id(k)) ?? k);
  // What it could not write down is known to nobody but this page.
  if (!written) owedReports.push(...held.filter((h) => !kept.some((k) => id(k) === id(h))));
  for (const tell of [...owedWatchers]) tell();
}

/** Did the tab's storage take the list as this page has it? */
let written = true;

function setOwed(next: Owed[]): void {
  owedReports = next;
  try {
    const store = tabStorage();
    if (next.length === 0) store?.removeItem(OWED_KEY);
    else store?.setItem(OWED_KEY, JSON.stringify(next.map(({ orderId, report, since, unheardAt }) => ({ orderId, report, since, unheardAt }))));
    written = true;
  } catch {
    // Blocked or full: it is owed for as long as this page lives.
    written = false;
  }
  for (const tell of [...owedWatchers]) tell();
}

function owe(orderId: string, report: FillReport, since: number, unheardAt: number | null): Owed {
  const one = newOwed(orderId, report, since, unheardAt);
  setOwed([...owedList(), one]);
  return one;
}

/** The server's last word against a report: this slide is not the one it
 *  holds, or the report itself cannot be taken. Anything else it answers
 *  (nobody signed in, too many tries, not there right now) is about the
 *  moment, and the report is still owed. So is one about an order that
 *  "doesn't exist": orders are never deleted, so another account is signed in
 *  for the time being. */
const isLastWord = (e: OrdersError) => e.code === "CLAIM_MISMATCH" || e.code.startsWith("INVALID_");

/** Send one owed report, once. */
function sendOnce(api: Pick<FillApi, "reportFill">, one: Owed, now: () => number): Promise<Reported> {
  if (one.answer) return Promise.resolve(one.answer);
  one.sending ??= (async (): Promise<Reported> => {
    let said: Reported;
    try {
      said = { got: "order", order: await api.reportFill(one.orderId, one.report) };
    } catch (e) {
      const error = asError(e);
      said = isLastWord(error) ? { got: "refusal", error } : { got: "nothing", error };
    }
    one.sending = null;
    const at = now();
    one.sentAt = at;
    if (said.got !== "nothing") one.misses = 0;
    one.asked = said.got === "nothing" && said.error.code === "RATE_LIMITED" ? (said.error.retryAfterMs ?? 0) : 0;
    const over =
      said.got === "nothing" ? at - one.since > OWED_FOR_MS : one.unheardAt === null || passed(one.unheardAt, LATE_ASK_MS, at);
    if (over) {
      if (said.got !== "nothing") one.answer = said;
      setOwed(owedList().filter((o) => o !== one));
    }
    return said;
  })();
  return one.sending;
}

/** Is there a report the server has not answered yet? (With `subscribeOwed`,
 *  for a screen that sends them.) */
export function owesReports(): boolean {
  return owedList().length > 0;
}

export function subscribeOwed(tell: () => void): () => void {
  owedWatchers.add(tell);
  return () => void owedWatchers.delete(tell);
}

/**
 * Send the reports this page (or this tab, before it was reloaded) still owes,
 * once each: those whose pause is over, or, with `everything`, all of them (a
 * screen that has just been opened or come back to). Whatever is not answered
 * stays owed. Never throws. Resolves with the orders the server sent back, and
 * with how many reports it answered either way.
 */
export async function sendOwedReports(
  api: Pick<FillApi, "reportFill">,
  now: () => number = Date.now,
  everything = true
): Promise<{ orders: SpotOrderView[]; answered: number }> {
  const orders: SpotOrderView[] = [];
  let answered = 0;
  const due = owedList().filter((o) => !o.busy && o.sending === null && (everything || passed(o.sentAt, pauseOf(o), now())));
  const heard = await Promise.all(due.map((o) => sendOnce(api, o, now)));
  heard.forEach((said, i) => {
    if (said.got === "order") orders.push(said.order);
    if (said.got !== "nothing") answered += 1;
    else if (!everything) due[i].misses += 1;
  });
  return { orders, answered };
}

// ─────────────────────────── the walk ───────────────────────────

/** What the browser knows once the engine has answered. */
interface Known {
  sent: TradeSent;
  done: TradeLikeDone | null;
  /** The sentence for the owner: the engine's own, or one of ours. Null where
   *  there is nothing to say. */
  said: string | null;
}

type ReportBody = Omit<FillReport, "claimId">;

interface Ctx {
  api: FillApi;
  trade: TradeLike;
  /** The wallet the server was told of when it accepted the slide. */
  wallet: string | null;
  orderId: string;
  begun: BegunFill;
  /** When the server stops waiting for this slide, by this clock. */
  heldUntil: number;
  /** The last moment anything may still be traded on this claim, by this
   *  clock. */
  tradeBy: number;
  /** When the owner slid. */
  slidAt: number;
  /** The trade's name, once the engine has said it (`onSent`), and the report
   *  that told the server. */
  named: string | null;
  told: Owed | null;
  /** The engine has asked, in its present call, whether it may still sign. */
  asked: boolean;
  /** ... and was told no. */
  tooOld: boolean;
  /** When one of this slide's asks last went unanswered. Null: none did. */
  unheardAt: number | null;
  confirmTotal: RunFillArgs["confirmTotal"];
  wait: (ms: number) => Promise<void>;
  now: () => number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a promise comes to, or null once `ms` have gone by without it. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), Math.max(0, ms));
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Anything an `api` throws, as the one error. Something that is not one is
 *  taken as no answer: nothing can be concluded from it. */
function asError(e: unknown): OrdersError {
  if (e instanceof OrdersError) return e;
  return new OrdersError({ code: "NETWORK", status: 0, message: SAID.notBegun, unanswered: true });
}

/** An engine's sentence, or nothing where it gave none that can be read. */
const sentence = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** A few words for the order's history, never longer than the server keeps. */
const words = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);

type Engine = { ok: true; outcome: TradeLikeOutcome } | { ok: false; why: string };

const OUTCOMES: readonly string[] = ["done", "priced", "pending", "refused", "handled"];

/** One call of the engine. A throw, or an answer that is not one of its five,
 *  is "cannot say": the caller reports it as possibly sent. */
async function engine(run: () => Promise<TradeLikeOutcome>): Promise<Engine> {
  try {
    const outcome = await run();
    if (!outcome || typeof outcome !== "object" || !OUTCOMES.includes(outcome.status)) return { ok: false, why: "" };
    if (outcome.status === "done" && (!outcome.done || typeof outcome.done !== "object")) return { ok: false, why: "" };
    return { ok: true, outcome };
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : "" };
  }
}

/** The result for an order as the server has it. `letGoBecause` is the server's
 *  own sentence where it would not take this slide's report; null where it
 *  took it. */
function fromServer(order: SpotOrderView, k: Known, letGoBecause: string | null = null): FillResult {
  const recorded = letGoBecause === null;
  switch (order.status) {
    case "filled":
      return { status: "filled", order, done: k.done };
    case "filling":
      // (Also where it was told that nothing was sent and holds the order all
      // the same: it has found a trade. Where it would not take the report,
      // another slide holds the order, and this one's own end is said.)
      return { status: "working", order, sent: k.sent, recorded, message: recorded ? underWay(order) : overHere(order, k), done: k.done, retry: null };
    case "triggered":
    case "open": {
      // Nothing left the wallet: the engine's own sentence is the whole story.
      if (k.sent === "no") return { status: "ready-again", order, sent: "no", message: k.said, done: k.done };
      // The server has looked, and the order is not filled.
      return { status: "ready-again", order, sent: k.sent, message: order.status === "open" ? SAID.waitingAgain : SAID.readyAgain, done: k.done };
    }
    case "failed":
    case "cancelled":
    case "expired":
      return { status: "closed", order, sent: k.sent, message: k.sent === "no" ? SAID.closedNothing : SAID.closed };
  }
}

/** The report has not been answered: the server still holds the order. */
const untold = (order: SpotOrderView, k: Known): string => (k.sent === "no" ? SAID.nothingYetOnHold : underWay(order));

/** The server has answered that it no longer waits for this slide, and what
 *  became of the order is not in hand. */
const overHere = (order: SpotOrderView, k: Known): string => (k.sent === "no" ? (k.said ?? SAID.nothingTraded) : underWay(order));

/** Report what is known, and turn the server's answer into the result. The
 *  report is owed from before it is first sent, so that a page which goes
 *  away in the middle of sending it does not take it along. */
function conclude(ctx: Ctx, k: Known, report: ReportBody): Promise<FillResult> {
  // What was said when the trade was named is said again here, with the rest.
  const { told } = ctx;
  if (told && told.sending === null && told.answer === null) setOwed(owedList().filter((o) => o !== told));
  return deliver(ctx, k, owe(ctx.orderId, { claimId: ctx.begun.claimId, ...report }, ctx.now(), ctx.unheardAt));
}

/** Send one report until the server has answered it, for a few seconds. */
async function deliver(ctx: Ctx, k: Known, one: Owed): Promise<FillResult> {
  const startedAt = ctx.now();
  let said: Reported;
  one.busy = true;
  try {
    for (let attempt = 0; ; attempt += 1) {
      said = await sendOnce(ctx.api, one, ctx.now);
      if (said.got !== "nothing") break;
      if (attempt >= REPORT_RETRY_WAITS_MS.length || ctx.now() - startedAt > REPORT_TRY_FOR_MS) break;
      const pause = REPORT_RETRY_WAITS_MS[attempt];
      const asked = said.error.code === "RATE_LIMITED" ? said.error.retryAfterMs : null;
      await ctx.wait(asked === null ? pause : Math.min(Math.max(pause, asked), REPORT_MAX_WAIT_MS));
    }
  } finally {
    one.busy = false;
  }

  if (said.got === "order") return fromServer(said.order, k);

  if (said.got === "refusal") {
    // The server answered and would not take this report: the slide is no
    // longer the one it holds (its time ran out, or the order moved). What the
    // order is now is asked, never assumed.
    let current: SpotOrderView | null = null;
    if (ctx.api.getOrder) {
      try {
        current = await ctx.api.getOrder(ctx.orderId);
      } catch {
        current = null;
      }
    }
    if (current) return fromServer(current, k, said.error.message);
    return { status: "working", order: ctx.begun.order, sent: k.sent, recorded: false, message: overHere(ctx.begun.order, k), done: k.done, retry: null };
  }

  // Not answered yet. The trade's outcome is said, with the fact that it could
  // not be recorded; the order stays as the server last sent it (being
  // filled), and the report stays owed.
  let again: Promise<FillResult> | null = null;
  let settled: FillResult | null = null;
  const retry = (): Promise<FillResult> => {
    if (settled) return Promise.resolve(settled);
    again ??= deliver(ctx, k, one).then((res) => {
      again = null;
      if (one.answer) settled = res;
      return res;
    });
    return again;
  };
  return { status: "working", order: ctx.begun.order, sent: k.sent, recorded: false, message: untold(ctx.begun.order, k), done: k.done, retry };
}

const nothingSent = (said: string | null): Known => ({ sent: "no", done: null, said });

/** Is a word the owner gave at `from` still about now? A moment that lies ahead
 *  was noted before the device's clock was set back: how old it is cannot be
 *  said, and what cannot be said to be recent is not. */
const recent = (from: number, forMs: number, at: number) => at >= from && at - from <= forMs;

/** What the engine is told with a trade: it may sign until `forMs` after
 *  `from`, when the owner said yes to it. */
const optsFor = (ctx: Ctx, from: number, forMs: number): TradeOpts => ({
  slippagePct: ctx.begun.plan.slippagePct,
  mayStillSign: () => {
    ctx.asked = true;
    const may = recent(from, forMs, ctx.now());
    if (!may) ctx.tooOld = true;
    return may;
  },
  onSent: (txId) => sentAs(ctx, txId),
});

/** The engine has handed a trade to the network, and this is its name. The
 *  server is told now; the slide goes on. */
function sentAs(ctx: Ctx, said: unknown): void {
  const txId = tradeId(ctx, said);
  if (!txId || txId === ctx.named) return;
  ctx.named = txId;
  ctx.told = owe(ctx.orderId, { claimId: ctx.begun.claimId, outcome: "sent", txId }, ctx.now(), ctx.unheardAt);
  void sendOnce(ctx.api, ctx.told, ctx.now);
}

/** A trade's id, where the server can look it up for this order (its own test,
 *  fill.ts). Anything else is left out, and the server looks for the trade
 *  itself instead of refusing the report. */
function tradeId(ctx: Ctx, v: unknown): string {
  const { chain, kind } = ctx.begun.order.asset;
  const id = typeof v === "string" ? v.trim() : "";
  return id && makeFillRef(chain, id, kind) ? id : "";
}

/** The orders whose engine was asked and has not answered yet, each with its
 *  slide. */
const unanswered = new Map<string, Ctx>();

/** One call of the engine, and what it answered, reported (AN ENGINE THAT DOES
 *  NOT ANSWER). */
async function ask(ctx: Ctx, first: boolean, run: () => Promise<TradeLikeOutcome>): Promise<FillResult> {
  unanswered.set(ctx.orderId, ctx);
  ctx.asked = false;
  const answer = engine(run).finally(() => unanswered.delete(ctx.orderId));
  const inTime = await within(answer, ctx.heldUntil - ctx.now());
  if (inTime) return settle(ctx, inTime, first);
  // A total that comes this late is nobody's to confirm: it is not the first
  // answer any more.
  void answer.then((late) => settle(ctx, late, false));
  // (One that has named its trade is waiting for the network, not the wallet.)
  const { order } = ctx.begun;
  return { status: "working", order, sent: ctx.named ? "yes" : "unknown", recorded: false, message: ctx.named ? underWay(order) : SAID.noWord, done: null, retry: null };
}

/** What the engine's answer means, reported. `first` is the slide's own call:
 *  only there can a stock answer with its total. */
function settle(ctx: Ctx, eng: Engine, first: boolean): Promise<FillResult> {
  // Is the trade the engine speaks of this slide's? (ONLY THIS SLIDE'S OWN
  // TRADE IS NAMED.)
  const own = ctx.asked || ctx.named !== null;
  /** A trade went out, or may have: by the name the engine gives it now, or the
   *  one it gave when it sent it. */
  const gone = (sent: TradeSent, o: { txId?: string; detail?: string; done?: TradeLikeDone } = {}): Promise<FillResult> => {
    const txId = own ? o.txId || ctx.named || "" : "";
    return conclude(
      ctx,
      { sent: ctx.named ? "yes" : own ? sent : "unknown", done: own ? (o.done ?? null) : null, said: null },
      { outcome: "sent", ...(txId ? { txId } : {}), ...(o.detail ? { detail: o.detail } : {}) }
    );
  };
  // Thrown, or not an answer: it cannot be said that nothing went out.
  if (!eng.ok) return gone("unknown", { detail: words(eng.why) });
  const o = eng.outcome;
  switch (o.status) {
    case "done":
      return gone("yes", { txId: tradeId(ctx, o.done.id), done: o.done });
    case "priced": {
      if (ctx.named) return gone("yes", { detail: "a total, after a trade was sent" });
      if (first && ctx.begun.plan.side === "buy" && "usd" in ctx.begun.plan.sizing) {
        return confirmStage(ctx, ctx.begun.plan.sizing.usd, o.totalMicro);
      }
      // A total where a trade was asked for: only a price was read. After a
      // confirmed total that means the total moved; anywhere else there is
      // nothing to add.
      return conclude(ctx, nothingSent(first ? null : SAID.totalChanged), {
        outcome: "nothing-sent",
        detail: first ? "a total where none was asked for" : "priced again: nothing was bought",
      });
    }
    case "pending":
      return gone("yes", { detail: words(sentence(o.message)) });
    case "refused": {
      const said = sentence(o.message);
      const detail = words(said);
      const txId = tradeId(ctx, o.txId);
      // Nothing went out: the engine's own promise, and no trade's name to say
      // otherwise. (Where it was this flow that would not have it sign, the
      // flow says so.)
      if (o.mayHaveSent === false && !txId && !ctx.named) {
        const why = ctx.tooOld ? (first ? SAID.slideTooLate : SAID.tooLate) : said;
        return conclude(ctx, nothingSent(why || null), { outcome: "nothing-sent", ...(detail ? { detail } : {}) });
      }
      // Its sentence is for the order's history, not for the owner: whether
      // the trade was made is the very thing that is being found out.
      return gone("unknown", { txId, detail });
    }
    case "handled":
      if (ctx.named) return gone("yes");
      return conclude(ctx, nothingSent(null), { outcome: "nothing-sent", detail: "the slide did something else first" });
  }
}

/** A stock's total is known and nothing is bought yet. */
function confirmStage(ctx: Ctx, usd: number, totalMicro: bigint): Promise<FillResult> {
  // One answer for the pair: whichever is called first.
  let ended: Promise<FillResult> | null = null;
  const confirm = (fresh?: TradeLike): Promise<FillResult> => (ended ??= buyAtTotal(ctx, usd, totalMicro, fresh ?? ctx.trade));
  const abandon = (): Promise<FillResult> =>
    (ended ??= conclude(ctx, nothingSent(null), { outcome: "nothing-sent", detail: "the total was not confirmed" }));
  const runOut = (): Promise<FillResult> => (ended ??= tooLate(ctx));

  if (!ctx.confirmTotal) {
    const result: FillResult = {
      status: "confirm",
      order: ctx.begun.order,
      usd,
      totalMicro,
      claimExpiresAt: ctx.begun.claimExpiresAt,
      confirm,
      abandon,
    };
    return Promise.resolve(result);
  }
  const askOwner = ctx.confirmTotal;
  return (async () => {
    let yes: boolean | null = false;
    try {
      const asked = Promise.resolve(askOwner({ totalMicro, usd, claimExpiresAt: ctx.begun.claimExpiresAt }));
      yes = await within(
        asked.then((v) => v === true),
        ctx.tradeBy - ctx.now()
      );
    } catch {
      // The screen that was asking is gone: nothing was confirmed.
      yes = false;
    }
    // Not answered while a buy could still be proved: nobody is waited for any
    // longer, and the order is let go.
    return yes === null ? runOut() : yes ? confirm() : abandon();
  })();
}

const tooLate = (ctx: Ctx): Promise<FillResult> =>
  conclude(ctx, nothingSent(SAID.tooLate), { outcome: "nothing-sent", detail: "the total was not confirmed in time" });

async function buyAtTotal(ctx: Ctx, usd: number, totalMicro: bigint, trade: TradeLike): Promise<FillResult> {
  if (trade.practice) {
    return conclude(ctx, nothingSent(SAID.practice), { outcome: "nothing-sent", detail: "a practice run: nothing was sent" });
  }
  if (trade.asksBeforeSigning !== true) return conclude(ctx, nothingSent(SAID.noEngine), { outcome: "nothing-sent", detail: "no engine for an order" });
  // The slide was accepted for the wallet it named, and that wallet's trade is
  // the one the server looks for.
  if (ctx.wallet !== null && trade.wallet !== ctx.wallet) {
    return conclude(ctx, nothingSent(SAID.walletChanged), { outcome: "nothing-sent", detail: "another wallet than the slide's" });
  }
  // Too little of the claim is left for a buy to go out and be found inside
  // it. Buying now could leave a trade the server is no longer waiting for.
  const yesAt = ctx.now();
  if (yesAt >= ctx.tradeBy || yesAt < ctx.slidAt) return tooLate(ctx);
  return ask(ctx, false, () => trade.buy(usd, { ...optsFor(ctx, yesAt, SLIDE_GOOD_FOR_MS), confirmTotalMicro: totalMicro }));
}

/** The slide each order has out from this page. A second one while it is out
 *  is the same slide, whichever part of the page asks. (Across tabs and
 *  devices the server holds that line.) */
const slides = new Map<string, Promise<FillResult>>();

/** The same token on the same chain. An EVM address is the same address in
 *  any case; a Solana one is not. */
const sameAsset = (a: OrderAsset, b: OrderAsset) =>
  a.chain === b.chain && (a.address === b.address || (/^0x/i.test(a.address) && a.address.toLowerCase() === b.address.toLowerCase()));

/**
 * Fill one ready order with one slide. Resolves with what became of it (never
 * rejects): see `FillResult`. The engine is called at most once, plus the one
 * buy at a stock's confirmed total, and never when the slide was refused, took
 * too long to be answered, or is for another token than the page's.
 */
export function runFill(args: RunFillArgs): Promise<FillResult> {
  const out = slides.get(args.orderId);
  if (out) return out;
  const slide = walk(args).finally(() => {
    slides.delete(args.orderId);
  });
  slides.set(args.orderId, slide);
  return slide;
}

async function walk(args: RunFillArgs): Promise<FillResult> {
  const { api, trade, orderId } = args;
  if (trade.practice) return { status: "refused", code: "PRACTICE", message: SAID.practice };
  if (trade.asksBeforeSigning !== true) return { status: "refused", code: "NO_ENGINE", message: SAID.noEngine };
  // (One that has named its trade is waiting for the network, not the wallet.)
  const asked = unanswered.get(orderId);
  if (asked) return { status: "refused", code: "UNANSWERED", message: asked.named ? SLIDE_CHECKING : SAID.unanswered };
  const now = args.now ?? Date.now;
  const pause = args.wait ?? sleep;
  const slidAt = now();

  // What this page still owes about an earlier slide on this order goes
  // first: the server may be holding the order for it. And while it cannot be
  // told that a trade went out, or may have, there is no second slide: it
  // would be made on top of a trade the server does not know to look for.
  const earlier = owedList().filter((o) => o.orderId === orderId);
  const heard = await Promise.all(earlier.map((o) => sendOnce(api, o, now)));
  if (earlier.some((o, i) => o.report.outcome === "sent" && heard[i].got === "nothing")) {
    return { status: "refused", code: "UNTOLD", message: SLIDE_CHECKING };
  }

  // 1. The slide. Refused, or unanswered: nothing is traded.
  //
  // This slide has ONE token, made here. An ask that gets no answer is sent
  // again with the same one, because "no answer" does not mean "not
  // received": asked again with the same token the server answers with that
  // same slide, never with a second. A refusal is an answer and is never sent
  // again.
  const token = newOrderKey();
  const { wallet } = trade;
  let unheardAt: number | null = null;
  let begun: BegunFill | null = null;
  let refusedBy: OrdersError | null = null;
  // The owner's word goes stale: past its time it is not repeated for them.
  const stale = (at: number) => !recent(slidAt, BEGIN_ASK_FOR_MS, at);
  for (let attempt = 0; begun === null; attempt += 1) {
    if (stale(now())) break;
    try {
      begun = await api.beginFill(orderId, token, wallet);
    } catch (e) {
      refusedBy = asError(e);
      if (!refusedBy.unanswered) break;
      unheardAt = now();
      if (refusedBy.code === "ABORTED" || attempt >= BEGIN_RESEND_WAITS_MS.length) break;
      // Nobody is kept waiting for an ask that would come too late to be made.
      const rest = BEGIN_RESEND_WAITS_MS[attempt];
      if (stale(now() + rest)) break;
      await pause(rest);
    }
  }
  if (begun === null) {
    if (unheardAt !== null) {
      // The server may be holding the order for this slide. Nothing was handed
      // to the engine and nothing will be: the slide is taken back, now if it
      // can be and with the next look if not.
      const back = owe(orderId, { claimId: token, outcome: "nothing-sent", detail: "the slide was never answered" }, now(), unheardAt);
      void sendOnce(api, back, now);
    }
    const error = refusedBy ?? asError(null);
    return {
      status: "refused",
      code: error.code,
      message: error.unanswered ? SAID.notBegun : error.message,
      ...(error.priceUsd !== undefined ? { priceUsd: error.priceUsd } : {}),
    };
  }

  // How long the server holds the claim, from its own two times (so neither
  // clock's offset matters), counted from when the slide was first asked for:
  // it cannot have begun before that.
  const startedAt = Date.parse(begun.order.fill.startedAt ?? "");
  const expiresAt = Date.parse(begun.claimExpiresAt);
  const heldFor = Number.isFinite(startedAt) && Number.isFinite(expiresAt) && expiresAt > startedAt ? expiresAt - startedAt : FILL_CLAIM_TTL_MS;
  const ctx: Ctx = {
    api,
    trade,
    wallet,
    orderId,
    begun,
    heldUntil: slidAt + heldFor,
    tradeBy: slidAt + heldFor - CONFIRM_MARGIN_MS,
    slidAt,
    named: null,
    told: null,
    asked: false,
    tooOld: false,
    unheardAt,
    confirmTotal: args.confirmTotal,
    wait: pause,
    now,
  };

  if (!sameAsset(begun.order.asset, args.asset)) {
    // Let go first, so that the order can be filled from its own page at once.
    await conclude(ctx, nothingSent(null), { outcome: "nothing-sent", detail: "the page showed another token" });
    return { status: "refused", code: "OTHER_ASSET", message: otherAsset(begun.order.asset.label) };
  }
  if (!recent(slidAt, SLIDE_GOOD_FOR_MS, now())) {
    return conclude(ctx, nothingSent(SAID.slideTooLate), { outcome: "nothing-sent", detail: "the slide took too long to be answered" });
  }

  // 2. The engine, exactly as the plan says.
  const { plan } = begun;
  if (plan.side === "buy") {
    const sizing = plan.sizing;
    if (!("usd" in sizing)) {
      // A buy spends dollars; a plan that has none cannot be traded.
      return conclude(ctx, nothingSent(SAID.unreadablePlan), { outcome: "nothing-sent", detail: "a buy with no dollar size" });
    }
    return ask(ctx, true, () => trade.buy(sizing.usd, optsFor(ctx, slidAt, SIGN_WITHIN_MS)));
  }
  return ask(ctx, true, () => trade.sell(plan.sizing, optsFor(ctx, slidAt, SIGN_WITHIN_MS)));
}
