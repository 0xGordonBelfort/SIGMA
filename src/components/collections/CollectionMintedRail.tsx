"use client";

// CollectionMintedRail — the brand page's minted-pieces carousel, below the
// bio and FULL WIDTH of the main column (founder 2026-11-11 pivot), styled
// as the Terminal's Trending Now rail (TrendingCueRail + TrendingRailCard):
//
//   • the same section header — a bordered rounded icon tile + an uppercase
//     black-weight label in the accent colour;
//   • the same card grammar — full-bleed art that zooms slightly on hover,
//     the always-on legibility gradient, the identity bottom-left — but at
//     the size the carousel had on the banner, 208×208 squares (founder
//     2026-11-11: "don't shrink it to fit the new spot"), not Trending's
//     212×132;
//   • the same marquee: the set doubled and translated -50% on a 48s linear
//     loop, paused while hovered, clipped on X only. It only runs when one
//     copy of the set is WIDER than the rail — a short set sits still
//     instead of chasing its own tail across an empty track.
//
// HOVER (or keyboard focus) on a card reveals a longer rounded rectangle
// across its bottom holding the mint price and the Mint button. The button
// goes to the mint surface, where the real mint lives; a click anywhere
// else on the card opens that piece's semi-expanded NFT ticket (the
// platform's "semi first, then expand" rule).

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Images } from "lucide-react";
import { cn } from "@/lib/utils";
import { useOpenNftSemi } from "@/components/dock/useOpenNftSemi";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { DEMO_RAIL_TARGET, demoMintedPieces } from "@/lib/collections/demoMintedPieces";

type Piece = {
  id: string;
  itemIndex: number | null;
  imageUrl: string | null;
  /** Display number override (demo pieces). */
  label?: string;
  /** A demo fixture — no row behind it, so it opens no NFT ticket. */
  mock?: boolean;
};

/** How many recent minted pieces the rail shows. */
const RAIL_TAKE = 24;

const HOVER_REVEAL =
  "opacity-0 transition-opacity duration-200 group-hover/cue:opacity-100 group-focus-within/cue:opacity-100";

export function CollectionMintedRail({
  collectionId,
  collectionKey,
  collectionName,
  mintHref,
  mintLabel,
  priceLabel,
  priceCaption,
  avatarUrl,
  glyph,
}: {
  /** Null for a demo SAMPLE — no row, nothing minted. */
  collectionId: string | null;
  /** Slug — what the NFT ticket resolves the collection by. */
  collectionKey: string;
  collectionName: string;
  mintHref: string;
  /** The button's word: "Mint", "Sold out", "View". */
  mintLabel: string;
  /** "$1", "Free", "—". */
  priceLabel: string;
  /** "Mint" while minting, "Floor" once minted out. */
  priceCaption: string;
  avatarUrl: string | null;
  glyph: string;
}) {
  const [real, setPieces] = useState<Piece[] | null>(collectionId ? null : []);
  const { openNftSemi, portal } = useOpenNftSemi();
  // DEMO TOP-UP: with the viewer's demo switch on, sample pieces fill the
  // rail to DEMO_RAIL_TARGET so it reads as a full row (lib/collections/
  // demoMintedPieces.ts). Off, real mints only. Real pieces always lead.
  const demo = useDemoMode();
  const pieces: Piece[] | null =
    real === null
      ? null
      : [
          ...real,
          ...demoMintedPieces(collectionKey, DEMO_RAIL_TARGET - real.length, real.length + 1, demo),
        ];
  const hasMock = pieces?.some((p) => p.mock) ?? false;

  useEffect(() => {
    if (!collectionId) return;
    let cancelled = false;
    fetch(`/api/collections/${encodeURIComponent(collectionId)}/minted?take=${RAIL_TAKE}`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((b: { items?: Piece[] }) => {
        if (!cancelled) setPieces(Array.isArray(b.items) ? b.items : []);
      })
      .catch(() => {
        if (!cancelled) setPieces([]);
      });
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  // Marquee only when one copy overflows the viewport (see header).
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
  }, [pieces?.length]);
  const animate = overflowing && !reducedMotion;

  const n = pieces?.length ?? 0;
  const renderSet = (copy: number) =>
    n > 0 && pieces ? (
      pieces.map((p) => (
        <RailCard
          key={`${p.id}-${copy}`}
          piece={p}
          collectionName={collectionName}
          avatarUrl={avatarUrl}
          glyph={glyph}
          mintHref={mintHref}
          mintLabel={mintLabel}
          priceLabel={priceLabel}
          priceCaption={priceCaption}
          tabbable={copy === 0}
          onOpen={
            p.itemIndex != null && !p.mock
              ? () => openNftSemi({ collectionKey, itemIndex: p.itemIndex as number })
              : undefined
          }
        />
      ))
    ) : (
      // Nothing minted (or a sample, or loading): one card fronted by the
      // collection graphic — the mint bar still works, it is the way in.
      <RailCard
        key={`empty-${copy}`}
        piece={null}
        loading={pieces === null}
        collectionName={collectionName}
        avatarUrl={avatarUrl}
        glyph={glyph}
        mintHref={mintHref}
        mintLabel={mintLabel}
        priceLabel={priceLabel}
          priceCaption={priceCaption}
        tabbable={copy === 0}
      />
    );

  return (
    <section data-testid="collection-minted-rail" className="relative mt-6 pb-1 pt-1.5">
      <style>{`
        @keyframes sigma-minted-marquee {
          from { transform: translateX(0); }
          to   { transform: translateX(-50%); }
        }
      `}</style>

      {/* Header — Trending Now's grammar: bordered icon tile + label. */}
      <div className="mb-1.5 flex items-center gap-2 px-4 text-[13px] font-black uppercase tracking-wider text-green-400 sm:px-6">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-md border border-green-400/50 bg-green-400/10 text-green-400">
          <Images size={12} />
        </span>
        Minted
        {/* The count is the REAL mint count; hidden while demo pieces pad
            the row, so a fixture never inflates a figure. */}
        {n > 0 && !hasMock ? <span className="text-[11px] font-bold tabular-nums text-ink-500">{n}</span> : null}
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
                  animationDuration: `${Math.max(24, n * 4)}s`,
                  animationTimingFunction: "linear",
                  animationIterationCount: "infinite",
                }
              : undefined
          }
        >
          <div ref={setRef} className="flex gap-2">
            {renderSet(0)}
          </div>
          {/* The second copy exists only while looping — it is what makes
              the -50% translate seamless. */}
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
  piece,
  loading = false,
  collectionName,
  avatarUrl,
  glyph,
  mintHref,
  mintLabel,
  priceLabel,
  priceCaption,
  tabbable,
  onOpen,
}: {
  piece: Piece | null;
  loading?: boolean;
  collectionName: string;
  avatarUrl: string | null;
  glyph: string;
  mintHref: string;
  mintLabel: string;
  priceLabel: string;
  /** "Mint" while minting, "Floor" once minted out. */
  priceCaption: string;
  tabbable: boolean;
  onOpen?: () => void;
}) {
  const src = piece?.imageUrl ?? avatarUrl;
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
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt=""
              aria-hidden
              loading="lazy"
              decoding="async"
              // A piece without composited art shows the collection
              // graphic, dimmed so it does not read as the piece's own art.
              className={cn("absolute inset-0 h-full w-full object-cover", !piece?.imageUrl && "opacity-75")}
            />
          ) : (
            <span aria-hidden className="absolute inset-0 flex items-center justify-center text-[58px] leading-none text-white/40">
              {glyph}
            </span>
          )}
        </div>

        {/* Legibility gradient — always on so the resting identity reads. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-black/85 via-black/35 to-transparent"
        />

        {/* REST identity, bottom-left — gives way to the mint bar on hover. */}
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
            {piece
              ? piece.label
                ? piece.label
                : piece.itemIndex != null
                ? `#${piece.itemIndex + 1}`
                : "Minted"
              : loading
                ? "Loading…"
                : "Nothing minted yet"}
          </span>
        </div>

        {/* HOVER — the longer rounded rectangle: price, then the button. */}
        <div
          data-testid="minted-rail-mint-bar"
          className={cn(
            "absolute inset-x-1.5 bottom-1.5 z-10 flex h-9 items-center justify-between gap-2 rounded-full border border-white/15 bg-black/75 pl-3 pr-1",
            HOVER_REVEAL
          )}
        >
          <span className="flex min-w-0 items-baseline gap-1">
            <span className="text-[9.5px] font-bold uppercase tracking-wider text-white/55">{priceCaption}</span>
            <span className="truncate text-[13px] font-extrabold tabular-nums text-white">{priceLabel}</span>
          </span>
          <Link
            href={mintHref}
            onClick={(e) => e.stopPropagation()}
            tabIndex={tabbable ? 0 : -1}
            className="inline-flex h-7 shrink-0 items-center rounded-full bg-green-400 px-3.5 text-[11px] font-extrabold uppercase tracking-wide text-black transition-colors hover:bg-green-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {mintLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
