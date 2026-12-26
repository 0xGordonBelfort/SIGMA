// Self-check for the phone homepage's filter and sort rules (homeFilters.ts).
// Run:
//   npx tsx src/components/feed/home/homeFilters.check.ts
// Pure: fetches nothing, stores nothing. It builds rows by hand and runs them
// through the same functions the list uses.
import { CHAIN_SCOPES } from "@/lib/filters/fields";
import { baselineConfig, baselineState, type SigmaFiltersState } from "@/lib/filters/model";
import type { BoardToken } from "../creators/useWorkspaceTokens";
import {
  AGE_PRESETS,
  DEFAULT_SORT,
  LAUNCHPADS,
  LAUNCHPAD_LOGO,
  NETWORKS,
  NOT_A_LAUNCHPAD,
  ageLabel,
  fromBoardToken,
  homeList,
  isBaseline,
  launchpadLabel,
  rangeLabel,
  resetDraft,
  type HomeSort,
} from "./homeFilters";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const NOW = Date.parse("2026-12-22T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

function row(symbol: string, over: Partial<BoardToken>): BoardToken {
  return {
    key: `${over.chain ?? "solana"}:${symbol}`,
    chain: "solana",
    chainLabel: "Solana",
    tokenAddress: `addr-${symbol}`,
    symbol,
    name: symbol,
    imageUrl: null,
    dexUrl: null,
    priceUsd: 1,
    marketCapUsd: 1_000_000,
    volume24hUsd: 100_000,
    liquidityUsd: 50_000,
    change24hPct: 1,
    pairCreatedAt: hoursAgo(100),
    sample: false,
    dexId: "raydium",
    quoteSymbol: "SOL",
    quoteAddress: null,
    txns24h: 100,
    volume5mUsd: 100,
    volume1hUsd: 1_000,
    volume6hUsd: 10_000,
    change5mPct: 0.1,
    change1hPct: 0.5,
    change6hPct: 0.8,
    ...over,
  };
}

const ROWS: BoardToken[] = [
  row("BIG", { marketCapUsd: 9_000_000, volume24hUsd: 500_000, change24hPct: 4, change1hPct: -2, volume1hUsd: 9_000 }),
  row("MID", { marketCapUsd: 2_000_000, volume24hUsd: 900_000, change24hPct: -3, change1hPct: 6, volume1hUsd: 2_000 }),
  row("DUST", { marketCapUsd: 1_200, volume24hUsd: 999_999, change24hPct: 50 }),
  row("NOCAP", { marketCapUsd: null, volume24hUsd: 800_000, change24hPct: 9 }),
  row("BASE", { chain: "base", marketCapUsd: 5_000_000, volume24hUsd: 700_000, change24hPct: 2, liquidityUsd: null }),
  row("PUMP", { dexId: "pumpswap", marketCapUsd: 4_000_000, volume24hUsd: 300_000, change24hPct: 7, pairCreatedAt: hoursAgo(3) }),
  row("NOVOL", { marketCapUsd: 3_000_000, volume24hUsd: null, change24hPct: 1 }),
];
const symbols = (list: BoardToken[]) => list.map((t) => t.symbol).join(",");
const base = baselineState();
const sort = (over: Partial<HomeSort> = {}): HomeSort => ({ ...DEFAULT_SORT, ...over });
function state(edit: (s: SigmaFiltersState) => void): SigmaFiltersState {
  const s = baselineState();
  edit(s);
  return s;
}

// ── the baseline every preset starts with ──
{
  const list = homeList(ROWS, "trending", base, sort(), NOW);
  check("Trending ranks by 24h volume, highest first", symbols(list) === "MID,BASE,BIG,PUMP", symbols(list));
  check("the $3K floor hides a token under it", !list.some((t) => t.symbol === "DUST"), symbols(list));
  check("an unknown market cap fails the floor, it is not read as 0", !list.some((t) => t.symbol === "NOCAP"), symbols(list));
  check("a row with no volume is left out of a volume order", !list.some((t) => t.symbol === "NOVOL"), symbols(list));
}
{
  const off = state((s) => {
    s.enabled = false;
  });
  const list = homeList(ROWS, "trending", off, sort(), NOW);
  check("the master switch off suspends the filters", symbols(list) === "DUST,MID,NOCAP,BASE,BIG,PUMP", symbols(list));
}

// ── the sheet's rows ──
{
  const pump = state((s) => {
    s.slots[0].sets.migrated.protocols = ["pump"];
  });
  check("Launchpad: Pump keeps only Pump's venues", symbols(homeList(ROWS, "trending", pump, sort(), NOW)) === "PUMP", symbols(homeList(ROWS, "trending", pump, sort(), NOW)));
  const young = state((s) => {
    s.slots[0].sets.migrated.audit.age = AGE_PRESETS.find((p) => p.label === "< 24h")!.range;
  });
  check("Age: < 24h keeps only pairs made in the last day", symbols(homeList(ROWS, "trending", young, sort(), NOW)) === "PUMP", symbols(homeList(ROWS, "trending", young, sort(), NOW)));
  const liquid = state((s) => {
    s.slots[0].sets.migrated.metrics.liquidity.min = "10K";
  });
  check("Liquidity: an unknown pool depth fails a floor", !homeList(ROWS, "trending", liquid, sort(), NOW).some((t) => t.symbol === "BASE"), symbols(homeList(ROWS, "trending", liquid, sort(), NOW)));
  const capped = state((s) => {
    s.slots[0].sets.migrated.metrics.mcap = { min: "3M", max: "6M" };
  });
  check("Market cap: a min and a max are both held", symbols(homeList(ROWS, "trending", capped, sort(), NOW)) === "BASE,PUMP", symbols(homeList(ROWS, "trending", capped, sort(), NOW)));
}

// ── Network is this list's own, and is not the filters' scope ──
{
  const list = homeList(ROWS, "trending", base, sort({ network: "base" }), NOW);
  check("Network: Base shows Base tokens only", symbols(list) === "BASE", symbols(list));
  const scoped = state((s) => {
    s.slots[0].scope = "base";
    s.slots[0].sets.migrated.metrics.mcap.min = "100M";
  });
  const through = homeList(ROWS, "trending", scoped, sort(), NOW);
  check(
    "the filters' chain scope does NOT hide other chains: it stops filtering them",
    symbols(through) === "DUST,MID,NOCAP,BIG,PUMP",
    symbols(through)
  );
}

// ── Top Gainers, the window and the orders ──
{
  const day = homeList(ROWS, "gainers", base, sort(), NOW);
  check("Top Gainers is the rows that rose, biggest rise first", symbols(day) === "PUMP,BIG,BASE,NOVOL", symbols(day));
  const hour = homeList(ROWS, "gainers", base, sort({ window: "1h" }), NOW);
  check("over 1h it is the rows that rose over the hour", hour[0].symbol === "MID" && !hour.some((t) => t.symbol === "BIG"), symbols(hour));
  const byHourVolume = homeList(ROWS, "trending", base, sort({ window: "1h" }), NOW);
  check("Trending over 1h ranks by the hour's volume", byHourVolume[0].symbol === "BIG", symbols(byHourVolume));
  const byCap = homeList(ROWS, "trending", base, sort({ by: "mcap" }), NOW);
  check("Sort by Market cap", symbols(byCap) === "BIG,BASE,PUMP,NOVOL,MID", symbols(byCap));
  const newest = homeList(ROWS, "trending", base, sort({ by: "newest" }), NOW);
  check("Sort by Newest puts the youngest pair first", newest[0].symbol === "PUMP", symbols(newest));
  const byLiquidity = homeList(ROWS, "trending", base, sort({ by: "liquidity" }), NOW);
  check("Sort by Liquidity leaves out a row with no pool depth", !byLiquidity.some((t) => t.symbol === "BASE"), symbols(byLiquidity));
}

// ── the adapter ──
{
  const r = fromBoardToken(ROWS[5], NOW);
  check("a Pump venue reads as the Pump launchpad", r.protocol === "pump", r.protocol);
  check("a SOL pool on Solana is a native quote", r.quote === "native", r.quote);
  check("age is in seconds", r.values["audit.age"] === 3 * 3_600, r.values["audit.age"]);
  const bare = fromBoardToken(row("BARE", { dexId: undefined, quoteSymbol: undefined, liquidityUsd: null, pairCreatedAt: null }), NOW);
  check("what the feed does not say stays unknown", bare.values["metrics.liquidity"] === null && bare.values["audit.age"] === null && bare.quote === "other", [bare.values["metrics.liquidity"], bare.values["audit.age"], bare.quote]);
  const bnb = fromBoardToken(row("BNB", { chain: "bsc" }), NOW);
  check("the vendor's bsc is the app's bnb", bnb.chain === "bnb", bnb.chain);
}

// ── how the sheet reads values back, and Reset ──
check("a floor reads as $3K+", rangeLabel({ min: "3K", max: "" }) === "$3K+", rangeLabel({ min: "3K", max: "" }));
check("a ceiling reads as ≤ $1M", rangeLabel({ min: "", max: "1m" }) === "≤ $1M", rangeLabel({ min: "", max: "1m" }));
check("both read as a span", rangeLabel({ min: "3K", max: "1.5M" }) === "$3K – $1.5M", rangeLabel({ min: "3K", max: "1.5M" }));
check("no bound reads as All", rangeLabel({ min: "", max: "" }) === "All", rangeLabel({ min: "", max: "" }));
check("every age preset reads back as itself", AGE_PRESETS.every((p) => ageLabel(p.range) === p.label), AGE_PRESETS.map((p) => ageLabel(p.range)));
check("an age set elsewhere reads as its range", ageLabel({ min: "5", max: "2", minUnit: "m", maxUnit: "h" }) === "5m – 2h", ageLabel({ min: "5", max: "2", minUnit: "m", maxUnit: "h" }));
check("Launchpad: All, one by name, several by count", launchpadLabel("all") === "All" && launchpadLabel(["pump"]) === "Pump" && launchpadLabel(["pump", "moonshot"]) === "2 selected", [launchpadLabel("all"), launchpadLabel(["pump"]), launchpadLabel(["pump", "moonshot"])]);
check("the networks: Robinhood first, then Solana, and every one the desktop lists", NETWORKS.map((n) => n.key).join() === "all,robinhood,solana,bnb,hyperevm,base,ethereum" && NETWORKS.length === CHAIN_SCOPES.length, NETWORKS.map((n) => n.label));
check("every launchpad company on offer has its logo", LAUNCHPADS.every((l) => NOT_A_LAUNCHPAD.includes(l.key) !== (LAUNCHPAD_LOGO[l.key] !== undefined)), LAUNCHPADS.filter((l) => LAUNCHPAD_LOGO[l.key] === undefined).map((l) => l.key));
check("the launchpads on offer are the ones a market row can be told to be", LAUNCHPADS.map((l) => l.key).join() === "sigma,pump,moonshot,fourmeme,meteoradbc,otherDex,unknownVenue", LAUNCHPADS.map((l) => l.key));
{
  const edited = baselineConfig();
  edited.scope = "solana";
  edited.sets.migrated.keywords.include = ["dog"];
  edited.sets.migrated.metrics.mcap.min = "1M";
  edited.sets.newPairs.metrics.mcap.min = "5K";
  const reset = resetDraft(edited);
  check("a fresh preset is the baseline", isBaseline(baselineConfig()), true);
  check("an edited one is not", !isBaseline(edited), false);
  check("Reset clears the scope and the whole Migrated set, the hidden keyword too", isBaseline(reset) && reset.sets.migrated.keywords.include.length === 0, reset.sets.migrated.keywords);
  check("Reset leaves the other tabs' sets alone", reset.sets.newPairs.metrics.mcap.min === "5K", reset.sets.newPairs.metrics.mcap);
  check("Reset does not edit the draft it was given", edited.scope === "solana", edited.scope);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
