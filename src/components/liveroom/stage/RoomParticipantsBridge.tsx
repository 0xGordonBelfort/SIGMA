"use client";

// RoomParticipantsBridge — who is ACTUALLY connected to this room.
//
// The v2 room's listener list never read LiveKit, so a real joiner had no
// tile and could not be invited to speak (see liveAudience.ts for the whole
// story). This reports the room's remote participants upward as plain rows.
//
// ⚠️ SAME PERFORMANCE CONTRACT AS RoomSpeakingBridge. NewLiveRoomPreview has
// no memo boundary, so anything that re-renders it re-renders the whole room.
// `useParticipants()` / `useRemoteParticipants()` re-emit on every speaking,
// track and quality change — several times a second in a busy room. So this
// component:
//   • holds ZERO React state and renders null;
//   • listens on the Room directly, and ONLY to membership events: connect,
//     reconnect, join, leave, metadata and name changes — never
//     ActiveSpeakersChanged or any track event;
//   • reports at most once per COALESCE_MS (a fixed window: the first event
//     arms it, the rest of the burst rides along), so a join wave costs the
//     room at most one render a second;
//   • reports only when the roster's content key actually changes.
//
// It also forwards two STATEFUL LiveKit signals as `onResync`: a reconnect,
// and a participant's publish right actually CHANGING (which is what a
// promotion or a stage removal does on the server). ⚠️ NOT every
// ParticipantPermissionsChanged: livekit-client fires it for every JOIN too
// (a participant's first info moves its permissions from undefined), and
// treating that as a signal made every join refetch on every client. Supabase broadcasts are fire-and-forget;
// a listener whose socket blinked during host_added would otherwise keep a
// raise-hand button over a live mic grant until a reload.
//
// The LOCAL participant is left out on purpose: the room already renders the
// viewer from its own self-branch, so including it would draw them twice.

import { useEffect, useRef } from "react";
import { useMaybeRoomContext } from "@livekit/components-react";
import { ConnectionState, RoomEvent } from "livekit-client";
import type { RoomEventCallbacks } from "livekit-client";
import {
  collectLiveRoster,
  liveRosterKey,
  type LiveParticipantRow,
} from "./liveAudience";

const COALESCE_MS = 1000;

export function RoomParticipantsBridge({
  onChange,
  onResync,
}: {
  /** Called with the full roster whenever it changes. Read through a ref, so
   *  an inline callback never churns the subscription. */
  onChange: (rows: LiveParticipantRow[]) => void;
  /** Called when the server-side truth may have moved without a broadcast
   *  reaching us: a reconnect, or a permissions change. A refetch signal. */
  onResync?: () => void;
}) {
  const room = useMaybeRoomContext();
  const cbRef = useRef(onChange);
  cbRef.current = onChange;
  const resyncRef = useRef(onResync);
  resyncRef.current = onResync;

  useEffect(() => {
    if (!room) return;
    let lastKey: string | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const emit = (rows: LiveParticipantRow[]) => {
      const key = liveRosterKey(rows);
      if (key === lastKey) return;
      lastKey = key;
      cbRef.current(rows);
    };
    const flush = () => {
      timer = null;
      emit(
        room.state === ConnectionState.Disconnected
          ? []
          : collectLiveRoster(room.remoteParticipants.values())
      );
    };
    const schedule = () => {
      if (timer === null) timer = setTimeout(flush, COALESCE_MS);
    };
    // Connection edges report at once: the participant list is already
    // filled when Connected / Reconnected fire, and the room switches its
    // listener count to this list on the same event — waiting out the window
    // showed 0 or 1 listeners for a second on every open.
    const flushNow = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      flush();
    };
    const resync = () => resyncRef.current?.();
    const onReconnected = () => {
      flushNow();
      resync();
    };
    const onPermissions: RoomEventCallbacks["participantPermissionsChanged"] = (
      prev,
      participant
    ) => {
      // `prev` undefined = this participant's first info (a join), not a
      // change. Only a flip of the publish right is a stage change.
      if (prev && prev.canPublish !== participant?.permissions?.canPublish)
        resync();
    };
    const onDisconnected = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      emit([]);
    };

    room
      .on(RoomEvent.Connected, flushNow)
      .on(RoomEvent.Reconnected, onReconnected)
      .on(RoomEvent.ParticipantPermissionsChanged, onPermissions)
      .on(RoomEvent.ParticipantConnected, schedule)
      .on(RoomEvent.ParticipantDisconnected, schedule)
      .on(RoomEvent.ParticipantMetadataChanged, schedule)
      .on(RoomEvent.ParticipantNameChanged, schedule)
      .on(RoomEvent.Disconnected, onDisconnected);
    // Seed from whoever is already here (joining a room that is under way).
    flush();

    return () => {
      room
        .off(RoomEvent.Connected, flushNow)
        .off(RoomEvent.Reconnected, onReconnected)
        .off(RoomEvent.ParticipantPermissionsChanged, onPermissions)
        .off(RoomEvent.ParticipantConnected, schedule)
        .off(RoomEvent.ParticipantDisconnected, schedule)
        .off(RoomEvent.ParticipantMetadataChanged, schedule)
        .off(RoomEvent.ParticipantNameChanged, schedule)
        .off(RoomEvent.Disconnected, onDisconnected);
      if (timer !== null) clearTimeout(timer);
      // Leaving (or a replaced Room) must not leave stale tiles behind.
      cbRef.current([]);
    };
  }, [room]);

  return null;
}
