import "server-only";

// Server-side verification that a `create_launch` transaction really landed
// for a given mint, signed by a given creator.
//
// WHY: the launch pipeline is now CHAIN-FIRST — the wallet signs
// create_launch, and only then does the client POST its metadata. That POST
// carries the signature, and this is what stops the signature being a claim.
// Without it a client could POST any string and have its row marked LIVE.
//
// Shape follows verifySolTransfer in src/lib/solana.ts: parsed transaction,
// hard-fail on anything missing, no optimistic branches.

import { PublicKey } from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import { SIGMA_PROGRAM_ID, isSigmaConfigured } from "@/lib/solana/programs";

export type CreateLaunchCheck =
  | { ok: true; creatorAddress: string }
  | { ok: false; reason: string };

/**
 * Confirm `signature` is a successful transaction that invoked the Sigma
 * launchpad program with `mint` among its accounts.
 *
 * Deliberately does NOT decode the instruction discriminator. The check that
 * carries the weight instead is that the MINT SIGNED: create_launch declares
 * the mint `init`, so only its creation transaction can carry that signature,
 * and the secret exists once (the grinded pool nulls it on claim). Combined
 * with "the transaction succeeded" and "the Sigma program was invoked", that is
 * only satisfiable by this mint's create_launch.
 *
 * Decoding the discriminator from a parsed transaction means matching base58
 * data blobs across top-level and inner instructions, which is more surface for
 * a false NEGATIVE — and a false negative here strands a launch that really
 * happened, which is the worse direction to fail in.
 */
export async function verifyCreateLaunch(opts: {
  signature: string;
  mint: string;
  /** When supplied, the tx must ALSO be signed by this wallet. */
  creatorWallet?: string | null;
}): Promise<CreateLaunchCheck> {
  const sig = opts.signature?.trim();
  const mint = opts.mint?.trim();
  if (!sig || !mint) return { ok: false, reason: "MISSING_ARGS" };
  // SIGMA_PROGRAM_ID falls back to PublicKey.default when the env var is
  // unset or invalid, so it is ALWAYS truthy — isSigmaConfigured() is the real
  // check, and without it this would happily verify against the zero address.
  if (!isSigmaConfigured()) {
    return { ok: false, reason: "PROGRAM_NOT_CONFIGURED" };
  }

  let mintKey: PublicKey;
  try {
    mintKey = new PublicKey(mint);
  } catch {
    return { ok: false, reason: "BAD_MINT" };
  }

  let tx;
  try {
    tx = await getConnection().getParsedTransaction(sig, {
      maxSupportedTransactionVersion: 0,
      // "confirmed", NOT the default. getParsedTransaction defaults to
      // FINALIZED, and the client only waits for confirmed before POSTing
      // (useSigma.ts:512 confirmTransaction on a "confirmed" Connection).
      // Finalization is ~13 further slots, so with the default this returned
      // null for essentially every fresh launch — NOT_FOUND — and the route
      // 400'd CREATE_TX_UNVERIFIED on a create that had genuinely succeeded.
      commitment: "confirmed",
    });
  } catch (err) {
    // An RPC outage is NOT a failed launch. The caller keeps the row PENDING
    // and the indexer still reconciles it — never mark it failed from here.
    return {
      ok: false,
      reason: `RPC_ERROR:${err instanceof Error ? err.message : "unknown"}`,
    };
  }
  // A signature the node cannot see YET is not a failed launch. Report it with
  // the RPC_ERROR prefix so the caller takes the soft path (write PENDING, let
  // the indexer reconcile) instead of rejecting the create outright. Hard-
  // failing here is the false-negative direction, and a false negative strands
  // a launch whose money already moved.
  if (!tx) return { ok: false, reason: "RPC_ERROR:NOT_VISIBLE_YET" };
  if (tx.meta?.err) return { ok: false, reason: "TX_FAILED" };

  const keys = tx.transaction.message.accountKeys;

  // THE MINT MUST HAVE SIGNED. This is the load-bearing check, and it is much
  // stronger than "the mint appears in the account list": create_launch
  // declares the mint `init` (lib.rs:670-677), so the transaction that creates
  // it MUST carry the mint's own signature. Merely being referenced proves
  // nothing — any buy, sell or unrelated transaction references a mint.
  //
  // Signing as the mint requires its secret key, which exists in exactly one
  // place: the pre-ground pool, which hands it out once and nulls the column
  // on claim (api/mint/grinded/route.ts:90-104). So a signature that satisfies
  // this could only have come from that mint's creation.
  const mintSigned = keys.some(
    (k) => k.signer && k.pubkey.equals(mintKey)
  );
  if (!mintSigned) return { ok: false, reason: "MINT_DID_NOT_SIGN" };

  // And the Sigma program must actually be INVOKED, not merely listed. A
  // top-level instruction's programIdIndex resolves through accountKeys, so
  // checking membership alone would pass for a transaction that names the
  // program as a read-only account without ever calling it.
  const programKey = SIGMA_PROGRAM_ID;
  const topLevel = tx.transaction.message.instructions ?? [];
  const invokesProgram =
    topLevel.some(
      (i) => "programId" in i && i.programId.equals(programKey)
    ) ||
    (tx.meta?.innerInstructions ?? []).some((g) =>
      g.instructions.some(
        (i) => "programId" in i && i.programId.equals(programKey)
      )
    );
  if (!invokesProgram) return { ok: false, reason: "PROGRAM_NOT_INVOKED" };

  // The fee payer is the creator: create_launch's `creator` is a mut Signer and
  // pays the rent for market/mint/vault_token.
  const signer = keys.find((k) => k.signer && !k.pubkey.equals(mintKey));
  if (!signer) return { ok: false, reason: "NO_SIGNER" };
  const creatorAddress = signer.pubkey.toBase58();

  if (opts.creatorWallet) {
    const claimed = opts.creatorWallet.trim();
    const signedByClaimed = keys.some(
      (k) => k.signer && k.pubkey.toBase58() === claimed
    );
    if (!signedByClaimed) return { ok: false, reason: "WRONG_SIGNER" };
  }

  return { ok: true, creatorAddress };
}
