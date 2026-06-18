"use client";

// DiamondBundleCard — one fixed-price diamond listing in the Diamond Marketplace
// grid.
//
// Speaks the live-card vocabulary (16:9 media, translate-only hover lift, square
// Avatar footer) but with the marketplace's premium green-black surface
// (DIAMOND_CARD_BG, shared with the hero so they match). The media uses the new
// green Gem symbol (same as the sidebar): a crisp centered gem that gently floats
// + shimmies, over a backdrop of several blurred gems (the hero's energy, brought
// down to the cards). Below: a larger seller row (bigger avatar + @handle, gold
// check + Delta badge), then the price metrics and an amount→Buy hover-flip button.
import { memo } from "react";
import Link from "next/link";
import { Gem } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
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
        {/* ── Media (16:9) — premium green-black surface, floating gem ── */}
        <div
          className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700"
          style={{ background: DIAMOND_CARD_BG }}
        >
          {/* blurred gem backdrop — the hero's treatment, more + smaller gems */}
          <div aria-hidden className="absolute inset-0 overflow-hidden">
            <span className="absolute -right-3 top-1/2 -translate-y-1/2 text-green-400/40 blur-[5px]">
              <Gem size={104} fill="currentColor" />
            </span>
            <span className="absolute -bottom-5 -left-5 text-green-500/30 blur-md">
              <Gem size={78} fill="currentColor" />
            </span>
            <span className="absolute -top-7 left-[34%] text-green-400/25 blur-md">
              <Gem size={62} fill="currentColor" />
            </span>
            <span className="absolute top-[16%] left-[6%] text-green-400/30 blur-[4px]">
              <Gem size={42} fill="currentColor" />
            </span>
            <span className="absolute bottom-[14%] right-[24%] text-green-500/25 blur-[5px]">
              <Gem size={38} fill="currentColor" />
            </span>
          </div>
          {/* main gem — gently floats + shimmies, inside a translucent display
              frame (same rounded-square treatment as the hero's featured gem) */}
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="grid h-[82px] w-[82px] place-items-center rounded-2xl border border-green-400/20 bg-white/[0.03] shadow-[inset_0_0_20px_rgba(74,222,128,0.10)]">
              <span className="animate-diamond-float text-green-300">
                <Gem size={64} />
              </span>
            </div>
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
            <Gem size={13} />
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
