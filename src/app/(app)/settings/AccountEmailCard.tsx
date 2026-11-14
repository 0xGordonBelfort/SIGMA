"use client";

// Account email management. PATCH /api/me/email only REQUESTS the change:
// Supabase mails a confirmation link and the current address stays in force
// until it is followed. So on success the field snaps back to the current
// address and a notice names the pending one — never "Updated".

import { useEffect, useState } from "react";
import { Check, Loader2, Mail } from "lucide-react";

export function AccountEmailCard({
  initialEmail,
}: {
  initialEmail: string;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [draft, setDraft] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Landing notice from /auth/callback after an email-change link
  // (?email_change=pending|confirmed|error). Read once on mount.
  const [landing, setLanding] = useState<string | null>(null);
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("email_change");
    if (v === "pending") {
      setLanding(
        "Link accepted. If we also emailed your other address, confirm that link too to finish the change."
      );
    } else if (v === "confirmed") {
      setLanding(
        "Email change confirmed. It can take a moment to show here — refresh if the address above hasn't updated."
      );
    } else if (v === "error") {
      setError(
        "That confirmation link expired or was already used — request the change again."
      );
    }
  }, []);

  const dirty = draft.trim().toLowerCase() !== email.trim().toLowerCase();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    setError(null);
    setPendingEmail(null);
    try {
      const res = await fetch("/api/me/email", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: draft.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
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

  return (
    <form onSubmit={save} className="space-y-3">
      <p className="text-sm text-ink-300">
        The email linked to your account. Used for sign-in, billing
        receipts, and important subscription notifications.
      </p>
      <label className="block">
        <span className="text-xs uppercase font-bold tracking-wider text-ink-400">
          Email address
        </span>
        <div className="mt-1 flex items-center gap-2 rounded-xl border border-ink-600 bg-ink-900/40 focus-within:border-white transition px-3 h-11">
          <Mail size={14} className="text-ink-400 shrink-0" />
          <input
            type="email"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="you@domain.com"
            className="flex-1 bg-transparent outline-none text-sm placeholder:text-ink-500"
            autoComplete="email"
          />
        </div>
      </label>
      {error && <div className="text-xs text-red-400">{error}</div>}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={!dirty || busy}
          className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-white text-black text-sm font-bold hover:bg-ink-200 transition disabled:opacity-50"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : null}
          Update email
        </button>
      </div>
      {landing && !pendingEmail && (
        <div className="text-xs text-green-400 inline-flex items-start gap-1">
          <Check size={12} className="mt-0.5 shrink-0" />
          <span>{landing}</span>
        </div>
      )}
      {pendingEmail && (
        <div className="text-xs text-green-400 inline-flex items-start gap-1">
          <Check size={12} className="mt-0.5 shrink-0" />
          <span>
            Check your inbox: we sent a confirmation link for {pendingEmail}.
            Your current address stays active until you confirm.
          </span>
        </div>
      )}
    </form>
  );
}
