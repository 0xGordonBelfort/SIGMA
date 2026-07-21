// CANONICAL cue-card review registry — the file the main app imports.
//
// One entry per reviewable card variant. Each entry is the hand-authored base
// visual spec (from reviewCardBaseSpecs.ts) MERGED with its review outcome
// (status + optional rejectionNote / approvedAt / capturedComputed).
//
// The review outcomes block below is MACHINE-MANAGED: the dev-only route
// POST /api/cue-card-review rewrites the object between the two marker
// comments on every Approve/Reject. Do not hand-edit inside the markers —
// edit reviewCardBaseSpecs.ts for spec changes instead.
//
//   import { reviewedCardSpecs, reviewedCardList } from
//     "@/lib/cuecards/reviewedCardSpecs";
//
// `reviewedCardSpecs[id].status` is "pending" until reviewed, then "approved"
// (with capturedComputed = the live bounding rect + key computed styles at the
// moment of approval) or "rejected" (with rejectionNote).

import {
  reviewCardBaseSpecs,
  type BaseCardSpec,
  type CapturedComputed,
  type ReviewCategory,
  type ReviewOutcome,
  type ReviewStatus,
} from "./reviewCardBaseSpecs";

export type { CapturedComputed, ReviewCategory, ReviewOutcome, ReviewStatus };

/** A full canonical entry = base spec + review outcome. */
export interface ReviewedCardSpec extends BaseCardSpec {
  status: ReviewStatus;
  /** Shared reviewer comment (rejected / removed / needs-redesign). */
  comment?: string;
  /** @deprecated legacy field, superseded by `comment`. */
  rejectionNote?: string;
  approvedAt?: string;
  capturedComputed?: CapturedComputed;
}

// ─────────────────────────────────────────────────────────────────────
// MACHINE-MANAGED — rewritten by POST /api/cue-card-review. Keep the two
// marker comments and the `= { … };` shape intact; the route serializes this
// object as JSON so it can round-trip reliably.
// <REVIEW-OUTCOMES-START>
export const reviewOutcomes: Record<string, ReviewOutcome> = {
  "mobile-feed-card": {
    "status": "removed",
    "comment": "we were considering using a instagram style feed for the for you section, but we went with the x/twitter style feed for the \"for you\" section."
  },
  "pump-max-card": {
    "status": "removed",
    "comment": "old concept"
  },
  "creator-token-card": {
    "status": "removed",
    "comment": "old concept"
  }
};
// <REVIEW-OUTCOMES-END>

/** Canonical merged registry: base spec + outcome, keyed by variant id. */
export const reviewedCardSpecs: Record<string, ReviewedCardSpec> =
  Object.fromEntries(
    reviewCardBaseSpecs.map((base) => {
      const outcome = reviewOutcomes[base.id];
      const entry: ReviewedCardSpec = {
        ...base,
        ...(outcome ?? {}),
        status: outcome?.status ?? "pending",
      };
      return [base.id, entry];
    }),
  );

/** Canonical registry as an ordered list (catalog order). */
export const reviewedCardList: ReviewedCardSpec[] =
  reviewCardBaseSpecs.map((base) => reviewedCardSpecs[base.id]);
