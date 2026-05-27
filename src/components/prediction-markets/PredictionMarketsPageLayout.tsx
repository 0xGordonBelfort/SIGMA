"use client";

// PredictionMarketsPageLayout — top-level client component for the
// /prediction-markets page. Owns:
//
//   • Selected-market state. Defaults to the first market in the
//     feed; clicking another card swaps it.
//   • Middle-column rendering of the vertical parallax stack of cue
//     cards (SAME <LivePredictionCard /> used in the live-room
//     drawer — pixel-identical, gesture-overridden).
//   • Registration of the right-rail content via useRightRailOverride
//     so AppShell's default <RightSidebar /> is replaced with the
//     dynamic trade + stats rail while this page is mounted.
//
// On lg+ the standard AppShell layout already gives us:
//   [LeftSidebar 256px] [main flex-1 max-w-[640px]] [Right (override)]
//
// The middle column rendered HERE lives inside main. Right rail is
// portalled through the override context to AppShell's right slot.
//
// Mobile: AppShell's right slot is xl+ only, so on phones the right
// rail simply doesn't render. The middle column takes the full width
// of main with snap-scrolling parallax. A bottom-anchored sticky
// trade sheet lands in a follow-up slice.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Globe,
  LayoutGrid,
  Plus,
  Rows,
  Search,
  X,
} from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import {
  LivePredictionCard,
  type LivePredictionCardData,
} from "./LivePredictionCard";
import { PredictionPageRightRail } from "./PredictionPageRightRail";
import { SuggestMarketDrawer } from "./SuggestMarketDrawer";
import { ExpandedMarketModal } from "./ExpandedMarketModal";
import {
  DEMO_MARKETS_BY_COUNTRY,
  ElectionMapPanel,
  type MapCountryMarket,
} from "./ElectionMapPanel";
import { cn } from "@/lib/utils";

/** Build a full LivePredictionCardData from a MapCountryMarket so
 *  the geopolitics grid + right rail can render the same demo
 *  markets the world map's slide-out panel uses. The synthesized
 *  card carries:
 *    - heartCount from the demo data (so the bottom-right counter
 *      shows real engagement),
 *    - displayNumber / diamondReward left null so the resolvers in
 *      LivePredictionCard derive deterministic per-id values,
 *    - empty topTraders / recentActivity / chartSeries — the card
 *      gracefully degrades to its procedural sparkline + empty
 *      density blocks when these are missing.
 *  Drops away when the PredictionMarket model grows a `countryIso`
 *  column and we can fetch real markets per country from the server. */
function mapCountryMarketToCardData(
  m: MapCountryMarket
): LivePredictionCardData {
  const labels = m.outcomes.map((o) => o.label.toLowerCase());
  const looksBinary =
    m.outcomes.length === 2 &&
    labels.includes("yes") &&
    labels.includes("no");
  return {
    id: m.id,
    slug: m.slug,
    question: m.question,
    imageUrl: null,
    category: "GEOPOLITICS",
    displayNumber: null,
    diamondReward: m.diamondReward ?? null,
    heartCount: m.heartCount ?? 0,
    replyCount: 0,
    repostCount: 0,
    bookmarkCount: 0,
    shareCount: 0,
    marketType: looksBinary ? "BINARY" : "MULTI_OUTCOME",
    closesAt: m.closesAt,
    volumeUsdc: m.volumeUsdc,
    liquidityUsdc: null,
    outcomes: m.outcomes.map((o, i) => ({
      id: `${m.id}-out-${i}`,
      label: o.label,
      currentPrice: o.currentPrice,
      sportsTeamName: null,
      sportsTeamLogoUrl: null,
      sportsTeamColorHex: null,
    })),
    topTraders: [],
    recentActivity: [],
    chartSeries: m.outcomes.map((o, i) => ({
      outcomeId: `${m.id}-out-${i}`,
      label: o.label,
      order: i,
      points: [],
    })),
  };
}

/** Categories surfaced as filter tabs above the cue card stack.
 *  Each tab maps to a set of PredictionCategory enum values.
 *  Order tracks Polymarket's six anchor categories — no "All"
 *  catch-all (search composes with the tab for cross-category
 *  lookup), no Tech/Other folds (low-volume tags hide until they
 *  earn their own spot). */
const CATEGORY_TABS: Array<{
  id: string;
  label: string;
  /** Match if market.category ∈ these values. */
  categories: string[];
}> = [
  { id: "politics", label: "Politics", categories: ["POLITICS"] },
  { id: "crypto", label: "Crypto", categories: ["CRYPTO"] },
  { id: "finance", label: "Finance", categories: ["FINANCE"] },
  { id: "sports", label: "Sports", categories: ["SPORTS"] },
  { id: "ent", label: "Entertainment", categories: ["ENTERTAINMENT"] },
  { id: "geopolitics", label: "Geopolitics", categories: ["GEOPOLITICS"] },
];

export function PredictionMarketsPageLayout({
  markets,
}: {
  markets: LivePredictionCardData[];
}) {
  // Selected-market state. First card wins by default so users see
  // a real DETAIL right rail on page load, not the bare DEFAULT
  // state (which they'd reach by clicking "Clear" — useful but not
  // the intended landing experience).
  const [selectedId, setSelectedId] = useState<string | null>(
    markets[0]?.id ?? null
  );
  // Suggest market drawer — same component that ships in the old
  // feed, just re-mounted in this layout's chrome.
  const [suggestOpen, setSuggestOpen] = useState(false);
  // Category tab state. Filtering is client-side over the loaded
  // set — fine while the feed cap stays at 50. Once we add infinite
  // scroll / per-category endpoints, this becomes a server-driven
  // refetch keyed on the tab id.
  const [activeTab, setActiveTab] = useState<string>("politics");
  // Card layout — "banner" (current single-column tall cards) vs
  // "grid" (two-column compact tiles, ~6 visible above the fold).
  // Persisted in localStorage so the user's preference survives
  // refresh. Default to grid on first visit — denser overview
  // gets more markets in view, banner is the deep-browse mode.
  const [cardLayout, setCardLayout] = useState<"grid" | "banner">("grid");
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("pred-markets-layout");
    if (saved === "grid" || saved === "banner") setCardLayout(saved);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("pred-markets-layout", cardLayout);
  }, [cardLayout]);
  // Expanded-market modal state. Separate from the pinned-rail
  // selection so a user can pin one market AND have a different
  // one expanded on top, or vice versa. Resolved through the same
  // `markets` array — no need for a server fetch since the modal
  // reuses already-loaded card data.
  const [expandedMarketId, setExpandedMarketId] = useState<string | null>(
    null
  );
  const expandedMarket =
    expandedMarketId == null
      ? null
      : markets.find((m) => m.id === expandedMarketId) ?? null;

  // Free-text search over the loaded market set. Layered on TOP of
  // the category tab filter so the two compose: "Crypto + 'sol'"
  // returns only Crypto-tagged markets whose question contains
  // 'sol'. Same client-side rationale as activeTab — the feed cap
  // is small enough that filtering in memory beats round-tripping.
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Country picked from the world map (Geopolitics tab only). When
  // set, the cue-card grid below the map renders that country's
  // markets (synthesized from the ElectionMapPanel's demo data set)
  // and the right rail can pin any of those markets. Survives
  // cross-tab navigation; only the geopolitics-tab filter actually
  // consumes it.
  const [selectedCountry, setSelectedCountry] = useState<{
    code: string;
    name: string;
  } | null>(null);

  // Auto-select United States the FIRST time the user lands on the
  // Geopolitics tab, so the map + grid + right rail all have real
  // content out of the gate (instead of an empty default state).
  // Once fired, the ref stays true forever — if the user clears the
  // panel later, we respect their action and don't re-auto-select.
  // Also pin the first US market to the right rail so the third
  // column lands populated. We use `setSelectedId` indirectly via
  // the same code path the user would: pinning a country market.
  const autoSelectedGeopoliticsRef = useRef(false);
  useEffect(() => {
    if (
      activeTab === "geopolitics" &&
      !selectedCountry &&
      !autoSelectedGeopoliticsRef.current
    ) {
      autoSelectedGeopoliticsRef.current = true;
      setSelectedCountry({ code: "840", name: "United States" });
      const firstMarket = DEMO_MARKETS_BY_COUNTRY["840"]?.[0];
      if (firstMarket) {
        setSelectedId(firstMarket.id);
      }
    }
  }, [activeTab, selectedCountry]);

  // Synthesized cue-card list for the currently-selected geopolitics
  // country. Built from the same demo dataset the map's slide-out
  // panel reads from, so map cards + grid cards + right-rail pin
  // all share one source of truth. Empty array when no country has
  // been picked yet.
  const countryGridMarkets = useMemo<LivePredictionCardData[]>(() => {
    if (!selectedCountry) return [];
    const raw = DEMO_MARKETS_BY_COUNTRY[selectedCountry.code] ?? [];
    return raw.map(mapCountryMarketToCardData);
  }, [selectedCountry]);

  const filteredMarkets = useMemo(() => {
    // Geopolitics + a country picked: bypass the normal category
    // filter and surface the country's markets instead. Free-text
    // search still composes on top so users can narrow within the
    // country.
    if (activeTab === "geopolitics" && selectedCountry) {
      const q = searchQuery.trim().toLowerCase();
      return q
        ? countryGridMarkets.filter((m) =>
            m.question.toLowerCase().includes(q)
          )
        : countryGridMarkets;
    }
    let result = markets;
    const tab = CATEGORY_TABS.find((t) => t.id === activeTab);
    if (tab && tab.categories.length > 0) {
      const allow = new Set(tab.categories);
      result = result.filter((m) => allow.has(m.category));
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      result = result.filter((m) => m.question.toLowerCase().includes(q));
    }
    return result;
  }, [
    markets,
    activeTab,
    searchQuery,
    selectedCountry,
    countryGridMarkets,
  ]);

  // Lookup pool for the right rail — the synthesized country
  // markets need to be findable here too so a market click in the
  // map's slide-out panel can pin it to the rail.
  const selectedMarket =
    countryGridMarkets.find((m) => m.id === selectedId) ??
    filteredMarkets.find((m) => m.id === selectedId) ??
    markets.find((m) => m.id === selectedId) ??
    null;

  // Register the right-rail content with AppShell's override context.
  // Re-registers whenever selectedId or markets change so the rail
  // always reflects current state. Clears on unmount so navigating
  // away restores the default <RightSidebar />.
  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    setRightRail(
      <div
        // Mirror the standard RightSidebar's slot dimensions + position
        // so the override lands in the same place. AppShell renders
        // the right-rail slot above xl breakpoint only.
        className="hidden xl:flex shrink-0 w-[360px] sticky top-0 h-screen p-4 pl-2"
      >
        <PredictionPageRightRail
          selectedMarket={selectedMarket}
          onClearSelection={() => setSelectedId(null)}
          onExpand={(id) => setExpandedMarketId(id)}
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedMarket]);

  if (markets.length === 0) {
    return (
      <>
        <PageChrome
          onSuggest={() => setSuggestOpen(true)}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          cardLayout={cardLayout}
          onLayoutChange={setCardLayout}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
        <div className="py-20 text-center space-y-3">
          <p className="text-base font-bold text-white">No open markets yet</p>
          <p className="text-sm text-ink-300">
            Suggested markets appear here once an admin approves them.
          </p>
          <button
            type="button"
            onClick={() => setSuggestOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-bold bg-blue-500/15 border border-blue-400/40 text-blue-200 hover:bg-blue-500/25 transition"
          >
            <Plus size={13} />
            Suggest a market
          </button>
        </div>
        <SuggestMarketDrawer
          open={suggestOpen}
          onClose={() => setSuggestOpen(false)}
        />
      </>
    );
  }

  return (
    // Middle column — lives inside AppShell's <main> (max-w-[640px]).
    // Each card sits in its own vertically-stacked container so the
    // parallax scroll feels weighty without snapping. We DON'T use
    // snap-mandatory here (unlike the live-room drawer) because the
    // page is meant to be browsed top-to-bottom; the drawer is the
    // one-card-at-a-time surface.
    <>
      <PageChrome
        onSuggest={() => setSuggestOpen(true)}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        cardLayout={cardLayout}
        onLayoutChange={setCardLayout}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />
      {/* Interactive world map — renders above the cue-card grid
          on the Geopolitics tab only. Politics gets the unadorned
          card grid (the map's geographic framing didn't add value
          on US-centric election markets the Politics tab carries).
          Wiring:
            - onSelect(code, name): set selectedCountry → grid below
              repopulates with that country's markets, search clears.
            - onMarketPick(market): synthesize the cue-card data and
              pin it to the right rail.
            - pinnedMarketId: forwarded so the side panel can
              highlight whichever market is currently mirrored in the
              right rail. */}
      {activeTab === "geopolitics" && (
        <div className="pt-3">
          <ElectionMapPanel
            title="Geopolitical hotspots"
            selectedCountryCode={selectedCountry?.code ?? null}
            pinnedMarketId={selectedId}
            onSelect={(code, name) => {
              setSelectedCountry({ code, name });
              setSearchQuery("");
              setSelectedId(null);
            }}
            onClearSelection={() => {
              setSelectedCountry(null);
              setSelectedId(null);
            }}
            onMarketPick={(market) => {
              // Pin the picked market to the right rail. The
              // selectedMarket lookup pulls from countryGridMarkets,
              // which already contains a synthesized card for this
              // id (built from the same demo source) — so simply
              // setting the id wires the rail without us mounting a
              // second pool.
              setSelectedId(market.id);
            }}
          />
        </div>
      )}
      <div
        className={cn(
          "py-3",
          // Grid mode renders two columns at ~280px tall so ~6 tiles
          // are visible above the fold inside main's max-w-[640px].
          // Banner mode keeps the current single-column tall card
          // for deep-browse / pre-bet reading.
          cardLayout === "grid"
            ? "grid grid-cols-2 gap-3"
            : "space-y-3"
        )}
      >
      {filteredMarkets.length === 0 ? (
        <div className={cn(
          // Span both columns when empty so the message centers in
          // the grid container rather than collapsing into the left
          // column.
          cardLayout === "grid" && "col-span-2"
        )}>
          {activeTab === "geopolitics" && !selectedCountry ? (
            // Geopolitics-specific empty state — soft globe glyph,
            // welcome headline, and instruction line. Reads as a
            // deliberate landing surface rather than a "no results"
            // dead end.
            <div className="py-16 px-6 flex flex-col items-center text-center gap-3">
              <div className="relative h-16 w-16 rounded-full inline-flex items-center justify-center bg-blue-500/[0.06] border border-blue-400/15">
                <Globe
                  size={32}
                  strokeWidth={1.25}
                  className="text-blue-300/80"
                />
                {/* Subtle ambient bloom behind the icon. */}
                <span
                  aria-hidden
                  className="absolute inset-0 rounded-full"
                  style={{
                    boxShadow:
                      "0 0 32px -4px rgba(59, 130, 246, 0.22) inset",
                  }}
                />
              </div>
              <div className="space-y-1 max-w-[320px]">
                <h3 className="text-[15px] font-extrabold text-white">
                  Explore global markets
                </h3>
                <p className="text-[12px] text-ink-400 leading-snug">
                  Select a country on the map above to explore its
                  prediction markets.
                </p>
              </div>
            </div>
          ) : activeTab === "geopolitics" && selectedCountry ? (
            <div className="py-12 text-center text-sm text-ink-400">
              No markets in {selectedCountry.name} yet.
            </div>
          ) : (
            <div className="py-12 text-center text-sm text-ink-400">
              No markets in this category yet.
            </div>
          )}
        </div>
      ) : null}
      {filteredMarkets.map((m) => {
        const selected = m.id === selectedId;
        return (
          <button
            key={m.id}
            type="button"
            onClick={() => setSelectedId(m.id)}
            className={cn(
              // Three border states for clear interactive
              // feedback:
              //   • default: subtle `border-white/10` so every
              //     card has visible definition at rest (the
              //     prior transparent default made cards feel
              //     unframed). Polymarket-style micro-line.
              //   • hover: brightens to `border-white/30` + lifts
              //     -translate-y-0.5 + soft shadow — clear "this
              //     is interactive" cue.
              //   • selected: brightest at `border-white/45` so
              //     the active card stays the strongest visual
              //     emphasis. Same lift the hover state uses.
              // `active:scale-[0.99]` is the press-down ack on
              // click. All driven by 200ms transition-all so the
              // motion stays smooth, never jumpy.
              "w-full block rounded-2xl overflow-hidden transition-all duration-200",
              // Grid mode uses the new image-top CreatorTokenCard-style
              // compact card, which sizes to its own content (image +
              // metrics) — no fixed height. Banner keeps the full-bleed
              // card's fixed height.
              cardLayout === "grid" ? "" : "h-[440px]",
              "active:scale-[0.99]",
              selected
                ? "border border-white/45 -translate-y-0.5 shadow-[0_8px_28px_-10px_rgba(255,255,255,0.22)]"
                : "border border-white/10 hover:border-white/30 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(255,255,255,0.18)]"
            )}
          >
            {/* Same LivePredictionCard the drawer uses — no fork.
                The compact prop tells it to skip density + news so
                the half-width tile stays readable; everything else
                (chart, outcomes, modal hookup) works identically
                so a click on a grid tile fires the same selection
                handler the banner card would. */}
            <LivePredictionCard
              market={m}
              pinned={selected}
              compact={cardLayout === "grid"}
            />
          </button>
        );
      })}
      </div>
      <SuggestMarketDrawer
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
      />
      {expandedMarket && (
        <ExpandedMarketModal
          market={expandedMarket}
          onClose={() => setExpandedMarketId(null)}
        />
      )}
    </>
  );
}

/** Top chrome for the page — title + search + category tabs +
 *  layout toggle + suggest button. Sticks to the top of main as
 *  the user scrolls.
 *
 *  Background is FULLY opaque (`bg-black`) instead of the prior
 *  `bg-black/85` translucent treatment — the cards used to read as
 *  parallaxing under the chrome when scrolling, which the user
 *  flagged as messy. Solid bg + bottom hairline gives a clean
 *  "header sits on top, cards scroll cleanly below" separation. */
function PageChrome({
  onSuggest,
  activeTab,
  onTabChange,
  cardLayout,
  onLayoutChange,
  searchQuery,
  onSearchChange,
}: {
  onSuggest: () => void;
  activeTab: string;
  onTabChange: (id: string) => void;
  cardLayout: "grid" | "banner";
  onLayoutChange: (layout: "grid" | "banner") => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
}) {
  // The toggle flips between modes — icon reflects the mode the
  // click will move INTO (LayoutGrid icon when currently in banner;
  // Rows icon when currently in grid). Sits next to the suggest
  // button so the two top-right affordances read as a paired set.
  const nextLayout = cardLayout === "grid" ? "banner" : "grid";
  // Tab strip scroller — drives both the right-edge fade visibility
  // and the ChevronRight nudge button. We track scrollLeft + max
  // scroll so the affordance can hide when the user has hit the end
  // of the horizontal track (no more tabs to reveal).
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const [tabsAtEnd, setTabsAtEnd] = useState(false);
  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      // 2px slack so floating-point math doesn't leave the chevron
      // visible on an effectively-fully-scrolled element.
      setTabsAtEnd(max <= 0 || el.scrollLeft >= max - 2);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  function nudgeTabsRight() {
    const el = tabsScrollRef.current;
    if (!el) return;
    // ~140px ≈ one and a half pill widths — enough to bring the
    // next hidden tab into view without overshooting.
    el.scrollBy({ left: 140, behavior: "smooth" });
  }
  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-2 bg-black border-b border-ink-700/60">
      <div className="flex items-center justify-between mb-2">
        <h1 className="text-[15px] font-extrabold text-white tracking-tight">
          Sigma Predictions Markets
        </h1>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onLayoutChange(nextLayout)}
            aria-label={
              cardLayout === "grid"
                ? "Switch to banner layout"
                : "Switch to grid layout"
            }
            title={
              cardLayout === "grid"
                ? "Switch to banner layout"
                : "Switch to grid layout"
            }
            className="h-8 w-8 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
          >
            {cardLayout === "grid" ? (
              <Rows size={14} />
            ) : (
              <LayoutGrid size={14} />
            )}
          </button>
          <button
            type="button"
            onClick={onSuggest}
            aria-label="Suggest a new market"
            title="Suggest a new market"
            className="h-8 w-8 rounded-full inline-flex items-center justify-center bg-blue-500/15 border border-blue-400/40 text-blue-300 hover:bg-blue-500/25 transition"
          >
            <Plus size={14} />
          </button>
        </div>
      </div>
      {/* Search input — case-insensitive substring match over the
          loaded market questions. Composes with the category tab
          filter below. Pill input with a search icon and an inline
          clear button that only appears when there's something to
          clear. */}
      <div className="flex items-center gap-2 mb-2 px-2.5 py-1.5 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-blue-400/55 transition-colors">
        <Search size={13} className="text-ink-500 shrink-0" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search markets..."
          className="flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
          aria-label="Search markets"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="shrink-0 text-ink-500 hover:text-white transition"
          >
            <X size={12} />
          </button>
        )}
      </div>
      {/* Tab strip — smooth horizontal scroll with a right-edge
          fade gradient + clickable ChevronRight nudge button as
          the affordance that there's more off-screen. Fade + chevron
          auto-hide when scrolled to the end (no more tabs to reveal).
          Pinned-right wrapper sits ABOVE the scroll container so the
          gradient doesn't itself scroll with the tabs. */}
      <div className="relative">
        <div
          ref={tabsScrollRef}
          role="tablist"
          aria-label="Market categories"
          className="overflow-x-auto no-scrollbar scroll-smooth"
        >
          <div className="inline-flex items-center gap-1 pr-10">
            {CATEGORY_TABS.map((t) => {
              const selected = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onTabChange(t.id)}
                  className={cn(
                    "shrink-0 px-3 py-1 rounded-full text-[11px] font-bold transition whitespace-nowrap",
                    selected
                      ? "bg-white text-black"
                      : "text-ink-300 hover:bg-ink-800/60 hover:text-white"
                  )}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
        {/* Right-edge fade gradient — fades from black to transparent
            so partially-visible tabs read as "more content here"
            rather than hard-cut. Hidden once the user reaches the end. */}
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute top-0 right-0 h-full w-12 bg-gradient-to-l from-black to-transparent transition-opacity duration-200",
            tabsAtEnd ? "opacity-0" : "opacity-100"
          )}
        />
        {/* Chevron nudge — sits on top of the gradient. Click scrolls
            the tab row right by ~140px. Hidden when there's nothing
            left to reveal. */}
        <button
          type="button"
          onClick={nudgeTabsRight}
          aria-label="Scroll categories right"
          title="More categories"
          className={cn(
            "absolute top-1/2 -translate-y-1/2 right-0 h-6 w-6 rounded-full inline-flex items-center justify-center bg-ink-900/85 border border-white/15 text-white shadow-md hover:bg-ink-800 hover:border-white/30 transition-all",
            tabsAtEnd && "opacity-0 pointer-events-none"
          )}
        >
          <ChevronRight size={13} />
        </button>
      </div>
    </div>
  );
}
