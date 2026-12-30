"use client";

// The buyer's Mint button on a collection page: price in USD with the live
// SOL figure and Sigma's 1% fee, one wallet prompt, the result read back from
// the server after it co-signed and sent. Shown only when the creator opened
// the collection to public minting (Collection.mintDelegate) and the drop is
// live; the creator's own free mint lives in CollectionChainPanel.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { SlideOnPhone } from "@/components/ui/SlideOnPhone";
import { buyMint, quoteBuyMint, type MintQuoteView } from "@/lib/solana/nftCoreClient";
import { thrownErrorCopy } from "@/lib/mint/viewerError";
import { promptAfterTrade } from "@/lib/thesis/postTradePrompt";
import { nftTrade } from "@/lib/thesis/postTradeAssets";

const sol = (l: bigint) => (Number(l) / 1e9).toFixed(Number(l) >= 1e9 ? 2 : 4);
const usd = (m: bigint) => (Number(m) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });

export function PublicMintButton({ collectionId, name, minted, supply }: { collectionId: string; name: string; minted: number; supply: number }) {
  const router = useRouter();
  const [quote, setQuote] = useState<MintQuoteView | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      quoteBuyMint(collectionId)
        .then((q) => alive && (setQuote(q), setQuoteErr(null)))
        .catch((e) => alive && setQuoteErr(thrownErrorCopy(e, "Pricing unavailable — try again shortly.")));
    load();
    const t = window.setInterval(load, 30_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [collectionId, minted]);

  async function mint() {
    setBusy(true);
    setError(null);
    try {
      const r = await buyMint({ collectionId, name });
      setLast(`Minted #${r.itemIndex} → ${r.asset.slice(0, 6)}… · paid ${sol(r.paidLamports)} SOL + ${sol(r.feeLamports)} SOL fee · ${r.minted}/${r.supply}`);
      // The mint landed (buyMint throws on anything else): the post-trade
      // prompt (src/lib/thesis/postTradePrompt.ts).
      promptAfterTrade(nftTrade({ collectionId, name, chain: "solana", id: r.txSig }));
      router.refresh();
    } catch (e) {
      setError(thrownErrorCopy(e, "The mint failed — try again shortly."));
    } finally {
      setBusy(false);
    }
  }

  const soldOut = minted >= supply;
  return (
    <section className="rounded-2xl border border-ink-700 bg-ink-800 p-4" aria-label="Mint">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">Mint</h2>
        <span className="font-mono text-[11px] text-ink-500">
          {minted}/{supply} minted
        </span>
      </div>
      {quote ? (
        <p className="mt-2 text-[12.5px] leading-snug text-ink-300">
          {quote.priceMicroUsd === 0n ? (
            <>Free — you pay only the network fee.</>
          ) : (
            <>
              <span className="font-semibold text-white">${usd(quote.priceMicroUsd)}</span> ≈ {sol(quote.priceLamports)} SOL at ${quote.solUsd.toFixed(2)},
              plus Sigma&apos;s 1% fee ({sol(quote.feeLamports)} SOL) and the network fee.
            </>
          )}
        </p>
      ) : (
        <p className="mt-2 text-[12.5px] text-ink-400">{quoteErr ?? "Pricing…"}</p>
      )}
      <SlideOnPhone
        className="mt-3"
        when={!soldOut && quote !== null}
        label={busy ? "Minting…" : `Slide to mint #${quote?.itemIndex}`}
        ready
        busy={busy}
        onConfirm={() => void mint()}
      >
      <button
        type="button"
        disabled={busy || soldOut || !quote}
        onClick={mint}
        className={cn(
          "mt-3 inline-flex items-center gap-2 rounded-xl bg-green-500 px-4 py-2 text-[13px] font-bold text-black transition",
          busy || soldOut || !quote ? "opacity-60" : "hover:bg-green-400"
        )}
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : null}
        {soldOut ? "Minted out" : quote ? `Mint #${quote.itemIndex}` : "Mint"}
      </button>
      </SlideOnPhone>
      {last ? <p className="mt-3 font-mono text-[11.5px] text-green-300">{last}</p> : null}
      {error ? <p className="mt-3 text-[12.5px] leading-snug text-rose-300">{error}</p> : null}
    </section>
  );
}
