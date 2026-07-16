"use client";

// Diamonds landing — trending rail card for an INDIVIDUAL diamond (tier +
// serial + floor), the locked square cue-card shape at rail size. Layout per
// review:
// review round 2: PURE GRAPHIC at rest — every bit of chrome (tier serial,
// floor price BL, share kebab BR, the centered creator overlay, and the
// ◆/♥ row below the art) fades in ON HOVER only. Space for the below-row is
// reserved so the rail never shifts.

import { Heart } from "lucide-react";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { formatCompactAmount } from "@/lib/bagwork/format";
import type { CollectionVM } from "@/lib/collections/types";
import type { DiamondItemVM } from "@/lib/collections/demoDiamonds";
import { CollectionShareMenu } from "./CollectionShareMenu";
import { useCollectionHeart } from "./useCollectionHeart";

/** The share menu + engagement hook speak CollectionVM — adapt the diamond. */
function toShareVM(d: DiamondItemVM): CollectionVM {
  return {
    id: d.id,
    slug: d.id,
    name: d.name,
    description: null,
    bannerUrl: null,
    avatarUrl: null,
    glyph: "◆",
    tier: d.tier,
    currency: "SOL",
    mintPrice: d.floorSol,
    supply: 1,
    minted: 1,
    status: "SOLD_OUT",
    clockIso: null,
    hearts: d.hearts,
    diamonds: d.diamonds,
    verified: true,
    creator: d.creator,
    viewerIsCreator: d.viewerIsCreator,
    demo: d.demo,
  };
}

export function TrendingDiamondCard({
  diamond: d,
  onEngagement,
}: {
  diamond: DiamondItemVM;
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  const t = TIERS[d.tier];
  const vm = toShareVM(d);
  const { hearts, diamonds, rewardPulse, note, onHeart, heartBtnRef, diamondChipRef, creatorRef } =
    useCollectionHeart(vm, onEngagement);

  const rawBadges = d.creator.badges ?? [];
  const hasGold = rawBadges.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  const displayBadges = rawBadges.filter((b) => b.kind !== "DELTA" || hasGold);

  return (
    <article className="group w-[168px] shrink-0 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      {/* Graphic — square tier tone, price BL, kebab BR, hover creator overlay */}
      <div
        className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700 transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]"
        style={{ background: t.cardBg }}
      >
        <div
          aria-hidden
          className="absolute inset-0 grid place-items-center text-[54px] transition-transform duration-300 group-hover:scale-[1.05]"
          style={{ color: `rgba(${t.rgb},0.95)`, filter: `drop-shadow(0 0 24px rgba(${t.glowRgb},0.45))` }}
        >
          ◆
        </div>

        {/* tier serial — top-left identity */}
        <span
          className="absolute left-2 top-2 z-10 rounded-md bg-black/60 px-1.5 py-0.5 font-mono text-[9.5px] font-extrabold uppercase tracking-wider opacity-0 backdrop-blur-sm transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100"
          style={{ color: `rgb(${t.rgb})` }}
        >
          {t.label} #{String(d.serial).padStart(4, "0")}
        </span>

        {/* hover — dim + creator overlay centered on the art */}
        <div className="absolute inset-0 z-[5] flex items-center justify-center bg-black/55 opacity-0 backdrop-blur-[2px] transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
          <span className="flex max-w-[92%] items-center gap-2 rounded-xl bg-black/50 px-2.5 py-2">
            <span ref={creatorRef} className="relative h-8 w-8 shrink-0 overflow-hidden rounded-lg bg-ink-800 ring-1 ring-inset ring-white/15">
              {d.creator.avatarUrl ? (
                <img src={d.creator.avatarUrl} alt={d.creator.username} className="h-full w-full object-cover" />
              ) : (
                <span aria-hidden className="grid h-full w-full place-items-center text-[10px] font-extrabold uppercase text-ink-300">
                  {d.creator.username.slice(0, 2)}
                </span>
              )}
            </span>
            <span className="min-w-0 truncate text-[12px] font-bold text-blue-400">@{d.creator.username}</span>
            <BadgeRow badges={displayBadges} size={13} max={2} />
          </span>
        </div>

        {/* floor price — bottom-left ON the graphic */}
        <span
          className="absolute bottom-2 left-2 z-10 inline-flex items-baseline gap-1 font-mono text-[13px] font-extrabold tabular-nums text-green-300 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100"
          style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))", textShadow: "0 0 10px rgba(74,222,128,0.4)" }}
          title="Floor price"
        >
          ◎ {d.floorSol.toLocaleString("en-US", { maximumFractionDigits: 3 })}
          <span className="text-[8.5px] font-bold uppercase tracking-wider text-ink-400">floor</span>
        </span>

        {/* share kebab — bottom-right ON the graphic */}
        <span className="absolute bottom-1.5 right-1.5 z-10 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100" style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))" }}>
          <CollectionShareMenu collection={vm} />
        </span>
      </div>

      {/* Below the graphic — ◆ count left, ♥ count right (hover-only; space reserved) */}
      <div className="mt-2 flex items-center justify-between gap-2 px-0.5 opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover:opacity-100">
        <span
          ref={diamondChipRef}
          title="Diamonds earned from hearts"
          className="relative inline-flex items-center gap-1 font-mono text-[12px] font-extrabold tabular-nums text-green-300"
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.5)" }}
        >
          <DiamondGlyph size={13} className="shrink-0" />
          <span key={diamonds} className="sigma-count-pop inline-block">{formatCompactAmount(diamonds)}</span>
          {rewardPulse > 0 ? (
            <span
              key={`p-${rewardPulse}`}
              className="sigma-bond-reward pointer-events-none absolute -top-4 left-0 text-[11px] font-extrabold text-green-300"
            >
              +1
            </span>
          ) : null}
        </span>
        <button
          ref={heartBtnRef}
          type="button"
          onClick={onHeart}
          title="Heart this diamond — once per hour"
          aria-label={`Heart ${d.name}`}
          className="relative inline-flex items-center gap-1 font-mono text-[12px] font-extrabold tabular-nums text-rose-300 transition-transform hover:scale-110 active:scale-90"
        >
          <Heart size={12} fill="currentColor" strokeWidth={0} />
          <span key={hearts} className="sigma-count-pop inline-block">{formatCompactAmount(hearts)}</span>
          {note ? (
            <span className="absolute -top-6 right-0 z-20 whitespace-nowrap rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
              {note}
            </span>
          ) : null}
        </button>
      </div>
    </article>
  );
}
