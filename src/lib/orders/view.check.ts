// Self-check for an order as a route sends it and as the chart draws it
// (view.ts).
// Run:
//   npx tsx src/lib/orders/view.check.ts
// Pure: fetches nothing, stores nothing.
//
// The last section is checked by the COMPILER, not by running: `ChartOrder`
// here and the phone chart's `TokenOrder` must be one shape, and this file
// stops type-checking the day they are not.
import { isDeepStrictEqual } from "node:util";
import { drawnOrders, orderWords, soundOrder, type TokenOrder } from "@/components/token/phone/orderMath";
import { CHECK_EVERY_SECONDS, MAX_LEVEL_USD, MAX_ORDER_USD, MIN_LEVEL_USD, SWEEP_EVERY_MS, WATCH_STALE_AFTER_MS } from "./constants";
import { orderExecutor } from "./executor";
import { ORDER_KINDS, ORDER_SIDE, ORDER_STATUSES, type OrderRecord, type OrderStatus, type SpotOrderView } from "./types";
import { chartOrders, decimalText, isDrawnWatched, isWatched, laysAlone, systemView, toChartOrder, toView, type ChartOrder } from "./view";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);

// ─────────────────────────── A number as a plain decimal ───────────────────────────
/** Digits that carry value: the number without its sign, its point, and the
 *  zeros that only place it. */
const significant = (text: string) => text.replace("-", "").replace(".", "").replace(/^0+/, "").replace(/0+$/, "").length;
const PLAIN = /^-?\d+(\.\d+)?$/;

{
  const plain: [number, string][] = [
    [0, "0"],
    [1, "1"],
    [0.5, "0.5"],
    [100, "100"],
    [1400, "1400"],
    [MAX_ORDER_USD, "15000"],
    [1234.5678, "1234.5678"],
    [900.5, "900.5"],
    [0.12, "0.12"],
    [0.000042, "0.000042"],
    [0.000001, "0.000001"],
    [0.0000012345, "0.0000012345"],
    [25.123457, "25.123457"],
    [-1.5, "-1.5"],
    [99_999_999_999.99, "99999999999.99"],
    [MAX_LEVEL_USD, "100000000000"],
    [1e20, "100000000000000000000"],
  ];
  for (const [n, text] of plain) check(`${n} is written ${text}`, decimalText(n) === text, decimalText(n));

  // Fifteen significant digits: what a double holds exactly, and no more of
  // the noise below them.
  check("a sum that is not quite 0.3 is written 0.3", decimalText(0.1 + 0.2) === "0.3", decimalText(0.1 + 0.2));
  check("a third is fifteen threes", decimalText(1 / 3) === "0.333333333333333", decimalText(1 / 3));
  check("two thirds round up in the fifteenth place", decimalText(2 / 3) === "0.666666666666667", decimalText(2 / 3));
  check("a long figure keeps fifteen digits", decimalText(123456789.123456789) === "123456789.123457", decimalText(123456789.123456789));
  check("a hair under a round figure is the round figure", decimalText(0.9999999999999999) === "1" && decimalText(99_999_999_999.99999) === "100000000000");

  // What is not a number at all.
  check("what is not a number is written 0", decimalText(Number.NaN) === "0" && decimalText(Number.POSITIVE_INFINITY) === "0" && decimalText(Number.NEGATIVE_INFINITY) === "0");
  check("minus nothing is nothing", decimalText(-0) === "0");

  // Small enough that JavaScript itself would write an exponent (under a
  // millionth): spelled out in the figure's own digits, never its double's
  // binary tail. These are a sub-cent token's prices.
  const small: [number, string][] = [
    [1e-7, "0.0000001"],
    [0.00000031, "0.00000031"],
    [0.00000042, "0.00000042"],
    [1.5e-8, "0.000000015"],
    [2.5e-9, "0.0000000025"],
    [1e-10, "0.0000000001"],
    [1.234e-12, "0.000000000001234"],
    [MIN_LEVEL_USD, "0.000000000001"],
    [-0.00000031, "-0.00000031"],
    [1.23456789012345e-12, "0.00000000000123456789012345"],
    [1e-25, "0.0000000000000000000000001"],
  ];
  for (const [n, text] of small) check(`${n} is spelled out as ${text}`, decimalText(n) === text, decimalText(n));

  // Large enough that JavaScript itself would write an exponent (a thousand
  // billion billion and up): spelled out too.
  const large: [number, string][] = [
    [1e21, "1000000000000000000000"],
    [1.5e22, "15000000000000000000000"],
    [9.99e30, "9990000000000000000000000000000"],
    [-1e21, "-1000000000000000000000"],
  ];
  for (const [n, text] of large) check(`${n} is spelled out as ${text}`, decimalText(n) === text, decimalText(n));
  check("the largest number there is comes out as digits, not as a word", PLAIN.test(decimalText(Number.MAX_VALUE)) && decimalText(Number.MAX_VALUE).length === 309, decimalText(Number.MAX_VALUE).slice(0, 24));
  check("the smallest number there is comes out as digits too", PLAIN.test(decimalText(Number.MIN_VALUE)) && Number(decimalText(Number.MIN_VALUE)) === Number.MIN_VALUE);

  // A sweep of magnitudes, a few shapes of figure at each: from far under the
  // smallest level to far over the largest.
  const shapes = [1, 3.1, 4.25, 1.23456789012345, 9.87654321, 7.000000000001, 9.99999999999999];
  const spread: number[] = [];
  for (let e = -30; e <= 30; e += 1) for (const m of shapes) spread.push(Number(`${m}e${e}`));

  const exponents = spread.filter((n) => /e/i.test(decimalText(n)));
  check(`no exponent ever comes out (${spread.length} figures across sixty orders of magnitude)`, exponents.length === 0, exponents.slice(0, 3).map((n) => `${n} -> ${decimalText(n)}`).join("; "));
  const notPlain = spread.filter((n) => !PLAIN.test(decimalText(n)) || !PLAIN.test(decimalText(-n)));
  check("... what comes out is digits, with at most one point and at most one sign", notPlain.length === 0, notPlain.slice(0, 3).map((n) => `${n} -> ${decimalText(n)}`).join("; "));
  const tooLong = spread.filter((n) => significant(decimalText(n)) > 15);
  check("... never more than fifteen digits that carry value", tooLong.length === 0, tooLong.slice(0, 3).map((n) => `${n} -> ${decimalText(n)}`).join("; "));
  const padded = spread.filter((n) => /^-?0\d/.test(decimalText(n)) || /\.\d*0$/.test(decimalText(n)) || /\.$/.test(decimalText(n)));
  check("... with no zero that is not needed, before or after", padded.length === 0, padded.slice(0, 3).map((n) => `${n} -> ${decimalText(n)}`).join("; "));
  // The text reads back as the figure it was made from, to the fifteen digits
  // kept: a level sent to a screen and read back there is the level that was
  // kept, not a neighbour of it.
  const drifted = spread.filter((n) => Number(decimalText(n)) !== Number(n.toPrecision(15)) || Number(decimalText(-n)) !== -Number(n.toPrecision(15)));
  check("... and every one reads back as the figure it was made from", drifted.length === 0, drifted.slice(0, 3).map((n) => `${n} -> ${decimalText(n)}`).join("; "));
  check(
    "the smallest and the largest a level may be among them",
    Number(decimalText(MIN_LEVEL_USD)) === MIN_LEVEL_USD && Number(decimalText(MAX_LEVEL_USD - 0.01)) === MAX_LEVEL_USD - 0.01
  );

  // A seeded scatter, against the same promise: plain digits that read back.
  let state = 0x0dec1a1;
  const rand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const scatter = Array.from({ length: 20_000 }, () => 10 ** (rand() * 40 - 20) * (0.1 + rand()));
  const off = scatter.filter((n) => !PLAIN.test(decimalText(n)) || Number(decimalText(n)) !== Number(n.toPrecision(15)) || significant(decimalText(n)) > 15);
  check(`twenty thousand scattered figures: plain digits, fifteen at most, each reading back as itself`, off.length === 0, off.slice(0, 3).map((n) => `${n} -> ${decimalText(n)}`).join("; "));
}

// ─────────────────────────── An order as its owner's routes send it ───────────────────────────
const T = Date.UTC(2026, 11, 23, 12, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const minute = (ms: number) => Math.floor(ms / 60_000) * 60_000;

function record(over: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: "ord_1",
    userId: "user-A",
    assetKind: "launch",
    chain: "solana",
    evmChainId: null,
    cluster: "devnet",
    address: "Mint1111111111111111111111111111111111111111",
    label: "MEME",
    kind: "take-profit",
    levelUsd: 150,
    sizeUsd: null,
    sizePct: 100,
    sizeTokens: null,
    tpPct: null,
    slPct: null,
    parentId: null,
    slippageBps: 2000,
    wallet: "The-owners-wallet",
    payMostRaw: null,
    swappedRaw: null,
    placedPriceUsd: 100,
    sharesPerToken: null,
    status: "open",
    executor: "notify",
    linkId: null,
    expiresAt: null,
    pendingSince: null,
    pendingPriceUsd: null,
    lastCheckedAt: null,
    lastPriceUsd: null,
    lastPriceAt: null,
    triggeredAt: null,
    triggeredPriceUsd: null,
    triggerCount: 0,
    lastNotifiedAt: null,
    fillClaimId: null,
    fillWallet: null,
    fillTokens: null,
    fillStartedAt: null,
    fillEndedAt: null,
    fillAttempts: 0,
    fillReportedAt: null,
    fillReportedRef: null,
    fillSearchedAt: null,
    fillRef: null,
    attention: null,
    filledAt: null,
    filledPriceUsd: null,
    filledTokensRaw: null,
    filledQuoteRaw: null,
    filledTokens: null,
    filledUsd: null,
    filledWallet: null,
    soldAll: false,
    filledAway: false,
    putAwayAt: null,
    bookedAt: null,
    closedAt: null,
    closeReason: null,
    askedAt: T - 700,
    createdAt: T,
    updatedAt: T,
    ...over,
  };
}

{
  // A new order: everything that has not happened yet is null, not a zero
  // and not an empty string.
  const fresh = toView(record());
  check(
    "a new order, field for field",
    eq(fresh, {
      id: "ord_1",
      kind: "take-profit",
      side: "sell",
      status: "open",
      asset: { kind: "launch", chain: "solana", address: "Mint1111111111111111111111111111111111111111", label: "MEME" },
      levelUsd: "150",
      sizeUsd: null,
      sizePct: 100,
      sizeTokens: null,
      tpPct: null,
      slPct: null,
      parentId: null,
      held: false,
      slippageBps: 2000,
      placedPriceUsd: "100",
      linkId: null,
      expiresAt: null,
      askedAt: iso(T - 700),
      createdAt: iso(T),
      watch: { lastPriceUsd: null, lastPriceAt: null },
      trigger: { at: null, priceUsd: null, count: 0 },
      fill: { startedAt: null, reported: false, ref: null, filledAt: null, tokens: null, usd: null, priceUsd: null },
      closed: { at: null, reason: null },
      executor: "notify",
      fillsItself: false,
    } satisfies SpotOrderView),
    show(fresh)
  );

  // An order with everything set (more than any real order holds at once).
  const full = record({
    kind: "limit-sell",
    levelUsd: 0.000042,
    sizeUsd: 250.5,
    sizePct: null,
    sizeTokens: 1_234_567.891,
    tpPct: 12.5,
    slPct: -7.25,
    parentId: "ord_0",
    slippageBps: 150,
    placedPriceUsd: 0.00004,
    status: "filled",
    linkId: "lnk_7",
    expiresAt: T + 86_400_000,
    pendingSince: T + 1_000,
    pendingPriceUsd: 0.000043,
    lastCheckedAt: T + 2_000,
    lastPriceUsd: 0.0000431,
    lastPriceAt: T + 1_900,
    triggeredAt: T + 3_000,
    triggeredPriceUsd: 0.0000432,
    triggerCount: 3,
    lastNotifiedAt: T + 3_000,
    fillClaimId: "claim-that-only-its-holder-may-know",
    fillStartedAt: T + 4_000,
    fillAttempts: 2,
    fillReportedAt: T + 4_500,
    fillReportedRef: "sig:what-the-browser-named",
    fillRef: "sig:proof",
    attention: "unconfirmed-attempt",
    filledAt: T + 5_000,
    filledPriceUsd: 0.0000433,
    filledTokensRaw: 123_456_789_012_345_678_901n,
    filledQuoteRaw: 42n,
    filledTokens: 123.5,
    filledUsd: 247,
    fillTokens: 55.25,
    putAwayAt: T + 7_000,
    closedAt: T + 6_000,
    closeReason: "partner-filled",
  });
  const v = toView(full);
  check(
    "an order with everything set, field for field",
    eq(v, {
      id: "ord_1",
      kind: "limit-sell",
      side: "sell",
      status: "filled",
      asset: { kind: "launch", chain: "solana", address: "Mint1111111111111111111111111111111111111111", label: "MEME" },
      levelUsd: "0.000042",
      sizeUsd: "250.5",
      sizePct: null,
      sizeTokens: "1234567.891",
      tpPct: 12.5,
      slPct: -7.25,
      parentId: "ord_0",
      held: false,
      slippageBps: 150,
      placedPriceUsd: "0.00004",
      linkId: "lnk_7",
      expiresAt: iso(T + 86_400_000),
      askedAt: iso(T - 700),
      createdAt: iso(T),
      // The price's time, to the minute.
      watch: { lastPriceUsd: "0.0000431", lastPriceAt: iso(minute(T + 1_900)) },
      trigger: { at: iso(T + 3_000), priceUsd: "0.0000432", count: 3 },
      // Filled: no slide is in flight, so neither its start nor "reported" is said.
      fill: { startedAt: null, reported: false, ref: "sig:proof", filledAt: iso(T + 5_000), tokens: "123.5", usd: "247", priceUsd: "2" },
      closed: { at: iso(T + 6_000), reason: "partner-filled" },
      executor: "notify",
      fillsItself: false,
    } satisfies SpotOrderView),
    show(v)
  );

  // Held: a limit buy that filled, of something Sigma can sell again, until it
  // is put away. Nothing else ever is.
  for (const kind of ORDER_KINDS) {
    for (const status of ORDER_STATUSES) {
      for (const assetKind of ["launch", "stock"] as const) {
        for (const putAwayAt of [null, T]) {
          const want = kind === "limit-buy" && status === "filled" && assetKind === "launch" && putAwayAt === null;
          const got = toView(record({ kind, status, assetKind, putAwayAt })).held;
          if (got !== want) check(`held: a ${status} ${kind} of a ${assetKind}${putAwayAt === null ? "" : ", put away"}`, false, String(got));
        }
      }
    }
  }
  check("an order is held only as a filled limit buy of a launch that was not put away", toView(record({ kind: "limit-buy", status: "filled" })).held && !toView(record({ kind: "limit-buy", status: "filled", assetKind: "stock" })).held);
  check("when it was put away is not sent, only that it is not held", !/putAway/i.test(JSON.stringify(v)));

  // Which orders a screen asks no slide for: those that fill by themselves here
  // just now, and of a ready one only while its owner has not been told.
  {
    const said = (over: Parameters<typeof record>[0], away: boolean) => toView(record(over), away).fillsItself;
    const wrong = (["notify", "signer", "handed"] as const).flatMap((executor) =>
      ORDER_STATUSES.flatMap((status) => [false, true].filter((away) => said({ executor, status }, away) !== (away && executor === "signer")).map((away) => `${executor} ${status} ${away}`))
    );
    check("an order fills by itself where its owner has allowed it and orders do so here", wrong.length === 0, wrong.join(", "));
    // ... nor one of which nobody knows what a slide of its owner's did, but for one that
    // is for everything: that one can only sell what is left.
    const doubted = (over: Parameters<typeof record>[0]) => (["unconfirmed-attempt", "earlier-attempt"] as const).map((attention) => said({ executor: "signer", attention, sizeUsd: null, ...over }, true)).join();
    check(
      "one with a slide behind it that nobody can explain does not, but a sell of everything does",
      doubted({ kind: "stop-loss", sizePct: 100 }) === "true,true" &&
        doubted({ kind: "limit-sell", sizePct: 100 }) === "true,true" &&
        doubted({ kind: "stop-loss", sizePct: 99 }) === "false,false" &&
        doubted({ kind: "stop-loss", sizePct: null, sizeTokens: 5, parentId: "ord_0" }) === "false,false" &&
        doubted({ kind: "take-profit", sizePct: 100, sizeTokens: 5, parentId: "ord_0" }) === "false,false" &&
        doubted({ kind: "limit-buy", sizePct: null, sizeUsd: 50 }) === "false,false"
    );
    const readied = { executor: "signer", status: "triggered", triggeredAt: T + 9_000 } as const;
    check(
      "a ready one whose owner has been told to slide does not, until it is ready anew",
      !said({ ...readied, lastNotifiedAt: T + 9_000 }, true) && !said({ ...readied, lastNotifiedAt: T + 20_000 }, true) && said({ ...readied, lastNotifiedAt: T + 8_999 }, true) && said({ ...readied, lastNotifiedAt: null }, true)
    );
  }

  // What must never cross the wire.
  const wire = JSON.stringify(v);
  check("an order can be sent as it is (nothing in it that JSON cannot carry)", typeof wire === "string" && eq(JSON.parse(wire), v));
  check("the slide's claim is never in what is sent", !wire.includes("claim-that-only-its-holder-may-know") && !/claim/i.test(wire));
  check("the owner's account id is never in what is sent", !wire.includes("user-A") && !/userId/.test(wire));
  check("the raw amounts of the proof are not sent", !/Raw/.test(wire) && !wire.includes("123456789012345678901"));
  check("the name the browser gave for its trade is not sent: only the trade that PROVED the fill is", !wire.includes("what-the-browser-named") && v.fill.ref === "sig:proof");
  check(
    "what is sent is exactly these fields",
    eq(Object.keys(v).sort(), ["askedAt", "asset", "closed", "createdAt", "executor", "expiresAt", "fill", "fillsItself", "held", "id", "kind", "levelUsd", "linkId", "parentId", "placedPriceUsd", "side", "sizePct", "sizeTokens", "sizeUsd", "slPct", "slippageBps", "status", "tpPct", "trigger", "watch"]) &&
      eq(Object.keys(v.asset).sort(), ["address", "chain", "kind", "label"]) &&
      eq(Object.keys(v.watch).sort(), ["lastPriceAt", "lastPriceUsd"]) &&
      eq(Object.keys(v.trigger).sort(), ["at", "count", "priceUsd"]) &&
      eq(Object.keys(v.fill).sort(), ["filledAt", "priceUsd", "ref", "reported", "startedAt", "tokens", "usd"]) &&
      eq(Object.keys(v.closed).sort(), ["at", "reason"]),
    Object.keys(v).join()
  );

  for (const kind of ORDER_KINDS) check(`${kind}: the side sent is the kind's own`, toView(record({ kind })).side === ORDER_SIDE[kind]);
  for (const status of ORDER_STATUSES) check(`a ${status} order is sent as ${status}`, toView(record({ status })).status === status);
  check("a stock is sent as a stock", eq(toView(record({ assetKind: "stock", chain: "base", cluster: null, label: "NVDAX" })).asset, { kind: "stock", chain: "base", address: "Mint1111111111111111111111111111111111111111", label: "NVDAX" }));
  // The watcher's own state stays the server's: when exactly it last looked,
  // and that it has seen the level once and is about to look again, would tell
  // whoever can move a thin market when to do it.
  {
    const quiet = record({ lastPriceUsd: 101, lastPriceAt: T + 61_000 });
    const about = record({ lastPriceUsd: 101, lastPriceAt: T + 61_000, lastCheckedAt: T + 75_000, pendingSince: T + 70_000, pendingPriceUsd: 151 });
    check("an order seen past its level once reads the same as one that was not", eq(toView(quiet), toView(about)), show(toView(about).watch));
    check(
      "the time of the last price is said to the minute, and never after the price was read",
      [0, 1, 29_999, 59_999, 60_000, 60_001, 3_599_999].every((past) => {
        const at = 1_800_000_000_000 + past;
        const said = Date.parse(toView(record({ lastPriceUsd: 1, lastPriceAt: at })).watch.lastPriceAt!);
        return said % 60_000 === 0 && said <= at && at - said < 60_000;
      })
    );
  }
  check("a level is sent as text that reads back as the level", [0.00000031, 0.000042, 0.1 + 0.2, 1400.25, MAX_LEVEL_USD - 1].every((level) => Number(toView(record({ levelUsd: level })).levelUsd) === Number(level.toPrecision(15))));
  check("a share is sent as the number it is", toView(record({ sizePct: 33.33 })).sizePct === 33.33);
  {
    // One token of SanDisk stands for eight shares. Its price is a share's, a
    // wallet counts shares, and so does what a fill is said to have bought.
    const bought = { assetKind: "stock" as const, status: "filled" as const, fillRef: "intent:cm1", filledAt: T, filledTokens: 0.25, filledTokensRaw: 25_000_000n };
    check("a stock's fill is said in shares, and not in tokens", toView(record({ ...bought, sharesPerToken: 8 })).fill.tokens === "2" && toView(record({ ...bought, sharesPerToken: 1.0028 })).fill.tokens === "0.2507");
    check("a launch's is said in tokens, and one that nobody measured in nothing", toView(record({ ...bought, assetKind: "launch", sharesPerToken: null })).fill.tokens === "0.25" && toView(record({ ...bought, sharesPerToken: 8, filledTokens: null })).fill.tokens === null);
    check("how many shares a token stands for is not sent: every price and every amount is in them already", !/shares/i.test(JSON.stringify(toView(record({ ...bought, sharesPerToken: 8 })))));
  }

  {
    // What a fill came to, for the screen that says "bought" or "sold": how much,
    // for how many dollars, and so at what price.
    const was = (over: Partial<OrderRecord>) => {
      const { tokens, usd, priceUsd } = toView(record({ status: "filled", fillRef: "sig:x", filledAt: T, ...over })).fill;
      return [tokens, usd, priceUsd];
    };
    const aBuy = { kind: "limit-buy" as const, sizeUsd: 50, sizePct: null };
    check("a buy: what it spent, over what it brought in", eq(was({ ...aBuy, filledTokens: 1_000, filledUsd: 49 }), ["1000", "49", "0.049"]), show(was({ ...aBuy, filledTokens: 1_000, filledUsd: 49 })));
    check("... and where its proof had no dollars, what it was for", eq(was({ ...aBuy, filledTokens: 1_000 }), ["1000", "50", "0.05"]));
    check("a sell: what it brought in, over what it sold", eq(was({ filledTokens: 400, filledUsd: 30 }), ["400", "30", "0.075"]));
    check("... and where its proof had no dollars, no figure is made up, whatever it was to sell", eq(was({ filledTokens: 400 }), ["400", null, null]) && eq(was({ kind: "limit-sell", sizeUsd: 80, sizePct: null, filledTokens: 400 }), ["400", null, null]));
    check("tokens that nobody counted, or none at all: no price", eq(was({ ...aBuy, filledUsd: 49 }), [null, "49", null]) && eq(was({ ...aBuy, filledUsd: 49, filledTokens: 0 }), ["0", "49", null]));
    check("a stock's price is a SHARE's, as its chart is", eq(was({ ...aBuy, assetKind: "stock", sizeUsd: 350, filledUsd: 350, filledTokens: 0.25, sharesPerToken: 8 }), ["2", "350", "175"]));
    const aShare = { ...aBuy, assetKind: "stock" as const, filledUsd: 49.65, filledTokens: 0.25, sharesPerToken: 1 };
    check("... and its dollars are all that it took, as they were typed: the price is without Sigma's fee", eq(was({ ...aShare, filledQuoteRaw: 50_000_000n }), ["0.25", "50", "198.6"]), show(was({ ...aShare, filledQuoteRaw: 50_000_000n })));
    check("... or what went into it, where its proof gave no more", eq(was({ ...aShare, filledQuoteRaw: null }), ["0.25", "49.65", "198.6"]));
    check("what a launch was paid with is counted in its chain's coin, and is no dollars", eq(was({ ...aBuy, filledTokens: 1_000, filledUsd: 49, filledQuoteRaw: 50_000_000n }), ["1000", "49", "0.049"]));
    for (const status of ORDER_STATUSES.filter((x) => x !== "filled")) {
      check(`an order that is ${status} has come to nothing`, eq(was({ ...aBuy, status, filledTokens: 1, filledUsd: 1 }), [null, null, null]));
    }
    // Which wallet it is for, and what its slide was told to sell, are the
    // server's to know.
    check("the owner's wallet is never in what is sent", !/wallet/i.test(show(toView(record({ filledWallet: "w", fillWallet: "w" })))));
  }

  // The slide in flight. Its start, and whether the browser has said a trade
  // went out, are said only WHILE it is in flight: a past slide's are the
  // server's to know (it keeps the start, to hold a late trade against).
  const inFlight = record({ status: "filling", fillClaimId: "c", fillStartedAt: T + 4_000, fillAttempts: 1 });
  check("a slide in flight says when it began, and that nothing has been reported yet", eq(toView(inFlight).fill, { startedAt: iso(T + 4_000), reported: false, ref: null, filledAt: null, tokens: null, usd: null, priceUsd: null }), show(toView(inFlight).fill));
  const said = { ...inFlight, fillReportedAt: T + 4_500, fillReportedRef: "sig:what-the-browser-named" };
  check("once the browser has reported, it says so, and still names no trade: a report is not a proof", eq(toView(said).fill, { startedAt: iso(T + 4_000), reported: true, ref: null, filledAt: null, tokens: null, usd: null, priceUsd: null }) && !JSON.stringify(toView(said)).includes("what-the-browser-named"), show(toView(said).fill));
  check("a report with no name is a report all the same", toView({ ...inFlight, fillReportedAt: T + 4_500 }).fill.reported === true);
  for (const status of ["open", "triggered", "filled", "failed", "cancelled", "expired"] as const) {
    const past = toView({ ...said, status, fillClaimId: null });
    check(`an order that is ${status} says nothing of a slide's start or report, whatever the last slide left on it`, past.fill.startedAt === null && past.fill.reported === false);
  }
  // What the server has not settled about an earlier slide is its own to find
  // out. No screen is handed it, so none can put it into words.
  for (const status of ORDER_STATUSES) {
    const open = toView(record({ status, fillStartedAt: T + 4_000, attention: "unconfirmed-attempt" }));
    check(`an order that is ${status} says nothing of what is not settled about its last slide`, eq(open, toView(record({ status, fillStartedAt: T + 4_000, attention: null }))) && !/attention|unconfirmed/.test(JSON.stringify(open)), show(open.fill));
  }
  const given = Object.freeze(record());
  toView(given);
  check("the order is read, never changed", eq(given, record()));
}

// ─────────────────────────── What the server says of itself ───────────────────────────
{
  const executor = orderExecutor({ announce: () => {} });
  for (const placing of [true, false]) {
    for (const watching of [true, false]) {
      const s = systemView({ placing, watching }, executor);
      check(
        `placing ${placing}, watching ${watching}: said as it is`,
        eq(s, { placing, watching, executor: "notify", fillsWhileAway: false, checkEverySeconds: CHECK_EVERY_SECONDS }),
        show(s)
      );
    }
  }
  check("how often an order is looked at is the watcher's own pace, in seconds", CHECK_EVERY_SECONDS === SWEEP_EVERY_MS / 1000 && CHECK_EVERY_SECONDS > 0);
}

// ─────────────────────────── Is this order being watched right now? ───────────────────────────
{
  const on = { watching: true };
  const off = { watching: false };
  const seenAgo = (ms: number | null, status: OrderStatus = "open") =>
    toView(record({ status, lastPriceAt: ms === null ? null : T - ms, lastPriceUsd: ms === null ? null : 99, lastCheckedAt: T }));

  check("priced a moment ago: watched", isWatched(seenAgo(1_000), on, T));
  check("priced this very millisecond: watched", isWatched(seenAgo(0), on, T));
  check("priced exactly as long ago as the limit: still watched", isWatched(seenAgo(WATCH_STALE_AFTER_MS), on, T));
  check("one millisecond longer: not watched", !isWatched(seenAgo(WATCH_STALE_AFTER_MS + 1), on, T));
  check("priced an hour ago: not watched", !isWatched(seenAgo(3_600_000), on, T));
  check("never priced: not watched", !isWatched(seenAgo(null), on, T));
  // Looked at is not the same as priced: an order the watcher keeps visiting
  // with no usable price is not being watched, whatever lastCheckedAt says.
  const blind = toView(record({ lastCheckedAt: T, lastPriceAt: T - WATCH_STALE_AFTER_MS - 60_000, lastPriceUsd: 99 }));
  check("looked at just now, but not priced for longer than the limit: not watched", !isWatched(blind, on, T));
  check("the watcher switched off: nothing is watched, however fresh its price", !isWatched(seenAgo(0), off, T) && !isWatched(seenAgo(1_000, "triggered"), off, T));

  check("a ready order with a fresh price is watched", isWatched(seenAgo(1_000, "triggered"), on, T));
  for (const status of ["filling", "filled", "failed", "cancelled", "expired"] as const) {
    check(`a ${status} order is not "watched": nothing is waiting on a price`, !isWatched(seenAgo(1_000, status), on, T));
  }
  // The price's time is sent to the minute, so the limit is felt up to a
  // minute early and never late: past it no order is ever called watched, and
  // one priced in the last two minutes always is.
  {
    const wrong: string[] = [];
    for (let at = T - 5 * 60_000; at <= T; at += 1_009) {
      for (let now = at; now <= at + 5 * 60_000; now += 7_001) {
        const said = isWatched(toView(record({ lastPriceAt: at, lastPriceUsd: 99 })), on, now);
        if (said && now - at > WATCH_STALE_AFTER_MS) wrong.push(`watched, ${now - at} ms old`);
        if (!said && now - at <= WATCH_STALE_AFTER_MS - 60_000) wrong.push(`not watched, ${now - at} ms old`);
      }
    }
    check("never watched past the limit, always within the last two minutes", wrong.length === 0, wrong.slice(0, 3).join("; "));
  }
  const junk = { status: "open" as const, watch: { lastPriceUsd: "99", lastPriceAt: "not a time" } };
  check("a time that cannot be read is no proof of watching", !isWatched(junk, on, T));
}

// ─────────────────────────── An order as the chart draws it ───────────────────────────
{
  const buy = toView(record({ id: "b", kind: "limit-buy", levelUsd: 1400, sizeUsd: 100, sizePct: null, createdAt: T + 1 }));
  const sellPct = toView(record({ id: "s", kind: "limit-sell", levelUsd: 1650, sizeUsd: null, sizePct: 25, createdAt: T + 2 }));
  const sellUsd = toView(record({ id: "d", kind: "limit-sell", levelUsd: 1650, sizeUsd: 250, sizePct: null, createdAt: T + 3 }));
  const tp = toView(record({ id: "t", kind: "take-profit", levelUsd: 2000, sizeUsd: null, sizePct: 100, createdAt: T + 4 }));
  const sl = toView(record({ id: "l", kind: "stop-loss", levelUsd: 900.5, sizeUsd: null, sizePct: 50, createdAt: T + 5 }));

  check("a limit buy on the chart", eq(toChartOrder(buy), { id: "b", kind: "limit-buy", priceUsd: 1400, usd: 100, pct: null, at: T + 1 }), show(toChartOrder(buy)));
  check("a limit sell by share", eq(toChartOrder(sellPct), { id: "s", kind: "limit-sell", priceUsd: 1650, usd: null, pct: 25, at: T + 2 }), show(toChartOrder(sellPct)));
  check("a limit sell by dollars", eq(toChartOrder(sellUsd), { id: "d", kind: "limit-sell", priceUsd: 1650, usd: 250, pct: null, at: T + 3 }), show(toChartOrder(sellUsd)));
  check("a take profit", eq(toChartOrder(tp), { id: "t", kind: "take-profit", priceUsd: 2000, usd: null, pct: 100, at: T + 4 }), show(toChartOrder(tp)));
  check("a stop loss on half", eq(toChartOrder(sl), { id: "l", kind: "stop-loss", priceUsd: 900.5, usd: null, pct: 50, at: T + 5 }), show(toChartOrder(sl)));
  check("an order that carries nothing and has not filled is six fields on the chart and nothing else", eq(Object.keys(toChartOrder(buy)).sort(), ["at", "id", "kind", "pct", "priceUsd", "usd"]));

  // The level drawn is the level kept, to the last digit a double holds.
  for (const level of [0.00000031, 0.000042, 7.25, 1400.123456, MAX_LEVEL_USD - 1]) {
    const drawn = toChartOrder(toView(record({ levelUsd: level }))).priceUsd;
    check(`a level of ${level} is drawn at ${level}`, drawn === level, String(drawn));
  }

  // The phone's own reader takes each of them as a sound order, unchanged,
  // and says of each what its own screens say.
  for (const view of [buy, sellPct, sellUsd, tp, sl]) {
    const drawn = toChartOrder(view);
    check(`the phone reads the server's ${view.kind} as its own order (${view.id})`, eq(soundOrder(drawn), drawn), show(soundOrder(drawn)));
  }
  check(
    "and words them as it words its own",
    orderWords(toChartOrder(buy)) === "Buy $100.00 at $1,400" &&
      orderWords(toChartOrder(sellPct)) === "Sell 25% at $1,650" &&
      orderWords(toChartOrder(sellUsd)) === "Sell $250.00 at $1,650" &&
      orderWords(toChartOrder(tp)) === "Sell all at $2,000" &&
      orderWords(toChartOrder(sl)) === "Sell 50% at $900.50",
    [buy, sellPct, sellUsd, tp, sl].map((x) => orderWords(toChartOrder(x))).join(" | ")
  );

  // ── A limit buy that carries its own take profit and stop ──
  // Waiting, it is one order with two gains on it; the phone draws the three
  // lines from that. Filled, it is a trade that is held, its exits folded into
  // it; and as each of them ends it goes from the buy.
  {
    const carrying = { id: "c", kind: "limit-buy" as const, levelUsd: 0.5, sizeUsd: 100, sizePct: null, tpPct: 50, slPct: -20, createdAt: T + 100 };
    const waiting = toView(record(carrying));
    const base = { id: "c", kind: "limit-buy", priceUsd: 0.5, usd: 100, pct: null, at: T + 100 };
    check("waiting, a buy is one order with its two gains", eq(chartOrders([waiting]), [{ ...base, tpPct: 50, slPct: -20 }]), show(chartOrders([waiting])));
    check("... which the phone draws as three lines, each where it says", eq(drawnOrders(chartOrders([waiting])).map((o) => [o.kind, o.priceUsd]), [["limit-buy", 0.5], ["take-profit", 0.75], ["stop-loss", 0.4]]), show(drawnOrders(chartOrders([waiting]))));
    const filled = toView(record({ ...carrying, status: "filled", fillRef: "sig:x", filledAt: T + 200, filledTokens: 200, filledUsd: 98 }));
    const exitOf = (kind: "take-profit" | "stop-loss", more: Partial<OrderRecord> = {}) =>
      toView(record({ id: `c-${kind}`, kind, levelUsd: kind === "take-profit" ? 0.75 : 0.4, sizePct: null, sizeTokens: 200, parentId: "c", createdAt: T + 200, ...more }));
    const tpOf = exitOf("take-profit");
    const slOf = exitOf("stop-loss");
    const bought = { ...base, filledAt: T + 200 };
    /** A buy that is held, and what of its own still stands on it. */
    const heldWith = (...exits: SpotOrderView[]) => ({ ...bought, held: { tokens: 200, usd: 98, entryUsd: 0.49, exits: exits.map(({ id, kind, status, fillsItself }) => ({ id, kind, status, fillsItself })) } });
    check("filled, it is a trade that is held, its exits folded into it", eq(chartOrders([filled, tpOf, slOf]), [{ ...heldWith(tpOf, slOf), tpPct: 50, slPct: -20 }]), show(chartOrders([filled, tpOf, slOf])));
    check("... whatever order they come in", eq(chartOrders([slOf, filled, tpOf]), chartOrders([filled, tpOf, slOf])));
    check(
      "... which the phone draws as the two that still wait, where the server watches them",
      eq(drawnOrders(chartOrders([filled, tpOf, slOf])).map((o) => [o.kind, o.priceUsd]), [["take-profit", Number(tpOf.levelUsd)], ["stop-loss", Number(slOf.levelUsd)]]),
      show(drawnOrders(chartOrders([filled, tpOf, slOf])))
    );
    // For the screen that sells it, or puts it away: how many tokens it brought
    // in, and which orders a slide would fill.
    {
      const [chart] = chartOrders([filled, tpOf, exitOf("stop-loss", { status: "triggered" })]);
      check("... with the tokens it brought in, what it spent and at what price, and its own two orders, each by its id and as it stands", eq(chart.held, { tokens: 200, usd: 98, entryUsd: 0.49, exits: [{ id: "c-take-profit", kind: "take-profit", status: "open", fillsItself: false }, { id: "c-stop-loss", kind: "stop-loss", status: "triggered", fillsItself: false }] }), show(chart.held));
      const unsaid = toView(record({ ...carrying, status: "filled", fillRef: "sig:x", filledAt: T + 200, filledTokens: null }));
      check("... or that nobody knows how many", chartOrders([unsaid])[0].held?.tokens === null && chartOrders([unsaid])[0].held?.entryUsd === null && chartOrders([unsaid])[0].held?.exits.length === 0);
      check("an order that waits has no such thing", !("held" in chartOrders([waiting])[0]) && !("held" in chartOrders([toView(record({ id: "own", kind: "stop-loss", levelUsd: 0.3, sizePct: 100 }))])[0]));
    }
    check("... and takes as an order of its own", chartOrders([filled, tpOf, slOf]).every((drawn) => {
      const o = { ...drawn };
      delete o.held;
      return eq(soundOrder(o), o);
    }));
    check("... and words as a buy that was made", orderWords(chartOrders([filled, tpOf, slOf])[0]) === "Bought $100.00 at $0.50", orderWords(chartOrders([filled, tpOf, slOf])[0]));
    for (const status of ["triggered", "filling"] as const) check(`an exit that is ${status} still stands on its buy`, eq(chartOrders([filled, exitOf("stop-loss", { status })]), [{ ...heldWith(exitOf("stop-loss", { status })), slPct: -20 }]));
    for (const status of ["cancelled", "expired", "failed", "filled"] as const) check(`one that is ${status} does not`, eq(chartOrders([filled, exitOf("stop-loss", { status }), tpOf]), [{ ...heldWith(tpOf), tpPct: 50 }]));
    check("a buy that filled with no exits left is held all the same", eq(chartOrders([filled]), [heldWith()]));
    const away = toView(record({ ...carrying, status: "filled", fillRef: "sig:x", filledAt: T + 200, putAwayAt: T + 300 }));
    check("put away, it is gone from the chart", chartOrders([away]).length === 0);
    check("an exit that still acts is never left out: drawn by itself where its buy is put away, or not in the list", chartOrders([away, slOf]).map((o) => o.id).join() === "c-stop-loss" && chartOrders([slOf]).map((o) => o.id).join() === "c-stop-loss");
    const other = toView(record({ ...carrying, id: "d", status: "filled", fillRef: "sig:y", filledAt: T + 210, createdAt: T + 90 }));
    const theirs = exitOf("stop-loss", { id: "d-sl", parentId: "d" });
    check("two buys each have their own", eq(chartOrders([filled, other, tpOf, theirs]), [{ ...heldWith(tpOf), tpPct: 50 }, { ...heldWith(theirs), held: { tokens: null, usd: 100, entryUsd: null, exits: heldWith(theirs).held.exits }, id: "d", at: T + 90, filledAt: T + 210, slPct: -20 }]), show(chartOrders([filled, other, tpOf, theirs])));
    const own = toView(record({ id: "own", kind: "stop-loss", levelUsd: 0.3, sizePct: 100, createdAt: T + 5 }));
    check("the asset's own stop is drawn beside them, by itself", eq(chartOrders([own, filled, slOf]).map((o) => o.id), ["c", "own"]));
    const stock = toView(record({ ...carrying, tpPct: null, slPct: null, assetKind: "stock", status: "filled", fillRef: "intent:abcdefgh", filledAt: T + 200 }));
    check("a stock's buy that has filled is over: no order sells one, so nothing would ever take it down", chartOrders([stock]).length === 0);

    // ── news of one order, against the list a screen has ──
    // A buy and its exits are written together, and drawn as one.
    const inFlight = toView(record({ ...carrying, status: "filling" }));
    const plain = toView(record({ ...carrying, tpPct: null, slPct: null, status: "filled", fillRef: "sig:x", filledAt: T + 200 }));
    for (const [what, order, list, alone] of [
      ["a buy that has filled, where its take profit and stop are not in the list yet: not by itself, it would be drawn as a position with no stop", filled, [inFlight], false],
      ["... where they are", filled, [filled, tpOf, slOf], true],
      ["... where one of them is (the other has ended)", filled, [filled, slOf], true],
      ["... where all there is is another buy's", filled, [inFlight, theirs], false],
      ["a buy that filled and carried none", plain, [inFlight], true],
      ["a buy that is put away", away, [filled, tpOf, slOf], true],
      ["a buy that waits, is ready, or is being filled", waiting, [], true],
      ["a stop of a buy that is held, however it stands but filled", exitOf("stop-loss", { status: "triggered" }), [filled, slOf], true],
      ["... taken down", exitOf("stop-loss", { status: "cancelled" }), [filled, slOf], true],
      ["... that has filled: its buy and the take profit beside it ended with it", exitOf("stop-loss", { status: "filled" }), [filled, tpOf, slOf], false],
      ["a stop whose buy the list has as being filled still: it would be drawn as the asset's own", slOf, [inFlight], false],
      ["a stop whose buy the list does not have", slOf, [], false],
      ["a stop of the asset's own, filled or not", own, [], true],
      ["... filled", toView(record({ id: "own", kind: "stop-loss", levelUsd: 0.3, sizePct: 100, status: "filled" })), [own], true],
    ] as [string, SpotOrderView, SpotOrderView[], boolean][]) {
      check(`laid into a list by itself: ${what}`, laysAlone(order, list) === alone, String(laysAlone(order, list)));
    }

    // ── is what is drawn being watched? ──
    const at = Date.parse("2026-12-23T12:00:00.000Z");
    const on = { watching: true };
    const priced = (v: SpotOrderView, ago: number | null) => ({ ...v, watch: { lastPriceUsd: "1", lastPriceAt: ago === null ? null : new Date(at - ago).toISOString() } });
    const [fresh, old] = [30_000, WATCH_STALE_AFTER_MS + 1];
    for (const [what, list, watched] of [
      ["a buy that is held, with both its exits judged lately", [priced(filled, null), priced(tpOf, fresh), priced(slOf, fresh)], true],
      ["... one of them not for a while", [priced(filled, fresh), priced(tpOf, fresh), priced(slOf, old)], false],
      ["... neither of them ever", [priced(filled, fresh), priced(tpOf, null), priced(slOf, null)], false],
      ["... one of them, and the other mid-slide: nobody waits for that one's price", [priced(filled, null), priced(tpOf, fresh), priced(exitOf("stop-loss", { status: "filling" }), old)], true],
      ["... one of them, and the other over", [priced(filled, null), priced(tpOf, fresh), priced(exitOf("stop-loss", { status: "cancelled" }), old)], true],
      ["... none left: there is nothing to watch", [priced(filled, fresh)], false],
      ["... only one mid-slide", [priced(filled, fresh), priced(exitOf("stop-loss", { status: "filling" }), fresh)], false],
      ["another buy's exits do not count for it", [priced(filled, fresh), priced(theirs, fresh)], false],
      ["a buy that waits is judged by its own", [priced(waiting, fresh)], true],
      ["... and is not, for a while", [priced(waiting, old)], false],
      ["... nor when its price seems to come from well ahead: this clock was set back", [priced(waiting, -old)], false],
      ["... and is when it comes from a moment ahead: no two clocks agree", [priced(waiting, -60_000)], true],
    ] as [string, SpotOrderView[], boolean][]) {
      check(`watched, as drawn: ${what}`, isDrawnWatched("c", list, on, at) === watched);
      check("... and not at all while nobody is watching", !isDrawnWatched("c", list, { watching: false }, at));
    }
    check("watched, as drawn: one that is not in the list is not", !isDrawnWatched("nobody", [priced(waiting, fresh)], on, at));
  }

  // Only an order that can still act is drawn, newest first.
  const many = [
    toView(record({ id: "open-old", status: "open", createdAt: T + 10 })),
    toView(record({ id: "cancelled", status: "cancelled", createdAt: T + 60 })),
    toView(record({ id: "ready", status: "triggered", createdAt: T + 30 })),
    toView(record({ id: "filled", status: "filled", createdAt: T + 70 })),
    toView(record({ id: "filling", status: "filling", createdAt: T + 20 })),
    toView(record({ id: "expired", status: "expired", createdAt: T + 80 })),
    toView(record({ id: "failed", status: "failed", createdAt: T + 90 })),
    toView(record({ id: "open-new", status: "open", createdAt: T + 40 })),
  ];
  const before = show(many);
  const drawn = chartOrders(many);
  check("waiting, ready and filling orders are drawn; ended ones are not", eq(drawn.map((o) => o.id).sort(), ["filling", "open-new", "open-old", "ready"]), drawn.map((o) => o.id).join());
  check("newest first", eq(drawn.map((o) => o.id), ["open-new", "ready", "filling", "open-old"]), drawn.map((o) => o.id).join());
  check("the list it was given is left in its own order", show(many) === before);
  check("no orders: nothing to draw", chartOrders([]).length === 0);
  for (const status of ORDER_STATUSES) {
    const live = status === "open" || status === "triggered" || status === "filling";
    check(`a ${status} order is ${live ? "" : "not "}drawn`, chartOrders([toView(record({ status }))]).length === (live ? 1 : 0));
  }
}

// ─────────────────────────── One shape, proved by the compiler ───────────────────────────
// The page's hook is fed `ChartOrder`s where it used to hold its own
// `TokenOrder`s. view.ts keeps the shape by hand and does not import it (the
// phone's folder belongs to its own session), so THIS is where the two are
// held together. Each of the lines below is refused by `tsc` if the shapes
// part: a field added to one side, taken from the other, renamed, or given a
// different type.

/** Exactly the same type, not merely each fitting the other (which an extra
 *  optional field would still pass). */
type Same<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;

/** All of a `ChartOrder` that the phone's own has: what a held buy says besides
 *  is this side's. */
type OfThePhone = Omit<ChartOrder, "held">;
const sameShape: Same<{ [K in keyof OfThePhone]: OfThePhone[K] }, { [K in keyof TokenOrder]: TokenOrder[K] }> = true;
const sameFieldNames: Same<Exclude<keyof ChartOrder, "held">, keyof TokenOrder> = true;
const sameKinds: Same<ChartOrder["kind"], TokenOrder["kind"]> = true;
/** The server's order where the phone's is wanted ... */
function asPhoneOrder(order: ChartOrder): TokenOrder {
  return order;
}
/** ... and the phone's where the server's is. */
function asChartOrder(order: TokenOrder): ChartOrder {
  return order;
}
/** A list of one is a list of the other, so the hook's state needs no map. */
function asPhoneOrders(orders: ChartOrder[]): TokenOrder[] {
  return orders;
}

{
  const drawn = toChartOrder(toView(record({ id: "x", kind: "limit-buy", levelUsd: 5, sizeUsd: 10, sizePct: null, createdAt: 7 })));
  const there = asPhoneOrder(drawn);
  const back = asChartOrder(there);
  check("the compiler holds the chart's order and the phone's to one shape", sameShape && sameFieldNames && sameKinds);
  check("and an order survives the trip across and back untouched", there === drawn && back === drawn && eq(asPhoneOrders([drawn]), [{ id: "x", kind: "limit-buy", priceUsd: 5, usd: 10, pct: null, at: 7 }]));
}

console.log(`view: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
