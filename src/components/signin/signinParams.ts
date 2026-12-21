// The sign-in screens' query parameters, read the same way on every page
// (/, /login, /signup, /signin, /consent) and carried through every hop:
//   ?next=  where to land after signing in, same-origin paths only
//           (safeInternalPath; /feed by default)
//   ?ref=   a referral code or @handle, as /signup?ref= links carry today
//   ?error= and ?reason=  a sign-in that /auth/callback could not finish
//   ?notice=email_change_confirmed  from an email-change link
// No personal data ever rides in these URLs: the email address stays in the
// page (and the tab's sessionStorage), never in a query string.
//
// Safe to import from server and client components alike.
import { safeInternalPath } from "@/app/onboarding/onboarding-state";
import { AGREEMENT_PARAM } from "@/lib/consent-shared";

export type SigninSearchParams = Record<string, string | string[] | undefined>;

export const DEFAULT_NEXT = "/feed";

/** Where to land after signing in. */
export function readNext(sp: SigninSearchParams): string {
  return safeInternalPath(sp.next, DEFAULT_NEXT);
}

// Referral codes are generated ids; @handles are lowercase letters, digits
// and underscores. Same 40-character cap as /auth/callback and bootstrap.
const REF_RE = /^@?[A-Za-z0-9_-]{1,40}$/;

/** The referral code, or null. A repeated key (an array) counts as none. */
export function readReferrer(sp: SigninSearchParams): string | null {
  const raw = sp.ref;
  if (typeof raw !== "string") return null;
  const v = raw.trim().slice(0, 40);
  return REF_RE.test(v) ? v : null;
}

/** Why /auth/callback could not finish a sign-in (it sets ?reason=). */
export type SigninFailure =
  | "cancelled"
  | "no_email"
  | "unverified"
  | "slow"
  | "browser"
  | "failed";

const FAILURE_COPY: Record<SigninFailure, string> = {
  cancelled: "Sign-in was cancelled.",
  no_email: "That account didn’t share an email address. Try another way to sign in.",
  unverified: "That account’s email address isn’t confirmed yet. Confirm it there, or continue with email.",
  slow: "That sign-in took too long. Please try again.",
  browser: "That sign-in was started in another browser. Please start again here.",
  failed: "Sign-in didn’t finish. Please try again.",
};

export interface FrontMessage {
  tone: "error" | "notice";
  text: string;
}

/** The line the front screen shows on arrival, if any. */
export function readFrontMessage(sp: SigninSearchParams): FrontMessage | null {
  if (typeof sp.error === "string" && sp.error) {
    const reason = typeof sp.reason === "string" ? sp.reason : "";
    const text =
      reason in FAILURE_COPY
        ? FAILURE_COPY[reason as SigninFailure]
        : FAILURE_COPY.failed;
    return { tone: "error", text };
  }
  if (sp.notice === "email_change_confirmed") {
    return {
      tone: "notice",
      text: "Email change confirmed. Sign in to continue. If your address hasn’t updated yet, confirm the link sent to your other address too.",
    };
  }
  return null;
}

/** "?next=…&ref=…", leaving out the defaults; "" when there is nothing. */
export function carryQuery(next: string, referrer: string | null): string {
  const q = new URLSearchParams();
  if (next !== DEFAULT_NEXT) q.set("next", next);
  if (referrer) q.set("ref", referrer);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** The front screen, keeping next and ref. */
export function frontHref(next: string, referrer: string | null): string {
  return `/${carryQuery(next, referrer)}`;
}

/** The email step, keeping next and ref. */
export function signinHref(next: string, referrer: string | null): string {
  return `/signin${carryQuery(next, referrer)}`;
}

/** Where Supabase returns OAuth sign-ins and email links, with the id of the
 *  agreement given for this sign-in, if any (consentCookie.ts). */
export function callbackUrl(
  origin: string,
  next: string,
  referrer: string | null,
  agreement: string | null = null
): string {
  const q = new URLSearchParams(carryQuery(next, referrer));
  if (agreement) q.set(AGREEMENT_PARAM, agreement);
  const s = q.toString();
  return `${origin}/auth/callback${s ? `?${s}` : ""}`;
}

/** Sign-in is a 6-digit code (founder, 2026-12-21: no magic links). An
 *  emailed link that still arrives and cannot sign the person in lands on the
 *  email step, which says so and sends a code. */
export const LINK_EXPIRED = "expired";

/** The email step, keeping next and ref, saying the link didn't work. */
export function linkFallbackHref(next: string, referrer: string | null): string {
  const q = new URLSearchParams(carryQuery(next, referrer));
  q.set("link", LINK_EXPIRED);
  return `/signin?${q.toString()}`;
}

/** The email step was reached from a link that didn't work. */
export function readLinkExpired(sp: SigninSearchParams): boolean {
  return sp.link === LINK_EXPIRED;
}

/** Marks the site root's forward of an emailed link to /auth/callback, so a
 *  failure there goes to the email step. Apple, Google and X carry no
 *  marker: X caps the OAuth state that holds their return address at 500
 *  characters (see AGREEMENT_PARAM). */
export const LINK_VIA = "link";

/** Supabase's error codes for an emailed link that can't sign anyone in:
 *  used or expired, or the sign-in it belonged to is gone. Apple, Google and
 *  X failures carry other codes (bad_oauth_state, access_denied, ...). */
const LINK_ERROR_CODES = new Set(["otp_expired", "flow_state_expired", "flow_state_not_found"]);

export function isLinkErrorCode(code: string | string[] | null | undefined): boolean {
  return typeof code === "string" && LINK_ERROR_CODES.has(code);
}
