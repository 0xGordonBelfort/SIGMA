// Spot orders: an order in dollars, on a market that takes its chain's own coin. The
// page's side of it. Pure but for its seams: the app's swaps, the route and the clock are
// handed to it (useDollars.ts). dollars.check.ts tells its stories.
//
// Everything on Sigma is bought and sold in dollars, and what a market takes for it is
// swapped where nobody sees it. A launch is paid for in its chain's coin, and an order
// waits for days: so the coin is made of the dollars as the order is placed, and waits
// in its owner's own wallet; and what the order leaves is made dollars again. The swaps
// themselves are the app's (`DollarSwaps`). Where it has none, a test network, an order
// is paid with what lies in the wallet, and nothing here does anything.
//
// THE SERVER KEEPS THE BOOK (book.ts): what the coin in a wallet is for, and every swap
// that a page was asked for. A page does what it is asked and says what came of it. What
// it has not said yet is all that it keeps, and only while it is open: the next one, on
// whichever of its owner's devices, is told of the same swap and asks the app the same.
//
// ── BEFORE AN ORDER ──
// The server is asked for the order as ever, and most of the time that is all. Where the
// wallet has too little of the coin it says how much is to be swapped. The same order is
// asked for again once that is there. THE SWAP COMES BEFORE THE ORDER: so one that is
// changed stands as it did until the money for the new one is there, and none is placed on
// money that is still to come. Where an earlier swap is still open, what came of that one is
// found out first: it may have been for this very order, before its page was loaded again.
//
// ── AFTER IT ──
// What orders that are over have left is the server's to say. It asks for one swap at a
// time, and is asked again after each.
//
// ── BESIDE ALL ELSE THAT SPENDS THE COIN ──
// The owner trades by hand with the same wallet, and pays out of it. The app does that in
// here (`byHand`): then what such a trade has just swapped for itself is not taken for an
// order's, and nothing goes back that it may be spending. The server looks as soon as it is
// done, and again once the wallet shows it for certain, and writes down what is gone: before
// anything of its owner's own comes in, which would be taken for that.
//
// ── A MOMENT'S TROUBLE IS NO REFUSAL ──
// What has just come in may not be seen yet by a node that is a little behind. So an
// order that cannot be looked at just then is asked for again, for some seconds.

import { OrdersError, type Sent } from "./client";
import {
  BACK_AGAINS,
  BACK_AGAIN_MS,
  SHOWN_AFTER_MS,
  SWAPS_AT_ONCE,
  SWAPS_PER_ORDER,
  SWAP_BEGINS_WITHIN_MS,
  SWAP_FOR_MS,
  SWAP_LOOK_EVERY_MS,
  SWAP_NEVER_AFTER_MS,
  SWAP_SHOWN_WITHIN_MS,
  SWAP_TOLD_WITHIN_MS,
  SWAP_WAITED_FOR_MS,
} from "./constants";
import { NOT_PLACED } from "./copy";
import { inTime } from "./errand";
import type { CoinsBack } from "./service";
import type { CoinWords, SwapAsked, SwapEnd, SwapOpen } from "./types";

export interface CoinToSwap {
  /** One key is one swap, for good. It is made once, and never again under this key. */
  key: string;
  chain: string;
  /** Its owner's own. */
  wallet: string;
  /** Of the chain's coin, in its base units. */
  units: bigint;
  /** Nothing of it is signed later than this, by the page's own clock (`Date.now()`): it is
   *  not made then, and never will be. Looked at right before it is signed: a phone may have
   *  slept since it was asked for. */
  by: number;
}

/** The app's own swaps, on the owner's page and with their wallet. How much moved is the
 *  swap's own figure, never a difference between what was in the wallet and what is.
 *  `movedBy` knows of one, on whichever of their devices it is asked, from before anything
 *  of it is signed. */
export interface DollarSwaps {
  /** At least so many units of the chain's coin, made of its owner's dollars. Answers once
   *  they ARE in the wallet, with how many came in. Not ok: they did not, and `message` is
   *  what the owner reads. (It may be asked for a few cents of it, a network fee: then for
   *  as many as the smallest swap brings.) */
  before(swap: CoinToSwap): Promise<{ ok: true; units: bigint } | { ok: false; message: string }>;
  /** So many units made dollars again, and no more; what the swap itself costs comes out
   *  of them. Answers as soon as they have LEFT the wallet, wherever the dollars are by
   *  then, with how many went. What has not left it five minutes after it was asked for
   *  never does: another order is counted on it by then. */
  after(swap: CoinToSwap): Promise<{ ok: true; units: bigint } | { ok: false }>;
  /** What has come of the one with this key, `before` or `after`: how many units came in,
   *  or went. Zero: none, and none ever will. Null: that cannot be said yet, and it is
   *  asked again another time. "never": nobody has heard of it. */
  movedBy(key: string): Promise<bigint | null | "never">;
}

export interface SwapDeskDeps {
  /** Null: the app has none here. */
  swaps(): DollarSwaps | null;
  /** The route. Rejects where the server did not answer, or refused. `onlyLooks`: it writes
   *  down what is gone, and asks for nothing to be made dollars just now. */
  askBack(came: readonly SwapEnd[], onlyLooks: boolean): Promise<CoinsBack>;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface SwapDesk {
  /**
   * Ask for an order, and see to it that its money is there. `ask` sends it, under the one
   * key it has: about now, as of `from`, and with this said of the coin. Answers with what
   * became of the last time that it was sent. `buys`: it may be paid in the coin. (A sell
   * takes a network fee of it at the most.)
   */
  place<T>(from: number, buys: boolean, ask: (from: number, said: CoinWords | null) => Promise<Sent<T>>): Promise<Sent<T>>;
  /** Something may be over: see to what it left. */
  look(): void;
  /** Whatever takes of a chain's own coin out of the wallet and is no order: a trade by
   *  hand, or a payment. (An order is placed after it and not in it: it would wait for its
   *  end.) */
  byHand<T>(run: () => Promise<T>): Promise<T>;
}

/** The app's word, or this where there is none by then. (Nothing at all is none.) */
const word = async <T>(ask: () => Promise<T>, limitMs: number, silence: T): Promise<T> => (await inTime(Promise.resolve().then(ask), limitMs).catch(() => silence)) ?? silence;

export function createSwapDesk(deps: SwapDeskDeps): SwapDesk {
  /** What came of swaps, and the server has not said yet that it has heard it. */
  const untold = new Map<string, bigint>();
  /** The ones that this page has asked the app for. */
  const askedApp = new Set<string>();
  const telling = (): SwapEnd[] => [...untold].slice(0, SWAPS_AT_ONCE).map(([key, units]) => ({ key, units: units.toString() }));
  /** (Under nothing is nothing: the server reads no such word, nor what else is said with
   *  it.) */
  const know = (key: string, units: bigint) => void untold.set(key, units > 0n ? units : 0n);
  const heard = (told: readonly SwapEnd[]) => {
    for (const { key } of told) untold.delete(key);
  };

  /** (On a clock that was set back, how long that is cannot be said. It is too long for a
   *  swap to begin, or to be waited for; and no time at all, `unknown`, for nothing to have
   *  come of one.) */
  const since = (at: number, unknown = Number.POSITIVE_INFINITY) => {
    const gone = deps.now() - at;
    return gone >= 0 ? gone : unknown;
  };

  /** What came of a swap that was asked for so long ago: null, nobody can say yet. */
  async function movedBy(swaps: DollarSwaps, key: string, ago: number): Promise<bigint | null> {
    const is = await word(() => swaps.movedBy(key), SWAP_TOLD_WITHIN_MS, null);
    return is === "never" ? (ago > SWAP_NEVER_AFTER_MS ? 0n : null) : is;
  }

  /** Find that out of these; and for so long, where one is still on its way. Was anything
   *  found out? */
  async function findOut(swaps: DollarSwaps, open: readonly SwapOpen[], waitMs: number): Promise<boolean> {
    const from = deps.now();
    const found = open.map(async ({ key, ago }) => {
      while (!untold.has(key)) {
        const moved = await movedBy(swaps, key, ago + since(from, 0));
        if (moved !== null) know(key, moved);
        else if (ago + since(from) >= SWAP_FOR_MS || since(from) + SWAP_LOOK_EVERY_MS > waitMs) return false;
        else await deps.sleep(SWAP_LOOK_EVERY_MS);
      }
      return true;
    });
    return (await Promise.all(found)).includes(true);
  }

  /** Make this swap, unless the word for it is too old by now (`askedAt`): then it is
   *  never made, and the server is told so. */
  async function make(run: (swap: CoinToSwap) => Promise<{ ok: true; units: bigint } | { ok: false; message?: string }>, swaps: DollarSwaps, it: SwapAsked, askedAt: number) {
    const { key } = it;
    if (since(askedAt) > SWAP_BEGINS_WITHIN_MS) {
      know(key, 0n);
      return { begun: false, moved: 0n };
    }
    askedApp.add(key);
    const answer = word(() => run({ ...it, units: BigInt(it.units), by: askedAt + SWAP_BEGINS_WITHIN_MS }), SWAP_FOR_MS, null);
    for (;;) {
      // (An answer can be lost on the way, with the swap made all the same. So the app is
      // asked meanwhile what came of it.)
      const is = await Promise.race([answer, deps.sleep(SWAP_TOLD_WITHIN_MS).then(() => undefined)]);
      // (Refused, and never heard of: nothing will come of it.)
      const moved = is?.ok ? is.units : await movedBy(swaps, key, is ? Number.POSITIVE_INFINITY : since(askedAt, 0));
      if (is === undefined && moved === null) continue;
      if (moved !== null) know(key, moved);
      return { begun: true, moved, message: is?.ok === false ? is.message : undefined };
    }
  }

  /** So many orders are being placed in this page, and so much is being done by hand. */
  let placing = 0;
  let hands = 0;

  const byHand: SwapDesk["byHand"] = async (run) => {
    hands += 1;
    let going = true;
    const over = () => {
      if (!going) return;
      going = false;
      hands -= 1;
      look();
    };
    // (One that hangs holds nothing up for longer.)
    void deps.sleep(SWAP_WAITED_FOR_MS).then(over);
    try {
      return await run();
    } finally {
      // (At once: the next one, or a phone that is put away, comes soon. And after all this
      // once more, for a node that is further behind.)
      look();
      void deps.sleep(SHOWN_AFTER_MS).then(over);
      void deps.sleep(SWAP_SHOWN_WITHIN_MS).then(look);
    }
  };

  const place: SwapDesk["place"] = async (from, buys, ask) => {
    const swaps = deps.swaps();
    if (!swaps) return ask(from, null);
    placing += 1;
    try {
      return await withCoin(swaps, from, buys, ask);
    } finally {
      placing -= 1;
      look();
    }
  };

  async function withCoin<T>(swaps: DollarSwaps, from: number, buys: boolean, ask: (from: number, said: CoinWords) => Promise<Sent<T>>): Promise<Sent<T>> {
    /** The swaps that nothing more is waited for from; and the ones among them of which
     *  nobody can say yet what came of them. */
    const left = new Set<string>();
    let unknown = false;
    let made = 0;
    let troubledAt: number | null = null;
    // (What a trade by hand is bringing in or taking is not counted for an order. But a stop
    // loss is to stand, and takes no more than a fee: a sell waits only as long as such a
    // trade usually takes. That is for all of its tries together.)
    let patience = buys ? SWAP_WAITED_FOR_MS : SWAP_SHOWN_WITHIN_MS;
    for (;;) {
      const at = deps.now();
      for (; hands > 0 && patience > 0; patience -= SWAP_LOOK_EVERY_MS) await deps.sleep(SWAP_LOOK_EVERY_MS);
      const askedAt = deps.now();
      // (To wait for that is no trouble.)
      if (troubledAt !== null) troubledAt += askedAt - at;
      const told = telling();
      // As of now: a swap takes a while. But a page stands still while its phone is
      // locked, and what was asked for too long ago is not sent at all (client.ts
      // `sendUntilAnswered`).
      const sent = await ask(since(from) <= SWAP_FOR_MS ? askedAt : from, { came: told, left: [...left].slice(-SWAPS_AT_ONCE) });
      // (It hears what is told before it says anything of a swap.)
      if (sent.ok || sent.error.swap || sent.error.open) heard(told);
      if (sent.ok || sent.unsure) return sent;
      const { code, swap, open } = sent.error;

      const first = (open ?? []).filter((s) => !left.has(s.key));
      if (first.length > 0) {
        // (One that this very order asked for, and this page was never told of: that
        // answer was lost, and nobody else has it.)
        for (const { key, its } of first) if (its && !askedApp.has(key)) know(key, 0n);
        await findOut(swaps, first, SWAP_WAITED_FOR_MS);
        for (const { key } of first) left.add(key);
        unknown ||= first.some(({ key }) => !untold.has(key));
        troubledAt = null;
        continue;
      }
      if (swap || open) {
        const goesOn = swap && made < SWAPS_PER_ORDER && since(from) <= SWAP_FOR_MS;
        if (swap && !goesOn) know(swap.key, 0n);
        const is = goesOn ? await make((s) => swaps.before(s), swaps, swap, askedAt) : null;
        made += 1;
        troubledAt = null;
        if (is && (!is.begun || (is.moved ?? 0n) > 0n)) continue;
        // (Where an earlier one may still be on its way, their dollars are in that.)
        const message = (!unknown && is?.message) || NOT_PLACED;
        const error = new OrdersError({ code: "NOT_ENOUGH_FUNDS", status: 0, message });
        return { ...sent, error };
      }

      troubledAt ??= deps.now();
      const passes = code === "BALANCE_UNAVAILABLE" || code === "PRICE_UNAVAILABLE" || (code === "BUSY" && made > 0);
      if (!passes || since(troubledAt) >= SWAP_SHOWN_WITHIN_MS) return sent;
      await deps.sleep(SWAP_LOOK_EVERY_MS);
    }
  }

  let running = false;
  let wanted = false;
  /** The errand is at the app's swaps, which take their time. What is gone meanwhile, on the
   *  other chain say, is written down beside that. */
  let atSwaps = false;
  /** So often it was looked at again since something last happened; and which wait for that
   *  is the last. */
  let agains = 0;
  let waits = 0;
  function setOff(): void {
    wanted = true;
    if (!running) void errand();
  }
  function look(): void {
    agains = 0;
    setOff();
    if (atSwaps) void deps.askBack([], true).catch(() => null);
  }

  async function errand(): Promise<void> {
    running = true;
    while (wanted) {
      wanted = false;
      // (Not answered: the next change sets it off, or the next page.)
      const is = await next().catch(() => "done" as const);
      if (is === "more") wanted = true;
      else if (is === "later" && !wanted && agains < BACK_AGAINS) {
        // (One wait at a time, and from the last look on: each has seen to all that was due.)
        const mine = (waits += 1);
        void deps.sleep(BACK_AGAIN_MS).then(() => {
          if (mine !== waits) return;
          agains += 1;
          setOff();
        });
      }
    }
    running = false;
  }

  /** Say what came of the last one, and make the next. */
  async function next(): Promise<"more" | "later" | "done"> {
    const swaps = deps.swaps();
    if (!swaps) return "done";
    // (An order that is being placed may need what would go back, and a trade by hand may be
    // spending it. What is gone already is written down meanwhile; and all of it is looked at
    // again when that is done.)
    const onlyLooks = placing > 0 || hands > 0;
    const askedAt = deps.now();
    // (What has come in for that order is told with it, and so is its own.)
    const told = placing > 0 ? [] : telling();
    const { swap, open, later } = await deps.askBack(told, onlyLooks);
    heard(told);
    if (placing > 0 || hands > 0) {
      // (Where that has only just begun: this one is not made, and the server hears so.)
      if (swap) know(swap.key, 0n);
      return "done";
    }
    if (!swap && open.length === 0) return later ? "later" : "done";
    atSwaps = true;
    try {
      if (!swap) return (await findOut(swaps, open, 0)) ? "more" : "later";
      const { begun, moved } = await make((s) => swaps.after(s), swaps, swap, askedAt);
      if (!begun || moved === null) return "later";
      // (While it was going nobody could tell what else is gone there, by hand. The wallet
      // shows that in some seconds.)
      if (moved > 0n) void deps.sleep(SHOWN_AFTER_MS + SWAP_LOOK_EVERY_MS).then(look);
      return "more";
    } finally {
      atSwaps = false;
    }
  }

  return { place, look, byHand };
}
