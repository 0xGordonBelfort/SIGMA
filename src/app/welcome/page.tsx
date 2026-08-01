// /welcome — post-signup welcome screen, now a SERVER component whose
// only job is auth + the onboarding gate. The screen itself is
// <WelcomeScreen> (src/components/onboarding/WelcomeScreen.tsx), moved
// out of this file unchanged.
//
// WHY THIS FILE GAINED A GATE
// /welcome lives OUTSIDE the (app) route group, so it never renders
// src/app/(app)/layout.tsx and therefore never sees that layout's
// onboarding check. It is a real authenticated page (the middleware
// lists it in protectedPaths), so without this it would be the one
// authenticated surface an un-onboarded account could sit on. It holds
// no app functionality — its only CTA is /feed, which is gated — but
// "the gate covers every authed page I own" is a much easier property to
// keep true than "…every authed page except this one".
//
// It can only ever bounce to /onboarding, and /onboarding never bounces
// here, so this cannot participate in a loop. It reads the SAME
// isOnboarded() predicate as the (app) layout — the single definition in
// src/app/onboarding/onboarding-state.ts — so the two cannot disagree.

import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser, isFrozenSession } from "@/lib/auth";
import { WelcomeScreen } from "@/components/onboarding/WelcomeScreen";
import {
  ONBOARDING_PATH,
  isOnboarded,
  isOnboardingGateEnforced,
} from "@/app/onboarding/onboarding-state";

export const dynamic = "force-dynamic";

export default async function WelcomePage() {
  const user = await getCurrentUser();
  if (!user) {
    // Same terminal-page rule as the (app) layout: a frozen account keeps
    // a valid Supabase session, so /login would deadlock against the
    // middleware's authed-user bounce.
    if (await isFrozenSession()) redirect("/frozen");
    redirect(`/login?next=${encodeURIComponent("/welcome")}`);
  }

  if (isOnboardingGateEnforced() && !isOnboarded(user)) {
    redirect(`${ONBOARDING_PATH}?next=${encodeURIComponent("/welcome")}`);
  }

  return (
    // Suspense because WelcomeScreen reads useSearchParams().
    <Suspense>
      <WelcomeScreen fallbackHandle={user.username} />
    </Suspense>
  );
}
