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
// with its chain's own time, in the same call: one with no time, or from a node
// that is too far behind to give a price (pricesDecide.ts `chainReadingTime`), is
// no reading.

import "server-only";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LAMPORTS_PER_SOL, PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { multicall3Abi } from "viem";
import { readTokenBalance } from "@/lib/evm/evmTradeCore";
import { BPS_DENOMINATOR, FEE_TIERS, computeCrossChainFeeMicroUsd } from "@/lib/launchpad/fees";
import { availableBalance } from "@/lib/ledger/accounts";
import { LAUNCH_TOKEN_DECIMALS } from "@/lib/solana/programs";
import { getConnection } from "@/lib/solanaConfig";
import { SELL_FEE_PART } from "../constants";
import type { PurseReader } from "../ports";
import { ROBINHOOD_LAUNCH_DECIMALS } from "../spot";
import { chainReadingTime, clockSeconds, settleWithin } from "./pricesDecide";
import { MULTICALL3, ethRate, robinhoodClient } from "./pricesEvm";
import { solRate } from "./pricesSolana";
import { feeKeptBack } from "./switches";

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
  /** Of the chain's own coin. */
  coins: number;
  /** Whole tokens; null where nobody asked. */
  tokens: number | null;
  /** The chain's own time as it was read. */
  seconds: number | null;
}

/** In one call, so that all of it is of one moment. A launch's token may be of
 *  either token program, and its account's address is another under each. */
async function onSolana(mint: string, wallet: string, selling: boolean): Promise<Holding> {
  const owner = new PublicKey(wallet);
  const programs = selling ? [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID] : [];
  const its = programs.map((program) => getAssociatedTokenAddressSync(new PublicKey(mint), owner, true, program));
  const [own, clock, ...accounts] = await getConnection().getMultipleAccountsInfo([owner, SYSVAR_CLOCK_PUBKEY, ...its], "confirmed");
  const raw = accounts.reduce((sum, a) => sum + (a && a.data.length >= AMOUNT_AT + 8 ? a.data.readBigUInt64LE(AMOUNT_AT) : 0n), 0n);
  return {
    coins: (own?.lamports ?? 0) / LAMPORTS_PER_SOL,
    tokens: selling ? Number(raw) / 10 ** LAUNCH_TOKEN_DECIMALS : null,
    seconds: clockSeconds(clock ?? null),
  };
}

/** (Asked for in the same moment, they go as one request too, at one block.) */
async function onRobinhood(token: string, wallet: string, selling: boolean): Promise<Holding> {
  const node = robinhoodClient();
  const [wei, seconds, raw] = await Promise.all([
    node.getBalance({ address: wallet as Address }),
    node.readContract({ address: MULTICALL3, abi: multicall3Abi, functionName: "getCurrentBlockTimestamp" }),
    selling ? readTokenBalance(node, token as Address, wallet as Address) : null,
  ]);
  return {
    coins: Number(wei) / 1e18,
    tokens: raw === null ? null : Number(raw) / 10 ** ROBINHOOD_LAUNCH_DECIMALS,
    seconds: Number(seconds),
  };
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
          return { at: Date.now(), usd: Number(await availableBalance(userId)) / MICRO, keep: 0, cost: stockCost, tokens: null };
        }
        if (wallet === null) return null;
        const selling = side === "sell";
        const solana = asset.chain === "solana";
        const look = async () => {
          const askedAt = Date.now();
          const has = await (solana ? onSolana : onRobinhood)(asset.address, wallet, selling);
          return has.seconds !== null && chainReadingTime(askedAt, has.seconds).ok ? { ...has, at: has.seconds * 1000 } : null;
        };
        const [rate, first] = await Promise.all([solana ? solRate() : ethRate(), look()]);
        if (!rate.ok) return null;
        let has = first;
        if (has?.tokens === 0) {
          await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
          has = await look();
        }
        if (has === null) return null;
        return {
          at: has.at,
          usd: has.coins * rate.usd,
          keep: feeKeptBack(asset.chain) * rate.usd * (selling ? SELL_FEE_PART : 1),
          cost: (usd: number) => usd,
          tokens: has.tokens,
        };
      }, WAIT_MS);
      return r.ok ? r.value : null;
    },
  };
}
