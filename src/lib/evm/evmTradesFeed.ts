import "server-only";

import { prisma } from "@/lib/prisma";
import { nativeSpotToMicroUsd } from "@/lib/gas/usdQuote";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { ROBINHOOD_ROWS_OF_THIS_NETWORK } from "@/lib/launchpad/evmNetwork";
import { MARKETS_ABI, MARKET_POOL_INDEX } from "@/lib/evm/indexMarkets";
import { readPoolQuoteAsset } from "@/lib/evm/evmTradeCore";
import {
  RECENT_MAX_BLOCKS,
  confirmPoolProvenanceCached,
  quoteAmountOf,
  readRecentTrades,
  tokenAmountOf,
  type Address,
  type VenueTrade,
} from "@/lib/evm/poolEvents";

/**
 * The Robinhood trade tape for /api/launchpad/[mint]/trades — a BOUNDED LIVE
 * SCAN, not an index.
 *
 * ── WHAT IT SERVES ──
 *   • a migrated market: its SigmaPool's Swap events, from the pool whose
 *     provenance is confirmed against PoolCreated (curve.poolFactory(), token
 *     topic, launchpad topic) — plus the curve's Trade events for the same
 *     window up to the pool's creation block, so a window that straddles
 *     migration shows both legs;
 *   • a live (or graduated-not-migrated) market: the curve's Trade events.
 *
 * ── WHAT IT DOES NOT ──
 *   • STATS. The Stats card's windows reach 24h / 7d / all; a live scan is
 *     capped at RECENT_MAX_BLOCKS (~6 h of 0.1 s blocks). A 6-hour count under
 *     a "24h" label is the exact lie indexMarkets refuses for volume, so
 *     `stats` stays null and `statsUnsupported` names why. The fix is the
 *     persisted EvmTrade table (prisma/sql/2026-11-13-evm-trade.sql, NOT
 *     applied).
 *   • ERC-20-QUOTE POOLS. Their amounts are in the quote token's own units and
 *     no USD path for that token exists here; refused by name, not mislabeled
 *     as ETH.
 *   • SIGMA IDENTITIES. User has no EVM wallet column (embeddedWalletAddress
 *     and walletAddress are Solana), so handle/avatar are null — the wallet is
 *     shown, nobody is invented.
 *
 * ── USD ──
 * One ETH/USD read per request (nativeSpotToMicroUsd, the size-independent
 * spot path) applied to each row's ETH amount. It is the rate AT READ TIME,
 * not at fill time, and the field is named `usdAtReadTime` to say so; `usd`
 * carries the same value for the existing client. Rate unavailable → every USD
 * field null, rendered "—". Nothing is estimated.
 */

export type EvmTapeUnsupported = { unsupported: string; detail?: string };

const ONE_ETH = 10n ** 18n;
const TOKEN_DECIMALS = 18; // independent — SigmaLaunchToken, the Robinhood ERC-20, fixed

/** Lookback in blocks for each Stats-card window, ~10 blocks/s, capped. */
function lookbackBlocks(window: string): { blocks: bigint; capped: boolean } {
  const SECONDS: Record<string, number> = {
    "5m": 300,
    "1h": 3_600,
    "6h": 21_600,
    "24h": 86_400,
    "7d": 604_800,
    "30d": 2_592_000,
    all: 3_153_600_000,
  };
  const s = SECONDS[window] ?? SECONDS["1h"]!;
  const want = BigInt(s) * 10n;
  return want > RECENT_MAX_BLOCKS ? { blocks: RECENT_MAX_BLOCKS, capped: true } : { blocks: want, capped: false };
}

/** wei × microUsdPerEth → micro-USD, integer, no float until display. */
const weiToUsd = (wei: bigint, microUsdPerEth: bigint | null) =>
  microUsdPerEth == null ? null : Number((wei * microUsdPerEth) / ONE_ETH) / 1_000_000;

export async function readEvmTradeTape(
  mintParam: string,
  opts: { limit: number; window: string },
): Promise<Record<string, unknown> | EvmTapeUnsupported> {
  const curve = launchpadAddress();
  if (!curve) return { unsupported: "EVM_TRADES_NOT_INDEXED", detail: "LAUNCHPAD_NOT_CONFIGURED" };
  const token = mintParam.toLowerCase() as Address;

  const row = await prisma.tokenLaunch.findFirst({
    where: { mint: token, ...ROBINHOOD_ROWS_OF_THIS_NETWORK },
    select: { creatorAddress: true },
  });
  if (!row) return { unsupported: "EVM_TRADES_NOT_INDEXED", detail: "NOT_A_LAUNCH_OF_THIS_NETWORK" };

  const { createPublicClient, http } = await import("viem");
  const client = createPublicClient({ chain: robinhoodChain, transport: http() });

  const m = await client.readContract({ address: curve, abi: MARKETS_ABI, functionName: "markets", args: [token] });
  if (m[0].toLowerCase() !== token) return { unsupported: "EVM_TRADES_NOT_INDEXED", detail: "NOT_A_SIGMA_MARKET" };
  const graduated = m[12];
  const migrated = m[14];
  const onChainPool = String(m[MARKET_POOL_INDEX] ?? "").toLowerCase();
  const hasPool = /^0x[0-9a-f]{40}$/.test(onChainPool) && !/^0x0{40}$/.test(onChainPool);

  const head = await client.getBlockNumber();
  const { blocks, capped } = lookbackBlocks(opts.window);
  const chainId = robinhoodChain.id;

  let venue: "pool" | "curve";
  let poolCreatedBlock: bigint | null = null;
  let trades: VenueTrade[] = [];
  let fromBlock: bigint;
  let truncated = false;

  if (migrated && hasPool) {
    const pool = onChainPool as Address;
    const prov = await confirmPoolProvenanceCached(client, { chainId, curve, token, pool, toBlock: head });
    if (!prov.ok) return { unsupported: "EVM_POOL_UNCONFIRMED", detail: `${prov.reason}: ${prov.detail}` };
    // readPoolQuoteAsset, not a bare quote() read: the testnet factory's
    // SigmaPool build predates quote(), so the call REVERTS on every testnet
    // pool. A revert there means native ETH (that build has no other quote);
    // a network failure still throws.
    const quote = String(await readPoolQuoteAsset(client, pool)).toLowerCase();
    if (!/^0x0{40}$/.test(quote)) {
      return {
        unsupported: "EVM_ERC20_QUOTE_POOL_NOT_SUPPORTED",
        detail: `pool ${pool} is quoted in ERC-20 ${quote}; its amounts are not ETH and are not priced here`,
      };
    }
    venue = "pool";
    poolCreatedBlock = prov.record.block;
    const swaps = await readRecentTrades(client, {
      chainId,
      venue: { kind: "pool", pool },
      blocks,
      floorBlock: poolCreatedBlock,
      limit: opts.limit,
      head,
    });
    // The curve leg only where the window reaches back before the pool existed.
    // Both legs share ONE window: [windowFrom, head]. The curve leg is floored
    // at windowFrom, not handed `blocks` again — counted back from the pool's
    // creation block that would reach `head - poolCreatedBlock` blocks past
    // the window (a "1h" tape on a 10-minute-old pool showing 70 minutes of
    // curve trades) and, on a capped window, scan up to 2 × RECENT_MAX_BLOCKS.
    const windowFrom = head >= blocks - 1n ? head - (blocks - 1n) : 0n;
    // Read the curve leg even when the pool leg alone filled `limit` (one row
    // is enough): otherwise curve trades in the window would be dropped with
    // nothing to say so.
    const curveLeg =
      windowFrom <= poolCreatedBlock
        ? await readRecentTrades(client, {
            chainId,
            venue: { kind: "curve", curve, token },
            blocks: poolCreatedBlock - windowFrom + 1n,
            floorBlock: windowFrom,
            ceilBlock: poolCreatedBlock,
            limit: Math.max(1, opts.limit - swaps.trades.length),
            head,
          })
        : null;
    const joined = [...swaps.trades, ...(curveLeg?.trades ?? [])];
    trades = joined.slice(0, opts.limit);
    fromBlock = curveLeg ? curveLeg.fromBlock : swaps.fromBlock;
    // Either leg cut by its own limit, OR the join cut by ours: any row in the
    // window that is not on the tape makes it a truncated tape.
    truncated = swaps.truncated || (curveLeg?.truncated ?? false) || joined.length > opts.limit;
  } else if (migrated) {
    // Migrated with no pool on the Market: the curve reports something it
    // cannot (both migrate paths write m.pool). Say so; do not guess one.
    return { unsupported: "EVM_TRADES_NOT_INDEXED", detail: "MIGRATED_POOL_UNKNOWN" };
  } else {
    venue = "curve";
    const scan = await readRecentTrades(client, {
      chainId,
      venue: { kind: "curve", curve, token },
      blocks,
      limit: opts.limit,
      head,
    });
    trades = scan.trades;
    fromBlock = scan.fromBlock;
    truncated = scan.truncated;
  }

  // One spot rate for the whole response. 1 ETH in → micro-USD per ETH.
  const rate = await nativeSpotToMicroUsd("ROBINHOOD", ONE_ETH).catch(() => null);
  const microUsdPerEth = rate && rate.ok && rate.microUsd > 0n ? rate.microUsd : null;
  const ethUsdAtReadTime = microUsdPerEth == null ? null : Number(microUsdPerEth) / 1_000_000;

  const dev = row.creatorAddress?.toLowerCase() ?? null;
  // A row with no block time is omitted (and counted), not stamped "now" or
  // epoch — the client renders `at` as "Ns ago".
  const timed = trades.filter((t) => t.timestamp != null);
  const untimedOmitted = trades.length - timed.length;

  const shaped = timed.map((t) => {
    const quoteWei = quoteAmountOf(t);
    const tokenRaw = tokenAmountOf(t);
    const eth = Number(quoteWei) / 1e18;
    const tokens = Number(tokenRaw) / 10 ** TOKEN_DECIMALS;
    // Executed rate INCLUDING the fee (quote charged / tokens received on a
    // buy; quote received / tokens given on a sell) — the realized price, as
    // the Solana route derives it for AMM rows.
    const priceEth = tokens > 0 ? eth / tokens : null;
    const usd = weiToUsd(quoteWei, microUsdPerEth);
    return {
      id: `${t.tx}:${t.logIndex}`,
      // The client's venue vocabulary is curve | amm; `venueKind` is exact.
      venue: t.venue === "pool" ? ("amm" as const) : ("curve" as const),
      venueKind: t.venue,
      venueAddress: t.venueAddress,
      side: t.side,
      wallet: t.trader,
      handle: null,
      displayName: null,
      avatarUrl: null,
      isDev: dev != null && t.trader === dev,
      nativeSymbol: "ETH" as const,
      /** Raw wei and raw token units, as strings (exact). */
      quoteWei: quoteWei.toString(),
      tokensRaw: tokenRaw.toString(),
      feeWei: t.fee.toString(),
      // ⚠️ NO `sol` FIELD. The Solana rows carry one, and at least one reader
      // (DockSemiExpanded's dev-fills overlay) prints it as SOL. An ETH amount
      // in that slot would render as "0.004 SOL". `eth` + nativeSymbol instead;
      // a reader that wants the native amount must branch on nativeSymbol.
      eth,
      usdAtReadTime: usd,
      usd,
      tokens,
      priceEth,
      priceUsdAtReadTime: priceEth != null && ethUsdAtReadTime != null ? priceEth * ethUsdAtReadTime : null,
      priceUsd: priceEth != null && ethUsdAtReadTime != null ? priceEth * ethUsdAtReadTime : null,
      txHash: t.tx,
      block: t.block.toString(),
      at: new Date(t.timestamp! * 1000).toISOString(),
    };
  });

  return {
    mint: token,
    chainId,
    venue,
    graduated,
    migrated,
    pool: hasPool ? onChainPool : null,
    poolCreatedBlock: poolCreatedBlock?.toString() ?? null,
    solUsd: null,
    ethUsdAtReadTime,
    usdBasis: "ETH_USD_SPOT_AT_READ_TIME",
    trades: shaped,
    stats: null,
    statsUnsupported: "EVM_STATS_NOT_INDEXED",
    coverage: {
      kind: "LIVE_SCAN",
      fromBlock: fromBlock.toString(),
      toBlock: head.toString(),
      blocks: (head - fromBlock + 1n).toString(),
      windowCapped: capped,
      truncated,
      untimedOmitted,
    },
  };
}
