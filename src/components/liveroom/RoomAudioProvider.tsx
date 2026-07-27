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
//   • Publish intent comes from useRoomConnection (mic/cam). Audience grants
//     deny publish server-side, so a client bug cannot put a listener on air.
//   • Unmounting <LiveKitRoom> disconnects — that is how leaving a room (and
//     the controller's key={roomId} switch) tears the session down.

import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import type { ReactNode } from "react";
import { createContext, useContext } from "react";
import type { RoomConnection } from "./hooks/useRoomConnection";

const RoomAudioContext = createContext<RoomConnection | null>(null);

/** Read the room's live connection. Null when no provider is mounted. */
export function useRoomAudio(): RoomConnection | null {
  return useContext(RoomAudioContext);
}

export function RoomAudioProvider({
  connection,
  children,
}: {
  connection: RoomConnection;
  children: ReactNode;
}) {
  const { token, serverUrl, micOn, camOn } = connection;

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
      // Publish intent is driven by the action bar; everyone starts muted.
      audio={micOn}
      video={camOn}
      onConnected={connection.onConnected}
      onDisconnected={connection.onDisconnected}
      onError={connection.onConnectError}
      data-lk-theme="default"
      className="h-full"
    >
      {/* Plays every remote audio track — the piece the v2 room never had. */}
      <RoomAudioRenderer />
      {body}
    </LiveKitRoom>
  );
}
