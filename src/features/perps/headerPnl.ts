// The header's ONE P&L figure (founder, 2026-11-23): context-aware.
//
// With a position open on the market on screen it is THAT position's P&L,
// following the tab's live mark through the same formula the position cards
// use (positionPnl). Flat on that market it falls back to the wallet's total:
// the sum of the venue's own unrealised P&L over every open position — none of
// which is on this market, so none of them has a live mark here and the
// venue's figure is the honest one. No positions anywhere is a total of zero.
// No account known is null ("—"), never a made-up number.
import type { TestnetAccount } from "./useTestnet";

export interface HeaderPnl {
  /** "position": the market on screen. "wallet": every open position. */
  scope: "position" | "wallet";
  /** Signed USD; null when it cannot be known. */
  pnl: number | null;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function headerPnl(
  account: Pick<TestnetAccount, "positions"> | null,
  coin: string | null,
  liveMark: number | null
): HeaderPnl {
  if (!account) return { scope: "wallet", pnl: null };
  const open = account.positions.filter((p) => finite(p.size) && p.size !== 0);
  const here = coin ? open.find((p) => p.coin === coin) : undefined;
  if (here) {
    const live = finite(liveMark) && liveMark > 0 && finite(here.entryPx) ? here.size * (liveMark - here.entryPx) : here.unrealizedPnl;
    return { scope: "position", pnl: finite(live) ? live : null };
  }
  let total = 0;
  for (const p of open) {
    // One unreadable figure makes the total unknowable, not smaller.
    if (!finite(p.unrealizedPnl)) return { scope: "wallet", pnl: null };
    total += p.unrealizedPnl;
  }
  return { scope: "wallet", pnl: total };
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
