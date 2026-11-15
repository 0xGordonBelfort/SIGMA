"use client";

// Terminal page for a frozen account.
//
// Why this route exists: a frozen user still holds a VALID Supabase session,
// but getCurrentUser() treats them as signed out. That combination used to
// deadlock — (app)/layout redirected them to /login, and the middleware
// bounced /login back to /feed because the session was still valid, so the
// browser ping-ponged forever and they could never reach a sign-out control.
//
// This path is outside the (app) group (no user required) and is neither in
// the middleware's protectedPaths nor an auth route, so nothing redirects it.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { Button } from "@/components/ui/Button";
import { SigmaMark } from "@/components/ui/SigmaMark";

export default function FrozenPage() {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await createClient().auth.signOut();
    } catch {
      /* clearing the session is best-effort — still send them to /login */
    }
    // Per-user sigma:* state (armed quick-buy, wallet, watchlist) must not be
    // inherited by the next account to sign in on this browser.
    clearUserLocalState();
    router.replace("/login");
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <SigmaMark className="mb-6 h-10 w-10" />
      <h1 className="text-[20px] font-black tracking-tight text-white">
        This account is frozen
      </h1>
      <p className="mt-3 max-w-sm text-[13.5px] leading-relaxed text-ink-300">
        You can&apos;t use Sigma with this account right now. If you think this
        is a mistake, contact support and we&apos;ll take a look.
      </p>
      <div className="mt-6 flex flex-col items-center gap-3">
        <Button onClick={signOut} disabled={signingOut}>
          {signingOut ? "Signing out…" : "Sign out"}
        </Button>
        <a
          href="mailto:support@sigma.app?subject=Frozen%20or%20locked%20account"
          className="text-[12.5px] font-semibold text-ink-400 underline-offset-2 hover:underline"
        >
          Contact support
        </a>
      </div>
    </div>
  );
}
