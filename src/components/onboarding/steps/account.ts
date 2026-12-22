// Reads what the profile steps need off the Supabase account (the shape
// supabase.auth.getUser() returns). Pure functions, no imports with side
// effects, so the server page can call them and the dev preview can fake them.
import { cleanPlatformIds, PLATFORMS_META_KEY, type PlatformId } from "./presets";

/** How the account signed in. The Connect X card that showed it ("Google ·
 *  Signed in") left onboarding on 2026-12-21 (Connect X is on the tour's
 *  Connected Apps slide now); no step shows it today. */
export type SignInMethod = "email" | "google" | "apple" | "x";

/** user_metadata flag set once the Name step has saved a handle the person
 *  typed. Only decides whether the handle field starts filled in on a later
 *  visit: an account that never chose one gets an EMPTY field, so the
 *  machine-made handle is never accepted by a bare Continue. Not a gate. */
export const HANDLE_CHOSEN_META_KEY = "sigma_handle_chosen";

interface IdentityLike {
  provider?: string | null;
  last_sign_in_at?: string | null;
  identity_data?: Record<string, unknown> | null;
}

export interface AccountLike {
  app_metadata?: Record<string, unknown> | null;
  user_metadata?: Record<string, unknown> | null;
  identities?: ReadonlyArray<IdentityLike> | null;
}

function methodOf(provider: unknown): SignInMethod | null {
  switch (provider) {
    case "google":
      return "google";
    case "apple":
      return "apple";
    case "x":
    case "twitter":
      return "x";
    case "email":
      return "email";
    default:
      return null;
  }
}

function time(s: string | null | undefined): number {
  const t = s ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? t : 0;
}

/** The method of the most recent sign-in: the identity with the latest
 *  last_sign_in_at, else app_metadata.provider (the first one), else email. */
export function signInMethodOf(account: AccountLike | null | undefined): SignInMethod {
  const ids = [...(account?.identities ?? [])].sort(
    (a, b) => time(b.last_sign_in_at) - time(a.last_sign_in_at)
  );
  for (const id of ids) {
    const m = methodOf(id.provider);
    if (m) return m;
  }
  return methodOf(account?.app_metadata?.provider) ?? "email";
}

/** True when the account has an X identity (it signed in with X). */
export function hasXIdentity(account: AccountLike | null | undefined): boolean {
  return (account?.identities ?? []).some((id) => methodOf(id.provider) === "x");
}

/** The X profile picture from an X identity, at 400×400 rather than X's
 *  48px "_normal" cut, or null. https only. */
export function xPictureOf(account: AccountLike | null | undefined): string | null {
  for (const id of account?.identities ?? []) {
    if (methodOf(id.provider) !== "x") continue;
    const d = id.identity_data ?? {};
    for (const key of ["avatar_url", "picture", "profile_image_url"]) {
      const v = d[key];
      if (typeof v !== "string") continue;
      try {
        const u = new URL(v);
        if (u.protocol !== "https:") continue;
        if (u.hostname.endsWith("twimg.com")) {
          u.pathname = u.pathname.replace(/_normal(\.[a-z0-9]+)$/i, "_400x400$1");
        }
        return u.toString();
      } catch {
        /* not a URL: try the next key */
      }
    }
  }
  return null;
}

/** The venue picks saved on step 1, known ids only. */
export function platformsOf(account: AccountLike | null | undefined): PlatformId[] {
  return cleanPlatformIds(account?.user_metadata?.[PLATFORMS_META_KEY]);
}

export function handleChosenOf(account: AccountLike | null | undefined): boolean {
  return account?.user_metadata?.[HANDLE_CHOSEN_META_KEY] === true;
}
