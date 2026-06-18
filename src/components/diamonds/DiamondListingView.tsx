"use client";

// DiamondListingView — the detail page for a single diamond listing
// (/diamonds/[id]). NFT-detail layout: a large framed, breathing diamond on the
// left and a sticky-feeling buy panel on the right (seller, price, per-diamond,
// the viewer's balance, Buy CTA). Reuses the exact card/hero design vocabulary
// (two-tone ink surface, rounded-square green frame, diamond-breathe motion).
//
// Frontend only — the Buy action is product-gated (P2P settlement TBD) and no-ops.
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatCount } from "@/lib/streams/format";
import { formatSol, formatSolEach } from "@/lib/diamonds/format";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

export function DiamondListingView({
  listing,
  balance,
}: {
  listing: DiamondBundleVM;
  balance: number;
}) {
  const { seller } = listing;
  const sellerName = seller.displayName ?? seller.username;
  const perDiamond = listing.priceSol / listing.amount;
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
        {/* ── LEFT: the listing visual ── */}
        <section className="relative flex min-h-[360px] items-center justify-center overflow-hidden rounded-3xl border border-ink-800 bg-gradient-to-br from-ink-700 to-ink-900 lg:min-h-[440px]">
          <div
            aria-hidden
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(55% 60% at 50% 42%, rgba(74,222,128,0.18), transparent 70%)",
            }}
          />
          <div className="relative z-10 flex flex-col items-center gap-5 py-12">
            <div className="grid h-40 w-40 place-items-center rounded-3xl border border-green-400/25 bg-green-400/[0.05] shadow-[inset_0_0_44px_rgba(74,222,128,0.12)] ring-1 ring-inset ring-white/5">
              <span className="animate-diamond-breathe text-green-300">
                <DiamondGlyph size={92} glow={false} />
              </span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <span className="text-4xl font-extrabold tabular-nums leading-none text-white lg:text-5xl">
                {listing.amount.toLocaleString()}
              </span>
              <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-ink-400">
                Diamonds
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
                  <BadgeRow badges={seller.badges} size={13} max={1} />
                ) : null}
              </div>
            </div>
          </Link>

          <div className="h-px bg-ink-700" />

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
            <span className="text-[12px] font-medium tabular-nums text-ink-400">
              {formatSolEach(perDiamond)} SOL per diamond
            </span>
          </div>

          {/* You receive */}
          <div className="flex items-center justify-between rounded-xl bg-ink-900/60 px-3.5 py-3">
            <span className="text-[13px] font-medium text-ink-300">You receive</span>
            <span className="inline-flex items-center gap-1.5 text-sm font-extrabold tabular-nums text-white">
              <span className="text-green-300">
                <DiamondGlyph size={14} glow={false} />
              </span>
              {formatCount(listing.amount)}
            </span>
          </div>

          <button
            type="button"
            onClick={onBuy}
            disabled={pending}
            className="inline-flex h-12 w-full items-center justify-center rounded-xl bg-green-400/15 text-[15px] font-bold text-green-200 ring-1 ring-inset ring-green-400/35 transition hover:bg-green-400/25 active:scale-[0.99] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300"
          >
            {pending ? "Processing…" : `Buy for ${formatSol(listing.priceSol)} SOL`}
          </button>

          <div className="flex items-center justify-between text-[12px] text-ink-400">
            <span>Your balance</span>
            <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-ink-200">
              <span className="text-green-300">
                <DiamondGlyph size={12} glow={false} />
              </span>
              {balance.toLocaleString()}
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
