"use client";

// RoomAudioProvider — the ONE LiveKit provider for the v2 room.
//
// The v2 room shipped as a visual mock: `useRoomConnection` was a skeleton
// that threw, and nothing imported it, so joining a "live" space produced no
// audio at all. This wraps the room's body in the same <LiveKitRoom> +
// <RoomAudioRenderer> pair StreamRoom uses, fed by the same
// POST /api/streams/[id]/token mint — no new transport, no fork.
//
// Design notes:
//   • Rendering is NEVER blocked on the connection. The room chrome paints
//     immediately and audio attaches when the token lands; a room that fails
//     to connect still shows its UI plus an honest status line, rather than
//     the legacy room's full-screen "Connecting…" / "Error: CODE" takeover.
//   • Publishing is IMPERATIVE and lives in RoomMicBridge — see the note on
//     `audio={false}` below. Audience grants deny publish server-side, so a
//     client bug cannot put a listener on air.
//   • Unmounting <LiveKitRoom> disconnects — that is how leaving a room (and
//     the controller's key={roomId} switch) tears the session down.
//     room.disconnect() defaults to stopTracks=true, which releases the
//     microphone hardware along with the socket.

import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import type { ReactNode } from "react";
import { createContext, useContext } from "react";
import type { RoomConnection } from "./hooks/useRoomConnection";
import { RoomMicBridge } from "./RoomMicBridge";
import { RoomReconnectBridge } from "./RoomReconnectBridge";

const RoomAudioContext = createContext<RoomConnection | null>(null);

/** Read the room's live connection. Null when no provider is mounted. */
export function useRoomAudio(): RoomConnection | null {
  return useContext(RoomAudioContext);
}

export function RoomAudioProvider({
  connection,
  children,
  silent,
}: {
  connection: RoomConnection;
  children: ReactNode;
  /** The phone's room has a button that turns its sound off: nothing is sent
   *  to it while it is. The desktop has none and leaves this out. */
  silent?: boolean;
}) {
  const { token, serverUrl } = connection;

  const body = (
    <RoomAudioContext.Provider value={connection}>
      {children}
    </RoomAudioContext.Provider>
  );

  // No token yet (or LiveKit isn't configured in this environment) — render
  // the room unwrapped so the UI is fully usable while audio is unavailable.
  if (!token || !serverUrl) return body;

  return (
    <LiveKitRoom
      token={token}
      serverUrl={serverUrl}
      connect
      // ⚠️ BOTH STAY FALSE, ALWAYS. These props are not live switches:
      // useLiveKitRoom only reads them inside its RoomEvent.SignalConnected
      // handler, which fires once at connect. Feeding `micOn` in here is what
      // made the mic button a no-op — the value was always `false` at the only
      // moment it was read. Keeping them false also guarantees the browser's
      // microphone permission prompt cannot fire on room open; the mic is
      // published imperatively by RoomMicBridge, inside the user's click.
      audio={false}
      video={false}
      onConnected={connection.onConnected}
      onDisconnected={connection.onDisconnected}
      onError={connection.onConnectError}
      data-lk-theme="default"
      className="h-full"
    >
      {/* Plays every remote audio track — the piece the v2 room never had. */}
      <RoomAudioRenderer muted={silent} />
      {/* Renders nothing; reports LiveKit's own reconnect lifecycle upward so
          the room can SAY audio is down while the socket retries. Without it
          `status: "reconnecting"` was declared but never assigned, and a dead
          connection presented as working. */}
      <RoomReconnectBridge
        onReconnecting={connection.onReconnecting}
        onReconnected={connection.onReconnected}
      />
      {/* Renders nothing; binds the local mic to the action bar's button. */}
      <RoomMicBridge
        attachMicPublisher={connection.attachMicPublisher}
        reportMicState={connection.reportMicState}
        reportMicError={connection.reportMicError}
      />
      {body}
    </LiveKitRoom>
  );
}
