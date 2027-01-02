// Single source of truth for Max AI's identity in the database.
//
// Every layer that has to refer to Max — the seed that creates the
// row, the chat mention detector that posts as him, the Max-bot
// worker that joins LiveKit rooms with his identity, the
// AuthorAvatar branch that renders the orb when it sees him —
// imports `MAX_AI_USER_ID` from here instead of hardcoding the
// string "max-ai" inline. One change here propagates everywhere.
//
// The ID itself is a fixed sentinel, not a cuid, because Max is a
// singleton row we look up by id; using a stable readable string
// makes Prisma queries + log lines + DB inspection drastically
// easier than chasing a generated id around the codebase.

/** Database `User.id` for the singleton Max AI account. */
export const MAX_AI_USER_ID = "max-ai";

/** Database `User.username` for Max AI. Chosen specifically because
 *  it doesn't collide with the human "max" handle — see the
 *  technical breakdown re: identity collisions. */
export const MAX_AI_USERNAME = "maxxai";

/** Display name surfaced in UI label strings (NOT what the
 *  `<MaxIdentityName />` component renders — that's styled
 *  separately with "AI" in green — this string is the
 *  accessibility / aria fallback / plain-text export). */
export const MAX_AI_DISPLAY_NAME = "Maxx AI";

/** His name as a voice should read it: two X's are for the eye. */
export const sayable = (text: string): string => text.replace(/\bmaxx\b/gi, "Max");

/** Placeholder email for the row. The User model's `email` column is
 *  required + unique, but Max AI never authenticates via Supabase
 *  auth (there's no corresponding auth.users row), so this address
 *  only needs to satisfy the uniqueness constraint. The `ai+` prefix
 *  signals "system identity" to anyone inspecting the DB. */
export const MAX_AI_EMAIL = "ai+max@sigma.system";

/** Type guard for any user-shaped object that has `isSystemAI`.
 *  Lets renderer code stay safe even when the caller passes a
 *  Prisma row or a hand-rolled DTO. */
export function isMaxAI(
  user: { id?: string | null; isSystemAI?: boolean | null } | null | undefined
): boolean {
  if (!user) return false;
  return user.isSystemAI === true || user.id === MAX_AI_USER_ID;
}
