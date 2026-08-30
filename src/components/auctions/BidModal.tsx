"use client";

// Auctions — the bid modal. WithdrawModal's money ceremony compressed into
// one live surface: the current bid + LED clock stay hot via the auction's
// broadcast channel, the ladder inserts new bids as they land, quick-bump
// chips price the next rung, and the CTA names the money ("Bid ◎ 48.5").
//
// Signing: SOL bids are wallet-signed on-chain memo transactions
// ("sigma-bid:{id}:{raw}" — proof-of-wallet with a real fee; funds settle
// at win, escrow program is phase 2). DIAMONDS bids lock real greenDiamonds
// server-side — no wallet popup, instant. Demo rows simulate locally and
// say so.
//
// States: form → signing (SOL wallet) → posting → leading. BID_RACE keeps
// you here with the fresh minimum pre-filled — losing a race costs a click,
// never a double-charge (server CAS + txSig @unique).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Gavel, Loader2, TriangleAlert, X, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { ended, formatBid, formatBidUsd } from "@/lib/auctions/format";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { sendBidMemoTx } from "@/lib/auctions/bidTx";
import { toRawUnits } from "@/lib/auctions/clientUnits";
import type { AuctionBidEvent } from "@/lib/auctions/realtime";
import type { AuctionVM, BidRowVM } from "@/lib/auctions/types";
import { DigitalClock } from "@/components/bagwork/DigitalClock";
import { useAuctionChannel } from "./useAuctionChannel";

type Phase = "form" | "signing" | "posting" | "leading";

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 5) return "now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

export function BidModal({
  auction,
  viewerId,
  onClose,
  /** Fired with the fresh top-of-book after this viewer's accepted bid. */
  onPlaced,
}: {
  auction: AuctionVM;
  viewerId: string | null;
  onClose: () => void;
  onPlaced: (e: AuctionBidEvent) => void;
}) {
  const isSol = auction.currency === "SOL";
  // USD-first (founder 2026-08-23): SOL bids are ENTERED and shown in
  // dollars at the live rate; the native SOL amount stays the source of
  // truth underneath (rungs, signing, API). No rate ⇒ bidding paused.
  const { price: solUsd } = useSolUsd();
  const bidLabel = (v: number) => formatBidUsd(v, auction.currency, solUsd);
  // Draft of the user's typed dollars — null = follow the computed rung.
  const [usdDraft, setUsdDraft] = useState<string | null>(null);

  // Live top-of-book — seeded from the card, kept hot by the channel. The
  // LEADER is state for the same reason the amount is: opened from the board,
  // the auction prop is a frozen click-time snapshot, so a prop-read caption
  // would keep naming the old leader while the price above it repriced live.
  const [currentBid, setCurrentBid] = useState(auction.currentBid);
  const [bids, setBids] = useState(auction.bids);
  const [endsAt, setEndsAt] = useState(auction.endsAt);
  const [topBidder, setTopBidder] = useState(auction.topBidder);
  const [ladder, setLadder] = useState<BidRowVM[]>([]);
  const [ladderLoading, setLadderLoading] = useState(!auction.demo);

  // Opening bid may EQUAL the start price (no bids yet); after that the
  // minimum steps up by minIncrement.
  const minNext = useMemo(
    () =>
      bids === 0
        ? currentBid
        : +(currentBid + auction.minIncrement).toFixed(isSol ? 4 : 0),
    [currentBid, auction.minIncrement, isSol, bids]
  );

  const [amount, setAmount] = useState(String(minNext));
  const [bump, setBump] = useState<"min" | "p5" | "p10">("min");
  const [phase, setPhase] = useState<Phase>("form");
  const [error, setError] = useState<string | null>(null);
  const [extendedFlash, setExtendedFlash] = useState(false);
  // The clock can die while the modal is open (the card that opened it may
  // already read "Ended") — the server rejects those bids with ENDED, so the
  // CTA must go with the clock instead of walking a SOL bidder into a wallet
  // signature (and its fee) for a doomed bid.
  // Auction expiry. This was previously computed ONCE at mount and never
  // read again — `isOver` had no other reference in the file and setIsOver
  // was never called — so place() happily took a wallet-signed bid on an
  // auction whose clock had already run out (the settle cron then ignores
  // it, and the bidder has signed for nothing). Now it tracks the live
  // endsAt, including anti-snipe extensions pushed over realtime.
  const [isOver, setIsOver] = useState(() => ended(auction.endsAt));
  useEffect(() => {
    setIsOver(ended(endsAt));
    if (ended(endsAt)) return;
    const id = window.setInterval(() => {
      if (ended(endsAt)) {
        setIsOver(true);
        window.clearInterval(id);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [endsAt]);
  const busy = phase === "signing" || phase === "posting";
  // Only the server write blocks dismissal. The wallet sign step awaits a
  // promise that can hang forever (extension killed / bridge stuck), and
  // gating close on it traps the modal on "Approve in your wallet…" with no
  // way out short of a page reload.
  const blockClose = phase === "posting";
  // Track whether the viewer touched the input — quick-bumps and live
  // repricing keep it in sync until they type by hand.
  const touched = useRef(false);

  const priceFor = useCallback(
    (kind: "min" | "p5" | "p10", top: number) => {
      const inc =
        kind === "p5" ? top * 0.05 : kind === "p10" ? top * 0.1 : auction.minIncrement;
      const v = Math.max(top + inc, top + auction.minIncrement);
      return +v.toFixed(isSol ? 4 : 0);
    },
    [auction.minIncrement, isSol]
  );

  /* ── ladder bootstrap ── */
  useEffect(() => {
    if (auction.demo) {
      // Sample rows: a plausible local ladder, clearly labeled below.
      const names = ["gigabrain", "pixelwitch", "zeroknowledge", "dotmatrix"];
      let v = auction.currentBid;
      setLadder(
        names.map((n, i) => {
          const row: BidRowVM = {
            id: `demo-${i}`,
            bidder: n,
            amount: +v.toFixed(isSol ? 2 : 0),
            at: new Date(Date.now() - (i + 1) * 3 * 60_000).toISOString(),
            outbid: i > 0,
          };
          v = v * 0.965;
          return row;
        })
      );
      return;
    }
    let alive = true;
    fetch(`/api/auctions/${auction.id}/bids`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (alive) setLadder(d.bids ?? []);
      })
      .catch(() => {})
      .finally(() => alive && setLadderLoading(false));
    return () => {
      alive = false;
    };
  }, [auction.id, auction.demo, auction.currentBid, isSol]);

  /* ── live channel: reprice + insert into the ladder ── */
  const onLive = useCallback(
    (e: AuctionBidEvent) => {
      if (e.auctionId !== auction.id) return;
      // Our own accepted bid also echoes on this channel — the place()
      // success path already applied it, so skip the echo to avoid a
      // duplicate ladder row and a false "you outbid you".
      if (e.bidderUserId === viewerId) return;
      setCurrentBid(e.currentBid);
      setBids(e.bids);
      setEndsAt(e.endsAt);
      setTopBidder(e.bidder);
      if (e.extended) {
        setExtendedFlash(true);
        window.setTimeout(() => setExtendedFlash(false), 2500);
      }
      setLadder((rows) => {
        // Key by bidder+count (never count alone) and skip anything already
        // inserted — Supabase broadcast is at-least-once, so a redelivered
        // event would otherwise mint a second row under the same React key.
        // Same grammar as AuctionDetailView's history ladder.
        const rowId = `live-${e.bidderUserId || e.bidder}-${e.bids}`;
        if (rows.some((r) => r.id === rowId)) return rows;
        return [
          {
            id: rowId,
            bidder: e.bidder,
            amount: e.currentBid,
            at: new Date().toISOString(),
            outbid: false,
          },
          ...rows.map((r) => ({ ...r, outbid: true })),
        ].slice(0, 8);
      });
      // Reprice an untouched input to the fresh rung; if the viewer was
      // leading, they just got outbid — say so.
      if (!touched.current) {
        setAmount(String(priceFor(bump, e.currentBid)));
        setUsdDraft(null);
      }
      if (phase === "leading") {
        setPhase("form");
        setError(`@${e.bidder} outbid you — the new minimum is ${bidLabel(e.currentBid + auction.minIncrement)}.`);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [auction.id, auction.minIncrement, auction.currency, solUsd, bump, phase, priceFor, viewerId]
  );
  useAuctionChannel(auction.demo ? null : auction.id, onLive);

  /* ── esc/backdrop ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !blockClose && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, blockClose]);

  /* ── the clock dying closes bidding locally (AuctionDetailView grammar);
       re-armed on every endsAt so an anti-snipe extension reopens it ── */
  useEffect(() => {
    const ms = new Date(endsAt).getTime() - Date.now();
    if (ms <= 0) {
      setIsOver(true);
      return;
    }
    setIsOver(false);
    const t = window.setTimeout(() => setIsOver(true), ms + 500);
    return () => window.clearTimeout(t);
  }, [endsAt]);

  function pickBump(kind: "min" | "p5" | "p10") {
    setBump(kind);
    touched.current = false;
    setAmount(String(priceFor(kind, currentBid)));
    setUsdDraft(null);
  }

  /* ── place the bid ── */
  async function place() {
    if (busy) return;
    if (isOver) {
      setError("This auction has ended.");
      return;
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value < minNext) {
      setError(`Minimum bid is ${bidLabel(minNext)}.`);
      return;
    }
    setError(null);

    if (auction.demo) {
      // Sample auction — local-only simulation, no wallet, no API.
      setCurrentBid(value);
      setBids((n) => n + 1);
      setLadder((rows) => [
        { id: `demo-mine-${bids}`, bidder: "you", amount: value, at: new Date().toISOString(), outbid: false },
        ...rows.map((r) => ({ ...r, outbid: true })),
      ].slice(0, 8));
      setPhase("leading");
      return;
    }

    try {
      let signature: string | undefined;
      if (isSol) {
        if (!viewerId) throw new Error("Sign in to bid.");
        setPhase("signing");
        signature = await sendBidMemoTx(auction.id, toRawUnits(value, auction.currency), viewerId);
      }
      setPhase("posting");
      const res = await fetch(`/api/auctions/${auction.id}/bid`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amount: value, signature }),
      });
      const data = await res.json().catch(() => ({}) as Record<string, never>);
      if (!res.ok) {
        if (data.error === "BID_RACE" || data.error === "BID_TOO_LOW") {
          // Fresh minimum arrives via the channel too; reprice immediately.
          const fresh = typeof data.minNext === "number" ? data.minNext : minNext;
          touched.current = false;
          setAmount(String(fresh));
          setUsdDraft(null);
          throw new Error(data.message ?? "Someone bid at the same moment — go again at the new minimum.");
        }
        throw new Error(
          ({
            INSUFFICIENT_DIAMONDS: "Not enough diamonds — your balance covers the whole bid while you lead.",
            SIGNATURE_REQUIRED: "Bids on this auction must be wallet-signed.",
            SIGNATURE_REUSED: "That signature was already used — sign a fresh bid.",
            OWN_AUCTION: "You can't bid on your own auction.",
            ENDED: "This auction has ended.",
            NO_WALLET: "Connect a wallet to bid.",
            RATE_LIMITED: "Slow down a moment, then try again.",
          } as Record<string, string>)[data.error as string] ?? data.message ?? data.error ?? "Bid failed."
        );
      }
      const e: AuctionBidEvent = {
        auctionId: auction.id,
        currentBid: data.currentBid,
        bids: data.bids,
        endsAt: data.endsAt,
        bidder: "you",
        bidderUserId: viewerId ?? "",
        extended: !!data.extended,
      };
      setCurrentBid(e.currentBid);
      setBids(e.bids);
      setEndsAt(e.endsAt);
      setLadder((rows) => [
        { id: `mine-${e.bids}`, bidder: "you", amount: e.currentBid, at: new Date().toISOString(), outbid: false },
        ...rows.map((r) => ({ ...r, outbid: true })),
      ].slice(0, 8));
      onPlaced(e);
      setPhase("leading");
      if (e.extended) {
        setExtendedFlash(true);
        window.setTimeout(() => setExtendedFlash(false), 2500);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bid failed.";
      setError(/reject|cancel|denied|declined/i.test(msg) ? "You cancelled in your wallet — nothing was placed." : msg);
      setPhase("form");
    }
  }

  const cta = isOver
    ? "Auction ended"
    : phase === "signing"
      ? "Approve in your wallet…"
      : phase === "posting"
        ? "Placing bid…"
        : phase === "leading"
          ? "You're leading"
          : isSol && solUsd == null
            ? "Waiting for live price…"
            : `Bid ${bidLabel(Number(amount) || minNext)}`;

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center px-4 py-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => !busy && onClose()} />
      <div className="relative flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
        {/* Header — title + LIVE clock */}
        <div className="flex items-center justify-between gap-3 border-b border-ink-700 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-[15px] font-bold text-white">{auction.title}</h3>
            <p className="truncate text-[11.5px] text-ink-500">
              @{auction.seller.username} · {bids} bids
              {auction.demo ? " · sample auction, bids are local" : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => !busy && onClose()}
            aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {/* Top of book + the bomb clock */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-3">
            <div className="min-w-0">
              <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">
                Current bid
              </span>
              <span
                key={bids}
                className="sigma-count-pop inline-block font-mono text-[22px] font-extrabold leading-none tabular-nums text-green-300"
                style={{ textShadow: "0 0 12px rgba(74,222,128,0.45)" }}
              >
                {bidLabel(currentBid)}
              </span>
              {/* `topBidder` STATE, not the prop: the prop is frozen at mount
                  while the state tracks realtime outbid events, so this used
                  to keep naming the original leader after someone else took
                  the lead. */}
              {topBidder && phase !== "leading" ? (
                <span className="mt-1 block truncate text-[10.5px] text-ink-500">@{topBidder} leads</span>
              ) : phase === "leading" ? (
                <span className="mt-1 block text-[10.5px] font-bold text-green-300">you lead ✓</span>
              ) : null}
            </div>
            <DigitalClock deadlineIso={endsAt} size="lg" />
          </div>

          {extendedFlash ? (
            <p className="mt-2 flex items-center gap-1.5 text-[11.5px] font-bold text-amber-300">
              <Zap size={12} /> Snipe detected — the clock was pushed back to 2 minutes.
            </p>
          ) : null}

          {/* Live ladder */}
          <div className="mt-3 overflow-hidden rounded-2xl border border-ink-700 bg-ink-900/40">
            <div className="flex items-center gap-2 border-b border-ink-700/60 px-3.5 py-2">
              <Gavel size={13} className="text-green-400" />
              <span className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-400">Recent bids</span>
              {!auction.demo ? (
                <span className="ml-auto inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-wider text-green-300">
                  <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-400 shadow-[0_0_6px_rgba(74,222,128,0.9)]" />
                  Live
                </span>
              ) : null}
            </div>
            {ladderLoading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-ink-500">
                <Loader2 size={13} className="animate-spin" /> Loading bids…
              </div>
            ) : ladder.length === 0 ? (
              <p className="px-4 py-5 text-center text-[12px] text-ink-500">
                No bids yet — the opening bid takes the lead.
              </p>
            ) : (
              <div className="divide-y divide-ink-700/50">
                {ladder.slice(0, 6).map((b, i) => (
                  <div key={b.id} className="flex items-center gap-2.5 px-3.5 py-2 text-[12px]">
                    <span className={cn("min-w-0 truncate font-bold", i === 0 ? "text-white" : "text-ink-400")}>
                      @{b.bidder}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-ink-500">{timeAgo(b.at)}</span>
                    <span
                      className={cn(
                        "ml-auto shrink-0 font-mono font-extrabold tabular-nums",
                        i === 0 ? "text-green-300" : "text-ink-500 line-through decoration-ink-600"
                      )}
                      style={i === 0 ? { textShadow: "0 0 8px rgba(74,222,128,0.4)" } : undefined}
                    >
                      {bidLabel(b.amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error ? (
            <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3">
              <TriangleAlert size={15} className="mt-0.5 shrink-0 text-red-400" />
              <p className="min-w-0 break-words text-[12px] leading-relaxed text-red-200">{error}</p>
            </div>
          ) : null}

          {/* Quick bumps + amount */}
          <div className="mt-3 flex gap-1.5">
            {(
              [
                { k: "min", label: `+ min (${bidLabel(auction.minIncrement)})` },
                { k: "p5", label: "+5%" },
                { k: "p10", label: "+10%" },
              ] as { k: "min" | "p5" | "p10"; label: string }[]
            ).map((q) => (
              <button
                key={q.k}
                type="button"
                onClick={() => pickBump(q.k)}
                className={cn(
                  "h-9 flex-1 rounded-xl border border-ink-700 font-mono text-[11.5px] font-bold transition-all duration-150 will-change-transform hover:-translate-y-px",
                  bump === q.k && !touched.current
                    ? "bg-ink-700 text-white"
                    : "bg-ink-850 text-ink-400 hover:border-green-400/40 hover:text-white"
                )}
              >
                {q.label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <div className="flex h-11 flex-1 items-center gap-2 rounded-xl border border-ink-700 bg-ink-900 px-3.5 transition-colors focus-within:border-green-400/50">
              <span className="shrink-0 font-mono text-[13px] font-bold text-ink-400">
                {isSol ? "$" : "◆"}
              </span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                value={
                  isSol
                    ? usdDraft ??
                      (solUsd != null
                        ? String(
                            Math.round((Number(amount) || 0) * solUsd * 100) / 100
                          )
                        : "")
                    : amount
                }
                onChange={(e) => {
                  touched.current = true;
                  if (isSol) {
                    // Typed DOLLARS → the native SOL amount underneath.
                    if (solUsd == null || solUsd <= 0) return;
                    setUsdDraft(e.target.value);
                    const usd = Number(e.target.value) || 0;
                    setAmount(String(usd / solUsd));
                  } else {
                    setAmount(e.target.value);
                  }
                }}
                onBlur={() => setUsdDraft(null)}
                disabled={isSol && solUsd == null}
                placeholder={isSol && solUsd == null ? "—" : undefined}
                className="min-w-0 flex-1 bg-transparent font-mono text-[15px] font-bold text-white focus:outline-none disabled:opacity-50"
              />
            </div>
          </div>
          <p className="mt-2 text-[10.5px] leading-relaxed text-ink-500">
            Anti-snipe: bids in the final <span className="font-bold text-amber-300">2 minutes</span> push the clock
            back to 2 minutes.{" "}
            {isSol
              // HONEST COPY (founder 2026-08-30). This said "the winner settles
              // at claim", describing a payment path that does not exist:
              // settle.ts moves no lamports for a SOL auction and
              // /[id]/claim only stamps claimedAt. There is no code anywhere
              // that charges the winner or obliges the seller to deliver.
              ? "Bids are wallet-signed messages, not payments — no SOL moves now or at claim, and Sigma can't make the seller deliver. Treat winning as an introduction, and settle with them directly."
              : auction.kind === "LOOT_BOX"
                ? "Diamond bids lock your balance while you lead and release the instant you're outbid."
                : "Diamond bids lock your balance while you lead and release the instant you're outbid. Win, and your diamonds go to the seller — Sigma doesn't escrow the item."}
          </p>
        </div>

        {/* Footer CTA */}
        <div className="border-t border-ink-700 px-5 py-4">
          <button
            type="button"
            onClick={() => void place()}
            disabled={
              busy || isOver || phase === "leading" || auction.viewerIsSeller
            }
            title={auction.viewerIsSeller ? "You can't bid on your own auction" : undefined}
            className={cn(
              "inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl text-sm font-extrabold transition-all duration-150 will-change-transform active:scale-[0.98]",
              phase === "leading"
                ? "cursor-default bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/40"
                : "bg-green-500 text-black hover:-translate-y-px hover:bg-green-400 disabled:pointer-events-none disabled:opacity-50"
            )}
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : null}
            {cta}
          </button>
        </div>
      </div>
    </div>
  );
}
