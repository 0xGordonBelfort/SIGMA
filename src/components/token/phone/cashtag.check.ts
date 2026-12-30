// Self-check for "$TICKER" in a post (cashtag.ts, tagIndex.ts) and for the position in one
// (profile/phone/chartOf openedBy).
// Run:
//   npx tsx --tsconfig tsconfig.json src/components/token/phone/cashtag.check.ts
// Pure: fetches nothing, stores nothing.
import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import type { Held, Position, Trade } from "@/components/profile/phone/book";
import { openedBy, thesisOn } from "@/components/profile/phone/chartOf";
import { allSpotEquities } from "@/lib/stocks/spotEquities";
import { cashtags, isTicker, tagBeing, withSign, withTag } from "./cashtag";
import { foundLaunch, foundNfts, foundPerps, foundRow, type Found, type Lists } from "./linkable";
import { chartOfTag, offered, tagIndex } from "./tagIndex";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  if (ok) passed += 1;
  else {
    failed += 1;
    console.error(`FAIL  ${name}`, got ?? "");
  }
}

// ── what is a tag ──
const said = (text: string) => cashtags(text).map((c) => c.ticker).join();
for (const [text, want] of [
  ["$GOAT", "GOAT"],
  ["Adding $GOAT, $WIF and $nvda.", "GOAT,WIF,nvda"],
  ["($GOAT)", "GOAT"],
  ["$GOAT\n$WIF", "GOAT,WIF"],
  ["$GOAT $WIF", "GOAT,WIF"],
  ["$GOAT/$SOL", "GOAT,SOL"],
  ["out at $1.2M, not $50", ""],
  ["US$NVDA A$AP $$CASH $_x", ""],
  ["Long $BRK.B here", "BRK.B"],
  ["Sold $NVDA.So what", "NVDA"],
  ["Sold $NVDA.A new high", "NVDA.A"],
  ["$GOAT_2", ""],
  ["$ GOAT $", ""],
  ["$W3B", "W3B"],
  ["$猫", "猫"],
  [`$${"A".repeat(21)}`, ""],
] as const)
  check(`tags in ${JSON.stringify(text)}`, said(text) === want, said(text));
check("where its sign is", cashtags("so $GOAT")[0]?.at === 3 && cashtags("$GOAT")[0]?.at === 0);
check("what can be one", isTicker("GOAT") && isTicker("BRK.B") && !isTicker("HOUSE OF X") && !isTicker("") && !isTicker("2Z") && !isTicker("$GOAT"));

// ── writing one ──
const being = (marked: string) => {
  const caret = marked.indexOf("|");
  const b = tagBeing(marked.replace("|", ""), caret);
  return b && `${b.at}:${b.typed}`;
};
for (const [marked, want] of [
  ["$|", "0:"],
  ["so $GO|", "3:GO"],
  ["so $GO| and", "3:GO"],
  ["so $GO|AT", null],
  ["$GOAT |", null],
  ["$50|", null],
  ["A$|", null],
  ["$BRK.B|", "0:BRK.B"],
  ["$BRK.|", null],
  ["GOAT|", null],
] as const)
  check(`being written in ${JSON.stringify(marked)}`, being(marked) === want, being(marked));

const put = (marked: string, ticker: string) => {
  const caret = marked.indexOf("|");
  const text = marked.replace("|", "");
  const b = tagBeing(text, caret);
  const w = withTag(text, b!.at, caret, ticker);
  return `${w.text.slice(0, w.caret)}|${w.text.slice(w.caret)}`;
};
check("a tag is written out, with a space to go on from", put("so $go|", "GOAT") === "so $GOAT |", put("so $go|", "GOAT"));
check("no second space before what follows", put("so $go| and out", "GOAT") === "so $GOAT |and out", put("so $go| and out", "GOAT"));
check("nor before a line's end", put("$go|\nout", "GOAT") === "$GOAT\n|out", put("$go|\nout", "GOAT"));
check("a comma stays where it was", put("$go|, out", "GOAT") === "$GOAT |, out", put("$go|, out", "GOAT"));
const sign = (marked: string) => {
  const caret = marked.indexOf("|");
  const w = withSign(marked.replace("|", ""), caret);
  return `${w.text.slice(0, w.caret)}|${w.text.slice(w.caret)}`;
};
check("a sign on an empty page", sign("|") === "$|");
check("a sign after a word stands apart from it", sign("buying|") === "buying $|" && sign("buying |") === "buying $|", sign("buying|"));
check("one sign is enough", sign("buying $|") === "buying $|", sign("buying $|"));
check("every sign put in begins a tag", ["|", "a|", "a |", "$GOAT|", "(|", "a| b"].every((m) => being(sign(m)) !== null), ["|", "a|", "a |", "$GOAT|", "(|", "a| b"].map(sign));

// ── which chart it is on ──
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
const nvidia = allSpotEquities().find((s) => s.symbol === "NVDAX")!;
const share = foundRow(row({ chain: "solana", tokenAddress: nvidia.mint, symbol: "NVDAX", name: nvidia.name, volume24hUsd: null, marketCapUsd: 3_400_000_000_000 }));
const fakeNvidia = foundRow(row({ chain: "solana", tokenAddress: "Nvda111111111111111111111111111111111111111", symbol: "NVDA", volume24hUsd: 9_000_000 }));
const cat = foundRow(row({ chain: "bsc", tokenAddress: "0xAAaaAAaaAAaaAAaaAAaaAAaaAAaaAAaaAAaaAAaa", symbol: "CAT", volume24hUsd: 9_000 }));
const smallCat = foundRow(row({ chain: "base", tokenAddress: "0xBBbbBBbbBBbbBBbbBBbbBBbbBBbbBBbbBBbbBBbb", symbol: "$Cat", volume24hUsd: 5, marketCapUsd: 90_000_000 }));
const catalog = foundRow(row({ chain: "solana", tokenAddress: "CatA111111111111111111111111111111111111111", symbol: "CATALOG", marketCapUsd: 5_000_000_000 }));
const memeBtc = foundRow(row({ chain: "solana", tokenAddress: "Btc1111111111111111111111111111111111111111", symbol: "BTC", volume24hUsd: 70_000_000, marketCapUsd: 40_000_000 }));
const pepe = foundRow(row({ chain: "ethereum", tokenAddress: "0x6982508145454Ce325dDbE47a25d4ec3d2311933", symbol: "PEPE", marketCapUsd: 4_000_000_000 }));
const smallGoat = foundRow(row({ chain: "solana", tokenAddress: "Goat111111111111111111111111111111111111111", symbol: "GOAT", marketCapUsd: 20_600, volume24hUsd: 900 }));
const houseOf = foundRow(row({ chain: "solana", tokenAddress: "Hous111111111111111111111111111111111111111", symbol: "HOUSE OF X" }));
const ours = foundLaunch(row({ chain: "robinhood", tokenAddress: "0xCCccCCccCCccCCccCCccCCccCCccCCccCCccCCcc", symbol: "CAT", key: "launch:0xCC", volume24hUsd: 4 }), { mint: "0xCC", chain: "robinhood" } as never);
const sampleCat = foundRow(row({ chain: "solana", tokenAddress: "Samp111111111111111111111111111111111111111", symbol: "CAT", volume24hUsd: 9e9, sample: true }));
const sampleOnly = foundRow(row({ chain: "solana", tokenAddress: "Samp211111111111111111111111111111111111111", symbol: "ALTV", sample: true }));
const perp = (coin: string, marketCap: number | null, volume24h = 1) => ({ coin, name: null, markPx: 1, marketCap, volume24h, change24h: 1 }) as Parameters<typeof foundPerps>[0][number];
const perps = foundPerps([perp("GOAT", null, 41_904), perp("BTC", 2e12), perp("kPEPE", 4.1e9), perp("ZK", 5e8), perp("xyz:NVDA", 3.4e12)]);
const market = (coin: string) => perps.find((p) => p.asset.key === coin);
const nfts = foundNfts({ collections: [{ id: "c1", name: "Cat Club", symbol: "CATS", avatarUrl: "", chain: "Robinhood" }] });
const lists: Lists = { launches: [ours], stocks: [share], board: [fakeNvidia, cat, catalog, memeBtc, pepe, smallGoat, houseOf, sampleCat, sampleOnly], every: [smallCat], others: [...perps, ...nfts] };
const made = (f: Found) => f.row.sample;
const index = tagIndex(lists, made);
const on = (ticker: string) => index.get(ticker.toLowerCase())?.to;
check("a share before a coin that calls itself that", on("NVDA") === share, on("NVDA")?.row);
check("and under its own ticker, not its issuer's", index.get("nvda")?.ticker === "NVDA" && !index.has("nvdax"));
check("the most traded of its name, not the one launched here", on("cat") === cat, on("cat")?.row);
check("a sample never before a real one", index.get("cat")?.to !== sampleCat && on("ALTV") === sampleOnly);
check("$BTC is bitcoin's own market, not a meme of that name", on("BTC") === market("BTC"), on("BTC")?.row);
check("nor is $GOAT the small one, though its market's size is not known", on("GOAT") === market("GOAT"), on("GOAT")?.row);
check("a coin traded here before its perp", on("PEPE") === pepe, on("PEPE")?.row);
check("a perp where there is no coin", on("ZK") === market("ZK") && index.get("zk")?.ticker === "ZK");
check("nothing for what cannot be written as a tag, nor for a collection", ![...index.values()].some((t) => t.to === houseOf || t.to === nfts[0]));

// ── what is offered ──
const names = (typed: string, most?: number) => offered(typed, lists, index, made, most).map((o) => o.ticker);
check("its own ticker first, then the largest that start like it", names("cat").slice(0, 2).join() === "CAT,CATALOG", names("cat"));
check("a company by its name", names("nvidia")[0] === "NVDA", names("nvidia"));
check("before anything is typed, what traded most", names("").length === 5 && names("")[0] === "BTC", names(""));
check("no sample is offered", !names("altv").includes("ALTV") && !names("").includes("ALTV"));
check("one row a ticker", ["", "c", "cat", "n", "p"].every((q) => new Set(names(q)).size === names(q).length));
check("nothing for what is on no list", names("zzzzq").length === 0);
check("the row that is picked is the chart its readers open", ["", "c", "cat", "n", "p", "b"].flatMap((q) => offered(q, lists, index, made)).every((o) => index.get(o.ticker.toLowerCase())?.to === o.to));
check("what is offered can be written", names("").concat(names("c")).every(isTicker));

// ── the door it is opened by ──
const door = (ticker: string) => {
  const { to, card, launch, opts } = chartOfTag(index.get(ticker)!);
  return { to, asset: card.thesis.assetClass, on: card.thesis.marketMint, mint: launch?.mint, opts };
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
check("a perp's page", same(door("btc"), { to: "chart", asset: "PERP", on: "perp:BTC" }), door("btc"));
check("a share's page", door("nvda").asset === "STOCK" && door("nvda").mint === nvidia.mint, door("nvda"));
check("a coin's page, opened as its list opens it", door("cat").asset === "MEME" && door("cat").mint === cat.row.tokenAddress && door("cat").on === `bsc:${cat.row.tokenAddress}` && same(door("cat").opts, cat.open().opts), door("cat"));

// ── the position in a post ──
const btc: Held = { assetClass: "PERP", name: "Bitcoin", ticker: "BTC", imageUrl: null, chain: "hyperevm", marketMint: "perp:BTC" };
const held = (side: "long" | "short", at: string | null): Position =>
  ({ key: "p", on: btc, perp: { side, leverage: 10, sizeUsd: 100, marginUsd: 10, liqPx: null }, at, valueUsd: 10, gainUsd: 1, gainPct: 1 }) as unknown as Position;
const trade = (order: string, did: "buy" | "sell", side: "long" | "short", at: string): Trade => ({ key: `perp:BTC:${order}:${did}`, on: btc, side: did, perp: { side }, at }) as unknown as Trade;
const T0 = "2026-12-28T10:00:00.000Z";
const T1 = "2026-12-29T10:00:00.000Z";
const T2 = "2026-12-30T10:00:00.000Z";
check("the one order it was opened with", openedBy(held("long", T1), [trade("77", "buy", "long", T1), trade("66", "buy", "long", T0)]) === 77);
check("not the ones that made it smaller", openedBy(held("long", T1), [trade("88", "sell", "long", T2), trade("77", "buy", "long", T1)]) === 77);
check("none where it took two: neither is the position's entry", openedBy(held("long", T1), [trade("88", "buy", "long", T2), trade("77", "buy", "long", T1)]) === null);
check("none of the other side's", openedBy(held("short", T1), [trade("77", "buy", "long", T1)]) === null);
check("none without a record, a day or a number", openedBy(held("long", T1), []) === null && openedBy(held("long", null), [trade("77", "buy", "long", T1)]) === null && openedBy(held("long", T1), [trade("sample", "buy", "long", T1)]) === null);
check("a perp is filed by its coin", thesisOn(btc)?.key === "BTC" && thesisOn(btc)?.assetClass === "PERP");
check("a coin by its network and address", thesisOn({ ...btc, assetClass: "MEME", marketMint: "solana:Goat" })?.key === "solana:Goat");
check("nothing takes no thesis", thesisOn({ ...btc, marketMint: null }) === null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
