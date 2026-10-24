"use client";

// PredictionMarketCueCard — the LOCKED grid cue card for a binary
// prediction market (V15 grammar): clean borderless 1:1 art (NO spark —
// user review 2026-07-16: "keep them clean without the chart"), odds LCD
// bottom-right COLORED BY THE WINNING SIDE (YES → green rgba(74,222,128,
// .62), NO → red rgba(248,113,113,.62) — locked global rule), 2-line
// clamped question as the title (+ ⋮), "category · vol · ends" line,
// YES/NO pill buttons that flip to their real $ prices on hover, creator
// row, ◆/♥ metrics row.
//
// No market detail route exists yet (recon'd: /prediction-markets has no
// [slug] child and no deeplink param), so the card is non-navigating;
// YES/NO taps toast the TODO instead of opening a bet ticket.

import { useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import type { MarketCueCardVM } from "@/lib/cuecards/types";
import { formatUsdCompact } from "@/lib/communities/format";
import { CueCardArt } from "./CueCardArt";
import { CueCardMenu } from "./CueCardMenu";
import { CueCardReactions, type HeartTapRects } from "./CueCardReactions";
import { CueCardStar } from "./CueCardStar";
import { CueAgeStamp } from "./CueAgeStamp";
import { CreatorProfileHoverBubble } from "./CreatorProfileHoverBubble";
import { CreatorRow } from "./CreatorRow";
import dynamic from "next/dynamic";

/** The live room's green thesis magnifier (ContentSlot.ThesisPeek) —
 *  hover/tap pops the "Thesis" bubble (founder 2026-08-24: quick read
 *  of why the creator made the market, no modal). Dynamic ssr:false,
 *  the CalloutsList recipe. */
const CueThesisPeek = dynamic(
  () =>
    import("@/components/liveroom/content/ContentSlot").then((m) => ({
      default: m.ThesisPeek,
    })),
  { ssr: false, loading: () => null }
);
import { BuyTicker } from "./BuyTicker";
import { CueBondLCD } from "./CreatorTokenCueCard";

// Round 23 rule CHANGE (supersedes the green/red rule): the odds LCD wears
// the WINNING side's BUTTON tone — the YES pill runs text-blue-300
// (#93c5fd) and the NO pill text-orange-300 (#fdba74), so the LCD fills
// with those exact values at the house .62 LCD alpha.
const LCD_YES_BLUE = "rgba(147,197,253,.62)";
const LCD_NO_ORANGE = "rgba(253,186,116,.62)";
const GLOW_YES =
  "drop-shadow(0 0 6px rgba(147,197,253,0.3)) drop-shadow(0 1px 3px rgba(0,0,0,0.8))";
const GLOW_NO =
  "drop-shadow(0 0 6px rgba(253,186,116,0.3)) drop-shadow(0 1px 3px rgba(0,0,0,0.8))";

const fmtPrice = (p: number) => `$${p.toFixed(2)}`;

export function PredictionMarketCueCard({
  vm,
  hearts,
  diamonds,
  hearted,
  onHeart,
  onDemoProfile,
  onToast,
  onBet: onBetOverride,
  hoverLift = true,
  onStar,
  layout = "grid",
}: {
  vm: MarketCueCardVM;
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
  /** Real bet routing — the production markets page passes a handler
   *  that opens the market's real bet surface (ExpandedMarketModal).
   *  Omitted → the preview's TODO toast. */
  onBet?: (side: "YES" | "NO") => void;
  /** false → suppress the card's own hover translate (embedded inside a
   *  wrapper that already lifts, e.g. the selection tile). */
  hoverLift?: boolean;
  /** Round 19: star-ADD reward (useCardEngagement.onStar) for the
   *  top-right watchlist ★ chip (keyed by MARKET ID — no mint exists;
   *  persists + fires FX but doesn't surface in the token watchlists). */
  onStar?: (
    id: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
  /** "grid" (default, vertical) vs "timeline" (horizontal: clean art
   *  square on the LEFT with only the PREDICTION badge, content column on
   *  the RIGHT with the odds LCD moved off the art onto the YES/NO row,
   *  reactions spanning the bottom) — the reposted-in-feed layout. */
  layout?: "grid" | "timeline";
}) {
  const router = useRouter();
  const pfpRef = useRef<HTMLSpanElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const artWrapRef = useRef<HTMLDivElement>(null);
  // The creator's @handle — the star reward's creator-diamond target
  // (founder 2026-08-03). Markets may have no creator at all; the art
  // stands in then.
  const handleRef = useRef<HTMLElement | null>(null);
  // Round 18 hardening: derive the winner from THE SAME price pair the
  // card displays (yesPriceUsd/noPriceUsd) instead of trusting the VM's
  // separately-computed winningSide. Number, color, glow, hover prices
  // and data-winning now all read off one source, so no adapter drift /
  // stale-chunk VM can ever paint the losing side's color (the reported
  // "53% green while NO is at $0.53" class of bug). Locked tie rule
  // kept: yes >= no → YES/green.
  const yesWinning = vm.yesPriceUsd >= vm.noPriceUsd;
  const winningSide: "YES" | "NO" = yesWinning ? "YES" : "NO";
  // The LCD shows the WINNING side's own odds — number AND color (user
  // review 2026-07-16). Read the winning outcome's REAL price rather than
  // deriving 100−yes, so markets whose AMM prices don't sum to exactly
  // 100 still show the true leading odds.
  const oddsPct = Math.round(
    (yesWinning ? vm.yesPriceUsd : vm.noPriceUsd) * 100
  );

  const onBet = (side: "YES" | "NO") => {
    if (onBetOverride) {
      onBetOverride(side);
      return;
    }
    // No in-place bet surface on this mount — route to where the bet flow
    // lives: a THESIS market's token view (its Thesis markets card), else
    // the market's real board (the share-link hash convention).
    router.push(vm.thesisHref ?? `/prediction-markets#${vm.slug}`);
  };

  // ── TIMELINE (horizontal) layout — reposted in the For You feed ──────────
  // Same primitives as the grid market card, re-arranged: a clean art SQUARE
  // on the left (only the PREDICTION badge top-left — no star/⋮/BuyTicker and
  // the odds LCD is OFF the art), the content column on the right (question ·
  // category/vol/ends+age · YES/NO + winning-side odds LCD · creator), and the
  // and NO reactions row — on the timeline the ♥/◆ pair lives in the
  // engagement strip BELOW the card (the d49be19 de-dup rule).
  if (layout === "timeline") {
    return (
      <article
        data-testid="market-card"
        data-winning={winningSide}
        className="group relative min-w-0 text-left"
      >
        <div className="flex gap-3">
          {/* clean art square — ONLY the PREDICTION badge in the top-left */}
          <div
            ref={artWrapRef}
            className="relative h-[108px] w-[108px] shrink-0 overflow-hidden rounded-xl bg-black"
          >
            <span className="absolute inset-0 block">
              <CueCardArt
                ticker={vm.slug}
                motif={vm.motif}
                hue={vm.hue}
                imageUrl={vm.imageUrl}
                tag="thumb"
              />
            </span>
            <span className="absolute left-1.5 top-1.5 inline-flex items-center rounded-md bg-black/65 px-1.5 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.08em] text-white backdrop-blur-md ring-1 ring-white/20">
              Prediction
            </span>
            {/* Founder 2026-08-24: category badge bottom-left (see the
                grid card) — un-cramps the meta line here too. */}
            <span className="pointer-events-none absolute bottom-1.5 left-1.5 inline-flex items-center rounded-md bg-black/65 px-1.5 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.08em] text-white/90 backdrop-blur-md">
              {vm.category}
            </span>
          </div>

          {/* content column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* TITLE ROW — founder 2026-08-03: the watchlist ★ sits
                IMMEDIATELY AFTER the title, visible at rest. `items-start`
                keeps it on the question's FIRST line when the clamp runs to
                two (the same alignment the grid card's title/⋮ row uses). */}
            <div className="flex min-w-0 items-start gap-1.5">
              <h3 className="min-w-0 text-[14px] font-bold leading-[1.25] tracking-[-0.01em] text-white [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
                {vm.question}
              </h3>
              <CueCardStar
                inline
                id={vm.id}
                label={`the "${vm.question.slice(0, 40)}" market`}
                onStar={onStar}
                diamondRef={diamondChipRef}
                creatorRef={handleRef}
                artRef={artWrapRef}
              />
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] font-medium tabular-nums text-ink-400">
              <span className="min-w-0 truncate">
                {formatUsdCompact(vm.volumeUsd)} vol · ends {vm.endsLabel}
              </span>
              <CueAgeStamp createdAt={vm.createdAt} />
            </div>
            {/* YES/NO (flip to $ on hover) + winning-side odds LCD (moved
                off the art onto this eyeline, mirroring the token bond%) */}
            <div className="mt-[7px] flex items-center justify-between gap-2">
              {/* before:-inset = invisible hit area only. The painted chip is
                  ~21px tall and the pair sits 6px apart, so these are
                  under-size tap targets on a phone; the pseudo-element grows
                  the target without moving a single painted pixel. */}
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => onBet("YES")}
                  data-testid="bet-yes"
                  className="group/yes relative before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-[''] rounded-[5px] bg-blue-400/10 px-3.5 py-1 text-[10.5px] font-extrabold tabular-nums text-blue-300 transition hover:bg-blue-400/20"
                >
                  <span className="group-hover/yes:hidden">YES</span>
                  <span className="hidden group-hover/yes:inline">
                    {fmtPrice(vm.yesPriceUsd)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onBet("NO")}
                  data-testid="bet-no"
                  className="group/no relative before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-[''] rounded-[5px] bg-orange-400/10 px-3.5 py-1 text-[10.5px] font-extrabold tabular-nums text-orange-300 transition hover:bg-orange-400/20"
                >
                  <span className="group-hover/no:hidden">NO</span>
                  <span className="hidden group-hover/no:inline">
                    {fmtPrice(vm.noPriceUsd)}
                  </span>
                </button>
              </div>
              <CueBondLCD
                value={`${oddsPct}%`}
                color={yesWinning ? LCD_YES_BLUE : LCD_NO_ORANGE}
                glow={yesWinning ? GLOW_YES : GLOW_NO}
                testId={yesWinning ? "odds-lcd-yes" : "odds-lcd-no"}
                inline
                height={15}
              />
            </div>
            {vm.creator && (
              // Same creator grammar as the token timeline card: hover
              // profile bubble + blue handle + creator chip (one feed,
              // one identity grammar across the three horizontal cards).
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
                    <span className="shrink-0 rounded-[3px] bg-green-500/15 px-1.5 py-[1px] text-[9px] font-bold uppercase tracking-[0.06em] text-green-400/80">
                      creator
                    </span>
                  }
                />
              </CreatorProfileHoverBubble>
            )}
          </div>
        </div>

        {/* No ◆/♥ reactions row in the timeline layout — the heart +
            diamond metrics live in the PostCard engagement row below,
            alongside the other actions (no duplicate). */}
      </article>
    );
  }

  return (
    <article
      data-testid="market-card"
      data-winning={winningSide}
      className={cn(
        "group relative min-w-0 text-left transition-transform duration-200 ease-out will-change-transform",
        hoverLift && "hover:-translate-y-[3px]"
      )}
    >
      {/* 1:1 borderless art + odds LCD (winning-side color) — no spark:
          market cards stay clean per user review. Watchlist ★ TOP-RIGHT
          (round 19; the LCD owns bottom-right — no collision). */}
      <div
        ref={artWrapRef}
        className="relative block aspect-square overflow-hidden rounded-xl bg-black transition-shadow duration-200 group-hover:shadow-[0_14px_34px_-18px_rgba(0,0,0,0.7)]"
      >
        <span className="absolute inset-0 block transition-transform duration-300 ease-out group-hover:scale-[1.03]">
          <CueCardArt
            ticker={vm.slug}
            motif={vm.motif}
            hue={vm.hue}
            imageUrl={vm.imageUrl}
            tag="thumb"
          />
        </span>
        <CueBondLCD
          value={`${oddsPct}%`}
          color={yesWinning ? LCD_YES_BLUE : LCD_NO_ORANGE}
          glow={yesWinning ? GLOW_YES : GLOW_NO}
          testId={yesWinning ? "odds-lcd-yes" : "odds-lcd-no"}
          // Founder 2026-08-24: soft black radial under the digits so a
          // light/white graphic can't wash the odds out.
          scrim
        />
        {/* Round 25: the r23 on-art creator pfp is GONE (the @handle +
            badges stay in the creator row below) and the green "+$N"
            feed is BACK in its standard token-card position (top-left,
            component-owned geometry). Same convention as the token
            cards — mounted bare, amounts synthesized by BuyTicker's own
            randomized scheduleBuys() cycle, here reading as recent BET
            sizes on the market. */}
        <BuyTicker />
        {/* Founder 2026-08-24: the CATEGORY rides the art's bottom-left
            as a badge — freeing the meta line below the title (it was
            truncating "Crypto · $604K vol · ends…"). Same black-blur
            pill grammar as the PRESALE tag; odds LCD keeps bottom-right. */}
        <span className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 inline-flex items-center rounded-md bg-black/65 px-1.5 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.08em] text-white/90 backdrop-blur-md">
          {vm.category}
        </span>
        <CueCardStar
          id={vm.id}
          label={`the "${vm.question.slice(0, 40)}" market`}
          corner="top-right"
          // Round 23: hover-only, matching the creator card (r22).
          appearOnHover
          onStar={onStar}
          diamondRef={diamondChipRef}
          artRef={artWrapRef}
        />
      </div>

      {/* title row — 2-line clamped question + ⋮ */}
      <div className="mt-2.5 flex min-w-0 items-start gap-1.5 px-0.5">
        <h3 className="min-h-[39px] min-w-0 flex-1 text-[15px] font-bold leading-[1.3] tracking-[-0.01em] text-white [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
          {vm.question}
        </h3>
        <CueCardMenu
          label={vm.question}
          displayName="this market"
          quotedLaunch={null}
          // Founder 2026-08-24: the prediction card's ⋮ drops its ring.
          borderless
          share={{
            title: vm.question,
            subtitle: `${vm.category} thesis market`,
            avatarUrl: vm.imageUrl ?? undefined,
            message: `${vm.question} — trade it on Sigma`,
          }}
          onToast={onToast}
        />
      </div>

      {/* category · volume · ends — round 24: age stamp on the RIGHT
          (green < 1h), same convention as the token/presale ticker line. */}
      <div className="mt-1 flex items-center justify-between gap-2 px-0.5 text-[12px] font-medium tabular-nums text-ink-400">
        <span className="min-w-0 truncate">
          {formatUsdCompact(vm.volumeUsd)} vol · ends {vm.endsLabel}
        </span>
        <CueAgeStamp createdAt={vm.createdAt} />
      </div>

      {/* YES / NO — flip to real $ prices on hover. before:-inset is an
          invisible hit area (the painted ~21px chip is an under-size tap
          target); it moves no painted pixel. */}
      <div className="mt-2 flex gap-1.5 px-0.5">
        <button
          type="button"
          onClick={() => onBet("YES")}
          data-testid="bet-yes"
          className="group/yes relative before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-[''] rounded-[5px] bg-blue-400/10 px-3.5 py-1 text-[10.5px] font-extrabold tabular-nums text-blue-300 transition hover:bg-blue-400/20"
        >
          <span className="group-hover/yes:hidden">YES</span>
          <span className="hidden group-hover/yes:inline">
            {fmtPrice(vm.yesPriceUsd)}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onBet("NO")}
          data-testid="bet-no"
          className="group/no relative before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-[''] rounded-[5px] bg-orange-400/10 px-3.5 py-1 text-[10.5px] font-extrabold tabular-nums text-orange-300 transition hover:bg-orange-400/20"
        >
          <span className="group-hover/no:hidden">NO</span>
          <span className="hidden group-hover/no:inline">
            {fmtPrice(vm.noPriceUsd)}
          </span>
        </button>
      </div>

      {/* creator row — round 23: markets now always carry an identity
          (real author or the seeded demo market-maker); same placement +
          styling as the other cue cards, r22's 10-char handle cap, and
          the affiliation BadgeRow rides the handle (data-driven). */}
      {vm.creator && (
        <div className="mt-[9px] flex items-center gap-1.5">
          <CreatorRow
            ref={pfpRef}
            creator={vm.creator}
            onDemoProfile={onDemoProfile}
            className="min-w-0 flex-1"
            truncateHandle={10}
          />
          {/* Founder 2026-08-24: the green magnifier — hover/tap pops
              the Thesis bubble. align="left": the bubble's right edge
              sits on the icon (this row's right end). Only when a
              thesis exists. */}
          {vm.thesis && <CueThesisPeek text={vm.thesis} align="left" />}
        </div>
      )}

      {/* metrics row — SQUARE card: ♥ bottom-left · ◆ bottom-right
          (founder, 2026-08-03). The timeline layout renders no row. */}
      <CueCardReactions
        order="heart-first"
        id={vm.id}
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
