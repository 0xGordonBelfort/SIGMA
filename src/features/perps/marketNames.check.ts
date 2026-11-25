// Self-check for the perps market universe: search, order, names, market-cap
// matching, venue parsing and where each market is read from. Run:
//   npx tsx src/features/perps/marketNames.check.ts
// Pure: opens nothing, reads nothing, sends nothing.
import {
  BUILDER_NAMES,
  baseSymbol,
  describeCoin,
  normalizeQuery,
  searchMarkets,
  tickerOf,
  type Searchable,
} from "./marketNames";
import { capFor, parseVenue, venuesOf, type CapEntry } from "./hl/universe";
import {
  noteTestnetCoins,
  readsFromMainnet,
  resetTestnetCoinsForCheck,
  tradableOnTestnet,
} from "./hl/readNetwork";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const row = (coin: string, volume24h: number, marketCap: number | null, name: string | null = null): Searchable => ({
  coin,
  name: name ?? describeCoin(coin, null).name,
  volume24h,
  marketCap,
});
const ROWS: Searchable[] = [
  row("BTC", 2_000e6, 1_200e9, "Bitcoin"),
  row("ETH", 1_500e6, 400e9, "Ethereum"),
  row("SOL", 400e6, 80e9, "Solana"),
  row("SOLV", 1e6, 0.1e9, "Solv Protocol"),
  row("kPEPE", 50e6, 3e9, "Pepe"),
  row("xyz:NVDA", 573e6, null),
  row("io:NVDA", 27e6, null),
  row("xyz:TSLA", 40e6, null),
  row("xyz:GOOGL", 88e6, null),
  row("xyz:META", 25e6, null),
  row("xyz:AAPL", 35e6, null),
  row("xyz:MU", 136e6, null),
  row("xyz:SPCX", 112e6, null),
  row("xyz:CL", 92e6, null),
  row("para:ANSEM", 4e6, null),
];
const coins = (q: string, by: "volume" | "marketCap" = "volume") => searchMarkets(ROWS, q, by).map((m) => m.coin);

// The founder's examples.
check("'Nvidia' surfaces NVDA first (the larger venue first)", coins("Nvidia").slice(0, 2).join() === "xyz:NVDA,io:NVDA", coins("Nvidia"));
check("'nvidia' is not case-sensitive", coins("nvidia")[0] === "xyz:NVDA", coins("nvidia"));
check("'NVDA-PERP' finds NVDA", coins("NVDA-PERP")[0] === "xyz:NVDA", coins("NVDA-PERP"));
check("'nvda' finds NVDA", coins("nvda")[0] === "xyz:NVDA", coins("nvda"));
for (const [q, want] of [
  ["Tesla", "xyz:TSLA"],
  ["TSLA", "xyz:TSLA"],
  ["Apple", "xyz:AAPL"],
  ["Google", "xyz:GOOGL"],
  ["Alphabet", "xyz:GOOGL"],
  ["Facebook", "xyz:META"],
  ["Micron", "xyz:MU"],
  ["SpaceX", "xyz:SPCX"],
  ["oil", "xyz:CL"],
  ["Bitcoin", "BTC"],
  ["pepe", "kPEPE"],
] as const) {
  check(`'${q}' finds ${want}`, coins(q)[0] === want, coins(q).slice(0, 3));
}
check("'SOL' puts SOL above SOLV (exact ticker first)", coins("SOL").slice(0, 2).join() === "SOL,SOLV", coins("SOL"));
check("a ticker with no name is still found by its ticker", coins("ANSEM")[0] === "para:ANSEM", coins("ANSEM"));
check("no match is an empty list", coins("zzzzqqq").length === 0, coins("zzzzqqq"));
check("an empty query lists every market", coins("").length === ROWS.length, coins("").length);

// Without the market-cap source (production with no key): names still come.
check("BTC is named without the cap source", describeCoin("BTC", null).name === "Bitcoin", describeCoin("BTC", null));
check("kPEPE is named without the cap source", describeCoin("kPEPE", null).name === "Pepe", describeCoin("kPEPE", null));
const noCg = [row("BTC", 2_000e6, null), row("para:BTCD", 1e5, null), row("SOL", 400e6, null)];
check("'Bitcoin' opens BTC, not the dominance index", searchMarkets(noCg, "Bitcoin", "volume")[0].coin === "BTC", searchMarkets(noCg, "Bitcoin", "volume").map((m) => m.coin));
check("'Solana' finds SOL", searchMarkets(noCg, "Solana", "volume")[0].coin === "SOL", null);

// Order.
check("by volume: BTC, ETH, NVDA…", coins("").slice(0, 3).join() === "BTC,ETH,xyz:NVDA", coins("").slice(0, 3));
const byCap = coins("", "marketCap");
check("by market cap: BTC, ETH, SOL, kPEPE, SOLV first", byCap.slice(0, 5).join() === "BTC,ETH,SOL,kPEPE,SOLV", byCap.slice(0, 5));
check("by market cap: no cap sorts after every cap, then by volume", byCap[5] === "xyz:NVDA" && byCap.at(-1) === "para:ANSEM", byCap.slice(5));

// Queries and names.
check("normalizeQuery drops -PERP and /USD", normalizeQuery(" btc-perp ") === "BTC" && normalizeQuery("eth/usdc") === "ETH", [normalizeQuery(" btc-perp "), normalizeQuery("eth/usdc")]);
check("tickerOf strips the venue", tickerOf("xyz:NVDA") === "NVDA" && tickerOf("BTC") === "BTC", tickerOf("xyz:NVDA"));
check("baseSymbol reads the k unit", baseSymbol("kPEPE").unit === 1000 && baseSymbol("kPEPE").symbol === "PEPE", baseSymbol("kPEPE"));
check("baseSymbol leaves an ordinary ticker", baseSymbol("KAITO").unit === 1, baseSymbol("KAITO"));
check("the founder's stocks are named", ["NVDA", "TSLA", "AAPL", "GOOGL", "META", "MU", "SPCX"].every((t) => BUILDER_NAMES[t]?.[1] === "stock"), null);
check("a main-venue coin is crypto", describeCoin("BTC", "Bitcoin").kind === "crypto", describeCoin("BTC", "Bitcoin"));
check("an unknown builder ticker is 'other', unnamed", describeCoin("xyz:QQQZ", null).kind === "other" && describeCoin("xyz:QQQZ", null).name === null, describeCoin("xyz:QQQZ", null));

// Market caps: only a price match counts.
const caps = new Map<string, CapEntry>([
  ["BTC", { cap: 1.2e12, name: "Bitcoin", price: 60_000 }],
  ["PEPE", { cap: 3e9, name: "Pepe", price: 0.000007 }],
  ["TST", { cap: 5e9, name: "Some Other Coin", price: 12 }],
]);
check("capFor matches a coin at its price", capFor("BTC", 60_500, caps)?.cap === 1.2e12, capFor("BTC", 60_500, caps));
check("capFor applies the k unit", capFor("kPEPE", 0.0071, caps)?.name === "Pepe", capFor("kPEPE", 0.0071, caps));
check("capFor refuses a shared symbol at another price", capFor("TST", 0.02, caps) === null, capFor("TST", 0.02, caps));
check("capFor: no entry, no cap", capFor("NOPE", 1, caps) === null, null);

// Venue parsing.
const parsed = parseVenue(
  "xyz",
  {
    universe: [
      { name: "xyz:NVDA", szDecimals: 3, maxLeverage: 10, marginTableId: 10 },
      { name: "xyz:VIX", szDecimals: 2, maxLeverage: 5, isDelisted: true },
      { name: "xyz:DEAD", szDecimals: 2, maxLeverage: 5 },
    ],
  },
  [
    { markPx: "180", prevDayPx: "175", dayNtlVlm: "573000000", openInterest: "1000" },
    { markPx: "20", prevDayPx: "20", dayNtlVlm: "0", openInterest: "0" },
    { markPx: "0", prevDayPx: "0", dayNtlVlm: "0", openInterest: "0" },
  ],
  caps
);
check("parseVenue keeps a listed market, drops delisted and zero-mark ones", parsed.length === 1 && parsed[0].coin === "xyz:NVDA", parsed.map((m) => m.coin));
check("parseVenue: name, kind, venue, OI in USD, no crypto cap", parsed[0].name === "Nvidia" && parsed[0].kind === "stock" && parsed[0].dex === "xyz" && parsed[0].openInterest === 180_000 && parsed[0].marketCap === null, parsed[0]);
check("parseVenue: 24h change from prevDayPx", Math.abs((parsed[0].change24h ?? 0) - (5 / 175) * 100) < 1e-9, parsed[0].change24h);
const mainRows = parseVenue("", { universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] }, [{ markPx: "60100", prevDayPx: "59000", dayNtlVlm: "1", openInterest: "1" }], caps);
check("parseVenue: main venue takes the cap and its name", mainRows[0].marketCap === 1.2e12 && mainRows[0].name === "Bitcoin", mainRows[0]);
check("parseVenue survives a malformed reply", parseVenue("x", {} as never, null as never, caps).length === 0, null);
check("venuesOf: main first, names kept, junk dropped", venuesOf([null, { name: "xyz" }, { name: "flx" }, { name: "bad name!" }, 3]).join() === ",xyz,flx", venuesOf([null, { name: "xyz" }, { name: "flx" }]));
check("venuesOf: a broken reply is the main venue only", venuesOf({}).join() === "", venuesOf({}));

// Where each market is read from, and what can be traded.
resetTestnetCoinsForCheck();
check("before the test network's list: a main coin reads the test network", readsFromMainnet("BTC") === false, null);
check("before the test network's list: nothing is tradable", tradableOnTestnet("BTC") === false, null);
check("a builder-venue coin always reads mainnet", readsFromMainnet("xyz:NVDA") === true, null);
noteTestnetCoins(["BTC", "ETH", "SOL"]);
check("a coin the test network lists reads the test network and trades", readsFromMainnet("BTC") === false && tradableOnTestnet("BTC"), null);
check("a coin only mainnet lists reads mainnet and does not trade", readsFromMainnet("ANSEM") === true && !tradableOnTestnet("ANSEM"), null);
check("a builder-venue coin never trades", !tradableOnTestnet("xyz:NVDA"), null);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
