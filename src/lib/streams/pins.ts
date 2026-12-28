// The posts that hang beside a live room's video on a phone (liveroom/phone/RoomReel), as the room
// keeps them: which, who pinned each, and when, the newest first (Stream.pinnedState.pinnedPosts).
// Pure: the server and the room's screen both read it.

/** As many pages as a thumb still goes through. One more is refused: nobody's is taken down for
 *  it. */
export const PINS = 10;
export const PINS_FULL = `${PINS} posts are pinned. Take one down first`;

export interface KeptPin {
  postId: string;
  /** Whoever pinned it, by their id. */
  by: string;
  at: number;
}

export function pinsOf(state: unknown): KeptPin[] {
  const kept = (state as { pinnedPosts?: unknown } | null | undefined)?.pinnedPosts;
  if (!Array.isArray(kept)) return [];
  return (kept as Partial<KeptPin>[]).filter((p): p is KeptPin => typeof p?.postId === "string" && typeof p.by === "string").slice(0, PINS);
}
