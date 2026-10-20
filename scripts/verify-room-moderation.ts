// verify-room-moderation — room moderation is real, owner-only, and a ban
// cannot be dodged: the server side of Warn / Kick / Ban / Unban and of the
// chat send's clientId.
//
// ── WHAT THIS IS ──
// Warn, Kick and Ban in a room used to be local theatre: a line added to the
// moderator's own localStorage, a handle pushed into a device-local banned[]
// list, and the server kept serving the "banned" user and accepting their
// posts. Founder rule: no action shows success unless it actually happened.
// The server now owns all of it (RoomBan, the RoomMessage notice columns,
// the moderation PATCH, the bans list, the join refusal).
//
// ── WHAT THIS GATE PINS ──
//   §A  executed: the room-key grammar and the CANONICAL ban scope — sq-<id>
//       and s-<id> are one frat, so a ban cannot be dodged through the alias
//   §B  executed: the target guards (notice / self / owner / kick in an open
//       collection room)
//   §C  executed: the notice text every viewer sees
//   §D  executed: the send's clientId grammar and the PATCH body grammar
//       (the pin / unpin / delete codes unchanged)
//   §E  executed: the frat roster rules a Kick / Ban answers to (MIN_MEMBERS,
//       payouts 3-verified, never the FOUNDER row)
//   §F  executed against a stubbed prisma: the ban reads (owner exempt,
//       liftedAt null only, fail OPEN with console.error) and the shared
//       membership removal (the -1 only on a real removal)
//   §G  static: the route shapes — the ban check's place in resolveAccess
//       relative to the expressions verify-community-gate §6a pins, BANNED on
//       GET / POST / join, the GET's author filter, the POST's idempotency,
//       the PATCH's owner check, rate limit, guards, roster rules before any
//       write, ban BEFORE the removal, unban by liftedAt (never a delete), and
//       the owner-only bans list
//
// The route handlers cannot be executed here (requireUser reads the
// request's cookies), so §G pins their shapes: AST positions where order is
// the point, comment-stripped text otherwise, so a comment can never satisfy
// a check. A deliberate change to a pinned shape makes this gate fail by
// design and needs updating here on purpose.
//
//   npm run verify:room-moderation

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { stripComments } from "./lib/strip-comments.mjs";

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
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── AST helpers ──
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
function parse(rel: string): Node {
  return ts.createSourceFile(rel, raw(rel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}
function walkAst(n: Node, f: (n: Node) => void): void {
  f(n);
  ts.forEachChild(n, (c: Node) => walkAst(c, f));
}
function fnNamed(sf: Node, name: string): Node | undefined {
  let found: Node;
  walkAst(sf, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === name) found = n;
  });
  return found;
}
function ifs(root: Node, sf: Node): { node: Node; cond: string; then: string; start: number }[] {
  const out: { node: Node; cond: string; then: string; start: number }[] = [];
  walkAst(root, (n) => {
    if (ts.isIfStatement(n)) {
      out.push({
        node: n,
        cond: n.expression.getText(sf),
        then: n.thenStatement.getText(sf),
        start: n.getStart(sf),
      });
    }
  });
  return out;
}
function callsTo(root: Node, sf: Node, callee: string | RegExp): Node[] {
  const out: Node[] = [];
  walkAst(root, (n) => {
    if (!ts.isCallExpression(n)) return;
    const t = n.expression.getText(sf);
    if (typeof callee === "string" ? t === callee : callee.test(t)) out.push(n);
  });
  return out;
}
function prop(obj: Node, name: string): Node | undefined {
  return obj && ts.isObjectLiteralExpression(obj)
    ? obj.properties.find((p: Node) => p.name?.text === name)
    : undefined;
}
const startOf = (n: Node | undefined, sf: Node) => (n ? n.getStart(sf) : -1);

async function main() {
  const rk = await import("../src/lib/rooms/roomKey");
  const mod = await import("../src/lib/rooms/moderation");
  const roster = await import("../src/lib/frats/roster");
  const fratDemo = await import("../src/lib/frats/demo");

  // ─────────────────────────────────────────────────────────────────────
  section("§A  The ban scope is the ROOM, never the key");
  {
    const scopeOf = (key: string) => {
      const ref = rk.parseRoomKey(key);
      return ref ? rk.banScope(ref) : "unparsed";
    };
    check("c-<mint> → community:<mint>", scopeOf("c-MintAbc123") === "community:MintAbc123");
    check(
      "col-<id> → collection:<id> (col- is tested before c-, never community:ol-<id>)",
      scopeOf("col-xyz") === "collection:xyz"
    );
    check(
      "sq-<id> and s-<id> are ONE frat scope — a ban through either key holds through the other",
      scopeOf("sq-frat1") === "frat:frat1" && scopeOf("s-frat1") === "frat:frat1"
    );
    check(
      "…and the demo-era double prefix strips ONE prefix either way (sq-sq-x ≡ s-sq-x)",
      scopeOf("sq-sq-night") === "frat:sq-night" && scopeOf("s-sq-night") === "frat:sq-night"
    );
    check(
      "m- (market) and p- (pre-sale) comments have no owner and no scope",
      scopeOf("m-market1") === null && scopeOf("p-MintAbc123") === null
    );
    check(
      "the join route's communityBanScope(mint) is exactly c-<mint>'s scope",
      rk.communityBanScope("MintAbc123") === scopeOf("c-MintAbc123")
    );
    check(
      "an unknown prefix or an over-long key parses to nothing",
      rk.parseRoomKey("x-1") === null && rk.parseRoomKey(`c-${"a".repeat(140)}`) === null
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  section("§B  The target guards");
  {
    const base = {
      action: "ban" as const,
      roomKind: "community" as const,
      actorId: "owner",
      ownerId: "owner",
      targetId: "member",
      messageKind: null as string | null,
    };
    check("an ordinary message by someone else may be moderated", mod.moderationRefusal(base) === null);
    check(
      "a notice is nobody's speech → CANNOT_MODERATE_NOTICE (every kind, and first)",
      ["warn", "kick", "ban"].every(
        (k) => mod.moderationRefusal({ ...base, messageKind: k, targetId: "owner" }) === "CANNOT_MODERATE_NOTICE"
      )
    );
    check(
      "the actor's own message → CANNOT_MODERATE_SELF",
      mod.moderationRefusal({ ...base, targetId: "owner" }) === "CANNOT_MODERATE_SELF"
    );
    check(
      "the owner is never a target, whoever acts → CANNOT_MODERATE_OWNER",
      mod.moderationRefusal({ ...base, actorId: "someone-else", targetId: "owner" }) === "CANNOT_MODERATE_OWNER"
    );
    check(
      "Kick in an open collection room → KICK_NOT_APPLICABLE; Ban and Warn there are allowed",
      mod.moderationRefusal({ ...base, action: "kick", roomKind: "collection" }) === "KICK_NOT_APPLICABLE" &&
        mod.moderationRefusal({ ...base, action: "ban", roomKind: "collection" }) === null &&
        mod.moderationRefusal({ ...base, action: "warn", roomKind: "collection" }) === null
    );
    check(
      "Kick in a community or a frat room is allowed by the guards (the roster rules come after)",
      mod.moderationRefusal({ ...base, action: "kick" }) === null &&
        mod.moderationRefusal({ ...base, action: "kick", roomKind: "frat" }) === null
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  section("§C  The notice every viewer sees");
  {
    check("warn", mod.noticeBody("warn", "alice") === "@alice was warned by an admin");
    check("kick", mod.noticeBody("kick", "alice") === "@alice was removed from the chat");
    check("ban", mod.noticeBody("ban", "alice") === "@alice was banned from the chat");
    check(
      "the notice kinds are exactly warn / kick / ban",
      eq([...mod.NOTICE_KINDS], ["warn", "kick", "ban"]) &&
        mod.isNoticeKind("ban") && !mod.isNoticeKind("pin") && !mod.isNoticeKind(null)
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  section("§D  The send's clientId and the PATCH body");
  {
    check(
      "clientId grammar is /^[A-Za-z0-9_-]{8,64}$/",
      mod.CLIENT_ID_RE.source === "^[A-Za-z0-9_-]{8,64}$" && mod.CLIENT_ID_RE.flags === ""
    );
    const ok = (v: unknown) => mod.parseClientId(v);
    check(
      "absent (undefined or null) → no clientId, the send as it always was",
      eq(ok(undefined), { ok: true, clientId: null }) && eq(ok(null), { ok: true, clientId: null })
    );
    check(
      "8 and 64 characters of [A-Za-z0-9_-] are accepted",
      eq(ok("abcd_-12"), { ok: true, clientId: "abcd_-12" }) && ok("A".repeat(64)).ok === true
    );
    check(
      "7 or 65 characters, a space, a dot, unicode, a number or an object → refused (400 INVALID_BODY)",
      [
        "abcdefg",
        "A".repeat(65),
        "abcd efgh",
        "abcd.efgh",
        "abcdéfghi",
        12345678,
        { id: "abcdefgh" },
      ].every((v) => ok(v).ok === false)
    );

    const p = (b: unknown) => mod.parseModerationRequest(b);
    check(
      "pin / unpin / delete parse as before",
      eq(p({ action: "pin", messageId: "m1" }), { ok: true, req: { verb: "message", action: "pin", messageId: "m1" } }) &&
        eq(p({ action: "delete", messageId: "m1" }), { ok: true, req: { verb: "message", action: "delete", messageId: "m1" } })
    );
    check(
      "…and are refused with the codes they always were (BAD_MESSAGE_ID before BAD_ACTION)",
      eq(p({ action: "pin" }), { ok: false, error: "BAD_MESSAGE_ID" }) &&
        eq(p({ action: "bogus" }), { ok: false, error: "BAD_MESSAGE_ID" }) &&
        eq(p({ action: "bogus", messageId: "m1" }), { ok: false, error: "BAD_ACTION" }) &&
        eq(p({ action: "pin", messageId: "m".repeat(65) }), { ok: false, error: "BAD_MESSAGE_ID" }) &&
        eq(p(null), { ok: false, error: "BAD_MESSAGE_ID" })
    );
    check(
      "warn / kick / ban take a messageId and an optional reason ≤ 280 (trimmed; blank = none)",
      eq(p({ action: "warn", messageId: "m1" }), { ok: true, req: { verb: "user", action: "warn", messageId: "m1", reason: null } }) &&
        eq(p({ action: "ban", messageId: "m1", reason: "  spam  " }), { ok: true, req: { verb: "user", action: "ban", messageId: "m1", reason: "spam" } }) &&
        eq(p({ action: "kick", messageId: "m1", reason: "   " }), { ok: true, req: { verb: "user", action: "kick", messageId: "m1", reason: null } }) &&
        p({ action: "ban", messageId: "m1", reason: "x".repeat(280) }).ok === true
    );
    check(
      "a reason over 280, or not a string → BAD_REASON",
      eq(p({ action: "ban", messageId: "m1", reason: "x".repeat(281) }), { ok: false, error: "BAD_REASON" }) &&
        eq(p({ action: "warn", messageId: "m1", reason: 5 }), { ok: false, error: "BAD_REASON" })
    );
    check(
      "the TARGET is never read from the body — a handle or targetUserId sent along is ignored",
      eq(p({ action: "ban", messageId: "m1", handle: "victim", targetUserId: "u9" }), {
        ok: true,
        req: { verb: "user", action: "ban", messageId: "m1", reason: null },
      })
    );
    check(
      "unban takes a userId (and nothing else); without one → BAD_USER_ID",
      eq(p({ action: "unban", userId: "u1", messageId: "m1" }), { ok: true, req: { verb: "unban", userId: "u1" } }) &&
        eq(p({ action: "unban" }), { ok: false, error: "BAD_USER_ID" }) &&
        eq(p({ action: "unban", userId: "u".repeat(65) }), { ok: false, error: "BAD_USER_ID" })
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  section("§E  The frat roster rules a Kick or Ban answers to");
  {
    check(
      "MIN_MEMBERS is 2 and the payouts rule is PAYOUT_MIN_VERIFIED (3) — the members route's own numbers",
      roster.MIN_MEMBERS === 2 && fratDemo.PAYOUT_MIN_VERIFIED === 3
    );
    const rows = [
      { userId: "creator", handle: "boss", role: "FOUNDER" as const },
      { userId: "a", handle: "alice", role: "MEMBER" as const },
      { userId: "b", handle: "bob", role: "MEMBER" as const },
    ];
    const afterA = roster.rosterAfterRemoval(rows, "creator", "a");
    check(
      "removing a member leaves the founder's seat plus the rest",
      afterA.removed === 1 && eq(afterA.seats.map((s) => s.userId), ["creator", "b"])
    );
    check(
      "…which a 3-person frat may do (2 left)",
      roster.rosterRuleViolation({ size: afterA.seats.length, payoutsEnabled: false, verified: 0 }) === null
    );
    const two = rows.slice(0, 2);
    const afterTwo = roster.rosterAfterRemoval(two, "creator", "a");
    check(
      "a 2-person frat cannot lose its last member → NEED_ONE_MEMBER",
      afterTwo.removed === 1 &&
        roster.rosterRuleViolation({ size: afterTwo.seats.length, payoutsEnabled: false, verified: 0 }) === "NEED_ONE_MEMBER"
    );
    const notOn = roster.rosterAfterRemoval(rows, "creator", "stranger");
    check("someone not on the roster removes nothing (removed 0)", notOn.removed === 0 && notOn.seats.length === 3);
    const self = roster.rosterAfterRemoval(rows, "creator", "creator");
    check(
      "the FOUNDER row is never removable — even targeted, the founder keeps their seat",
      self.removed === 0 && self.seats[0].userId === "creator" && self.seats.length === 3
    );
    const eligible = new Set(["creator", "a", "b"]);
    const isElig = (uid: string) => eligible.has(uid);
    const noCast = () => false;
    check(
      "a payouts frat at exactly 3 verified cannot lose a verified member → PAYOUTS_NEEDS_3_VERIFIED",
      roster.rosterRuleViolation({
        size: afterA.seats.length,
        payoutsEnabled: true,
        verified: roster.countVerifiedSeats(afterA.seats, isElig, noCast),
      }) === "PAYOUTS_NEEDS_3_VERIFIED"
    );
    check(
      "…but a frat without payouts is only held to MIN_MEMBERS",
      roster.rosterRuleViolation({ size: 2, payoutsEnabled: false, verified: 0 }) === null
    );
    check(
      "verified seats: a BOUND seat counts by its badges only; an UNBOUND seat only by the cast's attestation",
      roster.countVerifiedSeats(
        [
          { userId: "x", handle: "cast_member" },
          { userId: null, handle: "cast_member" },
          { userId: null, handle: "nobody" },
        ],
        () => false,
        (h) => h === "cast_member"
      ) === 1
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  section("§F  The ban reads and the membership removal, executed (stubbed prisma)");
  {
    const { prisma } = await import("../src/lib/prisma");
    const bans = await import("../src/lib/rooms/bans");
    const queries: unknown[] = [];
    let rows: { userId: string; reason: string | null; createdAt: Date }[] = [];
    let fail = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma as any).roomBan = {
      findFirst: async (q: { where: { scope: string; userId: string; liftedAt: null } }) => {
        queries.push(q);
        if (fail) throw new Error("relation \"RoomBan\" does not exist");
        const w = q.where;
        return rows.find((r) => r.userId === w.userId) ?? null;
      },
      findMany: async (q: unknown) => {
        queries.push(q);
        if (fail) throw new Error("relation \"RoomBan\" does not exist");
        return rows.map((r) => ({ userId: r.userId }));
      },
    };
    const errors: unknown[][] = [];
    const realError = console.error;
    console.error = (...a: unknown[]) => {
      errors.push(a);
    };
    try {
      rows = [{ userId: "banned", reason: "spam", createdAt: new Date() }];
      queries.length = 0;
      const hit = await bans.isBannedFromRoom({ scope: "frat:f1", userId: "banned", ownerId: "owner" });
      check("a live ban refuses", hit === true);
      check(
        "…asked for exactly this scope and user, LIVE only (liftedAt: null)",
        eq(queries[0], { where: { scope: "frat:f1", userId: "banned", liftedAt: null }, select: { reason: true, createdAt: true } }),
        JSON.stringify(queries[0])
      );
      queries.length = 0;
      rows = [{ userId: "owner", reason: null, createdAt: new Date() }];
      const owner = await bans.isBannedFromRoom({ scope: "frat:f1", userId: "owner", ownerId: "owner" });
      check("the OWNER is never ban-checked — a stray row cannot lock them out (no query made)", owner === false && queries.length === 0);
      const none = await bans.isBannedFromRoom({ scope: null, userId: "banned", ownerId: null });
      check("a room with no scope (m- / p-) bans nobody, and asks nothing", none === false && queries.length === 0);
      rows = [];
      check("no row → not banned", (await bans.isBannedFromRoom({ scope: "community:M", userId: "u", ownerId: "o" })) === false);

      fail = true;
      errors.length = 0;
      const open = await bans.isBannedFromRoom({ scope: "community:M", userId: "u", ownerId: "o" });
      check(
        "an infrastructure fault lets the user IN, loudly (console.error) — never takes every room down",
        open === false && errors.length === 1 && /ban check FAILED/.test(String(errors[0][0]))
      );
      errors.length = 0;
      const listOpen = await bans.liveBannedUserIds("community:M", "o");
      check(
        "…and the GET's author filter hides nobody on a fault, also loudly",
        eq(listOpen, []) && errors.length === 1 && /ban list FAILED/.test(String(errors[0][0]))
      );
      fail = false;

      rows = [
        { userId: "b1", reason: null, createdAt: new Date() },
        { userId: "owner", reason: null, createdAt: new Date() },
      ];
      queries.length = 0;
      const ids = await bans.liveBannedUserIds("collection:c1", "owner");
      check(
        "the GET hides live-banned authors, never the owner, reading LIVE bans only",
        eq(ids, ["b1"]) && eq(queries[0], { where: { scope: "collection:c1", liftedAt: null }, select: { userId: true } }),
        JSON.stringify({ ids, q: queries[0] })
      );
      check("no scope → nobody hidden, nothing asked", eq(await bans.liveBannedUserIds(null, "owner"), []) && queries.length === 1);
    } finally {
      console.error = realError;
    }

    const { removeCommunityMembership } = await import("../src/lib/communities/membership");
    const ops: string[] = [];
    let deleted = 1;
    const tx = {
      communityMembership: {
        deleteMany: async (q: { where: unknown }) => {
          ops.push(`deleteMany ${JSON.stringify(q.where)}`);
          return { count: deleted };
        },
      },
      community: {
        update: async (q: { data: unknown }) => {
          ops.push(`update ${JSON.stringify(q.data)}`);
          return { memberCount: 4 };
        },
        findUnique: async () => {
          ops.push("findUnique");
          return { memberCount: 5 };
        },
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r1 = await removeCommunityMembership(tx as any, "com1", "u1");
    check(
      "a real removal deletes exactly that membership and decrements memberCount once",
      eq(r1, { removed: true, memberCount: 4 }) &&
        eq(ops, [`deleteMany {"communityId":"com1","userId":"u1"}`, `update {"memberCount":{"decrement":1}}`]),
      ops.join(" | ")
    );
    ops.length = 0;
    deleted = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r0 = await removeCommunityMembership(tx as any, "com1", "u1");
    check(
      "removing a non-member is a no-op that says so (removed: false), and never decrements",
      eq(r0, { removed: false, memberCount: 5 }) && !ops.some((o) => o.startsWith("update")),
      ops.join(" | ")
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  section("§G  The route shapes");
  {
    const ROOMS = "src/app/api/rooms/[roomKey]/messages/route.ts";
    const sf = parse(ROOMS);
    const code = read(ROOMS);
    const ra = fnNamed(sf, "resolveAccess");
    check(`${ROOMS}: resolveAccess is still in the route`, !!ra);
    if (ra) {
      const all = ifs(ra, sf);
      const banIfs = all.filter((i) => /^await isBannedFromRoom\(/.test(i.cond));
      check(
        "resolveAccess has exactly three ban checks (collection, frat, community), each 403 BANNED",
        banIfs.length === 3 &&
          banIfs.every((i) => /status:\s*403/.test(i.then) && /error:\s*"BANNED"/.test(i.then)),
        banIfs.map((i) => i.cond).join(" | ")
      );
      check(
        "…each asks the CANONICAL scope, banScope(ref) — never the raw roomKey",
        banIfs.every((i) => /scope:\s*banScope\(ref\)/.test(i.cond)) && !banIfs.some((i) => /roomKey/.test(i.cond))
      );
      const offIf = all.find((i) => i.cond === "!community.chatEnabled");
      const writeIf = all.find((i) => i.cond === "write");
      const memberIf = all.find((i) => i.cond === "joined || admin");
      const rosterIf = all.find((i) => i.cond === "!admin && frat.members.length === 0");
      const gateCall = callsTo(ra, sf, "checkCommunityAccessForUser")[0];
      const communityBan = banIfs.find((i) => /ownerId:\s*community\.launch\.createdById/.test(i.cond));
      const fratBan = banIfs.find((i) => /ownerId:\s*frat\.creatorId/.test(i.cond));
      const collBan = banIfs.find((i) => /ownerId:\s*collection\.createdById/.test(i.cond));
      check(
        "the community ban check sits AFTER `if (!community.chatEnabled)` and BEFORE `if (write)`, `if (joined || admin)` and the gate",
        !!communityBan && !!offIf && !!writeIf && !!memberIf && !!gateCall &&
          offIf.start < communityBan.start &&
          communityBan.start < writeIf.start &&
          communityBan.start < memberIf.start &&
          communityBan.start < startOf(gateCall, sf),
        `chatEnabled ${offIf?.start}, ban ${communityBan?.start}, write ${writeIf?.start}, member ${memberIf?.start}, gate ${startOf(gateCall, sf)}`
      );
      check(
        "the frat ban check sits BEFORE the roster's MEMBERS_ONLY refusal (a banned member on the roster stays out)",
        !!fratBan && !!rosterIf && fratBan.start < rosterIf.start
      );
      const collFind = callsTo(ra, sf, "prisma.collection.findUnique")[0];
      const fratFind = callsTo(ra, sf, "prisma.frat.findUnique")[0];
      check(
        "the collection ban check is in the collection branch (open room, but a ban still refuses)",
        !!collBan && startOf(collFind, sf) < collBan.start && collBan.start < startOf(fratFind, sf)
      );
      check(
        "every ban check passes the room's OWNER, so the owner is exempt (isBannedFromRoom, §F)",
        !!communityBan && !!fratBan && !!collBan
      );
      const raText = stripComments(ra.getText(sf), "resolveAccess");
      check(
        "the open kinds (m- / p-) return before any ban lookup, with no owner",
        /if \(ref\.kind === "market" \|\| ref\.kind === "presale"\) \{\s*return \{ ok: true, admin: false, ownerId: null, communityId: null \};\s*\}/.test(raText)
      );
    }

    const handler = (name: string) => {
      let fn: Node;
      walkAst(sf, (n) => {
        if (ts.isFunctionDeclaration(n) && n.name?.text === name) fn = n;
      });
      return fn;
    };
    const get = handler("GET");
    const post = handler("POST");
    const patch = handler("PATCH");
    check(`${ROOMS}: GET, POST and PATCH exist`, !!get && !!post && !!patch);

    if (get) {
      const ra = callsTo(get, sf, "resolveAccess")[0];
      const hidden = callsTo(get, sf, "liveBannedUserIds")[0];
      const find = callsTo(get, sf, "prisma.roomMessage.findMany")[0];
      check(
        "GET: a banned viewer is refused (resolveAccess, read) before anything is read",
        !!ra && ra.arguments.map((a: Node) => a.getText(sf)).join(",") === "ref,user.id,false" &&
          startOf(ra, sf) < startOf(find, sf)
      );
      check(
        "GET: banned authors are filtered IN the query (pages stay full), owner excluded, notices kept",
        !!hidden && hidden.arguments.map((a: Node) => a.getText(sf)).join(",") === "banScope(ref),access.ownerId" &&
          startOf(hidden, sf) < startOf(find, sf) &&
          /\{ kind: \{ in: \[\.\.\.NOTICE_KINDS\] \} \}/.test(find?.getText(sf) ?? "") &&
          /\{ senderId: \{ notIn: hidden \} \}/.test(find?.getText(sf) ?? "")
      );
      check(
        "GET: each message carries kind / target / clientId (notice targets in one batched lookup), and admin stays",
        /kind,\s*target: kind && m\.targetUserId \? targets\.get\(m\.targetUserId\) \?\? null : null,\s*clientId: m\.sender\.id === viewerId \? m\.clientId : null,/.test(code) &&
          /const targets = await noticeTargets\(page\);/.test(code) &&
          /admin: access\.admin,/.test(code) &&
          callsTo(sf, sf, "prisma.user.findMany").length === 1
      );
    }

    if (post) {
      const postText = stripComments(post.getText(sf), "POST");
      const ra = callsTo(post, sf, "resolveAccess")[0];
      const creates = callsTo(post, sf, /\.roomMessage\.create$/);
      check(
        "POST: a banned sender is refused (resolveAccess, write) before any row is written",
        !!ra && ra.arguments.map((a: Node) => a.getText(sf)).join(",") === "ref,user.id,true" &&
          creates.length > 0 && creates.every((c) => startOf(ra, sf) < startOf(c, sf))
      );
      check(
        "POST: a malformed clientId is 400 INVALID_BODY",
        /const cid = parseClientId\(body\.clientId\);\s*if \(!cid\.ok\) return bad\("INVALID_BODY"\);/.test(postText)
      );
      const lock = postText.indexOf("pg_advisory_xact_lock(hashtext(");
      const lookup = postText.search(/tx\.roomMessage\.findFirst\(\{\s*where: \{ roomKey, senderId: user\.id, clientId \}/);
      const txCreate = postText.indexOf("tx.roomMessage.create(");
      check(
        "POST: with a clientId, the same roomKey + sender + clientId returns the existing row — looked up under an xact lock, before the insert",
        lock > 0 && lookup > lock && txCreate > lookup && /existing \?\?\s*tx\.roomMessage\.create/.test(postText),
        `lock ${lock}, lookup ${lookup}, create ${txCreate}`
      );
      check(
        "POST: never writes a notice — the row's data names no kind and no targetUserId",
        /const data = \{ roomKey, senderId: user\.id, body: text, imageUrl, replyToId, clientId \};/.test(postText) &&
          !/\bkind\s*:/.test(postText) && !/targetUserId/.test(postText)
      );
    }

    if (patch) {
      const pt = stripComments(patch.getText(sf), "PATCH");
      check(
        "PATCH: owner only — `if (!access.admin) return bad(\"NOT_ADMIN\", 403)` before the body is read",
        /if \(!access\.admin\) return bad\("NOT_ADMIN", 403\);/.test(pt) &&
          pt.indexOf('bad("NOT_ADMIN", 403)') < pt.indexOf("req.json()")
      );
      const rlAt = pt.indexOf("rateLimit(`rooms:moderate:${user.id}`");
      check(
        "PATCH: the people verbs are rate limited (rooms:moderate, 30/min), after the message verbs return",
        rlAt > 0 && /max: 30,\s*windowMs: 60 \* 1000/.test(pt.slice(rlAt, rlAt + 120)) &&
          pt.indexOf('request.verb === "message"') < rlAt && rlAt < pt.indexOf('request.verb === "unban"')
      );
      check(
        "PATCH unban: liftedAt = now on the LIVE row, nothing found → 404 — never a delete",
        /prisma\.roomBan\.updateMany\(\{\s*where: \{ scope, userId: request\.userId, liftedAt: null \},\s*data: \{ liftedAt: new Date\(\) \},\s*\}\);\s*if \(lifted\.count === 0\) return bad\("NOT_FOUND", 404\);/.test(pt)
      );
      check(
        "PATCH: the target is the message's senderId, read on the server",
        /select: \{ roomKey: true, senderId: true, kind: true \}/.test(pt) &&
          /targetId: msg\.senderId,/.test(pt) &&
          /prisma\.user\.findUnique\(\{\s*where: \{ id: msg\.senderId \}/.test(pt) &&
          /if \(refusal\) return bad\(refusal\);/.test(pt)
      );
      const txAt = pt.indexOf("prisma.$transaction(");
      const ruleAt = pt.indexOf("rosterRuleViolation(");
      check(
        "PATCH: the frat roster rules refuse BEFORE anything is written (no half-done Ban)",
        ruleAt > 0 && txAt > ruleAt && /if \(rule\) return bad\(rule\);/.test(pt) &&
          /rosterAfterRemoval\(frat\.members, frat\.creatorId, target\.id\)/.test(pt)
      );
      const upsertAt = pt.indexOf("tx.roomBan.upsert(");
      const leaveAt = pt.indexOf("removeCommunityMembership(tx,");
      const rosterAt = pt.indexOf("tx.fratMember.deleteMany(");
      const noticeAt = pt.indexOf("tx.roomMessage.create(");
      check(
        "PATCH: Ban writes the RoomBan FIRST, then the membership / roster removal, then the notice — in one transaction",
        txAt > 0 && txAt < upsertAt && upsertAt < leaveAt && upsertAt < rosterAt && leaveAt < noticeAt && rosterAt < noticeAt,
        `tx ${txAt}, upsert ${upsertAt}, leave ${leaveAt}, roster ${rosterAt}, notice ${noticeAt}`
      );
      check(
        "PATCH: a ban upsert makes the row LIVE (liftedAt: null) with the actor and the reason",
        /update: \{ liftedAt: null, bannedById: user\.id, reason, createdAt: new Date\(\) \}/.test(pt) &&
          /create: \{ scope, userId: target\.id, bannedById: user\.id, reason \}/.test(pt)
      );
      check(
        "PATCH: the roster removal only ever takes MEMBER rows (never FOUNDER)",
        /where: \{ fratId: ref\.fratId, userId: target\.id, role: "MEMBER" \}/.test(pt)
      );
      check(
        "PATCH: a Kick that removed nobody did not happen → 409 NOT_A_MEMBER, no notice",
        /if \(action === "kick" && !removed\) return null;/.test(pt) && /if \(!notice\) return bad\("NOT_A_MEMBER", 409\);/.test(pt)
      );
      check(
        "PATCH: the notice is {kind, senderId: actor, targetUserId, body: noticeBody(...)}, answered {ok, action, notice}",
        /senderId: user\.id,\s*body: noticeBody\(action, target\.username\),\s*kind: action,\s*targetUserId: target\.id,/.test(pt) &&
          /ok: true,\s*action,\s*notice: serializeMessage\(/.test(pt)
      );
    }

    const allSrc = [
      ROOMS,
      "src/app/api/rooms/[roomKey]/bans/route.ts",
      "src/lib/rooms/bans.ts",
      "src/app/api/communities/[mint]/join/route.ts",
    ].map((f) => read(f)).join("\n");
    check(
      "no ban row is ever deleted (no roomBan.delete / deleteMany anywhere the bans are handled)",
      !/roomBan\.delete(Many)?\(/.test(allSrc)
    );

    // ── the join route ──
    const JOIN = "src/app/api/communities/[mint]/join/route.ts";
    const jsf = parse(JOIN);
    const jpost = fnNamed(jsf, "POST");
    const jdel = fnNamed(jsf, "DELETE");
    if (jpost) {
      const banIf = ifs(jpost, jsf).find((i) => /^await isBannedFromRoom\(/.test(i.cond));
      const gate = callsTo(jpost, jsf, "checkCommunityAccessForUser")[0];
      const create = callsTo(jpost, jsf, "tx.communityMembership.create")[0];
      check(
        `${JOIN}: a live ban refuses the Join with 403 BANNED, before the gate and before any membership is written`,
        !!banIf && /\{ error: "BANNED" \}, \{ status: 403 \}/.test(banIf.then) &&
          banIf.start < startOf(gate, jsf) && banIf.start < startOf(create, jsf)
      );
      check(
        "…asking the community's canonical scope, with the creator exempt",
        !!banIf && /scope: communityBanScope\(mint\)/.test(banIf.cond) &&
          /ownerId: community\.launch\.createdById/.test(banIf.cond)
      );
      check(
        "…and the gate call keeps verify-community-gate §6b's shape (gated: community.gated, fresh: true)",
        prop(gate?.arguments[0], "gated")?.initializer?.getText(jsf) === "community.gated" &&
          prop(gate?.arguments[0], "fresh")?.initializer?.getText(jsf) === "true"
      );
    } else check(`${JOIN}: POST exists`, false);
    check(
      `${JOIN}: Leave is the shared membership removal Kick and Ban use`,
      !!jdel && callsTo(jdel, jsf, "leaveCommunity").length === 1 &&
        !/deleteMany/.test(stripComments(jdel.getText(jsf), "DELETE"))
    );

    // ── the bans list ──
    const BANS = "src/app/api/rooms/[roomKey]/bans/route.ts";
    const bans = read(BANS);
    check(
      `${BANS}: owner only — anyone else 403 NOT_ADMIN`,
      /if \(!scope \|\| owner\.ownerId === null \|\| owner\.ownerId !== user\.id\) \{\s*return bad\("NOT_ADMIN", 403\);\s*\}/.test(bans)
    );
    check(
      "…lists LIVE bans only, in the contract's shape",
      /where: \{ scope, liftedAt: null \}/.test(bans) &&
        /userId: b\.userId,\s*handle: b\.user\.username,\s*displayName: [^,]+,\s*avatarUrl: b\.user\.avatarUrl,\s*reason: b\.reason,\s*createdAt: b\.createdAt\.toISOString\(\),/.test(bans)
    );
    check(
      "…and writes nothing",
      !/\.(create|update|updateMany|upsert|delete|deleteMany)\(/.test(bans) && !/export async function (POST|PATCH|DELETE|PUT)/.test(bans)
    );

    // ── the members route uses the one copy of the roster rules ──
    const MEMBERS = "src/app/api/frats/[id]/members/route.ts";
    const members = read(MEMBERS);
    check(
      `${MEMBERS}: the roster edit reads the shared rules (MIN_MEMBERS, the payouts count) — one copy, not two`,
      /from "@\/lib\/frats\/roster"/.test(members) &&
        /if \(!meetsMinMembers\(handles\.length \+ 1\)\) return bad\("NEED_ONE_MEMBER", 422\);/.test(members) &&
        /if \(!meetsPayoutsRule\(verified\)\) \{\s*return bad\("PAYOUTS_NEEDS_3_VERIFIED", 422\);/.test(members) &&
        !/const MIN_MEMBERS\s*=/.test(members)
    );
  }
}

void main()
  .catch((e) => {
    check("the gate ran without throwing", false, e instanceof Error ? (e.stack ?? e.message) : String(e));
  })
  .finally(() => {
    if (missing.size > 0) console.log(`\nnot found: ${[...missing].join(", ")}`);
    console.log(`\n${passes} passed, ${failures} failed`);
    if (failures > 0 || missing.size > 0) process.exit(1);
    process.exit(0);
  });
