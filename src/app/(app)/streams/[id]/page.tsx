import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { StreamRoom } from "@/components/stream/StreamRoom";
import { LiveStreamShell } from "@/components/stream/LiveStreamShell";
// SuperChatFab import removed — the in-room ActionBar's centered Σ
// is now the canonical Super Chat trigger inside live rooms.
import { parsePinnedState } from "@/lib/pinned-state";

export const dynamic = "force-dynamic";

export default async function StreamPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [user, stream] = await Promise.all([
    getCurrentUser(),
    prisma.stream.findUnique({
      where: { id },
      include: {
        hosts: { include: { user: true } },
        creator: true,
        coHostInvites: {
          where: { status: "PENDING" },
          include: {
            invitedUser: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
              },
            },
          },
        },
        speakRequests: {
          where: { status: "PENDING" },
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
          orderBy: { createdAt: "desc" },
        },
      },
    }),
  ]);

  if (!stream || !user) notFound();

  const isHost =
    stream.creatorId === user.id ||
    stream.hosts.some((h) => h.userId === user.id);

  // Resolve every host's badges (founder gold check + paid org badge) so
  // the Podcast-view tile can render them next to the @handle.
  const hostBadgeMap = await getBadgesForUsers(
    stream.hosts.map((h) => h.user.id)
  );

  const initialHosts = stream.hosts.map((h) => ({
    userId: h.user.id,
    username: h.user.username,
    displayName: h.user.displayName,
    avatarUrl: h.user.avatarUrl,
    isCreator: h.user.id === stream.creatorId,
    badges: hostBadgeMap.get(h.user.id) ?? [],
  }));

  const initialPendingInvites = stream.coHostInvites.map((i) => ({
    id: i.id,
    userId: i.invitedUser.id,
    username: i.invitedUser.username,
    displayName: i.invitedUser.displayName,
    avatarUrl: i.invitedUser.avatarUrl,
  }));

  const initialSpeakRequests = stream.speakRequests.map((r) => ({
    id: r.id,
    kind: r.kind as "HAND" | "SPEAK",
    user: r.user,
    isMine: r.userId === user.id,
  }));

  // Initial total heart count for this stream — sum across every viewer's
  // aggregate row. Hydrates the counter so the page doesn't briefly show
  // 0 hearts before the first realtime update arrives.
  const heartAgg = await prisma.streamHeart.aggregate({
    where: { streamId: stream.id },
    _sum: { count: true },
  });
  const initialHeartTotal = heartAgg._sum.count ?? 0;

  // Late-joiner sync — decode the persisted layout snapshot so the
  // pinned-ticker bar / overlay / TRADE-mode token render correctly
  // on first paint, even if the host pinned them long before this
  // viewer joined. Realtime updates after this still flow through
  // the existing Supabase broadcast on `stream:{id}:layout`.
  // `parsePinnedState` returns a fully-populated empty shape when
  // the column is null, so callers don't need to special-case it.
  const initialPinnedState = parsePinnedState(
    (stream as any).pinnedState ?? null
  );

  return (
    // ── /streams/[id] container ──────────────────────────────────
    // The phone-frame modal chrome (mobile full-bleed / desktop
    // centered 520×min(960px,96vh) frame, dark blurred backdrop,
    // containing-block trick, close-X) lives in `<LiveStreamShell>`
    // — a CLIENT component that owns the `frameRef` and threads it
    // through `<PortalRootProvider>` so MobileLiveLayout's chat
    // drawer + other portaled overlays mount INSIDE the frame on
    // desktop instead of escaping to `document.body` (the previous
    // "chat is full-width" bug).
    //
    // This page stays a server component for the DB / auth /
    // badge / pinned-state lookups; LiveStreamShell wraps the
    // <StreamRoom> client subtree.
    <LiveStreamShell>
      <StreamRoom
        streamId={stream.id}
        roomName={stream.roomName}
        title={stream.title}
        backgroundUrl={stream.backgroundUrl}
        isHost={isHost}
        isCreator={stream.creatorId === user.id}
        initialHosts={initialHosts}
        initialPendingInvites={initialPendingInvites}
        initialSpeakRequests={initialSpeakRequests}
        currentUser={{
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
        }}
        hostReferralCode={stream.creator.referralCode}
        hostWalletAddress={stream.creator.walletAddress}
        hostEthereumAddress={stream.creator.ethereumAddress}
        hostUsername={stream.creator.username}
        charityWalletAddress={(stream as any).charityWalletAddress ?? null}
        hostIsVerified={
          // Founder + any host with at least one badge get the gold check.
          (hostBadgeMap.get(stream.creator.id)?.length ?? 0) > 0
        }
        hostBadges={hostBadgeMap.get(stream.creator.id) ?? []}
        initialHeartTotal={initialHeartTotal}
        initialPinnedState={initialPinnedState}
        // Max AI Co-Pilot — read directly off the stream row. `(stream
        // as any)` keeps the prop wiring working even before `prisma
        // generate` repopulates the client types in dev; the field is
        // a real column once the migration runs. Defaults are safe
        // (off / null) for any space created before this feature.
        coPilotEnabled={(stream as any).coPilotEnabled ?? false}
        coPilotContext={(stream as any).coPilotContext ?? null}
      />
      {/* SuperChatFab removed — the canonical Super Chat trigger
          inside a live room is the centered Σ button in
          MobileLiveLayout's in-room ActionBar (see ActionBar's
          `onClick={onOpenSuperChat}` button). The standalone FAB
          used to be a desktop-only floating action button rendered
          alongside it, which produced two visible Σ buttons on
          desktop. If we ever want a quick-access desktop Σ outside
          the ActionBar again, the SuperChatFab component still
          exists at src/components/stream/SuperChatFab.tsx. */}
    </LiveStreamShell>
  );
}
