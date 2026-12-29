// Spot orders: the hand. It makes the trade of an order that fills by itself, in
// its owner's wallet, on the permission its owner gave for that trade
// (permit/types.ts). Pure but for its seams (ports.ts): no key, no chain client
// and no database here. hand.check.ts runs it.
//
// It is the watcher's: every look hands it the orders that are at their level and
// those it has a trade under way for (service.ts `sweep`), and nothing else
// calls it. To an order it does what a slide does, by the same moves: taken up by
// ONE claim, filled only by a trade that is proved on its chain, let go
// otherwise. So a cancel, a second look and an owner who slides at the same
// moment all meet it where they would meet a slide.
//
// ── THE RULES ──
// 1. A PRICE IS ASKED BEFORE ANYTHING IS WRITTEN. A limit order and a take profit
//    that cannot be had at their own price wait, and leave no trace of it.
// 2. A TRADE IS WRITTEN DOWN BEFORE IT IS SENT: its bytes in the hand's own record
//    and its name on the order. The name is a compare-and-set on the claim, and
//    where it is refused nothing is sent. So a claim that has named nothing has
//    sent nothing, and is let go at once, whoever left it behind.
// 3. ONE TRADE AT A TIME. One that was sent is over when it is proved, when its
//    chain says that it failed, or when it can no longer land and is not there.
//    Until then it is the same bytes that are sent again, and never a second
//    trade. (Solana's transactions die with their block hash, and Robinhood's
//    trades by their own deadline: both within minutes.) And where its OWNER's last
//    slide may have traded for it and nobody can say, the next one is theirs too
//    (service.ts `begin`).
// 4. NOBODY IS TOLD THAT IT TRIED. Its owner hears of an order that has filled. Or,
//    once, that it is ready, where it could not be filled for them: after a few
//    tries, or after some minutes in which it was not, WHATEVER the reason (the price
//    is there and cannot be had, something does not answer, its turn has not come).
//    It goes on trying beside them, and which of the two is first fills it. Where
//    another try would end the same, it is left to them (`ExecutorId`).
// 5. A STOP GETS OUT: each try takes less than the one before it, down to the
//    order's own slippage, and the first goes again at once.

import {
  FILL_LANDING_MS,
  FILL_LONGEST_MS,
  FILL_SHOWN_WITHIN_MS,
  FILL_UNKNOWN_CAP_MS,
  HANDS_AT_ONCE,
  HAND_ONE_NEEDS_MS,
  HAND_WATCH_MS,
  SAME_TOKENS,
  SOLD_BY_HAND_AFTER_MS,
} from "../constants";
import { levelReached } from "../evaluate";
import { leftNothing } from "../exits";
import { OWN_CLAIM, isOwnClaim } from "../machine";
import { ORDER_SIDE, type ExecutorId, type FillSizing, type OrderRecord, type OrderRefusal } from "../types";
import { afterTries, inTurn, triesOf, waitAfter, waitLater, waitedLong, wasTold, withinBps, worstUsd } from "./decide";
import type { Cannot, HandCalls, HandDeps, HandJob, HandTally, Offer, OwnLeft, Permit, Signed, TradeAsk, Trader, Try } from "./ports";

/** An order to go on with at once, and how its tries stand. */
interface Next {
  order: OrderRecord;
  t: Try;
}

const isCannot = (r: Offer | Signed | Cannot): r is Cannot => "cannot" in r;
const NOT_AT_ITS_PRICE: Cannot = { cannot: "price", why: "it cannot be had at its price" };
const orNot = (offer: Offer | Cannot): Offer | Cannot => (isCannot(offer) || offer.meets ? offer : NOT_AT_ITS_PRICE);

/**
 * See to these orders, each in its turn (decide.ts `inTurn`). No trade is begun
 * that could not be over by `until`. Several wallets at once and one order at a time
 * from each. A buy waits for the trade before it from the same wallet: it would be
 * priced on money that the other one is spending.
 */
export async function runHand(deps: HandDeps, calls: HandCalls, jobs: readonly HandJob[], until: number): Promise<HandTally> {
  const tally: HandTally = { sent: 0, told: 0, because: null, waited: 0, errors: 0, trouble: null };
  if (jobs.length === 0) return tally;
  const troubled = (e: unknown) => {
    tally.errors += 1;
    tally.trouble ??= e instanceof Error ? e.message || e.name : String(e);
  };
  // (Where nothing fills by itself just now, only what is under way is asked for.)
  const kept = await deps.tries.of(jobs.filter((j) => deps.on() || j.order.status === "filling").map((j) => j.order.id)).catch((e) => void troubled(e));

  const line = inTurn(jobs, deps.random);
  const walletOf = (o: OrderRecord) => `${o.userId} ${o.chain}`;
  /** The wallets whose order is being seen to, and those with a trade under way that
   *  will be over within minutes. */
  const busy = new Set<string>();
  const spending = new Set<string>();
  /** The orders whose price has left its level while a trade of theirs was under way. If
   *  that comes to nothing, this look begins no other and tells nobody that it is ready:
   *  the next one sends it back to waiting, or finds it at its level again. */
  const left = new Set<string>();

  async function hand() {
    for (;;) {
      const at = line.findIndex((job) => !busy.has(walletOf(job.order)));
      if (at < 0) return;
      const [job] = line.splice(at, 1);
      busy.add(walletOf(job.order));
      try {
        await see(job);
      } catch (e) {
        // One order's trouble must not hold up another's. Whatever it was at is
        // written down, and the next look goes on from there.
        troubled(e);
        await broke(job.order.id).catch(troubled);
      }
      busy.delete(walletOf(job.order));
    }
  }
  await Promise.all(Array.from({ length: Math.min(HANDS_AT_ONCE, line.length) }, hand));
  return tally;

  /** This look does no more for it. */
  async function later(order: OrderRecord, why: string): Promise<void> {
    if (order.status === "triggered" && order.executor === "signer") await waits(order, why);
  }

  /** Something broke in the middle of it. (Rule 4 holds all the same; and rule 2,
   *  where it had been taken up and nothing was sent.) */
  async function broke(id: string): Promise<void> {
    const why = "it could not be seen to";
    const is = await calls.get(id);
    if (is && is.status === "filling" && isOwnClaim(is) && is.fillReportedRef === null) {
      // (That it was its own, and that nothing came of it, is written down here too.)
      const t = (await deps.tries.of([id]).catch(() => null))?.get(id);
      const after = await letGo(is, triesOf(is, t), why);
      if (after) await later(after.order, why);
    } else if (is) await later(is, why);
  }

  async function see({ order, priceUsd }: HandJob): Promise<void> {
    if (kept === undefined || calls.now() >= until) {
      tally.waited += 1;
      await later(order, "its turn has not come");
      return;
    }
    // (No trade is begun at a price that nobody can read: service.ts `begin`.)
    if (priceUsd === null && order.status === "triggered" && order.executor === "signer" && deps.on()) {
      await waits(order, "its price cannot be read");
      return;
    }
    const t = triesOf(order, kept.get(order.id));
    if (order.status === "filling" && priceUsd !== null && !levelReached(order.kind, priceUsd, order.levelUsd)) left.add(order.id);
    let next: Next | null = order.status === "filling" ? await follow(order, t, priceUsd) : { order, t };
    if (left.has(order.id)) return;
    // (Once more at once, where the first came to nothing; then at the next look.)
    for (let i = 0; next !== null && i < 2; i += 1) next = await trade(next.order, next.t);
  }

  // ─────────────────────────── making a trade ───────────────────────────

  async function trade(order: OrderRecord, t: Try): Promise<Next | null> {
    const now = calls.now();
    if (order.status !== "triggered") return null;
    // Rule 4. (It was to fill by itself when it got to its level, and this order,
    // or any, does not any more.)
    if (order.executor !== "signer") return tell(order, order.executor, "it is its owner's to fill");
    if (!deps.on()) return tell(order, "signer", "orders do not fill by themselves just now");
    // (What its tries have come to is said now, where the look that knew had seen its
    // price leave, `left`. It is there again.)
    if ((await goOn({ order, t }, "its trades came to nothing")) === null) return null;
    if (t.nextAt !== null && now < t.nextAt) return null;
    if (until - now < HAND_ONE_NEEDS_MS || (ORDER_SIDE[order.kind] === "buy" && spending.has(walletOf(order)))) {
      tally.waited += 1;
      return waits(order, "its turn has not come");
    }
    const trader = deps.trader(order.chain);
    const permit = trader && (await deps.permits.of(order, now));
    if (!trader || !permit) return tell(order, "notify", "no permission holds it");

    // Rule 1.
    const asked = (o: OrderRecord, sizing: FillSizing): TradeAsk => ({
      order: o,
      permit,
      sizing,
      worstUsd: worstUsd(o),
      withinBps: withinBps(t.tries),
      tries: t.tries,
    });
    const size = await calls.sizeNow(order);
    const first = size && orNot(await trader.offer(asked(order, size)));
    if (first && isCannot(first)) return cannot(order, t, first, permit);
    const own = await ownLeft(order, trader);
    if (own === "over") return null;

    const claimId = `${OWN_CLAIM}${calls.newToken()}`;
    const begun = await calls.begin(order, claimId, own);
    if (!begun.ok) return refused(order, begun.refusal);
    const mine = begun.order;
    const ask = asked(mine, begun.plan.sizing);
    const offer = orNot(await trader.offer(ask));
    const made = isCannot(offer) ? offer : await trader.make(ask, offer);
    if (isCannot(made)) return cannot(mine, t, made, permit);

    // Rule 2.
    const at: Try = { ...t, slide: mine.fillAttempts, sent: made, settled: false };
    await deps.tries.put(at, calls.now());
    const named = await calls.name(mine, claimId, made.ref);
    if (named === null) {
      await letGo(mine, at, "it was not to be sent any more");
      return null;
    }
    await trader.send(made);
    tally.sent += 1;

    // Seen to its end here where that takes seconds and nobody waits for it, and
    // at the next look otherwise.
    const watched = calls.now() + (line.length > 0 ? 0 : HAND_WATCH_MS);
    while (calls.now() < watched) {
      await deps.sleep(1_000);
      const is = await landed(named, at, made.ref, begun.plan.priceUsd);
      if (is !== "waits" && is !== "missing") return is;
    }
    spending.add(walletOf(order));
    return null;
  }

  /** What is left of the tokens that the buy of this exit brought in; and "over"
   *  where they have all left the wallet since: there is nothing left then for a take
   *  profit or a stop to be about. */
  async function ownLeft(order: OrderRecord, trader: Trader): Promise<OwnLeft | "over"> {
    const buy = order.parentId === null ? null : await calls.get(order.parentId);
    if (buy === null) return { most: null, alone: false };
    const held = await trader.heldSince(buy);
    if (held === null) return { most: null, alone: null };
    if (held === "never") return { most: null, alone: false };
    const none = (tokens: number) => tokens <= 0 || leftNothing(tokens / (order.sizeTokens ?? tokens));
    if (!none(held.least)) return { most: held.least, alone: order.sizeTokens !== null && held.most <= order.sizeTokens * (1 + SAME_TOKENS) };
    // (There are some again. Whether those are the same ones only their owner knows.)
    if (none(held.now)) await calls.putAway(order);
    else await tell(order, "handed", "what its buy brought in had left the wallet");
    return "over";
  }

  // ─────────────────────────── when it cannot be made ───────────────────────────

  /** `order`: as the hand holds it. Where it has taken it up, it lets it go:
   *  nothing was sent. */
  async function cannot(order: OrderRecord, t: Try, said: Cannot, permit: Permit): Promise<Next | null> {
    const held = order.status === "filling";
    // (One order that Privy do not sign for says nothing of the others.)
    const is = said.cannot === "refused" ? await deps.permits.refused(order, permit) : null;
    const c: Cannot = is === null ? said : { cannot: is === "later" ? "later" : "permit", why: said.why };
    const step = c.cannot === "price" && order.kind === "stop-loss";
    if (held) {
      const again = await letGo(order, t, c.why, { counts: step, later: c.cannot === "later" });
      if (step) return goOn(again, c.why);
      if (again === null) return null;
      order = again.order;
    }
    switch (c.cannot) {
      case "permit":
        return tell(order, "notify", c.why);
      case "owner":
        return tell(order, "handed", c.why);
      case "gone":
        return gone(order, c.why);
      default:
        return waits(order, c.why);
    }
  }

  /** There is none of it to sell. An exit is over with its buy, which was sold by
   *  hand. (A node that is a little behind does not show what has just been
   *  bought.) */
  async function gone(order: OrderRecord, why: string): Promise<null> {
    const buy = order.parentId === null ? null : await calls.get(order.parentId);
    if (!buy) return tell(order, "handed", why);
    if (calls.now() - (buy.closedAt ?? 0) >= SOLD_BY_HAND_AFTER_MS) await calls.putAway(order);
    return null;
  }

  /** The service would not have it taken up. */
  async function refused(order: OrderRecord, { code }: OrderRefusal): Promise<null> {
    switch (code) {
      case "OTHER_WALLET":
      case "WALLET_NOT_LINKED":
      case "YOURS_TO_FILL":
        return tell(order, "handed", code);
      case "NOTHING_TO_SELL":
        return gone(order, code);
      case "BUSY":
      case "ORDERS_DISABLED":
      case "PRICE_UNAVAILABLE":
      case "BALANCE_UNAVAILABLE":
        return waits(order, code);
      default:
        // It has gone back to waiting, or somebody else has it, or it is over.
        return null;
    }
  }

  /** Nothing to do for now. (Rule 4: not for ever without a word.) */
  async function waits(order: OrderRecord, why: string): Promise<null> {
    return waitedLong(order, calls.now()) ? tell(order, "signer", why) : null;
  }

  // ─────────────────────────── when it was sent ───────────────────────────

  /** A trade of its own that a look before this one left under way. */
  async function follow(order: OrderRecord, t: Try, priceUsd: number | null): Promise<Next | null> {
    const ref = order.fillReportedRef;
    // Rule 2.
    if (ref === null) return letGo(order, t, "nothing was sent");
    const is = await landed(order, t, ref, priceUsd);
    if (is !== "waits" && is !== "missing") return is;

    // Rule 3. Its record has its bytes, and the last moment it can land at. (Without
    // one, that is told by the clock, as of a slide's.)
    const signed = t.sent?.ref === ref ? t.sent : null;
    const trader = deps.trader(order.chain);
    const took = calls.now() - (order.fillStartedAt ?? 0);
    const old = took > FILL_LANDING_MS.launch + FILL_SHOWN_WITHIN_MS;
    const may = signed && trader ? await trader.mayLand(signed) : null;
    if (may === true && signed && trader) await trader.send(signed);
    // (Where the chain does not say it, the clock does: after minutes of one whose
    // bytes nobody has, and after hours of any.)
    const over = may === false || (may === null && is === "missing" && (signed && trader ? took > FILL_LONGEST_MS : old));
    if (!over) {
      if (!old) spending.add(walletOf(order));
      return null;
    }
    // (It may have landed between the two questions.)
    const last = await landed(order, t, ref, priceUsd);
    if (last !== "waits" && last !== "missing") return last;
    const why = "its time is over and it is not there";
    // The next one begins with a look for it, by its name (service.ts `ownLast`). And
    // where only the clock says that it is over, or the one who would show it does not
    // answer, that is noted on the order: then the next one waits for that look. Not of
    // one that has not been there for hours.
    const noted = last === "waits" || (may === null && took <= FILL_LONGEST_MS);
    return goOn(await letGo(order, t, why, { counts: true, looked: false, noted }), why);
  }

  /** Has it landed? "missing": not that its source knows; "waits": that is not
   *  known. */
  async function landed(order: OrderRecord, t: Try, ref: string, priceUsd: number | null): Promise<Next | null | "waits" | "missing"> {
    const is = await calls.check(order, ref);
    if (is.state === "confirmed") {
      const did = await calls.fill(order, is, priceUsd);
      if (did !== "used") return null;
    } else if (is.state === "not-found") {
      // (However long that has been so: whether it still can be is its chain's to say.)
      return "missing";
    } else if (is.state !== "rejected") {
      // A source that does not answer has the answer when it is back; of a trade
      // that is there and cannot be judged, another look says nothing more.
      const most = is.unread ? FILL_LONGEST_MS : FILL_UNKNOWN_CAP_MS;
      if (calls.now() - (order.fillStartedAt ?? 0) <= most) return "waits";
      await calls.giveUp(order);
      return null;
    } else if (is.traded !== true) {
      return goOn(await letGo(order, t, is.why, { counts: true }), is.why);
    }
    // A trade of this wallet's DID go through, and it is not this order's to be
    // filled by. Nothing is made on top of that.
    const why = is.state === "rejected" ? is.why : "its trade fills another order";
    const after = await letGo(order, t, why, { unsure: true });
    return after && tell(after.order, "handed", why);
  }

  /**
   * Let it go, and then write down how its tries stand. In that order: a record
   * that says less than is known costs one look for a trade that is not there,
   * and one that said more would have a trade missed. The order as it is then;
   * null where somebody else has moved it.
   *   counts   it is one more that did not go through
   *   later    something did not answer: the next one waits for it
   *   looked   false where its trade is only past its time, and nobody has said
   *            that it failed: it is kept, and the next begins with a look for it
   *   noted    ... and does not begin at all until that look could be made
   *   unsure   a trade went through that could not be tied to it
   */
  async function letGo(
    order: OrderRecord,
    t: Try,
    why: string,
    { counts = false, later = false, looked = true, noted = false, unsure = false } = {}
  ): Promise<Next | null> {
    await calls.letGo(order, why, unsure || noted);
    const now = calls.now();
    const is = await calls.get(order.id);
    if (!is || is.status !== "triggered" || is.fillAttempts !== order.fillAttempts) return null;
    const tries = t.tries + (counts ? 1 : 0);
    const next: Try = {
      ...t,
      tries,
      nextAt: counts ? now + waitAfter(tries) : later ? now + waitLater(now - t.readyAt) : t.nextAt,
      slide: order.fillAttempts,
      sent: looked ? null : t.sent,
      settled: looked && !unsure,
    };
    // (Twice, before it gives up: without this the next look takes that slide for its
    // owner's, and what they sell by hand for its trade.)
    await deps.tries.put(next, now).catch(() => deps.tries.put(next, now));
    return { order: is, t: next };
  }

  /** After so many that did not go through (rule 4). */
  async function goOn(next: Next | null, why: string): Promise<Next | null> {
    if (next === null) return null;
    const is = afterTries(next.t.tries);
    if (is === "hand-back") return tell(next.order, "handed", why);
    if (is === "tell") await tell(next.order, "signer", why);
    return next;
  }

  /** Its owner hears that it is ready, if they have not, and `executor` fills it
   *  from now on. (One that they have turned off meanwhile stays off.) */
  async function tell(order: OrderRecord, executor: ExecutorId, why: string): Promise<null> {
    if (left.has(order.id)) return null;
    const by = order.executor === "notify" ? "notify" : executor;
    if ((!wasTold(order) || by !== order.executor) && (await calls.tell(order, by, why))) {
      tally.told += 1;
      tally.because ??= why;
    }
    return null;
  }
}
