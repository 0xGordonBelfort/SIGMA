import "server-only";

import { prisma } from "@/lib/prisma";
import { nativeToMicroUsd } from "@/lib/gas/usdQuote";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";

/**
 * Index Robinhood markets: price, market cap and 24h volume, in USD.
 *
 * ── WHY THIS EXISTS ──
 * TokenLaunch's price fields are written by scripts/sigma-indexer.ts, which
 * reads SOLANA. Nothing read chain 4663, so every Robinhood launch rendered
 * $0.00 and a $0 market cap forever — `serializeForCard`'s `?? 0` fallback is
 * fine for a row that is about to be indexed and permanently wrong for one that
 * never will be. A patch there would have hidden the gap; this closes it.
 *
 * ── PRICE COMES FROM STATE, VOLUME FROM LOGS ──
 * Spot price is exact and cheap: it is virtualQuote/virtualToken on the market
 * itself, the same ratio the curve prices every trade against. Volume needs the
 * Trade events, so it is a bounded getLogs window — bounded because the public
 * 4663 RPC will not serve an unbounded range, and a range that silently
 * truncates would under-report volume while looking like it worked.
 *
 * ── IT FAILS CLOSED ──
 * If the ETH/USD rate is unavailable, this writes NOTHING for that market — not
 * a zero, not a stale carry-forward with a fresh timestamp. A wrong price on a
 * trading surface is worse than an old one, and a zero is the worst of all
 * because it looks like a real quote.
 */

const MARKETS_ABI = [
  {
    type: "function",
    name: "markets",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "token", type: "address" },
      { name: "creator", type: "address" },
      { name: "virtualQuote", type: "uint256" },
      { name: "virtualToken", type: "uint256" },
      { name: "realQuoteReserves", type: "uint256" },
      { name: "realTokenReserves", type: "uint256" },
      { name: "lpReservedTokens", type: "uint256" },
      { name: "lpFeeReserve", type: "uint256" },
      { name: "protocolFeeReserve", type: "uint256" },
      { name: "lpReservedQuote", type: "uint256" },
      { name: "lastActivityAt", type: "uint64" },
      { name: "bigRed", type: "address" },
      { name: "graduated", type: "bool" },
      { name: "finalized", type: "bool" },
      { name: "migrated", type: "bool" },
    ],
  },
] as const;

const TRADE_EVENT = {
  type: "event",
  name: "Trade",
  inputs: [
    { name: "token", type: "address", indexed: true },
    { name: "trader", type: "address", indexed: true },
    { name: "isBuy", type: "bool", indexed: false },
    { name: "quoteAmount", type: "uint256", indexed: false },
    { name: "tokenAmount", type: "uint256", indexed: false },
    { name: "feePaid", type: "uint256", indexed: false },
    { name: "snipeTaxPaid", type: "uint256", indexed: false },
    { name: "virtualQuote", type: "uint256", indexed: false },
    { name: "virtualToken", type: "uint256", indexed: false },
    { name: "realQuoteReserves", type: "uint256", indexed: false },
  ],
} as const;

/** 1e18 — the launched token's decimals, fixed by SigmaLaunchToken. */
const ONE_TOKEN = 10n ** 18n;
/** Total supply, fixed by the curve. Market cap is price * this. */
const TOTAL_SUPPLY_WHOLE = 1_000_000_000n;
/**
 * Blocks of Trade history to scan for 24h volume.
 *
 * Robinhood Chain is an Arbitrum Orbit L2 with sub-second blocks, so 24 hours
 * is far more than any public endpoint will serve in one filtered call. This is
 * a DELIBERATE UNDER-COUNT with a stated bound rather than a silent truncation:
 * volume24hUsd is labelled from this window, and widening it means paging, not
 * raising the number.
 */
const VOLUME_BLOCK_WINDOW = 9_000n;

export type IndexResult = {
  scanned: number;
  updated: number;
  skipped: { mint: string; reason: string }[];
};

export async function indexRobinhoodMarkets(limit = 200): Promise<IndexResult> {
  const launchpad = launchpadAddress();
  const skipped: { mint: string; reason: string }[] = [];
  if (!launchpad) return { scanned: 0, updated: 0, skipped: [{ mint: "-", reason: "LAUNCHPAD_NOT_CONFIGURED" }] };

  const rows = await prisma.tokenLaunch.findMany({
    where: { chain: "robinhood", contractAddress: { not: null } },
    select: { id: true, mint: true, contractAddress: true, lastPriceUsd: true },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
  if (rows.length === 0) return { scanned: 0, updated: 0, skipped };

  const { createPublicClient, http, parseAbiItem } = await import("viem");
  const client = createPublicClient({ chain: robinhoodChain, transport: http() });

  const head = await client.getBlockNumber();
  const fromBlock = head > VOLUME_BLOCK_WINDOW ? head - VOLUME_BLOCK_WINDOW : 0n;

  let updated = 0;
  for (const row of rows) {
    const address = row.contractAddress as `0x${string}`;
    try {
      const m = await client.readContract({
        address: launchpad,
        abi: MARKETS_ABI,
        functionName: "markets",
        args: [address],
      });
      if (m[0].toLowerCase() !== address.toLowerCase()) {
        skipped.push({ mint: row.mint, reason: "NOT_A_SIGMA_MARKET" });
        continue;
      }
      const virtualQuote = m[2];
      const virtualToken = m[3];
      if (virtualToken === 0n) {
        skipped.push({ mint: row.mint, reason: "ZERO_VIRTUAL_TOKEN" });
        continue;
      }
      // Wei of quote per ONE whole token — the curve's own spot ratio.
      const priceWeiPerToken = (virtualQuote * ONE_TOKEN) / virtualToken;
      const priced = await nativeToMicroUsd("ROBINHOOD", priceWeiPerToken);
      if (!priced.ok) {
        // FAIL CLOSED. Leave the previous figure and its timestamp alone.
        skipped.push({ mint: row.mint, reason: "RATE_UNAVAILABLE" });
        continue;
      }
      const priceUsd = Number(priced.microUsd) / 1_000_000;
      const marketCapUsd = priceUsd * Number(TOTAL_SUPPLY_WHOLE);

      // 24h volume, from Trade logs in the bounded window.
      let volumeUsd = 0;
      try {
        const logs = await client.getLogs({
          address: launchpad,
          event: parseAbiItem(
            "event Trade(address indexed token, address indexed trader, bool isBuy, uint256 quoteAmount, uint256 tokenAmount, uint256 feePaid, uint256 snipeTaxPaid, uint256 virtualQuote, uint256 virtualToken, uint256 realQuoteReserves)"
          ),
          args: { token: address },
          fromBlock,
          toBlock: head,
        });
        let quoteWei = 0n;
        for (const l of logs) quoteWei += (l.args.quoteAmount ?? 0n) as bigint;
        if (quoteWei > 0n) {
          const v = await nativeToMicroUsd("ROBINHOOD", quoteWei);
          if (v.ok) volumeUsd = Number(v.microUsd) / 1_000_000;
        }
      } catch {
        // Volume is best-effort: a log-range refusal must not block the price
        // write, which is the figure a trader actually reads.
        volumeUsd = 0;
      }

      await prisma.tokenLaunch.update({
        where: { id: row.id },
        data: {
          lastPriceUsd: priceUsd.toFixed(12),
          marketCapUsd: marketCapUsd.toFixed(6),
          volume24hUsd: volumeUsd.toFixed(6),
          ...(m[12] ? { status: "GRADUATED" as const } : {}),
        },
      });
      updated += 1;
    } catch (e) {
      skipped.push({ mint: row.mint, reason: `READ_FAILED: ${(e as Error).message}` });
    }
  }
  return { scanned: rows.length, updated, skipped };
}
