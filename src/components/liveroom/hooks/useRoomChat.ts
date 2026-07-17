"use client";

// useRoomChat — live chat messages for the room. SKELETON.
//
// WRAPS the existing chat plumbing (v1's real path, NOT FakeChatList):
//   • GET/POST /api/streams/[id]/chat — history + send (rate limits and
//     auth live server-side; this hook never invents messages).
//   • the room's existing supabase broadcast channel for new messages —
//     fill-in reuses the SAME channel name v1 subscribes to, so v1 and v2
//     rooms stay interoperable during the switchover window.
//
// Max/co-pilot messages arrive through the same feed (isSystemAI flag on
// the sender) — rendering differences are ChatMessage's concern, not ours.

import type { RoomUser } from "../types";

export interface ChatMessage {
  id: string;
  sender: RoomUser & { isSystemAI?: boolean };
  body: string;
  createdAt: string;
}

export interface RoomChat {
  messages: ChatMessage[];
  send: (body: string) => Promise<void>;
  /** True while history loads — ChatPanel renders a skeleton, never mocks. */
  loading: boolean;
  error: string | null;
}

export function useRoomChat(): RoomChat {
  // TODO(fill-in 3): history fetch + broadcast append + optimistic send
  // (reconcile on server ack; drop on failure with a readable error).
  throw new Error("SKELETON: useRoomChat not implemented");
}
