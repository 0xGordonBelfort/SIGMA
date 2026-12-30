// The price check before a stock trade: what passes, what does not, and what
// the readers make of each source's own answer.
//
// Nothing leaves the machine. The numbers are real ones: the night of
// 2026-12-29, the pushed BOT pool of 20 December, SanDisk's split of 20
// November. The answers have the shapes the sources really sent.
//
// Run: npx tsx src/lib/stocks/stockCheck.check.ts

import { createRequire } from "node:module";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, multicall3Abi, toFunctionSelector } from "viem";
import { EVM_STOCK_TOKENS, allSpotEquities, companyFor } from "@/lib/stocks/spotEquities";
import type { StockSide, StockSource, StockSourceKind, StockVerdict } from "./stockCheck";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

// A server module; the marker that says so is set aside to load it.
const load = createRequire(__filename);
const marker = load.resolve("server-only");
load.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} } as unknown as NodeJS.Module;
type Checker = typeof import("./stockCheck");
/** As a server that has just started has it: nothing kept. */
function fresh(): Checker {
  for (const m of ["./stockCheck", "@/lib/stocks/stockPrices", "@/lib/stocks/stockShares"]) delete load.cache[load.resolve(m)];
  return load("./stockCheck") as Checker;
}
const { judgeStockPrice, routePerShareUsd, stockSourceNames, bookMiddle, isWeekend } = fresh();

const NIGHT = Date.parse("2026-12-29T06:15:00Z"); // Tuesday, 1:15 a.m. in New York
const SATURDAY = Date.parse("2026-12-26T17:00:00Z");
const HOUR = 3_600_000;

const from = (name: string, kind: StockSourceKind) => (perShareUsd: number, ageMs = 1_000): StockSource => ({ name, kind, perShareUsd, ageMs });
const hyperliquid = from("Hyperliquid", "venue");
const chainlink = from("Chainlink", "feed");
const sister = from("Chain4663", "sister");
const coingecko = from("CoinGecko", "sister");
const share = from("Company", "company");
const pools = from("Pools", "pool");

const judge = (side: StockSide, route: number, sources: StockSource[], now = NIGHT, holiday?: boolean) =>
  judgeStockPrice({ side, routePerShareUsd: route, sources, now, holiday });
const buy = (route: number, sources: StockSource[], now?: number, holiday?: boolean) => judge("buy", route, sources, now, holiday);
const sell = (route: number, sources: StockSource[], now?: number, holiday?: boolean) => judge("sell", route, sources, now, holiday);
const passes = (what: string, v: StockVerdict) => check(what, v.ok, v);
const refused = (what: string, v: StockVerdict, reason: string) => check(`${what} → ${reason}`, !v.ok && v.reason === reason, v);

console.log("\nan ordinary night: NVIDIA, five sources");
const nvidia = [hyperliquid(142.575), chainlink(142.09, 7.3 * HOUR), sister(142.352), coingecko(142.52), share(142.489), pools(142.528)];
passes("bought at the market", buy(142.55, nvidia));
passes("sold at the market", sell(142.3, nvidia));
const night = buy(142.55, nvidia);
check("held against all five, and not against our own pools", night.ok && night.against.names.join() === "Hyperliquid,Chainlink,Chain4663,CoinGecko,Company", night);
check("the middle one is the price", night.ok && night.against.perShareUsd === 142.489, night);
passes("4.9% above the market", buy(142.489 * 1.049, nvidia));
refused("5.1% above the market", buy(142.489 * 1.051, nvidia), "TOO_FAR");
passes("sold 4.9% below", sell(142.489 * 0.951, nvidia));
refused("sold 5.1% below", sell(142.489 * 0.949, nvidia), "TOO_FAR");
passes("bought 6.9% below the market: a better price is no reason to refuse", buy(142.489 * 0.931, nvidia));
passes("sold 6.9% above it", sell(142.489 * 1.069, nvidia));

console.log("\nthe room left for the fill");
for (const [side, route] of [["buy", 142.55], ["buy", 147], ["sell", 142.3], ["sell", 138]] as const) {
  const v = judge(side, route, nvidia);
  const worst = v.ok ? (side === "buy" ? route / (1 - v.against.roomBps / 10_000) : route * (1 - v.against.roomBps / 10_000)) / v.against.perShareUsd - 1 : NaN;
  check(`${side} at ${route}: the worst fill is ${(worst * 100).toFixed(2)}% off`, Math.abs(worst) <= 0.05 && Math.abs(worst) > 0.0499, v);
}
const tight = buy(142.489 * 1.0499, nvidia);
check("a quote at the limit still leaves half a percent", tight.ok && tight.against.roomBps === 50, tight);

console.log("\nshares and raw tokens: SanDisk's token is eight shares");
const sandisk = [hyperliquid(88.0), chainlink(88.288, 3.8 * HOUR), sister(87.688), coingecko(88.0), share(87.982), pools(88.131)];
// $500 bought 0.7086 raw tokens (8 decimals).
const perShare = (sharesPerToken: number) => routePerShareUsd({ usd: 500, tokensRaw: BigInt(70_860_000), decimals: 8, sharesPerToken });
check("$500 for 0.7086 tokens is $88.20 a share", Math.abs(perShare(8) - 88.2) < 0.01, perShare(8));
passes("bought, counted in shares", buy(perShare(8), sandisk));
refused("the eight forgotten, a purchase", buy(perShare(1), sandisk), "TOO_FAR");
refused("the eight forgotten, a sale", sell(perShare(1), sandisk), "TOO_GOOD");
refused("the eight used twice, a purchase", buy(perShare(64), sandisk), "TOO_GOOD");
refused("the eight used twice, a sale", sell(perShare(64), sandisk), "TOO_FAR");
const strategy = [hyperliquid(98.819), chainlink(98.705, 9.6 * HOUR), share(98.67), pools(98.88)];
for (const side of ["buy", "sell"] as const) {
  check(`STRCX's 1.1194 forgotten, a ${side}`, !judge(side, 98.98 * 1.1194, strategy).ok);
  check(`STRCX's 1.1194 used twice, a ${side}`, !judge(side, 98.98 / 1.1194, strategy).ok);
}

console.log("\na pushed pool: BOT, Sunday 20 December, 1 a.m.: $73,121 traded in a $98,000 pool");
const botNight = Date.parse("2026-12-20T06:59:00Z");
const bot = [hyperliquid(23.784), share(23.72), pools(25.703)];
refused("a purchase at the pushed price", buy(25.75, bot, botNight), "TOO_FAR");
passes("a sale into it, 7% above the market", sell(25.4, bot, botNight));
refused("the same on a weekday", buy(25.75, [hyperliquid(23.784), coingecko(23.79), share(23.72), pools(25.703)]), "TOO_FAR");
refused("nobody but the pool itself", buy(25.75, [pools(25.703)]), "NO_SOURCE");
refused("the pool against one lone source", buy(25.75, [share(23.72), pools(25.703)]), "SOURCES_DIFFER");
refused("two names for the pool do not make a witness", buy(25.75, [pools(25.703), from("DexScreener", "pool")(25.71)]), "NO_SOURCE");

console.log("\na dead source: NVIDIA's market on a venue that closed still says 207");
const dead = [hyperliquid(207), chainlink(142.09, 7.3 * HOUR), sister(142.352), share(142.489), pools(142.528)];
passes("three others outvote it", buy(142.55, dead));
const out = buy(142.55, dead);
check("and it is not named", out.ok && !out.against.names.includes("Hyperliquid"), out);
refused("a purchase at the dead price", buy(207, dead), "TOO_FAR");
refused("against one honest source nobody wins", buy(142.55, [hyperliquid(207), share(142.489), pools(142.528)]), "SOURCES_DIFFER");
passes("the last answer of a silent venue, 50 seconds old", buy(142.55, [hyperliquid(142.5, 50_000), share(142.489)]));
const late = buy(142.55, [hyperliquid(150, 70_000), share(142.489), pools(142.528)]);
check("70 seconds old: no longer heard", late.ok && late.against.names.join() === "Company", late);
const lateFeed = buy(142.55, [chainlink(130, 27 * HOUR), sister(142.352), share(142.489)]);
check("a feed that missed its daily write on a weekday: not heard", lateFeed.ok && lateFeed.against.names.join() === "Chain4663,Company", lateFeed);

console.log("\nanother issuer's token confirms, and never decides against a first-hand source");
const lulu = [sister(96.79), share(91.65), pools(91.6)]; // Friday 18 December, noon
passes("Lululemon: a small pool there 5.6% off, the share price stands", buy(92.1, lulu));
refused("and nobody confirms it, so 3% is the most", buy(94.6, lulu), "TOO_FAR");
refused("both small pools pushed by 10% at once", buy(101, [sister(100.8), share(91.65), pools(100.8)]), "SOURCES_DIFFER");
refused("the same on a Saturday", buy(101, [sister(100.8), share(91.65), pools(100.8)], SATURDAY), "SOURCES_DIFFER");
passes("on a Saturday it confirms the last share price", buy(95, [sister(92.4), share(91.65), pools(91.6)], SATURDAY));
passes("or leaves it standing alone", buy(92.1, lulu, SATURDAY));
const confirmed = buy(100.5, [share(100), sister(102.9)]);
check("it does not move the price: 100, not 101.45", confirmed.ok && confirmed.against.perShareUsd === 100 && confirmed.against.names.length === 2, confirmed);
refused("alone it is nobody", buy(94.9, [sister(94.87), pools(94.2)]), "NO_SOURCE");
const sisters = buy(3.8, [sister(3.8), coingecko(3.76), share(3.6)], SATURDAY);
check("two of them on a Saturday are a price", sisters.ok && Math.abs(sisters.against.perShareUsd - 3.78) < 1e-9, sisters);
passes("on a Saturday Hyperliquid decides against one of them", buy(104.3, [hyperliquid(104), sister(108.4), share(100.1), pools(104.2)], SATURDAY));

console.log("\na weekend: Chainlink and the share price stand still at 100, the market has gone to 104");
const asleep = [chainlink(100, 46 * HOUR), share(100.1)];
const awake = [hyperliquid(104), coingecko(104.1)];
passes("bought where the market is now", buy(104.3, [...asleep, ...awake, pools(104.2)], SATURDAY));
refused("sold near the old price", sell(98.7, [...asleep, ...awake, pools(98.9)], SATURDAY), "TOO_FAR");
refused("the same four on a Tuesday: two against two", buy(104.3, [chainlink(100), share(100.1), ...awake, pools(104.2)]), "SOURCES_DIFFER");
passes("one that is awake, the last share price 4% behind it", buy(104.3, [...asleep, hyperliquid(104), pools(104.2)], SATURDAY));
refused("one that is awake, 6% away from it", buy(106.3, [...asleep, hyperliquid(106), pools(106.2)], SATURDAY), "SOURCES_DIFFER");
passes("two that are awake need no old price", buy(112.4, [...asleep, hyperliquid(112), sister(111.6), pools(112.2)], SATURDAY));
passes("nothing but the last share price, and a pool that stayed there", buy(100.9, [share(100.1), pools(100.6)], SATURDAY));
refused("nothing but the last share price, and a pool that left", buy(104.3, [share(100.1), pools(104.2)], SATURDAY), "SOURCES_DIFFER");
const christmas = Date.parse("2026-12-25T17:00:00Z"); // a Friday
const holiday = [chainlink(100, 20 * HOUR), share(100.1), ...awake];
passes("Christmas Day, told by the silent feeds", buy(104.3, holiday, christmas, true));
refused("the same Friday, nobody told", buy(104.3, holiday, christmas), "SOURCES_DIFFER");
refused("a feed five days old is dropped even then", buy(100.2, [chainlink(100, 121 * HOUR)], SATURDAY), "NO_SOURCE");
for (const [when, utc, rest] of [
  ["Friday 19:59", "2026-12-19T00:59:00Z", false], ["Friday 20:00", "2026-12-19T01:00:00Z", true], ["Sunday 19:59", "2026-12-21T00:59:00Z", true],
  ["Sunday 20:00", "2026-12-21T01:00:00Z", false], ["Sunday 19:59 in July", "2026-07-19T23:59:00Z", true], ["Sunday 20:00 in July", "2026-07-20T00:00:00Z", false],
] as const) check(`${when} in New York: the exchanges ${rest ? "rest" : "are open"}`, isWeekend(Date.parse(utc)) === rest);

console.log("\na split: SanDisk, eight for one, 19 and 20 November");
const eve = Date.parse("2026-11-20T01:30:00Z"); // Thursday 20:30: Hyperliquid has switched, the rest has not
const before = [hyperliquid(92.58), chainlink(736.42, 0.7 * HOUR), sister(735.1), share(736.4), pools(737)];
passes("the token still one share: bought at 738", buy(738, before, eve));
refused("the token already eight: bought at 92.3", buy(92.3, before, eve), "TOO_GOOD");
refused("the token already eight: sold at 92.1", sell(92.1, before, eve), "TOO_FAR");
refused("half of them switched", buy(92.3, [hyperliquid(92.58), coingecko(92.4), chainlink(736.42), share(736.4), pools(92.2)], eve), "SOURCES_DIFFER");
passes("all of them switched", buy(84.9, [hyperliquid(84.7), chainlink(677.92 / 8), sister(84.6), pools(84.8)], Date.parse("2026-11-20T15:16:00Z")));

console.log("\nhow votes are counted");
refused("Chainlink on two networks is one source", buy(150.2, [chainlink(142.1), chainlink(142), hyperliquid(150), pools(150.1)]), "SOURCES_DIFFER");
const twice = buy(142.2, [chainlink(130, 20 * HOUR), chainlink(142, HOUR), hyperliquid(142.1)]);
check("and the one written last counts", twice.ok && twice.against.perShareUsd === 142.05, twice);
refused("two that agree, between two that are wild each their own way", buy(100.1, [hyperliquid(95), chainlink(100), sister(100.2), share(105)]), "SOURCES_DIFFER");
passes("two that are 2.9% apart agree", buy(101.5, [hyperliquid(100), share(102.9)]));
refused("two that are 3.2% apart do not", buy(101.5, [hyperliquid(100), share(103.2)]), "SOURCES_DIFFER");
passes("one lone source, 2.9% above it", buy(33.33 * 1.029, [share(33.33), pools(33.24)]));
refused("one lone source, 3.1% above it", buy(33.33 * 1.031, [share(33.33), pools(33.24)]), "TOO_FAR");
passes("one lone source and no word from our pools", buy(33.4, [share(33.33)]));
refused("nobody", buy(142.5, []), "NO_SOURCE");
refused("nonsense only", buy(142.5, [hyperliquid(NaN), chainlink(0), sister(-142), share(Infinity)]), "NO_SOURCE");
refused("a price from the future", buy(142.5, [hyperliquid(142.5, -11 * 60_000)]), "NO_SOURCE");
passes("a clock two seconds ahead", buy(142.5, [hyperliquid(142.5, -2_000), share(142.489)]));
for (const bad of [NaN, 0, -1, Infinity]) refused(`a route priced ${bad}`, buy(bad, nvidia), "NO_ROUTE_PRICE");

// Three to five honest sources and one that is anything at all.
let seed = 20261229;
const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
let stopped = 0;
let let_in = 0;
for (let i = 0; i < 5_000; i++) {
  const usd = 1 + random() * 1_000;
  const honest = [hyperliquid, chainlink, sister, coingecko, share].slice(0, 3 + Math.floor(random() * 3)).map((s) => s(usd * (0.993 + random() * 0.014)));
  const wild = Math.floor(random() * honest.length);
  honest[wild] = { ...honest[wild], perShareUsd: usd * Math.exp((random() - 0.5) * 8) };
  const side = random() < 0.5 ? "buy" : "sell";
  if (!judge(side, usd * (side === "buy" ? 1.01 : 0.99), honest).ok) stopped++;
  if (judge(side, usd * (side === "buy" ? 1.08 : 0.92), honest).ok) let_in++;
}
check("5,000 random markets with one wild source: every honest trade passes", stopped === 0, stopped);
check("and no trade 8% off does", let_in === 0, let_in);

console.log("\nevery stock we sell has someone to ask");
const tickers = [...new Set([...allSpotEquities().map((e) => companyFor("solana", e.mint)?.ticker), ...EVM_STOCK_TOKENS.map((t) => companyFor(t.chain, t.address)?.ticker)])];
check("every one is a known company", tickers.every((t) => !!t), tickers);
const count = (n: number) => tickers.filter((t) => stockSourceNames(t!).length === n).sort().join(" ");
check("none has nobody", count(0) === "", count(0));
check("these eight have the share price alone", count(1) === "DFDV DNUT GRND HTZ MGM NKE SPHR VIDA", count(1));

// ── THE READERS ──

type Reply = { status?: number; body?: unknown; after?: number } | "down" | "silent";
let asked: string[] = [];
const clock = Date.now;
/** From here on it is this moment, whatever day the check is run on. */
function itIs(moment: number) {
  const skew = moment - clock();
  Date.now = () => clock() + skew;
}
/** The internet, as `say` has it. */
function world(say: (url: string, body: string) => Reply) {
  asked = [];
  globalThis.fetch = ((input: unknown, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    asked.push(url);
    const r = say(url, body);
    if (r === "down") return Promise.reject(new Error("no connection"));
    if (r === "silent") return new Promise((_, stop) => init?.signal?.addEventListener("abort", () => stop(new Error("timed out"))));
    const reply = new Response(JSON.stringify(r.body ?? null), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
    return new Promise((done) => setTimeout(() => done(reply), r.after ?? 0));
  }) as typeof fetch;
}

const ROUND = toFunctionSelector("latestRoundData()");
/** Both networks: `feeds` in dollars per token, `counts` in shares per token. */
function nodes(body: string, feeds: Record<string, [number, number]>, counts: Record<string, number>): Reply {
  const rpc = JSON.parse(body) as { id: number; params: [{ data: `0x${string}` }] };
  const { args } = decodeFunctionData({ abi: multicall3Abi, data: rpc.params[0].data });
  const result = (args as readonly [readonly { target: string; callData: string }[]])[0].map((c) => {
    const to = c.target.toLowerCase();
    if (!c.callData.startsWith(ROUND)) return { success: true, returnData: encodeAbiParameters([{ type: "uint256" }], [BigInt(Math.round((counts[to] ?? 1) * 1e6)) * BigInt(1e12)]) };
    const f = feeds[to];
    if (!f) return { success: false, returnData: "0x" as const };
    const at = BigInt(Math.floor((Date.now() - f[1]) / 1000));
    return {
      success: true,
      returnData: encodeAbiParameters(["uint80", "int256", "uint256", "uint256", "uint80"].map((type) => ({ type })), [BigInt(9), BigInt(Math.round(f[0] * 1e8)), at, at, BigInt(9)]),
    };
  });
  return { body: { jsonrpc: "2.0", id: rpc.id, result: encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result }) } };
}
const mintOf = (symbol: string) => allSpotEquities().find((e) => e.symbol === symbol)!.mint;
const evmOf = (symbol: string, chain: string) => EVM_STOCK_TOKENS.find((t) => t.symbol === symbol && t.chain === chain)!.address;
const RH_SNDK = "0xb90a19ff0af67f7779aff50a882a9cff42446400";
const RH_SNDK_FEED = "0xfb133fa4b7b385802b693a293606682df47109a3";
const RH_AAPL_FEED = "0x6b22a786baa607d76728168703a39ea9c99f2cd0";
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const book = (bid: number, ask: number, size: number) => ({ coin: "xyz:SNDK", time: Date.now() - 400, levels: [[{ px: String(bid), sz: String(size), n: 1 }], [{ px: String(ask), sz: String(size), n: 1 }]] });
const pair = (base: string, quote: string, usd: number, liquidity: number) => ({ baseToken: { address: base }, quoteToken: { address: quote }, pairAddress: "x", priceUsd: String(usd), liquidity: { usd: liquidity } });

/** SanDisk's feed wrote `feedAge` ago, Apple's `othersAge` ago. */
const sandiskNight = (feedAge = 3.8 * HOUR, othersAge = HOUR / 6) => (url: string, body: string): Reply => {
  if (url.includes("hyperliquid.xyz")) return { body: book(87.99, 88.01, 900) };
  if (url.includes("dexscreener.com/tokens/v1/robinhood"))
    return { body: [pair(RH_SNDK, "0xbad0000000000000000000000000000000000bad", 9_999, 9e9), pair(RH_SNDK, USDG, 701.5, 155_369), pair(RH_SNDK, USDG, 640, 900)] };
  if (url.includes("dexscreener.com")) return { body: [pair(mintOf("SNDK"), USDC, 705.05, 67_063)] };
  if (url.includes("coingecko.com")) return { body: { "sandisk-bstocks-tokenized-stock": { usd: 88, usd_24h_vol: 24_228_810, last_updated_at: Math.floor(Date.now() / 1000) - 12 } } };
  if (url.includes("jup.ag")) return { body: { [mintOf("SNDK")]: { usdPrice: 88.13, stockData: { id: "backpack", price: 87.982, updatedAt: new Date().toISOString() } } } };
  if (body.includes("eth_call")) return nodes(body, { [RH_SNDK_FEED]: [706.3, feedAge], [RH_AAPL_FEED]: [343.2, othersAge] }, { [RH_SNDK]: 8 });
  return "down";
};

async function readers() {
  console.log("\nthe readers: SanDisk, everybody answers");
  itIs(NIGHT);
  world(sandiskNight());
  let c = fresh();
  let r = await c.readStockSources("solana", mintOf("SNDK"));
  const usd = (name: string) => r.sources.find((s) => s.name === name)?.perShareUsd ?? NaN;
  check("all six", r.sources.map((s) => s.name).sort().join() === "Chain4663,Chainlink,CoinGecko,Company,Hyperliquid,Pools", r.sources);
  check("Chainlink's 706.30 for a token is 88.29 a share", Math.abs(usd("Chainlink") - 88.2875) < 1e-6, usd("Chainlink"));
  check("701.50 for a token of chain 4663 is 87.69 a share, and not the deep pool of an unknown coin", Math.abs(usd("Chain4663") - 87.6875) < 1e-6, usd("Chain4663"));
  check("our pools' 705.05 is 88.13 a share", Math.abs(usd("Pools") - 88.13125) < 1e-4, usd("Pools"));
  check("Hyperliquid: the middle of the book", Math.abs(usd("Hyperliquid") - 88) < 1e-9, usd("Hyperliquid"));
  const age = (name: string) => r.sources.find((s) => s.name === name)?.ageMs ?? NaN;
  check("each as old as it says itself", age("Chainlink") >= 3.8 * HOUR - 1 && age("Hyperliquid") >= 400 && age("CoinGecko") >= 12_000 && age("Company") < 5_000, r.sources);
  check("no holiday: SanDisk's feed is silent, Apple's is not", !r.holiday, r);
  const first = asked.length;
  await Promise.all([c.readStockSources("solana", mintOf("SNDK")), c.readStockSources("solana", mintOf("SNDK"))]);
  check("the next two trades ask nobody again", asked.length === first, asked.slice(first));
  const v = await c.checkStockPrice({ chain: "solana", address: mintOf("SNDK"), side: "buy", routePerShareUsd: 88.2 });
  check("read and judged in one call", v.ok && v.against.names.length === 5, v);

  world(() => "down");
  itIs(NIGHT + 50_000);
  const minute = await c.checkStockPrice({ chain: "solana", address: mintOf("SNDK"), side: "buy", routePerShareUsd: 88.2 });
  check("50 seconds later everybody is down: their last answers still count", minute.ok && minute.against.names.length === 5, minute);
  itIs(NIGHT + 11 * 60_000);
  const gone = await c.checkStockPrice({ chain: "solana", address: mintOf("SNDK"), side: "buy", routePerShareUsd: 88.2 });
  check("eleven minutes later only Chainlink's does", gone.ok && gone.against.names.join() === "Chainlink", gone);

  itIs(NIGHT);
  world((url, body) => (url.includes("hyperliquid.xyz") ? { body: book(87.99, 88.01, 900), after: 1_800 } : sandiskNight()(url, body)));
  c = fresh();
  r = await c.readStockSources("solana", mintOf("SNDK"));
  check("a slow venue is not waited for", !r.sources.some((s) => s.name === "Hyperliquid") && r.sources.length === 5, r.sources);
  await new Promise((done) => setTimeout(done, 600));
  r = await c.readStockSources("solana", mintOf("SNDK"));
  check("and its late answer serves the next trade", r.sources.some((s) => s.name === "Hyperliquid"), r.sources);

  world(sandiskNight(4 * HOUR));
  r = await fresh().readStockSources("base", evmOf("SNDKc", "base"));
  check("the same company's token on Base asks the same sources", ["Chainlink", "CoinGecko", "Company", "Hyperliquid", "Chain4663"].every((n) => r.sources.some((s) => s.name === n)), r.sources);

  console.log("\nthe readers: a stock bought on chain 4663 itself");
  world((url, body) => (url.includes("hyperliquid.xyz") ? { body: book(46.58, 46.6, 900) } : url.includes("dexscreener.com") ? { body: [pair(evmOf("CRCL", "robinhood"), USDG, 52, 1_600_000)] } : body.includes("eth_call") ? nodes(body, { "0x6652edf64ba3731c4f2d3ce821a0fb1f1f6b482a": [46.64, HOUR] }, {}) : "down"));
  r = await fresh().readStockSources("robinhood", evmOf("CRCL", "robinhood"));
  check("its pools are the trade's own and no witness", !r.sources.some((s) => s.name === "Chain4663") && r.sources.some((s) => s.name === "Pools" && s.kind === "pool"), r.sources);

  console.log("\nthe readers: what is not a price");
  check("a book 1.9% wide with $49 in it (Boeing, tonight)", bookMiddle([[{ px: "159.5", sz: "0.3" }], [{ px: "162.6", sz: "0.1" }]]) === null);
  check("a narrow book with $400 in it", bookMiddle([[{ px: "99.9", sz: "4" }], [{ px: "100.1", sz: "4" }]]) === null);
  check("a market that closed (Snap): an empty book", bookMiddle([[], []]) === null && bookMiddle(undefined) === null);
  world(sandiskNight(75 * HOUR, 74 * HOUR));
  r = await fresh().readStockSources("solana", mintOf("SNDK"));
  check("no feed written for 74 hours: a holiday", r.holiday, r);
  itIs(christmas);
  world((url, body) =>
    url.includes("jup.ag") ? { body: { [mintOf("SNDK")]: { stockData: { price: 88.2 } } } }
    : url.includes("hyperliquid.xyz") ? { body: book(91.6, 91.62, 900) }
    : url.includes("coingecko.com") ? { body: { "sandisk-bstocks-tokenized-stock": { usd: 91.7, usd_24h_vol: 9e6, last_updated_at: Math.floor(Date.now() / 1000) } } }
    : body.includes("eth_call") ? nodes(body, { [RH_SNDK_FEED]: [88.3 * 8, 20 * HOUR], [RH_AAPL_FEED]: [343.2, 19 * HOUR] }, { [RH_SNDK]: 8 })
    : "down");
  const feast = await fresh().checkStockPrice({ chain: "solana", address: mintOf("SNDK"), side: "buy", routePerShareUsd: 91.9 });
  check("on Christmas Day the two that are awake decide", feast.ok && feast.against.names.join() === "Hyperliquid,CoinGecko", feast);
  world((url) => (url.includes("jup.ag") ? { body: { [mintOf("SNDK")]: { stockData: { price: 88.2 } } } } : url.includes("hyperliquid.xyz") ? { body: book(91.6, 91.62, 900) } : "down"));
  const alone = await fresh().checkStockPrice({ chain: "solana", address: mintOf("SNDK"), side: "buy", routePerShareUsd: 91.9 });
  check("and when chain 4663 is down too, Hyperliquid, near the last share price", alone.ok && alone.against.names.join() === "Hyperliquid", alone);
  itIs(NIGHT);
  world((url, body) => (body.includes("eth_call") ? nodes(body, { [RH_SNDK_FEED]: [706.3, HOUR] }, { [RH_SNDK]: 0 }) : sandiskNight()(url, body)));
  r = await fresh().readStockSources("solana", mintOf("SNDK"));
  check("a token's price without its share count is left out", !r.sources.some((s) => s.name === "Chainlink" || s.name === "Chain4663"), r.sources);

  console.log("\nthe readers: nobody there");
  world(() => "down");
  c = fresh();
  r = await c.readStockSources("solana", mintOf("SNDK"));
  check("all down: nothing, no error, and nobody claims the exchanges are open", r.sources.length === 0 && r.holiday, r);
  world(() => ({ status: 429, body: { error: "too many" } }));
  r = await fresh().readStockSources("solana", mintOf("SNDK"));
  check("all refusing: the same", r.sources.length === 0, r);
  world(() => ({ body: "<html>" }));
  r = await fresh().readStockSources("solana", mintOf("SNDK"));
  check("all answering nonsense: the same", r.sources.length === 0, r);
  world(() => "silent");
  c = fresh();
  let t = performance.now();
  r = await c.readStockSources("solana", mintOf("SNDK"));
  t = Math.round(performance.now() - t);
  check(`all hanging: given up after ${t} ms`, r.sources.length === 0 && t < 1_800, t);
  const none = await c.checkStockPrice({ chain: "solana", address: mintOf("SNDK"), side: "sell", routePerShareUsd: 88 });
  check("and no trade", !none.ok && none.reason === "NO_SOURCE", none);
  r = await fresh().readStockSources("solana", "So11111111111111111111111111111111111111112");
  check("not a stock: nobody is asked", r.sources.length === 0);
}

const network = globalThis.fetch;
const warn = console.warn;
console.warn = () => {};
void readers()
  .catch((e) => check("the readers ran to the end", false, String(e)))
  .finally(() => {
    globalThis.fetch = network;
    console.warn = warn;
    Date.now = clock;
    console.log(`\n${passed} ok, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  });
