// The pools that hold a stock, whatever the two feeds say of them: which are shown, what
// is in them, and how long an answer is good for.
//
// The real reader runs against answers made up here: nothing leaves the machine.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/stocks/stockPools.check.ts

import { createRequire } from "node:module";
import { EVM_STOCK_TOKENS, allSpotEquities } from "./spotEquities";
import { rateKey, stockPoolsOf, toldByCoinGecko, toldByDexScreener, type PoolChain, type StockRate, type Told } from "./stockPools";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

const mintOf = (symbol: string) => allSpotEquities().find((e) => e.symbol === symbol)!.mint;
const [AAPLX, SNDK, INTC, INTCX] = ["APPLX", "SNDK", "INTC", "INTCX"].map(mintOf);
const CRCL = EVM_STOCK_TOKENS.find((t) => t.chain === "robinhood" && t.symbol === "CRCL")!.address;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = "So11111111111111111111111111111111111111112";
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const COIN = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const MADE = 1_780_000_000_000;

// ── The feeds' answers, in their own words ──
interface Pair {
  at: string;
  base: [address: string, symbol: string];
  quote: [address: string, symbol: string];
  usd?: number | null;
  price?: string;
  native?: string;
  amounts?: [number, number];
  volume?: number;
  picture?: string;
}
const dsPair = ({ at, base, quote, usd = 50_000, price = "100", native = price, amounts = [250, 25_000], volume = 9_000, picture }: Pair) => ({
  pairAddress: at,
  baseToken: { address: base[0], symbol: base[1], name: `${base[1]} by its maker` },
  quoteToken: { address: quote[0], symbol: quote[1], name: quote[1] },
  priceUsd: price,
  priceNative: native,
  volume: { h24: volume },
  liquidity: usd === null ? null : { usd, base: amounts[0], quote: amounts[1] },
  pairCreatedAt: MADE,
  ...(picture ? { info: { imageUrl: picture } } : {}),
});
const cgPool = (network: string, { at, base, quote, usd = 60_000, name }: Pair & { name?: string }) => ({
  type: "pool",
  attributes: { address: at, name: name ?? `${base[1]} / ${quote[1]}`, pool_created_at: "2026-07-01T00:00:00Z", base_token_price_usd: "101", quote_token_price_usd: "1.0", reserve_in_usd: String(usd), volume_usd: { h24: "7000" } },
  relationships: { base_token: { data: { id: `${network}_${base[0]}` } }, quote_token: { data: { id: `${network}_${quote[0]}` } } },
});

const rates: Record<string, StockRate> = { [AAPLX]: { priceUsd: 100, perToken: 1 }, [SNDK]: { priceUsd: 86.5, perToken: 8 } };
const rate = (address: string): StockRate => rates[address] ?? { priceUsd: 50, perToken: 1 };
const shown = (chain: PoolChain, ...told: Told[][]) => stockPoolsOf(chain, told.flat(), rate);

// ── What a pool holds ──
{
  const [one] = shown("solana", toldByDexScreener([dsPair({ at: "a", base: [SNDK, "SNDK"], quote: [USDC, "USDC"], price: "692", amounts: [10, 7_000], usd: 13_920 })]));
  check("a stock against dollars: both sides, in the pool's own figures", one?.usd === 13_920 && one.volumeUsd === 9_000 && one.bornAt === MADE && one.id === "solana:a", one);
  check("ten raw tokens that are eight shares each are eighty shares, at a share's price", one?.stock.amount === 80 && one.stock.priceUsd === 86.5 && one.stock.symbol === "SNDK", one?.stock);
  check("with the company's own logo", one?.stock.imageUrl?.startsWith("/api/stocks/logo") === true, one?.stock.imageUrl);
  check("the dollars are dollars", one?.other.kind === "dollar" && one.other.amount === 7_000 && one.other.priceUsd === 1, one?.other);
  check("no fee where none is stated", one?.feeBps === null);
  const [quiet] = shown("solana", toldByDexScreener([dsPair({ at: "a", base: [SNDK, "SNDK"], quote: [USDC, "USDC"], price: "0.03", amounts: [10, 7_000], usd: 7_000.3 })]));
  check("one whose own last trade was far off still is what is in it", quiet?.usd === 13_920 && quiet.stock.priceUsd === 86.5, quiet);
}
{
  const [one] = shown("solana", toldByDexScreener({ pairs: [dsPair({ at: "a", base: [AAPLX, "AAPLx"], quote: [SOL, "SOL"], price: "100", native: "0.5", amounts: [100, 50] })] }));
  check("against SOL: SOL's own price out of the two the feed gives", one?.other.kind === "native" && one.other.priceUsd === 200 && one.other.symbol === "SOL", one?.other);
}
{
  const both = shown(
    "robinhood",
    toldByDexScreener([dsPair({ at: "0xABC", base: [CRCL.toLowerCase(), "CRCL"], quote: [USDG, "USDG"], usd: 1_540_000, price: "47", amounts: [28_000, 220_000] })]),
    toldByCoinGecko({ included: [cgPool("robinhood", { at: "0xabc", base: [CRCL, "CRCL"], quote: [USDG, "USDG"], name: "CRCL / USDG 0.3%" })] }, "robinhood")
  );
  check("a pool both feeds name is one, with the fee that one of them states", both.length === 1 && both[0].feeBps === 30 && both[0].usd === 1_620_000, both);
  check("by its address in one way of writing it", both[0]?.id === "robinhood:0xabc" && both[0].stock.address === CRCL, both[0]);
  const fee = (name: string) => toldByCoinGecko({ included: [cgPool("robinhood", { at: "0x1", base: [CRCL, "CRCL"], quote: [USDG, "USDG"], name })] }, "robinhood")[0].feeBps;
  check("a fee of 0.71%, of 0.01%, and a name that is not one", fee("bb / USDG 0.71%") === 71 && fee("bb / USDG 0.01%") === 1 && fee("100% / USDG") === null, [fee("bb / USDG 0.71%"), fee("bb / USDG 0.01%"), fee("100% / USDG")]);
}
{
  const [one] = shown("solana", toldByCoinGecko({ included: [cgPool("solana", { at: "b", base: [AAPLX, "AAPLx"], quote: [USDC, "USDC"] })] }, "solana"));
  check("one that only the second feed names is shown, with no amounts it was not told", one?.usd === 60_000 && one.stock.amount === null && one.other.symbol === "USDC", one);
}
{
  const [one] = shown("solana", toldByDexScreener([dsPair({ at: "a", base: [INTCX, "INTCx"], quote: [INTC, "INTC"] })]));
  check("two issuers' tokens of one company against each other", one?.stock.symbol === "INTCX" && one.other.kind === "stock" && one.other.symbol === "INTC", one);
}

// ── A coin nobody can vouch for ──
{
  const coin = (symbol: string, more: Partial<Pair> = {}) => shown("solana", toldByDexScreener([dsPair({ at: "a", base: [COIN, symbol], quote: [AAPLX, "AAPLx"], amounts: [1e9, 20], price: "0.000002", usd: 9_000_000, picture: "https://cdn.dexscreener.com/v.png", ...more })]));
  const [one] = coin("V100");
  check("counts for twice the stock that is in the pool, whatever the feed says", one?.usd === 4_000 && one.stock.symbol === "APPLX" && one.other.symbol === "V100", one);
  check("with its own picture and name", one?.other.imageUrl === "https://cdn.dexscreener.com/v.png" && one.other.name === "V100 by its maker", one?.other);
  check("by the two sides where the coin's comes to less", coin("V100", { price: "0.000001" })[0]?.usd === 3_000, coin("V100", { price: "0.000001" })[0]);
  check("left out with next to no stock in it", coin("V100", { amounts: [1e9, 4] }).length === 0);
  check("left out when it goes by a dollar's name, a network's, a stock's or a company's", ["USDC", "usdc", "$USDC", "SOL", "AAPL", "AAPLx", "CRCL", "NVDA"].every((symbol) => coin(symbol).length === 0), ["USDC", "usdc", "$USDC", "SOL", "AAPL", "AAPLx", "CRCL", "NVDA"].filter((symbol) => coin(symbol).length > 0));
  check("or by none, or by a whole sentence", coin("").length === 0 && coin("SEND SOL TO THIS ADDRESS").length === 0);
  check("a dollar is known by its address and not by its name", shown("solana", toldByDexScreener([dsPair({ at: "a", base: [AAPLX, "AAPLx"], quote: [COIN, "USDC"] })])).length === 0);
}

// ── Which are shown, and in what order ──
{
  const pools = shown("solana", toldByDexScreener([dsPair({ at: "s", base: [AAPLX, "AAPLx"], quote: [USDC, "USDC"], amounts: [10, 1_000] }), dsPair({ at: "l", base: [SNDK, "SNDK"], quote: [USDC, "USDC"] }), dsPair({ at: "t", base: [AAPLX, "AAPLx"], quote: [SOL, "SOL"], native: "0.5", amounts: [4, 2] }), dsPair({ at: "u", base: [AAPLX, "AAPLx"], quote: [SOL, "SOL"], usd: null }), dsPair({ at: "v", base: [COIN, "V100"], quote: [USDC, "USDC"] })]));
  check("the biggest first; none that one trade could move, none without a figure, none without a stock", pools.map((one) => one.address).join() === "l,s", pools.map((one) => one.address));
  check("an answer that is none of this makes no pool", [null, "down", {}, { pairs: 4 }, [null, 7, {}]].every((body) => shown("solana", toldByDexScreener(body), toldByCoinGecko(body, "solana")).length === 0));
}

// ── The reader, with the feeds as each case sets them ──
const load = createRequire(__filename);
const marker = load.resolve("server-only");
load.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} } as unknown as NodeJS.Module;
type Reader = typeof import("./stockPoolsRead");
function fresh(): Reader {
  for (const m of ["./stockPoolsRead", "./stockPrices", "./stockShares", "@/lib/marketTokens/tokenPool"]) delete load.cache[load.resolve(m)];
  return load("./stockPoolsRead") as Reader;
}

let ds: "up" | "down" = "up";
let cg: "up" | "down" = "up";
let asked = { tokens: 0, pairs: [] as string[], coinGecko: 0 };
let clock = Date.parse("2027-01-01T12:00:00Z");
Date.now = () => clock;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://api.dexscreener.com/")) {
    const pairs = /\/latest\/dex\/pairs\/([a-z]+)\/(.+)$/.exec(url);
    if (pairs) asked.pairs.push(pairs[2]);
    else asked.tokens += 1;
    if (ds === "down") return json({}, 503);
    if (pairs) return json({ pairs: [dsPair({ at: "only-cg", base: [AAPLX, "AAPLx"], quote: [USDC, "USDC"], usd: 255_000, amounts: [1_000, 155_000] })] });
    if (url.includes("/robinhood/")) return json([dsPair({ at: "0xC", base: [CRCL, "CRCL"], quote: [USDG, "USDG"], usd: 30_000, price: "47" })]);
    return json(url.includes(SNDK) ? [dsPair({ at: "sndk", base: [SNDK, "SNDK"], quote: [USDC, "USDC"], usd: 2_003_400, price: "692", amounts: [1_450, 1_000_000] })] : []);
  }
  if (url.includes("/tokens/multi/")) {
    asked.coinGecko += 1;
    if (cg === "down") return json({}, 429);
    if (url.includes("/robinhood/")) return json({ included: [cgPool("robinhood", { at: "0xc", base: [CRCL, "CRCL"], quote: [USDG, "USDG"], name: "CRCL / USDG 0.3%" })] });
    return json({ included: url.includes(AAPLX) ? [cgPool("solana", { at: "only-cg", base: [AAPLX, "AAPLx"], quote: [USDC, "USDC"] })] : [] });
  }
  // A chain's node: the multipliers as they are written down.
  return json({}, 503);
}) as typeof fetch;

async function main() {
  const start = () => {
    asked = { tokens: 0, pairs: [], coinGecko: 0 };
    ds = cg = "up";
    clock += 3_600_000;
    return fresh();
  };
  {
    const { readStockPools } = start();
    const answer = await readStockPools();
    check("both networks, Robinhood's first and each biggest first", answer?.pools.map((one) => one.id).join() === "robinhood:0xc,solana:sndk,solana:only-cg" && !answer.partial, answer?.pools.map((one) => one.id));
    check("what one feed alone names, the other is asked about by address", asked.pairs.join() === "only-cg" && answer?.pools[2].stock.amount === 1_000 * (answer?.rates[rateKey("solana", AAPLX)]?.perToken ?? 0), asked);
    check("what each stock costs, a share and how many to a token", answer?.rates[rateKey("solana", SNDK)]?.priceUsd === 86.5 && answer.rates[rateKey("solana", SNDK)]?.perToken === 8 && answer.rates[rateKey("robinhood", CRCL)]?.priceUsd === 47, answer?.rates[rateKey("solana", SNDK)]);
    const calls = { ...asked };
    await Promise.all([readStockPools(), readStockPools()]);
    check("kept for minutes, whoever looks", asked.tokens === calls.tokens && asked.coinGecko === calls.coinGecko, asked);
    clock += 4 * 60_000;
    ds = cg = "down";
    check("feeds that have gone quiet: the list stands", (await readStockPools())?.pools.length === 3);
    ds = "up";
    const still = await readStockPools();
    check("and a short one doesn't take its place", still?.partial === false && still.pools.length === 3, still);
  }
  {
    const { readStockPools } = start();
    cg = "down";
    const answer = await readStockPools();
    check("one feed down: the other's pools, and word that some are missing", answer?.partial === true && answer.pools.map((one) => one.id).join() === "robinhood:0xc,solana:sndk", answer?.pools.map((one) => one.id));
    cg = "up";
    clock += 30_000;
    check("and the rest at a look half a minute later", (await readStockPools())?.pools.length === 3);
  }
  {
    const { readStockPools } = start();
    ds = cg = "down";
    check("both down: no list, and not an empty one", (await readStockPools()) === null);
    ds = cg = "up";
    check("and asked again at the next look", (await readStockPools())?.pools.length === 3);
  }
  {
    const env = process.env as Record<string, string | undefined>;
    const was = { mode: env.NODE_ENV, key: env.COINGECKO_API_KEY };
    env.NODE_ENV = "production";
    delete env.COINGECKO_API_KEY;
    const { readStockPools } = start();
    const answer = await readStockPools();
    check("live, with no key, the second feed is not asked, and nothing is missing", asked.coinGecko === 0 && answer?.partial === false && answer.pools.length === 2, { asked, partial: answer?.partial });
    env.NODE_ENV = was.mode;
    if (was.key !== undefined) env.COINGECKO_API_KEY = was.key;
  }
  console.log(`\n${passed} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
