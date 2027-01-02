// Test space — fully populated mockup of the new mobile/desktop X-Spaces
// layout. Static route at /streams/test-audio-space — wins over the
// dynamic /streams/[id] route in Next.js's route matcher.
//
// MOSTLY a presentational mockup (renders MobileLiveLayout with a
// hand-crafted SpoofMode payload), but it ALSO writes a real Stream
// row to the DB on every visit so the live-chat path works end-to-end
// — see `ensureTestStream` below. The chat POST route inserts
// ChatMessage rows with `streamId = "test-audio-space"`, which has a
// foreign key to Stream.id; without the real row the insert fails and
// the user's message vanishes silently. The upsert here makes the
// test page self-healing — the first visit creates the row, every
// subsequent visit refreshes its fields so debug knobs like
// `coPilotEnabled` and `coPilotContext` always reflect the current
// intent.
//
// The signed-in user is hard-cast as the "Host" of the test stream so
// it's personalized — and they're set as the stream's `creatorId` on
// each visit, so whoever's viewing right now is the room's creator
// and can act as the host (matters for Max's mention path, which
// gates on coPilotEnabled but reads creator metadata for context).

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUser } from "@/lib/badges";
import { prisma } from "@/lib/prisma";
import { TestAudioSpaceRoom } from "./TestAudioSpaceRoom";
import { spawnMaxBot } from "@/lib/max/bot-lifecycle";

export const metadata = {
  title: "Test Audio Space · Sigma",
};

export const dynamic = "force-dynamic";

/** Sentinel id reused by the test page + TestAudioSpaceRoom. The
 *  string is hardcoded into the JSX as `streamId="test-audio-space"`
 *  so the chat POST route hits the same row this upsert provisions. */
const TEST_STREAM_ID = "test-audio-space";
const TEST_ROOM_NAME = "test-audio-space-room";

/** Idempotent upsert that guarantees a real Stream row exists for the
 *  test page. Called on every visit (cheap when the row already
 *  exists — one UPDATE round-trip). Sets `coPilotEnabled: true` on
 *  both branches so Max's mention pipeline fires when the visitor
 *  types `@maxai` in the room's chat.
 *
 *  Errors are caught + logged but never thrown — the test page
 *  should still render its mockup even if the DB write blows up, so
 *  the visitor can at least review the LAYOUT even if chat is broken. */
async function ensureTestStream(userId: string): Promise<void> {
  try {
    await prisma.stream.upsert({
      where: { id: TEST_STREAM_ID },
      // Re-apply the canonical config on every visit so debug knobs
      // stay current. Crucially, `coPilotEnabled` is reaffirmed so
      // anyone who flipped it off via Prisma Studio for an unrelated
      // test gets it auto-restored next page load. `creatorId` is
      // updated to the current viewer so the room reads as "their"
      // test space rather than whoever first happened to land here.
      update: {
        title: "Test Audio Space",
        mode: "AUDIO",
        status: "LIVE",
        coPilotEnabled: true,
        coPilotContext:
          "This is a test space used by developers to validate Maxx AI as a live-room co-host. Be conversational, helpful, and engaged. Reply as if you're chatting in a small dev room with the team.",
        creatorId: userId,
      },
      create: {
        id: TEST_STREAM_ID,
        title: "Test Audio Space",
        mode: "AUDIO",
        status: "LIVE",
        coPilotEnabled: true,
        coPilotContext:
          "This is a test space used by developers to validate Maxx AI as a live-room co-host. Be conversational, helpful, and engaged. Reply as if you're chatting in a small dev room with the team.",
        roomName: TEST_ROOM_NAME,
        creatorId: userId,
      },
    });
    // Fire-and-forget bot spawn. The test stream is upserted with
    // status=LIVE + coPilotEnabled=true on every visit, but the
    // upsert path doesn't run through the regular goLive API
    // route, so we hit the bot service directly here. Idempotent —
    // duplicate calls during a page reload are a no-op on the bot
    // service side. Quiet skip when the realtime worker isn't
    // configured for this environment.
    spawnMaxBot({
      streamId: TEST_STREAM_ID,
      roomName: TEST_ROOM_NAME,
    }).catch(() => {});
  } catch (err) {
    // Don't crash the page if the upsert fails. We still want the
    // mockup to paint — the visitor can at least review the visual
    // layout even with chat disabled. Logged so the operator knows
    // why Max isn't replying.
    console.error("[test-audio-space] ensureTestStream failed:", err);
  }
}

export default async function TestAudioSpacePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // Dev-only harness: this page writes a real LIVE Stream row and hard-casts
  // the current viewer as its creator/host. Left open, any signed-in visitor
  // mints a fake live room in the public directory and steals host of the
  // shared row. Gate to admins so it stays a developer tool.
  const admin = await prisma.user.findUnique({
    where: { id: user.id },
    select: { isAdmin: true },
  });
  if (!admin?.isAdmin) redirect("/streams");

  // Provision the real Stream row before rendering. This is what
  // makes chat POSTs succeed in this route — `ChatMessage.streamId`
  // has an FK constraint to `Stream.id`, so without this insert
  // every message a visitor types would fail silently.
  await ensureTestStream(user.id);

  // Pull the signed-in user's REAL badges (founder gold check + their
  // uploaded Sigma Σ founderBadgeUrl, plus any active org affiliations).
  // Same source of truth used everywhere else in the app.
  const myBadges = await getBadgesForUser(user.id);

  return (
    <TestAudioSpaceRoom
      currentUser={{
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
      }}
      currentUserBadges={myBadges}
    />
  );
}
