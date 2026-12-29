// What the proofs on local chains tell, the same on both of them
// (scripts/prove-orders-solana.ts, scripts/prove-orders-robinhood.ts): orders that
// fill by themselves, from the one word of their owner's to the money in their wallet.
//
// Whoever is in a story has an account and wallets of their own, so what is on the
// chain in their name is what the story made, and nothing else.

import { SOLD_BY_HAND_AFTER_MS } from "../../../src/lib/orders/constants";
import type { PermitPage } from "../../../src/lib/orders/permit/browser";
import type { Said } from "../../../src/lib/orders/permit/ports";
import type { PricedAsset } from "../../../src/lib/orders/ports";
import type { OrderKind, OrderRecord, SpotOrderView } from "../../../src/lib/orders/types";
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
    await c.fund(who, coins);
    return { who, page: await stage.page(who, one) };
  }
  let keys = 0;
  async function place(who: Person, coin: Coin, kind: OrderKind, levelUsd: number, over: Record<string, unknown> = {}): Promise<SpotOrderView> {
    const { chain, address } = coin.asset;
    const body = { asset: { chain, address }, kind, levelUsd, wallet: c.address(who), idempotencyKey: `proof-key-${String((keys += 1)).padStart(8, "0")}`, ...over };
    const said = await one.orders.place(who.id, body);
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
    const [gone, back] = [await buyer(coin, price, { slPct: -20 }), await buyer(coin, price, { slPct: -20 })];
    await c.to(coin, price * 0.84);
    check("two have bought it", await until(() => [gone, back].every(({ id }) => now(id).status === "filled")), [now(gone.id), now(back.id)]);
    const stops = [gone, back].map(({ id }) => exitsOf(id)[0]);
    for (const { who } of [gone, back]) await c.sellsAllByHand(who, coin);
    // One of them has bought some again. Is that what the stop was for?
    await c.buysByHand(back.who, coin, 20);
    const held = await c.holds(back.who, coin);
    const made = async () => (await Promise.all([gone, back].map(({ who }) => c.trades(who)))).map((its) => its.length).join();
    const trades = await made();
    await c.to(coin, Math.min(...stops.map((s) => s.levelUsd)) * 0.8);
    // (Not in the first two minutes after the buy: a node may not show it yet.)
    check("where there is none of it left, the stop is put away without a word", (await until(() => now(stops[0].id).status === "cancelled", [one], SOLD_BY_HAND_AFTER_MS + PATIENCE_MS)) && told(gone.who, stops[0].id) === 0, now(stops[0].id));
    check("where there is some again, that is its owner's to say: they are told, once", (await until(() => now(stops[1].id).executor === "handed")) && now(stops[1].id).status === "triggered" && told(back.who, stops[1].id) === 1, now(stops[1].id));
    await until(() => false, [one], 20_000);
    check("nothing was sold for either", (await made()) === trades && (await c.holds(back.who, coin)) === held && told(back.who, stops[1].id) === 1, [trades, held]);
    await clear(gone.who, back.who);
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
  await twoServers(c.market);
  await lostOnTheWay(c.market);
  await lastMoment(c.pool);
  await overAndOff(c.market);
  await soldByHand(c.pool);

  story("All in all.");
  check("nobody was to be asked anything whom scripts/lib/orders/stage.ts does not name (and nothing has left this machine)", stage.turnedAway.length === 0, stage.turnedAway);
  check("Sigma's key was never let near anything but a trade", privy.calls.filter((x) => x.what === "sign" && x.status === 200).every((x) => ["signTransaction", "eth_signTransaction"].includes(String(x.body.method))));
}
