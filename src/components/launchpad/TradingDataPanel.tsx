"use client";

// TradingDataPanel — the data box beneath the chart in the non-live
// Trading View. A dropdown (top-right, just under the chart's
// timeframe row) switches the body between:
//   • Recent Trades (default)
//   • Holders
//   • Callouts
//
// Recent-trades data is mock + deterministic per mint; Holders and
// Callouts come from their own reusable list components.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import { HoldersList } from "./HoldersList";
import { CalloutsList } from "./CalloutsList";
import { RepostEntryMenu } from "./RepostEntryMenu";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { usePinnedItems } from "./pinnedItems";
import { useTokenQuote } from "./useTokenQuote";
import { useShareDM } from "./useShareDM";
import type { FakeSigmaLaunch } from "./fakeLaunches";

type DataView = "trades" | "holders" | "callouts";

const OPTIONS: { id: DataView; label: string }[] = [
  { id: "trades", label: "Recent Trades" },
  { id: "holders", label: "Holders" },
  { id: "callouts", label: "Callouts" },
];

/** The rounded-pill data-view selector used in the non-live Trading
 *  View's panel header. Extracted so the live Trading View can reuse
 *  the EXACT same dropdown (with its own option set) on the ATH line. */
export function DataViewDropdown<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.id === value) ?? options[0];

  // Outside-tap / Esc closes the dropdown. A document listener (vs a
  // fixed backdrop) sidesteps the modal's stacking-context quirks.
  useEffect(() => {
    if (!menuOpen) return;
    function onPointer(e: PointerEvent) {
      if (!menuWrapRef.current?.contains(e.target as Node)) setMenuOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <div ref={menuWrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-ink-950 border border-ink-700 text-[11px] font-extrabold uppercase tracking-wider text-white hover:border-ink-600 transition"
      >
        {current.label}
        <ChevronDown
          size={14}
          className={cn("transition-transform", menuOpen && "rotate-180")}
        />
      </button>
      {menuOpen && (
        <div
          role="menu"
          aria-label="Select data view"
          className="absolute z-20 top-full right-0 mt-1 min-w-[160px] rounded-xl border border-ink-600 bg-ink-800 shadow-2xl py-1"
        >
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={o.id === value}
              onClick={() => {
                onChange(o.id);
                setMenuOpen(false);
              }}
              className={cn(
                "w-full text-left px-3 py-2 text-sm transition hover:bg-ink-800",
                o.id === value ? "text-green-300 font-bold" : "text-white"
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function TradingDataPanel({
  launch,
  headerLeading,
}: {
  launch: FakeSigmaLaunch;
  /** Optional content rendered on the LEFT of the header row, sharing
   *  the line with the data-view dropdown. The non-live Trading View
   *  passes the chart timeframe tabs here so they sit on the same row
   *  as the dropdown instead of taking their own row under the chart. */
  headerLeading?: ReactNode;
}) {
  const [view, setView] = useState<DataView>("trades");

  return (
    <div className="h-full flex flex-col rounded-2xl border border-ink-700 bg-ink-900/50 overflow-hidden">
      {/* Header — chart timeframe tabs (headerLeading) on the left and
          the data-view dropdown on the right share this one row, so the
          dropdown no longer takes its own row beneath the chart's
          timeframe tabs. */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-3 py-2 border-b border-ink-700">
        <div className="min-w-0 flex-1 overflow-x-auto">{headerLeading}</div>
        <DataViewDropdown options={OPTIONS} value={view} onChange={setView} />
      </div>

      <div className="flex-1 min-h-0">
        {view === "trades" ? (
          <RecentTradesBody launch={launch} />
        ) : view === "holders" ? (
          <HoldersList launch={launch} />
        ) : (
          <CalloutsList launch={launch} />
        )}
      </div>
    </div>
  );
}

/* ── Recent Trades body ─────────────────────────────────────── */

interface MockTrade {
  id: string;
  side: "buy" | "sell";
  sol: number;
  usd: number;
  /** Trader @handle (without the @) — drives the PFP + handle shown
   *  on each row so a reposted trade's cue card reads as a person. */
  username: string;
  ageSec: number;
}

const TRADE_SOL_USD = 150;

const TRADER_NAMES = [
  "nightshade",
  "degenmike",
  "calypsa",
  "moonfarmer",
  "voltage",
  "solsniper",
  "junipr",
  "gigabrain",
  "marina_q",
  "tapeworm",
  "kyber_blue",
  "frogfather",
  "papa_solana",
  "vibesonly",
  "wagmiqueen",
  "earlybird",
];

export function RecentTradesBody({ launch }: { launch: FakeSigmaLaunch }) {
  const trades = useMemo(() => seededRecentTrades(launch.mint, 30), [launch.mint]);
  const { openQuote, repost, composer } = useTokenQuote();
  const { pin } = usePinnedItems();
  const { shareViaDM, dmModal } = useShareDM();
  return (
    <div className="h-full overflow-y-auto">
      {trades.map((t) => {
        const buy = t.side === "buy";
        return (
          <div
            key={t.id}
            className="flex items-center gap-2.5 px-3 py-2 border-b border-ink-800/60 hover:bg-white/[0.03] transition-colors"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={pravatarFor(t.username, 72)}
              alt=""
              aria-hidden
              className="shrink-0 rounded-md object-cover bg-ink-900"
              style={{ width: 36, height: 36 }}
            />
            {/* Identity + trade details. Line 1: @handle + age.
                Line 2: Buy/Sell · amount (SOL) · value (USD). */}
            <div className="min-w-0 flex-1 flex flex-col leading-tight">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-extrabold text-white truncate">
                  @{t.username}
                </span>
                <span className="text-[10px] text-ink-500 tabular-nums shrink-0">
                  {formatTradeAge(t.ageSec)}
                </span>
              </div>
              <div className="mt-0.5 flex items-baseline gap-1.5 text-[12px] tabular-nums">
                <span
                  className={cn(
                    "font-extrabold uppercase",
                    buy ? "text-green-300" : "text-rose-300"
                  )}
                >
                  {buy ? "Buy" : "Sell"}
                </span>
                <span className="text-white font-bold">
                  ◎{t.sol.toFixed(2)}
                </span>
                <span className="text-ink-600">·</span>
                <span className="text-ink-400">
                  ${t.usd.toLocaleString()}
                </span>
              </div>
            </div>
            <RepostEntryMenu
              label={`${buy ? "buy" : "sell"} by @${t.username}`}
              onRepost={() => repost(launch)}
              onQuote={() => openQuote(launch)}
            />
            <ItemActionsMenu
              label={`${buy ? "buy" : "sell"} by @${t.username}`}
              onPin={() =>
                pin({
                  id: `trade:${t.id}`,
                  kind: "trade",
                  label: `${buy ? "Buy" : "Sell"} ◎${t.sol.toFixed(2)}`,
                  sublabel: `@${t.username}`,
                  data: t,
                })
              }
              onSendDM={() =>
                shareViaDM({
                  title: `@${t.username}`,
                  subtitle: `${buy ? "Buy" : "Sell"} ◎${t.sol.toFixed(2)} · $${t.usd.toLocaleString()}`,
                  avatarUrl: pravatarFor(t.username, 80),
                  message: `@${t.username} ${buy ? "bought" : "sold"} ◎${t.sol.toFixed(2)} ($${t.usd.toLocaleString()}) of $${launch.ticker}`,
                })
              }
            />
          </div>
        );
      })}
      {composer}
      {dmModal}
    </div>
  );
}

function seededRecentTrades(seed: string, count: number): MockTrade[] {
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
  let age = 0;
  return Array.from({ length: count }, (_, i) => {
    age += 4 + Math.floor(rand() * 40);
    const sol = Number((0.05 + rand() * 40).toFixed(2));
    return {
      id: `${seed}-trade-${i}`,
      side: rand() > 0.46 ? "buy" : "sell",
      sol,
      usd: Math.round(sol * TRADE_SOL_USD),
      username: TRADER_NAMES[Math.floor(rand() * TRADER_NAMES.length)],
      ageSec: age,
    };
  });
}

function formatTradeAge(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h`;
}
