// The consent record's shape and version, safe to import anywhere (client,
// server, middleware): no server-only imports.
//
// Founder, 2026-12-20: record the agreement on the account (no database
// change) and ask every account once, existing ones included. The consent
// authorizes the trading agent and the terms. Privy's confirmation windows are
// gone since 2026-12-29 ("There should never be a wallet transaction approval
// needed"): a trade is signed when its slide or button is pressed, and nothing
// else signs. The sheet's optional third row (Robinhood equities, 2026-12-22) is
// its own record beside this one: src/lib/equities/robinhoodLink.ts.

/** Bump to ask everyone again (new terms, perps mainnet, server signers…). */
export const CONSENT_VERSION = "2026-12-20";

/** Short-lived cookie that carries one sign-in's agreement until it is
 *  recorded (src/components/signin/consentCookie.ts). Value:
 *  "<version>.<agreement id>", plus ".<binding>" once a code has gone out. */
export const CONSENT_COOKIE = "sigma_consent";

/** A second short-lived cookie, set only when the sheet's optional third row
 *  (Robinhood equities, src/lib/equities/robinhoodLink.ts) was ticked. Its
 *  value is the id of the agreement the tick was given with, so the tick is
 *  recorded with that agreement and no other. It is its own cookie because
 *  the first one's format is closed (agreementFrom refuses a fourth part) and
 *  nothing may be added to the return address (AGREEMENT_PARAM). */
export const CONSENT_EQUITIES_COOKIE = "sigma_consent_equities";

/** The query parameter a sign-in comes back to /auth/callback with: the id of
 *  the agreement given for that sign-in. Kept short on purpose: Supabase
 *  packs the whole return address into the OAuth `state`, and X caps that at
 *  500 characters. */
export const AGREEMENT_PARAM = "ag";

const TOKEN = /^[A-Za-z0-9]{8,64}$/;

/** The cookie value for an agreement to the current version. */
export function consentCookieValue(agreementId: string, binding?: string): string {
  return binding
    ? `${CONSENT_VERSION}.${agreementId}.${binding}`
    : `${CONSENT_VERSION}.${agreementId}`;
}

/** The agreement in a consent cookie value (its id, and its binding once a
 *  code has gone out), or null when it is missing, malformed or for another
 *  version. */
export function agreementFrom(
  value: string | null | undefined
): { id: string; binding?: string } | null {
  if (!value) return null;
  const [version, id, binding, ...rest] = value.split(".");
  if (version !== CONSENT_VERSION || rest.length > 0 || !id || !TOKEN.test(id)) return null;
  if (binding !== undefined && !TOKEN.test(binding)) return null;
  return binding === undefined ? { id } : { id, binding };
}

/** Supabase app_metadata key (server-written, tamper-proof from the client). */
export const CONSENT_META_KEY = "sigma_consent";

export interface ConsentRecord {
  v: string;
  /** ISO time the account agreed. */
  at: string;
  /** Where it was given: the sign-in sheet, or the one-time gate for accounts
   *  that predate it. */
  via: "signin" | "gate";
}

/** True when the account has agreed to the CURRENT version. */
export function hasCurrentConsent(appMetadata: unknown): boolean {
  if (!appMetadata || typeof appMetadata !== "object") return false;
  const rec = (appMetadata as Record<string, unknown>)[CONSENT_META_KEY];
  return (
    !!rec &&
    typeof rec === "object" &&
    (rec as { v?: unknown }).v === CONSENT_VERSION
  );
}
