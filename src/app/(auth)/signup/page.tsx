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
//   Step 2 — "Choose your @handle" (single screen, profile setup).
//     Now that the account exists, surface the meaningful identity
//     decisions: handle (with live availability check against the
//     admin-managed BlacklistedHandle table), avatar, display name,
//     and an optional bio. The Privy embedded "Sigma Wallet" gets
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
// * Every progressive disclosure here is reversible — the user can
//   skip the avatar / bio and edit them later from /settings.
//
// Step state lives entirely in this component; we don't bother with
// a separate `/signup/profile` route because the two screens share
// state (the email/password we just claimed, the affiliate referrer
// from `?ref=`) and routing through Next would mean either query-
// string-encoding sensitive data or re-fetching the auth session.

import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Button } from "@/components/ui/Button";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { LandingShell } from "@/components/landing/LandingShell";
import { Avatar } from "@/components/ui/Avatar";
import {
  Camera,
  Check,
  Loader2,
  X as XIcon,
} from "lucide-react";
import { isMobileAppPlatform } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { usePrivyMounted } from "@/lib/privy/PrivyAppProvider";

/** Live availability state for the @handle input on step 2. UNKNOWN is
 *  the resting state while we're debouncing or haven't checked yet. */
type HandleStatus =
  | { state: "UNKNOWN" }
  | { state: "CHECKING" }
  | { state: "AVAILABLE" }
  | {
      state: "UNAVAILABLE";
      code: "FORMAT" | "RESERVED" | "BLACKLISTED" | "TAKEN";
      reason: string;
    };

/** Which step of the signup flow the user is currently on.
 *  - "account" → email + password + confirm
 *  - "profile" → handle + avatar + display name + bio */
type Step = "account" | "profile";

function SignupInner() {
  const supabase = createClient();
  const router = useRouter();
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

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Live @handle availability — debounced 300ms, race-protected so a
  // slow earlier request never overwrites a newer reply. The endpoint
  // checks format + reserved list + admin BlacklistedHandle + dupe.
  const [handleStatus, setHandleStatus] = useState<HandleStatus>({
    state: "UNKNOWN",
  });
  const handleSeqRef = useRef(0);
  useEffect(() => {
    if (step !== "profile") return;
    const candidate = username.trim().toLowerCase();
    if (candidate.length < 3) {
      setHandleStatus({ state: "UNKNOWN" });
      return;
    }
    setHandleStatus({ state: "CHECKING" });
    const seq = ++handleSeqRef.current;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/users/check-handle?h=${encodeURIComponent(candidate)}`,
          { cache: "no-store" }
        );
        // A non-OK response is NOT a verdict on the handle. This route is
        // rate-limited (429), and without this check a 429 body — which has
        // no `available` field — fell through to the UNAVAILABLE branch:
        // the field would claim a perfectly free handle was taken AND the
        // Continue button would disable, with nothing the user could do.
        // Treat it exactly like the network-blip path below: UNKNOWN, let
        // them proceed, and let bootstrap re-validate server-side.
        if (!res.ok) {
          if (seq !== handleSeqRef.current) return;
          setHandleStatus({ state: "UNKNOWN" });
          return;
        }
        const data = await res.json();
        if (seq !== handleSeqRef.current) return;
        if (data.available) {
          setHandleStatus({ state: "AVAILABLE" });
        } else {
          setHandleStatus({
            state: "UNAVAILABLE",
            code: data.code ?? "FORMAT",
            reason: data.reason ?? "That handle isn't available.",
          });
        }
      } catch {
        if (seq !== handleSeqRef.current) return;
        // Network blip — leave us in UNKNOWN. The bootstrap call still
        // re-validates server-side, so we can let the user click through.
        setHandleStatus({ state: "UNKNOWN" });
      }
    }, 300);
    return () => clearTimeout(t);
  }, [username, step]);

  /* ── Avatar upload ─────────────────────────────────────────────── */

  async function handleAvatarFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setAvatarUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/avatar", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Upload failed (${res.status})`);
      }
      const { publicUrl } = await res.json();
      setAvatarUrl(publicUrl);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAvatarUploading(false);
    }
  }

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

  /* ── Step 2 submit: bootstrap profile + persist Privy wallet ───── */

  async function submitProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (username.length < 3) return setError("Choose a handle of at least 3 characters.");
    if (!/^[a-z0-9_]+$/.test(username))
      return setError("Handle can only contain lowercase letters, numbers, and underscores.");
    if (handleStatus.state === "UNAVAILABLE") return setError(handleStatus.reason);

    setLoading(true);
    try {
      // Wait for Privy to mint the embedded wallet (typically <1s by
      // the time the user has chosen their handle). Falls through to
      // null on demo builds where Privy isn't fully wired.
      const embeddedAddress = await waitForEmbeddedAddress();

      // Bootstrap the Prisma user row + claim the handle + register
      // the affiliate relationship. Server-side runs the same
      // BlacklistedHandle check as the live availability endpoint.
      const bootRes = await fetch("/api/me/bootstrap", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username,
          embeddedWalletAddress: embeddedAddress ?? undefined,
          referrer: ref || undefined,
        }),
      });
      if (!bootRes.ok) {
        // A 409 ALREADY_BOOTSTRAPPED means the Prisma row + handle were
        // already claimed on an earlier attempt — most likely the user
        // hit Continue, the request succeeded server-side, and they
        // retried after a client-side blip. The account exists and is
        // usable, so treat it as success and fall through to /feed
        // rather than dead-ending on a raw error. Note we key strictly
        // off the SCREAMING_CODE in `error`, NOT the 409 status alone —
        // bootstrap also 409s on genuine conflicts ("Username already
        // taken", wallet-already-linked) that MUST still surface.
        const data = await bootRes.json().catch(() => ({}));
        if (data.error !== "ALREADY_BOOTSTRAPPED") {
          throw new Error(data.error ?? "Failed to set up account");
        }
      }

      // Profile fields go through PATCH /api/me which already supports
      // displayName + bio + avatarUrl. We do this as a separate call so
      // the bootstrap schema stays focused on identity (handle + wallet)
      // rather than growing every cosmetic profile field.
      if (displayName.trim() || bio.trim() || avatarUrl) {
        const patchRes = await fetch("/api/me", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            displayName: displayName.trim() || undefined,
            bio: bio.trim() || undefined,
            avatarUrl: avatarUrl ?? undefined,
          }),
        });
        if (!patchRes.ok) {
          // Don't hard-fail signup if the cosmetic patch fails — the
          // user has a valid account and handle. Surface the error to
          // the console but still drop them into the app.
          console.warn("[signup] cosmetic profile patch failed", await patchRes.text());
        }
      }

      // Signup is complete — hand off to the post-signup welcome screen
      // (/welcome: handle confirmation + Sigma Wallet intro, then a single
      // "Browse Sigma" CTA into /feed). This is the only entry point to
      // that screen; before this it was orphaned dead code.
      // There is no longer a mandatory subscription gate: the old $18
      // access wall was retired and the (app) layout lets everyone in
      // for free. Sigma Membership is now an OPTIONAL cosmetic badge the
      // user can buy later from Settings → Subscribe (the checkout rails
      // in SubscribeContent stay, they're just no longer a signup step).
      // Straight into the app, X-style. This used to hand off to
      // /welcome (handle confirmation + Sigma Wallet intro + a "Browse
      // Sigma" CTA) — an extra screen between "I signed up" and "I'm in",
      // whose main content was a wallet explainer the user never asked
      // for. The embedded wallet is provisioned automatically either way;
      // it does not need its own step. Hard nav, not router.replace, so
      // the (app) shell renders against the NEW session cookie rather
      // than an RSC payload cached for the signed-out state.
      window.location.href = "/feed";
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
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
          <ProfileStep
            username={username}
            setUsername={setUsername}
            handleStatus={handleStatus}
            displayName={displayName}
            setDisplayName={setDisplayName}
            bio={bio}
            setBio={setBio}
            avatarUrl={avatarUrl}
            avatarUploading={avatarUploading}
            fileInputRef={fileInputRef}
            onAvatarFile={handleAvatarFile}
            hasWallet={!!sigmaWallet.address}
            loading={loading}
            error={error}
            onSubmit={submitProfile}
          />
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

function ProfileStep({
  username,
  setUsername,
  handleStatus,
  displayName,
  setDisplayName,
  bio,
  setBio,
  avatarUrl,
  avatarUploading,
  fileInputRef,
  onAvatarFile,
  hasWallet,
  loading,
  error,
  onSubmit,
}: {
  username: string;
  setUsername: (v: string) => void;
  handleStatus: HandleStatus;
  displayName: string;
  setDisplayName: (v: string) => void;
  bio: string;
  setBio: (v: string) => void;
  avatarUrl: string | null;
  avatarUploading: boolean;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onAvatarFile: (e: ChangeEvent<HTMLInputElement>) => void;
  /** True once Privy has surfaced a real embedded wallet address —
   *  drives whether the reassurance note below claims the wallet was
   *  created or that setup is still pending. */
  hasWallet: boolean;
  loading: boolean;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <>
      <div className="text-center mb-7 space-y-1.5">
        <h1 className="text-3xl font-extrabold tracking-tight">
          Choose your @handle
        </h1>
        <p className="text-sm text-ink-400">
          This is how people will find you on Sigma.
        </p>
      </div>

      <form onSubmit={onSubmit} className="space-y-5">
        {/* Hero @handle field — the most important choice on this
            screen, so it gets prime placement and a larger input
            with inline live-availability status. */}
        <div className="space-y-1.5">
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-400 text-base font-bold">
              @
            </span>
            <input
              value={username}
              onChange={(e) =>
                setUsername(
                  e.target.value
                    .toLowerCase()
                    .replace(/\s+/g, "")
                )
              }
              required
              autoFocus
              placeholder="handle"
              aria-invalid={
                handleStatus.state === "UNAVAILABLE" ? "true" : undefined
              }
              className={
                "h-12 w-full rounded-xl bg-ink-800 border pl-9 pr-10 text-base text-white placeholder:text-ink-500 focus:outline-none transition " +
                (handleStatus.state === "UNAVAILABLE"
                  ? "border-red-500/70 focus:border-red-500"
                  : handleStatus.state === "AVAILABLE"
                    ? "border-green-500/70 focus:border-green-400"
                    : "border-ink-600 focus:border-white")
              }
            />
            <span className="absolute right-4 top-1/2 -translate-y-1/2 inline-flex">
              {handleStatus.state === "CHECKING" && (
                <Loader2 size={15} className="text-ink-400 animate-spin" />
              )}
              {handleStatus.state === "AVAILABLE" && (
                <Check size={16} className="text-green-400" />
              )}
              {handleStatus.state === "UNAVAILABLE" && (
                <XIcon size={16} className="text-red-400" />
              )}
            </span>
          </div>
          {/* Tailored copy per code so the user understands WHY a
              handle they want is locked. The blacklist case
              specifically flags reserved brand names. */}
          {handleStatus.state === "UNAVAILABLE" && (
            <p className="text-[12px] text-red-400 leading-snug">
              {handleStatus.code === "BLACKLISTED"
                ? `@${username} is reserved. Try a different handle.`
                : handleStatus.code === "RESERVED"
                  ? `@${username} is reserved for the platform.`
                  : handleStatus.code === "TAKEN"
                    ? `@${username} is already taken.`
                    : handleStatus.reason}
            </p>
          )}
          {handleStatus.state === "AVAILABLE" && (
            <p className="text-[12px] text-green-400 leading-snug">
              @{username} is available.
            </p>
          )}
        </div>

        {/* Avatar upload — large clickable preview with a small
            camera badge. The placeholder uses the user's chosen
            handle's first letter via <Avatar /> (or shows a default
            silhouette if no handle yet). */}
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={avatarUploading}
            aria-label="Upload profile picture"
            className="relative shrink-0 group"
          >
            <Avatar
              src={avatarUrl}
              alt={username || "Your profile"}
              size={64}
            />
            {/* Hover badge — same camera icon as the rest of the app
                uses for image inputs, scoped to a small corner pill. */}
            <span className="absolute -bottom-1 -right-1 h-7 w-7 rounded-full bg-white text-black inline-flex items-center justify-center ring-2 ring-black shadow-sm group-hover:scale-105 transition">
              {avatarUploading ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Camera size={13} />
              )}
            </span>
          </button>
          <div className="text-[12px] text-ink-400 leading-relaxed">
            <div className="text-white font-semibold text-sm">
              Profile picture
            </div>
            Optional. JPG, PNG, or GIF.
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={onAvatarFile}
          />
        </div>

        {/* Display name — what appears in the timeline next to posts.
            Optional; the @handle is the canonical identity. */}
        <Input
          placeholder="Display name (optional)"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          maxLength={80}
        />

        {/* Bio — short description for the profile header. Optional. */}
        <div>
          <textarea
            placeholder="Short bio (optional)"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={280}
            rows={3}
            className="w-full rounded-xl bg-ink-800 border border-ink-600 px-4 py-3 text-sm text-white placeholder:text-ink-500 focus:outline-none focus:border-white transition resize-none"
          />
          <div className="text-right text-[10px] text-ink-500 tabular-nums mt-1">
            {bio.length}/280
          </div>
        </div>

        {/* The Sigma Wallet notice that used to sit here is gone. It
            announced a wallet the user never asked to create and, in its
            "setup is pending" state, read as a warning mid-signup. The
            embedded wallet is still provisioned automatically — it just
            isn't narrated during account creation. */}

        <Button
          type="submit"
          disabled={loading || handleStatus.state === "UNAVAILABLE"}
          className="w-full inline-flex items-center justify-center gap-2"
        >
          {loading && <Loader2 size={16} className="animate-spin" />}
          {loading ? "Setting up…" : "Continue"}
        </Button>
      </form>

      {error && (
        <p className="mt-4 text-red-400 text-sm text-center" role="alert">
          {error}
        </p>
      )}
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
