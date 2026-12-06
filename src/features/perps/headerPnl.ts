// The chart's ONE P&L figure: the pair's own (founder, 2026-12-06).
//
// It is the P&L of the position on the market on screen, following the tab's
// live mark through the same formula the position cards use (positionPnl).
// Flat on that market it is zero: a known figure, and the market's own. Until
// 2026-12-06 a flat market fell back to the wallet's total over every other
// position (founder, 2026-11-23), so the figure stayed put when the market
// changed; now it follows the pair, and another market's P&L is read on that
// market. No account known, or no market, is null ("—"), never a made-up
// number.
import type { TestnetAccount } from "./useTestnet";

export interface HeaderPnl {
  /** A position is open on the market on screen. */
  open: boolean;
  /** Signed USD; null when it cannot be known. */
  pnl: number | null;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function headerPnl(
  account: Pick<TestnetAccount, "positions"> | null,
  coin: string | null,
  liveMark: number | null
): HeaderPnl {
  if (!account || !coin) return { open: false, pnl: null };
  const here = account.positions.find((p) => p.coin === coin && finite(p.size) && p.size !== 0);
  if (!here) return { open: false, pnl: 0 };
  const live = finite(liveMark) && liveMark > 0 && finite(here.entryPx) ? here.size * (liveMark - here.entryPx) : here.unrealizedPnl;
  return { open: true, pnl: finite(live) ? live : null };
}

/** The 24h move as the header writes it, dollar move first then percent:
 *  "+$1,234.50 / +1.23%". Signs written out (colour only repeats them); a
 *  missing half is "—" on its own side. */
export function change24hText(
  move: number | null | undefined,
  pct: number | null | undefined,
  fmtPrice: (n: number) => string
): string {
  const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
  const left = finite(move) ? `${sign(move)}${fmtPrice(Math.abs(move))}` : "—";
  const right = finite(pct) ? `${sign(pct)}${Math.abs(pct).toFixed(2)}%` : "—";
  return `${left} / ${right}`;
}
