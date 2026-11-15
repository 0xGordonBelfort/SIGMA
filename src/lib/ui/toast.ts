"use client";

// toast — one door to the house bottom-center toast for components that used
// to fall back on window.alert(). A native alert() blocks the whole tab
// (including a live room's audio/video session), looks like a browser error,
// and printed raw API codes like "FORBIDDEN" at people. This re-exports the
// existing plain-DOM toast (flashItemToast) rather than inventing a second
// look, plus the shared "API error body → readable sentence" rule.

export { flashItemToast as toast } from "@/components/launchpad/standardItemActions";

/** The JSON error bodies our routes answer with: a machine `error` code
 *  (sometimes already a sentence) and, on newer routes, a human `detail`. */
export interface ApiErrorBody {
  error?: string;
  detail?: string;
  code?: string;
}

/** Turn an API error body into copy a person can read.
 *  Order: the route's own human `detail` → this caller's map for the machine
 *  code → the code itself ONLY when it already reads as a sentence (contains
 *  a space; e.g. "That handle is already taken.") → the caller's fallback.
 *  A bare SHOUTY_CODE never reaches the screen. */
export function apiErrorMessage(
  data: ApiErrorBody | null | undefined,
  map: Record<string, string>,
  fallback: string
): string {
  const detail = data?.detail?.trim();
  if (detail) return detail;
  const code = data?.error ?? data?.code;
  if (code && map[code]) return map[code];
  if (data?.code && map[data.code]) return map[data.code];
  if (code && /\s/.test(code)) return code;
  return fallback;
}
