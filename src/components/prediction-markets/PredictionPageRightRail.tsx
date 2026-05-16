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
// Slice 2B status:
//   - Trader leaderboard now reads from real API routes:
//       /api/prediction-markets/traders/top         (DEFAULT mode)
//       /api/prediction-markets/[slug]/traders      (DETAIL mode)
//   - Buy YES / Buy NO buttons now open <PredictionBuyForm /> INLINE
//     in the right rail (replacing the buttons until Cancel or
//     successful bet). No modal hop for the page surface.
//
// Still placeholder (lands in slices 2C–2F):
//   - Multi-line chart with snapshot history (placeholder SVG today)
//   - Crypto micro markets (Up/Down disabled until price-feed worker)
//   - News feed below trade (binary markets only)
//   - Activity overlay (PFP markers on chart at bet timestamps)

import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Loader2,
  TrendingUp,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { LivePredictionCardData } from "./LivePredictionCard";
import {
  PredictionBuyForm,
  type BuyFormSuccessPayload,
} from "./PredictionBuyForm";
import {
  PredictionPriceChart,
  type ActivityMarker,
} from "./PredictionPriceChart";
import { PredictionActivityStream } from "./PredictionActivityStream";
import { PredictionNewsFeed } from "./PredictionNewsFeed";
import { CryptoMicroLiveChart } from "./CryptoMicroLiveChart";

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
      <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
        <CryptoMicroPanel />
      </div>
    </div>
  );
}

/* ── Trader data hooks ───────────────────────────────────────── */

interface TraderRow {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  pnlUsdc: string;
  pnlPct: number;
  betCount: number;
  marketCount?: number;
}

interface UseTradersState {
  traders: TraderRow[];
  loading: boolean;
  error: string | null;
}

function useTraders(url: string | null): UseTradersState {
  const [state, setState] = useState<UseTradersState>({
    traders: [],
    loading: true,
    error: null,
  });
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    (async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`Status ${res.status}`);
        const data = (await res.json()) as {
          ok?: boolean;
          traders?: TraderRow[];
        };
        if (cancelled) return;
        setState({
          traders: data.traders ?? [],
          loading: false,
          error: null,
        });
      } catch (err) {
        if (cancelled) return;
        setState({
          traders: [],
          loading: false,
          error: err instanceof Error ? err.message : "Fetch failed",
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);
  return state;
}

/* ── DEFAULT mode — platform-wide stats + leaderboard ─────────── */

function DefaultModeContent() {
  const { traders, loading, error } = useTraders(
    "/api/prediction-markets/traders/top"
  );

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
        {loading ? (
          <LeaderboardSkeleton />
        ) : traders.length === 0 ? (
          <p className="text-[12px] text-ink-400 px-2 py-3 text-center">
            {error
              ? "Couldn't load traders right now."
              : "No bets placed yet. Be the first."}
          </p>
        ) : (
          traders.slice(0, 5).map((t, i) => (
            <TraderRowComponent key={t.userId} rank={i + 1} trader={t} />
          ))
        )}
      </div>

      <Section title="Volume — last 24h" icon={<TrendingUp size={12} />}>
        <Stat label="All markets" value={`$${aggregate24h(traders)}`} />
        <Stat label="Active traders" value={`${traders.length}`} />
      </Section>

      <Section title="Most active" icon={<Users size={12} />}>
        <Stat
          label="Bets placed (all open)"
          value={`${traders.reduce((s, t) => s + t.betCount, 0)}`}
        />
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
  // Local overrides so the displayed prices refresh from the bet
  // route's response without a refetch. Reset when the market id
  // changes (parent swapped the selected card).
  const [localOutcomes, setLocalOutcomes] = useState(market.outcomes);
  useEffect(() => {
    setLocalOutcomes(market.outcomes);
  }, [market.id, market.outcomes]);

  const [yes, no] = localOutcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);

  const { traders, loading } = useTraders(
    `/api/prediction-markets/${market.slug}/traders`
  );

  // Activity items are owned here so the chart + activity stream
  // share one source. The stream component fetches on mount and
  // polls every 20s; it passes the latest items up via onItems
  // so the chart overlay re-renders with the latest markers.
  const [activity, setActivity] = useState<ActivityMarker[]>([]);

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
        <BigLeadDisplay yesPct={yesPct} noPct={noPct} />
        <div className="text-[11px] text-ink-400 tabular-nums">
          {formatUsdc(market.volumeUsdc)} volume
        </div>
      </header>

      <PredictionPriceChart
        slug={market.slug}
        fallbackOutcomes={localOutcomes}
        activity={activity}
      />

      <InlineTrade
        marketId={market.id}
        outcomes={localOutcomes}
        onSuccess={(result) => {
          // Refresh displayed prices from the server's response so
          // the BigLeadDisplay + button labels update immediately
          // without a refetch.
          setLocalOutcomes(
            localOutcomes.map((o) => {
              const updated = result.market.outcomes.find(
                (u) => u.id === o.id
              );
              return updated
                ? {
                    id: updated.id,
                    label: updated.label,
                    currentPrice: updated.currentPrice,
                  }
                : o;
            })
          );
        }}
      />

      {/* News feed — binary markets only. Multi-outcome / sports /
          crypto-micro have their own type-specific signal blocks
          that land in slice 2E. */}
      {localOutcomes.length === 2 && (
        <Section title="News" icon={null}>
          <PredictionNewsFeed category={market.category} />
        </Section>
      )}

      <Section title="Top traders" icon={<Users size={12} />}>
        {loading ? (
          <LeaderboardSkeleton />
        ) : traders.length === 0 ? (
          <p className="text-[12px] text-ink-400 px-2 py-3 text-center">
            No bets on this market yet.
          </p>
        ) : (
          <>
            {traders.slice(0, 5).map((t, i) => (
              <TraderRowComponent key={t.userId} rank={i + 1} trader={t} />
            ))}
            {traders.length > 5 && (
              <button
                type="button"
                className="w-full mt-1 px-2 py-1.5 rounded-md text-[11px] text-ink-300 hover:text-white hover:bg-ink-800 transition inline-flex items-center justify-center gap-1"
              >
                See all {traders.length} traders
                <ChevronRight size={11} />
              </button>
            )}
          </>
        )}
      </Section>

      <Section title="Activity" icon={null}>
        <PredictionActivityStream
          slug={market.slug}
          onItems={(items) => {
            // Map activity items into the chart-marker shape and
            // hoist into local state so the chart overlay updates
            // in sync with the comments stream below.
            setActivity(
              items.map((i) => ({
                betId: i.betId,
                createdAt: i.createdAt,
                username: i.user.username,
                avatarUrl: i.user.avatarUrl,
                priceAtBet: i.priceAtBet,
                stakeUsdc: i.stakeUsdc,
                side: i.side,
              }))
            );
          }}
        />
      </Section>
    </div>
  );
}

/* ── Inline trade — Buy YES / Buy NO buttons swap for the form ─ */

function InlineTrade({
  marketId,
  outcomes,
  onSuccess,
}: {
  marketId: string;
  outcomes: LivePredictionCardData["outcomes"];
  onSuccess: (result: BuyFormSuccessPayload) => void;
}) {
  const [activeOutcomeId, setActiveOutcomeId] = useState<string | null>(null);
  const activeOutcome = activeOutcomeId
    ? outcomes.find((o) => o.id === activeOutcomeId) ?? null
    : null;

  const [successBanner, setSuccessBanner] = useState<{
    side: string;
    stake: number;
  } | null>(null);

  // Form open — render it in place of the buttons until cancel
  // or success.
  if (activeOutcome) {
    return (
      <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-ink-300">
            Place bet
          </span>
          <button
            type="button"
            onClick={() => setActiveOutcomeId(null)}
            className="inline-flex items-center gap-1 text-[11px] text-ink-400 hover:text-white transition"
          >
            <ChevronLeft size={11} />
            Cancel
          </button>
        </div>
        <PredictionBuyForm
          marketId={marketId}
          outcome={activeOutcome}
          compact
          onSuccess={(result) => {
            onSuccess(result);
            setSuccessBanner({
              side: activeOutcome.label,
              stake: result.stakeUsdc,
            });
            setActiveOutcomeId(null);
            setTimeout(() => setSuccessBanner(null), 2400);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => outcomes[0] && setActiveOutcomeId(outcomes[0].id)}
          className="h-11 rounded-xl bg-green-700 hover:bg-green-500 text-white text-[13px] font-extrabold uppercase tracking-wider transition shadow-inner"
        >
          Buy YES
        </button>
        <button
          type="button"
          onClick={() => outcomes[1] && setActiveOutcomeId(outcomes[1].id)}
          className="h-11 rounded-xl bg-red-700 hover:bg-red-500 text-white text-[13px] font-extrabold uppercase tracking-wider transition shadow-inner"
        >
          Buy NO
        </button>
      </div>
      {successBanner && (
        <div className="rounded-lg border border-green-500/45 bg-green-500/15 px-2.5 py-1.5 text-[11px] text-green-200 text-center font-bold">
          Bet placed — ${successBanner.stake.toLocaleString()} on{" "}
          {successBanner.side}
        </div>
      )}
    </div>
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
                  selected ? "bg-white text-black" : "text-ink-300 hover:text-white"
                )}
              >
                {a}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider font-bold text-ink-300">
            {asset === "SOL" ? "Will SOL be UP in 5m?" : "Will BTC be UP in 5m?"}
          </span>
          <span className="text-[10px] text-ink-400 tabular-nums inline-flex items-center gap-1">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
            </span>
            closes 4:08
          </span>
        </div>
        <div className="flex items-baseline gap-2">
          <span
            className="text-2xl font-extrabold text-white tabular-nums leading-none"
            style={{
              textShadow: "0 0 14px rgba(34, 197, 94, 0.45)",
            }}
          >
            {asset === "SOL" ? "$189.40" : "$73,438"}
          </span>
          <span className="text-[11px] text-green-300 font-bold tabular-nums">
            +0.4%
          </span>
        </div>
        {/* Real-time animated green-glow chart. Client-side random
            walk drives the visual until the Pyth/Coinbase feed
            worker lands. */}
        <div className="-mx-1">
          <CryptoMicroLiveChart asset={asset} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled
            className="h-9 rounded-lg bg-green-700 text-white text-[12px] font-extrabold uppercase tracking-wider opacity-60 cursor-not-allowed"
            title="Crypto micro markets — coming soon"
          >
            Up
          </button>
          <button
            type="button"
            disabled
            className="h-9 rounded-lg bg-red-700 text-white text-[12px] font-extrabold uppercase tracking-wider opacity-60 cursor-not-allowed"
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

function LeaderboardSkeleton() {
  return (
    <div className="flex items-center justify-center py-4 text-ink-400">
      <Loader2 size={14} className="animate-spin" />
    </div>
  );
}

function TraderRowComponent({
  rank,
  trader,
}: {
  rank: number;
  trader: TraderRow;
}) {
  const negative = trader.pnlPct < 0;
  const sign = trader.pnlPct >= 0 ? "+" : "";
  return (
    <div className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-white/5 transition cursor-pointer">
      <span className="text-[10px] text-ink-500 tabular-nums w-3">{rank}</span>
      <span className="flex-1 min-w-0 truncate text-[12px] font-bold text-white">
        @{trader.username}
      </span>
      <span
        className={cn(
          "text-[9px] uppercase font-extrabold tracking-wider px-1 py-0.5 rounded",
          trader.side === "YES"
            ? "bg-green-500/20 text-green-300"
            : "bg-red-500/20 text-red-300"
        )}
      >
        {trader.side}
      </span>
      <span className="text-[11px] font-bold text-white tabular-nums">
        {formatUsdc(trader.stakeUsdc)}
      </span>
      <span
        className={cn(
          "text-[10px] font-bold tabular-nums w-10 text-right",
          negative ? "text-red-300" : "text-green-300"
        )}
      >
        {sign}{trader.pnlPct.toFixed(0)}%
      </span>
    </div>
  );
}

/* ── Misc helpers ─────────────────────────────────────────────── */

function aggregate24h(traders: TraderRow[]): string {
  // Rough proxy until the bet route emits 24h-bucketed metrics —
  // sum the platform-wide stake totals returned by the top-traders
  // endpoint. Reasonable enough for the DEFAULT-mode stats block.
  const total = traders.reduce(
    (sum, t) => sum + Number(t.stakeUsdc),
    0
  );
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(1)}M`;
  if (total >= 1_000) return `${(total / 1_000).toFixed(1)}K`;
  return total.toFixed(0);
}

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
  const toneClass = yesLeading ? "text-green-300" : "text-red-300";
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
