"use client";
// Perps order ticket, and the ONE place the pre-trade analysis is computed.
//   • usePerpsAnalysis() turns the ticket fields into the draft, runs the
//     seven-check result once and mounts the liquidation / volume hooks once
//     (the live price is mounted by the tab and handed in). The ticket's
//     confluence wheel and risk emblem and the advanced section the ticket
//     opens all read that same object, so they can never disagree — and they
//     work with the advanced section closed, because the hooks live here and
//     not inside it.
//   • TWO SEPARATE FIGURES: the wheel is the CONFLUENCE score — the market
//     read measured against the ticket's side, from the entry (and the target
//     when there is one on the ticket's side of it). The market-read badge is
//     the market's OWN read and never takes the ticket's path. The risk checks (stop loss, 2:1, size risk, …) are
//     behind the emblem only. The stop loss and the size reach the checks and
//     never the read.
//   • The card reads, top to bottom: the top row (risk emblem, confluence
//     wheel, market-read badge above the Max AI switch), the high-risk notice,
//     the advanced section the switch opens, the ticket controls, the Trade
//     row (Trade + the quick-buy bolt), the size chips and the result line.
//   • PerpsTicket computes and rounds an order and sends it through ONE
//     function, trade(). There is no review screen and no confirmation step
//     (founder, 2026-11-20): one click on Trade sends. Whether it CAN send
//     depends on the second flag:
//       – execution off (the default): the button is disabled and says why.
//       – execution on: Trade posts to this app's testnet route, which signs
//         with the server-held agent key and sends to the TEST network.
// It must never report a success it did not get back from the venue, never
// call testnet.place anywhere but inside trade() (no form, no Enter key, no
// fill-from-outside), never send twice for one click, and never let the checks
// block or delay Trade: they are a risk read on the user's own ticket, not a
// gate. No verdict is worded anywhere in the ticket.
// SIZE CHIPS: with instant buy OFF (the default) a chip only fills the size
// field and must never reach trade(). With instant buy ON (a stored quick-buy
// setting the user switched on in the bolt's modal) a chip sets the size AND
// calls the same trade() with that size, behind every guard Trade has; such a
// chip carries a bolt and says "Send … now", so it never looks like one that
// only fills.
// NOTHING ABOVE THE CHIPS may change height when a chip is pressed, or Trade
// could slide under a pointer resting on a chip. Three things keep that true
// and must stay: the advanced section is a FIXED-HEIGHT box that scrolls
// inside itself (browser scroll anchoring is not relied on: Safari has none),
// the high-risk notice has a FIXED-HEIGHT slot whose presence does not depend
// on the size, and the "rounds to" line always holds three lines of space.
// SINGLE COLUMN (under the tab grid's `lg`): the advanced section is not above
// Trade at all — the tab hands over `advancedHost`, a card after the order
// book, and the SAME single instance is portalled into it at natural height.
// Nothing it does can move Trade there, so it needs no fixed height.
// With `maxAiSubscribed` false it must render NO Max AI output at all (no
// percentage, no badge, no emblem, no checks, no advanced section) while the
// controls, Trade, the chips and the result line work exactly as for a
// subscriber: perps trading stays free.
// User-facing copy here never names the venue; it does say "test network".
// Surfaces are the house ones, the same as the rest of the tab
// (columnTheme.ts).
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Zap } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { PILL_OFF } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Bar, Detection } from "@/features/max-ai/types";
import type { PreTradeChartInput } from "@/features/max-ai/core/PreTradeCheck";
import type { AnalysisInput } from "@/features/max-ai/core/AnalysisSections";
import {
  DEPTH_WINDOW_PCT,
  runPreTradeCheck,
  type CheckResult,
  type TradeDraft,
} from "@/features/max-ai/core/riskCheck";
import {
  BUILDER_FEE_TENTHS_BP,
  tenthsBpToPercent,
} from "./config";
import type { Book, PerpMarket } from "./hl/client";
import type { Testnet } from "./useTestnet";
import { pathForTicket, readMarket, type MarketRead } from "@/features/max-ai/core/marketRead";
import { toMarketEvents } from "@/features/max-ai/macro/fomc";
import type { MacroState } from "@/features/max-ai/macro/useMacro";
import type { MacroFeed } from "@/features/max-ai/core/analysisTypes";
import { useLiquidationHeat } from "./useLiquidationHeat";
import { useLiquidationMap } from "./useLiquidationMap";
import { useVolumeRead } from "./useVolumeRead";
import type { LivePriceFeed } from "./useLivePrice";
import { roundPrice, roundSize } from "./hl/rounding";
import { useMaxAi } from "@/features/max-ai/core/MaxAiProvider";
import { SoftWarnings } from "@/features/max-ai/core/variants/parts";
import {
  COLUMN_INPUT,
  COLUMN_PILL_ON,
  COLUMN_PILL_TRACK,
  FOCUS_RING,
  SECTION_TITLE,
  usePersistedOpen,
} from "./SidebarSection";
import { MAXAI_ADVANCED_OPEN_KEY, MaxAiTopRow } from "./MaxAiAdvanced";
import { QUICK_BUY_MAX_USD, QuickBuyButton, useQuickBuy } from "./QuickBuy";

export interface TicketFields {
  side: "buy" | "sell";
  type: "limit" | "market";
  price: string;
  size: string;
  stop: string;
  target: string;
}

export const EMPTY_TICKET: TicketFields = {
  side: "buy",
  type: "limit",
  price: "",
  size: "",
  stop: "",
  target: "",
};

const num = (s: string) => {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

function Field({
  label,
  value,
  onChange,
  disabled,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block truncate text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
        {label}
      </span>
      <input
        inputMode="decimal"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
        className={cn(COLUMN_INPUT, disabled && "opacity-50")}
      />
    </label>
  );
}

/** A level as the text a ticket field holds: plain decimals, never an
 *  exponent (the fields accept digits and one dot only). */
const levelText = (n: number) =>
  Number.isFinite(n) && n > 0 ? n.toFixed(8).replace(/\.?0+$/, "") : "";

/** THE SEAM FOR FILLING THE TICKET FROM OUTSIDE (e.g. an analysis-levels box).
 *  Returns a new TicketFields with the given levels written in; a level left
 *  out or null is not touched. Hand the result to the same `onTicket` the
 *  ticket uses. It changes neither the side, the type nor the size. Filling
 *  the fields SENDS NOTHING: there is no review step any more, and the only
 *  thing that sends an order is a click on the ticket's Trade button, which
 *  sends whatever the fields hold at that moment. The price is only used by a
 *  LIMIT order. */
export function withTicketLevels(
  ticket: TicketFields,
  levels: { price?: number | null; stop?: number | null; target?: number | null }
): TicketFields {
  return {
    ...ticket,
    ...(levels.price != null ? { price: levelText(levels.price) } : {}),
    ...(levels.stop != null ? { stop: levelText(levels.stop) } : {}),
    ...(levels.target != null ? { target: levelText(levels.target) } : {}),
  };
}

/** Everything derived from one ticket on one market. Computed once per render
 *  of the column and read by both the ticket and the pre-trade card. */
export interface PerpsAnalysis {
  /** The ticket fields as numbers. */
  draft: TradeDraft;
  /** The seven-check result. The single source of the verdict. */
  check: CheckResult;
  /** Ready to pass to <PreTradeCheck chart>. */
  chart: PreTradeChartInput;
  /** Ready to pass to <PreTradeCheck analysis>. `heat` is the whole return of
   *  useLiquidationHeat, so fields added to it flow through untouched. */
  analysis: AnalysisInput;
  /** True while an input of the market read is still arriving (the candles,
   *  the liquidation estimate or the macro feed). The confluence wheel shows
   *  its loader for this, when the ticket has an entry. */
  readPending: boolean;
  /** The read the confluence WHEEL scores. `analysis.read` is the market's
   *  own read (the badge, the Confluences section); this one measures the
   *  liquidation signal along the ticket's entry-to-target path when the
   *  ticket has a target on its own side of the entry, and is otherwise the
   *  very same object as `analysis.read`. */
  confluenceRead: MarketRead;
}

/** Owns the draft and all derived analysis for the ticket. Call it ONCE per
 *  market (the caller is keyed by market, so a switch remounts it): calling it
 *  twice would run the liquidation hooks twice and could grade two different
 *  drafts. The live price is NOT mounted here: the tab mounts useLivePrice
 *  once per market (its main chart needs the same value) and passes it in. */
export function usePerpsAnalysis({
  market,
  bars,
  detections,
  patternsChecked,
  macro,
  book,
  ticket,
  equity,
  live,
  barsLoading = false,
}: {
  market: PerpMarket;
  /** Live candles from the tab's own feed; the card's chart draws these. */
  bars: Bar[];
  detections: Detection[];
  /** False when there were too few closed candles to look for patterns. */
  patternsChecked: boolean;
  /** The tab's macro feed (the Fed calendar), shared across market switches. */
  macro: { feed: MacroFeed | null; state: MacroState };
  /** Live order book, for the liquidity and spread check. */
  book: Book | null;
  /** The ticket fields: the single source of the draft. */
  ticket: TicketFields;
  /** The test wallet's account value, for the size-risk check. Null when
   *  there is no account: the check then reads "not checked". */
  equity: number | null;
  /** The tab's single useLivePrice(market.coin) result. */
  live: LivePriceFeed;
  /** True while the tab's candles for this market are still loading. */
  barsLoading?: boolean;
}): PerpsAnalysis {
  const draft: TradeDraft = useMemo(
    () => ({
      side: ticket.side,
      type: ticket.type,
      price: num(ticket.price),
      size: num(ticket.size),
      stop: num(ticket.stop),
      target: num(ticket.target),
    }),
    [ticket]
  );
  // Liquidity reads the live order book, on the side this order takes.
  const bookSnap = useMemo(() => {
    const bid = book?.bids[0]?.px;
    const ask = book?.asks[0]?.px;
    if (!book || !bid || !ask) return null;
    // The side this order takes: a buy lifts asks, a sell hits bids.
    const takes = ticket.side === "buy" ? book.asks : book.bids;
    const touch = ticket.side === "buy" ? ask : bid;
    const depthUsd = takes
      .filter((l) => (Math.abs(l.px - touch) / touch) * 100 <= DEPTH_WINDOW_PCT)
      .reduce((sum, l) => sum + l.px * l.sz, 0);
    return { bid, ask, depthUsd };
  }, [book, ticket.side]);
  // Scheduled macro events come from the Fed's own calendar (server route).
  // Until the feed has loaded the news check reads "not checked".
  const events = useMemo(
    () => (macro.feed ? toMarketEvents(macro.feed.events, Date.now()) : null),
    [macro.feed]
  );
  const check = useMemo(
    () => runPreTradeCheck(draft, { bars, events, equity, book: bookSnap }),
    [draft, bars, events, equity, bookSnap]
  );
  // The market side of the card: the tick-by-tick price (from the tab), the
  // ESTIMATED liquidation map and the weighted read. None of it changes the
  // verdict.
  const liquidation = useLiquidationMap(market);
  // The same estimate over time, with its own range, and the market's volume
  // against its own average. Neither feeds the verdict or the market read.
  // outsideHeat: the liquidation card may show an outside source's map; every
  // reader of a dollar figure uses heat.estimate instead.
  const heat = useLiquidationHeat(market, { outsideHeat: true });
  const volume = useVolumeRead(market);
  // TWO READS, on purpose.
  // `read` is the MARKET's own read: no path, nothing from the ticket. The
  // BULLISH / BEARISH badge, the Confluences summary and the signal list show
  // this one, so a target the user types can never change what "the market
  // leans" says.
  const fearGreed = macro.feed?.fearGreed ?? null;
  const predictions = macro.feed?.predictions ?? null;
  const read = useMemo(
    () =>
      readMarket({
        bars,
        liquidation: liquidation.map,
        detections: patternsChecked ? detections : null,
        // The macro feed's sentiment index, when the feed carries one. Null
        // (feed not loaded, or no index in it) is "no data" to the read.
        fearGreed,
        // The prediction-market signal, from the same macro feed.
        predictions,
      }),
    [bars, liquidation.map, detections, patternsChecked, fearGreed, predictions]
  );
  // `confluenceRead` is the read the WHEEL scores: the same signals, with the
  // liquidation signal measured along the ticket's path once there is a
  // target ON THE TICKET'S SIDE of the entry (pathForTicket; a wrong-side or
  // half-typed target is no path). Without one it IS `read` — same object.
  // The entry is the one the ticket itself uses: the market's mark for a
  // market ticket, NOT the tick-by-tick mid, which would re-run the read ten
  // times a second and let a cluster beside the entry flicker the score.
  // The stop loss is deliberately not handed over: it is risk management.
  const pathEntry = draft.type === "market" ? market.markPx : draft.price;
  const path = useMemo(() => pathForTicket(draft.side, pathEntry, draft.target), [draft.side, pathEntry, draft.target]);
  const confluenceRead = useMemo(
    () =>
      path
        ? readMarket({
            bars,
            liquidation: liquidation.map,
            detections: patternsChecked ? detections : null,
            fearGreed,
            predictions,
            path,
          })
        : read,
    [read, path, bars, liquidation.map, detections, patternsChecked, fearGreed, predictions]
  );
  return {
    confluenceRead,
    readPending: barsLoading || liquidation.state === "loading" || macro.state === "loading",
    draft,
    check,
    chart: {
      bars,
      detections,
      liquidation: liquidation.map,
      liquidationState: liquidation.state,
      livePrice: live.price.mid ?? live.price.mark,
      // `live` says these are real venue candles, not demo. `stale` says the
      // tick socket is down, so the price shown may be old.
      live: true,
      stale: !live.connected,
      symbol: `${market.coin}-PERP`,
    },
    analysis: { read, liquidation, macro, heat, volume },
  };
}

/** Server and venue messages can name the venue; user-facing copy must not.
 *  The words are otherwise left exactly as they came back. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

/** How long Trade stays locked AFTER the reply to a send has landed. With no
 *  review step, nothing else stands between a late second click and a second
 *  identical order: the second half of a double click can arrive after a fast
 *  reply (an OS double click may be ~500 ms apart). Longer than that, short
 *  enough that a deliberate second order is not held up. */
const REARM_MS = 800;
/** How long the single column's cards ignore the pointer after the "Advanced"
 *  chevron scrolls it (see scrollToAdvanced): longer than the smooth scroll
 *  (about half a second) and than the gap between the taps of a double tap. */
const SETTLE_MS = 700;

export function PerpsTicket({
  market,
  ticket,
  onTicket,
  testnet,
  analysis,
  maxAiSubscribed = true,
  advanced,
  advancedHost,
  className,
}: {
  testnet: Testnet;
  market: PerpMarket;
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  /** From usePerpsAnalysis, called once by the column. The ticket reads the
   *  draft and the check result from it and computes neither itself. */
  analysis: PerpsAnalysis;
  /** The subscription gate, decided by the tab (PerpsTab) and only passed
   *  through here. False: no Max AI output is rendered anywhere in the ticket.
   *  It never changes what Trade, the fields or the chips do. */
  maxAiSubscribed?: boolean;
  /** What the Max AI switch opens, drawn under the top row. It is mounted
   *  only while open, and never for a non-subscriber or with Max AI off. */
  advanced?: ReactNode;
  /** Where the advanced section is drawn. Left out (undefined): under the top
   *  row, in its fixed-height box — the desktop layout. Given: the tab is a
   *  single column and the section belongs in that element (a card after the
   *  order book), at natural height; null means the element is not in the DOM
   *  yet, and the section is then drawn nowhere rather than inline. Either
   *  way exactly one instance is mounted. */
  advancedHost?: HTMLElement | null;
  className?: string;
}) {
  // Closed by default; the stored choice arrives after hydration (never read
  // during render). Turning Max AI on opens it, turning it off closes it, and
  // the "Advanced" chevron collapses it while Max AI stays on. A
  // non-subscriber's section cannot be open, whatever is stored.
  const [advancedStored, setAdvancedOpen] = usePersistedOpen(MAXAI_ADVANCED_OPEN_KEY, false);
  const { enabled: maxAiOn } = useMaxAi();
  // Max AI output exists only for a subscriber with the switch on.
  const maxAiLive = maxAiSubscribed && maxAiOn;
  const advancedOpen = maxAiLive && advanced != null && advancedStored;
  const advancedId = useId();
  const advancedTitleId = useId();
  const advancedDetached = advancedHost !== undefined;
  // In the single column the section opens a card further down the page, out
  // of sight of the chevron that opened it. Opening it FROM THE CHEVRON brings
  // that card to the top so the reader sees where it went. The request is a
  // ref set in the click and served in an effect, once the card has content;
  // nothing else (the Max AI switch, a stored choice, a resize) scrolls.
  // ORDER SAFETY: that scroll moves the whole column under the finger that
  // just pressed the chevron — Trade and the size chips pass under it on the
  // way, and a control of the card comes to rest there — so a double tap could
  // press something the reader never aimed at. For SETTLE_MS (the scroll and a
  // double tap's second press both fit in it) the column's cards take no
  // pointer input: the tab's column reads `data-settling` (PerpsTab.tsx). The
  // host's parent IS that column. The keyboard is not affected.
  const scrollToAdvanced = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!scrollToAdvanced.current) return;
    if (!advancedOpen || !advancedHost) {
      // Closed again before it could be served: drop the request.
      if (!advancedOpen) scrollToAdvanced.current = false;
      return;
    }
    scrollToAdvanced.current = false;
    const column = advancedHost.parentElement;
    if (column) {
      column.dataset.settling = "";
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => {
        settleTimer.current = null;
        delete column.dataset.settling;
      }, SETTLE_MS);
    }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    advancedHost.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  }, [advancedOpen, advancedHost]);
  // The guard must not outlive the ticket (a market switch remounts it) or
  // the single column (the host goes away at desktop width).
  useEffect(
    () => () => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = null;
      if (advancedHost?.parentElement) delete advancedHost.parentElement.dataset.settling;
    },
    [advancedHost]
  );
  const quickBuy = useQuickBuy().settings;
  const [sending, setSending] = useState(false);
  // One click, one order. State updates too late to stop a double click (both
  // clicks can run before the re-render that disables the button), so the
  // lock is a ref set synchronously at the top of the handler.
  const sendLock = useRef(false);
  // The lock outlives the request by REARM_MS (see there). `cooling` is the
  // same fact as state, so the button is drawn disabled for that time.
  const [cooling, setCooling] = useState(false);
  const rearmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (rearmTimer.current) clearTimeout(rearmTimer.current);
    },
    []
  );
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const exec = testnet.state;
  const canSend = exec.enabled && !exec.halted;
  const set = (patch: Partial<TicketFields>) => onTicket({ ...ticket, ...patch });
  const { draft, check } = analysis;

  // What Hyperliquid would actually accept: 5 significant figures and at most
  // (6 − szDecimals) decimals on the price, szDecimals on the size.
  const entry = draft.type === "market" ? market.markPx : draft.price;
  const px = entry != null ? roundPrice(entry, market.szDecimals) : null;
  const contracts =
    draft.size != null && entry != null ? roundSize(draft.size / entry, market.szDecimals) : null;
  const ready = draft.size != null && px != null && contracts != null && contracts > 0;
  const buy = ticket.side === "buy";
  // AN ENTRY is all the confluence wheel and the market-read badge need: a
  // side (always set) plus a market order or a limit price. No size, stop or
  // target. Without one the wheel is the empty ring.
  const hasEntry = entry != null && entry > 0;
  const sendable = ready && canSend && !sending && !cooling;
  // Whether a size chip SENDS. Instant buy alone is not enough: with trading
  // halted or not enabled, or a limit ticket that has no valid price yet, a
  // chip can only fill the size — and then it must not be named or drawn as
  // a sender. (px is the mark for a market ticket, the typed price for a
  // limit one.) trade() re-checks all of this itself.
  const chipSends = quickBuy.instant && canSend && px != null;
  // While a chip-sent order is in flight or cooling down, a chip press would
  // be dropped by trade()'s lock, and filling the size then would show a size
  // that is not the one sent. The chips are held (aria-disabled, so a
  // keyboard user's focus is not thrown away) for that time.
  const chipsHeld = chipSends && (sending || cooling);

  // THE ONLY CALLER OF testnet.place. It is run from the Trade button's
  // onClick and — only while instant buy is on — from a size chip's onClick,
  // which passes the chip's size as `sizeOverride` because the ticket's own
  // size field has not re-rendered yet. It re-checks every guard itself rather
  // than trusting a button's disabled attribute, and an override must also be
  // a positive size within the per-order cap and round to a real order on
  // this ticket (so a limit ticket with no valid price sends nothing).
  const trade = async (sizeOverride?: number) => {
    if (sendLock.current) return;
    if (!canSend) return;
    let sizeUsd: number;
    if (sizeOverride === undefined) {
      if (!ready || draft.size == null) return;
      sizeUsd = draft.size;
    } else {
      if (!Number.isFinite(sizeOverride) || sizeOverride <= 0 || sizeOverride > QUICK_BUY_MAX_USD) return;
      if (px == null || entry == null) return;
      const rounded = roundSize(sizeOverride / entry, market.szDecimals);
      if (!(rounded > 0)) return;
      sizeUsd = sizeOverride;
    }
    sendLock.current = true;
    setSending(true);
    try {
      const r = await testnet.place({
        coin: market.coin,
        side: ticket.side,
        type: ticket.type,
        price: ticket.type === "limit" ? px : null,
        sizeUsd,
      });
      const o = r.order as
        | { status: string; size: string; price: string; avgPx?: string }
        | undefined;
      setResult(
        r.ok && o
          ? {
              ok: true,
              text:
                o.status === "filled"
                  ? `Filled ${o.size} ${market.coin} at ${fmtPrice(Number(o.avgPx))} on testnet.`
                  : `Resting on testnet: ${o.size} ${market.coin} at ${fmtPrice(Number(o.price))}.`,
            }
          : { ok: false, text: `Order not placed — ${withoutVenueName(r.error ?? "no reason given")}` }
      );
    } catch {
      // The request itself failed, so there is no answer either way. Saying
      // "not placed" here would be a guess.
      setResult({
        ok: false,
        text: "No reply from Sigma, so it is not known whether the order was placed. The testnet balance menu at the top lists open orders and fills.",
      });
    } finally {
      // The reply is in, so the label and the result line say so now — but
      // the lock itself is only released after the cool-down.
      setSending(false);
      setCooling(true);
      rearmTimer.current = setTimeout(() => {
        rearmTimer.current = null;
        sendLock.current = false;
        setCooling(false);
      }, REARM_MS);
    }
  };

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={SECTION_TITLE}>Order ticket</h2>
        <span className="truncate text-[11px] font-semibold tabular-nums text-[#8b938b]">
          Up to {market.maxLeverage}× · {market.coin}-PERP
        </span>
      </div>

      <MaxAiTopRow
        className="mt-3"
        result={check}
        hasEntry={hasEntry}
        side={ticket.side}
        read={analysis.analysis.read}
        confluenceRead={analysis.confluenceRead}
        pending={analysis.readPending}
        subscribed={maxAiSubscribed}
        advancedOpen={advancedOpen}
        onAdvancedToggle={() => {
          scrollToAdvanced.current = advancedDetached && !advancedStored;
          setAdvancedOpen(!advancedStored);
        }}
        // Turning Max AI on opens the advanced section. Turning it off needs
        // no write: the section is closed while Max AI is off.
        onEnabledChange={(on) => {
          if (on) setAdvancedOpen(true);
        }}
        controlsId={advancedId}
      />
      {/* The high-risk notice, directly under the top row. A FIXED-HEIGHT
          slot, scrolled inside: the notice comes and goes with the SIZE (a
          chip press can raise it), so left in the flow it would move Trade
          under a pointer resting on a chip. The slot itself is there whenever
          the ticket has a stop — every warning today needs one (size risk
          measures a stop-out) and a chip cannot add or remove a stop, so a
          chip press never adds or removes the slot. A future warning that
          does not need a stop must be given a slot rule of its own before it
          ships. Max AI output: not rendered for a non-subscriber or when off. */}
      {maxAiLive && (draft.stop != null || check.warnings.length > 0) && (
        <div
          role={check.warnings.length > 0 ? "region" : undefined}
          aria-label={check.warnings.length > 0 ? "High-risk notice" : undefined}
          tabIndex={check.warnings.length > 0 ? 0 : undefined}
          className={cn(
            // `relative`: see the advanced box below.
            "relative mt-2 h-[92px] min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg [scrollbar-width:thin]",
            FOCUS_RING
          )}
        >
          {check.warnings.length > 0 ? (
            <SoftWarnings result={check} />
          ) : (
            <p className="flex h-full items-center rounded-lg border border-dashed border-[#232723] px-2.5 text-[11px] leading-snug text-[#8b938b]">
              A high-risk notice is shown here when the size-risk check flags this ticket.
            </p>
          )}
        </div>
      )}
      {/* The advanced section. Not mounted while closed; its sub-sections draw
          their own top borders, and this wrapper closes the last one off from
          the ticket controls.
          A FIXED height, scrolled inside: the content is several screens long
          and changes height with the ticket (a size chip can add a warning
          block to it). Left in the flow it would push the controls and Trade
          screens away from the wheel and move Trade whenever it grew. A fixed
          `h`, not `max-h`: short content must not let the box shrink either.
          It is focusable so the keyboard can scroll it.
          `relative` makes this box the containing block of what is inside it.
          Without it every absolutely positioned `sr-only` span in the
          sections is laid out against the column's scroller instead, escapes
          this box's clip, and adds thousands of pixels of empty scroll under
          the last card. */}
      {advancedOpen && !advancedDetached && (
        <div
          id={advancedId}
          role="region"
          aria-label="Max AI advanced analysis"
          tabIndex={0}
          className={cn(
            "relative mt-3 h-[min(56vh,440px)] min-w-0 animate-sigma-overlay-in overflow-x-hidden overflow-y-auto overscroll-contain border-b border-[#232723] [scrollbar-width:thin]",
            FOCUS_RING
          )}
        >
          {advanced}
        </div>
      )}
      {/* The same section in the single column: portalled into the tab's host
          card (after the order book), with a title because it no longer sits
          under the row that named it. Natural height — nothing but the Signals
          and automation cards is below it. Still one instance: this branch
          and the one above are never both taken. */}
      {advancedOpen &&
        advancedHost != null &&
        createPortal(
          <div
            id={advancedId}
            role="region"
            aria-labelledby={advancedTitleId}
            className="relative min-w-0 animate-sigma-overlay-in"
          >
            <h2 id={advancedTitleId} className={cn(SECTION_TITLE, "pb-3")}>
              Max AI analysis
            </h2>
            {advanced}
          </div>,
          advancedHost
        )}

      <div className="mt-3 grid grid-cols-2 gap-2">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={ticket.side === s}
            onClick={() => set({ side: s })}
            className={cn(
              "h-9 rounded-xl text-[13px] font-extrabold uppercase tracking-wide transition",
              FOCUS_RING,
              ticket.side === s
                ? s === "buy"
                  ? "bg-[#4ade80] text-[#052e16]"
                  : "bg-[#fb7185] text-[#450a12]"
                : "border border-[#232723] bg-[#1e221e] text-[#8b938b] hover:border-white/20 hover:text-white"
            )}
          >
            {s}
          </button>
        ))}
      </div>
      <div className={cn(COLUMN_PILL_TRACK, "mt-2 flex w-full")}>
        {(["limit", "market"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={ticket.type === t}
            onClick={() => set({ type: t })}
            className={cn(
              "h-7 flex-1 rounded-lg text-[12px] font-bold capitalize transition-colors duration-150",
              FOCUS_RING,
              ticket.type === t ? COLUMN_PILL_ON : PILL_OFF
            )}
          >
            {t}
          </button>
        ))}
      </div>
      {/* Plain inputs, deliberately NOT inside a form: pressing Enter in a
          field must never send an order. */}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Field
          label="Limit price"
          value={ticket.type === "market" ? "" : ticket.price}
          onChange={(v) => set({ price: v })}
          disabled={ticket.type === "market"}
          placeholder={ticket.type === "market" ? "Market" : "0.00"}
        />
        <Field label="Size (USD)" value={ticket.size} onChange={(v) => set({ size: v })} placeholder="0" />
        <Field label="Stop loss" value={ticket.stop} onChange={(v) => set({ stop: v })} placeholder="Optional" />
        <Field label="Target" value={ticket.target} onChange={(v) => set({ target: v })} placeholder="Optional" />
      </div>
      {/* With no review screen, this line is where the rounded order and the
          fee are shown before the click. Three lines of space are held even
          when it has nothing to say: the chips sit under Trade, and a line
          appearing or wrapping here on a chip press would slide Trade down
          under the pointer. Three, not two: at a 280px column the market
          wording already fills two lines for BTC, and a longer coin name or
          size would wrap to a third. The market wording is kept short for
          the same reason. */}
      <p className="mt-2 min-h-[48px] text-[11px] leading-4 tabular-nums text-[#8b938b]">
        {ready ? (
          <>
            Rounds to {contracts} {market.coin} at{" "}
            {ticket.type === "market" ? `market, now about ${fmtPrice(px)}` : fmtPrice(px)} · Sigma fee{" "}
            {tenthsBpToPercent(BUILDER_FEE_TENTHS_BP)}
          </>
        ) : (
          // Empty on purpose: the space is held so Trade does not move, and no
          // helper sentence is shown around the button (founder, 2026-11-21).
          null
        )}
      </p>

      {/* Trade, and beside it the quick-buy bolt, the same height. The bolt
          only opens the quick-buy settings; it is a sibling of the button,
          never inside it, and it can never send. Nothing about the checks
          disables or delays Trade. */}
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          disabled={!sendable}
          // Only a single, deliberate click sends. `detail` counts clicks in
          // a burst: 2+ is the tail of a double or triple click and is dropped
          // (a keyboard press reports 0 and goes through).
          onClick={(e) => {
            if (e.detail > 1) return;
            void trade();
          }}
          // Holding Enter down auto-repeats, and each repeat would be a fresh
          // click the moment the button re-arms. One key press, one order.
          onKeyDown={(e) => {
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
          aria-label={
            canSend && !sending ? `Trade: ${buy ? "buy" : "sell"} ${market.coin}` : undefined
          }
          className={cn(
            "h-11 min-w-0 flex-1 rounded-xl px-2 text-[14px] font-bold transition",
            FOCUS_RING,
            !sendable
              ? "bg-[#232723] text-[#8b938b]"
              : buy
                ? "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]"
                : "bg-[#fb7185] text-[#450a12] hover:bg-[#fda4af]"
          )}
        >
          {/* One word, in every state (founder, 2026-11-21). Why it is greyed
              out is carried by the testnet badge up top, never by a caption. */}
          Trade
        </button>
        <QuickBuyButton />
      </div>

      {/* Quick sizes, under Trade, from the quick-buy presets. Kept 12px clear
          of Trade and drawn as a faint green fill, clearly lighter than the
          solid Trade button, so the two are distinct targets.
          INSTANT BUY OFF (the default): a chip ONLY fills the size field — the
          same setter the input uses — and trade() is not called.
          INSTANT BUY ON: the chip fills the size and calls the SAME trade()
          as the Trade button, with the chip's size. Every guard in trade()
          applies (the synchronous lock, the cool-down, canSend), a burst or a
          held key sends once, and nothing is sent unless the ticket would be
          sendable with that size. The chip then carries a bolt and its name
          says it sends, so it never looks like one that only fills. */}
      <div className="mt-3 flex gap-1.5" role="group" aria-label={chipSends ? "Quick sizes. Instant buy is on." : "Quick sizes"}>
        {quickBuy.presets.map((p, i) => {
          const text = String(p);
          const picked = ticket.size === text;
          return (
            <button
              key={i}
              type="button"
              data-size-chip={chipSends ? "instant" : "fill"}
              aria-disabled={chipsHeld || undefined}
              onClick={(e) => {
                if (chipsHeld) return;
                set({ size: text });
                if (!chipSends) return;
                // The tail of a double or triple click is dropped, as on
                // Trade (a keyboard press reports 0 and goes through).
                if (e.detail > 1) return;
                void trade(p);
              }}
              // One key press, one order: a held key must not repeat it.
              onKeyDown={(e) => {
                if (chipSends && e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
              }}
              aria-label={
                chipSends ? `Send a ${text} dollar ${buy ? "buy" : "sell"} now` : `Set size to $${text}`
              }
              aria-pressed={picked}
              className={cn(
                // 40px tall under the tab's `lg`, where they are touch targets.
                "flex h-7 min-w-0 flex-1 items-center justify-center gap-0.5 rounded-lg bg-green-500/[0.16] px-1 text-[12px] font-bold tabular-nums text-green-300 transition-colors duration-150 hover:bg-green-500/[0.24] max-lg:h-10",
                FOCUS_RING,
                // The picked chip is outlined as well as tinted.
                picked && "bg-green-500/[0.28] shadow-[inset_0_0_0_1px_rgba(134,239,172,0.7)]",
                chipsHeld && "cursor-default opacity-50 hover:bg-green-500/[0.16]"
              )}
            >
              {chipSends && <Zap size={10} aria-hidden className="shrink-0 fill-current" />}
              <span className="truncate">${text}</span>
            </button>
          );
        })}
      </div>
      {result && (
        <p
          role="status"
          className={cn("mt-2 text-[12px] font-semibold", result.ok ? "text-white" : "text-[#fb7185]")}
        >
          {result.text}
        </p>
      )}
      {/* NO CAPTION HERE. Nothing is written under the Trade button or the
          chips: no "sends to", no "no confirmation" line, no helper text. The
          testnet badge at the top of the tab already says execution is on. Do
          not re-add one when editing this component. */}
    </div>
  );
}
