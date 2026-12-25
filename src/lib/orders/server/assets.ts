// Spot orders: what an asset IS, from the server's own records, and which
// networks this deployment's orders belong to.
//
// An order names its asset by chain and address, never by ticker (two tokens
// can share one). Before anything is kept, the server answers for itself
// what that address is: a registry stock, a Sigma launch, or neither. The
// name kept on the order is the one read here, never one a request sent.
//
// This file does the two lookups. What they add up to, and how an address is
// put in its stored form, are pure functions in pricesDecide.ts
// (normalizeAsset, resolveFromRecords), run in pricesDecide.check.ts.

import "server-only";
import { EVM_LAUNCHPAD_CHAIN_ID } from "@/lib/evm/launchpadConfig";
import { ACTIVE_EVM_CHAIN_ID } from "@/lib/launchpad/evmNetwork";
import { prisma } from "@/lib/prisma";
import { isPairMarket } from "@/lib/solana/launchSplit";
import { SOLANA_NETWORK } from "@/lib/solanaConfig";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { MONEY_CHAINS } from "@/lib/wallets/chains";
import type { AssetResolver, NetworkScope } from "../ports";
import { normalizeAsset, resolveFromRecords } from "./pricesDecide";

/**
 * The networks this deployment's orders belong to: the Solana cluster and the
 * Robinhood network its registry points at.
 *
 * ── THE ROBINHOOD NETWORK IS ALWAYS NAMED, LAUNCHPAD OR NO LAUNCHPAD ──
 * The chain registry always points `robinhood` at one of the two networks
 * (the main one unless the test one is asked for), and that id is what the
 * record route stamps on every Robinhood launch. It is known whether or not
 * the launchpad contract has an address on this deployment, so it is what
 * the scope says. Answering "none" when the address is missing was the other
 * choice, and it would do two wrong things the day that setting went missing
 * from a deployment that had orders:
 *
 *   - Every Robinhood order would drop out of its owner's list here. An
 *     order that exists and cannot be seen cannot be found to be cancelled.
 *   - The watcher's lease is named by the scope (sweepLoop.ts), so two
 *     deployments on the same networks would stop sharing one lease.
 *
 * Named, the orders stay listed. With no launchpad the price reader answers
 * "unreachable" for each of them before any call is made (pricesEvm.ts), so
 * nothing is judged, and a screen shows them as not being watched, which is
 * what they are.
 */
export function networkScope(): NetworkScope {
  return { evmChainId: EVM_LAUNCHPAD_CHAIN_ID, cluster: SOLANA_NETWORK };
}

export function createAssetResolver(): AssetResolver {
  return {
    normalize: normalizeAsset,

    async resolve(asset, userId) {
      const stored = normalizeAsset(asset);
      // The service normalises first, so this is only ever a caller that
      // did not: what is not a chain and an address is nothing Sigma trades.
      if (!stored) return { kind: "outside", chain: String(asset?.chain ?? ""), address: String(asset?.address ?? "") };

      // The registry first, and the table only when the registry has no
      // answer: a stock is never a launch (resolveFromRecords says why).
      const stock = stockTokenFor(stored.chain, stored.address);
      if (stock) {
        // Bought only on a chain this deployment moves money on: the buying
        // route's own first question (api/intents/quote).
        const mayBuy = MONEY_CHAINS.includes(stock.chain);
        return resolveFromRecords(stored, { chain: stock.chain, symbol: stock.symbol, mayBuy }, null, here());
      }

      // A launch's row is keyed by its mint on every chain: the base58 mint
      // on Solana, the contract address in lower case on Robinhood (the
      // record route writes it so), which is the stored form of both. One
      // row by its unique key; its chain and its network are checked after.
      //
      // ⚠️ A DATABASE THAT CANNOT BE READ THROWS FROM HERE, ON PURPOSE.
      // "Could not ask" is not "this is an outside token": the route answers
      // that the service is unavailable, and nothing is refused by a name
      // that is not true.
      const row = await prisma.tokenLaunch.findUnique({
        where: { mint: stored.address },
        select: { chain: true, evmChainId: true, ticker: true, status: true, quoteAssetKey: true, whitelistBondingCurve: true },
      });
      // A curve that sells to a list of buyers (Solana only, and only while
      // it is on the curve): is this account on it?
      const listed = !row?.whitelistBondingCurve || row.status === "GRADUATED" || (await onBuyersList(stored.address, userId));
      return resolveFromRecords(
        stored,
        null,
        row
          ? {
              chain: row.chain,
              evmChainId: row.evmChainId,
              ticker: row.ticker,
              status: row.status,
              // The row's pair key, by the registry's own rule: the chain's
              // coin is not a pair, and a key the registry does not know is
              // treated as one. The chain is asked again at every price read
              // (a paired market has no price), so a row with no key that is
              // paired all the same is still refused, one step later.
              paired: isPairMarket(row.quoteAssetKey),
              listed,
            }
          : null,
        here()
      );
    },
  };
}

/**
 * Is this account on a launch's list of buyers? The rule the trade ticket's
 * own check uses (api/launchpad/whitelist/check): an entry names the account,
 * or, where it was written before the account existed, its handle.
 */
async function onBuyersList(mint: string, userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
  if (!user) return false;
  const entry = await prisma.launchWhitelistEntry.findFirst({
    where: { mint, OR: [{ userId }, { userId: null, username: user.username.toLowerCase() }] },
    select: { id: true },
  });
  return entry !== null;
}

function here() {
  return { evmChainId: ACTIVE_EVM_CHAIN_ID, cluster: SOLANA_NETWORK };
}
