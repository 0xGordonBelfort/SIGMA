"use client";
// What the phone's market page knows about the account that trades it, and
// everything it can do: open a long or a short, close some or all of what is
// open, set its take profit and stop loss, and set, change or cancel a limit
// order.
//
// THE ENGINES ARE THE DESKTOP'S (useActivePerps, hl/exec.ts): a signed-in
// tester trades their own account, on the network PERPS_NETWORK names. This
// file only says what the page needs in its own words, and holds these rules:
//
//   • THE PAGE'S PRICE IS THE REAL MARKET'S, THE TRADE'S IS ITS NETWORK'S.
//     Everything about a trade (what it is worth, its profit, where it would
//     be liquidated, how far the market's leverage goes) is read on the
//     network the trade is on, never worked out from the price on the page.
//   • A TRADE ENDS AS DONE OR NOT DONE (founder: "we should instantly almost
//     know what is executing"). When a send gets no answer, the account is read
//     until it says which (perpSent.ts), and only then is anything said. Where
//     it cannot be read either, that order is looked for again before the next
//     one goes out: a second slide never trades twice.
//   • THE LEVELS ON A TRADE'S CARD ARE THE WHOLE TRADE'S. One sent with an order
//     is of that order's size on the venue, so an amount added later is brought
//     under it, and it goes when what it waited on is gone.
//   • A LIMIT ORDER WAITS ON THE VENUE and is filled there, whoever is looking.
//     What waits here is what the account lists, and a fill is told from the
//     account too, once. A change is two acts: the order is taken off, then set
//     again; one that filled first is left at that, and where the new one is
//     refused the one before it is put back.
//   • TRADING IS SWITCHED ON BY THE FIRST TRADE. What this browser needs to trade the
//     account is set up as a slide or a quick tap asks for it: there is nothing to
//     press for it first, and nobody is asked to approve it (founder, 2026-12-29:
//     "There should never be a wallet transaction approval needed").
//   • THE SHARED TEST WALLET IS NEVER USED. A development build with nobody
//     signed in trades that wallet on the desktop; here it is as if nobody
//     were signed in, and what can be walked is the practice run, which sends
//     nothing (usePracticePerp).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tradeDiamonds } from "@/components/token/phone/phoneTradeMath";
import type { TradeDone } from "@/components/token/phone/usePhoneTrade";
import type { PromptAsset, PromptFill } from "@/lib/thesis/postTradePrompt";
import { toast } from "@/lib/ui/toast";
import { fillPostTrade, type FillAnswer } from "../fillPostTrade";
import type { CloseResult } from "../hl/exec";
import { tradableOnTestnet } from "../hl/readNetwork";
import { roundPrice } from "../hl/rounding";
import { usePerpMarkets } from "../hooks";
import { rememberLeverage, storedLeverage } from "../LeverageSlider";
import { currentTpsl, positionMark, positionPnl } from "../PositionCards";
import { useActivePerps } from "../useActivePerps";
import { useLivePrice } from "../useLivePrice";
import type { PerpsSource, TestnetAccount } from "../useTestnet";
import {
  closedPart,
  liqAhead,
  liqPrice,
  maintenanceRate,
  marginOf,
  marginWaiting,
  priceAtGain,
  sideOfSize,
  tradeResult,
  type PerpClosed,
  type PerpHeld,
  type PerpResult,
  type PerpSide,
} from "./perpMath";
import {
  filledAs,
  fillsIn,
  heldIn,
  levelsMissing,
  limitOf,
  looseLevels,
  positionIn,
  restingSince,
  resultOf,
  sameLevel,
  tradedSince,
  waitingIn,
  withoutCarried,
  type LevelKind,
  type LimitSent,
  type PerpLimit,
  type Sent,
  type Traded,
} from "./perpSent";
import { phoneWords } from "./phoneWords";
import { PRACTICE_FILL_MS, usePracticePerp } from "./usePracticePerp";

/** The multiple a market opens at when none was ever picked for it, and the
 *  most any market is offered at (useTestnet's own two). */
const DEFAULT_LEVERAGE = 10;
const MOST_LEVERAGE = 40;

/** The least the venue takes for one trade. */
export const PERP_MIN_USD = 10;

export const TOO_SMALL = `$${PERP_MIN_USD} is the smallest trade`;
export const TOO_MUCH = "Not enough in your balance for this trade";

export interface PhonePerpPosition {
  side: PerpSide;
  /** Unsigned. */
  coins: number;
  entryUsd: number;
  leverage: number;
  valueUsd: number;
  profitUsd: number;
  marginUsd: number;
  /** The profit on the margin put up. */
  gainPct: number;
  liqUsd: number | null;
  takeProfitUsd: number | null;
  stopLossUsd: number | null;
}

/** Why there is no slide yet, and what a tap does about it. */
export interface PerpGate {
  label: string;
  act?: () => void;
  notice?: string;
}

/** A take profit and a stop loss for a trade not opened yet, as the gains on
 *  its margin they stand at: they mean the same whichever way it goes and
 *  whatever its leverage. */
export interface PerpExits {
  takeProfit: number | null;
  stopLoss: number | null;
}

/** What the after-trade screen is told. */
export interface PerpDone {
  done: TradeDone;
  /** What was opened: the after-trade screen's side, entry, size and
   *  leverage. Null after a close. */
  fill: PromptFill | null;
  /** What a thesis on it is about; null when it takes none (a close, or a
   *  trade that turned a position round). */
  asset: PromptAsset | null;
  closed: PerpClosed | null;
  /** The trade was made and a level sent with it was not taken: which. */
  missed: string | null;
}

/** Whether levels stand. `says` is why not or, where they do, what is still
 *  beside them; null when there is nothing to say. */
export interface LevelsSet {
  set: boolean;
  says: string | null;
}

type Refused = { status: "refused"; message: string };
export type PerpOutcome = { status: "done"; perp: PerpDone } | Refused;

/** A limit order about to be set: which way, at what price, and how much. */
export interface PerpLimitPlan {
  side: PerpSide;
  priceUsd: number;
  usd: number;
  /** The levels it is to carry, as gains on its own price. */
  exits?: PerpExits;
  /** The one it takes the place of. */
  was?: PerpLimit;
}

/** What became of one: it waits, it traded at once, or it was not set. `says`
 *  is what has to be said of one that waits, if anything. */
export type LimitOutcome = { status: "waits"; order: PerpLimit; says: string | null } | PerpOutcome;

export interface PhonePerp {
  practice: boolean;
  /** What can be put into a trade now. Null while the account is not known. */
  availableUsd: number | null;
  accountValue: number | null;
  /** What the account's trades in other markets are kept open on. */
  otherMaintenance: number;
  /** The most leverage a trade here can have, and the one it would. */
  maxLeverage: number;
  leverage: number;
  setLeverage: (next: number) => void;
  /** The price a trade is made at now, on its own network. */
  tradePrice: number | null;
  /** The price its positions are valued at, and its levels wait for. */
  markPrice: number | null;
  position: PhonePerpPosition | null;
  gate: PerpGate | null;
  open: (side: PerpSide, usd: number, exits?: PerpExits) => Promise<PerpOutcome>;
  /** Close a share of it, in percent, or that many dollars of it. */
  close: (size: { pct: number } | { usd: number }) => Promise<PerpOutcome>;
  /** A level not named is left as it is, and null takes it off. */
  setLevels: (levels: { takeProfit?: number | null; stopLoss?: number | null }) => Promise<LevelsSet>;
  /** The limit orders that wait in this market, the newest first. */
  waiting: readonly PerpLimit[];
  /** A price in the figures the venue takes. */
  fitPrice: (price: number) => number;
  /** Where a limit order of so many dollars would be liquidated once it has filled. */
  liqAt: (side: PerpSide, priceUsd: number, usd: number) => number | null;
  placeLimit: (plan: PerpLimitPlan) => Promise<LimitOutcome>;
  /** Null once it is off; else why it is not. */
  cancelLimit: (order: PerpLimit) => Promise<string | null>;
  /** The limit order that has just filled, as it filled. */
  filled: PerpLimit | null;
  clearFilled: () => void;
  /** The account source the deposit sheet reads; null on a practice run. */
  source: PerpsSource | null;
  depositing: boolean;
  setDepositing: (open: boolean) => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** How often it is looked whether the account has been read again, and how
 *  many times before there is no connection: half a minute. */
const LOOK_EVERY_MS = 250;
const LOOKS = 120;
/** How long after a lost answer a read must begin for its silence to count. */
const SURE_AFTER_MS = 4_000;

/** A refusal, in words for the person who slid the bar. */
function words(error: unknown): string {
  const text = typeof error === "string" ? phoneWords(error).trim() : "";
  if (/insufficient margin/i.test(text)) return TOO_MUCH;
  if (/minimum value of \$?10|below this market's minimum/i.test(text)) return TOO_SMALL;
  if (/immediately match|no liquidity/i.test(text)) return "Nobody took the other side at that price. Nothing was traded";
  return text ? `Not traded: ${text}` : "Not traded. Try again";
}

const NO_SIGNAL = "No connection. Check your signal and try again";
const NO_TAKER = words("could not immediately match");
const BUSY = "Your last trade is still going through";

const refused = (message: string): Refused => ({ status: "refused", message });

const namesOf = (kinds: readonly LevelKind[]) => (kinds.length > 1 ? "Take profit and stop loss" : kinds[0] === "tp" ? "Take profit" : "Stop loss");
const notSet = (kinds: readonly LevelKind[]) => `${namesOf(kinds)} not set. Set ${kinds.length > 1 ? "them" : "it"} from TP/SL`;

/** The take profit and the stop loss of what is open, as its card has them. Those a
 *  waiting limit order carries are that order's. */
const levelsOf = (account: TestnetAccount, p: TestnetAccount["positions"][number]) => currentTpsl(withoutCarried(account.orders), p);

/** The levels on what is open: the two its card shows, the orders they are,
 *  and those of them that came with an order (looseLevels). */
interface LevelsOn {
  tp: number | null;
  sl: number | null;
  ids: readonly number[];
  loose: readonly number[];
}
function levelsIn(account: TestnetAccount | null, coin: string): LevelsOn {
  const p = positionIn(account, coin);
  if (!account || !p) return { tp: null, sl: null, ids: [], loose: [] };
  const { tp, sl, ids } = levelsOf(account, p);
  return { tp, sl, ids, loose: looseLevels(account, coin, heldIn(account, coin)) };
}
/** An order on its way, with the levels that were on what is open: null when
 *  the account has not been read since the trade before it. `own`: the levels it
 *  carries are of its own size, whatever is open (a limit order's). */
type Out = Sent & { levels: LevelsOn | null; own?: boolean };
type LimitOut = LimitSent & Out;

/** What the orders sent in one market leave behind. For a real account it is kept for as long
 *  as the app is open: a page closed while its order was on its way, and opened again, settles
 *  that one before it sends another. */
interface Sends {
  sending: boolean;
  /** The orders told as done: their fills may be listed after the next one. */
  told: Set<number>;
  /** The orders taken off from here: none of them is told as filled. */
  dropped: Set<number>;
  /** What the last trade left open, until an account read after it says so. */
  left: { held: PerpHeld | null; at: number } | null;
  /** An order with no answer that the account could not be asked about. */
  lost: Out | null;
  lostLimit: LimitOut | null;
}
const noSends = (): Sends => ({ sending: false, told: new Set(), dropped: new Set(), left: null, lost: null, lostLimit: null });
const allSends = new Map<string, Sends>();
/** `of`: the account and the market. */
function sendsOf(of: string): Sends {
  const now = allSends.get(of) ?? noSends();
  allSends.set(of, now);
  return now;
}

export function usePhonePerp({
  coin,
  price,
  marketMax,
  practice,
  paused = false,
}: {
  coin: string;
  /** The real market's price, for the practice run. */
  price: number | null;
  /** The real market's highest leverage. */
  marketMax: number;
  practice: boolean;
  /** A practice run's limit order is not filled while its drawer is open: there
   *  it can be changed, or cancelled. */
  paused?: boolean;
}): PhonePerp {
  const source = useActivePerps();
  // The network the trade is on: which markets it lists, how far each goes,
  // and its price now.
  const { markets } = usePerpMarkets();
  const listed = practice ? null : (markets.find((m) => m.coin === coin) ?? null);
  const feed = useLivePrice(listed ? coin : null, "testnet", 500);
  const maxLeverage = Math.max(1, Math.min(practice ? marketMax : (listed?.maxLeverage ?? marketMax), MOST_LEVERAGE));
  const tradePrice = practice ? price : (feed.price.mid ?? feed.ctx?.markPx ?? listed?.markPx ?? null);
  const tradeMark = practice ? price : (feed.ctx?.markPx ?? listed?.markPx ?? null);

  const run = usePracticePerp(coin, price, maxLeverage, practice);
  const tester = source.tester;
  const { state } = source;
  const account = tester ? state.account : null;

  // ── what is open here ──
  const position = useMemo<PhonePerpPosition | null>(() => {
    if (practice) {
      const h = run.held;
      if (!h || price == null) return null;
      const side = sideOfSize(h.coins);
      const coins = Math.abs(h.coins);
      const marginUsd = marginOf(coins * h.entry, h.leverage);
      const profitUsd = h.coins * (price - h.entry);
      return {
        side,
        coins,
        entryUsd: h.entry,
        leverage: h.leverage,
        valueUsd: coins * price,
        profitUsd,
        marginUsd,
        gainPct: marginUsd > 0 ? (profitUsd / marginUsd) * 100 : 0,
        liqUsd: liqPrice({ side, price, coins, accountValue: run.accountValue, maxLeverage, otherMaintenance: run.otherMaintenance }),
        takeProfitUsd: h.takeProfit,
        stopLossUsd: h.stopLoss,
      };
    }
    const p = positionIn(account, coin);
    if (!p || !account) return null;
    const mark = positionMark(p, tradeMark);
    const coins = Math.abs(p.size);
    const profitUsd = positionPnl(p, tradeMark);
    // The venue counts a gain on the margin the trade was entered with.
    const marginUsd = marginOf(coins * p.entryPx, p.leverage.value);
    const levels = levelsOf(account, p);
    return {
      side: sideOfSize(p.size),
      coins,
      entryUsd: p.entryPx,
      leverage: p.leverage.value,
      valueUsd: mark != null ? coins * mark : p.positionValue,
      profitUsd,
      marginUsd,
      gainPct: marginUsd > 0 ? (profitUsd / marginUsd) * 100 : 0,
      liqUsd: p.liquidationPx,
      takeProfitUsd: levels.tp,
      stopLossUsd: levels.sl,
    };
  }, [practice, run.held, run.accountValue, run.otherMaintenance, price, maxLeverage, account, coin, tradeMark]);

  // ── the leverage a trade would be made at ──
  // By hand on this visit, else what is open here has it, else what was last
  // picked for this market on this phone.
  const [picked, setPicked] = useState<number | null>(null);
  const [stored] = useState(() => (typeof window === "undefined" ? null : storedLeverage(coin)));
  const leverage = Math.max(1, Math.min(maxLeverage, Math.round(picked ?? position?.leverage ?? stored ?? DEFAULT_LEVERAGE)));
  const setLeverage = useCallback(
    (next: number) => {
      setPicked(next);
      if (!practice) rememberLeverage(coin, next);
    },
    [coin, practice]
  );

  // ── the limit orders that wait ──
  // The account has one leverage for each market, and an order is opened at what
  // that is as it fills. An open trade shows it; with none, it is asked for.
  const engine = useRef(source);
  useEffect(() => {
    engine.current = source;
  });
  const rows = useMemo(() => waitingIn(account, coin), [account, coin]);
  const [standing, setStanding] = useState<number | null>(null);
  const asksFor = practice || position ? null : (rows[0]?.oid ?? null);
  useEffect(() => {
    if (asksFor === null) return;
    let gone = false;
    const ask = async () => {
      for (let tries = 0; tries < 5 && !gone; tries++) {
        const is = await engine.current.readLeverage(coin).catch(() => null);
        if (is !== null) {
          if (!gone) setStanding(is);
          return;
        }
        await sleep(3_000);
      }
    };
    void ask();
    return () => {
      gone = true;
    };
  }, [asksFor, coin]);
  const wouldBe = position?.leverage ?? standing ?? leverage;
  const waiting = useMemo<readonly PerpLimit[]>(
    () => (practice ? (run.waits ? [run.waits] : []) : rows.map((o) => limitOf(o, wouldBe))),
    [practice, run.waits, rows, wouldBe]
  );

  // ── the account's money ──
  const accountValue = practice ? run.accountValue : (account?.accountValue ?? null);
  const availableUsd = practice ? run.availableUsd : (account?.withdrawable ?? null);
  const otherMaintenance = practice
    ? run.otherMaintenance
    : Math.max(0, (account?.maintenanceMargin ?? 0) - (position ? position.valueUsd * maintenanceRate(maxLeverage) : 0));

  // ── what has to happen before a slide can ──
  const [depositing, setDepositing] = useState(false);
  const resume = useCallback(async () => {
    const r = await source.resume();
    toast(r.ok ? "Trading is on again" : words(r.error).replace(/^Not traded/, "Not resumed"));
  }, [source]);
  const listRead = markets.length > 0;
  const gate = useMemo<PerpGate | null>(() => {
    if (practice) return null;
    if (listRead && !tradableOnTestnet(coin)) return { label: "Not available right now" };
    if (!tester) return { label: "Sign in" };
    if (tester.notice) return { label: "Not available in your region", notice: tester.notice };
    switch (tester.status) {
      case "needs-sign-in":
        return { label: "Sign in", act: tester.signIn };
      case "needs-funding":
        return { label: "Deposit", act: () => setDepositing(true) };
      case "error":
        return { label: "Couldn't load. Try again", act: source.refresh };
      case "needs-enable":
      case "expired":
      case "enabled":
        if (state.halted) return { label: "Resume trading", act: () => void resume() };
        return tradePrice != null ? null : { label: "Loading…" };
      default:
        return { label: "Loading…" };
    }
  }, [practice, listRead, coin, tester, resume, source, state.halted, tradePrice]);
  /** What the first trade sets up (the head of this file), and one after it has run out:
   *  null once it is there, else why it is not. */
  const switchedOn = async (): Promise<Refused | null> => {
    if (tester?.status !== "needs-enable" && tester?.status !== "expired") return null;
    const on = await tester.enable();
    return on.ok ? null : refused(words(on.error));
  };

  // ── sending ──
  // The account and the price as they stand, for a send that outlives the
  // render it began in.
  const now = useRef({ account, tradePrice });
  useEffect(() => {
    now.current = { account, tradePrice };
  }, [account, tradePrice]);
  const who = tester?.address ?? "";
  const sends = useMemo(() => (practice ? noSends() : sendsOf(`${who}:${coin}`)), [practice, who, coin]);

  /** One send at a time, whatever is tapped meanwhile. */
  const once = async <T>(busy: T, go: () => Promise<T>): Promise<T> => {
    if (sends.sending) return busy;
    sends.sending = true;
    try {
      return await go();
    } finally {
      sends.sending = false;
    }
  };

  /** The account, read since a moment; null when it cannot be. Counted in
   *  looks and not by the clock: a phone stops the reads as well as this while
   *  something else is on its screen. */
  const readSince = async (at: number): Promise<TestnetAccount | null> => {
    for (let look = 0; look < LOOKS; look++) {
      const { account: acc } = now.current;
      if (acc && (acc.readAt ?? 0) >= at) return acc;
      await sleep(LOOK_EVERY_MS);
    }
    return null;
  };

  /** An order as it goes out, with what is open before it. */
  const outgoing = (buy: boolean, closes: boolean, levels: { takeProfit?: number; stopLoss?: number } = {}): Out => {
    const { account: acc } = now.current;
    const before = sends.left;
    const behind = before !== null && (acc?.readAt ?? 0) < before.at;
    return {
      ...levels,
      buy,
      closes,
      leverage,
      held: behind ? before.held : heldIn(acc, coin),
      seen: fillsIn(acc, coin),
      told: sends.told,
      at: 0,
      levels: behind ? null : levelsIn(acc, coin),
    };
  };

  /** What became of an order, read from the account: what it traded, "none"
   *  when it did not, null when the account cannot be read. */
  const settle = async (sent: Sent): Promise<Traded | "none" | null> => {
    let found: Traded | null = null;
    let from = sent.at;
    for (let reads = 0; reads < 12; reads++) {
      const acc = await readSince(from);
      if (!acc) break;
      const at = acc.readAt ?? 0;
      from = at + 1;
      const { oid } = sent;
      if (oid !== undefined && acc.orders.some((o) => o.oid === oid)) {
        await source.cancel(coin, oid).catch(() => undefined);
        continue;
      }
      const shows = tradedSince(sent, coin, acc, now.current.tradePrice);
      // Its fills can be listed a read after the position shows it.
      if (shows && (shows.oid > 0 || found)) return shows;
      if (shows) found = shows;
      else if (at >= sent.at + SURE_AFTER_MS) return "none";
    }
    return found;
  };

  /** What became of an order: what its answer says or, where that is lost or
   *  leaves it open, what the account does. */
  const outcomeOf = async (out: Out, order: FillAnswer | null): Promise<Traded | "none" | null> => {
    if (order?.status === "filled" && order.avgPx && order.partFilled !== null) {
      return { coins: Number(order.partFilled ?? order.size), priceUsd: Number(order.avgPx), oid: order.oid };
    }
    // Priced to fill at once and it did not: it does not wait.
    const oid = order?.status === "resting" ? order.oid : undefined;
    if (oid !== undefined) {
      sends.dropped.add(oid);
      await source.cancel(coin, oid).catch(() => undefined);
    }
    const sent: Out = { ...out, at: Date.now(), oid };
    const is = await settle(sent);
    sends.lost = is === null ? sent : null;
    return is;
  };

  /** Puts levels on all of what is open, in place of the ones named. */
  const stand = async (want: { takeProfit: number | null; stopLoss: number | null }, ids: readonly number[]): Promise<LevelsSet> => {
    try {
      const reply = await source.setTpsl(coin, want, ids);
      if (!reply.ok) return { set: false, says: words(reply.error).replace(/^Not traded/, "Not set") };
      const answer = reply.tpsl as { set?: { kind: LevelKind; ok: boolean; error?: string }[]; cancelError?: string } | undefined;
      const missing = (answer?.set ?? []).filter((one) => !one.ok);
      if (missing.length > 0) {
        return { set: false, says: `${namesOf(missing.map((one) => one.kind))} not set: ${phoneWords(missing[0].error ?? "try again")}` };
      }
      return { set: true, says: answer?.cancelError ? `Set. ${phoneWords(answer.cancelError)}` : null };
    } catch {
      // No answer: the account's own orders say whether they are there.
    }
    const sentAt = Date.now();
    let from = sentAt;
    for (;;) {
      const acc = await readSince(from);
      if (!acc) return { set: false, says: NO_SIGNAL };
      const at = acc.readAt ?? 0;
      from = at + 1;
      const p = positionIn(acc, coin);
      if (!p) return { set: false, says: "Nothing is open here" };
      const is = levelsOf(acc, p);
      const there = sameLevel(is.tp, want.takeProfit) && sameLevel(is.sl, want.stopLoss);
      if (there && is.moreTp + is.moreSl === 0) return { set: true, says: null };
      if (at >= sentAt + SURE_AFTER_MS) {
        return there ? { set: true, says: "Set. An earlier level is still there: set it again to take that off" } : { set: false, says: "Not set. Try again" };
      }
    }
  };

  /** The levels once an order has traded: which of those wanted do not stand,
   *  and what is said of them. `order` is its answer; null, and the account that
   *  told of it is the one there is. */
  const levelsAfter = async (out: Out, result: PerpResult, order: FillAnswer | null): Promise<{ missing: readonly LevelKind[]; says: string | null }> => {
    const none = { missing: [], says: null };
    const answered = order?.status === "filled";
    if (result.closed || result.turned) {
      // What they waited on is gone. The venue leaves them resting, where one
      // would close part of the next trade the same way. The engine sweeps them
      // when it answers a close (hl/exec.ts); after anything else, this does.
      const swept = out.closes && answered;
      if (!swept && (result.turned || !result.held)) for (const oid of out.levels?.loose ?? []) void source.cancel(coin, oid).catch(() => undefined);
      return none;
    }
    if (out.held && !out.own) {
      // Added to what is open: they are the whole trade's, as its card has them.
      const wanted = out.takeProfit !== undefined || out.stopLoss !== undefined;
      const was = out.levels ?? levelsIn(answered ? await readSince(sends.left?.at ?? 0) : now.current.account, coin);
      if (!wanted && was.loose.length === 0) return none;
      const want = { takeProfit: out.takeProfit ?? was.tp, stopLoss: out.stopLoss ?? was.sl };
      const { set, says } = await stand(want, was.ids);
      if (set) return { missing: [], says };
      const missing: LevelKind[] = [...(want.takeProfit !== null ? (["tp"] as const) : []), ...(want.stopLoss !== null ? (["sl"] as const) : [])];
      return { missing, says: notSet(missing) };
    }
    // They went out with it.
    const missing = answered
      ? (order.attached ?? []).flatMap((one) => (one.ok ? [] : [one.kind]))
      : levelsMissing(out, coin, now.current.account);
    return { missing, says: missing.length > 0 ? notSet(missing) : null };
  };

  /** What the page is told of a trade that was made. */
  const tell = (
    out: Pick<Sent, "buy" | "leverage" | "takeProfit">,
    { coins, priceUsd, oid }: Traded,
    { closed, openedUsd, turned }: PerpResult,
    asset: PromptAsset | null,
    missed: string | null = null
  ): PerpOutcome => {
    const spent = Math.round(coins * priceUsd * 1e6) / 1e6;
    return {
      status: "done",
      perp: {
        // A perp earns on both sides, at a stock's rate (D9).
        done: { side: "buy", usd: spent, id: practice ? "practice" : String(oid), diamonds: tradeDiamonds("buy", spent, "stock") },
        fill: closed
          ? null
          : {
              venue: "hl-testnet",
              oid,
              coin,
              side: out.buy ? "LONG" : "SHORT",
              entryUsd: priceUsd,
              sizeUsd: openedUsd,
              leverage: out.leverage,
              takeProfitUsd: out.takeProfit ?? null,
            },
        asset: closed || turned ? null : asset,
        closed,
        missed,
      },
    };
  };

  /** An order traded: its levels, and what the page is told of it. */
  const conclude = async (out: Out, traded: Traded, order: FillAnswer | null): Promise<PerpOutcome> => {
    const result = resultOf(out, traded);
    sends.left = { held: result.held, at: Date.now() };
    if (traded.oid > 0) sends.told.add(traded.oid);
    const { missing, says } = await levelsAfter(out, result, order);
    const post = fillPostTrade({
      ok: true,
      order: { status: "filled", oid: traded.oid, size: String(traded.coins), avgPx: String(traded.priceUsd) },
      coin,
      buy: out.buy,
      ownAccount: true,
      priorSize: out.held?.coins ?? 0,
      leverage: out.leverage,
    });
    const takeProfit = result.turned || missing.includes("tp") ? undefined : out.takeProfit;
    return tell({ ...out, takeProfit }, traded, result, post?.asset ?? null, says);
  };

  /** What became of a limit order with no answer: the order where it waits, what
   *  it traded, "none" where it was never set, null when the account cannot be
   *  read. */
  const settleLimit = async (sent: LimitOut): Promise<{ waits: PerpLimit } | { traded: Traded } | "none" | null> => {
    let found: Traded | null = null;
    // Between two looks at them the list of orders is older than the account it
    // is in: the reads start again, and with them the list.
    let from = Date.now();
    source.refresh();
    for (let reads = 0; reads < 12; reads++) {
      const acc = await readSince(from);
      if (!acc) break;
      const at = acc.readAt ?? 0;
      from = at + 1;
      const waits = restingSince(sent, coin, acc);
      if (waits) return { waits: limitOf(waits, sent.leverage) };
      const shows = tradedSince(sent, coin, acc, now.current.tradePrice);
      if (shows && (shows.oid > 0 || found)) return { traded: shows };
      if (shows) found = shows;
      else if (at >= sent.at + SURE_AFTER_MS) return "none";
    }
    return found && { traded: found };
  };

  /** What stands before a send: a gate, no connection, or an order nobody has
   *  heard of yet, which is told first if it traded after all, or waits. */
  const stopped = async (): Promise<LimitOutcome | null> => {
    if (gate || !tester) return refused(gate?.notice ?? gate?.label ?? "Sign in");
    if (!navigator.onLine) return refused(NO_SIGNAL);
    const off = await switchedOn();
    if (off) return off;
    const sent = sends.lost;
    if (sent) {
      const is = await settle(sent);
      if (is === null) return refused(NO_SIGNAL);
      sends.lost = null;
      if (is !== "none") return conclude(sent, is, null);
    }
    const limit = sends.lostLimit;
    if (!limit) return null;
    const is = await settleLimit(limit);
    if (is === null) return refused(NO_SIGNAL);
    sends.lostLimit = null;
    if (is === "none") return null;
    return "waits" in is ? { status: "waits", order: is.waits, says: null } : conclude(limit, is.traded, null);
  };

  /** The leverage first, when it is not what the account has here: null once it
   *  is, else why it is not. */
  const levered = async (): Promise<Refused | null> => {
    if ((await source.readLeverage(coin)) !== leverage) {
      const set = await source.setLeverage(coin, leverage);
      const held = set.ok || (set.unknown && (await source.readLeverage(coin)) === leverage);
      if (!held) return refused(set.unknown ? NO_SIGNAL : words(set.error).replace(/^Not traded/, `x${leverage} not set`));
    }
    setStanding(leverage);
    return null;
  };

  const open = (side: PerpSide, usd: number, exits?: PerpExits): Promise<PerpOutcome> =>
    once<PerpOutcome>(refused(BUSY), async () => {
      const buy = side === "long";
      /** The price a gain comes to on this trade, entered now, in the figures
       *  the venue takes. */
      const at = (gain: number | null | undefined, from: number | null) =>
        gain == null || from == null ? undefined : roundPrice(priceAtGain(side, from, gain, leverage), 0);
      if (practice) {
        if (price == null) return refused("No price for this market yet");
        await sleep(700);
        const coins = usd / price;
        const result = tradeResult(run.held, { side, coins, price, leverage });
        run.trade(side, usd, leverage);
        const takeProfit = at(exits?.takeProfit, price);
        const stopLoss = at(exits?.stopLoss, price);
        if (takeProfit !== undefined || stopLoss !== undefined) run.setLevels({ takeProfit, stopLoss });
        return tell({ buy, leverage, takeProfit }, { coins, priceUsd: price, oid: 0 }, result, practiceAsset(coin, side));
      }
      // A limit order found waiting is in nobody's way.
      const first = await stopped();
      if (first && first.status !== "waits") return first;
      const not = await levered();
      if (not) return not;
      const levels = { takeProfit: at(exits?.takeProfit, tradePrice), stopLoss: at(exits?.stopLoss, tradePrice) };
      const out = outgoing(buy, false, levels);
      let order: FillAnswer | null = null;
      try {
        // With nothing open its levels go out with it, together or not at all.
        const reply = await source.place({ coin, side: buy ? "buy" : "sell", type: "market", price: null, sizeUsd: usd, ...(out.held ? {} : levels) });
        if (!reply.ok || !reply.order) return refused(words(reply.error));
        order = reply.order as FillAnswer;
      } catch {
        // Its answer is lost: the account has it.
      }
      const is = await outcomeOf(out, order);
      if (is === null) return refused(NO_SIGNAL);
      if (is === "none") return refused(order ? NO_TAKER : "Not traded. Try again");
      return conclude(out, is, order);
    });

  const close = (size: { pct: number } | { usd: number }): Promise<PerpOutcome> =>
    once<PerpOutcome>(refused(BUSY), async () => {
      if (!position) return refused("Nothing is open here");
      const share = "pct" in size ? size.pct / 100 : size.usd / position.valueUsd;
      const whole = share >= 0.9995;
      const buy = position.side === "short";
      if (practice) {
        if (price == null || !run.held) return refused("No price for this market yet");
        await sleep(700);
        const coins = position.coins * (whole ? 1 : share);
        const closed = closedPart(run.held, coins, price);
        run.close(whole ? 1 : share);
        return tell({ buy, leverage }, { coins, priceUsd: price, oid: 0 }, { held: null, closed, openedUsd: 0, turned: false }, null);
      }
      const first = await stopped();
      if (first && first.status !== "waits") return first;
      const out = outgoing(buy, true);
      if (!out.held) return refused("Nothing is open here");
      const notClosed = (error: unknown) => refused(words(error).replace(/^Not traded/, "Not closed"));
      let order: FillAnswer | null = null;
      try {
        if (whole) {
          const reply = await source.close(coin);
          const row = (reply.results as CloseResult[] | undefined)?.[0];
          if (!row?.avgPx) return notClosed(row?.error ?? reply.error);
          order = { status: "filled", oid: row.oid ?? 0, size: row.size ?? "", avgPx: row.avgPx, ...(row.ok ? {} : { partFilled: row.filled ?? null }) };
          // The venue closed what was open there, whatever the last read had.
          if (row.ok) out.held = { ...out.held, coins: Math.sign(out.held.coins) * Number(row.size) };
        } else {
          const reply = await source.place({
            coin,
            side: buy ? "buy" : "sell",
            type: "market",
            price: null,
            sizeUsd: position.valueUsd * share,
            reduceOnly: true,
          });
          if (!reply.ok || !reply.order) return notClosed(reply.error);
          order = reply.order as FillAnswer;
        }
      } catch {
        // Its answer is lost: the account has it.
      }
      const is = await outcomeOf(out, order);
      if (is === null) return refused(NO_SIGNAL);
      if (is === "none") return refused(order ? NO_TAKER : "Not closed. Try again");
      return conclude(out, is, order);
    });

  const setLevels = async (levels: { takeProfit?: number | null; stopLoss?: number | null }): Promise<LevelsSet> => {
    const not = (says: string): LevelsSet => ({ set: false, says });
    if (practice) {
      if (!position) return not("Nothing is open here");
      await sleep(400);
      run.setLevels(levels);
      return { set: true, says: null };
    }
    if (gate) return not(gate.notice ?? gate.label);
    if (!navigator.onLine) return not(NO_SIGNAL);
    const off = await switchedOn();
    if (off) return not(off.message);
    // Just after a trade, what is open is what the account says once it has
    // been read again.
    const acc = await readSince(sends.left?.at ?? 0);
    if (!acc) return not(NO_SIGNAL);
    if (!positionIn(acc, coin)) return not("Nothing is open here");
    const was = levelsIn(acc, coin);
    const want = {
      takeProfit: levels.takeProfit === undefined ? was.tp : levels.takeProfit,
      stopLoss: levels.stopLoss === undefined ? was.sl : levels.stopLoss,
    };
    return stand(want, was.ids);
  };

  // ── a limit order ──
  const fitPrice = (at: number) => roundPrice(at, listed?.szDecimals ?? 0);
  const liqAt = (side: PerpSide, at: number, usd: number) =>
    liqAhead({ side, price: at, usd, open: position, mark: tradeMark, accountValue, maxLeverage, otherMaintenance });
  /** One taken off for a change that was refused, and put back: by the id it had. */
  const putBack = useRef(new Map<number, PerpLimit>());

  /** Waits, a moment at the most, for the account to list an order, or to have
   *  let it go. */
  const listedAs = async (oid: number, there: boolean) => {
    for (let look = 0; look < 16; look++) {
      if (waitingIn(now.current.account, coin).some((o) => o.oid === oid) === there) return;
      await sleep(LOOK_EVERY_MS);
    }
  };

  /** Sends one and says what became of it. */
  const rest = async (side: PerpSide, priceUsd: number, usd: number, levels: { takeProfit?: number; stopLoss?: number }): Promise<LimitOutcome> => {
    const buy = side === "long";
    const resting = new Set(waitingIn(now.current.account, coin).map((o) => o.oid));
    const out: LimitOut = { ...outgoing(buy, false, levels), own: true, priceUsd, resting };
    let order: (FillAnswer & { price?: string }) | null = null;
    try {
      const reply = await source.place({ coin, side: buy ? "buy" : "sell", type: "limit", price: priceUsd, sizeUsd: usd, ...levels });
      if (!reply.ok || !reply.order) return refused(words(reply.error).replace(/^Not traded/, "Not set"));
      order = reply.order as FillAnswer & { price?: string };
    } catch {
      // Its answer is lost: the account has it.
    }
    if (order?.status === "resting") {
      const { oid } = order;
      const missing = (order.attached ?? []).flatMap((one) => (one.ok ? [] : [one.kind]));
      const at = Number(order.price ?? priceUsd);
      const coins = Number(order.size);
      await listedAs(oid, true);
      return {
        status: "waits",
        order: {
          oid,
          side,
          priceUsd: at,
          coins,
          usd: at * coins,
          leverage,
          takeProfitUsd: missing.includes("tp") ? null : (levels.takeProfit ?? null),
          stopLossUsd: missing.includes("sl") ? null : (levels.stopLoss ?? null),
          at: Date.now(),
        },
        says: missing.length > 0 ? `${namesOf(missing)} not set. Edit the limit order to try again` : null,
      };
    }
    if (order) {
      // The price was already there: it traded.
      const is = await outcomeOf(out, order);
      return is === null ? refused(NO_SIGNAL) : is === "none" ? refused("Not set. Try again") : conclude(out, is, order);
    }
    const sent: LimitOut = { ...out, at: Date.now() };
    const is = await settleLimit(sent);
    sends.lostLimit = is === null ? sent : null;
    if (is === null) return refused(NO_SIGNAL);
    if (is === "none") return refused("Not set. Try again");
    return "waits" in is ? { status: "waits", order: is.waits, says: null } : conclude(sent, is.traded, null);
  };

  /** Takes one that waits off the book: "gone", "filled" where it traded first,
   *  "waits" where it is still there, null where the account cannot be read. */
  const takeOff = async (order: PerpLimit): Promise<"gone" | "filled" | "waits" | null> => {
    const before = heldIn(now.current.account, coin)?.coins ?? 0;
    const way = order.side === "long" ? 1 : -1;
    try {
      if ((await source.cancel(coin, order.oid)).ok) {
        sends.dropped.add(order.oid);
        return "gone";
      }
    } catch {
      // Its answer is lost: the account says whether it is off.
    }
    const sentAt = Date.now();
    let from = sentAt;
    source.refresh();
    for (let reads = 0; reads < 12; reads++) {
      const acc = await readSince(from);
      if (!acc) return null;
      const at = acc.readAt ?? 0;
      from = at + 1;
      const sure = at >= sentAt + SURE_AFTER_MS;
      if (waitingIn(acc, coin).some((o) => o.oid === order.oid)) {
        if (sure) return "waits";
      } else if (filledAs(order, coin, acc) || ((heldIn(acc, coin)?.coins ?? 0) - before) * way > 1e-9) {
        return "filled";
      } else if (sure) {
        sends.dropped.add(order.oid);
        return "gone";
      }
    }
    return null;
  };

  const placeLimit = (plan: PerpLimitPlan): Promise<LimitOutcome> =>
    once<LimitOutcome>(refused(BUSY), async () => {
      const { side } = plan;
      const was = plan.was && (putBack.current.get(plan.was.oid) ?? plan.was);
      if (!(plan.usd >= PERP_MIN_USD)) return refused(TOO_SMALL);
      const priceUsd = fitPrice(plan.priceUsd);
      const level = (gain: number | null | undefined) => (gain == null ? undefined : fitPrice(priceAtGain(side, priceUsd, gain, leverage)));
      const levels = { takeProfit: level(plan.exits?.takeProfit), stopLoss: level(plan.exits?.stopLoss) };
      if (practice) {
        await sleep(700);
        const pays = !position || position.side === side;
        if (pays && marginOf(plan.usd, leverage) > run.availableUsd + (was ? marginWaiting(was, position) : 0)) return refused(words("insufficient margin"));
        const order: PerpLimit = {
          oid: Date.now(),
          side,
          priceUsd,
          coins: plan.usd / priceUsd,
          usd: plan.usd,
          leverage,
          takeProfitUsd: levels.takeProfit ?? null,
          stopLossUsd: levels.stopLoss ?? null,
          at: Date.now(),
        };
        run.wait(order);
        return { status: "waits", order, says: null };
      }
      const first = await stopped();
      if (first) return first;
      const not = await levered();
      if (not) return not;
      // A size is cut down to the venue's figures, so the amount of an order
      // that keeps its own is a hair over what it was cut to.
      const same = was !== undefined && Math.abs(plan.usd - was.usd) < 0.01;
      const usd = same ? was.usd * (1 + 1e-9) : plan.usd;
      if (!was) return rest(side, priceUsd, usd, levels);
      if (
        same &&
        was.side === side &&
        sameLevel(was.priceUsd, priceUsd) &&
        sameLevel(was.takeProfitUsd, levels.takeProfit ?? null) &&
        sameLevel(was.stopLossUsd, levels.stopLoss ?? null)
      ) {
        return { status: "waits", order: { ...was, leverage }, says: null };
      }
      const off = sends.dropped.has(was.oid) ? "gone" : await takeOff(was);
      if (off === null) return refused(NO_SIGNAL);
      if (off !== "gone") return refused(off === "filled" ? "It filled before it could be changed" : "Not updated. Try again");
      const next = await rest(side, priceUsd, usd, levels);
      // Where nobody can say whether the new one is there, there is no putting
      // the old one back beside it.
      if (next.status !== "refused" || sends.lostLimit) return next;
      const back = await rest(was.side, was.priceUsd, was.usd * (1 + 1e-9), { takeProfit: was.takeProfitUsd ?? undefined, stopLoss: was.stopLossUsd ?? undefined });
      if (back.status === "done") return back;
      if (back.status === "refused") return refused(`${next.message}. Your earlier limit order is off`);
      if (plan.was) putBack.current.set(plan.was.oid, back.order);
      return next;
    });

  const cancelLimit = (order: PerpLimit): Promise<string | null> =>
    once<string | null>(BUSY, async () => {
      if (practice) {
        await sleep(400);
        run.wait(null);
        return null;
      }
      // One halted here can still take an order off.
      if (!tester || (gate && !state.halted)) return gate?.notice ?? gate?.label ?? "Sign in";
      if (!navigator.onLine) return NO_SIGNAL;
      const not = await switchedOn();
      if (not) return not.message;
      const off = await takeOff(order);
      if (off === null) return NO_SIGNAL;
      if (off !== "gone") return off === "filled" ? "It filled first" : "Not cancelled. Try again";
      await listedAs(order.oid, false);
      return null;
    });

  // ── one that has filled ──
  // It is off the list of orders, and its fills are in the other one.
  const watched = useRef(new Map<number, PerpLimit>());
  /** The levels that came with what was open while an order against it waited, by the
   *  way that trade went. */
  const behind = useRef(new Map<number, PerpSide>());
  const [filled, setFilled] = useState<PerpLimit | null>(null);
  const clearFilled = useCallback(() => setFilled(null), []);
  useEffect(() => {
    if (practice || !account) return;
    for (const o of waiting) {
      // As it was first listed: one that fills in parts has less left each time.
      const first = watched.current.get(o.oid);
      watched.current.set(o.oid, first ? { ...first, leverage: o.leverage } : o);
    }
    for (const [oid, order] of watched.current) {
      if (waiting.some((o) => o.oid === oid)) continue;
      const is = sends.dropped.has(oid) ? null : filledAs(order, coin, account);
      if (is) {
        sends.told.add(oid);
        setFilled(is);
      }
      if (is || sends.dropped.has(oid)) watched.current.delete(oid);
    }
    // One that closes a trade leaves that trade's levels on the book. They go, as
    // they do after a close from here (levelsAfter).
    const held = heldIn(account, coin);
    const open = held && sideOfSize(held.coins);
    if (open && waiting.some((o) => o.side !== open)) for (const id of looseLevels(account, coin, held)) behind.current.set(id, open);
    for (const [id, was] of behind.current) {
      if (was === open) continue;
      behind.current.delete(id);
      if (account.orders.some((o) => o.oid === id)) void engine.current.cancel(coin, id).catch(() => undefined);
    }
  }, [practice, account, waiting, coin, sends]);
  const fillPractice = useRef(() => {});
  useEffect(() => {
    fillPractice.current = () => {
      if (!run.waits) return;
      setFilled(run.waits);
      run.fill();
    };
  });
  const waitsId = paused ? null : (run.waits?.oid ?? null);
  const waitsSince = run.waits?.at ?? 0;
  useEffect(() => {
    if (waitsId === null) return;
    const timer = window.setTimeout(() => fillPractice.current(), Math.max(1_200, waitsSince + PRACTICE_FILL_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [waitsId, waitsSince]);

  return {
    practice,
    availableUsd,
    accountValue,
    otherMaintenance,
    maxLeverage,
    leverage,
    setLeverage,
    tradePrice,
    markPrice: tradeMark,
    position,
    gate,
    open,
    close,
    setLevels,
    waiting,
    fitPrice,
    liqAt,
    placeLimit,
    cancelLimit,
    filled,
    clearFilled,
    source: practice ? null : source,
    depositing,
    setDepositing,
  };
}

/** What a practice trade's thesis is about: the asset a real fill names. */
const practiceAsset = (coin: string, side: PerpSide): PromptAsset | null =>
  fillPostTrade({
    ok: true,
    order: { status: "filled", oid: 1, size: "1", avgPx: "1" },
    coin,
    buy: side === "long",
    ownAccount: true,
    priorSize: 0,
    leverage: null,
  })?.asset ?? null;
