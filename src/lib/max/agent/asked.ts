// What has become of the orders that wait for their price, asked of the desk they lie at, and written
// down.
//
// ── THE CHAIN IS ASKED FIRST, AND OFTEN THAT IS ALL ──
// As long as everything that waits still lies in the vault, nothing has been traded, run out or paid
// back. Reading that costs nothing, and the desk is good for sixty questions a minute, the whole
// app's. So it is asked when something has left the vault, when one has run out or never came up, and
// otherwise once an hour.
//
// ── HE DOESN'T BUY BEFORE HE KNOWS HOW HIS DAY WENT ──
// An order trades with nobody looking, and "the most lost in a day" counts that as well. So a purchase
// that finds less in the vault than the orders say has them asked after first.

import "server-only";
import type { Connection } from "@solana/web3.js";
import { available, orderBy, orders, TriggerRefused, type Open, type Session } from "@/lib/execution/solana/trigger";
import { atDesk, SignsIn } from "./desk";
import { again, type Moved } from "./moved";
import { AGAIN_MS, handsOver, noted, seen, shareIn, signsFirst } from "./orders";
import { liesThere, mainnet, readPurse, shareOf, type Purse } from "./purse";
import { placedOf, planOf, restingOf, workingOf, type AgentAction, type AgentWallet, type CancelPlan, type OrderPlan, type PlacedAt } from "./store";
import type { ModelId } from "./types";

/** However quiet it is, they are asked after one this often: an order can break off where it lies. */
const ASK_MS = 60 * 60_000;

const placed = (a: AgentAction) => placedOf(a) as PlacedAt;
const until = (a: AgentAction): number => (planOf(a) as OrderPlan).until;

/** Has nothing happened, as far as the chain shows? `there`: what lies in their vault. */
function quiet(waits: readonly AgentAction[], there: (token: string) => bigint, now = Date.now()): boolean {
  const most = new Map<string, bigint>();
  for (const a of waits) {
    const { order, holds, asked, stopped } = placed(a);
    if (order === null || stopped || now - asked > ASK_MS || now > until(a)) return false;
    for (const { token, raw } of holds) most.set(token, (most.get(token) ?? 0n) + BigInt(raw));
  }
  return [...most].every(([token, raw]) => there(token) >= raw);
}

/** One that is in neither of their lists, looked for by itself. Where they never made it, its deposit is
 *  handed in once more. Null: they know of none, or what they have can't be read, and it stays as it
 *  is. */
async function lookedFor(s: Session, w: AgentWallet, a: AgentAction): Promise<Open | null> {
  const { order, deposit } = placed(a);
  const by = order ?? deposit;
  try {
    const open = by ? await orderBy(s, by) : null;
    if (open) return open;
    console.error(`[max] ${a.id}: they know of no order for it`);
    if (order === null) await handsOver(s, w, a);
  } catch (e) {
    // One that can't be read keeps nothing else waiting.
    if (!(e instanceof TriggerRefused) || e.code !== "other") throw e;
    console.error(`[max] ${a.id}: ${e.message}`);
  }
  // The next time it is another one's turn.
  await noted(a.userId, a.id, (was) => ({ ...was, asked: Date.now() }));
  return null;
}

/** Each of them as their list tells it. One that they don't know is left out. */
async function told(s: Session, w: AgentWallet, waits: readonly AgentAction[]): Promise<[AgentAction, Open][]> {
  const out: [AgentAction, Open][] = [];
  let left = [...waits];
  const take = (list: readonly Open[]) => {
    left = left.filter((a) => {
      const { order, deposit } = placed(a);
      const open = list.find((o) => (order === null ? o.deposit !== null && o.deposit === deposit : o.id === order));
      if (open) out.push([a, open]);
      return !open;
    });
  };
  // In this order: one that is filled in between goes from the first list to the second.
  take(await orders(s, "active"));
  if (left.length > 0) take(await orders(s, "past"));
  // One of the others each time, and always the one that was last asked after the longest ago.
  const [lost] = left.sort((x, y) => placed(x).asked - placed(y).asked);
  const open = lost && (await lookedFor(s, w, lost));
  return open ? [...out, [lost, open]] : out;
}

export interface Asked {
  /** One that is over, with its money still there: it has to be fetched (resting.ts). */
  stuck: AgentAction | null;
  /** The wallet has to sign in at the desk before anybody can be asked. */
  signs: Moved | null;
}

/** Ask after what waits in a wallet, and write down what has come of it. */
export async function askAfter(w: AgentWallet, connection = mainnet()): Promise<Asked> {
  const nothing: Asked = { stuck: null, signs: null };
  const all = (await restingOf(w.userId, w.model)).filter((a) => placedOf(a) !== null);
  if (all.length === 0 || !available()) return nothing;
  // One that is being called off at this moment is that one's to look after.
  const busy = await workingOf(w.userId, w.model as ModelId);
  const going = busy && planOf(busy).do === "cancel" ? (planOf(busy) as CancelPlan).order : null;
  const waits = all.filter((a) => a.id !== going);
  if (waits.length === 0) return nothing;

  const lies = await liesThere(connection, all).catch((e: unknown) => {
    console.warn("[max] a vault could not be read:", e instanceof Error ? `${e.name}: ${e.message}` : e);
    return null;
  });
  if (lies && quiet(all, shareOf(lies, []))) return nothing;
  try {
    const found = await atDesk(w, (s) => told(s, w, waits));
    const words = new Map(found.map(([a, open]) => [a.id, open]));
    const fetch: AgentAction[] = [];
    let rest = all;
    for (const [a, open] of found) {
      const { action } = await seen(a, open, lies && shareIn(lies, a, open, rest, words));
      // Once it is over nothing there is its own.
      if (action.state !== "resting") rest = rest.filter((x) => x.id !== a.id);
      else if (open.state === "toCollect") fetch.push(action);
    }
    // And one whose time is up, and that never came up at all.
    for (const a of waits) if (placed(a).order === null && Date.now() > until(a) && !words.has(a.id)) fetch.push(await again(a));
    const stuck = fetch.find((a) => a.state === "resting" && Date.now() - (placed(a).tried ?? 0) > AGAIN_MS) ?? null;
    return { stuck: busy ? null : stuck, signs: null };
  } catch (e) {
    if (e instanceof SignsIn) return { stuck: null, signs: await signsFirst(waits[0], w) };
    if (!(e instanceof TriggerRefused)) throw e;
    console.warn(`[max] the orders could not be asked after: ${e.message}`);
    return nothing;
  }
}

/** What a wallet holds, for whoever is about to buy with it: with everything in its day that its orders
 *  have traded. Where nobody can say that now, neither can he. */
export async function wholePurse(w: AgentWallet, connection = mainnet()): Promise<Purse> {
  const purse = await readPurse(w, connection);
  if (!purse.behind) return purse;
  await askAfter(w, connection);
  const now = await readPurse(w, connection);
  return now.behind ? { ...now, todayUsd: null } : now;
}
