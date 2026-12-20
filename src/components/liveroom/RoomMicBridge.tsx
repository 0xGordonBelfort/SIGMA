"use client";

// RoomMicBridge — the ONLY code in the v2 room that publishes a microphone.
//
// It renders nothing. It lives inside <LiveKitRoom> (mounted by
// RoomAudioProvider) purely so it can reach the LocalParticipant, and it hands
// an imperative publish function back up to useRoomConnection, whose mic
// button then drives a real track instead of a boolean.
//
// WHAT THIS FIXES. The room previously expressed mic state declaratively as
// <LiveKitRoom audio={micOn}>. useLiveKitRoom only reads that prop inside its
// RoomEvent.SignalConnected handler, which fires once, at connect, when
// everyone is muted — so no toggle after connect ever published anything. The
// button lit, the state flipped, the room stayed silent.
//
// THREE THINGS THIS DELIBERATELY DOES:
//
//  1. NO MIC ON OPEN. RoomAudioProvider passes audio={false}, and nothing here
//     touches the mic until the user taps. getUserMedia — and therefore the
//     browser's permission prompt — happens on the click, never on join.
//     Denial is caught and explained; the room keeps working as a listener.
//
//  2. AUDIENCE CANNOT PUBLISH. `localParticipant.permissions.canPublish`
//     comes from the JWT the server minted, so this check reflects the SERVER's
//     decision (token/route.ts: `allowPublish = asHost && verifiedHost`). It is
//     a courtesy — a clear sentence instead of an SDK stack trace — not the
//     enforcement. Even with this file patched out, an audience token is
//     rejected by the LiveKit server on publish.
//
//  3. THE BUTTON REFLECTS THE TRACK. Every mic state we report is read back
//     from `localParticipant.isMicrophoneEnabled` after the fact, and we
//     re-read it on the room's own track events, so a publish that fails or is
//     muted elsewhere leaves the button OFF rather than lying.

import { useEffect } from "react";
import { useMaybeRoomContext } from "@livekit/components-react";
import { RoomEvent } from "livekit-client";
import { MIC_COPY, describeMicError } from "./audioCopy";
import type { MicPublisher } from "./hooks/useRoomConnection";

export function RoomMicBridge({
  attachMicPublisher,
  reportMicState,
  reportMicError,
}: {
  attachMicPublisher: (fn: MicPublisher | null) => void;
  reportMicState: (on: boolean) => void;
  reportMicError: (message: string | null) => void;
}) {
  // `useMaybeRoomContext` (not `useRoomContext`) so this component is safe to
  // mount when no session exists — it returns undefined instead of throwing.
  const room = useMaybeRoomContext();

  useEffect(() => {
    if (!room) {
      attachMicPublisher(null);
      return;
    }
    const lp = room.localParticipant;
    const sync = () => reportMicState(lp.isMicrophoneEnabled);

    const publish: MicPublisher = async (next) => {
      const perms = lp.permissions;
      if (!perms) {
        // Connected but the join response hasn't landed yet.
        reportMicError(MIC_COPY.notReady);
        return;
      }
      if (!perms.canPublish) {
        // Audience. The grant said no; there is no client-side appeal.
        reportMicError(MIC_COPY.notPermitted);
        return;
      }
      try {
        // The permission prompt, if any, happens HERE — inside the user's
        // click — and nowhere else in the room's lifecycle.
        await lp.setMicrophoneEnabled(next);
        reportMicError(null);
      } catch (err) {
        reportMicError(describeMicError(err));
      } finally {
        // Truth, whatever happened above.
        sync();
      }
    };
    attachMicPublisher(publish);

    room
      .on(RoomEvent.LocalTrackPublished, sync)
      .on(RoomEvent.LocalTrackUnpublished, sync)
      .on(RoomEvent.TrackMuted, sync)
      .on(RoomEvent.TrackUnmuted, sync)
      .on(RoomEvent.ParticipantPermissionsChanged, sync)
      .on(RoomEvent.Disconnected, sync);
    sync();

    return () => {
      room
        .off(RoomEvent.LocalTrackPublished, sync)
        .off(RoomEvent.LocalTrackUnpublished, sync)
        .off(RoomEvent.TrackMuted, sync)
        .off(RoomEvent.TrackUnmuted, sync)
        .off(RoomEvent.ParticipantPermissionsChanged, sync)
        .off(RoomEvent.Disconnected, sync);
      // Unbind FIRST, so a tap landing mid-teardown gets the honest
      // "audio isn't connected" instead of publishing into a dying room.
      attachMicPublisher(null);
      reportMicState(false);
      // Belt-and-braces mic release. <LiveKitRoom>'s unmount calls
      // room.disconnect(), whose default stopTracks=true already stops and
      // unpublishes local tracks (livekit-client Room.disconnect) — but this
      // effect also tears down when the Room instance is REPLACED without an
      // unmount, and a hot mic outliving its room is the one leak that shows
      // up as a lit browser tab indicator. Errors are swallowed: by the time
      // it rejects, the session is gone and there is nobody to tell.
      void lp.setMicrophoneEnabled(false).catch(() => {
        // The session is already gone: there is nobody to tell (see above).
      });
    };
  }, [room, attachMicPublisher, reportMicState, reportMicError]);

  return null;
}
