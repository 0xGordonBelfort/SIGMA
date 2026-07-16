// Deterministic demo/fallback data for the /communities redesign — every
// value here is CLIENT-SAFE and seeded from the ticker string so reloads are
// stable. Used ONLY where the schema has no real field yet:
//   - hearts/diamonds baselines            // TODO: wire to a real launch-heart API
//   - demo creator identity for launches   //       when one exists
//     with no resolvable Sigma creator
//   - the right-rail payout feed + earners // TODO: wire to real payouts feed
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

// ── Right rail: Recent Payouts + Top Earners ────────────────────────────────
// TODO: wire to real payouts feed — no payout-feed API exists yet, so this
// adapter fabricates a deterministic response SHAPED like the future API
// (GET /api/communities/payouts → { payouts: [...] }).

export interface PayoutRowVM {
  handle: string;
  avatarUrl: string | null;
  ticker: string;
  mint: string;
  /** Diamonds paid out in this event. */
  amount: number;
  /** Display-ready relative time, e.g. "2m" / "1h". */
  ago: string;
}

export interface EarnerRowVM {
  handle: string;
  avatarUrl: string | null;
  ticker: string;
  mint: string;
  /** Lifetime diamonds earned in this community. */
  total: number;
}

const PAYOUT_AGO = ["2m", "5m", "11m", "18m", "26m", "34m", "41m", "55m", "1h", "2h"];

interface PayoutSource {
  ticker: string;
  mint: string;
  handle: string;
  avatarUrl: string | null;
  diamonds: number;
  marketCapUsd: number | null;
}

/** Demo "Recent Payouts" — top-mcap communities, seeded amounts, fixed ago-steps. */
export function demoPayouts(rows: PayoutSource[]): PayoutRowVM[] {
  const byMc = [...rows].sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0)).slice(0, 10);
  return byMc.map((r, i) => {
    const rnd = mulberry32(seedFrom(`${r.ticker}-payout`));
    return {
      handle: r.handle,
      avatarUrl: r.avatarUrl,
      ticker: r.ticker,
      mint: r.mint,
      amount: Math.max(8, Math.round((140 - i * 12) * (0.85 + rnd() * 0.3))),
      ago: PAYOUT_AGO[i] ?? `${i}h`,
    };
  });
}

/** Demo "Top Earners" — ranked by community diamonds. */
export function demoEarners(rows: PayoutSource[]): EarnerRowVM[] {
  return [...rows]
    .sort((a, b) => b.diamonds - a.diamonds)
    .slice(0, 10)
    .map((r) => ({
      handle: r.handle,
      avatarUrl: r.avatarUrl,
      ticker: r.ticker,
      mint: r.mint,
      total: r.diamonds,
    }));
}
