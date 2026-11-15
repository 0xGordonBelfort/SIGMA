// Bag Work — pure state-machine helpers (isomorphic; no server imports).
//
// MULTI-WINNER model: the bounty row is just the LISTING (OPEN → COMPLETED |
// CANCELED). Every worker runs their OWN pipeline on a BountyClaim:
//
//   claim → ACTIVE → submit → SUBMITTED → approve → APPROVED → redeem → REDEEMED
//   ACTIVE/SUBMITTED → abandon(reason) → ABANDONED
//   SUBMITTED → poster declines → ABANDONED (reason starts DECLINED_REASON_PREFIX;
//     that worker may not re-claim the same bounty)
//   ACTIVE → work window elapses → keeper → EXPIRED
//
// Claims are unlimited (one live claim per user per bounty); approvals consume
// winner slots (winnersApproved < winners); each redeem pays rewardRaw/winners
// and the bounty COMPLETES when winnersPaid == winners. The client uses these
// to decide which actions to show; the API re-checks authoritatively.

import type { BountyStatus, BountyVM } from "./types";

/** abandonReason prefix for a claim the POSTER declined (no REJECTED status
 *  exists in the schema). The claim route refuses a re-claim from a worker
 *  whose claim on the same bounty carries it. */
export const DECLINED_REASON_PREFIX = "[declined by poster]";

/** Board = open listings only (per-worker states live on claims now). */
export const ACTIVE_BOARD_STATUSES: BountyStatus[] = ["OPEN"];

export function isFunded(b: Pick<BountyVM, "escrowStatus">): boolean {
  return b.escrowStatus === "FUNDED";
}

/** Winner slots still unclaimed by an approval. */
export function slotsLeft(b: Pick<BountyVM, "winners" | "winnersApproved">): number {
  return Math.max(0, b.winners - b.winnersApproved);
}

export function isClaimable(
  b: Pick<BountyVM, "status" | "escrowStatus" | "winners" | "winnersApproved">
): boolean {
  return b.status === "OPEN" && b.escrowStatus === "FUNDED" && slotsLeft(b) > 0;
}

/** Anyone but the poster can claim while slots remain — even if others
 *  already have (that's the point). One live claim per user. */
export function canClaim(b: BountyVM): boolean {
  return isClaimable(b) && !b.viewerIsPoster && !b.viewerClaim;
}

export function canSubmit(b: BountyVM): boolean {
  return b.viewerClaim?.status === "ACTIVE" && b.status === "OPEN";
}

/** Poster has submissions waiting. With slots left they can be approved;
 *  either way they can be DECLINED — a submission that is never reviewed
 *  never expires and would block cancel forever. */
export function canReview(b: BountyVM): boolean {
  return b.viewerIsPoster && b.submittedClaims > 0;
}

export function canRedeem(b: BountyVM): boolean {
  if (b.viewerClaim?.status !== "APPROVED") return false;
  if (b.escrowStatus === "FUNDED") return true;
  // An APPROVED claim under an on-chain REFUNDED bounty is a redeem that
  // landed on chain before the poster's refund (the program only refunds
  // when approved == paid) but whose DB mirror did not. The redeem route
  // accepts the stashed signature on that row, so keep the door open.
  return b.escrowStatus === "REFUNDED" && b.onChainEscrow;
}

export function canAbandon(b: BountyVM): boolean {
  const s = b.viewerClaim?.status;
  return s === "ACTIVE" || s === "SUBMITTED";
}

/** Cancel only while nothing is in flight — no worker gets stiffed.
 *  Mirrors the route's guard exactly: ACTIVE/SUBMITTED/APPROVED claims
 *  block cancel, but a fully-settled history (winners already REDEEMED,
 *  everyone else expired/abandoned) does not — the poster can close the
 *  listing and reclaim the remaining escrow. */
export function canCancel(b: BountyVM): boolean {
  return (
    b.viewerIsPoster &&
    b.status === "OPEN" &&
    b.activeClaims === 0 &&
    b.submittedClaims === 0 &&
    b.approvedClaims === 0
  );
}

export type StatusTone = "open" | "claimed" | "review" | "approved" | "done" | "expired" | "canceled";

/** Viewer-aware status: your own claim state wins — but only while the
 *  listing can still progress it. Once the bounty closes (all slots paid →
 *  COMPLETED, or canceled), an ACTIVE/SUBMITTED claim is a dead pipeline,
 *  so the listing's terminal state shows instead of a live-looking claim.
 *  APPROVED/REDEEMED stay viewer-first: those remain true statements. */
export function statusMeta(b: BountyVM): { label: string; tone: StatusTone } {
  const vc = b.viewerClaim;
  if (vc) {
    switch (vc.status) {
      case "ACTIVE":
        if (b.status === "OPEN") return { label: "Claimed by you", tone: "claimed" };
        break;
      case "SUBMITTED":
        if (b.status === "OPEN") return { label: "In review", tone: "review" };
        break;
      case "APPROVED":
        return { label: "Approved", tone: "approved" };
      case "REDEEMED":
        return { label: "Paid", tone: "done" };
      default:
        break;
    }
  }
  switch (b.status) {
    case "OPEN":
      return slotsLeft(b) < b.winners
        ? { label: `${b.winnersApproved}/${b.winners} won`, tone: "open" }
        : { label: "Open", tone: "open" };
    case "COMPLETED":
      return { label: "Completed", tone: "done" };
    case "CANCELED":
      return { label: "Canceled", tone: "canceled" };
    default:
      return { label: b.status, tone: "open" };
  }
}
