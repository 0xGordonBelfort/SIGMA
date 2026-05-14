// Idempotent bootstrap for Max AI's database identity.
//
// Anywhere in the system that needs to refer to Max — the chat
// mention detector posting a reply as him, the LiveKit bot worker
// looking up his User row before connecting, an admin tool linking
// to his audit log — calls `ensureMaxAIUser()` first. It upserts
// the singleton row by id and returns the resulting record.
// Idempotent: cheap to call, safe to call concurrently, no extra
// writes on the happy path (`upsert` with the same data is a single
// SQL round-trip that resolves to UPDATE-when-equal in postgres).
//
// Also called by `prisma/seed.ts` so `npx prisma db seed` provisions
// the row on a fresh DB, and by any runtime path that has a
// foreign-key dependency on User.id = "max-ai" before its first
// insert (chat message from Max, stream-host pseudo-row, etc.) — so
// the system self-heals even if the operator forgot to run the
// seed.

import type { PrismaClient, User } from "@prisma/client";
import {
  MAX_AI_USER_ID,
  MAX_AI_USERNAME,
  MAX_AI_DISPLAY_NAME,
  MAX_AI_EMAIL,
} from "@/lib/max/identity";

/** Upsert the singleton Max AI user row by id. Returns the
 *  resulting record (created or pre-existing). Safe to call on
 *  every request; cheap when the row already exists. */
export async function ensureMaxAIUser(prisma: PrismaClient): Promise<User> {
  return prisma.user.upsert({
    where: { id: MAX_AI_USER_ID },
    update: {
      // Re-apply the canonical fields on every call so a drifting
      // production DB heals itself the next time someone touches
      // the row — useful if an admin accidentally edited Max's
      // displayName / username via a CMS or db client. The
      // `isSystemAI` flag in particular MUST stay true.
      username: MAX_AI_USERNAME,
      displayName: MAX_AI_DISPLAY_NAME,
      isSystemAI: true,
      // Avatar is rendered via the orb (`<MaxAvatar />`) at the UI
      // layer based on `isSystemAI`, so the DB column stays null.
      avatarUrl: null,
    },
    create: {
      id: MAX_AI_USER_ID,
      username: MAX_AI_USERNAME,
      displayName: MAX_AI_DISPLAY_NAME,
      // Placeholder email — Max never authenticates via Supabase
      // (there's no auth.users row for him), but the `email`
      // column is required + unique so we satisfy the constraint
      // with a deterministic, recognizably-system address. The
      // `ai+` subaddress convention flags this as a system
      // identity to anyone inspecting the DB by hand.
      email: MAX_AI_EMAIL,
      isSystemAI: true,
      // Same UI-layer avatar story as the update branch.
      avatarUrl: null,
      // Don't seed isCreator / isAdmin — Max is neither. He's a
      // system co-host with his own identity class. Privacy
      // flags stay at defaults so he behaves like a "public"
      // account for follower-graph purposes.
    },
  });
}

/** Convenience: returns true iff a row with `MAX_AI_USER_ID` already
 *  exists. Used by health checks + admin tools that want to confirm
 *  Max is provisioned without running the upsert side-effect. */
export async function maxAIUserExists(
  prisma: PrismaClient
): Promise<boolean> {
  const row = await prisma.user.findUnique({
    where: { id: MAX_AI_USER_ID },
    select: { id: true },
  });
  return row !== null;
}
