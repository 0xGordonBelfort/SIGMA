// Instant fallback for /streams/[id] while the resolver (page.tsx) reads the
// stream's row and decides where the link goes: the v2 room for a LIVE space,
// a status card for a scheduled or ended one, /streams for a demo id.
//
// It used to paint the old standalone room's phone-frame envelope, so the
// room could appear in place without a layout shift. That room is no longer
// rendered here, and most of these loads end in a client-side replace to
// /streams with the room opening over it, so a frame would be a promise the
// page does not keep. A neutral centered Σ pulse fits every outcome.
//
// Pure presentational JSX, no async work, so the chunk stays tiny.
import { SigmaMark } from "@/components/ui/SigmaMark";

const MARK_PX = 56;

export default function StreamLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[60vh] w-full items-center justify-center"
    >
      {/* The pulse is a box-shadow, so it follows this wrapper's radius,
          matched to SigmaMark's own frame (rx 22 of 100). Same keyframe as
          the Max status dot, so the loading vocabulary stays one app-wide. */}
      <span
        aria-hidden
        className="inline-flex animate-max-status-pulse"
        style={{ borderRadius: Math.round(MARK_PX * 0.22) }}
      >
        <SigmaMark size={MARK_PX} title="" />
      </span>
      <span className="sr-only">Loading space…</span>
    </div>
  );
}
