// Run by hand: npx tsx src/features/perps/phone/perpCap.check.ts

import { companyByTicker, companyCap, companyOf } from "../../../lib/stocks/companies";
import { BUILDER_NAMES } from "../marketNames";
import { PERP_SHARES } from "../perpShares";
import { perpCap } from "./perpCap";

let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
}
const near = (a: number | null, b: number) => a !== null && Math.abs(a / b - 1) < 1e-9;
const at = (coin: string, kind: "crypto" | "stock" | "preipo" | "index", markPx: number, marketCap: number | null = null) => ({ coin, kind, markPx, marketCap });

const btc = at("BTC", "crypto", 50_000, 1e12);
check("a coin's is the list's own", perpCap(btc) === 1e12, perpCap(btc));
check("and moves with its price between two reads", near(perpCap(btc, 55_000), 1.1e12), perpCap(btc, 55_000));
check("a coin without one has none", perpCap(at("FOO", "crypto", 2)) === null);

const nvda = perpCap(at("xyz:NVDA", "stock", 140.52));
check("NVIDIA's is the whole company's, about $3.4T", nvda !== null && nvda > 3e12 && nvda < 4e12, nvda);
check("the same as the Stocks tab's at that price", nvda === companyCap(companyOf("NVDAX")!, 140.52));
check("on every venue that lists it", perpCap(at("io:NVDA", "stock", 140.52)) === nvda);
check("and at the page's newer price", near(perpCap(at("xyz:NVDA", "stock", 140.52), 281.04), nvda! * 2));

check("a fund is not the company its ticker starts with", perpCap(at("xyz:MUU", "stock", 13.4)) === null && companyByTicker("MUU") === null);
check("a crypto coin with a company's ticker is not that company", perpCap(at("META", "crypto", 5)) === null);
check("nor is an index or a company that has not listed", perpCap(at("xyz:NVDA", "index", 140)) === null && perpCap(at("xyz:SPCX", "preipo", 154)) === null);
check("a company we have no share count for has none", perpCap(at("xyz:SMSN", "stock", 50)) === null);

const amd = perpCap(at("xyz:AMD", "stock", 478.57));
check("a company only perps carry has one too: AMD, about $785B", amd !== null && amd > 7e11 && amd < 9e11, amd);
const tsm = perpCap(at("xyz:TSM", "stock", 347.17));
check("TSMC's is counted in receipts, which its perp prices: about $1.8T", tsm !== null && tsm > 1.7e12 && tsm < 1.9e12, tsm);
const tickers = Object.keys(PERP_SHARES);
check("no company is counted in two places", tickers.every((t) => companyByTicker(t) === null), tickers.filter((t) => companyByTicker(t)));
check("every count is a number of millions", tickers.every((t) => PERP_SHARES[t] > 5 && PERP_SHARES[t] < 20_000), tickers.filter((t) => !(PERP_SHARES[t] > 5 && PERP_SHARES[t] < 20_000)));
check("none of them is a fund", tickers.every((t) => !/\b(ETF|Bull|Bear|Long|Short)\b/.test(BUILDER_NAMES[t]?.[0] ?? "")), tickers.filter((t) => /\bETF\b/.test(BUILDER_NAMES[t]?.[0] ?? "")));
check("no price, no market cap", [0, -1, NaN].every((p) => perpCap(at("xyz:NVDA", "stock", p)) === null && perpCap(btc, p) === null));
check("a word every object has is not a ticker", companyByTicker("constructor") === null && perpCap(at("xyz:constructor", "stock", 1)) === null);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("all ok");
