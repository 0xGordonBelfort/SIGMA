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

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, TrendingUp, X } from "lucide-react";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import {
  DOCK_MIN_WIDTH_PX,
  useDockGridFourCol,
  useDockUx,
  useWideDesktop,
} from "@/components/dock/DockUxContext";
import {
  DockMarketSemiRedesign,
  isLocalOnlyMarket,
} from "@/components/dock/DockMarketSemiRedesign";
import {
  DockTakeoverFrame,
  TakeoverModalShell,
} from "@/components/dock/useDockOrModal";
import { TV2_DEMO_ADS } from "@/components/launchpad/tradeViewV2/TradeViewV2";
import { readQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { useEscrow } from "@/lib/escrow/useEscrow";
import { postEscrowMirror } from "@/lib/escrow/mirrorBet";
import type { CreateMarketPayload } from "./CreatePredictionComposer";
import {
  LivePredictionCard,
  type LivePredictionCardData,
} from "./LivePredictionCard";
import { PredictionPageRightRail } from "./PredictionPageRightRail";
import { CreatePredictionComposer } from "./CreatePredictionComposer";
import { ExpandedMarketModal } from "./ExpandedMarketModal";
import { MarketViewV2 } from "./MarketViewV2";
import { isPaperMarket } from "@/lib/predictions/marketMode";
import { PaperBadge, PaperExplainerLine } from "./PaperBadge";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { PredictionMarketCueCard } from "@/components/cuecards/PredictionMarketCueCard";
import { useGridFlip } from "@/components/cuecards/useGridFlip";
import {
  CUE_GRID_DOCK_OPEN_CLASS,
  CUE_GRID_5COL_CLASS,
} from "@/components/cuecards/PageChrome";
import { useCardEngagement } from "@/components/cuecards/useCardEngagement";
import { marketToCueVM } from "@/components/cuecards/adapters";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { EmptyMark } from "@/components/ui/EmptyList";

export function PredictionMarketsPageLayout({
  markets,
  thesis = false,
  autoSuggest = false,
  onSuggestConsumed,
  wide = false,
  autoOpenMarketId = null,
  onV2MarketChange,
}: {
  markets: LivePredictionCardData[];
  /** THESIS MARKETS (founder 2026-10-24): the same cards and flow, with
   *  the token-conviction framing — no suggest-a-market composer (a thesis
   *  market is posted from a token's trading view) and the empty state
   *  says so. Nothing else changes. */
  thesis?: boolean;
  /** When flipped true (e.g. by the universal "Create Prediction
   *  Market" item in the left-nav Create menu), auto-opens the
   *  suggest-market drawer once. The parent resets its trigger via
   *  `onSuggestConsumed` so a subsequent click re-opens it. */
  autoSuggest?: boolean;
  onSuggestConsumed?: () => void;
  /** Terminal-embed mode — set only when this layout is mounted inside
   *  the Sigma Terminal (which drops AppShell's max-w-[640px] reading
   *  cap). Round 7 (user): the embed DROPS the PageChrome block (the
   *  "Predictions" title + Paper-trading badge/explainer + search pill)
   *  entirely — the Terminal has its own header — and the grid caps at
   *  exactly 5 per row instead of auto-filling ~7 across the wide
   *  column. The standalone /prediction-markets page is unchanged. */
  wide?: boolean;
  /** Terminal-embed deep link (the /prediction-markets redirect forwards
   *  its ?market=<id> through the Terminal): open this market once on
   *  mount, exactly where a cue-card tap lands — the dock semi ticket on
   *  a dock-bearing viewport, the in-page MarketViewV2 below it. The
   *  standalone (!wide) mount keeps its own window.location ?market=
   *  read instead. */
  autoOpenMarketId?: string | null;
  /** Round 35/36 (Terminal embed): reports the in-page MarketViewV2
   *  takeover's OPEN MARKET (null when closed) so the parent can drop
   *  the dock column beside it + scope the Live Spaces drawer to it. */
  onV2MarketChange?: (market: LivePredictionCardData | null) => void;
}) {
  // The viewer's demo switch — the cue-card adapter's seeded counts and
  // stand-in identities follow it.
  const demo = useDemoMode();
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
  // Open the suggest drawer when the universal Create menu requests
  // it, then immediately tell the parent to lower its trigger so the
  // drawer can be re-opened later.
  useEffect(() => {
    if (!autoSuggest) return;
    // Thesis: there is no token-less composer — the hint below says where.
    if (thesis) setThesisHint(true);
    else setSuggestOpen(true);
    onSuggestConsumed?.();
  }, [autoSuggest, onSuggestConsumed, thesis]);
  const [thesisHint, setThesisHint] = useState(false);

  // ── Parimutuel create flow — wallet-signed create_market + persist. ──
  const router = useRouter();
  const escrow = useEscrow();
  const handleCreateMarket = useCallback(
    async (payload: CreateMarketPayload) => {
      // ── REFUSE BEFORE THE WALLET IS ASKED TO SIGN ──
      //
      // A non-price market creates on chain as Resolution::HOST, and
      // create_market sets `market.resolver = creator` — the creator would
      // decide their own payout. The mirror route refuses to record such a
      // market, and that refusal ALONE is not enough here: postEscrowMirror is
      // best-effort by design (the create is already paid, so a mirror failure
      // must not read as "nothing happened"). Signing first and being refused
      // second would leave the user having paid a create fee for a market that
      // never appears — a stranded funded market, which is strictly worse than
      // the hole being closed.
      //
      // So the check runs BEFORE createMarket, and it throws, which the
      // composer surfaces as an error without any wallet prompt or fee.
      if (payload.resolutionKind !== "PRICE_PYTH") {
        throw new Error(
          "Host-resolved markets can't be created on chain — the program would name you as the resolver of your own market. Use a price market for on-chain settlement, or suggest a social market, which runs on the platform ledger where its outcome can be challenged."
        );
      }

      const res = await escrow.createMarket({
        currency: payload.currency,
        resolution:
          payload.resolutionKind === "PRICE_PYTH" ? "PRICE_PYTH" : "HOST",
        feedId: payload.pythFeedId ?? new Uint8Array(32),
        comparator: payload.comparator ?? "GTE",
        thresholdE6: payload.thresholdUsd
          ? Math.round(payload.thresholdUsd * 1e6)
          : 0,
        durationSecs: payload.durationSeconds,
      });
      // Persist the off-chain row so the card mapper shows it. Best-effort by
      // design: the on-chain create is already signed and PAID, so a mirror
      // failure must not surface as "Could not create market" — that reads as
      // "nothing happened" and invites a second paid create. postEscrowMirror
      // retries transient failures, swallows the rest, and logs; the route is
      // idempotent, so the row can be re-mirrored later.
      await postEscrowMirror("/api/predictions/escrow/markets", {
        marketId: res.marketId,
        signature: res.signature,
        question: payload.question,
        imageUrl: payload.imageUrl ?? null,
        durationSeconds: payload.durationSeconds,
      });
      router.refresh();
      // Hand the confirmed signature back so the composer's success
      // state renders the REAL on-chain receipt (tx + explorer link).
      return { signature: res.signature };
    },
    [escrow, router]
  );
  // Card layout — "banner" (current single-column tall cards) vs
  // "grid" (two-column compact tiles, ~6 visible above the fold).
  // Persisted in localStorage so the user's preference survives
  // refresh. Default to grid on first visit — denser overview
  // gets more markets in view, banner is the deep-browse mode.
  const [cardLayout, setCardLayout] = useState<"grid" | "banner">("grid");
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem("pred-markets-layout");
    // MIGRATE ON READ. "banner" lost its toggle in the V3 direction (see
    // PageChrome), so a value written by an older build rehydrated the page
    // into banner mode — fixed 440px tiles, one card per row, no cue cards —
    // with no control anywhere to get back out. Only "grid" is honoured now;
    // the persist effect below rewrites the stored key on this same mount.
    setCardLayout(saved === "grid" ? saved : "grid");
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

  // Round 29 (ws2, user): clicking a market CUE CARD goes STRAIGHT to the
  // expanded TradeView V2 market page (MarketViewV2) — an in-page takeover
  // replacing this whole layout (back square / Esc return to the grid).
  // ExpandedMarketModal remains reachable from the right rail's Expand and
  // the non-binary tiles. FLAGGED: no URL deep-link OUT yet (the takeover
  // stays state-only) — but a deep-link IN is honored, see below.
  const [v2MarketId, setV2MarketId] = useState<string | null>(null);
  // Deep-link IN — off-page surfaces that reference ONE market (the dock's
  // Predictions module YES/NO) link /prediction-markets?market=<id>. Read
  // once on mount and land exactly where a cue-card tap lands: the market
  // selected in the rail AND its V2 market page open. Query read off
  // window.location (the streams/new precedent) rather than
  // useSearchParams so no Suspense boundary is required. Applied once so a
  // router.refresh() can't re-open the takeover after the user backs out.
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (wide || deepLinkApplied.current || typeof window === "undefined") return;
    const ref = new URLSearchParams(window.location.search).get("market");
    const id = ref
      ? markets.find((m) => m.id === ref || m.slug === ref)?.id
      : undefined;
    if (!id) return;
    deepLinkApplied.current = true;
    setSelectedId(id);
    setV2MarketId(id);
  }, [wide, markets]);
  const v2Market =
    v2MarketId == null
      ? null
      : markets.find((m) => m.id === v2MarketId) ?? null;
  const v2Active = v2Market != null;
  // Browser Back collapses the takeover instead of leaving the page
  // (audit 2026-08-10). Opening pushes ONE history marker (spreading the
  // router's own state so Next's internals survive the entry); popstate
  // closes the takeover; a UI close (back square / Esc) consumes the
  // marker — but only when it is still the CURRENT entry, so a close that
  // rides a real navigation can't cancel that navigation. The URL itself
  // stays put — deep-link OUT remains the flagged follow-up above.
  const v2PoppedRef = useRef(false);
  useEffect(() => {
    if (!v2Active) return;
    v2PoppedRef.current = false;
    window.history.pushState(
      { ...window.history.state, sigmaMarketTakeover: true },
      ""
    );
    const onPop = () => {
      v2PoppedRef.current = true;
      setV2MarketId(null);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      const state = window.history.state as {
        sigmaMarketTakeover?: boolean;
      } | null;
      if (!v2PoppedRef.current && state?.sigmaMarketTakeover) {
        window.history.back();
      }
    };
  }, [v2Active]);
  // Round 35/36 (Terminal embed): report the open V2 market up so the
  // Terminal can drop the dock column beside the full market page and
  // scope the Live Spaces drawer to it.
  useEffect(() => {
    onV2MarketChange?.(v2Market);
    return () => onV2MarketChange?.(null);
  }, [v2Market, onV2MarketChange]);

  // Round 35 (item 4, Terminal embed): the DOCK's semi-expanded market.
  // Set by a cue-card click (wide mode only); stays null until the first
  // click so the dock keeps its module stack on arrival. Clicking another
  // card swaps it; the ⤢ Expand inside lands on the full MarketViewV2.
  const [dockSemiId, setDockSemiId] = useState<string | null>(null);
  const {
    setDockOverride,
    setDockExtended: setDockExtendedUx,
    dockExtended,
    pageDock,
  } = useDockUx();
  const wideDesktop = useWideDesktop();
  // Round 42: the dock-open grid is 3-up below DOCK_GRID_4COL_MIN_PX and
  // 4-up at/above it. The visual step lives in CUE_GRID_DOCK_OPEN_CLASS's
  // own media query; this boolean exists only to keep `data-cols` honest
  // (CSS cannot write an attribute). Same treatment as the Creators /
  // Pre-Sales grids — the founder asked for the tiers on the cue card
  // grids plural, and this embed is one of them.
  const dockFourCol = useDockGridFourCol();
  // ── SUB-1200 (NO-DOCK) FALLBACK IS THE SAME SEMI TICKET, IN A MODAL ──
  // Founder 2026-08-24: the semi-expanded modal is THE prediction
  // experience on ALL desktop widths — never a switch to the full
  // MarketViewV2 just because the dock column has nowhere to render.
  // Below the dock breakpoint the ticket mounts in TakeoverModalShell
  // instead (the exact fallback useOpenTokenSemi ships for tokens: the
  // shell clamps to 90dvh / 560px and the semi's useDockFrameHeight
  // sizes it to fit — the "slightly narrower on a 13-inch" behavior).
  const [modalSemiId, setModalSemiId] = useState<string | null>(null);
  const modalSemiMarket =
    wide && modalSemiId
      ? markets.find((m) => m.id === modalSemiId) ?? null
      : null;
  /** Where a market opens RIGHT NOW: the dock column when the viewport
   *  can show one, the takeover modal below that. matchMedia is read
   *  SYNCHRONOUSLY: useWideDesktop() seeds false and settles in a
   *  post-mount effect, so trusting the hook here would route a wide
   *  screen's first-paint click/deep-link into the modal. */
  const openMarketSemi = useCallback(
    (id: string) => {
      const dockable =
        typeof window !== "undefined" &&
        window.matchMedia(`(min-width: ${DOCK_MIN_WIDTH_PX}px)`).matches;
      if (dockable) {
        setModalSemiId(null);
        setDockSemiId(id);
        setDockExtendedUx(true);
      } else {
        setDockSemiId(null);
        setModalSemiId(id);
      }
    },
    [setDockExtendedUx]
  );
  // Deep-link IN, Terminal-embed edition — the /prediction-markets →
  // /launchpad?tab=predictions redirect forwards ?market=<id> as the
  // autoOpenMarketId prop. Lands exactly where a cue-card tap lands.
  // Applied once per mount, same contract as the standalone
  // deepLinkApplied ref above.
  const autoOpenApplied = useRef(false);
  useEffect(() => {
    if (!wide || !autoOpenMarketId || autoOpenApplied.current) return;
    // By id OR slug: the `#<slug>` share form is forwarded as ?market=<slug>.
    const target = markets.find(
      (m) => m.id === autoOpenMarketId || m.slug === autoOpenMarketId
    );
    if (!target) return;
    autoOpenApplied.current = true;
    openMarketSemi(target.id);
  }, [wide, autoOpenMarketId, markets, openMarketSemi]);
  const dockSemiMarket =
    wide && dockSemiId
      ? markets.find((m) => m.id === dockSemiId) ?? null
      : null;
  useEffect(() => {
    if (!wide) return;
    if (!dockSemiMarket || v2Active) {
      setDockOverride(null);
      return;
    }
    setDockOverride(
      // Flipped live 2026-08-24: the redesigned prediction modal (the one
      // the founder locked on /dock-semi-preview) replaces the legacy
      // DockMarketSemiView here. Same full-bleed seamless frame recipe as
      // the preview and useOpenTokenSemi; keyed by market id so a card
      // swap remounts with fresh per-market state (the lockdown's
      // cross-subject-leak rule).
      <DockTakeoverFrame
        key={`market-${dockSemiMarket.id}`}
        label="Thesis market"
        bare
        seamless
        onClose={() => setDockSemiId(null)}
      >
        <DockMarketSemiRedesign
          market={dockSemiMarket}
          // The banner is an AD SLOT — demo markets rotate the demo
          // creatives, real markets keep the plain plate (TradeViewV2's
          // own TV2_DEMO_ADS discipline). The slug-prefix test also
          // matches real subjects (`sp-` live spaces, `t-` tokens, a real
          // market whose question slugs to `t-…`/`sp-…`), so the fixture
          // creatives follow the viewer's demo switch as well.
          ads={demo && isLocalOnlyMarket(dockSemiMarket) ? TV2_DEMO_ADS : []}
          onExpand={() => setV2MarketId(dockSemiMarket.id)}
          // ✕ hands the dock back to the module stack — without it the
          // override stayed for the rest of the tab visit.
          onClose={() => setDockSemiId(null)}
        />
      </DockTakeoverFrame>
    );
    return () => setDockOverride(null);
  }, [wide, dockSemiMarket, v2Active, setDockOverride]);

  // Free-text search over the loaded market set. Layered on TOP of
  // the category tab filter so the two compose: "Crypto + 'sol'"
  // returns only Crypto-tagged markets whose question contains
  // 'sol'. Same client-side rationale as activeTab — the feed cap
  // is small enough that filtering in memory beats round-tripping.
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Free-text search over the loaded market set (client-side; the feed
  // cap is small enough that filtering in memory beats round-tripping).
  const filteredMarkets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return markets;
    return markets.filter((m) => m.question.toLowerCase().includes(q));
  }, [markets, searchQuery]);

  // LOCKED cue-card VMs for the grid layout (banner mode keeps the full
  // LivePredictionCard). Non-binary rows map to null and keep the
  // existing compact tile so multi-outcome markets don't lose their UI.
  const cueVMById = useMemo(() => {
    const map = new Map<string, NonNullable<ReturnType<typeof marketToCueVM>>>();
    for (const m of markets) {
      const vm = marketToCueVM(m, demo);
      if (vm) map.set(m.id, vm);
    }
    return map;
  }, [markets, demo]);
  const cueBaselines = useMemo(
    () =>
      [...cueVMById.values()].map((v) => ({
        id: v.id,
        hearts: v.hearts,
        diamonds: v.diamonds,
      })),
    [cueVMById]
  );
  // ◆/♥ engagement for the cue tiles — DiamondRewards bus + the standard
  // 1h sigma:heart:<id> cooldown. TODO: also POST to the market
  // engagement endpoint so hearts persist server-side.
  const engagement = useCardEngagement(cueBaselines);
  // Round 23 — the Terminal embed is BINARY-ONLY: rows without a cue VM
  // (multi-outcome / malformed → the old LivePredictionCard fallback
  // tiles, whose nested OutcomeButtons caused the long-standing
  // hydration warning + whose compact tile carried a bonding-curve bar)
  // are excluded from the embed grid entirely. Standalone
  // /prediction-markets keeps the fallback tiles unchanged.
  const gridMarkets = useMemo(
    () =>
      wide ? filteredMarkets.filter((m) => cueVMById.has(m.id)) : filteredMarkets,
    [wide, filteredMarkets, cueVMById]
  );

  // Round 19 — conveyor FLIP on the market grid (insertions slide in,
  // survivors shift a slot). Keys = market ids, cue + fallback tiles.
  const registerFlip = useGridFlip(gridMarkets.map((m) => m.id));

  // Lookup pool for the right rail.
  const selectedMarket =
    filteredMarkets.find((m) => m.id === selectedId) ??
    markets.find((m) => m.id === selectedId) ??
    null;

  // Register the right-rail content with AppShell's override context.
  // Re-registers whenever selectedId or markets change so the rail
  // always reflects current state. Clears on unmount so navigating
  // away restores the default <RightSidebar />.
  const { setRightRail, railOpen } = useRightRailOverride();
  useEffect(() => {
    // Round 35 (item 4): the Terminal embed registers NO right rail — the
    // dock column replaces it. Standalone /prediction-markets keeps its
    // pinned rail unchanged.
    if (wide) return;
    setRightRail(
      <div
        // Mirror the standard RightSidebar's slot dimensions + position
        // so the override lands in the same place. AppShell renders
        // the right-rail slot above xl breakpoint only (round 29 ws3:
        // behind the slide toggle — hidden until slid out).
        className="flex shrink-0 w-[432px] sticky top-0 h-[calc(100vh-60px)] p-4 pl-2"
      >
        <PredictionPageRightRail
          selectedMarket={selectedMarket}
          // Round 29 (ws3): chat + news need a market even with nothing
          // pinned — fall back to the top market.
          fallbackMarket={markets[0] ?? null}
          onClearSelection={() => setSelectedId(null)}
          onExpand={(id) => setExpandedMarketId(id)}
          // Terminal embed (wide): the rail reads paper-free (round 18).
          hidePaper={wide}
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, selectedMarket, markets, wide]);

  if (markets.length === 0) {
    return (
      <>
        {!wide && (
          <PageChrome
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
          />
        )}
        <EmptyMark className="pt-20 lg:hidden" />
        <div className="py-20 text-center space-y-3 max-lg:pt-6" data-testid={thesis ? "thesis-empty" : undefined}>
          <p className="text-base font-bold text-white">
            {thesis ? "No thesis markets yet" : "No open markets yet"}
          </p>
          <p className="text-sm text-ink-300">
            {thesis
              ? "Yes / no conviction bets on a token's move — posted from a token's trading view. No settlement; the market is the position."
              : "Suggested markets appear here once an admin approves them."}
          </p>
          {thesis ? (
            <Link
              href="/launchpad?tab=dex"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-bold bg-green-500/15 border border-green-400/40 text-green-200 hover:bg-green-500/25 transition"
            >
              <Plus size={13} />
              Post one from a token
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setSuggestOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-bold bg-blue-500/15 border border-blue-400/40 text-blue-200 hover:bg-blue-500/25 transition"
            >
              <Plus size={13} />
              Suggest a market
            </button>
          )}
        </div>
        {!thesis && (
          <CreatePredictionComposer
            open={suggestOpen}
            onClose={() => setSuggestOpen(false)}
            onCreate={handleCreateMarket}
          />
        )}
      </>
    );
  }

  // Round 29 (ws2): the V2 market page takes over the whole layout when a
  // cue card is clicked. Placed after every hook (all hooks above run
  // unconditionally); back square / Esc pops back to the grid state.
  if (v2Market) {
    return (
      <MarketViewV2
        market={v2Market}
        onBack={() => setV2MarketId(null)}
        hidePaper={wide}
      />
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
      {/* Terminal embed (wide): NO PageChrome — the paper-trading search
          bar (title + Paper badge/explainer + search pill) is gone from
          the Terminal's Predictions tab per round-7 review. Standalone
          /prediction-markets keeps it. */}
      {!wide && (
        <PageChrome
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          // One page-level explainer when any paper (no-escrow AMM)
          // markets are in the list — per-card badges mark the rows.
          hasPaperMarkets={markets.some(isPaperMarket)}
        />
      )}
      {/* Card grid — the @container wrapper anchors the grid classes'
          @[...]px column tiers to this column's width. */}
      <div className="@container">
      <div
        data-testid="predictions-cue-grid"
        // Round 42: three tiers, not two — dock open + narrow = 3, dock
        // open + wide = 4, dock closed = 5. The 3/4 half is a media query
        // inside the class, so `dockFourCol` is here purely to mirror it
        // into this test hook.
        data-cols={
          cardLayout === "grid" && wide
            ? pageDock && dockExtended && wideDesktop
              ? dockFourCol
                ? "4"
                : "3"
              : "5"
            : undefined
        }
        className={cn(
          "py-3",
          // Grid mode: the standalone page keeps the LOCKED auto-fill cue
          // grid (it adapts to the max-w-[640px] column); the Terminal
          // embed caps at exactly 5 per row (round-7 review — auto-fill
          // flowed ~7 across the wide column) and narrows while the DOCK
          // column is open (round 35; was the r29 rail-driven drop) so
          // cards keep their size — round 42 makes that dock-open state
          // 3-up under 1850px and 4-up at or above it.
          cardLayout === "grid"
            ? wide
              ? pageDock && dockExtended && wideDesktop
                ? CUE_GRID_DOCK_OPEN_CLASS
                : CUE_GRID_5COL_CLASS
              : "grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-4 gap-y-[26px]"
            : "space-y-3"
        )}
      >
      {gridMarkets.length === 0 ? (
        <div className={cn(cardLayout === "grid" && "col-span-full")}>
          <div className="py-12 text-center text-sm text-ink-400">
            <EmptyMark className="mb-6 lg:hidden" />
            No markets match your search yet.
          </div>
        </div>
      ) : null}
      {gridMarkets.map((m) => {
        const selected = m.id === selectedId;
        // GRID mode renders the LOCKED PredictionMarketCueCard (V15
        // grammar). The wrapper is a div[role=button] (not <button>) so
        // the card's own interactive children (⋮ / ♥ / YES / NO) don't
        // nest buttons — the old nested-button hydration warning goes
        // away on this path. Click-to-select + the three border states
        // are preserved exactly. YES/NO route into the market's REAL
        // bet surface: select + open the ExpandedMarketModal.
        const cueVM = cardLayout === "grid" ? cueVMById.get(m.id) : undefined;
        if (cueVM) {
          // Round 29 (ws2): a body click keeps the rail selection AND lands
          // on the full V2 market page. Round 35 (item 4): in the Terminal
          // embed the click populates the DOCK's semi-expanded ticket
          // instead (extending the dock if retracted); the full V2 is the
          // semi-view's ⤢ Expand. Standalone keeps the direct V2 landing.
          const select = () => {
            setSelectedId(m.id);
            // Founder 2026-08-24: the semi ticket on EVERY desktop width —
            // openMarketSemi puts it in the dock column when one can
            // render, in the TakeoverModalShell below that. Never the
            // full MarketViewV2 (predictions are semi-only; the old
            // sub-1200 V2 fallback is gone). Standalone (!wide, the dev
            // preview mount) keeps its direct V2 landing.
            if (wide) {
              openMarketSemi(m.id);
            } else {
              setV2MarketId(m.id);
            }
          };
          return (
            <div
              key={m.id}
              ref={registerFlip(m.id)}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                // CueCardMenu portals its composer/DM/React-Studio modals
                // to <body>; their clicks bubble through the REACT tree to
                // this wrapper. Only select when the click actually landed
                // inside the tile's own DOM.
                if (!e.currentTarget.contains(e.target as Node)) return;
                select();
              }}
              onKeyDown={(e) => {
                // Only when the TILE itself is focused — not a nested
                // control (the card's YES/NO keep native Enter activation)
                // or a portaled modal (preventDefault here would swallow
                // Space/newlines typed into the composer).
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  select();
                }
              }}
              className={cn(
                // Round 8 (user): borderless like the token/presale cue
                // cards (locked grammar) — no resting border, no hover
                // border/shadow plate; the raise is the hover/selected cue.
                "w-full block rounded-2xl p-2 transition-all duration-200 cursor-pointer active:scale-[0.99] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/70",
                selected ? "-translate-y-0.5" : "hover:-translate-y-0.5"
              )}
            >
              <PredictionMarketCueCard
                vm={cueVM}
                hearts={engagement.heartsOf(cueVM.id, cueVM.hearts)}
                diamonds={engagement.diamondsOf(cueVM.id, cueVM.diamonds)}
                hearted={engagement.isHearted(cueVM.id)}
                onHeart={engagement.onHeart}
                onStar={engagement.onStar}
                onDemoProfile={engagement.onDemoProfile}
                onToast={engagement.showToast}
                hoverLift={false}
                onBet={(betSide) => {
                  // Founder 2026-08-24: a YES/NO tap opens the semi with
                  // THAT side already highlighted. The semi's side is the
                  // shared quickBuy store's mode (buy=YES / sell=NO) — the
                  // exact write its own band buttons perform — so seeding
                  // it here lights the band pair, the bolt and the ticket
                  // tabs at once; from there the user double-taps the ⚡
                  // bolt or opens the $ ticket to execute.
                  writeQuickBuy({
                    ...readQuickBuy(),
                    mode: betSide === "YES" ? "buy" : "sell",
                  });
                  select();
                }}
              />
            </div>
          );
        }
        return (
          // div[role=button] like the cue path above — the wrapped
          // LivePredictionCard renders REAL <button> children (YES/NO
          // OutcomeButtons on SPORTS cards, BetButtons in banner mode),
          // so a <button> wrapper nested buttons → the long-standing
          // hydration error + full client re-render.
          <div
            key={m.id}
            ref={registerFlip(m.id)}
            role="button"
            tabIndex={0}
            onClick={() => setSelectedId(m.id)}
            onKeyDown={(e) => {
              // Only when the TILE itself is focused — not the card's own
              // outcome buttons (their Enter/Space keep native activation
              // instead of being preventDefault-ed here).
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setSelectedId(m.id);
              }
            }}
            className={cn(
              // Round 8 (user): borderless like the rest of the locked
              // cue-card grammar — the old three-border-state plate
              // (rest white/10 · hover white/30 + shadow · selected
              // white/45) is gone; the -translate-y raise is the whole
              // hover/selected cue. `active:scale-[0.99]` stays as the
              // press-down ack.
              // cursor + focus ring: same grammar as the cue tile above
              // (a div wrapper carries neither natively, unlike <button>).
              "w-full block rounded-2xl overflow-hidden transition-all duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/70",
              // Grid mode uses the new image-top CreatorTokenCard-style
              // compact card, which sizes to its own content (image +
              // metrics) — no fixed height. Banner keeps the full-bleed
              // card's fixed height.
              cardLayout === "grid" ? "" : "h-[440px]",
              "active:scale-[0.99]",
              selected ? "-translate-y-0.5" : "hover:-translate-y-0.5"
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
              // Terminal embed (wide): no paper badges/copy (round 18).
              hidePaper={wide}
            />
          </div>
        );
      })}
      </div>
      </div>
      {!thesis && (
        <CreatePredictionComposer
          open={suggestOpen}
          onClose={() => setSuggestOpen(false)}
          onCreate={handleCreateMarket}
        />
      )}
      {thesis && thesisHint && (
        <div
          className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-xl border border-green-400/40 bg-ink-900/95 px-4 py-2.5 text-[12px] text-green-200 shadow-2xl backdrop-blur"
          role="status"
          data-testid="thesis-create-hint"
        >
          A thesis market is posted from a token&apos;s trading view — open any token on the DEX and use &ldquo;Post a thesis market&rdquo; under Recent callouts.
          <button type="button" onClick={() => setThesisHint(false)} className="ml-3 font-bold text-white">OK</button>
        </div>
      )}
      {expandedMarket && (
        <ExpandedMarketModal
          market={expandedMarket}
          onClose={() => setExpandedMarketId(null)}
          // Terminal embed (wide): the modal + its inline trade form
          // read paper-free (round 18) — incl. the "Paper trading —
          // practice market" explainer line.
          hidePaper={wide}
        />
      )}
      {/* Sub-1200 semi ticket — the SAME redesigned modal the dock
          mounts, in the token flow's TakeoverModalShell (founder
          2026-08-24: the semi is the experience on all desktop widths;
          the shell clamps to the viewport and the ticket scales inside). */}
      {modalSemiMarket && (
        <TakeoverModalShell
          icon={<TrendingUp size={14} />}
          title="Thesis market"
          ariaLabel="Thesis market ticket"
          onClose={() => setModalSemiId(null)}
        >
          <DockMarketSemiRedesign
            key={`modal-market-${modalSemiMarket.id}`}
            market={modalSemiMarket}
            // Same ad-slot rule as the dock mount: demo creatives on demo
            // markets for a demo-switch viewer only, plain plate otherwise.
            ads={demo && isLocalOnlyMarket(modalSemiMarket) ? TV2_DEMO_ADS : []}
            onClose={() => setModalSemiId(null)}
          />
        </TakeoverModalShell>
      )}
      {engagement.toastPortal}
    </>
  );
}

/** Top chrome — title + a clean search pill. Category tabs, the
 *  layout toggle, and the on-page create button were removed for the
 *  light/fast V3 direction; market creation now comes from the
 *  left-nav "+ Create" menu (autoSuggest). Sticks to the top of main. */
function PageChrome({
  searchQuery,
  onSearchChange,
  hasPaperMarkets = false,
}: {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  /** True when the list contains paper (no-escrow AMM) markets —
   *  shows the page-level paper-trading explainer under the title. */
  hasPaperMarkets?: boolean;
}) {
  return (
    // top-14 below lg: the opaque MobileTopBar (lg:hidden, fixed top-0,
    // h-14) sits above this chrome, so a top-0 sticky slides UNDER it on
    // scroll — the title vanishes and the top 14px of the search pill is
    // eaten. z-index can't fix that; the offset can.
    <div className="sticky top-14 lg:top-0 z-20 -mx-4 border-b border-ink-700/60 bg-ink-800 px-4 pb-3 pt-3">
      <div className="mb-2.5 flex items-center justify-between">
        <h1 className="text-[15px] font-extrabold tracking-tight text-white inline-flex items-center gap-2">
          Thesis Markets
          {hasPaperMarkets && <PaperBadge label="Paper trading" />}
        </h1>
      </div>
      {hasPaperMarkets && <PaperExplainerLine className="mb-2.5 -mt-1.5" />}
      {/* Search — clean Sigma pill */}
      <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-4 transition-colors focus-within:border-blue-400/55">
        <Search size={15} className="shrink-0 text-ink-500" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search markets"
          aria-label="Search markets"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-white placeholder:text-ink-500 focus:outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="shrink-0 text-ink-500 transition hover:text-white"
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
