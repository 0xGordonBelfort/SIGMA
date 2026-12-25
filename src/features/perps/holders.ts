// Who has a trade open in a perps market, and who has closed one, as
// GET /api/perps/holders serves them. Client-safe and pure: the reading of the
// account is server/marketHolders.ts's.

export type PerpWay = "long" | "short";

interface Who {
  /** The member's account. */
  key: string;
  handle: string;
  name: string | null;
  avatarUrl: string | null;
  side: PerpWay;
}

export interface PerpHolder extends Who {
  leverage: number;
  /** Unsigned. */
  coins: number;
  entryUsd: number;
  /** The price the account was valued at when it was read. */
  markUsd: number;
}

/** Everything one member has closed on one side of the market. */
export interface PerpClosed extends Who {
  coins: number;
  entryUsd: number;
  exitUsd: number;
  /** When the last of it was closed, in milliseconds. */
  closedAt: number;
}

export interface PerpHoldersAnswer {
  open?: PerpHolder[];
  closed?: PerpClosed[];
}

/** One recorded fill, as much of it as says what it closed. */
export interface ClosingFill {
  userId: string;
  px: string;
  sz: string;
  /** The venue's wording: "Close Long", "Close Short", or "Long > Short" for a
   *  trade that closed one side and opened the other. */
  dir: string;
  /** The venue's whole row, where it was kept. */
  row: unknown;
  at: number;
}

const real = (v: unknown): number | null => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** What a fill closed: which side, how many coins, at what price and for what
 *  profit. Null for one that closed nothing, or whose record does not say. */
export function closedBy(fill: ClosingFill): { side: PerpWay; coins: number; px: number; profitUsd: number } | null {
  const row = (fill.row && typeof fill.row === "object" ? fill.row : {}) as { closedPnl?: unknown; startPosition?: unknown };
  const whole = /^Close (Long|Short)$/.exec(fill.dir);
  const turned = /^(Long|Short) > (?:Long|Short)$/.exec(fill.dir);
  const px = real(fill.px);
  const size = real(fill.sz);
  const profitUsd = real(row.closedPnl);
  if (!(whole || turned) || px === null || px <= 0 || size === null || profitUsd === null) return null;
  // One that turned the position round closed what there was of it, and opened
  // the rest the other way.
  const coins = whole ? size : Math.min(size, Math.abs(real(row.startPosition) ?? 0));
  return coins > 0 ? { side: (whole ?? turned)?.[1] === "Long" ? "long" : "short", coins, px, profitUsd } : null;
}

/** Each member's closed trades, long and short apart, added up: the average of
 *  where they got out, and the entry their profit says they had. */
export function closedTotals(fills: readonly ClosingFill[]): (Pick<PerpClosed, "side" | "coins" | "entryUsd" | "exitUsd" | "closedAt"> & { userId: string; profitUsd: number })[] {
  const by = new Map<string, { userId: string; side: PerpWay; coins: number; out: number; profitUsd: number; closedAt: number }>();
  for (const fill of fills) {
    const c = closedBy(fill);
    if (!c) continue;
    const key = `${fill.userId}:${c.side}`;
    const was = by.get(key);
    if (was) {
      was.coins += c.coins;
      was.out += c.coins * c.px;
      was.profitUsd += c.profitUsd;
      was.closedAt = Math.max(was.closedAt, fill.at);
    } else {
      by.set(key, { userId: fill.userId, side: c.side, coins: c.coins, out: c.coins * c.px, profitUsd: c.profitUsd, closedAt: fill.at });
    }
  }
  return [...by.values()]
    .map(({ out, ...c }) => {
      const exitUsd = out / c.coins;
      return { ...c, exitUsd, entryUsd: exitUsd - ((c.side === "long" ? 1 : -1) * c.profitUsd) / c.coins };
    })
    .filter((c) => c.entryUsd > 0)
    .sort((a, b) => b.profitUsd - a.profitUsd);
}
