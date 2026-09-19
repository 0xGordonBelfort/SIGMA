"use client";

// RoomReconnectBridge — renders nothing. It exists so the room can tell the
// truth while LiveKit is retrying the socket.
//
// WHY IT EXISTS. `useRoomConnection` declared a "reconnecting" status in its
// union but never assigned it, and nothing in the v2 room subscribed to
// RoomEvent.Reconnecting. During a real reconnect the audio is DEAD and the
// room presented as fully working — the same class of untruth as an
// unconfigured room painting a live broadcast bar, only transient. A host
// would keep talking into a socket that is gone.
//
// It must live INSIDE <LiveKitRoom> to reach the Room object. It uses
// `useMaybeRoomContext` (not `useRoomContext`) so it is safe to mount when no
// session exists — it returns undefined instead of throwing.

import { useEffect } from "react";
import { useMaybeRoomContext } from "@livekit/components-react";
import { RoomEvent } from "livekit-client";

export function RoomReconnectBridge({
  onReconnecting,
  onReconnected,
}: {
  onReconnecting: () => void;
  onReconnected: () => void;
}) {
  const room = useMaybeRoomContext();

  useEffect(() => {
    if (!room) return;
    room.on(RoomEvent.Reconnecting, onReconnecting);
    room.on(RoomEvent.Reconnected, onReconnected);
    return () => {
      // Removed on unmount so a room that is torn down and re-created does not
      // accumulate handlers across join/leave cycles.
      room.off(RoomEvent.Reconnecting, onReconnecting);
      room.off(RoomEvent.Reconnected, onReconnected);
    };
  }, [room, onReconnecting, onReconnected]);

  return null;
}
