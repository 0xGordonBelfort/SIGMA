// What a wallet has of a coin on Solana and how much of it can be sold, and what
// it takes in SOL to receive one.
//
// Asked on the network the dollars are on. A browser cannot ask this itself: the
// app's own programs may be on another network, and it is theirs it talks to.

import { type Connection, PublicKey } from "@solana/web3.js";
import { AccountLayout, AccountState } from "@solana/spl-token";
import { accountFor, readMints } from "@/lib/execution/solana/mints";
import type { CoinMarket } from "@/lib/execution/solana/outsideCoin";
import { WSOL_MINT } from "@/lib/execution/solana/venues";

/** SOL that stays when SOL itself is sold: what the network makes every wallet
 *  keep, and the fees of the trades still to come. */
export const SOL_KEPT = 10_000_000n;

export type Holding = {
  decimals: number;
  raw: bigint;
  /** What of it can be sold now. */
  sellable: bigint;
  /** Whoever made the coin has frozen it in this wallet: it cannot move. */
  frozen: boolean;
};

/** The same, as GET /api/positions/held answers it. */
export type HeldAnswer = {
  token: string;
  decimals: number;
  raw: string;
  sellable: string;
  /** Shares one token of a stock stands for; 1 for a coin. A stock's price is a
   *  share's. */
  perToken: number;
  /** Whose market a coin is on. Null for a stock, and where nobody could say. */
  market: CoinMarket | null;
};

/** Null: no such coin on this network. Throws when it cannot be asked. */
export async function readHolding(
  connection: Connection,
  mint: string,
  owner: string
): Promise<Holding | null> {
  const [coin] = await readMints(connection, [mint]);
  if (!coin) return null;
  const { decimals } = coin;
  const wallet = new PublicKey(owner);

  // SOL is held by the wallet itself.
  if (mint === WSOL_MINT) {
    const raw = BigInt(await connection.getBalance(wallet, "confirmed"));
    return { decimals, raw, sellable: raw > SOL_KEPT ? raw - SOL_KEPT : 0n, frozen: false };
  }
  const held = await connection.getAccountInfo(accountFor(coin, wallet), "confirmed");
  if (!held || !held.owner.equals(coin.program) || held.data.length < AccountLayout.span) {
    return { decimals, raw: 0n, sellable: 0n, frozen: false };
  }
  // The first 165 bytes are the same under both token programs.
  const { amount: raw, state } = AccountLayout.decode(held.data.subarray(0, AccountLayout.span));
  const frozen = state === AccountState.Frozen;
  return { decimals, raw, sellable: frozen ? 0n : raw, frozen };
}

/** The network's fee for one signature, and a little for being taken early. */
const FEE = 10_000n;

/**
 * What every order that brings a coin into a wallet needs there in SOL: what the
 * network makes any wallet keep, the fee, and the account the coin lands in when
 * there is none yet. Asked, because the network lowers these (a coin's account
 * was 2,039,280 lamports in November and 754,475 on 2026-12-29).
 *
 * The least, not the most. A route may open more accounts than this one, and the
 * trial run (spendBound.ts) finds that out.
 */
export async function solToReceive(
  connection: Connection,
  mint: string,
  owner: string
): Promise<{ have: bigint; need: bigint }> {
  const wallet = new PublicKey(owner);
  const [coin] = await readMints(connection, [mint]);
  const [[purse, account], keep, open] = await Promise.all([
    connection.getMultipleAccountsInfo(coin ? [wallet, accountFor(coin, wallet)] : [wallet], "confirmed"),
    connection.getMinimumBalanceForRentExemption(0),
    connection.getMinimumBalanceForRentExemption(AccountLayout.span),
  ]);
  return {
    have: BigInt(purse?.lamports ?? 0),
    need: BigInt(keep) + FEE + (account ? 0n : BigInt(open)),
  };
}
