// His waiting orders, looked after while somebody has his drawer open: what has come of them is asked
// (asked.ts), what there is to say is said, and what lies there for nothing is brought back.
//
// ── IT IS SAID UNTIL A PHONE HAS IT ──
// An answer can get lost, and an order fills with the phone off. So what there is to say of one stays
// with it, and comes with every answer until the phone names it as heard.
//
// One that is over, with its money still there, is brought back without anybody asking for it: it can
// only come to the wallet it came from.

import "server-only";
import { USDC_MINT } from "@/lib/execution/solana/venues";
import { askAfter } from "./asked";
import { make } from "./carry";
import type { Moved } from "./moved";
import { begin, cardOf, isHeard, keepPlaced, placedOf, planOf, untold, type AgentAction, type AgentWallet, type CancelPlan, type OrderPlan, type PlacedAt } from "./store";
import type { ModelId, OrdersAsk } from "./types";
import { micro, shownUnits } from "./words";

/** What is left of one that is over, back into the wallet. Null: it can't be begun now. */
async function bringBack(w: AgentWallet, a: AgentAction): Promise<Moved | null> {
  const { coin, name, decimals, perToken } = planOf(a) as OrderPlan;
  const placed = placedOf(a) as PlacedAt;
  // Of two that look at the same time one does it.
  if (!(await keepPlaced(a, { ...placed, tried: Date.now() }, a.outcome ?? undefined))) return null;
  const { holds } = placed;
  const [usd] = holds.filter((h) => h.token === USDC_MINT);
  const units = Number(holds.find((h) => h.token === coin)?.raw ?? 0);
  const what = usd ? micro(BigInt(usd.raw)) : `${shownUnits((units / 10 ** decimals) * perToken)} ${cardOf(a).coin?.symbol ?? name}`;
  const plan: CancelPlan = { do: "cancel", order: a.id, coin, name, itself: true };
  const c = await begin({ userId: w.userId, model: w.model as ModelId, title: `Bring back ${what}`, card: { lines: [], coin: cardOf(a).coin }, plan, until: new Date() });
  return c && make(c, w);
}

/** Look after what waits in a wallet. What comes back is news: something to say, or something for the
 *  device to sign. `heard`: what of it that phone has. Throws where nobody could be asked. */
export async function lookAll(w: AgentWallet, { heard }: OrdersAsk = { heard: [] }): Promise<Moved[]> {
  for (const { action, reply } of heard) await isHeard(w.userId, action, reply);
  const { stuck, signs } = await askAfter(w);
  const back = stuck && (await bringBack(w, stuck));
  const news = (await untold(w.userId, w.model)).map((action): Moved => ({ action, job: null, said: placedOf(action)?.news ?? null }));
  return [...news, ...[signs, back].filter((m) => m !== null)].filter((m) => m.said !== null || m.job !== null);
}
