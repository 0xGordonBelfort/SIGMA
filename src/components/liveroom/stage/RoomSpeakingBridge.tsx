"use client";

// RoomSpeakingBridge — real active-speaker detection, wired into the SAME
// external store the preview rotator writes.
//
// ⚠️ THE PERFORMANCE CONTRACT THIS PROTECTS. Speaking state changes several
// times a second in a busy room. NewLiveRoomPreview's render output is the
// entire room — ContentSlot (6.4k lines), DecksDrawer (3.9k), ChatDrawer
// (1.6k) — with no memo boundary to the leaves, and the old 2.8s mock rotator
// alone cost 51-77ms of blocked main thread per tick before it was moved into
// speakingVideoStore. Reading LiveKit speech through `useParticipants()` /
// `participant.isSpeaking` — which is exactly what the legacy AudioSpaceLayout
// does — would put a much FASTER signal back into a React render at the top of
// that tree, and undo the whole fix.
//
// So this component:
//   • holds ZERO React state and renders null — it cannot re-render anything;
//   • subscribes to RoomEvent.ActiveSpeakersChanged directly on the Room,
//     bypassing the components-react participant hooks entirely;
//   • writes through setSpeakingVideoId, so a change re-renders only the one
//     or two VideoStageTiles whose own boolean flipped.
//
// Idle cost when nobody speaks: one event listener, zero work.

import { useEffect, useRef } from "react";
import { useMaybeRoomContext } from "@livekit/components-react";
import { RoomEvent } from "livekit-client";
import type { Participant } from "livekit-client";
import { setSpeakingVideoId } from "./speakingVideoStore";

export function RoomSpeakingBridge({
  identityToUserId,
}: {
  /** LiveKit identity (= the app username, set at token/route.ts) → the
   *  userId the stage tiles are keyed by. Built fresh by the room on every
   *  render and read only through a ref, so its identity never churns the
   *  subscription below. */
  identityToUserId: Record<string, string>;
}) {
  const room = useMaybeRoomContext();
  const mapRef = useRef(identityToUserId);
  mapRef.current = identityToUserId;

  useEffect(() => {
    if (!room) return;

    const apply = (speakers: Participant[]) => {
      // LiveKit orders activeSpeakers loudest-first. Take the loudest speaker
      // we can actually place on a tile; if none of them map to a rendered
      // tile, nobody is shown as talking — an honest "we can't attribute this
      // voice" rather than lighting up an arbitrary avatar.
      for (const p of speakers) {
        const userId = mapRef.current[p.identity];
        if (userId) {
          setSpeakingVideoId(userId);
          return;
        }
      }
      setSpeakingVideoId(null);
    };

    room.on(RoomEvent.ActiveSpeakersChanged, apply);
    // Seed from whatever is already true at mount (joining a room mid-sentence).
    apply(room.activeSpeakers);

    return () => {
      room.off(RoomEvent.ActiveSpeakersChanged, apply);
      // Leaving must not freeze a stale name bubble on screen.
      setSpeakingVideoId(null);
    };
  }, [room]);

  return null;
}
