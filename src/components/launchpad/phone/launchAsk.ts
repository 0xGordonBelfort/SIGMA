// What the launch drawer's slide says for an amount, and whether it moves.
//
// The amount is typed in dollars and sent in SOL, so this turns one into the
// other and puts the program's own limits (lib/launchpad/firstBuy) in the
// slide's words. Pure: launchAsk.check.ts runs it against validateFirstBuy, the
// rule the desktop's question and the launch itself go by.

import { FIRST_BUY_MIN_LAMPORTS, firstBuyCurveMaxLamports, type FirstBuyConfig } from "@/lib/launchpad/firstBuy";
import { usdFull } from "@/components/token/phone/phoneTokenMath";

export interface BuyRead {
  config: FirstBuyConfig | null;
  balanceLamports: bigint | null;
}

export interface LaunchAsk {
  /** A slide that is off says why on itself. */
  label: string;
  ready: boolean;
  /** Reading again may answer it. */
  again: boolean;
  /** What goes into the launch: nothing, or the buy. */
  lamports: bigint;
}

/** What is left to buy with once the launch itself is paid for. */
export function spendable(read: BuyRead | null, reserve: bigint): bigint | null {
  if (!read || read.balanceLamports === null) return null;
  const left = read.balanceLamports - reserve;
  return left > 0n ? left : 0n;
}

export const inLamports = (usd: number, solUsd: number): bigint => BigInt(Math.floor((usd / solUsd) * 1e9));
export const inUsd = (lamports: bigint, solUsd: number): number => (Number(lamports) / 1e9) * solUsd;

export function launchAsk({
  typed,
  solUsd,
  read,
  reserve,
  plain,
}: {
  /** As it stands in the field. */
  typed: string;
  solUsd: number | null;
  /** Null while it is being read. */
  read: BuyRead | null;
  /** What the launch keeps for itself. */
  reserve: bigint;
  /** The slide's words with no buy in it. */
  plain: string;
}): LaunchAsk {
  const off = (label: string, again = false): LaunchAsk => ({ label, ready: false, again, lamports: 0n });
  const text = typed.trim();
  const usd = text === "" || text === "." ? 0 : Number(text);
  if (usd === 0) return { label: plain, ready: true, again: false, lamports: 0n };
  if (!Number.isFinite(usd) || usd < 0) return off("Type an amount in dollars");
  if (solUsd === null || !(solUsd > 0)) return off("Reading the price…");
  if (!read) return off("Reading your balance…");
  if (!read.config || read.balanceLamports === null) return off("No connection", true);
  const lamports = inLamports(usd, solUsd);
  // To the cent, and never a cent on the wrong side of the limit.
  if (lamports < FIRST_BUY_MIN_LAMPORTS) return off(`The smallest buy is ${usdFull(Math.ceil(inUsd(FIRST_BUY_MIN_LAMPORTS, solUsd) * 100) / 100)}`);
  const most = firstBuyCurveMaxLamports(read.config);
  if (most !== null && lamports > most) return off(`The most is ${usdFull(Math.floor(inUsd(most, solUsd) * 100) / 100)}`);
  if (lamports > (spendable(read, reserve) ?? 0n)) return off("Not enough in your balance");
  return { label: "Slide to buy and launch", ready: true, again: false, lamports };
}

/** "0.42%", "12.6%", "<0.01%": a share of the supply. */
export function shareWords(pct: number): string {
  if (!(pct > 0)) return "0%";
  if (pct < 0.01) return "<0.01%";
  return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(2)}%`;
}
