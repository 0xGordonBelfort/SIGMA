"use client";

// HomeBoard — the phone homepage's lists: two rows of controls and, under them,
// the rows, flat on the page.
//
// THE FOUNDER'S ORDER, 2026-12-25 (it stands over the three of 2026-12-22, which
// had Watchlist, Tokens and Perps on the first row and the filter control on the
// second): "take watchlist and make it just a star symbol button and put it in
// place [of] the filter button, put the filter button on the same line as
// tokens. So the first eyeline will go filter button, Tokens, perps, Thesis.
// Second line will now be a star and then continue on with trending etc".
//
// From 2026-12-22, still so: "Token rows render flat on black with no bubble
// containers", and "The category row ... should read, in order: Trending,
// Crypto, Stocks, NFTs, Most Held, Graduated, Bonding, Top Gainers. Nothing else
// in that row."
//
// Under `lg` this stands where the centre docking station (CreatorsWorkspace)
// stands on a desktop. The desktop board is untouched: its panels, its
// Memes / Stocks / NFTs row, its chips and its splits.
//
// ── ROW 1: THE FILTER CONTROL, THEN WHICH LIST ──
//   tokens      the token lists; row 2 says which. Opens here, as FOMO does.
//   perps       the perps markets and a page for each: features/perps/phone/
//               PerpsBoard, drawn first and approved 2026-12-24. Where Perps is
//               switched off, the Perps page's own sentence.
//   thesis      the thesis markets: ThesisBoard.
//
// ── ROW 2: THE STAR, THEN WHICH TOKENS ── (HomeRow; Perps and Thesis have the
// same row with pills of their own. Nothing here is a new data source.)
//   the star    the one favourites store: starred tokens, then starred stocks
//               (TokensPanel WatchlistPanel). Starred perps pairs are under the
//               star on Perps.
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
// NOT ON A PHONE'S ROWS: Community, and the desktop board's New pairs and
// Alerts chips. His list is the rows.
//
// ── THE FILTER CONTROL OPENS THE SIGMA FILTERS SHEET ──
// Founder, 2026-12-22: "the three-line filter icon next to the category row
// should open the Sigma Filters sheet." It opens HomeFiltersSheet, which edits
// the app's one Sigma Filters state, and the two MARKET lists (Trending, Top
// Gainers) are run through that state and the sheet's sort (homeFilters.ts).
// Everywhere else the control is disabled, with the words the DEX's own Filter
// button uses on a tab its filters do not reach: Stocks, NFTs, the launch lists,
// Perps and Thesis are other sources, and Crypto and Most Held have no rows. Its
// dot is the DEX button's dot: lit while the set has any constraint (the
// standing $3K market-cap floor is one), solid while the filters are on, hollow
// while the master switch is off.
//
// ── WHILE A LIVE ROOM IS ON ──
// "the filter button remains the Sigma symbol button so the audience can switch
// between the live room 3 tabs options and the dex tabs options" (founder,
// 2026-12-27): RoomFlip stands in the filter control's place, and row 1 stays under
// the video (liveroom/phone/PhoneRoom).
//
// Both choices are remembered per device, read AFTER mount so the server's
// HTML and the first paint agree.

import { useCallback, useEffect, useRef, useState } from "react";
import { ListFilter } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { usePhoneRoom } from "@/components/liveroom/phone/openRoom";
import { RoomFlip } from "@/components/liveroom/phone/RoomFlip";
import { HOME_VIEW_EVENT, HOME_VIEW_KEY } from "@/components/nav/dexView";
import { PERPS_ON_PHONE } from "@/features/perps/config";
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
import { HomeRow, STARRED, rowLabelId, useHomeRow } from "./HomeRow";
import { LaunchRows } from "./LaunchRows";
import { ThesisBoard } from "./ThesisBoard";

// Perps comes in with the first look at it, or shortly after the page is up.
const perps = warmableLazy<typeof import("@/features/perps/phone/PerpsBoard"), { listId?: string }>(
  () => import("@/features/perps/phone/PerpsBoard"),
  (m) => m.PerpsBoard
);
const PerpsBoard = perps.Component;
const WARM_AFTER_MS = 4_000;

const VIEWS = [
  ["tokens", "Tokens"],
  ["perps", "Perps"],
  ["thesis", "Thesis"],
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

const LIST_ID = "home-list";
/** `sigma:` so the sign-out sweep (clearUserLocalState) takes it with the rest. */
const CATEGORY_KEY = "sigma:home:category";

const isView = (v: string | null): v is ViewKey => VIEWS.some(([key]) => key === v);

export function HomeBoard() {
  const live = usePhoneRoom() !== null;
  const [view, setView] = useState<ViewKey>("tokens");
  useEffect(() => {
    try {
      const last = window.localStorage.getItem(HOME_VIEW_KEY);
      if (last === STARRED) {
        // Watchlist was a tab of row 1 until 2026-12-25: now it is Tokens, its
        // star lit. Written before the row below reads its own.
        window.localStorage.setItem(HOME_VIEW_KEY, "tokens");
        window.localStorage.setItem(CATEGORY_KEY, STARRED);
      } else if (isView(last)) setView(last);
    } catch {
      /* storage blocked: it opens on Tokens */
    }
  }, []);
  const row = useHomeRow(CATEGORY_KEY, CATEGORIES);
  const category = row.pill;
  // No row is marked as the open one here: on a phone a token opens as its
  // own full page, so there is nothing docked beside the list to point at,
  // and the mark (an outline round the row) was left on the token just
  // tapped. Founder, 2026-12-23: "there shouldn't be a border around any
  // tokens when I click on them on the dex page."
  const { openToken, portal } = useCenterDockOpen();
  const tokens = view === "tokens";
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
  const filterable = tokens && !row.starred && isMarketPill(category);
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

  const pickView = useCallback((key: ViewKey) => {
    setView(key);
    try {
      window.localStorage.setItem(HOME_VIEW_KEY, key);
    } catch {
      /* storage blocked: the choice lasts the visit */
    }
  }, []);
  // The bottom bar's DEX, Perps and Thesis Markets doors, while this page is
  // already up.
  useEffect(() => {
    const onAsk = (e: Event) => {
      const asked = (e as CustomEvent<string>).detail;
      if (isView(asked)) setView(asked);
    };
    window.addEventListener(HOME_VIEW_EVENT, onAsk);
    return () => window.removeEventListener(HOME_VIEW_EVENT, onAsk);
  }, []);

  return (
    <div data-testid="home-board">
      <div className={cn(s.head, live && s.headLive)}>
        {live ? (
          <RoomFlip to="room" />
        ) : (
          <button
            ref={filterRef}
            type="button"
            className={s.tool}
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
        )}
        <div role="tablist" aria-label="Lists" className={s.views}>
          {VIEWS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`home-view-${key}`}
              aria-selected={view === key}
              aria-controls={LIST_ID}
              onClick={() => pickView(key)}
              className={s.view}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tokens ? <HomeRow label="Token lists" listId={LIST_ID} pills={CATEGORIES} row={row} /> : null}

      {view === "thesis" ? (
        <ThesisBoard listId={LIST_ID} />
      ) : view === "perps" && PERPS_ON_PHONE ? (
        <PerpsBoard listId={LIST_ID} />
      ) : (
        <div
          id={LIST_ID}
          role="tabpanel"
          aria-labelledby={tokens ? rowLabelId(LIST_ID, row) : `home-view-${view}`}
          className={s.list}
        >
          {view === "perps" ? (
            // Where Perps is switched off.
            <PanelEmpty title="No perps to show" />
          ) : row.starred ? (
            <WatchlistPanel selectedKey={null} onOpen={openToken} />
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
