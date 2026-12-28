"use client";

// What a real room's sound knows and the phone's room shows: whose microphone is on, whether
// this phone lets the sound be heard, and why it stopped. It stands inside the connection
// (RoomAudioProvider), draws nothing, and says something only when it has changed.
//
// ⚠️ A phone plays no sound a page starts by itself. Where the tap that opened the room was too
// long ago for that, the next touch anywhere starts it. Not one on the sound's own button
// (SOUND_BUTTON): that would find it on already, and turn it off.

import { useEffect, useRef, type MutableRefObject } from "react";
import { useMaybeRoomContext } from "@livekit/components-react";
import { RoomEvent, type DisconnectReason, type Room } from "livekit-client";
import { readLiveParticipant } from "../../stage/liveAudience";

const SOUND_BUTTON = "data-room-sound";

const speakers = (room: Room) =>
  [...room.remoteParticipants.values()].flatMap((p) => (p.isMicrophoneEnabled ? (readLiveParticipant(p)?.userId ?? []) : [])).sort();

const MOVES = [RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.TrackSubscribed, RoomEvent.ParticipantDisconnected, RoomEvent.Connected, RoomEvent.Reconnected] as const;

interface Told {
  onAir: (ids: readonly string[]) => void;
  onBlocked: (blocked: boolean) => void;
  onGone: (why: DisconnectReason | undefined) => void;
  /** Starts it, for whoever calls this inside a tap. */
  start: MutableRefObject<(() => void) | null>;
}

export function RoomSoundBridge(told: Told) {
  const room = useMaybeRoomContext();
  const tell = useRef(told);
  tell.current = told;

  useEffect(() => {
    if (!room) return;
    let said = "";
    const look = () => {
      const ids = speakers(room);
      if (ids.join() === said) return;
      said = ids.join();
      tell.current.onAir(ids);
    };
    const start = () => void room.startAudio().catch(() => undefined);
    const starts = tell.current.start;
    starts.current = start;
    const touched = ({ target }: Event) => {
      if (!(target instanceof Element && target.closest(`[${SOUND_BUTTON}]`))) start();
    };
    let waits = false;
    const wait = (on: boolean) => {
      if (waits === on) return;
      waits = on;
      const change = on ? window.addEventListener : window.removeEventListener;
      change("touchend", touched, true);
      change("click", touched, true);
      tell.current.onBlocked(on);
    };
    const hear = () => wait(!room.canPlaybackAudio);
    const gone = (why?: DisconnectReason) => tell.current.onGone(why);
    for (const move of MOVES) room.on(move, look);
    room.on(RoomEvent.AudioPlaybackStatusChanged, hear);
    room.on(RoomEvent.Disconnected, gone);
    look();
    hear();
    return () => {
      for (const move of MOVES) room.off(move, look);
      room.off(RoomEvent.AudioPlaybackStatusChanged, hear);
      room.off(RoomEvent.Disconnected, gone);
      if (starts.current === start) starts.current = null;
      wait(false);
      if (said) tell.current.onAir([]);
    };
  }, [room]);

  return null;
}
