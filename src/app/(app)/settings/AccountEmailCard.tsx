"use client";

// Account email management. PATCH /api/me/email only REQUESTS the change:
// Supabase mails a confirmation link and the current address stays in force
// until it is followed. So on success the field snaps back to the current
// address and a notice names the pending one — never "Updated". The request
// itself is useAccountEmail.ts.

import { useEffect, useState } from "react";
import { Check, Loader2, Mail } from "lucide-react";
import { useAccountEmail } from "./useAccountEmail";

export function AccountEmailCard({
  initialEmail,
}: {
  initialEmail: string;
}) {
  const { draft, setDraft, dirty, busy, pendingEmail, error, setError, save } = useAccountEmail(initialEmail);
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
  }, [setError]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="space-y-3"
    >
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
