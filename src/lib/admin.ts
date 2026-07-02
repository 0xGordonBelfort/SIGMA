// Admin gate. The founder is identified two ways:
// 1. user.isAdmin = true (set via DB)
// 2. user.email === FOUNDER_EMAIL env var (bootstrap)
//
// SECURITY: FOUNDER_EMAIL deliberately has NO hardcoded fallback — a baked-in
// default would hand super-admin to whoever controls that inbox on any
// deployment that forgot to set the env var. When unset, founder checks are
// simply false and admin access requires the DB isAdmin flag.
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const FOUNDER_EMAIL: string | null =
  process.env.FOUNDER_EMAIL?.toLowerCase().trim() || null;

export function isAdminUser(user: { isAdmin?: boolean; email?: string } | null) {
  if (!user) return false;
  if (user.isAdmin) return true;
  if (user.email && user.email.toLowerCase() === FOUNDER_EMAIL) return true;
  return false;
}

export async function requireAdmin() {
  const user = await getCurrentUser();
  if (!isAdminUser(user)) throw new Error("FORBIDDEN");
  return user!;
}

/**
 * Resolve the founder user (by FOUNDER_EMAIL). Returns null if the env var
 * is unset or no Sigma account exists for that email yet.
 */
export async function getFounderUser() {
  if (!FOUNDER_EMAIL) return null;
  return prisma.user.findUnique({
    where: { email: FOUNDER_EMAIL },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bio: true,
    },
  });
}
