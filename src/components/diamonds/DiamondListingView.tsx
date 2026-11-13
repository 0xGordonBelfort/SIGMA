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
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

export function DiamondListingView({
  listing,
  moreFromSeller = [],
  tierStats = null,
}: {
  listing: DiamondBundleVM;
  /** The seller's other open asks, cheapest first — assembled server-side from
   *  the SAME market the grid renders, so every tile here links to a listing
   *  that actually exists. Empty ⇒ the rail hides. */
  moreFromSeller?: DiamondBundleVM[];
  /** Where this listing sits in its own tier. Null ⇒ the strip hides rather
   *  than quoting a "floor" derived from this listing alone. */
  tierStats?: { floorSol: number; listings: number } | null;
}) {
  // USD-first: figures at the live rate; withheld when down.
  const { price: lvSolUsd } = useSolUsd();
  const { seller, tier } = listing;
  const t = TIERS[tier];
  const ac = (a: number) => `rgba(${t.rgb},${a})`;
  const sellerName = seller.displayName ?? seller.username;

  // Shared account (same wallet as the grid) + the same buy modal.
  const { isOwned, spendFor, buy } = useDiamondAccount();
  const owned = isOwned(listing.id, listing.seller.wallet);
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
                {lvSolUsd != null
                  ? `$${(listing.priceSol * lvSolUsd).toFixed(2)}`
                  : "—"}
              </span>
            </div>
            {/* Where the ask sits against the rest of the tier. Both numbers are
                read off the live market, so "at floor" here means this really is
                the cheapest one on the grid. */}
            {tierStats ? (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-400">
                <span className="tabular-nums">
                  {t.short} floor{" "}
                  <span className="font-extrabold text-ink-200">
                    {lvSolUsd != null
                      ? `$${(tierStats.floorSol * lvSolUsd).toFixed(2)}`
                      : "—"}
                  </span>
                </span>
                <span aria-hidden className="text-ink-600">
                  ·
                </span>
                <span className="tabular-nums">{tierStats.listings} listed</span>
                {listing.priceSol <= tierStats.floorSol ? (
                  <span
                    className="ml-0.5 rounded-md px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide"
                    style={{ color: ac(1), background: ac(0.14) }}
                  >
                    At floor
                  </span>
                ) : (
                  <span className="ml-0.5 text-ink-500 tabular-nums">
                    +{Math.round(((listing.priceSol - tierStats.floorSol) / tierStats.floorSol) * 100)}%
                  </span>
                )}
              </div>
            ) : null}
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
              {lvSolUsd != null
                ? `Buy for $${(listing.priceSol * lvSolUsd).toFixed(2)}`
                : "Buy"}
            </button>
          )}

          <div className="flex items-center justify-between text-[12px] text-ink-400">
            <span>Your balance</span>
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
                <>{lvSolUsd != null ? `$${(solBalance * lvSolUsd).toFixed(2)}` : "—"}</>
              )}
            </span>
          </div>
        </aside>
      </div>

      {/* ── More from this seller — the page used to dead-end at the Buy button.
          Compact tier tiles (no nested Buy flow); each links to a listing that
          exists on the grid. Hidden entirely when the seller has nothing else
          open, so it can never render an empty shelf. ── */}
      {moreFromSeller.length > 0 ? (
        <section className="mt-8">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="text-[15px] font-extrabold tracking-tight text-white">
              More from @{seller.username}
            </h2>
            <span className="text-[11px] font-semibold text-ink-500 tabular-nums">
              {moreFromSeller.length} other {moreFromSeller.length === 1 ? "listing" : "listings"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {moreFromSeller.map((b) => {
              const bt = TIERS[b.tier];
              return (
                <Link
                  key={b.id}
                  href={`/diamonds/${b.id}`}
                  className="group flex flex-col gap-2 rounded-xl border border-ink-800 p-2 transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <span
                    className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-lg"
                    style={{ background: bt.cardBg }}
                  >
                    <span
                      aria-hidden
                      className="transition-transform duration-300 group-hover:scale-110"
                      style={{ color: `rgb(${bt.rgb})` }}
                    >
                      <Gem size={40} />
                    </span>
                    <span
                      className="absolute bottom-1 right-1.5 text-[9px] font-extrabold uppercase tracking-wide"
                      style={{ color: `rgb(${bt.rgb})` }}
                    >
                      {bt.short}
                    </span>
                  </span>
                  <span className="px-0.5">
                    <span className="block text-[13px] font-extrabold tabular-nums text-white">
                      {lvSolUsd != null
                        ? `$${(b.priceSol * lvSolUsd).toFixed(2)}`
                        : "—"}
                    </span>
                    <span className="mt-0.5 block text-[10px] font-semibold tabular-nums text-ink-500">
                      {serialTag(b.serial)}
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}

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
