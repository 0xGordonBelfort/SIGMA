"use client";

import Link from "next/link";

// Auctions — Σ loot box card (PLATFORM-ONLY drops). Same card shell as
// AuctionCard, but the media is the house pure-CSS spinning loot cube
// (LootBox3D) over the tier tone, with the platform-authored odds chips
// riding the bottom of the art. Contents reveal to the winner only.

import { Gavel } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { auctionCurrencyGlyph, formatBid } from "@/lib/auctions/format";
import { auctionPill, PILL_TONE, PILL_TIP } from "@/lib/auctions/state";
import type { AuctionVM } from "@/lib/auctions/types";
import { DigitalClock } from "@/components/bagwork/DigitalClock";
import { CircleAvatar } from "@/components/bagwork/CircleAvatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { LootBox3D } from "@/components/ui/LootBox3D";
import { DiamondActionsMenu, SHARE_MENU_ITEMS } from "@/components/diamonds/DiamondActionsMenu";
import { auctionMediaStyle } from "./AuctionCard";

const BTN =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] font-bold transition-all duration-150 ease-out will-change-transform active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none";
const LIFT = "hover:-translate-y-px";
const PRIMARY = "bg-green-500 text-black hover:bg-green-400";

export function LootBoxCard({
  auction,
  onBid,
}: {
  auction: AuctionVM;
  onBid: (a: AuctionVM) => void;
}) {
  const pill = auctionPill(auction);

  return (
    <article className="group relative flex min-w-0 flex-col gap-2.5 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      {/* Whole-card link to the detail page (Bid button sits above it via z-10).
          Demo rows have no detail page — no link. */}
      {!auction.demo ? (
        <Link href={`/diamonds/auctions/${auction.id}`} className="absolute inset-0 z-0 rounded-2xl" aria-label={auction.title} />
      ) : null}
      {/* Media — SQUARE spinning loot cube on the tier tone (matches the collectibles card grammar) */}
      <div
        className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700 transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]"
        style={auctionMediaStyle(auction.tier)}
      >
        <div className="absolute inset-0 grid place-items-center transition-transform duration-300 group-hover:scale-[1.06]">
          <LootBox3D size={84} />
        </div>
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0) 36%, rgba(0,0,0,0.6) 100%)" }}
        />

        <span
          title={PILL_TIP[pill.tone]}
          className={cn(
            "absolute left-2 top-2 z-10 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide",
            PILL_TONE[pill.tone]
          )}
        >
          {pill.label}
        </span>

        <span className="absolute right-2 top-2 z-10" onClick={(e) => e.stopPropagation()}>
          <DiamondActionsMenu items={SHARE_MENU_ITEMS} />
        </span>

        {/* platform-authored odds teaser */}
        {auction.odds?.length ? (
          <div className="absolute bottom-9 left-1/2 z-10 flex -translate-x-1/2 gap-1.5">
            {auction.odds.map((o) => (
              <span
                key={o.label}
                className="rounded-md bg-black/60 px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wide backdrop-blur-sm"
                style={{ color: `rgb(${o.rgb})` }}
              >
                {o.label}
              </span>
            ))}
          </div>
        ) : null}

        <span className="absolute bottom-2 left-2 z-10">
          <DigitalClock deadlineIso={auction.endsAt} size="sm" />
        </span>

        <span
          title={`${auction.bids} bids`}
          className="absolute bottom-2 right-2 z-10 inline-flex items-center gap-1.5 text-[12px] font-extrabold tabular-nums text-white"
          style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))" }}
        >
          <Gavel size={12} className="text-green-300" />
          <span key={auction.bids} className="sigma-count-pop inline-block">{auction.bids}</span>
        </span>
      </div>

      {/* Platform byline */}
      <div className="flex items-center gap-2 px-0.5">
        <CircleAvatar src={auction.seller.avatarUrl} alt={auction.seller.username} size={28} />
        <span className="min-w-0 truncate text-[12px] font-semibold text-ink-300">@{auction.seller.username}</span>
        <BadgeRow badges={auction.seller.badges} size={13} max={2} />
        <span className="ml-auto shrink-0 text-[10.5px] text-ink-500">platform drop</span>
      </div>

      <div className="relative z-10 flex items-end justify-between gap-2 px-0.5">
        <div className="min-w-0">
          <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-[0.14em] text-ink-500">
            Current bid
          </span>
          <span
            className="font-mono text-[17px] font-extrabold leading-none tabular-nums text-green-300"
            style={{ textShadow: "0 0 10px rgba(74,222,128,0.4)" }}
          >
            {auctionCurrencyGlyph(auction.currency)} {formatBid(auction.currentBid, auction.currency)}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onBid(auction)}
          title={`Min increment ${auctionCurrencyGlyph(auction.currency)} ${formatBid(auction.minIncrement, auction.currency)}`}
          className={cn(BTN, LIFT, PRIMARY, "min-w-[92px]")}
        >
          Bid
        </button>
      </div>
    </article>
  );
}
