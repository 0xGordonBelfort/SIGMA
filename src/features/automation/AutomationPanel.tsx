"use client";
// Automated limit orders — opt-in, capped, with a kill switch. DRY RUN in this
// pass: no venue adapter is wired, so a rule that fires is logged as "would
// place" and nothing is sent anywhere.
import { useEffect, useState } from "react";
import { OctagonX, Trash2 } from "lucide-react";
import { cn, formatRelative } from "@/features/max-ai/host";
import { KIND_LABEL } from "@/features/max-ai/copy";
import { INPUT, MICRO, PILL_OFF, PILL_ON, PILL_TRACK, WELL } from "@/features/max-ai/tokens";
import type { Detection, DetectionKind } from "@/features/max-ai/types";
import { describe, spentToday } from "./engine";
import type { AssetClass, Trigger } from "./types";
import { useAutomation } from "./useAutomation";
import { VENUES } from "./venues";

const PATTERNS: DetectionKind[] = ["bull-flag", "bear-flag", "cup-and-handle"];
const num = (s: string) => {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
};
const clean = (v: string) => v.replace(/[^0-9.]/g, "");

export function AutomationPanel({
  assetClass,
  symbol,
  price,
  prices,
  detections,
  className,
}: {
  assetClass: AssetClass;
  symbol: string;
  /** Latest price of `symbol`. */
  price: number | null;
  /** Latest prices for every symbol of this class, so rules on markets other
   *  than the one on screen still evaluate. */
  prices?: Record<string, number>;
  detections: Detection[];
  className?: string;
}) {
  const a = useAutomation();
  const { state } = a;
  const venue = VENUES[assetClass];
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [kind, setKind] = useState<Trigger["kind"]>("price");
  const [triggerPrice, setTriggerPrice] = useState("");
  const [pattern, setPattern] = useState<DetectionKind>("bull-flag");
  const [limit, setLimit] = useState("");
  const [size, setSize] = useState("");

  // Evaluate on every fresh read. Only while opted in and not killed.
  const priceKey = prices ? Object.values(prices).join(",") : String(price);
  const detKey = detections.map((d) => `${d.kind}:${d.confidence.toFixed(2)}`).join(",");
  const active = state.optedIn && !state.killed;
  useEffect(() => {
    if (!active) return;
    a.tick({
      prices: { ...(prices ?? {}), ...(price != null ? { [symbol]: price } : {}) },
      detections: { symbol, list: detections },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, priceKey, detKey, symbol, state.rules.length]);

  const sizeN = num(size);
  const limitN = num(limit);
  const trigN = num(triggerPrice);
  const overCap = sizeN != null && sizeN > state.caps.perOrderUsd;
  const full = state.rules.length >= state.caps.maxRules;
  const canAdd =
    !state.killed && !overCap && !full && sizeN != null && limitN != null && (kind === "pattern" || trigN != null);

  const head = (
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
        Automated orders
      </h2>
      <span className="rounded border border-[#2c322c] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
        Dry run
      </span>
    </div>
  );

  if (!state.optedIn)
    return (
      <div className={className}>
        {head}
        <div className={cn(WELL, "mt-3 p-3")}>
          <p className="text-[12.5px] font-semibold text-white">Automation is off.</p>
          <p className="mt-1 text-[11.5px] text-[#8b938b]">
            Write your own limit rules — on a price or on a detected pattern — and let them run
            within caps you set. In this build a rule that fires is recorded as a dry run. Nothing
            is sent to {venue.venue} or anywhere else.
          </p>
          <button
            type="button"
            onClick={() => a.setOptedIn(true)}
            className="mt-3 h-9 rounded-xl border border-[#232723] bg-[#161916] px-4 text-[12.5px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
          >
            Turn on automation
          </button>
        </div>
      </div>
    );

  return (
    <div className={className}>
      {head}

      {/* Kill switch — always first, always one press. */}
      {state.killed ? (
        <div className={cn(WELL, "mt-3 border-[#fb7185]/40 p-3")}>
          <p className="text-[12.5px] font-semibold text-[#fb7185]">Automation is stopped.</p>
          <p className="mt-0.5 text-[11.5px] text-[#8b938b]">
            Every rule is disarmed. Resume, then re-arm the rules you still want.
          </p>
          <button
            type="button"
            onClick={a.resume}
            className="mt-2 h-8 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
          >
            Resume
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={a.kill}
          className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#fb7185] text-[13px] font-extrabold uppercase tracking-wide text-[#450a12] transition hover:bg-[#fda4af]"
        >
          <OctagonX size={15} /> Stop all automation
        </button>
      )}

      {/* Caps */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {(
          [
            ["Per-order cap (USD)", "perOrderUsd"],
            ["Daily cap (USD)", "dailyUsd"],
          ] as const
        ).map(([label, key]) => (
          <label key={key} className="block">
            <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
              {label}
            </span>
            <input
              inputMode="decimal"
              value={String(state.caps[key])}
              onChange={(e) => a.setCaps({ [key]: Number(clean(e.target.value)) || 0 })}
              className={INPUT}
            />
          </label>
        ))}
      </div>
      <p className="mt-1 text-[10.5px] tabular-nums text-[#646c64]">
        ${spentToday(state.log, Date.now()).toLocaleString("en-US")} of $
        {state.caps.dailyUsd.toLocaleString("en-US")} used in the last 24h · {state.rules.length} of{" "}
        {state.caps.maxRules} rules
      </p>

      {/* New rule */}
      <div className={cn(WELL, "mt-3 p-3")}>
        <p className={MICRO}>
          New rule · {symbol} · {venue.venue} {venue.network}
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <div className={cn(PILL_TRACK, "flex")}>
            {(["buy", "sell"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                className={cn(
                  "h-7 flex-1 rounded-lg text-[12px] font-bold capitalize transition-colors duration-150",
                  side === s ? PILL_ON : PILL_OFF
                )}
              >
                {s}
              </button>
            ))}
          </div>
          <div className={cn(PILL_TRACK, "flex")}>
            {(["price", "pattern"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={cn(
                  "h-7 flex-1 rounded-lg text-[12px] font-bold capitalize transition-colors duration-150",
                  kind === k ? PILL_ON : PILL_OFF
                )}
              >
                On {k}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {kind === "price" ? (
            <label className="block">
              <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
                {side === "buy" ? "When at or below" : "When at or above"}
              </span>
              <input
                inputMode="decimal"
                value={triggerPrice}
                onChange={(e) => setTriggerPrice(clean(e.target.value))}
                placeholder={price != null ? String(price) : "0"}
                className={INPUT}
              />
            </label>
          ) : (
            <label className="block">
              <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
                When detected
              </span>
              <select
                value={pattern}
                onChange={(e) => setPattern(e.target.value as DetectionKind)}
                className={cn(INPUT, "px-1.5")}
              >
                {PATTERNS.map((p) => (
                  <option key={p} value={p}>
                    {KIND_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
              Limit price
            </span>
            <input
              inputMode="decimal"
              value={limit}
              onChange={(e) => setLimit(clean(e.target.value))}
              placeholder="0"
              className={INPUT}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
              Size (USD)
            </span>
            <input
              inputMode="decimal"
              value={size}
              onChange={(e) => setSize(clean(e.target.value))}
              placeholder="0"
              className={cn(INPUT, overCap && "border-[#fb7185]/60")}
            />
          </label>
        </div>
        {overCap && (
          <p className="mt-1 text-[11px] text-[#fb7185]">
            Over your ${state.caps.perOrderUsd} per-order cap.
          </p>
        )}
        {full && <p className="mt-1 text-[11px] text-[#fb7185]">Rule limit reached.</p>}
        <button
          type="button"
          disabled={!canAdd}
          onClick={() => {
            if (sizeN == null || limitN == null) return;
            a.addRule({
              assetClass,
              symbol,
              side,
              limitPrice: limitN,
              sizeUsd: sizeN,
              trigger:
                kind === "price"
                  ? { kind: "price", when: side === "buy" ? "at-or-below" : "at-or-above", price: trigN! }
                  : { kind: "pattern", pattern, minConfidence: 0.7 },
            });
            setSize("");
          }}
          className={cn(
            "mt-2.5 h-9 w-full rounded-xl text-[13px] font-bold transition",
            canAdd
              ? "border border-[#232723] bg-[#161916] text-white hover:border-white/20"
              : "bg-[#232723] text-[#8b938b]"
          )}
        >
          Add rule
        </button>
        <p className="mt-1.5 text-[10.5px] text-[#646c64]">
          {venue.orderShape} Not wired yet: {venue.blockedOn}
        </p>
      </div>

      {/* Rules */}
      <p className={cn(MICRO, "mt-3")}>Your rules</p>
      {state.rules.length === 0 ? (
        <p className="mt-1.5 text-[12px] text-[#8b938b]">No rules yet.</p>
      ) : (
        <div className="mt-1.5 space-y-1">
          {state.rules.map((r) => (
            <div key={r.id} className="flex items-start gap-2 rounded-lg px-2 py-1.5">
              <span
                className={cn(
                  "mt-1 h-2 w-2 shrink-0 rounded-full",
                  r.armed ? "bg-green-400" : "bg-[#646c64]"
                )}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-semibold text-white">{describe(r)}.</span>
                <span className="block text-[10px] text-[#8b938b]">
                  {VENUES[r.assetClass].label} · {r.armed ? "Armed" : "Disarmed"} · one shot
                </span>
              </span>
              <button
                type="button"
                disabled={state.killed}
                onClick={() => a.setArmed(r.id, !r.armed)}
                className="text-[11px] font-bold text-[#c9d1c9] hover:text-white disabled:text-[#646c64]"
              >
                {r.armed ? "Disarm" : "Arm"}
              </button>
              <button
                type="button"
                aria-label="Delete rule"
                onClick={() => a.removeRule(r.id)}
                className="text-[#8b938b] hover:text-white"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Activity */}
      <p className={cn(MICRO, "mt-3")}>Activity</p>
      {state.log.length === 0 ? (
        <p className="mt-1.5 text-[12px] text-[#8b938b]">Nothing has fired yet.</p>
      ) : (
        <div className="mt-1.5 space-y-1.5">
          {state.log.slice(0, 6).map((l) => (
            <p key={l.id} className="text-[11.5px] text-[#c9d1c9]">
              <span className={l.outcome === "blocked" ? "text-[#fb7185]" : "text-[#8b938b]"}>
                {formatRelative(new Date(l.at))} ·{" "}
              </span>
              {l.text}
            </p>
          ))}
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold text-[#646c64]">
          Your rules, your limits. Maxx AI runs them; it does not choose them.
        </p>
        <button
          type="button"
          onClick={() => a.setOptedIn(false)}
          className="shrink-0 text-[11px] font-bold text-[#8b938b] hover:text-white"
        >
          Turn off
        </button>
      </div>
    </div>
  );
}
