// SAMPLE ROWS for the Holders tab under the perps chart, shown ONLY while the
// viewer's demo switch is on (useDemoMode; never the build flag). There is no
// source in the app for who holds a position in a market, so with the switch
// off the tab says so and draws no table (ActivityTabs.tsx).
// The names are made up for this file. The perps mockup's own table is
// Pump.fun's, copied from a screenshot with real people's handles; those are
// deliberately NOT here, and must never be shown as Sigma's holders. The
// figures are worked out from the market's own price on screen, so the table
// reads plausibly on any market, and every row is marked as sample where it
// is drawn.
// `demo` is REQUIRED, as on every fixture library (scripts/verify-demo-gate):
// a caller that forgets the switch is a compile error, and with it off this
// returns nothing.

export interface DemoHolder {
  name: string;
  /** The tile's colour (a square profile picture's stand-in). */
  tint: string;
  side: "long" | "short";
  leverage: number;
  /** In the market's own unit. */
  size: number;
  notional: number;
  entry: number;
  liquidation: number;
  margin: number;
  pnl: number;
  /** PnL over the margin, percent, unsigned. */
  pnlPct: number;
}

/** Each sample row: its side, its leverage, its notional in dollars and how
 *  far its entry sits from the price, as a fraction (a long that entered
 *  above the price is at a loss). */
const ROWS: readonly { name: string; tint: string; side: "long" | "short"; leverage: number; notional: number; entryOff: number }[] = [
  { name: "sample_holder_1", tint: "#7c3aed", side: "long", leverage: 40, notional: 4_420_000, entryOff: 0.0018 },
  { name: "sample_holder_2", tint: "#0ea5e9", side: "long", leverage: 10, notional: 1_660_000, entryOff: 0.034 },
  { name: "sample_holder_3", tint: "#f59e0b", side: "short", leverage: 10, notional: 1_020_000, entryOff: 0.049 },
  { name: "sample_holder_4", tint: "#14b8a6", side: "long", leverage: 10, notional: 733_000, entryOff: 0.0058 },
  { name: "sample_holder_5", tint: "#ec4899", side: "long", leverage: 10, notional: 714_000, entryOff: -0.0133 },
  { name: "sample_holder_6", tint: "#64748b", side: "long", leverage: 5, notional: 624_000, entryOff: -0.0098 },
];

/** The maintenance margin fraction the sample liquidation prices assume. */
const MAINTENANCE = 0.0125;

/** The Holders tab's sample rows at `markPx`, largest first. Nothing with
 *  the switch off, or without a price. */
export function demoHolders(demo: boolean, markPx: number | null): DemoHolder[] {
  if (!demo || markPx == null || !(markPx > 0)) return [];
  return ROWS.map((r) => {
    const dir = r.side === "long" ? 1 : -1;
    const entry = markPx * (1 + r.entryOff);
    const size = r.notional / markPx;
    const margin = (size * entry) / r.leverage;
    const pnl = dir * size * (markPx - entry);
    // Where the margin left equals the maintenance margin.
    const liquidation = entry * (1 - dir * (1 / r.leverage - MAINTENANCE));
    return {
      name: r.name,
      tint: r.tint,
      side: r.side,
      leverage: r.leverage,
      size,
      notional: r.notional,
      entry,
      liquidation,
      margin,
      pnl,
      pnlPct: margin > 0 ? (Math.abs(pnl) / margin) * 100 : 0,
    };
  });
}
