"use client";
// Bring-your-own-bot panel: connect state, the order ticket, the pre-trade
// check, the review + confirm step and order status. UI ONLY — the bot, the
// exchange and every order here are mock. Nothing is sent anywhere, and
// nothing is ever placed without the user pressing Confirm order.
import { useMemo, useState } from "react";
import { Bot, Plug } from "lucide-react";
import { cn, formatRelative } from "../host";
import { COPY } from "../copy";
import { INPUT, MICRO, PILL_OFF, PILL_ON, PILL_TRACK, WELL } from "../tokens";
import { fmtPrice } from "../format";
import type { Bar, Detection, Market } from "../types";
import { MOCK_EVENTS, MOCK_EXCHANGE, MOCK_RECENT } from "../mock/markets";
import { MockTag } from "../core/MaxAiToggle";
import { PreTradeCheck, VerdictBadge } from "../core/PreTradeCheck";
import { runPreTradeCheck, type TradeDraft } from "../core/riskCheck";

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

interface MockOrder {
  id: number;
  at: number;
  symbol: string;
  side: "buy" | "sell";
  type: "limit" | "market";
  price: number | null;
  size: number;
  status: "Open" | "Filled" | "Cancelled";
}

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

export function BotPanel({
  market,
  bars,
  detections,
  ticket,
  onTicket,
  initialConnected = false,
  className,
}: {
  market: Market;
  bars: Bar[];
  detections: Detection[];
  ticket: TicketFields;
  onTicket: (t: TicketFields) => void;
  initialConnected?: boolean;
  className?: string;
}) {
  const [connected, setConnected] = useState(initialConnected);
  const [reviewing, setReviewing] = useState(false);
  const [orders, setOrders] = useState<MockOrder[]>([]);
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
  const check = useMemo(
    () =>
      runPreTradeCheck(draft, {
        bars,
        detections,
        events: MOCK_EVENTS[market.symbol] ?? [],
        recent: MOCK_RECENT[market.symbol] ?? [],
      }),
    [draft, bars, detections, market.symbol]
  );
  const ready = draft.size != null && (draft.type === "market" || draft.price != null);
  const buy = ticket.side === "buy";

  const header = (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
          {COPY.botTitle}
        </h2>
        <MockTag />
      </div>
      {connected && (
        <button
          type="button"
          onClick={() => {
            setConnected(false);
            setReviewing(false);
          }}
          className="text-[11px] font-bold text-[#8b938b] hover:text-white"
        >
          {COPY.botDisconnect}
        </button>
      )}
    </div>
  );

  if (!connected) {
    return (
      <div className={className}>
        {header}
        <div className={cn(WELL, "mt-3 flex flex-col items-center px-4 py-7 text-center")}>
          <Plug size={18} className="text-[#646c64]" />
          <p className="mt-2 text-[13px] font-semibold text-white">{COPY.botNone}</p>
          <p className="mt-0.5 text-[11.5px] text-[#8b938b]">{COPY.botNoneHint}</p>
          <button
            type="button"
            onClick={() => setConnected(true)}
            className="mt-3 h-9 rounded-xl bg-[#4ade80] px-4 text-[13px] font-bold text-[#052e16] transition hover:bg-[#86efac]"
          >
            {COPY.botConnect}
          </button>
          <p className="mt-2 text-[10px] text-[#646c64]">One exchange to start: {MOCK_EXCHANGE}.</p>
        </div>
      </div>
    );
  }

  return (
    <div className={className}>
      {header}
      <div className={cn(WELL, "mt-3 flex items-center gap-2 px-2.5 py-2")}>
        <Bot size={14} className="text-green-300" />
        <span className="text-[12px] font-bold text-white">Grok bot</span>
        <span className="text-[11px] text-[#8b938b]">· {MOCK_EXCHANGE}</span>
        <span className="ml-auto flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-green-300">
          <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
          Connected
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
            {COPY.review}
          </button>
        </>
      ) : (
        <div className="mt-3 animate-sigma-overlay-in">
          <div className={cn(WELL, "space-y-1.5 p-3 text-[12px]")}>
            {[
              ["Market", market.symbol],
              ["Side", buy ? "Buy" : "Sell"],
              ["Type", ticket.type === "limit" ? "Limit" : "Market"],
              ["Price", ticket.type === "limit" ? fmtPrice(draft.price) : "Market"],
              ["Size", draft.size != null ? `$${draft.size.toLocaleString("en-US")}` : "—"],
              ["Stop loss", fmtPrice(draft.stop)],
              ["Target", fmtPrice(draft.target)],
              ["Sent through", `Grok bot · ${MOCK_EXCHANGE}`],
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
              {COPY.back}
            </button>
            <button
              type="button"
              onClick={() => {
                setOrders((o) => [
                  {
                    id: o.length + 1,
                    at: Date.now(),
                    symbol: market.symbol,
                    side: ticket.side,
                    type: ticket.type,
                    price: draft.price,
                    size: draft.size ?? 0,
                    status: ticket.type === "market" ? "Filled" : "Open",
                  },
                  ...o,
                ]);
                setReviewing(false);
              }}
              className={cn(
                "h-12 rounded-xl text-[15px] font-bold transition",
                buy
                  ? "bg-[#4ade80] text-[#052e16] hover:bg-[#86efac]"
                  : "bg-[#fb7185] text-[#450a12] hover:bg-[#fda4af]"
              )}
            >
              {COPY.confirm}
            </button>
          </div>
        </div>
      )}
      <p className="mt-2 text-[10.5px] text-[#646c64]">{COPY.confirmNote}</p>

      <div className="mt-4">
        <p className={MICRO}>{COPY.orders}</p>
        {orders.length === 0 ? (
          <p className="mt-1.5 text-[12px] text-[#8b938b]">{COPY.ordersEmpty}</p>
        ) : (
          <div className="mt-1.5 space-y-1">
            {orders.map((o) => (
              <div key={o.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px]">
                <span
                  className={cn(
                    "w-8 font-extrabold uppercase",
                    o.side === "buy" ? "text-[#4ade80]" : "text-[#fb7185]"
                  )}
                >
                  {o.side}
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold tabular-nums text-white">
                  {o.symbol} · ${o.size.toLocaleString("en-US")}
                  {o.type === "limit" ? ` at ${fmtPrice(o.price)}` : " at market"}
                </span>
                <span className="text-[10px] text-[#8b938b]">{formatRelative(new Date(o.at))}</span>
                <span
                  className={cn(
                    "rounded px-1.5 py-px text-[10px] font-bold uppercase tracking-wide",
                    o.status === "Open"
                      ? "bg-[#1e221e] text-[#c9d1c9]"
                      : o.status === "Filled"
                        ? "bg-green-500/[0.16] text-green-300"
                        : "bg-[#1e221e] text-[#646c64]"
                  )}
                >
                  {o.status}
                </span>
                {o.status === "Open" && (
                  <button
                    type="button"
                    onClick={() =>
                      setOrders((all) =>
                        all.map((x) => (x.id === o.id ? { ...x, status: "Cancelled" } : x))
                      )
                    }
                    className="text-[11px] font-bold text-[#8b938b] hover:text-white"
                  >
                    Cancel
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
