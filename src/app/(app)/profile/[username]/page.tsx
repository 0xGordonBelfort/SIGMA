import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUser } from "@/lib/badges";
import { shapePosts } from "@/lib/posts";
import { computePointsForUser } from "@/lib/points";
import { ProfileHeader } from "./ProfileHeader";
import { ProfileTabs, type ProfileTab } from "./ProfileTabs";
import { PostCard } from "@/components/post/PostCard";
// DEV-ONLY: shared placeholder data for ENDED + recorded spaces.
// See src/lib/fake-ended-spaces.ts — remove the import + the
// `mockEndedPosts` block in the render before shipping.
import { buildFakeEndedPosts } from "@/lib/fake-ended-spaces";

export const dynamic = "force-dynamic";

const VALID_TABS: ProfileTab[] = [
  "posts",
  "replies",
  "highlights",
  "videos",
  "photos",
];

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { username } = await params;
  const sp = await searchParams;
  const rawTab = (sp?.tab ?? "posts").toLowerCase() as ProfileTab;
  const tab: ProfileTab = VALID_TABS.includes(rawTab) ? rawTab : "posts";

  const [me, user] = await Promise.all([
    getCurrentUser(),
    prisma.user.findUnique({
      where: { username },
      include: {
        ownedStreams: { orderBy: { createdAt: "desc" }, take: 5 },
        referrals: { include: { referred: true } },
      },
    }),
  ]);
  if (!user) notFound();

  const isOwner = me?.id === user.id;

  // Build the tab-specific Prisma where clause. The "posts" tab pins the
  // author's pinned post to the top — fetched separately below — and excludes
  // it from the chronological list to avoid duplication.
  let where: any = { authorId: user.id };
  let orderBy: any = { createdAt: "desc" };
  switch (tab) {
    case "replies":
      where = { authorId: user.id, parentPostId: { not: null } };
      break;
    case "highlights":
      // Real highlight filter — author has explicitly added these via the
      // 3-dot menu. Most recently highlighted appears first.
      where = {
        authorId: user.id,
        parentPostId: null,
        highlightedAt: { not: null },
      };
      orderBy = { highlightedAt: "desc" };
      break;
    case "videos":
      where = {
        authorId: user.id,
        parentPostId: null,
        type: { in: ["VIDEO", "MIXED"] },
      };
      break;
    case "photos":
      where = {
        authorId: user.id,
        parentPostId: null,
        type: { in: ["PHOTO", "MIXED"] },
      };
      break;
    case "posts":
    default:
      where = { authorId: user.id, parentPostId: null };
      break;
  }

  // Pinned post lookup — only relevant for the Posts tab.
  const pinnedRow =
    tab === "posts"
      ? await prisma.post.findFirst({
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
      : null;
  if (pinnedRow && tab === "posts") {
    where = { ...where, NOT: { id: pinnedRow.id } };
  }

  // Run the parallel queries we need for the page
  const [
    followersCount,
    followingCount,
    viewerFollow,
    postsRows,
    ownerBadges,
    mutualFollowers,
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
      take: 30,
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
  ]);

  const posts = await shapePosts(postsRows, me);

  // Mutual followers count (separate to avoid re-fetching)
  const mutualCount =
    me && !isOwner
      ? await prisma.user.count({
          where: {
            following: { some: { followingId: user.id } },
            followers: { some: { followerId: me.id } },
          },
        })
      : 0;

  // Engagement points — driving the small glowing green badge over Referrals.
  const points = await computePointsForUser(user.id);

  // Shape the pinned post (if any) the same way the rest of the timeline is.
  const shapedPinned = pinnedRow
    ? (await shapePosts([pinnedRow], me))[0]
    : null;

  return (
    <div className="-mx-4">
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
          referralCount: user.referrals.length,
          streamCount: user.ownedStreams.length,
          // Counts shown in the metric row reflect total non-reply posts
          postCount: await prisma.post.count({
            where: { authorId: user.id, parentPostId: null },
          }),
          badges: ownerBadges,
          followersCount,
          followingCount,
          viewerFollows: !!viewerFollow,
          notifyOn: viewerFollow?.notifyOn ?? "NONE",
          mutualFollowers,
          mutualCount,
          points,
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
        {/* Pinned post — only on the Posts tab, only when one exists. */}
        {tab === "posts" && shapedPinned && (
          <PostCard
            key={`pinned-${shapedPinned.id}`}
            post={shapedPinned}
            viewerUserId={me?.id}
            pinnedHeader
          />
        )}
        {(() => {
          // DEV-ONLY: prepend mock ENDED + recorded space posts on
          // the profile's main "posts" tab so design review can
          // exercise the green "Clip" button on ended cards.
          // Removed in production once real recordings populate
          // the DB. See src/lib/fake-ended-spaces.ts.
          const mockEndedPosts =
            tab === "posts"
              ? buildFakeEndedPosts({
                  id: user.id,
                  username: user.username,
                  displayName: user.displayName,
                  avatarUrl: user.avatarUrl,
                })
              : [];
          const renderable = [...mockEndedPosts, ...posts];
          if (renderable.length === 0 && !shapedPinned) {
            return (
              <div className="px-6 py-16 text-center text-ink-400">
                {tab === "posts" && "No posts yet."}
                {tab === "replies" && "No replies yet."}
                {tab === "highlights" &&
                  "No highlights yet — pick standout posts via the 3-dot menu."}
                {tab === "videos" && "No videos yet."}
                {tab === "photos" && "No photos yet."}
              </div>
            );
          }
          return renderable.map((p) => (
            <PostCard key={p.id} post={p} viewerUserId={me?.id} />
          ));
        })()}
      </div>
    </div>
  );
}
