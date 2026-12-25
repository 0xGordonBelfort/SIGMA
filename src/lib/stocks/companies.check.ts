// Every stock token Sigma lists has its company, its share count and its logo.
//
// Founder, 2026-12-25: "Make sure all the stocks and equities have graphics as
// well." A stock added to a registry without its rows here fails this.
//
// Run: npx tsx src/lib/stocks/companies.check.ts

import { STOCK_SHARES_READ_ON, companyCap, companyOf } from "./companies";
import { COMPANY_LOGOS } from "./companyLogos";
import { EVM_STOCK_TOKENS, allSpotEquities, companyFor } from "./spotEquities";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

const stocks = [
  ...allSpotEquities().map((s) => ({ chain: "solana", address: s.mint, symbol: s.symbol })),
  ...EVM_STOCK_TOKENS.map((s) => ({ chain: s.chain as string, address: s.address, symbol: s.symbol })),
];
const without = stocks.filter((s) => companyFor(s.chain, s.address) === null).map((s) => s.symbol);
check(`every one of the ${stocks.length} has its company`, stocks.length > 60 && without.length === 0, without);

const companies = stocks.flatMap((s) => companyFor(s.chain, s.address) ?? []);
const tickers = [...new Set(companies.map((c) => c.ticker))].sort();
check("each is served from this site, under its ticker", companies.every((c) => c.logo === `/api/stocks/logo/${c.ticker}`));
const bad = tickers.filter((t) => !/^https:\/\/[^\s"']+$/.test(COMPANY_LOGOS[t] ?? ""));
check("which knows where each one's logo is", bad.length === 0, bad);
check("no logo is worn by two, and none is left over", new Set(Object.values(COMPANY_LOGOS)).size === tickers.length && Object.keys(COMPANY_LOGOS).length === tickers.length, Object.keys(COMPANY_LOGOS).filter((t) => !tickers.includes(t)));
const odd = companies.filter((c) => !(c.shares > 1 && c.shares < 50_000)).map((c) => c.ticker);
check("every share count is a count of millions", odd.length === 0, odd);
check("read on a day", /^\d{4}-\d{2}-\d{2}$/.test(STOCK_SHARES_READ_ON));

const cap = companyCap(companyOf("NVDAc")!, 141);
check("NVIDIA at $141 a share is worth about $3.4T", cap > 3.3e12 && cap < 3.5e12, cap);
check("an issuer's letter is not part of the ticker", ["NVDA", "NVDAX", "NVDAc"].every((s) => companyOf(s)?.ticker === "NVDA"));
check("Apple's and Berkshire's are spelled their own way", companyOf("APPLX")?.ticker === "AAPL" && companyOf("BRKX")?.ticker === "BRK.B");
check("nothing else is a company", ["BONK", "", "constructor", "toStringX"].every((s) => companyOf(s) === null));
check("a token that calls itself AAPL is not Apple", companyFor("solana", "AAPLmemeAAPLmemeAAPLmemeAAPLmemeAAPLmeme1") === null && companyFor(null, null) === null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
