"use client";
// Perps order ticket, and the ONE place the pre-trade analysis is computed.
//   • usePerpsAnalysis() turns the ticket fields into the draft, runs the
//     seven-check result once and mounts the live-price / liquidation / volume
//     hooks once. The ticket's verdict strip and the pre-trade card further
//     down the column both read that same object, so they can never disagree.
//   • PerpsTicket computes, rounds and reviews an order. Whether Confirm can
//     SEND it depends on the second flag:
//       – execution off (the default): the final button is disabled and says why.
//       – execution on: Confirm order posts to this app's testnet route, which
//         signs with the server-held agent key and sends to Hyperliquid TESTNET.
// It must never report a success it did not get back from the venue, never add
// a second way to send an order, and never let the verdict block Review or
// Confirm: the check is a risk read on the user's own ticket, not a gate.
import { useMemo, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { INPUT, PILL_OFF, PILL_ON, PILL_TRACK, WELL } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Bar, Detection } from "@/features/max-ai/types";
import { VerdictBadge, type PreTradeChartInput } from "@/features/max-ai/core/PreTradeCheck";
import type { AnalysisInput } from "@/features/max-ai/core/AnalysisSections";
import {
  DEPTH_WINDOW_PCT,
  runPreTradeCheck,
  verdictBasis,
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
import { FOCUS_RING, SECTION_TITLE } from "./SidebarSection";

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
 *  ticket uses. It changes neither the side, the type nor the size, and a new
 *  ticket object always drops the ticket out of its review step, so a filled
 *  level is never confirmed unseen. The price is only used by a LIMIT order. */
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

export function PerpsTicket({
  market,
  ticket,
  onTicket,
  testnet,
  analysis,
  className,
}: {
  testnet: Testnet;
  market: PerpMarket;
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  /** From usePerpsAnalysis, called once by the column. The ticket reads the
   *  draft and the verdict from it and computes neither itself. */
  analysis: PerpsAnalysis;
  className?: string;
}) {
  // The review step belongs to the exact ticket that was reviewed. Any change
  // to the fields — typed here or written by a sibling through onTicket —
  // makes a new ticket object and so drops back to the form.
  const [reviewed, setReviewed] = useState<TicketFields | null>(null);
  const reviewing = reviewed === ticket;
  const [sending, setSending] = useState(false);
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

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={SECTION_TITLE}>Order ticket</h2>
        <span className="truncate text-[11px] font-semibold tabular-nums text-[#8b938b]">
          Up to {market.maxLeverage}× · {market.coin}-PERP
        </span>
      </div>

      {!reviewing ? (
        <>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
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
          <div className="mt-2 flex gap-1.5">
            {SIZE_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => set({ size: String(p) })}
                aria-label={`Set size to $${p}`}
                className={cn(
                  "h-8 min-w-0 flex-1 rounded-lg bg-green-500/[0.16] text-[12px] font-extrabold tabular-nums text-green-300 transition hover:bg-green-500/[0.24]",
                  FOCUS_RING
                )}
              >
                ${p}
              </button>
            ))}
          </div>
          {ready && (
            <p className="mt-2 text-[11px] tabular-nums text-[#8b938b]">
              Rounds to {contracts} {market.coin} at {fmtPrice(px)}
            </p>
          )}

          {/* The verdict in one line, from the SAME result the pre-trade card
              further down the column draws. It informs; it never disables the
              button below. */}
          <div className={cn(WELL, "mt-2.5 px-2.5 py-2")} role="group" aria-label="Pre-trade check">
            {/* One line at the column's normal width. In a narrower column the
                reason drops under the badge instead of shrinking to a few
                letters; it is still a single truncated line with the whole
                sentence in its title and in the card below. */}
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="shrink-0 whitespace-nowrap">
                <VerdictBadge verdict={check.verdict} />
              </span>
              <p
                title={check.reason}
                className="min-w-0 flex-[1_1_120px] truncate text-[11.5px] font-semibold text-[#c9d1c9]"
              >
                {check.reason}
              </p>
            </div>
            <p className="mt-1 text-[10px] font-semibold text-[#8b938b]">{verdictBasis(check)}</p>
            {check.warnings.length > 0 && (
              <p
                title={check.warnings.map((w) => w.detail).join(" ")}
                className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-[#eab308]"
              >
                <TriangleAlert size={12} aria-hidden className="shrink-0" />
                <span className="min-w-0 truncate">
                  {check.warnings[0].detail}
                  {check.warnings.length > 1 ? ` (+${check.warnings.length - 1} more)` : ""}
                </span>
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={!ready}
            onClick={() => setReviewed(ticket)}
            className={cn(
              "mt-2.5 h-11 w-full rounded-xl text-[14px] font-bold transition",
              FOCUS_RING,
              !ready
                ? "bg-[#232723] text-[#8b938b]"
                : buy
                  ? "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]"
                  : "bg-[#fb7185] text-[#450a12] hover:bg-[#fda4af]"
            )}
          >
            Review order
          </button>
        </>
      ) : (
        <div className="mt-2.5 animate-sigma-overlay-in">
          <div className={cn(WELL, "space-y-1 p-2.5 text-[12px]")}>
            {[
              ["Market", `${market.coin}-PERP`],
              ["Side", buy ? "Buy" : "Sell"],
              ["Type", ticket.type === "limit" ? "Limit" : "Market"],
              ["Price", ticket.type === "limit" ? fmtPrice(px) : `Market (mark ${fmtPrice(px)})`],
              ["Size", `${contracts} ${market.coin} · $${draft.size?.toLocaleString("en-US")}`],
              ["Stop loss", fmtPrice(draft.stop)],
              ["Target", fmtPrice(draft.target)],
              ["Sigma fee", tenthsBpToPercent(BUILDER_FEE_TENTHS_BP)],
              ["Venue", "Hyperliquid testnet"],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <span className="shrink-0 text-[#8b938b]">{k}</span>
                <span className="min-w-0 break-words text-right font-semibold tabular-nums text-white">{v}</span>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-[#8b938b]">Pre-trade check</span>
              <VerdictBadge verdict={check.verdict} />
            </div>
            <p className="text-[10px] font-semibold text-[#8b938b]">{verdictBasis(check)}</p>
            {check.verdict === "NO TRADE" && (
              <p className="text-[11px] text-[#fb7185]">{check.reason}</p>
            )}
            {/* A passing ticket can still carry a high-risk warning; it must
                reach the last screen before Confirm. */}
            {check.warnings.map((w) => (
              <p key={w.key} className="text-[11px] font-semibold text-[#eab308]">
                {w.detail}
              </p>
            ))}
          </div>
          <div className="mt-2.5 grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              onClick={() => setReviewed(null)}
              className={cn(
                "h-11 rounded-xl border border-[#232723] bg-[#161916] px-4 text-[13px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white",
                FOCUS_RING
              )}
            >
              Back
            </button>
            <button
              type="button"
              disabled={!canSend || sending}
              onClick={async () => {
                if (draft.size == null) return;
                setSending(true);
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
                    : { ok: false, text: `Order not placed — ${r.error ?? "no reason given"}` }
                );
                setSending(false);
                setReviewed(null);
              }}
              className={cn(
                "h-11 min-w-0 rounded-xl text-[14px] font-bold transition",
                FOCUS_RING,
                !canSend || sending
                  ? "bg-[#232723] text-[#8b938b]"
                  : buy
                    ? "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]"
                    : "bg-[#fb7185] text-[#450a12] hover:bg-[#fda4af]"
              )}
            >
              {sending
                ? "Sending…"
                : canSend
                  ? "Confirm order"
                  : exec.halted
                    ? "Trading is halted"
                    : "Trading not enabled yet"}
            </button>
          </div>
        </div>
      )}
      {result && (
        <p className={cn("mt-2 text-[12px] font-semibold", result.ok ? "text-white" : "text-[#fb7185]")}>
          {result.text}
        </p>
      )}
      {/* Says whether Confirm sends anything, so it is body-sized and in the
          readable grey rather than the faint one. */}
      <p className="mt-2 text-[11px] leading-snug text-[#8b938b]">
        {canSend
          ? "Confirm sends this order to Hyperliquid testnet through the test wallet's agent. Stop and target are used by the check only and are not sent."
          : exec.flagged
            ? `Nothing is sent from this ticket. ${exec.reason ?? ""}`
            : blocked
              ? "Perps trading is switched off for every region until the region list is decided. Nothing is sent from this ticket."
              : "Testnet execution is switched off. Nothing is sent from this ticket."}
      </p>
    </div>
  );
}
