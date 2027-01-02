// ─────────────────────────────────────────────────────────────────────
//  /onboarding/preview — dev-only, no-auth mount of the REAL steps.
// ─────────────────────────────────────────────────────────────────────
//
// Same convention as the other *-preview routes in this app (/preview,
// /communities-preview, /badges-preview …): it hard-404s outside
// `next dev`, so it can never exist in production.
//
// It exists because /onboarding itself requires a session and there is no
// way to create one from a review harness. This route mounts the SAME
// <ProfileSteps> component the page does, in its "preview" mode: the
// @handle check is live (GET /api/users/check-handle is public), but nothing
// is written — Continue moves on, uploads show from the browser, and the end
// says where it would go. A session-only route would answer 401 to every
// write, and the steps could not be walked.
//
// Review states from the URL:
//   ?step=platforms|name|invite|photos|bio
//                                     open on that step (anything else opens
//                                     Platforms)
//   ?by=<handle>                      came through that person's invite link
//   ?method=email|google|apple|x      the account's sign-in method; no step
//                                     shows it since Connect X moved to the
//                                     welcome tour (2026-12-21)

import { notFound } from "next/navigation";
import { ProfileSteps } from "@/components/onboarding/steps/ProfileSteps";
import type { SignInMethod } from "@/components/onboarding/steps/account";
import { resolveReferrer } from "@/lib/referral";
import { isStepId } from "@/components/onboarding/steps/steps";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Onboarding — Dev Preview",
};

const METHODS: readonly SignInMethod[] = ["email", "google", "apple", "x"];

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function OnboardingPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{
    step?: string | string[];
    method?: string | string[];
    by?: string | string[];
  }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();

  const sp = await searchParams;
  const step = first(sp.step);
  const methodRaw = first(sp.method);
  const method: SignInMethod = METHODS.find((m) => m === methodRaw) ?? "google";
  const by = await resolveReferrer(first(sp.by));

  return (
    <ProfileSteps
      mode="preview"
      next="/feed"
      initialStep={isStepId(step) ? step : "platforms"}
      account={{
        username: "sigmatrader",
        prefillHandle: "",
        displayName: "",
        bio: "",
        avatarUrl: null,
        bannerUrl: null,
        platforms: [],
        invitedBy: by && { username: by.username, displayName: by.displayName, avatarUrl: by.avatarUrl },
        signInMethod: method,
      }}
    />
  );
}
