"use client";
// The Perps market search and list: every market mainnet lists on every venue
// (the crypto markets, and the builder venues' stocks, indexes, commodities
// and currencies), searchable by ticker or name ("Nvidia" finds NVDA),
// narrowed by the list picker beside the search, and ordered by 24h volume
// or market cap. Its search text is shared with the app's top bar while
// Perps is on screen (perpsSidebar.ts), so typing in either filters this one
// list, and Enter in either opens the best match. What it shows and what
// Enter opens are decided in one pure function (marketNames.ts listView),
// which the self-check runs.
//
// IT IS THE TOP OF THE TAB'S RIGHT-HAND COLUMN (the perps mockup's Rounds 9
// and 13, built 2026-12-06; from 2026-11-21 it was the left rail's, and from
// 2026-11-29 every token sat in one bubble there with five markets pinned at
// its foot — the pinned markets are gone, and are further down this list).
// Top to bottom:
//   • the search field, and beside it THE LIST PICKER: a dark square with
//     the icon of the list in use in outline, as the Watchlist button in the
//     top bar is, the icon turning the chat icon's green (#86efac) under the
//     pointer (Round 16). Its menu has four lists, each with its icon, the
//     one in use marked: THE STAR IS THE WATCHLIST, the pairs the reader
//     saved (founder, 2026-12-07: "The star is not a perps label, it's the
//     user's personal watchlist"; it read "Perps" until then), then Trending
//     (every market by how far each has moved in 24 hours), Crypto and
//     Stocks (each kind alone). It replaces the All / Crypto / Stocks row.
//     THE MENU OPENS ALONG THE SEARCH ROW, never over the rows under it
//     (the same insert: "sits in its fixed spot ... never overlapping the
//     token bubbles below it"): the four lists side by side, from the
//     picker's own right edge leftward over the search field, the row's
//     height. It dropped over the list's first three rows until then.
//     A pair is saved with the star beside its name in the header
//     (PairLead); the list in use before the reader picks one is their
//     watchlist once it holds a pair, and Crypto until then.
//   • the list, in one bubble: the column labels, then FOUR MARKETS AT A
//     TIME (the mockup's Round 13), each a quarter of the bubble's height.
//     It scrolls through the rest inside its own height without growing,
//     settling on whole rows, with a thin bar in the bubble's edge.
//     A ROW IS NEVER OVER 60px ON SCREEN (marketRows.ts): the block stops
//     growing there and the column's spare height is the order ticket's.
//     Founder,
//     2026-12-07, of a window where the block had all the spare height:
//     first "the token bubbles above the ticket have excessive vertical
//     padding" (four rows of 98px), then, of a build that filled it with
//     rows instead, "eight token rows instead of four". Where four rows of
//     34px do not fit (a ticket that has grown into the list) it shows
//     three, two or one, sharing that height, never a row cut by the
//     bubble's edge.
// A click on a market puts it on the chart. The market on the chart is not
// marked in the list: the header's pair says which it is.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Bitcoin, ChartColumn, Search, Star, TrendingUp, type LucideIcon } from "lucide-react";
import { cn, formatCompactUsd, formatPct } from "@/features/max-ai/host";
import { fmtPrice } from "@/features/max-ai/format";
import { marketRowsShown } from "./marketRows";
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
  MARKET_LIST_IDS,
  defaultList,
  filterOfList,
  listOfKind,
  listView,
  tickerOf,
  trendingOrder,
  watchlistRows,
  type EmptyLine,
  type MarketFilter,
  type MarketKind,
  type MarketListId,
  type MarketSort,
  type UniverseState,
} from "./marketNames";
import { FOCUS_RING } from "./SidebarSection";
import { usePerpsWatchlist } from "./perpsWatchlist";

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
  /** The coin's logo, where the universe's row has one (hl/universe.ts).
   *  The list does not draw it; the header's pair does. */
  logo?: string | null;
}

/** A choice kept in this browser and shared by every reader on the page.
 *  Once made on this page it is read from memory, so it holds for the page
 *  even where storage is blocked or full. */
function storedChoice<T extends string>(key: string, values: readonly T[], fallback: T) {
  const listeners = new Set<() => void>();
  let made: T | null = null;
  /** The reader's own choice, or null when they have not made one (or what
   *  is stored is not one of `values` any more). */
  const chosen = (): T | null => {
    if (made !== null) return made;
    try {
      const v = window.localStorage.getItem(key);
      return values.find((x) => x === v) ?? null;
    } catch {
      return null;
    }
  };
  return {
    chosen,
    read: (): T => chosen() ?? fallback,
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

const sortChoice = storedChoice<MarketSort>("sigma:perps:market-sort", ["volume", "marketCap"], "volume");
// The list in use. Its own key: the row of filter buttons it replaced kept
// "all" / "crypto" / "stocks" under another, which is not read any more. A
// stored "perps" (the star's list until 2026-12-07, every perp) is no list
// now and counts as no choice: it must not become the reader's watchlist.
const listChoice = storedChoice<MarketListId>("sigma:perps:market-list:v1", MARKET_LIST_IDS, "crypto");

const SORTS: { by: MarketSort; label: string }[] = [
  { by: "volume", label: "Volume" },
  { by: "marketCap", label: "Mkt cap" },
];

/** The picker's four lists, each with its icon: the star is the Watchlist. */
const LISTS: readonly { id: MarketListId; label: string; Icon: LucideIcon }[] = [
  { id: "watchlist", label: "Watchlist", Icon: Star },
  { id: "trending", label: "Trending", Icon: TrendingUp },
  { id: "crypto", label: "Crypto", Icon: Bitcoin },
  { id: "stocks", label: "Stocks", Icon: ChartColumn },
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

/** PerpsTab's "Try again" link, here turning the list to Trending (every
 *  market) for a search. */
const LINK = cn("text-[11px] font-bold text-green-300 hover:text-green-200", FOCUS_RING);
const plural = (n: number) => (n === 1 ? "match" : "matches");

/** One market's row. An equal share of the scroller's height (`--market-rows`
 *  of them fit: see the list's layout effect) and a snap point, so only
 *  whole rows show and the scroll settles on one. */
function MarketRow({ m, by, onPick }: { m: ListMarket; by: MarketSort; onPick: (coin: string) => void }) {
  const figure = by === "marketCap" ? m.marketCap : m.volume24h;
  return (
    <button
      type="button"
      data-market-row={m.coin}
      onClick={() => {
        dropPerpsSubmit();
        onPick(m.coin);
      }}
      title={m.name ?? undefined}
      className={cn(
        "flex h-[calc(100%/var(--market-rows,4))] w-full shrink-0 snap-start items-center justify-between gap-2 rounded-md text-left transition-colors duration-150 hover:bg-white/[0.03]",
        FOCUS_RING
      )}
    >
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="truncate text-[12px] font-bold leading-[18px] text-white">{tickerOf(m.coin)}</span>
          {m.dex && <span className="shrink-0 text-[9px] font-bold uppercase text-[#646c64]">{m.dex}</span>}
        </span>
        <span className="text-[10px] font-medium leading-[15px] tabular-nums text-[#8b938b]">
          {figure == null ? "—" : formatCompactUsd(figure)}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        <span className="text-[12px] font-semibold leading-[18px] tabular-nums text-white">{fmtPrice(m.markPx)}</span>
        <span
          className={cn(
            "text-[10px] font-bold leading-[15px] tabular-nums",
            m.change24h == null || m.change24h === 0 ? "text-[#8b938b]" : m.change24h > 0 ? "text-[#4ade80]" : "text-[#f87171]"
          )}
        >
          {formatPct(m.change24h)}
        </span>
      </span>
    </button>
  );
}

/** THE LIST PICKER: the square beside the search, and its menu. Opened by a
 *  press; a pick, Escape or a press elsewhere closes it. */
function ListPicker({ value, onPick }: { value: MarketListId; onPick: (list: MarketListId) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const current = LISTS.find((l) => l.id === value) ?? LISTS[0];
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node | null)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-label={`Market list: ${current.label}`}
        title="Market list"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-market-list-picker={value}
        onClick={() => setOpen((o) => !o)}
        // The Watchlist button's own fill, border, corner and grey; the icon
        // in outline, #86efac under the pointer (Round 16, item 5).
        className={cn(
          "flex h-8 w-8 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition-colors duration-150 hover:text-[#86efac]",
          FOCUS_RING
        )}
      >
        <current.Icon size={14} aria-hidden />
      </button>
      {open && (
        // ALONG THE SEARCH ROW (see the file's head): laid from the picker's
        // right edge leftward, the row's own 32px, so it covers the search
        // field while it is open and never a row of the list under it. No
        // shadow, which would fall on the list. The list in use is the lit
        // one, its icon green.
        <div
          id={menuId}
          role="menu"
          aria-label="Market list"
          data-market-list-menu
          className="absolute right-0 top-0 z-20 flex h-8 animate-sigma-overlay-in items-center gap-0.5 rounded-lg border border-[#2c322c] bg-[#151815] p-0.5"
        >
          {LISTS.map((l) => {
            const on = l.id === value;
            return (
              <button
                key={l.id}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                data-market-list={l.id}
                onClick={() => {
                  onPick(l.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex h-full items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 text-[11px] font-semibold transition-colors duration-150",
                  on ? "bg-[#1e221e] text-white" : "text-[#c9d1c9] hover:bg-[#1e221e] hover:text-white",
                  FOCUS_RING
                )}
              >
                <l.Icon size={13} aria-hidden className={cn("shrink-0", on && "text-[#4ade80]")} />
                {l.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MarketList({
  markets,
  onPick,
  hasCaps = false,
  universeState = "ready",
  className,
}: {
  markets: ListMarket[];
  /** Whether any row carries a market cap. Without one the list offers only
   *  the volume order (a market-cap order would be every row's "—"). */
  hasCaps?: boolean;
  /** The whole universe's read. While it is loading or cannot be read the
   *  rows are the test network's own, all crypto (see UniverseState). */
  universeState?: UniverseState;
  onPick: (coin: string) => void;
  className?: string;
}) {
  const sidebar = useSyncExternalStore(subscribePerpsSidebar, getPerpsSidebar, getPerpsSidebarServer);
  const q = sidebar.query;
  // The list in use: the reader's pick, or, before they have made one, their
  // watchlist once it holds a pair and Crypto until then (defaultList).
  const saved = usePerpsWatchlist();
  const picked = useSyncExternalStore(listChoice.subscribe, listChoice.chosen, () => null);
  const list: MarketListId = picked ?? defaultList(saved);
  const filter: MarketFilter = filterOfList(list);
  const chosen = useSyncExternalStore(sortChoice.subscribe, sortChoice.read, () => "volume" as MarketSort);
  const view = useMemo(
    () => listView(markets, filter, q, chosen, hasCaps, universeState),
    [markets, filter, q, chosen, hasCaps, universeState]
  );
  const { by } = view;
  // THE WATCHLIST is the pairs the reader saved, out of every market;
  // TRENDING is every market in another order, by the size of the 24-hour
  // move. A search keeps its own rows and order (every match, best first):
  // from the watchlist it runs over every market, which is how a pair to
  // save is found.
  const rows = useMemo(() => {
    if (view.hasQuery) return view.rows;
    if (list === "watchlist") return watchlistRows(view.rows, saved);
    return list === "trending" ? trendingOrder(view.rows) : view.rows;
  }, [list, view.rows, view.hasQuery, saved]);
  // The watchlist with nothing to show, and no other line saying why: the
  // reader has saved no pair, or none of the saved ones is listed right now.
  const noSaved = list === "watchlist" && !view.hasQuery && view.empty === null && rows.length === 0;

  // A new list starts at the top.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [list]);
  // HOW MANY ROWS SHOW AT A TIME (marketRowsShown): four, or as many 34px
  // rows as the height the column gives the list holds whole, down to one.
  // Written to the
  // scroller as `--market-rows`, which each row's height is a share of. The
  // scroller's height is the column's doing, never the rows' (it is a flex
  // child with a zero basis), so measuring it and then resizing the rows
  // cannot change the measurement. Before the first paint, and again
  // whenever the list's height changes.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const fit = () => {
      el.style.setProperty("--market-rows", String(marketRowsShown(el.clientHeight)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Enter (here or in the top bar): open the best match (listView), then show
  // the whole list again; a match outside the list in use turns it to the
  // list that holds it (listOfKind) so it is in view. An Enter pressed while
  // the list is still loading, or
  // while the universe is still loading and the answer may be in it, stays
  // pending in the store and is acted on once it can be, for the text it was
  // pressed on: typing again or picking a row drops it (perpsSidebar.ts).
  const bestCoin = view.best?.coin ?? null;
  const bestKind = view.best?.kind ?? null;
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
      if (view.bestOutside && bestKind) listChoice.write(listOfKind(bestKind));
      onPick(bestCoin);
      setPerpsQuery("");
    }
  }, [pending, sidebar.submitted, bestCoin, bestKind, view.bestOutside, view.hasQuery, view.waitForList, markets.length, onPick]);

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex shrink-0 gap-1.5">
        <label className="relative block h-8 min-w-0 flex-1">
          <Search size={13} aria-hidden className="pointer-events-none absolute left-2.5 top-[9px] text-[#646c64]" />
          <input
            value={q}
            onChange={(e) => setPerpsQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitPerpsQuery();
              if (e.key === "Escape" && q) setPerpsQuery("");
            }}
            placeholder="Search coins, stocks, markets"
            aria-label="Search markets"
            className="h-8 w-full rounded-lg border border-[#232723] bg-[#161916] pl-[30px] pr-2.5 text-[12px] font-medium text-white placeholder:text-[#646c64] focus:border-green-400/50 focus:outline-none"
          />
        </label>
        <ListPicker value={list} onPick={listChoice.write} />
      </div>
      {/* THE LIST'S BUBBLE: the labels and the rows. It takes the height the
          column leaves it and never sets one. */}
      <div
        data-perps-token-bubble
        className="mt-2 flex min-h-0 flex-1 flex-col rounded-2xl border border-[#232723]/60 bg-white/[0.03] px-3.5 pb-2 pt-[9px]"
      >
        <div className="flex h-3.5 shrink-0 items-center justify-between text-[9px] font-bold uppercase leading-[14px] tracking-[0.225px] text-[#646c64]">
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
                      "uppercase tracking-[0.225px] transition-colors duration-150",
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
        {/* The scroller. 10px into the bubble's right padding, with its
            gutter reserved, so the thin bar is drawn in the bubble's edge
            and the rows keep their width. `snap-y`: it settles on whole
            rows. */}
        <div
          ref={scroller}
          aria-label="Markets"
          data-market-rows
          className="-mr-2.5 mt-[3px] min-h-0 flex-1 snap-y snap-mandatory overflow-y-auto overflow-x-hidden pr-1 [scrollbar-gutter:stable]"
        >
          {view.empty && (
            <div className="py-2 text-[12px] text-[#8b938b]">
              <p>{emptyText(view.empty, filter)}</p>
              {view.empty === "noMatchInFilter" && (
                <button type="button" onClick={() => listChoice.write("trending")} className={cn(LINK, "mt-1.5")}>
                  {`Show ${view.hidden} ${plural(view.hidden)} in Trending`}
                </button>
              )}
            </div>
          )}
          {/* THE WATCHLIST WITH NOTHING IN IT: said, with where a pair is
              saved. Never a pair the reader did not save. */}
          {noSaved && (
            <div data-watchlist-empty className="py-2 text-[12px] text-[#8b938b]">
              <p>{saved.length === 0 ? "No saved pairs yet." : "None of your saved pairs is listed right now."}</p>
              {saved.length === 0 && <p className="mt-1.5">Press the star beside a pair&apos;s name to save it.</p>}
            </div>
          )}
          {rows.map((m) => (
            <MarketRow key={m.coin} m={m} by={by} onPick={onPick} />
          ))}
          {rows.length > 0 && view.hidden > 0 && (
            <div className="snap-start py-2">
              <button type="button" onClick={() => listChoice.write("trending")} className={LINK}>
                {`Show ${view.hidden} more ${plural(view.hidden)} in Trending`}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
