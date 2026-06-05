"use client";

// Trade view — fourth live-space layout option.
//
// Layout (desktop):
//   ┌────────────────────────────────────────────────────────┐
//   │                Token search bar (sticky)               │
//   ├──────────────────────┬─────────────────────────────────┤
//   │                      │                                 │
//   │    Host video /      │     Live price chart            │
//   │    audio surface     │     (Moralis widget slot)       │
//   │                      │                                 │
//   ├──────────────────────┴─────────────────────────────────┤
//   │                  Live chat (full width)                │
//   └────────────────────────────────────────────────────────┘
//
// On mobile the top split stacks: search → host → chart → chat.
//
// The chart slot renders an iframe that points at the Moralis embed
// URL pattern below. Until a token is picked we render a procedural
// SVG sparkline so the panel never reads as broken / empty. The
// Moralis URL pattern matches their public embed format — adjust
// when the production widget URL is finalized.

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { generateCandles } from "@/lib/charts/generateCandles";

// Lazy-load the candlestick engine + its `lightweight-charts` (~3 MB
// unminified) dep so consumers of this module that don't actually
// render a chart (PostCard's ChartPlaceholder, AudioSpaceLayout's
// TradeViewLayout shell) don't ship the charting library in their
// initial bundle. Chunk is shared with the launchpad modal's
// LaunchCandleChart, so a hot dive into either path warms it for the
// other. Loading state matches Max AI's "thinking" indicator — three
// staggered pulsing green orbs (animate-max-think) — so the chart
// area reads as "actively loading" while the rest of the surface
// (video, chat, swap) renders immediately.
const TradingViewCandles = dynamic(
  () =>
    import("@/components/charts/TradingViewCandles").then((m) => ({
      default: m.TradingViewCandles,
    })),
  {
    ssr: false,
    loading: () => (
      <div
        className="absolute inset-0 flex items-center justify-center bg-ink-900/40"
        aria-label="Loading chart"
        role="status"
      >
        <div className="flex items-center gap-2">
          {[0, 180, 360].map((delay) => (
            <span
              key={delay}
              className="block rounded-full bg-green-400 animate-max-think"
              style={{
                width: 10,
                height: 10,
                animationDelay: `${delay}ms`,
                filter:
                  "drop-shadow(0 0 5px rgba(74, 222, 128, 0.75)) drop-shadow(0 0 10px rgba(74, 222, 128, 0.4))",
              }}
            />
          ))}
        </div>
      </div>
    ),
  }
);
import { VideoTrack } from "@livekit/components-react";
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { ChatPanel } from "./ChatPanel";
import {
  searchFakePumpFunTokens,
  type FakePumpFunToken,
} from "@/lib/fake-pumpfun-tokens";
import { cn } from "@/lib/utils";

// `generateCandles` used to be re-exported here for MobileLiveLayout's
// TA drawing layer; that consumer now imports it directly from
// `@/lib/charts/generateCandles` (pure module, no lightweight-charts
// dep) so importing `TradeViewLayout` for `ChartPlaceholder` no longer
// drags the charting library into bundles that don't render candles.

interface TradeHost {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isCreator: boolean;
}

interface Props {
  streamId: string;
  /** Host whose camera (or avatar fallback) anchors the LEFT panel. */
  host: TradeHost;
  /** LiveKit camera track for the host, when available. */
  hostTrackRef: any | null;
  /** Whether the viewer can search/select tokens. Non-creators see the
   *  selected token but can't change it — token selection is the
   *  host's prerogative, broadcast to everyone. */
  canPickToken: boolean;
  /** Currently selected token broadcast by the host. null = no token
   *  picked yet (placeholder chart shown). */
  selectedToken: FakePumpFunToken | null;
  /** Setter — called when the host picks a token in the search panel. */
  onSelectToken: (t: FakePumpFunToken | null) => void;
  /** Current viewer for chat identity. */
  currentUser: { id: string; username: string; displayName?: string | null };
}

/* ────────────────────────────────────────────────────────────────── */

export function TradeViewLayout({
  streamId,
  host,
  hostTrackRef,
  canPickToken,
  selectedToken,
  onSelectToken,
  currentUser,
}: Props) {
  return (
    <div className="flex flex-col h-full min-h-0 bg-ink-900">
      {/* ─── Search bar ──────────────────────────────────────────── */}
      <div className="shrink-0 px-3 lg:px-4 py-3 border-b border-ink-700">
        <TokenSearch
          canPick={canPickToken}
          selected={selectedToken}
          onSelect={onSelectToken}
        />
      </div>

      {/* ─── Top: host LEFT + chart RIGHT ────────────────────────
          50/50 split on desktop, stacked on mobile. `min-h-0` is the
          critical part — without it the chart iframe can grow past
          its parent and push the chat off-screen. */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-3 px-3 lg:px-4 py-3">
        <HostPanel host={host} trackRef={hostTrackRef} />
        <ChartPanel token={selectedToken} />
      </div>

      {/* ─── Bottom: chat (full width) ───────────────────────────
          Same ChatPanel as Audio/Stage/Podcast. `flex-[2]` gives it
          ~28% of the viewport on desktop, ~40% on mobile (where the
          stack above takes more vertical room). */}
      <div className="flex-[2] min-h-0 border-t border-ink-700 px-2 sm:px-3 pt-1 flex flex-col">
        <ChatPanel
          streamId={streamId}
          currentUser={currentUser}
          showHeader
        />
      </div>
    </div>
  );
}

/* ── Token search ─────────────────────────────────────────────── */

function TokenSearch({
  canPick,
  selected,
  onSelect,
}: {
  canPick: boolean;
  selected: FakePumpFunToken | null;
  onSelect: (t: FakePumpFunToken | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Click outside to close the dropdown — the search input keeps focus
  // even if the user wanders, so we don't lose typed query.
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const results = useMemo(() => searchFakePumpFunTokens(query, 6), [query]);

  // When a non-host is in the room they see the selected-token chip but
  // the input is disabled — only the creator can swap the chart target.
  if (!canPick) {
    return (
      <div className="flex items-center gap-2">
        <Search size={14} className="text-ink-400 shrink-0" />
        {selected ? (
          <SelectedTokenChip token={selected} />
        ) : (
          <span className="text-sm text-ink-400">
            Host hasn't picked a token yet…
          </span>
        )}
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="relative">
      {selected ? (
        <div className="flex items-center gap-2">
          <SelectedTokenChip token={selected} />
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="h-9 w-9 inline-flex items-center justify-center rounded-full border border-ink-600 text-ink-300 hover:text-white hover:border-white transition"
            aria-label="Clear selected token"
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        <>
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
            />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              placeholder="Search Pump.fun by ticker or contract address"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="
                h-11 w-full rounded-2xl
                bg-ink-900 border border-ink-600
                pl-10 pr-4 text-white text-sm placeholder:text-ink-500
                font-mono
                focus:outline-none focus:border-blue-400/70 transition
              "
              style={{
                boxShadow: open
                  ? "0 0 0 3px rgba(59, 130, 246, 0.18)"
                  : undefined,
              }}
            />
          </div>

          {/* Dropdown — empty state, results, or zero-match copy */}
          {open && (
            <div className="absolute z-30 mt-1 left-0 right-0 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl overflow-hidden">
              {query.trim() === "" ? (
                <div className="px-4 py-3 text-[12px] text-ink-400">
                  Type a ticker (BONK, WIF, SIGMA…) or paste a Solana
                  contract address.
                </div>
              ) : results.length === 0 ? (
                <div className="px-4 py-3 text-[12px] text-ink-400">
                  No tokens matched “{query}”.
                </div>
              ) : (
                <ul className="max-h-72 overflow-y-auto py-1">
                  {results.map((t) => (
                    <li key={t.address}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelect(t);
                          setOpen(false);
                          setQuery("");
                        }}
                        className="w-full text-left px-3 py-2.5 hover:bg-ink-800 transition flex items-center gap-3"
                      >
                        <TickerOrb ticker={t.ticker} />
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-bold text-white">
                            ${t.ticker}
                            <span className="text-ink-400 font-normal ml-2">
                              {t.name}
                            </span>
                          </span>
                          <span className="block text-[11px] text-ink-500 truncate font-mono">
                            {t.address}
                          </span>
                        </span>
                        <PriceTag price={t.priceUsd} change={t.change24h} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SelectedTokenChip({ token }: { token: FakePumpFunToken }) {
  return (
    <div className="flex items-center gap-2 px-3 h-11 rounded-2xl bg-ink-800 border border-blue-500/40 flex-1 min-w-0">
      <TickerOrb ticker={token.ticker} />
      <div className="flex-1 min-w-0">
        <div className="text-sm font-bold text-white truncate">
          ${token.ticker}
          <span className="ml-2 text-ink-400 font-normal">{token.name}</span>
        </div>
        <div className="text-[10px] text-ink-500 truncate font-mono">
          {token.address}
        </div>
      </div>
      <PriceTag price={token.priceUsd} change={token.change24h} />
    </div>
  );
}

function TickerOrb({ ticker }: { ticker: string }) {
  return (
    <span className="h-9 w-9 shrink-0 rounded-full bg-gradient-to-br from-blue-500/30 to-blue-500/10 border border-blue-400/30 inline-flex items-center justify-center text-[10px] font-extrabold text-white tracking-tight">
      {ticker.slice(0, 4)}
    </span>
  );
}

function PriceTag({ price, change }: { price: number; change: number }) {
  const up = change >= 0;
  return (
    <span className="shrink-0 text-right">
      <span className="block text-sm font-bold text-white tabular-nums">
        ${formatPrice(price)}
      </span>
      <span
        className={cn(
          "inline-flex items-center gap-0.5 text-[11px] font-bold tabular-nums",
          up ? "text-green-300" : "text-red-300"
        )}
      >
        {up ? <ArrowUp size={9} /> : <ArrowDown size={9} />}
        {Math.abs(change).toFixed(1)}%
      </span>
    </span>
  );
}

function formatPrice(p: number): string {
  if (p >= 1) return p.toFixed(2);
  if (p >= 0.01) return p.toFixed(4);
  return p.toExponential(2);
}

/* ── Host panel (LEFT) ────────────────────────────────────────── */

function HostPanel({
  host,
  trackRef,
}: {
  host: TradeHost;
  trackRef: any | null;
}) {
  return (
    <div className="relative bg-ink-900 rounded-2xl overflow-hidden border border-ink-600 min-h-[200px]">
      {trackRef ? (
        <VideoTrack trackRef={trackRef} className="w-full h-full object-cover" />
      ) : (
        // Audio-only host — big avatar centered with subtle radial glow,
        // matches the visual weight of the chart panel on the right.
        <div className="absolute inset-0 flex items-center justify-center">
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(circle at center, rgba(59, 130, 246, 0.16) 0%, transparent 60%)",
            }}
          />
          <Avatar
            src={host.avatarUrl}
            alt={host.username}
            size={160}
            className="!rounded-3xl ring-2 ring-white/20"
          />
        </div>
      )}
      {/* Identity chip — same shape as the audio/stage/podcast tiles */}
      <div className="absolute bottom-2 left-2 bg-black/70 rounded-md px-2 py-1">
        <div className="text-[11px] font-bold text-white truncate">
          @{host.username}
        </div>
        <div className="text-[10px] text-ink-300">
          {host.isCreator ? "Host" : "Co-Host"}
        </div>
      </div>
    </div>
  );
}

/* ── Chart panel (RIGHT) ──────────────────────────────────────── */

function ChartPanel({ token }: { token: FakePumpFunToken | null }) {
  // Moralis embed URL pattern. Adjust when the production widget URL
  // is finalized; for now we render the iframe and let it fail gracefully
  // back to the placeholder underlay if the host blocks embedding.
  const iframeSrc = token
    ? `https://moralis.com/chart-widget/?chainId=solana&address=${encodeURIComponent(token.address)}&theme=dark`
    : null;

  return (
    <div className="relative bg-ink-900 rounded-2xl overflow-hidden border border-ink-600 min-h-[200px] flex flex-col">
      {/* Header — token name + price + 24h change. Mirrors the chip in
          the search bar so the eye links them. */}
      <div className="shrink-0 flex items-center justify-between px-3 lg:px-4 py-2.5 border-b border-ink-700 bg-black/50">
        {token ? (
          <>
            <div className="flex items-center gap-2 min-w-0">
              <TickerOrb ticker={token.ticker} />
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">
                  ${token.ticker}
                  <span className="ml-2 text-ink-400 font-normal">
                    {token.name}
                  </span>
                </div>
                <div className="text-[10px] text-ink-500 tabular-nums">
                  MC ${formatCompact(token.marketCapUsd)} · {token.address.slice(0, 6)}…
                </div>
              </div>
            </div>
            <div className="shrink-0 flex items-center gap-2">
              <PriceTag price={token.priceUsd} change={token.change24h} />
              <a
                href={`https://pump.fun/${token.address}`}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-ink-600 text-ink-300 hover:text-white hover:border-white transition"
                aria-label="Open on Pump.fun"
                title="Open on Pump.fun"
              >
                <ExternalLink size={12} />
              </a>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 text-ink-400 text-sm">
            <TrendingUp size={14} />
            Pick a token to load the chart
          </div>
        )}
      </div>

      {/* Chart body — iframe layered over the placeholder underlay so
          if the iframe is blocked / loading / not yet wired we still
          show a chart-shaped surface. */}
      <div className="relative flex-1 min-h-0 bg-black">
        {/* Placeholder chart underlay — always rendered. The iframe
            sits on top and covers it when (and only when) it loads. */}
        <ChartPlaceholder
          seed={token?.address ?? "default"}
          up={(token?.change24h ?? 0) >= 0}
          dim={!!token}
        />
        {iframeSrc && (
          <iframe
            key={iframeSrc}
            src={iframeSrc}
            className="absolute inset-0 w-full h-full bg-transparent"
            title="Live price chart"
            // sandbox keeps the embed from punching out of the room.
            sandbox="allow-scripts allow-same-origin"
            loading="lazy"
          />
        )}
        {/* Buy / Sell affordance — UI only for now. Lives inside the
            chart panel so it always reads as "the trading surface". */}
        {token && (
          <div className="absolute bottom-3 left-3 right-3 flex gap-2 z-10">
            <button
              type="button"
              className="
                flex-1 h-11 rounded-xl
                bg-green-500 hover:bg-green-400 active:bg-green-600
                text-black font-extrabold tracking-wide text-sm
                transition flex items-center justify-center gap-1.5
              "
              style={{
                boxShadow:
                  "0 0 14px rgba(74, 222, 128, 0.45), 0 0 30px rgba(74, 222, 128, 0.18)",
              }}
            >
              <ArrowUp size={14} /> Buy
            </button>
            <button
              type="button"
              className="
                flex-1 h-11 rounded-xl
                bg-red-500 hover:bg-red-400 active:bg-red-600
                text-white font-extrabold tracking-wide text-sm
                transition flex items-center justify-center gap-1.5
              "
              style={{
                boxShadow:
                  "0 0 14px rgba(239, 68, 68, 0.45), 0 0 30px rgba(239, 68, 68, 0.18)",
              }}
            >
              <ArrowDown size={14} /> Sell
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Placeholder chart (decorative) ───────────────────────────── */

/**
 * Procedural sparkline with up/down trend, deterministic per seed so it
 * doesn't flicker on re-render. Used as both the empty state and the
 * underlay behind the Moralis iframe.
 */
export function ChartPlaceholder({
  seed,
  up,
  dim,
}: {
  seed: string;
  up: boolean;
  dim?: boolean;
}) {
  const path = useMemo(
    () => generateChartPath(seed, 64, 1000, 240, up),
    [seed, up]
  );
  const color = up ? "#34d399" : "#f87171";
  const fillStop = up ? "#10b981" : "#dc2626";

  return (
    <svg
      viewBox="0 0 1000 240"
      preserveAspectRatio="none"
      className={cn(
        "absolute inset-0 w-full h-full transition-opacity",
        dim ? "opacity-25" : "opacity-60"
      )}
      aria-hidden
    >
      <defs>
        <linearGradient id={`chart-fill-${seed}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={fillStop} stopOpacity="0.45" />
          <stop offset="100%" stopColor={fillStop} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d={`${path} L 1000 240 L 0 240 Z`}
        fill={`url(#chart-fill-${seed})`}
      />
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function generateChartPath(
  seed: string,
  points: number,
  width: number,
  height: number,
  up: boolean
): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) / 0xffffffff);
  };

  const margin = 16;
  const usable = height - margin * 2;
  let y = up ? height * 0.78 : height * 0.32;
  const trendStep = (usable * 0.55) / points;
  const dir = up ? -1 : 1;
  let path = `M 0 ${y.toFixed(1)}`;
  for (let i = 1; i <= points; i++) {
    const x = (i / points) * width;
    const trend = dir * trendStep;
    const noise = (rand() - 0.5) * (usable * 0.18);
    y = clamp(y + trend + noise, margin, height - margin);
    path += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return path;
}

function clamp(n: number, min: number, max: number) {
  return n < min ? min : n > max ? max : n;
}

/**
 * Public wrapper kept BYTE-FOR-BYTE compatible with the original
 * SVG-based CandlestickChart prop signature ({ seed, up, priceUsd?,
 * timeframe? }). Internally delegates to `TradingViewChart`, which
 * uses TradingView's `lightweight-charts` canvas instead of the
 * old hand-rolled SVG. OHLC data is still synthetic (deterministic
 * per `seed`); only the rendering engine changed.
 *
 * Existing callers (VideoTickerOverlay's chart slot, the live-room
 * trade-view chart panel, anywhere else that imports CandlestickChart)
 * keep working without prop changes. Empty seed → "No chart data"
 * empty state, handled inside TradingViewChart.
 */
// Timeframe labels the live-room chart wrapper accepts (a subset of the
// launchpad's ChartRange). The candle-count + bar-interval maps now live
// in the shared TradingViewCandles module.
type ChartTimeframe = "1m" | "5m" | "15m" | "4h";

/**
 * CandlestickChart — public wrapper kept BYTE-FOR-BYTE compatible with
 * its previous prop signature `{ seed, up, priceUsd?, timeframe? }` so
 * existing callers (VideoTickerOverlay's chart slot, TradeView's chart
 * panel, anywhere else that imports it) continue to work without any
 * upstream prop changes. Internally it now delegates rendering to
 * TradingViewChart, which uses TradingView's `lightweight-charts`
 * canvas instead of the previous hand-rolled SVG.
 *
 * Empty seed → "No chart data" empty state (handled inside
 * TradingViewChart) — same behavior as before.
 */
export function CandlestickChart({
  seed,
  up,
  priceUsd,
  timeframe,
}: {
  seed: string;
  up: boolean;
  priceUsd?: number;
  /** Chart timeframe — drives candle count (visual density). Defaults
   *  to "5m" for legacy callers that haven't migrated. */
  timeframe?: ChartTimeframe;
}) {
  // Passive (no volume, no crosshair, no scroll/scale) — preserves the
  // live-room chart geometry the TA drawing layer is pixel-aligned to.
  return (
    <TradingViewCandles
      seed={seed}
      up={up}
      priceUsd={priceUsd}
      timeframe={timeframe ?? "5m"}
    />
  );
}


function formatCompact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
