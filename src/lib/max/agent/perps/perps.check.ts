// A model's perps from the first word to the last: what it asks for, what is read back, the
// yes, the phone, and what Max says came of it. On a pretend exchange (stage.ts), a pretend
// database and the real records (../stage.ts). Everything between the server and the phone goes
// through JSON, as it does in the app.
//
//   tsx --tsconfig tsconfig.json src/lib/max/agent/perps/perps.check.ts

import { getAddress } from "viem";
import { check, clock, device, plugIn, run, same, strays, venue, wallet, type Asked, type Device, type Fate, type Wallet } from "./stage";
import { chain, raise } from "@/lib/execution/solana/stage";
import { app, db, fuelled, load, MAIN, make, ME, RULES, start as begin, type Row } from "../stage";
import { perp, slide, type Purses } from "./hand";
import type { PerpMoved } from "./carry";
import type { PerpWho, Ready } from "./plan";
import { signMove } from "./send";
import type { AgentAction, Plan } from "../store";
import type { PerpDone, PerpJob } from "./types";
import { dollars } from "../words";

// Theirs stood itself in front of ours when it was loaded.
plugIn(globalThis.fetch);

const tools = () => load("@/lib/max/agent/perps/tools") as typeof import("./tools");
const plan = () => load("@/lib/max/agent/perps/plan") as typeof import("./plan");
const carry = () => load("@/lib/max/agent/perps/carry") as typeof import("./carry");
const books = () => load("@/lib/max/agent/perps/book") as typeof import("./book");
const giving = () => load("@/lib/max/agent/perps/give") as typeof import("./give");
const store = () => load("@/lib/max/agent/store") as typeof import("../store");

let model: Wallet;
let phone: Device;
let waiting: AgentAction | null = null;
const sent = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** A model with so many dollars in its perps account, and a phone. */
async function start(usd: number | null = 500, rules: object | null = { ...RULES, positionUsd: 200, dayLossUsd: 50, can: ["tokens", "stocks", "perps"] }) {
  venue.fresh();
  await clock.on(120_000);
  await begin(fuelled(100), { rules });
  plugIn(others);
  model = wallet();
  phone = device(model);
  waiting = null;
  await make.agentWallet.updateMany({ where: {}, data: { evm: usd === null ? null : model.address } });
  if (usd === null) return;
  if (usd > 0) venue.fund(model.address, usd);
}
const others = globalThis.fetch;
const who = async (o: Partial<PerpWho> = {}): Promise<PerpWho> => ({ userId: ME, model: "claude", wallet: (await store().walletOf(ME, "claude"))!, perpsHere: true, ...o });

async function readBack(is: Ready): Promise<string> {
  waiting = await store().propose({ userId: ME, model: "claude", title: is.title, card: { ...is.card, said: is.said }, plan: is.plan as unknown as Plan, until: new Date(clock.now() + 60_000) });
  return is.said;
}
/** They ask, and the model calls for it. What Max says to it. */
async function ask(name: string, input: object, o: Partial<PerpWho> = {}): Promise<string> {
  const is = sent(await tools().runPerp(await who(o), name, input));
  return "back" in is ? is.back : typeof is.is === "string" ? is.is : readBack(is.is);
}
/** Calling one off is asked for like an order of any other kind (../act.ts, callOff). */
async function calls(ask: { id: string }): Promise<string> {
  const is = sent(await plan().planCancel(await who(), ask));
  return typeof is === "string" ? is : readBack(is);
}
const NULLS = { leverage: null, price: null, move_percent: null, take_profit_price: null, take_profit_percent: null, stop_loss_price: null, stop_loss_percent: null };
const wants = (o: object = {}, w: Partial<PerpWho> = {}) => ask("propose_perp", { address: "perp:BTC", side: "long", usd: 50, ...NULLS, leverage: 10, ...o }, w);
const shuts = (o: object = {}) => ask("propose_perp_close", { address: "perp:BTC", percent: 100, usd: null, ...o });
const sets = (o: object = {}) => ask("propose_perp_levels", { address: "perp:BTC", ...NULLS, take_profit_off: null, stop_loss_off: null, ...o });

const actions = () => db.rows("agentAction") as Row[];
const last = (): Row => actions().at(-1)!;
const fresh = async (a: { id: string }) => (await store().actionOf(ME, a.id))!;

/** "Confirm." Nothing is done yet: this is the job the phone gets, or what he says instead. */
async function yes(o: Partial<PerpWho> = {}): Promise<PerpMoved | string> {
  const a = waiting!;
  const it = a.plan as unknown as Parameters<ReturnType<typeof plan>["again"]>[1];
  const no = await plan().again(await who(o), it);
  if (typeof no === "string") {
    await store().letGo(a, "cancelled");
    return no;
  }
  if (no) return `The price moved. ${await readBack(no)}`;
  if ((await store().claim(a)) !== "claimed") return "not claimed";
  return carry().startPerp(await fresh(a));
}
const does = (job: PerpJob, on = phone): Promise<PerpDone> => perp(sent(job), on.approve, on.around);
const hands = async (a: { id: string }, said: PerpDone) => carry().takePerp(await fresh(a), sent(said));
const looks = async (a: { id: string }) => carry().lookPerp(await fresh(a));
/** The phone goes on until there is no more of it, as the drawer does. */
async function follow(first: PerpMoved, on = phone): Promise<string[]> {
  const said: string[] = [];
  let now = first;
  for (let turn = 0; turn < 60 && now.action.state === "working"; turn++) {
    if (!now.job) await clock.on(2_000);
    now = now.job ? await hands(now.action, await does(now.job, on)) : await looks(now.action);
    if (now.said) said.push(now.said);
  }
  return said;
}
/** "Confirm", and everything after it: what he says at the end. */
async function confirm(on = phone): Promise<string> {
  const is = await yes();
  return typeof is === "string" ? is : (await follow(is, on)).join(" | ");
}

const has = (coin = "BTC") => venue.account(model.address).open.get(coin)?.szi ?? 0;
const resting = () => venue.resting(model.address).map((o) => [o.coin, o.px, o.of]);
const book = async () => (await books().readBook(await who().then((w) => w.wallet), { since: clock.now() }))!;
const orders = () => venue.sent("order").filter((a) => a.body.action.grouping !== "positionTpsl");
const first = (kind: string, times: number, fate: Fate) => {
  let left = times;
  venue.fate = (a: Asked) => (a.kind === kind && left-- > 0 ? fate : undefined);
};
const SIZE = 0.00781;

void raise().then(() => run({
  "which market": async () => {
    await start();
    for (const said of ["perp:BTC", "BTC", "btc", "bitcoin", "BTC-PERP"]) check(`${said} is Bitcoin`, (await wants({ address: said })).startsWith("Going 10x long on Bitcoin with $50"), said);
    same("one that is traded by the thousand", await wants({ address: "perp:kPEPE", leverage: 5 }), "Going 5x long on Pepe with $50, at about $0.01.");
    same("one of another venue is listed like the rest, and is no namesake's", [await wants({ address: "perp:xyz:NVDA" }), await wants({ address: "xyz:BTC" })], ["I can't trade Nvidia perps right now.", "I can't trade BTC perps right now."]);
    await start();
    venue.fate = () => "drop";
    same("and none is opened blind", await wants(), "I can't see the perps prices right now. Nothing was done. Try again in a moment.");
  },

  "what a model sends is text from outside": async () => {
    await start();
    for (const bad of [{ usd: -5 }, { usd: "50" }, { side: "up" }, { leverage: -2 }, { price: 0 }, { move_percent: -100 }, { address: "" }, { take_profit_price: Infinity }]) check(`${JSON.stringify(bad)} is not understood`, (await wants(bad)).startsWith("That call was not understood"), null);
    same("a market nobody has", await wants({ address: "NOPE" }), "I can't find NOPE among the perps.");
    same("none that only looks alike", await wants({ address: "BT" }), "I can't find BT among the perps.");
    same("half a leverage", await wants({ leverage: 2.5 }), "The leverage has to be a whole number, like 5x.");
    same("without a wallet", await tools().runPerp(null, "propose_perp", { address: "perp:BTC", side: "long", usd: 50, ...NULLS }), { is: "I don't have a wallet yet. Open my card at the top and set it up." });
    check("its tools are the ones there are shapes for", tools().PERP_ASK.every((t) => tools().isPerpTool(t.name)) && !tools().isPerpTool("toString") && !tools().isPerpTool("propose_buy"), null);
    for (const t of tools().PERP_ASK) same(`${t.name}: everything is asked for, as both makers want it`, [t.parameters.required, t.parameters.additionalProperties], [Object.keys(t.parameters.properties), false]);
    same("nothing was read back", actions().length, 0);
  },

  "one that waits for its price": async () => {
    await start();
    same("it is read back", await wants({ price: 60_000, take_profit_percent: 100, stop_loss_price: 57_000 }), "If Bitcoin falls to $60,000, I go 10x long with $50. I take profit at $66,000 and stop at $57,000.");
    same("its card", [last().title, last().card.lines.map((l: Row) => `${l.name}: ${l.value}`), last().card.coin], ["10x long BTC at $60,000", ["You put in: $50", "Size: $500", "Liquidation: About $54,700", "Take profit: $66,000", "Stop loss: $57,000"], { symbol: "BTC", name: "Bitcoin", imageUrl: "/api/perps/logo/BTC", chain: "perp", address: "BTC" }]);
    same("said yes to", await confirm(), "Done. It waits for $60,000.");
    same("it is there, once, with its levels", [resting(), orders().length], [[["BTC", 60_000, 0.00833]], 1]);
    same("and the action knows its number", [last().state, last().txId], ["done", String(venue.resting(model.address)[0].oid)]);

    const b = await book();
    same("the account as it is", [b.value, b.open.length, Math.round(b.free)], [500, 0, 450]);
    same("what waits, as it is listed", books().waitsOf(b), [{ id: last().id, coin: { symbol: "BTC", name: "Bitcoin", imageUrl: "/api/perps/logo/BTC", chain: "perp", address: "BTC" }, what: "10x long, $50", when: "At $60,000", usd: 50 }]);
    same("with the levels it brings", [b.waiting[0].takeProfit, b.waiting[0].stopLoss], [66_000, 57_000]);
    same("for the model", tools().perpNotes(b, true), ["Your perps account, which is apart from your wallet: $500 in all, $450 of it free to trade with.", "Nothing is open there.", `Waiting there: 10x long on Bitcoin, address perp:BTC, at $60,000 with $50, take profit $66,000, stop loss $57,000, id ${last().id}.`]);

    // The phone is in a pocket.
    venue.moves("BTC", 59_900);
    const then = await book();
    same("it fills by itself", [then.open.map((p) => [p.side, p.leverage, p.entry, p.takeProfit, p.stopLoss]), then.waiting.length], [[["long", 10, 60_000, 66_000, 57_000]], 0]);
    same("as it is listed then", books().heldOf(then).map((h) => [h.symbol, h.units, h.perp]), [["BTC", 0.00833, { side: "long", leverage: 10 }]]);
    same("it isn't waiting any more", await calls({ id: last().id }), "That one isn't waiting any more.");
  },

  "a price as a move": async () => {
    await start();
    same("it falls ten percent", await wants({ move_percent: -10 }), "If Bitcoin falls to $57,600, I go 10x long with $50.");
    same("a short waits for more", await wants({ side: "short", move_percent: 5, stop_loss_percent: 50 }), "If Bitcoin rises to $67,200, I go 10x short with $50. I stop at $70,560.");
    same("a long can't", await wants({ price: 70_000 }), "Before a long I can only wait for Bitcoin to fall. It's at $64,000 now.");
    same("nor a short for less", await wants({ side: "short", price: 60_000 }), "Before a short I can only wait for Bitcoin to rise. It's at $64,000 now.");
    same("one that was misheard", await wants({ price: 6_000 }), "That's too far from what Bitcoin costs now, $64,000.");
    same("counted by the thousand", await wants({ address: "PEPE", price: 0.000009, leverage: 5 }), "If Pepe falls to $0.009, I go 5x long with $50.");
  },

  "one that is made now": async () => {
    await start();
    same("it is read back", await wants({ take_profit_price: 70_000, stop_loss_price: 60_000 }), "Going 10x long on Bitcoin with $50, at about $64,000. I take profit at $70,000 and stop at $60,000.");
    same("and it is made", await confirm(), "Done. I'm 10x long on Bitcoin with $50, from $64,000.");
    same("once", [has(), orders().length], [SIZE, 1]);
    same("a day so far is what it cost", Number((await book()).todayUsd.toFixed(3)), -0.475);

    same("the other way isn't opened on top of it", await wants({ side: "short" }), "There's a long open on Bitcoin. That one has to be closed first.");
    same("nor with another leverage", await wants({ leverage: 5 }), "What I have on Bitcoin is at 10x, so this has to be at 10x as well.");
    same("said nothing, it is the one that stands", await wants({ leverage: null, usd: 20 }), "Going 10x long on Bitcoin with $20, at about $64,000.");
    same("and on another market, one", await wants({ address: "ETH", leverage: null, usd: 20 }), "Going 1x long on Ethereum with $19.80, at about $3,000.");

    await start();
    await wants({ price: 60_000 });
    await confirm();
    await clock.on(5_000);
    same("what waits there counts like what is open: the other way", await wants({ side: "short", price: 70_000 }), "There's a long waiting on Bitcoin. That one has to be called off first.");
    same("another leverage", await wants({ leverage: 5, price: 59_000 }), "What I have on Bitcoin is at 10x, so this has to be at 10x as well.");
  },

  "a take profit or a stop loss that can't be": async () => {
    await start();
    same("a profit below the price", await wants({ take_profit_price: 60_000 }), "On a long, the take profit has to be above $64,000.");
    same("a stop above it", await wants({ stop_loss_price: 65_000 }), "On a long, the stop loss has to be below $64,000.");
    same("for a short it is the other way", await wants({ side: "short", take_profit_price: 65_000 }), "On a short, the take profit has to be below $64,000.");
    same("one that waits is held against the price it waits for", await wants({ price: 60_000, stop_loss_price: 61_000 }), "On a long, the stop loss has to be below $60,000.");
    same("a stop where it would all be gone already", await wants({ stop_loss_price: 50_000 }), "It would all be gone at about $58,300 already, before that stop loss. Pick one closer to the price.");
    same("nothing was read back", actions().length, 0);
  },

  "what it may": async () => {
    await start();
    same("too little", await wants({ usd: 1, leverage: 5 }), "The least I can put in there at 5x is $2.18.");
    same("more than the market has", await wants({ address: "SOL", leverage: 20 }), "10x is the most there is on Solana.");
    venue.market("BTC").maxLeverage = 50;
    await clock.on(300_000);
    same("more than the app ever takes", await wants({ leverage: 45 }), "40x is the most there is on Bitcoin.");
    await start();
    same("over the most in one position", await wants({ usd: 250 }), "That's over your $200 a position.");
    await wants({ usd: 150, price: 60_000 });
    await confirm();
    same("what waits counts with it", await wants({ usd: 60, price: 61_000 }), "That's over your $200 a position. I already have $150 in Bitcoin.");
    same("another market has its own", (await wants({ address: "ETH", usd: 60 })).slice(0, 25), "Going 10x long on Ethereum".slice(0, 25));
    same("and its money is set aside", await wants({ address: "SOL", usd: 200, leverage: 1 }), "Going 1x long on Solana with $200, at about $150.");
    venue.account(model.address).cash = 250;
    await clock.on(5_000);
    same("there isn't enough free", await wants({ address: "SOL", usd: 180, leverage: 10 }), "There's only $100 free in my perps account, and an order costs a little of it. The most I can put in is $99.05.");
    venue.account(model.address).cash = 150.5;
    await clock.on(5_000);
    same("there is hardly any", await wants({ address: "SOL", usd: 20, leverage: 1 }), "There's only $0.50 free in my perps account. Add some on my card at the top.");

    await start();
    await wants({ usd: 150 });
    await confirm();
    await clock.on(5_000);
    same("what is open counts like what waits", await wants({ usd: 60 }), "That's over your $200 a position. I already have $149.95 in Bitcoin.");

    await start(0);
    same("nothing in it", await wants(), "There's no money in my perps account yet. Add some on my card at the top.");
    await start(null);
    same("no account", await wants(), "There's no money in my perps account yet. Add some on my card at the top.");
    await start(500, RULES);
    same("it wasn't allowed to", await wants(), "I'm not allowed to trade perps. Say let you trade perps, and I will.");
    await start(500, null);
    same("no rules yet", await wants(), "I don't have a wallet yet. Open my card at the top and set it up.");
    await start();
    same("not where they are", await wants({}, { perpsHere: false }), "Perps can't be traded where you are.");
    await store().savePause(ME, "claude", true);
    same("paused", await wants(), "I'm paused. Say start, and I'll trade again.");
    await start();
    first("clearinghouseState", 9, "drop");
    same("it can't be read: then nothing is opened", await wants(), "I can't check my perps account right now. Nothing was done. Try again in a moment.");
    await start();
    chain.down = "getBalance";
    same("nor when nobody knows how the day went with his coins", await wants(), "I can't check my perps account right now. Nothing was done. Try again in a moment.");
    chain.down = null;
  },

  "the most lost in a day": async () => {
    await start();
    await wants({ usd: 100 });
    await confirm();
    venue.moves("BTC", 60_900);
    same("down 48, and 50 is the most", (await wants({ address: "ETH" })).slice(0, 5), "Going");
    venue.moves("BTC", 60_700);
    await clock.on(5_000);
    same("down more than that, by what is open", await wants({ address: "ETH" }), "I'm down $52.49 today, and $50 is the most I may lose in a day. I can close what's open, but I won't open anything until tomorrow.");
    same("it can be closed all the same", await shuts(), "Closing your Bitcoin long. About $48.42 comes back.");
    same("and is", await confirm(), "Done. It's closed at $60,700, down $52.44.");
    await clock.on(5_000);
    check("what was closed counts as well", (await wants({ address: "ETH" })).startsWith("I'm down $53.3"), await wants({ address: "ETH" }));
    await clock.on(24 * 3_600_000);
    same("and a day later it doesn't", (await wants({ address: "ETH" })).slice(0, 5), "Going");

    // Bought for 60 dollars and sold for so many.
    const coins = async (usd: number) => {
      const did = { userId: ME, model: "claude", state: "done", yesAt: new Date(clock.now() - 3_000), coin: "a coin", units: "1000", title: "", card: {}, plan: {}, until: new Date() };
      await make.agentAction.create({ data: { ...did, kind: "buy", usdMicro: 60_000_000n, endedAt: new Date(clock.now() - 2_000) } });
      await make.agentAction.create({ data: { ...did, kind: "sell", usdMicro: BigInt(usd * 1e6), endedAt: new Date(clock.now() - 1_000) } });
    };
    await start();
    await coins(5);
    same("what he lost on coins counts for his perps", await wants(), "I'm down $55 today, and $50 is the most I may lose in a day. I can close what's open, but I won't open anything until tomorrow.");
    await start();
    await coins(15);
    await wants({ usd: 20 });
    await confirm();
    venue.moves("BTC", 62_000);
    await clock.on(5_000);
    check("and the two are added up", (await wants({ address: "ETH" })).startsWith("I'm down $51.4"), await wants({ address: "ETH" }));
  },

  "the yes comes later": async () => {
    await start();
    await wants();
    venue.market("BTC").px = 64_900;
    await clock.on(6_000);
    same("1.4% more: it is read back again", await yes(), "The price moved. Going 10x long on Bitcoin with $50, at about $64,900.");
    same("and that one goes", await confirm(), "Done. I'm 10x long on Bitcoin with $50, from $64,900.");
    await start();
    await wants();
    venue.market("BTC").px = 62_000;
    await clock.on(6_000);
    same("one that got cheaper goes as it is", await confirm(), "Done. I'm 10x long on Bitcoin with $50, from $62,000.");
    await start();
    await wants({ price: 60_000, stop_loss_price: 57_000 });
    venue.market("BTC").px = 59_000;
    await clock.on(6_000);
    same("the price was there by then: made at once", await confirm(), "Done. I'm 10x long on Bitcoin with $50, from $59,000.");
    same("with its stop loss", venue.levels(model.address), [["sl", 57_000]]);
    await start();
    await wants();
    venue.account(model.address).cash = 20;
    await clock.on(6_000);
    same("the money is gone", await yes(), "There's only $20 free in my perps account, and an order costs a little of it. The most I can put in is $19.81.");
    same("and it waits no longer", last().state, "cancelled");
    await start();
    await wants();
    const is = (await yes()) as PerpMoved;
    await store().savePause(ME, "claude", true);
    same("paused before the phone had it", [await follow(is), orders().length], [["I'm paused, so nothing was traded."], 0]);
    await start();
    await wants();
    const two = (await yes()) as PerpMoved;
    venue.market("BTC").px = 67_000;
    same("the price ran away after the yes", [await follow(two), has(), orders().length], [["The price moved too far while I was at it. Nothing was traded."], 0, 0]);
    await start();
    await wants({ side: "short" });
    const three = (await yes()) as PerpMoved;
    venue.market("BTC").px = 61_000;
    same("for a short, down", [await follow(three), has(), orders().length], [["The price moved too far while I was at it. Nothing was traded."], 0, 0]);
  },

  closing: async () => {
    await start();
    await wants({ usd: 100 });
    await confirm();
    venue.moves("BTC", 70_400);
    await clock.on(5_000);
    same("half of it", await shuts({ percent: 50 }), "Closing half of your Bitcoin long. About $99.96 comes back.");
    same("and is", await confirm(), "Done. Half of it is closed at $70,400, up $49.46.");
    same("the other half is there", has(), 0.00781);
    await clock.on(5_000);
    same("so many dollars of it", await shuts({ percent: null, usd: 110 }), "Closing 20% of your Bitcoin long. About $19.96 comes back.");
    same("a part that is too small", await shuts({ percent: 1 }), "The smallest part I can close is $10.30 of it, unless it's all of it. It's $549.82 in all.");
    await store().savePause(ME, "claude", true);
    await shuts();
    same("the rest, while he is paused", await confirm(), "Done. It's closed at $70,400, up $49.46.");
    await clock.on(5_000);
    same("nothing is left", await shuts(), "I have nothing open on Bitcoin.");

    await start();
    await wants({ price: 60_000 });
    await confirm();
    same("one that only waits can't be closed", await shuts(), "Nothing is open on Bitcoin. What I have there still waits for its price.");

    await start();
    await wants({ stop_loss_price: 60_000 });
    await confirm();
    venue.takes = 0.5;
    await clock.on(5_000);
    await shuts();
    same("only some of it goes", await confirm(), "Done. Only some of it closed at $64,000, down $0.23. Say it again for the rest.");
    venue.moves("BTC", 59_000);
    await clock.on(5_000);
    await start();
    await wants({ stop_loss_price: 60_000 });
    await confirm();
    await clock.on(5_000);
    await shuts();
    venue.moves("BTC", 59_000);
    await clock.on(5_000);
    same("its stop loss was faster", await yes(), "I have nothing open on Bitcoin any more.");

    await start();
    await wants();
    await confirm();
    await clock.on(600_000);
    venue.fate = (a) => (a.kind === "metaAndAssetCtxs" ? "drop" : undefined);
    const back = await shuts();
    const out = (await yes()) as PerpMoved;
    venue.fate = () => undefined; // the phone asks for itself
    same("the server can't get the list of prices: he gets out all the same", [back, await follow(out), has()], ["Closing your Bitcoin long. About $49.98 comes back.", ["Done. It's closed at $64,000, down $0.47."], 0]);
  },

  "its take profit and stop loss": async () => {
    await start();
    await wants();
    await confirm();
    await clock.on(5_000);
    same("one is set", await sets({ stop_loss_price: 60_000 }), "On your Bitcoin long, I stop at $60,000.");
    same("its card", [last().title, last().card.lines.map((l: Row) => `${l.name}: ${l.value}`)], ["Stop loss on BTC", ["Take profit: None", "Stop loss: $60,000"]]);
    same("and it stands", [await confirm(), venue.levels(model.address)], ["Done. Stop loss at $60,000.", [["sl", 60_000]]]);
    await clock.on(5_000);
    same("another one, in percent of what was put in", await sets({ take_profit_percent: 50 }), "On your Bitcoin long, I take profit at $67,200.");
    same("both stand", [await confirm(), venue.levels(model.address).length], ["Done. Take profit at $67,200, stop loss at $60,000.", 2]);
    await clock.on(45_000); // the exchange is asked only so often in a minute (book.ts)
    same("that's how it is", await sets({ stop_loss_price: 60_000 }), "That's how it is already.");
    same("nothing was said", await sets(), "Where should I take profit, or stop?");
    same("on the wrong side", await sets({ stop_loss_price: 65_000 }), "On a long, the stop loss has to be below $64,000.");
    same("one comes off", await sets({ stop_loss_off: true }), "Taking the stop loss off your Bitcoin long.");
    same("and is off", [await confirm(), venue.levels(model.address)], ["Done. Take profit at $67,200.", [["tp", 67_200]]]);
    await clock.on(5_000);
    await sets({ stop_loss_price: 61_000 });
    venue.refuses = "sl";
    same("refused: the truth", await confirm(), "The price is past that take profit or stop loss by now. Nothing was changed.");
    venue.refuses = null;
    await clock.on(45_000);
    await sets({ stop_loss_price: 61_000 });
    venue.moves("BTC", 60_900);
    await clock.on(5_000);
    same("the price is past it at the yes", await yes(), "On a long, the stop loss has to be below $60,900.");
    await start();
    await wants({ price: 60_000 });
    await confirm();
    same("one that waits", await sets({ stop_loss_price: 57_000 }), "That one on Bitcoin still waits for its price. I can call it off, and you tell me again with the take profit and the stop loss you want.");
  },

  "calling one off": async () => {
    await start();
    await wants({ price: 60_000 });
    await confirm();
    const { id } = last();
    await clock.on(5_000);
    same("it is read back", await calls({ id }), "Calling off the 10x long on Bitcoin at $60,000.");
    same("and is off", [await confirm(), resting()], ["Done. It's called off.", []]);

    await start();
    await wants({ price: 60_000 });
    await confirm();
    await clock.on(5_000);
    await calls({ id: last().id });
    const is = (await yes()) as PerpMoved;
    venue.moves("BTC", 59_900);
    same("it was filled first, and he says so", await follow(is), ["That one had gone through by then. I'm 10x long on Bitcoin with $49.98, from $60,000."]);
    same("a number nobody has", await calls({ id: "1" }), "That one isn't waiting any more.");

    await start();
    await wants({ price: 60_000 });
    await confirm();
    await clock.on(5_000);
    await calls({ id: last().id });
    venue.moves("BTC", 59_900);
    await clock.on(5_000);
    same("it went through before the yes", [await yes(), venue.sent("cancel").length, has() > 0], ["That one isn't waiting any more.", 0, true]);

    /** Half of one that waits is open by now, and it is asked to be called off. */
    const half = async () => {
      await start();
      await wants({ price: 60_000, take_profit_price: 66_000, stop_loss_price: 57_000 });
      await confirm();
      await clock.on(5_000);
      venue.takes = 0.5;
      venue.moves("BTC", 59_900);
      venue.takes = 1;
      await clock.on(5_000);
      await calls({ id: last().id });
    };
    const there = "Done. It's called off. I'm 10x long on Bitcoin with $25.02, from $60,000.";
    await half();
    same("half of it is open: that half gets its take profit and stop loss", [await confirm(), resting(), venue.levels(model.address)], [there, [], [["tp", 66_000], ["sl", 57_000]]]);
    await half();
    venue.refuses = "sl";
    same("where the exchange doesn't take one, he says so", [await confirm(), venue.levels(model.address)], [`${there} The stop loss isn't set. Say where, and I'll set it.`, [["tp", 66_000]]]);
    venue.refuses = null;
    await half();
    venue.behind = 4_000;
    same("a list that is a moment behind doesn't say that they are missing", await confirm(), there);
    await half();
    const now_ = (await yes()) as PerpMoved;
    const ready = await hands(now_.action, await does(now_.job!));
    first("order", 99, "drop");
    void does(ready.job!);
    same("the phone is gone before it could: he says what is missing", await follow({ ...ready, job: null }, device(model)), [`${there} The take profit and stop loss aren't set. Say where, and I'll set them.`]);
  },

  "an answer is lost on the way": async () => {
    await start();
    await wants({ stop_loss_price: 60_000 });
    first("order", 1, "lose");
    same("the exchange's: it is there once, and he knows", [await confirm(), has(), venue.levels(model.address).length], ["Done. I'm 10x long on Bitcoin with $50, from $64,000.", SIZE, 1]);

    await start();
    await wants({ stop_loss_price: 60_000 });
    const one = (await yes()) as PerpMoved;
    const ready = await hands(one.action, await does(one.job!));
    await does(ready.job!);
    same("the phone's, and then it is gone: the server finds it by its name", await follow({ ...ready, job: null }, device(model)), ["Done. I'm 10x long on Bitcoin with $50, from $64,000."]);
    same("once", [has(), orders().length], [SIZE, 1]);

    await start();
    await wants();
    const two = (await yes()) as PerpMoved;
    await hands(two.action, await does(two.job!));
    venue.fate = (a) => (a.to === "exchange" ? "drop" : undefined);
    same("the phone is gone before it sent anything", [await follow({ ...two, job: null }, device(model)), has()], [["That didn't go through. Nothing was traded."], 0]);

    await start();
    await wants();
    const three = (await yes()) as PerpMoved;
    await clock.on(70_000);
    same("no phone ever took it", [await looks(three.action).then((m) => m.said), orders().length], ["That didn't go through. Nothing was traded.", 0]);

    await start();
    await wants();
    const four = (await yes()) as PerpMoved;
    const given = await hands(four.action, await does(four.job!));
    let gone = false;
    venue.fate = (a) => (gone ? "drop" : a.kind === "order" ? ((gone = true), { late: 20_000 }) : undefined);
    const out = await does(given.job!);
    venue.fate = () => undefined;
    same("nobody knows, and then it got there after all", [out, await follow({ ...given, job: null })], [{ unsure: true }, ["Done. I'm 10x long on Bitcoin with $50, from $64,000."]]);
    same("once", has(), SIZE);

    // It was taken, the phone is gone, and for minutes the exchange can't be asked.
    await start();
    await wants();
    const five = (await yes()) as PerpMoved;
    await does((await hands(five.action, await does(five.job!))).job!);
    venue.fate = (a) => (a.to === "info" ? "drop" : undefined);
    const said: (string | null)[] = [];
    for (const ms of [80_000, 120_000, 600_000]) {
      await clock.on(ms);
      said.push((await looks(five.action)).said);
    }
    same("no answer is not a no: nothing is said, and it stays open", [said, last().state], [[null, null, null], "working"]);
    venue.fate = () => undefined;
    same("and then the truth", [(await looks(five.action)).said, has()], ["Done. I'm 10x long on Bitcoin with $50, from $64,000.", SIZE]);

    // It was taken, and what is asked for it stands still and has never heard of it.
    for (const says of [false, true]) {
      await start();
      await wants();
      const six = (await yes()) as PerpMoved;
      const at = await hands(six.action, await does(six.job!));
      const did = await does(at.job!);
      venue.stands = 20 * 60_000;
      const told = says ? [(await hands(six.action, did)).said] : [];
      for (const ms of [80_000, 120_000, 300_000]) {
        await clock.on(ms);
        told.push((await looks(six.action)).said);
      }
      same(`one that stands still says nothing${says ? ", when the phone said that it was done" : ""}`, [told.filter(Boolean), last().state], [[], "working"]);
      venue.stands = 0;
      same("and when it goes on, it is there", [(await looks(six.action)).said, has()], ["Done. I'm 10x long on Bitcoin with $50, from $64,000.", SIZE]);
    }
  },

  "while the phone is at it": async () => {
    await start();
    await wants();
    const is = (await yes()) as PerpMoved;
    const key = await does(is.job!);
    const given = await hands(is.action, key);
    await clock.on(20_000);
    const [early, late] = [given, await hands(is.action, key)].map(({ job }) => (job?.ask.step === "do" ? job.ask : null)!);
    check("it can have it again, with the time that is left", JSON.stringify({ ...early, left: 0 }) === JSON.stringify({ ...late, left: 0 }) && Math.abs(early.left - late.left - 20_000) < 2_000, [early, late]);
    await clock.on(6_000);
    const before = venue.heard.length;
    same("but not when there is hardly any time left", [(await hands(is.action, key)).job, (await looks(is.action)).job], [null, null]);
    // Sent at the very last moment.
    await clock.on(3_000);
    first("order", 1, "lose");
    const out = does({ ...given.job!, ask: { ...given.job!.ask, left: 1_000 } as PerpJob["ask"] });
    same("nobody is told anything, and the exchange isn't asked yet", [(await looks(is.action)).said, venue.heard.slice(before).filter((a) => a.kind === "orderStatus" && a.body.oid !== (given.job!.ask as { cloid: string }).cloid).length], [null, 0]);
    await out;
    await clock.on(30_000);
    same("nor while it may still be putting its stop loss right", [(await looks(is.action)).said, last().state], [null, "working"]);
    await clock.on(15_000);
    same("and then it is looked up", (await looks(is.action)).said, "Done. I'm 10x long on Bitcoin with $50, from $64,000.");
  },

  "two phones": async () => {
    await start();
    await wants();
    const is = (await yes()) as PerpMoved;
    const other = device(model);
    const [mine, theirs] = [await does(is.job!), await does(is.job!, other)];
    const [a, b] = await Promise.all([hands(is.action, mine), hands(is.action, theirs)]);
    same("one of them gets it", [a, b].map((m) => m.job !== null).sort(), [false, true]);
    const job = (a.job ?? b.job)!;
    same("the other one's key can't do it", await does(job, a.job ? other : phone), { unsure: true });
    const [by, not] = a.job ? [phone, theirs] : [other, mine];
    same("asked again it doesn't get it either", (await hands(is.action, not)).job, null);
    same("nor can it say that it didn't happen", (await hands(is.action, { not: "money", key: "ready" in not ? not.ready : "" })).action.state, "working");
    same("nor that it did", [(await hands(is.action, { did: "ready" in not ? not.ready : "" })).action.state, last().sentAt ?? null], ["working", null]);
    same("the one that has it does it", [await hands(is.action, await does(job, by)).then((m) => m.said), has(), orders().length], ["Done. I'm 10x long on Bitcoin with $50, from $64,000.", SIZE, 1]);
    same("and when it is over nobody ends it again", [(await hands(is.action, { not: "money", key: null })).action.state, (await looks(is.action)).said], ["done", null]);
  },

  "what a phone says is not believed": async () => {
    await start();
    await wants();
    const is = (await yes()) as PerpMoved;
    const ready = await does(is.job!);
    await hands(is.action, ready);
    const key = "ready" in ready ? ready.ready : "";
    same("done, and nothing is there: he doesn't say so", [(await hands(is.action, { did: key })).said, last().state], [null, "working"]);
    same("and it is never given out again", [(await hands(is.action, ready)).job, (await looks(is.action)).job], [null, null]);
    await clock.on(180_000);
    same("and in the end it wasn't: the exchange itself has never had it", [(await looks(is.action)).said, last().state], ["That didn't go through. Nothing was traded.", "failed"]);

    await start();
    await wants();
    const two = (await yes()) as PerpMoved;
    const given = await hands(two.action, await does(two.job!));
    await does(given.job!);
    same("not done, and it is there: he says what is there", (await hands(two.action, { not: "money", key: given.job!.ask.step === "do" ? given.job!.ask.key : null })).said, "Done. I'm 10x long on Bitcoin with $50, from $64,000.");

    await start();
    await wants();
    const three = (await yes()) as PerpMoved;
    const g = await hands(three.action, await does(three.job!));
    await does(g.job!);
    venue.fate = (a) => (a.to === "info" ? "drop" : undefined);
    same("the exchange can't be asked: nothing is said", (await hands(three.action, { did: g.job!.ask.step === "do" ? g.job!.ask.key : "" })).said, null);
    venue.fate = () => undefined;
    same("and then it can", (await looks(three.action)).said, "Done. I'm 10x long on Bitcoin with $50, from $64,000.");
  },

  "turned down": async () => {
    await start();
    await wants();
    const is = (await yes()) as PerpMoved;
    venue.account(model.address).cash = 3;
    same("there isn't enough by then", [await follow(is), has()], [["There isn't enough in my perps account for that. Nothing was traded."], 0]);
    await start();
    await wants();
    venue.rests = true;
    same("nobody takes the other side", [await confirm(), resting()], ["Nobody took the other side. Nothing was traded.", []]);
    await start();
    await wants();
    venue.takes = 0.4;
    same("only some of it", [await confirm(), has()], ["Done. Only some of it went through. I'm 10x long on Bitcoin with $19.97, from $64,000.", 0.00312]);
    await start();
    await wants({ stop_loss_price: 60_000 });
    venue.refuses = "sl";
    same("without its stop loss, and he says so", [await confirm(), has()], ["Done. I'm 10x long on Bitcoin with $50, from $64,000. The stop loss isn't set. Say where, and I'll set it.", SIZE]);
    await start();
    await wants({ price: 60_000, stop_loss_price: 57_000 });
    venue.refuses = "sl";
    same("nothing waits without its stop loss", [await confirm(), resting()], ["The price is past that take profit or stop loss by now. Nothing was traded.", []]);
  },

  "what it shows is a moment old": async () => {
    await start();
    await wants();
    venue.rests = true;
    const is = (await yes()) as PerpMoved;
    const given = await hands(is.action, await does(is.job!));
    const not = await does(given.job!);
    const row = venue.orders.at(-1)!;
    first("orderStatus", 1, { say: { status: "order", order: { order: { ...venue.row(row), sz: venue.row(row).origSz }, status: "open", statusTimestamp: clock.now() } } });
    same("one that was taken off still rests there: he looks again", [not, (await hands(is.action, not)).said], [{ not: "nobody", key: given.job!.ask.step === "do" && given.job!.ask.key }, "Nobody took the other side. Nothing was traded."]);

    // Nobody but him trades there, so this can't be. Were it so, his own price is still his own.
    await start();
    await wants();
    const two = (await yes()) as PerpMoved;
    const g = await hands(two.action, await does(two.job!));
    const did = await does(g.job!);
    venue.account(model.address).open.set("BTC", { szi: -SIZE, entry: 70_000, margin: 50, leverage: 10 });
    same("what is open there goes the other way: that isn't this one", (await hands(two.action, did)).said, "Done. I'm 10x long on Bitcoin with $50, from $64,000.");
  },

  "one that is cut short": async () => {
    for (const cut of ["left", "zero", "filled"] as const) {
      await start();
      await wants();
      Object.assign(venue, { cut, takes: 0.4 });
      same(`some of it, and the exchange calls it "${cut}"`, await confirm(), "Done. Only some of it went through. I'm 10x long on Bitcoin with $19.97, from $64,000.");
      await start();
      await wants();
      Object.assign(venue, { cut, rests: true });
      same("none of it", [await confirm(), has()], [cut === "zero" ? "That didn't go through. Nothing was traded." : "Nobody took the other side. Nothing was traded.", 0]);

      // Called off, when some of it had been there by then.
      await start();
      await wants({ price: 60_000 });
      await confirm();
      await calls({ id: last().id });
      const is = (await yes()) as PerpMoved;
      Object.assign(venue, { cut, takes: 0.5 });
      venue.moves("BTC", 59_900);
      same("called off, and half of it was there", [await follow(is), resting()], [["Done. It's called off. I'm 10x long on Bitcoin with $25.02, from $60,000."], []]);
      await start();
      await wants({ price: 60_000 });
      await confirm();
      await calls({ id: last().id });
      venue.cut = cut;
      same("called off, and none of it was", await confirm(), "Done. It's called off.");
    }
    // On top of what was there, so only the list of trades says what it was traded at. It is behind.
    for (const [behind, said] of [[50_000, "Done. Only some of it went through. I'm 10x long on Bitcoin with $19.97, from $64,000."], [3_600_000, "Done. Only some of it went through. I'm 10x long on Bitcoin with $19.97."]] as const) {
      await start();
      await wants();
      await confirm();
      await clock.on(30_000);
      await wants();
      Object.assign(venue, { takes: 0.4, behind });
      same(`its trades are listed ${behind === 50_000 ? "late" : "much too late"}`, [await confirm(), has()], [said, 0.01093]);
    }
    await start();
    await wants();
    await confirm();
    await shuts();
    Object.assign(venue, { takes: 0.4, behind: 3_600_000 });
    same("the same with one that closes", await confirm(), "Done. Only some of it closed. Say it again for the rest.");

    await start();
    await wants({ stop_loss_price: 60_000 });
    Object.assign(venue, { cut: "filled", takes: 0.4 });
    same("what there is of it has its stop loss", [await confirm(), venue.levels(model.address)], ["Done. Only some of it went through. I'm 10x long on Bitcoin with $19.97, from $64,000.", [["sl", 60_000]]]);
  },

  "what is waiting, and is half there": async () => {
    await start();
    await wants({ price: 60_000 });
    await confirm();
    venue.takes = 0.5;
    venue.moves("BTC", 59_900);
    await clock.on(6_000);
    const b = await book();
    same("half of it is open, and half of it waits", [b.open.map((p) => dollars(p.putIn)), b.waiting.map((o) => dollars(o.putIn))], [["$25.02"], ["$24.96"]]);
    const { oid, of } = venue.orders.find((o) => o.coin === "BTC")!;
    venue.takes = 1;
    venue.moves("BTC", 59_900);
    await clock.on(6_000);
    const all = await books().tradedBy(model.address, oid, { since: clock.now(), coins: of });
    same("a list that has only a part of it is asked for again", all?.coins, 0.00833);
  },

  "its lists are behind": async () => {
    await start();
    venue.behind = 4_000;
    await wants({ stop_loss_price: 60_000 });
    same("he waits for them, and doesn't say that the stop loss isn't there", await confirm(), "Done. I'm 10x long on Bitcoin with $50, from $64,000.");
    await clock.on(45_000);
    await wants({ usd: 30 });
    same("on top of what was there: its own price", await confirm(), "Done. I'm 10x long on Bitcoin with $30, from $64,000.");
    await clock.on(45_000);
    await shuts();
    same("closed, and what it made", await confirm(), "Done. It's closed at $64,000, down $0.75.");
    await start();
    await wants({ stop_loss_price: 60_000 });
    Object.assign(venue, { behind: 60_000 });
    const since = clock.now();
    same("so far behind that he can't see it: he says so, and where to look", [await confirm(), clock.now() - since < 15_000], ["Done. I'm 10x long on Bitcoin with $50, from $64,000. The stop loss isn't set. Say where, and I'll set it.", true]);

    const card = async () => books().bookOr((await who()).wallet, null);
    await start();
    await wants({ price: 60_000 });
    await confirm();
    venue.behind = 3_000;
    const then = [(await card())?.waiting.length];
    await clock.on(6_000);
    same("what his card has a moment after an order is not kept", [then, (await card())?.waiting.length], [[0], 1]);
  },

  "how much it is asked": async () => {
    const WEIGHT: Record<string, number> = { clearinghouseState: 2, orderStatus: 2, allMids: 2 };
    const cost = async (work: () => Promise<unknown>) => {
      const from = venue.heard.length;
      await work();
      return venue.heard.slice(from).filter((a) => a.to === "info" && a.kind !== "metaAndAssetCtxs").reduce((n, a) => n + (WEIGHT[a.kind] ?? 20), 0);
    };
    const notes = async () => books().bookOr((await who()).wallet, null);
    await start();
    same("the first look", await cost(notes), 42);
    await clock.on(6_000);
    await cost(notes);
    same("ten turns in which nothing happens", await cost(async () => {
      for (let i = 0; i < 10; i++) {
        await clock.on(8_000);
        await notes();
      }
    }), 20);
    await clock.on(8_000);
    same("a trade is worked out", await cost(() => wants({ price: 60_000, stop_loss_price: 57_000 })), 2);
    let first_!: PerpMoved;
    same("and looked at again at the yes", await cost(async () => (first_ = (await yes()) as PerpMoved)), 42);
    const key = await does(first_.job!);
    const given = await hands(first_.action, key);
    const did = await does(given.job!);
    same("it waits: that is one light look", await cost(() => hands(given.action, did)), 2);
    await clock.on(8_000);
    venue.moves("BTC", 59_900);
    same("it was filled, which the light look shows: then the lists are asked for", [await cost(notes), (await notes())?.open.length], [42, 1]);

    await start();
    await wants({ price: 60_000 });
    await confirm();
    await clock.on(8_000);
    await notes();
    await clock.on(8_000);
    await notes();
    await clock.on(8_000);
    venue.moves("BTC", 59_900);
    same("filled by itself, long after anybody did something: the same", [await cost(notes), (await notes())?.waiting.length], [42, 0]);
    await clock.on(8_000);
    await notes();
    await clock.on(60_000);
    same("the lists are good for two minutes", await cost(notes), 2);
    await clock.on(61_000);
    same("and no longer", await cost(notes), 42);
    await clock.on(6_000);
    first("clearinghouseState", 1, "drop");
    same("one that got no answer is asked for again at once", [await notes(), (await notes())?.open.length], [null, 1]);

    await start();
    await wants();
    const one = (await yes()) as PerpMoved;
    const g = await hands(one.action, await does(one.job!));
    const d = await does(g.job!);
    same("one that is made now", await cost(() => hands(g.action, d)), 4);
    await clock.on(6_000);
    await shuts();
    const two = (await yes()) as PerpMoved;
    const h = await hands(two.action, await does(two.job!));
    const e = await does(h.job!);
    same("closing one: its list of trades as well", await cost(() => hands(h.action, e)), 22);
  },

  "it is asked too much": async () => {
    await start();
    await wants({ stop_loss_price: 60_000 });
    await confirm();
    await clock.on(70_000);
    const others = async (n: number) => {
      for (let i = 0; i < n; i++) await books().bookOr({ userId: "somebody else", model: "claude", evm: wallet().address }, null);
    };
    await others(30);
    same("nothing more is opened", await wants({ address: "ETH" }), "I can't check my perps account right now. Nothing was done. Try again in a moment.");
    same("its stop loss can be moved", [await sets({ stop_loss_price: 61_000 }), await confirm()], ["On your Bitcoin long, I stop at $61,000.", "Done. Stop loss at $61,000."]);
    same("and it can be closed", [await shuts(), await confirm(), has()], ["Closing your Bitcoin long. About $49.98 comes back.", "Done. It's closed at $64,000, down $0.47.", 0]);

    await start();
    await wants();
    await confirm();
    await clock.on(70_000);
    first("clearinghouseState", 1, "busy");
    await others(1);
    const before = venue.heard.length;
    await others(5);
    same("it said so itself: for a while nobody else asks", venue.heard.length, before);
    same("but for who wants to get out", [await shuts(), await confirm()], ["Closing your Bitcoin long. About $49.98 comes back.", "Done. It's closed at $64,000, down $0.47."]);
  },

  "on his card": async () => {
    await start();
    const card = { solana: "S", evm: null, usd: 100, cashUsd: 100, lostTodayUsd: 7, held: [], waits: [] };
    const of = async (todayUsd: number | null) => books().withPerps((await who()).wallet, card, todayUsd);
    same("an account with nothing in use", await of(-7), { ...card, evm: model.address, perps: { usd: 500, freeUsd: 500 } });
    await wants({ price: 60_000 });
    await confirm();
    await wants({ address: "ETH", leverage: 5, usd: 100, side: "short" });
    await confirm();
    venue.moves("ETH", 3_060);
    await clock.on(5_000);
    const is = await of(-7);
    same("what is open and what waits come with the rest", [is.held.map((h) => [h.symbol, h.usd && Math.round(h.usd), h.gainUsd && Math.round(h.gainUsd)]), is.waits.map((w) => w.what), is.perps?.freeUsd && Math.round(is.perps.freeUsd)], [[["ETH", 90, -10]], ["10x long, $50"], 350]);
    check("a day counts both", Math.abs((is.lostTodayUsd as number) - 17.47) < 0.02, is.lostTodayUsd);
    same("for the model", tools().perpNotes(await book(), false), [
      "Your perps account, which is apart from your wallet: $489.52 in all, $349.56 of it free to trade with. Today you are down $10.47 there.",
      "Open there: 5x short on Ethereum, address perp:ETH, with $99.96 put in, down $9.99, without a take profit or a stop loss.",
      `Waiting there: 10x long on Bitcoin, address perp:BTC, at $60,000 with $50, id ${actions().find((a) => a.title.includes("BTC"))!.id}.`,
      "Perps can't be opened where they are. What is open can be closed.",
    ]);
    same("one that can't be read, and one that isn't there", [tools().perpNotes("unread", true), tools().perpNotes(null, true), tools().perpNotes(null, false)], [["Your perps account can't be read right now."], ["You have no perps account yet. They set it up on your card at the top of this screen, with the money they put in it."], ["Perps can't be traded where they are."]]);
    same("what was made elsewhere makes up for it", (await of(50)).lostTodayUsd, 0);
    same("the other half can't be told: then neither can the day", (await of(null)).lostTodayUsd, null);
    check("for the rule that holds for everything he buys", Math.abs((await books().todayOf((await who()).wallet))! + 10.47) < 0.02, await books().todayOf((await who()).wallet));
    const buying = async (todayUsd: number | null) => (await books().withTheDay((await who()).wallet, Promise.resolve({ cash: 7, todayUsd }))) as { cash: number; todayUsd: number | null };
    const of20 = await buying(-20);
    same("a coin is bought with both days added up", [of20.cash, Math.round((of20.todayUsd as number) * 10)], [7, -305]);
    same("and with neither known where one isn't", [(await buying(null)).todayUsd, await books().withTheDay((await who()).wallet, Promise.resolve(null))], [null, null]);
    await clock.on(5_000);
    venue.fate = (a) => (a.to === "info" ? "drop" : undefined);
    same("nobody can read it: that is never nothing", await of(0), { ...card, evm: model.address, lostTodayUsd: null, perps: { usd: null, freeUsd: null } });
    same("nor is it a good day", [await books().todayOf((await who()).wallet), (await buying(-20)).todayUsd], [null, null]);
    venue.fate = () => undefined;
    await start(null);
    same("a model that has none", [await of(0), await books().todayOf((await who()).wallet)], [{ ...card, perps: null }, 0]);
    same("what isn't an address is none", ["0x12", "", "S", null].map((evm) => books().accountOf({ evm })), [null, null, null, null]);
    same("and it is written in small letters", books().accountOf({ evm: `0x${"AB".repeat(20)}` }), `0x${"ab".repeat(20)}`);
  },

  "a model comes by its account": async () => {
    const low = (address: string) => address.toLowerCase();
    /** As a sign-in has them: in big and small letters. */
    const evm = (index: number, o: object = {}) => ({ address: getAddress(wallet().address) as string, chainType: "ethereum", index, embedded: true, imported: false, privyWalletId: `e${index}`, delegated: false, ...o });
    const mine = evm(0);
    const asks = (token = "a good token") => giving().givePerps(ME, "claude", token);
    const link = () => make.wallet.create({ data: { userId: ME, caip2: "eip155:8453", address: mine.address, provider: "PRIVY_EMBEDDED", isPrimary: true } });
    const row = async () => ((await who()).wallet as { evm?: string | null }).evm ?? null;

    await start(null);
    app.wallets = { own: [mine], more: [] };
    same("their own isn't linked yet: nothing is given", await asks(), "Your own wallet is still being set up. Try again in a moment.");
    await link();
    same("none to spare: the phone makes one", [await asks(), await row()], [{ make: true }, null]);
    const [a, b] = [evm(2), evm(1)];
    app.wallets = { own: [mine], more: [a, { ...evm(3), chainType: "solana" }, evm(1, { imported: true }), evm(1, { embedded: false }), b] };
    same("the first of those beside their own", [await asks(), await row()], [{ account: low(b.address) }, low(b.address)]);
    same("asked again it is the same one", await asks(), { account: low(b.address) });
    same("nobody's sign-in", await (async () => (await start(null), asks("another token")))(), "Your sign-in has run out. Sign in again, then set it up.");

    await start(null);
    await link();
    const upper = `0x${a.address.slice(2).toUpperCase()}`;
    await make.wallet.create({ data: { userId: "somebody else", caip2: "eip155:8453", address: upper, provider: "EXTERNAL", isPrimary: true } });
    await make.agentWallet.create({ data: { userId: ME, model: "grok", solana: MAIN.toBase58(), can: [], evm: low(b.address) } });
    const c = evm(5);
    app.wallets = { own: [mine], more: [a, b, c] };
    same("one that is somebody's is never given again", await asks(), { account: low(c.address) });

    await start(null);
    await link();
    app.wallets = { own: [mine], more: [b, c] };
    const { updateMany } = make.agentWallet;
    const { Prisma } = load("@prisma/client") as typeof import("@prisma/client");
    make.agentWallet.updateMany = async () => {
      make.agentWallet.updateMany = updateMany;
      await make.agentWallet.create({ data: { userId: ME, model: "grok", solana: MAIN.toBase58(), can: [], evm: low(b.address) } });
      throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "x" });
    };
    same("another one was faster with it: the next", await asks(), { account: low(c.address) });

    await start(null);
    await link();
    app.wallets = { own: [mine], more: [b, c] };
    let tries = 0;
    make.agentWallet.updateMany = async () => {
      if (++tries > 20) throw new Error("it never ends");
      throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "x" });
    };
    same("it is never gone through for ever", [await asks(), tries], ["I can't do that right now. Nothing was done. Try again in a moment.", 3]);
    make.agentWallet.updateMany = updateMany;

    await start(null);
    await link();
    app.wallets = { own: [mine], more: [b, c] };
    make.agentWallet.updateMany = async (q) => {
      make.agentWallet.updateMany = updateMany;
      await updateMany({ where: { userId: ME, model: "claude" }, data: { evm: low(c.address) } });
      return updateMany(q);
    };
    same("it was given one in the meantime: it keeps that, there may be money in it", [await asks(), await row()], [{ account: low(c.address) }, low(c.address)]);

    await start(null);
    await link();
    app.wallets = { own: [mine], more: [b] };
    make.agentWallet.updateMany = async () => Promise.reject(new Error("column does not exist"));
    same("the table isn't ready", await asks(), "I can't do that right now. Nothing was done. Try again in a moment.");
    make.agentWallet.updateMany = updateMany;
  },

  "one slide": async () => {
    await start(null);
    const mine = wallet();
    venue.fund(mine.address, 300);
    const privys = new Map([mine].map((w) => [w.address as string, w]));
    const entry = (w: Wallet, index: number) => ({ address: getAddress(w.address) as string, chainType: "ethereum", index, embedded: true, imported: false, privyWalletId: null, delegated: false });
    const more: ReturnType<typeof entry>[] = [];
    app.wallets = { own: [entry(mine, 0)], more };
    await make.wallet.create({ data: { userId: ME, caip2: "eip155:8453", address: mine.address, provider: "PRIVY_EMBEDDED", isPrimary: true } });
    let route: (body: { model: "claude"; identityToken: string; perps?: boolean }) => Promise<Response>;
    const answers = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const real: typeof route = async ({ model: of, identityToken, perps }) => {
      const is = perps ? await giving().givePerps(ME, of, identityToken) : "?";
      return typeof is === "string" ? answers(409, { error: "NOT_READY", message: is }) : answers(200, is);
    };
    route = real;
    plugIn((async (input, init) => (String(input) === "/api/max/agents" ? route(JSON.parse(String(init?.body))) : others(input as string, init))) as typeof fetch);
    let made = 0;
    /** As the bridge has it (PrivySdkHost, modelWallets). */
    const purses: Purses = {
      token: async () => "a good token",
      makeEvm: async () => {
        made++;
        const w = wallet();
        privys.set(w.address, w);
        more.push(entry(w, made));
      },
      move: async ({ way, account, amount }) => {
        const [from, to] = way === "in" ? [mine, privys.get(account)!] : [privys.get(account)!, mine];
        return signMove({ from: from.address, to: to.address, amount }, (td) => from.sign(td));
      },
    };
    const { around } = device(mine);
    const slides = (way: "in" | "out", usd: number | null, account: string | null = null) =>
      slide({ model: "claude", account, way, usd }, purses, around).then((n): number | string => n, (e: Error) => e.message);
    const now = async () => (await store().walletOf(ME, "claude") as { evm?: string | null }).evm!;

    same("the first dollars: it gets its account, and they are there", [await slides("in", 50), made, venue.account(await now()).cash, venue.account(mine.address).cash], [50, 1, 49, 250]);
    const account = await now();
    same("more: the same one", [await slides("in", 20, account), await slides("in", 5), made, venue.account(account).cash], [20, 5, 1, 74]);
    same("more than there is", await slides("in", 500, account), "There isn't that much free. Nothing was moved.");
    same("some of it back", [await slides("out", 30, account), venue.account(mine.address).cash], [30, 255]);
    same("and the rest", [await slides("out", null, account), venue.account(account).cash, venue.account(mine.address).cash], [44, 0, 299]);
    same("there is nothing any more", await slides("out", null, account), "There isn't that much free. Nothing was moved.");
    same("nor where there never was", await slides("out", null), "There isn't that much free. Nothing was moved.");

    await make.agentWallet.updateMany({ where: {}, data: { evm: null } });
    more.length = 0;
    made = 0;
    same("two at once make one wallet", [await Promise.all([slides("in", 10), slides("in", 10)]), made], [[10, 10], 1]);

    const empty = async (o: Partial<Purses>, of: typeof route = real) => {
      await make.agentWallet.updateMany({ where: {}, data: { evm: null } });
      more.length = 0;
      route = of;
      const before = venue.account(mine.address).cash;
      const said = await slide({ model: "claude", account: null, way: "in", usd: 10 }, { ...purses, ...o }, around).then(String, (e: Error) => e.message);
      return [said, venue.account(mine.address).cash === before];
    };
    const no = "Couldn't set up its perps account. Nothing was moved. Try again in a moment.";
    same("none could be made", await empty({ makeEvm: async () => Promise.reject(new Error("timed out")) }), [no, true]);
    same("nobody is signed in there yet", await empty({ token: async () => Promise.reject(new Error("PRIVY_NO_IDENTITY")) }), [no, true]);
    same("the sign-in has run out", await empty({ token: async () => "an old token" }), ["Your sign-in has run out. Sign in again, then set it up.", true]);
    same("the app is down", await empty({}, async () => answers(500, { message: "Prisma …" })), [no, true]);
    same("or nobody answers", await empty({}, async () => Promise.reject(new TypeError("fetch failed"))), [no, true]);
    same("the one that was made never shows up", await empty({}, async () => answers(200, { make: true })), [no, true]);
    same("something that isn't an account", await empty({}, async () => answers(200, { account: "0x1" })), [no, true]);
    same("it was made, and the wallet didn't sign", await empty({ move: async () => Promise.reject(new Error("The wallet timed out before it signed.")) }), ["Can't move it right now. Nothing was moved.", true]);
    plugIn(others);
  },

  "nobody else was asked": () => same("but the exchange", strays, []),
}));
