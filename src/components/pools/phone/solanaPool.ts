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
import { applySlippage, decodeDexConfigAccount, dexTotalBps, type DexPoolState } from "@/lib/solana/dexPoolDecode";
import { deriveDexConfig } from "@/lib/solana/dexPrograms";
import { decodeConfigAccount, decodeMarketAccount } from "@/lib/solana/marketDecode";
import { deriveSigmaConfig, deriveSigmaMarket } from "@/lib/solana/programs";
import type { UseSigmaApi } from "@/lib/solana/useSigma";
import type { UseSigmaDexApi } from "@/lib/solana/useSigmaDex";
import { readTransaction } from "@/lib/solanaTransaction";
import { againstIn } from "./against";
import { plain, roomOf, units, type PoolSides } from "./poolMath";
import { answered, curveRefusal, type Hands, type Moved, type Wallet } from "./poolMoney";
import { HOMES, type PoolCoin } from "./types";

const { decimals, keep } = HOMES.solana;

const sidesOf = ({ pool: { solReserves, tokenReserves, lpSupply }, largeTier }: DexPoolState): PoolSides | null =>
  lpSupply === 0n ? null : { native: solReserves, coin: tokenReserves, shares: lpSupply, feeBps: dexTotalBps(largeTier) };

/** Null for one with nothing in it, or whose other side is not SOL. */
export const solanaSides = (state: DexPoolState | null): PoolSides | null => (!state || state.isQuotePool ? null : sidesOf(state));

/** One whose other side is a dollar or a stock, by its record of that. Null for one with
 *  nothing in it, or paired with something the app's lists don't have. */
export function solanaPairSides(state: DexPoolState | null, coin: string, record: AccountInfo<Buffer> | null): PoolSides | null {
  const sides = state?.isQuotePool ? sidesOf(state) : null;
  const against = record && againstIn(record.data, coin);
  return sides && against && { ...sides, against };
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
    const meta = (await readTransaction(connection, id))?.meta;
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
    buy: async (coin, native) => {
      const curve = onPool(coin) ? null : solanaCurve(await connection.getAccountInfo(solanaCurveKey(coin.key), "confirmed"));
      const room = curve && roomOf(curve);
      const paid = room !== null && room < native ? room : native;
      return { id: await trade(coin, paid, true), paid };
    },
    refusal: async (coin, native) => {
      const closed = `${coin.ticker} can't be bought right now.`;
      if (onPool(coin)) {
        const [pool, config] = await Promise.all([dex.fetchPoolState(new PublicKey(coin.key)), connection.getAccountInfo(deriveDexConfig()[0], "confirmed")]);
        return solanaSides(pool) && !(config && decodeDexConfigAccount(config.data)?.paused) ? null : closed;
      }
      const [market, config] = await connection.getMultipleAccountsInfo([solanaCurveKey(coin.key), deriveSigmaConfig()[0]], "confirmed");
      const curve = solanaCurve(market);
      if (!curve || (config && decodeConfigAccount(config.data)?.paused)) return closed;
      const no = curveRefusal(coin, curve, native, FIRST_BUY_MIN_LAMPORTS);
      if (no) return no;
      const { allowed, reason } = await curveWhitelist(coin.key, owner);
      return allowed ? null : reason;
    },
    moved: (coin, id) => movedBy(connection, owner, coin.key, id),
  };
}
