import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { resolvePostGates } from "@/lib/creatorSubs";
import { PostCard, PostCardData } from "@/components/post/PostCard";

export const dynamic = "force-dynamic";

export default async function BookmarksPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const bookmarks = await prisma.bookmark.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      post: {
        include: {
          author: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
          media: { orderBy: { position: "asc" } },
        },
      },
    },
  });

  const badgeMap = await getBadgesForUsers(bookmarks.map((b) => b.post.author.id));

  // Subscriber-only redaction (P4 security sweep) — this server page
  // shapes rows OUTSIDE shapePosts and was leaking gated bodies/media;
  // a lapsed subscriber's bookmarks must re-lock here exactly like the
  // /api/bookmarks route.
  const { gatedIds, locked } = await resolvePostGates({
    viewerId: user.id,
    posts: bookmarks.map((b) => ({ id: b.post.id, authorId: b.post.authorId })),
  });

  const posts: PostCardData[] = bookmarks.map((b) => {
    const gate = locked.get(b.post.id);
    return {
      id: b.post.id,
      body: gate ? null : b.post.body,
      type: b.post.type,
      createdAt: b.post.createdAt.toISOString(),
      bookmarked: true,
      author: { ...b.post.author, badges: badgeMap.get(b.post.author.id) ?? [] },
      audience: gatedIds.has(b.post.id) ? "SUBSCRIBERS" : "PUBLIC",
      gated: !!gate,
      gate: gate
        ? {
            priceUsd:
              gate.priceUsdCents != null ? gate.priceUsdCents / 100 : null,
          }
        : null,
      media: b.post.media.map((m) =>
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
      <h1 className="text-2xl font-bold mb-4">Bookmarks</h1>
      {posts.length === 0 ? (
        <div className="px-6 py-16 text-center text-ink-400">
          You haven't bookmarked any posts yet.
        </div>
      ) : (
        <div className="-mx-4">
          {posts.map((p) => (
            <PostCard key={p.id} post={p} viewerUserId={user.id} />
          ))}
        </div>
      )}
    </div>
  );
}
