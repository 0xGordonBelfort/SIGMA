"use client";

// HomeBoard — the phone homepage's lists: FOMO's two rows of tabs and, under
// them, the rows, flat on the page.
//
// Founder 2026-12-22, three inserts in one afternoon (the last one stands
// wherever they differ):
//   1. one row of twelve tabs, and "Token rows render flat on black with no
//      bubble containers."
//   2. against his FOMO screenshot: "it should be Watchlist with the star,
//      Tokens, Perps on that first row. Thesis Markets doesn't belong up
//      there. Below that first row, the second row with the three-line filter
//      icon and the full category list … rebuild the second row with the
//      filter icon leading into the category tabs."
//   3. "The category row next to the three-line filter icon should read, in
//      order: Trending, Crypto, Stocks, NFTs, Most Held, Graduated, Bonding,
//      Top Gainers. Nothing else in that row."
// (Inserts 1 and 2 said "LTs" where 3 says NFTs, and listed Community, which 3
// drops. "LTs" was dictation for NFTs.)
//
// Under `lg` this stands where the centre docking station (CreatorsWorkspace)
// stands on a desktop. The desktop board is untouched: its panels, its
// Memes / Stocks / NFTs row, its chips and its splits.
//
// ── ROW 1: WHICH LIST ──
//   watchlist   the one favourites store: starred tokens, then starred stocks
//               (TokensPanel WatchlistPanel), then the perps pairs starred on
//               Perps (features/perps/perpsWatchlist).
//   tokens      the token lists; row 2 says which. Opens here, as FOMO does.
//   perps       the perps markets, with a second row of its own (Trending,
//               Crypto, Stocks) and a page for each market: features/perps/
//               phone/PerpsBoard, drawn first and approved 2026-12-24. Where
//               Perps is switched off, the Perps page's own sentence.
// Row 2 below belongs to Tokens and shows only there, as FOMO's does.
//
// ── ROW 2: WHICH TOKENS ── (nothing here is a new data source)
//   trending    the market board, by 24h volume — the homepage's list as it
//               was, and the pill it opens on.
//   crypto      no source: see MEMES_UNBACKED in TokensPanel. Says so.
//   stocks      the registry's equities (the Stocks board's "All").
//   nfts        Sigma's collections (the NFTs board's "All").
//   mostheld    no source (holder counts). Says so, as the board's chip does.
//   graduated / bonding
//               Sigma's own launches, from the launch board (LaunchRows).
//   gainers     the market board, by 24h rise.
//
// NOT ON A PHONE'S ROWS: Thesis Markets and Community (his words, above —
// Thesis Markets stays on the Sigma button's menu and on the page's own Thesis
// surface), and the desktop board's New pairs and Alerts chips. His list is
// the rows.
//
// ── THE FILTER CONTROL OPENS THE SIGMA FILTERS SHEET ──
// Founder, the same day: "the three-line filter icon next to the category row
// should open the Sigma Filters sheet." It opens HomeFiltersSheet, which edits
// the app's one Sigma Filters state, and the two MARKET lists (Trending, Top
// Gainers) are run through that state and the sheet's sort (homeFilters.ts).
// On the other pills the control is disabled, with the words the DEX's own
// Filter button uses on a tab its filters do not reach: Stocks, NFTs and the
// launch lists are other sources, and Crypto and Most Held have no rows. Its
// dot is the DEX button's dot: lit while the set has any constraint (the
// standing $3K market-cap floor is one), solid while the filters are on,
// hollow while the master switch is off.
//
// Both choices are remembered per device, read AFTER mount so the server's
// HTML and the first paint agree.

import { useCallback, useEffect, useRef, useState } from "react";
import { ListFilter, Star } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { HOME_VIEW_EVENT, HOME_VIEW_KEY } from "@/components/nav/dexView";
import { PERPS_ON_PHONE } from "@/features/perps/config";
import { usePerpsWatchlist } from "@/features/perps/perpsWatchlist";
import { DEX_BOARD_TAB } from "@/lib/filters/fields";
import { filterButtonStatus } from "@/lib/filters/predicate";
import { useSigmaFilters } from "@/lib/filters/sigmaFilters";
import { cn } from "@/lib/utils";
import { useCenterDockOpen } from "../creators/useCenterDockOpen";
import type { BoardToken } from "../creators/useWorkspaceTokens";
import { PanelEmpty } from "../creators/panels/PanelShared";
import {
  MemesPanel,
  NftsPanel,
  StocksPanel,
  WatchlistPanel,
} from "../creators/panels/TokensPanel";
import s from "./home.module.css";
import { homeList, isMarketPill, moveOver, useHomeSort } from "./homeFilters";
import { HomeFiltersSheet } from "./HomeFiltersSheet";
import { LaunchRows } from "./LaunchRows";
import { useMouseDragScroll } from "./useMouseDragScroll";
import { useOwnSwipes } from "./useOwnSwipes";

// Perps comes in with the first look at it, or shortly after the page is up.
const perps = warmableLazy<typeof import("@/features/perps/phone/PerpsBoard"), { listId?: string }>(
  () => import("@/features/perps/phone/PerpsBoard"),
  (m) => m.PerpsBoard
);
const watchedPerps = warmableLazy<typeof import("@/features/perps/phone/PerpsBoard"), { onPage: (open: boolean) => void }>(
  () => import("@/features/perps/phone/PerpsBoard"),
  (m) => m.WatchedPerps
);
const PerpsBoard = perps.Component;
const WatchedPerps = watchedPerps.Component;
const WARM_AFTER_MS = 4_000;

const VIEWS = [
  ["watchlist", "Watchlist"],
  ["tokens", "Tokens"],
  ["perps", "Perps"],
] as const;

const CATEGORIES = [
  ["trending", "Trending"],
  ["crypto", "Crypto"],
  ["stocks", "Stocks"],
  ["nfts", "NFTs"],
  ["mostheld", "Most Held"],
  ["graduated", "Graduated"],
  ["bonding", "Bonding"],
  ["gainers", "Top Gainers"],
] as const;

type ViewKey = (typeof VIEWS)[number][0];
type CategoryKey = (typeof CATEGORIES)[number][0];

const DEFAULT_VIEW: ViewKey = "tokens";
const DEFAULT_CATEGORY: CategoryKey = "trending";
/** `sigma:` so the sign-out sweep (clearUserLocalState) takes it with the rest. */
const CATEGORY_KEY = "sigma:home:category";
/** Room kept between the pill in use and the row's faded edges. */
const EDGE_ROOM_PX = 26;

const isView = (v: string | null): v is ViewKey => VIEWS.some(([key]) => key === v);
const isCategory = (v: string | null): v is CategoryKey =>
  CATEGORIES.some(([key]) => key === v);

function remember(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the choice lasts the visit */
  }
}

export function HomeBoard() {
  const [view, setView] = useState<ViewKey>(DEFAULT_VIEW);
  const [category, setCategory] = useState<CategoryKey>(DEFAULT_CATEGORY);
  // No row is marked as the open one here: on a phone a token opens as its
  // own full page, so there is nothing docked beside the list to point at,
  // and the mark (an outline round the row) was left on the token just
  // tapped. Founder, 2026-12-23: "there shouldn't be a border around any
  // tokens when I click on them on the dex page."
  const { openToken, portal } = useCenterDockOpen();
  const { ref: pillsRef, handlers: dragHandlers } = useMouseDragScroll<HTMLDivElement>();
  const tokens = view === "tokens";
  const [perpPage, setPerpPage] = useState(false);
  const starredPerps = usePerpsWatchlist().length > 0 || perpPage;
  useEffect(() => {
    if (!PERPS_ON_PHONE) return;
    const later = window.setTimeout(() => void perps.warm(), WARM_AFTER_MS);
    return () => window.clearTimeout(later);
  }, []);

  // Sigma Filters and the sheet's sort, for the two market lists.
  const filters = useSigmaFilters();
  const order = useHomeSort();
  const [sheetOpen, setSheetOpen] = useState(false);
  const filterRef = useRef<HTMLButtonElement>(null);
  const filterable = tokens && isMarketPill(category);
  const status = filterButtonStatus(filters, "dex", DEX_BOARD_TAB);
  const listFor = useCallback(
    (rows: BoardToken[], chip: string) =>
      isMarketPill(chip) ? homeList(rows, chip, filters, order, Date.now()) : null,
    [filters, order]
  );
  // A row prints its move over the window the sheet is set to (24h unless
  // changed there), so the list never ranks by one span and shows another.
  const moveOf = useCallback(
    (token: BoardToken) => (order.window === "24h" ? undefined : moveOver(token, order.window)),
    [order.window]
  );
  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    filterRef.current?.focus();
  }, []);
  // A swipe along the pills scrolls the pills; the page's own sideways swipe
  // (it switches Trenches, Feed and Thesis) never hears it. The row is only
  // rendered under Tokens.
  useOwnSwipes(pillsRef, tokens);

  useEffect(() => {
    try {
      const storedView = window.localStorage.getItem(HOME_VIEW_KEY);
      if (isView(storedView)) setView(storedView);
      const storedCategory = window.localStorage.getItem(CATEGORY_KEY);
      if (isCategory(storedCategory)) setCategory(storedCategory);
    } catch {
      /* storage blocked: the defaults stand */
    }
  }, []);

  const pickView = useCallback((key: ViewKey) => {
    setView(key);
    remember(HOME_VIEW_KEY, key);
  }, []);
  // The bottom bar's DEX and Perps doors, while this page is already up.
  useEffect(() => {
    const onAsk = (e: Event) => {
      const asked = (e as CustomEvent<string>).detail;
      if (isView(asked)) setView(asked);
    };
    window.addEventListener(HOME_VIEW_EVENT, onAsk);
    return () => window.removeEventListener(HOME_VIEW_EVENT, onAsk);
  }, []);
  const pickCategory = useCallback((key: CategoryKey) => {
    setCategory(key);
    remember(CATEGORY_KEY, key);
  }, []);

  // Keep the pill in use in view: the least scroll that shows all of it. A row
  // that has just appeared is placed at once (it is where the row starts, not
  // a move); a pick inside it glides.
  const placedRow = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const row = pillsRef.current;
    if (!row) {
      placedRow.current = null;
      return;
    }
    const pill = row.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!pill) return;
    const rowBox = row.getBoundingClientRect();
    const pillBox = pill.getBoundingClientRect();
    let left = row.scrollLeft;
    // Where the pill ends when the row stands at its start.
    const endAtStart = pillBox.right - rowBox.left + row.scrollLeft;
    if (endAtStart + EDGE_ROOM_PX <= row.clientWidth) {
      // It fits with the row at its start, so the row goes back there: the
      // first pill is never left half under the filter control for nothing.
      left = 0;
    } else if (pillBox.left < rowBox.left + EDGE_ROOM_PX) {
      left += pillBox.left - rowBox.left - EDGE_ROOM_PX;
    } else if (pillBox.right > rowBox.right - EDGE_ROOM_PX) {
      left += pillBox.right - rowBox.right + EDGE_ROOM_PX;
    }
    row.scrollTo({
      left: Math.max(0, left),
      behavior: placedRow.current === row ? "smooth" : "auto",
    });
    placedRow.current = row;
  }, [category, tokens, pillsRef]);

  return (
    <div data-testid="home-board">
      <div role="tablist" aria-label="Lists" className={s.views}>
        {VIEWS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`home-view-${key}`}
            aria-selected={view === key}
            aria-controls="home-list"
            onClick={() => pickView(key)}
            className={s.view}
          >
            {key === "watchlist" ? (
              <Star size={17} strokeWidth={1.8} aria-hidden="true" />
            ) : null}
            {label}
          </button>
        ))}
      </div>

      {tokens ? (
        <div className={s.tabsRow}>
          <button
            ref={filterRef}
            type="button"
            className={s.filter}
            disabled={!filterable}
            aria-label="Filters"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            title={filterable ? "Sigma Filters" : "Filters don't apply here"}
            onClick={() => setSheetOpen(true)}
          >
            <span className={s.filterIcon}>
              <ListFilter size={17} strokeWidth={2} aria-hidden="true" />
              {filterable && status.count > 0 ? (
                <span
                  aria-hidden="true"
                  className={cn(s.filterDot, !status.enabled && s.filterDotOff)}
                />
              ) : null}
            </span>
          </button>
          <div
            ref={pillsRef}
            role="tablist"
            aria-label="Token lists"
            className={s.tabs}
            {...dragHandlers}
          >
            {CATEGORIES.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`home-tab-${key}`}
                aria-selected={category === key}
                aria-controls="home-list"
                onClick={() => pickCategory(key)}
                className={s.tab}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {view === "perps" && PERPS_ON_PHONE ? (
        <PerpsBoard listId="home-list" />
      ) : (
        <div
          id="home-list"
          role="tabpanel"
          aria-labelledby={tokens ? `home-tab-${category}` : `home-view-${view}`}
          className={s.list}
        >
          {view === "watchlist" ? (
            <WatchlistPanel selectedKey={null} onOpen={openToken} more={PERPS_ON_PHONE && starredPerps ? <WatchedPerps onPage={setPerpPage} /> : null} />
          ) : view === "perps" ? (
            // The Perps page's own line where Perps is switched off.
            <PanelEmpty title="Perps — perpetual futures coming soon" />
          ) : category === "stocks" ? (
            <StocksPanel chip="all" selectedKey={null} onOpen={openToken} />
          ) : category === "nfts" ? (
            <NftsPanel chip="all" />
          ) : category === "graduated" || category === "bonding" ? (
            <LaunchRows view={category} />
          ) : (
            // trending, gainers, and the two pills with no source (crypto,
            // mostheld): the market board, which answers each in its own words.
            <MemesPanel
              chip={category}
              selectedKey={null}
              onOpen={openToken}
              listFor={listFor}
              moveOf={moveOf}
              filteredEmpty={
                <PanelEmpty
                  title="Nothing matches your filters"
                  action={{ label: "Filters", onClick: () => setSheetOpen(true) }}
                />
              }
            />
          )}
        </div>
      )}

      {sheetOpen ? (
        <HomeFiltersSheet
          pillLabel={CATEGORIES.find(([key]) => key === category)?.[1] ?? "Trending"}
          onClose={closeSheet}
        />
      ) : null}

      {/* The no-dock branch (a phone) portals its ticket from here. */}
      {portal}
    </div>
  );
}
