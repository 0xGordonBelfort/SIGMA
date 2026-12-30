// Spot orders: what an account has to buy with, or to sell, read now. Only the
// reading; what follows from it is funds.ts's to say.
//
//   a launch  the wallet itself, from its chain: the coin it pays with, and for
//             a sell the tokens too. Its dollars are at the rate every price
//             here is worked out with (pricesDecide.ts `createRateCheck`), so
//             one source of it that does not answer turns nobody's order down.
//   a stock   the account's balance, which the buy is paid from (the ledger),
//             with Sigma's fee on top as the ticket's own MAX counts it
//             (src/lib/stocks/stockBuyCopy.ts `maxStockNotionalUsdFor`), so
//             that what the ticket offers is never refused here.
//
// Nothing here throws, and nothing falls back to an older figure: what could not
// be read in time is null, and the order is not placed on it. Each reading comes
// with its chain's own time, in the same call (pricesDecide.ts `chainReadingTime`):
// one with no time, or from a node that is too far behind to give a price, is no
// reading. And none is given a later time than it was asked for at: what has moved
// since may not be in it (book.ts `countCoin`).

import "server-only";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { multicall3Abi } from "viem";
import { readTokenBalance } from "@/lib/evm/evmTradeCore";
import { BPS_DENOMINATOR, FEE_TIERS, computeCrossChainFeeMicroUsd } from "@/lib/launchpad/fees";
import { availableBalance } from "@/lib/ledger/accounts";
import { LAUNCH_TOKEN_DECIMALS } from "@/lib/solana/programs";
import { EACH_TRADE, SELL_FEE_PART } from "../constants";
import type { CoinHeld, PurseReader } from "../ports";
import { ROBINHOOD_LAUNCH_DECIMALS } from "../spot";
import { baseUnits, coinDecimals } from "../units";
import { chainReadingTime, clockSeconds, settleWithin } from "./pricesDecide";
import { MULTICALL3, ethRate, robinhoodClient } from "./pricesEvm";
import { solRate } from "./pricesSolana";
import { solanaNode } from "./solanaNode";
import { WALLET_KEEPS, feeBesideOrders } from "./switches";

type Address = `0x${string}`;

/** How long all of it is waited for. The owner is looking at the ticket, and the
 *  price is read beside it: no shorter than both sources of a coin's rate may
 *  take, one after the other. */
const WAIT_MS = 10_000;
/** A node that is a little behind shows none of what has just been bought, so
 *  "none" is asked for once more, this long after. */
const LOOK_AGAIN_MS = 900;
const MICRO = 1e6;
/** Where a token account keeps its amount: after its mint and its owner. */
const AMOUNT_AT = 64;

interface Holding {
  /** Of the chain's own coin, in base units. */
  units: bigint;
  /** Whole tokens; null where nobody asked. */
  tokens: number | null;
  /** The chain's own time as it was read. */
  seconds: number | null;
}

/** In one call, so that all of it is of one moment. A launch's token may be of
 *  either token program, and its account's address is another under each. `mint`:
 *  what is asked for of it, or null. */
async function onSolana(mint: string | null, wallet: string): Promise<Holding> {
  const owner = new PublicKey(wallet);
  const programs = mint === null ? [] : [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID];
  const its = programs.map((program) => getAssociatedTokenAddressSync(new PublicKey(mint as string), owner, true, program));
  const [own, clock, ...accounts] = await (await solanaNode()).getMultipleAccountsInfo([owner, SYSVAR_CLOCK_PUBKEY, ...its], "confirmed");
  const raw = accounts.reduce((sum, a) => sum + (a && a.data.length >= AMOUNT_AT + 8 ? a.data.readBigUInt64LE(AMOUNT_AT) : 0n), 0n);
  return {
    units: BigInt(own?.lamports ?? 0),
    tokens: mint === null ? null : Number(raw) / 10 ** LAUNCH_TOKEN_DECIMALS,
    seconds: clockSeconds(clock ?? null),
  };
}

/** (Asked for in the same moment, they go as one request too, at one block.) */
async function onRobinhood(token: string | null, wallet: string): Promise<Holding> {
  const node = robinhoodClient();
  const [wei, seconds, raw] = await Promise.all([
    node.getBalance({ address: wallet as Address }),
    node.readContract({ address: MULTICALL3, abi: multicall3Abi, functionName: "getCurrentBlockTimestamp" }),
    token === null ? null : readTokenBalance(node, token as Address, wallet as Address),
  ]);
  return {
    units: wei,
    tokens: raw === null ? null : Number(raw) / 10 ** ROBINHOOD_LAUNCH_DECIMALS,
    seconds: Number(seconds),
  };
}

/** Read now, or null where that is no reading. */
async function look(chain: string, wallet: string, token: string | null): Promise<(Holding & { at: number }) | null> {
  const askedAt = Date.now();
  const has = await (chain === "solana" ? onSolana : onRobinhood)(token, wallet);
  const when = chainReadingTime(askedAt, has.seconds);
  return when.ok ? { ...has, at: when.observedAt } : null;
}

const rateOf = (chain: string) => (chain === "solana" ? solRate() : ethRate());

const chainOf = (chain: string) => (chain === "solana" ? "solana" : "robinhood");
const inCoin = (coins: number, chain: string): bigint => baseUnits(coins, coinDecimals(chain), true);

/** What the trade of one limit buy costs beside what it pays (constants.ts). */
const each = (chain: string): bigint => (feeBesideOrders(chainOf(chain)) > 0 ? inCoin(EACH_TRADE[chainOf(chain)], chain) : 0n);

/** What of the coin stays in the wallet for a network fee. (Beside a buy no less than its
 *  trade costs; nor than what Solana lets a wallet keep: it takes none that would leave one
 *  with less.) */
function kept(chain: string, buying = true): bigint {
  const fee = inCoin(feeBesideOrders(chainOf(chain)) * (buying ? 1 : SELL_FEE_PART), chain);
  const least = [each(chain), chain === "solana" ? BigInt(WALLET_KEEPS) : 0n];
  return buying ? least.reduce((most, units) => (units > most ? units : most), fee) : fee;
}

/** What a stock's buy of so many dollars takes from the balance, by the chain
 *  that the stock is on. */
function stockCost(usd: number, chain: string): number {
  const micro = BigInt(Math.round(usd * MICRO));
  const fee = chain === "solana" ? (micro * BigInt(FEE_TIERS.nonplatform_solana.totalBps)) / BigInt(BPS_DENOMINATOR) : computeCrossChainFeeMicroUsd(micro);
  return Number(micro + fee) / MICRO;
}

export function createPurseReader(): PurseReader {
  return {
    async read(userId, asset, wallet, side) {
      const r = await settleWithin(async () => {
        if (asset.assetKind === "stock") {
          const at = Date.now();
          return { at, coin: null, balance: { usd: Number(await availableBalance(userId)) / MICRO, cost: stockCost }, tokens: null };
        }
        if (wallet === null) return null;
        const { chain } = asset;
        const token = side === "sell" ? asset.address : null;
        const [rate, first] = await Promise.all([rateOf(chain), look(chain, wallet, token)]);
        if (!rate.ok) return null;
        let has = first;
        if (has?.tokens === 0) {
          await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
          has = await look(chain, wallet, token);
        }
        if (has === null) return null;
        const coin: CoinHeld = { units: has.units, usd: rate.usd, keep: kept(chain, side === "buy") };
        return { at: has.at, coin, balance: null, tokens: has.tokens };
      }, WAIT_MS);
      return r.ok ? r.value : null;
    },
    async coin(chain, wallet) {
      const r = await settleWithin(async () => {
        const [rate, has] = await Promise.all([rateOf(chain), look(chain, wallet, null)]);
        return rate.ok && has ? { at: has.at, units: has.units, usd: rate.usd, keep: kept(chain) } : null;
      }, WAIT_MS);
      return r.ok ? r.value : null;
    },
    each,
  };
}
