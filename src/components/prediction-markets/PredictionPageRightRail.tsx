"use client";

// Right-column content for the /prediction-markets page.
//
// Two modes:
//   • DEFAULT (no card selected) — platform-wide stats + top-traders
//     leaderboard above, 5-min crypto micro-predictions (SOL/BTC
//     toggle) below.
//   • DETAIL (a card is selected) — that market's chart, leaderboard,
//     and trade interface above; same crypto micro panel below.
//
// Slice 1 status: layout shell + the SOL/BTC crypto toggle UI are
// real; leaderboard rows and chart are placeholders pending the
// follow-up slices that wire snapshot history and trader aggregations.
// Buy YES / Buy NO open the existing PredictionBetModal so real bets
// land today even before the inline trade form ships.

import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  TrendingUp,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PredictionBetModal,
  type BetSuccessPayload,
} from "./PredictionBetModal";
import type { LivePredictionCardData } from "./LivePredictionCard";

export interface PredictionPageRightRailProps {
  /** Currently focused market — drives DETAIL mode. Null = DEFAULT mode. */
  selectedMarket: LivePredictionCardData | null;
  /** Clear the selection (go back to DEFAULT mode). */
  onClearSelection: () => void;
}

export function PredictionPageRightRail({
  selectedMarket,
  onClearSelection,
}: PredictionPageRightRailProps) {
  return (
    <div className="h-full flex flex-col gap-3">
      {/* Top half — swaps based on mode */}
      <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
        {selectedMarket ? (
          <DetailModeContent
            market={selectedMarket}
            onClearSelection={onClearSelection}
          />
        ) : (
          <DefaultModeContent />
        )}
      </div>

      {/* Bottom — always visible, both modes. 5-min crypto micro
          predictions with SOL/BTC toggle. */}
      <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
        <CryptoMicroPanel />
      </div>
    </div>
  );
}

/* ── DEFAULT mode — platform-wide stats + leaderboard ─────────── */

function DefaultModeContent() {
  return (
    <div className="p-4 space-y-4">
      <header className="space-y-1">
        <h2 className="text-[16px] font-extrabold text-white leading-tight">
          Today's top traders
        </h2>
        <p className="text-[11px] text-ink-400 leading-snug">
          Highest-volume contributors across every open market.
        </p>
      </header>

      <div className="space-y-1">
        {PLACEHOLDER_TOP_TRADERS.map((t, i) => (
          <TraderRow key={t.username} rank={i + 1} {...t} />
        ))}
      </div>

      <Section title="Volume — last 24h" icon={<TrendingUp size={12} />}>
        <Stat label="All markets" value="$58.4K" />
        <Stat label="Politics" value="$24.3K" delta="+18%" />
        <Stat label="Crypto" value="$11.2K" delta="+6%" />
      </Section>

      <Section title="Most active" icon={<Users size={12} />}>
        <Stat label="Open markets" value="4" />
        <Stat label="Bets placed (24h)" value="207" />
      </Section>
    </div>
  );
}

/* ── DETAIL mode — selected market's full surface ─────────────── */

function DetailModeContent({
  market,
  onClearSelection,
}: {
  market: LivePredictionCardData;
  onClearSelection: () => void;
}) {
  const [yes, no] = market.outcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);

  return (
    <div className="p-4 space-y-4">
      <header className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase font-bold tracking-widest text-green-300">
              {formatCategory(market.category)}
            </span>
            <DetailLivePulseDot closesAt={market.closesAt} />
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            className="text-[11px] text-ink-400 hover:text-white transition"
          >
            Clear
          </button>
        </div>
        <h2 className="text-[16px] font-extrabold text-white leading-snug">
          {market.question}
        </h2>
        {/* Big percentage display — the leading side gets the
            jumbo number + directional arrow. Reads at a glance
            even from across the room, matches the Polymarket-style
            "where's this market" headline density. */}
        <BigLeadDisplay yesPct={yesPct} noPct={noPct} />
        <div className="text-[11px] text-ink-400 tabular-nums">
          {formatUsdc(market.volumeUsdc)} volume
        </div>
      </header>

      {/* Chart placeholder — slice 2 wires the snapshot model + real
          multi-line chart with timeframe pills + trader filter. */}
      <ChartPlaceholder market={market} />

      {/* Inline trade buttons — slice 2 extracts a shared
          <PredictionBuyForm /> for inline trade. For now we open the
          existing modal which already handles the full flow. */}
      <TradeButtonsThroughModal market={market} />

      {/* Per-market leaderboard placeholder — slice 2 wires the real
          /api/prediction-markets/[slug]/traders query. */}
      <Section title="Top traders" icon={<Users size={12} />}>
        {PLACEHOLDER_MARKET_TRADERS.map((t, i) => (
          <TraderRow key={t.username} rank={i + 1} {...t} />
        ))}
        <button
          type="button"
          className="w-full mt-1 px-2 py-1.5 rounded-md text-[11px] text-ink-300 hover:text-white hover:bg-ink-800 transition inline-flex items-center justify-center gap-1"
        >
          See all traders
          <ChevronRight size={11} />
        </button>
      </Section>
    </div>
  );
}

/** Inline trade buttons that open the existing PredictionBetModal —
 *  same path the cue card uses. Slice 2 replaces this with an inline
 *  PredictionBuyForm that lives in the right rail. */
function TradeButtonsThroughModal({
  market,
}: {
  market: LivePredictionCardData;
}) {
  const [betOutcomeId, setBetOutcomeId] = useState<string | null>(null);
  const openOutcome = betOutcomeId
    ? market.outcomes.find((o) => o.id === betOutcomeId)
    : null;

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => market.outcomes[0] && setBetOutcomeId(market.outcomes[0].id)}
          className="h-11 rounded-xl bg-green-700 hover:bg-green-500 text-white text-[13px] font-extrabold uppercase tracking-wider transition shadow-inner"
        >
          Buy YES
        </button>
        <button
          type="button"
          onClick={() => market.outcomes[1] && setBetOutcomeId(market.outcomes[1].id)}
          className="h-11 rounded-xl bg-red-700 hover:bg-red-500 text-white text-[13px] font-extrabold uppercase tracking-wider transition shadow-inner"
        >
          Buy NO
        </button>
      </div>
      {openOutcome && (
        <PredictionBetModal
          open={!!betOutcomeId}
          marketId={market.id}
          question={market.question}
          outcome={openOutcome}
          onClose={() => setBetOutcomeId(null)}
          onSuccess={(_result: BetSuccessPayload) => {
            // Slice 2: refresh the right rail's displayed prices
            // from the response. For now we rely on a follow-up
            // load to update — same as the modal-only path today.
          }}
        />
      )}
    </>
  );
}

/* ── Crypto micro panel (SOL/BTC toggle) ──────────────────────── */

function CryptoMicroPanel() {
  const [asset, setAsset] = useState<"SOL" | "BTC">("SOL");
  return (
    <div className="p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[12px] uppercase font-extrabold tracking-wider text-white/85">
          5-min crypto
        </h3>
        <div
          role="radiogroup"
          aria-label="Crypto asset"
          className="inline-flex p-0.5 rounded-lg bg-ink-950 border border-ink-700"
        >
          {(["SOL", "BTC"] as const).map((a) => {
            const selected = asset === a;
            return (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setAsset(a)}
                className={cn(
                  "px-2.5 py-1 rounded text-[10px] font-extrabold uppercase tracking-wider transition",
                  selected
                    ? "bg-white text-black"
                    : "text-ink-300 hover:text-white"
                )}
              >
                {a}
              </button>
            );
          })}
        </div>
      </div>

      {/* Placeholder card — slice 4 wires real Pyth/Coinbase price
          feed + CryptoMicroMarket model + auto-resolve. UI shape is
          final so consumers can review the affordance. */}
      <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider font-bold text-ink-300">
            {asset === "SOL" ? "Will SOL be UP in 5m?" : "Will BTC be UP in 5m?"}
          </span>
          <span className="text-[10px] text-ink-400 tabular-nums">
            closes 4:08
          </span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-extrabold text-white tabular-nums leading-none">
            {asset === "SOL" ? "$189.40" : "$73,438"}
          </span>
          <span className="text-[11px] text-green-300 font-bold tabular-nums">
            +0.4%
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled
            className="h-9 rounded-lg bg-green-500/20 border border-green-500/45 text-green-100 text-[12px] font-extrabold uppercase tracking-wider opacity-60 cursor-not-allowed"
            title="Crypto micro markets — coming soon"
          >
            Up
          </button>
          <button
            type="button"
            disabled
            className="h-9 rounded-lg bg-red-500/20 border border-red-500/45 text-red-100 text-[12px] font-extrabold uppercase tracking-wider opacity-60 cursor-not-allowed"
            title="Crypto micro markets — coming soon"
          >
            Down
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Shared building blocks ───────────────────────────────────── */

function ChartPlaceholder({ market }: { market: LivePredictionCardData }) {
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-[11px] uppercase font-extrabold tracking-wider text-white/85">
          Price chart
        </h3>
        <div className="flex items-center gap-1">
          {["1H", "6H", "1D", "1W", "1M", "ALL"].map((tf, i) => (
            <button
              key={tf}
              type="button"
              disabled
              className={cn(
                "px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums opacity-60 cursor-not-allowed",
                i === 2
                  ? "bg-white/10 text-white"
                  : "text-ink-400"
              )}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>
      {/* Stub — real multi-line chart with snapshot history ships
          in slice 2. We render a static dual-line SVG so the visual
          shape lands today and the data wire-up is a swap, not a
          redesign. */}
      <svg viewBox="0 0 200 80" className="w-full h-20 opacity-70" aria-label={`${market.question} chart placeholder`}>
        <path
          d="M 0 50 L 25 45 L 50 48 L 75 40 L 100 35 L 125 38 L 150 32 L 175 30 L 200 28"
          fill="none"
          stroke="#4ade80"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 0 30 L 25 35 L 50 32 L 75 40 L 100 45 L 125 42 L 150 48 L 175 50 L 200 52"
          fill="none"
          stroke="#f87171"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <p className="text-[10px] text-ink-500 italic mt-1">
        Snapshot history wires next slice.
      </p>
    </div>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <h3 className="inline-flex items-center gap-1.5 text-[10px] uppercase font-extrabold tracking-wider text-white/85">
        {icon}
        {title}
      </h3>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function Stat({
  label,
  value,
  delta,
}: {
  label: string;
  value: string;
  delta?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-[12px]">
      <span className="text-ink-400">{label}</span>
      <span className="flex items-baseline gap-1.5">
        <span className="font-bold text-white tabular-nums">{value}</span>
        {delta && (
          <span
            className={cn(
              "text-[10px] font-bold tabular-nums",
              delta.startsWith("+") ? "text-green-300" : "text-red-300"
            )}
          >
            {delta}
          </span>
        )}
      </span>
    </div>
  );
}

interface PlaceholderTrader {
  username: string;
  side: "YES" | "NO";
  volume: string;
  pnlPct: string;
}

function TraderRow({
  rank,
  username,
  side,
  volume,
  pnlPct,
}: { rank: number } & PlaceholderTrader) {
  const negative = pnlPct.startsWith("-");
  return (
    <div className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-white/5 transition cursor-pointer">
      <span className="text-[10px] text-ink-500 tabular-nums w-3">{rank}</span>
      <span className="flex-1 min-w-0 truncate text-[12px] font-bold text-white">
        @{username}
      </span>
      <span
        className={cn(
          "text-[9px] uppercase font-extrabold tracking-wider px-1 py-0.5 rounded",
          side === "YES"
            ? "bg-green-500/20 text-green-300"
            : "bg-red-500/20 text-red-300"
        )}
      >
        {side}
      </span>
      <span className="text-[11px] font-bold text-white tabular-nums">
        {volume}
      </span>
      <span
        className={cn(
          "text-[10px] font-bold tabular-nums w-9 text-right",
          negative ? "text-red-300" : "text-green-300"
        )}
      >
        {pnlPct}
      </span>
    </div>
  );
}

/* ── Placeholders — replaced by real queries in slice 2 ───────── */

const PLACEHOLDER_TOP_TRADERS: PlaceholderTrader[] = [
  { username: "cameron", side: "YES", volume: "$202K", pnlPct: "-8%" },
  { username: "ruby", side: "NO", volume: "$94K", pnlPct: "+14%" },
  { username: "junodelta", side: "YES", volume: "$42K", pnlPct: "-2%" },
  { username: "ariascout", side: "NO", volume: "$19K", pnlPct: "+6%" },
  { username: "kirawave", side: "YES", volume: "$9K", pnlPct: "-1%" },
];

const PLACEHOLDER_MARKET_TRADERS: PlaceholderTrader[] = [
  { username: "cameron", side: "YES", volume: "$24K", pnlPct: "-3%" },
  { username: "ruby", side: "NO", volume: "$11K", pnlPct: "+7%" },
  { username: "ariascout", side: "YES", volume: "$5K", pnlPct: "+1%" },
];

/* ── Tiny formatters (copy of LivePredictionCard's helpers) ───── */

function pricePct(price?: string): number {
  if (!price) return 0;
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}
function formatUsdc(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}
function formatCategory(c: string): string {
  switch (c) {
    case "POLITICS": return "Politics";
    case "CRYPTO": return "Crypto";
    case "SPORTS": return "Sports";
    case "ENTERTAINMENT": return "Entertainment";
    case "TECH": return "Tech";
    case "CULTURE": return "Culture";
    case "GENERAL": return "General";
    default: return c;
  }
}

/* ── Detail-mode polish components ───────────────────────────── */

/** Big jumbo percentage with a directional arrow for whichever side
 *  is leading. Tied to YES/NO above 50% — the LEADING side gets the
 *  large display; the other side reads as a small secondary line so
 *  the user instantly knows "where this market thinks it's going."
 *  Polymarket-density treatment in Sigma's green palette. */
function BigLeadDisplay({
  yesPct,
  noPct,
}: {
  yesPct: number;
  noPct: number;
}) {
  const yesLeading = yesPct >= noPct;
  const leadPct = yesLeading ? yesPct : noPct;
  const trailPct = yesLeading ? noPct : yesPct;
  const leadLabel = yesLeading ? "YES" : "NO";
  const trailLabel = yesLeading ? "NO" : "YES";
  const toneClass = yesLeading
    ? "text-green-300"
    : "text-red-300";
  const shadowColor = yesLeading
    ? "0 0 16px rgba(74, 222, 128, 0.45)"
    : "0 0 16px rgba(248, 113, 113, 0.45)";
  return (
    <div className="flex items-end gap-3">
      <div className="flex items-baseline gap-1.5">
        <span
          className={cn(
            "text-[44px] font-extrabold tabular-nums leading-none",
            toneClass
          )}
          style={{ textShadow: shadowColor }}
        >
          {leadPct}%
        </span>
        <span
          className={cn(
            "inline-flex items-center text-[11px] font-extrabold uppercase tracking-widest",
            toneClass
          )}
        >
          {yesLeading ? (
            <ArrowUp size={13} className="-mb-0.5" />
          ) : (
            <ArrowDown size={13} className="-mb-0.5" />
          )}
          {leadLabel}
        </span>
      </div>
      <div className="text-[11px] text-ink-400 tabular-nums leading-tight pb-1">
        {trailLabel} {trailPct}%
      </div>
    </div>
  );
}

/** Same live-pulse semantics as the cue card's LivePulseDot, but
 *  styled for the right-rail header context (inline tag rather than
 *  floating badge over an image). */
function DetailLivePulseDot({ closesAt }: { closesAt: string }) {
  const [isLive, setIsLive] = useState(
    () => new Date(closesAt).getTime() > Date.now()
  );
  useEffect(() => {
    const tick = () => setIsLive(new Date(closesAt).getTime() > Date.now());
    tick();
    const iv = setInterval(tick, 60_000);
    return () => clearInterval(iv);
  }, [closesAt]);
  if (!isLive) return null;
  return (
    <span
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] uppercase font-extrabold tracking-wider text-red-200 bg-red-500/15 border border-red-500/40"
      aria-label="Market is live"
    >
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
      </span>
      Live
    </span>
  );
}
