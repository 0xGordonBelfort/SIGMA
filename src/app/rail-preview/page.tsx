// Rail preview — DEV-ONLY no-auth route (the established /communities-preview
// convention: hard-404 outside `next dev`). Round 27: /feed and /profile are
// auth-gated, so this page mounts the EXACT PageRailAlternator instance those
// pages render (shared wiring: env-mock presales, fixed "trending" category,
// ?v2= click-through) for visual verification of the standalone mount.

import { notFound } from "next/navigation";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";

export const metadata = {
  title: "Rail — Alternator Preview",
};

export default function RailPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="min-h-screen bg-ink-900 px-8 pt-10">
      <div className="mx-auto max-w-[1100px]">
        <div className="mb-3 text-xs font-bold uppercase tracking-wider text-ink-500">
          PageRailAlternator — standalone mount (as on Profile / For You)
        </div>
        <PageRailAlternator />
        {/* Tall spacer (round 28): lets the offscreen-pause
            IntersectionObserver be exercised — scroll the rail out and its
            animations hold. Dev-only page, purely a test harness. */}
        <div aria-hidden className="h-[1800px]" />
      </div>
    </div>
  );
}
