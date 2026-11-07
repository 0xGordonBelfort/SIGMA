// Sigma Filters — the pure model (docs/sigma-filters-design-2026-11-04.md §3.2).
//
// Types, defaults, the $3K baseline, the carry-over from the DEX's old saved
// filters, validation (zod) and the export / import / share encodings. No
// React and no storage here: sigmaFilters.ts (the client store) re-exports all
// of it, and the predicate — which Stage 2 runs inside a route — imports from
// here, so nothing server-side ever pulls in a "use client" module.

import { z } from "zod";
import { DEX_VIEWS, type DexChain, type DexView } from "@/components/launchpad/dexScreenerData";
import { normalizeHandle } from "@/lib/launchpad/whitelist";
import { isValidHandleFormat } from "@/lib/reserved-handles";
import {
  CONTRACT_PARAMS,
  FIELD_BY_KEY,
  RANGE_FIELDS,
  SELECTABLE_CONTRACT_KEYS,
  TOGGLE_FIELDS,
  isChainScope,
  isContractKey,
  isProtocolKey,
  isQuoteKey,
  type ContractKey,
  type ContractParamKey,
  type ContractRangeKey,
  type FieldKey,
  type ProtocolKey,
  type QuoteKey,
  type RangeFieldKey,
  type SectionTab,
  type ToggleFieldKey,
  sectionTabOf,
} from "./fields";
import { AGE_UNITS, parseBound, type AgeUnit } from "./parse";

export type { AgeUnit } from "./parse";
export type { ContractKey, ContractParamKey, ContractRangeKey, ProtocolKey, QuoteKey } from "./fields";
export { CONTRACT_KEYS, CONTRACT_LABEL } from "./fields";

/* ── types (doc §3.2, binding; Stage 1b additions doc §6) ─────────────── */

/** The column tabs: each has its own FilterSet. Pre-Launch's reader is the
 *  Communities Pre-launch list (doc §6.3). */
export type TabKey = "newPairs" | "finalStretch" | "migrated" | "preLaunch";
export const TAB_KEYS: TabKey[] = ["newPairs", "finalStretch", "migrated", "preLaunch"];
export const TAB_LABEL: Record<TabKey, string> = {
  newPairs: "New Pairs",
  finalStretch: "Final Stretch",
  migrated: "Migrated",
  preLaunch: "Pre-Launch",
};

/** The modal's Sigma Contracts tab. NOT a column (doc §6.2): it has no
 *  FilterSet; its controls are `FilterConfig.contracts`, applied on top of
 *  every surface's own column set. */
export const CONTRACTS_TAB = "contracts";
export type ContractsTab = typeof CONTRACTS_TAB;

/** Every filter tab of the strip — the four columns and Sigma Contracts —
 *  in the strip's order (doc §6.1): New Pairs · Final Stretch · Migrated ·
 *  Sigma Contracts · Pre-Launch. Display follows, pinned right, and is not a
 *  filter tab. */
export type FilterTab = TabKey | ContractsTab;
export const FILTER_TABS: readonly FilterTab[] = ["newPairs", "finalStretch", "migrated", CONTRACTS_TAB, "preLaunch"];
export const FILTER_TAB_LABEL: Record<FilterTab, string> = { ...TAB_LABEL, [CONTRACTS_TAB]: "Sigma Contracts" };

/** The surfaces that read the store: the two token boards (doc §3.1) and the
 *  Communities Pre-launch list (doc §6.3). */
export type Surface = "dex" | "terminal" | "communities";

/** Raw text, parsed by parseAbbrev ("1.5m", "500k"); "" = unset. */
export type Bound = string;
export type Range = { min: Bound; max: Bound };
export type AgeRange = Range & { minUnit: AgeUnit; maxUnit: AgeUnit };

/** The header chain icon. "hyperevm" is Hyperliquid's slug; the chain's
 *  name is only its label, never a key (dexscreener.ts:24-34). */
export type ChainScope = "all" | DexChain;

export type SigmaHandleMode = "include" | "exclude";
export type SigmaHandleChip = { handle: string; mode: SigmaHandleMode };

export type FilterSet = {
  keywords: { include: string[]; exclude: string[] }; // ≤ 20 each, case-insensitive
  protocols: ProtocolKey[] | "all"; // "all" = no protocol filter
  quotes: QuoteKey[] | "all";
  audit: {
    age: AgeRange;
    top10Pct: Range;
    devPct: Range;
    snipersPct: Range;
    insidersPct: Range;
    bundlePct: Range;
    holders: Range;
    recentVisitors: Range;
    hideDevSold: boolean; // Terminal carry-over, §3.10
  };
  metrics: {
    liquidity: Range;
    volume24h: Range;
    mcap: Range;
    curvePct: Range;
    feesPaid: Range;
    txns24h: Range;
    buys24h: Range;
    sells24h: Range;
  };
  socials: {
    dexPaid: boolean;
    twitter: boolean;
    website: boolean;
    telegram: boolean;
    tiktok: boolean;
    atLeastOne: boolean;
    onlyLive: boolean;
    xProfileOnly: boolean;
    noX: boolean;
    onlyX: boolean;
    twitterHandles: string[]; // ≤ 10
    sigmaHandles: SigmaHandleChip[]; // ≤ 10
    followers: Range;
    following: Range;
    xReuses: Range;
    hideReusedX: { on: boolean; above: Bound };
    xRenames: Range;
  };
  /** The campaign's own figures (doc §6.3). Every set carries the group so
   *  the shape stays one type; only the Pre-launch list covers it, so it is
   *  "Not used on this tab" everywhere but Pre-Launch. */
  prelaunch: {
    countdown: AgeRange; // time LEFT in the airdrop window
    allocation: Range; // %
    walletsRequired: Range;
    walletsQualified: Range;
    farming: Range; // participants
    points: Range; // totalPoints
    openOnly: boolean; // ↔ whitelistOnly
    whitelistOnly: boolean;
    thresholdMet: boolean;
  };
};

/** The Sigma Contracts set (doc §6.2): ONE per preset slot, cross-cutting.
 *  `pick` is an inclusion set like Protocols ("all" filters nothing; a
 *  narrower pick fails a row whose contract is not picked, no contract
 *  included) — except that it never collapses to "all": every selectable
 *  chip picked still hides the no-contract rows. Each contract's own
 *  controls apply ONLY to rows of that contract. */
export type ContractsConfig = {
  pick: ContractKey[] | "all";
  bigRed: { buyback: Range }; // % of the pot to the buyback leg
  gold: { holders: Range; goldenHour: boolean }; // holders share, % of the trade
};

/** One preset slot; what export / import / share carry. */
export type FilterConfig = {
  scope: ChainScope;
  sets: Record<TabKey, FilterSet>;
  contracts: ContractsConfig;
};

export type DexDensity = "comfortable" | "compact";
/** Board controls, outside the slots: applied live, never suspended by the
 *  master switch (doc §3.6). */
export type DisplayState = { view: DexView | null; density: DexDensity };

export type SlotIndex = 0 | 1 | 2;
export const SLOT_INDEXES: readonly SlotIndex[] = [0, 1, 2];

export type SigmaFiltersState = {
  v: 1;
  enabled: boolean; // the master switch
  active: SlotIndex; // preset slot in use
  slots: [FilterConfig, FilterConfig, FilterConfig]; // presets 1 / 2 / 3
  display: DisplayState;
};

export const FILTER_LIMITS = {
  keywords: 20,
  twitterHandles: 10,
  sigmaHandles: 10,
  /** Longest single keyword / bound kept — bounds a share link's size. */
  keywordLength: 64,
  boundLength: 32,
} as const;

export const DEFAULT_AGE_UNIT: AgeUnit = "m";
/** The Countdown row's default unit: airdrop windows run 24 h to 21 d, so a
 *  bare "6" means six hours, not six minutes. */
export const COUNTDOWN_DEFAULT_UNIT: AgeUnit = "h";

/* ── defaults ─────────────────────────────────────────────────────────── */

const emptyRange = (): Range => ({ min: "", max: "" });
const emptyAge = (): AgeRange => ({ min: "", max: "", minUnit: DEFAULT_AGE_UNIT, maxUnit: DEFAULT_AGE_UNIT });
const emptyCountdown = (): AgeRange => ({
  min: "",
  max: "",
  minUnit: COUNTDOWN_DEFAULT_UNIT,
  maxUnit: COUNTDOWN_DEFAULT_UNIT,
});

/** A set that filters nothing — what Reset gives a tab. */
export function emptySet(): FilterSet {
  return {
    keywords: { include: [], exclude: [] },
    protocols: "all",
    quotes: "all",
    audit: {
      age: emptyAge(),
      top10Pct: emptyRange(),
      devPct: emptyRange(),
      snipersPct: emptyRange(),
      insidersPct: emptyRange(),
      bundlePct: emptyRange(),
      holders: emptyRange(),
      recentVisitors: emptyRange(),
      hideDevSold: false,
    },
    metrics: {
      liquidity: emptyRange(),
      volume24h: emptyRange(),
      mcap: emptyRange(),
      curvePct: emptyRange(),
      feesPaid: emptyRange(),
      txns24h: emptyRange(),
      buys24h: emptyRange(),
      sells24h: emptyRange(),
    },
    socials: {
      dexPaid: false,
      twitter: false,
      website: false,
      telegram: false,
      tiktok: false,
      atLeastOne: false,
      onlyLive: false,
      xProfileOnly: false,
      noX: false,
      onlyX: false,
      twitterHandles: [],
      sigmaHandles: [],
      followers: emptyRange(),
      following: emptyRange(),
      xReuses: emptyRange(),
      hideReusedX: { on: false, above: "" },
      xRenames: emptyRange(),
    },
    prelaunch: {
      countdown: emptyCountdown(),
      allocation: emptyRange(),
      walletsRequired: emptyRange(),
      walletsQualified: emptyRange(),
      farming: emptyRange(),
      points: emptyRange(),
      openOnly: false,
      whitelistOnly: false,
      thresholdMet: false,
    },
  };
}

/** A Sigma Contracts set that filters nothing — what Reset gives that tab. */
export function emptyContracts(): ContractsConfig {
  return { pick: "all", bigRed: { buyback: emptyRange() }, gold: { holders: emptyRange(), goldenHour: false } };
}

export function emptyConfig(): FilterConfig {
  return {
    scope: "all",
    sets: { newPairs: emptySet(), finalStretch: emptySet(), migrated: emptySet(), preLaunch: emptySet() },
    contracts: emptyContracts(),
  };
}

/**
 * The baseline guard a first-time visitor sees (founder 2026-08-28): a $3K
 * minimum market cap, now in the MIGRATED set of every slot.
 *
 * ⚠️ IT LIVES IN THE FILTER, NOT IN INGESTION — the ask was a guard "users
 * can adjust or remove in their own filters", and a row never stored is a row
 * no filter can bring back. As a filter default it is visible, editable, and
 * removed by Reset + Apply (which persists, so it stays removed).
 *
 * ⚠️ IT DOES EXCLUDE ROWS. The comment it replaces said the floor "excludes
 * nothing today"; it always hid every row whose cap was unknown, because the
 * DEX mapper turned a null cap into 0 (doc §2.4 item 2). Under Sigma Filters
 * an unknown cap is null and fails the bound outright (doc §3.3 semantics 2),
 * so the DEX shows the same rows as before, for an honest reason.
 *
 * Migrated only (founder accepted doc §5 Q4, 2026-11-04): the DEX follows
 * Migrated, and so does the Terminal's Graduated column, which gains the floor.
 * Graduation needs 85 SOL / 4.2 ETH raised, so every INDEXED graduated token
 * clears $3K; one whose cap is still unknown hides until indexed. New Pairs and
 * Final Stretch stay unfloored — many fresh launches have no cap yet — and so
 * do Pre-Launch and the Sigma Contracts set (doc §6.4): a pre-launch card's
 * cap is often still unpriced, and a floor there would empty the list.
 */
export const BASELINE_MCAP_MIN: Bound = "3K";

export function baselineConfig(): FilterConfig {
  const c = emptyConfig();
  c.sets.migrated.metrics.mcap.min = BASELINE_MCAP_MIN;
  return c;
}

export function baselineState(): SigmaFiltersState {
  return {
    v: 1,
    enabled: true,
    active: 0,
    slots: [baselineConfig(), baselineConfig(), baselineConfig()],
    display: { view: null, density: "comfortable" },
  };
}

/** A deep copy (the model is plain JSON data). The modal's draft is one. */
export function cloneConfig(c: FilterConfig): FilterConfig {
  return JSON.parse(JSON.stringify(c)) as FilterConfig;
}
export function cloneSet(s: FilterSet): FilterSet {
  return JSON.parse(JSON.stringify(s)) as FilterSet;
}
export function cloneContracts(c: ContractsConfig): ContractsConfig {
  return JSON.parse(JSON.stringify(c)) as ContractsConfig;
}

export function activeConfig(state: SigmaFiltersState): FilterConfig {
  return state.slots[state.active];
}
export function activeSet(state: SigmaFiltersState, tab: TabKey): FilterSet {
  return state.slots[state.active].sets[tab];
}

/* ── carry-over from `sigma:dex:savedFilters` (doc §3.2) ──────────────── */

/**
 * Convert the DEX's old saved-filters payload into a fresh state: its Market
 * Cap / Volume / Liquidity ranges become slot 1's Migrated metrics, sigmaOnly
 * becomes `protocols: ["sigma"]`, its view becomes `display.view`, and the
 * master switch is on. Slots 2 and 3 start at the baseline like any slot.
 *
 * ⚠️ A MISSING FIELD MEANS "CLEARED", NOT "DEFAULT". The old loader spread the
 * payload over EMPTY (DexScreener loadSavedFilters), and Clear all persisted
 * EMPTY — so a payload with no mcapMin is a user who removed the $3K floor,
 * and it must carry over as an unfloored Migrated set, not the baseline.
 *
 * ⚠️ One meaning changes, as the doc records: an unknown value used to read as
 * 0 and so passed a saved MAX bound; under Sigma Filters it fails it.
 *
 * Pure (no storage) so it can be tested. Anything that is not a JSON object
 * reads as no payload at all → the baseline, as the old loader's catch did.
 */
export function carryOver(oldPayload: unknown): SigmaFiltersState {
  const state = baselineState();
  if (oldPayload === null || typeof oldPayload !== "object" || Array.isArray(oldPayload)) return state;
  const old = oldPayload as Record<string, unknown>;
  const bound = (v: unknown): Bound =>
    typeof v === "string" ? v.trim().slice(0, FILTER_LIMITS.boundLength) : "";
  const migrated = emptySet();
  migrated.metrics.mcap = { min: bound(old.mcapMin), max: bound(old.mcapMax) };
  migrated.metrics.volume24h = { min: bound(old.volMin), max: bound(old.volMax) };
  migrated.metrics.liquidity = { min: bound(old.liqMin), max: bound(old.liqMax) };
  if (old.sigmaOnly === true) migrated.protocols = ["sigma"];
  const slot = emptyConfig();
  slot.sets.migrated = migrated;
  state.slots[0] = slot;
  state.display.view = DEX_VIEWS.some((v) => v.key === old.view) ? (old.view as DexView) : null;
  state.enabled = true;
  return state;
}

/* ── list normalization (shared by the ChipInputs and validation) ─────── */

/** A Search / Exclude keyword as stored: trimmed, inner whitespace collapsed,
 *  capped. Matching is case-insensitive, so the typed case is kept for the
 *  chip. "" = nothing to add. */
export function normalizeKeyword(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, FILTER_LIMITS.keywordLength);
}

/** An X handle: "@Foo", "foo", or a pasted x.com / twitter.com profile link
 *  → "foo". X's own shape is 1–15 of [a-z0-9_]; anything else → null. */
export function normalizeTwitterHandle(raw: string): string | null {
  const t = raw.trim();
  const fromUrl = t.match(/^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/@?([A-Za-z0-9_]{1,15})(?:[/?#].*)?$/i);
  const h = (fromUrl ? fromUrl[1] : t.replace(/^@+/, "")).toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(h) ? h : null;
}

/** A typed Sigma handle (doc §3.5): normalizeHandle (strip "@", lowercase,
 *  whitelist.ts:83) then Sigma's handle format, /^[a-z0-9_]{3,20}$/
 *  (reserved-handles.ts:56-59). A handle with no account yet is accepted once
 *  its format is valid — a creator may not have launched. */
export function parseSigmaHandleInput(
  raw: string
): { ok: true; handle: string } | { ok: false; error: string } {
  const handle = normalizeHandle(raw);
  if (!handle) return { ok: false, error: "Type a handle." };
  if (!isValidHandleFormat(handle)) {
    return { ok: false, error: "Handles are 3–20 letters, numbers or underscores." };
  }
  return { ok: true, handle };
}

function dedupeCaseless(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of list) {
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

function cleanKeywords(list: unknown[]): string[] {
  const words = list.filter((v): v is string => typeof v === "string").map(normalizeKeyword).filter(Boolean);
  return dedupeCaseless(words).slice(0, FILTER_LIMITS.keywords);
}

function cleanTwitterHandles(list: unknown[]): string[] {
  const hs = list
    .filter((v): v is string => typeof v === "string")
    .map(normalizeTwitterHandle)
    .filter((h): h is string => h !== null);
  return dedupeCaseless(hs).slice(0, FILTER_LIMITS.twitterHandles);
}

function cleanSigmaHandles(list: unknown[]): SigmaHandleChip[] {
  const out: SigmaHandleChip[] = [];
  const seen = new Set<string>();
  for (const v of list) {
    if (v === null || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    if (typeof o.handle !== "string") continue;
    const parsed = parseSigmaHandleInput(o.handle);
    if (!parsed.ok || seen.has(parsed.handle)) continue;
    seen.add(parsed.handle);
    out.push({ handle: parsed.handle, mode: o.mode === "exclude" ? "exclude" : "include" });
    if (out.length === FILTER_LIMITS.sigmaHandles) break;
  }
  return out;
}

function cleanChips<K extends string>(v: unknown, isKey: (x: unknown) => x is K): K[] | "all" {
  if (!Array.isArray(v)) return "all";
  const out: K[] = [];
  for (const x of v) if (isKey(x) && !out.includes(x)) out.push(x);
  return out;
}

/* ── validation (zod; doc §3.2 "Validation") ──────────────────────────── */
//
// Lenient by design: every part has a fallback, unknown keys are stripped,
// lists are capped, and a part that is missing or the wrong type becomes its
// EMPTY default (filters nothing). Only the envelope — kind and v — rejects.

const zBound = z
  .union([z.string(), z.number().finite()])
  .transform((v) => String(v).trim().slice(0, FILTER_LIMITS.boundLength))
  .catch("");
const zRange = z.object({ min: zBound, max: zBound }).catch(() => emptyRange());
const zUnit = (fallback: AgeUnit) =>
  z.unknown().transform((v): AgeUnit => ((AGE_UNITS as readonly unknown[]).includes(v) ? (v as AgeUnit) : fallback));
const zAgeUnit = zUnit(DEFAULT_AGE_UNIT);
const zAge = z
  .object({ min: zBound, max: zBound, minUnit: zAgeUnit, maxUnit: zAgeUnit })
  .catch(() => emptyAge());
const zCountdownUnit = zUnit(COUNTDOWN_DEFAULT_UNIT);
const zCountdown = z
  .object({ min: zBound, max: zBound, minUnit: zCountdownUnit, maxUnit: zCountdownUnit })
  .catch(() => emptyCountdown());
const zFlag = z.boolean().catch(false);
const zList = z.array(z.unknown()).catch([]);

const zSet = z
  .object({
    keywords: z
      .object({ include: zList.transform(cleanKeywords), exclude: zList.transform(cleanKeywords) })
      .catch(() => ({ include: [], exclude: [] })),
    protocols: z.unknown().transform((v) => (v === "all" ? "all" : cleanChips(v, isProtocolKey))),
    quotes: z.unknown().transform((v) => (v === "all" ? "all" : cleanChips(v, isQuoteKey))),
    audit: z
      .object({
        age: zAge,
        top10Pct: zRange,
        devPct: zRange,
        snipersPct: zRange,
        insidersPct: zRange,
        bundlePct: zRange,
        holders: zRange,
        recentVisitors: zRange,
        hideDevSold: zFlag,
      })
      .catch(() => emptySet().audit),
    metrics: z
      .object({
        liquidity: zRange,
        volume24h: zRange,
        mcap: zRange,
        curvePct: zRange,
        feesPaid: zRange,
        txns24h: zRange,
        buys24h: zRange,
        sells24h: zRange,
      })
      .catch(() => emptySet().metrics),
    socials: z
      .object({
        dexPaid: zFlag,
        twitter: zFlag,
        website: zFlag,
        telegram: zFlag,
        tiktok: zFlag,
        atLeastOne: zFlag,
        onlyLive: zFlag,
        xProfileOnly: zFlag,
        noX: zFlag,
        onlyX: zFlag,
        twitterHandles: zList.transform(cleanTwitterHandles),
        sigmaHandles: zList.transform(cleanSigmaHandles),
        followers: zRange,
        following: zRange,
        xReuses: zRange,
        hideReusedX: z.object({ on: zFlag, above: zBound }).catch(() => ({ on: false, above: "" })),
        xRenames: zRange,
      })
      .catch(() => emptySet().socials),
    // A set stored before Stage 1b has no group: it reads as empty.
    prelaunch: z
      .object({
        countdown: zCountdown,
        allocation: zRange,
        walletsRequired: zRange,
        walletsQualified: zRange,
        farming: zRange,
        points: zRange,
        openOnly: zFlag,
        whitelistOnly: zFlag,
        thresholdMet: zFlag,
      })
      .catch(() => emptySet().prelaunch),
  })
  .catch(() => emptySet());

/** A stored contract pick, cleaned — and NEVER collapsed to "all". Unlike a
 *  venue, "no contract" is a real row state with no chip of its own, so a
 *  pick holding every selectable chip (Big Red + Gold Standard) is still a
 *  narrower pick: it hides plain launches and external pairs. The modal
 *  draws it apart from "all" (Bagwork unpressed, 2/3). */
function cleanContractPick(v: unknown): ContractKey[] | "all" {
  return v === "all" ? "all" : cleanChips(v, isContractKey);
}

const zContracts = z
  .object({
    pick: z.unknown().transform(cleanContractPick),
    bigRed: z.object({ buyback: zRange }).catch(() => emptyContracts().bigRed),
    gold: z.object({ holders: zRange, goldenHour: zFlag }).catch(() => emptyContracts().gold),
  })
  .catch(() => emptyContracts());

// ⚠️ ADDITIVE UNDER v: 1 (doc §6.4). A payload stored, exported or shared
// before Stage 1b has no `sets.preLaunch` and no `contracts`: each member's
// own catch fills it EMPTY, so an old slot filters exactly as it did, and
// nothing stored is rewritten until the next Apply.
const zConfig = z
  .object({
    scope: z.unknown().transform((v): ChainScope => (isChainScope(v) ? v : "all")),
    sets: z
      .object({ newPairs: zSet, finalStretch: zSet, migrated: zSet, preLaunch: zSet })
      .catch(() => emptyConfig().sets),
    contracts: zContracts,
  })
  .catch(() => emptyConfig());

/** Any value → a well-formed FilterSet (missing parts empty). */
export function normalizeSet(input: unknown): FilterSet {
  const out: FilterSet = zSet.parse(input);
  return out;
}

/** Any value → a well-formed FilterConfig (missing parts empty). Always a
 *  fresh object, so it doubles as a defensive deep copy. */
export function normalizeConfig(input: unknown): FilterConfig {
  const out: FilterConfig = zConfig.parse(input);
  return out;
}

/** Any value → a well-formed Sigma Contracts set (missing parts empty). */
export function normalizeContracts(input: unknown): ContractsConfig {
  const out: ContractsConfig = zContracts.parse(input);
  return out;
}

/** A persisted state → a well-formed state, or null when it is not a v1
 *  state at all (the store then falls back). A missing slot is a baseline
 *  slot — every slot starts as a copy of the baseline. */
export function normalizeState(input: unknown): SigmaFiltersState | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const o = input as Record<string, unknown>;
  if (o.v !== 1) return null;
  const slots = Array.isArray(o.slots) ? o.slots : [];
  const slot = (i: number): FilterConfig =>
    slots[i] === undefined || slots[i] === null ? baselineConfig() : normalizeConfig(slots[i]);
  return {
    v: 1,
    enabled: o.enabled !== false,
    active: o.active === 1 || o.active === 2 ? o.active : 0,
    slots: [slot(0), slot(1), slot(2)],
    display: normalizeDisplay(o.display),
  };
}

export function normalizeDisplay(input: unknown): DisplayState {
  const o = input !== null && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return {
    view: DEX_VIEWS.some((v) => v.key === o.view) ? (o.view as DexView) : null,
    density: o.density === "compact" ? "compact" : "comfortable",
  };
}

/* ── export / import / share (doc §3.7) ───────────────────────────────── */

export const EXPORT_KIND = "sigma-filters";
/** The URL fragment key: `…/launchpad#sigma-filters=<base64url>`. A fragment
 *  never reaches a server, so filter contents stay out of request logs and
 *  query strings. */
export const SHARE_HASH_KEY = "sigma-filters";

type Envelope = { kind: typeof EXPORT_KIND; v: 1; config: unknown };
export type ParseResult = { ok: true; config: FilterConfig } | { ok: false; error: string };

/** Bigger than any real export; refuses a hostile file before JSON.parse. */
const MAX_IMPORT_CHARS = 256_000;
const MAX_SHARE_CHARS = 64_000;

/** The Export file's text: `{ kind: "sigma-filters", v: 1, config }`. */
export function exportFile(config: FilterConfig): string {
  const env: Envelope = { kind: EXPORT_KIND, v: 1, config: normalizeConfig(config) };
  return JSON.stringify(env, null, 2);
}

/** `sigma-filters-YYYY-MM-DD.json` (doc §3.7). */
export function exportFileName(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `sigma-filters-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}.json`;
}

function parseEnvelope(raw: unknown): ParseResult {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "That isn't a Sigma Filters export." };
  }
  const o = raw as Record<string, unknown>;
  if (o.kind !== EXPORT_KIND) return { ok: false, error: "That isn't a Sigma Filters export." };
  if (o.v !== 1) return { ok: false, error: "That export is from a version of Sigma Filters this app can't read." };
  if (o.config === null || typeof o.config !== "object" || Array.isArray(o.config)) {
    return { ok: false, error: "That export has no filter settings in it." };
  }
  return { ok: true, config: normalizeConfig(o.config) };
}

/** An imported file's text → a config for the DRAFT (never applied here). */
export function parseImport(text: string): ParseResult {
  if (text.length > MAX_IMPORT_CHARS) return { ok: false, error: "That file is too large to be a Sigma Filters export." };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file isn't valid JSON." };
  }
  return parseEnvelope(raw);
}

/** Drop every part equal to its empty default; decode refills them. */
function prune(value: unknown, dflt: unknown): unknown {
  if (JSON.stringify(value) === JSON.stringify(dflt)) return undefined;
  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    dflt !== null &&
    typeof dflt === "object" &&
    !Array.isArray(dflt)
  ) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const p = prune(v, (dflt as Record<string, unknown>)[k]);
      if (p !== undefined) out[k] = p;
    }
    return out;
  }
  return value;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(s) || s.length % 4 === 1) throw new Error("not base64url");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** The share fragment's value: the export envelope with every default
 *  omitted, as base64url. */
export function encodeShare(config: FilterConfig): string {
  const pruned = prune(normalizeConfig(config), emptyConfig()) ?? {};
  const env: Envelope = { kind: EXPORT_KIND, v: 1, config: pruned };
  return toBase64Url(JSON.stringify(env));
}

/** A share fragment's value → a config for the DRAFT. Opening a shared link
 *  never applies it (doc §3.7). */
export function decodeShare(fragmentValue: string): ParseResult {
  const value = fragmentValue.trim();
  if (!value || value.length > MAX_SHARE_CHARS) return { ok: false, error: "This share link is damaged." };
  let raw: unknown;
  try {
    raw = JSON.parse(fromBase64Url(value));
  } catch {
    return { ok: false, error: "This share link is damaged." };
  }
  return parseEnvelope(raw);
}

/** The share link for `href` (any current URL): its fragment replaced by
 *  `#sigma-filters=<value>`. Never a query parameter. */
export function shareUrl(config: FilterConfig, href: string): string {
  const base = href.split("#")[0];
  return `${base}#${SHARE_HASH_KEY}=${encodeShare(config)}`;
}

/** Read a `location.hash` ("#sigma-filters=…", possibly among other
 *  `&`-separated fragment parts). null = no shared filters in it. */
export function readShareHash(hash: string): ParseResult | null {
  const frag = hash.startsWith("#") ? hash.slice(1) : hash;
  for (const part of frag.split("&")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === SHARE_HASH_KEY) return decodeShare(part.slice(eq + 1));
  }
  return null;
}

/* ── reading and editing a set ────────────────────────────────────────── */

/** Typed access to a range field's value in a set. */
export function getRange(set: FilterSet, key: RangeFieldKey): Range | AgeRange {
  switch (key) {
    case "audit.recentVisitors": return set.audit.recentVisitors;
    case "audit.age": return set.audit.age;
    case "audit.top10Pct": return set.audit.top10Pct;
    case "audit.devPct": return set.audit.devPct;
    case "audit.snipersPct": return set.audit.snipersPct;
    case "audit.insidersPct": return set.audit.insidersPct;
    case "audit.bundlePct": return set.audit.bundlePct;
    case "audit.holders": return set.audit.holders;
    case "metrics.liquidity": return set.metrics.liquidity;
    case "metrics.volume24h": return set.metrics.volume24h;
    case "metrics.mcap": return set.metrics.mcap;
    case "metrics.curvePct": return set.metrics.curvePct;
    case "metrics.feesPaid": return set.metrics.feesPaid;
    case "metrics.txns24h": return set.metrics.txns24h;
    case "metrics.buys24h": return set.metrics.buys24h;
    case "metrics.sells24h": return set.metrics.sells24h;
    case "socials.followers": return set.socials.followers;
    case "socials.following": return set.socials.following;
    case "socials.xReuses": return set.socials.xReuses;
    case "socials.xRenames": return set.socials.xRenames;
    case "prelaunch.countdown": return set.prelaunch.countdown;
    case "prelaunch.allocation": return set.prelaunch.allocation;
    case "prelaunch.walletsRequired": return set.prelaunch.walletsRequired;
    case "prelaunch.walletsQualified": return set.prelaunch.walletsQualified;
    case "prelaunch.farming": return set.prelaunch.farming;
    case "prelaunch.points": return set.prelaunch.points;
  }
}

/** A copy of `set` with one range field patched (min, max, or an Age /
 *  Countdown unit). */
export function withRange(set: FilterSet, key: RangeFieldKey, patch: Partial<AgeRange>): FilterSet {
  const next = cloneSet(set);
  const [group, name] = key.split(".") as ["audit" | "metrics" | "socials" | "prelaunch", string];
  const bucket = next[group] as unknown as Record<string, Range>;
  bucket[name] = { ...bucket[name], ...patch };
  return next;
}

/** A toggle's group and its name inside it ("prelaunch.openOnly" → the
 *  prelaunch group's `openOnly`). */
function toggleSlot(key: ToggleFieldKey): { group: "audit" | "socials" | "prelaunch"; name: string } {
  const dot = key.indexOf(".");
  return { group: key.slice(0, dot) as "audit" | "socials" | "prelaunch", name: key.slice(dot + 1) };
}

export function getToggle(set: FilterSet, key: ToggleFieldKey): boolean {
  const { group, name } = toggleSlot(key);
  return (set[group] as unknown as Record<string, boolean>)[name] === true;
}

/** Turning a toggle ON deselects the toggles it contradicts (doc §3.3
 *  semantics 5): Twitter ↔ No X link; X profile only ↔ No X link; Only X ↔
 *  Website, Telegram and TikTok. Only X ↔ No X link is added here too — it
 *  is the same contradiction (Only X needs an X link), and leaving both on
 *  would silently match nothing. Open only ↔ Whitelist only (doc §6.3): a
 *  campaign has one mode. */
const EXCLUSIVE: Partial<Record<ToggleFieldKey, ToggleFieldKey[]>> = {
  "socials.twitter": ["socials.noX"],
  "socials.xProfileOnly": ["socials.noX"],
  "socials.noX": ["socials.twitter", "socials.xProfileOnly", "socials.onlyX"],
  "socials.onlyX": ["socials.website", "socials.telegram", "socials.tiktok", "socials.noX"],
  "socials.website": ["socials.onlyX"],
  "socials.telegram": ["socials.onlyX"],
  "socials.tiktok": ["socials.onlyX"],
  "prelaunch.openOnly": ["prelaunch.whitelistOnly"],
  "prelaunch.whitelistOnly": ["prelaunch.openOnly"],
};

/** A copy of `set` with one toggle set, its contradictions cleared. */
export function withToggle(set: FilterSet, key: ToggleFieldKey, on: boolean): FilterSet {
  const next = cloneSet(set);
  const write = (k: ToggleFieldKey, v: boolean) => {
    const { group, name } = toggleSlot(k);
    (next[group] as unknown as Record<string, boolean>)[name] = v;
  };
  write(key, on);
  if (on) for (const other of EXCLUSIVE[key] ?? []) write(other, false);
  return next;
}

/** Toggle one chip of an inclusion set. `universe` is every chip the group
 *  offers; turning one off from "all" selects the rest, and selecting the
 *  whole universe collapses back to "all" (no filter). */
export function toggleChip<K extends string>(sel: K[] | "all", key: K, universe: readonly K[]): K[] | "all" {
  const current = sel === "all" ? [...universe] : sel;
  const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
  return universe.every((k) => next.includes(k)) ? "all" : universe.filter((k) => next.includes(k));
}

/* ── reading and editing the Sigma Contracts set (doc §6.2) ───────────── */

/** Typed access to a contract's range control. */
export function getContractRange(c: ContractsConfig, key: ContractRangeKey): Range {
  return key === "bigRed.buyback" ? c.bigRed.buyback : c.gold.holders;
}

/** A copy of `c` with one contract range patched. */
export function withContractRange(c: ContractsConfig, key: ContractRangeKey, patch: Partial<Range>): ContractsConfig {
  const next = cloneContracts(c);
  if (key === "bigRed.buyback") next.bigRed.buyback = { ...next.bigRed.buyback, ...patch };
  else next.gold.holders = { ...next.gold.holders, ...patch };
  return next;
}

/** A copy of `c` with Gold Standard's "Golden Hour set" toggle set. */
export function withGoldenHour(c: ContractsConfig, on: boolean): ContractsConfig {
  const next = cloneContracts(c);
  next.gold.goldenHour = on;
  return next;
}

/** Toggle one contract chip. The universe is the SELECTABLE chips (Big Red,
 *  Gold Standard), so Bagwork — "No data yet" — never enters a pick from the
 *  modal. Unlike toggleChip, picking every selectable chip does NOT collapse
 *  to "all": Big Red + Gold Standard is "launches with a Sigma contract",
 *  which hides the no-contract rows "all" keeps. Only Select All gives "all". */
export function toggleContract(c: ContractsConfig, key: ContractKey): ContractsConfig {
  const next = cloneContracts(c);
  if (!SELECTABLE_CONTRACT_KEYS.includes(key)) return next;
  const current = c.pick === "all" ? [...SELECTABLE_CONTRACT_KEYS] : c.pick;
  const toggled = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
  // Registry order, so equal picks serialize identically (sameConfig); a
  // stored Bagwork, drawn unpressed, leaves with the first edit.
  next.pick = SELECTABLE_CONTRACT_KEYS.filter((k) => toggled.includes(k));
  return next;
}

/** Select All: the pick back to "all" (filters nothing) — the only way to it. */
export function withAllContracts(c: ContractsConfig): ContractsConfig {
  const next = cloneContracts(c);
  next.pick = "all";
  return next;
}

/* ── counting constraints (tab badges, section badges, the Filter dot) ── */

function rangeIsSet(r: Range, unit: "$" | "%" | "age" | null): boolean {
  return parseBound(r.min, unit) !== null || parseBound(r.max, unit) !== null;
}

/** Every field with a constraint set in `set`. A bound counts only when it
 *  parses — text that filters nothing is not a constraint (the modal flags it
 *  instead). The $3K baseline counts as one, which keeps today's lit dot. */
export function activeConstraints(set: FilterSet): FieldKey[] {
  const out: FieldKey[] = [];
  if (set.keywords.include.length) out.push("keywords.include");
  if (set.keywords.exclude.length) out.push("keywords.exclude");
  if (set.protocols !== "all") out.push("protocols");
  if (set.quotes !== "all") out.push("quotes");
  for (const f of RANGE_FIELDS) if (rangeIsSet(getRange(set, f.key), f.unit)) out.push(f.key);
  for (const f of TOGGLE_FIELDS) if (getToggle(set, f.key)) out.push(f.key);
  if (set.socials.twitterHandles.length) out.push("socials.twitterHandles");
  if (set.socials.sigmaHandles.length) out.push("socials.sigmaHandles");
  if (set.socials.hideReusedX.on) out.push("socials.hideReusedX");
  return out;
}

export function countActive(set: FilterSet): number {
  return activeConstraints(set).length;
}

/** Per section tab, plus the keyword row. Quote Tokens count under
 *  Protocols — they share that tab, as in Axiom. */
export function countActiveBySection(set: FilterSet): Record<SectionTab | "keywords", number> {
  const counts: Record<SectionTab | "keywords", number> = {
    keywords: 0,
    protocols: 0,
    audit: 0,
    metrics: 0,
    socials: 0,
    prelaunch: 0,
  };
  for (const key of activeConstraints(set)) counts[sectionTabOf(FIELD_BY_KEY[key].section) ?? "keywords"]++;
  return counts;
}

/** A Sigma Contracts constraint: the chip pick, or one contract's control. */
export type ContractConstraint = "pick" | ContractParamKey;

/** Every Sigma Contracts control with a constraint set — the tab's badge
 *  count. As for a set, a bound counts only when it parses. */
export function activeContractConstraints(c: ContractsConfig): ContractConstraint[] {
  const out: ContractConstraint[] = [];
  if (c.pick !== "all") out.push("pick");
  for (const p of CONTRACT_PARAMS) {
    if (p.kind === "range" ? rangeIsSet(getContractRange(c, p.key as ContractRangeKey), p.unit) : c.gold.goldenHour) {
      out.push(p.key);
    }
  }
  return out;
}

export function countActiveContracts(c: ContractsConfig): number {
  return activeContractConstraints(c).length;
}

/** True when the two configs would filter identically — the modal's "draft
 *  unchanged" test (Esc / scrim close only then). */
export function sameConfig(a: FilterConfig, b: FilterConfig): boolean {
  return JSON.stringify(normalizeConfig(a)) === JSON.stringify(normalizeConfig(b));
}
