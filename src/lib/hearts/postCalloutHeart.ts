// The callout popover's door to a callout's own heart route
// (POST /api/callouts/<id>/heart), the route that awards a diamond to both
// people. Not the cue ledger: a callout's heart is a row of its own.
//
// Only a real Callout row is ever posted. The demo cohort's callouts carry
// "demo-callout-…" ids that match no row, so this door answers for them
// without a request; a caller also says, per callout, whether it is a row at
// all (the popover's `canPersist`).
//
//   200            saved.
//   the server said no (401 signed out, 403 own callout, 404 gone, 429 the
//                  hour's cooldown or a limit): not recorded. The +1 comes off
//                  the numbers so they do not lie; the heart stays lit, because
//                  it is a like and un-lighting it under the finger reads as a
//                  bug. The local stamp stays as well: it is the popover's one
//                  tap gate, and it holds the reward to once an hour.
//   5xx, or no answer: not recorded, and worth another try. The heart, the
//                  numbers and the local stamp are all undone and the reader
//                  is told.
//
// No React and no path alias in this file: tests/remediation runs it as it is,
// with a stand-in fetch.

import { HEART_NOT_SAVED } from "./postCueHeart";

/** True for the demo cohort's callout ids, which match no Callout row. */
export function isDemoCalloutId(id: string): boolean {
  return id.startsWith("demo-callout-");
}

/** The two sentences the holders table already shows for these answers. */
export const OWN_CALLOUT_HEART = "You can't heart your own thesis.";
export const SIGN_IN_TO_HEART = "Sign in to heart a thesis.";

/** What the route said. `status` 0 means no answer arrived at all. */
export type CalloutHeartAnswer =
  | { outcome: "saved"; status: number }
  /** A demo callout: nothing was sent, the heart stays local. */
  | { outcome: "local" }
  | { outcome: "refused"; status: number; error: string | null }
  | { outcome: "failed"; status: number };

export async function postCalloutHeart(
  id: string,
  fetchImpl: typeof fetch = fetch
): Promise<CalloutHeartAnswer> {
  if (isDemoCalloutId(id)) return { outcome: "local" };
  let res: Response;
  try {
    res = await fetchImpl(`/api/callouts/${encodeURIComponent(id)}/heart`, {
      method: "POST",
    });
  } catch {
    return { outcome: "failed", status: 0 };
  }
  if (res.ok) return { outcome: "saved", status: res.status };
  if (res.status >= 500) return { outcome: "failed", status: res.status };
  const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return {
    outcome: "refused",
    status: res.status,
    error: typeof data?.error === "string" ? data.error : null,
  };
}

/** What the popover does with the route's answer. */
export interface CalloutHeartVerdict {
  /** Not recorded: take the tap's +1 off the heart and diamond numbers. */
  undo: boolean;
  /** Whether the heart stays lit. */
  hearted: boolean;
  /** Remove the local stamp, so the heart can be given again. */
  clearStamp: boolean;
  /** The sentence to toast, or null when nothing is said. */
  message: string | null;
}

export function calloutHeartVerdict(answer: CalloutHeartAnswer): CalloutHeartVerdict {
  if (answer.outcome === "saved" || answer.outcome === "local") {
    return { undo: false, hearted: true, clearStamp: false, message: null };
  }
  if (answer.outcome === "failed") {
    return { undo: true, hearted: false, clearStamp: true, message: HEART_NOT_SAVED };
  }
  if (answer.error === "OWN_CALLOUT") {
    return { undo: true, hearted: true, clearStamp: false, message: OWN_CALLOUT_HEART };
  }
  if (answer.status === 401) {
    // The stamp stays, as after every other refusal: it is the popover's one
    // tap gate, so a heart and its reward are given once an hour.
    return { undo: true, hearted: true, clearStamp: false, message: SIGN_IN_TO_HEART };
  }
  // Cooldown, a limit, or a callout that is gone: a like that stays lit.
  return { undo: true, hearted: true, clearStamp: false, message: null };
}
