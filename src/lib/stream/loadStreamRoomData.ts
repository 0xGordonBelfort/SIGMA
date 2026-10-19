// RETIRED 2026-10-19 — no importers. It built the prop set the OLD room
// (`<StreamRoom>`) needed, for the `/streams/[id]` page and the in-modal
// `EmbeddedLiveExperience`. /streams/[id] is now a resolver that opens the
// app-wide live room, and EmbeddedLiveExperience is deleted. Kept in the
// tree only until the old-room cleanup; note that under DEMO_MODE it
// UPSERTED a LIVE `sigma-live-*` row with the viewer as creator, which is
// why those ids are classed as demo rooms (src/lib/streams/demoRoomIds.ts).

import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { parsePinnedState } from "@/lib/pinned-state";
import { DEMO_MODE } from "@/lib/demoMode";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import type { FakePumpFunToken } from "@/lib/fake-pumpfun-tokens";
import type { StreamRoomProps } from "@/components/stream/StreamRoom";

// Find the launch a synthesized live id belongs to. Matches the
// canonical `activeStreamId` (e.g. "sigma-live-goat") OR a derived
// `sigma-live-<mint>` id — the latter lets the modal open a live
// room for any token, even ones without a pre-assigned stream id.
function findBridgeLaunch(id: string) {
  return FAKE_SIGMA_LAUNCHES.find(
    (l) => l.activeStreamId === id || `sigma-live-${l.mint}` === id
  );
}

// Auto-seed a Stream row for known per-token live ids on every load
// so the room lands on a real row (and the LiveKit token endpoint
// finds it) instead of a 404.
//
// SECURITY — creatorId is a privilege grant, not a display field:
// the row's creator can end the space and gets host publish rights.
// Casting the CURRENT VIEWER as creator (the original dev shortcut)
// means the first wallet to open a token's live room hijacks it. So
// in REAL production (demo off) we resolve the TokenLaunch's REAL
// createdById for the seed, and when the launch has no registered
// creator we skip the seed entirely — the loader then returns null
// exactly as it does for any missing stream row, so no viewer is
// ever credited. The viewer-as-creator shortcut survives ONLY
// outside production, under an explicit SIGMA_DEV_BRIDGE_ROOMS=1
// override, OR when demo mode is on — because dev DBs (and demo
// deployments) usually lack real TokenLaunch rows to resolve
// against. Demo builds run NODE_ENV=production but key off
// NEXT_PUBLIC_DEMO_MODE, and bridge/fixture rooms are inherently
// fake data (FAKE_SIGMA_LAUNCHES mints with no TokenLaunch row), so
// crediting the viewer inside a demo build is harmless — without
// this the fixture rooms would go dark ("live space isn't
// available") in every demo prod build.
async function ensureSigmaLaunchStream(
  id: string,
  userId: string
): Promise<void> {
  const launch = findBridgeLaunch(id);
  if (!launch) return;

  const devBridgeAllowed =
    process.env.NODE_ENV !== "production" ||
    process.env.SIGMA_DEV_BRIDGE_ROOMS === "1" ||
    DEMO_MODE;

  try {
    let creatorId = userId;
    if (!devBridgeAllowed) {
      const tokenLaunch = await prisma.tokenLaunch.findUnique({
        where: { mint: launch.mint },
        select: { createdById: true },
      });
      // No resolvable creator → refuse to synthesize the row rather
      // than hand room ownership to whoever walked in first.
      if (!tokenLaunch?.createdById) return;
      creatorId = tokenLaunch.createdById;
    }

    await prisma.stream.upsert({
      where: { id },
      create: {
        id,
        title: `${launch.name} ($${launch.ticker}) · Live`,
        mode: "AUDIO",
        status: "LIVE",
        roomName: id,
        creatorId,
        backgroundUrl: launch.imageUrl ?? null,
      },
      update: {},
    });
  } catch (err) {
    console.error(
      `[sigma-live] ensureSigmaLaunchStream failed for ${id}:`,
      err
    );
  }
}

const streamInclude = {
  hosts: { include: { user: true } },
  creator: true,
  coHostInvites: {
    where: { status: "PENDING" as const },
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
    where: { status: "PENDING" as const },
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
    orderBy: { createdAt: "desc" as const },
  },
};

/**
 * Build the full StreamRoom prop set for `id`. Returns null when the
 * viewer is unauthenticated or the stream can't be found/synthesized
 * (callers map null → notFound() on the page, or an error state in
 * the embed).
 *
 * `pinToken` (a launch mint) and `mode` ("video" | "audio") mirror
 * the URL bridge the standalone route accepts: pinToken seeds the
 * room's overlay/pinned ticker, mode picks the initial view (STAGE
 * vs AUDIO).
 */
export async function loadStreamRoomData(
  id: string,
  opts: { pinToken?: string; mode?: string } = {}
): Promise<StreamRoomProps | null> {
  const { pinToken, mode } = opts;

  const [user, firstStream] = await Promise.all([
    getCurrentUser(),
    prisma.stream.findUnique({ where: { id }, include: streamInclude }),
  ]);
  if (!user) return null;

  let stream = firstStream;
  if (!stream) {
    await ensureSigmaLaunchStream(id, user.id);
    stream = await prisma.stream.findUnique({
      where: { id },
      include: streamInclude,
    });
  }
  if (!stream) return null;

  // ── NO PAGE-LEVEL ACCESS GATE HERE, DELIBERATELY ──
  // I added `checkStreamAccess(id, user)` + `return null` here earlier today
  // and it was WRONG, so this note stands in its place.
  //
  // The leak was the two PENDING rosters below, and scoping them (see there)
  // fixes it at the source. A gate here does something entirely different:
  // this loader's only caller does `if (!data) notFound()`
  // (app/(app)/streams/[id]/page.tsx:34), so denying turns every gated room
  // into a bare 404 for exactly the visitors it exists to convert.
  //
  // StreamRoom.tsx:196-205 contains a purpose-built screen for
  // SUBSCRIBER_ONLY / ACCESS_REQUEST_REQUIRED / TOKEN_GATE_FAILED — added by
  // an earlier commit whose comment says the alternative is "no explanation
  // and no way forward". A non-subscriber opening a shared link is supposed to
  // reach the room shell and be offered the subscription; the token route's
  // 403 drives that. Returning null here bypasses it entirely.
  //
  // The rest of this payload is room metadata and public host fields; there is
  // no transcript or private message in it. If something room-private is added
  // later, scope THAT field — do not reinstate a gate that 404s the room.
  const isHost =
    stream.creatorId === user.id ||
    stream.hosts.some((h) => h.userId === user.id);

  // Bridge-launch context — when this is a synthesized sigma-live-*
  // room, override the host identity props so every viewer sees the
  // TOKEN creator's handle + PFP as the host.
  const bridgeLaunch = findBridgeLaunch(id);

  const [hostBadgeMap, heartAgg] = await Promise.all([
    getBadgesForUsers(stream.hosts.map((h) => h.user.id)),
    prisma.streamHeart.aggregate({
      where: { streamId: stream.id },
      _sum: { count: true },
    }),
  ]);
  const initialHeartTotal = heartAgg._sum.count ?? 0;

  const realHosts = stream.hosts.map((h) => ({
    userId: h.user.id,
    username: h.user.username,
    displayName: h.user.displayName,
    avatarUrl: h.user.avatarUrl,
    isCreator: h.user.id === stream.creatorId,
    badges: hostBadgeMap.get(h.user.id) ?? [],
  }));
  const initialHosts =
    realHosts.length === 0 && bridgeLaunch
      ? [
          {
            userId: `bridge-${bridgeLaunch.mint}`,
            username: bridgeLaunch.creator,
            displayName: bridgeLaunch.creator,
            avatarUrl: bridgeLaunch.imageUrl,
            isCreator: true,
            badges: [] as {
              orgSlug: string;
              orgName: string;
              badgeUrl: string | null;
            }[],
          },
        ]
      : realHosts;

  // ── THESE TWO ARE THE HOST'S MODERATION QUEUE ──
  // Unscoped, they put every PENDING requester's id/username/displayName/
  // avatar and every unanswered co-host invitee into the RSC flight payload
  // for ANY viewer. In a requestAccessRequired room those PENDING rows ARE the
  // pending access requests — who is trying to get into a private space.
  //
  // Scoped to match what GET /api/streams/[id] already returns: the full
  // rosters for a host, and only your own row otherwise. No UI change —
  // AudioSpaceLayout.refetch() already replaces this state with the filtered
  // rows on its first poll, so this only aligns the SSR seed with what the
  // client converges to a moment later.
  const initialPendingInvites = stream.coHostInvites
    .filter((i) => isHost || i.invitedUser.id === user.id)
    .map((i) => ({
      id: i.id,
      userId: i.invitedUser.id,
      username: i.invitedUser.username,
      displayName: i.invitedUser.displayName,
      avatarUrl: i.invitedUser.avatarUrl,
    }));

  const initialSpeakRequests = stream.speakRequests
    .filter((r) => isHost || r.userId === user.id)
    .map((r) => ({
      id: r.id,
      kind: r.kind as "HAND" | "SPEAK",
      user: r.user,
      isMine: r.userId === user.id,
    }));

  const initialPinnedState = parsePinnedState(
    (stream as any).pinnedState ?? null
  );

  // Bridge hydration — when `pinToken=<mint>` is supplied, inject the
  // launch as the room's overlay/pinned ticker on first paint (unless
  // a real host pin is already persisted, which always wins).
  const bridgePinnedState = (() => {
    if (!pinToken) return initialPinnedState;
    const launch = FAKE_SIGMA_LAUNCHES.find((l) => l.mint === pinToken);
    if (!launch) return initialPinnedState;
    if (initialPinnedState.overlayTicker) return initialPinnedState;
    const token: FakePumpFunToken = {
      ticker: launch.ticker,
      name: launch.name,
      address: launch.mint,
      priceUsd: launch.priceUsd,
      change24h: launch.change24h,
      marketCapUsd: launch.marketCapUsd,
      athUsd:
        launch.athUsd && launch.athUsd > 0
          ? launch.athUsd
          : Math.max(launch.priceUsd * 1.5, launch.priceUsd),
    };
    return {
      ...initialPinnedState,
      overlayTicker: token,
      pinnedTickers: [token, ...initialPinnedState.pinnedTickers],
      pinnedTickerAddresses: Array.from(
        new Set([token.address, ...initialPinnedState.pinnedTickerAddresses])
      ),
    };
  })();

  const initialViewMode: "AUDIO" | "STAGE" | "TRADE" | undefined =
    mode === "video"
      ? "STAGE"
      : mode === "audio"
        ? "AUDIO"
        : mode === "trade"
          ? "TRADE"
          : // No ?mode= param: fall back to the stream's own media mode so a
            // VIDEO space lands on the STAGE (video) layout — which also fires
            // the host "turn on camera" prompt — instead of the audio grid.
            (stream as any).mode === "VIDEO"
            ? "STAGE"
            : undefined;

  return {
    streamId: stream.id,
    roomName: stream.roomName,
    title: stream.title,
    backgroundUrl: stream.backgroundUrl,
    isHost,
    isCreator: stream.creatorId === user.id,
    initialHosts,
    initialPendingInvites,
    initialSpeakRequests,
    currentUser: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    },
    hostReferralCode: stream.creator.referralCode,
    hostWalletAddress:
      bridgeLaunch?.creatorWallet ?? stream.creator.walletAddress,
    hostEthereumAddress: stream.creator.ethereumAddress,
    hostUsername: bridgeLaunch?.creator ?? stream.creator.username,
    charityWalletAddress: (stream as any).charityWalletAddress ?? null,
    hostIsVerified:
      (hostBadgeMap.get(stream.creator.id)?.length ?? 0) > 0,
    hostBadges: hostBadgeMap.get(stream.creator.id) ?? [],
    initialHeartTotal,
    initialPinnedState: bridgePinnedState,
    initialViewMode,
    coPilotEnabled: (stream as any).coPilotEnabled ?? false,
    coPilotContext: (stream as any).coPilotContext ?? null,
  };
}
