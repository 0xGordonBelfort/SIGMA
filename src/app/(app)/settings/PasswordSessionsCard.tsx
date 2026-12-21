"use client";

// Settings → Security & Account Access → Password & sessions.
//
// Replaces the "In development" row: there was no way anywhere in the app to
// change a password or end other sessions. Both run on the user's own
// Supabase session in the browser:
//   • auth.updateUser({ password }) — sets a new password. If the project
//     requires recent sign-in for password changes, Supabase answers with an
//     error that is shown verbatim (sign in again, then retry).
//   • auth.signOut({ scope: "others" }) — revokes every OTHER session for
//     this account (other browsers, devices, a leaked cookie) and keeps this
//     one signed in.
// Sign-in no longer takes a password (an emailed code since 2026-12-20), so
// the sign-in screen has no "Forgot password?" any more; /reset-password only
// finishes a recovery link sent before then.

import { useState } from "react";
import { Check, Loader2, LogOut, Shield } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export function PasswordSessionsCard() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [signingOutOthers, setSigningOutOthers] = useState(false);
  const [sessionsMsg, setSessionsMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setSaved(false);
    if (password.length < 8) return setError("Password must be at least 8 characters.");
    if (password !== confirm) return setError("Passwords don't match.");
    setBusy(true);
    try {
      const { error: updateErr } = await createClient().auth.updateUser({ password });
      if (updateErr) throw updateErr;
      setPassword("");
      setConfirm("");
      setSaved(true);
    } catch (err) {
      setError((err as Error).message || "Couldn't update your password.");
    } finally {
      setBusy(false);
    }
  }

  async function signOutOthers() {
    if (signingOutOthers) return;
    setSessionsMsg(null);
    setSigningOutOthers(true);
    try {
      const { error: outErr } = await createClient().auth.signOut({ scope: "others" });
      if (outErr) throw outErr;
      setSessionsMsg({ ok: true, text: "Signed out of every other device." });
    } catch (err) {
      setSessionsMsg({
        ok: false,
        text: (err as Error).message || "Couldn't sign out other sessions.",
      });
    } finally {
      setSigningOutOthers(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-ink-700/80 bg-ink-900/40 px-3.5 py-3.5">
      <form onSubmit={changePassword} className="space-y-3">
        <div className="flex items-center gap-2">
          <Shield size={14} className="text-ink-400" />
          <span className="text-[14px] font-bold text-white">Change password</span>
        </div>
        <label className="block">
          <span className="text-xs uppercase font-bold tracking-wider text-ink-400">
            New password
          </span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            placeholder="At least 8 characters"
            className="mt-1 w-full h-11 rounded-xl border border-ink-600 bg-ink-900/40 px-3 text-sm outline-none focus:border-white placeholder:text-ink-500"
          />
        </label>
        <label className="block">
          <span className="text-xs uppercase font-bold tracking-wider text-ink-400">
            Confirm new password
          </span>
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            className="mt-1 w-full h-11 rounded-xl border border-ink-600 bg-ink-900/40 px-3 text-sm outline-none focus:border-white"
          />
        </label>
        {error && <div className="text-xs text-red-400">{error}</div>}
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={busy || !password || !confirm}
            className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-white text-black text-sm font-bold hover:bg-ink-200 transition disabled:opacity-50"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : null}
            Update password
          </button>
          {saved && (
            <span className="text-xs text-green-400 inline-flex items-center gap-1">
              <Check size={12} /> Password updated
            </span>
          )}
        </div>
      </form>

      <div className="border-t border-ink-700/60 pt-3.5 space-y-2">
        <p className="text-[12px] text-ink-400">
          Signed in somewhere you don&apos;t recognise? End every other session
          — this device stays signed in.
        </p>
        <button
          type="button"
          onClick={signOutOthers}
          disabled={signingOutOthers}
          className="inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-ink-600 text-sm font-bold text-white hover:bg-white/[0.06] transition disabled:opacity-50"
        >
          {signingOutOthers ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <LogOut size={14} />
          )}
          Sign out other devices
        </button>
        {sessionsMsg && (
          <div className={sessionsMsg.ok ? "text-xs text-green-400" : "text-xs text-red-400"}>
            {sessionsMsg.text}
          </div>
        )}
      </div>
    </div>
  );
}
