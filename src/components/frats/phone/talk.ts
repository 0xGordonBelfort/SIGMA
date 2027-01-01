// A frat's room as this phone has it: what was read, what is being said, and how the two go
// together. The rules are those of the desktop's room (lib/chat/sendModel): the server's rows are
// the history, a message of the reader's own is "sending" until its own answer came, and what is
// done with a message shows once the server has done it. This drives them: reading, asking again,
// and one message after the other. Nothing here knows of React (useFratChat), so talk.check.ts runs
// it against a made-up server (madeRoom.ts).

import {
  addSend,
  answerSend,
  confirmByCopy,
  copyIdOf,
  discardSend,
  dropAuthorRows,
  dropRow,
  EMPTY_FEED,
  feedView,
  forgetLifted,
  liftBan,
  makeSend,
  receivePoll,
  replyTargetId,
  requeueSend,
  serialChain,
  settleQueue,
  startPost,
  stillLifted,
  UNMEASURED_CLOCK,
  type Feed,
  type HiddenRow,
  type RoomSettle,
} from "@/lib/chat/sendModel";
import {
  fetchRoomBans,
  fetchRoomMessagesDetailed,
  moderateRoomMessage,
  newClientId,
  noticeKindOf,
  ROOM_BANNED,
  ROOM_FETCH_RETRY,
  ROOM_MEMBERS_ONLY,
  sendRoomMessage,
  unbanRoomUser,
  type RoomBanEntry,
  type RoomFetchDetail,
  type RoomFetchResult,
  type RoomModerationAction,
  type ServerRoomMessage,
} from "@/lib/chat/serverSync";
import type { ChatMessageVM } from "@/lib/chat/store";
import { moderationWords, unsentWords } from "./frat";

/** Who asks and who answers: the rooms API, or a made-up one. */
export interface Wire {
  read: typeof fetchRoomMessagesDetailed;
  send: typeof sendRoomMessage;
  moderate: (roomKey: string, messageId: string, action: RoomModerationAction) => ReturnType<typeof moderateRoomMessage>;
  unban: typeof unbanRoomUser;
  bans: typeof fetchRoomBans;
}
export const SERVER: Wire = { read: fetchRoomMessagesDetailed, send: sendRoomMessage, moderate: moderateRoomMessage, unban: unbanRoomUser, bans: fetchRoomBans };

/** How often it is asked (the desktop's own), in ms: a room that is open, one whose first answer was
 *  lost, and one the reader is kept out of. */
export interface Pace {
  open: number;
  soon: number;
  out: number;
}
const PACE: Pace = { open: 6_000, soon: 1_500, out: 30_000 };
/** What an open room is asked for is what came after its newest message. Every so many times it is
 *  asked for its newest page whole: what was pinned or taken down since stands in that. */
const WHOLE_EVERY = 5;
/** How many pages a lifted ban is looked up through (the desktop's own). */
const PAGES_BACK = 10;

/** How the room stands to the reader. "outside": it is its members'. "none": there is no such room. */
export type Standing = "reading" | "lost" | "here" | "outside" | "signed-out" | "banned" | "removed" | "none";

/** The same in the send model's words. */
const SETTLED: Record<Exclude<Standing, "reading" | "lost">, Exclude<RoomSettle, null>> = { here: "server", outside: "no-access", "signed-out": "no-access", banned: "banned", removed: "removed", none: "no-access" };

export interface TalkState {
  standing: Standing;
  /** Oldest first: the server's, and the reader's own that are on their way. */
  rows: readonly ChatMessageVM[];
  /** The server lets the reader moderate. */
  admin: boolean;
  /** When each was pinned, as far as that is known. */
  pinnedAt: Readonly<Record<string, number>>;
  /** Why a message of the reader's own was not sent. */
  why: Readonly<Record<string, string>>;
}
export const READING: TalkState = { standing: "reading", rows: [], admin: false, pinnedAt: {}, why: {} };

export interface Talk {
  send: (words: string, image: string | null, to: ChatMessageVM | null) => void;
  again: (id: string) => void;
  drop: (id: string) => void;
  /** Null once the server has done it, else why it did not. */
  moderate: (id: string, action: RoomModerationAction) => Promise<string | null>;
  /** Null: no answer. */
  bans: () => Promise<RoomBanEntry[] | null>;
  unban: (who: Pick<RoomBanEntry, "userId" | "handle">) => Promise<string | null>;
  /** A line of the room's own, on this phone alone. */
  announce: (words: string) => void;
  /** The phone is looked at again. */
  wake: () => void;
  close: () => void;
}

const isPage = (said: RoomFetchDetail): said is RoomFetchResult => typeof said === "object" && said !== null;

export function openTalk({
  roomKey,
  me,
  wire = SERVER,
  pace = PACE,
  seen = () => document.visibilityState === "visible",
  onChange,
  onGone,
}: {
  roomKey: string;
  me: { id: string; username: string; displayName: string | null; avatarUrl: string | null };
  wire?: Wire;
  pace?: Pace;
  /** Nobody looks at it: it is not asked. */
  seen?: () => boolean;
  onChange: (now: TalkState) => void;
  /** The server took somebody out of the frat: the reader, or whoever they put out. */
  onGone: (who: { id: string | null; handle: string }) => void;
}): Talk {
  let open = true;
  let standing: Standing = "reading";
  let feed: Feed = EMPTY_FEED;
  let own: ChatMessageVM[] = [];
  let admin = false;
  let pinnedAt: Record<string, number> = {};
  let why: Record<string, string> = {};
  /** The newest message of the server's that is here. */
  let cursor: string | null = null;
  let clock = UNMEASURED_CLOCK;
  /** What a message of the reader's own became on the server. */
  const became = new Map<string, string>();
  const chain = serialChain();

  const tell = () => {
    if (!open) return;
    const rows = standing === "here" || standing === "reading" || standing === "lost" ? [...feedView(feed), ...own].sort((a, b) => a.ts - b.ts) : [];
    onChange({ standing, rows, admin, pinnedAt, why });
  };
  const commit = (to: (was: Feed) => Feed) => {
    feed = to(feed);
    tell();
  };
  const serverNow = () => Date.now() + clock.offsetMs;

  /* ── what was read ── */

  /** One page. `aside`: it is not where the next one goes on from. */
  const merge = (page: RoomFetchResult, aside = false) => {
    admin = page.admin;
    if (page.serverClockOffsetMs !== undefined) clock = { offsetMs: page.serverClockOffsetMs, measured: true };
    const said = page.messages;
    if (said.length > 0 && !aside) cursor = said[said.length - 1].id;
    const before = feed;
    for (const m of said) if (m.pinnedAt && !(m.id in pinnedAt)) pinnedAt = { ...pinnedAt, [m.id]: Date.parse(m.pinnedAt) || 0 };
    commit((f) => receivePoll(f, said, me.username));
    // What a lifted ban gives back is older than anything that is still to come.
    if (said.some((m) => noticeKindOf(m) === "unban" && !m.deleted && !before.gone[m.id] && !before.rows.some((r) => r.id === m.id))) whole();
  };

  // The newest page again, whole. What a ban had taken and its lifting gave back can lie before it:
  // that is read from its oldest message on.
  let asked = 0;
  let served = 0;
  let reading = false;
  const whole = () => {
    asked += 1;
    void readWhole();
  };
  const readWhole = async () => {
    if (reading || served >= asked || standing !== "here") return;
    reading = true;
    const covers = asked;
    const back = feed.lifted;
    const page = await wire.read(roomKey);
    const all = open && standing === "here" && isPage(page) && (merge(page, true), await readBack(page.messages, back));
    reading = false;
    // Not served: the next time it is asked for.
    if (!all) return;
    served = covers;
    if (served < asked) void readWhole();
  };
  const readBack = async (newest: readonly ServerRoomMessage[], back: Readonly<Record<string, HiddenRow>>): Promise<boolean> => {
    const from = newest.length > 0 ? Date.parse(newest[0].createdAt) : -Infinity;
    const want = Object.entries(stillLifted(feed, back)).filter(([, row]) => row.ts < from);
    if (want.length > 0) {
      const last = Math.max(...want.map(([, row]) => row.ts));
      let at = want.reduce((a, b) => (b[1].ts < a[1].ts ? b : a))[0];
      for (let n = 0; n < PAGES_BACK; n++) {
        const page = await wire.read(roomKey, at, n === 0);
        if (!open || standing !== "here" || !isPage(page)) return false;
        merge(page, true);
        const end = page.messages[page.messages.length - 1];
        if (Object.keys(stillLifted(feed, back)).length === 0) return true;
        if (!end || Date.parse(end.createdAt) >= last || page.messages.some((m) => m.id === cursor)) break;
        at = end.id;
      }
    }
    commit((f) => forgetLifted(f, back));
    return true;
  };

  /* ── how it stands ── */

  const settle = (to: Exclude<Standing, "reading" | "lost">) => {
    if (standing === to) return;
    standing = to;
    // What was written before the room answered goes out now, or cannot.
    const plan = settleQueue(feed.sends.filter((s) => s.phase === "queued"), SETTLED[to]);
    commit(plan.apply);
    if (to === "banned" || to === "removed") onGone({ id: me.id, handle: me.username });
    for (const id of plan.post) run(id);
    if (to === "here" && served < asked) void readWhole();
  };

  let misses = 0;
  const answered = (said: RoomFetchDetail) => {
    const unread = standing === "reading" || standing === "lost";
    if (said === ROOM_FETCH_RETRY) {
      misses += 1;
      if (standing === "reading" && misses > 1) {
        standing = "lost";
        tell();
      }
      return;
    }
    misses = 0;
    if (isPage(said)) {
      merge(said);
      return settle("here");
    }
    if (said === ROOM_BANNED) return settle("banned");
    // Once it was open to them, they are not in the frat any more. A ban that was lifted gives
    // nobody their place back.
    if (said === ROOM_MEMBERS_ONLY) return settle(standing === "here" || standing === "banned" ? "removed" : "outside");
    // In a room that is open the rest passes: a session that ran out says so at the next message.
    if (unread) settle(said === null ? "none" : "signed-out");
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let looking = false;
  let looks = 0;
  const later = () => {
    clearTimeout(timer);
    if (!open || standing === "removed" || standing === "none") return;
    timer = setTimeout(() => void look(), standing === "here" || standing === "lost" ? pace.open : standing === "reading" ? pace.soon : pace.out);
  };
  const look = async () => {
    if (looking) return;
    if (!seen()) return later();
    looking = true;
    const was = standing;
    const said = await wire.read(roomKey, was === "here" ? cursor : null);
    looking = false;
    // Left before it answered, with something written: that still goes out.
    if (!open && feed.sends.length === 0) return;
    // What a message was refused for has settled it meanwhile.
    if (standing === was) answered(said);
    looks += 1;
    if (standing === "here" && looks % WHOLE_EVERY === 0) whole();
    later();
  };

  /* ── what the reader says ── */

  // One after the other, in the order they were written. They go out even if the room is left.
  const run = (id: string) =>
    void chain(async () => {
      const one = feed.sends.find((s) => s.id === id);
      if (!one || one.phase !== "queued") return;
      // An earlier try of it arrived after all.
      const there = copyIdOf(feed, id);
      if (there !== null) {
        became.set(id, there);
        return commit((f) => confirmByCopy(f, id));
      }
      const replyToId = replyTargetId(feed, one.replyToId, became);
      commit((f) => startPost(f, id, Date.now(), clock, one.replyToId !== null && replyToId === null));
      // `clientId` is the same every time: the server writes it once.
      const out = await wire.send(roomKey, { body: one.body, imageUrl: one.imageUrl, replyToId, clientId: one.clientId });
      if (out.kind === "sent" && !out.message.deleted) became.set(id, out.message.id);
      commit((f) => answerSend(f, id, out));
      if (out.kind !== "refused") return;
      if (out.error === "BANNED") return settle("banned");
      if (out.error === "MEMBERS_ONLY") return settle("removed");
      why = { ...why, [id]: unsentWords(out.status, out.error) };
      tell();
    });

  void look();

  return {
    send: (words, image, to) => {
      const clientId = newClientId();
      const row: ChatMessageVM = {
        id: `local-${clientId}`,
        userId: me.id,
        handle: me.username,
        displayName: me.displayName?.trim() || me.username,
        avatarUrl: me.avatarUrl,
        text: words,
        imageUrl: image,
        ts: serverNow(),
        mine: true,
        clientId,
        replyTo: to && { handle: to.handle, displayName: to.displayName, text: to.text },
        replyToId: to?.id ?? null,
      };
      commit((f) => addSend(f, makeSend(row, image, to?.id ?? null, standing === "here" || standing === "reading" || standing === "lost" ? "queued" : "refused", clientId)));
      if (standing === "here") run(row.id);
    },
    again: (id) => {
      why = Object.fromEntries(Object.entries(why).filter(([of]) => of !== id));
      commit((f) => requeueSend(f, id, serverNow()));
      if (standing === "here") run(id);
    },
    drop: (id) => commit((f) => discardSend(f, id)),
    moderate: async (id, action) => {
      const row = feed.rows.find((r) => r.id === id);
      const out = await wire.moderate(roomKey, id, action);
      if (!out.ok) return moderationWords(out.status, out.error, row?.handle ?? "", "That didn't work. Try again.");
      if (action === "pin" || action === "unpin") {
        const on = action === "pin";
        pinnedAt = on ? { ...pinnedAt, [id]: serverNow() } : Object.fromEntries(Object.entries(pinnedAt).filter(([of]) => of !== id));
        commit((f) => ({ ...f, rows: f.rows.map((r) => (r.id === id ? { ...r, pinned: on } : r)) }));
      } else if (action === "delete") {
        commit((f) => dropRow(f, id));
      } else if (out.notice) {
        merge({ admin, messages: [out.notice] }, true);
      } else if (action === "ban" && row) {
        commit((f) => dropAuthorRows(f, { id: row.userId, handle: row.handle }, serverNow()));
      }
      if (out.removedMember && row) onGone({ id: row.userId ?? null, handle: row.handle });
      return null;
    },
    bans: async () => {
      const out = await wire.bans(roomKey);
      return out.ok ? out.bans : null;
    },
    unban: async ({ userId, handle }) => {
      const out = await wire.unban(roomKey, userId);
      // No ban of theirs is left: somebody lifted it elsewhere.
      if (!out.ok && out.error !== "NOT_FOUND") return moderationWords(out.status, out.error, handle, `Couldn't unban @${handle}. Try again.`);
      if (out.ok && out.notice) merge({ admin, messages: [out.notice] }, true);
      else {
        commit((f) => liftBan(f, { id: userId, handle }, serverNow()));
        whole();
      }
      return null;
    },
    announce: (words) => {
      own = [...own, { id: `sys-${newClientId()}`, handle: "system", displayName: "", avatarUrl: null, text: words, ts: serverNow(), system: true }];
      tell();
    },
    wake: () => {
      // A timer of a phone that was in a pocket stood still.
      void look();
      if (standing === "here") whole();
    },
    close: () => {
      open = false;
      clearTimeout(timer);
    },
  };
}
