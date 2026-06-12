// For-You feed: infinite-scroll post feed. Live spaces are surfaced via
// the Live tab inside FeedTabs (and embedded in posts that share a
// stream) — no separate strip at the top, since that was duplicating
// the same cards visible inside the Live tab grid.
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { FeedTabs } from "@/components/feed/FeedTabs";
import { PostCardData } from "@/components/post/PostCard";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

export default async function FeedPage() {
  const me = await getCurrentUser();

  const posts = await prisma.post.findMany({
    where: { parentPostId: null },
    orderBy: { createdAt: "desc" },
    take: PAGE_SIZE,
    include: {
      author: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      media: { orderBy: { position: "asc" } },
      bookmarks: me ? { where: { userId: me.id }, take: 1 } : false,
    },
  });

  // Fetch linked streams for any posts that share a live space
  const streamIds = posts
    .map((p) => p.streamId)
    .filter((s): s is string => !!s);
  const linkedStreams = streamIds.length
    ? await prisma.stream.findMany({
        where: { id: { in: streamIds } },
        include: {
          hosts: {
            include: {
              user: {
                select: {
                  id: true,
                  username: true,
                  displayName: true,
                  avatarUrl: true,
                },
              },
            },
          },
        },
      })
    : [];
  const streamById = new Map(linkedStreams.map((s) => [s.id, s]));

  const badgeMap = await getBadgesForUsers(posts.map((p) => p.authorId));

  const initialPosts: PostCardData[] = posts.map((p) => {
    const linked = p.streamId ? streamById.get(p.streamId) : null;
    return {
      id: p.id,
      body: p.body,
      type: p.type,
      createdAt: p.createdAt.toISOString(),
      bookmarked: me ? p.bookmarks.length > 0 : false,
      author: { ...p.author, badges: badgeMap.get(p.authorId) ?? [] },
      media: p.media.map((m) => ({
        id: m.id,
        url: m.url,
        thumbnailUrl: m.thumbnailUrl,
        kind: m.kind,
        width: m.width,
        height: m.height,
      })),
      stream: linked
        ? {
            id: linked.id,
            title: linked.title,
            backgroundUrl: linked.backgroundUrl,
            status: linked.status,
            recordingUrl: linked.recordingUrl,
            recordingEnabled: linked.recordingEnabled,
            hosts: linked.hosts.map((h) => h.user),
          }
        : null,
    };
  });

  return (
    <div>
      <FeedTabs initialForYou={initialPosts} viewerUserId={me?.id} />
    </div>
  );
}
