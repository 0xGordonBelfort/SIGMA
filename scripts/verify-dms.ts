// verify-dms — direct messages: group add-member flow (beta item 1) and the
// per-message menu (beta item 2).
//
// ── WHAT THIS IS ──
// Founder 2026-10-23, beta pass. Item 1: "Group chat creation works but
// adding members after creation is broken" — there was no add path at all
// (no route, no header control), so people made a second group instead.
// Item 2: DMs get the Telegram-style ⋯ menu (reply, pin, delete, emoji
// reactions) the backend chats already have.
//
// ── WHAT THIS GATE PINS ──
//   §A  executed: the add-member rules (src/lib/messages/groupAdd.ts) —
//       1:1 never grows, the viewer must be inside, dedupe/self/existing
//       dropped, the 20 cap, block pairs cover every existing member in
//       both directions
//   §B  the participants route uses those rules, the create limiter, the
//       block query over blockPairs, a createMany with skipDuplicates, and
//       signals (never content) on dm:{id} and inbox:{uid}
//   §C  the thread: a live roster (members state), the add-people control,
//       the members_changed tick re-reads the roster over the authed GET,
//       and the `others` default is a stable reference
//   §D  the picker is shared: NewMessageModal and GroupMembersModal both
//       read usePeoplePicker; no second copy of the suggestion fetch
//   §E  (item 2) the DM message menu — filled in by item 2
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:dms

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import { blockPairs, GROUP_MAX_PARTICIPANTS, planGroupAdd } from "../src/lib/messages/groupAdd";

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
const has = (s: string, re: RegExp | string) =>
  typeof re === "string" ? s.includes(re) : re.test(s);

// ─────────────────────────────────────────────────────────────────────────
section("§A  Executed: the add-member rules");
{
  const group = { viewerId: "me", memberIds: ["me", "a", "b"], isGroup: true };
  const r1 = planGroupAdd({ ...group, requestedIds: ["c", "d"] });
  check("a participant adds two new people → exactly those two", r1.ok && r1.add.join(",") === "c,d", JSON.stringify(r1));
  const r2 = planGroupAdd({ ...group, requestedIds: ["c", "c", "me", "a"] });
  check("duplicates, the viewer and existing members are dropped", r2.ok && r2.add.join(",") === "c", JSON.stringify(r2));
  const r3 = planGroupAdd({ ...group, requestedIds: ["a", "me"] });
  check("only people already inside → NO_NEW_MEMBERS 400", !r3.ok && r3.error === "NO_NEW_MEMBERS" && r3.status === 400, JSON.stringify(r3));
  const r4 = planGroupAdd({ viewerId: "me", memberIds: ["me", "a"], isGroup: false, requestedIds: ["c"] });
  check("a 1:1 never grows in place → NOT_A_GROUP 400", !r4.ok && r4.error === "NOT_A_GROUP" && r4.status === 400, JSON.stringify(r4));
  const r5 = planGroupAdd({ viewerId: "stranger", memberIds: ["me", "a", "b"], isGroup: true, requestedIds: ["c"] });
  check("a non-participant is refused → FORBIDDEN 403 (before the group check)", !r5.ok && r5.error === "FORBIDDEN" && r5.status === 403, JSON.stringify(r5));
  const r6 = planGroupAdd({ viewerId: "x", memberIds: ["x", "a"], isGroup: false, requestedIds: ["c"] });
  check("…and FORBIDDEN wins over NOT_A_GROUP only when the viewer is outside", !r6.ok && r6.error === "NOT_A_GROUP", JSON.stringify(r6));
  const full = Array.from({ length: GROUP_MAX_PARTICIPANTS - 1 }, (_, i) => `u${i}`);
  const r7 = planGroupAdd({ viewerId: "u0", memberIds: full, isGroup: true, requestedIds: ["n1"] });
  const r8 = planGroupAdd({ viewerId: "u0", memberIds: full, isGroup: true, requestedIds: ["n1", "n2"] });
  check(
    `the cap is ${GROUP_MAX_PARTICIPANTS} people total: 19 + 1 fits, 19 + 2 → GROUP_FULL carrying max`,
    r7.ok && !r8.ok && r8.error === "GROUP_FULL" && r8.max === GROUP_MAX_PARTICIPANTS,
    JSON.stringify({ r7, r8 })
  );
  check("GROUP_MAX_PARTICIPANTS matches the create route's userIds max", GROUP_MAX_PARTICIPANTS === 20 && /userIds: z\.array\(z\.string\(\)\.min\(1\)\)\.max\(20\)/.test(read("src/app/api/conversations/route.ts")));
  const pairs = blockPairs(["me", "a"], ["c", "d"]);
  const key = (p: { blockerId: string; blockedId: string }) => `${p.blockerId}>${p.blockedId}`;
  const want = ["me>c", "c>me", "a>c", "c>a", "me>d", "d>me", "a>d", "d>a"];
  check(
    "blockPairs covers every (existing, new) pair in both directions, nothing else",
    pairs.length === 8 && want.every((w) => pairs.some((p) => key(p) === w)),
    pairs.map(key).join(" ")
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  The participants route");
{
  const r = read("src/app/api/conversations/[id]/participants/route.ts");
  check("route exists and exports POST only", r.length > 0 && /export async function POST\(/.test(r) && !/export (async )?function (GET|PATCH|PUT|DELETE)\(/.test(r) && !/export const GROUP_MAX/.test(r));
  check("auth first: requireUser → 401", /requireUser\(\)[\s\S]*?status: 401/.test(r));
  check("the create limiter guards it (an add fills a thread like a create does)", /rateLimit\(`convo:create:\$\{user\.id\}`, SOCIAL_LIMITS\.convoCreate\)/.test(r));
  check("the body is parsed by zod → INVALID_BODY 400", /AddSchema\.parse\(await req\.json\(\)\)/.test(r) && /INVALID_BODY/.test(r));
  check("the rules come from planGroupAdd (one definition, executed in §A)", /planGroupAdd\(\{[\s\S]*?viewerId: user\.id,[\s\S]*?isGroup: conv\.isGroup,[\s\S]*?requestedIds: data\.userIds/.test(r));
  check("every added user must exist → USER_NOT_FOUND 404", /targets\.length !== newIds\.length[\s\S]*?USER_NOT_FOUND[\s\S]*?status: 404/.test(r));
  check("blocks are checked over blockPairs(memberIds, newIds) → BLOCKED 403", /OR: blockPairs\(memberIds, newIds\)/.test(r) && /BLOCKED[\s\S]*?status: 403/.test(r));
  check("the write is a createMany with skipDuplicates plus an updatedAt bump, in one transaction", /\$transaction\(\[[\s\S]*?createMany\(\{[\s\S]*?skipDuplicates: true[\s\S]*?conversation\.update\([\s\S]*?updatedAt: new Date\(\)/.test(r));
  check("dm:{id} carries a members_changed SIGNAL (no names, no ids on the wire)", /channel\(`dm:\$\{id\}`\)[\s\S]*?type: "members_changed"/.test(r) && !/payload: \{[^}]*(username|others|added)/.test(r));
  check("every participant's inbox:{uid} ticks", /channel\(`inbox:\$\{r\.userId\}`\)/.test(r));
  check("the response carries the fresh roster with badges (the thread page's shape)", /getBadgesForUsers\(roster\.map/.test(r) && /NextResponse\.json\(\{ added, others \}\)/.test(r));
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The thread");
{
  const t = read("src/components/messages/ConversationThread.tsx");
  check("`others` defaults to a stable reference (a fresh [] per render would loop the sync effect)", /const NO_OTHERS: Other\[\] = \[\];/.test(t) && /others = NO_OTHERS,/.test(t));
  check("a live roster: members state seeded from `others` and re-synced when it changes", /useState<Other\[\]>\(others\)/.test(t) && /useEffect\(\(\) => setMembers\(others\), \[others\]\)/.test(t));
  check("the group header renders from `members`, never the stale prop", /members\.map\(\(o\) => o\.displayName \?\? o\.username\)\.join/.test(t) && /\{members\.length \+ 1\} members/.test(t) && !/\{others\.length \+ 1\} members/.test(t));
  check("an Add people control opens GroupMembersModal (hidden on fixture threads)", /data-testid="dm-group-add-people"/.test(t) && /\{!isDemoThread && \(\s*<button[\s\S]*?aria-label="Add people"/.test(t) && /<GroupMembersModal[\s\S]*?onAdded=\{\(next\) => setMembers\(next\)\}/.test(t));
  check("the members_changed tick re-reads the roster over the authed GET, and returns before the message path", /sig\?\.type === "members_changed"[\s\S]*?fetch\(`\/api\/conversations\/\$\{conversationId\}`[\s\S]*?setMembers\(d\.conversation\.others\)[\s\S]*?return;[\s\S]*?sig\?\.type !== "new_message"/.test(t));
  check("the add control sits beside the identity block, not under the Max launcher (no ml-auto)", !/ml-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-green-400\/50/.test(t));
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  One people picker");
{
  const hook = read("src/components/messages/usePeoplePicker.ts");
  const nm = read("src/components/messages/NewMessageModal.tsx");
  const gm = read("src/components/messages/GroupMembersModal.tsx");
  check("usePeoplePicker owns the Suggested fetch and the debounced search", /export function usePeopleSuggestions\(/.test(hook) && /export function usePeopleSearch\(q: string\)/.test(hook) && /\/api\/users\/search\?q=/.test(hook));
  check("NewMessageModal reads the hook and keeps no copy of either fetch", /usePeopleSuggestions\(\)/.test(nm) && /usePeopleSearch\(q\)/.test(nm) && !/\/api\/users\/search/.test(nm) && !/following\?limit=30/.test(nm));
  check("GroupMembersModal reads the same hook, filters people already inside, posts to the participants route", /usePeopleSuggestions\(\)/.test(gm) && /usePeopleSearch\(q\)/.test(gm) && /filter\(\(u\) => !memberIds\.has\(u\.id\)\)/.test(gm) && /\/api\/conversations\/\$\{conversationId\}\/participants/.test(gm));
  check("the modal's refusal copy mirrors every route branch", ["BLOCKED", "GROUP_FULL", "NOT_A_GROUP", "NO_NEW_MEMBERS", "429", "404", "401"].every((c) => has(gm, c)));
  check("no filler people list anywhere in the picker (honest empty state)", !/mock-\d|sigma_og|FILLER/.test(hook + gm + nm));
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
