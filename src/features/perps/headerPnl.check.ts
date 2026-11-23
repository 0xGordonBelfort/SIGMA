// Self-check for the header's context-aware P&L and the 24h move text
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

eq("no account → wallet, unknown", headerPnl(null, "BTC", 91_000), { scope: "wallet", pnl: null });
eq("position on screen follows the live mark", headerPnl(acct, "BTC", 91_000), { scope: "position", pnl: 10 });
eq("short on screen, live mark", headerPnl(acct, "ETH", 2_900), { scope: "position", pnl: 100 });
eq("no live mark yet → venue's figure", headerPnl(acct, "BTC", null), { scope: "position", pnl: 5 });
eq("zero mark ignored", headerPnl(acct, "BTC", 0), { scope: "position", pnl: 5 });
eq("flat here → wallet total of the venue's figures", headerPnl(acct, "DOGE", 0.2), { scope: "wallet", pnl: -0.25 });
eq("no coin → wallet total", headerPnl(acct, null, null), { scope: "wallet", pnl: -0.25 });
eq("no positions → total zero", headerPnl({ positions: [] }, "BTC", 91_000), { scope: "wallet", pnl: 0 });
eq(
  "a zero-size row is flat, not a position",
  headerPnl({ positions: [pos("BTC", 0, 90_000, 0), pos("ETH", 1, 3_000, 4)] }, "BTC", 91_000),
  { scope: "wallet", pnl: 4 }
);
eq(
  "one unreadable figure → total unknown",
  headerPnl({ positions: [pos("ETH", 1, 3_000, Number.NaN), pos("SOL", 1, 150, 2)] }, "BTC", null),
  { scope: "wallet", pnl: null }
);

eq("24h up", change24hText(1234.5, 1.234, fmtPrice), "+$1,234.50 / +1.23%");
eq("24h down", change24hText(-0.0123, -4.5, fmtPrice), "−$0.0123 / −4.50%");
eq("24h flat", change24hText(0, 0, fmtPrice), "$0 / 0.00%");
eq("24h unknown", change24hText(null, null, fmtPrice), "— / —");
eq("24h half known", change24hText(null, 2, fmtPrice), "— / +2.00%");

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
