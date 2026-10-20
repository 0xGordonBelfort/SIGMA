// Room-chat API — server persistence for the shared ChatRoom engine
// (founder vision 2026-08-27: "the room chat system is client-side only"
// → build the backend). Transport follows the DM pattern: fetch on mount,
// poll for new rows, POST to send. The client chat store keeps its
// interface and merges these under its seeded demo layer, so the locked
// room UI is untouched.
//
//   GET   /api/rooms/[roomKey]/messages?after=<messageId>   read (paged)
//   POST  /api/rooms/[roomKey]/messages                     send
//   PATCH /api/rooms/[roomKey]/messages                     moderate (pin/unpin/delete)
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

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { checkCommunityAccessForUser } from "@/lib/communities/gate";

export const dynamic = "force-dynamic";

const BODY_MAX = 2000;
const PAGE = 100;

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

type RoomRef =
  | { kind: "community"; mint: string }
  | { kind: "presale"; mint: string }
  | { kind: "frat"; fratId: string }
  | { kind: "market"; marketId: string }
  | { kind: "collection"; collectionId: string };

function parseRoomKey(roomKey: string): RoomRef | null {
  if (roomKey.length > 128) return null;
  // ⚠️ ORDER MATTERS: "col-" must be tested BEFORE "c-", because "col-abc"
  // also startsWith("c-") and would otherwise be parsed as the community room
  // for a mint literally named "ol-abc".
  if (roomKey.startsWith("col-")) {
    return { kind: "collection", collectionId: roomKey.slice(4) };
  }
  if (roomKey.startsWith("c-")) {
    return { kind: "community", mint: roomKey.slice(2) };
  }
  // ── PRE-SALE COMMENTS ARE THEIR OWN ROOM, AND HAVE TO BE ──
  // The pre-sale comment box used to mount c-<mint>, the launch's COMMUNITY
  // room, on the stated grounds that "comments are open". They were not: every
  // launch auto-created a token-gated community, and a pre-sale buyer holds
  // nothing (purchases are escrowed until graduation), so reading returned 403
  // GATE_NOT_MET for every participant except the launch creator. ChatRoom
  // treats a 403 exactly like "no backend" and silently falls back to
  // device-local storage, so each viewer typed into their own localStorage,
  // nobody saw anyone else, and the UI reported nothing wrong.
  //
  // Opening the community room instead was not an option — at the time no
  // community could be ungated (see the history note in resolveAccess). So
  // the open door gets its own key, on the same rule the founder approved for
  // market comments. It stays its own key now that a creator CAN launch an
  // ungated community: a gated launch's pre-sale buyers still hold nothing,
  // and a launch with its chat turned off still has pre-sale comments.
  if (roomKey.startsWith("p-")) {
    return { kind: "presale", mint: roomKey.slice(2) };
  }
  // Rebrand plumbing: frat rooms are sq-<id>; former syndicates kept
  // their s-<id> chat keys, and FratRoom double-prefixes demo-era ids
  // (sq-sq-nightshift) — the server entity id is the key minus ONE prefix.
  if (roomKey.startsWith("sq-")) {
    return { kind: "frat", fratId: roomKey.slice(3) };
  }
  if (roomKey.startsWith("s-")) {
    return { kind: "frat", fratId: roomKey.slice(2) };
  }
  if (roomKey.startsWith("m-")) {
    return { kind: "market", marketId: roomKey.slice(2) };
  }
  return null;
}

/** Resolve room access for a user. `write` = wants to send (stricter for
 *  communities: must have Joined). Returns admin flag for moderation. */
async function resolveAccess(
  ref: RoomRef,
  userId: string,
  write: boolean
): Promise<
  | { ok: true; admin: boolean }
  | { ok: false; status: number; error: string }
> {
  if (ref.kind === "market" || ref.kind === "presale") {
    // Open comments, for any signed-in user — the founder-approved rule for
    // market comments, and now for pre-sale comments, which are the same
    // gesture on a different subject. No per-subject moderation over this API
    // yet. The GATED conversation for a launch is its community room (c-<mint>)
    // and that is unaffected.
    return { ok: true, admin: false };
  }

  if (ref.kind === "collection") {
    const collection = await prisma.collection.findUnique({
      where: { id: ref.collectionId },
      select: { id: true, createdById: true },
    });
    if (!collection) return { ok: false, status: 404, error: "NOT_FOUND" };
    // OPEN, and this is a decision rather than an omission. The natural gate
    // is "holds an item from this collection", which reads the Mint catalog —
    // and no mint adapter is wired, so that catalog is empty for every
    // collection. A holder gate today would refuse everyone, the creator
    // included. It lands with minting, keyed off Mint rows.
    return { ok: true, admin: collection.createdById === userId };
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
    if (!admin && frat.members.length === 0) {
      return { ok: false, status: 403, error: "MEMBERS_ONLY" };
    }
    return { ok: true, admin };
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
  if (!community) return { ok: false, status: 404, error: "NOT_FOUND" };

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

  if (write) {
    // Sending requires membership — the composer's Join gate, enforced.
    // (Admins post in their own room without a membership row.) Unchanged
    // for an ungated community: there the Join itself is free (the join
    // route asks the same gate, which passes), but the room is still for
    // people who joined it.
    if (!joined && !admin) {
      return { ok: false, status: 403, error: "JOIN_REQUIRED" };
    }
    return { ok: true, admin };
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
    return { ok: true, admin };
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
  return { ok: true, admin };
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
  return row !== null;
}

/** The signed-out read's answer: 404 for a room with no entity, else 401.
 *  Bounded per source (best-effort, like every limiter here — the header is
 *  client-supplied): over the bound, or when the lookup itself fails, it
 *  answers the 401 it always did, without asking. Never a 429, so the
 *  client's reading of a GET 429 (a signed-in user's read limiter) holds. */
async function signedOutRead(req: Request, ref: RoomRef) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = rateLimit(`rooms:read:anon:${ip}`, { max: 60, windowMs: 60 * 1000 });
  if (rl.ok) {
    try {
      if (!(await roomEntityExists(ref))) return bad("NOT_FOUND", 404);
    } catch {
      /* no answer about existence: the plain 401 below */
    }
  }
  return bad("UNAUTHORIZED", 401);
}

// `id` rides along so a viewer can DM a message's author (ChatRoom's
// "Send DM"). Not a new disclosure: user ids are already public through
// GET /api/users/search and /api/users/[username]/profile.
const SENDER_SELECT = {
  select: { id: true, username: true, displayName: true, avatarUrl: true },
} as const;

type MessageRow = {
  id: string;
  body: string;
  imageUrl: string | null;
  replyToId: string | null;
  pinnedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  sender: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
};

function serializeMessage(m: MessageRow) {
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
  const { roomKey } = await params;
  const ref = parseRoomKey(roomKey);
  if (!ref) return bad("BAD_ROOM_KEY");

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
  const rl = rateLimit(`rooms:read:${user.id}`, {
    max: 40,
    windowMs: 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const access = await resolveAccess(ref, user.id, false);
  if (!access.ok) return bad(access.error, access.status);

  const url = new URL(req.url);
  const after = url.searchParams.get("after");

  // Cursor by message id: resolve its createdAt, then page forward.
  let afterDate: Date | null = null;
  if (after) {
    const anchor = await prisma.roomMessage.findUnique({
      where: { id: after },
      select: { createdAt: true, roomKey: true },
    });
    if (anchor && anchor.roomKey === roomKey) afterDate = anchor.createdAt;
  }

  const messages = await prisma.roomMessage.findMany({
    where: {
      roomKey,
      ...(afterDate ? { createdAt: { gt: afterDate } } : {}),
    },
    include: { sender: SENDER_SELECT },
    orderBy: { createdAt: afterDate ? "asc" : "desc" },
    take: PAGE,
  });
  // No cursor → newest page, flipped chronological for the feed.
  const page = afterDate ? messages : messages.reverse();

  return NextResponse.json({
    ok: true,
    admin: access.admin,
    messages: page.map(serializeMessage),
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ roomKey: string }> }
) {
  const { roomKey } = await params;
  const ref = parseRoomKey(roomKey);
  if (!ref) return bad("BAD_ROOM_KEY");

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const rl = rateLimit(`rooms:send:${user.id}`, {
    max: 20,
    windowMs: 60 * 1000,
  });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const access = await resolveAccess(ref, user.id, true);
  if (!access.ok) return bad(access.error, access.status);

  let body: { body?: unknown; imageUrl?: unknown; replyToId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return bad("INVALID_JSON");
  }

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

  const created = await prisma.roomMessage.create({
    data: { roomKey, senderId: user.id, body: text, imageUrl, replyToId },
    include: { sender: SENDER_SELECT },
  });

  return NextResponse.json({ ok: true, message: serializeMessage(created) });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ roomKey: string }> }
) {
  const { roomKey } = await params;
  const ref = parseRoomKey(roomKey);
  if (!ref) return bad("BAD_ROOM_KEY");

  let user;
  try {
    user = await requireUser();
  } catch {
    return bad("UNAUTHORIZED", 401);
  }

  const access = await resolveAccess(ref, user.id, false);
  if (!access.ok) return bad(access.error, access.status);
  if (!access.admin) return bad("NOT_ADMIN", 403);

  let body: { action?: unknown; messageId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return bad("INVALID_JSON");
  }
  const action = body.action;
  const messageId =
    typeof body.messageId === "string" && body.messageId.length <= 64
      ? body.messageId
      : null;
  if (!messageId) return bad("BAD_MESSAGE_ID");
  if (action !== "pin" && action !== "unpin" && action !== "delete") {
    return bad("BAD_ACTION");
  }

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

  return NextResponse.json({ ok: true, message: serializeMessage(updated) });
}
