"use client";

// NOT MOUNTED since 2026-12-21: Connect X left /onboarding for the welcome
// tour's Connected Apps slide, right after MAXX AI (founder). Nothing imports
// this file; it stays as the record of the step. What follows describes it as
// it was.
//
// Step 2 · "Connect your X" (canvas boards ConnectX and Web-ConnectX). The
// card's first row is how this account signed in (the canvas draws the Google
// row; email, Apple and X read the same way), with the green "signed in"
// badge. Below it, Connect X, or once linked, the "X · Connected" row.
//
// Connect X is the app's existing X link: a full-page trip through
// GET /api/x/connect (signed in, OAuth 2.0 PKCE) that comes back to
// /onboarding with ?x=<result>, and the page reopens this step. That route
// answers a bare 503 when the deployment has no X app, so the button checks
// the server's word first and says so in place instead of leaving the page.
import type { ComponentType } from "react";
import { cn } from "@/lib/utils";
import type { SignInMethod } from "./account";
import { AppleGlyph, CheckIcon, GoogleGlyph, MailGlyph, Spinner, XGlyph } from "./icons";
import { ContinueButton, StepError, StepHeading, StepShell, type StepNav } from "./StepShell";

const METHOD: Record<SignInMethod, { label: string; glyph: ComponentType }> = {
  email: { label: "Email", glyph: MailGlyph },
  google: { label: "Google", glyph: GoogleGlyph },
  apple: { label: "Apple", glyph: AppleGlyph },
  x: { label: "X", glyph: XGlyph },
};

const TILE = "relative flex h-11 w-11 flex-none items-center justify-center rounded-[5.3px] bg-[#1c1c1f]";

export function ConnectXStep({
  nav,
  method,
  connected,
  connecting,
  error,
  onConnect,
  onContinue,
}: {
  nav: StepNav;
  method: SignInMethod;
  connected: boolean;
  connecting: boolean;
  error: string | null;
  onConnect: () => void;
  onContinue: () => void;
}) {
  const m = METHOD[method];
  const Glyph = m.glyph;
  return (
    <StepShell {...nav} footer={<ContinueButton onClick={onContinue} disabled={connecting} />}>
      <div className="pt-[30px]">
        <StepHeading title="Connect your X" sub="Optional. Your X account shows on your Sigma profile." />
      </div>

      <div className="flex flex-col gap-4 pt-7 md:pt-[26px]">
        <div className="flex flex-col gap-[14px] rounded-[22px] border border-[#2c2c31] bg-[#141416] p-[18px]">
          <div className="flex items-center gap-[14px]">
            <span className={TILE}>
              <Glyph />
              <span
                aria-hidden="true"
                className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[#141416] bg-[#4ade80]"
              >
                <CheckIcon size={9} weight={4} />
              </span>
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <div className="text-[16px] font-semibold leading-[normal]">{m.label}</div>
              <div className="text-[14px] font-normal leading-[normal] text-[#a1a1aa]">Signed in</div>
            </div>
          </div>

          {connected ? (
            <div className="flex items-center gap-[14px]">
              <span className={TILE}>
                <XGlyph />
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="text-[16px] font-semibold leading-[normal]">X</div>
                <div className="text-[14px] font-normal leading-[normal] text-[#a1a1aa]">Connected</div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={connecting ? undefined : onConnect}
              aria-disabled={connecting || undefined}
              aria-busy={connecting || undefined}
              className={cn(
                "flex h-14 w-full items-center justify-center gap-2.5 rounded-[18px] border border-[#2c2c31] bg-[#1c1c1f] text-[17px] font-semibold text-white",
                "transition-colors hover:bg-[#232327] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white motion-reduce:transition-none aria-disabled:cursor-progress"
              )}
            >
              {connecting ? <Spinner size={18} /> : <XGlyph />}
              <span>Connect X</span>
            </button>
          )}
        </div>
        {error ? <StepError>{error}</StepError> : null}
      </div>
    </StepShell>
  );
}
