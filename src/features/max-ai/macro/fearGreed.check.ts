// Self-check for the Fear and Greed reader and the signal it feeds into the
// market read. Run:
//   npx tsx src/features/max-ai/macro/fearGreed.check.ts
// Prints one line per case and exits non-zero on any failure.
// It runs OFFLINE: every request goes to the fake fetch below, and it must
// never reach the network. FIXTURE is the real reply recorded on 2026-11-21
// (05:28 UTC), untouched; anything built from it with `edit(...)` or
// `fg(...)` is synthetic and must never reach the UI.
//
// The last block compares today's readMarket against the file as it was
// before the seventh signal. That needs a copy of the old module, which is
// not kept in the tree:
//   git show HEAD:src/features/max-ai/core/marketRead.ts \
//     | sed "s#from \"\.\./#from \"$PWD/src/features/max-ai/#; s#from \"\./#from \"$PWD/src/features/max-ai/core/#" \
//     > /tmp/marketRead.head.ts
//   MARKET_READ_SNAPSHOT=/tmp/marketRead.head.ts npx tsx src/features/max-ai/macro/fearGreed.check.ts
// (HEAD must still be the commit before this change.) Without the variable
// that one comparison is reported as SKIP and the rest still runs.
import { createRequire } from "node:module";
import type { FearGreed, PredictionFeed } from "../core/analysisTypes";
import { READ_DEFINITION, READ_WEIGHTS, readFearGreedSignal, readMarket } from "../core/marketRead";
import type { Bar } from "../types";

// fearGreed.ts imports "server-only", which throws when loaded outside
// Next's server build. The guard is about bundling, not about this script,
// so it is answered with an empty module here (as polymarket.check.ts does).
const load = createRequire(__filename);
const guard = load.resolve("server-only");
load.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {} } as unknown as NodeJS.Module;
const { FEAR_GREED_URL, parseFearGreed, parseIndexValue, readFearGreed } = load("./fearGreed") as typeof import("./fearGreed");

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}

// GET https://api.alternative.me/fng/?limit=2, 2026-11-21 05:28 UTC.
const FIXTURE = {
  name: "Fear and Greed Index",
  data: [
    { value: "12", value_classification: "Extreme Fear", timestamp: "1795219200", time_until_update: "66716" },
    { value: "12", value_classification: "Extreme Fear", timestamp: "1795132800" },
  ],
  metadata: { error: null },
};
/** When the fixture was recorded, epoch ms. */
const NOW = 1_795_238_884_000;
const now = () => NOW;

type Row = Record<string, unknown>;
/** A deep copy of the fixture with its rows edited. Synthetic. */
function edit(change: (rows: Row[]) => void): unknown {
  const copy = JSON.parse(JSON.stringify(FIXTURE)) as { data: Row[] };
  change(copy.data);
  return copy;
}
const reply = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "application/json" } });
function fakeFetch(respond: () => Response | Promise<Response>) {
  const urls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return respond();
  }) as typeof fetch;
  return { impl, urls };
}

async function main() {
  // ── Parsing ───────────────────────────────────────────────────────────
  {
    const { impl, urls } = fakeFetch(() => reply(JSON.stringify(FIXTURE)));
    const r = await readFearGreed({ fetch: impl, now });
    check("request: one GET to the constant URL with limit=2", urls.length === 1 && urls[0] === FEAR_GREED_URL && urls[0].endsWith("?limit=2"), urls.join(", "));
    check(
      "recorded: the string value and the string timestamp in seconds are parsed",
      r.reading?.value === 12 && r.reading.label === "Extreme Fear" && r.reading.asOf === 1_795_219_200_000 && r.errors.length === 0,
      JSON.stringify(r)
    );
    check("recorded: previous comes from the second row", r.reading?.previous === 12, `${r.reading?.previous}`);
    check("recorded: the source is the publisher", r.reading?.source === "Alternative.me", `${r.reading?.source}`);
  }
  {
    const r = parseFearGreed(edit((d) => { d[1].value = "31"; }), NOW);
    check("previous: a different second row is yesterday's value", r.reading?.value === 12 && r.reading.previous === 31, `${r.reading?.value} / ${r.reading?.previous}`);
    const one = parseFearGreed(edit((d) => { d.length = 1; }), NOW);
    check("previous: null when there is no second row", one.reading?.value === 12 && one.reading.previous === null, `${one.reading?.previous}`);
    const bad = parseFearGreed(edit((d) => { d[1].value = "n/a"; }), NOW);
    check("previous: null when the second row is not a number, the reading stands", bad.reading?.value === 12 && bad.reading.previous === null, `${bad.reading?.previous}`);
  }
  for (const [name, value] of [["101", "101"], ["-1", "-1"], ["a word", "high"], ["an empty string", ""], ["null", null], ["Infinity", "Infinity"]] as const) {
    const r = parseFearGreed(edit((d) => { d[0].value = value; }), NOW);
    check(`value: ${name} is no reading`, r.reading === null && r.errors.length === 1, r.errors[0] ?? "no error line");
  }
  // Only the publisher's own format passes: a string of one to three digits.
  for (const v of ["0x10", "1e2", " 12 ", "12.5", "+12", "0012"]) {
    const r = parseFearGreed(edit((d) => { d[0].value = v; }), NOW);
    check(`value: ${JSON.stringify(v)} is not the publisher's format, no reading`, parseIndexValue(v) === null && r.reading === null && r.errors.length === 1, `${parseIndexValue(v)} — ${r.errors[0] ?? "no error line"}`);
  }
  check("value: a non-integer number is no reading, an integer number is", parseIndexValue(12.5) === null && parseIndexValue(12) === 12, `${parseIndexValue(12.5)} / ${parseIndexValue(12)}`);
  for (const c of ["Extreme Fear", "Fear", "Neutral", "Greed", "Extreme Greed"]) {
    const r = parseFearGreed(edit((d) => { d[0].value_classification = c; }), NOW);
    check(`label: the publisher's class "${c}" is kept as written`, r.reading?.label === c, `${r.reading?.label}`);
  }
  for (const [name, c] of [["free text", "<b>Buy now, guaranteed</b>".repeat(20)], ["an unknown class", "Euphoria"], ["an empty string", ""]] as const) {
    const r = parseFearGreed(edit((d) => { d[0].value_classification = c; }), NOW);
    check(`label: ${name} is no reading`, r.reading === null && r.errors.length === 1 && !(r.errors[0] ?? "").includes("Buy"), r.errors[0] ?? "no error line");
  }
  check("value: the ends of the range are readings", parseIndexValue("0") === 0 && parseIndexValue("100") === 100, `${parseIndexValue("0")} / ${parseIndexValue("100")}`);
  {
    const stale = parseFearGreed(FIXTURE, 1_795_219_200_000 + 3 * 86_400_000 + 1000);
    check("stale: a reading older than 3 days is no reading, with the reason", stale.reading === null && /stale/.test(stale.errors[0] ?? "") && /2026-11-21/.test(stale.errors[0] ?? ""), stale.errors[0] ?? "no error line");
    const edge = parseFearGreed(FIXTURE, 1_795_219_200_000 + 3 * 86_400_000);
    check("stale: exactly 3 days old is still a reading", edge.reading?.value === 12, `${edge.reading?.value}`);
    const future = parseFearGreed(edit((d) => { d[0].timestamp = "1895219200"; }), NOW);
    check("timestamp: one far in the future is no reading", future.reading === null && future.errors.length === 1, future.errors[0] ?? "no error line");
    const ms = parseFearGreed(edit((d) => { d[0].timestamp = "1795219200000"; }), NOW);
    check("timestamp: milliseconds where seconds belong is no reading", ms.reading === null, ms.errors[0] ?? "no error line");
    const word = parseFearGreed(edit((d) => { d[0].timestamp = "21-11-2026"; }), NOW);
    check("timestamp: a date string is no reading", word.reading === null, word.errors[0] ?? "no error line");
  }
  {
    const empty = parseFearGreed({ name: "Fear and Greed Index", data: [], metadata: { error: null } }, NOW);
    check("shape: an empty data list is no reading", empty.reading === null && empty.errors.length === 1, empty.errors[0] ?? "no error line");
    const flagged = parseFearGreed({ ...FIXTURE, metadata: { error: "something" } }, NOW);
    check("shape: a publisher error is no reading", flagged.reading === null, flagged.errors[0] ?? "no error line");
    const nothing = parseFearGreed(null, NOW);
    check("shape: null is no reading", nothing.reading === null, nothing.errors[0] ?? "no error line");
  }

  // ── Failures: null plus a line, never a throw ─────────────────────────
  const failing: [string, () => Response | Promise<Response>][] = [
    ["HTTP 500", () => reply("oops", 500)],
    ["timeout", () => Promise.reject(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))],
    ["malformed JSON", () => reply("{ not json")],
    ["network error", () => Promise.reject(new TypeError("fetch failed"))],
    ["an HTML page", () => reply("<html>maintenance</html>")],
  ];
  for (const [name, respond] of failing) {
    let threw = false;
    let r: Awaited<ReturnType<typeof readFearGreed>> | null = null;
    try {
      r = await readFearGreed({ fetch: fakeFetch(respond).impl, now });
    } catch {
      threw = true;
    }
    check(`failure: ${name} is null plus one error line and does not throw`, !threw && r?.reading === null && r.errors.length === 1, threw ? "THREW" : (r?.errors[0] ?? "no error line"));
  }

  // ── The market read's Fear and Greed signal ───────────────────────────
  // Synthetic bars and synthetic readings from here on.
  const bars: Bar[] = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.4 + Math.sin(i / 3) * 2;
    return { time: 1_700_000_000 + i * 3600, open: close - 0.2, high: close + 0.5, low: close - 0.6, close, volume: 1_000 };
  });
  const fg = (value: number, label: string): FearGreed => ({ value, label, previous: null, asOf: NOW, source: "Alternative.me" });
  const base = { bars, liquidation: null, detections: null };

  const entries = Object.entries(READ_WEIGHTS) as [string, number][];
  const sum = entries.reduce((s, [, w]) => s + w, 0);
  check("weights: the seven sum to 100", entries.length === 7 && sum === 100, JSON.stringify(READ_WEIGHTS));
  check("weights: liquidation is strictly the largest", entries.every(([k, w]) => k === "liquidation" || w < READ_WEIGHTS.liquidation), `liquidation ${READ_WEIGHTS.liquidation}`);
  check(
    "weights: Fear and Greed is strictly second",
    READ_WEIGHTS.feargreed < READ_WEIGHTS.liquidation && entries.every(([k, w]) => k === "liquidation" || k === "feargreed" || w < READ_WEIGHTS.feargreed),
    `feargreed ${READ_WEIGHTS.feargreed}`
  );
  check(
    "weights: the stated figures",
    JSON.stringify(READ_WEIGHTS) === JSON.stringify({ liquidation: 30, feargreed: 20, trend: 15, macd: 10, pattern: 10, sentiment: 10, rsi: 5 }),
    JSON.stringify(READ_WEIGHTS)
  );
  check(
    "definition: lists the seven weights and says what it is not",
    ["Seven", "liquidation estimate 30", "Fear and Greed 20", "trend 15", "MACD 10", "chart pattern 10", "prediction markets 10", "RSI 5", "design choice", "contrarian", "fear leans up", "greed leans down", "current conditions", "not a forecast", "not a trade call"].every((w) => READ_DEFINITION.includes(w)),
    READ_DEFINITION
  );

  const without = readMarket(base);
  const order = without.factors.map((f) => f.key).join(",");
  check(
    "order: seven factors, by weight descending, weights from READ_WEIGHTS",
    order === "liquidation,feargreed,trend,macd,pattern,sentiment,rsi" &&
      without.factors.every((f, i, all) => f.weight === READ_WEIGHTS[f.key] && (i === 0 || all[i - 1].weight >= f.weight)),
    without.factors.map((f) => `${f.key} ${f.weight}`).join(", ")
  );
  const signalOf = (v: FearGreed | null | undefined) => readMarket({ ...base, fearGreed: v }).factors.find((f) => f.key === "feargreed");
  const row = without.factors.find((f) => f.key === "feargreed");
  check("omitted: without the index the signal has no data", row?.lean === null && row.detail === "Fear and Greed is not connected on this surface.", `${row?.lean} — ${row?.detail}`);
  check("omitted: null is the same", signalOf(null)?.lean === null && signalOf(null)?.detail === row?.detail, `${signalOf(null)?.lean}`);
  check("tag: credited to its publisher and not marked as an estimate", row?.source === "via Alternative.me" && row.estimated === undefined && row.label === "Fear and Greed", `${row?.source}`);

  const cases: [number, string, string, string][] = [
    // Read AGAINST the crowd: fear leans up, greed leans down, and the
    // sentence says so whenever it leans. 24/25, 44/45, 55/56 and 75/76 are
    // the edges of the stretched and the neutral bands.
    [12, "Extreme Fear", "up", "Fear and Greed is 12 (Extreme Fear), historically stretched. Read against the crowd: leans up."],
    [24, "Extreme Fear", "up", "Fear and Greed is 24 (Extreme Fear), historically stretched. Read against the crowd: leans up."],
    [25, "Extreme Fear", "up", "Fear and Greed is 25 (Extreme Fear), historically stretched. Read against the crowd: leans up."],
    [26, "Fear", "up", "Fear and Greed is 26 (Fear). Read against the crowd: leans up."],
    [44, "Fear", "up", "Fear and Greed is 44 (Fear). Read against the crowd: leans up."],
    [45, "Fear", "neutral", "Fear and Greed is 45 (Fear)."],
    [50, "Neutral", "neutral", "Fear and Greed is 50 (Neutral)."],
    [55, "Greed", "neutral", "Fear and Greed is 55 (Greed)."],
    [56, "Greed", "down", "Fear and Greed is 56 (Greed). Read against the crowd: leans down."],
    [61, "Greed", "down", "Fear and Greed is 61 (Greed). Read against the crowd: leans down."],
    [74, "Greed", "down", "Fear and Greed is 74 (Greed). Read against the crowd: leans down."],
    [75, "Extreme Greed", "down", "Fear and Greed is 75 (Extreme Greed), historically stretched. Read against the crowd: leans down."],
    [76, "Extreme Greed", "down", "Fear and Greed is 76 (Extreme Greed), historically stretched. Read against the crowd: leans down."],
  ];
  for (const [value, label, lean, detail] of cases) {
    const f = signalOf(fg(value, label));
    check(`lean: ${value} leans ${lean}`, f?.lean === lean && f.detail === detail, `${f?.lean} — ${f?.detail}`);
  }
  // A caller that hands in a fraction: the lean and the sentence use the
  // same rounded number.
  const lo = readFearGreedSignal(fg(44.6, "Fear"));
  const hi = readFearGreedSignal(fg(55.4, "Greed"));
  check("lean: 44.6 and 55.4 read as 45 and 55, neutral in both lean and text", lo.lean === "neutral" && /is 45 /.test(lo.detail) && hi.lean === "neutral" && /is 55 /.test(hi.detail), `${lo.lean} — ${lo.detail} / ${hi.lean} — ${hi.detail}`);
  const outOfRange = readFearGreedSignal(fg(140, "?"));
  const notNumber = readFearGreedSignal(fg(Number.NaN, "?"));
  check("lean: a value outside 0–100 or not a number is no data", outOfRange.lean === null && notNumber.lean === null, `${outOfRange.lean} / ${notNumber.lean}`);

  const greedy = readMarket({ ...base, fearGreed: fg(61, "Greed") });
  check("coverage: the signal adds its 20 only when it has data", greedy.coverage === without.coverage + 20, `${without.coverage} → ${greedy.coverage}`);
  const six = (r: ReturnType<typeof readMarket>) => JSON.stringify(r.factors.filter((f) => f.key !== "feargreed"));
  check(
    "unchanged: the other six signals are identical with, without and with a null index",
    six(without) === six(greedy) && six(without) === six(readMarket({ ...base, fearGreed: null })),
    without.factors.filter((f) => f.key !== "feargreed").map((f) => `${f.key} ${f.lean}`).join(", ")
  );
  // Contrarian: against a rising chart a GREEDY index pulls the read down,
  // and a fearful one agrees with the chart, so it cannot lower it.
  const fearful = readMarket({ ...base, fearGreed: fg(23, "Extreme Fear") });
  check("score: a greedy index pulls a rising chart's read down and a fearful one does not", greedy.score < without.score && fearful.score >= without.score, `${without.score} → ${greedy.score} (greed), ${fearful.score} (fear)`);

  // ── Against the module as it was before this signal ───────────────────
  const snapshotPath = process.env.MARKET_READ_SNAPSHOT;
  if (!snapshotPath) {
    console.log("SKIP  before/after: MARKET_READ_SNAPSHOT is not set (see the header) — not compared");
  } else {
    const old = load(snapshotPath) as { readMarket: (i: Parameters<typeof readMarket>[0]) => { factors: { key: string; lean: string | null; detail: string; label: string }[] } };
    const feed: PredictionFeed = {
      asOf: NOW,
      note: "synthetic",
      markets: [{ id: "x", question: "Fed Decision in December?", outcome: "25 bps decrease", probability: 0.5, changePts24h: 4, history: [], volume24hUsd: 1_000_000, endsAt: null, topic: "fed", lean: "up", leanRule: "Synthetic rule.", url: "https://polymarket.com/event/x" }],
    };
    const inputs: [string, Parameters<typeof readMarket>[0]][] = [
      ["80 bars", base],
      ["80 bars with predictions", { ...base, predictions: feed }],
      ["10 bars", { ...base, bars: bars.slice(0, 10) }],
      ["no bars", { ...base, bars: [] }],
      ["falling bars, no patterns found", { ...base, bars: bars.map((b, i) => ({ ...b, close: 200 - i })), detections: [] }],
    ];
    const pick = (fs: { key: string; lean: string | null; detail: string; label: string }[]) =>
      JSON.stringify(fs.filter((f) => f.key !== "feargreed").map((f) => [f.key, f.label, f.lean, f.detail]).sort());
    for (const [name, input] of inputs) {
      const before = old.readMarket(input).factors;
      const after = readMarket(input).factors;
      check(
        `before/after (${name}): the six earlier signals keep their label, lean and detail when fearGreed is omitted`,
        before.length === 6 && after.length === 7 && pick(before) === pick(after),
        after.filter((f) => f.key !== "feargreed").map((f) => `${f.key} ${f.lean}`).join(", ")
      );
    }
  }

  console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) FAILED.`);
  if (failed > 0) process.exit(1);
}

void main();
