import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { feedPostInclude, shapePosts, type ShapedPost } from "@/lib/posts";
import {
  PostCard,
  type LinkedStream,
  type PostCardData,
} from "@/components/post/PostCard";

export const dynamic = "force-dynamic";

// ShapedPost types stream.status as plain string (Prisma serialization);
// PostCard's LinkedStream needs the literal union. Narrow at the boundary
// — same adapter the profile page uses.
function toPostCardData(p: ShapedPost): PostCardData {
  return {
    ...p,
    stream: p.stream
      ? { ...p.stream, status: p.stream.status as LinkedStream["status"] }
      : null,
    quotedPost: p.quotedPost ? toPostCardData(p.quotedPost) : null,
  };
}

export default async function BookmarksPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const bookmarks = await prisma.bookmark.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { post: { include: feedPostInclude(user.id) } },
  });

  // shapePosts is the canonical serializer — real engagement counts,
  // viewer state (liked/bookmarked/reposted), badges, quoted embeds,
  // AND the subscriber-only redaction (a lapsed subscriber's saved
  // posts re-lock). The bespoke shape this page used to build zeroed
  // every count and lost the viewer's liked state.
  const shaped = await shapePosts(
    bookmarks.map((b) => b.post),
    user
  );
  const posts: PostCardData[] = shaped.map(toPostCardData);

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
