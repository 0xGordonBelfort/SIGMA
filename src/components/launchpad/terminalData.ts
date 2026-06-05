// terminalData — DEV-ONLY derived dataset powering the Sigma Terminal's
// dense rectangular-card board (Trending / DEX / Multi-DEX tabs). The
// Sigma Creator + Sigma Pre-Sale tabs keep reading the canonical
// FAKE_SIGMA_LAUNCHES via CreatorTokenCard and are untouched here.
//
// Why a separate layer:
//   • The Padre.gg-style board needs metrics the base FakeSigmaLaunch
//     model doesn't carry (5m volume, trade count, insider holdings %,
//     dev wallet, top-holder split, social engagement). Rather than
//     bloat the shared model, we derive them DETERMINISTICALLY from the
//     mint here so a token reads identically across renders/tabs.
//   • The board groups tokens into three lifecycle columns — New /
//     Mid Curve / Graduated — which the base list (mostly phase:"live")
//     doesn't express. We assign a bucket per entry.
//
// Every entry's `launch` is a fully-valid FakeSigmaLaunch, so clicking a
// card can open the EXISTING LaunchDetailModal with no shimming.

import type { FakeSigmaLaunch } from "./fakeLaunches";
import { FAKE_SIGMA_LAUNCHES } from "./fakeLaunches";
import { seedDiamonds, seedHearts } from "./EngagementCounters";
import { seededBondingPct } from "./CreatorTokenCard";

export type TerminalBucket = "new" | "mid" | "graduated";
export type TerminalTab = "trending" | "dex" | "multidex";

/** A board entry — the canonical launch plus all the derived metrics the
 *  dense card + its hover mini-modal render. Precomputed so the card is a
 *  pure render of stable values. */
export interface TerminalEntry {
  launch: FakeSigmaLaunch;
  bucket: TerminalBucket;
  /** Bonding-curve fill toward graduation, 0-100. */
  bondingPct: number;
  /** Trailing-5-minute volume in USD. */
  vol5mUsd: number;
  /** Lifetime trade count. */
  trades: number;
  /** Creator diamond balance (shared seed with the rest of the app). */
  diamonds: number;
  /** Heart (like) total — shared seed with the live Trading View modal. */
  hearts: number;
  /** % of supply held by flagged insider wallets. */
  insiderPct: number;
  /** Truncated dev wallet address (display only). */
  devWallet: string;
  /** Full dev wallet address — used to build the Solscan account link.
   *  (Mock: derived from creatorWallet/mint; live: dev.wallet from the API.) */
  devWalletAddress: string;
  /** Social engagement — surfaced in the hover mini-modal. */
  retweets: number;
  comments: number;
  /** Top 10 holders, descending % of supply. */
  topHolders: { label: string; pct: number }[];
  /** Aggregate % of supply held by the top 10 wallets. */
  top10Pct: number;
  /** Last-trade price expressed in SOL (derived from priceUsd). */
  priceSol: number;
  /** Holders flagged as "pro" traders (subset of holders). */
  proHolders: number;
  /** Wallets that sniped the launch block. */
  snipers: number;
  /** % of supply acquired via bundled (same-block) buys. */
  bundlePct: number;
  /** Recent page/feed views — a liveness signal. */
  views: number;
  /** Creator's Sigma-platform follower / following counts (sourced from
   *  our own social graph, surfaced as small bubbles by the @handle). */
  creatorFollowers: number;
  creatorFollowing: number;
  /** Whether the dev migrated liquidity (graduated) vs. just created. */
  devMigrated: boolean;
  /** Minutes since the dev sold, or null when the dev still holds. */
  devSoldAgoMin: number | null;
  /** Minutes since the dev last acted on their position (last buy while
   *  holding, or the sell). Drives the "Nh ago • Holding/Sold" timestamp. */
  devPositionAgoMin: number;
  /** Product features the launch opted into — drives the glowing icon
   *  row. Derived deterministically for mock tokens; real fair launches
   *  fold in their actual `tokenizedAgent` flag. */
  features: {
    cashback: boolean;
    bigRed: boolean;
    goldenHour: boolean;
    tokenizedAgent: boolean;
    pairUsdc: boolean;
  };
  /** Creator's X/Twitter URL when known (for the social dropdown). */
  twitterUrl?: string;
  /** Whether the token has an associated coin community at all. When false,
   *  the Communities icon is hidden entirely (no community page exists). */
  hasCommunity: boolean;
  /** Token's coin-community stats (Pump.fun "Coin Communities" style) —
   *  surfaced in the Communities-icon hover card. */
  communityMembers: number;
  /** Minimum token balance required to join/chat in the community. 0 means
   *  "hold any amount" (open to all holders); >0 is a gated threshold. */
  communityMinHold: number;
  /** Normalized 0–1 price points (oldest→newest) for the bonding-curve
   *  hover mini-chart sparkline. ~24 samples. */
  priceSeries: number[];
  /** The viewing user's current liquidity position in this token, in USD.
   *  0 means they have no LP position yet (the Liquidity badge hover card
   *  then surfaces an "Add Liquidity" CTA instead of a position view). */
  userLiquidityUsd: number;
}

/** Rough SOL/USD used only to render a token's price in SOL on the dense
 *  card. Mock-only; a real feed would carry the live oracle price. */
const SOL_USD = 152;

/* ── Deterministic seeding ─────────────────────────────────────── */

function hash(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable 0-1 float for a (mint, salt) pair. */
function unit(mint: string, salt: number): number {
  return (hash(mint, salt) >>> 0) / 0xffffffff;
}

/** Stable int in [min, max] for a (mint, salt) pair. */
function range(mint: string, salt: number, min: number, max: number): number {
  return Math.round(min + unit(mint, salt) * (max - min));
}

function truncWallet(mint: string): string {
  const a = mint.slice(0, 4);
  const b = mint.slice(-4);
  return `${a}…${b}`;
}

/** Deterministic base58-looking Solana address for mock dev wallets, so the
 *  popover reads like a real on-chain account (e.g. "7kP9…a4Qz") instead of
 *  leaking the creator handle. Live data uses the real dev.wallet. */
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function mockSolAddress(mint: string): string {
  let out = "";
  for (let i = 0; i < 44; i++) {
    out += BASE58[hash(mint, 900 + i) % BASE58.length];
  }
  return out;
}

/** Deterministic 0–1 normalized price sparkline (oldest→newest) seeded by
 *  mint, biased to drift in the direction of `change24h` so the mini-chart
 *  agrees with the green/red % on the card. */
function buildPriceSeries(mint: string, change24h: number): number[] {
  const n = 24;
  const drift = Math.max(-1, Math.min(1, change24h / 60)); // gentle trend
  const raw: number[] = [];
  let v = 0.5;
  for (let i = 0; i < n; i++) {
    const noise = (unit(mint, 600 + i) - 0.5) * 0.22;
    v += drift / n + noise;
    raw.push(v);
  }
  const lo = Math.min(...raw);
  const hi = Math.max(...raw);
  const span = hi - lo || 1;
  // Normalize into 0.06–0.94 so the line never clips the chart edges.
  return raw.map((x) => 0.06 + ((x - lo) / span) * 0.88);
}

/* ── Generated meme-token pool ─────────────────────────────────── */
//
// A pool of generated launches so each column reads densely (the base
// FAKE_SIGMA_LAUNCHES has only ~6 fair tokens). These are pure mocks; a
// real buy against them is a no-op stub (see Fast Buy in TerminalTokenRow).

interface Spec {
  ticker: string;
  name: string;
  emoji: string;
  creator: string;
  bucket: TerminalBucket;
  /** Optional hard-coded bonding-curve fill (0-100). Used to seed a clean
   *  spread of progress values across the board so the green perimeter
   *  trace is visible at every stage — 25 / 50 / 75 / 100 milestones plus
   *  the fills in between. When omitted, a seeded value is derived. */
  bondingPct?: number;
}

const POOL: Spec[] = [
  { ticker: "PNUT", name: "Peanut the Squirrel", emoji: "🐿️", creator: "pnutarmy", bucket: "graduated" },
  { ticker: "POPCAT", name: "Popcat", emoji: "😺", creator: "popcatsol", bucket: "graduated" },
  { ticker: "GIGA", name: "Gigachad", emoji: "💪", creator: "gigachadhq", bucket: "graduated" },
  { ticker: "CHILL", name: "Chill Guy", emoji: "🐕", creator: "chillguy", bucket: "graduated" },
  { ticker: "RETARDIO", name: "Retardio", emoji: "🤪", creator: "retardiocult", bucket: "graduated" },
  { ticker: "MUMU", name: "Mumu the Bull", emoji: "🐂", creator: "mumubull", bucket: "graduated" },
  // MID CURVE — a clean climb up the back half of the curve: top edge
  // (50-75%), right edge (75-100%), and the completed circuit at 100%.
  { ticker: "SLERF", name: "Slerf", emoji: "🦥", creator: "slerfsol", bucket: "mid", bondingPct: 50 },
  { ticker: "BODEN", name: "Jeo Boden", emoji: "🇺🇸", creator: "bodengang", bucket: "mid", bondingPct: 58 },
  { ticker: "WEN", name: "Wen", emoji: "🐱", creator: "wendao", bucket: "mid", bondingPct: 66 },
  { ticker: "MYRO", name: "Myro", emoji: "🐶", creator: "myrodog", bucket: "mid", bondingPct: 75 },
  { ticker: "BILLY", name: "Billy", emoji: "🐐", creator: "billygoat", bucket: "mid", bondingPct: 84 },
  { ticker: "SC", name: "Smoking Chicken", emoji: "🐔", creator: "smokingchk", bucket: "mid", bondingPct: 92 },
  { ticker: "HARAMBE", name: "Harambe", emoji: "🦍", creator: "harambecto", bucket: "mid", bondingPct: 100 },
  // NEW — the front half of the curve: bottom edge (0-25%) and partway up
  // the left edge (25-50%).
  { ticker: "MICHI2", name: "Michi Reborn", emoji: "😼", creator: "michireborn", bucket: "new", bondingPct: 8 },
  { ticker: "DUKO", name: "Duko", emoji: "🐕‍🦺", creator: "dukosol", bucket: "new", bondingPct: 15 },
  { ticker: "WAFFLES", name: "Waffles", emoji: "🧇", creator: "wafflesfren", bucket: "new", bondingPct: 25 },
  { ticker: "SIGGY", name: "Siggy", emoji: "🦔", creator: "siggyfren", bucket: "new", bondingPct: 31 },
  { ticker: "TOASTY", name: "Toasty", emoji: "🍞", creator: "toastydao", bucket: "new", bondingPct: 38 },
  { ticker: "GRUMPY", name: "Grumpy Frog", emoji: "🐸", creator: "grumpyfrog", bucket: "new", bondingPct: 12 },
  { ticker: "ZOOMER", name: "Zoomer", emoji: "🛹", creator: "zoomergang", bucket: "new", bondingPct: 21 },
  { ticker: "MOONPIG", name: "Moon Pig", emoji: "🐷", creator: "moonpighq", bucket: "new", bondingPct: 44 },
  { ticker: "NYAN", name: "Nyan Redux", emoji: "🌈", creator: "nyanredux", bucket: "new", bondingPct: 28 },
];

const NOW = Date.parse("2026-06-01T12:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function specToLaunch(spec: Spec): FakeSigmaLaunch {
  const mint = `${spec.ticker}${hash(spec.ticker, 0x1234).toString(36)}sigma`;
  const isGrad = spec.bucket === "graduated";
  // Newer tokens launched more recently; graduated ones are older.
  const ageMs =
    spec.bucket === "new"
      ? range(mint, 11, 2 * MIN, 90 * MIN)
      : spec.bucket === "mid"
        ? range(mint, 11, 2 * HOUR, 30 * HOUR)
        : range(mint, 11, 2 * DAY, 21 * DAY);
  const marketCapUsd = isGrad
    ? range(mint, 21, 40_000_000, 900_000_000)
    : spec.bucket === "mid"
      ? range(mint, 21, 800_000, 18_000_000)
      : range(mint, 21, 18_000, 420_000);
  const volumeUsd24h = Math.round(
    marketCapUsd * (0.08 + unit(mint, 31) * 0.9)
  );
  const change24h = Number(
    ((unit(mint, 41) - (spec.bucket === "new" ? 0.32 : 0.42)) * 160).toFixed(1)
  );
  const priceUsd = Number((unit(mint, 51) * 0.5 + 0.00001).toFixed(6));
  return {
    mint,
    ticker: spec.ticker,
    name: spec.name,
    emoji: spec.emoji,
    imageUrl: null,
    tagline: `${spec.name} — community-led Sigma launch.`,
    creator: spec.creator,
    kind: "fair",
    phase: isGrad ? "graduated" : "live",
    priceUsd,
    change24h,
    marketCapUsd,
    volumeUsd24h,
    holders: isGrad
      ? range(mint, 61, 12_000, 280_000)
      : spec.bucket === "mid"
        ? range(mint, 61, 1_200, 22_000)
        : range(mint, 61, 60, 1_400),
    raisedSol: null,
    graduationSol: 116,
    chartSeries: [],
    launchedAt: new Date(NOW - ageMs).toISOString(),
    socials: { twitter: `https://twitter.com/${spec.creator}` },
  };
}

/* ── Bucket + metric derivation ────────────────────────────────── */

/** Lifecycle bucket for a launch. Graduated tokens migrated off the
 *  curve; everything else is split New vs Mid by its bonding fill. */
function bucketFor(launch: FakeSigmaLaunch, hintedBondingPct: number): TerminalBucket {
  if (launch.phase === "graduated") return "graduated";
  return hintedBondingPct < 35 ? "new" : "mid";
}

function bondingFor(launch: FakeSigmaLaunch, bucket?: TerminalBucket): number {
  if (launch.phase === "graduated" || bucket === "graduated") return 100;
  if (bucket === "new") {
    // Newly-launched tokens sit low on the curve.
    return range(launch.mint, 71, 4, 34);
  }
  // Otherwise reuse the shared seeded climb so the value matches the
  // Sigma Creator card if the same token also appears there.
  return seededBondingPct(launch.mint);
}

function buildEntry(
  launch: FakeSigmaLaunch,
  presetBucket?: TerminalBucket,
  bondingOverride?: number
): TerminalEntry {
  const mint = launch.mint;
  const bondingPct = bondingOverride ?? bondingFor(launch, presetBucket);
  const bucket = presetBucket ?? bucketFor(launch, bondingPct);
  const vol5mUsd = Math.round(
    Math.max(launch.volumeUsd24h, launch.marketCapUsd * 0.05) *
      (0.004 + unit(mint, 81) * 0.03)
  );
  const insiderPct = Number((1 + unit(mint, 91) * 17).toFixed(1));

  // Top 10 holders — a geometrically-decaying split (Dev fattest, then
  // whales, then a long retail tail) normalized so the ten add up to a
  // realistic top-10 concentration (graduated tokens are more diffuse).
  const isGrad = bucket === "graduated";
  const top10Target = isGrad
    ? 18 + unit(mint, 95) * 22 // 18-40%
    : bucket === "mid"
      ? 30 + unit(mint, 95) * 28 // 30-58%
      : 42 + unit(mint, 95) * 36; // 42-78% (fresh = concentrated)
  const rawWeights: number[] = [];
  let w = 1;
  for (let i = 0; i < 10; i++) {
    rawWeights.push(w);
    w *= 0.62 + unit(mint, 200 + i) * 0.22;
  }
  const weightSum = rawWeights.reduce((a, b) => a + b, 0);
  const topHolders = rawWeights.map((rw, i) => ({
    label: i === 0 ? "Dev" : `#${i + 1}`,
    pct: Number(((rw / weightSum) * top10Target).toFixed(1)),
  }));
  const top10Pct = Number(top10Target.toFixed(1));

  const holders = launch.holders;
  const priceSol = Number((launch.priceUsd / SOL_USD).toFixed(6));

  const devMigrated = isGrad;
  const devSold = unit(mint, 141) > (isGrad ? 0.45 : 0.68);
  const devSoldAgoMin = devSold ? range(mint, 142, 1, isGrad ? 4_000 : 300) : null;
  const devPositionAgoMin =
    devSoldAgoMin ?? range(mint, 143, 3, isGrad ? 2_880 : 240);
  const devWalletAddress = mockSolAddress(mint);

  return {
    launch,
    bucket,
    bondingPct,
    vol5mUsd,
    trades: range(mint, 111, bucket === "new" ? 12 : 240, isGrad ? 64_000 : 9_500),
    diamonds: seedDiamonds(mint),
    hearts: seedHearts(mint),
    insiderPct,
    devWallet: truncWallet(devWalletAddress),
    devWalletAddress,
    retweets: range(mint, 121, 8, 4_200),
    comments: range(mint, 131, 3, 1_800),
    topHolders,
    top10Pct,
    priceSol,
    proHolders: Math.max(
      1,
      Math.round(holders * (0.01 + unit(mint, 151) * 0.05))
    ),
    snipers: range(mint, 161, 0, bucket === "new" ? 28 : 14),
    bundlePct: Number((unit(mint, 171) * 22).toFixed(1)),
    views: range(mint, 181, bucket === "new" ? 80 : 1_200, isGrad ? 240_000 : 40_000),
    creatorFollowers: range(
      mint,
      261,
      bucket === "new" ? 40 : 2_000,
      isGrad ? 900_000 : 180_000
    ),
    creatorFollowing: range(mint, 271, 30, 2_400),
    devMigrated,
    devSoldAgoMin,
    devPositionAgoMin,
    // Coin-community stats: members scale a bit above holders; ~45% of
    // communities are token-gated with a minimum holding to join.
    // Not every token has spun up a community page — ~70% do.
    hasCommunity: unit(mint, 271) > 0.3,
    communityMembers: Math.round(holders * (1.3 + unit(mint, 281) * 2.4)) + 12,
    communityMinHold:
      unit(mint, 291) > 0.55
        ? range(mint, 292, 1, 50) * 10_000 // 10K–500K tokens
        : 0,
    priceSeries: buildPriceSeries(mint, launch.change24h),
    // The viewing user's LP position: ~35% of tokens have an existing
    // position ($120–$8.4K); the rest are 0 (no liquidity added yet).
    userLiquidityUsd:
      unit(mint, 331) > 0.65 ? range(mint, 332, 12, 840) * 10 : 0,
    features: {
      cashback: unit(mint, 211) > 0.5,
      bigRed: unit(mint, 221) > 0.72,
      goldenHour: unit(mint, 231) > 0.7,
      tokenizedAgent: !!launch.tokenizedAgent || unit(mint, 241) > 0.78,
      pairUsdc: unit(mint, 251) > 0.8,
    },
    twitterUrl: launch.socials?.twitter,
  };
}

/** Build a board TerminalEntry from any FakeSigmaLaunch (e.g. a pre-sale)
 *  so it can be ranked + rendered in the trending carousel. Defaults the
 *  bucket to "new" (pre-sales are early-stage). */
export function terminalEntryFromLaunch(
  launch: FakeSigmaLaunch,
  bucket: TerminalBucket = "new"
): TerminalEntry {
  return buildEntry(launch, bucket);
}

/* ── Public board API ──────────────────────────────────────────── */

// Real fair-launch tokens get folded into the board so they read with
// authentic data (and their click opens their real detail modal). Big
// caps land in Graduated, the rest in Mid.
const REAL_FAIR = FAKE_SIGMA_LAUNCHES.filter((l) => l.kind === "fair");

const ALL_ENTRIES: TerminalEntry[] = [
  ...REAL_FAIR.map((l) =>
    buildEntry(l, l.marketCapUsd >= 500_000_000 ? "graduated" : "mid")
  ),
  ...POOL.map((s) => buildEntry(specToLaunch(s), s.bucket, s.bondingPct)),
];

/** All board entries grouped into the three lifecycle columns, sorted
 *  within each column by trailing 5m volume (most active first). The
 *  `tab` salt lightly rotates ordering so Trending / DEX / Multi-DEX
 *  don't render an identical board. */
export function terminalColumns(
  tab: TerminalTab
): Record<TerminalBucket, TerminalEntry[]> {
  const salt = tab === "trending" ? 7 : tab === "dex" ? 17 : 27;
  const cols: Record<TerminalBucket, TerminalEntry[]> = {
    new: [],
    mid: [],
    graduated: [],
  };
  for (const e of ALL_ENTRIES) cols[e.bucket].push(e);
  (Object.keys(cols) as TerminalBucket[]).forEach((k) => {
    cols[k] = [...cols[k]].sort(
      (a, b) =>
        b.vol5mUsd * (0.8 + unit(b.launch.mint, salt) * 0.4) -
        a.vol5mUsd * (0.8 + unit(a.launch.mint, salt) * 0.4)
    );
  });
  return cols;
}

/** Look up a single board entry by its mint. Deterministic — the same
 *  mint always yields the identical entry (every metric is seeded off
 *  the mint hash), so this works for deep-links / refreshes where the
 *  full-page token view loads cold with only the mint in the URL.
 *  Returns null for an unknown mint (caller redirects back to the
 *  board). Mock source; the live path resolves a mint via the board
 *  fetch + `mapApiTokenToEntry`. */
export function getTerminalEntryByMint(mint: string): TerminalEntry | null {
  return ALL_ENTRIES.find((e) => e.launch.mint === mint) ?? null;
}

export const TERMINAL_BUCKET_LABELS: Record<TerminalBucket, string> = {
  new: "New",
  mid: "Rising",
  graduated: "Graduated",
};
