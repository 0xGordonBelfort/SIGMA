// A one-shot "pending share" handoff. When the user shares a PnL card to a
// person from the share sheet, we stash the card here and navigate straight
// into their DM thread; the ConversationThread composer then picks it up and
// pre-loads the card (ready to send, with room to type a note). Consumed once.

import type { DMAttachment } from "./dmAttachment";

const KEY = "sigma.pendingShare.v1";

export interface PendingShare {
  attachment: DMAttachment;
  /** Optional pre-filled note (usually left empty so the user can type). */
  text?: string;
}

export function stashPendingShare(p: PendingShare) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode / quota */
  }
}

/** Read AND clear the pending share (one-shot). */
export function takePendingShare(): PendingShare | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    return JSON.parse(raw) as PendingShare;
  } catch {
    return null;
  }
}
