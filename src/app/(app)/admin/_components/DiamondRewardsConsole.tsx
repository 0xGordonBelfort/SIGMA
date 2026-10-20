"use client";

// Diamond Rewards Console — founder surface for tuning the diamond-
// reward engine. Today this is the FIRST visual home for the rule
// editor; the DiamondRule / DiamondLedger tables aren't wired yet,
// so the rules + stats below are seeded with realistic mock values
// and the delete affordance mutates local state only. When the
// engine + persistence land, this component swaps its source from
// the seeded array to a fetch + the action handlers from local
// setters to POSTs against /api/admin/diamond-rules — no UI work.
//
// The "Add … override" footer button and the per-row edit pencil were
// REMOVED: neither ever had a handler, so both silently did nothing
// while looking identical to the working Remove control. They come
// back with the rule-editor form that the persistence work ships.
//
// Visual language matches the rest of the redesigned dashboard:
// gradient hairline dividers, ink-900/40 cards, green focus +
// confirmation accents.

import { useState } from "react";
import { Diamond, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { TRADE_DIAMONDS_PER_USD } from "@/lib/points";
import { useDemoMode } from "@/components/beta/DemoModeContext";

interface DiamondRule {
  id: string;
  label: string;
  rate: number; // diamonds per $1 traded
  capPerDayPerUser: number | null; // null = uncapped
}

const MOCK_MARKET_RULES: DiamondRule[] = [
  { id: "m1", label: "$DOGE2 hits $1B FDV", rate: 15, capPerDayPerUser: null },
  { id: "m2", label: "Trump signs CBDC ban", rate: 0, capPerDayPerUser: null },
  { id: "m3", label: "Did $WIF flip $BONK?", rate: 10, capPerDayPerUser: 50_000 },
];

// Sample per-token OVERRIDES, expressed as multiples of the engine's base
// rate rather than as literals. These render as "N💎 per $1" beside the base
// rate, so hardcoded 8 / 5 / 3 sat on screen at 15-40x the shipped 0.2 and
// read as the live rate rather than as illustrative overrides.
const MOCK_TOKEN_RULES: DiamondRule[] = [
  {
    id: "t1",
    label: "$WINNERSHIP",
    rate: TRADE_DIAMONDS_PER_USD * 4,
    capPerDayPerUser: 100_000,
  },
  {
    id: "t2",
    label: "$SIGMA",
    rate: TRADE_DIAMONDS_PER_USD * 2,
    capPerDayPerUser: null,
  },
  {
    id: "t3",
    label: "$ALPHAVEGA",
    rate: TRADE_DIAMONDS_PER_USD * 1.5,
    capPerDayPerUser: null,
  },
];

type TokenMode = "ALL" | "SIGMA" | "WHITELIST";

export function DiamondRewardsConsole() {
  // The sample overrides are invented rules (no DiamondRule table yet), so
  // they follow the viewer's demo switch; with it off both groups start on
  // their empty rows. A flip reloads the page, so the seed never goes stale.
  const demo = useDemoMode();
  const [marketRules, setMarketRules] = useState(() => (demo ? MOCK_MARKET_RULES : []));
  const [tokenRules, setTokenRules] = useState(() => (demo ? MOCK_TOKEN_RULES : []));
  const [tokenMode, setTokenMode] = useState<TokenMode>("SIGMA");
  // Seeded from the engine's own constant, never a literal. This read "5"
  // against a shipped rate of 4, and then 0.2 — a hardcoded number here
  // drifts silently on a surface that looks authoritative.
  const [baseTradeRate, setBaseTradeRate] = useState(TRADE_DIAMONDS_PER_USD);
  const [baseScRate, setBaseScRate] = useState(10);
  const [attendanceRate, setAttendanceRate] = useState(50);
  const [dailyCap, setDailyCap] = useState(5_000);

  function removeMarket(id: string) {
    setMarketRules((p) => p.filter((r) => r.id !== id));
  }
  function removeToken(id: string) {
    setTokenRules((p) => p.filter((r) => r.id !== id));
  }

  return (
    <div className="space-y-4">
      {/* ── Thesis Markets ── */}
      <RuleGroup
        title="Thesis Markets earning diamonds"
        subtitle={`Default: all ACTIVE markets · base ${baseTradeRate}💎 per $1 traded`}
      >
        {marketRules.length === 0 ? (
          <EmptyRow label="No per-market overrides." />
        ) : (
          marketRules.map((r) => (
            <RuleRow
              key={r.id}
              rule={r}
              onRemove={() => removeMarket(r.id)}
            />
          ))
        )}
      </RuleGroup>

      {/* ── Memecoins ── */}
      <RuleGroup
        title="Memecoins earning diamonds"
        subtitle={`Default: ${tokenMode === "ALL" ? "all tokens" : tokenMode === "SIGMA" ? "Sigma-launched only" : "whitelist only"} · base ${baseTradeRate}💎 per $1 traded`}
        topRight={
          <div className="grid grid-cols-3 gap-1 p-1 rounded-[7px] bg-ink-900/60 border border-ink-700/70">
            {(["ALL", "SIGMA", "WHITELIST"] as TokenMode[]).map((m) => {
              const active = tokenMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setTokenMode(m)}
                  className={cn(
                    "px-2.5 py-1 rounded-[5px] text-[11px] font-bold transition",
                    active
                      ? "bg-ink-800 text-white"
                      : "text-ink-400 hover:text-ink-200"
                  )}
                >
                  {m === "ALL"
                    ? "All"
                    : m === "SIGMA"
                    ? "Sigma only"
                    : "Whitelist"}
                </button>
              );
            })}
          </div>
        }
      >
        {tokenRules.length === 0 ? (
          <EmptyRow label="No per-token overrides." />
        ) : (
          tokenRules.map((r) => (
            <RuleRow
              key={r.id}
              rule={r}
              onRemove={() => removeToken(r.id)}
            />
          ))
        )}
      </RuleGroup>

      {/* ── Global rate controls ── */}
      <div className="rounded-2xl border border-ink-700/80 bg-ink-900/40 p-4">
        <div className="flex items-center justify-between mb-3">
          <span
            className="text-[10.5px] uppercase font-bold text-ink-200"
            style={{ letterSpacing: "0.14em" }}
          >
            Global rate controls
          </span>
          <span className="text-[11px] text-ink-500">edits apply instantly</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <RateInput
            label="Base trade rate"
            value={baseTradeRate}
            onChange={setBaseTradeRate}
            unit="💎/$"
          />
          <RateInput
            label="Super chat rate"
            value={baseScRate}
            onChange={setBaseScRate}
            unit="💎/$"
          />
          <RateInput
            label="Live attendance bonus"
            value={attendanceRate}
            onChange={setAttendanceRate}
            unit="💎/hr"
          />
          <RateInput
            label="Daily cap per user"
            value={dailyCap}
            onChange={setDailyCap}
            unit="💎"
          />
        </div>
      </div>
    </div>
  );
}

/* ── Helpers ──────────────────────────────────────────────── */

function RuleGroup({
  title,
  subtitle,
  topRight,
  children,
}: {
  title: string;
  subtitle: string;
  topRight?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-ink-700/80 bg-ink-900/40 p-4">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div
            className="text-[10.5px] uppercase font-bold text-ink-200"
            style={{ letterSpacing: "0.14em" }}
          >
            {title}
          </div>
          <div className="text-[11.5px] text-ink-400 mt-1 leading-snug">
            {subtitle}
          </div>
        </div>
        {topRight}
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

function RuleRow({
  rule,
  onRemove,
}: {
  rule: DiamondRule;
  onRemove: () => void;
}) {
  const excluded = rule.rate === 0;
  return (
    <div className="flex items-center gap-2 py-2 px-3 rounded-[7px] hover:bg-ink-900/60 transition group">
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-semibold text-white truncate">
          {rule.label}
        </div>
        <div className="text-[11px] text-ink-400 mt-0.5">
          {excluded ? (
            <span className="text-rose-300/90">Excluded (0💎)</span>
          ) : (
            <>
              <span className="text-green-300 font-bold tabular-nums">
                {rule.rate}💎
              </span>
              <span className="text-ink-500"> per $1 · </span>
              {rule.capPerDayPerUser
                ? `capped at ${rule.capPerDayPerUser.toLocaleString()}💎/day`
                : "uncapped"}
            </>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove"
        className="shrink-0 h-7 w-7 rounded-full inline-flex items-center justify-center text-ink-400 hover:text-rose-300 bg-ink-900/40 hover:bg-rose-500/10 border border-ink-700/60 hover:border-rose-500/40 transition"
      >
        <X size={11} />
      </button>
    </div>
  );
}

function EmptyRow({ label }: { label: string }) {
  return (
    <div className="text-[12px] text-ink-500 italic px-3 py-2.5">{label}</div>
  );
}

function RateInput({
  label,
  value,
  onChange,
  unit,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  unit: string;
}) {
  return (
    <label className="block">
      <span
        className="block text-[10.5px] uppercase font-bold text-ink-300 mb-1.5"
        style={{ letterSpacing: "0.14em" }}
      >
        {label}
      </span>
      <div className="relative">
        <Diamond
          size={12}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-green-300"
        />
        <input
          type="number"
          min={0}
          value={value}
          onChange={(e) => onChange(Number(e.target.value) || 0)}
          className="w-full rounded-[7px] bg-ink-900/60 border border-ink-700/70 pl-8 pr-14 py-2 text-[13px] font-bold text-white tabular-nums focus:outline-none focus:border-green-400/70 focus:ring-2 focus:ring-green-400/15 hover:border-ink-600/80 transition"
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] uppercase font-bold text-ink-500 tracking-wider">
          {unit}
        </span>
      </div>
    </label>
  );
}
