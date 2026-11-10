"use client";

// The creator's chain panel on a collection page: put the collection on
// chain (mpl-core collection + sigma-nft-royalty initialize, one signature),
// then mint pieces into it. Creator-only — the collection's update authority
// is the only key that can mint into it today (nftCore.ts header).
//
// Every figure shown comes back from the server AFTER it re-read the chain
// (/confirm, /mints); nothing here advances a counter on its own.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { createCollectionOnChain, enablePublicMint, mintNextAsset, NftPathError } from "@/lib/solana/nftCoreClient";

export function CollectionChainPanel({
  collectionId,
  name,
  royaltyBps,
  onChain,
  collectionMint,
  chain,
  minted,
  supply,
  publicMint,
}: {
  collectionId: string;
  name: string;
  royaltyBps: number;
  onChain: boolean;
  collectionMint: string | null;
  chain: string | null;
  minted: number;
  supply: number;
  /** Buyers may mint — the creator named Sigma's mint authority as a delegate. */
  publicMint: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"create" | "mint" | "enable" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);

  // Solana rows only. A row with no chain was created for another chain (the
  // console sends `chain` only for a Solana pick) or before the chain leg
  // existed; offering it a Solana create would stamp a chain the creator
  // never chose.
  if (chain !== "SOLANA") return null;

  const live = onChain && !!collectionMint;
  const soldOut = minted >= supply;

  async function putOnChain() {
    setBusy("create");
    setError(null);
    try {
      const r = await createCollectionOnChain({ collectionId, name, royaltyBps });
      setLast(`On chain: ${r.collectionMint.slice(0, 6)}… · plugin ${r.totalBps} bps · tx ${r.createTxSig.slice(0, 8)}…`);
      router.refresh();
    } catch (e) {
      setError(e instanceof NftPathError ? e.message : e instanceof Error ? e.message : "The chain step failed.");
    } finally {
      setBusy(null);
    }
  }

  async function openToBuyers() {
    if (!collectionMint) return;
    setBusy("enable");
    setError(null);
    try {
      const r = await enablePublicMint({ collectionId, collectionMint });
      setLast(`Public minting on · Sigma mint authority ${r.mintDelegate.slice(0, 6)}… named as delegate`);
      router.refresh();
    } catch (e) {
      setError(e instanceof NftPathError ? e.message : e instanceof Error ? e.message : "Enabling public minting failed.");
    } finally {
      setBusy(null);
    }
  }

  async function mintOne() {
    if (!collectionMint) return;
    setBusy("mint");
    setError(null);
    try {
      const r = await mintNextAsset({ collectionId, collectionMint, name, itemIndex: minted });
      setLast(`Minted #${minted}: ${r.asset.slice(0, 6)}… · ${r.minted}/${r.supply} · tx ${r.txSig.slice(0, 8)}…`);
      router.refresh();
    } catch (e) {
      setError(e instanceof NftPathError ? e.message : e instanceof Error ? e.message : "The mint failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-2xl border border-ink-700 bg-ink-800 p-4" aria-label="On chain">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">On chain · Solana</h2>
        <span className="font-mono text-[11px] text-ink-500">
          royalty {royaltyBps / 100}% + Sigma 1% = {(100 + royaltyBps) / 100}%
        </span>
      </div>

      {!live ? (
        <>
          <p className="mt-2 text-[12.5px] leading-snug text-ink-300">
            One signature creates the mpl-core collection with its royalty declared to Sigma&apos;s splitter and
            fixes your {royaltyBps / 100}% for good. Nothing can be minted until this lands.
          </p>
          <button
            type="button"
            disabled={busy !== null}
            onClick={putOnChain}
            className={cn(
              "mt-3 inline-flex items-center gap-2 rounded-xl bg-green-500 px-4 py-2 text-[13px] font-bold text-black transition",
              busy ? "opacity-60" : "hover:bg-green-400"
            )}
          >
            {busy === "create" ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />}
            Create on chain
          </button>
        </>
      ) : (
        <>
          <p className="mt-2 font-mono text-[11.5px] text-ink-400">collection {collectionMint}</p>
          <p className="mt-1 text-[12.5px] leading-snug text-ink-300">
            Mint the next piece (#{minted}) into the collection. It lands in your wallet; the server re-reads the
            chain before the counter moves.
          </p>
          {!publicMint ? (
            <div className="mt-3 rounded-xl border border-ink-700 bg-ink-900/60 p-3">
              <p className="text-[12.5px] leading-snug text-ink-300">
                Only you can mint today. One signature names Sigma&apos;s mint authority as a delegate on the
                collection so buyers can mint themselves — paying your price in SOL at the live rate plus
                Sigma&apos;s 1% — with Sigma co-signing each mint.
              </p>
              <button
                type="button"
                disabled={busy !== null}
                onClick={openToBuyers}
                className={cn(
                  "mt-2 inline-flex items-center gap-2 rounded-xl border border-green-500/60 px-3 py-1.5 text-[12.5px] font-bold text-green-300 transition",
                  busy ? "opacity-60" : "hover:bg-green-500/10"
                )}
              >
                {busy === "enable" ? <Loader2 size={13} className="animate-spin" /> : null}
                Open to buyers
              </button>
            </div>
          ) : (
            <p className="mt-2 font-mono text-[11.5px] text-green-300/80">public minting on</p>
          )}
          <button
            type="button"
            disabled={busy !== null || soldOut}
            onClick={mintOne}
            className={cn(
              "mt-3 inline-flex items-center gap-2 rounded-xl bg-green-500 px-4 py-2 text-[13px] font-bold text-black transition",
              busy || soldOut ? "opacity-60" : "hover:bg-green-400"
            )}
          >
            {busy === "mint" ? <Loader2 size={14} className="animate-spin" /> : null}
            {soldOut ? "Minted out" : `Mint #${minted}`}
          </button>
        </>
      )}

      {last ? <p className="mt-3 font-mono text-[11.5px] text-green-300">{last}</p> : null}
      {error ? <p className="mt-3 text-[12.5px] leading-snug text-rose-300">{error}</p> : null}
    </section>
  );
}
