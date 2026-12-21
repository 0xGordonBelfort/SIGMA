// ─────────────────────────────────────────────────────────────────────
//  THE onboarding predicate — one file, one definition.
// ─────────────────────────────────────────────────────────────────────
//
// Every surface that asks "has this account finished onboarding?" asks
// HERE. Nothing else in the codebase is allowed to re-derive that answer,
// because two copies of a gate predicate is how you get a redirect loop:
// the layout says "not onboarded → /onboarding" while /onboarding says
// "onboarded → /feed", and if those two disagree even once the user
// ping-pongs forever. They cannot disagree if there is only one function.
//
// ── THERE IS NO `onboardedAt` COLUMN (yet) ───────────────────────────
// The User model has username / bio / avatarUrl / bannerUrl and no
// onboarding flag, and the database is frozen — we may not add one here.
// So the gate runs on a DERIVED signal: the four fields the founder named.
//
//   onboarded  ⇔  username, avatarUrl, bannerUrl and bio are ALL non-blank
//
// Why those four and nothing else:
//   · They are exactly the four choices the founder requires.
//   · Three of them (avatar, banner, bio) are NULL on every freshly
//     auto-provisioned row (src/lib/auth.ts writes only supabaseId,
//     email and username), so "row was auto-provisioned and never
//     finished" is detected without guessing.
//   · `username` is NOT NULL and always populated by auto-provisioning,
//     so on its own it proves nothing — it is included only so the
//     predicate reads as the founder stated it, and as a genuine guard
//     against a blank/whitespace handle.
//
// Deliberately NOT used: the "does this handle LOOK auto-generated?"
// fingerprint that POST /api/me/bootstrap runs (`looksAutoProvisioned`).
// That heuristic tries to re-derive what auth.ts minted, has already
// been proven wrong once (it missed auth.ts's suffix branches, so
// suffixed accounts were told ALREADY_BOOTSTRAPPED on their very first
// call and got silently stuck), and it is self-resettable. A gate built
// on it would strand people. Blank-vs-not-blank cannot drift.
//
// ── WHAT THE DERIVED SIGNAL COSTS ────────────────────────────────────
// It is not just a "new account" test — it is a "profile is incomplete"
// test. Every PRE-EXISTING account missing any of the four (very
// plausibly including the founder's own, which may well have no bio or
// no banner) is sent through /onboarding on its next page load. That is
// judged CORRECT: the founder's stated requirement is that everyone has
// these, the flow is short, and it is pre-filled with whatever the
// account already has — so an established user only fills the gaps.
// `SIGMA_ONBOARDING_GATE=off` exists purely as an ops lever if that
// judgement turns out to be wrong in production (see below).
//
// ── SWAPPING TO THE REAL COLUMN ──────────────────────────────────────
// When the ALTER TABLE in the handover lands (`onboardedAt TIMESTAMP(3)`),
// this becomes a ONE-LINE change, in this function, in this file:
//
//     return u.onboardedAt != null;
//
// `onboardedAt` is already declared on OnboardingUser below (optional, so
// it type-checks against today's Prisma User type too) precisely so that
// swap needs no other edit anywhere. Nothing else imports the field list.

/** The only shape the predicate needs. Structural, not Prisma-bound, so
 *  callers can pass a Prisma User row, an API payload, or a test stub. */
export interface OnboardingUser {
  username: string | null;
  bio: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  /** Reserved for the durable flag. No column backs this today, so it is
   *  always `undefined` — it exists so the swap above is a one-liner. */
  onboardedAt?: Date | null;
}

/** Where the gate sends people. Imported rather than typed as a literal
 *  at each call site so the route can move without a grep. */
export const ONBOARDING_PATH = "/onboarding";

export type OnboardingField = "handle" | "avatar" | "banner" | "bio";

/** Human labels for the "still needed" hint. Not validation copy. */
export const ONBOARDING_FIELD_LABELS: Record<OnboardingField, string> = {
  handle: "@handle",
  avatar: "profile picture",
  banner: "banner",
  bio: "bio",
};

function filled(v: string | null | undefined): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

/** Which of the four are still missing. Drives the onboarding screen's
 *  "you still need …" line so a disabled Continue is never unexplained. */
export function missingOnboardingFields(u: OnboardingUser): OnboardingField[] {
  const missing: OnboardingField[] = [];
  if (!filled(u.username)) missing.push("handle");
  if (!filled(u.avatarUrl)) missing.push("avatar");
  if (!filled(u.bannerUrl)) missing.push("banner");
  if (!filled(u.bio)) missing.push("bio");
  return missing;
}

/** Supabase app_metadata key for the durable "finished onboarding" flag,
 *  written by the server when the profile steps end (finished or skipped). */
export const ONBOARDED_META_KEY = "sigma_onboarded";

/** The flag's time, or null. Pass the Supabase account's app_metadata. */
export function onboardedAtFromMeta(appMetadata: unknown): Date | null {
  if (!appMetadata || typeof appMetadata !== "object") return null;
  const v = (appMetadata as Record<string, unknown>)[ONBOARDED_META_KEY];
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** THE predicate. Founder, 2026-12-20: "Handle required, rest optional": an
 *  account is onboarded once it has finished or skipped the profile steps
 *  (the flag; the handle step itself cannot be skipped). Accounts from before
 *  the flag count as onboarded when they hold all four fields, as before. */
export function isOnboarded(u: OnboardingUser): boolean {
  if (u.onboardedAt) return true;
  return missingOnboardingFields(u).length === 0;
}

/**
 * Ops kill switch for the gate itself — NOT a per-user exemption.
 *
 * Enforced by default; set `SIGMA_ONBOARDING_GATE=off` in the environment
 * to stand the redirect down without a deploy. This exists for one
 * reason: a mandatory server-side redirect in the (app) layout is the
 * single highest-blast-radius thing in this change — if the derived
 * signal is wrong, or S3 uploads are broken so nobody can satisfy it,
 * EVERY user is stuck. A one-variable lever beats a hotfix release.
 *
 * Server-only on purpose: no NEXT_PUBLIC_ prefix, so it is never inlined
 * into the client bundle and can never be flipped from a browser. Read it
 * only from server components / route handlers — on the client
 * `process.env.SIGMA_ONBOARDING_GATE` is `undefined`, which reads as "on".
 */
export function isOnboardingGateEnforced(): boolean {
  return (process.env.SIGMA_ONBOARDING_GATE ?? "on").trim().toLowerCase() !== "off";
}

// ─────────────────────────────────────────────────────────────────────
//  safeInternalPath — the shared redirect-destination guard.
// ─────────────────────────────────────────────────────────────────────
//
// Both the (app) layout and /onboarding funnel their destination through
// this one function, so every rule lives here and nowhere else. Callers
// hand it raw, attacker-shaped input (a URL query value, a header), which
// is exactly why the parameter is `unknown`: the TYPE cannot be the
// guard. `searchParams.next` is declared `string` by convention all over
// Next codebases, but Next hands back a `string[]` the moment a key
// repeats (`?next=/a&next=/b`), and a `.startsWith` on an array is a 500
// — on the ONLY exit from a mandatory gate, which is an account brick.
// So the first thing this does is a runtime typeof check, and the
// signature refuses to promise otherwise.

/** C0 controls (0x00–0x1F) + DEL. NOT the plain space: Next decodes
 *  `%20` into a real space, so a legitimate path can contain one. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Percent-decode once, or `null` if the input is malformed (`/%zz`).
 *  Used only to re-run the checks against what a downstream layer that
 *  DOES decode would see; the value we return is always the raw one. */
function decodeOnce(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** Does this path land back on /onboarding? Compares the PATHNAME only —
 *  `/onboarding?x=1` and `/onboarding#x` are the same page as
 *  `/onboarding`, and sending an onboarded user to any of them is an
 *  infinite redirect, not a destination. Case-folded because a
 *  case-variant is at best a 404 dead end. `/onboardingish` is a
 *  different route and stays allowed. */
function isOnboardingTarget(path: string): boolean {
  const pathname = path
    .split(/[?#]/, 1)[0]
    .toLowerCase()
    .replace(/\/+$/, "");
  return pathname === ONBOARDING_PATH || pathname.startsWith(`${ONBOARDING_PATH}/`);
}

/**
 * Sanitize a `?next=` / x-pathname destination before we bounce through
 * it: a same-origin absolute path, or the caller's fallback.
 *
 * `fallback` is trusted and must be a hard-coded literal ("/feed") — it
 * is returned unchecked, so never pass user input as the fallback.
 *
 * What gets rejected, and why each one matters:
 *   · non-strings — `?next=/a&next=/b` arrives as `["/a","/b"]`.
 *   · anything not starting with "/" — `https://evil.com`, `javascript:`.
 *   · "//host" — protocol-relative, i.e. a fully external URL.
 *   · backslashes — some browsers normalize "\" to "/", so "/\evil.com"
 *     re-reads as protocol-relative.
 *   · C0 controls — the URL spec STRIPS tab/CR/LF before parsing, so
 *     "/\t/evil.com" would sail past the "//" check and then be read by
 *     the browser as "//evil.com". Also kills header injection via CRLF.
 *   · percent-encoded forms of the above, so a layer that decodes before
 *     we do cannot hand the browser something we never approved.
 *   · /onboarding itself — the self-redirect loop.
 */
export function safeInternalPath(value: unknown, fallback: string): string {
  // The array case. Not "unlikely input" — it is one duplicated query key.
  if (typeof value !== "string") return fallback;
  if (value.length === 0) return fallback;

  if (CONTROL_CHARS.test(value)) return fallback;
  if (!value.startsWith("/")) return fallback;
  if (value.startsWith("//")) return fallback;
  if (value.includes("\\")) return fallback;
  if (isOnboardingTarget(value)) return fallback;

  // Re-run the origin-escaping checks on the decoded form. Malformed
  // encoding is rejected outright rather than guessed at.
  const decoded = decodeOnce(value);
  if (decoded === null) return fallback;
  if (CONTROL_CHARS.test(decoded)) return fallback;
  if (decoded.startsWith("//")) return fallback;
  if (decoded.includes("\\")) return fallback;
  if (isOnboardingTarget(decoded)) return fallback;

  return value;
}
