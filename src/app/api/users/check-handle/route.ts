// GET /api/users/check-handle?q=<handle>   (or `?h=<handle>` — both work)
//
// Live availability check used by the signup form (and the in-app
// "rename my account" UI) to confirm a handle passes every gate
// before we let the user submit:
//
//   1. Format-valid (3–20 chars, [a-z0-9_])
//   2. Not on the static reserved list (root paths like "settings",
//      "admin", "api")
//   3. Not on the admin-managed BlacklistedHandle table — this is
//      where brand reservations like "apple", "sigma", "anthropic"
//      live, plus any handles the founder team wants to keep for
//      networking / future use
//   4. Not already taken by another user
//
// ── THIS ROUTE IS PUBLIC ─────────────────────────────────────────
// It is reachable with no session (the signup form calls it before an
// account exists), so EVERYTHING it returns is world-readable. In
// particular it must never echo `BlacklistedHandle.reason` — the
// founder's private note ("Partner brand — reserved for the Nike
// deal"). That is why the category comes from `inspectHandle()` as
// DATA (`problem.code`) and the copy comes from `problem.publicMessage`,
// a fixed string authored in src/lib/handle-validation.ts. The
// `adminReason` field on that result is deliberately never read here.
//
// The previous version classified by regex over the validator's prose
// ("/reserved/i", "/blacklist/i" …). The validator said "blocked", so
// every blacklist hit fell through to code "FORMAT" — and the signup
// form only sanitises the BLACKLISTED branch, so the private note was
// rendered raw to anonymous visitors. Do not reintroduce text matching.
//
// Response shape:
//   { available: true }                                          // OK to claim
//   { available: true, reason: "current" }                       // their own handle
//   { available: false, code: "FORMAT" | "RESERVED" |
//                              "BLACKLISTED" | "TAKEN",
//     reason: string  }                                          // public message
//
// The `code` field is the machine-readable category — the signup
// form switches on it to render tailored copy ("That handle is
// reserved" vs "That handle is already taken"). The `reason` field is
// preserved for older clients that render it raw; it is now always
// safe to render raw.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { inspectHandle } from "@/lib/handle-validation";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

// Unauthenticated + one lookup per keystroke-burst = the obvious
// scraping surface for "which handles are taken/reserved". This is a
// flood ceiling, NOT a tight quota, and the cap is deliberately far
// above any plausible human aggregate:
//
//   src/app/(auth)/signup/page.tsx does NOT check `res.ok` before
//   reading the body — it treats any response without `available:true`
//   as a negative verdict, which paints the field red AND disables the
//   Continue button (page.tsx:808). So a 429 that reaches a real
//   signup visitor is a dead control, and that file is outside this
//   change. Until signup maps a non-OK response to its existing
//   UNKNOWN state, the cap has to sit where no honest user can reach
//   it: one browser emits at most ~40 checks/min (300ms debounce,
//   only for candidates ≥3 chars), so 600/min per IP takes ~15
//   simultaneous fast typists behind one NAT to trip, while still
//   bounding a scripted walk of the dictionary to 36k tries/hour.
//   EditProfileModal already degrades correctly (it throws on !res.ok
//   and falls back to "unknown", which does not block Save).
const CHECK_LIMIT = { max: 600, windowMs: 60_000 };

export async function GET(req: Request) {
  const url = new URL(req.url);
  // Accept either `q` (legacy) or `h` (new) so we don't break in-flight
  // callers while migrating clients.
  const raw = (
    url.searchParams.get("q") ??
    url.searchParams.get("h") ??
    ""
  )
    .trim()
    .toLowerCase();
  const me = await getCurrentUser();

  // Bucket by user when we have one, else by client IP. `unknown` is the
  // shared fallback bucket for callers with no forwarded IP (local dev).
  const bucketKey = me
    ? `check-handle:user:${me.id}`
    : `check-handle:ip:${
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
      }`;
  const gate = await rateLimit(bucketKey, CHECK_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Empty / too-short input — useful early bail-out so the form's
  // typing-into-input ticks don't all hit the DB.
  if (raw.length < 3) {
    return NextResponse.json({
      available: false,
      code: "FORMAT" as const,
      reason: "Handle must be at least 3 characters.",
    });
  }
  if (raw.length > 20) {
    return NextResponse.json({
      available: false,
      code: "FORMAT" as const,
      reason: "Handle must be 20 characters or fewer.",
    });
  }

  // If it's the signed-in user's own handle, treat as available
  // (rename-with-no-change is a no-op).
  if (me && me.username === raw) {
    return NextResponse.json({ available: true, reason: "current" });
  }

  // Format + static reserved + DB-backed admin blacklist, as structured
  // data. `problem.adminReason` holds the founder's private note for the
  // blacklist case — this route is public, so it is never read here.
  const problem = await inspectHandle(raw);
  if (problem) {
    return NextResponse.json({
      available: false,
      code: problem.code,
      reason: problem.publicMessage,
    });
  }

  const taken = await prisma.user.findUnique({
    where: { username: raw },
    select: { id: true },
  });
  if (taken) {
    return NextResponse.json({
      available: false,
      code: "TAKEN" as const,
      reason: "That handle is already taken.",
    });
  }

  return NextResponse.json({ available: true });
}
