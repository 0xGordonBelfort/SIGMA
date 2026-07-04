// Individual DM thread
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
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

  // Mark the thread read + clear its DM bell notifications.
  await Promise.all([
    prisma.conversationParticipant.update({
      where: { conversationId_userId: { conversationId: id, userId: me.id } },
      data: { lastReadAt: new Date() },
    }),
    prisma.notification.updateMany({
      where: {
        recipientId: me.id,
        conversationId: id,
        type: "MESSAGE",
        read: false,
      },
      data: { read: true },
    }),
  ]);

  const others = conv.participants
    .filter((p) => p.userId !== me.id)
    .map((p) => p.user);
  const badgeMap = await getBadgesForUsers(others.map((o) => o.id));
  const othersWithBadges = others.map((o) => ({
    ...o,
    badges: badgeMap.get(o.id) ?? [],
  }));

  // The 3-column shell (messages/layout.tsx) already provides the column box +
  // height, so the thread just fills it.
  return (
    <div className="h-full">
      <ConversationThread
        conversationId={id}
        currentUserId={me.id}
        initialOther={conv.isGroup ? null : othersWithBadges[0] ?? null}
        isGroup={conv.isGroup}
        title={conv.title}
        others={othersWithBadges}
      />
    </div>
  );
}
