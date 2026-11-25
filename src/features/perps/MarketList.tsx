"use client";
// The Perps market list: every market mainnet lists on every venue (the
// crypto markets, and the builder venues' stocks, indexes, commodities and
// currencies), searchable by ticker or name ("Nvidia" finds NVDA) and ordered
// by 24h volume or market cap. Its search text is shared with the app's top
// bar while Perps is on screen (perpsSidebar.ts), so typing in either filters
// this one list, and Enter in either opens the best match.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Search } from "lucide-react";
import { cn, formatCompactUsd, formatPct } from "@/features/max-ai/host";
import { INPUT } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import {
  getPerpsSidebar,
  getPerpsSidebarServer,
  markPerpsQueryHandled,
  setPerpsQuery,
  submitPerpsQuery,
  subscribePerpsSidebar,
} from "@/components/nav/perpsSidebar";
import { searchMarkets, tickerOf, type MarketSort } from "./marketNames";

/** One row's figures. The universe's rows carry all of them; the test
 *  network's own list (the fallback while the universe is unavailable) has
 *  no name and no market cap. */
export interface ListMarket {
  coin: string;
  /** Builder venue ("xyz"), or "" for the main venue. */
  dex: string;
  name: string | null;
  markPx: number;
  change24h: number | null;
  volume24h: number;
  marketCap: number | null;
}

const SORT_KEY = "sigma:perps:market-sort";
const sortListeners = new Set<() => void>();
const readSort = (): MarketSort => {
  try {
    return window.localStorage.getItem(SORT_KEY) === "marketCap" ? "marketCap" : "volume";
  } catch {
    return "volume";
  }
};
const writeSort = (by: MarketSort) => {
  try {
    window.localStorage.setItem(SORT_KEY, by);
  } catch {
    /* storage blocked: the choice lasts this page */
  }
  sortListeners.forEach((fn) => fn());
};
const subscribeSort = (fn: () => void) => {
  sortListeners.add(fn);
  return () => {
    sortListeners.delete(fn);
  };
};

const SORTS: { by: MarketSort; label: string }[] = [
  { by: "volume", label: "Volume" },
  { by: "marketCap", label: "Mkt cap" },
];

export function MarketList({
  markets,
  active,
  onPick,
  hasCaps = false,
  className,
}: {
  markets: ListMarket[];
  /** Whether any row carries a market cap. Without one the list offers only
   *  the volume order (a market-cap order would be every row's "—"). */
  hasCaps?: boolean;
  active: string | null;
  onPick: (coin: string) => void;
  className?: string;
}) {
  const sidebar = useSyncExternalStore(subscribePerpsSidebar, getPerpsSidebar, getPerpsSidebarServer);
  const q = sidebar.query;
  const chosen = useSyncExternalStore(subscribeSort, readSort, () => "volume" as MarketSort);
  const by: MarketSort = hasCaps ? chosen : "volume";
  const rows = useMemo(() => searchMarkets(markets, q, by), [markets, q, by]);

  // Enter (here or in the top bar): open the best match, then show the whole
  // list again. An Enter pressed while no list was mounted (the rail on
  // Navigation, or the list still loading) is still pending in the store and
  // is acted on when this list mounts with rows.
  const best = rows[0]?.coin ?? null;
  const pending = sidebar.submitted > sidebar.handled;
  useEffect(() => {
    if (!pending) return;
    if (!q.trim()) {
      markPerpsQueryHandled(sidebar.submitted);
      return;
    }
    if (markets.length === 0) return;
    markPerpsQueryHandled(sidebar.submitted);
    if (best) {
      onPick(best);
      setPerpsQuery("");
    }
  }, [pending, sidebar.submitted, best, q, markets.length, onPick]);

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="relative">
        <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#646c64]" />
        <input
          value={q}
          onChange={(e) => setPerpsQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitPerpsQuery();
            if (e.key === "Escape" && q) setPerpsQuery("");
          }}
          placeholder="Search coins, stocks, markets"
          aria-label="Search markets"
          className={cn(INPUT, "h-8 pl-8 text-[12px]")}
        />
      </div>
      <div className="mt-2 flex items-center justify-between px-2 text-[9px] font-bold uppercase tracking-wide text-[#646c64]">
        {hasCaps ? (
          <span className="flex min-w-0 items-center gap-1 whitespace-nowrap" role="group" aria-label="Order markets by">
            {SORTS.map((s, i) => (
              <span key={s.by} className="flex items-center gap-1">
                {i > 0 && <span aria-hidden>/</span>}
                <button
                  type="button"
                  aria-pressed={by === s.by}
                  onClick={() => writeSort(s.by)}
                  className={cn(
                    "uppercase tracking-wide transition-colors duration-150",
                    by === s.by ? "text-white" : "hover:text-[#8b938b]"
                  )}
                >
                  {s.label}
                </button>
              </span>
            ))}
          </span>
        ) : (
          <span className="whitespace-nowrap">Market · 24h volume</span>
        )}
        <span className="whitespace-nowrap">Mark · 24h</span>
      </div>
      <div className="mt-1 min-h-0 flex-1 space-y-px overflow-y-auto">
        {rows.length === 0 && <p className="px-2 py-3 text-[12px] text-[#8b938b]">No markets match.</p>}
        {rows.map((m) => {
          const figure = by === "marketCap" ? m.marketCap : m.volume24h;
          return (
            <button
              key={m.coin}
              type="button"
              onClick={() => onPick(m.coin)}
              title={m.name ?? undefined}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-150",
                m.coin === active ? "bg-[#1e221e]" : "hover:bg-[#1e221e]"
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline gap-1">
                  <span className="truncate text-[12px] font-bold text-white">{tickerOf(m.coin)}</span>
                  {m.dex && <span className="shrink-0 text-[9px] font-bold uppercase text-[#646c64]">{m.dex}</span>}
                </span>
                <span className="block text-[10px] tabular-nums text-[#8b938b]">
                  {figure == null ? "—" : formatCompactUsd(figure)}
                </span>
              </span>
              <span className="text-right">
                <span className="block text-[12px] font-semibold tabular-nums text-white">{fmtPrice(m.markPx)}</span>
                <span
                  className={cn(
                    "block text-[10px] font-bold tabular-nums",
                    m.change24h == null || m.change24h === 0
                      ? "text-[#8b938b]"
                      : m.change24h > 0
                        ? "text-[#4ade80]"
                        : "text-[#f87171]"
                  )}
                >
                  {formatPct(m.change24h)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
