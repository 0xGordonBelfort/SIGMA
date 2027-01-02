// Spot orders: what a Sigma launch on Robinhood trades at right now, read
// from the chain. This file only FETCHES, through the same readers a trade
// uses (src/lib/evm/evmTradeCore.ts: readMarket, readPoolState,
// poolSpotPriceX18). Every decision is a pure function in pricesDecide.ts,
// run branch by branch in pricesDecide.check.ts.
//
// ── WHAT IS READ, ALL OF IT AT ONE BLOCK ──
//   first           the latest block: its number and its time
//   per token       `markets(token)` on the launchpad: the curve's virtual
//                   reserves, and where the launch stands
//   per moved token the pool the curve itself recorded for it: both reserves,
//                   whether it is seeded, its token, its quote
//
// Every read after the first names that block. So a pool's two reserves are
// from one state (this chain makes a block every tenth of a second: read
// "latest" twice, a trade or a change of liquidity between the two would give
// a price the pool never had), a market that is moving to its pool cannot be
// read half before and half after, and every reading has a time that is
// certain: the block's own. A node more than a minute behind is not believed
// at all (chainReadingTime).
//
// Many reads travel in one request, through the chain's Multicall3 (on both
// Robinhood networks, checked 2026-12-24): a thousand tokens are about twenty
// requests, not thousands.
//
// ── THE PAUSE IS NOT READ, ON PURPOSE ──
// The curve's pause stops buys and leaves sells open, and the reserves are
// the price either way. A paused buy is refused by the engine when the owner
// slides, with its own sentence; it is not a reason to stop watching the
// stops of people who can still sell.
//
// ── WHO GOES SHORT WHEN THERE IS NO TIME FOR ALL ──
// Nobody in particular. A read has a time limit, and with a slow node and very
// many tokens some would be left over: each read starts at a different place
// in the list, so it is never the same ones.
//
// Nothing here throws. A call that fails or does not answer in time leaves
// its token "unreachable"; the ETH rate failing leaves every priced token
// "no-rate"; nothing falls back to an older figure.

import "server-only";
import { createPublicClient, http, type PublicClient, type Transport } from "viem";
import { poolSpotPriceX18, readMarket, readPoolState } from "@/lib/evm/evmTradeCore";
import { EVM_LAUNCHPAD_CHAIN_ID, launchpadAddress } from "@/lib/evm/launchpadConfig";
import { fetchEthUsd } from "@/lib/launchpad/solUsdOracle";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import type { PricedAsset } from "../ports";
import { assetKey, type PriceRead } from "../types";
import {
  chainReadingTime,
  createRateCheck,
  decideEvmLaunch,
  errorKind,
  evmGapBeforeReading,
  evmPoolOf,
  forEachLimited,
  priceRead,
  settleWithin,
  type EvmHere,
  type EvmLaunchFacts,
  type VenueSpot,
} from "./pricesDecide";

type Address = `0x${string}`;

const ADDRESS = /^0x[0-9a-f]{40}$/;

/** The contract that answers many reads in one request, at the same address
 *  on every chain it is on. */
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** How much call data one request may carry: about a hundred markets. */
const MULTICALL_BYTES = 4_096;
/** How many tokens are read at once: about one request's worth. */
const TOKENS_AT_ONCE = 100;
/** How long one request to the node may take, and how often it is tried
 *  again. The client's own defaults wait far longer than a look can. */
const REQUEST_TIMEOUT_MS = 4_000;
const REQUEST_RETRIES = 1;
/** How long one token's reads are waited for, all told. */
const TOKEN_WAIT_MS = 8_000;
/** How long the whole read may take. */
const READ_BUDGET_MS = 12_000;

// One client per process, made on first use, on the registry's node for the
// network in use: built as the other server readers of this chain build
// theirs (indexMarkets.ts, evmTradesFeed.ts), with a shorter wait.
//
// ⚠️ THE CLIENT AND THE TRADE CORE MUST COME FROM ONE COPY OF THE LIBRARY,
// which is why both are imported the same way at the top of this file and
// neither is loaded later by a different kind of import. readPoolState tells
// "this pool has no quote() at all" (the test network's pools: they are ETH
// pools from before the quote was a setting) from "the node failed" by the
// CLASS of the error the client throws. A client from a second copy of the
// library throws errors of that copy's classes, the test misses, and every
// moved token on the test network reads as unreachable.
let client: PublicClient | null = null;

// ⚠️ AND A FAILED REQUEST IS NEVER AN ANSWER. The library also gives that class
// to a node's plain "internal error", and what the trade core concludes from
// it ("an ETH pool") it remembers for good: one such error, and a paired
// pool's reserves would be read as ETH from then on. Every read here travels
// inside a batch, so a contract that refuses says so in a request that WAS
// answered; a request that was not is thrown as an error of no class at all.
const robinhoodNode: Transport = (setup) => {
  const node = http(undefined, { timeout: REQUEST_TIMEOUT_MS, retryCount: REQUEST_RETRIES })(setup);
  const request = async (...asked: Parameters<typeof node.request>) => {
    try {
      return await node.request(...asked);
    } catch {
      throw new Error("the Robinhood node did not answer the request");
    }
  };
  return { ...node, request: request as typeof node.request };
};

/** (The wallet reader, purse.ts, asks through it too.) */
export function robinhoodClient(): PublicClient {
  if (!client) {
    client = createPublicClient({
      chain: { ...robinhoodChain, contracts: { multicall3: { address: MULTICALL3 } } },
      // Reads made in the same moment, at the same block, go as one request.
      batch: { multicall: { batchSize: MULTICALL_BYTES } },
      transport: robinhoodNode,
    }) as PublicClient;
  }
  return client;
}

/** The same node, with every read taken at one named block. */
export function atBlock(node: PublicClient, blockNumber: bigint): PublicClient {
  const readContract = ((args: Parameters<PublicClient["readContract"]>[0]) =>
    node.readContract({ ...args, blockTag: undefined, blockNumber })) as PublicClient["readContract"];
  return { ...node, readContract };
}

/** The gap for a read that did not happen. A gap is the same thing before
 *  dollars and after, so it serves as either. */
const notRead = (detail: string): Extract<VenueSpot, { ok: false }> => ({ ok: false, gap: "unreachable", detail });

/** The market, and the pool it names when it names one. Throws what the
 *  node throws; the caller turns that into "unreachable". */
export async function readFacts(node: PublicClient, curve: Address, token: Address) {
  const market = await readMarket(node, curve, token);
  const poolAddress = market ? evmPoolOf(market) : null;
  if (!market || !poolAddress) return { token, market, pool: null } satisfies EvmLaunchFacts;
  const pool = await readPoolState(node, poolAddress as Address);
  // The trade core's own answer to "does this pool have a price": null when
  // it is unseeded or holds nothing.
  return { token, market, pool: { ...pool, spotX18: poolSpotPriceX18(pool) } } satisfies EvmLaunchFacts;
}

const WRAPPED_ETH = "0x4200000000000000000000000000000000000006";

/** What an ETH is worth in dollars: the app's oracle, held against the deepest
 *  dollar pool ETH trades in on Base (the feed the stocks' prices come from)
 *  when it has moved, or when this process has nothing to compare it with. The
 *  one rate of every dollar here (pricesSolana.ts `solRate`). */
export const ethRate = createRateCheck({
  now: () => Date.now(),
  coin: "ETH",
  oracle: fetchEthUsd,
  pool: async () => (await stockMarks("base", [WRAPPED_ETH])).get(stockMarkKey("base", WRAPPED_ETH))?.priceUsd ?? null,
});

/**
 * One read per Robinhood launch asked for, keyed by assetKey. Never throws.
 */
export async function readEvmLaunchPrices(assets: readonly PricedAsset[]): Promise<Map<string, PriceRead>> {
  const out = new Map<string, PriceRead>();
  // The shared curve every Robinhood launch is a market of, or null when
  // this deployment has none.
  const curve = launchpadAddress();
  const here: EvmHere = { chainId: EVM_LAUNCHPAD_CHAIN_ID, launchpad: curve };
  const wanted: { key: string; token: Address }[] = [];
  const asked = new Set<string>();

  for (const asset of assets) {
    const key = assetKey(asset);
    if (asked.has(key)) continue;
    asked.add(key);
    // Refused before anything is read: an order of the other Robinhood
    // network, and a deployment with no launchpad.
    const early = evmGapBeforeReading(asset, here);
    if (early) {
      out.set(key, { ok: false, ...early });
      continue;
    }
    const token = asset.address.toLowerCase();
    if (!ADDRESS.test(token)) {
      out.set(key, { ok: false, gap: "no-market" });
      continue;
    }
    wanted.push({ key, token: token as Address });
  }
  if (wanted.length === 0 || !curve) return out;

  const deadline = Date.now() + READ_BUDGET_MS;
  const left = () => deadline - Date.now();
  const noneRead = (detail: string) => {
    for (const w of wanted) out.set(w.key, notRead(detail));
    return out;
  };

  let node: PublicClient;
  try {
    node = robinhoodClient();
  } catch (e) {
    return noneRead(`the Robinhood client could not be made (${errorKind(e)})`);
  }

  // The one block everything is read at, and its time.
  const askedAt = Date.now();
  const block = await settleWithin(() => node.getBlock({ blockTag: "latest" }), Math.min(TOKEN_WAIT_MS, left()));
  if (!block.ok) {
    return noneRead(block.why === "late" ? "the Robinhood node did not answer in time" : `the Robinhood node could not be read (${block.kind})`);
  }
  const chainSeconds = Number(block.value.timestamp);
  const when = chainReadingTime(askedAt, chainSeconds);
  if (!when.ok) {
    for (const w of wanted) out.set(w.key, when);
    return out;
  }
  const then = atBlock(node, block.value.number);

  // Asked for alongside the chain, not after it.
  const rate = ethRate();
  const judged: { key: string; venue: VenueSpot }[] = [];
  const from = Math.floor(Math.random() * wanted.length);
  await forEachLimited([...wanted.slice(from), ...wanted.slice(0, from)], TOKENS_AT_ONCE, async (w) => {
    try {
      const got = await settleWithin(() => readFacts(then, curve, w.token), Math.min(TOKEN_WAIT_MS, left()));
      const venue = got.ok
        ? decideEvmLaunch(got.value, { wallSeconds: askedAt / 1000, chainSeconds })
        : notRead(got.why === "late" ? "the Robinhood node did not answer in time" : `the Robinhood node could not be read (${got.kind})`);
      judged.push({ key: w.key, venue });
    } catch (e) {
      judged.push({ key: w.key, venue: notRead(`the Robinhood read failed (${errorKind(e)})`) });
    }
  });

  const usd = await rate;
  for (const j of judged) out.set(j.key, priceRead(j.venue, usd, when.observedAt));
  return out;
}
