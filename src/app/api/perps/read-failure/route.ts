// POST /api/perps/read-failure — a browser saying that one of the chart's
// reads of the venue failed there, and whether this app's server got it the
// data instead (features/perps/readReport.ts sends it; the founder,
// 2026-12-07: the chart's error state must log "the actual failure reason ...
// so we can see what's dying"). The reads go from the browser straight to the
// venue, so without this a failure on a machine nobody can look at leaves no
// trace anywhere.
//
// It writes ONE line to the server's log and answers 204. It stores nothing,
// reads no cookie and no auth data, and never answers with anything. The
// body is taken apart field by field (features/perps/readReportBody.ts);
// besides it, the line carries the browser's user-agent, cut short, and this
// build's commit. A report that is too large, not JSON, from another site or
// one too many from its address is dropped without a word.
import { NextResponse } from "next/server";
import { SIGMA_PERPS } from "@/features/perps/config";
import { cleanReadReport } from "@/features/perps/readReportBody";
import { rateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Reachable only where the Perps page is: in development, or with its flag on.
const ENABLED = process.env.NODE_ENV === "development" || SIGMA_PERPS;
/** A report is a few hundred bytes. */
const MAX_BYTES = 2_000;

const done = () => new NextResponse(null, { status: 204, headers: { "cache-control": "no-store" } });

export async function POST(request: Request) {
  if (!ENABLED) return new NextResponse(null, { status: 404 });
  // A browser says where a request comes from; one from another site is not
  // this page's report.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return done();
  // A page sends twelve at the most (readReport.ts).
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`perps:read-failure:${ip}`, { max: 60, windowMs: 60_000 });
  if (!gate.ok) return done();
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return done();
  }
  if (raw.length === 0 || raw.length > MAX_BYTES) return done();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return done();
  }
  const report = cleanReadReport(body);
  if (!report) return done();
  const agent = (request.headers.get("user-agent") ?? "").replace(/[^\x20-\x7E]+/g, " ").slice(0, 180);
  const build = (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || null;
  // One line, so it can be found: `vercel logs` | grep "perps read failure".
  console.warn(`[perps read failure] ${JSON.stringify({ ...report, agent, build })}`);
  return done();
}
