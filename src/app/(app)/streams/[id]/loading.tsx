// Instant fallback for /streams/[id] while the resolver (page.tsx) reads the
// stream's row and decides where the link goes: the v2 room for a LIVE space,
// a status card for a scheduled or ended one, /streams for a demo id.
//
// It used to paint the old standalone room's phone-frame envelope, so the
// room could appear in place without a layout shift. That room is no longer
// rendered here, and most of these loads end in a client-side replace to
// /streams with the room opening over it, so a frame would be a promise the
// page does not keep. A neutral centered pulse of the mark fits every outcome.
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
      {/* The mark itself pulses: no ring or frame around it (founder,
          2026-12-20: "no border, no outline"). */}
      <span aria-hidden className="inline-flex animate-pulse">
        <SigmaMark size={MARK_PX} title="" />
      </span>
      <span className="sr-only">Loading space…</span>
    </div>
  );
}
