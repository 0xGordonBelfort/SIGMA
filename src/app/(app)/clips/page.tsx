// /clips — Sigma's short-form video surface, rebuilt 2026-07-16 per
// product direction: the route now renders the SAME TikTok-style
// vertical reel the Clips nav modal opens, hosted in a centered
// 520×910 Live-Room-parity frame, with the app chrome intact around
// it (left nav from the (app) layout, Docking Station + right rail —
// /clips is in DOCK_PAGE_PREFIXES so both render automatically).
// The old explainer sections (how-to, Atlas teaser) and the inline
// ClipsFeed were retired with this layout; deep links and the mobile
// drawer land here and get the reel directly.
import { ClipReel } from "@/components/post/ClipViewerModal";
import { demoReelClips } from "@/lib/clips/demoClips";
import type { MockClip } from "@/lib/mock-content";
import { getDemoMode } from "@/lib/demoModeServer";
import { prisma } from "@/lib/prisma";

// Real clips are read from the DB at request time.
export const dynamic = "force-dynamic";

function relTime(d: Date): string {
  const s = Math.max(1, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const days = Math.floor(h / 24);
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`;
}

/** Read real clips for the reel and shape them into the MockClip VM.
 *  `demo` is the viewer's switch (only the stock-poster seam reads it). */
async function realClips(demo: boolean): Promise<MockClip[]> {
  const rows = await prisma.clip.findMany({
    // Same protected-account rule as GET /api/clips. This page renders the
    // SAME ClipReel the API feeds, so without it the two disagreed: the dock
    // and nav reel hid a protected account's clip while /clips rendered it,
    // video URL and author identity included. Direct predicate because a
    // clip's postId is nullable, so the post-side filter cannot reach it.
    where: { author: { isPrivate: false } },
    // Explicit select (mirrors GET /api/clips): a bare findMany selects
    // every column the generated client knows, which both drags the
    // editPayload render jobs (up to 64KB per clip) into the RSC payload
    // and hard-couples this page to schema/DB column parity — the page
    // 500'd when a sibling branch's `db push` dropped the render columns
    // out from under a client that still selected them (2026-07-16).
    select: {
      id: true,
      title: true,
      videoUrl: true,
      thumbnailUrl: true,
      durationSec: true,
      views: true,
      createdAt: true,
      // Render lifecycle (mirrors GET /api/clips) — until READY the
      // videoUrl is still the un-encoded master, so the reel badges the
      // clip as still rendering.
      renderStatus: true,
      author: { select: { username: true, displayName: true, avatarUrl: true } },
    },
    orderBy: [{ views: "desc" }, { createdAt: "desc" }],
    take: 30,
  });
  return rows.map((c) => ({
    id: c.id,
    title: c.title,
    // A real clip with no thumbnail used to fall back to a RANDOM Lorem
    // Picsum stock photo, presented as that clip's own poster frame. Demo
    // seam only — with the viewer's switch off the player renders its own
    // poster from the video instead of showing unrelated stock imagery.
    thumbnailUrl:
      c.thumbnailUrl ??
      (demo ? `https://picsum.photos/seed/clip-${c.id}/640/360` : null),
    videoUrl: c.videoUrl,
    durationSec: c.durationSec ?? 0,
    views: c.views,
    likes: 0,
    authorUsername: c.author.username,
    authorDisplayName: c.author.displayName ?? c.author.username,
    authorAvatarUrl: c.author.avatarUrl ?? "",
    postedRel: relTime(c.createdAt),
    renderStatus: c.renderStatus,
  }));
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
  const demo = await getDemoMode();
  let real: MockClip[] = [];
  try {
    real = await realClips(demo);
  } catch (err) {
    console.error("[/clips] realClips failed:", err);
  }
  // demoReelClips(demo) is itself gated on the viewer's switch (returns []
  // with it off), so this can never backfill a real empty reel.
  const clips = real.length === 0 && demo ? demoReelClips(demo) : real;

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
