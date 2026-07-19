"use client";

// useRaiseHand — the SpeakRequest lifecycle, both sides. SKELETON.
//
// WRAPS the JUST-FIXED one-row-per-(stream,user,kind) upsert flow:
//   • POST   /api/streams/[id]/requests           (raise / re-raise)
//   • PATCH  /api/streams/[id]/requests/[reqId]   (cancel / dismiss / promote)
//   • the existing request_created / request_updated supabase broadcasts
//     the v1 room already listens to (AudioSpaceLayout refetch pattern).
// DO NOT add new lifecycle states — PENDING/PROMOTED/DISMISSED/CANCELED
// are the complete set and the server owns transitions.
//
// Audience face: myRequest + raise()/cancel().
// Host face: queue[] + promote()/dismiss() — rendered by RequestsDrawer.

import type { RoomUser } from "../types";

export interface RaiseHandState {
  /** Audience: my current request row (null = never raised / canceled). */
  myStatus: "PENDING" | "PROMOTED" | "DISMISSED" | null;
  raise: () => Promise<void>;
  cancel: () => Promise<void>;
  /** Host-only (empty for audience): live pending queue. */
  queue: { user: RoomUser; requestedAt: string; id: string }[];
  promote: (requestId: string) => Promise<void>;
  dismiss: (requestId: string) => Promise<void>;
}

export function useRaiseHand(): RaiseHandState {
  // TODO(fill-in 4): wire routes + broadcast-driven refetch; role from
  // useRoom() decides whether the queue subscription mounts at all.
  throw new Error("SKELETON: useRaiseHand not implemented");
}
