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
//
// A phone has one list of live rooms, the Live tab of its home page
// (feed/phone/LiveGrid), and this address leads there.
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { likelyPhone } from "@/lib/likelyPhone";
import { getLivePageData } from "@/lib/streams/livePageData";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { ToLiveTab } from "@/components/streams/phone/ToLiveTab";
import { StreamsView, type LiveRowData } from "@/components/streams/StreamsView";
import { RefreshOnFocus } from "@/components/streams/RefreshOnFocus";

export const dynamic = "force-dynamic";

export default async function StreamsPage() {
  // Before anything is read: none of it would be shown.
  if (await likelyPhone()) redirect("/feed?tab=live");

  // The viewer decides which GATED rooms' streams and replays are playable on
  // this page — a subscriber-only space is dark for everyone else. Signed out
  // resolves to null, which is entitled to nothing gated. The viewer's demo
  // switch decides whether any fixture card is on the page at all (no
  // cookie = real spaces only).
  const [me, demo] = await Promise.all([
    getCurrentUser().catch(() => null),
    getDemoMode(),
  ]);
  const data = await getLivePageData(me?.id ?? null, { demo });

  const sectionItems = (key: string) =>
    data.sections.find((s) => s.key === key)?.items ?? [];

  // Order: Most Viewed → Creator Tokens (highest market cap) → Top Content
  // Creators (by follower count) → Trending clips → Popular past streams.
  // The hero's thumbnail strip is a compact SELECTOR of the top Most Viewed items;
  // the Most Viewed ROW below is the full shelf of the same ranking, shown in full
  // (not trimmed by what's in the strip) so it always appears.
  const rows: LiveRowData[] = [];
  const mostViewers = sectionItems("most-viewers");
  if (mostViewers.length)
    rows.push({ key: "most-viewers", title: "Most Viewed", items: mostViewers });
  const tokenLives = sectionItems("token-lives");
  if (tokenLives.length)
    rows.push({
      key: "token-lives",
      title: "Creator Tokens",
      items: tokenLives,
    });
  // Top Content Creators — live content (non-token) creators ranked by follower
  // count. NOTE: StreamsView de-dups across shelves (first shelf wins), so this
  // row only surfaces streams that didn't already display in Most Viewed — with
  // a single sparse creator it can legitimately de-dup to empty and be omitted.
  const following = data.following;
  if (following.length)
    rows.push({ key: "following", title: "Top Content Creators", items: following });

  const desktop = (
    <>
      {/* Pick up an hlsUrl published while this page is open (no manual refresh). */}
      <RefreshOnFocus />
      <StreamsView
        featured={data.featured}
        rows={rows}
        clips={{ title: "Trending clips", items: data.clips }}
        replays={{ title: "Popular past streams", items: data.replays }}
        failed={data.failed}
        dataDemo={demo}
      />
    </>
  );
  return <TwoLayouts desktop={desktop} phone={<ToLiveTab />} likelyPhone={false} />;
}
