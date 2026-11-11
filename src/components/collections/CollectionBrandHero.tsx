"use client";

// CollectionBrandHero — the brand page's banner.
//
// Pivot (founder 2026-11-11): NO BLUR anywhere — the banner is the art,
// clean, edge to edge. The minted-pieces carousel moved OUT of the banner to
// a full-width rail below the bio (CollectionMintedRail). What stays here:
// the art and the figures — Items / Minted / Mint price / Status — low on
// the left in a bordered rounded box with the see-through gradient, held
// above the 40px the identity row's avatar overlaps the banner's
// bottom-left.
//
// ONE SCALE FACTOR (the app-wide responsive rule): every dimension is a
// fraction of the block's own width via container-query units, designed at
// 900px (the brand page's max width). A narrower column renders the same
// banner smaller — never a breakpoint hop.
//
// Name, bio and avatar are NOT in here; they stay in the identity row.

/** A design-px length at the 900px design width, as container units. */
const d = (n: number) => `calc(${n} * 100cqw / 900)`;

export function CollectionBrandHero({
  bannerUrl,
  avatarUrl,
  stats,
}: {
  bannerUrl: string | null;
  avatarUrl: string | null;
  stats: { label: string; value: string }[];
}) {
  const art = bannerUrl ?? avatarUrl;
  return (
    <div className="w-full [container-type:inline-size]">
      <section
        data-testid="collection-brand-hero"
        className="relative w-full overflow-hidden border border-ink-700 bg-black"
        style={{ height: d(280), borderRadius: d(16) }}
      >
        {art ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={art} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-ink-700 via-ink-800 to-black" />
        )}

        {/* A light floor under the overlapping avatar — a gradient, not a
            blur — so its edge never sits on a hot patch of art. */}
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-black/45 to-transparent" />

        {/* The figures, low on the left, in the see-through box. */}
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
      </section>
    </div>
  );
}
