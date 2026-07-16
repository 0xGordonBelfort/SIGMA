// /clips — Sigma's short-form video surface. The page splits into two
// regions: a header explainer that sells the format and walks the
// creator through the current Create Clip flow + a teaser for the
// Atlas (AI Timeline Live Assistant System) auto-clipper, followed by
// the actual Clips feed below. The feed is empty for now — there's no
// schema or backend yet — but rendering the empty state in place
// reserves the slot so the layout doesn't shift when production
// content lands.
import { Film, Scissors, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { ClipsFeed } from "@/components/clips/ClipsFeed";
import { MOCK_CLIPS, type MockClip } from "@/lib/mock-content";
import { DEMO_MODE } from "@/lib/demoMode";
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

/** Read real clips for the feed and shape them into the feed's MockClip VM. */
async function realClips(): Promise<MockClip[]> {
  const rows = await prisma.clip.findMany({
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
      author: { select: { username: true, displayName: true, avatarUrl: true } },
    },
    orderBy: [{ views: "desc" }, { createdAt: "desc" }],
    take: 30,
  });
  return rows.map((c) => ({
    id: c.id,
    title: c.title,
    thumbnailUrl: c.thumbnailUrl ?? `https://picsum.photos/seed/clip-${c.id}/640/360`,
    videoUrl: c.videoUrl,
    durationSec: c.durationSec ?? 0,
    views: c.views,
    likes: 0,
    authorUsername: c.author.username,
    authorDisplayName: c.author.displayName ?? c.author.username,
    authorAvatarUrl: c.author.avatarUrl ?? "",
    postedRel: relTime(c.createdAt),
  }));
}

export const metadata = {
  title: "Clips · Sigma",
};

export default async function ClipsPage() {
  return (
    <div className="space-y-8">
      {/* Hero — same shape as /dex / /merch teasers so the page reads
          as part of the same family. Film icon + page title; no
          "Coming Soon" pill since the basic Create Clip flow is
          already shippable. */}
      <header>
        <div className="inline-flex items-center gap-2 mb-3">
          <span
            className="h-10 w-10 rounded-2xl border border-ink-500 bg-ink-900 inline-flex items-center justify-center"
            aria-hidden
          >
            <Film size={18} className="text-white" />
          </span>
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">Clips</h1>
        <p className="text-sm text-ink-300 mt-2 max-w-prose">
          Short-form video is currently the most viral content format
          online. Clips between 7–15 seconds long get the highest
          completion rates and are shared significantly more than longer
          videos.
        </p>
      </header>

      {/* What you can do today */}
      <Card className="p-6 border border-ink-600">
        <div className="inline-flex items-center gap-2 mb-3">
          <Scissors size={14} className="text-white" />
          <h2 className="text-lg font-bold">Right now you can</h2>
        </div>
        <ol className="space-y-2 text-sm text-ink-200 leading-relaxed max-w-prose list-decimal list-outside pl-5 marker:text-ink-400">
          <li>Go to any recorded Space in your timeline.</li>
          <li>
            Tap the{" "}
            <span className="text-white font-semibold">"Create Clip"</span>{" "}
            button on that recording.
          </li>
          <li>
            Scrub through the video, set start and end times, add a
            title, and publish the clip instantly.
          </li>
        </ol>
      </Card>

      {/* Atlas — the AI auto-clipper teaser */}
      <Card
        className="p-6 border border-green-400/40 bg-green-500/[0.04]"
        style={{
          boxShadow: "0 0 8px rgba(74, 222, 128, 0.18)",
        }}
      >
        <div className="inline-flex items-center gap-2 mb-3">
          <span
            className="h-7 w-7 rounded-xl border border-green-400/60 bg-green-500/10 inline-flex items-center justify-center"
            aria-hidden
          >
            <Sparkles size={13} className="text-green-300" />
          </span>
          <span
            className="text-[10px] uppercase font-bold tracking-widest px-2 py-0.5 rounded-full border border-green-400 text-green-400"
            style={{
              textShadow: "0 0 6px rgba(74, 222, 128, 0.85)",
              boxShadow: "0 0 6px rgba(74, 222, 128, 0.45)",
            }}
          >
            Coming Soon
          </span>
          <h2 className="text-lg font-bold ml-1">Atlas</h2>
        </div>
        <p className="text-sm text-ink-200 leading-relaxed max-w-prose">
          Atlas{" "}
          <span className="text-ink-400">
            (AI Timeline Live Assistant System)
          </span>{" "}
          will automatically analyze your recorded Spaces, detect the
          best moments, and generate ready-to-post clips for you with
          smart titles and thumbnails.
        </p>
      </Card>

      {/* Divider — anchors the line between explainer and feed */}
      <div className="border-t border-ink-700" />

      {/* Immersive Clips feed — full-bleed portrait video, vertical
          snap-scroll, autoplay-on-snap. Per-item chrome (creator
          info + engagement rail) auto-fades after 5s of inactivity
          and reappears on mouse-move or tap. The comment sheet
          slides up from the bottom. Timeline post rendering keeps
          the standard always-visible action bar — this immersive
          treatment is scoped to /clips only. */}
      <section aria-labelledby="clips-feed-heading">
        <h2
          id="clips-feed-heading"
          className="text-sm font-bold uppercase tracking-wider text-ink-300 mb-3"
        >
          Latest clips
        </h2>
        {/* Mock persona clips are demo-only — real content needs a clip
            schema/backend (not built yet). Gated so production /clips shows
            the honest empty state instead of fake users' videos. */}
        <ClipsFeed clips={DEMO_MODE ? MOCK_CLIPS : await realClips()} />
      </section>
    </div>
  );
}
