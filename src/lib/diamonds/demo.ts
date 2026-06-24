// DEMO_MODE sample data for the Diamond Marketplace preview (design review on an
// empty DB). Mirrors the streams demo fakes — clearly synthetic, removed once a real
// listings source exists. No real source yet: the Vault/reveal/settlement layer is a
// product decision pending, so these are static design surfaces only.
import type { DiamondMarketData, DiamondBundleVM } from "./types";
import type { DiamondTier } from "./tiers";

// Verified sellers carry BOTH the gold founder check AND the Delta affiliate badge —
// shown together via BadgeRow. Others have no badge.
function seller(
  username: string,
  displayName: string,
  gold = false
): DiamondBundleVM["seller"] {
  return {
    username,
    displayName,
    avatarUrl: `https://picsum.photos/seed/${username}-pfp/120/120`,
    badges: gold
      ? [
          { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
          { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
        ]
      : undefined,
  };
}

// Rare collectibles revealed in The Vault, relisted for sale. Price scales with tier
// (Gold rarest + dearest, Green most common + cheapest), with natural spread.
const RAW: Array<[string, DiamondTier, number, number, DiamondBundleVM["seller"]]> = [
  ["d1", "gold", 142, 38.5, seller("nova", "Nova", true)],
  ["d2", "green", 1841, 1.65, seller("kairo", "Kairo")],
  ["d3", "blue", 503, 9.2, seller("zenith", "Zenith", true)],
  ["d4", "green", 2207, 1.42, seller("orbital", "Orbital")],
  ["d5", "blue", 318, 10.4, seller("lumen", "Lumen", true)],
  ["d6", "green", 980, 1.88, seller("delta", "Delta")],
  ["d7", "gold", 207, 44.0, seller("apex", "Apex", true)],
  ["d8", "green", 1502, 1.71, seller("pixel", "Pixel")],
  ["d9", "blue", 661, 8.6, seller("forge", "Forge")],
  ["d10", "green", 1190, 1.55, seller("vela", "Vela", true)],
  ["d11", "gold", 73, 51.0, seller("titan", "Titan", true)],
  ["d12", "blue", 845, 8.9, seller("echo", "Echo")],
];

export function demoDiamondMarket(): DiamondMarketData {
  const bundles = RAW.map(([id, tier, serial, priceSol, s]) => ({
    id,
    tier,
    serial,
    priceSol,
    seller: s,
  }));
  return {
    balance: 12480, // Green Diamonds (spendable in The Vault)
    solBalance: 24.5, // demo SOL wallet — covers green/blue listings, not the pricier golds
    stats: {
      floorSol: Math.min(...bundles.map((b) => b.priceSol)),
      volume24hSol: 142.6,
      listings: 1284,
    },
    bundles,
  };
}
