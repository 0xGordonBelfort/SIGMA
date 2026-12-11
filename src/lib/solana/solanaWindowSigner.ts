// The window signer for a Solana wallet that signs through raw bytes —
// Privy's signSolanaTransaction (snapshot.signSolanaTransaction). Pure (web3.js
// only, no React, no Privy import) so it can be exercised in Node; mounted by
// <SigmaWalletBridge />. See that file for why the Solana signer is built from
// linkedWallets rather than the EVM-only root useWallets() list.
//
//  · `address` is the wallet the app shows and pays from (the caller picks it
//    with findDisplayWallet). Other code reads it as "the user's wallet".
//  · Each signature is made by the wallet the TRANSACTION names as fee payer
//    (legacy `feePayer`, v0 static key 0), and only when that address is one
//    of `allowed` (the user's linked Solana wallets). The signer can't drift
//    from the payer; anything else is refused before the wallet is asked.
//  · Both formats go through `signBytes` (serialized bytes in, signed bytes
//    out). Co-signer signatures already on the transaction (the mint keypair)
//    survive the round trip, and the returned MESSAGE must be byte-identical
//    to the one we built — a wallet that rewrote it is refused.
import { PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";

export type SignSolanaBytes = (args: { transaction: Uint8Array; address: string }) => Promise<Uint8Array>;

export interface SolanaWindowSigner {
  address: string;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
  signVersionedTransaction: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
}

/**
 * Route each signature to the wallet that holds the key: the linked wallet
 * the person made active (Phantom or Backpack, signed in its own extension)
 * when the transaction's payer is that wallet, Privy for every other address.
 * buildSolanaWindowSigner has already refused any payer outside `allowed`, so
 * this only chooses between two signers that are both the user's.
 */
export function routeSolanaSigning(
  linked: { address: string } | null,
  privySign: SignSolanaBytes,
  linkedSign: SignSolanaBytes
): SignSolanaBytes {
  return (args) =>
    linked && args.address === linked.address ? linkedSign(args) : privySign(args);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function buildSolanaWindowSigner(
  address: string,
  allowed: ReadonlySet<string>,
  signBytes: SignSolanaBytes
): SolanaWindowSigner {
  const signerFor = (feePayer: string): string => {
    if (!allowed.has(feePayer)) {
      throw new Error(
        `The transaction's fee payer ${feePayer} is not one of your linked Solana wallets; refusing to sign.`
      );
    }
    return feePayer;
  };

  return {
    address,

    async signTransaction(tx: Transaction): Promise<Transaction> {
      if (!tx.feePayer) tx.feePayer = new PublicKey(address);
      const signer = signerFor(tx.feePayer.toBase58());
      const built = tx.serializeMessage();
      const signed = Transaction.from(
        await signBytes({
          // Partial: co-signers (e.g. the mint keypair) may have signed; the
          // wallet has not yet.
          transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
          address: signer,
        })
      );
      if (!sameBytes(signed.serializeMessage(), built)) {
        throw new Error("The wallet changed the transaction before signing it; refusing to send.");
      }
      return signed;
    },

    async signVersionedTransaction(tx: VersionedTransaction): Promise<VersionedTransaction> {
      const payer = tx.message.staticAccountKeys[0];
      if (!payer) throw new Error("The transaction names no fee payer; refusing to sign.");
      const built = tx.message.serialize();
      const signed = VersionedTransaction.deserialize(
        await signBytes({ transaction: tx.serialize(), address: signerFor(payer.toBase58()) })
      );
      if (!sameBytes(signed.message.serialize(), built)) {
        throw new Error("The wallet changed the transaction before signing it; refusing to send.");
      }
      return signed;
    },
  };
}
