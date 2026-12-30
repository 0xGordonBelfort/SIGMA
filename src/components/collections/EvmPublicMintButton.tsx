"use client";

// The Mint button for an EVM collection (Robinhood Chain / Ethereum): the USD
// price with the ETH the contract will take, one wallet prompt from the
// signed-in user's Sigma embedded wallet, and the result recorded by
// /api/collections/[id]/evm/mints after the server re-read the Minted event.
//
// ── THE PRICE SHOWN IS WHAT THE BUYER PAYS NOW (2026-11-15) ──
// The charge is the CONTRACT's mintPriceWei: fixed at deploy, exact payment
// (SigmaBasicNFT.mint reverts on anything else). It is an amount of ETH, so
// its dollar value moves with ETH. This used to print the row's USD — the
// creator's price on the day they deployed — in bold beside it: a collection
// listed at $10 when ETH was $2,000 still said "$10" at $3,000 while taking
// $15. The bold figure is now the contract's wei at the LIVE ETH/USD rate,
// with the exact ETH beside it, and the row's USD appears only as what it is:
// the price listed at deploy. When the rate is not available the dollar
// figure is withheld, never substituted (the usdDisplay rule), and the exact
// ETH is still stated.
//
// Sigma's 1% comes OUT of that price on EVM (claimable[treasury]); nothing is
// added on top. The Solana button (PublicMintButton) is untouched.
//
// Errors shown here are viewer copy only (founder 2026-11-12): thrown errors
// go through thrownErrorCopy, so a node's or wallet's raw text reaches the
// console and never the card.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { formatEther } from "viem";
import { cn } from "@/lib/utils";
import { SlideOnPhone } from "@/components/ui/SlideOnPhone";
import { evmChainForMintChain } from "@/lib/wallets/evmChains";
import { useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { useEvmNftCollection } from "@/lib/evm/nft/useEvmNftCollection";
import { thrownErrorCopy } from "@/lib/mint/viewerError";
import { promptAfterTrade } from "@/lib/thesis/postTradePrompt";
import { nftTrade } from "@/lib/thesis/postTradeAssets";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function EvmPublicMintButton({
  collectionId,
  name,
  chain,
  contractAddress,
  priceUsd,
  minted,
  supply,
}: {
  collectionId: string;
  /** The collection's name, for the post-trade prompt. */
  name: string;
  chain: "ROBINHOOD" | "ETHEREUM";
  contractAddress: string;
  /** The price the creator listed in USD when they deployed
   *  (Collection.mintPriceMicroUsd), or null. NOT the charge — see above. */
  priceUsd: number | null;
  minted: number;
  supply: number;
}) {
  const router = useRouter();
  const evm = useEvmNftCollection();
  const chainId = evmChainForMintChain(chain).id;
  // "robinhood" names the ETH/USD feed. Both chains this button serves pay in
  // ETH (Robinhood Chain's native coin is ETH), so it is the right rate for
  // an Ethereum row as well; there is no separate feed to choose between.
  const { price: ethUsd } = useNativeUsd("robinhood");
  const [state, setState] = useState<{ mintPriceWei: bigint; totalMinted: bigint; maxSupply: bigint; mintingOpen: boolean } | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const { readMintState } = evm;

  useEffect(() => {
    let alive = true;
    const load = () =>
      readMintState(chainId, contractAddress as `0x${string}`)
        .then((s) => alive && (setState(s), setReadErr(null)))
        .catch((e) => alive && setReadErr(thrownErrorCopy(e, "Couldn't read this collection from the chain just now.")));
    load();
    const t = window.setInterval(load, 30_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [readMintState, chainId, contractAddress, minted]);

  async function mint() {
    setBusy(true);
    setError(null);
    try {
      const r = await evm.mint({ collectionId, chainId, contract: contractAddress as `0x${string}` });
      setLast(`Minted token #${r.tokenId} · ${r.minted}/${r.supply} · tx ${r.txHash.slice(0, 10)}…`);
      // The mint was confirmed and recorded (evm.mint throws on anything
      // else): the post-trade prompt (src/lib/thesis/postTradePrompt.ts).
      promptAfterTrade(
        nftTrade({ collectionId, name, chain: chain === "ROBINHOOD" ? "robinhood" : "ethereum", id: r.txHash })
      );
      router.refresh();
    } catch (e) {
      setError(thrownErrorCopy(e, "The mint didn't go through — try again."));
    } finally {
      setBusy(false);
    }
  }

  const onChainMinted = state ? Number(state.totalMinted) : minted;
  const cap = state ? Number(state.maxSupply) : supply;
  const soldOut = onChainMinted >= cap;
  const closed = state ? !state.mintingOpen : false;
  const disabled = busy || soldOut || closed || !state;
  // The contract's wei at the live rate — null while the rate is not known.
  const liveUsd = state && ethUsd ? (Number(state.mintPriceWei) / 1e18) * ethUsd : null;
  return (
    <section className="rounded-2xl border border-ink-700 bg-ink-800 p-4" aria-label="Mint">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">Mint</h2>
        <span className="font-mono text-[11px] text-ink-500">
          {onChainMinted}/{cap} minted
        </span>
      </div>
      {state ? (
        <p className="mt-2 text-[12.5px] leading-snug text-ink-300">
          {state.mintPriceWei === 0n ? (
            <>Free — you pay only the network fee.</>
          ) : (
            <>
              <span data-testid="evm-mint-live-usd" className="font-semibold text-white">
                {liveUsd != null ? `≈ ${usd(liveUsd)}` : `${formatEther(state.mintPriceWei)} ETH`}
              </span>{" "}
              {liveUsd != null ? <>at today&apos;s ETH price — </> : <>— </>}
              the contract takes exactly {formatEther(state.mintPriceWei)} ETH (fixed when the creator deployed), plus the
              network fee. Sigma&apos;s 1% comes out of that price; nothing is added on top.
              {priceUsd != null && priceUsd > 0 ? (
                <span className="text-ink-500"> Listed at {usd(priceUsd)} when it was deployed.</span>
              ) : null}
            </>
          )}
        </p>
      ) : (
        <p className="mt-2 text-[12.5px] text-ink-400">{readErr ?? "Reading the contract…"}</p>
      )}
      <SlideOnPhone
        className="mt-3"
        when={!soldOut && !closed && state !== null}
        label={busy ? "Minting…" : `Slide to mint #${onChainMinted + 1}`}
        ready
        busy={busy}
        onConfirm={() => void mint()}
      >
      <button
        type="button"
        disabled={disabled}
        onClick={mint}
        className={cn(
          "mt-3 inline-flex items-center gap-2 rounded-xl bg-green-500 px-4 py-2 text-[13px] font-bold text-black transition",
          disabled ? "opacity-60" : "hover:bg-green-400"
        )}
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : null}
        {soldOut ? "Minted out" : closed ? "Minting closed" : `Mint #${onChainMinted + 1}`}
      </button>
      </SlideOnPhone>
      {/* Said before the mint, in plain words (founder 2026-11-15): on this
          contract the creator can repoint the artwork and traits until they
          choose to lock them, and nothing in the app locks them today. */}
      <p data-testid="evm-mint-mutable-art-note" className="mt-3 text-[11px] leading-snug text-ink-500">
        The creator can change this collection&apos;s artwork and traits after you mint, until they lock the
        metadata on the contract. Supply, price and royalty are fixed and cannot be changed.
      </p>
      {last ? <p className="mt-3 font-mono text-[11.5px] text-green-300">{last}</p> : null}
      {error ? <p className="mt-3 text-[12.5px] leading-snug text-rose-300">{error}</p> : null}
    </section>
  );
}
