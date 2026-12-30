// Runs every rule of tabMath.ts and marketQuestion.ts: npx tsx src/components/token/phone/tabMath.check.ts

import assert from "node:assert/strict";
import { QUESTION_MAX, QUESTION_MIN, floorNamed, marketQuestion } from "./marketQuestion";
import {
  age,
  agoShort,
  agoWords,
  capAtTrade,
  closedFigures,
  countShort,
  marketOdds,
  metricText,
  holdFigures,
  marketWindow,
  oddsAcross,
  oddsCandles,
  oddsMove,
  oddsScale,
  orderTheses,
  cents,
  payout,
  saysFigure,
  shareWords,
  sidePct,
  sideTally,
  signedFull,
  smoothLine,
  textParts,
  timeLeft,
  twoSides,
  yesAt,
  yesPrice,
} from "./tabMath";

let n = 0;
const ok = (name: string, run: () => void) => {
  run();
  n += 1;
  console.log(`  ✓ ${name}`);
};
const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const market = (yes: number, no = 1 - yes) => ({
  sides: [
    { id: "y", label: "Yes" as const, price: yes },
    { id: "n", label: "No" as const, price: no },
  ],
});

ok("ages read as the reference writes them", () => {
  assert.equal(age(NOW - 24_000, NOW), "24s");
  assert.equal(age(NOW, NOW), "1s");
  assert.equal(age(NOW + 5_000, NOW), "1s");
  assert.equal(age(NOW - 2 * MIN, NOW), "2m");
  assert.equal(age(NOW - 59 * MIN, NOW), "59m");
  assert.equal(age(NOW - 6 * HOUR, NOW), "6h");
  assert.equal(age(NOW - 3 * DAY, NOW), "3d");
  assert.equal(age(NOW - 21 * DAY, NOW), "Dec 3");
});

ok("a token's birthday in words", () => {
  assert.equal(agoWords(NOW - 6 * HOUR, NOW), "6 hours ago");
  assert.equal(agoWords(NOW - HOUR, NOW), "1 hour ago");
  assert.equal(agoWords(NOW - 12 * DAY, NOW), "12 days ago");
  assert.equal(agoWords(NOW - 200 * DAY, NOW), "6 months ago");
  assert.equal(agoWords(NOW - 800 * DAY, NOW), "2 years ago");
  assert.equal(agoWords(NOW - 5_000, NOW), "just now");
});

ok("how long ago, on a badge", () => {
  assert.equal(agoShort(NOW - 7 * HOUR, NOW), "7hrs ago");
  assert.equal(agoShort(NOW - HOUR, NOW), "1hr ago");
  assert.equal(agoShort(NOW - 12 * MIN, NOW), "12min ago");
  assert.equal(agoShort(NOW - 5_000, NOW), "just now");
  assert.equal(agoShort(NOW + 5_000, NOW), "just now");
  assert.equal(agoShort(NOW - DAY, NOW), "1 day ago");
  assert.equal(agoShort(NOW - 29 * DAY, NOW), "29 days ago");
  assert.equal(agoShort(NOW - 30 * DAY, NOW), "1mo ago");
  assert.equal(agoShort(NOW - 142 * DAY, NOW), "4mo ago");
  assert.equal(agoShort(NOW - 364 * DAY, NOW), "11mo ago");
  assert.equal(agoShort(NOW - 365 * DAY, NOW), "1yr ago");
  assert.equal(agoShort(NOW - 800 * DAY, NOW), "2yrs ago");
});

ok("counts and signed dollars", () => {
  assert.equal(countShort(48), "48");
  assert.equal(countShort(1_000), "1K");
  assert.equal(countShort(1_249), "1.2K");
  assert.equal(countShort(2_300_000), "2.3M");
  assert.equal(signedFull(5614.28), "+$5,614.28");
  assert.equal(signedFull(-1204.1), "\u2212$1,204.10");
});

ok("a closed trade: bought at a tenth of today's price, sold at today's", () => {
  const f = closedFigures({ tokens: 1_000_000, entryRatio: 0.1, exitRatio: 1 }, 0.006);
  assert.equal(Math.round((f.gainUsd ?? 0) * 100) / 100, 5400);
  assert.equal(Math.round(f.pct), 900);
  const down = closedFigures({ tokens: 100, entryRatio: 2, exitRatio: 1 }, 1);
  assert.equal(down.gainUsd, -100);
  assert.equal(down.pct, -50);
  assert.equal(closedFigures({ tokens: 100, entryRatio: 1, exitRatio: 2 }, null).gainUsd, null);
});

ok("one closed for dollars came to what it did, whatever the token costs now", () => {
  for (const price of [0.006, 900, null]) assert.deepEqual(closedFigures({ tokens: 4, entryRatio: 200, exitRatio: 250, usd: true }, price), { gainUsd: 200, pct: 25 });
});

ok("a trade's market cap stands in its price's ratio to the newest trade's", () => {
  assert.equal(capAtTrade(2, 4, 1_000_000), 500_000);
  assert.equal(capAtTrade(2, 0, 1_000_000), null);
  assert.equal(capAtTrade(2, 4, null), null);
});

ok("a bar of two sides", () => {
  assert.deepEqual(twoSides(3, 1), [75, 25]);
  assert.equal(twoSides(0, 0), null);
  assert.deepEqual(twoSides(5, 0), [100, 0]);
  assert.deepEqual(twoSides(1_000, 1), [98, 2]);
});

ok("the odds show the side in the lead, and only that", () => {
  assert.deepEqual(marketOdds(market(0.64)), { leader: "Yes", pct: 64 });
  assert.deepEqual(marketOdds(market(0.42)), { leader: "No", pct: 58 });
  assert.deepEqual(marketOdds(market(0.5)), { leader: null, pct: 50 });
  assert.deepEqual(marketOdds(market(0.99)), { leader: "Yes", pct: 99 });
  // A hair in front is still in front, and never reads under 50.
  assert.deepEqual(marketOdds(market(0.502)), { leader: "Yes", pct: 50 });
  // One side missing: the other one says it.
  assert.deepEqual(marketOdds({ sides: [{ id: "n", label: "No", price: 0.7 }] }), { leader: "No", pct: 70 });
  assert.equal(marketOdds({ sides: [] }), null);
});

ok("the two sides always add up to a hundred", () => {
  for (let i = 1; i < 1_000; i += 1) {
    const m = market(i / 1_000);
    assert.equal((sidePct(m, "Yes") ?? 0) + (sidePct(m, "No") ?? 0), 100, `at ${i / 1_000}`);
  }
});

ok("what a share costs, and what a buy pays", () => {
  // A share costs its price in cents and pays $1 if it is right.
  assert.equal(cents(0.64), "64\u00a2");
  assert.equal(cents(0.36), "36\u00a2");
  assert.equal(cents(0.625), "62.5\u00a2");
  assert.equal(cents(0.999), "99\u00a2");
  // The five percent comes out of the dollars first (lib/thesis/fee).
  assert.equal(shareWords(25, 0.64), "37.2 shares at 64\u00a2 + 5% fee, $1 each");
  assert.equal(shareWords(25, 1), "");
  assert.ok(Math.abs((payout(52.5, 0.5) ?? 0) - 100) < 1e-9);
  assert.equal(payout(0, 0.5), null);
  assert.equal(Math.round((payout(100, 0.5) ?? 0) * 100) / 100, 190.48);
});

ok("how long a market is open", () => {
  assert.equal(timeLeft(NOW + 6 * DAY + 4 * HOUR + 5 * MIN, NOW), "6d 4h");
  assert.equal(timeLeft(NOW + 7 * DAY, NOW), "7d");
  assert.equal(timeLeft(NOW + 3 * HOUR + 12 * MIN, NOW), "3h 12m");
  assert.equal(timeLeft(NOW + 40 * MIN, NOW), "40m");
  assert.equal(timeLeft(NOW, NOW), "Closed");
});

ok("the row's figures: caps for a meme, prices for the rest", () => {
  assert.equal(metricText(291_600, "cap"), "$291.6K");
  assert.equal(metricText(129.4, "usd"), "$129.40");
  assert.equal(metricText(64_250.4, "usd"), "$64,250");
  assert.equal(metricText(null, "usd"), "—");
});

ok("a price holds until the next trade", () => {
  const history = [
    { t: 0, yes: 0.5 },
    { t: 40, yes: 0.6 },
    { t: 90, yes: 0.4 },
  ];
  assert.deepEqual(
    oddsAcross(history, 0, 100, 5).map((o) => o.yes),
    [0.5, 0.5, 0.6, 0.6, 0.6, 0.4]
  );
  // Read from the middle, it begins at what the last trade before it left.
  assert.deepEqual(oddsAcross(history, 50, 100, 1), [
    { t: 50, yes: 0.6 },
    { t: 100, yes: 0.4 },
  ]);
  // Younger than the window: it begins where it opened.
  assert.deepEqual(oddsAcross(history, -100, 100, 4)[0], { t: 0, yes: 0.5 });
  // Opened this moment, or never read: two level points, so there is a line.
  assert.equal(oddsAcross([{ t: 100, yes: 0.5 }], 0, 100, 4).length, 2);
  assert.equal(oddsAcross([], 0, 100, 4).length, 2);
});

ok("the line touches every point and stays between them", () => {
  const pts = [
    { x: 0, y: 10 },
    { x: 10, y: 60 },
    { x: 20, y: 60 },
    { x: 30, y: 5 },
  ];
  const d = smoothLine(pts);
  for (const q of pts) assert.ok(d.includes(`${q.x.toFixed(2)} ${q.y.toFixed(2)}`));
  const ys = [...d.matchAll(/-?\d+\.\d+ (-?\d+\.\d+)/g)].map((m) => Number(m[1]));
  assert.ok(Math.min(...ys) >= 5 && Math.max(...ys) <= 60);
  assert.equal(smoothLine([]), "");
});

ok("the scale names both sides and the round steps between", () => {
  const texts = (yes: number[], now: number, h = 224) =>
    [...oddsScale(yes, now, h).marks].sort((a, b) => a.y - b.y).map((m) => m.text);
  // The founder's second photo, to the figure.
  assert.deepEqual(texts([0.43, 0.5, 0.64], 0.64), ["64%", "60%", "55%", "50%", "45%", "40%", "36%"]);
  // It peaked over where it stands: the scale still reaches the peak.
  const far = oddsScale([0.3, 0.82, 0.6], 0.6, 224);
  assert.ok(Math.abs(far.hi - 0.82) < 1e-9 && Math.abs(far.lo - 0.18) < 1e-9);
  // Level: one figure, not the same one twice.
  assert.equal(texts([0.5, 0.5], 0.5).filter((s) => s === "50%").length, 1);
  // A point apart on a wide scale: never written over each other.
  for (const now of [0.51, 0.49, 0.505, 0.52]) {
    const ys = oddsScale([0.9, now], now, 224).marks.map((m) => m.y).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i += 1) assert.ok(ys[i] - ys[i - 1] >= 15.9, `${now}: ${ys}`);
  }
  // Drawn as tags, they and the steps keep further apart.
  for (let c = 1; c < 100; c += 1) {
    const tags = oddsScale([0.7, c / 100], c / 100, 230, { apart: 23, clear: 19 }).marks;
    for (const a of tags) for (const b of tags) if (a !== b && a.now) assert.ok(Math.abs(a.y - b.y) >= (b.now ? 22.9 : 18.9), `${c}: ${a.text} ${b.text}`);
  }
  // No name twice, wherever it stands.
  for (let c = 1; c < 100; c += 1) {
    const all = texts([c / 100], c / 100);
    assert.equal(new Set(all).size, all.length, `${c}: ${all}`);
  }
});

ok("a rounded line bends where the price jumped, and still starts and ends on it", () => {
  const history = [
    { t: 0, yes: 0.5 },
    { t: 500, yes: 0.7 },
  ];
  const sharp = oddsAcross(history, 0, 1_000, 100);
  const bent = oddsAcross(history, 0, 1_000, 100, 2);
  assert.equal(bent.length, sharp.length);
  assert.equal(bent[0].yes, 0.5);
  assert.equal(bent[bent.length - 1].yes, 0.7);
  // Away from the jump it is the price; across it, half-way and rising.
  assert.ok(Math.abs(bent[40].yes - 0.5) < 1e-9 && Math.abs(bent[60].yes - 0.7) < 1e-9);
  assert.ok(Math.abs(bent[50].yes - 0.6) < 1e-9);
  for (let i = 1; i < bent.length; i += 1) assert.ok(bent[i].yes >= bent[i - 1].yes - 1e-9 && bent[i].yes >= 0.5 - 1e-9 && bent[i].yes <= 0.7 + 1e-9);
  // A market that opened inside the window averages nothing from before it.
  const young = oddsAcross([{ t: 600, yes: 0.5 }, { t: 700, yes: 0.4 }], 0, 1_000, 100, 2);
  assert.equal(young[0].t, 600);
  assert.equal(young[0].yes, 0.5);
  assert.ok(young.every((o) => o.yes >= 0.4 - 1e-9 && o.yes <= 0.5 + 1e-9));
});

ok("a window, what stood in it and how far it moved", () => {
  const history = [
    { t: NOW - 20 * HOUR, yes: 0.5 },
    { t: NOW - 2 * HOUR, yes: 0.58 },
    { t: NOW - 30 * MIN, yes: 0.64 },
  ];
  assert.deepEqual(marketWindow(history, "all", NOW), { t0: NOW - 20 * HOUR, t1: NOW });
  assert.deepEqual(marketWindow(history, "4h", NOW), { t0: NOW - 4 * HOUR, t1: NOW });
  assert.deepEqual(marketWindow([], "all", NOW), { t0: NOW, t1: NOW });
  assert.equal(yesAt(history, NOW - 3 * HOUR), 0.5);
  assert.equal(yesAt(history, NOW - 2 * HOUR), 0.58);
  assert.equal(yesAt([], NOW), 0.5);
  assert.equal(oddsMove(history, "all", NOW, 0.64), 14);
  assert.equal(oddsMove(history, "1h", NOW, 0.64), 6);
  assert.equal(oddsMove(history, "live", NOW, 0.64), 0);
});

ok("candles: each begins where the last was left, and No's are Yes's upside down", () => {
  const history = [
    { t: 0, yes: 0.5 },
    { t: 5, yes: 0.7 },
    { t: 8, yes: 0.6 },
    { t: 25, yes: 0.4 },
  ];
  const yes = oddsCandles(history, "Yes", 0, 30, 3);
  assert.deepEqual(yes, [
    { t: 5, o: 0.5, h: 0.7, l: 0.5, c: 0.6 },
    { t: 15, o: 0.6, h: 0.6, l: 0.6, c: 0.6 },
    { t: 25, o: 0.6, h: 0.6, l: 0.4, c: 0.4 },
  ]);
  const no = oddsCandles(history, "No", 0, 30, 3);
  no.forEach((b, i) => {
    assert.ok(Math.abs(b.h - (1 - yes[i].l)) < 1e-9 && Math.abs(b.l - (1 - yes[i].h)) < 1e-9 && Math.abs(b.c - (1 - yes[i].c)) < 1e-9);
  });
  // Opened half-way through the window: nothing is drawn before it.
  assert.equal(oddsCandles([{ t: 20, yes: 0.5 }], "Yes", 0, 30, 3).length, 2);
  assert.deepEqual(oddsCandles([], "Yes", 0, 30, 3), []);
  assert.deepEqual(oddsCandles(history, "Yes", 30, 30, 3), []);
});

ok("what somebody holds of a side, and the two sides against each other", () => {
  const hold = { key: "a", handle: "a", avatarUrl: null, side: "Yes" as const, shares: 200, entry: 0.5, sold: null };
  assert.equal(Math.round(holdFigures(hold, 0.64).valueUsd * 100), 12_800);
  assert.equal(Math.round(holdFigures(hold, 0.64).pct), 28);
  assert.equal(Math.round(holdFigures({ ...hold, side: "No" }, 0.64).pct), -28);
  // Sold: what it brought then, wherever the side has gone since.
  assert.equal(Math.round(holdFigures({ ...hold, sold: { price: 0.6, at: 1 } }, 0.1).pct), 20);
  const trade = { key: "t", handle: "a", avatarUrl: null, side: "Yes" as const, act: "buy" as const, usd: 100, price: 0.5, at: 1 };
  const trades = [trade, { ...trade, at: 5 }, { ...trade, handle: "b", at: 6 }, { ...trade, act: "sell" as const, usd: 60, at: 7 }, { ...trade, side: "No" as const, usd: 25, at: 8 }];
  assert.deepEqual(sideTally(trades, "Yes", 0), { buys: 3, usd: 360, buyers: 2 });
  assert.deepEqual(sideTally(trades, "Yes", 6), { buys: 1, usd: 160, buyers: 1 });
  assert.deepEqual(sideTally(trades, "No", 0), { buys: 1, usd: 25, buyers: 1 });
  assert.deepEqual(sideTally([], "No", 0), { buys: 0, usd: 0, buyers: 0 });
});

ok("Yes's price, off either side", () => {
  assert.equal(yesPrice(market(0.64)), 0.64);
  assert.equal(yesPrice({ sides: [{ id: "n", label: "No", price: 0.36 }] }), 0.64);
  assert.equal(yesPrice({ sides: [] }), null);
});

ok("newest, top and following", () => {
  const t = (id: string, at: number, hearts: number, followed = false, again?: number) => ({
    id,
    at,
    hearts,
    comments: 0,
    reposts: 0,
    followed,
    repostedBy: again ? { handle: "x", avatarUrl: null, at: again } : null,
  });
  const rows = [t("old", 1, 90), t("new", 3, 2, true), t("again", 0, 5, true, 9)];
  assert.deepEqual(orderTheses(rows, "newest").map((r) => r.id), ["again", "new", "old"]);
  assert.deepEqual(orderTheses(rows, "top").map((r) => r.id), ["old", "again", "new"]);
  assert.deepEqual(orderTheses(rows, "following").map((r) => r.id), ["again", "new"]);
});

ok("links in a thesis", () => {
  assert.deepEqual(textParts("Read this https://x.com/some_one/status/123456?s=20."), [
    { kind: "text", text: "Read this " },
    { kind: "post", handle: "some_one", href: "https://x.com/some_one/status/123456?s=20" },
    { kind: "text", text: "." },
  ]);
  assert.deepEqual(textParts("https://www.example.com/a/b"), [{ kind: "link", text: "example.com", href: "https://www.example.com/a/b" }]);
  assert.deepEqual(textParts("no links, javascript:alert(1)"), [{ kind: "text", text: "no links, javascript:alert(1)" }]);
  assert.deepEqual(textParts("$GOAT to $1.2M, see https://x.io/$WIF"), [
    { kind: "tag", ticker: "GOAT" },
    { kind: "text", text: " to $1.2M, see " },
    { kind: "link", text: "x.io", href: "https://x.io/$WIF" },
  ]);
});

ok("the question a thesis's market asks", () => {
  const ask = (over: Partial<Parameters<typeof marketQuestion>[0]>) =>
    marketQuestion({ name: "PONS", stance: "LONG", days: 7, targetUsd: null, targetCap: null, ...over });
  assert.equal(ask({}), "Will PONS trade higher in 7 days?");
  assert.equal(ask({ stance: "SHORT", days: 1 }), "Will PONS trade lower in 24 hours?");
  assert.equal(ask({ targetUsd: 0.225, targetCap: 150_000_000 }), "Will PONS trade above a $150M market cap in 7 days?");
  assert.equal(ask({ stance: "SHORT", targetUsd: 0.06, targetCap: 40_000_000 }), "Will PONS trade below a $40M market cap in 7 days?");
  assert.equal(ask({ name: "NVDAc", targetUsd: 250 }), "Will NVDAc trade above $250 in 7 days?");
  assert.equal(ask({ stance: "SHORT", targetUsd: 250 }), "Will PONS trade below $250 in 7 days?");
  assert.equal(ask({ name: floorNamed("Trenchers"), targetUsd: 28 }), "Will the Trenchers floor trade above $28 in 7 days?", "a collection's floor");
});

ok("whether a question says what it is decided on", () => {
  assert.ok(saysFigure("Will PONS trade above a $150M market cap in 7 days?", 150_000_000));
  assert.ok(saysFigure("Will BTC trade above $60,000 in 3 days?", 60_000));
  assert.ok(saysFigure("Does it hit $1.2b by Friday", 1_212_000_000), "as near as writing it round leaves it");
  assert.ok(saysFigure("Will PEPE see $.0000125?", 0.0000125));
  assert.ok(!saysFigure("Will PONS flip JUP this week?", 150_000_000));
  assert.ok(!saysFigure("Will PONS trade above a $150M market cap?", 250_000_000), "another figure");
  assert.ok(!saysFigure("Will PONS trade above $150?", 150_000_000), "the same figures at another size");
  assert.ok(!saysFigure("$5 monthly beats $4", 5_000_000), "an M that begins a word is not millions");
  // Every one the app writes itself does, at any size.
  for (const cap of [450_000, 7_400_000_000, 987_654_321]) {
    assert.ok(saysFigure(marketQuestion({ name: "X", stance: "LONG", days: 7, targetUsd: 1, targetCap: cap }), cap), String(cap));
  }
  for (const usd of [0.0000001234, 0.75, 13.1, 141, 60_000]) {
    assert.ok(saysFigure(marketQuestion({ name: "X", stance: "SHORT", days: 7, targetUsd: usd, targetCap: null }), usd), String(usd));
  }
});

ok("every question it writes is one the route takes", () => {
  const long = marketQuestion({ name: "W".repeat(40), stance: "SHORT", days: 30, targetUsd: 0.0000001234, targetCap: 987_654_321 });
  const short = marketQuestion({ name: "O", stance: "LONG", days: 1, targetUsd: null, targetCap: null });
  assert.ok(long.length <= QUESTION_MAX, String(long.length));
  assert.ok(short.length >= QUESTION_MIN, String(short.length));
});

console.log(`tabMath: ${n} rules hold`);
