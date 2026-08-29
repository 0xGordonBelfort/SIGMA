// Who may receive a GATED room's finished recording, resolved for a whole page
// of rooms at once.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY A SECOND ENTITLEMENT PATH EXISTS ALONGSIDE checkStreamAccess.
// ══════════════════════════════════════════════════════════════════════════
// checkStreamAccess is the real gate and stays the real gate: it answers for
// ONE room, with a session, and is what the room APIs call. It is not usable
// from the list surfaces — the timeline feed (shapePosts) and the /streams
// directory (livePageData) each shape many rooms per render, and the real gate
// costs at least one query per room and, for a token gate, a wallet RPC.
//
// Those two surfaces therefore gated on the FLAGS alone: gated room -> withhold
// the recording from everyone. That closed a genuine leak (a subscriber-only
// space's replay URL was being handed to every feed reader) but it closed it on
// the paying audience too, and the comments left behind claimed an escape hatch
// — "an entitled viewer watches the replay from the room itself" — that does not
// exist anywhere in the app: no surface under src/components/stream renders a
// VOD player, loadStreamRoomData never reads recordingUrl, and the one server
// route that does run the real gate and return the URL, GET /api/streams/[id],
// has no client that plays it. So the replay was dark for exactly the people who
// had paid for it.
//
// This module restores that entitlement at list scale, with NO per-room RPC:
//
//   • hosts and the creator     — decided from data the caller already loaded
//   • request-access rooms      — ONE batched SpeakRequest query per page
//   • subscriber-gated rooms    — ONE batched CreatorSubscription query per page
//
// ── WHAT IT DELIBERATELY DOES NOT DO: TOKEN GATES ──
// A token gate is a balance question, and answering it means a wallet RPC per
// room per viewer inside a feed render. Token-gated replays therefore stay
// withheld on both list surfaces even for genuine holders. That is a known,
// stated gap rather than a claimed mitigation: closing it needs either a cached
// holder set or a signed-URL replay route, and neither exists yet. Do not
// "fix" it by calling walletHoldsSplMint from here.
//
// ── COMPOSITION MATCHES THE REAL GATE, WHICH IS `AND`, NOT `OR` ──
// checkStreamAccess runs a BAN lookup first, then short-circuits ALLOW for the
// creator and hosts, then requires EVERY enabled gate to pass in turn (access
// request, then token, then subscriber). This mirror does the same, which is
// why a room carrying a token gate is refused here regardless of the viewer's
// subscription.
//
// ⚠️ THE BAN CHECK IS PART OF THAT ORDER AND WAS MISSING FROM THE FIRST VERSION
// OF THIS MODULE, WHICH STILL CLAIMED PARITY. Banning writes a StreamBan row
// and deletes the StreamHost row — it does NOT revoke a CreatorSubscription or
// a PROMOTED access request. So a banned viewer who still subscribed came back
// entitled here and was handed the room's live .m3u8 (which LiveHero autoplays)
// and its recording, on the two surfaces users actually load, while
// /api/streams/[id]/token and /chat refused them. The parity claim was true of
// the AND-vs-OR composition and false of the gate that precedes it, which is
// exactly what let it survive review.
//
// Failure direction: every query degrades to "not entitled", so an infra
// failure withholds a replay rather than publishing paid content.

import { prisma } from "@/lib/prisma";
import { getActiveCreatorSubsFor } from "@/lib/creatorSubs";

/** The shape both list surfaces can supply without an extra fetch. */
export type ReplayGateRoom = {
  id: string;
  creatorId: string;
  requestAccessRequired?: boolean | null;
  subscriberGateEnabled?: boolean | null;
  tokenGateEnabled?: boolean | null;
  /** Co-hosts. Both list surfaces carry them, in two different shapes. */
  hosts?: ({ userId?: string | null; user?: { id: string } | null } | null)[];
};

/** Any gate at all — the flags-only question the list surfaces ask first. */
export function isGatedRoom(s: {
  requestAccessRequired?: boolean | null;
  subscriberGateEnabled?: boolean | null;
  tokenGateEnabled?: boolean | null;
}): boolean {
  return Boolean(
    s.requestAccessRequired || s.subscriberGateEnabled || s.tokenGateEnabled
  );
}

function hostIds(s: ReplayGateRoom): string[] {
  const out: string[] = [];
  for (const h of s.hosts ?? []) {
    const id = h?.userId ?? h?.user?.id;
    if (id) out.push(id);
  }
  return out;
}

/**
 * Of these rooms, which may this viewer receive the recording for?
 *
 * Pass every room you are about to shape; ungated ones are not this function's
 * business and are simply not returned (callers keep serving those to
 * everyone). At most two queries are issued for a whole page, and none at all
 * when the page contains no gated room — which is the common case.
 */
export async function resolveEntitledReplays(
  viewerId: string | null,
  rooms: ReplayGateRoom[]
): Promise<Set<string>> {
  const entitled = new Set<string>();
  if (!viewerId) return entitled;

  const gated = rooms.filter(isGatedRoom);
  if (gated.length === 0) return entitled;

  // ── BANNED FIRST, BEFORE ANY GRANT — INCLUDING THE HOST SHORT-CIRCUIT ──
  // One batched query for the page. The creator is exempt exactly as in
  // checkStreamAccess: they cannot be banned from their own space and a stray
  // row must not lock them out. Co-hosts are NOT exempt there and are not here.
  //
  // Failure direction differs from access.ts ON PURPOSE. That function degrades
  // OPEN when the ban table cannot be read, because refusing would take chat
  // down for a whole room. This one only decides whether to hand over a video
  // URL, so an unreadable ban table withholds it — losing a replay is
  // recoverable, serving one to a banned viewer is not.
  const banCandidates = gated.filter((s) => s.creatorId !== viewerId);
  let bannedFrom = new Set<string>();
  if (banCandidates.length > 0) {
    try {
      const bans = await prisma.streamBan.findMany({
        where: { streamId: { in: banCandidates.map((s) => s.id) }, userId: viewerId },
        select: { streamId: true },
      });
      bannedFrom = new Set(bans.map((b) => b.streamId));
    } catch (e) {
      console.error(
        "[replayAccess] ban lookup failed; withholding every gated replay on " +
          "this page rather than risking one reaching a banned viewer:",
        e
      );
      bannedFrom = new Set(banCandidates.map((s) => s.id));
    }
  }

  // Hosts and the creator next — free, and it is the case the flags-only gate
  // got most obviously wrong (a creator lost the replay of their own space).
  const remaining: ReplayGateRoom[] = [];
  for (const s of gated) {
    if (bannedFrom.has(s.id)) continue;
    if (s.creatorId === viewerId || hostIds(s).includes(viewerId)) {
      entitled.add(s.id);
    } else {
      remaining.push(s);
    }
  }
  if (remaining.length === 0) return entitled;

  // A token gate cannot be answered here, so any room carrying one is out
  // before we spend a query on its other gates.
  const answerable = remaining.filter((s) => !s.tokenGateEnabled);
  if (answerable.length === 0) return entitled;

  const needsRequest = answerable.filter((s) => s.requestAccessRequired);
  const needsSub = answerable.filter((s) => s.subscriberGateEnabled);

  const [approvedIds, subscribedTo] = await Promise.all([
    needsRequest.length
      ? prisma.speakRequest
          .findMany({
            where: {
              streamId: { in: needsRequest.map((s) => s.id) },
              userId: viewerId,
              // Same reuse of SPEAK-as-ACCESS the real gate documents.
              kind: "SPEAK",
              status: "PROMOTED",
            },
            select: { streamId: true },
          })
          .then((rows) => new Set(rows.map((r) => r.streamId)))
          .catch(() => new Set<string>())
      : Promise.resolve(new Set<string>()),
    needsSub.length
      ? getActiveCreatorSubsFor(viewerId, [
          ...new Set(needsSub.map((s) => s.creatorId)),
        ])
      : Promise.resolve(new Set<string>()),
  ]);

  for (const s of answerable) {
    if (s.requestAccessRequired && !approvedIds.has(s.id)) continue;
    if (s.subscriberGateEnabled && !subscribedTo.has(s.creatorId)) continue;
    entitled.add(s.id);
  }
  return entitled;
}
