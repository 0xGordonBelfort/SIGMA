"use client";

// Account email management. Users can update the email tied to their
// account; we PATCH /api/me/email and surface the new value back into
// the field on success. Treats the existing email as the placeholder
// state so users can confirm what's currently linked at a glance.

import { useState } from "react";
import { Check, Loader2, Mail } from "lucide-react";

export function AccountEmailCard({
  initialEmail,
}: {
  initialEmail: string;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [draft, setDraft] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = draft.trim().toLowerCase() !== email.trim().toLowerCase();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    setError(null);
    setSaved(false);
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
        throw new Error(data.error ?? `Update failed (${res.status})`);
      }
      const data = await res.json();
      setEmail(data.email);
      setDraft(data.email);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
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
        {saved && (
          <span className="text-xs text-green-400 inline-flex items-center gap-1">
            <Check size={12} /> Updated
          </span>
        )}
      </div>
    </form>
  );
}
