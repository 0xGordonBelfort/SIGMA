"use client";

// The frame every profile step shares, from the approved canvas (gen.py
// ob_header, dots, heading, w_ob):
//   · phone (below md): the round Back / "Your profile" / round × header at
//     16px 20px, the step at 24px sides, and the dots + Continue block pinned
//     to the bottom (padding 0 24 34) by a flexible gap;
//   · web (md and up): the Sigma lockup top right (padding 18 26, 40 tall),
//     then one 480px column, 8px down, whose dots + Continue follow the
//     content 36px below instead of pinning.
// Back is a spacer on the first step; × is a spacer where a step cannot be
// skipped (the @handle step: founder, 2026-12-20, "Handle required").
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { inter } from "@/lib/fonts/inter";
import {
  CIRCLE_CLASS,
  PRIMARY_CLASS,
  PRIMARY_DISABLED_CLASS,
} from "@/components/signin/tokens";
import { ChevronIcon, CloseIcon, Spinner } from "./icons";
import { SigninLockup } from "@/components/signin/SigninLockup";

// Locked buttons use aria-disabled, not disabled: a disabled button drops
// keyboard focus to the page, and the × that starts finishing is focused.
const CIRCLE = cn(
  CIRCLE_CLASS,
  "text-white motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
);

/** Where a step sits and where its round buttons go; ProfileSteps builds it. */
export interface StepNav {
  /** 1-based position, for the dots. */
  index: number;
  count: number;
  onBack?: () => void;
  onSkip?: () => void;
  navDisabled?: boolean;
  /** Move focus to the step's heading when it appears (every step after the
   *  first one shown), so a screen reader hears the new step. */
  focusHeading?: boolean;
}

export function StepShell({
  index,
  count,
  onBack,
  onSkip,
  navDisabled = false,
  focusHeading = false,
  footer,
  children,
}: StepNav & {
  /** Under the dots: the step's Continue (and its status line). */
  footer: ReactNode;
  /** The heading and the step's own content. */
  children: ReactNode;
}) {
  const columnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusHeading) return;
    window.scrollTo(0, 0);
    columnRef.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [focusHeading]);

  return (
    <div className={cn(inter.className, "flex min-h-[100dvh] flex-col bg-black text-white antialiased")}>
      <header className="hidden items-center justify-end px-[26px] py-[18px] md:flex">
        <SigninLockup height={40} />
      </header>
      <main className="flex flex-1 justify-center md:px-6 md:pb-12 md:pt-2">
        <div ref={columnRef} className="flex w-full max-w-[480px] flex-col">
          <div className="flex items-center justify-between px-5 pt-[max(16px,env(safe-area-inset-top))] md:px-0 md:pt-0">
            {onBack ? (
              <button
                type="button"
                aria-label="Back"
                aria-disabled={navDisabled || undefined}
                onClick={navDisabled ? undefined : onBack}
                className={CIRCLE}
              >
                <ChevronIcon />
              </button>
            ) : (
              <span aria-hidden="true" className="h-12 w-12 flex-none" />
            )}
            <p className="text-[17px] font-semibold">Your profile</p>
            {onSkip ? (
              <button
                type="button"
                aria-label="Skip"
                aria-disabled={navDisabled || undefined}
                onClick={navDisabled ? undefined : onSkip}
                className={CIRCLE}
              >
                <CloseIcon />
              </button>
            ) : (
              <span aria-hidden="true" className="h-12 w-12 flex-none" />
            )}
          </div>

          <div className="flex flex-col px-6 md:px-0">{children}</div>

          <div className="mt-auto flex flex-col gap-[18px] px-6 pb-[max(34px,env(safe-area-inset-bottom))] pt-6 md:mt-0 md:px-0 md:pb-0 md:pt-9">
            <StepDots index={index} count={count} />
            {footer}
          </div>
        </div>
      </main>
    </div>
  );
}


/** Five (or four) dots in a pill: done and current white, the rest #3f3f46. */
export function StepDots({ index, count }: { index: number; count: number }) {
  const w = count * 8 + (count - 1) * 10;
  return (
    <div className="flex self-center rounded-[16px] bg-[#141416] px-[14px] py-[10px]">
      <svg width={w} height={8} viewBox={`0 0 ${w} 8`} role="img" aria-label={`Step ${index} of ${count}`}>
        {Array.from({ length: count }, (_, k) => (
          <circle key={k} cx={4 + k * 18} cy={4} r={4} fill={k < index ? "#ffffff" : "#3f3f46"} />
        ))}
      </svg>
    </div>
  );
}

/** The step heading: 30px (28px on the name and picture steps), the 16px
 *  grey line 10px below it. Focusable by script only, for step changes. */
export function StepHeading({ title, sub, size = 30 }: { title: string; sub?: string; size?: 28 | 30 }) {
  return (
    <div className="flex flex-col gap-2.5">
      <h1
        tabIndex={-1}
        className={cn(
          size === 30 ? "text-[30px]" : "text-[28px]",
          "font-bold leading-[1.15] tracking-[-0.02em] focus:outline-none"
        )}
      >
        {title}
      </h1>
      {sub ? <p className="text-[16px] font-normal leading-[23px] text-[#a1a1aa]">{sub}</p> : null}
    </div>
  );
}

/** The 56px green Continue. Disabled draws the canvas's grey button; busy
 *  keeps the green with a spinner and ignores presses (aria-disabled, so it
 *  keeps keyboard focus; the step's handler refuses re-entry too). Pass
 *  `form` to make it the submit button of a form in the step (Enter in a
 *  field). */
export function ContinueButton({
  onClick,
  disabled = false,
  busy = false,
  form,
  label = "Continue",
}: {
  onClick?: () => void;
  disabled?: boolean;
  busy?: boolean;
  form?: string;
  label?: string;
}) {
  return (
    <>
      {disabled && !busy ? (
        <button type="button" disabled aria-disabled="true" className={PRIMARY_DISABLED_CLASS}>
          {label}
        </button>
      ) : (
        <button
          type={form ? "submit" : "button"}
          form={form}
          onClick={busy ? (e) => e.preventDefault() : form ? undefined : onClick}
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          className={cn(
            PRIMARY_CLASS,
            "aria-disabled:cursor-progress motion-reduce:transition-none motion-reduce:active:scale-100"
          )}
        >
          {busy ? <Spinner /> : null}
          {label}
        </button>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {busy ? "Saving…" : ""}
      </span>
    </>
  );
}

/** An error after an action: the canvas's #fca5a5, announced. */
export function StepError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-[14px] font-normal leading-[20px] text-[#fca5a5]">
      {children}
    </p>
  );
}
