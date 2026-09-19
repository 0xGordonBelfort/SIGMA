// Solana helpers — wallet auth + USDC payment verification.
// RPC / USDC come from the centralized, devnet-defaulting solanaConfig — no
// local mainnet fallbacks. Re-exported here for back-compat with existing
// `@/lib/solana` importers.
import { PublicKey, ParsedTransactionWithMeta } from "@solana/web3.js";
import { SOLANA_RPC_URL, USDC_MINT, getConnection } from "@/lib/solanaConfig";

export { SOLANA_RPC_URL, USDC_MINT };

export const TREASURY_ADDRESS = process.env.SOLANA_TREASURY_ADDRESS
  ? new PublicKey(process.env.SOLANA_TREASURY_ADDRESS)
  : null;

export const connection = getConnection();

/**
 * Verify a USDC transfer to the treasury.
 * Returns true if the tx contains a confirmed transfer of >= expectedUsdc to the treasury.
 */
export async function verifyUsdcPayment(opts: {
  signature: string;
  expectedUsdc: number;
  fromWallet: string;
}): Promise<boolean> {
  if (!TREASURY_ADDRESS) throw new Error("SOLANA_TREASURY_ADDRESS not configured");

  // Bind the payment to the claiming user. Without a payer wallet we cannot
  // prove the transfer originated from them, so fail closed. This is what
  // stops a public treasury-crediting signature from being presented by a
  // *different* account as proof of their own payment.
  const payer = opts.fromWallet?.trim();
  if (!payer) return false;

  const tx: ParsedTransactionWithMeta | null = await connection.getParsedTransaction(
    opts.signature,
    { maxSupportedTransactionVersion: 0 }
  );
  if (!tx || tx.meta?.err) return false;

  // The payer must have signed the transaction — otherwise anyone could
  // replay someone else's on-chain payment as their own.
  const signedByPayer = tx.transaction.message.accountKeys.some(
    (k) => k.signer && k.pubkey.toBase58() === payer
  );
  if (!signedByPayer) return false;

  const treasuryStr = TREASURY_ADDRESS.toBase58();
  const expectedAtomic = BigInt(Math.round(opts.expectedUsdc * 1_000_000)); // USDC has 6 decimals

  const post = tx.meta?.postTokenBalances ?? [];
  const pre = tx.meta?.preTokenBalances ?? [];

  // Find the treasury USDC account delta
  for (const p of post) {
    if (p.mint !== USDC_MINT.toBase58()) continue;
    if (p.owner !== treasuryStr) continue;
    const preEntry = pre.find(
      (x) => x.accountIndex === p.accountIndex && x.mint === p.mint
    );
    const preAmount = BigInt(preEntry?.uiTokenAmount.amount ?? "0");
    const postAmount = BigInt(p.uiTokenAmount.amount);
    const delta = postAmount - preAmount;
    if (delta >= expectedAtomic) return true;
  }
  return false;
}

/**
 * Verify a single transaction credited EVERY expected recipient owner with
 * at least its expected USDC amount. Same token-balance-delta technique as
 * verifyUsdcPayment. Expectations sharing an owner are summed before
 * checking, so a wallet that appears twice (e.g. creator falling back to
 * the treasury) must receive the combined total — one leg can't satisfy
 * both. Returns false if the tx is missing/failed or any recipient is
 * short; RPC errors propagate so callers can fail closed.
 *
 * `fromWallet` (optional, creator-sub checkout): when provided, the tx
 * must be SIGNED by that wallet — the same payer binding
 * verifyUsdcPayment enforces, so a public treasury-crediting signature
 * can't be replayed by a different account as their own payment.
 * Omitted = legacy recipient-only behavior (existing callers unchanged).
 */
export async function verifyUsdcTransfers(
  signature: string,
  expected: { ownerAddress: string; minUsdc: number }[],
  fromWallet?: string
): Promise<boolean> {
  if (expected.length === 0) return false;

  const tx: ParsedTransactionWithMeta | null = await connection.getParsedTransaction(
    signature,
    { maxSupportedTransactionVersion: 0 }
  );
  if (!tx || tx.meta?.err) return false;

  if (fromWallet) {
    const payer = fromWallet.trim();
    if (!payer) return false;
    const signedByPayer = tx.transaction.message.accountKeys.some(
      (k) => k.signer && k.pubkey.toBase58() === payer
    );
    if (!signedByPayer) return false;
  }

  const requiredByOwner = new Map<string, bigint>();
  for (const e of expected) {
    const atomic = BigInt(Math.round(e.minUsdc * 1_000_000)); // USDC has 6 decimals
    requiredByOwner.set(
      e.ownerAddress,
      (requiredByOwner.get(e.ownerAddress) ?? 0n) + atomic
    );
  }

  const mintStr = USDC_MINT.toBase58();
  const post = tx.meta?.postTokenBalances ?? [];
  const pre = tx.meta?.preTokenBalances ?? [];

  for (const [owner, required] of requiredByOwner) {
    let delta = 0n;
    for (const p of post) {
      if (p.mint !== mintStr) continue;
      if (p.owner !== owner) continue;
      const preEntry = pre.find(
        (x) => x.accountIndex === p.accountIndex && x.mint === p.mint
      );
      const preAmount = BigInt(preEntry?.uiTokenAmount.amount ?? "0");
      delta += BigInt(p.uiTokenAmount.amount) - preAmount;
    }
    if (delta < required) return false;
  }
  return true;
}

/**
 * Verify a NATIVE SOL transfer that credited `toAddress` with at least
 * `minLamports`, paid by `fromWallet`.
 *
 * The SOL sibling of verifyUsdcPayment, and it carries the same three
 * properties, because they are the ones that make a payment proof a proof:
 *
 *   1. THE TX SUCCEEDED. `meta.err` non-null means nothing moved.
 *   2. THE CLAIMANT SIGNED IT. Without this, any successful transaction that
 *      credits the treasury — and the treasury is credited by badge, org,
 *      creator-sub and super-chat flows all day — could be presented by a
 *      DIFFERENT account as proof of their own payment. This is the whole
 *      reason the caller must pass the payer.
 *   3. THE AMOUNT IS READ FROM THE CHAIN, not from the client. The client
 *      says how many boosts it wants; the server prices them and checks the
 *      lamports actually delivered.
 *
 * Lamports come from the balance arrays rather than by walking instructions:
 * pre/postBalances are positional against `message.accountKeys`, so a single
 * indexed delta captures the net credit no matter how the transfer was
 * composed (one instruction, several, or wrapped in a CPI).
 *
 * ⚠️ NET DELTA, DELIBERATELY. If a transaction both credits and debits the
 * destination, only the net counts — which is the honest reading of "did this
 * address end up with the money".
 *
 * Throws on RPC failure so callers can fail CLOSED; returns false for a
 * missing/failed/short/unsigned transaction.
 */
export async function verifySolTransfer(opts: {
  signature: string;
  toAddress: string;
  minLamports: bigint;
  fromWallet: string;
}): Promise<boolean> {
  const payer = opts.fromWallet?.trim();
  const dest = opts.toAddress?.trim();
  if (!payer || !dest || opts.minLamports <= 0n) return false;

  const tx: ParsedTransactionWithMeta | null =
    await connection.getParsedTransaction(opts.signature, {
      maxSupportedTransactionVersion: 0,
    });
  if (!tx || tx.meta?.err) return false;

  const keys = tx.transaction.message.accountKeys;

  const signedByPayer = keys.some(
    (k) => k.signer && k.pubkey.toBase58() === payer
  );
  if (!signedByPayer) return false;

  const idx = keys.findIndex((k) => k.pubkey.toBase58() === dest);
  if (idx < 0) return false;

  const pre = tx.meta?.preBalances?.[idx];
  const post = tx.meta?.postBalances?.[idx];
  if (pre == null || post == null) return false;

  return BigInt(post) - BigInt(pre) >= opts.minLamports;
}

/**
 * Verify a wallet signature for sign-in-with-Solana style auth.
 * Frontend signs the message, server verifies it here.
 */
export async function verifyWalletSignature(opts: {
  message: string;
  signature: string; // base64
  publicKey: string; // base58
}): Promise<boolean> {
  const nacl = await import("tweetnacl");
  const bs58 = await import("bs58");
  try {
    const msgBytes = new TextEncoder().encode(opts.message);
    const sigBytes = Uint8Array.from(Buffer.from(opts.signature, "base64"));
    const pubBytes = bs58.default.decode(opts.publicKey);
    return nacl.default.sign.detached.verify(msgBytes, sigBytes, pubBytes);
  } catch {
    return false;
  }
}

/**
 * Token-gate check — does this wallet hold at least `minAmount` of the given
 * SPL mint (human-readable / UI units)?
 *
 * Used by the LiveKit token endpoint to gate join access on Solana SPL
 * holdership. NFTs use minAmount = 1 (any positive balance grants access);
 * fungibles pass through whatever threshold the creator configured.
 *
 * We sum across every associated token account the wallet owns for that
 * mint and compare against the threshold. Returns false on any RPC error
 * so a flaky node can't grant access to non-holders.
 */
export async function walletHoldsSplMint(opts: {
  walletAddress: string;
  mintAddress: string;
  /** Minimum required balance in UI units. Defaults to 1 (NFT-style). */
  minAmount?: number;
}): Promise<boolean> {
  try {
    const owner = new PublicKey(opts.walletAddress);
    const mint = new PublicKey(opts.mintAddress);
    const min = opts.minAmount ?? 1;
    const result = await connection.getParsedTokenAccountsByOwner(owner, {
      mint,
    });
    let total = 0;
    for (const acc of result.value) {
      const amt = acc.account.data.parsed?.info?.tokenAmount?.uiAmount;
      if (typeof amt === "number") total += amt;
    }
    return total >= min;
  } catch (e) {
    console.error("[token-gate] walletHoldsSplMint failed", e);
    return false;
  }
}
