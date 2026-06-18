"use client";

// DiamondBundleCard — one fixed-price diamond listing in the Diamond Marketplace
// grid.
//
// Speaks the exact live-card vocabulary so the marketplace feels identical to the
// /streams cue cards: a 16:9 rounded-xl ink-700 framed media panel on the standard
// two-tone ink surface, translate-only hover lift, square Avatar footer. The media
// centers the canonical green DiamondGlyph inside a rounded-square frame with a
// subtle breathing motion (nothing else over it). Below: the seller row, then the
// metrics row — the bundle quantity as a thick, tall green number in line with the
// price/per-diamond — and a full-width Buy CTA.
import { memo } from "react";
import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatCount } from "@/lib/streams/format";
import { formatSol, formatSolEach } from "@/lib/diamonds/format";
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
      {/* Clickable region: media + seller. The metrics + Buy live outside it. */}
      <div className="relative">
        {/* ── Media (16:9) — standard two-tone ink surface, centered framed diamond ── */}
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700 bg-gradient-to-br from-ink-700 to-ink-900">
          {/* soft green halo concentrated behind the framed diamond */}
          <div
            aria-hidden
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(60% 70% at 50% 50%, rgba(74,222,128,0.16), transparent 70%)",
            }}
          />
          {/* centered diamond in a rounded-square frame with subtle motion */}
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="grid h-[72px] w-[72px] place-items-center rounded-2xl border border-green-400/30 bg-green-400/[0.06] shadow-[inset_0_0_20px_rgba(74,222,128,0.10)]">
              <span className="animate-diamond-breathe text-green-300">
                <DiamondGlyph size={40} glow={false} />
              </span>
            </div>
          </div>
        </div>

        {/* ── Seller row ── */}
        <div className="mt-2.5 flex min-w-0 items-center gap-2 px-0.5">
          <Avatar
            src={seller.avatarUrl}
            alt={seller.displayName ?? seller.username}
            size={28}
            className="shrink-0 ring-1 ring-ink-700"
          />
          <div className="flex min-w-0 items-center text-[12px] font-medium leading-tight text-ink-200">
            <span className="truncate">@{seller.username}</span>
            {seller.badges?.length ? (
              <BadgeRow badges={seller.badges} size={12} max={1} />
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

      {/* ── Metrics: quantity (thick green) + price/per-diamond ── */}
      <div className="mt-2.5 flex items-end justify-between gap-2 px-0.5">
        <div className="flex items-center gap-1 leading-none text-green-300">
          <DiamondGlyph size={16} glow={false} />
          <span className="text-[22px] font-extrabold tabular-nums">
            {formatCount(bundle.amount)}
          </span>
        </div>
        <div className="text-right leading-tight">
          <div className="flex items-baseline justify-end gap-1">
            <span className="text-[14px] font-extrabold tabular-nums text-white">
              {formatSol(bundle.priceSol)}
            </span>
            <span className="text-[10px] font-bold text-ink-400">SOL</span>
          </div>
          <div className="mt-0.5 text-[10px] font-medium tabular-nums text-ink-400">
            {formatSolEach(perDiamond)} each
          </div>
        </div>
      </div>

      {/* ── Buy ── */}
      <button
        type="button"
        onClick={() => onBuy?.(bundle)}
        aria-label={`Buy ${bundle.amount} diamonds for ${formatSol(bundle.priceSol)} SOL`}
        className="mt-2.5 inline-flex h-9 w-full items-center justify-center rounded-lg bg-green-400/15 text-[13px] font-bold text-green-200 ring-1 ring-inset ring-green-400/30 transition hover:bg-green-400/25 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300"
      >
        Buy
      </button>
    </div>
  );
});
