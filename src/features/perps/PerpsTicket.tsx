"use client";
// Perps order ticket + pre-trade check. READ-ONLY PASS: the ticket computes,
// rounds and reviews an order, and stops there. There is no signing code in
// this module yet, so the final button is disabled and says why — it never
// pretends an order went anywhere. Trading arrives with the builder-code pass
// (approve builder fee → approve agent → agent-signed orders), on testnet.
import { useMemo, useState } from "react";
import { cn } from "@/features/max-ai/host";
import { INPUT, MICRO, PILL_OFF, PILL_ON, PILL_TRACK, WELL } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { Bar, Detection } from "@/features/max-ai/types";
import { PreTradeCheck, VerdictBadge } from "@/features/max-ai/core/PreTradeCheck";
import { runPreTradeCheck, type TradeDraft } from "@/features/max-ai/core/riskCheck";
import {
  BUILDER_FEE_TENTHS_BP,
  PERPS_TRADING_REGION,
  tenthsBpToPercent,
} from "./config";
import type { PerpMarket } from "./hl/client";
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
  ticket,
  onTicket,
  className,
}: {
  market: PerpMarket;
  bars: Bar[];
  detections: Detection[];
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  className?: string;
}) {
  const [reviewing, setReviewing] = useState(false);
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
  // News and trade history have no source yet, so those two checks report
  // "not checked" rather than passing on invented data.
  const check = useMemo(
    () => runPreTradeCheck(draft, { bars, detections, events: null, recent: null }),
    [draft, bars, detections]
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

          <PreTradeCheck result={check} className={cn(WELL, "mt-3 p-3")} />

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
              disabled
              className="h-12 rounded-xl bg-[#232723] text-[14px] font-bold text-[#8b938b]"
            >
              Trading not enabled yet
            </button>
          </div>
        </div>
      )}
      <p className="mt-2 text-[10.5px] text-[#646c64]">
        {blocked
          ? "Perps trading is switched off for every region until the region list is decided. Nothing is sent from this ticket."
          : "Testnet order signing is not wired yet. Nothing is sent from this ticket."}
      </p>
      <p className={cn(MICRO, "mt-3 text-[9px] normal-case tracking-normal")}>
        When trading opens, every order waits for your confirm.
      </p>
    </div>
  );
}
