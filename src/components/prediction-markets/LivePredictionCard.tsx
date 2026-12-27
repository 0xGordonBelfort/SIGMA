"use client";

// LivePredictionCard — full-bleed snap card used inside the live-
// room PresalePanel's Predictions tab. Visual treatment intentionally
// mirrors PumpMaxCard:
//
//   1. Full-bleed background image (object-cover)
//   2. Two stacked dark gradient overlays for legibility
//   3. Mid-card SVG sparkline (transparent fill, green stroke, soft
//      green area gradient under the line) — same colors + opacity
//      tier as PumpMaxCard's chart
//   4. Bottom content block: question + Yes/No prices + volume +
//      Bet Yes / Bet No buttons
//
// Whole-card tap (excluding the action buttons) fires `onPin`. The
// "pinned" visual state is owned by the parent so the same card
// reads as active across mounts. Bet buttons open
// <PredictionBetModal /> which posts to /api/prediction-markets/
// bet and returns the updated outcomes; the card overrides its
// displayed prices from that response (no refetch needed) and
// flashes a brief success banner.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Heart, Loader2, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { PhoneWords } from "@/components/ui/PhoneWords";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  PredictionBetModal,
  type BetSuccessOutcome,
} from "./PredictionBetModal";
import { ParimutuelBetSheet } from "./ParimutuelBetSheet";
import { ParimutuelOddsStrip } from "./ParimutuelOdds";
import {
  ParimutuelClaimButton,
  ParimutuelResolveControl,
} from "./ParimutuelActions";
import {
  computeOdds,
  DEFAULT_CREATOR_FEE_BPS,
  DEFAULT_PLATFORM_FEE_BPS,
  parseRaw,
} from "@/lib/parimutuel";
import { useEscrow } from "@/lib/escrow/useEscrow";
import { mirrorEscrowBet } from "@/lib/escrow/mirrorBet";
import { isPaperMarket } from "@/lib/predictions/marketMode";
import { PaperBadge } from "./PaperBadge";
import {
  firstNewsItem,
  formatNewsAge,
  newspaperIconForSource,
} from "./mockNews";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { seededBondingPct } from "@/components/launchpad/CreatorTokenCard";

export type LiveMarketType =
  | "BINARY"
  | "MULTI_OUTCOME"
  | "CRYPTO_MICRO"
  | "SPORTS";

export interface LivePredictionCardOutcome {
  id: string;
  label: string;
  /** Decimal serialized as a string (0..1). */
  currentPrice: string;
  /** Sports-only — null for everything else. Populated by the
   *  server's toCardData mapper for SPORTS markets. */
  sportsTeamName?: string | null;
  sportsTeamLogoUrl?: string | null;
  sportsTeamColorHex?: string | null;
}

export interface CardTraderPreview {
  username: string;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  pnlPct: number;
}

export interface CardActivityPreview {
  username: string;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  createdAt: string;
}

export interface CardChartPoint {
  /** ISO timestamp. */
  t: string;
  /** Price 0..1 as a decimal string. */
  price: string;
}

export interface CardChartSeries {
  outcomeId: string;
  label: string;
  order: number;
  points: CardChartPoint[];
}

export interface LivePredictionCardData {
  id: string;
  slug: string;
  question: string;
  /** The author's thesis — PredictionMarket.description, passed through by
   *  /api/prediction-markets/open. Absent/null on older payloads. */
  description?: string | null;
  imageUrl: string | null;
  category: string;
  /** Human-facing market identifier — shown prominently on cue
   *  cards + the pinned-detail header. Production: assigned by
   *  the backend at create-time (e.g., zero-padded sequential
   *  per category like "POL-0042" or a global sequence like
   *  "#1042"). Fallback when unset: a deterministic short hash
   *  of `id` so design surfaces still show *something*. */
  displayNumber?: string | null;
  /** Diamond rewards (PTS) granted to users who bet on this
   *  market. Production: configured per-market in the admin
   *  panel (see slice 4M architecture notes); render the chip
   *  only when this value is > 0. */
  diamondReward?: number | null;
  /** Social-engagement counters — total per-kind events recorded
   *  by the /[slug]/engagement endpoint. Drive the engagement row
   *  under Bet Yes/No on cue cards + the pinned-card chips. */
  heartCount?: number | null;
  replyCount?: number | null;
  repostCount?: number | null;
  bookmarkCount?: number | null;
  shareCount?: number | null;
  /** REAL market author + creation time from /api/prediction-markets/open
   *  — absent on sources that don't carry them (cue surfaces then hide
   *  the creator row / age stamp instead of inventing demo identities). */
  createdBy?: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  } | null;
  createdAt?: string | null;
  /** Layout discriminator — see PredictionMarketType in
   *  prisma/schema.prisma. The card switches its outcomes block
   *  based on this value. */
  marketType: LiveMarketType;
  closesAt: string;
  volumeUsdc: string;
  liquidityUsdc: string | null;
  /** For BINARY: exactly two outcomes (Yes, No).
   *  For MULTI_OUTCOME: N outcomes sorted by order.
   *  For SPORTS: exactly two outcomes, each with sports* fields.
   *  For CRYPTO_MICRO: exactly two (Up, Down). */
  outcomes: LivePredictionCardOutcome[];
  /** Top 2 traders by total stake on this market. Bundled into the
   *  /open response so the card renders the mini leaderboard
   *  without a per-card fetch. Empty until first bets land. */
  topTraders?: CardTraderPreview[];
  /** Most-recent 3 bets on this market. Same bundling rationale
   *  as topTraders — drives the card's recent-activity strip. */
  recentActivity?: CardActivityPreview[];
  /** Time-series price snapshots, one entry per outcome (sorted
   *  by outcome order). BINARY/SPORTS/CRYPTO_MICRO render only
   *  the FIRST entry as a single line. MULTI_OUTCOME renders all
   *  entries as color-coded lines (capped at the palette length
   *  in the chart component). When empty, the card falls back to
   *  its procedural sparkline so brand-new markets still render. */
  chartSeries?: CardChartSeries[];
  /** ── Predictions V3 (parimutuel) — all additive/optional so AMM cards are
   *  untouched. When `engine === "PARIMUTUEL"` the card shows live pool odds
   *  + routes YES/NO to the wallet-signed ParimutuelBetSheet instead of the
   *  AMM bet modal. Raw amounts are base units (lamports / 1e6). */
  engine?: "AMM" | "PARIMUTUEL" | null;
  currency?: "SOL" | "USDC" | null;
  /** On-chain market PDA (escrow) — the bet sheet targets this directly. */
  escrowAddress?: string | null;
  poolYesRaw?: string | null;
  poolNoRaw?: string | null;
  platformFeeBps?: number | null;
  creatorFeeBps?: number | null;
  /** Set once resolved — drives the "Resolved YES · 1.8×" state. */
  winningSide?: "YES" | "NO" | null;
  voided?: boolean | null;
  /** THESIS MARKET (founder correction 2026-10-23: "thesis markets are not
   *  prediction markets … reuse that same card and flow — rebrand, don't
   *  rebuild"): the token the market is about. Set, the card's category
   *  chrome reads "Thesis · $TICKER" instead of the category. */
  thesis?: { tokenMint: string; ticker: string | null; sigma: boolean } | null;
}

/** The category chrome's text: a thesis market names its token. */
export function marketKicker(market: Pick<LivePredictionCardData, "category" | "thesis">): string {
  if (market.thesis) return market.thesis.ticker ? `Thesis · $${market.thesis.ticker}` : "Thesis market";
  return formatCategory(market.category);
}

export interface LivePredictionCardProps {
  market: LivePredictionCardData;
  /** True when this market is currently pinned to the live room.
   *  Drives the "Pinned" tag in the top-right corner. */
  pinned?: boolean;
  /** Whole-card tap (anywhere except the action buttons). Used by
   *  the parent to toggle the pinned-prediction state in
   *  AudioSpaceLayout. */
  onPin?: (marketId: string) => void;
  /** When true, render a leaner card variant for the grid layout
   *  on /prediction-markets: skip the density block (top traders +
   *  recent activity) and the news snippet, shrink the question
   *  type ramp, and tighten internal padding. Everything else
   *  (hero, chart, outcome chips, volume/closes line, action
   *  buttons, modal hookup) stays identical so a click still does
   *  the same thing as in banner mode. */
  compact?: boolean;
  /** Further-tightened compact for very small surfaces (the live
   *  Trading modal's Presale/Predictions drawer). Shrinks the hero
   *  image height + halves the internal gap so two cards fit
   *  comfortably in a half-modal drawer. Only meaningful when
   *  `compact` is true. */
  dense?: boolean;
  /** Override for the YES/NO bet flow. When provided, the card's
   *  internal PredictionBetModal stays closed and this callback
   *  fires with the picked outcome's id instead. Used by the live
   *  Trading modal's right drawer so betting happens IN-DRAWER
   *  (drawer turns green/red, fills with the buy form) rather than
   *  popping a separate modal. Leave unset to keep the default
   *  modal-opening behavior. */
  onBetIntent?: (outcomeId: string) => void;
  /** Round 18 (Terminal embed): suppress every paper-trading cue on
   *  this card (badges + "Paper bet placed" copy + the bet modal's
   *  paper labeling). Default false — every other surface unchanged. */
  hidePaper?: boolean;
}

export function LivePredictionCard({
  market,
  pinned,
  onPin,
  compact = false,
  dense = false,
  onBetIntent,
  hidePaper = false,
}: LivePredictionCardProps) {
  // The viewer's demo switch, read once and passed down: seeded hearts,
  // rewards, news, chat and charts render only with it on.
  const demo = useDemoMode();
  // Local outcome state — initialized from props, overridden by the
  // server's response after a successful bet. Reset whenever the
  // parent passes a fresh market id (e.g. the feed swaps in a
  // different card) so we don't pin a stale override on a different
  // market. We compare by id (not reference) since the parent may
  // create new array instances on each refetch.
  const [localOutcomes, setLocalOutcomes] = useState<
    LivePredictionCardOutcome[] | null
  >(null);
  // Same story for the parimutuel pools: our own bet moves them the instant
  // it lands, but the parent's `market` prop doesn't refresh on a bet (the
  // predictions layout only router.refresh()es after market CREATION). Held
  // as an override so anything the server later pushes down wins — see the
  // reset effect below.
  const [localPools, setLocalPools] = useState<{
    poolYesRaw: string;
    poolNoRaw: string;
  } | null>(null);
  const lastSyncedMarketIdRef = useRef<string>(market.id);
  useEffect(() => {
    if (lastSyncedMarketIdRef.current !== market.id) {
      lastSyncedMarketIdRef.current = market.id;
      setLocalOutcomes(null);
      setLocalPools(null);
    }
  }, [market.id]);
  // Fresh pools from the server supersede our optimistic ones — theirs
  // include everyone else's bets, ours only our own.
  useEffect(() => {
    setLocalPools(null);
  }, [market.poolYesRaw, market.poolNoRaw]);

  const effectiveOutcomes = localOutcomes ?? market.outcomes;
  const poolYesRaw = localPools?.poolYesRaw ?? market.poolYesRaw;
  const poolNoRaw = localPools?.poolNoRaw ?? market.poolNoRaw;
  const [yes, no] = effectiveOutcomes;

  // ── Predictions V3 (parimutuel) ──
  // When the market runs on the escrow program, odds come from the live SOL/
  // USDC pools (not AMM prices) and YES/NO route to the wallet-signed
  // ParimutuelBetSheet. `pmSide` tracks which side's sheet is open.
  const isParimutuel = market.engine === "PARIMUTUEL";
  // Paper (play-money AMM) vs on-chain escrow — keyed off
  // escrowAddress via the shared helper so escrow-backed rows keep
  // their real presentation and paper rows read as paper wherever
  // the card renders a $ figure. hidePaper (the Terminal embed)
  // force-clears it so every paper cue on this card disappears.
  const isPaper = !hidePaper && isPaperMarket(market);
  // The two legs of the parimutuel take rate, from their named constants. This
  // read `?? 400` + `?? 100` — the same pair re-typed in PredictionPageRightRail
  // and summing to the 500 ParimutuelBetSheet typed separately, so a Config
  // change updated none of the three. PREDICTION-MARKET schedule, unrelated to
  // src/lib/launchpad/fees.ts.
  const pmFeeBps =
    (market.platformFeeBps ?? DEFAULT_PLATFORM_FEE_BPS) +
    (market.creatorFeeBps ?? DEFAULT_CREATOR_FEE_BPS);
  const pmOdds = useMemo(
    () =>
      isParimutuel ? computeOdds(poolYesRaw, poolNoRaw, pmFeeBps) : null,
    [isParimutuel, poolYesRaw, poolNoRaw, pmFeeBps]
  );
  const [pmSide, setPmSide] = useState<"YES" | "NO" | null>(null);
  const pmResolved = isParimutuel && (!!market.winningSide || !!market.voided);

  // Wallet-signed place_bet → record off-chain. Used by the bet sheet's
  // onPlaced; throws (surfaced in the sheet) if the market isn't on-chain.
  const escrow = useEscrow();
  const handlePlaceBet = useCallback(
    async (intent: {
      side: "YES" | "NO";
      currency: "SOL" | "USDC";
      stakeRaw: string;
    }) => {
      if (!market.escrowAddress) {
        throw new Error("This market isn't on-chain yet.");
      }
      const res = await escrow.placeBet({
        marketPda: market.escrowAddress,
        side: intent.side,
        amount: BigInt(intent.stakeRaw),
        currency: intent.currency,
      });
      // The on-chain leg has already executed — mirrorEscrowBet retries
      // transient failures and otherwise throws a "bet IS placed, don't
      // re-submit" error the sheet surfaces (never a silent divergence).
      await mirrorEscrowBet({
        escrowAddress: market.escrowAddress,
        side: intent.side,
        stakeRaw: intent.stakeRaw,
        signature: res.signature,
        userWallet: escrow.walletAddress,
      });
      // Fold our own stake into the pools we display. Same arithmetic the
      // mirror route runs (the WHOLE stake joins the side pool — fees come
      // off the pot at settlement, not on deposit), so the chips, the odds
      // strip, and the next bet sheet's projection stop quoting a line this
      // very bet already moved.
      setLocalPools((prev) => {
        const yesPool = parseRaw(prev?.poolYesRaw ?? market.poolYesRaw);
        const noPool = parseRaw(prev?.poolNoRaw ?? market.poolNoRaw);
        const stake = parseRaw(intent.stakeRaw);
        return {
          poolYesRaw: (
            intent.side === "YES" ? yesPool + stake : yesPool
          ).toString(),
          poolNoRaw: (
            intent.side === "NO" ? noPool + stake : noPool
          ).toString(),
        };
      });
      // Hand the confirmed signature back so the sheet's success state can
      // show the on-chain receipt (tx + explorer link).
      return { signature: res.signature };
    },
    [market.escrowAddress, market.poolYesRaw, market.poolNoRaw, escrow]
  );

  // For parimutuel markets the displayed % is the implied probability (this
  // side's share of the pot); AMM markets keep their bonding-curve price.
  const yesPct = pmOdds ? Math.round(pmOdds.yesProb * 100) : pricePct(yes?.currentPrice);
  const noPct = pmOdds ? Math.round(pmOdds.noProb * 100) : pricePct(no?.currentPrice);

  // Unified bet router: parimutuel → open the side sheet; AMM → existing
  // onBetIntent / modal behavior. Returns true when it handled the click so
  // the caller can skip the AMM fallback.
  const routeBet = (side: "YES" | "NO", outcomeId: string | undefined): boolean => {
    if (isParimutuel) {
      if (!pmResolved) setPmSide(side);
      return true;
    }
    if (!outcomeId) return true;
    if (onBetIntent) onBetIntent(outcomeId);
    else setBetOutcomeId(outcomeId);
    return true;
  };

  // Modal state — which outcome (if any) has its bet sheet open.
  // null = modal closed. We don't conditionally mount the modal
  // itself; it owns its own open prop so animation can smooth in.
  const [betOutcomeId, setBetOutcomeId] = useState<string | null>(null);
  const openOutcome = useMemo(() => {
    if (!betOutcomeId) return null;
    return effectiveOutcomes.find((o) => o.id === betOutcomeId) ?? null;
  }, [betOutcomeId, effectiveOutcomes]);

  // Success banner — transient confirmation rendered above the
  // outcome chips for ~2s after a successful bet. Auto-dismisses
  // via a timer so the user doesn't have to tap anywhere; ref'd
  // so we can clear on unmount and on a follow-up bet.
  const [successBanner, setSuccessBanner] = useState<{
    stake: number;
    shares: number;
    outcomeLabel: string;
  } | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, []);

  function applyBetSuccess(updatedOutcomes: BetSuccessOutcome[], extras: {
    stake: number;
    shares: number;
    outcomeLabel: string;
  }) {
    // Server returns full outcome rows — merge by id so a future
    // multi-outcome response doesn't accidentally drop unrelated
    // outcomes from our local view.
    const byId = new Map(updatedOutcomes.map((o) => [o.id, o]));
    setLocalOutcomes(
      effectiveOutcomes.map((o) => {
        const next = byId.get(o.id);
        return next
          ? {
              id: next.id,
              label: next.label,
              currentPrice: next.currentPrice,
            }
          : o;
      })
    );
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    setSuccessBanner(extras);
    bannerTimerRef.current = setTimeout(() => {
      setSuccessBanner(null);
    }, 2400);
  }

  // Deterministic sparkline path so the chart shape stays stable
  // across re-renders for a given market. Same green palette as
  // PumpMaxCard's chart so the two cards read as a family.
  // Real-snapshot sparkline when we have ≥2 chart points; otherwise
  // fall back to the procedural seed (demo switch on) or a flat line at
  // the current price (off) so brand-new markets still render a curve
  // without inventing a history. Returns one path per outcome line PLUS
  // the shared projection helpers so the activity markers can
  // re-project onto the same coordinate system.
  const flatPrice = Number(effectiveOutcomes[0]?.currentPrice);
  const chartProjection = useMemo(
    () =>
      buildCardChartProjection(
        market.id,
        market.marketType,
        market.chartSeries,
        market.recentActivity,
        demo,
        flatPrice
      ),
    [
      market.id,
      market.marketType,
      market.chartSeries,
      market.recentActivity,
      demo,
      flatPrice,
    ]
  );

  // ── Compact card (feed grid + timeline Q-card) ────────────────────
  // CreatorTokenCard / Pump.fun / Polymarket-inspired layout: a dominant
  // inset image on top, then a clean stack — a prominent, readable
  // question, a category·# sub-line, two big tappable YES/NO bet buttons,
  // and a tidy footer (volume · time left · hearts · diamonds). The
  // banner layout (below) is intentionally unchanged.
  if (compact) {
    const diamonds = resolveDiamondReward(market.id, demo, market.diamondReward);
    const hearts =
      market.heartCount && market.heartCount > 0
        ? market.heartCount
        : resolveHeartCount(market.id, demo);
    const isMulti = market.marketType === "MULTI_OUTCOME";
    const canBet =
      market.marketType === "BINARY" || market.marketType === "SPORTS";
    const leader = [...effectiveOutcomes].sort(
      (a, b) => pricePct(b.currentPrice) - pricePct(a.currentPrice)
    )[0];
    const spark = buildCompactSpark(
      market.chartSeries?.[0]?.points?.map((p) => Number(p.price)) ?? []
    );
    // Bonding-curve progress toward the $69K graduation. With the demo
    // switch on, the SAME seeded helper Creator Tokens use; off, the
    // market's REAL volume — the expression the right rail and
    // ExpandedMarketModal's BondingCurveBar use.
    const bondingPct = demo
      ? seededBondingPct(market.id)
      : Math.min(100, ((Number(market.volumeUsdc) || 0) / 69_000) * 100);
    return (
      <article
        onClick={() => onPin?.(market.id)}
        className={cn(
          "group flex h-full w-full flex-col overflow-hidden bg-ink-800 cursor-pointer select-none",
          dense ? "gap-1.5 p-2" : "gap-2.5 p-2.5",
          pinned && "ring-2 ring-blue-400/55"
        )}
        aria-label={`Thesis market: ${market.question}.`}
      >
        {/* IMAGE — inset rounded banner, stands on its own. Fixed
            height (not aspect-square) so it stays reasonable in BOTH the
            narrow feed grid and the wide timeline Q-card. Dense
            mode uses a 5:3 aspect ratio matching CreatorTokenCard
            compact, so when the two render side by side in the
            drawer they share the same hero image proportions. */}
        <div
          className={cn(
            "relative w-full shrink-0 overflow-hidden rounded-xl bg-ink-950 ring-1 ring-inset ring-white/5",
            dense ? "aspect-[5/3]" : "h-[210px]"
          )}
        >
          {market.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={market.imageUrl}
              alt=""
              aria-hidden
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
              draggable={false}
            />
          ) : (
            <div
              aria-hidden
              className="absolute inset-0 flex items-center justify-center text-white/15 transition-transform duration-300 group-hover:scale-[1.04]"
              style={{
                background:
                  "radial-gradient(circle at 50% 38%, rgba(74,222,128,0.16), rgba(0,0,0,0) 60%)",
              }}
            >
              <TrendingUp size={88} />
            </div>
          )}
          {/* Top scrim — anchors the category pill + live pulse. */}
          <div
            aria-hidden
            className="absolute inset-x-0 top-0 h-12 pointer-events-none"
            style={{
              background:
                "linear-gradient(180deg, rgba(0,0,0,0.6) 0%, rgba(0,0,0,0) 100%)",
            }}
          />
          <span className="absolute top-1.5 left-1.5 inline-flex items-center px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-sm text-ink-100 text-[8px] font-extrabold tracking-wider uppercase">
            {marketKicker(market)}
          </span>
          <div className="absolute top-1.5 right-1.5">
            <LivePulseDot closesAt={market.closesAt} />
          </div>
          {/* Sparkline blended into the image's lower edge. */}
          {spark && (
            <>
              <div
                aria-hidden
                className="absolute inset-x-0 bottom-0 h-12 pointer-events-none"
                style={{
                  background:
                    "linear-gradient(0deg, rgba(9,9,11,0.85) 0%, rgba(0,0,0,0) 100%)",
                }}
              />
              <svg
                aria-hidden
                viewBox={`0 0 ${spark.w} ${spark.h}`}
                preserveAspectRatio="none"
                className="absolute inset-x-0 bottom-0 h-9 w-full pointer-events-none"
              >
                <defs>
                  <linearGradient id={`pred-spark-${market.id}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={PRIMARY_LINE} stopOpacity="0.35" />
                    <stop offset="100%" stopColor={PRIMARY_LINE} stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={spark.area} fill={`url(#pred-spark-${market.id})`} />
                <path
                  d={spark.line}
                  fill="none"
                  stroke={PRIMARY_LINE}
                  strokeWidth={1.4}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
            </>
          )}
        </div>

        {/* CONTENT — Polymarket-style hierarchy: prominent question,
            big tappable YES/NO buttons, then a clean footer. */}
        <div className="flex flex-1 min-h-0 flex-col">
          {/* Question — full width, prominent, with breathing room so it
              reads cleanly across two lines. */}
          <h3 className="text-[15px] font-bold text-white leading-snug line-clamp-2">
            {market.question}
          </h3>

          {/* Category · market number — the dim sub-line. */}
          <p className="mt-1.5 truncate text-[11px] font-semibold uppercase tracking-wider text-ink-500">
            {marketKicker(market)} · #
            {resolveDisplayNumber(market.id, market.displayNumber)}
          </p>

          {/* YES / NO — prominent, tappable bet buttons. When
              onBetIntent is wired by the caller (the live Trading
              modal's drawer), it intercepts the click and the
              internal bet modal stays dormant — the drawer
              transforms itself into the bet UI instead. */}
          {!isMulti && yes && no ? (
            <>
              {isParimutuel && (
                <ParimutuelOddsStrip
                  className="mt-3"
                  compact
                  currency={market.currency ?? "SOL"}
                  poolYesRaw={poolYesRaw}
                  poolNoRaw={poolNoRaw}
                  totalFeeBps={pmFeeBps}
                  winningSide={market.winningSide}
                  voided={market.voided ?? false}
                />
              )}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <OutcomeButton
                  label={yes.label}
                  pct={yesPct}
                  tone="yes"
                  onBet={
                    canBet && (isParimutuel ? !pmResolved : !!yes.id)
                      ? () => routeBet("YES", yes.id)
                      : undefined
                  }
                />
                <OutcomeButton
                  label={no.label}
                  pct={noPct}
                  tone="no"
                  onBet={
                    canBet && (isParimutuel ? !pmResolved : !!no.id)
                      ? () => routeBet("NO", no.id)
                      : undefined
                  }
                />
              </div>
            </>
          ) : leader ? (
            <div className="mt-3 flex h-11 items-center justify-between gap-2 rounded-xl border border-ink-700 bg-ink-950/60 px-3.5">
              <span className="truncate text-[13px] font-bold text-white">
                {leader.label}
              </span>
              <span className="shrink-0 text-[16px] font-extrabold tabular-nums text-blue-300">
                {pricePct(leader.currentPrice)}%
              </span>
            </div>
          ) : null}
          {isMulti && effectiveOutcomes.length > 1 && (
            <p className="mt-1.5 text-[10px] font-semibold text-ink-500">
              +{effectiveOutcomes.length - 1} more outcomes
            </p>
          )}

          {/* Footer — volume · time left (left) + hearts / diamonds
              (right), all on one tidy line pinned to the bottom. */}
          <div className="mt-auto pt-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 text-[11px] tabular-nums text-ink-400">
              {/* Paper chip beside the $ volume — the one place the
                  compact tile renders a ledger figure. */}
              {isPaper && <PaperBadge />}
              <span className="font-bold text-ink-200">
                {formatUsdc(market.volumeUsdc)}
              </span>
              <span>Vol</span>
              <span className="text-ink-600">·</span>
              <span className="truncate">{formatMarketTiming(market.closesAt)}</span>
            </div>
            <div className="shrink-0 flex items-center gap-3 text-[12px] font-bold tabular-nums">
              <span
                className="inline-flex items-center gap-1 text-rose-300"
                title={`${hearts.toLocaleString()} hearts`}
              >
                <Heart size={12} className="shrink-0" fill="currentColor" strokeWidth={0} />
                {formatCount(hearts)}
              </span>
              <span
                className="inline-flex items-center gap-1 text-green-300"
                title={`Earn ${diamonds.toLocaleString()} diamonds for betting`}
              >
                <DiamondGlyph size={12} className="shrink-0" />
                +{formatCount(diamonds)}
              </span>
            </div>
          </div>

          {/* Bonding curve → $69K graduation (same system as tokens). */}
          <div className="mt-2 flex items-center gap-2">
            <span className="shrink-0 text-[9px] font-extrabold uppercase tracking-wider text-ink-500">
              Bonding
            </span>
            <div className="h-1 flex-1 rounded-full bg-ink-800 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${bondingPct}%`,
                  background:
                    "linear-gradient(90deg, rgba(34,197,94,0.9), rgba(134,239,172,0.7))",
                }}
              />
            </div>
            <span className="shrink-0 text-[10px] font-bold tabular-nums text-green-300">
              {bondingPct >= 100 ? "100%" : `${Math.round(bondingPct)}%`}
            </span>
          </div>
        </div>

        {/* Bet modal — shared with the banner path; portals to body. */}
        {openOutcome && (
          <PredictionBetModal
            open={!!betOutcomeId}
            marketId={market.id}
            question={market.question}
            outcome={openOutcome}
            thesis={!!market.thesis}
            hidePaper={hidePaper}
            onClose={() => setBetOutcomeId(null)}
            onSuccess={(result) => {
              applyBetSuccess(result.market.outcomes, {
                stake: result.stakeUsdc,
                shares: result.shares,
                outcomeLabel: openOutcome.label,
              });
            }}
          />
        )}
        {/* Parimutuel bet sheet — V3 markets only. */}
        {isParimutuel && (
          <ParimutuelBetSheet
            open={pmSide !== null}
            onClose={() => setPmSide(null)}
            marketId={market.id}
            question={market.question}
            side={pmSide ?? "YES"}
            currency={market.currency ?? "SOL"}
            poolYesRaw={poolYesRaw}
            poolNoRaw={poolNoRaw}
            totalFeeBps={pmFeeBps}
            onPlaced={handlePlaceBet}
          />
        )}
      </article>
    );
  }

  return (
    <article
      // The wrapper is a button-like surface for the tap-to-pin
      // gesture, but we render as <article> + onClick so screen
      // readers don't announce the entire card as a single button
      // (the inner Bet Yes / Bet No buttons are the real
      // interactive nodes).
      onClick={() => onPin?.(market.id)}
      className={cn(
        "group snap-start snap-always relative h-full w-full overflow-hidden bg-black cursor-pointer select-none",
        // No focus ring on the article itself — the Bet buttons
        // carry the focus affordance for keyboard users.
        pinned && "ring-2 ring-blue-400/55"
      )}
      aria-label={`Thesis market: ${market.question}. Tap to ${
        pinned ? "unpin" : "pin"
      } to the live room.`}
    >
      {/* ─── Hero image — full-bleed ─────────────────────────── */}
      {market.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={market.imageUrl}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          // Reduced opacity (~45%) so the image reads as a subtle
          // backdrop rather than a hero — keeps the question,
          // chart, outcomes, and density block fully legible
          // against any uploaded profile picture. The dual dark
          // gradient overlays defined below stack on top of this
          // for additional contrast. Bumps to ~55% on hover so
          // the card "lights up" tactilely when the user
          // approaches it.
          className="absolute inset-0 w-full h-full object-cover opacity-25 transition-opacity duration-200 group-hover:opacity-35"
          draggable={false}
        />
      ) : (
        // Fallback: subtle radial wash + icon so cards without
        // images still read as a market and not a blank tile.
        <div
          className="absolute inset-0 flex items-center justify-center text-white/10"
          style={{
            background:
              "radial-gradient(circle at 50% 35%, rgba(74, 222, 128, 0.18), rgba(0,0,0,0.95))",
          }}
          aria-hidden
        >
          <TrendingUp size={96} />
        </div>
      )}

      {/* ─── Dark gradient overlays — match PumpMaxCard exactly */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/15 via-transparent to-transparent pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-[78%] bg-gradient-to-b from-transparent via-black/70 to-black/95 pointer-events-none" />

      {/* ─── Sparkline chart overlay ────────────────────────────
          Same shape, palette, and opacity as PumpMaxCard's chart:
          transparent SVG canvas, soft green area gradient under
          the line, crisp non-scaling 2.5px green stroke on top.
          Activity markers (slice 3C) overlay the chart at full
          opacity — only the line + fill are faded via the inner
          <g opacity=0.55>, so the PFP+stake markers read clearly
          against the hero image regardless of how busy the
          backdrop is. */}
      {/* Chart is anchored to a bounded region in the UPPER-MIDDLE
          of the card instead of centered. Previous centered
          treatment let the chart's bottom edge extend behind the
          engagement row at the bottom — chart lines (especially
          on sports cards with steep curves) showed through the
          icons and made buttons hard to read. The new top/bottom
          anchors give the engagement row clear space at the
          bottom of every card while keeping the chart visible
          behind the question + outcomes block in the middle. */}
      <div
        className="absolute inset-x-0 top-12 bottom-[42%] pointer-events-none"
        aria-hidden
      >
        <svg
          viewBox="0 0 1000 240"
          preserveAspectRatio="none"
          className="w-full h-full"
        >
          <defs>
            {/* Soft area fill under the primary line. Stops swapped
                from emerald to blue to match the Polymarket-style
                chart treatment. Mid-stop opacity lowered (0.55 →
                0.28) so the fill reads as a subtle wash rather
                than a wedge of color. */}
            <linearGradient
              id={`pred-chart-fill-${market.id}`}
              x1="0"
              x2="0"
              y1="0"
              y2="1"
            >
              <stop offset="0%" stopColor={PRIMARY_LINE} stopOpacity="0.32" />
              <stop offset="100%" stopColor={PRIMARY_LINE} stopOpacity="0" />
            </linearGradient>
            {/* Soft glow filter applied to each chart line so the
                stroke has the Polymarket "luminous" feel — a thin
                blur layered behind a crisp stroke. */}
            <filter
              id={`pred-chart-glow-${market.id}`}
              x="-20%"
              y="-20%"
              width="140%"
              height="140%"
            >
              <feGaussianBlur stdDeviation="2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          {/* Faded chart layer — single line for BINARY/SPORTS/
              CRYPTO_MICRO, multi-line for MULTI_OUTCOME. The
              first path also gets the soft green area fill;
              subsequent lines are drawn line-only so the chart
              area doesn't darken proportionally with the line
              count. Live end-dot on each line so the user sees
              where each outcome currently sits. */}
          {/* Line layer — slight overall fade so the bottom block's
              text retains contrast, but the line itself reads as a
              luminous stroke via the glow filter. Stroke width
              dropped from 2.5 → 1.75 to feel "professional" rather
              than highlighter-heavy. */}
          <g opacity={0.85}>
            {chartProjection.lines.map((line, i) => {
              const isFirst = i === 0;
              const last = line.points[line.points.length - 1];
              return (
                <g key={line.outcomeId}>
                  {isFirst && (
                    <path
                      d={`${line.path} L 1000 240 L 0 240 Z`}
                      fill={`url(#pred-chart-fill-${market.id})`}
                    />
                  )}
                  <path
                    d={line.path}
                    fill="none"
                    stroke={line.color}
                    strokeWidth={1.75}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    filter={`url(#pred-chart-glow-${market.id})`}
                  />
                  {last && (
                    <circle
                      cx={last.x}
                      cy={last.y}
                      r={3.5}
                      fill={line.color}
                    >
                      <animate
                        attributeName="r"
                        values="3.5;5.5;3.5"
                        dur="1.8s"
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}
                </g>
              );
            })}
          </g>
          {/* Full-opacity activity markers — slice 3C/3E.
              When real chart data is available, markers project
              onto the curve at (createdAt, priceAtBet). When the
              market has no snapshots yet (procedural fallback),
              markers fall back to the index-based positioning
              from 3C. */}
          {(market.recentActivity ?? [])
            .slice(0, 3)
            .map((a, i, arr) => {
              const realPos = chartProjection.markerPositions[i];
              const fallback = computeCardMarkerPositions(arr.length)[i];
              const x = realPos ? realPos.x : fallback.x;
              const fy = realPos
                ? realPos.y
                : fallback.y + hashOffset(a.username);
              // Side colors track the chart palette so markers don't
              // visually clash with the line they sit on. YES = the
              // primary green (matches the chart fill); NO = the
              // secondary orange (warmer, distinct enough from green
              // at marker size).
              const sideColor =
                a.side === "YES" ? PRIMARY_LINE : SECONDARY_LINE;
              const isNewest = i === 0;
              return (
                <g key={`${a.username}-${a.createdAt}-${i}`}>
                  {/* Outer halo — only on newest, pulses to draw
                      the eye to the most recent action. */}
                  {isNewest && (
                    <circle
                      cx={x}
                      cy={fy}
                      r={16}
                      fill={sideColor}
                      opacity={0.18}
                    >
                      <animate
                        attributeName="r"
                        values="14;22;14"
                        dur="1.8s"
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values="0.28;0.05;0.28"
                        dur="1.8s"
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}
                  {/* Square-rounded PFP marker — 27px (+50% over
                      the original 18px), green stroke matching the
                      chart palette primary. Stake pill below has
                      been shifted right to make room (x+16 vs the
                      old x+12) since the marker is now wider. */}
                  <rect
                    x={x - 13.5}
                    y={fy - 13.5}
                    width={27}
                    height={27}
                    rx={5}
                    fill="#0f172a"
                    stroke="#4ade80"
                    strokeOpacity={0.75}
                    strokeWidth={1.5}
                  />
                  <text
                    x={x}
                    y={fy + 4}
                    fontSize={12}
                    fontWeight={700}
                    fill="white"
                    textAnchor="middle"
                    fontFamily="system-ui, sans-serif"
                  >
                    {(a.username[0] ?? "?").toUpperCase()}
                  </text>
                  {/* Stake pill — sits to the right of the (now
                      wider) avatar so it doesn't crowd the curve. */}
                  <rect
                    x={x + 16}
                    y={fy - 9}
                    width={42}
                    height={14}
                    rx={3}
                    fill="rgba(0,0,0,0.88)"
                    stroke={sideColor}
                    strokeWidth={0.5}
                  />
                  <text
                    x={x + 37}
                    y={fy + 1}
                    fontSize={9}
                    fontWeight={700}
                    fill={sideColor}
                    textAnchor="middle"
                    fontFamily="system-ui, sans-serif"
                  >
                    +{formatStakeShort(a.stakeUsdc)}
                  </text>
                </g>
              );
            })}
        </svg>
      </div>

      {/* ─── Top chrome — category pill + LIVE pulse + pinned marker
          LIVE = the market is OPEN and closesAt is still in the
          future. Mirrors the established X / Twitch / Polymarket
          convention: red dot pulse on active streams. */}
      {/* Top chrome — 3-way split:
          LEFT:   [CATEGORY] pill
          CENTER: [● LIVE] pulse
          RIGHT:  [💎+N]   reward chip
          The flex wrapper uses justify-between with the LivePulseDot
          centered through `mx-auto`. Each cluster stays pointer-
          events-none so the underlying card click-target captures
          taps unmolested. */}
      <div className="absolute z-10 top-3 left-3 right-3 flex items-center justify-between gap-1.5 pointer-events-none">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/60 backdrop-blur-md border border-white/15 text-ink-100 text-[10px] font-bold tracking-wider uppercase">
          {marketKicker(market)}
        </span>
        <LivePulseDot closesAt={market.closesAt} />
        {/* Hidden when no reward is configured (resolve returns 0 outside
            demo) — a '+0 ◆' chip would advertise nothing. */}
        {resolveDiamondReward(market.id, demo, market.diamondReward) > 0 && (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-md border border-green-400/45 text-green-300 tabular-nums"
            title={`Earn ${resolveDiamondReward(
              market.id,
              demo,
              market.diamondReward
            )} diamonds for betting on this market`}
            aria-label={`Diamond reward: ${resolveDiamondReward(
              market.id,
              demo,
              market.diamondReward
            )}`}
            style={{
              textShadow: "0 0 4px rgba(74, 222, 128, 0.55)",
            }}
          >
            <DiamondGlyph size={10} className="text-green-300 shrink-0" />
            <span className="text-[10px] font-extrabold leading-none">
              +{resolveDiamondReward(market.id, demo, market.diamondReward)}
            </span>
          </span>
        )}
      </div>

      {/* ─── Bottom content block ──────────────────────────────
          Sits inside the dark gradient. `relative z-10` lifts it
          above the chart SVG (which is non-interactive but
          stacks visually). The whole block is wrapped in
          pointer-events-auto so taps on the question / stats
          still trigger the article's onPin gesture, but the Bet
          buttons stopPropagation themselves below. */}
      <div
        className={cn(
          "absolute z-10 inset-x-0 bottom-0 flex flex-col",
          compact ? "px-3 pb-3 pt-2 gap-2" : "px-4 pb-4 pt-3 gap-3"
        )}
      >
        <h3
          className={cn(
            // Question is the card's visual anchor — Polymarket-
            // style hierarchy with the question dominating over
            // every other element. Banner mode bumped 17 → 18 to
            // increase the gap between the question and the meta
            // row + bet buttons below.
            "font-extrabold leading-snug text-white tracking-tight",
            compact ? "text-[14px] line-clamp-2" : "text-[18px]"
          )}
        >
          {market.question}
        </h3>

        {/* Outcome block — dispatched on marketType. Each variant
            keeps the same outer shape (gap-3 stack) so the rest
            of the card chrome (question above + stats below)
            stays consistent across types. */}
        {market.marketType === "MULTI_OUTCOME" ? (
          <MultiOutcomeBlock outcomes={effectiveOutcomes} />
        ) : market.marketType === "SPORTS" ? (
          <SportsOutcomesBlock
            outcomes={effectiveOutcomes}
            demo={demo}
            // Route through the shared parimutuel-first dispatcher so a
            // SPORTS-typed escrow market can never fall into the paper
            // AMM form. Side is POSITIONAL (first outcome = YES) to
            // match the card's own `[yes, no]` convention — sports
            // labels are team names, so label-matching "yes" would
            // misroute every click.
            onBet={(o) => routeBet(o.id === yes?.id ? "YES" : "NO", o.id)}
          />
        ) : market.marketType === "CRYPTO_MICRO" ? (
          <CryptoMicroBlock outcomes={effectiveOutcomes} demo={demo} />
        ) : (
          // BINARY (default) — Yes/No chips + Bet Yes / Bet No
          <>
            <div className="grid grid-cols-2 gap-2">
              <OutcomeChip
                label={yes?.label ?? "Yes"}
                pct={yesPct}
                tone="yes"
              />
              <OutcomeChip
                label={no?.label ?? "No"}
                pct={noPct}
                tone="no"
              />
            </div>
          </>
        )}

        {/* Footer meta row — Polymarket-style single line.
            Volume + time left only. The market identifier and
            heart counter live in their own identity row below so
            the corners read as #0006 (bottom-left) / ♡ (bottom-
            right) — clean Polymarket-style stamping. Comment +
            repost counts intentionally absent from cards: they
            live in the pinned-rail engagement row + expanded modal. */}
        <div className="flex items-center gap-1.5 text-[11px] tabular-nums">
          {/* Paper chip beside the $ volume — the banner card's one
              ledger figure. Escrow markets skip it (real money). */}
          {isPaper && <PaperBadge />}
          <span className="font-bold text-white">
            {formatUsdc(market.volumeUsdc)}
          </span>
          <span className="text-ink-400">Vol.</span>
          <span className="text-ink-600">·</span>
          <span className="text-ink-300 truncate">
            {formatMarketTiming(market.closesAt)}
          </span>
        </div>

        {/* Identity row — bottom edge of the card. #marketNumber
            anchors the bottom-LEFT corner, heart counter anchors
            the bottom-RIGHT. Two visual stamps with the rest of
            the engagement actions handled in the rail/modal. */}
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-ink-500 text-[10px]">
            #{resolveDisplayNumber(market.id, market.displayNumber)}
          </span>
          <CardHeartCount count={market.heartCount ?? 0} />
        </div>

        {/* Success banner — slides in for ~2.4s after a successful
            bet, then auto-dismisses. Reads as a green chip above
            the action buttons so the user gets confirmation
            without losing the rest of the card. */}
        {successBanner && (
          <div className="rounded-lg border border-blue-400/45 bg-blue-500/12 px-2.5 py-1.5 text-[11px] text-blue-200 inline-flex items-center gap-1.5">
            <Check size={12} />
            <span className="font-bold">
              {/* Success copy stays honest: fills from the AMM modal
                  are paper-ledger entries, never real-money fills. */}
              {/* Keyed off the MARKET, never off hidePaper: the Terminal embed
              may drop the chip for density but must not tell the user a
              play-money fill was a real one. */}
            {isPaperMarket(market) ? <PhoneWords desk="Paper bet placed" phone="Bet placed" /> : "Bet placed"} — $
              {successBanner.stake.toLocaleString()} on{" "}
              {successBanner.outcomeLabel} for{" "}
              {successBanner.shares.toFixed(2)} shares.
            </span>
          </div>
        )}

        {/* Bet buttons — BINARY only. Other types either route to
            the right rail / detail (MULTI_OUTCOME) or have their
            own inline UI (SPORTS handles trade per-team via
            SportsOutcomesBlock above; CRYPTO_MICRO is disabled
            until slice 2F). */}
        {market.marketType === "BINARY" && (
          <>
            {isParimutuel && (
              <ParimutuelOddsStrip
                currency={market.currency ?? "SOL"}
                poolYesRaw={poolYesRaw}
                poolNoRaw={poolNoRaw}
                totalFeeBps={pmFeeBps}
                winningSide={market.winningSide}
                voided={market.voided ?? false}
              />
            )}
            {isParimutuel && !pmResolved && market.escrowAddress && (
              <div onClick={(e) => e.stopPropagation()}>
                <ParimutuelResolveControl
                  escrowAddress={market.escrowAddress}
                  currency={market.currency ?? "SOL"}
                />
              </div>
            )}
            {!pmResolved && (
              <div className="grid grid-cols-2 gap-2">
                <BetButton
                  tone="yes"
                  label={`Bet Yes ${yesPct}%`}
                  onClick={(e) => {
                    e.stopPropagation();
                    routeBet("YES", yes?.id);
                  }}
                />
                <BetButton
                  tone="no"
                  label={`Bet No ${noPct}%`}
                  onClick={(e) => {
                    e.stopPropagation();
                    routeBet("NO", no?.id);
                  }}
                />
              </div>
            )}
            {isParimutuel && pmResolved && market.escrowAddress && (
              <div onClick={(e) => e.stopPropagation()}>
                <ParimutuelClaimButton
                  escrowAddress={market.escrowAddress}
                  currency={market.currency ?? "SOL"}
                  winningSide={market.winningSide}
                  voided={market.voided ?? false}
                  poolYesRaw={poolYesRaw}
                  poolNoRaw={poolNoRaw}
                  totalFeeBps={pmFeeBps}
                />
              </div>
            )}
          </>
        )}

        {/* Full 6-button engagement row REMOVED from cue cards.
            Lives now only in the right rail (below the chat) and
            the ExpandedMarketModal. Cue cards show the compact
            display-only metrics inline with the meta row above. */}

        {/* ─── News snippet — BINARY markets only ─────────────
            Single line of source-attributed news pulled from the
            same mockNews module that powers the right-rail
            detail-mode news feed. Polymarket-style: source chip
            + source name + age + one-line headline.
            Hidden for non-binary types (their dense chrome
            doesn't need news on the card; the right rail handles
            it). Also hidden in compact (grid) mode — the grid
            tile doesn't have room for it. */}
        {!compact && market.marketType === "BINARY" && (
          <CardNewsSnippet category={market.category} demo={demo} />
        )}

        {/* ─── Density block: top traders only ────────────────
            Static row of the 2 highest-stake users on this market.
            The "Recent" half of the old density block was split
            out into <LiveActivityScroll /> below so it can auto-
            cycle through bets + simulated chat. Hidden in compact
            grid mode and when there are no traders yet. */}
        {!compact && (market.topTraders?.length ?? 0) > 0 ? (
          <DensityBlock topTraders={market.topTraders ?? []} />
        ) : null}

        {/* ─── Live activity scroll ──────────────────────────
            Auto-cycling feed of real bet activity interleaved
            with category-keyed mock commentary. Matches the
            scrolling user-comment column Polymarket runs alongside
            each market's chart. Hidden in compact mode — the
            grid tile is too short to host a meaningful scroll. */}
        {!compact && (
          <LiveActivityScroll
            marketId={market.id}
            category={market.category}
            recentActivity={market.recentActivity ?? []}
            demo={demo}
          />
        )}
      </div>

      {/* Bet modal — portalled to document.body so it escapes the
          live-room frame's containing-block. Only renders something
          when an outcome is selected; the open boolean drives the
          fade/scale animation inside the modal. */}
      {openOutcome && (
        <PredictionBetModal
          open={!!betOutcomeId}
          marketId={market.id}
          question={market.question}
          outcome={openOutcome}
          thesis={!!market.thesis}
          onClose={() => setBetOutcomeId(null)}
          onSuccess={(result) => {
            applyBetSuccess(result.market.outcomes, {
              stake: result.stakeUsdc,
              shares: result.shares,
              outcomeLabel: openOutcome.label,
            });
          }}
        />
      )}
      {/* Parimutuel bet sheet — V3 markets only. */}
      {isParimutuel && (
        <ParimutuelBetSheet
          open={pmSide !== null}
          onClose={() => setPmSide(null)}
          marketId={market.id}
          question={market.question}
          side={pmSide ?? "YES"}
          currency={market.currency ?? "SOL"}
          poolYesRaw={poolYesRaw}
          poolNoRaw={poolNoRaw}
          totalFeeBps={pmFeeBps}
          onPlaced={handlePlaceBet}
        />
      )}
    </article>
  );
}

/* ── Building blocks ─────────────────────────────────────────── */

/** Prominent YES/NO bet button for the compact card (Polymarket-style):
 *  a filled, tinted pill showing the outcome label + probability. Tappable
 *  to open the bet sheet when `onBet` is set (stops propagation so the
 *  card's select/pin click still fires on the rest of the surface);
 *  display-only otherwise. YES = green, NO = rose. */
function OutcomeButton({
  label,
  pct,
  tone,
  onBet,
}: {
  label: string;
  pct: number;
  tone: "yes" | "no";
  onBet?: () => void;
}) {
  const Tag = onBet ? "button" : "div";
  return (
    <Tag
      type={onBet ? "button" : undefined}
      onClick={
        onBet
          ? (e: React.MouseEvent) => {
              e.stopPropagation();
              onBet();
            }
          : undefined
      }
      aria-label={onBet ? `Bet ${label} at ${pct}%` : `${label} ${pct}%`}
      className={cn(
        "flex h-11 items-center justify-center gap-1.5 rounded-xl border font-extrabold transition",
        tone === "yes"
          ? "border-green-400/45 bg-green-500/15 text-green-300"
          : "border-rose-400/45 bg-rose-500/15 text-rose-300",
        onBet &&
          "cursor-pointer active:scale-[0.98] " +
            (tone === "yes" ? "hover:bg-green-500/25" : "hover:bg-rose-500/25")
      )}
    >
      <span className="truncate text-[12px] uppercase tracking-wide">
        {label}
      </span>
      <span className="text-[15px] tabular-nums">{pct}%</span>
    </Tag>
  );
}

/** Tiny sparkline path builder for the compact card's image-edge
 *  chart (prices are 0..1). Returns null when there aren't enough
 *  points so the card simply omits the sparkline. */
function buildCompactSpark(
  pts: number[]
): { line: string; area: string; w: number; h: number } | null {
  const clean = pts.filter((p) => Number.isFinite(p));
  if (clean.length < 2) return null;
  const w = 100;
  const h = 28;
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const range = Math.max(0.0001, max - min);
  const stepX = w / (clean.length - 1);
  const coords = clean.map((p, i) => [i * stepX, h - ((p - min) / range) * h] as const);
  const line = coords
    .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
    .join(" ");
  return { line, area: `${line} L ${w} ${h} L 0 ${h} Z`, w, h };
}

/** Compact count formatter for the card's hearts/diamonds. */
function formatCount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString();
}

function OutcomeChip({
  label,
  pct,
  tone,
}: {
  label: string;
  pct: number;
  tone: "yes" | "no";
}) {
  // Polymarket-style probability chips. Percentage size bumped
  // (22 → 24px) so the YES/NO read carries more visual weight,
  // matching Polymarket's typography hierarchy. The big bet
  // buttons below still dominate the action hierarchy because
  // their tinted background + hover lift give them more presence
  // than these display-only chips.
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border px-3 py-2.5",
        tone === "yes"
          ? "bg-blue-500/10 border-blue-400/35"
          : "bg-rose-500/10 border-rose-400/35"
      )}
    >
      <span
        className={cn(
          "text-[24px] font-extrabold leading-none tabular-nums tracking-tight",
          tone === "yes" ? "text-blue-300" : "text-rose-300"
        )}
      >
        {pct}%
      </span>
      <span className="mt-1 text-[10px] uppercase tracking-wider text-white/90 font-bold">
        {label}
      </span>
    </div>
  );
}

/** Single-line news snippet for BINARY cue cards. Source chip +
 *  source name + age + truncated headline. Reads as one tight
 *  row beneath the bet buttons so the card surfaces "what's
 *  driving this market right now" without crowding the density
 *  block below. Mock data per category — slot drops in real
 *  pipeline data when it ships. */
function CardNewsSnippet({ category, demo }: { category: string; demo: boolean }) {
  // Fabricated headline with a real-outlet byline (see mockNews.ts) —
  // the viewer's demo switch only; never rendered as real content off.
  const item = firstNewsItem(category, demo);
  if (!item) return null;
  return (
    <div className="flex items-center gap-2 px-1">
      <span
        className={cn(
          "shrink-0 inline-flex items-center justify-center h-4 w-4 rounded-sm text-[8px] font-extrabold leading-none",
          newspaperIconForSource(item.source)
        )}
      >
        {item.source.slice(0, 1)}
      </span>
      <span className="text-[10px] text-white/70 font-bold shrink-0">
        {item.source}
      </span>
      <span className="text-[10px] text-white/40 shrink-0">·</span>
      <span className="text-[10px] text-white/40 shrink-0">
        {formatNewsAge(item.ageHours)}
      </span>
      <span className="text-[11px] text-white/90 truncate flex-1 min-w-0">
        {item.headline}
      </span>
    </div>
  );
}

/** Top-traders mini strip — the density block beneath the action
 *  buttons on every cue card. Renders as a single translucent
 *  plate so the rows sit on a clean dark base even on bright hero
 *  images. Slice 4D split the old "Recent" half out into a
 *  dedicated <LiveActivityScroll /> that auto-cycles — this
 *  block stays static so it doesn't fight the scroll for
 *  attention. */
function DensityBlock({
  topTraders,
}: {
  topTraders: CardTraderPreview[];
}) {
  if (topTraders.length === 0) return null;
  return (
    <div className="rounded-lg bg-black/55 backdrop-blur-sm border border-white/8 px-2.5 py-2 space-y-1">
      <div className="text-[9px] uppercase font-extrabold tracking-wider text-white/55">
        Top traders
      </div>
      <div className="space-y-1">
        {topTraders.map((t) => (
          <TraderRow key={t.username} trader={t} />
        ))}
      </div>
    </div>
  );
}

/* ── Live activity scroll ──────────────────────────────────────
 *
 * Auto-cycling list of activity items on the cue card. Mirrors
 * the scrolling user-commentary column Polymarket runs alongside
 * each market chart — a "this market is alive RIGHT NOW" surface
 * that pulls real bet activity from the bundled /open response
 * and interleaves it with category-keyed mock chat so the rail
 * still feels populated on markets with thin actual flow.
 *
 * Behavior:
 *   - Pool is the union of real recent bets + a deterministic
 *     per-market sample of MOCK_CHAT_BY_CATEGORY entries.
 *   - Pool size capped so we don't blow out the card; first item
 *     is always the most recent real bet (when present).
 *   - A 3.5s interval advances a head index — three items are
 *     visible at any time. Older rows fade as they slide up.
 *   - When the pool has fewer than 4 items, the cycle is paused
 *     so the list isn't visibly jittery on quiet markets.
 */
const MOCK_CHAT_BY_CATEGORY: Record<string, string[]> = {
  POLITICS: [
    "polls just shifted hard",
    "ground game looking decisive",
    "fundraising gap closing fast",
    "this is closer than the markets think",
    "expect movement after Tuesday",
  ],
  CRYPTO: [
    "loading up at this level",
    "TA is screaming bullish",
    "max pain in 4 hours",
    "whales accumulating on chain",
    "this is the dip",
  ],
  SPORTS: [
    "starting lineup just dropped",
    "weather is gonna swing this",
    "sharps are all over the under",
    "line moved 2 points already",
    "betting against this is free money",
  ],
  ENTERTAINMENT: [
    "leaked numbers point higher",
    "buzz is real this week",
    "underdog energy on this one",
    "trades looking smart",
  ],
  TECH: [
    "ship date keeps slipping",
    "internal demo confirms it",
    "investors clearly pricing it in",
    "competition pivoted last week",
  ],
  FINANCE: [
    "rates path is gonna be the tell",
    "credit spreads quietly tightening",
    "consensus is wrong here",
    "macro setup looks clear",
  ],
  CULTURE: [
    "narrative is shifting fast",
    "underrated by the consensus",
    "this gets reflexive at some point",
  ],
  GENERAL: [
    "alpha hiding in plain sight",
    "this market is mispriced",
    "easy fade",
    "set and forget",
  ],
};

const MOCK_CHAT_USERNAMES = [
  "nightshade",
  "stormrider",
  "calypsa",
  "voltage",
  "junipr",
  "rookwave",
  "marina_q",
  "ToastGato",
  "Reflecting-Gravity",
];

interface ScrollItem {
  key: string;
  kind: "bet" | "comment";
  username: string;
  text: string;
  tone: "yes" | "no" | "neutral";
}

function LiveActivityScroll({
  marketId,
  category,
  recentActivity,
  demo,
}: {
  marketId: string;
  category: string;
  recentActivity: CardActivityPreview[];
  /** The viewer's demo switch, from LivePredictionCard. */
  demo: boolean;
}) {
  // Build the cycling pool. Real bets first (newest at index 0),
  // then mock comments sampled deterministically by marketId so
  // every refresh shows the same backdrop for a given market.
  const pool = useMemo<ScrollItem[]>(() => {
    const items: ScrollItem[] = [];
    recentActivity.slice(0, 3).forEach((a, i) => {
      items.push({
        key: `bet-${a.username}-${a.createdAt}-${i}`,
        kind: "bet",
        username: a.username,
        text: `bought ${formatUsdc(a.stakeUsdc)} ${a.side}`,
        tone: a.side === "YES" ? "yes" : "no",
      });
    });
    // Canned commentary from invented usernames is demo-switch-only — same
    // gate as CardNewsSnippet above. With demo off the pool is real
    // bets only; the <4-item pause below keeps quiet markets static
    // instead of cycling fake social proof between real bet rows.
    if (demo) {
      const comments =
        MOCK_CHAT_BY_CATEGORY[category] ??
        MOCK_CHAT_BY_CATEGORY.GENERAL ??
        [];
      // Deterministic per-market shuffle seed so the comment order
      // is stable across renders. Otherwise a re-render would jump
      // mid-cycle.
      let seed = 0;
      for (let i = 0; i < marketId.length; i++) {
        seed = (seed * 31 + marketId.charCodeAt(i)) >>> 0;
      }
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
      comments.forEach((c, i) => {
        const username =
          MOCK_CHAT_USERNAMES[
            Math.floor(rand() * MOCK_CHAT_USERNAMES.length)
          ];
        items.push({
          key: `comment-${marketId}-${i}`,
          kind: "comment",
          username,
          text: c,
          tone: "neutral",
        });
      });
    }
    return items;
  }, [marketId, category, recentActivity, demo]);

  const [head, setHead] = useState(0);
  // Viewport gate (perf, 2026-07-26): a feed can mount dozens of these
  // cards, and each ticker used to hold its own 3.5s interval whether or
  // not the card was anywhere near the screen. The rotation now runs only
  // while the ticker is visible — off-screen cards freeze on their last
  // frame and resume when scrolled back in.
  const tickerRef = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = tickerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setOnScreen(true); // no observer support — behave as before
      return;
    }
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (pool.length < 4 || !onScreen) return;
    const id = setInterval(() => {
      setHead((h) => (h + 1) % pool.length);
    }, 3500);
    return () => clearInterval(id);
  }, [pool.length, onScreen]);

  if (pool.length === 0) return null;
  const visibleCount = Math.min(3, pool.length);
  const visible: ScrollItem[] = [];
  for (let i = 0; i < visibleCount; i++) {
    visible.push(pool[(head + i) % pool.length]);
  }

  return (
    <div
      ref={tickerRef}
      className="rounded-lg bg-black/55 backdrop-blur-sm border border-white/8 px-2.5 py-2 space-y-1"
    >
      <div className="flex items-center gap-1.5 text-[9px] uppercase font-extrabold tracking-wider text-white/55">
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75 animate-ping" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-rose-400" />
        </span>
        Live activity
      </div>
      <div className="space-y-0.5">
        {visible.map((item, i) => (
          <div
            key={`${item.key}-slot-${i}`}
            className="flex items-center gap-1.5 text-[10px] transition-opacity duration-300"
            style={{ opacity: 1 - i * 0.22 }}
          >
            <MiniAvatar username={item.username} avatarUrl={null} />
            <span className="font-bold text-white truncate shrink-0 max-w-[80px]">
              @{item.username}
            </span>
            {item.kind === "bet" ? (
              <span
                className={cn(
                  "font-bold tabular-nums truncate",
                  item.tone === "yes"
                    ? "text-blue-300"
                    : "text-orange-300"
                )}
              >
                {item.text}
              </span>
            ) : (
              <span className="text-white/65 italic truncate flex-1 min-w-0">
                "{item.text}"
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function TraderRow({ trader }: { trader: CardTraderPreview }) {
  const negative = trader.pnlPct < 0;
  const sign = trader.pnlPct >= 0 ? "+" : "";
  return (
    <div className="flex items-center gap-1.5 text-[10px]">
      <MiniAvatar username={trader.username} avatarUrl={trader.avatarUrl} />
      <span className="font-bold text-white truncate flex-1 min-w-0">
        @{trader.username}
      </span>
      <span
        className={cn(
          "text-[8px] uppercase font-extrabold tracking-wider px-1 py-px rounded",
          trader.side === "YES"
            ? "bg-blue-500/20 text-blue-300"
            : "bg-orange-500/20 text-orange-300"
        )}
      >
        {trader.side}
      </span>
      <span className="font-bold text-white tabular-nums w-12 text-right">
        {formatUsdc(trader.stakeUsdc)}
      </span>
      <span
        className={cn(
          "tabular-nums font-bold w-10 text-right",
          negative ? "text-red-300" : "text-green-300"
        )}
      >
        {sign}
        {trader.pnlPct.toFixed(0)}%
      </span>
    </div>
  );
}

function ActivityRow({ item }: { item: CardActivityPreview }) {
  return (
    <div className="flex items-center gap-1.5 text-[10px]">
      <MiniAvatar username={item.username} avatarUrl={item.avatarUrl} />
      <span className="font-bold text-white truncate flex-1 min-w-0">
        @{item.username}
      </span>
      <span
        className={cn(
          "tabular-nums font-bold",
          item.side === "YES" ? "text-blue-300" : "text-orange-300"
        )}
      >
        {formatUsdc(item.stakeUsdc)} {item.side}
      </span>
      <span className="text-white/45 tabular-nums w-8 text-right">
        {formatRelative(item.createdAt)}
      </span>
    </div>
  );
}

/** 21px avatar (14px base +50%) — uses the real image when
 *  present, falls back to a side-neutral monogram tile. Square
 *  with rounded corners + a blue accent ring (#60a5fa) that
 *  stays consistent across every prediction-markets surface
 *  (chat, traders, activity). The ring intentionally sits OUT
 *  of the chart palette family (which is green) so that PFPs
 *  stand out against the green chart line they overlay. */
function MiniAvatar({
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
        className="h-[21px] w-[21px] shrink-0 rounded-md object-cover bg-ink-900 ring-1 ring-blue-400/70"
      />
    );
  }
  const initial = (username[0] ?? "?").toUpperCase();
  return (
    <span className="h-[21px] w-[21px] shrink-0 rounded-md bg-ink-700 inline-flex items-center justify-center text-[10px] font-bold text-ink-200 ring-1 ring-blue-400/70">
      {initial}
    </span>
  );
}

function formatRelative(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const diff = Date.now() - t;
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

// Polymarket-style palette, now on the Sigma-green primary so the
// chart sits in the same color family as Diamond Rewards + the
// Geopolitics map. Index 0 is the "primary" — used for chart fill
// gradient + activity marker YES side. Index 1 is "secondary" —
// used for activity marker NO side on binary markets. The orange
// secondary still contrasts cleanly with green (warm vs cool) so
// binary markets read at-a-glance without any pair fighting on the
// saturation wheel. Multi-outcome markers keep rotating through
// violet/teal/amber/pink so longer-tail markets stay distinguishable.
const CARD_LINE_COLORS = [
  "#4ade80", // green-400  — primary (binary YES, multi leader)
  "#fb923c", // orange-400 — secondary (binary NO, multi #2)
  "#a78bfa", // violet-400
  "#2dd4bf", // teal-400
  "#fbbf24", // amber-400
  "#f472b6", // pink-400
] as const;
const PRIMARY_LINE = CARD_LINE_COLORS[0];
const SECONDARY_LINE = CARD_LINE_COLORS[1];

interface CardChartLine {
  outcomeId: string;
  label: string;
  color: string;
  path: string;
  points: Array<{ x: number; y: number }>;
}

/** Builds N line paths + projected positions for the activity
 *  markers, all in the shared viewBox 1000×240. BINARY/SPORTS/
 *  CRYPTO_MICRO render only the first line; MULTI_OUTCOME renders
 *  up to CARD_LINE_COLORS.length lines (capped at 6 for visual
 *  clarity). Empty series falls back to a single procedural line with
 *  the viewer's demo switch on, or a flat line at `flatPrice` (the
 *  leader's current price) with it off — no invented history. */
function buildCardChartProjection(
  marketId: string,
  marketType: LiveMarketType,
  seriesArr: CardChartSeries[] | undefined,
  activity: CardActivityPreview[] | undefined,
  demo: boolean,
  flatPrice: number
): {
  lines: CardChartLine[];
  markerPositions: Array<{ x: number; y: number }>;
} {
  const VIEW_W = 1000;
  const VIEW_H = 240;
  const activityList = (activity ?? []).slice(0, 3);
  // No-history fallback. Demo: the seeded walk. Real: flat at the current
  // price (the price has no recorded movement to draw), or no line at all
  // when even that is unknown.
  const flatY = (1 - Math.max(0, Math.min(1, flatPrice))) * VIEW_H;
  const fallbackPath = demo
    ? generateSparkline(marketId, 56, VIEW_W, VIEW_H)
    : Number.isFinite(flatPrice)
      ? `M 0 ${flatY.toFixed(1)} L ${VIEW_W} ${flatY.toFixed(1)}`
      : null;
  const fallbackLines: CardChartLine[] = fallbackPath
    ? [
        {
          outcomeId: "fallback",
          label: "",
          color: CARD_LINE_COLORS[0],
          path: fallbackPath,
          points: [],
        },
      ]
    : [];

  // Which series count to draw. Multi-outcome shows all (capped);
  // every other type shows only the first.
  const all = seriesArr ?? [];
  const visible =
    marketType === "MULTI_OUTCOME"
      ? all.slice(0, CARD_LINE_COLORS.length)
      : all.slice(0, 1);

  // Hands-up case: no real points anywhere → procedural fallback.
  const totalPoints = visible.reduce(
    (sum, s) => sum + s.points.length,
    0
  );
  if (totalPoints < 2) {
    return { lines: fallbackLines, markerPositions: [] };
  }

  // Shared X domain across all visible series + any activity
  // timestamps that landed past the latest snapshot.
  let minT = Infinity;
  let maxT = -Infinity;
  for (const s of visible) {
    for (const p of s.points) {
      const t = new Date(p.t).getTime();
      if (Number.isFinite(t)) {
        if (t < minT) minT = t;
        if (t > maxT) maxT = t;
      }
    }
  }
  for (const a of activityList) {
    const t = new Date(a.createdAt).getTime();
    if (Number.isFinite(t)) {
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
  }
  if (!Number.isFinite(minT) || !Number.isFinite(maxT)) {
    return { lines: fallbackLines, markerPositions: [] };
  }
  if (minT === maxT) maxT = minT + 1;

  const projectX = (t: number) =>
    ((t - minT) / (maxT - minT)) * VIEW_W;
  const projectY = (p: number) => {
    const clamped = Math.max(0, Math.min(1, p));
    return (1 - clamped) * VIEW_H;
  };

  const lines: CardChartLine[] = visible.map((s, i) => {
    const projectedPoints = s.points.map((pt) => {
      const t = new Date(pt.t).getTime();
      const p = Number(pt.price);
      return {
        x: Number.isFinite(t) ? projectX(t) : 0,
        y: Number.isFinite(p) ? projectY(p) : VIEW_H / 2,
      };
    });
    const path = projectedPoints.length
      ? projectedPoints
          .map(
            (pt, j) =>
              `${j === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`
          )
          .join(" ")
      : "";
    return {
      outcomeId: s.outcomeId,
      label: s.label,
      color: CARD_LINE_COLORS[i] ?? CARD_LINE_COLORS[0],
      path,
      points: projectedPoints,
    };
  });

  // Marker Y comes from the FIRST line's series at the nearest
  // timestamp (markers sit on the leader's curve). The X comes
  // from projecting their createdAt onto the shared domain. Fresh
  // bets that landed after the latest snapshot get pinned just
  // inside the right edge so they don't fall off the canvas.
  const firstLinePoints = visible[0]?.points ?? [];
  const markerPositions = activityList.map((a) => {
    const t = new Date(a.createdAt).getTime();
    const x = Number.isFinite(t)
      ? Math.max(20, Math.min(VIEW_W - 20, projectX(t)))
      : VIEW_W * 0.85;
    const nearest =
      firstLinePoints.find(
        (pt) => Math.abs(new Date(pt.t).getTime() - t) < 1000
      )?.price ??
      firstLinePoints[firstLinePoints.length - 1]?.price ??
      "0.5";
    const y = projectY(Number(nearest));
    return { x, y };
  });

  return { lines, markerPositions };
}

/** Compact stake label for chart markers — `+$5K` rather than
 *  `+$5000` so the pill stays narrow at small viewBox scale. */
function formatStakeShort(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

/** Marker X positions inside the card's 1000×240 viewBox. Newest
 *  marker (index 0) sits at ~85% width; older markers stack to
 *  the left at evenly-spaced beats. Single-marker case parks at
 *  85% so it doesn't look randomly placed. */
function computeCardMarkerPositions(count: number): Array<{ x: number; y: number }> {
  if (count <= 0) return [];
  if (count === 1) return [{ x: 850, y: 120 }];
  const positions: Array<{ x: number; y: number }> = [];
  // Newest at index 0 → rightmost. Last index → leftmost. Span
  // ~60% of the viewBox width.
  const xStart = 350;
  const xEnd = 870;
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    // Reverse so index 0 (newest) lands at xEnd.
    const x = xEnd - (xEnd - xStart) * t;
    positions.push({ x, y: 120 });
  }
  return positions;
}

/** Tiny username-hash → Y offset so co-located markers don't sit
 *  on a perfect horizontal line. Range: -45..+45 px in the
 *  240-height viewBox. */
function hashOffset(username: string): number {
  let h = 0;
  for (let i = 0; i < username.length; i++) {
    h = (h * 31 + username.charCodeAt(i)) >>> 0;
  }
  return ((h % 90) - 45);
}

/** Vertical outcome list for MULTI_OUTCOME markets. Each row:
 *  small color swatch (matching the chart's per-outcome line color)
 *  + label + horizontal share bar + big percent on the right.
 *  Polymarket-reference: this is the Eurovision-style vertical
 *  list. No inline bet buttons — multi-outcome trade happens in
 *  the right rail or detail modal where there's room. */
function MultiOutcomeBlock({
  outcomes,
}: {
  outcomes: LivePredictionCardOutcome[];
}) {
  // Match the chart's CARD_LINE_COLORS so the swatch next to each
  // outcome row visually anchors to the corresponding chart line.
  const palette = [...CARD_LINE_COLORS];
  const sorted = [...outcomes].sort(
    (a, b) => Number(b.currentPrice) - Number(a.currentPrice)
  );
  // Polymarket-style outcome rows — generous row gap, bigger
  // outcome label so the question + outcomes form a clean visual
  // hierarchy. We keep the colored progress bar (our visual
  // signature versus Polymarket's text-only rows) but it sits
  // adjacent to the percentage so the row reads outcome → bar →
  // percentage left-to-right without crowding.
  return (
    <div className="space-y-2">
      {sorted.slice(0, 5).map((o, i) => {
        const pct = pricePct(o.currentPrice);
        return (
          <div key={o.id} className="flex items-center gap-2.5">
            <span
              className="inline-block h-2 w-2 rounded-sm shrink-0"
              style={{ backgroundColor: palette[i % palette.length] }}
            />
            <span className="flex-1 min-w-0 truncate text-[13px] font-bold text-white">
              {o.label}
            </span>
            <div className="w-14 h-1.5 rounded-full bg-white/10 overflow-hidden shrink-0">
              <div
                className="h-full transition-all duration-500"
                style={{
                  width: `${pct}%`,
                  backgroundColor: palette[i % palette.length],
                }}
              />
            </div>
            <span className="text-[13px] font-extrabold text-white tabular-nums w-9 text-right">
              {pct}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Two team-styled buttons for SPORTS markets. Uses the outcome's
 *  sportsTeamColorHex (when present) to tint the button + ring;
 *  falls back to neutral red/blue when missing. Each button is
 *  the trade trigger for that team — same modal path as BINARY.
 *  Sub-markets (Spread + Total) render below the team buttons
 *  as read-only chips for slice 3F — real betting on sub-markets
 *  is a follow-up that needs schema for sub-market outcomes. */
function SportsOutcomesBlock({
  outcomes,
  demo,
  onBet,
}: {
  outcomes: LivePredictionCardOutcome[];
  /** The viewer's demo switch: the derived spread/total chips are demo
   *  dressing (no SportsSubMarket schema), hidden with it off. */
  demo: boolean;
  onBet: (outcome: LivePredictionCardOutcome) => void;
}) {
  // Sub-market mock values — derived from the team color so each
  // sports card gets a coherent (if deterministic) sub-market
  // display. Real values land when the SportsSubMarket schema
  // ships in a follow-up; for now this lets the card surface the
  // Spread/Total affordance Polymarket-style without dummy hand-
  // wiring per market.
  const subMarkets = useMemo(
    () => deriveMockSportsSubMarkets(outcomes),
    [outcomes]
  );

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {outcomes.slice(0, 2).map((o) => {
          const pct = pricePct(o.currentPrice);
          const color = o.sportsTeamColorHex ?? "#94a3b8";
          return (
            <button
              key={o.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onBet(o);
              }}
              className="h-14 rounded-xl border-2 text-white font-extrabold uppercase tracking-wider transition-all duration-150 flex flex-col items-center justify-center gap-0.5 hover:brightness-125 hover:-translate-y-px hover:shadow-md active:scale-[0.97]"
              style={{
                borderColor: color,
                backgroundColor: `${color}30`,
              }}
            >
              <span className="text-[12px] truncate max-w-full px-2">
                {o.sportsTeamName ?? o.label}
              </span>
              <span className="text-[10px] tabular-nums opacity-80">
                {pct}%
              </span>
            </button>
          );
        })}
      </div>

      {/* Spread + Total sub-markets — Polymarket-style chip pair.
          Read-only for slice 3F; real per-side betting needs a
          SportsSubMarket schema addition. Derived values, so demo
          switch only. */}
      {demo && (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-black/40 backdrop-blur-sm border border-white/10 px-2 py-1.5">
            <div className="text-[9px] uppercase tracking-wider text-white/55 font-bold">
              Spread
            </div>
            <div className="flex items-center justify-between text-[11px] font-bold text-white mt-0.5 tabular-nums">
              <span className="truncate">{subMarkets.spread.away}</span>
              <span className="truncate text-right">
                {subMarkets.spread.home}
              </span>
            </div>
          </div>
          <div className="rounded-lg bg-black/40 backdrop-blur-sm border border-white/10 px-2 py-1.5">
            <div className="text-[9px] uppercase tracking-wider text-white/55 font-bold">
              Total
            </div>
            <div className="flex items-center justify-between text-[11px] font-bold text-white mt-0.5 tabular-nums">
              <span>O {subMarkets.total}</span>
              <span>U {subMarkets.total}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Deterministic mock spread + total values keyed off the team
 *  short codes. Returns sub-market values that LOOK plausible
 *  (Pistons +3.5 / Cavaliers -3.5, total 201.5) so the chip
 *  pair has content during design review. Real values land when
 *  the SportsSubMarket schema ships. */
function deriveMockSportsSubMarkets(outcomes: LivePredictionCardOutcome[]): {
  spread: { away: string; home: string };
  total: string;
} {
  const a = outcomes[0];
  const b = outcomes[1];
  if (!a || !b) {
    return { spread: { away: "—", home: "—" }, total: "—" };
  }
  // Spread sized off the price gap — wider gap = bigger spread.
  const gap = Math.abs(
    Number(a.currentPrice) - Number(b.currentPrice)
  );
  const spreadPts = Math.max(1.5, Math.round(gap * 30) / 2);
  // Direction: favorite (lower price for the underdog convention
  // is reversed here — higher YES probability = favorite).
  const aIsFavorite = Number(a.currentPrice) >= Number(b.currentPrice);
  const teamA = (a.sportsTeamName ?? a.label).slice(0, 3).toUpperCase();
  const teamB = (b.sportsTeamName ?? b.label).slice(0, 3).toUpperCase();
  return {
    spread: aIsFavorite
      ? { away: `${teamA} -${spreadPts}`, home: `${teamB} +${spreadPts}` }
      : { away: `${teamA} +${spreadPts}`, home: `${teamB} -${spreadPts}` },
    // Total — fixed-ish but with a small per-card variance so
    // every sports card doesn't show 201.5.
    total: (200 + Math.round(gap * 50)).toFixed(1),
  };
}

/** CRYPTO_MICRO outcome block. Shows the asset + "Price to Beat /
 *  Current / Ends in" header strip and the two side buttons in
 *  multiplier style. Trade is disabled here until the price-feed
 *  worker lands in slice 2F — the seed market just exercises the
 *  visual treatment. */
function CryptoMicroBlock({
  outcomes,
  demo,
}: {
  outcomes: LivePredictionCardOutcome[];
  /** The viewer's demo switch: the price-to-beat and countdown are
   *  hardcoded samples (no price feed yet) — an em dash with it off. */
  demo: boolean;
}) {
  const [up, down] = outcomes;
  const upPct = pricePct(up?.currentPrice);
  const downPct = pricePct(down?.currentPrice);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between rounded-lg bg-black/40 backdrop-blur-sm border border-white/10 px-3 py-2">
        <div className="flex flex-col">
          <span className="text-[9px] uppercase tracking-wider text-white/55 font-bold">
            Price to beat
          </span>
          <span className="text-[14px] font-extrabold text-white tabular-nums">
            {demo ? "$189.40" : "—"}
          </span>
        </div>
        <div className="flex flex-col items-end">
          <span className="text-[9px] uppercase tracking-wider text-white/55 font-bold">
            Closes in
          </span>
          <span className="text-[14px] font-extrabold text-amber-300 tabular-nums">
            {demo ? "4:08" : "—"}
          </span>
        </div>
      </div>
      {/* Polymarket-style Up/Down. Soft tinted fills + 1px border
          instead of the saturated -700 solid blocks the earlier
          slice shipped (those read as Christmas red/green next to
          the rest of the dark Sigma chrome). Disabled state shown
          via reduced opacity + cursor-not-allowed rather than
          flatter colors — keeps the visual rhythm intact when the
          price-feed worker lands and the buttons go live. */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled
          className="h-12 rounded-xl border border-emerald-400/45 bg-emerald-500/12 text-emerald-200 font-extrabold uppercase tracking-wider flex flex-col items-center justify-center opacity-70 cursor-not-allowed"
          title="Crypto micro markets — wires up in slice 2F"
        >
          <span className="text-[12px]">{up?.label ?? "Up"}</span>
          <span className="text-[10px] opacity-80">{upPct}%</span>
        </button>
        <button
          type="button"
          disabled
          className="h-12 rounded-xl border border-rose-400/45 bg-rose-500/12 text-rose-200 font-extrabold uppercase tracking-wider flex flex-col items-center justify-center opacity-70 cursor-not-allowed"
          title="Crypto micro markets — wires up in slice 2F"
        >
          <span className="text-[12px]">{down?.label ?? "Down"}</span>
          <span className="text-[10px] opacity-80">{downPct}%</span>
        </button>
      </div>
    </div>
  );
}

/** Heart-only social counter for the card's bottom-right corner.
 *  Display-only (no toggle) — the actionable heart lives in the
 *  pinned-rail engagement row + expanded modal. Renders even at
 *  zero so the visual rhythm of the bottom row stays stable across
 *  the feed. Formats counts above 1k with a "k" suffix so the row
 *  doesn't push the #marketNumber out of the corner. */
function CardHeartCount({ count }: { count: number }) {
  const display =
    count >= 1_000 ? `${(count / 1_000).toFixed(1)}k` : String(count);
  return (
    <span
      className="inline-flex items-center gap-1 text-ink-400"
      aria-label={`${count} hearts`}
      title={`${count} hearts`}
    >
      <Heart size={11} strokeWidth={2} className="text-ink-400" />
      <span className="text-[10px] font-bold tabular-nums">{display}</span>
    </span>
  );
}

/** Pulsing red dot inside a small "LIVE" pill. Renders only when
 *  the market hasn't closed yet (closesAt > now). Same red-dot
 *  pulse convention live streams + Polymarket-style trading
 *  surfaces use to signal "active right now". Re-evaluates the
 *  open/closed boundary every minute via the same pattern as the
 *  card's closes-in stat. */
function LivePulseDot({ closesAt }: { closesAt: string }) {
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
      className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white text-[10px] uppercase font-extrabold tracking-wider"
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

function BetButton({
  tone,
  label,
  onClick,
}: {
  tone: "yes" | "no";
  label: string;
  onClick: (e: React.MouseEvent) => void;
}) {
  // Polymarket-style outline plates with refined hover/active
  // micro-interactions:
  //   • hover: tint deepens + 1px lift + soft shadow → tactile
  //     "this is clickable" affordance.
  //   • active: scale-[0.97] press-down acknowledgement so the
  //     button feels mechanically responsive on click.
  //   • brightness ramp pairs with the lift so the button reads
  //     as "lit up" mid-hover.
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-10 rounded-xl text-[12px] font-extrabold uppercase tracking-wider transition-all duration-150 border",
        "hover:-translate-y-px hover:shadow-md active:scale-[0.97]",
        tone === "yes"
          ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 hover:border-emerald-400/70 text-emerald-200 hover:text-emerald-100"
          : "bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/45 hover:border-rose-400/70 text-rose-200 hover:text-rose-100"
      )}
    >
      {label}
    </button>
  );
}

/* ── Formatters ──────────────────────────────────────────────── */

function pricePct(price?: string): number {
  if (!price) return 0;
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}

function formatUsdc(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

/** Polymarket-style natural-language closing copy for the card
 *  meta row. Returns short phrases like "Closes in 3h", "5d left",
 *  "Resolved" so the meta row stays compact at any market lifecycle
 *  stage. Pair with the per-market volume to read like
 *  "$24.3K Vol. · 5d left". */
function formatMarketTiming(closesAt: string): string {
  const diff = new Date(closesAt).getTime() - Date.now();
  if (!Number.isFinite(diff)) return "Active";
  if (diff <= 0) return "Resolved";
  const minutes = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days = Math.floor(diff / 86_400_000);
  if (minutes < 60) return `Closes in ${Math.max(1, minutes)}m`;
  if (hours < 24) return `Closes in ${hours}h`;
  if (days < 30) return `${days}d left`;
  const months = Math.floor(days / 30);
  return `${months}mo left`;
}

function formatTimeRemaining(closesAt: string): string {
  const diff = new Date(closesAt).getTime() - Date.now();
  if (diff <= 0) return "Closed";
  const d = Math.floor(diff / 86_400_000);
  const h = Math.floor((diff % 86_400_000) / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return "<1m";
}

/** Resolves the prominently-displayed market identifier. Uses the
 *  backend-provided `displayNumber` when present (e.g., "POL-0042"
 *  or "1042"); falls back to a deterministic short hash of the
 *  market id so cards always show *something* recognizable even
 *  before the backend assigns sequential numbers (see slice 4M
 *  architecture notes for the production schema plan). */
export function resolveDisplayNumber(
  id: string,
  displayNumber?: string | null
): string {
  if (displayNumber) return displayNumber;
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) >>> 0;
  }
  return String(h % 10000).padStart(4, "0");
}

/** Resolves the diamond-reward amount shown to users on each
 *  market card. Uses the backend-provided `diamondReward` when
 *  present (admin-configured per market); falls back to a
 *  deterministic per-market example value drawn from a fixed set
 *  of round reward amounts so the UI always communicates the
 *  reward incentive at a glance, even before the admin panel
 *  schema lands. Per-market variety (50 / 100 / 200 / 500 etc.)
 *  reads more realistically than a flat constant. */
export function resolveDiamondReward(
  id: string,
  demo: boolean,
  override?: number | null
): number {
  if (override != null && override > 0) return override;
  // With the viewer's demo switch off, an unconfigured market advertises
  // NO reward — the seeded chip promised '+N ◆' that no backend would
  // ever pay (the token cards' seedDiamonds contract, EngagementCounters).
  if (!demo) return 0;
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) >>> 0;
  }
  const REWARDS = [50, 75, 100, 150, 200, 250, 500] as const;
  return REWARDS[h % REWARDS.length];
}

/** Resolves the heart-engagement count shown on the pinned-card
 *  header. Uses the real value from the DB when present; falls
 *  back to a deterministic per-market example so the chip never
 *  shows a flat 0 on design surfaces before users have actually
 *  hearted anything. Production: real likes increment the count
 *  via the engagement endpoint shipped with Social Issue 1. */
export function resolveHeartCount(
  id: string,
  demo: boolean,
  override?: number | null
): number {
  if (override != null && override > 0) return override;
  // With the viewer's demo switch off, real markets show their REAL count
  // (0 included) — mirrors the token cards' seedHearts contract instead of
  // inventing 12–712 hearts on markets nobody has hearted.
  if (!demo) return 0;
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) >>> 0;
  }
  // Bucketed sample sizes so the variance reads naturally:
  // most markets land in the dozens to low hundreds, occasional
  // breakouts hit the high hundreds.
  const COUNTS = [12, 37, 84, 142, 218, 356, 489, 712] as const;
  return COUNTS[h % COUNTS.length];
}

function formatCategory(c: string): string {
  switch (c) {
    case "POLITICS":
      return "Politics";
    case "CRYPTO":
      return "Crypto";
    case "SPORTS":
      return "Sports";
    case "ENTERTAINMENT":
      return "Entertainment";
    case "TECH":
      return "Tech";
    case "CULTURE":
      return "Culture";
    case "GENERAL":
      return "General";
    default:
      return c;
  }
}

/* ── Deterministic sparkline ─────────────────────────────────── */

/** Generates a stable random-walk path keyed off the market id so
 *  the chart shape never reshuffles between renders. Walks slightly
 *  upward on average so the curve reads as "trending YES" by default.
 *  Lower-fidelity than the real chart that'll ship with live data,
 *  but visually indistinguishable at thumbnail scale. */
function generateSparkline(
  seed: string,
  points: number,
  width: number,
  height: number
): string {
  let s = 0;
  for (let i = 0; i < seed.length; i++) {
    s = (s * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  let y = height * 0.6;
  const out: string[] = [];
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * width;
    // Soft upward drift + jitter; clamped well inside the canvas so
    // peaks/troughs don't kiss the edges.
    y += (rand() - 0.48) * (height * 0.08);
    y = Math.max(height * 0.18, Math.min(height * 0.82, y));
    out.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return out.join(" ");
}

/* ── PredictionsTabContent ─────────────────────────────────────
 * Drop-in body for the PresalePanel's Predictions tab. Owns the
 * fetch lifecycle (initial GET on mount, no pagination yet — capped
 * server-side at 50) and wraps each card in the same snap-page
 * shell the Pump.Max feed uses. The parent passes the pinned-market
 * state + setter so tap-to-pin reflects across mounts.
 */
export function PredictionsTabContent({
  pinnedMarketIds,
  onTogglePin,
}: {
  /** IDs of markets currently pinned to the live room. The card
   *  shows a "Pinned" tag when its id is in this set. */
  pinnedMarketIds: Set<string>;
  /** Whole-card tap handler — toggles pin state in
   *  AudioSpaceLayout. Pass null/undefined to hide the pinning
   *  interaction entirely (e.g. for unauthenticated listeners). */
  onTogglePin?: (market: LivePredictionCardData) => void;
}) {
  const [markets, setMarkets] = useState<LivePredictionCardData[] | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/prediction-markets/open", {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error(`Status ${res.status}`);
        }
        const data = (await res.json()) as {
          ok?: boolean;
          markets?: LivePredictionCardData[];
        };
        if (cancelled) return;
        setMarkets(data.markets ?? []);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        // Surface the message inline; the empty state handles the
        // visual. We DON'T retry — the user can reopen the panel
        // to refetch.
        setError(err instanceof Error ? err.message : "Fetch failed");
        setMarkets([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (markets === null) {
    // Initial load — small spinner. Matches the loading feel of
    // the Pump.Max tab's empty-while-fetching state.
    return (
      <div className="flex-1 flex items-center justify-center text-ink-300">
        <Loader2 size={18} className="animate-spin" />
      </div>
    );
  }

  if (markets.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-8">
        <div className="max-w-sm text-center space-y-2">
          <h3 className="text-base font-bold text-white">
            No open markets yet
          </h3>
          <p className="text-sm text-ink-300">
            {error
              ? "Couldn't load markets. Reopen this drawer to try again."
              : "Suggested markets appear here once an admin approves them."}
          </p>
        </div>
      </div>
    );
  }

  return (
    // Snap shell mirrors the Pump.Max tab: full-height per card,
    // snap-start + snap-always so flicks always land on a card,
    // px-3 + pb-3 outer padding and mb-3 between cards for a thin
    // breathing band that doesn't fight the snap.
    <div className="flex-1 overflow-y-auto snap-y snap-mandatory px-3 pb-3">
      {markets.map((m) => (
        <div
          key={m.id}
          className="w-full h-full shrink-0 snap-start snap-always rounded-2xl overflow-hidden mb-3 last:mb-0"
        >
          <LivePredictionCard
            market={m}
            pinned={pinnedMarketIds.has(m.id)}
            onPin={onTogglePin ? () => onTogglePin(m) : undefined}
          />
        </div>
      ))}
    </div>
  );
}

