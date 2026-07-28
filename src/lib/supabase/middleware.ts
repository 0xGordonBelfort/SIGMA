// Supabase session refresh — wired into the root middleware.ts
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function updateSession(request: NextRequest) {
  // Stamp the request URL pathname onto a forwarded header so server
  // components (notably the (app) layout's subscription gate) can read
  // the current path via `headers()`. Layouts in the App Router don't
  // get the pathname natively, and reading the URL inside an Edge
  // middleware is the cleanest place to stash it.
  request.headers.set("x-pathname", request.nextUrl.pathname);

  let supabaseResponse = NextResponse.next({ request });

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

  // Gate authenticated routes
  // /welcome moved OUT of the (app) route group so the post-signup takeover
  // screen stops rendering nested inside the full app shell (left nav, top
  // bar) it was designed to replace. It has no server-side auth of its own —
  // it relied entirely on the (app) layout gate — so it is listed here to
  // keep it behind auth.
  const protectedPaths = [
    "/feed",
    "/streams",
    "/profile",
    "/settings",
    "/welcome",
  ];
  const isProtected = protectedPaths.some((p) =>
    request.nextUrl.pathname.startsWith(p)
  );
  // /signup is deliberately NOT bounced for authed users: step 2 of
  // onboarding (handle claim, referral, avatar) runs after auth.signUp has
  // already created a session, so redirecting authed users away from
  // /signup would permanently skip it on any mid-flow reload.
  const isAuthRoute = request.nextUrl.pathname.startsWith("/login");
  // ?switch=1 means "I want to sign in as somebody else". Without this the
  // bounce below made account switching IMPOSSIBLE: an already-signed-in
  // user visiting /login was redirected to /feed before the form rendered,
  // so they stayed on the old account and it looked like the new sign-in
  // had landed on the wrong profile. The login page signs the stale session
  // out when it sees this flag.
  const wantsSwitch = request.nextUrl.searchParams.get("switch") === "1";

  if (isProtected && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }

  if (isAuthRoute && user && !wantsSwitch) {
    const url = request.nextUrl.clone();
    url.pathname = "/feed";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
