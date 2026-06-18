"use client";

// DiamondBundleCard — one fixed-price diamond listing in the Diamond Marketplace
// grid.
//
// Speaks the live-card vocabulary (16:9 media, translate-only hover lift, square
// Avatar footer) but with the marketplace's premium green-black surface
// (DIAMOND_CARD_BG, shared with the hero so they match). The media centers the
// glowing green DiamondGlyph with a subtle breathing motion — no frame around it.
// Below: a larger seller row (bigger avatar + @handle, gold check + Delta badge),
// then the price metrics and an amount→Buy hover-flip button.
import { memo } from "react";
import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatCount } from "@/lib/streams/format";
import { formatSol, formatSolEach } from "@/lib/diamonds/format";
import { DIAMOND_CARD_BG } from "@/lib/diamonds/style";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

export const DiamondBundleCard = memo(function DiamondBundleCard({
  bundle,
  onBuy,
}: {
  bundle: DiamondBundleVM;
  /** Buy CTA handler. Real purchase flow is wired later; preview no-ops. */
  onBuy?: (bundle: DiamondBundleVM) => void;
}) {
  const { seller } = bundle;
  const perDiamond = bundle.priceSol / bundle.amount;

  return (
    <div className="group min-w-0 transition-transform duration-200 ease-out hover:-translate-y-1.5">
      {/* Clickable region: media + seller. The Buy button lives outside it. */}
      <div className="relative">
        {/* ── Media (16:9) — premium green-black surface, centered glowing diamond ── */}
        <div
          className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700"
          style={{ background: DIAMOND_CARD_BG }}
        >
          {/* blurred diamond backdrop — same treatment as the hero banner */}
          <div aria-hidden className="absolute inset-0 overflow-hidden">
            <span className="absolute -right-3 top-1/2 -translate-y-1/2 text-green-400/45 blur-[5px]">
              <DiamondGlyph size={112} glow={false} />
            </span>
            <span className="absolute -bottom-5 -left-4 text-green-500/30 blur-md">
              <DiamondGlyph size={84} glow={false} />
            </span>
            <span className="absolute -top-6 left-[36%] text-green-400/25 blur-md">
              <DiamondGlyph size={68} glow={false} />
            </span>
          </div>
          {/* centered crisp breathing diamond */}
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="animate-diamond-breathe text-green-300">
              <DiamondGlyph size={58} glow={false} />
            </span>
          </div>
        </div>

        {/* ── Seller row — larger avatar + @handle, gold check + Delta badge ── */}
        <div className="mt-2.5 flex min-w-0 items-center gap-2.5 px-0.5">
          <Avatar
            src={seller.avatarUrl}
            alt={seller.displayName ?? seller.username}
            size={40}
            className="shrink-0 ring-1 ring-ink-700"
          />
          <div className="flex min-w-0 items-center text-[14px] font-semibold leading-tight text-ink-100">
            <span className="truncate">@{seller.username}</span>
            {seller.badges?.length ? (
              <BadgeRow badges={seller.badges} size={14} max={2} />
            ) : null}
          </div>
        </div>

        {/* Stretched link over media + seller → listing detail. */}
        <Link
          href={`/diamonds/${bundle.id}`}
          aria-label={`${bundle.amount} diamonds from @${seller.username} for ${formatSol(bundle.priceSol)} SOL`}
          className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
        />
      </div>

      {/* ── Price metrics + amount→Buy hover-flip button ── */}
      <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
        <div className="leading-tight">
          <div className="flex items-baseline gap-1">
            <span className="text-[15px] font-extrabold tabular-nums text-white">
              {formatSol(bundle.priceSol)}
            </span>
            <span className="text-[11px] font-bold text-ink-400">SOL</span>
          </div>
          <div className="mt-0.5 text-[10px] font-medium tabular-nums text-ink-400">
            {formatSolEach(perDiamond)} each
          </div>
        </div>
        <button
          type="button"
          onClick={() => onBuy?.(bundle)}
          aria-label={`Buy ${bundle.amount} diamonds for ${formatSol(bundle.priceSol)} SOL`}
          className="group/buy relative inline-flex h-9 min-w-[92px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-green-400/15 px-3.5 text-[13px] font-bold text-green-200 ring-1 ring-inset ring-green-400/30 transition hover:bg-green-400/25 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300"
        >
          {/* default: the diamond amount */}
          <span className="inline-flex items-center gap-1 tabular-nums transition-opacity duration-150 group-hover/buy:opacity-0">
            <DiamondGlyph size={13} glow={false} />
            {formatCount(bundle.amount)}
          </span>
          {/* hover: Buy */}
          <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover/buy:opacity-100">
            Buy
          </span>
        </button>
      </div>
    </div>
  );
});
