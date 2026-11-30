// Self-check for the Fear and Greed reader and the signal it feeds into the
// market read. Run:
//   npx tsx src/features/max-ai/macro/fearGreed.check.ts
// Prints one line per case and exits non-zero on any failure.
// It runs OFFLINE: every request goes to the fake fetch below, and it must
// never reach the network. FIXTURE is the real reply recorded on 2026-11-21
// (05:28 UTC), untouched; anything built from it with `edit(...)` or
// `fg(...)` is synthetic and must never reach the UI.
//
// The signal's own rules — the V-shaped contrarian pull and the trend and
// higher-timeframe support / resistance it is read against (founder's
// Confidence pass, 2026-11-28) — are pinned in
// src/features/max-ai/confidence/confidence.check.ts. This file checks the
// reader, and that its reading reaches the read.
import { createRequire } from "node:module";
import type { FearGreed } from "../core/analysisTypes";
import { READ_DEFINITION, readMarket } from "../core/marketRead";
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

  // ── The reading reaches the read ──────────────────────────────────────
  // Synthetic bars and synthetic readings from here on.
  const bars: Bar[] = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i * 0.4 + Math.sin(i / 3) * 2;
    return { time: 1_700_000_000 + i * 3600, open: close - 0.2, high: close + 0.5, low: close - 0.6, close, volume: 1_000 };
  });
  const fg = (value: number, label: string): FearGreed => ({ value, label, previous: null, asOf: NOW, source: "Alternative.me" });
  const base = { bars, liquidation: null, detections: null };
  const without = readMarket(base);
  const row = without.factors.find((f) => f.key === "feargreed");
  check("omitted: without the index the signal has no data", row?.strength === null && row.lean === null && row.detail === "Fear and Greed is not connected on this surface.", `${row?.strength} — ${row?.detail}`);
  check("tag: credited to its publisher and not marked as an estimate", row?.source === "via Alternative.me" && row.estimated === undefined && row.label === "Fear and Greed", `${row?.source}`);
  const neutral = readMarket({ ...base, fearGreed: fg(50, "Neutral") }).factors.find((f) => f.key === "feargreed");
  check("neutral: 50 contributes nothing (strength 0, not no data)", neutral?.strength === 0 && /Fear and Greed is 50 \(Neutral\)/.test(neutral.detail), `${neutral?.strength} — ${neutral?.detail}`);
  const recorded = parseFearGreed(FIXTURE, NOW);
  const fromFixture = readMarket({ ...base, fearGreed: recorded.reading }).factors.find((f) => f.key === "feargreed");
  check(
    "fixture: the recorded reading reaches the read with its number in the sentence",
    recorded.reading !== null && fromFixture?.strength != null && fromFixture.detail.includes(`Fear and Greed is ${Math.round(recorded.reading.value)}`),
    `${fromFixture?.strength} — ${fromFixture?.detail}`
  );
  const outOfRange = readMarket({ ...base, fearGreed: fg(140, "?") }).factors.find((f) => f.key === "feargreed");
  check("range: a value outside 0–100 is no data", outOfRange?.strength === null, `${outOfRange?.strength}`);
  check(
    "definition: says what the read is and is not",
    ["half the read", "Fear and Greed", "design choice", "not a forecast", "not a trade call"].every((w) => READ_DEFINITION.includes(w)),
    READ_DEFINITION
  );

  console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) FAILED.`);
  if (failed > 0) process.exit(1);
}

void main();
