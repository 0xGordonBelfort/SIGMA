// POST /api/auth/signout — clears the active Supabase session cookie
// and returns 204. The client follows up with `window.location.href = "/"`
// so every server component re-renders against the cleared state.
//
// Why a Route Handler (not a Server Action)?
//   - The footer that triggers this lives in the persistent left
//     sidebar / mobile drawer, both rendered by client components.
//     A POST fetch is the path of least resistance; it doesn't
//     require a form-bound transition or revalidatePath wiring.
//   - Hard navigating to "/" after a successful POST is cheap and
//     guarantees no stale RSC payload survives the auth change.
//
// Errors are swallowed best-effort — even if Supabase fails, we want
// the client to redirect to the public landing page so the user can
// try again from the auth flow rather than be stuck in a half-state.

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    // Best-effort: surface 204 anyway so the client redirects.
  }
  return new NextResponse(null, { status: 204 });
}
