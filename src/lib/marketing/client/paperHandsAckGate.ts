// The gate between "a claimant is about to sell" and "the claimant has read
// the paper-hands sentence" — the piece that was missing (audit 2026-10-17,
// high #3): buildPaperHandsPrepay refused with PAPER_HANDS_ACK_REQUIRED but
// nothing ever showed the sentence, so every claimant's first sell was refused
// forever.
//
// Shape: the sell path (useSigma.sell / useSigmaDex swap-out, through
// buildPaperHandsPrepay) calls requestPaperHandsAck(); if this browser has
// already recorded the acknowledgement it resolves true at once; otherwise it
// asks the ONE registered prompter — the modal host mounted in the app shell
// (src/components/wallet/PaperHandsDisclosureAck.tsx) — and resolves with the
// holder's answer. Confirming records the acknowledgement (localStorage, per
// wallet + mint — see disclosure.ts for why that is the honest scope), so it
// is never asked again on this device. No prompter mounted (a script, a test,
// a surface outside the shell) resolves false, and the caller refuses exactly
// as before: fail closed, never silently open.
//
// ISOMORPHIC and dependency-free apart from disclosure.ts.
import { acknowledgePaperHands, hasAcknowledgedPaperHands } from "./disclosure";

export interface PaperHandsAckRequest {
  wallet: string;
  mint: string;
}
export type PaperHandsAckPrompter = (req: PaperHandsAckRequest) => Promise<boolean>;

let prompter: PaperHandsAckPrompter | null = null;
let inflight: Promise<boolean> | null = null;

/** Mount-time registration by the modal host. Returns the unregister. */
export function registerPaperHandsAckPrompter(fn: PaperHandsAckPrompter): () => void {
  prompter = fn;
  return () => {
    if (prompter === fn) prompter = null;
  };
}

/** True when a prompter is mounted — surfaces can tell the holder the
 *  acknowledgement will be asked for in place rather than refused. */
export function paperHandsAckPrompterMounted(): boolean {
  return prompter !== null;
}

/** Resolve true once the holder has acknowledged for (wallet, mint) — from
 *  the record, or from the prompt. False when declined or when nothing can
 *  prompt. One prompt at a time: a second request waits for the first. */
export async function requestPaperHandsAck(wallet: string, mint: string): Promise<boolean> {
  if (hasAcknowledgedPaperHands(wallet, mint)) return true;
  if (!prompter) return false;
  if (inflight) await inflight.catch(() => false);
  if (hasAcknowledgedPaperHands(wallet, mint)) return true;
  const ask = prompter;
  const p = ask({ wallet, mint }).then((ok) => {
    if (ok) acknowledgePaperHands(wallet, mint);
    return ok;
  });
  inflight = p;
  try {
    return await p;
  } finally {
    if (inflight === p) inflight = null;
  }
}
