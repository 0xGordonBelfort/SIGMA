"use client";
// The Perps market list: every market mainnet lists on every venue (the
// crypto markets, and the builder venues' stocks, indexes, commodities and
// currencies), searchable by ticker or name ("Nvidia" finds NVDA), narrowed
// by the All / Crypto / Stocks row under the search, and ordered by 24h
// volume or market cap. Its search text is shared with the app's top bar
// while Perps is on screen (perpsSidebar.ts), so typing in either filters
// this one list, and Enter in either opens the best match. What it shows and
// what Enter opens are decided in one pure function (marketNames.ts
// listView), which the self-check runs.
//
// IN THE LEFT RAIL (founder 2026-11-29) every token sits in ONE bubble by
// itself: the column labels, the scrolling list and, at the bubble's foot, a
// few PINNED markets (BUBBLE_COINS) that leave the scrolling list for that
// spot, drawn with the same row. The search and the filter stay above the
// bubble; the rail puts its Create button and rank bar below it, with no
// bubble of their own. While a search is typed the list searches every
// market, pinned or not, so a search still finds them.
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Search } from "lucide-react";
import { cn, formatCompactUsd, formatPct } from "@/features/max-ai/host";
import { INPUT, PILL_OFF } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import {
  dropPerpsSubmit,
  getPerpsSidebar,
  getPerpsSidebarServer,
  markPerpsQueryHandled,
  setPerpsQuery,
  submitPerpsQuery,
  subscribePerpsSidebar,
} from "@/components/nav/perpsSidebar";
import {
  listView,
  tickerOf,
  type EmptyLine,
  type MarketFilter,
  type MarketKind,
  type MarketSort,
  type UniverseState,
} from "./marketNames";
import { COLUMN_PILL_ON, COLUMN_PILL_TRACK, FOCUS_RING } from "./SidebarSection";

/** One row's figures. The universe's rows carry all of them; the test
 *  network's own list (the fallback while the universe is unavailable) has
 *  no name and no market cap, and is all crypto. */
export interface ListMarket {
  coin: string;
  /** Builder venue ("xyz"), or "" for the main venue. */
  dex: string;
  name: string | null;
  /** What the market is (the venue's own category); decides the filter. */
  kind: MarketKind;
  markPx: number;
  change24h: number | null;
  volume24h: number;
  marketCap: number | null;
}

/** A choice kept in this browser and shared by every reader on the page.
 *  Once made on this page it is read from memory, so it holds for the page
 *  even where storage is blocked or full. */
function storedChoice<T extends string>(key: string, values: readonly T[], fallback: T) {
  const listeners = new Set<() => void>();
  let made: T | null = null;
  return {
    read: (): T => {
      if (made !== null) return made;
      try {
        const v = window.localStorage.getItem(key);
        return values.find((x) => x === v) ?? fallback;
      } catch {
        return fallback;
      }
    },
    write: (v: T) => {
      made = v;
      try {
        window.localStorage.setItem(key, v);
      } catch {
        /* storage blocked or full: the choice holds for this page */
      }
      listeners.forEach((fn) => fn());
    },
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/** The markets pinned at the foot of the rail's token bubble, in this order
 *  (founder 2026-11-29). Coins as the venue names them (kPEPE). */
export const BUBBLE_COINS: readonly string[] = ["ADA", "XMR", "PAXG", "SUI", "kPEPE"];

const sortChoice = storedChoice<MarketSort>("sigma:perps:market-sort", ["volume", "marketCap"], "volume");
const filterChoice = storedChoice<MarketFilter>("sigma:perps:market-filter", ["all", "crypto", "stocks"], "all");

const SORTS: { by: MarketSort; label: string }[] = [
  { by: "volume", label: "Volume" },
  { by: "marketCap", label: "Mkt cap" },
];

const FILTERS: { id: MarketFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "crypto", label: "Crypto" },
  { id: "stocks", label: "Stocks" },
];

/** The line an empty list shows. Each is true in the state it is shown in. */
function emptyText(line: EmptyLine, filter: MarketFilter): string {
  const stocks = filter === "stocks";
  switch (line) {
    case "loading":
      return stocks ? "Loading stock markets…" : "Loading markets…";
    case "error":
      return stocks ? "Couldn't load stock markets. Trying again…" : "Couldn't load all markets. Trying again…";
    case "noMatchInFilter":
      return stocks ? "No stocks match." : "No crypto markets match.";
    case "noMatch":
      return "No markets match.";
    case "noneListed":
      return stocks ? "No stock markets are listed right now." : "No markets are listed right now.";
  }
}

/** PerpsTab's "Try again" link, here turning the list to All for a search. */
const LINK = cn("text-[11px] font-bold text-green-300 hover:text-green-200", FOCUS_RING);
const plural = (n: number) => (n === 1 ? "match" : "matches");

/** One market's row: the list's and the bubble's. */
function MarketRow({
  m,
  by,
  active,
  onPick,
}: {
  m: ListMarket;
  by: MarketSort;
  active: string | null;
  onPick: (coin: string) => void;
}) {
  const figure = by === "marketCap" ? m.marketCap : m.volume24h;
  return (
    <button
      type="button"
      onClick={() => {
        dropPerpsSubmit();
        onPick(m.coin);
      }}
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
            m.change24h == null || m.change24h === 0 ? "text-[#8b938b]" : m.change24h > 0 ? "text-[#4ade80]" : "text-[#f87171]"
          )}
        >
          {formatPct(m.change24h)}
        </span>
      </span>
    </button>
  );
}

export function MarketList({
  markets,
  active,
  onPick,
  hasCaps = false,
  universeState = "ready",
  pinnedCoins,
  className,
}: {
  markets: ListMarket[];
  /** In the left rail: every token in one bubble, with these markets pinned
   *  at its foot (out of the scrolling list) in this order. Absent: the
   *  tab's own column, one plain list as before. */
  pinnedCoins?: readonly string[];
  /** Whether any row carries a market cap. Without one the list offers only
   *  the volume order (a market-cap order would be every row's "—"). */
  hasCaps?: boolean;
  /** The whole universe's read. While it is loading or cannot be read the
   *  rows are the test network's own, all crypto (see UniverseState). */
  universeState?: UniverseState;
  active: string | null;
  onPick: (coin: string) => void;
  className?: string;
}) {
  const sidebar = useSyncExternalStore(subscribePerpsSidebar, getPerpsSidebar, getPerpsSidebarServer);
  const q = sidebar.query;
  const filter = useSyncExternalStore(filterChoice.subscribe, filterChoice.read, () => "all" as MarketFilter);
  const chosen = useSyncExternalStore(sortChoice.subscribe, sortChoice.read, () => "volume" as MarketSort);
  // The pinned markets (the rail only): out of the scrolling list, unless a
  // search is typed (it searches everything).
  const bubble = pinnedCoins !== undefined;
  const pinned = useMemo(() => {
    if (!pinnedCoins?.length) return [];
    const byCoin = new Map(markets.map((m) => [m.coin, m]));
    return pinnedCoins.map((c) => byCoin.get(c)).filter((m): m is ListMarket => m !== undefined);
  }, [markets, pinnedCoins]);
  const listed = useMemo(() => {
    if (pinned.length === 0 || q.trim()) return markets;
    const out = new Set(pinned.map((m) => m.coin));
    return markets.filter((m) => !out.has(m.coin));
  }, [markets, pinned, q]);
  const view = useMemo(
    () => listView(listed, filter, q, chosen, hasCaps, universeState),
    [listed, filter, q, chosen, hasCaps, universeState]
  );
  const { rows, by } = view;

  // A new filter starts at the top of its list.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [filter]);

  // Enter (here or in the top bar): open the best match (listView), then show
  // the whole list again; a match outside the filter turns the list to All so
  // it is in view. An Enter pressed while no list was mounted (the rail on
  // Navigation, or the list still loading), or while the universe is still
  // loading and the answer may be in it, stays pending in the store and is
  // acted on once it can be, for the text it was pressed on: typing again or
  // picking a row drops it (perpsSidebar.ts).
  const bestCoin = view.best?.coin ?? null;
  const pending = sidebar.submitted > sidebar.handled;
  useEffect(() => {
    if (!pending) return;
    if (!view.hasQuery) {
      markPerpsQueryHandled(sidebar.submitted);
      return;
    }
    if (markets.length === 0 || view.waitForList) return;
    markPerpsQueryHandled(sidebar.submitted);
    if (bestCoin) {
      if (view.bestOutside) filterChoice.write("all");
      onPick(bestCoin);
      setPerpsQuery("");
    }
  }, [pending, sidebar.submitted, bestCoin, view.bestOutside, view.hasQuery, view.waitForList, markets.length, onPick]);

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
      {/* The ticket's Market / Limit control (PerpsTicket), in its compact
          size: the same track, pill and type. */}
      <div role="group" aria-label="Filter markets" className={cn(COLUMN_PILL_TRACK, "mt-2 flex w-full p-0.5")}>
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => filterChoice.write(f.id)}
            className={cn(
              "h-6 flex-1 rounded-lg text-[12px] font-bold transition-colors duration-150",
              FOCUS_RING,
              filter === f.id ? COLUMN_PILL_ON : PILL_OFF
            )}
          >
            {f.label}
          </button>
        ))}
      </div>
      {/* THE TOKEN BUBBLE (rail): the labels, the rows and the pinned rows.
          In the tab's column it adds no box. */}
      <div
        data-perps-token-bubble={bubble ? "" : undefined}
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          bubble ? "mt-2 rounded-2xl border border-ink-700/60 bg-white/[0.03] p-1.5" : "contents"
        )}
      >
      <div className={cn("flex items-center justify-between px-2 text-[9px] font-bold uppercase tracking-wide text-[#646c64]", bubble ? "mt-0.5" : "mt-2")}>
        {view.capOrder ? (
          <span className="flex min-w-0 items-center gap-1 whitespace-nowrap" role="group" aria-label="Order markets by">
            {SORTS.map((s, i) => (
              <span key={s.by} className="flex items-center gap-1">
                {i > 0 && <span aria-hidden>/</span>}
                <button
                  type="button"
                  aria-pressed={by === s.by}
                  onClick={() => sortChoice.write(s.by)}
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
      <div ref={scroller} className="mt-1 min-h-0 flex-1 space-y-px overflow-y-auto">
        {view.empty && (
          <div className="px-2 py-3 text-[12px] text-[#8b938b]">
            <p>{emptyText(view.empty, filter)}</p>
            {view.empty === "noMatchInFilter" && (
              <button type="button" onClick={() => filterChoice.write("all")} className={cn(LINK, "mt-1.5")}>
                {`Show ${view.hidden} ${plural(view.hidden)} in All`}
              </button>
            )}
          </div>
        )}
        {rows.map((m) => (
          <MarketRow key={m.coin} m={m} by={by} active={active} onPick={onPick} />
        ))}
        {rows.length > 0 && view.hidden > 0 && (
          <div className="px-2 py-2">
            <button type="button" onClick={() => filterChoice.write("all")} className={LINK}>
              {`Show ${view.hidden} more ${plural(view.hidden)} in All`}
            </button>
          </div>
        )}
      </div>
      {pinned.length > 0 && (
        <div role="group" aria-label="Pinned markets" className="mt-1 shrink-0 space-y-px border-t border-ink-700/60 pt-1">
          {pinned.map((m) => (
            <MarketRow key={m.coin} m={m} by={by} active={active} onPick={onPick} />
          ))}
        </div>
      )}
      </div>
    </div>
  );
}
