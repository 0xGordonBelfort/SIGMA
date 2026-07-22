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
  },
  "presale-cue-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T02:58:16.865Z",
    "capturedComputed": {
      "width": 224,
      "height": 372,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T02:58:16.865Z"
    }
  },
  "dock-token-semi-view": {
    "status": "needs-redesign",
    "comment": "i plan to full redesign the in dock trading modal."
  },
  "postcard-quoted-embed": {
    "status": "needs-redesign",
    "comment": "profile avatar too small. besides that would like to clarify what a quote post looks like when the user adds text and an image or video."
  },
  "postcard-base": {
    "status": "needs-redesign",
    "comment": "overall looks good, i like the avatar size. please note this, but the engagement metrics at the bottom need to be included and i need to see the diamond counter and animation placed on the bottom row, right before the 3 dot menu in the engagement row"
  },
  "topbar-reward-fx": {
    "status": "removed",
    "comment": "i need a more in-depth look at this. 1. the diamond icon/ counter is wrong design.. and this also does not look like the current live room i have most recently approved..\n\ni think this is a old stale  version"
  },
  "reactions-overlay": {
    "status": "needs-redesign",
    "comment": "this is not the way it was designed. floating emojis when tabbed on, go up the entire screen and constitue as a vido overlay as well. meaning if someone were in the middle of a clipping edit while an audience member spams emojis the vidoe recorder would cath it and it would look like a normal floating emoji for the rest of the audience."
  },
  "clip-rec-bubble": {
    "status": "needs-redesign",
    "comment": "bubble looks correct, but the way the ai has presented it to me for review i cant tell if that is the bubbles actual placment? it needs to appear in the bottom left, not to large.. and not covering any users @handle/ user name and affiliates / bubble"
  },
  "minimized-bubble": {
    "status": "needs-redesign",
    "comment": "dont mind the design, should be rectangle w rounded corners.. but i have to note this is the old live room again"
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
