"use client";

// WalletProvisionGate — the last step between signing up and being inside the
// app, shown only to an account that still has NO wallet address of any kind.
//
// THE INVARIANT
// -------------
// Nobody reaches the application without a wallet on their User row: either
// one they connected, or a Privy embedded wallet assigned during signup.
//
// Privy is already configured to mint one automatically
// (embeddedWallets.createOnLogin = "users-without-wallets", for both EVM and
// Solana — see PrivySdkHost). The problem was never creation, it was timing
// and persistence: creation is async and finishes AFTER login, while the only
// write path for the column is a client-driven PATCH /api/me. Onboarding posts
// the address to /api/me/bootstrap, but at submit time it is usually still
// empty, so the account was created walletless and nothing retried.
//
// This component closes that window by holding the app entry point until the
// address exists and has been persisted, then refreshing so the layout re-runs
// and renders the real app. The wait is normally a fraction of a second — the
// wallet is typically already minted by the time the first page renders.
//
// WHY IT CANNOT SIMPLY BLOCK FOREVER
// ----------------------------------
// A gate with no exit is an outage: if Privy is degraded, every signed-in user
// is locked out of an app they could otherwise use. So the wait is bounded.
// On timeout the user gets an explicit, actionable state — retry, or connect
// an external wallet — rather than either a spinner that never resolves or a
// silent bypass that quietly breaks the invariant this exists to hold.
//
// The layout only mounts this when Privy is actually configured, so an
// environment without NEXT_PUBLIC_PRIVY_APP_ID is never gated.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, TriangleAlert, Wallet } from "lucide-react";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";

/** How long to wait for Privy before offering the user a way out. */
const PROVISION_TIMEOUT_MS = 20_000;

type Phase = "waiting" | "linking" | "timeout" | "error";

export function WalletProvisionGate() {
  const wallet = useSigmaWallet();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("waiting");
  // One PATCH per address, so a re-render mid-flight cannot double-post.
  const sentRef = useRef<string | null>(null);

  const link = useCallback(
    async (address: string) => {
      setPhase("linking");
      try {
        const res = await fetch("/api/me", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ embeddedWalletAddress: address }),
        });
        // 409 is a unique-collision on the address — already linked to another
        // account. Refreshing is still right: the server is the authority on
        // what this account has, and the layout re-checks it.
        if (!res.ok && res.status !== 409) throw new Error(String(res.status));
        router.refresh();
      } catch {
        setPhase("error");
      }
    },
    [router]
  );

  useEffect(() => {
    const address = wallet.address;
    if (!address) return;
    if (sentRef.current === address) return;
    sentRef.current = address;
    void link(address);
  }, [wallet.address, link]);

  // Bounded wait — only while we are still waiting on Privy, never during an
  // in-flight PATCH (which resolves on its own).
  useEffect(() => {
    if (phase !== "waiting") return;
    const t = setTimeout(() => setPhase("timeout"), PROVISION_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [phase]);

  const retry = useCallback(() => {
    sentRef.current = null;
    setPhase("waiting");
    void wallet.refresh();
  }, [wallet]);

  const settled = phase === "timeout" || phase === "error";

  return (
    <div className="flex min-h-screen items-center justify-center bg-ink-900 px-6">
      <div className="w-full max-w-sm text-center">
        <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
          {settled ? (
            <TriangleAlert size={22} className="text-amber-300" />
          ) : (
            <Wallet size={22} className="text-green-400" />
          )}
        </div>

        {!settled ? (
          <>
            <h1 className="text-lg font-bold text-white">
              Setting up your Sigma Wallet
            </h1>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-300">
              {phase === "linking"
                ? "Linking it to your account…"
                : "This takes a moment and only happens once."}
            </p>
            <Loader2
              size={18}
              className="mx-auto mt-5 animate-spin text-ink-400"
            />
          </>
        ) : (
          <>
            <h1 className="text-lg font-bold text-white">
              We couldn&apos;t finish setting up your wallet
            </h1>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-300">
              {phase === "error"
                ? "Your wallet was created but we couldn't link it to your account."
                : "This is taking longer than expected."}{" "}
              Every Sigma account needs a wallet, so we can&apos;t continue
              without one.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={retry}
                className="h-10 rounded-lg bg-green-500 text-[13px] font-extrabold text-black transition hover:bg-green-400"
              >
                Try again
              </button>
              <Link
                href="/settings/wallet"
                className="flex h-10 items-center justify-center rounded-lg border border-ink-600 text-[13px] font-bold text-white transition hover:bg-white/[0.06]"
              >
                Connect an existing wallet
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
