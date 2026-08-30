// Analytics view — likes, reposts, comments, bookmarks for a single post.
// Open to anyone who may READ the post, with a deeper breakdown surfaced to
// the author.
//
// ⚠️ "Open to anyone" used to be literal, and that made this the one by-id
// surface the protected-account gate never reached: /posts/[id] and
// GET /api/posts/[id] both 404 a stranger via viewerMaySeePostsOf, while this
// page served the same post's author, its exact timestamp and its four
// engagement counts to any signed-in user who had the id. Body and media were
// never here, so it was metadata rather than content — but it is the same rule,
// missed on the ninth surface.
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Heart, Repeat2, MessageCircle, Bookmark } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { viewerMaySeePostsOf } from "@/lib/posts";
import { Card } from "@/components/ui/Card";

export const dynamic = "force-dynamic";

export default async function PostAnalyticsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const me = await getCurrentUser();
  const post = await prisma.post.findUnique({
    where: { id },
    include: {
      author: {
        select: { id: true, username: true, displayName: true },
      },
      _count: {
        select: {
          likes: true,
          reposts: true,
          replies: true,
          bookmarks: true,
        },
      },
    },
  });
  if (!post) notFound();
  // Same answer, and the same 404 shape, as the permalink and the by-id route.
  if (!(await viewerMaySeePostsOf(post.authorId, me?.id ?? null))) {
    notFound();
  }

  const isAuthor = me?.id === post.authorId;

  return (
    <div className="space-y-6">
      <Link
        href={`/posts/${post.id}`}
        className="inline-flex items-center gap-1 text-sm text-ink-300 hover:text-white"
      >
        <ArrowLeft size={14} /> Back to post
      </Link>
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">
          Post analytics
        </h1>
        <p className="text-sm text-ink-400 mt-1">
          By {post.author.displayName ?? post.author.username} ·{" "}
          {new Date(post.createdAt).toLocaleString()}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StatTile
          label="Likes"
          value={post._count.likes}
          icon={<Heart size={16} className="text-red-400" />}
        />
        <StatTile
          label="Reposts"
          value={post._count.reposts}
          icon={<Repeat2 size={16} className="text-green-400" />}
        />
        <StatTile
          label="Comments"
          value={post._count.replies}
          icon={<MessageCircle size={16} className="text-blue-400" />}
        />
        <StatTile
          label="Bookmarks"
          value={post._count.bookmarks}
          icon={<Bookmark size={16} className="text-white" />}
        />
      </div>

      {isAuthor && (
        <Card className="p-5 border border-ink-600">
          <div className="text-sm text-ink-300">
            Want a name-by-name breakdown of who engaged?
          </div>
          <Link
            href={`/posts/${post.id}/interactions`}
            className="inline-block mt-3 h-9 px-4 rounded-full bg-white text-black font-bold text-sm hover:bg-ink-200 transition"
          >
            View interactions
          </Link>
        </Card>
      )}
    </div>
  );
}

function StatTile({
  label,
  value,
  icon,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-ink-600 p-4">
      <div className="flex items-center gap-2 text-ink-400 text-xs uppercase tracking-wider font-bold">
        {icon} {label}
      </div>
      <div className="mt-2 text-3xl font-extrabold tabular-nums">
        {value.toLocaleString()}
      </div>
    </div>
  );
}
