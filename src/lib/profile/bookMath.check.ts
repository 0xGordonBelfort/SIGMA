// Runs with: npx tsx --tsconfig tsconfig.json src/lib/profile/bookMath.check.ts
//
// The rows a profile lists, on tapes small enough to add up by hand.

import assert from "node:assert/strict";
import type { Held, PublicBook } from "@/components/profile/phone/book";
import { closedTotals } from "@/features/perps/holders";
import { bookOf, launchRows, orderRows, perpRows, tradingOf, withoutPerps, type LaunchNow, type PerpFill, type PerpNow, type TapeFill } from "./bookMath";

let n = 0;
const ok = (name: string, run: () => void) => {
  run();
  n += 1;
  console.log(`  ok  ${name}`);
};
const near = (got: number | null | undefined, want: number, what = "") => assert.ok(typeof got === "number" && Math.abs(got - want) <= Math.max(1, Math.abs(want)) * 1e-9, `${what} ${got} is not ${want}`);

const goat: Held = { assetClass: "MEME", name: "Goat", ticker: "GOAT", imageUrl: null, chain: "solana", marketMint: "So1goat" };
const buy = (quote: number, tokens: number, at: number): TapeFill => ({ key: `b${at}`, side: "buy", quote, tokens, at });
const sell = (quote: number, tokens: number, at: number): TapeFill => ({ key: `s${at}`, side: "sell", quote, tokens, at });
// Its newest trade paid 0.002 for a token, and a token is worth 40 cents: one of
// the tape's coin is 200 dollars.
const now: LaunchNow = { on: goat, priceUsd: 0.4, capUsd: 400_000, newestRate: 0.002 };

ok("held at a gain: worth its tokens at today's price, against what they cost", () => {
  const { open, closed, holds } = launchRows(now, [buy(1, 1000, 5)], 1000);
  assert.equal(open.length, 1);
  assert.equal(open[0].amount, "1K GOAT");
  near(open[0].valueUsd, 400);
  near(open[0].gainUsd, 200);
  near(open[0].gainPct, 100);
  assert.equal(open[0].at, 5);
  assert.deepEqual([closed, holds], [[], []]);
});
ok("each trade in dollars by today's rate, and the market cap it was made at", () => {
  const { trades } = launchRows(now, [buy(1, 1000, 5), sell(0.5, 200, 9)], 800);
  assert.deepEqual(
    trades.map((t) => [t.key, t.side, t.at]),
    [
      ["b5", "buy", 5],
      ["s9", "sell", 9],
    ]
  );
  near(trades[0].usd, 200);
  near(trades[0].capUsd, 200_000);
  near(trades[1].usd, 100);
  near(trades[1].capUsd, 500_000);
});
ok("in and out twice is two closed rows, each with its own gain and hold", () => {
  const { open, closed, holds } = launchRows(now, [buy(1, 1000, 10), sell(3, 1000, 40), buy(2, 1000, 50), sell(1, 1000, 55)], 0);
  assert.equal(open.length, 0);
  assert.equal(closed.length, 2);
  near(closed[0].gainUsd, 400);
  near(closed[0].gainPct, 200);
  near(closed[0].valueUsd, 600);
  near(closed[1].gainUsd, -200);
  near(closed[1].gainPct, -50);
  assert.deepEqual([closed.map((c) => c.at), holds, new Set(closed.map((c) => c.key)).size], [[40, 55], [30, 5], 2]);
});
ok("no price in dollars: the trades and the percents, and no dollars", () => {
  const { open, closed, trades } = launchRows({ ...now, priceUsd: null, capUsd: null }, [buy(1, 1000, 1), sell(2, 1000, 2), buy(1, 1000, 3)], 1000);
  assert.deepEqual([open[0].valueUsd, open[0].gainUsd, closed[0].valueUsd, closed[0].gainUsd, trades[0].usd, trades[0].capUsd], [null, null, null, null, null, null]);
  near(open[0].gainPct, 100);
  near(closed[0].gainPct, 100);
});
ok("held and never bought here: what it is worth, and no gain", () => {
  const { open } = launchRows(now, [], 50);
  near(open[0].valueUsd, 20);
  assert.deepEqual([open[0].gainUsd, open[0].gainPct, open[0].at], [null, null, 0]);
});
ok("the chain could not be read: their own trades say what is left", () => {
  const { open } = launchRows(now, [buy(1, 1000, 1), sell(0.4, 250, 2)], null);
  near(open[0].valueUsd, 300);
  assert.equal(launchRows(now, [buy(1, 1000, 1), sell(2, 1000, 2)], null).open.length, 0);
});
ok("the chain says it is gone: no open row, whatever the tape has", () => {
  assert.equal(launchRows(now, [buy(1, 1000, 1)], 0).open.length, 0);
});
ok("a tape that was cut short lists its trades and works out nothing from them", () => {
  const { open, closed, trades, holds } = launchRows(now, [buy(1, 1000, 1), sell(3, 1000, 2)], 10, false);
  assert.deepEqual([trades.length, closed, holds, open[0].gainPct], [2, [], [], null]);
  near(open[0].valueUsd, 4);
});
ok("sent in and sold on: listed as a trade, with no gain made up for it", () => {
  const { closed, trades } = launchRows(now, [buy(0, 10, 1), sell(1, 10, 2)], 0);
  assert.deepEqual([closed, trades.map((t) => t.side)], [[], ["sell"]]);
});

const nvda: Held = { assetClass: "STOCK", name: "Nvidia", ticker: "NVDA", imageUrl: null, chain: "solana", marketMint: "solana:Nv" };
const stock = { on: nvda, priceUsd: 300, capUsd: null };
ok("a stock: its shares and value from the chain, its cost from the buys made here", () => {
  const { open, trades } = orderRows(stock, [buy(100, 0.5, 3), buy(140, 0.5, 8)], 1);
  assert.equal(open[0].amount, "1 NVDA");
  near(open[0].gainUsd, 60);
  near(open[0].gainPct, 25);
  assert.equal(open[0].at, 3);
  assert.deepEqual(
    trades.map((t) => [t.usd, t.capUsd]),
    [
      [100, null],
      [140, null],
    ]
  );
  assert.deepEqual([orderRows({ ...stock, priceUsd: null }, [], 2).open[0].gainPct, orderRows(stock, [buy(1, 1, 1)], 0).open.length], [null, 0]);
});
ok("a stock sold again: the dollars it brought against the dollars it cost, whatever it costs now", () => {
  for (const priceUsd of [300, 5, null]) {
    const { open, closed, holds, trades } = orderRows({ ...stock, priceUsd }, [buy(100, 0.5, 3), sell(130, 0.5, 8)], 0);
    assert.deepEqual([open, closed.length, closed[0].at, holds], [[], 1, 8, [5]]);
    near(closed[0].valueUsd, 130);
    near(closed[0].gainUsd, 30);
    near(closed[0].gainPct, 30);
    assert.deepEqual(
      trades.map((t) => [t.side, t.usd, t.capUsd]),
      [
        ["buy", 100, null],
        ["sell", 130, null],
      ]
    );
  }
});
ok("some of a stock sold: what is left against what that part cost", () => {
  const { open, closed } = orderRows(stock, [buy(200, 1, 3), sell(90, 0.25, 8)], 0.75);
  assert.equal(closed.length, 0);
  near(open[0].valueUsd, 225);
  near(open[0].gainUsd, 75);
  near(open[0].gainPct, 50);
});

const wif: Held = { assetClass: "MEME", name: "dogwifhat", ticker: "WIF", imageUrl: null, chain: "solana", marketMint: "solana:Wif" };
ok("a coin from outside: each trade at the market cap it was made at, in the dollars it was", () => {
  const { open, trades } = orderRows({ on: wif, priceUsd: 0.5, capUsd: 500_000 }, [buy(50, 200, 3), sell(30, 50, 8)], 150);
  near(trades[0].capUsd, 250_000);
  near(trades[1].capUsd, 600_000);
  assert.deepEqual(trades.map((t) => t.usd), [50, 30]);
  near(open[0].valueUsd, 75);
  near(open[0].gainUsd, 37.5);
  assert.equal(open[0].amount, "150 WIF");
});
ok("a coin that trades nowhere any more is worth nothing, and its trades stay what they were", () => {
  const { open, closed, trades } = orderRows({ on: wif, priceUsd: 0, capUsd: null }, [buy(50, 200, 3), sell(80, 200, 8), buy(10, 100, 9)], 100);
  assert.deepEqual([open[0].valueUsd, open[0].gainUsd, open[0].gainPct], [0, null, null]);
  assert.deepEqual(trades.map((t) => [t.usd, t.capUsd]), [[50, null], [80, null], [10, null]]);
  near(closed[0].gainUsd, 30);
});
ok("a coin's holding from its orders where the chain was not read, and none of it where it is cash", () => {
  const fills = [buy(50, 200, 3), sell(30, 50, 8)];
  assert.equal(orderRows({ on: wif, priceUsd: 0.5, capUsd: null }, fills, null).open[0].amount, "150 WIF");
  assert.deepEqual(orderRows({ on: wif, priceUsd: 0.5, capUsd: null }, fills, 0).open, []);
});
ok("orders that were not all read: the trades, and no gain", () => {
  const { open, closed, trades } = orderRows(stock, [buy(100, 0.5, 3), sell(130, 0.5, 8)], 1, false);
  assert.deepEqual([closed, trades.length, open[0].gainUsd], [[], 2, null]);
});

const btc: Held = { assetClass: "PERP", name: "Bitcoin", ticker: "BTC", imageUrl: null, chain: "hyperevm", marketMint: "perp:BTC" };
let order = 0;
const fill = (dir: string, px: number, sz: number, start: number, at: number, pnl = 0, same = false): PerpFill => ({
  order: String(same ? order : (order += 1)),
  px: String(px),
  sz: String(sz),
  dir,
  row: { startPosition: String(start), closedPnl: String(pnl) },
  at,
});
const live: PerpNow = { side: "long", leverage: 10, sizeUsd: 1100, profitUsd: 100 };
const OPEN_KEYS = ["amount", "at", "gainPct", "gainUsd", "key", "on", "perp", "valueUsd"];

ok("an open perp: its size and the dollars it has made, as in the Perps page's Holders list", () => {
  const { open } = perpRows(btc, [fill("Open Long", 100, 10, 0, 7)], live);
  assert.deepEqual(open[0].perp, { side: "long", leverage: 10 });
  near(open[0].valueUsd, 1100);
  near(open[0].gainUsd, 100);
  assert.deepEqual([open[0].at, open[0].amount], [7, null]);
});
ok("nobody's margin: an open perp has these fields and no other, none of them is what was put down, and no percent is counted on it", () => {
  const { open } = perpRows(btc, [], live);
  assert.deepEqual(Object.keys(open[0]).sort(), OPEN_KEYS);
  assert.equal(open[0].gainPct, null);
  // 1,000 dollars at 10x: 100 put down, 110 or 200 with what it has made.
  assert.ok([100, 110, 200].every((put) => open[0].valueUsd !== put));
  assert.equal(open[0].at, 0);
});
ok("in and out of a long: the move from entry to exit, whatever the leverage", () => {
  const { closed, trades, holds, open } = perpRows(btc, [fill("Open Long", 100, 10, 0, 1), fill("Close Long", 105, 4, 10, 5, 20), fill("Close Long", 110, 6, 6, 9, 60)], null);
  assert.equal(closed.length, 1);
  near(closed[0].gainUsd, 80);
  near(closed[0].gainPct, 8);
  near(closed[0].valueUsd, 1080);
  assert.deepEqual([closed[0].at, holds, open, closed[0].perp], [9, [8], [], { side: "long" }]);
  assert.deepEqual(
    trades.map((t) => [t.side, t.usd, t.sized]),
    [
      ["buy", 1000, true],
      ["sell", 420, true],
      ["sell", 660, true],
    ]
  );
});
ok("a short makes money on the way down", () => {
  const { closed } = perpRows(btc, [fill("Open Short", 100, 10, 0, 1), fill("Close Short", 80, 10, -10, 2, 200)], null);
  assert.equal(closed[0].perp?.side, "short");
  near(closed[0].gainPct, 20);
});
ok("still open: some of it closed is a trade, and no closed row yet", () => {
  const { closed, trades } = perpRows(btc, [fill("Open Long", 100, 10, 0, 1), fill("Close Long", 110, 4, 10, 2, 40)], live);
  assert.deepEqual([closed.length, trades.length], [0, 2]);
});
ok("an order that filled in pieces is one trade", () => {
  const first = fill("Open Long", 100, 4, 0, 1);
  const { trades } = perpRows(btc, [first, fill("Open Long", 102, 6, 4, 1, 0, true)], null);
  assert.equal(trades.length, 1);
  near(trades[0].usd, 1012);
});
ok("turned round: one closed, the other opened, both on record", () => {
  const { closed, trades, holds } = perpRows(
    btc,
    [fill("Open Long", 100, 10, 0, 1), fill("Long > Short", 120, 25, 10, 4, 200), fill("Close Short", 90, 15, -15, 6, 450)],
    null
  );
  assert.deepEqual([closed.map((c) => c.perp?.side), holds, trades.map((t) => t.side)], [["long", "short"], [3, 2], ["buy", "sell", "buy", "sell"]]);
  near(closed[0].gainPct, 20);
  near(closed[1].gainPct, 25);
  near(trades[1].usd, 1200);
  near(trades[2].usd, 1800);
});
ok("pieces of one moment, handed in any order", () => {
  const of = () => {
    order = 100;
    return [fill("Open Long", 100, 6, 0, 1), fill("Open Long", 100, 4, 6, 1), fill("Close Long", 110, 7, 10, 3, 70), fill("Close Long", 110, 3, 3, 3, 30), fill("Open Long", 110, 1, 0, 3)];
  };
  const want = perpRows(btc, of(), null);
  assert.equal(want.closed.length, 1);
  near(want.closed[0].gainUsd, 100);
  for (const turn of [[4, 3, 2, 1, 0], [2, 4, 0, 3, 1], [3, 1, 4, 0, 2]]) {
    const all = of();
    assert.deepEqual(perpRows(btc, turn.map((i) => all[i]), null), want);
  }
});
ok("opened before the record begins: its close is listed, its hold is not", () => {
  const { closed, holds } = perpRows(btc, [fill("Close Long", 110, 10, 10, 5, 100)], null);
  assert.deepEqual([closed.length, holds], [1, []]);
});
ok("a close whose profit is not on record is a trade, and no gain is stated", () => {
  const bare: PerpFill = { order: "x", px: "110", sz: "10", dir: "Close Long", row: null, at: 5 };
  const { closed, trades } = perpRows(btc, [fill("Open Long", 100, 10, 0, 1), bare], null);
  assert.deepEqual([closed, trades.length], [[], 2]);
});
ok("the percent of a closed one is the Perps page's own", () => {
  let seed = 11;
  const roll = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let run = 0; run < 200; run += 1) {
    const long = roll() < 0.5;
    const word = long ? "Long" : "Short";
    const entry = 50 + 100 * roll();
    const exits = [entry * (0.8 + 0.4 * roll()), entry * (0.8 + 0.4 * roll())];
    const parts = [3 + 5 * roll(), 1 + 4 * roll()];
    const all = parts[0] + parts[1];
    const way = long ? 1 : -1;
    const fills = [
      fill(`Open ${word}`, entry, all, 0, 1),
      fill(`Close ${word}`, exits[0], parts[0], way * all, 2, way * parts[0] * (exits[0] - entry)),
      fill(`Close ${word}`, exits[1], parts[1], way * (all - parts[0]), 3, way * parts[1] * (exits[1] - entry)),
    ];
    const mine = perpRows(btc, fills, null).closed;
    const [page] = closedTotals(fills.map((f) => ({ userId: "u", ...f })));
    assert.equal(mine.length, 1);
    near(mine[0].gainPct, way * (page.exitUsd / page.entryUsd - 1) * 100, "percent");
    near(mine[0].gainUsd, page.profitUsd, "profit");
  }
});

ok("everything as one book, newest first, and how they trade", () => {
  const a = launchRows(now, [buy(1, 1000, 10), sell(3, 1000, 40)], 0);
  const b = orderRows({ on: nvda, priceUsd: 240, capUsd: null }, [buy(100, 0.5, 30)], 0.5);
  const book = bookOf([a, b]);
  assert.deepEqual([book.trades.map((t) => t.at), book.open.length, book.closed.length], [[40, 30, 10], 1, 1]);
  assert.deepEqual(tradingOf(book.trades.length, [30_000, 90_000]), { tradeCount: 3, avgHoldSeconds: 60 });
  assert.deepEqual(tradingOf(0, []), { tradeCount: 0, avgHoldSeconds: null });
});

ok("a book without its perps: the rows, the trades and their count, and everything else as it was", () => {
  const spot = launchRows(now, [buy(1, 1000, 10), sell(3, 1000, 40)], 5);
  const perp = perpRows(btc, [fill("Open Long", 100, 10, 0, 1), fill("Close Long", 110, 10, 10, 9, 100)], live);
  const { holds, ...rows } = bookOf([spot, perp]);
  const whole: PublicBook = { ...rows, launches: [], trading: tradingOf(rows.trades.length, holds), partial: true };
  const rest = withoutPerps(whole);
  assert.deepEqual([whole.open.length, whole.closed.length, whole.trades.length, whole.trading.tradeCount], [2, 2, 4, 4]);
  assert.deepEqual([rest.open.length, rest.closed.length, rest.trades.length, rest.trading.tradeCount, rest.partial], [1, 1, 2, 2, true]);
  assert.ok([...rest.open, ...rest.closed, ...rest.trades].every((r) => r.on.assetClass !== "PERP"));
  assert.equal(withoutPerps({ ...whole, closed: whole.closed.filter((r) => r.on.assetClass === "PERP") }).trading.avgHoldSeconds, null);
});

console.log(`bookMath: ${n} checks passed`);
