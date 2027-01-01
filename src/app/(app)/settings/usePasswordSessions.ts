"use client";

// Settings → Password & sessions, without its looks. The desktop's card (PasswordSessionsCard.tsx,
// whose header says what each of the two does) and the phone's drawer
// (components/settings/phone/Password.tsx) draw the same one.

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

/** What came back: nothing wrong, or why not. `code` is Supabase's own name for it. */
interface AuthAnswer {
  error: { message: string; code?: string } | null;
}

/** The two things asked of the account's own session. */
export interface AuthSession {
  updateUser(to: { password: string }): Promise<AuthAnswer>;
  signOut(which: { scope: "others" }): Promise<AuthAnswer>;
}

const ownSession = (): AuthSession => createClient().auth;

/** `session` is what it is asked of: a practice run on the phone hands in one that sends nothing. */
export function usePasswordSessions(session: () => AuthSession = ownSession) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Beside `error`, when Supabase gave it a name. */
  const [code, setCode] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [signingOutOthers, setSigningOutOthers] = useState(false);
  const [sessionsMsg, setSessionsMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function changePassword() {
    if (busy) return;
    setError(null);
    setCode(null);
    setSaved(false);
    if (password.length < 8) return setError("Password must be at least 8 characters.");
    if (password !== confirm) return setError("Passwords don't match.");
    setBusy(true);
    try {
      const { error: updateErr } = await session().updateUser({ password });
      if (updateErr) throw updateErr;
      setPassword("");
      setConfirm("");
      setSaved(true);
    } catch (err) {
      setError((err as Error).message || "Couldn't update your password.");
      setCode((err as { code?: string }).code ?? null);
    } finally {
      setBusy(false);
    }
  }

  async function signOutOthers() {
    if (signingOutOthers) return;
    setSessionsMsg(null);
    setSigningOutOthers(true);
    try {
      const { error: outErr } = await session().signOut({ scope: "others" });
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

  return { password, setPassword, confirm, setConfirm, busy, error, code, saved, changePassword, signingOutOthers, sessionsMsg, signOutOthers };
}
