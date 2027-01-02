// npx tsx --tsconfig tsconfig.json src/components/max/phone/practice.check.ts
//
// The pretend server answers as the contract says, and a whole conversation can be had with it.
import { ASSET_KINDS, FIRST_RULES, type ActionCard, type MaxState, type ModelCard, type TurnAnswer } from "@/lib/max/agent/types";
import { figureIn, pretendServer } from "./practice";
import { followJobs } from "./turn";

let ok = 0;
let failed = 0;
const check = (name: string, good: boolean, said: unknown = "") => {
  if (good) ok += 1;
  else failed += 1;
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : `  ${String(said)}`}`);
};

const near = (a: number | null | undefined, b: number, by = 0.02) => a != null && Math.abs(a - b) < by;

async function all() {
  check("figures, in digits and in words", ["buy $50 of bonk", "buy fifty dollars of bonk", "withdraw a hundred", "a hundred and twenty five", "two thousand", "1,200.50 please", "twenty five"].map(figureIn).join() === "50,50,100,125,2000,1200.5,25", ["buy $50 of bonk", "buy fifty dollars of bonk", "withdraw a hundred", "a hundred and twenty five", "two thousand", "1,200.50 please", "twenty five"].map(figureIn).join());
  check("none where there is none", figureIn("sell half of it and confirm") === null);

  let t = Date.parse("2026-12-31T12:00:00Z");
  const list: (string | null)[] = [];
  const server = pretendServer({ clock: () => t, nap: async () => {}, hear: () => list.shift() ?? null });
  const grok = (s: MaxState): ModelCard => s.models.find((m) => m.model === "grok") as ModelCard;
  const first = await server.state();
  check("it is a state as the contract has it", first.unlocked && first.models.map((m) => m.model).join() === "claude,chatgpt,grok" && first.kinds.every((k) => ASSET_KINDS.includes(k)) && typeof first.hears === "boolean");
  check("one with a wallet, one without, one not connected", grok(first).wallet !== null && first.models[0].connected && first.models[0].wallet === null && !first.models[1].connected);
  const usd = grok(first).wallet?.usd ?? 0;
  check("its money is what it holds and what is free", near(usd, (grok(first).wallet?.cashUsd ?? 0) + (grok(first).wallet?.held.reduce((n, h) => n + (h.usd ?? 0), 0) ?? 0)) && near(usd, 500, 1), usd);

  /** What was read back last, and waits: as the drawer keeps it. */
  let waiting: string | null = null;
  const say = async (text: string, model: "grok" | "claude" | null = "grok", coin: { chain: string; address: string } | null = null, shown?: TurnAnswer["show"]): Promise<TurnAnswer> => {
    const on = shown?.what === "chart" ? [shown.of] : shown?.what === "list" ? shown.of : undefined;
    const said = await server.turn({ text }, { model, waiting, said: [], looking: { coin, ...(on ? { shown: on } : {}) } });
    waiting = said.action?.state === "waiting" ? said.action.id : null;
    return said;
  };
  const through = async (a: TurnAnswer) => {
    let last = a.action as ActionCard;
    const words: string[] = [];
    if (a.job) await followJobs(a.job, server, (x) => ((last = x.action), words.push(x.reply ?? "")));
    return { last, words: words.join(" ") };
  };

  const moving = await say("What's moving today?");
  check("a question is only answered", moving.reply.length > 20 && moving.action === null && moving.job === null);

  const buy = await say("buy fifty dollars of bonk");
  check("an order is read back and waits", buy.action?.state === "waiting" && buy.action.title === "Buy $50 of BONK" && /say confirm/i.test(buy.reply) && buy.job === null, JSON.stringify(buy));
  check("...with two to four lines, its coin and 45 seconds", (buy.action?.lines.length ?? 0) >= 2 && (buy.action?.lines.length ?? 9) <= 4 && buy.action?.coin?.symbol === "BONK" && Date.parse(buy.action?.until ?? "") - t === 45_000);
  check("nothing moved yet", near(grok(await server.state()).wallet?.cashUsd, 318.4));
  const yes = await say("Confirm.");
  check("confirmed, it is on its way with something to do", yes.action?.id === buy.action?.id && yes.action?.state === "working" && yes.job?.do === "sign");
  const bought = await through(yes);
  check("...and done", bought.last.state === "done" && bought.words === "Done. You got 27 million Bonk." && bought.last.outcome === "You got 27M BONK.", bought.words);
  const after = grok(await server.state());
  check("the money moved and the whole is the same", near(after.wallet?.cashUsd, 268.4) && near(after.wallet?.usd, usd) && after.wallet?.held.some((h) => h.symbol === "BONK" && near(h.usd, 50)) === true);

  const half = await through(await (await say("sell half"), say("confirm")));
  check("\"sell half\" is of what was bought last", half.last.title === "Sell half of BONK" && half.last.state === "done" && near(grok(await server.state()).wallet?.cashUsd, 293.4), half.last.title);
  const shown = await say("sell all of this", "grok", { chain: "solana", address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" });
  check("...or of the coin on the screen", shown.action?.title === "Sell all WIF", shown.action?.title);
  const no = await say("never mind, cancel it");
  check("cancelled by voice", no.action?.id === shown.action?.id && no.action?.state === "cancelled" && no.job === null);
  check("nothing is left to confirm", (await say("confirm")).action === null);

  const late = await say("withdraw a hundred");
  t += 45_001;
  const over = await say("confirm");
  check("one that ran out is not done", over.action?.id === late.action?.id && over.action?.state === "expired" && over.job === null && near(grok(await server.state()).wallet?.cashUsd, 293.4));
  const tapped = await server.done((await say("withdraw a hundred")).action?.id ?? "", { cancel: true });
  check("cancelled by a tap", tapped.action.state === "cancelled" && tapped.job === null);
  const asked = await server.done((await say("withdraw a hundred")).action?.id ?? "", { look: true });
  check("asked what became of one, it tells, and nothing moves", asked.action.state === "waiting" && asked.reply === null && asked.job === null && near(grok(await server.state()).wallet?.cashUsd, 293.4));
  await through(await say("confirm"));
  check("withdrawn", near(grok(await server.state()).wallet?.cashUsd, 193.4));

  const older = await say("buy ten dollars of bonk");
  const newer = await say("buy twenty dollars of bonk");
  const state = async (a: TurnAnswer) => (await server.done(a.action?.id ?? "", { look: true })).action.state;
  check("a newer one takes the older one's place", (await state(older)) === "cancelled" && (await state(newer)) === "waiting");
  const okay = await say("okay");
  const thirty = await say("confirm, but make it thirty");
  check("neither an okay nor a yes with more to it is a yes", okay.job === null && /say confirm/i.test(okay.reply) && thirty.job === null && (await state(newer)) === "waiting", [okay.reply, thirty.reply].join(" | "));
  const other = await say("confirm", "claude");
  check("...nor is one said to another model", other.action === null && (await state(newer)) === "waiting", other.reply);
  await say("cancel");

  check("over a position's limit, nothing is made", (await say("buy two hundred of bonk")).action === null);
  await say("let you trade perps");
  const may = await say("confirm");
  check("the rules change by voice, with nothing for the device to do", may.action?.state === "done" && may.job === null && grok(await server.state()).rules?.can.join() === "tokens,stocks,perps", JSON.stringify(may));
  await say("pause");
  await say("confirm");
  check("paused, it buys nothing", grok(await server.state()).paused && (await say("buy twenty dollars of bonk")).action === null);
  await say("start again");
  await say("confirm");
  check("started again", !grok(await server.state()).paused && (await say("buy twenty dollars of bonk")).action?.state === "waiting");
  const post = await (await say("post that Bonk looks strong"), say("confirm"));
  check("a post is the device's to make", post.job?.do === "post" && post.job.body === "Bonk looks strong", JSON.stringify(post.job));
  const order = await say("put a stop loss at ten percent on nvidia");
  check("an order that waits for a price", order.action?.kind === "order" && order.action.title === "Sell NVDA if it drops 10%", order.action?.title);

  // ── charts, figures and lists ──
  const chart = await say("Show me Bonk's chart");
  check("a chart is shown, with the last hour where nobody said how far back", chart.show?.what === "chart" && chart.show.of.symbol === "BONK" && chart.show.window === "1h" && /up 12\.1% on the day/.test(chart.reply) && chart.action === null, chart.reply);
  const ever = await say("Show me all of it", "grok", null, chart.show);
  check("...and \"it\" is what was shown last", ever.show?.what === "chart" && ever.show.of.symbol === "BONK" && ever.show.window === "all", JSON.stringify(ever.show));
  const movers = await say("What's moving today?");
  check("several are a list", movers.show?.what === "list" && movers.show.of.map((o) => o.symbol).join() === "BONK,WIF,NVDA,BTC", JSON.stringify(movers.show));
  const wallet = await say("How's my wallet doing?");
  const mine = grok(await server.state());
  check("his wallet, as his card has it", wallet.show?.what === "wallet" && JSON.stringify(wallet.show.card) === JSON.stringify(mine), wallet.reply);

  // ── orders that wait for their price ──
  const setAt = await (await say("buy fifty dollars of it if it falls ten percent", "grok", null, chart.show), say("confirm"));
  const token = await through(setAt);
  check("a limit order on a token", token.last.kind === "order" && token.last.title === "Buy $50 of BONK at $0.00000167" && token.last.state === "done" && token.words === "Done. It's waiting for its price." && token.last.outcome === "Waits at $0.00000167", JSON.stringify(token));
  const set = grok(await server.state());
  check("...sets its money aside: less is free, and the whole is the same", near(set.wallet?.cashUsd, (mine.wallet?.cashUsd ?? 0) - 50) && near(set.wallet?.usd, mine.wallet?.usd ?? 0) && set.wallet?.waits.length === 1 && set.wallet.waits[0].what === "Buy $50", JSON.stringify(set.wallet?.waits));
  const both = await say("Take profit at twenty percent and stop loss at ten percent on Nvidia");
  check("on a stock, with both ends", both.action?.title === "Sell NVDA at +20% or -10%" && both.action.lines.map((l) => l.name).join() === "Take profit,Stop loss,You sell,Waits until" && (both.action?.lines[0].value ?? "") === "$161.16", JSON.stringify(both.action?.lines));
  const long = "Go ten x long on bitcoin with fifty dollars if it falls to forty five thousand";
  const perp = await through(await (await say(long), say("confirm")));
  check("on a perp", perp.last.title === "10x long BTC at $45,000" && perp.last.state === "done" && grok(await server.state()).wallet?.waits[0].what === "10x long, $50", JSON.stringify(perp.last));
  const floor = "Buy one Trencher if the floor drops to twenty";
  check("on an NFT only where it may", /not allowed to trade NFTs/.test((await say(floor)).reply));
  await say("let you trade NFTs");
  await say("confirm");
  const piece = await say(floor);
  check("...and then it waits for its floor", piece.action?.title === "Buy one TRENCH at $20" && piece.action.lines[0].name === "Floor now", JSON.stringify(piece.action));
  await through(await say("confirm"));
  const orders = await say("What orders are waiting?");
  check("all that waits, the newest first", orders.show?.what === "orders" && orders.show.of.map((w) => w.coin.symbol).join() === "TRENCH,BTC,BONK" && orders.reply === "3 are waiting for their price.", orders.reply);
  const off = await say("cancel my bonk order");
  check("one is called off as it was placed: read back first", off.action?.title === "Call off BONK: buy $50" && off.action.state === "waiting" && off.job === null && off.reply === "Calling off the order to buy $50 of Bonk. The $50 is free again then. Say confirm.", off.reply);
  const freed = await through(await say("confirm"));
  const free = grok(await server.state());
  check("...and its money is free again", freed.words === "Done. It's off, and $50 is free again." && free.wallet?.waits.map((w) => w.coin.symbol).join() === "TRENCH,BTC" && near(free.wallet?.usd, mine.wallet?.usd ?? 0), freed.words);

  // ── what the slides on his card do ──
  const slid = async (what: Parameters<typeof server.out>[1]) => {
    const went = await server.out("grok", what);
    return [(await through({ heard: null, ...went, reply: "" })).words, grok(await server.state()).wallet] as const;
  };
  const [perpOff, without] = await slid({ cancel: free.wallet?.waits.find((w) => w.coin.symbol === "BTC")?.id ?? "" });
  check("a waiting perp is called off, and what was put in is free there", perpOff === "Done. It's called off." && without?.waits.map((w) => w.coin.symbol).join() === "TRENCH" && near(without.perps?.freeUsd, 150) && near(without.perps?.usd, 150), perpOff);
  const gone = await server.out("grok", { cancel: "nobody" }).then(() => "", (e2: Error) => e2.message);
  check("one that doesn't wait any more: it says so", gone === "That one isn't waiting any more.", gone);
  const short = await say("Go four x short on bitcoin with forty dollars, take profit at fifty percent and stop loss at twenty percent");
  check("a perp at once", short.reply === "Going 4x short on Bitcoin with $40, at about $47,576. I take profit at $41,629 and stop at $49,955. Say confirm." && short.action?.title === "4x short BTC with $40" && short.action.kind === "perp", short.reply);
  const went = await through(await say("confirm"));
  const withIt = grok(await server.state()).wallet;
  check("...is among what he holds, and comes out of his perps account", went.words === "Done. I'm 4x short on Bitcoin with $40, from $47,576." && withIt?.held.at(-1)?.perp?.side === "short" && near(withIt.perps?.freeUsd, 110) && near(withIt.perps?.usd, 150) && near(withIt.cashUsd, without?.cashUsd ?? 0), went.words);
  const [closed, after2] = await slid({ close: "perp:BTC" });
  check("...and is closed by a slide", closed === "Done. It's closed at $47,576." && after2?.held.every((h) => !h.perp) === true && near(after2.perps?.freeUsd, 150), closed);
  const moved = [await server.movePerps(grok(await server.state()), "in", 50), await server.movePerps(grok(await server.state()), "out", null)];
  const tooMuch = await server.movePerps(grok(await server.state()), "out", 1).then(() => "", (e2: Error) => e2.message);
  check("money goes to his perps account and back, and no more than there is", moved.join() === "50,200" && near(grok(await server.state()).wallet?.perps?.freeUsd, 0) && /isn't that much/.test(tooMuch), [moved.join(), tooMuch].join());
  check("with none there he says so", /^There's only \$0 free in my perps account\.$/.test((await say("Go long on bitcoin with forty dollars")).reply), (await say("Go long on bitcoin with forty dollars")).reply);

  // ── its price is there ──
  const had = grok(await server.state()).wallet;
  await through(await (await say("buy fifty dollars of WIF if it falls ten percent"), say("confirm")));
  check("nothing is told too early", (await server.orders("grok", [])).news.length === 0);
  t += 45_000;
  const news = (await server.orders("grok", [])).news;
  const bag = grok(await server.state()).wallet;
  check("a purchase that waited is there, and he tells of it", news.length === 1 && news[0].reply === "dogwifhat got to your price. You got 483 dogwifhat for $50." && news[0].action.title === "Buy $50 of WIF at $0.104" && news[0].action.outcome === "You got 483 WIF for $50.", JSON.stringify(news));
  check("...once, and his card has it", (await server.orders("grok", [])).news.length === 0 && bag?.held.some((h) => h.symbol === "WIF") === true && bag.waits.every((w) => w.coin.symbol !== "WIF") && near(bag.cashUsd, (had?.cashUsd ?? 0) - 50), JSON.stringify(bag?.waits));
  await through(await (await say("buy twenty dollars of WIF if it falls ten percent, take profit at thirty percent and stop loss at fifteen percent"), say("confirm")));
  t += 45_000;
  const turned = (await server.orders("grok", [])).news;
  check("one with both ends waits to be sold then", /Now it waits to be sold\.$/.test(turned[0]?.reply ?? "") && grok(await server.state()).wallet?.waits[0].what === "Sell all of it", JSON.stringify(turned));

  // ── a confirm is about what he said last ──
  const ten = await say("buy ten dollars of bonk");
  await say("What's moving today?");
  const yesTo = await say("confirm");
  check("talked about something else, a confirm has it read back once more", yesTo.action?.id === ten.action?.id && yesTo.action?.state === "waiting" && yesTo.reply === ten.reply && yesTo.job === null, yesTo.reply);
  check("...and the next one counts", (await say("confirm")).job?.do === "sign");

  check("nobody connected, or no wallet: it says so", (await say("buy fifty of bonk", null)).action === null && (await say("buy fifty of bonk", "claude")).action === null);
  const made = await server.setUp("claude");
  const ruled = await server.change("claude", { rules: FIRST_RULES });
  await server.addMoney(ruled as ModelCard, 250);
  const claude = (await server.state()).models[0];
  check("a new wallet: made, its rules saved, money in it", made.wallet?.usd === 0 && made.rules === null && claude.rules?.positionUsd === 100 && claude.wallet?.usd === 250);
  const out = await server.out("claude", { all: true });
  await through(out as TurnAnswer & typeof out);
  check("...and all of it out again", (await server.state()).models[0].wallet?.usd === 0);

  const did = (await server.activity("grok")).actions;
  check("activity is what was said yes to, newest first", did.length >= 5 && did.every((a) => ["done", "failed", "working"].includes(a.state)) && did.every((a, i) => i === 0 || Date.parse(did[i - 1].at) >= Date.parse(a.at)), did.map((a) => `${a.title} ${a.state}`).join(" | "));

  list.push("buy ten dollars of bonk", null);
  const heard = await server.turn({ audio: new Blob([]) }, { model: "grok", waiting: null, said: [], looking: {} });
  check("a hold hears the next sentence of the list", heard.heard === "buy ten dollars of bonk" && heard.action?.title === "Buy $10 of BONK");
  const nothing = await server.turn({ audio: new Blob([]) }, { model: "grok", waiting: null, said: [], looking: {} });
  check("...or nothing, and asks again", nothing.heard === null && nothing.reply.length > 5 && nothing.action === null);

  console.log(`${ok} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void all();
