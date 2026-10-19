// The viewer's demo switch, read on the SERVER (route handlers and server
// components). See src/lib/demoMode.ts for the two layers.
//
// Per request, never module state: concurrent requests share module scope,
// so the value is read from this request's cookies and passed down as an
// explicit `demo` argument. React cache() dedupes the read within a request.
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { DEMO_MODE, DEMO_COOKIE } from "./demoMode";

export const getDemoMode = cache(async (): Promise<boolean> => {
  // The build ceiling first: a build without NEXT_PUBLIC_DEMO_MODE=1 never
  // shows demo content, whatever cookie the browser sends.
  if (!DEMO_MODE) return false;
  try {
    return (await cookies()).get(DEMO_COOKIE)?.value === "1";
  } catch {
    // Outside a request scope (build-time render, a cron): no viewer, no demo.
    return false;
  }
});
