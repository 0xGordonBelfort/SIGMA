"use client";

// CollectionBrandHero — the brand page's banner (founder 2026-11-11), after
// the Diamond tab's DiamondHero, with four refinements from the same day:
//
//   1. HOVER MINT. Hovering the centre piece of the carousel lays a Mint
//      button over it (and pauses the cycle). It goes to the mint surface,
//      /collections/[slug]/mint, where the real mint action lives — the
//      banner never signs a transaction itself.
//   2. PEEKS. The carousel is a sliding strip: a sliver of the previous and
//      next pieces shows at its left and right edges.
//   3. FOG ONLY AROUND THE CAROUSEL. The banner art renders CLEAN across the
//      whole banner; the blurred, darkened "fog" layer covers the carousel
//      and starts clearing about 40px out from its edge, so the rest of the
//      banner reads as the art itself.
//   4. STATS IN THE CLEARED AREA. Items / Minted / Mint price / Status sit
//      low on the left, over the clean art, in a bordered rounded box with
//      the see-through gradient treatment — held above the 40px the
//      identity row's avatar overlaps the banner's bottom-left.
//
// ONE SCALE FACTOR (the app-wide responsive rule): every dimension is a
// fraction of the block's own width via container-query units, designed at
// 900px (the brand page's max width). A narrower column renders the same
// banner smaller — never a breakpoint hop to a different layout.
//
// Name, bio and avatar are NOT in here; they stay in the identity row.

import { useEffect, useState } from "react";
import Link from "next/link";

/** A design-px length at the 900px design width, as container units. */
const d = (n: number) => `calc(${n} * 100cqw / 900)`;

// ── Design geometry (px at 900 wide), shared by the fog mask and layout ──
const H = 280;
const PAD_R = 36;
const CARD = 208;
const GAP = 10;
const SLIVER = 22;
/** The carousel's full width: the card plus a gap and a sliver each side. */
const STRIP = CARD + 2 * (GAP + SLIVER);
/** Distance from the banner's right edge to the carousel's left edge. */
const CAROUSEL_FROM_RIGHT = PAD_R + STRIP;
/** Fog holds full strength this far past the carousel, then clears… */
const FOG_HOLD = 40;
/** …over this distance. */
const FOG_FADE = 120;

type Piece = { id: string; itemIndex: number | null; imageUrl: string | null };

export function CollectionBrandHero({
  collectionId,
  mintHref,
  mintLabel,
  bannerUrl,
  avatarUrl,
  glyph,
  stats,
}: {
  /** Null for a demo SAMPLE — no row, so nothing minted to cycle. */
  collectionId: string | null;
  mintHref: string;
  /** The hover button's words: "Mint · $1", "Sold out", … */
  mintLabel: string;
  bannerUrl: string | null;
  avatarUrl: string | null;
  glyph: string;
  stats: { label: string; value: string }[];
}) {
  const art = bannerUrl ?? avatarUrl;
  const fogMask = `linear-gradient(to left, #000 0, #000 ${d(CAROUSEL_FROM_RIGHT + FOG_HOLD)}, transparent ${d(
    CAROUSEL_FROM_RIGHT + FOG_HOLD + FOG_FADE
  )})`;
  return (
    <div className="w-full [container-type:inline-size]">
      <section
        data-testid="collection-brand-hero"
        className="relative w-full overflow-hidden border border-ink-700 bg-black"
        style={{ height: d(H), borderRadius: d(16) }}
      >
        {/* ── The art, CLEAN, edge to edge. ── */}
        {art ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={art} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-ink-700 via-ink-800 to-black" />
        )}

        {/* ── The fog: the same art blurred and darkened, masked to the
               carousel side. Full strength over the carousel and FOG_HOLD
               past its edge, then clearing over FOG_FADE. ── */}
        <div
          aria-hidden
          data-testid="collection-brand-fog"
          className="absolute inset-0 overflow-hidden"
          style={{ WebkitMaskImage: fogMask, maskImage: fogMask }}
        >
          {art ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={art}
              alt=""
              className="absolute inset-0 h-full w-full scale-110 object-cover"
              style={{ filter: `blur(${d(18)}) saturate(1.15)` }}
            />
          ) : null}
          <div className="absolute inset-0 bg-black/55" />
        </div>

        {/* A light floor under the overlapping avatar, so its edge never
            sits on a hot patch of art. */}
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-black/45 to-transparent" />

        {/* ── LEFT, LOW — the figures, in the see-through box. ── */}
        <dl
          data-testid="collection-brand-stats"
          className="absolute z-10 flex items-center border border-white/15 shadow-[0_12px_40px_-16px_rgba(0,0,0,0.8)]"
          style={{
            left: d(28),
            bottom: d(52),
            gap: d(28),
            padding: `${d(12)} ${d(20)}`,
            borderRadius: d(14),
            background: "linear-gradient(135deg, rgba(0,0,0,0.62), rgba(0,0,0,0.28))",
            backdropFilter: `blur(${d(10)})`,
            WebkitBackdropFilter: `blur(${d(10)})`,
          }}
        >
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col" style={{ gap: d(2) }}>
              <dt className="font-semibold uppercase tracking-wide text-white/60" style={{ fontSize: d(10.5) }}>
                {s.label}
              </dt>
              <dd className="whitespace-nowrap font-extrabold tabular-nums text-white" style={{ fontSize: d(17) }}>
                {s.value}
              </dd>
            </div>
          ))}
        </dl>

        {/* ── RIGHT — the carousel strip, vertically centred. ── */}
        <div
          data-testid="collection-minted-carousel"
          className="absolute z-10 overflow-hidden"
          style={{
            right: d(PAD_R),
            top: d((H - CARD) / 2),
            width: d(STRIP),
            height: d(CARD),
          }}
        >
          <MintedStrip
            collectionId={collectionId}
            mintHref={mintHref}
            mintLabel={mintLabel}
            avatarUrl={avatarUrl}
            glyph={glyph}
          />
        </div>
      </section>
    </div>
  );
}

/** Up to this many recent minted pieces cycle in the strip. */
const STRIP_TAKE = 12;
const CYCLE_MS = 2800;

function MintedStrip({
  collectionId,
  mintHref,
  mintLabel,
  avatarUrl,
  glyph,
}: {
  collectionId: string | null;
  mintHref: string;
  mintLabel: string;
  avatarUrl: string | null;
  glyph: string;
}) {
  const [pieces, setPieces] = useState<Piece[] | null>(collectionId ? null : []);
  /** Monotonic: slide p shows pieces[p mod n]. Keys are p, so a slide keeps
   *  its identity as it moves left and the wrap never animates across. */
  const [step, setStep] = useState(0);
  const [hover, setHover] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const on = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (!collectionId) return;
    let cancelled = false;
    fetch(`/api/collections/${encodeURIComponent(collectionId)}/minted?take=${STRIP_TAKE}`, {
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

  const n = pieces?.length ?? 0;
  useEffect(() => {
    if (reducedMotion || hover || n < 2) return;
    const iv = setInterval(() => setStep((s) => s + 1), CYCLE_MS);
    return () => clearInterval(iv);
  }, [reducedMotion, hover, n]);

  // Slides: the centre, a peek each side (only when there is something to
  // peek at), and one staged off the right edge so the next arrival slides
  // in rather than popping.
  const slots: number[] =
    n >= 2 ? [step - 1, step, step + 1, step + 2] : [step];
  const centreX = SLIVER + GAP; // the centre card's left edge in the strip

  return (
    <>
      {slots.map((p) => {
        const offset = p - step; // -1 prev, 0 centre, 1 next, 2 staged
        const piece = n > 0 && pieces ? pieces[((p % n) + n) % n] : null;
        const centre = offset === 0;
        const face = (
          <PieceFace piece={piece} avatarUrl={avatarUrl} glyph={glyph} loading={pieces === null} />
        );
        return (
          <div
            key={p}
            className="absolute top-0 overflow-hidden border border-white/15 bg-black shadow-[0_16px_50px_-12px_rgba(0,0,0,0.8)] transition-[transform,opacity] duration-700 ease-out"
            style={{
              left: d(centreX),
              width: d(CARD),
              height: d(CARD),
              borderRadius: d(14),
              transform: `translateX(${d(offset * (CARD + GAP))})`,
              opacity: centre ? 1 : offset === 2 ? 0 : 0.55,
              zIndex: centre ? 2 : 1,
            }}
          >
            {centre ? (
              <Link
                href={mintHref}
                aria-label={mintLabel}
                data-testid="collection-carousel-centre"
                onMouseEnter={() => setHover(true)}
                onMouseLeave={() => setHover(false)}
                onFocus={() => setHover(true)}
                onBlur={() => setHover(false)}
                className="group absolute inset-0 focus-visible:outline-none"
              >
                {face}
                {/* THE HOVER MINT (refinement 1). */}
                <div
                  data-testid="collection-carousel-mint"
                  className={`absolute inset-0 z-20 flex items-center justify-center bg-black/45 backdrop-blur-[2px] transition-opacity duration-200 ${
                    hover ? "opacity-100" : "opacity-0"
                  }`}
                >
                  <span
                    className="rounded-full bg-green-400 font-extrabold uppercase tracking-wide text-black shadow-[0_8px_24px_-6px_rgba(74,222,128,0.7)]"
                    style={{ fontSize: d(12), padding: `${d(8)} ${d(18)}` }}
                  >
                    {mintLabel}
                  </span>
                </div>
              </Link>
            ) : (
              face
            )}
          </div>
        );
      })}
    </>
  );
}

function PieceFace({
  piece,
  avatarUrl,
  glyph,
  loading,
}: {
  piece: Piece | null;
  avatarUrl: string | null;
  glyph: string;
  loading: boolean;
}) {
  const src = piece?.imageUrl ?? avatarUrl;
  return (
    <>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          aria-hidden
          // A piece without composited art shows the collection graphic,
          // dimmed so it does not read as the piece's own art.
          className={`absolute inset-0 h-full w-full object-cover ${piece?.imageUrl ? "" : "opacity-80"}`}
        />
      ) : (
        <div className="absolute inset-0 grid place-items-center bg-ink-900 text-white/40" style={{ fontSize: d(64) }}>
          {glyph}
        </div>
      )}
      {piece?.itemIndex != null ? (
        <span
          className="absolute rounded-md bg-black/70 font-bold tabular-nums text-white"
          style={{ left: d(8), top: d(8), fontSize: d(10), padding: `${d(2)} ${d(6)}` }}
        >
          #{piece.itemIndex + 1}
        </span>
      ) : null}
      {!piece ? (
        <>
          <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/75 to-transparent" />
          <span
            className="absolute font-bold uppercase tracking-[0.14em] text-white/85"
            style={{ left: d(10), bottom: d(9), fontSize: d(10) }}
          >
            {loading ? "Loading…" : "Nothing minted yet"}
          </span>
        </>
      ) : null}
    </>
  );
}
