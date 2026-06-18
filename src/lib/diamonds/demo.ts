// DEMO_MODE sample data for the Diamond Marketplace preview (design review on an
// empty DB). Mirrors the streams demo fakes — clearly synthetic, removed once a
// real listings source exists. No real source yet: the buy/sell/settlement layer
// is a product decision pending, so these are static design surfaces only.
import type { DiamondMarketData, DiamondBundleVM } from "./types";

// The only verification badge shown is the gold check (the "Delta" badge); a
// seller is either gold-verified or has no badge.
function seller(
  username: string,
  displayName: string,
  gold = false
): DiamondBundleVM["seller"] {
  return {
    username,
    displayName,
    avatarUrl: `https://picsum.photos/seed/${username}-pfp/120/120`,
    // Verified sellers carry BOTH the gold founder check AND the Delta badge
    // (an org-style affiliate badge) — shown together via BadgeRow.
    badges: gold
      ? [
          { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
          { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
        ]
      : undefined,
  };
}

// Floor ~0.00082 SOL/diamond, with small bulk discounts on the larger bundles —
// the per-diamond price ticks down as the bundle grows, like a real market.
const RAW: Array<[string, number, number, DiamondBundleVM["seller"]]> = [
  ["b1", 100, 0.089, seller("nova", "Nova", true)],
  ["b2", 250, 0.214, seller("kairo", "Kairo")],
  ["b3", 500, 0.41, seller("zenith", "Zenith", true)],
  ["b4", 1000, 0.79, seller("orbital", "Orbital")],
  ["b5", 2500, 1.92, seller("lumen", "Lumen", true)],
  ["b6", 5000, 3.74, seller("delta", "Delta")],
  ["b7", 10000, 7.3, seller("apex", "Apex", true)],
  ["b8", 250, 0.205, seller("pixel", "Pixel")],
  ["b9", 500, 0.398, seller("forge", "Forge")],
  ["b10", 1000, 0.77, seller("vela", "Vela", true)],
  ["b11", 50000, 35.5, seller("titan", "Titan", true)],
  ["b12", 100, 0.086, seller("echo", "Echo")],
];

export function demoDiamondMarket(): DiamondMarketData {
  const bundles = RAW.map(([id, amount, priceSol, s]) => ({ id, amount, priceSol, seller: s }));
  return {
    balance: 12480,
    stats: {
      floorPerDiamond: Math.min(...bundles.map((b) => b.priceSol / b.amount)),
      volume24hSol: 142.6,
      listings: 1284,
    },
    bundles,
  };
}
