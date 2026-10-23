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
//   §E  (item 2) executed: the wire shape — a deleted row is blanked on
//       the way out, reactions summarise per emoji with `mine` and no
//       userIds, a reply quote degrades to "unavailable", and the DM
//       permissions (pin/unpin for every participant, delete for the
//       sender, a deleted message is inert)
//   §F  (item 2) the routes: GET/POST/PATCH on the thread, the single
//       message GET, the reaction toggle — participant-gated, zod-parsed,
//       signals only on dm:{id}; the schema + the SQL file agree
//   §G  (item 2) the thread draws the room chat's grammar through the
//       shared primitives (class strings byte-identical to ChatRoom's),
//       handles message_updated ticks, and the composer carries the reply
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. A deliberate change to any pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:dms

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import { blockPairs, planGroupAdd } from "../src/lib/messages/groupAdd";
import {
  DM_REACTION_EMOJIS,
  dmActionAllowed,
  shapeDirectMessage,
  shapeReplyQuote,
  summarizeReactions,
  type DmParentLike,
} from "../src/lib/messages/shapeDm";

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
  const big = Array.from({ length: 2500 }, (_, i) => `u${i}`);
  const r7 = planGroupAdd({ viewerId: "u0", memberIds: big, isGroup: true, requestedIds: ["n1", "n2"] });
  check(
    "NO size cap (founder correction 2026-10-23): a 2,500-member group still takes two more",
    r7.ok && r7.add.join(",") === "n1,n2",
    JSON.stringify(r7)
  );
  const lib = read("src/lib/messages/groupAdd.ts");
  check("no GROUP_FULL branch and no GROUP_MAX_PARTICIPANTS anywhere in the add path", !/GROUP_FULL|GROUP_MAX_PARTICIPANTS/.test(lib) && !/GROUP_FULL|GROUP_MAX_PARTICIPANTS/.test(read("src/app/api/conversations/[id]/participants/route.ts")) && !/GROUP_FULL/.test(read("src/components/messages/GroupMembersModal.tsx")));
  check("the route bounds the REQUEST (one batch of ids), never the group", /const ADD_BATCH_MAX = 200;/.test(read("src/app/api/conversations/[id]/participants/route.ts")) && /\.min\(1\)\.max\(ADD_BATCH_MAX\)/.test(read("src/app/api/conversations/[id]/participants/route.ts")));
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
  check("the members_changed tick re-reads the roster over the authed GET, and returns before the message path", /sig\?\.type === "members_changed"[\s\S]*?fetch\(`\/api\/conversations\/\$\{conversationId\}\?peek=1`[\s\S]*?setMembers\(d\.conversation\.others\)[\s\S]*?return;[\s\S]*?sig\?\.type !== "new_message"/.test(t));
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
  check("the modal's refusal copy mirrors every route branch", ["BLOCKED", "NOT_A_GROUP", "NO_NEW_MEMBERS", "429", "404", "401"].every((c) => has(gm, c)));
  check("no filler people list anywhere in the picker (honest empty state)", !/mock-\d|sigma_og|FILLER/.test(hook + gm + nm));
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  Executed: the DM wire shape and permissions");
{
  const sender = { id: "u_a", username: "alice", displayName: "Alice", avatarUrl: null };
  const base = { id: "m1", body: "hello there", attachment: null, createdAt: new Date("2026-10-23T12:00:00Z"), sender, replyToId: null, pinnedAt: null, deletedAt: null };
  const live = shapeDirectMessage({ ...base, reactions: [{ userId: "u_a", emoji: "❤️" }, { userId: "u_b", emoji: "❤️" }, { userId: "u_b", emoji: "🔥" }] }, "u_b");
  check("a live message keeps its body, carries deleted:false and ISO timestamps", live.body === "hello there" && live.deleted === false && live.createdAt === "2026-10-23T12:00:00.000Z" && live.pinnedAt === null, JSON.stringify(live));
  check("reactions summarise per emoji: count, `mine` for the viewer, most-used first, and no userIds on the wire",
    live.reactions.length === 2 && live.reactions[0].emoji === "❤️" && live.reactions[0].count === 2 && live.reactions[0].mine === true && live.reactions[1].emoji === "🔥" && live.reactions[1].mine === true && !JSON.stringify(live.reactions).includes("u_a"),
    JSON.stringify(live.reactions));
  const del = shapeDirectMessage({ ...base, deletedAt: new Date(), attachment: { type: "pnl_card" }, reactions: [{ userId: "u_a", emoji: "❤️" }] }, "u_a");
  check("a deleted row goes out blanked: body '', attachment null, deleted:true, no reactions", del.body === "" && del.attachment === null && del.deleted === true && del.reactions.length === 0, JSON.stringify(del));
  const parent: DmParentLike = { id: "p1", body: "x".repeat(200), attachment: null, deletedAt: null, sender: { id: "u_b", username: "bob", displayName: null } };
  const q = shapeReplyQuote("p1", parent);
  check("a reply quote carries the parent's name (handle when no display name) and a trimmed preview", !!q && !q.unavailable && q.displayName === "bob" && q.text.length <= 80 && q.text.endsWith("…"), JSON.stringify(q));
  const gone = shapeReplyQuote("p9", null);
  const deletedParent = shapeReplyQuote("p1", { ...parent, deletedAt: new Date() });
  check("a missing or deleted parent degrades to 'Message unavailable' (replyToId is not an FK)", !!gone && gone.unavailable && gone.text === "Message unavailable" && !!deletedParent && deletedParent.unavailable, JSON.stringify({ gone, deletedParent }));
  check("no reply → no quote", shapeReplyQuote(null, parent) === null);
  const shaped = shapeDirectMessage({ ...base, replyToId: "p1" }, "u_a", new Map([["p1", parent]]));
  check("shapeDirectMessage resolves the quote from the parents map", shaped.replyTo?.id === "p1" && shaped.replyToId === "p1");
  check("summarizeReactions on nothing → []", summarizeReactions(undefined, "u").length === 0 && summarizeReactions([], "u").length === 0);
  check("the picker list is the feed's reactions plus the diamond", DM_REACTION_EMOJIS.includes("❤️") && DM_REACTION_EMOJIS[DM_REACTION_EMOJIS.length - 1] === "💎" && DM_REACTION_EMOJIS.length === 12, DM_REACTION_EMOJIS.join(""));
  const ok = (a: "pin" | "unpin" | "delete", v: string, s2: string, d = false) => dmActionAllowed({ action: a, viewerId: v, senderId: s2, deleted: d });
  check("pin and unpin belong to every participant", ok("pin", "u_b", "u_a").ok && ok("unpin", "u_b", "u_a").ok);
  const notSender = ok("delete", "u_b", "u_a");
  check("delete is the sender's alone → NOT_SENDER 403", ok("delete", "u_a", "u_a").ok && !notSender.ok && notSender.error === "NOT_SENDER" && notSender.status === 403);
  const inert = ok("pin", "u_a", "u_a", true);
  check("a deleted message is inert → DELETED 409, whatever the action", !inert.ok && inert.error === "DELETED" && inert.status === 409 && !ok("delete", "u_a", "u_a", true).ok);
}

// ─────────────────────────────────────────────────────────────────────────
section("§F  The routes, the schema and the SQL");
{
  const r = read("src/app/api/conversations/[id]/messages/route.ts");
  check("GET includes reactions and shapes every row through shapeDirectMessage with the page's parents", /reactions: \{ select: \{ userId: true, emoji: true \} \}/.test(r) && /loadParents\(\s*id,/.test(r) && /messages\.reverse\(\)\.map\(\(m\) => shapeDirectMessage\(m, user\.id, parents\)\)/.test(r));
  check("…and the old inline shape is gone (no parseDMAttachment in the route)", !/parseDMAttachment/.test(r));
  check("POST accepts replyToId, pins the parent to THIS thread and refuses a missing/deleted one → 404", /replyToId: z\.string\(\)\.min\(1\)\.max\(64\)\.optional\(\)/.test(r) && /REPLY_TARGET_NOT_FOUND/.test(r) && /replyToId: parsed\.replyToId \?\? null/.test(r));
  check("loadParents never crosses a thread (where pins conversationId)", /where: \{ conversationId, id: \{ in: want \} \}/.test(r));
  check("PATCH: pin | unpin | delete, participant-gated, dm-limited, judged by dmActionAllowed", /export async function PATCH\(/.test(r) && /z\.enum\(\["pin", "unpin", "delete"\]\)/.test(r) && /rateLimit\(`dm:\$\{user\.id\}`, SOCIAL_LIMITS\.dm\)/.test(r) && /dmActionAllowed\(\{/.test(r) && /assertParticipant\(id, user\.id\)/.test(r));
  check("delete sets deletedAt AND clears the pin; the body is never rewritten", /\{ deletedAt: now, pinnedAt: null \}/.test(r) && !/body: ""/.test(r));
  check("PATCH ticks dm:{id} with message_updated + the id only", /tickThread\(id, \{ type: "message_updated", messageId: row\.id \}\)/.test(r) && !/payload: \{[^}]*body/.test(r));
  const one = read("src/app/api/conversations/[id]/messages/[messageId]/route.ts");
  check("the single-message GET is participant-gated and thread-pinned", /conversationId_userId: \{ conversationId: id, userId: user\.id \}/.test(one) && /where: \{ id: messageId, conversationId: id \}/.test(one) && /shapeDirectMessage\(row, user\.id, parents\)/.test(one));
  const rx = read("src/app/api/conversations/[id]/messages/[messageId]/reactions/route.ts");
  check("the reaction toggle: allowlisted emoji, participant-gated, like-limited, deleted → 409, one row per (message,user,emoji)", /DM_REACTION_EMOJIS\.includes\(e\)/.test(rx) && /SOCIAL_LIMITS\.like/.test(rx) && /DELETED[\s\S]*?status: 409/.test(rx) && /messageId_userId_emoji/.test(rx) && /directMessageReaction\s*\.deleteMany\(/.test(rx) && /directMessageReaction\.create\(/.test(rx));
  check("…tolerates a double tap (a P2002 on the create is the reaction existing) and answers `mine` from the rows after the write", /err\.code === "P2002"/.test(rx) && /const mine = rows\.some\(\(r\) => r\.userId === user\.id && r\.emoji === data\.emoji\)/.test(rx) && /\{ reactions, mine \}/.test(rx));
  check("a block refuses a reaction and a pin like a send (one shared check); deleting your own stays allowed", /dmBlockedAgainstOthers\(id, user\.id\)/.test(rx) && (r.match(/dmBlockedAgainstOthers\(id, user\.id\)/g) ?? []).length === 2 && /action !== "delete" && \(await dmBlockedAgainstOthers/.test(r));
  const conv = read("src/app/api/conversations/[id]/route.ts");
  check("GET /api/conversations/[id]?peek=1 reads the roster without marking the thread read or clearing bells", /searchParams\.get\("peek"\) === "1"/.test(conv) && /if \(!peek\) await Promise\.all\(\[/.test(conv));
  check("…and ticks dm:{id} with the id only", /type: "message_updated", messageId: row\.id/.test(rx) && !/emoji[^}]*payload|payload[^}]*emoji/.test(rx.slice(rx.indexOf("channel("))));
  const schema = readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8");
  const dm = schema.slice(schema.indexOf("model DirectMessage {"), schema.indexOf("model DirectMessageReaction {"));
  check("schema: DirectMessage carries replyToId / pinnedAt / deletedAt (nullable), reactions, and the pinned index", /replyToId\s+String\?/.test(dm) && /pinnedAt\s+DateTime\?/.test(dm) && /deletedAt\s+DateTime\?/.test(dm) && /reactions\s+DirectMessageReaction\[\]/.test(dm) && /@@index\(\[conversationId, pinnedAt\]\)/.test(dm));
  const rxm = schema.slice(schema.indexOf("model DirectMessageReaction {"));
  check("schema: DirectMessageReaction is unique per (message, user, emoji) and cascades with the message and the user", /@@unique\(\[messageId, userId, emoji\]\)/.test(rxm) && (rxm.match(/onDelete: Cascade/g) ?? []).length >= 2);
  const sql = readFileSync(join(ROOT, "prisma/sql/2026-10-23-dm-message-menu.sql"), "utf8");
  check("the SQL file is additive and idempotent: IF NOT EXISTS throughout, guarded FKs, no DROP/TRUNCATE/DELETE/UPDATE",
    /ADD COLUMN IF NOT EXISTS "replyToId" TEXT/.test(sql) && /ADD COLUMN IF NOT EXISTS "pinnedAt"\s+TIMESTAMP\(3\)/.test(sql) && /ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP\(3\)/.test(sql) &&
    /CREATE TABLE IF NOT EXISTS "DirectMessageReaction"/.test(sql) && /CREATE UNIQUE INDEX IF NOT EXISTS "DirectMessageReaction_messageId_userId_emoji_key"/.test(sql) &&
    /CREATE INDEX IF NOT EXISTS "DirectMessage_conversationId_pinnedAt_idx"/.test(sql) && /pg_constraint WHERE conname = 'DirectMessageReaction_messageId_fkey'/.test(sql) &&
    !/\b(DROP|TRUNCATE|DELETE FROM|UPDATE )\b/.test(sql.replace(/--.*$/gm, "").replace(/ON DELETE CASCADE/g, "").replace(/ON UPDATE CASCADE/g, "")));
  check("the SQL names its FKs/indexes the way Prisma does (migrate diff stays clean after application)", /"DirectMessageReaction_userId_fkey"/.test(sql) && /"DirectMessageReaction_messageId_idx"/.test(sql) && /"DirectMessageReaction_pkey"/.test(sql));
  const admin = read("src/app/(app)/admin/page.tsx") + read("src/app/api/admin/users/search/route.ts");
  check("every other DirectMessage read selects explicit columns (survives until the SQL is applied)", /directMessage\.findMany\(\{\s*where:[\s\S]*?select: \{ senderId: true \}/.test(admin) && /directMessage\.groupBy\(/.test(admin));
}

// ─────────────────────────────────────────────────────────────────────────
section("§G  The thread draws the room chat's grammar");
{
  const prim = read("src/components/chat/MessagePrimitives.tsx");
  const room = read("src/components/chat/ChatRoom.tsx");
  const constant = (src: string, name: string) => {
    const m = src.match(new RegExp(`const ${name} =\\s*\n?\\s*"([^"]+)";`));
    return m?.[1] ?? null;
  };
  check("MENU_PANEL_CLASS is byte-identical to ChatRoom's", !!constant(prim, "MENU_PANEL_CLASS") && constant(prim, "MENU_PANEL_CLASS") === constant(room, "MENU_PANEL_CLASS"), `${constant(prim, "MENU_PANEL_CLASS")}\n      vs ${constant(room, "MENU_PANEL_CLASS")}`);
  check("MENU_ITEM_CLASS is byte-identical to ChatRoom's", !!constant(prim, "MENU_ITEM_CLASS") && constant(prim, "MENU_ITEM_CLASS") === constant(room, "MENU_ITEM_CLASS"));
  const inRoom = (cls: string | null) => !!cls && room.includes(cls);
  check("the emoji grid, the emoji button, the reaction chip and the reply quote classes all appear verbatim in ChatRoom", inRoom(constant(prim, "REACTION_GRID_CLASS")) && inRoom(constant(prim, "REACTION_EMOJI_BUTTON_CLASS")) && inRoom(constant(prim, "REACTION_CHIP_CLASS")) && inRoom(constant(prim, "REPLY_QUOTE_CLASS")));
  check("the drop measurement reads the nearest [data-chat-scroll], ChatRoom's rule", /closest\("\[data-chat-scroll\]"\)/.test(prim) && /sr\.right - er\.left < 208/.test(prim));
  const t = read("src/components/messages/ConversationThread.tsx");
  check("the thread imports the primitives and gives its scroller data-chat-scroll", /from "@\/components\/chat\/MessagePrimitives"/.test(t) && /ref=\{scrollRef\}\s*data-chat-scroll/.test(t));
  check("the row: ⋯ opens Reply / React / Pin|Unpin, Delete only for the sender's own, armed then confirmed", /data-testid="dm-message-actions"/.test(t) && /onClick=\{\(\) => onReply\(m\)\}/.test(t) && /onMenu\("emoji"\)/.test(t) && /\{m\.pinnedAt \? "Unpin" : "Pin"\}/.test(t) && /\{fromMe && \(\s*<button[\s\S]*?deleteArmed \? onDelete\(m\) : onArmDelete\(\)/.test(t));
  check("a deleted message renders a muted 'Message deleted' placeholder, never its text", /data-testid=\{m\.deleted \? "dm-deleted" : undefined\}/.test(t) && /\{m\.deleted \? "Message deleted" : "Unsupported attachment"\}/.test(t));
  check("reactions are optimistic and roll back on refusal; every refusal has user-facing copy", /const before = m\.reactions \?\? \[\];/.test(t) && /reactions: before \}/.test(t) && /actionFailureMessage\(res\.status, data\?\.error\)/.test(t) && ["NOT_SENDER", "429", "409", "404", "401"].every((c) => t.includes(c)));
  check("message_updated ticks re-read that one message over the authed GET and replace it by id; a deleted parent turns its replies' quotes unavailable", /sig\?\.type === "message_updated"[\s\S]*?\/messages\/\$\{mid\}`[\s\S]*?if \(x\.id === next\.id\) return next;/.test(t) && /next\.deleted && x\.replyTo && x\.replyTo\.id === next\.id/.test(t));
  check("members_changed re-reads the roster with ?peek=1 (never marks the thread read from a background tab)", /sig\?\.type === "members_changed"[\s\S]*?\/api\/conversations\/\$\{conversationId\}\?peek=1`/.test(t));
  check("a reply whose parent was deleted mid-compose drops the chip instead of restoring it", /code === "REPLY_TARGET_NOT_FOUND"/.test(t) && /setReplyTarget\(null\);\s*rollback\([^;]*, false\);/.test(t));
  check("the composer carries the reply (chip + replyToId on POST), restored on a refused send", /data-testid="dm-reply-chip"/.test(t) && /\.\.\.\(reply \? \{ replyToId: reply\.id \} : \{\}\)/.test(t) && /if \(reply && restoreReply\) setReplyTarget\(\(r\) => r \?\? reply\);/.test(t));
  check("the pinned bar: newest pin first, jump + cycle, unpin from the bar", /data-testid="dm-pinned-bar"/.test(t) && /localeCompare\(a\.pinnedAt \?\? ""\)/.test(t) && /patchMessage\(currentPin, "unpin"\)/.test(t) && /setPinIdx\(\(i\) => \(i \+ 1\) % pins\.length\)/.test(t));
  check("fixture threads stay inert: interactive={!isDemoThread}, and every action returns early on a demo thread", /interactive=\{!isDemoThread\}/.test(t) && (t.match(/if \(isDemoThread \|\| m\.pending/g) ?? []).length >= 2);
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
