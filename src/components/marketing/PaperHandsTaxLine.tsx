"use client";

// PaperHandsTaxLine — the one sentence SimpleSwapPanel shows above its Sell
// control when the wallet is about to sell more of its allocation claim than
// the free 20% for this 24 h (spec §7.3).
//
// Why a component of its own: SimpleSwapPanel is the LIVE money path and the
// rule there is one additive block, never a fork. Everything this needs —
// the hooked-mint check, the venue-priced token amount, the row read, the
// quote — is async and debounced, and none of it belongs inline in a panel
// that today reads top to bottom.
//
// The line is INFORMATIONAL. Both sell venues prepay the tax on their own
// when the quote says excess > 0 — useSigma.sell on the curve and
// useSigmaDex.swap on the AMM after graduation (the hook measures the two
// identically, so the panel's one line must be true on both); this only tells
// the seller what that prepay will be before they sign. So every failure here
// is swallowed into "no line"
// rather than blocking the sell: a quote the panel cannot make is not a
// reason to refuse a trade the chain will price correctly anyway.
//
// Honest by construction: the amount printed is the exact figure
// `pay_paper_hands_tax(excess)` will move, from the same bigint arithmetic
// the hook runs (onchain/paperHandsMath.ts) on the same clock the prepay
// quotes on (the cluster's, with paperHands.ts's boundary margin); nothing
// is rounded before print except for display.

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { isPaperHandsMint, readMintTransferInfo } from "@/lib/marketing/client/hookAccounts";
import { quotePaperHandsTax } from "@/lib/marketing/client/paperHands";
import { formatBaseUnits, marketingConnection } from "@/lib/marketing/client/send";
import { isPaperhandsProgramConfigured } from "@/lib/marketing/pda";
import { PaperHandsInfoBubble } from "./ScoringInfoBubble";

/** Sized so a typed "1", "12", "125" produces one chain round-trip, not three. */
const DEBOUNCE_MS = 400;

interface TaxLine {
  tax: string;
  excess: string;
}

export function PaperHandsTaxLine({
  mint,
  ticker,
  wallet,
  amountSol,
  tokensForSol,
}: {
  mint: string;
  ticker: string;
  /** The connected signer; no wallet → no row to read → no line. */
  wallet: string | null;
  /** The typed amount already sized in SOL (the panel's `toSol`); null while
   *  the oracle has not loaded or nothing is typed. */
  amountSol: number | null;
  /** The panel's venue-correct SOL → raw tokens conversion. */
  tokensForSol: (amountSol: number) => Promise<bigint>;
}) {
  const [line, setLine] = useState<TaxLine | null>(null);

  useEffect(() => {
    setLine(null);
    if (!wallet || amountSol === null || !Number.isFinite(amountSol) || amountSol <= 0) return;
    if (!isPaperhandsProgramConfigured()) return;
    let mintKey: PublicKey;
    let walletKey: PublicKey;
    try {
      mintKey = new PublicKey(mint);
      walletKey = new PublicKey(wallet);
    } catch {
      // A Robinhood address or a demo mint: the chain guard upstream already
      // refuses the trade; there is no hook to quote.
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const connection = marketingConnection();
        // Legacy mints carry no hook and most launches are legacy: one cheap
        // read spares them the row and allocation reads that follow.
        if (!(await isPaperHandsMint(connection, mintKey))) return;
        // Decimals from the same raw-bytes decode `isPaperHandsMint` just
        // cached (hookAccounts.ts: offset 44 / unpackMint), never from
        // jsonParsed. An RPC that answers that request with its base64
        // fallback hands web3.js a Buffer, and a `?? 0` default there printed
        // base units as whole tokens — a 17-token tax on a 6-decimal mint as
        // "17,000,000". The header's rule is no line, never a wrong one.
        const [amount, { decimals }] = await Promise.all([
          tokensForSol(amountSol),
          readMintTransferInfo(connection, mintKey),
        ]);
        if (stale || amount <= 0n) return;
        // No `now` on purpose: that is the cluster-clock-plus-boundary-margin
        // path `buildPaperHandsPrepay` quotes on, and the line is only true if
        // it quotes there too. Pinning this to Date.now() opts OUT of both
        // (paperHands.ts header), so in the last 60 s of a live window, or on
        // a skewed browser clock, the line printed a tax the prepay then did
        // not charge.
        const quote = await quotePaperHandsTax({ connection, mint: mintKey, wallet: walletKey, amount });
        if (stale || !quote.applies || quote.excess <= 0n) return;
        setLine({
          tax: formatBaseUnits(quote.tax, decimals),
          excess: formatBaseUnits(quote.excess, decimals),
        });
      } catch (e) {
        // No line, not a blocked sell — see the header.
        console.warn("[PaperHandsTaxLine] quote skipped:", e instanceof Error ? e.message : e);
      }
    }, DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [mint, wallet, amountSol, tokensForSol]);

  if (!line) return null;
  return (
    <p
      role="status"
      className="flex items-start gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] font-semibold leading-snug text-amber-200"
    >
      <span className="min-w-0 flex-1">
        Paper-hands tax: {line.tax} ${ticker} to the founder — you&apos;re selling {line.excess} more
        than your free 20% this 24 h.
      </span>
      <PaperHandsInfoBubble align="left" className="mt-px shrink-0" />
    </p>
  );
}
