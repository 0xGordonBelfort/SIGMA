// Shared StreamToken index maintenance.
//
// pinnedState is the source of truth for "which tokens is this room
// surfacing". We mirror it into the StreamToken join table so the launchpad
// can count LIVE rooms per mint with an indexed query instead of scanning
// JSON. Strongest role wins (trade > overlay > pinned).
//
// Extracted here so BOTH surfaces share one implementation:
//   • PUT /api/streams/{id}/pinned-state — in-room host actions.
//   • POST /api/streams                  — create-time token tagging from the
//     launchpad "+" (so a space surfaces under its token's Live Spaces the
//     moment it goes live, without waiting for a re-save in the room).

import type { PinnedStateSnapshot } from "@/lib/pinned-state";

export type StreamTokenRole = "TRADE" | "OVERLAY" | "PINNED";

const ROLE_RANK: Record<StreamTokenRole, number> = {
  TRADE: 3,
  OVERLAY: 2,
  PINNED: 1,
};

/** Collapse a full pinnedState snapshot into the set of mints it surfaces,
 *  each tagged with its strongest role. */
export function collectStreamTokenMints(
  snap: PinnedStateSnapshot
): Map<string, StreamTokenRole> {
  const out = new Map<string, StreamTokenRole>();
  const add = (mint: string | null | undefined, role: StreamTokenRole) => {
    if (!mint) return;
    const cur = out.get(mint);
    if (!cur || ROLE_RANK[role] > ROLE_RANK[cur]) out.set(mint, role);
  };
  for (const t of snap.pinnedTickers) add(t?.address, "PINNED");
  for (const a of snap.pinnedTickerAddresses) add(a, "PINNED");
  add(snap.overlayTicker?.address, "OVERLAY");
  add(snap.tradeToken?.address, "TRADE");
  return out;
}

/** Reconcile a stream's StreamToken rows to exactly match `snap` — delete the
 *  mints it no longer surfaces, upsert the rest. Caller decides whether to run
 *  inside a transaction (pinned-state PUT does, to stay atomic with the
 *  pinnedState write; the create POST passes the base client). `tx` is typed
 *  `any` because the generated Prisma client lacks `streamToken` until
 *  `prisma generate` runs against the schema (same boundary cast the
 *  pinnedState write uses). */
export async function syncStreamTokens(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  streamId: string,
  snap: PinnedStateSnapshot
) {
  const desired = collectStreamTokenMints(snap);
  const existing: Array<{ mint: string }> = await tx.streamToken.findMany({
    where: { streamId },
    select: { mint: true },
  });
  const toDelete = existing.map((r) => r.mint).filter((m) => !desired.has(m));
  if (toDelete.length) {
    await tx.streamToken.deleteMany({
      where: { streamId, mint: { in: toDelete } },
    });
  }
  // Upsert in a deterministic (mint-sorted) order so two concurrent
  // transactions touching the same stream acquire row locks in the same
  // order and can't deadlock.
  const entries = [...desired.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [mint, role] of entries) {
    await tx.streamToken.upsert({
      where: { streamId_mint: { streamId, mint } },
      create: { streamId, mint, role },
      update: { role },
    });
  }
}
