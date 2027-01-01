// /clips — Sigma's short-form video surface, rebuilt 2026-07-16 per
// product direction: the route now renders the SAME TikTok-style
// vertical reel the Clips nav modal opens, hosted in a centered
// 520×910 Live-Room-parity frame, with the app chrome intact around
// it (left nav from the (app) layout, Docking Station + right rail —
// /clips is in DOCK_PAGE_PREFIXES so both render automatically).
// The old explainer sections (how-to, Atlas teaser) and the inline
// ClipsFeed were retired with this layout; deep links land here and get
// the reel directly.
//
// A phone has a page of its own (clips/phone/ClipsPhone): the same clips two
// to a row, and the same reel over the whole screen behind a tap.
import { ClipsPhone } from "@/components/clips/phone/ClipsPhone";
import { ClipReel } from "@/components/post/ClipViewerModal";
import { getCurrentUser } from "@/lib/auth";
import { demoReelClips } from "@/lib/clips/demoClips";
import { readReelClips } from "@/lib/clips/reelClips";
import { shapeReelClip } from "@/lib/clips/reelClipShape";
import type { MockClip } from "@/lib/mock-content";
import { getDemoMode } from "@/lib/demoModeServer";
import { likelyPhone } from "@/lib/likelyPhone";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";

// Real clips are read from the DB at request time — and carry the viewer's
// own like / repost / bookmark state, so this page is per-viewer.
export const dynamic = "force-dynamic";

/** Read real clips for the reel and shape them into the MockClip VM.
 *  The SAME read + shaper GET /api/clips feeds the nav modal and the dock
 *  (src/lib/clips/reelClips.ts → reelClipShape.ts): the protected-account
 *  rule, the backing postId the rail writes through, the Post's real counts
 *  and the viewer's own engagement all come from one place, so the three
 *  reels can no longer disagree. `demo` is the viewer's switch (only the
 *  stock-poster seam reads it). */
async function realClips(demo: boolean): Promise<MockClip[]> {
  const me = await getCurrentUser();
  const rows = await readReelClips(me?.id ?? null);
  return rows.map((row) => shapeReelClip(row, demo));
}

export const metadata = {
  title: "Clips · Sigma",
};

export default async function ClipsPage() {
  // Real-first, same precedence AND same error posture as the nav's
  // ClipsReelModal: real clips win whenever they exist; MOCK_CLIPS only
  // backfill an empty (or unreachable) table in demo mode so investor
  // demos never show a dead end — a prisma failure degrades to the
  // empty state instead of the (app) error boundary.
  const [demo, onPhone] = await Promise.all([getDemoMode(), likelyPhone()]);
  let real: MockClip[] = [];
  let failed = false;
  try {
    real = await realClips(demo);
  } catch (err) {
    failed = true;
    console.error("[/clips] realClips failed:", err);
  }
  // demoReelClips(demo) is itself gated on the viewer's switch (returns []
  // with it off), so this can never backfill a real empty reel.
  const clips = real.length === 0 && demo ? demoReelClips(demo) : real;

  const phone = <ClipsPhone clips={clips} failed={failed} />;
  return (
    <TwoLayouts
      desktop={onPhone ? phone : <ClipsDesktop clips={clips} />}
      phone={phone}
      likelyPhone={onPhone}
    />
  );
}

function ClipsDesktop({ clips }: { clips: MockClip[] }) {
  return (
    // --clips-chrome = vertical layout chrome around the frame: the
    // MainColumn's mobile bottom-bar reservation (pb-[5rem+safe]) below
    // lg, its pt-4/pb-6 plus breathing room at lg+. Keeps the frame
    // fully visible with no page scroll at every viewport.
    <div className="flex items-center justify-center [--clips-chrome:7rem] lg:[--clips-chrome:3rem] min-h-[calc(100dvh-var(--clips-chrome))] py-2">
      {/* 520×910 Live-Room-parity frame (DesktopLiveRoomModal recipe:
          rounded-3xl, ink-600 border, deep shadow + faint green ring),
          height-clamped so the whole frame always fits the viewport.
          The reel inside is the exact component the Clips nav modal
          hosts — one implementation, two frames. */}
      <div
        className="relative w-full rounded-3xl border border-ink-600 bg-black overflow-hidden"
        style={{
          maxWidth: 520,
          height: "min(910px, calc(100dvh - var(--clips-chrome)))",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        {clips.length > 0 ? (
          <ClipReel clips={clips} className="absolute inset-0 h-full" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center px-8 text-center">
            <div>
              <p className="text-sm font-semibold text-ink-200 mb-1">
                No clips yet
              </p>
              <p className="text-xs text-ink-400 max-w-[18rem] mx-auto">
                Clips land here once creators record Spaces and cut
                highlights — or React to any post to create the first one.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
