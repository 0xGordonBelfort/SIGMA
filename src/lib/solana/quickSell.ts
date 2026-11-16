"use client";

// Quick Sell sizing — the two reads that turn "sell about N SOL" into a real
// on-chain sell instruction.
//
// WHY THIS EXISTS AS ITS OWN MODULE. Quick Buy and Quick Sell are stated in
// the same unit (one SOL amount, both directions) but the chain is asymmetric:
// `buy` takes SOL, `sell` takes RAW TOKENS. Something has to convert, and the
// conversion needs two facts the UI does not have — the live curve/pool
// reserves, and how much of the token the user actually holds. Putting both
// here keeps that arithmetic out of the room component and makes it reusable
// by any other surface that grows a quick sell later.

import { Connection, PublicKey } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { quoteSellTokensForSol } from "./marketDecode";
import { quoteDexSellTokensForSol, dexQuotePool, type DexPoolState } from "./dexPoolDecode";

/**
 * The owner's ASSOCIATED token account for `mint`, derived under the token
 * program that actually owns the mint.
 *
 * Every launch since the fee-split pivot is a Token-2022 mint (the composite
 * sigma-gold hook needs it), and a Token-2022 ATA lives at a DIFFERENT address
 * from the legacy SPL-Token ATA. Deriving without the program (the library
 * default is legacy SPL-Token) points at an account that never exists, so a
 * real holder reads as holding 0. The trade instructions derive it with
 * `mintInfo.tokenProgram` (useSigma.sell); this mirrors that with a single
 * owner read of the mint. A missing mint falls back to legacy SPL-Token.
 */
export async function associatedTokenAddressFor(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey
): Promise<PublicKey> {
  const info = await connection.getAccountInfo(mint, "confirmed");
  const tokenProgram =
    info && info.owner.equals(TOKEN_2022_PROGRAM_ID)
      ? TOKEN_2022_PROGRAM_ID
      : TOKEN_PROGRAM_ID;
  return getAssociatedTokenAddressSync(mint, owner, false, tokenProgram);
}

/**
 * The owner's ATA balance for `mint` (raw base units, decimals, ui amount), or
 * null when the account is missing or the read fails. Token-2022 aware — see
 * associatedTokenAddressFor.
 */
export async function readTokenBalance(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey
): Promise<{ raw: bigint; decimals: number; ui: number } | null> {
  try {
    const ata = await associatedTokenAddressFor(connection, mint, owner);
    const res = await connection.getTokenAccountBalance(ata, "confirmed");
    const v = res?.value;
    if (!v?.amount) return null;
    return { raw: BigInt(v.amount), decimals: v.decimals, ui: v.uiAmount ?? 0 };
  } catch {
    // Missing ATA throws — that IS "holds none", not an error worth surfacing.
    return null;
  }
}

/**
 * Raw SPL balance of `mint` held by `owner`, as a bigint in base units.
 *
 * Reads the ASSOCIATED token account specifically rather than summing every
 * account for the mint: the ATA is the only one the sell instruction spends
 * from (see useSigma.sell, which derives `userToken` the same way, under the
 * mint's own token program), so a balance that included some other account
 * would promise tokens the trade cannot reach.
 *
 * Returns 0n for a missing account — "you hold none" — and 0n on an RPC
 * failure too. That is the safe direction for a SELL: the caller refuses with
 * "you hold 0", which is a recoverable annoyance, where a fabricated non-zero
 * balance would submit a transaction guaranteed to fail on-chain.
 */
export async function readTokenBalanceRaw(
  connection: Connection,
  mint: PublicKey,
  owner: string | null | undefined
): Promise<bigint> {
  if (!owner) return 0n;
  let ownerPk: PublicKey;
  try {
    ownerPk = new PublicKey(owner);
  } catch {
    return 0n;
  }
  const bal = await readTokenBalance(connection, mint, ownerPk);
  return bal ? bal.raw : 0n;
}

/** The venue readers Quick Sell needs, narrowed to just what it uses so this
 *  module does not depend on the whole useSigma / useSigmaDex surface. */
export interface QuickSellVenues {
  fetchMarket: (mint: PublicKey) => Promise<{
    virtualSol: bigint;
    virtualToken: bigint;
  } | null>;
  /** The pool with its COMPUTED fee tier (useSigmaDex.fetchPoolState) — the
   *  sale is sized at the tier the chain charges, from reserves + supply. */
  fetchPoolState: (mint: PublicKey) => Promise<DexPoolState | null>;
}

/**
 * How many raw tokens to sell to receive approximately `targetLamports`.
 *
 * Routes to the matching closed-form inverse for the venue that will actually
 * execute — the AMM pool or the bonding curve. Deliberately NOT a binary
 * search over the forward quote: each probe is an async round trip, and a
 * dozen of them between a user's tap and their trade is both slow and less
 * accurate than inverting the same algebra the program uses.
 *
 * Returns 0n when the target cannot be met at any size (the curve or pool
 * simply cannot pay out that much). Callers must treat 0n as "impossible" and
 * refuse, never as "sell nothing" — the two look identical and only one of
 * them is safe to act on.
 */
export async function quoteSellTokensForTargetSol(
  venues: QuickSellVenues,
  mint: PublicKey,
  targetLamports: bigint,
  isAmm: boolean
): Promise<bigint> {
  if (targetLamports <= 0n) return 0n;
  try {
    if (isAmm) {
      const state = await venues.fetchPoolState(mint);
      if (!state) return 0n;
      return quoteDexSellTokensForSol(dexQuotePool(state), targetLamports);
    }
    const market = await venues.fetchMarket(mint);
    if (!market) return 0n;
    return quoteSellTokensForSol(market, targetLamports);
  } catch {
    // Could not read the venue — refuse to size a trade off a guess.
    return 0n;
  }
}
