// Video tab — only VIDEO and MIXED posts
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { resolvePostGates } from "@/lib/creatorSubs";
import { PostCard, PostCardData } from "@/components/post/PostCard";
import { blockedAuthorIdsFor, visibleAuthorWhere } from "@/lib/posts";

export const dynamic = "force-dynamic";

export default async function VideoPage() {
  const me = await getCurrentUser();
  // The same two rules every feed read applies (GET /api/posts): a protected
  // account's posts reach only itself and its followers, and nothing crosses
  // a Block in either direction. This page queried posts directly and
  // skipped both, so private accounts' and blocked users' videos were listed
  // to anyone who opened /video.
  const [followingIds, blockedIds] = me
    ? await Promise.all([
        prisma.follow
          .findMany({
            where: { followerId: me.id },
            select: { followingId: true },
          })
          .then((rows) => rows.map((r) => r.followingId)),
        blockedAuthorIdsFor(me.id),
      ])
    : [[] as string[], [] as string[]];
  const posts = await prisma.post.findMany({
    where: {
      type: { in: ["VIDEO", "MIXED"] },
      AND: [
        visibleAuthorWhere(me?.id ?? null, followingIds),
        ...(blockedIds.length > 0
          ? [{ authorId: { notIn: blockedIds } }]
          : []),
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      author: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      media: { orderBy: { position: "asc" } },
      bookmarks: me ? { where: { userId: me.id }, take: 1 } : false,
      // Engagement was never queried here, so every card on /video rendered
      // 0 likes / 0 replies / 0 reposts / 0 bookmarks and showed the viewer
      // as not having liked — even on posts they had liked, with real counts
      // visible on the same post elsewhere in the app. Tapping like then
      // "un-liked" it from a false zero baseline.
      _count: { select: { likes: true, replies: true, bookmarks: true, reposts: true } },
      likes: me ? { where: { userId: me.id }, take: 1 } : false,
      reposts: me ? { where: { userId: me.id }, take: 1 } : false,
    },
  });

  const badgeMap = await getBadgesForUsers(posts.map((p) => p.authorId));

  // Subscriber-only redaction (P4 security sweep) — this page shapes
  // rows OUTSIDE shapePosts and was leaking gated bodies/media urls.
  const { gatedIds, locked } = await resolvePostGates({
    viewerId: me?.id ?? null,
    posts: posts.map((p) => ({ id: p.id, authorId: p.authorId })),
  });

  const shaped: PostCardData[] = posts.map((p) => {
    const gate = locked.get(p.id);
    return {
      id: p.id,
      body: gate ? null : p.body,
      type: p.type,
      createdAt: p.createdAt.toISOString(),
      bookmarked: me ? p.bookmarks.length > 0 : false,
      author: { ...p.author, badges: badgeMap.get(p.authorId) ?? [] },
      audience: gatedIds.has(p.id) ? "SUBSCRIBERS" : "PUBLIC",
      gated: !!gate,
      gate: gate
        ? {
            priceUsd:
              gate.priceUsdCents != null ? gate.priceUsdCents / 100 : null,
          }
        : null,
      counts: {
        likes: p._count.likes,
        comments: p._count.replies,
        bookmarks: p._count.bookmarks,
        reposts: p._count.reposts,
      },
      viewer: {
        liked: me ? p.likes.length > 0 : false,
        bookmarked: me ? p.bookmarks.length > 0 : false,
        reposted: me ? p.reposts.length > 0 : false,
      },
      media: p.media.map((m) =>
        gate
          ? {
              id: m.id,
              url: "",
              thumbnailUrl: null,
              kind: m.kind,
              width: m.width,
              height: m.height,
            }
          : {
              id: m.id,
              url: m.url,
              thumbnailUrl: m.thumbnailUrl,
              kind: m.kind,
              width: m.width,
              height: m.height,
            }
      ),
    };
  });

  return (
    <div>
      <h1 className="text-2xl font-bold mb-4">Video</h1>
      {shaped.length === 0 ? (
        <div className="px-6 py-16 text-center text-ink-400">
          No videos yet. Be the first to post one.
        </div>
      ) : (
        <div className="-mx-4">
          {shaped.map((p) => (
            <PostCard key={p.id} post={p} viewerUserId={me?.id} />
          ))}
        </div>
      )}
    </div>
  );
}
