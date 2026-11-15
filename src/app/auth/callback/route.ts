// Supabase OAuth/email callback — exchanges the code for a session cookie
import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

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

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // OAuth signups carry the `?ref=` affiliate code here (signup page's
      // OAuthButtons). Park it in the auth user's metadata — the same place
      // email signup stores it — so /api/me/bootstrap can attribute it on
      // the first profile setup, whichever page or tab finishes that step.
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
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  if (emailChange) {
    return emailChangeLanding(origin, searchParams, Boolean(code));
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback`);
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
