// Tier metadata for the rare collectible diamonds (Gold / Silver / Bronze) that
// drive the new Diamond Marketplace: won on the Wheel, listed + traded on the
// Market. Each tier carries its accent colour (as an "r,g,b" string so surfaces
// can build rgba() tints inline — no Tailwind class purging to worry about) and a
// premium two-tone card background analogous to the original DIAMOND_CARD_BG.
export type DiamondTier = "gold" | "silver" | "bronze";

export interface TierMeta {
  tier: DiamondTier;
  /** "Gold Diamond" */
  label: string;
  /** "Gold" */
  short: string;
  /** Base accent, "r,g,b" — used inline as rgba(${rgb}, a). */
  rgb: string;
  /** Brighter glow accent for shadows/auras. */
  glowRgb: string;
  /** Premium tier-toned card surface (style={{ background }}). */
  cardBg: string;
  /** Rarity rank, 0 = rarest. */
  order: number;
}

export const TIERS: Record<DiamondTier, TierMeta> = {
  gold: {
    tier: "gold",
    label: "Gold Diamond",
    short: "Gold",
    rgb: "251,191,36", // amber-400
    glowRgb: "252,211,77", // amber-300
    cardBg:
      "radial-gradient(58% 64% at 50% 44%, rgba(251,191,36,0.26), transparent 72%)," +
      "linear-gradient(155deg, rgba(217,119,6,0.20) 0%, rgba(26,18,3,0.55) 42%, rgba(0,0,0,0.84) 100%)",
    order: 0,
  },
  silver: {
    tier: "silver",
    label: "Silver Diamond",
    short: "Silver",
    rgb: "226,232,240", // slate-200
    glowRgb: "203,213,225", // slate-300
    cardBg:
      "radial-gradient(58% 64% at 50% 44%, rgba(226,232,240,0.20), transparent 72%)," +
      "linear-gradient(155deg, rgba(148,163,184,0.18) 0%, rgba(17,19,23,0.55) 42%, rgba(0,0,0,0.84) 100%)",
    order: 1,
  },
  bronze: {
    tier: "bronze",
    label: "Bronze Diamond",
    short: "Bronze",
    rgb: "251,146,60", // orange-400
    glowRgb: "234,88,12", // orange-600
    cardBg:
      "radial-gradient(58% 64% at 50% 44%, rgba(251,146,60,0.22), transparent 72%)," +
      "linear-gradient(155deg, rgba(180,83,9,0.20) 0%, rgba(24,13,4,0.55) 42%, rgba(0,0,0,0.84) 100%)",
    order: 2,
  },
};

export const TIER_LIST: TierMeta[] = [TIERS.gold, TIERS.silver, TIERS.bronze];

/** Edition tag, e.g. 42 → "#0042". */
export function serialTag(serial: number): string {
  return "#" + String(serial).padStart(4, "0");
}
