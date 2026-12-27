"use client";

// Right-column content for the /prediction-markets page.
//
// Two modes:
//   • DEFAULT (no card selected) — platform-wide stats + top-traders
//     leaderboard above, 5-min crypto micro-predictions (SOL/BTC
//     toggle) below.
//   • DETAIL (a card is selected) — that market's chart, leaderboard,
//     and trade interface above; same crypto micro panel below.
//
// Slice 2B status:
//   - Trader leaderboard now reads from real API routes:
//       /api/prediction-markets/traders/top         (DEFAULT mode)
//       /api/prediction-markets/[slug]/traders      (DETAIL mode)
//   - Buy YES / Buy NO buttons now open <PredictionBuyForm /> INLINE
//     in the right rail (replacing the buttons until Cancel or
//     successful bet). No modal hop for the page surface.
//
// Still placeholder (lands in slices 2C–2F):
//   - Multi-line chart with snapshot history (placeholder SVG today)
//   - Crypto micro markets (Up/Down disabled until price-feed worker)
//   - News feed below trade (binary markets only)
//   - Activity overlay (PFP markers on chart at bet timestamps)

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_CREATOR_FEE_BPS,
  DEFAULT_PLATFORM_FEE_BPS,
} from "@/lib/parimutuel";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  Loader2,
  Maximize2,
  PictureInPicture2,
  Quote,
  Repeat2,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cn } from "@/lib/utils";
import { PhoneWords } from "@/components/ui/PhoneWords";
import {
  resolveDiamondReward,
  type LivePredictionCardData,
} from "./LivePredictionCard";
import {
  PredictionBuyForm,
  type BuyFormSuccessPayload,
} from "./PredictionBuyForm";
import { ParimutuelBetSheet } from "./ParimutuelBetSheet";
import { ParimutuelOddsStrip } from "./ParimutuelOdds";
import { MarketResolutionPanel } from "./MarketResolutionPanel";
import {
  ParimutuelClaimButton,
  ParimutuelResolveControl,
} from "./ParimutuelActions";
import { useEscrow } from "@/lib/escrow/useEscrow";
import { mirrorEscrowBet } from "@/lib/escrow/mirrorBet";
import {
  isPaperMarket,
  PAPER_PNL_NOTE,
} from "@/lib/predictions/marketMode";
import { PaperBadge, PaperExplainerLine } from "./PaperBadge";
import { PredictionPriceChart } from "./PredictionPriceChart";
import { CryptoMicroLiveChart } from "./CryptoMicroLiveChart";
import { MarketChatNewsPanel } from "./MarketChatNewsPanel";
import { MarketQuoteComposer } from "./MarketQuoteComposer";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { reactionSourceFromMarket } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";

export interface PredictionPageRightRailProps {
  /** Currently focused market — drives DETAIL mode. Null = DEFAULT mode. */
  selectedMarket: LivePredictionCardData | null;
  /** Round 29 (ws3): market whose chat/news renders in DEFAULT mode (no
   *  selection) — usually the top market, so the surface is never empty. */
  fallbackMarket?: LivePredictionCardData | null;
  /** Clear the selection (go back to DEFAULT mode). */
  onClearSelection: () => void;
  /** Click handler for the expand button in the pinned-detail
   *  header. The page layout owns the modal state; the rail just
   *  fires the request. */
  onExpand?: (marketId: string) => void;
  /** Round 18 (Terminal embed): suppress every paper-trading cue in
   *  the rail (Paper P&L chip/note, market paper badge/explainer, the
   *  trade form's paper copy). Default false — standalone unchanged. */
  hidePaper?: boolean;
}

export function PredictionPageRightRail({
  selectedMarket,
  fallbackMarket = null,
  onClearSelection,
  onExpand,
  hidePaper = false,
}: PredictionPageRightRailProps) {
  // Round 29 (ws3, user): the 5-minute crypto up/down (SOL/BTC) section is
  // GONE from both modes — the rail is live chat + news instead.
  //
  // DETAIL mode (a market is pinned): pinned detail plate + the chat/news
  // toggle filling the rest.
  // DEFAULT mode (no selection): top-traders surface + chat/news for the
  // top market (fallbackMarket), so the conversation surface is always
  // present.
  if (selectedMarket) {
    return (
      <div className="h-full w-full flex flex-col gap-3">
        {/* Section 1 — pinned market detail (sized to content). */}
        <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-800 backdrop-blur-sm overflow-hidden">
          <PinnedDetailSection
            market={selectedMarket}
            onClearSelection={onClearSelection}
            onExpand={onExpand}
            hidePaper={hidePaper}
          />
        </div>
        {/* Section 2 — chat / news toggle (fills remaining space). */}
        <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-800 backdrop-blur-sm overflow-hidden flex flex-col">
          <MarketChatNewsPanel market={selectedMarket} />
        </div>
      </div>
    );
  }
  return (
    <div className="h-full w-full flex flex-col gap-3">
      <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-ink-700 bg-ink-800 backdrop-blur-sm">
        <DefaultModeContent hidePaper={hidePaper} />
      </div>
      {fallbackMarket && (
        <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-800 backdrop-blur-sm overflow-hidden flex flex-col">
          <MarketChatNewsPanel market={fallbackMarket} />
        </div>
      )}
    </div>
  );
}

/* ── Trader data hooks ───────────────────────────────────────── */

export interface TraderRow {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  pnlUsdc: string;
  pnlPct: number;
  betCount: number;
  marketCount?: number;
}

interface UseTradersState {
  traders: TraderRow[];
  loading: boolean;
  error: string | null;
}

export function useTraders(url: string | null): UseTradersState {
  const [state, setState] = useState<UseTradersState>({
    traders: [],
    loading: true,
    error: null,
  });
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    (async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`Status ${res.status}`);
        const data = (await res.json()) as {
          ok?: boolean;
          traders?: TraderRow[];
        };
        if (cancelled) return;
        setState({
          traders: data.traders ?? [],
          loading: false,
          error: null,
        });
      } catch (err) {
        if (cancelled) return;
        setState({
          traders: [],
          loading: false,
          error: err instanceof Error ? err.message : "Fetch failed",
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);
  return state;
}

/* ── DEFAULT mode — platform-wide stats + leaderboard ─────────── */

function DefaultModeContent({ hidePaper = false }: { hidePaper?: boolean }) {
  const { traders, loading, error } = useTraders(
    "/api/prediction-markets/traders/top"
  );

  return (
    <div className="p-4 space-y-4">
      <header className="space-y-1">
        {/* "Paper P&L" chip — /traders/top filters its aggregation to
            markets WITHOUT an escrowAddress, so this list is the
            play-money AMM ledger only. (Escrow bets ARE mirrored into
            PredictionBet by /api/predictions/escrow/bets — the server
            filter, not this comment, is what keeps them out.) */}
        <h2 className="text-[16px] font-extrabold text-white leading-tight flex items-center gap-2">
          Today's top traders
          {!hidePaper && <PaperBadge label="Paper P&L" />}
        </h2>
        <p className="text-[11px] text-ink-400 leading-snug">
          Highest-volume contributors across every open market.
        </p>
        {!hidePaper && <PaperExplainerLine text={PAPER_PNL_NOTE} />}
      </header>

      <div className="space-y-1">
        {loading ? (
          <LeaderboardSkeleton />
        ) : traders.length === 0 ? (
          <p className="text-[12px] text-ink-400 px-2 py-3 text-center">
            {error
              ? "Couldn't load traders right now."
              : "No bets placed yet. Be the first."}
          </p>
        ) : (
          traders.slice(0, 5).map((t, i) => (
            <TraderRowComponent key={t.userId} rank={i + 1} trader={t} />
          ))
        )}
      </div>

      <Section title="Volume — last 24h" icon={<TrendingUp size={12} />}>
        <Stat label="All markets" value={`$${aggregate24h(traders)}`} />
        <Stat label="Active traders" value={`${traders.length}`} />
      </Section>

      <Section title="Most active" icon={<Users size={12} />}>
        <Stat
          label="Bets placed (all open)"
          value={`${traders.reduce((s, t) => s + t.betCount, 0)}`}
        />
      </Section>
    </div>
  );
}

/* ── SECTION 1 — Pinned market detail ─────────────────────────
 *
 * The "pinned market" surface at the top of the right rail when
 * a cue card is selected. Holds the market metadata header, big
 * lead percent, chart, and the inline trade (Buy YES / Buy NO →
 * inline buy form). Trader rosters, news, and activity moved
 * out into their own sections (chat panel below, density block
 * on the cue card itself) so this section reads as one focused
 * "trade this market" surface.
 *
 * Chart activity overlay is intentionally empty here in this
 * slice — the cue cards in the middle column already render
 * activity markers from the bundled recentActivity, and the
 * detail chart didn't need a second copy. Wiring real-time
 * detail-chart markers from the chat's bet feed lands in a
 * follow-up.
 */
function PinnedDetailSection({
  market,
  onClearSelection,
  onExpand,
  hidePaper = false,
}: {
  market: LivePredictionCardData;
  onClearSelection: () => void;
  onExpand?: (marketId: string) => void;
  hidePaper?: boolean;
}) {
  // Local overrides so the displayed prices refresh from the bet
  // route's response without a refetch. Reset when the market id
  // changes (parent swapped the selected card).
  const [localOutcomes, setLocalOutcomes] = useState(market.outcomes);
  useEffect(() => {
    setLocalOutcomes(market.outcomes);
  }, [market.id, market.outcomes]);

  const [yes, no] = localOutcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);
  // Progress toward $69K graduation — the market's REAL volume, the exact
  // expression ExpandedMarketModal's BondingCurveBar uses. It used to be
  // seededBondingPct(), a deterministic ~22–97% MOCK (CreatorTokenCard.tsx),
  // so the rail and the modal opened from this same rail disagreed on screen
  // for every market.
  const bondingPct = Math.min(
    100,
    ((Number(market.volumeUsdc) || 0) / 69_000) * 100
  );

  // Consolidated actions menu — replaces the three separate
  // header buttons (Expand, Repost, Clear) with a single
  // ChevronDown dropdown trigger. Menu items: Expand, Repost,
  // Quote post, Clear pin. The MarketQuoteComposer modal still
  // overlays the rail when the user picks Quote post; it's
  // portalled to document.body via createPortal.
  const [reposted, setReposted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  // Clip Studio in reaction mode over the pinned market (actions
  // menu → React). State-held so the source stays referentially
  // stable while the studio is open.
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );
  const [flash, setFlash] = useState<string | null>(null);
  const menuRootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointer(e: PointerEvent) {
      if (!menuRootRef.current) return;
      if (!menuRootRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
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

  function flashFor(msg: string) {
    setFlash(msg);
    window.setTimeout(() => setFlash(null), 1600);
  }
  function handleExpand() {
    setMenuOpen(false);
    onExpand?.(market.id);
  }
  function handleDirectRepost() {
    setMenuOpen(false);
    setReposted((r) => !r);
    flashFor(reposted ? "Unreposted" : "Reposted to feed");
  }
  function handleQuotePost() {
    setMenuOpen(false);
    setQuoteOpen(true);
  }
  function handleReact() {
    setMenuOpen(false);
    setReactSource(reactionSourceFromMarket(market));
  }
  function handleQuoteSubmit(caption: string) {
    setReposted(true);
    flashFor(caption ? "Quote posted to feed" : "Reposted to feed");
  }
  function handleClear() {
    setMenuOpen(false);
    onClearSelection();
  }

  // Diamond rewards — when no backend override is set,
  // resolveDiamondReward derives a deterministic per-market example
  // value, with the viewer's demo switch on only (0, chip hidden, off).
  // Admin panel writes populate market.diamondReward and override the
  // example value.
  const demo = useDemoMode();
  const diamondReward = resolveDiamondReward(
    market.id,
    demo,
    market.diamondReward
  );
  // displayNumber + heartCount moved to the chat-panel footer
  // below — see MarketChatNewsPanel for the bottom chips.

  return (
    <div className="p-4 space-y-3 relative">
      {flash && (
        <div className="absolute top-2 right-3 z-50 px-2.5 py-1 rounded-full bg-black/85 border border-white/20 text-[10px] uppercase font-extrabold tracking-wider text-white">
          {flash}
        </div>
      )}
      <header className="space-y-2.5">
        {/* Top row — left cluster: category + LIVE pulse.
            Right cluster: market identifier (#1234), diamond
            reward chip, then action buttons. The number and
            reward sit adjacent in the top-right corner so users
            see the market's identity + earn-rate at a glance. */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="text-[10px] uppercase font-bold tracking-widest text-ink-300">
              {formatCategory(market.category)}
            </span>
            <DetailLivePulseDot closesAt={market.closesAt} />
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {/* Heart counter + #marketNumber chip moved out of
                this top cluster — they now sit at the bottom of
                the chat panel below so they group visually with
                the chat for that market. Top stays focused on
                the diamond reward chip + actions menu. */}
            {/* Diamond reward chip — sits next to the market
                identifier, so users see the reward incentive at a
                glance. Hidden when no reward is configured (0 with
                the demo switch off) — a '◆ 0' chip would advertise
                nothing, the cue card's rule. Dark backdrop + blur
                match the cue card's chip styling so the chip family
                is cohesive across surfaces. */}
            {diamondReward > 0 && (
              <span
                className="inline-flex items-center gap-1 px-1.5 h-6 rounded-full border border-green-400/45 bg-black/60 backdrop-blur-md text-green-300 tabular-nums"
                style={{
                  textShadow: "0 0 4px rgba(74, 222, 128, 0.55)",
                }}
                title={`Earn ${diamondReward} diamonds for betting on this market`}
                aria-label={`Diamond rewards: ${diamondReward}`}
              >
                <DiamondGlyph size={10} className="text-green-300 shrink-0" />
                <span className="text-[10px] font-extrabold leading-none">
                  {diamondReward}
                </span>
              </span>
            )}
            {/* Consolidated actions dropdown — single trigger
                replaces the prior Expand / Repost / Clear button
                cluster. The chevron rotates 180° when the menu is
                open as a visual affordance. */}
            <div ref={menuRootRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="Pinned market actions"
                title="Actions"
                className={cn(
                  "h-7 w-7 rounded-full inline-flex items-center justify-center border transition-all duration-150 active:scale-[0.92]",
                  menuOpen
                    ? "bg-white/10 border-white/30 text-white"
                    : "bg-white/5 border-white/15 text-ink-200 hover:bg-white/10 hover:border-white/30 hover:text-white"
                )}
              >
                <ChevronDown
                  size={14}
                  className={cn(
                    "transition-transform duration-200",
                    menuOpen && "rotate-180"
                  )}
                />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Pinned market actions"
                  className="absolute z-50 top-full right-0 mt-1.5 w-48 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 animate-sigma-pop-in"
                >
                  {onExpand && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleExpand}
                      className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                    >
                      <Maximize2 size={14} />
                      Expand
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleDirectRepost}
                    className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                  >
                    <Repeat2 size={14} />
                    {reposted ? "Undo repost" : "Repost"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleQuotePost}
                    className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                  >
                    <Quote size={14} />
                    Quote Post
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleReact}
                    className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                  >
                    <PictureInPicture2 size={14} />
                    React
                  </button>
                  <div className="my-1 border-t border-ink-700/60" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleClear}
                    className="w-full text-left px-3 py-2 text-sm text-white hover:bg-red-500/10 inline-flex items-center gap-2"
                  >
                    <X size={14} />
                    Clear pin
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        <h2 className="text-[15px] font-extrabold text-white leading-snug">
          {market.question}
        </h2>
        <BigLeadDisplay
          yesPct={yesPct}
          noPct={noPct}
          yesLabel={outcomeDisplayLabel(yes?.label, "YES")}
          noLabel={outcomeDisplayLabel(no?.label, "NO")}
        />
        <div className="flex items-center gap-1.5 text-[11px] text-ink-400 tabular-nums">
          {/* Paper chip beside the header's $ volume — one badge +
              one explainer line for the whole detail surface; the
              inline trade form below carries its own stake-level
              labeling. Escrow markets render clean (real money). */}
          {!hidePaper && isPaperMarket(market) && <PaperBadge />}
          <span>{formatUsdc(market.volumeUsdc)} volume</span>
        </div>
        {!hidePaper && isPaperMarket(market) && <PaperExplainerLine />}
      </header>

      {/* Bonding curve → $69K graduation, directly above the chart
          (mirrors the Creator Tokens right rail). */}
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
          Bonding curve
        </span>
        <div className="h-1.5 flex-1 rounded-full bg-ink-800 overflow-hidden border border-ink-700/70">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${bondingPct}%`,
              background:
                "linear-gradient(90deg, rgba(34,197,94,0.9), rgba(134,239,172,0.7))",
              boxShadow: "0 0 6px rgba(74,222,128,0.45)",
            }}
          />
        </div>
        <span
          className="shrink-0 text-[10px] font-extrabold tabular-nums text-green-300"
          style={{ textShadow: "0 0 5px rgba(74,222,128,0.55)" }}
        >
          {bondingPct >= 100 ? "100%" : `${Math.round(bondingPct)}%`}
        </span>
      </div>

      <PredictionPriceChart
        slug={market.slug}
        fallbackOutcomes={localOutcomes}
        activity={[]}
      />

      <InlineTrade
        marketId={market.id}
        market={market}
        hidePaper={hidePaper}
        outcomes={localOutcomes}
        onSuccess={(result) => {
          setLocalOutcomes(
            localOutcomes.map((o) => {
              const updated = result.market.outcomes.find(
                (u) => u.id === o.id
              );
              return updated
                ? {
                    id: updated.id,
                    label: updated.label,
                    currentPrice: updated.currentPrice,
                  }
                : o;
            })
          );
        }}
      />

      {/* Quote composer — portalled modal at z-[160] so it
          overlays the rail itself when the user picks Quote
          post from the repost dropdown. Same composer the
          expanded modal uses, so users get the same compose
          experience without having to expand the market first. */}
      <MarketQuoteComposer
        open={quoteOpen}
        onClose={() => setQuoteOpen(false)}
        market={market}
        onSubmit={handleQuoteSubmit}
      />

      {/* Clip Studio in reaction mode — opened from the actions
          menu's React item. Lazy: nothing mounts until the first
          open. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </div>
  );
}


/* ── SECTION 2 — Chat / News dual-mode panel ──────────────────
 *
 * Thin wrapper that delegates to the shared MarketChatNewsPanel.
 * The full chat implementation (PFP avatars, @-mentions, likes,
 * reposts, threaded replies, Send-icon compose) lives in
 * MarketChatNewsPanel so the modal can render the same surface
 * without a copy-fork. */

/* ── Inline trade — Buy YES / Buy NO buttons swap for the form ─ */

/** The parimutuel escrow bet CEREMONY, extracted whole (2026-08-24) so
 *  the dock semi modal's bet ticket can reuse it byte-for-byte: on-chain
 *  placeBet, then the DB mirror. mirrorEscrowBet retries transient
 *  failures and otherwise throws a "bet IS placed, don't re-submit"
 *  error the caller surfaces (never a silent divergence). Returns the
 *  confirmed signature for the success receipt. */
export function useParimutuelPlaceBet(market?: LivePredictionCardData | null) {
  const escrow = useEscrow();
  return useCallback(
    async (intent: {
      side: "YES" | "NO";
      currency: "SOL" | "USDC";
      stakeRaw: string;
    }) => {
      const escrowAddress = market?.escrowAddress;
      if (!escrowAddress) throw new Error("This market isn't on-chain yet.");
      const res = await escrow.placeBet({
        marketPda: escrowAddress,
        side: intent.side,
        amount: BigInt(intent.stakeRaw),
        currency: intent.currency,
      });
      await mirrorEscrowBet({
        escrowAddress,
        side: intent.side,
        stakeRaw: intent.stakeRaw,
        signature: res.signature,
        userWallet: escrow.walletAddress,
      });
      return { signature: res.signature };
    },
    [market?.escrowAddress, escrow]
  );
}

export function InlineTrade({
  marketId,
  outcomes,
  onSuccess,
  market,
  hidePaper = false,
}: {
  marketId: string;
  outcomes: LivePredictionCardData["outcomes"];
  onSuccess: (result: BuyFormSuccessPayload) => void;
  /** Full market — when present and `engine === "PARIMUTUEL"`, Buy YES/NO
   *  route to the wallet-signed ParimutuelBetSheet instead of the AMM form. */
  market?: LivePredictionCardData;
  /** Round 18 (Terminal embed): suppress the AMM form's paper cues. */
  hidePaper?: boolean;
}) {
  const [activeOutcomeId, setActiveOutcomeId] = useState<string | null>(null);
  const activeOutcome = activeOutcomeId
    ? outcomes.find((o) => o.id === activeOutcomeId) ?? null
    : null;

  const [successBanner, setSuccessBanner] = useState<{
    side: string;
    stake: number;
  } | null>(null);

  // ── Parimutuel (V3) branch ──
  const isParimutuel = market?.engine === "PARIMUTUEL";
  // Named constants, not re-typed literals. The identical `?? 400` + `?? 100`
  // lived here and in LivePredictionCard, and ParimutuelBetSheet typed their
  // sum as 500 — three copies of the parimutuel defaults sharing no source.
  // PREDICTION-MARKET schedule; nothing to do with launchpad swap fees.
  const pmFeeBps =
    (market?.platformFeeBps ?? DEFAULT_PLATFORM_FEE_BPS) +
    (market?.creatorFeeBps ?? DEFAULT_CREATOR_FEE_BPS);
  const pmResolved = isParimutuel && (!!market?.winningSide || !!market?.voided);
  const [pmSide, setPmSide] = useState<"YES" | "NO" | null>(null);

  const handlePlaceBet = useParimutuelPlaceBet(market);

  if (isParimutuel && market) {
    return (
      <div className="space-y-2.5">
        <ParimutuelOddsStrip
          currency={market.currency ?? "SOL"}
          poolYesRaw={market.poolYesRaw}
          poolNoRaw={market.poolNoRaw}
          totalFeeBps={pmFeeBps}
          winningSide={market.winningSide}
          voided={market.voided ?? false}
        />
        {/* How this market settles: the source, the proposed call and its
            evidence, the challenge countdown, and the Challenge action.
            Mounted here rather than in a new slot — this is where the old
            host "declare the winner" control lived, and it is what replaces
            it. */}
        {market.slug ? <MarketResolutionPanel slug={market.slug} /> : null}
        {!pmResolved && market.escrowAddress && (
          <ParimutuelResolveControl
            escrowAddress={market.escrowAddress}
            currency={market.currency ?? "SOL"}
          />
        )}
        {!pmResolved && (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPmSide("YES")}
              className="h-11 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/45 hover:border-emerald-400/70 text-emerald-200 hover:text-emerald-100 text-[13px] font-extrabold uppercase tracking-wider transition-all duration-150 hover:-translate-y-px active:scale-[0.97]"
            >
              Bet YES
            </button>
            <button
              type="button"
              onClick={() => setPmSide("NO")}
              className="h-11 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/45 hover:border-rose-400/70 text-rose-200 hover:text-rose-100 text-[13px] font-extrabold uppercase tracking-wider transition-all duration-150 hover:-translate-y-px active:scale-[0.97]"
            >
              Bet NO
            </button>
          </div>
        )}
        {pmResolved && market.escrowAddress && (
          <ParimutuelClaimButton
            escrowAddress={market.escrowAddress}
            currency={market.currency ?? "SOL"}
            winningSide={market.winningSide}
            voided={market.voided ?? false}
            poolYesRaw={market.poolYesRaw}
            poolNoRaw={market.poolNoRaw}
            totalFeeBps={pmFeeBps}
          />
        )}
        <ParimutuelBetSheet
          open={pmSide !== null}
          onClose={() => setPmSide(null)}
          marketId={marketId}
          question={market.question}
          side={pmSide ?? "YES"}
          currency={market.currency ?? "SOL"}
          poolYesRaw={market.poolYesRaw}
          poolNoRaw={market.poolNoRaw}
          totalFeeBps={pmFeeBps}
          onPlaced={handlePlaceBet}
        />
      </div>
    );
  }

  // Form open — render it in place of the buttons until cancel
  // or success.
  if (activeOutcome) {
    return (
      <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3 space-y-3">
        <div className="flex items-center justify-between">
          {/* This branch is the AMM (paper-ledger) form — escrow
              markets returned above via the parimutuel branch, so
              everything that reaches here is paper by construction.
              The form body carries the badge at the stake input +
              the explainer line. */}
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-ink-300 inline-flex items-center gap-1.5">
            Place bet
            {!hidePaper && <PaperBadge />}
          </span>
          <button
            type="button"
            onClick={() => setActiveOutcomeId(null)}
            className="inline-flex items-center gap-1 text-[11px] text-ink-400 hover:text-white transition"
          >
            <ChevronLeft size={11} />
            Cancel
          </button>
        </div>
        <PredictionBuyForm
          marketId={marketId}
          outcome={activeOutcome}
          thesis={!!market?.thesis}
          compact
          hidePaper={hidePaper}
          onSuccess={(result) => {
            onSuccess(result);
            setSuccessBanner({
              side: activeOutcome.label,
              stake: result.stakeUsdc,
            });
            setActiveOutcomeId(null);
            setTimeout(() => setSuccessBanner(null), 2400);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Resolution + challenge, on the PAPER branch too.
          
          This was missed on the first pass: the panel was mounted only in the
          parimutuel branch above, so paper markets — which are exactly the
          ones classified DISPUTE_ONLY, where the window and arbitration are
          the ONLY protection because no trustless feed decides them — had no
          way to see the proposed outcome or challenge it. The surface that
          needs the dispute UI most was the one without it. */}
      {market?.slug ? <MarketResolutionPanel slug={market.slug} className="mb-2.5" /> : null}

      {/* Polymarket-style outline plates with refined micro-
          interactions — hover lifts + brightens + shadows, active
          press scales down for tactile feedback. One button PER
          outcome, labeled with the real outcome name: binary markets
          render the classic Buy YES / Buy NO pair unchanged, while
          SPORTS (team names) and MULTI_OUTCOME (N candidates) get
          every outcome reachable under its own label instead of a
          mislabeled positional YES/NO pair. */}
      <div className="grid grid-cols-2 gap-2">
        {outcomes.map((o, i) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setActiveOutcomeId(o.id)}
            className={cn(
              "h-11 rounded-xl px-2 truncate border text-[13px] font-extrabold uppercase tracking-wider transition-all duration-150 hover:-translate-y-px hover:shadow-lg active:scale-[0.97]",
              i % 2 === 0
                ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 hover:border-emerald-400/70 text-emerald-200 hover:text-emerald-100"
                : "bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/45 hover:border-rose-400/70 text-rose-200 hover:text-rose-100"
            )}
            title={`Buy ${o.label}`}
          >
            Buy {outcomeDisplayLabel(o.label, i % 2 === 0 ? "YES" : "NO")}
          </button>
        ))}
      </div>
      {successBanner && (
        <div className="rounded-lg border border-blue-400/45 bg-blue-500/12 px-2.5 py-1.5 text-[11px] text-blue-200 text-center font-bold">
          {/* Fills from this branch come from the paper AMM ledger — say so
              on EVERY surface. This is the confirmation the user reads after
              committing; the Terminal embed used to claim "Bet placed" for a
              fill that moved no money. hidePaper still drops the chip above. */}
          <PhoneWords desk="Paper bet placed" phone="Bet placed" /> — $
          {successBanner.stake.toLocaleString()} on {successBanner.side}
        </div>
      )}
    </div>
  );
}

/* ── Crypto micro panel (SOL/BTC toggle) ──────────────────────── */

function CryptoMicroPanel() {
  const [asset, setAsset] = useState<"SOL" | "BTC">("SOL");
  // The live dot, countdown, prices and random-walk chart below are demo
  // dressing: the viewer's demo switch only.
  const demo = useDemoMode();
  return (
    <div className="p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[12px] uppercase font-extrabold tracking-wider text-white/85">
          5-min crypto
        </h3>
        <div
          role="radiogroup"
          aria-label="Crypto asset"
          className="inline-flex p-0.5 rounded-lg bg-ink-950 border border-ink-700"
        >
          {(["SOL", "BTC"] as const).map((a) => {
            const selected = asset === a;
            return (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setAsset(a)}
                className={cn(
                  "px-2.5 py-1 rounded text-[10px] font-extrabold uppercase tracking-wider transition",
                  selected ? "bg-white text-black" : "text-ink-300 hover:text-white"
                )}
              >
                {a}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider font-bold text-ink-300">
            {asset === "SOL" ? "Will SOL be UP in 5m?" : "Will BTC be UP in 5m?"}
          </span>
          {/* The pulsing "live" dot + countdown are demo dressing —
              no price feed exists yet. Real path: honest "Coming
              soon" chip instead of a fake live signal. */}
          {demo ? (
            <span className="text-[10px] text-ink-400 tabular-nums inline-flex items-center gap-1">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
              </span>
              closes 4:08
            </span>
          ) : (
            // Same chip grammar as the portfolio's "Preview data"
            // DemoChip (PortfolioPanels.tsx).
            <span className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">
              Coming soon
            </span>
          )}
        </div>
        {/* Hardcoded price/pct + the client-side random-walk chart are
            DEMO-ONLY — they styled fabricated numbers as a live feed.
            Hidden on the real path until the Pyth/Coinbase price-feed
            worker lands (the disabled Up/Down buttons below stay). */}
        {demo && (
          <>
            <div className="flex items-baseline gap-2">
              <span
                className="text-2xl font-extrabold text-white tabular-nums leading-none"
                style={{
                  // Amber glow matches the orange CryptoMicroLiveChart
                  // stroke below — keeps the price + chart visually
                  // bonded as one unit instead of fighting on green.
                  textShadow: "0 0 14px rgba(251, 146, 60, 0.45)",
                }}
              >
                {asset === "SOL" ? "$189.40" : "$73,438"}
              </span>
              <span className="text-[11px] text-amber-300 font-bold tabular-nums">
                +0.4%
              </span>
            </div>
            {/* Real-time animated green-glow chart. Client-side random
                walk drives the visual until the Pyth/Coinbase feed
                worker lands. */}
            <div className="-mx-1">
              <CryptoMicroLiveChart asset={asset} />
            </div>
          </>
        )}
        {/* Polymarket-style Up/Down. Soft tinted fills + 1px border
            in place of the saturated -700 solid blocks the earlier
            slice shipped (which read as Christmas red/green and
            fought the rest of the rail's dark chrome). Disabled
            state shown via reduced opacity + cursor-not-allowed so
            the buttons stay visually consistent once the price-
            feed worker lands and they go live. */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled
            className="h-9 rounded-lg border border-emerald-400/45 bg-emerald-500/12 text-emerald-200 text-[12px] font-extrabold uppercase tracking-wider opacity-70 cursor-not-allowed"
            title="Crypto micro markets — coming soon"
          >
            Up
          </button>
          <button
            type="button"
            disabled
            className="h-9 rounded-lg border border-rose-400/45 bg-rose-500/12 text-rose-200 text-[12px] font-extrabold uppercase tracking-wider opacity-70 cursor-not-allowed"
            title="Crypto micro markets — coming soon"
          >
            Down
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Shared building blocks ───────────────────────────────────── */

export function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <h3 className="inline-flex items-center gap-1.5 text-[10px] uppercase font-extrabold tracking-wider text-white/85">
        {icon}
        {title}
      </h3>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function Stat({
  label,
  value,
  delta,
}: {
  label: string;
  value: string;
  delta?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-[12px]">
      <span className="text-ink-400">{label}</span>
      <span className="flex items-baseline gap-1.5">
        <span className="font-bold text-white tabular-nums">{value}</span>
        {delta && (
          <span
            className={cn(
              "text-[10px] font-bold tabular-nums",
              delta.startsWith("+") ? "text-green-300" : "text-red-300"
            )}
          >
            {delta}
          </span>
        )}
      </span>
    </div>
  );
}

export function LeaderboardSkeleton() {
  return (
    <div className="flex items-center justify-center py-4 text-ink-400">
      <Loader2 size={14} className="animate-spin" />
    </div>
  );
}

export function TraderRowComponent({
  rank,
  trader,
}: {
  rank: number;
  trader: TraderRow;
}) {
  const negative = trader.pnlPct < 0;
  const sign = trader.pnlPct >= 0 ? "+" : "";
  return (
    <div className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-white/5 transition cursor-pointer">
      <span className="text-[10px] text-ink-500 tabular-nums w-3">{rank}</span>
      <TraderAvatar username={trader.username} avatarUrl={trader.avatarUrl} />
      <span className="flex-1 min-w-0 truncate text-[12px] font-bold text-white">
        @{trader.username}
      </span>
      <span
        className={cn(
          "text-[9px] uppercase font-extrabold tracking-wider px-1 py-0.5 rounded",
          trader.side === "YES"
            ? "bg-blue-500/20 text-blue-300"
            : "bg-orange-500/20 text-orange-300"
        )}
      >
        {trader.side}
      </span>
      <span className="text-[11px] font-bold text-white tabular-nums">
        {formatUsdc(trader.stakeUsdc)}
      </span>
      <span
        className={cn(
          "text-[10px] font-bold tabular-nums w-10 text-right",
          negative ? "text-red-300" : "text-green-300"
        )}
      >
        {sign}{trader.pnlPct.toFixed(0)}%
      </span>
    </div>
  );
}

/** 27px square PFP (+50% over the 18px original) for trader
 *  rows. Matches the unified avatar treatment used across chat +
 *  activity stream — rounded corners, blue ring matching the
 *  chart palette primary, monogram fallback when no avatar URL. */
function TraderAvatar({
  username,
  avatarUrl,
}: {
  username: string;
  avatarUrl: string | null;
}) {
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        className="h-[27px] w-[27px] shrink-0 rounded-md object-cover bg-ink-900 ring-1 ring-blue-400/70"
      />
    );
  }
  const initial = (username[0] ?? "?").toUpperCase();
  return (
    <span className="h-[27px] w-[27px] shrink-0 rounded-md bg-ink-800 inline-flex items-center justify-center text-[12px] font-bold text-ink-200 ring-1 ring-blue-400/70">
      {initial}
    </span>
  );
}

/* ── Misc helpers ─────────────────────────────────────────────── */

function aggregate24h(traders: TraderRow[]): string {
  // Rough proxy until the bet route emits 24h-bucketed metrics —
  // sum the platform-wide stake totals returned by the top-traders
  // endpoint. Reasonable enough for the DEFAULT-mode stats block.
  const total = traders.reduce(
    (sum, t) => sum + Number(t.stakeUsdc),
    0
  );
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(1)}M`;
  if (total >= 1_000) return `${(total / 1_000).toFixed(1)}K`;
  return total.toFixed(0);
}

/** Display label for a positional outcome slot. Binary Yes/No labels
 *  keep the classic uppercase YES/NO copy (pixel-identical to the old
 *  hardcoded strings); any other outcome shape (SPORTS team names,
 *  MULTI_OUTCOME candidates, Up/Down) surfaces the REAL outcome label
 *  so headers and trade buttons never mislabel a team price as "YES". */
export function outcomeDisplayLabel(
  label: string | null | undefined,
  fallback: "YES" | "NO"
): string {
  const trimmed = label?.trim();
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  if (lower === "yes" || lower === "no") return lower.toUpperCase();
  return trimmed;
}

export function pricePct(price?: string): number {
  if (!price) return 0;
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}
export function formatUsdc(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}
export function formatCategory(c: string): string {
  switch (c) {
    case "POLITICS": return "Politics";
    case "CRYPTO": return "Crypto";
    case "SPORTS": return "Sports";
    case "ENTERTAINMENT": return "Entertainment";
    case "TECH": return "Tech";
    case "CULTURE": return "Culture";
    case "GENERAL": return "General";
    default: return c;
  }
}

/* ── Detail-mode polish components ───────────────────────────── */

export function BigLeadDisplay({
  yesPct,
  noPct,
  yesLabel = "YES",
  noLabel = "NO",
}: {
  yesPct: number;
  noPct: number;
  /** Real outcome labels for the two positional slots — pass
   *  `outcomeDisplayLabel(outcomes[0]?.label, "YES")` (and the NO
   *  twin) so SPORTS/MULTI_OUTCOME markets show their actual outcome
   *  names instead of a hardcoded YES/NO. Defaults keep the binary
   *  copy byte-identical for callers that don't pass them. */
  yesLabel?: string;
  noLabel?: string;
}) {
  // Tone follows Polymarket: YES leader shows in primary blue,
  // NO leader shows in secondary orange. The previous emerald/red
  // pair pulled too much focus and made every market header read
  // as "alarm." Glow shadow tracks the same hue so the big number
  // still has presence without the saturation.
  const yesLeading = yesPct >= noPct;
  const leadPct = yesLeading ? yesPct : noPct;
  const trailPct = yesLeading ? noPct : yesPct;
  const leadLabel = yesLeading ? yesLabel : noLabel;
  const trailLabel = yesLeading ? noLabel : yesLabel;
  const toneClass = yesLeading ? "text-blue-300" : "text-orange-300";
  const shadowColor = yesLeading
    ? "0 0 16px rgba(96, 165, 250, 0.45)"
    : "0 0 16px rgba(251, 146, 60, 0.45)";
  return (
    <div className="flex items-end gap-3">
      <div className="flex items-baseline gap-1.5">
        <span
          className={cn(
            "text-[44px] font-extrabold tabular-nums leading-none",
            toneClass
          )}
          style={{ textShadow: shadowColor }}
        >
          {leadPct}%
        </span>
        <span
          className={cn(
            "inline-flex items-center text-[11px] font-extrabold uppercase tracking-widest",
            toneClass
          )}
        >
          {yesLeading ? (
            <ArrowUp size={13} className="-mb-0.5" />
          ) : (
            <ArrowDown size={13} className="-mb-0.5" />
          )}
          {leadLabel}
        </span>
      </div>
      <div className="text-[11px] text-ink-400 tabular-nums leading-tight pb-1">
        {trailLabel} {trailPct}%
      </div>
    </div>
  );
}

export function DetailLivePulseDot({ closesAt }: { closesAt: string }) {
  const [isLive, setIsLive] = useState(
    () => new Date(closesAt).getTime() > Date.now()
  );
  useEffect(() => {
    const tick = () => setIsLive(new Date(closesAt).getTime() > Date.now());
    tick();
    const iv = setInterval(tick, 60_000);
    return () => clearInterval(iv);
  }, [closesAt]);
  if (!isLive) return null;
  return (
    <span
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] uppercase font-extrabold tracking-wider text-red-200 bg-red-500/15 border border-red-500/40"
      aria-label="Market is live"
    >
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 animate-ping" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
      </span>
      Live
    </span>
  );
}
