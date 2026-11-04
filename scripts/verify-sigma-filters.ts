// verify-sigma-filters — Sigma Filters Stage 1 (founder build order
// 2026-11-04; docs/sigma-filters-design-2026-11-04.md §3.12 "New gate").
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
//   §E  the registry: mock-only fields are "none" on both boards; the socials
//       the Terminal only invents are "none" there; per-tab coverage follows
//       the tab's readers (Migrated = DEX + Graduated, New Pairs / Final
//       Stretch = Terminal only), and the predicate obeys the same table
//   §F  the baseline and the fold-ins: the $3K floor is in the Migrated set
//       only (so it floors the Terminal's Graduated column too), "Sigma
//       launches only" became the Sigma chip with one-click Sigma only
//   §G  the control pair: role="switch" + aria-checked beside Filter, bound
//       to the one master flag, mounted on both boards
//   §H  the modal: role="dialog" + aria-modal, the header and tabs, ONE
//       green right-aligned Apply pill, "Only Live" (never "Only Pump
//       Live"), USDT (never USD1), "No data yet" on a field with no source
//   §I  chain scopes use "hyperevm" (never the chain's name as a slug), and
//       share uses the URL fragment — no filter contents in a query string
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
import { byTrending, rowsForTab, type DexRow } from "../src/components/launchpad/dexScreenerData";
import type { TerminalBucket, TerminalEntry } from "../src/components/launchpad/terminalData";
import {
  CHAIN_SCOPES,
  CHAIN_SCOPE_LABEL,
  DEX_BOARD_TAB,
  FIELD_BY_KEY,
  FIELD_REGISTRY,
  NO_DATA_LABEL,
  NOT_ON_TAB_LABEL,
  PROTOCOLS,
  QUOTES,
  RANGE_FIELDS,
  TAB_READERS,
  TERMINAL_BUCKET_TAB,
  coverageOnTab,
  isChainScope,
  protocolCoverageOnTab,
  quoteCoverageOnTab,
  type FieldKey,
  type SurfaceCoverage,
} from "../src/lib/filters/fields";
import {
  SHARE_HASH_KEY,
  TAB_KEYS,
  baselineConfig,
  baselineState,
  carryOver,
  countActive,
  emptyConfig,
  emptySet,
  normalizeConfig,
  parseSigmaHandleInput,
  readShareHash,
  sameConfig,
  shareUrl,
  withRange,
  type FilterSet,
  type SigmaFiltersState,
  type Surface,
} from "../src/lib/filters/model";
import {
  compileSet,
  dexRowQuote,
  filterButtonStatus,
  filterDexRows,
  filterTerminalColumn,
  fromDexRow,
  fromTerminalEntry,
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

const store = read(STORE);
const model = read(MODEL);
const fields = read(FIELDS);
const predicate = read(PREDICATE);
const ds = read(DS);
const dsd = read(DSD);
const tb = read(TB);
const button = read(BUTTON);
const modal = read(MODAL);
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

function withSet(state: SigmaFiltersState, tab: "newPairs" | "finalStretch" | "migrated", set: FilterSet): SigmaFiltersState {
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
  const none = (s: SurfaceCoverage) => s.dex === "none" && s.terminal === "none";
  const MOCK_ONLY: FieldKey[] = ["audit.recentVisitors", "audit.top10Pct", "audit.snipersPct", "audit.insidersPct", "audit.bundlePct"];
  check(
    "every mock-only field (Recent Visitors, Top 10, Snipers, Insiders, Bundle — the route hardcodes them) is \"none\" on BOTH boards",
    MOCK_ONLY.every((k) => none(FIELD_BY_KEY[k].surfaces)),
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
    "the readers: Migrated = the DEX board + the Terminal's Graduated column; New Pairs and Final Stretch = the Terminal only; the DEX follows Migrated",
    [...TAB_READERS.migrated].sort().join(",") === "dex,terminal" &&
      TAB_READERS.newPairs.join(",") === "terminal" &&
      TAB_READERS.finalStretch.join(",") === "terminal" &&
      DEX_BOARD_TAB === "migrated"
  );
  {
    const bad: string[] = [];
    const judge = (name: string, surfaces: SurfaceCoverage, got: (tab: (typeof TAB_KEYS)[number]) => ReturnType<typeof coverageOnTab>) => {
      for (const tab of TAB_KEYS) {
        const c = got(tab);
        const anywhere = surfaces.dex !== "none" || surfaces.terminal !== "none";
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
      for (const surface of ["dex", "terminal"] as Surface[]) {
        const skipped = compileSet(withRange(emptySet(), f.key, { min: "1" }), surface) === null;
        if (skipped !== (f.surfaces[surface] === "none")) bad.push(`${f.key}@${surface}`);
      }
    }
    check(
      "EXECUTED: the predicate reads the same table — a bound on a field a board doesn't cover is skipped there, never evaluated against a fake",
      bad.length === 0,
      bad.join(", ")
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
    "the tabs: New Pairs · Final Stretch · Migrated, then Display; the sections: Protocols · Audit · $ Metrics · Socials",
    /const tabOrder: readonly ModalTab\[\] = \[\.\.\.TAB_KEYS, "display"\];/.test(modal) &&
      TAB_KEYS.join(",") === "newPairs,finalStretch,migrated" &&
      /migrated: "Migrated",/.test(model) && /newPairs: "New Pairs",/.test(model) && /finalStretch: "Final Stretch",/.test(model) &&
      /role="tablist"/.test(modal) &&
      /\{ key: "protocols", label: "Protocols" \},\s*\{ key: "audit", label: "Audit" \},\s*\{ key: "metrics", label: "\$ Metrics" \},\s*\{ key: "socials", label: "Socials" \},/.test(fields)
  );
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

// ─────────────────────────────────────────────────────────────────────────
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
