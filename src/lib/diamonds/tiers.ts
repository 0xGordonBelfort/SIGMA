// Tier metadata for the rare collectible diamonds (Gold / Blue / Green) that drive
// the Diamond Marketplace: revealed in The Vault scanner, listed + traded on the
// Market. Each tier carries its accent colour (as an "r,g,b" string so surfaces can
// build rgba() tints inline — no Tailwind class purging to worry about) and a premium
// two-tone card background. Each tier's animated NFT clip (the `video` field) plays on
// every surface that showcases the diamond — the Vault chamber, the hero, the Market
// cards, the Buy modal, and the listing detail — with the Gem glyph kept only as the
// load/reduced-motion/failure fallback and for small functional tier icons.
export type DiamondTier = "gold" | "blue" | "green";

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
  /** Base path (no extension) for this tier's animated NFT reveal video, played in the
   *  Scan Chamber on a win. The player tries `${video}.mp4` then `${video}.webm` and falls
   *  back to the placeholder diamond if neither plays. Shipped assets are H.264 .mp4 at
   *  public/diamonds/vault/{tier}.mp4 (see that folder's README). */
  video: string;
  /** Still frame of the SAME clip (public/diamonds/posters/{tier}.png,
   *  extracted from the mp4) — the <video poster> and the fallback layer,
   *  so a card that can't play still shows the REAL diamond. */
  poster: string;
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
    video: "/diamonds/vault/gold",
    poster: "/diamonds/posters/gold.png",
    order: 0,
  },
  blue: {
    tier: "blue",
    label: "Blue Diamond",
    short: "Blue",
    rgb: "96,165,250", // blue-400
    glowRgb: "147,197,253", // blue-300
    cardBg:
      "radial-gradient(58% 64% at 50% 44%, rgba(96,165,250,0.24), transparent 72%)," +
      "linear-gradient(155deg, rgba(37,99,235,0.20) 0%, rgba(8,14,26,0.55) 42%, rgba(0,0,0,0.84) 100%)",
    video: "/diamonds/vault/blue",
    poster: "/diamonds/posters/blue.png",
    order: 1,
  },
  green: {
    tier: "green",
    label: "Green Diamond",
    short: "Green",
    rgb: "74,222,128", // green-400
    glowRgb: "134,239,172", // green-300
    cardBg:
      "radial-gradient(58% 64% at 50% 44%, rgba(74,222,128,0.22), transparent 72%)," +
      "linear-gradient(155deg, rgba(34,197,94,0.17) 0%, rgba(7,18,11,0.55) 42%, rgba(0,0,0,0.84) 100%)",
    video: "/diamonds/vault/green",
    poster: "/diamonds/posters/green.png",
    order: 2,
  },
};

export const TIER_LIST: TierMeta[] = [TIERS.gold, TIERS.blue, TIERS.green];

/** Edition tag, e.g. 42 → "#0042". */
export function serialTag(serial: number): string {
  return "#" + String(serial).padStart(4, "0");
}
