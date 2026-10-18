// Deterministic demo/fallback data for the /communities redesign — every
// value here is CLIENT-SAFE and seeded from the ticker string so reloads are
// stable. Used ONLY where the schema has no real field yet:
//   - hearts/diamonds baselines
//   - demo creator identity for launches
//     with no resolvable Sigma creator
//
// HEARTS ARE NO LONGER FUTURE WORK: /api/cue-hearts (the CueHeart ledger) is
// the real heart economy and communities mount the shared useCardEngagement
// hook, so taps persist and page loads hydrate true totals plus the caller's
// server-side cooldown. The number here is only the DEMO_MODE starting
// baseline that ledger adds to (discovery.ts serves 0 on the real path).
// TODO: a real launch-DIAMOND API — that half is still unbuilt.
// Real fields (mcap, holders, members, age, 24h change, gated, creator-live)
// come from discovery.ts and are never faked here.

/** FNV-1a hash — same recipe as the locked v9 mockup so art stays identical. */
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

export type ArtMotif = "sigma" | "wave" | "candles" | "gems" | "rings" | "grid" | "pixels";

const MOTIFS: ArtMotif[] = ["sigma", "wave", "candles", "gems", "rings", "grid", "pixels"];

// The locked v9 mockup's exact per-ticker identities, kept so the review
// matches the approved artboard 1:1. Unknown tickers fall through to the
// hash-derived path below.
const MOCKUP: Record<
  string,
  { by: string; hearts: number; diamonds: number; verified: boolean; delta: boolean; motif: ArtMotif; hue: number }
> = {
  GRIND: { by: "lockedin",     hearts: 4600, diamonds: 9200, verified: true,  delta: false, motif: "sigma",   hue: 145 },
  WOJAK: { by: "feelsguy",     hearts: 4200, diamonds: 7600, verified: true,  delta: false, motif: "wave",    hue: 135 },
  CANDL: { by: "wickpriest",   hearts: 3100, diamonds: 5400, verified: false, delta: true,  motif: "candles", hue: 140 },
  HANDS: { by: "neversell",    hearts: 2900, diamonds: 8800, verified: true,  delta: false, motif: "gems",    hue: 150 },
  ANCR:  { by: "harbormaster", hearts: 1900, diamonds: 3200, verified: false, delta: true,  motif: "rings",   hue: 160 },
  FROG:  { by: "greenpill",    hearts: 1400, diamonds: 2100, verified: false, delta: false, motif: "pixels",  hue: 130 },
  MOON:  { by: "t_minus_now",  hearts: 975,  diamonds: 1800, verified: false, delta: false, motif: "grid",    hue: 155 },
  ARCDE: { by: "highscore",    hearts: 850,  diamonds: 1300, verified: false, delta: true,  motif: "pixels",  hue: 120 },
  ORCL:  { by: "linesknow",    hearts: 725,  diamonds: 990,  verified: false, delta: false, motif: "wave",    hue: 150 },
  BAGS:  { by: "posturecheck", hearts: 550,  diamonds: 720,  verified: false, delta: false, motif: "gems",    hue: 140 },
  PIT:   { by: "openoutcry",   hearts: 425,  diamonds: 610,  verified: false, delta: false, motif: "candles", hue: 135 },
  NGMI:  { by: "eventually",   hearts: 400,  diamonds: 380,  verified: false, delta: false, motif: "rings",   hue: 125 },
};

export interface DemoCommunityExtras {
  /** Demo creator handle (only used when the launch has no real creator). */
  demoHandle: string;
  hearts: number;
  diamonds: number;
  /** Demo-only badge flags (real rows use the founder check instead). */
  verified: boolean;
  delta: boolean;
  motif: ArtMotif;
  hue: number;
}

/** Stable per-ticker demo extras (mockup values for known tickers). */
export function demoExtrasFor(ticker: string): DemoCommunityExtras {
  const m = MOCKUP[ticker];
  if (m) {
    return { demoHandle: m.by, hearts: m.hearts, diamonds: m.diamonds, verified: m.verified, delta: m.delta, motif: m.motif, hue: m.hue };
  }
  const rnd = mulberry32(seedFrom(ticker));
  const hearts = 40 + Math.floor(rnd() * 4800);
  return {
    demoHandle: `${ticker.toLowerCase()}_dev`,
    hearts,
    diamonds: Math.floor(hearts * (0.9 + rnd() * 1.4)),
    verified: false,
    delta: false,
    motif: MOTIFS[Math.floor(rnd() * MOTIFS.length)],
    hue: 120 + Math.floor(rnd() * 45),
  };
}

/**
 * DEMO_MODE-only: whether a demo-cohort community wears a token gate.
 * Deterministic per ticker (~3 in 4 gated) so both the "Token-gated" and the
 * "Open" filter chips return results on a walkthrough. ONE definition shared
 * by the /communities card (discovery.ts) and the /c/[mint] demo fallback, so
 * a card that shows a lock never opens a room without one, or the reverse.
 * Never read for a real community — those carry Community.gated.
 */
export function demoGatedFor(ticker: string): boolean {
  return seedFrom(`gate-${ticker}`) % 4 !== 0;
}

// (The old right-rail "Recent Payouts"/"Top Earners" demo adapters lived
// here — removed with those panels. Their replacement, the "Top Communities"
// leaderboard, ranks by REAL market cap and needs nothing from this module.)
