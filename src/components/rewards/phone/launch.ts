// What pages two and three say about a launch, in the dashboard's own words:
// its contract from the badge resolver, and the state of each control from the
// row the server read (lib/dashboard/loadCreatorHub).

import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { cardDate } from "@/components/token/phone/holderPosition";
import { usdCompact } from "@/components/token/phone/phoneTokenMath";
import { contractReadBack } from "@/lib/dashboard/readBack";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { CONTRACT_GLYPHS, badgeChainFrom, legacyGoldSplitFor, resolveTokenBadges, splitFromFeatures } from "@/lib/launchpad/badges";
import { FEE_TIERS, bondingTierFor, creatorLegBpsFor, feeLabel, splitCutsForTier, type FeeTier, type LaunchSplitBps } from "@/lib/launchpad/fees";
import { GRANT_BASE_UNITS } from "@/lib/zerocap/constants";

const badges = (l: CreatorLaunchVM) => resolveTokenBadges({ ...l.features, quoteAssetKey: l.quoteAssetKey, chain: badgeChainFrom(l.chain) });

/** "Big Red", "Split", "Zero Capital"; "Plain" for a launch with none. */
export function contractWord(l: CreatorLaunchVM): string {
  const { contract } = badges(l);
  return contract ? CONTRACT_GLYPHS[contract].label : "Plain";
}

/** Gold is a holders share above nothing; a launch without one has no hour to
 *  set and no Gold panel (founder, 2026-11-17). */
export const isGold = (l: CreatorLaunchVM) => (badges(l).split?.holdersBps ?? 0) > 0;

export function phaseWords(l: CreatorLaunchVM): string {
  if (l.phase === "graduated") return "Graduated";
  if (l.phase === "presale") return "Presale";
  return l.graduationPct === null ? "Live" : `${Math.round(l.graduationPct)}% bonded`;
}

/** `tier` is what its pool charges now; null while that is not known. */
export function bigRedState(l: CreatorLaunchVM, tier: FeeTier | null): string {
  if (l.phase === "presale") return "Starts once it trades";
  if (!l.bigRed.enabled) {
    const kind = contractReadBack(l.features);
    return kind === "goldStandard" ? "Not on a Gold Standard launch" : kind === "zeroCap" ? "Not on a Zero Capital launch" : "Off";
  }
  const { mode, targetMcapUsd } = l.bigRed;
  if (mode !== "TARGET_MCAP" || !targetMcapUsd) return "On, manual";
  if (tier === null) return "On";
  // A pool over the large line is never fired automatically (programs/
  // sigma-launchpad execute_big_red).
  return tier.id === FEE_TIERS.dex_large.id ? "On, manual" : `On, automatic at ${usdCompact(targetMcapUsd)}`;
}

/** Whether the creator's part of a trade goes into Big Red's pot now. On
 *  Robinhood Chain it always does. On Solana it does until the coin graduates:
 *  from then on the pool pays it to the creator's own vault (programs/
 *  sigma-dex, the creator leg of swap). */
export const feedsBigRed = (l: CreatorLaunchVM) => l.bigRed.enabled && !(l.chain === "solana" && l.phase === "graduated");

const hour = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;

export function goldState(l: CreatorLaunchVM): string {
  const h = l.goldHourUtc;
  return typeof h === "number" && h >= 0 && h < 24 ? `${hour(h)}-${hour(h + 1)} UTC every day` : "No hour set";
}

export function poolState(l: CreatorLaunchVM, usd: number | null): string {
  if (l.phase !== "graduated") return phaseWords(l);
  return usd === null ? "Open" : `${usdCompact(usd)} in the pool`;
}

/** How this launch divides the creator's fee. A launch from before the split
 *  pays it whole: to its holders if it was Gold, to its creator if not. */
export function splitOf(l: CreatorLaunchVM): LaunchSplitBps {
  const own = splitFromFeatures(l.features);
  if (own) return own;
  const chain = badgeChainFrom(l.chain);
  return isGold(l) ? legacyGoldSplitFor(chain) : { teamBps: 0, devBps: creatorLegBpsFor(l.chain), holdersBps: 0 };
}

/** The fee tier the row itself puts a launch in: its pool's, once it has one. */
export function rowTier(l: CreatorLaunchVM): FeeTier {
  if (l.phase !== "graduated") return bondingTierFor(l.chain);
  if (l.chain === "robinhood") return FEE_TIERS.dex_evm;
  return l.pool?.feeTier === "LARGE" ? FEE_TIERS.dex_large : FEE_TIERS.dex_standard;
}

export function splitState(l: CreatorLaunchVM, tier: FeeTier | null): string {
  const whose = feedsBigRed(l) ? "o Big Red" : "o you";
  return tier === null ? `T${whose}` : `${feeLabel(splitCutsForTier(tier, splitOf(l)).dev)} t${whose}`;
}

/** An allocation whose campaign was never started. Its clock started with the
 *  coin, and at the end of it all of it burns. */
export function unstartedState(claimEnd: string | null): string {
  const end = claimEnd ? Date.parse(claimEnd) : NaN;
  if (!Number.isFinite(end)) return "Not started yet";
  return end > Date.now() ? `Not started, ends ${cardDate(end)}` : "Ended, all of it burns";
}

/** It is minted on top of the billion, not taken out of it. */
export function listState(pre: NonNullable<CreatorLaunchVM["preLaunch"]>): string {
  const share = `${pre.allocationBps / 100}% extra`;
  const end = pre.claimEnd ? Date.parse(pre.claimEnd) : NaN;
  if (!Number.isFinite(end)) return share;
  return `${share}, ${end > Date.now() ? "ends" : "ended"} ${cardDate(end)}`;
}

/** The Demo switch's launches as these pages show them: one of each contract, on
 *  both chains, so every drawer has something to open on. The desktop's own
 *  fixtures (lib/dashboard/demo) are left as they are.
 *
 *  GOAT carries Gold and Big Red at once, from before "exactly one contract"
 *  (founder, 2026-10-17). Its story is Big Red's (the pot, the trigger), so
 *  here it is that. A real launch with both is read as the chain pays it, Gold
 *  first (programs/sigma-launchpad, "GOLD TAKES THE LEG FIRST"). */
export function phoneSample(l: CreatorLaunchVM): CreatorLaunchVM {
  // A pot fires against a pool, so the two with one have graduated: one over
  // the line a pool is large from, one under it.
  switch (l.ticker) {
    case "GOAT":
      return {
        ...l,
        phase: "graduated",
        pool: { tvlUsd: l.marketCapUsd * 0.012, feeTier: "LARGE", myLpUsd: 0 },
        features: { ...l.features, gold: false, goldenHour: false },
      };
    case "MICHI":
      return {
        ...l,
        phase: "graduated",
        priceUsd: 0.0062,
        marketCapUsd: 6_200_000,
        volume24hUsd: 410_000,
        bigRed: { ...l.bigRed, mode: "TARGET_MCAP", targetMcapUsd: 8_000_000 },
        pool: { tvlUsd: 196_000, feeTier: "STANDARD", myLpUsd: 3_400 },
      };
    case "NEBL":
      return {
        ...l,
        chain: "robinhood",
        phase: "graduated",
        graduationPct: 100,
        priceUsd: 0.0042,
        marketCapUsd: 4_200_000,
        volume24hUsd: 318_000,
        change24hPct: 6.4,
        features: { ...l.features, whitelist: false, bigRed: true },
        bigRed: { enabled: true, buybackPct: 50, mode: "TARGET_MCAP", targetMcapUsd: 10_000_000, potNative: 0.84 },
        pool: { tvlUsd: 412_000, feeTier: "STANDARD", myLpUsd: 0 },
      };
    case "PYR":
      return {
        ...l,
        phase: "live",
        graduationPct: 45,
        priceUsd: 0.0000303,
        marketCapUsd: 31_200,
        volume24hUsd: 18_400,
        change24hPct: 41.2,
        features: { ...l.features, degenMode: false, zeroCapGrant: GRANT_BASE_UNITS.toString(), zeroCapClaimedAt: null },
      };
    default:
      return l;
  }
}

/** Two of a creator's launches can carry one ticker: their addresses tell them
 *  apart. Null when the ticker is enough. */
export function whichOf(l: CreatorLaunchVM, all: readonly CreatorLaunchVM[]): string | null {
  return all.some((o) => o.mint !== l.mint && o.ticker === l.ticker) ? `${l.mint.slice(0, 4)}…${l.mint.slice(-4)}` : null;
}

/** The launch in the shape the token's page opens from. */
export function pageLaunch(l: CreatorLaunchVM): FakeSigmaLaunch {
  return {
    mint: l.mint,
    ticker: l.ticker,
    name: l.name,
    emoji: "🪙",
    imageUrl: null,
    logoUrl: l.logoUrl,
    tagline: "",
    creator: "",
    kind: "fair",
    phase: l.phase,
    chain: l.chain,
    priceUsd: l.priceUsd ?? 0,
    change24h: l.change24hPct,
    marketCapUsd: l.marketCapUsd,
    volumeUsd24h: l.volume24hUsd,
    holders: l.holderCount,
    raisedSol: null,
    graduationSol: 0,
    chartSeries: [],
    launchedAt: "",
  };
}
