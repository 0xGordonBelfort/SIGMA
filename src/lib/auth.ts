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
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";

export async function getCurrentUser() {
  const supabase = await createClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();
  if (!authUser) return null;

  // Lazily provision a Prisma User row for first-time logins
  const user = await prisma.user.upsert({
    where: { supabaseId: authUser.id },
    update: { email: authUser.email ?? "" },
    create: {
      supabaseId: authUser.id,
      email: authUser.email ?? `${authUser.id}@anon.sigma`,
      username: (authUser.email?.split("@")[0] ?? authUser.id.slice(0, 8))
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "")
        .slice(0, 20),
    },
  });
  // Frozen accounts are treated as signed-out everywhere. The Supabase
  // session is still valid (we don't have admin-level revoke wired here)
  // but the app's authorization layer blocks them at this gate.
  if ((user as any).frozenAt) return null;
  return user;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}
