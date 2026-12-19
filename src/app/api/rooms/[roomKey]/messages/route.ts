// Room-chat API — server persistence for the shared ChatRoom engine
// (founder vision 2026-08-27: "the room chat system is client-side only"
// → build the backend). Transport follows the DM pattern: fetch on mount,
// poll for new rows, POST to send. The client chat store keeps its
// interface and merges these under its seeded demo layer, so the locked
// room UI is untouched.
//
//   GET   /api/rooms/[roomKey]/messages?after=<messageId>   read (paged; ?from=<messageId>
//                                                           pages from that row itself)
//   POST  /api/rooms/[roomKey]/messages                     send
//   PATCH /api/rooms/[roomKey]/messages                     moderate (pin/unpin/delete,
//                                                           and warn/kick/ban/unban — see
//                                                           PEOPLE MODERATION in PATCH)
//   GET   /api/rooms/[roomKey]/bans                         the owner's live ban list
//                                                           (its own route file)
//
// Room-key grammar (exactly what lib/chat/store.ts computes):
//   c-<mint>       community room  → only while Community.chatEnabled: a room
//                                    the creator turned off answers 409
//                                    CHAT_DISABLED to every method (read, send,
//                                    moderate), admin included.
//                                    read: joined OR gate-pass, where an
//                                    UNGATED community (Community.gated =
//                                    false) passes with no holding read — see
//                                    resolveAccess;
//                                    send: joined members only (Join first —
//                                    same rule the composer's join gate shows)
//   sq-<fratId>    frat room       → read/send: the frat's creator or a
//                                    registered member (server roster)
//   s-<syn-id>     legacy syndicate rooms — same rule via the sq lookup
//                                    (rebrand kept s-<id> chat keys)
//   m-<marketId>   market comments → any signed-in user (DELIBERATE: open,
//                                    per the 2026-08-23 market-chat rule)
//   p-<mint>       pre-sale comments → any signed-in user, same rule as m-.
//                                    NOT the same room as c-<mint>: a pre-sale
//                                    buyer's purchase is escrowed until
//                                    graduation, so they hold none of the token
//                                    and the community gate refused every
//                                    participant but the creator.
//
// Rooms whose kind requires a server entity (c-, sq-, s-, col-) 404 when it
// does not exist — to a signed-out read too (see roomEntityExists), so a room
// with no backend never reads as "the room exists, sign in" — and the client
// keeps those on its demo layer. ⚠️ THE OPEN KINDS DO
// NOT: resolveAccess returns ok for m- and p- WITHOUT looking anything up, so
// `m-<anything>` and `p-<anything>` accept writes from any signed-in user.
// That is the accepted cost of an open comments door (a RoomMessage row is the
// same size whatever the key), but it is storage nobody reaps — the header
// used to promise a blanket 404 that was never true of m- and is not true of
// p-, which is exactly how it would go unnoticed.
//
// ── ROOM BANS (RoomBan, prisma/sql/2026-10-19-room-ban.sql) ──
// A live ban (liftedAt null) for the room's canonical scope — never the raw
// key, so sq-<id> and s-<id> are one ban (lib/rooms/roomKey banScope) —
// refuses that user every method with 403 BANNED, decided once in
// resolveAccess before any membership or ownership short-circuit, and refuses
// them the community Join too (communities/[mint]/join). The owner is never
// ban-checked. A banned author's messages are left out of every GET page
// (moderation notices about them stay), and come back if the ban is lifted —
// the Unban writes an "unban" notice, so every open copy of the room hears of
// it on its next poll and can re-read the history it had dropped.
// The m- and p- kinds have no owner and no scope: nothing is banned there.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { checkCommunityAccessForUser } from "@/lib/communities/gate";
import { getBadgesForUsers } from "@/lib/badges";
import { isSyndicateEligible } from "@/lib/syndicates/demo";
import { isBannedFromRoom, liveBannedUserIds } from "@/lib/rooms/bans";
import { banScope, parseRoomKey, type RoomRef } from "@/lib/rooms/roomKey";
import { canonicalRoomRef, findExternalCommunity, storageRoomKey } from "@/lib/communities/externalCommunity";
import { safeDecodeURIComponent } from "@/lib/safeDecode";
import {
  isNoticeKind,
  moderationRefusal,
  NOTICE_KINDS,
  parseClientId,
  parseModerationRequest,
} from "@/lib/rooms/moderation";
import {
  moderateUserInTx,
  rosterFratOf,
  SENDER_SELECT,
  unbanInTx,
} from "@/lib/rooms/moderationWrites";

export const dynamic = "force-dynamic";

const BODY_MAX = 2000;
const PAGE = 100;

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

// The room-key grammar (parseRoomKey, RoomRef) and the ban scope live in
// src/lib/rooms/roomKey.ts, unchanged, so the bans route and the community
// join route resolve a room exactly as this one does.

type RoomAccess =
  | {
      ok: true;
      admin: boolean;
      /** The room's owner — the one account that moderates it (null for the
       *  open kinds, which nobody moderates). */
      ownerId: string | null;
      /** The Community row behind a c- room (Kick and Ban remove its
       *  membership); null for every other kind. */
      communityId: string | null;
    }
  | { ok: false; status: number; error: string };

/** Resolve room access for a user. `write` = wants to send (stricter for
 *  communities: must have Joined). Returns admin flag for moderation.
 *
 *  ── THE BAN CHECK RUNS BEFORE EVERY SHORT-CIRCUIT BUT CHAT_DISABLED ──
 *  A live RoomBan refuses read, send and moderate alike (403 BANNED), so it
 *  is asked once the room is known to exist (and, for a community, once its
 *  chat is known to be on) and BEFORE membership, the roster or the gate can
 *  say yes. The owner is exempt, and a ban that cannot be read lets the user
 *  in with console.error — both inside isBannedFromRoom (lib/rooms/bans). */
async function resolveAccess(
  ref: RoomRef,
  userId: string,
  write: boolean
): Promise<RoomAccess> {
  if (ref.kind === "market" || ref.kind === "presale") {
    // Open comments, for any signed-in user — the founder-approved rule for
    // market comments, and now for pre-sale comments, which are the same
    // gesture on a different subject. No per-subject moderation over this API
    // yet. The GATED conversation for a launch is its community room (c-<mint>)
    // and that is unaffected.
    return { ok: true, admin: false, ownerId: null, communityId: null };
  }

  if (ref.kind === "collection") {
    const collection = await prisma.collection.findUnique({
      where: { id: ref.collectionId },
      select: { id: true, createdById: true },
    });
    if (!collection) return { ok: false, status: 404, error: "NOT_FOUND" };
    if (
      await isBannedFromRoom({ scope: banScope(ref), userId, ownerId: collection.createdById })
    ) {
      return { ok: false, status: 403, error: "BANNED" };
    }
    // OPEN, and this is a decision rather than an omission. The natural gate
    // is "holds an item from this collection", which reads the Mint catalog —
    // and no mint adapter is wired, so that catalog is empty for every
    // collection. A holder gate today would refuse everyone, the creator
    // included. It lands with minting, keyed off Mint rows. (Open to read and
    // write, but not unmoderated: a Ban — RoomBan — is the removal here, above.)
    return {
      ok: true,
      admin: collection.createdById === userId,
      ownerId: collection.createdById,
      communityId: null,
    };
  }

  if (ref.kind === "frat") {
    const frat = await prisma.frat.findUnique({
      where: { id: ref.fratId },
      select: {
        creatorId: true,
        members: { where: { userId }, select: { id: true } },
      },
    });
    if (!frat) return { ok: false, status: 404, error: "NOT_FOUND" };
    const admin = frat.creatorId === userId;
    // Before the roster: a banned user still on it (or put back on it by a
    // later roster edit) stays out, and whichever key they come in by — the
    // scope is the frat, not sq- or s-.
    if (await isBannedFromRoom({ scope: banScope(ref), userId, ownerId: frat.creatorId })) {
      return { ok: false, status: 403, error: "BANNED" };
    }
    if (!admin && frat.members.length === 0) {
      return { ok: false, status: 403, error: "MEMBERS_ONLY" };
    }
    return { ok: true, admin, ownerId: frat.creatorId, communityId: null };
  }

  // Community room.
  const community = await prisma.community.findFirst({
    where: { launch: { mint: ref.mint } },
    select: {
      id: true,
      gateMint: true,
      minHoldRaw: true,
      chatEnabled: true,
      gated: true,
      launch: { select: { createdById: true } },
      members: { where: { userId }, select: { id: true } },
    },
  });
  if (!community) {
    // ── AN EXTERNAL COMMUNITY (beta item 21): a token Sigma did not launch ──
    // Open to every signed-in user, read and write — "a marketing surface,
    // not a security boundary". Moderated by its creator; a Ban (RoomBan,
    // scoped community:<mint> like any room) is the removal. No membership
    // row, no gate: there is no holder base to gate on.
    const external = await findExternalCommunity(ref.mint);
    if (!external) return { ok: false, status: 404, error: "NOT_FOUND" };
    if (
      await isBannedFromRoom({ scope: banScope(ref), userId, ownerId: external.createdById })
    ) {
      return { ok: false, status: 403, error: "BANNED" };
    }
    return {
      ok: true,
      admin: external.createdById === userId,
      ownerId: external.createdById,
      communityId: null,
    };
  }

  // ── THE CHAT IS OPTIONAL, AND OFF MEANS THERE IS NO ROOM ──
  // Founder 2026-10-17: "The backend chat is a separate toggle, default on,
  // with opt-out." A creator who launched without a chat gets no room: every
  // method — read, send, moderate — answers 409 CHAT_DISABLED, the creator
  // included, before membership or the gate is even looked at. Fail closed:
  // nothing below this line runs for a chat-off community, so no message row
  // can ever be written under its key and none is ever served.
  //
  // A distinct code, not the 404 an unknown room gets: the community EXISTS
  // (its communities-page entry and trading view are public), and the client
  // renders "the creator turned chat off" rather than settling onto its
  // local demo layer, which is what a 404 means to it (lib/chat/serverSync).
  if (!community.chatEnabled) {
    return { ok: false, status: 409, error: "CHAT_DISABLED" };
  }

  const admin = community.launch.createdById === userId;
  const joined = community.members.length > 0;

  // ── BANNED: AFTER CHAT_DISABLED, BEFORE THE WRITE / READ SPLIT ──
  // Before `joined || admin` and the gate, so neither a membership row nor a
  // gate pass can let a banned user read; before `write`, so they cannot send.
  // (A Ban also removes the membership — this is what stops the gate-pass
  // READ, and the join route's refusal is what stops them joining again.)
  if (
    await isBannedFromRoom({
      scope: banScope(ref),
      userId,
      ownerId: community.launch.createdById,
    })
  ) {
    return { ok: false, status: 403, error: "BANNED" };
  }
  const granted = {
    ok: true as const,
    admin,
    ownerId: community.launch.createdById,
    communityId: community.id,
  };

  if (write) {
    // Sending requires membership — the composer's Join gate, enforced.
    // (Admins post in their own room without a membership row.) Unchanged
    // for an ungated community: there the Join itself is free (the join
    // route asks the same gate, which passes), but the room is still for
    // people who joined it.
    if (!joined && !admin) {
      return { ok: false, status: 403, error: "JOIN_REQUIRED" };
    }
    return granted;
  }

  // ── READING: THE GATE IS Community.gated, NEVER minHoldRaw === 0 ──
  // HISTORY, kept because the mistake is an easy one to make again. This
  // used to short-circuit on `community.minHoldRaw === 0n`, reading it as
  // "open community, nothing to check". It was not: Community.gateMint is
  // non-nullable and defaults to the launch's own mint, minHoldRaw is only the
  // THRESHOLD and defaults to 0, and checkCommunityGate reads 0 as "any
  // holder" — hold at least one base unit. So that short-circuit opened the
  // DEFAULT: any signed-in user could read any community created without an
  // explicit threshold, holding none of its token. Until 2026-10-17 there was
  // no such thing as an ungated community at all, and this note said so.
  //
  // WHAT IS TRUE NOW (founder 2026-10-17: "Token gating is optional with a
  // true ungated state"). An ungated community is its own column,
  // Community.gated = false, chosen by the creator at launch ("No gate").
  // checkCommunityAccessForUser honours it — access with no wallet lookup and
  // no chain read — so this route asks the same question every other
  // enforcement point asks, and never decides "ungated" for itself. A gated
  // row keeps exactly the old meaning: minHoldRaw 0 = any holder = at least
  // one base unit.
  //
  // Membership and ownership skip the gate, as before.
  if (joined || admin) {
    return granted;
  }
  // ⚠️ COST NOTE, because this path is no longer rare. /c/[mint] gates the PAGE
  // on access.allowed rather than on membership, so a gate-passing non-member
  // mounts ChatRoom and polls this endpoint every 6s. Members and admins
  // short-circuit above and never touch the RPC; so does every viewer of an
  // ungated community (the gate answers before any read).
  //
  // That poll used to re-run the gate EVERY time — 1-2
  // getParsedTokenAccountsByOwner per wallet, i.e. 10-20 RPC calls a minute per
  // open tab, scaling linearly with concurrent viewers. The remedy this note
  // originally prescribed is now implemented: checkCommunityAccessForUser
  // memoises the answer per (user, mint, threshold) for 30s, so a poll costs
  // the chain nothing for 29 of every 30 seconds. The short-circuit that note
  // ruled out is still NOT restored — balanceRaw must stay the max across
  // wallets because /c/[mint] renders it.
  //
  // Freshness is bounded both ways by that TTL, and error-derived denials are
  // never cached, so the gate still fails closed on a flaky node. The JOIN
  // endpoint passes `fresh: true` because it writes a persistent membership.
  const access = await checkCommunityAccessForUser({
    userId,
    gateMint: community.gateMint,
    minHoldRaw: community.minHoldRaw,
    gated: community.gated,
  });
  if (!access.allowed) return { ok: false, status: 403, error: "GATE_NOT_MET" };
  return granted;
}

/** Does the room's server entity exist? Asked only for a SIGNED-OUT read,
 *  which has no access to check: an unknown room answers 404 (the client's
 *  "no backend", its local layer) rather than the 401 that means "this room
 *  exists, and this session may not read it". The open kinds need no entity,
 *  so they exist. Existence only — the same lookups resolveAccess makes, and
 *  nothing a signed-out caller cannot already see (community and collection
 *  pages are public, and GET /api/frats lists every frat with its id). */
async function roomEntityExists(ref: RoomRef): Promise<boolean> {
  if (ref.kind === "market" || ref.kind === "presale") return true;
  if (ref.kind === "collection") {
    const row = await prisma.collection.findUnique({
      where: { id: ref.collectionId },
      select: { id: true },
    });
    return row !== null;
  }
  if (ref.kind === "frat") {
    const row = await prisma.frat.findUnique({
      where: { id: ref.fratId },
      select: { id: true },
    });
    return row !== null;
  }
  const row = await prisma.community.findFirst({
    where: { launch: { mint: ref.mint } },
    select: { id: true },
  });
  if (row) return true;
  // An external community (beta item 21) is a room too: its history is the
  // signed-out answer's 401, never a "no backend" 404.
  return (await findExternalCommunity(ref.mint)) !== null;
}

/** The signed-out read's answer: 404 for a room with no entity, else 401.
 *  Bounded per source (best-effort, like every limiter here — the header is
 *  client-supplied): over the bound, or when the lookup itself fails, it
 *  answers the 401 it always did, without asking. Never a 429, so the
 *  client's reading of a GET 429 (a signed-in user's read limiter) holds. */
async function signedOutRead(req: Request, ref: RoomRef) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await rateLimit(`rooms:read:anon:${ip}`, { max: 60, windowMs: 60 * 1000 });
  if (rl.ok) {
    try {
      if (!(await roomEntityExists(ref))) return bad("NOT_FOUND", 404);
    } catch {
      /* no answer about existence: the plain 401 below */
    }
  }
  return bad("UNAUTHORIZED", 401);
}

// The sender fields every row carries (`id` included, for "Send DM") are
// SENDER_SELECT, shared with the notices lib/rooms/moderationWrites writes.

type MessageRow = {
  id: string;
  body: string;
  imageUrl: string | null;
  replyToId: string | null;
  pinnedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  kind: string | null;
  targetUserId: string | null;
  clientId: string | null;
  sender: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
};

/** Who a moderation notice is about, by targetUserId. */
type NoticeTargets = ReadonlyMap<string, { id: string; handle: string }>;
const NO_TARGETS: NoticeTargets = new Map();

/** The notice rows' subjects, in ONE batched lookup per response. The
 *  handle is the CURRENT one (the notice body keeps the one it was written
 *  with), so a client can match the subject's rows by id or by live handle. */
async function noticeTargets(rows: readonly MessageRow[]): Promise<NoticeTargets> {
  const ids = [
    ...new Set(
      rows
        .filter((r) => isNoticeKind(r.kind) && r.targetUserId)
        .map((r) => r.targetUserId as string)
    ),
  ];
  if (ids.length === 0) return NO_TARGETS;
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, username: true },
  });
  return new Map(users.map((u) => [u.id, { id: u.id, handle: u.username }]));
}

/** `viewerId`: clientId is the SENDER's device's id for a send, so it is
 *  only ever handed back to the sender — every other viewer gets null. */
function serializeMessage(m: MessageRow, viewerId: string, targets: NoticeTargets) {
  const kind = isNoticeKind(m.kind) ? m.kind : null;
  return {
    id: m.id,
    // Deleted messages ship as tombstones so pins/replies degrade the
    // same way the local store degrades expired images.
    body: m.deletedAt ? "" : m.body,
    imageUrl: m.deletedAt ? null : m.imageUrl,
    deleted: !!m.deletedAt,
    replyToId: m.replyToId,
    pinnedAt: m.pinnedAt ? m.pinnedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    // null = an ordinary message; "warn" | "kick" | "ban" | "unban" = a
    // moderation notice, whose `sender` is the moderator and whose `target`
    // is who it is about (null when that account no longer exists).
    kind,
    target: kind && m.targetUserId ? targets.get(m.targetUserId) ?? null : null,
    clientId: m.sender.id === viewerId ? m.clientId : null,
    sender: {
      id: m.sender.id,
      handle: m.sender.username,
      displayName: m.sender.displayName || m.sender.username,
      avatarUrl: m.sender.avatarUrl,
    },
  };
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ roomKey: string }> }
) {
  const { roomKey: rawKey } = await params;
  const decodedKey = safeDecodeURIComponent(rawKey);
  const parsed = parseRoomKey(decodedKey);
  if (!parsed) return bad("BAD_ROOM_KEY");
  const ref = await canonicalRoomRef(parsed);
  const roomKey = storageRoomKey(ref, decodedKey);

  let user;
  try {
    user = await requireUser();
  } catch {
    // Signed out: a room with no backend still says so (404), so it is the
    // client's local layer — the signed-out dev benches included — and not
    // a "no access" room that refuses every send.
    return signedOutRead(req, ref);
  }

  // ── THE READ PATH IS RATE LIMITED TOO ──
  // Only POST was. ChatRoom polls this every 6s per open room, and for a
  // gate-passing non-member each poll used to reach the chain; the gate now
  // has a 30s TTL (see checkCommunityAccessForUser) but the DB work per poll
  // is still real. 40/min leaves comfortable headroom for a few rooms open at
  // once — a single room is 10/min — while bounding a client that spins.
  //
  // Same per-instance caveat as every other rateLimit() call in this repo:
  // on Vercel the counter is per lambda instance, so this reduces the ceiling
  // rather than enforcing a global one.
  const rl = await rateLimit(`rooms:read:${user.id}`, {
    max: 40,
    windowMs: 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const access = await resolveAccess(ref, user.id, false);
  if (!access.ok) return bad(access.error, access.status);

  // ── A BANNED AUTHOR'S MESSAGES LEAVE THE ROOM WITH THEM ──
  // Filtered in the query, so a page is still PAGE rows of what is shown.
  // Moderation notices stay whoever wrote them (the one about the ban
  // included). Reversible: lifting the ban brings the history back. Read
  // fresh every request, owner excluded, and on a read fault nobody is
  // hidden (console.error) — liveBannedUserIds.
  const hidden = await liveBannedUserIds(banScope(ref), access.ownerId);

  const url = new URL(req.url);
  const after = url.searchParams.get("after");
  // ── `from`: THE SAME CURSOR, INCLUSIVE ──
  // The row itself and every row after it, oldest first. A room giving back
  // the rows an unban lifted pages for them from the OLDEST of them (ChatRoom's
  // restore read): an exclusive cursor would need a row before it, and the
  // room may hold none. `after` wins when both are given. A cursor this room
  // does not have is ignored (the newest page), as `after`'s always was.
  const from = after ? null : url.searchParams.get("from");
  const cursor = after ?? from;

  // Cursor by message id: resolve its createdAt, then page forward.
  let afterDate: Date | null = null;
  if (cursor) {
    const anchor = await prisma.roomMessage.findUnique({
      where: { id: cursor },
      select: { createdAt: true, roomKey: true },
    });
    if (anchor && anchor.roomKey === roomKey) afterDate = anchor.createdAt;
  }

  const messages = await prisma.roomMessage.findMany({
    where: {
      roomKey,
      ...(afterDate ? { createdAt: from ? { gte: afterDate } : { gt: afterDate } } : {}),
      ...(hidden.length > 0
        ? {
            OR: [
              { kind: { in: [...NOTICE_KINDS] } },
              { senderId: { notIn: hidden } },
            ],
          }
        : {}),
    },
    include: { sender: SENDER_SELECT },
    orderBy: { createdAt: afterDate ? "asc" : "desc" },
    take: PAGE,
  });
  // No cursor → newest page, flipped chronological for the feed.
  const page = afterDate ? messages : messages.reverse();
  const targets = await noticeTargets(page);

  return NextResponse.json({
    ok: true,
    admin: access.admin,
    messages: page.map((m) => serializeMessage(m, user.id, targets)),
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ roomKey: string }> }
) {
  const { roomKey: rawKey } = await params;
  const decodedKey = safeDecodeURIComponent(rawKey);
  const parsed = parseRoomKey(decodedKey);
  if (!parsed) return bad("BAD_ROOM_KEY");
  const ref = await canonicalRoomRef(parsed);
  const roomKey = storageRoomKey(ref, decodedKey);

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = await rateLimit(`rooms:send:${user.id}`, {
    max: 20,
    windowMs: 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const access = await resolveAccess(ref, user.id, true);
  if (!access.ok) return bad(access.error, access.status);

  let body: { body?: unknown; imageUrl?: unknown; replyToId?: unknown; clientId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return bad("INVALID_JSON");
  }
  if (!body || typeof body !== "object") return bad("INVALID_BODY");
  // Only these fields are ever read. A body naming `kind` or `targetUserId`
  // writes an ordinary message: a notice is the moderation PATCH's alone.
  const cid = parseClientId(body.clientId);
  if (!cid.ok) return bad("INVALID_BODY");

  const text = typeof body.body === "string" ? body.body.trim() : "";
  // imageUrl is client-supplied and is served back VERBATIM to every member of
  // the room (serializeMessage), so it is scheme-constrained the same way DM
  // attachment URLs are — src/lib/dmAttachment.ts hard-constrains its url to
  // http(s) so "a crafted attachment can't smuggle a javascript:/data: URL".
  // Nothing legitimate is rejected: the only producer is /api/upload/chat-media,
  // which returns `${NEXT_PUBLIC_S3_PUBLIC_URL}/${key}` (an https bucket base;
  // s3.ts refuses to upload at all when that env var is unset), and
  // ChatRoom.post() already refuses to ship page-lifetime blob: URLs.
  // Failure direction: a rejected value costs the sender a 400 EMPTY and a
  // resend — never a wrong render for everyone else in the room.
  const rawImageUrl =
    typeof body.imageUrl === "string" && body.imageUrl.length <= 2048
      ? body.imageUrl
      : null;
  const imageUrl =
    rawImageUrl && /^https?:\/\//i.test(rawImageUrl) ? rawImageUrl : null;
  if (!text && !imageUrl) return bad("EMPTY");
  if (text.length > BODY_MAX) return bad("TOO_LONG");
  const replyToId =
    typeof body.replyToId === "string" && body.replyToId.length <= 64
      ? body.replyToId
      : null;

  // ── ONE ROW PER SEND, HOWEVER MANY TIMES IT IS POSTED ──
  // With a clientId the POST is idempotent per roomKey + sender + clientId: a
  // retry of a send whose answer was lost gets the row the first POST wrote
  // (200, that message — a tombstone if it was deleted since) and writes no
  // second one. The lookup and the insert sit behind a transaction-scoped
  // advisory lock on exactly that key, because two in-flight POSTs of one
  // send (a retry racing a slow original) would otherwise both miss and both
  // insert — there is no unique index on clientId, and no schema change here.
  // XACT, not the session variant: DATABASE_URL is PgBouncer in transaction
  // mode (same reasoning as bagwork/bounties/[id]/heart). Without a clientId
  // the send is exactly what it always was.
  const clientId = cid.clientId;
  const data = { roomKey, senderId: user.id, body: text, imageUrl, replyToId, clientId };
  const created =
    clientId === null
      ? await prisma.roomMessage.create({ data, include: { sender: SENDER_SELECT } })
      : await prisma.$transaction(async (tx) => {
          const lockKey = `rooms:send:${roomKey}:${user.id}:${clientId}`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
          const existing = await tx.roomMessage.findFirst({
            where: { roomKey, senderId: user.id, clientId },
            include: { sender: SENDER_SELECT },
            orderBy: { createdAt: "asc" },
          });
          return (
            existing ??
            tx.roomMessage.create({ data, include: { sender: SENDER_SELECT } })
          );
        });

  return NextResponse.json({
    ok: true,
    message: serializeMessage(created, user.id, NO_TARGETS),
  });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ roomKey: string }> }
) {
  const { roomKey: rawKey } = await params;
  const decodedKey = safeDecodeURIComponent(rawKey);
  const parsedKey = parseRoomKey(decodedKey);
  if (!parsedKey) return bad("BAD_ROOM_KEY");
  const ref = await canonicalRoomRef(parsedKey);
  const roomKey = storageRoomKey(ref, decodedKey);

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const access = await resolveAccess(ref, user.id, false);
  if (!access.ok) return bad(access.error, access.status);
  if (!access.admin) return bad("NOT_ADMIN", 403);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return bad("INVALID_JSON");
  }
  const parsed = parseModerationRequest(raw);
  if (!parsed.ok) return bad(parsed.error);
  const request = parsed.req;

  // ── MESSAGE VERBS (pin / unpin / delete) — unchanged ──
  if (request.verb === "message") {
    const { action, messageId } = request;
    const msg = await prisma.roomMessage.findUnique({
      where: { id: messageId },
      select: { roomKey: true },
    });
    if (!msg || msg.roomKey !== roomKey) return bad("NOT_FOUND", 404);

    const updated = await prisma.roomMessage.update({
      where: { id: messageId },
      data:
        action === "pin"
          ? { pinnedAt: new Date() }
          : action === "unpin"
            ? { pinnedAt: null }
            : { deletedAt: new Date() },
      include: { sender: SENDER_SELECT },
    });

    return NextResponse.json({
      ok: true,
      message: serializeMessage(updated, user.id, await noticeTargets([updated])),
    });
  }

  // ══ PEOPLE MODERATION: WARN / KICK / BAN / UNBAN ══
  // Owner only (the admin check above — resolveAccess's one owner per room).
  // Every verb is ADDRESSED BY A MESSAGE and its target is that message's
  // senderId, read here, never a handle or id from the client (unban, which
  // can only lift a ban, is the exception). Nothing is answered ok unless it
  // happened: a Kick that removes nobody is refused (NOT_A_MEMBER), the
  // frat's roster rules refuse BEFORE anything is written — judged on the
  // roster as it stands under the roster lock — and every verb's write and
  // its notice commit together or not at all.
  //   warn → a notice, nothing else
  //   kick → community: the membership goes (Leave's own transaction body —
  //          they can Join again); frat: their MEMBER roster row goes (never
  //          FOUNDER), under the roster rules; collection: not applicable
  //   ban  → RoomBan FIRST (liftedAt null), then the removal kick makes
  //          (collection: the ban alone), then the notice
  //   unban → liftedAt = now, then an "unban" notice. The row is never deleted.
  // Warn / Kick / Ban answer {ok, action, notice, removedMember}: whether a
  // community membership or a frat MEMBER row was actually removed, so a host
  // can move its member count without re-reading the roster. Unban answers
  // {ok, notice}.
  // Rate limited apart from the message verbs, which stay as they were (an
  // owner clearing spam deletes many rows in a minute).
  const rl = await rateLimit(`rooms:moderate:${user.id}`, {
    max: 30,
    windowMs: 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const scope = banScope(ref);
  // Unreachable — the open kinds have no owner, so no admin — but a verb
  // with no room to scope it to must never write a ban.
  if (!scope) return bad("NOT_ADMIN", 403);

  if (request.verb === "unban") {
    // Named in the notice by their CURRENT handle, as a Kick / Ban target is.
    // An account that no longer exists has no ban left to lift (RoomBan
    // cascades with the user): the same 404 as no live ban.
    const unbanned = await prisma.user.findUnique({
      where: { id: request.userId },
      select: { id: true, username: true },
    });
    if (!unbanned) return bad("NOT_FOUND", 404);
    // Lift, never delete: the row stays as the record that the ban was. The
    // lift and its notice commit together: the notice is how every open copy
    // of the room learns — on the poll it already runs — that this person's
    // history is back, so neither may exist without the other.
    const notice = await prisma.$transaction((tx) =>
      unbanInTx(tx, { scope, roomKey, actorId: user.id, user: unbanned })
    );
    if (!notice) return bad("NOT_FOUND", 404);
    return NextResponse.json({
      ok: true,
      notice: serializeMessage(
        notice,
        user.id,
        new Map([[unbanned.id, { id: unbanned.id, handle: unbanned.username }]])
      ),
    });
  }

  const { action, messageId, reason } = request;
  const msg = await prisma.roomMessage.findUnique({
    where: { id: messageId },
    select: { roomKey: true, senderId: true, kind: true },
  });
  if (!msg || msg.roomKey !== roomKey) return bad("NOT_FOUND", 404);

  const refusal = moderationRefusal({
    action,
    roomKind: ref.kind,
    actorId: user.id,
    ownerId: access.ownerId,
    targetId: msg.senderId,
    messageKind: msg.kind,
  });
  if (refusal) return bad(refusal);

  const target = await prisma.user.findUnique({
    where: { id: msg.senderId },
    select: { id: true, username: true },
  });
  if (!target) return bad("NOT_FOUND", 404);

  // The frat whose roster this Kick / Ban may change, or null (Warn, and
  // every other kind of room).
  const rosterFratId = rosterFratOf(ref, action);

  // ── A PAYOUTS FRAT'S BADGES, READ BEFORE THE TRANSACTION ──
  // Badges are several reads on the shared client, and the transaction below
  // pins its own pooled connection for as long as it holds the roster lock —
  // asking the pool for another from inside it can wait forever. So they are
  // read here, for every account on the roster as it stands NOW, and the
  // transaction judges the roster IT reads under the lock against them
  // (badgesCoverSeats): a bound seat this read never asked about means a
  // roster save committed in between, the badges are for a different roster,
  // and the Kick / Ban is refused 409 ROSTER_CHANGED with nothing written —
  // never counted on a guess. A missing answer can only refuse, never pass.
  let asked: ReadonlySet<string> = new Set();
  let badges: Awaited<ReturnType<typeof getBadgesForUsers>> = new Map();
  if (rosterFratId !== null) {
    const now = await prisma.frat.findUnique({
      where: { id: rosterFratId },
      select: { creatorId: true, payoutsEnabled: true, members: { select: { userId: true } } },
    });
    if (!now) return bad("NOT_FOUND", 404);
    if (now.payoutsEnabled) {
      const ids = [
        ...new Set([now.creatorId, ...now.members.flatMap((r) => (r.userId ? [r.userId] : []))]),
      ];
      badges = await getBadgesForUsers(ids);
      asked = new Set(ids);
    }
  }

  // One transaction: the ban, the removal and the notice land together, or
  // none of them does and the caller is told so (lib/rooms/moderationWrites
  // holds the body and its order, executed by verify-room-moderation): the
  // lock FIRST — the frat's roster lock the members PATCH and Leave also take
  // first, else the room-ban key a community Join takes — then a frat's
  // roster read and rules UNDER that lock, every refusal before any write,
  // the durable ban, the removal, the notice. Either the racing write commits
  // first and this transaction reads its result, or it waits and reads this
  // ban / this missing row — never a seat or a membership written back on a
  // read this transaction made false, and never a roster rule judged on a
  // roster a save has since replaced.
  //
  // READ COMMITTED, deliberately (no isolationLevel): every statement after
  // the lock must see what the writer it waited for committed. A REPEATABLE
  // READ snapshot would be taken by the lock statement itself, before the
  // wait (lib/frats/read).
  const outcome = await prisma.$transaction((tx) =>
    moderateUserInTx(tx, {
      action,
      ref,
      scope,
      roomKey,
      actorId: user.id,
      target,
      reason,
      communityId: access.communityId,
      badges: { asked, isEligible: (uid) => isSyndicateEligible(badges.get(uid) ?? []) },
    })
  );
  if (!outcome.ok) return bad(outcome.error, outcome.status);

  return NextResponse.json({
    ok: true,
    action,
    notice: serializeMessage(
      outcome.notice,
      user.id,
      new Map([[target.id, { id: target.id, handle: target.username }]])
    ),
    removedMember: outcome.removedMember,
  });
}
