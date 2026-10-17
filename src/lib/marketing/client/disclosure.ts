// The paper-hands tax DISCLOSURE acknowledgement (docs/marketing-pivot-
// 2026-10-11.md P7, P8): the founder's sentence appears at creation and again
// in the wallet when a claimed allocation lands, and the holder must have seen
// it before the first sell is offered.
//
// ISOMORPHIC, dependency-free. The acknowledgement is per wallet + mint, kept
// in localStorage (this browser only — a holder who acknowledged on one device
// is asked once more on another, which is the honest reading of "they need to
// see it before they can sell"). The sell paths (useSigma.sell / useSigmaDex
// swap-out, through buildPaperHandsPrepay) REFUSE before the wallet prompt
// with PAPER_HANDS_ACK_REQUIRED when a claimant has not acknowledged — AFTER
// asking: paperHandsAckGate.ts routes the request to the modal host mounted in
// the app shell (src/components/wallet/PaperHandsDisclosureAck.tsx), which
// renders the sentence with the one control that records it (built
// 2026-10-17; before that the refusal had no surface and a claimant's first
// sell was refused forever — audit high #3).
// Nothing here is a guess about the chain: `claimant` is read from the
// wallet's PaperHandsRow / MarketingClaim by the caller.

/** P7, verbatim — the founder's copy. The create form prints the same string. */
export const PAPER_HANDS_TAX_DISCLOSURE =
  "Selling more than 20% of your airdrop allocation in any 24-hour window triggers a 33% tax on the excess, paid back to the creator.";

const KEY_PREFIX = "sigma:paper-hands-ack:v1:";

function storage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function paperHandsAckKey(wallet: string, mint: string): string {
  return `${KEY_PREFIX}${wallet}:${mint}`;
}

/** True once this browser recorded the holder's acknowledgement for `mint`. */
export function hasAcknowledgedPaperHands(wallet: string, mint: string): boolean {
  const s = storage();
  if (!s) return false;
  try {
    return s.getItem(paperHandsAckKey(wallet, mint)) === "1";
  } catch {
    return false;
  }
}

/** Record the acknowledgement. Returns false when storage is unavailable (a
 *  private window with storage blocked) — the caller then shows the sentence
 *  again next time rather than pretending it was kept. */
export function acknowledgePaperHands(wallet: string, mint: string): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(paperHandsAckKey(wallet, mint), "1");
    return true;
  } catch {
    return false;
  }
}

/** Forget an acknowledgement (tests, a "show me again" control). */
export function forgetPaperHandsAck(wallet: string, mint: string): void {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(paperHandsAckKey(wallet, mint));
  } catch {
    /* nothing to forget */
  }
}

/** The sentence the sell path refuses with. One line, actionable. */
export const PAPER_HANDS_ACK_REQUIRED_MESSAGE =
  `${PAPER_HANDS_TAX_DISCLOSURE} Acknowledge this in your wallet before your first sell of a claimed allocation.`;
