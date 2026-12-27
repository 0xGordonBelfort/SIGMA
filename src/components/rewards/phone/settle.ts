// One claim on chain, from the wallet's own screen to a plain answer, for
// CreatorVaults. settle.check.ts runs it.

import { decodeTradeError } from "@/lib/evm/evmTradeCore";
import { EvmClaimError } from "@/lib/evm/useEvmClaims";
import { describeTxError } from "@/lib/solana/describeTxError";
import { TxError } from "@/lib/solana/useSigma";
import { Cancelled } from "./claims";

/** The reader closed the wallet's own screen. */
const saidNo = (e: unknown) => (e instanceof TxError ? e.code === "SIGN_REJECTED" : decodeTradeError(e).code === "USER_REJECTED");

/** Never sent, or refused by the chain itself: the balance is where it was, and
 *  there is no answer to wait for. */
const refused = (e: unknown) => e instanceof EvmClaimError || (e instanceof TxError && (e.code === "SIGN_REJECTED" || Boolean(e.programError)));

/** How many times the balance is read again for a claim that threw. Robinhood's
 *  screen has a Retry, so a no there can follow a yes whose answer was lost:
 *  that one is read once. */
const asks = (e: unknown) => (refused(e) ? 0 : saidNo(e) ? 1 : 8);

/**
 * A claim whose answer was lost may still have been paid. The balance says which
 * it was: gone from the vault, it was claimed. Throws when nothing was claimed,
 * with words for the reader.
 */
export async function settle(run: () => Promise<string>, left: () => Promise<bigint>, was: bigint, every = 2_500): Promise<{ tx: string | null; state: "done" }> {
  try {
    return { tx: await run(), state: "done" };
  } catch (e) {
    for (let i = asks(e); i > 0; i--) {
      await new Promise((r) => setTimeout(r, every));
      if ((await left().catch(() => was)) < was) return { tx: null, state: "done" };
    }
    if (saidNo(e)) throw new Cancelled();
    throw new Error(e instanceof TxError && e.programError ? describeTxError(e) : "The claim didn't go through. Your rewards are still here.");
  }
}
