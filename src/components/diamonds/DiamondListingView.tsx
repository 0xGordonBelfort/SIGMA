"use client";

// DiamondListingView — the detail page for a single collectible listing
// (/diamonds/[id]). NFT-detail layout: a large framed, breathing tier gem on the
// left and a buy panel on the right (seller, price, edition, Buy CTA). Reuses the
// exact card/hero design vocabulary (tier-toned surface, rounded-square frame,
// diamond-breathe motion), coloured by the collectible's tier.
//
// Frontend only — Buy settles against the shared DiamondAccount (SOL debit + owned),
// reusing the SAME DiamondBuyModal as the grid, so the purchase flow (price breakdown,
// insufficient-SOL state, ownership, confirmation) is consistent everywhere.
import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Coins, Gem, Loader2 } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { useDiamondAccount } from "./DiamondAccountProvider";
import { DiamondBuyModal } from "./DiamondBuyModal";
import { DiamondExplosion } from "./DiamondExplosion";
import { TierDiamondVideo } from "./TierDiamondVideo";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS, serialTag } from "@/lib/diamonds/tiers";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

export function DiamondListingView({ listing }: { listing: DiamondBundleVM }) {
  const { seller, tier } = listing;
  const t = TIERS[tier];
  const ac = (a: number) => `rgba(${t.rgb},${a})`;
  const sellerName = seller.displayName ?? seller.username;

  // Shared account (same wallet as the grid) + the same buy modal.
  const { isOwned, spendFor, buy } = useDiamondAccount();
  const owned = isOwned(listing.id);
  // This page is about ONE listing, so every balance/affordability surface here keys
  // on how THAT listing settles (real cNFT → wallet SOL; demo fallback → demo balance).
  const { solBalance, walletConnected, balanceLoading, feeBufferSol } = spendFor(listing);
  const [confirming, setConfirming] = useState(false);
  const [burst, setBurst] = useState(0);

  const onConfirm = async () => {
    await buy(listing); // demo debit, or real on-chain settlement (throws on failure → modal surfaces it)
    setBurst((n) => n + 1); // confirmed → acquisition celebration
    // keep the modal open: it flips to its success state, then closes via onClose
  };

  // The Seller row's inner content — identical whether or not it links (the
  // wrapper is a <Link> only when the seller resolved to a real Sigma profile).
  const sellerRow = (
    <>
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
    </>
  );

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
              className="grid h-40 w-40 place-items-center overflow-hidden rounded-3xl bg-white/[0.04] ring-1 ring-inset ring-white/5"
              style={{ border: `1px solid ${ac(0.3)}`, boxShadow: `inset 0 0 44px ${ac(0.16)}` }}
            >
              {/* the tier's NFT clip fills the frame (falls back to the breathing gem) */}
              <TierDiamondVideo tier={t} gemSize={92} />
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
          {/* Seller — links to the seller's Sigma profile ONLY when the wallet
              resolved to a real account (profileUsername, resolved server-side).
              Unresolved sellers (truncated wallet address / demo handle) render
              the same row unlinked instead of a guaranteed 404. */}
          {seller.profileUsername ? (
            <Link
              href={`/profile/${seller.profileUsername}`}
              className="flex items-center gap-2.5 rounded-xl p-1 transition hover:bg-white/5"
            >
              {sellerRow}
            </Link>
          ) : (
            <div className="flex items-center gap-2.5 rounded-xl p-1">{sellerRow}</div>
          )}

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

          {owned ? (
            <div
              aria-label={`${t.label} is in your collection`}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-bold"
              style={{ color: ac(1), background: ac(0.14), boxShadow: `inset 0 0 0 1px ${ac(0.32)}` }}
            >
              <Check size={18} strokeWidth={3} />
              In your collection
            </div>
          ) : !walletConnected ? (
            <button
              type="button"
              disabled
              className="inline-flex h-12 w-full cursor-not-allowed items-center justify-center rounded-xl bg-ink-800 text-[15px] font-bold text-ink-400 ring-1 ring-inset ring-white/5"
            >
              Connect wallet to buy
            </button>
          ) : balanceLoading ? (
            <button
              type="button"
              disabled
              className="inline-flex h-12 w-full cursor-wait items-center justify-center gap-2 rounded-xl bg-ink-800 text-[15px] font-bold text-ink-300 ring-1 ring-inset ring-white/5"
            >
              <Loader2 size={16} className="animate-spin" />
              Checking balance…
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="inline-flex h-12 w-full items-center justify-center rounded-xl text-[15px] font-bold text-black transition active:scale-[0.99]"
              style={{ background: `rgb(${t.rgb})`, boxShadow: `0 8px 24px -6px ${ac(0.55)}` }}
            >
              Buy for {formatSol(listing.priceSol)} SOL
            </button>
          )}

          <div className="flex items-center justify-between text-[12px] text-ink-400">
            <span>Your SOL balance</span>
            <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-ink-200">
              <span className="text-violet-300">
                <Coins size={12} />
              </span>
              {!walletConnected ? (
                <span className="text-ink-400">Not connected</span>
              ) : balanceLoading ? (
                <span className="inline-flex items-center gap-1 text-ink-400">
                  <Loader2 size={11} className="animate-spin" /> Checking…
                </span>
              ) : (
                <>{formatSol(solBalance)} SOL</>
              )}
            </span>
          </div>
        </aside>
      </div>

      {/* Same buy flow as the grid: SOL gate, fee breakdown, in-modal success. */}
      <DiamondBuyModal
        key={listing.id}
        bundle={confirming ? listing : null}
        solBalance={solBalance}
        walletConnected={walletConnected}
        balanceLoading={balanceLoading}
        feeBufferSol={feeBufferSol}
        onConfirm={onConfirm}
        onClose={() => setConfirming(false)}
      />
      <DiamondExplosion trigger={burst} colorRgb={t.rgb} intensity={1.3} />
    </div>
  );
}
