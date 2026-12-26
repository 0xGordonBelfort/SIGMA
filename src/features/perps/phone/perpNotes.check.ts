// npx tsx src/features/perps/phone/perpNotes.check.ts
import assert from "node:assert/strict";
import { chartLevels, perpNotes } from "./perpNotes";

let ran = 0;
const is = (got: unknown, want: unknown, what: string) => {
  assert.deepEqual(got, want, what);
  ran += 1;
};
const BOTH = { limit: true, exit: true };
const trade = { takeProfitUsd: 52_097, stopLossUsd: 44_993, liqUsd: 41_200 };
const plan = { oid: 9, side: "long" as const, priceUsd: 47_361, takeProfitUsd: 52_097, stopLossUsd: 44_993 };
const bare = { ...plan, takeProfitUsd: null, stopLossUsd: null };
const words = (levels: Parameters<typeof perpNotes>[0], turn = 0) => {
  const { notes, more } = perpNotes(levels, 49_854, turn);
  return [notes.map((n) => n.text), more];
};

// ── the founder's picture: a long with its two exits, and nothing open ──
is(words(chartLevels(null, [plan], BOTH)), [["Take profit $52,097 ▲", "Limit long $47,361 ▼", "Stop loss $44,993 ▼"], 0], "the whole plan on one line, highest first");
is(words(chartLevels(null, [{ ...plan, side: "short", priceUsd: 52_346, takeProfitUsd: 47_111, stopLossUsd: 54_963 }], BOTH))[0], ["Stop loss $54,963 ▲", "Limit short $52,346 ▲", "Take profit $47,111 ▼"], "a short's stop stands over it");

// ── beside an open trade ──
{
  const all = chartLevels(trade, [plan], BOTH);
  is(new Set(all.map((l) => l.id)).size, all.length, "each has a mark of its own");
  is(words(all), [["Take profit $52,097 ▲", "Limit long $47,361 ▼", "Stop loss $44,993 ▼"], 3], "the order's own line first, and what is not on it is counted");
  is(words(all, 1), [["Take profit $52,097 ▲", "Stop loss $44,993 ▼", "Liq. $41,200 ▼"], 3], "a tap brings the open trade's");
  is(words(all, 2), words(all), "and the next one the first again");
}
is(words(chartLevels(trade, [bare], BOTH)), [["Take profit $52,097 ▲", "Stop loss $44,993 ▼", "Liq. $41,200 ▼"], 1], "an order that carries none comes after the trade's");
is(words(chartLevels(trade, [bare], BOTH), 1), [["Limit long $47,361 ▼"], 3], "on the line after it");

// ── each drawer's own switch ──
is(words(chartLevels(trade, [plan], { limit: false, exit: true }))[1], 0, "the limit order's switch takes its three away");
is(words(chartLevels(trade, [plan], { limit: true, exit: false }), 1), [["Liq. $41,200 ▼"], 3], "the other's leaves where the trade would be closed");
is(words(chartLevels(null, [], BOTH)), [[], 0], "nothing is nothing");

// ── the names are written short where the line has no room ──
is(
  words(chartLevels(null, [{ ...plan, side: "short", priceUsd: 0.001234, takeProfitUsd: 0.001111, stopLossUsd: 0.001296 }], BOTH))[0],
  ["SL $0.001296 ▼", "Short $0.001234 ▼", "TP $0.001111 ▼"],
  "short names"
);

console.log(`perpNotes: ${ran} checks passed`);
