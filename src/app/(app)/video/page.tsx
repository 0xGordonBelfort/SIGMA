// Video tab — only VIDEO and MIXED posts
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { resolvePostGates } from "@/lib/creatorSubs";
import { PostCard, PostCardData } from "@/components/post/PostCard";

export const dynamic = "force-dynamic";

export default async function VideoPage() {
  const me = await getCurrentUser();
  const posts = await prisma.post.findMany({
    where: { type: { in: ["VIDEO", "MIXED"] } },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      author: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      media: { orderBy: { position: "asc" } },
      bookmarks: me ? { where: { userId: me.id }, take: 1 } : false,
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
