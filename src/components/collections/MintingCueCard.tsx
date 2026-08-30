"use client";

// Diamonds landing — Currently Minting carousel card. Square cue-card art
// that reads CLEAN at rest: just the graphic, the small MINTING/UPCOMING
// badge top-left, and the live LED clock bottom-left. EVERYTHING else —
// title + share kebab, creator row (square-rounded pfp, blue @handle, gold
// check + Δ), mint progress + price + Mint button, ◆/♥ engagement — slides
// up ON the graphic when you hover. Shares useCollectionHeart, so hearts
// fire the full DiamondRewards sequence and stay in sync with the table.

import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DigitalClock } from "@/components/bagwork/DigitalClock";
import { formatCompactAmount } from "@/lib/bagwork/format";
import type { CollectionVM } from "@/lib/collections/types";
import { CollectionShareMenu } from "./CollectionShareMenu";
import { useCollectionHeart } from "./useCollectionHeart";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

const PILL: Record<CollectionVM["status"], { label: string; cls: string }> = {
  LIVE: { label: "Minting", cls: "bg-green-400 text-black shadow-[0_0_14px_rgba(74,222,128,0.35)]" },
  UPCOMING: { label: "Upcoming", cls: "bg-white/10 text-white ring-1 ring-inset ring-white/20 backdrop-blur-sm" },
  SOLD_OUT: { label: "Sold out", cls: "bg-black/60 text-green-300 ring-1 ring-inset ring-green-400/40 backdrop-blur-sm" },
};

function mediaStyle(tier: CollectionVM["tier"]): React.CSSProperties {
  if (tier) return { background: TIERS[tier].cardBg };
  return {
    background:
      "radial-gradient(circle at 65% 35%, rgba(167,139,250,0.3), transparent 60%), linear-gradient(145deg, #150f2b, #0a0716)",
  };
}

export function MintingCueCard({
  collection: c,
  onMint,
  onEngagement,
}: {
  collection: CollectionVM;
  onMint?: (c: CollectionVM) => void;
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  // USD-first: SOL figures at the live rate; withheld when down.
  const { price: mcSolUsd } = useSolUsd();
  const glyphColor = c.tier ? `rgba(${TIERS[c.tier].rgb},0.95)` : "rgba(196,181,253,0.95)";
  const pct = c.supply > 0 ? Math.min(100, Math.round((c.minted / c.supply) * 100)) : 0;
  const { hearts, diamonds, rewardPulse, note, onHeart, heartBtnRef, diamondChipRef, creatorRef } =
    useCollectionHeart(c, onEngagement);

  const rawBadges = c.creator.badges ?? [];
  const hasGold = rawBadges.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  const displayBadges = rawBadges.filter((b) => b.kind !== "DELTA" || hasGold);
  // mintPriceUsd IS dollars and needs no rate; a USD-priced row stores 0 in
  // the legacy lamports column, so the native branch would print "$0.00".
  const price =
    c.mintPriceUsd != null
      ? `$${c.mintPriceUsd.toFixed(2)}`
      : c.currency === "SOL"
        ? mcSolUsd != null
          ? `$${(c.mintPrice * mcSolUsd).toFixed(2)}`
          : "—"
        : `◆ ${Math.round(c.mintPrice).toLocaleString()}`;

  return (
    <article className="group w-[316px] shrink-0 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      <div
        className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700 transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]"
        style={mediaStyle(c.tier)}
      >
        {c.bannerUrl ? (
          <img src={c.bannerUrl} alt="" aria-hidden loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]" />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 grid place-items-center text-[72px] transition-transform duration-300 group-hover:scale-[1.04]"
            style={{ color: glyphColor, filter: "drop-shadow(0 6px 24px rgba(0,0,0,0.6))" }}
          >
            {c.glyph}
          </div>
        )}

        {/* rest chrome: MINTING badge + LED clock only */}
        <span className={cn("absolute left-2 top-2 z-10 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide", PILL[c.status].cls)}>
          {PILL[c.status].label}
        </span>
        {c.clockIso ? (
          // Deliberately NOT pinned on touch: the clock and the ◆ chip share
          // bottom-2 left-2 and swap, so forcing either one visible on touch
          // stacks the two on top of each other at 375px.
          <span className="absolute bottom-2 left-2 z-10 transition-opacity duration-200 group-hover:opacity-0">
            <DigitalClock deadlineIso={c.clockIso} size="sm" />
          </span>
        ) : null}

        {/* hover sheet — everything else, ON the graphic */}
        {/* [@media(hover:none)] = touch: there is no hover to reveal this, so
            without it the carousel is unlabeled squares AND the invisible Mint
            button below still swallows taps. Pointer devices are unchanged. */}
        <div className="absolute inset-x-0 bottom-0 z-[5] flex flex-col gap-2 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-3 pb-10 pt-10 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
          {/* title + kebab */}
          <div className="flex items-start gap-1.5">
            <h3 className="min-w-0 flex-1 truncate text-[14.5px] font-extrabold leading-snug text-white">{c.name}</h3>
            <span className="-mr-1 -mt-0.5 shrink-0">
              <CollectionShareMenu collection={c} />
            </span>
          </div>
          {/* creator row */}
          <div className="flex items-center gap-2">
            <span ref={creatorRef} className="relative h-6 w-6 shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1 ring-inset ring-white/15">
              {c.creator.avatarUrl ? (
                <img src={c.creator.avatarUrl} alt={c.creator.username} className="h-full w-full object-cover" />
              ) : (
                <span aria-hidden className="grid h-full w-full place-items-center text-[9px] font-extrabold uppercase text-ink-300">
                  {c.creator.username.slice(0, 2)}
                </span>
              )}
            </span>
            <span className="min-w-0 truncate text-[12px] font-semibold text-blue-400">@{c.creator.username}</span>
            <BadgeRow badges={displayBadges} size={13} max={2} />
          </div>
          {/* progress + price + action */}
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10 ring-1 ring-inset ring-white/10">
                <div
                  className="h-full rounded-full transition-[width] duration-700 ease-out"
                  style={{ width: `${pct}%`, background: "linear-gradient(90deg, rgba(34,197,94,0.7), rgba(134,239,172,1))", boxShadow: "0 0 8px rgba(74,222,128,0.45)" }}
                />
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] font-semibold tabular-nums text-ink-300">
                <span className="truncate">
                  <span key={c.minted} className="sigma-count-pop inline-block text-green-300">{c.minted.toLocaleString()}</span> / {c.supply.toLocaleString()}
                </span>
                <span className="shrink-0 font-extrabold text-green-300" style={{ textShadow: "0 0 8px rgba(74,222,128,0.4)" }}>{price}</span>
              </div>
            </div>
            {/* LIVE only. UPCOMING used to read "Notify me" and SOLD_OUT
                "View", but neither had any backing behavior (no notify
                subscription, no collection detail page yet) — a silent no-op
                button reads as broken, so those states show no button until
                the real destinations exist. */}
            {c.status === "LIVE" ? (
              <button
                type="button"
                onClick={() => onMint?.(c)}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center justify-center rounded-lg px-3.5 text-[12.5px] font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-px active:scale-[0.97]",
                  "bg-green-500 text-black hover:bg-green-400"
                )}
              >
                Mint
              </button>
            ) : null}
          </div>
        </div>

        {/* ◆ / ♥ — pinned to the card's bottom corners on hover (the same
            left/right arrangement as the Diamonds carousel). */}
        <span
          ref={diamondChipRef}
          title="Diamonds earned from hearts"
          className={cn(
            "absolute bottom-2 left-2 z-[6] inline-flex items-center gap-1.5 font-mono text-[13px] font-extrabold tabular-nums text-green-300 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100",
            // On touch there is no hover to reveal this. Only pin it when the
            // LED clock is absent — they share bottom-2 left-2 and would
            // otherwise render stacked on top of each other at 375px.
            !c.clockIso && "[@media(hover:none)]:opacity-100"
          )}
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.5)", filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))" }}
        >
          <DiamondGlyph size={14} className="shrink-0" />
          <span key={diamonds} className="sigma-count-pop inline-block">{formatCompactAmount(diamonds)}</span>
          {rewardPulse > 0 ? (
            <span key={`p-${rewardPulse}`} className="sigma-bond-reward pointer-events-none absolute -top-4 left-0 text-[12px] font-extrabold text-green-300">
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
          // [@media(hover:none)]: the heart is a real control — on touch it was
          // invisible yet tappable in the card's bottom-right corner.
          className="absolute bottom-2 right-2 z-[6] inline-flex items-center gap-1.5 font-mono text-[13px] font-extrabold tabular-nums text-rose-300 opacity-0 transition-[transform,opacity] duration-200 hover:scale-110 active:scale-90 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
          style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))" }}
        >
          <Heart size={13} fill="currentColor" strokeWidth={0} />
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
