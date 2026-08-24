"use client";

// postCallout — THE client-side submit for POST /api/callouts.
//
// Every 📣 Call trigger used to carry its own copy of this roundtrip
// (MarketEngagementRow, TradeViewV2's TokenHeader, CreateCalloutComposer),
// and they drifted: one of them forgot to push the 429's remaining time into
// the shared cooldown store, leaving every other Call button on screen live
// after the server had already refused. That sync now happens in exactly one
// place — here — on BOTH outcomes:
//
//   • success → start the full 6h countdown
//   • 429     → adopt the server's authoritative remaining time
//
// Failure contract, chosen to fit the quote-first composer:
//   • cooldown  → resolves { ok: false } so the caller can close cleanly and
//                 show a countdown. It is NOT retryable, so it must not read
//                 as a composer error.
//   • anything else (non-2xx, network, bad JSON) → THROWS. MarketQuoteComposer
//     keeps itself open with the user's thesis intact on a rejected submit,
//     which is the whole point of writing the thesis first.

import {
  CALLOUT_BASE_REWARD,
  CALLOUT_COOLDOWN_MS,
} from "@/lib/launchpad/callouts";
import { setCalloutCooldown } from "@/lib/launchpad/useCalloutCooldown";

export interface PostCalloutInput {
  subjectKind: "TOKEN" | "MARKET";
  /** mint (TOKEN) or PredictionMarket id (MARKET). */
  subjectId: string;
  subjectName?: string;
  /** The caller's thesis, written BEFORE the call is recorded. Empty/blank
   *  is omitted from the body — the route stores `quote || null`. */
  quote?: string;
  /** MARKET calls: the side taken + the side's price (¢, 1–99) at call
   *  time — persisted so by-market reads render real YES/NO rows. */
  side?: "YES" | "NO";
  priceCents?: number;
}

export type PostCalloutResult =
  | { ok: true; calloutId: string | null; reward: number }
  | { ok: false; reason: "COOLDOWN"; remainingMs: number };

/** Build the exact JSON body POST /api/callouts receives. Exported so a
 *  surface can log/inspect the payload without sending it. */
export function calloutRequestBody(input: PostCalloutInput) {
  const quote = input.quote?.trim();
  const priceCents =
    input.priceCents != null &&
    Number.isInteger(input.priceCents) &&
    input.priceCents >= 1 &&
    input.priceCents <= 99
      ? input.priceCents
      : undefined;
  return {
    subjectKind: input.subjectKind,
    subjectId: input.subjectId,
    ...(input.subjectName ? { subjectName: input.subjectName } : {}),
    ...(quote ? { quote } : {}),
    ...(input.subjectKind === "MARKET" && input.side
      ? { side: input.side }
      : {}),
    ...(input.subjectKind === "MARKET" && priceCents != null
      ? { priceCents }
      : {}),
  };
}

export async function postCallout(
  input: PostCalloutInput
): Promise<PostCalloutResult> {
  let res: Response;
  try {
    res = await fetch("/api/callouts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(calloutRequestBody(input)),
    });
  } catch {
    throw new Error("Network error — try again.");
  }

  if (res.status === 429) {
    const data = (await res.json().catch(() => ({}))) as {
      remainingMs?: number;
    };
    const remainingMs =
      typeof data.remainingMs === "number" && data.remainingMs > 0
        ? data.remainingMs
        : CALLOUT_COOLDOWN_MS;
    setCalloutCooldown(remainingMs);
    return { ok: false, reason: "COOLDOWN", remainingMs };
  }

  if (res.status === 401) {
    // No session — the honest message, not a generic retry prompt.
    throw new Error("Sign in to make a call.");
  }

  if (!res.ok) throw new Error("Couldn't record your call — try again.");

  const data = (await res.json().catch(() => ({}))) as {
    calloutId?: string;
    reward?: number;
  };
  setCalloutCooldown(CALLOUT_COOLDOWN_MS);
  return {
    ok: true,
    calloutId: data.calloutId ?? null,
    reward: typeof data.reward === "number" ? data.reward : CALLOUT_BASE_REWARD,
  };
}
