// Individual DM thread
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUser } from "@/lib/badges";
import { ConversationThread } from "@/components/messages/ConversationThread";

export const dynamic = "force-dynamic";

export default async function ThreadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const me = await getCurrentUser();
  if (!me) redirect("/login");

  const conv = await prisma.conversation.findUnique({
    where: { id },
    include: {
      participants: {
        include: {
          user: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
      },
    },
  });
  if (!conv) notFound();
  if (!conv.participants.some((p) => p.userId === me.id)) notFound();

  // Mark read
  await prisma.conversationParticipant.update({
    where: { conversationId_userId: { conversationId: id, userId: me.id } },
    data: { lastReadAt: new Date() },
  });

  const other =
    conv.participants.find((p) => p.userId !== me.id)?.user ?? null;
  const otherBadges = other ? await getBadgesForUser(other.id) : [];

  // The 3-column shell (messages/layout.tsx) already provides the column box +
  // height, so the thread just fills it.
  return (
    <div className="h-full">
      <ConversationThread
        conversationId={id}
        currentUserId={me.id}
        initialOther={other ? { ...other, badges: otherBadges } : null}
      />
    </div>
  );
}
