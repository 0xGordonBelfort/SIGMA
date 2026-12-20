// ─────────────────────────────────────────────────────────────────────
//  /onboarding — the mandatory profile-setup screen.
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
// ./onboarding-state):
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

import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser, isFrozenSession } from "@/lib/auth";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { ProfileSetupForm } from "@/components/onboarding/ProfileSetupForm";
import {
  ONBOARDING_FIELD_LABELS,
  ONBOARDING_PATH,
  isOnboarded,
  missingOnboardingFields,
  safeInternalPath,
} from "./onboarding-state";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Set up your profile — Sigma",
};

export default async function OnboardingPage({
  searchParams,
}: {
  // `string | string[]` is the SHAPE NEXT ACTUALLY GIVES: a repeated query
  // key (`?next=/a&next=/b`) arrives as an array. Declaring it `string`
  // was a lie the type-checker could not catch, and it 500'd this page —
  // the only exit from a mandatory gate — on a URL anyone can construct.
  searchParams: Promise<{ next?: string | string[] }>;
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
  if (isOnboarded(user)) redirect(next);

  const missing = missingOnboardingFields(user);
  // `username` is NOT NULL and auto-provisioning always fills it, so it is
  // never in `missing` — which makes {avatar, banner, bio} the whole
  // signal, and "all three empty" the definition of an account that has
  // never been set up at all.
  const neverStarted = missing.length === 3;

  // WHETHER TO PREFILL THE HANDLE — this is a product decision, not a
  // convenience one. The founder's requirement is that the user CHOOSES
  // their handle; prefilling a machine-minted one and letting them press
  // Continue is not a choice, it is a default. So:
  //   · never started → leave the field EMPTY. They must type a handle.
  //     (Typing back the one they already have is fine — check-handle
  //     answers `current` for your own handle, so nothing blocks it.)
  //   · already part-way (they have a bio, or an avatar, or a banner)
  //     → this is a real account with a real handle other people link to.
  //     Prefill it, so a required field can never trick them into an
  //     accidental rename.
  // Both branches come from the same blank-vs-not-blank signal the gate
  // uses — no "does this handle LOOK generated?" guessing anywhere.
  const prefillHandle = neverStarted ? "" : user.username;

  return (
    // The sign-in design's profile step (founder, 2026-12-20: "the next
    // screen in the same sequence"): a black base, the "Your profile"
    // header, a 28px left-aligned heading. The landing backdrop
    // (LandingShell) stays with the landing.
    <main className="min-h-screen bg-black text-white">
      <div className="mx-auto flex w-full max-w-[440px] flex-col px-6 pb-12 pt-4">
        <header className="flex h-12 items-center justify-between">
          <Link href="/" aria-label="Sigma" className="flex h-12 w-12 items-center">
            <SigmaMark size={28} />
          </Link>
          <span className="text-[17px] font-semibold">Your profile</span>
          <span aria-hidden="true" className="w-12" />
        </header>

        <div className="mb-6 mt-6 flex flex-col gap-2.5">
          <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em]">
            {neverStarted ? "Set up your profile" : "Finish your profile"}
          </h1>
          <p className="text-[16px] leading-[23px] text-[#a1a1aa]">
            {neverStarted ? (
              <>
                Pick your @handle, profile picture, banner and bio. This is how
                everyone on Sigma sees you — you can change it later from Edit
                profile.
              </>
            ) : (
              <>
                Sigma needs your{" "}
                <span className="font-semibold text-white">
                  {missing.map((f) => ONBOARDING_FIELD_LABELS[f]).join(", ")}
                </span>{" "}
                before you can head in. Everything else on your account stays
                as it is.
              </>
            )}
          </p>
        </div>

        {/* The SAME component signup step 2 renders. Prefilled with
            whatever the account already has, so nothing is retyped. */}
        <ProfileSetupForm
          initial={{
            username: prefillHandle,
            displayName: user.displayName,
            bio: user.bio,
            avatarUrl: user.avatarUrl,
            bannerUrl: user.bannerUrl,
          }}
          redirectTo={next}
          submitLabel="Enter Sigma"
          busyLabel="Saving…"
        />
      </div>
    </main>
  );
}
