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
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { createClient } from "@/lib/supabase/server";
import { describeHandleProblem } from "@/lib/reserved-handles";
import { validateHandleFull } from "@/lib/handle-validation";
import { prisma } from "@/lib/prisma";

// Mirrors HANDLE_REGEX (/^[a-z0-9_]{3,20}$/) in @/lib/reserved-handles.
// Auto-provisioning used to allow 30, minting handles that no other path
// could even validate — check-handle answers a 21-char query with
// "Handle must be 20 characters or fewer."
const HANDLE_MAX = 20;

function randomToken() {
  return Math.random().toString(36).slice(2, 6);
}

/** Neutral by construction: format-valid, in no brand/official namespace. */
function lastResortHandle() {
  return `u_${Date.now().toString(36)}${randomToken()}`.slice(0, HANDLE_MAX);
}

/**
 * The handle gate for auto-provisioning — the SAME gate the signup form and
 * /api/users/check-handle run: static format + static reserved list + the
 * DB-backed BlacklistedHandle table.
 *
 * Provisioning previously called `isReservedHandle` alone, which is a pure
 * in-memory Set/regex and NEVER reads BlacklistedHandle. So the founder could
 * blacklist "nike" in the dashboard and a scammer signing up as nike@… was
 * still handed @nike on first request — brand squats are exactly what that
 * table exists to stop.
 *
 * getCurrentUser() runs on essentially every authenticated request, so this
 * MUST NOT throw. If the blacklist lookup fails (P2021 missing table, a
 * connection blip) we degrade to the static-only check — losing the admin
 * blacklist for one provisioning attempt is a far smaller failure than a 500
 * on every authenticated request. Note `validateHandleFull` runs the static
 * check FIRST and returns before touching the DB, so re-running
 * `describeHandleProblem` in the catch is both correct and free.
 */
async function handleProblem(candidate: string): Promise<string | null> {
  try {
    return await validateHandleFull(candidate);
  } catch {
    return describeHandleProblem(candidate);
  }
}

// cache(): the (app) layout AND most pages call this during the same
// server render pass — without request-level memoization each call repeats
// the Supabase getUser network round-trip and the Prisma lookup. Outside an
// RSC render (route handlers, server actions) React invokes the function
// directly, so behavior there is unchanged.
/** DEV-ONLY mock session for /preview work (founder 2026-10-16: "locally the
 *  auth check should pass so we can refine the full flow without pushing to
 *  beta every time").
 *
 *  ⚠️ TWO GUARDS, AND THE FIRST ONE IS THE LOAD-BEARING ONE.
 *
 *  This is an AUTH BYPASS. It must be impossible to reach in production, and
 *  it must not depend on /preview being dev-only — because /preview is NOT
 *  dev-only: its NODE_ENV gate was deliberately removed (2026-10-09, see the
 *  header of src/app/preview/page.tsx) so testers could reach the
 *  marketplace on beta, and the beta URL is public. A route-scoped bypass
 *  would therefore be a public auth bypass the moment it deployed.
 *
 *  So the gate is on NODE_ENV instead. Next statically replaces
 *  process.env.NODE_ENV with "production" in a production build, which makes
 *  this constant `false` at compile time and the branch below dead code — no
 *  request, no route and no query string can reach it on beta.
 *
 *  The second guard is an explicit opt-in so it stays off even in dev unless
 *  asked for, and it lives in .env.development.local, which is gitignored.
 *
 *  It resolves a REAL User row rather than fabricating one, so every
 *  downstream consumer gets the shape it expects. It never consults Supabase,
 *  which is the point: the local dev server points at
 *  https://supabase-placeholder.invalid, so there is no auth backend to
 *  satisfy and every password fails there regardless of what is typed. */
const DEV_PREVIEW_SESSION =
  process.env.NODE_ENV === "development" &&
  process.env.SIGMA_DEV_PREVIEW_SESSION === "1";

/** Which account the dev preview signs in as. Defaults to the founder
 *  account; override with SIGMA_DEV_PREVIEW_USER to review as someone else
 *  (e.g. a non-creator, to see what a plain viewer gets). */
const DEV_PREVIEW_HANDLE = process.env.SIGMA_DEV_PREVIEW_USER || "max";

export const getCurrentUser = cache(async () => {
  if (DEV_PREVIEW_SESSION) {
    // ⚠️ BY HANDLE, NOT "the oldest row". The first cut ordered by createdAt
    // and resolved @maxgainsai — an abandoned first signup on an iCloud
    // address, auto-provisioned from its email local-part by the lazy
    // branch further down this function, and created 31 MINUTES before the
    // real @max. It had no avatar, banner, bio, wallet or posts, so the
    // preview was being reviewed as a blank account. A positional heuristic
    // picking an identity was the bug; naming it is the fix.
    const devUser = await prisma.user.findUnique({
      where: { username: DEV_PREVIEW_HANDLE },
    });
    // Unknown handle or an empty local DB → fall through to the real path
    // rather than inventing a user, so the failure stays honest.
    if (devUser) return devUser;
  }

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
    // A NEUTRAL, id-derived handle — the landing spot for any base the gate
    // rejects. Suffixing a rejected base does NOT launder it: `admin_a1b2c3`
    // still matches the /^admin[_-]?/ pattern (check-handle answers RESERVED
    // for it), and `nike_a1b2c3` is still a Nike squat. So we leave that
    // namespace entirely rather than trying to salvage it.
    const neutralBase = `user_${
      authUser.id.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10) ||
      randomToken()
    }`;
    // Base handle from the email local-part. Can be EMPTY after stripping
    // (e.g. "总裁@qq.com") — fall back to the id-derived handle.
    const rawBase =
      (authUser.email?.split("@")[0] ?? authUser.id.slice(0, 8))
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "")
        .slice(0, HANDLE_MAX) || neutralBase;
    // Run the FULL gate (format + reserved list + admin blacklist), the same
    // one every other handle path enforces. Decided once, up front, so that
    // the collision retries below stay inside whichever namespace we chose.
    let base = rawBase;
    if (await handleProblem(base)) {
      base = neutralBase;
      // Re-validated, not assumed: an admin could in principle have
      // blacklisted this exact string.
      if (await handleProblem(base)) base = lastResortHandle();
    }
    // P2002 here has TWO distinct causes and they need opposite handling:
    //   • concurrent first-login race on THIS account (supabaseId unique) →
    //     adopt the row the winning request provisioned;
    //   • username taken by a DIFFERENT account (max@gmail vs max@yahoo) →
    //     retry with a suffixed handle. The old code treated every P2002 as
    //     the race, found no row for this supabaseId, and rethrew — bricking
    //     the login with a permanent 500 on every request.
    for (let attempt = 0; attempt < 4 && !user; attempt++) {
      // 15 + "_" + 4 = 20 = HANDLE_MAX, so a retry can never overflow either.
      let username =
        attempt === 0 ? base : `${base.slice(0, 15)}_${randomToken()}`;
      // Re-validate every RETRY: `base` passing does not make `base_x9k2`
      // acceptable — it is a different string and could be blacklisted on its
      // own. (attempt 0 is `base`, already gated above.)
      if (attempt > 0 && (await handleProblem(username))) {
        username = `${neutralBase.slice(0, 15)}_${randomToken()}`;
        if (await handleProblem(username)) username = lastResortHandle();
      }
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

/**
 * Send a viewer getCurrentUser() reported as null where the (app) layout
 * sends them: /frozen for a frozen account, else /login with the deep link
 * in ?next=. For a PAGE that reads data to call itself.
 *
 * The layout's own redirect doesn't protect a page's data: the layout and
 * the page render in parallel, so the page's props still ride in the 307's
 * body, and a client-side navigation doesn't run the layout at all (see the
 * protectedPaths note in src/lib/supabase/middleware.ts).
 *
 * Frozen comes first because a frozen account keeps a valid Supabase
 * session, so /login would bounce it straight back (see isFrozenSession).
 * Never call this inside a try/catch: redirect() throws, and a catch-all
 * would swallow it. Keep it in step with the (app) layout's signed-out
 * branch, which runs the same two steps.
 */
export async function redirectSignedOut(): Promise<never> {
  if (await isFrozenSession()) redirect("/frozen");
  const pathname = (await headers()).get("x-pathname");
  redirect(
    pathname && pathname.startsWith("/") && !pathname.startsWith("//")
      ? `/login?next=${encodeURIComponent(pathname)}`
      : "/login"
  );
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}
