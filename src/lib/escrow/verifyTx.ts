// Server-side transaction verification for the prediction-escrow mirror
// routes. The mirrors (/api/predictions/escrow/*) persist DB rows AFTER an
// on-chain instruction lands; everything financial they write must be derived
// from the transaction / accounts on chain, never from the request body.
//
// Same fail-closed conventions as verifyUsdcPayment in src/lib/solana.ts:
// getParsedTransaction, reject failed txs, and require the acting wallet to
// have SIGNED the transaction (otherwise anyone could replay someone else's
// signature as proof of their own action).

import bs58 from "bs58";
import {
  Connection,
  PublicKey,
  type ParsedInstruction,
  type ParsedTransactionWithMeta,
  type PartiallyDecodedInstruction,
} from "@solana/web3.js";
import { IX, PREDICTION_ESCROW_PROGRAM_ID, Side, type SideStr } from "./programs";

/** Machine-readable failure the routes turn into a JSON 4xx/5xx. */
export interface TxVerifyFailure {
  ok: false;
  error: string;
  status: number;
  message: string;
}

const fail = (error: string, status: number, message: string): TxVerifyFailure => ({
  ok: false,
  error,
  status,
  message,
});

interface EscrowIx {
  accounts: PublicKey[];
  data: Buffer;
}

async function getConfirmedTx(
  connection: Connection,
  signature: string
): Promise<{ ok: true; tx: ParsedTransactionWithMeta } | TxVerifyFailure> {
  let tx: ParsedTransactionWithMeta | null;
  try {
    // "confirmed", NOT "finalized", ON PURPOSE — do not bump this.
    // A confirmed tx is supermajority-voted but not rooted, so in principle a
    // fork switch could drop one we already mirrored. Accepted: the DB is only
    // a mirror (payouts settle from the on-chain Position accounts), so a
    // phantom row corrupts stats, not funds.
    // Raising it to "finalized" would BREAK every mirror. The client POSTs
    // immediately after confirmation and mirrorEscrowBet gives up after ~3.6s
    // (MIRROR_ATTEMPTS 3 × RETRY_DELAY_MS 1_200 = 0 + 1.2 + 2.4), while
    // finality takes ~13s+; this function would return TX_NOT_FOUND at status
    // 400, and mirrorEscrowBet does not retry a 4xx. Awaiting finality needs a
    // server-side reconciliation job, not a commitment bump here.
    tx = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
  } catch {
    // RPC down ≠ tx invalid — 502 so the client can retry the mirror.
    return fail(
      "VERIFICATION_UNAVAILABLE",
      502,
      "Could not reach the RPC to verify the transaction."
    );
  }
  if (!tx) {
    return fail(
      "TX_NOT_FOUND",
      400,
      "Signature does not match a confirmed transaction."
    );
  }
  if (tx.meta?.err) {
    return fail("TX_FAILED", 400, "Transaction failed on-chain.");
  }
  return { ok: true, tx };
}

/** Collect escrow-program instructions (top-level + inner) matching one
 *  Anchor discriminator. Unknown-program instructions arrive partially
 *  decoded (base58 data + raw account list) — exactly what we need. */
function collectEscrowInstructions(
  tx: ParsedTransactionWithMeta,
  discName: keyof typeof IX
): EscrowIx[] {
  const want = Buffer.from(IX[discName]);
  const out: EscrowIx[] = [];
  const scan = (ix: ParsedInstruction | PartiallyDecodedInstruction) => {
    if (!("accounts" in ix) || typeof ix.data !== "string") return;
    if (!ix.programId.equals(PREDICTION_ESCROW_PROGRAM_ID)) return;
    let data: Buffer;
    try {
      data = Buffer.from(bs58.decode(ix.data));
    } catch {
      return;
    }
    if (data.length < 8 || !data.subarray(0, 8).equals(want)) return;
    out.push({ accounts: ix.accounts, data });
  };
  for (const ix of tx.transaction.message.instructions) scan(ix);
  for (const inner of tx.meta?.innerInstructions ?? []) {
    for (const ix of inner.instructions) scan(ix);
  }
  return out;
}

function signedBy(tx: ParsedTransactionWithMeta, wallet: PublicKey): boolean {
  const b58 = wallet.toBase58();
  return tx.transaction.message.accountKeys.some(
    (k) => k.signer && k.pubkey.toBase58() === b58
  );
}

/** Chain truth extracted from a confirmed place_bet transaction. */
export interface OnchainPlaceBet {
  ok: true;
  /** The wallet that signed + paid the stake. */
  bettor: PublicKey;
  /** Market PDA the bet was placed on. */
  market: PublicKey;
  /** Position PDA created/updated by the bet. */
  position: PublicKey;
  side: SideStr;
  /** THIS transaction's stake in base units (lamports / USDC 1e6) — the
   *  per-bet delta, unlike Position.amount which is cumulative per side. */
  amountRaw: bigint;
}

/**
 * Verify a signature references exactly one successful `place_bet` and return
 * its bettor/market/position/side/amount decoded from the instruction itself.
 * Layout (ixPlaceBet in programs.ts): data = disc(8) + side u8 + amount u64le;
 * accounts = [config, market, position, user(signer), ...].
 */
export async function verifyPlaceBetTx(
  connection: Connection,
  signature: string
): Promise<OnchainPlaceBet | TxVerifyFailure> {
  const got = await getConfirmedTx(connection, signature);
  if (!got.ok) return got;

  const ixs = collectEscrowInstructions(got.tx, "place_bet");
  if (ixs.length === 0) {
    return fail(
      "NOT_A_PLACE_BET_TX",
      400,
      "Signature does not contain a successful place_bet instruction."
    );
  }
  if (ixs.length > 1) {
    // One mirror row per signature (depositTxHash is unique) — a batched tx
    // can't be attributed unambiguously, so reject it outright.
    return fail(
      "AMBIGUOUS_TX",
      400,
      "Transaction contains multiple place_bet instructions."
    );
  }
  const ix = ixs[0]!;
  if (ix.data.length < 17 || ix.accounts.length < 4) {
    return fail("MALFORMED_PLACE_BET", 400, "place_bet instruction is malformed.");
  }
  const sideByte = ix.data[8]!;
  if (sideByte !== Side.YES && sideByte !== Side.NO) {
    return fail("MALFORMED_PLACE_BET", 400, "place_bet side byte is invalid.");
  }
  const amountRaw = ix.data.readBigUInt64LE(9);
  const market = ix.accounts[1]!;
  const position = ix.accounts[2]!;
  const bettor = ix.accounts[3]!;
  if (!signedBy(got.tx, bettor)) {
    return fail(
      "BETTOR_NOT_SIGNER",
      400,
      "The bettor account did not sign this transaction."
    );
  }
  return { ok: true, bettor, market, position, side: sideByte === Side.NO ? "NO" : "YES", amountRaw };
}

/**
 * Verify a signature references a successful escrow instruction (any of
 * `discNames`) whose account list includes every `mustReference` pubkey.
 * Used by the resolve/claim mirrors so a client-supplied display signature
 * (resolveTxHash / claimTxHash) can't be forged to point at an unrelated tx.
 */
export async function verifyEscrowTxTouches(
  connection: Connection,
  signature: string,
  discNames: (keyof typeof IX)[],
  mustReference: PublicKey[]
): Promise<{ ok: true } | TxVerifyFailure> {
  const got = await getConfirmedTx(connection, signature);
  if (!got.ok) return got;
  const wanted = mustReference.map((p) => p.toBase58());
  for (const name of discNames) {
    for (const ix of collectEscrowInstructions(got.tx, name)) {
      const keys = new Set(ix.accounts.map((a) => a.toBase58()));
      if (wanted.every((k) => keys.has(k))) return { ok: true };
    }
  }
  return fail(
    "TX_MISMATCH",
    400,
    "Signature does not reference the expected escrow instruction for this market."
  );
}
