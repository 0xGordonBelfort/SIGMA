// GET /api/marketing/hashtag/check?ticker=<ticker>[&tag=<hashtag>]
//
// The pre-signature availability check for pre-launch marketing (founder,
// 2026-10-17; docs/pre-launch-marketing-2026-10-17.md §3.5; audit high #2).
// The composer debounces it on the hashtag field, and launchPipeline.ts calls
// it before ANY signature whenever marketing is on — in every mode, with the
// ticker always and the tag for Open / Whitelist only — because the create
// mints the allocation into its vault, and an allocation whose campaign
// cannot register afterwards is farmed by nobody and burns (O11).
//
//   200 { available: true }
//   200 { available: false, code: "FORMAT" | "TAKEN" | "TICKER_TAKEN", reason }
//   400 { error: "MISSING_TICKER" }      429 RATE_LIMITED      503 CHECK_FAILED
//   503 { error: "NOT_MIGRATED" } — prisma/sql/2026-10-17-pre-launch-marketing.sql
//       is not applied, so no campaign could register after the mint
//
// NOT MIGRATED IS NOT "AVAILABLE" (review [13]/[17]). Until the founder
// applies the 2026-10-17 SQL, registration refuses NOT_MIGRATED after the
// mint — the columns a campaign row needs do not exist — while this check
// would have answered `available` from the tables that do. The create then
// minted an allocation nothing could register, and it burned. So the check
// probes the schema first and answers 503 NOT_MIGRATED; the pipeline maps
// that to MARKETING_NOT_READY (any other non-200 to HASHTAG_CHECK_FAILED)
// and stops BEFORE any signature.
//
// The pipeline maps TAKEN → HASHTAG_TAKEN, TICKER_TAKEN → TICKER_TAKEN and
// FORMAT → INVALID_HASHTAG, and reads ANYTHING else — a non-200, a 429, a 503,
// a body it does not recognise — as HASHTAG_CHECK_FAILED: "could not check"
// is never "free". So a database failure is a 503 here, never `available`.
//
// The hashtag is checked against both registries (GrindHashtag.tag, the X
// pull's — presale and collection tags live there too — and
// MarketingCampaign.hashtag), and the ticker against MarketingCampaign.ticker,
// whose unique index still bites at INSERT (§4). The registration after the
// signature is the authoritative second gate (the unique indexes win any
// race); this is the one that keeps the race from costing a mint.
//
// ── PUBLIC, LIKE /api/users/check-handle ─────────────────────────────
// No session needed (the composer checks while the creator types), so
// everything returned is world-readable: the reason NEVER names the launch or
// creator that holds a key, only that it is held. Flood-limited per user when
// signed in, else per IP, with check-handle's ceiling and reasoning — a
// debounced field emits at most a few dozen checks a minute, and a 429 reads
// as HASHTAG_CHECK_FAILED to the pipeline, so the cap sits where no honest
// creator reaches it while bounding a scripted walk of the registry.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { checkCampaignKeyAvailability, preLaunchSchemaReady } from "@/lib/marketing/campaigns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHECK_LIMIT = { max: 600, windowMs: 60_000 };

export async function GET(req: Request) {
  const url = new URL(req.url);
  const ticker = url.searchParams.get("ticker")?.trim() ?? "";
  const tag = url.searchParams.get("tag")?.trim() ?? "";

  const me = await getCurrentUser().catch(() => null);
  const bucketKey = me
    ? `marketing:hashtag-check:user:${me.id}`
    : `marketing:hashtag-check:ip:${req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"}`;
  const gate = await rateLimit(bucketKey, CHECK_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  if (!ticker) {
    return NextResponse.json(
      { error: "MISSING_TICKER", message: "Pass ?ticker= (and ?tag= for an Open or Whitelist campaign)." },
      { status: 400 }
    );
  }

  try {
    // Throws on an unreachable database (the strict probe) → the 503 below.
    if (!(await preLaunchSchemaReady())) {
      return NextResponse.json(
        {
          error: "NOT_MIGRATED",
          message: "Pre-launch marketing isn't set up on this deployment yet, so no campaign can be registered right now.",
        },
        { status: 503, headers: { "cache-control": "no-store" } }
      );
    }
    const verdict = await checkCampaignKeyAvailability({ ticker, tag: tag || null });
    return NextResponse.json(verdict, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[marketing/hashtag/check] lookup failed:", e instanceof Error ? e.message : e);
    return NextResponse.json(
      { error: "CHECK_FAILED", message: "Couldn't check availability right now — try again in a moment." },
      { status: 503 }
    );
  }
}
