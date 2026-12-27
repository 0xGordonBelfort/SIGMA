"use client";

// The signed-out front door, at /, /login and /signup.
//
// Any of the four buttons opens the consent sheet first. Agree sets the
// consent cookie, and a second one when the sheet's optional third row is
// ticked (see consentCookie.ts), and carries on with the button that opened
// it:
//   · Continue with email → /signin (the email and code steps);
//   · Apple, Google or X → the provider's own sign-in through Supabase, back
//     to /auth/callback, which records the consent and lands on `next`.
// A provider that is not switched on yet says so in place, before the sheet
// (founder, 2026-12-20: the three buttons always show).
//
// /login?switch=1 ("sign in as someone else") signs the old session out on
// arrival and holds the buttons until that is done, as before.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { FrontLayout } from "./FrontLayout";
import { ConsentSheet, type ConsentTicks } from "./ConsentSheet";
import {
  PROVIDER_NAME,
  loadProviderAvailability,
  oauthIdFor,
  type OAuthProviderId,
  type SocialProvider,
} from "./SocialButtons";
import { agreeInThisTab, forgetTabAgreement } from "./consentCookie";
import { forgetEmailStep } from "./emailStepStore";
import { callbackUrl, signinHref, type FrontMessage } from "./signinParams";

type Pending =
  | { kind: "email" }
  | { kind: "oauth"; provider: SocialProvider; id: OAuthProviderId };

interface FrontScreenProps {
  /** Where to land after signing in (already checked by safeInternalPath). */
  next: string;
  /** A referral code from ?ref=, carried through every path. */
  referrer: string | null;
  /** A line to show on arrival (a sign-in that did not finish, a notice). */
  message?: FrontMessage | null;
  /** /login?switch=1: sign the current session out first. */
  switchAccount?: boolean;
}

const SIGNING_OUT: FrontMessage = {
  tone: "notice",
  text: "Signing out of the current account…",
};

export function FrontScreen({
  next,
  referrer,
  message: arrivalMessage = null,
  switchAccount = false,
}: FrontScreenProps) {
  const router = useRouter();
  const [ready, setReady] = useState(!switchAccount);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  // Kept when the sheet is closed, as in the design.
  const [ticks, setTicks] = useState<ConsentTicks>({
    trading: false,
    terms: false,
    equities: false,
  });
  // The provider whose switch is being checked (a tap waits on it only if the
  // check started on mount has not come back yet).
  const [checking, setChecking] = useState<SocialProvider | null>(null);
  // Agree was pressed: the page is leaving for /signin or a provider.
  const [leaving, setLeaving] = useState(false);
  const [message, setMessage] = useState<FrontMessage | null>(arrivalMessage);

  // ?switch=1: the stale session must go before anyone signs in, or the
  // middleware sends the next request straight back to the old account. Its
  // per-user browser state goes with it.
  useEffect(() => {
    if (!switchAccount) return;
    let cancelled = false;
    (async () => {
      try {
        await createClient().auth.signOut();
      } catch {
        // Best effort: the local state is still cleared below.
      }
      clearUserLocalState();
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [switchAccount]);

  // Read which providers are switched on now, so a tap rarely waits.
  useEffect(() => {
    void loadProviderAvailability();
  }, []);

  // Coming back with the browser's Back button from a provider's page can
  // restore this page frozen mid-redirect. Load it fresh instead: signed in,
  // the server sends it on; signed out, the buttons are live again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const locked = !ready || leaving || checking !== null;

  async function chooseProvider(provider: SocialProvider) {
    if (locked) return;
    // A new sign-in starts: this tab's earlier agreement does not carry over;
    // Agree gives a new one (consentCookie.ts).
    forgetTabAgreement();
    setMessage(null);
    setChecking(provider);
    const availability = await loadProviderAvailability();
    setChecking(null);
    if (!availability) {
      setMessage({
        tone: "error",
        text: "Couldn’t reach sign-in. Check your connection and try again.",
      });
      return;
    }
    const id = oauthIdFor(provider, availability);
    if (!id) {
      setMessage({
        tone: "error",
        text: `${PROVIDER_NAME[provider]} sign-in isn’t available ${phoneLayoutNow() ? "right now" : "yet"}. Continue with email instead.`,
      });
      return;
    }
    setPending({ kind: "oauth", provider, id });
    setSheetOpen(true);
  }

  function chooseEmail() {
    if (locked) return;
    forgetTabAgreement();
    setMessage(null);
    setPending({ kind: "email" });
    setSheetOpen(true);
  }

  async function agree() {
    if (!pending || leaving) return;
    // The optional third row rides with the agreement (consentCookie.ts).
    const agreement = agreeInThisTab({ equities: ticks.equities });
    setLeaving(true);

    if (pending.kind === "email") {
      // A fresh start at the email field, not a code step left from earlier.
      forgetEmailStep();
      router.push(signinHref(next, referrer));
      return;
    }

    // A new sign-in may be a different person from whoever last used this
    // browser: their per-user state (an armed quick-buy amount among it)
    // must not carry over. The same sweep the email code step runs.
    clearUserLocalState();
    const { error } = await createClient().auth.signInWithOAuth({
      provider: pending.id,
      options: { redirectTo: callbackUrl(window.location.origin, next, referrer, agreement) },
    });
    if (error) {
      setLeaving(false);
      setSheetOpen(false);
      setMessage({
        tone: "error",
        text: `Couldn’t open ${PROVIDER_NAME[pending.provider]} sign-in. Please try again.`,
      });
    }
    // Otherwise the browser is already on its way to the provider.
  }

  const busyLabel =
    pending?.kind === "oauth" ? `Opening ${PROVIDER_NAME[pending.provider]}…` : undefined;

  return (
    <FrontLayout
      onProvider={chooseProvider}
      onEmail={chooseEmail}
      busyProvider={checking ?? (leaving && pending?.kind === "oauth" ? pending.provider : null)}
      disabled={!ready || leaving}
      message={ready ? message : SIGNING_OUT}
    >
      <ConsentSheet
        open={sheetOpen}
        mode="overlay"
        ticks={ticks}
        onTicksChange={setTicks}
        onAgree={agree}
        onClose={() => {
          if (!leaving) setSheetOpen(false);
        }}
        busy={leaving}
        busyLabel={busyLabel}
      />
    </FrontLayout>
  );
}
