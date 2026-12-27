// A coin's pool on Solana, or its curve: how it stands, one wallet's trades on it, and
// its hands on the pool (poolMoney.ts). Every call is the app's own engine's
// (useSigmaDex, useSigma), which finds out what became of each before it answers. No
// React.

import { PublicKey, type AccountInfo, type Connection, type TokenBalance } from "@solana/web3.js";
import { curveWhitelist } from "@/components/token/phone/curveWhitelist";
import { FEE_TIERS } from "@/lib/launchpad/fees";
import { FIRST_BUY_MIN_LAMPORTS } from "@/lib/launchpad/firstBuy";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { applySlippage, dexTotalBps, type DexPoolState } from "@/lib/solana/dexPoolDecode";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import { deriveSigmaMarket } from "@/lib/solana/programs";
import type { UseSigmaApi } from "@/lib/solana/useSigma";
import type { UseSigmaDexApi } from "@/lib/solana/useSigmaDex";
import { plain, units, type PoolSides } from "./poolMath";
import { answered, type Hands, type Moved, type Wallet } from "./poolMoney";
import { HOMES, type PoolCoin } from "./types";

const { decimals, keep } = HOMES.solana;

/** Null for one with nothing in it, or whose other side is not SOL. */
export function solanaSides(state: DexPoolState | null): PoolSides | null {
  if (!state || state.isQuotePool || state.pool.lpSupply === 0n) return null;
  const { solReserves, tokenReserves, lpSupply } = state.pool;
  return { native: solReserves, coin: tokenReserves, shares: lpSupply, feeBps: dexTotalBps(state.largeTier) };
}

export const solanaCurveKey = (coin: string) => deriveSigmaMarket(new PublicKey(coin))[0];

/** Null for a coin that is on no curve of ours, or that has sold out on it. */
export function solanaCurve(account: AccountInfo<Buffer> | null): PoolSides | null {
  const market = account && decodeMarketAccount(account.data);
  if (!market || market.realTokenReserves === 0n) return null;
  return { native: market.virtualSol, coin: market.virtualToken, shares: 0n, feeBps: FEE_TIERS.bonding.totalBps, left: market.realTokenReserves };
}

/** What a transaction of theirs changed in the wallet, and what there is of SOL since. */
const movedBy = (connection: Connection, owner: string, coin: string, id: string): Promise<Moved & { left: bigint }> =>
  answered(async () => {
    const meta = (await connection.getTransaction(id, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }))?.meta;
    if (!meta) return null;
    const of = (balances: readonly TokenBalance[] | null | undefined) =>
      (balances ?? []).reduce((sum, one) => (one.owner === owner && one.mint === coin ? sum + BigInt(one.uiTokenAmount.amount) : sum), 0n);
    // The wallet signs and pays for it, so it is the first account.
    const left = BigInt(meta.postBalances[0]);
    return { native: left - BigInt(meta.preBalances[0]), coin: of(meta.postTokenBalances) - of(meta.preTokenBalances), left };
  });

// Both of these sign for Solana and nothing else, so each asks first where the coin
// trades: an address that happens not to parse is no answer to that.

export function solanaHands(connection: Connection, dex: UseSigmaDexApi, owner: string, { key, ticker }: PoolCoin): Hands {
  const blocked = solanaTradeBlock(key, ticker);
  if (blocked) throw new Error(blocked.message);
  const mint = new PublicKey(key);
  return {
    pool: async () => {
      const sides = solanaSides(await dex.fetchPoolState(mint));
      if (!sides) throw new Error("No pool");
      return sides;
    },
    shares: () => dex.fetchLpBalance(mint),
    swap: async (amount, buys, room) => (await dex.swap(mint, amount, buys, { slippagePct: room })).signature,
    add: async ({ native, mostCoin, leastShares }) => (await dex.addLiquidity(mint, native, mostCoin, { minLpOut: leastShares })).signature,
    takeOut: async (shares, { leastNative, leastCoin }) => (await dex.removeLiquidity(mint, shares, { minSolOut: leastNative, minTokenOut: leastCoin })).signature,
    moved: (id) => movedBy(connection, owner, key, id),
  };
}

export interface SolanaTools {
  connection: Connection;
  dex: UseSigmaDexApi;
  sigma: Pick<UseSigmaApi, "buy" | "sell" | "quoteBuy" | "quoteSell">;
  owner: string;
  referrer: PublicKey | null;
}

/** Trades as the token page's own Buy and Sell do, with the reader's own slippage. */
export function solanaWallet({ connection, dex, sigma, owner, referrer }: SolanaTools): Wallet {
  const onPool = (coin: PoolCoin) => coin.launch.phase === "graduated";
  const trade = async (coin: PoolCoin, amount: bigint, buys: boolean) => {
    const blocked = solanaTradeBlock(coin.key, coin.ticker);
    if (blocked) throw new Error(blocked.message);
    const mint = new PublicKey(coin.key);
    const { slippagePct } = getActivePreset();
    if (onPool(coin)) return (await dex.swap(mint, amount, buys, { slippagePct, referrer })).signature;
    if (!buys) return (await sigma.sell(mint, amount, { minSolOut: applySlippage(await sigma.quoteSell(mint, amount), slippagePct) })).signature;
    const sol = plain(amount, decimals);
    return (await sigma.buy(mint, sol, { minTokensOut: applySlippage(await sigma.quoteBuy(mint, sol), slippagePct) })).signature;
  };
  return {
    keep: units(keep, decimals),
    hands: (pool) => solanaHands(connection, dex, owner, pool.coin),
    sell: (coin, amount) => trade(coin, amount, false),
    buy: (coin, native) => trade(coin, native, true),
    refusal: async (coin, native) => {
      const closed = `${coin.ticker} can't be bought right now.`;
      if (onPool(coin)) return (await dex.fetchPoolState(new PublicKey(coin.key))) ? null : closed;
      if (!solanaCurve(await connection.getAccountInfo(solanaCurveKey(coin.key), "confirmed"))) return closed;
      // The curve takes no less than this at a time.
      if (native < FIRST_BUY_MIN_LAMPORTS) return "Try a larger amount.";
      const { allowed, reason } = await curveWhitelist(coin.key, owner);
      return allowed ? null : reason;
    },
    moved: (coin, id) => movedBy(connection, owner, coin.key, id),
  };
}
