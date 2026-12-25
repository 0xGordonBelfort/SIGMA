// The Activity tab's rows, out of the market's own trade feed. Pure: PerpTabs
// draws them.
import { parseTrades } from "../hl/live";

export interface Tick {
  key: string;
  taker: string | null;
  side: "buy" | "sell";
  usd: number;
  coins: number;
  at: number;
}

/** One message's trades, newest first, each order's fills joined. The venue
 *  names both wallets of a trade, the buyer first; the one that took the price
 *  is on the trade's own side. */
export function ticksOf(data: unknown): Tick[] {
  const named = new Map<number, unknown>();
  if (Array.isArray(data)) for (const raw of data) if (raw && typeof raw === "object") named.set(Number((raw as { tid?: unknown }).tid), (raw as { users?: unknown }).users);
  const out = new Map<string, Tick>();
  for (const t of parseTrades(data)) {
    const buy = t.side === "B";
    const pair = named.get(t.tid);
    const who = Array.isArray(pair) ? pair[buy ? 0 : 1] : null;
    const taker = typeof who === "string" && /^0x[0-9a-fA-F]{40}$/.test(who) ? who : null;
    const key = taker ? `${taker}:${t.time}:${t.side}` : String(t.tid);
    const was = out.get(key);
    if (was) {
      was.usd += t.px * t.sz;
      was.coins += t.sz;
    } else {
      out.set(key, { key, taker, side: buy ? "buy" : "sell", usd: t.px * t.sz, coins: t.sz, at: t.time });
    }
  }
  return [...out.values()].sort((a, b) => b.at - a.at);
}
