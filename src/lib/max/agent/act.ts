// What Max is asked to do, worked out and read back; and the "confirm" that makes it
// happen.
//
// A model can only ASK for one of these. Which coin it is, what it costs, whether the
// rules allow it and every word of the answer are made here. What is read back is the
// server's own sentence, and the action it is about is the one that is waiting.
//
// The rules are held against an order here before it is read back, again when it was
// confirmed, and once more when it is made (carry.ts), with what the wallet has by then. So
// is its price: one that has become more than a little worse is read back again instead.
//
// ── WHAT WOULD STOP SOMEBODY IS SAID ──
// "About" is only said of what it may come to. Where it can come to noticeably less, the
// least is said with it, and that is what it then goes through for, or not at all. So is a
// price well off the market's, and a far bigger coin of the same name: nobody looks at a
// card while they talk.

import "server-only";
import { STOCKS_NOT_HERE } from "@/lib/stocks/region";
import { TRADE_MIN_USD } from "@/lib/trading/minimum";
import { wholePurse } from "./asked";
import { asSaid, leastOf, look, make, type Moved, type Seen } from "./carry";
import { fuelFor, withFuel } from "./fuel";
import { notThat } from "./markets";
import { planCallOff, planOrder, type OrderAsk } from "./orderPlan";
import { bookOr, withTheDay } from "./perps/book";
import { startPerp } from "./perps/carry";
import { again as lookAgain, planCancel, planClose } from "./perps/plan";
import { leavesNothing, mainnet, readPurse, sellable, whyNot, type InPurse } from "./purse";
import { OFFERED, rulesFrom } from "./rules";
import { homeOf, lastOfIt, takesDollars, toSend } from "./send";
import {
  actionOf,
  begin,
  cardOf,
  claim,
  lastOf,
  letGo,
  planOf,
  propose,
  renew,
  restingOf,
  rulesOf,
  settle,
  waitingOf,
  workingOf,
  type AgentAction,
  type AgentWallet,
  type CardOf,
  type OrderPlan,
  type Plan,
  type Ready,
} from "./store";
import { price, tradable, type Priced } from "./trade";
import { ASSET_LABEL, FIRST_RULES, type ActionKind, type AssetKind, type Job, type ModelId, type Rules, type Show } from "./types";
import { cutDown, dollars, kindsIn, micro, plainName, SAY, saidKind, saidUnits, shownPrice, shownUnits } from "./words";

/** So long what was read back waits for its yes. */
export const WAITS_MS = 60_000;

/** Whose Max it is, and which of their models is at work. */
export interface Who {
  userId: string;
  model: ModelId;
  wallet: AgentWallet;
  /** Stocks can be bought where they are. */
  stocksHere: boolean;
  /** Perps can be traded where they are. */
  perpsHere: boolean;
}

/** What Max says, and what it is about. */
export interface Told {
  reply: string;
  action: AgentAction | null;
  job: Job | null;
  /** What he puts on the screen with it. */
  show?: Show | null;
}
export const say = (reply: string, action: AgentAction | null = null, job: Job | null = null): Told => ({ reply, action, job });

const until = () => new Date(Date.now() + WAITS_MS);
const asks = (said: string) => `${said} Say confirm.`;
/** What was worked out is read back, and waits for its yes. */
export const readBack = async (who: Who, { said, title, card, plan }: Ready): Promise<Told> =>
  say(asks(said), await propose({ userId: who.userId, model: who.model, title, card: { ...card, said }, plan, until: until() }));

/** The same by a slide on his card, which is the yes itself. */
async function atOnce(who: Who, title: string, card: CardOf, plan: Plan, ready: Priced | null = null): Promise<Told> {
  const proposal = { userId: who.userId, model: who.model, title, card, plan, until: until() };
  let a = await begin(proposal);
  if (!a) {
    await nudge(who);
    a = await begin(proposal);
  }
  if (!a) return say(SAY.busy);
  if (plan.do === "perp") return say(NOW.perp, a, startPerp(a).job);
  const moved = await make(a, who.wallet, mainnet(), ready);
  return say(nowSaid(moved), moved.action, moved.job);
}

const cents = (usd: number): bigint => BigInt(Math.round(usd * 100)) * 10_000n;
const couldNot = (e: unknown): null => {
  console.warn("[max] could not read the wallet:", e instanceof Error ? `${e.name}: ${e.message}` : e);
  return null;
};
const purseOf = (who: Who, connection = mainnet()) => readPurse(who.wallet, connection).catch(couldNot);
/** The same for a purchase: with the whole of its day. */
const wholeOf = (who: Who, connection = mainnet()) => withTheDay(who.wallet, wholePurse(who.wallet, connection).catch(couldNot));

/* ── buying ─────────────────────────────────────────────────────────────── */

/** So much less than "about" is worth a word of its own. */
const thin = (least: bigint, brings: bigint): boolean => least * 100n < brings * 95n;
/** What it is paid at, where that is noticeably worse than the market's price. */
function offMarket(side: "buy" | "sell", each: number, market: number | null): string {
  if (market === null || !(market > 0)) return "";
  const worse = Math.round((side === "buy" ? each / market - 1 : 1 - each / market) * 100);
  return worse > 5 ? ` That's ${worse}% ${side === "buy" ? "over" : "under"} its market price.` : "";
}

export async function buy(who: Who, ask: { address: string; usd: number }): Promise<Told> {
  const connection = mainnet();
  const [coin, purse] = await Promise.all([tradable(ask.address, connection), wholeOf(who, connection)]);
  if (typeof coin === "string") return say(coin);
  if (coin.kind === "stocks" && !who.stocksHere) return say(STOCKS_NOT_HERE);
  if (!purse) return say(SAY.cantCheck);
  const asked = cents(ask.usd);
  const usd = Number(asked) / 1e6;
  const why = whyNot(who.wallet, purse, coin, usd);
  if (why) return say(why);

  const { total, fuel } = withFuel(asked, purse.cash, fuelFor(purse.sol, purse.solUsd));
  const [priced, other] = await Promise.all([price(connection, { userId: who.userId, wallet: who.wallet.solana, coin, order: { side: "buy", total } }), notThat(coin)]);
  if (typeof priced === "string") return say(priced);
  const count = (raw: bigint) => (Number(raw) / 10 ** coin.decimals) * coin.perToken;
  const [units, least] = [count(priced.brings), leastOf(priced)];
  const floor = thin(least, priced.brings) ? cutDown(count(least)) : null;
  const each = Number(total) / 1e6 / units;
  return readBack(who, {
    said: `Buying ${dollars(usd)} of ${coin.name}. You get about ${saidUnits(units)}${coin.kind === "stocks" ? " shares" : ""}${floor === null ? "" : `, and at least ${saidUnits(floor)}`}.${offMarket("buy", each, coin.priceUsd)}${other}`,
    title: `Buy ${dollars(usd)} of ${coin.symbol || coin.name}`,
    card: {
      lines: [
        { name: "You get", value: `About ${shownUnits(units)} ${coin.symbol}`.trim() },
        ...(floor === null ? [] : [{ name: "At least", value: `${shownUnits(floor)} ${coin.symbol}`.trim() }]),
        { name: "Price", value: shownPrice(each) },
        ...(coin.capUsd ? [{ name: "Market cap", value: `$${shownUnits(coin.capUsd)}` }] : []),
        { name: "Left to trade", value: micro(purse.cash - total - fuel) },
      ],
      coin: { symbol: coin.symbol, imageUrl: coin.imageUrl, chain: "solana", address: coin.address },
    },
    plan: { do: "buy", coin: coin.address, name: coin.name, kind: coin.kind, usd, total: total.toString(), fuel: fuel.toString(), units: priced.brings.toString(), least: least.toString(), decimals: coin.decimals, perToken: coin.perToken },
  });
}

/* ── selling ────────────────────────────────────────────────────────────── */

type Sale = { address: string } & (/** In percent of what is there. */ { share: number } | { usd: number });
/** Some of it waits for its price, and can't be sold beside that. */
const waits = (c: InPurse): boolean => c.free < c.raw;
/** What half of it is half of: of all there is, as far as it is free. */
const whole = (c: InPurse): bigint => (waits(c) ? c.raw : sellable(c));

/** What a sale comes to, or why there is none. */
async function saleOf(who: Who, ask: Sale): Promise<(Ready & { priced: Priced }) | string> {
  const connection = mainnet();
  const purse = await purseOf(who, connection);
  if (!purse) return SAY.cantCheck;
  const c = purse.coins.find((x) => x.address === ask.address);
  if (!c) return "I don't hold any of that.";
  if (c.frozen) return `Whoever issued ${c.name} has frozen it, so it can't be moved.`;
  const most = sellable(c);
  if (most <= 0n && waits(c)) return `All of your ${c.name} already waits for its price. That has to be called off first.`;
  // Nothing at all is what it is worth to a feed that has lost it, too. That says nothing of a part.
  const usd = c.usd !== null && c.usd > 0 ? (waits(c) ? (c.usd * Number(c.free)) / Number(c.raw) : c.usd) : null;
  let raw: bigint;
  if ("share" in ask) raw = (whole(c) * BigInt(Math.round(Math.min(100, Math.max(0, ask.share)) * 100))) / 10_000n;
  else if (usd === null) return `I can't tell what ${c.name} is worth right now. Say how much of it, like half.`;
  else raw = BigInt(Math.floor(Number(most) * Math.min(1, ask.usd / usd)));
  // A crumb that could never be sold by itself goes along.
  const rest = usd === null ? null : usd * (1 - Number(raw) / Number(most));
  const all = raw * 1_000n >= most * 995n || (rest !== null && rest < 0.5);
  if (all) raw = most;
  if (raw <= 0n) return "That's too little to sell.";
  const worth = usd === null ? null : (usd * Number(raw)) / Number(c.free);
  if (!all && worth !== null && worth < TRADE_MIN_USD) return `The smallest sale is ${dollars(TRADE_MIN_USD)}, unless it's all of it.`;

  const priced = await price(connection, { userId: who.userId, wallet: who.wallet.solana, coin: c, order: { side: "sell", raw } });
  if (typeof priced === "string") return priced;
  if (priced.brings < 10_000n) return "That's worth less than a cent.";
  const [gets, least] = [micro(priced.brings), leastOf(priced)];
  const floor = thin(least, priced.brings) ? micro(least) : null;
  const share = "share" in ask ? Math.round(ask.share) : null;
  const part = all ? (waits(c) ? "the rest" : "all") : share === 50 ? "half" : share !== null ? `${share}%` : null;
  const units = (Number(raw) / 10 ** c.decimals) * c.perToken;
  const each = Number(priced.brings) / 1e6 / units;
  const off = offMarket("sell", each, c.priceUsd);
  return {
    priced,
    said: part
      ? `Selling ${part} of your ${c.name} for about ${gets}${floor ? `, and at least ${floor}` : ""}.${off}`
      : `Selling about ${gets} of ${c.name}.${floor ? ` You get at least ${floor}.` : ""}${off}`,
    title: part ? `Sell ${part === "all" ? "all" : `${part} of`} ${c.symbol || c.name}` : `Sell ${gets} of ${c.symbol || c.name}`,
    card: {
      lines: [
        { name: "You sell", value: `${shownUnits(units)} ${c.symbol}`.trim() },
        { name: "You get", value: `About ${gets}` },
        ...(floor ? [{ name: "At least", value: floor }] : []),
        { name: "Price", value: shownPrice(each) },
      ],
      coin: { symbol: c.symbol, imageUrl: c.imageUrl, chain: "solana", address: c.address },
    },
    plan: { do: "sell", coin: c.address, name: c.name, kind: c.kind, units: raw.toString(), all, usdMicro: priced.brings.toString(), least: least.toString(), decimals: c.decimals, perToken: c.perToken },
  };
}

export async function sell(who: Who, ask: Sale): Promise<Told> {
  const s = await saleOf(who, ask);
  return typeof s === "string" ? say(s) : readBack(who, s);
}

/** All of a coin, by a slide. */
export async function sellOff(who: Who, address: string): Promise<Told> {
  const s = await saleOf(who, { address, share: 100 });
  return typeof s === "string" ? say(s) : atOnce(who, s.title, s.card, s.plan, s.priced);
}

/* ── money back ─────────────────────────────────────────────────────────── */

/** Less than this is not worth what it takes to send it. */
const LEAST_BACK = 500_000n;

/** What a withdrawal comes to, or why there is none. */
async function worked(who: Who, ask: { usd: number } | { all: true }): Promise<Ready | string> {
  const connection = mainnet();
  const [purse, home] = await Promise.all([purseOf(who, connection), homeOf(who.userId).catch(() => undefined)]);
  if (!purse || home === undefined) return SAY.cantCheck;
  if (home === null) return SAY.noOwnWallet;
  /** Of the dollars that are not free. */
  const aside = purse.aside >= 10_000n ? `${micro(purse.aside)} waits for its price` : null;
  if (purse.cash <= 0n) {
    // No dollars, and nothing that could be sold for some: what the network was paid with is all
    // there is, and that goes home as it is.
    const last = leavesNothing("all" in ask, purse) && purse.solUsd !== null ? cents((Number(lastOfIt(purse.sol)) / 1e9) * purse.solUsd) : 0n;
    if (last <= 0n) return aside ? `Nothing is free to send back. ${aside}, and would have to be called off first.` : SAY.noDollars;
    if (last < LEAST_BACK) return "That's too little to send back.";
    return {
      said: `I'll send the last ${micro(last)} back to you.`,
      title: `Withdraw the last ${micro(last)}`,
      card: { lines: [{ name: "To", value: "Your wallet" }, { name: "Left here", value: dollars(0) }], coin: null },
      plan: { do: "withdraw", usdMicro: "0", fuel: "0", all: true },
    };
  }
  const asked = "all" in ask ? purse.cash : cents(ask.usd);
  if (asked <= 0n) return "How much should I send back?";
  if (asked > purse.cash + 9_999n) {
    const held = purse.coins.some((c) => c.usd !== 0);
    return `There's ${micro(purse.cash)} free. ${aside ? `${aside}${held ? ", and the rest is in what I hold" : ""}` : "The rest is in what I hold"}.`;
  }
  const all = asked + 10_000n > purse.cash;
  const empties = leavesNothing(all, purse);
  const takes = await takesDollars(connection, home).catch(couldNot);
  if (takes === null) return SAY.cantCheck;
  const tank = toSend({ empties, opens: !takes });
  const fuel = fuelFor(purse.sol, purse.solUsd, tank);
  if (fuel === 0n && purse.sol < tank.low) return SAY.notNow; // nobody knows what it costs
  const most = purse.cash - fuel;
  const sum = all || asked > most ? most : asked;
  if (sum < LEAST_BACK) return "That's too little to send back.";
  const left = purse.usd === null ? null : Math.max(0, purse.usd - Number(sum) / 1e6);
  return {
    said: `I'll send ${micro(sum)} back to your balance.${aside && "all" in ask ? ` ${aside}, and stays here.` : ""}`,
    title: `Withdraw ${micro(sum)}`,
    card: {
      lines: [{ name: "To", value: "Your balance" }, ...(left === null ? [] : [{ name: "Left here", value: dollars(empties ? 0 : left) }])],
      coin: null,
    },
    plan: { do: "withdraw", usdMicro: sum.toString(), fuel: fuel.toString(), all },
  };
}

export async function withdraw(who: Who, ask: { usd: number } | { all: true }): Promise<Told> {
  const w = await worked(who, ask);
  return typeof w === "string" ? say(w) : readBack(who, w);
}

export async function takeOut(who: Who, ask: { usd: number } | { all: true }): Promise<Told> {
  const w = await worked(who, ask);
  return typeof w === "string" ? say(w) : atOnce(who, w.title, w.card, w.plan);
}

/* ── his rules, and whether he trades at all ────────────────────────────── */

export async function rules(who: Who, ask: { positionUsd?: number; dayLossUsd?: number; allow?: AssetKind[]; forbid?: AssetKind[] }): Promise<Told> {
  const set = rulesOf(who.wallet);
  const now = set ?? FIRST_RULES;
  const not = [...(ask.allow ?? [])].find((k) => !OFFERED.includes(k));
  if (not) return say(`I can't trade ${saidKind(not)} yet.`);
  const can = OFFERED.filter((k) => (now.can.includes(k) || ask.allow?.includes(k)) && !ask.forbid?.includes(k));
  if (can.length === 0) return say("Then there's nothing left I can trade. Say pause, if I should stop.");
  const then = rulesFrom({ positionUsd: ask.positionUsd ?? now.positionUsd, dayLossUsd: ask.dayLossUsd ?? now.dayLossUsd, can }, OFFERED);
  if (!then) return say("I can't set it to that. It has to be whole dollars, a hundred thousand at most.");

  const said: string[] = [];
  const lines: CardOf["lines"] = [];
  // Only what is read out is changed: another one can be set on his card until the yes.
  const plan: Partial<Rules> = set ? {} : { ...then };
  if (then.positionUsd !== now.positionUsd) {
    plan.positionUsd = then.positionUsd;
    said.push(`The most I put in one position will be ${dollars(then.positionUsd)}.`);
    lines.push({ name: "Most in one position", value: dollars(then.positionUsd) });
  }
  if (then.dayLossUsd !== now.dayLossUsd) {
    plan.dayLossUsd = then.dayLossUsd;
    said.push(`The most I can lose in a day will be ${dollars(then.dayLossUsd)}.`);
    lines.push({ name: "Most lost in a day", value: dollars(then.dayLossUsd) });
  }
  if (then.can.join() !== now.can.join()) {
    plan.can = then.can;
    said.push(`I'll trade ${kindsIn(then.can)}, and nothing else.`);
    lines.push({ name: "Can trade", value: then.can.map((k) => ASSET_LABEL[k]).join(", ") });
  }
  if (said.length === 0) return say("That's how it is already.");
  return readBack(who, { said: said.join(" "), title: "Change my limits", card: { lines, coin: null }, plan: { do: "rules", rules: plan } });
}

export async function pause(who: Who, paused: boolean): Promise<Told> {
  if ((who.wallet.pausedAt !== null) === paused) return say(paused ? "I'm paused already." : "I'm not paused.");
  const r: Rules | null = rulesOf(who.wallet);
  const plan = { do: "pause" as const, paused };
  if (!paused) return readBack(who, { said: "I'll start trading again.", title: "Start trading", card: { lines: r ? [{ name: "Most in one position", value: dollars(r.positionUsd) }] : [], coin: null }, plan });
  // Nobody stops those but whoever calls them off.
  const more = (await restingOf(who.userId, who.model)).length > 0 || ((await bookOr(who.wallet, null))?.waiting.length ?? 0) > 0;
  const said = `I'll stop buying until you start me again.${more ? " What already waits for its price still fills." : ""}`;
  return readBack(who, { said, title: "Pause trading", card: { lines: [{ name: "What I hold", value: "Stays as it is" }], coin: null }, plan });
}

/* ── a post ─────────────────────────────────────────────────────────────── */

const MOST_POST = 280;
export async function post(who: Who, text: string): Promise<Told> {
  const body = text.trim();
  if (!body) return say("What should I post?");
  if (body.length > MOST_POST) return say("That's too long for a post. Make it shorter.");
  return readBack(who, { said: `I'll post: ${plainName(body, MOST_POST)}${/[.!?]$/.test(body) ? "" : "."}`, title: "Post it", card: { lines: [{ name: "Your post", value: body }], coin: null }, plan: { do: "post", body } });
}

/* ── what waits for its price ───────────────────────────────────────────── */

export async function order(who: Who, ask: OrderAsk): Promise<Told> {
  const is = await planOrder(who, ask);
  return typeof is === "string" ? say(is) : readBack(who, is);
}

/** One that waits, of his wallet or of his perps account. */
const calledOff = async (who: Who, id: string): Promise<Ready | string> => (await planCallOff(who, id)) ?? planCancel(who, { id });

export async function callOff(who: Who, id: string): Promise<Told> {
  const is = await calledOff(who, id);
  return typeof is === "string" ? say(is) : readBack(who, is);
}

/** A perp that is open closed, or one that waits called off, by a slide on his card. */
export async function off(who: Who, ask: { close: string } | { cancel: string }): Promise<Told> {
  const is = await ("close" in ask ? planClose(who, { market: ask.close, share: 100 }) : calledOff(who, ask.cancel));
  return typeof is === "string" ? say(is) : atOnce(who, is.title, is.card, is.plan);
}

/* ── yes, and no ────────────────────────────────────────────────────────── */

const NOW: Record<ActionKind, string> = { buy: "Buying it now.", sell: "Selling it now.", withdraw: "Sending it now.", rules: "Done.", pause: "Done.", post: "Posting it.", perp: "On it.", order: "Placing it now.", cancel: "Calling it off now." };
const nowSaid = ({ said, action: a }: Moved): string => {
  if (said) return said;
  // Somebody else saw it through, and was told.
  if (a.outcome && (a.state === "done" || a.state === "failed")) return a.state === "done" ? `Done. ${a.outcome}` : a.outcome;
  return NOW[a.kind as ActionKind];
};

/** What is under way in this wallet moves along, where it can, before something else
 *  waits for it. */
async function nudge(who: Who): Promise<void> {
  const other = await workingOf(who.userId, who.model);
  if (other) await look(other, who.wallet, 3_000);
}

/** The yes takes what waits. Anything but null is why it did not. */
async function take(who: Who, a: AgentAction, at: Date): Promise<Told | null> {
  let got = await claim(a, at);
  if (got === "busy") {
    await nudge(who);
    got = await claim(a, at);
  }
  if (got === "claimed") return null;
  return say(got === "busy" ? SAY.busy : SAY.nothingWaits, await actionOf(who.userId, a.id));
}

/** The limits once more, now that it was said yes to, with what is there by then. A string is why it
 *  doesn't go any more. */
async function stillMay(who: Who, a: AgentAction, plan: Extract<Plan, { do: "buy" }> | OrderPlan): Promise<Seen | string> {
  const at = new Date();
  const purse = await wholeOf(who);
  if (!purse) return SAY.cantCheck;
  return whyNot(who.wallet, purse, { address: plan.coin, name: plan.name, symbol: cardOf(a).coin?.symbol ?? "", kind: plan.kind }, plan.usd) ?? { purse, at };
}

/** Somebody said yes at `at`. `heard`: the action that was read back to them where they
 *  said it. `certain`: in so many words, "confirm". Null: nothing waits for a yes, and
 *  this one answers something else. */
export async function yes(who: Who, heard: string | null, at: Date, certain: boolean): Promise<Told | null> {
  const a = await waitingOf(who.userId);
  if (!a || a.model !== who.model) {
    const busy = await workingOf(who.userId, who.model);
    if (busy) {
      // Said twice, or the first answer was lost on its way.
      const moved = await look(busy, who.wallet, 5_000);
      return say(nowSaid(moved), moved.action, moved.job);
    }
    if (!certain) return null;
    const last = await lastOf(who.userId, who.model);
    return last?.state === "expired" && at.getTime() - last.until.getTime() < 2 * WAITS_MS ? say(SAY.ranOut, last) : say(SAY.nothingWaits);
  }
  if (a.until.getTime() <= at.getTime()) {
    await letGo(a, "expired");
    return say(SAY.ranOut, await actionOf(who.userId, a.id));
  }
  // Another device read it back, or the answer never arrived, or they have talked about
  // something else since: what the word is about has to be the last thing they heard.
  if (a.id !== heard) {
    const again = await renew(a, until());
    return again ? say(asks(cardOf(a).said ?? `${a.title}.`), again) : say(SAY.nothingWaits, await actionOf(who.userId, a.id));
  }

  const plan = planOf(a);
  const connection = mainnet();
  const goesNot = async (why: string): Promise<Told> => {
    await letGo(a, "cancelled");
    return say(why, await actionOf(who.userId, a.id));
  };
  let ready: Priced | null = null;
  let seen: Seen | null = null;
  // The price it waits for stands as it was read back, wherever the market is by now.
  const buys = plan.do === "buy" || (plan.do === "order" && plan.order.then === "buy") ? stillMay(who, a, plan) : null;
  if (plan.do === "buy" || plan.do === "sell") {
    const coin = { address: plan.coin, name: plan.name, decimals: plan.decimals };
    const order = plan.do === "buy" ? { side: "buy" as const, total: BigInt(plan.total) } : { side: "sell" as const, raw: BigInt(plan.units) };
    const [may, priced] = await Promise.all([buys, price(connection, { userId: who.userId, wallet: who.wallet.solana, coin, order })]);
    if (typeof may === "string") return goesNot(may);
    if (typeof priced === "string") return goesNot(priced);
    if (!asSaid(priced.brings, BigInt(plan.do === "buy" ? plan.units : plan.usdMicro))) {
      const share = plan.do === "buy" || plan.all ? 100 : await shareOf(who, plan);
      if (share === null) return goesNot(SAY.cantCheck);
      const anew = plan.do === "buy" ? await buy(who, { address: plan.coin, usd: plan.usd }) : await sell(who, { address: plan.coin, share });
      return { ...anew, reply: anew.action ? `The price moved. ${anew.reply}` : anew.reply };
    }
    // Something else may be bought before this one, and then its price is asked again.
    ready = plan.do === "buy" && BigInt(plan.fuel) > 0n ? null : priced;
  }
  const may = await buys;
  if (typeof may === "string") return goesNot(may);
  if (may) seen = may;

  if (plan.do === "rules" || plan.do === "pause") {
    const is = plan.do === "rules" ? "I'll keep to it." : plan.paused ? "I'm paused." : "I'm trading again.";
    const done = await settle(a, plan, is, at);
    return say(done ? `Done. ${is}` : SAY.nothingWaits, await actionOf(who.userId, a.id));
  }
  if (plan.do === "perp") {
    const is = await lookAgain(who, plan);
    if (typeof is === "string") return goesNot(is);
    if (is) {
      const anew = await readBack(who, is);
      return { ...anew, reply: `The price moved. ${anew.reply}` };
    }
  }
  const not = await take(who, a, at);
  if (not) return not;
  const mine = (await actionOf(who.userId, a.id)) ?? a;
  if (plan.do === "post") return say(NOW.post, mine, { do: "post", action: mine.id, body: plan.body });
  if (plan.do === "perp") return say(NOW.perp, mine, startPerp(mine).job);
  const moved = await make(mine, who.wallet, connection, ready, seen);
  return say(nowSaid(moved), moved.action, moved.job);
}

/** What part of the holding a sale was about, in percent, as it stands now. Null: that can't be told,
 *  and is never all of it. */
async function shareOf(who: Who, plan: Extract<Plan, { do: "sell" }>): Promise<number | null> {
  const c = (await purseOf(who))?.coins.find((x) => x.address === plan.coin);
  const of = c ? whole(c) : 0n;
  return of > 0n ? Math.min(100, Number((BigInt(plan.units) * 10_000n) / of) / 100) : null;
}

/** Null: there was nothing to call off, so it was about something else. */
export async function no(who: Who): Promise<Told | null> {
  const a = await waitingOf(who.userId);
  if (a && a.model === who.model) {
    const gone = await letGo(a, "cancelled");
    return say(gone ? SAY.cancelled : SAY.onItsWay, await actionOf(who.userId, a.id));
  }
  const busy = await workingOf(who.userId, who.model);
  return busy ? say(SAY.onItsWay, busy) : null;
}

/** Something waits, and what was said is neither a yes nor a no. */
export async function unsure(who: Who): Promise<Told | null> {
  const a = await waitingOf(who.userId);
  return a && a.model === who.model && a.until.getTime() > Date.now() ? say(SAY.sayConfirm, a) : null;
}
