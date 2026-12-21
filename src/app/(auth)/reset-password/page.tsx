"use client";

// Set a new password after following a recovery link. Founder, 2026-12-21:
// the last sign-in page in the old design now matches the landing page: the
// /signin email step's black page, Sigma header, type, fields and green button.
//
// Flow: a recovery email (the old sign-in screen's "Forgot password?") ->
// /auth/callback (exchanges the code for a session) -> here. With that
// recovery session, auth.updateUser({ password }) sets the new password.
// Without one (the link expired, or was opened in another browser) the page
// says so and offers sign-in, which is an emailed code since 2026-12-20: no
// password is needed to get back in.
//
// Deliberately NOT one of the middleware's bounced auth routes (/login and
// /signin are): the person arriving here is signed in by the recovery link.

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import { SigninHeader } from "@/components/signin/SigninLockup";
import { ChevronLeftGlyph } from "@/components/signin/icons";
import {
  CIRCLE_CLASS,
  FIELD_CLASS,
  LABEL_CLASS,
  PRIMARY_CLASS,
  STEP_COLUMN_CLASS,
  STEP_CTA_WRAP_CLASS,
  STEP_ERROR_CLASS,
  STEP_H1_CLASS,
  STEP_STATUS_CLASS,
  STEP_SUB_CLASS,
} from "@/components/signin/tokens";

/** The field, with room on the right for the show/hide button. */
const PASSWORD_FIELD = cn(FIELD_CLASS, "pr-12 font-normal");

function Heading({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="flex flex-col gap-2.5 px-6 pt-7 min-[480px]:px-0">
      <h1 className={STEP_H1_CLASS}>{title}</h1>
      <p className={STEP_SUB_CLASS}>{sub}</p>
    </div>
  );
}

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
    createClient()
      .auth.getUser()
      .then(({ data }) => {
        if (!cancelled) setHasSession(!!data.user);
      })
      .catch(() => {
        if (!cancelled) setHasSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== confirm) return setError("The two passwords don’t match.");
    setBusy(true);
    const { error: updateErr } = await createClient().auth.updateUser({ password });
    setBusy(false);
    if (updateErr) return setError(updateErr.message);
    setDone(true);
  }

  return (
    <main className={cn(inter.className, "flex min-h-[100dvh] flex-col bg-black text-white antialiased")}>
      <SigninHeader href="/" />
      <div className={STEP_COLUMN_CLASS}>
        <div className="px-5 pt-4 min-[480px]:p-0">
          <Link href="/" aria-label="Back" className={CIRCLE_CLASS}>
            <ChevronLeftGlyph />
          </Link>
        </div>

        {hasSession === null ? (
          <>
            <Heading title="Set a new password" sub="Choose a new password for your account." />
            <p role="status" className={cn(STEP_STATUS_CLASS, "px-6 pt-7 min-[480px]:px-0")}>
              Checking your link…
            </p>
          </>
        ) : !hasSession ? (
          <>
            <Heading
              title="This link has expired"
              sub="Reset links work once, in the browser that asked for them. Sign in with an emailed code instead."
            />
            <div className="flex-1 min-[480px]:hidden" aria-hidden="true" />
            <div className={STEP_CTA_WRAP_CLASS}>
              <Link href="/" className={PRIMARY_CLASS}>
                Back to sign in
              </Link>
            </div>
          </>
        ) : done ? (
          <>
            <Heading title="Your password is updated" sub="You’re signed in." />
            <div className="flex-1 min-[480px]:hidden" aria-hidden="true" />
            <div className={STEP_CTA_WRAP_CLASS}>
              {/* A full page load, so the wallets start with this session. */}
              <a href="/feed" onClick={() => clearUserLocalState()} className={PRIMARY_CLASS}>
                Continue to Sigma
              </a>
            </div>
          </>
        ) : (
          <>
            <Heading title="Set a new password" sub="Choose a new password for your account." />
            <form noValidate onSubmit={submit} className="flex flex-1 flex-col min-[480px]:flex-none">
              <div className="flex flex-col gap-2 px-6 pt-7 min-[480px]:px-0">
                <label htmlFor="reset-password" className={LABEL_CLASS}>
                  New password
                </label>
                <PasswordInput
                  id="reset-password"
                  autoFocus
                  placeholder="At least 8 characters"
                  className={cn(PASSWORD_FIELD, error && "border-[#fca5a5]/60")}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  autoComplete="new-password"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "reset-password-error" : undefined}
                />
                <label htmlFor="reset-password-confirm" className={cn(LABEL_CLASS, "pt-3")}>
                  Confirm new password
                </label>
                <PasswordInput
                  id="reset-password-confirm"
                  placeholder="Type it again"
                  className={cn(PASSWORD_FIELD, error && "border-[#fca5a5]/60")}
                  value={confirm}
                  onChange={(e) => {
                    setConfirm(e.target.value);
                    if (error) setError(null);
                  }}
                  autoComplete="new-password"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "reset-password-error" : undefined}
                />
                {error ? (
                  <p id="reset-password-error" role="alert" className={STEP_ERROR_CLASS}>
                    {error}
                  </p>
                ) : null}
              </div>
              <div className="flex-1 min-[480px]:hidden" aria-hidden="true" />
              <div className={STEP_CTA_WRAP_CLASS}>
                <button type="submit" disabled={busy} aria-busy={busy || undefined} className={PRIMARY_CLASS}>
                  {busy ? "Saving…" : "Save new password"}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </main>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordInner />
    </Suspense>
  );
}
