// Individual DM thread
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { getDemoMode } from "@/lib/demoModeServer";
import {
  demoConversationById,
  isDemoConversationId,
} from "@/lib/demoMessages";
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

  // Fixture threads for the viewer's demo switch (src/lib/demoMessages.ts).
  // These ids have no Conversation row — the database is frozen — so the
  // Prisma lookup below would notFound() them and the inbox's own rows would
  // 404 mid-demo. `isDemoConversationId` is false with the switch off, so
  // this block is dead then and every id takes the real path.
  const demo = await getDemoMode();
  const demoConv = isDemoConversationId(id, demo)
    ? demoConversationById(id, demo)
    : null;
  if (demoConv) {
    return (
      <div className="h-full">
        <ConversationThread
          conversationId={demoConv.id}
          currentUserId={me.id}
          initialOther={demoConv.isGroup ? null : demoConv.others[0] ?? null}
          isGroup={demoConv.isGroup}
          title={demoConv.title}
          others={demoConv.others}
        />
      </div>
    );
  }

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
