"use client";
// What the phone's market page knows about the account that trades it, and
// everything it can do: open a long or a short, close some or all of what is
// open, and set its take profit and stop loss.
//
// THE ENGINES ARE THE DESKTOP'S (useActivePerps, hl/exec.ts): a signed-in
// tester trades their own account, on the network PERPS_NETWORK names. This
// file only says what the page needs in its own words, and holds three rules:
//
//   • THE PAGE'S PRICE IS THE REAL MARKET'S, THE TRADE'S IS ITS NETWORK'S.
//     Everything about a trade (what it is worth, its profit, where it would
//     be liquidated, how far the market's leverage goes) is read on the
//     network the trade is on, never worked out from the price on the page.
//   • A TRADE ENDS AS DONE OR NOT DONE (founder: "we should instantly almost
//     know what is executing"). When a send gets no answer, the account is
//     read again until its fills say which, and only then is anything said.
//   • THE SHARED TEST WALLET IS NEVER USED. A development build with nobody
//     signed in trades that wallet on the desktop; here it is as if nobody
//     were signed in, and what can be walked is the practice run, which sends
//     nothing (usePracticePerp).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tradeDiamonds } from "@/components/token/phone/phoneTradeMath";
import type { TradeDone } from "@/components/token/phone/usePhoneTrade";
import type { PromptAsset, PromptFill } from "@/lib/thesis/postTradePrompt";
import { fillPostTrade, type FillAnswer } from "../fillPostTrade";
import { tradableOnTestnet } from "../hl/readNetwork";
import { roundPrice } from "../hl/rounding";
import { usePerpMarkets } from "../hooks";
import { rememberLeverage, storedLeverage } from "../LeverageSlider";
import { currentTpsl, positionMark, positionPnl } from "../PositionCards";
import { withoutVenueName } from "../TpslEditor";
import { useActivePerps } from "../useActivePerps";
import { useLivePrice } from "../useLivePrice";
import type { PerpsReply, PerpsSource, TestnetAccount } from "../useTestnet";
import { backToBalance, liqPrice, maintenanceRate, marginOf, priceAtGain, sideOfSize, signOf, type PerpSide } from "./perpMath";
import { usePracticePerp } from "./usePracticePerp";

/** The multiple a market opens at when none was ever picked for it, and the
 *  most any market is offered at (useTestnet's own two). */
const DEFAULT_LEVERAGE = 10;
const MOST_LEVERAGE = 40;

/** The least the venue takes for one trade. */
export const PERP_MIN_USD = 10;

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
  closed: { side: PerpSide; whole: boolean; profitUsd: number; backUsd: number } | null;
  /** The trade was made and a level sent with it was not taken: which. */
  missed: string | null;
}

export type PerpOutcome = { status: "done"; perp: PerpDone } | { status: "refused"; message: string };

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
  /** Null when the levels are set; the reason when they are not. A level not
   *  named is left as it is, and null takes it off. */
  setLevels: (levels: { takeProfit?: number | null; stopLoss?: number | null }) => Promise<string | null>;
  /** The account source the deposit sheet reads; null on a practice run. */
  source: PerpsSource | null;
  depositing: boolean;
  setDepositing: (open: boolean) => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** How often, and for how long, an unanswered send is looked for in the
 *  account's own fills. */
const LOOK_EVERY_MS = 1_500;
const LOOKS = 10;

/** A refusal, in words for the person who slid the bar. */
function words(error: unknown): string {
  const text = typeof error === "string" ? withoutVenueName(error).trim() : "";
  if (/insufficient margin/i.test(text)) return "Not enough in your balance for this trade";
  if (/minimum value of \$?10|below this market's minimum/i.test(text)) return `$${PERP_MIN_USD} is the smallest trade`;
  if (/immediately match|no liquidity/i.test(text)) return "Nobody took the other side at that price. Nothing was traded";
  return text ? `Not traded: ${text}` : "Not traded. Try again";
}

const NO_SIGNAL = "No connection. Check your signal and try again";

type Fill = TestnetAccount["fills"][number];

export function usePhonePerp({
  coin,
  price,
  marketMax,
  practice,
}: {
  coin: string;
  /** The real market's price, for the practice run. */
  price: number | null;
  /** The real market's highest leverage. */
  marketMax: number;
  practice: boolean;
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
    const p = account?.positions.find((one) => one.coin === coin && one.size !== 0);
    if (!p || !account) return null;
    const mark = positionMark(p, tradeMark);
    const coins = Math.abs(p.size);
    const profitUsd = positionPnl(p, tradeMark);
    // The venue counts a gain on the margin the trade was entered with.
    const marginUsd = marginOf(coins * p.entryPx, p.leverage.value);
    const levels = currentTpsl(account.orders, p);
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

  // ── the account's money ──
  const accountValue = practice ? run.accountValue : (account?.accountValue ?? null);
  const availableUsd = practice ? run.availableUsd : (account?.withdrawable ?? null);
  const otherMaintenance = practice
    ? run.otherMaintenance
    : Math.max(0, (account?.maintenanceMargin ?? 0) - (position ? position.valueUsd * maintenanceRate(maxLeverage) : 0));

  // ── what has to happen before a slide can ──
  const [depositing, setDepositing] = useState(false);
  const [activating, setActivating] = useState(false);
  const [gateNote, setGateNote] = useState<string | null>(null);
  const activate = useCallback(async () => {
    if (!tester || activating) return;
    setActivating(true);
    const r = await tester.enable();
    setActivating(false);
    setGateNote(r.ok ? null : words(r.error).replace(/^Not traded/, "Not activated"));
  }, [tester, activating]);
  const listRead = markets.length > 0;
  const gate = useMemo<PerpGate | null>(() => {
    if (practice) return null;
    if (listRead && !tradableOnTestnet(coin)) return { label: "Not open yet" };
    if (!tester) return { label: "Sign in" };
    if (tester.notice) return { label: "Not available here", notice: tester.notice };
    if (activating || tester.status === "enabling") return { label: "Activating…" };
    switch (tester.status) {
      case "needs-sign-in":
        return { label: "Sign in", act: tester.signIn };
      case "needs-funding":
        return { label: "Deposit", act: () => setDepositing(true) };
      case "needs-enable":
      case "expired":
        return { label: "Activate Trading", act: () => void activate(), notice: gateNote ?? undefined };
      case "error":
        return { label: "Try again", act: source.refresh, notice: "Couldn't load your account" };
      case "enabled":
        if (state.halted) return { label: "Resume trading", act: () => void source.resume() };
        return state.enabled && tradePrice != null ? null : { label: "Loading…" };
      default:
        return { label: "Loading…" };
    }
  }, [practice, listRead, coin, tester, activating, gateNote, activate, source, state.halted, state.enabled, tradePrice]);

  // ── sending ──
  // The account as it stands, for a send that outlives the render it began in.
  const now = useRef({ account, readError: state.error });
  useEffect(() => {
    now.current = { account, readError: state.error };
  }, [account, state.error]);
  const sending = useRef(false);

  /** The account's new fills in this market since `seen`, looked for until
   *  they show or it is certain there are none. Null: the account could not
   *  be read either, so the phone has no connection. */
  const newFills = useCallback(
    async (seen: ReadonlySet<number>): Promise<Fill[] | null> => {
      let read = false;
      for (let look = 0; look < LOOKS; look++) {
        source.refresh();
        await sleep(LOOK_EVERY_MS);
        const { account: acc, readError } = now.current;
        if (!acc || acc.fillsKnown === false) continue;
        if (!readError) read = true;
        const found = acc.fills.filter((f) => f.coin === coin && f.tid != null && !seen.has(f.tid));
        if (found.length > 0) return found;
      }
      return read ? [] : null;
    },
    [coin, source]
  );
  const seenFills = () =>
    new Set((now.current.account?.fills ?? []).filter((f) => f.coin === coin).map((f) => f.tid).filter((id): id is number => id != null));

  /** One send at a time, whatever is tapped meanwhile. */
  const once = async (go: () => Promise<PerpOutcome>): Promise<PerpOutcome> => {
    if (sending.current) return { status: "refused", message: "Your last trade is still going through" };
    sending.current = true;
    try {
      return await go();
    } finally {
      sending.current = false;
    }
  };

  const doneAs = (usd: number, id: string): TradeDone => ({
    side: "buy",
    usd,
    id,
    sample: false,
    // A perp earns on both sides, at a stock's rate (D9).
    diamonds: tradeDiamonds("buy", usd, "stock"),
  });

  const open = (side: PerpSide, usd: number, exits?: PerpExits): Promise<PerpOutcome> =>
    once(async () => {
      const prior = position ? signOf(position.side) * position.coins : 0;
      /** The price a gain comes to on this trade, entered now, in the figures
       *  the venue takes. */
      const at = (gain: number | null | undefined, from: number | null) =>
        gain == null || from == null ? undefined : roundPrice(priceAtGain(side, from, gain, leverage), 0);
      if (practice) {
        if (price == null) return { status: "refused", message: "No price for this market yet" };
        await sleep(700);
        run.trade(side, usd, leverage);
        const takeProfit = at(exits?.takeProfit, price);
        const stopLoss = at(exits?.stopLoss, price);
        if (takeProfit !== undefined || stopLoss !== undefined) run.setLevels({ takeProfit, stopLoss });
        const fill: PromptFill = {
          venue: "hl-testnet",
          oid: 0,
          coin,
          side: side === "long" ? "LONG" : "SHORT",
          entryUsd: price,
          sizeUsd: usd,
          leverage,
          takeProfitUsd: takeProfit ?? null,
        };
        const turned = prior !== 0 && Math.sign(prior) !== signOf(side);
        const asset = turned ? null : practiceAsset(coin, side);
        return { status: "done", perp: { done: doneAs(usd, "practice"), fill, asset, closed: null, missed: null } };
      }
      if (gate || !tester) return { status: "refused", message: gate?.notice ?? gate?.label ?? "Sign in" };
      // The leverage first, when it is not what the account has here.
      if ((await source.readLeverage(coin)) !== leverage) {
        const set = await source.setLeverage(coin, leverage);
        const held = set.ok || (set.unknown && (await source.readLeverage(coin)) === leverage);
        if (!held) return { status: "refused", message: set.unknown ? NO_SIGNAL : words(set.error).replace(/^Not traded/, `x${leverage} not set`) };
      }
      const seen = seenFills();
      const buy = side === "long";
      let reply: PerpsReply;
      try {
        reply = await source.place({
          coin,
          side: buy ? "buy" : "sell",
          type: "market",
          price: null,
          sizeUsd: usd,
          takeProfit: at(exits?.takeProfit, tradePrice),
          stopLoss: at(exits?.stopLoss, tradePrice),
        });
      } catch {
        const found = await newFills(seen);
        if (found === null) return { status: "refused", message: NO_SIGNAL };
        if (found.length === 0) return { status: "refused", message: "Not traded. Try again" };
        reply = { ok: true, order: orderOf(found) };
      }
      const order = reply.order as FillAnswer | undefined;
      if (!reply.ok || !order) return { status: "refused", message: words(reply.error) };
      if (order.status !== "filled" || !order.avgPx) {
        // Priced to fill at once and it did not: it does not wait.
        await source.cancel(coin, order.oid).catch(() => undefined);
        return { status: "refused", message: words("could not immediately match") };
      }
      const coins = Number(order.partFilled ?? order.size);
      const entryUsd = Number(order.avgPx);
      const spent = coins * entryUsd;
      const post = fillPostTrade({ ok: true, order, coin, buy, ownAccount: true, priorSize: prior, leverage });
      const fill: PromptFill = post?.fill ?? {
        venue: "hl-testnet",
        oid: order.oid,
        coin,
        side: buy ? "LONG" : "SHORT",
        entryUsd,
        sizeUsd: spent,
        leverage,
        takeProfitUsd: null,
      };
      const refused = order.attached?.find((one) => !one.ok);
      const missed = refused ? `${refused.kind === "tp" ? "Take profit" : "Stop loss"} not set. Set it from TP/SL` : null;
      return { status: "done", perp: { done: doneAs(spent, String(order.oid)), fill, asset: post?.asset ?? null, closed: null, missed } };
    });

  const close = (size: { pct: number } | { usd: number }): Promise<PerpOutcome> =>
    once(async () => {
      if (!position) return { status: "refused", message: "Nothing is open here" };
      const share = "pct" in size ? size.pct / 100 : size.usd / position.valueUsd;
      const whole = share >= 0.9995;
      const { side, marginUsd, entryUsd, coins: open } = position;
      const closedAs = (sold: number, at: number, id: string, all = sold / open >= 0.9995): PerpOutcome => {
        const part = Math.min(1, sold / open);
        const profitUsd = signOf(side) * sold * (at - entryUsd);
        return {
          status: "done",
          perp: {
            done: doneAs(sold * at, id),
            fill: null,
            asset: null,
            closed: { side, whole: all, profitUsd, backUsd: backToBalance(marginUsd * part, profitUsd, 1) },
            missed: null,
          },
        };
      };
      if (practice) {
        if (price == null) return { status: "refused", message: "No price for this market yet" };
        await sleep(700);
        run.close(whole ? 1 : share);
        return closedAs(open * (whole ? 1 : share), price, "practice");
      }
      if (gate || !tester) return { status: "refused", message: gate?.notice ?? gate?.label ?? "Sign in" };
      const seen = seenFills();
      /** What the account's own fills say was sold, when the send's answer
       *  does not. */
      const closedByFills = async (): Promise<PerpOutcome> => {
        const found = await newFills(seen);
        if (found === null) return { status: "refused", message: NO_SIGNAL };
        if (found.length === 0) return { status: "refused", message: "Not closed. Try again" };
        const all = orderOf(found);
        return closedAs(Number(all.size), Number(all.avgPx), String(all.oid));
      };
      let reply: PerpsReply;
      try {
        reply = whole
          ? await source.close(coin)
          : await source.place({
              coin,
              side: side === "long" ? "sell" : "buy",
              type: "market",
              price: null,
              sizeUsd: position.valueUsd * share,
              reduceOnly: true,
            });
      } catch {
        return closedByFills();
      }
      if (whole) {
        const row = (reply.results as { ok: boolean; size?: string; avgPx?: string; error?: string }[] | undefined)?.[0];
        if (row?.ok) return closedAs(Number(row.size ?? open), Number(row.avgPx ?? tradePrice ?? entryUsd), "", true);
        // Filled, but not all of it: a refusal by the engine's rule (some is
        // still open), and what was sold is sold.
        if (row?.avgPx) return closedByFills();
        return { status: "refused", message: words(row?.error ?? reply.error).replace(/^Not traded/, "Not closed") };
      }
      const order = reply.order as FillAnswer | undefined;
      if (!reply.ok || !order) return { status: "refused", message: words(reply.error).replace(/^Not traded/, "Not closed") };
      if (order.status !== "filled" || !order.avgPx) {
        await source.cancel(coin, order.oid).catch(() => undefined);
        return { status: "refused", message: words("could not immediately match") };
      }
      return closedAs(Number(order.partFilled ?? order.size), Number(order.avgPx), String(order.oid));
    });

  const setLevels = async (levels: { takeProfit?: number | null; stopLoss?: number | null }): Promise<string | null> => {
    if (!position) return "Nothing is open here";
    if (practice) {
      await sleep(400);
      run.setLevels(levels);
      return null;
    }
    const p = account?.positions.find((one) => one.coin === coin && one.size !== 0);
    if (gate || !p || !account) return gate?.notice ?? gate?.label ?? "Couldn't load your account";
    const was = currentTpsl(account.orders, p);
    const want = {
      takeProfit: levels.takeProfit === undefined ? was.tp : levels.takeProfit,
      stopLoss: levels.stopLoss === undefined ? was.sl : levels.stopLoss,
    };
    try {
      const reply = await source.setTpsl(coin, want, was.ids);
      if (!reply.ok) return words(reply.error).replace(/^Not traded/, "Not set");
      const answer = reply.tpsl as { set?: { kind: "tp" | "sl"; ok: boolean; error?: string }[]; cancelError?: string } | undefined;
      const missed = answer?.set?.find((one) => !one.ok);
      if (missed) return `${missed.kind === "tp" ? "Take profit" : "Stop loss"} not set: ${withoutVenueName(missed.error ?? "try again")}`;
      return null;
    } catch {
      // No answer: the account's own orders say whether they are there.
      for (let look = 0; look < LOOKS; look++) {
        source.refresh();
        await sleep(LOOK_EVERY_MS);
        const acc = now.current.account;
        const still = acc?.positions.find((one) => one.coin === coin && one.size !== 0);
        if (!acc || !still || now.current.readError) continue;
        const is = currentTpsl(acc.orders, still);
        if (near(is.tp, want.takeProfit) && near(is.sl, want.stopLoss)) return null;
        if (look > 3) return "Not set. Try again";
      }
      return NO_SIGNAL;
    }
  };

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
    source: practice ? null : source,
    depositing,
    setDepositing,
  };
}

/** Two levels are one when they agree to the venue's five figures. */
const near = (a: number | null, b: number | null): boolean =>
  a == null || b == null ? a === b : Math.abs(a / b - 1) < 0.0001;

/** Fills of one send, read back as the answer it would have had. */
function orderOf(fills: readonly Fill[]): FillAnswer {
  const coins = fills.reduce((sum, f) => sum + f.size, 0);
  const spent = fills.reduce((sum, f) => sum + f.size * f.price, 0);
  return { status: "filled", oid: fills[0].oid ?? 0, size: String(coins), avgPx: String(spent / coins) };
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
