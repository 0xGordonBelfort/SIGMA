// ─────────────────────────────────────────────────────────────────────
//  /onboarding/preview — dev-only, no-auth mount of the REAL form.
// ─────────────────────────────────────────────────────────────────────
//
// Same convention as the other *-preview routes in this app (/preview,
// /communities-preview, /badges-preview …): it hard-404s outside
// `next dev`, so it can never exist in production.
//
// It exists because /onboarding itself requires a session and there is no
// way to create one from a review harness. This route mounts the SAME
// <ProfileSetupForm> component — not a copy, not a simplified mock — so
// the layout, the disabled-state hint and the live @handle availability
// check can actually be driven and looked at.
//
// NO FIXTURES. Nothing is stubbed: the handle field talks to the real
// GET /api/users/check-handle (which is deliberately public, so it
// answers here), and the uploads / submit talk to the real authenticated
// routes — which answer 401 without a session, and the form surfaces that
// as a normal retryable error. Nothing on this page pretends to work.

import { notFound } from "next/navigation";
import { LandingShell } from "@/components/landing/LandingShell";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { ProfileSetupForm } from "@/components/onboarding/ProfileSetupForm";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Onboarding — Dev Preview",
};

export default function OnboardingPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  return (
    <LandingShell stageMaxWidth="460px">
      <div className="w-full max-w-md">
        <span className="mx-auto mb-2 block w-fit" aria-label="Sigma">
          <SigmaMark size={96} />
        </span>

        <div className="mb-4 space-y-1.5 text-center">
          <h1 className="text-3xl font-extrabold tracking-tight">
            Set up your profile
          </h1>
          <p className="text-sm leading-relaxed text-ink-400">
            Pick your @handle, profile picture, banner and bio.
          </p>
        </div>

        <p className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-center text-[12px] leading-snug text-amber-300">
          Dev preview — no session. The @handle check is live; uploads and
          Continue will answer 401 until you are signed in.
        </p>

        <ProfileSetupForm redirectTo="/feed" submitLabel="Enter Sigma" />
      </div>
    </LandingShell>
  );
}
