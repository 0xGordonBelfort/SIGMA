"use client";
// Perps order ticket, and the ONE place the pre-trade analysis is computed.
//   • usePerpsAnalysis() turns the ticket fields into the draft, runs the
//     seven-check result once and mounts the live-price / liquidation / volume
//     hooks once. The ticket's confidence wheel and risk emblem and the
//     advanced section the ticket opens all read that same object, so they
//     can never disagree — and they work with the advanced section closed,
//     because the hooks live here and not inside it.
//   • The card reads, top to bottom: the headline row (confidence wheel, with
//     the Max AI bubble to its right), the advanced section the bubble opens,
//     the ticket controls, the Trade row (Trade + risk emblem), the quick size
//     chips, the result line and the line saying what Trade does.
//   • PerpsTicket computes and rounds an order and sends it with ONE button.
//     There is no review screen and no confirmation step (founder, 2026-11-20):
//     one click on Trade sends. Whether it CAN send depends on the second flag:
//       – execution off (the default): the button is disabled and says why.
//       – execution on: Trade posts to this app's testnet route, which signs
//         with the server-held agent key and sends to Hyperliquid TESTNET.
// It must never report a success it did not get back from the venue, never add
// a second way to send an order (only the Trade button's click handler calls
// testnet.place — no form, no Enter key, no fill-from-outside), never send
// twice for one click, and never let the verdict block or delay Trade: the
// check is a risk read on the user's own ticket, not a gate. The verdict is
// worded only inside the emblem's panel — never as a banner in the ticket.
// A size chip only fills the size field and must never reach the trade
// handler; NOTHING ABOVE THE CHIPS may change height when a chip is pressed,
// or Trade could slide under a pointer resting on a chip. Two things keep
// that true and must stay: the advanced section is a FIXED-HEIGHT box that
// scrolls inside itself (its content — warnings, check rows — does change
// with the ticket, and browser scroll anchoring is not relied on: Safari has
// none), and the "rounds to" line always holds three lines of space.
// With `maxAiSubscribed` false it must render NO Max AI output at all (no
// percentage, no emblem, no checks, no advanced section) while the controls,
// Trade, the chips and the result line work exactly as for a subscriber:
// perps trading stays free.
// User-facing copy here never names the venue; it does say "test network".
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/features/max-ai/host";
import { INPUT, PILL_OFF, PILL_ON, PILL_TRACK } from "@/features/max-ai/tokens";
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
  PERPS_TRADING_REGION,
  tenthsBpToPercent,
} from "./config";
import type { Book, PerpMarket } from "./hl/client";
import type { Testnet } from "./useTestnet";
import { readMarket } from "@/features/max-ai/core/marketRead";
import { toMarketEvents } from "@/features/max-ai/macro/fomc";
import type { MacroState } from "@/features/max-ai/macro/useMacro";
import type { MacroFeed } from "@/features/max-ai/core/analysisTypes";
import { useLiquidationHeat } from "./useLiquidationHeat";
import { useLiquidationMap } from "./useLiquidationMap";
import { useVolumeRead } from "./useVolumeRead";
import { useLivePrice } from "./useLivePrice";
import { roundPrice, roundSize } from "./hl/rounding";
import { FOCUS_RING, SECTION_TITLE, usePersistedOpen } from "./SidebarSection";
import { RiskEmblem } from "./RiskEmblem";
import { MAXAI_ADVANCED_OPEN_KEY, MaxAiHeadline } from "./MaxAiAdvanced";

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

const SIZE_PRESETS = [50, 100, 250, 500];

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
        className={cn(INPUT, disabled && "opacity-50")}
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
}

/** Owns the draft and all derived analysis for the ticket. Call it ONCE per
 *  market (the caller is keyed by market, so a switch remounts it): calling it
 *  twice would open two price sockets and could grade two different drafts. */
export function usePerpsAnalysis({
  market,
  bars,
  detections,
  patternsChecked,
  macro,
  book,
  ticket,
  equity,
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
  // The market side of the card: the tick-by-tick price, the ESTIMATED
  // liquidation map and the weighted read. None of it changes the verdict.
  const live = useLivePrice(market.coin);
  const liquidation = useLiquidationMap(market);
  // The same estimate over time, with its own range, and the market's volume
  // against its own average. Neither feeds the verdict or the market read.
  // outsideHeat: the liquidation card may show an outside source's map; every
  // reader of a dollar figure uses heat.estimate instead.
  const heat = useLiquidationHeat(market, { outsideHeat: true });
  const volume = useVolumeRead(market);
  const read = useMemo(
    () => readMarket({ bars, liquidation: liquidation.map, detections: patternsChecked ? detections : null }),
    [bars, liquidation.map, detections, patternsChecked]
  );
  return {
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

export function PerpsTicket({
  market,
  ticket,
  onTicket,
  testnet,
  analysis,
  maxAiSubscribed = true,
  advanced,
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
  /** What the Max AI bubble opens, drawn directly under the headline row. It
   *  is mounted only while open, and never for a non-subscriber. */
  advanced?: ReactNode;
  className?: string;
}) {
  // Closed by default; the stored choice arrives after hydration (never read
  // during render). A non-subscriber's section cannot be open, whatever is
  // stored.
  const [advancedStored, setAdvancedOpen] = usePersistedOpen(MAXAI_ADVANCED_OPEN_KEY, false);
  const advancedOpen = maxAiSubscribed && advanced != null && advancedStored;
  const advancedId = useId();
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
  const blocked = PERPS_TRADING_REGION === "blocked";
  // A position to grade: a sendable ticket, OR an entry with both a stop and
  // a target (levels filled in before a size is typed). Anything less gets
  // the empty ring: a percentage for an empty ticket would grade nothing.
  const graded = ready || (entry != null && draft.stop != null && draft.target != null);
  const sendable = ready && canSend && !sending && !cooling;

  // THE ONLY CALLER OF testnet.place, and only ever run from the Trade
  // button's onClick. It re-checks every guard itself rather than trusting
  // the button's disabled attribute.
  const trade = async () => {
    if (sendLock.current) return;
    if (!ready || !canSend || draft.size == null) return;
    sendLock.current = true;
    setSending(true);
    try {
      const r = await testnet.place({
        coin: market.coin,
        side: ticket.side,
        type: ticket.type,
        price: ticket.type === "limit" ? px : null,
        sizeUsd: draft.size,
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
        text: "No reply from Sigma, so it is not known whether the order was placed. Check the testnet account below before trying again.",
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

      <MaxAiHeadline
        className="mt-3"
        result={check}
        graded={graded}
        subscribed={maxAiSubscribed}
        open={advancedOpen}
        onToggle={() => setAdvancedOpen(!advancedStored)}
        controlsId={advancedId}
      />
      {/* The advanced section. Not mounted while closed; its sub-sections draw
          their own top borders, and this wrapper closes the last one off from
          the ticket controls.
          A FIXED height, scrolled inside: the content is several screens long
          and changes height with the ticket (a size chip can add a warning
          block to it). Left in the flow it would push the controls and Trade
          screens away from the wheel and move Trade whenever it grew. A fixed
          `h`, not `max-h`: short content must not let the box shrink either.
          It is focusable so the keyboard can scroll it. */}
      {advancedOpen && (
        <div
          id={advancedId}
          role="region"
          aria-label="Max AI advanced analysis"
          tabIndex={0}
          className={cn(
            "mt-3 h-[min(56vh,440px)] min-w-0 animate-sigma-overlay-in overflow-x-hidden overflow-y-auto overscroll-contain border-b border-[#232723] [scrollbar-width:thin]",
            FOCUS_RING
          )}
        >
          {advanced}
        </div>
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
                : "border border-[#232723] bg-[#161916] text-[#8b938b] hover:border-white/20 hover:text-white"
            )}
          >
            {s}
          </button>
        ))}
      </div>
      <div className={cn(PILL_TRACK, "mt-2 flex w-full")}>
        {(["limit", "market"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={ticket.type === t}
            onClick={() => set({ type: t })}
            className={cn(
              "h-7 flex-1 rounded-lg text-[12px] font-bold capitalize transition-colors duration-150",
              FOCUS_RING,
              ticket.type === t ? PILL_ON : PILL_OFF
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
          "The rounded order and the Sigma fee appear here once the ticket has a size."
        )}
      </p>

      {/* Trade, and beside it the risk emblem: the only door to the verdict in
          the ticket. The emblem is a sibling of the button, never inside it,
          and nothing about the check disables or delays the button. A
          non-subscriber gets no emblem: its panel is Max AI's check output. */}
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
          {sending
            ? "Sending…"
            : canSend
              ? "Trade"
              : exec.halted
                ? "Trading is halted"
                : "Trading not enabled yet"}
        </button>
        {maxAiSubscribed && <RiskEmblem result={check} />}
      </div>

      {/* Quick sizes, under Trade. A chip ONLY fills the size field — its
          handler is the same setter the input uses and nothing here can reach
          trade(). They are kept 12px clear of Trade and drawn quieter than it,
          so the two are distinct targets. */}
      <div className="mt-3 flex gap-1.5" role="group" aria-label="Quick sizes">
        {SIZE_PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => set({ size: String(p) })}
            aria-label={`Set size to $${p}`}
            aria-pressed={ticket.size === String(p)}
            className={cn(
              "h-7 min-w-0 flex-1 rounded-lg border text-[12px] font-bold tabular-nums transition-colors duration-150",
              FOCUS_RING,
              ticket.size === String(p)
                ? "border-white/25 bg-[#1e221e] text-white"
                : "border-[#232723] bg-[#161916] text-[#c9d1c9] hover:border-white/20 hover:text-white"
            )}
          >
            ${p}
          </button>
        ))}
      </div>

      {result && (
        <p
          role="status"
          className={cn("mt-2 text-[12px] font-semibold", result.ok ? "text-white" : "text-[#fb7185]")}
        >
          {result.text}
        </p>
      )}
      {/* Says whether Trade sends anything, and that it does so at once, so it
          is body-sized and in the readable grey rather than the faint one. */}
      <p className="mt-2 text-[11px] leading-snug text-[#8b938b]">
        {canSend
          ? "Trade sends this order straight away on the test network. There is no confirmation step. Stop and target are used by the checks only and are not sent."
          : exec.halted
            ? "Trading is halted. Nothing is sent from this ticket until it is resumed in the testnet account below."
            : exec.flagged
              ? `Nothing is sent from this ticket. ${withoutVenueName(exec.reason ?? "")}`.trim()
              : blocked
                ? "Perps trading is switched off for every region until the region list is decided. Nothing is sent from this ticket."
                : "Testnet execution is switched off. Nothing is sent from this ticket."}
      </p>
    </div>
  );
}
