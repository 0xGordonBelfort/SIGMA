"use client";

// speakingVideoStore — which video-grid tile is currently "talking".
//
// WHY THIS IS NOT useState. The preview room's active-speaker rotator ticks
// every 2.8s. It used to live as `useState` inside NewLiveRoomPreview, whose
// render output is the ENTIRE room — ContentSlot (6.4k lines), DecksDrawer
// (3.9k) and ChatDrawer (1.6k) are all children with inline props, and there
// is no memo boundary between them and the leaves. So one rotator tick
// re-rendered ~14k lines of component tree to move ONE name bubble, measured
// at 51-77ms of blocked main thread per tick, twice per cycle, forever, at
// complete idle.
//
// The value only ever reaches ONE leaf — VideoStageTile's name bubble. Holding
// it in a module-level external store (the same useSyncExternalStore idiom as
// liveChatStore, no provider to thread through ContentSlot) means a tick
// re-renders exactly the tiles that subscribe, and nothing else. The rotator
// effect still lives in NewLiveRoomPreview because that is where the on-camera
// set and the content mode live; it just writes here instead of to React state.
//
// Behaviour is unchanged: same rotator, same cadence, same tile, same bubbles.

import { useSyncExternalStore } from "react";

let speakingVideoId: string | null = null;
let lastSpeakerId: string | null = null;
const listeners = new Set<() => void>();

/** Set the currently-talking video tile (userId), or null for none. Called
 *  from the room's rotator effect — never during render. No-ops when the value
 *  is unchanged, so a redundant write costs nothing. */
export function setSpeakingVideoId(id: string | null): void {
  if (speakingVideoId === id) return;
  speakingVideoId = id;
  if (id !== null) lastSpeakerId = id;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whoever is talking, and in a silence whoever talked last: the phone keeps their picture
 *  beside the box of a page over the room (phone/RoomVoice). */
export function useLastSpeakerId(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => lastSpeakerId,
    () => null
  );
}

/** Is THIS user the tile currently talking? Subscribes the caller to the
 *  store; the snapshot is a boolean, so a tile only re-renders when its OWN
 *  speaking state flips — not on every rotation. Server snapshot is false to
 *  match the client's initial (null) state, so hydration stays stable. */
export function useIsSpeakingVideo(userId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => speakingVideoId === userId,
    () => false
  );
}
