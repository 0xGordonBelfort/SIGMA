"use client";

// Settings → Delete account, without its looks: the handle that has to be typed, the tick for what
// is left in the wallets, and the deletion itself. The desktop's popup (DeleteAccountRow.tsx) and the
// phone's drawer (components/settings/phone/Leave.tsx) draw the same one.

import { useState } from "react";
import { endSession, startOver } from "./leave";

/** The account is gone: clear the now-orphaned session cookie and land on the public home page
 *  (same flow as the sign-out button in the account switcher). */
async function leave() {
  await endSession();
  startOver();
}

/** `ask` is what the deletion is sent with, and `gone` what follows it: a practice run on the phone
 *  hands in two that send nothing and leave the account as it is. */
export function useDeleteAccount(username: string, ask: typeof fetch = fetch, gone: () => void | Promise<void> = leave) {
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Beside `error`: the server's own name for it. Null when it gave none. */
  const [code, setCode] = useState<string | null>(null);
  // Set when the server refuses with EMBEDDED_WALLET_NOT_EMPTY: the Sigma
  // Wallet is reachable only through this account, so deleting it strands
  // whatever is left there. The user must tick the acknowledgement to go on.
  const [walletWarning, setWalletWarning] = useState<string | null>(null);
  const [walletAck, setWalletAck] = useState(false);

  const matches = confirmText.trim() === username;

  async function deleteAccount() {
    if (!matches || busy) return;
    if (walletWarning && !walletAck) return;
    setBusy(true);
    setError(null);
    setCode(null);
    try {
      const res = await ask("/api/me/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          confirm: confirmText.trim(),
          acknowledgeWalletFunds: walletAck,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCode(typeof data.error === "string" ? data.error : null);
        if (data.error === "STRIPE_CANCEL_FAILED") {
          throw new Error(
            "We couldn't stop your subscription billing, so nothing was deleted. Please try again or contact support."
          );
        }
        if (data.error === "EMBEDDED_WALLET_NOT_EMPTY") {
          setWalletWarning(
            data.detail ??
              "Your Sigma Wallet may still hold funds you'd lose access to."
          );
          setBusy(false);
          return;
        }
        if (data.error === "CONFIRM_MISMATCH") {
          throw new Error("The handle you typed doesn't match your account.");
        }
        // `detail` first: the refusals that block deletion (a balance still to
        // withdraw, retained withdrawal history, a settling Vault scan) each
        // carry a sentence explaining what to do. Falling straight through to
        // `error` showed the raw code — "LEDGER_BALANCE_NONZERO" — which tells
        // the user nothing actionable.
        throw new Error(
          data.detail ?? data.error ?? `Delete failed (${res.status})`
        );
      }
      await gone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return { confirmText, setConfirmText, matches, busy, error, code, walletWarning, walletAck, setWalletAck, deleteAccount };
}
