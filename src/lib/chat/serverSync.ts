// Room-chat server sync — the client half of /api/rooms/[roomKey]/messages
// (founder vision 2026-08-27: real chat backend). Transport is the DM
// pattern: one full fetch on mount, incremental polls after, POST to send,
// PATCH for admin moderation. Every helper returns null/false instead of
// throwing: a room the server doesn't back (demo cohort frats, fixture
// mints → 404) simply stays on the local demo layer, which is the platform's
// honest split.
//
// A 429 (the GET limiter, 40/min per USER across every open room), a 5xx or
// a transport error is NOT that answer — it says nothing about whether the
// room has a backend. fetchRoomMessages returns ROOM_FETCH_RETRY for those,
// because collapsing them into `null` made one throttled mount fetch look
// exactly like a demo room and pinned the whole mount to the local layer.
//
// 401 / 403 (and a 409 that is not CHAT_DISABLED) are not "no backend"
// either: the room exists and THIS session may not read it (signed out, a
// lapsed cookie, MEMBERS_ONLY, GATE_NOT_MET). The route asks existence first
// for a signed-out read, so a room with no entity is a 404 to everyone.
// fetchRoomMessagesDetailed says so (ROOM_NO_ACCESS) for ChatRoom's send
// model, which must never turn a send into a plain, delivered-looking row on
// that answer. fetchRoomMessages keeps the coarse contract (null) for every
// other reader.
//
// ROOM MODERATION (2026-10-20). The room's OWNER warns, kicks, bans and
// unbans through the PATCH; each answers a NOTICE row (kind warn | kick | ban
// | unban, sender = the owner, target = the person) that every viewer's poll
// carries and the room renders as a system line. An unban's notice is also
// the room's cue to read its first page again (and, for rows older than it,
// the pages from the oldest of them — fetchRoomMessagesDetailed's
// `inclusive`): the rows the ban hid are served once more, and a poll (rows
// after its cursor) never brings them. A banned viewer's read and send
// answer 403 BANNED (ROOM_BANNED); a frat member taken off the roster reads
// 403 MEMBERS_ONLY (ROOM_MEMBERS_ONLY); a community member taken off its
// roster who no longer holds the gate's token reads 403 GATE_NOT_MET
// (ROOM_GATE_NOT_MET — members skip the gate, so a member never would). Every
// send carries a clientId, and the POST answers an existing row for a
// clientId it has already written — so a Retry of a "Not confirmed" send can
// never write a second row.

import type { ChatMessageVM, RoomNoticeKind } from "./store";

export interface ServerRoomMessage {
  id: string;
  body: string;
  imageUrl: string | null;
  deleted: boolean;
  replyToId: string | null;
  pinnedAt: string | null;
  createdAt: string;
  /** `id` is the sender's user id — optional so a response from before the
   *  field shipped still parses (its rows then simply offer no Send DM). */
  sender: {
    id?: string;
    handle: string;
    displayName: string;
    avatarUrl: string | null;
  };
  /** A moderation notice (the PATCH wrote it; POST never can): the sender is
   *  the owner who acted, `target` the person it is about. null / absent: a
   *  plain chat message. Optional so an older response still parses. */
  kind?: RoomNoticeKind | null;
  target?: { id: string; handle: string } | null;
  /** The idempotency key the sending client carried, when it carried one. */
  clientId?: string | null;
}

export interface RoomFetchResult {
  admin: boolean;
  messages: ServerRoomMessage[];
  /** Server clock minus this device's clock (ms), read from the response's
   *  Date header — what lets the send model compare when a POST began with a
   *  server row's createdAt without trusting the device clock. Absent when
   *  the header is missing or the round trip was too slow for the reading to
   *  mean anything. */
  serverClockOffsetMs?: number;
  /** The room's member count as the server read it for this page — a
   *  community room's Community.memberCount, which the rooms GET answers on
   *  every page to every viewer it lets read (a refused read — signed out, a
   *  gated non-holder, banned — is no page, and carries none). ABSOLUTE: a
   *  host shows it, never adds to it. Absent for every other kind of room,
   *  from an older server, and for anything that is not a finite number. */
  memberCount?: number;
  /** When this page was ASKED for, on pageClock() — what a host orders the
   *  page's memberCount by against its own moves of the count (a join's
   *  answer, a removal) and against other pages: a page asked before a move
   *  may not count what that move counted. */
  askedAt?: number;
}

/** The clock a room page's askedAt is read on, and a host stamps its own
 *  moves of a count with: monotonic (performance.now()), so a device clock
 *  set back never makes every later page read as older than the last move. */
export function pageClock(): number {
  return performance.now();
}

/** A read that failed for a reason that says NOTHING about whether the room
 *  has a server backend: the shared GET limiter (429), a server fault (5xx),
 *  or a transport error. Distinct from `null`, which means "no backend here"
 *  (401/403/404) and is a permanent answer for this mount. Callers must retry
 *  on this rather than drop the room onto the local demo layer. */
export const ROOM_FETCH_RETRY = "retry" as const;

/** The room's community EXISTS but its creator launched without a chat
 *  (the rooms API's 409 CHAT_DISABLED — founder 2026-10-17: the backend chat
 *  is an opt-out toggle). A permanent answer like `null`, and NOT the same
 *  answer: `null` sends the room to its local demo layer, where a viewer
 *  would read seeded filler and type into a room nobody else can see — the
 *  exact silent failure the p-<mint> split was made to end. Callers must say
 *  the chat is off instead. */
export const ROOM_CHAT_DISABLED = "chat-disabled" as const;

/** The session may not read this room: 401 (signed out, or the cookie
 *  lapsed), a 403 with no code this module names, or a 409 other than
 *  CHAT_DISABLED. The room may well have a backend — this answer says
 *  nothing about that, so a send made here has FAILED (it cannot go), and is
 *  never absorbed as a plain local-layer row the way a real "no backend"
 *  (null) absorbs it. Only fetchRoomMessagesDetailed returns it. */
export const ROOM_NO_ACCESS = "no-access" as const;

/** 403 BANNED: the room's owner banned this viewer (a live RoomBan for the
 *  room's scope). Final for the mount — the room says so and shows nothing
 *  else, on a first read or on any later poll — until its slow re-ask is
 *  served a real page (an unban). Only fetchRoomMessagesDetailed returns it. */
export const ROOM_BANNED = "banned" as const;

/** 403 MEMBERS_ONLY: a members-only room (a frat) whose roster does not hold
 *  this viewer. On a first read that is plain no access; in a room this mount
 *  could read, it means the viewer was taken off the roster (a kick). Only
 *  fetchRoomMessagesDetailed returns it — ChatRoom tells the two apart. */
export const ROOM_MEMBERS_ONLY = "members-only" as const;

/** 403 GATE_NOT_MET: the room's token gate refused this viewer. On a first
 *  read that is plain no access. In a room this mount could read while the
 *  host said the viewer was a MEMBER it means more: members skip the gate
 *  (the rooms route's resolveAccess), so the server is saying the viewer is
 *  no member now — a kick, or a host's stale "joined" — and holds too little
 *  to read as a non-member. Only fetchRoomMessagesDetailed returns it —
 *  ChatRoom tells the cases apart. */
export const ROOM_GATE_NOT_MET = "gate-not-met" as const;

export type RoomFetchOutcome =
  | RoomFetchResult
  | null
  | typeof ROOM_FETCH_RETRY
  | typeof ROOM_CHAT_DISABLED;

/** RoomFetchOutcome with 401 / 403 told apart from "no backend", and the
 *  three 403s a room acts on (BANNED, MEMBERS_ONLY, GATE_NOT_MET) told apart
 *  from the rest. */
export type RoomFetchDetail =
  | RoomFetchOutcome
  | typeof ROOM_NO_ACCESS
  | typeof ROOM_BANNED
  | typeof ROOM_MEMBERS_ONLY
  | typeof ROOM_GATE_NOT_MET;

/** The coarse outcome: 401 / 403 read as `null` (this mount stays off the
 *  server), as they always have. */
export async function fetchRoomMessages(
  roomKey: string,
  after?: string | null
): Promise<RoomFetchOutcome> {
  const out = await fetchRoomMessagesDetailed(roomKey, after);
  return out === ROOM_NO_ACCESS ||
    out === ROOM_BANNED ||
    out === ROOM_MEMBERS_ONLY ||
    out === ROOM_GATE_NOT_MET
    ? null
    : out;
}

export async function fetchRoomMessagesDetailed(
  roomKey: string,
  after?: string | null,
  /** true: the page starts AT `after` (the row itself, then every row after
   *  it — the rooms API's `from`), not after it. The restore read an unban
   *  cues pages from the oldest row it gave back. */
  inclusive = false
): Promise<RoomFetchDetail> {
  try {
    const qs = after ? `?${inclusive ? "from" : "after"}=${encodeURIComponent(after)}` : "";
    const sentAt = Date.now();
    const askedAt = pageClock();
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages${qs}`,
      { cache: "no-store" }
    );
    const answeredAt = Date.now();
    // requireUser runs BEFORE the limiter in the route, so a 429 here is only
    // ever a signed-in user who has too many rooms open — a verdict about the
    // rate, never about this room.
    if (res.status === 429 || res.status >= 500) return ROOM_FETCH_RETRY;
    if (res.status === 409) {
      // Only the named code is "chat off". Any other conflict is a room that
      // exists and refused this session — no access, never "no backend"
      // (fetchRoomMessages still reads it as null, its old meaning).
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      return body?.error === "CHAT_DISABLED" ? ROOM_CHAT_DISABLED : ROOM_NO_ACCESS;
    }
    if (res.status === 403) {
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (body?.error === "BANNED") return ROOM_BANNED;
      if (body?.error === "MEMBERS_ONLY") return ROOM_MEMBERS_ONLY;
      if (body?.error === "GATE_NOT_MET") return ROOM_GATE_NOT_MET;
      return ROOM_NO_ACCESS;
    }
    if (res.status === 401) return ROOM_NO_ACCESS;
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      admin?: boolean;
      messages?: ServerRoomMessage[];
      memberCount?: unknown;
    };
    if (!data.ok || !Array.isArray(data.messages)) return null;
    const memberCount =
      typeof data.memberCount === "number" && Number.isFinite(data.memberCount)
        ? data.memberCount
        : undefined;
    return {
      admin: data.admin === true,
      messages: data.messages,
      serverClockOffsetMs: clockOffsetFrom(res, sentAt, answeredAt),
      ...(memberCount !== undefined ? { memberCount } : {}),
      askedAt,
    };
  } catch {
    // Transport failure (offline, aborted navigation, JSON parse) — same
    // class as a 5xx, and just as wrong to read as "this room is a demo room".
    return ROOM_FETCH_RETRY;
  }
}

/** Server minus device clock from the Date header. The header is whole
 *  seconds (+500 ms centres the truncation) stamped somewhere inside the
 *  round trip, so the reading is good to about half the round trip; one
 *  slower than 5 s is discarded rather than trusted. */
function clockOffsetFrom(
  res: Response,
  sentAt: number,
  answeredAt: number
): number | undefined {
  const date = Date.parse(res.headers?.get?.("date") ?? "");
  if (!Number.isFinite(date) || answeredAt - sentAt > 5_000) return undefined;
  return date + 500 - (sentAt + answeredAt) / 2;
}

/** A POST that has not answered by now has no usable answer: the write may
 *  still commit, so the send reads "Not confirmed" (see RoomSendOutcome).
 *  ChatRoom sends one at a time, so this also bounds how long the next send
 *  waits behind a hung request. */
const SEND_TIMEOUT_MS = 30_000;

/** What a send's POST answered — the three cases the room must tell apart.
 *  "sent": the server's row. "refused": a refusal the server STATED (a 4xx,
 *  the 429 limiter included, with its JSON error) — nothing was written.
 *  "no-answer": nothing usable came back (a timeout, a 5xx, a dropped
 *  connection, a body that does not read) — the write may have landed. */
export type RoomSendOutcome =
  | { kind: "sent"; message: ServerRoomMessage }
  | { kind: "refused"; status: number; error: string }
  | { kind: "no-answer" };

const NO_ANSWER: RoomSendOutcome = { kind: "no-answer" };

/** The rooms API's clientId grammar (POST answers 400 INVALID_BODY to any
 *  other). */
export const CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/** A send's idempotency key, made once when the message is typed and carried
 *  by every POST of it (Retry included): the POST answers the row it already
 *  wrote for a clientId it has seen, so a retried send never lands twice. */
export function newClientId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  // No randomUUID (an old browser, a non-secure origin): 26 base-36 chars.
  let id = "";
  while (id.length < 26) id += Math.random().toString(36).slice(2);
  return id.slice(0, 26);
}

export async function sendRoomMessage(
  roomKey: string,
  input: {
    body: string;
    imageUrl?: string | null;
    replyToId?: string | null;
    /** The send's idempotency key (newClientId). Sent only when it fits the
     *  route's grammar — a malformed one would refuse the whole send. */
    clientId?: string | null;
  }
): Promise<RoomSendOutcome> {
  const abort =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = abort ? setTimeout(() => abort.abort(), SEND_TIMEOUT_MS) : null;
  const { clientId, ...rest } = input;
  const payload =
    typeof clientId === "string" && CLIENT_ID_PATTERN.test(clientId)
      ? { ...rest, clientId }
      : rest;
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: abort?.signal,
      }
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: unknown;
      message?: ServerRoomMessage;
      error?: unknown;
    } | null;
    if (res.ok) {
      const m = data?.ok === true ? data.message : undefined;
      return m && typeof m.id === "string" && typeof m.createdAt === "string"
        ? { kind: "sent", message: m }
        : NO_ANSWER;
    }
    if (res.status >= 400 && res.status < 500 && typeof data?.error === "string") {
      return { kind: "refused", status: res.status, error: data.error };
    }
    return NO_ANSWER;
  } catch {
    return NO_ANSWER;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A moderation PATCH's answer. ok: the server did it — `notice` is the
 *  notice row it wrote (warn / kick / ban / unban), `message` the row it
 *  changed (pin / unpin / delete), `removedMember` whether a Kick / Ban took
 *  a membership or a frat roster row with it (the server's own word — false
 *  when it said nothing, so a host never adjusts a count on a guess),
 *  `memberCount` the community's member count as that removal left it (the
 *  same transaction's number — ABSOLUTE: a host shows it, never adds to it;
 *  absent when no membership went, from an older server, and for anything
 *  that is not a finite number). Not ok:
 *  `error` is the code the server stated, or NO_ANSWER when nothing usable
 *  came back (the action may still have landed — the next poll shows its
 *  notice if it did). */
export type RoomModerationOutcome =
  | {
      ok: true;
      notice: ServerRoomMessage | null;
      message: ServerRoomMessage | null;
      removedMember: boolean;
      memberCount?: number;
    }
  | { ok: false; status: number | null; error: string };

export const MODERATION_NO_ANSWER = "NO_ANSWER";

export type RoomModerationAction = "pin" | "unpin" | "delete" | "warn" | "kick" | "ban";

async function patchRoom(
  roomKey: string,
  payload: Record<string, unknown>
): Promise<RoomModerationOutcome> {
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: unknown;
      error?: unknown;
      notice?: ServerRoomMessage;
      message?: ServerRoomMessage;
      removedMember?: unknown;
      memberCount?: unknown;
    } | null;
    if (res.ok && data?.ok === true) {
      const row = (m: ServerRoomMessage | undefined) =>
        m && typeof m.id === "string" && typeof m.createdAt === "string" ? m : null;
      const memberCount =
        typeof data.memberCount === "number" && Number.isFinite(data.memberCount)
          ? data.memberCount
          : undefined;
      return {
        ok: true,
        notice: row(data.notice),
        message: row(data.message),
        removedMember: data.removedMember === true,
        ...(memberCount !== undefined ? { memberCount } : {}),
      };
    }
    if (!res.ok && typeof data?.error === "string") {
      return { ok: false, status: res.status, error: data.error };
    }
    return { ok: false, status: res.status, error: MODERATION_NO_ANSWER };
  } catch {
    return { ok: false, status: null, error: MODERATION_NO_ANSWER };
  }
}

/** Pin / unpin / delete a row, or warn / kick / ban its AUTHOR. The server
 *  resolves the author from the message — the client never names a target.
 *  Success only on the server's ok. */
export async function moderateRoomMessage(
  roomKey: string,
  messageId: string,
  action: RoomModerationAction,
  reason?: string
): Promise<RoomModerationOutcome> {
  const trimmed = reason?.trim();
  return patchRoom(roomKey, {
    action,
    messageId,
    ...(trimmed ? { reason: trimmed.slice(0, 280) } : {}),
  });
}

/** Lift a ban (owner only): the RoomBan row is kept, stamped liftedAt, and
 *  the answer's `notice` is the "unban" line every viewer's poll carries. */
export async function unbanRoomUser(
  roomKey: string,
  userId: string
): Promise<RoomModerationOutcome> {
  return patchRoom(roomKey, { action: "unban", userId });
}

/** One live ban, as GET /api/rooms/[roomKey]/bans lists it. */
export interface RoomBanEntry {
  userId: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  reason: string | null;
  createdAt: string;
}

/** The room's live bans — owner only (403 NOT_ADMIN to anyone else). */
export async function fetchRoomBans(
  roomKey: string
): Promise<{ ok: true; bans: RoomBanEntry[] } | { ok: false; status: number | null; error: string }> {
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/bans`,
      { cache: "no-store" }
    );
    const data = (await res.json().catch(() => null)) as {
      bans?: unknown;
      error?: unknown;
    } | null;
    if (res.ok && Array.isArray(data?.bans)) {
      const bans = (data.bans as Partial<RoomBanEntry>[])
        .filter((b): b is RoomBanEntry => typeof b?.userId === "string" && typeof b?.handle === "string")
        .map((b) => ({
          userId: b.userId,
          handle: b.handle,
          displayName: typeof b.displayName === "string" && b.displayName ? b.displayName : b.handle,
          avatarUrl: typeof b.avatarUrl === "string" ? b.avatarUrl : null,
          reason: typeof b.reason === "string" && b.reason.trim() ? b.reason : null,
          createdAt: typeof b.createdAt === "string" ? b.createdAt : "",
        }));
      return { ok: true, bans };
    }
    return {
      ok: false,
      status: res.status,
      error: typeof data?.error === "string" ? data.error : MODERATION_NO_ANSWER,
    };
  } catch {
    return { ok: false, status: null, error: MODERATION_NO_ANSWER };
  }
}

/** Server ids are cuids; seeded/local/system ids carry their prefixes.
 *  Moderation PATCHes only make sense for rows the server owns. */
export function isServerMessageId(id: string): boolean {
  return (
    !id.startsWith("seed-") && !id.startsWith("local-") && !id.startsWith("sys-")
  );
}

/** The notice kind a wire row carries, or null for a plain message (an
 *  unknown kind from a newer server is still a notice — never shown as the
 *  owner speaking). */
export function noticeKindOf(m: Pick<ServerRoomMessage, "kind">): RoomNoticeKind | null {
  const k = m.kind;
  if (k === null || k === undefined) return null;
  return k === "warn" || k === "kick" || k === "ban" || k === "unban" ? k : "warn";
}

/** Map a wire message into the room VM. `mine` keys off the viewer's
 *  handle so the viewer's own rows read right-aligned on every device —
 *  the one thing localStorage could never give the room. A NOTICE (kind set)
 *  is a system line: no author, not the viewer's, nobody to DM or moderate. */
export function vmFromServerMessage(
  m: ServerRoomMessage,
  viewerHandle: string | null | undefined
): ChatMessageVM {
  const notice = noticeKindOf(m);
  if (notice !== null) {
    return {
      id: m.id,
      handle: "system",
      displayName: "System",
      avatarUrl: null,
      text: m.body,
      imageUrl: null,
      ts: Date.parse(m.createdAt) || Date.now(),
      pinned: m.pinnedAt != null,
      mine: false,
      system: true,
      notice,
      clientId: null,
      replyTo: null,
    };
  }
  return {
    id: m.id,
    userId: m.sender.id,
    handle: m.sender.handle,
    displayName: m.sender.displayName,
    avatarUrl: m.sender.avatarUrl,
    text: m.body,
    imageUrl: m.imageUrl,
    ts: Date.parse(m.createdAt) || Date.now(),
    pinned: m.pinnedAt != null,
    mine:
      !!viewerHandle &&
      m.sender.handle.toLowerCase() === viewerHandle.toLowerCase(),
    clientId: typeof m.clientId === "string" ? m.clientId : null,
    replyToId: typeof m.replyToId === "string" ? m.replyToId : null,
    replyTo: null, // resolved by the merger, which holds the id → message map
  };
}
