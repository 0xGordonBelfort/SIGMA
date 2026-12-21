// The consent the sign-in sheet collects, carried until the account exists.
//
// Every Agree is ONE agreement with its own random id. The id is in three
// places: a short-lived cookie ("<version>.<id>"), this tab's mark
// (sessionStorage: one tab, gone with it) and the address a sign-in returns
// to. Whoever finishes the sign-in records the agreement only when the ids
// match, so an agreement is recorded for the sign-in it was given for and for
// nobody else on this browser. Once a code has gone out, the agreement is
// also stamped with a binding token (cookie and mark alike), so a copy of the
// tab made before then (Duplicate tab copies sessionStorage) stops matching:
//   · OAuth (Apple, Google, X): /auth/callback, server-side, when the ?ag=
//     it was sent back with equals the cookie's id (sign-in emails carry a
//     code, not a link, since 2026-12-21: a stray link brings no id back, so
//     /consent asks instead);
//   · the 6-digit code: the code step, when this tab's mark holds the
//     cookie's id and the address the first code went to (another address
//     drops the agreement: somebody else, or a corrected typo).
// A sign-in that finishes without a matching agreement records nothing, and
// the one-time /consent page asks instead, so the account never holds a
// consent nobody gave. Every miss fails safe in that way.
//
// Browser-only (document.cookie, sessionStorage). Not httpOnly on purpose:
// the code step has to read it.
import { CONSENT_COOKIE, agreementFrom, consentCookieValue } from "@/lib/consent-shared";

/** 30 minutes: long enough to fetch an emailed code. */
const MAX_AGE_S = 1800;

/** This tab's mark: the agreement's id; once a code has gone out, the
 *  address it went to and the binding token. */
const MARK_KEY = "sigma:consent-agreed";

interface Agreement {
  id: string;
  binding?: string;
}

interface Mark extends Agreement {
  email?: string;
}

function secureFlag(): string {
  return typeof window !== "undefined" && window.location.protocol === "https:"
    ? "; Secure"
    : "";
}

/** 16 hex characters: unguessable enough for a 30-minute, one-browser
 *  match, and short, because the id rides in the OAuth return address. */
function randomToken(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The agreement the cookie holds (current version), or null. */
function cookieAgreement(): Agreement | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== CONSENT_COOKIE) continue;
    try {
      return agreementFrom(decodeURIComponent(part.slice(eq + 1).trim()));
    } catch {
      return null;
    }
  }
  return null;
}

function writeCookie(agreement: Agreement): void {
  const value = consentCookieValue(agreement.id, agreement.binding);
  document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(value)}; Max-Age=${MAX_AGE_S}; Path=/; SameSite=Lax${secureFlag()}`;
}

function clearConsentCookie(): void {
  document.cookie = `${CONSENT_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secureFlag()}`;
}

function readMark(): Mark | null {
  try {
    const raw = window.sessionStorage.getItem(MARK_KEY);
    if (!raw) return null;
    const m: unknown = JSON.parse(raw);
    if (!m || typeof m !== "object") return null;
    const { id, binding, email } = m as Record<string, unknown>;
    if (typeof id !== "string") return null;
    return {
      id,
      ...(typeof binding === "string" ? { binding } : {}),
      ...(typeof email === "string" ? { email } : {}),
    };
  } catch {
    return null;
  }
}

function writeMark(mark: Mark | null): void {
  try {
    if (mark) window.sessionStorage.setItem(MARK_KEY, JSON.stringify(mark));
    else window.sessionStorage.removeItem(MARK_KEY);
  } catch {
    // Storage blocked: the code step records nothing, /consent asks instead.
  }
}

/** This tab's agreement while the cookie still holds exactly it (same id,
 *  same binding, not yet expired), or null. */
function liveMark(): Mark | null {
  const mark = readMark();
  const held = cookieAgreement();
  if (!mark || !held || mark.id !== held.id) return null;
  return (mark.binding ?? null) === (held.binding ?? null) ? mark : null;
}

/** Agree was pressed in this tab: a new agreement (the cookie and this
 *  tab's mark), to the current version. Returns its id, for the address a
 *  sign-in comes back to. */
export function agreeInThisTab(): string {
  const id = randomToken();
  writeCookie({ id });
  writeMark({ id });
  return id;
}

/** A new sign-in starts in this tab: its earlier agreement (an unfinished
 *  sign-in's, this visitor's or somebody else's) does not carry over. Only
 *  the mark: the cookie may hold another tab's agreement, still in use. */
export function forgetTabAgreement(): void {
  writeMark(null);
}

/** A code is about to go to `address` (trimmed, lowercased): the agreement
 *  id its emailed link may carry, or null when this tab has no agreement
 *  for that address. Nothing is dropped yet: a send can still fail. */
export function agreementForSend(address: string): string | null {
  const mark = liveMark();
  if (!mark || (mark.email !== undefined && mark.email !== address)) return null;
  return mark.id;
}

/** A code went to `address` (the send went through). The first address
 *  takes the agreement, stamped with a binding token in the cookie and the
 *  mark; a code to any other address ends it (somebody else, or a corrected
 *  typo). */
export function bindAgreementToEmail(address: string): void {
  const mark = liveMark();
  if (!mark) return;
  if (mark.email === undefined) {
    const binding = randomToken();
    writeCookie({ id: mark.id, binding });
    writeMark({ id: mark.id, binding, email: address });
  } else if (mark.email !== address) {
    clearConsentCookie();
    writeMark(null);
  }
}

/** The code step signs in `address`: true when this tab's agreement belongs
 *  to it. The agreement is used up either way (the cookie only when it is
 *  this tab's). Call it before anything sweeps this tab's `sigma:` keys. */
export function takeAgreementForEmail(address: string): boolean {
  const mark = liveMark();
  if (mark) clearConsentCookie();
  writeMark(null);
  return mark !== null && mark.email === address;
}
