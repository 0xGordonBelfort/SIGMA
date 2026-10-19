// verify-liveroom-roster — the v2 live room lists REAL people in a real space.
//
// ── WHAT BROKE (2026-10-18) ──
// A founder's real space showed only fixture accounts. A signed-up joiner
// appeared in chat (the one server-backed surface) but had no tile, so there
// was nobody real to invite to speak. Causes, all in NewLiveRoomPreview:
//   · the listener list was the viewer + three fixtures, and never read who
//     LiveKit said was connected;
//   · the fixture requests and listeners were gated on DEMO_MODE alone, and
//     beta runs with DEMO_MODE on;
//   · Accept / Invite only ever found fixture users and called no server
//     route; Request to Speak never left the listener's own screen;
//   · nothing listened for host_added, so a promotion reached nobody;
//   · the invite toast sat BELOW the room (z-50 under z-[119]) and, on
//     accept, navigated to the legacy room under the same LiveKit identity.
//
// ── AND THEN (2026-10-19, the beta demo switch) ──
// Demo content became a per-VIEWER switch (a cookie over the DEMO_MODE build
// ceiling), so the room can no longer gate fixtures on a module constant. It
// now decides once, at the top: `moderationLive` (an embedded room whose id is
// NOT a demo id — every prefix in src/lib/streams/demoRoomIds.ts, where the
// old test knew only `space-` and opened every other fixture id as a broken
// REAL room) and `demoFurniture = demoOn && !moderationLive`. A real space
// never shows fixtures, switch or not. Two parity gaps closed with it: the
// creator's End Space never reached the server (the row stayed LIVE), and
// nobody else's room left when a space ended.
//
// This gate pins each of those shut. Static checks read comment-stripped
// source; the executed parts run the pure roster helper and the demo-id
// contract over fixtures.
//
//   npm run verify:liveroom-roster

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  collectLiveRoster,
  deriveLiveAudience,
  liveRosterKey,
  readLiveParticipant,
  type LiveParticipantRow,
} from "../src/components/liveroom/stage/liveAudience";
import type { MobileHost } from "../src/components/stream/MobileLiveLayout";
import {
  isDemoRoomId,
  isListableStreamId,
  TEST_AUDIO_SPACE_ID,
} from "../src/lib/streams/demoRoomIds";
import { FAKE_LIVE_SPACES } from "../src/lib/fake-live-spaces";
import { MOCK_LIVE_SPACES } from "../src/lib/mock-content";

const ROOT = join(__dirname, "..");
const read = (rel: string) =>
  stripComments(readFileSync(join(ROOT, rel), "utf8"), rel);

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passes += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}
function section(title: string) {
  console.log(`\n${title}`);
}

const ROOM = "src/components/liveroom/NewLiveRoomPreview.tsx";
const BRIDGE = "src/components/liveroom/stage/RoomParticipantsBridge.tsx";
const TOAST = "src/components/stream/CoHostInviteToast.tsx";
const CONTROLLER = "src/components/liveroom/LiveRoomController.tsx";

const room = read(ROOM);
const roomLines = room.split("\n");
const bridge = read(BRIDGE);
const toast = read(TOAST);
const controller = read(CONTROLLER);

/** The body of `const <name> = (` up to the next top-level `const ` handler,
 *  bounded so a missing handler cannot swallow the file. */
function handlerBody(src: string, name: string): string {
  const start = src.indexOf(`const ${name} = `);
  if (start < 0) return "";
  const rest = src.slice(start + 1);
  const next = rest.search(/\n  const [A-Za-z]+ = /);
  return src.slice(start, start + 1 + (next < 0 ? 4000 : next));
}

// ─────────────────────────────────────────────────────────────────────────
section("§1  Fixtures never reach a real space");

const FIXTURE = /\b(LISTENERS|SEED_REQUESTS|COHOST|SPEAKER_ARIA|LISTENER_ASH|LISTENER_RONAN|LISTENER_LEO)\b/;
const DECL = /^\s*const (LISTENERS|SEED_REQUESTS|COHOST|SPEAKER_ARIA|LISTENER_ASH|LISTENER_RONAN|LISTENER_LEO)\b|^\s*mkReq\(LISTENER_/;
const uses: number[] = [];
roomLines.forEach((l, i) => {
  if (FIXTURE.test(l) && !DECL.test(l)) uses.push(i);
});
// Every use must sit under a real-room guard: `moderationLive` or
// `demoFurniture` on the line or within the enclosing branch above it, or the
// standalone preview's `embedded ||` (a real space is always embedded).
// `demoFurniture` counts as a guard ONLY because it is pinned below to be
// `demoOn && !moderationLive` — false in every real space.
const GUARD_WINDOW = 45;
const unguarded = uses.filter((i) => {
  if (/embedded \|\|/.test(roomLines[i])) return false;
  for (let j = i; j >= Math.max(0, i - GUARD_WINDOW); j -= 1) {
    if (/moderationLive|demoFurniture/.test(roomLines[j])) return false;
  }
  return true;
});
check(
  "every fixture use is behind a real-room guard",
  unguarded.length === 0,
  unguarded.map((i) => `${ROOM}:${i + 1}  ${roomLines[i].trim()}`).join("\n      ")
);
// A new fixture use has to be reviewed against this gate on purpose.
const EXPECTED_FIXTURE_USES = 8;
check(
  `fixture uses outside their declarations == ${EXPECTED_FIXTURE_USES}`,
  uses.length === EXPECTED_FIXTURE_USES,
  `found ${uses.length}: ` +
    uses.map((i) => `${i + 1}`).join(", ") +
    " — review the new use against §1, then update EXPECTED_FIXTURE_USES"
);

const modDecl = room.indexOf("const moderationLive =");
const reqState = room.indexOf("useState<SpeakRequest[]>(");
const stageState = room.indexOf("useState<StageParticipant[]>(");
check(
  "moderationLive is declared before the request and stage state",
  modDecl > 0 && reqState > modDecl && stageState > modDecl
);
{
  // The room decides ONCE, at the top, and every seed reads that answer.
  const demoDecl = room.indexOf("const demoFurniture = demoOn && !moderationLive;");
  const diamondSeed = room.indexOf("useState(demoFurniture ? 430");
  check(
    "demoFurniture is demoOn && !moderationLive, declared after moderationLive and before the first seed",
    modDecl > 0 && demoDecl > modDecl && diamondSeed > demoDecl
  );
  check(
    "demoOn is the viewer's switch (useDemoMode), not the build flag",
    /const demoOn = useDemoMode\(\);/.test(room) && demoDecl > room.indexOf("const demoOn = useDemoMode();")
  );
  check(
    "moderationLive is any embedded room whose id is not a demo id (isDemoRoomId)",
    /const moderationLive =\s*embedded && typeof roomId === "string" && !isDemoRoomId\(roomId\);/.test(room)
  );
  check(
    "the room has no `space-`-only demo test left",
    !/startsWith\(\s*"space-"\s*\)/.test(room)
  );
  // Demo-room host chrome: only an OPENED demo id with the switch on. Never a
  // real space (demoFurniture is false there), and never an embedded mount
  // with no id (the bench's audience role must stay audience).
  const hostAt = room.indexOf("const viewerIsRoomHost =");
  const hostDecl = hostAt > 0 ? room.slice(hostAt, room.indexOf(";", hostAt)) : "";
  check(
    "demo-room host chrome is demoFurniture && isDemoRoomId(roomId), nothing wider",
    /\(demoFurniture && isDemoRoomId\(roomId\)\) \|\|/.test(hostDecl) &&
      !/\bdemoOn\b/.test(hostDecl) &&
      !/\bdemoFurniture \|\|/.test(hostDecl)
  );
}
check(
  "the request seed is demoFurniture",
  /useState<SpeakRequest\[\]>\(\s*demoFurniture \? SEED_REQUESTS : \[\]\s*\)/.test(room)
);
check(
  "the stage seed is demoFurniture",
  /useState<StageParticipant\[\]>\(\s*demoFurniture/.test(room)
);
check(
  "a demo id never mints a LiveKit token (enabled: moderationLive)",
  /useRoomConnection\(roomId, "AUDIO", \{[\s\S]{0,400}?\benabled: moderationLive,/.test(room)
);
check(
  "hearts / diamonds read and write only in a real space",
  /const reactionsPersist = moderationLive;/.test(room)
);
check(
  "the chat store is seeded with the room's demoFurniture",
  /resetLiveChatForRoom\(roomId \?\? "__no_room__", demoFurniture\)/.test(room) &&
    /export function resetLiveChatForRoom\(roomId: string, demo: boolean\)/.test(read("src/components/liveroom/chat/liveChatStore.ts"))
);
{
  const provOpen = room.indexOf("<RoomDemoProvider value={demoFurniture}>");
  const provClose = room.indexOf("</RoomDemoProvider>");
  check(
    "the room hands demoFurniture to every drawer (RoomDemoProvider around the whole tree)",
    provOpen > 0 &&
      provOpen < room.indexOf("<RoomAudioProvider") &&
      provClose > room.indexOf("</RoomAudioProvider>")
  );
}
for (const rel of [
  ROOM,
  "src/components/liveroom/chat/liveChatStore.ts",
  "src/components/liveroom/chat/ChatDrawer.tsx",
  "src/components/liveroom/decks/DecksDrawer.tsx",
  "src/components/liveroom/content/ContentSlot.tsx",
  "src/components/liveroom/max/MaxChatModal.tsx",
]) {
  // A module constant cannot follow a per-viewer switch, and the build flag
  // alone cannot tell a real space from a demo room.
  check(`${rel}: no DEMO_MODE read (the room's demoFurniture decides)`, !/\bDEMO_MODE\b/.test(read(rel)));
}
check(
  "with the switch off, no demo id opens from any entry point (openRoom's first line)",
  /const demoOn = useDemoMode\(\);/.test(controller) &&
    /const openRoom = useCallback\(\(id: string, opts\?: OpenOpts\) => \{\s*if \(isDemoRoomId\(id\) && !demoOn\) return;/.test(controller) &&
    /setOpenChatSignal\(\(n\) => \(opts\?\.openChat \? n \+ 1 : 0\)\);\s*\}, \[demoOn\]\);/.test(controller)
);
check(
  "the audience is deriveLiveAudience in a real space",
  /moderationLive\s*\?\s*deriveLiveAudience\(/.test(room) &&
    /const audience: MobileHost\[\] = realAudience\s*\?\s*realAudience/.test(room)
);
check(
  "participantsById carries fixtures only outside a real space",
  /moderationLive\s*\?\s*stage\.map\(\(p\) => p\.host\)\s*:\s*\[COHOST, SPEAKER_ARIA, \.\.\.LISTENERS\]/.test(room)
);

// ─────────────────────────────────────────────────────────────────────────
section("§2  The roster comes from LiveKit, without re-rendering the room");

check(
  "the bridge never uses the participant hooks",
  !/\buse(Remote)?Participants\b/.test(bridge)
);
check(
  "the bridge never listens to speaking or track events",
  !/ActiveSpeakersChanged|TrackSubscribed|TrackPublished|TrackMuted|IsSpeakingChanged/.test(bridge)
);
check("the bridge holds no React state", !/\buseState\b|\buseReducer\b/.test(bridge));
for (const ev of [
  "ParticipantConnected",
  "ParticipantDisconnected",
  "ParticipantMetadataChanged",
  "Disconnected",
]) {
  check(`the bridge listens to RoomEvent.${ev}`, bridge.includes(`RoomEvent.${ev}`));
}
check(
  "the bridge reads remote participants only",
  bridge.includes("room.remoteParticipants") && !/localParticipant/.test(bridge)
);
{
  const open = room.indexOf("<RoomAudioProvider");
  const close = room.indexOf("</RoomAudioProvider>");
  const mount = room.search(/\{moderationLive && \(\s*<RoomParticipantsBridge\s+onChange=\{setLiveParticipants\}/);
  check(
    "the room mounts the bridge inside RoomAudioProvider, real spaces only",
    open > 0 && mount > open && close > mount
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§3  Host controls act on the server in a real space");

{
  const accept = handlerBody(room, "acceptRequest");
  const realAt = accept.indexOf("if (moderationLive && roomId)");
  const fixtureAt = accept.indexOf("LISTENERS.find");
  check(
    "Accept promotes through PATCH …/requests/[reqId] before any fixture path",
    realAt > 0 &&
      fixtureAt > realAt &&
      /const id = req\?\.requestId/.test(accept.slice(realAt, fixtureAt)) &&
      /\/requests\/\$\{id\}/.test(accept.slice(realAt, fixtureAt)) &&
      /method: "PATCH"/.test(accept.slice(realAt, fixtureAt)) &&
      /action: "promote"/.test(accept.slice(realAt, fixtureAt)) &&
      /return;\s*\}\s*if \(stage\.length >= MAX_SPEAKERS\)/.test(accept)
  );
  check(
    "Accept adds nobody to the stage locally in a real space",
    !/setStage/.test(accept.slice(realAt, fixtureAt))
  );
}
{
  const invite = handlerBody(room, "inviteToStage");
  const realAt = invite.indexOf("if (moderationLive && roomId)");
  const fixtureAt = invite.indexOf("LISTENERS.find");
  check(
    "Invite posts …/cohost-invites before any fixture path",
    realAt > 0 &&
      fixtureAt > realAt &&
      invite.slice(realAt, fixtureAt).includes("/cohost-invites`") &&
      !/setStage/.test(invite.slice(realAt, fixtureAt))
  );
}
{
  const toggle = handlerBody(room, "toggleSpeakRequest");
  check(
    "Request to Speak POSTs …/requests and cancels with DELETE",
    toggle.includes("/requests`") &&
      /fetch\(base, \{\s*method: "POST"/.test(toggle) &&
      /fetch\(`\$\{base\}\/\$\{id\}`, \{ method: "DELETE" \}\)/.test(toggle)
  );
  // Private spaces: every listener holds SPEAK/PROMOTED (their access grant),
  // so a second SPEAK is refused 409 ALREADY_APPROVED. The raise must then go
  // to HAND — swallowing the 409 made Request to Speak dead in every private
  // space.
  const speakAt = toggle.indexOf('raise("SPEAK")');
  const approvedAt = toggle.indexOf('json?.error === "ALREADY_APPROVED"');
  const handAt = toggle.indexOf('raise("HAND")');
  check(
    "Request to Speak tries SPEAK, then HAND on 409 ALREADY_APPROVED",
    speakAt > 0 && approvedAt > speakAt && handAt > approvedAt &&
      !/error !== "ALREADY_APPROVED"/.test(toggle)
  );
  check(
    "a Cancel tapped before the POST answers waits for it and cancels what it created",
    /speakPostRef\.current = p/.test(toggle) &&
      /speakPostRef\.current \?\? Promise\.resolve\(null\)/.test(toggle)
  );
}
{
  const decline = handlerBody(room, "declineRequest");
  check(
    "Decline dismisses every open server row of theirs",
    /allRequestIds\(req\)/.test(decline) &&
      /\/requests\/\$\{id\}/.test(decline) &&
      /method: "DELETE"/.test(decline)
  );
  check("the Requests tab's Decline is wired to it", /onDecline=\{declineRequest\}/.test(room));
}
check(
  "hydrateStage loads the server's pending requests",
  /stream\?\.speakRequests/.test(handlerBody(room, "hydrateStage")) &&
    /return serverRequests;/.test(handlerBody(room, "hydrateStage"))
);
check(
  "a promoted listener gets a mic (action bar only, role untouched)",
  /const viewerOnStage = moderationLive && stageIds\.has\(viewer\.userId\)/.test(room) &&
    /<LiveActionBar[\s\S]{0,200}isHost=\{isHost \|\| viewerOnStage\}/.test(room) &&
    !/setRole\([^)]*viewerOnStage/.test(room)
);

// ─────────────────────────────────────────────────────────────────────────
section("§4  Changes reach every screen live, in order, without starving");

const SHARED = "src/lib/realtime/sharedBroadcast.ts";
const shared = read(SHARED);
const legacy = read("src/components/stream/AudioSpaceLayout.tsx");
for (const topic of [":hosts", ":requests", ":moderation"]) {
  check(
    `the room listens on stream:<id>${topic} through onBroadcast`,
    new RegExp(`onBroadcast\\(\\s*\`stream:\\$\\{roomId\\}${topic}\``).test(room)
  );
}
check(
  "the room opens no raw Supabase channel of its own",
  !/\.channel\(`stream:/.test(room) && !/createSupabaseClient|@\/lib\/supabase\/client/.test(room)
);
check(
  "onBroadcast hands subscribers NO message data (public, forgeable topics)",
  /s\.onEvent\(\)/.test(shared) && /onEvent: \(\) => void/.test(shared) && !/onEvent\(\s*message/.test(shared)
);
check(
  "onBroadcast is reference-counted (removeChannel only once the last subscriber is gone)",
  /entry\.subs\.size > 0/.test(shared) && /removeChannel\(entry\.channel\)/.test(shared)
);
check(
  "the legacy room's :hosts / :requests listeners share the same helper",
  legacy.includes("onBroadcast(\n        `stream:${streamId}:hosts`") ||
    /onBroadcast\(\s*`stream:\$\{streamId\}:hosts`/.test(legacy)
);
check(
  "…and it opens no raw channel on those two topics any more",
  !/\.channel\(`stream:\$\{streamId\}:(hosts|requests)`\)/.test(legacy) &&
    /onBroadcast\(\s*`stream:\$\{streamId\}:requests`/.test(legacy)
);
{
  const at = room.indexOf("const MAX_WAIT_MS = ");
  const effect = at > 0 ? room.slice(at, at + 2600) : "";
  check(
    "the refetch schedule has a max wait (a steady event stream cannot starve it)",
    /burstStart \+ MAX_WAIT_MS - now/.test(effect)
  );
  check(
    "one read in flight at a time, plus one follow-up",
    /if \(running\) \{\s*again = true;/.test(effect)
  );
  check(
    "a channel (re)join and a visible tab both trigger a catch-up read",
    (effect.match(/onSubscribed: schedule/g) ?? []).length === 3 &&
      /visibilitychange/.test(effect)
  );
}
{
  const hyd = handlerBody(room, "hydrateStage");
  const guardAt = hyd.indexOf("if (seq <= hydrateApplied.current) return;");
  const firstSet = hyd.search(/\bset[A-Z][A-Za-z]*\(/);
  check(
    "hydrateStage applies a read only if nothing newer has been applied",
    /const seq = \+\+hydrateSeq\.current/.test(hyd) && guardAt > 0 && firstSet > guardAt
  );
  check(
    "a listener does not send the guaranteed-403 moderation read",
    /rows\.some\(\(h\) => h\?\.userId === viewerId\)/.test(hyd)
  );
}
for (const h of ["acceptRequest", "declineRequest", "toggleSpeakRequest", "removeFromStage"]) {
  const body = handlerBody(room, h);
  const n = (body.match(/invalidateHydrates\(\)/g) ?? []).length;
  // Once at the tap (drops reads that started before it) and again before
  // each follow-up read (drops reads that started before the commit).
  check(`${h} invalidates reads at the tap AND before its follow-up read`, n >= 2, `found ${n}`);
}
{
  const toggle = handlerBody(room, "toggleSpeakRequest");
  check(
    "an older Request-to-Speak tap cannot undo a newer one",
    /const gen = \+\+speakGen\.current/.test(toggle) &&
      /id && gen === speakGen\.current \? \[id\] : \[\]/.test(toggle)
  );
}
check(
  "a hung read releases the single-flight guard after HOLD_MS",
  /const HOLD_MS = \d+/.test(room) && /Promise\.race\(\[\s*hydrateRef\.current\(\),/.test(room)
);
check(
  "a force-muted speaker learns it from the moderation read's 403 (their own row only)",
  /modRes\.status === 403 &&\s*rows\.some\(\(h\) => h\?\.userId === viewerId\)\s*\)\s*\{[\s\S]{0,600}mutedIds\.add\(viewerId\)/.test(room)
);
check(
  "only the latest Request-to-Speak tap attaches its id to the optimistic row",
  /if \(id && gen === speakGen\.current\)\s*setSpeakRequests/.test(room)
);
check(
  "the invitee is told to reopen only when they were already in the space",
  /const wasInSpace =/.test(toast) && /if \(wasInSpace && \(live === "failed" \|\| live === "not_configured"\)\)/.test(toast)
);
check(
  "a promoted speaker without a live grant is told to reopen, not that they're a listener",
  /micNotice === MIC_COPY\.notPermitted && myStageRow/.test(room) &&
    /\{shownMicNotice && \(/.test(room) &&
    /onStageNoGrant:/.test(read("src/components/liveroom/audioCopy.ts"))
);
check(
  "the bridge forwards LiveKit reconnects and permission changes as a resync",
  /RoomEvent\.Reconnected, onReconnected/.test(bridge) &&
    /RoomEvent\.ParticipantPermissionsChanged, onPermissions/.test(bridge) &&
    /onResync=\{requestRefetch\}/.test(room)
);
// livekit-client fires ParticipantPermissionsChanged for every JOIN (first
// info: undefined → set). Resyncing on that made each join refetch on every
// client in the room.
check(
  "…but only on a real publish-right CHANGE, never on a join's first info",
  /if \(prev && prev\.canPublish !== participant\?\.permissions\?\.canPublish\)\s*resync\(\)/.test(bridge)
);
check(
  "connect and reconnect report the roster at once (no 0-listener flash)",
  /RoomEvent\.Connected, flushNow/.test(bridge) && /const onReconnected = \(\) => \{\s*flushNow\(\);/.test(bridge)
);
check(
  "the bridge reports at most once a second",
  Number(/const COALESCE_MS = (\d+)/.exec(bridge)?.[1] ?? 0) >= 1000
);
check(
  "grid tiles are memoized by content",
  /const GridTile = memo\(\s*SpeakerTile/.test(read("src/components/liveroom/stage/SpeakerGrid.tsx")) &&
    /<GridTile/.test(read("src/components/liveroom/stage/SpeakerGrid.tsx")) &&
    /onTapUser=\{onTapUser\}/.test(room)
);

// ─────────────────────────────────────────────────────────────────────────
section("§5  The invitee can accept from inside the room, and stays in it");

{
  const zs = [...controller.matchAll(/z-\[(\d+)\]/g)].map((m) => Number(m[1]));
  const maxController = Math.max(0, ...zs);
  const toastZ = Number(/fixed[^"]*\bz-\[(\d+)\]/.exec(toast)?.[1] ?? 0);
  check(
    `the invite toast (z-[${toastZ}]) sits above every room surface (max z-[${maxController}])`,
    toastZ > maxController
  );
}
check(
  "the toast is a dialog-type role, which the docked room's outside-tap rule exempts",
  /role="alertdialog"/.test(toast) && /\[role="alertdialog"\]/.test(controller)
);
{
  const pushes = [...toast.matchAll(/router\.push\(/g)].length;
  const goTo = handlerBody(toast.replace(/\n  function goToSpace/, "\n  const goToSpace = "), "goToSpace");
  check(
    "accept opens the space through the live-room controller",
    /goToSpace\(invite\.streamId\)/.test(toast) &&
      /if \(liveRoom\)/.test(goTo) &&
      /liveRoom\.openRoom\(/.test(goTo) &&
      pushes === 1 &&
      goTo.indexOf("router.push(") > goTo.indexOf("if (liveRoom)")
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§5b  Server routes settle requests and refuse double promotion");

{
  const promote = read("src/app/api/streams/[id]/requests/[reqId]/route.ts");
  const patch = promote.slice(promote.indexOf("export async function PATCH"));
  check(
    "PATCH promote refuses a request that is not PENDING",
    /reqRow\.status !== "PENDING"[\s\S]{0,120}ALREADY_RESOLVED/.test(patch)
  );
  check(
    "PATCH promote settles ALL the person's PENDING rows as PROMOTED (never CANCELED)",
    /updateMany\(\{\s*where: \{ streamId: id, userId: reqRow\.userId, status: "PENDING" \},\s*data: \{ status: "PROMOTED"/.test(patch)
  );
  check(
    "PATCH promote answers an already-seated person without a second StreamHost row",
    /hosts\.some\(\(h\) => h\.userId === reqRow\.userId\)/.test(patch) &&
      /code === "P2002"[\s\S]{0,400}onSlot \? "STAGE_CHANGED" : "ALREADY_HOST"/.test(patch)
  );
  const accept = read("src/app/api/streams/[id]/cohost-invites/[inviteId]/route.ts");
  check(
    "accepting an invite settles the invitee's PENDING requests in the same transaction",
    (accept.match(/settleOpenRequests\(\)/g) ?? []).length === 2 &&
      /where: \{ streamId: id, userId: me\.id, status: "PENDING" \}/.test(accept)
  );
  const invite = read("src/app/api/streams/[id]/cohost-invites/route.ts");
  check(
    "inviting a userId that names nobody is a 404, not a foreign-key 500",
    /USER_NOT_FOUND/.test(invite)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§5c  No local-only host transfer in a real space");

check(
  "handOff refuses in a real space",
  /const handOff = [^\n]*\n\s*if \(moderationLive\) return;/.test(room) ||
    /if \(moderationLive\) return;\s*const target = stage\.find/.test(room)
);
check(
  "Host Info hides Transfer / Hand Off in a real space",
  /canHandOff=\{!moderationLive\}/.test(room) &&
    /\{canHandOff && \(/.test(read("src/components/liveroom/host/HostInfoModal.tsx"))
);
check(
  "a room opened without meta falls back to the server's creator and title",
  /roomMeta\?\.hostUsername \?\?\s*serverCreator\?\.username/.test(room) &&
    /roomMeta\?\.title \?\? serverTitle \?\? "Live Room"/.test(room) &&
    !/serverCreator|serverTitle/.test(
      room.slice(room.indexOf("const viewerIsRoomHost ="), room.indexOf(";", room.indexOf("const viewerIsRoomHost =")))
    )
);

// ─────────────────────────────────────────────────────────────────────────
section("§5d  A real space can be reached at all");

{
  const live = read("src/app/api/streams/live/route.ts");
  const body = live.slice(live.indexOf("streams: ["));
  const realAt = body.indexOf("...streams.map(");
  const fakeAt = body.indexOf("...fakeStreams");
  // Seven demo spaces used to come FIRST, filling the dock's six rows, so no
  // surface that opens the live room could show a real one.
  check(
    "/api/streams/live lists real spaces before the demo placeholders",
    realAt > 0 && fakeAt > realAt
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§5e  The creator can end a real space, and everyone leaves when it ends");

{
  // End used to be `endSpace={onClose}`: the surface closed, the row stayed
  // LIVE, the Max bot and egress kept running, the LiveKit room lived on.
  const end = handlerBody(room, "endSpace");
  const postAt = end.indexOf("/api/streams/${roomId}/end`");
  const okAt = end.search(/res\.ok/);
  const failAt = end.indexOf("sayBolt(");
  check(
    "End Space POSTs /api/streams/[id]/end in a real space",
    postAt > 0 &&
      /if \(!moderationLive \|\| !roomId \|\| !viewerIsRoomHost\) \{\s*onClose\?\.\(\);\s*return;\s*\}/.test(end) &&
      /method: "POST"/.test(end.slice(postAt))
  );
  check(
    "…closes only on a settled answer, and stays open with a notice otherwise",
    okAt > postAt &&
      failAt > okAt &&
      (end.match(/onClose\?\.\(\)/g) ?? []).length === 2 &&
      // (onEnded ?? onClose) is the success close; plain onClose is the demo
      // branch and the 403 leave.
      !/onClose/.test(end.slice(failAt))
  );
  check("the room hands that handler to the top bar's End", /endSpace=\{endSpace\}/.test(room) && !/endSpace=\{onClose/.test(room));

  // END IS ITS OWN BUTTON (founder 2026-10-19): out of the ⋯ menu, at the very
  // top-right edge of row 1, after the diamonds. Two taps, no modal: the first
  // turns it green, the second ends the space.
  const bar = read("src/components/liveroom/chrome/LiveTopBar.tsx");
  const diamondsAt = bar.search(/<DiamondCount\b/);
  const endAt = bar.search(/\{isCreator && endSpace && <EndSpaceButton onEnd=\{endSpace\} \/>\}/);
  check(
    "the creator's End renders at the right end of row 1, after the diamonds",
    diamondsAt > 0 && endAt > diamondsAt && bar.indexOf("<LiveTitleRowMenu") > endAt
  );
  check("the ⋯ menu no longer offers End Space", !/End Space/.test(bar));
  const btn = bar.slice(bar.indexOf("function EndSpaceButton"), bar.indexOf("function MetricDot"));
  check(
    "tap 1 only arms (turns green); tap 2 on the armed face ends the space",
    /if \(!armed\) \{[\s\S]{0,120}setArmed\(true\);\s*return;/.test(btn) &&
      /void Promise\.resolve\(onEnd\(\)\)/.test(btn) &&
      // Armed is a SOLID brand-green fill with black text (founder
      // 2026-10-19), not a tint.
      /armed\s*\?\s*"bg-green-400 text-black border-green-400/.test(btn) &&
      !/window\.confirm|confirm\(/.test(btn)
  );
  check(
    "an armed End falls back to charcoal on its own, and a double-tap cannot fire it",
    /setTimeout\(\(\) => setArmed\(false\), END_ARM_MS\)/.test(btn) &&
      /if \(performance\.now\(\) - armedAt\.current < END_GRACE_MS\) return;/.test(btn) &&
      // Time only: a click-count guard locks out slow double-click settings.
      !/e\.detail/.test(btn) &&
      /if \(e\.repeat && \(e\.key === "Enter" \|\| e\.key === " "\)\) e\.preventDefault\(\)/.test(btn)
  );
  check(
    "on phone widths (≤480px, every phone upright) End is a 26px rounded square with an X, not the label",
    /max-\[480px\]:w-\[26px\] max-\[480px\]:px-0 rounded-md/.test(btn) &&
      /<span className="max-\[480px\]:hidden">End<\/span>/.test(btn) &&
      /<X[\s\S]{0,80}className="hidden max-\[480px\]:block"/.test(btn)
  );
  // Phone widths drop the raw heart count (diamonds stand for hearts at
  // 25:1) and keep diamonds; the "+N" burst re-anchors on diamonds.
  check(
    "on phone widths the heart counter (and its dot) hide, the diamond counter stays",
    /<MetricDot className="max-\[480px\]:hidden" \/>\s*<HeartCount\b/.test(bar) &&
      /text-pink-300 shrink-0 tabular-nums max-\[480px\]:hidden/.test(bar) &&
      !/DiamondCount[\s\S]{0,400}max-\[480px\]:hidden/.test(bar.slice(bar.indexOf("const DiamondCount")))
  );
  check(
    "no heart \"+N\" burst while the heart counter is hidden (it collided with the diamond \"+1\")",
    /if \(!hrt \|\| hrt\.getClientRects\(\)\.length === 0\) return;/.test(
      read("src/components/liveroom/chrome/TopBarRewardFx.tsx")
    )
  );
  check(
    "End overhangs row 1 instead of making it taller (the creator's title and video stay put)",
    /"shrink-0 -my-\[3px\] h-\[26px\]/.test(btn)
  );
  check(
    "a narrow row truncates the identity instead of running it under the counts",
    /min-w-0 ml-\[15px\] overflow-x-clip/.test(bar) &&
      /className="min-w-0 truncate font-extrabold tracking-wide leading-none text-\[14px\]/.test(bar)
  );
}
check(
  "the room listens for `ended` on stream:<id> through onBroadcast",
  /onBroadcast\(\s*`stream:\$\{roomId\}`,\s*\["ended"\],/.test(room)
);
check(
  "…and leaves only once GET /api/streams/[id] confirms ENDED (the topic is forgeable)",
  /const confirmEnded = async \(\) => \{[\s\S]{0,200}?fetch\(`\/api\/streams\/\$\{roomId\}`, \{ cache: "no-store" \}\)[\s\S]{0,120}?if \(!res\.ok\) return;[\s\S]{0,200}?status !== "ENDED"\) return;[\s\S]{0,120}?catch \{\s*return;\s*\}\s*if \(disposed \|\| endingRef\.current\) return;[\s\S]{0,120}?\(onEndedRef\.current \?\? onCloseRef\.current\)\?\.\(\);/.test(room)
);

// END THAT LOOKS LIKE IT WORKED (founder 2026-10-19: "tapping green again does
// nothing — the space stays live"). The end DID land on the first green tap;
// the room just vanished with no word, the dock kept a stale LIVE card for up
// to 20 s, and reopening it put the host back in a dead room with a working
// End. Pinned: a confirmation, a close-for-good, refreshed lists, no reopen,
// no token for an ended space, and an idempotent /end.
{
  const end = handlerBody(room, "endSpace");
  check(
    "a successful End says so and closes the space for good (onEnded), not just the panel",
    /if \(res && \(res\.ok \|\| res\.status === 404\)\) \{\s*flashItemToast\("Space ended"\);\s*\(onEnded \?\? onClose\)\?\.\(\);/.test(end)
  );
  const ctl = read("src/components/liveroom/LiveRoomController.tsx");
  check(
    "the controller refuses to reopen a space that ended this session",
    /if \(endedIdsRef\.current\.has\(id\)\) \{[\s\S]{0,80}return;/.test(ctl) &&
      /onEnded=\{\(\) => closeEnded\(roomId\)\}/.test(ctl)
  );
  check(
    "…and refreshes every live list the moment one ends",
    /endedIdsRef\.current\.add\(id\);\s*close\(\);[\s\S]{0,240}reloadLiveSpaces\(\);\s*router\.refresh\(\);/.test(ctl)
  );
  check(
    "…and a refresh asked for mid-poll runs after that poll instead of being dropped",
    /if \(inFlight\) \{\s*if \(initial\) again = true;\s*return;\s*\}/.test(read("src/lib/liveSpaces/liveSpacesFeed.ts")) &&
      /finally \{\s*inFlight = false;\s*if \(again\) \{\s*again = false;\s*void load\(true\);/.test(read("src/lib/liveSpaces/liveSpacesFeed.ts"))
  );
  check(
    "no LiveKit token for an ENDED space",
    /if \(stream\.status === "ENDED"\)\s*return NextResponse\.json\(\{ error: "ENDED" \}, \{ status: 409 \}\);/.test(
      read("src/app/api/streams/[id]/token/route.ts")
    )
  );
  check(
    "/end is idempotent: a repeat end changes nothing (keeps the true endedAt)",
    /if \(stream\.status === "ENDED"\)\s*return NextResponse\.json\(\{ ok: true, alreadyEnded: true \}\);/.test(
      read("src/app/api/streams/[id]/end/route.ts")
    )
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§6  deriveLiveAudience / collectLiveRoster, executed");

const meta = (o: Record<string, unknown>) => JSON.stringify(o);
const P = (identity: string, m: Record<string, unknown> | string | null, kind = 0) => ({
  identity,
  name: null,
  metadata: typeof m === "string" || m === null ? m : meta(m),
  kind,
});

const raw = [
  P("max", { userId: "u_creator", isCreator: true, displayName: "Max" }),
  P("joiner", { userId: "u_joiner", displayName: "Joiner", avatarUrl: null }),
  P("joiner", { userId: "u_joiner", displayName: "Joiner (tab 2)" }),
  P("speaker", { userId: "u_speaker" }),
  P("max-ai", { userId: "max-ai" }),
  P("ghost", null),
  P("garbage", "{not json"),
  P("obs", { userId: "u_obs" }, 1),
  P("viewer", { userId: "u_viewer" }),
];
const rows = collectLiveRoster(raw);
const ids = rows.map((r) => r.userId);
check("Max AI is never a row", !ids.includes("max-ai"));
check("sessions without a metadata userId are dropped", !rows.some((r) => r.username === "ghost" || r.username === "garbage"));
check("non-STANDARD sessions (ingress) are dropped", !ids.includes("u_obs"));
check("two sessions of one account give one row", ids.filter((i) => i === "u_joiner").length === 1);
check(
  "the row carries the server's identity, not a guess",
  rows.find((r) => r.userId === "u_joiner")?.username === "joiner"
);
check(
  "rows come back in a stable order",
  JSON.stringify(ids) === JSON.stringify(collectLiveRoster([...raw].reverse()).map((r) => r.userId))
);
check("the change key moves when someone joins", liveRosterKey(rows) !== liveRosterKey(rows.slice(1)));
check("readLiveParticipant refuses an empty identity", readLiveParticipant({ identity: "" }) === null);

const viewer: MobileHost = {
  userId: "u_viewer",
  username: "viewer",
  displayName: "Viewer",
  avatarUrl: null,
  isCreator: false,
  badges: [],
};
const hostViewer: MobileHost = { ...viewer, userId: "u_creator", username: "max", isCreator: true };

// The HOST's screen.
const hostAud = deriveLiveAudience({
  live: rows,
  creatorId: "u_creator",
  roomHostUsername: null,
  stageIds: new Set(["u_speaker"]),
  viewer: hostViewer,
  isHost: true,
  currentHostId: "u_creator",
});
const hostIds = hostAud.map((a) => a.userId);
check("host's list: the joiner is a listener", hostIds.includes("u_joiner"));
check("host's list: the host is not a listener", !hostIds.includes("u_creator"));
check("host's list: the stage is not in the audience", !hostIds.includes("u_speaker"));
check("host's list: no fixture ids", !hostIds.some((i) => i.startsWith("u-")));
check("host's list: every row is a listener", hostAud.every((a) => a.isCreator === false));

// The creator is dropped by creatorId too, even if the flag were missing.
const noFlag = deriveLiveAudience({
  live: [{ userId: "u_creator", username: "max", displayName: null, avatarUrl: null, isCreator: false }],
  creatorId: "u_creator",
  roomHostUsername: null,
  stageIds: new Set(),
  viewer,
  isHost: false,
  currentHostId: "room-host:max",
});
check("the creator is dropped by creatorId", !noFlag.some((a) => a.userId === "u_creator"));
const byHandle = deriveLiveAudience({
  live: [{ userId: "u_creator", username: "max", displayName: null, avatarUrl: null, isCreator: false }],
  creatorId: null,
  roomHostUsername: "max",
  stageIds: new Set(),
  viewer,
  isHost: false,
  currentHostId: "room-host:max",
});
check("the room host is dropped by handle before hydrate", !byHandle.some((a) => a.userId === "u_creator"));

// A LISTENER's screen.
const listenerAud = deriveLiveAudience({
  live: rows,
  creatorId: "u_creator",
  roomHostUsername: "max",
  stageIds: new Set(["u_speaker"]),
  viewer,
  isHost: false,
  currentHostId: "room-host:max",
});
const lIds = listenerAud.map((a) => a.userId);
check("listener's list: the viewer appears exactly once", lIds.filter((i) => i === "u_viewer").length === 1);
check("listener's list: the viewer's own tile comes first", lIds[0] === "u_viewer");
check("listener's list: other joiners appear", lIds.includes("u_joiner"));
check("listener's list: host and stage are not listeners", !lIds.includes("u_creator") && !lIds.includes("u_speaker"));

// Promoted: the viewer is on stage and leaves the audience.
const promoted = deriveLiveAudience({
  live: rows,
  creatorId: "u_creator",
  roomHostUsername: "max",
  stageIds: new Set(["u_viewer"]),
  viewer,
  isHost: false,
  currentHostId: "room-host:max",
});
check("a promoted viewer is not in the audience", !promoted.some((a) => a.userId === "u_viewer"));

// LiveKit disconnected: the listener still sees themself, the host sees nobody.
const empty: LiveParticipantRow[] = [];
check(
  "with no session the listener still has their own tile",
  deriveLiveAudience({ live: empty, creatorId: null, roomHostUsername: "max", stageIds: new Set(), viewer, isHost: false, currentHostId: "room-host:max" }).length === 1
);
check(
  "with no session the host's list is empty, not padded",
  deriveLiveAudience({ live: empty, creatorId: "u_creator", roomHostUsername: null, stageIds: new Set(), viewer: hostViewer, isHost: true, currentHostId: "u_creator" }).length === 0
);

// ─────────────────────────────────────────────────────────────────────────
section("§7  onBroadcast, executed against an in-memory channel");

void (async () => {
  type Handler = (m: unknown) => void;
  type StatusCb = (s: string) => void;
  const channels = new Map<string, { handlers: Handler[]; status: StatusCb[]; removed: boolean }>();
  let created = 0;
  let removed = 0;
  const fakeClient = {
    channel(topic: string) {
      // Same rule as realtime-js: one channel per topic per client.
      let ch = channels.get(topic);
      if (!ch || ch.removed) {
        ch = { handlers: [], status: [], removed: false };
        channels.set(topic, ch);
        created += 1;
      }
      const c = ch;
      const api = {
        on(_t: string, _f: unknown, h: Handler) {
          c.handlers.push(h);
          return api;
        },
        subscribe(cb: StatusCb) {
          c.status.push(cb);
          return api;
        },
        __c: c,
      };
      return api;
    },
    async removeChannel(api: { __c: { removed: boolean } }) {
      api.__c.removed = true;
      removed += 1;
      return "ok";
    },
  };
  const mod = await import("../src/lib/realtime/sharedBroadcast");
  mod.__setBroadcastClientFactoryForTests(() => fakeClient as never);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const emit = (topic: string, event: string) =>
    channels.get(topic)?.handlers.forEach((h) => h({ type: "broadcast", event, payload: { evil: true } }));
  const join = (topic: string) => channels.get(topic)?.status.forEach((cb) => cb("SUBSCRIBED"));

  const T = "stream:x:hosts";
  const got: string[] = [];
  const args: number[] = [];
  const offA = mod.onBroadcast(T, ["host_added"], (...a: unknown[]) => { got.push("A"); args.push(a.length); }, { onSubscribed: () => got.push("A:sub") });
  const offB = mod.onBroadcast(T, "*", () => got.push("B"));
  check("two subscribers on one topic share ONE channel", created === 1);
  join(T);
  check("a (re)join reaches the subscriber that asked for it", got.includes("A:sub"));
  emit(T, "host_added");
  emit(T, "request_created");
  check("events fan out by name; '*' gets everything", got.filter((x) => x === "A").length === 1 && got.filter((x) => x === "B").length === 2);
  check("callbacks receive no message data", args.every((n) => n === 0));
  offA();
  emit(T, "host_added");
  check("one subscriber leaving does not deafen the other", got.filter((x) => x === "B").length === 3 && removed === 0);
  const lateSub: string[] = [];
  const offC = mod.onBroadcast(T, ["host_added"], () => {}, { onSubscribed: () => lateSub.push("C:sub") });
  check("a late subscriber on a joined channel is told at once", lateSub.length === 1 && created === 1);
  offB();
  offC();
  check("the channel outlives its last subscriber briefly (no churn on remount)", removed === 0);
  const offD = mod.onBroadcast(T, ["host_added"], () => {});
  await sleep(1100);
  check("a quick re-subscribe keeps the same channel", created === 1 && removed === 0);
  offD();
  await sleep(1100);
  check("the channel is removed once the last subscriber has been gone a moment", removed === 1);
})()
  .then(() => {
    // ─────────────────────────────────────────────────────────────────────
    // After §7's async checks so the sections print in order.
    section("§8  The demo-room id contract, executed");
    // Every fixture a list can inject must classify as a demo room, or the
    // room opens it as a REAL space (token POST 404, empty roster) — and a
    // new fixture prefix is caught here, not in a tester's session.
    const fake = FAKE_LIVE_SPACES.map((s) => s.id);
    const mock = MOCK_LIVE_SPACES.map((s) => s.id);
    check(
      `every FAKE_LIVE_SPACES id is a demo id (${fake.length})`,
      fake.length > 0 && fake.every((id) => isDemoRoomId(id)),
      fake.filter((id) => !isDemoRoomId(id)).join(", ")
    );
    check(
      `every MOCK_LIVE_SPACES id is a demo id (${mock.length})`,
      mock.length > 0 && mock.every((id) => isDemoRoomId(id)),
      mock.filter((id) => !isDemoRoomId(id)).join(", ")
    );
    for (const id of ["space-x", "__demo_token_GOAT__", "sigma-live-goat"]) {
      check(`'${id}' is a demo id`, isDemoRoomId(id));
    }
    const cuid = "clz9k2m0x0000abcd1234efgh";
    check("a real stream id (a cuid) is not a demo id, and is listable", !isDemoRoomId(cuid) && isListableStreamId(cuid));
    check("null / undefined / '' are not demo ids", !isDemoRoomId(null) && !isDemoRoomId(undefined) && !isDemoRoomId(""));
    check(
      "the admin audio harness row is not a demo room but is never listable",
      !isDemoRoomId(TEST_AUDIO_SPACE_ID) && !isListableStreamId(TEST_AUDIO_SPACE_ID)
    );
  })
  .catch((e) => check("§7 / §8 ran without throwing", false, String(e)))
  .finally(() => {
    console.log(`\n${passes} passed, ${failures} failed`);
    if (failures > 0) process.exit(1);
  });
