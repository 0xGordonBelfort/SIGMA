"use client";

// DiamondBundleCard — one rare-collectible listing (Gold / Silver / Bronze) in the
// Diamond Marketplace grid.
//
// Identical design to the original bundle card — 16:9 media, translucent green-black
// surface, translate-only hover lift, a framed gem that gently floats over a backdrop
// of blurred gems, square Avatar footer — but the content + palette are now driven by
// the listing's TIER: the surface, the gem, the backdrop, the tier pill, and the Buy
// button all take the tier's accent colour (applied inline so Tailwind never purges a
// runtime colour). Below: the seller row, then price + a short→Buy hover-flip button.
import { memo } from "react";
import Link from "next/link";
import { Gem } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS, serialTag } from "@/lib/diamonds/tiers";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

export const DiamondBundleCard = memo(function DiamondBundleCard({
  bundle,
  onBuy,
}: {
  bundle: DiamondBundleVM;
  /** Buy CTA handler. Real purchase flow is wired later; preview no-ops. */
  onBuy?: (bundle: DiamondBundleVM) => void;
}) {
  const { seller, tier } = bundle;
  const t = TIERS[tier];
  const ac = (a: number) => `rgba(${t.rgb},${a})`;

  return (
    <div className="group min-w-0 transition-transform duration-200 ease-out hover:-translate-y-1.5">
      {/* Clickable region: media + seller. The Buy button lives outside it. */}
      <div className="relative">
        {/* ── Media (16:9) — tier-toned surface, floating tier gem ── */}
        <div
          className="relative aspect-video w-full overflow-hidden rounded-xl border border-ink-700"
          style={{ background: t.cardBg }}
        >
          {/* blurred tier-gem backdrop — the hero's treatment, more + smaller gems */}
          <div aria-hidden className="absolute inset-0 overflow-hidden">
            <span className="absolute -right-3 top-1/2 -translate-y-1/2 blur-[5px]" style={{ color: ac(0.4) }}>
              <Gem size={104} fill="currentColor" />
            </span>
            <span className="absolute -bottom-5 -left-5 blur-md" style={{ color: ac(0.3) }}>
              <Gem size={78} fill="currentColor" />
            </span>
            <span className="absolute -top-7 left-[34%] blur-md" style={{ color: ac(0.25) }}>
              <Gem size={62} fill="currentColor" />
            </span>
            <span className="absolute top-[16%] left-[6%] blur-[4px]" style={{ color: ac(0.3) }}>
              <Gem size={42} fill="currentColor" />
            </span>
            <span className="absolute bottom-[14%] right-[24%] blur-[5px]" style={{ color: ac(0.25) }}>
              <Gem size={38} fill="currentColor" />
            </span>
          </div>

          {/* tier pill, top-left */}
          <div
            className="absolute left-2 top-2 z-10 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide backdrop-blur-md"
            style={{ color: ac(1), background: ac(0.12), boxShadow: `inset 0 0 0 1px ${ac(0.4)}` }}
          >
            <Gem size={9} fill="currentColor" />
            {t.short}
          </div>

          {/* main gem — gently floats + shimmies, inside a translucent display frame */}
          <div className="absolute inset-0 flex items-center justify-center">
            <div
              className="grid h-[82px] w-[82px] place-items-center rounded-2xl bg-white/[0.03]"
              style={{ border: `1px solid ${ac(0.25)}`, boxShadow: `inset 0 0 20px ${ac(0.12)}` }}
            >
              <span className="animate-diamond-float" style={{ color: ac(1) }}>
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
          aria-label={`${t.label} ${serialTag(bundle.serial)} from @${seller.username} for ${formatSol(bundle.priceSol)} SOL`}
          className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
        />
      </div>

      {/* ── Price + tier label + short→Buy hover-flip button ── */}
      <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
        <div className="leading-tight">
          <div className="flex items-baseline gap-1">
            <span className="text-[15px] font-extrabold tabular-nums text-white">
              {formatSol(bundle.priceSol)}
            </span>
            <span className="text-[11px] font-bold text-ink-400">SOL</span>
          </div>
          <div className="mt-0.5 text-[10px] font-semibold tabular-nums" style={{ color: ac(0.9) }}>
            {t.label} · {serialTag(bundle.serial)}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onBuy?.(bundle)}
          aria-label={`Buy ${t.label} for ${formatSol(bundle.priceSol)} SOL`}
          className="group/buy relative inline-flex h-9 min-w-[92px] shrink-0 items-center justify-center overflow-hidden rounded-lg px-3.5 text-[13px] font-bold transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          style={{ color: ac(1), background: ac(0.15), boxShadow: `inset 0 0 0 1px ${ac(0.3)}` }}
        >
          {/* hover tint (behind the label) */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-150 group-hover/buy:opacity-100"
            style={{ background: ac(0.18) }}
          />
          {/* default: the tier */}
          <span className="relative inline-flex items-center gap-1 transition-opacity duration-150 group-hover/buy:opacity-0">
            <Gem size={13} />
            {t.short}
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
