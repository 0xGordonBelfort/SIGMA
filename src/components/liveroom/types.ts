// Shared types for the Live Room v2 tree. SKELETON — types here mirror what
// `loadStreamRoomData` already returns (the same shape StreamRoom consumes),
// so the v2 room can be mounted with a one-line swap on /streams/[id].
// Keep this file free of React imports — plain data contracts only.

import type { PinnedStateSnapshot } from "@/lib/pinned-state";

/** What the viewer is allowed to do in this room. Derived once in
 *  RoomContext from the server payload (creator / invited host / audience)
 *  and threaded to every role-aware surface (drawers, action bar, stage). */
export type ViewerRole = "host" | "cohost" | "audience";

/** Room-level mode the stream was created with. Audio-first; VIDEO unlocks
 *  camera tiles + egress. (Mirrors Stream.mode — no new states invented.) */
export type RoomMode = "AUDIO" | "VIDEO";

/** Identity card for anyone rendered in the room (tiles, chat, requests).
 *  Matches the PUBLIC user projection — never carries email/wallet/admin. */
export interface RoomUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/** The server-loaded room payload. Field-for-field subset of the props
 *  `loadStreamRoomData` builds for StreamRoom today — v2 consumes the same
 *  loader, so this type only NAMES what already exists (fill-in will import
 *  or derive rather than redefine where practical). */
export interface RoomData {
  streamId: string;
  title: string;
  mode: RoomMode;
  creator: RoomUser;
  /** Slot-ordered hosts (creator may or may not occupy slot 0). */
  hosts: RoomUser[];
  viewer: RoomUser | null;
  viewerRole: ViewerRole;
  /** Live pinned-content snapshot (tickers / posts / presales / Max). */
  pinned: PinnedStateSnapshot;
  /** Mint of the token this room trades by default (stream's own token),
   *  null when the room has no attached token. */
  defaultTokenMint: string | null;
  coPilotEnabled: boolean;
}

/** Every drawer the room can open. ONE drawer is active at a time —
 *  DrawerHost owns this. Role-gating lives in DrawerHost's table, not in
 *  the individual drawers. */
export type DrawerId =
  | "chat" // audience default on narrow layouts
  | "trade" // compact trade surface (TradeSheet)
  | "requests" // host-only: raise-hand queue
  | "profile" // tapped user card
  | "superchat"; // super-chat composer

/** Stage tile model — the ONLY shape stage/ components render. useStage
 *  derives it from live LiveKit participants + the hosts list; views never
 *  touch livekit-client types directly. */
export interface StageTile {
  user: RoomUser;
  role: ViewerRole;
  speaking: boolean;
  micOn: boolean;
  /** Present when the participant publishes camera video (VIDEO rooms). */
  hasVideo: boolean;
  livekitIdentity: string;
}
