// One claim on chain, from the slide to a plain answer, for CreatorVaults.
// settle.check.ts runs it.

import { EvmClaimError } from "@/lib/evm/useEvmClaims";
import { NotSent } from "@/lib/privy/quietSend";
import { describeTxError } from "@/lib/solana/describeTxError";
import { TxError } from "@/lib/solana/useSigma";

/** Never sent, or refused by the chain itself: the balance is where it was, and
 *  there is no answer to wait for. */
const refused = (e: unknown) =>
  e instanceof NotSent || e instanceof EvmClaimError || (e instanceof TxError && (e.code === "SIGN_REJECTED" || Boolean(e.programError)));

/** How many times the balance is read again for a claim whose answer was lost. */
const LOOKS = 8;

/**
 * A claim whose answer was lost may still have been paid. The balance says which
 * it was: gone from the vault, it was claimed. Throws when nothing was claimed,
 * with words for the reader.
 */
export async function settle(run: () => Promise<string>, left: () => Promise<bigint>, was: bigint, every = 2_500): Promise<{ tx: string | null; state: "done" }> {
  try {
    return { tx: await run(), state: "done" };
  } catch (e) {
    for (let i = refused(e) ? 0 : LOOKS; i > 0; i--) {
      await new Promise((r) => setTimeout(r, every));
      if ((await left().catch(() => was)) < was) return { tx: null, state: "done" };
    }
    throw new Error(e instanceof TxError && e.programError ? describeTxError(e) : "The claim didn't go through. Your rewards are still here.");
  }
}
