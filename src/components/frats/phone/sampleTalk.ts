// What is being said in the Demo switch's own frats. My Frats shows the last of it, and the room has
// the same one under the history the desktop's room makes for it (lib/chat/store). What the reader
// writes there stays on their phone, where the desktop's room keeps it too.

import type { ServerRoomMessage } from "@/lib/chat/serverSync";
import { appendRoomMessage, loadRoomState, seedRoomHistory, type ChatMessageVM } from "@/lib/chat/store";
import type { FratVM } from "@/lib/frats/demo";
import { roomKeyOf } from "./frat";

const MIN = 60_000;
/** By whoever founded it. */
const LAST: Readonly<Record<string, readonly [words: string, min: number, unread: boolean]>> = {
  "sq-nightshift": ["adding here, out if it loses the low", 6, true],
  "sq-galleyclub": ["dinner is served, look at the 4h", 48, true],
  "sq-sundaycandles": ["confession: I longed the top again", 340, false],
};

/** Nothing of these is with the server: whose room was looked at, and which one the reader has left,
 *  is so until the page is loaded anew. */
const looked = new Set<string>();
const left = new Set<string>();
export const lookedAt = (fratId: string) => void looked.add(fratId);
export const leftSample = (fratId: string) => void left.add(fratId);

/** The reader is in these. Null: in this one they are not. */
export function lastInSample(fratId: string, founder: string, now: number): { who: string; words: string; at: number; unread: boolean } | null {
  const said = LAST[fratId];
  if (!said || left.has(fratId)) return null;
  const at = now - said[1] * MIN;
  const own = loadRoomState(roomKeyOf(fratId)).messages.at(-1);
  if (own && own.ts > at) return { who: "You", words: own.text, at: own.ts, unread: false };
  return { who: founder, words: said[0], at, unread: said[2] && !looked.has(fratId) };
}

/** The made-up room's id of a message, and the phone's own store's, which has its marks. */
const ROOMS = "made-";
export const keptId = (id: string): string => (id.startsWith(ROOMS) ? id.slice(ROOMS.length) : id);

const asServer = (m: ChatMessageVM, me: { id: string; username: string }): ServerRoomMessage => ({
  id: `${ROOMS}${m.id}`,
  body: m.text,
  imageUrl: m.imageUrl ?? null,
  deleted: false,
  replyToId: null,
  pinnedAt: m.pinned ? new Date(m.ts).toISOString() : null,
  createdAt: new Date(m.ts).toISOString(),
  sender: { id: m.mine ? me.id : `u_${m.handle}`, handle: m.mine ? me.username : m.handle, displayName: m.displayName, avatarUrl: m.avatarUrl },
});

/** What stands in its room, oldest first. */
export function sampleRoom(frat: FratVM, me: { id: string; username: string }, now: number): ServerRoomMessage[] {
  const key = roomKeyOf(frat.id);
  const cast = frat.members.map((m) => ({ handle: m.handle, displayName: m.displayName, avatarUrl: m.avatarUrl ?? null }));
  const said = LAST[frat.id];
  const last: ChatMessageVM | null = said && cast[0] ? { ...cast[0], id: "last", text: said[0], ts: now - said[1] * MIN } : null;
  const before = seedRoomHistory(key, frat.name, cast, last?.ts ?? now, true);
  return [...before, ...(last ? [last] : []), ...loadRoomState(key).messages].sort((a, b) => a.ts - b.ts).map((m) => asServer(m, me));
}

/** Words only: a picture of the phone's own is gone with the page. */
export function keepInSample(fratId: string, m: ServerRoomMessage): void {
  if (!m.body || !m.sender) return;
  appendRoomMessage(roomKeyOf(fratId), { id: keptId(m.id), handle: m.sender.handle, displayName: m.sender.displayName, avatarUrl: m.sender.avatarUrl, text: m.body, ts: Date.parse(m.createdAt), mine: true });
}
