"use client";

// Cue card for the /prediction-markets feed. Renders one market at
// roughly viewport height inside the snap-scrolling feed container.
//
// V1 is binary-only (the schema supports multi-outcome but the
// create route enforces exactly two outcomes for now). The card
// reads `market.outcomes[0]` as Yes and `market.outcomes[1]` as
// No — `order` on PredictionOutcome guarantees stable indices.
//
// All Decimal fields arrive as already-stringified values from the
// server component so this file doesn't need to import Prisma /
// Decimal types into the client bundle.

import { useEffect, useState } from "react";
import { Clock, Droplets, Star, TrendingUp } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";

export interface PredictionMarketOutcomeData {
  id: string;
  label: string;
  /** Decimal serialized as string (Prisma Decimal -> string at the
   *  page boundary). Range: 0..1. */
  currentPrice: string;
}

export interface PredictionMarketCardData {
  id: string;
  slug: string;
  question: string;
  imageUrl: string | null;
  category: string;
  /** ISO string from the server. */
  closesAt: string;
  /** Decimal serialized as string. */
  volumeUsdc: string;
  /** Decimal serialized as string, nullable in the schema. */
  liquidityUsdc: string | null;
  /** Pre-sorted by `order` ascending. Binary v1 = exactly two. */
  outcomes: PredictionMarketOutcomeData[];
}

export function PredictionMarketCard({
  market,
}: {
  market: PredictionMarketCardData;
}) {
  const [yes, no] = market.outcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);
  const favorites = useLocalFavorites();
  const starred = favorites.has(market.id);

  return (
    <article className="snap-start h-full w-full flex items-center justify-center px-3 py-3">
      {/* Borderless, blends seamlessly with the page at rest; on hover the
          whole card — image + every metric below — lifts dramatically and a
          soft surface + deep shadow fade in for a premium feel. */}
      <Card className="group w-full max-w-[480px] flex flex-col overflow-hidden border-0 bg-transparent transition-all duration-200 ease-out cursor-pointer hover:-translate-y-1.5 hover:bg-ink-800 hover:shadow-[0_22px_44px_-18px_rgba(0,0,0,0.72)]">
        {/* Image */}
        <div className="relative aspect-[16/10] w-full bg-ink-950 shrink-0">
          {market.imageUrl ? (
            // Plain <img> — we don't know the image host yet, so we
            // skip next/image to avoid the domain-allowlist dance.
            // Swap to next/image once the storage origins land in
            // next.config.ts.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={market.imageUrl}
              alt=""
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-ink-600">
              <TrendingUp size={56} aria-hidden />
            </div>
          )}

          {/* Hover media wash — subtle bottom-up gradient that fades in on
              hover for a premium, tactile feel. */}
          <div
            aria-hidden
            className="absolute inset-0 pointer-events-none opacity-0 transition-opacity duration-300 group-hover:opacity-100"
            style={{
              background:
                "linear-gradient(to top, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.14) 42%, rgba(0,0,0,0) 72%)",
            }}
          />

          {/* Watchlist star — top-left, revealed on hover (persistent once
              added), mirroring the creator / pre-sale cards. */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              favorites.toggle(market.id);
            }}
            aria-label={starred ? "Remove from watchlist" : "Add to watchlist"}
            title={starred ? "Remove from watchlist" : "Add to watchlist"}
            className={cn(
              "absolute top-3 left-3 h-7 w-7 inline-flex items-center justify-center rounded-full backdrop-blur-md border transition",
              starred
                ? "opacity-100 bg-yellow-500/20 border-yellow-400/55 text-yellow-300"
                : "opacity-0 group-hover:opacity-100 bg-black/45 border-white/15 text-ink-100 hover:bg-black/65"
            )}
          >
            <Star size={13} fill={starred ? "currentColor" : "none"} strokeWidth={1.8} />
          </button>

          {/* Category pill — moved to the top-right so the watchlist star
              owns the top-left corner. */}
          <span
            className="absolute top-3 right-3 inline-flex items-center text-[10px] uppercase font-bold tracking-widest px-2 py-0.5 rounded-full border border-green-400/70 text-green-300 bg-black/60 backdrop-blur-sm"
            style={{
              textShadow: "0 0 6px rgba(74, 222, 128, 0.55)",
            }}
          >
            {formatCategory(market.category)}
          </span>
        </div>

        {/* Body */}
        <div className="p-4 flex flex-col gap-4">
          <h2 className="text-[17px] font-extrabold leading-snug text-white">
            {market.question}
          </h2>

          {/* Yes / No */}
          <div className="grid grid-cols-2 gap-2">
            <OutcomeChip
              label={yes?.label ?? "Yes"}
              pct={yesPct}
              tone="yes"
            />
            <OutcomeChip
              label={no?.label ?? "No"}
              pct={noPct}
              tone="no"
            />
          </div>

          {/* Stats — volume / liquidity / time */}
          <div className="grid grid-cols-3 gap-2 border-t border-ink-700 pt-3">
            <Stat
              icon={<TrendingUp size={11} />}
              label="Volume"
              value={formatUsdc(market.volumeUsdc)}
            />
            <Stat
              icon={<Droplets size={11} />}
              label="Liquidity"
              value={
                market.liquidityUsdc
                  ? formatUsdc(market.liquidityUsdc)
                  : "—"
              }
            />
            <ClosesAtStat closesAt={market.closesAt} />
          </div>
        </div>
      </Card>
    </article>
  );
}

/* ── Building blocks ─────────────────────────────────────────── */

function OutcomeChip({
  label,
  pct,
  tone,
}: {
  label: string;
  pct: number;
  tone: "yes" | "no";
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border px-3 py-3 transition",
        tone === "yes"
          ? "bg-green-500/10 border-green-500/35"
          : "bg-red-500/10 border-red-500/35"
      )}
    >
      <span
        className={cn(
          "text-[26px] font-extrabold leading-none tabular-nums",
          tone === "yes" ? "text-green-300" : "text-red-300"
        )}
      >
        {pct}%
      </span>
      <span className="mt-1 text-[10px] uppercase tracking-wider text-white/85 font-bold">
        {label}
      </span>
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex flex-col items-start gap-0.5 min-w-0">
      <div className="inline-flex items-center gap-1 text-ink-400 text-[10px] uppercase tracking-wider font-bold">
        {icon}
        <span>{label}</span>
      </div>
      <span className="text-[13px] font-bold text-white tabular-nums truncate">
        {value}
      </span>
    </div>
  );
}

/** Time-remaining stat — client-only so it re-renders every minute
 *  without re-fetching the page. Initial server render is computed
 *  from a hydration-stable seed so we don't flash a mismatched
 *  value on mount. */
function ClosesAtStat({ closesAt }: { closesAt: string }) {
  const [label, setLabel] = useState(() => formatTimeRemaining(closesAt));
  useEffect(() => {
    const tick = () => setLabel(formatTimeRemaining(closesAt));
    tick();
    const iv = setInterval(tick, 60_000);
    return () => clearInterval(iv);
  }, [closesAt]);
  return (
    <Stat icon={<Clock size={11} />} label="Closes" value={label} />
  );
}

/* ── Formatters ──────────────────────────────────────────────── */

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

function formatTimeRemaining(closesAt: string): string {
  const diff = new Date(closesAt).getTime() - Date.now();
  if (diff <= 0) return "Closed";
  const d = Math.floor(diff / 86_400_000);
  const h = Math.floor((diff % 86_400_000) / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return "<1m";
}

function formatCategory(c: string): string {
  switch (c) {
    case "POLITICS":
      return "Politics";
    case "CRYPTO":
      return "Crypto";
    case "SPORTS":
      return "Sports";
    case "ENTERTAINMENT":
      return "Entertainment";
    case "TECH":
      return "Tech";
    case "CULTURE":
      return "Culture";
    case "GENERAL":
      return "General";
    default:
      return c;
  }
}
