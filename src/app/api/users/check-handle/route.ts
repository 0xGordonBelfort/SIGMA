// GET /api/users/check-handle?q=<handle>   (or `?h=<handle>` — both work)
//
// Live availability check used by the signup form (and the in-app
// "rename my account" UI) to confirm a handle passes every gate
// before we let the user submit:
//
//   1. Format-valid (3–20 chars, [a-z0-9_], not starting with digit)
//   2. Not on the static reserved list (root paths like "settings",
//      "admin", "api")
//   3. Not on the admin-managed BlacklistedHandle table — this is
//      where brand reservations like "apple", "sigma", "anthropic"
//      live, plus any handles the founder team wants to keep for
//      networking / future use
//   4. Not already taken by another user
//
// Response shape:
//   { available: true }                                          // OK to claim
//   { available: true, reason: "current" }                       // their own handle
//   { available: false, code: "FORMAT" | "RESERVED" |
//                              "BLACKLISTED" | "TAKEN",
//     reason: string  }                                          // human message
//
// The `code` field is the machine-readable category — the signup
// form switches on it to render tailored copy ("That handle is
// reserved" vs "That handle is already taken"). The legacy `reason`
// field is preserved for older clients that just rendered it raw.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { validateHandleFull } from "@/lib/handle-validation";

type CheckCode = "FORMAT" | "RESERVED" | "BLACKLISTED" | "TAKEN";

/** Map a `validateHandleFull` message to a public code. The validator
 *  returns short human strings; we sort them into buckets so the
 *  signup form can render "That handle is reserved" vs "That handle
 *  isn't available" with confidence. */
function codeForProblem(msg: string): CheckCode {
  if (/reserved/i.test(msg)) return "RESERVED";
  if (/blacklist|unavailable|not available/i.test(msg)) return "BLACKLISTED";
  return "FORMAT";
}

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

  // Format + static reserved + DB-backed admin blacklist. The
  // blacklist table is what /admin uses to reserve brand names
  // (apple, sigma, anthropic, …) and any handles the founder
  // team wants to keep for networking or future use.
  const problem = await validateHandleFull(raw);
  if (problem) {
    return NextResponse.json({
      available: false,
      code: codeForProblem(problem),
      reason: problem,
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
