"use client";

// Diamonds landing — trending rail cue card. The locked square cue-card shape
// at rail size: rank chip top-left on the tier-toned art, name + gold check,
// square-rounded creator row. At rest it's minimal; HOVER slides up the
// metrics sheet — ◆ diamonds (burst origin), tappable ♥ (fires the shared
// engagement hook → full DiamondRewards sequence), mint price, and the
// standard share kebab. Same hover-reveal grammar as the mockup.

import { Heart } from "lucide-react";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { formatCompactAmount } from "@/lib/bagwork/format";
import type { CollectionVM } from "@/lib/collections/types";
import { CollectionShareMenu } from "./CollectionShareMenu";
import { useCollectionHeart } from "./useCollectionHeart";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

function mediaStyle(tier: CollectionVM["tier"]): React.CSSProperties {
  if (tier) return { background: TIERS[tier].cardBg };
  return {
    background:
      "radial-gradient(circle at 65% 35%, rgba(167,139,250,0.3), transparent 60%), linear-gradient(145deg, #150f2b, #0a0716)",
  };
}

export function TrendingCueCard({
  collection: c,
  rank,
  onEngagement,
}: {
  collection: CollectionVM;
  rank: number;
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  // USD-first: SOL figures at the live rate; withheld when down.
  const { price: tcSolUsd } = useSolUsd();
  const glyphColor = c.tier ? `rgba(${TIERS[c.tier].rgb},0.95)` : "rgba(196,181,253,0.95)";
  const { hearts, diamonds, rewardPulse, note, onHeart, heartBtnRef, diamondChipRef, creatorRef } =
    useCollectionHeart(c, onEngagement);

  const rawBadges = c.creator.badges ?? [];
  const hasGold = rawBadges.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  const displayBadges = rawBadges.filter((b) => b.kind !== "DELTA" || hasGold);

  return (
    <article className="group w-[168px] shrink-0 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      {/* Square art — rank chip + hover metrics sheet */}
      <div
        className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700 transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]"
        style={mediaStyle(c.tier)}
      >
        <div
          aria-hidden
          className="absolute inset-0 grid place-items-center text-[42px] transition-transform duration-300 group-hover:scale-[1.05]"
          style={{ color: glyphColor, filter: "drop-shadow(0 5px 20px rgba(0,0,0,0.6))" }}
        >
          {c.glyph}
        </div>
        <span
          className="absolute left-2 top-2 z-10 rounded-md bg-green-300 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-black"
          style={{ boxShadow: "0 0 10px rgba(74,222,128,0.45)" }}
          title="Trending rank — 24h heart velocity"
        >
          #{rank}
        </span>

        {/* hover metrics sheet — ◆ / tappable ♥ / price / kebab */}
        <div className="absolute inset-x-0 bottom-0 z-10 flex items-center gap-2 rounded-b-xl bg-gradient-to-t from-black/90 via-black/60 to-transparent px-2.5 pb-2 pt-7 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
          <span
            ref={diamondChipRef}
            title="Diamonds earned from hearts"
            className="relative inline-flex items-center gap-1 font-mono text-[11px] font-extrabold tabular-nums text-green-300"
            style={{ textShadow: "0 0 8px rgba(74,222,128,0.5)" }}
          >
            <DiamondGlyph size={12} className="shrink-0" />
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
            title="Heart this collection — once per hour"
            aria-label={`Heart ${c.name}`}
            // order-first = ♥ LEFT, ◆ RIGHT (the founder's swap). Only the
            // heart is reordered, so the price (ml-auto) and the kebab keep
            // their positions on the right; and because the JSX did not move,
            // heartBtnRef / diamondChipRef stay on their original nodes and the
            // reward flyers still fly ♥ → ◆.
            className="relative order-first inline-flex items-center gap-1 font-mono text-[11px] font-extrabold tabular-nums text-rose-300 transition-transform hover:scale-110 active:scale-90"
          >
            <Heart size={11} fill="currentColor" strokeWidth={0} />
            <span key={hearts} className="sigma-count-pop inline-block">{formatCompactAmount(hearts)}</span>
            {note ? (
              <span className="absolute -top-6 left-0 z-20 whitespace-nowrap rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
                {note}
              </span>
            ) : null}
          </button>
          <span className="ml-auto font-mono text-[11px] font-extrabold text-white">
            {/* USD price first — see MintingCueCard for why. */}
            {c.mintPriceUsd != null
              ? `$${c.mintPriceUsd.toFixed(2)}`
              : c.currency === "SOL"
                ? tcSolUsd != null
                  ? `$${(c.mintPrice * tcSolUsd).toFixed(2)}`
                  : "—"
                : `◆ ${formatCompactAmount(c.mintPrice)}`}
          </span>
          <span className="-mr-1">
            <CollectionShareMenu collection={c} />
          </span>
        </div>
      </div>

      {/* name + creator row */}
      <div className="mt-2 flex items-center gap-1 px-0.5">
        <h4 className="min-w-0 truncate text-[12.5px] font-extrabold leading-snug text-white">{c.name}</h4>
      </div>
      <div className="mt-1 flex items-center gap-1.5 px-0.5">
        <span ref={creatorRef} className="relative h-[18px] w-[18px] shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1 ring-inset ring-white/10">
          {c.creator.avatarUrl ? (
            <img src={c.creator.avatarUrl} alt={c.creator.username} className="h-full w-full object-cover" />
          ) : (
            <span aria-hidden className="grid h-full w-full place-items-center text-[7px] font-extrabold uppercase text-ink-300">
              {c.creator.username.slice(0, 2)}
            </span>
          )}
        </span>
        <span className="min-w-0 truncate text-[10.5px] font-semibold text-ink-500">@{c.creator.username}</span>
        <BadgeRow badges={displayBadges} size={11} max={2} />
      </div>
    </article>
  );
}
