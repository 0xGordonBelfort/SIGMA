// Instant fallback for /clips. Next.js renders this synchronously as
// the Suspense fallback while page.tsx reads the 30 most-viewed clips
// from Prisma (force-dynamic, so nothing is cached at build time).
//
// Mirrors the page's real layout 1:1 — a centered 520×910
// Live-Room-parity frame (same border/shadow recipe) pulsing with a Σ
// glyph — so the reel swap doesn't reflow anything.
//
// Pure presentational JSX, no async work — ships in the initial chunk.
//
// A phone waits on its own page (clips/phone/ClipsPhone): which of the two is
// seen is the stylesheet's to say, so the right one is there from the first paint.
import c from "@/components/clips/phone/clips.module.css";

export default function ClipsLoading() {
  return (
    <>
      <PhoneWaiting />
      <DesktopWaiting />
    </>
  );
}

function PhoneWaiting() {
  return (
    <div className="lg:hidden">
      <div className={c.coming}>
        <div className={c.top}>
          <div className={c.blank} />
        </div>
        <h1 className={c.title}>Clips</h1>
        <div className={c.grid} role="status" aria-label="Loading">
          {[1, 0.8, 0.55, 0.3].map((opacity) => (
            <span key={opacity} className={c.wait} style={{ opacity }} />
          ))}
        </div>
      </div>
    </div>
  );
}

function DesktopWaiting() {
  return (
    <div className="flex max-lg:hidden items-center justify-center [--clips-chrome:7rem] lg:[--clips-chrome:3rem] min-h-[calc(100dvh-var(--clips-chrome))] py-2">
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
