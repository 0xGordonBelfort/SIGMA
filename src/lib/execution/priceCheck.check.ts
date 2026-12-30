// A rail names a price: which ones a trade goes on with, and which it does not.
//
// The real check and its real readers, on market answers made up here. Nothing
// leaves the machine. What the stock sources make of each other has its own
// check (stocks/stockCheck.check.ts).
//
// Run: npx tsx src/lib/execution/priceCheck.check.ts

import { createRequire } from "node:module";
import type { PriceVerdict } from "./priceCheck";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

const COIN = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BRETT = "0x532f27101965dd16442E59d40670FaF5eBB142E4";
const SOL = "So11111111111111111111111111111111111111112";
const WETH = "0x4200000000000000000000000000000000000006";
const SOMEBODYS = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const NVDAX = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";

/* ───────────── the market, as it is made up ───────────── */

type Pool = { base: string; quote: string; usd: number; liquidity: number | null };
let pools: Pool[] | "down" | "silent" = [];
/** What one share costs by the order book, and by the company's own price. */
let share: { book: number; company: number } | null = null;
/** What the app's own price of SOL and of ETH is read from. */
let oracle: { solana: number; ethereum: number } | null = null;
let asked: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  asked.push(url.host);
  if (url.host === "api.dexscreener.com") {
    if (pools === "silent") {
      return new Promise((_, stop) => init?.signal?.addEventListener("abort", () => stop(new Error("timed out"))));
    }
    const [chain, address] = url.pathname.split("/").slice(-2);
    if (pools === "down") return json({}, 503);
    return json(
      pools
        .filter((p) => same(p.base, address) || same(p.quote, address))
        .map((p) => ({
          chainId: chain,
          dexId: "a-dex",
          url: "https://dexscreener.com/x",
          pairAddress: "the-pool",
          baseToken: { address: p.base, symbol: "COIN", name: "A coin" },
          quoteToken: { address: p.quote, symbol: "OTHER", name: "The other side" },
          priceUsd: String(p.usd),
          liquidity: { usd: p.liquidity },
        }))
    );
  }
  if (url.host === "api.hyperliquid.xyz" && share) {
    const level = (px: number) => [{ px: String(px), sz: "900", n: 1 }];
    return json({ time: Date.now(), levels: [level(share.book * 0.9999), level(share.book * 1.0001)] });
  }
  if (url.host === "api.coingecko.com" && oracle) {
    const id = url.searchParams.get("ids") as keyof typeof oracle;
    return json({ [id]: { usd: oracle[id] } });
  }
  if (url.host === "api.jup.ag" && share) {
    const ids = url.searchParams.get("ids")?.split(",") ?? [];
    return json(Object.fromEntries(ids.map((id) => [id, { stockData: { price: share!.company } }])));
  }
  return json({}, 503);
}) as typeof fetch;

const load = createRequire(__filename);
const marker = load.resolve("server-only");
load.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} } as unknown as NodeJS.Module;
const KEPT = ["@/lib/launchpad/solUsdOracle", "@/lib/stocks/stockCheck", "@/lib/stocks/stockPrices", "@/lib/stocks/stockShares", "@/lib/marketTokens/figures", "./priceCheck"];
/** As a server that has just started has it: nothing kept. */
function fresh(): typeof import("./priceCheck") {
  for (const m of KEPT) delete load.cache[load.resolve(m)];
  asked = [];
  return load("./priceCheck") as typeof import("./priceCheck");
}

/** $`usd` against `coins` whole ones. */
const fill = (usd: number, coins: number, decimals: number) => ({
  usdMicro: BigInt(Math.round(usd * 1e6)),
  raw: BigInt(Math.round(coins * 10 ** decimals)),
  decimals,
});
const goes = (v: PriceVerdict) => v.ok;
const says = (v: PriceVerdict, code: string, detail: string) => !v.ok && v.no.code === code && v.no.detail === detail;
const ABOVE = "The price for this amount is too far above the market, so nothing was bought.";
const BELOW = "The price for this amount is too far below the market, so nothing was sold.";

async function main() {
  const warn = console.warn;
  console.warn = () => {};

  console.log("\na coin against the market feed");
  const real: Pool = { base: COIN, quote: SOL, usd: 0.002, liquidity: 200_000 };
  const coin = async (side: "buy" | "sell", usd: number, coins: number, market: typeof pools = [real]) => {
    pools = market;
    return fresh().priceCheck({ chain: "solana", token: COIN, side })(fill(usd, coins, 5));
  };
  const fair = await coin("buy", 25, 12_450);
  check("bought at the market", fair.ok && fair.roomBps === null, fair);
  check("a coin minutes old: 48% less than the feed says a moment later", goes(await coin("buy", 25, 6_500)));
  const half = await coin("buy", 25, 6_200);
  check("less than half of what is paid", says(half, "PRICE_TOO_FAR", ABOVE) && !half.ok && half.no.status === 422, half);
  check("next to nothing for $1,000", says(await coin("buy", 1_000, 0.001), "PRICE_TOO_FAR", ABOVE));
  check("twice as many as the feed would have it", goes(await coin("buy", 25, 25_000)));
  check("sold at the market", goes(await coin("sell", 24.9, 12_500)));
  check("sold for more than half of it", goes(await coin("sell", 13, 12_500)));
  check("sold for less than half of it", says(await coin("sell", 12, 12_500), "PRICE_TOO_FAR", BELOW));
  check("sold for far more", goes(await coin("sell", 60, 12_500)));

  console.log("\nwhere the feed has nothing to say, nothing is held against it");
  const bad: [number, number] = [25, 10];
  check("it does not answer", goes(await coin("buy", ...bad, "down")));
  const t = Date.now();
  const awake = setInterval(() => {}, 500); // a pending timeout alone does not keep Node running
  check("it hangs", goes(await coin("buy", ...bad, "silent")) && Date.now() - t < 3_500, Date.now() - t);
  clearInterval(awake);
  check("it has never heard of the coin", goes(await coin("buy", ...bad, [])));
  check("a pool one trade could empty", goes(await coin("buy", ...bad, [{ ...real, liquidity: 900 }])));
  check("one that does not say what is in it", goes(await coin("buy", ...bad, [{ ...real, liquidity: null }])));
  check("one that says the coin costs nothing", goes(await coin("buy", ...bad, [{ ...real, usd: 0 }])));
  check("one against a coin nobody prices", goes(await coin("buy", ...bad, [{ ...real, quote: SOMEBODYS, liquidity: 9e6 }])));
  check("a pool that quotes another coin in it", goes(await coin("buy", ...bad, [{ ...real, base: SOL, quote: COIN }])));
  check("and beside a real pool those are not listened to", says(await coin("buy", ...bad, [{ ...real, quote: SOMEBODYS, usd: 2.5, liquidity: 9e6 }, real]), "PRICE_TOO_FAR", ABOVE));

  console.log("\non another chain, however the address is written");
  pools = [{ base: BRETT.toLowerCase(), quote: WETH, usd: 0.0024, liquidity: 400_000 }];
  const brett = (usd: number, coins: number) => fresh().priceCheck({ chain: "base", token: BRETT, side: "buy" })(fill(usd, coins, 18));
  check("at the market", goes(await brett(25, 10_300)));
  check("less than half of it", says(await brett(25, 5_000), "PRICE_TOO_FAR", ABOVE));

  console.log("\nwhat a network is paid in is priced by everybody");
  const UNSURE = "We can't confirm this price right now, so nothing was";
  const dollars: Pool = { base: SOL, quote: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", usd: 60, liquidity: 9e6 };
  const sol = async (side: "buy" | "sell", usd: number, coins: number, feed: typeof pools = [dollars], own: number | null = 60) => {
    pools = feed;
    oracle = own === null ? null : { solana: own, ethereum: 1_540 };
    return fresh().priceCheck({ chain: "solana", token: SOL, side })(fill(usd, coins, 9));
  };
  const even = await sol("buy", 60, 0.999);
  check("SOL at the market, and held to it", even.ok && even.roomBps !== null && Math.abs(even.roomBps - 290) <= 1, even);
  const edge = await sol("buy", 60, 0.971);
  check("2.9% above: next to nothing is left to slip", edge.ok && edge.roomBps === 50, edge);
  check("4% above", says(await sol("buy", 60, 0.96), "PRICE_TOO_FAR", ABOVE));
  check("sold 2% below", goes(await sol("sell", 58.8, 1)));
  check("sold 4% below", says(await sol("sell", 57.6, 1), "PRICE_TOO_FAR", BELOW));
  check("bought and sold for better than that", goes(await sol("buy", 60, 1.2)) && goes(await sol("sell", 70, 1)));
  check("what the way there costs weighs more on a small one", goes(await sol("buy", 1, 0.0152)) && says(await sol("buy", 1, 0.0148), "PRICE_TOO_FAR", ABOVE));
  check("the two do not agree: one of them is enough", goes(await sol("buy", 60, 1, [dollars], 40)) && goes(await sol("buy", 60, 1, [{ ...dollars, usd: 40 }])));
  check("either one alone", goes(await sol("buy", 60, 1, "down")) && goes(await sol("buy", 60, 1, [dollars], null)) && says(await sol("buy", 60, 0.96, "down"), "PRICE_TOO_FAR", ABOVE));
  const unknown = [await sol("buy", 60, 1, "down", null), await sol("sell", 60, 1, [], null)];
  check("nobody to confirm it: no trade", says(unknown[0], "PRICE_NOT_CONFIRMED", `${UNSURE} bought.`) && says(unknown[1], "PRICE_NOT_CONFIRMED", `${UNSURE} sold.`), unknown);
  const eth = async (chain: "robinhood" | "base" | "bsc", token: string, coins: number) => {
    pools = [];
    oracle = { solana: 60, ethereum: 1_540 };
    return fresh().priceCheck({ chain, token, side: "buy" })(fill(154, coins, 18));
  };
  const zero = "0x0000000000000000000000000000000000000000";
  check("ETH on Robinhood, by either of its names", goes(await eth("robinhood", zero, 0.0999)) && says(await eth("robinhood", "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", 0.095), "PRICE_TOO_FAR", ABOVE));
  check("on Base too", says(await eth("base", zero, 0.095), "PRICE_TOO_FAR", ABOVE));
  check("BNB is not ETH", goes(await eth("bsc", zero, 0.2)) && goes(await eth("bsc", zero, 0.001)));

  console.log("\na stock against the sources of its own");
  pools = [{ base: NVDAX, quote: SOL, usd: 142.93, liquidity: 90_000 }];
  const stock = async (side: "buy" | "sell", perShare: number, market: typeof share = { book: 142.575, company: 142.489 }) => {
    share = market;
    const check = fresh().priceCheck({ chain: "solana", token: NVDAX, side });
    // One raw token is 1.00282 shares while no node says otherwise.
    return check(fill(500, 500 / perShare / 1.00282, 8));
  };
  const night = await stock("buy", 142.7);
  check("bought at the market, and held to it", night.ok && night.roomBps !== null && night.roomBps > 450 && night.roomBps < 480, night);
  const near = await stock("buy", 142.53 * 1.045);
  check("4.5% above: little is left to slip", near.ok && near.roomBps !== null && near.roomBps <= 60, near);
  check("6% above", says(await stock("buy", 142.53 * 1.06), "PRICE_TOO_FAR", ABOVE));
  check("sold 6% below", says(await stock("sell", 142.53 * 0.94), "PRICE_TOO_FAR", BELOW));
  check("sold at the market", goes(await stock("sell", 142.4)));
  const wrong = await stock("buy", 142.53 / 8);
  check("eight times too cheap is a wrong share count, not a bargain", says(wrong, "PRICE_NOT_CONFIRMED", "We can't confirm this price right now, so nothing was bought."), wrong);
  const nobody = await stock("sell", 142.5, null);
  check("nobody to confirm it: no trade", says(nobody, "PRICE_NOT_CONFIRMED", "We can't confirm this price right now, so nothing was sold.") && !nobody.ok && nobody.no.status === 503, nobody);

  console.log("\nno time is lost");
  pools = [real];
  share = { book: 142.575, company: 142.489 };
  let m = fresh();
  m.priceCheck({ chain: "solana", token: COIN, side: "buy" });
  await new Promise((r) => setTimeout(r, 20));
  check("a coin's price is asked for before there is a fill", asked.includes("api.dexscreener.com"), asked);
  m = fresh();
  m.priceCheck({ chain: "solana", token: SOL, side: "buy" });
  await new Promise((r) => setTimeout(r, 20));
  check("SOL's from both who say it", asked.includes("api.dexscreener.com") && asked.includes("api.coingecko.com"), asked);
  m = fresh();
  const later = m.priceCheck({ chain: "solana", token: NVDAX, side: "buy" });
  await new Promise((r) => setTimeout(r, 200));
  const before = asked.filter((h) => h === "api.hyperliquid.xyz").length;
  await later(fill(500, 3.5, 8));
  check("so is a stock's, and its book is read once", before === 1 && asked.filter((h) => h === "api.hyperliquid.xyz").length === 1, asked);

  console.warn = warn;
  console.log(`\n${passed} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
