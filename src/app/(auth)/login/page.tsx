"use client";

// Sigma sign-in.
//
// This screen is a RESTYLE of the old one, not a rewrite: every behaviour
// below — the email/password submit, the magic link, the ?switch=1 sign-out
// interstitial, the ?next= redirect guard, the ?error=auth_callback message —
// is byte-for-byte what it was. What changed is the skin: it used to be a flat
// `bg-ink-900` box with a black logo mark and gray body text, which is not the
// product a visitor just saw on `/`.
//
// It now sits on <LandingShell> — the SAME component the landing renders for
// its dark base, green grid (landing.module.css) and radial glow — under the
// landing's hollow logo lockup, with the form inside the landing's bracketed
// "Vault" panel and its green CTA. See src/app/(auth)/_components/AuthBrand.tsx.

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Button } from "@/components/ui/Button";
import { LandingShell } from "@/components/landing/LandingShell";
import { safeInternalPath } from "@/app/onboarding/onboarding-state";
import {
  AuthLockup,
  AuthHeading,
  AuthPanel,
  AuthLabel,
  AuthError,
  AuthNotice,
  AUTH_CTA_CLASS,
  AUTH_GHOST_CLASS,
  AUTH_FIELD_CLASS,
} from "../_components/AuthBrand";

function LoginInner() {
  const supabase = createClient();
  const router = useRouter();
  const params = useSearchParams();
  // Only same-origin paths are honoured: `next` lands in router.replace()
  // below AND in the magic link's emailRedirectTo, so an absolute or
  // protocol-relative value would turn the login screen into an open
  // redirect. Delegated to the shared guard rather than an inline
  // startsWith pair — it also rejects the backslash ("/\evil.com") and
  // C0-control ("/\t/evil.com") variants that the URL parser rewrites
  // back into a protocol-relative external URL, plus their
  // percent-encoded forms.
  const next = safeInternalPath(params.get("next"), "/feed");
  // /auth/callback bounces every failed code exchange back here as
  // ?error=auth_callback (expired / already-used magic link, failed OAuth
  // exchange). Surface it instead of dropping the user on a pristine form
  // while they wait for a sign-in that already failed.
  const callbackError = params.get("error");

  // ?switch=1 — arriving here to sign in as a DIFFERENT account. Any stale
  // session must go first: otherwise the old cookie survives, the middleware
  // sends the next request straight back to /feed, and the user appears to
  // have "signed in" as the previous account. Also clears the per-user
  // sigma:* browser state so the incoming account can't inherit the
  // previous one's hearts, watchlist, wallet or quick-buy amount.
  const wantsSwitch = params.get("switch") === "1";
  const [switchReady, setSwitchReady] = useState(!wantsSwitch);
  useEffect(() => {
    if (!wantsSwitch) return;
    let cancelled = false;
    (async () => {
      try {
        await supabase.auth.signOut();
      } catch {
        /* best effort — still clear local state and show the form */
      }
      clearUserLocalState();
      if (!cancelled) setSwitchReady(true);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsSwitch]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(
    callbackError === "auth_callback"
      ? "That sign-in link expired or was already used — request a new one."
      : callbackError
        ? "Sign-in failed. Please try again."
        : null
  );
  // Success / neutral slot, kept separate from `error` so confirmations
  // don't render in the red error styling.
  // /auth/callback sends a confirmed email change opened in a browser with no
  // session here (?notice=email_change_confirmed) — a success, not an error.
  const [notice, setNotice] = useState<string | null>(
    params.get("notice") === "email_change_confirmed"
      ? "Email change confirmed. Sign in to continue — if your address hasn't updated yet, confirm the link sent to your other address too."
      : null
  );
  const [loading, setLoading] = useState(false);
  const [magicLoading, setMagicLoading] = useState(false);

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      setError(error.message);
      return;
    }
    // A fresh sign-in may be a different person from whoever last used this
    // browser (a session that expired, a deleted or frozen account). Their
    // sigma:* state — notably an armed quick-buy amount — must not carry over.
    clearUserLocalState();
    router.replace(next);
  }

  async function handleMagicLink() {
    setError(null);
    setNotice(null);
    if (!email) return setError("Enter an email first");
    setMagicLoading(true);
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    });
    setMagicLoading(false);
    if (error) setError(error.message);
    else setNotice("Check your email for the magic link.");
  }

  // Forgot password — Supabase mails a recovery link that lands on
  // /reset-password (via /auth/callback, which exchanges the code for a
  // session), where the new password is set. There was no reset or change
  // flow anywhere, so a forgotten password could never be replaced.
  const [resetLoading, setResetLoading] = useState(false);
  async function handleForgotPassword() {
    setError(null);
    setNotice(null);
    if (!email) return setError("Enter your email first, then tap Forgot password.");
    setResetLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/reset-password")}`,
    });
    setResetLoading(false);
    if (error) setError(error.message);
    else setNotice("If that email has an account, a password reset link is on its way.");
  }

  // Hold the form until the stale session is actually cleared, so a submit
  // can't race the sign-out and re-authenticate the OLD account. Same gate as
  // before — it just wears the brand now instead of a bare gray page. Bubbles
  // are off here: this is a sub-second transition, not a marketing surface.
  if (!switchReady) {
    return (
      <LandingShell stageMaxWidth="440px" showBubbles={false}>
        <div className="flex w-full flex-col items-center gap-4 text-center">
          <AuthLockup />
          <p
            aria-live="polite"
            className="font-mono text-[12px] font-bold tracking-[0.16em] text-[#4ade80]"
          >
            Signing out of the current account…
          </p>
        </div>
      </LandingShell>
    );
  }

  return (
    <LandingShell stageMaxWidth="440px">
      <div className="w-full max-w-[400px]">
        {/* Hollow lockup — the landing's, so the green grid shows through the
            Σ frame. Still the link home the old SigmaMark was. */}
        <AuthLockup className="mx-auto" />

        <div className="mb-[18px] mt-[22px] text-center">
          <AuthHeading>Welcome back</AuthHeading>
          <p className="mt-2.5 text-[14px] font-light leading-[1.5] text-[#9aa6b2]">
            Sign in to trade, predict and mine Diamonds.
          </p>
        </div>

        <AuthPanel label="SIGN IN">
          <form onSubmit={handleEmailLogin} className="space-y-[13px]">
            <div>
              <AuthLabel htmlFor="login-email">Email</AuthLabel>
              <Input
                id="login-email"
                type="email"
                placeholder="you@example.com"
                className={AUTH_FIELD_CLASS}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div>
              <AuthLabel htmlFor="login-password">Password</AuthLabel>
              <PasswordInput
                id="login-password"
                placeholder="••••••••"
                className={AUTH_FIELD_CLASS}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <div className="mt-1.5 text-right">
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={resetLoading}
                  className="relative text-[12px] font-semibold text-[#9aa6b2] underline-offset-4 before:absolute before:-inset-x-1 before:-inset-y-1.5 before:content-[''] transition hover:text-[#bbf7d0] hover:underline disabled:opacity-60"
                >
                  {resetLoading ? "Sending reset link…" : "Forgot password?"}
                </button>
              </div>
            </div>

            <Button type="submit" disabled={loading} className={AUTH_CTA_CLASS}>
              {loading ? "Signing in…" : "Sign in"}
            </Button>
          </form>

          <button
            type="button"
            onClick={handleMagicLink}
            disabled={magicLoading}
            className={`${AUTH_GHOST_CLASS} mt-[9px]`}
          >
            {magicLoading ? "Sending magic link…" : "Or send me a magic link"}
          </button>

          {error && <AuthError>{error}</AuthError>}
          {notice && <AuthNotice>{notice}</AuthNotice>}
        </AuthPanel>

        <p className="mt-[18px] text-center text-[13px] text-[#8B98A5]">
          New here?{" "}
          <Link
            href="/signup"
            className="relative before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] font-bold text-[#86efac] underline decoration-[#86efac]/40 underline-offset-4 transition hover:text-[#bbf7d0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#86efac] focus-visible:ring-offset-2 focus-visible:ring-offset-[#161618]"
          >
            Create account
          </Link>
        </p>
      </div>
    </LandingShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}
