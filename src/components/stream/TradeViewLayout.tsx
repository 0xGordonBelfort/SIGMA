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
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type UTCTimestamp,
} from "lightweight-charts";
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
    <div className="flex flex-col h-full min-h-0 bg-black">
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
            <div className="absolute z-30 mt-1 left-0 right-0 rounded-2xl border border-ink-600 bg-black shadow-2xl overflow-hidden">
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
    <div className="flex items-center gap-2 px-3 h-11 rounded-2xl bg-ink-900 border border-blue-500/40 flex-1 min-w-0">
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
// Timeframe-driven candle counts — kept in lockstep with the
// TIMEFRAME_CANDLE_COUNT export from MobileLiveLayout.tsx. Inlined
// here as a private constant to avoid a circular import (this file is
// imported by MobileLiveLayout, so importing back from there would
// create a cycle). If you change one map, change the other.
type ChartTimeframe = "1m" | "5m" | "15m" | "4h";
const CHART_CANDLE_COUNT: Record<ChartTimeframe, number> = {
  "1m": 120,
  "5m": 60,
  "15m": 28,
  "4h": 12,
};
// Bar interval in seconds, matching each timeframe label. Used to
// stamp synthetic UTC timestamps onto the fake candles so the
// TradingView time axis reads as a believable recent window.
const CHART_BAR_INTERVAL_SECS: Record<ChartTimeframe, number> = {
  "1m": 60,
  "5m": 5 * 60,
  "15m": 15 * 60,
  "4h": 4 * 60 * 60,
};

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
  return (
    <TradingViewChart
      seed={seed}
      up={up}
      priceUsd={priceUsd}
      timeframe={timeframe}
    />
  );
}

/* ── TradingViewChart ────────────────────────────────────────────────
 * Renders a real candlestick chart using TradingView's
 * `lightweight-charts` canvas library. OHLC data is still synthetic
 * (no live data feed) — the existing seeded `generateCandles` produces
 * the same deterministic { open, high, low, close } walk per token,
 * and we layer on synthetic UTC timestamps spaced by the timeframe's
 * bar interval so the chart's time axis reads as "recent N candles
 * ending now."
 *
 * Same prop signature as CandlestickChart:
 *   - seed       — token address (or any stable string), drives the PRNG
 *   - up         — directional bias for the synthetic walk
 *   - priceUsd   — (optional) anchor for the rightmost close, lets the
 *                  price-axis labels show realistic dollar values
 *   - timeframe  — (optional, default "5m") drives candle count + bar
 *                  interval for the time axis
 *
 * Styling notes:
 *   - Background is transparent — any gradient applied to the chart's
 *     container (e.g. the dark bottom-fade behind the in-video overlay)
 *     shows through.
 *   - Crosshair / scroll / scale are disabled — this chart is a passive
 *     visual indicator, not an interactive trader's chart. Tap targets
 *     in the surrounding overlay (info pill, etc.) own the interactions.
 *   - Up/down candle palette matches the previous SVG implementation
 *     (#22c55e / #ef4444) so swapping chart engines doesn't change the
 *     room's color identity.
 */
export function TradingViewChart({
  seed,
  up,
  priceUsd,
  timeframe,
}: {
  seed: string;
  up: boolean;
  priceUsd?: number;
  timeframe?: ChartTimeframe;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);

  const tf: ChartTimeframe = timeframe ?? "5m";
  const candleCount = CHART_CANDLE_COUNT[tf];
  const intervalSecs = CHART_BAR_INTERVAL_SECS[tf];

  // Build the OHLC dataset deterministically from seed + up. Timestamps
  // are anchored to "now" at the rightmost candle and walk backward
  // by `intervalSecs` per bar so the time axis shows a believable
  // recent window for whichever timeframe the user selected.
  // Open/high/low/close get scaled to the token's real `priceUsd`
  // (when provided) so the axis labels read as actual dollar values
  // — same scaling trick the old SVG chart used internally.
  const data = useMemo<CandlestickData[]>(() => {
    if (!seed) return [];
    const ohlc = generateCandles(seed, candleCount, up);
    if (ohlc.length === 0) return [];
    const lastClose = ohlc[ohlc.length - 1].close;
    const scale =
      priceUsd != null && priceUsd > 0 && lastClose > 0
        ? priceUsd / lastClose
        : 1;
    // Round "now" down to the timeframe boundary so the right edge
    // sits on a clean tick — purely cosmetic.
    const nowSecs = Math.floor(Date.now() / 1000);
    const anchor = Math.floor(nowSecs / intervalSecs) * intervalSecs;
    const baseTime = anchor - (ohlc.length - 1) * intervalSecs;
    return ohlc.map((c, i) => ({
      time: (baseTime + i * intervalSecs) as UTCTimestamp,
      open: c.open * scale,
      high: c.high * scale,
      low: c.low * scale,
      close: c.close * scale,
    }));
  }, [seed, up, candleCount, intervalSecs, priceUsd]);

  // One-time chart mount + cleanup. The instance is created against
  // the containerRef the first time the div mounts, then the dataset
  // effect below pushes new data on prop changes without remounting.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const chart = createChart(container, {
      width: container.clientWidth || 1,
      height: container.clientHeight || 1,
      layout: {
        background: { color: "transparent" },
        textColor: "rgba(255,255,255,0.55)",
        fontSize: 10,
        // Temporarily hide the TradingView attribution logo while
        // we finalize the design pass. The official Lightweight
        // Charts license requires attribution before going live —
        // restore this to `true` (or remove the override) plus the
        // CSS-level hide in globals.css before shipping.
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.04)" },
        horzLines: { color: "rgba(255,255,255,0.06)" },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      crosshair: {
        vertLine: { visible: false, labelVisible: false },
        horzLine: { visible: false, labelVisible: false },
      },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addCandlestickSeries({
      upColor: "#22c55e",
      downColor: "#ef4444",
      borderUpColor: "#22c55e",
      borderDownColor: "#ef4444",
      wickUpColor: "#22c55e",
      wickDownColor: "#ef4444",
    });
    chartRef.current = chart;
    seriesRef.current = series;

    // Resize: the chart container is `absolute inset-0` of a parent
    // whose size depends on the live-room layout (e.g. the gradient
    // band in VideoTickerOverlay). ResizeObserver is the only reliable
    // way to keep the canvas matched to the actual painted dimensions.
    const ro = new ResizeObserver(() => {
      const c = containerRef.current;
      const ch = chartRef.current;
      if (!c || !ch) return;
      ch.applyOptions({
        width: c.clientWidth,
        height: c.clientHeight,
      });
    });
    ro.observe(container);
    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // Re-feed data whenever the dataset changes (seed / timeframe /
  // priceUsd / direction). `fitContent` snaps the time-axis viewport
  // to show all bars without horizontal padding gaps.
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    series.setData(data);
    if (data.length > 0) chart.timeScale().fitContent();
  }, [data]);

  if (!seed) {
    return (
      <div className="absolute inset-0 flex items-center justify-center text-ink-400 text-xs font-bold tracking-wide">
        No chart data
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 w-full h-full"
      aria-hidden
    />
  );
}

export function generateCandles(
  seed: string,
  n: number,
  up: boolean
): { open: number; high: number; low: number; close: number }[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 0xffffffff;
  };

  const candles: {
    open: number;
    high: number;
    low: number;
    close: number;
  }[] = [];
  let price = 100;
  // Momentum walks within [-1, 1]. Each candle inherits ~70% of the
  // previous momentum + a small random kick + a tiny overall trend
  // bias. This produces visible runs (consecutive green/red candles)
  // and natural reversals — way more realistic than a pure random
  // walk that just looks like noise.
  let momentum = 0;
  const trendBias = up ? 0.012 : -0.012;
  const baseVol = 1.3;

  for (let i = 0; i < n; i++) {
    const open = price;
    momentum = clamp(momentum * 0.7 + (rand() - 0.5) * 0.55 + trendBias, -1, 1);

    // Occasional volatility spikes — ~8% of candles get a 3× wider range.
    const isSpike = rand() < 0.08;
    const volMult = isSpike ? 3.2 : 0.55 + rand() * 1.1;
    const volatility = baseVol * volMult;

    const directional = momentum * volatility * 1.6;
    const noise = (rand() - 0.5) * volatility * 1.1;
    const close = Math.max(0.5, open + directional + noise);

    // Wicks extend beyond the body. Bigger volatility → longer wicks.
    const bodyRange = Math.abs(close - open);
    const wickReach = bodyRange * 0.35 + volatility * (0.4 + rand() * 0.6);
    const wickHi = Math.max(open, close) + rand() * wickReach;
    const wickLo = Math.max(
      0.5,
      Math.min(open, close) - rand() * wickReach
    );

    candles.push({ open, high: wickHi, low: wickLo, close });
    price = close;
  }
  return candles;
}

function formatCompact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
