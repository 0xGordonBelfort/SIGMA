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
// is written — Continue moves on, uploads show from the browser, Connect X
// flips the card, and the end says where it would go. A session-only route
// would answer 401 to every write, and the steps could not be walked.
//
// Review states from the URL:
//   ?step=platforms|connectx|name|photos|bio   open on that step
//   ?method=email|google|apple|x               the "Signed in" row
//   ?x=connected|already_linked|error          the X round trip's return
//   ?xpicture=1                                show "Use my X picture"

import { notFound } from "next/navigation";
import { ProfileSteps } from "@/components/onboarding/steps/ProfileSteps";
import type { SignInMethod } from "@/components/onboarding/steps/account";
import { isStepId, parseXResult } from "@/components/onboarding/steps/steps";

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
    x?: string | string[];
    xpicture?: string | string[];
  }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();

  const sp = await searchParams;
  const step = first(sp.step);
  const methodRaw = first(sp.method);
  const method: SignInMethod = METHODS.find((m) => m === methodRaw) ?? "google";
  const xResult = parseXResult(first(sp.x), first(sp.x) === "error" ? "provider" : null);

  return (
    <ProfileSteps
      mode="preview"
      next="/feed"
      initialStep={isStepId(step) ? step : xResult ? "connectx" : "platforms"}
      account={{
        username: "sigmatrader",
        prefillHandle: "",
        displayName: "",
        bio: "",
        avatarUrl: null,
        bannerUrl: null,
        platforms: [],
        signInMethod: method,
      }}
      x={{
        configured: false,
        connected: xResult?.code === "connected",
        // The canvas's own preset picture stands in for an X picture.
        pictureUrl: first(sp.xpicture) === "1" ? "/presets/avatar-rose.webp" : null,
        result: xResult,
      }}
    />
  );
}
