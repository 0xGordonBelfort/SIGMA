// The consent the sign-in sheet collects, carried until the account exists.
//
// Every Agree is ONE agreement with its own random id. The id is in three
// places: a short-lived cookie ("<version>.<id>"), this tab's mark
// (sessionStorage: one tab, gone with it) and the address a sign-in returns
// to (and in a second cookie when the sheet's third row was ticked: further
// down). Whoever finishes the sign-in records the agreement only when the ids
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
// The sheet's optional third row (Robinhood equities) rides with the
// agreement in a second cookie that holds the agreement's id, written only
// when the row was ticked. It is recorded with that agreement and no other,
// lives exactly as long as the first cookie, and is cleared with it. A tick
// that goes missing fails safe too: the consent is recorded without it, and
// the link is made later from Settings. While the link is switched off
// (src/lib/equities/linkSwitch.ts) there is no row and no second cookie: it is
// never set, read or cleared here.
//
// Browser-only (document.cookie, sessionStorage). Not httpOnly on purpose:
// the code step has to read it.
import {
  CONSENT_COOKIE,
  CONSENT_EQUITIES_COOKIE,
  agreementFrom,
  consentCookieValue,
} from "@/lib/consent-shared";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";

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

/** A cookie's value, decoded, or null. */
function cookieValue(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

/** The agreement the cookie holds (current version), or null. */
function cookieAgreement(): Agreement | null {
  return agreementFrom(cookieValue(CONSENT_COOKIE));
}

function writeCookie(agreement: Agreement): void {
  const value = consentCookieValue(agreement.id, agreement.binding);
  document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(value)}; Max-Age=${MAX_AGE_S}; Path=/; SameSite=Lax${secureFlag()}`;
}

/** The third row's tick for the agreement `id` (an id is hex: nothing to
 *  encode), or none (null). Written whenever the first cookie is, so the two
 *  expire together. */
function writeEquitiesTick(id: string | null): void {
  if (!equitiesLinkOn()) return;
  document.cookie = id
    ? `${CONSENT_EQUITIES_COOKIE}=${id}; Max-Age=${MAX_AGE_S}; Path=/; SameSite=Lax${secureFlag()}`
    : `${CONSENT_EQUITIES_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secureFlag()}`;
}

/** True when the third row was ticked for the agreement `id`. */
function equitiesTickedFor(id: string): boolean {
  return equitiesLinkOn() && cookieValue(CONSENT_EQUITIES_COOKIE) === id;
}

/** Both cookies: the tick never outlives its agreement. */
function clearConsentCookie(): void {
  document.cookie = `${CONSENT_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secureFlag()}`;
  writeEquitiesTick(null);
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
 *  tab's mark), to the current version, with the optional third row
 *  (Robinhood equities) as it stood: ticked sets the second cookie for this
 *  agreement, unticked clears whatever an earlier Agree left. Returns the
 *  agreement's id, for the address a sign-in comes back to. */
export function agreeInThisTab(options: { equities?: boolean } = {}): string {
  const id = randomToken();
  writeCookie({ id });
  writeEquitiesTick(options.equities === true ? id : null);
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
    // Read before the rewrite, then written again with it: the tick keeps
    // the same 30 minutes as the cookie it rides with.
    const equities = equitiesTickedFor(mark.id);
    writeCookie({ id: mark.id, binding });
    if (equities) writeEquitiesTick(mark.id);
    writeMark({ id: mark.id, binding, email: address });
  } else if (mark.email !== address) {
    clearConsentCookie();
    writeMark(null);
  }
}

/** The code step signs in `address`: this tab's agreement when it belongs to
 *  that address (with whether its third row, Robinhood equities, was
 *  ticked), or null. The agreement is used up either way (the cookies only
 *  when they are this tab's). Call it before anything sweeps this tab's
 *  `sigma:` keys. */
export function takeAgreementForEmail(address: string): { equities: boolean } | null {
  const mark = liveMark();
  const equities = mark !== null && equitiesTickedFor(mark.id);
  if (mark) clearConsentCookie();
  writeMark(null);
  return mark !== null && mark.email === address ? { equities } : null;
}
