"use client";

// PinnedCard — dispatcher for one pinned item. SKELETON.
// Variants land at fill-in: Ticker (REAL launch via /api/launchpad/[mint] —
// fixes v1's fixture pin-bridge), Post, Presale, MaxResponse. Tapping a
// ticker focuses the trade drawer via useRoomTrade.setActiveMint.

export type PinnedCardKind = "ticker" | "post" | "presale" | "max";

export function PinnedCard({ kind }: { kind: PinnedCardKind }) {
  void kind;
  return null; // TODO(fill-in 5)
}
