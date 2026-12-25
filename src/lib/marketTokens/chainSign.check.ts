// npx tsx src/lib/marketTokens/chainSign.check.ts

import { readFileSync } from "node:fs";
import { allSpotEquities, EVM_STOCK_TOKENS } from "@/lib/stocks/spotEquities";
import { chainSign, NETWORK_COINS } from "./chainSign";

let failed = 0;
const check = (what: string, ok: boolean) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed += 1;
};

// A token wears the chain it trades on.
for (const [chain, sign] of [["solana", "solana"], ["robinhood", "robinhood"], ["base", "base"], ["bsc", "bnb"], ["bnb", "bnb"], ["ethereum", "ethereum"], ["hyperevm", "hyperevm"]] as const)
  check(`a token on ${chain} wears ${sign}`, chainSign({ chain, ticker: "PEPE", address: "x" }) === sign);
check("a chain nobody knows wears nothing", chainSign({ chain: "tron", ticker: "PEPE" }) === null && chainSign({ chain: null, ticker: "PEPE" }) === null);

// A network's own coin wears none, on any chain.
check("SOL on Base wears nothing", chainSign({ chain: "base", ticker: "SOL", address: "0x311935Cd80B76769bF2ecC9D8Ab7635b2139cf82" }) === null);
check("SOL, ETH, BNB, HYPE and BTC wear nothing at home", ["SOL", "WETH", "ETH", "BNB", "WBNB", "HYPE", "BTC", "cbBTC", "$SOL"].every((ticker) => chainSign({ chain: "solana", ticker }) === null));
check("a token named after one is not one", chainSign({ chain: "solana", ticker: "SOLC" }) === "solana" && chainSign({ chain: "robinhood", ticker: "ETHCH" }) === "robinhood");

// Every stock wears Robinhood.
check("every Solana stock wears Robinhood", allSpotEquities().every((e) => chainSign({ chain: "solana", ticker: e.symbol, address: e.mint }) === "robinhood"));
check("every EVM stock wears Robinhood", EVM_STOCK_TOKENS.every((t) => chainSign({ chain: t.chain, ticker: t.symbol, address: t.address }) === "robinhood"));
check("a stock thesis wears Robinhood", chainSign({ chain: "solana", ticker: "NVDAx", assetClass: "STOCK" }) === "robinhood");

// Every perp wears Hyperliquid, a network's coin too.
check("SOL's perp wears Hyperliquid", chainSign({ chain: "hyperevm", ticker: "SOL-PERP", assetClass: "PERP" }) === "hyperevm" && chainSign({ chain: null, ticker: "SOL", assetClass: "PERP" }) === "hyperevm");
check("a stock's perp wears Hyperliquid", chainSign({ chain: null, ticker: "NVDA", assetClass: "PERP" }) === "hyperevm");

// A collection wears the chain it is on, whatever it is called.
check("an NFT collection called SOL wears its chain", chainSign({ chain: "robinhood", ticker: "SOL", assetClass: "NFT" }) === "robinhood");

// The DEX page's list and this one are the same list.
const dex = readFileSync("src/components/launchpad/DexScreener.tsx", "utf8");
const list = dex.match(/const CHAIN_LOGO_MAJORS = new Set\(\[([\s\S]*?)\]\)/)?.[1].match(/"([^"]+)"/g)?.map((t) => t.slice(1, -1)) ?? [];
check("the DEX page's majors are the same coins", list.length === NETWORK_COINS.size && list.every((t) => NETWORK_COINS.has(t)));

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
