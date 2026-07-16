"use client";

// PreSaleCueCard — the LOCKED grid cue card for a PUMP_MAX pre-sale
// (V15 grammar): same skeleton as CreatorTokenCueCard with blue accents —
// PRESALE pill (blue dot) top-right, blue 7-seg LCD raise %, NO spark
// (nothing trades yet), and the hero line reads "N / M SOL RAISED"
// instead of MC. Raise figures are REAL (raisedLamports / target).

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import type { PresaleCueCardVM } from "@/lib/cuecards/types";
import { CueCardArt } from "./CueCardArt";
import { BuyTicker } from "./BuyTicker";
import { CueCardMenu } from "./CueCardMenu";
import { CueCardReactions, type HeartTapRects } from "./CueCardReactions";
import { CreatorRow } from "./CreatorRow";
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
}) {
  const pfpRef = useRef<HTMLSpanElement>(null);
  const href = tokenHref(vm.mint);

  return (
    <article
      data-testid="presale-card"
      className="group relative min-w-0 text-left transition-transform duration-200 ease-out hover:-translate-y-[3px] will-change-transform"
    >
      {/* 1:1 borderless art — no spark for pre-sales (nothing trades yet) */}
      <Link
        href={href}
        aria-label={`${vm.name} — pre-sale`}
        className="relative block aspect-square cursor-pointer overflow-hidden rounded-xl bg-black transition-shadow duration-200 group-hover:shadow-[0_14px_34px_-18px_rgba(0,0,0,0.7)]"
      >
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
        <CueBondLCD
          value={`${vm.bondPct}%`}
          color={LCD_BLUE}
          glow={GLOW_BLUE}
          testId="bond-lcd-blue"
        />
      </Link>

      {/* title row */}
      <div className="mt-2.5 flex min-w-0 items-center gap-1.5 px-0.5">
        <Link
          href={href}
          className="min-w-0 flex-1 truncate text-left text-[15px] font-bold leading-[1.3] tracking-[-0.01em] text-white transition-colors hover:text-green-300"
        >
          {vm.name}
        </Link>
        <CueCardMenu
          label={vm.name}
          displayName={`$${vm.ticker}`}
          quotedLaunch={toQuotedLaunch(vm)}
          share={{
            title: vm.name,
            subtitle: `$${vm.ticker} pre-sale`,
            avatarUrl: vm.imageUrl ?? undefined,
            message: `The ${vm.name} pre-sale is ${vm.bondPct}% filled — $${vm.ticker}`,
          }}
          onToast={onToast}
        />
      </div>
      <div className="mt-0.5 px-0.5 text-[12px] font-medium text-ink-400">
        ${vm.ticker}
      </div>

      {/* hero — REAL raise progress instead of MC */}
      <div className="mt-[7px] px-0.5 text-[17px] font-extrabold tracking-[-0.01em] tabular-nums text-white">
        {vm.raisedSol.toLocaleString()} / {vm.targetSol.toLocaleString()}
        <span className="ml-1 text-[10px] font-semibold tracking-[0.04em] text-ink-500">
          SOL RAISED
        </span>
      </div>

      {/* creator row */}
      <CreatorRow
        ref={pfpRef}
        creator={vm.creator}
        onDemoProfile={onDemoProfile}
        className="mt-[9px]"
      />

      {/* metrics row — ◆ left · ♥ right */}
      <CueCardReactions
        id={vm.mint}
        hearts={hearts}
        diamonds={diamonds}
        hearted={hearted}
        onHeart={(id, rects) =>
          onHeart(id, rects, pfpRef.current?.getBoundingClientRect() ?? null)
        }
        className="mt-2.5 px-0.5"
      />
    </article>
  );
}
