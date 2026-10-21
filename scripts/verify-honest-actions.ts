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
//       signed-out read of a room with no entity is a 404, not a 401; a host
//       hears of a Warn / Kick / Ban / Unban only after the server's ok, and
//       its member count follows the server's removedMember at once (FratRoom
//       re-reads its roster, CommunityPage takes one off); an unban's notice
//       cues one read of the room's first page (never the poll's cursor), and
//       the owner's own Unban does the same; a banned room asks again slowly
//       (as a no-access room does) and only a real page reopens it; every
//       OTHER viewer's member count follows a Kick / Ban on the room's poll
//       — the rooms GET answers Community.memberCount on every community
//       page (to members and non-members alike) and CommunityPage takes that
//       absolute count, ordered, never a move on a notice; the room tells a
//       page's Kick / Ban notices once per page (FratRoom re-reads its roster
//       once), never for history, never twice for the moderator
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
//       in line takes its own row, an unban gives the history back (the ban
//       set cleared, the first page's rows joining exactly once, quotes and
//       all — never a deleted one), the first-page read an unban cues is
//       asked once per unban and retried without looping, a host hears of a
//       moderation only after the server's ok (lifted out of ChatRoom /
//       BannedUsersSheet and run), the restore read gives back rows older
//       than the first page and never moves the poll's cursor (the room's
//       real merge lifted out and run against a fake paged rooms API), the
//       banned room's slow re-ask reopens it only on a real page and stops
//       saying "banned" once the server says the ban is over (lifted out and
//       run), the hosts' member counts follow removedMember and a roster read
//       begun before a Kick never lands (lifted out of FratRoom /
//       CommunityPage and run), every other viewer's count is the server's
//       absolute memberCount from each served page — the route's
//       resolveAccess (lifted and run) gives it to a non-member reader too,
//       serverSync reads it with when the page was asked, the room tells it
//       last on every page (none while the moderator's own PATCH is out),
//       and CommunityPage lands it only if asked after what the header
//       shows (a join / leave answer, the moderator's own answer, a removal,
//       a newer page), never while a join / leave is out, never a relative
//       move on a notice; a page's notices reach the host once per page (one
//       FratRoom roster read) — never for a mount's history, never twice for
//       the moderator (the room's merge, moderateOnServer and the hosts'
//       handlers lifted out and run together), and none of it touches
//       storage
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
import { createRequire } from "node:module";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import type { ChatMessageVM } from "../src/lib/chat/store";
import type { ServerRoomMessage } from "../src/lib/chat/serverSync";

const ROOT = join(__dirname, "..");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ts: any = createRequire(join(ROOT, "package.json"))("typescript");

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
      // Updated on purpose 2026-10-21 (member counts for other viewers): the
      // finally also hands on the member notices parked while it was out
      // (all but the PATCH's own — executed in §H27).
      /finally \{\s*moderatingRef\.current = false;\s*setModerating\(false\);\s*if \(parkedNoticesRef\.current === parked\) parkedNoticesRef\.current = null;\s*if \(epochRef\.current === epoch\) tellMemberNotices\(parked\.list\.filter\(\(n\) => n\.id !== own\)\);\s*\}/.test(onServer) &&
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
  // Added 2026-10-20 (moderation gaps, founder: "after a kick, the frat
  // header member count stays stale until the owner opens Manage Members";
  // "after an unban, the person's old messages reappear on the next full
  // page load instead of instantly"). The decisions are executed in §H21–H24;
  // these pin where each is wired.
  const fratSrc = read("src/components/frats/FratRoom.tsx");
  const communitySrc = read("src/components/communities/CommunityPage.tsx");
  const memberRemoved = body(fratSrc, /const memberRemoved = useCallback\(\s*\(target: \{ id: string; handle: string \}\) => \{/);
  check(
    "a host hears of a Kick / Ban only after the PATCH's ok, with the server's removedMember and the count that removal left — FratRoom re-reads its roster (dropping the target at once, never the founder), CommunityPage shows the answer's count as is (an older server's answer, with none: one off), never below 0; Warn and Unban move no count",
    okAt > 0 && onServer.search(/onUserModeratedRef\.current\?\.\(\s*action,/) > okAt &&
      /res\.removedMember,\s*res\.memberCount\s*\);/.test(onServer) &&
      /removedMember: data\.removedMember === true,\s*\.\.\.\(memberCount !== undefined \? \{ memberCount \} : \{\}\),/.test(read("src/lib/chat/serverSync.ts")) &&
      /removedMember: boolean,\s*memberCount\?: number\s*\) => void;/.test(s) &&
      /onUserModerated=\{\(action, target, removedMember\) => \{\s*if \(\(action === "kick" \|\| action === "ban"\) && removedMember\) memberRemoved\(target\);\s*\}\}/.test(fratSrc) &&
      /void refreshRoster\(\);/.test(memberRemoved) && /m\.founder \|\| !isTarget\(m\)/.test(memberRemoved) &&
      /if \(savingRef\.current === 0\) rosterSeqRef\.current \+= 1;/.test(memberRemoved) &&
      /onUserModerated=\{\(action, _target, removedMember, count\) => userModerated\(action, removedMember, count\)\}/.test(communitySrc) &&
      /if \(\(action === "kick" \|\| action === "ban"\) && removedMember\) \{\s*setMembers\(count !== undefined \? Math\.max\(0, count\) : \(m\) => Math\.max\(0, m - 1\)\);\s*\}/.test(communitySrc),
    `${f} / FratRoom.tsx / CommunityPage.tsx / serverSync.ts: onUserModerated after the ok; the hosts' count updates`
  );
  const mergeFn = body(s, /const merge = \(page: RoomFetchResult, viewer: string \| null, live = false, restoring = false\) => \{/);
  const readFirst = body(s, /const readFirstPage = async \(\) => \{/);
  const restoreOlder = body(s, /const restoreOlder = async \(/);
  const settleOnFn = body(s, /const settleOn = async \(page: RoomFetchResult\) => \{/);
  const inSheet = body(s, /\(room: string, b: RoomBanEntry, notice: ServerRoomMessage \| null, lifted: boolean\) => \{/);
  // Updated on purpose 2026-10-20 (moderation gaps review: R1-server-3 — a
  // first page read across an unban's commit can carry the notice and still
  // leave that person's rows out, so ANY page's fresh unban notice cues the
  // restore read, not only a poll's; R2-client-2 — the rows older than the
  // first page are paged for; R2-client-4 — the cue's predicate and order
  // are pinned, not just its presence, and the whole path runs in §H22b).
  const hadAt = mergeFn.indexOf("const had = feedRef.current;");
  const commitAt = mergeFn.indexOf("commitFeed((f) => receivePoll(f, batch, viewer));");
  const unbannedExpr = /const unbanned = ([\s\S]*?\);)\n/.exec(mergeFn)?.[1] ?? "";
  check(
    "an unban gives the history back on the poll the room already runs: a fresh unban notice in ANY merged page (a poll's, a first page's, a restore page's) cues the restore read — judged on the feed from BEFORE the merge, so a notice the feed already holds (or dropped) cues nothing",
    /if \(!restoring\) lastServerIdRef\.current = batch\[batch\.length - 1\]\.id;/.test(mergeFn) &&
      hadAt > 0 && hadAt < commitAt &&
      /^batch\.some\(\s*\(raw\) =>\s*noticeKindOf\(raw\) === "unban" &&\s*!raw\.deleted &&\s*!had\.gone\[raw\.id\] &&\s*!had\.rows\.some\(\(r\) => r\.id === raw\.id\)\s*\);$/.test(unbannedExpr) &&
      mergeFn.search(/if \(unbanned\) askFirstPage\(\);/) > commitAt &&
      /if \(\s*live &&\s*me &&\s*batch\.some\(/.test(mergeFn),
    `${f}: merge's unbanned predicate (from \`had\`, before the commit; no live guard) — the viewer's own kick / ban still live-only`
  );
  // Added 2026-10-21 (founder: "other viewers won't see the updated member
  // count until their next roster load … worth acting on"). Updated on
  // purpose the same day (review MC-1..MC-4): the count is the server's
  // absolute memberCount from every served page — never a move made on a
  // notice — and a page's notices reach the host once, as one list. The
  // decisions are executed in §H27; this pins where each is wired.
  const tellFn = body(s, /const tellMemberNotices = useCallback\(\(list: readonly MemberNotice\[\]\) => \{/);
  const metaFn = body(s, /const tellRoomMeta = useCallback\(\(page: RoomFetchResult\) => \{/);
  const metaCalls = [...mergeFn.matchAll(/\btellRoomMeta\(page\);/g)].map((m) => m.index ?? -1);
  check(
    "every OTHER reader's member count is the server's: merge tells the host each served page's memberCount — on the empty-page return too, and LAST (after the viewer's own removal); none while the moderator's own PATCH is out; a page's Kick / Ban notices go to the host ONCE, as one list (judged on the feed from BEFORE the commit, the first page only setting the floor); FratRoom re-reads its roster on them (never a local removal); CommunityPage takes the count from onRoomMeta and no notice",
    /let noticeFloor: number \| null = null;/.test(s) &&
      /const floor = noticeFloor;\s*if \(floor === null\) noticeFloor = memberNoticeFloor\(batch\);\s*if \(batch\.length === 0\) \{\s*tellRoomMeta\(page\);\s*return;\s*\}/.test(mergeFn) &&
      mergeFn.indexOf("const memberNews = floor === null ? [] : freshMemberNotices(had, batch, floor);") > hadAt &&
      mergeFn.indexOf("const memberNews = floor === null ? [] : freshMemberNotices(had, batch, floor);") < commitAt &&
      mergeFn.search(/if \(memberNews\.length > 0\) tellMemberNotices\(memberNews\);/) > commitAt &&
      metaCalls.length === 2 && (s.match(/\btellRoomMeta\(/g) ?? []).length === 2 &&
      metaCalls[1] > mergeFn.indexOf("noteRemoval(true);") && metaCalls[1] > mergeFn.search(/if \(memberNews\.length > 0\)/) &&
      /if \(list\.length > 0\) onMemberNoticeRef\.current\?\.\(list\);/.test(tellFn) && !/for \(const/.test(tellFn) &&
      /if \(page\.memberCount === undefined \|\| page\.askedAt === undefined\) return;\s*const parked = parkedNoticesRef\.current;\s*if \(parked && parked\.epoch === epochRef\.current\) return;\s*onRoomMetaRef\.current\?\.\(\{ memberCount: page\.memberCount, askedAt: page\.askedAt \}\);/.test(metaFn) &&
      (s.match(/\btellMemberNotices\(/g) ?? []).length === 2 &&
      /parkedNoticesRef\.current = parked;/.test(onServer) && /own = notice\?\.id \?\? null;/.test(onServer) &&
      /onMemberNotice\?: \(list: readonly MemberNotice\[\]\) => void;/.test(s) &&
      /onRoomMeta\?: \(meta: \{ memberCount: number; askedAt: number \}\) => void;/.test(s) &&
      /onMemberNotice=\{\(\) => memberNoticed\(\)\}/.test(fratSrc) &&
      !/setState\(/.test(body(fratSrc, /const memberNoticed = useCallback\(\(\) => \{/)) &&
      /onRoomMeta=\{\(meta\) => roomCount\(meta\)\}/.test(communitySrc) && !/onMemberNotice=/.test(communitySrc) &&
      /import \{ pageClock \} from "@\/lib\/chat\/serverSync";/.test(communitySrc) &&
      /function setMembers\(next: number \| \(\(m: number\) => number\)\) \{\s*countAtRef\.current = pageClock\(\);\s*setMemberCount\(next\);\s*\}/.test(communitySrc) &&
      /const askedAt = pageClock\(\);\s*const res = await fetch\(/.test(read("src/lib/chat/serverSync.ts")),
    `${f}: merge's tellRoomMeta / member-notice cue, tellMemberNotices, tellRoomMeta, moderateOnServer's parking; FratRoom.tsx / CommunityPage.tsx: onMemberNotice / onRoomMeta; serverSync.ts: askedAt (executed in §H27)`
  );
  check(
    "…the restore read: the room's FIRST page (no cursor), then — for the rows the lifts seen before it began gave back that are older than that page — the pages from the OLDEST of them (inclusive), each merged without moving the poll's cursor, at most RESTORE_PAGES, the unfound forgotten; served only once all of that answered, retried by the next tick otherwise; a page that asked before the room was server-backed is read when it settles",
    /const asked = feedRef\.current\.lifted;/.test(readFirst) &&
      readFirst.indexOf("const asked = feedRef.current.lifted;") < readFirst.indexOf("await fetchRoomMessagesDetailed(roomKey)") &&
      /const page = await fetchRoomMessagesDetailed\(roomKey\);/.test(readFirst) &&
      /merge\(page, viewerRef\.current, false, true\);\s*if \(!\(await restoreOlder\(page\.messages, asked\)\)\) return;\s*firstServed = covers;\s*served = true;/.test(readFirst) &&
      /for \(let n = 0; n < RESTORE_PAGES; n\+\+\) \{\s*const page = await fetchRoomMessagesDetailed\(roomKey, cursor, inclusive\);/.test(restoreOlder) &&
      /merge\(page, viewerRef\.current, false, true\);/.test(restoreOlder) &&
      /commitFeed\(\(f\) => forgetLifted\(f, asked\)\);\s*return true;/.test(restoreOlder) &&
      /const RESTORE_PAGES = 10;/.test(s) &&
      /merge\(inc, viewerRef\.current, true\);\s*if \(firstServed < firstAsks\) void readFirstPage\(\);/.test(tick) &&
      /merge\(page, viewer\);\s*settleWith\("server"\);\s*if \(firstServed < firstAsks\) void readFirstPage\(\);\s*return true;/.test(settleOnFn) &&
      /qs = after \? `\?\$\{inclusive \? "from" : "after"\}=\$\{encodeURIComponent\(after\)\}` : "";/.test(read("src/lib/chat/serverSync.ts")) &&
      /const from = after \? null : url\.searchParams\.get\("from"\);/.test(read("src/app/api/rooms/[roomKey]/messages/route.ts")) &&
      /createdAt: from \? \{ gte: afterDate \} : \{ gt: afterDate \}/.test(read("src/app/api/rooms/[roomKey]/messages/route.ts")),
    `${f}: readFirstPage / restoreOlder / tick / settleOn; serverSync's inclusive cursor; the rooms GET's ?from= (executed in §H22, §H22b)`
  );
  check(
    "…and the owner's own Unban does the same, telling the host only on ok",
    /restoreRef\.current = askFirstPage;/.test(s) &&
      /onUnbanned=\{unbannedInSheet\}/.test(s) &&
      /restoreRef\.current\?\.\(\);\s*if \(lifted\) onUserModeratedRef\.current\?\.\("unban",/.test(inSheet) &&
      /onUnbannedRef\.current\?\.\(roomKey, b, res\.ok \? res\.notice : null, res\.ok\);/.test(unban) &&
      unban.indexOf("onUnbannedRef.current?.(") > unbanOk,
    `${f}: unbannedInSheet; BannedUsersSheet.tsx: unban()'s onUnbanned after the refusal's return`
  );
  // Added 2026-10-20 (moderation gaps: the unbanned person's OWN room stayed
  // on "You've been banned from this chat" until a reload — a banned room
  // polled no more, so the unban's notice never reached the one person it is
  // about). The decision is executed in §H25; this pins where it is wired.
  const bannedAsk = body(s, /const askWhileBanned = \(\) => \{/);
  check(
    "a banned room asks again (askWhileBanned: every NO_ACCESS_RECHECK_MS while visible, and on the host's cue, as a no-access room does) from every way into the state — a first read, a poll, a no-access re-ask, a refused send (the tick hands it off) — and the sync effect's cleanup ends it; the effect never restarts for it",
    bannedAsk !== "" &&
      /if \(first === ROOM_BANNED\) \{\s*settleWith\("banned"\);\s*askWhileBanned\(\);\s*return;\s*\}/.test(s) &&
      /if \(read === ROOM_BANNED\) \{\s*stopPoll\(\);\s*settleWith\("banned"\);\s*askWhileBanned\(\);\s*return;\s*\}/.test(tick) &&
      /if \(page === ROOM_BANNED\) \{\s*endRecheck\(\);\s*settleWith\("banned"\);\s*askWhileBanned\(\);\s*return;\s*\}/.test(body(s, /const noAccess = \(\) => \{/)) &&
      /if \(settledRef\.current === "banned" \|\| settledRef\.current === "removed"\) \{\s*stopPoll\(\);\s*if \(settledRef\.current === "banned"\) askWhileBanned\(\);\s*return;\s*\}/.test(tick) &&
      (s.match(/\baskWhileBanned\(\)/g) ?? []).length === 4 &&
      /recheckRef\.current = \(\) => void recheck\(\);/.test(bannedAsk) &&
      /recheckTimer = setInterval\(\(\) => \{\s*if \(document\.visibilityState === "visible"\) void recheck\(\);\s*\}, NO_ACCESS_RECHECK_MS\);/.test(bannedAsk) &&
      /return \(\) => \{\s*stop = true;\s*epochRef\.current \+= 1;\s*stopPoll\(\);\s*endRecheck\(\);/.test(s),
    `${f}: askWhileBanned, its four call sites (mount, tick's BANNED, noAccess's BANNED, tick's final-room hand-off) and the effect's cleanup`
  );
  // Updated on purpose 2026-10-20 (moderation gaps review, R2-client-1): the
  // ban check runs before the roster and the gate, so 403 MEMBERS_ONLY or
  // GATE_NOT_MET on a banned room's re-ask says no live ban stands — the
  // room stopped saying "banned" falsely: a frat ex-member settles
  // "removed" (final), a holder below the gate goes to no access (its own
  // re-ask). Neither shows a composer before a real page.
  check(
    "…and only a real page reopens it: its one way to \"server\" is settleOn (the page merged, then settled) with the poll started after; BANNED again, a failed read, a 404 and a 401 leave it banned; chat off is final, as on a no-access re-ask; MEMBERS_ONLY (a frat, unbanned but no member) settles \"removed\" and GATE_NOT_MET (unbanned, below the gate) hands to no access — both read RAW, before firstRead folds them into no access",
    /if \(stop \|\| asking \|\| settling \|\| settledRef\.current !== "banned"\) return;/.test(bannedAsk) &&
      /const raw = await fetchRoomMessagesDetailed\(roomKey\);\s*if \(stop \|\| settledRef\.current !== "banned"\) return;\s*if \(raw === ROOM_MEMBERS_ONLY\) \{\s*endRecheck\(\);\s*settleWith\("removed"\);\s*return;\s*\}\s*if \(raw === ROOM_GATE_NOT_MET\) \{\s*endRecheck\(\);\s*noAccess\(\);\s*return;\s*\}\s*const page = firstRead\(raw\);/.test(bannedAsk) &&
      /if \(typeof page !== "object" \|\| page === null\) return;\s*endRecheck\(\);\s*if \(await settleOn\(page\)\) startPoll\(\);/.test(bannedAsk) &&
      (bannedAsk.match(/settleWith\(/g) ?? []).length === 2 &&
      (bannedAsk.match(/\bnoAccess\(/g) ?? []).length === 1 &&
      /if \(page === ROOM_CHAT_DISABLED\) \{\s*endRecheck\(\);\s*settleWith\("chat-off"\);\s*return;\s*\}/.test(bannedAsk) &&
      !/merge\(|commitFeed\(|setChatOff|settle\(/.test(bannedAsk) &&
      /merge\(page, viewer\);\s*settleWith\("server"\);/.test(body(s, /const settleOn = async \(page: RoomFetchResult\) => \{/)),
    `${f}: askWhileBanned's answer handling (executed in §H25)`
  );
  // Added 2026-10-20 (moderation gaps review, R2-client-3): the 409 the
  // roster-lock pass introduced says nothing happened only because of a
  // race — the one refusal where trying again is the answer.
  check(
    "a Kick / Ban refused 409 ROSTER_CHANGED says the roster just changed, nothing was done, try again — never the generic \"Couldn't …\" (executed in §H23)",
    /case "ROSTER_CHANGED":\s*return `The roster just changed — nothing was done to \$\{who\}\. Try again\.`;/.test(body(s, /function moderationFailureCopy\(/))
  );
  check(
    "…an unban notice is a system line like the others (noticeKindOf knows \"unban\"; executed in §H21)",
    /k === "warn" \|\| k === "kick" \|\| k === "ban" \|\| k === "unban" \? k : "warn"/.test(read("src/lib/chat/serverSync.ts")) &&
      /export type RoomNoticeKind = "warn" \| "kick" \| "ban" \| "unban";/.test(read("src/lib/chat/store.ts")),
    "src/lib/chat/serverSync.ts noticeKindOf / src/lib/chat/store.ts RoomNoticeKind"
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
      [/if \(notice\) commitFeed\(\(f\) => receivePoll\(f, \[notice\], viewerRef\.current\)\);\s*else \{\s*const at = Date\.now\(\) \+ clockRef\.current\.offsetMs;\s*commitFeed\(\(f\) => liftBan\(f, \{ id: b\.userId, handle: b\.handle \}, at\)\);\s*\}/, "the owner's own Unban lifts the ban through receivePoll (its notice) or liftBan (§H21, §H24)"],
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
      // Added 2026-10-20 (R2-client-2): the restore read pages FROM a row.
      const urls: string[] = [];
      globalThis.fetch = (async (u: unknown) => {
        urls.push(String(u));
        return new Response(JSON.stringify({ ok: true, messages: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }) as unknown as typeof fetch;
      await ss.fetchRoomMessagesDetailed("sq-x");
      await ss.fetchRoomMessagesDetailed("sq-x", "cm1");
      await ss.fetchRoomMessagesDetailed("sq-x", "cm1", true);
      check(
        "H16 a read with no cursor is the first page; a cursor is `after` (the poll) — or `from`, inclusive, when the restore read asks for it",
        JSON.stringify(urls) === JSON.stringify(["/api/rooms/sq-x/messages", "/api/rooms/sq-x/messages?after=cm1", "/api/rooms/sq-x/messages?from=cm1"]),
        JSON.stringify(urls)
      );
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
      // Added 2026-10-20 (moderation gaps): the unban's notice, and the
      // server's word on whether a Kick / Ban took a membership.
      const U = { ...srv("cmh16u", "@bob was unbanned", T0), kind: "unban" as const, target: { id: "u-bob", handle: "bob" } };
      globalThis.fetch = json(200, { ok: true, notice: U });
      const unbanned = await ss.unbanRoomUser("c-x", "u-bob");
      check("H16 an unban answered ok carries its \"unban\" notice (and moves no member)", unbanned.ok === true && unbanned.notice?.id === "cmh16u" && unbanned.removedMember === false, JSON.stringify(unbanned));
      const REMOVED: [string, unknown, boolean][] = [
        ["removedMember: true", true, true],
        ["removedMember: false (a ban of a non-member)", false, false],
        ["no removedMember at all (an older server)", undefined, false],
        ["a removedMember that is not a boolean", "yes", false],
      ];
      for (const [what, v, want] of REMOVED) {
        globalThis.fetch = json(200, { ok: true, action: "kick", notice: N, ...(v === undefined ? {} : { removedMember: v }) });
        const out = await ss.moderateRoomMessage("c-x", "cmh16m", "kick");
        check(`H16 a kick answered ok with ${what} → removedMember ${want} (never a guess)`, out.ok === true && out.removedMember === want, JSON.stringify(out));
      }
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
  // H21–H24 added 2026-10-20 (moderation gaps: "after an unban, the person's
  // old messages reappear on the next full page load instead of instantly";
  // "the frat header member count stays stale until the owner opens Manage
  // Members — refresh it on the kick response").
  await scenario("H21  an unban gives the person's history back: the ban set cleared, the first page's rows joining exactly once — never a deleted one", () => {
    const BOB = { id: "u-bob", handle: "bob" };
    const note = (id: string, kind: "ban" | "unban", text: string, at: number, target = BOB): ServerRoomMessage => ({ ...srv(id, text, at), kind, target });
    const tomb = (r: ServerRoomMessage): ServerRoomMessage => ({ ...r, body: "", deleted: true });
    const b1 = srv("cmh21b1", "gm", T0, { handle: "bob" });
    const a1 = srv("cmh21a1", "wagmi", T0 + SEC, { handle: "alice" });
    const r1 = srv("cmh21r1", "lol", T0 + 2 * SEC, { handle: "alice", replyToId: "cmh21b1" });
    const b2 = srv("cmh21b2", "ser", T0 + 3 * SEC, { handle: "bob" });
    const b3 = srv("cmh21b3", "rug", T0 + 4 * SEC, { handle: "bob" });
    const banN = note("cmh21B", "ban", "@bob was banned from the chat", T0 + 10 * SEC);
    const unbanN = note("cmh21U", "unban", "@bob was unbanned", T0 + 20 * SEC);
    const B = `cmh21B "@bob was banned from the chat" delivered`;
    const U = `cmh21U "@bob was unbanned" delivered`;
    const vm = ss.vmFromServerMessage(unbanN, VIEWER);
    check(
      "H21 an unban notice is a system line (\"@bob was unbanned\"): not the owner speaking, its kind kept",
      vm.system === true && vm.notice === "unban" && vm.mine === false && vm.userId === undefined && vm.text === "@bob was unbanned" && ss.noticeKindOf({ kind: "unban" }) === "unban",
      JSON.stringify(vm)
    );
    const open = poll(sm.EMPTY_FEED, b1, a1, r1, b2, b3);
    const deleted = sm.dropRow(open, "cmh21b3"); // an admin deleted bob's "rug" before the ban
    const banned = poll(deleted, banN);
    screenIs("H21 the ban takes bob's rows and alice's quote of one", banned, [`cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered`, B]);
    check(
      "H21 …the feed remembers the ban, and which rows it took (the deleted one is not among them)",
      banned.bans.length === 1 && Object.keys(banned.hidden).sort().join() === "cmh21b1,cmh21b2",
      JSON.stringify({ bans: banned.bans, hidden: banned.hidden })
    );
    const lifted = poll(banned, unbanN);
    screenIs("H21 the unban notice joins as a line; the rows wait for a page that carries them (a poll never does: they are older than its cursor)", lifted, [`cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered`, B, U]);
    check(
      "H21 …the bans set is cleared, and the rows the ban took leave `gone` — the deleted one stays gone",
      lifted.bans.length === 0 && Object.keys(lifted.hidden).length === 0 && !lifted.gone["cmh21b1"] && !lifted.gone["cmh21b2"] && lifted.gone["cmh21b3"] === true,
      JSON.stringify({ bans: lifted.bans, hidden: lifted.hidden, gone: lifted.gone })
    );
    // Added 2026-10-20 (R2-client-2): what the unban gave back is waited for
    // (Feed.lifted, with each row's time) until a page carries it.
    check(
      "H21 …and the rows it gave back are waited for, each with its own time (Feed.lifted — where the restore read pages from)",
      Object.keys(lifted.lifted).sort().join() === "cmh21b1,cmh21b2" && lifted.lifted["cmh21b1"].ts === T0 && lifted.lifted["cmh21b2"].ts === T0 + 3 * SEC,
      JSON.stringify(lifted.lifted)
    );
    const firstPage = [b1, a1, r1, b2, tomb(b3), banN, unbanN];
    const restored = poll(lifted, ...firstPage);
    const WANT = [`cmh21b1 "gm" delivered`, `cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered ↩gm`, `cmh21b2 "ser" delivered`, B, U];
    screenIs("H21 the first-page read merged: bob's rows are back, in place, and alice's reply quotes him again", restored, WANT);
    check("H21 …and nothing is waited for any more", Object.keys(restored.lifted).length === 0, JSON.stringify(restored.lifted));
    const half = poll(lifted, b2);
    check(
      "H21 a page carrying only some of them: those join, the rest are still waited for — by the SAME lift (stillLifted)",
      Object.keys(half.lifted).join() === "cmh21b1" && Object.keys(sm.stillLifted(half, lifted.lifted)).join() === "cmh21b1",
      JSON.stringify(half.lifted)
    );
    const forgot = sm.forgetLifted(half, lifted.lifted);
    check(
      "H21 forgetLifted stops waiting for what no page served — and a page that carries it later still lets it join",
      Object.keys(forgot.lifted).length === 0 && poll(forgot, b1).rows.some((r) => r.id === "cmh21b1") && sm.forgetLifted(forgot, lifted.lifted) === forgot
    );
    const rebanned = poll(half, note("cmh21B3", "ban", "@bob was banned from the chat", T0 + 25 * SEC));
    check(
      "H21 a re-ban before a page carried them takes the rows still waited for back (hidden and gone again), and the row that had joined with them",
      Object.keys(rebanned.lifted).length === 0 && Object.keys(rebanned.hidden).sort().join() === "cmh21b1,cmh21b2" &&
        rebanned.gone["cmh21b1"] === true && !rebanned.rows.some((r) => r.id === "cmh21b2"),
      JSON.stringify({ lifted: rebanned.lifted, hidden: rebanned.hidden })
    );
    const relifted = poll(rebanned, note("cmh21U3", "unban", "@bob was unbanned", T0 + 26 * SEC));
    check(
      "H21 …and a later unban gives them back again — a NEW lift: the earlier read's forgetLifted cannot drop them",
      Object.keys(relifted.lifted).sort().join() === "cmh21b1,cmh21b2" && Object.keys(sm.stillLifted(relifted, lifted.lifted)).length === 0 &&
        sm.forgetLifted(relifted, lifted.lifted) === relifted,
      JSON.stringify(relifted.lifted)
    );
    check(
      "H21 a tombstone for a row waited for ends the wait (deleted is for good)",
      Object.keys(poll(lifted, tomb(b1)).lifted).join() === "cmh21b2" && poll(lifted, tomb(b1)).gone["cmh21b1"] === true
    );
    screenIs("H21 …merged again (a second read, the owner's answer and the poll both): each row exactly once", poll(restored, ...firstPage), WANT);
    check("H21 …(one row per server id)", poll(restored, ...firstPage).rows.length === restored.rows.length && new Set(restored.rows.map((r) => r.id)).size === restored.rows.length);
    screenIs("H21 …the poll carrying the unban notice again changes nothing", poll(restored, unbanN), WANT);
    screenIs("H21 …and a stale page still carrying the deleted row live never brings it back", poll(restored, b3), WANT);
    screenIs("H21 the owner's own Unban answer (its notice through receivePoll) then the first page: the same", poll(sm.receivePoll(banned, [unbanN], VIEWER), ...firstPage), WANT);
    screenIs(
      "H21 a first page that itself brings the unban (a read another unban cued, ahead of the poll) restores in that same merge — the page is read after the lift",
      poll(banned, ...firstPage),
      WANT
    );
    // Deleted while the ban hid it.
    const delWhileHidden = poll(banned, tomb(b2));
    check("H21 a tombstone for a row the ban hid takes it out of what an unban gives back", Object.keys(delWhileHidden.hidden).join() === "cmh21b1" && delWhileHidden.gone["cmh21b2"] === true, JSON.stringify(delWhileHidden.hidden));
    screenIs(
      "H21 …so after the unban a page still carrying it live never resurrects it",
      poll(poll(delWhileHidden, unbanN), b1, a1, r1, b2, banN, unbanN),
      [`cmh21b1 "gm" delivered`, `cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered ↩gm`, B, U]
    );
    // The ban and its lift in one page.
    const same = poll(deleted, banN, unbanN);
    screenIs("H21 a ban and its unban in the same page take nothing: the page says bob is unbanned", same, [`cmh21b1 "gm" delivered`, `cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered ↩gm`, `cmh21b2 "ser" delivered`, B, U]);
    check("H21 …and no ban is remembered", same.bans.length === 0 && Object.keys(same.hidden).length === 0, JSON.stringify(same.bans));
    const fresh = poll(sm.EMPTY_FEED, b1, a1, r1, b2, banN, unbanN);
    screenIs("H21 a mount opened after both reads the first page as it is: bob's rows, both lines", fresh, [`cmh21b1 "gm" delivered`, `cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered ↩gm`, `cmh21b2 "ser" delivered`, B, U]);
    screenIs("H21 …and remembers no ban: a later page's row by bob joins", poll(fresh, srv("cmh21b4", "back", T0 + 5 * SEC, { handle: "bob" })), [`cmh21b1 "gm" delivered`, `cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered ↩gm`, `cmh21b2 "ser" delivered`, `cmh21b4 "back" delivered`, B, U]);
    // A re-ban after the unban stands.
    const reban = poll(restored, note("cmh21B2", "ban", "@bob was banned from the chat", T0 + 30 * SEC));
    const RB = [`cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered`, B, U, `cmh21B2 "@bob was banned from the chat" delivered`];
    screenIs("H21 a re-ban after the unban takes bob's rows again", reban, RB);
    check("H21 …an unban older than the ban this mount remembers lifts nothing", sm.liftBan(reban, BOB, T0 + 20 * SEC) === reban && poll(reban, unbanN) === reban);
    screenIs("H21 …and a first page read before the re-ban never brings his rows back", poll(reban, b1, a1, r1, b2), RB);
    // A mount that never saw the ban.
    const never = poll(poll(sm.EMPTY_FEED, a1, r1), unbanN);
    screenIs("H21 a mount opened during the ban (its notice off the first page): the unban changes no row by itself", never, [`cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered`, U]);
    screenIs("H21 …and the first-page read it cues brings bob's rows (and the quote)", poll(never, b1, a1, r1, b2, unbanN), [`cmh21b1 "gm" delivered`, `cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered ↩gm`, `cmh21b2 "ser" delivered`, U]);
    // The owner's NOT_FOUND (lifted from another tab): liftBan with no notice.
    const noNotice = sm.liftBan(banned, BOB, T0 + 15 * SEC);
    check("H21 liftBan with no notice (the sheet's NOT_FOUND) clears the ban and what it took", noNotice.bans.length === 0 && Object.keys(noNotice.hidden).length === 0, JSON.stringify(noNotice.bans));
    screenIs("H21 …and the first page brings the rows back", poll(noNotice, b1, a1, r1, b2, tomb(b3), banN), [`cmh21b1 "gm" delivered`, `cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered ↩gm`, `cmh21b2 "ser" delivered`, B]);
    check("H21 …while lifting someone else's ban (nobody's here) changes nothing", sm.liftBan(banned, { id: "u-carol", handle: "carol" }, T0 + 15 * SEC) === banned && sm.liftBan(sm.EMPTY_FEED, BOB, T0) === sm.EMPTY_FEED);
    // The viewer's own reply to bob, still sending.
    let s = sm.addSend(open, sm.makeSend(typedRow("local-h21", "ratio", T0 + 5 * SEC, { handle: "bob", displayName: "bob", text: "gm" }), null, "cmh21b1", "queued"));
    s = sm.startPost(s, "local-h21", T0 + 5 * SEC, CLOCK, false);
    s = poll(s, banN);
    screenIs("H21 the viewer's own reply to bob, sending through the ban, lost its quote", s, [`cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered`, `local-h21 "ratio" Sending…`, B]);
    screenIs(
      "H21 …and has it back once the unban's first page brings bob's row",
      poll(poll(s, unbanN), b1, a1, r1, b2, b3, banN, unbanN),
      [`cmh21b1 "gm" delivered`, `cmh21a1 "wagmi" delivered`, `cmh21r1 "lol" delivered ↩gm`, `cmh21b2 "ser" delivered`, `cmh21b3 "rug" delivered`, `local-h21 "ratio" Sending… ↩gm`, B, U]
    );
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H22  the first-page read an unban cues (lifted out of ChatRoom): one per unban, never the poll's cursor, retried by the tick without looping", async () => {
    const src = read("src/components/chat/ChatRoom.tsx");
    const from = src.indexOf("let firstAsks = 0;");
    const MARK = "restoreRef.current = askFirstPage;";
    const to = src.indexOf(MARK, from);
    check("H22 the read's scheduling lifts out of ChatRoom's sync effect", from > 0 && to > from);
    if (!(from > 0 && to > from)) return;
    const block = src.slice(from, to + MARK.length);
    // Updated 2026-10-20 (R2-client-2): the read now also pages for the rows
    // older than the first page (restoreOlder, in the same block). Here the
    // merge is a recording stub over an empty feed — nothing is lifted, so no
    // older page is read — and the scheduling alone is judged; §H22b runs the
    // whole read with the room's real merge.
    const js = ts.transpile(
      `function __lifted(stop, settledRef, fetchRoomMessagesDetailed, roomKey, merge, viewerRef, restoreRef, feedRef, commitFeed, stillLifted, forgetLifted, lastServerIdRef, RESTORE_PAGES) {\n${block}\nreturn { askFirstPage, readFirstPage };\n}`,
      { target: ts.ScriptTarget.ES2020 }
    );
    const lift = new Function(`${js}\nreturn __lifted;`)();
    const settle = () => new Promise((r) => setTimeout(r, 0));
    function harness(stop = false) {
      const reads: { args: unknown[]; answer: (v: unknown) => void }[] = [];
      const merges: unknown[][] = [];
      const settledRef = { current: "server" as string };
      const restoreRef: { current: unknown } = { current: null };
      const feedRef = { current: sm.EMPTY_FEED };
      const api = lift(
        stop,
        settledRef,
        (...args: unknown[]) => new Promise((answer) => reads.push({ args, answer })),
        "c-x",
        (...a: unknown[]) => merges.push(a),
        { current: VIEWER },
        restoreRef,
        feedRef,
        (fn: (f: Feed) => Feed) => {
          feedRef.current = fn(feedRef.current);
        },
        sm.stillLifted,
        sm.forgetLifted,
        { current: "cm-cursor" },
        10
      ) as { askFirstPage: () => void; readFirstPage: () => Promise<void> };
      return { api, reads, merges, settledRef, restoreRef };
    }
    const PAGE = { admin: true, messages: [srv("cmh22", "gm", T0)] };
    const h = harness();
    check("H22 the room's restore hook is that ask", h.restoreRef.current === h.api.askFirstPage);
    h.api.askFirstPage();
    check("H22 an unban asks one read — of the FIRST page (no cursor)", h.reads.length === 1 && JSON.stringify(h.reads[0].args) === JSON.stringify(["c-x"]), JSON.stringify(h.reads.map((r) => r.args)));
    h.api.askFirstPage();
    check("H22 …a second unban while it is out waits for it (never two reads at once)", h.reads.length === 1);
    h.reads[0].answer(PAGE);
    await settle();
    check(
      "H22 …the page is merged as a first page that never moves the poll's cursor (merge(page, viewer, false, true))",
      h.merges.length === 1 && h.merges[0][0] === PAGE && h.merges[0][1] === VIEWER && h.merges[0][2] === false && h.merges[0][3] === true,
      JSON.stringify(h.merges.map((m) => m.slice(1)))
    );
    check("H22 …and the second unban gets a read of its own, begun after it", h.reads.length === 2);
    h.reads[1].answer(PAGE);
    await settle();
    check("H22 …then nothing more is read (every ask answered)", h.merges.length === 2 && h.reads.length === 2);
    await h.api.readFirstPage();
    check("H22 the tick's retry with nothing asked reads nothing", h.reads.length === 2);
    h.api.askFirstPage();
    h.reads[2].answer(ss.ROOM_FETCH_RETRY);
    await settle();
    check("H22 a read that fails (429 / 5xx / a blip) merges nothing and does not loop", h.merges.length === 2 && h.reads.length === 3);
    void h.api.readFirstPage();
    check("H22 …the next tick asks again", h.reads.length === 4);
    h.reads[3].answer(PAGE);
    await settle();
    check("H22 …and that answer is merged", h.merges.length === 3 && h.reads.length === 4);
    h.api.askFirstPage();
    h.reads[4].answer(ss.ROOM_BANNED);
    await settle();
    check("H22 any answer but a page (BANNED, no access, chat off) is the poll's to act on — never merged", h.merges.length === 3);
    h.settledRef.current = "banned";
    void h.api.readFirstPage();
    h.api.askFirstPage();
    check("H22 a room no longer settled server-backed reads nothing", h.reads.length === 5);
    const stopped = harness(true);
    stopped.api.askFirstPage();
    check("H22 …nor does a room that stopped (changed or unmounted)", stopped.reads.length === 0);
  });

  // ───────────────────────────────────────────────────────────────────────
  // H22b added 2026-10-20 (moderation gaps review: R1-server-3, R2-client-2,
  // R2-client-4). The room's REAL merge, its restore read (first page, then
  // the older pages) and settleOn are lifted out of ChatRoom together and run
  // against a fake rooms API that pages exactly as the route does (newest
  // PAGE rows with no cursor; PAGE rows after — or, with `from`, from — a
  // cursor, oldest first; a banned author's rows left out, notices kept),
  // over the real sendModel feed.
  await scenario("H22b  the restore read with the room's real merge: an unban gives back rows older than the first page; the cue's predicate; the poll's cursor never moves (lifted out of ChatRoom)", async () => {
    const src = read("src/components/chat/ChatRoom.tsx");
    const from = src.indexOf("const merge = (page: RoomFetchResult");
    const MARK = "restoreRef.current = askFirstPage;";
    const to = src.indexOf(MARK, from);
    const settleOnText = body(src, /const settleOn = async \(page: RoomFetchResult\) => \{/);
    const pagesAt = /const RESTORE_PAGES = (\d+);/.exec(src);
    const routePage = /const PAGE = (\d+);/.exec(read("src/app/api/rooms/[roomKey]/messages/route.ts"));
    const ok = from > 0 && to > from && settleOnText !== "" && pagesAt !== null && routePage !== null;
    check("H22b merge, the restore read and settleOn lift out of ChatRoom's sync effect; RESTORE_PAGES and the route's PAGE are read", ok);
    if (!ok) return;
    const PAGE = Number(routePage![1]);
    const RESTORE_PAGES = Number(pagesAt![1]);
    check("H22b …the route's page is 100 rows and one restore read pages through 10 at most", PAGE === 100 && RESTORE_PAGES === 10, `${PAGE} / ${RESTORE_PAGES}`);
    const FREE = [
      "setServerAdmin", "clockRef", "lastServerIdRef", "feedRef", "noticeKindOf", "commitFeed", "receivePoll", "noteRemoval",
      "setPinTimes", "settledRef", "fetchRoomMessagesDetailed", "roomKey", "viewerRef", "restoreRef", "stillLifted", "forgetLifted",
      "RESTORE_PAGES", "viewerHandleRef", "loadViewerHandle", "settleWith", "setTimeout", "clearTimeout",
      // The member-notice cue and the page's count (§H27 runs them; told to
      // sinks here).
      "memberNoticeFloor", "freshMemberNotices", "tellMemberNotices", "tellRoomMeta",
    ];
    const js = ts.transpile(
      `function __lifted(env) {\nconst { ${FREE.join(", ")} } = env;\nlet stop = false;\nlet settling = false;\nlet viewerWait = null;\nlet noticeFloor = null;\n${src.slice(from, to + MARK.length)}\n${settleOnText}\nreturn { merge, askFirstPage, readFirstPage, settleOn, setStop: (v) => { stop = v; } };\n}`,
      { target: ts.ScriptTarget.ES2020 }
    );
    const lift = new Function(`${js}\nreturn __lifted;`)();
    const turn = async () => {
      for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0));
    };
    const BOB = { id: "u-bob", handle: "bob" };
    const note = (id: string, kind: "ban" | "unban" | "kick", at: number, target = BOB): ServerRoomMessage => ({
      ...srv(id, `@${target.handle} ${kind}`, at, { handle: "owner" }),
      kind,
      target,
    });
    /** The rooms API, as far as the room reads it. Past READ_CAP reads it
     *  only fails: a read that keeps asking for itself (a cue that no longer
     *  tells a held notice from a fresh one) then FAILS these checks instead
     *  of spinning on microtasks forever. */
    const READ_CAP = 60;
    function api(room: ServerRoomMessage[], banned: Set<string>, o: { failAt?: number; ignoreCursor?: boolean } = {}) {
      const reads: string[] = [];
      const fetch = async (_key: string, cursor?: string | null, inclusive?: boolean) => {
        reads.push(cursor ? `${inclusive ? "from" : "after"}=${cursor}` : "first");
        if (o.failAt === reads.length || reads.length > READ_CAP) return ss.ROOM_FETCH_RETRY;
        const shown = room.filter((m) => m.kind || !banned.has(m.sender.id ?? "")).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
        const anchor = cursor && !o.ignoreCursor ? room.find((m) => m.id === cursor) : undefined;
        const messages = anchor
          ? shown.filter((m) => (inclusive ? Date.parse(m.createdAt) >= Date.parse(anchor.createdAt) : Date.parse(m.createdAt) > Date.parse(anchor.createdAt))).slice(0, PAGE)
          : shown.slice(-PAGE);
        return { admin: false, messages };
      };
      return { fetch, reads };
    }
    function room(fetch: unknown, o: { settled?: string | null; feed?: Feed; cursor?: string | null } = {}) {
      const log: string[] = [];
      const feedRef = { current: o.feed ?? sm.EMPTY_FEED };
      const lastServerIdRef = { current: o.cursor ?? null };
      const settledRef = { current: o.settled === undefined ? "server" : o.settled };
      const env: Record<string, unknown> = {
        setServerAdmin: () => {},
        clockRef: { current: CLOCK },
        lastServerIdRef,
        feedRef,
        noticeKindOf: ss.noticeKindOf,
        commitFeed: (fn: (f: Feed) => Feed) => {
          feedRef.current = fn(feedRef.current);
        },
        receivePoll: sm.receivePoll,
        noteRemoval: (seen: boolean) => log.push(`removed:${seen}`),
        setPinTimes: () => {},
        settledRef,
        fetchRoomMessagesDetailed: fetch,
        roomKey: "c-x",
        viewerRef: { current: VIEWER },
        restoreRef: { current: null },
        stillLifted: sm.stillLifted,
        forgetLifted: sm.forgetLifted,
        RESTORE_PAGES,
        viewerHandleRef: { current: VIEWER },
        loadViewerHandle: async () => VIEWER,
        settleWith: (v: string) => {
          log.push(`settle:${v}`);
          settledRef.current = v;
        },
        setTimeout,
        clearTimeout,
        memberNoticeFloor: sm.memberNoticeFloor,
        freshMemberNotices: sm.freshMemberNotices,
        tellMemberNotices: () => {},
        tellRoomMeta: () => {},
      };
      const fns = lift(env) as {
        merge: (page: unknown, viewer: string | null, live?: boolean, restoring?: boolean) => void;
        askFirstPage: () => void;
        readFirstPage: () => Promise<void>;
        settleOn: (page: unknown) => Promise<boolean>;
        setStop: (v: boolean) => void;
      };
      return { ...fns, feedRef, lastServerIdRef, settledRef, log };
    }
    const at = (i: number) => T0 + i * SEC;
    const ids = (f: Feed) => f.rows.map((r) => r.id);

    // A room the mount opened at 100 rows, which then grew to 250 by polls.
    // bob posted r005, r050, r120 and r240; alice replied to r005 at r006.
    const BOBS = new Set([5, 50, 120, 240]);
    const msgs: ServerRoomMessage[] = [];
    for (let i = 0; i < 250; i++) {
      const id = `r${String(i).padStart(3, "0")}`;
      msgs.push(srv(id, `m${i}`, at(i), { handle: BOBS.has(i) ? "bob" : i === 6 ? "alice" : "carol", ...(i === 6 ? { replyToId: "r005" } : {}) }));
    }
    const banN = note("nB", "ban", at(300));
    const unbanN = note("nU", "unban", at(301));
    const opened = sm.receivePoll(sm.receivePoll(sm.EMPTY_FEED, msgs.slice(0, 100), VIEWER), msgs.slice(100), VIEWER);
    const banned = sm.receivePoll(opened, [banN], VIEWER);
    check(
      "H22b the ban took bob's four rows (one far older than any first page) and alice's quote of r005",
      [5, 50, 120, 240].every((i) => !ids(banned).includes(`r${String(i).padStart(3, "0")}`)) && Object.keys(banned.hidden).length === 4 &&
        banned.rows.find((r) => r.id === "r006")?.replyTo == null
    );
    const server = api([...msgs, banN, unbanN], new Set());
    const R = room(server.fetch, { feed: banned, cursor: "nB" });
    R.merge({ admin: false, messages: [unbanN] }, VIEWER, true);
    check("H22b a poll's fresh unban notice moves the poll's cursor to it and asks the restore read at once — the room's FIRST page", R.lastServerIdRef.current === "nU" && server.reads.join(" ") === "first", server.reads.join(" "));
    await turn();
    const want = [5, 50, 120, 240].map((i) => `r${String(i).padStart(3, "0")}`);
    check(
      "H22b …then pages from the OLDEST row the first page did not carry (inclusive), forward, until every row is back — no more",
      server.reads.join(" ") === "first from=r005 after=r104",
      server.reads.join(" ")
    );
    check(
      "H22b …every one of bob's rows is back, exactly once, in place; nothing is waited for any more",
      want.every((id) => ids(R.feedRef.current).filter((x) => x === id).length === 1) &&
        R.feedRef.current.rows.length === 252 && Object.keys(R.feedRef.current.lifted).length === 0 &&
        ids(R.feedRef.current).join() === [...ids(R.feedRef.current)].sort((a, b) => (R.feedRef.current.rows.find((r) => r.id === a)!.ts - R.feedRef.current.rows.find((r) => r.id === b)!.ts)).join(),
      `${R.feedRef.current.rows.length} rows, lifted ${Object.keys(R.feedRef.current.lifted).join()}`
    );
    check("H22b …alice's reply quotes r005 again", R.feedRef.current.rows.find((r) => r.id === "r006")?.replyTo?.text === "m5");
    check("H22b …and the poll's cursor never moved (every restore page merged as restoring)", R.lastServerIdRef.current === "nU");
    R.merge({ admin: false, messages: [unbanN] }, VIEWER, true);
    await turn();
    check("H22b a poll re-carrying the same unban notice asks nothing", server.reads.length === 3, server.reads.join(" "));

    // A row the ban took that the server no longer serves (gone without a
    // tombstone): the read pages past it once, forgets it, and stops.
    const lost = api([...msgs.filter((m) => m.id !== "r050"), banN, unbanN], new Set());
    const L = room(lost.fetch, { feed: banned, cursor: "nB" });
    L.merge({ admin: false, messages: [unbanN] }, VIEWER, true);
    await turn();
    check(
      "H22b a row no page serves is forgotten once the pages pass it — bounded, and the rest still come back",
      lost.reads.join(" ") === "first from=r005 after=r105" && Object.keys(L.feedRef.current.lifted).length === 0 &&
        !ids(L.feedRef.current).includes("r050") && ["r005", "r120", "r240"].every((id) => ids(L.feedRef.current).includes(id)),
      lost.reads.join(" ")
    );
    // A page that fails: the read is not served; the next tick reads again
    // and pages only for what is still missing.
    const flaky = api([...msgs, banN, unbanN], new Set(), { failAt: 3 });
    const F = room(flaky.fetch, { feed: banned, cursor: "nB" });
    F.merge({ admin: false, messages: [unbanN] }, VIEWER, true);
    await turn();
    check(
      "H22b a restore page that fails leaves the read unserved (r120 still waited for) and reads nothing more on its own",
      flaky.reads.join(" ") === "first from=r005 after=r104" && Object.keys(F.feedRef.current.lifted).join() === "r120",
      `${flaky.reads.join(" ")} / ${Object.keys(F.feedRef.current.lifted).join()}`
    );
    await F.readFirstPage();
    await turn();
    check(
      "H22b …the next tick's retry reads the first page again and pages from the row still missing — then every row is back",
      flaky.reads.join(" ") === "first from=r005 after=r104 first from=r120" && Object.keys(F.feedRef.current.lifted).length === 0 &&
        want.every((id) => ids(F.feedRef.current).includes(id)),
      flaky.reads.join(" ")
    );
    // A server that ignores the cursor (an older deployment, no `from`): it
    // answers the newest page again, which is past every row looked for — the
    // read stops there and forgets them.
    const stuck = api([...msgs, banN, unbanN], new Set(), { ignoreCursor: true });
    const S = room(stuck.fetch, { feed: banned, cursor: "nU" });
    S.merge({ admin: false, messages: [unbanN] }, VIEWER, true);
    await turn();
    check(
      "H22b a server that ignores the cursor (the newest page again) is paged once, then the rows it cannot serve are forgotten — never a loop",
      stuck.reads.join(" ") === "first from=r005" && Object.keys(S.feedRef.current.lifted).length === 0,
      stuck.reads.join(" ")
    );
    // A server that answers the same old page forever: RESTORE_PAGES bounds it.
    const endless = async (_k: string, cursor?: string | null) => ({ admin: false, messages: cursor ? msgs.slice(0, 100) : msgs.slice(150, 250) });
    let endlessReads = 0;
    const counted = async (...a: [string, (string | null)?]) => {
      endlessReads += 1;
      return endless(...a);
    };
    const E2 = room(counted, { feed: banned, cursor: "nB" });
    E2.merge({ admin: false, messages: [unbanN] }, VIEWER, true);
    await turn();
    check(
      "H22b a server that answers the same page forever is read RESTORE_PAGES times past the first page, then the rows are forgotten — bounded",
      endlessReads === 1 + RESTORE_PAGES && Object.keys(E2.feedRef.current.lifted).length === 0,
      `${endlessReads} reads`
    );

    // The cue's predicate.
    const P = api([...msgs.slice(0, 10), unbanN], new Set());
    const fresh = room(P.fetch, { cursor: "r009" });
    fresh.merge({ admin: false, messages: msgs.slice(0, 10) }, VIEWER, true);
    check("H22b a page with no unban notice asks nothing", P.reads.length === 0);
    fresh.merge({ admin: false, messages: [{ ...unbanN, deleted: true }] }, VIEWER, true);
    check("H22b …nor does a deleted unban notice", P.reads.length === 0);
    const dropped = room(P.fetch, { feed: { ...sm.EMPTY_FEED, gone: { nU: true } } });
    dropped.merge({ admin: false, messages: [unbanN] }, VIEWER, true);
    check("H22b …nor one the feed already dropped", P.reads.length === 0);
    // R1-server-3: a FIRST page read across an unban's commit carries the
    // notice but still leaves bob's rows out. Mounting on it, the room asks
    // a read before it is server-backed and reads it the moment it settles.
    const straddle = api([...msgs.slice(0, 10), unbanN], new Set());
    const M = room(straddle.fetch, { settled: null });
    const torn = { admin: false, messages: [...msgs.slice(0, 10).filter((m) => m.sender.handle !== "bob"), unbanN] };
    const settled = await M.settleOn(torn);
    check(
      "H22b a mount's first page that carries a fresh unban notice (read across the lift's commit) settles the room, THEN reads the first page again at once",
      settled === true && M.log.join(" | ") === "settle:server" && straddle.reads.join(" ") === "first",
      `${M.log.join(" | ")} / ${straddle.reads.join(" ")}`
    );
    await turn();
    check(
      "H22b …and that read brings bob's rows the torn page left out; the poll's cursor stays where the mount put it",
      ids(M.feedRef.current).includes("r005") && M.lastServerIdRef.current === "nU" && straddle.reads.length === 1,
      ids(M.feedRef.current).join()
    );
    const plain = api(msgs.slice(0, 10), new Set());
    const M2 = room(plain.fetch, { settled: null });
    await M2.settleOn({ admin: false, messages: msgs.slice(0, 10) });
    await turn();
    check("H22b …while a mount whose first page has no unban notice reads nothing more", plain.reads.length === 0 && M2.log.join() === "settle:server");
    // The cursor guard, and the viewer's own kick: live pages only.
    const C = room(api(msgs, new Set()).fetch, { cursor: "r100" });
    C.merge({ admin: false, messages: msgs.slice(0, 3) }, VIEWER, false, true);
    check("H22b a restoring page never moves the poll's cursor", C.lastServerIdRef.current === "r100");
    C.merge({ admin: false, messages: msgs.slice(3, 5) }, VIEWER);
    check("H22b …a first page (mount) does", C.lastServerIdRef.current === "r004");
    C.merge({ admin: false, messages: msgs.slice(5, 7) }, VIEWER, true);
    check("H22b …and so does a poll", C.lastServerIdRef.current === "r006");
    const kickMe = note("nK", "kick", at(400), { id: `u-${VIEWER}`, handle: VIEWER });
    const K = room(api(msgs, new Set()).fetch);
    K.merge({ admin: false, messages: [kickMe] }, VIEWER, false, true);
    K.merge({ admin: false, messages: [kickMe] }, VIEWER);
    check("H22b a kick notice about the viewer in a first or restore page is history — no removal", K.log.length === 0, K.log.join(" | "));
    const K2 = room(api(msgs, new Set()).fetch);
    K2.merge({ admin: false, messages: [kickMe] }, VIEWER, true);
    check("H22b …on a poll it is the removal", K2.log.join(" | ") === "removed:true", K2.log.join(" | "));
    // A room that changed or unmounted mid-read touches nothing more.
    const slow: ((v: unknown) => void)[] = [];
    const X = room(async () => new Promise((r) => slow.push(r)), { feed: banned, cursor: "nB" });
    X.merge({ admin: false, messages: [unbanN] }, VIEWER, true);
    X.setStop(true);
    slow[0]?.({ admin: false, messages: msgs.slice(150) });
    await turn();
    check("H22b a read that answers after the room stopped merges nothing and pages no further", slow.length === 1 && !ids(X.feedRef.current).includes("r240"));
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H23  a host hears of a Warn / Kick / Ban only after the server's ok, with its removedMember and the count it left (moderateOnServer, lifted out of ChatRoom)", async () => {
    const src = read("src/components/chat/ChatRoom.tsx");
    const fnText = body(src, /const moderateOnServer = async \(/);
    check("H23 moderateOnServer lifts out of ChatRoom", fnText !== "");
    if (!fnText) return;
    const FREE = ["setOpenMenu", "moderatingRef", "showToast", "setModerating", "epochRef", "moderateRoomMessage", "roomKey", "moderationFailureCopy", "commitFeed", "receivePoll", "viewerRef", "MODERATION_VERB", "clockRef", "dropAuthorRows", "onUserModeratedRef", "parkedNoticesRef", "tellMemberNotices"];
    const js = ts.transpile(`function __lifted(env) {\nconst { ${FREE.join(", ")} } = env;\n${fnText}\nreturn moderateOnServer;\n}`, { target: ts.ScriptTarget.ES2020 });
    const lift = new Function(`${js}\nreturn __lifted;`)();
    const BOB = { id: "u-bob", handle: "bob" };
    const spam = srv("cmh23m", "spam", T0, { handle: "bob" });
    const m = ss.vmFromServerMessage(spam, VIEWER);
    const N = (kind: "warn" | "kick" | "ban"): ServerRoomMessage => ({ ...srv(`cmh23${kind}`, `@bob ${kind}`, T0 + 5 * SEC), kind, target: BOB });
    type Mod = import("../src/lib/chat/serverSync").RoomModerationOutcome;
    // The room's own refusal copy (and its verbs), lifted too — for the rows
    // that judge the words, not just that a refusal was shown.
    const copyText = body(src, /function moderationFailureCopy\(/);
    const verbText = /const MODERATION_VERB[^=]*= (\{[\s\S]*?\n\});/.exec(src)?.[1] ?? "";
    check("H23 …and so do the room's refusal copy and its verbs", copyText !== "" && verbText !== "");
    const realCopy = new Function(
      "MODERATION_NO_ANSWER",
      `${ts.transpile(`const MODERATION_VERB = ${verbText};\n${copyText}`, { target: ts.ScriptTarget.ES2020 })}\nreturn moderationFailureCopy;`
    )(ss.MODERATION_NO_ANSWER) as (a: string, e: string, h: string) => string;
    async function run(action: "warn" | "kick" | "ban", outcome: Mod, o: { busy?: boolean; roomChanges?: boolean; realCopy?: boolean } = {}) {
      const log: string[] = [];
      let feed = poll(sm.EMPTY_FEED, spam);
      const env: Record<string, unknown> = {
        setOpenMenu: () => {},
        moderatingRef: { current: o.busy === true },
        showToast: (t: string) => log.push(`toast:${t}`),
        setModerating: () => {},
        epochRef: { current: 0 },
        moderateRoomMessage: async () => {
          log.push("patch");
          if (o.roomChanges) (env.epochRef as { current: number }).current += 1;
          return outcome;
        },
        roomKey: "sq-x",
        moderationFailureCopy: o.realCopy ? realCopy : (_a: string, e: string) => `refused ${e}`,
        commitFeed: (fn: (f: Feed) => Feed) => {
          feed = fn(feed);
          log.push("feed");
        },
        receivePoll: sm.receivePoll,
        viewerRef: { current: VIEWER },
        MODERATION_VERB: { warn: { past: "warned" }, kick: { past: "removed" }, ban: { past: "banned" } },
        clockRef: { current: CLOCK },
        dropAuthorRows: sm.dropAuthorRows,
        onUserModeratedRef: {
          current: (a: string, t: { id: string; handle: string }, r: boolean, ...rest: unknown[]) =>
            log.push(`host:${a}:${t.id}:${t.handle}:${r}${rest.length > 0 && rest[0] !== undefined ? `:count=${String(rest[0])}` : ""}`),
        },
        // Nothing parks here (no page merges while these PATCHes are out —
        // §H27 runs that); a non-empty hand-on would show in the log.
        parkedNoticesRef: { current: null },
        tellMemberNotices: (list: unknown[]) => {
          if (list.length > 0) log.push(`told:${list.length}`);
        },
      };
      await lift(env)(m, action);
      return { log: log.join(" | "), feed };
    }
    const ok = (notice: ServerRoomMessage | null, removedMember: boolean, memberCount?: number): Mod => ({
      ok: true,
      notice,
      message: null,
      removedMember,
      ...(memberCount !== undefined ? { memberCount } : {}),
    });
    const CASES: [string, "warn" | "kick" | "ban", Mod, string, { busy?: boolean; roomChanges?: boolean }?][] = [
      // Added 2026-10-21 (review MA-1): the answer's own count rides to the host.
      ["a Kick answered ok, a member removed, with the count it left", "kick", ok(N("kick"), true, 11), "patch | feed | host:kick:u-bob:bob:true:count=11"],
      ["a Ban answered ok, a member removed, with the count it left", "ban", ok(N("ban"), true, 0), "patch | feed | host:ban:u-bob:bob:true:count=0"],
      ["a Kick answered ok, a member removed (an older server: no count)", "kick", ok(N("kick"), true), "patch | feed | host:kick:u-bob:bob:true"],
      ["a Ban answered ok, a member removed (an older server: no count)", "ban", ok(N("ban"), true), "patch | feed | host:ban:u-bob:bob:true"],
      ["a Ban of a non-member answered ok (removedMember false)", "ban", ok(N("ban"), false), "patch | feed | host:ban:u-bob:bob:false"],
      ["a Warn answered ok", "warn", ok(N("warn"), false), "patch | feed | host:warn:u-bob:bob:false"],
      ["a Kick answered ok with no notice (an older server)", "kick", ok(null, false), "patch | toast:@bob was removed. | host:kick:u-bob:bob:false"],
      ["a Kick refused (409 NOT_A_MEMBER)", "kick", { ok: false, status: 409, error: "NOT_A_MEMBER" }, "patch | toast:refused NOT_A_MEMBER"],
      ["a Ban refused by the roster rules (422)", "ban", { ok: false, status: 422, error: "NEED_ONE_MEMBER" }, "patch | toast:refused NEED_ONE_MEMBER"],
      ["a Kick with no answer", "kick", { ok: false, status: null, error: ss.MODERATION_NO_ANSWER }, `patch | toast:refused ${ss.MODERATION_NO_ANSWER}`],
      ["a Kick answered ok after the room changed under it", "kick", ok(N("kick"), true), "patch", { roomChanges: true }],
      ["a second tap while one is out", "kick", ok(N("kick"), true), "toast:Wait for the last moderation to finish, then try again.", { busy: true }],
    ];
    for (const [what, action, outcome, want, o] of CASES) {
      const got = await run(action, outcome, o);
      check(`H23 ${what} → ${want.includes("host:") ? "the host hears it, after the feed" : "the host hears nothing"}`, got.log === want, `got  ${got.log}\n      want ${want}`);
    }
    const banned = await run("ban", ok(N("ban"), true));
    check("H23 …and the ban's notice took bob's row out of the owner's feed", !banned.feed.rows.some((r) => r.id === "cmh23m") && banned.feed.bans.length === 1);
    // Added 2026-10-20 (moderation gaps review, R2-client-3): the 409 the
    // roster-lock pass introduced, in the room's own words.
    const raced = await run("ban", { ok: false, status: 409, error: "ROSTER_CHANGED" }, { realCopy: true });
    check(
      "H23 a Ban refused 409 ROSTER_CHANGED (a roster save raced it; nothing written) tells the owner the roster changed, nothing was done, try again — no host call, no feed change",
      raced.log === "patch | toast:The roster just changed — nothing was done to @bob. Try again." &&
        raced.feed.rows.some((r) => r.id === "cmh23m") && raced.feed.bans.length === 0,
      raced.log
    );
    check(
      "H23 …while a code the room has no words for still says only that it failed (never success)",
      realCopy("kick", "SOMETHING_NEW", "bob") === "Couldn't remove @bob." &&
        realCopy("ban", "PAYOUTS_NEEDS_3_VERIFIED", "bob") === "Payouts are on — the roster must keep 3+ Verified members, so @bob stays."
    );
  });

  // ───────────────────────────────────────────────────────────────────────
  await scenario("H24  the owner's Unban tells the room only where the row leaves the list, and the room restores the history then (lifted out of BannedUsersSheet / ChatRoom)", async () => {
    const sheetSrc = read("src/components/chat/BannedUsersSheet.tsx");
    const unbanText = body(sheetSrc, /async function unban\(b: RoomBanEntry\) \{/);
    const roomSrc = read("src/components/chat/ChatRoom.tsx");
    const arrow = body(roomSrc, /\(room: string, b: RoomBanEntry, notice: ServerRoomMessage \| null, lifted: boolean\) => \{/);
    check("H24 the sheet's unban() and the room's unbannedInSheet lift out", unbanText !== "" && arrow !== "");
    if (!unbanText || !arrow) return;
    const SHEET_FREE = ["busy", "inflightRef", "sessionRef", "setBusy", "setRowError", "unbanRoomUser", "roomKey", "unbanFailureCopy", "liftedRef", "liftSeqRef", "setLoad", "onUnbannedRef"];
    const liftSheet = new Function(
      `${ts.transpile(`function __lifted(env) {\nconst { ${SHEET_FREE.join(", ")} } = env;\n${unbanText}\nreturn unban;\n}`, { target: ts.ScriptTarget.ES2020 })}\nreturn __lifted;`
    )();
    const ROOM_FREE = ["roomKey", "settledRef", "commitFeed", "receivePoll", "viewerRef", "clockRef", "liftBan", "restoreRef", "onUserModeratedRef"];
    const liftRoom = new Function(
      `${ts.transpile(`function __lifted(env) {\nconst { ${ROOM_FREE.join(", ")} } = env;\nconst fn = ${arrow};\nreturn fn;\n}`, { target: ts.ScriptTarget.ES2020 })}\nreturn __lifted;`
    )();
    const entry = { userId: "u-bob", handle: "bob", displayName: "bob", avatarUrl: null, reason: null, createdAt: iso(T0) };
    const unbanN: ServerRoomMessage = { ...srv("cmh24u", "@bob was unbanned", T0 + 20 * SEC), kind: "unban", target: { id: "u-bob", handle: "bob" } };
    type Mod = import("../src/lib/chat/serverSync").RoomModerationOutcome;
    async function runSheet(outcome: Mod, o: { closeWhileOut?: boolean } = {}) {
      const log: string[] = [];
      let load = { kind: "ready", bans: [entry] };
      const env: Record<string, unknown> = {
        busy: {},
        inflightRef: { current: new Set<string>() },
        sessionRef: { current: 1 },
        setBusy: (fn: unknown) => {
          if (typeof fn === "function") fn({ [entry.userId]: true });
        },
        setRowError: (fn: (p: Record<string, string>) => Record<string, string>) => {
          const next = fn({});
          if (next[entry.userId]) log.push(`error:${next[entry.userId]}`);
        },
        unbanRoomUser: async (room: string, uid: string) => {
          log.push(`patch:${room}:${uid}`);
          if (o.closeWhileOut) (env.sessionRef as { current: number }).current += 1;
          return outcome;
        },
        roomKey: "sq-x",
        unbanFailureCopy: (e: string) => `refused ${e}`,
        liftedRef: { current: new Map<string, number>() },
        liftSeqRef: { current: 0 },
        setLoad: (fn: (l: typeof load) => typeof load) => {
          load = fn(load);
          log.push(`list:${load.bans.length}`);
        },
        onUnbannedRef: {
          current: (room: string, b: { userId: string }, notice: ServerRoomMessage | null, lifted: boolean) =>
            log.push(`room:${room}:${b.userId}:${notice ? notice.id : "none"}:${lifted}`),
        },
      };
      await liftSheet(env)(entry);
      return log.join(" | ");
    }
    const SHEET: [string, Mod, string, { closeWhileOut?: boolean }?][] = [
      ["answered ok with its notice", { ok: true, notice: unbanN, message: null, removedMember: false }, "patch:sq-x:u-bob | list:0 | room:sq-x:u-bob:cmh24u:true"],
      ["answered NOT_FOUND (lifted from another tab)", { ok: false, status: 404, error: "NOT_FOUND" }, "patch:sq-x:u-bob | list:0 | room:sq-x:u-bob:none:false"],
      ["refused (429 RATE_LIMITED)", { ok: false, status: 429, error: "RATE_LIMITED" }, "patch:sq-x:u-bob | error:refused RATE_LIMITED"],
      ["with no answer", { ok: false, status: null, error: ss.MODERATION_NO_ANSWER }, `patch:sq-x:u-bob | error:refused ${ss.MODERATION_NO_ANSWER}`],
      ["answered ok after the sheet closed (the lift happened)", { ok: true, notice: unbanN, message: null, removedMember: false }, "patch:sq-x:u-bob | list:0 | room:sq-x:u-bob:cmh24u:true", { closeWhileOut: true }],
    ];
    for (const [what, outcome, want, o] of SHEET) {
      const got = await runSheet(outcome, o);
      check(`H24 an unban ${what} → ${want.includes("room:") ? "the room hears it, after the row leaves the list" : "the room hears nothing"}`, got === want, `got  ${got}\n      want ${want}`);
    }
    // The room's half.
    const BOB = { id: "u-bob", handle: "bob" };
    const before = poll(
      poll(sm.EMPTY_FEED, srv("cmh24b", "gm", T0, { handle: "bob" }), srv("cmh24a", "wagmi", T0 + SEC, { handle: "alice" })),
      { ...srv("cmh24B", "@bob was banned from the chat", T0 + 10 * SEC), kind: "ban", target: BOB }
    );
    function runRoom(args: [string, typeof entry, ServerRoomMessage | null, boolean], settled = "server") {
      const log: string[] = [];
      let feed = before;
      const env: Record<string, unknown> = {
        roomKey: "sq-x",
        settledRef: { current: settled },
        commitFeed: (fn: (f: Feed) => Feed) => {
          feed = fn(feed);
          log.push("feed");
        },
        receivePoll: sm.receivePoll,
        viewerRef: { current: VIEWER },
        // The server's clock an hour after T0, whatever this machine's says.
        clockRef: { current: { offsetMs: T0 + 3_600 * SEC - Date.now(), measured: true } },
        liftBan: sm.liftBan,
        restoreRef: { current: () => log.push("first-page read") },
        onUserModeratedRef: { current: (a: string, t: { id: string; handle: string }, r: boolean) => log.push(`host:${a}:${t.id}:${r}`) },
      };
      liftRoom(env)(...args);
      return { log: log.join(" | "), feed };
    }
    const withNotice = runRoom(["sq-x", entry, unbanN, true]);
    check(
      "H24 the room, on an ok with its notice: the ban lifts through receivePoll, the first-page read is asked, then the host hears \"unban\" (moving no count)",
      withNotice.log === "feed | first-page read | host:unban:u-bob:false" && withNotice.feed.bans.length === 0 && withNotice.feed.rows.some((r) => r.id === "cmh24u") && !withNotice.feed.gone["cmh24b"],
      withNotice.log
    );
    const notFound = runRoom(["sq-x", entry, null, false]);
    check(
      "H24 …on NOT_FOUND: liftBan at the server's now, the read asked, and the host hears nothing (no PATCH of this tab's lifted it)",
      notFound.log === "feed | first-page read" && notFound.feed.bans.length === 0 && !notFound.feed.gone["cmh24b"],
      notFound.log
    );
    check("H24 …a sheet answering for another room changes nothing here", runRoom(["sq-other", entry, unbanN, true]).log === "");
    check("H24 …nor in a room no longer settled server-backed", runRoom(["sq-x", entry, unbanN, true], "banned").log === "");
    screenIs(
      "H24 …and the first page that read brings merges bob's row back",
      poll(withNotice.feed, srv("cmh24b", "gm", T0, { handle: "bob" }), srv("cmh24a", "wagmi", T0 + SEC, { handle: "alice" }), { ...srv("cmh24B", "@bob was banned from the chat", T0 + 10 * SEC), kind: "ban", target: BOB }, unbanN),
      [`cmh24b "gm" delivered`, `cmh24a "wagmi" delivered`, `cmh24B "@bob was banned from the chat" delivered`, `cmh24u "@bob was unbanned" delivered`]
    );
  });

  // ───────────────────────────────────────────────────────────────────────
  // H25 added 2026-10-20 (moderation gaps: the unbanned person's own room
  // stayed on its final "You've been banned" state until a reload, because a
  // banned room stops polling). The re-ask, settleOn and firstRead are lifted
  // out of ChatRoom and run on a fake clock: the room re-asks slowly while
  // visible and on the host's cue, and comes back only on a real page.
  await scenario("H25  a banned room asks again slowly and reopens only on a real page (lifted out of ChatRoom)", async () => {
    const src = read("src/components/chat/ChatRoom.tsx");
    const ask = body(src, /const askWhileBanned = \(\) => \{/);
    const from = src.indexOf("const endRecheck = () => {");
    const to = ask === "" ? -1 : src.indexOf(ask) + ask.length;
    const settleOnText = body(src, /const settleOn = async \(page: RoomFetchResult\) => \{/);
    const firstReadText = body(src, /function firstRead\(/);
    const ms = /const NO_ACCESS_RECHECK_MS = ([\d_]+);/.exec(src);
    check(
      "H25 the banned re-ask (with endRecheck), settleOn, firstRead and the re-ask's interval lift out of ChatRoom",
      ask !== "" && from > 0 && to > from && settleOnText !== "" && firstReadText !== "" && ms !== null
    );
    if (!(ask !== "" && from > 0 && to > from && settleOnText !== "" && firstReadText !== "" && ms !== null)) return;
    const RECHECK_MS = Number(ms[1].replace(/_/g, ""));
    check("H25 …the same slow re-ask a no-access room has (NO_ACCESS_RECHECK_MS, ~30 s)", RECHECK_MS === 30_000, String(RECHECK_MS));
    const FREE = [
      "recheckRef", "setInterval", "clearInterval", "document", "NO_ACCESS_RECHECK_MS", "settledRef",
      "fetchRoomMessagesDetailed", "roomKey", "ROOM_CHAT_DISABLED", "ROOM_MEMBERS_ONLY", "ROOM_GATE_NOT_MET",
      "ROOM_NO_ACCESS", "ROOM_BANNED", "ROOM_FETCH_RETRY", "settleWith", "startPoll", "merge", "viewerHandleRef", "viewerRef", "loadViewerHandle",
      "setTimeout", "clearTimeout", "noAccess", "readFirstPage",
    ];
    // settleOn also serves a restore read its page asked for (firstAsks —
    // §H22b runs that with the real merge; the stub merge here asks none).
    const js = ts.transpile(
      `function __lifted(env) {\nconst { ${FREE.join(", ")} } = env;\nlet stop = false;\nlet settling = false;\nlet recheckTimer = null;\nlet viewerWait = null;\nlet firstAsks = 0;\nlet firstServed = 0;\n${firstReadText}\n${settleOnText}\n${src.slice(from, to)}\nreturn { askWhileBanned, setStop: (v) => { stop = v; }, setSettling: (v) => { settling = v; } };\n}`,
      { target: ts.ScriptTarget.ES2020 }
    );
    const lift = new Function(`${js}\nreturn __lifted;`)();
    const turn = () => new Promise((r) => setTimeout(r, 0));
    const PAGE = { admin: false, messages: [srv("cmh25a", "gm", T0, { handle: "alice" }), srv("cmh25m", "back again", T0 + SEC, { handle: VIEWER })] };
    type Interval = { fn: () => void; ms: number; cleared: boolean };
    function harness(o: { settled?: string; handleKnown?: boolean } = {}) {
      const reads: { args: unknown[]; answer: (v: unknown) => void }[] = [];
      const log: string[] = [];
      const intervals: Interval[] = [];
      const settledRef = { current: o.settled ?? "banned" };
      const recheckRef: { current: null | (() => void) } = { current: null };
      const doc = { visibilityState: "visible" };
      let viewerAnswer: (v: string | null) => void = () => {};
      const env: Record<string, unknown> = {
        recheckRef,
        setInterval: (fn: () => void, every: number) => {
          const h: Interval = { fn, ms: every, cleared: false };
          intervals.push(h);
          return h;
        },
        clearInterval: (h: Interval) => {
          h.cleared = true;
        },
        document: doc,
        NO_ACCESS_RECHECK_MS: RECHECK_MS,
        settledRef,
        fetchRoomMessagesDetailed: (...args: unknown[]) => new Promise((answer) => reads.push({ args, answer })),
        roomKey: "sq-x",
        ROOM_CHAT_DISABLED: ss.ROOM_CHAT_DISABLED,
        ROOM_MEMBERS_ONLY: ss.ROOM_MEMBERS_ONLY,
        ROOM_GATE_NOT_MET: ss.ROOM_GATE_NOT_MET,
        ROOM_NO_ACCESS: ss.ROOM_NO_ACCESS,
        ROOM_BANNED: ss.ROOM_BANNED,
        ROOM_FETCH_RETRY: ss.ROOM_FETCH_RETRY,
        settleWith: (v: string) => {
          log.push(`settle:${v}`);
          settledRef.current = v;
        },
        startPoll: () => log.push("poll"),
        merge: (page: unknown, viewer: unknown, ...rest: unknown[]) =>
          log.push(`merge:${page === PAGE ? "page" : "?"}:${String(viewer)}${rest.length > 0 ? `:${rest.join(",")}` : ""}`),
        viewerHandleRef: { current: o.handleKnown === false ? undefined : VIEWER },
        viewerRef: { current: VIEWER },
        loadViewerHandle: () => new Promise<string | null>((r) => (viewerAnswer = r)),
        setTimeout,
        clearTimeout,
        noAccess: () => {
          log.push("noAccess");
          settledRef.current = "no-access";
        },
        readFirstPage: async () => {
          log.push("restore-read");
        },
      };
      const api = lift(env) as { askWhileBanned: () => void; setStop: (v: boolean) => void; setSettling: (v: boolean) => void };
      const live = () => intervals.filter((h) => !h.cleared);
      const fire = () => live().forEach((h) => h.fn());
      return { api, reads, log, intervals, live, fire, settledRef, recheckRef, doc, viewer: (v: string | null) => viewerAnswer(v) };
    }

    const h = harness();
    h.api.askWhileBanned();
    check(
      "H25 banned: one slow re-ask is set (every NO_ACCESS_RECHECK_MS), the host's cue is wired to it, and nothing is read at once",
      h.live().length === 1 && h.live()[0].ms === RECHECK_MS && typeof h.recheckRef.current === "function" && h.reads.length === 0 && h.log.length === 0
    );
    h.doc.visibilityState = "hidden";
    h.fire();
    check("H25 …a hidden tab's tick reads nothing", h.reads.length === 0);
    h.doc.visibilityState = "visible";
    h.fire();
    check("H25 …a visible tick reads the room's FIRST page (no cursor)", h.reads.length === 1 && JSON.stringify(h.reads[0].args) === JSON.stringify(["sq-x"]), JSON.stringify(h.reads.map((r) => r.args)));
    h.fire();
    check("H25 …and never two reads at once", h.reads.length === 1);
    // Updated on purpose 2026-10-20 (R2-client-1): 403 MEMBERS_ONLY and 403
    // GATE_NOT_MET are no longer "stays banned" — the server asks the ban
    // first, so either says no live ban stands (asserted below).
    const STAY: [string, unknown][] = [
      ["BANNED again", ss.ROOM_BANNED],
      ["a failed read (429 / 5xx / a blip)", ss.ROOM_FETCH_RETRY],
      ["a 404 (the room's entity is gone)", null],
      ["a 401 / another 403 (signed out — it says nothing about the ban)", ss.ROOM_NO_ACCESS],
    ];
    let i = 0;
    for (const [what, answer] of STAY) {
      if (i > 0) h.fire();
      h.reads[i].answer(answer);
      await turn();
      i += 1;
      check(
        `H25 ${what} → the room stays banned, nothing merged or settled, still asking`,
        h.reads.length === i && h.log.length === 0 && h.settledRef.current === "banned" && h.live().length === 1 && typeof h.recheckRef.current === "function",
        JSON.stringify({ reads: h.reads.length, log: h.log, settled: h.settledRef.current, live: h.live().length })
      );
    }
    h.fire();
    check("H25 a later tick asks again", h.reads.length === i + 1);
    h.reads[i].answer(PAGE);
    await turn();
    check(
      "H25 a real page reopens the room: merged (a first page: never live), THEN settled \"server\" (composer and history back), THEN the poll starts",
      h.log.join(" | ") === `merge:page:${VIEWER} | settle:server | poll`,
      h.log.join(" | ")
    );
    check("H25 …and the re-ask ends with it (no timer, no host cue)", h.live().length === 0 && h.recheckRef.current === null);
    h.intervals[0].fn();
    check("H25 …a stray tick of the ended timer reads nothing", h.reads.length === i + 1);

    const cue = harness();
    cue.api.askWhileBanned();
    cue.doc.visibilityState = "hidden";
    cue.recheckRef.current?.();
    check("H25 the host's join / gate cue asks at once", cue.reads.length === 1);
    cue.reads[0].answer(PAGE);
    await turn();
    check("H25 …and its page reopens the room the same way", cue.log.join(" | ") === `merge:page:${VIEWER} | settle:server | poll`, cue.log.join(" | "));

    // The ban check runs BEFORE the roster and the gate (resolveAccess): a
    // frat's MEMBERS_ONLY or a gated room's GATE_NOT_MET says the ban is
    // over and the person is no member now — never "banned" again.
    const frat = harness();
    frat.api.askWhileBanned();
    frat.fire();
    frat.reads[0].answer(ss.ROOM_MEMBERS_ONLY);
    await turn();
    check(
      "H25 403 MEMBERS_ONLY (a frat: unbanned, the ban took the roster row) → \"removed\" — final, true copy (\"no longer on the roster\"), no more asking, nothing merged",
      frat.log.join(" | ") === "settle:removed" && frat.settledRef.current === "removed" && frat.live().length === 0 && frat.recheckRef.current === null,
      frat.log.join(" | ")
    );
    frat.intervals[0].fn();
    check("H25 …a stray tick of the ended timer reads nothing", frat.reads.length === 1);
    const gated = harness();
    gated.api.askWhileBanned();
    gated.fire();
    gated.reads[0].answer(ss.ROOM_GATE_NOT_MET);
    await turn();
    check(
      "H25 403 GATE_NOT_MET (a gated community: unbanned, below the gate) → the no-access state (noAccess: the Join / gate cue and its own re-ask) — its timer ended, nothing merged, no poll, no composer before a real page",
      gated.log.join(" | ") === "noAccess" && gated.settledRef.current === "no-access" && gated.live().length === 0 && gated.recheckRef.current === null,
      gated.log.join(" | ")
    );
    gated.intervals[0].fn();
    check("H25 …and the banned re-ask reads no more once handed off", gated.reads.length === 1);

    const off = harness();
    off.api.askWhileBanned();
    off.fire();
    off.reads[0].answer(ss.ROOM_CHAT_DISABLED);
    await turn();
    check(
      "H25 chat off is the room's own final answer: it settles chat-off and stops asking — nothing merged, no poll",
      off.log.join(" | ") === "settle:chat-off" && off.live().length === 0 && off.recheckRef.current === null,
      off.log.join(" | ")
    );

    const stopped = harness();
    stopped.api.askWhileBanned();
    stopped.fire();
    stopped.api.setStop(true);
    stopped.reads[0].answer(PAGE);
    await turn();
    check("H25 a page answering after the room changed or unmounted reopens nothing", stopped.log.length === 0 && stopped.settledRef.current === "banned", stopped.log.join(" | "));
    stopped.fire();
    check("H25 …and a stopped room reads no more", stopped.reads.length === 1);

    const moved = harness();
    moved.api.askWhileBanned();
    moved.fire();
    moved.settledRef.current = "chat-off";
    moved.reads[0].answer(PAGE);
    await turn();
    check("H25 a page answering a room no longer banned changes nothing", moved.log.length === 0, moved.log.join(" | "));

    const busy = harness();
    busy.api.askWhileBanned();
    busy.api.setSettling(true);
    busy.fire();
    check("H25 a tick while a settle waits on the viewer reads nothing", busy.reads.length === 0);

    const notBanned = harness({ settled: "server" });
    notBanned.api.askWhileBanned();
    notBanned.fire();
    notBanned.recheckRef.current?.();
    check("H25 a room that is not banned is never asked by it", notBanned.reads.length === 0);

    const twice = harness();
    twice.api.askWhileBanned();
    twice.api.askWhileBanned();
    check("H25 asked to start twice, one re-ask runs (the first is ended)", twice.live().length === 1 && twice.intervals.length === 2 && twice.intervals[0].cleared);

    const waiting = harness({ handleKnown: false });
    waiting.api.askWhileBanned();
    waiting.fire();
    waiting.reads[0].answer(PAGE);
    await turn();
    check("H25 a page while the viewer's handle is still loading settles nothing yet", waiting.log.length === 0 && waiting.settledRef.current === "banned", waiting.log.join(" | "));
    waiting.api.setStop(true);
    waiting.viewer(VIEWER);
    await turn();
    check("H25 …and if the room changed or unmounted meanwhile, nothing is merged and no poll starts", waiting.log.length === 0, waiting.log.join(" | "));
    const loads = harness({ handleKnown: false });
    loads.api.askWhileBanned();
    loads.fire();
    loads.reads[0].answer(PAGE);
    await turn();
    loads.viewer(VIEWER);
    await turn();
    check("H25 …otherwise the page merges with the handle once it is known, then settles and polls", loads.log.join(" | ") === `merge:page:${VIEWER} | settle:server | poll`, loads.log.join(" | "));
  });

  // ───────────────────────────────────────────────────────────────────────
  // H26 added 2026-10-20 (moderation gaps review, R2-client-4): the hosts'
  // halves of a Kick / Ban were regex-pinned only, each line on its own, so
  // moving `void refreshRoster()` above the seq bump (every post-Kick re-read
  // then thrown away) passed. FratRoom's memberRemoved — with the REAL
  // refreshRoster it re-reads through — its onUserModerated wiring, and
  // CommunityPage's userModerated are lifted out and run.
  await scenario("H26  a host's member count follows the server's removedMember, and a roster read begun before the Kick never lands (lifted out of FratRoom / CommunityPage)", async () => {
    const fratSrc = read("src/components/frats/FratRoom.tsx");
    const communitySrc = read("src/components/communities/CommunityPage.tsx");
    /** `start` (ending in the body's `{`) through its matching `}`. */
    const arrowAt = (src: string, start: string): string => {
      const i = src.indexOf(start);
      if (i < 0) return "";
      const open = i + start.length - 1;
      let depth = 0;
      for (let j = open; j < src.length; j++) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}" && --depth === 0) return src.slice(i, j + 1);
      }
      return "";
    };
    const refreshText = arrowAt(fratSrc, "async (): Promise<boolean> => {");
    const removedText = arrowAt(fratSrc, "(target: { id: string; handle: string }) => {");
    const WIRE = "onUserModerated={";
    const wireText = arrowAt(fratSrc, `${WIRE}(action, target, removedMember) => {`).slice(WIRE.length);
    const userModText = body(communitySrc, /function userModerated\(/);
    const ok = refreshText !== "" && removedText !== "" && wireText !== "" && userModText !== "";
    check("H26 FratRoom's refreshRoster, memberRemoved and its onUserModerated wiring, and CommunityPage's userModerated, lift out", ok);
    if (!ok) return;
    const FREE = ["rosterSeqRef", "savingRef", "fetchServerFrat", "id", "adoptServerRoster", "setState"];
    const liftFrat = new Function(
      `${ts.transpile(
        `function __lifted(env) {\nconst { ${FREE.join(", ")} } = env;\nconst refreshRoster = ${refreshText};\nconst memberRemoved = ${removedText};\nconst onUserModerated = ${wireText};\nreturn { refreshRoster, memberRemoved, onUserModerated };\n}`,
        { target: ts.ScriptTarget.ES2020 }
      )}\nreturn __lifted;`
    )();
    type M = { handle: string; userId: string | null; founder?: boolean };
    const FOUNDER: M = { handle: "boss", userId: "u-boss", founder: true };
    const BOB: M = { handle: "bob", userId: "u-bob" };
    const CAROL: M = { handle: "carol", userId: "u-carol" };
    function fratRoom(members: M[] = [FOUNDER, BOB, CAROL], o: { saving?: number } = {}) {
      const log: string[] = [];
      const reads: ((v: unknown) => void)[] = [];
      let state: { status: string; s: { members: M[] } } = { status: "ready", s: { members } };
      const env = {
        rosterSeqRef: { current: 0 },
        savingRef: { current: o.saving ?? 0 },
        fetchServerFrat: () => new Promise((r) => reads.push(r)),
        id: "sq-f",
        adoptServerRoster: (_id: string, m: M[]) => log.push(`adopt:${m.map((x) => x.handle).join(",")}`),
        setState: (fn: (p: typeof state) => typeof state) => {
          state = fn(state);
        },
      };
      const api = liftFrat(env) as {
        refreshRoster: () => Promise<boolean>;
        memberRemoved: (t: { id: string; handle: string }) => void;
        onUserModerated: (a: string, t: { id: string; handle: string }, r: boolean) => void;
      };
      return { api, log, reads, env, shown: () => state.s.members.map((m) => m.handle).join(","), state: () => state };
    }
    const turn = () => new Promise((r) => setTimeout(r, 0));

    const h = fratRoom();
    const early = h.api.refreshRoster(); // Manage Members' timer: a read already out
    h.api.memberRemoved({ id: "u-bob", handle: "bob" });
    check("H26 a Kick that took bob's row: the header stops counting him at once (the founder stays)", h.shown() === "boss,carol", h.shown());
    check("H26 …and the roster is re-read from the server", h.reads.length === 2);
    h.reads[0]({ id: "sq-f", members: [FOUNDER, BOB, CAROL] });
    h.reads[1]({ id: "sq-f", members: [FOUNDER, CAROL] });
    await turn();
    check(
      "H26 …the read begun BEFORE the Kick (it still lists bob) never lands; the one the Kick began is adopted",
      h.log.join(" | ") === "adopt:boss,carol" && (await early) === false,
      h.log.join(" | ")
    );
    const saving = fratRoom([FOUNDER, BOB, CAROL], { saving: 1 });
    saving.api.memberRemoved({ id: "u-bob", handle: "bob" });
    saving.reads[0]({ id: "sq-f", members: [FOUNDER, CAROL] });
    await turn();
    check(
      "H26 with a roster save out, the save's own answer is the roster: the count still drops at once, the seq is left to the save, the re-read adopts nothing",
      saving.shown() === "boss,carol" && saving.env.rosterSeqRef.current === 0 && saving.log.length === 0,
      `${saving.shown()} / seq ${saving.env.rosterSeqRef.current} / ${saving.log.join(" | ")}`
    );
    const founder = fratRoom();
    const before = founder.state();
    founder.api.memberRemoved({ id: "u-boss", handle: "boss" });
    check("H26 the founder's row is never the one taken", founder.state() === before && founder.shown() === "boss,bob,carol");
    const renamed = fratRoom([FOUNDER, { handle: "bobby", userId: "u-bob" }, { handle: "dave", userId: null }]);
    renamed.api.memberRemoved({ id: "u-bob", handle: "bob" });
    check("H26 a seat is matched by its account where both have one (a renamed member)", renamed.shown() === "boss,dave", renamed.shown());
    renamed.api.memberRemoved({ id: "", handle: "Dave" });
    check("H26 …and by handle where the seat has no account", renamed.shown() === "boss", renamed.shown());
    const wire = fratRoom();
    for (const [a, r] of [["warn", false], ["unban", false], ["kick", false], ["ban", false]] as [string, boolean][]) {
      wire.api.onUserModerated(a, { id: "u-bob", handle: "bob" }, r);
    }
    check("H26 FratRoom's wiring: Warn, Unban, and a Kick / Ban that removed nobody move no count and read nothing", wire.shown() === "boss,bob,carol" && wire.reads.length === 0);
    wire.api.onUserModerated("ban", { id: "u-bob", handle: "bob" }, true);
    check("H26 …a Ban that removed a row does", wire.shown() === "boss,carol" && wire.reads.length === 1);

    const liftCommunity = new Function(
      "setMembers",
      `${ts.transpile(userModText, { target: ts.ScriptTarget.ES2020 })}\nreturn userModerated;`
    );
    let count = 2;
    const calls: string[] = [];
    const userModerated = liftCommunity((next: number | ((n: number) => number)) => {
      count = typeof next === "function" ? next(count) : next;
      calls.push(String(count));
    }) as (a: string, r: boolean, c?: number) => void;
    userModerated("warn", false);
    userModerated("unban", false);
    userModerated("kick", false);
    userModerated("ban", false);
    check("H26 CommunityPage: Warn, Unban and a removal of nobody leave the count alone", count === 2 && calls.length === 0);
    userModerated("kick", true);
    userModerated("ban", true);
    userModerated("kick", true);
    check("H26 …a Kick / Ban that took a membership, answered by an older server (no count), takes one off — never below 0", count === 0 && calls.join() === "1,0,0", calls.join());
    // Added 2026-10-21 (review MA-1): the PATCH answers the count its own
    // removal left, and the header shows it as is.
    calls.length = 0;
    userModerated("kick", true, 12);
    check("H26 …a Kick answered with the count it left shows that count, ABSOLUTE (12 — never the shown 0 minus one)", count === 12 && calls.join() === "12", calls.join());
    userModerated("ban", true, 12);
    check("H26 …a Ban answered with the count it left shows it as is too (12 again — never 11)", count === 12 && calls.join() === "12,12", calls.join());
    userModerated("kick", true, -4);
    check("H26 …never below 0", count === 0, String(count));
    calls.length = 0;
    userModerated("warn", false, 9);
    userModerated("ban", false, 9);
    userModerated("kick", false, 9);
    check("H26 …and a count beside a removal of nobody (or a Warn) moves nothing", count === 0 && calls.length === 0, calls.join());
  });

  // ───────────────────────────────────────────────────────────────────────
  // H27 added 2026-10-21 (founder: "other viewers won't see the updated
  // member count until their next roster load … worth acting on" — investor
  // demos). Rewritten on purpose the same day (review MC-1..MC-4): the first
  // design moved CommunityPage's count by -1 on a Kick notice and re-read it
  // on a Ban — a base that never followed joins drifted below the server's
  // (a spammer who joined after the page loaded, then got kicked), an
  // absolute read followed by a notice it already counted took one off twice,
  // every notice cost each viewer a read, and a Ban never moved a non-member's
  // count at all. Now the count is the SERVER's, absolute, on every page:
  //   A. the pure halves (sendModel) — what is news on a page
  //   B. the route's resolveAccess, lifted and run: Community.memberCount
  //      read with the row it already loads, for every reader it lets in —
  //      a non-member included; null for every other kind of room
  //   C. serverSync: the page's memberCount (a finite number, or none) and
  //      when it was asked (pageClock, before the request goes out)
  //   D. the room — its real merge, settleOn, tellMemberNotices, tellRoomMeta
  //      and moderateOnServer lifted out of ChatRoom and run together: the
  //      count told on every served page, last; none while the moderator's
  //      own PATCH is out; a page's notices told once, as one list
  //   E. FratRoom: one roster re-read per page, never a local removal
  //   F. CommunityPage — setMembers, roomCount, userModerated, membershipLost,
  //      join and toggleMembership lifted out and run on a fake pageClock:
  //      absolute counts only, ordered so a stale read never lands over a
  //      newer value; then wired to the lifted room through its own
  //      onRoomMeta / onUserModerated / onMembershipLost wiring
  // Updated on purpose the same day (review MA-1, MA-3): the owner's own
  // Kick / Ban answer carries the count its transaction left, and the
  // owner's header shows it as is (a -1 only from an older server's answer,
  // which has none) — a join between the owner's last poll and the Kick is
  // counted. And it is every READER's count: a viewer the room serves no
  // page to (signed out, a gated non-holder, banned) keeps the page-load
  // count — pinned below as the boundary, not a gap the test hides.
  await scenario("H27  every reader's member count is the server's: an absolute memberCount on every served page and on the owner's own Kick / Ban answer, ordered against the page's own moves; a page's notices told once (lifted out of the route / serverSync / ChatRoom / FratRoom / CommunityPage)", async () => {
    type Who = { id: string; handle: string };
    type Mod = import("../src/lib/chat/serverSync").RoomModerationOutcome;
    const BOB: Who = { id: "u-bob", handle: "bob" };
    const CAROL: Who = { id: "u-carol", handle: "carol" };
    const DAVE: Who = { id: "u-dave", handle: "dave" };
    const ERIN: Who = { id: "u-erin", handle: "erin" };
    const ME: Who = { id: "u-maxg", handle: VIEWER };
    const at = (i: number) => T0 + i * SEC;
    const note = (id: string, kind: string, when: number, target: Who | null = BOB): ServerRoomMessage => ({
      ...srv(id, `@${target?.handle ?? "?"} ${kind}`, when, { handle: "owner" }),
      kind: kind as ServerRoomMessage["kind"],
      target,
    });
    const said = (list: readonly { kind: string; target: Who }[]) => list.map((n) => `${n.kind}:${n.target.handle}`).join(",");
    const turn = async () => {
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    };

    // ── A. the pure halves (sendModel) ──
    check("H27 a first page with no rows has no history: the floor is -Infinity", sm.memberNoticeFloor([]) === -Infinity);
    check(
      "H27 …otherwise the floor is the NEWEST createdAt the page carried (order aside; a createdAt that does not parse moves nothing)",
      sm.memberNoticeFloor([srv("a", "x", at(1)), srv("b", "x", at(5)), srv("c", "x", at(3)), { ...srv("d", "x", at(9)), createdAt: "not a date" }]) === at(5)
    );
    const batch = [
      note("nK", "kick", at(11), BOB),
      note("nB", "ban", at(12), CAROL),
      note("nW", "warn", at(13), DAVE),
      note("nU", "unban", at(14), DAVE),
      { ...note("nKdel", "kick", at(15), DAVE), deleted: true },
      note("nKnobody", "kick", at(16), null),
      note("nKold", "kick", at(9), DAVE),
      note("nK", "kick", at(11), BOB),
      note("nX", "mute", at(17), DAVE),
      note("nKedge", "kick", at(10), DAVE),
      srv("r20", "gm", at(20), { handle: "alice" }),
    ];
    const news = sm.freshMemberNotices(sm.EMPTY_FEED, batch, at(10));
    check(
      "H27 freshMemberNotices: a Kick and a Ban are news — once each, in page order; a Warn, an Unban, a kind this build does not know, a deleted one, one about nobody and one older than the floor are not; one AT the floor is",
      said(news) === "kick:bob,ban:carol,kick:dave" && news.map((n) => n.id).join() === "nK,nB,nKedge",
      said(news)
    );
    check(
      "H27 …a notice the feed holds is never news again (receivePoll holds every one it told)",
      sm.freshMemberNotices(sm.receivePoll(sm.EMPTY_FEED, batch, VIEWER), batch, at(10)).length === 0
    );
    check(
      "H27 …nor one the feed saw leave",
      sm.freshMemberNotices({ ...sm.EMPTY_FEED, gone: { nK: true } }, [note("nK", "kick", at(11))], -Infinity).length === 0
    );

    // ── B. the route: resolveAccess reads Community.memberCount for every reader it lets in ──
    const routeSrc = read("src/app/api/rooms/[roomKey]/messages/route.ts");
    const raText = body(routeSrc, /async function resolveAccess\(/);
    check(
      "H27 resolveAccess is in the rooms route; GET answers the access's memberCount on every page, beside admin",
      raText !== "" && /admin: access\.admin,\s*memberCount: access\.memberCount,\s*messages: page\.map\(/.test(routeSrc)
    );
    if (raText !== "") {
      const liftAccess = new Function(
        `${ts.transpile(
          `function __lifted(env) {\nconst { prisma, isBannedFromRoom, banScope, checkCommunityAccessForUser } = env;\n${raText}\nreturn resolveAccess;\n}`,
          { target: ts.ScriptTarget.ES2020 }
        )}\nreturn __lifted;`
      )();
      type Access = { ok: boolean; memberCount?: number | null; error?: string; admin?: boolean };
      async function access(
        ref: { kind: string; mint?: string; fratId?: string; collectionId?: string },
        o: { member?: boolean; owner?: boolean; gated?: boolean; holds?: boolean; write?: boolean } = {}
      ) {
        const selects: Record<string, unknown>[] = [];
        const gateAsked: unknown[] = [];
        const viewer = "u-viewer";
        const env = {
          prisma: {
            community: {
              findFirst: async (args: { select: Record<string, unknown> }) => {
                selects.push(args.select);
                const row: Record<string, unknown> = {
                  id: "com1",
                  gateMint: "MINT1",
                  minHoldRaw: 0n,
                  chatEnabled: true,
                  gated: o.gated ?? false,
                  launch: { createdById: o.owner ? viewer : "u-owner" },
                  members: o.member ? [{ id: "mem1" }] : [],
                  memberCount: 12,
                };
                // A select that does not ask for a column gets none — the way prisma answers.
                return Object.fromEntries(Object.entries(row).filter(([k]) => args.select[k] !== undefined));
              },
            },
            frat: { findUnique: async () => ({ creatorId: "u-owner", members: [{ id: "seat1" }] }) },
            collection: { findUnique: async () => ({ id: "col1", createdById: "u-owner" }) },
          },
          isBannedFromRoom: async () => false,
          banScope: () => "scope",
          checkCommunityAccessForUser: async (a: { gated: boolean }) => {
            gateAsked.push(a);
            return { allowed: !a.gated || o.holds === true };
          },
        };
        const got = (await liftAccess(env)(ref, viewer, o.write === true)) as Access;
        return { got, selects, gateAsked };
      }
      const C = { kind: "community", mint: "MINT1" };
      const open = await access(C);
      check(
        "H27 route: a signed-in NON-MEMBER reading an ungated community gets the room's memberCount (Community.memberCount, read with the row resolveAccess already loads)",
        open.got.ok === true && open.got.memberCount === 12 && open.selects.length === 1 && open.selects[0].memberCount === true,
        JSON.stringify(open.got)
      );
      const passer = await access(C, { gated: true, holds: true });
      check(
        "H27 …a non-member who passes a gated community's gate gets it too (the investor watching a gated room)",
        passer.got.ok === true && passer.got.memberCount === 12 && passer.gateAsked.length === 1,
        JSON.stringify(passer.got)
      );
      const member = await access(C, { gated: true, member: true });
      const owner = await access(C, { gated: true, owner: true });
      check(
        "H27 …and a member and the owner (who skip the gate) get it",
        member.got.memberCount === 12 && owner.got.memberCount === 12 && member.gateAsked.length === 0 && owner.gateAsked.length === 0
      );
      const refused = await access(C, { gated: true, holds: false });
      check(
        "H27 …a reader the gate refuses gets no page and no count (403 GATE_NOT_MET)",
        refused.got.ok === false && refused.got.error === "GATE_NOT_MET" && refused.got.memberCount === undefined,
        JSON.stringify(refused.got)
      );
      const kinds = await Promise.all([
        access({ kind: "frat", fratId: "f1" }, { member: true }),
        access({ kind: "collection", collectionId: "col1" }),
        access({ kind: "market", mint: "MINT1" }),
        access({ kind: "presale", mint: "MINT1" }),
      ]);
      check(
        "H27 …every other kind of room answers memberCount null (a frat counts its roster, an open room has no members)",
        kinds.every((k) => k.got.ok === true && k.got.memberCount === null),
        kinds.map((k) => JSON.stringify(k.got)).join(" ")
      );
    }

    // ── C. serverSync: the page's memberCount, and when it was asked ──
    const realFetch = globalThis.fetch;
    try {
      let clockAtCall = NaN;
      const answer = (text: string) => (async () => {
        clockAtCall = ss.pageClock();
        await new Promise((r) => setTimeout(r, 5));
        return new Response(text, { status: 200, headers: { "Content-Type": "application/json" } });
      }) as unknown as typeof fetch;
      const before = ss.pageClock();
      globalThis.fetch = answer(JSON.stringify({ ok: true, admin: false, memberCount: 12, messages: [] }));
      const got = (await ss.fetchRoomMessagesDetailed("c-x")) as { memberCount?: number; askedAt?: number };
      check(
        "H27 serverSync: a page's memberCount is read as the server sent it, with askedAt — on pageClock, taken BEFORE the request went out",
        got.memberCount === 12 && typeof got.askedAt === "number" && got.askedAt >= before && got.askedAt <= clockAtCall,
        JSON.stringify({ got, before, clockAtCall })
      );
      const odd: [string, string][] = [
        ["null (a frat room)", JSON.stringify({ ok: true, admin: false, memberCount: null, messages: [] })],
        ["absent (an older server)", JSON.stringify({ ok: true, admin: false, messages: [] })],
        ["a string", JSON.stringify({ ok: true, admin: false, memberCount: "12", messages: [] })],
        ["not finite", `{"ok":true,"admin":false,"memberCount":1e400,"messages":[]}`],
      ];
      const oddGot: string[] = [];
      for (const [, text] of odd) {
        globalThis.fetch = answer(text);
        const r = (await ss.fetchRoomMessagesDetailed("c-x")) as unknown as Record<string, unknown>;
        oddGot.push(`${"memberCount" in r}/${typeof r.askedAt}`);
      }
      check(
        `H27 …a count that is ${odd.map((o) => o[0]).join(", ")} is no count at all (the page still carries askedAt)`,
        oddGot.every((x) => x === "false/number"),
        oddGot.join(" ")
      );
      // The owner's own Kick / Ban answer (review MA-1): the count its
      // transaction left, as the server sent it — or none.
      const kickN: ServerRoomMessage = note("nKpatch", "kick", at(50), BOB);
      const patchAnswer = (extra: string) => (async () =>
        new Response(`{"ok":true,"action":"kick","notice":${JSON.stringify(kickN)},"removedMember":true${extra}}`, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as unknown as typeof fetch;
      globalThis.fetch = patchAnswer(`,"memberCount":12`);
      const patched = await ss.moderateRoomMessage("c-x", "cmh27m", "kick");
      check(
        "H27 serverSync: the moderation PATCH's memberCount is read as the server sent it (the count that removal left), beside removedMember",
        patched.ok === true && patched.removedMember === true && patched.memberCount === 12,
        JSON.stringify(patched)
      );
      const oddPatch: [string, string][] = [
        ["null (a frat, a Ban of a non-member)", `,"memberCount":null`],
        ["absent (an older server)", ""],
        ["a string", `,"memberCount":"12"`],
        ["not finite", `,"memberCount":1e400`],
      ];
      const oddPatchGot: string[] = [];
      for (const [, extra] of oddPatch) {
        globalThis.fetch = patchAnswer(extra);
        const r = (await ss.moderateRoomMessage("c-x", "cmh27m", "kick")) as unknown as Record<string, unknown>;
        oddPatchGot.push(`${r.ok}/${"memberCount" in r}/${r.removedMember}`);
      }
      check(
        `H27 …a PATCH count that is ${oddPatch.map((o) => o[0]).join(", ")} is no count at all (the answer is still ok, removedMember still the server's)`,
        oddPatchGot.every((x) => x === "true/false/true"),
        oddPatchGot.join(" ")
      );
    } finally {
      globalThis.fetch = realFetch;
    }
    const syncSrc = read("src/lib/chat/serverSync.ts");
    check(
      "H27 …pageClock is the monotonic clock (performance.now()) — a device clock set back never makes every later page read as older than a move",
      /export function pageClock\(\): number \{\s*return performance\.now\(\);\s*\}/.test(syncSrc)
    );

    // ── D. the room: the real merge, settleOn, tellMemberNotices, tellRoomMeta and moderateOnServer ──
    const src = read("src/components/chat/ChatRoom.tsx");
    const from = src.indexOf("let noticeFloor: number | null = null;");
    const MARK = "restoreRef.current = askFirstPage;";
    const to = from < 0 ? -1 : src.indexOf(MARK, from);
    const settleOnText = body(src, /const settleOn = async \(page: RoomFetchResult\) => \{/);
    const tellText = body(src, /const tellMemberNotices = useCallback\(\(list: readonly MemberNotice\[\]\) => \{/);
    const metaText = body(src, /const tellRoomMeta = useCallback\(\(page: RoomFetchResult\) => \{/);
    const modText = body(src, /const moderateOnServer = async \(/);
    const pagesAt = /const RESTORE_PAGES = (\d+);/.exec(src);
    const okRoom = from > 0 && to > from && settleOnText !== "" && tellText !== "" && metaText !== "" && modText !== "" && pagesAt !== null;
    check("H27 the merge (from its floor), settleOn, tellMemberNotices, tellRoomMeta and moderateOnServer lift out of ChatRoom", okRoom);
    if (!okRoom) return;
    const FREE = [
      "setServerAdmin", "clockRef", "lastServerIdRef", "feedRef", "noticeKindOf", "commitFeed", "receivePoll", "noteRemoval",
      "setPinTimes", "settledRef", "fetchRoomMessagesDetailed", "roomKey", "viewerRef", "restoreRef", "stillLifted", "forgetLifted",
      "RESTORE_PAGES", "viewerHandleRef", "loadViewerHandle", "settleWith", "setTimeout", "clearTimeout",
      "memberNoticeFloor", "freshMemberNotices", "useCallback", "parkedNoticesRef", "epochRef", "onMemberNoticeRef", "onRoomMetaRef",
      "setOpenMenu", "moderatingRef", "showToast", "setModerating", "moderateRoomMessage", "moderationFailureCopy",
      "MODERATION_VERB", "dropAuthorRows", "onUserModeratedRef",
    ];
    const liftRoom = new Function(
      `${ts.transpile(
        `function __lifted(env) {\nconst { ${FREE.join(", ")} } = env;\nlet stop = false;\nlet settling = false;\nlet viewerWait = null;\n${tellText}, []);\n${metaText}, []);\n${src.slice(from, to + MARK.length)}\n${settleOnText}\n${modText}\nreturn { merge, settleOn, moderateOnServer, tellMemberNotices };\n}`,
        { target: ts.ScriptTarget.ES2020 }
      )}\nreturn __lifted;`
    )();
    type Page = { admin: boolean; messages: ServerRoomMessage[]; memberCount?: number; askedAt?: number };
    /** A page with no count (a frat room's, an older server's). */
    const page = (...messages: ServerRoomMessage[]): Page => ({ admin: true, messages });
    /** A community room's page: its count, and when it was asked. */
    const pg = (memberCount: number, askedAt: number, ...messages: ServerRoomMessage[]): Page => ({ admin: true, messages, memberCount, askedAt });
    type Hosts = {
      notices?: (list: readonly { kind: string; target: Who }[]) => void;
      meta?: (m: { memberCount: number; askedAt: number }) => void;
      moderated?: (a: string, t: Who, r: boolean, c?: number) => void;
      removal?: (seen: boolean) => void;
    };
    function room(o: { fetch?: (...a: unknown[]) => Promise<unknown>; patch?: () => Promise<Mod>; hosts?: Hosts } = {}) {
      const log: string[] = [];
      const feedRef = { current: sm.EMPTY_FEED };
      const settledRef: { current: string | null } = { current: null };
      const epochRef = { current: 0 };
      const h = o.hosts ?? {};
      const env: Record<string, unknown> = {
        setServerAdmin: () => {},
        clockRef: { current: CLOCK },
        lastServerIdRef: { current: null },
        feedRef,
        noticeKindOf: ss.noticeKindOf,
        commitFeed: (fn: (f: Feed) => Feed) => {
          feedRef.current = fn(feedRef.current);
        },
        receivePoll: sm.receivePoll,
        noteRemoval: (seen: boolean) => {
          log.push(`removed:${seen}`);
          h.removal?.(seen);
        },
        setPinTimes: () => {},
        settledRef,
        fetchRoomMessagesDetailed: o.fetch ?? (async () => ss.ROOM_FETCH_RETRY),
        roomKey: "c-x",
        viewerRef: { current: VIEWER },
        restoreRef: { current: null },
        stillLifted: sm.stillLifted,
        forgetLifted: sm.forgetLifted,
        RESTORE_PAGES: Number(pagesAt![1]),
        viewerHandleRef: { current: VIEWER },
        loadViewerHandle: async () => VIEWER,
        settleWith: (v: string) => {
          settledRef.current = v;
        },
        setTimeout,
        clearTimeout,
        memberNoticeFloor: sm.memberNoticeFloor,
        freshMemberNotices: sm.freshMemberNotices,
        useCallback: <T,>(fn: T) => fn,
        parkedNoticesRef: { current: null },
        epochRef,
        onMemberNoticeRef: {
          current: (list: readonly { kind: string; target: Who }[]) => {
            log.push(`notices:${said(list)}`);
            h.notices?.(list);
          },
        },
        onRoomMetaRef: {
          current: (m: { memberCount: number; askedAt: number }) => {
            log.push(`count:${m.memberCount}@${m.askedAt}`);
            h.meta?.(m);
          },
        },
        setOpenMenu: () => {},
        moderatingRef: { current: false },
        showToast: (t: string) => log.push(`toast:${t}`),
        setModerating: () => {},
        moderateRoomMessage: async () => (o.patch ? o.patch() : { ok: false, status: null, error: ss.MODERATION_NO_ANSWER }),
        moderationFailureCopy: (_a: string, e: string) => `refused ${e}`,
        MODERATION_VERB: { warn: { past: "warned" }, kick: { past: "removed" }, ban: { past: "banned" } },
        dropAuthorRows: sm.dropAuthorRows,
        onUserModeratedRef: {
          current: (a: string, t: Who, r: boolean, c?: number) => {
            log.push(`host:${a}:${t.handle}:${r}${c !== undefined ? `:count=${c}` : ""}`);
            h.moderated?.(a, t, r, c);
          },
        },
      };
      const fns = liftRoom(env) as {
        merge: (page: Page, viewer: string | null, live?: boolean, restoring?: boolean) => void;
        settleOn: (page: Page) => Promise<boolean>;
        moderateOnServer: (m: ChatMessageVM, action: "warn" | "kick" | "ban") => Promise<void>;
        tellMemberNotices: (list: unknown[]) => void;
      };
      return { ...fns, log, feedRef, settledRef, epochRef };
    }
    const said2 = (r: { log: string[] }) => r.log.join(" | ");
    const counts = (r: { log: string[] }) => r.log.filter((l) => l.startsWith("count:")).join(" | ");
    const noticesOf = (r: { log: string[] }) => r.log.filter((l) => l.startsWith("notices:")).join(" | ");

    // The mount: its first page carries last week's Kick of dave and Ban of
    // erin — history, told to nobody — and the room's count.
    const oldKick = note("nKold", "kick", at(2), DAVE);
    const oldBan = note("nBold", "ban", at(3), ERIN);
    const firstRows = [srv("r1", "gm", at(1), { handle: "alice" }), oldKick, oldBan, srv("r4", "wagmi", at(4), { handle: "alice" })];
    const R = room();
    await R.settleOn(pg(12, 100, ...firstRows));
    check(
      "H27 room: a mount's first page settles the room, tells no notice (history) — and tells the host the page's count, with when it was asked",
      R.settledRef.current === "server" && said2(R) === "count:12@100",
      said2(R)
    );
    R.merge(pg(11, 106), VIEWER, true);
    check("H27 …an EMPTY poll tells the count too (most polls are empty, and a join writes no row)", said2(R) === "count:12@100 | count:11@106", said2(R));
    const kick1 = note("nK1", "kick", at(10), BOB);
    const ban1 = note("nB1", "ban", at(11), CAROL);
    R.log.length = 0;
    R.merge(pg(9, 112, kick1, note("nW1", "warn", at(11), DAVE), ban1), VIEWER, true);
    check(
      "H27 …a poll's Kick and Ban are told ONCE, as one list (its Warn is not) — then the page's own count, absolute, never the notices' arithmetic",
      said2(R) === "notices:kick:bob,ban:carol | count:9@112",
      said2(R)
    );
    R.log.length = 0;
    R.merge(pg(9, 118, kick1, srv("r12", "lol", at(12), { handle: "alice" })), VIEWER, true);
    check("H27 …a page re-carrying them tells no notice again — its count still rides", said2(R) === "count:9@118", said2(R));
    R.log.length = 0;
    const gap = note("nKgap", "kick", at(3), DAVE);
    const kick2 = note("nK2", "kick", at(20), DAVE);
    R.merge(pg(8, 124, oldKick, oldBan, gap, kick1, kick2), VIEWER, false, true);
    check(
      "H27 …a restoring page tells only its news (never the first page's history, never a notice older than its newest row), as one list, and its count",
      said2(R) === "notices:kick:dave | count:8@124" && R.feedRef.current.rows.some((r) => r.id === "nK2"),
      said2(R)
    );
    R.log.length = 0;
    R.merge(page(note("nK3", "kick", at(21), ERIN)), VIEWER, true);
    R.merge({ ...pg(7, 130), askedAt: undefined }, VIEWER, true);
    check(
      "H27 …a page with no count (a frat room, an older server) or no askedAt tells no count — only its news",
      said2(R) === "notices:kick:erin",
      said2(R)
    );

    // An empty first page: no history — the first notice after it is news.
    const E = room();
    await E.settleOn(pg(3, 10));
    E.merge(pg(2, 16, note("nKe", "kick", at(1), BOB)), VIEWER, true);
    check("H27 an empty first page tells its count and no notice; every notice after it is news", said2(E) === "count:3@10 | notices:kick:bob | count:2@16", said2(E));

    // The viewer's own removal on a live page: told first, the count LAST.
    const V = room();
    await V.settleOn(pg(12, 100, srv("r1", "gm", at(1), { handle: "alice" })));
    V.log.length = 0;
    V.merge(pg(11, 106, note("nKme", "kick", at(5), ME)), VIEWER, true);
    check(
      "H27 a live page that removes the viewer tells the host of the removal BEFORE the page's count (its move is stamped first; the page, asked before it, is the older word)",
      said2(V) === "notices:kick:maxg | removed:true | count:11@106",
      said2(V)
    );

    // The restore read an unban cues, through the real askFirstPage path.
    const unban = note("nU3", "unban", at(30), ERIN);
    const kick3 = note("nK3", "kick", at(31), CAROL);
    const restoreReads: string[] = [];
    const U = room({
      fetch: async (...a: unknown[]) => {
        restoreReads.push(a[1] ? `after=${String(a[1])}` : "first");
        return pg(10, 140, srv("r29", "gm", at(29), { handle: "alice" }), unban, kick3);
      },
    });
    await U.settleOn(page(...firstRows));
    U.merge(page(unban), VIEWER, true);
    await turn();
    check(
      "H27 the restore read an unban cues tells the Kick it brings — once — and its count; the poll that brings the Kick later tells nothing more",
      restoreReads.join() === "first" && said2(U) === "notices:kick:carol | count:10@140",
      `${restoreReads.join()} / ${said2(U)}`
    );
    U.merge(page(kick3), VIEWER, true);
    check("H27 …(the poll's copy is held)", noticesOf(U) === "notices:kick:carol", said2(U));

    // ── the moderator: their own Kick told once, through onUserModerated; no count while the PATCH is out ──
    const spam = srv("cmh27m", "spam", at(40), { handle: "bob" });
    const spamVm = ss.vmFromServerMessage(spam, VIEWER);
    const ownKick = note("nKown", "kick", at(41), BOB);
    const otherKick = note("nKother", "kick", at(42), CAROL);
    const ok = (n: ServerRoomMessage | null, removedMember: boolean, memberCount?: number): Mod => ({
      ok: true,
      notice: n,
      message: null,
      removedMember,
      ...(memberCount !== undefined ? { memberCount } : {}),
    });
    async function moderator(patch: (r: ReturnType<typeof room>) => Promise<Mod>, hosts?: Hosts) {
      const r: ReturnType<typeof room> = room({ patch: () => patch(r), hosts });
      await r.settleOn(page(spam));
      return r;
    }
    const M1 = await moderator(async () => ok(ownKick, true, 11));
    await M1.moderateOnServer(spamVm, "kick");
    M1.merge(pg(11, 200, ownKick), VIEWER, true);
    check(
      "H27 the moderator's Kick: the PATCH's answer is told (onUserModerated, removedMember and the count it left), its poll copy after is not; the page after the answer tells its count",
      said2(M1) === "host:kick:bob:true:count=11 | count:11@200",
      said2(M1)
    );
    const M2 = await moderator(async (r) => {
      r.merge(pg(11, 150, ownKick), VIEWER, true);
      r.merge(pg(11, 156), VIEWER, true);
      return ok(ownKick, true);
    });
    await M2.moderateOnServer(spamVm, "kick");
    check(
      "H27 …pages that come while the PATCH is out tell NO count (they may or may not count this Kick — the host's -1 on the answer is the word) and park the notice the answer names",
      said2(M2) === "host:kick:bob:true",
      said2(M2)
    );
    const M3 = await moderator(async (r) => {
      r.merge(pg(10, 150, ownKick), VIEWER, true);
      r.merge(pg(10, 156, otherKick), VIEWER, true);
      return ok(ownKick, true);
    });
    await M3.moderateOnServer(spamVm, "kick");
    M3.merge(pg(10, 210), VIEWER, true);
    check(
      "H27 …the other Kicks those pages carried (the owner's other tab) are told once the PATCH answers — after the host heard its own, as ONE list — and the next page's count is told",
      said2(M3) === "host:kick:bob:true | notices:kick:carol | count:10@210",
      said2(M3)
    );
    const M4 = await moderator(async (r) => {
      r.merge(pg(11, 150, ownKick), VIEWER, true);
      return { ok: false, status: null, error: ss.MODERATION_NO_ANSWER };
    });
    await M4.moderateOnServer(spamVm, "kick");
    check(
      "H27 …a PATCH with no answer whose Kick landed anyway: nothing told the host of it, so its notice is",
      said2(M4) === `toast:refused ${ss.MODERATION_NO_ANSWER} | notices:kick:bob`,
      said2(M4)
    );
    const M5 = await moderator(async () => ok(null, false));
    await M5.moderateOnServer(spamVm, "kick");
    M5.merge(page(ownKick), VIEWER, true);
    M5.merge(page(ownKick), VIEWER, true);
    check(
      "H27 …an older server's ok with no notice (and no removedMember: the host moved nothing) — the poll's copy is told, once",
      said2(M5) === "toast:@bob was removed. | host:kick:bob:false | notices:kick:bob",
      said2(M5)
    );
    const M6 = await moderator(async (r) => {
      r.merge(pg(11, 150, ownKick), VIEWER, true);
      r.epochRef.current += 1;
      return ok(ownKick, true);
    });
    await M6.moderateOnServer(spamVm, "kick");
    check("H27 …the room changed while it was out: nothing the old room parked is told, nor the old PATCH's answer", M6.log.length === 0, said2(M6));
    const M7 = await moderator(async (r) => {
      r.epochRef.current += 1;
      r.merge(pg(9, 150, otherKick), VIEWER, true);
      return ok(ownKick, true);
    });
    await M7.moderateOnServer(spamVm, "kick");
    check(
      "H27 …while the NEW room's notices and count are told at once, never held behind the old room's PATCH",
      said2(M7) === "notices:kick:carol | count:9@150",
      said2(M7)
    );
    const M8 = await moderator(async () => ({ ok: false, status: 409, error: "NOT_A_MEMBER" }));
    await M8.moderateOnServer(spamVm, "kick");
    check("H27 …a Kick refused NOT_A_MEMBER wrote no notice: nothing is told", said2(M8) === "toast:refused NOT_A_MEMBER", said2(M8));

    // ── E. FratRoom: one roster re-read per page — never a local removal ──
    const fratSrc = read("src/components/frats/FratRoom.tsx");
    const arrowAt = (s: string, start: string): string => {
      const i = s.indexOf(start);
      if (i < 0) return "";
      const open = i + start.length - 1;
      let depth = 0;
      for (let j = open; j < s.length; j++) {
        if (s[j] === "{") depth++;
        else if (s[j] === "}" && --depth === 0) return s.slice(i, j + 1);
      }
      return "";
    };
    const refreshText = arrowAt(fratSrc, "async (): Promise<boolean> => {");
    const noticedText = body(fratSrc, /const memberNoticed = useCallback\(\(\) => \{/);
    const fratWire = /onMemberNotice=\{(\(\) => memberNoticed\(\))\}/.exec(fratSrc)?.[1] ?? "";
    const okFrat = refreshText !== "" && noticedText !== "" && fratWire !== "";
    check("H27 FratRoom's refreshRoster, memberNoticed and its onMemberNotice wiring lift out", okFrat);
    if (okFrat) {
      const liftFrat = new Function(
        `${ts.transpile(
          `function __lifted(env) {\nconst { rosterSeqRef, savingRef, fetchServerFrat, id, adoptServerRoster, useCallback } = env;\nconst refreshRoster = ${refreshText};\n${noticedText}, []);\nconst onMemberNotice = ${fratWire};\nreturn { refreshRoster, onMemberNotice };\n}`,
          { target: ts.ScriptTarget.ES2020 }
        )}\nreturn __lifted;`
      )();
      type Seat = { handle: string; userId: string | null; founder?: boolean };
      const BOSS: Seat = { handle: "boss", userId: "u-boss", founder: true };
      const B: Seat = { handle: "bob", userId: "u-bob" };
      const Cs: Seat = { handle: "carol", userId: "u-carol" };
      function frat(o: { saving?: number } = {}) {
        const log: string[] = [];
        const reads: ((v: unknown) => void)[] = [];
        const env = {
          rosterSeqRef: { current: 0 },
          savingRef: { current: o.saving ?? 0 },
          fetchServerFrat: () => new Promise((r) => reads.push(r)),
          id: "sq-f",
          adoptServerRoster: (_id: string, m: Seat[]) => log.push(`adopt:${m.map((x) => x.handle).join(",")}`),
          useCallback: <T,>(fn: T) => fn,
        };
        const api = liftFrat(env) as { refreshRoster: () => Promise<boolean>; onMemberNotice: (list: readonly unknown[]) => void };
        return { api, log, reads, env };
      }
      // The room and FratRoom together: one page, three notices, ONE read.
      const f0 = frat();
      const FR = room({ hosts: { notices: (list) => f0.api.onMemberNotice(list) } });
      await FR.settleOn(page(srv("r1", "gm", at(1), { handle: "alice" })));
      FR.merge(page(note("fK1", "kick", at(5), BOB), note("fB1", "ban", at(6), CAROL), note("fK2", "kick", at(7), DAVE)), VIEWER, true);
      check(
        "H27 FratRoom + the room: a page with three Kick / Ban notices re-reads the roster ONCE (one host call per page, never one per notice)",
        f0.reads.length === 1 && noticesOf(FR) === "notices:kick:bob,ban:carol,kick:dave",
        `${f0.reads.length} reads / ${noticesOf(FR)}`
      );
      FR.merge(page(note("fK3", "kick", at(8), ERIN)), VIEWER, true);
      FR.merge(page(), VIEWER, true);
      check("H27 …the next page's notice is one more read; a page with none is none", f0.reads.length === 2, `${f0.reads.length} reads`);
      const f1 = frat();
      f1.api.onMemberNotice([{ kind: "kick", target: BOB }]);
      check("H27 FratRoom: a notice removes nobody on its word — it re-reads the roster from the server", f1.log.length === 0 && f1.reads.length === 1);
      f1.reads[0]({ id: "sq-f", members: [BOSS, Cs] });
      await turn();
      check("H27 …and the header counts what the server answers", f1.log.join(" | ") === "adopt:boss,carol", f1.log.join(" | "));
      const f2 = frat();
      const early = f2.api.refreshRoster(); // Manage Members' timer: a read already out
      f2.api.onMemberNotice([{ kind: "kick", target: BOB }]);
      f2.reads[1]({ id: "sq-f", members: [BOSS, Cs] });
      f2.reads[0]({ id: "sq-f", members: [BOSS, B, Cs] });
      await turn();
      check(
        "H27 …a roster read begun BEFORE the notice (still listing bob) never lands, whatever order they answer in; the notice's read is adopted",
        f2.log.join(" | ") === "adopt:boss,carol" && (await early) === false,
        f2.log.join(" | ")
      );
      const f3 = frat({ saving: 1 });
      f3.api.onMemberNotice([{ kind: "kick", target: BOB }]);
      f3.reads[0]({ id: "sq-f", members: [BOSS, Cs] });
      await turn();
      check(
        "H27 …with a roster save out, the seq is the save's and its own answer is the roster: the re-read adopts nothing",
        f3.env.rosterSeqRef.current === 0 && f3.log.length === 0,
        `seq ${f3.env.rosterSeqRef.current} / ${f3.log.join(" | ")}`
      );
    }

    // ── F. CommunityPage: absolute counts only, ordered ──
    const communitySrc = read("src/components/communities/CommunityPage.tsx");
    const setText = body(communitySrc, /function setMembers\(/);
    const roomCountText = body(communitySrc, /function roomCount\(meta: \{ memberCount: number; askedAt: number \}\) \{/);
    const userModText = body(communitySrc, /function userModerated\(/);
    const lostText = body(communitySrc, /function membershipLost\(\) \{/);
    const joinText = body(communitySrc, /async function join\(\): Promise<boolean> \{/);
    const toggleText = body(communitySrc, /async function toggleMembership\(\) \{/);
    const metaWire = /onRoomMeta=\{(\(meta\) => roomCount\(meta\))\}/.exec(communitySrc)?.[1] ?? "";
    const modWire = /onUserModerated=\{(\(action, _target, removedMember, count\) => userModerated\(action, removedMember, count\))\}/.exec(communitySrc)?.[1] ?? "";
    const okCommunity =
      setText !== "" && roomCountText !== "" && userModText !== "" && lostText !== "" && joinText !== "" && toggleText !== "" && metaWire !== "" && modWire !== "";
    check("H27 CommunityPage's setMembers, roomCount, userModerated, membershipLost, join, toggleMembership and its onRoomMeta / onUserModerated wiring lift out", okCommunity);
    check(
      "H27 CommunityPage makes NO move on a notice: it takes no onMemberNotice, and the relative notice / re-read paths (memberNotice, recountMembers) are gone",
      !/onMemberNotice=/.test(communitySrc) && !/\bmemberNotice\b|\brecountMembers\b|\bcountSeqRef\b|\brecountsOutRef\b/.test(communitySrc)
    );
    if (!okCommunity) return;
    const liftCommunity = new Function(
      `${ts.transpile(
        `function __lifted(env) {\nconst { setMemberCount, countAtRef, pageClock, demo, setError, fetch, mint, joinRefusal, router, window } = env;\nlet busy = false;\nlet isMember = env.isMember;\nconst setBusy = (v) => { busy = v; };\nconst setIsMember = (v) => { isMember = v; };\n${setText}\n${roomCountText}\n${userModText}\n${lostText}\n${joinText}\n${toggleText}\nconst onRoomMeta = ${metaWire};\nconst onUserModerated = ${modWire};\nreturn { setMembers, roomCount, userModerated, membershipLost, join, toggleMembership, onRoomMeta, onUserModerated, busy: () => busy, isMember: () => isMember };\n}`,
        { target: ts.ScriptTarget.ES2020 }
      )}\nreturn __lifted;`
    )();
    type Answer = { ok: boolean; status: number; json: () => Promise<unknown> };
    function community(start: number, o: { isMember?: boolean } = {}) {
      let count = start;
      const clock = { now: 0 };
      const posts: { url: string; method: string; answer: (v: Answer) => void; fail: (e: unknown) => void }[] = [];
      const env = {
        setMemberCount: (next: number | ((m: number) => number)) => {
          count = typeof next === "function" ? next(count) : next;
        },
        countAtRef: { current: -Infinity },
        pageClock: () => clock.now,
        isMember: o.isMember ?? false,
        demo: false,
        setError: () => {},
        fetch: (url: string, init: { method: string }) =>
          new Promise<Answer>((answer, fail) => posts.push({ url, method: init?.method ?? "GET", answer, fail })),
        mint: "MINT1",
        joinRefusal: () => "refused",
        router: { refresh: () => {} },
        // Never the shared storage stub (H10 counts its writes).
        window: { localStorage: { setItem: () => {}, removeItem: () => {} } },
      };
      const api = liftCommunity(env) as {
        setMembers: (n: number | ((m: number) => number)) => void;
        roomCount: (m: { memberCount: number; askedAt: number }) => void;
        userModerated: (a: string, r: boolean, c?: number) => void;
        membershipLost: () => void;
        join: () => Promise<boolean>;
        toggleMembership: () => Promise<void>;
        onRoomMeta: (m: { memberCount: number; askedAt: number }) => void;
        onUserModerated: (a: string, t: Who, r: boolean, c?: number) => void;
        busy: () => boolean;
        isMember: () => boolean;
      };
      const reply = async (i: number, body: unknown, status = 200) => {
        posts[i].answer({ ok: status >= 200 && status < 300, status, json: async () => body });
        await turn();
      };
      return { api, posts, reply, env, clock, count: () => count };
    }
    const meta = (memberCount: number, askedAt: number) => ({ memberCount, askedAt });

    const nm = community(5, { isMember: false });
    nm.clock.now = 20;
    nm.api.onRoomMeta(meta(12, 10));
    check("H27 CommunityPage: a room page's count is taken as is — absolute — by a viewer who is NO member too", nm.count() === 12, String(nm.count()));
    nm.api.onRoomMeta(meta(-3, 11));
    check("H27 …never below 0", nm.count() === 0, String(nm.count()));
    const o1 = community(5);
    o1.api.roomCount(meta(7, 30));
    o1.api.roomCount(meta(6, 25));
    check("H27 …a page ASKED earlier that lands later never lands over a newer one", o1.count() === 7, String(o1.count()));
    o1.api.roomCount(meta(8, 30));
    check("H27 …nor one asked at the same moment (which came first is unknown: the shown count stays)", o1.count() === 7, String(o1.count()));
    o1.api.roomCount(meta(9, 31));
    check("H27 …a page asked later does", o1.count() === 9, String(o1.count()));

    const mod = community(12);
    mod.api.roomCount(meta(12, 10));
    mod.clock.now = 40;
    mod.api.onUserModerated("kick", BOB, true);
    mod.api.roomCount(meta(12, 35));
    check(
      "H27 the owner's own Kick answered by an older server (no count): one off at once — and a page asked BEFORE the answer (it may not count the Kick) never lands over it",
      mod.count() === 11,
      String(mod.count())
    );
    mod.api.roomCount(meta(13, 41));
    check("H27 …a page asked after it is the server's number, absolute (someone joined meanwhile)", mod.count() === 13, String(mod.count()));
    // MA-1: the owner's last page landed 12; Y joined (13), then the owner
    // kicked X (12). The answer carries the transaction's 12.
    const abs = community(12);
    abs.api.roomCount(meta(12, 10));
    abs.clock.now = 40;
    abs.api.onUserModerated("kick", BOB, true, 12);
    check(
      "H27 the owner's own Kick answered WITH its count: the header shows the server's 12 at once — never 11, the shown 12 minus one (a join since the owner's last poll is counted)",
      abs.count() === 12,
      String(abs.count())
    );
    abs.api.roomCount(meta(13, 35));
    check("H27 …stamped: a page asked BEFORE the answer (13: the join, not yet the Kick) never lands over it", abs.count() === 12, String(abs.count()));
    abs.api.roomCount(meta(12, 41));
    check("H27 …and the next page agrees", abs.count() === 12, String(abs.count()));
    const absBan = community(3);
    absBan.clock.now = 50;
    absBan.api.onUserModerated("ban", BOB, true, 7);
    absBan.api.onUserModerated("warn", BOB, false, 99);
    absBan.api.onUserModerated("ban", CAROL, false, 99);
    check(
      "H27 …a Ban's count lands the same way (3 → the server's 7); a Warn, or a Ban that removed nobody, moves nothing whatever it carries",
      absBan.count() === 7,
      String(absBan.count())
    );

    const lost = community(12, { isMember: true });
    lost.clock.now = 50;
    lost.api.membershipLost();
    lost.api.roomCount(meta(12, 45));
    check("H27 the viewer's own removal: one off, stamped — a page asked before it never puts them back", lost.count() === 11 && lost.api.isMember() === false, String(lost.count()));

    // join(): the real flow.
    const j = community(12);
    j.clock.now = 60;
    const joining = j.api.join();
    check("H27 join(): the POST goes out, the join is out (busy)", j.posts.length === 1 && j.posts[0].method === "POST" && j.api.busy() === true);
    j.api.roomCount(meta(11, 61)); // asked and answered while the join is out
    check("H27 …a page that lands while the join is out never lands (the answer is the server's word on it)", j.count() === 12, String(j.count()));
    j.clock.now = 66;
    await j.reply(0, { joined: true, memberCount: 13 });
    await joining;
    check("H27 …the join's answer sets the server's count (absolute)", j.count() === 13 && j.api.busy() === false && j.api.isMember() === true, String(j.count()));
    j.api.roomCount(meta(12, 63)); // asked while the join was out, landing after its answer
    check("H27 …a page asked before the answer never lands over it, even landing after (no flicker back to 12)", j.count() === 13, String(j.count()));
    j.api.roomCount(meta(14, 67));
    check("H27 …a page asked after it does", j.count() === 14, String(j.count()));

    // toggleMembership(): the leave, optimistic, then the server's number.
    const lv = community(14, { isMember: true });
    lv.clock.now = 70;
    const leaving = lv.api.toggleMembership();
    check("H27 leave: optimistic one off at once, the DELETE out", lv.count() === 13 && lv.posts[0]?.method === "DELETE" && lv.api.busy() === true, String(lv.count()));
    lv.api.roomCount(meta(14, 71));
    check("H27 …a page that lands while it is out never undoes the optimistic move", lv.count() === 13, String(lv.count()));
    lv.clock.now = 75;
    await lv.reply(0, { joined: false, memberCount: 12 });
    await leaving;
    lv.api.roomCount(meta(14, 72));
    check("H27 …the answer's count is the word; a page asked before it never lands after", lv.count() === 12, String(lv.count()));
    const fail = community(14, { isMember: true });
    fail.clock.now = 80;
    const failing = fail.api.toggleMembership();
    fail.clock.now = 85;
    await fail.reply(0, {}, 500);
    await failing;
    fail.api.roomCount(meta(13, 82));
    check("H27 …a refused leave rolls back, stamped: a page asked while it was out never lands after", fail.count() === 14 && fail.api.isMember() === true, String(fail.count()));
    fail.api.roomCount(meta(15, 86));
    check("H27 …the next page does", fail.count() === 15, String(fail.count()));

    // ── the room and CommunityPage together, through CommunityPage's own wiring ──
    function wired(
      start: number,
      o: { isMember?: boolean; patch?: (r: ReturnType<typeof room>, c: ReturnType<typeof community>) => Promise<Mod> } = {}
    ) {
      const c = community(start, o);
      const hosts: Hosts = {
        meta: (m) => c.api.onRoomMeta(m),
        moderated: (a, t, removed, count) => c.api.onUserModerated(a, t, removed, count),
        removal: () => c.api.membershipLost(),
      };
      const patch = o.patch;
      const r: ReturnType<typeof room> = room({ patch: patch ? () => patch(r, c) : undefined, hosts });
      return { c, r };
    }
    // MC-1: a member who joined after the investor's page loaded is kicked.
    const inv = wired(12);
    inv.c.clock.now = 101;
    await inv.r.settleOn(pg(12, 100, srv("r1", "gm", at(1), { handle: "alice" })));
    inv.c.clock.now = 107;
    inv.r.merge(pg(16, 106), VIEWER, true); // four joined since: the server says 16
    check("H27 together (MC-1): joins after the page loaded reach a viewer on the next poll — the server's 16", inv.c.count() === 16, String(inv.c.count()));
    inv.c.clock.now = 113;
    inv.r.merge(pg(12, 112, note("s1", "kick", at(10), BOB), note("s2", "kick", at(11), CAROL), note("s3", "ban", at(12), DAVE), note("s4", "kick", at(13), ERIN)), VIEWER, true);
    check("H27 …all four kicked / banned: the header is the server's 12 — never 16 minus four notices, never below the server", inv.c.count() === 12, String(inv.c.count()));
    // MC-2: a page whose count was read BEFORE the Kick its rows carry.
    const race = wired(12);
    await race.r.settleOn(pg(12, 100));
    race.c.clock.now = 107;
    race.r.merge(pg(12, 106, note("k1", "kick", at(10), BOB)), VIEWER, true);
    check("H27 together (MC-2): a page carrying a Kick its count does not show yet moves nothing on the notice's word", race.c.count() === 12, String(race.c.count()));
    race.c.clock.now = 113;
    race.r.merge(pg(11, 112), VIEWER, true);
    check("H27 …the next poll's count shows it — counted once, never twice", race.c.count() === 11, String(race.c.count()));
    // MC-4: a non-member watching a Ban.
    const watcher = wired(20, { isMember: false });
    await watcher.r.settleOn(pg(20, 100));
    watcher.c.clock.now = 107;
    watcher.r.merge(pg(19, 106, note("b1", "ban", at(10), BOB)), VIEWER, true);
    check("H27 together (MC-4): a NON-member watching a Ban sees the server's count follow it on the same poll", watcher.c.count() === 19, String(watcher.c.count()));
    // The viewer's own removal on a live page whose count already left them out.
    const me = wired(12, { isMember: true });
    await me.r.settleOn(pg(12, 100));
    me.c.clock.now = 107;
    me.r.merge(pg(11, 106, note("km", "kick", at(10), ME)), VIEWER, true);
    check(
      "H27 together: the viewer kicked, on a page whose count already left them out — 11, never 10 (the removal is stamped first; the page's count, asked before it, is not taken over it)",
      me.c.count() === 11 && me.c.api.isMember() === false,
      String(me.c.count())
    );
    me.c.clock.now = 113;
    me.r.merge(pg(11, 112), VIEWER, true);
    check("H27 …and the next poll agrees", me.c.count() === 11, String(me.c.count()));
    // The moderator: a poll that lands while the PATCH is out already counts the Kick.
    const owner = wired(12, {
      patch: async (r, c) => {
        c.clock.now = 151;
        r.merge(pg(11, 150, ownKick), VIEWER, true); // asked and answered while the PATCH is out
        c.clock.now = 160;
        return ok(ownKick, true);
      },
    });
    await owner.r.settleOn(pg(12, 100, spam));
    await owner.r.moderateOnServer(spamVm, "kick");
    check(
      "H27 together: the owner's Kick — a poll that came while the PATCH was out (already 11) is not told, so the answer's one off lands on 12: 11, never 10",
      owner.c.count() === 11,
      `${owner.c.count()} / ${said2(owner.r)}`
    );
    owner.r.merge(pg(11, 155), VIEWER, true); // asked while it was out, landing after
    owner.c.clock.now = 166;
    owner.r.merge(pg(11, 165), VIEWER, true);
    check("H27 …a page asked before the answer never lands after it; the next one is the server's number", owner.c.count() === 11, String(owner.c.count()));
    // MA-1, together: the owner's last page landed 12; between it and the
    // Kick, Y joined (13); the Kick leaves 12. A poll asked after the join
    // and before the Kick comes while the PATCH is out — and the answer
    // carries the transaction's 12.
    const raid = wired(12, {
      patch: async (r, c) => {
        c.clock.now = 151;
        r.merge(pg(13, 150), VIEWER, true); // the join, not yet the Kick: not told while the PATCH is out
        c.clock.now = 160;
        return ok(ownKick, true, 12);
      },
    });
    await raid.r.settleOn(pg(12, 100, spam));
    await raid.r.moderateOnServer(spamVm, "kick");
    check(
      "H27 together (MA-1): someone joined between the owner's last poll and the Kick — the owner's header is the answer's 12, the server's number, never 11",
      raid.c.count() === 12 && said2(raid.r).includes("host:kick:bob:true:count=12"),
      `${raid.c.count()} / ${said2(raid.r)}`
    );
    raid.r.merge(pg(13, 155), VIEWER, true); // asked while it was out, landing after
    check("H27 …a page asked before the answer (13) never lands after it", raid.c.count() === 12, String(raid.c.count()));
    raid.c.clock.now = 166;
    raid.r.merge(pg(12, 165), VIEWER, true);
    check("H27 …and the next poll agrees with every other viewer's: 12", raid.c.count() === 12, String(raid.c.count()));
    // A join answered while the room polls.
    const jw = wired(12);
    await jw.r.settleOn(pg(12, 100));
    jw.c.clock.now = 104;
    const jwJoin = jw.c.api.join();
    jw.r.merge(pg(12, 103), VIEWER, true); // asked before the join, landing while it is out
    jw.c.clock.now = 108;
    await jw.c.reply(0, { joined: true, memberCount: 13 });
    await jwJoin;
    jw.r.merge(pg(12, 106), VIEWER, true); // asked while it was out, landing after its answer
    check("H27 together: a join answered between polls — 13, and the polls asked around it never pull it back to 12", jw.c.count() === 13, String(jw.c.count()));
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
