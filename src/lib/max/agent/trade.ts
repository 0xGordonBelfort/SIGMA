// One trade of a model's own wallet, on the app's own trade engine: the same rails, the same
// second opinion on the price, the same trial run before anybody signs, and the same fee.
//
// What it is NOT is a ledger order. Nothing is set aside and nothing is booked: the dollars
// are in the model's wallet, which the ledger does not count, and what a trade came to is
// read from the chain when it has landed (carry.ts).

import "server-only";
import type { Connection } from "@solana/web3.js";
import bs58 from "bs58";
import { orderWithin } from "@/lib/execution/allIn";
import { priceCheck } from "@/lib/execution/priceCheck";
import { noRoute, notBuilt, notNow, type Ordered } from "@/lib/execution/refusal";
import { providerFor, routeIntent, type RouteDecision } from "@/lib/execution/router";
import { marketOf } from "@/lib/execution/solana/outsideCoin";
import { readMints } from "@/lib/execution/solana/mints";
import { WSOL_MINT } from "@/lib/execution/solana/venues";
import { feeToCarry, whereTheFeeGoes, type FeeTo } from "@/lib/execution/tradeFee";
import { InsufficientSellBalanceError, RoutePreflightUnavailableError, UnsafeRouteError, type BuiltRoute, type RouteQuote, type TradeIntent } from "@/lib/execution/types";
import { BPS_DENOMINATOR, resolveFeeTier } from "@/lib/launchpad/fees";
import { assetFor, microUsdToRaw, rawToMicroUsd } from "@/lib/ledger/assets";
import { realPool, tokenKey } from "@/lib/marketTokens/dexscreener";
import { coinsByAddress } from "@/lib/marketTokens/figures";
import { companyCap } from "@/lib/stocks/companies";
import { companyFor, companyName, spotEquityForMint } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import { DEFAULT_SLIPPAGE_BPS } from "@/lib/trading/slippage";
import type { AssetKind } from "./types";
import { plainName, SAY } from "./words";

/* ── which coin ─────────────────────────────────────────────────────────── */

/** What an address on Solana looks like, before anything is asked about it. */
export const isSolana = (v: unknown): v is string => {
  try {
    return typeof v === "string" && bs58.decode(v).length === 32;
  } catch {
    return false;
  }
};

/** A coin his wallet can trade. Its name is as its maker wrote it, made plain. */
export interface Tradable {
  address: string;
  kind: Extract<AssetKind, "tokens" | "stocks">;
  symbol: string;
  name: string;
  imageUrl: string | null;
  decimals: number;
  /** Shares one token of a stock stands for; 1 for a coin. */
  perToken: number;
  priceUsd: number | null;
  capUsd: number | null;
}

/** Everything that is known about it, or why he can't trade it, in his words. */
export async function tradable(address: string, connection: Connection): Promise<Tradable | string> {
  const stock = spotEquityForMint(address);
  const key = { chain: "solana", tokenAddress: address };
  let mint: Awaited<ReturnType<typeof readMints>>[number];
  let market: Awaited<ReturnType<typeof marketOf>>;
  try {
    [market, [mint]] = await Promise.all([stock ? "outside" : marketOf(address, connection), readMints(connection, [address])]);
  } catch (e) {
    console.warn("[max] could not look a coin up:", e instanceof Error ? e.name : e);
    return SAY.notNow;
  }
  if (market === "sigma") return "That one was launched on Sigma and trades on its own page. I can't trade those yet.";
  if (market === "none" || !mint) return "I can't trade that one.";
  const { decimals } = mint;

  if (stock) {
    const [marks, shares] = await Promise.all([stockMarks("solana", [address]).catch(() => null), sharesPerToken("solana")]);
    const mark = marks?.get(stockMarkKey("solana", address));
    const company = companyFor("solana", address);
    return {
      address,
      kind: "stocks",
      symbol: company?.ticker ?? stock.symbol,
      name: companyName(stock),
      imageUrl: company?.logo ?? null,
      decimals,
      perToken: mark?.sharesPerToken ?? shares(address),
      priceUsd: mark?.priceUsd ?? null,
      capUsd: mark && company ? companyCap(company, mark.priceUsd) : null,
    };
  }
  const now = (await coinsByAddress([key])).get(tokenKey(key));
  if (address !== WSOL_MINT && !(now && realPool(now))) {
    return now === undefined ? SAY.notNow : "That one has no market worth trading on.";
  }
  const symbol = address === WSOL_MINT ? "SOL" : plainName(now?.symbol ?? "", 16);
  return {
    address,
    kind: "tokens",
    symbol,
    name: address === WSOL_MINT ? "Solana" : plainName(now?.name ?? "") || symbol || "this coin",
    imageUrl: now?.imageUrl ?? null,
    decimals,
    perToken: 1,
    priceUsd: now?.priceUsd ?? null,
    capUsd: now?.marketCapUsd ?? null,
  };
}

/* ── a price for it ─────────────────────────────────────────────────────── */

export type Order =
  /** Dollars for a coin. `total` is everything that leaves the wallet, in millionths. */
  | { side: "buy"; total: bigint }
  /** So many of the coin's smallest units for dollars. */
  | { side: "sell"; raw: bigint };

/** A trade somebody can make right now, before it is built. */
export interface Priced {
  order: Order;
  words: Ordered;
  intent: TradeIntent;
  best: RouteQuote;
  /** What it brings: the coin's smallest units of a purchase, and of a sale the dollars
   *  in millionths, Sigma's fee taken off. */
  brings: bigint;
  /** The same, where its price falls as far as the order lets it before it lands. */
  least: bigint;
  fee: bigint;
  feeTo: FeeTo | null;
}

/** Sigma's fee for a coin it did not launch, in basis points, both ways. */
const FEE_BPS = BigInt(resolveFeeTier({ isPlatformLaunch: false, chain: "solana" }).totalBps);
const feeOn = (microUsd: bigint) => (microUsd * FEE_BPS) / BigInt(BPS_DENOMINATOR);

/** What a trade brings before Sigma's fee, which is taken out of the dollars of a sale. */
const whole = ({ order, brings, fee }: Pick<Priced, "order" | "brings" | "fee">): bigint => (order.side === "buy" ? brings : brings + fee);

/** The same trade, which now goes through for no less than `least`, or not at all: what somebody was
 *  told is held against the market as it is when it lands, and not against the price of this moment. */
export function holdTo(priced: Priced, least: bigint): Priced {
  const all = whole(priced);
  const room = all - least - (all - priced.brings);
  const bps = room > 0n ? Number((room * BigInt(BPS_DENOMINATOR)) / all) : 0;
  return bps >= priced.intent.slippageBps ? priced : { ...priced, intent: { ...priced.intent, slippageBps: bps } };
}

/**
 * Ask the rails, and hold their price against somebody else's. A string is why not.
 *
 * `free`: without Sigma's fee. That is for what the network is paid with and nothing else.
 */
export async function price(
  connection: Connection,
  args: { userId: string; wallet: string; coin: Pick<Tradable, "address" | "name" | "decimals">; order: Order; free?: true }
): Promise<Priced | string> {
  const { coin, order, wallet } = args;
  const { side } = order;
  const words: Ordered = { side, symbol: coin.name, sameChain: true };
  const dollar = assetFor("solana");
  const token = coin.address;

  const checkPrice = priceCheck({ chain: "solana", token, side });
  const feeTo = args.free ? null : await whereTheFeeGoes(connection); // it never throws
  // A fee that has nowhere to go is not taken out of the order either.
  const takes = feeTo?.treasury ? feeOn : () => 0n;
  const amountRaw = side === "buy" ? microUsdToRaw(orderWithin(order.total, takes), dollar.decimals) : order.raw;
  const usdc = { chain: "solana" as const, token: dollar.address, decimals: dollar.decimals };
  const it = { chain: "solana" as const, token, decimals: coin.decimals };
  const intent: TradeIntent = {
    userId: args.userId,
    sell: { ...(side === "buy" ? usdc : it), amountRaw },
    buy: side === "buy" ? it : usdc,
    slippageBps: DEFAULT_SLIPPAGE_BPS,
    recipient: wallet,
    sender: wallet,
    ...(spotEquityForMint(token) ? {} : { outsideCoin: true as const }),
  };
  const report: { considered?: RouteDecision["considered"] } = {};
  let decision: RouteDecision | null;
  try {
    decision = await routeIntent(intent, report);
  } catch (e) {
    console.warn("[max] no price:", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return notNow(words);
  }
  if (!decision) return noRoute(report.considered ?? [], words).detail;

  const { best } = decision;
  // The other rail pays out in a transaction of its own, which nobody here follows.
  if (best.provider !== "SIGMA_SOLANA") return notNow(words);
  const got = rawToMicroUsd(side === "buy" ? amountRaw : best.estimatedOutRaw, dollar.decimals);
  const fee = takes(got);
  const price = await checkPrice({ usdMicro: got, raw: side === "buy" ? best.estimatedOutRaw : amountRaw, decimals: coin.decimals });
  if (!price.ok) return price.no.detail;
  if (price.roomBps !== null) intent.slippageBps = Math.min(intent.slippageBps, price.roomBps);
  const brings = side === "buy" ? best.estimatedOutRaw : got - fee;
  const all = whole({ order, brings, fee });
  const falls = BigInt(Math.min(intent.slippageBps, best.slippageBps ?? intent.slippageBps));
  const least = (all * (BigInt(BPS_DENOMINATOR) - falls)) / BigInt(BPS_DENOMINATOR) - (all - brings);
  return { order, words, intent, best, brings, least: least > 0n ? least : 0n, fee, feeTo };
}

/** The bytes for a price that was just found good. A string is why there are none. */
export async function build({ words, intent, best, fee, feeTo }: Priced): Promise<BuiltRoute | string> {
  try {
    return await providerFor(best.provider).build(intent, best, { fee: feeTo?.treasury && fee > 0n ? feeToCarry(feeTo, fee) : undefined });
  } catch (e) {
    console.warn("[max] not built:", e instanceof Error ? `${e.name}: ${e.message}` : e);
    if (e instanceof InsufficientSellBalanceError) return `There's less in my wallet than a moment ago. ${words.side === "sell" ? "Nothing was sold." : "Nothing was spent."}`;
    if (e instanceof UnsafeRouteError) return notBuilt(e, words).detail;
    if (e instanceof RoutePreflightUnavailableError) return notNow(words);
    return notNow(words);
  }
}
