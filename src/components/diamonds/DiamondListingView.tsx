"use client";

// DiamondListingView — the detail page for a single collectible listing
// (/diamonds/[id]). NFT-detail layout: a large framed, breathing tier gem on the
// left and a buy panel on the right (seller, price, edition, Buy CTA). Reuses the
// exact card/hero design vocabulary (tier-toned surface, rounded-square frame,
// diamond-breathe motion), coloured by the collectible's tier.
//
// Frontend only — the Buy action is product-gated (SOL settlement TBD) and no-ops.
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Gem } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS, serialTag } from "@/lib/diamonds/tiers";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

export function DiamondListingView({
  listing,
  balance,
}: {
  listing: DiamondBundleVM;
  balance: number;
}) {
  const { seller, tier } = listing;
  const t = TIERS[tier];
  const ac = (a: number) => `rgba(${t.rgb},${a})`;
  const sellerName = seller.displayName ?? seller.username;
  const [pending, setPending] = useState(false);

  const onBuy = () => {
    // Real purchase + settlement is product-gated; preview just flashes pending.
    setPending(true);
    setTimeout(() => setPending(false), 900);
  };

  return (
    <div className="mx-auto max-w-[1100px]">
      <Link
        href="/diamonds"
        className="mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-ink-300 transition hover:text-white"
      >
        <ArrowLeft size={16} />
        Back to market
      </Link>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* ── LEFT: the collectible visual ── */}
        <section
          className="relative flex min-h-[360px] items-center justify-center overflow-hidden rounded-3xl border border-ink-800 lg:min-h-[440px]"
          style={{ background: t.cardBg }}
        >
          {/* blurred tier-gem backdrop */}
          <div aria-hidden className="absolute inset-0 overflow-hidden">
            <span className="absolute right-[14%] top-1/2 -translate-y-1/2 blur-[7px]" style={{ color: ac(0.4) }}>
              <Gem size={260} fill="currentColor" />
            </span>
            <span className="absolute left-[6%] top-[8%] blur-lg" style={{ color: ac(0.22) }}>
              <Gem size={150} fill="currentColor" />
            </span>
          </div>
          <div className="relative z-10 flex flex-col items-center gap-5 py-12">
            <div
              className="grid h-40 w-40 place-items-center rounded-3xl bg-white/[0.04] ring-1 ring-inset ring-white/5"
              style={{ border: `1px solid ${ac(0.3)}`, boxShadow: `inset 0 0 44px ${ac(0.16)}` }}
            >
              <span className="animate-diamond-breathe" style={{ color: ac(1) }}>
                <Gem size={92} />
              </span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <span className="text-3xl font-extrabold leading-none text-white lg:text-4xl">
                {t.label}
              </span>
              <span className="text-[12px] font-bold uppercase tracking-[0.2em] tabular-nums" style={{ color: ac(0.95) }}>
                {serialTag(listing.serial)}
              </span>
            </div>
          </div>
        </section>

        {/* ── RIGHT: buy panel ── */}
        <aside className="flex flex-col gap-4 rounded-2xl border border-ink-700 bg-ink-800 p-5">
          {/* Seller */}
          <Link
            href={`/profile/${seller.username}`}
            className="flex items-center gap-2.5 rounded-xl p-1 transition hover:bg-white/5"
          >
            <Avatar
              src={seller.avatarUrl}
              alt={sellerName}
              size={36}
              className="shrink-0 ring-1 ring-ink-700"
            />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
                Seller
              </div>
              <div className="flex min-w-0 items-center text-sm font-bold text-white">
                <span className="truncate">@{seller.username}</span>
                {seller.badges?.length ? (
                  <BadgeRow badges={seller.badges} size={13} max={2} />
                ) : null}
              </div>
            </div>
          </Link>

          <div className="h-px bg-ink-700" />

          {/* Collectible */}
          <div className="flex items-center justify-between rounded-xl bg-ink-900/60 px-3.5 py-3">
            <span className="text-[13px] font-medium text-ink-300">Collectible</span>
            <span className="inline-flex items-center gap-1.5 text-sm font-extrabold" style={{ color: ac(1) }}>
              <Gem size={14} fill="currentColor" />
              {t.label}
            </span>
          </div>

          {/* Price */}
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
              Price · fixed
            </span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold tabular-nums text-white">
                {formatSol(listing.priceSol)}
              </span>
              <span className="text-sm font-bold text-ink-300">SOL</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onBuy}
            disabled={pending}
            className="inline-flex h-12 w-full items-center justify-center rounded-xl text-[15px] font-bold text-black transition active:scale-[0.99] disabled:opacity-60"
            style={{ background: `rgb(${t.rgb})`, boxShadow: `0 8px 24px -6px ${ac(0.55)}` }}
          >
            {pending ? "Processing…" : `Buy for ${formatSol(listing.priceSol)} SOL`}
          </button>

          <div className="flex items-center justify-between text-[12px] text-ink-400">
            <span>Your Green balance</span>
            <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-ink-200">
              <span className="text-green-300">
                <Gem size={12} />
              </span>
              {balance.toLocaleString()}
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
