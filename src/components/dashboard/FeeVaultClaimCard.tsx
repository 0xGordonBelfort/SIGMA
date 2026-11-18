"use client";

// FeeVaultClaimCard — the creator's withdrawable fee balance, and the button
// that withdraws it.
//
// Since review H-1/M-1 every SOL-market creator leg (and the team and legacy
// referral legs) is credited to a ["fee_vault", recipient] PDA, never to the
// wallet: one under the launchpad id for curve trades, one under the DEX id
// for AMM swaps and Big Red's inner swaps. `claim_fee_vault` is the only way
// out, and before this card no screen sent it — creators were shown earnings
// that never reached their wallet. Both balances are read from the chain
// (lamports above the vault's rent floor, exactly what the instruction pays),
// and each venue gets its own Claim, because they are two programs and two
// signatures.
//
// Solana only. A pair-asset (quote) market's creator leg is paid in the pair
// asset and does not land here.

import { useCallback, useEffect, useState } from "react";
import { Loader2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatSol } from "@/lib/gold/send";
import { describeTxError } from "@/lib/solana/describeTxError";
import { TxError, useSigma, type FeeVaultBalance } from "@/lib/solana/useSigma";

const VENUE_LABEL: Record<FeeVaultBalance["venue"], { title: string; note: string }> = {
  launchpad: { title: "Bonding-curve fees", note: "Creator / team leg of curve trades" },
  dex: { title: "Pool fees", note: "Creator / team leg of post-graduation swaps" },
};

function errorText(e: unknown): string {
  if (e instanceof TxError) {
    // A program refusal gets the shared sentence; this card's own pre-checks
    // (FEE_VAULT_EMPTY, DEX_NOT_CONFIGURED, RPC_FAILED…) say it themselves.
    return e.programError ? describeTxError(e) : e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

export function FeeVaultClaimCard() {
  const sigma = useSigma();
  const { readFeeVaults, claimFeeVault, walletAddress, configured } = sigma;
  const [vaults, setVaults] = useState<FeeVaultBalance[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<FeeVaultBalance["venue"] | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    if (!configured || !walletAddress) {
      setVaults(null);
      return;
    }
    try {
      setVaults(await readFeeVaults());
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, [configured, walletAddress, readFeeVaults]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const claim = useCallback(
    async (venue: FeeVaultBalance["venue"]) => {
      setBusy(venue);
      setNotice(null);
      try {
        const r = await claimFeeVault(venue);
        setNotice({ kind: "ok", text: `Claimed to your wallet · ${r.signature.slice(0, 8)}…` });
        await refresh();
      } catch (e) {
        setNotice({ kind: "err", text: errorText(e) });
      } finally {
        setBusy(null);
      }
    },
    [claimFeeVault, refresh]
  );

  if (!configured) return null;

  return (
    <div className="mt-3 rounded-lg border border-[#232723] bg-[#151815] p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-ink-400">
          <Wallet size={12} /> Your fee vaults
        </span>
        <span className="text-[10px] text-ink-500">Read on chain</span>
      </div>
      {!walletAddress ? (
        <p className="mt-1.5 text-[11px] text-ink-500">Connect your Sigma wallet to see and claim your creator fees.</p>
      ) : loadError ? (
        <p className="mt-1.5 text-[11px] text-red-400">{loadError}</p>
      ) : vaults == null ? (
        <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-ink-500">
          <Loader2 size={12} className="animate-spin" /> Reading vaults…
        </p>
      ) : (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {vaults.map((v) => {
            const empty = v.claimable <= 0n;
            return (
              <div key={v.venue} className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-[#232723] px-2.5 py-2">
                <div className="min-w-0">
                  <div className="truncate text-[10.5px] text-ink-500">{VENUE_LABEL[v.venue].title}</div>
                  <div className="text-[15px] font-extrabold tabular-nums text-white">{formatSol(v.claimable)}</div>
                  <div className="truncate text-[10px] text-ink-500">{VENUE_LABEL[v.venue].note}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void claim(v.venue)}
                  disabled={empty || busy != null}
                  className={cn(
                    "shrink-0 h-8 whitespace-nowrap rounded-md px-3 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50",
                    empty ? "bg-ink-800 text-ink-400" : "bg-green-500 text-black hover:bg-green-400"
                  )}
                >
                  {busy === v.venue ? <Loader2 size={13} className="animate-spin" /> : empty ? "Nothing to claim" : "Claim"}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {notice ? (
        <p className={cn("mt-1.5 text-[11px]", notice.kind === "ok" ? "text-green-400" : "text-red-400")}>{notice.text}</p>
      ) : null}
    </div>
  );
}
