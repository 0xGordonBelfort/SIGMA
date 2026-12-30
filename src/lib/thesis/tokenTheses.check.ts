// Self-check for a thesis on the token page: npx tsx src/lib/thesis/tokenTheses.check.ts
// The figures its card draws, the words of its stance, where a perp was closed,
// and how a market names the thesis it was seeded on.

import { perpExit, stanceLabel, type VenueFill } from "./math";
import { readMarketNote, thesisMarketMint, thesisMarketNote, type LiveThesisMarket } from "./market";
import { thesisFigures, type TokenThesis } from "./tokenTheses";

let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) failed += 1;
}
const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b));

const AT = Date.UTC(2026, 11, 24, 12);
const base: TokenThesis = {
  id: "cm0000000000000000000001",
  postId: "cm0000000000000000000002",
  at: AT,
  author: { id: "u1", handle: "sable", name: "Sable", avatarUrl: null, x: null },
  text: "Grain does what it says.",
  assetClass: "MEME",
  name: "Grain",
  ticker: "$GRAIN",
  imageUrl: null,
  chain: "solana",
  stance: "LONG",
  leverage: null,
  entryUsd: null,
  entryCapUsd: null,
  targetUsd: null,
  held: null,
  sold: null,
  perp: null,
  hearts: 0,
  comments: 0,
  reposts: 0,
  diamonds: 0,
  liked: false,
  reposted: false,
  mine: false,
  followed: false,
  repostedBy: null,
  market: null,
  marketMint: "mint",
};
const market: LiveThesisMarket = { id: "m", slug: "m", question: "?", targetUsd: 0.003, closesAt: AT, volumeUsd: 100, traders: 1, sides: [] };

// A meme at $0.002 with a $2M market cap: a price is one billionth of a cap.
const P = 0.002;
const C = 2_000_000;

{
  const f = thesisFigures(base, P, C);
  check("a plain thesis is the bubble alone", f.row === false && f.label === "Position" && f.firstUsd === null && f.profitUsd === null);
  check("a live market gives it its row", thesisFigures({ ...base, market }, P, C).row === true);
  check("a target gives it its row, read as a market cap", (() => {
    const g = thesisFigures({ ...base, targetUsd: 0.005 }, P, C);
    return g.row && g.unit === "cap" && near(g.target, 5_000_000) && g.targetLabel === "Target";
  })());
  check("the cap it was posted at is its entry while nothing is on record", near(thesisFigures({ ...base, entryCapUsd: 1_500_000 }, P, C).entry, 1_500_000));
}
{
  // Founder, 2026-12-24: "Users have to see the target market cap so they
  // understand when the market concludes".
  const open = thesisFigures({ ...base, market }, P, C);
  check("an open market's card shows its target as a market cap, on a thesis that has none", open.unit === "cap" && open.targetLabel === "Target" && near(open.target, 3_000_000));
  check("...in dollars for a perp", near(thesisFigures({ ...base, assetClass: "PERP", market: { ...market, targetUsd: 100_000 } }, 1, 1).target, 100_000));
  check("...and in dollars a share for a stock", near(thesisFigures({ ...base, assetClass: "STOCK", market: { ...market, targetUsd: 250 } }, 210, 5_000_000_000_000).target, 250));
  const sold = { tokens: 100_000, entryRatio: 0.5, exitRatio: 0.9, at: AT };
  check("a target picked for the market is not the author's re-entry", thesisFigures({ ...base, sold, market }, P, C).targetLabel === "Target");
  check("a market opened before it kept one falls back to the thesis's", near(thesisFigures({ ...base, targetUsd: 0.005, market: { ...market, targetUsd: null } }, P, C).target, 5_000_000));
}
{
  const f = thesisFigures({ ...base, held: { tokens: 100_000, entryRatio: 0.5, entryUsd: null }, entryCapUsd: 1_500_000 }, P, C);
  check("a holder's position is their tokens at today's price", f.label === "Position" && near(f.firstUsd, 200));
  check("...their profit is measured from their own average entry", near(f.profitUsd, 100));
  check("...and that entry stands in for the one it was posted at", near(f.entry, 1_000_000));
  const down = thesisFigures({ ...base, held: { tokens: 100_000, entryRatio: 2, entryUsd: null } }, P, C);
  check("a holder under their entry shows a loss", near(down.profitUsd, -200));
}
{
  const sold = { tokens: 100_000, entryRatio: 0.5, exitRatio: 0.9, at: AT + 3_600_000 };
  const f = thesisFigures({ ...base, targetUsd: 0.005, sold }, P, C);
  check("sold out: the first figure is what they sold for, under Exit", f.label === "Exit" && near(f.firstUsd, 180));
  check("...Profit is what the sale took", near(f.profitUsd, 80));
  check("...and Entry is where they had got in, as a market cap", near(f.entry, 1_000_000) && f.row);
  check("with no target there is nothing to put in a row: the bubble says it all", (() => {
    const g = thesisFigures({ ...base, sold }, P, C);
    return !g.row && g.label === "Exit" && near(g.firstUsd, 180) && near(g.profitUsd, 80);
  })());
  check("a thesis posted before the sale keeps its Target", f.targetLabel === "Target");
  const off = thesisFigures({ ...base, targetUsd: 0.0011, sold: { ...sold, at: AT - 5_000 } }, P, C);
  check("a thesis posted off the sale calls its price Re-entry", off.targetLabel === "Re-entry" && near(off.target, 1_100_000));
  const paid = { tokens: 100_000, entryRatio: 0.001, exitRatio: 0.0018, usd: true as const, at: AT };
  for (const price of [P, 9 * P, null]) {
    const g = thesisFigures({ ...base, sold: paid }, price, price === null ? null : C);
    check(`sold for dollars: what it came to, at ${price ?? "no"} dollars now`, g.label === "Exit" && near(g.firstUsd, 180) && near(g.profitUsd, 80));
  }
  check("...and Entry is the price they got in at, as a market cap", near(thesisFigures({ ...base, sold: paid }, P, C).entry, 1_000_000));
  const shares = thesisFigures({ ...base, assetClass: "STOCK", sold: { tokens: 2, entryRatio: 200, exitRatio: 250, usd: true, at: AT } }, 210, 5_000_000_000_000);
  check("...or for a stock, a share's price", near(shares.entry, 200) && near(shares.firstUsd, 500) && near(shares.profitUsd, 100));
  check("somebody holding again is in, whatever they once sold", thesisFigures({ ...base, sold, held: { tokens: 1, entryRatio: 1, entryUsd: null } }, P, C).label === "Position");
}
{
  const stock: TokenThesis = { ...base, assetClass: "STOCK", ticker: "NVDAx", name: "NVIDIA", targetUsd: 250, entryUsd: 205, held: { tokens: 2, entryRatio: null, entryUsd: 200 } };
  const f = thesisFigures(stock, 210, 5_000_000_000_000);
  check("a stock is read in dollars a share, never as a market cap", f.unit === "usd" && near(f.target, 250) && near(f.entry, 200));
  check("...and its position and profit are in shares", near(f.firstUsd, 420) && near(f.profitUsd, 20));
  const none = thesisFigures({ ...stock, held: null }, null, null);
  check("with no price to hand nothing is worked out", none.firstUsd === null && none.profitUsd === null && near(none.entry, 205));
}
{
  const perp: TokenThesis = { ...base, assetClass: "PERP", name: "Bitcoin", ticker: "BTC-PERP", leverage: 10, entryUsd: 93_190, targetUsd: 100_000 };
  const open = thesisFigures({ ...perp, perp: { positionUsd: 972.5, profitUsd: 127 } }, 1, 1);
  check("a perp always has its row, in dollars", open.row && open.unit === "usd" && open.label === "Position" && open.firstUsd === 972.5);
  const done = thesisFigures({ ...perp, perp: { exitUsd: 99_000, sizeUsd: 990, profitUsd: 58 } }, 1, 1);
  check("a closed perp shows what it was closed for and what it made", done.label === "Exit" && done.firstUsd === 990 && done.profitUsd === 58);
  check("a perp with nothing on record draws dashes", thesisFigures(perp, 1, 1).firstUsd === null);
}
{
  check('a perp reads "x10 LONG"', stanceLabel({ assetClass: "PERP", stance: "LONG", leverage: 10 }) === "x10 LONG");
  check('a short reads "x5 SHORT"', stanceLabel({ assetClass: "PERP", stance: "SHORT", leverage: 5 }) === "x5 SHORT");
  check("spot reads BULLISH or BEARISH", stanceLabel({ assetClass: "MEME", stance: "LONG", leverage: null }) === "BULLISH" && stanceLabel({ assetClass: "STOCK", stance: "SHORT", leverage: null }) === "BEARISH");
}
{
  const fill = (over: Partial<VenueFill>): VenueFill => ({ px: "100", sz: "1", dir: "Close Long", oid: 1, coin: "BTC", time: AT + 1_000, closedPnl: "0", startPosition: "1", ...over });
  const ask = { coin: "BTC", stance: "LONG" as const, since: AT };
  const two = perpExit([fill({ px: "110", sz: "2", closedPnl: "20", startPosition: "3" }), fill({ px: "120", sz: "1", closedPnl: "20", startPosition: "1", time: AT + 2_000 })], ask);
  check("an exit is the average of the fills that closed it", !!two && near(two.exitUsd, 340 / 3) && near(two.sizeUsd, 340) && near(two.profitUsd, 40));
  check("a close before it was posted is another trade's", perpExit([fill({ time: AT - 1_000 })], ask) === null);
  check("another coin's close, or the other side's, is not it", perpExit([fill({ coin: "ETH" }), fill({ dir: "Close Short" })], ask) === null);
  const again = perpExit([fill({ px: "110" }), fill({ px: "500", time: AT + 9_000 })], ask);
  check("it stops where the position reached zero", !!again && again.exitUsd === 110);
  check("a turn round ends the first side", !!perpExit([fill({ dir: "Long > Short", sz: "2" })], ask));
}
{
  const id = "cm0000000000000000000001";
  const back = (usd: number) => readMarketNote(thesisMarketNote(id, usd));
  check("a market names its thesis and what it is decided on, and gives both back", [0.0000001234, 0.225, 250, 99_999_999].every((usd) => back(usd)?.thesis === id && back(usd)?.targetUsd === usd));
  check("every market on a thesis is found by how its note starts", thesisMarketNote(id, 0.225).startsWith(thesisMarketNote(id)));
  check("one opened before a market kept its target still names its thesis", readMarketNote(thesisMarketNote(id))?.thesis === id && readMarketNote(thesisMarketNote(id))?.targetUsd === null);
  check(
    "any other description names none",
    ["Yes if it closes above $1", null, "", "thesis:", "thesis:a b", `thesis:${id}@`, `thesis:${id}@-1`, `thesis:${id}@1 or so`].every((said) => readMarketNote(said) === null)
  );
  check(
    "a market is filed under the key its token's page reads",
    thesisMarketMint("meme:abc") === "abc" && thesisMarketMint("meme:base:0x1") === "base:0x1" && thesisMarketMint("stock:base:0x1") === "base:0x1" && thesisMarketMint("perp:BTC") === "perp:BTC" && thesisMarketMint("abc") === "abc" && thesisMarketMint("solana:abc") === "solana:abc"
  );
  check("an NFT collection has no price to settle on", thesisMarketMint("nft:abc") === null);
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("all good");
