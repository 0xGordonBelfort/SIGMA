// Instant fallback for /trade-view-v2/[mint] (the expanded trading view —
// the destination every token cue card routes to). Next.js renders this
// synchronously as the Suspense fallback while page.tsx runs its
// force-dynamic TokenLaunch lookup + follower/community reads. Without a
// loading.tsx, clicking a cue card in the Trenches/Terminal grid leaves the
// grid frozen with zero feedback until the server render completes — the
// same nav-freeze class fixed for /streams (see streams/loading.tsx).
//
// Mirrors TradeViewV2's silhouette: the #0e100e canvas, the max-w-[1720px]
// container, and the two [minmax(0,1fr)_400px] rows (token header + ad slot,
// then chart column + trade-panel rail) using the same CARD chrome
// (rounded-2xl border-[#232723] bg-[#151815]) so nothing reflows on swap.
//
// Pure presentational JSX, no async work — ships in the initial chunk.

const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";

export default function TradeViewV2Loading() {
  return (
    <div className="min-h-screen bg-[#0e100e] font-sans text-white antialiased">
      {/* Mobile geometry must match TradeViewV2 exactly (px-4 below lg,
          single column below lg) — the two [minmax(0,1fr)_400px] tracks
          have a 420px minimum and overflowed the 375px viewport here too. */}
      <div className="mx-auto w-full max-w-[1720px] px-4 py-5 animate-pulse lg:px-6">
        {/* TOP ROW — token header (chart-column width) + ad slot. */}
        <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className={`${CARD} p-4`}>
            <div className="flex items-center gap-3">
              <div className="h-16 w-16 shrink-0 rounded-xl bg-[#1e221e]" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-4 w-48 rounded-full bg-[#1e221e]" />
                <div className="h-3 w-32 rounded-full bg-[#1e221e]" />
              </div>
            </div>
            <div className="mt-4 flex items-center gap-2">
              <div className="h-9 w-24 rounded-lg bg-[#1e221e]" />
              <div className="h-9 w-24 rounded-lg bg-[#1e221e]" />
              <div className="h-9 w-9 rounded-lg bg-[#1e221e]" />
            </div>
          </div>
          {/* Ad slot. Stacked below lg it is its own grid row, so it needs a
              real height or it collapses to 0 — 130px matches Tv2AdPanel's
              min-h-[130px], which is what the live view flows to there. */}
          <div className={`${CARD} max-lg:h-[130px]`} />
        </div>

        {/* CONTENT ROW — chart (left) and trade panel (right). */}
        <div className="mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0 space-y-5">
            {/* Chart card. */}
            <div className={`${CARD} p-4`}>
              <div className="h-[420px] w-full rounded-xl bg-[#1e221e]" />
            </div>
            {/* About card. */}
            <div className={`${CARD} space-y-2.5 p-4`}>
              <div className="h-3 w-24 rounded-full bg-[#1e221e]" />
              <div className="h-3 w-full rounded-full bg-[#1e221e]" />
              <div className="h-3 w-2/3 rounded-full bg-[#1e221e]" />
            </div>
          </div>

          {/* RIGHT rail — trade panel + info cards. */}
          <div className="space-y-3.5">
            <div className={`${CARD} space-y-3 p-4`}>
              <div className="grid grid-cols-2 gap-1.5">
                <div className="h-10 rounded-lg bg-[#1e221e]" />
                <div className="h-10 rounded-lg bg-[#1e221e]" />
              </div>
              <div className="h-12 w-full rounded-lg bg-[#1e221e]" />
              <div className="h-11 w-full rounded-lg bg-[#1e221e]" />
            </div>
            <div className={`${CARD} h-40`} />
            <div className={`${CARD} h-32`} />
          </div>
        </div>
      </div>

      <span className="sr-only">Loading token…</span>
    </div>
  );
}
