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
    "approvedAt": "2026-07-22T05:32:54.154Z",
    "capturedComputed": {
      "width": 224,
      "height": 372,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:32:54.155Z"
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
    "status": "approved",
    "approvedAt": "2026-07-22T04:29:25.067Z",
    "capturedComputed": {
      "width": 311,
      "height": 55,
      "borderRadius": "16px",
      "padding": "0px",
      "backgroundColor": "rgb(24, 24, 27)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:29:25.068Z"
    }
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
  },
  "requests-tab": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:33:15.982Z",
    "capturedComputed": {
      "width": 291,
      "height": 291,
      "borderRadius": "16px",
      "padding": "0px",
      "backgroundColor": "rgb(13, 19, 16)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:33:15.983Z"
    }
  },
  "stage-max-chat": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:33:24.903Z",
    "capturedComputed": {
      "width": 291,
      "height": 291,
      "borderRadius": "16px",
      "padding": "0px",
      "backgroundColor": "rgb(13, 19, 16)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:33:24.904Z"
    }
  },
  "live-chat-row": {
    "status": "needs-redesign",
    "comment": "send bar should be more on brand, rectangle rounded corners"
  },
  "token-intel-callouts": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:35:00.741Z",
    "capturedComputed": {
      "width": 311,
      "height": 311,
      "borderRadius": "16px",
      "padding": "8px",
      "backgroundColor": "rgb(13, 19, 16)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:35:00.741Z"
    }
  },
  "decks-nft-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:35:05.755Z",
    "capturedComputed": {
      "width": 199,
      "height": 199,
      "borderRadius": "12px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "rgb(255, 255, 255) 0px 0px 0px 0px inset, rgba(255, 255, 255, 0.05) 0px 0px 0px ",
      "capturedAt": "2026-07-22T04:35:05.756Z"
    }
  },
  "decks-pool-card": {
    "status": "needs-redesign",
    "comment": "new version is more square, this seems like an older version. two cue cards should fit side by side and be more square."
  },
  "decks-prediction-card": {
    "status": "needs-redesign",
    "comment": "new version is more square, this seems like an older version. two cue cards should fit side by side and be more square."
  },
  "decks-dex-row": {
    "status": "needs-redesign",
    "comment": "seems squished in this view? if this is correct it needs a second look"
  },
  "ad-player-overlay": {
    "status": "needs-redesign",
    "comment": "not sure about the skip concept. this is forced marketing"
  },
  "superchat-celebration": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:40:20.145Z",
    "capturedComputed": {
      "width": 360,
      "height": 300,
      "borderRadius": "16px",
      "padding": "0px",
      "backgroundColor": "rgb(13, 19, 16)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:40:20.145Z"
    }
  },
  "superchat-slide-in": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:40:25.186Z",
    "capturedComputed": {
      "width": 298,
      "height": 166,
      "borderRadius": "16px",
      "padding": "0px",
      "backgroundColor": "rgb(13, 19, 16)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:40:25.186Z"
    }
  },
  "chart-pin-card": {
    "status": "needs-redesign",
    "comment": "needs work. 3 dot menu. actual small green chart not on the graphic.."
  },
  "superchat-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:41:28.953Z",
    "capturedComputed": {
      "width": 340,
      "height": 70,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:41:28.954Z"
    }
  },
  "pinned-bubble-post": {
    "status": "needs-redesign",
    "comment": "needs a proper 3 dot menu in the top right. no post badge needed. proper @ handle  with affiliate badges. text should be legible"
  },
  "pinned-bubble-market": {
    "status": "needs-redesign",
    "comment": "move % to bottom right. yes text directly to the left. proper 3 dot menu in the top right. place the market badge in top left.  and show the @ handle in blue from the person who created it."
  },
  "pinned-bubble-pool": {
    "status": "needs-redesign",
    "comment": "move tvl text and metric to bottom right, same eyeline.  proper 3 dot menu in the top right. place the pool badge in top left.  and show the creator  @ handle in blue from the person who created it."
  },
  "pinned-bubble-presale": {
    "status": "needs-redesign",
    "comment": "move % plus text to bottom right. text directly to the left. proper 3 dot menu in the top right. place the presale badge in top left.  and show the @ handle in blue from the person who created it."
  },
  "max-cohost-tile": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:51:32.388Z",
    "capturedComputed": {
      "width": 120,
      "height": 159,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:51:32.388Z"
    }
  },
  "speaker-tile": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:51:39.177Z",
    "capturedComputed": {
      "width": 120,
      "height": 158,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:51:39.177Z"
    }
  },
  "content-slot-streamer": {
    "status": "needs-redesign",
    "comment": "make face cam 15% smaller"
  },
  "content-slot-chart": {
    "status": "approved",
    "approvedAt": "2026-07-22T04:52:45.442Z",
    "capturedComputed": {
      "width": 311,
      "height": 233,
      "borderRadius": "0px",
      "padding": "12px 16px 0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T04:52:45.442Z"
    }
  },
  "kpi-cue-card": {
    "status": "needs-redesign",
    "comment": "add a 3 dot menu to the top right with all the normal options. so it can be shared as a netric on the feed."
  },
  "bounty-card": {
    "status": "needs-redesign",
    "comment": "needs full redesign"
  },
  "collectible-card": {
    "status": "needs-redesign",
    "comment": "no metrics until hover (or tap for mobile)"
  },
  "pinned-overlay-bubble": {
    "status": "needs-redesign",
    "comment": "looks good, but i am concerned its too big"
  },
  "agent-pinned-bubble": {
    "status": "needs-redesign",
    "comment": "should be dark color green border, no need for the badge inside the bubble. would also like to what account created it.. and make sure its just the ticker so it stays small on camera"
  },
  "pinned-token-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:02:01.419Z",
    "capturedComputed": {
      "width": 300,
      "height": 64,
      "borderRadius": "12px",
      "padding": "0px 12px",
      "backgroundColor": "rgba(0, 0, 0, 0.8)",
      "boxShadow": "rgba(74, 222, 128, 0.18) 0px 0px 14px 0px, rgba(74, 222, 128, 0.08) 0px 0px 0px ",
      "capturedAt": "2026-07-22T05:02:01.419Z"
    }
  },
  "decks-token-card": {
    "status": "needs-redesign",
    "comment": "needs to be more square like the real creator tokens.. bring the bonding % down same eyeline as the mc but on the right side. make sure heart and diamond metric/ animations work properly"
  },
  "replay-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:04:01.609Z",
    "capturedComputed": {
      "width": 320,
      "height": 258,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:04:01.609Z"
    }
  },
  "clip-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:04:18.312Z",
    "capturedComputed": {
      "width": 200,
      "height": 163,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:04:18.313Z"
    }
  },
  "live-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:04:44.897Z",
    "capturedComputed": {
      "width": 320,
      "height": 258,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:04:44.898Z"
    }
  },
  "tv2-profile-hover-card": {
    "status": "needs-redesign",
    "comment": "wallet should be truncated, boarder on avatar is somewhat too thick. add diamon and heart metrics that correlate to that account"
  },
  "liquidity-repost-card": {
    "status": "needs-redesign",
    "comment": "show the creator info and @ handle somehwere."
  },
  "live-prediction-card-dense": {
    "status": "removed",
    "comment": "old design"
  },
  "live-prediction-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:09:41.350Z",
    "capturedComputed": {
      "width": 360,
      "height": 0,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgb(0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:09:41.350Z"
    }
  },
  "launch-cue-card": {
    "status": "needs-redesign",
    "comment": "im confused on what this is supposed to be, the design for this should be up to date"
  },
  "creator-token-card-dense": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:12:01.891Z",
    "capturedComputed": {
      "width": 200,
      "height": 329,
      "borderRadius": "0px",
      "padding": "10px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:12:01.891Z"
    }
  },
  "discovery-market-bubble": {
    "status": "approved",
    "approvedAt": "2026-07-23T19:35:34.262Z",
    "capturedComputed": {
      "width": 600,
      "height": 224,
      "borderRadius": "0px",
      "padding": "12px 16px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-23T19:35:34.264Z"
    }
  },
  "discovery-token-bubble": {
    "status": "needs-redesign",
    "comment": "needs full redesign"
  },
  "post-embed-market": {
    "status": "needs-redesign",
    "comment": "old design, i have a screenshot to show you"
  },
  "post-embed-token": {
    "status": "approved",
    "approvedAt": "2026-07-22T06:36:34.813Z",
    "capturedComputed": {
      "width": 600,
      "height": 202,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T06:36:34.813Z"
    }
  },
  "live-space-card": {
    "status": "removed",
    "comment": "bad design, scheck for other design."
  },
  "terminal-token-row-dense": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:31:03.290Z",
    "capturedComputed": {
      "width": 456,
      "height": 137,
      "borderRadius": "16px",
      "padding": "8px",
      "backgroundColor": "rgb(36, 36, 41)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:31:03.290Z"
    }
  },
  "terminal-token-row-board": {
    "status": "needs-redesign",
    "comment": "old/ incorrect. feels smushes in width and missing some metrics like telegram, website, sol scan etc..."
  },
  "trending-rail-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:32:43.302Z",
    "capturedComputed": {
      "width": 212,
      "height": 160,
      "borderRadius": "12px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:32:43.303Z"
    }
  },
  "prediction-market-cue-card": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:32:47.005Z",
    "capturedComputed": {
      "width": 224,
      "height": 388,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:32:47.006Z"
    }
  },
  "presale-timeline-embed": {
    "status": "approved",
    "approvedAt": "2026-07-22T05:32:49.813Z",
    "capturedComputed": {
      "width": 224,
      "height": 372,
      "borderRadius": "0px",
      "padding": "0px",
      "backgroundColor": "rgba(0, 0, 0, 0)",
      "boxShadow": "none",
      "capturedAt": "2026-07-22T05:32:49.813Z"
    }
  },
  "live-card-wrapper": {
    "status": "needs-redesign",
    "comment": "needs work, and i need more context"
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
