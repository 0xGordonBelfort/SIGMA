// Supabase session refresh — wired into the root middleware.ts
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { safeInternalPath } from "@/app/onboarding/onboarding-state";

export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  // Stamp the request URL pathname onto a forwarded header so server
  // components (notably the (app) layout's subscription gate) can read
  // the current path via `headers()`. Layouts in the App Router don't
  // get the pathname natively, and reading the URL inside an Edge
  // middleware is the cleanest place to stash it.
  // Query string included: the app's canonical deep links are query-driven
  // (/launchpad?tab=…, ?v2=…) and every auth-wall bounce rebuilt from this
  // header was silently stripping them. Both consumers handle it: the (app)
  // layout URL-encodes the whole value into ?next=, and safeInternalPath /
  // isOnboardingTarget split on "?" before comparing paths.
  request.headers.set("x-pathname", pathname + request.nextUrl.search);

  let supabaseResponse = NextResponse.next({ request });

  // ── API ROUTES SKIP THE AUTH ROUND-TRIP HERE ──
  // getUser() below is a network call to Supabase Auth, and its result is
  // only used for the page redirects further down — no /api path is in
  // protectedPaths or is an auth route. Every API handler resolves the user
  // itself (getCurrentUser → the server client's own getUser, which also
  // refreshes and re-writes the session cookies from inside the route
  // handler), so running it here too doubled the Auth round-trips on every
  // API call, polling routes included.
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return supabaseResponse;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(
          cookiesToSet: { name: string; value: string; options: CookieOptions }[]
        ) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh session if expired — required for server components
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Gate authenticated routes: a signed-out request for these never renders.
  //
  // THE (app) LAYOUT'S REDIRECT DOES NOT KEEP A PAGE'S DATA IN. Next renders
  // a layout and its page in parallel, so when the layout's getCurrentUser()
  // gate redirects to /login, the page has still run and its props ride in
  // the 307's body. And a client-side (RSC) navigation doesn't run the layout
  // at all: the page answers 200 with its full props. /launchpad leaked its
  // fair launches, thesis markets and communities directory to signed-out
  // requests that way (found 2026-11-24). So an (app) page that reads data
  // is closed to signed-out visitors only if it is listed here or checks
  // getCurrentUser() itself before returning (redirectSignedOut in
  // src/lib/auth.ts). The layout's redirect still decides where a full page
  // load lands, and rebuilds the deep link from the x-pathname header.
  //
  // /welcome is here for a different reason: it needs auth and lives OUTSIDE
  // the (app) group, so nothing else gates it. It moved out of (app) so the
  // post-signup takeover screen stops rendering nested inside the app shell
  // (left nav, top bar) it was designed to replace, and it has no
  // server-side auth of its own.
  const protectedPaths = [
    "/feed",
    "/streams",
    "/profile",
    "/settings",
    "/welcome",
    "/launchpad",
  ];
  // Segment-boundary match, not a raw prefix. `startsWith("/profile")` would
  // also swallow a future public /profiles-directory, and the reverse is the
  // real hazard: a short entry (say "/c") would silently put /clips and
  // /communities behind this redirect.
  const isProtected = protectedPaths.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
  // /signup is deliberately NOT bounced for authed users: step 2 of
  // onboarding (handle claim, referral, avatar) runs after auth.signUp has
  // already created a session, so redirecting authed users away from
  // /signup would permanently skip it on any mid-flow reload.
  const isAuthRoute = pathname === "/login" || pathname.startsWith("/login/");
  // ?switch=1 means "I want to sign in as somebody else". Without this the
  // bounce below made account switching IMPOSSIBLE: an already-signed-in
  // user visiting /login was redirected to /feed before the form rendered,
  // so they stayed on the old account and it looked like the new sign-in
  // had landed on the wrong profile. The login page signs the stale session
  // out when it sees this flag.
  const wantsSwitch = request.nextUrl.searchParams.get("switch") === "1";

  /* DEV-ONLY twin of the mock session in src/lib/auth.ts — see the long
     note there. The (app) layout's own gate is satisfied by that bypass, but
     THIS redirect runs first and is keyed on the Supabase cookie, so without
     a matching guard /feed, /streams, /profile and /settings still bounce to
     sign-in while /communities and /c/[mint] sail through. That split is
     worse than either answer on its own: the flow under review includes
     clicking a poster's name in chat, which lands on /profile.

     Same two guards, same reason. NODE_ENV is statically replaced in a
     production build, so this is dead code on beta — verified by grepping
     the compiled .next/server output for the opt-in name and finding
     nothing. */
  const devPreviewSession =
    process.env.NODE_ENV === "development" &&
    process.env.SIGMA_DEV_PREVIEW_SESSION === "1";

  if (isProtected && !user && !devPreviewSession) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    // Fresh query: the clone carried the protected URL's own params onto
    // /login; the deep link (path + query) belongs INSIDE ?next= instead.
    url.search = "";
    url.searchParams.set("next", pathname + request.nextUrl.search);
    return NextResponse.redirect(url);
  }

  if (isAuthRoute && user && !wantsSwitch) {
    // Honor the deep link a signed-in user arrived with: /login?next=/x
    // reaches here whenever the session already exists (a re-clicked
    // magic link, a shared login URL, back-button). The old bounce sent
    // them to a bare /feed — discarding the target the ?next= flow just
    // promised to restore (and, via clone(), leaving the dangling
    // ?next= ON /feed). safeInternalPath is the same guard the login
    // form itself runs, so this cannot become an open redirect.
    const next = safeInternalPath(
      request.nextUrl.searchParams.get("next"),
      "/feed"
    );
    return NextResponse.redirect(new URL(next, request.url));
  }

  return supabaseResponse;
}
