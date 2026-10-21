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
  noticeKindOf,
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

/** How the room settled: its first real answer. null = not yet. "banned"
 *  (403 BANNED, on any read or send) and "removed" (a frat that stopped
 *  holding the viewer: 403 MEMBERS_ONLY after the room was readable) are
 *  final, like "chat-off": nothing of the room shows and nothing sends. */
export type RoomSettle =
  | "server"
  | "local"
  | "no-access"
  | "chat-off"
  | "banned"
  | "removed"
  | null;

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
  /** The send's idempotency key, made when it was typed and carried by every
   *  POST of it — a Retry included, so a retried send the server already
   *  wrote is answered with that row, never written twice. A server row
   *  carrying it IS this send's row (matchCopies). null: none (a send made
   *  without one pairs by the text / time rule alone). */
  clientId: string | null;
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

/** A person, as a ban or an unban names them: their user id where known,
 *  else the handle. */
export interface FeedPerson {
  id: string | null;
  handle: string;
}

/** A ban this mount saw take effect: who and when (server clock). */
export interface FeedBan extends FeedPerson {
  ts: number;
}

/** A row a ban took (Feed.hidden) or an unban gave back (Feed.lifted): whose
 *  it is, and its time (server clock) — where the room pages from to find it
 *  again. */
export interface HiddenRow extends FeedPerson {
  ts: number;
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
  /** Server ids that left the room (a tombstone, an admin's delete, a ban):
   *  never shown again on this mount, whatever a page read before it or a
   *  POST's answer still carries. */
  gone: Readonly<Record<string, true>>;
  /** The bans this mount saw take effect (a ban notice, the owner's own ban
   *  answer). A LATER page's row by that person, stamped at or before the
   *  ban, never joins: it was read before the ban committed, and every fresh
   *  read hides it. An unban after it lifts it (liftBan). */
  bans: readonly FeedBan[];
  /** The rows a ban took, by whose they are — every one also in `gone`. A
   *  ban is reversible where a delete is not: lifting it (liftBan) takes its
   *  rows out of `gone` and into `lifted`, so the next page that carries them
   *  brings them back. A tombstone for one takes it out of here first:
   *  deleted is for good, whatever an unban says. */
  hidden: Readonly<Record<string, HiddenRow>>;
  /** The rows an unban gave back (liftBan) that no page has carried since —
   *  what the room's restore read pages for. One leaves when a page carries
   *  it (it joins), when a tombstone says it was deleted, when a re-ban takes
   *  it again (back into `hidden`), or when the restore read found no page
   *  serving it (forgetLifted). */
  lifted: Readonly<Record<string, HiddenRow>>;
}
export const EMPTY_FEED: Feed = {
  rows: [],
  sends: [],
  confirmed: {},
  arrived: {},
  arrivals: 0,
  gone: {},
  bans: [],
  hidden: {},
  lifted: {},
};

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
  phase: SendPhase,
  clientId: string | null = null
): OwnSend {
  return { id: row.id, row, body: row.text, imageUrl, replyToId, clientId, phase, postedAt: null, skewMs: 0, since: 0 };
}

const byTs = (a: ChatMessageVM, b: ChatMessageVM) => a.ts - b.ts;

export function sendRow(s: OwnSend): ChatMessageVM {
  const status =
    s.phase === "refused" ? "failed" : s.phase === "unconfirmed" ? "unknown" : "pending";
  return { ...s.row, status };
}

/** A row that carries a clientId is paired by it alone (exactCopyOf);
 *  only a row without one falls back to the text / time rule. */
const carriesClientId = (row: ChatMessageVM) =>
  typeof row.clientId === "string" && row.clientId !== "";

/** Is `row` EXACTLY send `s`'s row? A row carrying the clientId that send
 *  was typed with. No text, time, arrival or authorship guess: the server
 *  wrote that key from that send's POST (this one or an earlier try of it),
 *  and serves a row's clientId to its own sender only — so the row is the
 *  viewer's even before the room knows the viewer's handle (`mine` false),
 *  and it proves the send landed whatever the send's phase now: refused (a
 *  Retry the limiter turned away), or queued (a Retry waiting in line). */
function exactCopyOf(row: ChatMessageVM, s: OwnSend): boolean {
  return row.system !== true && s.clientId !== null && row.clientId === s.clientId;
}

/** Is `row` the copy of send `s`, for a row that carries NO clientId (another
 *  client, an older row)? The viewer's own, the same message, no POST's
 *  answer has named it, it arrived after that POST began, and it is stamped
 *  no earlier than shortly before the POST began (server clock). */
function isCopyOf(f: Feed, row: ChatMessageVM, s: OwnSend): boolean {
  return (
    row.mine === true &&
    row.system !== true &&
    !carriesClientId(row) &&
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
 *  later can always correct a guess. First every row that carries a clientId
 *  takes the send it names (exact — it beats any identical text — and it
 *  delivers even a "Not sent" send or a Retry still waiting in line: the row
 *  is proof it landed); then the rows without one, in time order, each take
 *  the earliest-posted in-flight send left that they fit, else the
 *  earliest-posted "Not confirmed" one: one row per send. A row carrying a
 *  clientId no send of this mount has is nobody's copy. */
export function matchCopies(f: Feed): Map<string, OwnSend> {
  const pairs = new Map<string, OwnSend>();
  const open = f.sends
    .filter(
      (s) =>
        s.phase === "sending" ||
        s.phase === "unconfirmed" ||
        s.phase === "refused" ||
        (s.phase === "queued" && s.clientId !== null)
    )
    .sort((a, b) => (a.postedAt ?? 0) - (b.postedAt ?? 0));
  if (open.length === 0) return pairs;
  const take = (row: ChatMessageVM, s: OwnSend) => {
    pairs.set(row.id, s);
    open.splice(open.indexOf(s), 1);
  };
  for (const row of f.rows) {
    if (!carriesClientId(row)) continue;
    const s = open.find((x) => exactCopyOf(row, x));
    if (s) take(row, s);
  }
  // The text / time rule never pairs a refused send (its text is no proof)
  // nor a queued one (nothing of it is on the wire).
  for (let i = open.length - 1; i >= 0; i--) {
    if (open[i].phase === "refused" || open[i].phase === "queued") open.splice(i, 1);
  }
  for (const row of f.rows) {
    if (carriesClientId(row) || open.length === 0) continue;
    const fits = (phase: SendPhase) =>
      open.find((s) => s.phase === phase && isCopyOf(f, row, s));
    const s = fits("sending") ?? fits("unconfirmed");
    if (s) take(row, s);
  }
  return pairs;
}

/** What the room shows. A copy of an in-flight send is HELD — the send
 *  shows, "Sending…", until its POST answers. A copy of a "Not confirmed"
 *  send (or the exact row of a "Not sent" one, or of a Retry waiting in
 *  line) DELIVERS it — the row shows, the send does not. */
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

/** The server row a "Not confirmed" (or exactly-matched "Not sent" or
 *  queued) send was delivered as (the copy matchCopies pairs with it), or
 *  null. An in-flight send's copy is only held, never known to be its own
 *  until the POST answers. */
export function copyIdOf(f: Feed, sendId: string): string | null {
  for (const [rowId, s] of matchCopies(f)) {
    if (s.id === sendId) return s.phase !== "sending" ? rowId : null;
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

/** A server row left the room (an admin's delete, the server's tombstone,
 *  a ban). A send it had delivered goes with it: that send IS the row, and
 *  must not come back as "Not confirmed" / "Not sent" — with a Retry that
 *  would post the deleted message again. A reply that quoted it stops
 *  quoting it (a fresh mount's read has no quote of a row it does not
 *  serve), and the id is gone for good on this mount. */
export function dropRow(f: Feed, rowId: string): Feed {
  if (!f.rows.some((r) => r.id === rowId)) return f;
  const s = matchCopies(f).get(rowId);
  const sends = s && s.phase !== "sending" ? f.sends.filter((x) => x.id !== s.id) : f.sends;
  return {
    ...f,
    rows: f.rows
      .filter((r) => r.id !== rowId)
      .map((r) => (r.replyToId === rowId && r.replyTo ? { ...r, replyTo: null } : r)),
    sends: sends.map((x) =>
      x.replyToId === rowId && x.row.replyTo ? { ...x, row: { ...x.row, replyTo: null } } : x
    ),
    gone: { ...f.gone, [rowId]: true },
  };
}

/** Is `r` by the person `who` names? By user id where both have one, else by
 *  handle. Never a system line. */
function byAuthor(r: ChatMessageVM, who: { id?: string | null; handle: string }): boolean {
  if (r.system === true) return false;
  return r.userId && who.id
    ? r.userId === who.id
    : r.handle.toLowerCase() === who.handle.toLowerCase();
}

/** Do two namings (a ban, an unban, a hidden row's author) name one person?
 *  By user id where both have one, else by handle. */
function samePerson(a: FeedPerson, b: FeedPerson): boolean {
  return a.id && b.id ? a.id === b.id : a.handle.toLowerCase() === b.handle.toLowerCase();
}

/** Remember a ban (one entry per person, the latest ban's time). */
function noteBan(f: Feed, ban: FeedBan): Feed {
  const had = f.bans.find((b) => samePerson(b, ban));
  if (had && had.ts >= ban.ts) return f;
  return { ...f, bans: [...f.bans.filter((b) => !samePerson(b, ban)), ban] };
}

/** A ban took effect: the banned person's rows the feed shows from before
 *  `until` leave it (dropRow each — notices about them stay), and the ban is
 *  remembered, so a later page read before it committed cannot bring one
 *  back. Matched by the author's user id where the row has one, else by
 *  handle. Each row it takes is `hidden` as well as gone — an unban can give
 *  it back (liftBan). A row an earlier unban gave back that no page has
 *  carried yet (`lifted`) is taken again the same way: hidden and gone. */
export function dropAuthorRows(
  f: Feed,
  who: { id?: string | null; handle: string },
  until: number
): Feed {
  const person: FeedPerson = { id: who.id ?? null, handle: who.handle };
  const theirs = f.rows.filter((r) => r.ts <= until && byAuthor(r, who));
  let next = noteBan(f, { ...person, ts: until });
  for (const r of theirs) next = dropRow(next, r.id);
  const back = Object.entries(next.lifted).filter(([, r]) => r.ts <= until && samePerson(r, person));
  if (theirs.length === 0 && back.length === 0) return next;
  const hidden = { ...next.hidden };
  for (const r of theirs) hidden[r.id] = { ...person, ts: r.ts };
  if (back.length === 0) return { ...next, hidden };
  const lifted = { ...next.lifted };
  const gone = { ...next.gone };
  for (const [id, r] of back) {
    // A fresh entry: a later unban's lift is not this one (forgetLifted).
    hidden[id] = { ...r };
    gone[id] = true;
    delete lifted[id];
  }
  return { ...next, hidden, lifted, gone };
}

/** A ban was lifted (an "unban" notice, or the owner's own Unban answer) at
 *  `at` (server clock). The ban this mount remembered for that person, if it
 *  is no later than the lift (a re-ban after it stands), is forgotten — a
 *  later page's row by them joins again — and the rows it took leave `gone`
 *  and `hidden` for `lifted`, so the next page that carries them lets them
 *  join, each once. A poll only brings rows newer than its cursor, so the
 *  room reads for them: its first page, then (for rows older than that) the
 *  pages from the oldest of them (ChatRoom's restore read, Feed.lifted). A
 *  row deleted meanwhile is not among them (its tombstone took it out of
 *  `hidden`), and nothing deleted ever comes back. Nothing changes when no
 *  remembered ban is lifted. */
export function liftBan(f: Feed, who: FeedPerson, at: number): Feed {
  const isLifted = (b: FeedBan) => samePerson(b, who) && b.ts <= at;
  if (!f.bans.some(isLifted)) return f;
  const gone = { ...f.gone };
  const hidden = { ...f.hidden };
  const lifted = { ...f.lifted };
  for (const [id, row] of Object.entries(f.hidden)) {
    if (!samePerson(row, who)) continue;
    delete gone[id];
    delete hidden[id];
    lifted[id] = row;
  }
  return { ...f, bans: f.bans.filter((b) => !isLifted(b)), gone, hidden, lifted };
}

/** The rows of `asked` (Feed.lifted as a restore read found it when it
 *  began) the feed still waits for: still lifted, by that same lift — a row
 *  taken again by a re-ban, or given back by a later unban since, is that
 *  later lift's, not this read's. */
export function stillLifted(
  f: Feed,
  asked: Readonly<Record<string, HiddenRow>>
): Record<string, HiddenRow> {
  const out: Record<string, HiddenRow> = {};
  for (const [id, row] of Object.entries(asked)) if (f.lifted[id] === row) out[id] = row;
  return out;
}

/** The restore read paged as far as it pages and no page carried these: the
 *  server does not serve them (deleted, banned again, or past what one read
 *  pages through), so the room stops waiting for them. Only the entries of
 *  the same lift (stillLifted) — never a later unban's. Nothing else moves:
 *  a page that carries one later still lets it join. */
export function forgetLifted(f: Feed, which: Readonly<Record<string, HiddenRow>>): Feed {
  const drop = Object.keys(stillLifted(f, which));
  if (drop.length === 0) return f;
  const lifted = { ...f.lifted };
  for (const id of drop) delete lifted[id];
  return { ...f, lifted };
}

/** A row deleted for good is no ban's to give back — hidden or lifted. */
function unhide(f: Feed, id: string): Feed {
  if (!f.hidden[id] && !f.lifted[id]) return f;
  const hidden = { ...f.hidden };
  const lifted = { ...f.lifted };
  delete hidden[id];
  delete lifted[id];
  return { ...f, hidden, lifted };
}

/** Rows that joined are no longer waited for. */
function landed(f: Feed, joined: readonly ChatMessageVM[]): Feed {
  if (!joined.some((r) => f.lifted[r.id])) return f;
  const lifted = { ...f.lifted };
  for (const r of joined) delete lifted[r.id];
  return { ...f, lifted };
}

/** Seeded history's ids (lib/chat/store's seedRoomHistory). */
const SEEDED = "seed-";

/** What the room shows, by how it settled (THE SEND MODEL in ChatRoom.tsx).
 *  "server": the server's rows with this mount's unconfirmed sends and
 *  notices — nothing the device stored. "local" (no backend): the local
 *  layer, which is the whole room. "no-access" / "chat-off": the seeded
 *  history and nothing stored — the old local-first model stored sends a
 *  403 kept on the device, which never reached anyone and would read as
 *  delivered — plus this mount's refused sends and notices. "banned" /
 *  "removed": nothing of the local layer at all (the room renders its final
 *  state). Not settled yet: only what this mount typed and announced; null
 *  (the spinner) when that is nothing. */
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
        : settled === "banned" || settled === "removed"
          ? []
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

/** A send's turn came while its own row (the one carrying its clientId —
 *  an earlier try's write) was already in the feed: it landed, and there is
 *  nothing to post again. The send leaves, the row is its. Only an EXACT
 *  copy confirms a send this way; anything else is unchanged. */
export function confirmByCopy(f: Feed, id: string): Feed {
  const s = f.sends.find((x) => x.id === id);
  const rowId = s ? copyIdOf(f, id) : null;
  if (!s || rowId === null) return f;
  const row = f.rows.find((r) => r.id === rowId);
  if (!row || s.clientId === null || row.clientId !== s.clientId) return f;
  return {
    ...f,
    sends: f.sends.filter((x) => x.id !== id),
    confirmed: { ...f.confirmed, [rowId]: true },
  };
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

/** A tombstone for a row this mount never showed (deleted before a page
 *  carried it). The id is gone for good; and when it carries the clientId of
 *  one of this mount's sends — the server serves a row's key to its sender
 *  only — that send landed and was deleted: it leaves too, never to offer a
 *  Retry that would post the deleted message again. A send whose POST is on
 *  the wire is left for that POST's answer (answerSend drops it then). */
function unseenTombstone(f: Feed, raw: ServerRoomMessage): Feed {
  const key = typeof raw.clientId === "string" && raw.clientId !== "" ? raw.clientId : null;
  const sends =
    key === null ? f.sends : f.sends.filter((s) => s.phase === "sending" || s.clientId !== key);
  // A row a ban took and an admin then deleted: no unban brings it back.
  const g = unhide(f, raw.id);
  if (g.gone[raw.id] && sends.length === g.sends.length) return g;
  return { ...g, sends, gone: g.gone[raw.id] ? g.gone : { ...g.gone, [raw.id]: true } };
}

/** The rows of the feed (and this mount's sends) that reply to a row that
 *  just joined and show no quote of it — a ban took the quote with its
 *  parent (dropRow), and the unban brought the parent back — quote it again,
 *  as a fresh read of the room would. */
function requote(f: Feed, joined: readonly ChatMessageVM[]): Feed {
  if (joined.length === 0) return f;
  const parents = new Map(joined.map((r) => [r.id, r]));
  const quoteOf = (id: string | null | undefined) => {
    const p = id ? parents.get(id) : undefined;
    return p ? { handle: p.handle, displayName: p.displayName, text: p.text } : null;
  };
  let touched = false;
  const rows = f.rows.map((r) => {
    if (r.replyTo || !r.replyToId) return r;
    const replyTo = quoteOf(r.replyToId);
    if (!replyTo) return r;
    touched = true;
    return { ...r, replyTo };
  });
  const sends = f.sends.map((s) => {
    if (s.row.replyTo || !s.replyToId) return s;
    const replyTo = quoteOf(s.replyToId);
    if (!replyTo) return s;
    touched = true;
    return { ...s, row: { ...s.row, replyTo } };
  });
  return touched ? { ...f, rows, sends } : f;
}

/** A NEW notice of `kind` in this page (not one the feed already holds),
 *  as the person it names and when. */
function freshNotices(
  f: Feed,
  batch: readonly ServerRoomMessage[],
  kind: "ban" | "unban",
  viewer: string | null
): FeedBan[] {
  const out: FeedBan[] = [];
  for (const raw of batch) {
    if (noticeKindOf(raw) !== kind || !raw.target || raw.deleted) continue;
    if (f.gone[raw.id] || f.rows.some((r) => r.id === raw.id)) continue;
    out.push({ id: raw.target.id, handle: raw.target.handle, ts: vmFromServerMessage(raw, viewer).ts });
  }
  return out;
}

/** A Kick / Ban notice that is news to this feed — what a host's member
 *  count follows (ChatRoom's onMemberNotice). `id` is the notice row's. */
export interface MemberNotice {
  id: string;
  kind: "kick" | "ban";
  target: { id: string; handle: string };
}

/** Where a mount's member notices start: the newest createdAt its FIRST page
 *  carried. Everything that page carried is history (to a viewer opening the
 *  room now, last week's Kick is not a Kick), and so is anything older: a
 *  later page can carry rows from before it — a re-opened room's newest page,
 *  a restore read paging back through what the mount holds — and a notice
 *  there that the feed does not hold (one the first page left out) is still
 *  not news. The poll itself reads strictly after its cursor, the first
 *  page's newest row, so it never brings one. Erring that way leaves a count
 *  stale, never moves it on a guess. A page with no rows has no history to
 *  replay: -Infinity, every notice after it is news. A createdAt that does
 *  not parse moves nothing. */
export function memberNoticeFloor(batch: readonly ServerRoomMessage[]): number {
  let floor = -Infinity;
  for (const raw of batch) {
    const at = Date.parse(raw.createdAt);
    if (at > floor) floor = at;
  }
  return floor;
}

/** The Kick / Ban notices in this page that are NEWS: not a row the feed
 *  shows, not one it saw leave (`gone`), not deleted, about someone (a
 *  target), and created no earlier than `floor` (memberNoticeFloor of the
 *  mount's first page) — each once, in page order. Judged on the feed as it
 *  stood BEFORE the page merged: receivePoll then holds every one of them,
 *  so a later page re-carrying it finds it held and it is never news twice
 *  — the moderator's poll included, once their own PATCH merged the notice
 *  it answered. A Warn moves no member and an Unban gives no membership
 *  back: neither is a member notice. */
export function freshMemberNotices(
  f: Feed,
  batch: readonly ServerRoomMessage[],
  floor: number
): MemberNotice[] {
  const out: MemberNotice[] = [];
  for (const raw of batch) {
    const kind = noticeKindOf(raw);
    if ((kind !== "kick" && kind !== "ban") || !raw.target || raw.deleted) continue;
    if (f.gone[raw.id] || f.rows.some((r) => r.id === raw.id)) continue;
    if (out.some((n) => n.id === raw.id)) continue;
    if (!(Date.parse(raw.createdAt) >= floor)) continue;
    out.push({ id: raw.id, kind, target: { id: raw.target.id, handle: raw.target.handle } });
  }
  return out;
}

/** A GET / poll page arrived. A row the feed has takes the server's deleted
 *  / pinned flags (the only authority for it) — a deleted one leaves through
 *  dropRow, taking the send it delivered with it; a new one joins (a
 *  tombstone for one never shown takes the send it names — unseenTombstone).
 *  A NEW ban notice also takes the banned person's rows the feed already
 *  showed from before it: the server stops serving them (GET excludes a live
 *  ban's author), but a poll only brings newer rows, so a viewer already in
 *  the room would keep the history the ban hid. Rows in the same page are the
 *  server's current answer and stay (an unban since makes them legitimate);
 *  a LATER page's row by someone this mount already saw banned, from before
 *  that ban, does not join (Feed.bans). Quotes resolve after the drops, so a
 *  reply never quotes a row the ban took.
 *
 *  A NEW unban notice lifts the ban it follows (liftBan) BEFORE the page's
 *  rows are judged — the page was read after the lift, and the rows the ban
 *  hid may ride in it (the room's first-page read, which the notice cues) —
 *  and a ban notice in the same page that an unban there follows takes
 *  nothing: the page says they are unbanned. A row that joins quotes back
 *  into the replies to it (requote). */
export function receivePoll(
  f: Feed,
  batch: readonly ServerRoomMessage[],
  viewer: string | null
): Feed {
  const unbans = freshNotices(f, batch, "unban", viewer);
  let next = f;
  for (const u of unbans) next = liftBan(next, u, u.ts);
  /** The bans still standing once this page's unbans are counted. */
  const standing = next.bans;
  const fresh: { vm: ChatMessageVM; replyToId: string | null }[] = [];
  const bans: FeedBan[] = [];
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
    if (raw.deleted) {
      next = unseenTombstone(next, raw);
      continue;
    }
    if (next.gone[raw.id] || fresh.some((x) => x.vm.id === raw.id)) continue;
    const vm = vmFromServerMessage(raw, viewer);
    if (noticeKindOf(raw) === "ban" && raw.target) {
      bans.push({ id: raw.target.id, handle: raw.target.handle, ts: vm.ts });
    } else if (standing.some((b) => vm.ts <= b.ts && byAuthor(vm, b))) {
      // Read before a ban this mount already saw (the owner's own poll
      // racing their Ban): every fresh read hides it.
      continue;
    }
    fresh.push({ vm, replyToId: raw.replyToId });
  }
  // `next` holds only rows from BEFORE this page (the page's own join
  // below): the page itself is the server's current answer. A ban this page
  // also shows lifted takes nothing.
  for (const ban of bans) {
    if (unbans.some((u) => samePerson(u, ban) && u.ts >= ban.ts)) continue;
    next = dropAuthorRows(next, ban, ban.ts);
  }
  const joined: ChatMessageVM[] = [];
  for (const x of fresh) joined.push(quoted(x.vm, x.replyToId, [...next.rows, ...joined]));
  return landed(requote(addRows(next, joined), joined), joined);
}

/** A send's POST answered. A row: the send is that row — exactly one row per
 *  server id, and no other send's copy. A deleted row (the idempotent answer
 *  to a Retry of a send an admin deleted since, or a row this mount already
 *  saw leave): the send landed and is gone for everyone — it leaves, and no
 *  row joins. A refusal: "Not sent". No usable answer: "Not confirmed" —
 *  delivered as soon as a copy is matched to it. */
export function answerSend(f: Feed, id: string, out: RoomSendOutcome): Feed {
  const send = f.sends.find((s) => s.id === id);
  if (out.kind === "sent") {
    const m = out.message;
    const rest: Feed = {
      ...f,
      sends: f.sends.filter((s) => s.id !== id),
      confirmed: { ...f.confirmed, [m.id]: true },
    };
    if (m.deleted === true || f.gone[m.id]) {
      const left = m.deleted === true ? unhide(dropRow(rest, m.id), m.id) : dropRow(rest, m.id);
      return left.gone[m.id] ? left : { ...left, gone: { ...left.gone, [m.id]: true } };
    }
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
 *  in time order. "no-access" / "chat-off" / "banned" / "removed": the sends
 *  cannot go — "Not sent". Anywhere but "local", notices stay in memory,
 *  never stored. */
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
