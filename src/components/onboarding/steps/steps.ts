// The profile steps' shared vocabulary: step ids, the props the server page
// hands to ProfileSteps, and the X-connect return codes (no step reads those
// since Connect X moved to the welcome tour's Connected Apps slide, founder
// 2026-12-21; the tour does). No "use client" and no imports with side
// effects, so server components can use the values here (a value exported
// from a "use client" module is only a client reference on the server).
import type { SignInMethod } from "./account";
import type { Inviter } from "./invite";
import type { PlatformId } from "./presets";

export type StepId = "platforms" | "name" | "invite" | "photos" | "bio";

export const STEP_IDS: readonly StepId[] = ["platforms", "name", "invite", "photos", "bio"];

export function isStepId(v: unknown): v is StepId {
  return typeof v === "string" && (STEP_IDS as readonly string[]).includes(v);
}

/** The document title per step (the canvas boards' own titles). */
export const STEP_TITLES: Record<StepId, string> = {
  platforms: "Sigma: platforms you have used",
  name: "Sigma: name and handle",
  invite: "Sigma: who invited you",
  photos: "Sigma: picture and banner",
  bio: "Sigma: bio",
};

/** What /api/x/callback appends on its way back (?x=, with ?x_reason= on
 *  errors). See src/app/api/x/_lib/redirect.ts. */
export type XResultCode = "connected" | "already_linked" | "error";

export interface XResult {
  code: XResultCode;
  reason: string | null;
}

/** The callback's codes, or null. Reason codes are short identifiers; any
 *  other shape is dropped rather than shown. */
export function parseXResult(code: unknown, reason: unknown): XResult | null {
  if (code !== "connected" && code !== "already_linked" && code !== "error") return null;
  const r = typeof reason === "string" && /^[a-z0-9_]{1,40}$/.test(reason) ? reason : null;
  return { code, reason: r };
}

export interface ProfileStepsProps {
  /** "preview" (dev only): nothing is written, every step just moves on. */
  mode?: "live" | "preview";
  /** Where the award sends them after; a safe same-origin path. */
  next: string;
  initialStep?: StepId;
  account: {
    /** The handle the account holds now. */
    username: string;
    /** What the handle field starts with: "" for an account that never
     *  chose one, so a machine-made handle is never kept by a bare Continue. */
    prefillHandle: string;
    displayName: string;
    bio: string;
    avatarUrl: string | null;
    bannerUrl: string | null;
    platforms: PlatformId[];
    /** Whoever brought them, as far as the account knows: the sender of the
     *  invite link they came through, or the name given on an earlier visit. */
    invitedBy: Inviter | null;
    /** No step shows it since Connect X left the steps (2026-12-21). */
    signInMethod: SignInMethod;
  };
}
