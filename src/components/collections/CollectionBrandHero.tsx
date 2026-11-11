"use client";

// CollectionBrandHero — the brand page's banner (founder 2026-11-11), in the
// Diamond tab's DiamondHero pattern:
//   • the collection's banner as a BLURRED backdrop, darkened from the left
//     for legibility;
//   • the collection's figures on the LEFT, inside the banner (they replaced
//     the stat grid that used to sit under the identity row);
//   • on the RIGHT a smaller SQUARE that cycles through the collection's
//     MINTED pieces (GET /api/collections/[id]/minted), crossfading the
//     incoming piece over the outgoing one, with dots. The square links to
//     the mint surface, where every minted piece lives.
//
// ONE SCALE FACTOR (the app-wide responsive rule): every dimension is a
// fraction of the block's own width via container-query units, designed at
// 900px (the brand page's max width). A narrower column renders the same
// banner smaller — never a breakpoint hop to a different layout.
//
// The name, bio and avatar are NOT in here — they stay in the identity row
// beneath, which overlaps this banner's bottom-left by 40px; the figures sit
// high enough to clear it.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

/** A design-px length at the 900px design width, as container units. */
const d = (n: number) => `calc(${n} * 100cqw / 900)`;

type Piece = { id: string; itemIndex: number | null; imageUrl: string | null };

export function CollectionBrandHero({
  collectionId,
  mintHref,
  bannerUrl,
  avatarUrl,
  glyph,
  stats,
}: {
  /** Null for a demo SAMPLE — no row, so nothing minted to cycle. */
  collectionId: string | null;
  mintHref: string;
  bannerUrl: string | null;
  avatarUrl: string | null;
  glyph: string;
  stats: { label: string; value: string }[];
}) {
  const backdrop = bannerUrl ?? avatarUrl;
  return (
    <div className="w-full [container-type:inline-size]">
      <section
        data-testid="collection-brand-hero"
        className="relative w-full overflow-hidden border border-ink-700 bg-black"
        style={{ height: d(280), borderRadius: d(16) }}
      >
        {/* ── Blurred backdrop: the banner (else the graphic). Scaled past the
               edges so the blur never shows a soft border. ── */}
        {backdrop ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={backdrop}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover"
            style={{ filter: `blur(${d(18)}) saturate(1.15)` }}
          />
        ) : (
          <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-ink-700 via-ink-800 to-black" />
        )}
        {/* Left-darkening scrim + a bottom fade under the overlapping avatar. */}
        <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/45 to-black/10" />
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/60 to-transparent" />

        <div
          className="relative z-10 flex h-full items-center justify-between"
          style={{ paddingLeft: d(36), paddingRight: d(36), gap: d(32) }}
        >
          {/* LEFT — the figures, held clear of the avatar's 40px overlap. */}
          <dl
            data-testid="collection-brand-stats"
            className="flex min-w-0 flex-wrap content-center"
            style={{ columnGap: d(32), rowGap: d(14), paddingBottom: d(44), maxWidth: d(520) }}
          >
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col" style={{ gap: d(2) }}>
                <dt
                  className="font-semibold uppercase tracking-wide text-ink-400"
                  style={{ fontSize: d(11) }}
                >
                  {s.label}
                </dt>
                <dd
                  className="font-extrabold tabular-nums text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.7)]"
                  style={{ fontSize: d(18) }}
                >
                  {s.value}
                </dd>
              </div>
            ))}
          </dl>

          {/* RIGHT — the square of minted pieces. */}
          <Link
            href={mintHref}
            aria-label="See every minted piece"
            data-testid="collection-minted-carousel"
            className="relative shrink-0 overflow-hidden border border-white/15 bg-black shadow-[0_16px_50px_-12px_rgba(0,0,0,0.8)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            style={{ width: d(208), height: d(208), borderRadius: d(14) }}
          >
            <MintedCarousel collectionId={collectionId} avatarUrl={avatarUrl} glyph={glyph} />
          </Link>
        </div>
      </section>
    </div>
  );
}

/** Up to this many recent minted pieces cycle in the square. */
const CAROUSEL_TAKE = 12;
const CYCLE_MS = 2600;

function MintedCarousel({
  collectionId,
  avatarUrl,
  glyph,
}: {
  collectionId: string | null;
  avatarUrl: string | null;
  glyph: string;
}) {
  const [pieces, setPieces] = useState<Piece[] | null>(collectionId ? null : []);
  const [idx, setIdx] = useState(0);
  const prevRef = useRef(0);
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
    fetch(`/api/collections/${encodeURIComponent(collectionId)}/minted?take=${CAROUSEL_TAKE}`, {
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
    if (reducedMotion || n < 2) return;
    const iv = setInterval(() => {
      setIdx((i) => {
        prevRef.current = i;
        return (i + 1) % n;
      });
    }, CYCLE_MS);
    return () => clearInterval(iv);
  }, [reducedMotion, n]);

  // Nothing minted (or a sample, or still loading): the collection's graphic
  // stands in, captioned so it does not read as a minted piece.
  if (!pieces || n === 0) {
    return (
      <>
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatarUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover opacity-80" />
        ) : (
          <div className="absolute inset-0 grid place-items-center text-white/40" style={{ fontSize: d(64) }}>
            {glyph}
          </div>
        )}
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/75 to-transparent" />
        <span
          className="absolute font-bold uppercase tracking-[0.14em] text-white/85"
          style={{ left: d(10), bottom: d(9), fontSize: d(10) }}
        >
          {pieces === null ? "Loading…" : "Nothing minted yet"}
        </span>
      </>
    );
  }

  const prev = prevRef.current;
  return (
    <>
      {pieces.map((p, i) => {
        const active = i === idx;
        const behind = i === prev && prev !== idx;
        return (
          <div
            key={p.id}
            className={`absolute inset-0 transition-opacity duration-700 ${active || behind ? "opacity-100" : "opacity-0"}`}
            style={{ zIndex: active ? 20 : behind ? 10 : 0 }}
          >
            {p.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
            ) : avatarUrl ? (
              // Minted, but its art has not been composited yet: the
              // collection's graphic stands in (the #n badge still names the
              // piece) rather than an empty glyph tile.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="" aria-hidden className="h-full w-full object-cover opacity-80" />
            ) : (
              <div className="grid h-full w-full place-items-center bg-ink-900 text-white/40" style={{ fontSize: d(64) }}>
                {glyph}
              </div>
            )}
            {p.itemIndex != null ? (
              <span
                className="absolute rounded-md bg-black/70 font-bold tabular-nums text-white"
                style={{ left: d(8), top: d(8), fontSize: d(10), padding: `${d(2)} ${d(6)}` }}
              >
                #{p.itemIndex + 1}
              </span>
            ) : null}
          </div>
        );
      })}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-1/4 bg-gradient-to-t from-black/55 to-transparent" />
      {n > 1 ? (
        <div className="absolute left-1/2 z-30 flex -translate-x-1/2 items-center" style={{ bottom: d(9), gap: d(5) }}>
          {pieces.map((p, i) => (
            <span
              key={p.id}
              className="rounded-full transition-all duration-300"
              style={{
                height: d(5),
                width: i === idx ? d(14) : d(5),
                background: i === idx ? "#4ade80" : "rgba(255,255,255,0.35)",
              }}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}
