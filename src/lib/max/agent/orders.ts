// An order of his that waits for its price, seen through: set, asked after, called off.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE MONEY WAITS IN A VAULT, AND THE CHAIN SAYS WHETHER IT IS THERE
// ══════════════════════════════════════════════════════════════════════════
// The wallet signs one deposit into a vault that pays nobody but this wallet
// (execution/solana/trigger.ts). The desk that keeps it lands the deposit and makes the order
// that goes with it, in one call, and the answer to that call can be lost. So what it says is
// written down and ends nothing: an order is set once its deposit is on chain, and not before;
// one that never gets there has taken nothing. To call one off the wallet signs a second
// transaction, and it is off once that one is on chain, or once they say so and the vault has
// nothing of it any more. What the wallet has by then says nothing of it: another order can have
// paid into it at the same moment.
//
// From then on it waits ("resting"): with the phone off, and beside whatever else the wallet
// does. What became of it, its own list says (asked.ts). That is written down once, and what there
// is to say of it stays with the order until a phone has it.
//
// None of these is ever sent by us. Where the wallet has no session at the desk any more, the
// device is asked to sign in first, which is words and nothing that could move anything.

import "server-only";
import { VersionedTransaction, type Connection } from "@solana/web3.js";
import { challenge, deposit, LEAST_USD, orderBy, orders, place, takeBack, tookBack, TriggerRefused, type Open, type Refusal, type Session, type Waits } from "@/lib/execution/solana/trigger";
import { USDC_MINT } from "@/lib/execution/solana/venues";
import { atDesk, SignsIn } from "./desk";
import { again, FOLLOW_MS, hashOf, jobOf, LATE_MS, notKnown, onChain, over, pause, still, wentThrough, type End, type Made, type Moved } from "./moved";
import { orderListed } from "./orderWords";
import { inIt, liesThere, MOMENT_MS, shareOf } from "./purse";
import {
  actionOf,
  builtOf,
  cardOf,
  endResting,
  handsAgain,
  keepPlaced,
  keepTold,
  nextStep,
  orderLeft,
  placedOf,
  planOf,
  rest,
  restingOf,
  type AgentAction,
  type AgentWallet,
  type Built,
  type CancelPlan,
  type OrderPlan,
  type PlacedAt,
} from "./store";
import { bought, dollars, micro, SAY, shownUnits } from "./words";

/** An order shows up in their list within this of its deposit, or they know of none. */
const KNOWN_MS = 60_000;
/** So often it is looked at while somebody waits for it. */
const LOOK_MS = 2_000;
/** What didn't help is not tried again before this, unless somebody asks for it. */
export const AGAIN_MS = 10 * 60_000;
/** So many withdrawals are made for one that is called off, before it is left for later. */
const MOST_TRIES = 3;
/** One that they never made is made so that it can be called off: it need not last. */
const TO_END_MS = 60 * 60_000;

/* ── in words ───────────────────────────────────────────────────────────── */

const WHY: Partial<Record<Refusal, string>> = {
  small: `The smallest order that waits is ${dollars(LEAST_USD)}. Nothing was set aside.`,
  coin: "That one can't wait for a price. Nothing was set aside.",
  short: "There isn't quite enough in my wallet for that. Nothing was set aside.",
};
export const GONE = "That one isn't waiting any more.";
const NOT_UP = "That one isn't up yet, so I can't call it off. Ask me again in a minute.";
const NOT_OFF = "I couldn't call that off just now. Try again in a moment.";
const NOT_BACK = "It's called off. I couldn't bring the money back just now, so I'll try again soon.";
const IS_OFF = "Done. It's off.";

type Leg = PlacedAt["fills"][number];
type Lies = { token: string; raw: bigint };
const legOf = (fills: readonly Leg[], side: Leg["side"]) => fills.find((f) => f.side === side);
const paid = (l: Leg): string => micro(BigInt(l.usdMicro));
const unitsOf = (plan: OrderPlan, l: Leg): number => (Number(l.units) / 10 ** plan.decimals) * plan.perToken;
const lies = (list: readonly Lies[] | null, token: string): bigint => (list ?? []).reduce((n, x) => (x.token === token ? n + x.raw : n), 0n);
const counted = (list: readonly { token: string; raw: string }[]): Lies[] => list.map(({ token, raw }) => ({ token, raw: BigInt(raw) }));
const written = (list: readonly Lies[]): PlacedAt["holds"] => list.map(({ token, raw }) => ({ token, raw: raw.toString() }));
function without(p: PlacedAt, key: "news" | "off"): PlacedAt {
  const now = { ...p };
  delete now[key];
  return now;
}

/** "Waits at $0.0000212" */
const waitsSaid = (plan: OrderPlan, placed: PlacedAt): string => {
  const { when } = orderListed(orderLeft(plan, placed));
  return `Waits ${when[0].toLowerCase()}${when.slice(1)}`;
};
/** "$50 is free again", "your Bonk is free again", "$25 and your Bonk are free again" */
function freeSaid(list: readonly Lies[], name: string): string | null {
  const [usd, coin] = [lies(list, USDC_MINT), list.some((x) => x.token !== USDC_MINT && x.raw > 0n)];
  if (usd <= 0n) return coin ? `your ${name} is free again` : null;
  return coin ? `${micro(usd)} and your ${name} are free again` : `${micro(usd)} is free again`;
}
const whole = (said: string): string => `${said[0].toUpperCase()}${said.slice(1)}.`;
/** "Your order for Bonk", "Your order to sell Bonk" */
const yours = ({ name, order }: OrderPlan): string => `Your order ${order.then === "buy" ? "for" : "to sell"} ${name}`;
const upSaid = (plan: OrderPlan): string => `${yours(plan)} is up now, and waiting for its price.`;
/** "You got 4,000 Bonk for $10 before that.", of one that didn't get to its end. */
function before(fills: readonly Leg[], much: (l: Leg) => string): string[] {
  const [buy, sale] = [legOf(fills, "buy"), legOf(fills, "sell")];
  const sold = sale && `art of it was sold for ${paid(sale)}`;
  if (buy) return [`You got ${much(buy)} for ${paid(buy)} before that${sold ? `, and p${sold}` : ""}.`];
  return sold ? [`P${sold} before that.`] : [];
}
const heardAs = (plan: OrderPlan) => (l: Leg) => bought(unitsOf(plan, l), plan);

/** "Done. It's off, and $10 is free again. You got 4,000 Bonk for $10 before that.", to whoever called
 *  it off. What they were told of it before that is left out. */
function offSaid(order: AgentAction, was: PlacedAt, fills: readonly Leg[], back: readonly Lies[]): string {
  const plan = planOf(order) as OrderPlan;
  const free = freeSaid(back, plan.name);
  const knows = was.told === "bought" && !was.news;
  return [free ? `${IS_OFF.slice(0, -1)}, and ${free}.` : IS_OFF, ...before(knows ? fills.filter((f) => f.side === "sell") : fills, heardAs(plan))].join(" ");
}

/* ── what is asked of the desk ──────────────────────────────────────────── */

/** The order, out of what was read back, and the same each time: the one that goes with a deposit has
 *  to be that deposit's. A stock's prices are for a share; only one whose token is as good as a share
 *  gets here (orderPlan.ts). */
export function waitsOf({ coin, raw, order }: OrderPlan): Waits {
  const { now, profit, loss } = order;
  const both = profit && loss ? { takeProfit: profit, stopLoss: loss } : null;
  if (order.then === "buy") {
    const at = order.at ?? now;
    return { kind: "buy", coin, usdMicro: BigInt(raw), at, when: at <= now ? "below" : "above", ...both };
  }
  const sells = { coin, raw: BigInt(raw) };
  if (both) return { kind: "both", ...sells, ...both };
  return profit ? { kind: "sell", ...sells, at: profit, when: "above" } : { kind: "sell", ...sells, at: loss ?? now, when: "below" };
}

const made = (transaction: string, till: number, desk: NonNullable<Built["desk"]>): Made => ({
  built: { what: "main", transaction, till, at: Date.now(), request: null, desk },
  hash: hashOf(VersionedTransaction.deserialize(Buffer.from(transaction, "base64"))),
});

/** The deposit that sets one. A string is why there is none. Throws `SignsIn`. */
export async function setOrder(w: AgentWallet, plan: OrderPlan, connection: Connection): Promise<Made | string> {
  try {
    const d = await atDesk(w, (s) => deposit(connection, s, w.solana, waitsOf(plan)));
    return made(d.transaction, d.till, { request: d.request, vault: d.vault, token: d.token, raw: d.raw.toString() });
  } catch (e) {
    if (e instanceof TriggerRefused) return WHY[e.code] ?? SAY.notNow;
    throw e;
  }
}

/** Written on one that waits, whoever else writes at the same moment. Null: it waits no longer, or there
 *  was nothing to write. */
export async function noted(userId: string, id: string, what: (was: PlacedAt) => PlacedAt | null, outcome?: string): Promise<AgentAction | null> {
  for (;;) {
    const order = await actionOf(userId, id);
    const was = order && placedOf(order);
    const now = order?.state === "resting" && was ? what(was) : null;
    if (!order || !now) return null;
    if (await keepPlaced(order, now, outcome ?? order.outcome ?? undefined)) return { ...order, placed: now as unknown as AgentAction["placed"] };
  }
}

/** The signed deposit of an order that they never made, handed in once more. It is on chain and can't
 *  land a second time, so all that can come of it is the order. Its number, or null. `toEnd`: it is made
 *  so that it can be called off, and nobody is told that it is up. */
export async function handsOver(s: Session, w: AgentWallet, order: AgentAction, toEnd = false): Promise<string | null> {
  const [plan, built] = [planOf(order) as OrderPlan, builtOf(order)];
  const { request, token, raw } = built?.desk ?? {};
  const until = toEnd ? Math.max(plan.until, Date.now() + TO_END_MS) : plan.until;
  if (!built?.signed || !request || !token || !raw || until <= Date.now()) return null;
  // Written down first: one can show up late, and two for one deposit are one too many.
  const every = toEnd ? KNOWN_MS : AGAIN_MS;
  if (!(await noted(order.userId, order.id, (was) => (was.order === null && Date.now() - (was.handed ?? 0) > every ? { ...was, handed: Date.now() } : null)))) return null;
  try {
    const is = await place(s, w.solana, waitsOf(plan), { transaction: built.transaction, request, token, raw: BigInt(raw) }, built.signed, until);
    if (is === "unsure" || "refused" in is) return null;
    const up = (was: PlacedAt): PlacedAt => ({ ...was, order: is.id, deposit: was.deposit ?? is.signature });
    await noted(order.userId, order.id, (was) => (toEnd ? up(was) : { ...up(was), news: upSaid(plan) }), waitsSaid(plan, placedOf(order) as PlacedAt));
    return is.id;
  } catch (e) {
    if (!(e instanceof TriggerRefused) || e.code === "session") throw e;
    console.warn(`[max] ${order.id}: they still make no order for it: ${e.message}`);
    return null;
  }
}

/** What he says once it is off. */
type Off = { off: string };
/** It isn't, and whoever wanted it is told so. */
async function notOff(a: AgentAction, plan: CancelPlan, said: string): Promise<string> {
  if (!plan.itself) await noted(a.userId, plan.order, (was) => without(was, "off"));
  return said;
}

/** How much of a coin lies in the vault for one order, by the chain: all there is, without what the
 *  others have there. `words`: what the desk says of them just now, by action. Where it says that some of
 *  this one is still there, only what is certain counts against that: one that is up, and was set or
 *  traded so long ago that every node has it. */
export function shareIn(there: ReadonlyMap<string, bigint>, a: AgentAction, open: Open, all: readonly AgentAction[], words: ReadonlyMap<string, Open>): (token: string) => bigint {
  const gone = open.holds?.length === 0;
  const others = all.flatMap((x): { token: string; raw: string | bigint }[] => {
    const is = words.get(x.id);
    const sure = is !== undefined && isUp(is) && Date.now() - Math.max(x.endedAt?.getTime() ?? 0, is.last ?? 0) > MOMENT_MS;
    return x.id !== a.id && (gone || sure) ? ((is ? is.holds : placedOf(x)?.holds) ?? []) : [];
  });
  return shareOf(there, others);
}

/** What brings one back. From here on it fires no more, whether that is signed or not. Or it is off by
 *  then. A string is why there is nothing to sign. Throws `SignsIn`. */
export async function callOff(a: AgentAction, w: AgentWallet, plan: CancelPlan, connection: Connection): Promise<Made | Off | string> {
  const note = (more: (was: PlacedAt) => Partial<PlacedAt>) => noted(a.userId, plan.order, (was) => ({ ...was, ...more(was) }));
  // Written down first: one that is stopped and not brought back lies there and waits for nothing.
  const order = await note((was) => ({ stopped: was.stopped ?? "maybe", tried: Date.now(), ...(plan.itself ? {} : { off: true }) }));
  if (!order) return GONE;
  const placed = placedOf(order) as PlacedAt;
  try {
    return await atDesk(w, async (s) => {
      let id = placed.order ?? (placed.deposit && (await orderBy(s, placed.deposit))?.id) ?? null;
      id ??= await handsOver(s, w, order, true);
      if (id === null) return notOff(a, plan, NOT_UP);
      const number = id;
      if (number !== placed.order) await note(() => ({ order: number }));
      const { transaction, till, request, token, least, also, more } = await takeBack(connection, s, w.solana, id);
      await note(() => ({ stopped: "yes" }));
      return made(transaction, till, { request, order: id, back: written([{ token, raw: least }, ...(also ? [also] : [])]), ...(more ? { more } : {}) });
    });
  } catch (e) {
    if (!(e instanceof TriggerRefused)) throw e;
    // After the first withdrawal it was stopped as well, and only its money hasn't come.
    return notBack(a, w, plan, connection, e.stopped === true || a.step > 0);
  }
}

/** How one stands that was to be called off, asked once more: of them, and of the chain. Null: nobody
 *  can say. */
async function standsNow(a: AgentAction, w: AgentWallet, plan: CancelPlan, connection: Connection): Promise<Off | { ended: string } | { stopped: boolean } | null> {
  const all = await restingOf(a.userId, a.model);
  const order = all.find((x) => x.id === plan.order);
  // Somebody else has written down how it ended.
  if (!order) return (await actionOf(a.userId, plan.order))?.state === "cancelled" ? { off: IS_OFF } : { ended: GONE };
  const was = placedOf(order) as PlacedAt;
  const id = was.order;
  if (id === null) return null;
  const there = await liesThere(connection, all).catch(notKnown(a));
  const word = await atDesk(w, async (s) => ({ open: await orderBy(s, id), up: await orders(s, "active") })).catch(notKnown(a));
  if (!word?.open) return null;
  const words = new Map(all.flatMap((x) => word.up.filter((o) => o.id === placedOf(x)?.order).map((o) => [x.id, o] as const)));
  const is = await seen(order, word.open, there && shareIn(there, order, word.open, all, words), plan.itself === true);
  const { state } = is.action;
  if (state === "resting") return { stopped: !isUp(word.open) && word.open.state !== "filled" };
  if (state !== "cancelled") return { ended: is.said ?? GONE };
  return { off: is.said === null ? IS_OFF : offSaid(order, was, is.fills, is.back) };
}

/** Nothing brings it back just now: what is so. `stopped`: they said that it fires no more. */
async function notBack(a: AgentAction, w: AgentWallet, plan: CancelPlan, connection: Connection, stopped: boolean): Promise<Off | string> {
  const is = await standsNow(a, w, plan, connection);
  if (is && "off" in is) return is;
  if (is && "ended" in is) return is.ended;
  const order = await actionOf(a.userId, plan.order);
  if (!stopped && !is?.stopped && (!order || placedOf(order)?.stopped !== "yes")) return notOff(a, plan, NOT_OFF);
  await noted(a.userId, plan.order, (was) => ({ ...was, stopped: "yes" }));
  return NOT_BACK;
}

/** Nobody signed it, or nobody was left to make it: its end. */
export async function unsigned(a: AgentAction, w: AgentWallet, connection: Connection): Promise<Moved> {
  const plan = planOf(a);
  if (plan.do !== "cancel") return over(a, "failed", SAY.didntGo);
  const is = await notBack(a, w, plan, connection, builtOf(a) !== null);
  return typeof is === "string" ? over(a, "failed", is) : over(a, "done", is.off);
}

/* ── signing in ─────────────────────────────────────────────────────────── */

/** The wallet has to sign in at the desk before this one can go on. */
export async function signsFirst(a: AgentAction, w: AgentWallet): Promise<Moved> {
  try {
    return { action: a, job: jobOf(a, await challenge(w.solana), w), said: null };
  } catch (e) {
    return notKnown(a)(e) ?? still(a);
  }
}

/* ── what came of a deposit, or of what brings one back ─────────────────── */

/** They gave no answer, so they are asked again; or there is an order, and what they say of it can't be
 *  read. */
const noAnswer = (e: unknown): undefined | "unread" => {
  if (!(e instanceof TriggerRefused)) throw e;
  return e.code === "other" ? "unread" : undefined;
};

/** Hand it to the desk, which lands it. What it says is written down. `late`: nobody waits any more. */
async function handIn(a: AgentAction, w: AgentWallet, late: () => boolean): Promise<AgentAction> {
  const [plan, built] = [planOf(a) as OrderPlan | CancelPlan, builtOf(a) as Built];
  const desk = built.desk as NonNullable<Built["desk"]>;
  const signed = built.signed as string;
  for (;;) {
    try {
      const is = await atDesk(w, (s) =>
        plan.do === "order"
          ? place(s, w.solana, waitsOf(plan), { transaction: built.transaction, request: desk.request, token: desk.token as string, raw: BigInt(desk.raw as string) }, signed, plan.until)
          : tookBack(s, desk.order as string, desk.request, signed)
      );
      if (is === "unsure") return a;
      const says = "refused" in is ? { no: is.refused } : "id" in is ? { order: is.id as string } : {};
      await keepTold(a, { ...built, desk: { ...desk, ...says } }, "signature" in is ? is.signature : null);
      return await again(a);
    } catch (e) {
      // Nobody has read it, so the same bytes can be handed in once more.
      if (!(e instanceof TriggerRefused)) throw e;
      if (e.code !== "busy" || late()) return notKnown(a)(e) ?? a;
      await pause(LOOK_MS);
    }
  }
}

/** Its money is in the vault, so it waits from here on. */
async function set(a: AgentAction, placed: PlacedAt): Promise<Moved> {
  const up = placed.order !== null;
  const first = await rest(a, placed, up ? waitsSaid(planOf(a) as OrderPlan, placed) : "The order isn't up yet");
  const said = up ? "Done. It's waiting for its price." : "The money is set aside, and the order isn't up yet. I'll keep at it.";
  return { action: await again(a), job: null, said: first ? said : null };
}

/** A deposit has landed. What is left to know is the order's number. */
async function isIn(a: AgentAction, w: AgentWallet, built: Built, signature: string | null): Promise<Moved | null> {
  const desk = built.desk as NonNullable<Built["desk"]>;
  const now = Date.now();
  const handed = (a.sentAt as Date).getTime();
  const waits = (order: string | null) =>
    set(a, { order, deposit: signature, vault: desk.vault as string, holds: [{ token: desk.token as string, raw: desk.raw as string }], fills: [], asked: now, ...(order ? {} : { handed }) });
  if (desk.order || !signature) return waits(desk.order ?? null);
  const since = now - handed;
  const late = since > LATE_MS;
  const open = await atDesk(w, (s) => orderBy(s, signature)).catch((e) => (late ? null : noAnswer(e)));
  if (open) return waits(open === "unread" ? null : open.id);
  // Nobody is waited for for ever: it is asked after as long as it waits (asked.ts).
  if (late) return waits(null);
  // One can show up late, and two for one deposit are one too many.
  if (open === undefined || since < KNOWN_MS) return null;
  if (desk.again) return waits(null);
  // The very same bytes once more: what is on chain can't land again, so all that can come of it is
  // the order.
  if (await handsAgain(a, { ...built, desk: { ...desk, again: true } })) await handIn(await again(a), w, () => true);
  return null;
}

/** What was left of an order has landed in the wallet, or one of its two coins has. */
async function isBack(a: AgentAction, w: AgentWallet, plan: CancelPlan, built: Built, anew: (a: AgentAction) => Promise<Moved>): Promise<Moved> {
  const { order: id, request, back = [], more } = built.desk as NonNullable<Built["desk"]>;
  const order = await noted(a.userId, plan.order, (was) => ({
    ...was,
    stopped: "yes",
    back: [...(was.back ?? []).filter((x) => x.by !== request), ...back.map((x) => ({ ...x, by: request }))],
    holds: more ? was.holds.filter((h) => !back.some((x) => x.token === h.token)) : [],
  }));
  if (order && more) return (await nextStep(a)) ? anew(await again(a)) : still(await again(a));
  // Somebody else has written down its end, and has told it.
  if (!order) return over(a, "done", offAs(back, plan.name));

  const was = placedOf(order) as PlacedAt;
  const came = counted(was.back ?? []);
  // What was traded of it before it was stopped. Where nobody says so now, the next look ends it.
  const open = await atDesk(w, (s) => orderBy(s, id as string)).catch(() => null);
  const fills = open ? fillsOf(planOf(order) as OrderPlan, open, was.fills) : was.fills;
  const said = offSaid(order, was, fills, came);
  if (open) {
    const ends = brokeOff(order, fills, came);
    const now: PlacedAt = { ...was, order: open.id, holds: [], fills, asked: Date.now(), told: "over" };
    if (plan.itself) await endResting(order, ends.state, { ...now, news: ends.said }, ends.outcome);
    else await endResting(order, "cancelled", without(now, "news"), ["It was called off.", ...partly(order, fills)].join(" "));
  } else if (!plan.itself) await noted(a.userId, plan.order, (p) => without({ ...p, told: "over" }, "news"));
  return over(a, "done", plan.itself ? offAs(back, plan.name) : said);
}
const offAs = (back: readonly { token: string; raw: string }[], name: string): string => {
  const free = freeSaid(counted(back), name);
  return free ? `${IS_OFF.slice(0, -1)}, and ${free}.` : IS_OFF;
};

/** What became of a deposit. `end`: as the chain tells it; null: nobody has a record of it any more. */
async function deposited(a: AgentAction, w: AgentWallet, plan: OrderPlan, built: Built, end: End | null, connection: Connection): Promise<Moved | null> {
  const desk = built.desk as NonNullable<Built["desk"]>;
  if (end && end !== "never" && !end.failed) return isIn(a, w, built, end.signature);
  if (!end || end === "never") {
    const id = end ? null : (desk.order ?? a.txId);
    const open = id ? await atDesk(w, (s) => orderBy(s, id)).catch(noAnswer) : null;
    if (open && open !== "unread" && (open.holds === null || open.holds.length > 0 || open.left < open.raw || open.back.length > 0)) return isIn(a, w, built, a.txId);
    // A node that has seen nothing of it can be wrong, and then the wallet shows it, or the vault:
    // what is called over here may be ordered again.
    const others = await restingOf(a.userId, a.model);
    const [now, there] = await Promise.all([inIt(connection, w.solana, plan.coin).catch(notKnown(a)), liesThere(connection, [a, ...others]).catch(notKnown(a))]);
    if (!now || !there || !built.had) return null;
    const is = wentThrough(plan, built, now, shareOf(there, others.flatMap((x) => placedOf(x)?.holds ?? []))(desk.token as string));
    if (is !== false && Date.now() - built.at <= LATE_MS) return null;
    // Nobody can tell: then it is looked for there as long as it takes.
    if (is || (is === null && !end)) return isIn(a, w, built, a.txId);
  }
  return over(a, "failed", (desk.no && WHY[desk.no]) ?? SAY.didntGo);
}

/** What became of what brings one back. */
async function broughtBack(a: AgentAction, w: AgentWallet, plan: CancelPlan, built: Built, end: End | null, anew: (a: AgentAction) => Promise<Moved>, connection: Connection): Promise<Moved> {
  if (end && end !== "never" && !end.failed) return isBack(a, w, plan, built, anew);
  if (!end || end === "never") {
    const is = await standsNow(a, w, plan, connection);
    if (is && "off" in is) return over(a, "done", is.off);
    if (is && "ended" in is) return over(a, "failed", is.ended);
  }
  // Of what lies there nothing can be paid out twice, so another one does no harm.
  if (a.step + 1 < MOST_TRIES && (await nextStep(a))) return anew(await again(a));
  return over(a, "failed", NOT_BACK);
}

/** One look at how it stands. Null: nothing is certain yet. */
async function once(a: AgentAction, w: AgentWallet, anew: (a: AgentAction) => Promise<Moved>, connection: Connection): Promise<Moved | null> {
  const [plan, built] = [planOf(a) as OrderPlan | CancelPlan, builtOf(a) as Built];
  const end = await onChain(a, built, w.solana, connection).catch(notKnown(a));
  if (!end && Date.now() - built.at <= LATE_MS) return null;
  if (!end || end === "never" || end.failed) console.warn(`[max] ${a.id}: ${!end ? "nobody has a record of it" : end === "never" ? "never on chain" : `failed on chain in ${end.signature}`}`);
  return plan.do === "order" ? deposited(a, w, plan, built, end, connection) : broughtBack(a, w, plan, built, end, anew, connection);
}

/** Follow one that was handed in signed. `first`: by this very request, and only that one hands it on.
 *  `anew`: makes its next transaction (carry.ts). */
export async function followDesk(a: AgentAction, w: AgentWallet, first: boolean, anew: (a: AgentAction) => Promise<Moved>, connection: Connection, ms = FOLLOW_MS): Promise<Moved> {
  let now = a;
  let late = false;
  const timer = setTimeout(() => (late = true), ms);
  try {
    if (first) now = await handIn(a, w, () => late);
    for (;;) {
      const is = await once(now, w, anew, connection);
      if (is) return is;
      now = await again(now);
      if (now.state !== "working" || now.step !== a.step || late) return still(now);
      await pause(LOOK_MS);
    }
  } catch (e) {
    if (e instanceof SignsIn) return signsFirst(now, w);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* ── what came of an order ──────────────────────────────────────────────── */

/** Does it wait for its price, as they tell it, or is it being filled? */
const isUp = (open: Open): boolean => open.state === "waits" || open.state === "filling";

/** What was traded of it, as far as they say: one purchase and one sale at the most, each all of it so
 *  far. Nothing is made up, so a side that they tell by half is left out. */
export function fillsOf(plan: OrderPlan, open: Open, was: readonly Leg[]): Leg[] {
  const used = open.raw - open.left;
  const { got, bought: kept } = open;
  const dollarsIn = got?.token === USDC_MINT ? got.raw : 0n;
  const legs: Record<Leg["side"], { units: bigint; usd: bigint }> = { buy: { units: 0n, usd: 0n }, sell: { units: 0n, usd: 0n } };
  if (plan.order.then === "buy") {
    legs.buy = { units: (got?.token === plan.coin ? got.raw : kept) ?? 0n, usd: used };
    // What it bought stays in the vault until it is sold again or paid out.
    if (kept !== null && open.holds) legs.sell = { units: kept - lies(open.holds, plan.coin) - lies(open.back, plan.coin), usd: dollarsIn };
  } else legs.sell = { units: used, usd: dollarsIn };
  return (["buy", "sell"] as const).flatMap((side) => {
    const before = legOf(was, side);
    const [units, usdMicro] = [legs[side].units, legs[side].usd];
    if (units <= 0n || usdMicro <= 0n) return before ? [before] : [];
    const same = before?.units === String(units) && before.usdMicro === String(usdMicro);
    return [same ? before : { side, units: String(units), usdMicro: String(usdMicro), at: open.last ?? Date.now() }];
  });
}

/** What came of it until then, as its card writes it. */
function partly(order: AgentAction, fills: readonly Leg[]): string[] {
  const plan = planOf(order) as OrderPlan;
  return before(fills, (l) => `${shownUnits(unitsOf(plan, l))} ${cardOf(order).coin?.symbol ?? plan.name}`);
}

interface Ends {
  state: "done" | "cancelled" | "expired";
  said: string;
  /** The same on its card. */
  outcome: string;
}

/** The end of one that wasn't filled: what was traded of it all the same, and what is free again. */
function brokeOff(a: AgentAction, fills: readonly Leg[], back: readonly Lies[]): Ends {
  const plan = planOf(a) as OrderPlan;
  // One that was called off was called off, however late its money comes.
  const ranOut = !placedOf(a)?.off && Date.now() >= plan.until - 60_000;
  const free = freeSaid(back, plan.name);
  const is = free ? [whole(free)] : [];
  return {
    state: ranOut ? "expired" : "cancelled",
    said: [`${yours(plan)} ${ranOut ? "ran out" : "was called off"}.`, ...before(fills, heardAs(plan)), ...is].join(" "),
    outcome: [ranOut ? "It ran out." : "It was called off.", ...partly(a, fills), ...is].join(" "),
  };
}

/** What has come back of one that wasn't filled, once nothing of it lies there any more. */
const cameOf = ({ coin, order }: OrderPlan, open: Open): Lies[] => {
  const all = [...open.back, ...(open.holds ?? [])];
  return all.length > 0 ? all : [{ token: order.then === "buy" ? USDC_MINT : coin, raw: open.left }];
};

/** What can still lie in the vault of one that is over by their word: whatever had to leave it for that,
 *  and whatever they say is left. */
function mayLie(plan: OrderPlan, was: PlacedAt, open: Open): Lies[] {
  const { coin, order, decimals, perToken } = plan;
  const all = [...(open.holds ?? []), ...(open.state === "filled" ? counted(was.holds) : cameOf(plan, open))];
  // Bought to be sold again, and nobody says how much of it is there: about so much can be.
  if (order.then === "buy" && order.profit && order.loss && (open.holds === null || open.state === "filled")) all.push({ token: coin, raw: BigInt(Math.floor((order.units / perToken) * 10 ** decimals)) });
  const most = new Map<string, bigint>();
  for (const { token, raw } of all) if (raw > (most.get(token) ?? 0n)) most.set(token, raw);
  return [...most].map(([token, raw]) => ({ token, raw }));
}

/** Is it over, and how? Null: it isn't. `there`: how much of a coin lies in the vault for it; null where
 *  that could not be read. */
function endOf(a: AgentAction, open: Open, fills: readonly Leg[], there: ((token: string) => bigint) | null): Ends | null {
  if (isUp(open) || !there) return null;
  const [plan, was] = [planOf(a) as OrderPlan, placedOf(a) as PlacedAt];
  // Whatever they say, it isn't over as long as some of it still lies there: nobody would look for that
  // money any more. (What rounding leaves behind is less than a hundredth.)
  if (mayLie(plan, was, open).some(({ token, raw }) => there(token) * 100n >= raw)) return null;
  // They say that it lies there and the vault doesn't have it: a node can be a moment behind.
  if (open.holds?.length !== 0 && Date.now() - Math.max(a.endedAt?.getTime() ?? 0, open.last ?? 0) < MOMENT_MS) return null;
  if (open.state !== "filled") return brokeOff(a, fills, cameOf(plan, open));
  const { name, order } = plan;
  const [buy, sale] = [legOf(fills, "buy"), legOf(fills, "sell")];
  const hit = `${name} got to your price.`;
  if (order.then === "sell" || (order.profit && order.loss)) {
    const outcome = sale ? `It was sold for ${paid(sale)}.` : "It was sold.";
    return { state: "done", said: `${hit} ${outcome}`, outcome };
  }
  if (!buy) return { state: "done", said: `${hit} It was bought.`, outcome: "It was bought." };
  return {
    state: "done",
    said: `${hit} You got ${heardAs(plan)(buy)} for ${paid(buy)}.`,
    outcome: `You got ${shownUnits(unitsOf(plan, buy))} ${cardOf(a).coin?.symbol ?? name} for ${paid(buy)}.`,
  };
}

/** What has come of an order that waits, written down by whoever sees it first. What there is to say of it
 *  stays with it until a phone has it. `tells`: of its end, whoever asked says that now (false). */
export async function seen(a: AgentAction, open: Open, there: ((token: string) => bigint) | null = null, tells = true): Promise<Moved & { fills: Leg[]; back: Lies[] }> {
  const [plan, was] = [planOf(a) as OrderPlan, placedOf(a) as PlacedAt];
  const [fills, up] = [fillsOf(plan, open, was.fills), isUp(open)];
  // As they say; and where it is over by their word, what the chain still has of it. Where nobody can say
  // that now, it stays as it was.
  const lie = up ? open.holds : there && mayLie(plan, was, open).map(({ token, raw }) => ({ token, raw: there(token) < raw ? there(token) : raw }));
  const now: PlacedAt = { ...was, order: open.id, deposit: was.deposit ?? open.deposit, holds: lie ? written(lie.filter((x) => x.raw > 0n)) : was.holds, fills, asked: Date.now() };
  // What they said themselves a moment ago, their list can be behind.
  const halts = up && Date.now() - (was.tried ?? 0) < AGAIN_MS;
  if (!up && open.state !== "filled") now.stopped = "yes";
  else if (!halts) delete now.stopped;

  const ends = endOf(a, open, fills, there);
  if (ends) {
    const says = was.told !== "over";
    const first = await endResting(a, ends.state, { ...without(now, "news"), holds: [], told: "over", ...(says && tells ? { news: ends.said } : {}) }, ends.outcome);
    return { action: await again(a), job: null, said: first && says ? ends.said : null, fills, back: cameOf(plan, open) };
  }
  // The purchase is made, and the sale that goes with it waits from here on.
  const buy = legOf(fills, "buy");
  const turned = buy && now.stopped !== "yes" && was.told !== "bought" && plan.order.then === "buy" && orderLeft(plan, now).then === "sell";
  const said = turned
    ? `${plan.name} got to your price. You got ${heardAs(plan)(buy)} for ${paid(buy)}. Now it waits to be sold.`
    : was.order === null && up
      ? upSaid(plan)
      : null;
  const first = await keepPlaced(a, { ...now, ...(turned ? { told: "bought" } : {}), ...(said ? { news: said } : {}) }, waitsSaid(plan, now));
  return { action: await again(a), job: null, said: first ? said : null, fills, back: [] };
}
