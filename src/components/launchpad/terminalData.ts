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
import {
  DEMO_MARKET_ROWS,
  demoRowToLaunch,
} from "@/lib/launchpad/demoLaunches";

export type TerminalBucket = "new" | "mid" | "graduated";
export type TerminalTab = "trending" | "dex" | "multidex";

/** A board entry — the canonical launch plus all the derived metrics the
 *  dense card + its hover mini-modal render. Precomputed so the card is a
 *  pure render of stable values. */
export interface TerminalEntry {
  launch: FakeSigmaLaunch;
  bucket: TerminalBucket;
  /** The caller's authoritative origin when it knows it (a DEX row's
   *  isSigma, a semi opener's `aggregated`). Absent → entryToTv2Token
   *  decides from the mint's shape and the Sigma facts. */
  isSigma?: boolean;
  /** Bonding-curve fill toward graduation, 0-100. */
  /** 0-100, or NULL when the raise has not been indexed — never 0 for
   *  unknown. The denominator is the launch's OWN chain: 85 SOL on Solana,
   *  4.2 ETH on Robinhood. See src/lib/launchpad/bondingProgress.ts. */
  bondingPct: number | null;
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
   *  row. REAL flags, read off the launch object (serializeForCard's
   *  `features`, or a fixture that sets them explicitly) — NEVER hashed
   *  from the mint. Surfaces hand this object to resolveTokenBadges
   *  (src/lib/launchpad/badges.ts) rather than reading the booleans; the
   *  default for an absent flag is false, and a row with no split, no legacy
   *  Gold and no Big Red reads as PLAIN — no contract glyph
   *  (docs/fee-split-pivot-2026-10-11.md §6, T4).
   *  `gold` / `marketing` / `quoteAssetKey` are optional only so the live
   *  board mapper (src/lib/terminal/source.ts) — which spreads the API's
   *  five-key shape — keeps typechecking until the board route carries them. */
  features: {
    /** The locked fee split, whole bps of the creator leg; absent on a
     *  pre-pivot row. All three present ⇒ the Split glyph. */
    teamBps?: number;
    devBps?: number;
    holdersBps?: number;
    bigRed: boolean;
    /** Legacy standalone Golden Hour card — the resolver reads it as Gold. */
    goldenHour: boolean;
    tokenizedAgent: boolean;
    pairUsdc: boolean;
    gold?: boolean;
    marketing?: boolean;
    /** Registry key of the paired asset (quoteAssets.ts) — the STOCK chip. */
    quoteAssetKey?: string | null;
    /** Pegged to an NFT collection — what the marketplace's "Trending NFTs"
     *  rail and the 404 Collections section rank over (founder 2026-10-07).
     *  OPTIONAL because the peg does not exist in the launch data model yet:
     *  only the mock entries below derive one, so a live board reports
     *  nothing and those surfaces rank empty rather than guessing. */
    nftPegged?: boolean;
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
   *  "hold any amount" (open to all holders); >0 is a gated threshold.
   *  Meaningless when `communityGated` is false. */
  communityMinHold: number;
  /** Community.chatEnabled (founder 2026-10-17: the backend chat is an
   *  opt-out toggle). false → the row keeps its community chip, whose card
   *  becomes a "Community page" link with a no-chat line instead of Join. Optional
   *  so the sample generator and older payloads read as on — the column's
   *  own default. */
  communityChatEnabled?: boolean;
  /** Community.gated. false → the creator's explicit "No gate": the chip's
   *  card says the chat is open to anyone, with no holding requirement.
   *  Optional; absent reads as gated. */
  communityGated?: boolean;
  /** Normalized 0–1 price points (oldest→newest) for the bonding-curve
   *  hover mini-chart sparkline. ~24 samples. */
  priceSeries: number[];
  /** The viewing user's current liquidity position in this token, in USD.
   *  0 means they have no LP position yet (the Liquidity badge hover card
   *  then surfaces an "Add Liquidity" CTA instead of a position view). */
  userLiquidityUsd: number;
  /** True when the entry was built from a bare launch with NO indexer behind
   *  it (terminalEntryFromLaunch with the viewer's demo switch off): every
   *  derived metric above — 5m volume, trades, insider/sniper/bundle risk,
   *  the top-10 split, pro holders, views, social counts, creator follower
   *  counts, dev timing — is an unmeasured placeholder (0 / [] / null), and a
   *  surface renders "—" or hides the slot rather than printing it. Absent on
   *  the fixture board and on live-board rows (mapApiTokenToEntry). */
  unindexed?: boolean;
  /** True on a live-board row (mapApiTokenToEntry): the board API has no
   *  holder / risk / dev indexer behind it and sends zeros for the top-10
   *  split, snipers, insiders, bundle share, pro holders, views and dev
   *  timing. Those are NOT measurements, so a surface prints "—" for them
   *  (founder 2026-11-15: a dash or hidden, never a zero). Narrower than
   *  `unindexed`: the row's price, volume and creator follower counts are
   *  real and still shown. */
  riskUnmeasured?: boolean;
  /** True when the row's holder COUNT has no measurement behind it (a
   *  Robinhood row: no ERC-20 holder indexer yet). The count prints "—". */
  holdersUnmeasured?: boolean;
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

/* ── The board pool ────────────────────────────────────────────── */
//
// The extra launches that make each lifecycle column read densely — the
// base FAKE_SIGMA_LAUNCHES carries only 6 fair tokens, and a three-column
// board with two cards per column reads as broken.
//
// These used to be a local list whose market cap / price / 24h change were
// all derived from a hash of the mint, which meant the SAME ticker printed
// a different market cap here and in the DEX screener (dexScreenerData.ts
// hashed the ticker instead). Both now resolve through the ONE table in
// src/lib/launchpad/demoLaunches.ts, so $POPCAT is the same $940M token on
// the board, the rail, the screener and its detail page.
//
// Still pure fixtures: a real buy against one is a no-op stub (see Fast Buy
// in TerminalTokenRow, which detects them via getTerminalEntryByMint).

interface Spec {
  launch: FakeSigmaLaunch;
  bucket: TerminalBucket;
  /** Hard-coded bonding-curve fill (0-100) from the registry, so the green
   *  perimeter trace is visible at every stage of the curve rather than
   *  clustering wherever the hash happened to land. */
  bondingPct: number | null;
}

/** The pool, built lazily with the rest of the fixture board (allEntries). */
function poolSpecs(): Spec[] {
  return DEMO_MARKET_ROWS.map((row) => ({
    launch: demoRowToLaunch(row),
    bucket: row.bucket as TerminalBucket,
    bondingPct: row.bondingPct,
  }));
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
    // The creator's chat choice rides on the launch (serializeForCard →
    // FakeSigmaLaunch.chatEnabled); only an explicit false turns the row's
    // community card into the no-chat "Community page" link — absent is on.
    ...(launch.chatEnabled === false ? { communityChatEnabled: false } : {}),
    bucket,
    bondingPct,
    vol5mUsd,
    trades: range(mint, 111, bucket === "new" ? 12 : 240, isGrad ? 64_000 : 9_500),
    // buildEntry is the SEEDED builder — reached only for the fixture board
    // or with the viewer's demo switch on (terminalEntryFromLaunch), so the
    // engagement seeds run with demo = true.
    diamonds: seedDiamonds(mint, true),
    hearts: seedHearts(mint, true),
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
    // ⚠️ REAL FLAGS ONLY. These were five `unit(mint, …) > threshold` rolls —
    // a token wore a Golden Hour clock or a Big Red target because its mint
    // hashed above 0.7, and the SAME mint could roll differently from the
    // flags the DB actually held, so the board, the cue card and the trading
    // view disagreed about which contract a token launched on. The flags come
    // off the launch object now (serializeForCard carries them; a fixture
    // sets them explicitly) and default to FALSE / absent — which the badge
    // resolver reads as PLAIN, no contract glyph: the truth for a legacy row
    // that recorded no split, no Gold and no Big Red (T4).
    features: featuresFromLaunch(launch),
    twitterUrl: launch.socials?.twitter,
  };
}

/** The launch object as the serializer and the fixture tables shape it: the
 *  base FakeSigmaLaunch plus the REAL contract flags LaunchCardData carries
 *  (`features`, `quoteAssetKey`). Structural rather than importing
 *  LaunchCardData so a fixture row with no flags still typechecks. */
type LaunchWithFlags = FakeSigmaLaunch & {
  features?: {
    teamBps?: number;
    devBps?: number;
    holdersBps?: number;
    gold?: boolean;
    bigRed?: boolean;
    goldenHour?: boolean;
    tokenizedAgent?: boolean;
    marketing?: boolean;
    pairUsdc?: boolean;
    nftPegged?: boolean;
  };
  quoteAssetKey?: string | null;
};

/** The mock tokens pegged to an NFT collection — what the marketplace's
 *  "Trending NFTs" rail and the 404 Collections section rank over. The peg
 *  is not in the launch data model yet, so this is a FIXTURE: an explicit
 *  list, never a hash roll (the real-flags rule, verify-badges §3: no
 *  feature derives from the mint hash — the board, the cue card and the
 *  trading view must agree). The 13 tickers main's `unit(mint, 341) > 0.7`
 *  roll (7e12c498, 2026-10-08) selected over the 46 board tokens (6 fair +
 *  40 demo rows), frozen here so the set is reproducible. The live board
 *  (mapApiTokenToEntry) derives no peg, so a live rail ranks empty — the
 *  honest answer until the peg ships. */
const NFT_PEGGED_FIXTURES: ReadonlySet<string> = new Set([
  "MICHI2", "GRUMPY", "ALCH", "MOODENG", "FWOG", "MYRO", "BODEN",
  "SC", "PIPPIN", "GOAT", "GIGA", "ZEREBRO", "CHILLGUY",
]);

/** Fold the launch's real flags into the entry's feature object. Every
 *  absent flag is false and an absent split stays absent (the legacy
 *  reading — never a default of zeros, which would be a split that pays
 *  nobody); `tokenizedAgent` also honours the fixture-era top-level field the
 *  base FakeSigmaLaunch type still carries. */
export function featuresFromLaunch(launch: FakeSigmaLaunch): TerminalEntry["features"] {
  const l = launch as LaunchWithFlags;
  const f = l.features;
  return {
    teamBps: typeof f?.teamBps === "number" ? f.teamBps : undefined,
    devBps: typeof f?.devBps === "number" ? f.devBps : undefined,
    holdersBps: typeof f?.holdersBps === "number" ? f.holdersBps : undefined,
    bigRed: Boolean(f?.bigRed),
    goldenHour: Boolean(f?.goldenHour),
    gold: Boolean(f?.gold),
    marketing: Boolean(f?.marketing),
    tokenizedAgent: Boolean(launch.tokenizedAgent) || Boolean(f?.tokenizedAgent),
    pairUsdc: Boolean(f?.pairUsdc),
    quoteAssetKey: l.quoteAssetKey ?? null,
    // Explicit on the launch, else the fixture list; absent otherwise.
    nftPegged: f?.nftPegged ?? (NFT_PEGGED_FIXTURES.has(launch.ticker) ? true : undefined),
  };
}

/** An entry for a REAL launch with nothing indexed behind it: only the
 *  fields the launch itself carries, every derived metric an unmeasured
 *  placeholder (0 / [] / null — the same placeholders /api/terminal/board
 *  answers for what it has not indexed) and `unindexed` set so a surface
 *  renders "—" instead of the number. Never hash-seeded. */
function unindexedEntry(
  launch: FakeSigmaLaunch,
  presetBucket: TerminalBucket
): TerminalEntry {
  // The raise fill the launch actually reports (a presale's raisedSol against
  // its own target); graduated is 100; anything else is unknown → null.
  const bondingPct =
    launch.phase === "graduated" || presetBucket === "graduated"
      ? 100
      : launch.raisedSol != null && launch.graduationSol > 0
        ? Math.max(0, Math.min(100, (launch.raisedSol / launch.graduationSol) * 100))
        : null;
  const devWalletAddress = launch.creatorWallet ?? "";
  return {
    launch,
    ...(launch.chatEnabled === false ? { communityChatEnabled: false } : {}),
    bucket: presetBucket,
    bondingPct,
    vol5mUsd: 0,
    trades: 0,
    // No creator diamond balance is indexed; hearts only when the launch
    // carries an explicit count (a real row's heartCount is null → 0).
    diamonds: 0,
    hearts: launch.heartCount ?? 0,
    insiderPct: 0,
    devWallet: devWalletAddress
      ? `${devWalletAddress.slice(0, 4)}…${devWalletAddress.slice(-4)}`
      : "—",
    devWalletAddress,
    retweets: 0,
    comments: 0,
    topHolders: [],
    top10Pct: 0,
    // Written and never read (see SOL_USD_FALLBACK in src/lib/terminal/
    // source.ts); 0 rather than a price at an invented SOL rate.
    priceSol: 0,
    proHolders: 0,
    snipers: 0,
    bundlePct: 0,
    views: 0,
    creatorFollowers: 0,
    creatorFollowing: 0,
    devMigrated: launch.phase === "graduated",
    // Dev-wallet trade tracking is not indexed (the board route says the same).
    devSoldAgoMin: null,
    devPositionAgoMin: 0,
    // Unknown whether a Community row exists — hide the chip rather than
    // claim one (absent community = no chip, per the field's contract).
    hasCommunity: false,
    communityMembers: 0,
    communityMinHold: 0,
    priceSeries:
      launch.chartSeries.length > 1
        ? launch.chartSeries
        : Array.from({ length: 24 }, () => 0.5),
    userLiquidityUsd: 0,
    features: featuresFromLaunch(launch),
    twitterUrl: launch.socials?.twitter,
    unindexed: true,
  };
}

/** Build a board TerminalEntry from any FakeSigmaLaunch (e.g. a pre-sale)
 *  so it can be ranked + rendered in the trending carousel. Defaults the
 *  bucket to "new" (pre-sales are early-stage).
 *
 *  `demo` is the viewer's demo switch (useDemoMode()), REQUIRED so a caller
 *  cannot forget it. ON: today's hash-seeded metrics. OFF: the launch's own
 *  fields only (unindexedEntry) — a real token never wears an invented dev
 *  wallet, holder split, follower count or "your LP" figure. */
export function terminalEntryFromLaunch(
  launch: FakeSigmaLaunch,
  demo: boolean,
  bucket: TerminalBucket = "new"
): TerminalEntry {
  return demo ? buildEntry(launch, bucket) : unindexedEntry(launch, bucket);
}

/* ── Public board API ──────────────────────────────────────────── */

// Real fair-launch tokens get folded into the board so they read with
// authentic data (and their click opens their real detail modal). Big
// caps land in Graduated, the rest in Mid.
//
// FIXTURE DATA, built LAZILY on first use rather than at import (it used to
// be a module-scope constant): the board is viewer-independent, but nothing
// should run the seeders for a viewer who never reaches a fixture surface.
// Every reader of the fixture board is itself gated (useTerminalColumns'
// mock leg, the demo-only callers of terminalColumns, the Fast Buy mock
// detector), so this memo is never consulted to render a switch-off view.
let allEntriesMemo: TerminalEntry[] | null = null;
function allEntries(): TerminalEntry[] {
  if (allEntriesMemo) return allEntriesMemo;
  const realFair = FAKE_SIGMA_LAUNCHES.filter((l) => l.kind === "fair");
  allEntriesMemo = [
    ...realFair.map((l) =>
      buildEntry(l, l.marketCapUsd >= 500_000_000 ? "graduated" : "mid")
    ),
    ...poolSpecs().map((s) => buildEntry(s.launch, s.bucket, s.bondingPct ?? undefined)),
  ];
  return allEntriesMemo;
}

/** The FIXTURE board — every caller reaches it only behind the viewer's
 *  demo switch (or the mock data source ANDed with it).
 *  All board entries grouped into the three lifecycle columns, sorted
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
  for (const e of allEntries()) cols[e.bucket].push(e);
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
 *  fetch + `mapApiTokenToEntry`.
 *
 *  Two kinds of caller. As the Fast Buy mock DETECTOR (`!== null`) it stays
 *  ungated — a fixture mint must never reach a real buy, whatever the
 *  switch. A caller that RENDERS the entry it returns (a ?token= deep link,
 *  a watchlist row) is showing fixture content and checks the viewer's demo
 *  switch first. */
export function getTerminalEntryByMint(mint: string): TerminalEntry | null {
  return allEntries().find((e) => e.launch.mint === mint) ?? null;
}

export const TERMINAL_BUCKET_LABELS: Record<TerminalBucket, string> = {
  new: "New",
  mid: "Rising",
  graduated: "Graduated",
};
