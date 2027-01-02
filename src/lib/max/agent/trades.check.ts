// Max with a connected model, from what is said to the trade that landed.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/max/agent/trades.check.ts

import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { walletAccount } from "@/lib/execution/solana/imitation";
import { readJupiterRouteV2Args } from "@/lib/execution/solana/jupiterRouteV2";
import type { Account } from "@/lib/execution/solana/imitation";
import type { PublicKey } from "@solana/web3.js";
import { accountOf, chain, COIN, GAS, held, jupiter, launches, market, OWNER, SHARES, STOCK, STRANGER, UNSEEN, USDC, WSOL } from "@/lib/execution/solana/stage";
import { $, actions, app, ask, balance, buys, call, card, confirm, device, ear, fuelled, given, heard, holds, lamports, load, MAIN, make, maker, onBoard, out, paidBy, past, restart, RULES, run, say, sells, start, talk, text, untouched, withCoins, type Got, type Row } from "./stage";
import type { ActionAnswer, ActionCard, Job, TurnAnswer } from "./types";

/** The least a trade may bring, as the chain itself is told in its bytes. */
function floorOf(job: Job | null): bigint {
  if (job?.do !== "sign") throw new Error(`nothing to sign: ${text(job)}`);
  for (const i of VersionedTransaction.deserialize(Buffer.from(job.transaction, "base64")).message.compiledInstructions) {
    try {
      return readJupiterRouteV2Args(Buffer.from(i.data)).onChainFloor;
    } catch {
      // Another instruction.
    }
  }
  throw new Error("no trade in it");
}
const limits = (o: object) => ask("propose_limits", { position_usd: null, day_loss_usd: null, allow: [], forbid: [], ...o });
const onCard = (o: object) => call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { rules: { ...RULES, ...o } } });

run({
  "a purchase, from the sentence to the coin": async () => {
    await start(given(100), { fee: true });
    {
      const asks = await buys(20);
      const a = asks.body.action as ActionCard;
      say(asks.status === 200 && a?.state === "waiting" && a.kind === "buy" && asks.body.job === null, "it is read back, and waits", asks);
      say(/^Buying \$20 of It\. You get about 7,\d{3}\. Say confirm\.$/.test(asks.body.reply), "the sentence has the amount, the name and what it brings", asks.body.reply);
      say(a.title === "Buy $20 of IT" && a.lines.length === 4 && a.coin?.address === COIN.toBase58(), "the card says the same", a);
      say(chain.landed!.length === 0 && holds(USDC) === $(100), "nothing has moved", chain.landed!.length);

      const { yes, end } = await confirm();
      say(yes.reply === "Buying it now." && yes.job?.do === "sign" && yes.job.address === OWNER.toBase58(), "confirm starts it, with that model's own wallet", yes);
      say(end?.action.state === "done" && /^Done\. You got 7,\d{3} It\.$/.test(end.said.at(-1) ?? ""), "and it is done, in one sentence", end);
      say(end?.signed === 2 && chain.landed!.length === 2, "a little for the network first, then the coin", { signed: end?.signed, landed: chain.landed!.length });
      const [row] = actions();
      const fuel = BigInt(row.plan.fuel);
      say(fuel === $(1.2) && holds(USDC) === $(80) - fuel, "what left is the $20 and that little, to the millionth", { fuel, left: holds(USDC) });
      say(lamports(OWNER) > 15_000_000n, "which is in its wallet", lamports(OWNER));
      say(row.usdMicro === $(20) && BigInt(row.units) === holds(COIN) && holds(COIN) > 0n && row.coin === COIN.toBase58(), "the record has what the chain has", row);
      const fee = holds(USDC, STRANGER);
      say(fee === 139_026n, "Sigma's 0.70% is in the treasury, out of the $20", fee);
      say(text(paidBy()) === text([GAS, OWNER]), "only the first one was paid for by somebody else", paidBy());
      const c = await card();
      say(c.wallet?.held[0]?.symbol === "IT" && Math.abs((c.wallet.usd ?? 0) - 99.8) < 0.3 && c.wallet.cashUsd === 78.8, "its card shows the coin and the dollars that are left", c.wallet);
      say((await past())[0]?.outcome === "You got 7,935 IT." && untouched(), "and the list of what it did", await past());
    }
  },

  "all there is, in its first trade": async () => {
    await start(given(30));
    const asks = await buys(30);
    say(asks.body.action?.title === "Buy $30 of IT" && asks.body.action.lines.at(-1)?.value === "$0", "read back", asks.body);
    const { end } = await confirm();
    say(end?.action.state === "done" && end.signed === 2 && holds(USDC) === 0n && holds(COIN) > 11_000_000_000n, "what the network is paid with comes out of it, and it is bought", { end, left: holds(USDC), has: holds(COIN) });
  },

  "the same, with a wallet that can pay the network": async () => {
    await start(fuelled(100));
    {
      await buys(20);
      const { end } = await confirm("yes do it");
      say(end?.action.state === "done" && end.signed === 1 && chain.landed!.length === 1 && holds(USDC) === $(80), "one signature, and $20 less", { end, usdc: holds(USDC) });
      say(actions()[0].usdMicro === $(20) && holds(USDC, STRANGER) === 0n, "where no treasury is named, all of it goes into the coin", actions()[0]);
      await buys(20);
      const { end: more } = await confirm();
      say(more?.action.state === "done" && actions().filter((x) => x.state === "done").length === 2, "and another one after it", more);
    }
  },

  "a stock": async () => {
    await start(fuelled(100));
    {
      const asks = await buys(20, STOCK);
      say(/^Buying \$20 of NVIDIA\b.*\. You get about 0\.13\d shares\. Say confirm\.$/i.test(asks.body.reply), "counted in shares", asks.body.reply);
      const { end } = await confirm();
      const shares = (Number(holds(STOCK)) / 1e8) * SHARES;
      say(end?.action.state === "done" && shares > 0.13 && shares < 0.14 && / shares of /.test(end.said.at(-1) ?? ""), "and it arrives", { end, shares });
    }
  },

  "a sale": async () => {
    await start(fuelled(10, withCoins(8_000_000_000n)), { fee: true });
    {
      const asks = await sells(50);
      say(/^Selling half of your It for about \$9\.\d\d\. Say confirm\.$/.test(asks.body.reply) && asks.body.action?.title === "Sell half of IT", "half of it, by name", asks.body);
      const { end } = await confirm();
      const got = holds(USDC) - $(10);
      say(end?.action.state === "done" && holds(COIN) === 4_000_000_000n && got > $(9.8) && got < $(10), "half is gone, and the dollars are there", { got, left: holds(COIN), end });
      say(end?.said.at(-1) === `Done. You got $${(Math.floor(Number(got) / 1e4) / 100).toFixed(2)}.`, "he says what came", { said: end?.said, got });
      say(holds(USDC, STRANGER) > 69_000n && actions()[0].usdMicro === got, "the fee is out of it, and the record is what arrived", { fee: holds(USDC, STRANGER), row: actions()[0].usdMicro });
      const all = await sells(100);
      say(/^Selling all of your It /.test(all.body.reply), "all of it", all.body.reply);
      await confirm("confirm");
      say(holds(COIN) === 0n, "nothing of it is left", holds(COIN));
      say(/^I don't hold any of that\.$/.test((await sells(100)).body.reply), "and then there is none to sell");
    }
  },

  "how much of it": async () => {
    await start(fuelled(10, withCoins(8_000_000_000n))); // $20 of it
    const five = await sells(null, 5);
    say(/^Selling about \$4\.9\d of It\. Say confirm\.$/.test(five.body.reply) && /^Sell \$4\.9\d of IT$/.test(five.body.action?.title ?? ""), "for about so many dollars", five.body);
    await confirm();
    say(holds(COIN) === 6_000_000_000n && actions()[0].plan.all === false, "is that part of it, and no more", holds(COIN));
    say((await sells(10)).body.reply === "The smallest sale is $2, unless it's all of it.", "less than the smallest trade");
    say(/^Selling all of your It /.test((await sells(98)).body.reply), "a crumb that could never be sold goes along");
    say(/^Selling all of your It /.test((await sells(null, 500)).body.reply), "more than there is, is all there is");
    await start(fuelled(10, withCoins(400_000_000n))); // $1
    say(/^Selling all of your It for about \$0\.99\. Say confirm\.$/.test((await sells(100)).body.reply), "all of it can be as little as it is");
    await start(fuelled(100));
    await buys(20);
    await confirm();
    chain.world.set(...[accountOf(COIN).toBase58(), held(COIN, 2_000_000n)] as const);
    const none = await sells(100);
    say(none.body.reply === "That's worth less than a cent.", "but not nothing", none.body);
    const ice = held(STOCK, 50_000_000n);
    ice.data[108] = 2;
    await start(fuelled(10, [accountOf(STOCK), ice]));
    say((await sells(100, null, STOCK)).body.reply === "Whoever issued NVIDIA has frozen it, so it can't be moved.", "one that was frozen there");
    for (const [what, gone] of [["a feed that has lost it", () => void (market.coin = null)], ["a feed that is silent", () => void (app.feed = false)]] as const) {
      await start(fuelled(100));
      await buys(20);
      await confirm();
      gone();
      restart();
      const half = await sells(50);
      say(/^Selling half of your It for about \$9\.\d\d\. Say confirm\.$/.test(half.body.reply) && BigInt(actions().at(-1)!.plan.units) * 2n === holds(COIN), `half is half with ${what}`, half.body);
      say(/^I can't tell what It is worth right now\. Say how much of it, like half\.$/.test((await sells(null, 5)).body.reply), "and an amount can't be told");
    }
    {
      await start(fuelled(10, withCoins(8_000_000_000n)));
      await sells(50);
      jupiter.impact = "0.1";
      market.coin = 0.0025 * 1.1;
      const again = await talk("confirm");
      say(/^The price moved\. Selling half of your It /.test(again.body.reply), "read back again, half is still half", again.body.reply);
      jupiter.impact = "0.2";
      market.coin = 0.0025 * 1.2;
      // The wallet can be read when it is priced, and not when the part is looked up.
      let reads = 0;
      const wire = chain.asks;
      chain.asks = new Proxy(wire, { get: (of, k) => (k === "push" ? (m: string) => (m === "getTokenAccountsByOwner" && ++reads > 0 && (chain.down = m), of.push(m)) : Reflect.get(of, k)) });
      const blind = await talk("confirm");
      chain.asks = wire;
      chain.down = null;
      say(/^I can't check what I hold right now/.test(blind.body.reply) && blind.body.action?.state === "cancelled" && holds(COIN) === 8_000_000_000n, "and where nobody can tell, it is never all of it", blind.body);
    }
    await start(given(10, [OWNER, walletAccount(1_000_000_000n)]));
    const sol = await sells(100, null, WSOL);
    say(/^Selling all of your Solana for about \$59\.\d\d\./.test(sol.body.reply), "the network's own coin", sol.body);
    const { end } = await confirm();
    say(end?.action.state === "done" && lamports(OWNER) > 5_000_000n && lamports(OWNER) <= 10_000_000n && holds(USDC) > $(68), "without what it takes to trade on", { end, sol: lamports(OWNER) });
  },

  "a little of the network's own coin": async () => {
    await start(given(100, [OWNER, walletAccount(5_000_000n)]));
    say((await card()).wallet?.held.length === 0, "what it pays the network with is no holding");
    await buys(2, WSOL);
    await confirm();
    const [is] = (await card()).wallet!.held;
    say(lamports(OWNER) < 50_000_000n && is?.symbol === "SOL" && (is.usd ?? 0) > 2, "what was bought of it is one, however little", { is, has: lamports(OWNER) });
    say(/^Selling all of your Solana for about \$1\.\d\d\. Say confirm\.$/.test((await sells(100, null, WSOL)).body.reply), "and can be sold");
    await confirm();
    say((await card()).wallet?.held.length === 0 && lamports(OWNER) > 5_000_000n, "after which it is none any more", lamports(OWNER));
    chain.world = new Map([...chain.world, [OWNER.toBase58(), walletAccount(20_000_000n)]]);
    say((await card()).wallet?.held.length === 0, "nor when there is more of it again to pay the network with");
  },

  "what somebody else put in there": async () => {
    const stray = Keypair.generate().publicKey;
    await start(fuelled(100, [accountOf(UNSEEN), held(UNSEEN, 10n ** 12n)], [stray, held(COIN, 8_000_000_000n)]));
    const c = await card();
    say(c.wallet?.held.length === 0 && c.wallet.usd === 102.4, "a coin without a market is not there, and nor is one in an odd place", c.wallet);
    say((await buys(50)).body.action !== null, "and none of it is held against an order");
    await start(fuelled(100, withCoins(8_000_000_000n)));
    const [is] = (await card()).wallet!.held;
    say(is?.symbol === "IT" && is.usd === 20 && is.gainUsd === null, "one that has a market is, without a gain that nobody knows", is);
    await start(fuelled(100));
    await buys(20);
    await confirm();
    app.feed = false;
    restart();
    const dark = (await card()).wallet;
    say(dark?.usd === null && dark.lostTodayUsd === null && dark.held[0]?.usd === null && dark.cashUsd === 80, "what nobody can put a price on is never nothing", dark);
    const on = await buys(20);
    say(on.body.action === null && /^I can't .* right now\. Nothing was done\./.test(on.body.reply), "and nothing is bought on top of it", on.body);
  },

  "what it can come to": async () => {
    for (const fee of [undefined, true] as const) {
      await start(fuelled(100, withCoins(8_000_000_000n)), { fee });
      jupiter.slippage = 1_200;
      const asks = await buys(20);
      const [, least] = /^Buying \$20 of It\. You get about 7,9\d\d, and at least (6,\d{3})\. Say confirm\.$/.exec(asks.body.reply) ?? [];
      const told = BigInt((least ?? "0").replace(",", "")) * 1_000_000n;
      say(told > 0n && asks.body.action?.lines[1].name === "At least" && asks.body.action.lines[1].value === `${least} IT`, "where it can bring noticeably less than that, the least is said too", asks.body);
      jupiter.impact = "0.025"; // and it is worse by the yes
      const yes = (await talk("confirm")).body;
      const floor = floorOf(yes.job);
      say(yes.reply === "Buying it now." && floor >= told && floor < told + 400_000_000n, "a little worse by the yes, it goes through for that much or not at all", { told, floor });
      await device(yes as ActionAnswer);

      await start(fuelled(10, withCoins(8_000_000_000n)), { fee });
      jupiter.slippage = 1_200;
      const sale = await sells(100);
      const [, min] = /^Selling all of your It for about \$19\.\d\d, and at least \$(1[67]\.\d\d)\. Say confirm\.$/.exec(sale.body.reply) ?? [];
      const whole = 20 * 0.9988; // what the market gives for it
      const left = (whole * 0.88 - (fee ? whole * 0.007 : 0)) * 0.97;
      say(Math.abs(Number(min) - left) < 0.02 && sale.body.action?.lines[2].value === `$${min}`, "the same of a sale", { said: sale.body, left });
      jupiter.impact = "0.025";
      const sold = (await talk("confirm")).body;
      const comes = floorOf(sold.job) - (fee ? $(20 * 0.975 * 0.007) : 0n);
      say(comes >= $(Number(min)), "and of what is left of it for them", { min, comes });
    }
    for (const side of ["buy", "sell"] as const) {
      await start(fuelled(100, withCoins(8_000_000_000n)));
      await (side === "buy" ? buys(20) : sells(100));
      const { least, units, usdMicro } = actions().at(-1)!.plan as Record<string, string>;
      jupiter.slippage = 1_200; // as much as it may fall, by the yes
      const floor = floorOf((await talk("confirm")).body.job);
      say(floor >= BigInt(least) && BigInt(least) * 100n > BigInt(side === "buy" ? units : usdMicro) * 96n, `a ${side} that could fall further by the yes may not`, { floor, least });
    }
    await start(fuelled(100));
    jupiter.slippage = 200;
    say(!/at least/.test((await buys(20)).body.reply), "a little less is what 'about' says");
    const book = load("@/lib/max/agent/words") as typeof import("./words");
    const bad = [1e-9, 0.0021799, 0.9999, 1, 12.349, 999.99, 1_000.9, 123_456.7, 1e6, 2_139_999, 9.999e8, 1.2345e12].filter((n) => {
      const cut = book.cutDown(n);
      return !(cut <= n && cut > n * 0.99) || book.saidUnits(cut) !== book.saidUnits(cut * (1 + 1e-9));
    });
    say(bad.length === 0 && book.saidUnits(book.cutDown(2_139_999)) === "2.13 million" && book.cutDown(0) === 0, "and a least is never rounded up", bad.map((n) => [n, book.cutDown(n)]));
  },

  "well off the market's price": async () => {
    for (const [coin, buying, selling] of [
      [0.0025 / 1.12, " That's 12% over its market price.", ""],
      [0.0025 * 1.12, "", " That's 11% under its market price."],
      [0.0025 * 0.97, "", ""],
      [0.0025 * 1.03, "", ""],
    ] as const) {
      await start(fuelled(100, withCoins(8_000_000_000n)));
      market.coin = coin;
      const [bought, sold] = [await buys(20), await sells(100)];
      say(
        bought.body.reply === `Buying $20 of It. You get about 7,990.${buying} Say confirm.` && sold.body.reply === `Selling all of your It for about $19.97.${selling} Say confirm.`,
        `a market at ${coin.toPrecision(3)}: ${buying || selling || "nothing to say"}`,
        [bought.body.reply, sold.body.reply]
      );
      say(bought.body.action?.lines.find((l) => l.name === "Price")?.value === "$0.0025", "its card has what is paid", bought.body.action);
    }
  },

  "another one that is called the same": async () => {
    const big = onBoard({ chain: "ethereum", tokenAddress: `0x${"ab".repeat(20)}`, symbol: "$IT", name: "The Big It", marketCapUsd: 4.2e9 });
    const TOLD = " There's a bigger IT, worth $4.2 billion. This one is worth $2.5 million.";
    for (const [what, rows, told] of [
      ["a far bigger one", [onBoard(), big], TOLD],
      ["one of a name alone", [onBoard(), { ...big, symbol: "BIG", name: "it" }], " There's a bigger it, worth $4.2 billion. This one is worth $2.5 million."],
      ["one that is hardly bigger", [onBoard(), { ...big, marketCapUsd: 7e6 }], ""],
      ["the same coin on another network", [onBoard({ coingeckoId: "it" }), { ...big, coingeckoId: "it" }], ""],
      ["a big one of another name", [onBoard(), { ...big, symbol: "ITS", name: "Its" }], ""],
      ["boards that can't be read", null, ""],
    ] as [string, Row[] | null, string][]) {
      await start(fuelled(100));
      app.board = rows ?? [];
      if (!rows) Object.defineProperty(app, "board", { configurable: true, enumerable: true, writable: true, value: { length: 0, filter: () => { throw new Error("no connection"); } } });
      const got = await buys(20);
      say(got.body.reply === `Buying $20 of It. You get about 7,990.${told} Say confirm.`, `${what}: ${told || "nothing to say"}`, got.body.reply);
    }
    const { namesake } = load("@/lib/max/agent/markets") as typeof import("./markets");
    const like = { address: COIN.toBase58(), name: "x", capUsd: 1e6 };
    say((await namesake({ ...like, symbol: "nvda" })) === "stock" && (await namesake({ ...like, symbol: "x", name: "Tesla" })) === "stock", "the share of a company");
    say((await namesake({ address: WSOL.toBase58(), symbol: "SOL", name: "Solana", capUsd: 1 })) === null, "and SOL is the one that is meant");
  },

  "two orders in one breath": async () => {
    await start(fuelled(100));
    await buys(30);
    await confirm();
    // The next question reaches a node that has not seen it yet.
    const now = chain.world;
    chain.world = chain.landed![0].before;
    const more = await buys(30);
    say(/^That's over your \$50 a position\. I already have \$29\.9\d in It\.$/.test(more.body.reply), "what was bought a moment ago counts, whatever a node says", more.body.reply);
    say((await ask("propose_withdraw", { usd: 90, everything: false })).body.reply === "There's $70 free. The rest is in what I hold.", "and so does what it cost");
    chain.world = now;
    say((await ask("propose_withdraw", { usd: 90, everything: false })).body.reply === "There's $70 free. The rest is in what I hold." && /\$29\.9\d in It/.test((await buys(30)).body.reply), "once, and not twice");
    await sells(100);
    const sold = chain.world;
    await confirm();
    chain.world = sold;
    say(/^I don't hold any of that\.$/.test((await sells(100)).body.reply), "the same of what was sold");
  },

  "one company, two issuers": async () => {
    const { whyNot } = load("@/lib/max/agent/purse") as typeof import("./purse");
    const holds = (o: object) => ({ cash: $(100), aside: 0n, orders: [], sol: 0n, solUsd: 60, usd: 140, todayUsd: 0, coins: [{ address: "one", kind: "stocks", symbol: "NVDA", usd: 40, ...o }] }) as never;
    const w = { ...RULES, pausedAt: null } as never;
    const why = (o: object, kind: "stocks" | "tokens" = "stocks") => whyNot(w, holds(o), { address: "two", kind, name: "NVIDIA", symbol: "NVDA" }, 20);
    say(why({}) === "That's over your $50 a position. I already have $40 in NVIDIA.", "its shares are one position", why({}));
    say(why({ symbol: "TSLA" }) === null && why({ kind: "tokens" }) === null && why({}, "tokens") === null, "nothing else is");
    say(/^I can't check/.test(why({ usd: null }) ?? ""), "and one nobody can put a price on is not nothing");
  },

  "a price nobody else has": async () => {
    await start(fuelled(100, withCoins(8_000_000_000n)));
    jupiter.impact = "0.3";
    const bad = await buys(20);
    say(bad.body.action === null && chain.landed!.length === 0 && /\bIt\b/.test(bad.body.reply), `is not read back at all: "${bad.body.reply}"`, bad.body);
    const sale = await sells(100);
    say(sale.body.action === null, `nor is a sale: "${sale.body.reply}"`, sale.body);
    jupiter.impact = "0.0012";
    await buys(20);
    jupiter.impact = "0.3";
    const { yes } = await confirm();
    say(yes.action?.state === "cancelled" && yes.job === null && chain.landed!.length === 0, "and one that turned into it while it waited is called off", yes);

    // Jupiter says that its price is fair, and the market knows better.
    jupiter.impact = "0.0012";
    const fair = market.coin!;
    market.coin = fair / 4;
    const dear = await buys(20);
    say(dear.body.action === null && dear.body.reply.length > 20, `four times what it costs: "${dear.body.reply}"`, dear.body);
    market.coin = fair * 4;
    const cheap = await sells(100);
    say(cheap.body.action === null && cheap.body.reply.length > 20, `a quarter of what it is worth: "${cheap.body.reply}"`, cheap.body);
    market.coin = fair;
    Object.assign(market, { token: null, book: null, company: null });
    const alone = await buys(20, STOCK);
    say(alone.body.action === null, `a stock whose price nobody else gives: "${alone.body.reply}"`, alone.body);
    say((await buys(20)).body.action?.state === "waiting", "and a fair one is read back");
  },

  "limits, by voice": async () => {
    await start(fuelled(100));
    const set = (o: object) => ask("propose_limits", { position_usd: null, day_loss_usd: null, allow: [], forbid: [], ...o });
    const more = await set({ position_usd: 200, day_loss_usd: 40 });
    say(more.body.reply === "The most I put in one position will be $200. The most I can lose in a day will be $40. Say confirm." && more.body.action?.title === "Change my limits", "are read back", more.body);
    say((await card()).rules?.positionUsd === 50, "and change nothing before the yes");
    const { yes } = await confirm();
    say(yes.reply === "Done. I'll keep to it." && yes.action?.state === "done" && text((await card()).rules) === text({ positionUsd: 200, dayLossUsd: 40, can: ["tokens", "stocks"] }), "then they hold", (await card()).rules);
    say((await buys(90)).body.action !== null, "for the next order too");
    await talk("cancel");
    for (const [what, o, reply] of [
      ["as they are", { position_usd: 200, allow: ["stocks"] }, "That's how it is already."],
      ["half a dollar", { position_usd: 49.5 }, "I can't set it to that. It has to be whole dollars, a hundred thousand at most."],
      ["far too much", { day_loss_usd: 500_000 }, "I can't set it to that. It has to be whole dollars, a hundred thousand at most."],
      ["something he can't trade", { allow: ["perps"] }, "I can't trade perps yet."],
      ["nothing at all", { forbid: ["tokens", "stocks"] }, "Then there's nothing left I can trade. Say pause, if I should stop."],
    ] as [string, object, string][]) {
      const got = await set(o);
      say(got.body.reply === reply && got.body.action === null, `${what}: "${got.body.reply}"`, got.body);
    }
    say((await set({ forbid: ["tokens"] })).body.reply === "I'll trade stocks, and nothing else. Say confirm.", "what he may trade");
    await confirm();
    say(/^I'm not allowed to trade tokens\./.test((await buys(20)).body.reply), "holds as well");
  },

  "a limit that was not spoken of": async () => {
    await start(fuelled(100));
    await limits({ day_loss_usd: 40 });
    await onCard({ positionUsd: 20 });
    await confirm();
    say(text((await card()).rules) === text({ positionUsd: 20, dayLossUsd: 40, can: ["tokens", "stocks"] }), "stays as it was set meanwhile", (await card()).rules);
    await start(fuelled(100), { rules: null });
    await limits({ day_loss_usd: 40 });
    await confirm();
    say(text((await card()).rules) === text({ positionUsd: 100, dayLossUsd: 40, can: ["tokens", "stocks"] }), "and where there were none, the others are what they begin with", (await card()).rules);
  },

  "stop, and start again": async () => {
    await start(fuelled(100, withCoins(4_000_000_000n)));
    say((await ask("propose_pause", { paused: true })).body.reply === "I'll stop buying until you start me again. Say confirm.", "read back");
    say((await confirm()).yes.reply === "Done. I'm paused." && (await card()).paused, "and done");
    say(/^I'm paused\./.test((await buys(20)).body.reply) && (await sells(100)).body.action !== null, "he buys nothing, and can still sell");
    say((await ask("propose_pause", { paused: true })).body.reply === "I'm paused already.", "twice is once");
    say((await ask("propose_pause", { paused: false })).body.reply === "I'll start trading again. Say confirm." && (await confirm()).yes.reply === "Done. I'm trading again." && !(await card()).paused, "and on again");
    say((await ask("propose_pause", { paused: false })).body.reply === "I'm not paused." && (await buys(20)).body.action !== null, "he buys again");
  },

  "the rules": async () => {
    const turnedDown = async (what: string, got: Promise<Got<TurnAnswer>>, like: RegExp) => {
      const { body } = await got;
      say(like.test(body.reply) && body.action === null && !actions().some((a) => a.state === "waiting"), what, body);
    };
    await start(fuelled(100));
    await turnedDown("more than a position may be", buys(51), /^That's over your \$50 a position\.$/);
    await turnedDown("less than the smallest trade", buys(1), /^The smallest buy is \$2\.$/);
    await start(fuelled(10));
    await turnedDown("more than there is", buys(20), /^There's only \$10 free to buy with\.$/);
    await start(fuelled(100, withCoins(14_000_000_000n)));
    await turnedDown("more on top of what it has", buys(20), /^That's over your \$50 a position\. I already have \$35 in It\.$/);
    await start(fuelled(100), { rules: { ...RULES, can: ["stocks"] } });
    await turnedDown("a kind that is not allowed", buys(20), /^I'm not allowed to trade tokens\./);
    await start(fuelled(100), { rules: null });
    await turnedDown("before they were ever set", buys(20), /set it up/);
    await start(fuelled(100));
    launches.known = [COIN.toBase58()];
    await turnedDown("a coin that was launched on Sigma", buys(20), /launched on Sigma/);
    await start(fuelled(100));
    await turnedDown("something that is no coin", ask("propose_buy", { address: Keypair.generate().publicKey.toBase58(), usd: 20 }), /^I can't trade that one\.$/);
    await start(fuelled(100));
    market.coin = null;
    await turnedDown("a coin without a market", buys(20), /no market worth trading on|can't do that right now/);
    await start(fuelled(100));
    chain.down = "getTokenAccountsByOwner";
    await turnedDown("a wallet that can't be read", buys(20), /^I can't check what I hold right now\./);
    {
      await start(fuelled(100));
      await buys(20);
      await confirm();
      market.coin = 0.0025 / 4; // down three quarters
      jupiter.impact = "0";
      const c = await card();
      say((c.wallet?.lostTodayUsd ?? 0) > 14.9 && (c.wallet?.lostTodayUsd ?? 0) < 15.2, "what it holds at a loss counts as lost today", c.wallet);
      await call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { rules: { ...RULES, dayLossUsd: 15 } } });
      await turnedDown("after the most it may lose in a day", buys(10), /^I'm down \$1[45](\.\d\d)? today, and \$15 is the most I may lose in a day\./);
      const s = await sells(100);
      say(/^Selling all /.test(s.body.reply), "but it may still sell", s.body.reply);
    }
    {
      await start(fuelled(100));
      await buys(20);
      await call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { rules: { ...RULES, positionUsd: 10 } } });
      const { yes } = await confirm();
      say(/^That's over your \$10 a position\.$/.test(yes.reply) && yes.action?.state === "cancelled" && chain.landed!.length === 0, "rules that changed while it waited hold at the confirm", yes);
      await call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { rules: RULES } });
      await buys(20);
      await call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { paused: true } });
      const paused = await confirm();
      say(/^I'm paused\./.test(paused.yes.reply) && chain.landed!.length === 0, "so does a pause", paused.yes);
    }
  },

  "yes, no, and too late": async () => {
    await start(fuelled(100));
    {
      await buys(20);
      const no = await talk("no, cancel that");
      say(no.body.reply === "Okay, cancelled." && no.body.action?.state === "cancelled", "a no calls it off", no.body);
      say((await past()).length === 0, "and it is none of what he did", await past());
      const late = await talk("confirm");
      say(late.body.reply === "There's nothing waiting for you to confirm." && chain.landed!.length === 0, "and then there is nothing to confirm", late.body);
      await buys(20);
      const hm = await talk("okay");
      say(hm.body.reply === "Say confirm if you want it, or cancel." && hm.body.action?.state === "waiting", "an okay is no yes", hm.body);
      maker.says = ["It's a meme coin."];
      const other = await talk("what is that coin anyway");
      say(other.body.reply === "It's a meme coin." && actions().filter((a) => a.state === "waiting").length === 1, "a question leaves it waiting", other.body);
      const before = actions().find((a) => a.state === "waiting")!.id;
      const second = await buys(30);
      say(actions().filter((a) => a.state === "waiting").length === 1 && second.body.action?.id !== before && actions().find((a) => a.id === before)?.state === "cancelled", "asked for another one, only that waits");
      const { end } = await confirm();
      say(end?.action.title === "Buy $30 of IT" && holds(USDC) === $(70), "and confirm is about the last one", end?.action);
      say((await talk("yes")).body.reply === "Sure.", "a yes to something else goes to the model");
    }
    {
      await start(fuelled(100));
      await buys(20);
      await make.agentAction.updateMany({ where: {}, data: { until: new Date(Date.now() - 1) } });
      const ran = await talk("confirm");
      say(ran.body.reply === "That one ran out. Tell me again and I'll set it up." && ran.body.action?.state === "expired" && chain.landed!.length === 0, "a minute later it has run out", ran.body);
    }
    {
      await start(fuelled(100));
      await buys(20);
      jupiter.impact = "0.2"; // it gives a fifth less by now
      market.coin = 0.0025 * 1.25;
      const moved = await talk("confirm");
      say(/^The price moved\. Buying \$20 of It\..* Say confirm\.$/.test(moved.body.reply) && moved.body.action?.state === "waiting" && moved.body.job === null, "a price that got worse is read back again", moved.body);
      const { end } = await confirm();
      say(end?.action.state === "done" && holds(USDC) === $(80), "and a second confirm takes that one", end);
    }
  },

  "something else in between": async () => {
    await start(fuelled(100));
    const asks = await buys(10);
    maker.says = ["It's a meme coin."];
    await talk("what is that coin anyway");
    await make.agentAction.updateMany({ where: {}, data: { until: new Date(Date.now() + 9_000) } });
    const again = await talk("yes");
    say(again.body.reply === asks.body.reply && again.body.action?.state === "waiting" && again.body.job === null && chain.landed!.length === 0, "a yes then is not taken for a yes to the order: it is read back once more", again.body);
    say(Date.parse(again.body.action?.until ?? "") - Date.now() > 50_000, "with a whole minute again", again.body.action?.until);
    const { yes, end } = await confirm();
    say(yes.reply === "Buying it now." && end?.action.state === "done" && actions().length === 1, "and then it counts", yes);

    await buys(11);
    ear.says = heard("...");
    await talk("", { audio: true });
    say((await confirm()).yes.reply === "Buying it now.", "what nobody could make out is nothing in between");

    await buys(12);
    await talk("what is that coin anyway");
    const gone = actions().at(-1)!;
    await make.agentAction.updateMany({ where: { id: gone.id }, data: { until: new Date(Date.now() - 1) } });
    say((await talk("confirm")).body.action?.state === "expired", "one that ran out meanwhile has run out");
  },

  "said where it was read back": async () => {
    await start(fuelled(100));
    const asks = await buys(20);
    const other = await talk("confirm", { waiting: null });
    say(other.body.reply === asks.body.reply && other.body.action?.state === "waiting" && actions().length === 1, "on another phone nobody heard it: it is read back there first", other.body);
    say(actions()[0].state === "waiting" && chain.landed!.length === 0, "and nothing was bought", actions()[0].state);
    const older = await talk("yes", { waiting: "agentAction000000" });
    say(older.body.reply === asks.body.reply && actions()[0].state === "waiting", "the same where an older one still stands there", older.body);
    const { yes, end } = await confirm();
    say(yes.reply === "Buying it now." && end?.action.state === "done" && chain.landed!.length === 1, "and then it counts", yes);

    await buys(21);
    const off = await talk("cancel", { waiting: null });
    say(off.body.reply === "Okay, cancelled." && actions().at(-1)!.state === "cancelled", "a no counts from anywhere", off.body);
    say(!("said" in (actions().at(-1) && asks.body.action ? asks.body.action : {})), "the card has no more on it than it shows", asks.body.action);
  },

  "heard": async () => {
    await start(fuelled(100));
    {
      maker.says = [[["propose_buy", { address: COIN.toBase58(), usd: 20 }]]];
      ear.says = heard("Buy twenty dollars of it.");
      const asks = await talk("", { audio: true });
      say(asks.body.heard === "Buy twenty dollars of it." && asks.body.action?.state === "waiting", "what was held down is made out", asks.body);
      ear.says = heard("Confirm", 0.5);
      const hardly = await talk("", { audio: true });
      say(hardly.body.reply === "Say confirm if you want it, or cancel." && chain.landed!.length === 0, "a yes that was hardly heard is asked for again", hardly.body);
      ear.says = heard("Confirm.", 0.2);
      const noise = await talk("", { audio: true });
      say(noise.body.heard === null && /didn't catch/.test(noise.body.reply), "noise is no answer", noise.body);
      ear.says = { status: 401, body: {} };
      const deaf = await talk("", { audio: true });
      say(deaf.body.deaf === true && deaf.body.heard === null, "an ear that can't listen says so", deaf.body);
      ear.says = heard("No, no, cancel", 0.5);
      say((await talk("", { audio: true })).body.reply === "Okay, cancelled.", "a no needs no such certainty");
    }
  },

  "money back to their own balance": async () => {
    await start(fuelled(60));
    {
      const asks = await ask("propose_withdraw", { usd: 25, everything: false });
      say(asks.body.reply === "I'll send $25 back to your balance. Say confirm." && asks.body.action?.title === "Withdraw $25", "read back", asks.body);
      const { yes, end } = await confirm();
      say(yes.reply === "Sending it now." && end?.action.state === "done" && end.said.at(-1) === "Done. $25 is back in your balance.", "sent", end);
      say(holds(USDC) === $(35) && holds(USDC, MAIN) === $(25), "it is in their own wallet", { left: holds(USDC), theirs: holds(USDC, MAIN) });
      const b = balance();
      say(b.available === $(25) && b.pending === 0n && b.faults.length === 0, "and can be spent", b);
      say(lamports(MAIN) === 10_000_000n, "nothing else moved", lamports(MAIN));
    }
    {
      for (const [what, o, reply] of [
        ["more than is free", { usd: 90, everything: false }, "There's $35 free. The rest is in what I hold."],
        ["next to nothing", { usd: 0.2, everything: false }, "That's too little to send back."],
        ["nobody said how much", { usd: null, everything: false }, "How much should I send back?"],
      ] as [string, object, string][]) {
        const got = await ask("propose_withdraw", o);
        say(got.body.reply === reply && got.body.action === null, `${what}: "${got.body.reply}"`, got.body);
      }
      say((await ask("propose_withdraw", { usd: null, everything: true })).body.action?.title === "Withdraw $35", "all of it, by voice");
      await make.wallet.updateMany({ where: { userId: "somebody" }, data: { provider: "EXTERNAL" } });
      const elsewhere = await ask("propose_withdraw", { usd: 10, everything: false });
      say(elsewhere.body.reply === "Your own wallet is still being set up. Nothing was sent. Try again in a moment." && elsewhere.body.action === null, "never to a wallet that is not Sigma's own for them", elsewhere.body);
      // Put up before that, and said yes to after it.
      await make.wallet.updateMany({ where: { userId: "somebody" }, data: { provider: "PRIVY_EMBEDDED" } });
      await ask("propose_withdraw", { usd: 10, everything: false });
      await make.wallet.updateMany({ where: { userId: "somebody" }, data: { provider: "EXTERNAL" } });
      const { yes } = await confirm();
      say(yes.action?.state === "failed" && yes.job === null && holds(USDC) === $(35), "nor where it has become one since", yes);
    }
    await start(given(60));
    {
      const all = await call<ActionAnswer>("agents/[model]/slide", "POST", { params: { model: "claude" }, body: { all: true } });
      const end = await device(all.body);
      say(all.body.action.state === "working" && end.action.state === "done" && end.signed === 2, "all of it, by the slide, out of a wallet that never traded", { all: all.body, end });
      say(holds(USDC) === 0n && lamports(OWNER) === 0n, "nothing stays behind", { usdc: holds(USDC), sol: lamports(OWNER) });
      say(holds(USDC, MAIN) > $(59.7) && lamports(MAIN) > 10_000_000n && balance().available === holds(USDC, MAIN), "and what it cost is cents", { got: holds(USDC, MAIN), sol: lamports(MAIN), b: balance() });
    }
    await start(given(60, [accountOf(USDC, MAIN), null]));
    {
      const all = await call<ActionAnswer>("agents/[model]/slide", "POST", { params: { model: "claude" }, body: { usd: 20 } });
      const end = await device(all.body);
      say(end.action.state === "done" && holds(USDC, MAIN) === $(20) && balance().available === $(20), "a wallet of theirs without an account for dollars gets one", { all, end });
    }
    {
      await start(fuelled(60, withCoins(8_000_000_000n)));
      const all = await call<ActionAnswer>("agents/[model]/slide", "POST", { params: { model: "claude" }, body: { all: true } });
      const end = await device(all.body);
      say(end.action.state === "done" && holds(USDC) === 0n && holds(COIN) === 8_000_000_000n && lamports(OWNER) > 30_000_000n, "while it holds a coin, it keeps what it takes to sell it", { end, sol: lamports(OWNER) });
      const none = await call<ActionAnswer>("agents/[model]/slide", "POST", { params: { model: "claude" }, body: { all: true } });
      say(none.status === 409 && /^There are no dollars in here/.test(none.body.message ?? ""), "and then there are none", none);
    }
  },

  "the last of it": async () => {
    const ice = held(STOCK, 50_000_000n);
    ice.data[108] = 2;
    for (const [what, more] of [["nothing else there", []], ["a coin in there that nobody can move", [[accountOf(STOCK), ice]]]] as [string, [PublicKey, Account][]][]) {
      await start(fuelled(0, ...more));
      const asks = await ask("propose_withdraw", { usd: null, everything: true });
      say(asks.body.reply === "I'll send the last $2.40 back to you. Say confirm." && asks.body.action?.title === "Withdraw the last $2.40", `no dollars, and ${what}: what it paid the network with goes home`, asks.body);
      const { end } = await confirm();
      say(end?.action.state === "done" && end.said.at(-1) === "Done. The last of it is back in your wallet." && lamports(OWNER) === 0n && lamports(MAIN) === 49_992_000n, "all of it", { end, left: lamports(OWNER), theirs: lamports(MAIN) });
    }
    await start(given(0, [OWNER, walletAccount(5_000_000n)]));
    say((await ask("propose_withdraw", { usd: null, everything: true })).body.reply === "That's too little to send back.", "a few cents stay");
    await start(fuelled(0));
    say(/^There are no dollars in here/.test((await ask("propose_withdraw", { usd: 1, everything: false })).body.reply), "and an amount of dollars is no such thing");
    await start(fuelled(0, withCoins(8_000_000_000n)));
    say(/^There are no dollars in here/.test((await ask("propose_withdraw", { usd: null, everything: true })).body.reply), "while there is a coin to sell, it stays to sell it with");
  },

  "one who trades with a wallet of their own": async () => {
    await start(fuelled(60));
    const theirs = Keypair.generate().publicKey.toBase58();
    const { caip2For } = load("@/lib/wallets/chains") as typeof import("@/lib/wallets/chains");
    await make.wallet.updateMany({ where: { userId: "somebody" }, data: { isPrimary: false } });
    await make.wallet.create({ data: { userId: "somebody", caip2: caip2For("solana"), address: theirs, provider: "EXTERNAL", isPrimary: true } });
    await ask("propose_withdraw", { usd: 25, everything: false });
    const { end } = await confirm();
    say(end?.action.state === "done" && holds(USDC, MAIN) === $(25) && balance().available === $(25), "gets it back into the one Sigma made, which the balance is kept in", { end, theirs: holds(USDC, MAIN) });
    // And of two that Sigma made, into the one they use; where that is neither, into the first.
    const other = { userId: "somebody", caip2: caip2For("solana"), address: Keypair.generate().publicKey.toBase58(), provider: "PRIVY_EMBEDDED", isPrimary: false };
    for (const [what, first] of [["the older", false], ["the younger", true]] as const) {
      await start(fuelled(60));
      await make.wallet.create({ data: { ...other, createdAt: new Date(Date.now() + (first ? -86_400_000 : 86_400_000)) } });
      await ask("propose_withdraw", { usd: 25, everything: false });
      const is = (await confirm()).end;
      say(is?.action.state === "done" && holds(USDC, MAIN) === $(25), `${what} of two`, { is, theirs: holds(USDC, MAIN) });
    }
    await start(fuelled(60));
    await make.wallet.updateMany({ where: { userId: "somebody" }, data: { isPrimary: false } });
    await make.wallet.create({ data: { ...other, createdAt: new Date(Date.now() + 86_400_000) } });
    await ask("propose_withdraw", { usd: 25, everything: false });
    say((await confirm()).end?.action.state === "done" && holds(USDC, MAIN) === $(25), "and the first where neither is the one they use", holds(USDC, MAIN));
  },
});
