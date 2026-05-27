"use client";

// DexTokenList — the Sigma DEX surface on the Stage Chat drawer's "DEX"
// tab. Two modes:
//   • LIST  — fixed header (search + small Sigma/All scope toggle) over a
//     single scrollable column of Holders/Trending-style rounded boxes
//     (rank · graphic · $ticker + name · MC · 24h %).
//   • DETAIL — clicking a token TAKES OVER the whole drawer: a full-size
//     chart, the Sigma buy/sell, and a Pin / Overlay / Full-trade action
//     row. Back returns to the list.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Circle,
  Layers,
  LineChart,
  Pin as PinIcon,
  Search as SearchIcon,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";
import { TIMEFRAME_TABS } from "./LaunchMiniChart";
import { LaunchCandleChart } from "./LaunchCandleChart";
import { DataViewDropdown } from "./TradingDataPanel";
import { TokenGraphic } from "./TokenGraphic";
import { ACTIVE_GREEN } from "./SimpleSwapPanel";
import { usePinnedItems, type PinnedItem } from "./pinnedItems";
import { useOverlayItems } from "./overlayItems";
import { FAKE_SIGMA_LAUNCHES, type FakeSigmaLaunch } from "./fakeLaunches";

type DexScope = "creators" | "all";

export function DexTokenList({
  onFullTrade,
  activeTradeMint,
}: {
  /** Point the main Trading View's right-column swap at this token
   *  (the DEX detail's "Trade" action). */
  onFullTrade?: (token: FakeSigmaLaunch) => void;
  /** Mint currently loaded in the right-column swap. The detail's
   *  "Trade" CTA lights up in the swap's active green when it matches,
   *  so the button + the panel it drives read as one surface. */
  activeTradeMint?: string | null;
}) {
  const [scope, setScope] = useState<DexScope>("creators");
  const [query, setQuery] = useState("");
  const [selectedMint, setSelectedMint] = useState<string | null>(null);

  const tokens = useMemo(() => {
    const base = [...FAKE_SIGMA_LAUNCHES].sort(
      (a, b) => b.volumeUsd24h - a.volumeUsd24h
    );
    // "Trending Sigma Creators" = creators broadcasting live on Sigma
    // right now. "All Tokens" = the full DEX list.
    const scoped =
      scope === "creators" ? base.filter((t) => t.isLive) : base;
    const q = query.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter(
      (t) =>
        t.ticker.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.mint.toLowerCase().includes(q)
    );
  }, [scope, query]);

  const selectedToken = useMemo(
    () => FAKE_SIGMA_LAUNCHES.find((t) => t.mint === selectedMint) ?? null,
    [selectedMint]
  );

  // DETAIL takeover — replaces the entire list.
  if (selectedToken) {
    return (
      <DexTokenDetail
        key={selectedToken.mint}
        token={selectedToken}
        onBack={() => setSelectedMint(null)}
        onFullTrade={onFullTrade}
        isActiveTrade={activeTradeMint === selectedToken.mint}
      />
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Fixed header — search + a very small scope toggle, one line. */}
      <div className="shrink-0 px-3 pt-3 pb-2 border-b border-ink-800/70">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <SearchIcon
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500 pointer-events-none"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tokens"
              aria-label="Search tokens"
              className="h-8 w-full rounded-full bg-ink-900 border border-ink-700 pl-8 pr-7 text-[12px] text-white placeholder:text-ink-500 focus:outline-none focus:border-ink-500 transition"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-white transition"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div
            role="tablist"
            aria-label="DEX scope"
            className="shrink-0 flex p-0.5 rounded-full bg-ink-950 border border-ink-700"
          >
            <ScopeTab
              active={scope === "creators"}
              onClick={() => setScope("creators")}
              label="Sigma"
            />
            <ScopeTab
              active={scope === "all"}
              onClick={() => setScope("all")}
              label="All"
            />
          </div>
        </div>
      </div>

      {/* Single scroll area. */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="flex flex-col gap-1.5 px-3 py-3">
          {tokens.length === 0 ? (
            <div className="text-center text-[12px] text-ink-500 py-10">
              {query
                ? `No tokens match “${query}”.`
                : "No live Sigma creators right now."}
            </div>
          ) : (
            tokens.map((t, i) => {
              const up = t.change24h >= 0;
              return (
                <button
                  key={t.mint}
                  type="button"
                  onClick={() => setSelectedMint(t.mint)}
                  className="w-full flex items-center gap-3 rounded-xl border border-ink-800/70 bg-white/[0.02] hover:bg-white/[0.05] hover:border-ink-700 transition-colors px-3.5 py-2.5 text-left"
                >
                  <span className="text-[10px] font-extrabold tabular-nums text-ink-500 w-5 text-right shrink-0">
                    {i + 1}
                  </span>
                  <TokenGraphic
                    logoUrl={t.logoUrl}
                    emoji={t.emoji}
                    size={40}
                  />
                  <div className="min-w-0 flex-1 flex flex-col leading-tight">
                    <span className="text-[13px] font-extrabold text-white truncate">
                      ${t.ticker}
                    </span>
                    <span className="text-[11px] text-ink-400 truncate mt-0.5">
                      {t.name}
                    </span>
                  </div>
                  <div className="shrink-0 text-right leading-tight">
                    <div className="text-[13px] font-extrabold tabular-nums text-white">
                      ${formatMcap(t.marketCapUsd)}
                    </div>
                    <div
                      className={cn(
                        "text-[11px] font-extrabold tabular-nums mt-0.5",
                        up ? "text-green-300" : "text-rose-300"
                      )}
                      style={{
                        textShadow: up
                          ? "0 0 5px rgba(74,222,128,0.45)"
                          : "0 0 5px rgba(251,113,133,0.45)",
                      }}
                    >
                      {up ? "+" : ""}
                      {t.change24h.toFixed(1)}%
                    </div>
                  </div>
                  <ChevronRight size={16} className="shrink-0 text-ink-500" />
                </button>
              );
            })
          )}
        </div>
        {tokens.length > 0 && (
          <div className="px-3 pb-3 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
            {scope === "creators" ? "Live Sigma creators" : "Sigma DEX"} ·{" "}
            {tokens.length} tokens
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Detail takeover — full chart + buy/sell + actions ──────── */

function DexTokenDetail({
  token,
  onBack,
  onFullTrade,
  isActiveTrade,
}: {
  token: FakeSigmaLaunch;
  onBack: () => void;
  onFullTrade?: (token: FakeSigmaLaunch) => void;
  /** True when this token is the one currently loaded in the right
   *  panel — drives the "Trade" CTA's active-green highlight. */
  isActiveTrade?: boolean;
}) {
  const { pin } = usePinnedItems();
  const { overlay, setChartOverlay } = useOverlayItems();
  const [pinned, setPinned] = useState(false);
  const [overlaid, setOverlaid] = useState(false);
  // Chart timeframe — defaults to 15m; changed via the small dropdown
  // next to Overlay (no inline 1m/5m/15m/1H tab row anymore).
  const [tf, setTf] = useState<ChartRange>("15m");
  const up = token.change24h >= 0;

  const asItem: PinnedItem = {
    id: `token:${token.mint}`,
    kind: "token",
    label: `$${token.ticker}`,
    sublabel: token.name,
    data: token,
  };

  return (
    <div className="h-full flex flex-col">
      {/* No separate back row — it pushed the chart down. The back arrow
          lives at the far left of the action row so the chart sits
          higher. Scrolls if needed. */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {/* Actions — back · Pin · Overlay on the left; chart + trade
            controls (timeframe · Full) on the right. */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to DEX list"
              className="shrink-0 h-8 w-8 grid place-items-center rounded-full text-ink-300 hover:text-white hover:bg-ink-800 transition"
            >
              <ArrowLeft size={16} />
            </button>
            <ActionChip
              icon={PinIcon}
              label={pinned ? "Pinned" : "Pin"}
              active={pinned}
              onClick={() => {
                pin(asItem);
                setPinned(true);
              }}
            />
            <OverlayMenu
              active={overlaid}
              onBubble={() => {
                overlay(asItem);
                setOverlaid(true);
              }}
              onChart={() => {
                setChartOverlay(asItem);
                setOverlaid(true);
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <DataViewDropdown
              options={TIMEFRAME_TABS}
              value={tf}
              onChange={setTf}
            />
            {/* Trade — points the right-column swap at this token. The
                trailing arrow signals "this affects the panel to the
                right"; once active it glows in the swap's own bright
                green so the button + the panel read as one surface. */}
            <button
              type="button"
              onClick={() => onFullTrade?.(token)}
              aria-pressed={isActiveTrade}
              className={cn(
                "inline-flex items-center gap-1.5 h-8 pl-3 pr-2.5 rounded-full text-black text-[11px] font-extrabold uppercase tracking-wider transition",
                isActiveTrade ? "" : "bg-green-500 hover:bg-green-400"
              )}
              style={
                isActiveTrade
                  ? {
                      backgroundColor: ACTIVE_GREEN,
                      boxShadow: `0 0 14px ${ACTIVE_GREEN}99`,
                    }
                  : undefined
              }
            >
              Trade
              <ArrowRight size={14} />
            </button>
          </div>
        </div>

        {/* The detail view is focused on the chart; trading happens in
            the Full Trade modal. Compact token pill sits top-right. */}
        <div className="relative">
          <LaunchCandleChart
            mint={token.mint}
            height={280}
            range={tf}
            onRangeChange={setTf}
          />
          <div className="absolute top-1.5 left-1.5 inline-flex items-center gap-1.5 rounded-full bg-black/70 backdrop-blur border border-ink-700 pl-1 pr-2.5 py-1">
            <TokenGraphic
              logoUrl={token.logoUrl}
              emoji={token.emoji}
              size={18}
              rounded="rounded-full"
            />
            <span className="text-[11px] font-extrabold text-white">
              ${token.ticker}
            </span>
            <span
              className={cn(
                "text-[11px] font-extrabold tabular-nums",
                up ? "text-green-300" : "text-rose-300"
              )}
            >
              {up ? "+" : ""}
              {token.change24h.toFixed(1)}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Small pieces ───────────────────────────────────────────── */

/** Overlay control — a chip-styled dropdown with two ways to overlay the
 *  token on the video: a small floating "bubble" or the full "chart". */
function OverlayMenu({
  active,
  onBubble,
  onChart,
}: {
  active?: boolean;
  onBubble: () => void;
  onChart: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDoc);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          "inline-flex items-center gap-1.5 h-8 pl-3 pr-2 rounded-full border text-[11px] font-extrabold uppercase tracking-wider transition",
          active
            ? "border-green-400/50 bg-green-500/15 text-green-200"
            : "border-ink-700 text-ink-200 hover:text-white hover:border-ink-500"
        )}
      >
        <Layers size={13} />
        Overlay
        <ChevronDown
          size={12}
          className={cn("transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Overlay options"
          className="absolute left-0 top-full mt-1 z-30 min-w-[170px] rounded-xl border border-ink-600 bg-black shadow-2xl py-1"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onBubble();
              setOpen(false);
            }}
            className="w-full text-left px-3 py-2 text-[13px] text-white hover:bg-ink-800 transition inline-flex items-center gap-2"
          >
            <Circle size={13} />
            Overlay bubble
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onChart();
              setOpen(false);
            }}
            className="w-full text-left px-3 py-2 text-[13px] text-white hover:bg-ink-800 transition inline-flex items-center gap-2"
          >
            <LineChart size={13} />
            Overlay chart
          </button>
        </div>
      )}
    </div>
  );
}

function ActionChip({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: typeof PinIcon;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-[11px] font-extrabold uppercase tracking-wider transition",
        active
          ? "border-green-400/50 bg-green-500/15 text-green-200"
          : "border-ink-700 text-ink-200 hover:text-white hover:border-ink-500"
      )}
    >
      <Icon size={13} />
      {label}
    </button>
  );
}

function ScopeTab({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "shrink-0 h-6 px-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition inline-flex items-center justify-center",
        active ? "bg-green-500 text-black" : "text-ink-300 hover:text-white"
      )}
      style={
        active
          ? { boxShadow: "0 6px 18px -8px rgba(74, 222, 128, 0.65)" }
          : undefined
      }
    >
      {label}
    </button>
  );
}

function formatMcap(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
