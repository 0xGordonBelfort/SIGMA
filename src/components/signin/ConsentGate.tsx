"use client";

// /consent: the one-time consent for a signed-in account that has not agreed
// to the current version (accounts from before it existed, or after the
// terms change). The (app) layout sends such accounts here with ?next=.
// Founder, 2026-12-20: ask every account once, existing ones too.
//
// The design's standalone consent board: the front screen, dimmed and inert,
// under the sheet, which can't be dismissed. Agree records the consent on the
// account (POST /api/me/consent) and loads `next` in full. "Use a different
// account" signs this one out through /login?switch=1, as the profile step's
// escape hatch does.

import { useState } from "react";
import { inter } from "@/lib/fonts/inter";
import { FrontLayout } from "./FrontLayout";
import { ConsentSheet, type ConsentTicks } from "./ConsentSheet";
import { carryQuery } from "./signinParams";

export function ConsentGate({ next }: { next: string }) {
  const [ticks, setTicks] = useState<ConsentTicks>({
    trading: false,
    terms: false,
    equities: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function agree() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/me/consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // With the optional third row (Robinhood equities) when ticked.
        body: JSON.stringify(ticks.equities ? { via: "gate", equities: true } : { via: "gate" }),
        credentials: "same-origin",
      });
      if (res.status === 401) {
        // The session ended meanwhile: sign in again, then come back here.
        window.location.replace(`/login${carryQuery(next, null)}`);
        return;
      }
      if (!res.ok) throw new Error(`consent ${res.status}`);
      window.location.replace(next);
    } catch {
      setBusy(false);
      setError("Couldn’t save your agreement. Please try again.");
    }
  }

  return (
    <div className={inter.className}>
      <div inert aria-hidden="true">
        <FrontLayout as="div" disabled />
      </div>
      <ConsentSheet
        open
        mode="gate"
        ticks={ticks}
        onTicksChange={setTicks}
        onAgree={agree}
        busy={busy}
        busyLabel="Saving…"
        error={error}
        footer={
          <a
            href="/login?switch=1"
            className="-my-2 inline-flex min-h-[44px] items-center self-center rounded-[4px] text-[15px] font-semibold text-white underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Use a different account
          </a>
        }
      />
    </div>
  );
}
