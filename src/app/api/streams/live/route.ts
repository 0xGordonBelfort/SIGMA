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
  const streams = await prisma.stream.findMany({
    where: { status: "LIVE" },
    include: {
      creator: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      hosts: {
        include: {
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

  // DEMO_MODE-ONLY: prepend shared placeholder spaces so the /feed Live
  // tab matches /streams. Remove with the fake-live-spaces module.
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
    // Max AI Co-Pilot — surface the flag so LiveSpaceCardData on the
    // client reflects the demo space's "Max in the room" state.
    coPilotEnabled: f.coPilotEnabled ?? false,
    coPilotContext: f.coPilotContext ?? null,
  }));

  return NextResponse.json({
    streams: [
      ...fakeStreams,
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
        // Max AI Co-Pilot — `(s as any).coPilotEnabled` so the route
        // compiles even before `prisma generate` repopulates the
        // client types. The field is a real scalar column once the
        // migration runs; the cast is purely a TS bridge.
        coPilotEnabled: (s as any).coPilotEnabled ?? false,
        coPilotContext: (s as any).coPilotContext ?? null,
      })),
    ],
  });
}
