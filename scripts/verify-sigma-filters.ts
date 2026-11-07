// verify-sigma-filters — Sigma Filters Stage 1 (founder build order
// 2026-11-04; docs/sigma-filters-design-2026-11-04.md §3.12 "New gate") and
// Stage 1b, the Sigma Contracts and Pre-Launch tabs (same doc §6.4 "Gates").
//
// ── WHY THIS GATE EXISTS ──
// Until 2026-11-04 the Terminal's filter UI was ungated, and on live data it
// lied: "Pro holders only" emptied every column because proHolders is
// hardcoded 0, and "Hide bundled" / "Hide dev-sold" did nothing because their
// sources are a hardcoded 0 and an always-null. Sigma Filters replaces it and
// the DEX dropdown with ONE modal and ONE store, and its promise is that it
// never fakes a field. That promise lives in a handful of exact shapes — the
// registry's coverage, the adapters' null rules, the shared store — and a
// one-word slip in any of them (a `?? 0`, an "all" on a mock source, a second
// storage key) would quietly bring the lie back. This gate pins them.
//
// ── WHAT IT PINS ──
//   §A  one store: one key ("sigma:filters:v1"), written in one place, read
//       by BOTH boards through useSigmaFilters; no board-local filter state
//   §B  the Terminal keeps no per-column filter useState, and each column's
//       Filter opens on its own tab
//   §C  the adapters: unknown is null, never 0 — no orZero / `?? 0` on a
//       bounded field; the DEX mapper's cap and liquidity stay nullable
//   §D  the Terminal adapter, F215 deferred (founder 2026-09-27): cap 0 →
//       null, volume 0 → null only when the cap is 0, the creator handle's
//       wallet / "unknown" fallbacks → null, and no mock field is ever read
//   §E  the registry: mock-only fields are "none" on every surface; the
//       socials the Terminal only invents are "none" there; per-tab coverage
//       follows the tab's readers (Migrated = DEX + Graduated, New Pairs /
//       Final Stretch = Terminal only, Pre-Launch = the Communities
//       Pre-launch list only), and the predicate obeys the same table
//   §F  the baseline and the fold-ins: the $3K floor is in the Migrated set
//       only (so it floors the Terminal's Graduated column too), "Sigma
//       launches only" became the Sigma chip with one-click Sigma only
//   §G  the control pair: role="switch" + aria-checked beside Filter, bound
//       to the one master flag, mounted on both boards
//   §H  the modal: role="dialog" + aria-modal, the header and the strip (New
//       Pairs · Final Stretch · Migrated · Sigma Contracts · Pre-Launch in
//       their own overflow-x scroller, Display outside it), ONE green
//       right-aligned Apply pill, "Only Live" (never "Only Pump Live"), USDT
//       (never USD1), "No data yet" on a field with no source
//   §I  chain scopes use "hyperevm" (never the chain's name as a slug), and
//       share uses the URL fragment — no filter contents in a query string
//   §J  Sigma Contracts (doc §6.2): a row's contract is read through the ONE
//       badge resolver (Big Red; Gold Standard = holders share > 0, legacy
//       Gold included; anything else none), "all" filters nothing, a narrower
//       pick hides no-contract rows, each contract's controls gate only its
//       own rows and an unknown parameter fails its bound, Bagwork is "No
//       data yet" and never matches, and the set is skipped on the
//       Pre-launch list
//   §K  Pre-Launch (doc §6.3, §6.4): older payloads normalize additively
//       (contracts all / empty, sets.preLaunch empty), the Pre-launch adapter
//       reads the live countdown from closesAt, Open ↔ Whitelist are
//       exclusive, and the Communities Pre-launch tab mounts the same
//       [Filter][switch] pair and narrows its rows through the core helper
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check. Executed checks run the real registry, adapters and predicate. A
// deliberate change to any pinned shape makes this gate fail by design and
// needs updating here on purpose.
//
//   npm run verify:sigma-filters

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  byTrending,
  marketTokenToDexRow,
  rowsForTab,
  type DexRow,
  type MarketTokenApiRow,
} from "../src/components/launchpad/dexScreenerData";
import type { TerminalBucket, TerminalEntry } from "../src/components/launchpad/terminalData";
import type { GrindProjectVM } from "../src/lib/grind/types";
import { resolveTokenBadges } from "../src/lib/launchpad/badges";
import { mapApiTokenToEntry } from "../src/lib/terminal/source";
import {
  CHAIN_SCOPES,
  CHAIN_SCOPE_LABEL,
  COMMUNITIES_TAB,
  CONTRACTS,
  CONTRACTS_READERS,
  CONTRACT_PARAMS,
  DEFAULT_TAB_FOR_SURFACE,
  DEX_BOARD_TAB,
  FIELD_BY_KEY,
  FIELD_REGISTRY,
  NO_DATA_LABEL,
  NOT_ON_TAB_LABEL,
  PROTOCOLS,
  QUOTES,
  RANGE_FIELDS,
  SECTION_TABS,
  SELECTABLE_CONTRACT_KEYS,
  SURFACES,
  TAB_READERS,
  TERMINAL_BUCKET_TAB,
  TOGGLE_FIELDS,
  contractCoverage,
  contractParamCoverage,
  coverageOnTab,
  isChainScope,
  protocolCoverageOnTab,
  quoteCoverageOnTab,
  sectionTabsFor,
  type FieldKey,
  type SurfaceCoverage,
} from "../src/lib/filters/fields";
import {
  CONTRACTS_TAB,
  COUNTDOWN_DEFAULT_UNIT,
  FILTER_TABS,
  FILTER_TAB_LABEL,
  SHARE_HASH_KEY,
  TAB_KEYS,
  TAB_LABEL,
  activeContractConstraints,
  baselineConfig,
  baselineState,
  carryOver,
  countActive,
  emptyConfig,
  emptyContracts,
  emptySet,
  exportFile,
  getToggle,
  normalizeConfig,
  normalizeState,
  parseImport,
  parseSigmaHandleInput,
  readShareHash,
  sameConfig,
  shareUrl,
  toggleContract,
  withAllContracts,
  withRange,
  withToggle,
  type AgeRange,
  type ContractsConfig,
  type FilterSet,
  type SigmaFiltersState,
  type Surface,
  type TabKey,
} from "../src/lib/filters/model";
import {
  compileContracts,
  compileSet,
  contractFromBadges,
  contractsPass,
  countdownSeconds,
  dexRowQuote,
  filterButtonStatus,
  filterCommunitiesPreLaunch,
  filterDexRows,
  filterTerminalColumn,
  firstInvalidField,
  fromDexRow,
  fromGrindProject,
  fromTerminalEntry,
  skippedContractsHere,
  type FilterableRow,
} from "../src/lib/filters/predicate";

const ROOT = join(__dirname, "..");

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passes += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}
function section(title: string) {
  console.log(`\n${title}`);
}
function read(rel: string): string {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return "";
  return stripComments(readFileSync(abs, "utf8"), rel);
}
/** Every .ts / .tsx file under a repo directory, as repo-relative paths. */
function walk(rel: string): string[] {
  const out: string[] = [];
  const go = (abs: string) => {
    for (const name of readdirSync(abs)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const p = join(abs, name);
      if (statSync(p).isDirectory()) go(p);
      else if (/\.tsx?$/.test(name)) out.push(relative(ROOT, p));
    }
  };
  if (existsSync(join(ROOT, rel))) go(join(ROOT, rel));
  return out;
}
/** A top-level function's source: its declaration through the closing brace
 *  at column 0 (the repo is prettier-formatted). "" when either is missing. */
function fnBody(src: string, decl: string): string {
  const at = src.indexOf(decl);
  if (at < 0) return "";
  const end = src.indexOf("\n}", at);
  return end < 0 ? "" : src.slice(at, end + 2);
}

const STORE = "src/lib/filters/sigmaFilters.ts";
const MODEL = "src/lib/filters/model.ts";
const FIELDS = "src/lib/filters/fields.ts";
const PREDICATE = "src/lib/filters/predicate.ts";
const DS = "src/components/launchpad/DexScreener.tsx";
const DSD = "src/components/launchpad/dexScreenerData.ts";
const TB = "src/components/launchpad/TerminalBoard.tsx";
const BUTTON = "src/components/filters/SigmaFiltersButton.tsx";
const MODAL = "src/components/filters/SigmaFiltersModal.tsx";
const SWITCH = "src/components/filters/primitives/FilterSwitch.tsx";
const CHIP = "src/components/filters/primitives/FilterChip.tsx";
const RANGE = "src/components/filters/primitives/RangeRow.tsx";
const HEADER = "src/components/filters/primitives/SectionHeader.tsx";
const PRELAUNCH_TAB = "src/components/grind/PreLaunchTab.tsx";
const COMMUNITIES_VIEW = "src/components/communities/CommunitiesView.tsx";

const store = read(STORE);
const model = read(MODEL);
const fields = read(FIELDS);
const predicate = read(PREDICATE);
const ds = read(DS);
const dsd = read(DSD);
const tb = read(TB);
const button = read(BUTTON);
const modal = read(MODAL);
const prelaunchTab = read(PRELAUNCH_TAB);
const communitiesView = read(COMMUNITIES_VIEW);
const filterFiles = [...walk("src/lib/filters"), ...walk("src/components/filters")];
const filterCode = filterFiles.map((f) => ({ f, s: read(f) }));

/* ── fixtures ─────────────────────────────────────────────────────────── */

const NOW = Date.parse("2026-11-04T12:00:00Z");

function dexRow(
  ticker: string,
  o: { cap: number | null; liq?: number | null; vol24?: number | null; txns24?: number | null; isSigma?: boolean; dexId?: string | null }
): DexRow {
  return {
    launch: { mint: `solana:${ticker}`, ticker, name: ticker, creator: "" } as unknown as DexRow["launch"],
    isSigma: o.isSigma ?? false,
    chain: "solana",
    bucket: "mid",
    priceUsd: 1,
    change5m: null,
    change1h: null,
    change6h: null,
    change7d: null,
    change24h: 0,
    marketCapUsd: o.cap,
    // The orZero'd primaries read 0 on purpose: the adapter must never use them.
    volumeUsd24h: 0,
    txns24h: 0,
    volumeByWindow: { "5m": null, "1h": null, "6h": null, "24h": o.vol24 === undefined ? 1_000 : o.vol24 },
    txnsByWindow: { "5m": null, "1h": null, "6h": null, "24h": o.txns24 === undefined ? 10 : o.txns24 },
    uniqueWallets24h: null,
    quote: o.dexId === undefined ? null : { symbol: "SOL", address: null, dexId: o.dexId, native: true },
    liquidityUsd: o.liq === undefined ? 50_000 : o.liq,
    holders: null,
    ageHours: 1,
    diamonds: 0,
    hearts: 0,
    features: { contract: null, split: null, marketing: false, agent: false, stockPair: false, pairUsdc: false },
  } as DexRow;
}

/** Every mock field the board route hardcodes, set to a value a filter WOULD
 *  match — so an adapter that read one would be caught. */
const MOCK = 42;
function entry(
  ticker: string,
  o: { cap: number; vol?: number; creator?: string; wallet?: string; dev?: string; bucket?: TerminalBucket }
): TerminalEntry {
  return {
    launch: {
      mint: ticker,
      ticker,
      name: ticker,
      creator: o.creator ?? "alice",
      creatorWallet: o.wallet ?? "Wa11et1111",
      chain: "solana",
      marketCapUsd: o.cap,
      volumeUsd24h: o.vol ?? 0,
      holders: 10,
      launchedAt: new Date(NOW - 3_600_000).toISOString(),
      socials: { twitter: `https://x.com/${ticker}` },
    },
    bucket: o.bucket ?? "new",
    isSigma: true,
    bondingPct: 50,
    devWalletAddress: o.dev ?? "Dev1111111",
    twitterUrl: `https://x.com/${ticker}`,
    top10Pct: MOCK,
    bundlePct: MOCK,
    insiderPct: MOCK,
    snipers: MOCK,
    views: MOCK,
    proHolders: MOCK,
    trades: MOCK,
    features: { quoteAssetKey: null },
  } as unknown as TerminalEntry;
}

function withSet(state: SigmaFiltersState, tab: TabKey, set: FilterSet): SigmaFiltersState {
  const s = JSON.parse(JSON.stringify(state)) as SigmaFiltersState;
  s.slots[s.active].sets[tab] = set;
  return s;
}
const tickers = (rows: { launch: { ticker: string } }[]) => rows.map((r) => r.launch.ticker).join(" ");

// ─────────────────────────────────────────────────────────────────────────
section("§A  One store, read by both boards");
{
  check(
    "THE key is sigma:filters:v1, and the store writes storage in exactly one place (persist), under that key",
    /export const SIGMA_FILTERS_KEY = "sigma:filters:v1";/.test(store) &&
      (store.match(/localStorage\.setItem\(/g) ?? []).length === 1 &&
      /window\.localStorage\.setItem\(SIGMA_FILTERS_KEY, JSON\.stringify\(next\)\);/.test(store) &&
      /export function useSigmaFilters\(\): SigmaFiltersState \{/.test(store) &&
      /useSyncExternalStore/.test(store)
  );
  const keyFiles = walk("src").filter((f) => /["'`]sigma:filters:v1["'`]/.test(read(f)));
  check("no other file in src/ names the key (nothing else reads or writes filter state)", keyFiles.length === 1 && keyFiles[0] === STORE, keyFiles.join(", "));
  const legacyFiles = walk("src").filter((f) => /["'`]sigma:dex:savedFilters["'`]/.test(read(f)));
  check("the DEX's old saved-filters key survives only in the store's one-time carry-over", legacyFiles.length === 1 && legacyFiles[0] === STORE, legacyFiles.join(", "));
  check(
    "the DEX board reads the store and filters every row through it",
    /import \{ useSigmaFilters \} from "@\/lib\/filters\/sigmaFilters";/.test(ds) &&
      /const sf = useSigmaFilters\(\);/.test(ds) &&
      /filterDexRows\(searched, sf\)/.test(ds)
  );
  check(
    "the Terminal board reads the SAME store and filters each column through it",
    /import \{[^}]*\buseSigmaFilters\b[^}]*\} from "@\/lib\/filters\/sigmaFilters";/.test(tb) &&
      /const sigmaFilters = useSigmaFilters\(\);/.test(tb) &&
      /filterTerminalColumn\(searched, sigmaFilters, bucket\)/.test(tb)
  );
  check(
    "no board keeps its own filter state or storage: the DEX's DexFilters / saved slot / layout toggle are gone",
    !/\bDexFilters\b|EMPTY_FILTERS|BASELINE_FILTERS|SAVED_FILTERS_KEY|loadSavedFilters|persistFilters|function applyFilters\(|function DexFilterMenu\(/.test(ds) &&
      ![ds, tb].some((s) => /localStorage\.\w+\(\s*["'`][^"'`]*filter/i.test(s))
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  The Terminal keeps no per-column filter state");
{
  const states = [...tb.matchAll(/const \[(\w+), set\w+\] = useState\b/g)].map((m) => m[1]).sort();
  check(
    "every useState left in TerminalBoard is a non-filter one (column search, open popover, exit strategy, menu position)",
    states.join(",") === "colQ,exit,menuPos,open",
    `found: ${states.join(", ")}`
  );
  check(
    "the old per-column filters are gone: ColumnFilters, CheckRow, BUNDLED_WARN_PCT, the three booleans, the \"filters\" popover",
    !/\bColumnFilters\b|function CheckRow\(|BUNDLED_WARN_PCT|\bhideBundled\b|\bproOnly\b|filters\.hideDevSold/.test(tb) &&
      /useState<null \| "buy" \| "presets" \| "exit">\(null\)/.test(tb) &&
      !/\| "filters"|toggle\("filters"\)|open === "filters"/.test(tb)
  );
  check(
    "each column's Filter opens on its own tab (New → New Pairs, Rising → Final Stretch, Graduated → Migrated) and toolbar popovers yield to the modal",
    /<SigmaFiltersButton\s*surface="terminal"\s*tab=\{TERMINAL_BUCKET_TAB\[bucket\]\}\s*size="toolbar"\s*\/>/.test(tb) &&
      TERMINAL_BUCKET_TAB.new === "newPairs" &&
      TERMINAL_BUCKET_TAB.mid === "finalStretch" &&
      TERMINAL_BUCKET_TAB.graduated === "migrated" &&
      /const sigmaFiltersModal = useSigmaFiltersModal\(\);/.test(tb)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The adapters: unknown is null, never 0");
{
  const dexAdapter = fnBody(predicate, "export function fromDexRow(");
  const termAdapter = fnBody(predicate, "export function fromTerminalEntry(");
  check(
    "no orZero, `?? 0` or `|| 0` anywhere in the predicate (adapters and bounded fields included)",
    dexAdapter.length > 0 && termAdapter.length > 0 && !/orZero|\?\?\s*0\b|\|\|\s*0\b/.test(predicate)
  );
  check(
    "the DEX adapter reads Volume and Txns from the by-window maps (which keep nulls), never the orZero'd volumeUsd24h / txns24h",
    /values\["metrics\.volume24h"\] = finiteOrNull\(row\.volumeByWindow\?\.\["24h"\]\);/.test(dexAdapter) &&
      /values\["metrics\.txns24h"\] = finiteOrNull\(row\.txnsByWindow\?\.\["24h"\]\);/.test(dexAdapter) &&
      !/row\.volumeUsd24h|row\.txns24h/.test(dexAdapter)
  );
  check(
    "the DEX mapper's cap and liquidity are nullable (Stage 1 dropped their orZero; the launch shim keeps its own)",
    /^\s*marketCapUsd: t\.marketCapUsd,$/m.test(dsd) &&
      /^\s*liquidityUsd: t\.liquidityUsd,$/m.test(dsd) &&
      /^\s*marketCapUsd: number \| null;$/m.test(dsd) &&
      /^\s*liquidityUsd: number \| null;$/m.test(dsd) &&
      !/liquidityUsd: orZero\(/.test(dsd)
  );
  const unknown = fromDexRow(dexRow("U", { cap: null, liq: null, vol24: null, txns24: null }));
  check(
    "EXECUTED: a DEX row with nothing reported reads null for cap, liquidity, volume and txns (its primaries are 0)",
    unknown.values["metrics.mcap"] === null &&
      unknown.values["metrics.liquidity"] === null &&
      unknown.values["metrics.volume24h"] === null &&
      unknown.values["metrics.txns24h"] === null
  );
  {
    const set = withRange(emptySet(), "metrics.mcap", { max: "1M" });
    const test = compileSet(set, "dex");
    check(
      "EXECUTED: an unknown cap FAILS a set max bound (it used to read 0 and pass); a known one inside it passes",
      test !== null && !test(unknown) && test(fromDexRow(dexRow("K", { cap: 500_000 })))
    );
  }
  check(
    "EXECUTED: the board's own consumers read a null cap / liquidity exactly as 0 did (Top 100 leaves it out; trending sorts it as 0)",
    tickers(rowsForTab([dexRow("A", { cap: null }), dexRow("B", { cap: 9 }), dexRow("C", { cap: 0 })], "top100")) === "B" &&
      tickers([dexRow("N", { cap: 1, liq: null }), dexRow("Z", { cap: 1, liq: 0 })].sort(byTrending("24h"))) ===
        tickers([dexRow("N", { cap: 1, liq: 0 }), dexRow("Z", { cap: 1, liq: 0 })].sort(byTrending("24h")))
  );
  check(
    "the Liquidity cell keeps the exact literal verify-dex-droplet locates, so fmtUsd widened instead of the cell",
    /function fmtUsd\(n: number \| null\): string \{/.test(ds) && ds.includes("{fmtUsd(row.liquidityUsd)}")
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§D  The Terminal adapter (F215 stays deferred: the route still sends 0)");
{
  const termAdapter = fnBody(predicate, "export function fromTerminalEntry(");
  check(
    "static: cap 0 → null; volume 0 → null only when the cap is also 0",
    /values\["metrics\.mcap"\] = cap === 0 \? null : finiteOrNull\(cap\);/.test(termAdapter) &&
      /values\["metrics\.volume24h"\] = l\.volumeUsd24h === 0 && cap === 0 \? null : finiteOrNull\(l\.volumeUsd24h\);/.test(termAdapter)
  );
  const v = (cap: number, vol: number) => fromTerminalEntry(entry("T", { cap, vol }), NOW).values;
  check(
    "EXECUTED: cap 0 + volume 0 is unpriced (both null); a priced row's 0 volume is a real 0; a 0 cap with volume keeps the volume",
    v(0, 0)["metrics.mcap"] === null &&
      v(0, 0)["metrics.volume24h"] === null &&
      v(5_000, 0)["metrics.mcap"] === 5_000 &&
      v(5_000, 0)["metrics.volume24h"] === 0 &&
      v(0, 120)["metrics.mcap"] === null &&
      v(0, 120)["metrics.volume24h"] === 120
  );
  const handle = (creator: string, o: { wallet?: string; dev?: string } = {}) =>
    fromTerminalEntry(entry("H", { cap: 1, creator, ...o }), NOW).creatorHandle;
  check(
    "EXECUTED: the creator handle drops the route's fallbacks — \"unknown\", the dev wallet, the creator wallet → null; a real handle normalizes",
    handle("unknown") === null &&
      handle("Dev1111111", { dev: "Dev1111111" }) === null &&
      handle("Wa11et1111", { wallet: "Wa11et1111" }) === null &&
      handle("Alice") === "alice" &&
      /if \(!raw \|\| raw === "unknown"\) return null;/.test(predicate) &&
      /if \(raw === e\.devWalletAddress \|\| raw === e\.launch\.creatorWallet\) return null;/.test(predicate)
  );
  const mocked = fromTerminalEntry(entry("M", { cap: 1 }), NOW);
  check(
    "EXECUTED: every mock field stays unknown even when the entry carries a value (top 10, snipers, insiders, bundle, visitors; no X handle from the invented link)",
    (["audit.top10Pct", "audit.snipersPct", "audit.insidersPct", "audit.bundlePct", "audit.recentVisitors", "audit.devPct", "metrics.txns24h"] as const).every(
      (k) => mocked.values[k] === null
    ) &&
      mocked.twitterHandle === null &&
      Object.values(mocked.flags).every((f) => f === null)
  );
  check(
    "static: the Terminal adapter never reads a mock or invented field (top10Pct, proHolders, bundlePct, insiderPct, snipers, views, trades, twitterUrl, socials)",
    termAdapter.length > 0 &&
      !/\be\.(top10Pct|proHolders|bundlePct|insiderPct|snipers|views|trades|twitterUrl)\b|\bl\.socials\b|\.socials\./.test(termAdapter)
  );
  {
    const include = emptySet();
    include.socials.sigmaHandles = [{ handle: "alice", mode: "include" }];
    const exclude = emptySet();
    exclude.socials.sigmaHandles = [{ handle: "alice", mode: "exclude" }];
    const inc = compileSet(include, "terminal");
    const exc = compileSet(exclude, "terminal");
    const row = (creator: string) => fromTerminalEntry(entry("S", { cap: 1, creator }), NOW);
    check(
      "EXECUTED: Sigma Handles — @alice included keeps Alice's tokens only (a creatorless row fails it, so @unknown can never match); excluded hides exactly hers",
      inc !== null && exc !== null && inc(row("Alice")) && !inc(row("bob")) && !inc(row("unknown")) && !exc(row("Alice")) && exc(row("bob")) && exc(row("unknown"))
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
section("§E  The registry: coverage is real data only, worked out per tab");
{
  const none = (s: SurfaceCoverage) => SURFACES.every((x) => s[x] === "none");
  const MOCK_ONLY: FieldKey[] = ["audit.recentVisitors", "audit.top10Pct", "audit.snipersPct", "audit.insidersPct", "audit.bundlePct"];
  check(
    "every mock-only field (Recent Visitors, Top 10, Snipers, Insiders, Bundle — the route hardcodes them) is \"none\" on EVERY surface (DEX, Terminal, Pre-launch list)",
    SURFACES.join(",") === "dex,terminal,communities" && MOCK_ONLY.every((k) => none(FIELD_BY_KEY[k].surfaces)),
    MOCK_ONLY.filter((k) => !none(FIELD_BY_KEY[k].surfaces)).join(", ")
  );
  const TERMINAL_INVENTED: FieldKey[] = [
    "socials.twitter",
    "socials.website",
    "socials.telegram",
    "socials.atLeastOne",
    "socials.xProfileOnly",
    "socials.noX",
    "socials.onlyX",
    "socials.twitterHandles",
  ];
  check(
    "the socials the Terminal only invents or never serializes stay \"none\" there until the mapper fallbacks are gone (Sigma Handles exempt: §D pins its rule)",
    TERMINAL_INVENTED.every((k) => FIELD_BY_KEY[k].surfaces.terminal === "none") && FIELD_BY_KEY["socials.sigmaHandles"].surfaces.terminal === "all",
    TERMINAL_INVENTED.filter((k) => FIELD_BY_KEY[k].surfaces.terminal !== "none").join(", ")
  );
  check(
    "the readers: Migrated = the DEX board + the Terminal's Graduated column; New Pairs and Final Stretch = the Terminal only; Pre-Launch = the Communities Pre-launch list only; the DEX follows Migrated, the list follows Pre-Launch",
    [...TAB_READERS.migrated].sort().join(",") === "dex,terminal" &&
      TAB_READERS.newPairs.join(",") === "terminal" &&
      TAB_READERS.finalStretch.join(",") === "terminal" &&
      TAB_READERS.preLaunch.join(",") === "communities" &&
      Object.keys(TAB_READERS).join(",") === TAB_KEYS.join(",") &&
      DEX_BOARD_TAB === "migrated" &&
      COMMUNITIES_TAB === "preLaunch" &&
      DEFAULT_TAB_FOR_SURFACE.dex === "migrated" &&
      DEFAULT_TAB_FOR_SURFACE.terminal === "newPairs" &&
      DEFAULT_TAB_FOR_SURFACE.communities === "preLaunch"
  );
  {
    const bad: string[] = [];
    const judge = (name: string, surfaces: SurfaceCoverage, got: (tab: (typeof TAB_KEYS)[number]) => ReturnType<typeof coverageOnTab>) => {
      for (const tab of TAB_KEYS) {
        const c = got(tab);
        const anywhere = SURFACES.some((s) => surfaces[s] !== "none");
        const byReader = TAB_READERS[tab].some((s) => surfaces[s] !== "none");
        const reason = !anywhere ? "no-data" : !byReader ? "not-on-tab" : null;
        if (c.enabled !== byReader || c.reason !== reason) bad.push(`${name}@${tab}`);
      }
    };
    for (const f of FIELD_REGISTRY) judge(f.key, f.surfaces, (t) => coverageOnTab(f.key, t));
    for (const p of PROTOCOLS) judge(`protocols.${p.key}`, p.surfaces, (t) => protocolCoverageOnTab(p.key, t));
    for (const q of QUOTES) judge(`quotes.${q.key}`, q.surfaces, (t) => quoteCoverageOnTab(q.key, t));
    check(
      "EXECUTED: every field and chip, on every tab, is enabled exactly when a reader of that tab covers it — else \"No data yet\" (nobody has it) or \"Not used on this tab\"",
      bad.length === 0 && FIELD_REGISTRY.length > 0,
      bad.join(", ")
    );
  }
  check(
    "EXECUTED (acceptance 5): on New Pairs, Liquidity reads \"Not used on this tab\" and Market Cap reads \"Terminal only\"; the external venue chips are Migrated-only",
    coverageOnTab("metrics.liquidity", "newPairs").reason === "not-on-tab" &&
      NOT_ON_TAB_LABEL === "Not used on this tab" &&
      coverageOnTab("metrics.mcap", "newPairs").tags.join() === "Terminal only" &&
      coverageOnTab("metrics.mcap", "migrated").tags.join() === "DEX · Terminal" &&
      !protocolCoverageOnTab("pump", "newPairs").enabled &&
      protocolCoverageOnTab("pump", "migrated").enabled &&
      protocolCoverageOnTab("sigma", "newPairs").enabled
  );
  {
    const bad: string[] = [];
    for (const f of RANGE_FIELDS) {
      for (const surface of SURFACES) {
        const skipped = compileSet(withRange(emptySet(), f.key, { min: "1" }), surface) === null;
        if (skipped !== (f.surfaces[surface] === "none")) bad.push(`${f.key}@${surface}`);
      }
    }
    for (const f of TOGGLE_FIELDS) {
      for (const surface of SURFACES) {
        const skipped = compileSet(withToggle(emptySet(), f.key, true), surface) === null;
        if (skipped !== (f.surfaces[surface] === "none")) bad.push(`${f.key}@${surface}`);
      }
    }
    check(
      "EXECUTED: the predicate reads the same table — a bound or toggle on a field a surface doesn't cover is skipped there, never evaluated against a fake (the Pre-launch list included)",
      bad.length === 0 && RANGE_FIELDS.length > 0 && TOGGLE_FIELDS.length > 0,
      bad.join(", ")
    );
  }
  {
    // Doc §6.3 "Fields the list covers", and nothing more: a field enabled on
    // Pre-Launch that the list does not carry would filter it on a fake.
    const PRELAUNCH_FIELDS: FieldKey[] = [
      "prelaunch.countdown",
      "prelaunch.allocation",
      "prelaunch.walletsRequired",
      "prelaunch.walletsQualified",
      "prelaunch.farming",
      "prelaunch.points",
      "prelaunch.openOnly",
      "prelaunch.whitelistOnly",
      "prelaunch.thresholdMet",
    ];
    const LIST: FieldKey[] = [
      "keywords.include",
      "keywords.exclude",
      "protocols",
      "audit.age",
      "audit.holders",
      "metrics.mcap",
      "socials.sigmaHandles",
      ...PRELAUNCH_FIELDS,
    ];
    const enabled = FIELD_REGISTRY.filter((f) => coverageOnTab(f.key, "preLaunch").enabled).map((f) => f.key);
    const strayTag = enabled.filter((k) => coverageOnTab(k, "preLaunch").tags.join() !== "Pre-launch only");
    const offTab = FIELD_REGISTRY.filter((f) => !LIST.includes(f.key) && coverageOnTab(f.key, "preLaunch").reason !== "not-on-tab" && coverageOnTab(f.key, "preLaunch").reason !== "no-data");
    const leaked = PRELAUNCH_FIELDS.flatMap((k) =>
      TAB_KEYS.filter((t) => t !== "preLaunch" && coverageOnTab(k, t).reason !== "not-on-tab").map((t) => `${k}@${t}`)
    );
    check(
      "EXECUTED (doc §6.3): on Pre-Launch exactly the list's fields are enabled — keywords, Protocols, Age, Holders, Market Cap, Sigma Handles and the nine Pre-Launch controls — each \"Pre-launch only\"; of the chips only Sigma; every other field is \"Not used on this tab\" there, and the Pre-Launch controls read that on every other tab",
      [...enabled].sort().join(",") === [...LIST].sort().join(",") &&
        FIELD_REGISTRY.filter((f) => f.section === "prelaunch").length === PRELAUNCH_FIELDS.length &&
        strayTag.length === 0 &&
        offTab.length === 0 &&
        leaked.length === 0 &&
        PROTOCOLS.filter((p) => protocolCoverageOnTab(p.key, "preLaunch").enabled).map((p) => p.key).join() === "sigma" &&
        QUOTES.every((q) => quoteCoverageOnTab(q.key, "preLaunch").reason === "not-on-tab") &&
        coverageOnTab("metrics.liquidity", "preLaunch").reason === "not-on-tab",
      [
        `enabled: ${[...enabled].sort().join(",")}`,
        ...strayTag.map((k) => `tag: ${k}`),
        ...offTab.map((f) => `not "not-on-tab": ${f.key}`),
        ...leaked,
      ].join("; ")
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
section("§F  The baseline and the fold-ins");
{
  const b = baselineConfig();
  check(
    "the $3K default is the Migrated set's Market Cap min, on every slot, and nothing else is set; New Pairs and Final Stretch are unfloored",
    b.sets.migrated.metrics.mcap.min === "3K" &&
      b.sets.newPairs.metrics.mcap.min === "" &&
      b.sets.finalStretch.metrics.mcap.min === "" &&
      countActive(b.sets.migrated) === 1 &&
      countActive(b.sets.newPairs) === 0 &&
      countActive(b.sets.finalStretch) === 0 &&
      baselineState().slots.every((sl) => sameConfig(sl, b)) &&
      /c\.sets\.migrated\.metrics\.mcap\.min = BASELINE_MCAP_MIN;/.test(model) &&
      (model.match(/BASELINE_MCAP_MIN/g) ?? []).length === 2
  );
  const st = baselineState();
  check(
    "first visit: switch on, preset 1, All chains, no view, comfortable rows",
    st.enabled === true && st.active === 0 && st.slots[0].scope === "all" && st.display.view === null && st.display.density === "comfortable"
  );
  {
    const dex = [dexRow("UNK", { cap: null }), dexRow("LOW", { cap: 2_500 }), dexRow("OK", { cap: 5_000 })];
    const grad = [entry("UNK", { cap: 0, bucket: "graduated" }), entry("LOW", { cap: 2_500, bucket: "graduated" }), entry("OK", { cap: 5_000, bucket: "graduated" })];
    const off = { ...st, enabled: false };
    check(
      "EXECUTED: the baseline floors the DEX board AND the Terminal's Graduated column (unknown and sub-$3K hide); New and Rising are unfloored; switched off, rows come back untouched",
      tickers(filterDexRows(dex, st)) === "OK" &&
        tickers(filterTerminalColumn(grad, st, "graduated")) === "OK" &&
        filterTerminalColumn(grad, st, "new") === grad &&
        filterTerminalColumn(grad, st, "mid") === grad &&
        filterDexRows(dex, off) === dex &&
        filterTerminalColumn(grad, off, "graduated") === grad
    );
  }
  {
    const onlyNew = withSet(withSet(st, "migrated", emptySet()), "newPairs", withRange(emptySet(), "metrics.mcap", { min: "1B" }));
    const dex = [dexRow("A", { cap: 5_000 })];
    check(
      "EXECUTED: the DEX board follows Migrated only — a New Pairs bound never touches it; its Filter dot counts the Migrated set ($3K = 1)",
      filterDexRows(dex, onlyNew) === dex &&
        filterButtonStatus(st, "dex", "migrated").count === 1 &&
        filterButtonStatus(st, "terminal", "newPairs").count === 0
    );
  }
  {
    const c = carryOver({ mcapMin: "3K", volMin: "10K", sigmaOnly: true, view: "gainers" });
    const cleared = carryOver({});
    check(
      "EXECUTED: the old DEX saved slot carries over — \"Sigma launches only\" becomes the Sigma chip, the view a Display setting; a cleared floor stays cleared",
      c.slots[0].sets.migrated.protocols !== "all" &&
        c.slots[0].sets.migrated.protocols.join() === "sigma" &&
        c.slots[0].sets.migrated.metrics.mcap.min === "3K" &&
        c.slots[0].sets.migrated.metrics.volume24h.min === "10K" &&
        c.display.view === "gainers" &&
        c.enabled === true &&
        cleared.slots[0].sets.migrated.metrics.mcap.min === ""
    );
  }
  check(
    "Sigma is the first Protocols chip, and \"Sigma only\" selects it alone in one click (today's \"Sigma launches only\")",
    PROTOCOLS[0].key === "sigma" &&
      /onClick=\{\(\) => updateSet\(\(s\) => \(\{ \.\.\.s, protocols: \["sigma"\] \}\)\)\}\s*>\s*Sigma only\s*</.test(modal)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§G  The switch beside every Filter button");
{
  const sw = read(SWITCH);
  check(
    "FilterSwitch is a real switch: role=\"switch\" with aria-checked bound to its state",
    /role="switch"/.test(sw) && /aria-checked=\{checked\}/.test(sw) && /onClick=\{\(\) => onChange\(!checked\)\}/.test(sw)
  );
  check(
    "SigmaFiltersButton renders [Filter][switch]: the switch follows the Filter button, bound to the ONE master flag, labelled on / off",
    /<FilterSwitch\s/.test(button) &&
      /checked=\{enabled\}/.test(button) &&
      /onChange=\{\(on\) => setFiltersEnabled\(on\)\}/.test(button) &&
      /ariaLabel=\{enabled \? "Sigma Filters on" : "Sigma Filters off"\}/.test(button) &&
      /const \{ enabled, count, skipped \} = filterButtonStatus\(state, surface, resolvedTab\);/.test(button) &&
      button.lastIndexOf('data-testid="sigma-filters-button"') < button.indexOf("{switchEl}") &&
      /export function setFiltersEnabled\(on: boolean\): void \{/.test(store)
  );
  check(
    "it is mounted on BOTH boards: the DEX far-left cluster (disabled on NFTs) and every Terminal column toolbar",
    /<div ref=\{farLeftRef\} className="absolute left-0 top-0 inline-flex h-10 items-center gap-1\.5">\s*<SigmaFiltersButton\s*surface="dex"\s*disabled=\{nftTab\}/.test(ds) &&
      /import \{ SigmaFiltersButton \} from "@\/components\/filters\/SigmaFiltersButton";/.test(ds) &&
      /import \{ SigmaFiltersButton \} from "@\/components\/filters\/SigmaFiltersButton";/.test(tb) &&
      /<SigmaFiltersButton\s*surface="terminal"/.test(tb)
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§H  The modal");
{
  check(
    "its root is a modal dialog: role=\"dialog\" + aria-modal=\"true\", labelled by the \"Sigma Filters\" title, above the mobile nav (z-[200])",
    /role="dialog"\s*aria-modal="true"\s*aria-labelledby=\{titleId\}/.test(modal) &&
      /id=\{titleId\}[\s\S]{0,200}?>\s*Sigma Filters\s*<\/h2>/.test(modal) &&
      /<div className="fixed inset-0 z-\[200\]">/.test(modal) &&
      /createPortal\(/.test(modal)
  );
  check(
    "the header: find, title, chain scope, presets 1 / 2 / 3, import, export, share, close — each with its own label",
    ['aria-label={findOpen ? "Close find a filter" : "Find a filter"}', 'aria-label="Presets"', 'aria-label="Import filters"', 'aria-label="Export filters"', 'aria-label="Share filters"', 'aria-label="Close"'].every((a) => modal.includes(a)) &&
      /aria-label=\{`Chains: \$\{scopeName\}`\}/.test(modal) &&
      /\{SLOT_INDEXES\.map\(\(i\) => \{/.test(modal) &&
      modal.indexOf('aria-label="Import filters"') < modal.indexOf('aria-label="Export filters"') &&
      modal.indexOf('aria-label="Export filters"') < modal.indexOf('aria-label="Share filters"') &&
      modal.indexOf('aria-label="Share filters"') < modal.indexOf('aria-label="Close"')
  );
  check(
    "the strip (doc §6.1): New Pairs · Final Stretch · Migrated · Sigma Contracts · Pre-Launch, then Display; the sections: Protocols · Audit · $ Metrics · Socials, with Pre-Launch first on the Pre-Launch tab and nowhere else",
    /type ModalTab = FilterTab \| "display";/.test(modal) &&
      /const tabOrder: readonly ModalTab\[\] = \[\.\.\.FILTER_TABS, "display"\];/.test(modal) &&
      (modal.match(/const tabOrder\b/g) ?? []).length === 1 &&
      TAB_KEYS.join(",") === "newPairs,finalStretch,migrated,preLaunch" &&
      FILTER_TABS.join(",") === "newPairs,finalStretch,migrated,contracts,preLaunch" &&
      CONTRACTS_TAB === "contracts" &&
      FILTER_TABS.map((t) => FILTER_TAB_LABEL[t]).join(" · ") === "New Pairs · Final Stretch · Migrated · Sigma Contracts · Pre-Launch" &&
      TAB_LABEL.preLaunch === "Pre-Launch" &&
      /migrated: "Migrated",/.test(model) && /newPairs: "New Pairs",/.test(model) && /finalStretch: "Final Stretch",/.test(model) &&
      /preLaunch: "Pre-Launch",/.test(model) && /\[CONTRACTS_TAB\]: "Sigma Contracts"/.test(model) &&
      /role="tablist"/.test(modal) &&
      /\{ key: "protocols", label: "Protocols" \},\s*\{ key: "audit", label: "Audit" \},\s*\{ key: "metrics", label: "\$ Metrics" \},\s*\{ key: "socials", label: "Socials" \},\s*\{ key: "prelaunch", label: "Pre-Launch" \},/.test(fields) &&
      SECTION_TABS.length === 5 &&
      sectionTabsFor("preLaunch").map((s) => s.key).join(",") === "prelaunch,protocols,audit,metrics,socials" &&
      (["newPairs", "finalStretch", "migrated"] as TabKey[]).every((t) => sectionTabsFor(t).map((s) => s.key).join(",") === "protocols,audit,metrics,socials") &&
      /const sectionTabs = sectionTabsFor\(columnTab\);/.test(modal)
  );
  {
    // The founder's mobile rule (doc §6.1): only the column tabs scroll, in
    // their own overflow-x scroller, and Display sits OUTSIDE it so it can
    // never be stranded offscreen. Both flex boxes must be min-w-0 or the
    // scroller grows to its content instead of scrolling.
    const strip =
      /<div\s+role="tablist"\s+aria-label="Filter sets"\s+className="([^"]*)"\s*>\s*<div\s+ref=\{stripRef\}\s+data-testid="sigma-filters-tab-scroller"\s+className="([^"]*)"[^>]*>\s*\{FILTER_TABS\.map\(renderTab\)\}\s*<\/div>\s*\{renderTab\("display"\)\}\s*<\/div>/.exec(
        modal
      );
    const outer = strip?.[1] ?? "";
    const inner = strip?.[2] ?? "";
    const renderAt = modal.indexOf("const renderTab = (t: ModalTab) => {");
    const tabButton = renderAt < 0 ? "" : modal.slice(renderAt, modal.indexOf("</button>", renderAt));
    check(
      "the strip's structure: the tablist holds an inner overflow-x-auto scroller (min-w-0) with the five filter tabs, then Display OUTSIDE it — the tablist itself never scrolls, and every tab keeps its width (shrink-0)",
      strip !== null &&
        /\bmin-w-0\b/.test(outer) &&
        /\bflex-1\b/.test(outer) &&
        !/overflow/.test(outer) &&
        /\boverflow-x-auto\b/.test(inner) &&
        /\bmin-w-0\b/.test(inner) &&
        (modal.match(/renderTab\(/g) ?? []).length === 1 &&
        (modal.match(/\.map\(renderTab\)/g) ?? []).length === 1 &&
        !(FILTER_TABS as readonly string[]).includes("display") &&
        /"inline-flex h-8 shrink-0 /.test(tabButton) &&
        /data-testid=\{`sigma-filters-tab-\$\{t\}`\}/.test(tabButton) &&
        /strip\.scrollLeft [-+]=/.test(modal),
      strip === null ? "tablist → scroller → {FILTER_TABS.map(renderTab)} → </div> → {renderTab(\"display\")} not found" : `outer: ${outer} | inner: ${inner}`
    );

    // doc §6.1: the strip scrolls only BELOW md. At md+ the plate is 720px
    // at every width (min(720px, 100vw − 32px) with 100vw ≥ 768), so the five
    // filter tabs must fit beside Display and Reset with ALL FIVE counted.
    // The label widths are measured in the browser (Inter bold at 12.5px,
    // 1440×900, 2026-11-06: the strip then measured 552px of 574); every
    // other term is read from the classes, so widening a pad, a gap, the
    // badge or the font, or adding or renaming a tab, re-runs the sum — a
    // label with no measurement fails it (measure it at 1440 and add it).
    const LABEL_PX_AT_12_5: Record<string, number> = {
      "New Pairs": 61.98,
      "Final Stretch": 79.47,
      Migrated: 56.16,
      "Sigma Contracts": 104.08,
      "Pre-Launch": 72.66,
      Display: 46.19,
    };
    const px = (cls: string, re: RegExp): number => Number(re.exec(cls)?.[1] ?? Number.NaN);
    const spacing = (cls: string, util: "px" | "gap" | "w" | "min-w", md: boolean): number => {
      const v = px(cls, new RegExp(`(?:^|\\s)${md ? "md:" : ""}${util}-(\\d+(?:\\.\\d+)?)(?=\\s|$)`));
      return v * 4;
    };
    const mdSpacing = (cls: string, util: "px" | "gap") => {
      const md = spacing(cls, util, true);
      return Number.isNaN(md) ? spacing(cls, util, false) : md;
    };
    const stripTabMd = /const STRIP_TAB_MD = "([^"]*)";/.exec(modal)?.[1] ?? "";
    const stripBadgeMd = /const STRIP_BADGE_MD = "([^"]*)";/.exec(modal)?.[1] ?? "";
    const row = /<div className="([^"]*)">\s*(?:\{\s*\}\s*)?<div\s+role="tablist"/.exec(modal)?.[1] ?? "";
    const iconBtn = /export const ICON_BTN =\s*"([^"]*)";/.exec(read("src/components/filters/primitives/styles.ts"))?.[1] ?? "";
    const plateW = px(modal, /\bmd:w-\[min\((\d+)px,calc\(100vw-32px\)\)\]/);
    // A strip tab's classes at md+: its own base string, then STRIP_TAB_MD
    // (cn → twMerge: the md: values win where both set one).
    const tabCls = `${/"(inline-flex h-8 shrink-0 [^"]*)"/.exec(tabButton)?.[1] ?? ""} ${stripTabMd}`;
    const countBadge = /export const COUNT_BADGE =\s*"([^"]*)";/.exec(read("src/components/filters/primitives/styles.ts"))?.[1] ?? "";
    const mdOr = (cls: string, mdRe: RegExp, baseRe: RegExp) => {
      const v = px(cls, mdRe);
      return Number.isNaN(v) ? px(cls, baseRe) : v;
    };
    const font = mdOr(tabCls, /\bmd:text-\[(\d+(?:\.\d+)?)px\]/, /(?:^|\s)text-\[(\d+(?:\.\d+)?)px\]/);
    const tabPad = mdSpacing(tabCls, "px");
    const badgeGap = mdSpacing(tabCls, "gap");
    const mdBadge = px(stripBadgeMd, /\bmd:min-w-\[(\d+)px\]/);
    const badge = Number.isNaN(mdBadge) ? spacing(countBadge, "min-w", false) : mdBadge;
    const label = (t: string) => (LABEL_PX_AT_12_5[t] ?? Number.NaN) * (font / 12.5);
    const tablistW = plateW - 2 - 2 * mdSpacing(row, "px") - mdSpacing(row, "gap") - spacing(iconBtn, "w", false);
    const displayW = 2 * tabPad + label("Display");
    const avail = tablistW - mdSpacing(outer, "gap") - displayW;
    const counted = FILTER_TABS.map((t) => label(FILTER_TAB_LABEL[t]) + 2 * tabPad + badgeGap + badge);
    const content = counted.reduce((a, b) => a + b, 0) + (FILTER_TABS.length - 1) * mdSpacing(inner, "gap");
    check(
      "the md+ strip fits (doc §6.1: it scrolls only below md): at the 720px plate the five filter tabs, ALL counted, need no more than the scroller gets beside Display and Reset — scrollWidth ≤ clientWidth, so no tab is clipped or faded on a desktop",
      Number.isFinite(content) &&
        Number.isFinite(avail) &&
        content <= avail &&
        /md:border\b/.test(modal) &&
        /\bw-8\b/.test(iconBtn) &&
        /^\s*STRIP_TAB_MD,\s*$/m.test(tabButton) &&
        /className=\{cn\(COUNT_BADGE, STRIP_BADGE_MD, selected && "bg-black\/20 text-black"\)\}/.test(modal),
      `five counted tabs need ${content.toFixed(1)}px of ${avail.toFixed(1)}px (tablist ${tablistW}, Display ${displayW.toFixed(1)})`
    );
    const keep = (() => {
      const at = modal.indexOf("const keepInView = () => {");
      return at < 0 ? "" : modal.slice(at, modal.indexOf("}, [tab, uid]);", at) + 15);
    })();
    check(
      "the selected tab is kept clear of the edge fade not only on a tab change but whenever it or the strip resizes (a first count badge widens the open tab) — a ResizeObserver on both, never the scroll listener, so a swipe is not fought",
      /strip\.scrollLeft -= s\.left \+ STRIP_FADE - r\.left;/.test(keep) &&
        /strip\.scrollLeft \+= r\.right - \(s\.right - STRIP_FADE\);/.test(keep) &&
        /keepInView\(\);\s*const ro = new ResizeObserver\(keepInView\);\s*ro\.observe\(el\);\s*ro\.observe\(strip\);\s*return \(\) => ro\.disconnect\(\);\s*\}, \[tab, uid\]\);/.test(keep) &&
        (modal.match(/\bkeepInView\b/g) ?? []).length === 3,
      keep ? "" : "keepInView not found in the modal"
    );
  }
  {
    const at = modal.indexOf("onClick={apply}");
    const footStart = at < 0 ? -1 : modal.lastIndexOf("<div", at);
    const footer = footStart < 0 ? "" : modal.slice(footStart, modal.indexOf("</div>", at));
    const open = footer.slice(0, footer.indexOf(">"));
    check(
      "the Apply pill is ONE green, right-aligned button: the footer is flex justify-end, holds a single button, bg-green-500 rounded-full, no chevron",
      footer.length > 0 &&
        /className="flex [^"]*\bjustify-end\b[^"]*"/.test(open) &&
        (footer.match(/<button\b/g) ?? []).length === 1 &&
        /rounded-full bg-green-500/.test(footer) &&
        !/Chevron/.test(footer) &&
        (modal.match(/onClick=\{apply\}/g) ?? []).length === 1 &&
        /"Apply to all chains"/.test(footer) &&
        /Apply to\s*<ChainMark scope=\{draft\.scope\}/.test(footer)
    );
  }
  check(
    "\"Only Live\" is the label, rendered from the registry; \"Only Pump Live\" appears nowhere in the filters code",
    FIELD_BY_KEY["socials.onlyLive"].label === "Only Live" &&
      /\["socials\.tiktok", "socials\.atLeastOne", "socials\.onlyLive"\]/.test(modal) &&
      /const f = FIELD_BY_KEY\[key\];[\s\S]{0,300}?label=\{f\.label\}/.test(modal) &&
      filterCode.every(({ s }) => !/Only Pump Live/i.test(s)),
    filterCode.filter(({ s }) => /Only Pump Live/i.test(s)).map(({ f }) => f).join(", ")
  );
  check(
    "Quote Tokens: SOL · USDC · USDT · STOCK · OTHER — USDT, never USD1; a USDT pool reads as USDT",
    QUOTES.map((q) => q.label).join(" · ") === "SOL · USDC · USDT · STOCK · OTHER" &&
      dexRowQuote({ symbol: "USDT", address: null, dexId: "raydium", native: false } as DexRow["quote"], "solana") === "usdt" &&
      filterCode.every(({ s }) => !/USD1/.test(s)),
    filterCode.filter(({ s }) => /USD1/.test(s)).map(({ f }) => f).join(", ")
  );
  {
    const quoteGrid = (() => {
      const at = modal.indexOf('label="Quote Tokens"');
      return at < 0 ? "" : modal.slice(at, modal.indexOf("</ChipGrid>", at));
    })();
    check(
      "a chip group's NARROWING bulk action is off on a tab where none of its chips is covered — Quote Tokens' Unselect All on Pre-Launch (the list carries no pool quote), so it can never set a constraint the tab's one reader cannot apply; every Stage 1 tab covers a quote chip and every tab the Sigma chip, so it stays live there",
      QUOTES.every((q) => !quoteCoverageOnTab(q.key, "preLaunch").enabled) &&
        (["newPairs", "finalStretch", "migrated"] as TabKey[]).every((t) => QUOTES.some((q) => quoteCoverageOnTab(q.key, t).enabled)) &&
        TAB_KEYS.every((t) => protocolCoverageOnTab("sigma", t).enabled) &&
        /const noChipCovered = \(covs: TabCoverage\[\]\) => covs\.every\(\(c\) => !c\.enabled\);/.test(modal) &&
        /const quotesUncovered = noChipCovered\(QUOTES\.map\(\(q\) => quoteCoverageOnTab\(q\.key, columnTab\)\)\);/.test(modal) &&
        /const protocolsUncovered = noChipCovered\(PROTOCOL_KEYS\.map\(\(k\) => protocolCoverageOnTab\(k, columnTab\)\)\);/.test(modal) &&
        /disabled=\{quotesUncovered\}\s*onClick=\{\(\) => updateSet\(\(s\) => \(\{ \.\.\.s, quotes: \[\] \}\)\)\}\s*>\s*Unselect All/.test(quoteGrid) &&
        /disabled=\{sigmaOnly \|\| protocolsUncovered\}/.test(modal),
      quoteGrid ? "" : "the Quote Tokens ChipGrid was not found"
    );
  }
  {
    const header = read(HEADER);
    const chip = read(CHIP);
    const range = read(RANGE);
    check(
      "a field with no source is disabled and SAYS \"No data yet\" in real text (chips, ranges, labels all read the registry's reason)",
      NO_DATA_LABEL === "No data yet" &&
        /export const NO_DATA_LABEL = "No data yet";/.test(fields) &&
        /return cov\.reason === "not-on-tab" \? NOT_ON_TAB_LABEL : NO_DATA_LABEL;/.test(header) &&
        /\{reason \?\? coverage\.tags\.join\(" · "\)\}/.test(header) &&
        /disabled=\{disabled\}/.test(chip) && /\{reason\}/.test(chip) &&
        /const disabled = !coverage\.enabled;/.test(range) && (range.match(/disabled=\{disabled\}/g) ?? []).length >= 2 &&
        (modal.match(/reason=\{reasonText\(cov\)\}/g) ?? []).length >= 3 &&
        coverageOnTab("audit.top10Pct", "migrated").reason === "no-data"
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
section("§I  Chain scopes are hyperevm; share lives in the fragment");
{
  const slug = filterCode.filter(({ s }) => /hyperliquid/.test(s)).map(({ f }) => f);
  check(
    "the chain selector lists All chains · Solana · Robinhood · BNB · Hyperliquid · Base · Ethereum Mainnet (founder 2026-11-04), keyed \"hyperevm\", no ARK — no \"hyperliquid\" slug anywhere in the filters code",
    CHAIN_SCOPES.map((c) => c.key).join(",") === "all,solana,robinhood,bnb,hyperevm,base,ethereum" &&
      CHAIN_SCOPES.map((c) => c.label).join(",") === "All chains,Solana,Robinhood,BNB,Hyperliquid,Base,Ethereum Mainnet" &&
      !CHAIN_SCOPES.some((c) => /\bark\b/i.test(`${c.key} ${c.label}`)) &&
      CHAIN_SCOPE_LABEL.hyperevm === "Hyperliquid" &&
      !isChainScope("hyperliquid") &&
      normalizeConfig({ scope: "hyperliquid" }).scope === "all" &&
      filterFiles.length > 0 &&
      slug.length === 0,
    slug.join(", ")
  );
  check(
    "the chain selector is a labelled pill with a caret — the scope's name is visible, not just a chain mark — and the Apply pill reads \"Apply to all chains\" until a chain is picked (founder 2026-11-04)",
    /aria-label=\{`Chains: \$\{scopeName\}`\}[\s\S]{0,400}?<ChainMark scope=\{draft\.scope\} size=\{16\} \/>\s*<span className=\{cn\("truncate", findOpen && "sr-only"\)\}>\{scopeName\}<\/span>\s*<ChevronDown/.test(modal) &&
      /aria-haspopup="menu"\s*aria-expanded=\{chainOpen\}/.test(modal) &&
      /Apply to all chains/.test(modal) &&
      /\{CHAIN_SCOPES\.map\(\(c\) => \{/.test(modal)
  );
}
{
  const glyph = read("src/components/filters/primitives/ProtocolGlyph.tsx");
  const AXIOM_GRID: Record<string, string> = {
    pump: "#73b192", mayhem: "#b26f7d", bags: "#507e30", bonk: "#b8894f", bonkers: "#a85b47", riseRich: "#dfd0ca",
    stonkfun: "#739faf", printr: "#8b719b", liquid: "#9bd2d5", surge: "#67ac80", soar: "#659bc0", moonshot: "#cf92d0",
  };
  const missing = Object.keys(AXIOM_GRID).filter((k) => !new RegExp(`\\n  ${k}: \\(`).test(glyph));
  // The tone is keyed on hasProtocolGlyph, so a glyph drawn for any other
  // protocol (sigma, otherDex, unknownVenue, the Show-more launchpads) would
  // pull it off the green pressed state.
  const extra = [...glyph.matchAll(/\n  (\w+): \(/g)].map((m) => m[1]).filter((k) => !(k in AXIOM_GRID));
  const offColour = PROTOCOLS.filter((p) => p.key in AXIOM_GRID && p.color !== AXIOM_GRID[p.key]).map((p) => p.key);
  check(
    "every Axiom-grid protocol leads with its drawn glyph and wears its Axiom colour when selected; only those twelve are toned — Sigma and the Show-more venues (Other DEX, Unknown venue included) keep the house green (founder 2026-11-04)",
    missing.length === 0 &&
      extra.length === 0 &&
      offColour.length === 0 &&
      /hasProtocolGlyph\(k\) \? \(\s*<ProtocolGlyph protocol=\{k\} \/>/.test(modal) &&
      /tone=\{hasProtocolGlyph\(k\) \? p\.color : undefined\}/.test(modal) &&
      /const toned = pressed && !!tone;/.test(read(CHIP)) &&
      !/rounded-full|borderRadius/.test(glyph),
    [...missing.map((k) => `no glyph: ${k}`), ...extra.map((k) => `glyph outside the Axiom grid: ${k}`), ...offColour.map((k) => `colour drifted: ${k}`)].join(", ")
  );
}
{
  check(
    "Share builds origin + path (+ only the board's own ?tab=) + #sigma-filters=… of the filters in use — the fragment, never a filter query parameter; Export carries the filters in use too (§3.7)",
    SHARE_HASH_KEY === "sigma-filters" &&
      /const inUse = \(\) => activeConfig\(getSigmaFilters\(\)\);/.test(modal) &&
      /const tabParam = \/\[\?&\]\(tab=\[\^&\]\*\)\/\.exec\(window\.location\.search\)\?\.\[1\];/.test(modal) &&
      /shareUrl\(\s*inUse\(\),\s*`\$\{window\.location\.origin\}\$\{window\.location\.pathname\}\$\{tabParam \? `\?\$\{tabParam\}` : ""\}`\s*\)/.test(modal) &&
      !/window\.location\.pathname\}#/.test(modal) &&
      !/encodeShare\(/.test(modal) &&
      /exportFile\(inUse\(\)\)/.test(modal) &&
      /return `\$\{base\}#\$\{SHARE_HASH_KEY\}=\$\{encodeShare\(config\)\}`;/.test(model)
  );
  {
    const calls = filterCode.flatMap(({ f, s }) => [...s.matchAll(/encodeShare\(/g)].map((m) => ({ f, before: s.slice(Math.max(0, m.index! - 40), m.index!) })));
    const stray = calls.filter((c) => !/export function $/.test(c.before) && !/#\$\{SHARE_HASH_KEY\}=\$\{$/.test(c.before));
    const qs = filterCode.filter(({ s }) => /URLSearchParams|searchParams|location\.search\s*=|[?&]\$\{SHARE_HASH_KEY\}|\?sigma-filters/.test(s)).map(({ f }) => f);
    check(
      "no filter contents in a query string: every encodeShare() lands after #sigma-filters=, and the filters code builds no query parameters",
      calls.length >= 2 && stray.length === 0 && qs.length === 0,
      [...stray.map((c) => `${c.f}: …${c.before}`), ...qs].join(", ")
    );
  }
  {
    const cfg = emptyConfig();
    cfg.scope = "hyperevm";
    cfg.sets.newPairs.keywords.include = ["secretword"];
    cfg.sets.migrated.metrics.mcap.min = "3K";
    const url = shareUrl(cfg, "https://sigma.test/launchpad?tab=dex#old");
    const u = new URL(url);
    const back = readShareHash(u.hash);
    check(
      "EXECUTED: a share link keeps the page's own query untouched, carries the config only in the fragment, and round-trips it exactly",
      u.search === "?tab=dex" &&
        u.hash.startsWith(`#${SHARE_HASH_KEY}=`) &&
        !url.includes("secretword") &&
        back !== null &&
        back.ok &&
        sameConfig(back.config, normalizeConfig(cfg))
    );
  }
  check(
    "a shared link never applies itself: the Filter button opens it as the modal's draft (sharedConfig) and never calls applyConfig; only Apply does",
    /openSigmaFilters\(\{ tab: resolvedTab, surface, openerId, sharedConfig: parsed\.config \}\);/.test(button) &&
      !/applyConfig\(/.test(button) &&
      (modal.match(/applyConfig\(/g) ?? []).length === 1 &&
      /const apply = \(\) => \{[\s\S]{0,200}?applyConfig\(pendingSlot, draft\);/.test(modal)
  );
  check(
    "a typed @Alice becomes the include chip @alice (normalized, Sigma's handle format)",
    (() => {
      const p = parseSigmaHandleInput("@Alice");
      return p.ok && p.handle === "alice" && !parseSigmaHandleInput("@a").ok;
    })()
  );
}

/* ── Stage 1b fixtures ────────────────────────────────────────────────── */

type Feat = Record<string, unknown>;
/** A Terminal entry carrying the board route's raw launch flags and,
 *  optionally, its bigRedBuybackBps / goldHourUtc. */
function centry(ticker: string, features: Feat, extra: Feat = {}, chain: "solana" | "robinhood" = "solana"): TerminalEntry {
  const e = entry(ticker, { cap: 5_000 });
  return {
    ...e,
    launch: { ...e.launch, chain },
    features: { quoteAssetKey: null, ...features },
    ...extra,
  } as unknown as TerminalEntry;
}
/** A DEX row through the board's REAL join (marketTokenToDexRow →
 *  featuresFor → resolveTokenBadges); `features: null` is an external pair. */
function joined(ticker: string, features: Feat | null): DexRow {
  return marketTokenToDexRow(
    {
      chain: "solana",
      tokenAddress: `${ticker}addr`,
      symbol: ticker,
      name: ticker,
      imageUrl: null,
      dexUrl: null,
      priceUsd: 1,
      marketCapUsd: 1_000_000,
      fdvUsd: null,
      volume24hUsd: 1,
      liquidityUsd: 1,
      change24hPct: 0,
      change5mPct: null,
      change1hPct: null,
      change6hPct: null,
      txns24h: 1,
      pairCreatedAt: null,
    } as MarketTokenApiRow,
    features === null ? null : { mint: `${ticker}addr`, chain: "solana", features }
  );
}
/** A Communities Pre-launch row (GrindProjectVM) at NOW. */
function grind(
  o: Partial<Omit<GrindProjectVM, "card">> & { card?: Partial<GrindProjectVM["card"]> } = {}
): GrindProjectVM {
  const { card, ...rest } = o;
  return {
    id: "G",
    name: "Dog Coin",
    ticker: "DOGC",
    hashtag: "dogfarm",
    card: {
      mint: "M1",
      name: "Dog Coin",
      ticker: "DOGC",
      imageUrl: null,
      memberCount: 10,
      holderCount: 250,
      marketCapUsd: 40_000,
      change24hPct: 0,
      ageDays: 2,
      gated: false,
      creator: { handle: "Alice", avatarUrl: null, isReal: true },
      live: false,
      badges: [],
      hearts: 0,
      diamonds: 0,
      ...card,
    },
    allocationPct: 5,
    tokens: 5e7,
    walletsRequired: 25,
    walletsQualified: 30,
    thresholdMet: true,
    mode: "OPEN",
    windowHours: 72,
    hoursLeft: 10,
    participants: 80,
    live: false,
    closesAt: new Date(NOW + 2 * 3_600_000).toISOString(),
    totalPoints: 1_234,
    board: [],
    ...rest,
  } as unknown as GrindProjectVM;
}
const ids = (ps: { id: string }[]) => ps.map((p) => p.id).join("");
/** JSON with every object's keys sorted, so two shapes compare by content
 *  whatever order a schema or a constructor wrote them in. */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x !== null && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : x
  );
}
function withContracts(state: SigmaFiltersState, f: (c: ContractsConfig) => void): SigmaFiltersState {
  const s = JSON.parse(JSON.stringify(state)) as SigmaFiltersState;
  f(s.slots[s.active].contracts);
  return s;
}
const contractsOf = (f: (c: ContractsConfig) => void): ContractsConfig => {
  const c = emptyContracts();
  f(c);
  return c;
};

// ─────────────────────────────────────────────────────────────────────────
section("§J  Sigma Contracts: one resolver, scoped controls, Bagwork greyed (doc §6.2)");
{
  // The raw launch flags a surface hands the resolver, and the contract the
  // filter must read from its answer.
  const CASES: { name: string; f: Feat; chain?: "solana" | "robinhood"; want: string | null }[] = [
    { name: "Big Red", f: { bigRed: true }, want: "bigRed" },
    { name: "Big Red over a split paying holders", f: { bigRed: true, teamBps: 10, devBps: 20, holdersBps: 20 }, want: "bigRed" },
    { name: "split, holders > 0", f: { teamBps: 10, devBps: 20, holdersBps: 20 }, want: "goldStandard" },
    { name: "legacy Gold (Solana)", f: { gold: true }, want: "goldStandard" },
    { name: "legacy Gold (Robinhood)", f: { gold: true }, chain: "robinhood", want: "goldStandard" },
    { name: "legacy Golden Hour flag", f: { goldenHour: true }, want: "goldStandard" },
    { name: "split, holders 0", f: { teamBps: 10, devBps: 40, holdersBps: 0 }, want: null },
    { name: "legacy plain launch", f: {}, want: null },
  ];
  const resolved = (c: (typeof CASES)[number]) =>
    resolveTokenBadges({ ...c.f, chain: c.chain ?? "solana" } as Parameters<typeof resolveTokenBadges>[0]);
  const wrong = CASES.filter((c) => contractFromBadges(resolved(c)) !== c.want).map((c) => c.name);
  check(
    "EXECUTED: a row's contract is the badge resolver's answer — Big Red when armed (over a split that pays holders too); Gold Standard when the resolved split's holders share is above 0, legacy Gold (0 / 0 / leg) and the legacy hour flag included, on both chains; none for a holders-0 split the resolver still calls a split, a legacy plain launch, and no badges at all",
    wrong.length === 0 &&
      resolved(CASES[6]).contract === "split" &&
      contractFromBadges(null) === null &&
      contractFromBadges(undefined) === null,
    wrong.join(", ")
  );
  const viaTerminal = CASES.filter((c) => fromTerminalEntry(centry("T", c.f, {}, c.chain), NOW).contract !== c.want).map((c) => c.name);
  const viaDex = CASES.filter((c) => !c.chain && fromDexRow(joined("D", c.f)).contract !== c.want).map((c) => c.name);
  const termAdapter = fnBody(predicate, "export function fromTerminalEntry(");
  const dexAdapter = fnBody(predicate, "export function fromDexRow(");
  check(
    "EXECUTED: both boards ask that ONE resolver and agree — the Terminal on its entry's raw features, the DEX through its real join; an external DEX pair is no contract; Bagwork is never any row's contract",
    viaTerminal.length === 0 &&
      viaDex.length === 0 &&
      fromDexRow(joined("X", null)).contract === null &&
      /const badges = resolveTokenBadges\(\{ \.\.\.e\.features, chain: badgeChainFrom\(l\.chain\) \}\);/.test(termAdapter) &&
      /contract: contractFromBadges\(badges\),/.test(termAdapter) &&
      /const badges = row\.features;/.test(dexAdapter) &&
      /contract: contractFromBadges\(badges\),/.test(dexAdapter) &&
      /resolveTokenBadges\(\{/.test(dsd) &&
      !/"bagwork"/.test(predicate),
    [...viaTerminal.map((n) => `terminal: ${n}`), ...viaDex.map((n) => `dex: ${n}`)].join(", ")
  );
  check(
    "EXECUTED: the holders share is the RESOLVED split's holdersBps ÷ 100 (percent of the trade) — legacy Gold reads 0.5% on Solana and 0.7% on Robinhood, on both boards",
    fromTerminalEntry(centry("G", { gold: true }), NOW).contractParams.holdersPct === 0.5 &&
      fromTerminalEntry(centry("G", { gold: true }, {}, "robinhood"), NOW).contractParams.holdersPct === 0.7 &&
      fromTerminalEntry(centry("S", { teamBps: 10, devBps: 20, holdersBps: 20 }), NOW).contractParams.holdersPct === 0.2 &&
      fromDexRow(joined("G", { gold: true })).contractParams.holdersPct === 0.5
  );

  // Terminal rows (every contract parameter carried) and DEX rows (the join).
  const big60 = fromTerminalEntry(centry("B6", { bigRed: true, teamBps: 10, devBps: 20, holdersBps: 20 }, { bigRedBuybackBps: 6_000 }), NOW);
  const big40 = fromTerminalEntry(centry("B4", { bigRed: true }, { bigRedBuybackBps: 4_000 }), NOW);
  const bigUnk = fromTerminalEntry(centry("BU", { bigRed: true }), NOW);
  const gold20h = fromTerminalEntry(centry("G2", { teamBps: 10, devBps: 20, holdersBps: 20 }, { goldHourUtc: 14 }), NOW);
  const gold40none = fromTerminalEntry(centry("G4", { teamBps: 0, devBps: 10, holdersBps: 40 }, { goldHourUtc: 255 }), NOW);
  const goldUnk = fromTerminalEntry(centry("GU", { teamBps: 0, devBps: 10, holdersBps: 40 }), NOW);
  const plain = fromTerminalEntry(centry("P", {}), NOW);
  const terminalRows = [big60, big40, bigUnk, gold20h, gold40none, goldUnk, plain];
  const dexBig = fromDexRow(joined("DB", { bigRed: true }));
  const dexGold = fromDexRow(joined("DG", { gold: true }));
  const dexExt = fromDexRow(joined("DX", null));
  const dexRows = [dexBig, dexGold, dexExt];
  const passAll = (rows: FilterableRow[], c: ContractsConfig, surface: Surface) => rows.every((r) => contractsPass(r, c, surface));
  const only = (rows: FilterableRow[], c: ContractsConfig, surface: Surface, keep: FilterableRow[]) =>
    rows.every((r) => contractsPass(r, c, surface) === keep.includes(r));

  check(
    "EXECUTED: the pick \"all\" (the empty set) filters nothing on any surface — it compiles to no test at all",
    emptyContracts().pick === "all" &&
      SURFACES.every((s) => compileContracts(emptyContracts(), s) === null) &&
      passAll(terminalRows, emptyContracts(), "terminal") &&
      passAll(dexRows, emptyContracts(), "dex") &&
      activeContractConstraints(emptyContracts()).length === 0
  );
  {
    const pickBig = contractsOf((c) => (c.pick = ["bigRed"]));
    const pickGold = contractsOf((c) => (c.pick = ["goldStandard"]));
    check(
      "EXECUTED: a narrower pick passes only rows whose contract is picked — a no-contract row (a plain launch, an external pair) FAILS it, as an unpicked venue chip does",
      only(terminalRows, pickBig, "terminal", [big60, big40, bigUnk]) &&
        only(terminalRows, pickGold, "terminal", [gold20h, gold40none, goldUnk]) &&
        only(dexRows, pickBig, "dex", [dexBig]) &&
        only(dexRows, pickGold, "dex", [dexGold])
    );
    // Every selectable chip lit is NOT "all": "no contract" has no chip of
    // its own, so Big Red + Gold Standard is "launches with a Sigma contract".
    const both = toggleContract(toggleContract(pickBig, "bigRed"), "goldStandard");
    const relit = toggleContract(toggleContract(emptyContracts(), "goldStandard"), "goldStandard");
    const dexPlain = fromDexRow(joined("DP", {}));
    const contractChips = (() => {
      const at = modal.indexOf("const contractPicked = (k: ContractKey) =>");
      return at < 0 ? "" : modal.slice(at, modal.indexOf("const contractRangeRow", at));
    })();
    check(
      "EXECUTED: the pick [Big Red, Gold Standard] hides plain and external rows — lighting both chips, or relighting one from \"all\", never collapses to \"all\"; only Select All reaches it, and the modal draws the two apart (Bagwork lit only for \"all\", the badge counting lit chips)",
        JSON.stringify(both.pick) === '["goldStandard"]' &&
        JSON.stringify(toggleContract(both, "bigRed").pick) === '["bigRed","goldStandard"]' &&
        JSON.stringify(relit.pick) === '["bigRed","goldStandard"]' &&
        dexPlain.contract === null &&
        only([...dexRows, dexPlain], relit, "dex", [dexBig, dexGold]) &&
        only(terminalRows, relit, "terminal", [big60, big40, bigUnk, gold20h, gold40none, goldUnk]) &&
        !contractsPass(plain, relit, "terminal") &&
        !contractsPass(dexExt, relit, "dex") &&
        activeContractConstraints(relit).includes("pick") &&
        withAllContracts(relit).pick === "all" &&
        /contracts\.pick === "all" \|\| \(SELECTABLE_CONTRACT_KEYS\.includes\(k\) && contracts\.pick\.includes\(k\)\)/.test(contractChips) &&
        /const contractsSelected = CONTRACT_KEYS\.filter\(contractPicked\)\.length;/.test(contractChips) &&
        /badge=\{`\$\{contractsSelected\}\/\$\{CONTRACT_KEYS\.length\}`\}/.test(modal),
      contractChips ? "" : "contractPicked not found in the modal"
    );
  }
  {
    const holdersMin = contractsOf((c) => (c.gold.holders.min = "0.3"));
    const buybackMin = contractsOf((c) => (c.bigRed.buyback.min = "50"));
    const hourOn = contractsOf((c) => (c.gold.goldenHour = true));
    check(
      "EXECUTED: each contract's controls gate ONLY its own rows — a Gold holders min never hides a Big Red row (even one whose split pays holders 0.2%), Big Red's buyback min never hides a Gold or plain row, the Golden Hour toggle never hides a Big Red row",
      big60.contractParams.holdersPct === 0.2 &&
        only(terminalRows, holdersMin, "terminal", [big60, big40, bigUnk, gold40none, goldUnk, plain]) &&
        only(dexRows, holdersMin, "dex", [dexBig, dexGold, dexExt]) &&
        only(terminalRows, buybackMin, "terminal", [big60, gold20h, gold40none, goldUnk, plain]) &&
        only(terminalRows, hourOn, "terminal", [big60, big40, bigUnk, gold20h, plain])
    );
    const mapped = (o: Feat) =>
      mapApiTokenToEntry({
        mintAddress: "MINT1",
        chain: "solana",
        symbol: "API",
        name: "Api",
        emoji: null,
        imageUrl: null,
        priceUsd: 0.001,
        priceSol: null,
        change24hPct: 0,
        marketCapUsd: 50_000,
        volumeUsd24h: 10,
        volumeUsd5m: 0,
        tradeCount: 3,
        holderCount: 7,
        createdAt: "2026-11-04T10:00:00Z",
        lifecycle: null,
        bondingCurvePct: 20,
        graduated: false,
        graduationSol: 85,
        creator: { handle: "alice", wallet: "W1", followers: 0, following: 0, twitterUrl: null },
        dev: { wallet: "W1", migrated: false, soldAgoMinutes: null },
        holders: { top10Pct: 0, breakdown: [], proTraders: 0 },
        risk: { insiderPct: 0, snipers: 0, bundlePct: 0 },
        engagement: { hearts: 0, diamonds: 0, views: 0, retweets: 0, comments: 0 },
        features: { teamBps: 10, devBps: 20, holdersBps: 20, gold: false, bigRed: true, goldenHour: false, tokenizedAgent: false, marketing: false, pairUsdc: false },
        quoteAssetKey: null,
        community: null,
        priceSeries: null,
        userLiquidityUsd: null,
        ...o,
      } as unknown as Parameters<typeof mapApiTokenToEntry>[0]);
    const sent = mapped({ goldHourUtc: 9, bigRedBuybackBps: 7_000 });
    const unsent = mapped({});
    check(
      "EXECUTED: unknown is not zero — a Big Red row with no recorded buyback fails a buyback bound, a Gold row with no recorded hour fails the Golden Hour toggle; the Terminal mapper carries the route's goldHourUtc / bigRedBuybackBps verbatim and an absent one stays null; the hour reads 0–23 set, 255 unset",
        !contractsPass(bigUnk, buybackMin, "terminal") &&
        !contractsPass(goldUnk, hourOn, "terminal") &&
        bigUnk.contractParams.buybackPct === null &&
        goldUnk.contractParams.goldenHour === null &&
        gold40none.contractParams.goldenHour === false &&
        gold20h.contractParams.goldenHour === true &&
        sent.goldHourUtc === 9 &&
        sent.bigRedBuybackBps === 7_000 &&
        unsent.goldHourUtc === null &&
        unsent.bigRedBuybackBps === null &&
        fromTerminalEntry(sent, NOW).contractParams.buybackPct === 70 &&
        fromTerminalEntry(sent, NOW).contractParams.goldenHour === true &&
        fromTerminalEntry(unsent, NOW).contractParams.buybackPct === null
    );
    check(
      "EXECUTED: a control whose data a surface does not carry is SKIPPED there, never failed — the DEX's rows carry neither the buyback share nor the hour, so both compile to nothing on the DEX and count as \"not applied here\"",
      CONTRACT_PARAMS.find((p) => p.key === "bigRed.buyback")?.surfaces.dex === "none" &&
        CONTRACT_PARAMS.find((p) => p.key === "gold.goldenHour")?.surfaces.dex === "none" &&
        compileContracts(buybackMin, "dex") === null &&
        compileContracts(hourOn, "dex") === null &&
        compileContracts(holdersMin, "dex") !== null &&
        skippedContractsHere(buybackMin, "dex") === 1 &&
        skippedContractsHere(hourOn, "dex") === 1 &&
        skippedContractsHere(holdersMin, "dex") === 0 &&
        skippedContractsHere(buybackMin, "terminal") === 0
    );
  }
  {
    const bagCov = contractCoverage("bagwork");
    const bagOnly = contractsOf((c) => (c.pick = ["bagwork"]));
    const bagCfg = emptyConfig();
    bagCfg.contracts.pick = ["bagwork"];
    const blocked = firstInvalidField(bagCfg);
    const noneCfg = emptyConfig();
    noneCfg.contracts.pick = [];
    const chip = (() => {
      const at = modal.indexOf("const contractChip = (k: ContractKey) => {");
      return at < 0 ? "" : modal.slice(at, modal.indexOf("/>", at));
    })();
    check(
      "Bagwork (doc §6.2): its chip is disabled with \"No data yet\" (no surface has it, no control of its own), the modal's toggle can never put it in a pick, a pick of Bagwork alone matches no row and blocks Apply with \"Select at least one contract\"",
      CONTRACTS.map((c) => c.label).join(" · ") === "Big Red · Gold Standard · Bagwork" &&
        SURFACES.every((s) => CONTRACTS.find((c) => c.key === "bagwork")?.surfaces[s] === "none") &&
        !CONTRACT_PARAMS.some((p) => p.contract === "bagwork") &&
        !bagCov.enabled &&
        bagCov.reason === "no-data" &&
        contractCoverage("bigRed").enabled &&
        contractCoverage("goldStandard").enabled &&
        SELECTABLE_CONTRACT_KEYS.join(",") === "bigRed,goldStandard" &&
        toggleContract(emptyContracts(), "bagwork").pick === "all" &&
        JSON.stringify(toggleContract(contractsOf((c) => (c.pick = ["bigRed"])), "bagwork").pick) === '["bigRed"]' &&
        JSON.stringify(toggleContract(toggleContract(emptyContracts(), "goldStandard"), "goldStandard").pick) === '["bigRed","goldStandard"]' &&
        withAllContracts(bagOnly).pick === "all" &&
        [...terminalRows].every((r) => !contractsPass(r, bagOnly, "terminal")) &&
        [...dexRows].every((r) => !contractsPass(r, bagOnly, "dex")) &&
        blocked !== null &&
        blocked.tab === CONTRACTS_TAB &&
        blocked.key === "contracts.pick" &&
        blocked.message === "Select at least one contract" &&
        firstInvalidField(noneCfg)?.key === "contracts.pick" &&
        /const cov = contractCoverage\(k\);/.test(chip) &&
        /disabled=\{!cov\.enabled\}/.test(chip) &&
        /reason=\{reasonText\(cov\)\}/.test(chip) &&
        /onToggle=\{\(\) => updateContracts\(\(c\) => toggleContract\(c, k\)\)\}/.test(chip) &&
        /!contractCoverage\(c\.key\)\.enabled \? \(\s*<span className=\{MICRO_TAG\}>\{NO_DATA_LABEL\}<\/span>/.test(modal) &&
        NO_DATA_LABEL === "No data yet",
      chip ? "" : "contractChip not found in the modal"
    );
  }
  {
    const full = contractsOf((c) => {
      c.pick = ["bigRed"];
      c.bigRed.buyback.min = "50";
      c.gold.holders.min = "0.3";
      c.gold.goldenHour = true;
    });
    const st = withContracts(baselineState(), (c) => (c.pick = ["bigRed"]));
    const projects = [grind({ id: "A" }), grind({ id: "B" })];
    check(
      "EXECUTED: the set reaches the DEX and the Terminal and is SKIPPED on the Pre-launch list (no contract facts) — every constraint compiles to nothing there and is reported \"not applied here\"; the tab's copy is built from the same readers",
      CONTRACTS_READERS.join(",") === "dex,terminal" &&
        CONTRACTS.every((c) => c.surfaces.communities === "none") &&
        CONTRACT_PARAMS.every((p) => p.surfaces.communities === "none") &&
        compileContracts(full, "communities") === null &&
        skippedContractsHere(full, "communities") === activeContractConstraints(full).length &&
        activeContractConstraints(full).length === 4 &&
        skippedContractsHere(full, "terminal") === 0 &&
        skippedContractsHere(full, "dex") === 2 &&
        filterCommunitiesPreLaunch(projects, st, NOW) === projects &&
        filterButtonStatus(st, "communities", "preLaunch").count === 1 &&
        filterButtonStatus(st, "communities", "preLaunch").skipped === 1 &&
        /const CONTRACTS_REACH = proseList\(CONTRACTS_READERS\.map\(/.test(modal) &&
        /const CONTRACTS_SKIP = proseList\(SURFACES\.filter\(\(s\) => !CONTRACTS_READERS\.includes\(s\)\)/.test(modal)
    );
    const dexBoard = [joined("BIG", { bigRed: true }), joined("GLD", { gold: true }), joined("EXT", null)];
    const column = [centry("BIG", { bigRed: true }), centry("GLD", { gold: true }), centry("PLN", {})];
    check(
      "EXECUTED: both boards apply it on top of their own tab with no board edit — a Big Red pick leaves BIG alone on the DEX and every Terminal column, lights each one's Filter dot, and the switch suspends it",
      tickers(filterDexRows(dexBoard, st)) === "BIG" &&
        (["new", "mid", "graduated"] as TerminalBucket[]).every((b) => tickers(filterTerminalColumn(column, st, b)) === "BIG") &&
        filterButtonStatus(st, "dex", "migrated").count === 2 &&
        filterButtonStatus(st, "terminal", "newPairs").count === 1 &&
        filterDexRows(dexBoard, { ...st, enabled: false }) === dexBoard &&
        filterTerminalColumn(column, { ...st, enabled: false }, "new") === column
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
section("§K  Pre-Launch: additive state, the live countdown, the Communities wiring (doc §6.3, §6.4)");
{
  {
    const oldConfig = {
      scope: "solana",
      sets: {
        newPairs: emptySet(),
        finalStretch: emptySet(),
        migrated: withRange(emptySet(), "metrics.mcap", { min: "3K" }),
      },
    };
    const n = normalizeConfig(oldConfig);
    const st = normalizeState({ v: 1, enabled: true, active: 0, slots: [oldConfig], display: {} });
    const imported = parseImport(JSON.stringify({ kind: "sigma-filters", v: 1, config: oldConfig }));
    const oldShare = Buffer.from(
      JSON.stringify({ kind: "sigma-filters", v: 1, config: { sets: { migrated: { keywords: { include: ["doge"] } } } } })
    ).toString("base64url");
    const shared = readShareHash(`#${SHARE_HASH_KEY}=${oldShare}`);
    const empty = canon(emptyContracts());
    const emptyPre = canon(emptySet());
    check(
      "EXECUTED (doc §6.4): a payload from before Stage 1b — stored, imported or shared — normalizes ADDITIVELY under v: 1: contracts all / empty, sets.preLaunch empty, everything it carried kept; the $3K floor stays Migrated-only",
      canon(n.contracts) === empty &&
        n.contracts.pick === "all" &&
        canon(n.sets.preLaunch) === emptyPre &&
        n.sets.migrated.metrics.mcap.min === "3K" &&
        n.scope === "solana" &&
        st !== null &&
        st.slots.every((sl) => canon(sl.contracts) === empty && canon(sl.sets.preLaunch) === emptyPre) &&
        st.slots[0].sets.migrated.metrics.mcap.min === "3K" &&
        imported.ok &&
        canon(imported.config.contracts) === empty &&
        canon(imported.config.sets.preLaunch) === emptyPre &&
        shared !== null &&
        shared.ok &&
        shared.config.sets.migrated.keywords.include.join() === "doge" &&
        canon(shared.config.contracts) === empty &&
        canon(baselineConfig().contracts) === empty &&
        countActive(baselineConfig().sets.preLaunch) === 0
    );
    const roundTrip = emptyConfig();
    roundTrip.contracts.pick = ["goldStandard"];
    roundTrip.contracts.gold.holders.min = "0.2";
    roundTrip.sets.preLaunch = withToggle(withRange(emptySet(), "prelaunch.countdown", { max: "6" }), "prelaunch.whitelistOnly", true);
    const back = parseImport(exportFile(roundTrip));
    const viaShare = readShareHash(new URL(shareUrl(roundTrip, "https://sigma.test/communities?tab=prelaunch")).hash);
    const bothPicked = emptyConfig();
    bothPicked.contracts.pick = ["bigRed", "goldStandard"];
    const bothBack = parseImport(exportFile(bothPicked));
    const bothShared = readShareHash(new URL(shareUrl(bothPicked, "https://sigma.test/launchpad")).hash);
    check(
      "EXECUTED: export, import and share round-trip the new parts exactly — the contracts pick and controls, the Pre-Launch set — and a stored pick naming every selectable contract stays that pick, never \"all\"",
      back.ok &&
        sameConfig(back.config, roundTrip) &&
        viaShare !== null &&
        viaShare.ok &&
        sameConfig(viaShare.config, roundTrip) &&
        JSON.stringify(normalizeConfig({ contracts: { pick: ["bigRed", "goldStandard"] } }).contracts.pick) === '["bigRed","goldStandard"]' &&
        bothBack.ok &&
        JSON.stringify(bothBack.config.contracts.pick) === '["bigRed","goldStandard"]' &&
        bothShared !== null &&
        bothShared.ok &&
        JSON.stringify(bothShared.config.contracts.pick) === '["bigRed","goldStandard"]' &&
        JSON.stringify(normalizeConfig({ contracts: { pick: ["goldStandard"] } }).contracts.pick) === '["goldStandard"]'
    );
  }
  {
    const inH = (h: number) => new Date(NOW + h * 3_600_000).toISOString();
    const g = fromGrindProject(grind(), NOW);
    check(
      "EXECUTED: the Pre-launch adapter reads the LIVE countdown — closesAt − now (2h here, not hoursLeft's 10h), else hoursLeft, never below 0, unknown when neither is known; it moves with the clock passed in; Countdown defaults to hours",
      g.values["prelaunch.countdown"] === 7_200 &&
        fromGrindProject(grind(), NOW + 3_600_000).values["prelaunch.countdown"] === 3_600 &&
        fromGrindProject(grind({ closesAt: undefined }), NOW).values["prelaunch.countdown"] === 36_000 &&
        fromGrindProject(grind({ closesAt: "not a date" }), NOW).values["prelaunch.countdown"] === 36_000 &&
        fromGrindProject(grind(), NOW + 3 * 3_600_000).values["prelaunch.countdown"] === 0 &&
        fromGrindProject(grind({ closesAt: undefined, hoursLeft: Number.NaN }), NOW).values["prelaunch.countdown"] === null &&
        countdownSeconds({ closesAt: inH(1), hoursLeft: 5 }, NOW) === 3_600 &&
        COUNTDOWN_DEFAULT_UNIT === "h" &&
        emptySet().prelaunch.countdown.minUnit === "h" &&
        emptySet().prelaunch.countdown.maxUnit === "h"
    );
    check(
      "EXECUTED: the rest of the row is real or unknown — a Sigma launch on the card's chain (Solana when absent), no contract, ticker / name / #hashtag searchable, the creator's handle only when they are a real Sigma user, the campaign figures and flags read straight off the project",
      g.isSigma &&
        g.protocol === "sigma" &&
        g.chain === "solana" &&
        g.contract === null &&
        g.haystack === "dogc dog coin #dogfarm" &&
        g.creatorHandle === "alice" &&
        fromGrindProject(grind({ card: { chain: "robinhood" } }), NOW).chain === "robinhood" &&
        fromGrindProject(grind({ card: { creator: { handle: "Wa11…1111", avatarUrl: null, isReal: false } } }), NOW).creatorHandle === null &&
        fromGrindProject(grind({ card: { marketCapUsd: null } }), NOW).values["metrics.mcap"] === null &&
        g.values["metrics.mcap"] === 40_000 &&
        g.values["audit.holders"] === 250 &&
        g.values["audit.age"] === 2 * 86_400 &&
        g.values["prelaunch.allocation"] === 5 &&
        g.values["prelaunch.walletsRequired"] === 25 &&
        g.values["prelaunch.walletsQualified"] === 30 &&
        g.values["prelaunch.farming"] === 80 &&
        g.values["prelaunch.points"] === 1_234 &&
        g.values["metrics.volume24h"] === null &&
        g.flags.open === true &&
        g.flags.whitelist === false &&
        g.flags.thresholdMet === true &&
        (["dexPaid", "twitter", "website", "telegram", "tiktok", "live", "xProfile", "devSold"] as const).every((k) => g.flags[k] === null)
    );
    const projects = [
      grind({ id: "A", ticker: "AAA", name: "Alpha", hashtag: "alphafarm", closesAt: inH(2), mode: "OPEN", thresholdMet: true }),
      grind({ id: "B", ticker: "BBB", name: "Beta", hashtag: "betafarm", closesAt: inH(30), mode: "WHITELIST", thresholdMet: false, card: { marketCapUsd: null } }),
      grind({ id: "C", ticker: "CCC", name: "Gamma", hashtag: "gammafarm", closesAt: undefined, hoursLeft: 5, mode: "OPEN", thresholdMet: false }),
    ];
    const pre = (s: FilterSet) => withSet(baselineState(), "preLaunch", s);
    const minH = pre(withRange(emptySet(), "prelaunch.countdown", { min: "1" }));
    check(
      "EXECUTED: the list filters through its own set — Countdown re-evaluated as the clock runs (a 1h minimum drops Alpha once it has 30 minutes left), keywords hit the #hashtag, an unpriced cap fails a cap bound, the baseline's Migrated $3K never touches it, and the switch off hands the list back untouched",
      ids(filterCommunitiesPreLaunch(projects, minH, NOW)) === "ABC" &&
        ids(filterCommunitiesPreLaunch(projects, minH, NOW + 90 * 60_000)) === "BC" &&
        ids(filterCommunitiesPreLaunch(projects, pre(withRange(emptySet(), "prelaunch.countdown", { max: "3" })), NOW)) === "A" &&
        ids(filterCommunitiesPreLaunch(projects, pre({ ...emptySet(), keywords: { include: ["#betafarm"], exclude: [] } }), NOW)) === "B" &&
        ids(filterCommunitiesPreLaunch(projects, pre(withRange(emptySet(), "metrics.mcap", { min: "1" })), NOW)) === "AC" &&
        filterCommunitiesPreLaunch(projects, baselineState(), NOW) === projects &&
        filterCommunitiesPreLaunch(projects, { ...minH, enabled: false }, NOW + 90 * 60_000) === projects &&
        filterButtonStatus(baselineState(), "communities", "preLaunch").count === 0
    );
    {
      // The card FLOORS its age to whole days (discovery.ts), so "0 days" is
      // any age under 24h: the row is the bucket [N, N+1) days, never the
      // instant N × 24h.
      const aged = [grind({ id: "T", card: { ageDays: 0 } }), grind({ id: "W", card: { ageDays: 2 } }), grind({ id: "U", card: { ageDays: Number.NaN } })];
      const age = (r: Partial<AgeRange>) => ids(filterCommunitiesPreLaunch(aged, pre(withRange(emptySet(), "audit.age", r)), NOW));
      const term = fromTerminalEntry(entry("AGE", { cap: 5_000 }), NOW);
      check(
        "EXECUTED: the Pre-launch list's Age is the whole-day BUCKET the card floors to — a row created today (ageDays 0) passes Age min 10m and fails min 24h; day 2 passes min 2.5d and max 2d, fails min 3d and max 1d; an unknown age still fails; other boards' ages stay exact",
        fromGrindProject(aged[0], NOW).spans?.["audit.age"] === 86_400 &&
          fromGrindProject(aged[2], NOW).spans === undefined &&
          age({ min: "10", minUnit: "m" }) === "TW" &&
          age({ min: "24", minUnit: "h" }) === "W" &&
          age({ max: "10", maxUnit: "m" }) === "T" &&
          age({ min: "2.5", minUnit: "d" }) === "W" &&
          age({ min: "3", minUnit: "d" }) === "" &&
          age({ max: "2", maxUnit: "d" }) === "TW" &&
          age({ max: "1", maxUnit: "d" }) === "T" &&
          term.spans === undefined &&
          fromDexRow(joined("AGE", null)).spans === undefined
      );
    }
    const openThenWl = withToggle(withToggle(emptySet(), "prelaunch.openOnly", true), "prelaunch.whitelistOnly", true);
    const wlThenOpen = withToggle(withToggle(emptySet(), "prelaunch.whitelistOnly", true), "prelaunch.openOnly", true);
    const withMet = withToggle(withToggle(emptySet(), "prelaunch.thresholdMet", true), "prelaunch.openOnly", true);
    check(
      "EXECUTED: Open only ↔ Whitelist only are mutually exclusive (turning one on turns the other off) and leave Threshold met alone; each keeps exactly the rows of its mode, Threshold met the chain-latched ones",
      !getToggle(openThenWl, "prelaunch.openOnly") &&
        getToggle(openThenWl, "prelaunch.whitelistOnly") &&
        getToggle(wlThenOpen, "prelaunch.openOnly") &&
        !getToggle(wlThenOpen, "prelaunch.whitelistOnly") &&
        getToggle(withMet, "prelaunch.thresholdMet") &&
        getToggle(withMet, "prelaunch.openOnly") &&
        ids(filterCommunitiesPreLaunch(projects, pre(withToggle(emptySet(), "prelaunch.openOnly", true)), NOW)) === "AC" &&
        ids(filterCommunitiesPreLaunch(projects, pre(openThenWl), NOW)) === "B" &&
        ids(filterCommunitiesPreLaunch(projects, pre(withToggle(emptySet(), "prelaunch.thresholdMet", true)), NOW)) === "A"
    );
  }
  check(
    "the Communities Pre-launch tab mounts the SAME [Filter][switch] pair (surface \"communities\", its own Pre-Launch tab) and narrows its rows through the core helper — the grid and the rail render the filtered rows, the clock ticks only while a Countdown bound is live",
    /import \{ SigmaFiltersButton \} from "@\/components\/filters\/SigmaFiltersButton";/.test(prelaunchTab) &&
      /import \{ COMMUNITIES_TAB \} from "@\/lib\/filters\/fields";/.test(prelaunchTab) &&
      /import \{ filterCommunitiesPreLaunch \} from "@\/lib\/filters\/predicate";/.test(prelaunchTab) &&
      /import \{[^}]*\buseSigmaFilters\b[^}]*\} from "@\/lib\/filters\/sigmaFilters";/.test(prelaunchTab) &&
      (prelaunchTab.match(/<SigmaFiltersButton\b/g) ?? []).length === 1 &&
      /<SigmaFiltersButton surface="communities" tab=\{COMMUNITIES_TAB\} size="nav" \/>/.test(prelaunchTab) &&
      /const sf = useSigmaFilters\(\);/.test(prelaunchTab) &&
      /const shown = useMemo\(\(\) => filterCommunitiesPreLaunch\(projects, sf, now\), \[projects, sf, now\]\);/.test(prelaunchTab) &&
      /\{shown\.map\(\(p\) => renderCard\(p\)\)\}/.test(prelaunchTab) &&
      !/\{projects\.map\(\(p\) => renderCard\(p\)\)\}/.test(prelaunchTab) &&
      /<TopPreLaunchesPanel projects=\{shown\}/.test(prelaunchTab) &&
      /activeConstraints\(activeSet\(sf, COMMUNITIES_TAB\)\)\.includes\("prelaunch\.countdown"\)/.test(prelaunchTab) &&
      /window\.setInterval\(\(\) => setNow\(Date\.now\(\)\), COUNTDOWN_TICK_MS\)/.test(prelaunchTab) &&
      /return \(\) => window\.clearInterval\(id\);/.test(prelaunchTab) &&
      /export function filterCommunitiesPreLaunch\(/.test(predicate) &&
      /filterForSurface\(projects, \(p\) => fromGrindProject\(p, now\), state, "communities", \(\) => COMMUNITIES_TAB\)/.test(predicate) &&
      /const resolvedTab: TabKey = tab \?\? DEFAULT_TAB_FOR_SURFACE\[surface\];/.test(button)
  );
  check(
    "the pair lives on the Pre-launch PAGE tab only: CommunitiesView hands PreLaunchTab every project (hearts stay registered) under tab === \"prelaunch\" and mounts no Filter button of its own",
    /tab === "prelaunch" \? \([\s\S]{0,400}?<PreLaunchTab\s+projects=\{preLaunchProjects\}/.test(communitiesView) &&
      /import \{ PreLaunchTab, GrindPeek \} from "@\/components\/grind\/PreLaunchTab";/.test(communitiesView) &&
      !/SigmaFiltersButton|filterCommunitiesPreLaunch|useSigmaFilters/.test(communitiesView)
  );
}

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
