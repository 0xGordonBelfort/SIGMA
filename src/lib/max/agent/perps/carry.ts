// A perps order that was said yes to, seen through to its end.
//
// ══════════════════════════════════════════════════════════════════════════
//  ONE DEVICE, ONE KEY, ONE NUMBER: SO IT CAN'T HAPPEN TWICE
// ══════════════════════════════════════════════════════════════════════════
// The device sends the order to the exchange itself, and its answer can be lost on the way
// back. So an action is given to one key, the first that says it is ready, and with it goes the
// one number that key may send it with. The exchange takes no number twice from the same key and
// nothing after the time it was told, so however often it is sent, it is there once or never.
// The order also carries a name made from the action's id, and by that it is found again.
//
// What a device reports ends nothing by itself. The server looks at the exchange, by the model's
// own address, and says what it saw there. "Nothing was traded" is only said when the exchange
// has never had the order and can't get it any more.

import "server-only";
import { createHash } from "node:crypto";
import { sameLevel } from "@/features/perps/phone/perpSent";
import { actionOf, finish, keepBuilt, keepId, keepSigned, planOf, walletOf, type AgentAction, type Built } from "../store";
import type { ModelId } from "../types";
import { openNow, seen, shownUpTo, tradedBy, type Position, type Seen } from "./book";
import { reasonOf } from "./reasons";
import { LEVELS, type Levels, type LevelsAct, type PerpDone, type PerpJob, type PerpPlan } from "./types";
import { cancelledSaid, closedSaid, filledFirst, levelsSet, notSaid, openedSaid, partOf, PERP_SAY } from "./words";

/** So long the exchange takes it, from when it was given to a key. */
export const TAKES_MS = 30_000;
/** So long after that the device may still be busy with it: a stop loss that has to be set again. */
const TIDIES_MS = 30_000;
/** A clock here and one there are never quite the same. */
const SLACK_MS = 10_000;
/** So long after the yes a device can say that it is ready. */
const READY_MS = 65_000;
/** The phone that said yes has the job already. So much later it is given out again. */
const AGAIN_MS = 8_000;
/** With less time than this nothing is begun any more. */
const LEAST_MS = 5_000;
/** What the exchange has taken is in all of its lists after a moment. So long that can take. */
const LISTED_MS = 8_000;
/** Its two long lists are asked for no oftener than this (book.ts). */
const LISTS_EVERY_MS = 3_000;
/** A device says that an order was taken, and the exchange doesn't know of it. So long after the last
 *  moment at which it could be, there is none. */
const LOST_MS = 2 * 60_000;
/** So long one request follows an order. */
const FOLLOW_MS = 12_000;
const LOOK_EVERY_MS = 1_500;

export interface PerpMoved {
  action: AgentAction;
  job: PerpJob | null;
  /** What Max says to it. Null: nothing new. */
  said: string | null;
}

const perpOf = (a: AgentAction) => planOf(a) as unknown as PerpPlan;
const yesAt = (a: AgentAction): number => (a.yesAt ?? a.createdAt).getTime();
const still = (action: AgentAction): PerpMoved => ({ action, job: null, said: null });
const anew = async (a: AgentAction): Promise<AgentAction> => (await actionOf(a.userId, a.id)) ?? a;
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** It is over, and this is what he says. Somebody else may have said so before. */
async function over(a: AgentAction, { state, said }: End): Promise<PerpMoved> {
  const first = await finish(a, state, said);
  return { action: await anew(a), job: null, said: first ? (state === "done" ? `Done. ${said}` : said) : null };
}
interface End {
  state: "done" | "failed";
  said: string;
}
const failed = (said: string): End => ({ state: "failed", said });
const done = (said: string): End => ({ state: "done", said });

/* ── giving it out ──────────────────────────────────────────────────────── */

/** AgentAction.built of one of these: the key it was given to. */
interface Given {
  key: string;
  /** Its number at the exchange, and when nothing is taken any more. */
  nonce: number;
  till: number;
}
const givenOf = (a: AgentAction) => a.built as unknown as Given | null;
const keep = (g: Given) => g as unknown as Built;

/** What the exchange knows the order by: 16 bytes of our own. */
export const cloidOf = (id: string): string => `0x${createHash("sha256").update(`max ${id}`).digest("hex").slice(0, 32)}`;

const readyJob = (a: AgentAction): PerpJob => ({ do: "perp", action: a.id, ask: { step: "ready", account: perpOf(a).account } });
const doJob = (a: AgentAction, { key, nonce, till }: Given): PerpJob => {
  const { account, what } = perpOf(a);
  return { do: "perp", action: a.id, ask: { step: "do", account, key, cloid: cloidOf(a.id), nonce, till, left: till - Date.now(), what } };
};
/** The job for the key it was given to, and again while there is time for it. */
const handOut = (a: AgentAction, g: Given): PerpMoved => (!a.sentAt && g.till - Date.now() >= LEAST_MS ? { action: a, job: doJob(a, g), said: null } : still(a));

/** It was said yes to just now. */
export const startPerp = (a: AgentAction): PerpMoved => ({ action: a, job: readyJob(a), said: null });

/** A device has a key for this account. The first one gets it. */
async function give(a: AgentAction, key: string): Promise<PerpMoved> {
  const { act } = perpOf(a).what;
  const w = await walletOf(a.userId, a.model as ModelId);
  // Paused since the yes, or gone with the account, and nobody has been given anything yet.
  if (!w || (act === "open" && w.pausedAt)) return over(a, failed(w ? PERP_SAY.paused : notSaid("refused", act)));
  const now = Date.now();
  await keepBuilt(a, keep({ key, nonce: now, till: now + TAKES_MS }), key);
  const is = await anew(a);
  const given = givenOf(is);
  return is.state === "working" && given?.key === key ? handOut(is, given) : still(is);
}

/* ── what a device hands in ─────────────────────────────────────────────── */

export async function takePerp(a: AgentAction, said: PerpDone): Promise<PerpMoved> {
  if (a.state !== "working") return still(a);
  const given = givenOf(a);
  if ("ready" in said) {
    if (!given) return give(a, said.ready);
    return given.key === said.ready ? handOut(a, given) : still(a);
  }
  if ("not" in said && !given) return said.key === null ? over(a, failed(notSaid(said.not, perpOf(a).what.act))) : still(a);
  // Nobody answered that device. It gets the job again with the next question, while there's time.
  if ("unsure" in said) return given && !a.sentAt && Date.now() < given.till ? still(a) : lookPerp(a);
  // Another device's word about it counts for nothing.
  if (!given || a.sentAt || ("did" in said ? said.did : said.key) !== given.key) return lookPerp(a);

  if ("did" in said) {
    // From here on nobody is told that nothing happened, unless the exchange says so.
    await keepSigned(a, keep(given), null);
    const is = await anew(a);
    return is.state === "working" && is.sentAt ? follow(is, FOLLOW_MS) : still(is);
  }
  // It was turned down, so it can't come any more. What the exchange shows counts all the same.
  return follow(a, FOLLOW_MS, failed(notSaid(said.not, perpOf(a).what.act)));
}

/* ── "what became of it?" ───────────────────────────────────────────────── */

/** Move one along as far as it goes in `ms`. */
export async function lookPerp(a: AgentAction, ms = FOLLOW_MS): Promise<PerpMoved> {
  if (a.state !== "working") return still(a);
  const given = givenOf(a);
  if (!given) {
    // Nobody was given anything, so nothing can be out.
    const since = Date.now() - yesAt(a);
    if (since > READY_MS) return over(a, failed(notSaid("refused", perpOf(a).what.act)));
    return since > AGAIN_MS ? { action: a, job: readyJob(a), said: null } : still(a);
  }
  if (!a.sentAt) {
    if (given.till - Date.now() >= LEAST_MS) return handOut(a, given);
    // The device may still be at it, or be putting its stop loss right.
    if (Date.now() < given.till + TIDIES_MS + SLACK_MS) return still(a);
  }
  return follow(a, ms);
}

/** What the exchange shows of it. "nothing": not a trace. "wait": it isn't settled there. */
type Shows = End | "nothing" | "wait";
/** One look at it. */
interface Look {
  /** Nothing that was asked for before this, and of the two long lists before that. */
  now: number;
  lists: number;
  /** What was done is in all of the exchange's lists by now. */
  settled: boolean;
  /** Nobody is at it any more, so it stays as it is. */
  last: boolean;
  /** The device was turned down, and this is what to say where the exchange shows nothing of it. */
  turned: End | null;
}

/** Look at the exchange until it is settled there, or until `ms` are over. */
async function follow(a: AgentAction, ms: number, turned: End | null = null): Promise<PerpMoved> {
  const { till } = givenOf(a) as Given;
  const began = Date.now();
  /** When the device said that it was through with it. */
  const told = a.sentAt?.getTime() ?? (turned ? began : null);
  for (;;) {
    const now = Date.now();
    const last = now >= till + TIDIES_MS + SLACK_MS;
    const settled = last || (told !== null && now - told > LISTED_MS);
    const shows = await shown(a, { now, lists: Math.max(began, now - LISTS_EVERY_MS), settled, last, turned }).catch((e: unknown): Shows => {
      // The exchange could not be asked, which says nothing.
      console.warn(`[max] ${a.id}: not known yet:`, e instanceof Error ? `${e.name}: ${e.message}` : e);
      return "wait";
    });
    if (typeof shows !== "string") return over(a, shows);
    if (shows === "nothing") {
      if (turned) return over(a, turned);
      // It can't be taken any more, and it isn't there. That counts where what the exchange shows goes
      // beyond that moment: one that stands still knows nothing of what came after.
      const { account, what } = perpOf(a);
      const gone = a.sentAt ? now >= till + LOST_MS : last;
      if (gone && (await shownUpTo(account, now).catch(() => 0)) > till) return over(a, failed(notSaid("refused", what.act)));
    }
    if (Date.now() + LOOK_EVERY_MS > began + ms) return still(await anew(a));
    await pause(LOOK_EVERY_MS);
  }
}

async function shown(a: AgentAction, { now, lists, settled, last, turned }: Look): Promise<Shows> {
  const plan = perpOf(a);
  const { what, account } = plan;
  /** What is open in its market. With its levels that is the longer way. */
  const on = async (levels: boolean) => (await openNow(account, { since: now, ...(levels ? { lists } : {}) })).find((p) => p.coin === what.coin) ?? null;
  const trades = (is: Seen, coins: number | null) => tradedBy(account, is.order, { since: lists, coins });
  if (what.act === "levels") return levelsShown(what, plan.was ?? NONE, await on(true), settled);
  if (what.act === "cancel") {
    const is = await seen(account, what.order, now);
    if (!is) return failed(notSaid("gone", "cancel"));
    if (is.status === "open") return "nothing";
    const part = is.coins > 0 ? await trades(is, null) : null;
    if (is.coins > 0 && !part && !settled) return "wait";
    const its = is.status === "filled" || part ? await on(LEVELS.some((k) => what[k] !== null)) : null;
    const there = its?.side === what.side ? its : null;
    // What is open was to have them, and they can have gone with the rest (hand.ts sees to it).
    const missing = there ? LEVELS.filter((k) => what[k] !== null && there.all[k].length === 0) : [];
    if (missing.length > 0 && !settled) return "wait";
    const o = there && { name: there.name, side: there.side, leverage: there.leverage, putIn: there.putIn, price: there.entry, filled: "all" as const, waitsFor: null, missing };
    return is.status === "filled" ? failed(filledFirst(o)) : done(cancelledSaid(o));
  }

  const is = await seen(account, cloidOf(a.id), now);
  if (!is) return "nothing";
  // What waits is told by the action it came with (book.ts), and this is how it is found there.
  if (!a.txId) await keepId(a, String(is.order));
  const open = is.status === "open";
  // It was to be made at once, or is not to be there at all: the device takes it off again.
  if (open && !last && (turned || what.act === "close" || what.at === null)) return "wait";

  const wanted = what.act === "open" ? LEVELS.filter((k) => what[k] !== null) : [];
  const there = what.act === "open" && is.coins > 0 ? await on(wanted.length > 0) : null;
  const its = there?.side === what.side ? there : null;
  let { coins } = is;
  let price: number | null = null;
  let profitUsd: number | null = null;
  // Where all that is open there is this order's, it was opened at that price.
  if (its && sameSize(its.coins, coins)) price = its.entry;
  else if (coins > 0 || !open) {
    // How much of one was traded that was cut short, and at what, the list of trades says for sure.
    const t = await trades(is, is.status === "filled" || open ? coins : null);
    if (!settled && !(turned && !t) && !(t && (t.coins > coins || sameSize(t.coins, coins)))) return "wait";
    if (!t && !open && is.status !== "filled") {
      // "Canceled" is all it says of one that the device took off itself: that one knows why.
      const why = reasonOf(is.status);
      if (turned) return why === "refused" ? turned : failed(notSaid(why, what.act));
      // Its row says that some of it was traded, and the list doesn't have that. With nothing open there
      // it wasn't. Otherwise the list has time until nobody is at it any more. Then the row counts, if it
      // says how much was left: some of those that were cut short have nothing there.
      const some = coins > 0 && (what.act === "close" || there !== null);
      if (some && !last) return "wait";
      if (!some || coins >= is.of) return failed(notSaid(why, what.act));
    }
    if (t) ({ coins, price, madeUsd: profitUsd } = t);
  }
  const part = Math.min(1, coins / is.of);
  if (what.act === "close") return part === 0 ? failed(notSaid("nobody", "close")) : done(closedSaid({ name: plan.name, whole: whole(part), part: partOf(what.share), price, profitUsd }));

  // Nothing is open any more: then one of the two has closed it already, and none is missing.
  const missing = its ? wanted.filter((k) => !among(its.all[k], what[k])) : [];
  if (part > 0 && wanted.length > 0 && !settled && (!its || missing.length > 0)) return "wait";
  return done(
    openedSaid({
      name: plan.name,
      side: what.side,
      leverage: what.leverage,
      putIn: plan.putIn * part,
      price,
      filled: part === 0 ? "none" : whole(part) ? "all" : "some",
      waitsFor: open ? is.at : null,
      missing,
    })
  );
}
const NONE: Levels = { takeProfit: null, stopLoss: null };

const sameSize = (a: number, b: number): boolean => Math.abs(a / b - 1) < 1e-6;
const whole = (part: number): boolean => part >= 0.9995;
/** Is a level as it was asked for? */
const asAsked = (is: readonly number[], at: number | null): boolean => (at === null ? is.length === 0 : is.length > 0 && is.every((x) => sameLevel(x, at)));
const among = (is: readonly number[], at: number | null): boolean => at !== null && is.some((x) => sameLevel(x, at));

function levelsShown(what: LevelsAct, was: Levels, p: Position | null, settled: boolean): Shows {
  if (p?.side !== what.side) return failed(notSaid("gone", "levels"));
  const not = LEVELS.filter((k) => !asAsked(p.all[k], what[k]));
  if (not.length === 0) return done(levelsSet(what));
  if (LEVELS.filter((k) => was[k] !== what[k]).every((k) => not.includes(k))) return "nothing";
  if (!settled) return "wait";
  const missing = not.filter((k) => what[k] !== null && !among(p.all[k], what[k]));
  return failed(levelsSet(what, missing, not.filter((k) => !missing.includes(k))));
}
