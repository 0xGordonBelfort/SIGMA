// What the device does for a model's perps account, on a pretend exchange (stage.ts): that an
// order is there once or never, whatever becomes of its answer, and that nothing is left open
// without the stop loss it was to have.
//
//   tsx --tsconfig tsconfig.json src/lib/max/agent/perps/hand.check.ts

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { check, clock, device, run, same, strays, venue, wallet, type Asked, type Device, type Fate, type Wallet } from "./stage";
import { move, perp } from "./hand";
import { assertMove, assertPostable, buildMove, signMove, type MoveAction, type MoveTypedData, type MoveWay } from "./send";
import type { CancelAct, CloseAct, LevelsAct, OpenAct, PerpAct, PerpDone, PerpJob } from "./types";
import { MOVE_SAY } from "./words";

const load = createRequire(__filename);
/** The app in another tab, or opened again: what is in its memory is its own, and what is kept is not. */
function again(): typeof import("./hand") {
  const at = load.resolve("./hand");
  const mine = load.cache[at];
  delete load.cache[at];
  const other = load("./hand") as typeof import("./hand");
  load.cache[at] = mine;
  return other;
}
const inATab = (): typeof perp => again().perp;

let n = 0;
let model: Wallet;
let phone: Device;

/** A model with so many dollars in its account, and a phone. */
async function start(usd = 500) {
  venue.fresh();
  await clock.on(60_000);
  model = wallet();
  phone = device(model);
  if (usd > 0) venue.fund(model.address, usd);
}
const ready = (on = phone, by = model) => perp({ do: "perp", action: `a${++n}`, ask: { step: "ready", account: by.address } }, on.approve, on.around);
/** The server gives an action to a key. */
function given(what: PerpAct, key: string): PerpJob {
  const nonce = clock.now();
  // As carry.ts makes one. A name that is a small number is taken for an order's own number by
  // the kit, so it can't be counted up here.
  const cloid = `0x${createHash("sha256").update(`max ${++n}`).digest("hex").slice(0, 32)}`;
  return { do: "perp", action: `do${n}`, ask: { step: "do", account: model.address, key, cloid, nonce, till: nonce + 30_000, left: 30_000, what } };
}
/** And gives it again, a while later. */
const anew = (job: PerpJob): PerpJob => (job.ask.step === "do" ? { ...job, ask: { ...job.ask, left: job.ask.till - clock.now() } } : job);
const go = (job: PerpJob, on = phone) => perp(job, on.approve, on.around);
/** One that is given to this phone, and not begun yet. */
async function gets(what: PerpAct): Promise<PerpJob> {
  const is = await ready();
  if (!("ready" in is)) throw new Error(`no key: ${JSON.stringify(is)}`);
  return given(what, is.ready);
}
async function does(what: PerpAct): Promise<PerpDone> {
  await clock.on(1_000); // nobody asks for two things in one breath
  const is = await ready();
  if (!("ready" in is)) return is;
  return go(given(what, is.ready));
}

const long = (o: Partial<OpenAct> = {}): OpenAct => ({ act: "open", coin: "BTC", side: "long", at: null, sizeUsd: 500, leverage: 10, worst: 64_000 * 1.04, takeProfit: null, stopLoss: null, ...o });
const waits = (o: Partial<OpenAct> = {}): OpenAct => long({ at: 60_000, worst: null, ...o });
const shut = (o: Partial<CloseAct> = {}): CloseAct => ({ act: "close", coin: "BTC", side: "long", size: null, usd: 500, share: 100, ...o });
const has = (coin = "BTC") => venue.account(model.address).open.get(coin)?.szi ?? 0;
const resting = () => venue.resting(model.address).map((o) => [o.coin, o.buy, o.px, o.of]);
const levels = () => venue.levels(model.address);
const is = (d: PerpDone): string => ("did" in d ? "did" : "not" in d ? d.not : "ready" in d ? "ready" : "unsure");
/** The first so many of these have this fate. */
const first = (kind: string, times: number, fate: Fate) => {
  let left = times;
  venue.fate = (a: Asked) => (a.kind === kind && left-- > 0 ? fate : undefined);
};
/** Only the first order of an action: not the levels that are set on its own. */
const orders = () => venue.sent("order").filter((a) => a.body.action.grouping !== "positionTpsl");

/** The size that 500 dollars come to at 64,000, in the steps of this market. */
const SIZE = 0.00781;

void run({
  "a key of its own": async () => {
    await start();
    const one = await ready();
    check("the device has a key", "ready" in one, one);
    same("the exchange lets it in for 30 days", [...venue.account(model.address).keys].map(([at, k]) => [at, k.name, Math.round((k.until - clock.now()) / 86_400_000)]), [["ready" in one && one.ready, "sigma-1", 30]]);
    same("and Sigma's share was agreed to", venue.account(model.address).share, 50);
    same("the next time it is the same one, and nothing is signed", [await ready(), venue.sent("approveAgent").length, venue.sent("approveBuilderFee").length], [one, 1, 1]);

    const other = device(model);
    const two = await ready(other);
    check("another phone has one of its own", "ready" in two && two.ready !== ("ready" in one && one.ready), two);
    same("and the first one's still stands", venue.account(model.address).keys.size, 2);

    await clock.on(29.99 * 86_400_000);
    const late = await ready();
    check("one that is about to run out is not begun with", "ready" in late && late.ready !== ("ready" in one && one.ready), late);

    // Taking all of its money out does that, for one.
    venue.account(model.address).keys.clear();
    const next = await ready();
    check("nor one that the exchange has dropped", "ready" in next && next.ready !== ("ready" in late && late.ready) && venue.account(model.address).keys.has(next.ready), next);

    await start();
    venue.lets = 2_000;
    same("one that is good only after a moment is waited for", [is(await does(long())), has()], ["did", SIZE]);
  },

  "a key whose answer was lost": async () => {
    await start();
    first("approveAgent", 1, "lose");
    const one = await ready();
    check("it stands", "ready" in one, one);
    same("and was let in once", venue.sent("approveAgent").length, 1);

    await start();
    first("approveAgent", 1, "drop");
    check("one that never got there is asked for again", "ready" in (await ready()), null);

    await start(0);
    same("without money there is none", await ready(), { not: "money", key: null });

    await start();
    venue.fate = () => "drop";
    same("nor while nobody answers", await ready(), { not: "key", key: null });

    await start();
    phone.around.keys.writable = async () => Promise.reject(new Error("no storage"));
    same("nor where it can't be kept", [await ready(), venue.heard.length], [{ not: "key", key: null }, 0]);

    await start();
    let up = 0;
    const { approve } = phone;
    phone.approve = async (o) => (++up < 4 ? Promise.reject(new Error("PRIVY_SDK_NOT_MOUNTED")) : approve(o));
    check("a wallet that isn't up yet is waited for", "ready" in (await ready()), up);

    await start();
    phone.approve = async () => Promise.reject(new Error("PRIVY_SDK_NOT_MOUNTED"));
    same("but not for ever", await ready(), { not: "key", key: null });
  },

  "one that is made now": async () => {
    await start();
    same("long", is(await does(long({ takeProfit: 70_000, stopLoss: 60_000 }))), "did");
    same("it is there, once", [has(), orders().length], [SIZE, 1]);
    same("with its levels", levels(), [["tp", 70_000], ["sl", 60_000]]);
    same("on what was put into it, and not on the account", venue.account(model.address).leverage.get("BTC"), { type: "isolated", value: 10 });
    check("under its own name", /^0x[0-9a-f]{32}$/.test(orders()[0].body.action.orders[0].c) && orders()[0].body.action.orders[1].c === undefined, orders()[0].body);
    check("and no later than it may", orders()[0].body.expiresAfter - orders()[0].body.nonce === 30_000 - 10, orders()[0].body);

    await start();
    same("short", is(await does(long({ side: "short", worst: 64_000 * 0.96, stopLoss: 68_000 }))), "did");
    same("it is there", [has(), levels()], [-SIZE, [["sl", 68_000]]]);

    await start();
    venue.takes = 0.5;
    same("a part of it", is(await does(long({ takeProfit: 70_000, stopLoss: 60_000 }))), "did");
    same("has its levels too", [has(), levels()], [0.00391, [["tp", 70_000], ["sl", 60_000]]]);

    await start();
    venue.refuses = "sl";
    same("where its stop loss is refused", is(await does(long({ takeProfit: 70_000, stopLoss: 60_000 }))), "did");
    same("it is open, and was asked for five times more", [has(), levels().map(([k]) => k), venue.sent("order").length - 1], [SIZE, ["tp"], 5]);

    await start();
    venue.rests = true;
    same("one that rests instead is taken off", is(await does(long())), "nobody");
    same("and nothing is left of it", [has(), resting()], [0, []]);
    await start();
    venue.rests = true;
    first("cancel", 2, "drop");
    same("also where that gets there only the third time", [is(await does(long())), resting()], ["nobody", []]);
  },

  "the price of it": async () => {
    await start();
    const key = await ready();
    const job = given(long(), "ready" in key ? key.ready : "");
    venue.market("BTC").px = 66_000;
    same("3% more than was read back is too much", [await go(job), orders().length], [{ not: "price", key: "ready" in key && key.ready }, 0]);
    await start();
    venue.market("BTC").px = 64_900;
    same("1.4% more still goes", is(await does(long())), "did");
    await start();
    venue.market("BTC").px = 62_000;
    same("a short at 3% less doesn't", is(await does(long({ side: "short", worst: 64_000 * 0.96 }))), "price");
  },

  "one that waits": async () => {
    await start();
    same("for a lower price", is(await does(waits({ takeProfit: 66_000, stopLoss: 57_000 }))), "did");
    same("it rests, and nothing is open", [resting(), has(), levels()], [[["BTC", true, 60_000, 0.00833]], 0, []]);
    venue.moves("BTC", 61_000);
    same("at 61,000 still", has(), 0);
    venue.moves("BTC", 59_900);
    same("at 60,000 it is made, and its levels stand", [has(), levels()], [0.00833, [["tp", 66_000], ["sl", 57_000]]]);
    venue.moves("BTC", 66_100);
    same("and at 66,000 it takes its profit", [has(), levels()], [0, [["sl", 57_000]]]);

    await start();
    venue.refuses = "sl";
    same("it never waits without its stop loss", [is(await does(waits({ stopLoss: 57_000 }))), resting()], ["level", []]);

    await start();
    venue.market("BTC").px = 59_000;
    same("one whose price was there by then is made at once", [is(await does(waits({ stopLoss: 57_000 }))), has(), levels()], ["did", 0.00833, [["sl", 57_000]]]);
  },

  "its answer is lost": async () => {
    for (const [name, what] of [["now", long({ takeProfit: 70_000, stopLoss: 60_000 })], ["waiting", waits({ takeProfit: 66_000, stopLoss: 57_000 })]] as const) {
      await start();
      first("order", 1, "lose");
      same(`${name}: it is there once`, [is(await does(what)), name === "now" ? has() : resting().length], ["did", name === "now" ? SIZE : 1]);

      await start();
      first("order", 1, "lose");
      venue.slow = 3;
      same(`${name}: and once, where the exchange is slow to know it`, [is(await does(what)), name === "now" ? has() : resting().length], ["did", name === "now" ? SIZE : 1]);

      await start();
      first("order", 2, "drop");
      same(`${name}: one that never got there is sent again`, [is(await does(what)), name === "now" ? has() : resting().length, orders().length], ["did", name === "now" ? SIZE : 1, 3]);

      await start();
      first("order", 1, { late: 5_000 });
      const late = is(await does(what));
      await clock.on(60_000);
      same(`${name}: one that gets there late is not there twice`, [late, name === "now" ? has() : resting().length], ["did", name === "now" ? SIZE : 1]);

      await start();
      venue.fate = (a) => (a.kind === "order" ? { late: 90_000 } : undefined);
      const never = is(await does(what));
      venue.fate = () => undefined;
      await clock.on(120_000);
      same(`${name}: one that gets there after its time is not taken`, [never, has(), resting().length], ["unsure", 0, 0]);
    }

    await start();
    venue.takes = 0.5;
    first("order", 1, "lose");
    same("a part of it, and no answer: it still has its levels", [is(await does(long({ takeProfit: 70_000, stopLoss: 60_000 }))), has(), levels().length], ["did", 0.00391, 2]);

    await start();
    venue.rests = true;
    first("order", 1, "lose");
    same("one that rests, and no answer: taken off", [is(await does(long())), resting().length], ["nobody", 0]);

    await start();
    venue.refuses = "sl";
    first("order", 1, "lose");
    same("one that would wait without its stop loss, and no answer: taken off", [is(await does(waits({ stopLoss: 57_000 }))), resting().length], ["level", 0]);
  },

  "nobody answers at all": async () => {
    await start();
    first("orderStatus", 1, "drop");
    same("for a moment, and nothing was sent yet: it is begun again", [is(await does(long())), has()], ["did", SIZE]);
    await start();
    venue.takes = 0.5;
    first("frontendOpenOrders", 1, "drop");
    same("for a moment, and it was sent: it still gets its stop loss", [is(await does(long({ takeProfit: 70_000, stopLoss: 60_000 }))), levels().length], ["did", 2]);

    await start();
    const key = await ready();
    const job = given(long(), "ready" in key ? key.ready : "");
    venue.fate = () => "drop";
    same("nothing is known of it", await go(job), { unsure: true });
    venue.fate = () => undefined;
    same("and nothing of it is there", [has(), resting().length], [0, 0]);

    await start();
    const two = await ready();
    const other = given(long({ stopLoss: 60_000 }), "ready" in two ? two.ready : "");
    let gone = false;
    venue.fate = (a) => {
      if (gone) return "drop";
      if (a.kind === "order") return (gone = true), "lose";
    };
    const out = go(other);
    same("it was taken, and then nobody answered", [await out, has()], [{ unsure: true }, SIZE]);
  },

  "the page is opened again in the middle of it": async () => {
    await start();
    const key = await ready();
    const job = given(long({ stopLoss: 60_000 }), "ready" in key ? key.ready : "");
    first("order", 1, "lose");
    venue.slow = 2;
    await go(job);
    phone.told.set(job.action, { unsure: true });
    same("the same one again", [is(await go(anew(job))), has(), levels().length], ["did", SIZE, 1]);

    await start();
    const k = await ready();
    const one = given(long(), "ready" in k ? k.ready : "");
    const [a, b] = await Promise.all([go(one), go(one)]);
    same("asked for twice at once, it is one", [is(a), is(b), has(), orders().length], ["did", "did", SIZE, 1]);
    same("asked for after it was done, it isn't done again", [is(await go(anew(one))), orders().length], ["did", 1]);

    // Nothing is remembered of it, and the key is the same.
    phone.told.clear();
    same("nor where nothing of it is remembered", [is(await go(anew(one))), has()], ["did", SIZE]);
    same("another phone can't do it at all", await go(anew(one), device(model)), { unsure: true });

    await start();
    const there = await gets(long());
    first("order", 1, "lose");
    await go(there);
    phone.told.set(there.action, { unsure: true });
    same("what is there is found, and not sent again", [is(await go(anew(there))), orders().length], ["did", 1]);

    await start();
    const out = await gets(long());
    first("order", 1, "lose");
    venue.slow = 30;
    const before = await go(out);
    venue.market("BTC").px = 70_000;
    same("one that is out, and the price is another one by now: nobody says that it was turned down", [before, await go(anew(out)), has()], [{ unsure: true }, { unsure: true }, SIZE]);
  },

  "the page is closed while it is on its way": async () => {
    await start();
    const job = await gets(long());
    let gone = false;
    venue.fate = (a) => {
      if (a.kind !== "order" || gone) return;
      gone = true;
      void venue.take(a.body); // it has it, and its answer never comes
      return { say: new Promise(() => {}) };
    };
    void go(job);
    while (!gone) await new Promise((done) => setTimeout(done, 1));
    venue.slow = 30;
    venue.market("BTC").px = 70_000;
    // What a browser holds for a page ends with the page.
    const opened = await inATab()(anew(job), phone.approve, { ...phone.around, alone: (_, work) => work() });
    same("nobody says that it was turned down", [opened, has(), orders().length], [{ unsure: true }, SIZE, 1]);
  },

  "in two tabs at once": async () => {
    await start();
    const there = inATab();
    const key = { do: "perp", action: "a", ask: { step: "ready", account: model.address } } as const;
    const [a, b] = await Promise.all([perp(key, phone.approve, phone.around), there(key, phone.approve, phone.around)]);
    same("one key for both", [a, venue.sent("approveAgent").length], [b, 1]);
    const job = given(long(), "ready" in a ? a.ready : "");
    const [c, d] = await Promise.all([go(job), there(job, phone.approve, phone.around)]);
    same("one order, and it was sent once", [is(c), is(d), has(), orders().length], ["did", "did", SIZE, 1]);
  },

  "its clock is wrong": async () => {
    for (const [name, off] of [["five minutes slow", -300_000], ["five minutes fast", 300_000]] as const) {
      await start();
      phone.around.now = () => clock.now() + off;
      first("order", 1, "lose");
      same(`${name}: one that is made now`, [is(await does(long({ takeProfit: 70_000, stopLoss: 60_000 }))), has(), levels().length, orders().length], ["did", SIZE, 2, 1]);
      same(`${name}: its levels are moved`, [is(await does({ act: "levels", coin: "BTC", side: "long", takeProfit: null, stopLoss: 61_000 })), levels()], ["did", [["sl", 61_000]]]);
      same(`${name}: and it is closed`, [is(await does(shut())), has()], ["did", 0]);

      await start();
      phone.around.now = () => clock.now() + off;
      first("order", 1, "drop");
      same(`${name}: one that never got there is sent again`, [is(await does(waits({ stopLoss: 57_000 }))), resting().length, orders().length], ["did", 1, 2]);
    }
  },

  "turned down": async () => {
    await start(40);
    same("there isn't enough", await does(long()).then(is), "money");
    await start();
    same("too much leverage", await does(long({ leverage: 50 })).then(is), "refused");
    await start();
    const key = await ready();
    venue.account(model.address).keys.clear();
    same("the key was taken away", is(await go(given(long(), "ready" in key ? key.ready : ""))), "key");
    await start();
    same("a market that isn't there", is(await does(long({ coin: "NOPE" }))), "refused");
    same("nothing of it was sent", orders().length, 0);
    await start(40);
    const poor = await gets(long());
    const no = await go(poor);
    venue.account(model.address).cash = 500;
    same("once turned down it stays so, whatever there is by now", [no, await go(anew(poor)), has(), orders().length], [no, no, 0, 1]);
    await start();
    first("order", 1, { say: { status: "err", response: "Trading is paused" } });
    same("for a reason nobody knows", is(await does(long())), "refused");
  },

  "the leverage": async () => {
    await start();
    first("updateLeverage", 1, "lose");
    same("its answer is lost", [is(await does(long())), venue.account(model.address).leverage.get("BTC")?.value, has()], ["did", 10, SIZE]);
    await start();
    first("updateLeverage", 2, "drop");
    same("it never got there", [is(await does(long())), venue.account(model.address).leverage.get("BTC")?.value, has()], ["did", 10, SIZE]);
    await start();
    venue.fate = (a) => (a.kind === "updateLeverage" ? { say: { status: "ok", response: { type: "default" } } } : undefined);
    same("it isn't what it says: then nothing is opened", [is(await does(long())), orders().length], ["refused", 0]);
    await start();
    await does(long());
    await does(long());
    same("where it stands already it isn't sent again", venue.sent("updateLeverage").length, 1);
  },

  closing: async () => {
    await start();
    await does(long({ takeProfit: 70_000, stopLoss: 60_000 }));
    same("all of it", [is(await does(shut())), has(), levels()], ["did", 0, []]);

    await start();
    await does(long());
    same("a part, to the very step", [is(await does(shut({ size: "0.00234", usd: 149.76, share: 30 }))), has()], ["did", 0.00547]);

    await start();
    await does(long({ stopLoss: 60_000 }));
    venue.takes = 0.5;
    same("only some of it", [is(await does(shut())), has()], ["did", 0.0039]);

    await start();
    await does(long({ stopLoss: 60_000 }));
    first("order", 1, "lose");
    same("its answer is lost: closed, and its levels are gone", [is(await does(shut())), has(), levels()], ["did", 0, []]);

    await start();
    await does(long());
    first("order", 1, "lose");
    same("a part, and its answer is lost: that part once", [is(await does(shut({ size: "0.00234", usd: 149.76, share: 30 }))), has()], ["did", 0.00547]);

    await start();
    same("nothing is open", is(await does(shut())), "gone");

    await start();
    await does(long());
    venue.market("BTC").px = 50_000;
    same("whatever it has come to", [is(await does(shut())), has()], ["did", 0]);
  },

  "its take profit and stop loss": async () => {
    const set = (takeProfit: number | null, stopLoss: number | null): LevelsAct => ({ act: "levels", coin: "BTC", side: "long", takeProfit, stopLoss });
    await start();
    await does(long());
    same("set", [is(await does(set(70_000, 60_000))), levels()], ["did", [["tp", 70_000], ["sl", 60_000]]]);
    same("one is moved, the other stays", [is(await does(set(70_000, 61_000))), levels()], ["did", [["tp", 70_000], ["sl", 61_000]]]);
    same("one comes off", [is(await does(set(null, 61_000))), levels()], ["did", [["sl", 61_000]]]);
    first("order", 1, "lose");
    same("an answer is lost", [is(await does(set(null, 62_000))), levels()], ["did", [["sl", 62_000]]]);
    first("cancel", 1, "lose");
    same("and when the old one comes off", [is(await does(set(null, 61_500))), levels()], ["did", [["sl", 61_500]]]);
    venue.refuses = "sl";
    same("refused, the one that was there stays", [is(await does(set(null, 62_500))), levels()], ["level", [["sl", 61_500]]]);
    venue.refuses = null;
    same("closed", [is(await does(shut())), has()], ["did", 0]);
    same("nothing is open any more", is(await does(set(70_000, null))), "gone");
    await start();
    await does(long({ side: "short", worst: 64_000 * 0.96, stopLoss: 68_000 }));
    same("what is open there goes the other way by now: it isn't touched", [is(await does(set(70_000, 60_000))), levels()], ["gone", [["sl", 68_000]]]);
  },

  "calling one off": async () => {
    await start();
    await does(waits({ stopLoss: 57_000 }));
    const resting_ = () => venue.resting(model.address)[0].oid;
    const call = (o: Partial<CancelAct> = {}): CancelAct => ({ act: "cancel", coin: "BTC", side: "long", order: resting_(), takeProfit: null, stopLoss: null, ...o });
    const off = call({ stopLoss: 57_000 });
    first("cancel", 1, "lose");
    same("its answer is lost, and it is off", [is(await does(off)), resting()], ["did", []]);
    same("off already", is(await does(off)), "did");
    same("one that never was", is(await does({ ...off, order: 1 })), "gone");

    await start();
    await does(waits());
    const order = resting_();
    first("cancel", 1, "drop");
    same("it never got there", [is(await does({ ...off, order })), resting()], ["did", []]);

    /** Half of one is open by now, which was to have both. */
    const half = async (o: Partial<OpenAct> = {}) => {
      await start();
      await does(waits({ takeProfit: 66_000, stopLoss: 57_000, ...o }));
      venue.takes = 0.5;
      venue.moves("BTC", o.side === "short" ? 60_100 : 59_900);
      venue.takes = 1;
    };
    const both = { takeProfit: 66_000, stopLoss: 57_000 };
    await half();
    same("half of it is open, and had neither", [has() > 0, levels()], [true, []]);
    same("called off, that half gets both", [is(await does(call(both))), resting(), levels()], ["did", [], [["tp", 66_000], ["sl", 57_000]]]);
    await half();
    first("order", 2, "drop");
    same("also where the exchange was silent at first", [is(await does(call(both))), levels()], ["did", [["tp", 66_000], ["sl", 57_000]]]);
    await half();
    await does({ act: "levels", coin: "BTC", side: "long", takeProfit: null, stopLoss: 55_000 });
    same("a stop loss that stands there stays", [is(await does(call(both))), levels()], ["did", [["tp", 66_000], ["sl", 55_000]]]);
    await half({ takeProfit: null, stopLoss: null });
    same("one that was to have none gets none", [is(await does(call())), levels()], ["did", []]);
    await half();
    const late = call(both);
    await does(shut());
    same("nothing is open any more: nothing is set", [is(await does(late)), has(), levels()], ["did", 0, []]);
    await half();
    const gets_ = call(both);
    venue.refuses = "sl";
    same("refused: it is off all the same", [is(await does(gets_)), resting(), levels()], ["did", [], [["tp", 66_000]]]);
    await start();
    await does(waits(both));
    const filled = call(both);
    venue.moves("BTC", 59_900);
    same("all of it was traded first: the exchange has set both itself", [is(await does(filled)), levels(), venue.sent("order").length], ["did", [["tp", 66_000], ["sl", 57_000]], 1]);
  },

  "dollars in and back": async () => {
    await start(0);
    const person = wallet();
    venue.fund(person.address, 200);
    const sign = (o: { way: MoveWay; amount: string | null }) =>
      o.way === "in" ? signMove({ from: person.address, to: model.address, amount: o.amount }, person.sign) : signMove({ from: model.address, to: person.address, amount: o.amount }, model.sign);
    const slide = (way: MoveWay, amount: string | null) => move({ way, account: model.address, amount }, sign, phone.around);
    const cash = (w: Wallet) => venue.accounts.get(w.address)?.cash ?? null;

    same("one dollar doesn't open an account", [await slide("in", "1"), cash(person)], [{ not: MOVE_SAY.opening }, 200]);
    same("fifty do, and one of them stays there", [await slide("in", "50"), cash(person), cash(model)], [{ way: "in", usd: 50 }, 150, 49]);
    same("the next fifty are fifty", [await slide("in", "50"), cash(model)], [{ way: "in", usd: 50 }, 99]);
    same("more than there is", [await slide("in", "500"), cash(person)], [{ not: MOVE_SAY.tooMuch }, 100]);
    for (const no of ["0", "-5", "abc", "1e3", ""]) same(`"${no}" is no amount`, [await slide("in", no), cash(person)], [{ not: MOVE_SAY.tooMuch }, 100]);

    same("slid twice at once, it is one", [await Promise.all([slide("in", "10"), slide("in", "10")]), cash(person), cash(model)], [[{ way: "in", usd: 10 }, { way: "in", usd: 10 }], 90, 109]);
    same("and it goes back", [await slide("out", "10"), cash(person), cash(model)], [{ way: "out", usd: 10 }, 100, 99]);

    first("usdSend", 1, "lose");
    same("an answer is lost: moved once", [await slide("in", "10"), cash(person), cash(model)], [{ way: "in", usd: 10 }, 90, 109]);
    first("usdSend", 2, "drop");
    same("it never got there: sent again, once", [await slide("in", "10"), cash(person), cash(model)], [{ way: "in", usd: 10 }, 80, 119]);

    let down: Fate | null = "lose";
    venue.fate = (a) => (a.kind === "usdSend" && down ? down : undefined);
    same("nobody answers for a while", await slide("in", "20"), { not: MOVE_SAY.noAnswer });
    down = null;
    const second = wallet();
    venue.fund(second.address, 0);
    same("one for another model goes through meanwhile", [await move({ way: "in", account: second.address, amount: "1" }, () => signMove({ from: person.address, to: second.address, amount: "1" }, person.sign), phone.around), cash(second)], [{ way: "in", usd: 1 }, 1]);
    venue.account(person.address).cash += 1;
    same("it had arrived, and something else is wanted now: that goes", [await slide("in", "35"), cash(person), cash(model)], [{ way: "in", usd: 35 }, 25, 174]);
    same("all of it back", [await slide("out", null), cash(person), cash(model)], [{ way: "out", usd: 174 }, 199, 0]);
    same("nothing is left to go back", await slide("out", null), { not: MOVE_SAY.tooMuch });

    // The page is opened again before there was an answer.
    const then = (way: MoveWay, amount: string | null) => again().move({ way, account: model.address, amount }, sign, phone.around);
    const unheard = async (what: Fate, way: MoveWay, amount: string) => {
      venue.fate = (a) => (a.kind === "usdSend" ? what : undefined);
      same(`${way} ${amount}, ${String(what)}: no answer`, await slide(way, amount), { not: MOVE_SAY.noAnswer });
      venue.fate = () => undefined;
    };
    const told = (is: unknown) => String((is as { not?: string }).not).replace(/at \d{1,2}:\d\d [AP]M/, "then");
    await unheard("lose", "in", "50");
    same("it had arrived, and the same is slid: he says so, and nothing is moved", [told(await then("in", "50")), cash(person), cash(model)], ["You added $50 then. Slide again.", 149, 50]);
    same("slid again it is another one", [await then("in", "50"), cash(person), cash(model)], [{ way: "in", usd: 50 }, 99, 100]);
    await unheard("drop", "in", "10");
    same("it never got there, and the same is slid: it goes, once", [await then("in", "10"), cash(person), cash(model)], [{ way: "in", usd: 10 }, 89, 110]);
    await unheard("drop", "in", "5");
    same("it never got there, and something else is slid: he says what was moved", [told(await then("out", "30")), cash(person), cash(model)], ["You added $5 then. Slide again.", 84, 115]);
    same("and then that goes", [await then("out", "30"), cash(person), cash(model)], [{ way: "out", usd: 30 }, 114, 85]);
    await unheard("lose", "out", "20");
    same("the same the other way round", [told(await then("out", "20")), cash(person), cash(model)], ["You withdrew $20 then. Slide again.", 134, 65]);
    await unheard("drop", "in", "100");
    venue.account(person.address).cash = 40;
    same("there isn't enough for it any more: then the new one goes", [await then("in", "15"), cash(person), cash(model)], [{ way: "in", usd: 15 }, 25, 80]);
    await unheard("drop", "in", "5");
    first("usdSend", 1, { say: { status: "err", response: "Too many requests" } });
    same("the exchange is too busy to say: nothing else goes before that is known", [await then("out", "5"), cash(person), cash(model)], [{ not: MOVE_SAY.notNow }, 25, 80]);
    same("it is still the next one's", [told(await then("out", "5")), cash(person), cash(model)], ["You added $5 then. Slide again.", 20, 85]);
    await unheard("drop", "in", "5");
    await clock.on(11 * 60_000);
    first("usdSend", 1, { say: { status: "err", response: "Nobody knows why" } });
    same("a while later that is its last word", [await then("out", "5"), cash(person), cash(model)], [{ way: "out", usd: 5 }, 25, 80]);
    await unheard("drop", "in", "5");
    await clock.on(25 * 3_600_000);
    same("a day later nothing can come of it", [await then("out", "5"), cash(person), cash(model), phone.moves.size], [{ way: "out", usd: 5 }, 30, 75, 0]);
    for (const [what, odd] of [["nonsense", 7], ["half of one", { way: "in", amount: "5" }], ["one with another amount in it", null]] as const) {
      await unheard("drop", "in", "5");
      const kept = phone.moves.get(model.address)!;
      phone.moves.set(model.address, (odd ?? { ...kept, signed: { ...kept.signed, action: { ...kept.signed.action, amount: "25" } } }) as never);
      const had = [cash(person)!, cash(model)!];
      const sent = venue.sent("usdSend").length;
      same(`${what} was kept: it is thrown away`, [await then("out", "1"), cash(person), cash(model), venue.sent("usdSend").length - sent], [{ way: "out", usd: 1 }, had[0] + 1, had[1] - 1, 1]);
    }
    const [mine, its] = [cash(person)!, cash(model)!];
    const other_ = again().move;
    await Promise.all([slide("in", "3"), other_({ way: "in", account: model.address, amount: "4" }, sign, phone.around)]);
    same("in two tabs at once each is its own", [cash(person), cash(model)], [mine - 7, its + 7]);
    venue.fate = (a) => (a.kind === "usdSend" ? "lose" : undefined);
    const no = { not: MOVE_SAY.noAnswer };
    same("and nothing else goes as long as nobody has answered the first", [await Promise.all([slide("in", "3"), again().move({ way: "in", account: model.address, amount: "4" }, sign, phone.around)]), cash(person)], [[no, no], mine - 10]);
    venue.fate = () => undefined;
    same("which is ended first", [await then("in", "4"), cash(person), cash(model), phone.moves.size], [{ way: "in", usd: 4 }, mine - 14, its + 14, 0]);

    const other = wallet();
    venue.fund(other.address, 50);
    venue.account(person.address).cash = 199;
    same("signed by somebody else it isn't sent", [await move({ way: "in", account: model.address, amount: "5" }, () => signMove({ from: person.address, to: model.address, amount: "5" }, other.sign), phone.around), cash(person)], [{ not: MOVE_SAY.notNow }, 199]);
    const swapped = await signMove({ from: person.address, to: model.address, amount: "5" }, person.sign);
    same("nor with another address in it", [await move({ way: "in", account: model.address, amount: "5" }, async () => ({ ...swapped, action: { ...swapped.action, destination: other.address } }), phone.around), cash(other)], [{ not: MOVE_SAY.notNow }, 50]);
    same("and it is never built for one wallet alone", (() => {
      try {
        return buildMove({ from: person.address, to: person.address, withdrawable: "5", amount: "1" });
      } catch (e) {
        return (e as Error).message;
      }
    })(), "Refused to sign: these are not two wallets.");
  },

  "what a wallet signs for dollars that move": async () => {
    const [from, to, other] = [wallet(), wallet(), wallet()];
    const ends = { from: from.address, to: to.address, withdrawable: "100" };
    const why = async (work: () => unknown): Promise<string> => {
      try {
        await work();
        return "fine";
      } catch (e) {
        return (e as Error).message.replace("Refused to sign: ", "");
      }
    };
    /** One as it is built, with something else in it, in what is signed and in what is posted. */
    const with_ = (change: (t: MoveTypedData, a: MoveAction) => unknown) =>
      why(() => {
        const { action, typedData } = buildMove({ ...ends, amount: "25" });
        change(typedData, action);
        assertMove(typedData, action, ends);
      });
    const both = (field: "destination" | "amount" | "time" | "hyperliquidChain", value: unknown) => with_((t, a) => Object.assign(t.message, { [field]: value }) && Object.assign(a, { [field]: value }));
    const day = 86_400_000;

    same("as it is built", await with_(() => {}), "fine");
    same("to another wallet", await both("destination", other.address), "it goes to another wallet.");
    same("on another network", await both("hyperliquidChain", "Mainnet"), "hyperliquidChain must be Testnet.");
    same("more than is free", await both("amount", "100.01"), "it is more than is free.");
    for (const no of ["0", "-1", "1e3", " 5", "05"]) same(`"${no}" dollars`, await both("amount", no), "the amount is not a plain dollar figure.");
    same("at another time", [await both("time", clock.now() - 3 * day), await both("time", clock.now() + 2 * day), await both("time", "now")], Array(3).fill("the time is not a current time."));
    same("something else than a transfer", await with_((t) => Object.assign(t, { primaryType: "HyperliquidTransaction:Withdraw" })), "only a transfer can be signed here.");
    same("for another app", await with_((t) => Object.assign(t.domain, { name: "Exchange" })), "wrong domain.");
    same("on another chain", await with_((t) => Object.assign(t.domain, { chainId: 1 })), "wrong domain.");
    same("with a field that nobody knows", [await with_((t) => Object.assign(t.message, { fee: "1" })), await with_((t) => Object.assign(t, { note: 1 })), await with_((t) => Object.assign(t.domain, { salt: "0x0" })), await with_((t) => t.types[t.primaryType].push({ name: "fee", type: "string" }))], ["unexpected message fields.", "unexpected typed-data fields.", "unexpected domain fields.", "unexpected types."]);
    same("and something else posted than signed", [await with_((_, a) => Object.assign(a, { amount: "26" })), await with_((_, a) => Object.assign(a, { destination: other.address })), await with_((_, a) => Object.assign(a, { type: "withdraw3" })), await with_((_, a) => Object.assign(a, { fee: "1" }))], Array(4).fill("the action does not match what is signed."));

    venue.fresh();
    venue.fund(from.address, 100);
    const signed = await signMove({ from: from.address, to: to.address, amount: "25" }, from.sign);
    same("signed, it can be posted", await why(() => assertPostable(signed)), "fine");
    same("but not with another number", await why(() => assertPostable({ ...signed, nonce: signed.nonce + 1 })), "the number must be the time that is signed.");
    check("nor in somebody else's name", (await why(() => assertPostable({ ...signed, from: other.address }))) !== "fine");
    check("nor with another amount in it", (await why(() => assertPostable({ ...signed, action: { ...signed.action, amount: "26" } }))) !== "fine");
  },

  "nobody else was asked": () => same("but the exchange", strays, []),
});
