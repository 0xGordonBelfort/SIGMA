// The viewer's demo switch, read on the SERVER (route handlers and server
// components). See src/lib/demoMode.ts for the two layers.
//
// Per request, never module state: concurrent requests share module scope,
// so the value is read from this request's cookies and passed down as an
// explicit `demo` argument. React cache() dedupes the read within a request.
//
// ADMIN-ONLY (founder 2026-10-19): testers flipping demo mid-session muddied
// their feedback, so only an admin can be in demo mode. The header controls
// render for admins only, and the cookie is honoured for admins only — a
// cookie left in a shared browser (an admin demos, then switches to a tester
// account) can never put a tester into demo content.
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { getCurrentUser } from "./auth";
import { isAdminUser } from "./admin";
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
  return isAdminUser(me);
});
