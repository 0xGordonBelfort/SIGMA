// The checks of the phone's For You and Following: feedRows, feedFilter and recapWords.
// npx tsx --tsconfig tsconfig.json src/components/feed/phone/feedRows.check.ts

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import type { FeedItem } from "@/components/feed/FeedTabs";
import type { PostCardData } from "@/components/post/PostCard";
import type { SampleToken } from "@/components/token/phone/tabSamples";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import type { PostThesis } from "@/lib/thesis/tokenTheses";
import { boundsError, chipsOf, EVERYTHING, isEverything, kept, passes, TYPES, type Facts, type FeedFilter } from "./feedFilter";
import { endOfActs, factsOf, newestFirst, rowsOf, type Act, type FeedTrade, type Row, type Trader } from "./feedRows";
import { priced, recapOf } from "./recapWords";

let bad = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || said === undefined ? "" : ` → ${JSON.stringify(said)}`}`);
};
const f = (some: Partial<FeedFilter>): FeedFilter => ({ ...EVERYTHING, ...some });
const facts = (some: Partial<Facts>): Facts => ({ type: "trades", asset: "MEME", usd: 500, worthUsd: null, capUsd: null, ...some });
const words = (filter: FeedFilter) => chipsOf(filter).map((c) => c.words).join(" | ");

// ── what passes a filter ────────────────────────────────────────────────────────────────
check("no filter lets everything by", TYPES.every(([type]) => passes(EVERYTHING, facts({ type, asset: null, usd: null }))) && isEverything(EVERYTHING));
check("a kind that is off does not", !passes(f({ without: ["trades"] }), facts({})) && passes(f({ without: ["trades"] }), facts({ type: "closed" })));
check("only what is picked", passes(f({ asset: "perps" }), facts({ asset: "PERP" })) && !passes(f({ asset: "perps" }), facts({})) && !passes(f({ asset: "stocks" }), facts({ asset: null })));
check("a least size is that size too", passes(f({ size: "1K" }), facts({ usd: 1000 })) && !passes(f({ size: "1K" }), facts({ usd: 999.99 })));
check("it is a trade's alone", passes(f({ size: "1K" }), facts({ type: "theses", usd: null })) && passes(f({ size: "1K" }), facts({ type: "posts", usd: null })));
check("a trade whose size nobody knows does not pass one", !passes(f({ size: "100" }), facts({ usd: null })));
const cap = (min: string, max: string) => f({ cap: { min, max } });
check("a market cap as it is typed", passes(cap("1M", "1.5b"), facts({ capUsd: 2e6 })) && !passes(cap("1M", "1.5b"), facts({ capUsd: 2e9 })) && !passes(cap("1M", ""), facts({ capUsd: null })));
check("what somebody has", passes(f({ worth: { min: "10K", max: "" } }), facts({ worthUsd: 10_000 })) && !passes(f({ worth: { min: "10K", max: "" } }), facts({ worthUsd: null })));
check("bounds the wrong way round are told", boundsError({ min: "5M", max: "1M" }) !== null && boundsError({ min: "abc", max: "" }) !== null && boundsError({ min: "", max: "3K" }) === null);

// ── the chips under the tabs ────────────────────────────────────────────────────────────
check("no filter has no chips", chipsOf(EVERYTHING).length === 0);
check("a chip for each thing", words(f({ asset: "perps", without: ["posts"], size: "1K", worth: { min: "2k", max: "" }, cap: { min: "", max: "$3m" } })) === "Perps | No posts | >$1K | Portfolio >$2K | MC <$3M", words(f({ asset: "perps", without: ["posts"], size: "1K", worth: { min: "2k", max: "" }, cap: { min: "", max: "$3m" } })));
check("most kinds off names those that are on", words(f({ without: ["closed", "theses", "milestones"] })) === "Trades, Posts", words(f({ without: ["closed", "theses", "milestones"] })));
const all = f({ asset: "stocks", without: ["posts", "theses"], size: "5K", worth: { min: "", max: "1M" }, cap: { min: "1M", max: "2M" } });
check("both ends of a range", chipsOf(all).some((c) => c.words === "MC $1M–$2M"));
check("every chip takes off what it says, and all of them everything", chipsOf(all).every((c) => chipsOf(c.off).length === chipsOf(all).length - 1 && !chipsOf(c.off).some((o) => o.key === c.key)));
let left = all;
while (chipsOf(left).length > 0) left = chipsOf(left)[0].off;
check("one after the other they leave none", isEverything(left));

// ── what a device kept ──────────────────────────────────────────────────────────────────
check("a filter comes back as it was", JSON.stringify(kept(JSON.stringify(all))) === JSON.stringify({ ...all, without: ["theses", "posts"] }), kept(JSON.stringify(all)));
check("anything else is no filter", [null, "", "{", "7", "[]", '"x"', '{"asset":"gold","without":"posts","size":"2","worth":3,"cap":{"min":4}}'].every((raw) => isEverything(kept(raw))));
check("one that would hide everything is not kept", isEverything(kept(JSON.stringify({ without: TYPES.map(([k]) => k) }))));
check("nor bounds the wrong way round", isEverything(kept(JSON.stringify({ cap: { min: "5M", max: "1M" } }))));

// ── the order of the rows ───────────────────────────────────────────────────────────────
const T = Date.UTC(2026, 11, 28, 9);
const ago = (minutes: number) => T - minutes * 60_000;
const ana: Trader = { id: "ana", username: "ana", displayName: null, avatarUrl: null, badges: [], place: null, worthUsd: 40_000 };
const post = (id: string, minutes: number, more: object = {}): FeedItem => ({ kind: "post", post: { id, body: "words", createdAt: new Date(ago(minutes)).toISOString(), author: { id: "ana" }, stream: null, ...more } as unknown as PostCardData });
const trade = (id: string, minutes: number, more: Partial<FeedTrade> = {}): Act => ({
  kind: "trade",
  trade: { id, who: ana, did: "bought", on: { assetClass: "MEME", name: id, ticker: id, imageUrl: null, chain: "solana", marketMint: id } as FeedTrade["on"], usd: 500, priceUsd: 1, capUsd: 1e6, gainUsd: null, at: ago(minutes), ...more },
});
const up = (id: string, minutes: number): Act => ({ kind: "milestone", milestone: { id, who: ana, usd: 1000, over: "this month", at: ago(minutes) } });
const names = (rows: readonly Row[]) => rows.map((r) => (r.kind === "post" ? r.post.id : r.kind === "trade" ? r.trade.id : r.kind === "milestone" ? r.milestone.id : r.id)).join(" ");
const drawn = (tab: "foryou" | "following", items: readonly FeedItem[], acts: readonly Act[], filter = EVERYTHING, more = false) => names(rowsOf({ tab, items, acts: newestFirst(acts), filter, more }));

check("Following is newest first, whatever it is", drawn("following", [post("p5", 5), post("p30", 30)], [trade("t60", 60), up("m10", 10), trade("t1", 1)]) === "t1 p5 m10 p30 t60");
check("what is older than the posts so far waits for the next ones", drawn("following", [post("p5", 5), post("p30", 30)], [trade("t60", 60), trade("t1", 1)], EVERYTHING, true) === "t1 p5 p30");
check("a repost stands where it was made, and moves nothing", drawn("following", [post("p5", 5), post("old", 9000, { repostedBy: { id: "ben" } }), post("p30", 30)], [trade("t10", 10), trade("t60", 60)]) === "p5 old t10 p30 t60", drawn("following", [post("p5", 5), post("old", 9000, { repostedBy: { id: "ben" } }), post("p30", 30)], [trade("t10", 10), trade("t60", 60)]));
const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => post(`p${n}`, n));
check("For You keeps the feed's order, with a trade after the second row and every third from there", drawn("foryou", eight, [trade("a", 1), trade("b", 2), trade("c", 3), trade("d", 4)], EVERYTHING, true) === "p1 p2 a p3 p4 p5 b p6 p7 p8 c");
check("and at its end what is left", drawn("foryou", eight.slice(0, 2), [trade("a", 1), trade("b", 2)]) === "p1 p2 a b");
check("no posts at all are the trades alone", drawn("following", [], [trade("t60", 60), trade("t1", 1)]) === "t1 t60" && drawn("following", [], []) === "");
check("a filter goes over both", drawn("following", [post("p5", 5)], [trade("big", 10, { usd: 5000 }), trade("small", 1)], f({ size: "1K" })) === "p5 big" && drawn("foryou", eight, [trade("a", 1)], f({ without: ["posts"] })) === "a");
const old = post("old", 9000, { repostedBy: { id: "ben" } });
const hidden = f({ without: ["posts"] });
check("with no post that passes, the trades are there as far back as the posts were read", drawn("following", [post("p5", 5), post("p30", 30), old], [trade("t1", 1), trade("t10", 10), trade("t60", 60)], hidden, true) === "t1 t10" && drawn("following", [old], [trade("t1", 1)], hidden, true) === "", drawn("following", [post("p5", 5), post("p30", 30), old], [trade("t1", 1), trade("t10", 10), trade("t60", 60)], hidden, true));

// ── where more of the trades go in ──────────────────────────────────────────────────────
const goesIn = (tab: "foryou" | "following", items: readonly FeedItem[], acts: readonly Act[], filter = EVERYTHING, more = false) => {
  const sorted = newestFirst(acts);
  return endOfActs(rowsOf({ tab, items, acts: sorted, filter, more }), sorted, filter);
};
const pair = [trade("t1", 1), trade("t10", 10)];
check("behind the last that is drawn, and at the top while there is none", goesIn("following", [post("p5", 5), post("p30", 30)], pair) === 3 && goesIn("foryou", eight, pair) === 7 && goesIn("foryou", eight, []) === 0 && goesIn("following", [], pair) === 2);
check("nowhere while some of them wait for the posts", goesIn("following", [post("p5", 5)], pair, EVERYTHING, true) === null && goesIn("foryou", eight.slice(0, 2), pair, EVERYTHING, true) === null);
check("those that the filter leaves out wait for nothing", goesIn("following", [post("p5", 5)], [trade("big", 1, { usd: 5000 }), trade("small", 10)], f({ size: "1K" }), true) === 1);
check("nowhere for somebody who wants no trades", goesIn("following", [post("p5", 5)], pair, f({ without: ["trades", "closed"] })) === null && goesIn("following", [post("p5", 5)], pair, f({ without: ["closed"] })) === 3);

// ── what a row is ───────────────────────────────────────────────────────────────────────
const type = (row: Row, under?: Map<string, PostThesis>) => factsOf(row, under).type;
const thesis = { assetClass: "PERP" };
const card = (shared: boolean) => new Map([["p", { thesis, shared, capUsd: 7e6 } as unknown as PostThesis]]);
check("a sale that ends a position is a closed one", type(trade("t", 1, { did: "sold", gainUsd: 0 })) === "closed" && type(trade("t", 1, { did: "closed" })) === "closed");
check("one that ends none is a trade", type(trade("t", 1, { did: "sold" })) === "trades" && type(trade("t", 1, { did: "increased" })) === "trades");
check("a post with a thesis is one", type(post("p", 1), card(false)) === "theses" && type(post("p", 1, { thesis })) === "theses");
check("one that shares a token is a post, on that token", type(post("p", 1), card(true)) === "posts" && factsOf(post("p", 1), card(true)).asset === "PERP" && factsOf(post("p", 1), card(true)).capUsd === 7e6);
check("a suggested market is a thesis, a suggested coin a post", type({ kind: "market", id: "m", market: {} } as unknown as Row) === "theses" && type({ kind: "token", id: "t", launch: { marketCapUsd: 3 } } as unknown as Row) === "posts");

// ── the recap ───────────────────────────────────────────────────────────────────────────
check("a price in the thousands goes without cents", priced(48_323.27) === "$48,323" && priced(1_000_000) === "$1,000,000" && priced(154.5) === "$154.50" && priced(0.0312) === "$0.0312", [priced(48_323.27), priced(1_000_000), priced(154.5), priced(0.0312)]);
const token = (ticker: string, some: Partial<SampleToken> = {}) => ({ name: ticker, ticker, imageUrl: null, chain: "solana", mint: `solana:${ticker}`, priceUsd: 2, capUsd: 4e6, ...some }) as unknown as SampleToken;
const row = (ticker: string, change: number | null, volume = 10) => ({ chain: "solana", tokenAddress: ticker, change24hPct: change, volume24hUsd: volume }) as unknown as BoardToken;
const said = (lines: NonNullable<ReturnType<typeof recapOf>>["lines"]) => lines.map((l) => l.map((w) => (typeof w === "string" ? w : `$${w.ticker}`)).join(""));
const nine = new Date(2026, 11, 28, 9).getTime();
const btc = token("BTC", { mint: "BTC", perpMax: 40, priceUsd: 48_323.27 } as Partial<SampleToken>);
const recap = recapOf(
  [token("UPS"), token("DWN"), token("VOL"), token("2027"), token("TSLA", { stock: true, priceUsd: 250 } as Partial<SampleToken>), token("NIL")],
  [btc],
  [row("UPS", 40), row("DWN", -12.5), row("VOL", 3, 9e6), row("2027", 900), row("TSLA", 1.25, 0), row("NIL", null)],
  [{ coin: "BTC", change24h: -3.2 }] as unknown as UniverseMarket[],
  nine
);
check("the recap is of the day before", recap?.id === "2026-12-27" && recap.title === "Recap: December 27th, 2026", recap);
check("its lines are the board's figures", JSON.stringify(said(recap!.lines)) === JSON.stringify(["$BTC trades at $48,323, down 3.20% on the day.", "$UPS gained the most, up 40.00% to a market cap of $4M.", "$VOL was the most traded, with $9M in 24 hours.", "$DWN fell the furthest, down 12.50%.", "$TSLA is at $250.00 a share, up 1.25%."]), said(recap!.lines));
check("a move past a hundred is said whole", said(recapOf([token("UPS")], [], [row("UPS", 1_234.56)], [], nine)!.lines)[0].startsWith("$UPS gained the most, up 1,235% to"));
check("a ticker that reads as money is in none", !JSON.stringify(recap).includes("2027\""));
check("nothing known is no recap", recapOf([token("NIL")], [], [row("NIL", null)], [], nine) === null);
const first = (y: number, m: number, d: number) => recapOf([token("UPS")], [], [row("UPS", 4)], [], new Date(y, m, d, 9).getTime())?.title;
check("dates as they are said", first(2026, 10, 2) === "Recap: November 1st, 2026" && first(2027, 0, 1) === "Recap: December 31st, 2026" && first(2026, 10, 12) === "Recap: November 11th, 2026" && first(2026, 10, 4) === "Recap: November 3rd, 2026", [first(2026, 10, 2), first(2027, 0, 1), first(2026, 10, 12)]);

console.log(bad === 0 ? "\nall passed" : `\n${bad} failed`);
process.exit(bad === 0 ? 0 : 1);
