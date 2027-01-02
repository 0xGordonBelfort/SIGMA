// What is said in the communities of the Demo switch's own coins: the history the desktop's room
// makes for them (lib/chat/store), and what the reader wrote there, which stays on their phone, in
// the desktop's place for it. Loaded only for one of those (Room).

import { madeRoom } from "@/components/frats/phone/madeRoom";
import { HEART } from "@/components/frats/phone/roomLines";
import { keptId } from "@/components/frats/phone/sampleTalk";
import type { ServerRoomMessage } from "@/lib/chat/serverSync";
import { appendRoomMessage, loadRoomState, seededHeartsFor, seedRoomHistory, type ChatAuthorVM, type ChatMessageVM } from "@/lib/chat/store";
import { PERSONAS } from "@/lib/mock-content";
import { roomKeyOf, type CommunityOf, type Me } from "./rules";
import type { Made } from "./useCommunityChat";

/** An answer takes this long, so that a slide is seen to do something. */
const PAUSE_MS = 350;

const idOf = (handle: string) => `u_${handle}`;

/** The desktop's own: its creator, and five more. */
export function castOf({ creator }: Pick<CommunityOf, "creator">): ChatAuthorVM[] {
  const first = { handle: creator.handle || "creator", displayName: creator.handle || "Creator", avatarUrl: creator.avatarUrl };
  const known = PERSONAS.find((p) => p.username === creator.handle);
  return [known ? { ...first, displayName: known.displayName } : first, ...PERSONAS.filter((p) => p !== known).slice(0, 5).map((p) => ({ handle: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl }))];
}

const asServer = (m: ChatMessageVM, me: Me): ServerRoomMessage => ({
  id: `made-${m.id}`,
  body: m.text,
  imageUrl: m.imageUrl ?? null,
  deleted: false,
  replyToId: null,
  pinnedAt: m.pinned ? new Date(m.ts).toISOString() : null,
  createdAt: new Date(m.ts).toISOString(),
  sender: { id: m.mine ? me.id : idOf(m.handle), handle: m.mine ? me.username : m.handle, displayName: m.displayName, avatarUrl: m.avatarUrl },
});

export async function sampleRoom(of: CommunityOf, me: Me): ReturnType<Made> {
  const key = roomKeyOf(of.mint);
  const cast = castOf(of);
  const first = [...seedRoomHistory(key, of.name, cast, Date.now(), true), ...loadRoomState(key).messages].sort((a, b) => a.ts - b.ts).map((m) => asServer(m, me));
  return {
    wire: madeRoom({
      me,
      founder: of.creator.isReal && of.creator.handle === me.username ? me.id : idOf(cast[0].handle),
      first,
      pause: PAUSE_MS,
      // Words only: a picture of the phone's own is gone with the page.
      onSaid: (m) => m.body && m.sender && appendRoomMessage(key, { id: keptId(m.id), handle: m.sender.handle, displayName: m.sender.displayName, avatarUrl: m.sender.avatarUrl, text: m.body, ts: Date.parse(m.createdAt), mine: true }),
    }),
    others: (id) => {
      const count = seededHeartsFor(keptId(id));
      return count > 0 ? [{ emoji: HEART, count }] : [];
    },
  };
}
