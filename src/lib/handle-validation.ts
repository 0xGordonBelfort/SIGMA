// Centralized async handle validation that combines:
//   1. Static format check
//   2. Static reserved list (src/lib/reserved-handles.ts)
//   3. DB-backed admin blacklist (BlacklistedHandle table)
//
// Use this from API routes that mutate or check handles.
import { prisma } from "@/lib/prisma";
import { describeHandleProblem } from "@/lib/reserved-handles";

/** Returns a human-readable reason if not OK; null if OK. */
export async function validateHandleFull(
  handle: string
): Promise<string | null> {
  const staticProblem = describeHandleProblem(handle);
  if (staticProblem) return staticProblem;

  const normalized = handle.trim().toLowerCase();
  const blacklisted = await prisma.blacklistedHandle.findUnique({
    where: { handle: normalized },
    select: { reason: true },
  });
  if (blacklisted) {
    return blacklisted.reason
      ? `That handle is blocked: ${blacklisted.reason}`
      : "That handle is blocked.";
  }
  return null;
}
