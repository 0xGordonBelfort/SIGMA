// dexScreenerData — deterministic 50-row dataset for the DEX screener table.
//
// Every metric is seeded purely off the ticker hash, so a given ticker always
// produces the same row (stable across renders). Each row carries a synthesized
// FakeSigmaLaunch (so it flows through the existing social hooks — repost /
// quote / DM — and the token-view opener), plus screener metrics + an `isSigma`
// flag (no such flag exists in the real data, so we invent it ~60/40 here).

import type { FakeSigmaLaunch } from "./fakeLaunches";
import type { LaunchSplitBps } from "@/lib/launchpad/fees";
import { QUOTE_ASSETS, quoteAssetByKey } from "@/lib/launchpad/quoteAssets";
import { PUMP_PAIRS } from "@/lib/launchpad/pumpPairs";
import { stockTokenFor, type StockToken } from "@/lib/stocks/spotEquities";
import { canonicalMarketForTicker } from "@/lib/launchpad/demoLaunches";
import {
  badgeChainFrom,
  resolveTokenBadges,
  type TokenContractBadge,
} from "@/lib/launchpad/badges";

/** The board's tabs (founder 2026-11-03): what the board LISTS. Each tab is
 *  real data — the market rows, or for NFTs the collections API — and an
 *  empty category is an empty state, never filled with fixtures. */
export type DexSubTab = "trending" | "memes" | "top100" | "stocks" | "nfts";

export const DEX_SUBTABS: { key: DexSubTab; label: string }[] = [
  { key: "trending", label: "Trending" },
  { key: "memes", label: "Memes" },
  { key: "top100", label: "Top 100" },
  { key: "stocks", label: "Stocks" },
  { key: "nfts", label: "NFTs" },
];

/** The board's views (founder 2026-11-03: the four former tabs moved into
 *  the filter; 2026-11-04: they live on the Sigma Filters Display tab). One
 *  at a time, applied inside the current tab; none keeps the tab's own order. */
export type DexView = "newpairs" | "gainers" | "movers" | "watchlist";

// ⚠️ The "newpairs" view is LABELLED "Newest" (founder 2026-11-04, Sigma
// Filters §3.6 / §5 Q9) so it cannot be confused with the Sigma Filters
// modal's New Pairs column tab. The key is unchanged: it is what the store
// persists in `display.view`, and what an old saved DEX filter carries over.
export const DEX_VIEWS: { key: DexView; label: string }[] = [
  { key: "newpairs", label: "Newest" },
  { key: "gainers", label: "Top Gainers" },
  { key: "movers", label: "Top Movers" },
  { key: "watchlist", label: "Watch List" },
];

/** The chain a screener pair trades on (founder 2026-08-24: the row's
 *  far-left square is the chain's icon). Sigma launches are Solana by
 *  construction; external pairs seed across the four supported rails. */
export type DexChain =
  | "solana"
  | "base"
  | "bnb"
  | "robinhood"
  | "ethereum"
  | "hyperevm";

/** Chain icon assets — the founder-uploaded graphics under public/chains. */
export const DEX_CHAIN_META: Record<DexChain, { label: string; src: string }> = {
  solana: { label: "Solana", src: "/chains/solana.jpg" },
  base: { label: "Base", src: "/chains/base.png" },
  bnb: { label: "BNB Chain", src: "/chains/bnb.jpg" },
  robinhood: { label: "Robinhood Chain", src: "/chains/robinhood.jpg" },
  // No founder-uploaded plate for these two yet (2026-10-11: still the two
  // missing EVM graphics). dexChainMeta() below returns src:null for a chain
  // with no asset and DexScreener's DexChainPlate renders an honest stand-in
  // for THAT chain — Ethereum's own mark, or a neutral tile with the chain's
  // initial — never another chain's plate. (It used to borrow Solana's, so
  // every Ethereum and Hyperliquid pair wore a Solana graphic.)
  ethereum: { label: "Ethereum", src: "" },
  hyperevm: { label: "Hyperliquid", src: "" },
};

const DEX_CHAINS: readonly DexChain[] = ["solana", "base", "bnb", "robinhood"];

/** Safe accessor for the chain plate.
 *
 *  DEX_CHAIN_META was being indexed directly at two call sites in
 *  DexScreener.tsx with no `?.` and no fallback, so a row carrying a chain
 *  outside this union was a runtime TypeError that killed the whole row.
 *  The vendor vocabulary is six chains (src/lib/marketTokens/dexscreener.ts
 *  CHAINS), DS_TO_DEX_CHAIN below maps every one, and two of them have no
 *  plate — so "known chain, no plate" is a real, steady state, not an edge.
 *  (An earlier version of this comment blamed serialize.ts for stamping
 *  "bsc" onto rows typed "bnb"; it never did — LaunchChain and the serializer
 *  emit only the two Sigma chains, serialize.ts:219.)
 *
 *  Falling back to a neutral label beats crashing — an unknown chain should
 *  cost the reader an icon, not the listing. */
export function dexChainMeta(chain: string): { label: string; src: string | null } {
  const hit = (DEX_CHAIN_META as Record<string, { label: string; src: string }>)[
    chain
  ];
  if (!hit) return { label: chain, src: null };
  // An empty src means "known chain, no plate uploaded" — distinct from
  // "unknown chain", but both fall back the same way at the call site.
  return { label: hit.label, src: hit.src || null };
}

/* ── Real market data → screener rows ──────────────────────────────────
 *
 * The wire shape of GET /api/market-tokens. Kept here beside DexRow so the
 * mapping is one hop and the two cannot drift apart silently.
 */
export type MarketTokenApiRow = {
  chain: string;
  tokenAddress: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  dexUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  change24hPct: number | null;
  change5mPct: number | null;
  change1hPct: number | null;
  change6hPct: number | null;
  /** 7d % from CoinGecko (null = no reading). Optional on the wire. */
  change7dPct?: number | null;
  txns24h: number | null;
  // Per-window tape + the pool's quote (beta items 16 + 18). Optional on the
  // wire so a payload from before the columns landed still parses.
  volume5mUsd?: number | null;
  volume1hUsd?: number | null;
  volume6hUsd?: number | null;
  txns5m?: number | null;
  txns1h?: number | null;
  txns6h?: number | null;
  quoteSymbol?: string | null;
  quoteAddress?: string | null;
  pairAddress?: string | null;
  dexId?: string | null;
  pairCreatedAt: string | null;
};

/** DexScreener's chain vocabulary → this board's. They agree on everything
 *  except BNB, which the vendor calls "bsc" and this union calls "bnb".
 *  Every vendor chain the sync admits (dexscreener.ts CHAINS) has a row here;
 *  the `?? "solana"` at the call site is unreachable today — a seventh vendor
 *  chain must be added HERE in the same change, or it would silently wear
 *  Solana's identity. */
/** The pool's paired asset for a row. A Sigma launch pairs against its
 *  quote asset (SOL / ETH when the key is null); an external pair carries
 *  the vendor's quote token. */
function quoteFor(
  sigma: SigmaLaunchFacts | null,
  t: MarketTokenApiRow,
  chain: DexChain
): DexRow["quote"] {
  const native = chain === "solana" ? "SOL" : "ETH";
  if (sigma) {
    const key = sigma.quoteAssetKey ?? null;
    const asset = key ? quoteAssetByKey(key) : null;
    return asset
      ? { symbol: asset.symbol, address: asset.address ?? null, dexId: "sigma", native: false }
      : { symbol: native, address: null, dexId: "sigma", native: true };
  }
  if (t.quoteSymbol) {
    const sym = t.quoteSymbol.toUpperCase();
    return {
      symbol: t.quoteSymbol,
      address: t.quoteAddress ?? null,
      dexId: t.dexId ?? null,
      native: sym === "SOL" || sym === "WSOL" || sym === "ETH" || sym === "WETH" || sym === "BNB" || sym === "WBNB",
    };
  }
  return null;
}

const DS_TO_DEX_CHAIN: Record<string, DexChain> = {
  solana: "solana",
  base: "base",
  bsc: "bnb",
  robinhood: "robinhood",
  ethereum: "ethereum",
  hyperevm: "hyperevm",
};

/** Nullable → 0 where a consumer's type still demands a number (the price
 *  and 24h figures, and the launch shim's cap, which FakeSigmaLaunch types as
 *  a number).
 *
 *  ⚠️ NOT for the row's Market Cap or Liquidity (founder 2026-11-04, Sigma
 *  Filters §3.3): those stay null when the vendor does not report them, so
 *  the filter can tell an unknown cap from a real $0 — an unknown value FAILS
 *  a bound that is set instead of passing a max as 0. Every board consumer
 *  (the trending order, Top 100) reads that null exactly as it read the 0. */
const orZero = (n: number | null): number => (n === null ? 0 : n);

/** The row's chain, carried onto the launch shim unchanged. FakeSigmaLaunch's
 *  union was widened to the six chains on 2026-10-11: before that Ethereum and
 *  HyperEVM collapsed to `undefined` here, and `undefined` reads as a
 *  chainless FIXTURE downstream (badgeChainFrom → "solana"), so the trade view
 *  and the quoted card drew a Solana pill on an Ethereum pair. */
function launchChainFor(chain: DexChain): FakeSigmaLaunch["chain"] {
  return chain;
}

/** The founder's worked example of a locked split (docs/fee-split-pivot
 *  §1b: "0.1 to the team wallet, 0.2 to the dev, 0.2 to holders is valid") —
 *  the ONE split every DEMO fixture row carries, so the demo board shows the
 *  Split glyph a real launch wears without any fixture inventing its own
 *  figures. Whole bps of the Solana leg: 10 + 20 + 20 == 50. Fixture-only;
 *  real rows carry their own columns. */
export const DEMO_FIXTURE_SPLIT = { teamBps: 10, devBps: 20, holdersBps: 20 } as const;

/**
 * What the screener knows about a token Sigma LAUNCHED — the TokenLaunch
 * row's contract flags, joined to the market row by mint (spec §6.1). The
 * market-tokens route is "NEVER TokenLaunch", so these come from a second,
 * cheap lookup (useDexRows reads /api/launchpad/live) and are joined client
 * side. Flags are optional: a payload that predates a flag reads it as false,
 * a payload with no split columns reads as a legacy row, and a legacy row
 * with no Gold and no Big Red is PLAIN — the resolver reports `contract:
 * null`, no glyph.
 */
export type SigmaLaunchFacts = {
  mint: string;
  chain?: string | null;
  quoteAssetKey?: string | null;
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
  };
};

/** The row's badge set from its launch facts. External pairs (no facts)
 *  carry no Sigma perks — `contract: null`, `split: null`, every flag false —
 *  because an external pair has no creator leg to divide. A Sigma row can be
 *  `contract: null` too: a legacy PLAIN launch (no split, no Gold, no Big
 *  Red) keeps the leg with its creator. The resolver's `split` rides along so
 *  the fee popover divides the leg by the SAME figures the glyph prints. */
function featuresFor(facts: SigmaLaunchFacts | null, chain: string): DexRow["features"] {
  if (!facts) {
    return { contract: null, split: null, marketing: false, agent: false, stockPair: false, pairUsdc: false };
  }
  const b = resolveTokenBadges({
    ...facts.features,
    quoteAssetKey: facts.quoteAssetKey,
    chain: badgeChainFrom(facts.chain ?? chain),
  });
  return {
    contract: b.contract,
    split: b.split,
    marketing: b.marketing,
    agent: b.agent,
    stockPair: b.stockPair,
    pairUsdc: Boolean(facts.features?.pairUsdc),
  };
}

/**
 * Map one real market token onto the screener's row shape.
 *
 * ⚠️ `launch` is a COMPATIBILITY SHIM, not a claim. DexRow was built around
 * a synthesized FakeSigmaLaunch because every row used to be invented, and
 * four consumers still read it (terminalEntryFromLaunch, the cue-card
 * adapters, the social hooks). An external pair has no Sigma mint, no
 * creator and no bonding curve, so the shim carries the REAL figures where
 * they exist and inert values where they do not — `raisedSol: null`,
 * `chartSeries: []`, `phase: "live"` — rather than seeded fiction.
 *
 * `sigma` is the TokenLaunch row for this mint when Sigma launched it (joined
 * by useDexRows). With it the row is `isSigma: true` and carries the REAL
 * contract flags — on `features` AND on the shim, so a consumer that rebuilds
 * badges from `launch` cannot disagree with the row; without it the row is an
 * external pair with none.
 */
export function marketTokenToDexRow(
  t: MarketTokenApiRow,
  sigma: SigmaLaunchFacts | null = null
): DexRow {
  const chain = DS_TO_DEX_CHAIN[t.chain] ?? "solana";
  const ageHours =
    t.pairCreatedAt !== null
      ? Math.max(0, (Date.now() - new Date(t.pairCreatedAt).getTime()) / 3_600_000)
      : null;

  // The shim is typed with the SAME two flag fields the serializer stamps on
  // LaunchCardData (`features`, `quoteAssetKey`) — the structural shape
  // terminalData's featuresFromLaunch reads — because two consumers rebuild
  // a launch's badges from `row.launch` rather than from `row.features`:
  // the row click (terminalEntryFromLaunch → the Terminal entryCache) and
  // the ⋮ Quote post (launchToTokenCueVM → the composer preview). Built
  // without them, a split, STRCX-paired Sigma row previewed as plain with no
  // STOCK chip while the row beside it showed the Split glyph + STOCK.
  const launch: FakeSigmaLaunch & {
    features?: SigmaLaunchFacts["features"];
    quoteAssetKey?: string | null;
  } = {
    // Not a Sigma mint — a chain-scoped identity, unique per row.
    mint: `${t.chain}:${t.tokenAddress}`,
    chain: launchChainFor(chain),
    ticker: t.symbol,
    name: t.name,
    emoji: "🪙",
    imageUrl: null,
    logoUrl: t.imageUrl,
    tagline: "",
    creator: "",
    kind: "fair",
    phase: "live",
    priceUsd: orZero(t.priceUsd),
    change24h: orZero(t.change24hPct),
    marketCapUsd: orZero(t.marketCapUsd),
    volumeUsd24h: orZero(t.volume24hUsd),
    holders: 0,
    raisedSol: null,
    graduationSol: 0,
    chartSeries: [],
    // An unknown creation time stays unknown (empty = unparseable, the dock's
    // own convention) — never an invented "launched a day ago".
    launchedAt: t.pairCreatedAt ?? "",
    // The REAL contract flags and pair key off the joined TokenLaunch row,
    // so every badge rebuilt from this shim resolves the SAME set as
    // `features` below. An external pair has no facts: no flags, a null
    // pair key — the resolver's honest default, never a seeded perk.
    features: sigma?.features,
    quoteAssetKey: sigma?.quoteAssetKey ?? null,
  };

  return {
    launch,
    // A TokenLaunch row for this mint means Sigma launched it — its quick
    // buy routes through Sigma's program and its fee popover prices the
    // platform tier (isPlatformLaunch reads this). No row → external pair.
    isSigma: sigma != null,
    chain,
    // "graduated" is a SIGMA lifecycle state and cannot describe an
    // external pair. Age is the only honest split available — and an
    // UNKNOWN age is not a new pair, so it falls to "mid".
    bucket: ageHours !== null && ageHours < 72 ? "new" : "mid",
    priceUsd: orZero(t.priceUsd),
    change5m: t.change5mPct,
    change1h: t.change1hPct,
    change6h: t.change6hPct,
    change24h: orZero(t.change24hPct),
    // 7d from CoinGecko (DexScreener's priceChange stops at h24) — null when
    // the token is not mapped, under 7 days old, or the reading expired.
    change7d: t.change7dPct ?? null,
    // null = unreported (never 0): see orZero above.
    marketCapUsd: t.marketCapUsd,
    volumeUsd24h: orZero(t.volume24hUsd),
    txns24h: orZero(t.txns24h),
    // Measured per-window figures; null = the vendor did not report that
    // window (quiet pair), which the board prints as an em dash.
    volumeByWindow: {
      "5m": t.volume5mUsd ?? null,
      "1h": t.volume1hUsd ?? null,
      "6h": t.volume6hUsd ?? null,
      "24h": t.volume24hUsd ?? null,
    },
    txnsByWindow: {
      "5m": t.txns5m ?? null,
      "1h": t.txns1h ?? null,
      "6h": t.txns6h ?? null,
      "24h": t.txns24h ?? null,
    },
    // No unique-wallet figure exists for an external pair (DexScreener's
    // public API has none); the sort's tie-break falls to the window's
    // transaction count. A Sigma launch could carry a real count later.
    uniqueWallets24h: null,
    // The pool pair: a Sigma launch's quote asset, else the vendor's quote
    // token. SOL / ETH when the key is null (the native coin).
    quote: quoteFor(sigma, t, chain),
    // null = unreported (never 0): see orZero above. Prints as an em dash.
    liquidityUsd: t.liquidityUsd,
    // ⚠️ DexScreener does not report holder counts. NULL, so the column
    // prints an em dash — a real token with an unknown holder count must
    // not render as a token with no holders.
    holders: null,
    ageHours,
    // Sigma engagement. Zero is the TRUTH for a token nobody has hearted
    // on Sigma, not a placeholder for a missing number.
    diamonds: 0,
    hearts: 0,
    // Sigma launch perks — REAL flags from the joined TokenLaunch row, or
    // none for an external pair.
    features: featuresFor(sigma, chain),
    dexUrl: t.dexUrl,
    tokenAddress: t.tokenAddress,
  };
}

/** The DEX screener's timeframe (beta item 16). Every figure behind it is
 *  MEASURED — the vendor reports each window — never a ratio of the 24h. */
export type DexWindow = "5m" | "1h" | "6h" | "24h";
export const DEX_WINDOWS: DexWindow[] = ["5m", "1h", "6h", "24h"];

/** Below this pool depth a row cannot LEAD the board: it sorts after every
 *  row that clears the floor, whatever its volume (founder 2026-10-23:
 *  "liquidity depth as floor so thin pools can't lead"). A thin pool is
 *  still LISTED — the floor orders, it never hides. */
export const DEX_LIQUIDITY_FLOOR_USD = 10_000;

export interface DexRow {
  /** Synthesized launch — drives the social hooks + the token-view opener. */
  launch: FakeSigmaLaunch;
  isSigma: boolean;
  /** Where this pair trades. Sigma-launched rows are Solana or Robinhood
   *  (the two chains that run a Sigma curve); non-Sigma external pairs carry
   *  the vendor's chain — any of the six. */
  chain: DexChain;
  bucket: "new" | "mid" | "graduated";
  priceUsd: number;
  /** Performance windows (percent), DexScreener-style.
   *
   *  ⚠️ The SHORT windows are nullable: the vendor genuinely omits them on
   *  quiet pairs (cbBTC reports no 5m reading right now). Rendering a
   *  missing window as +0.0% asserts the price held flat, which is not what
   *  an absent reading means. 24h stays non-null — it is the primary sort
   *  key and is present on every row this board admits. */
  change5m: number | null;
  change1h: number | null;
  change6h: number | null;
  change24h: number;
  /** 7-day price change — the row's third % column (founder 2026-10-24:
   *  the row columns are 1h · 24h · 7d). From CoinGecko, mapped by exact
   *  contract address (src/lib/marketTokens/coingecko7d.ts); null — an em
   *  dash — when there is no reading. Demo fixtures carry a seeded figure
   *  like their other invented % columns. */
  change7d: number | null;
  /** ⚠️ NULLABLE since Sigma Filters (founder 2026-11-04, §3.3): null = the
   *  vendor reported no cap. The board's sorts and tabs read null exactly as
   *  they read 0 before; only the filter tells them apart (an unknown cap
   *  fails a set bound). Prints as an em dash. */
  marketCapUsd: number | null;
  volumeUsd24h: number;
  /** Deterministic 24h transaction count — drives the second-nav TXNS total
   *  (scaled per the selected time range). */
  txns24h: number;
  /** Measured volume / txns per window (beta item 16); null = unreported. */
  volumeByWindow: Record<DexWindow, number | null>;
  txnsByWindow: Record<DexWindow, number | null>;
  /** Distinct trading wallets over 24h — the sort's tie-break when known.
   *  Null for external pairs (the vendor has no such figure). */
  uniqueWallets24h: number | null;
  /** The liquidity pool's paired asset (beta item 18): symbol for the corner
   *  overlay, the rest for its hover. */
  quote: { symbol: string; address: string | null; dexId: string | null; native: boolean } | null;
  /** ⚠️ NULLABLE, as marketCapUsd above: null = unreported pool depth, read
   *  as 0 by the trending order and the liquidity floor. */
  liquidityUsd: number | null;
  /** ⚠️ NULLABLE since the board reads real market data: DexScreener does
   *  not report holder counts. Render an em dash, never 0 — "unknown" and
   *  "nobody holds this" are different facts. */
  holders: number | null;
  /** ⚠️ NULLABLE. Plenty of older pairs have no indexed creation time. The
   *  first version of this used Number.POSITIVE_INFINITY as the "unknown"
   *  sentinel and the table rendered the literal string "Infinity" in the
   *  Age column — a sentinel is only invisible until something prints it. */
  ageHours: number | null;
  diamonds: number;
  hearts: number;
  /** The badge resolver's answer for this row (docs/TOKEN_CONTRACTS_SPEC.md
   *  §6.1, T4). `contract` is the ONE contract glyph — Split · Big Red — so
   *  the icon grid's contract square keeps its clean fixed shape; null for an
   *  external pair (no creator leg) and for a legacy PLAIN Sigma launch (no
   *  split, no Gold, no Big Red: the creator keeps the leg), both of which
   *  draw the placeholder. `split` is the row's locked division of the leg
   *  (or the legacy Gold reading, 0 / 0 / leg), carried so the fee popover
   *  and the glyph's popover read one figure. The retired "goldenHour" member
   *  reads through the resolver, and "agent" left the union because an agent
   *  is not where fees go — it is the `agent` flag beside `marketing` and the
   *  STOCK `stockPair`, all orthogonal to the contract. */
  features: {
    contract: TokenContractBadge | null;
    split: LaunchSplitBps | null;
    marketing: boolean;
    agent: boolean;
    stockPair: boolean;
    pairUsdc: boolean;
  };
  /** The pair's page on the source aggregator. Present on real rows, null
   *  on synthesized ones — an external token has no Sigma trade view, so
   *  this is where its row can honestly send you. */
  dexUrl?: string | null;
  /** The BARE on-chain token address (base58 on Solana, 0x on the EVM
   *  chains). `launch.mint` is a chain-scoped row identity
   *  (`<chain>:<address>`) that no trade path can parse, so the quick buy
   *  reads this instead. Absent on synthesized rows. */
  tokenAddress?: string | null;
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
  // ── Canonical alignment ──────────────────────────────────────────────
  // 24 of the 50 tickers below ALSO appear on the Terminal board, the
  // trending rail and their own detail page. Those surfaces read the one
  // market table in src/lib/launchpad/demoLaunches.ts, while this file used
  // to hash its own market cap / price / change off the ticker — so $POPCAT
  // was a $940M token on the board and a $77M token here, and $BONK wore
  // 🐕 there and 🔨 here. The canonical row wins outright (identity, mint
  // AND market), so a ticker reads identically everywhere.
  //
  // UNGATED HERE because this universe is now demo-only: makeRow is reached
  // only through buildDexRows(demo), which returns [] with the viewer's demo
  // switch off — so canonicalMarketForTicker's "check the switch first"
  // contract is met at the builder.
  const canon = canonicalMarketForTicker(t);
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
  const change7d = +(-60 + rnd(t, "7d") * 260).toFixed(1); // -60% .. +200% (demo fixture)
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
  // ⚠️ NO HASHED FEATURES. This rolled a contract perk off `hash(ticker)`
  // and a USDC pair off another, so a fixture token wore a Golden Hour clock
  // because its ticker hashed to 0 mod 6. Real flags only (spec §0.5): a
  // fixture Sigma row carries the founder's own worked example of the locked
  // split (team 10 / dev 20 / holders 20 of the 50-bps leg — the figures from
  // the pivot text, the SAME on every fixture row, never rolled) so the demo
  // board wears the Split glyph every new launch wears, and pairs with the
  // native coin. An external fixture pair has no perks at all.
  const features: DexRow["features"] = featuresFor(
    isSigma
      ? {
          mint: canon?.mint ?? `${t.toLowerCase()}sigmadex`,
          chain,
          features: { ...DEMO_FIXTURE_SPLIT },
        }
      : null,
    chain
  );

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
    // reads the same fact the icon renders. Routed through launchChainFor
    // because DexChain is now wider than the launch fixture's own union —
    // DEX_CHAINS only picks the four it shares, so this never drops a value
    // in practice; it is the compiler being right about the general case.
    chain: launchChainFor(chain),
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
    graduationSol: 85, // Solana GRADUATION_SOL_THRESHOLD; 116 was never either chain's figure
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
    change7d,
    marketCapUsd,
    volumeUsd24h,
    txns24h,
    // Fixture rows carry only the 24h figure (an invented 5m/1h/6h would
    // be a ratio again); the shorter windows print an em dash.
    volumeByWindow: { "5m": null, "1h": null, "6h": null, "24h": volumeUsd24h },
    txnsByWindow: { "5m": null, "1h": null, "6h": null, "24h": txns24h },
    uniqueWallets24h: null,
    quote: { symbol: chain === "solana" ? "SOL" : "ETH", address: null, dexId: isSigma ? "sigma" : null, native: true },
    liquidityUsd,
    holders,
    ageHours,
    diamonds,
    hearts,
    features,
  };
}

/** Build all 50 rows. Deterministic — safe to memoize once per `demo`. */
/**
 * ⚠️ THE FIXTURE UNIVERSE. The screener no longer uses this. EMPTY unless
 * `demo` — the viewer's switch (useDemoMode() / getDemoMode() at the
 * caller): every row here is invented, banners and handles included.
 *
 * The DEX table, the boost rail, the boost purchase modal, the Terminal
 * bottom bar, the launchpad deep-link resolver and the top-bar watchlist
 * all read REAL market data now, via useDexRows() → /api/market-tokens.
 *
 * Three callers still use this, and each has a reason that is not
 * "nobody got to it":
 *   • src/lib/streams/livePageData.ts — a plain lib module with no React
 *     context, so it cannot call a hook. It needs the data passed in or a
 *     server-side read; that is a separate change.
 *   • src/components/chrome/TopBarContext.tsx:baseSpaceRows — feeds
 *     buildGlobalDemoSpaces(), which is demo live-space content by name
 *     and by intent.
 *   • src/components/streams/TokenLinkField.tsx — a lazily-imported search
 *     universe for linking a token to a stream.
 *
 * Do not wire anything NEW to this. Prefer useDexRows().
 */
export function buildDexRows(demo: boolean): DexRow[] {
  if (!demo) return [];
  return TICKERS.map(makeRow);
}

/** Age comparator that keeps UNKNOWN ages out of both extremes.
 *
 *  A null age is "we do not know when this pair was created". Sorting it as
 *  0 would park every unindexed pair at the top of Newest; sorting it as
 *  Infinity would park them all at the top of Oldest. Neither is a fact, so
 *  unknowns sink to the bottom whichever way the column is pointed. */
export function byAge(dir: "newest" | "oldest") {
  return (a: DexRow, b: DexRow): number => {
    if (a.ageHours === null && b.ageHours === null) return 0;
    if (a.ageHours === null) return 1;
    if (b.ageHours === null) return -1;
    return dir === "newest" ? a.ageHours - b.ageHours : b.ageHours - a.ageHours;
  };
}

/** The row's volume / txns for a window. 24h is the row's primary figure
 *  and always present; a shorter window the vendor did not report is null
 *  (the board prints an em dash). */
export function volumeForWindow(row: DexRow, w: DexWindow): number | null {
  return w === "24h" ? row.volumeUsd24h : (row.volumeByWindow?.[w] ?? null);
}
export function txnsForWindow(row: DexRow, w: DexWindow): number | null {
  return w === "24h" ? row.txns24h : (row.txnsByWindow?.[w] ?? null);
}

/** THE default order (founder 2026-10-23, beta item 16): rows that clear
 *  the liquidity floor first, then the window's volume descending, then
 *  unique wallets over 24h (the window's transaction count when no wallet
 *  figure exists), then liquidity. An unreported window volume sorts as
 *  0, never above a measured figure; so does an unreported (null) liquidity,
 *  exactly as when the mapper still wrote it as 0. */
export function byTrending(w: DexWindow, floorUsd = DEX_LIQUIDITY_FLOOR_USD) {
  return (a: DexRow, b: DexRow): number => {
    const al = a.liquidityUsd ?? 0;
    const bl = b.liquidityUsd ?? 0;
    const af = al >= floorUsd ? 1 : 0;
    const bf = bl >= floorUsd ? 1 : 0;
    if (af !== bf) return bf - af;
    const av = volumeForWindow(a, w) ?? 0;
    const bv = volumeForWindow(b, w) ?? 0;
    if (av !== bv) return bv - av;
    const aw = a.uniqueWallets24h ?? txnsForWindow(a, w) ?? 0;
    const bw = b.uniqueWallets24h ?? txnsForWindow(b, w) ?? 0;
    if (aw !== bw) return bw - aw;
    return bl - al;
  };
}

/** How many rows the Top 100 tab lists. */
export const DEX_TOP_N = 100;

/** The venues DexScreener reports (`dexId`) for a token born on a meme
 *  launchpad's bonding curve, or on the AMM that curve graduates into: a
 *  token trading there was launched as a meme. pump.fun's curve and
 *  PumpSwap, four.meme, Meteora's dynamic bonding curve, Moonshot, Raydium
 *  LaunchLab. */
export const MEME_LAUNCHPAD_DEX_IDS: ReadonlySet<string> = new Set([
  "pumpfun",
  "pumpswap",
  "fourmeme",
  "meteoradbc",
  "moonshot",
  "launchlab",
]);

/** Asset class by Solana mint, from the two hand-curated registries: the
 *  admission registry (QUOTE_ASSETS) first, the pump.fun pairing catalogue
 *  (PUMP_PAIRS) second — the same precedence quoteClassOf uses for keys.
 *  Both list Solana mints only, so a pair on another chain has no class here. */
const CLASS_BY_SOLANA_MINT: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const p of PUMP_PAIRS) if (p.address) m.set(p.address, p.class);
  for (const a of QUOTE_ASSETS) if (a.chain === "solana" && a.address) m.set(a.address, a.class);
  return m;
})();

/** The registry class of the row's own token, or null when no registry
 *  lists it. Exact mint match, never a symbol guess. An EVM row is an
 *  "equity" only when its exact address is in the EVM stock registry
 *  (src/lib/stocks/spotEquities.ts EVM_STOCK_TOKENS). */
function registryClassOf(row: DexRow): string | null {
  if (row.chain !== "solana") {
    return stockTokenFor(row.chain, row.tokenAddress) ? "equity" : null;
  }
  const mint = row.launch.mint.startsWith("solana:") ? row.launch.mint.slice("solana:".length) : row.launch.mint;
  return CLASS_BY_SOLANA_MINT.get(mint) ?? null;
}

/** The registry stock behind a DEX row (any chain), or null — what the row's
 *  Buy chip trades. Reads the row's BARE address, never the chain-scoped
 *  `launch.mint` identity. */
export function stockTokenOfRow(row: DexRow): StockToken | null {
  return stockTokenFor(row.chain, row.tokenAddress);
}

/** A meme, by data the board already holds: launched on Sigma (a meme
 *  launchpad), listed as a meme in the registries, or — for a token no
 *  registry lists — trading on a meme launchpad's venue as DexScreener
 *  reports it. A registry class wins over the venue, so a listed stock or
 *  stablecoin pooled on PumpSwap is not also a meme. */
export function isMemeRow(row: DexRow): boolean {
  if (row.isSigma) return true;
  const cls = registryClassOf(row);
  if (cls) return cls === "meme";
  const venue = row.quote?.dexId;
  return venue != null && MEME_LAUNCHPAD_DEX_IDS.has(venue);
}

/** A tokenised stock, by registry only: the row's own token is an equity in
 *  QUOTE_ASSETS or PUMP_PAIRS (Solana), or an exact address in the EVM stock
 *  registry (the Base "c" tokens and Robinhood Chain's stock tokens, read
 *  from chain 2026-11-24). A name that reads like a company is still not
 *  evidence — an unlisted address is not claimed. */
export function isStockRow(row: DexRow): boolean {
  return registryClassOf(row) === "equity";
}

/** The rows a tab lists, in the tab's own order. `window` drives the
 *  trending order. NFTs list collections, not pairs, so they have no rows
 *  here. */
export function rowsForTab(rows: DexRow[], tab: DexSubTab, window: DexWindow = "24h"): DexRow[] {
  switch (tab) {
    case "memes":
      return rows.filter(isMemeRow).sort(byTrending(window));
    case "stocks":
      return rows.filter(isStockRow).sort(byTrending(window));
    case "top100":
      // Largest market cap first. An unknown cap (null on the row, or a 0) is
      // not ranked as the smallest — it is left out.
      return rows
        .filter((r) => (r.marketCapUsd ?? 0) > 0)
        .sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0))
        .slice(0, DEX_TOP_N);
    case "nfts":
      return [];
    case "trending":
    default:
      return [...rows].sort(byTrending(window));
  }
}

/** Apply the board's view (a Sigma Filters Display setting since 2026-11-04)
 *  to a tab's rows. Newest (key "newpairs") and Watch List narrow the list
 *  (Watch List keeps the tab's order); Top Gainers and Top Movers re-sort it.
 *  `isStarred` is the favorites store, which only the component holds. */
export function applyDexView(
  rows: DexRow[],
  view: DexView | null,
  window: DexWindow,
  isStarred: (mint: string) => boolean
): DexRow[] {
  switch (view) {
    case "newpairs":
      return rows
        .filter((x) => x.bucket === "new" || (x.ageHours !== null && x.ageHours < 72))
        .sort(byAge("newest"));
    case "gainers":
      return [...rows].sort((a, b) => b.change24h - a.change24h);
    case "movers":
      return [...rows].sort((a, b) => (volumeForWindow(b, window) ?? 0) - (volumeForWindow(a, window) ?? 0));
    case "watchlist":
      return rows.filter((r) => isStarred(r.launch.mint));
    default:
      return rows;
  }
}
