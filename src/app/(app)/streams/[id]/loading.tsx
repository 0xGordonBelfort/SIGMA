// Instant fallback for /streams/[id]. Next.js renders this
// synchronously while the server component (page.tsx) is doing
// DB lookups for the stream, hosts, badges, and heart aggregate.
//
// Big perf win for the LaunchDetailModal → Live Studio / Voice
// Chat bridge: instead of staring at a blank tab while ~4 DB
// roundtrips resolve, the viewer sees the canonical phone-frame
// envelope (matching DesktopLiveRoomModal / LiveStreamShell) with
// a centered pulsing Σ mark, signaling "loading the room"
// immediately on click.
//
// Pure presentational JSX — no async work, no imports beyond
// runtime essentials so the chunk is tiny and ships in the
// initial document.

export default function StreamLoading() {
  return (
    <div className="flex items-center justify-center w-full h-[100dvh] bg-ink-900">
      {/* Phone-frame shell — mirrors the LiveStreamShell envelope
          (520×min(960px,96vh), rounded-3xl, sigma-green ring) so
          the eventual room paints in-place without a layout shift. */}
      <div
        className="relative w-full max-w-[520px] rounded-3xl border border-ink-600 bg-ink-800 overflow-hidden flex items-center justify-center"
        style={{
          height: "min(960px, 96vh)",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        {/* Centered Σ pulse — same animate-max-status-pulse keyframe
            the Max status dot uses so the loading vocabulary stays
            consistent app-wide. */}
        <div className="relative inline-flex items-center justify-center"
          style={{ width: 110, height: 110 }}
        >
          <span
            aria-hidden
            className="absolute inset-0 rounded-full animate-max-status-pulse"
            style={{
              background:
                "radial-gradient(circle, rgba(74,222,128,0.3) 0%, rgba(74,222,128,0) 70%)",
            }}
          />
          <span
            className="relative h-[88px] w-[88px] rounded-full inline-flex items-center justify-center text-[40px] font-extrabold text-green-300 border-2 border-green-400/60 bg-black/40 backdrop-blur"
            style={{ textShadow: "0 0 14px rgba(74,222,128,0.7)" }}
            aria-hidden
          >
            Σ
          </span>
        </div>
        <span className="sr-only">Loading live room…</span>
      </div>
    </div>
  );
}
