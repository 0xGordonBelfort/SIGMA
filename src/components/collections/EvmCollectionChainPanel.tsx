"use client";

// The creator's chain panel for an EVM collection (Robinhood Chain /
// Ethereum): deploy SigmaBasicNFT from the embedded wallet (or finish
// recording a deploy that landed), then read and claim proceeds.
//
// The Solana panel (CollectionChainPanel) is untouched and returns null for
// these rows; this one returns null for everything else. Every figure shown
// is read from the contract; the deploy is recorded only after the server
// re-read the chain (/api/collections/[id]/evm/confirm).
//
// Errors shown here are viewer copy only (founder 2026-11-12): an
// EvmNftError's own sentence, or the fallback — never a wallet's or a node's
// raw text, which thrownErrorCopy sends to the console instead.

import { useCallback, useEffect, useState, type ComponentType } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock } from "lucide-react";
import { formatEther } from "viem";
import { cn } from "@/lib/utils";
import { SlideOnPhone } from "@/components/ui/SlideOnPhone";
import { CHAINS } from "@/lib/wallets/chains";
import { evmChainForMintChain } from "@/lib/wallets/evmChains";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { EvmNftError, hasPendingEvmDeploy, useEvmNftCollection } from "@/lib/evm/nft/useEvmNftCollection";
import { thrownErrorCopy } from "@/lib/mint/viewerError";
import type { ToolDone } from "./CollectionChainPanel";

/** What the phone's own drawing of this panel is made from (collections/phone/ChainTools). */
export interface EvmTools {
  network: "robinhood" | "ethereum";
  live: boolean;
  /** It is there already, and is only to be written down. */
  pending: boolean;
  royaltyBps: number;
  /** What a claim would bring, resale royalties that are still to be split included. Null
   *  until it is read, and until the rate is known. */
  usd: number | null;
  /** There is something to claim. */
  some: boolean;
  busy: "deploy" | "claim" | null;
  error: string | null;
  onCreate: () => void;
  onClaim: () => void;
}

const usdOf = (wei: bigint, ethUsd: number | null) =>
  ethUsd ? `$${((Number(wei) / 1e18) * ethUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })}` : null;

export function EvmCollectionChainPanel({
  collectionId,
  chain,
  royaltyBps,
  onChain,
  contractAddress,
  view: View,
  onDone,
}: {
  collectionId: string;
  chain: string | null;
  royaltyBps: number;
  onChain: boolean;
  contractAddress: string | null;
  /** Drawn by this in place of the card. */
  view?: ComponentType<EvmTools>;
  onDone?: (what: ToolDone) => void;
}) {
  const router = useRouter();
  const evm = useEvmNftCollection();
  // "robinhood" names the ETH/USD feed: Robinhood Chain's native coin IS ETH,
  // so the same rate prices an Ethereum collection's proceeds too.
  const { price: ethUsd } = useNativeUsd("robinhood");
  const [busy, setBusy] = useState<"deploy" | "claim" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const [proceeds, setProceeds] = useState<{ claimable: bigint; unsplitRoyalty: bigint } | null>(null);
  const [pending, setPending] = useState(false);

  const isEvm = chain === "ROBINHOOD" || chain === "ETHEREUM";
  const evmChain = isEvm ? evmChainForMintChain(chain) : null;
  const meta = chain === "ROBINHOOD" ? CHAINS.robinhood : chain === "ETHEREUM" ? CHAINS.ethereum : null;
  const live = isEvm && onChain && !!contractAddress;
  const { readProceeds } = evm;

  useEffect(() => setPending(hasPendingEvmDeploy(collectionId)), [collectionId]);

  const loadProceeds = useCallback(async () => {
    if (!live || !evmChain || !contractAddress) return;
    try {
      setProceeds(await readProceeds(evmChain.id, contractAddress as `0x${string}`));
    } catch {
      setProceeds(null);
    }
  }, [live, evmChain, contractAddress, readProceeds]);

  useEffect(() => {
    void loadProceeds();
  }, [loadProceeds, evm.walletAddress]);

  if (!isEvm || !evmChain || !meta) return null;
  const explorerAddress = (a: string) => meta.explorerTxUrl.replace(/\/tx\/$/, `/address/${a}`);

  async function deploy() {
    setBusy("deploy");
    setError(null);
    try {
      // A remembered deploy is resumed WITHOUT a fresh offer (an oracle blip
      // must not block recording a contract that already exists); the hook
      // drops the memory itself if it can never be recorded, and then this
      // button asks for a fresh offer on the next click.
      const fresh = async () => {
        const offer = await evm.fetchDeployOffer(collectionId);
        return evm.deployCollection({ collectionId, chainId: offer.chainId, args: offer.args, offerToken: offer.offerToken });
      };
      let r;
      if (hasPendingEvmDeploy(collectionId) && evmChain) {
        try {
          r = await evm.deployCollection({ collectionId, chainId: evmChain.id });
        } catch (e) {
          // The remembered deploy was dropped/reverted and forgotten: deploy afresh.
          if (e instanceof EvmNftError && e.code === "NO_OFFER") r = await fresh();
          else throw e;
        }
      } else {
        r = await fresh();
      }
      setLast(`Deployed at ${r.contractAddress} · tx ${r.deployTx.slice(0, 10)}…`);
      setPending(false);
      onDone?.("create");
      router.refresh();
    } catch (e) {
      setError(thrownErrorCopy(e, "The deploy didn't go through — try again."));
      setPending(hasPendingEvmDeploy(collectionId));
    } finally {
      setBusy(null);
    }
  }

  async function claim() {
    if (!contractAddress || !evmChain) return;
    setBusy("claim");
    setError(null);
    try {
      const r = await evm.claimProceeds({ chainId: evmChain.id, contract: contractAddress as `0x${string}` });
      setLast(`Claimed · tx ${r.txHash.slice(0, 10)}…${r.splitTx ? ` (royalty split ${r.splitTx.slice(0, 10)}…)` : ""}`);
      await loadProceeds();
      onDone?.("claim");
    } catch (e) {
      setError(thrownErrorCopy(e, "The claim didn't go through — try again."));
    } finally {
      setBusy(null);
    }
  }

  if (View) {
    // The contract splits what a resale sent it by the two rates: Sigma's 1%, and the rest to
    // whoever made it.
    const owed = proceeds && proceeds.claimable + (proceeds.unsplitRoyalty * BigInt(royaltyBps)) / BigInt(100 + royaltyBps);
    return (
      <View
        network={chain === "ROBINHOOD" ? "robinhood" : "ethereum"}
        {...{ live, pending, royaltyBps, busy, error }}
        usd={owed === null || !ethUsd ? null : (Number(owed) / 1e18) * ethUsd}
        some={owed !== null && owed > 0n}
        onCreate={() => void deploy()}
        onClaim={() => void claim()}
      />
    );
  }

  return (
    <section className="rounded-2xl border border-ink-700 bg-ink-800 p-4" aria-label="On chain">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">On chain · {meta.label}</h2>
        <span className="font-mono text-[11px] text-ink-500">
          royalty {royaltyBps / 100}% + Sigma 1% = {(100 + royaltyBps) / 100}%
        </span>
      </div>

      {!live ? (
        <>
          <p className="mt-2 text-[12.5px] leading-snug text-ink-300">
            {pending
              ? "Your collection is created. One more click finishes it, and it costs nothing."
              : `This creates the collection on ${meta.label}: your price, supply and ${
                  royaltyBps / 100
                }% royalty are fixed in it for good, and Sigma keeps 1% of each mint. You pay the network fee.`}
          </p>
          <SlideOnPhone
            className="mt-3"
            // One that landed already is only written down.
            when={!pending}
            label={busy === "deploy" ? "Creating…" : "Slide to create"}
            ready={busy === null}
            busy={busy === "deploy"}
            onConfirm={() => void deploy()}
          >
          <button
            type="button"
            disabled={busy !== null}
            onClick={deploy}
            className={cn(
              "mt-3 inline-flex items-center gap-2 rounded-xl bg-green-500 px-4 py-2 text-[13px] font-bold text-black transition",
              busy ? "opacity-60" : "hover:bg-green-400"
            )}
          >
            {busy === "deploy" ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />}
            {pending ? "Finish" : `Deploy on ${meta.label}`}
          </button>
          </SlideOnPhone>
        </>
      ) : (
        <>
          <p className="mt-2 font-mono text-[11.5px] text-ink-400">
            contract{" "}
            <a href={explorerAddress(contractAddress!)} target="_blank" rel="noreferrer" className="text-blue-400 hover:underline">
              {contractAddress}
            </a>
          </p>
          <div className="mt-3 rounded-xl border border-ink-700 bg-ink-900/60 p-3 text-[12.5px] leading-snug text-ink-300">
            <p>
              Your proceeds:{" "}
              <span className="font-semibold text-white">
                {proceeds ? usdOf(proceeds.claimable, ethUsd) ?? "—" : "—"}
              </span>
              {proceeds ? <span className="text-ink-500"> ({formatEther(proceeds.claimable)} ETH)</span> : null}
              {" "}— 99% of every mint, plus your share of any royalty paid to the contract.
            </p>
            {proceeds && proceeds.unsplitRoyalty > 0n ? (
              <p className="mt-1 text-ink-400">
                Royalty received, not yet split: {formatEther(proceeds.unsplitRoyalty)} ETH — claiming splits it first.
              </p>
            ) : null}
            <SlideOnPhone
              className="mt-2"
              when={busy === "claim" || (proceeds !== null && (proceeds.claimable > 0n || proceeds.unsplitRoyalty > 0n))}
              label={busy === "claim" ? "Claiming…" : "Slide to claim"}
              ready={busy === null}
              busy={busy === "claim"}
              onConfirm={() => void claim()}
            >
            <button
              type="button"
              disabled={busy !== null || !proceeds || (proceeds.claimable === 0n && proceeds.unsplitRoyalty === 0n)}
              onClick={claim}
              className={cn(
                "mt-2 inline-flex items-center gap-2 rounded-xl border border-green-500/60 px-3 py-1.5 text-[12.5px] font-bold text-green-300 transition",
                busy ? "opacity-60" : "hover:bg-green-500/10"
              )}
            >
              {busy === "claim" ? <Loader2 size={13} className="animate-spin" /> : null}
              Claim proceeds
            </button>
            </SlideOnPhone>
          </div>
        </>
      )}

      {last ? <p className="mt-3 font-mono text-[11.5px] text-green-300">{last}</p> : null}
      {error ? <p className="mt-3 text-[12.5px] leading-snug text-rose-300">{error}</p> : null}
    </section>
  );
}
