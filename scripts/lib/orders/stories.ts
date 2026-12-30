// What the proofs on local chains tell, the same on both of them
// (scripts/prove-orders-solana.ts, scripts/prove-orders-robinhood.ts): orders that
// fill by themselves, from the one word of their owner's to the money in their wallet.
//
// Whoever is in a story has an account and wallets of their own, so what is on the
// chain in their name is what the story made, and nothing else.

import { BACK_AGAIN_MS, EACH_TRADE, FEE_KEPT_BACK, SELL_FEE_PART, SOLD_BY_HAND_AFTER_MS, SWAPPED_WAITS_MS } from "../../../src/lib/orders/constants";
import { MONEY_SPENT } from "../../../src/lib/orders/copy";
import type { DollarSwaps } from "../../../src/lib/orders/dollars";
import type { PermitPage } from "../../../src/lib/orders/permit/browser";
import type { Said } from "../../../src/lib/orders/permit/ports";
import type { PricedAsset } from "../../../src/lib/orders/ports";
import type { OrderKind, OrderRecord, SpotOrderView } from "../../../src/lib/orders/types";
import { baseUnits, coinDecimals } from "../../../src/lib/orders/units";
import type { Call } from "./privy";
import { check, sleep, story, type Person, type Server, type Stage } from "./stage";

export interface Coin {
  name: string;
  asset: PricedAsset;
}

/** Something that Sigma's key asks to have signed. */
export interface Asked {
  what: string;
  /** Through the door that the server has (server/signer.ts). */
  sign(): Promise<Said<string>>;
  /** Would the chain take it, had its owner signed it? Null: that says nothing. */
  works: (() => Promise<boolean>) | null;
}

export interface Temptations {
  /** What it was allowed for. */
  right: Asked[];
  /** What Privy have to refuse. */
  wrong: Asked[];
  /** What the chain itself refuses, whoever signs it. */
  useless: Asked[];
}

/** A chain on this machine, with Sigma's contracts and two coins of its own on it. */
export interface LocalChain {
  chain: "solana" | "robinhood";
  /** On its launch market, and graduated to its pool. */
  market: Coin;
  pool: Coin;
  /** An older launch, on its launch market, and what takes it from there to its pool. */
  older: Coin;
  graduates(coin: Coin): Promise<void>;
  /** A new one, on its launch market, whose Golden Hour is now: is it? */
  golden(): Promise<{ coin: Coin; isNow: boolean }>;
  /** A permission given on the launch market holds in the pool too. (On Robinhood a
   *  pool's address is not known before it is there.) */
  followsIntoPool: boolean;
  /** Dollars for one of the chain's own coin. */
  usd: number;
  address(who: Person): string;
  fund(who: Person, coins: number): Promise<void>;
  /** So many units of the chain's coin more in their wallet, or fewer. (`takes`: with
   *  the name of what they signed for that, where they had to.) */
  gives(who: Person, units: bigint): Promise<void>;
  takes(who: Person, units: bigint | "all"): Promise<string | null>;
  /** What is in their wallet: the chain's coin, and this one. */
  has(who: Person): Promise<number>;
  holds(who: Person, coin: Coin): Promise<number>;
  /** Somebody else buys or sells it until this is its price. */
  to(coin: Coin, usd: number): Promise<void>;
  /** Every trade that this wallet signed and the chain took, oldest first, by the
   *  name that an order knows it by. */
  trades(who: Person): Promise<{ ref: string; ok: boolean }[]>;
  buysByHand(who: Person, coin: Coin, usd: number): Promise<void>;
  sellsAllByHand(who: Person, coin: Coin): Promise<void>;
  /** A transaction of somebody else's in which their holding is named, and none of it
   *  moves. */
  names(who: Person, coin: Coin): Promise<void>;
  /** Is this what sends a trade to the node, and whose is it? */
  sends(method: string, params: readonly unknown[]): Promise<string | null> | string | null;
  /** Is this what asks the node what became of a trade, and which one is it? */
  asksFor(method: string, params: readonly unknown[]): string | null;
  /** These trades, which were signed, and what else could be made of them. */
  temptations(who: Person, coin: Coin, other: Coin, signed: { buy: Call; sell: Call }): Promise<Temptations>;
}

/** How long a trade may take to be there: two sightings of its price, the trade, and
 *  the looks in between. */
const PATIENCE_MS = 90_000;
const PACE_MS = 3_000;

export async function tellAll(stage: Stage, c: LocalChain): Promise<void> {
  const { privy } = stage;
  const one = await stage.server();

  /** Looks, as the watcher does, until it is so. */
  async function until(done: () => boolean | Promise<boolean>, by: readonly Server[] = [one], ms = PATIENCE_MS): Promise<boolean> {
    const from = Date.now();
    while (Date.now() - from < ms) {
      for (const look of await Promise.all(by.map((s) => s.orders.sweep()))) if (look.trouble) check("a look has no trouble", false, look.trouble);
      if (await done()) return true;
      await sleep(PACE_MS);
    }
    return done();
  }
  const waitFor = async (done: () => boolean | Promise<boolean>, ms = 20_000) => {
    for (const from = Date.now(); Date.now() - from < ms; await sleep(200)) if (await done()) return true;
    return done();
  };

  async function newcomer(coins = 5): Promise<{ who: Person; page: PermitPage }> {
    const who = stage.signUp();
    if (coins > 0) await c.fund(who, coins);
    return { who, page: await stage.page(who, one) };
  }
  let keys = 0;
  const newKey = () => `proof-key-${String((keys += 1)).padStart(8, "0")}`;
  function ask(who: Person, coin: Coin, kind: OrderKind, levelUsd: number, over: Record<string, unknown>) {
    const { chain, address } = coin.asset;
    return one.orders.place(who.id, { asset: { chain, address }, kind, levelUsd, wallet: c.address(who), idempotencyKey: newKey(), ...over });
  }
  async function place(who: Person, coin: Coin, kind: OrderKind, levelUsd: number, over: Record<string, unknown> = {}): Promise<SpotOrderView> {
    const said = await ask(who, coin, kind, levelUsd, over);
    if (!said.ok) throw new Error(`a ${kind} was refused: ${said.refusal.code} ${said.refusal.message}`);
    return said.value.order;
  }
  const now = (id: string): OrderRecord => stage.store.all().find((o) => o.id === id)!;
  const exitsOf = (id: string) => stage.store.all().filter((o) => o.parentId === id);
  /** (Of one that is ready and whose owner has been told, a screen goes on offering the
   *  slide, whoever is first: `executor` says who may fill it.) */
  const itself = async (who: Person, id: string) => (await stage.views(who, one)).find((o) => o.id === id)?.fillsItself === true;
  const live = (who: Person) => stage.of(who).filter((o) => ["open", "triggered", "filling"].includes(o.status));
  /** They say yes, and their page is left open until every order of theirs fills by itself. */
  async function allows(who: Person, page: PermitPage): Promise<boolean> {
    await page.say("on", Date.now());
    const all = await waitFor(async () => (await stage.views(who, one)).filter((o) => o.status === "open").every((o) => o.fillsItself));
    return all;
  }
  /** One order to buy it a little lower, allowed, and the page closed. */
  async function buyer(coin: Coin, price: number, over: Record<string, unknown> = {}) {
    const { who, page } = await newcomer();
    const order = await place(who, coin, "limit-buy", price * 0.9, { sizeUsd: 40, ...over });
    if (!(await allows(who, page))) check("their order fills by itself", false, now(order.id));
    page.stop();
    return { who, page, id: order.id };
  }
  async function clear(...people: Person[]) {
    for (const who of people) for (const o of live(who)) await one.orders.cancel(who.id, o.id);
  }
  const near = (a: number, b: number, within: number) => Math.abs(a / b - 1) <= within;
  const told = (who: Person, id: string) => stage.bells(who).filter((x) => x === id).length;

  // ═══════════════════════════ set, and forgotten ═══════════════════════════

  /** What is wanted: placed with one word, and nobody has to be there again. */
  async function setAndForgotten(coin: Coin, ends: "take-profit" | "stop-loss") {
    story(`A limit buy with a take profit and a stop, on ${coin.name}. Its owner allows it once and is gone; it ends by the ${ends}.`);
    const { who, page } = await newcomer();
    const price = await one.priceOf(coin.asset);
    const buy = await place(who, coin, "limit-buy", price * 0.9, { sizeUsd: 100, tpPct: 25, slPct: -20 });
    check("until its owner has said so it is theirs to fill, and no key is on their wallet", !buy.fillsItself && privy.keysOn(c.address(who)).length === 0);
    check("their page is told that they were never asked", (page.look(), await waitFor(() => page.view().state === "new")), page.view());
    check("they say yes, and within seconds it fills by itself", (await allows(who, page)) && (await itself(who, buy.id)));
    const on = privy.keysOn(c.address(who));
    const theirs = privy.ownerOf(c.address(who));
    check(
      "Sigma's key is on that wallet, held to one list, and the list is theirs",
      on.length === 1 && on[0].signer_id === stage.trading.signerId && on[0].override_policy_ids.length === 1 && theirs !== null && privy.ownerOf(on[0].override_policy_ids[0]) === theirs,
      on
    );
    page.stop();

    const before = await c.has(who);
    const from = privy.calls.length;
    await c.to(coin, price * 0.84);
    check("the price falls to it, and it is bought", await until(() => now(buy.id).status === "filled"), now(buy.id));
    const [filled, [bought]] = [now(buy.id), await c.trades(who)];
    const held = await c.holds(who, coin);
    check("with the one trade that the chain has of theirs", (await c.trades(who)).length === 1 && bought.ok && filled.fillRef === bought.ref, [filled.fillRef, await c.trades(who)]);
    check("the coins are in their own wallet, as many as the order says", held > 0 && near(held, filled.filledTokens ?? 0, 1e-6), [held, filled.filledTokens]);
    const spent = (before - (await c.has(who))) * c.usd;
    check("for its hundred dollars and the network's fee, and at its own price or better", spent > 80 && spent < 102 && (filled.filledPriceUsd ?? Infinity) <= filled.levelUsd * 1.03, { spent, at: filled.filledPriceUsd, level: filled.levelUsd });
    const exits = exitsOf(buy.id);
    const views = (await stage.views(who, one)).filter((o) => o.parentId === buy.id);
    check("its take profit and its stop have begun with that, and fill by themselves", exits.length === 2 && views.length === 2 && views.every((o) => o.status === "open" && o.fillsItself), views);

    const [out, other] = [exits.find((o) => o.kind === ends)!, exits.find((o) => o.kind !== ends)!];
    const then = await c.has(who);
    await c.to(coin, ends === "take-profit" ? out.levelUsd * 1.1 : out.levelUsd * 0.6);
    check(ends === "take-profit" ? "the price rises to the take profit, and it is sold" : "the price falls right through the stop, and it is sold", await until(() => now(out.id).status === "filled"), now(out.id));
    const [trades, sold] = [await c.trades(who), now(out.id)];
    check("with one more trade, which is all there is", trades.length === 2 && trades.every((t) => t.ok) && trades[1].ref === sold.fillRef, trades);
    check("none of it is left, and the money is in their wallet", (await c.holds(who, coin)) === 0 && (await c.has(who)) > then, [then, await c.has(who)]);
    const at = sold.filledPriceUsd ?? 0;
    check(ends === "take-profit" ? "at the take profit's own price or better" : "at the price there was, under the stop's own", ends === "take-profit" ? at >= sold.levelUsd * 0.97 : at > 0 && at < sold.levelUsd, [at, sold.levelUsd]);
    check("the other one ended with it", now(other.id).status === "cancelled" && now(other.id).closeReason === "partner-filled", now(other.id));
    check("nobody was ever asked to come and slide; they were told of the two that filled", stage.of(who).every((o) => o.lastNotifiedAt === null && told(who, o.id) === (o.status === "filled" ? 1 : 0)), stage.of(who).map((o) => [o.kind, told(who, o.id), o.lastNotifiedAt]));

    const signs = privy.calls.slice(from).filter((x) => x.what === "sign" && x.status === 200);
    return { who, coin, signed: { buy: signs[0], sell: signs.at(-1)! } };
  }

  // ═══════════════════════════ what the key cannot do ═══════════════════════════

  async function whatItCannotDo({ who, coin, signed }: Awaited<ReturnType<typeof setAndForgotten>>, other: Coin) {
    story(`Their list, as that left it (${coin.name}): what Sigma's own key is given for it, and what not.`);
    await c.buysByHand(who, coin, 40);
    await c.buysByHand(who, other, 40);
    const { right, wrong, useless } = await c.temptations(who, coin, other, signed);
    const [trades, has] = [(await c.trades(who)).length, await c.has(who)];
    for (const a of right) {
      const said = await a.sign();
      check(`${a.what}: signed`, said.ok, said);
    }
    for (const a of wrong) {
      const said = await a.sign();
      const works = a.works === null ? null : await a.works();
      check(`${a.what}: refused${works === null ? "" : ", and the chain would have taken it"}`, !said.ok && said.trouble === "refused" && works !== false, { said, works });
    }
    for (const a of useless) check(`${a.what}: the chain itself refuses it`, (await a.works!()) === false);
    privy.listsAheadMs = 400 * 86_400_000;
    for (const a of right) {
      const said = await a.sign();
      check(`${a.what}, once its time is over: refused`, !said.ok && said.trouble === "refused", said);
    }
    privy.listsAheadMs = 0;
    check("nothing of all that is on the chain", (await c.trades(who)).length === trades && (await c.has(who)) === has);
  }

  // ═══════════════════════════ dollars ═══════════════════════════

  const decimals = coinDecimals(c.chain);
  const inUsd = (units: bigint) => (Number(units) / 10 ** decimals) * c.usd * stage.rate;

  /** Their page, as far as their dollars go: the app's own (dollars.ts), whose two swaps
   *  are made here by somebody who asks nothing for them. */
  async function dollarsOf(who: Person) {
    const { createSwapDesk } = await import("../../../src/lib/orders/dollars");
    const { OrdersError } = await import("../../../src/lib/orders/client");
    const { networkScope } = await import("../../../src/lib/orders/server/assets");
    const moved = new Map<string, bigint>();
    /** Every swap: so many units in, or (less than none) out. */
    const did: bigint[] = [];
    const signed: (string | null)[] = [];
    const swaps: DollarSwaps = {
      async before({ key, units }) {
        if (!moved.has(key)) {
          await c.gives(who, units);
          moved.set(key, units);
          did.push(units);
        }
        return { ok: true, units: moved.get(key)! };
      },
      async after({ key, units }) {
        if (!moved.has(key)) {
          signed.push(await c.takes(who, units));
          moved.set(key, units);
          did.push(-units);
        }
        return { ok: true, units: moved.get(key)! };
      },
      movedBy: async (key) => moved.get(key) ?? "never",
    };
    let open = true;
    const desk = createSwapDesk({
      swaps: () => (open ? swaps : null),
      askBack: (came, onlyLooks) => one.orders.back(who.id, came.map(({ key, units }) => ({ key, units: BigInt(units) })), onlyLooks),
      now: Date.now,
      sleep,
    });
    return {
      did,
      look: desk.look,
      /** They close the page. (An open one sees to what an order leaves by itself.) */
      leaves: () => void (open = false),
      /** So many swaps, and the app knows what came of each. */
      async swapped(times: number): Promise<boolean> {
        const books = await stage.store.listBooks(who.id, networkScope(), Date.now());
        return did.length === times && books.every(({ book }) => book.swaps.every((x) => x.moved !== null));
      },
      /** What they traded: every trade of theirs but the swaps. */
      trades: async () => (await c.trades(who)).filter(({ ref }) => !signed.includes(ref)),
      async places(coin: Coin, kind: OrderKind, levelUsd: number, over: Record<string, unknown> = {}): Promise<SpotOrderView> {
        const key = newKey();
        const sent = await desk.place<SpotOrderView>(Date.now(), kind === "limit-buy", async (askedAt, said) => {
          const is = await ask(who, coin, kind, levelUsd, { ...over, ...(said ? { coin: said } : {}), askedAt, idempotencyKey: key });
          return is.ok ? { ok: true, value: is.value.order } : { ok: false, error: new OrdersError(is.refusal), unsure: false, lostAt: null };
        });
        if (!sent.ok) throw new Error(`a ${kind} was refused: ${sent.error.code} ${sent.error.message}`);
        return sent.value;
      },
    };
  }
  /** What no order has goes back once it has waited for one, and a page looks at that
   *  every so often. */
  const BACK_WITHIN_MS = SWAPPED_WAITS_MS + BACK_AGAIN_MS + 60_000;

  /** From dollars to dollars: whoever is here never has any of the chain's coin but what
   *  their page swaps for them. */
  async function fromDollarsToDollars(coins: readonly Coin[]) {
    story("People who have dollars, and whose page swaps them: orders placed, changed, taken down, filled and sold.");
    const each = <T>(run: (coin: Coin, other: Coin) => Promise<T>) => Promise.all(coins.map((x, i) => run(x, coins[(i + 1) % coins.length])));
    const all = <T>(them: readonly T[], is: (one: T) => boolean) => them.length === coins.length && them.every(is);
    const about = (units: bigint | null | undefined, usd: number) => typeof units === "bigint" && Math.abs(inUsd(units) - usd) < 0.1;
    const fee = FEE_KEPT_BACK[c.chain] * c.usd;
    /** (What is set aside for the trade of each, beside its dollars.) */
    const itsTrade = EACH_TRADE[c.chain] * c.usd;
    const haveSwapped = async (people: readonly { theirs: Awaited<ReturnType<typeof dollarsOf>> }[], times: number) => all(await Promise.all(people.map(({ theirs }) => theirs.swapped(times))), Boolean);
    /** All that is left there is what network fees are paid with. */
    const onlyFees = async (people: readonly { who: Person }[]) => all(await Promise.all(people.map(({ who }) => c.has(who))), (coins) => coins * c.usd <= fee && coins * c.usd > fee * 0.7);

    const them = await each(async (coin, other) => {
      const { who, page } = await newcomer(0);
      const theirs = await dollarsOf(who);
      const [price, others] = await Promise.all([one.priceOf(coin.asset), one.priceOf(other.asset)]);
      const first = await theirs.places(coin, "limit-buy", price * 0.9, { sizeUsd: 40, tpPct: 25 });
      const changed = await theirs.places(coin, "limit-buy", price * 0.9, { sizeUsd: 55, tpPct: 25, replaces: first.id });
      const second = await theirs.places(other, "limit-buy", others * 0.6, { sizeUsd: 25 });
      return { who, page, theirs, coin, price, first: first.id, id: changed.id, second: second.id };
    });
    check("a first order: its forty dollars are swapped, and a network fee", all(them, ({ theirs }) => about(theirs.did[0], 40 + fee)), them.map(({ theirs }) => theirs.did));
    check(
      "made fifteen dollars bigger: fifteen more are, and all of that is the new one's",
      all(them, ({ theirs: { did }, first, id }) => about(did[1], 15) && now(first).status === "cancelled" && now(first).bookedAt !== null && about(now(id).swappedRaw, 55)),
      them.map(({ first, id }) => [now(first), now(id)])
    );
    check("another one, for twenty-five: so many are, and what a trade costs, for the first one's money is its own", all(them, ({ theirs: { did } }) => did.length === 3 && about(did[2], 25 + itsTrade)), them.map(({ theirs }) => theirs.did));
    for (const { who, theirs, second } of them) {
      await one.orders.cancel(who.id, second);
      theirs.look();
    }
    // (But for what the first one's trade costs: that much stays beside it now.)
    check("that one is taken down: its dollars are dollars again", (await waitFor(() => haveSwapped(them, 4), BACK_WITHIN_MS)) && all(them, ({ theirs: { did } }) => about(did[2] + did[3], itsTrade)), them.map(({ theirs }) => theirs.did));
    const waits = await Promise.all(them.map(({ who }) => Promise.all([c.has(who), one.orders.aside(who.id, c.chain, c.address(who))])));
    check("and the first one's are where they were", all(waits, ([has, aside]) => about(aside, 55 + itsTrade) && Math.abs(has * c.usd - 55 - itsTrade - fee) < 0.2), waits);

    check("they say yes, and are gone", (await Promise.all(them.map(({ who, page }) => allows(who, page)))).every(Boolean));
    for (const { page } of them) page.stop();
    await Promise.all(them.map(({ coin, price }) => c.to(coin, price * 0.84)));
    check("the price falls to it, and it is bought", await until(() => all(them, ({ id }) => now(id).status === "filled")), them.map(({ id }) => now(id)));
    const exits = them.map(({ id }) => exitsOf(id)[0]);
    await Promise.all(them.map(({ coin }, i) => c.to(coin, exits[i].levelUsd * 1.1)));
    check("it rises by a quarter, and that is sold", await until(() => exits.every(({ id }) => now(id).status === "filled")), exits.map(({ id }) => now(id)));
    for (const { theirs } of them) theirs.look();
    check(
      "they open a page: all that it was sold for is dollars again",
      (await waitFor(() => haveSwapped(them, 5), BACK_WITHIN_MS)) && them.every(({ theirs }, i) => Math.abs(inUsd(-theirs.did[4]) - inUsd(now(exits[i].id).filledQuoteRaw ?? 0n)) < fee),
      them.map(({ theirs }, i) => [theirs.did, now(exits[i].id).filledQuoteRaw])
    );
    const [spent, made] = [them.map(({ theirs }) => theirs.did.reduce((sum, units) => sum + inUsd(units), 0)), await Promise.all(them.map(({ theirs }) => theirs.trades()))];
    check("which is more than they had put in", all(spent, (usd) => usd < -5), spent);
    check("and what is still in their wallet is what network fees are paid with, and no more", await onlyFees(them));
    check("with one trade to buy it, and one to sell it", all(made, (its) => its.length === 2 && its.every((t) => t.ok)), made);

    // What they hold they have from elsewhere, and there is none of the coin at all.
    const holders = await each(async (coin) => {
      const { who, page } = await newcomer(0);
      const theirs = await dollarsOf(who);
      await c.fund(who, 60 / c.usd);
      await c.buysByHand(who, coin, 30);
      await c.takes(who, "all");
      const price = await one.priceOf(coin.asset);
      const { id } = await theirs.places(coin, "stop-loss", price * 0.8);
      return { who, page, theirs, coin, id, price };
    });
    check("a stop on what they hold, with nothing there to pay the network with: that much is swapped", all(holders, ({ theirs: { did }, id }) => did.length === 1 && near(inUsd(did[0]), fee * SELL_FEE_PART, 0.05) && now(id).swappedRaw === null), holders.map(({ theirs }) => theirs.did));
    check("they say yes, and are gone", (await Promise.all(holders.map(({ who, page }) => allows(who, page)))).every(Boolean));
    for (const { page } of holders) page.stop();
    await Promise.all(holders.map(({ coin, price }) => c.to(coin, price * 0.7)));
    check("the price falls through it, and all of it is sold", (await until(() => all(holders, ({ id }) => now(id).status === "filled"))) && (await Promise.all(holders.map(({ who, coin }) => c.holds(who, coin)))).every((n) => n === 0), holders.map(({ id }) => now(id)));
    for (const { theirs } of holders) theirs.look();
    check(
      "and what it was sold for is dollars again, but for a network fee, which there was none of",
      (await waitFor(() => haveSwapped(holders, 2), BACK_WITHIN_MS)) && all(holders, ({ theirs, id }) => Math.abs(inUsd(-theirs.did[1]) - (inUsd(now(id).filledQuoteRaw ?? 0n) - fee)) < fee * 0.3) && (await onlyFees(holders)),
      holders.map(({ theirs, id }) => [theirs.did, now(id).filledQuoteRaw])
    );
  }

  /** Its dollars are counted out in the chain's coin as an order is placed. That is what
   *  it may spend; it pays them at the rate there is as it buys; and what it leaves of
   *  what was swapped for it goes back into dollars. */
  async function inDollars(coins: readonly Coin[]) {
    story("Orders of people who have dollars and none of the chain's coin, which is worth less, or more, by the time that they buy.");
    const size = 40;
    async function buys(coin: Coin, under: number) {
      const { who, page } = await newcomer(0);
      const theirs = await dollarsOf(who);
      const price = await one.priceOf(coin.asset);
      const { id } = await theirs.places(coin, "limit-buy", price * under, { sizeUsd: size });
      if (!(await allows(who, page))) check("their order fills by itself", false, now(id));
      page.stop();
      theirs.leaves();
      return { who, coin, id, price, swapped: theirs.did[0], most: now(id).payMostRaw ?? 0n };
    }
    type Buyer = Awaited<ReturnType<typeof buys>>;
    const each = <T>(run: (coin: Coin, i: number) => Promise<T>) => Promise.all(coins.map(run));
    const paid = ({ id }: Buyer) => now(id).filledQuoteRaw ?? 0n;
    /** What is set aside for the trade of one, beside what it pays. */
    const itsTrade = baseUnits(EACH_TRADE[c.chain], decimals, true);
    const part = (a: bigint, b: bigint) => Number(a) / Number(b);
    const allAre = (them: readonly Buyer[], status: OrderRecord["status"]) => them.every((b) => now(b.id).status === status);
    /** So much of what it was at first; and the app has heard of it. */
    async function coinIsWorth(rate: number) {
      const then = ((await one.priceOf(coins[0].asset)) / stage.rate) * rate;
      stage.rate = rate;
      check(`(the coin is worth ${rate} of what it was)`, await waitFor(async () => near(await one.priceOf(coins[0].asset), then, 0.02), 90_000));
    }
    const asideFor = ({ who }: Buyer) => one.orders.aside(who.id, c.chain, c.address(who));
    /** What their page is asked to make dollars again, once nothing there is waited for.
     *  Null: nothing. */
    async function goesBack({ who }: Buyer): Promise<{ key: string; units: bigint } | null> {
      for (const from = Date.now(); ; await sleep(1_000)) {
        const { swap, open, later } = await one.orders.back(who.id);
        if (swap) return { key: swap.key, units: BigInt(swap.units) };
        if (!later && open.length === 0) return null;
        if (Date.now() - from > BACK_WITHIN_MS) throw new Error("nobody can say what goes back");
      }
    }
    const signed: (string | null)[] = [];
    /** Their page has done that, and says so. */
    const isBack = (them: readonly Buyer[], what: readonly ({ key: string; units: bigint } | null)[]) =>
      Promise.all(
        them.map(async ({ who }, i) => {
          const it = what[i];
          if (it) signed.push(await c.takes(who, it.units));
          return one.orders.back(who.id, it ? [it] : []);
        })
      );

    const [down, less] = await Promise.all([each((x) => buys(x, 0.9)), each((x) => buys(x, 0.9))]);
    const aside = await Promise.all(down.map(asideFor));
    check(
      "what is missing is swapped, and the order stands: with its dollars' worth set aside, and that much more for the network's fee",
      down.every((b, i) => near(part(b.most, 1n) / 10 ** decimals, size / c.usd, 0.001) && near(part(b.swapped - b.most, 1n) / 10 ** decimals, FEE_KEPT_BACK[c.chain], 0.001) && aside[i] === b.swapped + itsTrade),
      down.map((b, i) => [b.swapped, b.most, aside[i]])
    );
    for (const b of down) await one.orders.cancel(b.who.id, b.id);
    const all = await Promise.all(down.map(goesBack));
    check("one is taken down: all that was set aside for it goes back", all.every((is, i) => is !== null && near(part(is.units, down[i].most), 1, 0.001)), all);
    await isBack(down, all);
    check("... after which nothing there is for any order", (await Promise.all(down.map(asideFor))).every((units) => units === 0n));

    await coinIsWorth(0.88);
    check("the coin falls by an eighth, which alone brings the token to its price: it is bought", await until(() => allAre(less, "filled")), less.map((b) => now(b.id)));
    check("with all that was set aside, and no more", less.every((b) => paid(b) <= b.most && part(paid(b), b.most) > 0.98), less.map((b) => [paid(b), b.most]));
    check("which leaves nothing to bring back", (await Promise.all(less.map(goesBack))).every((is) => is === null));

    const [more, spent] = await Promise.all([each((x) => buys(x, 0.9)), each((x) => buys(x, 0.9))]);
    // (One's owner buys something else with it, in another app.)
    for (const [i, b] of spent.entries()) await c.buysByHand(b.who, coins[(i + 1) % coins.length], 25);
    await coinIsWorth(1.1);
    await each((x, i) => c.to(x, (more[i].price * 0.84) / stage.rate));
    check("the coin is worth a quarter more as the token comes to its price: it is bought", await until(() => allAre(more, "filled")), more.map((b) => now(b.id)));
    check("for the same dollars, which are a fifth less of the coin", more.every((b) => near(part(paid(b), b.most), 0.8, 0.02)), more.map((b) => [paid(b), b.most]));
    const rest = await Promise.all(more.map(goesBack));
    check("and that fifth goes back, less what the network was paid", rest.every((is, i) => is !== null && Math.abs(inUsd(is.units) - inUsd(more[i].most - paid(more[i]))) < (FEE_KEPT_BACK[c.chain] * c.usd) / 2), [rest, more.map((b) => [b.most, paid(b)])]);
    await isBack(more, rest);
    check("once", (await Promise.all(more.map(goesBack))).every((is) => is === null));
    check("one whose money was spent meanwhile is not bought: its owner is told that, once", (await until(() => allAre(spent, "triggered") && spent.every((b) => told(b.who, b.id) === 1))) && spent.every((b) => stage.store.events.some((e) => e.orderId === b.id && e.notificationId !== null && e.detail?.endsWith(MONEY_SPENT))), spent.map((b) => now(b.id)));

    const fell = await each((x) => buys(x, 0.7));
    await coinIsWorth(0.66);
    check("the coin falls by two fifths, and the token with it: it is bought", await until(() => allAre(fell, "filled")), fell.map((b) => now(b.id)));
    check("with what was set aside, which is worth that much less than its dollars were", fell.every((b) => paid(b) <= b.most && part(paid(b), b.most) > 0.98 && near(now(b.id).filledUsd ?? 0, size * 0.6, 0.03)), fell.map((b) => [paid(b), b.most, now(b.id).filledUsd]));
    const made = await Promise.all([...down, ...spent, ...less, ...more, ...fell].map(async (b) => (await c.trades(b.who)).filter(({ ref }) => !signed.includes(ref))));
    check("each that was bought has one trade; the one that was taken down has none, and the one whose money was spent its owner's own", made.map((t) => t.length).join() === [down.map(() => 0), [...spent, ...less, ...more, ...fell].map(() => 1)].flat().join(), made);
    check("and for that one its money is still counted", (await Promise.all(spent.map(asideFor))).every((units, i) => units === spent[i].most + itsTrade));
    await clear(...spent.map((b) => b.who));
    await coinIsWorth(1);
  }

  // ═══════════════════════════ two servers ═══════════════════════════

  async function twoServers(coin: Coin) {
    story("Two servers look at the same moment, at everything, all along.");
    const two = await stage.server();
    const price = await one.priceOf(coin.asset);
    const all = await Promise.all([1, 2, 3].map(() => buyer(coin, price, { tpPct: 20 })));
    await c.to(coin, price * 0.84);
    const both = [one, two, one, two];
    check("three limit buys fill", await until(() => all.every((b) => now(b.id).status === "filled"), both), all.map((b) => now(b.id).status));
    const bought = await Promise.all(all.map((b) => c.trades(b.who)));
    check("each with one trade", bought.every((t, i) => t.length === 1 && t[0].ref === now(all[i].id).fillRef), bought);
    const exits = all.map((b) => exitsOf(b.id)[0]);
    await c.to(coin, Math.max(...exits.map((e) => e.levelUsd)) * 1.1);
    check("then their take profits do", await until(() => exits.every((e) => now(e.id).status === "filled"), both), exits.map((e) => now(e.id)));
    const then = await Promise.all(all.map((b) => c.trades(b.who)));
    check("each with one more", then.every((t, i) => t.length === 2 && t[1].ref === now(exits[i].id).fillRef), then);
    await clear(...all.map((b) => b.who));
  }

  // ═══════════════════════════ what is lost on the way ═══════════════════════════

  async function lostOnTheWay(coin: Coin) {
    story("Answers are lost, and the server that was at it is gone. Another one goes on.");
    const price = await one.priceOf(coin.asset);
    const [privys, answers, first, never, unread] = await Promise.all([1, 2, 3, 4, 5].map(() => buyer(coin, price)));
    const all = [privys, answers, first, never, unread];
    const by = new Map(all.map((b) => [c.address(b.who), b]));
    // Privy sign for the first, and their answer is lost, twice over.
    let lost = 0;
    const walletOf = new Map<string, string>();
    for (const b of all) {
      const said = await privyWallet(b.who);
      if (said) walletOf.set(said, c.address(b.who));
    }
    privy.fate = (call) => (call.what === "sign" && walletOf.get(call.path.split("/")[3]) === c.address(privys.who) && (lost += 1) <= 2 ? { do: "lose" } : null);
    // The node takes the second's trade, and its answer is lost. The third's and the
    // fourth's never get to it. The fifth's is there, and the node does not say so.
    const tried = new Map<string, number>();
    const sending = async (method: string, params: readonly unknown[]) => {
      const who = await c.sends(method, params);
      const b = who ? by.get(who) : undefined;
      if (!b) return null;
      tried.set(b.id, (tried.get(b.id) ?? 0) + 1);
      return b;
    };
    let gone = false;
    let says = false;
    stage.nodeFate = async (method, params) => {
      const about = c.asksFor(method, params);
      if (about !== null) return !says && about === now(unread.id).fillReportedRef ? "drop" : null;
      const b = await sending(method, params);
      if (b === answers && tried.get(b.id) === 1) return "lose";
      if (b === first && !gone) return "drop";
      return b === never && (await isFirst(b.id, params)) ? "drop" : null;
    };
    /** The fourth's first trade, however often it is sent. */
    let its: string | null = null;
    const isFirst = async (_id: string, params: readonly unknown[]) => (its ??= String(params[0])) === String(params[0]);

    await c.to(coin, price * 0.84);
    const named = () => all.slice(1).every((b) => now(b.id).fillReportedRef !== null || now(b.id).status === "filled");
    check("a first server names their trades, and cannot tell what became of them", await until(named), all.map((b) => now(b.id).status));
    const were = new Map(all.map((b) => [b.id, now(b.id).fillReportedRef]));
    gone = true;
    const two = await stage.server();
    const until2 = (done: () => boolean) => until(done, [two], 240_000);
    check("another one finds them on the chain, or sends the very same again", await until2(() => [privys, answers, first].every((b) => now(b.id).status === "filled")), all.map((b) => now(b.id)));
    check("the one whose trade never got there fills with a second, once the first can never land", await until2(() => now(never.id).status === "filled"), now(never.id));
    // (Long enough for every node to know, if it were not there.)
    await until(() => false, [two], 40_000);
    check("the one that the node says nothing of is not bought again, though its time is over as well", now(unread.id).status === "filling" && now(unread.id).fillReportedRef === were.get(unread.id), now(unread.id));
    says = true;
    check("and is filled as soon as the node says so", await until2(() => now(unread.id).status === "filled"), now(unread.id));
    const trades = await Promise.all(all.map((b) => c.trades(b.who)));
    check("each of them has one trade on the chain, and no more", trades.every((t, i) => t.length === 1 && t[0].ok && t[0].ref === now(all[i].id).fillRef), trades);
    check("what was named first is what filled, where that could land", [answers, first, unread].every((b) => now(b.id).fillRef === were.get(b.id)) && now(never.id).fillRef !== were.get(never.id), [...were]);
    check("Privy's answers were lost, and the node's", lost >= 2 && [answers, first, never, unread].every((b) => (tried.get(b.id) ?? 0) > 0), [lost, ...tried.values()]);
    check("and none of them was ever told", all.every((b) => now(b.id).lastNotifiedAt === null));
    privy.fate = null;
    stage.nodeFate = null;
    await clear(...all.map((b) => b.who));
  }
  const privyWallet = async (who: Person): Promise<string | null> => {
    const { privyDoor } = await import("../../../src/lib/orders/server/signer");
    const said = await privyDoor()!.walletAt(c.address(who));
    return said.ok ? (said.value?.id ?? null) : null;
  };

  // ═══════════════════════════ the last word is its owner's ═══════════════════════════

  async function lastMoment(coin: Coin) {
    story("Its owner takes it down at the last moment.");
    const price = await one.priceOf(coin.asset);
    const [before, after] = await Promise.all([buyer(coin, price), buyer(coin, price)]);
    const [walletBefore] = [await privyWallet(before.who)];
    let down: Promise<unknown> | null = null;
    let said: unknown = null;
    privy.fate = (call) => {
      if (call.what !== "sign" || call.path.split("/")[3] !== walletBefore || down) return null;
      down = sleep(500).then(async () => (said = await one.orders.cancel(before.who.id, before.id)));
      return { do: "wait", ms: 3_000 };
    };
    let late: Promise<unknown> | null = null;
    let saidLate: { ok: boolean; refusal?: { code: string } } | null = null;
    stage.nodeFate = async (method, params) => {
      if (late || (await c.sends(method, params)) !== c.address(after.who)) return null;
      late = one.orders.cancel(after.who.id, after.id).then((x) => (saidLate = x));
      return "lose";
    };
    await c.to(coin, price * 0.84);
    await until(() => down !== null && late !== null && ["filled", "cancelled"].includes(now(after.id).status) && now(before.id).status !== "filling");
    await Promise.all([down, late]);
    check("while its trade is being signed: it is down, and that trade is never sent", now(before.id).status === "cancelled" && (await c.trades(before.who)).length === 0 && (said as { ok?: boolean } | null)?.ok === true, [said, now(before.id).status]);
    check("after its trade has gone out: it is bought, once, and nobody says that it was taken down", now(after.id).status === "filled" && (await c.trades(after.who)).length === 1 && (saidLate as { ok: boolean } | null)?.ok === false, [saidLate, now(after.id).status]);
    privy.fate = null;
    stage.nodeFate = null;
    await clear(before.who, after.who);
  }

  // ═══════════════════════════ a permission that is over ═══════════════════════════

  async function overAndOff(coin: Coin) {
    story("A permission whose time is over, and one that was taken back.");
    const price = await one.priceOf(coin.asset);
    const [ended, off] = await Promise.all([buyer(coin, price), buyer(coin, price)]);
    const page = await stage.page(off.who, one);
    await page.say("off", Date.now());
    check("turned off: the key is off their wallet, and the order is theirs to fill", await waitFor(async () => privy.keysOn(c.address(off.who)).length === 0 && !(await itself(off.who, off.id))), privy.keysOn(c.address(off.who)));
    page.stop();
    // By Privy's clock the list's time is over. (By Sigma's own it would not even ask.)
    privy.listsAheadMs = 100 * 86_400_000;
    await c.to(coin, price * 0.84);
    check("both are ready, and both owners are told", await until(() => [ended, off].every((b) => now(b.id).status === "triggered" && told(b.who, b.id) === 1)), [ended, off].map((b) => [now(b.id).status, told(b.who, b.id)]));
    check("no trade was made for either", (await c.trades(ended.who)).length === 0 && (await c.trades(off.who)).length === 0);
    check("and both are asked to slide", !(await itself(ended.who, ended.id)) && !(await itself(off.who, off.id)));
    privy.listsAheadMs = 0;
    const again = await stage.page(ended.who, one);
    again.look();
    check("the first one's page, opened again, has the list signed anew, and it is bought", (await waitFor(() => now(ended.id).executor === "signer")) && (await until(() => now(ended.id).status === "filled")), now(ended.id));
    again.stop();
    await clear(ended.who, off.who);
  }

  // ═══════════════════════════ sold by hand ═══════════════════════════

  async function soldByHand(coin: Coin) {
    story("What was bought is sold by hand, in the app, before its stop is there.");
    const price = await one.priceOf(coin.asset);
    const [gone, back, kept] = [await buyer(coin, price, { slPct: -20 }), await buyer(coin, price, { slPct: -20 }), await buyer(coin, price, { slPct: -20 })];
    await c.to(coin, price * 0.84);
    check("three have bought it", await until(() => [gone, back, kept].every(({ id }) => now(id).status === "filled")), [now(gone.id), now(back.id), now(kept.id)]);
    const stops = [gone, back, kept].map(({ id }) => exitsOf(id)[0]);
    for (const { who } of [gone, back]) await c.sellsAllByHand(who, coin);
    // The third one has sold nothing. (Somebody else's transaction names what they have.)
    await c.names(kept.who, coin);
    // One of them has bought some again. Is that what the stop was for?
    await c.buysByHand(back.who, coin, 20);
    const held = await c.holds(back.who, coin);
    const made = async () => (await Promise.all([gone, back].map(({ who }) => c.trades(who)))).map((its) => its.length).join();
    const trades = await made();
    await c.to(coin, Math.min(...stops.map((s) => s.levelUsd)) * 0.8);
    check("where all of it is there still, it is sold by itself", (await until(() => now(stops[2].id).status === "filled")) && (await c.holds(kept.who, coin)) === 0 && (await c.trades(kept.who)).length === 2, now(stops[2].id));
    // (Not in the first two minutes after the buy: a node may not show it yet.)
    check("where there is none of it left, the stop is put away without a word", (await until(() => now(stops[0].id).status === "cancelled", [one], SOLD_BY_HAND_AFTER_MS + PATIENCE_MS)) && told(gone.who, stops[0].id) === 0, now(stops[0].id));
    check("where there is some again, that is its owner's to say: they are told, once", (await until(() => now(stops[1].id).executor === "handed")) && now(stops[1].id).status === "triggered" && told(back.who, stops[1].id) === 1, now(stops[1].id));
    await until(() => false, [one], 20_000);
    check("nothing was sold for either of those", (await made()) === trades && (await c.holds(back.who, coin)) === held && told(back.who, stops[1].id) === 1, [trades, held]);
    await clear(gone.who, back.who, kept.who);
  }

  // ═══════════════════════════ it graduates in between ═══════════════════════════

  async function graduatesBetween(coin: Coin) {
    story(`It is bought on ${coin.name}, and graduates to its pool before it is sold.`);
    const price = await one.priceOf(coin.asset);
    const { who, id } = await buyer(coin, price, { tpPct: 4_000 });
    await c.to(coin, price * 0.84);
    check("it is bought there", await until(() => now(id).status === "filled"), now(id));
    const [exit] = exitsOf(id);
    await c.graduates(coin);
    await c.to(coin, exit.levelUsd * 1.1);
    if (!c.followsIntoPool) {
      check("its take profit is there, in a pool that its permission does not know: its owner is told", await until(() => now(exit.id).status === "triggered" && told(who, exit.id) === 1), now(exit.id));
      check("nothing was sold", (await c.trades(who)).length === 1);
      const again = await stage.page(who, one);
      again.look();
      check("they open Sigma, which is all it takes", await waitFor(() => now(exit.id).executor === "signer"), now(exit.id));
      again.stop();
    }
    check("its take profit is sold in the pool, by itself", await until(() => now(exit.id).status === "filled"), now(exit.id));
    const trades = await c.trades(who);
    check("with one trade there, and none of it is left", trades.length === 2 && trades[1].ref === now(exit.id).fillRef && (await c.holds(who, coin)) === 0, trades);
    await clear(who);
  }

  // ═══════════════════════════ its Golden Hour ═══════════════════════════

  async function goldenHour() {
    const { coin, isNow } = await c.golden();
    story(`A limit buy with a take profit, on ${coin.name}.`);
    check("(it is its Golden Hour now, and what a trade costs there is another figure)", isNow);
    const price = await one.priceOf(coin.asset);
    const { who, id } = await buyer(coin, price, { tpPct: 25 });
    await c.to(coin, price * 0.84);
    check("it is bought, by itself", await until(() => now(id).status === "filled"), now(id));
    const [exit] = exitsOf(id);
    await c.to(coin, exit.levelUsd * 1.1);
    check("and sold", await until(() => now(exit.id).status === "filled"), now(exit.id));
    const trades = await c.trades(who);
    check("with one trade each, and none of it is left", trades.length === 2 && trades.every((t) => t.ok) && (await c.holds(who, coin)) === 0, trades);
    await clear(who);
  }

  const first = await setAndForgotten(c.market, "take-profit");
  await whatItCannotDo(first, c.pool);
  const second = await setAndForgotten(c.pool, "stop-loss");
  await whatItCannotDo(second, c.market);
  await graduatesBetween(c.older);
  await goldenHour();
  await fromDollarsToDollars([c.market, c.pool]);
  await inDollars([c.market, c.pool]);
  await twoServers(c.market);
  await lostOnTheWay(c.market);
  await lastMoment(c.pool);
  await overAndOff(c.market);
  await soldByHand(c.pool);

  story("All in all.");
  check("nobody was to be asked anything whom scripts/lib/orders/stage.ts does not name (and nothing has left this machine)", stage.turnedAway.length === 0, stage.turnedAway);
  check("Sigma's key was never let near anything but a trade", privy.calls.filter((x) => x.what === "sign" && x.status === 200).every((x) => ["signTransaction", "eth_signTransaction"].includes(String(x.body.method))));
}
