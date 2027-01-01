"use client";

// Hearts and other reactions in a frat's room, and the diamonds out of them. Same rules as the
// desktop's room (chat/ChatRoom heartMessage): one heart for a message and no spamming, every 25th
// in the room is a burst with two diamonds, and all of it stays on the reader's own phone, in the
// place the desktop's room keeps it (lib/chat/store). The burst claims nothing for the reader's own
// count: no diamond of it is recorded anywhere.

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { loadRoomState, recordRoomDiamonds, recordRoomHeart, recordRoomReaction } from "@/lib/chat/store";
import { seedFrom } from "@/lib/communities/demo";
import { HEART, type Given } from "./roomLines";
import { keptId } from "./sampleTalk";

const EVERY = 25;

interface Kept extends Given {
  taps: number;
  diamonds: number;
}
const NOTHING: Kept = { hearts: {}, reactions: {}, taps: 0, diamonds: 0 };

/** As the store has them, under the ids the room's messages have here. */
function stored(roomKey: string, made: boolean): Kept {
  const { hearts, reactions, heartTaps: taps, diamonds } = loadRoomState(roomKey);
  if (!made) return { hearts, reactions, taps, diamonds };
  const here = <T>(of: Record<string, T>) => Object.fromEntries(Object.entries(of).map(([id, what]) => [`made-${id}`, what]));
  return { hearts: here(hearts), reactions: here(reactions), taps, diamonds };
}

export function useGiven({ roomKey, made, practice, counter }: { roomKey: string; /** The room is not with the server. */ made: boolean; /** Nothing is kept. */ practice: boolean; /** Where the room's diamonds stand. */ counter: RefObject<HTMLElement | null> }) {
  const demo = useDemoMode();
  const rewards = useDiamondRewards();
  const [given, setGiven] = useState<Kept>(NOTHING);
  const now = useRef(given);
  const put = useCallback((next: Kept) => {
    now.current = next;
    setGiven(next);
  }, []);
  useEffect(() => put(practice ? NOTHING : stored(roomKey, made)), [roomKey, made, practice, put]);

  // With the Demo switch on a room has had some already, the desktop's own number of them.
  const before = demo || practice ? 40 + (seedFrom(`${roomKey}-hearts`) % 180) : 0;

  /** `at`: what was tapped for it. */
  const give = useCallback(
    (id: string, emoji: string, at: () => Element | null) => {
      const was = now.current;
      const key = keptId(id);
      if (emoji !== HEART) {
        if (was.reactions[id]?.[emoji]) return;
        if (!practice) recordRoomReaction(roomKey, key, emoji);
        return put({ ...was, reactions: { ...was.reactions, [id]: { ...was.reactions[id], [emoji]: 1 } } });
      }
      if (was.hearts[id]) return;
      const taps = practice ? was.taps + 1 : (recordRoomHeart(roomKey, key) ?? was.taps + 1);
      const burst = (before + taps) % EVERY === 0;
      if (burst && !practice) recordRoomDiamonds(roomKey, 2);
      put({ ...was, hearts: { ...was.hearts, [id]: 1 }, taps, diamonds: was.diamonds + (burst ? 2 : 0) });
      if (!burst) return;
      // Once the heart stands under its message.
      requestAnimationFrame(() => {
        const from = at();
        if (from) rewards?.rewardFromHeart({ heartRect: from.getBoundingClientRect(), diamondRect: counter.current?.getBoundingClientRect() ?? null, glyph: "heart", uncredited: true });
      });
    },
    [roomKey, practice, before, rewards, counter, put]
  );

  return { given, give, hearts: before + given.taps, diamonds: Math.floor(before / EVERY) + given.diamonds };
}
