// A coin's pool on Robinhood, or its curve: how it stands, one wallet's trades on it,
// and its hands on the pool (poolMoney.ts).
//
// An add and a take-out are followed to their end the way a trade is
// (lib/evm/evmTradeCore.ts): each ends as a transaction that is on the chain, or as
// the reason there is none and never will be. One whose answer got lost is looked up
// under the wallet's own address until it is one of the two. No React.

import { createPublicClient, encodeFunctionData, http, parseAbi, type PublicClient } from "viem";
import {
  EvmTradeError,
  NoAnswer,
  buildApprove,
  chainDeadline,
  decodeSendError,
  estimateTradeGas,
  executeBuy,
  executeSell,
  needsApproval,
  readMarket,
  readMinBuyQuote,
  readPoolState,
  resolveVenue,
  simulateTx,
  venueRefusal,
  waitForTrade,
  type Address,
  type ExecuteContext,
  type Hex,
  type SentTx,
  type TxRequest,
} from "@/lib/evm/evmTradeCore";
import { EVM_LAUNCHPAD_CHAIN_ID } from "@/lib/evm/launchpadConfig";
import { ERC20_TRADE_ABI } from "@/lib/evm/tradeAbi";
import { FEE_TIERS } from "@/lib/launchpad/fees";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import type { EvmSendReport } from "@/lib/privy/evmSendWatch";
import type { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { againstOf } from "./against";
import { units, type PoolSides } from "./poolMath";
import { answered, curveRefusal, pause, type Hands, type Moved, type Wallet } from "./poolMoney";
import { HOMES } from "./types";

/** The liquidity half of contracts/evm/SigmaPool.sol. The trades' is lib/evm/tradeAbi.ts. */
export const POOL_LIQUIDITY_ABI = parseAbi([
  "function totalShares() view returns (uint256)",
  "function shares(address) view returns (uint256)",
  "function addLiquidity(uint256 tokensIn, uint256 minShares, uint256 deadline) payable returns (uint256 minted)",
  "function removeLiquidity(uint256 shareAmount, uint256 minQuoteOut, uint256 minTokensOut, uint256 deadline) returns (uint256 quoteOut, uint256 tokensOut)",
]);
const POOL_LIQUIDITY_EVENTS = parseAbi([
  "event LiquidityAdded(address indexed lp, uint256 quote, uint256 tokens, uint256 sharesMinted)",
  "event LiquidityRemoved(address indexed lp, uint256 quote, uint256 tokens, uint256 sharesBurned)",
]);

let client: PublicClient | null = null;
export const robinhoodClient = () => (client ??= createPublicClient({ chain: robinhoodChain, transport: http(evmRpcUrl("robinhood"), { batch: true }) }) as PublicClient);

/** `quote()` of a pool paired with ETH, and the pool of a coin that has none. */
export const NO_ADDRESS = /^0x0{40}$/;

export const robinhoodShares = (client: PublicClient, pool: Address, owner: Address) =>
  client.readContract({ address: pool, abi: POOL_LIQUIDITY_ABI, functionName: "shares", args: [owner] });

/** Null for one with nothing in it, or whose other side is not ETH. `pairs`: one that is
 *  paired with a dollar or a stock the app's lists have is read as well, to be shown. */
export async function robinhoodSides(client: PublicClient, pool: Address, pairs = false): Promise<PoolSides | null> {
  const [state, shares] = await Promise.all([readPoolState(client, pool), client.readContract({ address: pool, abi: POOL_LIQUIDITY_ABI, functionName: "totalShares" })]);
  if (!state.seeded || shares === 0n) return null;
  const sides = { native: state.reserveQuote, coin: state.reserveToken, shares, feeBps: FEE_TIERS.dex_evm.totalBps };
  if (NO_ADDRESS.test(state.quoteAsset)) return sides;
  const against = pairs ? againstOf("robinhood", state.quoteAsset) : null;
  return against && { ...sides, against };
}

/** Null for a coin that is on no curve of ours, or that has sold out on it. */
export async function robinhoodCurve(client: PublicClient, curve: Address, token: Address): Promise<PoolSides | null> {
  const market = await readMarket(client, curve, token);
  if (!market || market.realTokenReserves === 0n) return null;
  return { native: market.virtualQuote, coin: market.virtualToken, shares: 0n, feeBps: FEE_TIERS.bonding_evm.totalBps, left: market.realTokenReserves };
}

/** What a transaction of theirs changed in the wallet, and what there is of ETH since:
 *  the wallet in the block it landed in, against the block before. */
const movedBy = (client: PublicClient, account: Address, token: Address, id: Hex): Promise<Moved & { left: bigint }> =>
  answered(async () => {
    const { blockNumber } = await client.getTransactionReceipt({ hash: id });
    const at = (blockNumber: bigint) =>
      Promise.all([
        client.getBalance({ address: account, blockNumber }),
        client.readContract({ address: token, abi: ERC20_TRADE_ABI, functionName: "balanceOf", args: [account], blockNumber }),
      ]);
    const [[left, coin], [nativeWas, coinWas]] = await Promise.all([at(blockNumber), at(blockNumber - 1n)]);
    return { native: left - nativeWas, coin: coin - coinWas, left };
  });

/** Past what is left of a deadline before a chain that makes no blocks counts as
 *  past it (evmTradeCore's own margin). */
const QUIET_CHAIN_MS = 20_000;

/** Sends one, and answers with its hash once it is on the chain. */
async function land(ctx: ExecuteContext, pool: Address, event: (typeof POOL_LIQUIDITY_EVENTS)[number], make: (until: bigint) => Pick<TxRequest, "data" | "value">): Promise<Hex> {
  const { client, account } = ctx;
  const readAt = Date.now();
  const [until, before] = await Promise.all([chainDeadline(client, ctx.nowSec), client.getBlock({ blockTag: "latest" })]);
  const leftMs = Number(until - before.timestamp) * 1000;
  const tx = { to: pool, ...make(until) };
  await simulateTx(client, account, tx, "pool");
  let sent: SentTx | null = null;
  try {
    const answer = await ctx.send(tx);
    sent = typeof answer === "string" ? { hash: answer } : answer;
    return (await waitForTrade(client, sent.hash)).transactionHash;
  } catch (e) {
    const said = decodeSendError(e);
    // With a second one out too, one that was refused is not the whole story.
    if (!(said instanceof NoAnswer) && !sent?.another) throw said;
  }
  // Its own call data holds its deadline and its floor, so no other has the same;
  // and the contract refuses it in any block after that deadline.
  const call = tx.data.slice(2).toLowerCase();
  for (let turn = 0, late = 0; late < 2; turn++) {
    if (turn > 0) await pause(turn < 20 ? 1_000 : 2_000);
    try {
      if (sent && !sent.another) {
        const receipt = await client.getTransactionReceipt({ hash: sent.hash }).catch(() => null);
        if (receipt?.status === "success") return sent.hash;
        if (receipt) throw new EvmTradeError("TX_REVERTED", "Refused on the chain");
      }
      const now = await client.getBlock({ blockTag: "latest" });
      const over = now.timestamp > until || (ctx.nowSec === undefined && Date.now() - readAt > leftMs + QUIET_CHAIN_MS);
      const mine = now.number > before.number ? await client.getLogs({ address: pool, event, args: { lp: account }, fromBlock: before.number + 1n, toBlock: now.number, strict: true }) : [];
      for (const { transactionHash } of mine) {
        const { input } = await client.getTransaction({ hash: transactionHash });
        // A sponsor may pack its transaction so that the call cannot be read in it.
        if (input.toLowerCase().includes(call) || (over && ctx.sponsored)) return transactionHash;
      }
      // Seen twice: nodes behind one address are not always at the same block.
      if (over) late++;
    } catch (e) {
      if (e instanceof EvmTradeError) throw e;
    }
  }
  throw new EvmTradeError("NOT_LANDED", "The network didn't take it in time");
}

/** Lets the pool take exactly that much of the coin. The coin itself says whether it
 *  went through, so a lost answer is settled by asking it. */
async function allow(ctx: ExecuteContext, pool: Address, amount: bigint): Promise<void> {
  const { client, token, account } = ctx;
  if (!(await needsApproval(client, token, account, pool, amount))) return;
  const tx = buildApprove(token, pool, amount);
  await simulateTx(client, account, tx, "erc20");
  try {
    const answer = await ctx.send(tx);
    await waitForTrade(client, typeof answer === "string" ? answer : answer.hash);
  } catch (e) {
    const said = decodeSendError(e);
    if (!(said instanceof NoAnswer)) throw said;
    await answered(async () => ((await needsApproval(client, token, account, pool, amount)) ? null : true));
  }
}

export function robinhoodHands(ctx: ExecuteContext, pool: Address): Hands {
  const { client, token, account } = ctx;
  return {
    pool: async () => {
      const sides = await robinhoodSides(client, pool);
      if (!sides) throw new Error("No pool");
      return sides;
    },
    shares: () => robinhoodShares(client, pool, account),
    swap: async (amount, buys, room) => (await (buys ? executeBuy : executeSell)(ctx, amount, room)).hash,
    add: async ({ native, mostCoin, leastShares }) => {
      await allow(ctx, pool, mostCoin);
      return land(ctx, pool, POOL_LIQUIDITY_EVENTS[0], (until) => ({
        data: encodeFunctionData({ abi: POOL_LIQUIDITY_ABI, functionName: "addLiquidity", args: [mostCoin, leastShares, until] }),
        value: native,
      }));
    },
    takeOut: (shares, { leastNative, leastCoin }) =>
      land(ctx, pool, POOL_LIQUIDITY_EVENTS[1], (until) => ({
        data: encodeFunctionData({ abi: POOL_LIQUIDITY_ABI, functionName: "removeLiquidity", args: [shares, leastNative, leastCoin, until] }),
        value: 0n,
      })),
    moved: (id) => movedBy(client, account, token, id as Hex),
  };
}

/** Trades as the token page's own Buy and Sell do, with the reader's own slippage.
 *  `on`: the wallet, for one coin. */
export function robinhoodWallet(on: (token: Address) => ExecuteContext, sponsored: boolean): Wallet {
  const { decimals, keep } = HOMES.robinhood;
  const of = (key: string) => on(key as Address);
  return {
    // Nobody pays for the network where Sigma does.
    keep: sponsored ? 0n : units(keep, decimals),
    hands: (pool) => robinhoodHands(of(pool.coin.key), pool.address as Address),
    sell: async (coin, amount) => (await executeSell(of(coin.key), amount, getActivePreset().slippagePct)).hash,
    buy: async (coin, native) => {
      const { hash, quote } = await executeBuy(of(coin.key), native, getActivePreset().slippagePct);
      return { id: hash, paid: native - quote.refund };
    },
    refusal: async (coin, native) => {
      const { client, curve, token } = of(coin.key);
      const closed = `${coin.ticker} can't be bought right now.`;
      const venue = await resolveVenue(client, curve, token);
      if (venueRefusal(venue, "buy")) return closed;
      if (venue.kind !== "curve") return null;
      const [sides, least] = await Promise.all([robinhoodCurve(client, venue.address, token), readMinBuyQuote(client, venue.address)]);
      return sides ? curveRefusal(coin, sides, native, least) : closed;
    },
    moved: (coin, id) => {
      const { client, account, token } = of(coin.key);
      return movedBy(client, account, token, id as Hex);
    },
  };
}

/** Sends with the gas limit measured here, as useEvmTrade.ts does and says why. */
export const robinhoodSend =
  (sendEoa: ReturnType<typeof usePrivySnapshot>["sendEvmEoaTransaction"], { client, curve, token, account, sponsored = false }: Omit<ExecuteContext, "send">): ExecuteContext["send"] =>
  async (tx) => {
    const gas = await estimateTradeGas(client, account, tx, tx.to === token ? "erc20" : tx.to === curve ? "curve" : "pool");
    const report: EvmSendReport = {};
    try {
      const hash = await sendEoa({ evmChainId: EVM_LAUNCHPAD_CHAIN_ID, address: account, ...tx, gas, sponsor: sponsored, report });
      return { hash, another: report.another };
    } catch (e) {
      throw decodeSendError(e, { failed: report.failed, sponsored });
    }
  };
