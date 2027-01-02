// What the device does for a model's perps account: it holds the key that may trade there, sends
// an order with the very engine of the app's own perps page (features/perps/hl/exec.ts), and says
// what became of it. And it moves dollars in and out, by a slide.
//
// The key is made here and never leaves this device. It can place and cancel orders for this one
// account and can't move its money. What lets it in is approved by the model's own wallet without
// a word, as the app's own page has its key approved by the person's.
//
// ── SENT AGAIN IS NOT SENT TWICE ──
// On a weak signal an order can get there while its answer is lost. So the one order of a job has
// one number (`nonce`), whichever way it is sent again and from whichever tab: the exchange takes
// a number once. It says so, or it says that it has the order, and then what is there is looked
// at instead. "It didn't happen" is only ever said where the exchange turned it down, or where
// nothing was sent at all.

import { ApiRequestError, TransportError, type ExchangeClient } from "@nktkas/hyperliquid";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { getAgent, probeWritable, putAgent, type AgentRecord } from "@/features/perps/client/agentStore";
import { pickSlot } from "@/features/perps/client/slots";
import { BUILDER_ADDRESS, BUILDER_FEE_TENTHS_BP, PERPS_AGENT_TTL_DAYS } from "@/features/perps/config";
import type { SignedTestnetApproval, TestnetApprovalRequest } from "@/features/perps/hl/approvals";
import * as exec from "@/features/perps/hl/exec";
import { notingRateLimits } from "@/features/perps/hl/readBudget";
import { agentExchange, assertTestnetClient, postTestnetApproval, testnetInfo, testnetTransport } from "@/features/perps/hl/testnetClients";
import { sameLevel } from "@/features/perps/phone/perpSent";
import type { ModelId } from "../types";
import { reasonIn, reasonOf, saysRepeat } from "./reasons";
import { assertPostable, type Move, type MoveWay, type SignedMove, type SignMove } from "./send";
import { levelsOn } from "./sums";
import { ADDRESS, LEVELS, perpDoneOf, type CancelAct, type CloseAct, type Level, type Levels, type LevelsAct, type Not, type OpenAct, type PerpAsk, type PerpDone, type PerpJob } from "./types";
import { movedBefore, MOVE_SAY } from "./words";

type Hex = `0x${string}`;
type Do = Extract<PerpAsk, { step: "do" }>;
/** The model's own wallet says yes to a key, or to Sigma's share (signHyperliquidTestnetApproval). */
export type Approve = (o: { address: string; request: TestnetApprovalRequest }) => Promise<SignedTestnetApproval>;

/** What it needs of the browser. The checks hand in their own. */
export interface Around {
  keys: { writable: () => Promise<void>; get: (account: string) => Promise<AgentRecord | null>; put: (r: AgentRecord) => Promise<void> };
  /** One at a time, over all the tabs of this browser. */
  alone: <T>(name: string, work: () => Promise<T>) => Promise<T>;
  /** What became of an action here, for another tab that is given it as well. */
  told: { get: (action: string) => PerpDone | null; put: (action: string, is: PerpDone) => void };
  /** Dollars that were sent and that nobody has answered, by the account they are about. */
  moves: { get: (account: string) => Sent | null; put: (account: string, is: Sent | null) => void };
  now: () => number;
  wait: (ms: number) => Promise<void>;
}

/** A short list that all the tabs of this browser share, the newest first. Without a storage it lasts
 *  as long as the page. */
function shared(name: string, most = 8) {
  let here: [string, unknown][] = [];
  const all = (): [string, unknown][] => {
    try {
      const list: unknown = JSON.parse(localStorage.getItem(name) ?? "[]");
      return Array.isArray(list) ? list.filter((x): x is [string, unknown] => Array.isArray(x)) : [];
    } catch {
      return here;
    }
  };
  return {
    get: (id: string): unknown => all().find(([x]) => x === id)?.[1],
    put: (id: string, is: unknown): void => {
      here = [...(is === null ? [] : [[id, is] as [string, unknown]]), ...all().filter(([x]) => x !== id)].slice(0, most);
      try {
        localStorage.setItem(name, JSON.stringify(here));
      } catch {
        // As above.
      }
    },
  };
}
const toldHere = shared("sigma_max_perps");
const movesHere = shared("sigma_max_perps_moves");
const browser: Around = {
  keys: { writable: probeWritable, get: getAgent, put: putAgent },
  alone: async (name, work) => {
    if (typeof navigator === "undefined" || !navigator.locks) return work();
    let out: { is: Awaited<ReturnType<typeof work>> } | undefined;
    await navigator.locks.request(`sigma-max-perps ${name}`, async () => void (out = { is: await work() }));
    return (out as NonNullable<typeof out>).is;
  },
  told: { get: (action) => perpDoneOf(toldHere.get(action)), put: toldHere.put },
  moves: { get: (account) => sentOf(movesHere.get(account)), put: movesHere.put },
  now: () => Date.now(),
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
};

const UNSURE: PerpDone = { unsure: true };
const AGAIN_MS = 700;
const wordsOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** The exchange had this number already: whatever was sent with it first has arrived. */
const isRepeat = (e: unknown): boolean => !(e instanceof TransportError) && saysRepeat(wordsOf(e));

/* ── a key for this account ─────────────────────────────────────────────── */

const DAY_MS = 86_400_000;
/** A key that runs out sooner than this is not begun with. */
const STILL_GOOD_MS = 3_600_000;
/** So long it is tried. */
const READY_MS = 25_000;
/** The wallets come up a few seconds after the page. */
const NOT_UP_YET = /PRIVY_SDK_NOT_MOUNTED|EVM_EMBEDDED_WALLET_NOT_FOUND/;
const UP_MS = 6_000;
/** An approved key is listed after a moment, and what is sent before is turned down. */
const LISTED_LOOKS = 12;
const LISTED_EVERY_MS = 400;

async function ready(account: string, approve: Approve, around: Around): Promise<PerpDone> {
  const no = (why: Not): PerpDone => ({ not: why, key: null });
  try {
    await around.keys.writable();
  } catch {
    return no("key"); // one that can't be kept would be gone with the page
  }
  const user = account as Hex;
  const info = notingRateLimits(testnetInfo(), "testnet");
  const began = around.now();
  const approved = async (request: TestnetApprovalRequest): Promise<void> => {
    for (;;) {
      try {
        return await postTestnetApproval(await approve({ address: account, request }));
      } catch (e) {
        if (!NOT_UP_YET.test(wordsOf(e)) || around.now() - began > UP_MS) throw e;
        await around.wait(500);
      }
    }
  };
  for (;;) {
    try {
      const [fee, listed, had] = await Promise.all([BUILDER_ADDRESS ? info.maxBuilderFee({ user, builder: BUILDER_ADDRESS as Hex }) : 0, info.extraAgents({ user }), around.keys.get(account)]);
      if (BUILDER_ADDRESS && Number(fee) < BUILDER_FEE_TENTHS_BP) await approved({ kind: "approveBuilderFee" });
      const now = around.now();
      const agents = listed.map((a) => ({ ...a, address: a.address.toLowerCase() }));
      if (had && had.validUntil > now + STILL_GOOD_MS && agents.some((a) => a.address === had.agentAddress && a.validUntil > now)) return { ready: had.agentAddress };

      // A new one every time: the exchange wants no address used again.
      const agentKey = generatePrivateKey();
      const agentAddress = privateKeyToAccount(agentKey).address.toLowerCase() as Hex;
      const slot = pickSlot(agents, had, now);
      const validUntil = now + PERPS_AGENT_TTL_DAYS * DAY_MS;
      // Kept before it is approved. Should the answer be lost, the key isn't, and whether it may
      // trade is the exchange's list to say and not this.
      await around.keys.put({ master: account, agentKey, agentAddress, slot, validUntil, approvedAt: now });
      await approved({ kind: "approveAgent", agentAddress, slot, validUntil });
      for (let look = 0; look < LISTED_LOOKS; look++) {
        const there = await info.extraAgents({ user }).catch(() => []); // asked again
        if (there.some((a) => a.address.toLowerCase() === agentAddress)) break;
        await around.wait(LISTED_EVERY_MS);
      }
      return { ready: agentAddress };
    } catch (e) {
      if (!(e instanceof TransportError) || around.now() - began > READY_MS) {
        console.warn("[max] no key for the perps account:", wordsOf(e));
        return no(reasonIn(wordsOf(e)) === "money" ? "money" : "key");
      }
      await around.wait(AGAIN_MS);
    }
  }
}

/* ── one job ────────────────────────────────────────────────────────────── */

/** The numbers of a job, counted from the one it was given. Those before this one set the market
 *  up, and this is the order's. What comes after it is counted by the clock, so a page that was
 *  opened again never takes one that is used. */
const ORDER = 10;
/** With less time than this left, nothing is sent any more. */
const LAST_TRY_MS = 3_000;
/** So long after the time of the order what it left behind can still be put right. The server
 *  waits a little longer (carry.ts). */
const TIDIES_MS = 25_000;

/** One that is made now would cost more than what was said yes to. */
class TooFar extends Error {}

interface Found {
  order: number;
  status: string;
  of: number;
  coins: number;
}

/** The order's own doings, for the one key and the one account. `over`: when the exchange stops
 *  taking it, by this device's clock. */
function errand(ask: Do, mine: AgentRecord, over: number, around: Around, sent: () => void) {
  const { what, cloid, till } = ask;
  const { coin } = what;
  const user = ask.account as Hex;
  const key = mine.agentAddress;
  const did: PerpDone = { did: key };
  const not = (why: Not): PerpDone => ({ not: why, key });
  const left = () => over - around.now();
  const info = notingRateLimits(testnetInfo(), "testnet");

  let number = 0;
  let after = ORDER;
  const signer = agentExchange(mine.agentKey, () => ask.nonce + number);
  /** The order went out, and its answer never came: what is there says more than any error. */
  let lost = false;

  /** An order, as the exchange has it. Null: it doesn't know it. Without a number it is this one's own. */
  const found = async (oid: number | Hex = cloid as Hex): Promise<Found | null> => {
    const is = await info.orderStatus({ user, oid });
    if (is.status !== "order") return null;
    const { order: o, status } = is.order;
    const of = Number(o.origSz);
    return { order: o.oid, status, of, coins: status === "filled" ? of : Math.max(0, of - Number(o.sz)) };
  };

  /** Sends the one order. However often it is sent, it has the same number. */
  async function once<T>(send: () => Promise<T>): Promise<T> {
    sent();
    for (;;) {
      number = ORDER;
      try {
        return await send();
      } catch (e) {
        const repeat = isRepeat(e);
        if (!repeat && !(e instanceof TransportError)) throw e;
        // An earlier try was there first. Or nobody answered, and then it is sent again.
        lost = repeat || left() < LAST_TRY_MS || (await found().catch(() => null)) !== null;
        if (lost) throw e;
        await around.wait(AGAIN_MS);
      }
    }
  }

  // ── THE ENGINE'S OWN CLIENT, WITH THREE THINGS ADDED ──
  // The order goes out under its name and its number, and no later than it may. What comes after
  // it has numbers of its own. And one that is made now is offered at no worse a price than what
  // was said yes to allows, whatever the price was when the engine asked for it.
  const client = Object.create(signer) as ExchangeClient;
  const opening = what.act === "open" || what.act === "close";
  const later = (tidies: boolean) => {
    number = after = Math.max(after + 1, ORDER + 1 + Math.round(till - ask.nonce - left()));
    return { expiresAfter: tidies ? till + TIDIES_MS : till };
  };
  client.order = ((p) => {
    if (p.grouping === "positionTpsl") return signer.order(p, later(what.act !== "levels"));
    const [first, ...levels] = p.orders;
    const worst = what.act === "open" ? what.worst : null;
    if (worst !== null && (first.b ? Number(first.p) > worst : Number(first.p) < worst)) throw new TooFar();
    const s = what.act === "close" && what.size !== null ? what.size : first.s;
    return once(() => signer.order({ ...p, orders: [{ ...first, s, c: cloid as Hex }, ...levels] }, { expiresAfter: till }));
  }) as ExchangeClient["order"];
  client.cancel = ((p) => signer.cancel(p, later(opening))) as ExchangeClient["cancel"];
  const ctx: exec.ExecContext = { exchange: () => client, info, user: () => user, isHalted: () => false, setHalted: () => {}, ...exec.universeCache(info) };
  const assetOf = async (): Promise<number> => {
    const at = (await ctx.universe()).findIndex((u) => u.name === coin);
    if (at < 0) throw new Error("Unknown market.");
    return at;
  };

  /* ── looking, after something went out ── */

  /** Asks until somebody answers: what went out has to be seen to its end. */
  async function patient<T>(read: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await read();
      } catch (e) {
        if (!(e instanceof TransportError) || left() + TIDIES_MS < LAST_TRY_MS) throw e;
        await around.wait(AGAIN_MS);
      }
    }
  }
  /** It is in the exchange's lists a moment after it was taken. */
  async function listed(): Promise<Found | null> {
    for (let look = 0; look < 8; look++) {
      const is = await patient(() => found());
      if (is) return is;
      await around.wait(AGAIN_MS);
    }
    return null;
  }
  /** Takes what rests off again, and says how it stands then. */
  async function off(order: number): Promise<Found | null> {
    while (left() + TIDIES_MS > LAST_TRY_MS) {
      await exec.cancelOrder(ctx, coin, order).catch((e: unknown) => console.warn("[max] not taken off yet:", wordsOf(e))); // looked at right below
      const is = await patient(() => found());
      if (is && is.status !== "open") return is;
      await around.wait(AGAIN_MS);
    }
    return null;
  }
  const standing = async () => {
    const [state, open] = await patient(() => Promise.all([info.clearinghouseState({ user }), info.frontendOpenOrders({ user })]));
    const p = state.assetPositions.map((x) => x.position).find((x) => x.coin === coin && Number(x.szi) !== 0) ?? null;
    const side = p && Number(p.szi) < 0 ? ("short" as const) : ("long" as const);
    return { open, side, there: p !== null, levels: levelsOn(open, coin, side, p ? Number(p.positionValue) / Math.abs(Number(p.szi)) : 0) };
  };
  const among = (is: readonly number[], at: number | null) => is.some((x) => sameLevel(x, at));

  /* ── opening ── */

  /** This trade stands on what is put into it, and not on the whole account (sums.ts). The
   *  engine's own setLeverage is for the account as a whole, so this is asked for here, and read
   *  back before anything is opened. */
  async function apart({ leverage }: OpenAct): Promise<void> {
    const asset = await assetOf();
    for (let turn = 0; ; turn++) {
      const is = (await info.activeAssetData({ user, coin })).leverage;
      if (is.type === "isolated" && is.value === leverage) return;
      if (turn === ORDER) throw new Error("The leverage was not set.");
      number = turn;
      assertTestnetClient(signer);
      try {
        await signer.updateLeverage({ asset, isCross: false, leverage }, { expiresAfter: till });
      } catch (e) {
        // Nobody answered, or an earlier try had this number: what stands is read again.
        if (!(e instanceof TransportError) && !isRepeat(e)) throw e;
      }
      await around.wait(turn === 0 ? 200 : AGAIN_MS);
    }
  }

  const wantedOf = (o: Levels): Level[] => LEVELS.filter((k) => o[k] !== null);
  /** Does the one that rests bring its take profit and its stop loss along? */
  async function brings(o: OpenAct, order: number): Promise<boolean> {
    const wanted = wantedOf(o);
    for (let look = 0; look < 4; look++) {
      if (wanted.length === 0) return true;
      const rows = (await patient(() => info.frontendOpenOrders({ user }))) as { oid: number; coin: string; isTrigger?: boolean; orderType?: string; triggerPx?: string; children?: unknown }[];
      const its = rows.find((x) => x.oid === order)?.children;
      const triggers = [...(Array.isArray(its) ? (its as typeof rows) : []), ...rows.filter((x) => x.coin === coin && x.isTrigger)];
      if (wanted.every((k) => triggers.some((t) => (t.orderType?.startsWith("Take Profit") ? "takeProfit" : "stopLoss") === k && sameLevel(Number(t.triggerPx), o[k])))) return true;
      await around.wait(AGAIN_MS);
    }
    return false;
  }
  /** What was traded gets the take profit and the stop loss it was to have. The exchange only
   *  sets those that came with an order once all of it was traded. */
  async function protect(o: Levels): Promise<void> {
    const wanted = wantedOf(o);
    for (let turn = 0; wanted.length > 0 && turn < 5; turn++) {
      const { there, levels } = await standing();
      if (there && wanted.every((k) => among(levels[k], o[k]))) return;
      if (there) {
        const to = { takeProfit: o.takeProfit ?? levels.takeProfit[0] ?? null, stopLoss: o.stopLoss ?? levels.stopLoss[0] ?? null };
        await exec.setPositionTpsl(ctx, { coin, ...to }).catch((e: unknown) => console.warn("[max] not set yet:", wordsOf(e))); // looked at again
      }
      await around.wait(AGAIN_MS);
    }
  }

  async function open(o: OpenAct): Promise<PerpDone> {
    if (!(await found())) {
      await apart(o);
      try {
        const r = await exec.placeOrder(ctx, {
          coin,
          side: o.side === "long" ? "buy" : "sell",
          type: o.at === null ? "market" : "limit",
          price: o.at,
          sizeUsd: o.sizeUsd * (1 + 1e-9), // the engine cuts the size off, and never a whole step for a rounding
          takeProfit: o.takeProfit,
          stopLoss: o.stopLoss,
        });
        const all = r.status === "filled" ? r.partFilled === undefined : o.at !== null;
        if (all && (r.attached ?? []).every((l) => l.ok)) return did;
      } catch (e) {
        if (!lost) throw e;
      }
    }
    // Something about it is not as it was asked for, or its answer was lost.
    let is = await listed();
    if (!is) return UNSURE;
    let taken: Not | null = null;
    if (is.status === "open") {
      taken = o.at === null ? "nobody" : (await brings(o, is.order)) ? null : "level";
      // It was to be made now and rests, or it would stand there without its stop loss.
      if (taken) is = await off(is.order);
      if (!is) return UNSURE;
    }
    if (is.coins > 0) await protect(o);
    else if (is.status !== "open") return not(taken ?? reasonOf(is.status));
    return did;
  }

  /* ── closing ── */

  async function close(c: CloseAct): Promise<PerpDone> {
    if (!(await found())) {
      try {
        if (c.size === null) {
          const [r] = await exec.closeAllPositions(ctx, { coin });
          if (r.ok || r.filled) return did;
          if (!lost) return not(reasonIn(r.error ?? ""));
        } else {
          const r = await exec.placeOrder(ctx, { coin, side: c.side === "long" ? "sell" : "buy", type: "market", price: null, sizeUsd: c.usd, reduceOnly: true });
          if (r.status === "filled") return did;
        }
      } catch (e) {
        if (!lost) throw e;
      }
    }
    let is = await listed();
    if (is?.status === "open") is = await off(is.order);
    if (!is) return UNSURE;
    if (is.coins === 0) return not(is.status === "canceled" ? "nobody" : reasonOf(is.status));
    if (c.size === null && is.coins >= is.of) {
      // A take profit or stop loss that came with an order stays behind, and would close the next
      // trade in this market. The engine sees to that itself where it got its answer.
      const rest = exec.positionTriggers(await patient(() => info.frontendOpenOrders({ user })), coin, c.side === "long").filter((t) => t.isPositionTpsl !== true);
      const a = await assetOf();
      if (rest.length) await client.cancel({ cancels: rest.map((t) => ({ a, o: t.oid })) }).catch((e: unknown) => console.warn("[max] left behind:", wordsOf(e))); // it can only ever close
    }
    return did;
  }

  /* ── moving its take profit and stop loss ── */

  async function levels(l: LevelsAct): Promise<PerpDone> {
    for (;;) {
      const is = await standing();
      if (!is.there || is.side !== l.side) return not("gone");
      if (LEVELS.every((k) => (l[k] === null ? is.levels[k].length === 0 : is.levels[k].length > 0 && is.levels[k].every((at) => sameLevel(at, l[k]))))) return did;
      if (left() < LAST_TRY_MS) return UNSURE;
      try {
        sent();
        const r = await exec.setPositionTpsl(ctx, { coin, takeProfit: l.takeProfit, stopLoss: l.stopLoss });
        const no = r.set.find((x) => !x.ok);
        if (no) return not(reasonIn(no.error ?? "") === "money" ? "money" : "level");
        if (!r.cancelError) return did;
      } catch (e) {
        if (!(e instanceof TransportError) && !isRepeat(e)) throw e;
      }
      await around.wait(AGAIN_MS);
    }
  }

  /* ── calling one off ── */

  async function cancel(c: CancelAct): Promise<PerpDone> {
    for (;;) {
      const is = await found(c.order);
      if (!is) return not("gone");
      // Called off, or traded first: which of the two is the server's to see.
      if (is.status !== "open") {
        // Some of it is open, and the take profit and stop loss it was to have went with the rest.
        // Where that position has one already, that one stays.
        if (is.coins > 0 && is.coins < is.of && wantedOf(c).length > 0) {
          const { there, side, levels } = await standing();
          const lacks = (k: Level) => (levels[k].length === 0 ? c[k] : null);
          if (there && side === c.side) await protect({ takeProfit: lacks("takeProfit"), stopLoss: lacks("stopLoss") });
        }
        return did;
      }
      if (left() < LAST_TRY_MS) return UNSURE;
      try {
        sent();
        await exec.cancelOrder(ctx, coin, c.order);
        if (wantedOf(c).length === 0) return did;
        continue; // how much of it was traded by then is only certain now
      } catch (e) {
        if (!(e instanceof TransportError) && !isRepeat(e) && reasonIn(wordsOf(e)) !== "gone") throw e;
      }
      await around.wait(AGAIN_MS);
    }
  }

  return {
    left,
    not,
    run: (): Promise<PerpDone> => (what.act === "open" ? open(what) : what.act === "close" ? close(what) : what.act === "levels" ? levels(what) : cancel(what)),
  };
}

async function carryOut(action: string, ask: Do, over: number, around: Around): Promise<PerpDone> {
  const mine = await around.keys.get(ask.account);
  if (!mine || mine.agentAddress !== ask.key) return UNSURE; // another device's
  const was = around.told.get(action);
  if (was && !("unsure" in was)) return was;
  /** Something of it went out, now or before this page was opened. */
  let out = was !== null;
  const job = errand(ask, mine, over, around, () => {
    out = true;
    around.told.put(action, UNSURE);
  });
  const tell = (is: PerpDone): PerpDone => {
    around.told.put(action, is);
    return is;
  };
  for (;;) {
    try {
      return tell(await job.run());
    } catch (e) {
      const words = wordsOf(e);
      if (e instanceof TransportError) {
        // The exchange could not be asked. With nothing out, it is simply begun again.
        if (!out && job.left() > LAST_TRY_MS) {
          await around.wait(AGAIN_MS);
          continue;
        }
        return UNSURE;
      }
      console.warn(`[max] ${action}: not done:`, e instanceof TooFar ? "the price moved" : words);
      // Turned down by the exchange is an answer. Turned down here is one only if nothing is out.
      if (was && !(e instanceof ApiRequestError)) return UNSURE;
      return tell(job.not(e instanceof TooFar ? "price" : reasonIn(words)));
    }
  }
}

const running = new Map<string, Promise<PerpDone>>();
/** Does what a job says, once, however often and in however many tabs it is asked. */
export function perp({ action, ask }: PerpJob, approve: Approve, around: Around = browser): Promise<PerpDone> {
  const name = ask.step === "ready" ? `key ${ask.account}` : action;
  const at = running.get(name);
  if (at) return at;
  const over = ask.step === "do" ? around.now() + ask.left : 0;
  const is = around
    .alone(name, () => (ask.step === "ready" ? ready(ask.account, approve, around) : carryOut(action, ask, over, around)))
    .catch((e: unknown): PerpDone => {
      console.error(`[max] ${action}:`, wordsOf(e));
      return UNSURE;
    })
    .finally(() => running.delete(name));
  running.set(name, is);
  return is;
}

/* ── dollars in, and back ───────────────────────────────────────────────── */

/** What the exchange keeps of the first dollars that come to a new account, once. */
export const OPENING_USD = 1;
/** What of a first transfer stays there: nothing, where the account is open already. */
export const openingUsd = async (account: string): Promise<number> => ((await testnetInfo().userRole({ user: account as Hex })).role === "missing" ? OPENING_USD : 0);

/** What the wallets do for a model's perps account (PrivyAppProvider, modelWallets). */
export interface Purses {
  /** Who is signed in here, in Privy's own words. */
  token: () => Promise<string>;
  /** One more wallet of theirs. */
  makeEvm: () => Promise<void>;
  /** Signs a transfer. It looks up by itself where that goes. */
  move: SignMove;
}
type Moved = { way: MoveWay; usd: number } | { not: string };
/** One that was signed and sent. The exchange takes its number once, so the same one again ends it, also
 *  from a page that was opened since. */
export interface Sent {
  way: MoveWay;
  /** As it was asked for (send.ts, Move). */
  amount: string | null;
  signed: SignedMove;
}
/** What was kept, if it is one of these. Whether it is fit to be posted is looked at before it is. */
function sentOf(v: unknown): Sent | null {
  const is = v as Partial<Sent> | null | undefined;
  return is && (is.way === "in" || is.way === "out") && (is.amount === null || typeof is.amount === "string") && is.signed ? (is as Sent) : null;
}
const usdOf = ({ signed }: Sent): number => Number(signed.action.amount);

/** So long one slide waits for an answer. */
const MOVE_MS = 20_000;
/** What the exchange says to one is its last word. But for this long after it was sent another word than
 *  "not enough" may be about the hurry, and not about the transfer. */
const SURE_MS = 10 * 60_000;

/** "there": it had arrived before. "silence": nobody answers, and it can have got there. */
async function post(account: string, it: Sent, before: boolean, around: Around): Promise<"moved" | "there" | "silence" | { not: string }> {
  const { action, signature, nonce } = it.signed;
  const until = around.now() + MOVE_MS;
  around.moves.put(account, it);
  for (let turn = 0; ; turn++) {
    try {
      const res = await testnetTransport().request<{ status?: unknown; response?: unknown }>("exchange", { action, signature, nonce });
      const words = String(res?.response ?? "");
      const money = reasonIn(words) === "money";
      const repeat = (before || turn > 0) && saysRepeat(words);
      if (res?.status === "ok" || repeat || money || !before || around.now() - nonce > SURE_MS) around.moves.put(account, null);
      if (res?.status === "ok") return "moved";
      // The same one again: what was sent first had arrived.
      if (repeat) return before ? "there" : "moved";
      console.warn("[max] not moved:", words);
      return { not: money ? MOVE_SAY.tooMuch : MOVE_SAY.notNow };
    } catch (e) {
      console.warn("[max] no answer:", wordsOf(e));
      if (around.now() > until) return "silence";
      await around.wait(1_000);
    }
  }
}

/** The one from before, if it can still be ended: the exchange takes none that is days old. */
async function earlier(account: string, around: Around): Promise<Sent | null> {
  const was = around.moves.get(account);
  if (!was) return null;
  try {
    const { from, action, nonce } = was.signed;
    await assertPostable(was.signed);
    if ((was.way === "in" ? action.destination : from) === account && Math.abs(around.now() - nonce) < DAY_MS) return was;
  } catch (e) {
    console.warn("[max] not one of ours:", wordsOf(e));
  }
  around.moves.put(account, null);
  return null;
}

async function moveOne(o: Move, sign: SignMove, around: Around): Promise<Moved> {
  const was = await earlier(o.account, around);
  if (was) {
    const is = await post(o.account, was, true, around);
    if (is === "silence") return { not: MOVE_SAY.noAnswer };
    const same = was.way === o.way && was.amount === o.amount;
    if (is === "moved" && same) return { way: was.way, usd: usdOf(was) };
    // It went in now, and something else is wanted. Or it had long been there, and whether the same is
    // wanted once more is theirs to say. Either way the next slide is on its own.
    if (is === "moved" || (is === "there" && same)) return { not: movedBefore(was.way, usdOf(was), was.signed.nonce) };
    // Still undecided: nothing else goes before that is known.
    if (is !== "there" && around.moves.get(o.account)) return is;
  }
  if (o.way === "in" && o.amount !== null) {
    const first = await openingUsd(o.account).catch(() => 0); // the exchange says so itself then
    if (first && Number(o.amount) <= first) return { not: MOVE_SAY.opening };
  }
  let it: Sent;
  try {
    it = { way: o.way, amount: o.amount, signed: await sign(o) };
    await assertPostable(it.signed);
  } catch (e) {
    console.warn("[max] not signed:", wordsOf(e));
    return { not: /more than is free|plain dollar figure/.test(wordsOf(e)) ? MOVE_SAY.tooMuch : MOVE_SAY.notNow };
  }
  const is = await post(o.account, it, false, around);
  return is === "silence" ? { not: MOVE_SAY.noAnswer } : typeof is === "string" ? { way: it.way, usd: usdOf(it) } : is;
}
/** Those on their way now, by the account they are about. */
const moving = new Map<string, Promise<Moved>>();
/** Move dollars to a model's perps account, or back to the person's own. A slide while one is on
 *  its way is that one. And one that finds another nobody has answered ends that first. So none is
 *  sent twice, and what is said is always what was moved. */
export function move(o: Move, sign: SignMove, around: Around = browser): Promise<Moved> {
  const is = moving.get(o.account) ?? around.alone(`money ${o.account}`, () => moveOne(o, sign, around)).finally(() => moving.delete(o.account));
  moving.set(o.account, is);
  return is;
}

/* ── one slide on its card ──────────────────────────────────────────────── */

/** Everybody needs a moment until they know of a wallet that was just made. */
const ASK_AGAIN_MS = [1_000, 2_000, 3_000];

/** The model's perps account, which it is given now if it has none (give.ts). */
async function accountFor(model: ModelId, { token, makeEvm }: Purses, around: Around): Promise<string> {
  const ask = async (): Promise<string | null> => {
    const res = await fetch("/api/max/agents", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, identityToken: await token(), perps: true }),
    });
    const said = (await res.json().catch(() => ({}))) as { account?: unknown; make?: unknown; message?: unknown }; // no answer of ours: said below
    if (res.ok && typeof said.account === "string" && ADDRESS.test(said.account)) return said.account;
    if (res.ok && said.make === true) return null;
    throw new Told(res.status < 500 && typeof said.message === "string" ? said.message : MOVE_SAY.noAccount);
  };
  const has = await ask();
  if (has) return has;
  await makeEvm();
  for (const ms of ASK_AGAIN_MS) {
    const given = await ask();
    if (given) return given;
    await around.wait(ms);
  }
  throw new Told(MOVE_SAY.noAccount);
}
/** An error whose words can be shown as they stand. */
class Told extends Error {}

/** Dollars into a model's perps account, or back to the person's own. Done when it resolves, with
 *  what was moved. What it throws can be shown as it stands.
 *  `account`: null where it has none yet. `usd`: null for all that is free. */
export async function slide({ model, account, way, usd }: { model: ModelId; account: string | null; way: MoveWay; usd: number | null }, purses: Purses, around: Around = browser): Promise<number> {
  if (!account && way === "in") {
    // One that was made and never given away is the next one's, so two slides make one wallet.
    account = await around
      .alone(`account ${model}`, () => accountFor(model, purses, around))
      .catch((e: unknown): never => {
        if (e instanceof Told) throw e;
        console.warn("[max] no perps account:", wordsOf(e));
        throw new Told(MOVE_SAY.noAccount);
      });
  }
  if (!account) throw new Told(MOVE_SAY.tooMuch);
  const is = await move({ way, account, amount: usd === null ? null : usd.toFixed(2) }, purses.move, around);
  if ("not" in is) throw new Told(is.not);
  return is.usd;
}
