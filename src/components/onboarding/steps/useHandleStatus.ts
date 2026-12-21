"use client";

// Live @handle availability for the Name step: the profile form's logic
// (ProfileSetupForm.tsx), moved here unchanged in behaviour:
//   · GET /api/users/check-handle, 300 ms after the last keystroke;
//   · a sequence guard, bumped FIRST on every change, so a slow reply for an
//     older candidate can never paint a verdict over a newer one;
//   · every negative verdict is the SERVER's sentence (format, reserved list,
//     the admin blacklist, taken), never a client copy of those rules;
//   · a non-OK reply (the route is rate limited) is not a verdict: UNKNOWN,
//     which does not block, because PATCH /api/me checks again on save.
// Added for the canvas: SHORT, the board's "at least 3 characters" line.
import { useEffect, useRef, useState } from "react";

export type HandleStatus =
  | { state: "EMPTY" }
  | { state: "SHORT" }
  | { state: "UNKNOWN" }
  | { state: "CHECKING" }
  | { state: "CURRENT" }
  | { state: "AVAILABLE" }
  | { state: "UNAVAILABLE"; code: string; reason: string };

const HANDLE_DEBOUNCE_MS = 300;

function immediate(candidate: string, current: string): HandleStatus | null {
  if (candidate.length === 0) return { state: "EMPTY" };
  if (candidate === current) return { state: "CURRENT" };
  if (candidate.length < 3) return { state: "SHORT" };
  return null;
}

/** `handle` is the field's value; `current` is the handle the account holds
 *  now (its own handle answers CURRENT without a request). */
export function useHandleStatus(handle: string, current: string) {
  const [status, setStatus] = useState<HandleStatus>(
    () => immediate(handle.trim().toLowerCase(), current) ?? { state: "CHECKING" }
  );
  const seqRef = useRef(0);

  useEffect(() => {
    const seq = ++seqRef.current;
    const candidate = handle.trim().toLowerCase();
    const now = immediate(candidate, current);
    if (now) {
      setStatus(now);
      return;
    }
    setStatus({ state: "CHECKING" });
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/users/check-handle?h=${encodeURIComponent(candidate)}`, {
          cache: "no-store",
        });
        if (seq !== seqRef.current) return;
        if (!res.ok) {
          setStatus({ state: "UNKNOWN" });
          return;
        }
        const data = (await res.json()) as { available?: unknown; reason?: unknown; code?: unknown };
        if (seq !== seqRef.current) return;
        if (data?.available) {
          setStatus(data.reason === "current" ? { state: "CURRENT" } : { state: "AVAILABLE" });
          return;
        }
        setStatus({
          state: "UNAVAILABLE",
          code: typeof data?.code === "string" ? data.code : "",
          reason:
            typeof data?.reason === "string" && data.reason ? data.reason : "That handle isn't available.",
        });
      } catch {
        if (seq !== seqRef.current) return;
        setStatus({ state: "UNKNOWN" });
      }
    }, HANDLE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [handle, current]);

  return [status, setStatus] as const;
}

/** Continue on the Name step: an available handle, the account's own, or one
 *  the check could not answer for (the save re-checks it). */
export function handleAllowsContinue(status: HandleStatus): boolean {
  return status.state === "AVAILABLE" || status.state === "CURRENT" || status.state === "UNKNOWN";
}
