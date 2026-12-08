// Self-check for what the chart's two reads do when this browser cannot read
// the venue (client.ts, "When this browser cannot read the venue"): the
// page's own server is asked, the failure is reported, and what is thrown is
// the venue read's own error. `fetch` and the clock are replaced, a `window`
// is put in place for the time of the check, and nothing is sent anywhere.
//   npx tsx src/features/perps/hl/clientFallback.check.ts
import { parseBookQuery } from "../bookQuery";
import { parseCandleQuery } from "../candleQuery";
import { parseMarginTiersQuery } from "../marginTiersQuery";
import { resetReadReportsForCheck } from "../readReport";
import { fetchBook, fetchCandles, fetchMarginTiers, fetchMarginTiersByKey, fetchMarkets, resetSigmaFirstForCheck } from "./client";
import { rateLimitedMs } from "./readBudget";
import { noteTestnetCoins, resetTestnetCoinsForCheck } from "./readNetwork";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const thrown = (run: () => Promise<unknown>) =>
  run().then(
    () => "no error",
    (e: unknown) => (e instanceof Error ? e.message : String(e))
  );

// ── A page with a venue and a server the check answers for ─────────────────
type Answer = { status?: number; body?: unknown; fail?: string };
const page = {
  venue: {} as Answer,
  sigma: {} as Answer,
  /** Every request made, in order: "venue <type>", "sigma <path and query>". */
  asked: [] as string[],
  reports: [] as Record<string, unknown>[],
};
const respond = (a: Answer) => {
  if (a.fail) throw new TypeError(a.fail);
  return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200 });
};
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (init?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
  if (url.startsWith("/api/perps/read-failure")) {
    page.reports.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  }
  if (url.startsWith("/api/perps/")) {
    page.asked.push(`sigma ${url}`);
    return respond(page.sigma);
  }
  page.asked.push(`venue ${url.includes("testnet") ? "testnet" : "mainnet"} ${String(JSON.parse(String(init?.body)).type)}`);
  return respond(page.venue);
}) as typeof fetch;

const realNow = Date.now;
let clock = 1_800_000_000_000;
Date.now = () => clock;
const reset = () => {
  page.asked = [];
  page.reports = [];
  resetSigmaFirstForCheck();
  // One page reports only so many failures; each case here is a page of its own.
  resetReadReportsForCheck();
  // Past every stand-down and every "not the same report again" of the case before.
  clock += 600_000;
};
/** The reporter is not awaited by the read: let it run. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

const candle = (t: number, c: string) => ({ t, s: "BTC", i: "5m", o: c, c, h: c, l: c, v: "1" });
const venueCandles = [candle(1_000_000, "50000"), candle(1_300_000, "50100")];
const bar = (time: number, close: number) => ({ time, open: close, high: close, low: close, close, volume: 1 });
const sigmaBars = [bar(1000, 50_000), bar(1300, 50_100)];
const ctx = { funding: "0.0000125", openInterest: "10", prevDayPx: "50000", dayNtlVlm: "1000", oraclePx: "50010", markPx: "50020" };
const venueMarkets = [{ universe: [{ name: "BTC", szDecimals: 5, maxLeverage: 40 }] }, [ctx]];
const market = (coin: string, oraclePx: number | null) => ({
  coin,
  szDecimals: 5,
  maxLeverage: 40,
  markPx: 50_020,
  oraclePx,
  change24h: 0.04,
  volume24h: 1000,
  funding: 0.0000125,
  openInterest: 500_200,
  premium: null,
  impactBid: null,
  impactAsk: null,
  marginTableId: 40,
  absent: oraclePx === null ? ["oracle"] : [],
});

async function main() {
  (globalThis as { window?: unknown }).window = { innerWidth: 1440, innerHeight: 813 };
  noteTestnetCoins(["BTC", "ETH"]);

  // The venue answers: nothing else is asked.
  reset();
  page.venue = { body: venueCandles };
  page.sigma = { status: 500 };
  eq("with the venue answering, the candles are the venue's", (await fetchCandles("BTC", "5m", 240)).map((b) => b.close), [50_000, 50_100]);
  await settle();
  eq("the server is not asked and nothing is reported", [page.asked, page.reports.length], [["venue testnet candleSnapshot"], 0]);

  // The venue refuses for rate: the server's answer is used, and the failure is reported.
  reset();
  page.venue = { status: 429 };
  page.sigma = { body: { bars: [...sigmaBars, null, { time: "x", close: 1 }] } };
  eq("with the venue refusing, the candles are the server's, bad rows left out", await fetchCandles("BTC", "5m", 240), sigmaBars);
  await settle();
  eq("the venue first, then the server", page.asked.map((a) => a.split("?")[0]), ["venue testnet candleSnapshot", "sigma /api/perps/candles"]);
  eq("what the server is asked is a read its route accepts", parseCandleQuery(new URLSearchParams(page.asked[1].split("?")[1])), {
    net: "testnet",
    coin: "BTC",
    interval: "5m",
    count: 240,
  });
  eq("the failure is reported once, as recovered, with the venue's status", page.reports, [
    { what: "candles", market: "BTC, 5m", kind: "status", status: 429, raw: "status 429", recovered: true, via: "ok", vw: 1440, vh: 813 },
  ]);
  eq("and the refusal still stands the test network's polls down", rateLimitedMs("testnet") > 0, true);

  // For a minute after that the server is asked first.
  page.asked = [];
  page.reports = [];
  page.venue = { body: venueCandles };
  clock += 30_000;
  eq("half a minute later the server is asked first", [await fetchCandles("ETH", "1h", 240), page.asked.map((a) => a.split("?")[0])], [sigmaBars, ["sigma /api/perps/candles"]]);
  page.asked = [];
  page.sigma = { status: 503 };
  eq("and when the server cannot either, the venue is asked, as it always was", [(await fetchCandles("ETH", "4h", 240)).length, page.asked.map((a) => a.split("?")[0])], [2, ["sigma /api/perps/candles", "venue testnet candleSnapshot"]]);
  page.asked = [];
  clock += 31_000;
  eq("after the minute the venue is asked first again", [(await fetchCandles("ETH", "1d", 240)).length, page.asked], [2, ["venue testnet candleSnapshot"]]);
  await settle();
  eq("none of that was a failure to report", page.reports.length, 0);

  // Neither answers: the venue read's own error is what is thrown.
  reset();
  page.venue = { status: 429 };
  page.sigma = { status: 503 };
  eq("with neither answering, the error is the venue read's", await thrown(() => fetchCandles("BTC", "15m", 240)), "HL_INFO_429");
  await settle();
  eq("and the report says the server could not either", page.reports.map((r) => [r.kind, r.status, r.recovered, r.via]), [["status", 429, false, "SIGMA_FALLBACK_503"]]);
  reset();
  page.venue = { fail: "Failed to fetch" };
  page.sigma = { body: { bars: "nope" } };
  eq("a server answer that is not candles is not used", await thrown(() => fetchCandles("BTC", "1h", 240)), "Failed to fetch");
  await settle();
  eq("and is reported as such", page.reports.map((r) => [r.kind, r.recovered, r.via]), [["network", false, "SIGMA_FALLBACK_SHAPE"]]);

  // A caller that gave up is not answered from anywhere.
  reset();
  page.venue = { body: venueCandles };
  page.sigma = { body: { bars: sigmaBars } };
  const gone = new AbortController();
  gone.abort();
  eq("a read whose caller gave up fails as aborted", await thrown(() => fetchCandles("BTC", "1w", 240, gone.signal)), "The operation was aborted.");
  await settle();
  eq("the server is not asked for it and nothing is reported", [page.asked.length, page.reports.length], [0, 0]);

  // A market the test network does not list is read from mainnet, by the server too.
  reset();
  page.venue = { status: 403 };
  page.sigma = { body: { bars: sigmaBars } };
  await fetchCandles("xyz:NVDA", "1h", 120);
  eq("a builder venue's market asks mainnet, and the server for mainnet", [page.asked[0], parseCandleQuery(new URLSearchParams(page.asked[1].split("?")[1]))], [
    "venue mainnet candleSnapshot",
    { net: "mainnet", coin: "xyz:NVDA", interval: "1h", count: 120 },
  ]);
  await settle();
  eq("its refusal is reported with its status", page.reports.map((r) => [r.market, r.status, r.recovered]), [["xyz:NVDA, 1h", 403, true]]);

  // The market list.
  reset();
  page.venue = { body: venueMarkets };
  page.sigma = { status: 500 };
  eq("with the venue answering, the market list is the venue's", (await fetchMarkets()).map((m) => m.coin), ["BTC"]);
  eq("and the server is not asked", page.asked, ["venue testnet metaAndAssetCtxs"]);
  reset();
  page.venue = { fail: "Failed to fetch" };
  page.sigma = { body: { markets: [market("BTC", 50_010), market("ETH", null), null, { coin: "BAD" }] } };
  const list = await fetchMarkets();
  eq("with the venue out of reach, the list is the server's, rows that are not markets left out", list.map((m) => m.coin), ["BTC", "ETH"]);
  eq("an oracle price the venue did not send is not a number again, as in the venue's own read", [list[0].oraclePx, Number.isNaN(list[1].oraclePx), list[1].absent], [50_010, true, ["oracle"]]);
  await settle();
  eq("reported as a request that did not get through, recovered", page.reports.map((r) => [r.what, r.market, r.kind, r.status, r.recovered]), [["markets", null, "network", null, true]]);
  reset();
  page.venue = { status: 500 };
  page.sigma = { body: { markets: [] } };
  eq("an empty list from the server is not a list", await thrown(() => fetchMarkets()), "HL_INFO_500");

  // ── The order book goes the same way (2026-12-08) ─────────────────────────
  const venueBook = {
    coin: "BTC",
    time: 1,
    levels: [
      [
        { px: "50000", sz: "0.5", n: 2 },
        { px: "49990", sz: "1", n: 1 },
      ],
      [{ px: "50010", sz: "0.25", n: 1 }],
    ],
  };
  const book = {
    coin: "BTC",
    bids: [
      { px: 50_000, sz: 0.5 },
      { px: 49_990, sz: 1 },
    ],
    asks: [{ px: 50_010, sz: 0.25 }],
  };
  reset();
  page.venue = { body: venueBook };
  page.sigma = { status: 500 };
  eq("with the venue answering, the book is the venue's", await fetchBook("BTC"), book);
  await settle();
  eq("the server is not asked for it and nothing is reported", [page.asked, page.reports.length], [["venue testnet l2Book"], 0]);

  reset();
  page.venue = { fail: "Load failed" };
  page.sigma = { body: { book } };
  eq("with the venue out of reach, the book is the server's", await fetchBook("BTC"), book);
  await settle();
  eq(
    "the venue first, then the server, asked for a read its route accepts",
    [page.asked[0], page.asked[1].split("?")[0], parseBookQuery(new URLSearchParams(page.asked[1].split("?")[1]))],
    ["venue testnet l2Book", "sigma /api/perps/book", { net: "testnet", coin: "BTC" }]
  );
  eq("reported as a request that did not get through, recovered, by its market alone", page.reports.map((r) => [r.what, r.market, r.kind, r.recovered, r.via]), [
    ["book", "BTC", "network", true, "ok"],
  ]);
  page.asked = [];
  clock += 1_500;
  eq("the next read, a moment later, asks the server and not the venue", [(await fetchBook("BTC")).bids.length, page.asked.map((a) => a.split("?")[0])], [2, ["sigma /api/perps/book"]]);

  // A market the test network does not list is read from mainnet.
  reset();
  page.venue = { status: 429 };
  page.sigma = { body: { book: { ...book, coin: "xyz:NVDA" } } };
  eq(
    "a builder venue's book is asked of mainnet, then of the server by that name",
    [(await fetchBook("xyz:NVDA")).coin, page.asked[0], parseBookQuery(new URLSearchParams(page.asked[1].split("?")[1]))],
    ["xyz:NVDA", "venue mainnet l2Book", { net: "mainnet", coin: "xyz:NVDA" }]
  );

  // What the server sends that is not the book asked for is not a book.
  const notTheBook: [string, unknown][] = [
    ["another market's book", { book: { ...book, coin: "ETH" } }],
    ["a book with a level that is not one", { book: { ...book, asks: [{ px: 50_010, sz: 0.25 }, { px: "x", sz: 1 }] } }],
    ["a book with a side missing", { book: { coin: "BTC", bids: book.bids } }],
    ["no book at all", {}],
  ];
  for (const [name, body] of notTheBook) {
    reset();
    page.venue = { status: 502 };
    page.sigma = { body };
    eq(`${name} from the server is a failed read, and the venue's error is the one thrown`, await thrown(() => fetchBook("BTC")), "HL_INFO_502");
  }

  // The venue's own answer that is not a book.
  reset();
  page.venue = { body: null };
  page.sigma = { status: 503 };
  eq("the venue answering with no book is a failed read, said as that", await thrown(() => fetchBook("BTC")), "HL_BOOK_SHAPE");
  reset();
  page.venue = { body: { coin: "BTC", levels: [[]] } };
  eq("a book with one side only likewise", await thrown(() => fetchBook("BTC")), "HL_BOOK_SHAPE");
  await settle();
  eq("reported as an answer that was not data, not recovered", page.reports.map((r) => [r.what, r.market, r.kind, r.recovered, r.via]), [
    ["book", "BTC", "notData", false, "SIGMA_FALLBACK_503"],
  ]);

  // ── A margin table goes the same way (2026-12-08) ─────────────────────────
  // The venue's `meta` lists the multi-tier tables; a flat one is asked for
  // by itself. The check's venue answers every request with the same body,
  // so each case names the one request it is about.
  const listedMeta = {
    universe: [],
    marginTables: [
      [
        54,
        {
          description: "tiered 40x",
          marginTiers: [
            { lowerBound: "10000.0", maxLeverage: 25 },
            { lowerBound: "0.0", maxLeverage: 40 },
          ],
        },
      ],
    ],
  };
  const table54 = [
    { lowerBound: 0, maxLeverage: 40 },
    { lowerBound: 10_000, maxLeverage: 25 },
  ];
  reset();
  page.venue = { body: listedMeta };
  page.sigma = { status: 500 };
  eq("with the venue answering, a listed table is the venue's, lowest notional first", await fetchMarginTiers(54), table54);
  await settle();
  eq("one request, the server not asked, nothing reported", [page.asked, page.reports.length], [["venue testnet meta"], 0]);

  reset();
  page.venue = { fail: "Load failed" };
  page.sigma = { body: { tiers: [...table54].reverse() } };
  eq("with the venue out of reach, the table is the server's, put in order", await fetchMarginTiers(54), table54);
  await settle();
  eq(
    "the venue first, then the server, asked for a read its route accepts",
    [page.asked[0], page.asked[1].split("?")[0], parseMarginTiersQuery(new URLSearchParams(page.asked[1].split("?")[1]))],
    ["venue testnet meta", "sigma /api/perps/margin-tiers", { net: "testnet", dex: "", id: 54 }]
  );
  eq("reported as a request that did not get through, recovered", page.reports.map((r) => [r.what, r.market, r.kind, r.recovered, r.via]), [
    ["tiers", null, "network", true, "ok"],
  ]);

  // The keyed form the two estimates use: a builder venue's table is mainnet's.
  reset();
  page.venue = { status: 403 };
  page.sigma = { body: { tiers: [{ lowerBound: 0, maxLeverage: 10 }] } };
  eq(
    "a builder venue's table is asked of mainnet by the venue's name, then of the server likewise",
    [await fetchMarginTiersByKey("mainnet|xyz|10"), page.asked[0], parseMarginTiersQuery(new URLSearchParams(page.asked[1].split("?")[1]))],
    [[{ lowerBound: 0, maxLeverage: 10 }], "venue mainnet meta", { net: "mainnet", dex: "xyz", id: 10 }]
  );

  // No tiers is no answer: a tier is never assumed.
  const noTiers: [string, unknown][] = [
    ["an empty list", { tiers: [] }],
    ["rows that are not tiers", { tiers: [null, { lowerBound: "x", maxLeverage: 40 }, { lowerBound: 0, maxLeverage: 0 }, { lowerBound: -5, maxLeverage: 10 }] }],
    ["no list at all", {}],
  ];
  for (const [name, body] of noTiers) {
    reset();
    page.venue = { status: 502 };
    page.sigma = { body };
    eq(`${name} from the server is a failed read, and the venue's error is the one thrown`, await thrown(() => fetchMarginTiers(54)), "HL_INFO_502");
  }
  reset();
  page.venue = { body: { universe: [] } };
  page.sigma = { status: 503 };
  eq("a table the venue does not have is said as that", await thrown(() => fetchMarginTiers(54)), "HL_MARGIN_TIERS_MISSING");
  eq("after its list, the table was asked for by itself", page.asked.slice(0, 2), ["venue testnet meta", "venue testnet marginTable"]);
  reset();
  page.venue = { body: null };
  eq("a venue answering with nothing at all likewise", await thrown(() => fetchMarginTiers(54)), "HL_MARGIN_TIERS_MISSING");

  // On the server there is no one to fall back to.
  reset();
  delete (globalThis as { window?: unknown }).window;
  page.venue = { status: 429 };
  page.sigma = { body: { bars: sigmaBars } };
  eq("outside a browser the read is the venue's alone", [await thrown(() => fetchCandles("BTC", "5m", 240)), page.asked], ["HL_INFO_429", ["venue testnet candleSnapshot"]]);
  await settle();
  eq("and nothing is reported", page.reports.length, 0);

  Date.now = realNow;
  resetTestnetCoinsForCheck();
  console.log(failed ? `\n${failed} FAILED` : "\nall pass");
  process.exitCode = failed ? 1 : 0;
}

void main();
