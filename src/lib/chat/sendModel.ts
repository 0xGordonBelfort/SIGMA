// The send model — what a server-backed room shows of the viewer's own sends
// (THE SEND MODEL in ChatRoom.tsx has the rules). Everything here is PURE
// over one immutable Feed, so it runs the same under StrictMode and under
// tsx (scripts/verify-honest-actions.ts §H); ChatRoom applies each change
// once, in event order, and does every fetch, ref and storage write itself.
// Nothing here touches storage — a send the server has not confirmed lives in
// the mount's memory and nowhere else.

import type { ChatMessageVM } from "./store";
import {
  isServerMessageId,
  vmFromServerMessage,
  type RoomSendOutcome,
  type ServerRoomMessage,
} from "./serverSync";

/** Server clock minus device clock, as last read off a Date header. */
export interface ServerClock {
  offsetMs: number;
  measured: boolean;
}
export const UNMEASURED_CLOCK: ServerClock = { offsetMs: 0, measured: false };

/** How long before its POST began (server time) a send's copy may still be
 *  stamped: the clock reading's own error. Wide only when nothing measured
 *  the clock (no Date header, or a round trip too slow to trust). */
export const SKEW_MS = 5_000;
export const UNMEASURED_SKEW_MS = 120_000;

/** How the room settled: its first real answer. null = not yet. */
export type RoomSettle = "server" | "local" | "no-access" | "chat-off" | null;

/** "queued": waiting for the room to settle, or for the sends ahead of it.
 *  "sending": its POST is on the wire. "refused": the server said no.
 *  "unconfirmed": the POST got no usable answer — it may have landed. */
export type SendPhase = "queued" | "sending" | "refused" | "unconfirmed";

export interface OwnSend {
  /** The `local-` id — the row's key while it is a send. */
  id: string;
  /** The row as typed (its time, its reply quote). */
  row: ChatMessageVM;
  /** What the POST carries. */
  body: string;
  imageUrl: string | null;
  /** The replied-to row's id as chosen — a `local-` id when it is another
   *  of this mount's sends (ChatRoom resolves it when the POST goes out). */
  replyToId: string | null;
  phase: SendPhase;
  /** When its POST began, server clock, and the skew allowed around it. */
  postedAt: number | null;
  skewMs: number;
  /** Feed.arrivals when its POST began: only a row that arrives after that
   *  can be its copy. */
  since: number;
}

export interface Feed {
  /** Every server row this mount has, one per server id, in time order. */
  rows: ChatMessageVM[];
  /** This mount's sends no POST answer has confirmed, in typing order. */
  sends: OwnSend[];
  /** Rows a POST's own answer named: their send is known, they are nobody
   *  else's copy. */
  confirmed: Readonly<Record<string, true>>;
  /** When each row arrived (a running count), and the count so far. */
  arrived: Readonly<Record<string, number>>;
  arrivals: number;
}
export const EMPTY_FEED: Feed = { rows: [], sends: [], confirmed: {}, arrived: {}, arrivals: 0 };

/** Where a send typed now goes, by how the room settled. A room the session
 *  cannot reach refuses at once: the message is never shown as sent. */
export function newSendRoute(
  settled: RoomSettle
): "post" | "queue" | "local" | "refused" {
  if (settled === "server") return "post";
  if (settled === null) return "queue";
  if (settled === "local") return "local";
  return "refused";
}

export function makeSend(
  row: ChatMessageVM,
  imageUrl: string | null,
  replyToId: string | null,
  phase: SendPhase
): OwnSend {
  return { id: row.id, row, body: row.text, imageUrl, replyToId, phase, postedAt: null, skewMs: 0, since: 0 };
}

const byTs = (a: ChatMessageVM, b: ChatMessageVM) => a.ts - b.ts;

export function sendRow(s: OwnSend): ChatMessageVM {
  const status =
    s.phase === "refused" ? "failed" : s.phase === "unconfirmed" ? "unknown" : "pending";
  return { ...s.row, status };
}

/** Is `row` the copy of send `s`? The viewer's own, the same message, no
 *  POST's answer has named it, it arrived after that POST began, and it is
 *  stamped no earlier than shortly before the POST began (server clock). */
function isCopyOf(f: Feed, row: ChatMessageVM, s: OwnSend): boolean {
  return (
    row.mine === true &&
    s.postedAt !== null &&
    !f.confirmed[row.id] &&
    (f.arrived[row.id] ?? 0) > s.since &&
    row.text === s.body &&
    (row.imageUrl ?? null) === s.imageUrl &&
    row.ts >= s.postedAt - s.skewMs
  );
}

/** Which server row is the copy of which unanswered send — DERIVED from the
 *  whole feed every time, never decided once and kept, so a POST's own answer
 *  later can always correct a guess. Rows in time order each take the
 *  earliest-posted in-flight send they fit, else the earliest-posted "Not
 *  confirmed" one: one row per send. */
export function matchCopies(f: Feed): Map<string, OwnSend> {
  const pairs = new Map<string, OwnSend>();
  const open = f.sends
    .filter((s) => s.phase === "sending" || s.phase === "unconfirmed")
    .sort((a, b) => (a.postedAt ?? 0) - (b.postedAt ?? 0));
  if (open.length === 0) return pairs;
  for (const row of f.rows) {
    const fits = (phase: SendPhase) =>
      open.find((s) => s.phase === phase && isCopyOf(f, row, s));
    const s = fits("sending") ?? fits("unconfirmed");
    if (!s) continue;
    pairs.set(row.id, s);
    open.splice(open.indexOf(s), 1);
  }
  return pairs;
}

/** What the room shows. A copy of an in-flight send is HELD — the send
 *  shows, "Sending…", until its POST answers. A copy of a "Not confirmed"
 *  send DELIVERS it — the row shows, the send does not. */
export function feedView(f: Feed): ChatMessageVM[] {
  if (f.sends.length === 0) return f.rows;
  const held = new Set<string>();
  const delivered = new Set<string>();
  for (const [rowId, s] of matchCopies(f)) {
    if (s.phase === "sending") held.add(rowId);
    else delivered.add(s.id);
  }
  return [
    ...f.rows.filter((r) => !held.has(r.id)),
    ...f.sends.filter((s) => !delivered.has(s.id)).map(sendRow),
  ].sort(byTs);
}

/** The server row a "Not confirmed" send was delivered as (the copy
 *  matchCopies pairs with it), or null. An in-flight send's copy is only
 *  held, never known to be its own until the POST answers. */
export function copyIdOf(f: Feed, sendId: string): string | null {
  for (const [rowId, s] of matchCopies(f)) {
    if (s.id === sendId) return s.phase === "unconfirmed" ? rowId : null;
  }
  return null;
}

/** The server id a reply goes out threaded to (rule 4): a server row's own
 *  id; for another of this mount's sends, the row its POST answered
 *  (`known`), else the copy that delivered it. null: its parent never became
 *  a server row this mount knows — the reply goes unthreaded. */
export function replyTargetId(
  f: Feed,
  parent: string | null,
  known: ReadonlyMap<string, string>
): string | null {
  if (parent === null) return null;
  if (isServerMessageId(parent)) return parent;
  return known.get(parent) ?? copyIdOf(f, parent);
}

/** A server row left the room (an admin's delete, the server's tombstone).
 *  A "Not confirmed" send it had delivered goes with it: that send IS the
 *  row, and must not come back as "Not confirmed" — with a Retry that would
 *  post the deleted message again. */
export function dropRow(f: Feed, rowId: string): Feed {
  if (!f.rows.some((r) => r.id === rowId)) return f;
  const s = matchCopies(f).get(rowId);
  return {
    ...f,
    rows: f.rows.filter((r) => r.id !== rowId),
    sends: s && s.phase === "unconfirmed" ? f.sends.filter((x) => x.id !== s.id) : f.sends,
  };
}

/** Seeded history's ids (lib/chat/store's seedRoomHistory). */
const SEEDED = "seed-";

/** What the room shows, by how it settled (THE SEND MODEL in ChatRoom.tsx).
 *  "server": the server's rows with this mount's unconfirmed sends and
 *  notices — nothing the device stored. "local" (no backend): the local
 *  layer, which is the whole room. "no-access" / "chat-off": the seeded
 *  history and nothing stored — the old local-first model stored sends a
 *  403 kept on the device, which never reached anyone and would read as
 *  delivered — plus this mount's refused sends and notices. Not settled
 *  yet: only what this mount typed and announced; null (the spinner) when
 *  that is nothing. */
export function roomView(
  settled: RoomSettle,
  f: Feed,
  local: readonly ChatMessageVM[] | null,
  notices: readonly ChatMessageVM[]
): ChatMessageVM[] | null {
  if (settled === "server") {
    const rows = feedView(f);
    return notices.length === 0 ? rows : [...rows, ...notices].sort(byTs);
  }
  const extra = [...feedView({ ...EMPTY_FEED, sends: f.sends }), ...notices];
  const base =
    settled === null || local === null
      ? null
      : settled === "local"
        ? [...local]
        : local.filter((m) => m.id.startsWith(SEEDED));
  if (base === null) return extra.length > 0 ? extra.sort(byTs) : null;
  return extra.length === 0 ? base : [...base, ...extra].sort(byTs);
}

export function addSend(f: Feed, s: OwnSend): Feed {
  return { ...f, sends: [...f.sends, s] };
}

function patchSend(f: Feed, id: string, fn: (s: OwnSend) => OwnSend | null): Feed {
  const s = f.sends.find((x) => x.id === id);
  if (!s) return f;
  const next = fn(s);
  if (next === s) return f;
  return {
    ...f,
    sends: next ? f.sends.map((x) => (x.id === id ? next : x)) : f.sends.filter((x) => x.id !== id),
  };
}

/** The POST is going out (deviceNow, on `clock`). `unthread`: the reply's
 *  parent never became a server row, so it goes unthreaded — and stops
 *  showing a quote. */
export function startPost(
  f: Feed,
  id: string,
  deviceNow: number,
  clock: ServerClock,
  unthread: boolean
): Feed {
  return patchSend(f, id, (s) => ({
    ...s,
    phase: "sending",
    postedAt: deviceNow + clock.offsetMs,
    skewMs: clock.measured ? SKEW_MS : UNMEASURED_SKEW_MS,
    since: f.arrivals,
    replyToId: unthread ? null : s.replyToId,
    row: unthread ? { ...s.row, replyTo: null } : s.row,
  }));
}

/** Retry: the send goes back in line, as if typed at `ts`. */
export function requeueSend(f: Feed, id: string, ts: number): Feed {
  return patchSend(f, id, (s) =>
    s.phase === "refused" || s.phase === "unconfirmed"
      ? { ...s, phase: "queued", postedAt: null, skewMs: 0, row: { ...s.row, ts } }
      : s
  );
}

/** Discard: only a send nothing is sending. */
export function discardSend(f: Feed, id: string): Feed {
  return patchSend(f, id, (s) =>
    s.phase === "refused" || s.phase === "unconfirmed" ? null : s
  );
}

/** The quoted parent of a server row, from what the feed holds. */
function quoted(
  vm: ChatMessageVM,
  replyToId: string | null,
  rows: readonly ChatMessageVM[],
  fallback: ChatMessageVM["replyTo"] = null
): ChatMessageVM {
  if (!replyToId) return vm;
  const parent = rows.find((r) => r.id === replyToId);
  const replyTo = parent
    ? { handle: parent.handle, displayName: parent.displayName, text: parent.text }
    : fallback;
  return replyTo ? { ...vm, replyTo } : vm;
}

/** New rows join in time order, each stamped with its arrival. */
function addRows(f: Feed, fresh: ChatMessageVM[]): Feed {
  if (fresh.length === 0) return f;
  const arrived = { ...f.arrived };
  let arrivals = f.arrivals;
  for (const r of fresh) arrived[r.id] = ++arrivals;
  return { ...f, rows: [...f.rows, ...fresh].sort(byTs), arrived, arrivals };
}

/** A GET / poll page arrived. A row the feed has takes the server's deleted
 *  / pinned flags (the only authority for it) — a deleted one leaves through
 *  dropRow, taking the send it delivered with it; a new one joins. */
export function receivePoll(
  f: Feed,
  batch: readonly ServerRoomMessage[],
  viewer: string | null
): Feed {
  let next = f;
  const fresh: ChatMessageVM[] = [];
  for (const raw of batch) {
    const shown = next.rows.find((r) => r.id === raw.id);
    if (shown) {
      if (raw.deleted) next = dropRow(next, raw.id);
      else if ((raw.pinnedAt != null) !== (shown.pinned === true)) {
        next = {
          ...next,
          rows: next.rows.map((r) => (r.id === raw.id ? { ...r, pinned: raw.pinnedAt != null } : r)),
        };
      }
      continue;
    }
    if (raw.deleted || fresh.some((r) => r.id === raw.id)) continue;
    fresh.push(quoted(vmFromServerMessage(raw, viewer), raw.replyToId, [...next.rows, ...fresh]));
  }
  return addRows(next, fresh);
}

/** A send's POST answered. A row: the send is that row — exactly one row per
 *  server id, and no other send's copy. A refusal: "Not sent". No usable
 *  answer: "Not confirmed" — delivered as soon as a copy is matched to it. */
export function answerSend(f: Feed, id: string, out: RoomSendOutcome): Feed {
  const send = f.sends.find((s) => s.id === id);
  if (out.kind === "sent") {
    const m = out.message;
    const rest: Feed = {
      ...f,
      sends: f.sends.filter((s) => s.id !== id),
      confirmed: { ...f.confirmed, [m.id]: true },
    };
    if (f.rows.some((r) => r.id === m.id)) return rest;
    // The POST's row is the sender's by definition — whatever the room knows
    // of the viewer yet.
    const vm = vmFromServerMessage(m, m.sender.handle);
    return addRows(rest, [quoted(vm, m.replyToId, f.rows, send?.row.replyTo ?? null)]);
  }
  if (send?.phase !== "sending") return f;
  return patchSend(f, id, (s) => ({ ...s, phase: out.kind === "refused" ? "refused" : "unconfirmed" }));
}

/** The room settled with sends waiting (typed before it answered), in typing
 *  order, and the notices (system lines) this mount announced meanwhile.
 *  "server": POST the sends, in that order. "local" (no backend): sends and
 *  notices are plain local messages — `local` is what the local layer stores,
 *  in time order. "no-access" / "chat-off": the sends cannot go — "Not sent".
 *  Anywhere but "local", notices stay in memory, never stored. */
export function settleQueue(
  queued: readonly OwnSend[],
  verdict: Exclude<RoomSettle, null>,
  notices: readonly ChatMessageVM[] = []
): { post: string[]; local: ChatMessageVM[]; apply: (f: Feed) => Feed } {
  const ids = new Set(queued.map((s) => s.id));
  if (verdict === "server") {
    return { post: queued.map((s) => s.id), local: [], apply: (f) => f };
  }
  if (verdict === "local") {
    return {
      post: [],
      local: [...queued.map((s) => ({ ...s.row, status: undefined })), ...notices].sort(byTs),
      apply: (f) => ({ ...f, sends: f.sends.filter((s) => !ids.has(s.id)) }),
    };
  }
  return {
    post: [],
    local: [],
    apply: (f) => ({
      ...f,
      sends: f.sends.map((s) => (ids.has(s.id) && s.phase === "queued" ? { ...s, phase: "refused" } : s)),
    }),
  };
}

/** One step at a time, in call order: every send of a room goes out after
 *  the ones before it have answered (typing order on the server, and a reply
 *  to the viewer's own send goes out once that send has its server id). */
export function serialChain(): (step: () => Promise<void>) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (step) => (tail = tail.then(step).catch(() => {}));
}
