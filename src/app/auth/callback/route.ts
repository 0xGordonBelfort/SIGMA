// Supabase OAuth/email callback — exchanges the code for a session cookie
//
// Sign-ins started on the front screen with Apple, Google or X also bring the
// consent the sheet collected: a short-lived cookie (see
// src/components/signin/consentCookie.ts) that is recorded on the account
// here, server-side, once the account exists, then cleared, but only when its
// agreement id matches the ?ag= this sign-in came back with. A second cookie
// brings the sheet's optional third row the same way (only while that row's
// link is switched on: src/lib/equities/linkSwitch.ts). A sign-in that cannot
// finish goes back to the front screen with a reason, so it can say what
// happened.
//
// Email sign-in is a 6-digit code (founder, 2026-12-21), so an emailed link
// here is from an older email or the project's template. It brings no
// agreement (/consent asks after sign-in), and one that cannot finish goes to
// the email step, which says so and sends a code.
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import {
  AGREEMENT_PARAM,
  CONSENT_COOKIE,
  CONSENT_EQUITIES_COOKIE,
  agreementFrom,
} from "@/lib/consent-shared";
import { recordConsent } from "@/lib/consent";
import { equitiesLinkOn } from "@/lib/equities/linkSwitch";
import type { SigninFailure } from "@/components/signin/signinParams";
import { LINK_VIA, isLinkErrorCode, linkFallbackHref } from "@/components/signin/signinParams";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  // Only same-origin PATHS may be followed. `${origin}${next}` with an
  // attacker-supplied next of "//evil.com" or "/\\evil.com" resolves to a
  // FOREIGN origin, turning the post-login redirect into an open redirect
  // that carries the freshly-authenticated user off-site. Anything that
  // isn't a single-slash relative path falls back to /feed.
  const rawNext = searchParams.get("next");
  const next =
    rawNext &&
    rawNext.startsWith("/") &&
    !rawNext.startsWith("//") &&
    !rawNext.startsWith("/\\")
      ? rawNext
      : "/feed";

  const emailChange = searchParams.get("flow") === "email_change";

  let failure: SigninFailure = providerFailure(searchParams);
  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      failure = exchangeFailure(error.code);
    } else {
      // OAuth sign-ups carry the `?ref=` affiliate code here (the front
      // screen's Apple, Google and X, and the sign-in email's link). Park it
      // in the auth user's metadata — the same place an email-code sign-up
      // stores it — so /api/me/bootstrap can attribute it on the first
      // profile setup, whichever page or tab finishes that step.
      // Never overwrites a referrer already recorded at signup.
      const ref = searchParams.get("ref")?.trim().slice(0, 40);
      if (ref && data.user && !data.user.user_metadata?.referrer) {
        await supabase.auth
          .updateUser({ data: { referrer: ref } })
          .catch(() => null);
      }
      if (emailChange) {
        return NextResponse.redirect(`${origin}/settings?email_change=confirmed`);
      }
      await recordPendingConsent(data.user?.id, searchParams.get(AGREEMENT_PARAM));
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  if (emailChange) {
    return emailChangeLanding(origin, searchParams, Boolean(code));
  }

  const retryRef = searchParams.get("ref")?.trim().slice(0, 40) || null;

  // An emailed link (sign-in is a 6-digit code now: founder, 2026-12-21)
  // that couldn't sign the person in goes to the email step, which says so
  // and sends a code: one the site root forwarded (via=link), or one
  // Supabase refused with a link error. Apple, Google and X keep the front
  // screen's message below.
  if (searchParams.get("via") === LINK_VIA || isLinkErrorCode(searchParams.get("error_code"))) {
    return NextResponse.redirect(`${origin}${linkFallbackHref(next, retryRef)}`);
  }

  // Back to the front screen, keeping where the visitor was going and the
  // referral, with the reason it can put into words.
  const retry = new URLSearchParams({ error: "auth_callback", reason: failure });
  if (next !== "/feed") retry.set("next", next);
  if (retryRef) retry.set("ref", retryRef);
  return NextResponse.redirect(`${origin}/login?${retry.toString()}`);
}

/** Records the agreement given for THIS sign-in: the cookie's agreement id
 *  must equal the ?ag= the sign-in came back with
 *  (src/components/signin/consentCookie.ts). A cookie holding another
 *  sign-in's agreement is left alone for that sign-in; no match records
 *  nothing, and the one-time /consent page asks instead.
 *
 *  The sheet's optional third row (Robinhood equities) rides in a second
 *  cookie holding the same agreement id: recorded with this agreement when
 *  the ids are equal, and not at all otherwise. Switched off, that cookie is
 *  neither read nor touched. */
async function recordPendingConsent(userId: string | undefined, agreement: string | null) {
  const store = await cookies();
  const id = agreementFrom(store.get(CONSENT_COOKIE)?.value)?.id;
  if (!id || !agreement || id !== agreement) return;
  const linkOn = equitiesLinkOn();
  const equities = linkOn && store.get(CONSENT_EQUITIES_COOKIE)?.value === id;
  if (userId) {
    try {
      await recordConsent(userId, "signin", { equities });
    } catch (err) {
      console.error("[auth/callback] consent not recorded", err);
    }
  }
  store.delete(CONSENT_COOKIE);
  if (linkOn) store.delete(CONSENT_EQUITIES_COOKIE);
}

/** A provider or Supabase refusal, which arrives as ?error=&error_code=. */
function providerFailure(searchParams: URLSearchParams): SigninFailure {
  const error = searchParams.get("error");
  if (!error) return "failed";
  const code = searchParams.get("error_code");
  const description = searchParams.get("error_description") ?? "";
  if (code === "provider_email_needs_verification") return "unverified";
  // The provider itself said no (no error_code): the visitor cancelled.
  if (error === "access_denied" && !code) return "cancelled";
  if (/email/i.test(description) && !code?.startsWith("email_")) return "no_email";
  return "failed";
}

/** A code that could not be exchanged. */
function exchangeFailure(code: string | undefined): SigninFailure {
  if (code === "flow_state_expired") return "slow";
  if (
    code === "pkce_code_verifier_not_found" ||
    code === "flow_state_not_found" ||
    code === "bad_code_verifier"
  ) {
    return "browser";
  }
  return "failed";
}

// Email-change links (PATCH /api/me/email sets flow=email_change) are not
// sign-ins, and most of their legitimate arrivals carry no exchangeable code:
//  - with Supabase's "Secure email change", the FIRST of the two links lands
//    with only `?message=` (confirmation accepted, follow the other link);
//  - under PKCE, a link opened in another browser or mail app has no
//    code_verifier, so the exchange fails even though Supabase already
//    verified the token before redirecting here.
// None of those is a failure, so none of them goes to /login?error=auth_callback.
async function emailChangeLanding(
  origin: string,
  searchParams: URLSearchParams,
  hadCode: boolean
) {
  if (searchParams.get("error") || searchParams.get("error_code")) {
    return NextResponse.redirect(`${origin}/settings?email_change=error`);
  }
  if (!hadCode) {
    // `message` present (or the implicit-flow fragment the server can't see):
    // one link accepted, the other address still has to confirm.
    return NextResponse.redirect(`${origin}/settings?email_change=pending`);
  }
  // A code arrived, so Supabase verified the link; only the session hand-off
  // failed. Signed in here → settings; otherwise → login with a notice.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    return NextResponse.redirect(`${origin}/settings?email_change=confirmed`);
  }
  return NextResponse.redirect(`${origin}/login?notice=email_change_confirmed`);
}
