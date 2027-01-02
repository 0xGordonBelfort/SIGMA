// Run: npx tsx --tsconfig tsconfig.json src/components/feed/home/homeBanners.check.ts
import type { DexRow } from "@/components/launchpad/dexScreenerData";
import type { TerminalEntry } from "@/components/launchpad/terminalData";
import { bannerCoins } from "./bannerCoins";

let ok = 0;
let failed = 0;
const check = (name: string, good: boolean, said: unknown = "") => {
  if (good) ok += 1;
  else failed += 1;
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : `  ${JSON.stringify(said)}`}`);
};

const launch = (mint: string, marketCapUsd: number | null) => ({ launch: { mint, marketCapUsd, ticker: mint, name: mint } }) as unknown as TerminalEntry;
const row = (mint: string, cap: number, volume: number, o: { liquidity?: number; ticker?: string; name?: string } = {}) => {
  const ticker = o.ticker ?? mint.split(":")[1];
  return { launch: { mint, marketCapUsd: cap, ticker, name: o.name ?? ticker }, volumeUsd24h: volume, liquidityUsd: o.liquidity ?? 1e6 } as unknown as DexRow;
};
const show = (rail: TerminalEntry[], category: Parameters<typeof bannerCoins>[1], market: DexRow[]) => bannerCoins(rail, category, market, (r) => r as unknown as TerminalEntry).map((e) => e.launch.mint);
const many = (n: number, of: (i: number) => TerminalEntry) => Array.from({ length: n }, (_, i) => of(i));

const MARKET = [row("solana:small", 4e6, 10), row("solana:big", 9e9, 900), row("bsc:middle", 5e8, 500), row("solana:unknown", 0, 9_999)];

check("nobody has a price for any of ours: the most traded stand there, in the board's order", show([launch("e2e", 0), launch("test", null), launch("none", NaN)], "trending", MARKET).join() === "solana:big,bsc:middle,solana:small", show([launch("e2e", 0)], "trending", MARKET));
check("ours come first, as the rail ranks them", show([launch("b", 5), launch("x", 0), launch("a", 9)], "trending", MARKET).join() === "b,a,solana:big,bsc:middle,solana:small");
check("ten of ours leave no place for others", show(many(10, (i) => launch(`o${i}`, 1)), "trending", MARKET).length === 10);
check("and nine leave one", show(many(9, (i) => launch(`o${i}`, 1)), "trending", MARKET).at(-1) === "solana:big");
check("one of ours that the market lists too stands there once", show([launch("big", 9e9)], "trending", MARKET).join() === "big,bsc:middle,solana:small", show([launch("big", 9e9)], "trending", MARKET));
check("a pool with next to nothing in it comes last, whatever it says it traded", show([], "volume", [row("solana:fake", 1e6, 1e9, { liquidity: 12 }), ...MARKET]).join() === "solana:big,bsc:middle,solana:small,solana:fake");
check("a list of one kind of coin is not filled up with another kind", show([launch("gold", 5), launch("x", 0)], "golden", MARKET).join() === "gold");
check(
  "the networks' own coins lead every list, wrapped or not, and are no news; nor are the stocks",
  show([], "trending", [
    row("base:0x1", 4e8, 9e7, { ticker: "WETH", name: "Wrapped Ether" }),
    row("solana:btc", 5e9, 8e7, { ticker: "cbBTC", name: "Coinbase Wrapped BTC" }),
    row("base:0x2", 3e10, 7e7, { ticker: "SOL", name: "Solana" }),
    row("solana:Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", 3e12, 6e7, { ticker: "NVDAx", name: "NVIDIA xStock" }),
    ...MARKET,
  ]).join() === "solana:big,bsc:middle,solana:small"
);
check("one coin on two networks is one banner, where it is traded most", show([], "trending", [row("base:0x3", 1e9, 1, { ticker: "Pepe" }), row("ethereum:0x4", 1e9, 2, { ticker: "PEPE" })]).join() === "ethereum:0x4");
check("never more than ten", show([], "trending", Array.from({ length: 30 }, (_, i) => row(`solana:${i}`, 1, i))).length === 10);

console.log(`\n${ok} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
