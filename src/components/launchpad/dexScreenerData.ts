// dexScreenerData — deterministic 50-row dataset for the DEX screener table.
//
// Every metric is seeded purely off the ticker hash, so a given ticker always
// produces the same row (stable across renders). Each row carries a synthesized
// FakeSigmaLaunch (so it flows through the existing social hooks — repost /
// quote / DM — and the token-view opener), plus screener metrics + an `isSigma`
// flag (no such flag exists in the real data, so we invent it ~60/40 here).

import type { FakeSigmaLaunch } from "./fakeLaunches";
import { DEMO_MODE } from "@/lib/demoMode";
import { canonicalMarketForTicker } from "@/lib/launchpad/demoLaunches";

export type DexSubTab =
  | "watchlist"
  | "newpairs"
  | "gainers"
  | "movers"
  | "allpairs";

export const DEX_SUBTABS: { key: DexSubTab; label: string }[] = [
  { key: "allpairs", label: "All Pairs" },
  { key: "newpairs", label: "New Pairs" },
  { key: "gainers", label: "Top Gainers" },
  { key: "movers", label: "Top Movers" },
  { key: "watchlist", label: "Watchlist" },
];

/** The chain a screener pair trades on (founder 2026-08-24: the row's
 *  far-left square is the chain's icon). Sigma launches are Solana by
 *  construction; external pairs seed across the four supported rails. */
export type DexChain = "solana" | "base" | "bnb" | "robinhood";

/** Chain icon assets — the founder-uploaded graphics under public/chains. */
export const DEX_CHAIN_META: Record<DexChain, { label: string; src: string }> = {
  solana: { label: "Solana", src: "/chains/solana.jpg" },
  base: { label: "Base", src: "/chains/base.png" },
  bnb: { label: "BNB Chain", src: "/chains/bnb.jpg" },
  robinhood: { label: "Robinhood Chain", src: "/chains/robinhood.jpg" },
};

const DEX_CHAINS: readonly DexChain[] = ["solana", "base", "bnb", "robinhood"];

/** Safe accessor for the chain plate.
 *
 *  DEX_CHAIN_META was being indexed directly at two call sites in
 *  DexScreener.tsx with no `?.` and no fallback, so a row carrying a chain
 *  outside this union was a runtime TypeError that killed the whole row.
 *  That is not hypothetical: `serialize.ts` stamps the SigmaChain vocabulary
 *  ("bsc") onto rows typed with this one ("bnb"), and the registry now has
 *  two chains this union has never heard of ("ethereum", "hyperevm").
 *
 *  Falling back to a neutral label beats crashing — an unknown chain should
 *  cost the reader an icon, not the listing. */
export function dexChainMeta(chain: string): { label: string; src: string | null } {
  const hit = (DEX_CHAIN_META as Record<string, { label: string; src: string }>)[
    chain
  ];
  return hit ?? { label: chain, src: null };
}

export interface DexRow {
  /** Synthesized launch — drives the social hooks + the token-view opener. */
  launch: FakeSigmaLaunch;
  isSigma: boolean;
  /** Where this pair trades. Sigma-launched rows are ALWAYS "solana"
   *  (Sigma's programs live there); non-Sigma external pairs seed a
   *  deterministic pick, the same grammar as isSigma/contract. */
  chain: DexChain;
  bucket: "new" | "mid" | "graduated";
  priceUsd: number;
  /** Performance windows (percent), DexScreener-style. */
  change5m: number;
  change1h: number;
  change6h: number;
  change24h: number;
  marketCapUsd: number;
  volumeUsd24h: number;
  /** Deterministic 24h transaction count — drives the second-nav TXNS total
   *  (scaled per the selected time range). */
  txns24h: number;
  liquidityUsd: number;
  holders: number;
  ageHours: number;
  diamonds: number;
  hearts: number;
  /** Reuses the Create Token vocabulary: one headline smart-contract perk
   *  (mutually exclusive, so the row's icon grid keeps a clean fixed shape)
   *  plus the pairing currency. */
  features: {
    contract: "goldenHour" | "cashback" | "agent" | null;
    pairUsdc: boolean;
  };
}

/** 50 unique tickers. Uniqueness is mandatory — the mint derives from the
 *  ticker, and duplicate mints would collide. */
const TICKERS: { ticker: string; name: string; emoji: string }[] = [
  { ticker: "GOAT", name: "Goatseus Maximus", emoji: "🐐" },
  { ticker: "WIF", name: "dogwifhat", emoji: "🐶" },
  { ticker: "BONK", name: "Bonk", emoji: "🔨" },
  { ticker: "MOODENG", name: "Moo Deng", emoji: "🦛" },
  { ticker: "FWOG", name: "Fwog", emoji: "🐸" },
  { ticker: "MICHI", name: "Michi", emoji: "🐱" },
  { ticker: "PNUT", name: "Peanut the Squirrel", emoji: "🐿️" },
  { ticker: "POPCAT", name: "Popcat", emoji: "😼" },
  { ticker: "GIGA", name: "Gigachad", emoji: "💪" },
  { ticker: "ZEREBRO", name: "Zerebro", emoji: "🧠" },
  { ticker: "AI16Z", name: "ai16z", emoji: "🤖" },
  { ticker: "GRIFFAIN", name: "Griffain", emoji: "🦅" },
  { ticker: "ACT", name: "Act I", emoji: "🎭" },
  { ticker: "LUCE", name: "Luce", emoji: "🕯️" },
  { ticker: "CHILLGUY", name: "Just a chill guy", emoji: "🐕" },
  { ticker: "RETARDIO", name: "Retardio", emoji: "🤪" },
  { ticker: "SIGMA", name: "Sigma Coin", emoji: "Σ" },
  { ticker: "PEPE", name: "Pepe on Sol", emoji: "🐸" },
  { ticker: "MEW", name: "cat in a dogs world", emoji: "🐈" },
  { ticker: "BODEN", name: "jeo boden", emoji: "🇺🇸" },
  { ticker: "SLERF", name: "Slerf", emoji: "🦥" },
  { ticker: "BOME", name: "Book of Meme", emoji: "📖" },
  { ticker: "WEN", name: "Wen", emoji: "❓" },
  { ticker: "MYRO", name: "Myro", emoji: "🐕‍🦺" },
  { ticker: "SAMO", name: "Samoyedcoin", emoji: "🐶" },
  { ticker: "FOXY", name: "Foxy", emoji: "🦊" },
  { ticker: "HARAM", name: "Harambe", emoji: "🦍" },
  { ticker: "DUKO", name: "Duko", emoji: "🐕" },
  { ticker: "PONKE", name: "Ponke", emoji: "🐵" },
  { ticker: "BILLY", name: "Billy", emoji: "🐐" },
  { ticker: "MANEKI", name: "Maneki", emoji: "🐱" },
  { ticker: "SPX", name: "SPX6900", emoji: "📈" },
  { ticker: "TREMP", name: "doland tremp", emoji: "🦅" },
  { ticker: "HABIBI", name: "Habibi", emoji: "🕌" },
  { ticker: "SC", name: "Shadow Council", emoji: "🌑" },
  { ticker: "NEIRO", name: "Neiro", emoji: "🐕" },
  { ticker: "GME", name: "GameStop on Sol", emoji: "🎮" },
  { ticker: "FARTCOIN", name: "Fartcoin", emoji: "💨" },
  { ticker: "ZACK", name: "Zack Morris", emoji: "📞" },
  { ticker: "VINE", name: "Vine", emoji: "📹" },
  { ticker: "TRUMP", name: "OFFICIAL TRUMP", emoji: "🇺🇸" },
  { ticker: "MELANIA", name: "Melania Meme", emoji: "💎" },
  { ticker: "ARC", name: "AI Rig Complex", emoji: "🛰️" },
  { ticker: "SWARMS", name: "Swarms", emoji: "🐝" },
  { ticker: "PIPPIN", name: "Pippin", emoji: "🦄" },
  { ticker: "DEGENAI", name: "Degen Spartan AI", emoji: "⚔️" },
  { ticker: "ELIZA", name: "Eliza", emoji: "👩‍💻" },
  { ticker: "ALCH", name: "Alchemist AI", emoji: "⚗️" },
  { ticker: "TANK", name: "AgentTank", emoji: "🛡️" },
  { ticker: "KWANT", name: "Kwant", emoji: "📊" },
];

const HANDLES = [
  "degenmike", "moonfarmer", "chartwizard", "gigabrain", "solsniper",
  "frogfather", "vibesonly", "earlybird", "tapeworm", "wagmiqueen",
  "papa_solana", "nightshade", "alphahunter", "exitliquidity", "pumpdetector",
];

/** Short marketing taglines — deliberately NOT name-derived so the name can be
 *  shown in full while the tagline truncates. */
const TAGLINES = [
  "Community-run meme, fair launched on Sigma",
  "No presale, no team allocation — pure momentum",
  "Backed by a cult following on Crypto Twitter",
  "Bonded fast and straight to the open market",
  "Degen-approved with locked liquidity",
  "Built different. Holders eating good.",
  "The people's coin — 100% community owned",
  "Trending across the timeline right now",
];

/** Sample banner media for the DEX profile-hover card. A deliberate mix of a
 *  still image, an animated GIF, and a short looping MP4 so the hover card
 *  demonstrates every media kind the launch-metadata backend now supports
 *  (image · gif · video). Seeded deterministically per row in makeRow(); rows
 *  that draw no banner exercise the handle-keyed gradient fallback instead.
 *  These are demo CDNs only — real launches carry creator-uploaded S3 URLs. */
const BANNER_SAMPLES: { url: string; type: "image" | "gif" | "video" }[] = [
  {
    url: "https://picsum.photos/seed/sigmadex/640/240",
    type: "image",
  },
  {
    url: "https://picsum.photos/seed/sigmabanner/640/240",
    type: "image",
  },
  {
    url: "https://upload.wikimedia.org/wikipedia/commons/2/2c/Rotating_earth_%28large%29.gif",
    type: "gif",
  },
  {
    url: "https://www.w3schools.com/html/mov_bbb.mp4",
    type: "video",
  },
];

/** Deterministic 32-bit hash. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h | 0);
}

/** Deterministic 0..1 from ticker + salt. */
function rnd(ticker: string, salt: string): number {
  return (hash(ticker + ":" + salt) % 1_000_000) / 1_000_000;
}

function makeRow(spec: { ticker: string; name: string; emoji: string }): DexRow {
  const t = spec.ticker;
  // ── Canonical alignment (DEMO_MODE only) ─────────────────────────────
  // 24 of the 50 tickers below ALSO appear on the Terminal board, the
  // trending rail and their own detail page. Those surfaces read the one
  // market table in src/lib/launchpad/demoLaunches.ts, while this file used
  // to hash its own market cap / price / change off the ticker — so $POPCAT
  // was a $940M token on the board and a $77M token here, and $BONK wore
  // 🐕 there and 🔨 here. In DEMO_MODE the canonical row wins outright
  // (identity, mint AND market), so a ticker reads identically everywhere.
  //
  // GATED because this universe is not demo-only: buildDexRows() also feeds
  // the shell top bar's watchlist + Live Spaces dropdown and the DEX boost
  // rail, none of which check the flag. With DEMO_MODE off `canon` stays
  // null and every row below is byte-identical to what it is today.
  const canon = DEMO_MODE ? canonicalMarketForTicker(t) : null;
  // Price: log-spread from ~$0.00002 to ~$45.
  const priceUsd =
    canon?.priceUsd ??
    +(0.00002 * Math.pow(10, rnd(t, "price") * 6.35)).toPrecision(3);
  // Market cap: $60k → ~$2.1B (log-spread).
  const marketCapUsd =
    canon?.marketCapUsd ??
    Math.round(60_000 * Math.pow(10, rnd(t, "mc") * 4.55));
  const volumeUsd24h =
    canon?.volumeUsd24h ??
    Math.round(marketCapUsd * (0.05 + rnd(t, "vol") * 0.85));
  // 24h transaction count ≈ volume / average trade size ($180–$3.2k, seeded).
  const avgTradeUsd = 180 + rnd(t, "avgtrade") * 3_000;
  const txns24h = Math.max(1, Math.round(volumeUsd24h / avgTradeUsd));
  const liquidityUsd = Math.round(marketCapUsd * (0.02 + rnd(t, "liq") * 0.11));
  const change24h =
    canon?.change24h ?? +(-50 + rnd(t, "chg") * 300).toFixed(1); // -50% .. +250%
  // Shorter windows trend smaller in magnitude than 24h.
  const change5m = +(-4 + rnd(t, "5m") * 9).toFixed(1); // -4% .. +5%
  const change1h = +(-11 + rnd(t, "1h") * 24).toFixed(1); // -11% .. +13%
  const change6h = +(-26 + rnd(t, "6h") * 58).toFixed(1); // -26% .. +32%
  const holders = canon?.holders ?? Math.floor(120 + rnd(t, "hold") * 240_000);
  // Canonical rows carry the age stamped on their launchedAt, so a token the
  // board calls "4m old" is not simultaneously 26 days old here.
  const ageHours =
    canon != null
      ? Math.max(0, Math.floor(canon.ageMin / 60))
      : Math.floor(rnd(t, "age") * 900); // 0 .. ~37d
  const diamonds = Math.floor(1_000 + rnd(t, "dia") * 920_000);
  const hearts = Math.floor(40 + rnd(t, "hrt") * 42_000);
  // …and their own lifecycle column, so a graduated token can't be
  // re-bucketed as a New Pair here and contradict the board.
  const bucket: DexRow["bucket"] =
    canon?.bucket ??
    (ageHours < 24
      ? "new"
      : marketCapUsd > 450_000_000
        ? "graduated"
        : "mid");
  // ~60% Sigma-launched, deterministic.
  const isSigma = hash(t + ":sig") % 5 < 3;
  // THE token's chain (founder 2026-08-24): a launch that STATES its
  // chain wins outright — that is the real-data path (server-stamped
  // LaunchCardData.chain / a fixture that declares one). Only chainless
  // fixtures derive: Sigma pools live on Solana by construction;
  // invented external pairs seed across the rails for the demo board.
  const chain: DexChain =
    canon?.chain ??
    (isSigma ? "solana" : DEX_CHAINS[hash(t + ":chain") % DEX_CHAINS.length]);
  // One headline contract perk per token (~50% of Sigma pools carry one);
  // pairing currency is independent (~25% pair with USDC).
  const cRoll = hash(t + ":contract") % 6;
  const contract: DexRow["features"]["contract"] = !isSigma
    ? null
    : cRoll === 0
      ? "goldenHour"
      : cRoll === 1
        ? "cashback"
        : cRoll === 2
          ? "agent"
          : null;
  const features: DexRow["features"] = {
    contract,
    pairUsdc: hash(t + ":usdc") % 4 === 0,
  };

  // Banner media for the profile-hover card (image · gif · mp4), seeded so the
  // hover demonstrates all three kinds; ~1 in 4 rows draws no banner and falls
  // back to the handle-keyed gradient.
  const bannerPick = BANNER_SAMPLES[hash(t + ":banner") % BANNER_SAMPLES.length];
  const hasBanner = hash(t + ":hasbanner") % 4 !== 0;

  const launch: FakeSigmaLaunch = {
    // Canonical rows keep their REAL fixture mint so a click from the
    // screener opens the SAME entry the board opens (getTerminalEntryByMint
    // resolves it) rather than a screener-only twin of the token.
    mint: canon?.mint ?? `${t.toLowerCase()}sigmadex`,
    // The row's chain rides the launch too, so every downstream surface
    // reads the same fact the icon renders.
    chain,
    ticker: t,
    name: canon?.name ?? spec.name,
    emoji: canon?.emoji ?? spec.emoji,
    imageUrl: null,
    logoUrl: null,
    bannerUrl: hasBanner ? bannerPick.url : null,
    bannerMediaType: bannerPick.type,
    tagline: TAGLINES[hash(t + ":tag") % TAGLINES.length],
    creator: canon?.creator ?? HANDLES[hash(t + ":h") % HANDLES.length],
    kind: "fair",
    // "mid" rows are still ON the curve — the screener's own icon grid
    // shows "Not graduated yet" for them, and TradeViewV2's BondingBar
    // keys its graduated/ATH treatment off this phase. Only "graduated"
    // bucket rows are graduated, or the two surfaces contradict each
    // other for the same token.
    phase: bucket === "graduated" ? "graduated" : "live",
    priceUsd,
    change24h,
    marketCapUsd,
    volumeUsd24h,
    // Canonical ATH comes from the one table; non-canonical rows leave it
    // undefined so the card derives its own placeholder exactly as before.
    ...(canon?.athUsd != null ? { athUsd: canon.athUsd } : {}),
    holders,
    raisedSol: null,
    graduationSol: 116,
    chartSeries: [],
    launchedAt: new Date(Date.now() - ageHours * 3_600_000).toISOString(),
  };

  return {
    launch,
    isSigma,
    chain,
    bucket,
    priceUsd,
    change5m,
    change1h,
    change6h,
    change24h,
    marketCapUsd,
    volumeUsd24h,
    txns24h,
    liquidityUsd,
    holders,
    ageHours,
    diamonds,
    hearts,
    features,
  };
}

/** Build all 50 rows. Deterministic — safe to memoize once. */
export function buildDexRows(): DexRow[] {
  return TICKERS.map(makeRow);
}

/** Filter + sort the rows for a given sub-tab. */
export function rowsForSubTab(rows: DexRow[], tab: DexSubTab): DexRow[] {
  const r = [...rows];
  switch (tab) {
    case "watchlist":
      // Watchlist is filtered by the favorites store in the component (it
      // needs client state); keep the full market-cap order here.
      return r.sort((a, b) => b.marketCapUsd - a.marketCapUsd);
    case "newpairs":
      return r
        .filter((x) => x.bucket === "new" || x.ageHours < 72)
        .sort((a, b) => a.ageHours - b.ageHours);
    case "gainers":
      return r.sort((a, b) => b.change24h - a.change24h);
    case "movers":
      return r.sort((a, b) => b.volumeUsd24h - a.volumeUsd24h);
    case "allpairs":
    default:
      return r.sort((a, b) => b.marketCapUsd - a.marketCapUsd);
  }
}
