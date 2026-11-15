"use client";

// Auctions — full-screen auction detail (/diamonds/auctions/[id]). A natural
// extension of the Auctions design system: the AuctionCard's tier-toned media
// blown up as a hero with the live LED bomb clock, the current bid + quick-bump
// CTA, a real-time bid ladder + full history, and — once the clock dies — a
// winner section with a claim button. Live via the per-auction Supabase
// broadcast channel (useAuctionChannel), same as the board + BidModal.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Gavel,
  Trophy,
  Zap,
  Loader2,
  CheckCircle2,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { auctionCurrencyGlyph, formatBid, formatBidUsd } from "@/lib/auctions/format";
import { auctionPill, PILL_TONE, PILL_TIP } from "@/lib/auctions/state";
import type { AuctionBidEvent } from "@/lib/auctions/realtime";
import type { AuctionDetailVM, BidRowVM } from "@/lib/auctions/types";
import { DigitalClock } from "@/components/bagwork/DigitalClock";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { LootBox3D } from "@/components/ui/LootBox3D";
import { auctionMediaStyle } from "./AuctionCard";
import { BidModal } from "./BidModal";
import { useAuctionChannel } from "./useAuctionChannel";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

// Poll cadence while waiting on the close cron to settle a locally-ended
// auction. Each tick is a full RSC round-trip, so the responsive 5s beat is
// spent only on SETTLE_FAST_MS — the window in which the cron actually
// settles. Past that we back off toward SETTLE_POLL_CEIL_MS: a delayed or
// down cron must not leave every viewer of every ended auction re-rendering
// the whole page every 5s indefinitely.
const SETTLE_POLL_MS = 5_000;
const SETTLE_FAST_MS = 120_000;
const SETTLE_POLL_CEIL_MS = 60_000;

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 5) return "now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function AuctionDetailView({
  auction,
  viewerId,
}: {
  auction: AuctionDetailVM;
  viewerId: string | null;
}) {
  // USD-first: bid figures at the live rate; withheld when down.
  const { price: advSolUsd } = useSolUsd();
  const glyph = auctionCurrencyGlyph(auction.currency);

  // Live top-of-book — seeded from the server, kept hot by the channel.
  const [currentBid, setCurrentBid] = useState(auction.currentBid);
  const [bids, setBids] = useState(auction.bids);
  const [endsAt, setEndsAt] = useState(auction.endsAt);
  const [topBidder, setTopBidder] = useState(auction.topBidder);
  const [history, setHistory] = useState<BidRowVM[]>(auction.history);
  const [extendedFlash, setExtendedFlash] = useState(false);
  const [bidOpen, setBidOpen] = useState(false);
  const [ended, setEnded] = useState(auction.status !== "LIVE");

  // Claim state (winner section).
  const [claimedAt, setClaimedAt] = useState(auction.claimedAt);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  const isLive = auction.status === "LIVE" && !ended;
  const pill = auctionPill({ ...auction, currentBid, endsAt, bids });

  const onLive = useCallback(
    (e: AuctionBidEvent) => {
      if (e.auctionId !== auction.id) return;
      setCurrentBid(e.currentBid);
      setBids(e.bids);
      setEndsAt(e.endsAt);
      setTopBidder(e.bidder === "you" ? "you" : e.bidder);
      setHistory((rows) => {
        // Key by bidder+count (never count alone) so the viewer's synthetic
        // row and a broadcast can't collide on the same React key; skip
        // anything already inserted.
        const rowId = `live-${e.bidderUserId || e.bidder}-${e.bids}`;
        if (rows.some((r) => r.id === rowId)) return rows;
        return [
          { id: rowId, bidder: e.bidder, amount: e.currentBid, at: new Date().toISOString(), outbid: false },
          ...rows.map((r) => ({ ...r, outbid: true })),
        ].slice(0, 40);
      });
      // A bid landing after the local clock-zero flip (anti-snipe war) means
      // the auction is genuinely still live — restore the live layout.
      if (auction.status === "LIVE" && new Date(e.endsAt).getTime() > Date.now()) {
        setEnded(false);
      }
      if (e.extended) {
        setExtendedFlash(true);
        window.setTimeout(() => setExtendedFlash(false), 2500);
      }
    },
    [auction.id, auction.status]
  );
  // The channel echoes the viewer's OWN bid too — onPlaced already applied it
  // (bidder "you"), so skip the self-echo to avoid a duplicate ladder row and
  // the top-bidder flipping from "you" to the handle (mirrors BidModal.onLive).
  const onChannel = useCallback(
    (e: AuctionBidEvent) => {
      if (viewerId && e.bidderUserId === viewerId) return;
      onLive(e);
    },
    [viewerId, onLive]
  );
  useAuctionChannel(auction.demo ? null : auction.id, onChannel);

  // Flip to the ended/settled layout the moment the clock hits zero locally
  // (the settle cron will fill in the winner within ~a minute).
  useEffect(() => {
    if (!isLive) return;
    const ms = new Date(endsAt).getTime() - Date.now();
    if (ms <= 0) {
      setEnded(true);
      return;
    }
    const t = window.setTimeout(() => setEnded(true), ms + 500);
    return () => window.clearTimeout(t);
  }, [endsAt, isLive]);

  // Locally ended but the server snapshot still says LIVE — the outcome
  // (winner / no-sale) isn't known until the close cron settles it. Refresh
  // the server data until the status flips; never declare the result locally.
  const router = useRouter();
  const settling = ended && auction.status === "LIVE" && !auction.demo;
  useEffect(() => {
    if (!settling) return;
    let delay = SETTLE_POLL_MS;
    let waited = 0;
    let t = 0;
    const poll = () => {
      router.refresh();
      t = window.setTimeout(poll, delay);
      waited += delay;
      if (waited >= SETTLE_FAST_MS) {
        delay = Math.min(delay * 2, SETTLE_POLL_CEIL_MS);
      }
    };
    poll();
    return () => window.clearTimeout(t);
  }, [settling, router]);

  const minNext = useMemo(
    () => (bids === 0 ? currentBid : currentBid + auction.minIncrement),
    [bids, currentBid, auction.minIncrement]
  );

  async function claim() {
    if (claiming) return;
    setClaiming(true);
    setClaimError(null);
    try {
      const res = await fetch(`/api/auctions/${auction.id}/claim`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          ({
            CLAIM_EXPIRED: "The claim window has closed.",
            NOT_CLAIMABLE: "This auction isn't ready to claim.",
            NOT_WINNER: "Only the winner can claim.",
          } as Record<string, string>)[data.error as string] ?? data.message ?? "Claim failed.",
        );
      }
      setClaimedAt(data.claimedAt ?? new Date().toISOString());
    } catch (e) {
      setClaimError(e instanceof Error ? e.message : "Claim failed.");
    } finally {
      setClaiming(false);
    }
  }

  const mediaStyle = auctionMediaStyle(auction.tier);
  const glyphColor = auction.tier ? `rgba(${TIERS[auction.tier].rgb},0.95)` : "rgba(196,181,253,0.95)";
  const settled = auction.status === "ENDED" || auction.status === "SETTLED" || (ended && !isLive);
  const hasWinner = !!auction.winner;

  return (
    <div className="mx-auto w-full max-w-[1180px] px-1 pb-16">
      {/* Back */}
      <Link
        href="/diamonds?tab=auctions"
        className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-bold text-ink-400 transition hover:text-white"
      >
        <ArrowLeft size={15} /> Auctions
      </Link>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* ── Hero media ── */}
        <div>
          <div
            className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-ink-700"
            style={mediaStyle}
          >
            {auction.kind === "LOOT_BOX" ? (
              <div className="absolute inset-0 grid place-items-center">
                <LootBox3D size={180} />
              </div>
            ) : auction.imageUrl ? (
              <Image src={auction.imageUrl} alt="" fill sizes="(max-width: 1024px) 100vw, 640px" className="object-cover" />
            ) : (
              <div
                aria-hidden
                className="absolute inset-0 grid place-items-center text-[140px]"
                style={{ color: glyphColor, filter: "drop-shadow(0 8px 40px rgba(0,0,0,0.6))" }}
              >
                {auction.glyph}
              </div>
            )}
            <div
              aria-hidden
              className="absolute inset-0"
              style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0) 40%, rgba(0,0,0,0.62) 100%)" }}
            />
            {/* status pill */}
            <span
              title={PILL_TIP[pill.tone]}
              className={cn(
                "absolute left-3 top-3 z-10 rounded-md px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide",
                PILL_TONE[pill.tone]
              )}
            >
              {pill.label}
            </span>
            {/* live bomb clock, or ENDED stamp */}
            <div className="absolute bottom-3 left-3 z-10">
              {isLive ? (
                <DigitalClock deadlineIso={endsAt} size="lg" />
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-black/70 px-3 py-2 font-mono text-[13px] font-extrabold uppercase tracking-[0.14em] text-ink-300">
                  Auction ended
                </span>
              )}
            </div>
            {/* bid count */}
            <span
              className="absolute bottom-3 right-3 z-10 inline-flex items-center gap-1.5 text-[13px] font-extrabold tabular-nums text-white"
              style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))" }}
            >
              <Gavel size={13} className="text-green-300" />
              <span key={bids} className="sigma-count-pop inline-block">{bids}</span> bids
            </span>
          </div>

          {/* Loot odds under the hero */}
          {auction.odds?.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {auction.odds.map((o) => (
                <span
                  key={o.label}
                  className="rounded-lg bg-ink-800 px-2.5 py-1.5 font-mono text-[11px] font-bold ring-1 ring-inset ring-white/5"
                  style={{ color: `rgb(${o.rgb})` }}
                >
                  {o.label}
                </span>
              ))}
            </div>
          ) : null}

          {auction.description ? (
            <p className="mt-4 whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink-300">{auction.description}</p>
          ) : null}
        </div>

        {/* ── Right column: title, bid state, ladder ── */}
        <div className="flex flex-col gap-4">
          {/* Title + seller */}
          <div>
            <h1 className="text-[22px] font-extrabold leading-tight text-white">{auction.title}</h1>
            <div className="mt-2 flex items-center gap-2">
              <Avatar src={auction.seller.avatarUrl} alt={auction.seller.username} size={26} />
              <span className="text-[12.5px] font-semibold text-ink-300">@{auction.seller.username}</span>
              <BadgeRow badges={auction.seller.badges} size={13} max={2} />
              <span className="ml-auto text-[11px] font-semibold uppercase tracking-wide text-ink-500">
                {auction.kind === "LOOT_BOX" ? "Platform drop" : auction.verified ? "Verified cNFT" : "NFT auction"}
              </span>
            </div>
          </div>

          {/* Current bid + CTA (or winner section) */}
          {settled && hasWinner ? (
            <WinnerSection
              auction={auction}
              bidLabel={formatBidUsd(
                auction.winningBid ?? currentBid,
                auction.currency,
                advSolUsd
              )}
              winningBid={auction.winningBid ?? currentBid}
              claimedAt={claimedAt}
              claiming={claiming}
              claimError={claimError}
              onClaim={claim}
            />
          ) : settling ? (
            <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-5 py-5 text-center">
              <p className="flex items-center justify-center gap-2 text-[14px] font-bold text-ink-300">
                <Loader2 size={14} className="animate-spin" /> Auction closing
              </p>
              <p className="mt-1 text-[12.5px] text-ink-500">
                {bids > 0 ? "Settling the winning bid…" : "Settling…"} The result will appear here automatically.
              </p>
            </div>
          ) : settled ? (
            <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-5 py-5 text-center">
              <p className="text-[14px] font-bold text-ink-300">No sale</p>
              <p className="mt-1 text-[12.5px] text-ink-500">
                {auction.reserveMet === false ? "The reserve wasn't met." : "No bids were placed."} Any locked bids were refunded.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-ink-700 bg-ink-900/40 p-5">
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <span className="mb-1 block text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Current bid</span>
                  <span
                    key={bids}
                    className="sigma-count-pop inline-block font-mono text-[30px] font-extrabold leading-none tabular-nums text-green-300"
                    style={{ textShadow: "0 0 14px rgba(74,222,128,0.45)" }}
                  >
                    {formatBidUsd(currentBid, auction.currency, advSolUsd)}
                  </span>
                  <span className="mt-1.5 block text-[11.5px] text-ink-500">
                    {topBidder ? (
                      <>@{topBidder} leads · min next {formatBidUsd(minNext, auction.currency, advSolUsd)}</>
                    ) : (
                      <>No bids yet · opening {formatBidUsd(auction.startPrice, auction.currency, advSolUsd)}</>
                    )}
                  </span>
                </div>
                {isLive ? <DigitalClock deadlineIso={endsAt} size="sm" /> : null}
              </div>

              {extendedFlash ? (
                <p className="mt-3 flex items-center gap-1.5 text-[11.5px] font-bold text-amber-300">
                  <Zap size={12} /> Snipe detected — the clock was pushed back to 2 minutes.
                </p>
              ) : null}

              {/* Quick bumps + Bid CTA */}
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setBidOpen(true)}
                  disabled={auction.viewerIsSeller}
                  title={auction.viewerIsSeller ? "You can't bid on your own auction" : undefined}
                  className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-green-500 text-sm font-extrabold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
                >
                  <Gavel size={16} /> Bid {formatBidUsd(minNext, auction.currency, advSolUsd)}
                </button>
              </div>
              {auction.reservePrice != null ? (
                <p className="mt-2 text-center text-[11px] text-ink-500">
                  {/* Live-derived: the snapshot's reserveMet goes stale the
                      moment realtime bids cross the reserve mid-view. */}
                  {auction.reserveMet || currentBid >= auction.reservePrice
                    ? "Reserve met ✓"
                    : `Reserve ${formatBidUsd(auction.reservePrice, auction.currency, advSolUsd)} not met`}
                </p>
              ) : null}
            </div>
          )}

          {/* Bid ladder / full history */}
          <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-900/40">
            <div className="flex items-center gap-2 border-b border-ink-700/60 px-4 py-3">
              <Gavel size={14} className="text-green-400" />
              <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink-300">
                {settled ? "Bid history" : "Live bids"}
              </span>
              {isLive && !auction.demo ? (
                <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-green-300">
                  <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400 shadow-[0_0_6px_rgba(74,222,128,0.9)]" /> Live
                </span>
              ) : (
                <span className="ml-auto text-[10.5px] tabular-nums text-ink-500">{history.length} bids</span>
              )}
            </div>
            {history.length === 0 ? (
              <p className="px-4 py-8 text-center text-[12.5px] text-ink-500">No bids yet — the opening bid takes the lead.</p>
            ) : (
              <div className="max-h-[420px] divide-y divide-ink-700/50 overflow-y-auto">
                {history.map((b, i) => (
                  <div key={b.id} className="flex items-center gap-3 px-4 py-2.5 text-[12.5px]">
                    <span className={cn("min-w-0 truncate font-bold", i === 0 && !settled ? "text-white" : "text-ink-300")}>
                      @{b.bidder}
                    </span>
                    <span className="shrink-0 text-[10.5px] tabular-nums text-ink-500">{timeAgo(b.at)}</span>
                    <span
                      className={cn(
                        "ml-auto shrink-0 font-mono font-extrabold tabular-nums",
                        i === 0 ? "text-green-300" : "text-ink-500"
                      )}
                      style={i === 0 ? { textShadow: "0 0 8px rgba(74,222,128,0.4)" } : undefined}
                    >
                      {formatBidUsd(b.amount, auction.currency, advSolUsd)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {bidOpen ? (
        <BidModal
          auction={{ ...auction, currentBid, bids, endsAt, topBidder }}
          viewerId={viewerId}
          onClose={() => setBidOpen(false)}
          onPlaced={(e) => onLive(e)}
        />
      ) : null}
    </div>
  );
}

/* ── Winner section — appears once settled, with the claim button ── */
function WinnerSection({
  auction,
  bidLabel,
  winningBid,
  claimedAt,
  claiming,
  claimError,
  onClaim,
}: {
  auction: AuctionDetailVM;
  /** Pre-formatted USD bid label (withheld "—" while the rate is down). */
  bidLabel: string;
  winningBid: number;
  claimedAt: string | null;
  claiming: boolean;
  claimError: string | null;
  onClaim: () => void;
}) {
  const isWinner = auction.viewerIsWinner;
  const claimDeadline = auction.claimExpiresAt;
  const claimExpired =
    !claimedAt && claimDeadline != null && new Date(claimDeadline).getTime() <= Date.now();
  // ⚠️ SAID AS IT IS (audit F012). /[id]/claim only stamps claimedAt: no SOL
  // moves for a SOL auction (bids are signed memos), no NFT is transferred,
  // and no loot-box reveal exists. The old copy promised delivery, a pay step
  // and a box opening that nothing behind this button performs.
  const deliveryNote =
    auction.kind === "LOOT_BOX"
      ? "Claiming records your win before the window closes. Box reveals aren't live yet — nothing is opened or delivered automatically."
      : auction.currency === "SOL"
        ? "Sigma doesn't settle SOL auctions yet: no payment is taken and the NFT isn't transferred. Claiming records your win — payment and delivery are between you and the seller."
        : "The seller sends the NFT to your wallet directly — Sigma doesn't hold it in escrow.";

  return (
    <div
      className="overflow-hidden rounded-2xl border border-green-400/40 bg-gradient-to-br from-green-500/[0.12] via-green-500/[0.05] to-transparent"
      style={{ boxShadow: "0 0 30px -10px rgba(74,222,128,0.35)" }}
    >
      <div className="flex items-center gap-3 border-b border-green-400/20 px-5 py-3.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-green-500/20 text-green-300 ring-1 ring-inset ring-green-400/30">
          <Trophy size={18} />
        </span>
        <div className="min-w-0">
          <div className="text-[13px] font-extrabold uppercase tracking-wide text-green-200">
            {isWinner ? "You won" : "Sold"}
          </div>
          <div className="truncate text-[12px] text-green-100/80">
            {isWinner ? "Congrats — this one's yours." : `Won by @${auction.winner}`}
          </div>
        </div>
        <div className="ml-auto text-right">
          <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-green-300/70">Winning bid</div>
          <div className="font-mono text-[17px] font-extrabold tabular-nums text-green-200">
            {bidLabel}
          </div>
        </div>
      </div>

      <div className="px-5 py-4">
        {isWinner ? (
          claimedAt ? (
            <div className="sigma-count-pop flex items-start gap-2.5 rounded-xl bg-green-500/10 px-3.5 py-3">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green-400" />
              <div className="min-w-0">
                <div className="text-[13px] font-bold text-green-200">Win recorded ✓</div>
                <p className="mt-0.5 text-[12px] leading-relaxed text-green-100/80">{deliveryNote}</p>
              </div>
            </div>
          ) : claimExpired ? (
            <div className="rounded-xl bg-ink-900/60 px-3.5 py-3 ring-1 ring-inset ring-white/5">
              <div className="text-[13px] font-bold text-ink-300">Claim window closed</div>
              <p className="mt-0.5 text-[12px] leading-relaxed text-ink-500">
                The claim window for this auction has expired. Contact support if you think this is a mistake.
              </p>
            </div>
          ) : (
            <>
              {claimError ? (
                <p className="mb-2.5 text-[12px] font-semibold text-rose-300">{claimError}</p>
              ) : null}
              <button
                type="button"
                onClick={onClaim}
                disabled={claiming}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-green-500 text-sm font-extrabold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.98] disabled:opacity-60 disabled:pointer-events-none"
              >
                {claiming ? <Loader2 size={16} className="animate-spin" /> : auction.kind === "LOOT_BOX" ? <Sparkles size={16} /> : <Trophy size={16} />}
                {claiming ? "Claiming…" : "Record my win"}
              </button>
              {claimDeadline ? (
                <div className="mt-2.5 flex items-center justify-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-green-300/60">
                    Claim window
                  </span>
                  <DigitalClock deadlineIso={claimDeadline} size="sm" />
                </div>
              ) : null}
              <p className="mt-2 text-center text-[11px] leading-relaxed text-green-100/60">{deliveryNote}</p>
            </>
          )
        ) : (
          <p className="text-[12.5px] leading-relaxed text-green-100/70">
            This auction has settled. {claimedAt ? "The winner has claimed." : "Awaiting the winner's claim."}
          </p>
        )}
      </div>
    </div>
  );
}
