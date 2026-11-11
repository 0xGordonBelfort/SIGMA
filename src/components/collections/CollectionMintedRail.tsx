"use client";

// CollectionMintedRail — the brand page's carousel, below the bio, FULL
// WIDTH of the main column, in the Terminal's Trending Now rail grammar
// (TrendingCueRail + TrendingRailCard): the bordered-icon header, art cards
// that zoom slightly on hover, and the -50% marquee on a linear loop, paused
// while hovered and run only when one copy of the set overflows the rail.
// Cards are 208×208 squares — the size the carousel had on the banner
// (founder 2026-11-11: "don't shrink it to fit the new spot").
//
// TWO STATES (founder 2026-11-11). Reveal = minted out (the founder's
// pick — no reveal column; the page derives it from status/minted/supply).
//
//   MINTING — pre-reveal. Header "Minting". One card per minted piece, every
//     one showing the collection's COVER graphic (Collection.coverUrl — an
//     image, GIF or looping video; the main graphic stands in when there is
//     none), with its number. Hover: a long rounded bar with the mint price
//     and a "Mint" button to the mint surface.
//
//   BUY — revealed (minted out). Header "Buy". The TOP 20 FLOOR LISTINGS —
//     the 20 lowest asks, cheapest first (items route, status=listed,
//     sort=price-asc). Just art: no numbers, no labels. Hover: the bar with
//     that listing's price under "Floor" and a "Buy" button, which opens the
//     piece's semi-expanded NFT ticket — where the buy flow lives.
//
// DEMO TOP-UP (lib/collections/demoMintedPieces.ts): behind the viewer's
// demo switch either state pads to DEMO_RAIL_TARGET with sample art so the
// row reads full. Nothing is written anywhere; demo off shows real data
// only; sample cards open no ticket.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { ShoppingBag, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useOpenNftSemi } from "@/components/dock/useOpenNftSemi";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  DEMO_RAIL_TARGET,
  demoFloorListings,
  demoMintedPieces,
} from "@/lib/collections/demoMintedPieces";
import { CoverMedia } from "./CoverMedia";

/** The live rail's depth: the top twenty floor listings. */
const BUY_TAKE = 20;
/** How many recent minted pieces the minting rail shows. */
const MINT_TAKE = 24;

const HOVER_REVEAL =
  "opacity-0 transition-opacity duration-200 group-hover/cue:opacity-100 group-focus-within/cue:opacity-100";

/** One card's content, whichever state produced it. */
type Card = {
  id: string;
  /** Art for a BUY card (the piece's own); MINTING cards all show the cover. */
  imageUrl: string | null;
  /** 0-based item index — what the NFT ticket opens. Null = no ticket. */
  index: number | null;
  /** MINTING only: the number shown ("#3"). */
  label: string | null;
  /** BUY only: the ask, whole USD. */
  priceUsd: number | null;
  mock: boolean;
};

function usd(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const ACTION_CLASS =
  "inline-flex h-7 shrink-0 items-center rounded-full bg-green-400 px-3.5 text-[11px] font-extrabold uppercase tracking-wide text-black transition-colors hover:bg-green-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

export function CollectionMintedRail({
  mode,
  collectionId,
  collectionKey,
  collectionName,
  mintHref,
  priceLabel,
  floorUsd,
  coverUrl,
  avatarUrl,
  glyph,
}: {
  /** "minting" pre-reveal, "buy" once revealed (minted out). */
  mode: "minting" | "buy";
  /** Null for a demo SAMPLE — no row behind it. */
  collectionId: string | null;
  /** Slug — what the NFT ticket and the items route resolve by. */
  collectionKey: string;
  collectionName: string;
  mintHref: string;
  /** MINTING: the mint price ("$1", "Free", "—"). */
  priceLabel: string;
  /** BUY: the collection floor, seeding the demo listing ladder. */
  floorUsd: number | null;
  coverUrl: string | null;
  avatarUrl: string | null;
  glyph: string;
}) {
  const demo = useDemoMode();
  const { openNftSemi, portal } = useOpenNftSemi();
  const [real, setReal] = useState<Card[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setReal(null);
    const done = (cards: Card[]) => {
      if (!cancelled) setReal(cards);
    };
    if (mode === "minting") {
      if (!collectionId) {
        done([]);
      } else {
        fetch(`/api/collections/${encodeURIComponent(collectionId)}/minted?take=${MINT_TAKE}`, {
          cache: "no-store",
        })
          .then((r) => (r.ok ? r.json() : { items: [] }))
          .then((b: { items?: { id: string; itemIndex: number | null }[] }) =>
            done(
              (b.items ?? []).map((m) => ({
                id: m.id,
                imageUrl: null,
                index: m.itemIndex,
                label: m.itemIndex != null ? `#${m.itemIndex + 1}` : null,
                priceUsd: null,
                mock: false,
              }))
            )
          )
          .catch(() => done([]));
      }
    } else {
      // A sample slug has no row, so the items route 404s; the empty result
      // falls through to the demo ladder below.
      fetch(
        `/api/marketplace/collections/${encodeURIComponent(collectionKey)}/items?status=listed&sort=price-asc&take=${BUY_TAKE}`,
        { cache: "no-store" }
      )
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then(
          (b: {
            items?: { id: string; index: number; imageUrl: string | null; priceUsd: number | null; listed: boolean }[];
          }) =>
            done(
              (b.items ?? [])
                .filter((i) => i.listed && i.priceUsd != null)
                .slice(0, BUY_TAKE)
                .map((i) => ({
                  id: i.id,
                  imageUrl: i.imageUrl,
                  index: i.index,
                  label: null,
                  priceUsd: i.priceUsd,
                  mock: false,
                }))
            )
        )
        .catch(() => done([]));
    }
    return () => {
      cancelled = true;
    };
  }, [mode, collectionId, collectionKey]);

  // Real data leads; the demo switch tops the row up.
  const cards: Card[] | null =
    real === null
      ? null
      : mode === "minting"
        ? [
            ...real,
            ...demoMintedPieces(collectionKey, DEMO_RAIL_TARGET - real.length, real.length + 1, demo).map(
              (p): Card => ({ id: p.id, imageUrl: null, index: null, label: p.label, priceUsd: null, mock: true })
            ),
          ]
        : [
            ...real,
            ...demoFloorListings(
              collectionKey,
              DEMO_RAIL_TARGET - real.length,
              real[real.length - 1]?.priceUsd ?? floorUsd,
              demo
            ).map(
              (l): Card => ({ id: l.id, imageUrl: l.imageUrl, index: null, label: null, priceUsd: l.priceUsd, mock: true })
            ),
          ];
  const hasMock = cards?.some((c) => c.mock) ?? false;

  // Marquee only when one copy overflows the viewport.
  const viewportRef = useRef<HTMLDivElement>(null);
  const setRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const on = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const count = cards?.length ?? 0;
  useLayoutEffect(() => {
    const vp = viewportRef.current;
    const set = setRef.current;
    if (!vp || !set) return;
    const measure = () => setOverflowing(set.scrollWidth > vp.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(vp);
    ro.observe(set);
    return () => ro.disconnect();
  }, [count]);
  const animate = overflowing && !reducedMotion;

  const cover = coverUrl ?? avatarUrl;
  const renderSet = (copy: number) =>
    count > 0 && cards ? (
      cards.map((c) => (
        <RailCard
          key={`${c.id}-${copy}`}
          mode={mode}
          card={c}
          cover={cover}
          glyph={glyph}
          collectionName={collectionName}
          mintHref={mintHref}
          priceLabel={priceLabel}
          tabbable={copy === 0}
          onOpen={
            c.index != null && !c.mock
              ? () => openNftSemi({ collectionKey, itemIndex: c.index as number })
              : undefined
          }
        />
      ))
    ) : (
      <RailCard
        key={`empty-${copy}`}
        mode={mode}
        card={null}
        loading={cards === null}
        cover={cover}
        glyph={glyph}
        collectionName={collectionName}
        mintHref={mintHref}
        priceLabel={priceLabel}
        tabbable={copy === 0}
      />
    );

  const HeaderIcon = mode === "minting" ? Sparkles : ShoppingBag;
  return (
    <section data-testid="collection-minted-rail" data-mode={mode} className="relative mt-6 pb-1 pt-1.5">
      <style>{`
        @keyframes sigma-minted-marquee {
          from { transform: translateX(0); }
          to   { transform: translateX(-50%); }
        }
      `}</style>

      {/* Header — Trending Now's grammar: bordered icon tile + label. */}
      <div className="mb-1.5 flex items-center gap-2 px-4 text-[13px] font-black uppercase tracking-wider text-green-400 sm:px-6">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-md border border-green-400/50 bg-green-400/10 text-green-400">
          <HeaderIcon size={12} />
        </span>
        <span data-testid="collection-rail-label">{mode === "minting" ? "Minting" : "Buy"}</span>
        {/* The count is REAL; hidden while demo cards pad the row, so a
            fixture never inflates a figure. */}
        {count > 0 && !hasMock ? (
          <span className="text-[11px] font-bold tabular-nums text-ink-500">{count}</span>
        ) : null}
      </div>

      <div ref={viewportRef} className="group/marquee relative overflow-x-clip overflow-y-visible px-4 sm:px-6">
        <div
          className="flex w-max gap-2 group-hover/marquee:[animation-play-state:paused]"
          // Longhands, not the `animation` shorthand: the shorthand would pin
          // `animation-play-state: running` inline and defeat the hover pause.
          style={
            animate
              ? {
                  animationName: "sigma-minted-marquee",
                  animationDuration: `${Math.max(24, count * 4)}s`,
                  animationTimingFunction: "linear",
                  animationIterationCount: "infinite",
                }
              : undefined
          }
        >
          <div ref={setRef} className="flex gap-2">
            {renderSet(0)}
          </div>
          {animate ? (
            <div className="flex gap-2" aria-hidden>
              {renderSet(1)}
            </div>
          ) : null}
        </div>
      </div>
      {portal}
    </section>
  );
}

function RailCard({
  mode,
  card,
  loading = false,
  cover,
  glyph,
  collectionName,
  mintHref,
  priceLabel,
  tabbable,
  onOpen,
}: {
  mode: "minting" | "buy";
  card: Card | null;
  loading?: boolean;
  cover: string | null;
  glyph: string;
  collectionName: string;
  mintHref: string;
  priceLabel: string;
  tabbable: boolean;
  onOpen?: () => void;
}) {
  const buy = mode === "buy";
  // MINTING: every piece is unrevealed, so every card shows the cover.
  // BUY: the piece's own art; the cover/graphic only stands in when the
  // piece has no composited art yet.
  const art = buy ? card?.imageUrl ?? cover : cover;

  // BUY on a real listing opens the ticket (the buy flow lives there); a
  // sample listing has no row, so its Buy goes to the mint surface instead
  // of a ticket that would 404. MINT always goes to the mint surface.
  const action =
    buy && onOpen ? (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
        tabIndex={tabbable ? 0 : -1}
        className={ACTION_CLASS}
      >
        Buy
      </button>
    ) : (
      <Link href={mintHref} onClick={(e) => e.stopPropagation()} tabIndex={tabbable ? 0 : -1} className={ACTION_CLASS}>
        {buy ? "Buy" : "Mint"}
      </Link>
    );

  const price = buy ? (card?.priceUsd != null ? usd(card.priceUsd) : "—") : priceLabel;

  return (
    <div
      role={onOpen ? "button" : undefined}
      tabIndex={onOpen && tabbable ? 0 : undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (!onOpen || e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      data-testid="minted-rail-card"
      className={cn(
        "group/cue relative w-[208px] shrink-0 rounded-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/70",
        onOpen && "cursor-pointer"
      )}
    >
      <div className="relative h-[208px] overflow-hidden rounded-xl border border-white/10 bg-ink-900 transition-colors duration-150 group-hover/cue:border-white/30">
        {/* Full-bleed art — zooms slightly on hover. */}
        <div className="absolute inset-0 transition-transform duration-300 ease-out group-hover/cue:scale-[1.06]">
          {art ? (
            <CoverMedia url={art} className="absolute inset-0" />
          ) : (
            <span aria-hidden className="absolute inset-0 flex items-center justify-center text-[58px] leading-none text-white/40">
              {glyph}
            </span>
          )}
        </div>

        {!buy ? (
          <>
            {/* Legibility gradient + identity — MINTING only. The BUY rail
                is just art (founder: "no numbers, no labels"). */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-black/85 via-black/35 to-transparent"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 p-2 transition-opacity duration-200 group-hover/cue:opacity-0 group-focus-within/cue:opacity-0">
              <span
                className="block truncate text-[11.5px] font-extrabold tracking-tight text-white"
                style={{ textShadow: "0 1px 5px rgba(0,0,0,0.9)" }}
              >
                {collectionName}
              </span>
              <span
                className="mt-0.5 block text-[17px] font-extrabold tabular-nums leading-none text-white"
                style={{ textShadow: "0 1px 5px rgba(0,0,0,0.9)" }}
              >
                {card ? card.label ?? "Minted" : loading ? "Loading…" : "Nothing minted yet"}
              </span>
            </div>
          </>
        ) : !card ? (
          // BUY with nothing listed: one line so the row is never a blank
          // tile. Not a label on a listing — there is no listing here.
          <span className="absolute inset-x-0 bottom-2 text-center text-[11px] font-bold uppercase tracking-wider text-white/80 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] transition-opacity duration-200 group-hover/cue:opacity-0">
            {loading ? "Loading…" : "No listings yet"}
          </span>
        ) : null}

        {/* HOVER — the long rounded bar: price, then the action. */}
        <div
          data-testid="minted-rail-mint-bar"
          className={cn(
            "absolute inset-x-1.5 bottom-1.5 z-10 flex h-9 items-center justify-between gap-2 rounded-full border border-white/15 bg-black/75 pl-3 pr-1",
            HOVER_REVEAL
          )}
        >
          <span className="flex min-w-0 items-baseline gap-1">
            <span className="text-[9.5px] font-bold uppercase tracking-wider text-white/55">
              {buy ? "Floor" : "Mint"}
            </span>
            <span className="truncate text-[13px] font-extrabold tabular-nums text-white">{price}</span>
          </span>
          {action}
        </div>
      </div>
    </div>
  );
}
