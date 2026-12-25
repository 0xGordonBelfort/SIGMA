// What a token costs and is worth, held to the cases that read wrong on
// 2026-12-25: Solana at $23M, a coin priced by a pool of somebody's own making,
// NVIDIA at what one issuer has minted, a token nobody trades any more.
//
// The real reader runs over feeds made up here: nothing leaves the machine.
//
// Run: npx tsx src/lib/marketTokens/figures.check.ts

import { createRequire } from "node:module";
import { companyCap, companyOf } from "../stocks/companies";
import { EVM_STOCK_TOKENS } from "../stocks/spotEquities";
import { betterPool, pairsIn, quoteHasPrice, readAgain, rereadPlan, tokenKey } from "./dexscreener";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}
const near = (a: number | null | undefined, b: number) => a != null && Math.abs(a - b) <= Math.abs(b) * 1e-9;

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WETH_BASE = "0x4200000000000000000000000000000000000006";
const HYPE = "98sMhvDwXj1RQi5c5Mndm3vPe9cBqPrbLaufMXFNMh5g";
const MM = "MMakerMMakerMMakerMMakerMMakerMMakerMMakerM1";
const SOL_BASE = "0x311935Cd80B76769bF2ecC9D8Ab7635b2139cf82";
const MEME = "GoneQuietGoneQuietGoneQuietGoneQuietGoneQui1";
const SNDKc = EVM_STOCK_TOKENS.find((t) => t.symbol === "SNDKc")!.address;

interface Pool {
  chain: string;
  pair: string;
  base: string;
  quote: string;
  usd: number;
  liq: number;
  cap?: number;
  vol?: number;
  /** The one the vendor names when it is asked by the token. */
  named?: boolean;
}
let pools: Pool[] = [];
let coins: { id: string; circulating_supply: number | null; current_price?: number; fully_diluted_valuation?: number; image?: string }[] | "down" = [];
let feed: "up" | "down" | "by token only" = "up";
let asked: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const pairOf = (p: Pool) => ({
  chainId: p.chain,
  pairAddress: p.pair,
  baseToken: { address: p.base, symbol: "T", name: "Token" },
  quoteToken: { address: p.quote, symbol: "Q" },
  priceUsd: String(p.usd),
  liquidity: { usd: p.liq },
  marketCap: p.cap,
  fdv: p.cap,
  volume: { h24: p.vol ?? 5_000 },
});
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const [, a, b, c, d, e] = url.pathname.split("/");
  if (url.host === "api.dexscreener.com") {
    asked.push(url.pathname);
    if (feed === "down") return json({}, 503);
    if (a === "tokens" && b === "v1")
      return json(d.split(",").flatMap((t) => pools.filter((p) => p.chain === c && p.named && same(p.base, t)).map(pairOf)));
    if (a === "latest" && c === "pairs")
      return feed === "by token only"
        ? json({}, 429)
        : json({ pairs: pools.filter((p) => p.chain === d && e.split(",").some((x) => same(x, p.pair))).map(pairOf) });
  }
  if (url.pathname.endsWith("/coins/markets")) return coins === "down" ? json({}, 429) : json(coins);
  return json({}, 503);
}) as typeof fetch;

async function main() {
  const load = createRequire(__filename);
  const marker = load.resolve("server-only");
  load.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} } as unknown as NodeJS.Module;
  const { withFigures } = load("./figures") as typeof import("./figures");

  const row = (chain: string, tokenAddress: string, pairAddress: string, more: Record<string, unknown> = {}) => ({
    chain,
    tokenAddress,
    pairAddress,
    symbol: "TOKEN",
    imageUrl: null as string | null,
    coingeckoId: null as string | null,
    priceUsd: 1 as number | null,
    marketCapUsd: 2 as number | null,
    volume24hUsd: 3 as number | null,
    ...more,
  });
  const world = (w: { pools?: Pool[]; coins?: typeof coins; feed?: typeof feed }) => {
    pools = w.pools ?? [];
    coins = w.coins ?? [];
    feed = w.feed ?? "up";
    asked = [];
  };

  // ── Which pool a price is taken from ──
  check("a pool against SOL has a price of its own", quoteHasPrice("solana", SOL) && quoteHasPrice("base", WETH_BASE.toUpperCase().replace("0X", "0x")));
  check("so has one against a stock", quoteHasPrice("base", SNDKc));
  check("one against somebody's own token has none", !quoteHasPrice("solana", MM) && !quoteHasPrice("solana", null) && !quoteHasPrice("tron", SOL));
  const at = (quoteAddress: string, liquidityUsd: number | null) => ({ chain: "solana" as const, quoteAddress, liquidityUsd });
  check("however deep it says it is, it gives way to a real pool", betterPool(at(SOL, 36_000), at(MM, 15.4e6)) && !betterPool(at(MM, 15.4e6), at(SOL, 36_000)));
  check("of two real ones, the deeper", betterPool(at(SOL, 2e6), at(USDC, 1e6)) && !betterPool(at(USDC, 1e6), at(SOL, 2e6)));
  check("a real pool one trade could empty is no better than any other", betterPool(at(MM, 5_000), at(SOL, 900)));

  // ── What an answer says ──
  const plan = rereadPlan([
    { chain: "solana", tokenAddress: MEME, pairAddress: "curve" },
    { chain: "base", tokenAddress: SOL_BASE, pairAddress: "0xpool" },
  ]);
  check("each token is asked for by name and by pool", plan.length === 4 && plan.every((p) => p.about.length === 1), plan);
  check("a refused call is no answer", pairsIn({ error: "slow down" }) === null && pairsIn(null) === null && pairsIn("busy") === null);
  check("a call that knows no pool is one", pairsIn({ pairs: null })?.length === 0 && pairsIn([])?.length === 0);
  const meme = tokenKey({ chain: "solana", tokenAddress: MEME });
  const quiet = readAgain(plan, plan.map(() => []));
  check("both calls answered and neither knows it: it trades nowhere", quiet.get(meme) === null, [...quiet]);
  const half = readAgain(plan, plan.map((_, i) => (i === 0 ? [] : null)));
  check("one of the two did not answer: nothing is known of it", !half.has(meme), [...half]);
  const elsewhere = readAgain(plan, [[pairOf({ chain: "solana", pair: "p", base: "Other", quote: MEME, usd: 9, liq: 1e6 })], [], [], []]);
  check("a pool quoted in it is another token's price", elsewhere.get(meme) === null, [...elsewhere]);

  // ── A known coin ──
  const SOLANA = { id: "solana", circulating_supply: 596e6, current_price: 61.3, fully_diluted_valuation: 61.3 * 630e6, image: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png" };
  const solBase: Pool = { chain: "base", pair: "0xpool", base: SOL_BASE, quote: WETH_BASE, usd: 61.5, liq: 5e5, cap: 23e6, named: true };
  {
    world({ pools: [solBase], coins: [SOLANA] });
    const [sol] = await withFigures([row("base", SOL_BASE.toLowerCase(), "0xpool", { coingeckoId: "base-bridged-sol-base", symbol: "SOL" })]);
    check("SOL on Base is worth all of Solana, at the price it trades at here", near(sol.priceUsd, 61.5) && near(sol.marketCapUsd, 596e6 * 61.5), sol);
    check("fully diluted, all there will ever be", near(sol.fdvUsd, 630e6 * 61.5), sol.fdvUsd);
    check("with no picture of its own it wears the coin's", sol.imageUrl === SOLANA.image, sol.imageUrl);
    check("the rest of the row is as it was", sol.symbol === "SOL" && sol.tokenAddress === SOL_BASE.toLowerCase(), sol);
    check("and it says it is read now", sol.live === true);
  }
  {
    world({ pools: [solBase], coins: "down" });
    const [sol] = await withFigures([row("base", SOL_BASE, "0xpool", { coingeckoId: "base-bridged-sol-base" })]);
    check("the coins did not answer: a carried copy has no market cap, never the part on Base", sol.marketCapUsd === null && sol.fdvUsd === null && near(sol.priceUsd, 61.5), sol);
    world({ pools: [{ ...solBase, base: "0xaero", cap: 72e6 }], coins: "down" });
    const [aero] = await withFigures([row("base", "0xaero", "0xpool", { coingeckoId: "aerodrome-finance" })]);
    check("a coin of this chain keeps the feed's own", aero.marketCapUsd === 72e6, aero);
  }

  // ── A pool somebody made ──
  {
    world({
      pools: [
        { chain: "solana", pair: "fake", base: HYPE, quote: MM, usd: 659_429, liq: 15.4e6, cap: 2e9, named: false },
        { chain: "solana", pair: "real", base: HYPE, quote: SOL, usd: 70.5, liq: 36_000, cap: 9e5, named: true },
      ],
      coins: [{ id: "hyperliquid", circulating_supply: 235e6 }],
    });
    const [hype] = await withFigures([row("solana", HYPE, "fake", { coingeckoId: "wormhole-bridged-hype", priceUsd: 659_429 })]);
    check("HYPE is priced by its real pool", near(hype.priceUsd, 70.5) && near(hype.marketCapUsd, 235e6 * 70.5), hype);
    check("and it is that pool the row names", hype.pairAddress === "real", hype.pairAddress);
  }

  // ── A token off its bonding curve ──
  {
    world({
      pools: [
        { chain: "solana", pair: "curve", base: MEME, quote: SOL, usd: 0.00001, liq: 0, cap: 10_000 },
        { chain: "solana", pair: "after", base: MEME, quote: SOL, usd: 0.0005, liq: 80_000, cap: 500_000, named: true },
      ],
    });
    const [t] = await withFigures([row("solana", MEME, "curve")]);
    check("it reads its market, not the curve's last price", near(t.priceUsd, 0.0005) && t.marketCapUsd === 500_000, t);
  }

  // ── A stock ──
  {
    world({ pools: [{ chain: "base", pair: "0xs", base: SNDKc, quote: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", usd: 692, liq: 1e6, cap: 25e6, named: true }] });
    const [s] = await withFigures([row("base", SNDKc, "0xs", { imageUrl: "https://cdn.dexscreener.com/cms/images/x" })]);
    const sandisk = companyOf("SNDK")!;
    check("SanDisk's price is one share's, though its token is eight", near(s.priceUsd, 86.5), s);
    check("its market cap is its company's", near(s.marketCapUsd, companyCap(sandisk, 86.5)) && s.marketCapUsd! > 9e10, s);
    check("its picture is its company's logo", s.imageUrl === sandisk.logo, s.imageUrl);
  }

  // ── No answer, and nothing to answer ──
  {
    world({ pools: [solBase], feed: "down" });
    const [t] = await withFigures([row("solana", MEME, "curve", { priceUsd: 0.5, marketCapUsd: 700 })]);
    check("the feed is down: the row's own figures, and it says so", t.priceUsd === 0.5 && t.marketCapUsd === 700 && t.live === false, t);
    const [s] = await withFigures([row("base", SNDKc, "0xs", { priceUsd: 692, marketCapUsd: 25e6 })]);
    check("a stock's stored price is still told per share, and its company's cap from it", near(s.priceUsd, 86.5) && s.marketCapUsd! > 9e10, s);
    world({ pools: [], feed: "by token only" });
    const [u] = await withFigures([row("solana", MEME, "curve", { priceUsd: 0.5 })]);
    check("half an answer is none", u.priceUsd === 0.5 && u.live === false, u);
    world({ pools: [] });
    const [gone] = await withFigures([row("solana", MEME, "curve", { priceUsd: 0.5, marketCapUsd: 700, volume24hUsd: 9_000 })]);
    check("a token that trades nowhere has no figures, never a zero", gone.priceUsd === null && gone.marketCapUsd === null && gone.volume24hUsd === null && gone.live === true, gone);
  }
  {
    world({ pools: [] });
    check("no rows, no calls", (await withFigures([])).length === 0 && asked.length === 0, asked);
    const many = Array.from({ length: 61 }, (_, i) => row("solana", `Token${String(i).padStart(3, "0")}`, `pool${i}`));
    await withFigures(many);
    check("thirty to a call, by name and by pool", asked.length === 6, asked.length);
    const before = [...asked].sort();
    asked = [];
    await withFigures([...many].reverse());
    check("the same calls whatever order the rows come in, so one answer serves all", JSON.stringify([...asked].sort()) === JSON.stringify(before));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
