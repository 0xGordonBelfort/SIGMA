// The optional Sigma tour: what the Home toast (TourEntry, eager on /feed) and
// the tour overlay (lazy) share. Keep this file tiny and free of imports: it
// ships with /feed whether or not the tour is ever opened.

import { GRANT_AMOUNT } from "@/lib/grant-ids";

/** The tour grant, in Diamond Points (founder, 2026-12-20: +1,000 for
 *  finishing the tour, new accounts only, once per account, never doubled).
 *  From grant-ids.ts, which has no imports, so this file stays tiny. */
export const TOUR_GRANT_AMOUNT = GRANT_AMOUNT;
/** "1,000": the amount as the toast, the Claim button and the finish card write it. */
export const TOUR_GRANT_LABEL = TOUR_GRANT_AMOUNT.toLocaleString("en-US");

/** The number of slides; the progress dots read from it. Thirteen since the
 *  founder added Connected apps after MAXX AI (2026-12-21). */
export const TOUR_SLIDE_COUNT = 13;

/** sessionStorage: the toast's × lasts for the browser session, like the
 *  founder banner. The `sigma:` prefix means sign-out and account switches
 *  clear it (src/lib/clearUserLocalState.ts). */
export const TOAST_DISMISSED_KEY = "sigma:tour-toast-dismissed";

/** sessionStorage: where the tour picks up after a trip away. The spec: the
 *  subscribe page opens and "the tour carries on afterwards", so coming back
 *  to /feed reopens the tour on the slide after MAXX AI (Connected apps).
 *  Connected apps leaves too, for the MAXX AI plan (Unlock with MAXX AI) or
 *  the X round trip (Connect X), and picks up on itself. */
export const TOUR_RESUME_KEY = "sigma:tour-resume";
/** A resume point older than this is ignored (half an hour). */
export const TOUR_RESUME_TTL_MS = 30 * 60 * 1000;

/** The tour grant's claim, owned by TourEntry so it outlives the overlay:
 *  idle (not asked yet), pending (POST in flight), done (recorded: paid now or
 *  before), failed (two attempts failed), ineligible (the account predates
 *  the grants). */
export type ClaimState = "idle" | "pending" | "done" | "failed" | "ineligible";

/** Which part of the overlay is up: the slides, or the finish card. */
export type TourStage = "tour" | "finish";

/** Above everything else in the app (its highest layers sit at 2147483646). */
export const TOUR_LAYER_Z = 2147483647;
