// Deterministic demo/fallback seeds for the cue-card token pages — every
// value is CLIENT-SAFE and seeded from the ticker/slug string so reloads are
// stable. Same regime as the communities redesign (lib/communities/demo.ts):
// used ONLY where the schema has no real field yet:
//   - hearts/diamonds baselines          // hearts DO persist now, through
//   - demo creator identity              //   /api/cue-hearts (the CueHeart
//   - art motif/hue                      //   ledger, via useCardEngagement);
//   - bonding % fallback when the        //   these are just the baselines it
//     indexer has no curve data          //   adds to. TODO: a real launch-
//                                        //   DIAMOND API — still unbuilt.
//                                        //   (markets DO have a real
//                                        //   heartCount — that one is used
//                                        //   as-is)
// Real fields (mcap, 24h change, raise totals, market odds/volume/closes)
// come from lib/cuecards/data.ts and are never faked here.

/** FNV-1a hash — same recipe as the locked V15 mockup so art stays identical. */
export function seedFrom(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32 PRNG — deterministic stream per seed (mockup-identical). */
export function mulberry32(a: number): () => number {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type ArtMotif =
  | "sigma"
  | "wave"
  | "candles"
  | "gems"
  | "rings"
  | "grid"
  | "pixels";

const MOTIFS: ArtMotif[] = [
  "sigma",
  "wave",
  "candles",
  "gems",
  "rings",
  "grid",
  "pixels",
];

// The locked V15 mockup's exact per-ticker identities (plus this build's
// seeded pre-sale / graduated demo rows) so the review matches the approved
// artboard. Unknown tickers fall through to the hash-derived path below.
// `bond` is the LCD fallback used ONLY when the indexer has no curve data.
const MOCKUP: Record<
  string,
  {
    by: string;
    hearts: number;
    diamonds: number;
    motif: ArtMotif;
    hue: number;
    bond?: number;
    live?: boolean;
  }
> = {
  GRIND: { by: "lockedin",     hearts: 4600, diamonds: 9200, motif: "sigma",   hue: 145, bond: 84, live: true },
  WOJAK: { by: "feelsguy",     hearts: 4200, diamonds: 7600, motif: "wave",    hue: 135, bond: 96 },
  CANDL: { by: "wickpriest",   hearts: 3100, diamonds: 5400, motif: "candles", hue: 140, bond: 91, live: true },
  HANDS: { by: "neversell",    hearts: 2900, diamonds: 8800, motif: "gems",    hue: 150, bond: 97 },
  ANCR:  { by: "harbormaster", hearts: 1900, diamonds: 3200, motif: "rings",   hue: 160, bond: 62 },
  FROG:  { by: "greenpill",    hearts: 1400, diamonds: 2100, motif: "pixels",  hue: 130, bond: 67, live: true },
  MOON:  { by: "t_minus_now",  hearts: 975,  diamonds: 1800, motif: "grid",    hue: 155, bond: 42 },
  ARCDE: { by: "highscore",    hearts: 850,  diamonds: 1300, motif: "pixels",  hue: 120 },
  ORCL:  { by: "linesknow",    hearts: 725,  diamonds: 990,  motif: "wave",    hue: 150 },
  BAGS:  { by: "posturecheck", hearts: 550,  diamonds: 720,  motif: "gems",    hue: 140 },
  PIT:   { by: "openoutcry",   hearts: 425,  diamonds: 610,  motif: "candles", hue: 135, live: true },
  NGMI:  { by: "eventually",   hearts: 400,  diamonds: 380,  motif: "rings",   hue: 125, bond: 8 },
  // Graduated demo rows (seeded by this build).
  LEDGR: { by: "ledgerlegend", hearts: 2400, diamonds: 5200, motif: "gems",    hue: 148 },
  VAULT: { by: "vaultkeeper",  hearts: 1800, diamonds: 3900, motif: "rings",   hue: 158 },
  // Pre-sale demo rows (seeded by this build; mockup's ANCR/NEON shapes).
  HARBR: { by: "harbormaster", hearts: 1900, diamonds: 3200, motif: "rings",   hue: 160 },
  NEON:  { by: "neonrunner",   hearts: 1200, diamonds: 2100, motif: "grid",    hue: 185 },
  VAPOR: { by: "vaporwave",    hearts: 640,  diamonds: 900,  motif: "wave",    hue: 175 },
  RAILS: { by: "railrunner",   hearts: 280,  diamonds: 340,  motif: "grid",    hue: 165 },
  HALO:  { by: "halopoint",    hearts: 1500, diamonds: 2600, motif: "rings",   hue: 152 },
  DRIFT: { by: "driftfund",    hearts: 730,  diamonds: 1100, motif: "wave",    hue: 142 },
};

export interface DemoTokenExtras {
  demoHandle: string;
  hearts: number;
  diamonds: number;
  motif: ArtMotif;
  hue: number;
  /** LCD fallback when the indexer has no curve data (null = hash range). */
  bond: number | null;
  /** Mockup LIVE state for known demo tickers (no creator who could be
   *  actually live) — keeps the review showing the LIVE-pill treatment. */
  live: boolean;
}

/** Stable per-ticker demo extras (mockup values for known tickers). */
export function demoExtrasFor(ticker: string): DemoTokenExtras {
  const m = MOCKUP[ticker];
  if (m) {
    return {
      demoHandle: m.by,
      hearts: m.hearts,
      diamonds: m.diamonds,
      motif: m.motif,
      hue: m.hue,
      bond: m.bond ?? null,
      live: m.live ?? false,
    };
  }
  const rnd = mulberry32(seedFrom(ticker));
  const hearts = 40 + Math.floor(rnd() * 4800);
  return {
    demoHandle: `${ticker.toLowerCase()}_dev`,
    hearts,
    diamonds: Math.floor(hearts * (0.9 + rnd() * 1.4)),
    motif: MOTIFS[Math.floor(rnd() * MOTIFS.length)],
    hue: 120 + Math.floor(rnd() * 60),
    bond: null,
    live: false,
  };
}

/** Deterministic bonding-% fallback (~8-96) for rows where the indexer has
 *  no curve data yet — same convention as the launchpad's seededBondingPct
 *  ("the feed shows a seeded climb for the Pump.fun look").
 *  TODO: delete once the indexer backfills raisedLamports everywhere. */
export function seededBondPct(mint: string): number {
  const u = seedFrom(mint) / 0xffffffff;
  return Math.round(8 + u * 88);
}

/* Round 23 — deterministic demo CREATOR identity for markets. The
 * open-market feed carries no author field yet, so the market cards
 * derive a plausible market-maker handle per slug the SAME way token
 * cards derive demo creators (demoExtrasFor's seeded-handle convention).
 * Badge coverage cycles across the pool so the grid always shows every
 * affiliation treatment: gold check (FOUNDER goldCheck), Δ team seats
 * (per-org via the canonical DELTA kind — art comes from the badge data,
 * never a forked glyph) and the Matrix seal (GREEN_MATRIX), plus
 * unbadged rows. TODO: replace with the real author when the feed
 * carries one. */
import type { UserBadge } from "@/components/org/BadgeIcon";

const MARKET_HANDLES = [
  "oraclemaxi",
  "macrodegen",
  "lineleaner",
  "edgefinder",
  "thetagang",
  "closingbell",
  "premiumflow",
  "longshot_lou",
  "hedgewitch",
  "betaburner",
  "quantqueen",
  "spreadsheet",
];

const MARKET_BADGE_SETS: UserBadge[][] = [
  // gold verification check (paid-org founder tier)
  [{ kind: "FOUNDER", orgSlug: "sigma", orgName: "Verified", badgeUrl: null, goldCheck: true }],
  // Δ team seat — per-org (no uploaded art → the canonical DeltaGlyph)
  [{ kind: "DELTA", orgSlug: "sigma-labs", orgName: "Sigma Labs", badgeUrl: null }],
  // Matrix subscriber seal
  [{ kind: "GREEN_MATRIX", orgSlug: "matrix", orgName: "Matrix", badgeUrl: null }],
  // no affiliation
  [],
  // gold check + Δ combo (founder who also holds a team seat elsewhere)
  [
    { kind: "FOUNDER", orgSlug: "sigma", orgName: "Verified", badgeUrl: null, goldCheck: true },
    { kind: "DELTA", orgSlug: "oracle-desk", orgName: "Oracle Desk", badgeUrl: null },
  ],
  // Δ for a different org (per-org Δ is data-driven)
  [{ kind: "DELTA", orgSlug: "macro-cartel", orgName: "Macro Cartel", badgeUrl: null }],
  [],
  // Matrix + gold check combo
  [
    { kind: "GREEN_MATRIX", orgSlug: "matrix", orgName: "Matrix", badgeUrl: null },
    { kind: "FOUNDER", orgSlug: "sigma", orgName: "Verified", badgeUrl: null, goldCheck: true },
  ],
];

/** Deterministic art recipe + diamond baseline + demo creator identity
 *  for a prediction market. */
export function marketExtrasFor(slug: string): {
  motif: ArtMotif;
  hue: number;
  diamonds: number;
  creatorHandle: string;
  creatorBadges: UserBadge[];
  /** Round 24: seeded market age (ms) — the feed has no createdAt.
   *  ~30% land inside the fresh (<1h) window so both stamp colors are
   *  always on the grid. */
  ageMs: number;
} {
  const rnd = mulberry32(seedFrom(slug));
  const motifs: ArtMotif[] = ["wave", "rings", "grid", "candles"];
  const motif = motifs[Math.floor(rnd() * motifs.length)];
  // Cool cast for markets (the mockup's market art sits at hue 215).
  const hue = 190 + Math.floor(rnd() * 40);
  // TODO: replace with a real market-diamond aggregate when one exists.
  const diamonds = 60 + Math.floor(rnd() * 900);
  const fresh = rnd() < 0.3;
  const ageMs = fresh
    ? Math.round((2 + rnd() * 50) * 60_000) // 2–52 minutes
    : Math.round((90 + rnd() * 8_000) * 60_000); // 1.5h – ~5.6d
  return {
    motif,
    hue,
    diamonds,
    creatorHandle: MARKET_HANDLES[Math.floor(rnd() * MARKET_HANDLES.length)],
    creatorBadges:
      MARKET_BADGE_SETS[Math.floor(rnd() * MARKET_BADGE_SETS.length)],
    ageMs,
  };
}
