"use client";

// usePinnedContent — the live pinned-content snapshot. SKELETON.
//
// WRAPS src/lib/pinned-state.ts (parsePinnedState / PinnedStateSnapshot —
// already shared by the SSR page and v1's client) + the pinned-state
// broadcast v1 uses for live updates + POST /api/streams/[id]/pinned-state
// for host mutations.
//
// IMPORTANT fill-in note: the v1 pin bridge resolves pinned TICKERS against
// FAKE_SIGMA_LAUNCHES fixtures (loadStreamRoomData.ts:14) — v2 must resolve
// mints via the real by-mint lookup (GET /api/launchpad/[mint], built during
// the Q-card work) and render honest not-tradable states for unknown mints.
// That fix lands here, in ONE place, when this hook is filled in.

import type { PinnedStateSnapshot } from "@/lib/pinned-state";

export interface PinnedContent {
  snapshot: PinnedStateSnapshot;
  /** Host-only mutations; no-ops (throw) for audience. */
  pinTicker: (mint: string) => Promise<void>;
  unpin: (kind: keyof PinnedStateSnapshot, id: string) => Promise<void>;
}

export function usePinnedContent(): PinnedContent {
  // TODO(fill-in 5): seed from RoomContext.pinned, live-update via the
  // existing broadcast, mutate via the pinned-state route.
  throw new Error("SKELETON: usePinnedContent not implemented");
}
