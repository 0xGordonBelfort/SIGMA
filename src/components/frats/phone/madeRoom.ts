// A room with no server behind it, which answers as the rooms API does (app/api/rooms). The Demo
// switch's sample frats and a practice run talk in one, and talk.check.ts runs the phone's chat
// against it.

import { newClientId, type RoomBanEntry, type RoomModerationOutcome, type ServerRoomMessage } from "@/lib/chat/serverSync";
import { noticeBody } from "@/lib/rooms/moderation";
import type { Wire } from "./talk";

const PAGE = 100;

export interface Made extends Wire {
  /** Everything that was said in it, oldest first. */
  said: () => readonly ServerRoomMessage[];
  /** Somebody else says something. */
  hear: (m: ServerRoomMessage) => void;
}

export function madeRoom({
  me,
  founder,
  first,
  pause = 0,
  refuses,
  onSaid,
}: {
  me: { id: string; username: string; displayName: string | null; avatarUrl: string | null };
  /** Whose room it is: they alone moderate. */
  founder: string;
  first: readonly ServerRoomMessage[];
  /** How long an answer takes, in ms. */
  pause?: number;
  /** Why somebody can't be taken off the list, as the server's code; null if they can. */
  refuses?: (userId: string) => string | null;
  /** The reader said this. */
  onSaid?: (m: ServerRoomMessage) => void;
}): Made {
  let said = [...first];
  let bans: RoomBanEntry[] = [];
  const admin = me.id === founder;
  const answer = <T>(what: T): Promise<T> => new Promise((done) => setTimeout(() => done(what), pause));
  const sender = { id: me.id, handle: me.username, displayName: me.displayName?.trim() || me.username, avatarUrl: me.avatarUrl };
  const say = (over: Partial<ServerRoomMessage>): ServerRoomMessage => {
    const m: ServerRoomMessage = { id: `made-local-${newClientId()}`, body: "", imageUrl: null, deleted: false, replyToId: null, pinnedAt: null, createdAt: new Date().toISOString(), sender, kind: null, target: null, clientId: null, ...over };
    said = [...said, m];
    return m;
  };
  const no = (status: number, error: string): RoomModerationOutcome => ({ ok: false, status, error });
  const put = (id: string, over: Partial<ServerRoomMessage>): RoomModerationOutcome => {
    said = said.map((m) => (m.id === id ? { ...m, ...over } : m));
    return { ok: true, notice: null, message: said.find((m) => m.id === id) ?? null, removedMember: false };
  };
  return {
    said: () => said,
    hear: (m) => void (said = [...said, m]),
    read: async (_room, after, inclusive = false) => {
      // Whoever is banned takes what they said with them; the room's own lines stay.
      const shown = said.filter((m) => m.kind || !bans.some((b) => b.userId === m.sender.id));
      const at = after ? said.findIndex((m) => m.id === after) : -1;
      const messages = at < 0 ? shown.slice(-PAGE) : shown.filter((m) => said.indexOf(m) > at - (inclusive ? 1 : 0)).slice(0, PAGE);
      return answer({ admin, messages });
    },
    send: async (_room, { body, imageUrl, replyToId, clientId }) => {
      const m = said.find((x) => clientId && x.clientId === clientId) ?? say({ body, imageUrl: imageUrl ?? null, replyToId: replyToId ?? null, clientId: clientId ?? null });
      onSaid?.(m);
      return answer({ kind: "sent", message: m });
    },
    moderate: async (_room, id, action) => {
      const on = said.find((m) => m.id === id);
      if (!admin) return answer(no(403, "NOT_ADMIN"));
      if (!on || on.deleted) return answer(no(404, "NOT_FOUND"));
      if (action === "pin" || action === "unpin") return answer(put(id, { pinnedAt: action === "pin" ? new Date().toISOString() : null }));
      if (action === "delete") return answer(put(id, { deleted: true, body: "", imageUrl: null }));
      const who = { id: on.sender.id ?? "", handle: on.sender.handle };
      if (who.id === founder) return answer(no(403, "CANNOT_MODERATE_OWNER"));
      const kept = action === "warn" ? null : (refuses?.(who.id) ?? null);
      if (kept) return answer(no(400, kept));
      if (action === "ban") bans = [{ userId: who.id, handle: who.handle, displayName: on.sender.displayName, avatarUrl: on.sender.avatarUrl, reason: null, createdAt: new Date().toISOString() }, ...bans];
      return answer({ ok: true, notice: say({ body: noticeBody(action, who.handle), kind: action, target: who }), message: null, removedMember: action !== "warn" });
    },
    unban: async (_room, userId) => {
      const ban = bans.find((b) => b.userId === userId);
      if (!ban) return answer(no(404, "NOT_FOUND"));
      bans = bans.filter((b) => b !== ban);
      return answer({ ok: true, notice: say({ body: noticeBody("unban", ban.handle), kind: "unban", target: { id: userId, handle: ban.handle } }), message: null, removedMember: false });
    },
    bans: async () => answer(admin ? { ok: true as const, bans } : { ok: false as const, status: 403, error: "NOT_ADMIN" }),
  };
}
