import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUser } from "@/lib/badges";
import { shapePosts, type ShapedPost } from "@/lib/posts";
import { computePointsForUser } from "@/lib/points";
import { ProfileHeader } from "./ProfileHeader";
import { ProfileTabs, type ProfileTab } from "./ProfileTabs";
import { ProfileCalloutsList } from "@/components/profile/ProfileCalloutsList";
import { ProfileHoldings } from "@/components/profile/ProfileHoldings";
import { PageRailAlternator } from "@/components/launchpad/PageRailAlternator";
import { FullMainBleed } from "@/components/feed/FeedTabs";
import {
  PostCard,
  type LinkedStream,
  type PostCardData,
} from "@/components/post/PostCard";
import { DEMO_MODE } from "@/lib/demoMode";
// DEMO_MODE-ONLY: shared placeholder data for ENDED + recorded spaces.
// See src/lib/fake-ended-spaces.ts — remove the import + the
// `mockEndedPosts` block in the render before shipping.
import { buildFakeEndedPosts } from "@/lib/fake-ended-spaces";

// ShapedPost types stream.status as plain string (Prisma serialization);
// PostCard's LinkedStream needs the literal union. Narrow at the boundary
// — recursing into quotedPost, which carries the same shape.
function toPostCardData(p: ShapedPost): PostCardData {
  return {
    ...p,
    stream: p.stream
      ? { ...p.stream, status: p.stream.status as LinkedStream["status"] }
      : null,
    quotedPost: p.quotedPost ? toPostCardData(p.quotedPost) : null,
  };
}

export const dynamic = "force-dynamic";

// Round 37 (item 3): Posts · Replies · Media · Call Outs · Holdings —
// Media merges the old Videos+Photos filters; Highlights leaves the row.
const VALID_TABS: ProfileTab[] = [
  "posts",
  "replies",
  "media",
  "callouts",
  "holdings",
];

const POSTS_PAGE_SIZE = 30;

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { username: rawUsername } = await params;
  // Usernames are stored lowercase (signup + handle changes normalize),
  // so normalize the route param too — /profile/JohnDoe must resolve to
  // @johndoe instead of 404ing.
  const username = rawUsername.toLowerCase();
  const sp = await searchParams;
  const rawTab = (sp?.tab ?? "posts").toLowerCase() as ProfileTab;
  const tab: ProfileTab = VALID_TABS.includes(rawTab) ? rawTab : "posts";

  const [me, user] = await Promise.all([
    getCurrentUser(),
    prisma.user.findUnique({
      where: { username },
      include: {
        // Relation counts only — the old `ownedStreams: { take: 5 }`
        // include silently capped the Streams stat at 5.
        _count: { select: { ownedStreams: true, referrals: true } },
      },
    }),
  ]);
  if (!user) notFound();

  const isOwner = me?.id === user.id;

  // Promoted communities shown under the bio (x.com style). The real source —
  // which token-gated communities a user features on their profile — needs the
  // communities workstream wired server-side (Community model + a promoted-
  // communities relation). Until then, seed a few under DEMO_MODE so the design
  // is reviewable; production passes an empty list and the section hides itself
  // entirely (owners included — there's no promote picker to send them to yet).
  // Round 38 (item 1): v2 cards carry the creator's blue @handle + their
  // canonical badges (Δ team seats through the shared DeltaGlyph).
  const promotedCommunities = DEMO_MODE
    ? [
        {
          mint: "So1aRideVault1111111111111111111111111111",
          name: "Solana Riders",
          imageUrl: null,
          ticker: "RIDE",
          memberCount: 12840,
          creatorHandle: "solrider",
          creatorBadges: [
            { kind: "DELTA" as const, orgSlug: "delta-labs", orgName: "Delta Labs", badgeUrl: null },
          ],
        },
        {
          mint: "SigmaDegen222222222222222222222222222222222",
          name: "Sigma Degens",
          imageUrl: null,
          ticker: "SIGMA",
          memberCount: 3120,
          creatorHandle: "degenqueen",
          creatorBadges: [
            { kind: "FOUNDER" as const, orgSlug: "founder", orgName: "Sigma Founder", badgeUrl: null, goldCheck: true },
          ],
        },
        {
          mint: "MatrixGreen3333333333333333333333333333333",
          name: "Matrix Green",
          imageUrl: null,
          ticker: "MATRX",
          memberCount: 874,
          creatorHandle: "neo_trades",
        },
      ]
    : [];

  // Build the tab-specific Prisma where clause. The "posts" tab pins the
  // author's pinned post to the top — fetched in the Promise.all below and
  // dropped from the chronological list in JS to avoid duplication (the
  // list query over-fetches by one row to keep the page size identical).
  let where: any = { authorId: user.id };
  let orderBy: any = { createdAt: "desc" };
  switch (tab) {
    case "replies":
      where = { authorId: user.id, parentPostId: { not: null } };
      break;
    case "media":
      // Round 37: merged Videos + Photos — every post carrying media.
      where = {
        authorId: user.id,
        parentPostId: null,
        type: { in: ["VIDEO", "PHOTO", "MIXED"] },
      };
      break;
    case "posts":
    default:
      // callouts / holdings render non-post bodies below — the post query
      // still runs with the default filter but its rows aren't rendered.
      where = { authorId: user.id, parentPostId: null };
      break;
  }

  // Run the parallel queries we need for the page — every lookup that
  // only depends on `user`/`me`/`tab` (pinned post, mutual count,
  // points, post count) rides the same Promise.all instead of awaiting
  // sequentially.
  const [
    followersCount,
    followingCount,
    viewerFollow,
    postsRows,
    ownerBadges,
    mutualFollowers,
    pinnedRow,
    mutualCount,
    points,
    postCount,
    subscriberCount,
    heartsCount,
  ] = await Promise.all([
    prisma.follow.count({ where: { followingId: user.id } }),
    prisma.follow.count({ where: { followerId: user.id } }),
    me && !isOwner
      ? prisma.follow.findUnique({
          where: {
            followerId_followingId: { followerId: me.id, followingId: user.id },
          },
        })
      : Promise.resolve(null),
    prisma.post.findMany({
      where,
      orderBy,
      // +1 row of headroom so the pinned post (rendered separately on
      // the Posts tab) can be dropped in JS without shrinking the page.
      take: POSTS_PAGE_SIZE + 1,
      include: {
        author: {
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        },
        media: { orderBy: { position: "asc" } },
        bookmarks: me ? { where: { userId: me.id }, take: 1 } : false,
        likes: me ? { where: { userId: me.id }, take: 1 } : false,
        reposts: me ? { where: { userId: me.id }, take: 1 } : false,
        _count: {
          select: {
            likes: true,
            bookmarks: true,
            reposts: true,
            replies: true,
          },
        },
      },
    }),
    getBadgesForUser(user.id),
    // Mutual followers — users who follow target AND viewer also follows
    me && !isOwner
      ? prisma.user.findMany({
          where: {
            // Following the profile owner
            following: { some: { followingId: user.id } },
            // Followed by the viewer
            followers: { some: { followerId: me.id } },
          },
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
          take: 10,
        })
      : Promise.resolve([]),
    // Pinned post lookup — only relevant for the Posts tab.
    tab === "posts"
      ? prisma.post.findFirst({
          where: {
            authorId: user.id,
            parentPostId: null,
            pinnedAt: { not: null },
          },
          orderBy: { pinnedAt: "desc" },
          include: {
            author: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
              },
            },
            media: { orderBy: { position: "asc" } },
            bookmarks: me ? { where: { userId: me.id }, take: 1 } : false,
            likes: me ? { where: { userId: me.id }, take: 1 } : false,
            reposts: me ? { where: { userId: me.id }, take: 1 } : false,
            _count: {
              select: {
                likes: true,
                bookmarks: true,
                reposts: true,
                replies: true,
              },
            },
          },
        })
      : Promise.resolve(null),
    // Mutual followers count (separate to avoid re-fetching)
    me && !isOwner
      ? prisma.user.count({
          where: {
            following: { some: { followingId: user.id } },
            followers: { some: { followerId: me.id } },
          },
        })
      : Promise.resolve(0),
    // Engagement points — driving the small glowing green badge over Referrals.
    computePointsForUser(user.id),
    // Counts shown in the metric row reflect total non-reply posts.
    prisma.post.count({
      where: { authorId: user.id, parentPostId: null },
    }),
    // Subscribers tile — ACTIVE creator subscriptions only, so a lapsed
    // subscriber stops being counted. Rides the @@index([creatorId, status]).
    prisma.creatorSubscription.count({
      where: { creatorId: user.id, status: "ACTIVE" },
    }),
    // Hearts counter — every reaction this account's posts have received.
    // Like rows are one-per-(user, post) and any emoji counts as one heart,
    // which matches how the points engine already treats them.
    prisma.like.count({ where: { post: { authorId: user.id } } }),
  ]);

  // Round 37 (item 3): the Call Outs tab reads the user's REAL callout
  // record (the Callout model the 📣 flow writes), newest first.
  const calloutRows =
    tab === "callouts"
      ? await prisma.callout.findMany({
          where: { userId: user.id },
          orderBy: { createdAt: "desc" },
          take: 30,
        })
      : [];

  // Drop the pinned post from the chronological list (it renders
  // separately at the top) and trim back down to the page size.
  const chronologicalRows = (
    pinnedRow ? postsRows.filter((p) => p.id !== pinnedRow.id) : postsRows
  ).slice(0, POSTS_PAGE_SIZE);

  // One shapePosts pass covers the pinned post + the timeline, so the
  // batched stream/badge/reaction lookups inside run once, not twice.
  const shapedAll = await shapePosts(
    pinnedRow ? [pinnedRow, ...chronologicalRows] : chronologicalRows,
    me
  );
  const shapedPinned = pinnedRow ? shapedAll[0] ?? null : null;
  const posts = pinnedRow ? shapedAll.slice(1) : shapedAll;

  return (
    // Round 33 (item 1): FIXED PANES — this root joins AppShell's
    // desktop height chain; the carousel below pins directly under the
    // fixed shell bar and everything after it (banner, identity, tabs,
    // posts) scrolls in its own internal region. Mobile keeps the
    // flowing page (all lg:-scoped).
    <div className="-mx-4 lg:flex lg:flex-1 lg:min-h-0 lg:flex-col">
      {/* Round 32 (items 3-4, amended): the Trending ⇄ Dex Boost carousel
          LEADS the page — directly under the fixed shell header, exactly
          like For You — wrapped in FullMainBleed so it runs flush to the
          main column's edges. Round 33: hoisted out of ProfileHeader's
          railSlot so it stays PINNED while the header scrolls. */}
      <div className="lg:shrink-0">
        <FullMainBleed>
          <PageRailAlternator />
        </FullMainBleed>
      </div>

      <div
        data-testid="profile-scroll-region"
        className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto no-scrollbar"
        style={{ scrollbarWidth: "none" }}
      >
      <ProfileHeader
        user={{
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          bio: user.bio,
          websiteUrl: (user as any).websiteUrl ?? null,
          avatarUrl: user.avatarUrl,
          bannerUrl: user.bannerUrl,
          walletAddress: user.walletAddress,
          bitcoinAddress: user.bitcoinAddress,
          ethereumAddress: user.ethereumAddress,
          dogecoinAddress: (user as any).dogecoinAddress ?? null,
          createdAt: user.createdAt.toISOString(),
          referralCount: user._count.referrals,
          streamCount: user._count.ownedStreams,
          postCount,
          subscriberCount,
          heartsCount,
          badges: ownerBadges,
          followersCount,
          followingCount,
          viewerFollows: !!viewerFollow,
          notifyOn: viewerFollow?.notifyOn ?? "NONE",
          mutualFollowers,
          mutualCount,
          points,
          communities: promotedCommunities,
        }}
        isOwner={isOwner}
      />

      <div
        id="posts"
        // `overflow-x-hidden` clips any descendant that tries to grow
        // past the column on narrow mobile viewports (e.g. embedded
        // LiveSpaceCardOverlay's `aspect-[16/9] + min-h-[240px]`
        // combo computing an intrinsic width from its height in some
        // browsers). The header above adds back its own padding, so
        // it doesn't need this guard.
        className="border-t border-ink-600 mt-4 scroll-mt-16 overflow-x-hidden"
      >
        <ProfileTabs username={user.username} active={tab} />
        {/* Round 37 (item 3): non-post tab bodies — the user's REAL
            callout record, and the (demo-labeled, portfolio-parity)
            holdings list. */}
        {tab === "callouts" && (
          <ProfileCalloutsList
            rows={calloutRows.map((c) => ({
              id: c.id,
              subjectName: c.subjectName ?? c.subjectId.slice(0, 10),
              subjectKind: c.subjectKind as "TOKEN" | "MARKET",
              calledAtMarketCapUsd: c.calledAtMarketCapUsd,
              lastMultipleAwarded: c.lastMultipleAwarded,
              status: c.status,
              createdAt: c.createdAt.toISOString(),
            }))}
          />
        )}
        {tab === "holdings" && <ProfileHoldings />}
        {/* Pinned post — only on the Posts tab, only when one exists. */}
        {tab === "posts" && shapedPinned && (
          <PostCard
            key={`pinned-${shapedPinned.id}`}
            post={toPostCardData(shapedPinned)}
            viewerUserId={me?.id}
            pinnedHeader
          />
        )}
        {(() => {
          // DEMO_MODE-ONLY: prepend mock ENDED + recorded space posts
          // on the profile's main "posts" tab so design review can
          // exercise the green "Clip" button on ended cards.
          // Removed in production once real recordings populate
          // the DB. See src/lib/fake-ended-spaces.ts.
          const mockEndedPosts =
            tab === "posts" && DEMO_MODE
              ? buildFakeEndedPosts({
                  id: user.id,
                  username: user.username,
                  displayName: user.displayName,
                  avatarUrl: user.avatarUrl,
                })
              : [];
          // Round 37: callouts/holdings render their own bodies above —
          // the post list only serves the post-backed tabs.
          if (tab === "callouts" || tab === "holdings") return null;
          const renderable = [...mockEndedPosts, ...posts.map(toPostCardData)];
          if (renderable.length === 0 && !shapedPinned) {
            return (
              <div className="px-6 py-16 text-center text-ink-400">
                {tab === "posts" && "No posts yet."}
                {tab === "replies" && "No replies yet."}
                {tab === "media" && "No photos or videos yet."}
              </div>
            );
          }
          return renderable.map((p) => (
            <PostCard key={p.id} post={p} viewerUserId={me?.id} />
          ));
        })()}
      </div>
      </div>
    </div>
  );
}
