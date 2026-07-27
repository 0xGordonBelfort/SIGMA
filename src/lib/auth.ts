// Helper that resolves the currently authenticated user as a Prisma User row.
// Returns null if not authenticated.
//
// SERVER-ONLY. This module imports `@/lib/supabase/server`, which uses
// `next/headers`. The `import "server-only"` directive at the top
// makes the build fail loud if any client component transitively
// pulls this in — much better than the silent runtime error Next
// throws if it sneaks through. If you need the current user in a
// client component, fetch `/api/me` over HTTP instead.
import "server-only";
import { cache } from "react";
import { Prisma } from "@prisma/client";
import { createClient } from "@/lib/supabase/server";
import { isReservedHandle } from "@/lib/reserved-handles";
import { prisma } from "@/lib/prisma";

// cache(): the (app) layout AND most pages call this during the same
// server render pass — without request-level memoization each call repeats
// the Supabase getUser network round-trip and the Prisma lookup. Outside an
// RSC render (route handlers, server actions) React invokes the function
// directly, so behavior there is unchanged.
export const getCurrentUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();
  if (!authUser) return null;

  // Lazily provision a Prisma User row for first-time logins. The previous
  // unconditional upsert was a WRITE on every authed request — steady-state
  // requests now do a single read, and we only write when the row is missing
  // or the stored email drifted from the Supabase email.
  const syncedEmail = authUser.email ?? "";
  let user = await prisma.user.findUnique({
    where: { supabaseId: authUser.id },
  });
  let created = false;
  if (!user) {
    // Base handle from the email local-part. Can be EMPTY after stripping
    // (e.g. "总裁@qq.com") — fall back to an id-derived handle.
    const rawBase =
      (authUser.email?.split("@")[0] ?? authUser.id.slice(0, 8))
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "")
        .slice(0, 20) || `user_${authUser.id.slice(0, 8)}`;
    // Auto-provisioning skipped the reserved-handle check that every OTHER
    // handle path enforces, so signing up as support@… / admin@… / sigma@…
    // silently claimed @support, @admin or @sigma — handles that read as
    // official and that the app reserves precisely to prevent impersonation.
    // Suffix them into an ordinary handle instead.
    const base = isReservedHandle(rawBase)
      ? `${rawBase}_${authUser.id.slice(0, 6)}`.slice(0, 30)
      : rawBase;
    // P2002 here has TWO distinct causes and they need opposite handling:
    //   • concurrent first-login race on THIS account (supabaseId unique) →
    //     adopt the row the winning request provisioned;
    //   • username taken by a DIFFERENT account (max@gmail vs max@yahoo) →
    //     retry with a suffixed handle. The old code treated every P2002 as
    //     the race, found no row for this supabaseId, and rethrew — bricking
    //     the login with a permanent 500 on every request.
    for (let attempt = 0; attempt < 4 && !user; attempt++) {
      const username =
        attempt === 0
          ? base
          : `${base.slice(0, 15)}_${Math.random().toString(36).slice(2, 6)}`;
      try {
        user = await prisma.user.create({
          data: {
            supabaseId: authUser.id,
            email: authUser.email ?? `${authUser.id}@anon.sigma`,
            username,
          },
        });
        created = true;
      } catch (err) {
        if (
          !(
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === "P2002"
          )
        ) {
          throw err;
        }
        const winner = await prisma.user.findUnique({
          where: { supabaseId: authUser.id },
        });
        if (winner) {
          user = winner;
          break;
        }
        if (attempt === 3) throw err;
      }
    }
    if (!user) return null; // unreachable, but keeps the types honest
  }
  // Email-sync — mirrors the old upsert's update branch (a fresh create is
  // skipped so a no-email signup keeps its @anon.sigma placeholder, exactly
  // as before). `syncedEmail &&` guards the no-email case: without it a
  // second no-email account blanks its placeholder and 500s on the email
  // unique constraint.
  if (!created && syncedEmail && user.email !== syncedEmail) {
    user = await prisma.user.update({
      where: { supabaseId: authUser.id },
      data: { email: syncedEmail },
    });
  }
  // Frozen accounts are treated as signed-out everywhere. The Supabase
  // session is still valid (we don't have admin-level revoke wired here)
  // but the app's authorization layer blocks them at this gate.
  if ((user as any).frozenAt) return null;
  return user;
});

/**
 * True when a VALID Supabase session exists but the app row is frozen.
 *
 * getCurrentUser() returns null for both "signed out" and "frozen", which
 * made the two indistinguishable — and that produced a lockout loop:
 * (app)/layout redirected the frozen user to /login, and the middleware
 * bounced them straight back to /feed because the Supabase session was still
 * valid. Callers use this to route frozen users somewhere terminal instead.
 */
export async function isFrozenSession(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    if (!authUser) return false;
    const row = await prisma.user.findUnique({
      where: { supabaseId: authUser.id },
      select: { frozenAt: true },
    });
    return Boolean(row?.frozenAt);
  } catch {
    return false;
  }
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}
