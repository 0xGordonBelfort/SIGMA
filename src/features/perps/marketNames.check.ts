// Self-check for the perps market universe: search, order, names, market-cap
// matching, venue parsing and where each market is read from. Run:
//   npx tsx src/features/perps/marketNames.check.ts
// Pure: opens nothing, reads nothing, sends nothing.
import {
  BUILDER_NAMES,
  MARKET_LIST_IDS,
  baseSymbol,
  defaultList,
  describeCoin,
  filterOfList,
  inFilter,
  isExactMatch,
  listOfKind,
  listView,
  normalizeQuery,
  searchMarkets,
  tickerOf,
  venueIconUrl,
  trendingOrder,
  watchlistRows,
  type MarketFilter,
  type MarketKind,
  type Searchable,
  type UniverseState,
} from "./marketNames";
import { capFor, categoriesOf, kindOfCategory, parseVenue, venuesOf, type CapEntry } from "./hl/universe";
import {
  dropPerpsSubmit,
  getPerpsSidebar,
  setPerpsQuery,
  submitPerpsQuery,
} from "../../components/nav/perpsSidebar";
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
  row("io:ZZQX", 5e6, null),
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
check("a ticker with no name is still found by its ticker", coins("ZZQX")[0] === "io:ZZQX" && describeCoin("io:ZZQX", null).name === null, coins("ZZQX"));
check("a builder-venue crypto token is found by its name", coins("Ansem")[0] === "para:ANSEM", coins("Ansem"));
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
// The venue's own icon: by the market's own name there.
check("a crypto market's icon is under its ticker", venueIconUrl("ETH") === "https://app.hyperliquid.xyz/coins/ETH.svg", venueIconUrl("ETH"));
check("a builder venue's market keeps its venue", venueIconUrl("xyz:NVDA") === "https://app.hyperliquid.xyz/coins/xyz:NVDA.svg", venueIconUrl("xyz:NVDA"));
check("a thousands market is under the coin it is thousands of", venueIconUrl("kPEPE") === "https://app.hyperliquid.xyz/coins/PEPE.svg", venueIconUrl("kPEPE"));
check("a name that is not a market's gets no address", venueIconUrl("../x") === null && venueIconUrl("a b") === null && venueIconUrl("") === null, venueIconUrl("../x"));
check("baseSymbol reads the k unit", baseSymbol("kPEPE").unit === 1000 && baseSymbol("kPEPE").symbol === "PEPE", baseSymbol("kPEPE"));
check("baseSymbol leaves an ordinary ticker", baseSymbol("KAITO").unit === 1, baseSymbol("KAITO"));
check("the founder's stocks are named and under Stocks", ["NVDA", "TSLA", "AAPL", "GOOGL", "META", "MU", "SPCX"].every((t) => BUILDER_NAMES[t] && inFilter(BUILDER_NAMES[t][1], "stocks")), null);
check("a main-venue coin is crypto", describeCoin("BTC", "Bitcoin").kind === "crypto", describeCoin("BTC", "Bitcoin"));
check("an unknown builder ticker is 'other', unnamed", describeCoin("xyz:QQQZ", null).kind === "other" && describeCoin("xyz:QQQZ", null).name === null, describeCoin("xyz:QQQZ", null));

// Market caps: only a price match counts.
const caps = new Map<string, CapEntry>([
  ["BTC", { cap: 1.2e12, name: "Bitcoin", price: 60_000, image: "https://img.example/btc.png" }],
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
// The logo is the cap row's own image, and only where that row is matched.
check("parseVenue: a matched coin takes the row's image as its logo", mainRows[0].logo === "https://img.example/btc.png", mainRows[0].logo);
check("parseVenue: a builder-venue market has no logo", parsed[0].logo === null, parsed[0].logo);
const noImage = parseVenue("", { universe: [{ name: "kPEPE", szDecimals: 0, maxLeverage: 10 }] }, [{ markPx: "0.0071", prevDayPx: "0.007", dayNtlVlm: "1", openInterest: "1" }], caps);
check("parseVenue: a matched row with no image gives no logo", noImage[0].marketCap === 3e9 && noImage[0].logo === null, noImage[0]);
const otherCoin = parseVenue("", { universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] }, [{ markPx: "12", prevDayPx: "12", dayNtlVlm: "1", openInterest: "1" }], caps);
check("parseVenue: a shared symbol at another price takes neither the cap nor the logo", otherCoin[0].marketCap === null && otherCoin[0].logo === null, otherCoin[0]);
check("parseVenue survives a malformed reply", parseVenue("x", {} as never, null as never, caps).length === 0, null);
check("venuesOf: main first, names kept, junk dropped", venuesOf([null, { name: "xyz" }, { name: "flx" }, { name: "bad name!" }, 3]).join() === ",xyz,flx", venuesOf([null, { name: "xyz" }, { name: "flx" }]));
check("venuesOf: a broken reply is the main venue only", venuesOf({}).join() === "", venuesOf({}));

// The venue's own categories (perpCategories) and the All / Crypto / Stocks
// filter. The spellings below are the venue's own, as read on 2026-11-28:
// "stocks" and "stock", "fx" and "FX", "rates" for Treasury yields.
const cats = categoriesOf([
  ["xyz:NVDA", "stocks"],
  ["para:AAOI", "stock"],
  ["xyz:SMH", "stocks"],
  ["io:ANTH", "preipo"],
  ["xyz:SP500", "indices"],
  ["para:10Y", "rates"],
  ["xyz:GOLD", "commodities"],
  ["km:EUR", "FX"],
  ["para:TOTAL2", "crypto"],
  ["xyz:NEWCO", "stocks"],
  ["xyz:ODD", "something new"],
  ["BTC", "commodities"],
  ["bad"],
  [1, "stocks"],
  null,
]);
check("categoriesOf keeps string pairs, lower-cased", cats.get("km:EUR") === "fx" && cats.get("para:AAOI") === "stock" && cats.size === 12, [...cats]);
check("categoriesOf: a broken reply is no categories", categoriesOf({ not: "a list" }).size === 0 && categoriesOf(null).size === 0, null);
const kinds: [string | undefined, MarketKind | null][] = [
  ["stocks", "stock"],
  ["stock", "stock"],
  ["STOCKS", "stock"],
  ["preipo", "preipo"],
  ["indices", "index"],
  ["rates", "index"],
  ["commodities", "commodity"],
  ["fx", "fx"],
  ["FX", "fx"],
  ["crypto", "crypto"],
  ["something new", null],
  [undefined, null],
];
for (const [c, want] of kinds) check(`kindOfCategory(${JSON.stringify(c)}) is ${want}`, kindOfCategory(c) === want, kindOfCategory(c));

const tick = { prevDayPx: "1", dayNtlVlm: "1", openInterest: "1" };
const venueRows = (dex: string, names: string[]) =>
  parseVenue(
    dex,
    { universe: names.map((name) => ({ name, szDecimals: 2, maxLeverage: 10 })) },
    names.map(() => ({ markPx: "10", ...tick })),
    new Map(),
    cats
  );
const kindOf = (rows: { coin: string; kind: MarketKind }[], coin: string) => rows.find((r) => r.coin === coin)?.kind;
const xyzRows = venueRows("xyz", ["xyz:NVDA", "xyz:NEWCO", "xyz:SMH", "xyz:SOXS", "xyz:ODD", "xyz:QQQZ", "xyz:GOLD", "xyz:SP500"]);
check("a newly listed stock the table has never heard of is a stock (the venue says so)", kindOf(xyzRows, "xyz:NEWCO") === "stock", kindOf(xyzRows, "xyz:NEWCO"));
check("a fund the venue lists as a stock is a stock", kindOf(xyzRows, "xyz:SMH") === "stock", kindOf(xyzRows, "xyz:SMH"));
check("an uncategorised market takes the table's kind (SOXS: a fund)", kindOf(xyzRows, "xyz:SOXS") === "stock", kindOf(xyzRows, "xyz:SOXS"));
check("a category the code does not know falls back to the table", kindOf(xyzRows, "xyz:ODD") === "other", kindOf(xyzRows, "xyz:ODD"));
check("neither the venue nor the table: other", kindOf(xyzRows, "xyz:QQQZ") === "other", kindOf(xyzRows, "xyz:QQQZ"));
check("commodities and indexes keep their kinds", kindOf(xyzRows, "xyz:GOLD") === "commodity" && kindOf(xyzRows, "xyz:SP500") === "index", null);
const paraRows = venueRows("para", ["para:TOTAL2", "para:10Y", "para:AAOI"]);
check("a builder-venue crypto index is crypto", kindOf(paraRows, "para:TOTAL2") === "crypto", kindOf(paraRows, "para:TOTAL2"));
check("Treasury yields are indexes", kindOf(paraRows, "para:10Y") === "index", kindOf(paraRows, "para:10Y"));
check("the venue's singular 'stock' is a stock", kindOf(paraRows, "para:AAOI") === "stock", kindOf(paraRows, "para:AAOI"));
const ioRows = venueRows("io", ["io:ANTH"]);
check("a pre-IPO company keeps its own kind", kindOf(ioRows, "io:ANTH") === "preipo", kindOf(ioRows, "io:ANTH"));
const mainVenue = venueRows("", ["BTC"]);
check("a main-venue market is crypto whatever a category says", kindOf(mainVenue, "BTC") === "crypto", kindOf(mainVenue, "BTC"));
check("without categories the table decides", parseVenue("xyz", { universe: [{ name: "xyz:NVDA", szDecimals: 2, maxLeverage: 10 }] }, [{ markPx: "10", ...tick }], new Map())[0].kind === "stock", null);

const ALL_KINDS: MarketKind[] = ["crypto", "stock", "preipo", "index", "commodity", "fx", "other"];
const under = (f: MarketFilter) => ALL_KINDS.filter((k) => inFilter(k, f)).join();
check("All lists every kind", under("all") === ALL_KINDS.join(), under("all"));
check("Crypto lists crypto only", under("crypto") === "crypto", under("crypto"));
check("Stocks lists stocks and pre-IPO companies only", under("stocks") === "stock,preipo", under("stocks"));
const filtered = (f: MarketFilter) =>
  [...xyzRows, ...paraRows, ...ioRows, ...mainVenue].filter((r) => inFilter(r.kind, f)).map((r) => r.coin).join();
check("Stocks: NVDA, the new listing, the funds, AAOI, Anthropic", filtered("stocks") === "xyz:NVDA,xyz:NEWCO,xyz:SMH,xyz:SOXS,para:AAOI,io:ANTH", filtered("stocks"));
check("Crypto: the builder-venue crypto index and BTC", filtered("crypto") === "para:TOTAL2,BTC", filtered("crypto"));
check("The table files every stock-like ticker under Stocks", ["NBIS", "SKHY", "CBRS", "QNT", "PURRDAT", "SMH", "TQQQ", "OAI", "OURA"].every((t) => inFilter(BUILDER_NAMES[t][1], "stocks")), null);
check("The table keeps indexes, commodities and currencies out of Stocks", ["SP500", "XYZ100", "10Y", "GOLD", "CL", "EUR", "BVIV"].every((t) => !inFilter(BUILDER_NAMES[t][1], "stocks")), null);
check("The table files the builder venues' crypto under Crypto", ["TOTAL2", "OTHERS", "BTCD", "ANSEM", "DRV", "TREAD"].every((t) => inFilter(BUILDER_NAMES[t][1], "crypto")), null);

check("io:PRL is named Pearl and filed under Crypto by the table", BUILDER_NAMES.PRL?.[0] === "Pearl" && inFilter(describeCoin("io:PRL", null).kind, "crypto"), describeCoin("io:PRL", null));

// Exact matches.
check("an exact ticker is an exact match", isExactMatch(row("HYPE", 1, null), "hype") && isExactMatch(row("xyz:NVDA", 1, null), "NVDA-PERP"), null);
check("the k unit's symbol is an exact match", isExactMatch(row("kPEPE", 1, null, "Pepe"), "PEPE"), null);
check("a venue-qualified name is an exact match", isExactMatch(row("xyz:NVDA", 1, null), "xyz:nvda"), null);
check("a name prefix or a ticker substring is not", !isExactMatch(row("xyz:PURRDAT", 1, null), "HYPE") && !isExactMatch(row("HMSTR", 1, null), "MSTR"), null);
check("an empty query matches nothing exactly", !isExactMatch(row("BTC", 1, null), " -perp "), null);

// What the list shows and what Enter opens (listView), including every case
// the 2026-11-28 pre-merge review found: a search typed while the universe is
// still loading or has failed, and an exact ticker the filter hides.
type LM = Searchable & { kind: MarketKind };
const lm = (coin: string, kind: MarketKind, volume24h: number, marketCap: number | null = null, name: string | null = null): LM => ({
  coin,
  kind,
  volume24h,
  marketCap,
  name: name ?? describeCoin(coin, null).name,
});
const UNIVERSE: LM[] = [
  lm("BTC", "crypto", 2_000e6, 1.2e12, "Bitcoin"),
  lm("HYPE", "crypto", 250e6, 20e9, "Hyperliquid"),
  lm("FARTCOIN", "crypto", 30e6, 0.5e9, "Fartcoin"),
  lm("HMSTR", "crypto", 1e6, 0.05e9, "Hamster Kombat"),
  lm("xyz:NVDA", "stock", 573e6),
  lm("io:NVDA", "stock", 27e6),
  lm("xyz:COIN", "stock", 20e6),
  lm("xyz:MSTR", "stock", 10e6),
  lm("xyz:PURRDAT", "stock", 5e6),
  lm("xyz:SPCX", "preipo", 112e6),
  lm("xyz:SP500", "index", 75e6),
  lm("xyz:GOLD", "commodity", 60e6),
];
// The test network's own list, the fallback while the universe is missing:
// all crypto, no names, no caps (PerpsTab).
const FALLBACK: LM[] = ["BTC", "HYPE", "FARTCOIN", "HMSTR"].map((c, i) => lm(c, "crypto", 1e6 * (4 - i)));
const lv = (markets: LM[], f: MarketFilter, q: string, u: UniverseState, chosen: "volume" | "marketCap" = "volume", hasCaps = true) =>
  listView(markets, f, q, chosen, hasCaps, u);
const bestOf = (v: { best: LM | null }) => v.best?.coin ?? null;

let v = lv(FALLBACK, "stocks", "COIN", "loading");
check("Stocks, loading, 'COIN': says loading, opens nothing yet, Enter waits", v.empty === "loading" && v.best === null && v.waitForList && v.hidden === 0, { empty: v.empty, best: bestOf(v), wait: v.waitForList });
v = lv(FALLBACK, "stocks", "COIN", "error");
check("Stocks, failed, 'COIN': says it could not load, does not open FARTCOIN", v.empty === "error" && v.best === null && !v.bestOutside && !v.waitForList, { empty: v.empty, best: bestOf(v) });
v = lv(FALLBACK, "stocks", "", "loading");
check("Stocks, loading, no query: says loading", v.empty === "loading" && v.best === null, v.empty);
v = lv(FALLBACK, "all", "NVDA", "loading");
check("All, loading, 'NVDA': says loading and Enter waits (no false 'No markets match')", v.empty === "loading" && v.waitForList && v.best === null, { empty: v.empty, wait: v.waitForList });
v = lv(FALLBACK, "all", "BTC", "loading");
check("All, loading, 'BTC': an exact match among the rows opens at once", bestOf(v) === "BTC" && !v.waitForList && !v.bestOutside, { best: bestOf(v), wait: v.waitForList });
v = lv(FALLBACK, "all", "NVDA", "error");
check("All, failed, 'NVDA': says it could not load all markets", v.empty === "error" && v.best === null, v.empty);
v = lv(UNIVERSE, "stocks", "COIN", "ready");
check("Stocks, ready, 'COIN': Coinbase", bestOf(v) === "xyz:COIN" && !v.bestOutside, bestOf(v));
v = lv(UNIVERSE, "stocks", "HYPE", "ready");
check("Stocks, ready, 'HYPE': the hidden exact ticker beats Hyperliquid Strategies; the list turns to All", bestOf(v) === "HYPE" && v.bestOutside && v.rows[0]?.coin === "xyz:PURRDAT" && v.hidden === 1, { best: bestOf(v), rows: v.rows.map((m) => m.coin), hidden: v.hidden });
v = lv(UNIVERSE, "crypto", "MSTR", "ready");
check("Crypto, ready, 'MSTR': Strategy, not Hamster Kombat", bestOf(v) === "xyz:MSTR" && v.bestOutside, bestOf(v));
v = lv(UNIVERSE, "crypto", "COIN", "ready");
check("Crypto, ready, 'COIN': Coinbase, not FARTCOIN", bestOf(v) === "xyz:COIN" && v.bestOutside && v.hidden === 1, { best: bestOf(v), hidden: v.hidden });
v = lv(UNIVERSE, "crypto", "NVDA", "ready");
check("Crypto, ready, 'NVDA': no crypto matches, 2 shown under All, Enter opens xyz:NVDA", v.empty === "noMatchInFilter" && v.hidden === 2 && bestOf(v) === "xyz:NVDA" && v.bestOutside, { empty: v.empty, hidden: v.hidden, best: bestOf(v) });
v = lv(UNIVERSE, "stocks", "NVDA", "ready");
check("Stocks, ready, 'NVDA': inside the filter, nothing hidden", bestOf(v) === "xyz:NVDA" && !v.bestOutside && v.hidden === 0 && v.rows.length === 2, { best: bestOf(v), hidden: v.hidden });
v = lv(UNIVERSE, "crypto", "Bitcoin", "ready");
check("Crypto, ready, 'Bitcoin': an in-filter match is kept when nothing hidden is exact", bestOf(v) === "BTC" && !v.bestOutside, bestOf(v));
v = lv(UNIVERSE, "all", "zzzzqq", "ready");
check("All, ready, no match: 'No markets match'", v.empty === "noMatch" && v.best === null, v.empty);
v = lv(UNIVERSE, "stocks", "SpaceX", "ready");
check("Stocks, ready, 'SpaceX': the pre-IPO company is under Stocks", bestOf(v) === "xyz:SPCX" && !v.bestOutside, bestOf(v));
v = lv(UNIVERSE, "stocks", " -perp ", "ready");
check("a query that is only '-PERP' is no query: Enter opens nothing", !v.hasQuery && v.best === null && v.rows.length === 6, { hasQuery: v.hasQuery, rows: v.rows.length });
v = lv(UNIVERSE, "stocks", "", "ready", "marketCap");
check("Stocks: no cap order offered (no stock has a cap); rows by volume", !v.capOrder && v.by === "volume" && v.rows[0]?.coin === "xyz:NVDA", { capOrder: v.capOrder, by: v.by, first: v.rows[0]?.coin });
v = lv(UNIVERSE, "crypto", "", "ready", "marketCap");
check("Crypto: the cap order is offered and used", v.capOrder && v.by === "marketCap" && v.rows.map((m) => m.coin).join() === "BTC,HYPE,FARTCOIN,HMSTR", v.rows.map((m) => m.coin));
v = lv(UNIVERSE, "all", "", "ready", "marketCap", false);
check("without caps anywhere: no cap order", !v.capOrder && v.by === "volume", { capOrder: v.capOrder, by: v.by });
v = lv(UNIVERSE.filter((m) => m.kind === "crypto"), "stocks", "", "ready");
check("Stocks with no stock listed at all: 'No stock markets are listed'", v.empty === "noneListed", v.empty);
v = lv(UNIVERSE, "all", "NVDA", "ready");
check("All never counts hidden matches", v.hidden === 0 && bestOf(v) === "xyz:NVDA" && !v.bestOutside, { hidden: v.hidden });

// A ticker that starts with the query is never overridden by a hidden exact
// ticker (fix review, 2026-11-28): only a name or substring match is. Live
// collisions: MET (crypto) vs Meta, HO (heating oil) vs Robinhood, BE (Bloom
// Energy) vs BERA, PURR vs Hyperliquid Strategies.
const PREFIX: LM[] = [
  lm("MET", "crypto", 3e6, null, "Meteora"),
  lm("xyz:META", "stock", 25e6),
  lm("io:META", "stock", 2e6),
  lm("xyz:HOOD", "stock", 15e6),
  lm("xyz:HO", "commodity", 1e6),
  lm("BERA", "crypto", 5e6, null, "Berachain"),
  lm("xyz:BE", "stock", 2e6),
  lm("PURR", "crypto", 1e6, null, "Purr"),
  lm("xyz:PURRDAT", "stock", 5e6),
  lm("HYPE", "crypto", 250e6, null, "Hyperliquid"),
  lm("HMSTR", "crypto", 1e6, null, "Hamster Kombat"),
  lm("xyz:MSTR", "stock", 10e6),
  lm("FARTCOIN", "crypto", 30e6, null, "Fartcoin"),
  lm("xyz:COIN", "stock", 20e6),
];
for (const [f, q, want, outsideWanted] of [
  ["stocks", "MET", "xyz:META", false],
  ["stocks", "met", "xyz:META", false],
  ["stocks", "HO", "xyz:HOOD", false],
  ["crypto", "BE", "BERA", false],
  ["stocks", "PURR", "xyz:PURRDAT", false],
  ["stocks", "HYPE", "HYPE", true],
  ["crypto", "MSTR", "xyz:MSTR", true],
  ["crypto", "COIN", "xyz:COIN", true],
] as const) {
  const w = lv(PREFIX, f, q, "ready", "volume", false);
  check(`${f} '${q}' + Enter opens ${want}${outsideWanted ? " (list turns to All)" : " (filter kept)"}`, bestOf(w) === want && w.bestOutside === outsideWanted, { best: bestOf(w), outside: w.bestOutside, top: w.rows[0]?.coin });
}

// A pending Enter belongs to the text it was pressed on (perpsSidebar.ts).
const pendingEnter = () => getPerpsSidebar().submitted > getPerpsSidebar().handled;
setPerpsQuery("nvda");
submitPerpsQuery();
check("Enter on a query leaves it pending until the list acts", pendingEnter(), getPerpsSidebar());
setPerpsQuery("nvdax");
check("new text drops the pending Enter", !pendingEnter(), getPerpsSidebar());
setPerpsQuery("tsla");
submitPerpsQuery();
dropPerpsSubmit();
check("picking a market by hand drops the pending Enter", !pendingEnter(), getPerpsSidebar());
submitPerpsQuery();
setPerpsQuery("tsla");
check("the same text again does not drop it", pendingEnter(), getPerpsSidebar());
dropPerpsSubmit();
setPerpsQuery("");

// Where each market is read from, and what can be traded.
resetTestnetCoinsForCheck();
check("before the test network's list: a main coin reads the test network", readsFromMainnet("BTC") === false, null);
check("before the test network's list: nothing is tradable", tradableOnTestnet("BTC") === false, null);
check("a builder-venue coin always reads mainnet", readsFromMainnet("xyz:NVDA") === true, null);
noteTestnetCoins(["BTC", "ETH", "SOL"]);
check("a coin the test network lists reads the test network and trades", readsFromMainnet("BTC") === false && tradableOnTestnet("BTC"), null);
check("a coin only mainnet lists reads mainnet and does not trade", readsFromMainnet("ANSEM") === true && !tradableOnTestnet("ANSEM"), null);
check("a builder-venue coin never trades", !tradableOnTestnet("xyz:NVDA"), null);

// The list picker's four lists (the perps mockup's Round 13; the star is the
// watchlist since 2026-12-07).
check("the four lists, the watchlist first", MARKET_LIST_IDS.join(",") === "watchlist,trending,crypto,stocks", MARKET_LIST_IDS);
check(
  "Watchlist and Trending keep every kind; Crypto and Stocks keep their own",
  filterOfList("watchlist") === "all" && filterOfList("trending") === "all" && filterOfList("crypto") === "crypto" && filterOfList("stocks") === "stocks",
  null
);
const listed = [{ coin: "BTC" }, { coin: "ETH" }, { coin: "xyz:NVDA" }, { coin: "SOL" }];
check(
  "the watchlist is the saved pairs, in the list's own order, not the order they were saved in",
  watchlistRows(listed, ["SOL", "BTC"]).map((m) => m.coin).join(",") === "BTC,SOL",
  watchlistRows(listed, ["SOL", "BTC"])
);
check("a saved pair that is not listed right now is not in it", watchlistRows(listed, ["DOGE", "xyz:NVDA"]).map((m) => m.coin).join(",") === "xyz:NVDA", watchlistRows(listed, ["DOGE", "xyz:NVDA"]));
check("nothing saved: no rows, never a pair nobody saved", watchlistRows(listed, []).length === 0, watchlistRows(listed, []));
check("before a list is picked: the watchlist once it holds a pair, Crypto until then", defaultList([]) === "crypto" && defaultList(["BTC"]) === "watchlist", [defaultList([]), defaultList(["BTC"])]);
check(
  "a market opened from a search is shown under its own kind's list; one with no list of its own under Trending",
  listOfKind("crypto") === "crypto" && listOfKind("stock") === "stocks" && listOfKind("preipo") === "stocks" && listOfKind("index") === "trending" && listOfKind("commodity") === "trending",
  [listOfKind("crypto"), listOfKind("stock"), listOfKind("preipo"), listOfKind("index"), listOfKind("commodity")]
);
const moved = (coin: string, change24h: number | null, volume24h: number) => ({ coin, name: null, volume24h, marketCap: null, change24h });
const trending = trendingOrder([moved("A", 0.02, 900), moved("B", -0.2, 10), moved("C", null, 5000), moved("D", 0.2, 50), moved("E", 0, 70)]);
check(
  "Trending: the largest 24h move first, up or down alike, ties by volume, no figure last",
  trending.map((m) => m.coin).join(",") === "D,B,A,E,C",
  trending.map((m) => m.coin)
);
const before = [moved("X", 0.01, 1), moved("Y", 0.5, 2)];
trendingOrder(before);
check("Trending leaves the list it was given in its own order", before.map((m) => m.coin).join(",") === "X,Y", before.map((m) => m.coin));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
