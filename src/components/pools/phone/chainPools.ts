// What the two networks themselves say: which coins launched on Sigma have a pool
// with us and how each stands, how the curve of one that has none stands, and what a
// wallet holds of the coins and the pools.
//
// A pool whose other side is a dollar or a stock says so (PoolSides.against). One
// paired with anything else is not shown: nobody could say what is in it.

import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey, type Connection } from "@solana/web3.js";
import type { PublicClient } from "viem";
import { readMarket, readTokenBalance, type Address } from "@/lib/evm/evmTradeCore";
import { decodeDexPoolState, dexPoolStateKeys } from "@/lib/solana/dexPoolState";
import type { PoolSides } from "./poolMath";
import { NO_ADDRESS, robinhoodCurve, robinhoodShares, robinhoodSides } from "./robinhoodPool";
import { solanaCurve, solanaCurveKey, solanaPairSides, solanaSides } from "./solanaPool";

export interface Found {
  /** Null for one on Solana that is paired with something on none of the app's lists: its
   *  coin can't be had for SOL either. (On Robinhood the trade itself says so.) */
  sides: PoolSides | null;
  /** Where its shares are kept: the pool itself on Robinhood, its LP coin on Solana. */
  address: string;
}

/** The pools there are, by coin. */
export type FoundPools = ReadonlyMap<string, Found>;

/** The curves there are, by coin: none for one that has sold out on it. */
export type FoundCurves = ReadonlyMap<string, PoolSides>;

/** What a wallet has of each coin, and of its pool's shares. One that is not in
 *  here could not be read. */
export interface Holdings {
  coins: ReadonlyMap<string, bigint>;
  shares: ReadonlyMap<string, bigint>;
}

/** The most accounts one call may ask for, in whole pools. */
const CALL = 99;

async function accountsAt(connection: Connection, keys: readonly PublicKey[]) {
  const calls: ReturnType<Connection["getMultipleAccountsInfo"]>[] = [];
  for (let i = 0; i < keys.length; i += CALL) calls.push(connection.getMultipleAccountsInfo(keys.slice(i, i + CALL), "confirmed"));
  return (await Promise.all(calls)).flat();
}

export async function solanaPools(connection: Connection, mints: readonly string[]): Promise<FoundPools> {
  const accounts = await accountsAt(
    connection,
    mints.flatMap((mint) => dexPoolStateKeys(new PublicKey(mint)))
  );
  const found = new Map<string, Found>();
  mints.forEach((mint, i) => {
    const record = accounts[3 * i + 2];
    const state = decodeDexPoolState(accounts[3 * i], accounts[3 * i + 1], record);
    const sides = solanaSides(state) ?? solanaPairSides(state, mint, record);
    if (state && (sides || state.isQuotePool)) found.set(mint, { address: state.pool.lpMint, sides });
  });
  return found;
}

const curvesOf = (coins: readonly string[], sides: readonly (PoolSides | null)[]): FoundCurves => new Map(coins.flatMap((coin, i) => (sides[i] ? [[coin, sides[i]]] : [])));

export async function solanaCurves(connection: Connection, mints: readonly string[]): Promise<FoundCurves> {
  return curvesOf(mints, (await accountsAt(connection, mints.map(solanaCurveKey))).map(solanaCurve));
}

export const robinhoodCurves = async (client: PublicClient, launchpad: Address, tokens: readonly string[]): Promise<FoundCurves> =>
  curvesOf(tokens, await Promise.all(tokens.map((token) => robinhoodCurve(client, launchpad, token as Address))));

export async function solanaHoldings(connection: Connection, owner: string, mints: readonly string[], pools: FoundPools): Promise<Holdings> {
  const wallet = new PublicKey(owner);
  const coins = new Map(mints.map((mint) => [mint, 0n]));
  const shares = new Map([...pools.keys()].map((mint) => [mint, 0n]));
  if (coins.size === 0 && shares.size === 0) return { coins, shares };
  const lp = new Map([...pools].map(([mint, pool]) => [pool.address, mint]));
  // A coin made here is under one token program or the other, and its pool's LP
  // coin is under the same one.
  const programs = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID];
  const answers = await Promise.all(programs.map((programId) => connection.getTokenAccountsByOwner(wallet, { programId }, "confirmed")));
  answers.forEach(({ value }, i) => {
    for (const { pubkey, account } of value) {
      const { data } = account;
      const token = new PublicKey(data.subarray(0, 32));
      const name = token.toBase58();
      const of = lp.get(name);
      if (of === undefined && !coins.has(name)) continue;
      // A trade or a deposit is made from a wallet's own account of a coin, and
      // from no other it may have.
      if (!getAssociatedTokenAddressSync(token, wallet, false, programs[i]).equals(pubkey)) continue;
      const amount = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
      if (of === undefined) coins.set(name, amount);
      else shares.set(of, amount);
    }
  });
  return { coins, shares };
}

export async function robinhoodPools(client: PublicClient, launchpad: Address, tokens: readonly string[]): Promise<FoundPools> {
  const found = new Map<string, Found>();
  await Promise.all(
    tokens.map(async (token) => {
      const market = await readMarket(client, launchpad, token as Address);
      if (!market?.migrated || NO_ADDRESS.test(market.pool)) return;
      const sides = await robinhoodSides(client, market.pool, true);
      if (sides) found.set(token, { address: market.pool, sides });
    })
  );
  return found;
}

/** What could be read, by coin. Nothing at all is a read that failed. */
async function whatAnswers(asks: readonly (readonly [string, Promise<bigint>])[]): Promise<Map<string, bigint>> {
  const settled = await Promise.allSettled(asks.map(([, ask]) => ask));
  const known = new Map<string, bigint>();
  settled.forEach((one, i) => {
    if (one.status === "fulfilled") known.set(asks[i][0], one.value);
  });
  if (asks.length > 0 && known.size === 0) throw new Error("No answer");
  return known;
}

export async function robinhoodHoldings(client: PublicClient, owner: Address, tokens: readonly string[], pools: FoundPools): Promise<Holdings> {
  const [coins, shares] = await Promise.all([
    whatAnswers(tokens.map((token) => [token, readTokenBalance(client, token as Address, owner)] as const)),
    whatAnswers([...pools].map(([token, pool]) => [token, robinhoodShares(client, pool.address as Address, owner)] as const)),
  ]);
  return { coins, shares };
}
