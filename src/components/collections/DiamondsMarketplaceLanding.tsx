"use client";

// ⚠️ NOT MOUNTED ANYWHERE (audit F187). DiamondsView stopped rendering this
// landing (see the note in components/diamonds/DiamondsView.tsx) and no route
// imports it; it is kept as a design reference only. The live mint path is the
// collection page (PublicMintButton → /api/collections/[id]/mint/quote|submit,
// CollectionChainPanel → /mints) — wire nothing new through this file.
//
// Diamonds — the Marketplace tab landing (the /diamonds front door), once
// shared by DiamondsView and the :3040 design preview. Sections: Diamonds
// rail (individual diamonds, pure art at rest, hover chrome), Currently
// Minting carousel (MintingCueCard), and the frameless full-bleed
// Collections table. One rows state feeds everything; hearts lift via
// onEngagement so every surface shows the same counts; carousels marquee
// (pause on hover, hidden scrollbars). SAMPLE DATA until the Collections
// backend lands — the section hints say so.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Search, Heart, ChevronLeft, ChevronRight, ChevronsUpDown, Plus, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIERS } from "@/lib/diamonds/tiers";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { formatCompactAmount } from "@/lib/bagwork/format";
import { useDemoMode } from "@/components/beta/DemoModeContext";
// The landing's fixture cast is the SHARED cohort (PERSONAS), not a board of
// its own invented creators — see lib/diamonds/demoCohort.ts for why. Both
// builders are empty with the flag off.
import {
  demoCohortCollections,
  demoCohortDiamondItems,
  type CohortCollectionVM,
} from "@/lib/diamonds/demoCohort";
import { type DiamondItemVM } from "@/lib/collections/demoDiamonds";
import { demoAuctions } from "@/lib/auctions/demo";
import { auctionCurrencyGlyph, formatBidUsd } from "@/lib/auctions/format";
import type { AuctionVM } from "@/lib/auctions/types";
import type { CollectionVM } from "@/lib/collections/types";
import { MintingCueCard } from "./MintingCueCard";
import { CollectionShareMenu } from "./CollectionShareMenu";
import { TrendingDiamondCard } from "./TrendingDiamondCard";
import { useCollectionHeart } from "./useCollectionHeart";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { EmptyMark } from "@/components/ui/EmptyList";

type SortKey = "price" | "floor" | "volume" | "minted" | "hearts";

/** Secondary-market cell in DOLLARS at the live rate, or an em-dash when
 *  the collection hasn't traded yet (an UPCOMING drop has no floor —
 *  printing $0 would invent a market) or the rate is down (withheld). */
function fmtSolUsdCell(v: number | undefined, solUsd: number | null): string {
  if (v === undefined || solUsd == null) return "—";
  return `$${(v * solUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** USD-first mint label: SOL mints in dollars; diamond mints keep ◆. */
function fmtPrice(c: CollectionVM, solUsd: number | null): string {
  if (c.currency !== "SOL")
    return `◆ ${Math.round(c.mintPrice).toLocaleString("en-US")}`;
  // A USD-priced collection needs no rate — mintPriceUsd IS dollars. Checked
  // first because such a row stores 0 in the legacy lamports column, so the
  // native path below would render "$0.00" for a drop that costs $25.
  if (c.mintPriceUsd != null) return `$${c.mintPriceUsd.toFixed(2)}`;
  return solUsd != null ? `$${(c.mintPrice * solUsd).toFixed(2)}` : "—";
}

/* ── auto-scroll marquee: rails advance on their own, pause on hover, and
   wrap seamlessly (content is rendered twice; wrapping at the halfway point
   is invisible). Manual wheel/arrow scrolling keeps working. ── */
function useAutoScroll(ref: React.RefObject<HTMLDivElement | null>, pxPerTick = 0.7) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let paused = false;
    // Off-screen/backgrounded gate: three of these run on the landing at
    // 60Hz — without it they keep forcing scroll work while scrolled out
    // of view or in a hidden tab (TerminalRailAlternator solves the same
    // problem with IO-paused CSS marquees).
    let visible = true;
    const io = new IntersectionObserver(
      ([entry]) => (visible = entry?.isIntersecting ?? true),
      { threshold: 0 }
    );
    io.observe(el);
    // Fractional accumulator — el.scrollLeft reads back as an integer, so
    // adding sub-pixel steps to it directly truncates to zero forever.
    let pos = el.scrollLeft;
    const over = () => (paused = true);
    const out = () => (paused = false);
    el.addEventListener("mouseenter", over);
    el.addEventListener("mouseleave", out);
    // Touch has no mouseenter/mouseleave, so on a phone the rail never paused
    // AND the per-tick `el.scrollLeft` write below killed iOS momentum — the
    // cards were permanently-moving tap targets you couldn't flick. Pause on
    // touch, and stay paused past the lift so the fling can coast out.
    let resume = 0;
    const touchOn = () => {
      window.clearTimeout(resume);
      paused = true;
    };
    const touchOff = () => {
      window.clearTimeout(resume);
      resume = window.setTimeout(() => (paused = false), 1500);
    };
    el.addEventListener("touchstart", touchOn, { passive: true });
    el.addEventListener("touchend", touchOff);
    el.addEventListener("touchcancel", touchOff);
    const t = window.setInterval(() => {
      if (paused || !visible || document.hidden) return;
      const half = el.scrollWidth / 2;
      if (half <= el.clientWidth) return; // nothing to marquee
      // Resync after manual scrolling (wheel / rail arrows).
      if (Math.abs(el.scrollLeft - pos) > 2) pos = el.scrollLeft;
      pos += pxPerTick;
      if (pos >= half) pos -= half;
      el.scrollLeft = pos;
    }, 16);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(resume);
      io.disconnect();
      el.removeEventListener("mouseenter", over);
      el.removeEventListener("mouseleave", out);
      el.removeEventListener("touchstart", touchOn);
      el.removeEventListener("touchend", touchOff);
      el.removeEventListener("touchcancel", touchOff);
    };
  }, [ref, pxPerTick]);
}

/* ── Auctions rail card — the Diamonds-rail size (168px square cue card).
   Rest = pure art (+ LIVE pill); hover = top strip (title + seller) with the
   current bid bottom-left and the share kebab bottom-right. The card body is
   CLICKABLE like the real Auctions-tab AuctionCard: a real auction carries a
   stretched Link to its bid page; a demo row (no detail page) switches to the
   Auctions tab via onOpenAuctions. ── */
function AuctionCueCard({
  auction: a,
  onOpenAuctions,
}: {
  auction: AuctionVM;
  /** Demo rows have no /diamonds/auctions/[id] page — clicking them jumps to
   *  the Auctions tab (the real board) instead. */
  onOpenAuctions?: () => void;
}) {
  // Own subscription rather than a prop: useSolUsd shares ONE module-level
  // cache and one 60s refresh across every consumer, so N cards cost one fetch.
  const { price: cardSolUsd } = useSolUsd();
  const t = a.tier ? TIERS[a.tier] : null;
  const media: React.CSSProperties = t
    ? { background: t.cardBg }
    : { background: "radial-gradient(circle at 65% 35%, rgba(167,139,250,0.3), transparent 60%), linear-gradient(145deg, #150f2b, #0a0716)" };
  const shareVM: CollectionVM = {
    id: a.id, slug: a.id, name: a.title, description: null, bannerUrl: a.imageUrl, avatarUrl: null,
    glyph: a.glyph, tier: a.tier ?? null, currency: a.currency === "SOL" ? "SOL" : "DIAMONDS",
    mintPrice: a.currentBid, supply: 1, minted: 1, status: "LIVE", clockIso: a.endsAt,
    hearts: 0, diamonds: 0, verified: !!a.verified,
    creator: { username: a.seller.username, displayName: a.seller.displayName, avatarUrl: a.seller.avatarUrl, badges: a.seller.badges ?? [] },
    viewerIsCreator: false, demo: a.demo,
  };
  return (
    <article className="group w-[168px] shrink-0 transition-transform duration-200 ease-out will-change-transform hover:-translate-y-1">
      <div
        className="relative aspect-square w-full overflow-hidden rounded-xl border border-ink-700 transition-shadow duration-200 group-hover:shadow-[0_18px_44px_-16px_rgba(0,0,0,0.85)]"
        style={media}
      >
        <div
          aria-hidden
          className="absolute inset-0 grid place-items-center text-[46px] transition-transform duration-300 group-hover:scale-[1.05]"
          style={{ filter: "drop-shadow(0 5px 20px rgba(0,0,0,0.6))" }}
        >
          {a.glyph}
        </div>
        {a.status === "LIVE" ? (
          <span className="absolute left-2 top-2 z-10 rounded-md bg-green-400 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-black shadow-[0_0_12px_rgba(74,222,128,0.35)]">
            Live
          </span>
        ) : null}
        {/* hover — top strip: title + seller (graphic stays visible) */}
        {/* [@media(hover:none)] = touch, where nothing reveals these — the rail
            would be unlabeled squares and the kebab invisible-but-tappable.
            The Auctions tab's own AuctionCard shows all of it permanently. */}
        <div className="absolute inset-x-0 top-0 z-[5] flex flex-col gap-1 rounded-t-xl bg-gradient-to-b from-black/90 via-black/60 to-transparent px-2 pb-7 pt-2 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
          <span className="truncate text-[11px] font-extrabold leading-snug text-white">{a.title}</span>
          <span className="truncate text-[10px] font-semibold text-blue-400">@{a.seller.username}</span>
        </div>
        {/* current bid — bottom-left on hover */}
        <span
          className="absolute bottom-2 left-2 z-10 inline-flex items-baseline gap-1 font-mono text-[12px] font-extrabold tabular-nums text-green-300 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
          style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))", textShadow: "0 0 10px rgba(74,222,128,0.4)" }}
          title="Current bid"
        >
          {/* USD, never the native bid. This rendered "◎ 48.5" — a raw SOL
              figure with the SOL glyph — on the live auctions rail, which the
              rule forbids outright. formatBidUsd already existed beside
              formatBid and withholds with an em-dash when the rate is down;
              the rail was simply calling the wrong one. The glyph is kept only
              for DIAMONDS, where ◆ denotes a platform unit rather than a
              chain-native token. */}
          {a.currency === "DIAMONDS" ? `${auctionCurrencyGlyph(a.currency)} ` : ""}
          {formatBidUsd(a.currentBid, a.currency, cardSolUsd)}
          <span className="text-[8px] font-bold uppercase tracking-wider text-ink-400">bid</span>
        </span>
        {/* share kebab — bottom-right on hover */}
        <span className="absolute bottom-1.5 right-1.5 z-10 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100" style={{ filter: "drop-shadow(0 1px 6px rgba(0,0,0,0.95))" }}>
          <CollectionShareMenu collection={shareVM} />
        </span>
        {/* Whole-card click — the AuctionCard stretched-Link grammar (kebab +
            bid chip sit above it via z-10). A real auction links to its bid
            page; a demo row (no detail page) jumps to the Auctions tab. */}
        {!a.demo ? (
          <Link href={`/diamonds/auctions/${a.id}`} className="absolute inset-0 z-[6] rounded-xl" aria-label={a.title} />
        ) : onOpenAuctions ? (
          <button
            type="button"
            onClick={onOpenAuctions}
            className="absolute inset-0 z-[6] rounded-xl"
            aria-label={`${a.title} — open the Auctions tab`}
          />
        ) : null}
      </div>
    </article>
  );
}

/* ── section header with rail arrows ── */
function SectionHead({
  title,
  hint,
  onLeft,
  onRight,
}: {
  title: string;
  hint: string;
  onLeft?: () => void;
  onRight?: () => void;
}) {
  return (
    <div className="mb-3 mt-8 flex items-baseline gap-2.5">
      <h2 className="text-[15px] font-extrabold tracking-tight text-white">{title}</h2>
      <span className="text-[11px] text-ink-500">{hint}</span>
      {onLeft && onRight ? (
        <span className="ml-auto flex gap-1.5">
          <button
            type="button"
            onClick={onLeft}
            aria-label={`Scroll ${title} left`}
            className="grid h-7 w-7 place-items-center rounded-lg border border-ink-700 bg-ink-850 text-ink-300 transition hover:bg-ink-800 hover:text-white active:scale-95"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            onClick={onRight}
            aria-label={`Scroll ${title} right`}
            className="grid h-7 w-7 place-items-center rounded-lg border border-ink-700 bg-ink-850 text-ink-300 transition hover:bg-ink-800 hover:text-white active:scale-95"
          >
            <ChevronRight size={14} />
          </button>
        </span>
      ) : null}
    </div>
  );
}

/* ── table row — hearts + shares like a card (shared hook) ── */
function CollectionRow({
  collection: c,
  rank,
  onEngagement,
}: {
  /** Accepts the plain mint VM too — the secondary columns are optional and
   *  render "—" when a row doesn't carry them. */
  collection: CohortCollectionVM;
  rank: number;
  onEngagement?: (id: string, hearts: number, diamonds: number) => void;
}) {
  // USD-first: SOL figures at the live rate; withheld when down.
  const { price: rowSolUsd } = useSolUsd();
  const { hearts, diamonds, rewardPulse, note, onHeart, heartBtnRef, diamondChipRef, creatorRef } =
    useCollectionHeart(c, onEngagement);
  const pct = c.supply > 0 ? Math.min(100, Math.round((c.minted / c.supply) * 100)) : 0;
  const artColor = c.tier ? `rgba(${TIERS[c.tier].rgb},0.3)` : "rgba(167,139,250,0.3)";

  const rawBadges = c.creator.badges ?? [];
  const hasGold = rawBadges.some((b) => b.goldCheck || b.kind === "FOUNDER" || b.kind === "ORG");
  const displayBadges = rawBadges.filter((b) => b.kind !== "DELTA" || hasGold);

  const pill =
    c.status === "LIVE"
      ? { label: "Minting", cls: "bg-green-400/15 text-green-300 ring-1 ring-inset ring-green-400/35" }
      : c.status === "UPCOMING"
        ? { label: "Upcoming", cls: "bg-white/5 text-ink-300 ring-1 ring-inset ring-white/10" }
        : { label: "Sold out", cls: "bg-black/40 text-ink-400 ring-1 ring-inset ring-white/10" };

  // Watchlist star — persisted per collection (localStorage).
  const [starred, setStarred] = useState(false);
  useEffect(() => {
    try {
      setStarred(window.localStorage.getItem(`sigma:watch:collection:${c.id}`) === "1");
    } catch {
      /* localStorage unavailable */
    }
  }, [c.id]);
  function toggleStar() {
    setStarred((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(`sigma:watch:collection:${c.id}`, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  return (
    <tr className="border-b border-white/[0.04] transition-colors hover:bg-white/[0.025]">
      <td className="w-8 px-2.5 py-3">
        <button
          type="button"
          onClick={toggleStar}
          aria-pressed={starred}
          aria-label={starred ? `Remove ${c.name} from watchlist` : `Add ${c.name} to watchlist`}
          title={starred ? "Remove from watchlist" : "Add to watchlist"}
          className="grid h-6 w-6 place-items-center rounded-md text-ink-500 transition hover:text-white active:scale-90"
        >
          <Star size={14} className={starred ? "fill-yellow-400 text-yellow-400" : ""} />
        </button>
      </td>
      <td className="px-2.5 py-3">
        <span className="flex items-center gap-3">
          <span className="w-4 shrink-0 font-mono text-[11px] font-bold text-ink-500">{rank}</span>
          <span
            className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[7px] border border-ink-700 text-[19px]"
            style={{ background: `radial-gradient(circle at 50% 40%, ${artColor}, rgba(0,0,0,0.7))` }}
          >
            {c.glyph}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-extrabold text-white">
            <span className="truncate">{c.name}</span>
          </span>
        </span>
      </td>
      <td className="px-2.5 py-3">
        <span className="flex items-center gap-1.5">
          <span ref={creatorRef} className="relative h-[25px] w-[25px] shrink-0 overflow-hidden rounded-md bg-ink-800 ring-1 ring-inset ring-white/10">
            {c.creator.avatarUrl ? (
              <img src={c.creator.avatarUrl} alt={c.creator.username} className="h-full w-full object-cover" />
            ) : (
              <span aria-hidden className="grid h-full w-full place-items-center text-[8px] font-extrabold uppercase text-ink-300">
                {c.creator.username.slice(0, 2)}
              </span>
            )}
          </span>
          <span className="truncate text-[12px] font-semibold text-blue-400">@{c.creator.username}</span>
          <BadgeRow badges={displayBadges} size={12} max={2} />
        </span>
      </td>
      <td className="px-2.5 py-3 text-right">
        <span
          className="whitespace-nowrap font-mono text-[13px] font-extrabold text-green-300"
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
        >
          {fmtPrice(c, rowSolUsd)}
        </span>
      </td>
      {/* Secondary market — where it trades NOW (floor) and how much moved in
          24h. Dash, never a zero, for a drop that hasn't minted yet. */}
      <td className="px-2.5 py-3 text-right">
        <span className="whitespace-nowrap font-mono text-[13px] font-extrabold tabular-nums text-white">
          {fmtSolUsdCell(c.floorSol, rowSolUsd)}
        </span>
      </td>
      <td className="px-2.5 py-3 text-right">
        <span className="whitespace-nowrap font-mono text-[12.5px] font-semibold tabular-nums text-ink-300">
          {fmtSolUsdCell(c.volume24hSol, rowSolUsd)}
        </span>
      </td>
      <td className="px-2.5 py-3">
        <div className="w-[92px]">
          <div className="h-1 overflow-hidden rounded-full bg-ink-800">
            <div
              className="h-full rounded-full transition-[width] duration-700 ease-out"
              style={{ width: `${pct}%`, background: "linear-gradient(90deg, rgba(34,197,94,0.7), rgba(134,239,172,1))" }}
            />
          </div>
          <span className="mt-1 block font-mono text-[10px] font-semibold tabular-nums text-ink-500">
            {c.minted.toLocaleString()}/{c.supply.toLocaleString()} · {pct}%
          </span>
        </div>
      </td>
      <td className="px-2.5 py-3">
        <span className={cn("whitespace-nowrap rounded-md px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide", pill.cls)}>
          {pill.label}
        </span>
      </td>
      <td className="px-2.5 py-3 text-right">
        <span
          ref={diamondChipRef}
          title="Diamonds earned from hearts"
          className="relative inline-flex items-center gap-1 font-mono text-[12.5px] font-extrabold tabular-nums text-green-300"
          style={{ textShadow: "0 0 8px rgba(74,222,128,0.4)" }}
        >
          <DiamondGlyph size={13} className="shrink-0" />
          <span key={diamonds} className="sigma-count-pop inline-block">{formatCompactAmount(diamonds)}</span>
          {rewardPulse > 0 ? (
            <span
              key={`p-${rewardPulse}`}
              className="sigma-bond-reward pointer-events-none absolute -top-4 left-0 text-[11px] font-extrabold text-green-300"
            >
              +1
            </span>
          ) : null}
        </span>
      </td>
      <td className="px-2.5 py-3 text-right">
        <button
          ref={heartBtnRef}
          type="button"
          onClick={onHeart}
          title="Heart this collection — once per hour (shared with the card)"
          aria-label={`Heart ${c.name}`}
          className="relative inline-flex items-center gap-1 font-mono text-[12.5px] font-extrabold tabular-nums text-rose-300 transition-transform hover:scale-110 active:scale-90"
        >
          <Heart size={12} fill="currentColor" strokeWidth={0} />
          <span key={hearts} className="sigma-count-pop inline-block">{formatCompactAmount(hearts)}</span>
          {note ? (
            <span className="absolute -top-6 right-0 z-20 whitespace-nowrap rounded-md bg-black/85 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
              {note}
            </span>
          ) : null}
        </button>
      </td>
      <td className="px-1 py-3 text-right">
        <CollectionShareMenu collection={c} />
      </td>
    </tr>
  );
}

/* ── the Diamonds rail — the clean diamonds carousel, self-contained so the
   Diamonds tab and the Collections landing both mount the SAME section. ── */
export function DiamondsRail({ search = "" }: { search?: string }) {
  // Fixture diamonds follow the viewer's demo switch — switched off, the
  // honest empty strip shows until listed diamonds feed this rail.
  const demo = useDemoMode();
  const [dRows, setDRows] = useState<DiamondItemVM[]>(() => demoCohortDiamondItems(demo));
  const railRef = useRef<HTMLDivElement>(null);
  useAutoScroll(railRef, 0.6);
  const bumpEngagement = useCallback((id: string, hearts: number, diamonds: number) => {
    setDRows((rs) =>
      rs.map((r) => (r.id === id ? { ...r, hearts: Math.max(r.hearts, hearts), diamonds: Math.max(r.diamonds, diamonds) } : r))
    );
  }, []);
  const q = search.trim().toLowerCase();
  const ranked = useMemo(
    () =>
      [...dRows]
        .filter((r) => !q || `${r.name} ${r.creator.username}`.toLowerCase().includes(q))
        .sort((a, b) => b.hearts - a.hearts),
    [dRows, q]
  );
  // Labelless rail (no SectionHead): the strip auto-marquees and scrolls by
  // wheel/trackpad, so it needs no title or arrow controls of its own.
  if (ranked.length === 0) {
    return (
      <p className="py-10 text-sm text-ink-500">
        {q ? "No diamonds match the search." : "Nothing listed yet — reveal diamonds in The Vault to trade them here."}
      </p>
    );
  }
  return (
    <div ref={railRef} className="flex gap-3.5 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {[...ranked, ...ranked, ...ranked, ...ranked, ...ranked, ...ranked].map((d, i) => (
        <TrendingDiamondCard
          key={`${d.id}-${Math.floor(i / Math.max(ranked.length, 1))}`}
          diamond={d}
          onEngagement={bumpEngagement}
        />
      ))}
    </div>
  );
}

/** The Marketplace landing — the /diamonds front door. Sections: Diamonds
 *  rail (individual diamonds, hover chrome), Currently Minting carousel,
 *  frameless full-bleed Collections table. Rows are SAMPLE DATA until the
 *  Collections backend lands (hearts celebrate locally on demo rows; the
 *  hints say "sample"). Pass `search` to filter from an external input
 *  (the :3040 preview's top bar); otherwise the landing renders its own. */
export function DiamondsMarketplaceLanding({
  search: externalSearch,
  onList,
  onOpenAuctions,
}: {
  search?: string;
  /** Opens the List-a-collectible modal (DiamondsView wires its own). */
  onList?: () => void;
  /** Switches to the Auctions tab — demo auction-rail cards (which have no
   *  detail page) click through to the real board via this. */
  onOpenAuctions?: () => void;
}) {
  // Fixture collections/auctions follow the viewer's demo switch: switched
  // off, honest empty sections render until the Collections backend lands.
  // The auctions rail should eventually ride the REAL /api auctions feed
  // the Auctions tab uses — flagged.
  const demo = useDemoMode();
  const [rows, setRows] = useState<CohortCollectionVM[]>(() => demoCohortCollections(demo));
  // REAL auctions (GET /api/auctions — the same board the Auctions tab
  // renders, identical AuctionVM shape). Demo rows only as the demo-switch
  // fallback when the board is genuinely empty, so the rail can no longer
  // show fabricated auctions one tab away from the real ones.
  const [aRows, setARows] = useState<AuctionVM[]>(() => (demo ? demoAuctions() : []));
  // True while the rail is showing the demo seed rather than rows that
  // came back from /api/auctions — drives the "sample data" hint below.
  const [aRowsAreDemo, setARowsAreDemo] = useState(demo);
  // M4: true when the /api/auctions read failed. The section's hint says so;
  // the rail used to keep its seed (or stay empty) without a word.
  const [aRowsError, setARowsError] = useState(false);
  // Same derivation for collections. Real rows carry demo:false from the
  // loader; the DEMO_MODE cohort carries demo:true. Deriving from the rows
  // themselves (rather than a separate flag) means the label cannot drift
  // out of step with what is actually rendered.
  // `rows.length === 0` deliberately does NOT count as demo: an empty board in
  // production would otherwise print "sample data" directly above "No
  // collections listed yet", and the same on first paint before the fetch
  // resolves. Only actual sample rows carry demo:true.
  const rowsAreDemo = rows.some((r) => r.demo);

  // REAL collections (GET /api/collections). Same shape and same rule as the
  // auctions rail directly below: real rows win, the DEMO_MODE seed is only a
  // fallback for a genuinely empty board.
  //
  // This closes the loop the create flow opened — a Collection row written by
  // POST /api/collections had no reader anywhere, so a creator completed the
  // modal, saw "is live", and their drop appeared on no surface in the app.
  // The server VM is CollectionVM; the extra CohortCollectionVM metrics
  // (floorSol / volume24hSol) are demo-only and simply absent on real rows,
  // which the card already handles as optional.
  // ── PAGED, WITH A LOAD MORE ──
  //
  // This used to fetch /api/collections once and render whatever came back.
  // The route capped at 60 with no way to ask for more, so the 61st collection
  // was unreachable — not slow, INVISIBLE. The route is paged now, and this
  // reads a page at a time and exposes `nextSkip` so the board can actually
  // reach the whole table.
  const [nextSkip, setNextSkip] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const fetchPage = useCallback(
    async (skip: number, replace: boolean) => {
      const res = await fetch(`/api/collections?skip=${skip}&take=48`);
      if (!res.ok) return;
      const d = (await res.json()) as {
        collections?: CohortCollectionVM[];
        nextSkip?: number | null;
      } | null;
      if (!d?.collections) return;
      setNextSkip(d.nextSkip ?? null);
      if (replace) {
        // The loader falls back to the demo cohort when the table is empty AND
        // the viewer's demo switch is on, so a non-empty payload is
        // authoritative either way; `demo` on each row is what marks a sample.
        if (d.collections.length > 0) setRows(d.collections);
        else if (!demo) setRows([]);
        return;
      }
      // Append, de-duplicated by id — a repeated page must never double a card.
      setRows((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...d.collections!.filter((r) => !seen.has(r.id))];
      });
    },
    [demo]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (!cancelled) await fetchPage(0, true);
      } catch {
        /* board keeps whatever it has */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchPage]);

  const loadMore = useCallback(async () => {
    if (loadingMore || nextSkip === null) return;
    setLoadingMore(true);
    try {
      await fetchPage(nextSkip, false);
    } catch {
      /* leave the button for another try */
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, nextSkip, fetchPage]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auctions")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP_${r.status}`);
        return r.json();
      })
      .then((d: { auctions?: AuctionVM[]; error?: unknown } | null) => {
        if (cancelled) return;
        // No list, or a list sent beside `error`: the board's read failed on
        // the server, and what came with it is the seed or nothing.
        if (!d?.auctions || typeof d.error === "string") {
          setARowsError(true);
          return;
        }
        setARowsError(false);
        if (d.auctions.length > 0) {
          setARows(d.auctions);
          setARowsAreDemo(false);
        } else if (!demo) {
          setARows([]);
          setARowsAreDemo(false);
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        console.error("[DiamondsMarketplaceLanding] /api/auctions failed:", e);
        setARowsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [demo]);
  const [ownSearch, setOwnSearch] = useState("");
  const search = externalSearch ?? ownSearch;
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const mintRail = useRef<HTMLDivElement>(null);
  const auctionRail = useRef<HTMLDivElement>(null);
  useAutoScroll(mintRail, 0.45);
  useAutoScroll(auctionRail, 0.55);

  // Ambient mints — LIVE sample collections tick so bars + trending stay
  // alive. Demo switch only, and DEMO ROWS only: simulated mint activity
  // must never touch a real collection's minted count (the onMint rule).
  useEffect(() => {
    if (!demo) return;
    const t = window.setInterval(() => {
      setRows((rs) => {
        const live = rs.filter((r) => r.demo && r.status === "LIVE" && r.minted < r.supply);
        if (!live.length) return rs;
        const pick = live[Math.floor(Math.random() * live.length)];
        return rs.map((r) =>
          r.id === pick.id
            ? {
                ...r,
                minted: Math.min(r.supply, r.minted + 1 + Math.floor(Math.random() * 3)),
                ...(r.minted + 1 >= r.supply ? { status: "SOLD_OUT" as const, clockIso: null } : {}),
              }
            : r
        );
      });
    }, 3500);
    return () => window.clearInterval(t);
  }, [demo]);

  // Hearts lift here so every surface (rail, carousel, table) shows the same
  // counts — the hook reconciles up from these rows.
  const onEngagement = useCallback((id: string, hearts: number, diamonds: number) => {
    setRows((rs) =>
      rs.map((r) => (r.id === id ? { ...r, hearts: Math.max(r.hearts, hearts), diamonds: Math.max(r.diamonds, diamonds) } : r))
    );
  }, []);

  // Optimistic mint counter — DEMO ROWS ONLY.
  //
  // This bumps `minted` in local state with no server call. On a sample row
  // that is the intended toy behaviour. On a REAL collection it is a display
  // fiction about someone's live drop: the progress bar and the "x/y minted"
  // figure would climb on a mint that never happened, and revert on reload.
  // A real row mints on its collection page (PublicMintButton), not from this
  // unmounted card, so the honest behaviour here for a real row is nothing.
  const onMint = useCallback((c: CollectionVM) => {
    if (!c.demo) return;
    setRows((rs) =>
      rs.map((r) => (r.id === c.id && r.status === "LIVE" && r.minted < r.supply ? { ...r, minted: r.minted + 1 } : r))
    );
  }, []);

  const q = search.trim().toLowerCase();
  const filtered = useMemo(
    () => rows.filter((r) => !q || `${r.name} ${r.creator.username}`.toLowerCase().includes(q)),
    [rows, q]
  );

  const auctions = useMemo(
    () => aRows.filter((r) => r.status === "LIVE" && (!q || `${r.title} ${r.seller.username}`.toLowerCase().includes(q))),
    [aRows, q]
  );

  // Currently Minting: LIVE by soonest clock, then UPCOMING by launch.
  const minting = useMemo(() => {
    const live = filtered.filter((r) => r.status === "LIVE").sort((a, b) => (a.clockIso ?? "").localeCompare(b.clockIso ?? ""));
    const up = filtered.filter((r) => r.status === "UPCOMING").sort((a, b) => (a.clockIso ?? "").localeCompare(b.clockIso ?? ""));
    return [...live, ...up];
  }, [filtered]);
  // Table: sorted per header, defaults to the trending order.
  const table = useMemo(() => {
    const t = [...filtered];
    if (!sort) return t.sort((a, b) => b.hearts - a.hearts);
    const v = (r: CohortCollectionVM) =>
      sort.key === "price"
        ? r.mintPrice
        : sort.key === "floor"
          ? (r.floorSol ?? 0)
          : sort.key === "volume"
            ? (r.volume24hSol ?? 0)
            : sort.key === "minted"
              ? (r.supply ? r.minted / r.supply : 0)
              : r.hearts;
    return t.sort((a, b) => (v(b) - v(a)) * sort.dir);
  }, [filtered, sort]);

  const scroll = (ref: React.RefObject<HTMLDivElement | null>, dx: number) => () =>
    ref.current?.scrollBy({ left: dx, behavior: "smooth" });
  const toggleSort = (key: SortKey) =>
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));

  const TH = "px-2.5 py-2 text-left font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500";
  const sortGlyph = (key: SortKey) => (sort?.key === key ? (sort.dir === 1 ? "▼" : "▲") : null);

  return (
    <div className="mx-auto w-full max-w-[1600px] pb-10 pt-1">
      {externalSearch === undefined ? (
        /* Centered search + the List action on one line (review layout). */
        <div className="mx-auto flex w-full max-w-[620px] items-center gap-2.5">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 px-3.5">
            <Search size={14} className="shrink-0 text-ink-500" />
            <input
              value={ownSearch}
              onChange={(e) => setOwnSearch(e.target.value)}
              placeholder="Search diamonds, collections, creators…"
              className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
            />
          </label>
          {onList ? (
            <button
              type="button"
              onClick={onList}
              title="List a collectible for sale"
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-ink-800 px-4 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-ink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Plus size={16} />
              List
            </button>
          ) : null}
        </div>
      ) : null}

      {/* ── the Diamonds rail (shared with the Diamonds tab) ── */}
      <DiamondsRail search={search} />

      {/* ── Collections carousel (minting drops) — labelless, sits close under
          the Diamonds rail (mt-5); auto-marquees + wheel-scrolls, so no title
          or arrow controls of its own. ── */}
      <div ref={mintRail} className="mt-5 flex gap-4 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {[...minting, ...minting, ...minting, ...minting].map((c, i) => (
          <MintingCueCard
            key={`${c.id}-${Math.floor(i / Math.max(minting.length, 1))}`}
            collection={c}
            onMint={onMint}
            onEngagement={onEngagement}
          />
        ))}
        {minting.length === 0 ? (
          <p className="py-10 text-sm text-ink-500">
            {q ? "Nothing minting matches the search." : "No drops minting yet — creator collections are coming soon."}
          </p>
        ) : null}
      </div>

      {/* ── Collections — frameless, FULL-BLEED (Magic Eden style) ── */}
      <div className="w-full pb-4">
        <div className="mb-3 mt-8 flex items-baseline gap-2.5">
          <h2 className="text-[17px] font-extrabold tracking-tight text-white">Collections</h2>
          {/* "sample data" was UNCONDITIONAL. Now that /api/collections can
              return real rows, that static label called a creator's genuine
              drop fake — the same defect the auctions hint two sections down
              was already fixed for. Derived from the rows on screen. */}
          <span className="text-[11px] text-ink-500">
            sortable · every row hearts + shares like a card
            {rowsAreDemo ? " · sample data" : ""}
          </span>
        </div>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[1040px] border-collapse">
          <thead>
            <tr className="border-b border-ink-700">
              <th className={TH} aria-label="watchlist"></th>
              <th className={TH}># Collection</th>
              <th className={TH}>Creator</th>
              <th className={cn(TH, "cursor-pointer select-none text-right hover:text-white")} onClick={() => toggleSort("price")}>
                Mint {sortGlyph("price") ?? <ChevronsUpDown size={9} className="inline-block opacity-50" />}
              </th>
              <th className={cn(TH, "cursor-pointer select-none text-right hover:text-white")} onClick={() => toggleSort("floor")}>
                Floor {sortGlyph("floor") ?? <ChevronsUpDown size={9} className="inline-block opacity-50" />}
              </th>
              <th className={cn(TH, "cursor-pointer select-none text-right hover:text-white")} onClick={() => toggleSort("volume")}>
                24h vol {sortGlyph("volume") ?? <ChevronsUpDown size={9} className="inline-block opacity-50" />}
              </th>
              <th className={cn(TH, "cursor-pointer select-none hover:text-white")} onClick={() => toggleSort("minted")}>
                Minted {sortGlyph("minted") ?? <ChevronsUpDown size={9} className="inline-block opacity-50" />}
              </th>
              <th className={TH}>Status</th>
              <th className={cn(TH, "text-right")}>◆</th>
              <th className={cn(TH, "cursor-pointer select-none text-right hover:text-white")} onClick={() => toggleSort("hearts")}>
                ♥ {sortGlyph("hearts") ?? <ChevronsUpDown size={9} className="inline-block opacity-50" />}
              </th>
              <th className={TH} aria-label="menu"></th>
            </tr>
          </thead>
          <tbody>
            {table.map((c, i) => (
              <CollectionRow key={c.id} collection={c} rank={i + 1} onEngagement={onEngagement} />
            ))}
          </tbody>
        </table>
        {table.length === 0 ? (
          <p className="py-10 text-center text-sm text-ink-500">
            <EmptyMark className="mb-6 lg:hidden" />
            {q ? "Nothing matches — clear the search." : "No collections listed yet — check back soon."}
          </p>
        ) : null}
        {/* Load more — the board is paged 48 at a time. Rendered only when the
            API reports another page, so the control is never a dead end. The
            search filter runs over what has been LOADED, which is why this
            stays available while filtering: more matches may be a page away. */}
        {nextSkip !== null ? (
          <div className="flex justify-center py-6">
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-ink-800 px-5 text-sm font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 disabled:opacity-60"
            >
              {loadingMore ? "Loading…" : "Load more collections"}
            </button>
          </div>
        ) : null}
        </div>
      </div>

      {/* ── Auctions rail — the very bottom, Diamonds-rail size ── */}
      {/* The hint used to read "sample data" unconditionally, but this rail
          fetches REAL /api/auctions rows with real money on them (demo rows
          only appear as the demo-switch seed when the API returns none) — so it
          told users a live auction they could bid on was fake. Derived now. */}
      {/* M4: a failed read is said here too, in the same hint slot. The
          "sample data" mark stays whenever the seed is what is on the rail. */}
      <SectionHead
        title="Auctions"
        hint={[
          aRowsError ? "couldn't load live auctions — refresh to retry" : "live bidding",
          aRowsAreDemo ? "sample data" : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        onLeft={scroll(auctionRail, -368)}
        onRight={scroll(auctionRail, 368)}
      />
      <div ref={auctionRail} className="flex gap-3.5 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {[...auctions, ...auctions, ...auctions, ...auctions].map((a, i) => (
          <AuctionCueCard key={`${a.id}-${Math.floor(i / Math.max(auctions.length, 1))}`} auction={a} onOpenAuctions={onOpenAuctions} />
        ))}
        {auctions.length === 0 ? (
          <p className="py-10 text-sm text-ink-500">
            {q ? "No auctions match the search." : "No live auctions on the rail — see the Auctions tab for the real board."}
          </p>
        ) : null}
      </div>
      </div>
  );
}
