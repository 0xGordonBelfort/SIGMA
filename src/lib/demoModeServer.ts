// The viewer's demo switch, read on the SERVER (route handlers and server
// components). See src/lib/demoMode.ts for the two layers.
//
// Per request, never module state: concurrent requests share module scope,
// so the value is read from this request's cookies and passed down as an
// explicit `demo` argument. React cache() dedupes the read within a request.
//
// EVERY SIGNED-IN VIEWER (founder 2026-10-24: the team "should see exactly
// what I see"). Was admin-only (2026-10-19). The header controls render for
// every signed-in viewer on a beta build, so the cookie they set is honoured
// for every signed-in viewer — a switch that reloaded into the same content
// would be a dead control. A SIGNED-OUT request never gets demo content,
// whatever cookie the browser carries.
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { getCurrentUser } from "./auth";
import { DEMO_MODE, DEMO_COOKIE } from "./demoMode";

export const getDemoMode = cache(async (): Promise<boolean> => {
  // The build ceiling first: a build without NEXT_PUBLIC_DEMO_MODE=1 never
  // shows demo content, whatever cookie the browser sends.
  if (!DEMO_MODE) return false;
  let cookieOn = false;
  try {
    cookieOn = (await cookies()).get(DEMO_COOKIE)?.value === "1";
  } catch {
    // Outside a request scope (build-time render, a cron): no viewer, no demo.
    return false;
  }
  // The viewer is read only when the cookie is set, so the common case (no
  // cookie) costs nothing beyond the cookie read.
  if (!cookieOn) return false;
  const me = await getCurrentUser().catch(() => null);
  return me != null;
});
