"use client";

// PreSaleCueCard — the LOCKED grid cue card for a PUMP_MAX pre-sale
// (V15 grammar): same skeleton as CreatorTokenCueCard with blue accents —
// PRESALE pill (blue dot) top-right, NO spark (nothing trades yet), and
// the hero line reads "$N RAISED" (USD-first; the /max half dropped —
// founder 2026-08-24, the % LCD carries fill) instead of MC with the blue
// 7-seg fill-% LCD right-aligned on that same eyeline (user review
// 2026-07-16 — moved off the art). Raise figures are REAL
// (raisedLamports / target); the % is fill progress, round(raised /
// target × 100), NOT the token bonding path.

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import type { PresaleCueCardVM } from "@/lib/cuecards/types";
import { CueCardArt } from "./CueCardArt";
import { BuyTicker } from "./BuyTicker";
import { CueCardMenu } from "./CueCardMenu";
import { CueCardReactions, type HeartTapRects } from "./CueCardReactions";
import { CueCardStar } from "./CueCardStar";
import { CueAgeStamp } from "./CueAgeStamp";
import { CreatorProfileHoverBubble } from "./CreatorProfileHoverBubble";
import { CreatorRow } from "./CreatorRow";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  CueBondLCD,
  CuePill,
  LCD_BLUE,
  toQuotedLaunch,
  tokenHref,
} from "./CreatorTokenCueCard";

const GLOW_BLUE =
  "drop-shadow(0 0 6px rgba(96,165,250,0.3)) drop-shadow(0 1px 3px rgba(0,0,0,0.8))";

export function PreSaleCueCard({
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
}: {
  vm: PresaleCueCardVM;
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
  /** Override the default Link navigation — the Sigma Terminal passes
   *  its own openToken (keeps the active tab + primes the entry cache). */
  onOpen?: () => void;
  /** false → suppress the card's own hover translate (embedded inside a
   *  wrapper that already lifts). */
  hoverLift?: boolean;
  /** Round 19: star-ADD reward (useCardEngagement.onStar) for the
   *  bottom-right watchlist ★ chip. The chip renders regardless. */
  onStar?: (
    id: string,
    rects: HeartTapRects,
    creatorRect?: DOMRect | null
  ) => void;
  /** "grid" (default, vertical) vs "timeline" (horizontal: clean art
   *  square on the LEFT with only the PRESALE badge, content column on the
   *  RIGHT, reactions spanning the bottom) — the reposted-in-feed layout. */
  layout?: "grid" | "timeline";
}) {
  // USD-first: raise figures at the live rate; withheld when down.
  const { price: cueSolUsd } = useSolUsd();
  const pfpRef = useRef<HTMLSpanElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const artWrapRef = useRef<HTMLDivElement>(null);
  // The creator's @handle — the star reward's creator-diamond target
  // (founder 2026-08-03).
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
      <CuePill label="PRESALE" presale />
      <BuyTicker />
    </>
  );
  const titleClass =
    "min-w-0 flex-1 truncate text-left text-[15px] font-bold leading-[1.3] tracking-[-0.01em] text-white transition-colors hover:text-green-300";

  // ── TIMELINE (horizontal) layout — reposted in the For You feed ──────────
  // Same primitives as the grid presale card, re-arranged: a clean art SQUARE
  // on the left (only the PRESALE badge top-left — no star/⋮/% on the art), the
  // content column on the right (name · $ticker+age · raised/target + blue
  // fill% LCD · creator). NO reactions row: on the timeline the ♥/◆ pair
  // lives in the engagement strip BELOW the card (the d49be19 de-dup rule).
  if (layout === "timeline") {
    return (
      <article
        data-testid="presale-card"
        className="group relative min-w-0 text-left"
      >
        <div className="flex gap-3">
          {/* clean art square — ONLY the PRESALE badge in the top-left */}
          <div
            ref={artWrapRef}
            className="relative h-[108px] w-[108px] shrink-0 overflow-hidden rounded-xl bg-black"
          >
            <span className="absolute inset-0 block">
              <CueCardArt
                ticker={vm.ticker}
                motif={vm.motif}
                hue={vm.hue}
                imageUrl={vm.imageUrl}
                tag="thumb"
              />
            </span>
            <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-md bg-black/65 px-1.5 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.08em] text-blue-200 backdrop-blur-md ring-1 ring-blue-400/50">
              <span className="h-1 w-1 rounded-full bg-blue-400" />
              PRESALE
            </span>
          </div>

          {/* content column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* TITLE ROW — founder 2026-08-03: the watchlist ★ sits
                IMMEDIATELY AFTER the title on the timeline cards, visible at
                rest (no hover reveal). Same grammar as the token + market
                horizontal cards. */}
            <div className="flex min-w-0 items-center gap-1.5">
              <div className="min-w-0 truncate text-[15px] font-bold leading-[1.25] tracking-[-0.01em] text-white">
                {vm.name}
              </div>
              <CueCardStar
                inline
                id={vm.mint}
                label={`$${vm.ticker}`}
                onStar={onStar}
                diamondRef={diamondChipRef}
                creatorRef={handleRef}
                artRef={artWrapRef}
              />
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2 text-[12px] font-medium text-ink-400">
              <span className="min-w-0 truncate">${vm.ticker}</span>
              <CueAgeStamp createdAt={vm.launchedAt} />
            </div>
            <div className="mt-[7px] flex items-center justify-between gap-2">
              <div className="min-w-0 text-[17px] font-extrabold tracking-[-0.01em] tabular-nums text-white">
                {cueSolUsd != null
                  ? `$${Math.round(vm.raisedSol * cueSolUsd).toLocaleString()}`
                  : "—"}
                <span className="ml-1 text-[10px] font-semibold tracking-[0.04em] text-ink-500">
                  RAISED
                </span>
              </div>
              <CueBondLCD
                value={`${vm.bondPct}%`}
                color={LCD_BLUE}
                glow={GLOW_BLUE}
                testId="bond-lcd-blue"
                inline
                height={15}
              />
            </div>
            {/* Same creator grammar as the token timeline card: hover
                profile bubble + blue handle + creator chip (the three
                horizontal cards share one feed — one identity grammar). */}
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
      data-testid="presale-card"
      className={cn(
        "group relative min-w-0 text-left transition-transform duration-200 ease-out will-change-transform",
        hoverLift && "hover:-translate-y-[3px]"
      )}
    >
      {/* 1:1 borderless art — no spark for pre-sales (nothing trades yet).
          The relative wrapper hosts the watchlist ★ as a SIBLING of the
          thumb button/Link (never a nested interactive). Star =
          BOTTOM-RIGHT (round 19; PRESALE pill keeps top-right). */}
      <div ref={artWrapRef} className="relative">
        {open ? (
          <button
            type="button"
            onClick={open}
            aria-label={`${vm.name} — pre-sale`}
            className={thumbClass}
          >
            {thumbInner}
          </button>
        ) : (
          <Link
            href={href}
            aria-label={`${vm.name} — pre-sale`}
            className={thumbClass}
          >
            {thumbInner}
          </Link>
        )}
        <CueCardStar
          id={vm.mint}
          label={`$${vm.ticker}`}
          corner="bottom-right"
          // Round 23: hover-only, matching the creator card (r22).
          appearOnHover
          onStar={onStar}
          diamondRef={diamondChipRef}
          artRef={artWrapRef}
        />
      </div>

      {/* title row */}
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
            subtitle: `$${vm.ticker} pre-sale`,
            avatarUrl: vm.imageUrl ?? undefined,
            message: `The ${vm.name} pre-sale is ${vm.bondPct}% filled — $${vm.ticker}`,
          }}
          onToast={onToast}
        />
      </div>
      {/* ticker line — round 24: age stamp on the RIGHT (green < 1h). */}
      <div className="mt-0.5 flex items-center justify-between gap-2 px-0.5 text-[12px] font-medium text-ink-400">
        <span className="min-w-0 truncate">${vm.ticker}</span>
        <CueAgeStamp createdAt={vm.launchedAt} />
      </div>

      {/* hero — REAL raise progress instead of MC; the blue fill-% LCD
          sits right-aligned on this same eyeline (user review 2026-07-16
          — moved off the art). Value = round(raised / target × 100). */}
      <div className="mt-[7px] flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0 text-[17px] font-extrabold tracking-[-0.01em] tabular-nums text-white">
          {cueSolUsd != null
                  ? `$${Math.round(vm.raisedSol * cueSolUsd).toLocaleString()}`
                  : "—"}
          <span className="ml-1 text-[10px] font-semibold tracking-[0.04em] text-ink-500">
            RAISED
          </span>
        </div>
        <CueBondLCD
          value={`${vm.bondPct}%`}
          color={LCD_BLUE}
          glow={GLOW_BLUE}
          testId="bond-lcd-blue"
          inline
          height={15}
        />
      </div>

      {/* creator row */}
      <CreatorRow
        ref={pfpRef}
        creator={vm.creator}
        onDemoProfile={onDemoProfile}
        truncateHandle={10}
        className="mt-[9px]"
      />

      {/* metrics row — SQUARE card: ♥ bottom-left · ◆ bottom-right
          (founder, 2026-08-03). The timeline layout renders no row. */}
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
