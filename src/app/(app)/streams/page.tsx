// Live page (/streams) — redesigned Pump.fun-style layout.
//
// Thin server shell: assembles the view model server-side (resilient Prisma +
// LiveKit + token join, ported into getLivePageData) and hands it to the client
// StreamsView (hero + titled rows + search + Go Live). Mounts inside the (app)
// AppShell, which provides the DiamondRewardsProvider the card reactions use.
//
// Sections: Most Viewed, Creator Tokens (highest market cap), Top Content
// Creators (by follower count), Trending clips, Popular past streams. Creators +
// clips have no real source yet, so
// they're DEMO-seeded by the assembler and empty (omitted) in prod. The
// assembler enforces one-live-per-account (dedupe by host). Empty rows are
// omitted by StreamsView.
import { getLivePageData } from "@/lib/streams/livePageData";
import { StreamsView, type LiveRowData } from "@/components/streams/StreamsView";
import { RefreshOnFocus } from "@/components/streams/RefreshOnFocus";

export const dynamic = "force-dynamic";

export default async function StreamsPage() {
  const data = await getLivePageData();

  const sectionItems = (key: string) =>
    data.sections.find((s) => s.key === key)?.items ?? [];

  // The hero already spotlights the top-by-viewers set, so drop those from the
  // "Most Viewed" shelf to avoid showing the same streams twice.
  const featuredIds = new Set(data.featured.map((c) => c.id));

  // Order: Most Viewed → Creator Tokens (highest market cap) → Top Content
  // Creators (by follower count) → Trending clips → Popular past streams.
  const rows: LiveRowData[] = [];
  const mostViewers = sectionItems("most-viewers").filter(
    (c) => !featuredIds.has(c.id)
  );
  if (mostViewers.length)
    rows.push({ key: "most-viewers", title: "Most Viewed", items: mostViewers });
  const tokenLives = sectionItems("token-lives");
  if (tokenLives.length)
    rows.push({
      key: "token-lives",
      title: "Creator Tokens",
      items: tokenLives,
    });
  // Unlike the other shelves, Top Content Creators does NOT exclude the featured
  // creator — it's a "top creators by followers" discovery row, so it should still
  // show something when only one creator is live (who is also the hero).
  const following = data.following;
  if (following.length)
    rows.push({ key: "following", title: "Top Content Creators", items: following });

  return (
    <>
      {/* Pick up an hlsUrl published while this page is open (no manual refresh). */}
      <RefreshOnFocus />
      <StreamsView
        featured={data.featured}
        rows={rows}
        clips={{ title: "Trending clips", items: data.clips }}
        replays={{ title: "Popular past streams", items: data.replays }}
        failed={data.failed}
      />
    </>
  );
}
