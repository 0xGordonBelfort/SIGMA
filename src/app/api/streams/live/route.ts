// All currently-live spaces — feeds the Live tab on the home timeline, the
// dock's Live Spaces module and the header / Terminal Live Spaces drawers.
// Listener counts come from LiveKit room participants (best-effort), through
// the same TTL-cached helper and the same counting rule the /streams page
// uses (livePageData.ts resolveListenerData): everyone in the room except
// the creator and the stream's hosts. A room LiveKit cannot answer for reads
// 0; the client-side LiveKit hooks give a real-time count once you join.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import {
  DEMO_ROOM_ID_PREFIXES,
  TEST_AUDIO_SPACE_ID,
  isListableStreamId,
} from "@/lib/streams/demoRoomIds";
import { listParticipantsCached } from "@/lib/streams/liveParticipantsCache";
// DEMO-ONLY: shared placeholder data — see src/lib/fake-live-spaces.ts.
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
// DEMO-ONLY: one identity per @handle across every live surface.
import { canonicalDemoHost } from "@/lib/streams/demoHosts";

// Last listener count per LiveKit room, per server instance — the fallback a
// poll serves when LiveKit is slower than its time budget. Bounded by the
// number of rooms that have been live on this instance; a count, not data.
const lastListenerCount = new Map<string, number>();

export async function GET() {
  // The viewer's demo switch (a cookie under the build ceiling), read
  // per request: the dock, the header drawer and the Terminal drawer all list
  // from this one response, so this is where demo-OFF means "real only".
  const [me, demo] = await Promise.all([getCurrentUser(), getDemoMode()]);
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
  //
  // Two columns are selected for the SERVER only and never mapped into the
  // response: `roomName` (the LiveKit room the listener count reads) and the
  // hosts' `userId` (the count excludes them). The real-row map below names
  // its output fields one by one; keep it that way.
  //
  // isListableStreamId: two kinds of LIVE row are real in the table but are
  // not real spaces — the `sigma-live-*` bridge rows the old room upserted on
  // visit (the VIEWER as creator, never ended) and the admin audio harness's
  // `test-audio-space`. Read-side filter only; the rows themselves stay.
  // The query leaves them out too (the c/[mint] pin's NOT clause), and
  // `nulls: "last"`: neither kind sets startedAt, Postgres sorts NULLs first
  // under DESC, and they would otherwise spend the `take` before any real
  // row. The isListableStreamId pass below stays as the second check.
  const streams = (await prisma.stream.findMany({
    where: {
      status: "LIVE",
      NOT: [
        ...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })),
        { id: TEST_AUDIO_SPACE_ID },
      ],
    },
    select: {
      id: true,
      title: true,
      mode: true,
      backgroundUrl: true,
      startedAt: true,
      coPilotEnabled: true,
      roomName: true, // server-only: the listener count's LiveKit room
      creator: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      hosts: {
        select: {
          userId: true, // server-only: hosts are not counted as listeners
          user: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
      },
    },
    orderBy: { startedAt: { sort: "desc", nulls: "last" } },
    take: 50,
  })).filter((s) => isListableStreamId(s.id));

  // Real listener counts. These rows now head the header and Terminal
  // drawers as well as the dock, and a hardcoded 0 there read "0 listeners"
  // over a room the token drawer (live-rooms route) counted correctly.
  // listParticipantsCached (12 s TTL + shared in-flight promise) bounds the
  // fan-out to about one LiveKit call per live room per window per instance,
  // however many tabs poll. Same rule as livePageData: drop the creator's
  // own participant, anonymous identities and every stream host. Any room
  // that errors counts 0 rather than failing the list.
  //
  // ⚠️ A TIME BUDGET, not just a catch. The shared RoomServiceClient has the
  // SDK's 60 s default timeout, and this route is the only list behind the
  // dock and both drawers: a LiveKit stall must not hold real spaces back.
  // After COUNT_BUDGET_MS a room counts 0; the cached promise keeps running,
  // so the next poll inside its 12 s window gets the real number.
  // A poll that runs out of budget answers with the room's LAST known count
  // (kept per instance below), which the late result still updates — the
  // 20 s client poll is longer than the 12 s cache TTL, so without it a lone
  // viewer would read 0 on every poll while LiveKit stays slow.
  const COUNT_BUDGET_MS = 1500;
  const withinBudget = (
    roomName: string,
    p: Promise<number>
  ): Promise<number> => {
    let t: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      p,
      new Promise<number>((resolve) => {
        t = setTimeout(
          () => resolve(lastListenerCount.get(roomName) ?? 0),
          COUNT_BUDGET_MS
        );
      }),
    ]).finally(() => clearTimeout(t));
  };
  const listenerCounts = await Promise.all(
    streams.map((s) =>
      withinBudget(
        s.roomName,
        listParticipantsCached(s.roomName)
          .then((participants) => {
            const hostIds = new Set(s.hosts.map((h) => h.userId));
            const n = participants.filter(
              (p) => !p.isCreator && p.userId && !hostIds.has(p.userId)
            ).length;
            lastListenerCount.set(s.roomName, n);
            return n;
          })
          .catch(() => 0)
      )
    )
  );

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

  // DEMO-ONLY: add shared placeholder spaces so the /feed Live tab matches
  // /streams — only for a viewer whose demo switch is ON (no cookie = OFF =
  // real rows only). Remove with the fake-live-spaces module.
  //
  // ⚠️ REAL SPACES FIRST. The placeholders used to be PREPENDED, and beta
  // runs with demo content on: seven fixtures filled the dock's six Live Spaces
  // rows (LiveSpacesModule MAX_ROWS) and the top of every list built from
  // this route, so a real space — the founder's own — could not be reached
  // from any surface that opens the live room. Fixtures now follow the real
  // rows; the shape of every row is unchanged.
  const fakeStreams = (demo ? FAKE_LIVE_SPACES : []).map((f) => ({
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
      ...streams.map((s, i) => ({
        id: s.id,
        title: s.title,
        mode: s.mode,
        backgroundUrl: s.backgroundUrl,
        startedAt: s.startedAt?.toISOString() ?? null,
        creator: s.creator,
        hosts: s.hosts.map((h) => h.user),
        // LiveKit's count (see listenerCounts above); 0 when it can't answer.
        listenerEstimate: listenerCounts[i] ?? 0,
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
