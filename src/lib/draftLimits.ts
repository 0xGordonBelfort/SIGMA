/** The most composer drafts one account keeps. The /drafts page and
 *  GET /api/drafts list exactly this many, so the cap on creation
 *  (POST /api/drafts → 409 DRAFT_LIMIT) is what keeps every saved draft
 *  reachable — creation used to be unbounded behind a 50-row list. */
export const MAX_DRAFTS = 100;
