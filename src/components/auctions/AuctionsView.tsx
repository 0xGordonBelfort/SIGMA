"use client";

// Auctions — the Diamond Marketplace Auctions tab. Bagwork's visual language
// on the marketplace's tier palette. Creation is SUBSCRIBER-GATED (same gate
// as posting bounties); loot boxes are PLATFORM-ONLY drops.
//
// LIVE BIDDING: the grid holds real rows (GET /api/auctions; the demo board
// only renders while the DB is empty with the viewer's demo switch on) and
// stays hot through ONE board-wide Supabase broadcast channel — every
// accepted bid anywhere patches its card (count-pop via re-keys) and toasts
// the bidder. A 25s REST poll backstops dropped sockets. Bid buttons open
// BidModal (per-auction channel, live ladder, wallet-signed SOL bids).

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Search, Plus, Lock, Trophy } from "lucide-react";
import { cn } from "@/lib/utils";
import { demoAuctions } from "@/lib/auctions/demo";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { ended, endingSoon, formatBid, formatBidUsd, auctionCurrencyGlyph } from "@/lib/auctions/format";
import type { AuctionVM } from "@/lib/auctions/types";
import type { WonAuctionVM } from "@/lib/auctions/getAuctions";
import type { AuctionBidEvent } from "@/lib/auctions/realtime";
import { AuctionCard } from "./AuctionCard";
import { LootBoxCard } from "./LootBoxCard";
import { BidModal } from "./BidModal";
import { CreateAuctionModal } from "./CreateAuctionModal";
import { useAuctionsBoard } from "./useAuctionChannel";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { EmptyMark } from "@/components/ui/EmptyList";

type Filter = "all" | "nft" | "loot" | "ending";

// getAuctions filters on status LIVE only; the flip to ENDED is the settle
// cron's job (/api/auctions/cron/close), so a late cron leaves expired rows on
// the board. endingSoon() is `endsAt - now < 1h`, which is ALSO true for a
// negative diff — an expired row was counted under "Live now" AND under
// "Ending < 1h", and passed the "Ending soon" filter. Both gates need the
// still-running check.
const isLive = (a: AuctionVM) => !ended(a.endsAt);
const isEndingSoon = (a: AuctionVM) => isLive(a) && endingSoon(a.endsAt);

function StatBox({ label, value, money = false }: { label: string; value: string; money?: boolean }) {
  return (
    <div className="flex min-w-[104px] flex-col gap-1 rounded-xl border border-ink-700/80 bg-black/45 px-4 py-2.5 backdrop-blur-sm transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 hover:border-white/20">
      <span
        className={cn(
          "font-mono text-[17px] font-extrabold leading-none tabular-nums",
          money ? "text-green-300" : "text-white"
        )}
        style={money ? { textShadow: "0 0 10px rgba(74,222,128,0.45)" } : undefined}
      >
        {value}
      </span>
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-ink-500">{label}</span>
    </div>
  );
}

export function AuctionsView({
  canCreate,
  canLoot,
  viewerId,
  search: externalSearch = "",
  createNonce = 0,
}: {
  canCreate: boolean;
  canLoot: boolean;
  viewerId: string | null;
  /** Bumped by the /diamonds toolbar's "Create Auction" action to open the
   *  create modal from outside this component. A NONCE, not a boolean, so a
   *  second request after a dismissal still fires — a boolean would already be
   *  true and the effect would not re-run. */
  createNonce?: number;
  /** The /diamonds header's persistent "Search diamonds…" box — ANDs with the
   *  board's own toolbar search (the DiamondsMarketplaceLanding pattern). */
  search?: string;
}) {
  // USD-first: bid figures at the live rate; withheld when down.
  const { price: avSolUsd } = useSolUsd();
  const demo = useDemoMode();
  const [rows, setRows] = useState<AuctionVM[]>(() => (demo ? demoAuctions() : []));
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [bidding, setBidding] = useState<AuctionVM | null>(null);
  const [creating, setCreating] = useState(false);
  /** The viewer's settled wins (GET /api/auctions → won). */
  const [won, setWon] = useState<WonAuctionVM[]>([]);

  // Nonce 0 is the initial render — never auto-open on mount.
  // canCreate is checked here too: this is an escape hatch for the /diamonds
  // toolbar menu, and without it that menu opened the create modal for users
  // the in-board button (line ~265) correctly refuses.
  useEffect(() => {
    if (createNonce > 0 && canCreate) setCreating(true);
  }, [createNonce, canCreate]);

  function say(msg: string) {
    setFlash(msg);
    window.setTimeout(() => setFlash(null), 2400);
  }

  /* ── board data: real rows replace the demo board; 25s poll fallback ── */
  const refetch = useCallback(async () => {
    try {
      const res = await fetch("/api/auctions", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { auctions: AuctionVM[]; won?: WonAuctionVM[] };
      setWon(Array.isArray(data.won) ? data.won : []);
      // Real rows win; an empty board shows demo ONLY with the viewer's demo
      // switch on (never unlabeled fakes in prod — the getAuctions rule).
      setRows(data.auctions?.length ? data.auctions : demo ? demoAuctions() : []);
    } catch {
      /* keep current rows on transient failure */
    }
  }, [demo]);
  useEffect(() => {
    void refetch();
    const t = window.setInterval(() => void refetch(), 25_000);
    return () => window.clearInterval(t);
  }, [refetch]);

  /* ── realtime: ONE board channel patches every visible card live ── */
  const patchRow = useCallback((e: AuctionBidEvent) => {
    setRows((rs) =>
      rs.map((r) =>
        r.id === e.auctionId
          ? { ...r, currentBid: e.currentBid, bids: e.bids, endsAt: e.endsAt, topBidder: e.bidder }
          : r
      )
    );
  }, []);
  useAuctionsBoard(
    useCallback(
      (e: AuctionBidEvent) => {
        patchRow(e);
        if (e.bidderUserId === viewerId) return; // skip our own echo
        const row = rows.find((r) => r.id === e.auctionId);
        if (row) {
          say(`@${e.bidder} bid ${formatBidUsd(e.currentBid, row.currency, avSolUsd)} on ${row.title}`);
        }
      },
      [patchRow, rows, viewerId]
    )
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const g = externalSearch.trim().toLowerCase();
    return rows.filter((a) => {
      if (filter === "nft" && a.kind !== "NFT") return false;
      if (filter === "loot" && a.kind !== "LOOT_BOX") return false;
      if (filter === "ending" && !isEndingSoon(a)) return false;
      if (q && !`${a.title} ${a.seller.username}`.toLowerCase().includes(q)) return false;
      if (g && !`${a.title} ${a.seller.username}`.toLowerCase().includes(g)) return false;
      return true;
    });
  }, [rows, filter, search, externalSearch]);

  const liveCount = rows.filter(isLive).length;
  const endingCount = rows.filter(isEndingSoon).length;
  const lootCount = rows.filter((a) => a.kind === "LOOT_BOX").length;
  // Only auctions that have actually been bid on. `currentBid` on a
  // zero-bid auction is the STARTING ASK, so summing every live auction
  // counted money nobody had committed — a board of untouched listings
  // reported a healthy "volume" figure. This is the sum of standing top
  // bids on live auctions, NOT settled turnover, so the stat box is
  // labelled "Standing bids" — don't relabel it as volume without a
  // settled-bid query behind it.
  const standingBidsSol = rows
    .filter((a) => a.currency === "SOL" && a.bids > 0)
    .reduce((s, a) => s + a.currentBid, 0);

  const onBid = (a: AuctionVM) => setBidding(a);

  const counts: Record<Filter, number> = {
    all: rows.length,
    nft: rows.length - lootCount,
    loot: lootCount,
    ending: endingCount,
  };

  return (
    <div className="space-y-4">
      {/* ── Sub-hero: CRT title + value-first stat boxes (BagWorkHero grammar).
          flex-col + justify-center + min-h give it a full banner height and
          keep the content vertically centred, so switching in from the taller
          Diamonds hero no longer collapses it to a thin strip under the tabs. ── */}
      <section className="relative flex min-h-[240px] flex-col justify-center overflow-hidden rounded-3xl border border-ink-800 bg-black px-6 py-7">
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: "radial-gradient(72% 130% at 82% 45%, rgba(74,222,128,0.14), transparent 60%)" }}
        />
        <div
          aria-hidden
          className="absolute inset-0 opacity-40"
          style={{ background: "repeating-linear-gradient(rgba(0,0,0,0) 0 2px, rgba(0,0,0,0.28) 2px 3px)" }}
        />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/45 to-transparent" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-full bg-green-400/[0.08] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.26em] text-green-300 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.25)] backdrop-blur-md">
              ◆ Auction house
            </span>
            <h2
              className="font-mono text-3xl font-extrabold uppercase leading-[0.9] tracking-[0.05em] lg:text-5xl"
              style={{
                color: "#c7f9d8",
                textShadow: "0 0 7px rgba(74,222,128,0.72), 0 0 22px rgba(74,222,128,0.4), 3px 3px 0 #0a3d21",
              }}
            >
              Auctions
              <span className="bw-cursor">_</span>
            </h2>
            <p className="mt-2 max-w-[46ch] text-[13px] text-ink-400">
              Bid on Solana NFTs and Σ loot boxes. Highest bid when the clock dies takes it — snipes extend the timer.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <StatBox label="Live now" value={String(liveCount)} />
            <StatBox label="Ending < 1h" value={String(endingCount)} />
            <StatBox label="Standing bids" value={formatBidUsd(standingBidsSol, "SOL", avSolUsd)} money />
            <StatBox label="Loot boxes" value={String(lootCount)} />
          </div>
        </div>
      </section>

      {/* ── Toolbar: filters + search + gated create ── */}
      <div className="flex flex-wrap items-center gap-2.5">
        {/* max-w-full + overflow-x-auto (+ shrink-0 whitespace-nowrap pills):
            the four count pills measure ~370px natural against a 343px mobile
            column, so without the scroller the labels wrap out of their
            fixed h-9 pills and the toolbar overflows the document. */}
        <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-ink-700 bg-ink-850 p-1" role="tablist">
          {(
            [
              { key: "all", label: "All" },
              { key: "nft", label: "NFTs" },
              { key: "loot", label: "Loot boxes" },
              { key: "ending", label: "Ending soon" },
            ] as { key: Filter; label: string }[]
          ).map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "h-9 shrink-0 whitespace-nowrap rounded-xl px-3.5 text-[13px] font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                filter === f.key
                  ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                  : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
              )}
            >
              {f.label}
              <span className="ml-1.5 tabular-nums opacity-55">{counts[f.key]}</span>
            </button>
          ))}
        </div>

        <div className="flex h-11 w-56 items-center gap-2 rounded-2xl border border-ink-700 bg-ink-800 px-3.5 transition-colors focus-within:border-white/25 sm:w-72">
          <Search size={15} className="shrink-0 text-ink-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search auctions…"
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>

        {canCreate ? (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="ml-auto inline-flex h-11 items-center gap-1.5 rounded-2xl bg-green-500 px-4 text-sm font-extrabold uppercase tracking-wide text-black transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
          >
            <Plus size={16} strokeWidth={3} />
            Create auction
          </button>
        ) : (
          <Link
            // NOT /subscribe: that route is retired (src/app/subscribe/page.tsx
            // is an unconditional `redirect(user ? "/feed" : "/login")`), so it
            // threw signed-in viewers out of the marketplace to the feed and
            // dropped anonymous viewers at a bare /login with no `next=` —
            // their intent to create an auction was silently discarded.
            // /settings is the LIVE membership surface: it lives under (app),
            // so the auth wall sends anonymous viewers to /login?next=/settings
            // and returns them, and its SubscriptionCard is the real upgrade
            // path for the Matrix / Gold-org / Δ tiers canPostBounty gates on.
            href="/settings"
            title="Creating auctions needs a paid membership — the $18 Matrix check, a Gold org, or a team Δ seat"
            className="ml-auto inline-flex h-11 items-center gap-1.5 rounded-2xl bg-ink-800 px-4 text-sm font-bold text-ink-300 ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 hover:text-white"
          >
            <Lock size={14} />
            Subscribe to create
          </Link>
        )}
      </div>

      {/* ── Your wins (audit F183) ── the board lists LIVE rows only, so a
          settled auction left it — and a winner who lost the URL could not get
          back before the claim window closed. */}
      {won.length > 0 ? (
        <div className="mb-5">
          <div className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-green-300/80">
            <Trophy size={12} /> Your wins
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {won.map((w) => {
              const open = !w.claimedAt && (!w.claimExpiresAt || new Date(w.claimExpiresAt).getTime() > Date.now());
              const status = w.claimedAt
                ? "Win recorded"
                : open
                  ? w.claimExpiresAt
                    ? `Record by ${new Date(w.claimExpiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
                    : "Record your win"
                  : "Claim window closed";
              return (
                <Link
                  key={w.id}
                  href={`/diamonds/auctions/${w.id}`}
                  className={cn(
                    "flex min-w-[220px] items-center gap-2.5 rounded-xl border px-3 py-2 transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5",
                    open ? "border-green-400/40 bg-green-500/[0.08]" : "border-ink-700 bg-ink-850"
                  )}
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-ink-900 text-[15px]">
                    {w.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={w.imageUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      w.glyph
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-bold text-white">{w.title}</span>
                    <span className="block truncate text-[11px] text-ink-400">
                      {w.winningBid != null ? `${formatBidUsd(w.winningBid, w.currency, avSolUsd)} · ` : ""}
                      <span className={open ? "font-semibold text-green-300" : undefined}>{status}</span>
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* ── Grid ── */}
      {filtered.length > 0 ? (
        <div className="grid gap-x-4 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
          {filtered.map((a) =>
            a.kind === "LOOT_BOX" ? (
              <LootBoxCard key={a.id} auction={a} onBid={onBid} />
            ) : (
              <AuctionCard key={a.id} auction={a} onBid={onBid} />
            )
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center">
          <EmptyMark className="mb-6 lg:hidden" />
          {rows.length === 0 ? (
            // Genuinely empty board (the real prod path — no rows, demo skipped
            // with the demo switch off). Telling a first-time visitor to clear filters
            // they never applied is a lie; the DiamondsView empty-market split.
            <>
              <p className="text-[13px] font-semibold text-white">No auctions live yet</p>
              <p className="mt-1 text-[13px] text-ink-400">
                Check back soon — the auction house is just getting started.
              </p>
            </>
          ) : (
            <p className="text-[13px] font-semibold text-ink-400">No auctions match — clear the filters.</p>
          )}
        </div>
      )}

      {bidding ? (
        <BidModal
          auction={bidding}
          viewerId={viewerId}
          onClose={() => setBidding(null)}
          onPlaced={(e) => patchRow(e)}
        />
      ) : null}
      {creating ? (
        <CreateAuctionModal
          canLoot={canLoot}
          viewerId={viewerId}
          onClose={() => setCreating(false)}
          onCreated={() => void refetch()}
        />
      ) : null}

      {/* flash — bagwork toast grammar */}
      {flash ? (
        // top-4 lands the flash straight on top of the 56px MobileTopBar
        // below lg — drop it clear of the bar there (desktop unchanged).
        <div className="pointer-events-none fixed left-1/2 top-4 z-[90] -translate-x-1/2 max-lg:top-[68px]" role="status">
          <div className="rounded-full bg-green-500/15 px-4 py-2 text-[13px] font-bold text-green-200 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.8)] ring-1 ring-inset ring-green-400/40 backdrop-blur-md">
            {flash}
          </div>
        </div>
      ) : null}

      {/* CRT cursor blink (scoped) */}
      <style>{`
        .bw-cursor{animation:auctBlink 1.05s steps(1) infinite}
        @keyframes auctBlink{50%{opacity:0}}
        @media (prefers-reduced-motion: reduce){.bw-cursor{animation:none}}
      `}</style>
    </div>
  );
}
