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
//   §E2 executed: the members PATCH's write plan — a stale list never
//       re-seats someone a Kick / Ban / Leave took off (ROSTER_STALE), a
//       prior binding wins, a banned account never gets a seat
//   §F  executed against a stubbed prisma: the ban reads (owner exempt,
//       liftedAt null only, fail OPEN with console.error) and the shared
//       membership removal (the -1 only on a real removal)
//   §F2 executed: the ban answer's provenance (roomBanStatus), the
//       in-transaction ban read, the readability probe, and the shared
//       advisory locks (lib/rooms/locks)
//   §G  static: the route shapes — the ban check's place in resolveAccess
//       relative to the expressions verify-community-gate §6a pins, BANNED on
//       GET / POST / join, the GET's author filter, the POST's idempotency,
//       the PATCH's owner check, rate limit, guards, roster rules before any
//       write, ban BEFORE the removal, unban by liftedAt (never a delete), and
//       the owner-only bans list
//   §H  static: the two races the shared locks close — a Ban vs a community
//       Join (the join re-asks the ban under the lock), and a frat Kick / Ban
//       vs a roster save or Leave (the members route re-reads the roster and
//       the bans under it) — and the owner's FratRoom editing the SERVER's
//       roster, sent with the base the server judges staleness by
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
    check(
      "the members route's fratBanScope(id) is exactly sq-<id>'s and s-<id>'s scope",
      rk.fratBanScope("frat1") === scopeOf("sq-frat1") && rk.fratBanScope("frat1") === scopeOf("s-frat1")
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
  section("§E2  The members PATCH's write plan: a stale list never re-seats anyone");
  {
    check(
      "handles normalise exactly as the routes store them (trim, one leading @, lower case)",
      roster.normalizeRosterHandle("  @Alice_1 ") === "alice_1" && roster.normalizeRosterHandle("@@x") === "@x"
    );
    // The owner's screen loaded founder + alice + x. x has since been kicked
    // (their row is gone); the owner now removes alice from that stale list.
    const prior = [
      { handle: "boss", userId: "creator" },
      { handle: "bob", userId: "b" },
    ];
    const lookup = new Map([
      ["x", "x-id"],
      ["bob", "someone-else"],
      ["newbie", "n-id"],
      ["pre", "p-id"],
    ]);
    const stale = roster.planRosterEdit({
      handles: ["bob", "x"],
      base: new Set(["bob", "x", "alice"]),
      priorRows: prior,
      idByHandle: lookup,
    });
    check(
      "a handle the edit KEEPS (in base, submitted) whose row is gone → ROSTER_STALE naming it, no seats",
      eq(stale, { ok: false, error: "ROSTER_STALE", handles: ["x"] }),
      JSON.stringify(stale)
    );
    // x renamed and a stranger claimed "x": the lookup would bind the stranger.
    const stranger = roster.planRosterEdit({
      handles: ["bob", "x"],
      base: new Set(["bob", "x"]),
      priorRows: prior,
      idByHandle: new Map([["x", "stranger"]]),
    });
    check(
      "…whoever the username lookup would find for it now — the stranger who took a freed handle is never seated",
      !stranger.ok
    );
    const readd = roster.planRosterEdit({
      handles: ["bob", "x"],
      base: new Set(["bob"]),
      priorRows: prior,
      idByHandle: lookup,
    });
    check(
      "a deliberate re-add (a handle NOT in base — new to this edit) binds as any new handle does",
      eq(readd, { ok: true, seats: [{ handle: "bob", userId: "b" }, { handle: "x", userId: "x-id" }] }),
      JSON.stringify(readd)
    );
    check(
      "a prior REAL binding wins over the username lookup (bob stays b, never someone-else)",
      readd.ok && readd.seats[0].userId === "b"
    );
    const nullPrior = roster.planRosterEdit({
      handles: ["pre"],
      base: new Set(["pre"]),
      priorRows: [{ handle: "pre", userId: null }],
      idByHandle: lookup,
    });
    check(
      "a NULL prior binding (named before they signed up) still binds through the lookup, and is not stale",
      eq(nullPrior, { ok: true, seats: [{ handle: "pre", userId: "p-id" }] }),
      JSON.stringify(nullPrior)
    );
    const older = roster.planRosterEdit({
      handles: ["bob", "x", "ghost"],
      base: null,
      priorRows: prior,
      idByHandle: lookup,
    });
    check(
      "a client that sends no base (an older bundle) is judged exactly as before",
      eq(older, {
        ok: true,
        seats: [
          { handle: "bob", userId: "b" },
          { handle: "x", userId: "x-id" },
          { handle: "ghost", userId: null },
        ],
      }),
      JSON.stringify(older)
    );
    const removal = roster.planRosterEdit({
      handles: ["bob"],
      base: new Set(["bob", "x"]),
      priorRows: prior,
      idByHandle: lookup,
    });
    check(
      "dropping the gone handle from the list (the edit no longer keeps it) is not stale",
      removal.ok
    );
    check(
      "a banned bound seat is found; an unbound seat is nobody's; no ban → none",
      eq(roster.firstBannedSeat([{ handle: "a", userId: null }, { handle: "x", userId: "x-id" }], ["x-id"]), { handle: "x", userId: "x-id" }) &&
        roster.firstBannedSeat([{ handle: "x", userId: null }], ["x-id"]) === null &&
        roster.firstBannedSeat([{ handle: "x", userId: "x-id" }], []) === null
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
  section("§F2  The ban answer's provenance, the in-transaction read, and the shared locks (executed)");
  {
    const { prisma } = await import("../src/lib/prisma");
    const bans = await import("../src/lib/rooms/bans");
    const locks = await import("../src/lib/rooms/locks");
    const queries: unknown[] = [];
    let rows: { userId: string }[] = [];
    let fail = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma as any).roomBan = {
      findFirst: async (q: { where: { userId?: string } }) => {
        queries.push(q);
        if (fail) throw new Error("relation \"RoomBan\" does not exist");
        return q.where.userId === undefined
          ? (rows[0] ?? null)
          : (rows.find((r) => r.userId === q.where.userId) ?? null);
      },
    };
    const errors: unknown[][] = [];
    const realError = console.error;
    console.error = (...a: unknown[]) => {
      errors.push(a);
    };
    try {
      rows = [{ userId: "banned" }];
      const st = (userId: string, ownerId: string | null, scope: "frat:f1" | null = "frat:f1") =>
        bans.roomBanStatus({ scope, userId, ownerId });
      const banned = await st("banned", "owner");
      const clear = await st("someone", "owner");
      queries.length = 0;
      const owner = await st("owner", "owner");
      const noScope = await st("banned", null, null);
      check(
        "roomBanStatus: banned / clear / exempt (owner, and a room with no scope — neither asked)",
        banned === "banned" && clear === "clear" && owner === "exempt" && noScope === "exempt" && queries.length === 0,
        JSON.stringify({ banned, clear, owner, noScope, asked: queries.length })
      );
      fail = true;
      errors.length = 0;
      check(
        "…and \"unreadable\" on a fault, logged once (the join treats it as clear and does NOT re-ask in its transaction)",
        (await st("banned", "owner")) === "unreadable" && errors.length === 1 && /ban check FAILED/.test(String(errors[0][0]))
      );
      errors.length = 0;
      check(
        "isBannedFromRoom is exactly roomBanStatus === \"banned\" — a fault still lets the user in",
        (await bans.isBannedFromRoom({ scope: "frat:f1", userId: "banned", ownerId: "owner" })) === false && errors.length === 1
      );
      errors.length = 0;
      check(
        "banReadsAvailable: a fault → false, loudly (the members PATCH then writes unchecked — fail open)",
        (await bans.banReadsAvailable("frat:f1")) === false && errors.length === 1 && /ban read FAILED/.test(String(errors[0][0]))
      );
      fail = false;
      check("…and true when RoomBan can be read", (await bans.banReadsAvailable("frat:f1")) === true);
    } finally {
      console.error = realError;
    }

    const txQueries: unknown[] = [];
    let txFail = false;
    const db = {
      roomBan: {
        findMany: async (q: { where: { userId: { in: string[] } } }) => {
          txQueries.push(q);
          if (txFail) throw new Error("connection reset");
          return q.where.userId.in.filter((u) => u === "x-id").map((userId) => ({ userId }));
        },
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const among = (ids: string[], owner: string | null) => bans.liveBansAmong(db as any, "frat:f1", ids, owner);
    const hit = await among(["a", "x-id", "x-id", "owner"], "owner");
    check(
      "liveBansAmong: LIVE bans of exactly these users in this scope, de-duplicated, the owner never asked",
      eq(hit, ["x-id"]) &&
        eq(txQueries[0], { where: { scope: "frat:f1", liftedAt: null, userId: { in: ["a", "x-id"] } }, select: { userId: true } }),
      JSON.stringify(txQueries[0])
    );
    txQueries.length = 0;
    check(
      "…no query at all when nobody is left to ask (an all-unbound roster, or only the owner)",
      eq(await among([], null), []) && eq(await among(["owner"], "owner"), []) && txQueries.length === 0
    );
    txFail = true;
    let threw = false;
    try {
      await among(["a"], null);
    } catch {
      threw = true;
    }
    check("…and it THROWS on a fault (inside a transaction it cannot fail open)", threw);

    check(
      "lock keys: room-ban:<scope>:<userId> and frat-roster:<fratId>",
      locks.roomUserLockKey("community:M1", "u1") === "room-ban:community:M1:u1" &&
        locks.fratRosterLockKey("f1") === "frat-roster:f1"
    );
    check(
      "the community Join's key and the Ban's key are one string (communityBanScope(mint) ≡ banScope(c-<mint>), §A)",
      locks.roomUserLockKey(rk.communityBanScope("M1"), "u1") ===
        locks.roomUserLockKey(rk.banScope(rk.parseRoomKey("c-M1")!)!, "u1")
    );
    check(
      "the members route's key and a frat Kick / Ban's key are one string, through either room key",
      locks.fratRosterLockKey("f1") === locks.fratRosterLockKey((rk.parseRoomKey("sq-f1") as { fratId: string }).fratId) &&
        locks.fratRosterLockKey("f1") === locks.fratRosterLockKey((rk.parseRoomKey("s-f1") as { fratId: string }).fratId)
    );
    const raws: { sql: string; values: unknown[] }[] = [];
    const lockTx = {
      $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        raws.push({ sql: strings.join("$"), values });
        return 1;
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await locks.takeRoomLock(lockTx as any, "frat-roster:f1");
    check(
      "takeRoomLock is ONE transaction-scoped advisory lock on hashtext(key), the key a bound parameter",
      eq(raws, [{ sql: "SELECT pg_advisory_xact_lock(hashtext($))", values: ["frat-roster:f1"] }]),
      JSON.stringify(raws)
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
      const statusCall = callsTo(jpost, jsf, "roomBanStatus")[0];
      const banIf = ifs(jpost, jsf).find((i) => i.cond === 'ban === "banned"');
      const gate = callsTo(jpost, jsf, "checkCommunityAccessForUser")[0];
      const create = callsTo(jpost, jsf, "tx.communityMembership.create")[0];
      check(
        `${JOIN}: a live ban refuses the Join with 403 BANNED, before the gate and before any membership is written`,
        !!statusCall && !!banIf && /\{ error: "BANNED" \}, \{ status: 403 \}/.test(banIf.then) &&
          startOf(statusCall, jsf) < banIf.start &&
          banIf.start < startOf(gate, jsf) && banIf.start < startOf(create, jsf)
      );
      const jcode = stripComments(jpost.getText(jsf), "join POST");
      check(
        "…asking the community's canonical scope, with the creator exempt",
        !!statusCall && /const scope = communityBanScope\(mint\);/.test(jcode) &&
          /const ban = await roomBanStatus\(\{\s*scope,\s*userId: user\.id,\s*ownerId: community\.launch\.createdById,\s*\}\);/.test(jcode)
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

  // ─────────────────────────────────────────────────────────────────────
  section("§H  The races the shared locks close, and the roster the owner edits");
  {
    /** The statements of the callback passed to the first call to `callee`. */
    const txBody = (root: Node, sf: Node, callee: string): { first: string; text: string } | null => {
      const call = callsTo(root, sf, callee)[0];
      const cb = call?.arguments[0];
      if (!cb || !cb.body || !ts.isBlock(cb.body)) return null;
      return {
        first: cb.body.statements[0]?.getText(sf) ?? "",
        text: stripComments(cb.body.getText(sf), callee),
      };
    };

    // ── H1. members PATCH: everything it decides, it decides under the lock ──
    const MEMBERS = "src/app/api/frats/[id]/members/route.ts";
    const msf = parse(MEMBERS);
    const mpatch = fnNamed(msf, "PATCH");
    const mdel = fnNamed(msf, "DELETE");
    if (mpatch) {
      const pt = stripComments(mpatch.getText(msf), "members PATCH");
      const tx = txBody(mpatch, msf, "prisma.$transaction");
      check(
        `${MEMBERS} PATCH: the transaction's FIRST statement takes the frat roster lock`,
        tx?.first === "await takeRoomLock(tx, fratRosterLockKey(id));",
        tx?.first
      );
      const t = tx?.text ?? "";
      const at = (re: RegExp) => t.search(re);
      const prior = at(/const priorRows = await tx\.fratMember\.findMany\(\{\s*where: \{ fratId: id \},/);
      const plan = at(/const plan = planRosterEdit\(\{ handles, base, priorRows, idByHandle \}\);/);
      const stale = at(/if \(!plan\.ok\) \{\s*return \{\s*ok: false as const,\s*body: \{ ok: false, error: plan\.error, handles: plan\.handles \},\s*\};\s*\}/);
      const banRead = at(/if \(checkBans\) \{\s*const banned = await liveBansAmong\(\s*tx,\s*scope,/);
      const banHit = at(/if \(hit\) \{\s*return \{\s*ok: false as const,\s*body: \{ ok: false, error: "MEMBER_BANNED", handle: hit\.handle \},\s*\};\s*\}/);
      const del = t.indexOf("tx.fratMember.deleteMany(");
      const create = t.indexOf("tx.fratMember.createMany(");
      check(
        "…then, in order and all under it: the roster as it stands, the plan (ROSTER_STALE), the ban re-read (MEMBER_BANNED), and only then the replace-all",
        prior > 0 && prior < plan && plan < stale && stale < banRead && banRead < banHit && banHit < del && del < create,
        `prior ${prior}, plan ${plan}, stale ${stale}, banRead ${banRead}, banHit ${banHit}, delete ${del}, create ${create}`
      );
      check(
        "…the ban re-read is of every seat's bound account with the frat's creator exempt, in fratBanScope(id)",
        /plan\.seats\.flatMap\(\(seat\) => \(seat\.userId \? \[seat\.userId\] : \[\]\)\),\s*frat\.creatorId\s*\);\s*const hit = firstBannedSeat\(plan\.seats, banned\);/.test(t) &&
          /const scope = fratBanScope\(id\);\s*const checkBans = await banReadsAvailable\(scope\);/.test(pt) &&
          pt.indexOf("banReadsAvailable(scope)") < pt.indexOf("prisma.$transaction(")
      );
      check(
        "…the seats written are the plan's, nothing re-derived after it",
        /data: plan\.seats\.map\(\(seat\) => \(\{\s*fratId: id,\s*handle: seat\.handle,\s*userId: seat\.userId,\s*role: "MEMBER" as const,\s*\}\)\),/.test(t) &&
          !/priorUserId|idByHandle\.get/.test(t)
      );
      check(
        "…a refusal answers 409 with its body and writes nothing (it returns before the delete)",
        /if \(!result\.ok\) return NextResponse\.json\(result\.body, \{ status: 409 \}\);/.test(pt)
      );
      check(
        "…the roster is never read OUTSIDE the lock (no prisma.fratMember.findMany left in the PATCH)",
        callsTo(mpatch, msf, "prisma.fratMember.findMany").length === 0
      );
      check(
        "…and `base` is optional but never silently ignored when malformed (400 BAD_BASE)",
        /if \(body\.base !== undefined\) \{/.test(pt) &&
          /if \(typeof m !== "string"\) return bad\("BAD_BASE"\);/.test(pt) &&
          /base\.add\(normalizeRosterHandle\(m\)\);/.test(pt) &&
          /const h = normalizeRosterHandle\(m\);/.test(pt)
      );
    } else check(`${MEMBERS}: PATCH exists`, false);
    if (mdel) {
      const tx = txBody(mdel, msf, "prisma.$transaction");
      check(
        `${MEMBERS} DELETE (Leave): its removal waits on the same roster lock, so an in-flight save cannot re-create the row`,
        tx?.first === "await takeRoomLock(tx, fratRosterLockKey(id));" && /return tx\.fratMember\.deleteMany\(/.test(tx?.text ?? "") &&
          callsTo(mdel, msf, "prisma.fratMember.deleteMany").length === 0,
        tx?.first
      );
    } else check(`${MEMBERS}: DELETE exists`, false);

    // ── H2. the community Join re-asks the ban under the Ban's own lock ──
    const JOIN = "src/app/api/communities/[mint]/join/route.ts";
    const jsf = parse(JOIN);
    const jpost = fnNamed(jsf, "POST");
    if (jpost) {
      const tx = txBody(jpost, jsf, "prisma.$transaction");
      const t = tx?.text ?? "";
      check(
        `${JOIN}: the join transaction's FIRST statement takes room-ban:<scope>:<user>`,
        tx?.first === "await takeRoomLock(tx, roomUserLockKey(scope, user.id));",
        tx?.first
      );
      const recheck = t.search(/if \(\s*ban === "clear" &&\s*\(await liveBansAmong\(tx, scope, \[user\.id\], community\.launch\.createdById\)\)\.length > 0\s*\) \{\s*throw new JoinBannedError\(\);\s*\}/);
      check(
        "…then re-asks the LIVE ban (only after a \"clear\" answer: owner exempt, fault stays fail-open) before the membership insert",
        recheck > 0 && recheck < t.indexOf("tx.communityMembership.create("),
        `recheck ${recheck}, create ${t.indexOf("tx.communityMembership.create(")}`
      );
      const jcode = stripComments(jpost.getText(jsf), "join POST");
      check(
        "…and a ban found there rolls the join back as 403 BANNED (checked before the P2002 no-op)",
        /if \(e instanceof JoinBannedError\) \{\s*return NextResponse\.json\(\{ error: "BANNED" \}, \{ status: 403 \}\);\s*\}/.test(jcode) &&
          jcode.indexOf("e instanceof JoinBannedError") < jcode.indexOf('e.code === "P2002"')
      );
    } else check(`${JOIN}: POST exists`, false);

    // ── H3. the moderation PATCH's Kick / Ban takes the matching lock ──
    const ROOMS = "src/app/api/rooms/[roomKey]/messages/route.ts";
    const rsf = parse(ROOMS);
    const rpatch = fnNamed(rsf, "PATCH");
    if (rpatch) {
      const tx = txBody(rpatch, rsf, "prisma.$transaction");
      check(
        `${ROOMS} PATCH: a Kick / Ban transaction's FIRST statement takes the lock its racing write takes — the frat's roster lock, else room-ban:<scope>:<target>`,
        !!tx &&
          /^if \(action === "kick" \|\| action === "ban"\) \{\s*await takeRoomLock\(\s*tx,\s*ref\.kind === "frat" \? fratRosterLockKey\(ref\.fratId\) : roomUserLockKey\(scope, target\.id\)\s*\);\s*\}$/.test(tx.first),
        tx?.first
      );
      const t = tx?.text ?? "";
      check(
        "…before the RoomBan upsert and before either removal",
        t.indexOf("takeRoomLock(") >= 0 &&
          t.indexOf("takeRoomLock(") < t.indexOf("tx.roomBan.upsert(") &&
          t.indexOf("takeRoomLock(") < t.indexOf("removeCommunityMembership(tx,") &&
          t.indexOf("takeRoomLock(") < t.indexOf("tx.fratMember.deleteMany(")
      );
    } else check(`${ROOMS}: PATCH exists`, false);
    const locksSrc = read("src/lib/rooms/locks.ts");
    check(
      "the locks are transaction-scoped (pg_advisory_xact_lock) — never a session lock on a pooled connection",
      /pg_advisory_xact_lock\(hashtext\(\$\{key\}\)\)/.test(locksSrc) && !/pg_advisory_lock\b/.test(locksSrc)
    );

    // ── H4. the owner's FratRoom edits the SERVER's roster ──
    const FRAT = "src/components/frats/FratRoom.tsx";
    const fr = read(FRAT);
    check(
      `${FRAT}: a server frat's roster is the server's — the localStorage overlay no longer wins over it (and is repaired to it)`,
      /const seedCast = server\.members;\s*const s = server;\s*syncRosterMirror\(server\.id, server\.members\);/.test(fr) &&
        !/overlay \? \{ \.\.\.server, members: overlay \} : server/.test(fr)
    );
    check(
      "…the overlay is still the roster for backendless frats (the client resolution keeps it)",
      /const overlay = loadFratMembers\(s\.id\);\s*if \(overlay\) s = \{ \.\.\.s, members: overlay \};/.test(fr)
    );
    check(
      "…every save sends the base it was made on, so the server can refuse a stale list",
      /members: next\.filter\(\(m\) => !m\.founder\)\.map\(\(m\) => m\.handle\),\s*base: \(prev \?\? \[\]\)\.filter\(\(m\) => !m\.founder\)\.map\(\(m\) => m\.handle\),/.test(fr)
    );
    check(
      "…an ok save adopts the server's answer; a stale / banned refusal re-reads the server's roster and says whether it could",
      /adoptServerRoster\(id, fratFromServer\(data\.frat\)\.members\);/.test(fr) &&
        /const stale = code === "ROSTER_STALE" \|\| code === "MEMBER_BANNED";\s*const reloaded = stale \? await refreshRoster\(\) : false;\s*setMembersError\(rosterRefusalCopy\(code, data, reloaded\)\);/.test(fr) &&
        /const next = reloaded\s*\?/.test(fr)
    );
    check(
      "…and Manage Members re-reads the server roster when it opens and while it stays open (a Kick in the room changes it under the panel)",
      /if \(!membersOpen \|\| !serverRoster\) return;\s*void refreshRoster\(\);\s*const timer = setInterval\(\(\) => void refreshRoster\(\), ROSTER_REFRESH_MS\);\s*return \(\) => clearInterval\(timer\);/.test(fr) &&
        /if \(!fresh \|\| savingRef\.current > 0 \|\| seq !== rosterSeqRef\.current\) return false;/.test(fr)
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
