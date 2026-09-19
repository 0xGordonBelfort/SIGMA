// Instant fallback for /clips. Next.js renders this synchronously as
// the Suspense fallback while page.tsx reads the 30 most-viewed clips
// from Prisma (force-dynamic, so nothing is cached at build time).
//
// Mirrors the page's real layout 1:1 — a centered 520×910
// Live-Room-parity frame (same border/shadow recipe) pulsing with a Σ
// glyph — so the reel swap doesn't reflow anything.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
export default function ClipsLoading() {
  return (
    <div className="flex items-center justify-center [--clips-chrome:7rem] lg:[--clips-chrome:3rem] min-h-[calc(100dvh-var(--clips-chrome))] py-2">
      <div
        className="relative w-full rounded-3xl border border-ink-600 bg-black overflow-hidden flex items-center justify-center"
        style={{
          maxWidth: 520,
          height: "min(910px, calc(100dvh - var(--clips-chrome)))",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        <span
          className="text-5xl font-black text-green-400/80 animate-pulse select-none"
          aria-hidden
        >
          Σ
        </span>
      </div>
      <span className="sr-only">Loading clips…</span>
    </div>
  );
}
