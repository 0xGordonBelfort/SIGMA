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

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback`);
}
