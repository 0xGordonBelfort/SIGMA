// ─────────────────────────────────────────────────────────────────────
//  /onboarding — the profile steps after sign-in.
// ─────────────────────────────────────────────────────────────────────
//
// WHERE THIS SITS IN THE ROUTE TREE MATTERS.
//
// This page lives at src/app/onboarding/, i.e. OUTSIDE the (app) route
// group. That is the whole loop-avoidance design: the gate that forces
// people here is `src/app/(app)/layout.tsx`, and a route outside that
// group never renders that layout, so arriving here cannot re-trigger
// the redirect that sent you here. No exemption list to maintain, no
// path-matching to get subtly wrong — the file system is the exemption.
//
// The two directions are decided by the SAME predicate (isOnboarded in
// ./onboarding-state), fed the same durable flag:
//   · (app) layout: NOT onboarded → redirect here.
//   · this page:        onboarded → redirect back out to `next` (/feed).
// Because both read one function, they can never both be true.
//
// This page is auth-gated on its own (it is not in the middleware's
// protectedPaths list and does not need to be): no session → /login with
// the destination preserved. A frozen account goes to /frozen, matching
// the (app) layout — sending it to /login would deadlock, because the
// middleware bounces /login back to /feed while the Supabase session is
// still valid.
//
// THE SCREEN (founder-approved canvas, 2026-12-20) is five steps:
// Platforms, Connect X, Name and @handle, Picture and banner, Bio
// (src/components/onboarding/steps/). The @handle is required, the rest
// optional. When the steps end, finished or skipped, the account is marked
// onboarded (POST /api/me/onboarded) and goes to the signup award at
// /welcome?next=<next>.

import { redirect } from "next/navigation";
import { getAuthUser, getCurrentUser, isFrozenSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isXOAuthConfigured } from "@/lib/marketing/x/oauth";
import { isXTokenCryptoConfigured } from "@/lib/marketing/x/tokenCrypto";
import { ProfileSteps } from "@/components/onboarding/steps/ProfileSteps";
import {
  handleChosenOf,
  platformsOf,
  signInMethodOf,
  xPictureOf,
} from "@/components/onboarding/steps/account";
import { parseXResult } from "@/components/onboarding/steps/steps";
import {
  ONBOARDING_PATH,
  isOnboarded,
  onboardedAtFromMeta,
  safeInternalPath,
} from "./onboarding-state";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sigma: your profile",
};

/** The first value of a query key (Next hands back an array when it repeats). */
function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function OnboardingPage({
  searchParams,
}: {
  // `string | string[]` is the SHAPE NEXT ACTUALLY GIVES: a repeated query
  // key (`?next=/a&next=/b`) arrives as an array. Declaring it `string`
  // was a lie the type-checker could not catch, and it 500'd this page —
  // the only exit from a mandatory gate — on a URL anyone can construct.
  searchParams: Promise<{
    next?: string | string[];
    x?: string | string[];
    x_reason?: string | string[];
  }>;
}) {
  const sp = await searchParams;
  // Where to land once setup is done. `safeInternalPath` takes `unknown`
  // and returns the fallback for anything that is not a safe same-origin
  // path — arrays included — so the array case needs no branch here.
  // It rejects absolute/protocol-relative URLs (open-redirect) and
  // /onboarding itself, which would be a self-loop after submit.
  const next = safeInternalPath(sp.next, "/feed");

  const user = await getCurrentUser();
  if (!user) {
    if (await isFrozenSession()) redirect("/frozen");
    // Come back HERE after signing in, carrying the original destination
    // so a shared deep link still resolves once setup is finished.
    const target =
      next === "/feed"
        ? ONBOARDING_PATH
        : `${ONBOARDING_PATH}?next=${encodeURIComponent(next)}`;
    redirect(`/login?next=${encodeURIComponent(target)}`);
  }

  // Already done — never trap a finished account on a setup screen.
  // NOTE this branch is intentionally NOT gated on
  // isOnboardingGateEnforced(): the kill switch stands the *redirect into*
  // onboarding down, it must not turn this page into a dead end.
  const authUser = await getAuthUser();
  if (isOnboarded({ ...user, onboardedAt: onboardedAtFromMeta(authUser?.app_metadata) })) redirect(next);

  // WHETHER TO PREFILL THE HANDLE — a product decision, not a convenience
  // one. The founder's requirement is that the user CHOOSES their handle;
  // prefilling a machine-minted one and letting them press Continue is not a
  // choice, it is a default. So an account that never started (no picture,
  // banner or bio, and no handle saved on the Name step yet) gets an EMPTY
  // field; typing back the handle it already has is fine (check-handle
  // answers `current`). Anyone further along has a handle people may already
  // link to, and gets it prefilled so a required field cannot trick them into
  // an accidental rename.
  const neverStarted =
    !user.avatarUrl?.trim() &&
    !user.bannerUrl?.trim() &&
    !user.bio?.trim() &&
    !handleChosenOf(authUser);
  const prefillHandle = neverStarted ? "" : user.username;

  // The X link the profile shows (the same row GET /api/x/me reads). A failed
  // read only means the card offers Connect X; it never blocks the steps.
  const xRow = await prisma.xAccount
    .findUnique({ where: { userId: user.id }, select: { revokedAt: true } })
    .catch(() => null);
  const xConnected = !!xRow && !xRow.revokedAt;

  // Back from the X round trip (/api/x/callback appends ?x=<result>): reopen
  // the Connect X step with the outcome.
  const xResult = parseXResult(first(sp.x), first(sp.x_reason));

  return (
    <ProfileSteps
      next={next}
      initialStep={xResult ? "connectx" : "platforms"}
      account={{
        username: user.username,
        prefillHandle,
        displayName: user.displayName ?? "",
        bio: user.bio ?? "",
        avatarUrl: user.avatarUrl,
        bannerUrl: user.bannerUrl,
        platforms: platformsOf(authUser),
        signInMethod: signInMethodOf(authUser),
      }}
      x={{
        configured: isXOAuthConfigured() && isXTokenCryptoConfigured(),
        connected: xConnected,
        pictureUrl: xPictureOf(authUser),
        result: xResult,
      }}
    />
  );
}
