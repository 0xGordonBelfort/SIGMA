"use client";

// CreatorTokenCueCard — the LOCKED grid cue card for a creator token
// (V15 grammar, pump.fun-minimal): borderless 1:1 art + static green spark
// overlay (bottom 28%) + fading "+$N" buy ticker top-left + LIVE pill
// top-right when the creator is live; below (no card container): title
// row (15px/700 + ⋮), $TICKER, MC line (17px/800) with the 7-seg bonding
// LCD right-aligned on the SAME eyeline (user review 2026-07-16 — moved
// off the art), creator row (20px square pfp + @handle → profile),
// metrics row ◆ diamonds LEFT · ♥ hearts RIGHT. Graduated tokens hide
// the LCD.
//
// Card navigation → the app's real token destination: the new expanded
// trading view at /trade-view-v2/<mint>. See `tokenHref` below.

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { CircleDollarSign } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CONTRACT_GLYPHS,
  resolveTokenBadges,
} from "@/lib/launchpad/badges";
import { ChainPill } from "@/components/launchpad/ChainPill";
import { StockPairChip } from "@/components/launchpad/StockPairChip";
import { formatUsdCompact } from "@/lib/communities/format";
import { formatCount } from "@/lib/streams/format";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaMark } from "@/components/ui/SigmaMark";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import type { PresaleCueCardVM, TokenCueCardVM } from "@/lib/cuecards/types";
import { CueCardArt } from "./CueCardArt";
import { CueCardSpark } from "./CueCardSpark";
import { BuyTicker } from "./BuyTicker";
import { SevenSegLCD } from "./SevenSegLCD";
import { CueCardMenu } from "./CueCardMenu";
import { CueCardReactions, type HeartTapRects } from "./CueCardReactions";
import { CueCardStar } from "./CueCardStar";
import { CueAgeStamp } from "./CueAgeStamp";
import { CreatorRow } from "./CreatorRow";
import { CreatorProfileHoverBubble } from "./CreatorProfileHoverBubble";

// THE ONE TOKEN DESTINATION: the new redesigned expanded trading view, keyed
// by mint. No legacy branch (founder 2026-08-05: "Do not use any legacy or old
// trading view").
//
// This used to fork on `isLiveTerminal` and send everything to the Terminal's
// in-page `?v2=` view whenever the terminal data source was mock. That flag
// describes the TERMINAL's data source, not whether a given mint is real — so
// on a mock-source build it also swallowed the For You feed, whose rows come
// straight out of GET /api/launchpad/newest (real TokenLaunch rows). Tapping a
// creator token there landed on the old view even though the mint resolves
// perfectly on the new route.
//
// ⚠️ /trade-view-v2/[mint] 404s on a mint with no TokenLaunch row — that is its
// stated honesty contract, not a bug to route around. Every caller of this
// helper holds a row that came from the database (the feed, the creator-token
// timeline, a quoted launch on a post, the market quote composer), so the 404
// is unreachable from product surfaces. A dev fixture route that renders
// invented mints is the one place it can bite, and a 404 there is the honest
// answer rather than a silent fallback to a view we no longer ship.
export const tokenHref = (mint: string) =>
  `/trade-view-v2/${encodeURIComponent(mint)}`;

// LOCKED LCD colors (V15): green fill for live curves, blue for pre-sales.
export const LCD_GREEN = "rgba(74,222,128,.62)";
export const LCD_BLUE = "rgba(96,165,250,.62)";
export const GLOW_GREEN =
  "drop-shadow(0 0 6px rgba(74,222,128,0.3)) drop-shadow(0 1px 3px rgba(0,0,0,0.8))";
const GLOW_BLUE =
  "drop-shadow(0 0 6px rgba(96,165,250,0.3)) drop-shadow(0 1px 3px rgba(0,0,0,0.8))";

/** Minimal honest LaunchCardData for the Quote-Post Q-card embed. */
export function toQuotedLaunch(
  vm: TokenCueCardVM | PresaleCueCardVM
): LaunchCardData {
  const presale = vm.kind === "presale";
  return {
    mint: vm.mint,
    ticker: vm.ticker,
    name: vm.name,
    emoji: vm.ticker.slice(0, 1) || "🪙",
    imageUrl: vm.imageUrl,
    bannerUrl: null,
    tagline: "",
    creator: vm.creator.handle,
    kind: presale ? "max" : "fair",
    phase: presale ? "presale" : vm.graduated ? "graduated" : "live",
    priceUsd: 0,
    change24h: presale ? 0 : vm.change24hPct,
    marketCapUsd: presale ? 0 : (vm.marketCapUsd ?? 0),
    volumeUsd24h: 0,
    athUsd: null,
    diamondReward: null,
    heartCount: null,
    holders: 0,
    raisedSol: presale ? vm.raisedSol : null,
    graduationSol: presale ? vm.targetSol : 116,
    chartSeries: [],
    // The VM's REAL launch time — stamping "now" made the quote-composer
    // preview show a fresh "0m" age for days-old tokens while the posted
    // card showed the true age.
    launchedAt: vm.launchedAt ?? new Date().toISOString(),
    degen: false,
    degenUntil: null,
    presaleEndsAt: null,
    // The VM's own chain: the pill chain when it has one, else the launch's
    // pair chain — an EXTERNAL pair carries no pill (vm.chain undefined) but
    // must stay on its chain, or the quoted card draws a Solana pill on an
    // Ethereum token (2026-10-11). Presale VMs predate both fields and are
    // Solana (PUMP_MAX is Solana-only).
    chain: presale ? "solana" : (vm.chain ?? vm.pairChain ?? "solana"),
    // The RAW flags the card was given, carried through so the embedded
    // Q-card resolves the SAME badge set as the card it was quoted from.
    // Absent flags are false and an absent split stays absent — the resolver
    // reads a row with neither as PLAIN (T4); a presale carries nothing yet.
    features: {
      teamBps: presale ? undefined : vm.features?.teamBps,
      devBps: presale ? undefined : vm.features?.devBps,
      holdersBps: presale ? undefined : vm.features?.holdersBps,
      gold: Boolean(!presale && vm.features?.gold),
      bigRed: Boolean(!presale && vm.features?.bigRed),
      goldenHour: Boolean(!presale && vm.features?.goldenHour),
      tokenizedAgent: Boolean(!presale && vm.features?.tokenizedAgent),
      marketing: Boolean(!presale && vm.features?.marketing),
    },
    quoteAssetKey: (presale ? null : vm.features?.quoteAssetKey) ?? null,
    // Not on the VM — a quoted card does not carry Big Red's split or Gold's
    // hour, and inventing either here would be a figure nobody recorded.
    bigRedBuybackBps: null,
    goldHourUtc: null,
  };
}

/** Round 22 — the contract glyph slot, following the r16 board convention
 *  (TerminalTokenRow tier 3 renders the same pair): at most ONE launch-
 *  contract icon — the badge resolver's `contract` (Big Red when armed, else
 *  the Split glyph when the row carries its split or the legacy Gold flag,
 *  else none: a legacy plain row, the slot stays empty;
 *  docs/TOKEN_CONTRACTS_SPEC.md §6.1, T4) — plus the PAIR marker alongside (the
 *  STOCK chip for an equity quote,
 *  the USDC glyph for a stable; it's a pair flag, not a launch type). Compact
 *  13px bare glyphs in the board's tone colors + glow.
 *
 *  FOUNDER RULE 2026-08-03 — "on wider cue cards for tokens or callouts,
 *  show only one smart-contract icon in the top right; add a second icon
 *  only if paired with USDC — leave blank for Solana." So the cap is TWO
 *  glyphs, everywhere, and it is enforced HERE rather than per call site:
 *  slot 1 = the winning launch contract, slot 2 = the USDC pair marker and
 *  nothing else. A SOL-paired token leaves slot 2 empty on purpose — there
 *  is deliberately no ◎ SOL logo (that badge belongs to the DexScreener
 *  dense grid, which is a different, denser surface).
 *  The wide/timeline card previously passed an `all` flag here and rendered
 *  up to 4 contract icons + USDC (MEASURED on /preview?view=foryou: $WIF 3,
 *  $FWOG 3, $MICHI 2); that flag is gone so the rule cannot be re-opted out
 *  of by a future call site. */
export function CueFeatureGlyphs({
  features,
  chain,
  size = 13,
}: {
  features?: TokenCueCardVM["features"];
  /** The card's chain, when the VM carries one (the resolver's input). */
  chain?: TokenCueCardVM["chain"];
  /** Icon px size (default 13; the DEX-panel row passes 16 to match its ⋮). */
  size?: number;
}) {
  if (!features) return null;
  // Slot 1 — the resolver's ONE contract, or nothing. A legacy row with no
  // split, no Gold and no Big Red is PLAIN: its creator keeps the leg, so the
  // slot stays empty rather than wearing a glyph that would promise a
  // division, a reflection or a buyback the chain never pays. The chain
  // decides which leg the split divides (50 / 70), so the resolver is given
  // the card's chain when it has one and Solana otherwise.
  const badges = resolveTokenBadges({
    ...features,
    chain: chain ?? "solana",
  });
  const contract = badges.contract ? CONTRACT_GLYPHS[badges.contract] : null;
  // Slot 2 — the pair marker ONLY (founder rule above): STOCK for an equity
  // quote, the USDC glyph for a stable pair, blank for the native coin. The
  // Marketing and Agent badges are orthogonal to the destination and show on
  // the denser surfaces (board row, trading view, DEX grid, dashboard chips)
  // where the two-glyph cap does not apply.
  return (
    <span
      className="inline-flex items-center gap-1"
      data-testid="cue-feature-icons"
      data-contract={badges.contract ?? "plain"}
    >
      {contract ? (
        <span
          aria-label={contract.label}
          title={contract.label}
          className={cn("inline-flex", contract.cls)}
          style={{ filter: `drop-shadow(0 0 5px ${contract.glow})` }}
        >
          <contract.icon size={size} />
        </span>
      ) : null}
      {badges.stockPair ? (
        <StockPairChip variant="glyph" size={size} />
      ) : features.pairUsdc ? (
        <span
          aria-label="USDC pair"
          title="USDC pair"
          className="inline-flex text-sky-300"
          style={{ filter: "drop-shadow(0 0 5px rgba(56,189,248,0.55))" }}
        >
          <CircleDollarSign size={size} />
        </span>
      ) : null}
    </span>
  );
}

/** LIVE / PRESALE pill (top-right of the art). `rightClass` nudges it
 *  left when a corner chip (the round-19 watchlist ★) owns top-right. */
export function CuePill({
  label,
  presale = false,
  rightClass = "right-2",
}: {
  label: string;
  presale?: boolean;
  rightClass?: string;
}) {
  return (
    <span
      className={`absolute ${rightClass} top-2 inline-flex items-center gap-1.5 rounded-md bg-black/65 px-2 py-[3px] text-[10px] font-bold uppercase tracking-[0.08em] backdrop-blur-md ${
        presale ? "text-blue-300" : "text-white"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full motion-safe:animate-pulse ${
          presale ? "bg-blue-400" : "bg-green-400"
        }`}
      />
      {label}
    </span>
  );
}

/** Bonding/odds LCD. Two placements share the exact same treatment
 *  (7-seg component + glow idiom):
 *    • default — absolute bottom-right of the art (markets keep this);
 *    • inline  — right-aligned on a text row (user review 2026-07-16:
 *      token bonding % sits on the MC line, presale % on the SOL RAISED
 *      line), sized to the row's height via `height`. */
export function CueBondLCD({
  value,
  color,
  glow,
  testId,
  inline = false,
  height,
  scrim = false,
}: {
  value: string;
  color: string;
  glow: string;
  testId?: string;
  inline?: boolean;
  height?: number;
  /** Low-opacity black radial behind the digits (founder 2026-08-24 —
   *  the prediction card's odds LCD): keeps the metric legible over
   *  light/white art. Soft-edged, slightly larger than the digits, no
   *  hard box. Default off — every other mount is byte-identical. */
  scrim?: boolean;
}) {
  return (
    <span
      aria-hidden
      data-testid={testId ?? "bond-lcd"}
      data-value={value}
      className={
        inline
          ? "pointer-events-none shrink-0"
          : "pointer-events-none absolute bottom-2 right-[10px]"
      }
      style={{ filter: glow }}
    >
      {scrim && !inline && (
        // Painted FIRST (the digits are a later sibling, so they render
        // above without z-index games — a negative z here could slip
        // behind the art span).
        <span
          aria-hidden
          data-testid="bond-lcd-scrim"
          className="absolute -inset-x-4 -inset-y-3 rounded-full"
          style={{
            background:
              "radial-gradient(closest-side, rgba(0,0,0,0.5), rgba(0,0,0,0.26) 55%, rgba(0,0,0,0) 100%)",
          }}
        />
      )}
      <SevenSegLCD
        value={value}
        height={height ?? (inline ? 15 : 30)}
        color={color}
      />
    </span>
  );
}

/** Bonding-curve progress ring for the DEX-row art — the EXACT proven
 *  implementation from the Sigma Terminal quick-trade rows (TerminalTokenRow's
 *  BondingCurveFrame), copied verbatim so the animation + appearance match: a
 *  green rounded-rect trace begins at the bottom-LEFT corner (where the Sigma
 *  mark sits, glowing green once fully bonded) and fills as the bonding % updates
 *  (0.7s CSS transition on stroke-dashoffset). Rendered only pre-graduation. */
function ArtBondRing({ pct }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, pct));
  const complete = clamped >= 99.5;

  return (
    <>
      <svg
        viewBox="0 0 100 100"
        fill="none"
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {/* faint groove showing the full circuit still to fill */}
        <rect
          x="2"
          y="2"
          width="96"
          height="96"
          rx="8"
          className="stroke-white/10"
          strokeWidth="0.9"
        />
        {/* green progress trace — hairline ~1.2px stroke */}
        <rect
          x="2"
          y="2"
          width="96"
          height="96"
          rx="8"
          pathLength={100}
          transform="scale(1 -1) translate(0 -100)"
          strokeLinecap="round"
          strokeDasharray="100"
          className={cn(
            "drop-shadow-[0_0_1.5px_rgba(34,197,94,0.5)]",
            complete ? "stroke-green-300" : "stroke-green-400"
          )}
          strokeWidth="1.3"
          style={{
            strokeDashoffset: 100 - clamped,
            transition: "stroke-dashoffset 0.7s cubic-bezier(0.22,1,0.36,1)",
          }}
        />
      </svg>
      {/* Sigma mark anchored to the bottom-LEFT corner — the trace's
          start/finish point. Glows green once fully bonded. It sat
          bottom-right until the chain pill took that corner on every token
          graphic (spec §6.1); the rect above is mirrored vertically so the
          trace still starts where the mark is. Mirrors TerminalTokenRow's
          BondingCurveFrame, which moved the same way. */}
      <span
        className="pointer-events-none absolute -bottom-1 -left-1 z-[8] inline-flex rounded-md ring-1 ring-black/60"
        title={`${clamped.toFixed(0)}% bonded`}
      >
        <SigmaMark
          size={20}
          fill="#0a0a0a"
          stroke={complete ? "#86efac" : "#22c55e"}
          glyphFill={complete ? "#86efac" : "#22c55e"}
        />
      </span>
    </>
  );
}

export function CreatorTokenCueCard({
  vm,
  hearts,
  diamonds,
  hearted,
  onHeart,
  onDemoProfile,
  onToast,
  onOpen,
  hoverLift = true,
  onStar,
  layout = "grid",
  hideCreator = false,
  hideGlyphs = false,
  hideBond = false,
  chartMarginRight = 74,
  prominent = false,
  artOverlays = false,
}: {
  vm: TokenCueCardVM;
  hearts: number;
  diamonds: number;
  hearted: boolean;
  onHeart: (
    id: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
  onDemoProfile: (handle: string) => void;
  onToast: (msg: ReactNode) => void;
  /** Override the default Link navigation (/launchpad?token=<mint>) —
   *  the Sigma Terminal passes its own openToken (keeps the active tab
   *  in the URL + primes the entry cache). Thumb + title become buttons. */
  onOpen?: () => void;
  /** false → suppress the card's own hover translate (embedded inside a
   *  wrapper that already lifts, e.g. the Terminal's selection tile). */
  hoverLift?: boolean;
  /** Round 19: star-ADD reward (useCardEngagement.onStar) for the
   *  top-right watchlist ★ chip. The chip renders regardless. */
  onStar?: (
    id: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
  /** "grid" (default, vertical: art on top) vs "timeline" (horizontal:
   *  clean art square on the LEFT with only a status badge, content column
   *  on the RIGHT, reactions spanning the bottom) — the reposted-in-timeline
   *  layout. Reuses every primitive; only the arrangement changes. */
  layout?: "grid" | "timeline";
  /** Chrome overrides (defaults keep BOTH approved layouts untouched — every
   *  existing call site passes none of these, so nothing on screen moves).
   *  The Live Room DEX-panel row hides the in-card creator row, contract
   *  glyphs and bond LCD — it renders those itself, in the row — and nudges
   *  the middle chart rightward via a smaller right margin.
   *
   *  `hideCreator` and `hideBond` are honoured by the GRID layout too as of
   *  2026-08-05, for the For You Creators grid. That surface renders REAL
   *  launches, and both suppressions are honesty guards it already computed
   *  for the timeline rows:
   *    • hideCreator — a launch with no Sigma account has no profile to open,
   *      and the adapter marks such a creator `isReal: false`, which turns
   *      CreatorRow into a button that toasts "is a demo creator" about a
   *      real launch. Drawing nothing is the honest state.
   *    • hideBond — outside DEMO_MODE an unbacked bond % is the adapter's
   *      seeded invention, so the LCD is hidden rather than printing fiction.
   *  `hideGlyphs` and `chartMarginRight` remain TIMELINE-only: the grid card
   *  carries its glyphs inside CreatorRow's trailing slot and draws no
   *  middle chart at all. */
  hideCreator?: boolean;
  hideGlyphs?: boolean;
  hideBond?: boolean;
  /** The middle chart's right margin (px). Default 74; smaller shifts it right. */
  chartMarginRight?: number;
  /** TIMELINE-only: enlarge the title/ticker/24h/MC and vertically center them
   *  so a decluttered row (creator hidden) fills its real estate; the ticker
   *  stops truncating and shows full. Default false keeps the post-embed sizes. */
  prominent?: boolean;
  /** TIMELINE-only (DEX row): move the contract glyph + bond LCD ONTO the left
   *  art and add a hover-only overlay set — watchlist ★ top-left (float-up +
   *  diamond reward on add), contract glyph top-right, ◆ diamond counter
   *  bottom-left (the reward's flight target), bond % bottom-right. Needs the
   *  caller's real onStar + diamonds (useCardEngagement). Default false. */
  artOverlays?: boolean;
}) {
  const pfpRef = useRef<HTMLSpanElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const artWrapRef = useRef<HTMLDivElement>(null);
  // The creator's @handle — the star reward's creator-diamond target
  // (founder 2026-08-03). Null while `hideCreator` is on, in which case
  // CueCardStar falls back to the art.
  const handleRef = useRef<HTMLElement | null>(null);
  const href = tokenHref(vm.mint);
  const open = onOpen
    ? (e: { preventDefault(): void; stopPropagation(): void }) => {
        e.preventDefault();
        e.stopPropagation();
        onOpen();
      }
    : undefined;

  const thumbClass =
    "relative block aspect-square w-full cursor-pointer overflow-hidden rounded-xl bg-black transition-shadow duration-200 group-hover:shadow-[0_14px_34px_-18px_rgba(0,0,0,0.7)]";
  const thumbInner = (
    <>
      <span className="absolute inset-0 block transition-transform duration-300 ease-out group-hover:scale-[1.03]">
        <CueCardArt
          ticker={vm.ticker}
          motif={vm.motif}
          hue={vm.hue}
          imageUrl={vm.imageUrl}
          tag="thumb"
        />
      </span>
      <CueCardSpark ticker={vm.ticker} change24hPct={vm.change24hPct} />
      {/* Round-22 corner logic: live → LIVE pill owns the FAR-right top
          corner (kit default right-2) with the hover-star to its LEFT;
          not live → the star takes the far-right corner. */}
      {vm.creatorLive && <CuePill label="LIVE" />}
      <BuyTicker />
    </>
  );
  const titleClass =
    "min-w-0 flex-1 truncate text-left text-[15px] font-bold leading-[1.3] tracking-[-0.01em] text-white transition-colors hover:text-green-300";

  // ── TIMELINE (horizontal) layout — reposted in the For You feed ──────────
  // Same primitives as the grid card, re-arranged: a clean art SQUARE on the
  // left (only a status badge top-left — no star, no ⋮, no % on the art), the
  // content column on the right (name · $ticker+age · MC + bond% LCD · creator),
  // and NO reactions row — on the timeline the ♥/◆ pair lives in the
  // engagement strip rendered BELOW the card (the d49be19 de-dup rule),
  // so the card must not render its own or the metrics appear twice.
  if (layout === "timeline") {
    return (
      <article
        data-testid="creator-token-card"
        className="group relative min-w-0 text-left"
      >
        <div className="flex gap-3">
          {/* art square — the LIVE pill sits back in its TOP-LEFT corner
              (borderless, white text + green pulse dot) */}
          <div
            ref={artWrapRef}
            data-cue-art
            className="relative h-[108px] w-[108px] shrink-0 rounded-xl"
          >
            {/* Art IMAGE is clipped by its own span so the bonding-ring's Sigma
                mark can poke out of the bottom-right corner (matching the proven
                TerminalTokenRow graphic, whose wrapper isn't overflow-hidden). */}
            <span className="absolute inset-0 block overflow-hidden rounded-xl bg-black">
              <CueCardArt
                ticker={vm.ticker}
                motif={vm.motif}
                hue={vm.hue}
                imageUrl={vm.imageUrl}
                tag="thumb"
              />
            </span>
            {/* Bonding-curve progress ring + orbiting Sigma logo — shown only
                while the token is on the curve; gone once it graduates to DEX. */}
            {/* Only when the figure is REAL — a ring at some angle is a claim
                about how far along the curve is, and bondIsReal says whether we
                have one. It used to render for every token, filled from a hash
                of the mint. */}
            {artOverlays && !vm.graduated && vm.bondIsReal && <ArtBondRing pct={vm.bondPct} />}
            {/* Chain pill — bottom-right of the art on EVERY surface (spec
                §6.1). Mounted on the un-clipped wrapper so it overlaps the
                corner like PumpFun's; the LIVE pill keeps its top corner. */}
            <ChainPill chain={vm.chain} />
            {vm.creatorLive && (
              <span
                className={cn(
                  "absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.08em] text-white backdrop-blur-md",
                  // DEX row: the ★ owns the top-left on hover, so the LIVE pill
                  // fades out to make room.
                  artOverlays &&
                    "transition-opacity duration-200 group-hover:opacity-0"
                )}
              >
                <span className="h-1 w-1 animate-pulse rounded-full bg-green-400" />
                LIVE
              </span>
            )}
            {/* DEX-row hover overlays on the art — all fade in on group-hover.
                ★ TL (float-up + diamond reward), contract glyph TR, ◆ counter
                BL (the reward's flight target), bond % BR — modest sizes. */}
            {artOverlays && (
              <>
                <CueCardStar
                  id={vm.mint}
                  label={`$${vm.ticker}`}
                  corner="top-right"
                  positionClass="left-1 top-1"
                  appearOnHover
                  onStar={onStar}
                  diamondRef={diamondChipRef}
                  artRef={artWrapRef}
                />
                {/* Contract glyph(s) in a square rounded bubble — SAME
                    treatment as the watchlist ★ (h-6 / rounded-md / bg-black/60
                    / backdrop-blur) so the icons stay legible over bright PFPs.
                    min-w keeps it square for one icon; it grows for the +USDC
                    marker. */}
                <span className="pointer-events-none absolute right-1 top-1 z-10 inline-flex h-6 min-w-[24px] items-center justify-center rounded-md bg-black/60 px-1 backdrop-blur-sm opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                  <CueFeatureGlyphs features={vm.features} chain={vm.chain} size={13} />
                </span>
                <span
                  ref={diamondChipRef}
                  data-cue-diamond
                  title={`${diamonds.toLocaleString()} diamonds`}
                  // left-5, not left-1: the bonding ring's Sigma mark now
                  // pokes out of the bottom-LEFT corner (the chain pill owns
                  // bottom-right), so the counter starts just right of it.
                  className="absolute bottom-1 left-5 z-10 inline-flex items-center gap-[3px] rounded-md bg-black/65 px-1.5 py-0.5 text-[12px] font-extrabold tabular-nums text-green-300 opacity-0 backdrop-blur-sm transition-opacity duration-200 group-hover:opacity-100"
                  style={{
                    textShadow:
                      "0 1px 3px rgba(0,0,0,0.9), 0 0 6px rgba(74,222,128,0.5)",
                  }}
                >
                  <DiamondGlyph size={12} className="shrink-0" />
                  <span key={diamonds} className="sigma-count-pop">
                    {formatCount(diamonds)}
                  </span>
                </span>
                {/* ♥ heart lives at the CARD's bottom-right corner (rendered
                    once, below) — clear of this art's bonding ring + Sigma. */}
              </>
            )}
          </div>

          {/* content — three zones: [left text] · [middle mini-chart] ·
              [right LIVE/% column]. gap-3 keeps the chart from touching
              either side. */}
          <div className="flex min-w-0 flex-1 gap-3">
            {/* LEFT text column — `prominent` (DEX row) enlarges every metric
                and vertically centers them to fill the decluttered height. */}
            <div
              className={cn(
                "flex min-w-0 flex-1 flex-col",
                prominent && "justify-center"
              )}
            >
              {/* TITLE ROW — founder 2026-08-03: the watchlist ★ sits
                  IMMEDIATELY AFTER the title on the timeline cards, visible
                  at rest (no hover reveal). The title keeps its own
                  intrinsic width so nothing can land between the two; the
                  star is the next sibling. Suppressed under `artOverlays`
                  (the Live Room DEX row already carries a corner ★ on the
                  art — one star per card). */}
              <div className="flex min-w-0 items-center gap-1.5">
                <div
                  className={cn(
                    "min-w-0 truncate font-bold leading-[1.25] tracking-[-0.01em] text-white",
                    prominent ? "text-[21px]" : "text-[15px]"
                  )}
                >
                  {vm.name}
                </div>
                {!artOverlays && (
                  <CueCardStar
                    inline
                    id={vm.mint}
                    label={`$${vm.ticker}`}
                    onStar={onStar}
                    diamondRef={diamondChipRef}
                    creatorRef={handleRef}
                    artRef={artWrapRef}
                  />
                )}
              </div>
              {/* ONE eyeline: $ticker · 24h change · launch age (gap-3 = 12px
                  between each). The 24h Δ is a PLAIN metric — no chip/pill,
                  just green-up / rose-down text. `prominent` shows the FULL
                  ticker (no truncate). */}
              <div
                className={cn(
                  "flex items-baseline font-medium text-ink-400",
                  prominent
                    ? "gap-2.5 mt-1 text-[16px] font-semibold text-ink-300"
                    : "gap-3 mt-0.5 text-[12px]"
                )}
              >
                <span
                  className={
                    prominent
                      ? "shrink-0 whitespace-nowrap font-bold text-ink-200"
                      : "min-w-0 shrink truncate"
                  }
                >
                  ${vm.ticker}
                </span>
                <span
                  className={cn(
                    "shrink-0 tabular-nums",
                    prominent ? "font-bold" : "font-semibold",
                    vm.change24hPct >= 0 ? "text-green-400" : "text-rose-400"
                  )}
                >
                  {vm.change24hPct >= 0 ? "+" : ""}
                  {vm.change24hPct.toFixed(1)}%
                </span>
                {/* Age moves to the DEX row's top-right corner (left of the ⋮)
                    in `prominent` mode — rendered by DexPanel — so the eyeline
                    is just $ticker · 24h%. The post-embed card keeps it here. */}
                {!prominent && (
                  <span className="shrink-0">
                    <CueAgeStamp createdAt={vm.launchedAt} />
                  </span>
                )}
              </div>
              <div
                className={cn(
                  "min-w-0 font-extrabold tracking-[-0.01em] tabular-nums text-white",
                  prominent ? "mt-1.5 text-[25px]" : "mt-[7px] text-[17px]"
                )}
              >
                {formatUsdCompact(vm.marketCapUsd)}
                <span
                  className={cn(
                    "ml-1 font-semibold tracking-[0.04em] text-ink-500",
                    prominent ? "text-[11px]" : "text-[10px]"
                  )}
                >
                  MC
                </span>
              </div>
              {/* blue @handle + low-opacity green "creator" badge, wrapped in
                  the platform-standard creator profile hover bubble
                  (Tv2ProfileHoverCard: banner, avatar, name, @handle, badges,
                  follower/following, dev-wallet, Diamond Points, Follow). */}
              {!hideCreator && (
                <CreatorProfileHoverBubble
                  creator={vm.creator}
                  diamonds={vm.diamonds}
                  className="mt-[9px] inline-flex max-w-full"
                >
                  <CreatorRow
                    ref={pfpRef}
                    handleRef={handleRef}
                    creator={vm.creator}
                    onDemoProfile={onDemoProfile}
                    truncateHandle={10}
                    pfpClassName="h-6 w-6"
                    handleClassName="text-blue-400 hover:text-blue-300"
                    afterHandle={
                      <span className="shrink-0 rounded-[4px] bg-green-500/15 px-1.5 py-[1px] text-[9px] font-bold uppercase tracking-[0.06em] text-green-400/80">
                        creator
                      </span>
                    }
                  />
                </CreatorProfileHoverBubble>
              )}
            </div>

            {/* MIDDLE — compact "scrunched" chart, vertically centered. w-[77px]
                (another 15% wider); mr-[74px] nudges it ~22px farther LEFT
                (toward the left stats). It expands sideways on hover inside this
                fixed-height column, so the MC / creator rows never move and the
                card height stays fixed.

                HONEST DEGRADATION (2026-07-31). CueCardSpark renders NOTHING
                when there is no honest series to draw (no real `series` and
                DEMO_MODE off — see its honesty contract). This column must not
                keep holding a 77px + `chartMarginRight` void for a chart that
                isn't there: measured on the real For You feed at 1600px it left
                a 175px dead band, 28% of the card.
                The decision is NOT re-derived here — a second copy of "is there
                anything to draw" would drift from CueCardSpark's. Instead the
                RENDERED RESULT is the signal: when the spark returns null this
                wrapper has no child nodes, so CSS `:empty` matches and
                `empty:hidden` takes the whole column — width, gap slot and
                marginRight — out of the flex row, letting the text column
                (flex-1) and the LCD/glyph column close up on the row's own
                gap-3. The instant a real series is wired (or DEMO_MODE is on)
                the wrapper has a child, `:empty` stops matching, and the
                geometry is byte-identical to before this change. */}
            <div
              className="flex w-[77px] shrink-0 items-center empty:hidden"
              style={{ marginRight: chartMarginRight }}
            >
              <CueCardSpark
                ticker={vm.ticker}
                change24hPct={vm.change24hPct}
                placement="mini"
              />
            </div>

            {/* RIGHT column — the smart-contract symbol sits in the card's
                TOP-right corner; the bond-% LCD is pushed (mt-auto) to the
                BOTTOM-right corner, anchoring the column at both ends.
                Founder rule 2026-08-03: ONE contract icon here, plus the
                USDC pair marker when (and only when) the pair is USDC —
                a SOL pair leaves the second slot blank. The cap lives in
                CueFeatureGlyphs; this call site just asks for the glyphs. */}
            {!artOverlays &&
              (!hideGlyphs || (!hideBond && !vm.graduated)) && (
              <div className="flex shrink-0 flex-col items-end">
                {!hideGlyphs && <CueFeatureGlyphs features={vm.features} chain={vm.chain} />}
                {!hideBond && !vm.graduated && (
                  <div className="mt-auto">
                    <CueBondLCD
                      value={vm.bondIsReal ? `${vm.bondPct}%` : "—"}
                      color={LCD_GREEN}
                      glow={GLOW_GREEN}
                      inline
                      height={15}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* NB: the DEX row's ♥ heart + counter is rendered by DexPanel in the
            row's right rail (always-visible, directly below the ⋮ menu) — not
            here — so it sits in the row's true bottom-right corner. */}
      </article>
    );
  }

  return (
    <article
      data-testid="creator-token-card"
      className={cn(
        "group relative min-w-0 text-left transition-transform duration-200 ease-out will-change-transform",
        hoverLift && "hover:-translate-y-[3px]"
      )}
    >
      {/* 1:1 borderless art + overlays. The relative wrapper hosts the
          watchlist ★ as a SIBLING of the thumb button/Link (never a
          nested interactive). Star = TOP-RIGHT (round 19). */}
      <div ref={artWrapRef} className="relative">
        {open ? (
          <button
            type="button"
            onClick={open}
            aria-label={`${vm.name} — trading view`}
            className={thumbClass}
          >
            {thumbInner}
          </button>
        ) : (
          <Link
            href={href}
            aria-label={`${vm.name} — trading view`}
            className={thumbClass}
          >
            {thumbInner}
          </Link>
        )}
        {/* Chain pill — bottom-right of the art (spec §6.1). A sibling of
            the thumb, not a child: the thumb is overflow-hidden and the pill
            overlaps the corner by 4px like PumpFun's. */}
        <ChainPill chain={vm.chain} />
        <CueCardStar
          id={vm.mint}
          label={`$${vm.ticker}`}
          corner="top-right"
          // Round 22: hover-only (focus still reveals it for keyboard
          // users); when the creator is LIVE the pill keeps far-right and
          // the star slides to its immediate left.
          appearOnHover
          positionClass={
            vm.creatorLive ? "top-1.5 right-[68px]" : "top-1.5 right-1.5"
          }
          onStar={onStar}
          diamondRef={diamondChipRef}
          artRef={artWrapRef}
        />
      </div>

      {/* title row — 15px/700 + vertical ⋮ */}
      <div className="mt-2.5 flex min-w-0 items-center gap-1.5 px-0.5">
        {open ? (
          <button type="button" onClick={open} className={titleClass}>
            {vm.name}
          </button>
        ) : (
          <Link href={href} className={titleClass}>
            {vm.name}
          </Link>
        )}
        <CueCardMenu
          label={vm.name}
          displayName={`$${vm.ticker}`}
          quotedLaunch={toQuotedLaunch(vm)}
          // Founder 2026-08-24: the ⋮ drops its ring — all three cue
          // card families are borderless now.
          borderless
          share={{
            title: vm.name,
            subtitle: `$${vm.ticker} creator token`,
            avatarUrl: vm.imageUrl ?? undefined,
            message: `Check out ${vm.name} — $${vm.ticker}`,
          }}
          onToast={onToast}
        />
      </div>
      {/* ticker line — round 24: age stamp on the RIGHT (green < 1h). */}
      <div className="mt-0.5 flex items-center justify-between gap-2 px-0.5 text-[12px] font-medium text-ink-400">
        <span className="min-w-0 truncate">${vm.ticker}</span>
        <CueAgeStamp createdAt={vm.launchedAt} />
      </div>

      {/* MC line — 17px/800 + small label; the bonding-curve LCD sits
          right-aligned on this same eyeline (user review 2026-07-16 —
          moved off the art). Still hidden for graduated tokens. */}
      <div className="mt-[7px] flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0 text-[17px] font-extrabold tracking-[-0.01em] tabular-nums text-white">
          {formatUsdCompact(vm.marketCapUsd)}
          <span className="ml-1 text-[10px] font-semibold tracking-[0.04em] text-ink-500">
            MC
          </span>
        </div>
        {/* `hideBond` (default false → unchanged for every existing caller):
            a caller with no REAL curve data suppresses the LCD rather than
            let the adapter's seeded stand-in read as a measured fill. */}
        {!hideBond && !vm.graduated && (
          <CueBondLCD
            value={vm.bondIsReal ? `${vm.bondPct}%` : "—"}
            color={LCD_GREEN}
            glow={GLOW_GREEN}
            inline
            height={15}
          />
        )}
      </div>

      {/* creator row — round 22: handle capped at ~10 chars; the ONE
          launch-contract icon (the badge resolver's destination) + the pair
          marker sit FAR RIGHT.
          `hideCreator` (default false → unchanged for every existing caller)
          drops the row entirely when the launch has no resolvable identity —
          absence is honest, a "demo creator" toast on a real launch is not. */}
      {!hideCreator && (
        <CreatorRow
          ref={pfpRef}
          creator={vm.creator}
          onDemoProfile={onDemoProfile}
          className="mt-[9px]"
          truncateHandle={10}
          trailing={<CueFeatureGlyphs features={vm.features} chain={vm.chain} />}
        />
      )}

      {/* metrics row — SQUARE card: ♥ bottom-left · ◆ bottom-right
          (founder, 2026-08-03). The timeline layout above renders no row
          at all, so this order applies to the square grid card only. */}
      <CueCardReactions
        order="heart-first"
        id={vm.mint}
        hearts={hearts}
        diamonds={diamonds}
        hearted={hearted}
        onHeart={(id, rects) =>
          onHeart(id, rects, pfpRef.current?.getBoundingClientRect() ?? null)
        }
        className="mt-2.5 px-0.5"
        diamondRef={diamondChipRef}
      />
    </article>
  );
}
