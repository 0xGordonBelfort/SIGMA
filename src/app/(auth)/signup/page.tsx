"use client";

// Sigma signup — two-step flow.
//
// We deliberately split signup into two screens:
//
//   Step 1 — "Create account" (single screen, three fields).
//     The user's first impression of Sigma. Just email, password,
//     confirm — nothing else. The point is to get past the auth
//     gate as fast as possible without asking the user to make any
//     identity choices yet. Hits Supabase auth.signUp; on success,
//     advances to step 2 with the same component (no route change,
//     no full-page reload, no flash of empty state).
//
//   Step 2 — "Set up your profile" (single screen, profile setup).
//     Now that the account exists, surface the meaningful identity
//     decisions: handle (with live availability check against the
//     admin-managed BlacklistedHandle table), profile picture, banner,
//     bio, and an optional display name. The Privy embedded "Sigma
//     Wallet" gets
//     provisioned silently in the background while the user picks
//     these fields — by the time they hit Continue, the wallet is
//     usually already minted, so we can stamp the address onto the
//     user row as part of the bootstrap call. The user never sees a
//     recovery phrase or signs anything during onboarding.
//
// Why two screens and not a single long form
// ------------------------------------------
// * The handle field is the most important identity choice on
//   Sigma — it deserves its own screen so the user takes it
//   seriously and doesn't blow past it.
// * It hides the "wait for Privy" latency behind the time the user
//   spends thinking about their handle and uploading an avatar,
//   which is exactly the Pump.fun-style invisible-crypto pattern
//   we're after.
// * Everything chosen here is reversible — the user can change any of
//   it later from Edit profile.
//
// ── Step 2 IS the onboarding screen ──────────────────────────────────
// Step 2 renders <ProfileSetupForm>, the SAME component the mandatory
// /onboarding gate renders. It is not a parallel screen: handle, avatar,
// banner and bio are exactly the four fields src/app/(app)/layout.tsx
// checks before letting anyone into the app, so a user who finishes
// signup walks straight through that gate, and a user who abandons
// step 2 (or arrives via OAuth / a magic link, which never touch this
// page) meets the identical form at /onboarding on their first app
// request. One component, one submit path, nothing to drift.
//
// Step state lives entirely in this component; we don't bother with
// a separate `/signup/profile` route because the two screens share
// state (the email/password we just claimed, the affiliate referrer
// from `?ref=`) and routing through Next would mean either query-
// string-encoding sensitive data or re-fetching the auth session.

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Button } from "@/components/ui/Button";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { LandingShell } from "@/components/landing/LandingShell";
import { Loader2 } from "lucide-react";
import { isMobileAppPlatform } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { usePrivyMounted } from "@/lib/privy/PrivyAppProvider";
import { ProfileSetupForm } from "@/components/onboarding/ProfileSetupForm";

/** Which step of the signup flow the user is currently on.
 *  - "account" → email + password + confirm
 *  - "profile" → handle + avatar + banner + bio (the shared
 *    <ProfileSetupForm>, i.e. the onboarding screen) */
type Step = "account" | "profile";

function SignupInner() {
  const supabase = createClient();
  const params = useSearchParams();
  const ref = params.get("ref") ?? "";

  // Sigma is free to join — the branding tagline just reflects that.
  // We still detect platform so the small disclosure beneath the
  // tagline can reassure iOS / Android wrapper users that signup
  // costs nothing (the old "$26.99 on mobile" note applied to the
  // retired mandatory-subscription gate and no longer belongs here;
  // Membership is now an optional cosmetic badge bought later).
  const platform = usePlatform();
  const showMobileUpsell = isMobileAppPlatform(platform);

  // Privy-managed embedded wallet snapshot. The hook silently provisions
  // a wallet for any authenticated user without one — we just read the
  // address whenever it appears. `privyMounted` is false when the SDK
  // isn't installed or NEXT_PUBLIC_PRIVY_APP_ID is unset — in that case
  // no wallet can ever appear, so we skip the provisioning wait below.
  const sigmaWallet = useSigmaWallet();
  const privyMounted = usePrivyMounted();

  /* ── Top-level flow state ──────────────────────────────────────── */

  const [step, setStep] = useState<Step>("account");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  /* ── Step 1: account fields ────────────────────────────────────── */

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  /* ── Step 2: profile fields ────────────────────────────────────── */
  //
  // Nothing here. Handle / avatar / banner / bio state, the debounced
  // check-handle probe, the uploads and the submit all live inside
  // <ProfileSetupForm> — the same component /onboarding renders. They
  // used to be duplicated in this file, which is exactly how the signup
  // screen and the mandatory gate would drift apart.

  /* ── Step 1 submit: create the auth account ────────────────────── */

  async function submitAccount(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError("Password must be at least 8 characters.");
    if (password !== confirmPassword) return setError("Passwords don't match.");

    setLoading(true);
    const { error: signupErr } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
        // Carry the referral code through Supabase auth metadata so we
        // can resolve it later, even if the user opens the email
        // confirmation link in a different browser.
        data: { referrer: ref || null },
      },
    });
    setLoading(false);
    if (signupErr) return setError(signupErr.message);

    // Auth account created — advance to step 2. Privy is now provisioning
    // an embedded wallet in the background; by the time the user finishes
    // the profile screen the address will be ready to persist.
    setStep("profile");
  }

  /** Wait up to `timeoutMs` for Privy to surface an embedded wallet
   *  address. When the SDK isn't installed/configured (not mounted),
   *  no address can ever appear, so we return null immediately instead
   *  of burning the timeout — the user still finishes signup and the
   *  wallet is backfilled from Settings → Wallet later. */
  async function waitForEmbeddedAddress(timeoutMs = 8000): Promise<string | null> {
    if (!privyMounted) return null;
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (sigmaWallet.address) return sigmaWallet.address;
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  }

  /* ── Step 2 submit ─────────────────────────────────────────────── */
  //
  // The submit itself lives in <ProfileSetupForm> (bootstrap best-effort,
  // then PATCH /api/me as the authoritative write — see
  // src/components/onboarding/submitProfileSetup.ts). All this page still
  // owns is the two one-time values only signup knows: the Privy embedded
  // wallet address and the `?ref=` affiliate code. They are handed over
  // lazily so the Privy wait happens at submit time, exactly as before —
  // hidden behind the time the user spends choosing a handle.
  //
  // On success the form hard-navigates to /feed. It gets there: signup
  // step 2 now writes all four fields the (app) layout's onboarding gate
  // checks, so a completed signup walks straight through it.

  async function bootstrapExtras() {
    const embeddedAddress = await waitForEmbeddedAddress();
    return {
      embeddedWalletAddress: embeddedAddress ?? undefined,
      referrer: ref || undefined,
    };
  }

  /* ── Render ────────────────────────────────────────────────────── */

  return (
    // The signup sequence now sits on the BRANDED landing shell (dark base,
    // grid, green radial, animated creator bubbles) instead of the flat gray
    // bg-ink-900 page it used to wear — so arriving from the landing's green
    // "Create account" button is visually continuous rather than a jarring
    // drop onto an unbranded form.
    <LandingShell stageMaxWidth="440px">
      <div className="w-full max-w-sm">
        {/* Big Sigma mark above the heading. The tight `mb-2` (and the
            `mt-0` on the heading inside AccountStep) makes the mark
            and the wordmark "Sigma" read as one connected unit
            rather than two stacked elements with breathing room
            between them. Roughly 2x the previous size. */}
        <Link href="/" className="block mb-2 mx-auto w-fit" aria-label="Sigma">
          <SigmaMark size={112} />
        </Link>

        {step === "account" ? (
          <AccountStep
            showMobileUpsell={showMobileUpsell}
            email={email}
            setEmail={setEmail}
            password={password}
            setPassword={setPassword}
            confirmPassword={confirmPassword}
            setConfirmPassword={setConfirmPassword}
            loading={loading}
            error={error}
            onSubmit={submitAccount}
          />
        ) : (
          <ProfileStep bootstrapExtras={bootstrapExtras} />
        )}
      </div>
    </LandingShell>
  );
}

/* ─── Step 1 ─────────────────────────────────────────────────────── */

/** Google / Apple sign-up. Calls the REAL Supabase OAuth entry point and
 *  routes back through /auth/callback, the same handler the magic-link flow
 *  uses (so the post-signup redirect logic is shared, not forked).
 *
 *  If a provider isn't enabled in the Supabase project, signInWithOAuth
 *  returns an error — surfaced verbatim rather than swallowed, because a
 *  button that silently does nothing is what these used to be. */
// Which providers are ENABLED in the Supabase project. Comma-separated,
// e.g. NEXT_PUBLIC_AUTH_PROVIDERS="google,apple".
//
// This gate exists because signInWithOAuth does a FULL-PAGE redirect to
// Supabase's /authorize endpoint. If the provider isn't enabled there,
// Supabase renders raw JSON —
//   {"code":400,...,"msg":"Unsupported provider: provider is not enabled"}
// — and the client-side error handler below never gets to run, because the
// browser has already left the page. So a button for a provider that isn't
// configured is strictly worse than no button. Unset ⇒ nothing renders,
// which is why these were pulled from the landing originally.
const ENABLED_PROVIDERS = new Set(
  (process.env.NEXT_PUBLIC_AUTH_PROVIDERS ?? "")
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
);

function OAuthDivider() {
  if (!ENABLED_PROVIDERS.size) return null;
  return (
    <div className="my-4 flex items-center gap-3" aria-hidden="true">
      <span className="h-px flex-1 bg-ink-700" />
      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
        or
      </span>
      <span className="h-px flex-1 bg-ink-700" />
    </div>
  );
}

function OAuthButtons() {
  const supabase = createClient();
  const [busy, setBusy] = useState<"google" | "apple" | null>(null);
  const [oauthError, setOauthError] = useState<string | null>(null);

  async function start(provider: "google" | "apple") {
    setOauthError(null);
    setBusy(provider);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) {
      setOauthError(error.message);
      setBusy(null);
    }
    // On success the browser navigates to the provider — nothing to do.
  }

  const showGoogle = ENABLED_PROVIDERS.has("google");
  const showApple = ENABLED_PROVIDERS.has("apple");
  if (!showGoogle && !showApple) return null;

  return (
    <div className="space-y-2.5">
      {showGoogle && (
      <button
        type="button"
        onClick={() => start("google")}
        disabled={busy !== null}
        className="flex h-[46px] w-full items-center justify-center gap-2.5 rounded-[12px] border border-ink-600 bg-white text-[14px] font-bold text-[#1f1f1f] transition hover:-translate-y-px hover:bg-white/90 disabled:opacity-60"
      >
        <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.6 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.2 17.7 9.5 24 9.5z" />
          <path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9.1h12.4c-.5 2.9-2.2 5.3-4.7 7l7.6 5.9c4.4-4.1 6.8-10.750 6.8-17.4z" />
          <path fill="#FBBC05" d="M10.4 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C1 16.3 0 20 0 24s1 7.7 2.6 10.8l7.8-6.1z" />
          <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.8 2.3-8.3 2.3-6.3 0-11.7-3.7-13.6-9.8l-7.8 6.1C6.5 42.6 14.6 48 24 48z" />
        </svg>
        {busy === "google" ? "Opening Google…" : "Sign up with Google"}
      </button>
      )}

      {showApple && (
      <button
        type="button"
        onClick={() => start("apple")}
        disabled={busy !== null}
        className="flex h-[46px] w-full items-center justify-center gap-2.5 rounded-[12px] border border-ink-600 bg-black text-[14px] font-bold text-white transition hover:-translate-y-px hover:bg-black/80 disabled:opacity-60"
      >
        <svg width="16" height="18" viewBox="0 0 14 17" fill="currentColor" aria-hidden="true">
          <path d="M11.6 9c0-1.7 1.4-2.6 1.5-2.6-.8-1.2-2-1.4-2.5-1.4-1.1-.1-2.1.6-2.6.6-.5 0-1.4-.6-2.3-.6-1.2 0-2.3.7-2.9 1.8-1.2 2.1-.3 5.3.9 7 .6.8 1.3 1.8 2.2 1.8.9 0 1.2-.6 2.3-.6 1 0 1.3.6 2.3.5 1 0 1.6-.8 2.2-1.7.7-1 1-1.9 1-2 0 0-1.9-.7-1.9-2.8zM9.8 3.4c.5-.6.8-1.4.7-2.3-.7 0-1.6.5-2.1 1.1-.5.5-.9 1.4-.7 2.2.8.1 1.6-.4 2.1-1z" />
        </svg>
        {busy === "apple" ? "Opening Apple…" : "Sign up with Apple"}
      </button>
      )}

      {oauthError && (
        <p className="text-[12px] leading-snug text-red-400">
          {oauthError}
        </p>
      )}
    </div>
  );
}

function AccountStep({
  showMobileUpsell,
  email,
  setEmail,
  password,
  setPassword,
  confirmPassword,
  setConfirmPassword,
  loading,
  error,
  onSubmit,
}: {
  // The tagline is now a free-to-join brand string ("Free to join ·
  // created for creators, by creators."), so there's no price to plumb
  // down here. iOS/Android wrapper users still get a small "signup is
  // free" reassurance rendered below the tagline via `showMobileUpsell`.
  showMobileUpsell: boolean;
  email: string;
  setEmail: (v: string) => void;
  password: string;
  setPassword: (v: string) => void;
  confirmPassword: string;
  setConfirmPassword: (v: string) => void;
  loading: boolean;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <>
      {/* Heading sits flush under the Sigma mark above (parent applies
          mb-2 on the mark + we use mb-8 on this block for breathing
          room before the form). The wordmark "Sigma" intentionally
          uses the same extrabold weight as the mark's silhouette so
          the two read as one logo lockup. */}
      <div className="text-center mb-8 space-y-1.5">
        <h1 className="text-4xl font-extrabold tracking-tight leading-none">
          Sigma
        </h1>
        <p className="text-sm text-ink-400">
          Free to join • created for creators, by creators.
        </p>
        {/* Native iOS / Android wrapper users get a short reassurance
            that signing up costs nothing; mobile *web* and desktop
            don't render this. Two short lines so it doesn't crowd the
            form below. */}
        {showMobileUpsell && (
          <p className="text-[11px] text-ink-500 leading-relaxed pt-1 max-w-xs mx-auto">
            Signing up is{" "}
            <span className="text-white font-semibold">completely free</span>.
            <br />
            Sigma Membership is an{" "}
            <span className="text-white font-semibold">optional</span> badge you
            can add later.
          </p>
        )}
      </div>

      {/* ── Social sign-up ──────────────────────────────────────────
          These were removed at one point because they were DECORATIVE —
          a provider logo that just opened the password form. They are
          wired to real supabase.auth.signInWithOAuth now, so they either
          complete a genuine OAuth round-trip or surface the provider
          error. They do not pretend. */}
      {/* Both render nothing when no provider is enabled, so the email form
          stands alone rather than sitting under an orphaned "or" rule. */}
      <OAuthButtons />
      <OAuthDivider />

      <form onSubmit={onSubmit} className="space-y-3">
        <Input
          type="email"
          placeholder="Email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <PasswordInput
          placeholder="Password (8+ characters)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          autoComplete="new-password"
          required
        />
        <PasswordInput
          placeholder="Confirm password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          minLength={8}
          autoComplete="new-password"
          required
        />

        <Button
          type="submit"
          disabled={loading}
          className="w-full mt-2 inline-flex items-center justify-center gap-2"
        >
          {loading && <Loader2 size={16} className="animate-spin" />}
          {loading ? "Creating account…" : "Create account"}
        </Button>
      </form>

      {error && (
        <p className="mt-4 text-red-400 text-sm text-center" role="alert">
          {error}
        </p>
      )}

      <p className="mt-8 text-center text-sm text-ink-400">
        Already on Sigma?{" "}
        <Link href="/login" className="text-white underline">
          Sign in
        </Link>
      </p>
    </>
  );
}

/* ─── Step 2 ─────────────────────────────────────────────────────── */

/** Step 2 is the SHARED onboarding screen, not a signup-only form.
 *
 *  <ProfileSetupForm> owns the handle field (with the live
 *  /api/users/check-handle probe), the avatar + banner uploads, the bio,
 *  the optional display name and the whole submit path. /onboarding
 *  renders the identical component, which is the point: the four fields
 *  collected here are exactly the four the (app) layout requires, so
 *  finishing signup means walking through that gate rather than into it.
 *
 *  All this wrapper adds is the heading and the signup-only extras
 *  callback (Privy embedded wallet address + `?ref=` affiliate code). */
function ProfileStep({
  bootstrapExtras,
}: {
  bootstrapExtras: () => Promise<{
    embeddedWalletAddress?: string;
    referrer?: string;
  }>;
}) {
  return (
    <>
      <div className="text-center mb-7 space-y-1.5">
        <h1 className="text-3xl font-extrabold tracking-tight">
          Set up your profile
        </h1>
        <p className="text-sm text-ink-400">
          Your @handle, picture, banner and bio — this is how people find you
          on Sigma.
        </p>
      </div>

      <ProfileSetupForm
        redirectTo="/feed"
        submitLabel="Continue"
        getBootstrapExtras={bootstrapExtras}
      />
    </>
  );
}

export default function SignupPage() {
  return (
    <Suspense>
      <SignupInner />
    </Suspense>
  );
}
