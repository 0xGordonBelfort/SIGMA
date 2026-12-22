"use client";

// /signin: "Continue with email", then "Check your email" (the design's
// Email and Code steps). Founder, 2026-12-20: email sign-in is a 6-digit
// code; the same code signs in an existing account or creates a new one, and
// works in any browser (a link works only in the one that asked for it).
//
//   Send code  → supabase.auth.signInWithOtp({ email, shouldCreateUser })
//   Continue   → supabase.auth.verifyOtp({ email, token, type: "email" })
//              → record the consent agreed on the front screen
//                (POST /api/me/consent) → a FULL page load to `next`, so the
//                Privy wallets start with the new session.
//
// The address stays in this component (and the tab's sessionStorage, for a
// reload on the code step), never in the URL. The request names no return
// address (founder, 2026-12-21: a code, never a link). A link that still
// arrives, from an older email or the project's template, comes back through
// the site root to /auth/callback without this tab's agreement, so /consent
// asks for it after sign-in; one that fails lands here with ?link=expired.

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import {
  CIRCLE_CLASS,
  FIELD_CLASS,
  LABEL_CLASS,
  PRIMARY_CLASS,
  PRIMARY_DISABLED_CLASS,
  STEP_COLUMN_CLASS,
  STEP_CTA_WRAP_CLASS,
  STEP_ERROR_CLASS,
  STEP_H1_CLASS,
  STEP_STATUS_CLASS,
  STEP_SUB_CLASS,
} from "./tokens";
import { ChevronLeftGlyph } from "./icons";
import { SigninHeader } from "./SigninLockup";
import { bindAgreementToEmail, takeAgreementForEmail } from "./consentCookie";
import { forgetEmailStep, readEmailStep, saveEmailStep } from "./emailStepStore";
import { frontHref } from "./signinParams";

const CODE_LENGTH = 6;
const EMPTY_CODE: string[] = Array.from({ length: CODE_LENGTH }, () => "");
const RESEND_COOLDOWN_MS = 30_000;
/** How long a reload on the code step comes back to it. */
const RESTORE_MS = 30 * 60_000;
/** Supabase's default code lifetime; used only to word an error. */
const CODE_LIFETIME_MS = 60 * 60_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;


type Step = "email" | "code";
type Busy = "send" | "resend" | "verify" | null;

/** The fields of a Supabase auth error this screen reads. */
interface AuthErrorLike {
  message?: string;
  code?: string;
  status?: number;
  name?: string;
}

function isNetworkError(err: AuthErrorLike): boolean {
  return err.name === "AuthRetryableFetchError" || err.status === 0;
}

/** Supabase's per-address limit ("…only request this after 42 seconds."). */
function waitSeconds(err: AuthErrorLike): number | null {
  const m = /after (\d+) seconds?/i.exec(err.message ?? "");
  return m ? Math.max(1, Number(m[1])) : null;
}

function sendErrorText(err: AuthErrorLike): string {
  if (isNetworkError(err)) return "Couldn’t reach Sigma. Check your connection and try again.";
  switch (err.code) {
    case "over_email_send_rate_limit":
      // Supabase's built-in sender allows only a few emails an hour, for the
      // whole site.
      return "Sigma has sent too many sign-in emails in the last hour. Please try again a little later.";
    case "over_request_rate_limit":
      return "Too many tries from this network. Please wait a few minutes and try again.";
    case "email_address_invalid":
    case "validation_failed":
      return "That email address doesn’t look right.";
    case "email_address_not_authorized":
      return "Sign-in emails can’t be sent to that address.";
    case "signup_disabled":
      return "New accounts can’t be created right now.";
    case "otp_disabled":
    case "email_provider_disabled":
    case "captcha_failed":
      return "Email sign-in isn’t available right now. Please try again later.";
  }
  if (err.status === 429) {
    return "Sigma has sent too many sign-in emails in the last hour. Please try again a little later.";
  }
  return "Couldn’t send the code. Please try again.";
}

function verifyErrorText(err: AuthErrorLike, sentAt: number | null): string {
  if (isNetworkError(err)) return "Couldn’t reach Sigma. Check your connection and try again.";
  if (err.code === "otp_expired") {
    // Supabase answers the same for a wrong code and an old one.
    return sentAt !== null && Date.now() - sentAt > CODE_LIFETIME_MS
      ? "That code has expired. Tap Resend code for a new one."
      : "That code isn’t right. Check the latest email and try again.";
  }
  if (err.status === 429 || err.code === "over_request_rate_limit") {
    return "Too many tries. Please wait a few minutes, then try again.";
  }
  return "Couldn’t check the code. Please try again.";
}

/** Drops ?link=expired from the address once a code has gone out, so a
 *  reload or Back doesn't bring the failed-link line back. */
function stripLinkParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("link")) return;
  url.searchParams.delete("link");
  // null, not history.state: that keeps Next's router in step (15.5).
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

interface EmailCodeFlowProps {
  next: string;
  referrer: string | null;
  /** Arrived from an emailed link that couldn't sign the person in. */
  linkExpired?: boolean;
}

export function EmailCodeFlow({ next, referrer, linkExpired = false }: EmailCodeFlowProps) {
  const [step, setStep] = useState<Step>("email");
  /** The failed-link line: shown on arrival, gone once a code is out. */
  const [linkNotice, setLinkNotice] = useState(linkExpired);
  /** What is typed in the email field. */
  const [emailInput, setEmailInput] = useState("");
  /** The address the current code went to. */
  const [email, setEmail] = useState("");
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [digits, setDigits] = useState<string[]>(EMPTY_CODE);
  const [busy, setBusy] = useState<Busy>(null);
  const busyRef = useRef<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(0);
  /** Signed in: leaving for `next`. */
  const [done, setDone] = useState(false);
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  /** Bumped to move focus to the first box once the boxes have re-rendered. */
  const [focusFirst, setFocusFirst] = useState(0);

  function setBusyState(b: Busy) {
    busyRef.current = b;
    setBusy(b);
  }

  // A reload on the code step (often a phone browser reloading the tab after
  // the mail app) comes back to the code boxes.
  useEffect(() => {
    const saved = readEmailStep();
    if (!saved) return;
    if (Date.now() - saved.sentAt > RESTORE_MS) {
      forgetEmailStep();
      return;
    }
    setEmailInput(saved.email);
    setEmail(saved.email);
    setSentAt(saved.sentAt);
    setCooldownUntil(saved.sentAt + RESEND_COOLDOWN_MS);
    setStep("code");
    setLinkNotice(false);
    stripLinkParam();
  }, []);

  // The resend countdown.
  useEffect(() => {
    setNow(Date.now());
    if (cooldownUntil <= Date.now()) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= cooldownUntil) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldownUntil]);

  // Restored from the back-forward cache (Back after signing in, say): load
  // it fresh, so the server can send a signed-in visitor on.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  useEffect(() => {
    if (focusFirst === 0) return;
    const first = boxes.current[0];
    first?.focus();
    first?.select();
  }, [focusFirst]);

  const secondsLeft = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const coolingDown = secondsLeft > 0;
  const complete = digits.every((d) => d !== "");

  function focusBox(i: number) {
    const el = boxes.current[Math.max(0, Math.min(CODE_LENGTH - 1, i))];
    el?.focus();
    el?.select();
  }

  function showCodeStep(addr: string, at: number) {
    setEmail(addr);
    setSentAt(at);
    setDigits(EMPTY_CODE);
    setStep("code");
    setLinkNotice(false);
    stripLinkParam();
    saveEmailStep({ email: addr, sentAt: at });
  }

  async function sendCode(addr: string, kind: "send" | "resend") {
    if (busyRef.current) return;
    setBusyState(kind);
    setError(null);
    setStatus(null);
    const { error: err } = await createClient().auth.signInWithOtp({
      email: addr,
      // A code, never a link (founder, 2026-12-21): no emailRedirectTo, so
      // nothing in the request points a link anywhere. Supabase's /otp is the
      // only email sign-in endpoint; the email's content (the 6-digit
      // {{ .Token }}) and the code's length are the project's settings.
      options: {
        // New people sign up with the same code; without it /otp refuses
        // an address that has no account yet.
        shouldCreateUser: true,
        // Stored on a NEW account only, where the referral is attributed
        // from, as the old sign-up did.
        ...(referrer ? { data: { referrer } } : {}),
      },
    });
    setBusyState(null);
    if (err) {
      const wait = waitSeconds(err);
      if (wait !== null) {
        // A code went to this address moments ago: it still works. Unless
        // the person is here because that email's link didn't work: the link
        // has most likely used the code up, so they wait for a new one.
        bindAgreementToEmail(addr);
        setCooldownUntil(Date.now() + wait * 1000);
        if (kind === "send" && !linkNotice) {
          showCodeStep(addr, Date.now());
          setStatus("We sent a code to this address a moment ago. Enter it below.");
        } else {
          setError(`You can ask for a new code in ${wait} seconds.`);
        }
        return;
      }
      setError(sendErrorText(err));
      return;
    }
    bindAgreementToEmail(addr);
    const at = Date.now();
    setCooldownUntil(at + RESEND_COOLDOWN_MS);
    if (kind === "send") {
      showCodeStep(addr, at);
    } else {
      setSentAt(at);
      saveEmailStep({ email: addr, sentAt: at });
      setDigits(EMPTY_CODE);
      setStatus("We sent a new code.");
      setFocusFirst((n) => n + 1);
    }
  }

  function onSend(e: FormEvent) {
    e.preventDefault();
    const addr = emailInput.trim().toLowerCase();
    if (!EMAIL_RE.test(addr)) {
      setError("Enter a valid email address.");
      return;
    }
    // Back from the code step to the same address: the code already sent
    // still works, and a resend would only hit the wait.
    if (addr === email && sentAt !== null && Date.now() < cooldownUntil) {
      setError(null);
      setStatus(null);
      showCodeStep(addr, sentAt);
      return;
    }
    void sendCode(addr, "send");
  }

  function backToEmail() {
    if (busyRef.current === "verify") return;
    setStep("email");
    setDigits(EMPTY_CODE);
    setError(null);
    setStatus(null);
    forgetEmailStep();
  }

  async function finishSignIn() {
    // First: the sweep below clears this tab's `sigma:` keys, its agreement
    // mark among them. Uses the agreement up, whatever it answers.
    const agreement = takeAgreementForEmail(email);
    forgetEmailStep();
    // A new sign-in may be a different person from whoever last used this
    // browser: their per-user state must not carry over (as before).
    clearUserLocalState();
    if (agreement) {
      try {
        // With the sheet's optional third row (Robinhood equities) when it
        // was ticked: one write, nothing more to wait for.
        await fetch("/api/me/consent", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            agreement.equities ? { via: "signin", equities: true } : { via: "signin" }
          ),
          credentials: "same-origin",
        });
      } catch {
        // Not recorded: the one-time consent page asks instead.
      }
    }
    // A full page load, so the Privy wallets start with the new session.
    window.location.replace(next);
  }

  async function verify(code: string) {
    if (busyRef.current || code.length !== CODE_LENGTH) return;
    setBusyState("verify");
    setError(null);
    setStatus(null);
    const { error: err } = await createClient().auth.verifyOtp({
      email,
      token: code,
      type: "email",
    });
    if (err) {
      setBusyState(null);
      setError(verifyErrorText(err, sentAt));
      setDigits(EMPTY_CODE);
      setFocusFirst((n) => n + 1);
      return;
    }
    setDone(true);
    await finishSignIn();
  }

  /** Put `chars` into the boxes from `from`; submit once all six are in. */
  function fillFrom(from: number, chars: string) {
    const nextDigits = [...digits];
    let i = from;
    for (const ch of chars) {
      if (i >= CODE_LENGTH) break;
      nextDigits[i] = ch;
      i += 1;
    }
    setDigits(nextDigits);
    setError(null);
    if (nextDigits.every((d) => d !== "")) {
      void verify(nextDigits.join(""));
    } else {
      focusBox(i);
    }
  }

  function onBoxChange(i: number, raw: string) {
    let got = raw.replace(/\D/g, "");
    if (!got) {
      const nextDigits = [...digits];
      nextDigits[i] = "";
      setDigits(nextDigits);
      return;
    }
    // Typed into a box that already held a digit: keep the new one.
    const prev = digits[i];
    if (got.length === 2 && prev && got.includes(prev)) {
      got = got[0] === prev ? got[1] : got[0];
    }
    // A whole code at once (the keyboard's one-time-code suggestion).
    if (got.length >= CODE_LENGTH) {
      fillFrom(0, got.slice(0, CODE_LENGTH));
      return;
    }
    fillFrom(i, got);
  }

  function onBoxKeyDown(i: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !digits[i] && i > 0) {
      e.preventDefault();
      const nextDigits = [...digits];
      nextDigits[i - 1] = "";
      setDigits(nextDigits);
      focusBox(i - 1);
    } else if (e.key === "ArrowLeft" && i > 0) {
      e.preventDefault();
      focusBox(i - 1);
    } else if (e.key === "ArrowRight" && i < CODE_LENGTH - 1) {
      e.preventDefault();
      focusBox(i + 1);
    }
  }

  function onBoxPaste(i: number, e: ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "");
    e.preventDefault();
    if (!pasted) return;
    fillFrom(pasted.length >= CODE_LENGTH ? 0 : i, pasted.slice(0, CODE_LENGTH));
  }

  function onContinue(e: FormEvent) {
    e.preventDefault();
    if (complete) void verify(digits.join(""));
  }

  const back = (
    <div className="px-5 pt-4 min-[480px]:p-0">
      {step === "email" ? (
        <Link href={frontHref(next, referrer)} aria-label="Back" className={CIRCLE_CLASS}>
          <ChevronLeftGlyph />
        </Link>
      ) : (
        <button type="button" onClick={backToEmail} aria-label="Back" className={CIRCLE_CLASS}>
          <ChevronLeftGlyph />
        </button>
      )}
    </div>
  );

  // The CTA is pinned to the bottom on phones and follows the content on the
  // web, as in the design.
  const ctaWrap = STEP_CTA_WRAP_CLASS;

  return (
    <main className={cn(inter.className, "flex min-h-[100dvh] flex-col bg-black text-white antialiased")}>
      <SigninHeader href={frontHref(next, referrer)} />
      <div className={STEP_COLUMN_CLASS}>
        {back}

        {step === "email" ? (
          <>
            <div className="flex flex-col gap-2.5 px-6 pt-7 min-[480px]:px-0">
              <h1 className={STEP_H1_CLASS}>Continue with email</h1>
              <p className={STEP_SUB_CLASS}>
                We send you a code. The same code signs you in or creates your account.
              </p>
              {linkNotice ? (
                <p role="status" className={cn(STEP_STATUS_CLASS, "pt-2")}>
                  That sign-in link didn’t work. Enter your email and we’ll send you a 6-digit code.
                </p>
              ) : null}
            </div>
            <form noValidate onSubmit={onSend} className="flex flex-1 flex-col min-[480px]:flex-none">
              <div className="flex flex-col gap-2 px-6 pt-7 min-[480px]:px-0">
                <label htmlFor="signin-email" className={LABEL_CLASS}>
                  Email
                </label>
                <input
                  id="signin-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus
                  placeholder="you@example.com"
                  value={emailInput}
                  onChange={(e) => {
                    setEmailInput(e.target.value);
                    if (error) setError(null);
                  }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "signin-email-error" : undefined}
                  className={cn(FIELD_CLASS, "font-normal", error && "border-[#fca5a5]/60")}
                />
                {error && (
                  <p id="signin-email-error" role="alert" className={STEP_ERROR_CLASS}>
                    {error}
                  </p>
                )}
              </div>
              <div className="flex-1 min-[480px]:hidden" aria-hidden="true" />
              <div className={ctaWrap}>
                <button
                  type="submit"
                  disabled={busy !== null}
                  aria-busy={busy === "send" ? true : undefined}
                  className={PRIMARY_CLASS}
                >
                  {busy === "send" ? "Sending…" : "Send code"}
                </button>
              </div>
            </form>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2.5 px-6 pt-7 min-[480px]:px-0">
              <h1 className={STEP_H1_CLASS}>Check your email</h1>
              <p id="signin-code-hint" className={cn(STEP_SUB_CLASS, "[overflow-wrap:anywhere]")}>
                Enter the 6-digit code we sent to {email}.
              </p>
            </div>
            <form noValidate onSubmit={onContinue} className="flex flex-1 flex-col min-[480px]:flex-none">
              <div
                role="group"
                aria-labelledby="signin-code-hint"
                className="flex justify-between gap-2 px-6 pt-7 min-[480px]:gap-2.5 min-[480px]:px-0"
              >
                {digits.map((d, i) => (
                  <input
                    key={i}
                    ref={(el) => {
                      boxes.current[i] = el;
                    }}
                    aria-label={`Digit ${i + 1}`}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete={i === 0 ? "one-time-code" : "off"}
                    autoFocus={i === 0}
                    value={d}
                    disabled={busy === "verify"}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => onBoxChange(i, e.target.value)}
                    onKeyDown={(e) => onBoxKeyDown(i, e)}
                    onPaste={(e) => onBoxPaste(i, e)}
                    aria-invalid={error ? true : undefined}
                    className={cn(
                      "h-[58px] min-w-0 max-w-[48px] flex-1 basis-0 rounded-[14px] border bg-[#141416] text-center text-[24px] font-bold text-white caret-white transition focus:border-white focus:outline-none disabled:opacity-60 min-[480px]:h-16 min-[480px]:max-w-[56px]",
                      error ? "border-[#fca5a5]/60" : "border-[#2c2c31]"
                    )}
                  />
                ))}
              </div>
              {error && (
                <p role="alert" className={cn(STEP_ERROR_CLASS, "px-6 pt-3 min-[480px]:px-0")}>
                  {error}
                </p>
              )}
              {status && !error && (
                <p role="status" className={cn(STEP_STATUS_CLASS, "px-6 pt-3 min-[480px]:px-0")}>
                  {status}
                </p>
              )}
              <div className="px-6 pt-[18px] min-[480px]:px-0">
                <button
                  type="button"
                  onClick={() => void sendCode(email, "resend")}
                  disabled={coolingDown || busy !== null}
                  className={cn(
                    "inline-flex min-h-[44px] items-center rounded-[4px] text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                    coolingDown || busy !== null
                      ? "cursor-default text-[#a1a1aa]"
                      : "text-white underline underline-offset-2"
                  )}
                >
                  {busy === "resend"
                    ? "Sending…"
                    : coolingDown
                      ? `Resend code in ${secondsLeft}s`
                      : "Resend code"}
                </button>
              </div>
              <div className="flex-1 min-[480px]:hidden" aria-hidden="true" />
              <div className={ctaWrap}>
                <button
                  type="submit"
                  disabled={!complete || busy !== null}
                  aria-busy={busy === "verify" ? true : undefined}
                  className={complete || busy === "verify" ? PRIMARY_CLASS : PRIMARY_DISABLED_CLASS}
                >
                  {done ? "Signing in…" : busy === "verify" ? "Checking…" : "Continue"}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
