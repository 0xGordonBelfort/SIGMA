// Sigma Filters — how a set filters a row (docs/sigma-filters-design-2026-11-04.md
// §3.3). Two adapters map each board's row onto ONE FilterableRow, with null
// for anything unknown; one predicate evaluates a set against it, driven by
// the field registry's coverage. Isomorphic (no React, no storage) so Stage 2
// can run the same predicate inside a route.
//
// Semantics, in the doc's numbering:
//  1. A field the board doesn't cover is SKIPPED on that board (and counted by
//     skippedHere for the "N filters not applied here" tooltip).
//  2. An unknown value on a covered board FAILS a bound that is set — never 0,
//     never a pass. A "sigma-rows" field on a non-Sigma row is unknown.
//  3. Ranges are inclusive. Min above max blocks Apply (rangeError).
//  4. Protocols and Quote Tokens are inclusion sets; "all" filters nothing.
//  5. Socials toggles are ANDed; At Least One Social is an OR.
//  6. Keywords: every include is a substring of the haystack, no exclude is.
//  7. Sigma Handles: in the include list (when non-empty), not in the exclude
//     list. A row with no Sigma handle fails an include list, passes an exclude.
//  8. Chain scope: rows on a chain outside the scope pass through unfiltered.

import type { DexChain, DexRow } from "@/components/launchpad/dexScreenerData";
import type { TerminalBucket, TerminalEntry } from "@/components/launchpad/terminalData";
import { QUOTE_ASSETS, quoteAssetByKey } from "@/lib/launchpad/quoteAssets";
import { PUMP_PAIRS } from "@/lib/launchpad/pumpPairs";
import { isEquityQuote, quoteClassOf } from "@/lib/launchpad/quoteClass";
import { normalizeHandle } from "@/lib/launchpad/whitelist";
import {
  DEX_BOARD_TAB,
  FIELD_BY_KEY,
  FIELD_REGISTRY,
  RANGE_FIELDS,
  TERMINAL_BUCKET_TAB,
  TOGGLE_FIELDS,
  coverageOnTab,
  nativeSymbolOf,
  protocolForVenue,
  type FieldKey,
  type FieldSection,
  type ProtocolKey,
  type QuoteKey,
  type RangeFieldKey,
  type ToggleFieldKey,
} from "./fields";
import {
  TAB_KEYS,
  activeConstraints,
  getRange,
  getToggle,
  type AgeRange,
  type ChainScope,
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

/** Boolean facts the socials / audit toggles read. All unknown (null) in
 *  Stage 1 — no board serves a real value for any of them yet. */
export type RowFlag = "dexPaid" | "twitter" | "website" | "telegram" | "tiktok" | "live" | "xProfile" | "devSold";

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
  /** Every range field's value in the field's own unit (age in SECONDS,
   *  percents as 0–100, USD as dollars); null = unknown. */
  values: Record<RangeFieldKey, number | null>;
  flags: Record<RowFlag, boolean | null>;
};

function unknownValues(): Record<RangeFieldKey, number | null> {
  const v = {} as Record<RangeFieldKey, number | null>;
  for (const f of RANGE_FIELDS) v[f.key] = null;
  return v;
}

function unknownFlags(): Record<RowFlag, boolean | null> {
  return { dexPaid: null, twitter: null, website: null, telegram: null, tiktok: null, live: null, xProfile: null, devSold: null };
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
 */
export function fromDexRow(row: DexRow): FilterableRow {
  const l = row.launch;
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
      return (b.min === null || v >= b.min) && (b.max === null || v <= b.max);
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

/**
 * Filter a board's rows by the live state. Each row is routed to the set of
 * the tab it belongs to (`tabOf`); the DEX board routes every row to Migrated.
 * With the master switch off the rows come back unchanged — the same array,
 * as they do when every row passes.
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
  const compiled: Partial<Record<TabKey, RowTest | null>> = {};
  const out = rows.filter((r) => {
    const tab = tabOf(r);
    let test = compiled[tab];
    if (test === undefined) {
      test = compileSet(config.sets[tab], surface, config.scope);
      compiled[tab] = test;
    }
    return test === null || test(adapt(r));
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

/** What a board's Filter button shows for the set it uses: `count` lights the
 *  dot (solid while `enabled`, hollow while off) and `skipped` feeds the
 *  "N filters not applied here" tooltip. */
export function filterButtonStatus(
  state: SigmaFiltersState,
  surface: Surface,
  tab: TabKey
): { enabled: boolean; count: number; skipped: number } {
  const set = state.slots[state.active].sets[tab];
  return { enabled: state.enabled, count: activeConstraints(set).length, skipped: skippedHere(set, surface) };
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

export type InvalidField = {
  tab: TabKey;
  key: FieldKey;
  /** The field's plain name, for "Liquidity: Min is above max". */
  label: string;
  section: FieldSection;
  message: string;
};

/**
 * The first field that blocks Apply, in tab then display order, or null.
 *
 * Only fields ENABLED on their tab are checked: a value sitting in a disabled
 * field (an import from a later stage, say) filters nothing there and cannot
 * be edited, so it must not lock Apply. Besides bad ranges, an inclusion set
 * with every chip off blocks Apply — it would hide every row — and Hide
 * reused X needs a number in Above when its text is not blank.
 */
export function firstInvalidField(config: FilterConfig): InvalidField | null {
  for (const tab of TAB_KEYS) {
    const set = config.sets[tab];
    for (const f of FIELD_REGISTRY) {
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
  }
  return null;
}
