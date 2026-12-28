// verify-go-live-graphic — the Go Live background graphic reaches the room
// (founder 2026-10-23, beta item 14).
//
// ── WHAT THIS IS ──
// "Go-live background graphic isn't carrying into the room — falls back to
// host avatar. The graphic added in the go-live flow should display at the
// top of the space until the host switches to chart or video."
// The graphic was saved (Stream.backgroundUrl), returned by GET
// /api/streams/[id], and then dropped on the client: the room meta had no
// slot for it, hydration never read it, and the stage drew the host PFP.
//
// ── WHAT THIS GATE PINS ──
//   §A  the field flows end to end under ONE name, backgroundUrl: the form
//       → POST /api/streams → the row → GET /api/streams/[id] → the room
//       meta (both openers) → hydration → ContentSlot → VideoPanel
//   §B  the room shows it until the host picks a content mode or a camera
//       turns on, and never over a live camera; the clip modal uses it
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:go-live-graphic

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = join(__dirname, "..");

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
function read(rel: string): string {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return "";
  return stripComments(readFileSync(abs, "utf8"), rel);
}

// ─────────────────────────────────────────────────────────────────────────
section("§A  One field, end to end");
{
  const composer = read("src/components/streams/NewStreamComposer.tsx");
  check("the Go Live form uploads to /api/upload/stream-bg and sends backgroundUrl on POST /api/streams", /\/api\/upload\/stream-bg/.test(composer) && /backgroundUrl: backgroundUrl \?\? undefined/.test(composer));
  const create = read("src/app/api/streams/route.ts");
  check("POST /api/streams accepts it and writes it (falling back to the creator's profile picture, then their banner)", /backgroundUrl: z\.string\(\)\.url\(\)\.nullable\(\)\.optional\(\)/.test(create) && /const resolvedBackgroundUrl =\s*data\.backgroundUrl\?\.trim\(\) \|\| user\.avatarUrl\?\.trim\(\) \|\| user\.bannerUrl\?\.trim\(\) \|\| null;/.test(create));
  const schema = readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8");
  check("Stream.backgroundUrl exists", /model Stream \{[\s\S]*?backgroundUrl\s+String\?/.test(schema));
  const meta = read("src/components/liveroom/LiveRoomController.tsx");
  check("LiveRoomMeta carries backgroundUrl", /interface LiveRoomMeta \{[\s\S]*?backgroundUrl\?: string \| null;/.test(meta));
  check("the Go Live opener passes the graphic it just uploaded into the room meta", /meta: \{[\s\S]*?backgroundUrl: backgroundUrl \?\? null,[\s\S]*?viewerIsHost: true,/.test(composer));
  const page = read("src/app/(app)/streams/[id]/page.tsx");
  check("/streams/[id] passes the row's graphic in the LIVE meta (not only the scheduled / ended card)", /<OpenLiveRoom[\s\S]*?backgroundUrl: s\.backgroundUrl,/.test(page));
  const room = read("src/components/liveroom/NewLiveRoomPreview.tsx");
  check("hydration reads stream.backgroundUrl from GET /api/streams/[id] (card and drawer openers get it too)", /setServerBackgroundUrl\(\s*typeof stream\?\.backgroundUrl === "string" && stream\.backgroundUrl/.test(room));
  check("the room resolves meta first, then the row", /const roomBackgroundUrl =\s*roomMeta\?\.backgroundUrl \?\? serverBackgroundUrl \?\? null;/.test(room));
  const slot = read("src/components/liveroom/content/ContentSlot.tsx");
  check("ContentSlot takes backgroundUrl and hands it to VideoPanel", /backgroundUrl\?: string \| null;/.test(slot) && /<VideoPanel[\s\S]*?backgroundUrl=\{backgroundUrl\}/.test(slot));
  check("VideoPanel draws the graphic (object-cover) instead of the host PFP", /\{backgroundUrl && !cameraOn \? \([\s\S]*?data-testid="liveroom-go-live-graphic"[\s\S]*?\) : host \? \(/.test(slot));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Until the host switches to chart or video");
{
  const room = read("src/components/liveroom/NewLiveRoomPreview.tsx");
  check("the graphic starts shown and is dismissed when the host picks a content mode", /const \[graphicDismissed, setGraphicDismissed\] = useState\(false\);/.test(room) && /const handlePickContentMode = \(next: ContentMode\) => \{[\s\S]*?setContentMode\(next\);\s*setGraphicDismissed\(true\);/.test(room));
  check("…and when a video participant turns on (a camera is video)", /setContentMode\("video"\);\s*setGraphicDismissed\(true\);/.test(room));
  check("…and never over the host's live camera", /backgroundUrl=\{\s*!graphicDismissed && !cameraOnIds\.has\(currentHost\.userId\)\s*\? roomBackgroundUrl\s*: null\s*\}/.test(room));
  const slot = read("src/components/liveroom/content/ContentSlot.tsx");
  check("VideoPanel ignores it while the camera is on", /\{backgroundUrl && !cameraOn \?/.test(slot));
  check("the clip modal uses the graphic as the space's cover, PFP as the fallback", /backgroundUrl: roomBackgroundUrl \?\? currentHost\.avatarUrl \?\? null,/.test(room));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
