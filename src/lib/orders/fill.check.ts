// Self-check for what a fill hands the engine and how a reported trade is
// named (fill.ts).
// Run:
//   npx tsx src/lib/orders/fill.check.ts
// Pure: fetches nothing, stores nothing.
import { isDeepStrictEqual } from "node:util";
import { FOUND_TRADE_ALL_OF_IT, ORDER_SLIPPAGE_BPS } from "./constants";
import { intentFillRef, makeFillRef, parseFillRef, paysUsd, planFill, tokensOf, tokensToSell } from "./fill";
import { ORDER_KINDS, ORDER_SIDE, type FillPlan, type OrderKind, type OrderRecord } from "./types";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

const show = (v: unknown) => JSON.stringify(v);
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);

type Planned = Pick<OrderRecord, "kind" | "chain" | "levelUsd" | "sizeUsd" | "payMostRaw" | "sizePct" | "sizeTokens" | "fillTokens" | "slippageBps">;
const order = (kind: OrderKind, over: Partial<Planned> = {}): Planned => ({
  kind,
  chain: "solana",
  levelUsd: 100,
  payMostRaw: null,
  sizeUsd: null,
  sizePct: null,
  sizeTokens: null,
  fillTokens: null,
  slippageBps: ORDER_SLIPPAGE_BPS,
  ...over,
});

// ─────────────────────────── The trade to prepare ───────────────────────────
{
  const buy = planFill(order("limit-buy", { levelUsd: 90, sizeUsd: 25 }), 89.5);
  check(
    "a limit buy spends its dollars",
    eq(buy, { side: "buy", sizing: { usd: 25 }, slippagePct: ORDER_SLIPPAGE_BPS / 100, levelUsd: 90, priceUsd: 89.5 } satisfies FillPlan),
    show(buy)
  );
  const sellUsd = planFill(order("limit-sell", { levelUsd: 110, sizeUsd: 250 }), 111);
  check("a limit sell in dollars sells that many dollars' worth", eq(sellUsd, { side: "sell", sizing: { usd: 250 }, slippagePct: ORDER_SLIPPAGE_BPS / 100, levelUsd: 110, priceUsd: 111 }), show(sellUsd));
  const sellPct = planFill(order("limit-sell", { levelUsd: 110, sizePct: 25 }), 111);
  check("a limit sell by share sells that share of what is held", eq(sellPct, { side: "sell", sizing: { pct: 25 }, slippagePct: ORDER_SLIPPAGE_BPS / 100, levelUsd: 110, priceUsd: 111 }), show(sellPct));
  for (const kind of ["take-profit", "stop-loss"] as const) {
    const all = planFill(order(kind, { sizePct: 100 }), 100);
    check(`a ${kind} sells all of what is held`, eq(all, { side: "sell", sizing: { pct: 100 }, slippagePct: ORDER_SLIPPAGE_BPS / 100, levelUsd: 100, priceUsd: 100 }), show(all));
    check(`a ${kind} on half sells half`, eq(planFill(order(kind, { sizePct: 50 }), 100).sizing, { pct: 50 }));
    check(`a ${kind} on the smallest share sells that`, eq(planFill(order(kind, { sizePct: 1 }), 100).sizing, { pct: 1 }));
    // A sell that somehow carries no size sells all of it: the one reading
    // that can never leave a position the owner meant to close.
    check(`a ${kind} with no size at all is all of it`, eq(planFill(order(kind), 100).sizing, { pct: 100 }));
  }
  check("a limit sell with no size at all is all of it too", eq(planFill(order("limit-sell"), 100).sizing, { pct: 100 }));

  // The exits a limit buy carried sell what THAT buy brought in: so many
  // tokens, whatever they are worth. (Handed over as dollars, the page's price
  // and the server's made of a thousand tokens some other number of them.)
  for (const kind of ["take-profit", "stop-loss"] as const) {
    for (const priceUsd of [79, 0.0000001, 5_000]) {
      const own = planFill(order(kind, { levelUsd: 80, sizeTokens: 0.25 }), priceUsd);
      check(`a buy's own ${kind} sells its tokens, that many at any price`, eq(own, { side: "sell", sizing: { tokens: 0.25 }, slippagePct: ORDER_SLIPPAGE_BPS / 100, levelUsd: 80, priceUsd }), show(own));
    }
    check(`...a ${kind} that somehow carries both sizes too`, eq(planFill(order(kind, { sizeTokens: 0.25, sizePct: 100 }), 79).sizing, { tokens: 0.25 }));
  }
  check("only such an order is sized in tokens", ![buy, sellUsd, sellPct].some((plan) => "tokens" in plan.sizing));

  // How many of them, by what is held as the engine trades: never more than
  // there is, and everything where the rest would be a crumb.
  check("a sell of so many tokens: that many, where more is held", tokensToSell(100, 1_000) === 100 && tokensToSell(100, 101) === 100 && tokensToSell(1e-9, 1) === 1e-9);
  check("...all there is, where no more than those are held", tokensToSell(100, 100) === 100 && tokensToSell(100, 80) === 80 && tokensToSell(100, 1e-12) === 1e-12);
  check("...and all of it, where the rest would be a crumb", tokensToSell(100, 100.4) === 100.4 && tokensToSell(100, 100 / FOUND_TRADE_ALL_OF_IT) === 100 / FOUND_TRADE_ALL_OF_IT);
  for (const [what, tokens, held] of [["nothing is held", 100, 0], ["less than nothing is", 100, -5], ["what is held is no number", 100, NaN], ["the order is for no tokens", 0, 100], ["the order's own size is no number", NaN, 100]] as const) {
    check(`...and nothing, where ${what}`, tokensToSell(tokens, held) === 0, String(tokensToSell(tokens, held)));
  }

  // A buy has no position to take a share of. One with no dollars must never
  // be turned into a trade of some other size.
  let threw = "";
  try {
    planFill(order("limit-buy", { sizeUsd: null, sizePct: 50 }), 100);
  } catch (e) {
    threw = (e as Error).message;
  }
  check("a buy with no dollar size is refused outright, never sized some other way", threw !== "", "it planned a trade");
  check("a buy takes its dollars even where a share was set beside them", eq(planFill(order("limit-buy", { sizeUsd: 25, sizePct: 50 }), 100).sizing, { usd: 25 }));

  for (const kind of ORDER_KINDS) {
    const plan = planFill(order(kind, { sizeUsd: kind === "limit-buy" ? 10 : null, sizePct: kind === "limit-buy" ? null : 100 }), 100);
    check(`${kind}: only a limit buy buys`, plan.side === ORDER_SIDE[kind] && (plan.side === "buy") === (kind === "limit-buy"));
    check(`${kind}: the plan is its five fields and nothing else`, eq(Object.keys(plan).sort(), ["levelUsd", "priceUsd", "side", "sizing", "slippagePct"]), Object.keys(plan).join());
    check(`${kind}: sized one way, never both`, Object.keys(plan.sizing).length === 1);
  }

  // Where another plan of its owner's is to sell some of what is in the wallet,
  // the server counted out what is this order's: that is what its slide sells,
  // whatever the order's own size.
  for (const [what, sized] of [
    ["a share", { sizePct: 100 }],
    ["part of a share", { sizePct: 25 }],
    ["dollars", { sizeUsd: 40 }],
  ] as const) {
    const plan = planFill(order("limit-sell", { ...sized, fillTokens: 7.5 }), 111);
    check(`a sell of ${what} whose tokens were counted out sells those`, eq(plan.sizing, { tokens: 7.5 }), show(plan));
  }
  check("a buy's own exit has its count by itself", tokensOf(order("stop-loss", { sizeTokens: 12.5 })) === 12.5 && tokensOf(order("stop-loss", { sizePct: 100 })) === null && tokensOf(order("stop-loss", { sizePct: 100, fillTokens: 3 })) === 3);
  check("a buy still spends its dollars", eq(planFill(order("limit-buy", { sizeUsd: 25, fillTokens: 7.5 }), 100).sizing, { usd: 25 }));

  // Its dollars, and never more of the coin than was set aside for them: $25 of SOL
  // at $200 is an eighth of one.
  const eighth = 125_000_000n;
  const paying = (coinUsd: number | undefined, over: Partial<Planned> = {}) => {
    const { sizing } = planFill(order("limit-buy", { sizeUsd: 25, payMostRaw: eighth, ...over }), 100, coinUsd);
    return "usd" in sizing ? sizing.usd : null;
  };
  check("a coin that has risen: a buy pays its dollars", paying(240) === 25 && paying(200) === 25);
  check("... one that has fallen: what was set aside for them, at what that is worth now", paying(160) === 20 && paying(100) === 12.5);
  check("... nobody can say what it is worth: its dollars", paying(undefined) === 25);
  check("... and nothing was set aside for it: its dollars", paying(160, { payMostRaw: null }) === 25);
  check("each chain's coin has its own units", paying(1_600, { chain: "robinhood", payMostRaw: 12_500_000_000_000_000n }) === 20);
  check("what it pays is said on its own too", paysUsd({ chain: "solana", sizeUsd: 25, payMostRaw: eighth }, 160) === 20 && paysUsd({ chain: "solana", sizeUsd: null, payMostRaw: null }, 160) === 0);
  check("a sell is sized as ever, whatever its coin does", eq(planFill(order("limit-sell", { sizeUsd: 40 }), 111, 160).sizing, { usd: 40 }));

  // The slippage it was kept with, as the percent the engines take.
  for (const [bps, pct] of [
    [10, 0.1],
    [50, 0.5],
    [250, 2.5],
    [ORDER_SLIPPAGE_BPS, ORDER_SLIPPAGE_BPS / 100],
  ]) {
    check(`${bps} hundredths of a percent is ${pct}%`, planFill(order("limit-buy", { sizeUsd: 10, slippageBps: bps }), 100).slippagePct === pct);
  }
  check("Sigma's own is a figure the engines take: over nothing, and under all of it", Number.isInteger(ORDER_SLIPPAGE_BPS) && ORDER_SLIPPAGE_BPS > 0 && ORDER_SLIPPAGE_BPS < 10_000);

  // The price in the plan is the one the server read when the slide was
  // accepted, and the level is the order's: neither is worked out here.
  const tiny = planFill(order("limit-buy", { levelUsd: 0.00000031, sizeUsd: 10 }), 0.0000003);
  check("a sub-cent level and price pass through untouched", tiny.levelUsd === 0.00000031 && tiny.priceUsd === 0.0000003);

  const given = Object.freeze(order("limit-sell", { sizePct: 25 }));
  planFill(given, 100);
  check("the order is read, never changed", eq(given, order("limit-sell", { sizePct: 25 })));
}

// ─────────────────────────── Naming the trade a browser reports ───────────────────────────
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** A signature-shaped string of this length, every base58 letter in turn. */
const sigOf = (length: number, from = 0) => Array.from({ length }, (_, i) => BASE58[(from + i * 7) % BASE58.length]).join("");
const SIG = sigOf(88);
const HASH = `0x${"0123456789abcdef".repeat(4)}`;
const HASH_CAPS = `0x${"0123456789ABCDEF".repeat(4)}`;
const EVM_CHAINS = ["robinhood", "base", "ethereum", "bnb"];

{
  // Solana: a signature, kept exactly as it is (its letters' case is part of it).
  check("a Solana signature is kept as sig:…", makeFillRef("solana", SIG) === `sig:${SIG}`);
  check("... with the spaces around it taken off", makeFillRef("solana", `  ${SIG}\n`) === `sig:${SIG}`);
  check("... and its capitals left alone", makeFillRef("solana", SIG) !== `sig:${SIG.toLowerCase()}` && makeFillRef("solana", SIG)?.slice(4) === SIG);
  check("the shortest signature read is 64 letters", makeFillRef("solana", sigOf(64)) === `sig:${sigOf(64)}` && makeFillRef("solana", sigOf(63)) === null);
  check("the longest is 88", makeFillRef("solana", sigOf(88, 3)) === `sig:${sigOf(88, 3)}` && makeFillRef("solana", sigOf(89)) === null);
  for (const [what, bad] of [
    ["a zero", `0${sigOf(87)}`],
    ["a capital O", `O${sigOf(87)}`],
    ["a capital I", `I${sigOf(87)}`],
    ["a small l", `l${sigOf(87)}`],
    ["a space inside", `${sigOf(40)} ${sigOf(47)}`],
    ["a dash", `${sigOf(40)}-${sigOf(47)}`],
    ["a line break inside", `${sigOf(40)}\n${sigOf(47)}`],
  ] as [string, string][]) {
    check(`a signature with ${what} is not one`, makeFillRef("solana", bad) === null, String(makeFillRef("solana", bad)));
  }

  // An EVM chain: a hash, kept in small letters so one trade has one name.
  for (const chain of EVM_CHAINS) {
    check(`a hash on ${chain} is kept as tx:…`, makeFillRef(chain, HASH) === `tx:${HASH}`);
    check(`a hash in capitals on ${chain} is the same trade, kept the same way`, makeFillRef(chain, HASH_CAPS) === `tx:${HASH}` && makeFillRef(chain, HASH_CAPS) === makeFillRef(chain, HASH));
    check(`... with the spaces around it taken off (${chain})`, makeFillRef(chain, ` ${HASH}\t`) === `tx:${HASH}`);
    // The chain decides what a trade's name looks like: the other chain's is refused.
    check(`a Solana signature reported on ${chain} is refused`, makeFillRef(chain, SIG) === null);
  }
  check("an EVM hash reported on Solana is refused", makeFillRef("solana", HASH) === null && makeFillRef("solana", HASH_CAPS) === null);
  check("a hash with 0X in capitals is not read as one", makeFillRef("robinhood", `0X${HASH.slice(2)}`) === null);
  for (const [what, bad] of [
    ["no 0x", HASH.slice(2)],
    ["one digit short", HASH.slice(0, -1)],
    ["one digit over", `${HASH}0`],
    ["a letter past f", `${HASH.slice(0, -1)}g`],
    ["a space inside", `${HASH.slice(0, 30)} ${HASH.slice(31)}`],
    ["an address's length", `0x${"ab".repeat(20)}`],
  ] as [string, string][]) {
    check(`a hash with ${what} is not one`, makeFillRef("robinhood", bad) === null, String(makeFillRef("robinhood", bad)));
  }

  // Junk, on either kind of chain.
  for (const chain of ["solana", "robinhood"]) {
    for (const [what, junk] of [
      ["nothing", ""],
      ["spaces", "   "],
      ["a word", "pending"],
      ["a link to an explorer", `https://solscan.io/tx/${SIG}`],
      ["a name already made (sig:)", `sig:${SIG}`],
      ["a name already made (tx:)", `tx:${HASH}`],
      ["a stock buy's own record", "intent:cmb1x2y3z0000abcd"],
      ["a number", "12345678"],
      ["a script", "<script>alert(1)</script>"],
    ] as [string, string][]) {
      check(`${what} reported on ${chain} names no trade`, makeFillRef(chain, junk) === null, String(makeFillRef(chain, junk)));
    }
  }
  // A browser can never make the name of a stock buy's own record, whatever
  // it reports and on whatever chain.
  const reports = [SIG, HASH, HASH_CAPS, "intent:cmb1x2y3z0000abcd", "cmb1x2y3z0000abcd", sigOf(64)];
  check(
    "nothing a browser reports is ever kept as intent:…",
    ["solana", ...EVM_CHAINS].every((chain) => reports.every((r) => !(makeFillRef(chain, r) ?? "").startsWith("intent:")))
  );
}

{
  // A STOCK is paid for from Solana whatever chain it lives on, so a browser
  // may name its buy in either chain's shape. The shape says what it is, and
  // the order's chain does not.
  for (const chain of ["solana", "base", "ethereum"]) {
    check(`a stock on ${chain}, told a Solana signature: kept as sig:…, its capitals left alone`, makeFillRef(chain, ` ${SIG}\n`, "stock") === `sig:${SIG}`, String(makeFillRef(chain, SIG, "stock")));
    check(`a stock on ${chain}, told a hash: kept as tx:…, in small letters`, makeFillRef(chain, ` ${HASH_CAPS}\t`, "stock") === `tx:${HASH}`, String(makeFillRef(chain, HASH_CAPS, "stock")));
  }
  // A launch trades on its own chain and nowhere else.
  check("a launch on Base is named by a hash, and never by a signature", makeFillRef("base", HASH, "launch") === `tx:${HASH}` && makeFillRef("base", SIG, "launch") === null);
  check("a launch on Solana by a signature, and never by a hash", makeFillRef("solana", SIG, "launch") === `sig:${SIG}` && makeFillRef("solana", HASH, "launch") === null);
  // What is neither shape names no stock's buy either.
  for (const [what, bad] of [
    ["nothing", ""],
    ["a word", "pending"],
    ["a hash one digit short", HASH.slice(0, -1)],
    ["a signature one letter short", sigOf(63)],
    ["a name already made (sig:)", `sig:${SIG}`],
    ["a name already made (tx:)", `tx:${HASH}`],
    ["the buy's own record", "intent:cmb1x2y3z0000abcd"],
    ["that record's id", "cmb1x2y3z0000abcd"],
  ] as [string, string][]) {
    check(`a stock told ${what}: no trade is named`, ["solana", "base"].every((chain) => makeFillRef(chain, bad, "stock") === null));
  }
}

{
  // A stock buy the server found by its own record.
  check("a stock buy's record is kept as intent:…", intentFillRef("cmb1x2y3z0000abcdefgh1234") === "intent:cmb1x2y3z0000abcdefgh1234");
  check("an id with dashes and underscores is one", intentFillRef("3f2b8c1e-9a4d-4e7f_8b21") === "intent:3f2b8c1e-9a4d-4e7f_8b21");
  check("eight letters is the shortest id", intentFillRef("a".repeat(8)) === `intent:${"a".repeat(8)}` && intentFillRef("a".repeat(7)) === null);
  check("sixty-four is the longest", intentFillRef("a".repeat(64)) === `intent:${"a".repeat(64)}` && intentFillRef("a".repeat(65)) === null);
  for (const [what, bad] of [
    ["nothing", ""],
    ["a colon", "intent:abcdefgh"],
    ["a space", "abcd efgh"],
    ["a slash", "abcd/efgh"],
    ["a dot", "abcd.efgh"],
    ["a line break at its end", "abcdefgh\n"],
  ] as [string, string][]) {
    check(`an id with ${what} is not one`, intentFillRef(bad) === null, String(intentFillRef(bad)));
  }
}

{
  // Reading a kept name back.
  check("sig:… reads back as a signature", eq(parseFillRef(`sig:${SIG}`), { kind: "sig", value: SIG }));
  check("tx:… reads back as a hash", eq(parseFillRef(`tx:${HASH}`), { kind: "tx", value: HASH }));
  check("intent:… reads back as a record's id", eq(parseFillRef("intent:cmb1x2y3z0000abcd"), { kind: "intent", value: "cmb1x2y3z0000abcd" }));

  // Every name that can be made reads back as itself: nothing is lost or
  // changed between keeping a trade's name and looking the trade up.
  const made = [
    makeFillRef("solana", SIG),
    makeFillRef("solana", sigOf(64)),
    makeFillRef("solana", sigOf(87, 11)),
    makeFillRef("robinhood", HASH),
    makeFillRef("base", HASH_CAPS),
    intentFillRef("cmb1x2y3z0000abcd"),
    intentFillRef("a".repeat(64)),
  ];
  check("every way of making a name made one", made.every((ref) => typeof ref === "string"));
  for (const ref of made) {
    const back = ref ? parseFillRef(ref) : null;
    check(`${(ref ?? "").slice(0, 24)}… reads back as itself`, !!back && `${back.kind}:${back.value}` === ref, show(back));
  }
  // The three kinds of name never overlap: the part before the colon says
  // which chain's proof to look for.
  const kinds = made.map((ref) => (ref ? parseFillRef(ref)?.kind : null));
  check("a name's kind is the one it was made as", eq(kinds, ["sig", "sig", "sig", "tx", "tx", "intent", "intent"]), show(kinds));

  for (const [what, bad] of [
    ["nothing", ""],
    ["a bare signature", SIG],
    ["a bare hash", HASH],
    ["a kind nobody has", `btc:${HASH}`],
    ["sig: with nothing after it", "sig:"],
    ["tx: with nothing after it", "tx:"],
    ["intent: with nothing after it", "intent:"],
    ["sig: with a hash after it", `sig:${HASH}`],
    ["tx: with a signature after it", `tx:${SIG}`],
    ["sig: with a signature too short", `sig:${sigOf(63)}`],
    ["tx: with a hash too short", `tx:${HASH.slice(0, -1)}`],
    ["intent: with an id too short", "intent:abc"],
    ["intent: with a colon inside", "intent:abcd:efgh"],
    ["the kind in capitals", `SIG:${SIG}`],
    ["a space before it", ` sig:${SIG}`],
    ["a space after it", `sig:${SIG} `],
    ["two names in one", `sig:${SIG},tx:${HASH}`],
  ] as [string, string][]) {
    check(`${what} is not a trade's name`, parseFillRef(bad) === null, show(parseFillRef(bad)));
  }
}

console.log(`fill: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
