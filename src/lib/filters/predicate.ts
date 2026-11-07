// Sigma Filters — how a set filters a row (docs/sigma-filters-design-2026-11-04.md
// §3.3, §6). Three adapters map each surface's row — a DEX row, a Terminal
// entry, a Communities Pre-launch project — onto ONE FilterableRow, with null
// for anything unknown; one predicate evaluates a set against it, driven by
// the field registry's coverage, and one more evaluates the cross-cutting
// Sigma Contracts set on top of it. Isomorphic (no React, no storage) so
// Stage 2 can run the same predicate inside a route.
//
// Semantics, in the doc's numbering:
//  1. A field the board doesn't cover is SKIPPED on that board (and counted by
//     skippedHere for the "N filters not applied here" tooltip).
//  2. An unknown value on a covered board FAILS a bound that is set — never 0,
//     never a pass. A "sigma-rows" field on a non-Sigma row is unknown.
//  3. Ranges are inclusive. Min above max blocks Apply (rangeError). A value
//     known only to a bucket (`spans`: the Pre-launch list's whole-day Age)
//     passes a bound that some instant of its bucket meets.
//  4. Protocols and Quote Tokens are inclusion sets; "all" filters nothing.
//  5. Socials toggles are ANDed; At Least One Social is an OR.
//  6. Keywords: every include is a substring of the haystack, no exclude is.
//  7. Sigma Handles: in the include list (when non-empty), not in the exclude
//     list. A row with no Sigma handle fails an include list, passes an exclude.
//  8. Chain scope: rows on a chain outside the scope pass through unfiltered.
//  9. Sigma Contracts (doc §6.2): applied on every surface that covers it, on
//     top of the column set, skipped where not covered. The pick is an
//     inclusion set; each contract's controls apply ONLY to rows of that
//     contract; an unknown parameter fails its own set bound.

import type { DexChain, DexRow } from "@/components/launchpad/dexScreenerData";
import type { TerminalBucket, TerminalEntry } from "@/components/launchpad/terminalData";
import { badgeChainFrom, resolveTokenBadges, type TokenBadges } from "@/lib/launchpad/badges";
import { QUOTE_ASSETS, quoteAssetByKey } from "@/lib/launchpad/quoteAssets";
import { PUMP_PAIRS } from "@/lib/launchpad/pumpPairs";
import { isEquityQuote, quoteClassOf } from "@/lib/launchpad/quoteClass";
import { normalizeHandle } from "@/lib/launchpad/whitelist";
import type { GrindProjectVM } from "@/lib/grind/types";
import {
  COMMUNITIES_TAB,
  CONTRACT_PARAMS,
  DEX_BOARD_TAB,
  FIELD_BY_KEY,
  FIELD_REGISTRY,
  RANGE_FIELDS,
  SELECTABLE_CONTRACT_KEYS,
  TERMINAL_BUCKET_TAB,
  TOGGLE_FIELDS,
  contractParamCoverage,
  contractPickCovered,
  coverageOnTab,
  nativeSymbolOf,
  protocolForVenue,
  sectionTabOf,
  sectionTabsFor,
  type ContractFieldId,
  type ContractKey,
  type ContractParamKey,
  type ContractRangeKey,
  type FieldDef,
  type FieldKey,
  type FieldSection,
  type ProtocolKey,
  type QuoteKey,
  type RangeFieldKey,
  type ToggleFieldKey,
} from "./fields";
import {
  CONTRACTS_TAB,
  FILTER_TABS,
  activeConstraints,
  activeContractConstraints,
  getContractRange,
  getRange,
  getToggle,
  type AgeRange,
  type ChainScope,
  type ContractsConfig,
  type ContractsTab,
  type FilterConfig,
  type FilterSet,
  type Range,
  type SigmaFiltersState,
  type Surface,
  type TabKey,
} from "./model";
import { ageToSeconds, parseAbbrev, parseBound, type BoundUnit } from "./parse";

/* ── the normalized row ───────────────────────────────────────────────── */

/** A row's paired asset BEFORE the chain scope decides which chip it reads
 *  as: "native" is the row's own chain's coin (SOL, ETH, BNB, HYPE). */
export type RowQuote = "native" | "usdc" | "usdt" | "stock" | "other";

/** Boolean facts the toggles read. The socials / audit ones are all unknown
 *  (null) in Stage 1 — no board serves a real value for any of them yet. The
 *  campaign ones (open, whitelist, thresholdMet) are real on Pre-launch rows
 *  and unknown everywhere else. */
export type RowFlag =
  | "dexPaid"
  | "twitter"
  | "website"
  | "telegram"
  | "tiktok"
  | "live"
  | "xProfile"
  | "devSold"
  | "open"
  | "whitelist"
  | "thresholdMet";

/** A row's contract parameters (doc §6.2), each null when unknown. Read only
 *  for rows of the contract they belong to. */
export type ContractParams = {
  /** Big Red: the buyback leg's share of the pot, percent (bigRedBuybackBps ÷ 100). */
  buybackPct: number | null;
  /** The resolved split's holders share, percent of the trade (holdersBps ÷ 100). */
  holdersPct: number | null;
  /** Gold: an hour is set (goldHourUtc 0–23) — false for the chain's 255. */
  goldenHour: boolean | null;
};

export type FilterableRow = {
  /** null = unknown chain (passes any single-chain scope unfiltered). */
  chain: DexChain | null;
  isSigma: boolean;
  protocol: ProtocolKey;
  quote: RowQuote;
  /** Lowercased keyword haystack — today's search fields for the board. */
  haystack: string;
  /** Normalized Sigma handle (no "@", lowercase); null = none known. */
  creatorHandle: string | null;
  /** Normalized X handle; null = none known. */
  twitterHandle: string | null;
  /** Every range field's value in the field's own unit (age and countdown in
   *  SECONDS, percents as 0–100, USD as dollars); null = unknown. */
  values: Record<RangeFieldKey, number | null>;
  /** A value known only to a bucket: the true value lies in
   *  [values[k], values[k] + spans[k]). Absent = an exact value. Today only
   *  the Pre-launch list's Age, which the card floors to whole days. */
  spans?: Partial<Record<RangeFieldKey, number>>;
  flags: Record<RowFlag, boolean | null>;
  /** The row's Sigma contract (contractFromBadges); null = none — an external
   *  pair, a legacy plain launch, a split with no holders share — or a row
   *  whose surface carries no contract facts. */
  contract: ContractKey | null;
  contractParams: ContractParams;
};

function unknownValues(): Record<RangeFieldKey, number | null> {
  const v = {} as Record<RangeFieldKey, number | null>;
  for (const f of RANGE_FIELDS) v[f.key] = null;
  return v;
}

function unknownFlags(): Record<RowFlag, boolean | null> {
  return {
    dexPaid: null,
    twitter: null,
    website: null,
    telegram: null,
    tiktok: null,
    live: null,
    xProfile: null,
    devSold: null,
    open: null,
    whitelist: null,
    thresholdMet: null,
  };
}

function unknownContractParams(): ContractParams {
  return { buybackPct: null, holdersPct: null, goldenHour: null };
}

/** A finite number, else null. Accepts `number | null | undefined` so the
 *  adapters compile whether a board types a field as nullable or not. */
function finiteOrNull(n: number | null | undefined): number | null {
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/* ── quote classification ─────────────────────────────────────────────── */

/** EVM addresses compare lowercase; Solana mints are case-sensitive. */
const addrKey = (a: string): string => (a.startsWith("0x") ? a.toLowerCase() : a);

/** Asset class by address, from the two hand-curated registries — the
 *  catalogue (PUMP_PAIRS) first, the admission registry (QUOTE_ASSETS) over
 *  it, the same precedence quoteClassOf and dexScreenerData's
 *  CLASS_BY_SOLANA_MINT use. Exact address match, never a symbol guess. */
const CLASS_BY_ADDRESS: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const p of PUMP_PAIRS) if (p.address) m.set(addrKey(p.address), p.class);
  for (const a of QUOTE_ASSETS) if (a.address) m.set(addrKey(a.address), a.class);
  return m;
})();

/** "USD₮0" (Tether's on-chain spelling) reads as USDT0. */
const normSymbol = (s: string): string => s.toUpperCase().replace(/₮/g, "T");

/** A DEX row's pool quote. STOCK is classified HERE, from `quote.address`
 *  against the equity registry: the mapper applies the registry to the row's
 *  own token, never to its quote (dexScreenerData quoteFor), and Stage 1 does
 *  not change the mapper (doc §2.3). A null quote is OTHER (doc §3.3 #4). */
export function dexRowQuote(quote: DexRow["quote"], chain: DexChain): RowQuote {
  if (!quote) return "other";
  if (quote.address && CLASS_BY_ADDRESS.get(addrKey(quote.address)) === "equity") return "stock";
  const sym = normSymbol(quote.symbol);
  if (sym === "USDC") return "usdc";
  if (sym === "USDT" || sym === "USDT0") return "usdt";
  const native = nativeSymbolOf(chain);
  if (sym === native || sym === `W${native}`) return "native";
  return "other";
}

/** A Terminal row's quote, from its registry key. A null key is the chain's
 *  native coin (TBR quoteAssetKey: "null = the row predates the column").
 *  STOCK via isEquityQuote — the same test the STOCK chip uses. */
export function terminalRowQuote(key: string | null | undefined): RowQuote {
  if (!key) return "native";
  if (isEquityQuote(key)) return "stock";
  if (quoteClassOf(key) === "native") return "native";
  const sym = normSymbol(quoteAssetByKey(key)?.symbol ?? PUMP_PAIRS.find((p) => p.key === key)?.symbol ?? "");
  if (sym === "USDC") return "usdc";
  if (sym === "USDT" || sym === "USDT0") return "usdt";
  return "other";
}

/** The chip a row's quote reads as under a scope. The native chip is SOL
 *  under All chains and Solana, so another chain's native coin counts as
 *  OTHER there; once that chain alone is scoped, its native coin IS the
 *  native chip (labelled ETH / BNB / HYPE, doc §3.5). */
export function quoteChipFor(rowQuote: RowQuote, rowChain: DexChain | null, scope: ChainScope): QuoteKey {
  if (rowQuote !== "native") return rowQuote;
  if (rowChain === "solana") return "sol";
  return scope !== "all" && rowChain === scope ? "sol" : "other";
}

export function quoteMatches(
  rowQuote: RowQuote,
  rowChain: DexChain | null,
  selected: QuoteKey[] | "all",
  scope: ChainScope
): boolean {
  return selected === "all" || selected.includes(quoteChipFor(rowQuote, rowChain, scope));
}

/* ── the row's contract (doc §6.2) ────────────────────────────────────── */

/**
 * The filter's contract for a RESOLVED badge set — resolveTokenBadges'
 * answer, the one every surface already renders its glyph from:
 *  • Big Red when armed. It wins over a split that has a holders share, as
 *    it wins the glyph slot (the resolver's display tiebreak).
 *  • Gold Standard when the resolved split's holders share is above 0 — the
 *    product rule at creation. A legacy Gold row resolves as 0 / 0 / leg and
 *    lands here.
 *  • Else none: no badges (an external pair), a legacy plain launch, or a
 *    split with no holders share and no Big Red.
 * Bagwork is never returned — no launch carries it (doc §6.2).
 */
export function contractFromBadges(b: Pick<TokenBadges, "contract" | "split"> | null | undefined): ContractKey | null {
  if (!b) return null;
  if (b.contract === "bigRed") return "bigRed";
  return b.split && b.split.holdersBps > 0 ? "goldStandard" : null;
}

/** Whole bps → percent; not a finite number → null (unknown). */
function pctOfBps(bps: number | null | undefined): number | null {
  const v = finiteOrNull(bps);
  return v === null ? null : v / 100;
}

/** goldHourUtc → "an hour is set": 0–23 → true; the chain's 255 ("no hour",
 *  fees.ts LaunchSplitBps.holdersBps) → false; null — not recorded — or any
 *  other value → unknown, which fails the set toggle. */
function goldenHourOf(hour: number | null | undefined): boolean | null {
  if (typeof hour !== "number" || !Number.isInteger(hour)) return null;
  if (hour >= 0 && hour <= 23) return true;
  return hour === 255 ? false : null;
}

/* ── adapters ─────────────────────────────────────────────────────────── */

/**
 * A DEX board row → FilterableRow.
 *
 *  • Volume and Txns read the by-window maps' 24h entries, which keep nulls
 *    (dexScreenerData:347-358) — never the orZero'd volumeUsd24h / txns24h.
 *  • Market Cap and Liquidity are read as-is; Stage 1 drops their orZero in
 *    the mapper, so null arrives as null. A non-finite value is unknown.
 *  • Protocol: Sigma wins; else the pool's dexId (protocolForVenue).
 *  • Holders: the row hardcodes null today (Stage 2 serves it); B. curve %
 *    and the creator handle are not on DEX rows at all until Stage 2.
 *  • Contract: `row.features` IS the resolver's answer for the joined launch
 *    facts (dexScreenerData featuresFor → resolveTokenBadges), so it is read
 *    as-is; an external pair's is all-null → no contract. The facts carry no
 *    bigRedBuybackBps and no goldHourUtc, so those stay unknown (the registry
 *    keeps both "none" on the DEX).
 */
export function fromDexRow(row: DexRow): FilterableRow {
  const l = row.launch;
  const badges = row.features;
  const values = unknownValues();
  values["metrics.mcap"] = finiteOrNull(row.marketCapUsd);
  values["metrics.liquidity"] = finiteOrNull(row.liquidityUsd);
  values["metrics.volume24h"] = finiteOrNull(row.volumeByWindow?.["24h"]);
  values["metrics.txns24h"] = finiteOrNull(row.txnsByWindow?.["24h"]);
  values["audit.age"] = row.ageHours === null ? null : finiteOrNull(row.ageHours * 3_600);
  values["audit.holders"] = finiteOrNull(row.holders);
  return {
    chain: row.chain,
    isSigma: row.isSigma,
    protocol: protocolForVenue(row.quote?.dexId, row.isSigma),
    quote: dexRowQuote(row.quote, row.chain),
    // Today's top-bar haystack (DexScreener: ticker, name, mint, creator).
    // The creator is "" on real rows (dexScreenerData:301).
    haystack: `${l.ticker} ${l.name} ${l.mint} ${l.creator ?? ""}`.toLowerCase(),
    creatorHandle: null,
    twitterHandle: null,
    values,
    flags: unknownFlags(),
    contract: contractFromBadges(badges),
    contractParams: {
      buybackPct: null,
      holdersPct: badges && badges.split ? badges.split.holdersBps / 100 : null,
      goldenHour: null,
    },
  };
}

/** The route's two creator-handle fallbacks (api/terminal/board/route.ts:165:
 *  `username ?? creatorAddress ?? "unknown"`) are not handles. Without this
 *  `@unknown` would match every creatorless row. Stage 2 serializes the
 *  username separately so nothing has to be guessed. */
function terminalCreatorHandle(e: TerminalEntry): string | null {
  const raw = e.launch.creator;
  if (!raw || raw === "unknown") return null;
  if (raw === e.devWalletAddress || raw === e.launch.creatorWallet) return null;
  return normalizeHandle(raw) || null;
}

/** ISO time → age in seconds at `now`; unparseable → null (unknown). */
function ageSecondsSince(iso: string, now: number): number | null {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, (now - t) / 1_000) : null;
}

/**
 * A Terminal board entry → FilterableRow.
 *
 * ⚠️ F215 STAYS DEFERRED (founder 2026-09-27; doc §5 Q5): the board route
 * still coerces a null cap and volume to 0 (route.ts:149-150), and Stage 1
 * does not touch it. This adapter reads that 0 as UNKNOWN instead:
 *  • cap 0 → null. A cap of 0 only means the launch has no price.
 *  • volume 0 → null ONLY when the cap is also 0: the price withhold clears
 *    the USD columns together, so 0 + 0 is unpriced. A priced row with 0
 *    volume is a real, quiet token, and its 0 stays 0 (the sweep writes a
 *    measured 0, aggregateSweep.ts:441-447).
 *  • creator handle: the wallet / "unknown" fallbacks → null.
 *  • quote: a null or native key is the row's chain's native coin — SOL on a
 *    solana row, ETH on a robinhood row (OTHER under All chains).
 *  • contract: the entry's raw `features` through resolveTokenBadges, the
 *    same call TerminalTokenRow draws its glyph from; Big Red's buyback share
 *    and Gold's hour are the board route's bigRedBuybackBps / goldHourUtc,
 *    carried onto the entry verbatim (null = not recorded → unknown).
 *
 * ⚠️ NEVER READ the entry's mock or invented fields: top10Pct, proHolders,
 * bundlePct, insiderPct, snipers and views are hardcoded 0 by the route, and
 * twitterUrl / launch.socials.twitter are the mapper's invented
 * `x.com/<handle>` (source.ts:297, 374). `trades` is a lifetime curve count,
 * not 24h txns. The registry keeps every one of those fields "none" on the
 * Terminal; this adapter leaves them unknown so a registry slip still cannot
 * filter on a fake.
 */
export function fromTerminalEntry(e: TerminalEntry, now: number = Date.now()): FilterableRow {
  const l = e.launch;
  const chain: DexChain = l.chain ?? "solana";
  const isSigma = e.isSigma !== false;
  const cap = l.marketCapUsd;
  const badges = resolveTokenBadges({ ...e.features, chain: badgeChainFrom(l.chain) });
  const values = unknownValues();
  values["metrics.mcap"] = cap === 0 ? null : finiteOrNull(cap);
  values["metrics.volume24h"] = l.volumeUsd24h === 0 && cap === 0 ? null : finiteOrNull(l.volumeUsd24h);
  values["metrics.curvePct"] = finiteOrNull(e.bondingPct);
  values["audit.holders"] = finiteOrNull(l.holders);
  // launchedAt is the route's liveAt ?? createdAt.
  values["audit.age"] = ageSecondsSince(l.launchedAt, now);
  return {
    chain,
    isSigma,
    // Every Terminal row is a Sigma launch; no venue is served for any other.
    protocol: isSigma ? "sigma" : "unknownVenue",
    quote: terminalRowQuote(e.features.quoteAssetKey),
    // Today's column search haystack: ticker, name, creator (TerminalBoard).
    haystack: `${l.ticker} ${l.name} ${l.creator === "unknown" ? "" : l.creator}`.toLowerCase(),
    creatorHandle: terminalCreatorHandle(e),
    twitterHandle: null,
    values,
    flags: unknownFlags(),
    contract: contractFromBadges(badges),
    contractParams: {
      buybackPct: pctOfBps(e.bigRedBuybackBps),
      holdersPct: badges.split ? badges.split.holdersBps / 100 : null,
      goldenHour: goldenHourOf(e.goldHourUtc),
    },
  };
}

/** Seconds left in a pre-launch airdrop window at `now`: the live
 *  `closesAt` (the chain's claim_end, else the registered window), else the
 *  floored `hoursLeft`; null when neither is known. Never negative — a window
 *  that has just closed reads 0 until the list drops it. */
export function countdownSeconds(p: Pick<GrindProjectVM, "closesAt" | "hoursLeft">, now: number = Date.now()): number | null {
  if (p.closesAt) {
    const t = Date.parse(p.closesAt);
    if (Number.isFinite(t)) return Math.max(0, (t - now) / 1_000);
  }
  const hours = finiteOrNull(p.hoursLeft);
  return hours === null ? null : Math.max(0, hours * 3_600);
}

/**
 * A Communities Pre-launch project → FilterableRow (doc §6.3). The rows are
 * the ones the Pre-launch tab already loads (GrindProjectVM, rendered as its
 * CommunityCardVM); nothing is fetched for the filter.
 *
 *  • Every row is a Sigma launch: isSigma, protocol "sigma". Chain: the
 *    card's chain, absent → Solana (the card's own rule).
 *  • Keywords: ticker, name and #hashtag.
 *  • Sigma handle: the card's creator handle ONLY when it is a real Sigma
 *    user (`isReal`) — otherwise it is a truncated wallet or "", never a
 *    handle, and must not match one.
 *  • Market Cap: card.marketCapUsd (null until priced → unknown). Holders:
 *    card.holderCount. Age: card.ageDays, whole days → seconds, spanning
 *    one day — the card FLOORS its age (discovery.ts), so "0 days" is any
 *    age under 24h and must not fail a 10-minute minimum.
 *  • The campaign: Countdown (countdownSeconds at `now`, so it moves with
 *    the clock the caller passes), allocation %, wallets required and
 *    qualified, farming (participants), points (totalPoints); the mode and
 *    the chain-latched thresholdMet for the toggles.
 *  • No pool quote and no contract facts: Quote Tokens and Sigma Contracts
 *    are not covered on this surface, so `quote` and `contract` are
 *    placeholders the predicate never reads.
 */
export function fromGrindProject(p: GrindProjectVM, now: number = Date.now()): FilterableRow {
  const c = p.card;
  const values = unknownValues();
  values["metrics.mcap"] = finiteOrNull(c.marketCapUsd);
  values["audit.holders"] = finiteOrNull(c.holderCount);
  const ageDays = finiteOrNull(c.ageDays);
  values["audit.age"] = ageDays === null ? null : ageDays * 86_400;
  values["prelaunch.countdown"] = countdownSeconds(p, now);
  values["prelaunch.allocation"] = finiteOrNull(p.allocationPct);
  values["prelaunch.walletsRequired"] = finiteOrNull(p.walletsRequired);
  values["prelaunch.walletsQualified"] = finiteOrNull(p.walletsQualified);
  values["prelaunch.farming"] = finiteOrNull(p.participants);
  values["prelaunch.points"] = finiteOrNull(p.totalPoints);
  const flags = unknownFlags();
  flags.open = p.mode === "OPEN";
  flags.whitelist = p.mode === "WHITELIST";
  flags.thresholdMet = p.thresholdMet === true;
  return {
    chain: c.chain ?? "solana",
    isSigma: true,
    protocol: "sigma",
    quote: "other",
    haystack: `${p.ticker} ${p.name}${p.hashtag ? ` #${p.hashtag}` : ""}`.toLowerCase(),
    creatorHandle: c.creator.isReal ? normalizeHandle(c.creator.handle) || null : null,
    twitterHandle: null,
    values,
    spans: ageDays === null ? undefined : { "audit.age": 86_400 },
    flags,
    contract: null,
    contractParams: unknownContractParams(),
  };
}

/* ── the predicate ────────────────────────────────────────────────────── */

type RowTest = (r: FilterableRow) => boolean;

/** Toggle tests. Each requires a KNOWN value: null fails (semantics 2). */
const TOGGLE_TEST: Record<ToggleFieldKey, RowTest> = {
  "audit.hideDevSold": (r) => r.flags.devSold === false,
  "socials.dexPaid": (r) => r.flags.dexPaid === true,
  "socials.twitter": (r) => r.flags.twitter === true,
  "socials.website": (r) => r.flags.website === true,
  "socials.telegram": (r) => r.flags.telegram === true,
  "socials.tiktok": (r) => r.flags.tiktok === true,
  "socials.atLeastOne": (r) =>
    r.flags.twitter === true || r.flags.website === true || r.flags.telegram === true || r.flags.tiktok === true,
  "socials.onlyLive": (r) => r.flags.live === true,
  "socials.xProfileOnly": (r) => r.flags.xProfile === true,
  "socials.noX": (r) => r.flags.twitter === false,
  "socials.onlyX": (r) =>
    r.flags.twitter === true && r.flags.website === false && r.flags.telegram === false && r.flags.tiktok === false,
  "prelaunch.openOnly": (r) => r.flags.open === true,
  "prelaunch.whitelistOnly": (r) => r.flags.whitelist === true,
  "prelaunch.thresholdMet": (r) => r.flags.thresholdMet === true,
};

/** A range's parsed bounds in the field's unit (age → seconds), or null when
 *  neither bound constrains. An unparseable bound constrains nothing here;
 *  rangeError blocks Apply on it instead. */
function boundsOf(range: Range | AgeRange, unit: BoundUnit): { min: number | null; max: number | null } | null {
  let min = parseBound(range.min, unit);
  let max = parseBound(range.max, unit);
  if (min === null && max === null) return null;
  if (unit === "age" && "minUnit" in range) {
    if (min !== null) min = ageToSeconds(min, range.minUnit);
    if (max !== null) max = ageToSeconds(max, range.maxUnit);
  }
  return { min, max };
}

/** "Above" for Hide reused X. Blank reads as 0 (Axiom's default: hide any
 *  reuse); unparseable text constrains nothing and blocks Apply instead. */
function hideReusedAbove(set: FilterSet): number | null {
  const raw = set.socials.hideReusedX.above;
  return raw.trim() === "" ? 0 : parseAbbrev(raw);
}

/**
 * Compile a set for one board into a single row test, or null when nothing
 * in the set applies on that board (the caller then skips adapting rows).
 */
export function compileSet(set: FilterSet, surface: Surface, scope: ChainScope = "all"): RowTest | null {
  const tests: RowTest[] = [];
  const coverage = (key: FieldKey) => FIELD_BY_KEY[key].surfaces[surface];

  // 6. Keywords.
  if (set.keywords.include.length && coverage("keywords.include") !== "none") {
    const words = set.keywords.include.map((w) => w.toLowerCase());
    tests.push((r) => words.every((w) => r.haystack.includes(w)));
  }
  if (set.keywords.exclude.length && coverage("keywords.exclude") !== "none") {
    const words = set.keywords.exclude.map((w) => w.toLowerCase());
    tests.push((r) => !words.some((w) => r.haystack.includes(w)));
  }

  // 4. Chip groups. A board covering any chip of the group evaluates the whole
  // group, because it KNOWS each of its rows' venue: every Terminal row is a
  // Sigma launch, so "Pump only" leaves the Terminal empty — it has no Pump
  // tokens — and deselecting Sigma hides the Terminal's rows.
  if (set.protocols !== "all" && coverage("protocols") !== "none") {
    const selected = new Set<ProtocolKey>(set.protocols);
    tests.push((r) => selected.has(r.protocol));
  }
  if (set.quotes !== "all" && coverage("quotes") !== "none") {
    const selected = set.quotes;
    tests.push((r) => quoteMatches(r.quote, r.chain, selected, scope));
  }

  // 2–3. Ranges: inclusive; unknown fails; sigma-rows → unknown off Sigma rows.
  for (const f of RANGE_FIELDS) {
    const c = coverage(f.key);
    if (c === "none") continue;
    const b = boundsOf(getRange(set, f.key), f.unit);
    if (!b) continue;
    const key = f.key;
    const sigmaRowsOnly = c === "sigma-rows";
    tests.push((r) => {
      const v = sigmaRowsOnly && !r.isSigma ? null : r.values[key];
      if (v === null) return false;
      // A bucket [v, v + span) meets a min its top passes, a max its floor does.
      const span = r.spans?.[key];
      return (b.min === null || (span ? v + span > b.min : v >= b.min)) && (b.max === null || v <= b.max);
    });
  }

  // 5. Toggles, ANDed.
  for (const f of TOGGLE_FIELDS) {
    const c = coverage(f.key);
    if (c === "none" || !getToggle(set, f.key)) continue;
    const test = TOGGLE_TEST[f.key];
    tests.push(c === "sigma-rows" ? (r) => r.isSigma && test(r) : test);
  }

  // Include Twitter Handles: the row's X handle must be listed.
  if (set.socials.twitterHandles.length && coverage("socials.twitterHandles") !== "none") {
    const handles = new Set(set.socials.twitterHandles.map((h) => h.toLowerCase()));
    tests.push((r) => r.twitterHandle !== null && handles.has(r.twitterHandle));
  }

  // 7. Sigma Handles.
  if (set.socials.sigmaHandles.length && coverage("socials.sigmaHandles") !== "none") {
    const include = new Set(set.socials.sigmaHandles.filter((c) => c.mode === "include").map((c) => c.handle));
    const exclude = new Set(set.socials.sigmaHandles.filter((c) => c.mode === "exclude").map((c) => c.handle));
    tests.push((r) => {
      const h = r.creatorHandle;
      if (include.size > 0 && (h === null || !include.has(h))) return false;
      return h === null || !exclude.has(h);
    });
  }

  // Hide reused X: hide rows whose X has been reused more than "Above".
  if (set.socials.hideReusedX.on && coverage("socials.hideReusedX") !== "none") {
    const above = hideReusedAbove(set);
    if (above !== null) {
      tests.push((r) => {
        const v = r.values["socials.xReuses"];
        return v !== null && v <= above;
      });
    }
  }

  if (tests.length === 0) return null;
  return (r) => {
    // 8. Chain scope: these filters govern the scoped chain's rows only.
    if (scope !== "all" && r.chain !== scope) return true;
    for (const t of tests) if (!t(r)) return false;
    return true;
  };
}

/** Does `row` pass `set` on `surface` under the chain `scope`? */
export function rowPasses(row: FilterableRow, set: FilterSet, surface: Surface, scope: ChainScope = "all"): boolean {
  const test = compileSet(set, surface, scope);
  return test === null || test(row);
}

/** How many of the set's constraints this board cannot apply — the Filter
 *  button's "N filters not applied here" tooltip. */
export function skippedHere(set: FilterSet, surface: Surface): number {
  return activeConstraints(set).filter((k) => FIELD_BY_KEY[k].surfaces[surface] === "none").length;
}

/* ── the Sigma Contracts set (doc §6.2) ───────────────────────────────── */

/** A row's value for a contract range control. */
function contractParamValue(r: FilterableRow, key: ContractRangeKey): number | null {
  return key === "bigRed.buyback" ? r.contractParams.buybackPct : r.contractParams.holdersPct;
}

/**
 * Compile the Sigma Contracts set for one surface into a single row test, or
 * null when nothing in it applies there (the Communities Pre-launch list
 * carries no contract facts, so the whole set is skipped on it).
 *
 *  • The pick: "all" filters nothing; a narrower pick passes only rows whose
 *    contract is picked — a no-contract row fails, as an unpicked venue chip
 *    does. A surface covering any chip evaluates the whole pick (it knows
 *    each row's contract), so a pick left with Bagwork alone matches nothing.
 *  • Each contract's controls apply ONLY to rows of that contract: every
 *    other row passes them untouched. On a row of that contract an unknown
 *    value fails a set bound.
 *  • Chain scope: rows outside it pass through, as for every set.
 */
export function compileContracts(c: ContractsConfig, surface: Surface, scope: ChainScope = "all"): RowTest | null {
  const tests: RowTest[] = [];
  if (c.pick !== "all" && contractPickCovered(surface)) {
    const picked = new Set<ContractKey>(c.pick);
    tests.push((r) => r.contract !== null && picked.has(r.contract));
  }
  for (const p of CONTRACT_PARAMS) {
    const cv = p.surfaces[surface];
    if (cv === "none") continue;
    const own = p.contract;
    const sigmaRowsOnly = cv === "sigma-rows";
    if (p.kind === "toggle") {
      if (!c.gold.goldenHour) continue;
      tests.push((r) => r.contract !== own || ((!sigmaRowsOnly || r.isSigma) && r.contractParams.goldenHour === true));
      continue;
    }
    const key = p.key as ContractRangeKey;
    const b = boundsOf(getContractRange(c, key), p.unit);
    if (!b) continue;
    tests.push((r) => {
      if (r.contract !== own) return true;
      const v = sigmaRowsOnly && !r.isSigma ? null : contractParamValue(r, key);
      if (v === null) return false;
      return (b.min === null || v >= b.min) && (b.max === null || v <= b.max);
    });
  }
  if (tests.length === 0) return null;
  return (r) => {
    if (scope !== "all" && r.chain !== scope) return true;
    for (const t of tests) if (!t(r)) return false;
    return true;
  };
}

/** Does `row` pass the Sigma Contracts set on `surface` under `scope`? */
export function contractsPass(row: FilterableRow, c: ContractsConfig, surface: Surface, scope: ChainScope = "all"): boolean {
  const test = compileContracts(c, surface, scope);
  return test === null || test(row);
}

/** Is one Sigma Contracts constraint applied on `surface`? */
function contractConstraintApplies(k: "pick" | ContractParamKey, surface: Surface): boolean {
  if (k === "pick") return contractPickCovered(surface);
  return CONTRACT_PARAMS.some((p) => p.key === k && p.surfaces[surface] !== "none");
}

/** How many Sigma Contracts constraints `surface` cannot apply — every one
 *  of them on the Pre-launch list; Big Red's buyback share and the Golden
 *  Hour toggle on the DEX, whose rows carry neither. */
export function skippedContractsHere(c: ContractsConfig, surface: Surface): number {
  return activeContractConstraints(c).filter((k) => !contractConstraintApplies(k, surface)).length;
}

/**
 * Filter a surface's rows by the live state. Each row is routed to the set of
 * the tab it belongs to (`tabOf`); the DEX board routes every row to Migrated.
 * The slot's Sigma Contracts set then applies on top, wherever the surface
 * covers it (doc §6.2). With the master switch off the rows come back
 * unchanged — the same array, as they do when every row passes.
 */
export function filterForSurface<T>(
  rows: T[],
  adapt: (r: T) => FilterableRow,
  state: SigmaFiltersState,
  surface: Surface,
  tabOf: (r: T) => TabKey
): T[] {
  if (!state.enabled) return rows;
  const config = state.slots[state.active];
  const contracts = compileContracts(config.contracts, surface, config.scope);
  const compiled: Partial<Record<TabKey, RowTest | null>> = {};
  const out = rows.filter((r) => {
    const tab = tabOf(r);
    let test = compiled[tab];
    if (test === undefined) {
      test = compileSet(config.sets[tab], surface, config.scope);
      compiled[tab] = test;
    }
    if (test === null && contracts === null) return true;
    const row = adapt(r);
    return (test === null || test(row)) && (contracts === null || contracts(row));
  });
  return out.length === rows.length ? rows : out;
}

/** The DEX board: every row follows the Migrated set (doc §3.3 routing). */
export function filterDexRows(rows: DexRow[], state: SigmaFiltersState): DexRow[] {
  return filterForSurface(rows, fromDexRow, state, "dex", () => DEX_BOARD_TAB);
}

/** One Terminal column: New → New Pairs, Rising → Final Stretch, Graduated
 *  → Migrated (the column is the routing unit, not the entry). */
export function filterTerminalColumn(
  entries: TerminalEntry[],
  state: SigmaFiltersState,
  bucket: TerminalBucket
): TerminalEntry[] {
  const tab = TERMINAL_BUCKET_TAB[bucket];
  return filterForSurface(entries, (e) => fromTerminalEntry(e), state, "terminal", () => tab);
}

/** The Communities Pre-launch list (doc §6.3): every project follows the
 *  Pre-Launch set. `now` is the clock the Countdown is measured against —
 *  pass a ticking one so a "closes within 2h" filter follows the countdown
 *  the cards show. The Sigma Contracts set is skipped here (no contract
 *  facts on these rows). */
export function filterCommunitiesPreLaunch(
  projects: GrindProjectVM[],
  state: SigmaFiltersState,
  now: number = Date.now()
): GrindProjectVM[] {
  return filterForSurface(projects, (p) => fromGrindProject(p, now), state, "communities", () => COMMUNITIES_TAB);
}

/** What a surface's Filter button shows for the filters it uses — its tab's
 *  set plus the slot's Sigma Contracts set: `count` lights the dot (solid
 *  while `enabled`, hollow while off) and `skipped` — the constraints among
 *  them this surface cannot apply — feeds the "N filters not applied here"
 *  tooltip. Contracts count like any field: on the Pre-launch list, which
 *  carries no contract facts, each one is counted AND reported skipped, as
 *  Holders is on the DEX. */
export function filterButtonStatus(
  state: SigmaFiltersState,
  surface: Surface,
  tab: TabKey
): { enabled: boolean; count: number; skipped: number } {
  const config = state.slots[state.active];
  const set = config.sets[tab];
  return {
    enabled: state.enabled,
    count: activeConstraints(set).length + activeContractConstraints(config.contracts).length,
    skipped: skippedHere(set, surface) + skippedContractsHere(config.contracts, surface),
  };
}

/* ── validity (the modal's Apply gate) ────────────────────────────────── */

export const RANGE_ORDER_ERROR = "Min is above max";
export const NOT_A_NUMBER_ERROR = "Enter a number";

/** A range row's error, or null. Blank bounds are fine; non-blank text must
 *  parse (it would otherwise filter nothing, silently); min may not exceed
 *  max — compared in seconds for Age, whose sides carry separate units. */
export function rangeError(range: Range | AgeRange, unit?: BoundUnit): string | null {
  const u: BoundUnit = unit !== undefined ? unit : "minUnit" in range ? "age" : null;
  const minText = range.min.trim();
  const maxText = range.max.trim();
  const min = minText ? parseBound(minText, u) : null;
  const max = maxText ? parseBound(maxText, u) : null;
  if ((minText && min === null) || (maxText && max === null)) return NOT_A_NUMBER_ERROR;
  if (min === null || max === null) return null;
  const lo = u === "age" && "minUnit" in range ? ageToSeconds(min, range.minUnit) : min;
  const hi = u === "age" && "maxUnit" in range ? ageToSeconds(max, range.maxUnit) : max;
  return lo > hi ? RANGE_ORDER_ERROR : null;
}

/** What blocks Apply: a column tab's field, or a Sigma Contracts control
 *  (tab "contracts", section "contracts", key a ContractFieldId). */
export type InvalidField =
  | {
      tab: TabKey;
      key: FieldKey;
      /** The field's plain name, for "Liquidity: Min is above max". */
      label: string;
      section: FieldSection;
      message: string;
    }
  | {
      tab: ContractsTab;
      key: ContractFieldId;
      label: string;
      section: "contracts";
      message: string;
    };

/** A column tab's fields in display order: the keyword row above the section
 *  tabs, then each section in the order that tab shows them (Pre-Launch
 *  first on the Pre-Launch tab). */
function fieldsInDisplayOrder(tab: TabKey): readonly FieldDef[] {
  const order = sectionTabsFor(tab).map((s) => s.key);
  const rank = (f: FieldDef) => {
    const s = sectionTabOf(f.section);
    return s === null ? -1 : order.indexOf(s);
  };
  return FIELD_REGISTRY.map((f, i) => ({ f, i })) // stable: registry order within a section
    .sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i)
    .map(({ f }) => f);
}

function firstInvalidInSet(set: FilterSet, tab: TabKey): InvalidField | null {
  for (const f of fieldsInDisplayOrder(tab)) {
    if (!coverageOnTab(f.key, tab).enabled) continue;
    let message: string | null = null;
    if (f.kind === "range") {
      message = rangeError(getRange(set, f.key as RangeFieldKey), f.unit);
    } else if (f.key === "protocols" && set.protocols !== "all" && set.protocols.length === 0) {
      message = "Select at least one protocol";
    } else if (f.key === "quotes" && set.quotes !== "all" && set.quotes.length === 0) {
      message = "Select at least one quote token";
    } else if (f.key === "socials.hideReusedX" && set.socials.hideReusedX.on && hideReusedAbove(set) === null) {
      message = NOT_A_NUMBER_ERROR;
    }
    if (message) return { tab, key: f.key, label: f.name, section: f.section, message };
  }
  return null;
}

/** The Sigma Contracts controls that block Apply: a pick with no selectable
 *  chip left (only Bagwork, or none) would hide every row that carries
 *  contract facts; and a bad range on an enabled control. */
function firstInvalidInContracts(c: ContractsConfig): InvalidField | null {
  if (c.pick !== "all" && !c.pick.some((k) => SELECTABLE_CONTRACT_KEYS.includes(k))) {
    return { tab: CONTRACTS_TAB, key: "contracts.pick", label: "Sigma Contracts", section: "contracts", message: "Select at least one contract" };
  }
  for (const p of CONTRACT_PARAMS) {
    if (p.kind !== "range" || !contractParamCoverage(p.key).enabled) continue;
    const message = rangeError(getContractRange(c, p.key as ContractRangeKey), p.unit);
    if (message) return { tab: CONTRACTS_TAB, key: `contracts.${p.key}`, label: p.name, section: "contracts", message };
  }
  return null;
}

/**
 * The first field that blocks Apply, in the strip's tab order (New Pairs,
 * Final Stretch, Migrated, Sigma Contracts, Pre-Launch) then display order,
 * or null.
 *
 * Only fields ENABLED on their tab are checked: a value sitting in a disabled
 * field (an import from a later stage, say) filters nothing there and cannot
 * be edited, so it must not lock Apply. Besides bad ranges, an inclusion set
 * with every chip off blocks Apply — it would hide every row — and Hide
 * reused X needs a number in Above when its text is not blank.
 */
export function firstInvalidField(config: FilterConfig): InvalidField | null {
  for (const tab of FILTER_TABS) {
    const bad = tab === CONTRACTS_TAB ? firstInvalidInContracts(config.contracts) : firstInvalidInSet(config.sets[tab], tab);
    if (bad) return bad;
  }
  return null;
}
