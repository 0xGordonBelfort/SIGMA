"use client";

// The phone's Perps list: the third tab of the homepage's first row, and what
// the Perps page is on a phone.
//
// Founder, 2026-12-24: "The perps tab has [not] been built out on Mobil yet. We
// will do that next." Drawn first (screen 1 of the eight), then approved the
// same day: "Looks good but make sure all token graphics are square with
// rounded corners."
//
// THREE PILLS and no filter control, since Sigma Filters does not reach perps:
//   Trending   every market
//   Crypto     coins
//   Stocks     stocks, funds and companies that have not listed yet
// each by what was traded in the last 24 hours, most first. (The desktop's
// Trending is by the size of the move; the drawing's is by volume.) The rows are
// the desktop list's own markets (hooks.ts usePerpUniverse) in the token board's
// geometry (creators/TokenRow): the ticker with the most leverage it allows,
// under it its market cap, or for what has none what was traded today; the price
// and the day's move at the right. Every picture wears Hyperliquid's graphic:
// "any token traded as perps has a small square rounded corner hyper liquid
// graphic overlapping the bottom right corner".
//
// A row opens the market's own page (PhonePerpPage), as a token's does.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { pct } from "@/components/feed/creators/TokenRow";
import { PanelEmpty } from "@/components/feed/creators/panels/PanelShared";
import { usdCompact, usdPrice } from "@/components/token/phone/phoneTokenMath";
import s from "@/components/feed/home/home.module.css";
import { cn } from "@/lib/utils";
import { usePerpUniverse } from "../hooks";
import type { UniverseMarket } from "../hl/universe";
import { takeLinkedPerp } from "../marketLink";
import { compareMarkets, inFilter, tickerOf, watchlistRows } from "../marketNames";
import { usePerpsWatchlist } from "../perpsWatchlist";
import { MaxLeverageChip, PerpLogo } from "./PerpParts";
import { perpCap } from "./perpCap";
import { usePerpPage } from "./usePerpPage";

const LISTS = [
  ["trending", "Trending"],
  ["crypto", "Crypto"],
  ["stocks", "Stocks"],
] as const;
type ListKey = (typeof LISTS)[number][0];

/** `sigma:` so the sign-out sweep (clearUserLocalState) takes it with the rest. */
const LIST_KEY = "sigma:home:perps";
const isList = (v: string | null): v is ListKey => LISTS.some(([key]) => key === v);

export function PerpRow({ market, onOpen }: { market: UniverseMarket; onOpen: (market: UniverseMarket) => void }) {
  const move = market.change24h;
  const known = typeof move === "number" && Number.isFinite(move);
  const cap = perpCap(market);
  return (
    <button
      type="button"
      onClick={() => onOpen(market)}
      data-perp={market.coin}
      className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/[0.05] focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <span className="relative shrink-0">
        <span className="block h-[42.5px] w-[42.5px] overflow-hidden rounded-xl bg-[#1b1e1b]">
          <PerpLogo coin={market.coin} logo={market.logo} lazy blank="grid h-full w-full place-items-center text-[15px] font-extrabold text-white" />
        </span>
        <ChainCorner chain="hyperevm" size={17} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-bold leading-[15px] text-white">
          <span className="truncate">{tickerOf(market.coin)}</span>
          <MaxLeverageChip max={market.maxLeverage} small />
        </span>
        <span className="truncate text-[11px] leading-none text-ink-400">
          {cap ? `${usdCompact(cap)} MC` : `${usdCompact(market.volume24h)} Vol`}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
        <span className="text-[13.5px] font-extrabold leading-none text-white">{usdPrice(market.markPx)}</span>
        <span className={cn("text-[12px] font-extrabold leading-none", !known ? "text-ink-400" : move >= 0 ? "text-green-400" : "text-rose-400")}>
          {pct(move)}
        </span>
      </span>
    </button>
  );
}

/** The pairs the reader has starred, at the end of the homepage's Watchlist.
 *  `onPage`: a market's page is open over it, and lives here. With its last star
 *  taken off on that page this list is empty, and still stays until it closes. */
export function WatchedPerps({ onPage }: { onPage: (open: boolean) => void }) {
  const { markets, state } = usePerpUniverse();
  const { openPerp, portal } = usePerpPage(markets);
  const pageOpen = portal !== null;
  useEffect(() => onPage(pageOpen), [pageOpen, onPage]);
  const saved = usePerpsWatchlist();
  const rows = useMemo(() => watchlistRows(markets, saved), [markets, saved]);
  const open = useCallback((market: UniverseMarket) => openPerp(market.coin), [openPerp]);
  return (
    <>
      {rows.length === 0 && state !== "error" ? (
        <div className="flex h-14 items-center justify-center text-ink-400">
          <Loader2 size={16} className="animate-spin" />
        </div>
      ) : (
        rows.map((market) => <PerpRow key={market.coin} market={market} onOpen={open} />)
      )}
      {portal}
    </>
  );
}

/** `linked`: on the page shared links lead to, which open on a market's page. */
export function PerpsBoard({ listId = "perps-list", linked = false }: { listId?: string; linked?: boolean }) {
  const { markets, state } = usePerpUniverse();
  const { openPerp, portal } = usePerpPage(markets);
  useEffect(() => {
    const coin = linked ? takeLinkedPerp() : null;
    if (coin) openPerp(coin);
  }, [linked, openPerp]);
  const [list, setList] = useState<ListKey>("trending");
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(LIST_KEY);
      if (isList(stored)) setList(stored);
    } catch {
      /* storage blocked: it opens on Trending */
    }
  }, []);
  const pick = (key: ListKey) => {
    setList(key);
    try {
      window.localStorage.setItem(LIST_KEY, key);
    } catch {
      /* storage blocked: the choice lasts the visit */
    }
  };
  const rows = useMemo(
    () => markets.filter((m) => inFilter(m.kind, list === "trending" ? "all" : list)).sort((a, b) => compareMarkets(a, b, "volume")),
    [markets, list]
  );
  const open = useCallback((one: UniverseMarket) => openPerp(one.coin), [openPerp]);

  return (
    <>
      <div className={s.tabsRow}>
        <div role="tablist" aria-label="Perps lists" className={cn(s.tabs, s.tabsAlone)}>
          {LISTS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`${listId}-${key}`}
              aria-selected={list === key}
              aria-controls={listId}
              onClick={() => pick(key)}
              className={s.tab}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div id={listId} role="tabpanel" aria-labelledby={`${listId}-${list}`} className={s.list}>
        {rows.length > 0 ? (
          <div className="flex flex-col gap-0.5 px-1.5 pb-2">
            {rows.map((one) => (
              <PerpRow key={one.coin} market={one} onOpen={open} />
            ))}
          </div>
        ) : state === "error" ? (
          <PanelEmpty title="Couldn't load the market" body="The market feed didn't answer." />
        ) : (
          <div className="flex h-full items-center justify-center text-ink-400">
            <Loader2 size={16} className="animate-spin" />
          </div>
        )}
      </div>
      {portal}
    </>
  );
}
