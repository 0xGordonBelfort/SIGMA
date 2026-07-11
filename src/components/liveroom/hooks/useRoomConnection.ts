"use client";

// useRoomConnection — LiveKit session for the room. SKELETON.
//
// WRAPS (fill-in imports, zero re-implementation):
//   • GET /api/streams/[id]/token — the existing token mint (role-aware
//     grants: hosts get canPublish, audience subscribe-only).
//   • <LiveKitRoom> / useRoomContext from @livekit/components-react — the
//     exact provider AudioSpaceLayout uses today.
//
// CONTRACT: NewLiveRoom mounts ONE connection provider; every stage/chat
// surface reads through it. Reconnection, token refresh, and disconnect-on-
// unmount live here and nowhere else.

import type { RoomMode } from "../types";

export interface RoomConnection {
  /** "idle" until the token arrives, then LiveKit's lifecycle. */
  status: "idle" | "connecting" | "connected" | "reconnecting" | "failed";
  /** LiveKit server URL + JWT from the token route (null while idle). */
  token: string | null;
  serverUrl: string | null;
  /** Local publish controls — no-ops for audience (grants enforce it). */
  micOn: boolean;
  camOn: boolean;
  toggleMic: () => Promise<void>;
  toggleCam: () => Promise<void>; // VIDEO rooms only
  error: string | null;
}

export function useRoomConnection(
  _streamId: string,
  _mode: RoomMode
): RoomConnection {
  // TODO(fill-in 1): fetch token route → hold LiveKitRoom props; mirror
  // AudioSpaceLayout's connect options (adaptiveStream, audio-first).
  throw new Error("SKELETON: useRoomConnection not implemented");
}
