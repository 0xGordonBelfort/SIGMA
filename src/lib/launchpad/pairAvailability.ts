// Can this row be the launch's liquidity pair TODAY?
//
// Derived, never declared. The picker is handed this function instead of
// deciding for itself, so there is exactly one answer to "is this selectable"
// and the composer re-asks the same one at submit. A UI that computes its own
// gating is a second source of truth about what the chain accepts — which is
// how you ship a picker offering a pair the program rejects.
//
// ⚠️ THE SENTENCES ARE NOT HERE. Every reason is `PAIR_REASON` from
// quoteAssets.ts, the registry, so the grey row, the registry's admission error
// and the composer's refusal are one set of words. This file used to type its
// own ("the curve has no quote vault — it holds lamports on the Market PDA") and
// kept saying it for a release after the f294aa37 launchpad shipped the vault
// (corrected 2026-10-17). The one sentence that IS here, the holders rule, is a
// contract rule rather than an asset fact, and launchSplit.ts's form refusal is
// meant to import it from here for the same reason.

import {
  TRANSPORT_SUPPORT,
  QUOTE_DECIMALS_SUPPORTED,
  PAIR_REASON,
  disabledReasons,
  quoteAssetByKey,
} from "@/lib/launchpad/quoteAssets";
import type { PairAvailability, PairRow } from "@/lib/launchpad/pairTabs";

export type { PairAvailability } from "@/lib/launchpad/pairTabs";

/**
 * O6 (docs/fee-split-pivot-2026-10-11.md): a holders share cannot ride on a pair
 * market. The program refuses it twice — `init_quote_config` and both v2 trade
 * paths raise `SplitHoldersOnQuoteMarket` when `holders_bps > 0` — because
 * Gold's holders vault is native-coin-denominated until Gold admits the pair
 * asset. Gold Standard is exactly "holders > 0" (pre-launch marketing §3.1), so
 * with it picked no addressed row can be the pair.
 *
 * The founder-facing wording of 2026-10-17, verbatim. Exported once:
 * launchSplit.ts's `SPLIT_HOLDERS_ON_PAIR` should read this, so the composer's
 * refusal and the picker's grey reason cannot drift apart.
 */
export const HOLDERS_ON_PAIR_SENTENCE =
  "Gold Standard pays holders in the chain's native coin — a holders share can't ride on a pair market yet.";

/** What the rest of the launch implies about its pair. `holdersShare` is
 *  "the split gives holders a share" (holdersBps > 0) — a fact about the split,
 *  never a contract name, so this file has no contract-kind branch to keep in
 *  step (and no Bagwork branch: verify-fee-invariants §4d). */
export type PairContext = { readonly holdersShare: boolean };

const NO_CONTEXT: PairContext = { holdersShare: false };

export function availabilityForPair(p: PairRow, ctx: PairContext = NO_CONTEXT): PairAvailability {
  const reasons: string[] = [];
  const chain = p.chain ?? "solana";
  const reg = quoteAssetByKey(p.key);

  if (reg && reg.chain !== chain) {
    // Fail closed. A registry row offered on the wrong chain — "robinhood:native"
    // handed in without its `chain` — would otherwise pass every Solana check
    // below (no address, calibrated, fed) and come out selectable.
    reasons.push(PAIR_REASON.wrongChain(reg.chain, chain));
  } else if (reg) {
    // The hand-curated registry knows this asset: its own refusal, on both
    // chains. Robinhood rows always land here — they are registry rows.
    reasons.push(...disabledReasons(reg));
  } else if (chain === "solana" && p.address !== null) {
    // A catalogue row the registry does not know. The same facts the registry
    // would state, read off the row (decimals and token program were read from
    // the mint account), plus the calibration it cannot have.
    const transport = TRANSPORT_SUPPORT.solana;
    if (!transport.nonNative) reasons.push(PAIR_REASON.pairsOff.solana);
    if (p.tokenProgram === "token-2022" && !transport.token2022) reasons.push(PAIR_REASON.token2022);
    // ⚠️ STATED NOW, NOT ON THE FLIP. `init_quote_config` require!s
    // quote_mint.decimals == QUOTE_DECIMALS_SUPPORTED (QuoteScaleUnsupported).
    // The transport reason hides this while nonNative is false, which is exactly
    // why it is worth saying before the flag moves rather than discovering it
    // after. verify-quote-registry §10 keeps the mirror equal to the Rust.
    if (p.decimals !== QUOTE_DECIMALS_SUPPORTED) reasons.push(PAIR_REASON.scale(p.decimals));
    reasons.push(PAIR_REASON.notInRegistry);
  } else {
    // An unregistered native row, or a Robinhood row the registry does not know.
    // Neither exists (Robinhood rows are mapped FROM the registry); refuse rather
    // than guess.
    reasons.push(PAIR_REASON.notInRegistry);
  }

  // Appended, not prepended: while the transport reason holds it is the truer
  // first line (switching contracts would not open a pair today). The day it
  // clears, this becomes `reasons[0]` on its own.
  if (ctx.holdersShare && p.address !== null) reasons.push(HOLDERS_ON_PAIR_SENTENCE);

  return { selectable: reasons.length === 0, reasons };
}
