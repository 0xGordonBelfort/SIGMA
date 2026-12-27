// The Demo switch's own pools: its sample launches that have left their curve, the
// ones the DEX page lists as Graduated, some of them on Robinhood and the rest on
// Solana.
//
// Founder, 2026-12-26: "we only offer standard liquidity apr and it's through our
// own sigma dex. And it is only with tokens that launch with sigma." So a pool is
// one launch and its network's own coin, at the one fee and the one APR fees.ts
// works out.

import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { getSigmaPools, getSigmaPositions } from "@/components/launchpad/liquidityMock";
import { terminalColumns } from "@/components/launchpad/terminalData";
import type { ChartPoint } from "@/components/token/phone/phoneTokenMath";
import { FEE_TIERS, resolveDexTier } from "@/lib/launchpad/fees";
import { inDollars, units } from "./poolMath";
import { HOMES, type Pool, type PoolCoin, type PoolHome } from "./types";

export const SAMPLE_CASH_USD = 1_040;
/** What SOL and ETH cost where no price can be read. */
const PRICE: Record<PoolHome, number> = { robinhood: 3_100, solana: 152 };
/** The fixtures name no network. */
const ON_ROBINHOOD = new Set(["GIGA", "AI16Z", "PNUT", "SPX", "CHILLGUY", "RETARDIO", "BOME"]);
const HELD: Record<string, number> = { GOAT: 640.25, WIF: 1_204, BONK: 218.9, PNUT: 412.6 };

/** A sample's art is its emoji's picture (launchpad/TokenGraphic has the rule: a
 *  sample's `imageUrl` is its creator's face, never the coin). */
const emojiArt = (emoji: string) =>
  `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/${[...emoji]
    .map((c) => (c.codePointAt(0) ?? 0).toString(16))
    .filter((point) => point !== "fe0f")
    .join("-")}.svg`;

export function samplePools(prices: Readonly<Record<PoolHome, number | null>>): Pool[] {
  const launches = new Map<string, FakeSigmaLaunch>(terminalColumns("dex").graduated.map((one) => [one.launch.mint, one.launch]));
  const mine = new Map(getSigmaPositions(true).map((one) => [one.pool.mint, one.myValueUsd]));
  return getSigmaPools(true).flatMap((pool) => {
    const launch = launches.get(pool.mint);
    if (!launch) return [];
    const home: PoolHome = ON_ROBINHOOD.has(pool.ticker) ? "robinhood" : "solana";
    const { decimals, coinDecimals } = HOMES[home];
    const nativeUsd = prices[home] ?? PRICE[home];
    const shares = units(pool.tvlUsd, 9);
    const feeBps = (home === "robinhood" ? FEE_TIERS.dex_evm : resolveDexTier(launch.marketCapUsd)).totalBps;
    const coin: PoolCoin = {
      key: pool.mint,
      home,
      sample: true,
      pooled: true,
      ticker: pool.ticker,
      name: pool.name,
      imageUrl: launch.logoUrl ?? emojiArt(launch.emoji),
      priceUsd: launch.priceUsd,
      capUsd: launch.marketCapUsd,
      feeBps,
      held: units((HELD[pool.ticker] ?? 0) / launch.priceUsd, coinDecimals),
      heldUsd: null,
      launch: { ...launch, chain: home },
    };
    const sides = {
      native: units(pool.tvlUsd / 2 / nativeUsd, decimals),
      coin: units(pool.tvlUsd / 2 / launch.priceUsd, coinDecimals),
      shares,
      feeBps,
    };
    const part = (mine.get(pool.mint) ?? 0) / pool.tvlUsd;
    return [
      inDollars(
        { coin, id: pool.id, address: null, sides, mine: units(pool.tvlUsd * part, 9), volumeUsd: pool.volume24hUsd, bornAt: Date.parse(launch.launchedAt) },
        nativeUsd
      ),
    ];
  });
}

/** An hour of a coin's price, ending where it stands. */
export function sampleHour(coin: PoolCoin, now: number): ChartPoint[] {
  const count = 60;
  const price = coin.priceUsd ?? 0;
  let seed = [...coin.key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rand = () => {
    seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
    return seed / 0xffffffff;
  };
  const walk = [1];
  for (let i = 1; i < count; i++) walk.push(walk[i - 1] * (1 + (rand() - 0.46) * 0.013));
  const last = walk[count - 1];
  return walk.map((v, i) => {
    const c = (v / last) * price;
    const o = i === 0 ? c : (walk[i - 1] / last) * price;
    return { t: now - (count - 1 - i) * 60_000, o, c, h: Math.max(o, c) * 1.0015, l: Math.min(o, c) * 0.9985, v: 1 + rand() };
  });
}
