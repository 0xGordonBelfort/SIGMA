"use client";

// Set a new password after following a recovery link.
//
// Flow: login → "Forgot password?" → supabase.auth.resetPasswordForEmail →
// email link → /auth/callback (exchanges the code for a session) → here.
// With that recovery session in place, auth.updateUser({ password }) sets the
// new password. Without a session (link expired, opened in another browser)
// the page says so and points back to the login screen to request another.
//
// Lives in the (auth) group on the branded shell, and is deliberately NOT one
// of the middleware's bounced auth routes (only /login is): the user arriving
// here is already signed in by the recovery link.

import { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Button } from "@/components/ui/Button";
import { LandingShell } from "@/components/landing/LandingShell";
import {
  AuthLockup,
  AuthHeading,
  AuthPanel,
  AuthLabel,
  AuthError,
  AuthNotice,
  AUTH_CTA_CLASS,
  AUTH_FIELD_CLASS,
} from "../_components/AuthBrand";

function ResetPasswordInner() {
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Created here, not at render: the page is statically prerendered and
    // the Supabase env is not available at build time.
    createClient().auth
      .getUser()
      .then(({ data }) => {
        if (!cancelled) setHasSession(!!data.user);
      })
      .catch(() => {
        if (!cancelled) setHasSession(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError("Password must be at least 8 characters.");
    if (password !== confirm) return setError("Passwords don't match.");
    setBusy(true);
    const { error: updateErr } = await createClient().auth.updateUser({ password });
    setBusy(false);
    if (updateErr) return setError(updateErr.message);
    setDone(true);
  }

  return (
    <LandingShell stageMaxWidth="440px" showBubbles={false}>
      <div className="w-full max-w-[400px]">
        <AuthLockup className="mx-auto" />
        <div className="mb-[18px] mt-[22px] text-center">
          <AuthHeading>Set a new password</AuthHeading>
        </div>

        <AuthPanel label="RESET PASSWORD">
          {hasSession === null ? (
            <p className="text-center text-[13px] text-[#9aa6b2]">Checking your link…</p>
          ) : !hasSession ? (
            <div className="space-y-3 text-center">
              <AuthError>
                This reset link has expired or was opened in a different browser.
              </AuthError>
              <Link
                href="/login"
                className="inline-block text-[13px] font-bold text-[#86efac] underline decoration-[#86efac]/40 underline-offset-4 hover:text-[#bbf7d0]"
              >
                Back to sign in to request a new one
              </Link>
            </div>
          ) : done ? (
            <div className="space-y-3 text-center">
              <AuthNotice>Your password has been updated.</AuthNotice>
              <a
                href="/feed"
                onClick={() => clearUserLocalState()}
                className="inline-block text-[13px] font-bold text-[#86efac] underline decoration-[#86efac]/40 underline-offset-4 hover:text-[#bbf7d0]"
              >
                Continue to Sigma
              </a>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-[13px]">
              <div>
                <AuthLabel htmlFor="reset-password">New password</AuthLabel>
                <PasswordInput
                  id="reset-password"
                  placeholder="At least 8 characters"
                  className={AUTH_FIELD_CLASS}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </div>
              <div>
                <AuthLabel htmlFor="reset-password-confirm">Confirm new password</AuthLabel>
                <PasswordInput
                  id="reset-password-confirm"
                  placeholder="••••••••"
                  className={AUTH_FIELD_CLASS}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </div>
              <Button type="submit" disabled={busy} className={AUTH_CTA_CLASS}>
                {busy ? "Saving…" : "Save new password"}
              </Button>
              {error && <AuthError>{error}</AuthError>}
            </form>
          )}
        </AuthPanel>
      </div>
    </LandingShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordInner />
    </Suspense>
  );
}
