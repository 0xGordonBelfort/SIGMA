// Self-check for the holder drawer's arithmetic (holderPosition.ts).
// Run:
//   npx tsx src/components/token/phone/holderPosition.check.ts
// Pure: fetches nothing, stores nothing.
import {
  cardDate,
  fillCap,
  fillUsd,
  fillWhen,
  holderPosition,
  positionAt,
  sampleFills,
  tokensCompact,
  valueAt,
  windowFor,
  type HolderFill,
} from "./holderPosition";
import { ratioNow } from "./phoneTokenMath";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}
const near = (a: number | null, b: number, eps = 1e-6) => a !== null && Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

// ── The position: the reference's own card ──
// "$13,281.21 … +$3,008.83 … ▲ 29.29% … Invested $10,272.38 … $582K MC" at a
// market cap of $752.5K or so (582 × 1.2929).
{
  const ratio = 10272.38 / 13281.21;
  const p = holderPosition(13281.21, ratio, 752_470);
  check("value is kept", near(p.valueUsd, 13281.21));
  check("invested is the value at the entry", near(p.investedUsd, 10272.38, 1e-9));
  check("gain is value less invested", near(p.gainUsd, 3008.83, 1e-9));
  check("gain percent", near(p.gainPct, 29.29, 1e-3), String(p.gainPct));
  check("entry cap", near(p.entryCapUsd, 752_470 * ratio));
  check("value and invested and gain agree", near((p.investedUsd ?? 0) + (p.gainUsd ?? 0), 13281.21, 1e-9));
}
{
  const p = holderPosition(500, null, 1_000_000);
  check("no entry: the value alone", p.valueUsd === 500 && p.investedUsd === null && p.gainUsd === null && p.gainPct === null && p.entryCapUsd === null);
  const q = holderPosition(null, 0.5, 1_000_000);
  check("no value: the percent and the entry cap still stand", q.valueUsd === null && q.gainUsd === null && near(q.gainPct, 100) && near(q.entryCapUsd, 500_000));
  const z = holderPosition(100, 0, 1_000_000);
  check("a zero ratio is no entry", z.gainPct === null);
  const down = holderPosition(100, 2, 1_000_000);
  check("under water", near(down.gainUsd, -100) && near(down.gainPct, -50));
  const nocap = holderPosition(100, 0.5, null);
  check("no market cap: no entry cap, the rest stands", nocap.entryCapUsd === null && near(nocap.gainUsd, 50));
  const share = holderPosition(1757.88, 120 / 140.63, 16_200_000, 140.63);
  check("a stock's entry, by the share", near(share.entryUsd, 120, 1e-9), String(share.entryUsd));
  check("no price given: no entry price", nocap.entryUsd === null && holderPosition(5, null, 1, 2).entryUsd === null);
}

// ── A fill's dollars and market cap ──
{
  const f: HolderFill = { id: "a", side: "buy", tokens: 4_600_000, ratio: 0.5, at: 0 };
  check("fill dollars", near(fillUsd(f, 0.001), 2300));
  check("fill market cap", near(fillCap(f, 1_000_000), 500_000));
  check("unpriced fill has neither", fillUsd({ ...f, ratio: null }, 0.001) === null && fillCap({ ...f, ratio: null }, 1e6) === null);
  check("no price, no dollars", fillUsd(f, null) === null && fillUsd(f, 0) === null && fillCap(f, 0) === null);
}

// ── With no sell, the fills add up to Invested ──
{
  const price = 0.0007;
  const fills: HolderFill[] = [
    { id: "1", side: "buy", tokens: 10_100_000, ratio: 0.71, at: 1 },
    { id: "2", side: "buy", tokens: 4_100_000, ratio: 1.19, at: 2 },
    { id: "3", side: "buy", tokens: 4_600_000, ratio: 0.77, at: 3 },
  ];
  const tokens = fills.reduce((s, f) => s + f.tokens, 0);
  const cost = fills.reduce((s, f) => s + (fillUsd(f, price) ?? 0), 0);
  const avgRatio = cost / (tokens * price);
  const p = holderPosition(tokens * price, avgRatio, 700_000);
  check("fills add up to invested", near(p.investedUsd, cost, 1e-9));
}

// ── Wording ──
check("tokens 18.9M", tokensCompact(18_900_000) === "18.9M");
check("tokens 4.6M", tokensCompact(4_620_000) === "4.6M");
check("tokens 10.1M", tokensCompact(10_090_000) === "10.1M");
check("tokens whole million", tokensCompact(2_000_000) === "2M");
check("tokens thousands", tokensCompact(12_540) === "12.5K");
check("tokens hundreds", tokensCompact(950.4) === "950");
check("tokens small", tokensCompact(12.5) === "12.5");
check("tokens under one", tokensCompact(0.0512) === "0.0512");
check("tokens billions", tokensCompact(1_250_000_000) === "1.3B" || tokensCompact(1_250_000_000) === "1.2B");
check("tokens none", tokensCompact(0) === "0" && tokensCompact(null) === "—" && tokensCompact(-1) === "—");
{
  const at = Date.UTC(2026, 11, 23, 17, 17);
  check("fill time", fillWhen(at, "UTC") === "Dec 23, 5:17PM", fillWhen(at, "UTC"));
  check("fill time, morning", fillWhen(Date.UTC(2026, 11, 3, 9, 5), "UTC") === "Dec 3, 9:05AM", fillWhen(Date.UTC(2026, 11, 3, 9, 5), "UTC"));
  check("card date", cardDate(at, "UTC") === "Dec 23, 2026", cardDate(at, "UTC"));
}

// ── The window the drawer opens on ──
{
  const now = 1_800_000_000_000;
  const min = 60_000;
  check("no fill, no opinion", windowFor(null, now) === null);
  check("ten minutes back: 1H", windowFor(now - 10 * min, now) === "1h");
  check("fifty minutes back: 1H", windowFor(now - 50 * min, now) === "1h");
  check("fifty-eight minutes back: 4H (too near 1H's edge)", windowFor(now - 58 * min, now) === "4h");
  check("three hours back: 4H (the reference)", windowFor(now - 178 * min, now) === "4h");
  check("four hours back: ALL", windowFor(now - 239 * min, now) === "all");
  check("days back: ALL", windowFor(now - 3 * 24 * 60 * min, now) === "all");
  check("a fill in the future is today's", windowFor(now + 5 * min, now) === "1h");
}

// ── Reading the chart at a moment ──
{
  const pts = [
    { t: 0, c: 100 },
    { t: 10, c: 200 },
    { t: 20, c: 100 },
  ];
  check("before the window", valueAt(pts, -5) === 100);
  check("on a candle", valueAt(pts, 10) === 200);
  check("between candles", near(valueAt(pts, 5), 150) && near(valueAt(pts, 15), 150));
  check("after the window", valueAt(pts, 99) === 100);
  check("no candles", valueAt([], 5) === null);
}

// ── Replay: the position as it stood ──
{
  const price = 0.001;
  const cap = 1_000_000;
  const fills: HolderFill[] = [
    { id: "1", side: "buy", tokens: 1000, ratio: 0.5, at: 100 },
    { id: "2", side: "buy", tokens: 1000, ratio: 1, at: 200 },
    { id: "3", side: "sell", tokens: 1000, ratio: 1.5, at: 300 },
  ];
  const before = positionAt(fills, 50, cap, cap, price);
  check("before the first buy: nothing", before !== null && before.gainUsd === 0 && before.gainPct === 0);
  // After the first buy, at half today's cap: bought at 0.5, worth 0.5.
  const flat = positionAt(fills, 150, cap * 0.5, cap, price);
  check("at its own entry: flat", flat !== null && near(flat.gainUsd, 0) && near(flat.gainPct, 0));
  // Both buys, at today's cap: cost 0.5 + 1.0, worth 2.0.
  const both = positionAt(fills, 250, cap, cap, price);
  check("two buys at today's cap", both !== null && near(both.gainUsd, 0.5) && near(both.gainPct, (0.5 / 1.5) * 100));
  // The sell takes half out at the average: cost 0.75, worth 1.0.
  const after = positionAt(fills, 350, cap, cap, price);
  check("a sell leaves the average", after !== null && near(after.gainUsd, 0.25) && near(after.gainPct, (0.25 / 0.75) * 100));
  const all = positionAt([...fills, { id: "4", side: "sell", tokens: 5000, ratio: 1, at: 400 }], 500, cap, cap, price);
  check("sold out: nothing", all !== null && all.gainUsd === 0);
  check("no chart value: no frame", positionAt(fills, 250, null, cap, price) === null);
  check("fills come in any order", near(positionAt([...fills].reverse(), 250, cap, cap, price)?.gainUsd ?? null, 0.5));
}

// ── Sample fills agree with their row ──
{
  const now = 1_800_000_000_000;
  let withSell = 0;
  const counts = new Set<number>();
  for (let i = 0; i < 60; i += 1) {
    const tokens = 1_000_000 * (i + 1);
    const ratio = 0.3 + (i % 17) * 0.11;
    const fills = sampleFills("GOAT", i, tokens, ratio, now);
    const buys = fills.filter((f) => f.side === "buy");
    const sells = fills.filter((f) => f.side === "sell");
    counts.add(buys.length);
    if (sells.length) withSell += 1;
    const bought = buys.reduce((s, f) => s + f.tokens, 0);
    const sold = sells.reduce((s, f) => s + f.tokens, 0);
    const avg = buys.reduce((s, f) => s + f.tokens * (f.ratio ?? 0), 0) / bought;
    check(`sample ${i}: what is left is what the row holds`, near(bought - sold, tokens, 1e-9));
    check(`sample ${i}: the buys average to the row's entry`, near(avg, ratio, 1e-9), `${avg} vs ${ratio}`);
    check(`sample ${i}: every price is positive`, fills.every((f) => (f.ratio ?? 0) > 0));
    check(`sample ${i}: oldest first, all in the past`, fills.every((f, k) => f.at <= now && (k === 0 || f.at >= fills[k - 1].at)));
    check(`sample ${i}: inside four hours`, fills[0].at >= now - 4 * 60 * 60_000 * 0.92);
    check(`sample ${i}: the same on every call`, JSON.stringify(sampleFills("GOAT", i, tokens, ratio, now)) === JSON.stringify(fills));
    check(`sample ${i}: one to three buys, at most one sell, and a sell comes last`, buys.length >= 1 && buys.length <= 3 && sells.length <= 1 && (sells.length === 0 || fills[fills.length - 1].side === "sell"));
    // The replay's last frame is the row's own position.
    const price = 0.002;
    const last = positionAt(fills, now, 1e6, 1e6, price);
    const row = holderPosition(tokens * price, ratio, 1e6);
    check(`sample ${i}: the replay ends on the row's gain`, last !== null && near(last.gainUsd, row.gainUsd ?? NaN, 1e-7) && near(last.gainPct, row.gainPct ?? NaN, 1e-7));
  }
  check("some samples sold part", withSell > 5 && withSell < 40, String(withSell));
  check("one, two and three buys all occur", counts.has(1) && counts.has(2) && counts.has(3));
  check("nothing held, no fills", sampleFills("GOAT", 0, 0, 0.5, now).length === 0 && sampleFills("GOAT", 0, 100, 0, now).length === 0);
}

// ── The price moves while the drawer is open (LIVE) ──
// Read at a $740M market cap and $0.74 a token: 1,000 tokens bought at half of
// that, in one buy. The price then goes to $0.814.
{
  const cap0 = 740e6;
  const cap1 = 814e6;
  const buy: HolderFill = { id: "f", side: "buy", tokens: 1000, ratio: 0.5, at: 1 };
  const before = holderPosition(1000 * 0.74, ratioNow(0.5, cap0, cap0), cap0);
  const after = holderPosition(1000 * 0.814, ratioNow(0.5, cap0, cap1), cap1);
  check("LIVE: what they hold moves", near(before.valueUsd, 740) && near(after.valueUsd, 814));
  check("LIVE: what they put in does not", near(before.investedUsd, 370) && near(after.investedUsd, 370), String(after.investedUsd));
  check("LIVE: nor does where they came in", near(before.entryCapUsd, 370e6) && near(after.entryCapUsd, 370e6), String(after.entryCapUsd));
  check("LIVE: so the gain is what moved", near(after.gainUsd, 444) && near(after.gainPct, 120), `${after.gainUsd} ${after.gainPct}`);
  const now = { ...buy, ratio: ratioNow(buy.ratio, cap0, cap1) };
  check("LIVE: a fill keeps its dollars and its market cap", near(fillUsd(now, 0.814), 370) && near(fillCap(now, cap1), 370e6), `${fillUsd(now, 0.814)} ${fillCap(now, cap1)}`);
  check("LIVE: with no sell, the fills still add up to what was put in", near(fillUsd(now, 0.814), after.investedUsd ?? 0));
}

console.log(`holderPosition: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
