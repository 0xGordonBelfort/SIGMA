import {
  Commitment,
  Connection,
  RpcResponseAndContext,
  SignatureResult,
  TransactionConfirmationStrategy,
  TransactionExpiredBlockheightExceededError,
  TransactionSignature,
} from "@solana/web3.js";

/**
 * A Connection whose `confirmTransaction` NEVER WAITS ON THE WEBSOCKET.
 *
 * ⚠️ THE BLOCKHASH STRATEGY ALONE DOES NOT FIX A DROPPED SUBSCRIPTION.
 * In @solana/web3.js 1.98 both forms of `confirmTransaction` — the deprecated
 * bare signature AND `{ signature, blockhash, lastValidBlockHeight }` — learn
 * of success from ONE `signatureSubscribe` on the Connection's websocket, plus
 * a single `getSignatureStatus` that only runs once that subscription reports
 * "subscribed". The blockhash form polls nothing but `getBlockHeight` over
 * HTTP, so on a socket that has gone quiet it fails exactly like the legacy
 * form, only later: TransactionExpiredBlockheightExceededError after ~150
 * blocks instead of TransactionExpiredTimeoutError after 30 s. Anchor 0.31's
 * `sendAndConfirm` is no way out either — given no `blockhash` in its options
 * it calls the bare-signature form.
 *
 * MEASURED 2026-10-18, two full runs: 23 and 17 failures, every one inside
 * tests/launch-referral.ts and every one a confirmation on that file's own
 * Connection — 39 bare-signature airdrop confirms timing out, and one
 * blockhash-strategy `sendAndConfirmTransaction` exceeding its block height.
 * Every other file before and after passed, each on its own Connection. Once
 * that socket stopped delivering, nothing in it recovered for the rest of the
 * file and nothing was logged: no `ws error`, no `signatureSubscribe error`.
 *
 * This asks the question over HTTP instead: `getSignatureStatuses` until the
 * signature reaches the commitment, bounded by the BLOCKHASH's expiry. It
 * declares a transaction dead only when block height has passed
 * `lastValidBlockHeight` and the status cache has never seen the signature,
 * at which point no later block can include it. Every path that confirms
 * through a Connection lands here: Anchor's `.rpc()`, web3's
 * `sendAndConfirmTransaction`, and every @solana/spl-token helper.
 */
export class PollingConnection extends Connection {
  async confirmTransaction(
    strategy: TransactionConfirmationStrategy | TransactionSignature,
    commitment?: Commitment
  ): Promise<RpcResponseAndContext<SignatureResult>> {
    // Durable-nonce confirmations have no block-height bound; no suite sends one.
    if (typeof strategy !== "string" && !("lastValidBlockHeight" in strategy)) {
      return super.confirmTransaction(strategy, commitment);
    }
    const want = commitment ?? this.commitment ?? "finalized";
    const signature = typeof strategy === "string" ? strategy : strategy.signature;
    // A bare signature carries no expiry. The latest blockhash NOW is at least as
    // new as the one the transaction was signed with, so its lastValidBlockHeight
    // is a bound the transaction cannot outlive — later than the real one, never
    // earlier, so a live transaction is never declared dead.
    const lastValidBlockHeight =
      typeof strategy === "string"
        ? (await this.getLatestBlockhash("confirmed")).lastValidBlockHeight
        : strategy.lastValidBlockHeight;

    for (;;) {
      const { context, value } = await this.getSignatureStatuses([signature]);
      const status = value[0];
      if (status && reached(status.confirmationStatus, want)) {
        return { context, value: { err: status.err } };
      }
      // A status below the commitment means it LANDED and is still climbing —
      // expiry no longer applies to it.
      if (!status && (await this.getBlockHeight("confirmed")) > lastValidBlockHeight) {
        // One last look: it may have landed in the block that crossed the line.
        const last = (await this.getSignatureStatuses([signature])).value[0];
        if (!last) throw new TransactionExpiredBlockheightExceededError(signature);
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

/** Half a localnet slot. */
const POLL_MS = 200;

const LEVEL: Record<string, number> = {
  processed: 0, recent: 0,
  confirmed: 1, single: 1, singleGossip: 1,
  finalized: 2, max: 2, root: 2,
};
const reached = (got: string | undefined | null, want: Commitment) =>
  got != null && LEVEL[got] >= LEVEL[want];
