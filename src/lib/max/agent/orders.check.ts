// An order of Max's that waits for its price, from the words to the vault and back.
//
// The real routes, records and engine on a pretend desk (execution/solana/triggerDesk.ts) that
// puts its deposits, fills and withdrawals on the pretend Solana of the stage. What has to hold
// after everything: the money is in the wallet or in the vault of an order he knows of, once, and
// what he says is which of the two it is.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/max/agent/orders.check.ts

import { PublicKey } from "@solana/web3.js";
import type { Account } from "@/lib/execution/solana/imitation";
import { accountOf, chain, COIN, held, market, OWNER, PRICE, STOCK, USDC, WSOL } from "@/lib/execution/solana/stage";
import type { Open } from "@/lib/execution/solana/trigger";
import { book, expire, fill, heard, trigger, vaultFor, type Kept } from "@/lib/execution/solana/triggerDesk";
import {
  $, actions, ask, atEach, buys, call, card, confirm, db, device, fuelled, given, givenAway, hand, handed, heldUp, holds, lamports, load, make, maker, past, restart, revive, run, say, sells, sign, spoken, start, state, sure, talk, text, through, untouched, withCoins,
  type Got, type Row,
} from "./stage";
import type { ActionAnswer, OrderNews, OrdersAsk } from "./types";

/* ───────────── what is asked, and what is there ───────────── */

const IT = COIN.toBase58();
const NOTHING = { usd: null, percent: null, price: null, move_percent: null, take_profit_price: null, take_profit_percent: null, stop_loss_price: null, stop_loss_percent: null };
/** Ten percent lower, and twenty dollars of it, where nothing else is said. */
const waits = (o: object = {}) => ask("propose_order", { address: IT, side: "buy", ...NOTHING, usd: 20, move_percent: -10, ...o });
const sale = (o: object = {}) => ask("propose_order", { address: IT, side: "sell", ...NOTHING, ...o });
const off = (id: string) => ask("propose_cancel", { id });
const slide = (body: object) => call<ActionAnswer>("agents/[model]/slide", "POST", { body, params: { model: "claude" } });

const vault = () => vaultFor(OWNER).publicKey;
const there = (mint: PublicKey) => holds(mint, vault());
/** The orders it knows of that still wait for their price. */
const open = () => book.filter((o) => o.orderState === "open");
const order = (n = -1): Row => actions().filter((a) => a.kind === "order").at(n)!;
const told = (got: Got<{ reply: string | null }>) => got.body.reply;
const SET = "Done. It's waiting for its price.";
const OFF = "Done. It's off, and $20 is free again.";
const NO = "That didn't go through. Nothing was spent.";
const NOT_BACK = "It's called off. I couldn't bring the money back just now, so I'll try again soon.";
const NOT_UP = "That one isn't up yet, so I can't call it off. Ask me again in a minute.";
const ASIDE = "The money is set aside, and the order isn't up yet. I'll keep at it.";
/** The same news, whoever did it: the price was there, or it is over. */
const BOUGHT = "It got to your price. You got 8,000 It for $20.";
const CAME = "Your order for It was called off. $20 is free again.";
const COIN_CAME = "Your order to sell It was called off. Your It is free again.";

/** One that is set: read back, confirmed and signed. */
async function set(how = waits): Promise<Kept> {
  const asked = await how();
  if (asked.body.action?.state !== "waiting") throw new Error(`not read back: ${text(asked.body)}`);
  const { end } = await confirm();
  if (end?.action.state !== "done") throw new Error(`not set: ${text(end)}`);
  return book.at(-1)!;
}
/** A phone, and what it has shown of his news. */
type Phone = Set<string>;
const mine: Phone = new Set();
/** They are asked after once. `heard`: what this phone has shown by now. */
const asks = (heard: unknown = []) => call<OrderNews>("agents/[model]/orders", "POST", { params: { model: "claude" }, body: { heard } });
/** What the drawer does now and then (components/max/phone/useMax.ts): ask after them, sign what there is
 *  to sign, and name what it has shown. Everything he says to that. */
async function looks(phone = mine): Promise<string[]> {
  const said: string[] = [];
  let shown: OrdersAsk["heard"] = [];
  for (let round = 0; round < 3; round++) {
    const got = await asks(shown);
    if (got.status !== 200) throw new Error(text(got));
    if (got.body.news.length === 0) break;
    shown = [];
    for (const n of got.body.news) {
      if (n.reply) {
        const one = `${n.action.id} ${n.reply}`;
        if (!phone.has(one)) said.push(n.reply);
        phone.add(one);
        shown.push({ action: n.action.id, reply: n.reply });
      }
      if (n.job) said.push(...(await device(n)).said);
    }
  }
  return said;
}
/** So long ago for the row: it was sent, asked after, begun or over then. */
const older = (a: Row, ms: number) => {
  for (const k of ["sentAt", "updatedAt", "yesAt", "createdAt", "endedAt"]) if (a[k]) a[k] = new Date(a[k].getTime() - ms);
  if (a.built) a.built.at -= ms;
  for (const k of ["asked", "tried", "handed"]) if (a.placed?.[k]) a.placed[k] -= ms;
};
/** So long goes by for all of them. */
const pass = (ms: number) => actions().forEach((a) => older(a, ms));
/** The same from a phone that doesn't give up when the server dies. */
async function watches(): Promise<string[]> {
  spoken.length = 0;
  const phone: Phone = new Set();
  let shown: OrdersAsk["heard"] = [];
  for (let turn = 0; turn < 6; turn++) {
    const got = await asks(shown);
    if (got.status !== 200) {
      revive();
      // What is under way is looked after by whoever opens the drawer.
      for (const a of (await state()).working) await through(a.id, null, passes);
      continue;
    }
    shown = [];
    for (const n of got.body.news) {
      if (n.reply) {
        const one = `${n.action.id} ${n.reply}`;
        if (!phone.has(one)) spoken.push(n.reply);
        phone.add(one);
        shown.push({ action: n.action.id, reply: n.reply });
      }
      if (n.job) await through(n.action.id, n.job, passes);
    }
  }
  return [...spoken];
}
/** Whoever waits for a while sees the blocks go by. */
const passes = (turn: number) => {
  if (turn > 1) chain.height += 100;
};
/** More than ten minutes later the drawer is open for a while. */
async function later(): Promise<string[]> {
  const said: string[] = [];
  for (let turn = 0; turn < 3; turn++) {
    pass(11 * 60_000);
    said.push(...(await looks()));
  }
  return said;
}
/** Blocks go by until the story is over. */
async function passing<T>(story: () => Promise<T>, by = 3): Promise<T> {
  const clock = setInterval(() => (chain.height += by), 20);
  return story().finally(() => clearInterval(clock));
}
/** A wallet with so many dollars, enough for the network, and as much of the coin. */
const world = async (usd = 100, coins = 0n, o: Parameters<typeof start>[1] = {}) => {
  await start(coins > 0n ? fuelled(usd, withCoins(coins)) : fuelled(usd), { orders: true, ...o });
  Object.assign(market, { listed: { [IT]: 0.0025, [STOCK.toBase58()]: 146.59 } });
  mine.clear();
};
/** 8,000 of it: 20 dollars. */
const SOME = 8_000_000_000n;
/** Somebody puts so many dollars into the wallet. */
const added = (usd: number) => void (chain.world = new Map([...chain.world, [accountOf(USDC).toBase58(), held(USDC, holds(USDC) + $(usd))]]));
/** How often a deposit was handed in at the desk. */
const handIns = () => heard.filter((h) => h.path === "/orders/price").length;
const ENDS = { take_profit_percent: 20, stop_loss_percent: 10 };
/** What waits, as his card lists it. */
const listed = async () => (await card())!.wallet!.waits.map((w) => [w.what, w.when, w.usd]);
/** Signed and handed in while the chain can't be asked, so that nothing is said yet. Then `more` happens,
 *  and eleven minutes go by. `forgets`: no node has a record of it any more. */
async function unheardOf(now: ActionAnswer, lands: typeof trigger.lands, more: () => unknown, forgets: boolean) {
  Object.assign(trigger, { lands });
  chain.down = "getSignatureStatuses";
  const is = await handed(now.action.id, { signed: sign(now.job) });
  same(`${now.action.kind}, ${lands}: nothing is said before it is certain`, [is.reply, is.action.state], [null, "working"]);
  await more();
  Object.assign(chain, { down: null, forgets });
  chain.height += 1_500;
  pass(11 * 60_000);
  trigger.lands = "yes";
  return device({ ...is, job: null });
}
const same = (what: string, got: unknown, is: unknown) => say(text(got) === text(is), what, got);

/** So many dollars of the vault's are the wallet's again. */
const moved = (raw: bigint): [string, Account][] => [
  [accountOf(USDC, vault()).toBase58(), held(USDC, there(USDC) - raw, { owner: vault() })],
  [accountOf(USDC).toBase58(), held(USDC, holds(USDC) + raw)],
];
/** How often money went into the vault. */
const paidIn = () => chain.landed!.filter((l) => !l.err && [USDC, COIN].some((m) => holds(m, vault(), l.after) > holds(m, vault(), l.before))).length;
/** Every dollar is there once, and he knows where: or why not. */
function wrong(): string | null {
  const open_ = actions().filter((a) => a.state === "working" || a.state === "waiting");
  if (open_.length > 0) return `still ${open_.map((a) => `${a.kind} ${a.state}`)}`;
  if (holds(USDC) + there(USDC) !== $(100)) return `${holds(USDC)} in the wallet and ${there(USDC)} in the vault`;
  const waiting = actions().filter((a) => a.state === "resting");
  const known = waiting.flatMap((a) => a.placed.holds).reduce((n, h) => n + BigInt(h.raw), 0n);
  if (known !== there(USDC)) return `${there(USDC)} in the vault, and he knows of ${known}`;
  if (paidIn() > 1) return `${paidIn()} deposits`;
  return untouched() ? null : "their own wallet was touched";
}

run({
  "what is read back": async () => {
    await world(100, SOME);
    const NVDA = { address: STOCK.toBase58() };
    for (const [o, said] of [
      [{}, "If It falls 10%, I buy $20 of it. Say confirm."],
      [{ move_percent: null, price: 0.002 }, "If It falls 20%, I buy $20 of it. Say confirm."],
      [{ move_percent: 10 }, "If It rises 10%, I buy $20 of it. Say confirm."],
      [{ take_profit_percent: 20, stop_loss_percent: 10 }, "If It falls 10%, I buy $20 of it. Then I sell it once it has gained 20% or lost 10%. Say confirm."],
      [{ take_profit_price: 0.0045, stop_loss_price: 0.001125 }, "If It falls 10%, I buy $20 of it. Then I sell it once it has gained 100% or lost 50%. Say confirm."],
      [{ take_profit_percent: 20 }, "And where should I stop the loss? I need both, or neither."],
      [{ stop_loss_percent: 20 }, "And where should I take the profit? I need both, or neither."],
      [{ take_profit_price: 0.002, stop_loss_percent: 5 }, "The take profit has to be above the price I buy it at."],
      [{ take_profit_percent: 20, stop_loss_price: 0.0024 }, "The stop loss has to be below the price I buy it at."],
      [{ take_profit_percent: 20, stop_loss_percent: 100 }, "The stop loss has to be below the price I buy it at."],
      [{ move_percent: null }, "At what price should I buy it?"],
      [{ usd: null }, "How much should I put in?"],
      [{ usd: 9.99 }, "The smallest order that waits is $10."],
      [{ move_percent: null, price: 0.0025 }, "It costs about that right now. Say buy it, and I do it at once."],
      [{ usd: 60 }, "That's over your $50 a position. I already have $20 in It."],
      [{ ...NVDA }, "If NVIDIA falls 10%, to $131.93, I buy $20 of it. Say confirm."],
      [{ address: WSOL.toBase58() }, "I can't wait for a price on Solana. I can buy or sell it right now."],
    ] as [object, string][]) {
      const got = await waits(o);
      same(said, told(got), said);
      if (/Say confirm/.test(said) && got.body.action?.state !== "waiting") say(false, "and it waits for a yes", got.body);
    }
    for (const [o, said] of [
      [{ move_percent: 20 }, "If It gains 20%, I sell all of it. Say confirm."],
      [{ price: 0.005 }, "If It gains 100%, I sell all of it. Say confirm."],
      [{ move_percent: -10 }, "If It drops 10%, I sell all of it. Say confirm."],
      [{ take_profit_percent: 20, stop_loss_percent: 10 }, "If It gains 20%, or drops 10%, I sell all of it. Say confirm."],
      [{ price: 0.003, stop_loss_percent: 10, percent: 100 }, "If It gains 20%, or drops 10%, I sell all of it. Say confirm."],
      [{ take_profit_percent: 50, usd: 12 }, "If It gains 50%, I sell $12 of it. Say confirm."],
      [{ take_profit_percent: 50, percent: 60 }, "If It gains 50%, I sell 60% of it. Say confirm."],
      [{ take_profit_percent: 50, percent: 99.9 }, "If It gains 50%, I sell all of it. Say confirm."],
      [{ take_profit_percent: 50, usd: 500 }, "If It gains 50%, I sell all of it. Say confirm."],
      [{ take_profit_percent: 50, percent: 30 }, "An order to sell has to be worth a little more than $10."],
      [{ take_profit_percent: 50, percent: 50 }, "An order to sell has to be worth a little more than $10."],
      [{}, "At what price should I sell it?"],
      [{ price: 0.0025 }, "It costs about that right now. Say sell it, and I do it at once."],
      [{ take_profit_price: 0.002 }, "The take profit has to be above what it costs now."],
      [{ stop_loss_price: 0.003 }, "The stop loss has to be below what it costs now."],
      [{ stop_loss_percent: 120 }, "The stop loss has to be below what it costs now."],
      [{ ...NVDA, move_percent: 20 }, "I don't hold any of that."],
    ] as [object, string][]) {
      const got = await sale(o);
      same(said, told(got), said);
    }
    same("its card", (await sale({ take_profit_percent: 20, stop_loss_percent: 10 })).body.action?.lines.slice(0, 3), [{ name: "Take profit", value: "$0.003" }, { name: "Stop loss", value: "$0.00225" }, { name: "You sell", value: "8,000 IT" }]);
    const buying = (await waits({ take_profit_percent: 20, stop_loss_percent: 10 })).body.action!;
    same("and that of a purchase", [buying.title, buying.lines.slice(0, 3)], ["Buy $20 of IT at $0.00225", [{ name: "Price now", value: "$0.0025" }, { name: "You get", value: "About 8,889 IT" }, { name: "Then sells at", value: "$0.0027 or $0.00203" }]]);
    say(/^[A-Z][a-z]+ \d+$/.test(buying.lines[3].value), "with the day it waits until", buying.lines[3]);
    say(chain.landed!.length === 0 && book.length === 0 && heard.length === 0, "and nobody at the desk has heard of any of them", heard);
  },

  "a price that isn't the same for everybody": async () => {
    await world(100, SOME);
    const now = "I can't do that right now. Nothing was done. Try again in a moment.";
    for (const [what, listed, said] of [
      ["they know none", {}, "I can't wait for a price on It. I can buy or sell it right now."],
      ["they don't answer", null, now],
      ["theirs is another market's", { [IT]: 0.0027 }, now],
      ["theirs is a little lower", { [IT]: 0.0024 }, "If It falls 10%, I buy $20 of it. Say confirm."],
    ] as [string, Record<string, number> | null, string][]) {
      market.listed = listed;
      same(what, told(await waits()), said);
    }
    // 0.00245 lies between the two: by their price it is there already.
    same("a level between the two is there already", told(await waits({ move_percent: null, price: 0.00245 })), "It costs about that right now. Say buy it, and I do it at once.");
    same("and the same of a sale", told(await sale({ price: 0.00245 })), "It costs about that right now. Say sell it, and I do it at once.");
    market.coin = null;
    say(/^(That one has no market|I can't do that right now)/.test(told(await waits()) ?? ""), "a coin nobody has a price for", told(await waits()));

    // One token of it stands for eight shares, and by which of the two they go isn't known.
    await world(100);
    chain.shownAs = { [STOCK.toBase58()]: 8 };
    market.token = 146.59 * 8;
    same("a stock whose token is not one share", told(await waits({ address: STOCK.toBase58() })), "I can't wait for a price on NVIDIA. I can buy or sell it right now.");
  },

  "what can't wait, as the model is told": async () => {
    await world();
    for (const [address, use] of [["perp:BTC", /propose_perp/], ["nft:cats", /no floor price/], ["Bonk", /find_coin first/]] as [string, RegExp][]) {
      maker.sent = [];
      const got = await waits({ address });
      const back = text(maker.sent.at(-1));
      say(maker.sent.length === 2 && use.test(back) && got.body.action === null, `${address}: ${use}`, back.slice(-400));
    }
    same("and none of it is an order", actions().length, 0);

    await start(fuelled(100));
    same("without a key nothing waits", told(await waits()), "I can't set orders that wait for a price right now. I can buy or sell at once.");
    say(text(maker.sent[0]).includes("Orders that wait for a price can't be set"), "which he knows beforehand");
  },

  "one that is set, and bought": async () => {
    await world();
    await waits();
    const { yes, end } = await confirm();
    say(yes.reply === "Placing it now." && end!.signed === 2, "the first time the wallet signs in, and then the deposit", [yes.reply, end!.signed]);
    same("it is set", [end!.said, end!.action.state, end!.action.outcome], [["Done. It's waiting for its price."], "done", "Waits at $0.00225"]);
    same("its money is in the vault, and the rest is not", [there(USDC), holds(USDC)], [$(20), $(80)]);
    const q = book[0].asked;
    same("and the order is what was read back", [q.orderType, q.triggerCondition, q.triggerPriceUsd, q.slippageBps, q.inputAmount, q.triggerMint], ["single", "below", 0.00225, 300, "20000000", IT]);
    say(Math.abs(q.expiresAt - Date.now() - 30 * 24 * 3_600_000) < 60_000, "for thirty days", q.expiresAt);

    const c = (await card())!;
    say(Math.abs(c.wallet!.usd! - 102.4) < 0.1 && c.wallet!.cashUsd === 80, "the wallet is worth what it was, and has less free", c.wallet);
    same("and says what waits", c.wallet!.waits, [{ id: order().id, coin: { symbol: "IT", name: "It", imageUrl: null, chain: "solana", address: IT }, what: "Buy $20", when: "At $0.00225", usd: 20 }]);
    maker.says = ["Sure."];
    maker.sent = [];
    await talk("what do you hold?");
    const notes = text(maker.sent[0]);
    say(notes.includes(`Waiting for their price: It (IT), buy $20 at $0.00225, id ${order().id}.`) && notes.includes("$80 of it free to trade with, and $20 set aside for orders that wait."), "which the model knows too", notes.slice(-1500));

    heard.length = 0;
    same("as long as it waits nobody is asked and nothing is said", [await looks(), heard.length], [[], 0]);

    fill(book[0].id);
    same("its price is there", await looks(), ["It got to your price. You got 8,000 It for $20."]);
    same("which is said once", await looks(), []);
    same("and the wallet has it", [holds(COIN), there(USDC)], [SOME, 0n]);
    const then = (await card())!.wallet!;
    say(then.waits.length === 0 && then.held[0].usd === 20 && Math.abs(then.held[0].gainUsd!) < 0.01, "with what it has made since", then);
    const [one] = await past();
    same("and it stands in what he did", [one.title, one.state, one.outcome], ["Buy $20 of IT at $0.00225", "done", "You got 8,000 IT for $20."]);

    await waits({ usd: 10 });
    same("the next one needs no signing in", (await confirm()).end!.signed, 1);
    say(untouched() && givenAway().length === 0, "and nobody was told how the wallet signs in there", givenAway());
  },

  "one that buys, and then sells": async () => {
    await world();
    const o = await set(() => waits({ take_profit_percent: 20, stop_loss_percent: 10 }));
    same("the desk has both of its ends", [o.asked.orderType, o.asked.tpPriceUsd, o.asked.slPriceUsd, o.asked.tpSlippageBps, o.asked.slSlippageBps], ["otoco", 0.0027, 0.002025, 300, 2_000]);
    fill(o.id);
    same("it is bought, and waits again", await looks(), ["It got to your price. You got 8,000 It for $20. Now it waits to be sold."]);
    const w = (await card())!.wallet!;
    same("as what it is now", w.waits.map((x) => [x.what, x.when, x.usd]), [["Sell all of it", "At $0.0027 or $0.00203", null]]);
    say(Math.abs(w.usd! - 102.4) < 0.1 && w.held[0].usd === 20 && there(COIN) === SOME, "the coin in the vault counts like one in the wallet", w);
    same("it can't be sold beside that", told(await sells(100)), "All of your It already waits for its price. That has to be called off first.");
    same("nor wait twice", told(await sale({ move_percent: 30 })), "All of your It already waits for its price. That has to be called off first.");
    same("and nothing is said of it again", await looks(), []);
    market.coin = 0.003;
    fill(o.id);
    same("it is sold", await looks(), ["It got to your price. It was sold for $20."]);
    same("and that is all", [(await past())[0].outcome, holds(USDC), there(COIN), (await card())!.wallet!.waits], ["It was sold for $20.", $(100), 0n, []]);
  },

  "both happened while nobody looked": async () => {
    await world();
    const o = await set(() => waits({ take_profit_percent: 20, stop_loss_percent: 10 }));
    fill(o.id);
    fill(o.id);
    same("the end of it is what is told", await looks(), ["It got to your price. It was sold for $20."]);
    same("and both are in the books", (order().placed.fills as Row[]).map((f) => [f.side, f.units, f.usdMicro]), [["buy", "8000000000", "20000000"], ["sell", "8000000000", "20000000"]]);
  },

  "half of it waits": async () => {
    await world(100, SOME);
    await set(() => sale({ move_percent: 20, percent: 60 }));
    same("the coin is in the vault", [there(COIN), holds(COIN)], [4_800_000_000n, 3_200_000_000n]);
    const held = (await card())!.wallet!.held[0];
    same("and he still has all of it", [held.units, held.usd], [8_000, 20]);
    const rest = await sells(100);
    say(/^Selling the rest of your It for about \$7\.9\d\. Say confirm\.$/.test(told(rest) ?? "") && rest.body.action?.title === "Sell the rest of IT", "what is free can be sold", rest.body);
    const half = await sells(40);
    say(/^Selling the rest of your It/.test(told(half) ?? ""), "40 percent of it is all that is free", told(half));
    const few = await sells(20);
    say(/^Selling 20% of your It for about \$3\.9\d/.test(told(few) ?? ""), "and a part is a part of all of it", told(few));
    await sells(100);
    const { end } = await confirm();
    same("and is", [end!.action.state, holds(COIN), there(COIN)], ["done", 0n, 4_800_000_000n]);
    fill(book[0].id);
    same("the other part is sold at its price", await looks(), ["It got to your price. It was sold for $12."]);
  },

  "what the desk is told": async () => {
    for (const [what, how, is] of [
      ["a price to sell at", { move_percent: 20 }, ["above", 0.003, 300]],
      ["a take profit", { take_profit_percent: 20 }, ["above", 0.003, 300]],
      ["a lower price", { price: 0.002 }, ["below", 0.002, 2_000]],
      ["a stop loss", { stop_loss_percent: 10 }, ["below", 0.00225, 2_000]],
    ] as [string, object, unknown[]][]) {
      await world(100, SOME);
      const q = (await set(() => sale(how))).asked;
      same(what, [q.orderType, q.triggerCondition, q.triggerPriceUsd, q.slippageBps, q.inputMint, q.inputAmount, q.outputMint, q.triggerMint], ["single", ...is, IT, SOME.toString(), USDC.toBase58(), IT]);
    }
    await world(100, SOME);
    const both = (await set(() => sale({ take_profit_percent: 20, stop_loss_percent: 10 }))).asked;
    same("both of them", [both.orderType, both.tpPriceUsd, both.slPriceUsd, both.tpSlippageBps, both.slSlippageBps, both.inputAmount], ["oco", 0.003, 0.00225, 300, 2_000, SOME.toString()]);
    await world();
    const up = (await set(() => waits({ move_percent: 10 }))).asked;
    same("a purchase once it rises", [up.orderType, up.triggerCondition, up.triggerPriceUsd, up.slippageBps, up.inputMint], ["single", "above", 0.00275, 300, USDC.toBase58()]);

    await world(100, 2n * SOME);
    await set(() => sale({ move_percent: 20, percent: 60 }));
    const more = await sale({ move_percent: 30 });
    same("of what waits already nothing waits twice", [told(more), order().plan.raw], ["If It gains 30%, I sell the rest of it. Say confirm.", "6400000000"]);
    same("and both of them lie there", [(await confirm()).end!.said, there(COIN), holds(COIN)], [[SET], 2n * SOME, 0n]);

    await world();
    const frozen = held(COIN, SOME);
    frozen.data[108] = 2;
    chain.world = new Map([...chain.world, [accountOf(COIN).toBase58(), frozen]]);
    same("a coin that is frozen", told(await sale({ move_percent: 20 })), "Whoever issued It has frozen it, so it can't be moved.");

    same("five dollars", told(await waits({ usd: 5 })), "The smallest order that waits is $10.");
    const LITTLE = "An order to sell has to be worth a little more than $10.";
    await world(100, 4_040_000_000n);
    same("hardly more than ten, to sell", told(await sale({ move_percent: 20 })), LITTLE);
    await world(100, 4_160_000_000n);
    same("a little more", told(await sale({ move_percent: 20 })), "If It gains 20%, I sell all of it. Say confirm.");
    market.listed = { [IT]: 0.0024 };
    same("and by their price it is less than ten", told(await sale({ move_percent: 20 })), LITTLE);
  },

  "traded by half": async () => {
    const ends = { take_profit_percent: 20, stop_loss_percent: 10 };
    const books = () => (order().placed.fills as Row[]).map((f) => [f.side, f.units, f.usdMicro]);
    await world();
    const o = await set(() => waits(ends));
    fill(o.id, 0.5);
    await off(order().id);
    same("bought by half, and called off: both come back", (await confirm()).end!.said, ["Done. It's off, and $10 and your It are free again. You got 4,000 It for $10 before that."]);
    same("and it is in the books", [order().state, order().outcome, holds(USDC), holds(COIN), there(COIN), books()], ["cancelled", "It was called off. You got 4,000 IT for $10 before that.", $(90), 4_000_000_000n, 0n, [["buy", "4000000000", "10000000"]]]);

    await world();
    const then = await set(() => waits(ends));
    fill(then.id);
    fill(then.id, 200); // (counted by what was paid in: 4,000 of the 8,000 it bought)
    order().plan.until = Date.now() - 1_000;
    expire(then.id);
    same("bought, half of it sold again, and its time was up", await looks(), ["Your order for It ran out. You got 8,000 It for $20 before that, and part of it was sold for $10. Your It is free again."]);
    same("each of them once in the books", [order().outcome, books()], ["It ran out. You got 8,000 IT for $20 before that, and part of it was sold for $10. Your It is free again.", [["buy", "8000000000", "20000000"], ["sell", "4000000000", "10000000"]]]);

    await world();
    const last = await set();
    fill(last.id, 0.5);
    order().plan.until = Date.now() - 1_000;
    expire(last.id);
    same("bought by half, and its time was up", [await looks(), books()], [["Your order for It ran out. You got 4,000 It for $10 before that. $10 is free again."], [["buy", "4000000000", "10000000"]]]);

    await world(100, SOME);
    const sells_ = await set(() => sale({ move_percent: 20 }));
    fill(sells_.id, 0.5);
    order().plan.until = Date.now() - 1_000;
    expire(sells_.id);
    same("sold by half, and its time was up", await looks(), ["Your order to sell It ran out. Part of it was sold for $10 before that. Your It is free again."]);
  },

  "a no, and no answer": async () => {
    const NEW = /^\/orders\/price$/;
    await world();
    await waits();
    trigger.says = [{ to: NEW, status: 400, body: { error: "Order must be at least 10 USD" } }];
    same("it is turned down: he says why, once nothing can come of it any more", [(await passing(async () => (await confirm()).end!.said)), order().state, wrong()], [["The smallest order that waits is $10. Nothing was set aside."], "failed", null]);
    await world();
    await waits();
    trigger.says = Array.from({ length: 4 }, () => ({ to: NEW, status: 429 }));
    same("they are busy: it is handed in again", [(await confirm()).end!.said, trigger.says, book.length, paidIn(), wrong()], [[SET], [], 1, 1, null]);
    await world();
    await waits();
    trigger.says = [{ to: NEW, status: 503 }];
    same("they broke down over it, and may have read it: the chain is asked", [(await passing(async () => (await confirm()).end!.said)), book.length, paidIn(), wrong()], [[NO], 0, 0, null]);

    // It is on chain, and from then on they say nothing, or nothing that can be read.
    for (const how of ["silent", "not to be read"]) {
      await world();
      await waits();
      trigger.lands = how === "silent" ? "orphan" : "unheard";
      if (how === "silent") trigger.hangs = /history/;
      else trigger.retouch = (path, answer) => void (/history/.test(path) && (answer.orders as Row[]).forEach((x) => (x.orderState = "napping")));
      let now = (await talk("confirm")).body as ActionAnswer;
      for (let n = 0; n < 2; n++) now = await handed(now.action.id, { signed: sign(now.job) });
      // One that is there and can't be read keeps nothing else waiting. Nobody answering is waited for, but not for ever.
      same(`${how}: is it waited for`, now.action.state, how === "silent" ? "working" : "done");
      older(order(), 11 * 60_000);
      const is = now.action.state === "working" ? (await device(now)).said : [now.reply];
      same(`${how}: what he says then`, [is, order().state, wrong()], [[ASIDE], "resting", null]);
    }

    // Among thousands of orders it isn't one of the newest hundred.
    await world();
    const o = await set();
    fill(o.id);
    o.hidden = 2;
    same("one that isn't in their lists is looked for by itself", await looks(), ["It got to your price. You got 8,000 It for $20."]);

    // Nobody can name its deposit, and they name none for an order of theirs: that alone makes the two no pair.
    await world();
    await set();
    Object.assign(order().placed, { order: null, deposit: null });
    book[0].events = [];
    same("one without a deposit is not just any order", [await looks(), order().placed.order], [[], null]);
  },

  "nobody has a record of it": async () => {
    /** Nobody looks for more than ten minutes, and by then no node remembers anything. */
    const gone = (now: ActionAnswer, lands: typeof trigger.lands, more: () => unknown = () => {}) => unheardOf(now, lands, more, true);
    const deposit = async () => {
      await world();
      await waits();
      const yes = (await talk("confirm")).body as ActionAnswer;
      return handed(yes.action.id, { signed: sign(yes.job) });
    };
    for (const [lands, said, is] of [
      ["unheard", SET, "resting"],
      ["unsent", NO, "failed"],
      ["lost", NO, "failed"],
    ] as const) {
      same(`a deposit, ${lands}: what they have and what the wallet has is what is told`, [(await gone(await deposit(), lands)).said, order().state, wrong()], [[said], is, null]);
    }
    for (const usd of [20, 50]) {
      for (const lands of ["unheard", "orphan"] as const) {
        const { said } = await gone(await deposit(), lands, () => added(usd));
        same(`${usd} dollars were put in meanwhile, a deposit, ${lands}: it is known where the money is`, [said, order().state, there(USDC), order().placed.holds.length], [[lands === "orphan" ? ASIDE : SET], "resting", $(20), 1]);
      }
      same(`and one that was lost, with ${usd} more`, [(await gone(await deposit(), "lost", () => added(usd))).said, order().state, there(USDC)], [[NO], "failed", 0n]);
    }
    for (const lands of ["unheard", "lost"] as const) {
      await world();
      await set();
      await off(order().id);
      const yes = (await talk("confirm")).body as ActionAnswer;
      const { said, signed } = await gone(yes, lands);
      same(`what brings one back, ${lands}: it is off once the money is there`, [said, signed, order().state, wrong()], [[OFF], lands === "lost" ? 1 : 0, "cancelled", null]);
    }
    // Only its wallet shows that it is back: they don't say so, or are believed too soon.
    await world();
    await set();
    await off(order().id);
    trigger.retouch = (path, answer) => void (/history/.test(path) && (answer.orders as Row[]).forEach((x) => (x.events = (x.events as Row[]).filter((v) => v.type !== "withdrawal"))));
    same("they don't know that it is back, and the chain does", [(await gone((await talk("confirm")).body as ActionAnswer, "unheard")).said, wrong()], [[OFF], null]);
  },

  "other money comes in meanwhile": async () => {
    /** It is called off, and what brings it back gets lost on its way. */
    const lost = async (id: string, more: () => unknown, forgets: boolean) => {
      await off(id);
      return unheardOf((await talk("confirm")).body as ActionAnswer, "lost", more, forgets);
    };
    for (const forgets of [true, false]) {
      const nodes = forgets ? "nobody has a record of it" : "they know that it never got there";
      await world();
      await set();
      const put = await lost(order().id, () => added(50), forgets);
      same(`somebody adds money, and ${nodes}: that isn't the order's`, [put.said, put.signed, there(USDC), holds(USDC), order().state], [[OFF], 1, 0n, $(150), "cancelled"]);

      await world(100, SOME);
      await set();
      const first = order();
      const sells = await set(() => sale({ move_percent: 20 }));
      const paid = await lost(first.id, () => fill(sells.id), forgets);
      same(`another order is sold, and ${nodes}: nor is that`, [paid.said, paid.signed, there(USDC), holds(USDC), actions().slice(0, 2).map((a) => a.state)], [[OFF], 1, 0n, $(120), ["cancelled", "resting"]]);
      same("which has its own news", await looks(), ["It got to your price. It was sold for $20."]);

      // A purchase that never got there, and an order that buys the same coin.
      await world();
      const o = await set();
      await buys(20);
      const yes = (await talk("confirm")).body as ActionAnswer;
      chain.down = "sendTransaction";
      const is = await passing(() => handed(yes.action.id, { signed: sign(yes.job) }));
      fill(o.id);
      Object.assign(chain, { down: null, forgets });
      chain.height += 1_500;
      pass(3 * 60_000);
      const bought = () => actions().find((a) => a.kind === "buy")!.state;
      if (is.action.state === "working") same(`a purchase is lost, an order brings the same coin, and ${nodes}: for a while nobody can tell`, [(await hand(yes.action.id, { look: true })).body.reply, bought()], [null, "working"]);
      same("the order has its news", await looks(), [BOUGHT]);
      pass(9 * 60_000);
      same("and the purchase never was", [is.action.state === "working" ? (await device({ ...is, job: null })).said : [is.reply], bought(), holds(COIN), holds(USDC)], [["That didn't go through. Nothing was spent."], "failed", SOME, $(80)]);
    }
  },

  "what nobody has a record of, and something else speaks for": async () => {
    // As much as was to be set aside lies in the vault, and none of his orders has it there.
    await world();
    chain.world = new Map([...chain.world, [accountOf(USDC, vault()).toBase58(), held(USDC, $(20), { owner: vault() })]]);
    await waits();
    const first = (await talk("confirm")).body as ActionAnswer;
    const now = await handed(first.action.id, { signed: sign(first.job) }); // signed in
    const end = await unheardOf(now, "lost", () => {}, false);
    same("money that lies there already doesn't set an order", [end.said, order().state, holds(USDC)], [[NO], "failed", $(100)]);

    // As much lies there for another one. What left the wallet can't be told, and nobody remembers.
    await world();
    await set();
    await waits();
    const two = (await talk("confirm")).body as ActionAnswer;
    const gone = await unheardOf(two, "lost", () => {}, true);
    same("nor does what lies there for another one", [gone.said, order().state, (await listed()).length, there(USDC), holds(USDC)], [[NO], "failed", 1, $(20), $(80)]);

    // A purchase got there. Its dollars don't show, because others came in, and nor does the coin, because
    // an order buys the same one. But that one's stays in the vault.
    await world();
    const turns = await set(() => waits(ENDS));
    await buys(20);
    const yes = (await talk("confirm")).body as ActionAnswer;
    chain.down = "getSignatureStatuses";
    const is = await passing(() => handed(yes.action.id, { signed: sign(yes.job) }));
    fill(turns.id);
    added(50);
    Object.assign(chain, { down: null, forgets: true });
    chain.height += 1_500;
    same("the order is bought meanwhile", await looks(), [`${BOUGHT} Now it waits to be sold.`]);
    pass(11 * 60_000);
    const { said } = await device({ ...is, job: null });
    say(said.length === 1 && /^Done\. You got 7,9\d\d It\.$/.test(said[0]), "what an order has in the vault doesn't speak against a purchase", [is.action.state, said]);
  },

  "their word, and where the money is": async () => {
    await world();
    const o = await set(() => waits(ENDS));
    fill(o.id);
    o.orderState = "filled";
    same("they call it filled once it is bought: it still waits to be sold", [await looks(), await listed(), there(COIN)], [[`${BOUGHT} Now it waits to be sold.`], [["Sell all of it", "At $0.0027 or $0.00203", null]], SOME]);
    same("however long", [await later(), order().state], [[], "resting"]);
    o.orderState = "open";
    fill(o.id);
    same("and then it is sold", [await looks(), order().state], [["It got to your price. It was sold for $20."], "done"]);

    await world();
    const half = await set();
    fill(half.id, 0.5);
    half.orderState = "filled";
    same("they call it filled, and half of it lies there", [await looks(), order().state, await listed(), there(USDC)], [[], "resting", [["Buy $20", "At $0.00225", 10]], $(10)]);

    // They call it filled, and say that nothing of it is left. All of it lies there.
    for (const [what, how] of [["buys", () => waits()], ["sells", () => sale({ move_percent: 20 })]] as const) {
      await world(100, SOME);
      const odd = await set(how);
      Object.assign(odd, { orderState: "filled", used: odd.raw });
      pass(2 * 3_600_000);
      same(`one that ${what} isn't over as long as all of it lies there`, [await looks(), order().state, (await listed()).length], [[], "resting", 1]);
    }
    // The same of one that has bought, and they don't say what.
    await world();
    const mute = await set(() => waits(ENDS));
    fill(mute.id);
    mute.orderState = "filled";
    trigger.retouch = (path, answer) => void (/history/.test(path) && (answer.orders as Row[]).forEach((x) => x.events.forEach((v: Row) => delete v.outputAmount)));
    same("nor is one whose coin lies there, and they don't say so", [await looks(), order().state, there(COIN)], [[], "resting", SOME]);
    trigger.retouch = () => {};
    // A unit is left behind by rounding.
    await world();
    fill((await set()).id);
    chain.world = new Map([...chain.world, [accountOf(USDC, vault()).toBase58(), held(USDC, 1n, { owner: vault() })]]);
    same("a unit that is left there keeps nothing open", [await looks(), order().state], [[BOUGHT], "done"]);

    // Two at once: the vault is one, and whose money it is they have to say.
    for (const [what, ran, filled] of [["the older", 0, 1], ["the newer", 1, 0]] as const) {
      await world();
      const two = [await set(() => waits({ usd: 20 })), await set(() => waits({ usd: 30, move_percent: -20 }))];
      const it = (n: number) => order(n - 2);
      it(ran).plan.until = Date.now() - 1_000;
      expire(two[ran].id, false);
      fill(two[filled].id);
      const got = filled ? "12,000 It for $30" : "8,000 It for $20";
      same(`${what} ran out and isn't back, the other one was there`, [await looks(), it(ran).state, it(filled).state, there(USDC)], [[`It got to your price. You got ${got}.`], "resting", "done", $(ran ? 30 : 20)]);
      same("and it stays in sight", [(await listed()).map((w) => w[1]), await looks()], [["Coming back"], []]);
      expire(two[ran].id);
      same("until it is back", [await looks(), there(USDC)], [[`Your order for It ran out. $${ran ? 30 : 20} is free again.`], 0n]);
    }

    // It bought, waits to be sold, and its time is up.
    await world();
    const then = await set(() => waits(ENDS));
    fill(then.id);
    await looks();
    order().plan.until = Date.now() - 1_000;
    expire(then.id, false);
    same("its coins aren't back yet: nothing is over", [await looks(), await later(), order().state, there(COIN), (await listed()).map((w) => w[1])], [[], [], "resting", SOME, ["Coming back"]]);
    const { usd } = (await card())!.wallet!;
    say(Math.abs(usd! - 102.4) < 0.1, "and they still count", usd);
    expire(then.id);
    same("then they are back", [await looks(), holds(COIN)], [["Your order for It ran out. You got 8,000 It for $20 before that. Your It is free again."], SOME]);

    // What they say is left is a unit more than what they pay back.
    await world();
    const odd = await set();
    fill(odd.id, 0.5);
    trigger.retouch = (path, answer) => void (/history/.test(path) && (answer.orders as Row[]).forEach((x) => (x.remainingInputAmount = String(BigInt(x.remainingInputAmount) + 1n))));
    await off(order().id);
    same("a unit of rounding keeps nothing locked up", [(await confirm()).end!.said, there(USDC), order().state], [["Done. It's off, and $10 is free again. You got 4,000 It for $10 before that."], 0n, "cancelled"]);
  },

  "whose money lies in the vault": async () => {
    const { shareIn } = load("./orders") as typeof import("./orders");
    const U = USDC.toBase58();
    const old = new Date(Date.now() - 120_000);
    const row = (id: string, raw: string, at = old) => ({ id, endedAt: at, placed: { holds: [{ token: U, raw }] } }) as never;
    const word = (state: Open["state"], ...raws: bigint[]) => ({ state, last: null, holds: raws.map((raw) => ({ token: U, raw })) }) as unknown as Open;
    const a = row("a", "20");
    for (const [what, vault_, its, others, is] of [
      ["alone it has all there is", 20n, word("toCollect", 20n), [], 20n],
      ["what another one that waits has there is not its own", 50n, word("toCollect", 20n), [[row("b", "30"), word("waits", 30n)]], 20n],
      ["as much as it has there by now, and not as it had", 35n, word("toCollect", 20n), [[row("b", "30"), word("waits", 15n)]], 20n],
      ["one that was set a moment ago can be missing in what a node told", 20n, word("toCollect", 20n), [[row("b", "30", new Date()), word("waits", 30n)]], 20n],
      ["one that was traded a moment ago as well", 20n, word("toCollect", 20n), [[row("b", "30"), { ...word("waits", 30n), last: Date.now() }]], 20n],
      ["two that both are to be fetched, and one is back: nobody knows which", 20n, word("toCollect", 20n), [[row("b", "20"), word("toCollect", 20n)]], 20n],
      ["nobody knows how the other one stands", 20n, word("toCollect", 20n), [[row("b", "20"), null]], 20n],
      ["they say that it is gone, and what there is is another one's", 30n, word("back"), [[row("b", "30"), word("waits", 30n)]], 0n],
      ["the same with one that nobody can read", 30n, word("filled"), [[row("b", "30"), null]], 0n],
      ["they say that it is gone, and it is there", 50n, word("back"), [[row("b", "30"), word("waits", 30n)]], 20n],
    ] as [string, bigint, Open, [never, Open | null][], bigint][]) {
      const words = new Map<string, Open>([["a", its], ...others.flatMap(([x, o]): [string, Open][] => (o ? [[(x as Row).id, o]] : []))]);
      same(what, shareIn(new Map([[U, vault_]]), a, its, [a, ...others.map(([x]) => x)], words)(U), is);
    }
  },

  "one that can't be read": async () => {
    /** Theirs says of the first one what nobody here knows. */
    const unread = (id: string) => (trigger.retouch = (path, answer) => void (/history/.test(path) && (answer.orders as Row[]).forEach((x) => x.id === id && (x.orderState = "paused"))));
    await world();
    const one = await set();
    const two = await set(() => waits({ move_percent: -20 }));
    unread(one.id);
    fill(two.id);
    same("keeps no other one's news back", [await looks(), actions().filter((a) => a.kind === "order").map((a) => a.state)], [[BOUGHT], ["resting", "done"]]);
    same("and stays as it was", [await later(), await listed()], [[], [["Buy $20", "At $0.00225", 20]]]);
    trigger.retouch = () => {};
    fill(one.id);
    same("until it can be read", await later(), [BOUGHT]);

    await world(100, SOME);
    const first = await set();
    const stop = await set(() => sale({ move_percent: -20 }));
    unread(first.id);
    stop.orderState = "pending_withdraw";
    pass(2 * 3_600_000);
    same("nor anybody's money", [await later(), there(COIN), there(USDC)], [[COIN_CAME], 0n, $(20)]);
  },

  "the day's loss counts what traded by itself": async () => {
    const LOST = /^I'm down \$\d+(\.\d\d)? today, and \$15 is the most I may lose in a day\./;
    const was = PRICE[IT];
    /** An order has bought, the coin fell by more than half since, and nobody has looked. */
    const falls = async (o: object = {}, ready: () => unknown = () => {}) => {
      PRICE[IT] = was;
      await world(120, 0n, { rules: { positionUsd: 100, dayLossUsd: 15, can: ["tokens", "stocks"] } });
      await ready();
      const it = await set(() => waits({ usd: 50, move_percent: -20, ...o }));
      fill(it.id);
      pass(120_000);
      PRICE[IT] = [was[0] * 2n, was[1] * 5n];
      Object.assign(market, { coin: 0.001, listed: { ...market.listed, [IT]: 0.001 } });
    };
    const more = async () => told(await buys(10)) ?? "";
    try {
      await falls();
      say(LOST.test(await more()), "a purchase right after it is held against it", await more());
      same("and its news is still to come", await looks(), ["It got to your price. You got 20,000 It for $50."]);
      await falls();
      const waiting = told(await waits({ usd: 10 })) ?? "";
      say(LOST.test(waiting), "and so is one that waits", waiting);

      let odd = "";
      await falls({}, async () => (odd = (await set(() => waits({ usd: 10 }))).id));
      trigger.retouch = (path, answer) => void (/history/.test(path) && (answer.orders as Row[]).forEach((x) => x.id === odd && (x.orderState = "settling")));
      say(LOST.test(await more()), "also with another one that nobody can read", await more());

      await falls();
      trigger.says = Array.from({ length: 40 }, () => ({ to: /history/, status: 503 }));
      same("where nobody answers he doesn't buy", await more(), "I can't check what I hold right now. Nothing was done. Try again in a moment.");
      trigger.says = [];
      say(LOST.test(await more()), "until somebody does", await more());

      // Read back before it fell, and said yes to after.
      await falls();
      Object.assign(market, { coin: 0.0025, listed: { ...market.listed, [IT]: 0.0025 } });
      PRICE[IT] = was;
      const back = await more();
      say(/Say confirm/.test(back), "before the fall it is read back", back);
      PRICE[IT] = [was[0] * 2n, was[1] * 5n];
      Object.assign(market, { coin: 0.001, listed: { ...market.listed, [IT]: 0.001 } });
      const { yes } = await confirm();
      say(LOST.test(yes.reply ?? "") && yes.job === null, "and after it not done", yes.reply);
    } finally {
      PRICE[IT] = was;
    }
  },

  "they take the stop, and say nothing more": async () => {
    const busy = () => (trigger.says = Array.from({ length: 12 }, () => ({ to: /history/, status: 503 })));
    for (const how of ["busy", "no chain"] as const) {
      await world(100, SOME);
      const o = await set(() => sale({ move_percent: -20 }));
      await off(order().id);
      if (how === "busy") busy();
      else chain.down = "simulateTransaction";
      const { yes, end } = await confirm();
      same(`${how}: it is off, and that is what he says`, [end!.said[0] ?? yes.reply, o.orderState], [NOT_BACK, "pending_withdraw"]);
      trigger.says = [];
      chain.down = null;
      same("and what his card says", await listed(), [["Sell all of it", "Coming back", null]]);
      // Their list is behind what they said themselves.
      o.orderState = "open";
      same("also where their list hasn't caught up", [await looks(), await listed()], [[], [["Sell all of it", "Coming back", null]]]);
      o.orderState = "pending_withdraw";
      same("for ten minutes nobody tries again", [await looks(), there(COIN)], [[], SOME]);
      pass(11 * 60_000);
      same("and then it comes back", [await looks(), there(COIN), order().state], [[COIN_CAME], 0n, "cancelled"]);
    }
    // They took it, and it goes on waiting all the same.
    await world();
    const on = await set();
    await off(order().id);
    await hand((await talk("confirm")).body.action!.id, { failed: true });
    on.orderState = "open";
    same("for a while their list can be wrong", [await looks(), await listed()], [[], [["Buy $20", "Coming back", 20]]]);
    pass(11 * 60_000);
    same("and then it is right", [await looks(), await listed()], [[], [["Buy $20", "At $0.00225", 20]]]);
    // Nobody knows whether it was heard. It goes on waiting, so it was not.
    await world();
    await set();
    trigger.says = [{ to: /cancel/, status: 503 }, { to: /cancel/, status: 503 }, { to: /cancel/, status: 503 }];
    await off(order().id);
    same("it isn't off where they never took it", [(await confirm()).yes.reply, await listed()], ["I couldn't call that off just now. Try again in a moment.", [["Buy $20", "At $0.00225", 20]]]);
    order().plan.until = Date.now() - 1_000;
    expire(book[0].id);
    same("and when its time is up, that is what ended it", await looks(), ["Your order for It ran out. $20 is free again."]);
  },

  "what he begins himself": async () => {
    await world();
    const o = await set();
    o.orderState = "pending_withdraw";
    pass(2 * 3_600_000);
    const [n] = (await asks()).body.news;
    same("bringing one back is for the phone to sign", [n.reply, n.job?.do, n.action.title], [null, "sign", "Bring back $20"]);
    same("where it can't, nothing is said", told(await hand(n.action.id, { failed: true })), null);
    same("and it doesn't stand among what he did", (await past()).map((a) => a.title), ["Buy $20 of IT at $0.00225"]);
    same("nobody tries again at once", [await looks(), await listed()], [[], [["Buy $20", "Coming back", 20]]]);
    pass(11 * 60_000);
    same("but ten minutes later", [await looks(), (await past()).map((a) => a.title), wrong()], [[CAME], ["Bring back $20", "Buy $20 of IT at $0.00225"], null]);

    // He is buying something at that moment.
    await world();
    (await set()).orderState = "pending_withdraw";
    pass(2 * 3_600_000);
    await buys(20);
    const yes = (await talk("confirm")).body as ActionAnswer;
    same("while something else is under way he begins nothing", [await looks(), there(USDC)], [[], $(20)]);
    await device(yes);
    same("and doesn't wait any longer than that", [await looks(), there(USDC)], [[CAME], 0n]);
  },

  "its news is told until a phone has it": async () => {
    await world();
    fill((await set()).id);
    same("an answer that gets lost", (await asks()).body.news.map((n) => n.reply), [BOUGHT]);
    for (const [what, heard_] of [
      ["nothing was heard", []],
      ["something else was", [{ action: order().id, reply: "Done." }]],
      ["another one's was", [{ action: "somebodyelse", reply: BOUGHT }]],
      ["nonsense", "all of it"],
      ["more nonsense", [null, 7, { action: order().id }, { reply: BOUGHT }, { action: [order().id], reply: BOUGHT }]],
    ] as [string, unknown][]) {
      const got = await asks(heard_);
      same(`${what}: it is told again`, [got.status, got.body.news?.map((n) => n.reply)], [200, [BOUGHT]]);
    }
    same("without a word it is told too", (await call<OrderNews>("agents/[model]/orders", "POST", { params: { model: "claude" } })).body.news.length, 1);
    same("once a phone has it, it is over", [(await asks([{ action: order().id, reply: BOUGHT }])).body.news, (await asks()).body.news], [[], []]);

    await world();
    fill((await set()).id);
    await asks();
    pass(8 * 24 * 3_600_000);
    same("a week later it is no news any more", (await asks()).body.news, []);

    // Two things happen before a phone hears of the first.
    await world();
    const o = await set(() => waits(ENDS));
    fill(o.id);
    await asks();
    fill(o.id);
    same("the later one is what is told", await looks(), ["It got to your price. It was sold for $20."]);

    // It was told, and goes on waiting to be sold.
    await world();
    fill((await set(() => waits(ENDS))).id);
    same("that it was bought", await looks(), [`${BOUGHT} Now it waits to be sold.`]);
    pass(2 * 3_600_000);
    same("is no news to another phone hours later", await looks(new Set()), []);
  },

  "one that never came up": async () => {
    /** On chain, and they made nothing of it, a minute later neither. */
    const aside = async () => {
      await world();
      await waits();
      trigger.lands = "orphan";
      let now = (await talk("confirm")).body as ActionAnswer;
      for (let n = 0; n < 2; n++) now = await handed(now.action.id, { signed: sign(now.job) });
      for (let n = 0; n < 2; n++) {
        older(order(), 61_000);
        now = await handed(now.action.id, { look: true });
      }
      same("it is set aside, and not up", [now.reply, await listed(), wrong(), handIns()], [ASIDE, [["Buy $20", "Not up yet", 20]], null, 2]);
    };
    await aside();
    trigger.lands = "yes";
    same("for ten minutes they don't get it again", [await looks(), handIns()], [[], 2]);
    pass(11 * 60_000);
    same("then it is up", [await looks(), handIns(), await listed(), order().outcome, wrong()], [["Your order for It is up now, and waiting for its price."], 3, [["Buy $20", "At $0.00225", 20]], "Waits at $0.00225", null]);
    fill(book[0].id);
    same("and is bought like any other", await looks(), [BOUGHT]);

    await aside();
    same("called off while they make nothing of it", [(await slide({ cancel: order().id })).body.reply, handIns(), order().state, wrong()], [NOT_UP, 3, "resting", null]);
    same("not handed in twice within a minute", [(await slide({ cancel: order().id })).body.reply, handIns()], [NOT_UP, 3]);
    pass(61_000);
    trigger.lands = "yes";
    const got = await slide({ cancel: order().id });
    same("once they do it is made, and off", [(await device(got.body)).said, handIns(), order().state, wrong(), await later()], [[OFF], 4, "cancelled", null, []]);

    await aside();
    trigger.lands = "yes";
    pass(11 * 60_000);
    order().plan.until = Date.now() - 1_000;
    same("its time is up, and it never was: the money comes back", [await looks(), order().state, wrong()], [["Your order for It ran out. $20 is free again."], "expired", null]);
  },

  "two that never came up": async () => {
    await world();
    for (const price of [-10, -20]) {
      await waits({ move_percent: price });
      trigger.lands = "orphan";
      let now = (await talk("confirm")).body as ActionAnswer;
      while (now.job) now = await handed(now.action.id, { signed: sign(now.job) });
      for (let n = 0; n < 2; n++) {
        older(order(), 61_000);
        now = await handed(now.action.id, { look: true });
      }
    }
    trigger.lands = "yes";
    const before = handIns();
    /** Which of the two was handed in since. */
    const which = () => heard.filter((h) => h.path === "/orders/price").slice(before).map((h) => [0, 1].find((n) => order(n).built.desk.request === h.body.depositRequestId));
    pass(11 * 60_000);
    // They have no answer to it.
    trigger.says = [{ to: /^\/orders\/price$/, status: 500 }];
    same("the older one is handed in first", [await looks(), which()], [[], [0]]);
    pass(11 * 60_000);
    const up = "Your order for It is up now, and waiting for its price.";
    same("and doesn't keep the other one waiting", [await looks(), which()], [[up, up], [0, 1, 0]]);
  },

  "one that runs out and isn't paid back": async () => {
    await world();
    const o = await set();
    expire(o.id, false);
    for (const x of [o, order().plan]) x["until" in x ? "until" : "expiresAt"] = Date.now() - 30 * 60_000;
    same("half an hour later it may still come by itself", [await looks(), await listed()], [[], [["Buy $20", "Coming back", 20]]]);
    o.expiresAt = order().plan.until = Date.now() - 2 * 3_600_000;
    same("after an hour it is fetched", [await looks(), order().state, wrong()], [["Your order for It ran out. $20 is free again."], "expired", null]);

    await world();
    const no = await set();
    expire(no.id, false);
    trigger.fetches = false;
    no.expiresAt = order().plan.until = Date.now() - 2 * 3_600_000;
    same("where they don't let it be fetched it stays in sight", [await later(), order().state, await listed(), wrong()], [[], "resting", [["Buy $20", "Coming back", 20]], null]);
    say(heard.filter((h) => h.path.startsWith("/orders/price/cancel/")).length <= 3 * 3, "and is tried once in ten minutes", heard.length);
  },

  "a node that is a moment behind": async () => {
    const LAST = () => chain.landed!.at(-1)!;
    await world();
    await set();
    chain.world = LAST().before;
    const then = (await card())!.wallet!;
    same("one was set: its money is not free", [then.cashUsd, Math.round(then.usd!), then.waits[0].usd], [80, 102, 20]);
    chain.world = LAST().after;
    await off(order().id);
    await confirm();
    chain.world = LAST().before;
    const back = (await card())!.wallet!;
    same("it came back: it is", [back.cashUsd, Math.round(back.usd!), back.waits], [100, 102, []]);

    // It was set just now, and they stop it, before the node has seen it.
    await world();
    const fresh = await set();
    chain.world = LAST().before;
    say(/^Buying \$20 of It\./.test(told(await buys(20)) ?? ""), "what it hasn't seen keeps nobody from buying", told(await buys(20)));
    fresh.orderState = "pending_withdraw";
    same("and ends no order", [await looks(), order().state], [[], "resting"]);
    chain.world = LAST().after;
    pass(11 * 60_000);
    same("which comes back later", [await looks(), there(USDC)], [[CAME], 0n]);

    // Bought since, and nobody has asked the desk.
    for (const ends of [{}, { take_profit_percent: 20, stop_loss_percent: 10 }]) {
      await world();
      const o = await set(() => waits(ends));
      order().endedAt = new Date(Date.now() - 120_000);
      fill(o.id);
      const w = (await card())!.wallet!;
      same(`bought since${"take_profit_percent" in ends ? ", and it waits there to be sold" : ""}: all of it is there once`, [w.cashUsd, Math.round(w.usd!), w.held[0].units], [80, 102, 8_000]);
    }
  },

  "called off by voice": async () => {
    await world();
    await set();
    const { id } = order();
    const asked = await off(id);
    same("it is read back", [told(asked), asked.body.action?.title, asked.body.action?.lines], ["Calling off the order to buy $20 of It. The $20 is free again then. Say confirm.", "Call off IT: buy $20", [{ name: "Buy $20", value: "At $0.00225" }, { name: "Free again", value: "$20" }]]);
    same("and stands until the yes", [order().state, open().length], ["resting", 1]);
    const { yes, end } = await confirm();
    same("then it is off", [yes.reply, end!.said, end!.signed], ["Calling it off now.", ["Done. It's off, and $20 is free again."], 1]);
    same("the money is back", [holds(USDC), there(USDC), open().length], [$(100), 0n, 0]);
    same("and it waits no more", [order().state, order().outcome, (await card())!.wallet!.waits], ["cancelled", "It was called off.", []]);
    same("nothing more is said of it", await looks(), []);
    same("twice is once", told(await off(id)), "That one isn't waiting any more.");
    same("one nobody has", told(await off("nobody")), "That one isn't waiting any more.");

    const NVDA = { address: STOCK.toBase58() };
    await set(() => waits({ ...NVDA, usd: 15 }));
    same("a price somebody can listen to is said", told(await off(order().id)), "Calling off the order to buy $15 of NVIDIA at $131.93. The $15 is free again then. Say confirm.");
    await world(100, 10_000_000_000n);
    await set(() => sale({ take_profit_percent: 20, percent: 50 }));
    same("one that sells", told(await off(order().id)), "Calling off the order to sell half of your It. Your It is free again then. Say confirm.");
    same("and what comes back", (await confirm()).end!.said, ["Done. It's off, and your It is free again."]);
    same("is the coin", [holds(COIN), there(COIN)], [10_000_000_000n, 0n]);
  },

  "called off, one coin after the other": async () => {
    // Half of it is bought, and of the two each comes back by a transaction of its own.
    await world();
    const half = await set(() => waits(ENDS));
    fill(half.id, 0.5);
    trigger.apart = true;
    await off(order().id);
    const { end } = await confirm();
    same("both are fetched, and told", [end!.said, end!.signed, there(USDC), there(COIN), order().state], [["Done. It's off, and $10 and your It are free again. You got 4,000 It for $10 before that."], 2, 0n, 0n, "cancelled"]);
    same("once", await looks(), []);
  },

  "called off, and nobody there says more": async () => {
    await world();
    await set();
    await off(order().id);
    const yes = (await talk("confirm")).body as ActionAnswer;
    trigger.says = Array.from({ length: 12 }, () => ({ to: /history/, status: 503 }));
    same("it came back, and he says so", [(await device(yes)).said, there(USDC)], [[OFF], 0n]);
    trigger.says = [];
    pass(61_000);
    same("the order is over with the next look, and nothing more is said", [await looks(), order().state, order().outcome], [[], "cancelled", "It was called off. $20 is free again."]);

    // Somebody else has seen its end, and has written it down.
    await world();
    await set();
    await off(order().id);
    const is = (await talk("confirm")).body as ActionAnswer;
    trigger.lands = "lost";
    await passing(() => handed(is.action.id, { signed: sign(is.job) }));
    Object.assign(order(), { state: "cancelled", endedAt: new Date() });
    chain.height += 1_500;
    pass(11 * 60_000);
    same("one that somebody else has seen off is off", (await device({ ...is, job: null })).said, ["Done. It's off."]);
  },

  "called off by a slide": async () => {
    await world();
    await set();
    const got = await slide({ cancel: order().id });
    same("it goes at once", [got.status, got.body.action?.state, got.body.job?.do], [200, "working", "sign"]);
    same("and is off", (await device(got.body)).said, ["Done. It's off, and $20 is free again."]);
    const no = await slide({ cancel: order().id });
    same("a second time there is nothing to call off", [no.status, no.body.message], [409, "That one isn't waiting any more."]);
  },

  "its price was there first": async () => {
    await world();
    const o = await set();
    await off(order().id);
    fill(o.id);
    const { yes } = await confirm();
    same("before the yes", [yes.reply, yes.action?.state, yes.job], [BOUGHT, "failed", null]);
    same("and it is in the books", [order().state, holds(COIN)], ["done", SOME]);
    same("which is told once", await looks(), []);
    await world();
    fill((await set()).id);
    const slid = await slide({ cancel: order().id });
    same("and the same by a slide", [slid.status, slid.body.reply, slid.body.action?.state, slid.body.job, await looks()], [200, BOUGHT, "failed", null, []]);

    // It was stopped, and had bought half by then.
    await world();
    const half = await set();
    fill(half.id, 0.5);
    same("half of it is bought", [await looks(), (await card())!.wallet!.waits[0].usd, (await card())!.wallet!.held[0].units], [[], 10, 4_000]);
    await off(order().id);
    same("and the other half comes back", (await confirm()).end!.said, ["Done. It's off, and $10 is free again. You got 4,000 It for $10 before that."]);
    same("which both are told", [order().state, order().outcome, holds(USDC), holds(COIN)], ["cancelled", "It was called off. You got 4,000 IT for $10 before that.", $(90), 4_000_000_000n]);
    same("once", await looks(), []);

    // It had bought, which he was told, and sold half of that, which he wasn't.
    for (const tells of ["told", "on its way", "never"]) {
      await world();
      const both = await set(() => waits(ENDS));
      fill(both.id);
      if (tells === "told") await looks();
      if (tells === "on its way") await asks(); // (and the phone never got the answer)
      fill(both.id, 200); // (counted by what was paid in: 4,000 of the 8,000 it bought)
      const { body } = await slide({ cancel: order().id });
      const was = tells === "told" ? "Part of it was sold for $10 before that." : "You got 8,000 It for $20 before that, and part of it was sold for $10.";
      same(tells === "told" ? "what he knows already isn't told again" : `and what nobody told him is: ${tells}`, [(await device(body)).said, await looks()], [[`Done. It's off, and your It is free again. ${was}`], []]);
    }
  },

  "called off, and then nobody signs": async () => {
    await world();
    const o = await set();
    await off(order().id);
    const { body } = await talk("confirm");
    same("the device can't", told(await hand(body.action!.id, { failed: true })), NOT_BACK);
    same("it can't fire any more, and lies there", [o.orderState, there(USDC), order().state], ["pending_withdraw", $(20), "resting"]);
    same("for ten minutes nobody tries again", [await looks(), there(USDC)], [[], $(20)]);
    pass(11 * 60_000);
    same("then it comes back by itself", await looks(), [CAME]);
    same("and is over", [order().state, holds(USDC), there(USDC), actions().at(-1)!.title], ["cancelled", $(100), 0n, "Bring back $20"]);
    same("for good", await looks(), []);

    await world();
    await set();
    await off(order().id);
    await hand((await talk("confirm")).body.action!.id, { failed: true });
    pass(11 * 60_000);
    order().plan.until = Date.now() - 1_000;
    same("it was called off, also where its time was up before its money came", await looks(), [CAME]);

    // They stopped it, and from then on nobody hears a word of them.
    await world();
    const cut = await set();
    await off(order().id);
    trigger.retouch = () => {
      if (cut.orderState !== "open") throw new TypeError("fetch failed");
    };
    same("nobody heard that it is stopped", told(await talk("confirm")), "I couldn't call that off just now. Try again in a moment.");
    same("and it is", [cut.orderState, order().state, there(USDC)], ["pending_withdraw", "resting", $(20)]);
    trigger.retouch = () => {};
    same("they are asked at once, and not within the hour", [await looks(), await listed()], [[], [["Buy $20", "Coming back", 20]]]);
    pass(11 * 60_000);
    same("and its money comes back", [await looks(), there(USDC), holds(USDC)], [["Your order for It was called off. $20 is free again."], 0n, $(100)]);

    // Whichever look into the wallet stays without an answer: by then it is off, and he says so.
    let looks_ = 0;
    const unseen = async (last: number) => {
      await world();
      await set();
      await off(order().id);
      looks_ = 0;
      chain.deaf = (method, [keys]) => method === "getMultipleAccounts" && [OWNER, accountOf(USDC)].every((k, n) => (keys as string[])[n] === String(k)) && ++looks_ === last;
      const yes = (await talk("confirm")).body as ActionAnswer;
      chain.deaf = null;
      return yes.job ? "made" : yes.reply;
    };
    await unseen(0);
    const ends = [];
    for (let n = looks_; n > 0; n--) ends.push(await unseen(n));
    say(ends.includes("made") && ends.every((x) => x === "made" || x === NOT_BACK), "it is called off also where nobody can look into the wallet", ends);
  },

  "one that runs out": async () => {
    await world();
    const o = await set();
    order().plan.until = Date.now() - 1_000;
    expire(o.id, false);
    const { length } = heard;
    same("as long as its money is there it isn't over", [await looks(), order().state], [[], "resting"]);
    say(heard.slice(length).some((h) => /history/.test(h.path)), "but they are asked at once, and not within the hour", heard.slice(length));
    await world();
    const then = await set();
    order().plan.until = Date.now() - 1_000;
    expire(then.id);
    same("then it is", await looks(), ["Your order for It ran out. $20 is free again."]);
    same("and stands so", [order().state, order().outcome, holds(USDC)], ["expired", "It ran out. $20 is free again.", $(100)]);

    await world(100, SOME);
    const sells_ = await set(() => sale({ stop_loss_percent: 20 }));
    expire(sells_.id);
    same("one that somebody stopped elsewhere", await looks(), [COIN_CAME]);
  },

  "one that breaks off where it lies": async () => {
    await world();
    const o = await set();
    o.orderState = "pending_withdraw";
    same("nobody asks as long as its money is there", [await looks(), order().state], [[], "resting"]);
    older(order(), 2 * 3_600_000);
    same("but for once an hour, and then it is brought back", await looks(), [CAME]);
    same("to where it came from", [holds(USDC), there(USDC), order().state], [$(100), 0n, "cancelled"]);

    await world(100, SOME);
    const sells = await set(() => sale({ stop_loss_percent: 20 }));
    sells.orderState = "pending_withdraw";
    older(order(), 2 * 3_600_000);
    same("one that was to sell gives the coin back", [await looks(), there(COIN)], [[COIN_CAME], 0n]);

    await world();
    const both = await set(() => waits(ENDS));
    fill(both.id);
    both.orderState = "pending_withdraw";
    same("one that had bought isn't waiting to be sold any more", await looks(), ["Your order for It was called off. You got 8,000 It for $20 before that. Your It is free again."]);
  },

  "his limits count what waits": async () => {
    await world();
    await set(() => waits({ usd: 30 }));
    same("a purchase", told(await buys(25)), "That's over your $50 a position. $30 already waits to buy It.");
    same("and another one that waits", told(await waits({ usd: 25 })), "That's over your $50 a position. $30 already waits to buy It.");
    await buys(20);
    await confirm();
    say(/^That's over your \$50 a position\. I already have \$19\.9\d in It, and \$30 waits to buy more\.$/.test(told(await buys(2)) ?? ""), "the two together", told(await buys(2)));
    fill(book[0].id);
    await looks();
    say(/^That's over your \$50 a position\. I already have \$49\.9\d in It\.$/.test(told(await buys(2)) ?? ""), "bought, it is counted once", told(await buys(2)));

    await world();
    await waits({ usd: 30 });
    await make.agentWallet.updateMany({ where: {}, data: { positionUsd: 20 } });
    same("they are looked at again at the yes", [told(await talk("confirm")), order().state, heard.length], ["That's over your $20 a position.", "cancelled", 0]);
    await make.agentWallet.updateMany({ where: {}, data: { positionUsd: 50 } });
    await waits({ usd: 30 });
    // Changed on his card while the deposit is being made.
    trigger.retouch = (path) => {
      if (path === "/deposit/craft") void make.agentWallet.updateMany({ where: {}, data: { pausedAt: new Date() } });
    };
    same("and once it is made", (await confirm()).end!.said, ["I'm paused, so nothing was set aside."]);
    same("of which nobody has heard", [there(USDC), book.length], [0n, 0]);

    same("paused he buys nothing at a price either", told(await waits()), "I'm paused. Say start, and I'll trade again.");
    await world(100, SOME);
    await make.agentWallet.updateMany({ where: {}, data: { pausedAt: new Date() } });
    same("but what he has can wait to be sold", told(await sale({ stop_loss_percent: 20 })), "If It drops 20%, I sell all of it. Say confirm.");
    await world();
    await set();
    same("and what waits still fills, which he says", told(await ask("propose_pause", { paused: true })), "I'll stop buying until you start me again. What already waits for its price still fills. Say confirm.");
  },

  "ten of them": async () => {
    await world();
    await set(() => waits({ usd: 10 }));
    const [a] = actions();
    for (let n = 1; n < 10; n++) await make.agentAction.create({ data: { ...a, id: `order${n}`, placed: { ...a.placed, holds: [] } } });
    same("are as many as can wait", told(await waits({ usd: 10 })), "10 orders are waiting already. One of them has to be called off first.");
    await world(100, SOME);
    await set(() => sale({ move_percent: 20, percent: 60 }));
    const [s] = actions();
    for (let n = 1; n < 10; n++) await make.agentAction.create({ data: { ...s, id: `order${n}`, placed: { ...s.placed, holds: [] } } });
    same("of whatever kind", told(await sale({ move_percent: 20 })), "10 orders are waiting already. One of them has to be called off first.");
  },

  "what it costs to set one": async () => {
    await start(given(100), { orders: true });
    Object.assign(market, { listed: { [IT]: 0.0025 } });
    await waits();
    const { end } = await confirm();
    same("a wallet without the network's own coin gets some first", [end!.signed, end!.said, there(USDC)], [3, ["Done. It's waiting for its price."], $(20)]);
    say(lamports(OWNER) > 10_000_000n && holds(USDC) > $(78), "out of what is free", [lamports(OWNER), holds(USDC)]);

    for (const [usd, asks, said] of [
      [12, 12, "I need a dollar or two free beside it. Make it a little less."],
      [11, 11, "The smallest order that waits is $10. I need a dollar or two free beside it."],
      [30, 30, "If It falls 10%, I buy $28.80 of it. Say confirm."],
    ] as [number, number, string][]) {
      await start(given(usd), { orders: true });
      Object.assign(market, { listed: { [IT]: 0.0025 } });
      same(`all of ${usd} dollars`, told(await waits({ usd: asks })), said);
    }
    // The network's coin is so cheap that it comes out of ten dollars, which are then less than ten.
    await start(given(10.3), { orders: true });
    Object.assign(market, { listed: { [IT]: 0.0025 }, sol: 20, oracle: 20 });
    same("and what it takes may not make it too small", told(await waits({ usd: 10 })), "The smallest order that waits is $10. I need a dollar or two free beside it.");
    await start(given(0, withCoins(SOME)), { orders: true });
    Object.assign(market, { listed: { [IT]: 0.0025 } });
    same("to sell, where no dollar is free", told(await sale({ move_percent: 20 })), "I need a dollar or two free to set that. Add a little money first.");
  },

  "what is free to send back": async () => {
    await world();
    await set(() => waits({ usd: 30 }));
    const back = (o: object) => ask("propose_withdraw", { usd: null, everything: false, ...o });
    same("is what doesn't wait", told(await back({ usd: 80 })), "There's $70 free. $30 waits for its price.");
    same("all of it is all that is free", told(await back({ everything: true })), "I'll send $70 back to your balance. $30 waits for its price, and stays here. Say confirm.");
    say((await confirm()).end!.action.state === "done" && holds(USDC) < 10_000n && there(USDC) === $(30), "and goes", [holds(USDC), there(USDC)]);
    same("then there is nothing free", told(await back({ everything: true })), "Nothing is free to send back. $30 waits for its price, and would have to be called off first.");
    say((await card())!.wallet!.usd! > 30, "but the wallet is not empty", (await card())!.wallet);
  },

  "what can become of a deposit": async () => {
    for (const [lands, said, is] of [
      ["yes", SET, "resting"],
      ["unheard", SET, "resting"],
      ["late", SET, "resting"],
      ["lost", NO, "failed"],
      ["unsent", NO, "failed"],
      ["fails", NO, "failed"],
    ] as const) {
      await world();
      await waits();
      const yes = (await talk("confirm")).body as ActionAnswer;
      const now = await handed(yes.action.id, { signed: sign(yes.job) }); // signed in
      Object.assign(trigger, { lands });
      if (lands === "fails") chain.fails = { err: { InstructionError: [4, { Custom: 1 }] }, logs: [] };
      const end = await passing(() => device(now));
      chain.fails = null;
      trigger.lands = "yes";
      same(`${lands}: he says what is so`, [end.said, order().state, wrong()], [[said], is, null]);
      same("nothing more comes of it", [await later(), order().state, wrong(), paidIn()], [[], is, null, is === "resting" ? 1 : 0]);
      say(Math.abs((await card())!.wallet!.usd! - 102.4) < 0.1, "and the wallet is worth what it was", (await card())!.wallet);
    }
  },

  "a deposit they have no order for": async () => {
    for (const lands of ["orphan", "no"] as const) {
      /** It is on chain, and they made nothing of it. */
      const begun = async () => {
        await world();
        await waits();
        trigger.lands = lands;
        let now = (await talk("confirm")).body as ActionAnswer;
        for (let n = 0; n < 2; n++) now = await handed(now.action.id, { signed: sign(now.job) });
        same(`${lands}: nothing is said before it is certain`, [now.reply, now.action.state, now.job, there(USDC), book.length], [null, "working", null, $(20), 0]);
        older(order(), 61_000);
        return now;
      };
      let now = await begun();
      trigger.lands = "yes";
      same("a minute later the same bytes are handed in once more, and that makes the order", [(await device(now)).said, wrong(), book.length, paidIn()], [[SET], null, 1, 1]);

      now = await begun();
      const before = handIns();
      await hand(now.action.id, { look: true });
      older(order(), 61_000);
      same("where that helps nothing", (await device(now)).said, [ASIDE]);
      same("they get them no third time", handIns(), before + 1);
      const w = (await card())!.wallet!;
      say(Math.abs(w.usd! - 102.4) < 0.1 && w.waits.length === 1 && wrong() === null, "and it is known where the money is", [w, wrong()]);
      same("as long as they know of none it can't be called off", [await looks(), told(await off(order().id)), (await confirm()).yes.reply], [[], "Calling off the order to buy $20 of It. The $20 is free again then. Say confirm.", NOT_UP]);
      same("and it is not told as off", [order().state, wrong()], ["resting", null]);
    }

    // They have made it, and it shows up late.
    await world();
    await waits();
    Object.assign(trigger, { lands: "unheard", hides: 1e9, again: "no" });
    let now = (await talk("confirm")).body as ActionAnswer;
    for (let n = 0; n < 2; n++) now = await handed(now.action.id, { signed: sign(now.job) });
    for (let n = 0; n < 2; n++) {
      older(order(), 61_000);
      await hand(now.action.id, { look: true });
    }
    same("one that hides", [order().state, order().outcome, paidIn(), book.length], ["resting", "The order isn't up yet", 1, 1]);
    book[0].hidden = 0;
    same("is up as soon as it is seen", await looks(), ["Your order for It is up now, and waiting for its price."]);
    same("and waits like any other", [order().outcome, (await card())!.wallet!.waits[0].when, await later(), wrong()], ["Waits at $0.00225", "At $0.00225", [], null]);
  },

  "what can become of a withdrawal": async () => {
    for (const [lands, said, is, makes] of [
      ["yes", OFF, "cancelled", 1],
      ["unheard", OFF, "cancelled", 1],
      ["late", OFF, "cancelled", 1],
      ["orphan", OFF, "cancelled", 1],
      ["no", OFF, "cancelled", 1],
      ["lost", NOT_BACK, "resting", 3],
      ["unsent", NOT_BACK, "resting", 3],
      // (As long as nothing goes through, a second one isn't even handed out.)
      ["fails", NOT_BACK, "resting", 2],
      ["fails once", OFF, "cancelled", 2],
    ] as const) {
      await world();
      await set();
      await off(order().id);
      const yes = (await talk("confirm")).body as ActionAnswer;
      const fails = lands.startsWith("fails");
      Object.assign(trigger, { lands: fails ? "fails" : lands });
      if (fails) chain.fails = { err: { InstructionError: [2, { Custom: 1 }] }, logs: [] };
      if (lands === "fails once") trigger.retouch = (path) => void (/confirm-cancel/.test(path) && (chain.fails = null));
      const end = await passing(() => device(yes));
      chain.fails = null;
      Object.assign(trigger, { lands: "yes", retouch: () => {} });
      same(`${lands}: he says what is so`, [end.said, order().state, wrong(), heard.filter((h) => h.path.startsWith("/orders/price/cancel/")).length], [[said], is, null, makes]);
      same(is === "resting" ? "nobody tries again before ten minutes are over" : "nothing more is said of it", await looks(), []);
      if (is !== "resting") continue;
      same("and then it comes back by itself", [await later(), order().state, wrong(), holds(USDC)], [[CAME], "cancelled", null, $(100)]);
    }
  },

  "the server dies before any one line to the database": async () => {
    /** At each of them, and what is wrong after it. */
    const dies = async (ready: () => Promise<unknown>, go: () => Promise<unknown>, is: () => string | null) => {
      const bad: string[] = [];
      let n = 1;
      for (let more = true; more; n++) {
        await ready();
        db.statements = 0;
        db.stopBefore = n;
        await go();
        more = db.stopBefore === Infinity; // it was reached, and the server had to come back
        db.stopBefore = Infinity;
        const at = wrong() ?? is();
        await later();
        const then = at ?? wrong() ?? is();
        if (then) bad.push(`${n}: ${at ? "" : "later "}${then}`);
      }
      return { bad, lines: n - 2 };
    };
    const fits = (...states: string[]) => (states.includes(order().state) ? null : `${order().state}: ${order().outcome}`);

    const sets = await dies(
      () => world(100, 0n, { same: true }).then(() => waits()),
      () => sure(passes),
      // Where the signed one never got there it isn't set, and that is what he says.
      () => fits("resting", "failed") ?? (order().state === "failed" && !/^(That didn't go through|I can't do that right now)/.test(order().outcome) ? order().outcome : null)
    );
    say(sets.bad.length === 0 && sets.lines > 8, `setting one: at each of ${sets.lines} lines`, sets);

    const offs = await dies(
      () => world(100, 0n, { same: true }).then(() => set()).then(() => off(order().id)),
      () => sure(passes),
      () => fits("resting", "cancelled") ?? (order().state === "cancelled" && holds(USDC) !== $(100) ? "it isn't back" : null)
    );
    say(offs.bad.length === 0 && offs.lines > 8, `calling one off: at each of ${offs.lines} lines`, offs);

    const comes = await dies(
      async () => {
        await world(100, 0n, { same: true });
        (await set()).orderState = "pending_withdraw";
        older(order(), 2 * 3_600_000);
      },
      watches,
      () => fits("resting", "cancelled")
    );
    say(comes.bad.length === 0 && comes.lines > 8 && order().state === "cancelled", `bringing one back by itself: at each of ${comes.lines} lines`, comes);
  },

  "its news, and a server that dies": async () => {
    const bad: string[] = [];
    let n = 1;
    for (let more = true; more; n++) {
      await world(100, 0n, { same: true });
      fill((await set()).id);
      db.statements = 0;
      db.stopBefore = n;
      const said = await watches();
      more = db.stopBefore === Infinity;
      db.stopBefore = Infinity;
      if (text(said) !== text([BOUGHT]) || order().state !== "done" || order().outcome !== "You got 8,000 IT for $20." || holds(COIN) !== SOME) bad.push(`${n}: ${text([order().state, order().outcome, said])}`);
    }
    say(bad.length === 0 && n > 5, `at whichever of ${n - 2} lines, it is told, and once`, bad);
  },

  "two at once": async () => {
    const fine = () => wrong() ?? (order().state === "resting" && paidIn() === 1 && book.length === 1 ? null : text([order().state, order().outcome, paidIn(), book.length]));
    const sets = await atEach(async (n) => {
      await world(100, 0n, { same: true });
      await waits();
      const both = await heldUp(n, () => talk("confirm"), () => sure(passes));
      const a = both?.[0].body.action;
      if (!both) await sure(passes);
      else if (a?.state === "working") await through(a.id, both[0].body.job, passes);
      return { more: both !== null, wrong: fine() };
    });
    say(sets.bad.length === 0 && sets.lines > 3, `two yeses, one of them stuck at any of ${sets.lines} lines: one order`, sets);

    const hands = await atEach(async (n) => {
      await world(100, 0n, { same: true });
      await waits();
      const yes = (await talk("confirm")).body as ActionAnswer;
      const { action, job } = await handed(yes.action.id, { signed: sign(yes.job) });
      spoken.length = 0;
      const both = await heldUp(n, () => hand(action.id, { signed: sign(job) }), () => through(action.id, job, passes));
      const first = both?.[0].body;
      if (first?.reply) spoken.push(first.reply);
      if (!both) await through(action.id, null, passes);
      else if (first?.action.state === "working") await through(action.id, first.job, passes);
      // Where the one that has it is stuck for minutes, it is over before it got there.
      const none = order().state === "failed" && paidIn() + book.length === 0;
      const times = spoken.filter((t) => t === (none ? NO : SET)).length;
      return { more: both !== null, wrong: (none ? wrong() : fine()) ?? (!both || times === 1 ? null : `said ${times} times`) };
    });
    say(hands.bad.length === 0 && hands.lines > 4, `two phones that signed it, one of them stuck at any of ${hands.lines} lines: one order or none, told once`, hands);

    const offs = await atEach(async (n) => {
      await world(100, 0n, { same: true });
      await set();
      await off(order().id);
      spoken.length = 0;
      const both = await heldUp(n, () => talk("confirm"), () => sure(passes));
      const a = both?.[0].body.action;
      if (!both) await sure(passes);
      else if (a?.state === "working") await through(a.id, both[0].body.job, passes);
      return { more: both !== null, wrong: wrong() ?? (order().state === "cancelled" && holds(USDC) === $(100) ? null : text([order().state, holds(USDC)])) };
    });
    say(offs.bad.length === 0 && offs.lines > 3, `two that call it off, one of them stuck at any of ${offs.lines} lines`, offs);

    const looks_ = await atEach(async (n) => {
      await world(100, 0n, { same: true });
      fill((await set()).id);
      const [one, other]: Phone[] = [new Set(), new Set()];
      const both = await heldUp(n, () => looks(one), () => looks(other));
      const said = both ?? [[BOUGHT], []];
      const then = await looks(new Set());
      return { more: both !== null, wrong: order().state === "done" && said.every((s) => s.length < 2) && said.flat().length > 0 && then.length === 0 ? null : text([order().state, said, then]) };
    });
    say(looks_.bad.length === 0 && looks_.lines > 3, `two phones that ask after it, one of them stuck at any of ${looks_.lines} lines: each tells it once at most, and then it is over`, looks_);

    const backs = await atEach(async (n) => {
      await world(100, 0n, { same: true });
      (await set()).orderState = "pending_withdraw";
      older(order(), 2 * 3_600_000);
      const both = await heldUp(n, () => looks(new Set()), () => looks(new Set()));
      await later();
      const made = actions().filter((a) => a.kind === "cancel").length;
      return { more: both !== null, wrong: wrong() ?? (order().state === "cancelled" && made === 1 ? null : text([order().state, made])) };
    });
    say(backs.bad.length === 0 && backs.lines > 3, `and two that bring one back, at any of ${backs.lines} lines: it is brought back once`, backs);
  },

  "its price is there while it is called off": async () => {
    const seen = new Set<string>();
    const race = await atEach(async (n) => {
      await world(100, 0n, { same: true });
      const o = await set();
      await off(order().id);
      spoken.length = 0;
      let yes: Got<unknown> | null = null;
      const both = await heldUp(n, async () => {
        yes = await talk("confirm");
        const { action, job, reply } = (yes as Got<ActionAnswer>).body;
        if (reply) spoken.push(reply);
        if (action.state === "working") await through(action.id, job, passes);
      }, async () => void (o.orderState === "open" && fill(o.id)));
      spoken.push(...(await later()));
      const got = holds(COIN) > 0n;
      seen.add(got ? "bought" : "back");
      const news = spoken.filter((t) => t === OFF || t === BOUGHT);
      const is = got
        ? order().state === "done" && holds(COIN) === SOME && holds(USDC) === $(80) && news.length === 1 && news[0] !== OFF
        : order().state === "cancelled" && wrong() === null && news.length === 1 && news[0] === OFF;
      return { more: both !== null, wrong: is ? null : text([order().state, order().outcome, holds(COIN), holds(USDC), there(USDC), spoken]) };
    });
    say(race.bad.length === 0 && race.lines > 4 && seen.size === 2, `at any of ${race.lines} lines: it was bought or it is back, and he says which, once`, race);

    // And while it is called off, the drawer asks after all of them.
    const looked = await atEach(async (n) => {
      await world(100, 0n, { same: true });
      await set();
      await off(order().id);
      spoken.length = 0;
      const said: string[] = [];
      const both = await heldUp(n, async () => {
        const { action, job, reply } = (await talk("confirm")).body as ActionAnswer;
        if (reply) spoken.push(reply);
        if (action.state === "working") await through(action.id, job, passes);
      }, async () => void said.push(...(await looks())));
      const all = [...spoken, ...said, ...(await later())].filter((t) => t !== "Calling it off now.");
      return { more: both !== null, wrong: text(all) === text([OFF]) && order().state === "cancelled" && wrong() === null ? null : text([all, order().state, wrong()]) };
    });
    say(looked.bad.length === 0 && looked.lines > 4, `asked after at any of ${looked.lines} lines: it is off, and he says so once`, looked);
  },

  "its session there": async () => {
    const news = BOUGHT;
    const { openDesk, sealDesk } = load("@/lib/connected-apps/keyCrypto") as typeof import("@/lib/connected-apps/keyCrypto");
    const mine = () => JSON.parse(openDesk(db.rows("agentWallet")[0].desk as string, OWNER.toBase58())!) as { access: string; refresh: string; till: number };
    const keeps = (o: object) => make.agentWallet.updateMany({ where: {}, data: { desk: sealDesk(JSON.stringify({ ...mine(), ...o }), OWNER.toBase58()) } });
    const renewals = () => heard.filter((h) => h.path === "/auth/refresh").length;
    const fills = async () => {
      await world();
      fill((await set()).id);
      heard.length = 0;
    };

    await fills();
    await make.agentWallet.updateMany({ where: {}, data: { desk: null } });
    same("there is none: the wallet signs in once, and then there is the news", [await looks(), await looks()], [[news], []]);

    await fills();
    await keeps({ till: Date.now() + 20_000 });
    same("one that is nearly over is renewed before", [await looks(), renewals()], [[news], 1]);

    await fills();
    trigger.says = [{ to: /history/, status: 401 }];
    same("one that isn't taken any more is renewed, and it is asked again", [await looks(), renewals()], [[news], 1]);

    await fills();
    trigger.says = [{ to: /history/, status: 401 }, { to: /history/, status: 401 }];
    same("where that helps nothing it signs in", [await looks(), await looks(), heard.filter((h) => h.path === "/auth/verify").length], [[news], [], 1]);

    await fills();
    await keeps({ till: Date.now() - 1_000, refresh: "one that was used" });
    same("and where it can't be renewed", [await looks(), await looks()], [[news], []]);

    await fills();
    await keeps({ till: Date.now() - 1_000 });
    trigger.says = [0, 1, 2].map(() => ({ to: /refresh/, status: 503 }));
    same("nobody answers: it is kept for the next time", [await looks(), await looks()], [[], [news]]);

    await fills();
    await keeps({ till: Date.now() - 1_000, since: Date.now() - 16_000 });
    same("whoever was renewing it is gone: then the wallet signs in", [await looks(), await looks(), renewals()], [[news], [], 0]);

    const two = await atEach(async (n) => {
      await fills();
      await keeps({ till: Date.now() - 1_000 });
      const both = await heldUp(n, () => looks(new Set()), () => looks(new Set()));
      const said = both ?? [[news]];
      return { more: both !== null, wrong: said.every((s) => s.length < 2) && said.flat().length > 0 && renewals() === 1 ? null : text([said, renewals()]) };
    });
    say(two.bad.length === 0 && two.lines > 3, `two that need a new one, one of them stuck at any of ${two.lines} lines: it is renewed once`, two);

    await world();
    await waits();
    trigger.hangs = /craft/;
    same("they don't answer while one is set", (await confirm()).end!.said, ["I can't do that right now. Nothing was done. Try again in a moment."]);
    trigger.hangs = null;
    same("and nothing came of it", [there(USDC), book.length, wrong()], [0n, 0, null]);
    same("no secret of it is told or written down as it is", givenAway(), []);
  },

  "what stands in the way of one": async () => {
    process.env.NEXT_PUBLIC_SIGMA_STOCKS_REGION_GATE = "1";
    restart();
    await world();
    const us = { headers: { "x-vercel-ip-country": "US" } };
    const stock = { address: STOCK.toBase58(), side: "buy", ...NOTHING, usd: 20, move_percent: -10 };
    const no = told(await ask("propose_order", stock, us));
    const de = told(await ask("propose_order", stock, { headers: { "x-vercel-ip-country": "DE" } }));
    delete process.env.NEXT_PUBLIC_SIGMA_STOCKS_REGION_GATE;
    restart();
    say(/^Stocks|stock/i.test(no ?? "") && !/Say confirm/.test(no ?? "") && /Say confirm/.test(de ?? ""), "where stocks can't be bought they can't wait to be either", [no, de]);

    await world();
    await set();
    delete process.env.JUPITER_API_KEY;
    same("without its key nothing breaks", [await looks(), (await card())!.wallet!.waits.length, (await card())!.wallet!.cashUsd], [[], 1, 80]);
    await off(order().id);
    same("and nothing is called off", (await confirm()).yes.reply, "I couldn't call that off just now. Try again in a moment.");
  },

  "what they say, and what the chain has": async () => {
    // It failed on chain, and in their book it is paid back.
    await world();
    await set();
    await off(order().id);
    const yes = (await talk("confirm")).body as ActionAnswer;
    Object.assign(trigger, { lands: "fails", believes: true });
    chain.fails = { err: { InstructionError: [2, { Custom: 1 }] }, logs: [] };
    const end = await passing(() => device(yes));
    chain.fails = null;
    Object.assign(trigger, { lands: "yes", believes: false });
    same("nobody says that it is back", [end.said, order().state, wrong()], [[NOT_BACK], "resting", null]);
    const { waits: list, usd } = (await card())!.wallet!;
    say(text([list[0].what, list[0].when, list[0].usd]) === text(["Buy $20", "Coming back", 20]) && usd! > 102, "and it stays in sight", [list, usd]);
    same("however often they are asked", [await later(), order().state, wrong()], [[], "resting", null]);
    // Somebody there puts it right.
    chain.world = new Map([...chain.world, ...moved($(20))]);
    same("until it is there", [await looks(), order().state, wrong()], [[CAME], "cancelled", null]);

    // The same of one that they call filled.
    await world();
    const o = await set();
    o.orderState = "filled";
    same("nor that it was bought", [await later(), order().state, wrong()], [[], "resting", null]);

    // What another one holds there is not this one's.
    await world();
    const one = await set(() => waits({ usd: 20 }));
    await set(() => waits({ usd: 20, move_percent: -20 }));
    expire(one.id);
    actions()[0].plan.until = Date.now() - 1_000;
    same("of two that wait the one that ran out is over", [await looks(), actions().map((a) => a.state), there(USDC)], [["Your order for It ran out. $20 is free again."], ["expired", "resting"], $(20)]);

    // A node that is a moment behind has the money where it was.
    await world();
    await set();
    const now = chain.world;
    chain.world = chain.landed!.at(-1)!.before;
    const c = (await card())!.wallet!;
    say(Math.abs(c.usd! - 102.4) < 0.1 && c.cashUsd === 80, "a moment behind, it is counted once", c);
    same("and nothing is said of it", [await looks(), order().state], [[], "resting"]);
    chain.world = now;
    // One that can't be read says nothing either.
    fill(book[0].id);
    chain.down = "getMultipleAccounts";
    const blind = await looks();
    chain.down = null;
    same("one that can't be read ends nothing", [blind, order().state], [[], "resting"]);
    same("and the next one has the news", await looks(), [BOUGHT]);
  },
}, 4);
