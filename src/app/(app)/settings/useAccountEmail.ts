"use client";

// Settings → Email, without its looks. The desktop's card (AccountEmailCard.tsx, whose header says
// what a change does and when it counts) and the phone's drawer (components/settings/phone/Email.tsx)
// draw the same one.

import { useState } from "react";

/** `ask` is what the change is sent with: a practice run on the phone hands in one that sends
 *  nothing. */
export function useAccountEmail(initialEmail: string, ask: typeof fetch = fetch) {
  const [email, setEmail] = useState(initialEmail);
  const [draft, setDraft] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Beside `error`: the server's own name for it. Null when it gave none. */
  const [code, setCode] = useState<string | null>(null);

  const dirty = draft.trim().toLowerCase() !== email.trim().toLowerCase();

  async function save() {
    if (!dirty || busy) return;
    setBusy(true);
    setError(null);
    setCode(null);
    setPendingEmail(null);
    try {
      const res = await ask("/api/me/email", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: draft.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCode(typeof data.error === "string" ? data.error : null);
        if (data.error === "EMAIL_IN_USE") {
          throw new Error("That email is already linked to another account.");
        }
        if (data.error === "EMAIL_NOT_ALLOWED") {
          throw new Error("That address can't be used for this account.");
        }
        if (data.error === "RATE_LIMITED") {
          throw new Error("Too many requests — wait a minute and try again.");
        }
        throw new Error(data.error ?? `Update failed (${res.status})`);
      }
      const data = await res.json();
      setEmail(data.email);
      setDraft(data.email);
      setPendingEmail(data.pending ? (data.pendingEmail ?? null) : null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return { email, draft, setDraft, dirty, busy, pendingEmail, error, setError, code, save };
}
