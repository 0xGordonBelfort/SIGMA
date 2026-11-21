"use client";
// Perps order ticket + pre-trade check. The ticket computes, rounds and
// reviews an order. Whether Confirm can SEND it depends on the second flag:
//   • execution off (the default): the final button is disabled and says why.
//   • execution on: Confirm order posts to this app's testnet route, which
//     signs with the server-held agent key and sends to Hyperliquid TESTNET.
// It never reports a success it did not get back from the venue.
import { useMemo, useState } from "react";
import { cn } from "@/features/max-ai/host";
import { INPUT, PILL_OFF, PILL_ON, PILL_TRACK, WELL } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Bar, Detection } from "@/features/max-ai/types";
import { PreTradeCheck, VerdictBadge } from "@/features/max-ai/core/PreTradeCheck";
import {
  DEPTH_WINDOW_PCT,
  runPreTradeCheck,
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
      <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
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

export function PerpsTicket({
  market,
  bars,
  detections,
  patternsChecked,
  macro,
  book,
  ticket,
  onTicket,
  testnet,
  className,
}: {
  testnet: Testnet;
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
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  className?: string;
}) {
  const [reviewing, setReviewing] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const exec = testnet.state;
  const canSend = exec.enabled && !exec.halted;
  const set = (patch: Partial<TicketFields>) => {
    setReviewing(false);
    onTicket({ ...ticket, ...patch });
  };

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
  // Size risk reads the test wallet's account value; liquidity reads the live
  // order book. News has no feed yet, so it reports "not checked" rather than
  // passing on invented data.
  const equity = exec.account?.accountValue ?? null;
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
  // The same estimate over time, with its own 24H / 1W / 1M range, and the
  // market's volume against its own average. Neither feeds the verdict or
  // the market read.
  const heat = useLiquidationHeat(market);
  const volume = useVolumeRead(market);
  const read = useMemo(
    () => readMarket({ bars, liquidation: liquidation.map, detections: patternsChecked ? detections : null }),
    [bars, liquidation.map, detections, patternsChecked]
  );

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
        <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
          Order ticket
        </h2>
        <span className="text-[10px] font-bold text-[#8b938b]">
          Up to {market.maxLeverage}× · {market.coin}-PERP
        </span>
      </div>

      {!reviewing ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["buy", "sell"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => set({ side: s })}
                className={cn(
                  "h-10 rounded-xl text-[13px] font-extrabold uppercase tracking-wide transition",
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
          <div className={cn(PILL_TRACK, "mt-2.5 flex w-full")}>
            {(["limit", "market"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => set({ type: t })}
                className={cn(
                  "h-7 flex-1 rounded-lg text-[12px] font-bold capitalize transition-colors duration-150",
                  ticket.type === t ? PILL_ON : PILL_OFF
                )}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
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
                className="h-8 flex-1 rounded-lg bg-green-500/[0.16] text-[12px] font-extrabold text-green-300 transition hover:bg-green-500/[0.24]"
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

          <PreTradeCheck
            result={check}
            chart={{
              bars,
              detections,
              liquidation: liquidation.map,
              liquidationState: liquidation.state,
              livePrice: live.price.mid ?? live.price.mark,
              // `live` says these are real venue candles, not demo. `stale`
              // says the tick socket is down, so the price shown may be old.
              live: true,
              stale: !live.connected,
              symbol: `${market.coin}-PERP`,
            }}
            analysis={{ read, liquidation, macro, heat, volume }}
            className={cn(WELL, "mt-3 p-3")}
          />

          <button
            type="button"
            disabled={!ready}
            onClick={() => setReviewing(true)}
            className={cn(
              "mt-3 h-12 w-full rounded-xl text-[15px] font-bold transition",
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
        <div className="mt-3 animate-sigma-overlay-in">
          <div className={cn(WELL, "space-y-1.5 p-3 text-[12px]")}>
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
                <span className="text-[#8b938b]">{k}</span>
                <span className="font-semibold tabular-nums text-white">{v}</span>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-[#8b938b]">Pre-trade check</span>
              <VerdictBadge verdict={check.verdict} />
            </div>
            {check.verdict === "NO TRADE" && (
              <p className="text-[11px] text-[#fb7185]">{check.reason}</p>
            )}
          </div>
          <div className="mt-3 grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              onClick={() => setReviewing(false)}
              className="h-12 rounded-xl border border-[#232723] bg-[#161916] px-4 text-[13px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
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
                setReviewing(false);
              }}
              className={cn(
                "h-12 rounded-xl text-[14px] font-bold transition",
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
      <p className="mt-2 text-[10.5px] text-[#646c64]">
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
