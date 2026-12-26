// Server-only: where a member's Robinhood equities link stands, and where a
// link will start. The server decides both from the account; the settings
// card only draws the answer (founder: "never trust client-side state"). The
// shared contract and the reasons are in ./robinhoodLink.ts.
//
// TODAY BOTH FUNCTIONS GIVE ONE FIXED ANSWER and contact nobody. This
// deployment has no Robinhood client, so no link can be made (Robinhood's
// sign-in is reported to complete only for clients it has approved; not
// tried from here). No request to Robinhood is made here or anywhere else in
// this app, and nothing is stored, so the answer is never stale.
import "server-only";
import { hasEquitiesAuthorization, type EquitiesLinkState } from "./robinhoodLink";

/** No link can be made on this deployment. */
function noClient(): EquitiesLinkState {
  return { status: "failed", reason: "UNAVAILABLE" };
}

/** READ ONLY: where the link stands for the account with this app_metadata
 *  (pass the live account's, from getAuthUser). The settings page calls it
 *  on every render, so it must never start anything.
 *    no authorization on the account      → "none"
 *    an authorization and no stored grant → why there is no link
 *  There is no grant store yet, so the second line is every account that
 *  holds an authorization, and the reason is the fixed one above. With a
 *  grant store, an account that holds a grant is answered here. */
export function equitiesLinkState(appMetadata: unknown): EquitiesLinkState {
  if (!hasEquitiesAuthorization(appMetadata)) return { status: "none" };
  return noClient();
}

/** A tap on Connect (POST /api/me/equities-link). Today it starts nothing
 *  and gives the fixed answer. Once a client is approved, the member's one
 *  visit to Robinhood starts from here, and from the first use of the
 *  equities feature: always for a signed-in account that is not frozen (the
 *  route checks both), and never from equitiesLinkState above. */
export function startEquitiesLink(): EquitiesLinkState {
  return noClient();
}
