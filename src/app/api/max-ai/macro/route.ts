// GET /api/max-ai/macro — the macro and catalyst feed for the Max AI panel,
// as JSON. Public, read-only market context: it must never read cookies,
// headers or any auth data, and never take input from the request.
import { NextResponse } from "next/server";
import { MAX_AI_CHART_VIEW, MAX_AI_EMBED } from "@/features/max-ai/flags";
import { getMacroFeed } from "@/features/max-ai/macro/feed";
import { SIGMA_PERPS } from "@/features/perps/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Reachable only where a Max AI surface is: in development, or when one of
// the surface flags is on. With every flag off the route does not exist, so
// Sigma serves nothing new.
const ENABLED =
  process.env.NODE_ENV === "development" || MAX_AI_CHART_VIEW || MAX_AI_EMBED || SIGMA_PERPS;

export async function GET() {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // getMacroFeed does not throw; a failed source arrives as null + `errors`.
  // The feed caches upstream itself, so the response is not cached again.
  return NextResponse.json(await getMacroFeed(), { headers: { "cache-control": "no-store" } });
}
