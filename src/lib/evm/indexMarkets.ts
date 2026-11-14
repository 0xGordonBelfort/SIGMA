import "server-only";

import { prisma } from "@/lib/prisma";
import { nativeSpotToMicroUsd } from "@/lib/gas/usdQuote";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { ROBINHOOD_ROWS_OF_THIS_NETWORK } from "@/lib/launchpad/evmNetwork";
import { confirmPoolProvenanceCached, isPoolProvenanceCached } from "@/lib/evm/poolEvents";

const provenanceCached = (curve: string, token: string, pool: string) =>
  isPoolProvenanceCached(robinhoodChain.id, curve, token, pool);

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

export const MARKETS_ABI = [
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
      { name: "createdAt", type: "uint64" },
      { name: "bigRed", type: "address" },
      { name: "graduated", type: "bool" },
      { name: "finalized", type: "bool" },
      { name: "migrated", type: "bool" },
      { name: "lastActivityAt", type: "uint64" },
      // Appended on chain so the PERMISSIONLESS migrate path is discoverable —
      // migrateStalled deploys its own pool and only emitted the address.
      { name: "pool", type: "address" },
    ],
  },
] as const;

/** The pool's own reserves — the only correct price source after graduation. */
const POOL_ABI = [
  { type: "function", name: "seeded", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "reserveQuote", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "reserveToken", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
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

/** Position of `pool` in the Market tuple the public getter returns.
 *  Derived from MARKETS_ABI so it cannot drift from the ABI beside it — a
 *  hand-typed index is exactly how a positional reader starts reading the
 *  wrong field. */
export const MARKET_POOL_INDEX = (() => {
  const outs = MARKETS_ABI[0].outputs as readonly { name: string }[];
  const i = outs.findIndex((o) => o.name === "pool");
  if (i < 0) throw new Error("MARKETS_ABI has no `pool` output — the Market tuple moved");
  return i;
})();

/** 1e18 — the launched token's decimals, fixed by SigmaLaunchToken. */
const ONE_TOKEN = 10n ** 18n;
/** Total supply, fixed by the curve. Market cap is price * this. */
const TOTAL_SUPPLY_WHOLE = 1_000_000_000n;
/**
 * Blocks per getLogs call. The public 4663 endpoint refuses wide filtered
 * ranges, so 24 hours is reached by PAGING rather than by one big call.
 *
 * The previous version made a single 9,000-block call — about 40 minutes on a
 * sub-second-block L2 — and wrote the result into a column called
 * volume24hUsd, rendered as "24h Vol". Naming the bound in a comment does not
 * make a 40-minute figure a 24-hour one; the fix is to cover the window, not to
 * describe the shortfall.
 */
const VOLUME_PAGE_BLOCKS = 9_000n;
/**
 * 24 hours of chain 4663 blocks.
 *
 * ⚠️ MEASURED, NOT ASSUMED — AND THE PREVIOUS VALUE WAS WRONG BY 10x.
 * This was 90,000, annotated "~24h at Robinhood's measured ~0.98s blocks". That
 * 0.98s figure is HyperEVM's, copied from evmRpc.ts. Queried directly against
 * https://rpc.mainnet.chain.robinhood.com (eth_chainId 0x1237) at head
 * 56,707,920:
 *
 *      1,000 blocks ->     0.028 h   (0.0990 s/block)
 *     90,000 blocks ->     2.521 h   (0.1009 s/block)
 *    864,000 blocks ->    24.208 h   (0.1009 s/block)
 *
 * So 90,000 blocks is TWO AND A HALF HOURS, and the column it fed is called
 * volume24hUsd and renders as "24h Vol" — the board's `trending` tab sorts on
 * it. The previous fix moved 9,000 -> 90,000 and wrote a comment asserting the
 * window was now covered, which is the same mistake in a larger constant: a
 * comment naming a bound does not create it.
 */
const VOLUME_TOTAL_BLOCKS = 860_000n;
/**
 * Hard cap on pages, so a slow endpoint cannot hang the cron.
 *
 * ⚠️ 12 x 9,000 = 108,000 blocks = ~3.0 h, which is NOT the 24 h above. That is
 * deliberate and it is why `covered` is false and no volume is written: 24 h
 * needs ~96 pages per market per run, and at ~200 markets that is ~19,000
 * sequential getLogs inside a 60-second cron. Paging harder is not the fix.
 *
 * The fix is to stop recomputing the window from scratch every run and persist
 * the trades instead — which is exactly what the Solana side already does
 * (aggregateSweep sums TokenTrade rows over a timestamp cutoff). Until that
 * exists for chain 4663 this reports NOTHING rather than a 3-hour number
 * labelled 24h, and says so in `skipped` on every market so the gap is visible
 * rather than silent.
 */
const MAX_VOLUME_PAGES = 12;

/**
 * Cap on UNCACHED pool-provenance scans per run. Each is a PoolCreated scan
 * from block 0 at the RPC's 10M-block span cap — 16 getLogs at testnet head
 * ~153M — so an unbounded loop over every migrated market could eat the cron's
 * 60 s budget. A deferred market is skipped (POOL_PROVENANCE_DEFERRED), keeps
 * its oldest `updatedAt`, and is therefore first in line next run. Confirmed
 * pools are cached in-process (a pool never moves once created). The durable
 * fix is the EvmIndexCursor table in prisma/sql/2026-11-13-evm-trade.sql (NOT
 * applied).
 */
const MAX_PROVENANCE_SCANS_PER_RUN = 10;

/** Control-flow only: leaves volumeUsd null without pretending a read failed. */
class SkipVolume extends Error {}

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
    // Rows of THIS network only — a testnet row on production (or the reverse)
    // has no code at its address here and must not be synced against the curve.
    where: { chain: "robinhood", AND: [ROBINHOOD_ROWS_OF_THIS_NETWORK], contractAddress: { not: null } },
    select: {
      id: true,
      mint: true,
      contractAddress: true,
      poolAddress: true,
      status: true,
      lastPriceUsd: true,
    },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
  if (rows.length === 0) return { scanned: 0, updated: 0, skipped };

  const { createPublicClient, http, parseAbiItem } = await import("viem");
  const client = createPublicClient({ chain: robinhoodChain, transport: http() });

  const head = await client.getBlockNumber();

  let updated = 0;
  let provenanceScans = 0;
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
      const graduated = m[12];
      // ⚠️ THE RAISE, IN WEI, INTO raisedLamports.
      // That column's real meaning is "the raise in the RAW NATIVE UNITS OF THE
      // LAUNCH'S OWN CHAIN" — its name predates the second chain. Nothing wrote
      // it for chain 4663, so every Robinhood market sat at the schema default
      // of 0 while six surfaces divided it by 1e9 and compared it to Solana's
      // 85 SOL: a progress bar that could never move, on a denominator from the
      // wrong chain. See src/lib/launchpad/bondingProgress.ts.
      //
      // realQuoteReserves is the graduation trigger itself (the curve compares
      // it to graduationQuote), so it is exactly the numerator the bar needs.
      const realQuoteReserves = m[4] as bigint;
      // ⚠️ PRICE FROM WHICHEVER VENUE IS LIVE.
      // graduate() never touches virtualQuote/virtualToken and buy/sell revert
      // afterwards, so those reserves FREEZE at the graduation price. Pricing a
      // graduated market off them reports the graduation-day figure forever
      // while the pool trades away from it — and rewrites it every cron run
      // with a fresh timestamp, so nothing looks stale.
      let quoteReserve: bigint;
      let tokenReserve: bigint;
      let patchPoolAddress: string | null = null;
      // ⚠️ THE CHAIN KNOWS THE POOL; THE ROW MIGHT NOT.
      // TokenLaunch.poolAddress has exactly one writer — scripts/evm/deploy-pool.ts,
      // the AUTHORITY flow. A market that took the permissionless
      // migrateStalled() fallback therefore had a real, seeded pool that no
      // off-chain reader could learn, and this branch fell through to
      // GRADUATED_POOL_UNKNOWN forever: unpriced, and stuck at LIVE because the
      // `continue` sits before the status write.
      //
      // SigmaBondingCurve now records the pool on the Market itself, for both
      // paths. Prefer the chain, fall back to the row, and HEAL the row when
      // the chain knows something it does not.
      const onChainPool = (m[MARKET_POOL_INDEX] as string | undefined) ?? undefined;
      const knownPool =
        onChainPool && /^0x[0-9a-fA-F]{40}$/.test(onChainPool) && !/^0x0{40}$/.test(onChainPool)
          ? onChainPool
          : row.poolAddress ?? null;
      if (graduated && knownPool) {
        const pool = knownPool as `0x${string}`;
        // ⚠️ CONFIRM THE POOL AGAINST THE FACTORY BEFORE PRICING OR WRITING IT.
        // markets().pool is the curve's word; the row is ours. Neither is
        // checked against the one log that proves the pool was deployed FOR
        // THIS TOKEN, BY THIS CURVE: PoolCreated(pool, token, launchpad) from
        // the factory the curve itself names in poolFactory() — read from the
        // chain, never a constant, so a redeployed factory cannot be confirmed
        // against a stale address. A disagreement is skipped WITH ITS REASON
        // and nothing is written: a wrong pool on the row would price the
        // market off someone else's reserves and route trades into it.
        if (m[14]) {
          if (provenanceScans >= MAX_PROVENANCE_SCANS_PER_RUN && !provenanceCached(launchpad, address, pool)) {
            skipped.push({ mint: row.mint, reason: "POOL_PROVENANCE_DEFERRED" });
            continue;
          }
          if (!provenanceCached(launchpad, address, pool)) provenanceScans += 1;
          const prov = await confirmPoolProvenanceCached(client, {
            chainId: robinhoodChain.id,
            curve: launchpad,
            token: address,
            pool,
            toBlock: head,
          });
          if (!prov.ok) {
            skipped.push({ mint: row.mint, reason: `POOL_PROVENANCE_${prov.reason}: ${prov.detail}` });
            continue;
          }
        }
        const [isSeeded, rq, rt] = await Promise.all([
          client.readContract({ address: pool, abi: POOL_ABI, functionName: "seeded" }),
          client.readContract({ address: pool, abi: POOL_ABI, functionName: "reserveQuote" }),
          client.readContract({ address: pool, abi: POOL_ABI, functionName: "reserveToken" }),
        ]);
        if (!isSeeded) {
          skipped.push({ mint: row.mint, reason: "POOL_NOT_SEEDED" });
          continue;
        }
        quoteReserve = rq;
        tokenReserve = rt;
        // Persist a pool the row did not have, so the next run needs no chain
        // read to find it and the treasury report can see the market at all.
        if (!row.poolAddress && onChainPool) {
          patchPoolAddress = onChainPool.toLowerCase();
        }
      } else if (graduated) {
        // Graduated with no pool this reader can find: writing the frozen curve
        // price would be a knowingly wrong number. Skip the PRICE and say why.
        //
        // ⚠️ BUT FLIP THE STATUS FIRST. The `continue` sat before the only
        // write, so such a row stayed at LIVE forever — and the treasury's pool
        // scan selects `status: "GRADUATED"`, so the market could not even be
        // COUNTED as unaccounted. The skip was a permanent dead end that hid
        // itself from the one report designed to notice it.
        //
        // Graduation is known from the chain read regardless of whether the
        // pool is, so the status is a fact we have. Stamping it also bumps
        // updatedAt, so the row stops re-consuming the scan budget every run.
        if (row.status !== "GRADUATED") {
          await prisma.tokenLaunch.update({
            where: { id: row.id },
            data: { status: "GRADUATED" },
          });
        }
        skipped.push({ mint: row.mint, reason: "GRADUATED_POOL_UNKNOWN" });
        continue;
      } else {
        quoteReserve = m[2];
        tokenReserve = m[3];
      }
      if (tokenReserve === 0n) {
        skipped.push({ mint: row.mint, reason: "ZERO_TOKEN_RESERVE" });
        continue;
      }

      // ⚠️ PRICE A MILLION TOKENS, THEN DIVIDE.
      // nativeToMicroUsd returns integer micro-USD, so pricing ONE token floors
      // anything under $0.000001 to zero and quantises everything else to
      // whole micro-dollars — which quantised market cap to $1,000 steps on a
      // 1e9 supply. Scaling the input by 1e6 first buys six more decimals,
      // which is exactly what the Decimal(20,12) column can hold.
      const priceWeiPerMillion = (quoteReserve * ONE_TOKEN * 1_000_000n) / tokenReserve;
      const priced = await nativeSpotToMicroUsd("ROBINHOOD", priceWeiPerMillion);
      if (!priced.ok) {
        // FAIL CLOSED. Leave the previous figure and its timestamp alone.
        skipped.push({ mint: row.mint, reason: "RATE_UNAVAILABLE" });
        continue;
      }
      const priceUsd = Number(priced.microUsd) / 1_000_000 / 1_000_000;

      // CIRCULATING, not total. Every other writer of marketCapUsd uses
      // circulating supply (aggregateSweep uses launch.circulatingRaw), so
      // using total here would make Robinhood tokens look ~26% larger than a
      // Solana token at the same price and sort above them on the board.
      //
      // ⚠️ AND IT MUST NOT JUMP AT GRADUATION. This read
      // `m[5] + (m[14] ? 0n : m[6])` — dropping the LP allocation back into
      // circulation the moment `migrated` flipped. migrate() seeds the pool at
      // the SAME price the curve ended on, by construction, so lastPriceUsd
      // does not move; but circulating went 793.1M -> 1,000M and marketCapUsd
      // jumped +26.09% on the next cron tick with zero trades. The /dex board
      // sorts on that column.
      //
      // Those tokens never became circulating. They moved from the curve's
      // reserve into the pool's, where they are the launch's own locked
      // liquidity — LP burned, locked permanently, per the seed rule. So the
      // right figure post-graduation is the POOL'S token balance, which is
      // already read above for pricing: it equals lpReservedTokens at the
      // instant of seeding (hence no discontinuity) and then tracks reality as
      // the pool trades, which a frozen constant would not.
      //
      // ⚠️ BUT THE POOL'S BALANCE IS NOT A SUPPLY FACT — ANYONE CAN MOVE IT.
      // SigmaPool.addLiquidity and removeLiquidity are permissionless, so a
      // third party adding tokens raises `tokenReserve`, cuts circulating, and
      // cuts the reported market cap; removing does the reverse. The board
      // sorts on that column, so an outsider could move a token up or down the
      // /dex ranking with a liquidity round-trip that costs them a swap fee.
      //
      // CLAMP to the allocation that was actually locked. Below
      // lpReservedTokens the pool has genuinely sold some into circulation, and
      // that IS a supply fact; above it, the excess is someone else's
      // liquidity, not the launch's. `m[6]` is lpReservedTokens, fixed at
      // creation and never rewritten.
      const lpAllocation = m[6];
      const poolLocked = tokenReserve < lpAllocation ? tokenReserve : lpAllocation;
      const notCirculating = graduated && knownPool ? poolLocked : m[5] + m[6];
      const circulatingWhole =
        Number((TOTAL_SUPPLY_WHOLE * ONE_TOKEN - notCirculating) / ONE_TOKEN);
      const marketCapUsd = priceUsd * Math.max(0, circulatingWhole);

      // ── 24h volume, PAGED to actually cover 24 hours ──
      // `null` means "could not measure", which is NOT the same as zero and
      // must never be written over a previous figure — a refused getLogs would
      // otherwise wipe a real number to $0.00 on every cron run.
      let volumeUsd: number | null = null;
      // ⚠️ DO NOT PAGE WHAT CANNOT BE COVERED.
      // MAX_VOLUME_PAGES * VOLUME_PAGE_BLOCKS is ~3.0 h against a 24 h window,
      // so `covered` can never become true and every one of those getLogs calls
      // is work whose result is thrown away. That is not merely wasteful: each
      // market costs ~13 sequential round-trips with the paging in, and at 200
      // markets that is ~2,600 calls against a 60-second maxDuration, so the
      // function is killed part-way through and the cron reports failure while
      // most rows never get priced at all. Twelve of those thirteen calls exist
      // to compute a number this code then refuses to write.
      //
      // Checked as an expression rather than assumed, so restoring coverage —
      // by the trade index, or by a bigger page budget — turns the paging back
      // on with no other edit.
      const volumeWindowReachable =
        BigInt(MAX_VOLUME_PAGES) * VOLUME_PAGE_BLOCKS >= VOLUME_TOTAL_BLOCKS;
      if (!volumeWindowReachable) {
        skipped.push({ mint: row.mint, reason: "VOLUME_NEEDS_TRADE_INDEX" });
      }
      try {
        if (!volumeWindowReachable) throw new SkipVolume();
        const evt = parseAbiItem(
          "event Trade(address indexed token, address indexed trader, bool isBuy, uint256 quoteAmount, uint256 tokenAmount, uint256 feePaid, uint256 snipeTaxPaid, uint256 virtualQuote, uint256 virtualToken, uint256 realQuoteReserves)"
        );
        const oldest = head > VOLUME_TOTAL_BLOCKS ? head - VOLUME_TOTAL_BLOCKS : 0n;
        let to = head;
        let quoteWei = 0n;
        let pages = 0;
        let covered = false;
        while (pages < MAX_VOLUME_PAGES) {
          const from = to > oldest + VOLUME_PAGE_BLOCKS ? to - VOLUME_PAGE_BLOCKS : oldest;
          const logs = await client.getLogs({
            address: launchpad,
            event: evt,
            args: { token: address },
            fromBlock: from,
            toBlock: to,
          });
          for (const l of logs) quoteWei += (l.args.quoteAmount ?? 0n) as bigint;
          pages += 1;
          if (from <= oldest) {
            covered = true;
            break;
          }
          // ⚠️ EXCLUSIVE HANDOFF. eth_getLogs ranges are inclusive at BOTH ends,
          // and this used to hand off with `cursor = from` — so block `from` was
          // the toBlock of the next page as well as the fromBlock of this one,
          // and every trade in it was counted twice. Nine boundary blocks per
          // market per run, each one silently doubling whatever filled there.
          to = from - 1n;
        }
        if (!covered) {
          // Named so an operator reading `skipped` sees a known, scoped gap
          // rather than an intermittent failure to chase.
          skipped.push({ mint: row.mint, reason: "VOLUME_NEEDS_TRADE_INDEX" });
        } else if (quoteWei === 0n) {
          volumeUsd = 0; // genuinely no trades in the window — a real zero
        } else {
          const v = await nativeSpotToMicroUsd("ROBINHOOD", quoteWei);
          if (v.ok) volumeUsd = Number(v.microUsd) / 1_000_000;
        }
      } catch {
        // Leave volumeUsd null: best-effort must not mean "overwrite with 0".
        volumeUsd = null;
      }

      await prisma.tokenLaunch.update({
        where: { id: row.id },
        data: {
          lastPriceUsd: priceUsd.toFixed(12),
          marketCapUsd: marketCapUsd.toFixed(6),
          // Omitted entirely when unmeasured, so the previous figure stands.
          ...(volumeUsd === null ? {} : { volume24hUsd: volumeUsd.toFixed(6) }),
          ...(graduated ? { status: "GRADUATED" as const } : {}),
          ...(patchPoolAddress ? { poolAddress: patchPoolAddress } : {}),
          // ⚠️ NOT ONCE GRADUATED. SigmaBondingCurve.graduate() sets
          // `m.realQuoteReserves = 0` after moving the raise into
          // lpReservedQuote, so the first cron tick after graduation wrote a 0
          // over the real 4.2 ETH raise — permanently, and publicly:
          // /api/launchpad/metadata serves raisedLamports on an allowlist. The
          // on-chain copy does not survive either (_migrateInto zeroes
          // lpReservedQuote too), so the only remaining record is the
          // Graduated event, which nothing here indexes.
          //
          // The Solana twin writes this unconditionally and is SAFE doing so
          // for a reason that does not port: aggregateSweep's own comment says
          // "neither graduate() nor migrate() decrements it, so a graduated
          // launch keeps its ~85 SOL". The write was ported; the precondition
          // was not. A graduated market's raise is final — the last figure
          // stands, which is the same posture volume24hUsd above already takes.
          ...(graduated ? {} : { raisedLamports: realQuoteReserves }),
        },
      });
      updated += 1;
    } catch (e) {
      skipped.push({ mint: row.mint, reason: `READ_FAILED: ${(e as Error).message}` });
    }
  }
  return { scanned: rows.length, updated, skipped };
}
