// All currently-live spaces — feeds the Live tab on the home timeline.
// Listener counts come from LiveKit room participant counts (best-effort);
// for MVP we approximate using stream host count as a placeholder when LiveKit
// SDK access is unavailable, and the client-side LiveKit hooks give a
// real-time count once you join a specific room.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demoMode";
// DEMO_MODE-ONLY: shared placeholder data — see src/lib/fake-live-spaces.ts.
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
// DEMO_MODE-ONLY: one identity per @handle across every live surface.
import { canonicalDemoHost } from "@/lib/streams/demoHosts";

export async function GET() {
  const me = await getCurrentUser();
  // ── ALLOWLIST, NEVER `include` ──
  // This route is unauthenticated AND returns every LIVE room in one call, so
  // it is the widest of the three stream reads — there is not even an id to
  // guess. Naming each column makes the projection the QUERY rather than a
  // convention in the mapper below: an `include` pulls every Stream scalar
  // into scope (coPilotContext, superChatReceiverWallet, egressId, roomName,
  // recordingUrl, pinnedState) and every StreamHost scalar — including
  // mutedAt, "who has been force-muted", which streams/[id]/route.ts
  // explicitly refuses to publish. Only the .map kept those off the wire, so
  // any future spread would have widened the response silently.
  const streams = await prisma.stream.findMany({
    where: { status: "LIVE" },
    select: {
      id: true,
      title: true,
      mode: true,
      backgroundUrl: true,
      startedAt: true,
      coPilotEnabled: true,
      creator: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      hosts: {
        select: {
          user: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
      },
    },
    orderBy: { startedAt: "desc" },
    take: 50,
  });

  // Per-viewer reminder lookup so the Set Reminder pill on each card hydrates
  // with the right state on first render. Anonymous viewers always see "Set
  // Reminder" (clicking it bounces them to /login). Defensive against the
  // Prisma client missing the new StreamReminder model (pre-`prisma generate`).
  const reminderSet = new Set<string>();
  if (me && streams.length) {
    try {
      const reminderModel = (prisma as any).streamReminder;
      if (reminderModel?.findMany) {
        const reminders = await reminderModel.findMany({
          where: {
            userId: me.id,
            streamId: { in: streams.map((s) => s.id) },
          },
          select: { streamId: true },
        });
        for (const r of reminders) reminderSet.add(r.streamId);
      }
    } catch {
      /* best-effort — leave the set empty */
    }
  }

  // DEMO_MODE-ONLY: add shared placeholder spaces so the /feed Live tab
  // matches /streams. Remove with the fake-live-spaces module.
  //
  // ⚠️ REAL SPACES FIRST. The placeholders used to be PREPENDED, and beta
  // runs with DEMO_MODE on: seven fixtures filled the dock's six Live Spaces
  // rows (LiveSpacesModule MAX_ROWS) and the top of every list built from
  // this route, so a real space — the founder's own — could not be reached
  // from any surface that opens the live room. Fixtures now follow the real
  // rows; the shape of every row is unchanged.
  const fakeStreams = (DEMO_MODE ? FAKE_LIVE_SPACES : []).map((f) => ({
    id: f.id,
    title: f.title,
    mode: f.mode,
    backgroundUrl: f.backgroundUrl,
    startedAt: f.startedAt,
    // The fixture writes canonical @handles but its own ids + avatar seeds,
    // so @shippingdaily wore one face here (the dock's Live Spaces module,
    // the /feed Live tab) and a different one on the feed and her profile.
    // Resolve to the cohort: same handle ⇒ same person. Ids, titles and
    // listener counts are untouched, so every existing consumer of these
    // rows keeps working.
    creator: canonicalDemoHost(f.creator.username, {
      id: f.creator.id,
      displayName: f.creator.displayName,
      avatarUrl: f.creator.avatarUrl,
    }),
    hosts: f.hosts.map((h) =>
      canonicalDemoHost(h.username, {
        id: h.id,
        displayName: h.displayName,
        avatarUrl: h.avatarUrl,
      })
    ),
    listenerEstimate: f.listenerCount,
    viewerHasReminder: false,
    // Max AI Co-Pilot — the flag only, matching the real rows below so both
    // halves of this array keep ONE shape. The fixture's context blurb is
    // dropped even though it is not private: leaving it here would leave a
    // row shape that still carries the field, which is how the next person
    // copying a line reintroduces the leak. The demo room reads its own
    // context straight from FAKE_LIVE_SPACES, never from this payload.
    coPilotEnabled: f.coPilotEnabled ?? false,
  }));

  return NextResponse.json({
    streams: [
      ...streams.map((s) => ({
        id: s.id,
        title: s.title,
        mode: s.mode,
        backgroundUrl: s.backgroundUrl,
        startedAt: s.startedAt?.toISOString() ?? null,
        creator: s.creator,
        hosts: s.hosts.map((h) => h.user),
        // Listener count derived from LiveKit on the client; fallback heuristic here.
        listenerEstimate: 0,
        viewerHasReminder: reminderSet.has(s.id),
        // Max AI Co-Pilot — the FLAG, and only the flag.
        //
        // coPilotContext is the host's private seed prompt for Max, up to
        // 1000 chars of free host-authored text. GET /api/streams/[id]
        // strips it from every non-host response and GET /api/streams never
        // selects it, its header naming it "the host's private AI co-pilot
        // instructions". This route needs no id to guess and returns every
        // LIVE room at once, so it has to be at least as tight as those two;
        // instead it published the field for all 50 rows to anonymous
        // callers. Nothing client-side ever read it from here — Max loads
        // the seed server-side, and the real room gets it through
        // loadStreamRoomData — so removing it changes no behaviour.
        //
        // The `as any` bridges are gone because the select above names the
        // column, so the type is real.
        coPilotEnabled: s.coPilotEnabled,
      })),
      ...fakeStreams,
    ],
  });
}
