// npx tsx --tsconfig tsconfig.json src/lib/stocks/region.check.ts
//
// Who may buy a stock from where: every kind of answer, as a table.

import { decideStocksRegion, parseStocksRegionGate, STOCKS_GEO_FENCE, STOCKS_NOT_HERE, stocksRegionOf, type StocksRegionGate, type StocksRegionReason } from "./region";
import { ticketRefusal } from "./stockBuyCopy";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said ?? "");
  }
};

// ── the switch ──
for (const off of [undefined, "", "off", "0", "false", "no", "open", "blocked", "gee"]) check(`"${off}" leaves it off`, parseStocksRegionGate(off) === "off");
for (const on of ["geo", " GEO ", "on", "1", "true"]) check(`"${on}" turns it on`, parseStocksRegionGate(on) === "geo");

// ── the table ──
type Case = [where: string, side: "buy" | "sell", gate: StocksRegionGate, production: boolean, country: string | null, region: string | null, allowed: boolean, reason: StocksRegionReason];
const CASES: Case[] = [
  ["Ohio, switch off", "buy", "off", true, "US", "OH", true, "gate-off"],
  ["Iran, switch off", "buy", "off", true, "IR", null, true, "gate-off"],
  ["nowhere known, switch off", "buy", "off", true, null, null, true, "gate-off"],
  ["Ohio", "buy", "geo", true, "US", "OH", false, "region-blocked"],
  ["Ohio, selling", "sell", "geo", true, "US", "OH", true, "selling"],
  ["Puerto Rico", "buy", "geo", true, "PR", null, false, "region-blocked"],
  ["Iran", "buy", "geo", true, "IR", "23", false, "region-blocked"],
  ["Iran, selling", "sell", "geo", true, "IR", "23", true, "selling"],
  ["Russia, in small letters", "buy", "geo", true, " ru ", null, false, "region-blocked"],
  ["Crimea", "buy", "geo", true, "UA", "43", false, "region-blocked"],
  ["Luhansk, one digit", "buy", "geo", true, "UA", "9", false, "region-blocked"],
  ["Kyiv", "buy", "geo", true, "UA", "30", true, "region-ok"],
  ["London", "buy", "geo", true, "GB", "ENG", false, "region-blocked"],
  ["Lagos", "buy", "geo", true, "NG", "LA", false, "region-blocked"],
  ["Ontario (on the perps list, not on this one)", "buy", "geo", true, "CA", "ON", true, "region-ok"],
  ["Berlin", "buy", "geo", true, "DE", "BE", true, "region-ok"],
  ["Tokyo", "buy", "geo", true, "JP", "13", true, "region-ok"],
  ["no country, live", "buy", "geo", true, null, null, false, "unknown-region"],
  ["no country, live, selling", "sell", "geo", true, null, null, true, "selling"],
  ["Tor's stand-in for a country, live", "buy", "geo", true, "T1", null, false, "unknown-region"],
  ["no country, at home", "buy", "geo", false, null, null, true, "region-ok"],
];
console.log("where".padEnd(46), "side".padEnd(5), "switch".padEnd(7), "answer".padEnd(8), "why");
for (const [where, side, gate, production, country, region, allowed, reason] of CASES) {
  const said = decideStocksRegion({ side, country, region, gate, production });
  console.log(where.padEnd(46), side.padEnd(5), gate.padEnd(7), (said.allowed ? "allowed" : "refused").padEnd(8), said.reason);
  check(where, said.allowed === allowed && said.reason === reason, said);
}

// ── the list itself ──
const { countries, regions } = STOCKS_GEO_FENCE;
check("every country is a two-letter code, once", new Set(countries).size === countries.length && countries.every((c) => /^[A-Z]{2}$/.test(c)));
check("every region is a region of a country that is not fenced whole", regions.every((r) => /^[A-Z]{2}-\d{2}$/.test(r) && !(countries as readonly string[]).includes(r.slice(0, 2))));
check("the issuer's 27 countries, 6 territories, the UK", countries.length === 27 + 6 + 1, countries.length);

// ── a request as it comes in: with no setting nothing changes ──
const from = (country: string | null, region: string | null = null) => ({ get: (name: string) => (name === "x-vercel-ip-country" ? country : name === "x-vercel-ip-country-region" ? region : null) });
if (process.env.NEXT_PUBLIC_SIGMA_STOCKS_REGION_GATE === undefined) check("unset: everybody buys", ["US", "IR", null].every((c) => stocksRegionOf(from(c), "buy").allowed));
else check("set: the headers are read", !stocksRegionOf(from("US", "OH"), "buy").allowed && stocksRegionOf(from("DE"), "buy").allowed && !stocksRegionOf(from("UA", "43"), "buy").allowed && stocksRegionOf(from("US"), "sell").allowed);

// ── the words, and nothing round them ──
check("the refusal is the sentence alone", ticketRefusal("NVDAX", STOCKS_NOT_HERE) === STOCKS_NOT_HERE, ticketRefusal("NVDAX", STOCKS_NOT_HERE));
check("another refusal still names the stock", ticketRefusal("NVDAX", "No route.") === "NVDAX: No route. Nothing was charged.");

console.log(`${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
