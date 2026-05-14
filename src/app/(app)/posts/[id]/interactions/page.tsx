// Lists everyone who liked / reposted / replied to a post. Author only.
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Heart, Repeat2, MessageCircle } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { Avatar } from "@/components/ui/Avatar";

export const dynamic = "force-dynamic";

export default async function InteractionsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const me = await requireUser();
  const { id } = await params;

  const post = await prisma.post.findUnique({ where: { id } });
  if (!post) notFound();
  if (post.authorId !== me.id) notFound();

  const [likes, reposts, replies] = await Promise.all([
    prisma.like.findMany({
      where: { postId: id },
      orderBy: { createdAt: "desc" },
      take: 200,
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
    }),
    prisma.repost.findMany({
      where: { postId: id },
      orderBy: { createdAt: "desc" },
      take: 200,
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
    }),
    prisma.post.findMany({
      where: { parentPostId: id },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        author: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
      },
    }),
  ]);

  return (
    <div className="space-y-6">
      <Link
        href={`/posts/${id}`}
        className="inline-flex items-center gap-1 text-sm text-ink-300 hover:text-white"
      >
        <ArrowLeft size={14} /> Back to post
      </Link>
      <h1 className="text-2xl font-extrabold tracking-tight">
        Post interactions
      </h1>

      <Section
        icon={<Heart size={14} className="text-red-400" />}
        title="Likes"
        count={likes.length}
        users={likes.map((l) => l.user)}
        emptyText="No likes yet."
      />
      <Section
        icon={<Repeat2 size={14} className="text-green-400" />}
        title="Reposts"
        count={reposts.length}
        users={reposts.map((r) => r.user)}
        emptyText="No reposts yet."
      />
      <Section
        icon={<MessageCircle size={14} className="text-blue-400" />}
        title="Comments"
        count={replies.length}
        users={replies.map((r) => r.author)}
        emptyText="No comments yet."
      />
    </div>
  );
}

function Section({
  icon,
  title,
  count,
  users,
  emptyText,
}: {
  icon: React.ReactNode;
  title: string;
  count: number;
  users: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  }[];
  emptyText: string;
}) {
  return (
    <section>
      <h2 className="text-sm font-bold uppercase tracking-wider text-ink-300 mb-3 flex items-center gap-2">
        {icon} {title}{" "}
        <span className="text-ink-500 tabular-nums font-bold">
          {count.toLocaleString()}
        </span>
      </h2>
      {users.length === 0 ? (
        <div className="rounded-2xl border border-ink-600 px-4 py-6 text-center text-ink-400 text-sm">
          {emptyText}
        </div>
      ) : (
        <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700">
          {users.map((u) => (
            <Link
              key={u.id}
              href={`/profile/${u.username}`}
              className="flex items-center gap-3 px-3 py-2.5 hover:bg-ink-800/60 transition"
            >
              <Avatar
                src={u.avatarUrl}
                alt={u.username}
                size={36}
                className="!rounded-xl"
              />
              <div className="min-w-0">
                <div className="font-bold truncate">
                  {u.displayName ?? u.username}
                </div>
                <div className="text-xs text-ink-400 truncate">
                  @{u.username}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
