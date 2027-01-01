"use client";

// Who the field names, looked up while it is typed, the way the Name step asks about a
// handle (useHandleStatus.ts): 300 ms after the last keystroke, and only the newest
// answer counts. No answer at all is not a "no": bootstrap looks again when it is kept.
import { useEffect, useRef, useState } from "react";
import { isBlank, names, type Inviter } from "./invite";

export type InviterStatus =
  | { state: "BLANK" }
  | { state: "CHECKING" }
  | { state: "FOUND"; person: Inviter }
  | { state: "NOBODY" }
  | { state: "SELF" }
  | { state: "UNKNOWN" };

const DEBOUNCE_MS = 300;

/** `known`: somebody already looked up, so their own handle needs no request. */
export function useInviter(value: string, known: Inviter | null): InviterStatus {
  const at = (v: string): InviterStatus =>
    isBlank(v) ? { state: "BLANK" } : known && names(v, known) ? { state: "FOUND", person: known } : { state: "CHECKING" };
  const [answer, setAnswer] = useState<{ for: string; status: InviterStatus }>(() => ({ for: value, status: at(value) }));
  const seq = useRef(0);
  // Typed on: the last answer was for something else.
  const status = answer.for === value ? answer.status : at(value);

  useEffect(() => {
    const mine = ++seq.current;
    if (status.state !== "CHECKING") return;
    const say = (next: InviterStatus) => {
      if (mine === seq.current) setAnswer({ for: value, status: next });
    };
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/referrals/validate?ref=${encodeURIComponent(value)}`, { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as { referrer?: Inviter | null; error?: string } | null;
        if (res.ok && body?.referrer) say({ state: "FOUND", person: body.referrer });
        else if (body?.error === "SELF_REFERRAL") say({ state: "SELF" });
        else if (res.status === 404) say({ state: "NOBODY" });
        else say({ state: "UNKNOWN" });
      } catch {
        say({ state: "UNKNOWN" });
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
    // `status` follows from these two.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, known]);

  return status;
}

/** Continue: somebody was found, nobody is named, or nobody could be asked. */
export function inviteAllowsContinue(status: InviterStatus): boolean {
  return status.state === "FOUND" || status.state === "BLANK" || status.state === "UNKNOWN";
}
