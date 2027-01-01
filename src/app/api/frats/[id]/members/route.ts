// PATCH /api/frats/[id]/members — replace-all roster sync for the
// MembersPanel (the shape the client store's overlay used, now
// authoritative). Admin = the frat's creator, checked server-side, as the
// old localStorage store's TODO demanded.
//
// When the frat has payoutsEnabled, the post-edit roster must still carry
// ≥ PAYOUT_MIN_VERIFIED (3) verified teammates (Matrix or higher) —
// re-derived here from badges, never trusted from the client meter.
//
// Body: { members: string[], base?: string[] } — `base` is the roster the
// edit was made against (planRosterEdit, lib/frats/roster). Two refusals
// keep a room moderation from being quietly undone by a roster save, both
// 409 and both writing nothing:
//   ROSTER_STALE { handles }  — the edit keeps someone a Kick, Ban or Leave
//                               took off since `base` was read
//   MEMBER_BANNED { handle }  — a seat would bind to an account with a live
//                               ban in this frat's room (Unban first)
// Both are decided inside the write's transaction, under the roster lock the
// moderation PATCH's frat Kick / Ban also takes (lib/rooms/locks) — and so are
// the minimum (422 NEED_TWO_MEMBERS: the edit takes somebody off and would
// leave fewer than three; adding to a smaller frat is always allowed) and
// the payouts rule (422 PAYOUTS_NEEDS_3_VERIFIED), counted on the seats the
// edit actually writes, with 409 ROSTER_CHANGED when the badges read before
// the transaction were for a different roster.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { getBadgesForUsers } from "@/lib/badges";
import { isSyndicateEligible } from "@/lib/syndicates/demo";
import { serializeFrat } from "@/lib/frats/serialize";
// The roster rules live in one place, so the room moderation PATCH's Kick and
// Ban out of a frat room answer to exactly what this edit enforces.
import {
  badgesCoverSeats,
  countVerifiedSeats,
  editBreaksMinimum,
  firstBannedSeat,
  meetsPayoutsRule,
  normalizeRosterHandle,
  planRosterEdit,
} from "@/lib/frats/roster";
import { banReadsAvailable, liveBansAmong } from "@/lib/rooms/bans";
import { fratBanScope } from "@/lib/rooms/roomKey";
import { fratRosterLockKey, takeRoomLock } from "@/lib/rooms/locks";
import { leaveFratInTx } from "@/lib/rooms/moderationWrites";

export const dynamic = "force-dynamic";

const MAX_MEMBERS = 32;
const HANDLE_RE = /^[a-z0-9_]{1,30}$/;

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = await rateLimit(`frats:members:${user.id}`, {
    max: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  // `members` names only the accounts whose badges a payouts frat reads
  // before the transaction (below); every decision is made on the roster
  // read again under the roster lock.
  const frat = await prisma.frat.findUnique({
    where: { id },
    select: {
      id: true,
      creatorId: true,
      payoutsEnabled: true,
      members: { select: { userId: true } },
    },
  });
  if (!frat) return bad("NOT_FOUND", 404);
  if (frat.creatorId !== user.id) return bad("NOT_ADMIN", 403);

  let body: { members?: unknown; base?: unknown };
  try {
    body = (await req.json()) as { members?: unknown; base?: unknown };
  } catch {
    return bad("INVALID_JSON");
  }

  const founderHandle = user.username.toLowerCase();
  const raw = Array.isArray(body.members) ? body.members : null;
  if (!raw) return bad("BAD_MEMBERS");
  const handles: string[] = [];
  for (const m of raw) {
    if (typeof m !== "string") return bad("BAD_MEMBER");
    const h = normalizeRosterHandle(m);
    if (!HANDLE_RE.test(h)) return bad("BAD_MEMBER_HANDLE");
    if (h === founderHandle) continue;
    if (!handles.includes(h)) handles.push(h);
  }
  // The roster the edit was made against — optional, so an older client is
  // judged exactly as before; malformed is refused rather than ignored, so a
  // client never believes its edit was checked when it was not.
  let base: Set<string> | null = null;
  if (body.base !== undefined) {
    if (!Array.isArray(body.base) || body.base.length > MAX_MEMBERS * 2) {
      return bad("BAD_BASE");
    }
    base = new Set();
    for (const m of body.base) {
      if (typeof m !== "string") return bad("BAD_BASE");
      base.add(normalizeRosterHandle(m));
    }
  }
  // Founder always stays — counts toward the totals. (The minimum is judged
  // under the lock, on who this edit takes off.)
  if (handles.length + 1 > MAX_MEMBERS) return bad("TOO_MANY_MEMBERS", 422);

  const users = await prisma.user.findMany({
    where: { username: { in: handles, mode: "insensitive" } },
    select: { id: true, username: true },
  });
  const idByHandle = new Map(users.map((u) => [u.username.toLowerCase(), u.id]));

  // ── PAYOUTS IS AN OPT-IN. THIS ROUTE MAY ONLY EVER REFUSE, NEVER GRANT. ──
  // A previous pass computed eligibility for every edit and wrote the result
  // back, reasoning that the flag should be "derived truth". It is not: it is
  // written exactly once, at frat creation, from the founder's own choice
  // (POST /api/frats), and there is no toggle route. Deriving it therefore
  // switched payouts ON for creators who never asked — and then their next
  // roster edit hit the refusal below, which only applies to payouts frats.
  // Turning a capability on for someone is not a documentation fix.
  //
  // ⚠️ OWED, NOT FIXED HERE: because DELETE (a member leaving) can clear the
  // flag and nothing can set it, payoutsEnabled is one-way. Restoring it needs
  // a founder-facing toggle that does not exist — src/app/api/frats/[id] is
  // GET-only. That is a missing route, not something to paper over by inferring
  // consent from a roster edit.
  //
  // ── A PAYOUTS FRAT'S BADGES, READ BEFORE THE TRANSACTION ──
  // The moderation PATCH's pattern. Badges are several reads on the shared
  // client, and the transaction below pins its own pooled connection while it
  // holds the roster lock, so they are read here — for every account a seat
  // of this edit can bind to: the founder, each submitted handle's account,
  // and every binding on the roster as it stands now (a kept row keeps its
  // prior binding, planRosterEdit). The rule itself is judged INSIDE the
  // transaction, on the seats it writes (this used to count each handle's
  // CURRENT username lookup before the lock — not the binding a kept row
  // actually keeps). A seat bound to an account this read never asked about
  // means the roster changed in between: refused 409 ROSTER_CHANGED, nothing
  // written — never counted on a guess.
  let asked: ReadonlySet<string> = new Set();
  let badgeMap: Awaited<ReturnType<typeof getBadgesForUsers>> = new Map();
  if (frat.payoutsEnabled) {
    const ids = [
      ...new Set([
        user.id,
        ...idByHandle.values(),
        ...frat.members.flatMap((r) => (r.userId ? [r.userId] : [])),
      ]),
    ];
    badgeMap = await getBadgesForUsers(ids);
    asked = new Set(ids);
  }
  const isEligible = (uid: string) => isSyndicateEligible(badgeMap.get(uid) ?? []);

  // ── AN EXISTING ROW'S BINDING IS PRESERVED, NEVER RE-DERIVED ──
  // This rebuilt every row's userId from the submitted handle via
  // User.username. But FratMember.handle is frozen at roster time while
  // usernames are freely changeable, so the handle the client echoes back is
  // the OLD one — and re-resolving it does two wrong things at once: the
  // renamed member no longer resolves, so their row is recreated UNBOUND and
  // they are silently ejected (chat authz and ?mine=1 both match on userId),
  // and if anyone has since claimed that freed handle, the row is bound to the
  // STRANGER — handing them read and write on a private frat room plus a
  // public roster listing under their own live name and avatar.
  //
  // So the prior binding wins for any handle already on the roster, and the
  // username lookup is used only for handles that are genuinely new — and a
  // handle the edit KEEPS whose row a Kick, Ban or Leave has since deleted is
  // not "genuinely new": it is refused ROSTER_STALE (planRosterEdit), never
  // re-bound by the lookup. That is the stranger case again, by another door.
  //
  // ── AND A BANNED ACCOUNT NEVER GETS A SEAT ──
  // The room refuses a banned user whatever the roster says (resolveAccess),
  // but a seat is also a public roster listing and a payouts teammate, so a
  // seat that would bind to a live-banned account is refused MEMBER_BANNED,
  // naming the handle. The owner is never ban-checked (lib/rooms/bans). The
  // ban is re-read INSIDE the transaction, under the roster lock, so a Ban
  // committing mid-edit is either seen here or removes the seat after it.
  // When this environment cannot read RoomBan at all, the edit is written
  // unchecked, loudly — the rooms' own fail-open rule.
  const scope = fratBanScope(id);
  const checkBans = await banReadsAvailable(scope);

  // Replace-all sync (keep the FOUNDER row) — same discipline as the
  // launchpad whitelist: a resubmit is authoritative, no drift.
  const result = await prisma.$transaction(async (tx) => {
    await takeRoomLock(tx, fratRosterLockKey(id));
    const priorRows = await tx.fratMember.findMany({
      where: { fratId: id },
      select: { handle: true, userId: true, role: true },
    });
    const plan = planRosterEdit({ handles, base, priorRows, idByHandle });
    if (!plan.ok) {
      return {
        ok: false as const,
        status: 409,
        body: { ok: false, error: plan.error, handles: plan.handles },
      };
    }
    // Nobody is taken off a frat that would be left with fewer than three, as
    // a Kick or a Ban is refused; on the rows as they stand under the lock.
    if (editBreaksMinimum(priorRows, handles)) {
      return {
        ok: false as const,
        status: 422,
        body: { ok: false, error: "NEED_TWO_MEMBERS" },
      };
    }
    // ── THE PAYOUTS RULE, ON THE SEATS THIS WRITES, UNDER THE LOCK ──
    // The flag is re-read here: it only ever goes from on to off (a Leave
    // clears it), so a frat a Leave just took off payouts is not held to the
    // rule — and never told "payouts are on".
    if (frat.payoutsEnabled) {
      const live = await tx.frat.findUnique({
        where: { id },
        select: { payoutsEnabled: true },
      });
      if (live?.payoutsEnabled) {
        // The founder's seat is bound (badges only); an unbound seat counts
        // only through the demo cast's attestation, which flag-off returns
        // false.
        const seats = [{ userId: frat.creatorId, handle: founderHandle }, ...plan.seats];
        if (!badgesCoverSeats(seats, asked)) {
          return {
            ok: false as const,
            status: 409,
            body: { ok: false, error: "ROSTER_CHANGED" },
          };
        }
        if (!meetsPayoutsRule(countVerifiedSeats(seats, isEligible))) {
          return {
            ok: false as const,
            status: 422,
            body: { ok: false, error: "PAYOUTS_NEEDS_3_VERIFIED" },
          };
        }
      }
    }
    if (checkBans) {
      const banned = await liveBansAmong(
        tx,
        scope,
        plan.seats.flatMap((seat) => (seat.userId ? [seat.userId] : [])),
        frat.creatorId
      );
      const hit = firstBannedSeat(plan.seats, banned);
      if (hit) {
        return {
          ok: false as const,
          status: 409,
          body: { ok: false, error: "MEMBER_BANNED", handle: hit.handle },
        };
      }
    }
    await tx.fratMember.deleteMany({
      where: { fratId: id, role: "MEMBER" },
    });
    await tx.fratMember.createMany({
      data: plan.seats.map((seat) => ({
        fratId: id,
        handle: seat.handle,
        userId: seat.userId,
        role: "MEMBER" as const,
      })),
    });
    const updated = await tx.frat.findUniqueOrThrow({
      where: { id },
      include: {
        members: {
          include: {
            user: {
              select: { username: true, displayName: true, avatarUrl: true },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    return { ok: true as const, updated };
  });
  if (!result.ok) return NextResponse.json(result.body, { status: result.status });

  return NextResponse.json({ ok: true, frat: serializeFrat(result.updated) });
}

// ══════════════════════════════════════════════════════════════════════════
//  DELETE /api/frats/[id]/members — LEAVE A FRAT YOU NEVER AGREED TO JOIN.
// ══════════════════════════════════════════════════════════════════════════
// Membership is created by the frat's CREATOR naming handles (POST /api/frats
// requires at least two, and PATCH above replaces the roster wholesale). Those
// handles are resolved to real accounts on the spot, with no invitation and no
// acceptance — and until this route existed, the only roster mutation in the
// codebase was the creator-only PATCH above. So being named was permanent from
// the named person's side, and it is not cosmetic: the roster is published
// unauthenticated on the Frats board and on /sq/<id>/profile carrying the
// person's live display name and avatar, the frat shows up in their own chats
// dropdown (/api/frats?mine=1 matches on membership), and a FratMember row is
// what grants read AND write on the frat's chat room. On a launch platform
// that is a ready-made endorsement forgery — "@trusted_trader is in this frat,
// which is linked to $SCAM" — assembled from one authenticated request.
//
// This gives the named person the one thing they had no way to do: get out.
// It removes their OWN row only; the creator's roster powers are untouched.
// It is never refused for how few it leaves: nobody is held in a frat to keep
// it at three.
//
// ⚠️ WHAT THIS DELIBERATELY DOES NOT FIX. It is removal after the fact, not
// consent before it. A real invite needs a PENDING state on FratMember, which
// means a new FratRole enum value — a schema migration, and migrations are
// blocked in this pass. Nulling `userId` at creation would have served as an
// unbound "pending" marker with no migration, but the payouts-eligibility rule
// (PAYOUT_MIN_VERIFIED verified teammates, re-derived from badges by userId)
// reads those bindings, so unbinding by default would silently disqualify
// every frat from payouts. That is a working feature, so the consent model is
// recorded as owed rather than half-built here.
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = await rateLimit(`frats:leave:${user.id}`, {
    max: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  // `members` names only the accounts whose badges a payouts frat reads
  // before the transaction (below); every decision is made on the roster
  // read again under the roster lock (leaveFratInTx).
  const frat = await prisma.frat.findUnique({
    where: { id },
    select: {
      id: true,
      creatorId: true,
      payoutsEnabled: true,
      members: { select: { userId: true } },
    },
  });
  if (!frat) return bad("NOT_FOUND", 404);

  // The creator leaving would orphan the frat: nothing else can edit the
  // roster, link a mint, or moderate the room. Deleting the frat outright is a
  // different decision (and there is no delete route), so refuse clearly rather
  // than leaving an unowned shell behind.
  if (frat.creatorId === user.id) {
    return bad("CREATOR_CANNOT_LEAVE", 409);
  }

  // ── MATCH ON THE BINDING *OR* THE HANDLE ──
  // Both roster writers store `userId: idByHandle.get(h) ?? null`, so a handle
  // that had no account at roster-write time is published with a NULL binding —
  // and the serializer emits the handle regardless. Matching only on userId
  // therefore missed the exact person this route was written for: someone named
  // before they signed up, who then gets 404 NOT_A_MEMBER and still cannot
  // leave. The handle comparison is case-insensitive because the create route
  // resolves handles that way (rosterAfterLeave, lib/frats/roster).
  //
  // Still only ever the caller: userId equality, or a handle equal to the
  // caller's OWN username. There is no path here to name someone else.

  // ── AND THE PAYOUTS FLAG MUST NOT OUTLIVE THE ROSTER THAT EARNED IT ──
  // PATCH re-derives PAYOUT_MIN_VERIFIED before mutating and refuses an edit
  // that would drop a payouts frat below it. Leaving cannot be refused on those
  // grounds — consent is the whole point of this route — so the flag is
  // corrected instead of the departure being blocked. Without this,
  // FratProfile keeps rendering payouts as unlocked on a roster that no longer
  // qualifies, reading `frat.payoutsEnabled` directly.
  //
  // The correction commits WITH the removal (leaveFratInTx): judged on the
  // roster read under the lock, written in the same transaction — it used to
  // be a second commit after an unlocked re-read, so a board or profile read
  // in between showed the roster without the leaver beside payouts still on,
  // and a failed badge read left the flag on for good. The badges are read
  // here, before the transaction (the moderation PATCH's pattern), for the
  // roster as it stands now; badges read for a roster a save has since
  // changed are refused 409 ROSTER_CHANGED with nothing written.
  let asked: ReadonlySet<string> = new Set();
  let badges: Awaited<ReturnType<typeof getBadgesForUsers>> = new Map();
  if (frat.payoutsEnabled) {
    const ids = [
      ...new Set([frat.creatorId, ...frat.members.flatMap((r) => (r.userId ? [r.userId] : []))]),
    ];
    badges = await getBadgesForUsers(ids);
    asked = new Set(ids);
  }

  // Under the roster lock the PATCH above takes (lib/rooms/locks), FIRST: a
  // roster edit already in flight read this row before it was deleted, and
  // would otherwise re-create it after this answered "left". Waiting for it
  // means the edit either finishes first (and this deletes its row) or reads
  // the roster without this row and refuses ROSTER_STALE.
  //
  // READ COMMITTED, deliberately (no isolationLevel): the roster read after
  // the lock must see what the writer it waited for committed.
  const outcome = await prisma.$transaction((tx) =>
    leaveFratInTx(tx, {
      fratId: id,
      leaver: { id: user.id, username: user.username },
      badges: { asked, isEligible: (uid) => isSyndicateEligible(badges.get(uid) ?? []) },
    })
  );
  if (!outcome.ok) return bad(outcome.error, outcome.status);

  return NextResponse.json({ ok: true, left: outcome.left });
}
