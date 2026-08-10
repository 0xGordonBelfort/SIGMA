import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    // Skip static assets, _next internals, and image optimization.
    // mp4/webm matter: the diamond tier clips are byte-range video fetches,
    // and routing them through the Supabase session round-trip added enough
    // latency that grid cards fell back to their placeholder glyph.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp4|webm|woff2?)$).*)",
  ],
};
