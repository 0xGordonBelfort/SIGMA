"use client";

// Settings → Security & Account Access → Delete account.
//
// The trigger row clones the ModalLinkRow / ModalComingSoonRow chrome
// from settings/page.tsx with the destructive red treatment the page
// already uses (SubscriptionCard's cancel button). The confirm modal
// clones the SubscriptionCard manage-modal shell and requires typing
// the @handle before the destructive POST.
//
// On success: POST /api/auth/signout (same call the account-switcher
// sign-out uses — the session cookie still points at a deleted auth
// user) and hard-navigate to "/".
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { ChevronRight, Loader2, Trash2, X } from "lucide-react";
import { clearUserLocalState } from "@/lib/clearUserLocalState";

export function DeleteAccountRow({ username }: { username: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl border border-ink-700/80 bg-ink-900/40 hover:bg-red-500/10 hover:border-red-500/60 transition text-left"
      >
        <span className="h-9 w-9 shrink-0 rounded-full border border-ink-700 bg-ink-800 inline-flex items-center justify-center">
          <Trash2 size={14} className="text-red-400" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[14px] font-bold text-red-400">
            Delete account
          </span>
          <span className="block text-[12px] text-ink-400 truncate">
            Permanently delete your account, posts, messages, and data. This
            can&apos;t be undone.
          </span>
        </span>
        <ChevronRight size={15} className="text-ink-400 shrink-0" aria-hidden />
      </button>

      {open && (
        <DeleteAccountModal username={username} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function DeleteAccountModal({
  username,
  onClose,
}: {
  username: string;
  onClose: () => void;
}) {
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the server refuses with EMBEDDED_WALLET_NOT_EMPTY: the Sigma
  // Wallet is reachable only through this account, so deleting it strands
  // whatever is left there. The user must tick the acknowledgement to go on.
  const [walletWarning, setWalletWarning] = useState<string | null>(null);
  const [walletAck, setWalletAck] = useState(false);

  const matches = confirmText.trim() === username;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  async function deleteAccount() {
    if (!matches || busy) return;
    if (walletWarning && !walletAck) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/me/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          confirm: confirmText.trim(),
          acknowledgeWalletFunds: walletAck,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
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
      // Account is gone — clear the now-orphaned session cookie and
      // land on the public home page (same flow as the sign-out
      // button in the account switcher).
      await fetch("/api/auth/signout", { method: "POST" }).catch(() => null);
      // Same wipe as every other sign-out: no sigma:* key is user-scoped, so
      // the next account on this browser would inherit this one's armed
      // quick-buy amount, presets, wallet and watchlist.
      clearUserLocalState();
      window.location.href = "/";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  // Portal to <body>: the settings wrapper carries `@container`
  // (container-type establishes a containing block), which would trap
  // a fixed-position overlay inside the column instead of the viewport.
  return createPortal(
    // z-[200]: below the z-[100] mobile BottomMobileNav this dialog was
    // painted over — and the nav stayed tappable — at 375px.
    <div className="fixed inset-0 z-[200] flex items-center justify-center px-4">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <div className="relative w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-ink-700">
          <h3 className="text-base font-bold">Delete account</h3>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="h-8 w-8 inline-flex items-center justify-center rounded-full hover:bg-ink-700 transition disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          <p className="text-sm text-ink-300">
            This permanently deletes your account — posts, messages,
            follows, and subscriptions. Active billing is canceled
            immediately. There is no way to undo this.
          </p>
          <p className="text-[12px] text-ink-400">
            Your Sigma wallets (Solana and EVM) belong to this account. After
            deletion you can&apos;t reach them from Sigma again — signing up
            later creates new wallets — so move any funds, tokens or NFTs out
            first.
          </p>
          <p className="text-[11px] text-ink-400">
            Type <span className="font-bold text-white">{username}</span> to
            confirm.
          </p>
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={username}
            autoComplete="off"
            spellCheck={false}
            className="w-full bg-ink-900 border border-ink-600 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-white"
          />
          {walletWarning && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 space-y-2">
              <p className="text-[12px] text-red-200">{walletWarning}</p>
              <label className="flex items-start gap-2 text-[12px] text-white cursor-pointer">
                <input
                  type="checkbox"
                  checked={walletAck}
                  onChange={(e) => setWalletAck(e.target.checked)}
                  className="mt-0.5 accent-red-500"
                />
                <span>
                  I understand I will permanently lose access to anything left
                  in my Sigma wallets.
                </span>
              </label>
            </div>
          )}
          <button
            type="button"
            onClick={deleteAccount}
            disabled={!matches || busy || (!!walletWarning && !walletAck)}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-red-500/60 text-red-300 text-sm font-bold hover:bg-red-500/10 transition disabled:opacity-50"
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            Delete my account forever
          </button>
          {error && <div className="text-xs text-red-400 pt-1">{error}</div>}
        </div>
      </div>
    </div>
  , document.body);
}
