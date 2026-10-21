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
//   §C  executed: the notice text every viewer sees — the Unban's "unban"
//       notice included (it is how an open room learns a history is back)
//   §D  executed: the send's clientId grammar and the PATCH body grammar
//       (the pin / unpin / delete codes unchanged)
//   §E  executed: the frat roster rules a Kick / Ban answers to (MIN_MEMBERS,
//       payouts 3-verified, never the FOUNDER row), and the badge-coverage
//       rule that refuses a count read for a different roster
//   §E2 executed: the members PATCH's write plan — a stale list never
//       re-seats someone a Kick / Ban / Leave took off (ROSTER_STALE), a
//       prior binding wins, a banned account never gets a seat
//   §F  executed against a stubbed prisma: the ban reads (owner exempt,
//       liftedAt null only, fail OPEN with console.error) and the shared
//       membership removal (the -1 only on a real removal)
//   §F2 executed: the ban answer's provenance (roomBanStatus), the
//       in-transaction ban read, the readability probe, and the shared
//       advisory locks (lib/rooms/locks)
//   §F3 executed against a recording transaction: the moderation PATCH's
//       transaction bodies (lib/rooms/moderationWrites) — the lock FIRST, a
//       frat's roster read and rules UNDER it, every refusal before any
//       write (a roster save landing before the lock is what is judged),
//       ROSTER_CHANGED for badges read for another roster, ban → removal →
//       notice, removedMember exactly when a row went — and a community's
//       memberCount as that removal left it (the -1's own answer; null when
//       no membership went: a frat, a collection, Warn, a Ban of a
//       non-member), which the PATCH answers for the owner's header; Unban
//       lifts (never
//       deletes) and writes its "unban" notice in the same transaction; and
//       Leave (leaveFratInTx): the lock first, the roster rules judged under
//       it, the removal and its payouts correction in ONE commit
//   §F4 executed against a stubbed prisma: the frat readers (lib/frats/read)
//       run in ONE read-only REPEATABLE READ transaction (waiting 10 s, as the
//       plain reads did) and read through it alone
//   §G  static: the route shapes — the ban check's place in resolveAccess
//       relative to the expressions verify-community-gate §6a pins, BANNED on
//       GET / POST / join, the GET's author filter, the GET's memberCount
//       (Community.memberCount on every community page, from the row
//       resolveAccess already reads; null elsewhere), the POST's idempotency,
//       the PATCH's owner check, rate limit, guards, roster rules before any
//       write, ban BEFORE the removal, unban by liftedAt (never a delete), and
//       the owner-only bans list
//   §H  static: the two races the shared locks close — a Ban vs a community
//       Join (the join re-asks the ban under the lock), and a frat Kick / Ban
//       vs a roster save or Leave (the members route re-reads the roster and
//       the bans under it and judges the payouts rule there, on the seats it
//       writes; Leave is leaveFratInTx; the Kick / Ban re-reads the roster and
//       judges its rules under it) — every lock-first writer at READ
//       COMMITTED, and the
//       owner's FratRoom editing the SERVER's roster, sent with the base the
//       server judges staleness by
//   §I  static: every response carrying a frat's roster (the Frats board,
//       GET /api/frats/[id], /sq/[id]/profile) reads it through lib/frats/read
//       — one committed snapshot, response shapes unchanged — and nothing in
//       src reads a frat with its members any other way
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
      ["warn", "kick", "ban", "unban"].every(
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
    check("unban", mod.noticeBody("unban", "alice") === "@alice was unbanned");
    check(
      "the notice kinds are exactly warn / kick / ban / unban (RoomMessage.kind is free TEXT: no SQL for a new kind)",
      eq([...mod.NOTICE_KINDS], ["warn", "kick", "ban", "unban"]) &&
        mod.isNoticeKind("ban") && mod.isNoticeKind("unban") && !mod.isNoticeKind("pin") && !mod.isNoticeKind(null)
    );
    check(
      "…while the verbs a MESSAGE addresses stay exactly warn / kick / ban (unban is never one)",
      eq([...mod.USER_ACTIONS], ["warn", "kick", "ban"]) &&
        mod.isUserAction("kick") && !mod.isUserAction("unban") && !mod.isUserAction("pin")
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
    check(
      "…and is never a message-addressed verb, even with a messageId and no userId",
      eq(p({ action: "unban", messageId: "m1" }), { ok: false, error: "BAD_USER_ID" })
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
      "badge coverage: every BOUND seat must have been asked about (an account with no badges is still covered); unbound seats need none",
      roster.badgesCoverSeats(
        [{ userId: "creator", handle: "" }, { userId: "b", handle: "bob" }, { userId: null, handle: "pre" }],
        new Set(["creator", "a", "b"])
      ) === true &&
        roster.badgesCoverSeats(
          [{ userId: "creator", handle: "" }, { userId: "newcomer", handle: "new" }],
          new Set(["creator", "a", "b"])
        ) === false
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
    // Added 2026-10-20 (moderation gaps review, R1-server-1): Leave judges the
    // roster it leaves exactly as a Kick of the leaver would be judged.
    const leaveRows = [
      { id: "r0", userId: "creator", handle: "boss", role: "FOUNDER" as const },
      { id: "r1", userId: "a", handle: "alice", role: "MEMBER" as const },
      { id: "r2", userId: null, handle: "late_signup", role: "MEMBER" as const },
      { id: "r3", userId: "b", handle: "bob", role: "MEMBER" as const },
      { id: "r4", userId: "x", handle: "late_signup2", role: "MEMBER" as const },
    ];
    const leftA = roster.rosterAfterLeave(leaveRows, "creator", { id: "a", username: "alice_renamed" });
    check(
      "rosterAfterLeave: the leaver's BOUND row goes, the founder's seat plus everyone else's stays (Kick's own shape)",
      eq(leftA.leaving, ["r1"]) && eq(leftA.seats.map((x) => x.userId), ["creator", null, "b", "x"]) &&
        eq(roster.rosterAfterRemoval(leaveRows, "creator", "a").seats, leftA.seats),
      JSON.stringify(leftA)
    );
    const leftLate = roster.rosterAfterLeave(leaveRows, "creator", { id: "u-late", username: "Late_Signup" });
    check(
      "…an UNBOUND row with the caller's own username (case-insensitive) is theirs too — the person named before they signed up",
      eq(leftLate.leaving, ["r2"]) && leftLate.seats.length === 4,
      JSON.stringify(leftLate)
    );
    check(
      "…but a row BOUND to someone else under that handle never is, the FOUNDER row never is, and a stranger leaves nothing",
      eq(roster.rosterAfterLeave(leaveRows, "creator", { id: "u-y", username: "late_signup2" }).leaving, []) &&
        eq(roster.rosterAfterLeave(leaveRows, "creator", { id: "creator", username: "boss" }).leaving, []) &&
        eq(roster.rosterAfterLeave(leaveRows, "creator", { id: "nobody", username: "nobody" }).leaving, [])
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
  section("§F3  The moderation PATCH's transactions, executed (a recording transaction)");
  {
    const mw = await import("../src/lib/rooms/moderationWrites");
    type Row = { id?: string; userId: string | null; handle: string; role: "FOUNDER" | "MEMBER" };
    /** A transaction that records every statement in order. `roster` is what
     *  a read UNDER the lock finds — i.e. after any roster save that
     *  committed before the lock was granted. */
    const recorder = (opts: {
      roster?: { creatorId: string; payoutsEnabled: boolean; members: Row[] } | null;
      fratRemoved?: number;
      communityRemoved?: number;
      liveBans?: number;
    }) => {
      const log: string[] = [];
      const writes: { op: string; arg: unknown }[] = [];
      const tx = {
        $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
          log.push(`lock ${String(values[0])}`);
          if (strings.join("$") !== "SELECT pg_advisory_xact_lock(hashtext($))") log.push("UNEXPECTED raw sql");
          return 1;
        },
        frat: {
          findUnique: async () => {
            log.push("frat.findUnique");
            return opts.roster ?? null;
          },
          update: async (q: unknown) => {
            log.push("frat.update");
            writes.push({ op: "frat.update", arg: q });
            return {};
          },
        },
        roomBan: {
          upsert: async (q: unknown) => {
            log.push("roomBan.upsert");
            writes.push({ op: "roomBan.upsert", arg: q });
            return {};
          },
          updateMany: async (q: unknown) => {
            log.push("roomBan.updateMany");
            writes.push({ op: "roomBan.updateMany", arg: q });
            return { count: opts.liveBans ?? 0 };
          },
          delete: async () => {
            log.push("roomBan.delete");
            return {};
          },
          deleteMany: async () => {
            log.push("roomBan.deleteMany");
            return { count: 0 };
          },
        },
        fratMember: {
          deleteMany: async (q: unknown) => {
            log.push("fratMember.deleteMany");
            writes.push({ op: "fratMember.deleteMany", arg: q });
            return { count: opts.fratRemoved ?? 0 };
          },
        },
        communityMembership: {
          deleteMany: async (q: unknown) => {
            log.push("communityMembership.deleteMany");
            writes.push({ op: "communityMembership.deleteMany", arg: q });
            return { count: opts.communityRemoved ?? 0 };
          },
        },
        community: {
          update: async () => {
            log.push("community.update");
            return { memberCount: 9 };
          },
          findUnique: async () => {
            log.push("community.findUnique");
            return { memberCount: 10 };
          },
        },
        roomMessage: {
          create: async (q: { data: Record<string, unknown>; include: unknown }) => {
            log.push(`roomMessage.create ${String(q.data.kind)}`);
            writes.push({ op: "roomMessage.create", arg: q });
            return {
              id: "notice1",
              ...q.data,
              imageUrl: null,
              replyToId: null,
              pinnedAt: null,
              deletedAt: null,
              clientId: null,
              createdAt: new Date(),
              sender: { id: String(q.data.senderId), username: "boss", displayName: null, avatarUrl: null },
            };
          },
        },
      };
      return { tx, log, writes };
    };
    const WRITES = /^(roomBan\.|fratMember\.deleteMany|frat\.update|communityMembership\.|community\.update|roomMessage\.create)/;
    const frat = rk.parseRoomKey("sq-f1")!;
    const community = rk.parseRoomKey("c-M1")!;
    const collection = rk.parseRoomKey("col-c1")!;
    const allEligible = { asked: new Set(["creator", "a", "b", "c"]), isEligible: () => true };
    const noBadges = { asked: new Set<string>(), isEligible: () => false };
    const run = (
      r: ReturnType<typeof recorder>,
      action: "warn" | "kick" | "ban",
      ref: NonNullable<ReturnType<typeof rk.parseRoomKey>>,
      extra: Partial<Parameters<typeof mw.moderateUserInTx>[1]> = {}
    ) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mw.moderateUserInTx(r.tx as any, {
        action,
        ref,
        scope: rk.banScope(ref)!,
        roomKey: "sq-f1",
        actorId: "creator",
        target: { id: "a", username: "alice" },
        reason: "spam",
        communityId: null,
        badges: noBadges,
        ...extra,
      });
    const members = (...ids: string[]): Row[] => [
      { userId: "creator", handle: "boss", role: "FOUNDER" },
      ...ids.map((id) => ({ userId: id, handle: `h_${id}`, role: "MEMBER" as const })),
    ];

    check(
      "rosterFratOf: a Kick or Ban in a frat room names the frat; Warn, and every other room, none",
      mw.rosterFratOf(frat, "kick") === "f1" && mw.rosterFratOf(frat, "ban") === "f1" &&
        mw.rosterFratOf(frat, "warn") === null && mw.rosterFratOf(community, "ban") === null
    );

    const ok = recorder({ roster: { creatorId: "creator", payoutsEnabled: false, members: members("a", "b", "c") }, fratRemoved: 1 });
    const okOut = await run(ok, "ban", frat);
    check(
      "frat Ban: lock frat-roster:<id> FIRST, the roster read UNDER it, then the RoomBan, the MEMBER-row removal, the notice — in that order",
      eq(ok.log, ["lock frat-roster:f1", "frat.findUnique", "roomBan.upsert", "fratMember.deleteMany", "roomMessage.create ban"]),
      ok.log.join(" → ")
    );
    check(
      "…answering ok with removedMember: true (a MEMBER row went), memberCount null (a frat's roster is its count), the notice {kind, actor, target, body}",
      okOut.ok === true && okOut.removedMember === true && okOut.memberCount === null &&
        okOut.notice.kind === "ban" && okOut.notice.senderId === "creator" && okOut.notice.targetUserId === "a" &&
        okOut.notice.body === "@alice was banned from the chat",
      JSON.stringify(okOut)
    );
    check(
      "…the removal takes only the target's MEMBER rows (never FOUNDER), the ban is LIVE (liftedAt: null) for this actor and reason",
      eq(ok.writes.find((w) => w.op === "fratMember.deleteMany")?.arg, { where: { fratId: "f1", userId: "a", role: "MEMBER" } }) &&
        eq((ok.writes.find((w) => w.op === "roomBan.upsert")?.arg as { update: { liftedAt: unknown; bannedById: string; reason: string } }).update.liftedAt, null) &&
        (ok.writes.find((w) => w.op === "roomBan.upsert")?.arg as { create: unknown }) !== undefined &&
        eq((ok.writes.find((w) => w.op === "roomBan.upsert")?.arg as { create: unknown }).create, { scope: "frat:f1", userId: "a", bannedById: "creator", reason: "spam" })
    );

    // THE RACE: the owner's screen (and any read before the lock) saw
    // founder + a + b. A roster save dropping b committed before the lock was
    // granted, so the read UNDER the lock finds founder + a. Kicking a now
    // would leave the founder alone — judged on what the lock sees, it is
    // refused, and nothing is written.
    const raced = recorder({ roster: { creatorId: "creator", payoutsEnabled: false, members: members("a") }, fratRemoved: 1 });
    const racedOut = await run(raced, "kick", frat);
    check(
      "a roster save landing before the lock is what the rules judge: Kick → 400 NEED_ONE_MEMBER on the roster read UNDER the lock",
      eq(racedOut, { ok: false, status: 400, error: "NEED_ONE_MEMBER" }),
      JSON.stringify(racedOut)
    );
    check(
      "…and the refusal writes NOTHING: only the lock and the roster read ran",
      eq(raced.log, ["lock frat-roster:f1", "frat.findUnique"]) && raced.writes.length === 0,
      raced.log.join(" → ")
    );
    const racedBan = recorder({ roster: { creatorId: "creator", payoutsEnabled: false, members: members("a") }, fratRemoved: 1 });
    const racedBanOut = await run(racedBan, "ban", frat);
    check(
      "…a Ban refused by the rules writes no RoomBan either (no half-done Ban)",
      eq(racedBanOut, { ok: false, status: 400, error: "NEED_ONE_MEMBER" }) && !racedBan.log.some((l) => WRITES.test(l)),
      racedBan.log.join(" → ")
    );

    const payouts = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: members("a", "b") }, fratRemoved: 1 });
    const payoutsOut = await run(payouts, "ban", frat, { badges: allEligible });
    check(
      "a payouts frat at exactly 3 verified (badges read for this roster) cannot lose one → 400 PAYOUTS_NEEDS_3_VERIFIED, nothing written",
      eq(payoutsOut, { ok: false, status: 400, error: "PAYOUTS_NEEDS_3_VERIFIED" }) && payouts.writes.length === 0,
      JSON.stringify(payoutsOut)
    );
    const payoutsOk = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: members("a", "b", "c") }, fratRemoved: 1 });
    const payoutsOkOut = await run(payoutsOk, "kick", frat, { badges: allEligible });
    check(
      "…with a 4th verified member it may (3 left), and the notice lands",
      payoutsOkOut.ok === true && payoutsOkOut.removedMember === true &&
        eq(payoutsOk.log, ["lock frat-roster:f1", "frat.findUnique", "fratMember.deleteMany", "roomMessage.create kick"]),
      payoutsOk.log.join(" → ")
    );
    // A save added d between the badge read (before the transaction) and the
    // lock: the badges were read for a roster without d.
    const changed = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: members("a", "b", "c", "d") }, fratRemoved: 1 });
    const changedOut = await run(changed, "kick", frat, { badges: { asked: new Set(["creator", "a", "b", "c"]), isEligible: () => true } });
    check(
      "badges read for a DIFFERENT roster (a bound seat never asked about) are never counted → 409 ROSTER_CHANGED, nothing written — even when the count would pass",
      eq(changedOut, { ok: false, status: 409, error: "ROSTER_CHANGED" }) && changed.writes.length === 0,
      JSON.stringify(changedOut)
    );
    const unbound = recorder({
      roster: { creatorId: "creator", payoutsEnabled: true, members: [...members("a", "b", "c"), { userId: null, handle: "pre", role: "MEMBER" }] },
      fratRemoved: 1,
    });
    check(
      "…an UNBOUND seat needs no badges (it counts only through the cast's attestation)",
      (await run(unbound, "kick", frat, { badges: allEligible })).ok === true
    );

    const notOn = recorder({ roster: { creatorId: "creator", payoutsEnabled: false, members: members("b", "c") }, fratRemoved: 0 });
    const notOnOut = await run(notOn, "kick", frat);
    check(
      "a frat Kick of someone not on the roster (as read under the lock) → 409 NOT_A_MEMBER before any write",
      eq(notOnOut, { ok: false, status: 409, error: "NOT_A_MEMBER" }) && eq(notOn.log, ["lock frat-roster:f1", "frat.findUnique"]),
      notOn.log.join(" → ")
    );
    const banNon = recorder({ roster: { creatorId: "creator", payoutsEnabled: false, members: members("b") }, fratRemoved: 0 });
    const banNonOut = await run(banNon, "ban", frat);
    check(
      "a frat Ban of a non-member still stands (it stops them being seated), answering removedMember: false",
      banNonOut.ok === true && banNonOut.removedMember === false &&
        eq(banNon.log, ["lock frat-roster:f1", "frat.findUnique", "roomBan.upsert", "fratMember.deleteMany", "roomMessage.create ban"]),
      banNon.log.join(" → ")
    );
    const gone = recorder({ roster: null });
    check("a frat that is gone under the lock → 404 NOT_FOUND, nothing written", eq(await run(gone, "ban", frat), { ok: false, status: 404, error: "NOT_FOUND" }) && gone.writes.length === 0);

    const cKick = recorder({ communityRemoved: 1 });
    const cKickOut = await run(cKick, "kick", community, { communityId: "com1" });
    check(
      "community Kick: lock room-ban:<scope>:<target> first, no roster read, the shared membership removal (−1), the notice; removedMember: true",
      cKickOut.ok === true && cKickOut.removedMember === true &&
        eq(cKick.log, ["lock room-ban:community:M1:a", "communityMembership.deleteMany", "community.update", "roomMessage.create kick"]),
      cKick.log.join(" → ")
    );
    // Added 2026-10-21 (review MA-1: the owner's header took -1 off a count
    // up to one poll old; the transaction already had the server's number).
    check(
      "…answering memberCount: the count the −1 itself answered (Community.memberCount after the decrement, under its row lock) — ABSOLUTE, the owner's header takes it as is",
      cKickOut.ok === true && cKickOut.memberCount === 9,
      JSON.stringify(cKickOut.ok === true ? { removedMember: cKickOut.removedMember, memberCount: cKickOut.memberCount } : cKickOut)
    );
    const cBanMember = recorder({ communityRemoved: 1 });
    const cBanMemberOut = await run(cBanMember, "ban", community, { communityId: "com1" });
    check(
      "…a community Ban of a member: the ban, the −1, the notice; removedMember: true and that −1's memberCount",
      cBanMemberOut.ok === true && cBanMemberOut.removedMember === true && cBanMemberOut.memberCount === 9 &&
        eq(cBanMember.log, ["lock room-ban:community:M1:a", "roomBan.upsert", "communityMembership.deleteMany", "community.update", "roomMessage.create ban"]),
      cBanMember.log.join(" → ")
    );
    const cNone = recorder({ communityRemoved: 0 });
    const cNoneOut = await run(cNone, "kick", community, { communityId: "com1" });
    check(
      "…a community Kick that removed nobody did not happen → 409 NOT_A_MEMBER, no notice",
      eq(cNoneOut, { ok: false, status: 409, error: "NOT_A_MEMBER" }) && !cNone.log.some((l) => l.startsWith("roomMessage.create")),
      cNone.log.join(" → ")
    );
    const cBan = recorder({ communityRemoved: 0 });
    const cBanOut = await run(cBan, "ban", community, { communityId: "com1" });
    check(
      "…a community Ban of a non-member: the ban, no −1, the notice; removedMember: false, memberCount null (no membership went — never the unmoved count's read)",
      cBanOut.ok === true && cBanOut.removedMember === false && cBanOut.memberCount === null &&
        eq(cBan.log, ["lock room-ban:community:M1:a", "roomBan.upsert", "communityMembership.deleteMany", "community.findUnique", "roomMessage.create ban"]),
      cBan.log.join(" → ")
    );
    const colBan = recorder({});
    const colBanOut = await run(colBan, "ban", collection);
    check(
      "collection Ban: the lock, the ban alone (no membership to remove), the notice; removedMember: false, memberCount null",
      colBanOut.ok === true && colBanOut.removedMember === false && colBanOut.memberCount === null &&
        eq(colBan.log, ["lock room-ban:collection:c1:a", "roomBan.upsert", "roomMessage.create ban"]),
      colBan.log.join(" → ")
    );
    const warn = recorder({ roster: { creatorId: "creator", payoutsEnabled: false, members: members("a") } });
    const warnOut = await run(warn, "warn", frat);
    check(
      "Warn: no lock, no roster read, no rules (it removes nobody) — the notice alone; removedMember: false, memberCount null",
      warnOut.ok === true && warnOut.removedMember === false && warnOut.memberCount === null && eq(warn.log, ["roomMessage.create warn"]),
      warn.log.join(" → ")
    );

    // ── Unban ──
    const un = recorder({ liveBans: 1 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const unOut = await mw.unbanInTx(un.tx as any, { scope: "frat:f1", roomKey: "sq-f1", actorId: "creator", user: { id: "a", username: "alice" } });
    const lift = un.writes.find((w) => w.op === "roomBan.updateMany")?.arg as { where: unknown; data: { liftedAt: unknown } } | undefined;
    check(
      "Unban: lifts the LIVE row (liftedAt: null → now), then writes the notice — the same transaction",
      eq(un.log, ["roomBan.updateMany", "roomMessage.create unban"]) &&
        eq(lift?.where, { scope: "frat:f1", userId: "a", liftedAt: null }) && lift?.data.liftedAt instanceof Date,
      un.log.join(" → ")
    );
    check(
      "…the notice is {kind: \"unban\", senderId: actor, targetUserId: the unbanned user, body \"@x was unbanned\"}",
      !!unOut && unOut.kind === "unban" && unOut.senderId === "creator" && unOut.targetUserId === "a" &&
        unOut.body === "@alice was unbanned" && unOut.roomKey === "sq-f1",
      JSON.stringify(unOut)
    );
    const unNone = recorder({ liveBans: 0 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const unNoneOut = await mw.unbanInTx(unNone.tx as any, { scope: "frat:f1", roomKey: "sq-f1", actorId: "creator", user: { id: "a", username: "alice" } });
    check(
      "…no live ban → null (the route's 404), and no notice is written",
      unNoneOut === null && eq(unNone.log, ["roomBan.updateMany"]),
      unNone.log.join(" → ")
    );
    check(
      "…and a RoomBan row is never deleted, by any verb",
      ![ok, raced, racedBan, payouts, payoutsOk, changed, unbound, notOn, banNon, gone, cKick, cNone, cBan, colBan, warn, un, unNone]
        .some((r) => r.log.some((l) => l === "roomBan.delete" || l === "roomBan.deleteMany"))
    );

    // ── Leave (DELETE /api/frats/[id]/members) ──
    // Added 2026-10-20 (moderation gaps review, R1-server-1): the payouts
    // correction used to be a second commit, outside the lock, after the
    // removal — a board read between the two showed the roster without the
    // leaver beside payouts still on. Now it is judged under the lock and
    // written in the SAME transaction as the removal, or nothing is written.
    const lrows = (...ids: string[]): Row[] => [
      { id: "m_creator", userId: "creator", handle: "boss", role: "FOUNDER" },
      ...ids.map((id) => ({ id: `m_${id}`, userId: id, handle: `h_${id}`, role: "MEMBER" as const })),
    ];
    const leave = (
      r: ReturnType<typeof recorder>,
      leaver: { id: string; username: string } = { id: "a", username: "alice" },
      badges: { asked: ReadonlySet<string>; isEligible: (uid: string) => boolean } = noBadges
    ) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mw.leaveFratInTx(r.tx as any, { fratId: "f1", leaver, badges });
    const lv = recorder({ roster: { creatorId: "creator", payoutsEnabled: false, members: lrows("a", "b") }, fratRemoved: 1 });
    const lvOut = await leave(lv);
    check(
      "Leave: lock frat-roster:<id> FIRST, the roster read UNDER it, then the removal — of exactly the rows judged (by id)",
      eq(lv.log, ["lock frat-roster:f1", "frat.findUnique", "fratMember.deleteMany"]) &&
        eq(lv.writes.find((w) => w.op === "fratMember.deleteMany")?.arg, { where: { fratId: "f1", id: { in: ["m_a"] } } }) &&
        eq(lvOut, { ok: true, left: 1, payoutsCleared: false }),
      `${lv.log.join(" → ")} ${JSON.stringify(lvOut)}`
    );
    const lvLate = recorder({
      roster: { creatorId: "creator", payoutsEnabled: false, members: [...lrows("b"), { id: "m_pre", userId: null, handle: "late_signup", role: "MEMBER" }] },
      fratRemoved: 1,
    });
    await leave(lvLate, { id: "u-late", username: "Late_Signup" });
    check(
      "…an unbound row named for the caller's own username is theirs to leave (the person named before they signed up)",
      eq(lvLate.writes.find((w) => w.op === "fratMember.deleteMany")?.arg, { where: { fratId: "f1", id: { in: ["m_pre"] } } })
    );
    const lvDrop = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: lrows("a", "b") }, fratRemoved: 1 });
    const lvDropOut = await leave(lvDrop, { id: "a", username: "alice" }, allEligible);
    check(
      "a payouts frat a Leave drops below 3 verified: the Leave goes through and payouts switch OFF — the removal and the flag in ONE transaction, the flag after the removal",
      eq(lvDrop.log, ["lock frat-roster:f1", "frat.findUnique", "fratMember.deleteMany", "frat.update"]) &&
        eq(lvDrop.writes.find((w) => w.op === "frat.update")?.arg, { where: { id: "f1" }, data: { payoutsEnabled: false } }) &&
        eq(lvDropOut, { ok: true, left: 1, payoutsCleared: true }),
      `${lvDrop.log.join(" → ")} ${JSON.stringify(lvDropOut)}`
    );
    const lvKeep = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: lrows("a", "b", "c") }, fratRemoved: 1 });
    const lvKeepOut = await leave(lvKeep, { id: "c", username: "carol" }, allEligible);
    check(
      "…one that still has 3 verified after it keeps payouts (no flag write)",
      eq(lvKeep.log, ["lock frat-roster:f1", "frat.findUnique", "fratMember.deleteMany"]) && eq(lvKeepOut, { ok: true, left: 1, payoutsCleared: false }),
      lvKeep.log.join(" → ")
    );
    const lvSmall = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: lrows("a") }, fratRemoved: 1 });
    const lvSmallOut = await leave(lvSmall, { id: "a", username: "alice" }, allEligible);
    check(
      "…and one a Leave takes below MIN_MEMBERS switches payouts off too (the rule the roster edit enforces) — never refusing the Leave",
      lvSmallOut.ok === true && lvSmallOut.payoutsCleared === true && lvSmall.log.at(-1) === "frat.update",
      lvSmall.log.join(" → ")
    );
    const lvChanged = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: lrows("a", "b", "c", "d") }, fratRemoved: 1 });
    const lvChangedOut = await leave(lvChanged, { id: "a", username: "alice" }, { asked: new Set(["creator", "a", "b", "c"]), isEligible: () => true });
    check(
      "badges read for a DIFFERENT roster (a save seated d after the read) are never counted → 409 ROSTER_CHANGED, NOTHING written (no removal, no flag)",
      eq(lvChangedOut, { ok: false, status: 409, error: "ROSTER_CHANGED" }) && lvChanged.writes.length === 0 &&
        eq(lvChanged.log, ["lock frat-roster:f1", "frat.findUnique"]),
      lvChanged.log.join(" → ")
    );
    const lvNot = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: lrows("b") }, fratRemoved: 0 });
    const lvCreator = recorder({ roster: { creatorId: "creator", payoutsEnabled: false, members: lrows("a") }, fratRemoved: 1 });
    const lvGone = recorder({ roster: null });
    const lvRace = recorder({ roster: { creatorId: "creator", payoutsEnabled: true, members: lrows("a", "b") }, fratRemoved: 0 });
    check(
      "Leave's own refusals are unchanged and write nothing: 404 NOT_A_MEMBER (no row of theirs under the lock), 409 CREATOR_CANNOT_LEAVE, 404 NOT_FOUND",
      eq(await leave(lvNot), { ok: false, status: 404, error: "NOT_A_MEMBER" }) && lvNot.writes.length === 0 &&
        eq(await leave(lvCreator, { id: "creator", username: "boss" }), { ok: false, status: 409, error: "CREATOR_CANNOT_LEAVE" }) && lvCreator.writes.length === 0 &&
        eq(await leave(lvGone), { ok: false, status: 404, error: "NOT_FOUND" }) && lvGone.writes.length === 0
    );
    check(
      "…and a removal that removed nothing is NOT_A_MEMBER with no flag written — the flag never changes without the removal",
      eq(await leave(lvRace, { id: "a", username: "alice" }, allEligible), { ok: false, status: 404, error: "NOT_A_MEMBER" }) &&
        !lvRace.log.includes("frat.update"),
      lvRace.log.join(" → ")
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  section("§F4  The frat readers: one read-only REPEATABLE READ snapshot (executed, stubbed prisma)");
  {
    const { prisma } = await import("../src/lib/prisma");
    const { Prisma } = await import("@prisma/client");
    const read = await import("../src/lib/frats/read");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = prisma as any;
    const realTx = p.$transaction;
    const realFrat = p.frat;
    const txOpts: unknown[] = [];
    const log: string[] = [];
    const args: unknown[] = [];
    let outside = 0;
    const tx = {
      $executeRaw: async (strings: TemplateStringsArray) => {
        log.push(strings.join("$"));
        return 0;
      },
      frat: {
        findMany: async (q: unknown) => {
          log.push("tx.frat.findMany");
          args.push(q);
          return [];
        },
        findUnique: async (q: unknown) => {
          log.push("tx.frat.findUnique");
          args.push(q);
          return null;
        },
      },
    };
    p.$transaction = async (fn: (t: unknown) => Promise<unknown>, opts?: unknown) => {
      txOpts.push(opts);
      log.push("BEGIN");
      const r = await fn(tx);
      log.push("COMMIT");
      return r;
    };
    p.frat = new Proxy(
      {},
      {
        get: () => async () => {
          outside += 1;
          return null;
        },
      }
    );
    try {
      await read.readFratBoard({ creatorId: "u1" });
      // Updated on purpose 2026-10-20 (R1-server-2): the plain reads these
      // replaced waited up to the pool's 10 s for a connection with no total
      // cap; Prisma's interactive defaults (2 s / 5 s) would fail them fast.
      check(
        "readFratBoard: ONE transaction at REPEATABLE READ, waiting as long as the plain read did (maxWait 10 s, timeout 10 s — never Prisma's 2 s / 5 s defaults)",
        txOpts.length === 1 &&
          eq(txOpts[0], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 10_000, timeout: 10_000 }) &&
          Prisma.TransactionIsolationLevel.RepeatableRead === "RepeatableRead",
        JSON.stringify(txOpts)
      );
      check(
        "…READ ONLY set as its first statement (a SET takes no snapshot), then the board read — all inside it",
        eq(log, ["BEGIN", "SET TRANSACTION READ ONLY", "tx.frat.findMany", "COMMIT"]),
        log.join(" → ")
      );
      check(
        "…the board query itself unchanged: the caller's where, the roster include, newest first, 200",
        eq(args[0], { where: { creatorId: "u1" }, include: read.FRAT_ROSTER_INCLUDE, orderBy: { createdAt: "desc" }, take: 200 }) &&
          eq(read.FRAT_ROSTER_INCLUDE, {
            members: {
              include: { user: { select: { username: true, displayName: true, avatarUrl: true } } },
              orderBy: { createdAt: "asc" },
            },
          }),
        JSON.stringify(args[0])
      );
      log.length = 0;
      txOpts.length = 0;
      await read.readFratWithRoster("sq-x");
      check(
        "readFratWithRoster: the same snapshot (REPEATABLE READ, READ ONLY first), one frat with the same include",
        eq(txOpts, [{ isolationLevel: "RepeatableRead", maxWait: 10000, timeout: 10000 }]) &&
          eq(log, ["BEGIN", "SET TRANSACTION READ ONLY", "tx.frat.findUnique", "COMMIT"]) &&
          eq(args[1], { where: { id: "sq-x" }, include: read.FRAT_ROSTER_INCLUDE }),
        log.join(" → ")
      );
      check("…and neither ever reads through the shared client outside the transaction", outside === 0);
    } finally {
      p.$transaction = realTx;
      p.frat = realFrat;
    }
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
      // Updated on purpose 2026-10-21 (other viewers' member counts, review
      // MC-1..MC-4): every granted access carries memberCount — the
      // community row's own column, null for every other kind (executed in
      // verify-honest-actions §H27).
      check(
        "the open kinds (m- / p-) return before any ban lookup, with no owner (and no member count)",
        /if \(ref\.kind === "market" \|\| ref\.kind === "presale"\) \{\s*return \{ ok: true, admin: false, ownerId: null, communityId: null, memberCount: null \};\s*\}/.test(raText)
      );
      const communityFind = callsTo(ra, sf, "prisma.community.findFirst")[0];
      const communitySelect = prop(communityFind?.arguments[0], "select")?.initializer;
      let grantedInit: Node;
      walkAst(ra, (n) => {
        if (ts.isVariableDeclaration(n) && n.name.getText(sf) === "granted") grantedInit = n.initializer;
      });
      const literalGrants: Node[] = [];
      walkAst(ra, (n) => {
        if (
          ts.isReturnStatement(n) && n.expression && ts.isObjectLiteralExpression(n.expression) &&
          prop(n.expression, "ok")?.initializer?.getText(sf) === "true"
        ) {
          literalGrants.push(n.expression);
        }
      });
      check(
        "resolveAccess: every granted access carries memberCount — a community's own Community.memberCount, selected WITH the row it already loads (one community read, no extra query), null for the open / collection / frat kinds",
        prop(communitySelect, "memberCount")?.initializer?.getText(sf) === "true" &&
          prop(grantedInit, "memberCount")?.initializer?.getText(sf) === "community.memberCount" &&
          literalGrants.length === 3 &&
          literalGrants.every((o) => prop(o, "memberCount")?.initializer?.getText(sf) === "null") &&
          callsTo(ra, sf, /^prisma\.community\./).length === 1 &&
          /communityId: string \| null;\s*memberCount: number \| null;\s*\}/.test(code),
        `select ${prop(communitySelect, "memberCount")?.initializer?.getText(sf)}, granted ${prop(grantedInit, "memberCount")?.initializer?.getText(sf)}, ${literalGrants.length} literal grants`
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
      const pageJson = callsTo(get, sf, "NextResponse.json")
        .map((c: Node) => c.arguments[0])
        .find((o: Node) => !!prop(o, "messages"));
      check(
        "GET: every page answers the room's memberCount (access.memberCount — absolute, for every reader resolveAccess let in; null outside a community), beside admin and messages",
        prop(pageJson, "memberCount")?.initializer?.getText(sf) === "access.memberCount" &&
          prop(pageJson, "admin")?.initializer?.getText(sf) === "access.admin" &&
          prop(pageJson, "ok")?.initializer?.getText(sf) === "true",
        pageJson?.getText(sf)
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
      const unbanAt = pt.indexOf('if (request.verb === "unban") {');
      const unbanBlock = unbanAt >= 0 ? pt.slice(unbanAt, pt.indexOf("const { action, messageId, reason } = request;")) : "";
      check(
        "PATCH unban: the unbanned account read by the id sent (absent → 404), then the lift + its notice in ONE transaction (unbanInTx, §F3), nothing lifted → 404",
        /const unbanned = await prisma\.user\.findUnique\(\{\s*where: \{ id: request\.userId \},\s*select: \{ id: true, username: true \},\s*\}\);\s*if \(!unbanned\) return bad\("NOT_FOUND", 404\);/.test(unbanBlock) &&
          /const notice = await prisma\.\$transaction\(\(tx\) =>\s*unbanInTx\(tx, \{ scope, roomKey, actorId: user\.id, user: unbanned \}\)\s*\);\s*if \(!notice\) return bad\("NOT_FOUND", 404\);/.test(unbanBlock),
        unbanBlock.slice(0, 200)
      );
      check(
        "…answered {ok: true, notice} — the notice serialized like every other (kind, target {id, handle})",
        /return NextResponse\.json\(\{\s*ok: true,\s*notice: serializeMessage\(\s*notice,\s*user\.id,\s*new Map\(\[\[unbanned\.id, \{ id: unbanned\.id, handle: unbanned\.username \}\]\]\)\s*\),\s*\}\);/.test(unbanBlock)
      );
      check(
        "…and the route itself never touches a RoomBan row: the lift is unbanInTx's alone",
        !/roomBan\./.test(pt)
      );
      check(
        "PATCH: the target is the message's senderId, read on the server",
        /select: \{ roomKey: true, senderId: true, kind: true \}/.test(pt) &&
          /targetId: msg\.senderId,/.test(pt) &&
          /prisma\.user\.findUnique\(\{\s*where: \{ id: msg\.senderId \}/.test(pt) &&
          /if \(refusal\) return bad\(refusal\);/.test(pt)
      );
      const pTxCalls = callsTo(patch, sf, "prisma.$transaction");
      const peopleTx = pTxCalls.find((c) => /moderateUserInTx\(tx,/.test(c.getText(sf)));
      check(
        "PATCH: Warn / Kick / Ban run moderateUserInTx (§F3's executed order) in ONE transaction, with no isolationLevel (READ COMMITTED)",
        !!peopleTx && peopleTx.arguments.length === 1 &&
          /^\(tx\) =>\s*moderateUserInTx\(tx, \{/.test(peopleTx.arguments[0].getText(sf)) &&
          pTxCalls.every((c) => c.arguments.length === 1),
        peopleTx?.getText(sf).slice(0, 120)
      );
      const peopleArgs = peopleTx?.arguments[0].getText(sf) ?? "";
      check(
        "…passing the server-read target, the room's own scope / key / community, and the badges with what they were asked for",
        /action,\s*ref,\s*scope,\s*roomKey,\s*actorId: user\.id,\s*target,\s*reason,\s*communityId: access\.communityId,\s*badges: \{ asked, isEligible: \(uid\) => isSyndicateEligible\(badges\.get\(uid\) \?\? \[\]\) \},/.test(peopleArgs),
        peopleArgs
      );
      check(
        "PATCH: no roster rule is judged OUTSIDE the transaction — the route reads no roster role, and calls no rule",
        !/rosterRuleViolation\(|rosterAfterRemoval\(|countVerifiedSeats\(|badgesCoverSeats\(/.test(pt) &&
          !/role: true/.test(pt) &&
          !/tx\.(roomBan|fratMember|roomMessage|frat)\./.test(pt)
      );
      const preRead = pt.search(/const now = await prisma\.frat\.findUnique\(\{\s*where: \{ id: rosterFratId \},\s*select: \{ creatorId: true, payoutsEnabled: true, members: \{ select: \{ userId: true \} \} \},\s*\}\);/);
      const badgeRead = pt.search(/badges = await getBadgesForUsers\(ids\);\s*asked = new Set\(ids\);/);
      check(
        "PATCH: the one read before the transaction is a payouts frat's badges — for every bound account (the creator too), recorded as `asked` with the very ids it read",
        preRead > 0 && badgeRead > preRead && badgeRead < pt.indexOf("moderateUserInTx(") &&
          /const ids = \[\s*\.\.\.new Set\(\[now\.creatorId, \.\.\.now\.members\.flatMap\(\(r\) => \(r\.userId \? \[r\.userId\] : \[\]\)\)\]\),\s*\];/.test(pt) &&
          /const rosterFratId = rosterFratOf\(ref, action\);/.test(pt) && /if \(now\.payoutsEnabled\) \{/.test(pt),
        `preRead ${preRead}, badgeRead ${badgeRead}`
      );
      check(
        "PATCH: a refusal from the transaction answers its own code and status; ok answers {ok, action, notice, removedMember, memberCount} — the count the transaction's own removal left",
        /if \(!outcome\.ok\) return bad\(outcome\.error, outcome\.status\);/.test(pt) &&
          /ok: true,\s*action,\s*notice: serializeMessage\(\s*outcome\.notice,[\s\S]*?\),\s*removedMember: outcome\.removedMember,\s*memberCount: outcome\.memberCount,\s*\}\);/.test(pt)
      );

      // ── the transaction bodies' text, beside §F3's execution of them ──
      const MW = "src/lib/rooms/moderationWrites.ts";
      const mwsf = parse(MW);
      const mu = fnNamed(mwsf, "moderateUserInTx");
      const ub = fnNamed(mwsf, "unbanInTx");
      const mt = mu ? stripComments(mu.getText(mwsf), "moderateUserInTx") : "";
      const at = (needle: string) => mt.indexOf(needle);
      const lockAt = at("await takeRoomLock(");
      const readAt = at("await tx.frat.findUnique(");
      const coverAt = at("badgesCoverSeats(after.seats, m.badges.asked)");
      const ruleAt = at("rosterRuleViolation(");
      const upsertAt = at("tx.roomBan.upsert(");
      const leaveAt = at("removeCommunityMembership(tx,");
      const rosterAt = at("tx.fratMember.deleteMany(");
      const noticeAt = at("tx.roomMessage.create(");
      check(
        `${MW}: the lock, then the roster read and its rules, then the RoomBan, then the removal, then the notice`,
        !!mu && lockAt > 0 && lockAt < readAt && readAt < coverAt && coverAt < ruleAt && ruleAt < upsertAt &&
          upsertAt < leaveAt && upsertAt < rosterAt && leaveAt < noticeAt && rosterAt < noticeAt,
        `lock ${lockAt}, read ${readAt}, cover ${coverAt}, rule ${ruleAt}, upsert ${upsertAt}, leave ${leaveAt}, roster ${rosterAt}, notice ${noticeAt}`
      );
      const firstWrite = Math.min(...[upsertAt, leaveAt, rosterAt, noticeAt].filter((n) => n > 0));
      const refusalsBeforeWrite = [...mt.matchAll(/return \{ ok: false, status: \d+, error: [^}]+\}/g)];
      check(
        "…every refusal but Kick's NOT_A_MEMBER-after-removal returns before the first write (a Kick writes nothing before its removal)",
        refusalsBeforeWrite.length === 5 &&
          refusalsBeforeWrite.filter((r) => (r.index ?? 0) > firstWrite).length === 1 &&
          /if \(action === "kick" && !removedMember\) \{\s*return \{ ok: false, status: 409, error: "NOT_A_MEMBER" \};\s*\}/.test(mt),
        refusalsBeforeWrite.map((r) => `${r.index}:${r[0]}`).join(" | ")
      );
      check(
        "…the roster read under the lock is the one the rules judge: rosterAfterRemoval(frat.members, frat.creatorId, target.id) on the transaction's own read",
        /const frat = await tx\.frat\.findUnique\(\{\s*where: \{ id: fratId \},/.test(mt) &&
          /const after = rosterAfterRemoval\(frat\.members, frat\.creatorId, target\.id\);/.test(mt) &&
          /verified = countVerifiedSeats\(after\.seats, m\.badges\.isEligible\);/.test(mt) &&
          /if \(rule\) return \{ ok: false, status: 400, error: rule \};/.test(mt) &&
          /if \(!badgesCoverSeats\(after\.seats, m\.badges\.asked\)\) \{\s*return \{ ok: false, status: 409, error: "ROSTER_CHANGED" \};\s*\}/.test(mt)
      );
      check(
        "…a ban upsert makes the row LIVE (liftedAt: null) with the actor and the reason; the removal takes only MEMBER rows",
        /update: \{ liftedAt: null, bannedById: m\.actorId, reason: m\.reason, createdAt: new Date\(\) \}/.test(mt) &&
          /create: \{ scope, userId: target\.id, bannedById: m\.actorId, reason: m\.reason \}/.test(mt) &&
          /where: \{ fratId: ref\.fratId, userId: target\.id, role: "MEMBER" \}/.test(mt)
      );
      check(
        "…removedMember is exactly the removal's own answer (left.removed / off.count > 0), memberCount the community removal's count and only when it removed someone (null otherwise), and the notice is {kind, actor, target, noticeBody}",
        /removedMember = left\.removed;\s*if \(left\.removed\) memberCount = left\.memberCount;/.test(mt) && /removedMember = off\.count > 0;/.test(mt) &&
          /let memberCount: number \| null = null;/.test(mt) && (mt.match(/memberCount = /g) ?? []).length === 1 &&
          /senderId: m\.actorId,\s*body: noticeBody\(action, target\.username\),\s*kind: action,\s*targetUserId: target\.id,/.test(mt) &&
          /return \{ ok: true, notice, removedMember, memberCount \};/.test(mt) &&
          /\| \{ ok: true; notice: NoticeRow; removedMember: boolean; memberCount: number \| null \}/.test(read(MW))
      );
      const ut = ub ? stripComments(ub.getText(mwsf), "unbanInTx") : "";
      check(
        `${MW} unbanInTx: liftedAt = now on the LIVE row only, then the "unban" notice — never a delete`,
        /tx\.roomBan\.updateMany\(\{\s*where: \{ scope: u\.scope, userId: u\.user\.id, liftedAt: null \},\s*data: \{ liftedAt: new Date\(\) \},\s*\}\);\s*if \(lifted\.count === 0\) return null;/.test(ut) &&
          /body: noticeBody\("unban", u\.user\.username\),\s*kind: "unban",\s*targetUserId: u\.user\.id,/.test(ut) &&
          ut.indexOf("tx.roomBan.updateMany(") < ut.indexOf("tx.roomMessage.create(")
      );
    }

    const allSrc = [
      ROOMS,
      "src/app/api/rooms/[roomKey]/bans/route.ts",
      "src/lib/rooms/bans.ts",
      "src/lib/rooms/moderationWrites.ts",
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
    // Updated on purpose 2026-10-20 (R1-server-1): the payouts count moved
    // under the roster lock, onto the seats the edit writes (§H1), and Leave
    // judges through rosterAfterLeave + the shared rules (§F3).
    check(
      `${MEMBERS}: the roster edit and Leave read the shared rules (MIN_MEMBERS, the payouts count, badge coverage) — one copy, not two`,
      /from "@\/lib\/frats\/roster"/.test(members) &&
        /if \(!meetsMinMembers\(handles\.length \+ 1\)\) return bad\("NEED_ONE_MEMBER", 422\);/.test(members) &&
        /if \(!meetsPayoutsRule\(countVerifiedSeats\(seats, isEligible\)\)\) \{\s*return \{\s*ok: false as const,\s*status: 422,\s*body: \{ ok: false, error: "PAYOUTS_NEEDS_3_VERIFIED" \},\s*\};\s*\}/.test(members) &&
        !/const MIN_MEMBERS\s*=/.test(members) && !/isVerifiedHandle|PAYOUT_MIN_VERIFIED/.test(members)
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
      const stale = at(/if \(!plan\.ok\) \{\s*return \{\s*ok: false as const,\s*status: 409,\s*body: \{ ok: false, error: plan\.error, handles: plan\.handles \},\s*\};\s*\}/);
      // Updated on purpose 2026-10-20 (R1-server-1): the payouts rule is
      // judged here too — under the lock, on the seats this edit writes (the
      // plan's, prior bindings kept), against badges read before the
      // transaction, coverage-checked.
      const payoutsFlag = at(/if \(frat\.payoutsEnabled\) \{\s*const live = await tx\.frat\.findUnique\(\{\s*where: \{ id \},\s*select: \{ payoutsEnabled: true \},\s*\}\);\s*if \(live\?\.payoutsEnabled\) \{/);
      const seatsAt = at(/const seats = \[\{ userId: frat\.creatorId, handle: founderHandle \}, \.\.\.plan\.seats\];/);
      const changed = at(/if \(!badgesCoverSeats\(seats, asked\)\) \{\s*return \{\s*ok: false as const,\s*status: 409,\s*body: \{ ok: false, error: "ROSTER_CHANGED" \},\s*\};\s*\}/);
      const payoutsRule = at(/if \(!meetsPayoutsRule\(countVerifiedSeats\(seats, isEligible\)\)\) \{\s*return \{\s*ok: false as const,\s*status: 422,/);
      const banRead = at(/if \(checkBans\) \{\s*const banned = await liveBansAmong\(\s*tx,\s*scope,/);
      const banHit = at(/if \(hit\) \{\s*return \{\s*ok: false as const,\s*status: 409,\s*body: \{ ok: false, error: "MEMBER_BANNED", handle: hit\.handle \},\s*\};\s*\}/);
      const del = t.indexOf("tx.fratMember.deleteMany(");
      const create = t.indexOf("tx.fratMember.createMany(");
      check(
        "…then, in order and all under it: the roster as it stands, the plan (ROSTER_STALE), the payouts rule on the plan's seats (ROSTER_CHANGED, PAYOUTS_NEEDS_3_VERIFIED), the ban re-read (MEMBER_BANNED), and only then the replace-all",
        prior > 0 && prior < plan && plan < stale && stale < payoutsFlag && payoutsFlag < seatsAt && seatsAt < changed &&
          changed < payoutsRule && payoutsRule < banRead && banRead < banHit && banHit < del && del < create,
        `prior ${prior}, plan ${plan}, stale ${stale}, payouts ${payoutsFlag}, seats ${seatsAt}, changed ${changed}, rule ${payoutsRule}, banRead ${banRead}, banHit ${banHit}, delete ${del}, create ${create}`
      );
      const preTx = pt.slice(0, pt.indexOf("prisma.$transaction("));
      check(
        "…the payouts badges are read BEFORE the transaction (never on the shared client while it holds the lock), for the founder, every submitted handle's account and every binding on the roster now — and no payouts decision is made outside it",
        /if \(frat\.payoutsEnabled\) \{\s*const ids = \[\s*\.\.\.new Set\(\[\s*user\.id,\s*\.\.\.idByHandle\.values\(\),\s*\.\.\.frat\.members\.flatMap\(\(r\) => \(r\.userId \? \[r\.userId\] : \[\]\)\),\s*\]\),\s*\];\s*badgeMap = await getBadgesForUsers\(ids\);\s*asked = new Set\(ids\);\s*\}/.test(preTx) &&
          !/meetsPayoutsRule|countVerifiedSeats|PAYOUTS_NEEDS_3_VERIFIED/.test(preTx) &&
          !/getBadgesForUsers/.test(t)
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
        "…a refusal answers its own status (409 ROSTER_STALE / ROSTER_CHANGED / MEMBER_BANNED, 422 PAYOUTS_NEEDS_3_VERIFIED) with its body and writes nothing (it returns before the delete)",
        /if \(!result\.ok\) return NextResponse\.json\(result\.body, \{ status: result\.status \}\);/.test(pt)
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
      // Updated on purpose 2026-10-20 (R1-server-1): Leave's body is
      // leaveFratInTx (executed in §F3) — the lock first, the payouts
      // correction in the SAME commit as the removal.
      const txs = callsTo(mdel, msf, "prisma.$transaction");
      const cb = txs[0]?.arguments[0];
      const dt = stripComments(mdel.getText(msf), "members DELETE");
      check(
        `${MEMBERS} DELETE (Leave): ONE transaction, and all of it is leaveFratInTx (its first statement the roster lock — §F3)`,
        txs.length === 1 && txs[0].arguments.length === 1 && !!cb && ts.isArrowFunction(cb) &&
          /^leaveFratInTx\(tx, \{\s*fratId: id,\s*leaver: \{ id: user\.id, username: user\.username \},\s*badges: \{ asked, isEligible: \(uid\) => isSyndicateEligible\(badges\.get\(uid\) \?\? \[\]\) \},\s*\}\)$/.test(cb.body.getText(msf)),
        cb?.getText(msf)
      );
      check(
        "…nothing written outside it — the payouts flag included (no prisma.frat.update, no prisma.fratMember.deleteMany / findMany in Leave)",
        callsTo(mdel, msf, "prisma.frat.update").length === 0 &&
          callsTo(mdel, msf, "prisma.fratMember.deleteMany").length === 0 &&
          callsTo(mdel, msf, "prisma.fratMember.findMany").length === 0
      );
      check(
        "…its badges read BEFORE the transaction, for the founder and every binding on the roster now; the answer is the outcome's, `left` the rows removed",
        /if \(frat\.payoutsEnabled\) \{\s*const ids = \[\s*\.\.\.new Set\(\[frat\.creatorId, \.\.\.frat\.members\.flatMap\(\(r\) => \(r\.userId \? \[r\.userId\] : \[\]\)\)\]\),\s*\];\s*badges = await getBadgesForUsers\(ids\);\s*asked = new Set\(ids\);\s*\}/.test(dt) &&
          dt.indexOf("getBadgesForUsers(ids)") < dt.indexOf("prisma.$transaction(") &&
          /if \(!outcome\.ok\) return bad\(outcome\.error, outcome\.status\);\s*return NextResponse\.json\(\{ ok: true, left: outcome\.left \}\);/.test(dt) &&
          /if \(frat\.creatorId === user\.id\) \{\s*return bad\("CREATOR_CANNOT_LEAVE", 409\);\s*\}/.test(dt)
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
    const MW = "src/lib/rooms/moderationWrites.ts";
    const mwsf = parse(MW);
    const mu = fnNamed(mwsf, "moderateUserInTx");
    if (mu) {
      // The first statement that touches the transaction is the lock (the
      // destructuring of the request before it reads nothing).
      const stmts: Node[] = mu.body?.statements ?? [];
      const firstTx = stmts.find((st: Node) => /\btx\b/.test(stripComments(st.getText(mwsf), "stmt")));
      const firstTxText = firstTx ? stripComments(firstTx.getText(mwsf), "first").trim() : "";
      check(
        `${MW} moderateUserInTx: the FIRST statement to touch the transaction takes the lock its racing write takes — the frat's roster lock, else room-ban:<scope>:<target>`,
        /^if \(action === "kick" \|\| action === "ban"\) \{\s*await takeRoomLock\(\s*tx,\s*ref\.kind === "frat" \? fratRosterLockKey\(ref\.fratId\) : roomUserLockKey\(scope, target\.id\)\s*\);\s*\}$/.test(firstTxText) &&
          stmts.indexOf(firstTx) === 1 && /^const \{ action, ref, scope, target \} = m;$/.test(stmts[0]?.getText(mwsf) ?? ""),
        firstTxText
      );
      const t = stripComments(mu.getText(mwsf), "moderateUserInTx");
      check(
        "…before the frat roster read, the RoomBan upsert and either removal — so a roster save or Leave (which take it first too) is either wholly before the read or wholly after the commit",
        t.indexOf("takeRoomLock(") >= 0 &&
          t.indexOf("takeRoomLock(") < t.indexOf("tx.frat.findUnique(") &&
          t.indexOf("takeRoomLock(") < t.indexOf("tx.roomBan.upsert(") &&
          t.indexOf("takeRoomLock(") < t.indexOf("removeCommunityMembership(tx,") &&
          t.indexOf("takeRoomLock(") < t.indexOf("tx.fratMember.deleteMany(")
      );
      check(
        "…the frat it reads under the lock is the one it locked (rosterFratOf(ref, action) ≡ ref.fratId for a Kick / Ban, §F3)",
        /const fratId = rosterFratOf\(ref, action\);\s*if \(fratId !== null\) \{/.test(t)
      );
    } else check(`${MW}: moderateUserInTx exists`, false);

    // ── H3b. every lock-first writer stays READ COMMITTED ──
    // Under REPEATABLE READ the snapshot is taken by the lock statement
    // itself, BEFORE the wait — the read under the lock would then miss the
    // write it waited for, which is the whole race again.
    const lockFirst: [string, string][] = [
      [ROOMS, "PATCH"],
      [MEMBERS, "PATCH"],
      [MEMBERS, "DELETE"],
      [JOIN, "POST"],
    ];
    const isoAt: string[] = [];
    for (const [file, fn] of lockFirst) {
      const fsf = parse(file);
      const f = fnNamed(fsf, fn);
      for (const c of f ? callsTo(f, fsf, "prisma.$transaction") : []) {
        if (c.arguments.length !== 1 || /isolationLevel/.test(c.getText(fsf))) isoAt.push(`${file} ${fn}`);
      }
      if (!f) isoAt.push(`${file} ${fn} missing`);
    }
    check(
      "the lock-first writers (moderation PATCH, members PATCH, Leave, community Join) pass no isolationLevel — READ COMMITTED, so a read after the lock sees what the lock waited for",
      isoAt.length === 0 && !/isolationLevel|RepeatableRead|Serializable/.test(read(MW)),
      isoAt.join(" | ")
    );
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
        /const stale =\s*code === "ROSTER_STALE" \|\| code === "MEMBER_BANNED" \|\| code === "ROSTER_CHANGED";\s*const reloaded = stale \? await refreshRoster\(\) : false;\s*setMembersError\(rosterRefusalCopy\(code, data, reloaded\)\);/.test(fr) &&
        /if \(code === "ROSTER_CHANGED"\) \{\s*return `The roster changed while this was saving \(a kick, a ban or a leave\), so nothing was saved\. \$\{next\}`;\s*\}/.test(fr) &&
        /const next = reloaded\s*\?/.test(fr)
    );
    check(
      "…and Manage Members re-reads the server roster when it opens and while it stays open (a Kick in the room changes it under the panel)",
      /if \(!membersOpen \|\| !serverRoster\) return;\s*void refreshRoster\(\);\s*const timer = setInterval\(\(\) => void refreshRoster\(\), ROSTER_REFRESH_MS\);\s*return \(\) => clearInterval\(timer\);/.test(fr) &&
        /if \(!fresh \|\| savingRef\.current > 0 \|\| seq !== rosterSeqRef\.current\) return false;/.test(fr)
    );
  }

  // ─────────────────────────────────────────────────────────────────────
  section("§I  Every frat-with-roster response is one committed snapshot");
  {
    const READ = "src/lib/frats/read.ts";
    const rsf = parse(READ);
    const snap = fnNamed(rsf, "inFratSnapshot");
    const snapTx = snap ? callsTo(snap, rsf, "prisma.$transaction")[0] : undefined;
    const cb = snapTx?.arguments[0];
    const firstStmt = cb?.body && ts.isBlock(cb.body) ? cb.body.statements[0]?.getText(rsf) : "";
    check(
      `${READ}: inFratSnapshot is ONE prisma.$transaction at REPEATABLE READ (maxWait / timeout 10 s) whose first statement sets READ ONLY`,
      !!snapTx && snapTx.arguments.length === 2 &&
        snapTx.arguments[1].getText(rsf).replace(/\s+/g, " ") ===
          "{ isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 10_000, timeout: 10_000, }" &&
        firstStmt === "await tx.$executeRaw`SET TRANSACTION READ ONLY`;",
      `${snapTx?.arguments[1]?.getText(rsf)} / ${firstStmt}`
    );
    const readSrc = read(READ);
    check(
      "…and the two readers read ONLY through it (tx.frat inside inFratSnapshot, never the shared prisma.frat)",
      /export function readFratBoard\([^)]*\): Promise<FratWithMembers\[\]> \{\s*return inFratSnapshot\(\(tx\) =>\s*tx\.frat\.findMany\(\{/.test(readSrc) &&
        /export function readFratWithRoster\(id: string\): Promise<FratWithMembers \| null> \{\s*return inFratSnapshot\(\(tx\) =>\s*tx\.frat\.findUnique\(\{ where: \{ id \}, include: FRAT_ROSTER_INCLUDE \}\)\s*\);/.test(readSrc) &&
        !/prisma\.frat\b/.test(readSrc)
    );

    const BOARD = "src/app/api/frats/route.ts";
    const bsf = parse(BOARD);
    const bget = fnNamed(bsf, "GET");
    const bgetText = bget ? stripComments(bget.getText(bsf), "frats GET") : "";
    check(
      `${BOARD} GET (the Frats board, and ?mine=1 for the chats dropdown): its one read is readFratBoard(where), answered {ok, frats: frats.map(serializeFrat)} as before`,
      !!bget && callsTo(bget, bsf, "readFratBoard").length === 1 &&
        /const frats = await readFratBoard\(where\);\s*return NextResponse\.json\(\{ ok: true, frats: frats\.map\(serializeFrat\) \}\);/.test(bgetText) &&
        !/prisma\./.test(bgetText),
      bgetText.slice(-260)
    );
    check(
      "…?mine=1 still narrows to the caller's founded-or-member frats",
      /where = \{\s*OR: \[\{ creatorId: user\.id \}, \{ members: \{ some: \{ userId: user\.id \} \} \}\],\s*\};/.test(bgetText)
    );
    const ONE = "src/app/api/frats/[id]/route.ts";
    const one = read(ONE);
    check(
      `${ONE} (the room header, FratRoom): readFratWithRoster(id), answered {ok, frat: serializeFrat(frat)} as before`,
      /const frat = await readFratWithRoster\(id\);/.test(one) &&
        /return NextResponse\.json\(\{ ok: true, frat: serializeFrat\(frat\) \}\);/.test(one) && !/prisma\./.test(one)
    );
    const PROFILE = "src/app/(app)/sq/[id]/profile/page.tsx";
    const profile = read(PROFILE);
    check(
      `${PROFILE}: readFratWithRoster(id) too`,
      /const frat = id\.length <= 128 \? await readFratWithRoster\(id\) : null;/.test(profile) && !/prisma\./.test(profile)
    );

    // Nothing in src reads a frat WITH its members through the shared client:
    // any find* on prisma.frat whose arguments include members is a second,
    // un-snapshotted copy of the board's read. (Writes that answer with the
    // roster — create, link, the members PATCH under its lock — are not
    // reads the board ranks on.)
    const { readdirSync, statSync } = await import("node:fs");
    const offenders: string[] = [];
    const walkDir = (dir: string) => {
      for (const name of readdirSync(join(ROOT, dir))) {
        const rel = `${dir}/${name}`;
        if (statSync(join(ROOT, rel)).isDirectory()) {
          if (name !== "node_modules") walkDir(rel);
        } else if (/\.(ts|tsx)$/.test(name) && /\bfrat\.find/.test(raw(rel))) {
          const fsf = parse(rel);
          for (const c of callsTo(fsf, fsf, /^prisma\.frat\.find(Many|Unique|UniqueOrThrow|First|FirstOrThrow)$/)) {
            if (/\bmembers\s*:\s*\{[\s\S]*?\b(include|select)\b[\s\S]*?\buser\b/.test(c.getText(fsf)) || /FRAT_ROSTER_INCLUDE/.test(c.getText(fsf))) {
              offenders.push(`${rel}: ${c.expression.getText(fsf)}`);
            }
          }
        }
      }
    };
    walkDir("src");
    check(
      "no frat-with-roster read in src bypasses the snapshot (no prisma.frat.find* that loads members' accounts)",
      offenders.length === 0,
      offenders.join(" | ")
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
