// dexPoolState — read a sigma-dex pool TOGETHER with the two facts its fee
// tier is decided from: the mint's live supply and whether the pool is a
// quote/pair pool. One getMultipleAccountsInfo, so all three are from the same
// slot. Server-safe (no React / Privy), like dexPoolDecode.
//
// Every caller that quotes, sizes or labels a DEX trade reads the pool through
// here. The tier is `state.largeTier`; the pool account's stored `largeCap`
// byte decides nothing.

import type { Commitment, Connection } from "@solana/web3.js";
import { PublicKey } from "@solana/web3.js";
import { DEX_PROGRAM_ID, deriveDexPool, deriveDexPoolQuote } from "./dexPrograms";
import {
  decodeMintSupply,
  decodePoolAccount,
  dexPoolState,
  type DexPoolState,
} from "./dexPoolDecode";

/** The three accounts a pool's state is read from, in read order. */
export function dexPoolStateKeys(mint: PublicKey): [PublicKey, PublicKey, PublicKey] {
  return [deriveDexPool(mint)[0], mint, deriveDexPoolQuote(mint)];
}

type AccountLike = { data: Buffer | Uint8Array; owner: PublicKey } | null | undefined;

/** Decode the three reads (pool, mint, pool_quote). Null when there is no
 *  pool, or the account at the pool address is not the DEX's. */
export function decodeDexPoolState(
  poolAcc: AccountLike,
  mintAcc: AccountLike,
  poolQuoteAcc: AccountLike
): DexPoolState | null {
  // Only decode an account actually owned by the DEX program (defensive — the
  // PDA is DEX-derived, but this rejects any spoofed/foreign account).
  if (!poolAcc || !poolAcc.owner.equals(DEX_PROGRAM_ID)) return null;
  const pool = decodePoolAccount(poolAcc.data);
  if (!pool) return null;
  // The program's own test: `!pool_quote.data_is_empty()`.
  const isQuotePool = !!poolQuoteAcc && poolQuoteAcc.data.length > 0;
  return dexPoolState(pool, decodeMintSupply(mintAcc?.data), isQuotePool);
}

/** Read one pool's state. */
export async function fetchDexPoolState(
  connection: Connection,
  mint: PublicKey,
  commitment: Commitment = "confirmed"
): Promise<DexPoolState | null> {
  const [poolAcc, mintAcc, quoteAcc] = await connection.getMultipleAccountsInfo(
    dexPoolStateKeys(mint),
    commitment
  );
  return decodeDexPoolState(poolAcc, mintAcc, quoteAcc);
}
