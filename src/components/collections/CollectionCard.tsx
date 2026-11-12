"use client";

// Collections — launchpad cue card on the LOCKED cue-card shape: square 1:1
// media, rounded-xl (the Creator Token card reference — shape only), tier-tone
// palette. Media carries the status pill top-left, an items chip top-right,
// and the LED clock bottom-left (mint window while LIVE, launch countdown
// while UPCOMING). The text block below, top to bottom:
//   1. title line — collection name left, the vertical share kebab right,
//      tucked directly under the media's bottom-right corner;
//   2. creator row — square-rounded avatar + @handle + badges (a Δ only ever
//      renders beside a gold check);
//   3. mint row — progress bar (minted/supply · price caption) + Mint button;
//   4. corners row — ♥ hearts bottom-left, ◆ diamond count bottom-right
//      (the cue-card grammar, SWAPPED from the original ◆-left/♥-right by
//      founder instruction; the ♥ is reordered with `order-first` so the
//      reward refs stay on their original nodes).
// Hearting fires the app-wide DiamondRewards bus: one heart floats up, the
// diamond metric explodes, one diamond flies to the left-nav PTS counter and
// one to the creator's avatar.

import Link from "next/link";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DigitalClock } from "@/components/bagwork/DigitalClock";
import { formatCompactAmount } from "@/lib/bagwork/format";
import type { CollectionVM } from "@/lib/collections/types";
import { collectionHref } from "@/lib/collections/landingFixtures";
import { useCollectionHeart } from "./useCollectionHeart";
import { CollectionShareMenu } from "./CollectionShareMenu";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

// Button grammar — identical constants to BountyCard/AuctionCard.
const BTN =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] font-bold transition-all duration-150 ease-out will-change-transform active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none";
const LIFT = "hover:-translate-y-px";
const PRIMARY = "bg-green-500 text-black hover:bg-green-400";
const NEUTRAL = "bg-ink-800 text-ink-200 ring-1 ring-inset ring-white/5 hover:bg-ink-700";

// Status pills — bagwork TONE grammar (money states solid, in-flight glassy).
const PILL: Record<CollectionVM["status"], { label: string; cls: string; tip: string }> = {
  LIVE: {
    label: "Minting",
    cls: "bg-green-400 text-black shadow-[0_0_14px_rgba(74,222,128,0.35)]",
    tip: "Minting now — the clock is the mint window",
  },
  UPCOMING: {
    label: "Upcoming",
    cls: "bg-white/10 text-white ring-1 ring-inset ring-white/20 backdrop-blur-sm",
    tip: "Scheduled — the clock counts down to launch",
  },
  SOLD_OUT: {
    label: "Sold out",
    cls: "bg-black/60 text-green-300 ring-1 ring-inset ring-green-400/40 backdrop-blur-sm",
    tip: "Fully minted",
  },
};

/** Media tone: marketplace tier gradient, violet mystery tone for tierless. */
function mediaStyle(tier: CollectionVM["tier"]): React.CSSProperties {
  if (tier) return { background: TIERS[tier].cardBg };
  return {
    background:
      "radial-gradient(circle at 65% 35%, rgba(167,139,250,0.3), transparent 60%), linear-gradient(145deg, #150f2b, #0a0716)",
  };
}

/** USD-first mint label: SOL collections price in dollars at the live
 *  rate ("—" withheld while it's down); diamond mints keep ◆ counts. */
function mintLabel(c: CollectionVM, solUsd: number | null): string {
  if (c.currency !== "SOL")
    return `◆ ${Math.round(c.mintPrice).toLocaleString("en-US")}`;
  // A USD-priced collection needs no rate — mintPriceUsd IS dollars. Checked
  // first because such a row stores 0 in the legacy lamports column, so the
  // native path below would render "$0.00" for a drop that costs $25.
  if (c.mintPriceUsd != null) return `$${c.mintPriceUsd.toFixed(2)}`;
  return solUsd != null ? `$${(c.mintPrice * solUsd).toFixed(2)}` : "—";
}

export function CollectionCard({
  collection: c,
  onMint,
  onEngagement,
}: {
  collection: CollectionVM;
  onMint?: (c: CollectionVM) => void;
  /** Lifts local heart bumps to the page so other surfaces stay in sync. */
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  // USD-first: SOL figures at the live rate; withheld when down.
  const { price: ccSolUsd } = useSolUsd();
  const pill = PILL[c.status];
  const glyphColor = c.tier ? `rgba(${TIERS[c.tier].rgb},0.95)` : "rgba(196,181,253,0.95)";
  const pct = c.supply > 0 ? Math.min(100, Math.round((c.minted / c.supply) * 100)) : 0;

  // Badge pairing rule (BountyCard): a Δ never renders alone — only alongside
  // a gold check. The collection's own verified flag adds the gold check when
  // the creator's badges don't already carry one.
  const rawBadges = c.creator.badges ?? [];
  const hasGold = rawBadges.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  const displayBadges = rawBadges.filter((b) => b.kind !== "DELTA" || hasGold);

  // ── Hearts: the ONE shared engagement hook (bus + cooldown + reconcile).
  const { hearts, diamonds, rewardPulse, note, onHeart, heartBtnRef, diamondChipRef, creatorRef } =
    useCollectionHeart(c, onEngagement);

  return (
    <article className="group flex min-w-0 flex-col gap-2.5 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      {/* Media — square 1:1, rounded-xl (the locked cue-card shape) */}
      <div
        className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700 transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]"
        style={mediaStyle(c.tier)}
      >
        {/* THE GRAPHIC FRONTS THE CARD, not the banner.
            avatarUrl is the collection's main graphic — the image the creator
            supplies specifically for "what people see when browsing" — while
            bannerUrl is the wide hero on the collection's own page. This card
            rendered the banner, which meant a page-shaped image was being
            letterboxed into a square tile.
            bannerUrl stays as the fallback for rows created before the graphic
            became a required field; the glyph remains the last resort. */}
        {c.avatarUrl || c.bannerUrl ? (
          <img
            src={c.avatarUrl ?? c.bannerUrl ?? undefined}
            alt=""
            aria-hidden
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 grid place-items-center text-[64px] transition-transform duration-300 group-hover:scale-[1.04]"
            style={{ color: glyphColor, filter: "drop-shadow(0 6px 24px rgba(0,0,0,0.6))" }}
          >
            {c.glyph}
          </div>
        )}
        {/* legibility scrim */}
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0) 36%, rgba(0,0,0,0.6) 100%)" }}
        />

        {/* status pill — top-left */}
        <span
          title={pill.tip}
          className={cn("absolute left-2 top-2 z-10 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide", pill.cls)}
        >
          {pill.label}
        </span>

        {/* items chip — top-right (ticker slot) */}
        <span
          title={`${c.supply.toLocaleString()} items in this collection`}
          className="absolute right-2 top-2 z-10 rounded-md border border-white/15 bg-black/60 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-widest text-white backdrop-blur-md"
        >
          {formatCompactAmount(c.supply)} items
        </span>

        {/* LED clock ON the media — mint window (LIVE) / launch (UPCOMING) */}
        {c.clockIso ? (
          <span className="absolute bottom-2 left-2 z-10" title={c.status === "UPCOMING" ? "Launches in" : "Mint window"}>
            <DigitalClock deadlineIso={c.clockIso} size="sm" />
          </span>
        ) : null}
      </div>

      {/* Content — floating text block */}
      <div className="flex flex-1 flex-col px-0.5">
        {/* 1 — title line, kebab under the media's bottom-right corner */}
        <div className="flex items-start gap-1.5">
          {/* The collection's page had NO inbound link anywhere in the product,
              which makes "no collection without its page" only half true — the
              page existed and nothing could reach it.
              The TITLE links rather than the whole card: this article already
              contains a heart button and a share menu, and wrapping it would
              swallow both.
              Demo rows are NOT linked — they have no row behind them, so the
              page would 404. */}
          {c.demo ? (
            <h3 className="min-w-0 flex-1 truncate text-[15px] font-extrabold leading-snug text-white">{c.name}</h3>
          ) : (
            <Link
              href={collectionHref(c.slug)}
              className="min-w-0 flex-1 truncate text-[15px] font-extrabold leading-snug text-white hover:underline"
            >
              {c.name}
            </Link>
          )}
          <span className="-mr-1 -mt-0.5 shrink-0">
            <CollectionShareMenu collection={c} />
          </span>
        </div>

        {/* 2 — creator row: square-rounded avatar + handle + badges */}
        <div className="mt-1.5 flex items-center gap-2">
          {/* Ref'd wrapper: the rewards bus flies the creator's diamond here. */}
          <span ref={creatorRef} className="relative h-7 w-7 shrink-0 overflow-hidden rounded-lg bg-ink-800 ring-1 ring-inset ring-white/10">
            {c.creator.avatarUrl ? (
              <img src={c.creator.avatarUrl} alt={c.creator.username} className="h-full w-full object-cover" />
            ) : (
              <span aria-hidden className="grid h-full w-full place-items-center text-[11px] font-extrabold uppercase text-ink-300">
                {c.creator.username.slice(0, 2)}
              </span>
            )}
          </span>
          <span className="min-w-0 truncate text-[12px] font-semibold text-ink-300">@{c.creator.username}</span>
          <BadgeRow badges={displayBadges} size={14} max={2} />
        </div>

        {/* 3 — mint row: progress + the status action */}
        <div className="mt-2.5 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-ink-800 ring-1 ring-inset ring-white/5">
              <div
                className="h-full rounded-full transition-[width] duration-700 ease-out"
                style={{
                  width: `${pct}%`,
                  background: "linear-gradient(90deg, rgba(34,197,94,0.7), rgba(134,239,172,1))",
                  boxShadow: "0 0 8px rgba(74,222,128,0.45)",
                }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10.5px] font-semibold tabular-nums text-ink-500">
              <span className="truncate">
                <span key={c.minted} className="sigma-count-pop inline-block text-green-300">
                  {c.minted.toLocaleString()}
                </span>{" "}
                / {c.supply.toLocaleString()} minted
              </span>
              <span
                className="shrink-0 font-extrabold text-green-300"
                style={{ textShadow: "0 0 8px rgba(74,222,128,0.4)" }}
                title={c.status === "SOLD_OUT" ? "Minted-out price" : "Mint price"}
              >
                {mintLabel(c, ccSolUsd)}
              </span>
            </div>
          </div>
          {c.status === "LIVE" ? (
            <button type="button" onClick={() => onMint?.(c)} className={cn(BTN, LIFT, PRIMARY, "min-w-[76px] shrink-0")}>
              Mint
            </button>
          ) : c.status === "UPCOMING" ? (
            <button type="button" onClick={() => onMint?.(c)} className={cn(BTN, LIFT, NEUTRAL, "min-w-[76px] shrink-0")}>
              Notify me
            </button>
          ) : (
            <button type="button" onClick={() => onMint?.(c)} className={cn(BTN, LIFT, NEUTRAL, "min-w-[76px] shrink-0")}>
              View
            </button>
          )}
        </div>

        {/* 4 — corners: ♥ hearts bottom-left, ◆ diamonds bottom-right.
            Metrics are HOVER-ONLY on the landing carousels (space reserved,
            opacity swap — no layout shift; focus keeps them reachable). */}
        <div className="mt-2.5 flex items-center justify-between gap-2 opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover:opacity-100">
          <span
            ref={diamondChipRef}
            title="Diamonds earned from hearts — you and the creator each get 1 per heart"
            className="relative inline-flex items-center gap-1.5 text-[14px] font-extrabold tabular-nums text-green-300"
            style={{ textShadow: "0 0 8px rgba(74,222,128,0.5)" }}
          >
            <DiamondGlyph size={15} className="shrink-0" />
            <span key={diamonds} className="sigma-count-pop inline-block">{formatCompactAmount(diamonds)}</span>
            {rewardPulse > 0 ? (
              <span
                key={`p-${rewardPulse}`}
                className="sigma-bond-reward pointer-events-none absolute -top-4 left-0 text-[12px] font-extrabold text-green-300"
              >
                +1
              </span>
            ) : null}
          </span>

          <button
            ref={heartBtnRef}
            type="button"
            onClick={onHeart}
            title="Heart this collection — you and the creator each earn a diamond. Once per hour."
            aria-label={`Heart ${c.name}`}
            // order-first = ♥ bottom-LEFT, ◆ bottom-RIGHT (the founder's swap
            // of the old ◆-left/♥-right cue-card grammar). Reordering via
            // `order` rather than moving the JSX keeps heartBtnRef /
            // diamondChipRef on their original nodes, so the DiamondRewards
            // flyers still launch from the ♥ and land on the ◆.
            className="relative order-first inline-flex items-center gap-1.5 text-[14px] font-extrabold tabular-nums text-rose-300 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:scale-110 hover:text-rose-200 active:scale-90"
          >
            <Heart size={15} fill="currentColor" strokeWidth={0} />
            <span key={hearts} className="sigma-count-pop inline-block">{formatCompactAmount(hearts)}</span>
            {note ? (
              <span className="absolute -top-6 right-0 z-20 whitespace-nowrap rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
                {note}
              </span>
            ) : null}
          </button>
        </div>
      </div>
    </article>
  );
}
