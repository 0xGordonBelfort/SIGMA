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
//   §B  chat rooms: the walkthrough's local Warn / Kick / Ban only in a
//       backend-less demo room; a server room's Warn / Kick / Ban are the
//       rooms API's PATCH (moderateRoomMessage, never a local system line),
//       offered only to the server's admin on someone else's real row, Kick
//       never in a collection room; notices render as system lines; a banned
//       or removed viewer gets a final state; a member the gate refuses
//       after sync is told and the room asks again (never a frozen feed);
//       "You were removed" only when the owner's notice was seen; moderation
//       only while the viewer is known, one at a time, a second tap told to
//       wait; the owner's Banned users sheet drops a row only after the
//       unban answers ok (or NOT_FOUND: no live ban), on whatever list
//       shows; server pin / unpin / delete follow the server's verdict; a
//       signed-out read of a room with no entity is a 404, not a 401
//   §C  the live room: Host Follow is the real follow; no menu item closes
//       silently pretending to act
//   §D  a DM share pays its SHARE engagement only after the DM is delivered
//   §E  clips persist on their backing Post; a Post-less clip is read-only
//   §F  Pin to Profile: the session user, members only, two pinned
//       communities at most, success only after the PUT
//   §G  room bans: the schema is applied additively and declared to match
//   §J  comment threads never serve a blocked author's reply, and an empty
//       filtered thread never says nobody replied
//   §H  EXECUTED: the chat send model's pure helpers, on concrete rows —
//       no message looks delivered unless the server has it, nothing typed
//       vanishes, nothing shows twice, a deleted copy takes its send with it,
//       a reply to a copy-delivered send stays threaded, each settle shows
//       only what it may, a send's clientId pairs its row exactly (and a
//       Retry reuses it, so it never lands twice), moderation notices render
//       as system lines and a ban takes the person's history with it (and
//       every quote of it, and every later page's copy of it), a deleted
//       send never comes back as an empty row or a Retry, a Retry waiting
//       in line takes its own row, and none of it touches storage
//   §I  quick wins: a repost / quote of a post refuses a block (403 BLOCKED)
//       and a post the viewer may not read (404) before the write, and every
//       caller says so instead of a silent snap-back or a raw code; the clip
//       comments sheet reads and posts its backing Post's thread (a comment
//       shows as sent only after the route answers ok), a Post-less clip is
//       read-only, and the rail shows the Post's real reply count
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to a pinned shape fails this gate by design
// and needs updating here on purpose.
//
//   npm run verify:honest-actions

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import type { ChatMessageVM } from "../src/lib/chat/store";
import type { ServerRoomMessage } from "../src/lib/chat/serverSync";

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
  // `settled === "local"`, not `serverBacked === false`: a room this session
  // may not READ (no-access) is not server-backed either, and it has a
  // backend — a kick there was a stored, shown, fake success.
  // Updated on purpose 2026-10-20 (room moderation): the walkthrough's three
  // local handlers stay local-only; a server room's Warn / Kick / Ban are a
  // second, server-backed arm of the same props.
  check(
    "the walkthrough's local Warn / Kick / Ban exist only in the demo layer of a room with no backend",
    /const walkthroughModeration =\s*isAdmin && settled === "local" && \(demo \|\| DEV_SEEDS\);/.test(s) &&
      /onWarn=\{walkthroughModeration \? warnUser : serverMod \? warnOnServer : undefined\}/.test(s) &&
      /onKick=\{walkthroughModeration \? kickUser : serverMod && kickApplies \? kickOnServer : undefined\}/.test(s) &&
      /onBan=\{walkthroughModeration \? banUser : serverMod \? banOnServer : undefined\}/.test(s) &&
      ["warnUser", "kickUser", "banUser"].every((h) => (s.match(new RegExp(`\\b${h}\\b`, "g")) ?? []).length === 2),
    `${f}: expected walkthroughModeration = isAdmin && settled === "local" && (demo || DEV_SEEDS) in front of each prop, and warnUser / kickUser / banUser used nowhere else`
  );
  const onServer = body(s, /const moderateOnServer = async \(/);
  const okAt = onServer.search(/if \(!res\.ok\) \{\s*showToast\(moderationFailureCopy\(action, res\.error, m\.handle\)\);\s*return;\s*\}/);
  check(
    "a server room's Warn / Kick / Ban are the rooms API's PATCH (moderateRoomMessage) — never post_system, never a local ban",
    onServer !== "" &&
      /const res = await moderateRoomMessage\(roomKey, m\.id, action\);/.test(onServer) &&
      !/post_system\(|banRoomUser|appendRoomMessage|setLocalRows|setNoticeList/.test(onServer) &&
      /const warnOnServer = \(m: ChatMessageVM\) => void moderateOnServer\(m, "warn"\);/.test(s) &&
      /const kickOnServer = \(m: ChatMessageVM\) => void moderateOnServer\(m, "kick"\);/.test(s) &&
      /const banOnServer = \(m: ChatMessageVM\) => void moderateOnServer\(m, "ban"\);/.test(s),
    `${f}: moderateOnServer must await moderateRoomMessage(roomKey, m.id, action) and write nothing local`
  );
  check(
    "…success only after the PATCH answers ok: the refusal says why and returns before the server's notice joins the feed",
    okAt > onServer.indexOf("await moderateRoomMessage(") &&
      onServer.search(/commitFeed\(\(f\) => receivePoll\(f, \[notice\], viewerRef\.current\)\)/) > okAt &&
      onServer.search(/dropAuthorRows\(/) > okAt,
    `${f}: moderateOnServer's !res.ok return must come before any feed change`
  );
  const canMod = /const canModerateServerRow = \(m: ChatMessageVM\) =>[\s\S]*?;\n/.exec(s)?.[0] ?? "";
  check(
    "…offered only to the server's admin, on a confirmed server row that is someone else's message and not a notice; Kick never in a collection room",
    /serverBacked === true &&\s*serverAdmin &&\s*isServerMessageId\(m\.id\) &&\s*m\.status === undefined &&\s*!m\.system &&\s*!m\.notice &&\s*!m\.mine &&\s*viewerLc !== null &&/.test(canMod) &&
      /const canDmAuthor = \(m: ChatMessageVM\) =>\s*viewerLc !== null &&/.test(s) &&
      /const serverMod = canModerateServerRow\(m\);/.test(s) &&
      /const kickApplies = !roomKey\.startsWith\("col-"\);/.test(s),
    `${f}: canModerateServerRow / serverMod / kickApplies (and never while the viewer's handle is unknown — every row would read as someone else's)`
  );
  // Updated on purpose 2026-10-20 (S2-client-moderation-8): a second
  // Warn / Kick / Ban while one was out closed the menu and did nothing.
  check(
    "…one moderation at a time: while one is out the items are disabled, and a tap that gets through is told to wait — never dropped without a word",
    /if \(moderatingRef\.current\) \{\s*showToast\("Wait for the last moderation to finish, then try again\."\);\s*return;\s*\}/.test(onServer) &&
      /moderatingRef\.current = true;\s*setModerating\(true\);/.test(onServer) &&
      /finally \{\s*moderatingRef\.current = false;\s*setModerating\(false\);\s*\}/.test(onServer) &&
      /moderationBusy=\{serverMod && moderating\}/.test(s) &&
      (s.match(/(?<!-)disabled=\{moderationBusy\}/g) ?? []).length === 3 &&
      (s.match(/aria-disabled=\{moderationBusy\}/g) ?? []).length === 3,
    `${f}: moderateOnServer's busy branch, the moderating state and the three disabled items`
  );
  check(
    "…and the PATCH's answer is read, never a bare boolean (pin / unpin / delete included)",
    /export async function moderateRoomMessage\([\s\S]*?\): Promise<RoomModerationOutcome>/.test(read("src/lib/chat/serverSync.ts")) &&
      !/const ok = await moderateRoomMessage\(/.test(s) && (s.match(/if \(!res\.ok\) \{/g) ?? []).length >= 3,
    "src/lib/chat/serverSync.ts / ChatRoom.tsx: moderateRoomMessage must return its outcome, and every caller must branch on res.ok"
  );
  const sys = /if \(m\.system\) \{[\s\S]*?\n  \}/.exec(s)?.[0] ?? "";
  check(
    "a notice renders as a system line, tinted by its kind (vmFromServerMessage maps kind → system; executed in §H15)",
    /data-notice=\{m\.notice\}/.test(sys) && /m\.notice === "ban" \|\| m\.notice === "kick"/.test(sys) &&
      /const notice = noticeKindOf\(m\);\s*if \(notice !== null\) \{/.test(read("src/lib/chat/serverSync.ts")),
    `${f}: MessageRow's system branch / serverSync's vmFromServerMessage`
  );
  check(
    "a banned viewer (403 BANNED on a first read, a later poll, a recheck or a send) and a removed one (403 MEMBERS_ONLY once the room was readable) get a final state — no feed, no composer",
    /if \(settled === "banned" \|\| settled === "removed"\) \{/.test(s) &&
      /if \(first === ROOM_BANNED\) \{[^}]*settleWith\("banned"\);/.test(s) &&
      /if \(read === ROOM_BANNED\) \{[^}]*settleWith\("banned"\);/.test(s) &&
      /if \(page === ROOM_BANNED\) \{[^}]*settleWith\("banned"\);/.test(s) &&
      /if \(read === ROOM_MEMBERS_ONLY && settledRef\.current === "server"\) \{[^}]*settleWith\("removed"\);/.test(s) &&
      /if \(error === "BANNED"\) \{\s*settleWith\("banned"\);/.test(s) &&
      /return x === ROOM_MEMBERS_ONLY \|\| x === ROOM_GATE_NOT_MET \? ROOM_NO_ACCESS : x;/.test(s) &&
      /const first = firstRead\(await fetchRoomMessagesDetailed\(roomKey\)\);/.test(s),
    `${f}: the BANNED / MEMBERS_ONLY handling on every read path, and firstRead keeping a first MEMBERS_ONLY / GATE_NOT_MET plain no access`
  );
  // Updated on purpose 2026-10-20 (moderation review, S2-client-moderation-5):
  // a kicked community member who no longer holds the token reads 403
  // GATE_NOT_MET on every poll (members skip the gate; a former member does
  // not), so the kick notice is never read. That was a silently frozen feed
  // under an open composer.
  const tick = body(s, /const tick = async \(\) => \{/);
  check(
    "…a gate refusal after sync while the host says joined is the membership going (members skip the gate): the Join gate comes back, neutral copy, the poll stops and the room asks again as no-access — never a frozen feed under an open composer",
    /if \(read === ROOM_GATE_NOT_MET && settledRef\.current === "server" && joinedRef\.current\) \{\s*stopPoll\(\);\s*noteRemoval\(false\);\s*noAccess\(\);\s*return;\s*\}/.test(tick) &&
      /const inc = read === ROOM_MEMBERS_ONLY \|\| read === ROOM_GATE_NOT_MET \? ROOM_NO_ACCESS : read;/.test(tick) &&
      /if \(body\?\.error === "GATE_NOT_MET"\) return ROOM_GATE_NOT_MET;/.test(read("src/lib/chat/serverSync.ts")),
    `${f}: tick's ROOM_GATE_NOT_MET branch; serverSync's 403 GATE_NOT_MET → ROOM_GATE_NOT_MET (executed in §H16)`
  );
  check(
    "…a community kick (JOIN_REQUIRED while the host says joined, or a live kick / ban notice about the viewer) tells the host (onMembershipLost) and CommunityPage flips isMember",
    /if \(error === "JOIN_REQUIRED" && joinedRef\.current\) \{/.test(s) &&
      /onMembershipLostRef\.current\?\.\(\);/.test(s) &&
      /merge\(inc, viewerRef\.current, true\);/.test(s) &&
      /onMembershipLost=\{membershipLost\}/.test(read("src/components/communities/CommunityPage.tsx")) &&
      /function membershipLost\(\) \{\s*if \(!isMember\) return;\s*setIsMember\(false\);/.test(read("src/components/communities/CommunityPage.tsx")),
    `${f} / CommunityPage.tsx: the removal path`
  );
  // Updated on purpose 2026-10-20 (S2-client-moderation-6): the host's
  // "joined" can be stale (the dock remembers a join per browser, not per
  // account), so a refusal alone never claims the owner acted.
  const refused = /refusedRef\.current = \(id: string, error: string\) => \{[\s\S]*?\n  \};/.exec(s)?.[0] ?? "";
  check(
    "…\"You were removed from this chat\" only once this mount SAW a live kick / ban notice about the viewer; a JOIN_REQUIRED refusal or a gate refusal alone says the neutral \"not a member\"",
    /\[id\]: removalSeenRef\.current\s*\? "You were removed from this chat"\s*: "You're not a member of this chat — join to post",/.test(refused) &&
      /noteRemoval\(false\);/.test(refused) &&
      (s.match(/noteRemoval\(true\)/g) ?? []).length === 1 &&
      /raw\.target\?\.handle\.toLowerCase\(\) === me\s*\)\s*\)\s*\{\s*noteRemoval\(true\);/.test(s) &&
      /if \(seen\) removalSeenRef\.current = true;\s*setRemovedNote\(removalSeenRef\.current \? "removed" : "not-member"\);/.test(s) &&
      /\{removedNote === "removed"\s*\? "You were removed from this chat"\s*: "You're not a member of this chat"\}/.test(s) &&
      (s.match(/"You were removed from this chat"/g) ?? []).length === 3,
    `${f}: refusedRef's JOIN_REQUIRED copy, noteRemoval(seen), the composer band`
  );
  check(
    "CommunityPage's join says a ban is a ban (403 BANNED), never \"you no longer hold enough\"",
    /code === "BANNED"\s*\?\s*"You've been banned from this community's chat\."/.test(read("src/components/communities/CommunityPage.tsx")),
    "src/components/communities/CommunityPage.tsx: joinRefusal"
  );
  const sheet = read("src/components/chat/BannedUsersSheet.tsx");
  const unban = body(sheet, /async function unban\(b: RoomBanEntry\) \{/);
  // Updated on purpose 2026-10-20 (S2-client-bans-9): NOT_FOUND is the
  // server saying no live ban exists, and a lift that happened is true for
  // whatever list shows when it answers (a reopened sheet's included).
  const unbanOk = unban.search(/if \(!res\.ok && res\.error !== "NOT_FOUND"\) \{\s*if \(session !== sessionRef\.current\) return;\s*setRowError\([\s\S]*?\);\s*return;\s*\}/);
  const reloadFn = body(sheet, /const reload = useCallback\(async \(\) => \{/);
  check(
    "the owner's Banned users sheet lists GET /bans and drops a row only after the unban PATCH answers ok (or NOT_FOUND: no live ban exists) — on whatever list shows when it answers",
    /fetchRoomBans\(roomKey\)/.test(sheet) && /res = await unbanRoomUser\(roomKey, b\.userId\);/.test(unban) &&
      unbanOk > 0 && unban.search(/bans: cur\.bans\.filter\(/) > unbanOk &&
      // the only session gate before the filter is the refusal's own
      (unban.slice(0, unban.search(/bans: cur\.bans\.filter\(/)).match(/session !== sessionRef\.current/g) ?? []).length === 1 &&
      /canReviewBans =\s*serverBacked === true && serverAdmin &&/.test(s) && /\{canReviewBans && \(\s*<BannedUsersSheet/.test(s),
    "src/components/chat/BannedUsersSheet.tsx: unban(); ChatRoom.tsx: canReviewBans"
  );
  check(
    "…a list read that began before a lift answered never brings that person back, and an unban still on the wire stays busy across a close and reopen",
    /const since = liftSeqRef\.current;/.test(reloadFn) &&
      /bans: res\.bans\.filter\(\(b\) => \(liftedRef\.current\.get\(b\.userId\) \?\? -1\) <= since\)/.test(reloadFn) &&
      /setBusy\(Object\.fromEntries\(\[\.\.\.inflightRef\.current\]/.test(reloadFn) &&
      /liftedRef\.current\.set\(b\.userId, \+\+liftSeqRef\.current\);/.test(unban) &&
      /inflightRef\.current\.add\(b\.userId\);/.test(unban) && /finally \{\s*inflightRef\.current\.delete\(b\.userId\);\s*\}/.test(unban),
    "src/components/chat/BannedUsersSheet.tsx: reload() / unban()"
  );
  check(
    "…a server-backed message's pin / unpin / delete follow the rooms API's admin verdict, and the host's grant reaches only a room with no backend",
    /serverBacked === true && isServerMessageId\(m\.id\) \? serverAdmin : settled === "local" && isAdmin/.test(s),
    `${f}: expected server rows to use serverAdmin, every other row the host's grant only when settled local`
  );
  const route = read("src/app/api/rooms/[roomKey]/messages/route.ts");
  // GET's own text (its signature destructures, so body() would stop there).
  const get = route.slice(route.indexOf("export async function GET"), route.indexOf("export async function POST"));
  check(
    "…and a signed-out read of a room with no entity answers 404 (its local layer), not the 401 that refuses every send",
    /catch \{[^}]*return signedOutRead\(req, ref\);\s*\}/.test(get) &&
      /if \(!\(await roomEntityExists\(ref\)\)\) return bad\("NOT_FOUND", 404\);/.test(body(route, /async function signedOutRead\(/)),
    "src/app/api/rooms/[roomKey]/messages/route.ts: GET's requireUser catch must answer signedOutRead (404 for a room with no entity)"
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
section("§G  Room bans: applied additively, declared to match");
{
  // Applied 2026-10-20 on the founder's go ("Run the room-ban SQL too … the
  // RoomMessage moderation columns are fine as well; the clientId addition
  // is smart, include it in that same file"). Verified after the run: the
  // RoomBan table with its indexes and FK, and three nullable RoomMessage
  // columns. Pinned: both files stay additive and idempotent, and
  // schema.prisma declares exactly what was applied.
  const ban = raw("prisma/sql/2026-10-19-room-ban.sql");
  const msg = raw("prisma/sql/2026-10-19-room-message-moderation.sql");
  const DESTRUCTIVE = /\b(DROP|TRUNCATE|DELETE FROM|UPDATE\s+"|RENAME|ALTER\s+COLUMN)\b/i;
  check(
    "the RoomBan SQL is additive, idempotent, and touches no other table",
    /CREATE TABLE IF NOT EXISTS "RoomBan"/.test(ban) && !DESTRUCTIVE.test(stripComments(ban, ".sql")) &&
      !/RoomMessage/.test(stripComments(ban, ".sql")),
    "prisma/sql/2026-10-19-room-ban.sql"
  );
  const msgSql = stripComments(msg, ".sql");
  const adds = msgSql.match(/ALTER TABLE "RoomMessage" ADD COLUMN IF NOT EXISTS "(\w+)" TEXT;/g) ?? [];
  check(
    "the RoomMessage file adds exactly three nullable TEXT columns (kind, targetUserId, clientId) and nothing else",
    adds.length === 3 && /"kind"/.test(msgSql) && /"targetUserId"/.test(msgSql) && /"clientId"/.test(msgSql) &&
      !DESTRUCTIVE.test(msgSql) && !/NOT NULL|DEFAULT|CREATE/i.test(msgSql),
    "prisma/sql/2026-10-19-room-message-moderation.sql"
  );
  const schema = raw("prisma/schema.prisma");
  const rm = /model RoomMessage \{[\s\S]*?\n\}/.exec(schema)?.[0] ?? "";
  check(
    "schema.prisma declares the applied RoomMessage columns, all optional",
    /\bkind\s+String\?/.test(rm) && /\btargetUserId\s+String\?/.test(rm) && /\bclientId\s+String\?/.test(rm),
    "model RoomMessage must declare kind / targetUserId / clientId as String?"
  );
  const rb = /model RoomBan \{[\s\S]*?\n\}/.exec(schema)?.[0] ?? "";
  check(
    "schema.prisma's RoomBan matches the applied table (scope+user unique, liftedAt for unban)",
    /@@unique\(\[scope, userId\]\)/.test(rb) && /\bliftedAt\s+DateTime\?/.test(rb) && /@@index\(\[userId\]\)/.test(rb),
    "model RoomBan"
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§J  Comment threads never serve a blocked author's reply");
{
  // Founder 2026-10-20: block filtering on comment threads rides along with
  // moderation. Replies from a user in a Block relation with the signed-in
  // viewer (either direction) are not served by the thread API nor rendered
  // by the permalink; reply COUNTS stay the stored totals.
  const route = read("src/app/api/posts/[id]/comments/route.ts");
  const get = route.slice(route.indexOf("export async function GET"), route.indexOf("export async function POST"));
  check(
    "J1 the thread API filters blocked authors (signed-in viewers only) next to visibleAuthorWhere",
    /import \{\s*blockedAuthorIdsFor,\s*viewerMayOpenPost,\s*viewerMaySeePostsOf,\s*visibleAuthorWhere,\s*\} from "@\/lib\/posts";/.test(route) &&
      /const blockedAuthorIds = viewer \? await blockedAuthorIdsFor\(viewer\.id\) : \[\];\s*const rows = await prisma\.post\.findMany\(\{\s*where: \{\s*parentPostId: id,\s*\.\.\.vis/.test(get),
    "src/app/api/posts/[id]/comments/route.ts"
  );
  check(
    "J2 …and pages by a (createdAt, id) keyset, not a skip-1 cursor the filter could shift",
    /\.\.\.\(anchor\s*\? \{\s*AND: \[\s*\{\s*OR: \[\s*\{ createdAt: \{ gt: anchor\.createdAt \} \},\s*\{ createdAt: anchor\.createdAt, id: \{ gt: anchor\.id \} \},\s*\],\s*\},\s*\],\s*\}\s*: \{\}\),\s*\},\s*orderBy: \[\{ createdAt: "as/.test(get) &&
      !/\bskip:|\bcursor: cursor \?/.test(get),
    "src/app/api/posts/[id]/comments/route.ts GET"
  );
  const page = read("src/app/(app)/posts/[id]/page.tsx");
  check(
    "J3 the permalink's SSR replies are block-filtered too (signed-out: no filter)",
    /import \{\s*blockedAuthorIdsFor,\s*shapePosts,\s*viewerMayOpenPost,\s*viewerMaySeePostsOf,\s*visibleAuthorWhere,\s*\} from "@\/lib\/posts";/.test(page) &&
      /\(me \? blockedAuthorIdsFor\(me\.id\) : Promise\.resolve<string\[\]>\(\[\]\)\)\.then\(\s*\(blockedAuthorIds\) =>\s*prisma\.post\.findMany\(\{\s*where: \{\s*parentPostId: id,\s*\.\.\.visibleAuthorWhere\(me\?\.id \?\? null\),\s*\.\.\.\(blo/.test(page),
    "src/app/(app)/posts/[id]/page.tsx"
  );
  const lib = read("src/lib/posts.ts");
  const open = (() => {
    const at = lib.indexOf("export async function viewerMayOpenPost(");
    return at < 0 ? "" : lib.slice(at, lib.indexOf("\n}\n", at) + 2);
  })();
  check(
    "J7 a blocked author's post is not openable (either direction), and a failed Block read hides it",
    /if \(!\(await viewerMaySeePostsOf\(authorId, viewerId\)\)\) return false;/.test(open) &&
      /\{ blockerId: viewerId, blockedId: authorId \}/.test(open) && /\{ blockerId: authorId, blockedId: viewerId \}/.test(open) &&
      /catch \{\s*return false;\s*\}/.test(open) && /if \(viewerId && viewerId === authorId\) return true;/.test(open),
    "src/lib/posts.ts viewerMayOpenPost"
  );
  const api = read("src/app/api/posts/[id]/route.ts");
  check(
    "J8 …the permalink, GET /api/posts/[id] and the thread read all use it (same 404 as a deleted post)",
    /if \(!\(await viewerMayOpenPost\(postRow\.authorId, me\?\.id \?\? null\)\)\) \{\s*notFound\(\);/.test(page) &&
      /if \(!\(await viewerMayOpenPost\(post\.authorId, viewer\?\.id \?\? null\)\)\) \{\s*return NextResponse\.json\(\{ error: "NOT_FOUND" \}, \{ status: 404 \}\);/.test(api) &&
      /if \(!parent \|\| !\(await viewerMayOpenPost\(parent\.authorId, viewer\?\.id \?\? null\)\)\) \{\s*return NextResponse\.json\(\{ error: "NOT_FOUND" \}, \{ status: 404 \}\);/.test(get) &&
      get.indexOf("viewerMayOpenPost(") < get.indexOf("prisma.post.findMany("),
    "the three reads must refuse a blocked author's post before serving anything"
  );
  check(
    "J4 reply counts stay the stored totals on the permalink (top post and replies)",
    (page.match(/_count: \{\s*select: \{\s*likes: true,\s*bookmarks: true,\s*reposts: true,\s*replies: true,\s*\},\s*\},/g) ?? []).length === 2,
    "src/app/(app)/posts/[id]/page.tsx"
  );
  // Added 2026-10-20 (moderation review, S3-threads-2): with the filter, a
  // thread whose replies are all block-related reads empty under a card that
  // says "3 replies". The count is the stored total by design; the empty
  // state must not then claim nobody replied.
  const thread = read("src/app/(app)/posts/[id]/CommentThread.tsx");
  const sheet = read("src/components/comments/InteractiveCommentsSheet.tsx");
  check(
    "J5 an empty filtered thread says \"nobody replied\" only when the stored total is a known 0 — the permalink's thread and the clip sheet alike (else a neutral \"to show\")",
    /totalReplies\?: number;/.test(thread) &&
      /\{totalReplies === 0 \? "No replies yet\. Be the first\." : "No replies to show\."\}/.test(thread) &&
      (thread.match(/Be the first/g) ?? []).length === 1 &&
      /totalCount\?: number;/.test(sheet) && /const threadKnownEmpty = totalCount === 0;/.test(sheet) &&
      /\{load === "ready" && thread\.length === 0 && \(\s*<li[^>]*>\s*<div[^>]*>\s*\{threadKnownEmpty \? \(/.test(sheet) &&
      /load === "ready" && \(thread\.length > 0 \|\| nextCursor \|\| threadKnownEmpty\)/.test(sheet) &&
      (sheet.match(/Be the first to comment\./g) ?? []).length === 1,
    "src/app/(app)/posts/[id]/CommentThread.tsx / src/components/comments/InteractiveCommentsSheet.tsx"
  );
}

// ─────────────────────────────────────────────────────────────────────────
// §I  Founder 2026-10-20: "the repost block check and clip comments sheet are
// quick wins, knock them out on this branch before merge."
section("§I  Quick wins");
{
  // ── Repost / quote block checks (server) ──
  // A repost and a quote both republish someone else's post, so they answer to
  // the like route's two-way Block refusal (403 BLOCKED) and the bookmarks
  // route's protected-account read gate (the same 404 NOT_FOUND as a deleted
  // row), both before the write.
  const norm = (s: string) => s.replace(/\s+/g, " ");
  const blockGuard = (s: string) =>
    norm(/const blocked = await prisma\.block\.findFirst\(\{[\s\S]*?\{ error: "BLOCKED" \}, \{ status: 403 \}\);/.exec(s)?.[0] ?? "");
  const like = read("src/app/api/posts/[id]/like/route.ts");
  const likeGuard = blockGuard(like.slice(like.indexOf("export async function POST"), like.indexOf("export async function DELETE")));

  const rf = "src/app/api/posts/[id]/repost/route.ts";
  const repost = read(rf);
  const rPost = repost.slice(repost.indexOf("export async function POST"), repost.indexOf("export async function DELETE"));
  const rDel = repost.indexOf("export async function DELETE") < 0 ? "" : repost.slice(repost.indexOf("export async function DELETE"));
  const rWrite = rPost.indexOf("prisma.repost.upsert(");
  const rSee = rPost.search(/if \(!\(await viewerMaySeePostsOf\(target\.authorId, me\.id\)\)\) \{\s*return NextResponse\.json\(\{ error: "NOT_FOUND" \}, \{ status: 404 \}\);/);
  const rBlock = rPost.search(/if \(target\.authorId !== me\.id\) \{\s*const blocked = await prisma\.block\.findFirst\(/);
  check(
    "I1 POST /api/posts/[id]/repost refuses a post the viewer may not read with the bookmarks route's 404 NOT_FOUND, before the write",
    /import \{ viewerMaySeePostsOf \} from "@\/lib\/posts";/.test(repost) && rSee > 0 && rWrite > rSee,
    `${rf}: expected viewerMaySeePostsOf(target.authorId, me.id) → 404 NOT_FOUND ahead of prisma.repost.upsert`
  );
  check(
    "I1 …and a block in either direction with the like route's guard, verbatim (403 BLOCKED), before the write",
    likeGuard !== "" && blockGuard(rPost) === likeGuard && rBlock > rSee && rWrite > rBlock,
    `${rf}: the POST's block guard must match src/app/api/posts/[id]/like/route.ts's, behind target.authorId !== me.id, after the read gate and before the upsert`
  );
  check(
    "I1 …while un-reposting (DELETE) stays open — a later block never traps an existing repost",
    rDel !== "" && !/prisma\.block\./.test(rDel) && !/BLOCKED/.test(rDel),
    `${rf}: DELETE must not consult Block`
  );

  const pf = "src/app/api/posts/route.ts";
  const posts = read(pf);
  const pPost = posts.indexOf("export async function POST") < 0 ? "" : posts.slice(posts.indexOf("export async function POST"));
  const quote = body(pPost, /if \(body\.quotedPostId\) \{/);
  check(
    "I2 POST /api/posts' quotedPostId path keeps the same 404 NOT_FOUND for a post the viewer may not read",
    /if \(!\(await viewerMaySeePostsOf\(quoted\.authorId, user\.id\)\)\) \{\s*return NextResponse\.json\(\{ error: "NOT_FOUND" \}, \{ status: 404 \}\);/.test(quote),
    `${pf}: the quotedPostId branch lost its viewerMaySeePostsOf → 404`
  );
  check(
    "I2 …and refuses a block in either direction with 403 BLOCKED, before the post is written",
    quote !== "" &&
      blockGuard(quote) === likeGuard.replace(/target\.authorId/g, "quoted.authorId").replace(/me\.id/g, "user.id") &&
      /if \(quoted\.authorId !== user\.id\) \{\s*const blocked = await prisma\.block\.findFirst\(/.test(quote) &&
      quote.search(/viewerMaySeePostsOf\(/) < quote.search(/prisma\.block\.findFirst\(/) &&
      pPost.indexOf(quote) < pPost.indexOf("prisma.post.create("),
    `${pf}: expected the like route's guard (quoted.authorId / user.id) inside if (body.quotedPostId), after the read gate, ahead of prisma.post.create`
  );

  // ── …and every caller says so, honestly ──
  const hf = "src/components/post/repostFailure.ts";
  const helper = read(hf);
  check(
    "I3 the refusal copy: \"You can't repost this post.\" / \"You can't quote this post.\"",
    /export const REPOST_BLOCKED_MESSAGE = "You can't repost this post\.";/.test(helper) &&
      /export const QUOTE_BLOCKED_MESSAGE = "You can't quote this post\.";/.test(helper),
    hf
  );
  const rfm = helper.slice(helper.indexOf("export function repostFailureMessage("), helper.indexOf("export function quoteFailureMessage("));
  const qfm = helper.indexOf("export function quoteFailureMessage(") < 0 ? "" : helper.slice(helper.indexOf("export function quoteFailureMessage("));
  for (const [name, fn, constant] of [["repostFailureMessage", rfm, "REPOST_BLOCKED_MESSAGE"], ["quoteFailureMessage", qfm, "QUOTE_BLOCKED_MESSAGE"]] as const) {
    const blocked = /if \(code === "BLOCKED"\)\s*return ([^;]+);/.exec(fn);
    const gone = /if \(status === 404\) return ([^;]+);/.exec(fn);
    check(
      `I3 ${name}: BLOCKED is read first and says ${constant}; neither it nor the 404 says "try again" (a retry can never succeed)`,
      !!blocked && !!gone && blocked.index < gone.index && blocked[1].includes(constant) &&
        !/try again/i.test(blocked[1] + gone[1]) && /const gone = [^;]*`That \$\{subject\} is no longer available\.`;/.test(helper),
      `${hf}: ${name}`
    );
  }
  const card = read("src/components/post/PostCard.tsx");
  const toggle = body(card, /async function toggleRepost\(\)/);
  check(
    "I4 PostCard's ⇄ succeeds only on res.ok, and a refusal rolls back AND says why — never a silent snap-back",
    /if \(res\.ok\) return;\s*const code = [\s\S]{0,120}?\?\.error;\s*message = repostFailureMessage\(res\.status, code, \{ undo: !next \}\);/.test(toggle) &&
      /setReposted\(!next\);\s*setRepostCount\(\(c\) => c - \(next \? 1 : -1\)\);\s*flashItemToast\(message\);\s*\}$/.test(toggle) &&
      (toggle.match(/\breturn\b/g) ?? []).length === 2,
    "src/components/post/PostCard.tsx: toggleRepost"
  );
  const clipF = "src/components/post/ClipViewerModal.tsx";
  const clip = read(clipF);
  check(
    "I5 the clip viewer's ⇄ (ClipRepostMenu's host) rolls back with repostFailureMessage on a refusal",
    /if \(!res\.ok\) \{\s*setReposted\(!next\);[\s\S]{0,160}flashItemToast\(\s*repostFailureMessage\(res\.status, data\?\.error, \{\s*undo: !next,\s*subject: "clip",?\s*\}\)/.test(clip) &&
      !/fetch\(/.test(read("src/components/post/ClipRepostMenu.tsx")),
    `${clipF}: expected the refusal branch to roll back and toast repostFailureMessage; ClipRepostMenu must stay request-free`
  );
  check(
    "I5 …and Quote clip never paints a raw code (BLOCKED, NOT_FOUND) into the composer's error line",
    /throw new Error\(\s*quoteFailureMessage\(res\.status, data\.error, \{ subject: "clip" \}\)\s*\)/.test(clip) && !/throw new Error\(data\.error/.test(clip),
    `${clipF}: the quote onSubmit must throw quoteFailureMessage(...)`
  );
  const modal = read("src/components/post/CreatePostModal.tsx");
  const shell = read("src/components/nav/AppShell.tsx");
  check(
    "I6 PostCard's Quote (QuoteComposeContext → AppShell's CreatePostModal) maps BLOCKED to the quote refusal, not the raw token",
    /quoteCtx\?\.openQuoteModal\(p\)/.test(card) && /<CreatePostModal\b[\s\S]{0,400}?quotedPost=\{quotedPost\}/.test(shell) &&
      /case "BLOCKED":\s*return QUOTE_BLOCKED_MESSAGE;/.test(body(modal, /function postErrorMessage\(code: unknown\): string/)) &&
      /throw new Error\(postErrorMessage\(data\.error\)\)/.test(modal),
    "src/components/post/CreatePostModal.tsx: postErrorMessage needs case \"BLOCKED\" → QUOTE_BLOCKED_MESSAGE"
  );
  const tq = read("src/components/launchpad/useTokenQuote.tsx");
  check(
    "I7 useTokenQuote quotes a TOKEN (quotedLaunchMint) only, so the post refusal cannot reach it — a quotedPostId there must bring BLOCKED copy with it",
    /quotedLaunchMint: launch\.mint/.test(tq) && !/quotedPostId/.test(tq),
    "src/components/launchpad/useTokenQuote.tsx"
  );
  // The callers above are every caller: a new ⇄ or quote-of-a-post client
  // must be added here (with its refusal copy) on purpose.
  const PINNED = new Set(["src/components/post/PostCard.tsx", clipF, "src/components/post/CreatePostModal.tsx"]);
  const callers = walk("src")
    .filter((f) => !f.startsWith("src/app/api/") && !f.startsWith("src/app/audit/"))
    .filter((f) => {
      const s = read(f);
      return /\/api\/posts\/\$\{[^}]+\}\/repost/.test(s) || (/fetch\("\/api\/posts"/.test(s) && /quotedPostId:(?!\s*null\b)/.test(s));
    });
  const unpinned = callers.filter((f) => !PINNED.has(f));
  check(
    "I8 no other client reposts or quotes a post (each one above maps the refusal)",
    callers.length > 0 && unpinned.length === 0,
    `${unpinned.join(", ")} — map 403 BLOCKED / 404 through src/components/post/repostFailure.ts, then add it here`
  );
}
{
  // ── Clip comments sheet (IC) ──
  // A Post-backed clip's comments ARE its backing Post's replies: the sheet
  // reads and posts through /api/posts/[id]/comments (the post page's
  // CommentThread route, with its auth / rate limit / read gate / Block /
  // reply-audience refusals as-is); a comment shows as sent only after that
  // route answers ok; a Post-less clip stays read-only; the demo walkthrough
  // keeps its fixtures; and the rail's number is the Post's real reply count.
  const sf = "src/components/comments/InteractiveCommentsSheet.tsx";
  const sheet = read(sf);
  const between = (s: string, from: string, to: string) => {
    const a = s.indexOf(from);
    const b = s.indexOf(to, a + 1);
    return a < 0 || b < 0 ? "" : s.slice(a, b);
  };
  const fetchPage = between(sheet, "async function fetchThreadPage(", "function sendFailureCopy(");
  const submit = body(sheet, /async function submitToThread\(\) \{/);
  check(
    "IC1 the sheet reads the thread (cursor pages) from GET /api/posts/[id]/comments and posts only through POST to the same route — no other endpoint",
    /const res = await fetch\(`\/api\/posts\/\$\{postId\}\/comments\$\{qs\}`\);\s*if \(!res\.ok\) throw (?:Object\.assign\()?new Error\(/.test(fetchPage) &&
      /const qs = cursor \? `\?cursor=\$\{encodeURIComponent\(cursor\)\}` : "";/.test(fetchPage) &&
      /res = await fetch\(`\/api\/posts\/\$\{threadPostId\}\/comments`, \{\s*method: "POST",/.test(submit) &&
      (sheet.match(/\bfetch\(/g) ?? []).length === 2 && !/\/api\/comments\b/.test(sheet),
    `${sf}: expected exactly the GET page read in fetchThreadPage and the POST in submitToThread`
  );
  const notOk = submit.search(/if \(!res\.ok\) \{\s*setSendError\(sendFailureCopy\(res\.status, data\?\.error\)\);\s*return;\s*\}/);
  const firstOf = (re: RegExp) => submit.search(re);
  check(
    "IC2 a comment reads as sent only after the route answers ok: the row, the cleared draft and the rail's bump all come after the !res.ok return",
    submit !== "" && notOk > submit.indexOf("res = await fetch(") &&
      firstOf(/setThread\(/) > notOk && firstOf(/setDraft\(""\)/) > notOk && firstOf(/onCommentPosted\?\.\(\)/) > notOk &&
      !/setComments\(/.test(submit),
    `${sf}: submitToThread must refuse before any of setThread / setDraft("") / onCommentPosted, and never add a local row`
  );
  check(
    "IC2 …and a failure says so and KEEPS the typed text (no draft clear on either failure path)",
    /\} catch \{\s*if \(aliveRef\.current\) \{\s*setSendError\("Not posted — [^"]*"\);\s*\}\s*return;\s*\}/.test(submit) &&
      (submit.match(/setDraft\(/g) ?? []).length === 1 &&
      /\{threadPostId && sendError && \(\s*<p role="alert"[^>]*>\s*\{sendError\}\s*<\/p>\s*\)\}/.test(sheet),
    `${sf}: expected the network catch to set a "Not posted" line and return, one setDraft (the success path), and the alert line rendered`
  );
  check(
    "IC3 Enter / Send routes a real thread to the route before anything local; the local \"You\" row exists only in the walkthrough",
    /^function handleSubmit\(\) \{\s*if \(threadPostId\) \{\s*void submitToThread\(\);\s*return;\s*\}\s*if \(!showFixtures\) return;/.test(body(sheet, /function handleSubmit\(\) \{/)),
    `${sf}: handleSubmit`
  );
  check(
    "IC4 fixtures only in the demo walkthrough, the thread only for a Post-backed clip outside it, read-only (disabled composer) otherwise",
    /const showFixtures = fixtures && demoOn;/.test(sheet) &&
      /const threadPostId = showFixtures \? null : postId;/.test(sheet) &&
      /const readOnly = !showFixtures && !threadPostId;/.test(sheet) &&
      /showFixtures \? SAMPLE_COMMENTS\.map\(\(c\) => \(\{ \.\.\.c \}\)\) : \[\]/.test(sheet) &&
      /disabled=\{readOnly\}/.test(sheet) && /disabled=\{readOnly \|\| sending \|\| draft\.trim\(\)\.length === 0\}/.test(sheet) &&
      /postId: string \| null;/.test(sheet) && /fixtures: boolean;/.test(sheet),
    `${sf}: the three modes`
  );
  check(
    "IC5 the thread loads when the drawer opens, with loading / error (retry) / empty states",
    /if \(!open \|\| !threadPostId\) return;\s*if \(loadRef\.current === "idle" \|\| loadRef\.current === "error"\) \{\s*void loadFirstPage\(\);/.test(sheet) &&
      /\{load === "error" && \(/.test(sheet) && /onClick=\{\(\) => void loadFirstPage\(\)\}/.test(sheet) &&
      /\(load === "idle" \|\| load === "loading"\) && thread\.length === 0 && \(/.test(sheet) &&
      /\{load === "ready" && thread\.length === 0 && \(/.test(sheet),
    `${sf}: the open effect and the three thread states`
  );
  check(
    "IC6 a real comment's heart is no local toggle: thread rows render likeEnabled={false}, and the toggle runs only when likeEnabled",
    /\{thread\.map\(\(c\) => \(\s*<CommentItem\s+key=\{c\.id\}\s+comment=\{c\}\s+likeEnabled=\{false\}\s+onReply=/.test(sheet) &&
      /likeEnabled: boolean;/.test(sheet) && /if \(likeEnabled\) onToggleLike\?\.\(\);/.test(sheet) &&
      /\{likeEnabled \? \(/.test(sheet),
    `${sf}: CommentItem's likeEnabled`
  );
  const cv = read("src/components/post/ClipViewerModal.tsx");
  const sheetEl = /<InteractiveCommentsSheet\b[\s\S]*?\/>/.exec(cv)?.[0] ?? "";
  check(
    "IC7 the clip viewer hands the sheet its backing Post, the drawer state and the walkthrough verdict; the rail's count moves only on the sheet's accepted post",
    /fixtures=\{localDemo\}/.test(sheetEl) && /postId=\{clip\.postId \?\? null\}/.test(sheetEl) && /open=\{commentsOpen\}/.test(sheetEl) &&
      /onCommentPosted=\{\(\) =>\s*setCommentCount\(\(c\) => \(typeof c === "number" \? c \+ 1 : c\)\)\s*\}/.test(sheetEl) &&
      /useState<number \| undefined>\(\s*clip\.comments\s*\)/.test(cv) && (cv.match(/setCommentCount\(/g) ?? []).length === 1 &&
      /count=\{commentCount \?\? \(localDemo \? seededCount\(42, demo\) : undefined\)\}/.test(cv),
    "src/components/post/ClipViewerModal.tsx: the <InteractiveCommentsSheet> props and the Comment rail count"
  );
  const reel = read("src/lib/clips/reelClips.ts");
  const shape = read("src/lib/clips/reelClipShape.ts");
  check(
    "IC8 the rail's number is the backing Post's real reply count (post._count.replies, as likes / reposts / bookmarks), and a Post-less clip has none",
    /_count: \{\s*select: \{ likes: true, reposts: true, bookmarks: true, replies: true \},?\s*\}/.test(reel) &&
      /replies: c\.post\._count\.replies,/.test(reel) &&
      /replies: number;/.test(shape) && /comments: row\.counts\?\.replies,/.test(shape),
    "src/lib/clips/reelClips.ts + src/lib/clips/reelClipShape.ts"
  );
}

// ─────────────────────────────────────────────────────────────────────────
// §H RUNS the send model's pure halves (src/lib/chat/sendModel.ts, and the
// POST outcome in serverSync) on concrete rows — the rules are THE SEND
// MODEL block in ChatRoom.tsx. tsx compiles this file to CJS, so §H runs in
// the async tail below, fenced so a failing import reports itself instead of
// hiding the summary. H0 pins how ChatRoom composes the helpers, so what runs
// here is what the room runs.

/** Just enough of the Web Storage API to prove nothing writes to it. */
class MemoryStorage {
  private items = new Map<string, string>();
  writes = 0;
  get length() {
    return this.items.size;
  }
  clear() {
    this.items.clear();
  }
  getItem(k: string) {
    return this.items.has(k) ? (this.items.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.writes += 1;
    this.items.set(k, String(v));
  }
  removeItem(k: string) {
    this.writes += 1;
    this.items.delete(k);
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
}

async function sectionH() {
  section("§H  Executed: the chat send model");

  // ── H0: ChatRoom composes the model the way §H runs it ──
  {
    const f = "src/components/chat/ChatRoom.tsx";
    const s = read(f);
    const PINS: [RegExp, string][] = [
      [/commitFeed\(\(f\) => receivePoll\(f, batch, viewer\)\)/, "polls go through receivePoll"],
      [/commitFeed\(\(f\) => answerSend\(f, id, out\)\)/, "a POST's answer goes through answerSend"],
      [/startPost\(f, id, Date\.now\(\), clockRef\.current, parent !== null && replyToId === null\)/, "the POST start (server clock, unthread)"],
      [/out = await sendRoomMessage\(/, "the POST's outcome is serverSync's"],
      [/const plan = settleQueue\(\s*feedRef\.current\.sends\.filter\(\(s\) => s\.phase === "queued"\),\s*verdict,\s*noticesRef\.current\s*\)/, "the settle hands settleQueue what waited (sends and notices)"],
      [/const replyToId = replyTargetId\(feedRef\.current, parent, serverIdOfRef\.current\);/, "a reply's parent resolves through replyTargetId (its POST's row, else the copy that delivered it)"],
      [/roomView\(settled, feed, localRows, notices\)/, "what the room shows is roomView"],
      [/if \(serverRow\) \{\s*commitFeed\(\(f\) => dropRow\(f, m\.id\)\);/, "a server row's delete is dropRow (its delivered send goes with it)"],
      [/if \(backendless\) \{\s*settleWith\("local"\);/, "a room the host knows has no backend settles local without a GET"],
      [/if \(first === ROOM_NO_ACCESS\) \{\s*noAccess\(\);/, "a first no-access answer keeps asking (noAccess)"],
      [/if \(inc === null\) settleWith\("local"\);\s*else noAccess\(\);/, "…as does a throttled mount's first real no-access answer"],
      [/useEffect\(\(\) => \{\s*recheckRef\.current\?\.\(\);\s*\}, \[joinedNow, gateOpen\]\);/, "a join / a lifted gate re-asks a no-access room at once"],
      [/const route = newSendRoute\(settledRef\.current\);/, "post() routes by newSendRoute"],
      [/chainRef\.current = serialChain\(\);/, "one serialChain per room"],
      [/requeueSend\(f, m\.id,/, "Retry is requeueSend"],
      [/dropFromFeed\(f, m\.id\)/, "Discard is the model's discardSend"],
      [/if \(settledRef\.current !== "server"\) return;/, "Retry only where a send can go"],
      [/epochRef\.current \+= 1;/, "a room change / unmount retires what it started"],
      [/makeSend\(row, shipped, replyToId \?\? null, route === "refused" \? "refused" : "queued", newClientId\(\)\)/, "a send gets its clientId when it is typed"],
      [/clientId: s\.clientId,/, "every POST of a send carries the clientId it was typed with (a Retry included)"],
      [/if \(out\.kind === "refused"\) refusedRef\.current\(id, out\.error\);/, "a stated refusal reaches the room (BANNED / MEMBERS_ONLY / JOIN_REQUIRED)"],
      [/const landed = copyIdOf\(feedRef\.current, id\);\s*if \(landed !== null\) \{\s*serverIdOfRef\.current\.set\(id, landed\);\s*commitFeed\(\(f\) => confirmByCopy\(f, id\)\);\s*return;\s*\}/, "a Retry whose own row arrived while it waited is confirmed by it, never posted again (§H18)"],
    ];
    const gone = PINS.filter(([re]) => !re.test(s)).map(([, what]) => what);
    check("H0 ChatRoom composes the send model the way §H runs it", gone.length === 0, `${f} no longer matches: ${gone.join("; ")}`);
    check(
      "H0 a clientId is made once per typed send — Retry reuses the send's own (requeueSend keeps it: §H14)",
      (s.match(/\bnewClientId\(/g) ?? []).length === 1 && !/newClientId/.test(body(s, /const retrySend = useCallback\(/)),
      `${f}: newClientId() must appear once, in post()`
    );
    check(
      "H0 the feed changes only through commitFeed (no setState updater for StrictMode to rerun)",
      (s.match(/\bsetFeed\(/g) ?? []).length === 1 && /setFeed\(next\);/.test(s),
      `${f}: setFeed must appear once, inside commitFeed`
    );
    const STORAGE = /appendRoomMessage|setRoom\w*\(|removeRoomMessage|banRoomUser|record\w+\(|localStorage/;
    const run = body(s, /const runSend = useCallback\(/);
    check("H0 the send runner writes nothing to storage", run !== "" && !STORAGE.test(run), `${f}: runSend touches storage`);
    const post = body(s, /const post = useCallback\(/);
    const local = /if \(route === "local"\) \{([\s\S]*?)return;\s*\}/.exec(post)?.[1] ?? "";
    check(
      "H0 post() stores a typed message only in a room with no backend",
      (post.match(/appendRoomMessage\(/g) ?? []).length === 1 && /appendRoomMessage\(roomKey, row\)/.test(local),
      `${f}: post()'s one storage write must sit inside if (route === "local")`
    );
    const sys = body(s, /const post_system = \(/);
    check(
      "H0 a system line is stored only in a room settled local, and stamped on the server's clock like a send",
      /if \(settledRef\.current !== "local"\) \{\s*setNoticeList\(\[\.\.\.noticesRef\.current, msg\]\);\s*return;\s*\}\s*appendRoomMessage\(roomKey, msg\);/.test(sys) &&
        (sys.match(/appendRoomMessage\(/g) ?? []).length === 1 &&
        /ts: Date\.now\(\) \+ clockRef\.current\.offsetMs,/.test(sys),
      `${f}: post_system must keep a notice in memory unless settled local, and stamp it Date.now() + clockRef.current.offsetMs`
    );
    const settle = body(s, /const settleWith = useCallback\(/);
    check(
      "H0 a settle stores only what settleQueue calls local",
      /for \(const row of plan\.local\) appendRoomMessage\(roomKey, row\);/.test(settle) &&
        (settle.match(/appendRoomMessage\(/g) ?? []).length === 1,
      `${f}: settleWith may append plan.local and nothing else`
    );
    const model = read("src/lib/chat/sendModel.ts");
    check(
      "H0 sendModel.ts is pure: no storage, no window, store imported for its types only",
      model !== "" && !/localStorage|window\.|appendRoomMessage|loadRoomState/.test(model) &&
        !/import\s*\{[^}]*\}\s*from\s*"\.\/store"/.test(model.replace(/import type \{[^}]*\} from "\.\/store";/, "")),
      "src/lib/chat/sendModel.ts"
    );
    const DEAD = /liveSendIds|replaceRoomMessageId|planEarlierLoadRows|applyEarlierLoadPlan|markUnreachableRows|SEND_HORIZON|storedSendFate|resolveLocalId|findClaimableRow|settleDelivered|loadSendIndex|clearPendingRoomMessages|markRoomMessagePosted/;
    const dead = ["src/components/chat/ChatRoom.tsx", "src/lib/chat/store.ts", "src/lib/chat/sendModel.ts", "src/lib/chat/serverSync.ts"].filter((p) => DEAD.test(read(p)));
    check("H0 the old reconciliation (aliases, tombstones, horizons, earlier-load planning) is gone", dead.length === 0, dead.join(", "));
  }

  const mem = new MemoryStorage();
  const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
  g.localStorage = mem;
  g.window = { localStorage: mem };
  const sm = await import("../src/lib/chat/sendModel");
  const ss = await import("../src/lib/chat/serverSync");
  type Feed = import("../src/lib/chat/sendModel").Feed;
  type Outcome = import("../src/lib/chat/serverSync").RoomSendOutcome;

  const T0 = Date.UTC(2026, 9, 20, 12, 0, 0);
  const SEC = 1_000;
  const VIEWER = "maxg";
  const CLOCK = { offsetMs: 0, measured: true };
  const iso = (ms: number) => new Date(ms).toISOString();
  const rel = (ms: number) => {
    const d = (ms - T0) / 1000;
    return d === 0 ? "T0" : `T0${d > 0 ? "+" : ""}${d}s`;
  };

  /** A server row as the rooms API serializes it; the viewer's own by default. */
  function srv(id: string, text: string, createdAt: number, o: { handle?: string; replyToId?: string } = {}): ServerRoomMessage {
    const handle = o.handle ?? VIEWER;
    return {
      id,
      body: text,
      imageUrl: null,
      deleted: false,
      replyToId: o.replyToId ?? null,
      pinnedAt: null,
      createdAt: iso(createdAt),
      sender: { id: `u-${handle}`, handle, displayName: handle, avatarUrl: null },
    };
  }
  /** One of the viewer's rows as post() makes it. */
  function typedRow(id: string, text: string, ts: number, replyTo: ChatMessageVM["replyTo"] = null): ChatMessageVM {
    return { id, handle: "you", displayName: "You", avatarUrl: null, text, imageUrl: null, ts, mine: true, replyTo };
  }
  /** post() in a settled server-backed room, its POST going out at `at`. */
  function sent(f: Feed, id: string, text: string, at: number, o: { replyToId?: string; clock?: typeof CLOCK } = {}): Feed {
    f = sm.addSend(f, sm.makeSend(typedRow(id, text, at), null, o.replyToId ?? null, "queued"));
    return sm.startPost(f, id, at, o.clock ?? CLOCK, false);
  }
  /** A server row that carries the clientId its send was posted with. */
  const srvC = (id: string, text: string, createdAt: number, clientId: string | null, o: { handle?: string; replyToId?: string } = {}): ServerRoomMessage => ({
    ...srv(id, text, createdAt, o),
    clientId,
  });
  /** post() as ChatRoom makes it — with a clientId — its POST going out at `at`. */
  function sentC(f: Feed, id: string, text: string, at: number, clientId: string, o: { clock?: typeof CLOCK } = {}): Feed {
    f = sm.addSend(f, sm.makeSend(typedRow(id, text, at), null, null, "queued", clientId));
    return sm.startPost(f, id, at, o.clock ?? CLOCK, false);
  }
  const SENT = (m: ServerRoomMessage): Outcome => ({ kind: "sent", message: m });
  const REFUSED: Outcome = { kind: "refused", status: 429, error: "RATE_LIMITED" };
  const NO_ANSWER: Outcome = { kind: "no-answer" };
  const poll = (f: Feed, ...rows: ServerRoomMessage[]) => sm.receivePoll(f, rows, VIEWER);

  /** The screen, written so a failure prints exactly what is there. */
  const shown = (f: Feed) =>
    sm.feedView(f).map((m) => `${m.id} "${m.text}" ${m.status === "pending" ? "Sending…" : m.status === "failed" ? "Not sent" : m.status === "unknown" ? "Not confirmed" : "delivered"}${m.replyTo ? ` ↩${m.replyTo.text}` : ""}`);
  function screenIs(name: string, f: Feed, want: string[]) {
    const got = shown(f);
    check(name, JSON.stringify(got) === JSON.stringify(want), `got  [${got.join(" | ")}]\n      want [${want.join(" | ")}]`);
  }
  function scenario(title: string, run: () => void | Promise<void>) {
    console.log(`\n  ${title}`);
    return Promise.resolve()
      .then(run)
      .catch((e) => check(`${title.split(/\s+/)[0]} ran without throwing`, false, e instanceof Error ? (e.stack ?? e.message) : String(e)));
  }

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H1  serverSync tells a stated refusal from no usable answer", async () => {
    const realFetch = globalThis.fetch;
    const ok = srv("cmh1", "gm", T0);
    const json = (status: number, b: unknown) => async () =>
      new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    const CASES: [string, () => Promise<Response>, Outcome["kind"]][] = [
      ["200 with the server's row", json(200, { ok: true, message: ok }), "sent"],
      ["429 RATE_LIMITED (the send limiter)", json(429, { error: "RATE_LIMITED", retryAfterMs: 1000 }), "refused"],
      ["403 JOIN_REQUIRED", json(403, { ok: false, error: "JOIN_REQUIRED" }), "refused"],
      ["401 UNAUTHORIZED", json(401, { ok: false, error: "UNAUTHORIZED" }), "refused"],
      ["400 EMPTY", json(400, { ok: false, error: "EMPTY" }), "refused"],
      ["409 CHAT_DISABLED", json(409, { ok: false, error: "CHAT_DISABLED" }), "refused"],
      ["500 with a JSON error", json(500, { ok: false, error: "INTERNAL" }), "no-answer"],
      ["502 from a proxy (HTML)", async () => new Response("<html>bad gateway</html>", { status: 502 }), "no-answer"],
      ["404 nobody explained (HTML)", async () => new Response("<html>not found</html>", { status: 404 }), "no-answer"],
      ["200 whose body does not read", async () => new Response("{not json", { status: 200 }), "no-answer"],
      ["200 ok without a message", json(200, { ok: true }), "no-answer"],
      ["a dropped connection", async () => { throw new TypeError("Failed to fetch"); }, "no-answer"],
      ["the 30 s abort (a timeout)", async () => { throw new DOMException("The operation was aborted.", "AbortError"); }, "no-answer"],
    ];
    try {
      for (const [what, answer, want] of CASES) {
        globalThis.fetch = answer as unknown as typeof fetch;
        const out = await ss.sendRoomMessage("c-x", { body: "gm" });
        check(`H1 ${what} → ${want}`, out.kind === want, `got ${JSON.stringify(out)}`);
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H2  the POST's answer is what the row says", () => {
    let f = sent(sm.EMPTY_FEED, "local-h2", "gm", T0);
    screenIs("H2 from tap until the POST answers: Sending…", f, [`local-h2 "gm" Sending…`]);
    screenIs("H2 a stated refusal: Not sent", sm.answerSend(f, "local-h2", REFUSED), [`local-h2 "gm" Not sent`]);
    screenIs("H2 no usable answer: Not confirmed (it may have landed)", sm.answerSend(f, "local-h2", NO_ANSWER), [`local-h2 "gm" Not confirmed`]);
    f = sm.answerSend(f, "local-h2", SENT(srv("cmh2", "gm", T0 + 300)));
    screenIs("H2 a row: that row replaces the send", f, [`cmh2 "gm" delivered`]);
    screenIs("H2 …and a poll re-delivering it changes nothing (one row per server id)", poll(f, srv("cmh2", "gm", T0 + 300)), [`cmh2 "gm" delivered`]);
    screenIs(
      "H2 a POST's row is the sender's even while the room does not know the viewer yet",
      sm.answerSend(sm.addSend(sm.EMPTY_FEED, sm.makeSend(typedRow("local-h2b", "gm", T0), null, null, "queued")), "local-h2b", SENT(srv("cmh2b", "gm", T0))),
      [`cmh2b "gm" delivered`]
    );
    check("H2 …(mine)", sm.answerSend(sm.EMPTY_FEED, "local-x", SENT(srv("cmh2c", "gm", T0))).rows[0]?.mine === true);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H3  a poll's copy of an in-flight send is held, never shown twice", () => {
    let f = sent(sm.EMPTY_FEED, "local-h3", "gm", T0);
    f = poll(f, srv("cmh3", "gm", T0 + 400));
    screenIs("H3 the copy arrives while the POST is in flight: held, the send shows once", f, [`local-h3 "gm" Sending…`]);
    screenIs("H3 the POST answers that row: shown once", sm.answerSend(f, "local-h3", SENT(srv("cmh3", "gm", T0 + 400))), [`cmh3 "gm" delivered`]);
    screenIs(
      "H3 the POST answers ANOTHER row: the held one was a different message — both show",
      sm.answerSend(f, "local-h3", SENT(srv("cmh3own", "gm", T0 + 500))),
      [`cmh3 "gm" delivered`, `cmh3own "gm" delivered`]
    );
    screenIs("H3 a refusal releases the held copy (it was not this send's)", sm.answerSend(f, "local-h3", REFUSED), [`local-h3 "gm" Not sent`, `cmh3 "gm" delivered`]);
    screenIs("H3 no answer, but a poll already showed its copy: delivered", sm.answerSend(f, "local-h3", NO_ANSWER), [`cmh3 "gm" delivered`]);
    // Not the viewer's, or another message: never held.
    const g2 = poll(sent(sm.EMPTY_FEED, "local-h3b", "gm", T0), srv("cmh3them", "gm", T0 + 400, { handle: "someoneelse" }), srv("cmh3other", "wagmi", T0 + 450));
    screenIs("H3 someone else's gm, or the viewer's other words, show at once", g2, [`local-h3b "gm" Sending…`, `cmh3them "gm" delivered`, `cmh3other "wagmi" delivered`]);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H4  \"Not confirmed\" resolves from a later poll's copy, never from an older gm", () => {
    let f = sm.answerSend(sent(sm.EMPTY_FEED, "local-h4", "gm", T0), "local-h4", NO_ANSWER);
    f = poll(f, srv("cmh4yday", "gm", T0 - 24 * 3600 * SEC), srv("cmh4old", "gm", T0 - 60 * SEC));
    screenIs("H4 yesterday's gm and one from a minute before the POST do not settle it", f, [`cmh4yday "gm" delivered`, `cmh4old "gm" delivered`, `local-h4 "gm" Not confirmed`]);
    f = poll(f, srv("cmh4late", "gm", T0 + 45 * SEC));
    screenIs("H4 the copy committed after the POST began does: delivered, shown once", f, [`cmh4yday "gm" delivered`, `cmh4old "gm" delivered`, `cmh4late "gm" delivered`]);
    // The skew allowance, on the server's clock.
    /** Does a copy stamped `createdAt` deliver the "Not confirmed" send? */
    const edge = (createdAt: number, clock = CLOCK, at = T0) => {
      const view = shown(poll(sm.answerSend(sent(sm.EMPTY_FEED, "local-h4e", "gm", at, { clock }), "local-h4e", NO_ANSWER), srv("cmh4e", "gm", createdAt)));
      if (JSON.stringify(view) === JSON.stringify([`cmh4e "gm" delivered`])) return true;
      if (view.length === 2 && view.includes(`local-h4e "gm" Not confirmed`) && view.includes(`cmh4e "gm" delivered`)) return false;
      throw new Error(`H4 edge: unexpected screen [${view.join(" | ")}]`);
    };
    check("H4 a copy stamped SKEW_MS before the POST began still settles it (measured clock)", edge(T0 - sm.SKEW_MS));
    check("H4 …one stamped a millisecond earlier does not", !edge(T0 - sm.SKEW_MS - 1));
    const fast = { offsetMs: -90 * SEC, measured: true }; // this device's clock runs 90 s fast
    check("H4 a device clock 90 s fast: its POST time is read on the server's clock (the copy settles it)", edge(T0 - 90 * SEC + 200, fast, T0));
    check("H4 …and a gm from before the POST on the server's clock does not", !edge(T0 - 90 * SEC - 10 * SEC, fast, T0));
    // Retry / Discard of a "Not confirmed" send.
    let r = sm.answerSend(sent(sm.EMPTY_FEED, "local-h4r", "gm", T0), "local-h4r", NO_ANSWER);
    r = sm.requeueSend(r, "local-h4r", T0 + 30 * SEC);
    screenIs("H4 Retry puts it back in line (Sending…)", r, [`local-h4r "gm" Sending…`]);
    check("H4 …and a second tap on the same row is a no-op", sm.requeueSend(r, "local-h4r", T0 + 31 * SEC) === r);
    check("H4 Discard is refused while it is in line", sm.discardSend(r, "local-h4r") === r);
    screenIs("H4 Discard drops a Not confirmed send", sm.discardSend(sm.answerSend(sent(sm.EMPTY_FEED, "local-h4d", "gm", T0), "local-h4d", NO_ANSWER), "local-h4d"), []);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H5  two identical in-flight sends each get their own copy", () => {
    let f = sent(sm.EMPTY_FEED, "local-h5a", "gm", T0);
    f = sent(f, "local-h5b", "gm", T0 + SEC);
    f = poll(f, srv("cmh5x", "gm", T0 + 500), srv("cmh5y", "gm", T0 + 1_500));
    screenIs("H5 both copies arrive before either POST answers: two sends, no copy shown", f, [`local-h5a "gm" Sending…`, `local-h5b "gm" Sending…`]);
    const pairs = [...sm.matchCopies(f)].map(([row, s]) => `${row}→${s.id}`).join(",");
    check("H5 …one copy held per send, in order of POST start", pairs === "cmh5x→local-h5a,cmh5y→local-h5b", pairs);
    const inOrder = sm.answerSend(sm.answerSend(f, "local-h5a", SENT(srv("cmh5x", "gm", T0 + 500))), "local-h5b", SENT(srv("cmh5y", "gm", T0 + 1_500)));
    screenIs("H5 the POSTs answer in order: each message once", inOrder, [`cmh5x "gm" delivered`, `cmh5y "gm" delivered`]);
    // The writes committed the other way round.
    let swapped = sm.answerSend(f, "local-h5a", SENT(srv("cmh5y", "gm", T0 + 1_500)));
    screenIs("H5 A's POST answers B's held row: A's row shows, the other copy is held for B", swapped, [`local-h5b "gm" Sending…`, `cmh5y "gm" delivered`]);
    swapped = sm.answerSend(swapped, "local-h5b", SENT(srv("cmh5x", "gm", T0 + 500)));
    screenIs("H5 …then B's answers the other: each message once, never three", swapped, [`cmh5x "gm" delivered`, `cmh5y "gm" delivered`]);
    check("H5 …and nothing is left held", sm.matchCopies(swapped).size === 0 && swapped.sends.length === 0);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H6  a refused send never steals the next identical send's copy", () => {
    let f = sm.answerSend(sent(sm.EMPTY_FEED, "local-h6first", "gm", T0), "local-h6first", REFUSED);
    f = sent(f, "local-h6again", "gm", T0 + 40 * SEC);
    const copy = srv("cmh6copy", "gm", T0 + 40_300);
    const want = [`local-h6first "gm" Not sent`, `cmh6copy "gm" delivered`];
    screenIs("H6 poll first, POST second: the refused gm stays Not sent, the landed one shows once", sm.answerSend(poll(f, copy), "local-h6again", SENT(copy)), want);
    screenIs("H6 POST first, poll second: the same", poll(sm.answerSend(f, "local-h6again", SENT(copy)), copy), want);
    screenIs("H6 …and a later copy-shaped gm never revives the refused one", poll(sm.answerSend(f, "local-h6again", SENT(copy)), srv("cmh6more", "gm", T0 + 50 * SEC)), [...want, `cmh6more "gm" delivered`]);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H7  sends typed before the room settles", async () => {
    const q = ["a", "b", "c"].map((t, i) => sm.makeSend(typedRow(`local-h7${t}`, t, T0 + i * SEC), null, null, "queued"));
    let f = q.reduce(sm.addSend, sm.EMPTY_FEED);
    f = sm.addSend(f, sm.makeSend(typedRow("local-h7old", "x", T0 - SEC), null, null, "refused"));
    screenIs("H7 they wait as Sending…", f, [`local-h7old "x" Not sent`, `local-h7a "a" Sending…`, `local-h7b "b" Sending…`, `local-h7c "c" Sending…`]);
    const srvPlan = sm.settleQueue(q, "server");
    check("H7 server-backed: they go in typing order", srvPlan.post.join(",") === "local-h7a,local-h7b,local-h7c" && srvPlan.apply(f) === f, srvPlan.post.join(","));
    const localPlan = sm.settleQueue(q, "local");
    screenIs("H7 no backend: they leave the send model…", localPlan.apply(f), [`local-h7old "x" Not sent`]);
    check(
      "H7 …and become plain local messages, in order (what the local layer stores)",
      localPlan.local.map((m) => `${m.id}:${m.status ?? "plain"}`).join(",") === "local-h7a:plain,local-h7b:plain,local-h7c:plain" && localPlan.post.length === 0,
      JSON.stringify(localPlan.local)
    );
    for (const v of ["no-access", "chat-off", "banned", "removed"] as const) {
      const p = sm.settleQueue(q, v);
      screenIs(`H7 ${v}: Not sent — none goes, none is stored`, p.apply(f), [`local-h7old "x" Not sent`, `local-h7a "a" Not sent`, `local-h7b "b" Not sent`, `local-h7c "c" Not sent`]);
      check(`H7 ${v}: …nothing posted, nothing local`, p.post.length === 0 && p.local.length === 0);
    }
    const ROUTE: [Parameters<typeof sm.newSendRoute>[0], string][] = [["server", "post"], [null, "queue"], ["local", "local"], ["no-access", "refused"], ["chat-off", "refused"], ["banned", "refused"], ["removed", "refused"]];
    for (const [settledAs, want] of ROUTE) {
      check(`H7 a send typed in a room settled ${settledAs ?? "(not yet)"} → ${want}`, sm.newSendRoute(settledAs) === want, sm.newSendRoute(settledAs));
    }
    // One POST at a time, in call order; a failing step does not stop the line.
    const chain = sm.serialChain();
    const log: string[] = [];
    const gates: (() => void)[] = [];
    const step = (name: string, fail = false) => () =>
      new Promise<void>((resolve, reject) => {
        log.push(`start ${name}`);
        gates.push(() => {
          log.push(`end ${name}`);
          if (fail) reject(new Error(name));
          else resolve();
        });
      });
    const done = [chain(step("a")), chain(step("b", true)), chain(step("c"))];
    const tick = () => new Promise((r) => setTimeout(r, 0));
    await tick();
    check("H7 the chain runs one step at a time", log.join(",") === "start a", log.join(","));
    for (let i = 0; i < 3; i++) {
      gates[i]?.();
      await tick();
    }
    await Promise.all(done);
    check("H7 …in call order, a failing step not stopping the next", log.join(",") === "start a,end a,start b,end b,start c,end c", log.join(","));
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H8  replies to the viewer's own unconfirmed send", () => {
    const quote = { handle: "you", displayName: "You", text: "chart?" };
    let f = sm.addSend(sm.EMPTY_FEED, sm.makeSend(typedRow("local-h8r", "nvm", T0, quote), null, "local-h8parent", "queued"));
    screenIs("H8 waiting, the reply shows its quote", f, [`local-h8r "nvm" Sending… ↩chart?`]);
    f = sm.startPost(f, "local-h8r", T0, CLOCK, true);
    screenIs("H8 its parent never got a server id: it goes unthreaded — and stops showing the quote", f, [`local-h8r "nvm" Sending…`]);
    check("H8 …and a Retry stays unthreaded", sm.requeueSend(sm.answerSend(f, "local-h8r", REFUSED), "local-h8r", T0 + SEC).sends[0]?.replyToId === null);
    let t = sm.addSend(sm.EMPTY_FEED, sm.makeSend(typedRow("local-h8t", "nvm", T0, quote), null, "cmh8parent", "queued"));
    t = sm.startPost(t, "local-h8t", T0, CLOCK, false);
    t = sm.answerSend(t, "local-h8t", SENT(srv("cmh8t", "nvm", T0 + 200, { replyToId: "cmh8parent" })));
    screenIs("H8 a threaded reply whose parent is off the page keeps the quote it was sent with", t, [`cmh8t "nvm" delivered ↩chart?`]);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H9  randomized: no duplicate ever shows, and the screen ends as the server's truth", () => {
    // Deterministic PRNG (mulberry32, reseeded per mode). Not a bare LCG: its
    // consecutive draws are correlated enough that whole branches (a refused
    // Retry of a send that already landed) never came up.
    let seed = 0;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
    // Every send carries a clientId (ChatRoom's post()); the three servers it
    // can meet. "none": one that keeps no clientId — rows carry none, the room
    // pairs by text / time alone, and a Retry would write a second row, so
    // none is tapped here (H14 shows that history). "all": rows carry the
    // key, the POST is idempotent on it, Retry is tapped wherever the room
    // offers it, and the viewer's other device says the same gm under its own
    // key. "mixed": that server beside rows that carry none (an old app on
    // the viewer's other device, someone else's older client).
    type Mode = "none" | "all" | "mixed";
    const runs = 300;
    for (const mode of ["none", "all", "mixed"] as Mode[]) {
      seed = mode === "none" ? 0x5eed : mode === "all" ? 0xc1d : 0x3a1;
      let failures = 0;
      let firstFailure = "";
      const keyed = mode !== "none";
      for (let run = 0; run < runs; run++) {
        let f: Feed = sm.EMPTY_FEED;
        let now = T0;
        let n = 0;
        const server: ServerRoomMessage[] = [];
        let delivered = 0;
        /** One POST of a send: answered yet, refused, and the row it wrote
         *  (or, on the idempotent server, found). */
        type Attempt = { answered: boolean; refused: boolean; committed: string | null };
        /** `queued`: a Retry waiting in line (serialChain) behind a slow send —
         *  not on the wire yet. */
        type Sim = { id: string; text: string; clientId: string; rows: string[]; at: Attempt; queued?: boolean };
        const sims: Sim[] = [];
        const fresh = (): Attempt => ({ answered: false, refused: false, committed: null });
        const write = (s: Sim): string => {
          if (keyed && s.rows.length > 0) return s.rows[0];
          const id = `cm-r${run}-${n++}`;
          s.rows.push(id);
          server.push(srvC(id, s.text, now + 50, keyed ? s.clientId : null));
          return id;
        };
        /** A queued Retry's turn (ChatRoom's runSend): its own row already
         *  here confirms it with no POST; otherwise it goes on the wire. */
        const turn = (s: Sim) => {
          s.queued = false;
          if (sm.copyIdOf(f, s.id) !== null) {
            const before = f;
            f = sm.confirmByCopy(f, s.id);
            if (f === before) fail("confirmByCopy refused the send's exact row");
            s.at = { answered: true, refused: false, committed: s.rows[0] ?? null };
          } else {
            f = sm.startPost(f, s.id, now, CLOCK, false);
          }
        };
        /** Sends no row exists for: each still on screen, once. */
        const rowless = () => sims.filter((s) => s.rows.length === 0).length;
        const fail = (why: string) => {
          failures += 1;
          if (!firstFailure) firstFailure = `run ${run}: ${why} — screen [${shown(f).join(" | ")}]`;
        };
        const invariant = (final: boolean) => {
          const view = sm.feedView(f);
          const ids = view.map((m) => m.id);
          if (new Set(ids).size !== ids.length) return fail("a row id shows twice");
          const truth = server.length + rowless();
          if (view.length > truth) return fail(`${view.length} shown for ${truth} real messages (a duplicate)`);
          if (final) {
            if (view.length !== truth) return fail(`${view.length} shown for ${truth} real messages at rest`);
            const rows = new Set(view.filter((m) => m.status === undefined).map((m) => m.id));
            if (rows.size !== server.length || server.some((r) => !rows.has(r.id))) return fail("the server's rows are not exactly what shows");
            if (view.some((m) => m.status === "pending")) return fail("Sending… with nothing sending");
          }
        };
        for (let stepNo = 0; stepNo < 40; stepNo++) {
          now += Math.floor(rnd() * 3_000);
          const posting = sims.filter((s) => !s.at.answered && !s.queued);
          const r = rnd();
          if (r < 0.22) {
            const id = `local-r${run}-${n++}`;
            const s: Sim = { id, text: pick(["gm", "gm", "wagmi"]), clientId: `cid-${mode}-${run}-${n++}`, rows: [], at: fresh() };
            sims.push(s);
            f = sentC(f, s.id, s.text, now, s.clientId);
          } else if (r < 0.4 && posting.some((s) => s.at.committed === null && !s.at.refused)) {
            // A POST on the wire commits.
            const s = pick(posting.filter((x) => x.at.committed === null && !x.at.refused));
            s.at.committed = write(s);
          } else if (r < 0.58 && posting.length > 0) {
            // A POST answers. A committed write: its row, or nothing usable.
            // Not committed: a refusal, or nothing (it may still commit late).
            const s = pick(posting);
            s.at.answered = true;
            const row = s.at.committed ? server.find((x) => x.id === s.at.committed)! : null;
            const out: Outcome = row ? (rnd() < 0.6 ? SENT(row) : NO_ANSWER) : rnd() < 0.5 ? REFUSED : NO_ANSWER;
            if (out.kind === "refused") s.at.refused = true;
            f = sm.answerSend(f, s.id, out);
          } else if (r < 0.64) {
            // Late commit of an answered-without-a-row POST (a cold lambda).
            const late = sims.filter((s) => s.at.answered && !s.at.refused && s.at.committed === null);
            if (late.length > 0) {
              const s = pick(late);
              s.at.committed = write(s);
            }
          } else if (r < 0.72 && keyed) {
            // Retry, where the room offers it: a Not sent / Not confirmed row
            // on screen. The same send — the same clientId — goes again.
            const view = sm.feedView(f);
            const tappable = sims.filter((s) => s.at.answered && view.some((m) => m.id === s.id && (m.status === "failed" || m.status === "unknown")));
            if (tappable.length > 0) {
              const s = pick(tappable);
              const before = f;
              f = sm.requeueSend(f, s.id, now);
              if (f !== before) {
                if (f.sends.find((x) => x.id === s.id)?.clientId !== s.clientId) fail("Retry changed the send's clientId");
                s.at = fresh();
                // Half the time its turn comes at once; else it waits in line
                // behind a slow send (its first try's row may land meanwhile).
                if (rnd() < 0.5) f = sm.startPost(f, s.id, now, CLOCK, false);
                else s.queued = true;
              }
            }
          } else if (r < 0.76 && sims.some((x) => x.queued)) {
            // A queued Retry's turn comes — runSend's first move.
            turn(pick(sims.filter((x) => x.queued)));
          } else if (r < 0.78) {
            // Someone else says gm; the viewer's other device says something.
            if (rnd() < 0.5) {
              server.push(srvC(`cm-r${run}-${n++}`, "gm", now, mode === "all" ? `cid-them-${run}-${n}` : null, { handle: "someoneelse" }));
            } else if (mode === "all") {
              server.push(srvC(`cm-r${run}-${n++}`, pick(["gm", "wagmi"]), now, `cid-phone-${run}-${n}`));
            } else {
              server.push(srvC(`cm-r${run}-${n++}`, `phone ${n}`, now, null));
            }
          } else {
            const batch = server.slice(delivered).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
            delivered = server.length;
            f = sm.receivePoll(f, batch, VIEWER);
          }
          invariant(false);
        }
        // At rest: every queued Retry's turn came, every POST answered (a
        // write still pending lands or is lost), every row delivered.
        for (const s of sims.filter((x) => x.queued)) turn(s);
        for (const s of sims.filter((x) => !x.at.answered)) {
          s.at.answered = true;
          const row = s.at.committed ? server.find((x) => x.id === s.at.committed)! : null;
          f = sm.answerSend(f, s.id, row ? SENT(row) : REFUSED);
        }
        f = sm.receivePoll(f, server.slice(delivered).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), VIEWER);
        f = sm.receivePoll(f, server, VIEWER); // a full refetch changes nothing
        invariant(true);
        if (keyed && server.some((r) => r.sender.handle === VIEWER && r.clientId && server.filter((x) => x.clientId === r.clientId).length > 1)) {
          fail("one clientId wrote two rows");
        }
      }
      const what =
        mode === "none"
          ? "a server that keeps no clientId (identical gms, lost answers, late commits, swapped commits)"
          : mode === "all"
            ? "every row keyed, Retry tapped (at once or waiting in line) and idempotent, the viewer's other device saying the same gm"
            : "keyed rows beside unkeyed ones, Retry tapped (at once or waiting in line) and idempotent";
      check(`H9 ${runs} random sessions — ${what}: no duplicate, truth at rest`, failures === 0, firstFailure);
    }
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H11  deleting the copy that delivered a \"Not confirmed\" send removes the message — the send never comes back", () => {
    let f = sm.answerSend(sent(sm.EMPTY_FEED, "local-h11", "gm", T0), "local-h11", NO_ANSWER);
    f = poll(f, srv("cmh11", "gm", T0 + 400));
    screenIs("H11 the copy delivers it: shown once, as the server's row", f, [`cmh11 "gm" delivered`]);
    const gone = sm.dropRow(f, "cmh11");
    screenIs("H11 an admin deletes that row: nothing shows — no \"Not confirmed\", no Retry to post it again", gone, []);
    check("H11 …the send left the model, not merely the screen", gone.sends.length === 0 && gone.rows.length === 0, JSON.stringify(gone.sends.map((x) => x.id)));
    screenIs("H11 the server's tombstone on a poll does the same", poll(f, { ...srv("cmh11", "", T0 + 400), deleted: true }), []);
    // Two of them, one copy each: a delete takes its own pair only.
    let two = sm.answerSend(sent(sm.EMPTY_FEED, "local-h11a", "gm", T0), "local-h11a", NO_ANSWER);
    two = sm.answerSend(sent(two, "local-h11b", "gm", T0 + SEC), "local-h11b", NO_ANSWER);
    two = poll(two, srv("cmh11x", "gm", T0 + 400), srv("cmh11y", "gm", T0 + 1_400));
    screenIs("H11 two Not confirmed gms, a copy each, one deleted: the other still shows once", sm.dropRow(two, "cmh11x"), [`cmh11y "gm" delivered`]);
    // Not a copy: the delete takes only its row.
    const theirs = poll(sm.answerSend(sent(sm.EMPTY_FEED, "local-h11c", "gm", T0), "local-h11c", NO_ANSWER), srv("cmh11them", "gm", T0 + 400, { handle: "someoneelse" }));
    screenIs("H11 deleting someone else's gm leaves the viewer's Not confirmed send as it was", sm.dropRow(theirs, "cmh11them"), [`local-h11c "gm" Not confirmed`]);
    const held = poll(sent(sm.EMPTY_FEED, "local-h11d", "gm", T0), srv("cmh11d", "gm", T0 + 400));
    screenIs("H11 a held copy (its POST still in flight) going leaves the send Sending… — the POST answers it", sm.dropRow(held, "cmh11d"), [`local-h11d "gm" Sending…`]);
    check("H11 dropping a row the feed does not have changes nothing", sm.dropRow(f, "cm-nope") === f);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H12  a reply to the viewer's own send that a poll's copy delivered stays threaded", () => {
    const quote = { handle: "you", displayName: "You", text: "chart?" };
    const none = new Map<string, string>();
    let f = sm.answerSend(sent(sm.EMPTY_FEED, "local-h12p", "chart?", T0), "local-h12p", NO_ANSWER);
    f = sm.addSend(f, sm.makeSend(typedRow("local-h12r", "nvm", T0 + SEC, quote), null, "local-h12p", "queued"));
    check("H12 no copy yet: the parent has no server id (the reply would go unthreaded)", sm.replyTargetId(f, "local-h12p", none) === null);
    f = poll(f, srv("cmh12p", "chart?", T0 + 300));
    const target = sm.replyTargetId(f, "local-h12p", none);
    check("H12 the copy delivered the parent: the reply's POST carries the copy's id", target === "cmh12p", String(target));
    f = sm.startPost(f, "local-h12r", T0 + SEC, CLOCK, target === null);
    screenIs("H12 …and it keeps its quote while it sends", f, [`cmh12p "chart?" delivered`, `local-h12r "nvm" Sending… ↩chart?`]);
    f = sm.answerSend(f, "local-h12r", SENT(srv("cmh12r", "nvm", T0 + 1_300, { replyToId: "cmh12p" })));
    screenIs("H12 …and lands threaded to it", f, [`cmh12p "chart?" delivered`, `cmh12r "nvm" delivered ↩chart?`]);
    check("H12 the parent's own POST answer wins over a copy", sm.replyTargetId(f, "local-h12p", new Map([["local-h12p", "cmh12own"]])) === "cmh12own");
    check("H12 a server row's id passes through", sm.replyTargetId(f, "cmh12x", none) === "cmh12x" && sm.replyTargetId(f, null, none) === null);
    const refused = sm.answerSend(sent(sm.EMPTY_FEED, "local-h12q", "chart?", T0), "local-h12q", REFUSED);
    check("H12 a refused parent never became a row: unthreaded", sm.replyTargetId(poll(refused, srv("cmh12q", "chart?", T0 + 300)), "local-h12q", none) === null);
    const inFlight = poll(sent(sm.EMPTY_FEED, "local-h12s", "chart?", T0), srv("cmh12s", "chart?", T0 + 300));
    check("H12 a copy only HELD for an in-flight parent is not its id yet", sm.copyIdOf(inFlight, "local-h12s") === null);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H13  each settle shows only what it may: stored rows only in a room with no backend, notices in memory elsewhere", () => {
    const seeded: ChatMessageVM = { id: "seed-c-x-welcome", handle: "creator", displayName: "Creator", avatarUrl: null, text: "welcome", ts: T0 - 3_600 * SEC, pinned: true };
    // What the old local-first model stored under a real room's key after a
    // 403: a send that reached nobody, and a walkthrough kick line.
    const stored = typedRow("local-old", "typed on main after a 403", T0 - 600 * SEC);
    const storedSys: ChatMessageVM = { id: "local-sys-old", handle: "system", displayName: "System", avatarUrl: null, text: "@x was kicked from the chat", ts: T0 - 300 * SEC, system: true };
    const layer = [seeded, stored, storedSys];
    const notice: ChatMessageVM = { id: "local-sys-now", handle: "system", displayName: "System", avatarUrl: null, text: "@maxg just joined the chat", ts: T0 + 5 * SEC, system: true };
    const refused = sm.addSend(sm.EMPTY_FEED, sm.makeSend(typedRow("local-h13", "gm", T0 + 10 * SEC), null, null, "refused"));
    const ids = (v: ChatMessageVM[] | null) => (v === null ? "(spinner)" : v.map((m) => `${m.id}${m.status ? `:${m.status}` : ""}`).join(","));
    const view = (want: string, got: ChatMessageVM[] | null, name: string) => check(name, ids(got) === want, `got  ${ids(got)}\n      want ${want}`);
    view("seed-c-x-welcome,local-old,local-sys-old", sm.roomView("local", sm.EMPTY_FEED, layer, []), "H13 no backend: the whole local layer, as it always was");
    view("seed-c-x-welcome,local-sys-now,local-h13:failed", sm.roomView("no-access", refused, layer, [notice]),
      "H13 no access: the seeded history only — no stored row reads as delivered — with its Not sent sends and this mount's notices");
    view("seed-c-x-welcome", sm.roomView("chat-off", sm.EMPTY_FEED, layer, []), "H13 chat off (never rendered, but the same rule)");
    const live = poll(sm.EMPTY_FEED, srv("cmh13", "gm", T0 + 20 * SEC, { handle: "someoneelse" }));
    view("local-sys-now,cmh13", sm.roomView("server", live, layer, [notice]), "H13 server-backed: the server's rows and this mount's notices, nothing stored");
    view("local-sys-now,local-h13:failed", sm.roomView(null, refused, layer, [notice]), "H13 not settled yet: only what this mount typed and announced");
    view("(spinner)", sm.roomView(null, sm.EMPTY_FEED, layer, []), "H13 …and with nothing of its own, the spinner — not an empty room");
    view("(spinner)", sm.roomView("local", sm.EMPTY_FEED, null, []), "H13 a local room whose layer is not read yet: the spinner");
    // A notice announced before the room answered (rule 7).
    const q = [sm.makeSend(typedRow("local-h13q", "gm", T0 + 2 * SEC), null, null, "queued")];
    const early: ChatMessageVM = { ...notice, id: "local-sys-early", ts: T0 + SEC };
    const lp = sm.settleQueue(q, "local", [early]);
    check("H13 a local settle hands the waiting notices to the local layer with the waiting sends, in time order", lp.local.map((m) => m.id).join(",") === "local-sys-early,local-h13q", lp.local.map((m) => m.id).join(","));
    for (const v of ["server", "no-access", "chat-off"] as const) {
      check(`H13 ${v}: a notice is never handed to the local layer (it stays in memory)`, sm.settleQueue(q, v, [early]).local.length === 0);
    }
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H14  a send's clientId pairs its row exactly — and a Retry reuses it, so it never lands twice", async () => {
    const C = "cid-h14-aaaaaaaa";
    const pairsOf = (f: Feed) => [...sm.matchCopies(f)].map(([row, x]) => `${row}→${x.id}`).sort().join(",");
    // ── exact beats identical text ──
    let f = sentC(sm.EMPTY_FEED, "local-h14a", "gm", T0, C);
    // The viewer's other device said gm first (no key: an old app) — the
    // text / time rule alone would take it as this send's copy.
    f = poll(f, srv("cmh14phone", "gm", T0 + 200), srvC("cmh14own", "gm", T0 + 400, C));
    check("H14 the row carrying the send's clientId is its copy, not the earlier identical gm", pairsOf(f) === "cmh14own→local-h14a", pairsOf(f));
    screenIs("H14 …in flight: that row is held, the other device's gm shows", f, [`local-h14a "gm" Sending…`, `cmh14phone "gm" delivered`]);
    screenIs("H14 …the POST answers it: both real messages, once each", sm.answerSend(f, "local-h14a", SENT(srvC("cmh14own", "gm", T0 + 400, C))), [`cmh14phone "gm" delivered`, `cmh14own "gm" delivered`]);
    screenIs("H14 …no answer: the exact row delivers it — the same two", sm.answerSend(f, "local-h14a", NO_ANSWER), [`cmh14phone "gm" delivered`, `cmh14own "gm" delivered`]);
    let g = poll(sm.answerSend(sentC(sm.EMPTY_FEED, "local-h14b", "gm", T0, C), "local-h14b", NO_ANSWER), srv("cmh14phone2", "gm", T0 + 200));
    screenIs("H14 before the exact row arrives, an unkeyed gm may stand in for a Not confirmed send (the text rule, as ever)", g, [`cmh14phone2 "gm" delivered`]);
    g = poll(g, srvC("cmh14own2", "gm", T0 + 400, C));
    screenIs("H14 …and when the exact row lands it takes its send back: both messages, once each", g, [`cmh14phone2 "gm" delivered`, `cmh14own2 "gm" delivered`]);
    // ── a row carrying ANOTHER key is nobody's copy ──
    screenIs(
      "H14 a gm carrying another clientId (the viewer's other tab) is never held for this send, however well its text and time fit",
      poll(sentC(sm.EMPTY_FEED, "local-h14c", "gm", T0, C), srvC("cmh14tab", "gm", T0 + 300, "cid-h14-othertab")),
      [`local-h14c "gm" Sending…`, `cmh14tab "gm" delivered`]
    );
    // Updated on purpose 2026-10-20 (moderation review, S2-client-moderation-7).
    // This used to pin that a row carrying the key but read as someone
    // else's is not the send's copy. The route serves a row's clientId to its
    // own sender only (serializeMessage: `m.sender.id === viewerId ?
    // m.clientId : null`), so no such row can come from the server; the one
    // real way a keyed row reads as someone else's is a room that does not
    // know the viewer's handle yet (a host that passed none, an /api/me that
    // failed) — and there `mine` left the send "Not confirmed" beside its own
    // row. The key alone pairs it now.
    const unknownViewer = sm.receivePoll(sm.answerSend(sentC(sm.EMPTY_FEED, "local-h14s", "gm", T0, C), "local-h14s", NO_ANSWER), [srvC("cmh14s", "gm", T0 + 300, C)], null);
    check("H14 (a keyed row read while the room does not know the viewer reads as someone else's: mine false)", unknownViewer.rows[0]?.mine === false, JSON.stringify(unknownViewer.rows[0]));
    screenIs(
      "H14 …it still delivers its Not confirmed send — the server serves a clientId to its sender only, so the key alone is proof",
      unknownViewer,
      [`cmh14s "gm" delivered`]
    );
    screenIs(
      "H14 …and is held while that send's POST is in flight (shown once)",
      sm.receivePoll(sentC(sm.EMPTY_FEED, "local-h14t", "gm", T0, C), [srvC("cmh14t", "gm", T0 + 300, C)], null),
      [`local-h14t "gm" Sending…`]
    );
    // ── Retry: the same key, and no time / arrival guess for its row ──
    let r = sm.answerSend(sentC(sm.EMPTY_FEED, "local-h14r", "gm", T0, C), "local-h14r", NO_ANSWER);
    r = sm.requeueSend(r, "local-h14r", T0 + 60 * SEC);
    check("H14 Retry keeps the send's clientId (one key per typed message)", r.sends[0]?.clientId === C, String(r.sends[0]?.clientId));
    r = sm.startPost(r, "local-h14r", T0 + 60 * SEC, CLOCK, false);
    const firstTry = srvC("cmh14r", "gm", T0 + 300, C); // the FIRST POST's write, stamped a minute before the Retry began
    const polled = poll(r, firstTry);
    screenIs("H14 the first try's row arrives while the Retry is in flight: held — one message, Sending…", polled, [`local-h14r "gm" Sending…`]);
    const idem = sm.answerSend(polled, "local-h14r", SENT(firstTry));
    screenIs("H14 …the Retry's POST answers that same row (the server's idempotent answer): shown once", idem, [`cmh14r "gm" delivered`]);
    check("H14 …and the send has left the model", idem.sends.length === 0 && idem.rows.length === 1);
    screenIs("H14 …the idempotent answer first and the poll's copy after: still once", poll(sm.answerSend(r, "local-h14r", SENT(firstTry)), firstTry), [`cmh14r "gm" delivered`]);
    screenIs("H14 …the Retry gets no answer either: its row still delivers it — once", sm.answerSend(polled, "local-h14r", NO_ANSWER), [`cmh14r "gm" delivered`]);
    screenIs(
      "H14 …the limiter refuses the Retry (429): the first try's row is proof it landed — delivered, never \"Not sent\" beside its own row",
      poll(sm.answerSend(r, "local-h14r", REFUSED), firstTry),
      [`cmh14r "gm" delivered`]
    );
    const unkeyed = poll(
      sm.answerSend(sm.startPost(sm.requeueSend(sm.answerSend(sent(sm.EMPTY_FEED, "local-h14o", "gm", T0), "local-h14o", NO_ANSWER), "local-h14o", T0 + 60 * SEC), "local-h14o", T0 + 60 * SEC, CLOCK, false), "local-h14o", NO_ANSWER),
      srv("cmh14o", "gm", T0 + 300)
    );
    screenIs(
      "H14 (the same history with no key on the row — an older server: stamped before the Retry, it cannot be matched, and the room shows it beside a Not confirmed send. The key is what ends that pair.)",
      unkeyed,
      [`cmh14o "gm" delivered`, `local-h14o "gm" Not confirmed`]
    );
    // ── mixed rows ──
    let mix = sentC(sm.EMPTY_FEED, "local-h14m1", "gm", T0, "cid-h14-m1");
    mix = sentC(mix, "local-h14m2", "gm", T0 + SEC, "cid-h14-m2");
    mix = sent(mix, "local-h14m3", "gm", T0 + 2 * SEC); // a send made with no key
    const x = srv("cmh14x", "gm", T0 + 2_500);
    const y = srvC("cmh14y", "gm", T0 + 2_600, "cid-h14-m2");
    const z = srvC("cmh14z", "gm", T0 + 2_700, "cid-h14-m1");
    const mixed = poll(mix, x, y, z);
    check(
      "H14 mixed rows: each keyed row takes its own send, the unkeyed one the send the exact pass left (by the text / time rule)",
      pairsOf(mixed) === "cmh14x→local-h14m3,cmh14y→local-h14m2,cmh14z→local-h14m1",
      pairsOf(mixed)
    );
    screenIs("H14 …all three held while their POSTs are out", mixed, [`local-h14m1 "gm" Sending…`, `local-h14m2 "gm" Sending…`, `local-h14m3 "gm" Sending…`]);
    const done = sm.answerSend(sm.answerSend(sm.answerSend(mixed, "local-h14m1", SENT(z)), "local-h14m2", SENT(y)), "local-h14m3", SENT(x));
    screenIs("H14 …and answered, three messages, once each", done, [`cmh14x "gm" delivered`, `cmh14y "gm" delivered`, `cmh14z "gm" delivered`]);
    const partial = poll(mix, x, y);
    check(
      "H14 an unkeyed row takes the earliest-posted send the exact pass left (the old rule), never a keyed send's own row",
      pairsOf(partial) === "cmh14x→local-h14m1,cmh14y→local-h14m2",
      pairsOf(partial)
    );
    // ── the wire ──
    const realFetch = globalThis.fetch;
    const bodies: Record<string, unknown>[] = [];
    try {
      globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true, message: srvC("cmh14w", "gm", T0, C) }), { status: 200, headers: { "Content-Type": "application/json" } });
      }) as unknown as typeof fetch;
      await ss.sendRoomMessage("c-x", { body: "gm", clientId: C });
      await ss.sendRoomMessage("c-x", { body: "gm", clientId: C }); // its Retry
      await ss.sendRoomMessage("c-x", { body: "gm", clientId: "not a key!" });
      await ss.sendRoomMessage("c-x", { body: "gm" });
    } finally {
      globalThis.fetch = realFetch;
    }
    check("H14 the POST carries the send's clientId — the same one on its Retry", bodies[0]?.clientId === C && bodies[1]?.clientId === C, JSON.stringify(bodies.slice(0, 2)));
    check("H14 …and never one outside the route's grammar (that would refuse the whole send 400)", bodies.length === 4 && !("clientId" in bodies[2]) && !("clientId" in bodies[3]), JSON.stringify(bodies.slice(2)));
    const keys = Array.from({ length: 200 }, () => ss.newClientId());
    check(
      "H14 newClientId: 200 keys, every one in the route's grammar /^[A-Za-z0-9_-]{8,64}$/, no two alike",
      keys.every((k) => ss.CLIENT_ID_PATTERN.test(k)) && new Set(keys).size === keys.length && String(ss.CLIENT_ID_PATTERN) === String(/^[A-Za-z0-9_-]{8,64}$/),
      keys.find((k) => !ss.CLIENT_ID_PATTERN.test(k)) ?? ""
    );
    const gc = globalThis as unknown as { crypto?: unknown };
    const desc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    if (desc?.configurable) {
      try {
        Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true, writable: true });
        const fb = Array.from({ length: 50 }, () => ss.newClientId());
        check("H14 …and without crypto.randomUUID too (the fallback)", fb.every((k) => ss.CLIENT_ID_PATTERN.test(k)) && new Set(fb).size === fb.length && gc.crypto !== undefined, fb[0]);
      } finally {
        Object.defineProperty(globalThis, "crypto", desc);
      }
    }
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H15  moderation notices are the room's lines, and a ban takes the person's history with it", () => {
    const BOB = { id: "u-bob", handle: "bob" };
    /** A notice row as the PATCH writes it: the owner (the viewer) as sender. */
    const notice = (id: string, kind: "warn" | "kick" | "ban", text: string, at: number, target = BOB): ServerRoomMessage => ({
      ...srv(id, text, at),
      kind,
      target,
    });
    const vm = ss.vmFromServerMessage(notice("cmn1", "warn", "@bob was warned by an admin", T0), VIEWER);
    check(
      "H15 a row with a kind is a system line: not the viewer's (the owner wrote it), no author id to DM or moderate, its kind kept",
      vm.system === true && vm.notice === "warn" && vm.mine === false && vm.userId === undefined && vm.handle === "system" && vm.text === "@bob was warned by an admin",
      JSON.stringify(vm)
    );
    const plain = ss.vmFromServerMessage(srvC("cmp", "gm", T0, "cid-h15-plain"), VIEWER);
    check("H15 a plain row is not (and keeps its clientId)", plain.system !== true && plain.notice === undefined && plain.mine === true && plain.clientId === "cid-h15-plain", JSON.stringify(plain));
    check(
      "H15 a kind this build does not know is still a notice — never shown as the owner speaking",
      ss.vmFromServerMessage({ ...srv("cmq", "@bob was muted", T0), kind: "mute" as unknown as "warn" }, VIEWER).system === true
    );
    // A ban in a room already open.
    let f = poll(sm.EMPTY_FEED, srv("cmb1", "gm", T0, { handle: "bob" }), srv("cmb2", "wagmi", T0 + SEC, { handle: "alice" }), srv("cmb3", "lol", T0 + 2 * SEC, { handle: "bob" }));
    f = poll(f, notice("cmbN", "ban", "@bob was banned from the chat", T0 + 10 * SEC));
    screenIs(
      "H15 a ban notice takes the banned person's earlier rows out of a room already open; everyone else's and the notice stay",
      f,
      [`cmb2 "wagmi" delivered`, `cmbN "@bob was banned from the chat" delivered`]
    );
    screenIs("H15 …and the poll carrying it again changes nothing", poll(f, notice("cmbN", "ban", "@bob was banned from the chat", T0 + 10 * SEC)), [`cmb2 "wagmi" delivered`, `cmbN "@bob was banned from the chat" delivered`]);
    const wk = poll(poll(sm.EMPTY_FEED, srv("cmw1", "gm", T0, { handle: "bob" })), notice("cmwN", "warn", "@bob was warned by an admin", T0 + SEC), notice("cmkN", "kick", "@bob was removed from the chat", T0 + 2 * SEC));
    screenIs("H15 a warn or a kick hides nothing", wk, [`cmw1 "gm" delivered`, `cmwN "@bob was warned by an admin" delivered`, `cmkN "@bob was removed from the chat" delivered`]);
    screenIs(
      "H15 rows in the SAME page as an old ban notice are the server's current answer (an unban since): never hidden",
      poll(sm.EMPTY_FEED, notice("cmsN", "ban", "@bob was banned from the chat", T0 + 10 * SEC), srv("cms1", "back", T0 + 20 * SEC, { handle: "bob" })),
      [`cmsN "@bob was banned from the chat" delivered`, `cms1 "back" delivered`]
    );
    const idless: ServerRoomMessage = { ...srv("cmi1", "gm", T0, { handle: "Bob" }), sender: { handle: "Bob", displayName: "Bob", avatarUrl: null } };
    screenIs("H15 a row from before sender ids (no userId) goes by handle", poll(poll(sm.EMPTY_FEED, idless), notice("cmiN", "ban", "@bob was banned from the chat", T0 + SEC)), [`cmiN "@bob was banned from the chat" delivered`]);
    const renamed = poll(poll(sm.EMPTY_FEED, srv("cmr1", "gm", T0, { handle: "bobby" })), notice("cmrN", "ban", "@bob was banned from the chat", T0 + SEC, { id: "u-bobby", handle: "bob" }));
    screenIs("H15 …while a row WITH a user id goes by the id, whatever the handle says", renamed, [`cmrN "@bob was banned from the chat" delivered`]);
    // The owner's PATCH answer joins the same way (ChatRoom merges it through receivePoll).
    const own = poll(sm.EMPTY_FEED, srv("cmo1", "gm", T0, { handle: "bob" }), srv("cmo2", "gm", T0 + SEC));
    screenIs(
      "H15 the owner's own ban answer drops bob's rows, never the owner's",
      sm.receivePoll(own, [notice("cmoN", "ban", "@bob was banned from the chat", T0 + 5 * SEC)], VIEWER),
      [`cmo2 "gm" delivered`, `cmoN "@bob was banned from the chat" delivered`]
    );
    screenIs(
      "H15 dropAuthorRows (a ban answered with no notice) keeps rows newer than the ban and every system line",
      sm.dropAuthorRows(poll(sm.EMPTY_FEED, srv("cmd1", "gm", T0, { handle: "bob" }), notice("cmdN", "warn", "@bob was warned by an admin", T0 + SEC), srv("cmd2", "later", T0 + 9 * SEC, { handle: "bob" })), BOB, T0 + 5 * SEC),
      [`cmdN "@bob was warned by an admin" delivered`, `cmd2 "later" delivered`]
    );
    // A notice is never the copy of the owner's own identical send.
    const same = poll(sent(sm.EMPTY_FEED, "local-h15", "@bob was warned by an admin", T0), notice("cmeN", "warn", "@bob was warned by an admin", T0 + 300));
    screenIs("H15 a notice is never the copy of the owner's identical send", same, [`local-h15 "@bob was warned by an admin" Sending…`, `cmeN "@bob was warned by an admin" delivered`]);
    // Banned / removed are final: nothing of the local layer, nothing sends.
    const seeded: ChatMessageVM = { id: "seed-c-x-welcome", handle: "creator", displayName: "Creator", avatarUrl: null, text: "welcome", ts: T0 - 3_600 * SEC, pinned: true };
    for (const v of ["banned", "removed"] as const) {
      const view = sm.roomView(v, sm.EMPTY_FEED, [seeded], []);
      check(`H15 ${v}: final — no seeded or stored row shows, and a send typed there is refused`, view !== null && view.length === 0 && sm.newSendRoute(v) === "refused", JSON.stringify(view));
    }
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H16  serverSync reads a ban, a removal and a moderation answer as what the server said", async () => {
    const realFetch = globalThis.fetch;
    const json = (status: number, b: unknown) => (async () =>
      new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;
    const sentBodies: Record<string, unknown>[] = [];
    const capture = (status: number, b: unknown) => (async (_u: unknown, init?: { body?: unknown }) => {
      sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    try {
      const READS: [string, typeof fetch, unknown][] = [
        ["403 BANNED", json(403, { ok: false, error: "BANNED" }), ss.ROOM_BANNED],
        ["403 MEMBERS_ONLY", json(403, { ok: false, error: "MEMBERS_ONLY" }), ss.ROOM_MEMBERS_ONLY],
        ["403 GATE_NOT_MET", json(403, { ok: false, error: "GATE_NOT_MET" }), ss.ROOM_GATE_NOT_MET],
        ["403 with another code", json(403, { ok: false, error: "SOMETHING_ELSE" }), ss.ROOM_NO_ACCESS],
        ["403 with no body", (async () => new Response("<html>forbidden</html>", { status: 403 })) as unknown as typeof fetch, ss.ROOM_NO_ACCESS],
        ["401", json(401, { ok: false, error: "UNAUTHORIZED" }), ss.ROOM_NO_ACCESS],
      ];
      for (const [what, answer, want] of READS) {
        globalThis.fetch = answer;
        const got = await ss.fetchRoomMessagesDetailed("sq-x");
        check(`H16 a read answered ${what} → ${String(want)}`, got === want, String(got));
      }
      for (const code of ["BANNED", "MEMBERS_ONLY", "GATE_NOT_MET"]) {
        globalThis.fetch = json(403, { ok: false, error: code });
        check(`H16 …the coarse read keeps its old meaning for ${code} (null)`, (await ss.fetchRoomMessages("sq-x")) === null);
      }
      const N = { ...srv("cmh16n", "@bob was banned from the chat", T0), kind: "ban" as const, target: { id: "u-bob", handle: "bob" } };
      globalThis.fetch = capture(200, { ok: true, action: "ban", notice: N });
      const banned = await ss.moderateRoomMessage("c-x", "cmh16m", "ban", "  spam  ");
      check("H16 a ban answered ok → ok, with the server's notice", banned.ok === true && banned.notice?.id === "cmh16n", JSON.stringify(banned));
      check(
        "H16 …the PATCH names the MESSAGE (the server finds its author) and a trimmed reason — never a target id or handle",
        JSON.stringify(sentBodies[0]) === JSON.stringify({ action: "ban", messageId: "cmh16m", reason: "spam" }),
        JSON.stringify(sentBodies[0])
      );
      const REFUSALS: [string, typeof fetch, string][] = [
        ["403 NOT_ADMIN", json(403, { ok: false, error: "NOT_ADMIN" }), "NOT_ADMIN"],
        ["400 CANNOT_MODERATE_OWNER", json(400, { ok: false, error: "CANNOT_MODERATE_OWNER" }), "CANNOT_MODERATE_OWNER"],
        ["422 NEED_ONE_MEMBER", json(422, { ok: false, error: "NEED_ONE_MEMBER" }), "NEED_ONE_MEMBER"],
        ["429 RATE_LIMITED", json(429, { ok: false, error: "RATE_LIMITED" }), "RATE_LIMITED"],
        ["502 from a proxy (HTML)", (async () => new Response("<html>bad gateway</html>", { status: 502 })) as unknown as typeof fetch, ss.MODERATION_NO_ANSWER],
        ["200 that is not ok", json(200, { ok: false }), ss.MODERATION_NO_ANSWER],
        ["a dropped connection", (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch, ss.MODERATION_NO_ANSWER],
      ];
      for (const [what, answer, want] of REFUSALS) {
        globalThis.fetch = answer;
        const out = await ss.moderateRoomMessage("c-x", "cmh16m", "kick");
        check(`H16 a kick answered ${what} → not ok (${want}) — nothing shows as done`, out.ok === false && out.error === want, JSON.stringify(out));
      }
      globalThis.fetch = capture(200, { ok: true });
      const lifted = await ss.unbanRoomUser("c-x", "u-bob");
      check("H16 unban sends {action: \"unban\", userId} and reads ok", lifted.ok === true && JSON.stringify(sentBodies[sentBodies.length - 1]) === JSON.stringify({ action: "unban", userId: "u-bob" }), JSON.stringify(sentBodies[sentBodies.length - 1]));
      globalThis.fetch = json(200, { bans: [{ userId: "u-bob", handle: "bob", displayName: "", avatarUrl: null, reason: "spam", createdAt: iso(T0) }, { handle: "noid" }] });
      const list = await ss.fetchRoomBans("c-x");
      check(
        "H16 the bans list reads the live bans (a malformed entry dropped, a blank name falls back to the handle)",
        list.ok === true && list.bans.length === 1 && list.bans[0].displayName === "bob" && list.bans[0].reason === "spam",
        JSON.stringify(list)
      );
      globalThis.fetch = json(403, { ok: false, error: "NOT_ADMIN" });
      const refused = await ss.fetchRoomBans("c-x");
      check("H16 …and a non-owner's read is a refusal, never an empty list", refused.ok === false && refused.error === "NOT_ADMIN", JSON.stringify(refused));
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  // ───────────────────────────────────────────────────────────────────────
  // H17–H20 added 2026-10-20 (moderation review: S2-client-clientid-1/-2,
  // S2-client-moderation-3/-4).
  await scenario("H17  a send an admin deleted never comes back — no empty row, no \"Not confirmed\", no Retry", () => {
    const C = "cid-h17-aaaaaaaa";
    /** The route's tombstone: body "", deleted, and the key — its sender's. */
    const tomb = (id: string, at: number, clientId: string | null = C): ServerRoomMessage => ({ ...srvC(id, "", at, clientId), deleted: true });
    const retry = (f: Feed, id: string) => sm.startPost(sm.requeueSend(f, id, T0 + 60 * SEC), id, T0 + 60 * SEC, CLOCK, false);
    const lost = sm.answerSend(sentC(sm.EMPTY_FEED, "local-h17", "gm", T0, C), "local-h17", NO_ANSWER);
    screenIs("H17 the POST's answer was lost: Not confirmed", lost, [`local-h17 "gm" Not confirmed`]);
    // Poll first: the owner deleted the row before this mount ever showed it.
    const polled = poll(lost, tomb("cmh17", T0 + 300));
    screenIs("H17 poll first: the tombstone carrying the send's clientId takes the send with it — nothing shows, no Retry to post it again", polled, []);
    check("H17 …the send left the model, and no row joined", polled.sends.length === 0 && polled.rows.length === 0, JSON.stringify({ sends: polled.sends.map((x) => x.id), rows: polled.rows.map((x) => x.id) }));
    screenIs("H17 …and a page read before the delete, still carrying the row live, never brings it back", poll(polled, srvC("cmh17", "gm", T0 + 300, C)), []);
    // Retry first: in flight when the tombstone arrives.
    const inFlight = poll(retry(lost, "local-h17"), tomb("cmh17", T0 + 300));
    screenIs("H17 Retry in flight, then the tombstone: the send waits for its POST's answer (Sending…)", inFlight, [`local-h17 "gm" Sending…`]);
    const replay = sm.answerSend(inFlight, "local-h17", SENT(tomb("cmh17", T0 + 300)));
    screenIs("H17 …the Retry's idempotent answer is the tombstone: nothing shows — never an empty bubble read as delivered", replay, []);
    check("H17 …no row with an empty body joined, and the send is gone", replay.rows.length === 0 && replay.sends.length === 0, JSON.stringify(replay.rows));
    const direct = sm.answerSend(retry(lost, "local-h17"), "local-h17", SENT(tomb("cmh17", T0 + 300)));
    screenIs("H17 the Retry's answer is the first word of the delete: the same — nothing", direct, []);
    screenIs("H17 …and the poll's tombstone after it changes nothing", poll(direct, tomb("cmh17", T0 + 300)), []);
    // The first POST still out when its row was deleted.
    let first = poll(sentC(sm.EMPTY_FEED, "local-h17f", "gm", T0, C), tomb("cmh17f", T0 + 300));
    screenIs("H17 the first POST still out when the tombstone arrives: Sending… until it answers", first, [`local-h17f "gm" Sending…`]);
    first = sm.answerSend(first, "local-h17f", SENT(srvC("cmh17f", "gm", T0 + 300, C)));
    screenIs("H17 …its answer (the row as written, before the delete) does not bring the deleted message back", first, []);
    // Whatever the send's phase.
    screenIs("H17 a Retry the limiter refused (Not sent) whose first try's row was deleted: the tombstone takes it too", poll(sm.answerSend(retry(lost, "local-h17"), "local-h17", REFUSED), tomb("cmh17", T0 + 300)), []);
    screenIs("H17 …as it does a Retry still waiting in line", poll(sm.requeueSend(lost, "local-h17", T0 + 60 * SEC), tomb("cmh17", T0 + 300)), []);
    // Not this send's.
    screenIs("H17 a tombstone carrying another key (the viewer's other tab) leaves the send as it was", poll(lost, tomb("cmh17x", T0 + 300, "cid-h17-othertab")), [`local-h17 "gm" Not confirmed`]);
    screenIs("H17 …as does one carrying none", poll(lost, tomb("cmh17y", T0 + 300, null)), [`local-h17 "gm" Not confirmed`]);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H18  a Retry waiting in line behind a slow send takes its own row — one message, never twice", () => {
    const CA = "cid-h18-aaaaaaaa";
    const CB = "cid-h18-bbbbbbbb";
    let f = sm.answerSend(sentC(sm.EMPTY_FEED, "local-h18a", "gm", T0, CA), "local-h18a", NO_ANSWER);
    f = sentC(f, "local-h18b", "wagmi", T0 + 5 * SEC, CB); // B's POST is slow
    f = sm.requeueSend(f, "local-h18a", T0 + 10 * SEC); // Retry A: it waits behind B (serialChain)
    screenIs("H18 Retry A waits in line behind B's slow POST", f, [`local-h18b "wagmi" Sending…`, `local-h18a "gm" Sending…`]);
    const firstTry = srvC("cmh18a", "gm", T0 + 300, CA);
    f = poll(f, firstTry);
    screenIs("H18 A's first try's row arrives while A waits: A shows once — its row, delivered", f, [`cmh18a "gm" delivered`, `local-h18b "wagmi" Sending…`]);
    check("H18 …it is A's copy (a reply to A threads to it)", sm.copyIdOf(f, "local-h18a") === "cmh18a" && sm.replyTargetId(f, "local-h18a", new Map()) === "cmh18a");
    const turned = sm.confirmByCopy(f, "local-h18a");
    screenIs("H18 A's turn comes: confirmed by its own row — nothing posted again, the screen unchanged", turned, [`cmh18a "gm" delivered`, `local-h18b "wagmi" Sending…`]);
    check("H18 …A left the model, B is untouched", turned.sends.map((x) => x.id).join() === "local-h18b" && turned.confirmed["cmh18a"] === true, turned.sends.map((x) => x.id).join());
    check("H18 confirmByCopy changes nothing for a send with no exact row of its own", sm.confirmByCopy(turned, "local-h18b") === turned && sm.confirmByCopy(turned, "local-nope") === turned);
    // Had it posted anyway: the replay answers that same row — still once.
    let p = sm.startPost(f, "local-h18a", T0 + 40 * SEC, CLOCK, false);
    p = sm.answerSend(sm.answerSend(p, "local-h18b", SENT(srvC("cmh18b", "wagmi", T0 + 5_300, CB))), "local-h18a", SENT(firstTry));
    screenIs("H18 posted anyway, the replay answers that same row: each message once", p, [`cmh18a "gm" delivered`, `cmh18b "wagmi" delivered`]);
    // An unkeyed identical gm is no proof for a queued send.
    let u = sm.requeueSend(sm.answerSend(sentC(sm.EMPTY_FEED, "local-h18u", "gm", T0, CA), "local-h18u", NO_ANSWER), "local-h18u", T0 + 10 * SEC);
    u = poll(u, srv("cmh18phone", "gm", T0 + 11 * SEC));
    screenIs("H18 an unkeyed gm (the viewer's old app) never stands in for a queued Retry: both show", u, [`local-h18u "gm" Sending…`, `cmh18phone "gm" delivered`]);
    check("H18 …and its turn still posts it", sm.copyIdOf(u, "local-h18u") === null && sm.confirmByCopy(u, "local-h18u") === u);
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H19  a ban this mount saw keeps the banned person's rows out of every later page", () => {
    const BOB = { id: "u-bob", handle: "bob" };
    const banN: ServerRoomMessage = { ...srv("cmh19N", "@bob was banned from the chat", T0 + 10 * SEC), kind: "ban", target: BOB };
    const N = `cmh19N "@bob was banned from the chat" delivered`;
    let f = poll(sm.EMPTY_FEED, srv("cmh19a", "gm", T0, { handle: "alice" }));
    f = sm.receivePoll(f, [banN], VIEWER); // the owner's own Ban answer
    // The owner's poll went out just before the Ban committed and lands after.
    const stale = [srv("cmh19b", "spam2", T0 + 8 * SEC, { handle: "bob" }), srv("cmh19c", "lol", T0 + 9 * SEC, { handle: "alice" })];
    const late = poll(f, ...stale);
    screenIs("H19 a page read before the ban committed: bob's row never joins, alice's does", late, [`cmh19a "gm" delivered`, `cmh19c "lol" delivered`, N]);
    screenIs("H19 …the same page carrying the notice again: the same", poll(f, ...stale, banN), [`cmh19a "gm" delivered`, `cmh19c "lol" delivered`, N]);
    screenIs("H19 …bob's rows from AFTER the ban (an unban since) join as ever", poll(late, srv("cmh19d", "back", T0 + 20 * SEC, { handle: "bob" })), [`cmh19a "gm" delivered`, `cmh19c "lol" delivered`, N, `cmh19d "back" delivered`]);
    screenIs(
      "H19 rows in the SAME page as a ban notice still stay (a first page after an unban shows the restored history)",
      poll(sm.EMPTY_FEED, banN, srv("cmh19e", "old", T0 + 5 * SEC, { handle: "bob" })),
      [`cmh19e "old" delivered`, N]
    );
    screenIs("H19 …matched by user id, whatever the handle says", poll(f, { ...srv("cmh19r", "spam", T0 + 9 * SEC, { handle: "bobby" }), sender: { id: "u-bob", handle: "bobby", displayName: "bobby", avatarUrl: null } }), [`cmh19a "gm" delivered`, N]);
    // A ban answered with no notice is remembered the same way.
    let g = poll(sm.EMPTY_FEED, srv("cmh19g", "gm", T0, { handle: "bob" }));
    g = sm.dropAuthorRows(g, BOB, T0 + 10 * SEC);
    screenIs("H19 a ban answered with no notice: bob's rows go, and a later stale page's never come back", poll(g, srv("cmh19h", "spam", T0 + 9 * SEC, { handle: "bob" })), []);
    check(
      "H19 one remembered ban per person (the latest)",
      sm.dropAuthorRows(sm.dropAuthorRows(g, BOB, T0 + 5 * SEC), BOB, T0 + 30 * SEC).bans.length === 1 &&
        sm.dropAuthorRows(g, BOB, T0 + 30 * SEC).bans[0]?.ts === T0 + 30 * SEC &&
        sm.dropAuthorRows(g, BOB, T0 + 5 * SEC).bans[0]?.ts === T0 + 10 * SEC,
      JSON.stringify(g.bans)
    );
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H20  a quote leaves with the row it quotes (a ban, a delete) — no open screen keeps the words", () => {
    const BOB = { id: "u-bob", handle: "bob" };
    const banN: ServerRoomMessage = { ...srv("cmh20N", "@bob was banned from the chat", T0 + 10 * SEC), kind: "ban", target: BOB };
    const N = `cmh20N "@bob was banned from the chat" delivered`;
    check("H20 a server row carries the id it replies to", ss.vmFromServerMessage(srv("cmh20q", "re", T0, { replyToId: "cmh20p" }), VIEWER).replyToId === "cmh20p");
    let f = poll(sm.EMPTY_FEED, srv("cmh20x", "<spam>", T0, { handle: "bob" }));
    f = poll(f, srv("cmh20y", "lol what", T0 + SEC, { handle: "alice", replyToId: "cmh20x" }));
    screenIs("H20 alice's reply quotes bob's spam", f, [`cmh20x "<spam>" delivered`, `cmh20y "lol what" delivered ↩<spam>`]);
    screenIs("H20 the ban takes bob's row AND alice's quote of it", poll(f, banN), [`cmh20y "lol what" delivered`, N]);
    screenIs("H20 …the owner's own ban answer the same", sm.receivePoll(f, [banN], VIEWER), [`cmh20y "lol what" delivered`, N]);
    screenIs("H20 an admin's delete the same", sm.dropRow(f, "cmh20x"), [`cmh20y "lol what" delivered`]);
    screenIs("H20 …and the server's tombstone on a poll", poll(f, { ...srv("cmh20x", "", T0, { handle: "bob" }), deleted: true }), [`cmh20y "lol what" delivered`]);
    screenIs(
      "H20 a reply in the SAME page as the ban never quotes the row the ban took",
      poll(poll(sm.EMPTY_FEED, srv("cmh20x", "<spam>", T0, { handle: "bob" })), srv("cmh20z", "reply", T0 + SEC, { handle: "alice", replyToId: "cmh20x" }), banN),
      [`cmh20z "reply" delivered`, N]
    );
    let h = sm.addSend(f, sm.makeSend(typedRow("local-h20", "ratio", T0 + 2 * SEC, { handle: "bob", displayName: "bob", text: "<spam>" }), null, "cmh20x", "queued"));
    h = sm.startPost(h, "local-h20", T0 + 2 * SEC, CLOCK, false);
    screenIs("H20 the viewer's own reply to it, still sending, quotes it", h, [`cmh20x "<spam>" delivered`, `cmh20y "lol what" delivered ↩<spam>`, `local-h20 "ratio" Sending… ↩<spam>`]);
    h = poll(h, banN);
    screenIs("H20 …until the ban: the quote goes, the send stays", h, [`cmh20y "lol what" delivered`, `local-h20 "ratio" Sending…`, N]);
    screenIs("H20 …and its POST's row joins with no quote", sm.answerSend(h, "local-h20", SENT(srv("cmh20s", "ratio", T0 + 2_300, { replyToId: "cmh20x" }))), [`cmh20y "lol what" delivered`, `cmh20s "ratio" delivered`, N]);
    screenIs(
      "H20 a quote of a row that stays is untouched",
      sm.dropRow(poll(f, srv("cmh20w", "other", T0 + 3 * SEC, { handle: "carol" })), "cmh20w"),
      [`cmh20x "<spam>" delivered`, `cmh20y "lol what" delivered ↩<spam>`]
    );
  });

  // ───────────────────────────────────────────────────────────────────────
  check(
    "H10 nothing about a server-backed send was written to storage (every scenario above)",
    mem.writes === 0 && mem.length === 0,
    `${mem.writes} storage write(s)`
  );
}

void (async () => {
  try {
    await sectionH();
  } catch (e) {
    check("§H ran without throwing", false, e instanceof Error ? (e.stack ?? e.message) : String(e));
  }
})().finally(() => {
  if (missing.size > 0) console.log(`\nnot found: ${[...missing].join(", ")}`);
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
});
