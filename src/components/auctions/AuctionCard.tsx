"use client";

import Link from "next/link";

// Auctions — NFT auction card. A natural extension of the BountyCard grammar
// (same pills, same LED clock, same byline + button language) on the Diamond
// Marketplace's tier-toned media palette: SQUARE tier-gradient art (or the NFT
// image when present), status pill top-left, share kebab top-right, live LED
// DigitalClock bottom-left ON the media, bid count bottom-right, then the
// seller byline and the CURRENT BID vs Bid button bottom row.

import Image from "next/image";
import { useState } from "react";
import { Gavel } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { auctionCurrencyGlyph, ended, formatBid, formatBidUsd } from "@/lib/auctions/format";
import { auctionPill, PILL_TONE, PILL_TIP } from "@/lib/auctions/state";
import type { AuctionVM } from "@/lib/auctions/types";
import { DigitalClock } from "@/components/bagwork/DigitalClock";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondActionsMenu, SHARE_MENU_ITEMS } from "@/components/diamonds/DiamondActionsMenu";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

// Button grammar — identical constants to BountyCard.
const BTN =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] font-bold transition-all duration-150 ease-out will-change-transform active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none";
const LIFT = "hover:-translate-y-px";
const PRIMARY = "bg-green-500 text-black hover:bg-green-400";

/** Media tone: marketplace tier gradient, or the violet "mystery/other" tone
 *  for non-tier NFTs (inscriptions, external mints). */
export function auctionMediaStyle(tier: AuctionVM["tier"]): React.CSSProperties {
  if (tier) return { background: TIERS[tier].cardBg };
  return {
    background:
      "radial-gradient(circle at 65% 35%, rgba(167,139,250,0.3), transparent 60%), linear-gradient(145deg, #150f2b, #0a0716)",
  };
}

export function AuctionCard({
  auction,
  onBid,
}: {
  auction: AuctionVM;
  onBid: (a: AuctionVM) => void;
}) {
  // USD-first: bid figures at the live rate; withheld when down.
  const { price: cardSolUsd } = useSolUsd();
  const pill = auctionPill(auction);
  // Rows only leave the board when the settle cron flips them to ENDED, so an
  // expired-but-still-LIVE auction can sit here with a dead clock. The pill
  // already says "Ended" — the Bid button used to stay live and opened a
  // BidModal whose only CTA was a disabled "Auction ended".
  const isOver = ended(auction.endsAt);
  const glyphColor = auction.tier ? `rgba(${TIERS[auction.tier].rgb},0.95)` : "rgba(196,181,253,0.95)";
  // Share menu "React" → Clip Studio in reaction mode over this auction
  // (state-held so the source reference stays stable — the DiamondBundleCard pattern).
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(null);
  const bidLine = formatBidUsd(auction.currentBid, auction.currency, cardSolUsd);
  const shareLine = `🔨 Auction: ${auction.title} — current bid ${bidLine} · ${auction.bids} bids`;

  return (
    <article className="group relative flex min-w-0 flex-col gap-2.5 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      {/* Media — SQUARE tier tone (matches the collectibles card grammar), BountyCard chrome */}
      <div
        className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700 transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]"
        style={auctionMediaStyle(auction.tier)}
      >
        {auction.imageUrl ? (
          <Image
            src={auction.imageUrl}
            alt=""
            aria-hidden
            fill
            sizes="(max-width: 768px) 100vw, 300px"
            className="object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 grid place-items-center text-[52px] transition-transform duration-300 group-hover:scale-[1.04]"
            style={{ color: glyphColor, filter: "drop-shadow(0 6px 24px rgba(0,0,0,0.6))" }}
          >
            {auction.glyph}
          </div>
        )}
        {/* legibility scrim */}
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0) 36%, rgba(0,0,0,0.6) 100%)" }}
        />

        {/* status pill — bagwork TONE grammar */}
        <span
          title={PILL_TIP[pill.tone]}
          className={cn(
            "absolute left-2 top-2 z-10 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide",
            PILL_TONE[pill.tone]
          )}
        >
          {pill.label}
        </span>

        {/* share kebab — the marketplace's own menu (Post · Quote Post · DM) */}
        <span className="absolute right-2 top-2 z-10" onClick={(e) => e.stopPropagation()}>
          <DiamondActionsMenu
            items={SHARE_MENU_ITEMS}
            share={{
              title: auction.title,
              subtitle: `Current bid ${bidLine} · @${auction.seller.username}`,
              avatarUrl: auction.imageUrl ?? auction.seller.avatarUrl,
              emoji: auction.glyph,
              message: shareLine,
              path: auction.demo ? undefined : `/diamonds/auctions/${auction.id}`,
            }}
            onReact={() =>
              setReactSource(
                makeReactionSource({
                  id: auction.id,
                  title: auction.title,
                  thumbnailUrl: auction.imageUrl,
                  postText: shareLine,
                  author: {
                    username: auction.seller.username,
                    displayName: auction.seller.displayName,
                    avatarUrl: auction.seller.avatarUrl,
                  },
                })
              )
            }
          />
        </span>

        {/* LED clock ON the media — same behavior as bagwork (heat states) */}
        <span className="absolute bottom-2 left-2 z-10">
          <DigitalClock deadlineIso={auction.endsAt} size="sm" />
        </span>

        {/* bid count */}
        <span
          title={`${auction.bids} bids`}
          className="absolute bottom-2 right-2 z-10 inline-flex items-center gap-1.5 text-[12px] font-extrabold tabular-nums text-white"
          style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))" }}
        >
          <Gavel size={12} className="text-green-300" />
          <span key={auction.bids} className="sigma-count-pop inline-block">{auction.bids}</span>
        </span>
      </div>

      {/* Seller byline — bagwork grammar (circular avatar, gold-check pairing) */}
      <div className="flex items-center gap-2 px-0.5">
        <Avatar src={auction.seller.avatarUrl} alt={auction.seller.username} size={28} />
        <span className="min-w-0 truncate text-[12px] font-semibold text-ink-300">@{auction.seller.username}</span>
        <BadgeRow badges={auction.seller.badges} size={13} max={2} />
        <span className="ml-auto shrink-0 text-[10.5px] text-ink-500">
          {auction.kind === "LOOT_BOX" ? "platform drop" : auction.verified ? "verified cNFT" : "NFT auction"}
        </span>
      </div>

      {/* Bottom row — CURRENT BID vs the Bid action */}
      <div className="relative z-10 flex items-end justify-between gap-2 px-0.5">
        <div className="min-w-0">
          <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-[0.14em] text-ink-500">
            Current bid
          </span>
          <span
            className="font-mono text-[17px] font-extrabold leading-none tabular-nums text-green-300"
            style={{ textShadow: "0 0 10px rgba(74,222,128,0.4)" }}
          >
            {formatBidUsd(auction.currentBid, auction.currency, cardSolUsd)}
          </span>
        </div>
        <button
          type="button"
          disabled={isOver}
          onClick={() => onBid(auction)}
          title={
            isOver
              ? "This auction has ended"
              : `Min increment ${formatBidUsd(auction.minIncrement, auction.currency, cardSolUsd)}`
          }
          className={cn(BTN, LIFT, PRIMARY, "min-w-[92px]")}
        >
          {isOver ? "Ended" : "Bid"}
        </button>
      </div>

      {/* Whole-card link to the detail page (Bid button + kebab sit above it
          via z-10). Demo rows have no detail page — no link.
          It has to be the LAST positioned child: it and the media both paint
          at z-index 0/auto, so paint order is TREE order — rendered first, the
          media won hit-testing over the whole square and only the ~28px seller
          byline navigated. Same ordering as the landing's auction mini-card. */}
      {!auction.demo ? (
        <Link href={`/diamonds/auctions/${auction.id}`} className="absolute inset-0 z-0 rounded-2xl" aria-label={auction.title} />
      ) : null}

      {/* Clip Studio in reaction mode — share menu → React. Lazy until
          the first open, so the board's many cards pay no cost. */}
      <ReactStudioLauncher source={reactSource} onClose={() => setReactSource(null)} />
    </article>
  );
}
