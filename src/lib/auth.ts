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
    try {
      user = await prisma.user.create({
        data: {
          supabaseId: authUser.id,
          email: authUser.email ?? `${authUser.id}@anon.sigma`,
          username: (authUser.email?.split("@")[0] ?? authUser.id.slice(0, 8))
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, "")
            .slice(0, 20),
        },
      });
      created = true;
    } catch (err) {
      // Two concurrent first-login requests can race the create. The old
      // atomic upsert absorbed that — fall back to the row the winner
      // provisioned and let the email-sync below reconcile it.
      if (
        !(
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === "P2002"
        )
      ) {
        throw err;
      }
      user = await prisma.user.findUnique({
        where: { supabaseId: authUser.id },
      });
      if (!user) throw err;
    }
  }
  // Email-sync — mirrors the old upsert's update branch (a fresh create is
  // skipped so a no-email signup keeps its @anon.sigma placeholder, exactly
  // as before).
  if (!created && user.email !== syncedEmail) {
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

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}
