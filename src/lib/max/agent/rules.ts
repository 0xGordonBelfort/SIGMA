// What a model may do with its money, and how much of it it has lost today. Pure.
//
// Founder, 2026-12-30: a risk envelope, "set once", controls what Max may propose. It is
// held against an order twice: before it is read back, and again when it was confirmed and
// no other order of that wallet can come in between any more. Selling and taking money out
// are never in its way: both only make what it has at stake smaller.

import { ASSET_KINDS, MOST_RULE_USD, type AssetKind, type Rules } from "./types";
import { dollars, plainName, SAY, saidKind } from "./words";
import { perTesterBlockedReason } from "@/features/perps/config";
import { TRADE_MIN_USD } from "@/lib/trading/minimum";

/** What a model's wallet can trade here. */
export const OFFERED: readonly AssetKind[] = ["tokens", "stocks", ...(perTesterBlockedReason() === null ? (["perps"] as const) : [])];

/* ── setting them ───────────────────────────────────────────────────────── */

const wholeDollars = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MOST_RULE_USD ? v : null;

/** What came in, if it is a whole set of rules. `offered`: what can be traded here. Null:
 *  it is not one, and nothing is saved. */
export function rulesFrom(v: unknown, offered: readonly AssetKind[]): Rules | null {
  const r = v as Partial<Record<keyof Rules, unknown>> | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.can)) return null;
  const positionUsd = wholeDollars(r.positionUsd);
  const dayLossUsd = wholeDollars(r.dayLossUsd);
  const asked: unknown[] = r.can;
  if (!asked.every((k) => ASSET_KINDS.includes(k as AssetKind))) return null;
  const can = ASSET_KINDS.filter((k) => asked.includes(k) && offered.includes(k));
  return positionUsd === null || dayLossUsd === null || can.length === 0 ? null : { positionUsd, dayLossUsd, can };
}

/* ── what it has made and lost ──────────────────────────────────────────── */

/** One trade of this wallet's own, as it landed. */
export interface Fill {
  coin: string;
  side: "buy" | "sell";
  /** As the chain counts the coin. */
  units: bigint;
  /** What left the wallet for it, or what it brought, fees and all. */
  usd: number;
  at: number;
}

/** What it still has of a coin. */
export interface Stands {
  coin: string;
  units: bigint;
  /** What that is worth now. Null: nobody could say. Zero: nobody trades it any more. */
  usd: number | null;
  /** How the price moved in the last day, in percent, where that is known. */
  dayPct: number | null;
}

export const DAY_MS = 24 * 3_600_000;

interface Lot {
  units: number;
  cost: number;
  at: number;
}

/**
 * Today's gain or loss, and what each holding has made since it was bought.
 *
 * ── TODAY IS THE LAST 24 HOURS ──
 * A person's midnight is not known here, and the market's own figure for a day is the
 * last 24 hours too. Two things are added up, as a broker's page has them: what was sold
 * today, against what it had cost; and how far what is still held has moved today. A coin
 * bought last week counts with today's move alone, and with none where that is not known:
 * with all it ever lost, one old loser would keep the wallet from trading for good.
 *
 * Coins sell in the order they were bought. What came into the wallet some other way is
 * none of his doing, and counts for nothing: anybody can send a wallet a coin, and one that
 * falls would keep him from buying, and one that rises would hide what he really lost.
 *
 * `today` is null when something he bought has no known worth: then nobody knows.
 */
export function standing(fills: readonly Fill[], holds: readonly Stands[], now: number): { todayUsd: number | null; gainUsd: Map<string, number | null> } {
  const from = now - DAY_MS;
  const lots = new Map<string, Lot[]>();
  let today: number | null = 0;

  for (const f of [...fills].sort((a, b) => a.at - b.at)) {
    const units = Number(f.units);
    if (!(units > 0)) continue;
    const mine = lots.get(f.coin) ?? [];
    lots.set(f.coin, mine);
    if (f.side === "buy") {
      mine.push({ units, cost: f.usd, at: f.at });
      continue;
    }
    let left = units;
    let cost = 0;
    while (left > 0 && mine.length > 0) {
      const [lot] = mine;
      const take = Math.min(left, lot.units);
      cost += (lot.cost * take) / lot.units;
      lot.cost -= (lot.cost * take) / lot.units;
      lot.units -= take;
      left -= take;
      if (lot.units <= 0) mine.shift();
    }
    // Only for what it had bought: the rest had no cost to be set against.
    const sold = (f.usd * (units - left)) / units;
    if (f.at >= from) today += sold - cost;
  }

  const gainUsd = new Map<string, number | null>();
  for (const h of holds) {
    const held = Number(h.units);
    if (!(held > 0)) continue;
    const mine = lots.get(h.coin) ?? [];
    const bought = mine.reduce((n, l) => n + l.units, 0);
    if (h.usd === null) {
      gainUsd.set(h.coin, null);
      if (bought > 0) today = null;
      continue;
    }
    /** What one unit was worth a day ago. */
    const each = h.usd / held;
    const before = h.dayPct !== null && h.dayPct > -100 ? each / (1 + h.dayPct / 100) : null;
    // Some of it may have left the wallet without a sale: then each lot has that much less.
    const part = bought > held ? held / bought : 1;
    let cost = 0;
    for (const lot of mine) {
      const units = lot.units * part;
      cost += lot.cost * part;
      if (today === null) continue;
      if (lot.at >= from) today += units * each - lot.cost * part;
      else if (before !== null) today += units * (each - before);
    }
    // What came from elsewhere has no cost, so no gain can be told of a mixture.
    gainUsd.set(h.coin, bought > 0 && held - bought * part <= held * 1e-9 ? h.usd - cost : null);
  }
  return { todayUsd: today, gainUsd };
}

/* ── may it? ────────────────────────────────────────────────────────────── */

/** The wallet, as far as the rules ask about it. */
export interface Purse {
  cashUsd: number;
  /** What waits for a price, and isn't free. */
  asideUsd?: number;
  /** Today's gain or loss. Null: it can't be told. */
  todayUsd: number | null;
}

/** Why an order may not be made, in Max's words; null when it may. */
export function whyNotBuy(o: {
  rules: Rules | null;
  paused: boolean;
  kind: AssetKind;
  name: string;
  usd: number;
  /** What it already has of it. Null: that can't be told. */
  thereUsd: number | null;
  /** And what waits to buy more of it: that is as good as bought. */
  waitsUsd?: number;
  purse: Purse;
}): string | null {
  const { rules, purse, kind, usd, thereUsd, waitsUsd = 0 } = o;
  const name = plainName(o.name);
  if (!rules) return SAY.noWallet;
  if (o.paused) return SAY.paused;
  if (!rules.can.includes(kind)) {
    const what = saidKind(kind);
    return `I'm not allowed to trade ${what}. Say let you trade ${what}, and I will.`;
  }
  if (!(usd >= TRADE_MIN_USD)) return `The smallest buy is ${dollars(TRADE_MIN_USD)}.`;
  if (thereUsd === null || purse.todayUsd === null) return SAY.cantCheck;
  const lost = Math.max(0, -purse.todayUsd);
  if (lost >= rules.dayLossUsd) return `I'm down ${dollars(lost)} today, and ${dollars(rules.dayLossUsd)} is the most I may lose in a day. I can sell, but I won't buy until tomorrow.`;
  if (thereUsd + waitsUsd + usd > rules.positionUsd) {
    const [has, waits] = [thereUsd >= 0.01, waitsUsd >= 0.01];
    const already = has ? ` I already have ${dollars(thereUsd)} in ${name}${waits ? `, and ${dollars(waitsUsd)} waits to buy more` : ""}.` : waits ? ` ${dollars(waitsUsd)} already waits to buy ${name}.` : "";
    return `That's over your ${dollars(rules.positionUsd)} a position.${already}`;
  }
  const aside = purse.asideUsd ?? 0;
  if (usd > purse.cashUsd) return `There's only ${dollars(purse.cashUsd)} free to buy with.${aside >= 0.01 ? ` ${dollars(aside)} waits for its price.` : ""}`;
  return null;
}
