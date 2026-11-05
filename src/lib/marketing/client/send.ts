// sigma-marketing — client send + the chain reads the two buttons share.
//
// CLIENT-ONLY. Mirrors src/lib/bagwork/escrow.ts sendBountyTx step for step:
// build → sign through the window.__sigmaWalletSigner__ Privy bridge → send →
// confirm, and the server never signs. The bridge is read at signing time
// (not captured at mount) because <SigmaWalletBridge/> republishes it on every
// wallet change and a stale capture would sign with a wallet the user has
// already switched away from.
//
// The error classes are redeclared locally rather than imported from escrow.ts
// so a marketing surface never has to import the bounty module (and its
// program id resolution) to type-check an error.

import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { getComputeUnitPriceMicroLamports } from "@/lib/priorityFee";
import { requestedComputeUnitLimit } from "@/lib/solana/txSize";
import { MarketingProgramNotConfiguredError, isMarketingProgramConfigured } from "@/lib/marketing/pda";

/* ── Errors ──────────────────────────────────────────────────────────── */

export class MarketingNoWalletError extends Error {
  code = "NO_WALLET" as const;
  constructor(msg = "Wallet not ready to sign.") {
    super(msg);
    this.name = "MarketingNoWalletError";
  }
}

export class MarketingTxError extends Error {
  code: string;
  constructor(args: { message: string; code?: string }) {
    super(args.message);
    this.name = "MarketingTxError";
    this.code = args.code ?? "TX_FAILED";
  }
}

/**
 * Broadcast SUCCEEDED but confirmation did not complete. The transaction may
 * well have landed, so this carries the signature. A caller that treats this
 * as "failed" and re-signs would broadcast a SECOND claim — the second one
 * fails NothingToClaim, but only after the user has been asked to sign twice
 * for one action. Check the signature's status first.
 */
export class MarketingTxUnconfirmedError extends Error {
  code = "TX_UNCONFIRMED" as const;
  signature: string;
  constructor(signature: string, cause?: unknown) {
    super(
      `Transaction ${signature} was broadcast but not confirmed in time. ` +
        `Check its status before retrying — it may have succeeded.`
    );
    this.name = "MarketingTxUnconfirmedError";
    this.signature = signature;
    if (cause !== undefined) this.cause = cause;
  }
}

/* ── Wallet bridge ───────────────────────────────────────────────────── */

type WindowSigner = {
  address: string;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
};

/** The published Privy signer, or null when signed out / Privy not ready. */
export function readMarketingSigner(): WindowSigner | null {
  if (typeof globalThis === "undefined") return null;
  return (
    (globalThis as { __sigmaWalletSigner__?: WindowSigner | null }).__sigmaWalletSigner__ ?? null
  );
}

/** The connected wallet's address, or null. The panel uses this for the
 *  proof lookup: the leaf is keyed by wallet, and only the wallet that signs
 *  `claim` can be paid, so looking up any other address would show a Claim
 *  button the chain would refuse. */
export function readMarketingSignerAddress(): string | null {
  return readMarketingSigner()?.address ?? null;
}

/* ── Chain reads shared by claim.ts and paperHands.ts ────────────────── */

/** One "confirmed" connection per call, like sendBountyTx — the builders are
 *  invoked once per click, not in a render loop. */
export function marketingConnection(): Connection {
  return new Connection(SOLANA_RPC_URL, "confirmed");
}

/**
 * The token program that OWNS `mint` — TOKEN_PROGRAM_ID or TOKEN_2022_PROGRAM_ID.
 * Read off the account's owner, never guessed (the launchpad can mint under
 * either, see src/lib/solana/programs.ts). Passing the wrong one makes the
 * program's `token::token_program` constraint fail with an unrelated-looking
 * Anchor error, so this is resolved before any instruction is built.
 */
export async function resolveMintTokenProgram(
  connection: Connection,
  mint: PublicKey
): Promise<PublicKey> {
  const info = await connection.getAccountInfo(mint, "confirmed");
  if (!info) {
    throw new MarketingTxError({ message: "That mint does not exist on this cluster.", code: "MINT_NOT_FOUND" });
  }
  if (info.owner.equals(TOKEN_2022_PROGRAM_ID)) return TOKEN_2022_PROGRAM_ID;
  if (info.owner.equals(TOKEN_PROGRAM_ID)) return TOKEN_PROGRAM_ID;
  throw new MarketingTxError({
    message: "That address is not an SPL or Token-2022 mint.",
    code: "NOT_A_MINT",
  });
}

/* ── Send ────────────────────────────────────────────────────────────── */

/**
 * Build → sign (Privy bridge) → send → confirm. Returns the confirmed
 * signature. `payerAddress` is passed explicitly (not re-read from the
 * bridge) so the fee payer is always the wallet the instructions were built
 * for — the claimant / founder signer slot — even if the bridge flips between
 * build and sign.
 */
export async function sendMarketingTx(
  instructions: TransactionInstruction[],
  payerAddress: string
): Promise<string> {
  if (!isMarketingProgramConfigured()) throw new MarketingProgramNotConfiguredError();
  const connection = marketingConnection();
  const bh = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: new PublicKey(payerAddress),
    recentBlockhash: bh.blockhash,
  });
  tx.add(
    ComputeBudgetProgram.setComputeUnitPrice({
      // Spread over the limit the instructions request (the claim asks for
      // 600k): the network charges price × limit, so pricing against the
      // 200k assumption paid 3× the budget. No limit ⇒ 200k, unchanged.
      microLamports: getComputeUnitPriceMicroLamports(undefined, requestedComputeUnitLimit(instructions)),
    }),
    ...instructions
  );
  const wsigner = readMarketingSigner();
  if (!wsigner) throw new MarketingNoWalletError();
  if (wsigner.address !== payerAddress) {
    // The wallet changed between build and sign. Signing now would produce a
    // transaction whose required signer (the built-in claimant / founder) is
    // not the one signing — a guaranteed rejection after a wallet prompt.
    throw new MarketingTxError({
      message: "The connected wallet changed. Reload and try again.",
      code: "WALLET_CHANGED",
    });
  }
  const signed = await wsigner.signTransaction(tx);
  const signature = await connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  // Already broadcast from here on — surface the signature on a confirmation
  // failure instead of losing it (the escrow lesson).
  try {
    await connection.confirmTransaction(
      { signature, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
      "confirmed"
    );
  } catch (e) {
    throw new MarketingTxUnconfirmedError(signature, e);
  }
  return signature;
}

/* ── Display helper ──────────────────────────────────────────────────── */

/**
 * Base units → a human amount with the mint's decimals, trimmed to at most
 * `maxFraction` fractional digits. BigInt arithmetic throughout: a 2e14
 * base-unit reserve is beyond Number's exact range once multiplied, and the
 * founder is about to sign for exactly this figure, so it must print exactly.
 */
export function formatBaseUnits(amount: bigint, decimals: number, maxFraction = 2): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  const wholeStr = whole.toLocaleString("en-US");
  if (decimals === 0 || maxFraction === 0) return `${neg ? "-" : ""}${wholeStr}`;
  const fracStr = frac.toString().padStart(decimals, "0").slice(0, maxFraction).replace(/0+$/, "");
  return `${neg ? "-" : ""}${wholeStr}${fracStr ? `.${fracStr}` : ""}`;
}
