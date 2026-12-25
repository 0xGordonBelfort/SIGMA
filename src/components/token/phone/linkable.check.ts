// Self-check for the search that links a token (linkable.ts).
// Run:
//   npx tsx src/components/token/phone/linkable.check.ts
// Pure: fetches nothing, stores nothing.
import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { EVM_STOCK_TOKENS, allSpotEquities } from "@/lib/stocks/spotEquities";
import { evmStocks, foundLaunch, foundRow, linkable, tokenId, type Found, type Lists } from "./linkable";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  if (ok) passed += 1;
  else {
    failed += 1;
    console.error(`FAIL  ${name}`, got ?? "");
  }
}

const row = (over: Partial<BoardToken> & Pick<BoardToken, "chain" | "tokenAddress" | "symbol">): BoardToken => ({
  key: `${over.chain}:${over.tokenAddress}`,
  chainLabel: "",
  name: over.symbol,
  imageUrl: null,
  dexUrl: null,
  priceUsd: 1,
  marketCapUsd: 1_000_000,
  volume24hUsd: 1_000,
  liquidityUsd: null,
  change24hPct: null,
  pairCreatedAt: null,
  sample: false,
  ...over,
});

const MARKS = new Map(EVM_STOCK_TOKENS.map((s) => [s.address as string, { priceUsd: 13.1, change24hPct: -0.33, marketCapUsd: 232_832 }]));
const nvdaOnBase = EVM_STOCK_TOKENS.find((s) => s.symbol === "NVDAc")!;
const cat = row({ chain: "bsc", tokenAddress: "0xAAaaAAaaAAaaAAaaAAaaAAaaAAaaAAaaAAaaAAaa", symbol: "CAT", volume24hUsd: 9_000 });
const smallCat = row({ chain: "base", tokenAddress: "0xBBbbBBbbBBbbBBbbBBbbBBbbBBbbBBbbBBbbBBbb", symbol: "CAT", marketCapUsd: 10, volume24hUsd: 5 });
const goat = row({ chain: "solana", tokenAddress: "GoaT1111111111111111111111111111111111111111", symbol: "GOAT", volume24hUsd: 4_000 });
const nvda = row({ chain: "base", tokenAddress: nvdaOnBase.address, symbol: "NVDAc", name: "NVIDIA", priceUsd: 141, volume24hUsd: 7_000 });
const launch = foundLaunch({ ...goat, name: "Goatseus Maximus" }, { mint: goat.tokenAddress } as never);
const lists: Lists = {
  launches: [launch],
  stocks: [],
  board: [...[goat, cat, nvda].map((r) => foundRow(r)), ...evmStocks(MARKS)],
  every: [goat, cat, nvda, smallCat].map((r) => foundRow(r)),
};
const names = (found: Found[]) => found.map((f) => `${f.row.symbol}@${f.row.chain}`);

const all = linkable("", lists);
check("nothing typed: what traded most first, one row a token", names(all).slice(0, 3).join() === "CAT@bsc,NVDAc@base,GOAT@solana" && new Set(all.map((f) => tokenId({ chain: f.row.chain, address: f.row.tokenAddress }))).size === all.length, names(all));
check("a launch stands before the feed's copy of it", all.find((f) => f.row.symbol === "GOAT") === launch);
check("a launch opens as itself", launch.open().launch.mint === goat.tokenAddress && Object.keys(launch.open().opts).length === 0);
check("the feed's row of a stock stands before the registry's", linkable("nvda", lists).filter((f) => f.row.chain === "base")[0]?.row.priceUsd === 141);
check("a stock reads its price, a token its market cap", all.every((f) => (f.figure === "price") === EVM_STOCK_TOKENS.some((s) => s.address === f.row.tokenAddress)));
check("...a Solana one too", foundRow(row({ chain: "solana", tokenAddress: allSpotEquities()[0].mint, symbol: "X" })).figure === "price");
const bb = linkable("blackberry", lists)[0];
check("a stock the feed has no row for is found, at its price", bb?.row.symbol === "BB" && bb.row.priceUsd === 13.1 && bb.open().launch.priceUsd === 13.1, bb?.row);
check("...and is there with no price while they are being read", evmStocks("loading").length === EVM_STOCK_TOKENS.length && evmStocks("loading").every((f) => f.row.priceUsd === null));
check("a pasted address finds the token its ticker is folded behind", names(linkable(smallCat.tokenAddress.toLowerCase(), lists))[0] === "CAT@base", names(linkable(smallCat.tokenAddress.toLowerCase(), lists)));
check("no such token: nothing", linkable("zzzznotatoken", lists).length === 0);
check("BNB is one chain by either name, an EVM address one token in any case", tokenId({ chain: "bnb", address: "0xAB" }) === tokenId({ chain: "bsc", address: "0xab" }));
check("...and a Solana address is not", tokenId({ chain: "solana", address: "Ab" }) !== tokenId({ chain: "solana", address: "ab" }));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
