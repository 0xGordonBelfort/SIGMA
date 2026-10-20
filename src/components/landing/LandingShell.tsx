// LandingShell — the branded backdrop from the "Social Σxchange" landing,
// extracted so the signup flow can sit ON it instead of on a flat gray page.
//
// Contains ONLY the background treatment (dark base, grid, green radial) plus
// the animated creator bubbles. It deliberately does NOT include the landing's
// hero copy or CTA card, so the same shell can host different content.
//
// Extracted rather than copied: the landing design is locked, and a forked
// duplicate would drift the moment one side is touched. `/` and `/signup`
// render the identical layers from here.

import type { ReactNode } from "react";
import { ActivityBubbles } from "@/components/landing/ActivityBubbles";
import styles from "@/components/landing/landing.module.css";

export function LandingShell({
  children,
  /** Max width of the centred stage. The landing uses 600px; the signup
   *  sequence is narrower so its form doesn't stretch. */
  stageMaxWidth = "600px",
  /** Bubbles are decorative. The signup steps keep them (that's the point of
   *  landing straight into the sequence), but a caller can opt out. */
  showBubbles = true,
}: {
  children: ReactNode;
  stageMaxWidth?: string;
  showBubbles?: boolean;
}) {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#161618] text-white">
      {/* ── Background layers (identical to the landing) ── */}
      <div className={`absolute inset-0 ${styles.grid}`} aria-hidden="true" />
      <div
        className="absolute inset-0"
        aria-hidden="true"
        style={{
          background:
            "radial-gradient(60% 50% at 50% 34%, rgba(74,222,128,0.10), transparent 70%)",
        }}
      />

      {/* ── Centred stage ── */}
      <div
        className="relative z-[2] isolate mx-auto flex min-h-screen w-full flex-col items-center justify-center px-6 py-10"
        style={{ maxWidth: stageMaxWidth }}
      >
        {children}
      </div>

      {/* The bubbles are fixtures: off for every real visitor (login,
          signup and onboarding are outside the demo switch's reach). */}
      {showBubbles && <ActivityBubbles demo={false} />}
    </main>
  );
}
