import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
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

  const posts: PostCardData[] = bookmarks.map((b) => ({
    id: b.post.id,
    body: b.post.body,
    type: b.post.type,
    createdAt: b.post.createdAt.toISOString(),
    bookmarked: true,
    author: { ...b.post.author, badges: badgeMap.get(b.post.author.id) ?? [] },
    media: b.post.media.map((m) => ({
      id: m.id,
      url: m.url,
      thumbnailUrl: m.thumbnailUrl,
      kind: m.kind,
      width: m.width,
      height: m.height,
    })),
  }));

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
