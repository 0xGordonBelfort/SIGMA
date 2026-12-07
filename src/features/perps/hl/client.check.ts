// Self-check for what the venue reads make of an answer (client.ts): one of
// the wrong shape, and one that refuses for rate. `fetch` is replaced with an
// answer the check hands it, so nothing is sent anywhere.
//   npx tsx src/features/perps/hl/client.check.ts
import { classifyReadError, readFailureSentence } from "../readFailure";
import { fetchCandles, fetchMainnetMarketContext, fetchMarkets } from "./client";
import { rateLimitedMs } from "./readBudget";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

/** The next reads are answered with this body and status. */
const answer = (body: unknown, status = 200) => {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
};
/** What a read threw, by its message; "no error" when it did not. */
const thrown = (run: () => Promise<unknown>) =>
  run().then(
    () => "no error",
    (e: unknown) => (e instanceof Error ? e.message : String(e))
  );

const ctx = { funding: "0.0000125", openInterest: "10", prevDayPx: "50000", dayNtlVlm: "1000", oraclePx: "50010", markPx: "50020" };
const good = [
  {
    universe: [
      { name: "BTC", szDecimals: 5, maxLeverage: 40 },
      null,
      { name: "OLD", szDecimals: 1, maxLeverage: 3, isDelisted: true },
    ],
  },
  [ctx, ctx, ctx],
];
/** Answers with a success status that are not the venue's pair of lists. */
const WRONG: unknown[] = [{ error: "x" }, null, "text", 5, [], [null, []], [{}, []], [{ universe: "x" }, []], [{ universe: [] }, null], [{ universe: [] }, {}]];

async function main() {
  // The market list: the read whose first failure the chart's error card prints.
  const shapes: string[] = [];
  for (const body of WRONG) {
    answer(body);
    shapes.push(await thrown(() => fetchMarkets()));
  }
  eq("an answer of the wrong shape is a failed read, said as such", shapes, WRONG.map(() => "HL_MARKETS_SHAPE"));
  const failure = { what: "markets" as const, ...classifyReadError(new Error("HL_MARKETS_SHAPE")), market: null, at: 0, tries: 1 };
  eq("which the error card reads as not data", [failure.kind, readFailureSentence(failure)], [
    "notData",
    "The market list: the answer was not chart data (a sign-in page or a proxy may have answered).",
  ]);
  eq(
    "where taking it apart unchecked threw a TypeError, which the card reads as a request that did not get through",
    classifyReadError(new TypeError("{} is not iterable")).kind,
    "network"
  );
  answer(good);
  const markets = await fetchMarkets();
  eq("a right answer still reads: one market, with the empty row and the delisted one left out", markets.map((m) => [m.coin, m.markPx, m.maxLeverage]), [["BTC", 50020, 40]]);

  // Mainnet's context: the same answer, the same check.
  const mainShapes: string[] = [];
  for (const body of WRONG) {
    answer(body);
    mainShapes.push(await thrown(() => fetchMainnetMarketContext()));
  }
  eq("mainnet's read says a wrong shape the same way", mainShapes, WRONG.map(() => "HL_MAINNET_INFO_SHAPE"));
  answer(good);
  const main = await fetchMainnetMarketContext();
  eq("and reads a right answer", [[...main.keys()], main.get("BTC")?.markPx], [["BTC"], 50020]);

  // Candles had their check already.
  answer({ error: "x" });
  eq("a candle answer that is not a list", await thrown(() => fetchCandles("BTC", "5m", 10)), "HL_CANDLES_SHAPE");

  // A status that is not a success, and the one that stands the polls down.
  answer({}, 500);
  eq("a server failure keeps its status", await thrown(() => fetchMarkets()), "HL_INFO_500");
  eq("and holds no poll", [rateLimitedMs("testnet"), rateLimitedMs("mainnet")], [0, 0]);
  answer({}, 429);
  eq("a refusal for rate keeps its status", await thrown(() => fetchMarkets()), "HL_INFO_429");
  eq("and stands the test network's polls down, not mainnet's", [rateLimitedMs("testnet") > 0, rateLimitedMs("mainnet")], [true, 0]);
  eq("mainnet's refusal", await thrown(() => fetchMainnetMarketContext()), "HL_MAINNET_INFO_429");
  eq("stands mainnet's down", rateLimitedMs("mainnet") > 0, true);

  console.log(failed ? `\n${failed} FAILED` : "\nall pass");
  process.exitCode = failed ? 1 : 0;
}

void main();
