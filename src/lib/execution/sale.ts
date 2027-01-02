// Sell a coin or a stock on Solana for dollars: price it, build it, record it.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE OTHER WAY ROUND, AND NOTHING IS RESERVED
// ══════════════════════════════════════════════════════════════════════════
// A purchase spends dollars the ledger holds, so they are set aside before
// anybody signs. A sale spends a coin that sits in the user's own wallet and
// that the ledger never counted: there is nothing to set aside, and nothing is
// at stake until the chain takes it. Two sales of the same coins at once are
// settled there, and one of them goes through.
//
// What it brings lands in that same wallet as USDC. The dollars are booked when
// the sale lands (advanceIntent.ts) and can be spent once the network can no longer
// take them back. Sigma's fee has left the wallet by then, in the sale's own
// transaction (feeLeg.ts). One that could not go with it comes out of the dollars as
// they become spendable (deposits.ts, saleFeeOn).
//
// The route (api/intents/sell) knows who is asking and from which wallet; what
// is done about it is here, where a check can run it.

import { Connection } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { conversionKey, isNativeCoin } from "@/lib/execution/conversion";
import { MAX_COST_BPS, solanaRpcUrl } from "@/lib/execution/debridge";
import { builtHashOf } from "@/lib/execution/landedScan";
import { orderSide } from "@/lib/execution/orderSide";
import { priceCheck } from "@/lib/execution/priceCheck";
import { noRoute, notBuilt, notNow, notOutside, type Ordered, type Refused } from "@/lib/execution/refusal";
import { providerFor, routeIntent, type RouteDecision } from "@/lib/execution/router";
import { closeIfShared } from "@/lib/execution/settlement";
import { readHolding } from "@/lib/execution/solana/holding";
import { marketOf } from "@/lib/execution/solana/outsideCoin";
import { feeNotes, feeToCarry, invitationOf, whereTheFeeGoes } from "@/lib/execution/tradeFee";
import {
  InsufficientSellBalanceError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type BuiltRoute,
  type TradeIntent,
} from "@/lib/execution/types";
import { BPS_DENOMINATOR, feeLabel, resolveFeeTier } from "@/lib/launchpad/fees";
import { assetFor, rawToMicroUsd } from "@/lib/ledger/assets";
import { spotEquityForMint } from "@/lib/stocks/spotEquities";
import { TRADE_MIN_USD } from "@/lib/trading/minimum";
import { caip2For, MONEY_CHAINS } from "@/lib/wallets/chains";

/** As for a purchase (api/intents/quote): long enough to read and approve, and
 *  the blockhash is the real limit. */
const QUOTE_TTL_MS = 90_000;

/** What an order's amount column holds at most: a signed 64-bit number, while a
 *  coin on Solana can have twice that. */
const MOST_RAW = 9_223_372_036_854_775_807n;

const ONE_CENT = 10_000n;

/** What the smallest sale brings at the very least: no route that costs more is
 *  taken (router.ts), so less than this was asked too small. */
const LEAST_PROCEEDS = (BigInt(TRADE_MIN_USD * 1_000_000) * BigInt(10_000 - MAX_COST_BPS)) / 10_000n;

export type SaleAsked = {
  userId: string;
  /** Where the coin is, and where the dollars come to. */
  wallet: { address: string; legacy: boolean } | null;
  token: string;
  /** So many of it, or this share of what there is. */
  amount: { raw: bigint } | { shareBps: number };
  slippageBps: number;
  /** One tap, one sale. */
  key: string;
  /** Not a sale: the SOL another trade brought, turned back into dollars
   *  (conversion.ts). SOL and nothing else. Names the wallet it was brought to:
   *  nothing is taken out of another. */
  conversion?: string;
};

export type SaleAnswer = { status: number; body: Record<string, unknown> };

const refuse = (status: number, error: string, detail: string): SaleAnswer => ({
  status,
  body: { error, detail },
});
const refused = (no: Refused): SaleAnswer => refuse(no.status, no.code, no.detail);
const STALE = refuse(
  409,
  "QUOTE_STALE_RETRY",
  "Prices moved while this was being prepared. Nothing was sold — try again."
);

export async function quoteSale(asked: SaleAsked): Promise<SaleAnswer> {
  // Dollars that come in on a closed network could not be taken out again.
  if (!MONEY_CHAINS.includes("solana")) {
    return refuse(400, "CHAIN_NOT_MONEY_ENABLED", "This can't be sold right now. Nothing was sold.");
  }

  const { wallet, token, conversion } = asked;
  if (conversion && !isNativeCoin("solana", token)) {
    return refuse(400, "INVALID_BODY", "That order was malformed and wasn't placed. Nothing was sold.");
  }

  const key = `${asked.userId}:sell:${conversion ? conversionKey(asked.key) : asked.key}`;
  const again = await alreadyQuoted(key);
  if (again) return again;

  if (!wallet) {
    return refuse(409, "NO_SOLANA_WALLET", "Your wallet is still being set up. Nothing was sold. Try again in a moment.");
  }
  // Priced and signed, but never sent: /submit takes a linked wallet's signature
  // and no other.
  if (wallet.legacy) {
    return refuse(
      409,
      "NO_SOLANA_WALLET",
      "Your wallet still needs to finish linking to your account. Open it once, then try again. Nothing was sold."
    );
  }
  if (conversion && conversion !== wallet.address) {
    return refuse(409, "OTHER_WALLET", "Your balance is kept in another wallet than the one that trades here. Nothing was sold.");
  }

  const connection = new Connection(solanaRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true, // web3.js waits 7 seconds on a refusal
  });

  // ── A COIN SIGMA MAKES THE MARKET IN IS SOLD THERE, NOT HERE ──
  // The rule the buying side has, for the same reason: its fee split and its
  // liquidity are on its own curve or pool. And a lookup that could not be made
  // sells nothing.
  const stock = spotEquityForMint(token);
  let outsideCoin = false;
  let holding: Awaited<ReturnType<typeof readHolding>>;
  try {
    if (!stock) {
      const market = await marketOf(token, connection);
      if (market !== "outside") return refused(notOutside(market, "sell"));
      outsideCoin = true;
    }
    holding = await readHolding(connection, token, wallet.address);
  } catch (e) {
    console.warn("[intents/sell] could not look the coin up:", e);
    return refuse(
      503,
      "ROUTING_UNAVAILABLE",
      notNow({ side: "sell", symbol: stock?.symbol ?? null })
    );
  }
  const order: Ordered = { side: "sell", symbol: stock?.symbol ?? null, sameChain: true };
  const what = stock?.symbol ?? "this coin";
  if (!holding) return refused(notOutside("none", "sell"));
  if (holding.frozen) {
    return refuse(
      409,
      "FROZEN",
      `Whoever issued ${what} has frozen it in your wallet, so it can't be moved. Nothing was sold.`
    );
  }
  if (holding.sellable <= 0n) {
    return refuse(409, "NOTHING_TO_SELL", `You don't have any ${stock?.symbol ?? "of this coin"} to sell.`);
  }

  // A typed figure a hair over what is there sells what is there.
  const wanted =
    "raw" in asked.amount
      ? asked.amount.raw
      : (holding.sellable * BigInt(asked.amount.shareBps)) / 10_000n;
  const most = holding.sellable < MOST_RAW ? holding.sellable : MOST_RAW;
  const raw = wanted < most ? wanted : most;
  if (raw <= 0n) {
    return refuse(400, "AMOUNT_TOO_SMALL", "That amount rounds to nothing. Enter a larger amount.");
  }

  const dollar = assetFor("solana");
  const intent: TradeIntent = {
    userId: asked.userId,
    sell: { chain: "solana", token, decimals: holding.decimals, amountRaw: raw },
    buy: { chain: "solana", token: dollar.address, decimals: dollar.decimals },
    slippageBps: asked.slippageBps,
    recipient: wallet.address,
    sender: wallet.address,
    ...(outsideCoin ? { outsideCoin } : {}),
  };
  const { referrerId } = conversion ? { referrerId: null } : await invitationOf(asked.userId);
  const checkPrice = priceCheck({ chain: "solana", token, side: "sell" });
  const feeGoesTo = conversion ? null : whereTheFeeGoes(connection); // it never throws
  const report: { considered?: RouteDecision["considered"] } = {};
  const decision = await routeIntent(intent, report);
  if (!decision) {
    return refused(noRoute(report.considered ?? [], order));
  }

  // Sigma's fee for a coin it did not launch, the same both ways, out of what the
  // sale brings.
  const tier = resolveFeeTier({ isPlatformLaunch: false, chain: "solana" });
  const feeBps = conversion ? 0 : tier.totalBps;
  const proceeds = rawToMicroUsd(decision.best.estimatedOutRaw, dollar.decimals);
  const fee = (proceeds * BigInt(feeBps)) / BigInt(BPS_DENOMINATOR);
  if (!conversion && raw < holding.sellable && proceeds < LEAST_PROCEEDS) {
    return refuse(400, "BELOW_MINIMUM", `The smallest sale is $${TRADE_MIN_USD}, unless it is all you have. Nothing was sold.`);
  }
  if (proceeds - fee < ONE_CENT) {
    return refuse(400, "AMOUNT_TOO_SMALL", "That much of it is worth less than a cent. Nothing was sold.");
  }
  const price = await checkPrice({ usdMicro: proceeds, raw, decimals: holding.decimals });
  if (!price.ok) return refused(price.no);
  if (price.roomBps !== null) intent.slippageBps = Math.min(intent.slippageBps, price.roomBps);

  const feeTo = await feeGoesTo;
  let built: BuiltRoute;
  try {
    built = await providerFor(decision.best.provider).build(intent, decision.best, {
      fee: feeTo ? feeToCarry(feeTo, fee) : undefined,
    });
  } catch (e) {
    if (e instanceof InsufficientSellBalanceError) {
      return refuse(
        409,
        "HOLDING_CHANGED",
        `You have less of ${what} than a moment ago. Nothing was sold. Try again.`
      );
    }
    if (e instanceof RoutePreflightUnavailableError) {
      console.warn("[intents/sell] route preflight unavailable", e.message);
      return refuse(503, "ROUTING_UNAVAILABLE", notNow(order));
    }
    if (e instanceof UnsafeRouteError) {
      console.error("[intents/sell] provider route refused", decision.best.provider, e.message);
      return refused(notBuilt(e, order));
    }
    throw e;
  }

  const builtMessageHash = builtHashOf(built);
  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS);
  const solana = caip2For("solana");
  let id: string;
  try {
    const row = await prisma.crossChainIntent.create({
      data: {
        userId: asked.userId,
        provider: decision.best.provider,
        state: "SIGNING",
        sellCaip2: solana,
        sellToken: token,
        sellDecimals: holding.decimals,
        sellRaw: built.actualInRaw,
        // What it comes to before the fee.
        notionalMicroUsd: proceeds,
        feeMicroUsd: fee,
        buyCaip2: solana,
        buyToken: dollar.address,
        buyDecimals: dollar.decimals,
        buyMinRaw: built.minReceiveRaw,
        providerOrderId: built.providerOrderId,
        quote: {
          payload: built.payload,
          kind: built.kind,
          netMicroUsd: decision.best.netMicroUsd.toString(),
          feesMicroUsd: decision.best.feesMicroUsd.toString(),
          ...(feeTo ? feeNotes({ to: feeTo, feeMicroUsd: fee, outcome: built.fee, referrerId }) : {}),
          considered: decision.considered.map((c) => ({
            provider: c.provider,
            netMicroUsd: c.netMicroUsd?.toString() ?? null,
            rejected: c.rejected ?? null,
          })),
        },
        quoteExpiresAt: expiresAt,
        builtMessageHash,
        lastValidBlockHeight: built.lastValidBlockHeight,
        idempotencyKey: key,
      },
      select: { id: true },
    });
    id = row.id;
  } catch (e) {
    // Two taps at once: the first one's sale is the answer to both.
    const winner =
      (e as { code?: string } | null)?.code === "P2002" ? await alreadyQuoted(key) : null;
    if (!winner) throw e;
    return winner;
  }
  if (built.providerOrderId && (await closeIfShared({ id, userId: asked.userId, builtMessageHash }))) return STALE;

  const least = rawToMicroUsd(built.minReceiveRaw, dollar.decimals);
  return {
    status: 200,
    body: {
      intentId: id,
      chain: "solana",
      kind: built.kind,
      payload: built.payload,
      expiresAt: expiresAt.toISOString(),
      quote: {
        soldRaw: built.actualInRaw.toString(),
        sellDecimals: holding.decimals,
        notionalMicroUsd: proceeds.toString(),
        sigmaFeeMicroUsd: fee.toString(),
        sigmaFeeLabel: feeLabel(feeBps),
        /** What it is expected to put in the balance, and the least it can. */
        proceedsMicroUsd: (proceeds - fee).toString(),
        minProceedsMicroUsd: (least > fee ? least - fee : 0n).toString(),
        costBps: decision.best.costBps,
        provider: decision.best.provider,
      },
    },
  };
}

/**
 * The sale this key already has, handed back while it still waits for a
 * signature. Null when there is none.
 *
 * Nothing has to be reserved for it, unlike a purchase. But a purchase that ended
 * up under this key is never handed back as a sale.
 */
async function alreadyQuoted(key: string): Promise<SaleAnswer | null> {
  const row = await prisma.crossChainIntent.findUnique({ where: { idempotencyKey: key } });
  if (!row) return null;
  if (
    row.state !== "SIGNING" ||
    row.quoteExpiresAt.getTime() < Date.now() ||
    orderSide(row) !== "sell"
  ) {
    return STALE;
  }
  const quote = row.quote as { payload?: string; kind?: string } | null;
  return {
    status: 200,
    body: {
      intentId: row.id,
      chain: "solana",
      kind: quote?.kind ?? "solana-tx",
      payload: quote?.payload ?? "",
      expiresAt: row.quoteExpiresAt.toISOString(),
      replayed: true,
    },
  };
}
