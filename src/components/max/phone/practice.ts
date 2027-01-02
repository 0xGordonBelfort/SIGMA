// DEVELOPMENT ONLY: Max in a practice run (token/phone/practice.ts, `?practice=1`). A pretend
// server with the answers of the real one (lib/max/agent/types) in the real one's words (agent/words),
// so that the drawer can be walked as it is built. Nothing is sent, nobody listens, and nothing is heard: a hold of the button "hears"
// the next sentence of a list, in sessionStorage["sigma:practice:max"] where a walk has put one.
//
// It knows a few sentences, and every figure in it is made up. No page loads it but on a practice run.

import type { ChartWindow } from "@/lib/marketTokens/candleSizes";
import { callOff, orderLines, orderListed, orderSaid, orderTitle, type Order } from "@/lib/max/agent/orderWords";
import type { Side } from "@/lib/max/agent/perps/types";
import { cancelLines, cancelSaid, cancelTitle, cancelledSaid, closeLines, closeSaid, closeTitle, closedSaid, openLines, openSaid, openTitle, openedSaid, PERP_SAY, waitsWhat, type Opening } from "@/lib/max/agent/perps/words";
import { ASSET_LABEL, FIRST_RULES, MODEL_IDS, type ActionAnswer, type ActionCard, type ActionKind, type AssetKind, type Held, type Job, type JobDone, type MaxState, type ModelCard, type ModelId, type Rules, type Show, type Shown, type TurnAbout, type TurnAnswer, type Waits } from "@/lib/max/agent/types";
import { SAY, answerIn, bought, kindsIn, saidKind, saidUnits, shownPrice, shownUnits } from "@/lib/max/agent/words";
import { shortUsd, type Ask } from "./turn";
import type { Wire } from "./wire";

interface Coin {
  kind: AssetKind;
  symbol: string;
  name: string;
  priceUsd: number;
  /** Nobody counts one for a collection. */
  capUsd: number | null;
  /** Over a day, in percent. */
  dayPct: number;
  facts: Shown["facts"];
  chain: string;
  address: string;
  /** A sample collection's is drawn. */
  imageUrl: string | null;
}
const art = (mint: string) => `https://dd.dexscreener.com/ds-data/tokens/solana/${mint}.png`;
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const COINS: readonly Coin[] = [
  { kind: "tokens", symbol: "BONK", name: "Bonk", priceUsd: 0.00000185, capUsd: 163e6, dayPct: 12.1, facts: [{ name: "24h volume", value: "$84.1M" }, { name: "Liquidity", value: "$12.6M" }], chain: "solana", address: BONK, imageUrl: art(BONK) },
  { kind: "tokens", symbol: "WIF", name: "dogwifhat", priceUsd: 0.115, capUsd: 115e6, dayPct: 4.3, facts: [{ name: "24h volume", value: "$61.7M" }, { name: "Liquidity", value: "$9.8M" }], chain: "solana", address: WIF, imageUrl: art(WIF) },
  { kind: "stocks", symbol: "NVDA", name: "NVIDIA", priceUsd: 134.3, capUsd: 3.27e12, dayPct: -0.4, facts: [], chain: "solana", address: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", imageUrl: "/api/stocks/logo/NVDA" },
  { kind: "perps", symbol: "BTC", name: "Bitcoin", priceUsd: 47_576, capUsd: 982e9, dayPct: -3.8, facts: [{ name: "24h volume", value: "$2.34B" }, { name: "Open interest", value: "$2.61B" }, { name: "Most leverage", value: "40x" }], chain: "perp", address: "BTC", imageUrl: "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png?1696501400" },
  { kind: "nfts", symbol: "TRENCH", name: "Trenchers", priceUsd: 22.8, capUsd: null, dayPct: 6.4, facts: [{ name: "24h volume", value: "$18.4K" }, { name: "Top offer", value: "$21.45" }, { name: "Minted", value: "2,890 of 3,333" }, { name: "Mints at", value: "$24" }], chain: "nft", address: "trenchers", imageUrl: null },
];
/** By its ticker or its name, one of them too ("a Trencher"). */
const coinIn = (text: string): Coin | null => COINS.find((c) => new RegExp(`\\b(${c.symbol}|${c.name.replace(/s$/, "s?")})\\b`, "i").test(text)) ?? null;
const shownOf = ({ symbol, name, imageUrl, chain, address, priceUsd, dayPct, capUsd, facts }: Coin): Shown => ({ symbol, name, imageUrl, chain, address, priceUsd, dayPct, capUsd, facts });
const named = ({ symbol, name, imageUrl, chain, address }: Coin) => ({ symbol, name, imageUrl, chain, address });

/** What waits, with what it is made of and since when. */
type Waiter = Waits & { of: Coin; since: number } & ({ order: Order; perp?: undefined } | { perp: Opening; order?: undefined });
const waitsOf = ({ id, coin, what, when, usd }: Waiter): Waits => ({ id, coin, what, when, usd });
/** A perp that is open. */
interface Open {
  coin: Coin;
  side: Side;
  leverage: number;
  putIn: number;
}

interface Purse {
  connected: boolean;
  hint: string | null;
  made: boolean;
  cash: number;
  held: { coin: Coin; units: number; paid: number }[];
  waits: Waiter[];
  /** What is free in its perps account. Null: it has none yet. */
  perps: number | null;
  open: Open[];
  lost: number;
  rules: Rules | null;
  paused: boolean;
}
const empty = (over: Partial<Purse> = {}): Purse => ({ connected: false, hint: null, made: false, cash: 0, held: [], waits: [], perps: null, open: [], lost: 0, rules: null, paused: false, ...over });

const WORDS: Record<string, number> = Object.fromEntries(
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ").map((w, i) => [w, i] as const)
);
"twenty thirty forty fifty sixty seventy eighty ninety".split(" ").forEach((w, i) => (WORDS[w] = (i + 2) * 10));

export interface Figure {
  n: number;
  is: "pct" | "x" | null;
}
/** "$50", "1,200", "fifty", "a hundred and twenty five", "ten percent", "10x": all the figures in it. */
export function figuresIn(text: string): Figure[] {
  const words = text.toLowerCase().match(/\d[\d,]*(?:\.\d+)?|[a-z]+|%/g) ?? [];
  const counts = (w: string | undefined) => w !== undefined && (w in WORDS || w === "hundred" || w === "thousand");
  const found: Figure[] = [];
  for (let i = 0; i < words.length; ) {
    let n: number | null = /^\d/.test(words[i]) ? Number(words[i++].replace(/,/g, "")) : null;
    for (; counts(words[i]) || (n !== null && words[i] === "and" && counts(words[i + 1])); i += 1) {
      const w = words[i];
      if (w !== "and") n = w === "hundred" ? (n || 1) * 100 : w === "thousand" ? (n || 1) * 1000 : (n ?? 0) + WORDS[w];
    }
    if (n === null) i += 1;
    else found.push({ n, is: /^(%|percent)$/.test(words[i] ?? "") ? "pct" : /^(x|times)$/.test(words[i] ?? "") ? "x" : null });
  }
  return found;
}
/** The first of them. */
export const figureIn = (text: string): number | null => figuresIn(text)[0]?.n ?? null;
/** The first one after a word. */
function figureAfter(text: string, word: RegExp): Figure | null {
  const at = word.exec(text);
  return at ? (figuresIn(text.slice(at.index + at[0].length))[0] ?? null) : null;
}

const WINDOWS: readonly (readonly [RegExp, ChartWindow])[] = [
  [/\b(live|right now)\b/i, "live"],
  [/\b(4h|(four|4) hours?)\b/i, "4h"],
  [/\b(all|ever|whole|since)\b/i, "all"],
];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** How long an order waits for its price. */
const ORDER_WAITS_MS = 30 * DAY;
const WAITS_MS = 45_000;
/** A purchase that waits has its price after this, so that he can be seen telling of it. */
const FILLS_MS = 45_000;
/** What he says at a yes. */
const NOW: Partial<Record<ActionKind, string>> = { buy: "Buying it now.", sell: "Selling it now.", withdraw: "Sending it now.", order: "Placing it now.", cancel: "Calling it off now.", perp: "On it." };

/** What the button hears, one after the other, where nobody wrote it a list. */
const SAYS = ["What's moving today?", "Show me Bonk's chart", "Buy fifty dollars of it if it falls ten percent", "Confirm", "How's my wallet doing?", "Sell half of Nvidia", "Confirm", "Withdraw a hundred", "Cancel", "Let you trade perps", "Confirm", "Pause", "Confirm"];
const LIST = "sigma:practice:max";
let at = 0;
/** The next sentence of the list, or null at the end of a walk's own: nothing could be made out. */
function nextHeard(): string | null {
  const own = window.sessionStorage.getItem(LIST);
  if (own === null) return SAYS[at++ % SAYS.length];
  const [first, ...rest] = JSON.parse(own) as string[];
  window.sessionStorage.setItem(LIST, JSON.stringify(rest));
  return first ?? null;
}

export interface Pretend {
  clock?: () => number;
  nap?: (ms: number) => Promise<void>;
  hear?: () => string | null;
}

export function pretendServer({ clock = Date.now, nap = (ms) => new Promise((r) => setTimeout(r, ms)), hear = nextHeard }: Pretend = {}): Omit<Wire, "say" | "hush"> {
  const purses: Record<ModelId, Purse> = {
    claude: empty({ connected: true, hint: "q3Zk" }),
    chatgpt: empty(),
    grok: empty({
      connected: true,
      hint: "x7Qa",
      made: true,
      cash: 318.4,
      held: [
        { coin: COINS[1], units: 784, paid: 78.3 },
        { coin: COINS[2], units: 0.6797, paid: 95.1 },
      ],
      perps: 150,
      lost: 12,
      rules: FIRST_RULES,
    }),
  };
  let ids = 0;
  /** What each action does once it is through, and what Max says then (and what its card shows, where
   *  that is shorter). */
  const todo = new Map<string, () => string | { said: string; shown: string }>();
  /** What each was read back with. */
  const readBack = new Map<string, string>();
  const actions: (ActionCard & { at: string })[] = [];
  const old = (kind: ActionKind, title: string, coin: Coin, outcome: string, hoursAgo: number) =>
    actions.push({ id: `old${++ids}`, model: "grok", kind, state: "done", title, lines: [], coin, until: iso(-hoursAgo * HOUR), outcome, at: iso(-hoursAgo * HOUR) });
  const iso = (ms: number) => new Date(clock() + ms).toISOString();
  old("buy", "Buy $80 of NVDA", COINS[2], "You got 0.595 NVDA.", 52);
  old("sell", "Sell half of WIF", COINS[1], "You got $61.20.", 20);

  const aside = (p: Purse) => p.waits.reduce((n, w) => n + (w.order ? (w.usd ?? 0) : 0), 0);
  const usdOf = (p: Purse) => p.cash + aside(p) + p.held.reduce((n, h) => n + h.units * h.coin.priceUsd, 0);
  const card = (model: ModelId): ModelCard => {
    const p = purses[model];
    const held: Held[] = p.held.map(({ coin, units: n, paid }) => ({ ...named(coin), units: n, usd: n * coin.priceUsd, gainUsd: n * coin.priceUsd - paid }));
    held.sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
    const open: Held[] = p.open.map(({ coin, side, leverage, putIn }) => ({ ...named(coin), units: (putIn * leverage) / coin.priceUsd, usd: putIn, gainUsd: null, perp: { side, leverage } }));
    const perps = p.perps === null ? null : { usd: p.perps + [...p.open, ...p.waits.flatMap((w) => (w.perp ? [w.perp] : []))].reduce((n, o) => n + o.putIn, 0), freeUsd: p.perps };
    return {
      model,
      connected: p.connected,
      hint: p.hint,
      wallet: p.made ? { solana: "9pLe4rTqWm1cVxKd7uYbNsHfJ2aGz8oR5tEiPQwXdR47", evm: null, usd: usdOf(p), cashUsd: p.cash, lostTodayUsd: p.lost, held: [...held, ...open], waits: p.waits.map(waitsOf), perps } : null,
      rules: p.rules,
      paused: p.paused,
    };
  };
  const KINDS: AssetKind[] = ["tokens", "stocks", "perps", "nfts"];

  const ask = (model: ModelId, kind: ActionKind, title: string, lines: ActionCard["lines"], coin: Coin | null, then: () => string | { said: string; shown: string }): ActionCard & { at: string } => {
    const made: ActionCard & { at: string } = { id: `p${++ids}`, model, kind, state: "waiting", title, lines, coin: coin && { symbol: coin.symbol, imageUrl: coin.imageUrl, chain: coin.chain, address: coin.address }, until: iso(WAITS_MS), outcome: null, at: iso(0) };
    actions.push(made);
    todo.set(made.id, then);
    return made;
  };
  const show = (a: ActionCard & { at: string }): ActionCard => {
    const { at: _, ...rest } = a;
    return { ...rest };
  };
  const finish = (a: ActionCard): string => {
    const came = todo.get(a.id)?.() ?? "Done.";
    const { said, shown } = typeof came === "string" ? { said: came, shown: came } : came;
    a.state = "done";
    a.outcome = shown.replace(/^Done\. /, "");
    return said;
  };

  const hold = (p: Purse, coin: Coin, units: number, usd: number) => {
    const has = p.held.find((h) => h.coin === coin);
    if (has) Object.assign(has, { units: has.units + units, paid: has.paid + usd });
    else p.held.push({ coin, units, paid: usd });
  };
  /** One that waits is called off, by voice or by the slide on his card. */
  const offOf = (model: ModelId, w: Waiter) => {
    const p = purses[model];
    const drop = () => void (p.waits = p.waits.filter((x) => x !== w));
    if (w.perp) {
      const { perp } = w;
      const was = { ...perp, at: perp.at ?? perp.now };
      return { said: cancelSaid(was), action: ask(model, "perp", cancelTitle(was), cancelLines(was), w.of, () => (drop(), (p.perps = (p.perps ?? 0) + perp.putIn), `Done. ${cancelledSaid(null)}`)) };
    }
    const { order, usd } = w;
    const is = callOff(order, { usd: usd ?? 0, units: usd === null ? order.units : 0 });
    return { said: is.said, action: ask(model, "cancel", is.title, is.lines, w.of, () => (drop(), (p.cash += usd ?? 0), `Done. It's off, and ${usd === null ? `your ${order.name}` : shortUsd(usd)} is free again.`)) };
  };
  /** Out of a perp, by voice or by the slide. */
  const closeOf = (model: ModelId, o: Open) => {
    const p = purses[model];
    const { name, symbol, priceUsd: now } = o.coin;
    const is = { name, symbol, side: o.side, part: "all", backUsd: o.putIn, profitUsd: 0, now };
    return {
      said: closeSaid(is),
      action: ask(model, "perp", closeTitle(is), closeLines(is), o.coin, () => ((p.open = p.open.filter((x) => x !== o)), (p.perps = (p.perps ?? 0) + o.putIn), `Done. ${closedSaid({ name, whole: true, part: "all", price: now, profitUsd: null })}`)),
    };
  };

  const say = (reply: string, action: ActionCard | null = null, job: Job | null = null, put: Show | null = null) => ({ reply, action, job, show: put });
  /** Everything he understands. */
  const understand = (text: string, { model, looking, waiting }: TurnAbout): Pick<TurnAnswer, "reply" | "action" | "job" | "show"> => {
    const waits = actions.filter((a) => a.state === "waiting" && a.model === model).at(-1);
    const word = answerIn(text);
    if (word === "yes") {
      if (!waits) return say(SAY.nothingWaits);
      if (clock() >= Date.parse(waits.until)) {
        waits.state = "expired";
        return say(SAY.ranOut, show(waits));
      }
      if (waits.id !== waiting) {
        waits.until = iso(WAITS_MS);
        return say(readBack.get(waits.id) ?? SAY.sayConfirm, show(waits));
      }
      waits.state = "working";
      if (waits.kind === "rules" || waits.kind === "pause") {
        const words = finish(waits);
        return say(words, show(waits));
      }
      if (waits.kind === "post") return say("Posting it.", show(waits), { do: "post", action: waits.id, body: waits.lines[0].value });
      return say(NOW[waits.kind] ?? "Done.", show(waits), { do: "sign", action: waits.id, address: "9pLe…dR47", transaction: "cHJhY3RpY2U=" });
    }
    if (waits && word === "no") {
      waits.state = "cancelled";
      return say(SAY.cancelled, show(waits));
    }
    if (waits && word === "unsure") return say(SAY.sayConfirm, show(waits));
    // What "it" is: the one chart he showed last, else the one on the screen.
    const last = looking.shown?.length === 1 ? looking.shown[0] : looking.coin;
    const onScreen = last ? COINS.find((c) => c.chain === last.chain && c.address === last.address) : undefined;
    const meant = coinIn(text) ?? (/\b(it|this|that|one)\b/i.test(text) ? (onScreen ?? null) : null);
    const wantsMore = /\b(buy|sell|long|short|withdraw|pause|start|resume|trade|position|lose|post|stop|limit|profit|order|close)\b/i.test(text);
    if (/\b(moving|movers|trending|hot)\b/i.test(text)) return say("Bonk leads, up 12% on the day with the most traded. NVIDIA is flat ahead of earnings, and Bitcoin is giving some back.", null, null, { what: "list", of: [COINS[0], COINS[1], COINS[2], COINS[3]].map(shownOf) });
    if (/\b(orders|waiting)\b/i.test(text) && model !== null) {
      const { waits: placed } = purses[model];
      return placed.length ? say(placed.length === 1 ? "One is waiting for its price." : `${placed.length} are waiting for their price.`, null, null, { what: "orders", of: placed.map(waitsOf) }) : say("Nothing is waiting for a price.");
    }
    if (!wantsMore && meant && /\b(show|see|pull|bring|chart|look|how'?s|how|doing|numbers|metrics)\b/i.test(text)) {
      const window = WINDOWS.find(([words]) => words.test(text))?.[1] ?? "1h";
      const { name, dayPct, kind } = meant;
      return say(`${name}'s${kind === "nfts" ? " floor is" : ""} ${dayPct < 0 ? "down" : "up"} ${Math.abs(dayPct)}% on the day.`, null, null, { what: "chart", of: shownOf(meant), window });
    }
    if (!wantsMore && model !== null && purses[model].made && /\b(wallet|hold|holding|holdings|money|portfolio|you doing)\b/i.test(text)) {
      const mine = card(model);
      return say(`I'm at ${shortUsd(mine.wallet?.usd ?? 0)}, with ${shortUsd(purses[model].cash)} free to trade.`, null, null, { what: "wallet", card: mine });
    }

    if (!wantsMore) return say("I'm with you. What do you want to do?");
    if (model === null) return say(SAY.noModel);
    const p = purses[model];
    if (!p.made || !p.rules) return say(SAY.noWallet);
    const rules = p.rules;

    if (/\b(cancel|call off|drop|remove)\b.*\border\b/i.test(text)) {
      const w = p.waits.find((x) => x.of === meant) ?? p.waits[0];
      if (!w) return say("Nothing is waiting for a price.");
      const { said, action } = offOf(model, w);
      return say(`${said} Say confirm.`, action);
    }
    if (/\bclose\b/i.test(text)) {
      const o = p.open.find((x) => x.coin === meant) ?? p.open[0];
      if (!o) return say("I don't have a perp open.");
      const { said, action } = closeOf(model, o);
      return say(`${said} Say confirm.`, action);
    }

    /** One that waits for its price: read back, and there once it is confirmed. */
    const waitFor = (coin: Coin, order: Order, usd: number | null) => {
      const made = ask(model, "order", orderTitle(order), orderLines(order), coin, () => {
        const { what, when } = orderListed(order);
        p.waits.unshift({ id: made.id, coin: named(coin), what, when, usd, of: coin, since: clock(), order });
        p.cash -= usd ?? 0;
        return { said: "Done. It's waiting for its price.", shown: `Waits ${when[0].toLowerCase()}${when.slice(1)}` };
      });
      return say(`${orderSaid(order)} Say confirm.`, made);
    };
    const until = iso(ORDER_WAITS_MS);
    /** Ten percent down from it, or the price that was named. */
    const priceAt = (f: Figure | null, from: number, up: boolean) => (f === null ? null : f.is === "pct" ? from * (1 + (up ? f.n : -f.n) / 100) : f.n);

    if (/\bpost\b/i.test(text)) {
      const words = text.replace(/^.*?\bpost\b\W*(that\b)?\s*/i, "") || "gm";
      const body = words[0].toUpperCase() + words.slice(1);
      return say(`I'll post: ${body}${/[.!?]$/.test(body) ? "" : "."} Say confirm.`, ask(model, "post", "Post it", [{ name: "Your post", value: body }], null, () => "Done. It's on your profile."));
    }
    if (/\bpause\b/i.test(text)) return say("I'll stop buying until you start me again. Say confirm.", ask(model, "pause", "Pause trading", [{ name: "What I hold", value: "Stays as it is" }], null, () => ((p.paused = true), "Done. I'm paused.")));
    if (/\b(start|resume)\b/i.test(text)) return say("I'll start trading again. Say confirm.", ask(model, "pause", "Start trading", [{ name: "Most in one position", value: shortUsd(rules.positionUsd) }], null, () => ((p.paused = false), "Done. I'm trading again.")));
    const kind = KINDS.find((k) => new RegExp(`\\btrade ${k}\\b`, "i").test(text));
    if (kind) {
      const can = KINDS.filter((k) => k === kind || rules.can.includes(k));
      return say(`I'll trade ${kindsIn(can)}, and nothing else. Say confirm.`, ask(model, "rules", "Change my limits", [{ name: "Can trade", value: can.map((k) => ASSET_LABEL[k]).join(", ") }], null, () => ((p.rules = { ...rules, can }), "Done. I'll keep to it.")));
    }
    const figure = figureIn(text);
    if (/\b(position|lose)\b/i.test(text) && figure) {
      const day = /\blose\b/i.test(text);
      return say(`${day ? "The most I can lose in a day" : "The most I put in one position"} will be ${shortUsd(figure)}. Say confirm.`, ask(model, "rules", "Change my limits", [{ name: day ? "Most lost in a day" : "Most in one position", value: shortUsd(figure) }], null, () => ((p.rules = day ? { ...rules, dayLossUsd: figure } : { ...rules, positionUsd: figure }), "Done. I'll keep to it.")));
    }
    if (/\bwithdraw\b/i.test(text)) {
      const usd = figure ?? p.cash;
      if (usd > p.cash) return say(`There's ${shortUsd(p.cash)} free. The rest is in what I hold.`);
      return say(`I'll send ${shortUsd(usd)} back to your balance. Say confirm.`, ask(model, "withdraw", `Withdraw ${shortUsd(usd)}`, [{ name: "To", value: "Your balance" }, { name: "Left here", value: shortUsd(usdOf(p) - usd) }], null, () => ((p.cash -= usd), `Done. ${shortUsd(usd)} is back in your balance.`)));
    }

    const biggest = [...p.held].sort((a, b) => b.units * b.coin.priceUsd - a.units * a.coin.priceUsd)[0];
    const profitIs = figureAfter(text, /\bprofits?\b/i);
    const lossIs = figureAfter(text, /\b(stop|loss)\b( loss)?/i);
    /** Into a perp: now, or once its price is there. Percent are of what is put in. */
    const goes = (coin: Coin, side: Side, leverage: number, putIn: number, at: number | null) => {
      if (p.perps === null) return say(PERP_SAY.noMoney);
      if (putIn > p.perps) return say(`There's only ${shortUsd(p.perps)} free in my perps account.`);
      const { name, symbol, priceUsd: now } = coin;
      const from = at ?? now;
      const up = side === "long" ? 1 : -1;
      const level = (f: Figure | null, gains: 1 | -1) => (f === null ? null : f.is === "pct" ? from * (1 + (up * gains * f.n) / 100 / leverage) : f.n);
      const o: Opening = { name, symbol, side, leverage, putIn, sizeUsd: putIn * leverage, at, now, liquidation: from * (1 - up * (1 / leverage - 1 / 80)), takeProfit: level(profitIs, 1), stopLoss: level(lossIs, -1) };
      const made = ask(model, "perp", openTitle(o), openLines(o), coin, () => {
        p.perps = (p.perps ?? 0) - putIn;
        if (at === null) p.open.unshift({ coin, side, leverage, putIn });
        else p.waits.unshift({ id: made.id, coin: named(coin), ...waitsWhat({ ...o, at }), usd: putIn, of: coin, since: clock(), perp: o });
        return `Done. ${openedSaid({ name, side, leverage, putIn, price: at === null ? now : null, filled: at === null ? "all" : "none", waitsFor: at, missing: [] })}`;
      });
      return say(`${openSaid(o)} Say confirm.`, made);
    };
    if (!/\b(buy|long|short)\b/i.test(text) && /\b(sell|stop|profit)\b/i.test(text)) {
      const lately = p.held.find((h) => h.coin.symbol === actions.filter((a) => a.kind === "buy" && a.state === "done" && !a.id.startsWith("old")).at(-1)?.coin?.symbol);
      const h = p.held.find((x) => x.coin === (coinIn(text) ?? onScreen)) ?? lately ?? biggest;
      if (!h) return say("I don't hold anything to sell.");
      const { coin } = h;
      const { priceUsd: now } = coin;
      // "Sell it if it hits three hundred" is a profit to take, and one under today's price stops a loss.
      const hits = figureAfter(text, /\b(if|when|once)\b/i);
      const falls = /\b(falls?|drops?|dips?|down|under|below|loses)\b/i.test(text);
      const there = profitIs || lossIs ? null : priceAt(hits, now, !falls);
      const profit = priceAt(profitIs, now, true) ?? (there !== null && there >= now ? there : null);
      const loss = priceAt(lossIs, now, false) ?? (there !== null && there < now ? there : null);
      if (profit !== null || loss !== null) {
        const share = /\bhalf\b/i.test(text) ? 0.5 : 1;
        return waitFor(coin, { name: coin.name, ticker: coin.symbol, then: "sell", now, units: h.units * share, part: share === 1 ? "all of it" : "half of it", profit, loss, until }, null);
      }
      const part = /\bhalf\b/i.test(text) ? 0.5 : /\d+ ?%|percent/i.test(text) && figure ? Math.min(1, figure / 100) : figure && !/\b(all|everything)\b/i.test(text) ? Math.min(1, figure / (h.units * coin.priceUsd)) : 1;
      const n = h.units * part;
      const usd = n * coin.priceUsd;
      const much = part === 1 ? `all of your ${coin.name}` : part === 0.5 ? `half of your ${coin.name}` : `${shortUsd(usd)} of ${coin.name}`;
      return say(
        `Selling ${much} for about ${shortUsd(usd)}. Say confirm.`,
        ask(model, "sell", part === 1 ? `Sell all ${coin.symbol}` : part === 0.5 ? `Sell half of ${coin.symbol}` : `Sell ${shortUsd(usd)} of ${coin.symbol}`, [{ name: "You sell", value: `${shownUnits(n)} ${coin.symbol}` }, { name: "You get", value: `About ${shortUsd(usd)}` }, { name: "Price", value: shownPrice(coin.priceUsd) }], coin, () => {
          p.cash += usd;
          h.units -= n;
          h.paid *= 1 - part;
          p.held = p.held.filter((x) => x.units * x.coin.priceUsd > 0.01);
          return `Done. You got ${shortUsd(usd)}.`;
        })
      );
    }

    const coin = meant;
    if (!coin) return say("Which one do you want to buy?");
    // "Take profit at fifty percent" names no price to wait for.
    const when = /\b(if|when|once)\b/i.exec(text) ?? /\bat\b/i.exec(text.split(/\b(?:take )?profits?\b|\bstop\b/i)[0]);
    const before = figuresIn(when ? text.slice(0, when.index) : text);
    const usd = before.find((f) => f.is === null && f.n >= 2)?.n ?? 50;
    const has = p.held.find((h) => h.coin === coin);
    const there = has ? has.units * coin.priceUsd : 0;
    if (p.paused) return say(SAY.paused);
    if (!rules.can.includes(coin.kind)) return say(`I'm not allowed to trade ${saidKind(coin.kind)}. Say let you trade ${saidKind(coin.kind)}, and I will.`);
    const hit = when && figureAfter(text.slice(when.index), /\b(if|when|once|at)\b/i);
    const side: Side = /\bshort\b/i.test(text) ? "short" : "long";
    const leverage = before.find((f) => f.is === "x")?.n ?? 1;
    if (when && hit) {
      const { name, symbol: ticker, priceUsd: now, kind: is } = coin;
      const at = priceAt(hit, now, /\b(rises?|gains?|climbs?|up|over|above)\b/i.test(text.slice(when.index))) ?? now;
      if (is === "nfts") return waitFor(coin, { name, ticker, then: "buy", now, at, units: 1, usd: at, piece: true, until }, at);
      if (usd > rules.positionUsd) return say(`That's over your ${shortUsd(rules.positionUsd)} a position.`);
      if (is === "perps") return goes(coin, side, leverage, usd, at);
      if (usd > p.cash) return say(`There's only ${shortUsd(p.cash)} free to buy with.`);
      return waitFor(coin, { name, ticker, then: "buy", now, at, usd, units: usd / at, profit: priceAt(profitIs, at, true), loss: priceAt(lossIs, at, false), until }, usd);
    }
    if (coin.capUsd === null) return say(`At what price? Say: if it falls to ${shownPrice(coin.priceUsd * 0.95)}.`);
    if (coin.kind === "perps") return usd > rules.positionUsd ? say(`That's over your ${shortUsd(rules.positionUsd)} a position.`) : goes(coin, side, leverage, usd, null);
    if (there + usd > rules.positionUsd) return say(`That's over your ${shortUsd(rules.positionUsd)} a position.${there > 0 ? ` I already have ${shortUsd(there)} in ${coin.name}.` : ""}`);
    if (usd > p.cash) return say(`There's only ${shortUsd(p.cash)} free to buy with.`);
    const n = usd / coin.priceUsd;
    const shares = coin.kind === "stocks" ? " shares" : "";
    return say(
      `Buying ${shortUsd(usd)} of ${coin.name}. You get about ${saidUnits(n)}${shares}. Say confirm.`,
      ask(model, "buy", `Buy ${shortUsd(usd)} of ${coin.symbol}`, [{ name: "You get", value: `About ${shownUnits(n)} ${coin.symbol}` }, { name: "Price", value: shownPrice(coin.priceUsd) }, { name: "Market cap", value: `$${shownUnits(coin.capUsd)}` }, { name: "Left to trade", value: shortUsd(p.cash - usd) }], coin, () => {
        p.cash -= usd;
        hold(p, coin, n, usd);
        return { said: `Done. You got ${saidUnits(n)}${shares && `${shares} of`} ${coin.name}.`, shown: `You got ${shownUnits(n)} ${coin.symbol}.` };
      })
    );
  };

  const answer = (a: ActionCard & { at: string }, reply: string | null = null, job: Job | null = null): ActionAnswer & { at: null } => ({ reply, action: show(a), job, at: null });
  /** A slide is its own yes. */
  const slid = (a: ActionCard & { at: string }) => {
    a.state = "working";
    return answer(a, null, { do: "sign", action: a.id, address: "9pLe…dR47", transaction: "cHJhY3RpY2U=" });
  };
  return {
    linked: (model) => {
      purses[model].connected = true;
    },
    async state(): Promise<MaxState> {
      await nap(350);
      return { unlocked: true, models: MODEL_IDS.map(card), working: actions.filter((a) => a.state === "working").map(show), kinds: KINDS, hears: true };
    },
    async turn(what: Ask, about: TurnAbout) {
      const heard = "audio" in what ? hear() : null;
      await nap(1_200);
      if ("audio" in what && !heard) return { heard: null, reply: SAY.notCaught, action: null, job: null, at: null };
      const told = understand("text" in what ? what.text : (heard as string), about);
      // A "confirm" is only ever about the last one read back.
      if (told.action?.state === "waiting") for (const a of actions) if (a.state === "waiting" && a.id !== told.action.id) a.state = "cancelled";
      if (told.action?.state === "waiting" && !readBack.has(told.action.id)) readBack.set(told.action.id, told.reply);
      return { heard, ...told, at: null };
    },
    async done(id: string, what: JobDone) {
      const a = actions.find((x) => x.id === id);
      if (!a) throw new Error("Can't find that one.");
      if ("look" in what) {
        await nap(200);
        return answer(a);
      }
      if ("cancel" in what) {
        await nap(200);
        if (a.state === "waiting") a.state = "cancelled";
        return answer(a);
      }
      await nap(1_400);
      if ("failed" in what) {
        Object.assign(a, { state: "failed", outcome: null });
        return answer(a, SAY.didntGo);
      }
      return answer(a, finish(a));
    },
    async activity(model: ModelId) {
      await nap(300);
      return { actions: actions.filter((a) => a.model === model && (a.state === "done" || a.state === "failed" || a.state === "working")).map((a) => ({ ...a })).reverse() };
    },
    async change(model, change) {
      await nap(700);
      if ("rules" in change) purses[model].rules = change.rules;
      else purses[model].paused = change.paused;
      return card(model);
    },
    async out(model, what) {
      await nap(700);
      const p = purses[model];
      if ("sell" in what) {
        const h = p.held.find((x) => x.coin.address === what.sell);
        if (!h) throw new Error("I don't hold any of that.");
        const worth = h.units * h.coin.priceUsd;
        return slid(ask(model, "sell", `Sell all ${h.coin.symbol}`, [{ name: "You get", value: `About ${shortUsd(worth)}` }], h.coin, () => ((p.held = p.held.filter((x) => x !== h)), (p.cash += worth), `Done. You got ${shortUsd(worth)}.`)));
      }
      if ("close" in what) {
        const o = p.open.find((x) => `perp:${x.coin.address}` === what.close);
        if (!o) throw new Error("There was nothing left of it.");
        return slid(closeOf(model, o).action);
      }
      if ("cancel" in what) {
        const w = p.waits.find((x) => x.id === what.cancel);
        if (!w) throw new Error("That one isn't waiting any more.");
        return slid(offOf(model, w).action);
      }
      const usd = "all" in what ? p.cash : Math.min(what.usd, p.cash);
      return slid(ask(model, "withdraw", `Withdraw ${shortUsd(usd)}`, [{ name: "To", value: "Your balance" }], null, () => ((p.cash -= usd), `Done. ${shortUsd(usd)} is back in your balance.`)));
    },
    async orders(model) {
      await nap(300);
      const p = purses[model];
      const w = p.waits.find((x) => x.order?.then === "buy" && !x.order.piece && clock() - x.since >= FILLS_MS);
      const a = actions.find((x) => x.id === w?.id);
      if (!w?.order || !a) return { news: [], at: null };
      const { order, of: coin, usd } = w;
      const paid = shortUsd(usd ?? 0);
      const turns = !!order.profit && !!order.loss;
      hold(p, coin, order.units, usd ?? 0);
      if (turns) {
        const then: Order = { ...order, then: "sell", part: "all of it" };
        Object.assign(w, { order: then, ...orderListed(then), usd: null });
      } else p.waits = p.waits.filter((x) => x !== w);
      a.outcome = turns ? `Waits ${w.when[0].toLowerCase()}${w.when.slice(1)}` : `You got ${shownUnits(order.units)} ${coin.symbol} for ${paid}.`;
      return { news: [{ reply: `${coin.name} got to your price. You got ${bought(order.units, coin)} for ${paid}.${turns ? " Now it waits to be sold." : ""}`, action: show(a), job: null }], at: null };
    },
    async setUp(model) {
      await nap(700);
      purses[model].made = true;
      return card(model);
    },
    async addMoney({ model }, usd) {
      await nap(1_200);
      purses[model].cash += usd;
    },
    async sign() {
      await nap(300);
      return "c2lnbmVk";
    },
    async post() {
      await nap(500);
      return "practice-post";
    },
    async perp() {
      await nap(900);
      return { unsure: true };
    },
    async movePerps({ model }, way, usd) {
      await nap(1_200);
      const p = purses[model];
      const there = p.perps ?? 0;
      const moved = way === "in" ? (usd ?? 0) : (usd ?? there);
      if (way === "out" && moved > there) throw new Error("There isn't that much free. Nothing was moved.");
      p.perps = there + (way === "in" ? moved : -moved);
      return moved;
    },
  };
}

/** His voice takes as long as it would, and makes no sound. */
function silentVoice(): Pick<Wire, "say" | "hush"> {
  let round = 0;
  let over = Promise.resolve();
  let tell: (talking: boolean) => void = () => {};
  const nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  return {
    say(text, onTalking) {
      const mine = round;
      tell = onTalking;
      over = over.then(async () => {
        if (mine !== round) return;
        await nap(250);
        if (mine !== round) return;
        onTalking(true);
        for (let left = Math.min(6_000, Math.max(900, text.length * 55)); left > 0 && mine === round; left -= 100) await nap(100);
        if (mine === round) onTalking(false);
      });
    },
    hush() {
      round += 1;
      tell(false);
    },
  };
}

export const practiceWire = (): Wire => ({ ...pretendServer(), ...silentVoice() });
