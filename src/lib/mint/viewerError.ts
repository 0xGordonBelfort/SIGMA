// Client-safe viewer copy for collection create / mint errors.
//
// Founder 2026-11-12: no raw internals reach the client — and that includes
// what a component prints. Two rules, enforced here so components cannot
// drift:
//   1. A route's `error` field is a MACHINE CODE ("RPC_NOT_CONFIGURED",
//      "SOLD_OUT"). It is never shown. A route's `message` is viewer copy
//      (pinned server-side by verify-viewer-copy §H); when it is missing, a
//      known code maps to copy below and anything else gets the fallback.
//   2. A thrown error is shown only when it is a ViewerError — one whose
//      message was written as viewer copy where it was constructed (the
//      NftPathError class in nftCoreClient extends it). Anything else is a
//      raw exception (wallet adapter, RPC, fetch): it goes to the console and
//      the viewer gets the fallback.
//
// Pinned by scripts/verify-viewer-copy.ts §I.

/** An error whose message is viewer copy by construction. */
export class ViewerError extends Error {
  readonly viewerCopy = true as const;
}

export const TRY_AGAIN_COPY = "Something went wrong — try again shortly.";

/** Copy for the codes a collection route sends without a message. */
const CODE_COPY: Record<string, string> = {
  UNAUTHORIZED: "Sign in to continue.",
  FORBIDDEN: "Only the creator can do that.",
  NOT_YOURS: "Only the creator can do that.",
  NOT_FOUND: "This collection couldn't be found.",
  SOLD_OUT: "Every item in this drop is minted.",
  RATE_LIMITED: "Too many tries — wait a minute and try again.",
  INVALID_BODY: "Something in the form isn't right — check it and try again.",
};

/** What to show for a failed route response: its `message`, or copy for a
 *  known code, or `fallback`. Never the code itself. */
export function responseErrorCopy(
  data: { error?: unknown; message?: unknown } | null | undefined,
  fallback: string
): string {
  if (typeof data?.message === "string" && data.message.trim()) return data.message;
  const code = typeof data?.error === "string" ? data.error : "";
  return CODE_COPY[code] ?? fallback;
}

/** What to show for a thrown error: a ViewerError's own message, otherwise
 *  `fallback` — the raw text is logged, never displayed. */
export function thrownErrorCopy(e: unknown, fallback: string): string {
  if (e instanceof Error && (e as { viewerCopy?: unknown }).viewerCopy === true && e.message.trim()) return e.message;
  console.error("[collections] ", e);
  return fallback;
}
