// A perp through every door of Max's server: the real routes, records and rules, on a pretend
// exchange and a pretend database. The phone's part is done as the app does it (hand.ts), and
// everything between the two is JSON. What an exchange does on a bad day is in perps.check.ts.
//
//   tsx --tsconfig tsconfig.json src/lib/max/agent/perps/doors.check.ts

import { check, clock, device, plugIn, run, same, strays, venue, wallet, type Device, type Wallet } from "./stage";
import { COIN, raise } from "@/lib/execution/solana/stage";
import { actions, app, ask, buys, call, card, device as signs, fuelled, given, hand, leaks, load, MAIN, make, maker, ME, past, RULES, sells, start as begin, state, talk, withCoins, type Row } from "../stage";
import type { ActionAnswer, JobDone } from "../types";
import { perp } from "./hand";

// Theirs stood itself in front of ours when it was loaded.
plugIn(globalThis.fetch);
const others = globalThis.fetch;

let model: Wallet;
let phone: Device;
const EVERYTHING = { ...RULES, positionUsd: 200, dayLossUsd: 50, can: ["tokens", "stocks", "perps"] };
const GATE = "NEXT_PUBLIC_SIGMA_PERPS_REGION_GATE";

/** A model with a hundred dollars in its wallet, and `usd` in its perps account. Null: it has none.
 *  `bare`: nothing that it could pay the network with is there yet, so that is bought first. */
async function start(usd: number | null = 500, o: { gate?: string; holds?: bigint; bare?: true } = {}) {
  process.env[GATE] = o.gate ?? "open";
  venue.fresh();
  await clock.on(120_000);
  await begin((o.bare ? given : fuelled)(100, ...(o.holds ? [withCoins(o.holds)] : [])), { rules: EVERYTHING });
  plugIn(others);
  model = wallet();
  phone = device(model);
  await make.agentWallet.updateMany({ where: {}, data: { evm: usd === null ? null : model.address } });
  if (usd) venue.fund(model.address, usd);
}

const NULLS = { leverage: null, price: null, move_percent: null, take_profit_price: null, take_profit_percent: null, stop_loss_price: null, stop_loss_percent: null };
const wants = (o: object = {}, more: Parameters<typeof ask>[2] = {}) => ask("propose_perp", { address: "perp:BTC", side: "long", usd: 50, ...NULLS, leverage: 10, ...o }, more);
const out = (body: object) => call<ActionAnswer>("agents/[model]/slide", "POST", { body, params: { model: "claude" } });
const handIn = async (id: string, what: JobDone): Promise<ActionAnswer> => {
  const got = await hand(id, JSON.parse(JSON.stringify(what)) as JobDone);
  if (got.status !== 200) throw new Error(`${Object.keys(what)}: ${got.status} ${got.body.message}`);
  return got.body;
};
/** The drawer does what it is told until there is no more of it. */
async function through(first: Pick<ActionAnswer, "action" | "job">, on = phone) {
  const said: string[] = [];
  let { action, job } = first;
  for (let turn = 0; turn < 60 && action.state === "working"; turn++) {
    if (!job) await clock.on(2_000);
    if (job && job.do !== "perp") throw new Error(`a perp is not for this: ${job.do}`);
    const now = await handIn(action.id, job ? { perp: await perp(job, on.approve, on.around) } : { look: true });
    ({ action, job } = now);
    if (now.reply) said.push(now.reply);
  }
  return { action, said };
}
/** "Confirm", and everything after it. */
async function confirm() {
  const { reply, action, job } = (await talk("Confirm.")).body;
  return { reply, ...(action ? await through({ action, job }) : { action: null, said: [] as string[] }) };
}
const has = (coin = "BTC") => venue.account(model.address).open.get(coin)?.szi ?? 0;
const orders = () => venue.sent("order").length;
/** What its maker was told of how things stand. */
const notes = () => JSON.stringify(maker.sent.at(-1));

void raise().then(() => run({
  "from the first word to the last": async () => {
    await start();
    const asked = (await wants({ price: 60_000, take_profit_price: 66_000, stop_loss_price: 57_000 })).body;
    same("it is read back", asked.reply, "If Bitcoin falls to $60,000, I go 10x long with $50. I take profit at $66,000 and stop at $57,000. Say confirm.");
    same("its card", [asked.action?.kind, asked.action?.state, asked.action?.title, asked.action?.lines.map((l) => `${l.name} ${l.value}`), asked.action?.coin], ["perp", "waiting", "10x long BTC at $60,000", ["You put in $50", "Size $500", "Liquidation About $54,700", "Take profit $66,000", "Stop loss $57,000"], { symbol: "BTC", name: "Bitcoin", imageUrl: "/api/perps/logo/BTC", chain: "perp", address: "BTC" }]);
    check("its maker knew of the account", notes().includes("Your perps account, which is apart from your wallet: $500 in all, $500 of it free to trade with.") && notes().includes("Nothing is open there."));
    const end = await confirm();
    same("the yes, and the end of it", [end.reply, end.said, end.action?.state], ["On it.", ["Done. It waits for $60,000."], "done"]);
    const { wallet: w } = await card();
    same("its card at the top has it", [w?.evm, w?.perps, w?.waits.map((x) => [x.id, x.what, x.when])], [model.address, { usd: 500, freeUsd: 450 }, [[end.action?.id, "10x long, $50", "At $60,000"]]]);
    await talk("how are we doing");
    check("and its maker, with the id to call it off by", notes().includes(`Waiting there: 10x long on Bitcoin, address perp:BTC, at $60,000 with $50, take profit $66,000, stop loss $57,000, id ${end.action?.id}.`));
    venue.moves("BTC", 59_900);
    await clock.on(61_000);
    const then = (await card()).wallet;
    same("it filled by itself", [then?.held.map((h) => [h.symbol, h.chain, h.perp]), then?.waits.length], [[["BTC", "perp", { side: "long", leverage: 10 }]], 0]);
    await ask("propose_perp_close", { address: "perp:BTC", percent: 100, usd: null });
    const closed = await confirm();
    check("closed by voice", /^Done\. It's closed at \$59,900, down \$\d+\.\d\d\.$/.test(closed.said.join()) && has() === 0, closed);
    same("everything he did is in the list", (await past()).map((a) => [a.title, a.state]), [["Close your BTC long", "done"], ["10x long BTC at $60,000", "done"]]);
  },

  "the price moved before the yes": async () => {
    await start();
    same("read back at one price", (await wants()).body.reply, "Going 10x long on Bitcoin with $50, at about $64,000. Say confirm.");
    venue.moves("BTC", 66_000);
    await clock.on(15_000);
    const again = (await talk("Confirm.")).body;
    same("and again at another", [again.reply, again.action?.state, again.job, orders()], ["The price moved. Going 10x long on Bitcoin with $50, at about $66,000. Say confirm.", "waiting", null, 0]);
    const end = await confirm();
    check("and made at that one", end.action?.state === "done" && has() > 0 && actions().filter((a) => a.state === "done").length === 1, end);
  },

  "the exchange can't be asked at the yes": async () => {
    await start();
    await wants();
    await clock.on(15_000);
    venue.fate = () => "drop";
    const { reply, action, job } = (await talk("Confirm.")).body;
    same("nothing is done, and he says so", [reply, action?.state, job, orders()], ["I can't check my perps account right now. Nothing was done. Try again in a moment.", "cancelled", null, 0]);
  },

  "said twice, and on two phones": async () => {
    await start();
    await wants();
    const first = (await talk("Confirm.")).body;
    const again = (await talk("Confirm.")).body;
    same("the second one is the first one's", [again.action?.id, actions().length], [first.action?.id, 1]);
    const other = device(model);
    const both = await Promise.all([through({ action: first.action!, job: first.job }), through({ action: first.action!, job: first.job }, other)]);
    same("one order", [orders(), both.map((b) => b.action.state), venue.account(model.address).fills.length], [1, ["done", "done"], 1]);
  },

  "the app is closed in the middle of it": async () => {
    await start();
    await wants({ stop_loss_price: 60_000 });
    const { action, job } = (await talk("Confirm.")).body;
    if (job?.do !== "perp") throw new Error("no perp job");
    await handIn(action!.id, { perp: await perp(job, phone.approve, phone.around) }); // and what came back was never seen
    await clock.on(3_000);
    const again = await handIn(action!.id, { look: true });
    same("opened again it gets what it was given", again.job?.do === "perp" && again.job.ask.step, "do");
    same("and it is done, once", [(await through(again)).said, orders(), venue.levels(model.address)], [["Done. I'm 10x long on Bitcoin with $50, from $64,000."], 1, [["sl", 60_000]]]);

    await start();
    await wants();
    const first = (await talk("Confirm.")).body;
    if (first.job?.do !== "perp") throw new Error("no perp job");
    const given = await handIn(first.action!.id, { perp: await perp(first.job, phone.approve, phone.around) });
    if (given.job?.do !== "perp") throw new Error("nothing given");
    await perp(given.job, phone.approve, phone.around);
    await clock.on(600_000);
    same("closed for good after it was sent: whoever looks next is told what became of it", [(await state()).models[0].wallet?.held.map((h) => h.symbol), (await handIn(first.action!.id, { look: true })).reply], [["BTC"], "Done. I'm 10x long on Bitcoin with $50, from $64,000."]);
  },

  "no perps for them": async () => {
    await start(null);
    const none = await wants();
    check("no account yet", none.body.action === null && none.body.reply === "There's no money in my perps account yet. Add some on my card at the top.", none.body.reply);
    check("its maker is told where that is done", notes().includes("You have no perps account yet. They set it up on your card at the top of this screen, with the money they put in it."));
    same("on its card: none", [(await card()).wallet?.evm ?? null, (await card()).wallet?.perps ?? null], [null, null]);

    await start(500, { gate: "geo" });
    await wants({ usd: 100 }, { headers: { "x-vercel-ip-country": "CH" } });
    await confirm();
    check("where they are allowed it goes through", has() > 0);
    const from = { headers: { "x-vercel-ip-country": "US" } };
    same("where they are not it is not opened", (await wants({ address: "ETH" }, from)).body, { ...(await wants({ address: "ETH" }, from)).body, reply: "Perps can't be traded where you are.", action: null, job: null });
    check("its maker knows", notes().includes("Perps can't be opened where they are. What is open can be closed."));
    await ask("propose_perp_close", { address: "perp:BTC", percent: 50, usd: null }, from);
    const half = await confirm();
    check("but what is open can be closed", half.action?.state === "done" && half.action.title === "Close half of your BTC long", half);

    await start(500, { gate: "blocked" });
    const off = await wants();
    check("switched off: nothing is opened", off.body.action === null && off.body.reply === "I can't trade perps right now.", off.body.reply);
    const change = (can: string[]) => call("agents/[model]", "PATCH", { body: { rules: { positionUsd: 100, dayLossUsd: 50, can } }, params: { model: "claude" } });
    const no = (await change(["perps"])).status;
    await start();
    same("and he can be told to trade them only while they can be had", [no, (await change(["perps"])).status, (await card()).rules?.can], [400, 200, ["perps"]]);
  },

  "what the phone hands in": async () => {
    await start();
    await wants();
    const { action, job } = (await talk("Confirm.")).body;
    const id = action!.id;
    const bad = [{ perp: null }, { perp: {} }, { perp: { ready: 7 } }, { perp: { ready: "0x12" } }, { perp: { did: "x".repeat(90) } }, { perp: { not: "because", key: null } }, { perp: "done" }];
    same("what can't be read is turned away", await Promise.all(bad.map(async (b) => (await hand(id, b as never)).status)), bad.map(() => 400));
    same("it can't be called off any more", (await hand(id, { cancel: true })).body.action?.state, "working");
    if (job?.do !== "perp") throw new Error("no perp job");
    const ready = await perp(job, phone.approve, phone.around);
    const given = await handIn(id, { perp: ready });
    for (const what of [{ signed: "bm90IGEgdHJhbnNhY3Rpb24=" }, { posted: "post" }, { failed: true }] as JobDone[]) {
      const now = await handIn(id, what);
      check(`handed in as something else, nothing is said to be over: ${Object.keys(what)}`, now.action.state === "working" && now.reply === null, now);
    }
    const end = await through({ action: given.action, job: given.job });
    same("and it goes on from there", [end.action.state, orders()], ["done", 1]);
    same("after that nothing changes it", [(await handIn(id, { perp: { not: "money", key: null } })).action.state, (await handIn(id, { perp: ready })).job], ["done", null]);

    await start(500);
    await buys(20);
    const coin = (await talk("Confirm.")).body.action!;
    same("a coin is not done by a perp's word", [(await hand(coin.id, { perp: { did: model.address } } as JobDone)).status, actions()[0].state], [400, "working"]);
  },

  "its MAXX AI has ended": async () => {
    await start();
    await wants({ usd: 100 });
    await confirm();
    await wants({ address: "ETH", usd: 30, price: 2_500, leverage: 5 });
    const waits = (await confirm()).action!;
    app.signedIn = { id: ME, isAdmin: false, email: "somebody@x.test" };
    same("he does nothing for them by voice", (await talk("close it")).status, 403);
    const is = (await state()).models[0].wallet!;
    same("what there is stays in sight", [is.held.map((h) => h.symbol), is.waits.map((w) => w.id)], [["BTC"], [waits.id]]);
    const closes = await out({ close: `perp:${is.held[0].address}` });
    same("one that is open is closed by a slide", [closes.status, closes.body.reply, closes.body.action?.title, closes.body.job?.do], [200, "On it.", "Close your BTC long", "perp"]);
    same("and only one thing at a time", (await out({ cancel: waits.id })).status, 409);
    check("it is closed", (await through(closes.body)).action.state === "done" && has() === 0);
    const off = await out({ cancel: waits.id });
    same("one that waits is called off", [off.body.reply, (await through(off.body)).said, venue.resting(model.address).length], ["On it.", ["Done. It's called off."], 0]);
    await clock.on(61_000);
    same("there is nothing more to close", [(await out({ close: "perp:BTC" })).body.message, (await out({ cancel: waits.id })).body.message], ["I have nothing open on Bitcoin.", "That one isn't waiting any more."]);
    same("and what can't be read is turned away", await Promise.all([{ close: 7 }, { close: "" }, { cancel: "x".repeat(61) }, { cancel: null }].map(async (b) => (await out(b)).status)), [400, 400, 400, 400]);
    same("its dollars are all free again", (await card()).wallet?.perps?.freeUsd === (await card()).wallet?.perps?.usd, true);
  },

  "one day, for everything it trades": async () => {
    await start(500, { holds: 8_000_000_000n });
    await wants({ usd: 100 });
    await confirm();
    check("with little lost a coin can be bought", (await buys(20)).body.action !== null);
    venue.moves("BTC", 60_500);
    await clock.on(5_000);
    const late = (await talk("Confirm.")).body;
    check("lost between the two: the yes finds it", late.action?.state === "cancelled" && late.job === null && /^I'm down \$5\d(\.\d\d)? today, and \$50 is the most/.test(late.reply ?? ""), late);
    await clock.on(61_000);
    const no = (await buys(20)).body;
    check("with the day's most lost on a perp it can't", no.action === null && /most I may lose|lost/i.test(no.reply ?? ""), no.reply);
    check("nor can another perp be opened", (await wants({ address: "ETH" })).body.action === null);
    venue.fate = () => "drop";
    await clock.on(61_000);
    same("nobody knows how the perps stand: nothing is bought", (await buys(20)).body.reply, "I can't check what I hold right now. Nothing was done. Try again in a moment.");
    check("and what it holds can still be sold", (await sells(100)).body.action?.state === "waiting");

    await start(500, { bare: true });
    await wants({ usd: 100 });
    await confirm();
    await buys(20);
    const { action, job } = (await talk("Confirm.")).body as ActionAnswer;
    venue.moves("BTC", 60_500);
    await clock.on(5_000);
    const end = await signs({ action, job });
    check("lost after the yes, before the coin itself is bought: it isn't", end.signed === 1 && end.action.state === "failed" && /^I'm down \$5\d(\.\d\d)? today, .* Nothing was bought\.$/.test(end.said.at(-1) ?? ""), end);
  },

  "it gets its account": async () => {
    await start(null);
    const evm = (index: number, address = wallet().address) => ({ address, chainType: "ethereum", index, embedded: true, imported: false, privyWalletId: `e${index}`, delegated: false });
    const [mine, more] = [evm(0), evm(1)];
    const gives = (o: object = {}) => call<Row>("agents", "POST", { body: { model: "claude", identityToken: "a good token", perps: true, ...o } });
    app.wallets = { own: [mine], more: [] };
    same("not before their own is known", [(await gives()).status, (await gives()).body.message], [409, "Your own wallet is still being set up. Try again in a moment."]);
    await make.wallet.create({ data: { userId: ME, caip2: "eip155:8453", address: mine.address, provider: "PRIVY_EMBEDDED", isPrimary: true } });
    same("none is made yet: the phone makes one", (await gives()).body, { make: true });
    app.wallets = { own: [mine], more: [more] };
    same("that is its account from now on", [(await gives()).body, (await gives()).body, (await card()).wallet?.evm], [{ account: more.address }, { account: more.address }, more.address]);
    same("a model without a wallet has none", (await gives({ model: "grok" })).status, 409);
    same("without it, a wallet is what it was", (await call<Row>("agents", "POST", { body: { model: "claude", identityToken: "a good token" } })).body.card?.model, "claude");
    app.signedIn = { id: ME, isAdmin: false, email: "somebody@x.test" };
    same("none is given without MAXX AI", (await gives()).status, 403);
  },

  "the account is to be deleted": async () => {
    // One server throughout: what it fetches while it runs does not start anew with it.
    await start(500);
    const { modelMoneyBlock } = load("@/lib/accountDeletion") as typeof import("@/lib/accountDeletion");
    const block = async (usd: number | null, fate?: "drop") => {
      venue.fresh();
      await clock.on(61_000);
      await begin(given(0), { rules: EVERYTHING, same: true });
      plugIn(others);
      await make.agentWallet.updateMany({ where: {}, data: { evm: usd === null ? null : model.address } });
      if (usd) venue.fund(model.address, usd);
      if (fate) venue.fate = () => fate;
      return (await modelMoneyBlock(ME))?.error ?? null;
    };
    same("with money in a model's perps account: not yet", await block(5), "MODEL_WALLET_NOT_EMPTY");
    same("one that can't be read is not empty", await block(5, "drop"), "MODEL_WALLET_UNREAD");
    same("with next to nothing, and without one: nothing in the way", [await block(0.5), await block(null)], [null, null]);
  },

  "what nobody is told": () => {
    same("how it gets there", leaks, []);
    same("and nobody was asked who should not be", strays, []);
    check("their own wallet was never in it", !JSON.stringify(venue.heard).includes(MAIN.toBase58()) && COIN !== undefined && typeof load === "function");
  },
}));
