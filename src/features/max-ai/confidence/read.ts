// THE MICROSCOPE READ (founder, 2026-11-28): a concise verbal breakdown of
// what the model thinks is happening, from the chart patterns and the
// Confidence score, for the trader to glance at. Built from the read itself
// (core/marketRead.ts) — the same signals the score is made of, so the words
// can never disagree with the number. No model call: every sentence is one of
// the read's own facts, put in order of what matters on this timeframe.
// It describes; it never tells anyone to buy or sell.
import type { Confidence, MarketRead } from "../core/marketRead";
import { TF_WORDS } from "./timeframes";
import type { Side } from "./types";
import { formatLiquidationUsd } from "../core/liquidation";

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toPrecision(3));

export interface MicroscopeRead {
  /** One line: the score for the side on the timeframe, or the market's lean. */
  headline: string;
  /** Three to six short sentences, most important first. */
  lines: string[];
}

export function microscopeRead(read: MarketRead, confidence: Confidence | null, side: Side | null): MicroscopeRead {
  const tf = TF_WORDS[read.timeframe];
  const sideWord = side === "buy" ? "long" : side === "sell" ? "short" : null;
  const headline =
    confidence?.score != null && sideWord
      ? `Confidence ${confidence.score}% for a ${sideWord} on the ${tf} chart${confidence.bonus > 0 ? `, ${confidence.bonus} of it from an RSI divergence` : ""}.`
      : read.lean === "up"
        ? `The ${tf} read leans up.`
        : read.lean === "down"
          ? `The ${tf} read leans down.`
          : `The ${tf} read is mixed.`;
  const lines: string[] = [];

  // 1. Warnings first: a volume spike or trap changes how everything else reads.
  for (const w of read.warnings) lines.push(w);

  // 2. The trend: half of the score.
  const t = read.trend;
  if (t.strength == null) lines.push("Not enough candles on this timeframe to read the trend yet.");
  else {
    const s = t.structure.state;
    const trendLine =
      s === "up"
        ? "Uptrend: higher highs and higher lows"
        : s === "down"
          ? "Downtrend: lower highs and lower lows"
          : s === "turning-down"
            ? "The uptrend has broken: price closed below its last higher low"
            : s === "turning-up"
              ? "The downtrend has broken: price closed above its last lower high"
              : s === "range"
                ? "A range: no higher highs and lows, and no lower ones"
                : "Swing structure is not readable yet";
    const e = t.ema;
    const emaLine =
      e.e21 == null
        ? ""
        : e.e50 == null
          ? `, price ${e.strength! > 0 ? "above" : e.strength! < 0 ? "below" : "on"} the 21 EMA`
          : `, with the 21 EMA ${e.e21 > e.e50 ? "above" : "below"} the 50`;
    lines.push(`${trendLine}${emaLine}.`);
  }

  // 3. What the chart shows: sweep blocks, patterns, the Fibonacci zone.
  // The MARKET's price and the ticket's entry are told apart: "price" is only
  // ever the last close, and an entry is named as the entry.
  const within = (p: number | null, lo: number, hi: number) => p != null && p >= lo && p <= hi;
  const entry = read.atEntry ? read.at : null;
  const zone =
    read.lsobs.find((z) => within(read.lastClose, z.low, z.high)) ?? read.lsobs.find((z) => within(entry, z.low, z.high)) ?? read.lsobs[0];
  if (zone) {
    const where = within(read.lastClose, zone.low, zone.high)
      ? "Price is back in it — the entry trigger"
      : within(entry, zone.low, zone.high)
        ? "This entry sits in it; a return of price into it is the entry trigger"
        : zone.state === "triggered"
          ? "Price has come back into it"
          : "A return into it is the entry trigger";
    lines.push(
      `${zone.bias === "bullish" ? "Bullish" : "Bearish"} sweep block at ${fmt(zone.low)}–${fmt(zone.high)}: the wick took liquidity at ${fmt(zone.swept)} and price left it behind. ${where}, with the stop beyond ${fmt(zone.stop)}.`
    );
  }
  // The strongest detected pattern, confirmed first, in the detector's own
  // first sentence (what the bars did), with its state.
  const shaped = (read.detections ?? []).filter((d) => d.outline.length > 0).sort((x, y) => y.confidence - x.confidence);
  const forming = (d: (typeof shaped)[number]) => (d as { state?: string }).state === "forming";
  const pat = shaped.find((d) => !forming(d)) ?? shaped[0];
  if (pat) lines.push(`${forming(pat) ? "Still forming: " : ""}${pat.why[0] ?? "A chart pattern was detected."}`);
  if (read.fib) {
    const f = read.fib;
    const px = read.lastClose;
    const where = px == null ? "" : px > f.zone.high ? " Price is above it." : px < f.zone.low ? " Price is below it." : " Price is in it.";
    const entryNote = entry != null && !within(px, f.zone.low, f.zone.high) && within(entry, f.zone.low, f.zone.high) ? " This entry sits in it." : "";
    lines.push(`Fibonacci: ${f.zone.why.replace(/\.$/, "")}, ${fmt(f.zone.low)}–${fmt(f.zone.high)}.${where}${entryNote}`);
  }

  // 4. The liquidity hunt.
  if (read.hunt) {
    const h = read.hunt;
    lines.push(
      `${h.side === "long" ? "Longs" : "Shorts"} are crowded: a sweep of ${formatLiquidationUsd(h.usd)} near ${fmt(h.price)}${h.beyond ? ` past the ${h.beyond.kind} at ${fmt(h.beyond.price)}` : ""} is likely before a reversal.`
    );
  }

  // 5. RSI divergence (the bonus).
  if (read.divergence) lines.push(read.divergence.detail);

  // 6. Sentiment: Fear and Greed in context, then the prediction markets.
  const fg = read.factors.find((f) => f.key === "feargreed");
  if (fg && fg.strength != null) lines.push(`${fg.detail} (via Alternative.me)`);
  const pm = read.factors.find((f) => f.key === "predictions");
  if (pm && pm.strength != null) lines.push(pm.detail);

  return { headline, lines: lines.slice(0, 7) };
}
