"use client";

// Settings → Robinhood equities: where the link to the member's own
// Robinhood account stands, and where it is asked for by someone who left
// the consent sheet's third row unticked at sign-in (founder, 2026-12-21:
// "Unticked means skip equities, connect later from settings"). Free for
// everyone, like linking a wallet; it sits under the Sigma Wallet.
//
// The server decides the state (src/lib/equities/linkState.ts) and this card
// only draws it. The page hands over what it read for this account:
//   none       Connect
//   failed     Connect, and the reason as a quiet status line: the account
//              holds the authorization (the row ticked at a sign-in or on
//              /consent) and there is no link (founder, 2026-12-22: "a
//              non-blocking status on the row", never an error in the way)
//   connected  the page's own positive pill, in the button's place
// A tap on Connect asks the route. What the tap runs into is said under the
// row as an error after the tap, the link's own reason included: someone is
// waiting on it. The control always reads Connect: the label is the action,
// never the build status.
//
// The card's chrome, heading, outlined button, spinner and the two line
// styles are this page's own (CreatorSubsCard, PasswordSessionsCard); the
// pill is SubscriptionCard's "Active".
import { useState } from "react";
import { CheckCircle2, Landmark, Loader2 } from "lucide-react";
import {
  EQUITIES_LINK_FAILURE_TEXT,
  EQUITIES_LINK_NAME,
  EQUITIES_LINK_URL,
  stateFromResponse,
  type EquitiesLinkState,
} from "@/lib/equities/robinhoodLink";

/** Why Connect itself got no answer to draw (not the link's own reason). */
function requestErrorText(body: unknown): string {
  const fields = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (fields.error === "UNAUTHENTICATED") return "Sign in again to connect.";
  if (fields.error === "RATE_LIMITED") {
    const seconds = typeof fields.retryAfterSeconds === "number" ? fields.retryAfterSeconds : 0;
    const minutes = Math.ceil(seconds / 60);
    if (!(minutes > 0)) return "Too many tries. Try again in a few minutes.";
    return minutes === 1
      ? "Too many tries. Try again in a minute."
      : `Too many tries. Try again in ${minutes} minutes.`;
  }
  return "Couldn\u2019t connect Robinhood equities. Try again.";
}

export function RobinhoodEquitiesCard({ initial }: { initial: EquitiesLinkState }) {
  // What the server would paint for this account. A tap changes it only by
  // connecting: a tap that fails leaves the account as it was.
  const [state, setState] = useState<EquitiesLinkState>(initial);
  const [busy, setBusy] = useState(false);
  // What the last tap on Connect ran into.
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    if (busy) return;
    setBusy(true);
    setError(null);
    let answered: EquitiesLinkState | null = null;
    let body: unknown = null;
    try {
      const res = await fetch(EQUITIES_LINK_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
        credentials: "same-origin",
      });
      body = await res.json().catch(() => null);
      answered = res.ok ? stateFromResponse(body) : null;
    } catch {
      // No answer at all: the plain line below.
    }
    setBusy(false);
    if (answered?.status === "connected") setState(answered);
    else if (answered?.status === "failed") setError(EQUITIES_LINK_FAILURE_TEXT[answered.reason]);
    else setError(requestErrorText(body));
  }

  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 px-5 py-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="min-w-0 text-[15px] font-extrabold text-white inline-flex items-center gap-2">
          <Landmark size={16} className="text-green-400" />
          {EQUITIES_LINK_NAME}
        </h3>
        {state.status === "connected" ? (
          // As tall as the button it replaces, so the card keeps its height.
          <span className="shrink-0 h-10 inline-flex items-center">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-[11px] font-extrabold uppercase tracking-wider">
              <CheckCircle2 size={13} className="text-emerald-400" />
              Connected
            </span>
          </span>
        ) : (
          // While a request is out the button stays focusable (aria-disabled,
          // not disabled: a keyboard user keeps their place) and keeps its
          // width: the spinner takes the label's place instead of sitting
          // beside it, because the title shares this row and would wrap on a
          // narrow phone. The label stays in place, unseen, as its name.
          <button
            type="button"
            onClick={connect}
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            className="relative shrink-0 inline-flex items-center gap-2 px-4 h-10 rounded-xl border border-ink-600 text-sm font-bold text-white hover:bg-white/[0.06] transition aria-disabled:opacity-50 aria-disabled:cursor-default aria-disabled:hover:bg-transparent"
          >
            <span className={busy ? "opacity-0" : undefined}>Connect</span>
            {busy ? <Loader2 size={14} className="absolute inset-0 m-auto animate-spin" /> : null}
          </button>
        )}
      </div>
      {/* Two elements with their own keys, never one that changes role: a
          failed tap mounts the alert as a new node, so it is announced. */}
      {error ? (
        <p key="error" role="alert" className="text-[12px] text-red-400">
          {error}
        </p>
      ) : state.status === "failed" ? (
        <p key="status" role="status" className="text-[12px] text-ink-400">
          {EQUITIES_LINK_FAILURE_TEXT[state.reason]}
        </p>
      ) : null}
    </div>
  );
}
