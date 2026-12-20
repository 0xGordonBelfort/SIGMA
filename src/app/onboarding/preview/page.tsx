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
import { SigmaMark } from "@/components/ui/SigmaMark";
import { ProfileSetupForm } from "@/components/onboarding/ProfileSetupForm";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Onboarding — Dev Preview",
};

export default function OnboardingPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  return (
    <main className="min-h-screen bg-black text-white">
      <div className="mx-auto flex w-full max-w-[440px] flex-col px-6 pb-12 pt-4">
        <header className="flex h-12 items-center justify-between">
          <span aria-label="Sigma" className="flex h-12 w-12 items-center">
            <SigmaMark size={28} />
          </span>
          <span className="text-[17px] font-semibold">Your profile</span>
          <span aria-hidden="true" className="w-12" />
        </header>

        <div className="mb-6 mt-6 flex flex-col gap-2.5">
          <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em]">
            Set up your profile
          </h1>
          <p className="text-[16px] leading-[23px] text-[#a1a1aa]">
            Pick your @handle, profile picture, banner and bio.
          </p>
        </div>

        <p className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-center text-[12px] leading-snug text-amber-300">
          Dev preview — no session. The @handle check is live; uploads and
          Continue will answer 401 until you are signed in.
        </p>

        <ProfileSetupForm redirectTo="/feed" submitLabel="Enter Sigma" />
      </div>
    </main>
  );
}
