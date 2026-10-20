// demoLaunches — THE CANONICAL DEMO MARKET REGISTRY.
//
// WHY THIS FILE EXISTS
// --------------------
// The demo database is frozen and empty: /api/terminal/board returns
// `{ tokens: [] }`, `prisma.tokenLaunch.findMany()` returns `[]`, and every
// Terminal surface therefore renders its empty state. Meanwhile three
// SEPARATE fixture layers already existed and DISAGREED with each other for
// the same ticker:
//
//   • FAKE_SIGMA_LAUNCHES (components/launchpad/fakeLaunches.ts) — the
//     canonical ten (GOAT / WIF / BONK / FWOG / MOODENG / MICHI + four
//     pre-sales). Hand-written market caps. THE source of truth.
//   • terminalData.ts POOL — 22 board-only tokens whose market cap, price
//     and 24h change were derived from a hash of the mint.
//   • dexScreenerData.ts — 50 screener rows whose market cap, price and 24h
//     change were derived from a hash of the TICKER.
//
// So $POPCAT was a $412M token on the board and a $77M token on the DEX tab,
// $BONK wore 🐕 on its cue card and 🔨 in the screener, and $SC was
// "Smoking Chicken" in one place and "Shadow Council" in another. That is
// exactly the class of contradiction that reads as broken on a projector.
//
// This module is now the ONE table. Every ticker's identity (name, emoji,
// mint, creator) and market (price, 24h change, market cap, 24h volume,
// holders) is written down ONCE here, and the board + screener both resolve
// through it. Change a number here and it moves everywhere at once.
//
// THE DEMO SWITCH
// ---------------
// The ROWS are inert data — importing this module renders nothing. The two
// list builders (`demoFairLaunches` / `demoPresales`) take a REQUIRED `demo`
// — the viewer's switch (getDemoMode() on the server, useDemoMode() on the
// client) — and return `[]` when it is false; a consumer that reads the
// registry directly checks the switch first (see
// `canonicalMarketForTicker`'s contract note). With the switch off (always,
// on a build without NEXT_PUBLIC_DEMO_MODE) the app renders its honest
// empty states.
//
// COHERENCE RULES — do not break these:
//   • FAKE_SIGMA_LAUNCHES ALWAYS WINS. `canonicalMarketForTicker` checks it
//     first, so the ten canonical rows can never be shadowed by a row here.
//     Never copy a canonical market cap into this table; look it up.
//   • The market caps here are also what the callout ledger in
//     src/lib/mock-content.ts divides against (`fixtureMcap`). Moving a cap
//     for WIF or BONK moves every "42.3×" on screen — which is the point.
//   • Personas come from the canonical cohort in src/lib/mock-content.ts.
//     Same @handle = same person on the feed, the board and the token page.
//   • Tickers used by the /trenches-preview review harness (YEET, GLIZZY,
//     FOMO, NAP, RATIO, SNIPE, DRIP, TURBO, VIBES, OWL, MOG, PEPE2, DOGE2,
//     LUNA9) are DELIBERATELY ABSENT — that route injects its own board via
//     `boardColumnsOverride` and would contradict this table.

import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";

/* ── Types ─────────────────────────────────────────────────────────── */

export type DemoBucket = "new" | "mid" | "graduated";

export interface DemoMarketRow {
  ticker: string;
  name: string;
  emoji: string;
  /** Creator handle (no @). Canonical cohort handles where the token is a
   *  Sigma-native launch; project handles for the meme majors. */
  creator: string;
  bucket: DemoBucket;
  /** Last trade price, USD. Kept consistent with marketCapUsd at a ~1B
   *  circulating supply, which is the launchpad's default mint size. */
  priceUsd: number;
  change24h: number;
  marketCapUsd: number;
  volumeUsd24h: number;
  holders: number;
  /** Age at render time, in minutes. New tokens are minutes old, risers
   *  hours, graduates days — so the board's age column reads like a real
   *  lifecycle instead of a flat list. */
  ageMin: number;
  /** Bonding-curve fill 0–100. Graduated rows are always 100. */
  bondingPct: number;
  /** All-time-high price. Always ≥ priceUsd. */
  athUsd: number;
  isLive?: boolean;
  liveMode?: "video" | "audio";
  twitter?: string;
}

const HOUR = 60;
const DAY = 24 * HOUR;

/* ── The table ─────────────────────────────────────────────────────── */
//
// Ordering is cosmetic (every consumer re-sorts); grouped by lifecycle so
// the spread of caps / ages / bonding fills is easy to read and tune.

export const DEMO_MARKET_ROWS: DemoMarketRow[] = [
  /* ── GRADUATED — days old, migrated off the curve, calmer moves ───── */
  { ticker: "PNUT",     name: "Peanut the Squirrel", emoji: "🐿️", creator: "pnutarmy",     bucket: "graduated", priceUsd: 1.24,      change24h: 18.6,  marketCapUsd: 1_240_000_000, volumeUsd24h: 96_400_000, holders: 168_400, ageMin: 12 * DAY, bondingPct: 100, athUsd: 2.61 },
  { ticker: "POPCAT",   name: "Popcat",              emoji: "😺", creator: "popcatsol",    bucket: "graduated", priceUsd: 0.94,      change24h: -4.8,  marketCapUsd: 940_000_000,   volumeUsd24h: 61_200_000, holders: 121_800, ageMin: 16 * DAY, bondingPct: 100, athUsd: 2.08 },
  { ticker: "SPX",      name: "SPX6900",             emoji: "📈", creator: "spx6900dao",   bucket: "graduated", priceUsd: 0.78,      change24h: 21.4,  marketCapUsd: 780_000_000,   volumeUsd24h: 44_100_000, holders: 96_500,  ageMin: 26 * DAY, bondingPct: 100, athUsd: 1.42 },
  { ticker: "FARTCOIN", name: "Fartcoin",            emoji: "💨", creator: "fartlabs",     bucket: "graduated", priceUsd: 0.69,      change24h: -7.2,  marketCapUsd: 690_000_000,   volumeUsd24h: 71_800_000, holders: 112_400, ageMin: 11 * DAY, bondingPct: 100, athUsd: 1.87 },
  { ticker: "GIGA",     name: "Gigachad",            emoji: "💪", creator: "gigachadhq",   bucket: "graduated", priceUsd: 0.612,     change24h: 9.3,   marketCapUsd: 612_000_000,   volumeUsd24h: 38_700_000, holders: 88_600,  ageMin: 9 * DAY,  bondingPct: 100, athUsd: 0.94 },
  { ticker: "AI16Z",    name: "ai16z",               emoji: "🤖", creator: "junodelta",    bucket: "graduated", priceUsd: 0.512,     change24h: 12.8,  marketCapUsd: 512_000_000,   volumeUsd24h: 33_400_000, holders: 64_700,  ageMin: 14 * DAY, bondingPct: 100, athUsd: 1.14, isLive: true, liveMode: "video" },
  { ticker: "CHILLGUY", name: "Just a chill guy",    emoji: "🐕", creator: "chillguy",     bucket: "graduated", priceUsd: 0.428,     change24h: 34.2,  marketCapUsd: 428_000_000,   volumeUsd24h: 52_900_000, holders: 74_300,  ageMin: 7 * DAY,  bondingPct: 100, athUsd: 0.63 },
  { ticker: "ZEREBRO",  name: "Zerebro",             emoji: "🧠", creator: "kirawave",     bucket: "graduated", priceUsd: 0.318,     change24h: -16.9, marketCapUsd: 318_000_000,   volumeUsd24h: 21_600_000, holders: 47_100,  ageMin: 19 * DAY, bondingPct: 100, athUsd: 0.88 },
  { ticker: "MEW",      name: "cat in a dogs world", emoji: "🐈", creator: "mewcatsol",    bucket: "graduated", priceUsd: 0.244,     change24h: 5.4,   marketCapUsd: 244_000_000,   volumeUsd24h: 17_200_000, holders: 58_900,  ageMin: 23 * DAY, bondingPct: 100, athUsd: 0.51 },
  { ticker: "RETARDIO", name: "Retardio",            emoji: "🤪", creator: "retardiocult", bucket: "graduated", priceUsd: 0.186,     change24h: -11.4, marketCapUsd: 186_000_000,   volumeUsd24h: 14_800_000, holders: 41_200,  ageMin: 21 * DAY, bondingPct: 100, athUsd: 0.44 },
  { ticker: "MUMU",     name: "Mumu the Bull",       emoji: "🐂", creator: "mumubull",     bucket: "graduated", priceUsd: 0.152,     change24h: 6.7,   marketCapUsd: 152_000_000,   volumeUsd24h: 9_600_000,  holders: 33_900,  ageMin: 18 * DAY, bondingPct: 100, athUsd: 0.37 },
  { ticker: "BOME",     name: "Book of Meme",        emoji: "📖", creator: "bookofmeme",   bucket: "graduated", priceUsd: 0.118,     change24h: -2.1,  marketCapUsd: 118_000_000,   volumeUsd24h: 8_100_000,  holders: 29_600,  ageMin: 28 * DAY, bondingPct: 100, athUsd: 0.29 },

  /* ── RISING (mid curve) — hours old, climbing toward graduation ───── */
  // Bonding fills deliberately step 50 → 100 so the card's green perimeter
  // trace is visible at every stage of the back half of the curve.
  { ticker: "GRIFFAIN", name: "Griffain",            emoji: "🦅", creator: "griffainai",   bucket: "mid", priceUsd: 0.0242,   change24h: 118.4, marketCapUsd: 24_200_000, volumeUsd24h: 11_400_000, holders: 18_900, ageMin: 31 * HOUR, bondingPct: 50, athUsd: 0.0311 },
  { ticker: "SLERF",    name: "Slerf",               emoji: "🦥", creator: "slerfsol",     bucket: "mid", priceUsd: 0.0181,   change24h: 46.2,  marketCapUsd: 18_100_000, volumeUsd24h: 6_900_000,  holders: 15_400, ageMin: 27 * HOUR, bondingPct: 54, athUsd: 0.0224 },
  { ticker: "SWARMS",   name: "Swarms",              emoji: "🐝", creator: "ashbuilds",    bucket: "mid", priceUsd: 0.0142,   change24h: -18.7, marketCapUsd: 14_200_000, volumeUsd24h: 4_100_000,  holders: 11_800, ageMin: 22 * HOUR, bondingPct: 58, athUsd: 0.0296 },
  { ticker: "ELIZA",    name: "Eliza",               emoji: "👩‍💻", creator: "leofounder",   bucket: "mid", priceUsd: 0.0119,   change24h: 74.9,  marketCapUsd: 11_900_000, volumeUsd24h: 5_600_000,  holders: 9_700,  ageMin: 19 * HOUR, bondingPct: 62, athUsd: 0.0141, isLive: true, liveMode: "audio" },
  { ticker: "BODEN",    name: "Jeo Boden",           emoji: "🇺🇸", creator: "bodengang",    bucket: "mid", priceUsd: 0.0094,   change24h: -26.3, marketCapUsd: 9_400_000,  volumeUsd24h: 3_200_000,  holders: 8_900,  ageMin: 30 * HOUR, bondingPct: 66, athUsd: 0.0261 },
  { ticker: "ARC",      name: "AI Rig Complex",      emoji: "🛰️", creator: "arcagents",    bucket: "mid", priceUsd: 0.0081,   change24h: 39.1,  marketCapUsd: 8_100_000,  volumeUsd24h: 2_900_000,  holders: 7_600,  ageMin: 16 * HOUR, bondingPct: 70, athUsd: 0.0104 },
  { ticker: "WEN",      name: "Wen",                 emoji: "🐱", creator: "wendao",       bucket: "mid", priceUsd: 0.0067,   change24h: 12.6,  marketCapUsd: 6_700_000,  volumeUsd24h: 1_800_000,  holders: 6_400,  ageMin: 24 * HOUR, bondingPct: 75, athUsd: 0.0142 },
  { ticker: "MANEKI",   name: "Maneki",              emoji: "🐱", creator: "manekicat",    bucket: "mid", priceUsd: 0.0054,   change24h: 88.3,  marketCapUsd: 5_400_000,  volumeUsd24h: 2_600_000,  holders: 5_800,  ageMin: 13 * HOUR, bondingPct: 79, athUsd: 0.0061 },
  { ticker: "PONKE",    name: "Ponke",               emoji: "🐵", creator: "ponkesol",     bucket: "mid", priceUsd: 0.0041,   change24h: -9.4,  marketCapUsd: 4_100_000,  volumeUsd24h: 1_240_000,  holders: 4_900,  ageMin: 21 * HOUR, bondingPct: 84, athUsd: 0.0088 },
  { ticker: "MYRO",     name: "Myro",                emoji: "🐶", creator: "myrodog",      bucket: "mid", priceUsd: 0.0033,   change24h: 24.8,  marketCapUsd: 3_300_000,  volumeUsd24h: 980_000,    holders: 4_200,  ageMin: 18 * HOUR, bondingPct: 88, athUsd: 0.0049 },
  { ticker: "SC",       name: "Shadow Council",      emoji: "🌑", creator: "shadowcouncil",bucket: "mid", priceUsd: 0.0026,   change24h: 141.7, marketCapUsd: 2_600_000,  volumeUsd24h: 1_640_000,  holders: 3_600,  ageMin: 9 * HOUR,  bondingPct: 92, athUsd: 0.0029 },
  { ticker: "BILLY",    name: "Billy",               emoji: "🐐", creator: "billygoat",    bucket: "mid", priceUsd: 0.0019,   change24h: 7.2,   marketCapUsd: 1_900_000,  volumeUsd24h: 620_000,    holders: 3_100,  ageMin: 26 * HOUR, bondingPct: 95, athUsd: 0.0034 },
  { ticker: "PIPPIN",   name: "Pippin",              emoji: "🦄", creator: "ariascout",    bucket: "mid", priceUsd: 0.0014,   change24h: 62.4,  marketCapUsd: 1_400_000,  volumeUsd24h: 710_000,    holders: 2_400,  ageMin: 7 * HOUR,  bondingPct: 98, athUsd: 0.0016 },
  { ticker: "HARAM",    name: "Harambe",             emoji: "🦍", creator: "harambecto",   bucket: "mid", priceUsd: 0.0009,   change24h: -14.1, marketCapUsd: 900_000,    volumeUsd24h: 264_000,    holders: 1_800,  ageMin: 33 * HOUR, bondingPct: 100, athUsd: 0.0021 },

  /* ── NEW — minutes old, micro caps, violent moves ─────────────────── */
  { ticker: "MOONPIG",  name: "Moon Pig",            emoji: "🐷", creator: "moonpighq",    bucket: "new", priceUsd: 0.00048,  change24h: 284.6, marketCapUsd: 480_000, volumeUsd24h: 612_000, holders: 1_420, ageMin: 84,  bondingPct: 44, athUsd: 0.00052 },
  { ticker: "TOASTY",   name: "Toasty",              emoji: "🍞", creator: "toastydao",    bucket: "new", priceUsd: 0.00041,  change24h: 166.2, marketCapUsd: 410_000, volumeUsd24h: 388_000, holders: 1_180, ageMin: 71,  bondingPct: 38, athUsd: 0.00044 },
  { ticker: "SIGGY",    name: "Siggy",               emoji: "🦔", creator: "shippingdaily",bucket: "new", priceUsd: 0.00034,  change24h: 92.8,  marketCapUsd: 340_000, volumeUsd24h: 296_000, holders: 940,  ageMin: 58,  bondingPct: 31, athUsd: 0.00037, isLive: true, liveMode: "video" },
  { ticker: "DEGENAI",  name: "Degen Spartan AI",    emoji: "⚔️", creator: "tobimakes",    bucket: "new", priceUsd: 0.00029,  change24h: -38.4, marketCapUsd: 290_000, volumeUsd24h: 214_000, holders: 810,  ageMin: 66,  bondingPct: 29, athUsd: 0.00061 },
  { ticker: "WAFFLES",  name: "Waffles",             emoji: "🧇", creator: "wafflesfren",  bucket: "new", priceUsd: 0.00024,  change24h: 118.9, marketCapUsd: 240_000, volumeUsd24h: 196_000, holders: 720,  ageMin: 47,  bondingPct: 25, athUsd: 0.00026 },
  { ticker: "NYAN",     name: "Nyan Redux",          emoji: "🌈", creator: "nyanredux",    bucket: "new", priceUsd: 0.00019,  change24h: 54.1,  marketCapUsd: 190_000, volumeUsd24h: 142_000, holders: 610,  ageMin: 41,  bondingPct: 28, athUsd: 0.00021 },
  { ticker: "TANK",     name: "AgentTank",           emoji: "🛡️", creator: "ronanmint",    bucket: "new", priceUsd: 0.00016,  change24h: -22.7, marketCapUsd: 160_000, volumeUsd24h: 98_000,  holders: 540,  ageMin: 38,  bondingPct: 21, athUsd: 0.00029 },
  { ticker: "MICHI2",   name: "Michi Reborn",        emoji: "😼", creator: "michireborn",  bucket: "new", priceUsd: 0.00013,  change24h: 312.5, marketCapUsd: 130_000, volumeUsd24h: 188_000, holders: 470,  ageMin: 29,  bondingPct: 19, athUsd: 0.00014 },
  { ticker: "ALCH",     name: "Alchemist AI",        emoji: "⚗️", creator: "alchemistai",  bucket: "new", priceUsd: 0.000098, change24h: 41.3,  marketCapUsd: 98_000,  volumeUsd24h: 64_000,  holders: 380,  ageMin: 24,  bondingPct: 16, athUsd: 0.00011 },
  { ticker: "DUKO",     name: "Duko",                emoji: "🐕‍🦺", creator: "dukosol",      bucket: "new", priceUsd: 0.000074, change24h: -47.2, marketCapUsd: 74_000,  volumeUsd24h: 41_000,  holders: 290,  ageMin: 21,  bondingPct: 15, athUsd: 0.00016 },
  { ticker: "GRUMPY",   name: "Grumpy Frog",         emoji: "🐸", creator: "grumpyfrog",   bucket: "new", priceUsd: 0.000058, change24h: 74.6,  marketCapUsd: 58_000,  volumeUsd24h: 36_000,  holders: 210,  ageMin: 16,  bondingPct: 12, athUsd: 0.000062 },
  { ticker: "ZOOMER",   name: "Zoomer",              emoji: "🛹", creator: "zoomergang",   bucket: "new", priceUsd: 0.000042, change24h: 128.4, marketCapUsd: 42_000,  volumeUsd24h: 51_000,  holders: 164,  ageMin: 11,  bondingPct: 10, athUsd: 0.000045 },
  { ticker: "KWANT",    name: "Kwant",               emoji: "📊", creator: "kwantlabs",    bucket: "new", priceUsd: 0.000031, change24h: -19.8, marketCapUsd: 31_000,  volumeUsd24h: 22_000,  holders: 118,  ageMin: 8,   bondingPct: 8,  athUsd: 0.000044 },
  { ticker: "VINE",     name: "Vine",                emoji: "📹", creator: "vinerevival",  bucket: "new", priceUsd: 0.000018, change24h: 208.3, marketCapUsd: 18_000,  volumeUsd24h: 27_000,  holders: 74,   ageMin: 4,   bondingPct: 5,  athUsd: 0.000019 },
];

/* ── Pre-sales ─────────────────────────────────────────────────────── */

export interface DemoPresaleRow {
  ticker: string;
  name: string;
  emoji: string;
  tagline: string;
  creator: string;
  raisedSol: number;
  holders: number;
  ageMin: number;
  isLive?: boolean;
  liveMode?: "video" | "audio";
  twitter?: string;
  website?: string;
}

/** Extra Sigma Pre-sales, ON TOP of the four canonical PUMP_MAX rows in
 *  FAKE_SIGMA_LAUNCHES (RAKEN / NEBL / PYR / HALCY — never duplicated
 *  here). All target the fixed 1000 SOL raise the program enforces. */
export const DEMO_PRESALE_ROWS: DemoPresaleRow[] = [
  { ticker: "AURUM", name: "Aurum Reserve",   emoji: "🏛️", tagline: "Tokenized treasury yield, settled on Solana.",             creator: "leofounder",   raisedSol: 868, holders: 2_140, ageMin: 4 * DAY,  website: "https://aurum.reserve" },
  { ticker: "VELO",  name: "Velocity Labs",   emoji: "⚡", tagline: "Sub-second orderbook infrastructure for Sigma markets.",   creator: "ashbuilds",    raisedSol: 641, holders: 1_690, ageMin: 3 * DAY,  isLive: true, liveMode: "audio" },
  { ticker: "KELP",  name: "Kelp Finance",    emoji: "🌿", tagline: "Restaking vaults with creator-fee passthrough.",           creator: "junodelta",    raisedSol: 517, holders: 1_320, ageMin: 2 * DAY },
  { ticker: "OBSID", name: "Obsidian Index",  emoji: "⬛", tagline: "One-click index of the top 20 Sigma launches.",            creator: "ariascout",    raisedSol: 402, holders: 1_048, ageMin: 5 * DAY },
  { ticker: "SOLAR", name: "Solaris Compute", emoji: "☀️", tagline: "GPU marketplace paid in SOL. Presale funds the first rack.", creator: "shippingdaily", raisedSol: 268, holders: 774, ageMin: 30 * HOUR, isLive: true, liveMode: "video" },
  { ticker: "TIDE",  name: "Tidepool",        emoji: "🌊", tagline: "Automated LP rebalancing for concentrated Sigma pools.",   creator: "kirawave",     raisedSol: 121, holders: 486, ageMin: 14 * HOUR },
];

/* ── Deterministic mint synthesis ──────────────────────────────────── */
//
// Mints look like production Sigma mints: base58 alphabet (no 0 O I l),
// 44 chars, suffixed "sigma". Derived from the ticker so a token keeps the
// same contract address across renders, reloads and every surface.

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function hash32(s: string, salt: number): number {
  let h = salt >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable 44-char base58-looking mint for a demo ticker, ending "sigma". */
export function demoMintForTicker(ticker: string): string {
  let out = "";
  for (let i = 0; i < 39; i++) {
    out += BASE58[hash32(ticker, 7 + i * 31) % BASE58.length];
  }
  return `${out}sigma`;
}

/* ── Row → FakeSigmaLaunch ─────────────────────────────────────────── */

/** Wall-clock anchor for `ageMin`. Read once per module load so every row's
 *  `launchedAt` is stamped off ONE clock — otherwise two cards rendered a
 *  second apart would disagree about which token is newer. */
const MOUNT_NOW = Date.now();

const TAGLINES: Record<DemoBucket, string> = {
  new: "Fresh mint, bonding live. Community-run from block one.",
  mid: "Climbing the curve. Holders eating, liquidity locked.",
  graduated: "Graduated off the curve and trading on the Sigma AMM.",
};

export function demoRowToLaunch(row: DemoMarketRow): FakeSigmaLaunch {
  return {
    mint: demoMintForTicker(row.ticker),
    ticker: row.ticker,
    name: row.name,
    emoji: row.emoji,
    imageUrl: null,
    tagline: TAGLINES[row.bucket],
    creator: row.creator,
    kind: "fair",
    phase: row.bucket === "graduated" ? "graduated" : "live",
    priceUsd: row.priceUsd,
    change24h: row.change24h,
    marketCapUsd: row.marketCapUsd,
    volumeUsd24h: row.volumeUsd24h,
    athUsd: row.athUsd,
    holders: row.holders,
    // THE DEMO COHORT'S CURVE POSITION. This was `null`, which left every
    // demo creator token with no raise at all — and that is a fixture gap,
    // not honesty: a LIVE fair launch sits on a bonding curve by definition,
    // and this same object already carries a fabricated price, market cap,
    // 24h volume, holder count and ATH. The null was simply the one field
    // nobody had filled in.
    //
    // It matters now because the dock's token header reads `raisedSol` for
    // its bonding-curve tile (founder 2026-08-06). That tile correctly
    // refuses to invent a number, so with the fixture empty the feature was
    // dark on every row of the Creators tab — implemented but unobservable.
    //
    // The value is THIS TABLE'S OWN `bondingPct`, which every row already
    // declares ("Bonding-curve fill 0–100"), converted into SOL against the
    // same target on the next line — which is now 85, Solana's real
    // GRADUATION_SOL_THRESHOLD. It was 116, a figure neither chain has ever
    // used and one that two other files in this repo explicitly warn against
    // reintroducing; both halves move together or the row contradicts itself,
    // which is the exact class this comment already existed to prevent. Deliberately NOT seededBondingPct(mint)
    // — that hash would have produced a second, different curve figure for the
    // same ticker, which is exactly the contradiction class this file's header
    // exists to stamp out ("$POPCAT was a $412M token on the board and a $77M
    // token on the DEX tab"). One table, one number.
    //
    // Graduated rows stay null: they have finished the curve, and the dock's
    // tile hides on them by design.
    //
    // ⚠️ DEMO-ONLY. Every list builder in this file returns [] unless the
    // caller passes the viewer's demo switch, and a live query with rows wins
    // over it, so nothing here can reach a real token.
    raisedSol:
      row.bucket === "graduated"
        ? null
        : Math.round((row.bondingPct / 100) * 85 * 100) / 100,
    graduationSol: 85,
    chartSeries: [],
    launchedAt: new Date(MOUNT_NOW - row.ageMin * 60_000).toISOString(),
    socials: { twitter: row.twitter ?? `https://twitter.com/${row.creator}` },
    isLive: row.isLive,
    liveMode: row.liveMode,
    activeStreamId: row.isLive ? `sigma-live-${row.ticker.toLowerCase()}` : undefined,
  };
}

export function demoPresaleRowToLaunch(row: DemoPresaleRow): FakeSigmaLaunch {
  return {
    mint: demoMintForTicker(`MAX${row.ticker}`),
    ticker: row.ticker,
    name: row.name,
    emoji: row.emoji,
    imageUrl: null,
    tagline: row.tagline,
    creator: row.creator,
    kind: "max",
    phase: "presale",
    // A pre-sale has no market yet — zeros, never a fabricated price.
    priceUsd: 0,
    change24h: 0,
    marketCapUsd: 0,
    volumeUsd24h: 0,
    holders: row.holders,
    raisedSol: row.raisedSol,
    graduationSol: 1000,
    chartSeries: [],
    launchedAt: new Date(MOUNT_NOW - row.ageMin * 60_000).toISOString(),
    socials: {
      twitter: row.twitter ?? `https://twitter.com/${row.creator}`,
      ...(row.website ? { website: row.website } : {}),
    },
    isLive: row.isLive,
    liveMode: row.liveMode,
    activeStreamId: row.isLive ? `sigma-live-${row.ticker.toLowerCase()}` : undefined,
  };
}

/* ── Lookups ───────────────────────────────────────────────────────── */

const ROW_BY_TICKER = new Map(DEMO_MARKET_ROWS.map((r) => [r.ticker, r]));

/**
 * THE coherence primitive. Resolves one ticker to the single agreed
 * identity + market, canonical rows first.
 *
 * CONTRACT: this reads inert fixture data and does NOT gate itself, so a
 * caller on a surface that renders with the viewer's demo switch OFF MUST
 * check the switch before applying the result. Callers that only ever run
 * inside a demo-gated path (today: the DEX screener's fixture universe,
 * buildDexRows(demo)) may read it directly.
 */
export interface CanonicalMarket {
  /** The chain this canonical pair trades on (founder 2026-08-24).
   *  Optional — absent lets the screener derive (Sigma → solana,
   *  external → seeded). A canonical row that states one wins. */
  /** Every chain a listed token can trade on — the two Sigma curves plus the
   *  four EVM chains an EXTERNAL DexScreener pair can carry. Widened
   *  2026-10-11: Ethereum and HyperEVM pairs used to collapse to `undefined`
   *  here and then to a SOLANA pill downstream (badgeChainFrom's fixture
   *  default) — Pepe on Ethereum wore a Solana graphic. */
  chain?: "solana" | "base" | "bnb" | "robinhood" | "ethereum" | "hyperevm";
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  creator: string;
  priceUsd: number;
  change24h: number;
  marketCapUsd: number;
  volumeUsd24h: number;
  holders: number;
  phase: FakeSigmaLaunch["phase"];
  /** Lifecycle column the board files this token under. Carried here so a
   *  second surface can't re-bucket the token off its own age hash and then
   *  contradict the board (a "New Pair" that the board calls Graduated). */
  bucket: DemoBucket;
  /** Age in minutes at module load — the same clock `launchedAt` is
   *  stamped from, so age readouts agree across surfaces. */
  ageMin: number;
  athUsd: number | null;
  isLive: boolean;
  liveMode: "video" | "audio" | null;
}

export function canonicalMarketForTicker(
  ticker: string
): CanonicalMarket | null {
  const canon = FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === ticker);
  if (canon) {
    return {
      mint: canon.mint,
      ticker: canon.ticker,
      name: canon.name,
      emoji: canon.emoji,
      creator: canon.creator,
      priceUsd: canon.priceUsd,
      change24h: canon.change24h,
      marketCapUsd: canon.marketCapUsd,
      volumeUsd24h: canon.volumeUsd24h,
      holders: canon.holders,
      phase: canon.phase,
      // Mirrors the board's own split for the canonical rows
      // (terminalData.ts REAL_FAIR: ≥$500M lands in Graduated).
      bucket:
        canon.phase === "graduated" || canon.marketCapUsd >= 500_000_000
          ? "graduated"
          : "mid",
      ageMin: Math.max(
        1,
        Math.round((MOUNT_NOW - Date.parse(canon.launchedAt)) / 60_000)
      ),
      athUsd: canon.athUsd ?? null,
      isLive: !!canon.isLive,
      liveMode: canon.liveMode ?? null,
    };
  }
  const row = ROW_BY_TICKER.get(ticker);
  if (!row) return null;
  return {
    mint: demoMintForTicker(row.ticker),
    ticker: row.ticker,
    name: row.name,
    emoji: row.emoji,
    creator: row.creator,
    priceUsd: row.priceUsd,
    change24h: row.change24h,
    marketCapUsd: row.marketCapUsd,
    volumeUsd24h: row.volumeUsd24h,
    holders: row.holders,
    phase: row.bucket === "graduated" ? "graduated" : "live",
    bucket: row.bucket,
    ageMin: row.ageMin,
    athUsd: row.athUsd,
    isLive: !!row.isLive,
    liveMode: row.liveMode ?? null,
  };
}

/* ── Demo list builders (the viewer's switch) ──────────────────────── */

/**
 * The full demo fair-launch cohort — the six canonical fair rows plus the
 * registry above, biggest cap first (the order /launchpad's own Prisma
 * query uses). EMPTY unless `demo`.
 */
export function demoFairLaunches(demo: boolean): FakeSigmaLaunch[] {
  if (!demo) return [];
  const canon = FAKE_SIGMA_LAUNCHES.filter((l) => l.kind === "fair");
  return [...canon, ...DEMO_MARKET_ROWS.map(demoRowToLaunch)].sort(
    (a, b) => b.marketCapUsd - a.marketCapUsd
  );
}

/**
 * The full demo pre-sale cohort — the four canonical PUMP_MAX rows plus the
 * six above, fullest raise first. EMPTY unless `demo`.
 */
export function demoPresales(demo: boolean): FakeSigmaLaunch[] {
  if (!demo) return [];
  const canon = FAKE_SIGMA_LAUNCHES.filter((l) => l.kind === "max");
  return [...canon, ...DEMO_PRESALE_ROWS.map(demoPresaleRowToLaunch)].sort(
    (a, b) => (b.raisedSol ?? 0) - (a.raisedSol ?? 0)
  );
}

/**
 * Real rows win, always. Only when the query came back empty AND the
 * viewer's demo switch is on does the demo cohort stand in — so a database
 * with one real launch shows that one launch, never a fixture wall on top
 * of it.
 */
export function withDemoFairLaunches(
  real: FakeSigmaLaunch[],
  demo: boolean
): FakeSigmaLaunch[] {
  return real.length > 0 ? real : demoFairLaunches(demo);
}

export function withDemoPresales(
  real: FakeSigmaLaunch[],
  demo: boolean
): FakeSigmaLaunch[] {
  return real.length > 0 ? real : demoPresales(demo);
}
