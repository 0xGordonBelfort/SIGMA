// Robinhood equities: stock trading through the member's own Robinhood
// account, over Robinhood's Trading MCP (https://agent.robinhood.com/mcp/trading).
// Founder brief, 2026-12-21: the Max AI harness's equities pipe, beside the
// crypto pipe (Privy wallets) and the perps pipe.
//
// SWITCHED OFF since 2027-01-01 (./linkSwitch.ts): what follows is what it is
// and does while that switch is on. Off, nothing of it shows, and nothing is
// read or written.
//
// NOT Robinhood Chain. That is the EVM chain (src/lib/wallets/chains.ts) and
// everything named ROBINHOOD_ or `robinhood` elsewhere in this repo. The
// link is always named "Robinhood equities"; "Robinhood" alone names the
// chain in this repo.
// The name is the founder's and provisional. The two still meet in places a
// reader should know: the chain has stock tokens of its own
// (src/lib/stocks/spotEquities.ts), and on /settings the Deposit sheet's
// "Robinhood" pill (the chain) opens one tap above this link's card. The
// consent row's own sentence says "my Robinhood account", a word the chain
// cannot carry.
//
// The link is free for everyone (the founder: "the terms checkbox opens the
// pipe — free infrastructure, like linking a wallet"). A model placing stock
// orders through it is the Max AI feature, to be enforced where orders are
// placed; nothing here asks for Max AI.
//
// THE BOX IS THE CONSENT (founder, 2026-12-22: "The checkbox in the terms
// block IS the consent ... No redirect, no modal, no secondary friction
// after continue"). The consent sheet's third row
// (src/components/signin/ConsentSheet.tsx) is optional and unticked by
// default. Its tick rides with the agreement
// (src/components/signin/consentCookie.ts) and is recorded with it once the
// account exists: app_metadata.sigma_equities = { v, at, via } on the
// Supabase account, written by the server only (src/lib/consent.ts), as the
// consent itself is. No schema change, and nothing the browser can write.
// It is recorded because nobody can be sent to Robinhood from the sign-in
// sheet: the record is how the account remembers the tick. It stays until
// its version changes: leaving the row unticked at a later sign-in does not
// take it back (src/lib/consent.ts), and nothing in the app withdraws one
// yet.
//
// Whoever left the row unticked connects later from Settings → Robinhood
// equities → Connect (src/app/(app)/settings/RobinhoodEquitiesCard.tsx, POST
// /api/me/equities-link). That tap is the request itself, answered at once,
// so it records nothing: the card shows no authorization sentence, and no
// record may claim one was read there.
//
// WHAT HAPPENS AFTER THE TICK: nothing yet, and never anything in the way of
// signing in. No token exchange fires at Agree, in the background or from
// Connect: nothing in this app contacts Robinhood. Two facts shape what
// comes next (src/lib/equities/linkState.ts):
//   · Robinhood issues a token only after the member has signed in at
//     Robinhood and approved the connection there (OAuth 2.1 authorization
//     code with PKCE: authorize https://robinhood.com/oauth, token
//     https://api.robinhood.com/oauth2/token/). No server can do that part
//     for them. So the one visit to Robinhood belongs to the first use of
//     the equities feature, or to the settings card's Connect, never to the
//     sign-in sheet.
//   · This deployment has no Robinhood client (Robinhood's sign-in is
//     reported to complete only for clients it has approved; not tried from
//     here). So the link's state has one fixed answer today, failed /
//     UNAVAILABLE, and the settings card shows it: as a quiet status line
//     for an account that holds the authorization (nobody is waiting on
//     it), and as an error after a tap on Connect ("Labels describe the
//     action, never build status": the control reads Connect either way).
// Once a client is approved, the visit starts from linkState.ts's
// startEquitiesLink (the Connect route on a tap, and the first use of the
// equities feature, both for an account that is not frozen), never from
// equitiesLinkState, which only reads and runs on every settings render.
// The card reads Connected once a grant is stored.
// A stored Robinhood grant reads every Robinhood account the member holds and
// trades in their agentic account, so it gets its own table and its own
// encryption key (as the Grok and Claude keys have), on the founder's yes.
// The row's sentence promises stocks only. Robinhood's grant also allows
// options and crypto orders, so the order path must refuse those.
//
// Safe to import anywhere (client, server, a gate script): no imports.

/** The row's and the card's name. "Robinhood" alone means the chain here. */
export const EQUITIES_LINK_NAME = "Robinhood equities";

/** Supabase app_metadata key of the member's authorization to link
 *  (server-written, tamper-proof from the client). */
export const EQUITIES_META_KEY = "sigma_equities";

/** The version of the authorization's wording (the consent row's sentence).
 *  Bump it when that sentence changes what is authorized: records of an
 *  older version stop counting (the card falls back to Connect). A signed-in
 *  member is not asked again: they next see the row at their next sign-in,
 *  or on /consent if CONSENT_VERSION is bumped too. */
export const EQUITIES_AUTH_VERSION = "2026-12-22";

/** Where the authorization was given: the third row of the sign-in sheet,
 *  or of the one-time /consent page. The sentence is shown in both. */
export type EquitiesAuthVia = "signin" | "gate";

export interface EquitiesAuthorization {
  v: string;
  /** ISO time the member gave it. */
  at: string;
  via: EquitiesAuthVia;
}

/** The record for an authorization given now. */
export function equitiesAuthorization(via: EquitiesAuthVia, at: string): EquitiesAuthorization {
  return { v: EQUITIES_AUTH_VERSION, at, via };
}

/** True when the account holds an authorization of the CURRENT version.
 *  Pass the Supabase account's app_metadata. */
export function hasEquitiesAuthorization(appMetadata: unknown): boolean {
  if (!appMetadata || typeof appMetadata !== "object") return false;
  const rec = (appMetadata as Record<string, unknown>)[EQUITIES_META_KEY];
  return (
    !!rec &&
    typeof rec === "object" &&
    (rec as { v?: unknown }).v === EQUITIES_AUTH_VERSION &&
    typeof (rec as { at?: unknown }).at === "string"
  );
}

/** Why no link can be made. */
export type EquitiesLinkFailure = "UNAVAILABLE";

/** Where a member's link stands. The server decides it (linkState.ts); the
 *  card only draws it.
 *    none       the account holds no authorization
 *    failed     no link can be made, with the reason: the answer for an
 *               account that holds an authorization, and for a tap on
 *               Connect (today always UNAVAILABLE, a fixed answer: nothing
 *               is sent to Robinhood)
 *    connected  a Robinhood grant is stored */
export type EquitiesLinkState =
  | { status: "none" }
  | { status: "failed"; reason: EquitiesLinkFailure }
  | { status: "connected" };

/** The status the card shows for each reason. */
export const EQUITIES_LINK_FAILURE_TEXT: Record<EquitiesLinkFailure, string> = {
  UNAVAILABLE: "Robinhood equities linking isn\u2019t available on this deployment yet.",
};

/** The settings card's route. */
export const EQUITIES_LINK_URL = "/api/me/equities-link";

export type EquitiesLinkRouteError =
  | "NOT_FOUND"
  | "UNAUTHENTICATED"
  | "FORBIDDEN_ORIGIN"
  | "BAD_REQUEST"
  | "RATE_LIMITED"
  | "SERVER_ERROR";

/** What POST /api/me/equities-link answers: the link's state after the tap. */
export type EquitiesLinkResponse =
  | { ok: true; state: EquitiesLinkState }
  | { ok: false; error: EquitiesLinkRouteError; retryAfterSeconds?: number };

function isState(v: unknown): v is EquitiesLinkState {
  if (!v || typeof v !== "object") return false;
  const { status, reason } = v as { status?: unknown; reason?: unknown };
  if (status === "none" || status === "connected") return true;
  // An own key only: "toString" is `in` every object.
  return (
    status === "failed" &&
    typeof reason === "string" &&
    Object.prototype.hasOwnProperty.call(EQUITIES_LINK_FAILURE_TEXT, reason)
  );
}

/** The state in a route answer, or null when the answer is not a success
 *  this build understands (an error, or a shape from another build). */
export function stateFromResponse(body: unknown): EquitiesLinkState | null {
  if (!body || typeof body !== "object") return null;
  const { ok, state } = body as { ok?: unknown; state?: unknown };
  return ok === true && isState(state) ? state : null;
}
