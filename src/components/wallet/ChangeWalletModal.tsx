"use client";

// ChangeWalletModal — re-pair the wallet address bound to this account.
//
// An account and a wallet are 1:1: every wallet column on User is @unique, and
// the address is what the whole app resolves a person by (bounty payouts,
// super chats, whitelist checks, referral attribution, trading diamonds).
// Until now that pairing was write-once in practice — signup wrote it and
// nothing in the UI could ever change it, so a user who lost access to a
// wallet, or wanted their payouts somewhere else, had no route at all.
//
// Two ways in, matching how the address got there in the first place:
//   • CONNECT — hand it to Privy's import/connect flow and use whatever
//     address that returns. This is the path for "I have a wallet in an
//     extension / on another device".
//   • PASTE — type a Solana address directly. This is the path for a
//     hardware wallet, an exchange-managed address, or anything Privy cannot
//     itself connect to.
//
// Whichever produces the address, the write is the same single
// PATCH /api/me, which validates base58 server-side and answers 409
// WALLET_TAKEN when the address already belongs to someone else.
//
// WHY THE CONFIRM STEP EXISTS
// ---------------------------
// This is a payout destination. Pointing it at an address the user does not
// actually control silently sends every future payout somewhere unrecoverable,
// and nothing downstream can detect that. So the new address is shown back in
// full, un-truncated, for the user to read against their own wallet before the
// write happens. A truncated 4-and-4 preview would defeat the entire point of
// the check — the middle is exactly where a lookalike address differs.
import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, TriangleAlert, Wallet, X } from "lucide-react";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { apiErrorMessage, type ApiErrorBody } from "@/lib/ui/toast";

/** Solana base58 — same shape the server's isValidSolana() enforces. */
const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

type Field = "embeddedWalletAddress" | "walletAddress";

/** PATCH /api/me's machine codes → copy for THIS modal. WALLET_NOT_ATTESTED is
 *  overridden on purpose (it wins over the route's `detail`): the route's
 *  sentence talks about "the wallet linker" and "the provider", and the
 *  person most likely to hit it here just PASTED an address — the server only
 *  accepts addresses a wallet has confirmed for this account, so the fix we
 *  can actually offer is "use Connect a wallet" (EmbeddedWalletLinker then
 *  attests it via /api/wallets/link a moment later, hence "a few seconds").
 *  The paste path itself stays
 *  (founder decision); this only makes its refusal readable. */
const NOT_ATTESTED_MESSAGE =
  "Sigma can only pair an address your wallet has confirmed for this account, and this one " +
  "hasn't been. Go Back, use \u201cConnect a wallet\u201d and approve it in your wallet app, " +
  "then try again in a few seconds.";
const SAVE_ERRORS: Record<string, string> = {
  UNAUTHORIZED: "You've been signed out. Sign in again, then retry.",
  INVALID_BODY: "That doesn't look like a Solana address. Check it and try again.",
};

export function ChangeWalletModal({
  currentAddress,
  onClose,
}: {
  currentAddress: string | null;
  onClose: () => void;
}) {
  const wallet = useSigmaWallet();
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const looksValid = SOLANA_RE.test(input.trim());
  const isSame = pending !== null && pending === currentAddress;

  // `useSigmaWallet()` builds a NEW object on every render and publishes the
  // newly connected address on a LATER one, so the snapshot a running
  // callback captured is stale BY CONSTRUCTION — reading `wallet.address`
  // after the await returned the address the user already had (or null).
  // This ref is re-pointed each render, so reading it after the await sees
  // what Privy actually published.
  const walletRef = useRef(wallet);
  walletRef.current = wallet;

  const connect = useCallback(async () => {
    setError(null);
    setBusy(true);
    const before = walletRef.current.address;
    try {
      await walletRef.current.importExternalWallet();
      await walletRef.current.refresh();
      // Give the hook a moment to republish, then take the active address as
      // the candidate so the user still confirms rather than it being written
      // behind their back.
      let next = walletRef.current.address;
      for (let i = 0; i < 30 && (!next || next === before); i++) {
        await new Promise((r) => setTimeout(r, 100));
        next = walletRef.current.address;
      }
      if (next) setPending(next);
      else setError("No wallet was connected. Try again, or paste an address.");
    } catch {
      setError("Couldn't connect that wallet. Try again, or paste an address.");
    } finally {
      setBusy(false);
    }
  }, []);

  const save = useCallback(async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      // Written to the field the app treats as authoritative for payouts.
      // Both columns are unique, so the server decides collisions, not us.
      const field: Field = "embeddedWalletAddress";
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ [field]: pending }),
      });
      const data = (await res.json().catch(() => ({}))) as ApiErrorBody;
      if (!res.ok) {
        setError(
          data.error === "WALLET_NOT_ATTESTED"
            ? NOT_ATTESTED_MESSAGE
            : apiErrorMessage(data, SAVE_ERRORS, "Couldn't pair that wallet. Try again.")
        );
        return;
      }
      router.refresh();
      onClose();
    } catch {
      setError("Couldn't reach the server. Check your connection.");
    } finally {
      setBusy(false);
    }
  }, [pending, router, onClose]);

  return (
    // items-start + overflow-y-auto + py-6 below sm: with the address input
    // focused the keyboard halves the viewport, and with no vertical padding
    // and no scroll path the card's bottom (Save) was unreachable at 375px.
    <div
      className="fixed inset-0 z-[200] flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-6 sm:items-center"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-md rounded-2xl border border-ink-700 bg-ink-950 p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-bold text-white">
              Change wallet address
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-300">
              Payouts, super chats and trading rewards all follow this address.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            // -m-1 + h-10 w-10: `p-1` around an 18px glyph is a 26×26 hit box,
            // well under the ~40px touch floor. The negative margin keeps the
            // X painted exactly where it was.
            className="-m-1 inline-flex h-10 w-10 items-center justify-center rounded-lg p-1 text-ink-400 transition hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        {currentAddress && (
          <div className="mb-4 rounded-lg border border-ink-700/70 bg-ink-900 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-ink-500">
              Currently paired
            </div>
            <div className="mt-0.5 break-all font-mono text-[11px] text-ink-300">
              {currentAddress}
            </div>
          </div>
        )}

        {!pending ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={connect}
              disabled={busy}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-green-500 text-[13px] font-extrabold text-black transition hover:bg-green-400 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Wallet size={15} />
              )}
              Connect a wallet
            </button>

            <div className="flex items-center gap-3 text-[11px] text-ink-500">
              <span className="h-px flex-1 bg-ink-700" />
              or paste an address
              <span className="h-px flex-1 bg-ink-700" />
            </div>

            <input
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setError(null);
              }}
              spellCheck={false}
              autoComplete="off"
              placeholder="Solana address"
              className="w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 font-mono text-[12px] text-white outline-none placeholder:text-ink-600 focus:border-green-500/60"
            />
            <button
              type="button"
              disabled={!looksValid || busy}
              onClick={() => {
                setPending(input.trim());
                setError(null);
              }}
              className="h-10 w-full rounded-lg border border-ink-600 text-[13px] font-bold text-white transition hover:bg-white/[0.06] disabled:opacity-40"
            >
              {input && !looksValid ? "Not a valid Solana address" : "Continue"}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2.5">
              <div className="flex items-start gap-2">
                <TriangleAlert
                  size={15}
                  className="mt-0.5 shrink-0 text-amber-300"
                />
                <p className="text-[12px] leading-relaxed text-amber-200/90">
                  Check this against your wallet before continuing. Every future
                  payout goes here, and Sigma can&apos;t recover funds sent to an
                  address you don&apos;t control.
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-ink-700 bg-ink-900 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wide text-ink-500">
                New address
              </div>
              <div className="mt-0.5 break-all font-mono text-[12px] text-white">
                {pending}
              </div>
            </div>

            {isSame && (
              <p className="text-[12px] text-ink-300">
                That&apos;s already the wallet paired with this account.
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setPending(null);
                  setError(null);
                }}
                disabled={busy}
                className="h-10 flex-1 rounded-lg border border-ink-600 text-[13px] font-bold text-white transition hover:bg-white/[0.06] disabled:opacity-50"
              >
                Back
              </button>
              <button
                type="button"
                onClick={save}
                disabled={busy || isSame}
                className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-green-500 text-[13px] font-extrabold text-black transition hover:bg-green-400 disabled:opacity-50"
              >
                {busy && <Loader2 size={15} className="animate-spin" />}
                Pair this wallet
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="mt-3 text-[12px] leading-relaxed text-red-300">{error}</p>
        )}
      </div>
    </div>
  );
}
