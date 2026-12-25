"use client";

// The centre dock's THREE BOARDS — Memes, Stocks, NFTs.
//
// Founder 2026-10-09: "For You middle column — Memes, Stocks, NFTs top-level
// choices with their sub-filters." The sub-filters are the chip rail declared
// in ../panelLayout.ts, and that file carries the per-chip ledger of what is
// real and what is not; this file is where those claims are enforced.
//
// ── WHY ALL THREE LIVE IN ONE FILE ──
// They share the parts that matter: one favourites store (every board's
// Watchlist chip reads sigma:dex-favorites, and no row writes to it — a token
// or a stock is starred from the docking station ticket's ★), the
// honest-empty grammar, the row geometry (42.5px art, identity over two lines,
// right-aligned tabular figures) and the three-states-never-conflated rule
// below. Three files would have been three copies of that, drifting.
//
// ── MEMES AND STOCKS ARE THE SAME ROW ──
// Founder 2026-11-25: "Stocks is its own category like Memes and NFTs — same
// card layout, same styling, just its own tab. Don't make stock rows look
// different." Both boards render ../TokenRow, and every row click on either
// opens the docking station's token ticket. The one difference is the
// headline figure: a stock row asks for its price (figure="price") because
// the registry has no market cap for it. NFT rows keep the geometry and open
// the collection page.
//
// ── THREE STATES, NEVER CONFLATED (the house fixture rule) ──
//   loading with no data → a spinner, never an empty state. ⚠️ "Loading" means
//                          waiting on data THIS chip's answer depends on. A
//                          chip whose answer is known without the request
//                          (MEMES_UNBACKED, NFTS_UNBACKED) is not loading, so
//                          it answers immediately — see the gate order below.
//   failed               → says so, with a Retry that actually re-requests.
//   genuinely empty      → says WHY it is empty, in its own words. "Nothing
//                          here" is a claim about the market; "we don't have
//                          that data" is a claim about us, and most of the
//                          empty states below are the second kind.
//
// ── USD-FIRST, FAIL CLOSED ──
// Every figure is a dollar figure or a percentage, and a missing one prints
// an em dash (usdPrice / usdCompact / pct in ../TokenRow, money()'s WITHHELD
// on the marketplace side). Never $0, never a guess.
//
// ⚠️ NO CHAIN BADGE ANYWHERE ON THESE BOARDS. That is a STANDING FOUNDER
// DECISION (2026-08-28, written up at ../TokenRow.tsx:42): "the whole point is
// FOMO-style trading where you don't care what chain the token is on. No full
// words, no icons." The NFT rows below DO show a chain, and that is not a
// contradiction — a collection's chain decides which wallet can mint and buy
// it, and Collection.chain is null for most rows, so the field is information
// rather than noise. If a future pass wants chain back on the token rows, it
// has to go through the founder, not through this file.

import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  Globe,
  Loader2,
  RotateCw,
  Sparkles,
  Star,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { useWorkspaceTokens, type BoardToken } from "../useWorkspaceTokens";
import { TokenRow } from "../TokenRow";
import { PanelEmpty, PanelNotice, SampleDataBanner, StaleBanner } from "./PanelShared";
import { AlertsPanel } from "./AlertsPanel";
import {
  equityFavoriteKey,
  equityBoardRows,
  isEquityFixtureKey,
  type EquityFixtureRow,
} from "@/lib/stocks/equityFixture";
import { useStockMarks } from "@/lib/stocks/useStockMarks";
import {
  useBlockers,
  useCollections,
  type CollectionCardish,
} from "@/lib/marketplace/client";
// ⚠️ `money` ALIASED NOWHERE, but note the two grammars on these boards: the
// Memes and Stocks rows are both ../TokenRow, which formats their figures
// itself (usdCompact / usdPrice, and its own `pct`, whose grammar is ▲/▼).
// money.ts's own pct is +/-. The NFTs row below formats its delta inline in
// money.ts's grammar on purpose, so it matches the dock's Collections module
// the day a real number arrives.
import { count as fmtCount, money } from "@/lib/marketplace/money";
import { seedHash } from "@/lib/marketplace/art";
// The viewer's demo switch (beta header toggle) — the Stocks sample prices and
// the NFT board's seeded 24h move follow it.
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { collectionHref } from "@/lib/collections/href";

/* ═══════════════════════════════════════════════════════════════════════
   MEMES — REAL multi-chain market data from /api/market-tokens
   ═══════════════════════════════════════════════════════════════════════ */

/** Chips with no data source behind them, and the one line each says why.
 *  Rendering an empty list would read as "no tokens match", which is a claim
 *  about the market rather than about us.
 *
 *  `mostheld` survives from the v1 rail; `graduated` and `sigmadex` went with
 *  the chips themselves (see ../panelLayout.ts). The Sigma-only side of New
 *  pairs is the same class of gap but is driven by a dropdown rather than a
 *  chip, so it is handled separately below.
 *
 *  `crypto` is back for the PHONE HOMEPAGE's Crypto tab (founder 2026-12-22,
 *  feed/home/HomeBoard) and is not on the desktop rail. It is still unbacked,
 *  for the reason it was in v1: the market feed carries no category, and the
 *  hand-curated asset registry knows four of the board's ~330 tokens as
 *  crypto (measured that day: RAY, WETH, HYPE, UNI — not cbBTC, not SOL), so
 *  a list built from it would leave out the very majors the label promises. */
const MEMES_UNBACKED: Record<string, string> = {
  mostheld:
    "Holder counts aren’t available from the market feed for these tokens.",
  crypto:
    "The market feed doesn’t say which tokens are crypto majors yet.",
};

/** Which new pairs the dropdown is asking for. */
type PairScope = "global" | "sigma";

/** ⚠️ READ ../panelLayout.ts BEFORE ADDING A CASE HERE. The honesty of the
 *  unbacked chips depends on the MEMES_UNBACKED gate returning FIRST — a new
 *  `case` that falls through to `default` renders the volume-sorted Trending
 *  list under somebody else's label. */
function memesView(
  rows: BoardToken[],
  chip: string,
  favorites: Set<string>,
  scope: PairScope
): BoardToken[] {
  const num = (n: number | null) =>
    typeof n === "number" && Number.isFinite(n) ? n : null;
  const by = (f: (r: BoardToken) => number | null) =>
    rows
      .filter((r) => num(f(r)) !== null)
      .sort((a, b) => (f(b) as number) - (f(a) as number));

  switch (chip) {
    case "watchlist":
      // Favourites are keyed by the row's own identity (chain:address), the
      // same key the docking station ticket's ★ writes (useCenterDockOpen
      // hands it favoriteKey = token.key).
      return rows.filter((r) => favorites.has(r.key));
    case "newpairs":
      // The SIGMA side has no source on this feed — the caller renders the
      // explanation; this returns the honest empty set rather than letting it
      // fall through to a list of external pairs.
      if (scope === "sigma") return [];
      // Newest pair first, over MarketToken.pairCreatedAt. Rows with NO
      // creation time are DROPPED, not sorted to an end: an unknown date is
      // neither new nor old, and parking it at the bottom would assert it was
      // the oldest pair on the board.
      return rows
        .map((r) => ({
          r,
          t: r.pairCreatedAt ? Date.parse(r.pairCreatedAt) : Number.NaN,
        }))
        .filter((x) => Number.isFinite(x.t))
        .sort((a, b) => b.t - a.t)
        .map((x) => x.r);
    case "gainers":
      // The phone homepage's Top Gainers tab (founder 2026-12-22): the biggest
      // 24h rise first. REAL — the feed's own change24hPct. A row with no move
      // on record, or one that fell or stood still, is not a gainer and is
      // dropped rather than listed at the foot.
      return rows
        .filter((r) => (num(r.change24hPct) ?? 0) > 0)
        .sort((a, b) => (b.change24hPct as number) - (a.change24hPct as number));
    case "trending":
    default:
      return by((r) => r.volume24hUsd);
  }
}

/** The Sigma ⇄ global selector for New pairs (founder 2026-10-09: "the
 *  Sigma-versus-global dropdown — world icon for global, Sigma symbol for
 *  Sigma-only").
 *
 *  Deliberately NOT persisted. Panel chips are remembered per tab because you
 *  come back to the list you were reading; this is a narrowing INSIDE one
 *  chip whose Sigma side currently has nothing to show, and reopening the
 *  workspace onto an explained-empty board would be a worse default than
 *  reopening onto the pairs. */
function PairScopeSelect({
  value,
  onChange,
}: {
  value: PairScope;
  onChange: (v: PairScope) => void;
}) {
  const [open, setOpen] = useState(false);
  const OPTIONS: ReadonlyArray<{
    id: PairScope;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: "global", label: "Global new pairs", icon: <Globe size={12} /> },
    {
      id: "sigma",
      label: "Sigma new pairs",
      // The platform mark, not a letter S — this is the same glyph the nav
      // and the mobile bar wear, at chip scale.
      icon: <SigmaMark size={12} fill="transparent" stroke="currentColor" glyphFill="currentColor" />,
    },
  ];
  const active = OPTIONS.find((o) => o.id === value) ?? OPTIONS[0];

  return (
    <div className="relative mx-1 mb-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          "flex w-full items-center gap-1.5 rounded-lg border border-ink-700/70 bg-ink-900 px-2.5 py-1.5",
          "text-[11px] font-bold text-ink-200 transition hover:border-green-400/40 hover:text-white",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        )}
      >
        <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-green-400">
          {active.icon}
        </span>
        <span className="truncate">{active.label}</span>
        <ChevronDown
          size={12}
          className={cn("ml-auto shrink-0 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close new-pairs menu"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[90] cursor-default"
          />
          <div
            role="menu"
            className="absolute left-0 right-0 top-full z-[100] mt-1 overflow-hidden rounded-lg border border-ink-700 bg-ink-900 shadow-2xl"
          >
            {OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="menuitemradio"
                aria-checked={value === o.id}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 px-2.5 py-2 text-left text-[11.5px] font-bold transition-colors",
                  value === o.id
                    ? "bg-white/[0.06] text-white"
                    : "text-ink-300 hover:bg-white/[0.04] hover:text-white"
                )}
              >
                <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-green-400">
                  {o.icon}
                </span>
                {o.label}
                {value === o.id && (
                  <Check className="ml-auto h-3 w-3 shrink-0 text-green-400" />
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function MemesPanel({
  chip,
  selectedKey,
  onOpen,
  listFor,
  filteredEmpty,
  moveOf,
}: {
  chip: string;
  selectedKey: string | null;
  onOpen: (token: BoardToken) => void;
  /** A HOST'S OWN LIST FOR A CHIP. The phone homepage (feed/home/HomeBoard)
   *  runs Trending and Top Gainers through Sigma Filters and its Filters
   *  sheet's sort; it is handed the board's rows and the chip and returns the
   *  rows to draw, or null to leave the chip to this board. Everything around
   *  the list stays this board's: the spinner, the banners, the failed and
   *  empty states. Absent on the desktop board, which is unchanged. */
  listFor?: (rows: BoardToken[], chip: string) => BoardToken[] | null;
  /** Drawn when `listFor` returned no rows although the board has some: the
   *  host's filters hid them all, which is not "nothing here". */
  filteredEmpty?: ReactNode;
  /** The move a row prints, when the host's list is ranked over a window
   *  other than 24h (see TokenRow `move`). */
  moveOf?: (token: BoardToken) => number | null | undefined;
}) {
  const { rows, loading, failed, loaded, usingFallback, stale, reload } =
    useWorkspaceTokens();
  const { mints: favorites } = useLocalFavorites();
  const [scope, setScope] = useState<PairScope>("global");

  const hosted = useMemo(
    () => (listFor ? listFor(rows, chip) : null),
    [listFor, rows, chip]
  );
  const list = useMemo(
    () => hosted ?? memesView(rows, chip, favorites, scope),
    [hosted, rows, chip, favorites, scope]
  );

  // ALERTS FIRST, before the market-data gates. The alert list has its own
  // store, its own loading and its own empty states, and gating it behind the
  // token fetch would spin a panel that is not waiting on anything.
  if (chip === "alerts") return <AlertsPanel chip="all" />;

  // ⚠️ AND THE UNBACKED CHIPS FOR THE SAME REASON — THIS MUST STAY ABOVE THE
  // SPINNER. A chip with no data source says WHY, in its own words ("No tokens
  // match" would blame the market for something that is missing on our side),
  // and that answer is already known without /api/market-tokens: Most held has
  // no holder-count source whatever the feed returns. Gated behind the fetch it
  // spun on every cold load, and spun FOREVER if the request hung rather than
  // rejecting — an indefinite spinner over an answer we had all along.
  if (MEMES_UNBACKED[chip]) {
    return <PanelEmpty title="Not available yet" body={MEMES_UNBACKED[chip]} />;
  }

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  const newPairs = chip === "newpairs";

  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-2">
      {/* The dropdown stays mounted ABOVE whatever the body turns out to be —
          including the Sigma empty state, which would otherwise be a room
          with no door back out. */}
      {newPairs && <PairScopeSelect value={scope} onChange={setScope} />}

      {/* A fixture board must NEVER be mistaken for live market data. */}
      {usingFallback && <SampleDataBanner onRetry={reload} />}
      {!usingFallback && stale && <StaleBanner onRetry={reload} />}
      {/* Only over live rows: with the demo switch off and nothing live, the
          failed empty state below already says it, with its own Retry. */}
      {failed && !usingFallback && rows.length > 0 && (
        <PanelNotice onRetry={reload}>Live updates paused.</PanelNotice>
      )}

      {list.length === 0 && hosted !== null && rows.length > 0 && !failed && filteredEmpty ? (
        filteredEmpty
      ) : list.length === 0 ? (
        newPairs && scope === "sigma" ? (
          // ⚠️ THE ONE EMPTY STATE THAT MUST NOT BECOME A LIST. Falling
          // through to the global pairs here would present external
          // DexScreener pairs as newly launched SIGMA pairs.
          <PanelEmpty
            icon={<SigmaMark size={18} fill="transparent" stroke="currentColor" glyphFill="currentColor" />}
            title="No Sigma pairs to show yet"
            body="This board reads the external market feed, where every row trades on another venue, and Sigma DEX has no live pools yet. Sigma pairs land here once the first pool exists."
          />
        ) : newPairs ? (
          <PanelEmpty
            title={failed ? "Couldn't load the market" : "No pair dates yet"}
            body={
              failed
                ? "The market feed didn't answer."
                : "The market feed hasn't reported a creation time for any pair on this board."
            }
            action={
              failed
                ? { label: "Retry", icon: <RotateCw size={13} />, onClick: reload }
                : undefined
            }
          />
        ) : (
          <PanelEmpty
            icon={chip === "watchlist" ? <Star size={18} /> : undefined}
            title={
              failed
                ? "Couldn't load the market"
                : chip === "watchlist"
                  ? "Nothing on your watchlist"
                  : chip === "gainers" && rows.length > 0
                    ? "No gainers right now"
                    : "Nothing here"
            }
            body={
              failed
                ? "The market feed didn't answer."
                : chip === "watchlist"
                  ? "Star a token to keep an eye on it here."
                  : chip === "gainers" && rows.length > 0
                    ? "Nothing on the board is up over the last 24 hours."
                    : "The market sync hasn't run yet."
            }
            action={
              failed
                ? { label: "Retry", icon: <RotateCw size={13} />, onClick: reload }
                : undefined
            }
          />
        )
      ) : (
        list.map((token) => (
          <TokenRow
            key={token.key}
            token={token}
            selected={selectedKey === token.key}
            onOpen={onOpen}
            move={moveOf?.(token)}
          />
        ))
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   STOCKS — the real tickers at their real prices (founder 2026-12-23: "put
   real prices on the stocks list"): each token's venue mark, from
   /api/stocks/marks. The fixture's sample prices (demo switch on) and its
   dashes (switch off) are what the board falls back to when that feed has
   not answered at all.
   ═══════════════════════════════════════════════════════════════════════ */

/** A registry equity dressed as the BoardToken ../TokenRow reads — which is
 *  what makes a Stocks row a Memes row (founder 2026-11-25: "same card
 *  layout, same styling, just its own tab").
 *
 *   • key `solana:<mint>` — the house `chain:address` identity, and also
 *     equityFavoriteKey(), so the Watchlist chip below, the docking station
 *     ticket's ★ (useCenterDockOpen passes favoriteKey = token.key) and a DEX
 *     board row for the same mint all read and write ONE entry;
 *   • the name alone, issuer dropped, as on a Memes row;
 *   • no image — TokenRow draws the symbol monogram, as for any token without
 *     art;
 *   • the price and the 24h move exactly as the fixture holds them (null with
 *     the demo switch off → the em dash), and NULL market cap, volume,
 *     liquidity and pair date: the registry has none, and null fails closed
 *     where 0 would read as a measurement. The row is asked for its price
 *     headline (figure="price"), so it never prints the market cap this data
 *     does not have.
 *
 *  `sample: false` because that flag is the Memes FALLBACK cohort's marking
 *  (useCenterDockOpen reads it to stamp a fixture launch age). An equity's
 *  sample marking is its fixture key, which the banner below reads — and
 *  dockTokenFor() strips the sample figures before anything leaves the board. */
export function stockBoardToken(r: EquityFixtureRow): BoardToken {
  return {
    key: equityFavoriteKey(r.mint),
    chain: "solana",
    chainLabel: "Solana",
    tokenAddress: r.mint,
    symbol: r.symbol,
    name: r.name,
    imageUrl: null,
    dexUrl: null,
    priceUsd: r.priceUsd,
    // A live row carries the venue's market cap; a sample or unpriced row
    // carries none (null fails closed where 0 would read as a measurement).
    marketCapUsd: r.marketCapUsd ?? null,
    volume24hUsd: null,
    liquidityUsd: null,
    change24hPct: r.change24hPct,
    pairCreatedAt: null,
    sample: false,
  };
}

/** The token a row hands the docking station: the row's own token, with the
 *  SAMPLE figures removed.
 *
 *  ⚠️ A SAMPLE PRICE MUST NEVER REACH THE DOCKING STATION. On the board it
 *  sits under the amber "Sample prices" banner; inside the ticket there is no
 *  banner, and the ticket is where the buy happens. So a fixture row opens
 *  with a null price and a null move, exactly as a demo-off row already
 *  does. Asked of the row's OWN key (isEquityFixtureKey), the same
 *  derived marking the banner reads, never a flag carried beside it. */
export function dockTokenFor(r: EquityFixtureRow): BoardToken {
  const token = stockBoardToken(r);
  return isEquityFixtureKey(r.key)
    ? { ...token, priceUsd: null, change24hPct: null }
    : token;
}

export function StocksPanel({
  chip,
  selectedKey,
  onOpen,
}: {
  chip: string;
  selectedKey: string | null;
  onOpen: (token: BoardToken) => void;
}) {
  // `mints` only — the Watchlist chip still FILTERS on the store, but nothing
  // on this board writes to it: a stock is starred from the docking station
  // ticket's ★, which writes the same `solana:<mint>` key read below.
  const { mints: favorites } = useLocalFavorites();
  // The venue's own prices for every ticker (lib/stocks/useStockMarks). The
  // viewer's demo switch only matters when that feed has never answered: ON →
  // the fixture's sample prices, OFF → a null price and 24h move (the em dash).
  const demo = useDemoMode();
  const marks = useStockMarks();
  const all = useMemo(() => equityBoardRows(demo, marks), [demo, marks]);
  const loadingMarks = marks === "loading";

  const list = useMemo(() => {
    if (chip === "watchlist") {
      return all.filter((r) => favorites.has(equityFavoriteKey(r.mint)));
    }
    if (chip === "trending") {
      // Biggest absolute mover first. A REAL sort over a SAMPLE column —
      // which is precisely why the banner below is not optional. Rows with
      // NO move are DROPPED, not sorted to an end (memesView's rule): an
      // unknown move is neither big nor small.
      return all
        .filter(
          (r): r is EquityFixtureRow & { change24hPct: number } =>
            r.change24hPct != null
        )
        .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct));
    }
    // "all" — already alphabetical by ticker from the fixture.
    return all;
  }, [all, chip, favorites]);

  // The rendered rows as board tokens, built once per list: the token the row
  // draws, and the one its click hands the docking station (sample figures
  // stripped — see dockTokenFor).
  const tokens = useMemo(
    () => list.map((r) => ({ token: stockBoardToken(r), dock: dockTokenFor(r) })),
    [list]
  );

  // ⚠️ DERIVED FROM WHAT IS RENDERED, NOT TRACKED BESIDE IT. The question is
  // asked of `list` — the exact array the rows below are built from — so the
  // banner cannot describe a different set than the screen does. The day a
  // live feed replaces the fixture, these keys lose the prefix and the banner
  // disappears on its own, with no second edit to remember.
  const sample = list.length > 0 && list.every((r) => isEquityFixtureKey(r.key));
  // Asked of the rendered rows the same way: a list with no price at all (the
  // feed never answered, and the switch is off) gets the note, not just
  // dashes. One stock the venue cannot mark on a live list is its own em dash.
  const unpriced = !loadingMarks && list.every((r) => r.priceUsd == null);

  if (list.length === 0) {
    // Trending ranks by the 24h move. With no prices there is nothing to rank
    // — a claim about us, not about the registry, so it is not "No tickers".
    if (chip === "trending" && all.length > 0) {
      // The first answer is still on its way: nothing to say yet.
      if (loadingMarks) {
        return (
          <div className="flex h-full items-center justify-center text-ink-400">
            <Loader2 size={16} className="animate-spin" />
          </div>
        );
      }
      return (
        <PanelEmpty
          title="Couldn't load stock prices"
          body="Trending ranks tickers by their 24h move, and the price feed didn't answer."
        />
      );
    }
    return (
      <PanelEmpty
        icon={chip === "watchlist" ? <Star size={18} /> : undefined}
        title={
          chip === "watchlist" ? "Nothing on your watchlist" : "No tickers"
        }
        body={
          chip === "watchlist"
            ? "Star a ticker to keep an eye on it here."
            : "The equity registry is empty."
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-2">
      {sample && (
        <SampleDataBanner label="Sample prices — stock price feed unavailable" />
      )}
      {unpriced && <PanelNotice>{"Stock prices didn't load."}</PanelNotice>}
      {/* THE MEMES ROW, NOT A LOOKALIKE: the same TokenRow, the same list
          container, the same click into the docking station. Only the
          headline figure differs (the price, bare — see TokenRow). */}
      {tokens.map(({ token, dock }) => (
        <TokenRow
          key={token.key}
          token={token}
          figure="price"
          selected={selectedKey === token.key}
          onOpen={() => onOpen(dock)}
        />
      ))}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   WATCHLIST — every starred token and stock on ONE list
   ═══════════════════════════════════════════════════════════════════════ */

/** The phone homepage's Watchlist tab (founder 2026-12-22, feed/home/
 *  HomeBoard). On the desktop each board keeps its own Watchlist chip; a phone
 *  has ONE Watchlist tab (FOMO's first row: Watchlist, Tokens, Perps), so the
 *  two lists that can be starred — the market board's tokens and the
 *  registry's stocks — are read from the ONE favourites store and drawn as one
 *  list, tokens first.
 *
 *  It lives here for the reason the three boards do: it is the same store,
 *  the same row, the same click into the docking station, and the same two
 *  honesty rules — a starred stock still hands the dock a token with its
 *  sample figures stripped (dockTokenFor), and sample figures on screen still
 *  wear their banner.
 *
 *  Collections are not on it: nothing in the app can star one any more (see
 *  the note on the NFTs row below). */
export function WatchlistPanel({
  selectedKey,
  onOpen,
}: {
  selectedKey: string | null;
  onOpen: (token: BoardToken) => void;
}) {
  const { rows, loading, failed, loaded, usingFallback, reload } =
    useWorkspaceTokens();
  const { mints: favorites } = useLocalFavorites();
  const demo = useDemoMode();
  // The Stocks board's own rows: live prices, the fixture only as its fallback.
  const marks = useStockMarks();

  const tokens = useMemo(
    () => memesView(rows, "watchlist", favorites, "global"),
    [rows, favorites]
  );
  const stocks = useMemo(
    () =>
      equityBoardRows(demo, marks)
        .filter((r) => favorites.has(equityFavoriteKey(r.mint)))
        .map((r) => ({ row: r, token: stockBoardToken(r), dock: dockTokenFor(r) })),
    [demo, marks, favorites]
  );

  // A starred token's row comes from the market feed: until that has answered
  // once, "nothing on your watchlist" is not something this list knows.
  if (!loaded && loading && stocks.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (tokens.length === 0 && stocks.length === 0) {
    return (
      <PanelEmpty
        icon={<Star size={18} />}
        title={failed ? "Couldn't load the market" : "Nothing on your watchlist"}
        body={
          failed
            ? "The market feed didn't answer."
            : "Star a token to keep an eye on it here."
        }
        action={
          failed
            ? { label: "Retry", icon: <RotateCw size={13} />, onClick: reload }
            : undefined
        }
      />
    );
  }

  // Asked of the rows on screen, as on the boards themselves.
  const sampleStocks = stocks.some(
    ({ row }) => isEquityFixtureKey(row.key) && row.priceUsd != null
  );

  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-2">
      {usingFallback && tokens.length > 0 && <SampleDataBanner onRetry={reload} />}
      {failed && !usingFallback && tokens.length > 0 && (
        <PanelNotice onRetry={reload}>Live updates paused.</PanelNotice>
      )}
      {tokens.map((token) => (
        <TokenRow
          key={token.key}
          token={token}
          selected={selectedKey === token.key}
          onOpen={onOpen}
        />
      ))}
      {sampleStocks && (
        <SampleDataBanner label="Sample prices — stock price feed unavailable" />
      )}
      {stocks.map(({ token, dock }) => (
        <TokenRow
          key={token.key}
          token={token}
          figure="price"
          selected={selectedKey === token.key}
          onOpen={() => onOpen(dock)}
        />
      ))}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   NFTS — REAL Collection rows via /api/marketplace/collections
   ═══════════════════════════════════════════════════════════════════════ */

/** Four of the seven NFT chips have no source. ../panelLayout.ts carries the
 *  reasoning; these are the user-facing words. */
const NFTS_UNBACKED: Record<string, { title: string; body: string }> = {
  global: {
    title: "No global marketplace feed",
    body: "Nothing indexes outside marketplaces yet — no sweep, no adapter. Sigma's own collections are under the Sigma filter.",
  },
  trending: {
    title: "No volume to rank by",
    body: "Ranking collections needs sales volume or a floor history, and neither exists yet — the collections feed reports both as unknown rather than as zero.",
  },
  alerts: {
    title: "Collection alerts aren’t wired",
    body: "The alert engine watches token price and market cap. There is no collection or floor subject for it to arm against yet.",
  },
  // ⚠️ NOT a query for ?category=404. The route WILL answer that — by
  // heuristic over supply, trait names and the collection's name — which
  // would list rows that merely look pegged under a label asserting they are.
  "404s": {
    title: "The 404 peg doesn’t exist yet",
    body: "A 404 collection is one pegged to a token, and nothing in the schema links the two. The collections feed says so itself: it passes pegged:false and records why.",
  },
};

/** The favourites-store key for a collection. `collection:<slug>` keeps it in
 *  the SAME store the docking station ticket's ★ writes token and equity keys
 *  to (one watchlist, one 500-entry budget) while staying unmistakable for a
 *  `chain:address` token key or a `solana:<mint>` equity key. */
function collectionFavoriteKey(slug: string): string {
  return `collection:${slug}`;
}

/** The collection tile. Falls back to the deterministic palette the server
 *  already stamps on every row (lib/marketplace/art.ts) rather than to a
 *  broken image or somebody else's logo — the same two-rect reduction the
 *  dock's Collections module draws, at 42.5px / rounded-xl — the shared feed
 *  art size since 2026-10-11, matching DockListRow's DOCK_ROW_ART exactly. */
function CollectionArt({ row }: { row: CollectionCardish }) {
  if (row.avatarUrl) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={row.avatarUrl}
        alt=""
        aria-hidden
        loading="lazy"
        width={43}
        height={43}
        className="h-[42.5px] w-[42.5px] shrink-0 rounded-xl object-cover ring-1 ring-inset ring-ink-700"
      />
    );
  }
  return (
    <svg
      aria-hidden
      width={42.5}
      height={42.5}
      viewBox="0 0 32 32"
      className="h-[42.5px] w-[42.5px] shrink-0 rounded-xl ring-1 ring-inset ring-ink-700"
    >
      <rect width="32" height="32" fill={row.art.ground} />
      <rect x="7" y="7" width="18" height="18" fill={row.art.disc} />
    </svg>
  );
}

/** A STABLE, FABRICATED 24h move for a collection. DEMO ONLY.
 *
 *  Founder 2026-10-11: "Add the 24-hour percentage — green if up, red if
 *  down — mock data is fine." It is fabricated, and it has to be: a floor
 *  change needs a floor HISTORY, which needs listings, and there is no
 *  Listing model — `change24hPct` is null on every row the route returns.
 *
 *  Three deliberate constraints:
 *   1. CLIENT-SIDE ONLY. The route's own contract says the field stays null,
 *      and the dock's Collections module reads that same route — faking it
 *      server-side would silently flip a second surface and put the lie on
 *      the wire.
 *   2. SEEDED OFF THE SLUG, never Math.random(). A random value re-rolls on
 *      every render, which means a different number after any hover and a
 *      hydration mismatch on first paint.
 *   3. DEMO-GATED. With the viewer's demo switch off this returns null and
 *      the row falls back to the honest em dash.
 *
 *  ⚠️ This is the ONLY fabricated figure on this board. If a listing model
 *  ever lands, delete this function rather than feeding it real inputs. */
function demoChangePct(slug: string, demo: boolean): number | null {
  if (!demo) return null;
  // ⚠️ THE SLUG IS REVERSED INTO THE SEED, AND THAT IS NOT DECORATION.
  // seedHash is FNV-1a, which clusters on shared PREFIXES — its own docblock
  // warns about the trailing-digit version of this. The live collections all
  // begin "ga…" ("gat-robinhood-usd", "gas-abstraction-testbed", …), and
  // seeding on the slug as-written hashed every one of them below 0.26: the
  // board rendered four reds in a row and read as a crashing market rather
  // than as sample data. Reversing decorrelates the shared head; measured
  // 49.4% positive over 5,000 slugs, and a believable mix on the real rows.
  const seed = `chg24:${slug.split("").reverse().join("")}`;
  // [0,1) → ±18%, one decimal.
  return Math.round((seedHash(seed) * 36 - 18) * 10) / 10;
}

export function NftsPanel({ chip }: { chip: string }) {
  const router = useRouter();
  // The viewer's demo switch — the seeded 24h move below follows it.
  const demo = useDemoMode();
  /* The blockers registry — the SAME source the dock's Collections module
     reads, so the floor's gap reason cannot drift between the two surfaces
     that now both print it. GET /api/marketplace/blockers. */
  const blockers = useBlockers();
  const gapText = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of blockers.data?.blockers ?? []) m.set(g.field, g.reason);
    return m;
  }, [blockers.data]);
  // `favorites` only — the watchlist FILTER still reads the store; nothing on
  // this board writes to it any more now the star is gone.
  const { mints: favorites } = useLocalFavorites();

  const unbacked = NFTS_UNBACKED[chip];
  // A tab that is not open must not fetch — useCollections takes `enabled`
  // and resolves its url to null, so the unbacked chips cost no request.
  // `watchlist` DOES fetch: it filters the same list client-side.
  const { data, loading, failed, loaded, reload } = useCollections({
    category: "All",
    chain: "all",
    take: 100,
    enabled: !unbacked,
  });

  // Memoised on `data`, not re-derived per render: `?? []` would mint a new
  // array every pass and defeat the memo below it.
  const rows = useMemo(() => data?.collections ?? [], [data]);

  // ⚠️ THE SOFT FAILURE. /api/marketplace/collections DEGRADES INSIDE A 200:
  // on a DB error it answers `{ collections: [], error: "READ_FAILED" }` with
  // a 200 status, on purpose, "so the dock can tell a failed read from a
  // filter that legitimately matched nothing". useMarketResource only sets
  // `failed` on a non-2xx, so that body arrives as a SUCCESSFUL EMPTY — and
  // without this read the panel would say "No collection has been created on
  // Sigma yet", which is a confident claim about the product built on a
  // database error.
  //
  // The cast is deliberate and local: useCollections' generic declares
  // `{ collections, total, nextSkip }` and omits the degraded shape, and
  // widening it belongs in lib/marketplace/client.ts, which this pass does
  // not own. Reported rather than edited there.
  const softError = (data as { error?: string } | null)?.error ?? null;
  const broke = failed || !!softError;
  const list = useMemo(
    () =>
      chip === "watchlist"
        ? rows.filter((r) => favorites.has(collectionFavoriteKey(r.slug)))
        : rows,
    [rows, chip, favorites]
  );

  if (unbacked) {
    return <PanelEmpty title={unbacked.title} body={unbacked.body} />;
  }

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (list.length === 0) {
    return (
      <PanelEmpty
        icon={
          chip === "watchlist" ? <Star size={18} /> : <Sparkles size={18} />
        }
        title={
          broke
            ? "Couldn't load collections"
            : chip === "watchlist"
              ? "Nothing on your watchlist"
              : "No collections yet"
        }
        body={
          broke
            ? "The collections feed didn't answer."
            : chip === "watchlist"
              ? "Collections can't be added to a watchlist yet."
              : "No collection has been created on Sigma yet."
        }
        action={
          broke
            ? { label: "Retry", icon: <RotateCw size={13} />, onClick: reload }
            : undefined
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-2">
      {/* "All shows everything mixed" (founder 2026-10-09) — and today the mix
          has one ingredient, so the board says so instead of implying the
          outside world is in there and empty. Under the Sigma filter this
          notice would be telling the reader something they just asked for. */}
      {chip === "all" && (
        <PanelNotice>
          Sigma collections only — outside marketplaces aren&rsquo;t indexed yet.
        </PanelNotice>
      )}
      {broke && <PanelNotice onRetry={reload}>Couldn&rsquo;t refresh.</PanelNotice>}

      {/* ⚠️ THE ASTERISK IS THE PRICE OF PUTTING THE FLOOR HERE. The figure
          below is synthesized (no Listing model — listings.ts derives it from
          a seed hash), and the founder's instruction to make it the prominent
          metric was given knowing that. It ships the way the dock's
          Collections module ships it: a labelled column, an asterisk, and the
          registry's own reason on hover. Never bare. */}
      <div className="flex items-center justify-between px-2 pb-1 pt-0.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-ink-500">
          Collection
        </span>
        <span
          className="text-[10px] font-bold uppercase tracking-wider text-ink-500"
          title={gapText.get("floorUsd") ?? gapText.get("secondarySales") ?? undefined}
        >
          Floor*
        </span>
      </div>

      {list.map((row) => {
        /* THE IDENTITY SUB-LINE IS THE TICKER. Founder 2026-10-11, naming the
           house standard this board had drifted from: "The standard across
           this whole app is the live-tokens row: square rounded graphic on the
           left, name with ticker below it, bold metrics on the right."
           Collection.symbol IS that ticker and it is a real column — see the
           note on CollectionCardish for why nothing could read it until now.

           Chain stays appended where both exist. It is NOT the chain badge the
           token rows banned (../TokenRow.tsx:42): a collection's chain decides
           which wallet can mint and buy it, so for collections it is
           information. Null on most rows, and omitted rather than em-dashed —
           a null chain is a collection on no chain yet, not a missing figure. */
        const sub = [row.symbol, row.chain].filter(Boolean).join(" \u00b7 ");
        /* Real value first; the seeded demo move only ever fills a null. */
        const change = row.change24hPct ?? demoChangePct(row.slug, demo);
        return (
          /* ⚠️ NO STAR, AND THE ROW IS ONE ELEMENT AGAIN. The star used to sit
             in a sibling span outside this button; the founder removed it
             ("Show the collection name only, no star") and the standard backs
             that — ../TokenRow.tsx, the live-tokens row, carries no star at
             all. With it gone the wrapper div had nothing left to hold, so the
             button is the row, exactly as TokenRow is.

             KNOWN CONSEQUENCE, FLAGGED NOT PAPERED OVER: this was the only
             writer of collectionFavoriteKey in the codebase, so the NFTs
             "Watchlist" chip can no longer be filled from anywhere. Its empty
             state below no longer tells the reader to star something. */
          <button
            key={row.id}
            type="button"
            onClick={() => router.push(collectionHref(row.slug))}
            aria-label={`Open ${row.name}`}
            className={cn(
              "group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors",
              "hover:bg-white/[0.05] focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            )}
          >
            <CollectionArt row={row} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate text-[13px] font-bold leading-none text-white">
                  {row.name}
                </span>
                {/* Verification badge, not a star — a real column, and a named
                    product feature (CLAUDE.md, "verification badges"). It is
                    the collection's own standing, so it stays on the name. */}
                {row.verified && (
                  <Check
                    size={11}
                    className="shrink-0 text-green-400"
                    aria-label="Verified"
                  />
                )}
              </span>
              {sub ? (
                <span className="truncate text-[11px] leading-none text-ink-400">
                  {sub}
                </span>
              ) : null}
            </span>

            {/* Metrics in the live-tokens grammar: a shrink-0 items-end
                tabular-nums stack with the headline figure at 13.5px
                extrabold.

                ⚠️ THE CURRENT LAYOUT IS THE 2026-10-11 ONE, STATED IN THE
                INNER COMMENT BELOW: floor prominent, the 24h move beside it,
                the item count GRAYED AND UNDERNEATH. An earlier 2026-10-09
                instruction — "the item count moves to the right side next to
                the floor price" — put the count in the muted suffix slot
                where "MC" sits on a token row. That instruction was
                SUPERSEDED on 2026-10-11 ("not after it") and must not be
                re-adopted by a later reader finding the older quote.

                The floor stays asterisked in the header above with the
                blockers-registry reason on hover: `floorUsd` is SYNTHESIZED
                (listings.ts seeds it — there is no Listing model), and that
                marker is the condition on which it is allowed to be the
                prominent figure at all. Never print it bare. */}
            <span className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
              {/* FLOOR IS THE PROMINENT FIGURE, with the 24h move beside it —
                  a price and its delta, the pairing this app uses
                  everywhere. The item count moved OFF this line and onto the
                  one below (founder 2026-10-11: "the grayed-out item count
                  below it, not after it"). */}
              <span className="flex items-baseline gap-1.5 leading-none">
                <span className="text-[13.5px] font-extrabold leading-none text-white">
                  {money(row.floorUsd, "USD")}
                </span>
                <span
                  className={cn(
                    "text-[12px] font-extrabold leading-none",
                    change == null
                      ? "text-ink-400"
                      : change >= 0
                        ? "text-green-400"
                        : "text-rose-400"
                  )}
                  title={
                    change == null
                      ? gapText.get("secondarySales") ??
                        gapText.get("floorUsd") ??
                        undefined
                      : "Sample 24h move — there is no floor history yet"
                  }
                >
                  {change == null
                    ? "\u2014"
                    : `${change > 0 ? "+" : ""}${change.toFixed(1)}%`}
                </span>
              </span>
              {/* The item count, grayed, BELOW the floor. */}
              <span className="text-[11px] font-bold leading-none text-ink-500">
                {fmtCount(row.items)} items
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
