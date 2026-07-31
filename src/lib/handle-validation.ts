// Centralized async handle validation that combines:
//   1. Static format check
//   2. Static reserved list (src/lib/reserved-handles.ts)
//   3. DB-backed admin blacklist (BlacklistedHandle table)
//
// Use this from API routes that mutate or check handles.
//
// ── Public vs private text (READ THIS BEFORE CHANGING A MESSAGE) ──
// `BlacklistedHandle.reason` is FREE TEXT the founder types in the
// dashboard ("Partner brand — reserved for the Nike deal", "holding
// for acquisition"). It is an internal note, NOT user-facing copy.
// It must never reach an unauthenticated caller — GET
// /api/users/check-handle is public and unauthenticated, so anything
// that route echoes is world-readable and the whole blacklist plus
// every note becomes enumerable by an anonymous scraper.
//
// So this module separates the two explicitly:
//   · `publicMessage` — fixed, authored HERE, safe for anyone.
//   · `adminReason`   — the founder's note, server-side only. Only
//                       hand it to a surface that has already checked
//                       the caller is an admin (today: GET
//                       /api/admin/blacklist, which reads the table
//                       directly and is founder-gated).
// And the category is DATA (`code`), never a regex match on prose —
// classifying by regex over human text is what silently broke the
// BLACKLISTED branch and let the raw note render on signup.
import { prisma } from "@/lib/prisma";
import {
  describeHandleProblem,
  isReservedHandle,
  isValidHandleFormat,
} from "@/lib/reserved-handles";

/** Machine-readable category for a rejected handle. */
export type HandleProblemCode = "FORMAT" | "RESERVED" | "BLACKLISTED";

export interface HandleProblem {
  /** Category. Derived from WHICH gate rejected the handle, not from text. */
  code: HandleProblemCode;
  /**
   * Fixed message, authored in this file. Safe to return to any caller,
   * including anonymous ones. Never interpolates admin-authored text.
   */
  publicMessage: string;
  /**
   * The founder's private `BlacklistedHandle.reason` note, when the
   * handle was rejected by the DB blacklist and a note exists.
   * PRIVATE — only expose from an admin-authenticated surface.
   */
  adminReason: string | null;
}

/**
 * The single public-facing string for a handle blocked by the admin
 * blacklist. Deliberately identical no matter what the internal note
 * says — "reserved for the Nike deal" and "holding for acquisition"
 * are indistinguishable from outside.
 */
const BLOCKED_PUBLIC_MESSAGE = "That handle isn't available.";

/** Public copy for the static reserved list (that list ships in the app
 *  bundle, so its membership is already public — the message can say so). */
const RESERVED_PUBLIC_MESSAGE = "That handle is reserved.";

/**
 * Structured handle check: format → static reserved list → DB blacklist.
 * Returns `null` when the handle clears every gate (uniqueness is NOT
 * checked here — that is a separate DB lookup at the call site).
 *
 * Prefer this over `validateHandleFull` in new code: the caller gets the
 * category as data and chooses explicitly whether it is entitled to
 * `adminReason`.
 */
export async function inspectHandle(
  handle: string
): Promise<HandleProblem | null> {
  const normalized = handle.trim().toLowerCase();

  // 1. Format. `describeHandleProblem` owns this copy (length / charset);
  //    all of it is static, authored-in-repo text with nothing private in
  //    it, so it is safe to pass through verbatim.
  if (!isValidHandleFormat(normalized)) {
    return {
      code: "FORMAT",
      publicMessage:
        describeHandleProblem(normalized) ?? "That handle isn't valid.",
      adminReason: null,
    };
  }

  // 2. Static reserved list (app routes, brand names, system identities).
  if (isReservedHandle(normalized)) {
    return {
      code: "RESERVED",
      publicMessage: RESERVED_PUBLIC_MESSAGE,
      adminReason: null,
    };
  }

  // 3. Admin-managed blacklist. The note comes back so admin surfaces can
  //    use it, but it is NEVER folded into `publicMessage`.
  const blacklisted = await prisma.blacklistedHandle.findUnique({
    where: { handle: normalized },
    select: { reason: true },
  });
  if (blacklisted) {
    return {
      code: "BLACKLISTED",
      publicMessage: BLOCKED_PUBLIC_MESSAGE,
      adminReason: blacklisted.reason ?? null,
    };
  }

  return null;
}

/**
 * Returns a human-readable reason if not OK; null if OK.
 *
 * BACK-COMPAT WRAPPER — signature is unchanged (`Promise<string | null>`)
 * because PATCH /api/me, POST /api/me/bootstrap and src/lib/auth.ts all
 * consume it as a plain string. The string it returns is now always the
 * PUBLIC message: the founder's private blacklist note is no longer
 * interpolated into it (it used to be, and every caller forwarded that
 * note straight to the client). Callers that need the category or the
 * note should use `inspectHandle` instead.
 */
export async function validateHandleFull(
  handle: string
): Promise<string | null> {
  const problem = await inspectHandle(handle);
  return problem ? problem.publicMessage : null;
}
