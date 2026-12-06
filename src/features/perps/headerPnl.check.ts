// Self-check for the chart's P&L, the pair's own, and the 24h move text
// (headerPnl.ts). Pure, reads nothing. Run:
//   npx tsx src/features/perps/headerPnl.check.ts
import { fmtPrice } from "@/features/max-ai/format";
import { change24hText, headerPnl } from "./headerPnl";
import type { TestnetPosition } from "./useTestnet";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const pos = (coin: string, size: number, entryPx: number, unrealizedPnl: number): TestnetPosition => ({
  coin,
  size,
  entryPx,
  unrealizedPnl,
  positionValue: 0,
  returnOnEquity: 0,
  liquidationPx: null,
  marginUsed: 0,
  leverage: { type: "cross", value: 10 },
  cumFundingSinceOpen: 0,
});

const acct = { positions: [pos("BTC", 0.01, 90_000, 5), pos("ETH", -1, 3_000, -12.5), pos("SOL", 2, 150, 7.25)] };

eq("no account → unknown", headerPnl(null, "BTC", 91_000), { open: false, pnl: null });
eq("no market → unknown", headerPnl(acct, null, null), { open: false, pnl: null });
eq("position on screen follows the live mark", headerPnl(acct, "BTC", 91_000), { open: true, pnl: 10 });
eq("short on screen, live mark", headerPnl(acct, "ETH", 2_900), { open: true, pnl: 100 });
eq("no live mark yet → venue's figure", headerPnl(acct, "BTC", null), { open: true, pnl: 5 });
eq("zero mark ignored", headerPnl(acct, "BTC", 0), { open: true, pnl: 5 });
eq("flat here → zero, never another market's P&L", headerPnl(acct, "DOGE", 0.2), { open: false, pnl: 0 });
eq("no positions → zero", headerPnl({ positions: [] }, "BTC", 91_000), { open: false, pnl: 0 });
eq(
  "a zero-size row is flat, not a position",
  headerPnl({ positions: [pos("BTC", 0, 90_000, 0), pos("ETH", 1, 3_000, 4)] }, "BTC", 91_000),
  { open: false, pnl: 0 }
);
eq(
  "the pair switches, the figure switches with it",
  ["BTC", "ETH", "SOL", "ZEC"].map((c) => headerPnl(acct, c, null).pnl),
  [5, -12.5, 7.25, 0]
);
eq(
  "an unreadable figure on this market → unknown",
  headerPnl({ positions: [pos("ETH", 1, Number.NaN, Number.NaN)] }, "ETH", null),
  { open: true, pnl: null }
);
eq(
  "an unreadable figure on another market does not matter here",
  headerPnl({ positions: [pos("ETH", 1, 3_000, Number.NaN), pos("SOL", 1, 150, 2)] }, "SOL", null),
  { open: true, pnl: 2 }
);

eq("24h up", change24hText(1234.5, 1.234, fmtPrice), "+$1,234.50 / +1.23%");
eq("24h down", change24hText(-0.0123, -4.5, fmtPrice), "−$0.0123 / −4.50%");
eq("24h flat", change24hText(0, 0, fmtPrice), "$0 / 0.00%");
eq("24h unknown", change24hText(null, null, fmtPrice), "— / —");
eq("24h half known", change24hText(null, 2, fmtPrice), "— / +2.00%");

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
