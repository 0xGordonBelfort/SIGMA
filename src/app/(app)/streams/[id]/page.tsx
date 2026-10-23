// /streams/[id] — a space's permalink, RESOLVED to what the space is now.
//
// Every URL-built entry point lands here: share links (the v2 room's own Share
// Space included), DMs, bell notifications, studio and profile rows, the
// edit page's Go Live and LIVE-edit redirects, and the provider-less
// fallbacks. This page used to render the OLD standalone room for any status,
// beside AppShell's v2 room under the same LiveKit identity. It now renders
// no room at all:
//
//   demo id    → /streams. Demo rooms exist only inside the app (and only
//                for a viewer whose demo switch is on), and the old loader
//                upserted a LIVE sigma-live-* row on visit with the VIEWER as
//                creator; that loader is no longer reachable from here.
//   missing    → 404.
//   SCHEDULED  → the creator goes to edit (Go live now lives there);
//                everyone else gets the scheduled card with Set Reminder.
//   ENDED      → the replay, when there is a recording this viewer may
//                receive; otherwise the ended card.
//   LIVE       → the v2 room over /streams, with host identity built here
//                from the row (see OpenLiveRoom).
//
// The ?pinToken / ?mode params the old room read are gone with it: nothing
// live produces them, and the v2 room has no equivalent.
//
// Read-only. Nothing on this path writes a row.
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import {
  isGatedRoom,
  resolveEntitledReplays,
} from "@/lib/streams/replayAccess";
import { OpenLiveRoom } from "./OpenLiveRoom";
import { SpaceStatusCard } from "./SpaceStatusCard";

export const dynamic = "force-dynamic";

/** Has this viewer already set a reminder? Best-effort, and defensive against
 *  a Prisma client generated before StreamReminder existed, the same way
 *  /api/streams/live and shapePosts read it. */
async function viewerHasReminder(
  userId: string,
  streamId: string
): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m = (prisma as any).streamReminder;
    if (!m?.findUnique) return false;
    const row = await m.findUnique({
      where: { userId_streamId: { userId, streamId } },
      select: { id: true },
    });
    return row != null;
  } catch {
    return false;
  }
}

export default async function StreamPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (isDemoRoomId(id)) redirect("/streams");

  // The (app) layout already sends a signed-out visitor to login; this is the
  // belt to that brace, and every branch below needs the viewer.
  const me = await getCurrentUser();
  if (!me) notFound();

  const s = await prisma.stream.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      status: true,
      scheduledFor: true,
      recordingUrl: true,
      backgroundUrl: true,
      creatorId: true,
      requestAccessRequired: true,
      subscriberGateEnabled: true,
      tokenGateEnabled: true,
      hosts: { select: { userId: true } },
      creator: {
        select: { username: true, displayName: true, avatarUrl: true },
      },
    },
  });
  if (!s) notFound();

  const host = {
    username: s.creator.username,
    displayName: s.creator.displayName,
    avatarUrl: s.creator.avatarUrl,
  };

  if (s.status === "SCHEDULED") {
    if (s.creatorId === me.id) redirect(`/streams/${id}/edit`);
    return (
      <SpaceStatusCard
        kind="scheduled"
        title={s.title}
        host={host}
        backgroundUrl={s.backgroundUrl}
        streamId={s.id}
        scheduledFor={s.scheduledFor?.toISOString() ?? null}
        initialReminded={await viewerHasReminder(me.id, s.id)}
      />
    );
  }

  if (s.status === "ENDED") {
    // The list surfaces' entitlement rule, for one room: an ungated
    // recording is everyone's; a gated one goes to the creator, hosts and
    // entitled viewers (never a banned one, never across a token gate).
    const playable =
      !isGatedRoom(s) ||
      (await resolveEntitledReplays(me.id, [s])).has(s.id);
    if (s.recordingUrl && playable) {
      return (
        <SpaceStatusCard
          kind="replay"
          title={s.title}
          host={host}
          backgroundUrl={s.backgroundUrl}
          recordingUrl={s.recordingUrl}
        />
      );
    }
    return (
      <SpaceStatusCard
        kind="ended"
        title={s.title}
        host={host}
        backgroundUrl={s.backgroundUrl}
      />
    );
  }

  return (
    <OpenLiveRoom
      id={s.id}
      meta={{
        title: s.title,
        hostUserId: s.creatorId,
        hostUsername: s.creator.username,
        hostName: s.creator.displayName ?? s.creator.username,
        hostAvatarUrl: s.creator.avatarUrl,
        backgroundUrl: s.backgroundUrl,
        viewerIsHost: s.creatorId === me.id,
      }}
    />
  );
}
