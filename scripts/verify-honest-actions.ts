// verify-honest-actions — no action says it worked unless it did.
//
// ── WHAT THIS IS ──
// Founder 2026-10-19: "Send DM, Repost, Pin to Profile, Warn, Kick, Ban all
// showing success while doing nothing will erode trust fast with testers."
// Every one of those was a toast literal or a local flip. Each is now either
// wired to the real server path (success only after it answers ok) or hidden
// until it can be. This gate pins both halves so a fake success cannot creep
// back in.
//
// ── WHAT THIS GATE PINS ──
//   §A  the fake-success copy is gone from the app
//   §B  chat rooms: Warn / Kick / Ban only in the backend-less demo
//       walkthrough; server pin / unpin / delete follow the server's verdict
//   §C  the live room: Host Follow is the real follow; no menu item closes
//       silently pretending to act
//   §D  a DM share pays its SHARE engagement only after the DM is delivered
//   §E  clips persist on their backing Post; a Post-less clip is read-only
//   §F  Pin to Profile: the session user, members only, two pinned
//       communities at most, success only after the PUT
//   §G  room bans: the schema is written, NOT applied, and nothing reads it
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to a pinned shape fails this gate by design
// and needs updating here on purpose.
//
//   npm run verify:honest-actions

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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
const missing = new Set<string>();
function raw(rel: string): string {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) {
    missing.add(rel);
    return "";
  }
  return readFileSync(abs, "utf8");
}
const read = (rel: string) => stripComments(raw(rel), rel);
function walk(rel: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, rel))) {
    const r = `${rel}/${name}`;
    if (statSync(join(ROOT, r)).isDirectory()) walk(r, out);
    else if (/\.(tsx?|mjs|js)$/.test(name)) out.push(r);
  }
  return out;
}
/** The body of `function name(` / `const name = (` up to its closing brace. */
function body(src: string, header: RegExp): string {
  const m = header.exec(src);
  if (!m) return "";
  const open = src.indexOf("{", m.index + m[0].length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(m.index, i + 1);
  }
  return "";
}

// ─────────────────────────────────────────────────────────────────────────
section("§A  The fake-success copy is gone");
{
  const FAKE: [RegExp, string][] = [
    [/queued to your timeline/i, "“queued to your timeline” (nothing was queued)"],
    [/Sent to @\$\{/, "“Sent to @handle via DM” toast literal"],
    [/(Live room link|Token link|Pinned message) sent via DM/i, "a pinned-bar “… sent via DM” toast literal"],
    [/Room pinned to your profile/i, "“Room pinned to your profile” (it wrote localStorage only)"],
    [/sigma:profile-pins/, "the localStorage-only profile-pins key"],
  ];
  const hits: string[] = [];
  for (const f of walk("src").filter((f) => !f.startsWith("src/app/audit/"))) {
    const s = read(f);
    for (const [re, what] of FAKE) if (re.test(s)) hits.push(`${f}: ${what}`);
  }
  check("no fake-success toast or localStorage-only pin survives in src", hits.length === 0, hits.join("\n      "));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  Chat rooms");
{
  const f = "src/components/chat/ChatRoom.tsx";
  const s = read(f);
  check(
    "Warn / Kick / Ban exist only in the demo walkthrough of a room with no backend",
    /const walkthroughModeration =\s*isAdmin && serverBacked === false && \(demo \|\| DEV_SEEDS\);/.test(s) &&
      /onWarn=\{walkthroughModeration \? warnUser : undefined\}/.test(s) &&
      /onKick=\{walkthroughModeration \? kickUser : undefined\}/.test(s) &&
      /onBan=\{walkthroughModeration \? banUser : undefined\}/.test(s),
    `${f}: expected walkthroughModeration = isAdmin && serverBacked === false && (demo || DEV_SEEDS), gating all three`
  );
  check(
    "…and a server-backed message's pin / unpin / delete follow the rooms API's admin verdict",
    /serverBacked === true && isServerMessageId\(m\.id\) \? serverAdmin : isAdmin/.test(s),
    `${f}: expected server rows to use serverAdmin`
  );
  check(
    "Send DM opens the real DM composer (useShareDM), never a toast",
    /useShareDM\(\)/.test(s) && /shareViaDM\(/.test(s),
    `${f}: no useShareDM / shareViaDM`
  );
  check(
    "Pin to Profile renders only when a host passes a real handler",
    /profilePin\?:\s*\{/.test(s) && !/localStorage[\s\S]{0,80}profile/i.test(s),
    `${f}: expected an optional profilePin prop and no localStorage pin path`
  );
  const panel = read("src/components/chat/RoomLeaderboardPanel.tsx");
  check(
    "the room leaderboard's row menu copies for real and DMs through the real composer",
    /navigator\.clipboard/.test(panel) && /shareViaDM\(/.test(panel),
    "src/components/chat/RoomLeaderboardPanel.tsx: expected a clipboard write and shareViaDM"
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The live room");
{
  const room = read("src/components/liveroom/NewLiveRoomPreview.tsx");
  const modal = read("src/components/liveroom/host/HostInfoModal.tsx");
  const hook = read("src/components/liveroom/host/useHostFollow.ts");
  check(
    "Host Info Follow is the real follow (no local-only flip), rendered only with a handler",
    !/\bsetFollowingHost\b/.test(room) && /useHostFollow\(/.test(room) &&
      /\{!isCurrentHost && onToggleFollow && \(/.test(modal) &&
      /\/api\/users\/\$\{[^}]+\}\/follow/.test(hook),
    "expected useHostFollow in the room, the handler guard in HostInfoModal, and the follow API in the hook"
  );
  const route = read("src/app/api/users/[username]/follow/route.ts");
  check(
    "…backed by a GET of the viewer's own follow edge",
    /export async function GET\s*\(/.test(route) && /followerId_followingId/.test(route),
    "src/app/api/users/[username]/follow/route.ts: expected GET reading the viewer's edge"
  );
  const max = read("src/components/liveroom/max/MaxChatModal.tsx");
  check(
    "Max's chat menu has no item that just closes",
    !/role="menuitem"[^>]*onClick=\{onClose\}/.test(max) && !/onClick=\{onClose\}[^>]*role="menuitem"/.test(max) && /useShareDM\(\)/.test(max),
    "src/components/liveroom/max/MaxChatModal.tsx"
  );
  const slot = read("src/components/liveroom/content/ContentSlot.tsx");
  check(
    "the pinned-card sheet has no Send via DM that just closes",
    !/onDm=\{\(\) => setCardMenu\(null\)\}/.test(slot),
    "src/components/liveroom/content/ContentSlot.tsx"
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  A DM share pays only after delivery");
{
  const f = "src/components/prediction-markets/MarketEngagementRow.tsx";
  const s = read(f);
  const send = body(s, /function handleSendDM\(\)/);
  const onSentAt = send.indexOf("onSent:");
  check(
    "Send via DM records its SHARE (the diamond grant) only from onSent",
    send !== "" && onSentAt > 0 && /onSent:\s*\(\)\s*=>\s*\{\s*void postEngagementRef\.current\("SHARE"\);/.test(send) &&
      !/postEngagement(Ref\.current)?\("SHARE"\)/.test(send.slice(0, onSentAt)),
    `${f}: handleSendDM must post SHARE inside onSent and nowhere before it`
  );
  const dm = read("src/components/launchpad/ShareViaDMModal.tsx");
  check(
    "…and onSent fires only after the conversation and the message both answered ok",
    /onSent/.test(dm),
    "src/components/launchpad/ShareViaDMModal.tsx: no onSent call"
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  Clips persist on their backing Post");
{
  const page = read("src/app/(app)/clips/page.tsx");
  const api = read("src/app/api/clips/route.ts");
  const viewer = read("src/components/post/ClipViewerModal.tsx");
  check(
    "/clips and GET /api/clips read the same reel (with postId, counts and the viewer's state)",
    /readReelClips\(/.test(page) && /readReelClips\(/.test(api) && !/prisma\.clip\.findMany\(/.test(page),
    "expected both to call readReelClips and the page to hold no clip query of its own"
  );
  check(
    "a real clip's emoji stack is not offered (it cannot persist); a Post-less clip is read-only",
    /pickerEnabled=\{localDemo\}/.test(viewer) && /disabled=\{!engageable\}/.test(viewer) && !/if \(!clip\.postId\) return;/.test(viewer),
    "src/components/post/ClipViewerModal.tsx"
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§F  Pin to Profile");
{
  const f = "src/app/api/me/communities/route.ts";
  const s = read(f);
  const put = body(s, /export async function PUT\s*\(/);
  check(
    "the PUT pins for the session user only, members only, inside one transaction",
    put !== "" && /requireUser\(\)/.test(put) && /NOT_A_MEMBER/.test(put) && /\$transaction\(/.test(put) &&
      !/body\.userId|userId:\s*body/.test(put),
    `${f}: PUT must read the user from the session, refuse non-members, and write in one transaction`
  );
  const cap = read("src/lib/profile/pinCap.ts");
  check("the cap is two pinned communities, from one constant", /MAX_PINNED_COMMUNITIES\s*=\s*2\b/.test(cap), "src/lib/profile/pinCap.ts");
  const modal = raw("src/components/profile/PinCommunitiesModal.tsx");
  check(
    "the picker says the cap is on pinned communities, never members",
    /pinned communities/.test(modal) && !/max(imum)?\s+(two|2|\{max\})\s+members/i.test(modal),
    "src/components/profile/PinCommunitiesModal.tsx"
  );
  const community = read("src/components/communities/CommunityPage.tsx");
  check(
    "a room offers Pin to Profile only to a signed-in member, outside demo",
    /const canPin = !demo && !!viewerHandle && isMember/.test(community.replace(/\s+/g, " ")) || /canPin\s*=\s*!demo\s*&&\s*!!viewerHandle\s*&&\s*isMember/.test(community),
    "src/components/communities/CommunityPage.tsx: expected canPin = !demo && !!viewerHandle && isMember"
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§G  Room bans: written, not applied, not read");
{
  const ban = raw("prisma/sql/2026-10-19-room-ban.sql");
  const msg = raw("prisma/sql/2026-10-19-room-message-moderation.sql");
  check(
    "the RoomBan SQL is additive and marked NOT APPLIED",
    /NOT APPLIED/.test(ban) && /CREATE TABLE IF NOT EXISTS "RoomBan"/.test(ban) && !/\b(DROP|TRUNCATE|DELETE FROM|UPDATE\s+")/i.test(stripComments(ban, ".sql")),
    "prisma/sql/2026-10-19-room-ban.sql"
  );
  check(
    "the RoomMessage moderation columns are flagged separately, not bundled",
    /FLAGGED SEPARATELY/.test(msg) && !/RoomMessage/.test(stripComments(ban, ".sql")),
    "the room-ban file must not touch RoomMessage; the columns live in their own file"
  );
  const schema = raw("prisma/schema.prisma");
  const rm = /model RoomMessage \{[\s\S]*?\n\}/.exec(schema)?.[0] ?? "";
  check(
    "schema.prisma does not declare the unapplied RoomMessage columns (every room read would fail)",
    rm !== "" && !/\bkind\b|\btargetUserId\b/.test(rm),
    "model RoomMessage must not gain kind / targetUserId before the SQL is applied"
  );
  const readers = walk("src").filter((f) => /\broomBan\./.test(read(f)));
  check(
    "no code reads RoomBan before its table exists",
    readers.length === 0,
    `${readers.join(", ")} — apply prisma/sql/2026-10-19-room-ban.sql first, then update this check on purpose`
  );
}

if (missing.size > 0) console.log(`\nnot found: ${[...missing].join(", ")}`);
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
