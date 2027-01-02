"use client";

// The creator's chain panel on a collection page: put the collection on
// chain (mpl-core collection + sigma-nft-royalty initialize, one signature),
// then mint pieces into it. Creator-only — the collection's update authority
// is the only key that can mint into it today (nftCore.ts header).
//
// Every figure shown comes back from the server AFTER it re-read the chain
// (/confirm, /mints); nothing here advances a counter on its own.

import { useCallback, useEffect, useState, type ComponentType } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { SlideOnPhone } from "@/components/ui/SlideOnPhone";
import {
  claimRoyalties,
  createCollectionOnChain,
  enablePublicMint,
  mintNextAsset,
  readRoyalties,
  type RoyaltyView,
} from "@/lib/solana/nftCoreClient";
import { thrownErrorCopy } from "@/lib/mint/viewerError";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

/** What the phone's own drawing of this panel is made from (collections/phone/ChainTools):
 *  the same state and the same steps, without the card. */
export interface SolanaTools {
  live: boolean;
  soldOut: boolean;
  publicMint: boolean;
  /** Where the time that buyers have for it stands. */
  when: "soon" | "live" | "over";
  minted: number;
  royaltyBps: number;
  collectionMint: string | null;
  busy: "create" | "mint" | "enable" | null;
  error: string | null;
  onCreate: () => void;
  onOpen: () => void;
  onMint: () => void;
  onDone?: (what: ToolDone) => void;
}

/** What has just gone through. */
export type ToolDone = "create" | "enable" | "mint" | "claim" | "generate";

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
  when = "live",
  view: View,
  onDone,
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
  /** For `view` alone. */
  when?: SolanaTools["when"];
  /** Drawn by this in place of the card. */
  view?: ComponentType<SolanaTools>;
  onDone?: (what: ToolDone) => void;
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
      onDone?.("create");
      router.refresh();
    } catch (e) {
      setError(thrownErrorCopy(e, "The chain step failed — try again shortly."));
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
      onDone?.("enable");
      router.refresh();
    } catch (e) {
      setError(thrownErrorCopy(e, "Enabling public minting failed — try again shortly."));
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
      setLast(`Minted #${r.itemIndex}: ${r.asset.slice(0, 6)}… · ${r.minted}/${r.supply} · tx ${r.txSig.slice(0, 8)}…`);
      onDone?.("mint");
      router.refresh();
    } catch (e) {
      setError(thrownErrorCopy(e, "The mint failed — try again shortly."));
    } finally {
      setBusy(null);
    }
  }

  if (View) {
    return (
      <View
        {...{ live, soldOut, publicMint, when, minted, royaltyBps, collectionMint, busy, error, onDone }}
        onCreate={() => void putOnChain()}
        onOpen={() => void openToBuyers()}
        onMint={() => void mintOne()}
      />
    );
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
            This puts the collection on the network and fixes your {royaltyBps / 100}% royalty for good. Nothing can be
            minted before that.
          </p>
          <SlideOnPhone
            className="mt-3"
            label={busy === "create" ? "Creating…" : "Slide to create"}
            ready={busy === null}
            busy={busy === "create"}
            onConfirm={() => void putOnChain()}
          >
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
          </SlideOnPhone>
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
                Only you can mint today. Open it, and buyers mint for themselves at your price plus Sigma&apos;s 1%.
              </p>
              <SlideOnPhone
                className="mt-2 [--slide-words:16px]"
                label={busy === "enable" ? "Opening…" : "Slide to open to buyers"}
                ready={busy === null}
                busy={busy === "enable"}
                onConfirm={() => void openToBuyers()}
              >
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
              </SlideOnPhone>
            </div>
          ) : (
            <p className="mt-2 font-mono text-[11.5px] text-green-300/80">public minting on</p>
          )}
          <SlideOnPhone
            className="mt-3"
            when={!soldOut}
            label={busy === "mint" ? "Minting…" : `Slide to mint #${minted}`}
            ready={busy === null}
            busy={busy === "mint"}
            onConfirm={() => void mintOne()}
          >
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
          </SlideOnPhone>
          {collectionMint ? <RoyaltiesBlock collectionMint={collectionMint} /> : null}
        </>
      )}

      {last ? <p className="mt-3 font-mono text-[11.5px] text-green-300">{last}</p> : null}
      {error ? <p className="mt-3 text-[12.5px] leading-snug text-rose-300">{error}</p> : null}
    </section>
  );
}

/** The same of what the resales have brought in. */
export interface RoyaltyTools {
  /** Null until it is read, and until the rate is known. */
  usd: number | null;
  /** There is something to claim. */
  some: boolean;
  /** Another wallet made it. */
  stranger: boolean;
  loading: boolean;
  busy: boolean;
  error: string | null;
  onClaim: () => void;
  onAgain: () => void;
}

const solFigure = (l: bigint) => (Number(l) / 1e9).toFixed(Number(l) >= 1e9 ? 2 : 4);

/** Resale royalties land on the collection's RoyaltyConfig PDA (the sole
 *  creator on the Royalties plugin). This reads that splitter for the
 *  connected wallet and collects in one signature: `split` whatever arrived
 *  since the last split, then `claim` this wallet's ledger. Figures are
 *  re-read from the chain after the claim; nothing is assumed. */
export function RoyaltiesBlock({ collectionMint, view: View, onDone }: { collectionMint: string; view?: ComponentType<RoyaltyTools>; onDone?: (what: ToolDone) => void }) {
  const { price: solUsd } = useSolUsd();
  const [view, setView] = useState<RoyaltyView | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setView(await readRoyalties(collectionMint));
      setError(null);
    } catch (e) {
      setView(null);
      setError(thrownErrorCopy(e, "Couldn't read royalties right now. Try again shortly."));
    } finally {
      setLoading(false);
    }
  }, [collectionMint]);

  useEffect(() => {
    void load();
  }, [load]);

  const total = view ? view.claimableLamports + view.pendingShareLamports : 0n;
  const usdFigure =
    solUsd === null
      ? "—"
      : `$${((Number(total) / 1e9) * solUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const idle = claiming || loading || total === 0n;

  async function claim() {
    const claimed = total;
    setClaiming(true);
    setError(null);
    try {
      const r = await claimRoyalties({ collectionMint });
      setView(r.after);
      setLast(`Claimed ${solFigure(claimed)} SOL · tx ${r.txSig.slice(0, 8)}…`);
      onDone?.("claim");
    } catch (e) {
      setError(thrownErrorCopy(e, "The claim failed. Try again shortly."));
    } finally {
      setClaiming(false);
    }
  }

  if (View) {
    return (
      <View
        usd={view === null || solUsd === null ? null : (Number(total) / 1e9) * solUsd}
        some={total > 0n}
        stranger={view?.role === null}
        busy={claiming}
        {...{ loading, error }}
        onClaim={() => void claim()}
        onAgain={() => void load()}
      />
    );
  }

  return (
    <div className="mt-3 rounded-xl border border-ink-700 bg-ink-900/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[12.5px] font-semibold text-white">Resale royalties</p>
        {loading ? <Loader2 size={12} className="animate-spin text-ink-500" /> : null}
      </div>
      {view && view.role === null ? (
        <p className="mt-1 text-[12.5px] leading-snug text-ink-300">
          This wallet isn&apos;t the creator wallet recorded on chain for this collection, so it can&apos;t
          claim its royalties. Connect the wallet that put the collection on chain.
        </p>
      ) : view ? (
        <>
          <p className="mt-1 text-[12.5px] leading-snug text-ink-300">
            Royalties from every resale collect in the collection&apos;s splitter. Claiming moves your share
            to this wallet.
          </p>
          <p className="mt-2 text-[13px] text-white">
            <span className="font-semibold">{usdFigure}</span>{" "}
            <span className="font-mono text-[11.5px] text-ink-400">≈ {solFigure(total)} SOL</span>
          </p>
          <SlideOnPhone
            className="mt-2"
            when={claiming || total > 0n}
            label={claiming ? "Claiming…" : "Slide to claim"}
            ready={!idle}
            busy={claiming}
            onConfirm={() => void claim()}
          >
          <button
            type="button"
            disabled={idle}
            onClick={claim}
            className={cn(
              "mt-2 inline-flex items-center gap-2 rounded-xl border border-green-500/60 px-3 py-1.5 text-[12.5px] font-bold text-green-300 transition",
              idle ? "opacity-60" : "hover:bg-green-500/10"
            )}
          >
            {claiming ? <Loader2 size={13} className="animate-spin" /> : null}
            {total === 0n ? "Nothing to claim yet" : "Claim royalties"}
          </button>
          </SlideOnPhone>
        </>
      ) : null}
      {last ? <p className="mt-2 font-mono text-[11.5px] text-green-300">{last}</p> : null}
      {error ? (
        <p className="mt-2 text-[12.5px] leading-snug text-rose-300">
          {error}{" "}
          <button type="button" onClick={() => void load()} className="underline">
            Retry
          </button>
        </p>
      ) : null}
    </div>
  );
}
