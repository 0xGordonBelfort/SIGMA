// Self-check for what a placement must be (rules.ts), and for the one rule the
// server shares with the phone chart: which side of the price a level may
// stand on.
// Run:
//   npx tsx src/lib/orders/rules.check.ts
// Pure: fetches nothing, stores nothing.
import { isDeepStrictEqual } from "node:util";
import { levelProblem } from "@/components/token/phone/orderMath";
import {
  LIMIT_ORDER_LASTS_MS,
  MAX_LEVEL_USD,
  MAX_ORDER_USD,
  MAX_STOP_LOSS_PCT,
  MAX_TAKE_PROFIT_PCT,
  MIN_LEVEL_USD,
  MIN_ORDER_USD,
  MIN_STOP_LOSS_PCT,
  MIN_TAKE_PROFIT_PCT,
  SWAPS_AT_ONCE,
} from "./constants";
import { EXIT_COPY, SIZE_COPY, WALLET_NOT_YOURS, refusal } from "./copy";
import { exitLevel } from "./exits";
import { askedAgain, asksForExits, asksForSameExits, asksForSize, changedSince, type CheckedPlacement, checkPlacement, checkSide, MAX_EXPIRY_AHEAD_MS, MIN_EXPIRY_AHEAD_MS, readAsset, readKind, sideProblem, walletOn } from "./rules";
import { ORDER_KINDS, ORDER_SIDE, ORDER_WAITS_ABOVE, type OrderAssetKind, type OrderKind, type OrderRecord, type OrderRefusalCode } from "./types";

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
const NOW = 1_800_000_000_000;

const ASSET = { chain: "solana", address: "Mint1111111111111111111111111111111111111111" };
const KEY = "place-0001";

type Body = Record<string, unknown>;
const WALLET = "WaL1et1111111111111111111111111111111111111";
const EVM_WALLET = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const buy = (over: Body = {}): Body => ({ asset: ASSET, kind: "limit-buy", levelUsd: 90, sizeUsd: 25, wallet: WALLET, idempotencyKey: KEY, ...over });
const sell = (over: Body = {}): Body => ({ asset: ASSET, kind: "limit-sell", levelUsd: 110, sizePct: 25, wallet: WALLET, idempotencyKey: KEY, ...over });
const exit = (kind: "take-profit" | "stop-loss", over: Body = {}): Body => ({ asset: ASSET, kind, levelUsd: kind === "take-profit" ? 150 : 80, wallet: WALLET, idempotencyKey: KEY, ...over });
/** A body with one field taken out, not set to null. */
const without = (body: Body, field: string): Body => {
  const rest = { ...body };
  delete rest[field];
  return rest;
};

/** The placement is kept, and (where given) exactly these fields of it. */
function kept(name: string, body: unknown, want: Partial<CheckedPlacement> = {}, assetKind: OrderAssetKind = "launch") {
  const r = checkPlacement(body, assetKind, NOW);
  if (!r.ok) return check(name, false, `refused: ${r.refusal.code} ${r.refusal.message}`);
  const value = r.value as unknown as Record<string, unknown>;
  const off = Object.entries(want).filter(([k, v]) => !Object.is(value[k], v) && !eq(value[k], v));
  check(name, off.length === 0, `kept ${show(Object.fromEntries(off.map(([k]) => [k, value[k]])))}, want ${show(Object.fromEntries(off))}`);
}

/** The placement is refused with this code (and this sentence, where given). */
function refused(name: string, body: unknown, code: OrderRefusalCode, message?: string, assetKind: OrderAssetKind = "launch") {
  const r = checkPlacement(body, assetKind, NOW);
  if (r.ok) return check(name, false, `kept: ${show(r.value)}`);
  check(
    name,
    // What a request says wrongly is a 400. A wallet that is not there yet is
    // no fault of the request's: the same one is right a moment later.
    r.refusal.code === code && (message === undefined || r.refusal.message === message) && r.refusal.status === (code === "NO_WALLET" || code === "WALLET_NOT_LINKED" ? 409 : 400),
    `${r.refusal.code} (${r.refusal.status}) "${r.refusal.message}"`
  );
}

// ─────────────────────────── Reading the asset and the kind ───────────────────────────
{
  check("the asset a request names", eq(readAsset({ asset: { chain: "solana", address: "Mint1" } }), { chain: "solana", address: "Mint1" }));
  check("... with the spaces around it taken off", eq(readAsset({ asset: { chain: "  solana ", address: "\tMint1\n" } }), { chain: "solana", address: "Mint1" }));
  check("... and nothing else of it carried along", eq(readAsset({ asset: { chain: "solana", address: "Mint1", label: "FAKE", decimals: 6 } }), { chain: "solana", address: "Mint1" }));
  check("a chain of 32 characters and an address of 128 are the longest read", readAsset({ asset: { chain: "c".repeat(32), address: "a".repeat(128) } }) !== null);
  check("one more of either is not read", readAsset({ asset: { chain: "c".repeat(33), address: "a" } }) === null && readAsset({ asset: { chain: "c", address: "a".repeat(129) } }) === null);
  check("... measured after the spaces are off", readAsset({ asset: { chain: ` ${"c".repeat(32)} `, address: ` ${"a".repeat(128)} ` } }) !== null);
  const junk: [string, unknown][] = [
    ["nothing", null],
    ["undefined", undefined],
    ["a number", 42],
    ["text", "solana:Mint1"],
    ["a list", []],
    ["no asset", {}],
    ["an asset of null", { asset: null }],
    ["an asset that is text", { asset: "solana:Mint1" }],
    ["an asset that is a list", { asset: ["solana", "Mint1"] }],
    ["no chain", { asset: { address: "Mint1" } }],
    ["no address", { asset: { chain: "solana" } }],
    ["a chain that is a number", { asset: { chain: 1, address: "Mint1" } }],
    ["an address that is a number", { asset: { chain: "solana", address: 1 } }],
    ["an empty chain", { asset: { chain: "", address: "Mint1" } }],
    ["an empty address", { asset: { chain: "solana", address: "" } }],
    ["a chain of spaces", { asset: { chain: "   ", address: "Mint1" } }],
    ["an address of spaces", { asset: { chain: "solana", address: "  " } }],
  ];
  for (const [what, body] of junk) check(`no asset is read from ${what}`, readAsset(body) === null, show(readAsset(body)));

  for (const kind of ORDER_KINDS) check(`the kind "${kind}" is read`, readKind({ kind }) === kind);
  const notKinds: [string, unknown][] = [
    ["no body", null],
    ["text", "limit-buy"],
    ["no kind", {}],
    ["a kind in other letters", { kind: "Limit-Buy" }],
    ["a kind with a space", { kind: "limit-buy " }],
    ["the phone's name for it", { kind: "Limit buy" }],
    ["a kind nobody has", { kind: "trailing-stop" }],
    ["a kind that is a number", { kind: 0 }],
    ["a kind that is a list", { kind: ["limit-buy"] }],
    ["a name every object has", { kind: "constructor" }],
  ];
  for (const [what, body] of notKinds) check(`no kind is read from ${what}`, readKind(body) === null, String(readKind(body)));

  for (const kind of ORDER_KINDS) check(`${kind} ${ORDER_SIDE[kind] === "sell" ? "sells" : "buys"}`, (ORDER_SIDE[kind] === "sell") === (kind !== "limit-buy"));
}

// ─────────────────────────── A whole placement, each kind ───────────────────────────
{
  const r = checkPlacement(buy(), "launch", NOW);
  check(
    "a limit buy: every figure in its kept form",
    r.ok &&
      eq(r.value, {
        asset: ASSET,
        kind: "limit-buy",
        levelUsd: 90,
        seenPriceUsd: null,
        sizeUsd: 25,
        sizePct: null,
        tpPct: null,
        slPct: null,
        wallet: WALLET,
        coin: null,
        expiresAt: NOW + LIMIT_ORDER_LASTS_MS,
        replaces: null,
        sentAt: null,
        askedAt: null,
        idempotencyKey: KEY,
      } satisfies CheckedPlacement),
    show(r)
  );
  const s = checkPlacement(sell(), "launch", NOW);
  check(
    "a limit sell by share",
    s.ok &&
      eq(s.value, {
        asset: ASSET,
        kind: "limit-sell",
        levelUsd: 110,
        seenPriceUsd: null,
        sizeUsd: null,
        sizePct: 25,
        tpPct: null,
        slPct: null,
        wallet: WALLET,
        coin: null,
        expiresAt: NOW + LIMIT_ORDER_LASTS_MS,
        replaces: null,
        sentAt: null,
        askedAt: null,
        idempotencyKey: KEY,
      } satisfies CheckedPlacement),
    show(s)
  );

  // What its page says of the swaps that it was asked for: base units, as text.
  const key = "cm0000000000000000000swap";
  const says = (came: unknown, left: unknown = []) => ({ coin: { came, left } });
  kept("a page that can swap says so", buy(says([])), { coin: { came: [], left: [] } });
  kept("... what came of a swap, and of which it cannot say that yet", buy(says([{ key, units: "160000000" }, { key: "other_swap-1", units: "0" }], ["cm00000001"])), {
    coin: { came: [{ key, units: 160_000_000n }, { key: "other_swap-1", units: 0n }], left: ["cm00000001"] },
  });
  kept("... and no more than that of either", buy({ coin: { came: [{ key, units: "7", back: true }], left: [], rest: "9" } }), { coin: { came: [{ key, units: 7n }], left: [] } });
  for (const coin of [null, undefined]) kept("one that cannot swap says nothing", buy({ coin }), { coin: null });
  kept("a sell needs its network fee of it", sell(says([{ key, units: "1000" }])), { coin: { came: [{ key, units: 1_000n }], left: [] } });
  kept("a stock is paid for in dollars, and its page says as much", buy(says([])), { coin: { came: [], left: [] } }, "stock");
  const many = (n: number) => Array(n).fill(0);
  kept("so many at once", buy(says(many(SWAPS_AT_ONCE).map(() => ({ key, units: "1" })), many(SWAPS_AT_ONCE).map(() => key))), { coin: { came: many(SWAPS_AT_ONCE).map(() => ({ key, units: 1n })), left: many(SWAPS_AT_ONCE).map(() => key) } });
  refused("... and no more", buy(says(many(SWAPS_AT_ONCE + 1).map(() => ({ key, units: "1" })))), "INVALID_BODY");
  refused("... nor more of the others", buy(says([], many(SWAPS_AT_ONCE + 1).map(() => key))), "INVALID_BODY");
  for (const [what, units] of [
    ["a number", 160_000_000],
    ["less than nothing", "-1"],
    ["a part of a unit", "1.5"],
    ["words", "all"],
    ["nothing at all", ""],
    ["more digits than any coin has", "1".repeat(31)],
    ["nothing", undefined],
  ] as const) {
    refused(`so many units that are ${what}`, buy(says([{ key, units: "5" }, { key, units }])), "INVALID_BODY");
  }
  for (const odd of ["short", "a".repeat(65), "with a space in it", "../../../etc/passwd", "", 7, null, undefined, { key }]) {
    refused(`a swap that is called ${show(odd)}`, buy(says([{ key: odd, units: "5" }])), "INVALID_BODY");
    refused(`... or one of which nobody can say more`, buy(says([], [key, odd])), "INVALID_BODY");
  }
  for (const coin of ["all of it", 7, [], {}, { came: [] }, { left: [] }, { came: {}, left: [] }, { came: [], left: key }, { came: [null], left: [] }, { came: ["5"], left: [] }]) refused(`words that cannot be read: ${show(coin)}`, buy({ coin }), "INVALID_BODY");
  kept("a limit sell by dollars", sell({ sizePct: undefined, sizeUsd: 250 }), { sizeUsd: 250, sizePct: null });
  kept("a take profit sells all of it unless less is asked", exit("take-profit"), { kind: "take-profit", sizeUsd: null, sizePct: 100, levelUsd: 150 });
  kept("a stop loss sells all of it unless less is asked", exit("stop-loss"), { kind: "stop-loss", sizeUsd: null, sizePct: 100, levelUsd: 80 });
  kept("a stop loss on half", exit("stop-loss", { sizePct: 50 }), { sizePct: 50, sizeUsd: null });

  // What a request carries beyond the placement is not carried into it.
  const extra = checkPlacement(
    buy({ userId: "someone-else", status: "filled", label: "FAKE", priceUsd: 1, linkId: "x", executor: "auto", parentId: "someone-elses-buy", sizeTokens: 1e9, putAwayAt: 1, slippageBps: 9_999, fillTokens: 1, payMostRaw: "9", swappedRaw: "9", bookedAt: 1, filledAway: true }),
    "launch",
    NOW
  );
  check(
    "fields a placement does not have are not kept",
    extra.ok && eq(Object.keys(extra.value).sort(), ["askedAt", "asset", "coin", "expiresAt", "idempotencyKey", "kind", "levelUsd", "replaces", "seenPriceUsd", "sentAt", "sizePct", "sizeUsd", "slPct", "tpPct", "wallet"]),
    extra.ok ? Object.keys(extra.value).join() : ""
  );

  // The body is read, never changed.
  const body = Object.freeze(buy({ asset: Object.freeze({ ...ASSET }) }));
  const before = show(body);
  checkPlacement(body, "launch", NOW);
  check("the request is left as it came", show(body) === before);
}

// ─────────────────────────── Junk ───────────────────────────
{
  for (const [what, body] of [
    ["nothing", null],
    ["undefined", undefined],
    ["zero", 0],
    ["a number", 42],
    ["text", '{"kind":"limit-buy"}'],
    ["true", true],
  ] as [string, unknown][]) {
    refused(`a body that is ${what} cannot be read`, body, "INVALID_BODY");
  }
  refused("a list is not an order", [], "INVALID_ASSET");
  refused("an empty body names no asset", {}, "INVALID_ASSET");

  refused("no asset", without(buy(), "asset"), "INVALID_ASSET");
  refused("an asset of null", buy({ asset: null }), "INVALID_ASSET");
  refused("an asset that is text", buy({ asset: "solana:Mint1" }), "INVALID_ASSET");
  refused("an asset with no chain", buy({ asset: { address: "Mint1" } }), "INVALID_ASSET");
  refused("an asset with no address", buy({ asset: { chain: "solana" } }), "INVALID_ASSET");
  refused("an asset whose chain is a number", buy({ asset: { chain: 7, address: "Mint1" } }), "INVALID_ASSET");
  refused("an asset whose address is a number", buy({ asset: { chain: "solana", address: 7 } }), "INVALID_ASSET");
  refused("an empty chain", buy({ asset: { chain: "", address: "Mint1" } }), "INVALID_ASSET");
  refused("an empty address", buy({ asset: { chain: "solana", address: "" } }), "INVALID_ASSET");
  refused("a chain of 33 characters", buy({ asset: { chain: "c".repeat(33), address: "Mint1" } }), "INVALID_ASSET");
  refused("an address of 129 characters", buy({ asset: { chain: "solana", address: "a".repeat(129) } }), "INVALID_ASSET");
  kept("a chain of 32 and an address of 128", buy({ asset: { chain: "c".repeat(32), address: "a".repeat(128) } }), {}, "stock");

  refused("no kind", without(buy(), "kind"), "INVALID_KIND");
  refused("a kind nobody has", buy({ kind: "trailing-stop" }), "INVALID_KIND");
  refused("a kind in other letters", buy({ kind: "LIMIT-BUY" }), "INVALID_KIND");
  refused("a kind that is a number", buy({ kind: 1 }), "INVALID_KIND");
  refused("a kind that is a list", buy({ kind: ["limit-buy"] }), "INVALID_KIND");
}

// ─────────────────────────── The level ───────────────────────────
{
  refused("no level", without(buy(), "levelUsd"), "INVALID_LEVEL");
  refused("a level of null", buy({ levelUsd: null }), "INVALID_LEVEL");
  refused("a level that is text", buy({ levelUsd: "90" }), "INVALID_LEVEL");
  refused("a level that is not a number", buy({ levelUsd: Number.NaN }), "INVALID_LEVEL");
  refused("a level without end", buy({ levelUsd: Number.POSITIVE_INFINITY }), "INVALID_LEVEL");
  refused("a level of zero", buy({ levelUsd: 0 }), "INVALID_LEVEL");
  refused("a level under zero", buy({ levelUsd: -90 }), "INVALID_LEVEL");

  kept("the smallest level, exactly", buy({ levelUsd: MIN_LEVEL_USD }), { levelUsd: MIN_LEVEL_USD });
  // The bounds are judged on the level as its column will KEEP it (eighteen
  // places), so the smallest level is the smallest the column can tell apart
  // from the one under it: 0.000000000001, and the last figure under it is
  // 0.000000000000999999.
  refused("the last figure the column keeps under the smallest level", buy({ levelUsd: 0.000000000000999999 }), "INVALID_LEVEL");
  refused("... and anything that is kept as it", buy({ levelUsd: 9.999994e-13 }), "INVALID_LEVEL");
  kept("a figure so near the smallest level that the column keeps it AS the smallest level", buy({ levelUsd: MIN_LEVEL_USD * (1 - 1e-9) }), { levelUsd: MIN_LEVEL_USD });
  refused("half the smallest level", buy({ levelUsd: MIN_LEVEL_USD / 2 }), "INVALID_LEVEL");
  refused("a level too small for the column to keep at all", buy({ levelUsd: 1e-19 }), "INVALID_LEVEL");
  // The largest is the first figure the column cannot keep, so it is itself
  // refused: the level must be UNDER it.
  refused("the ceiling itself", buy({ levelUsd: MAX_LEVEL_USD }), "INVALID_LEVEL");
  refused("a dollar over the ceiling", buy({ levelUsd: MAX_LEVEL_USD + 1 }), "INVALID_LEVEL");
  kept("a dollar under the ceiling", buy({ levelUsd: MAX_LEVEL_USD - 1 }), { levelUsd: MAX_LEVEL_USD - 1 });
  kept("a cent under the ceiling", buy({ levelUsd: MAX_LEVEL_USD - 0.01 }), { levelUsd: MAX_LEVEL_USD - 0.01 });

  // A level is kept as it was given, wherever the column can hold it: a
  // sub-cent one is not rounded into another order.
  for (const level of [0.00000031, 0.000042, 0.1 + 0.2, 1400.123456789, 99_999.5, 0.000000000001234568, 12_345.678901234567]) {
    kept(`a level of ${level} is kept as it is`, buy({ levelUsd: level }), { levelUsd: level });
  }
  // ... and where it cannot (more than eighteen places), what is checked and
  // handed on is the level the column WILL keep, not the one that was typed:
  // the side of the price it is judged on is then the side it is stored on.
  kept("a level with more places than its column is kept to the column's eighteen", buy({ levelUsd: 1.23456789012345e-12 }), { levelUsd: 0.000000000001234568 });
  kept("... rounded to the nearest, not cut", buy({ levelUsd: 0.0000000000012345674 }), { levelUsd: 0.000000000001234567 });
  kept("... upward too", buy({ levelUsd: 0.0000000000012345676 }), { levelUsd: 0.000000000001234568 });
  const keptForms = [1e-12, 3.1e-7, 0.5, 1, 99.99, 1400.5, 15_000, 1e9, MAX_LEVEL_USD - 1].map((level) => {
    const r = checkPlacement(buy({ levelUsd: level }), "launch", NOW);
    return r.ok ? r.value.levelUsd === level && Number(r.value.levelUsd.toFixed(18)) === r.value.levelUsd : false;
  });
  check("a kept level is always one the column holds exactly: keeping it again changes nothing", keptForms.every(Boolean), show(keptForms));
  for (const kind of ORDER_KINDS) {
    const body = kind === "limit-buy" ? buy() : kind === "limit-sell" ? sell() : exit(kind);
    refused(`${kind}: a level of zero is refused whatever the kind`, { ...body, levelUsd: 0 }, "INVALID_LEVEL");
  }
}

// ─────────────────────────── The size, by kind ───────────────────────────
{
  const GENERIC = refusal("INVALID_SIZE").message;

  // A limit buy spends dollars, and nothing else.
  refused("a buy with no size", without(buy(), "sizeUsd"), "INVALID_SIZE", SIZE_COPY.buyNeedsDollars);
  refused("a buy with a size of null", buy({ sizeUsd: null }), "INVALID_SIZE", SIZE_COPY.buyNeedsDollars);
  refused("a buy sized as a share", buy({ sizeUsd: undefined, sizePct: 50 }), "INVALID_SIZE", SIZE_COPY.buyNeedsDollars);
  refused("a buy sized both ways", buy({ sizePct: 50 }), "INVALID_SIZE", SIZE_COPY.buyNeedsDollars);
  kept("a buy whose share is null: not given", buy({ sizePct: null }), { sizeUsd: 25, sizePct: null });
  refused("a buy whose dollars are text", buy({ sizeUsd: "25" }), "INVALID_SIZE", GENERIC);
  refused("a buy whose dollars are not a number", buy({ sizeUsd: Number.NaN }), "INVALID_SIZE", GENERIC);
  refused("a buy without end", buy({ sizeUsd: Number.POSITIVE_INFINITY }), "INVALID_SIZE", GENERIC);
  refused("a buy whose share is text", buy({ sizePct: "50" }), "INVALID_SIZE", GENERIC);

  kept("the smallest order, exactly", buy({ sizeUsd: MIN_ORDER_USD }), { sizeUsd: MIN_ORDER_USD });
  refused("a cent under the smallest order", buy({ sizeUsd: MIN_ORDER_USD - 0.01 }), "INVALID_SIZE", SIZE_COPY.tooSmall);
  refused("a buy of nothing", buy({ sizeUsd: 0 }), "INVALID_SIZE", SIZE_COPY.tooSmall);
  refused("a buy of less than nothing", buy({ sizeUsd: -25 }), "INVALID_SIZE", SIZE_COPY.tooSmall);
  kept("the largest order, exactly", buy({ sizeUsd: MAX_ORDER_USD }), { sizeUsd: MAX_ORDER_USD });
  refused("a cent over the largest order", buy({ sizeUsd: MAX_ORDER_USD + 0.01 }), "INVALID_SIZE", SIZE_COPY.tooLarge);
  refused("a buy of a million", buy({ sizeUsd: 1_000_000 }), "INVALID_SIZE", SIZE_COPY.tooLarge);
  check("the smallest order is said in dollars", MIN_ORDER_USD === 2 && SIZE_COPY.tooSmall === "The smallest order is $2.", SIZE_COPY.tooSmall);
  check("the largest order is said in dollars", SIZE_COPY.tooLarge === "The largest order is $15,000.", SIZE_COPY.tooLarge);

  // Dollars are kept to the millionth, and a bound is judged on what was
  // asked, never on what it would round to.
  kept("dollars are kept to the millionth", buy({ sizeUsd: 25.1234567 }), { sizeUsd: 25.123457 });
  kept("... and a figure that is already one is kept as it is", buy({ sizeUsd: 12.5 }), { sizeUsd: 12.5 });
  kept("a hair over the smallest order rounds down onto it", buy({ sizeUsd: MIN_ORDER_USD + 0.0000004 }), { sizeUsd: MIN_ORDER_USD });
  refused("a hair UNDER the smallest order is not rounded up into it", buy({ sizeUsd: MIN_ORDER_USD - 0.0000004 }), "INVALID_SIZE", SIZE_COPY.tooSmall);
  refused("a hair OVER the largest order is not rounded down into it", buy({ sizeUsd: MAX_ORDER_USD + 0.0000004 }), "INVALID_SIZE", SIZE_COPY.tooLarge);

  // A stock's bounds are the same.
  kept("the smallest order is the same on a stock", buy({ sizeUsd: MIN_ORDER_USD }), { sizeUsd: MIN_ORDER_USD }, "stock");
  refused("... and a cent under it is refused there too", buy({ sizeUsd: MIN_ORDER_USD - 0.01 }), "INVALID_SIZE", SIZE_COPY.tooSmall, "stock");
  kept("the largest order is the same on a stock", buy({ sizeUsd: MAX_ORDER_USD }), { sizeUsd: MAX_ORDER_USD }, "stock");
  refused("... and a cent over it is refused there too", buy({ sizeUsd: MAX_ORDER_USD + 0.01 }), "INVALID_SIZE", SIZE_COPY.tooLarge, "stock");

  // A limit sell: dollars or a share, exactly one of them.
  refused("a sell with no size", without(sell(), "sizePct"), "INVALID_SIZE", SIZE_COPY.sellNeedsOne);
  refused("a sell sized both ways", sell({ sizeUsd: 250 }), "INVALID_SIZE", SIZE_COPY.sellNeedsOne);
  refused("a sell with both sizes null", sell({ sizeUsd: null, sizePct: null }), "INVALID_SIZE", SIZE_COPY.sellNeedsOne);
  kept("a sell in dollars with its share null", sell({ sizeUsd: 250, sizePct: null }), { sizeUsd: 250, sizePct: null });
  kept("a sell by share with its dollars null", sell({ sizeUsd: null }), { sizeUsd: null, sizePct: 25 });
  kept("a sell in dollars at the smallest order", sell({ sizePct: undefined, sizeUsd: MIN_ORDER_USD }), { sizeUsd: MIN_ORDER_USD });
  refused("a sell in dollars a cent under it", sell({ sizePct: undefined, sizeUsd: MIN_ORDER_USD - 0.01 }), "INVALID_SIZE", SIZE_COPY.tooSmall);
  kept("... and all that is held is a share, whatever it is worth", sell({ sizePct: 100 }), { sizeUsd: null, sizePct: 100 });
  kept("a sell in dollars at the largest order", sell({ sizePct: undefined, sizeUsd: MAX_ORDER_USD }), { sizeUsd: MAX_ORDER_USD });
  refused("a sell in dollars a cent over it", sell({ sizePct: undefined, sizeUsd: MAX_ORDER_USD + 0.01 }), "INVALID_SIZE", SIZE_COPY.tooLarge);
  refused("a sell whose dollars are text", sell({ sizePct: undefined, sizeUsd: "250" }), "INVALID_SIZE", GENERIC);
  refused("a sell whose share is text", sell({ sizePct: "25" }), "INVALID_SIZE", GENERIC);
  refused("a sell whose share is not a number", sell({ sizePct: Number.NaN }), "INVALID_SIZE", GENERIC);

  // A share: a whole percent from 1 to 100, refused otherwise and never
  // rounded. The engines sell whole percents, so a share kept with a fraction
  // would sell something other than what the order says.
  const shares: [string, (pct: unknown) => Body][] = [
    ["a limit sell", (pct) => sell({ sizePct: pct })],
    ["a take profit", (pct) => exit("take-profit", { sizePct: pct })],
    ["a stop loss", (pct) => exit("stop-loss", { sizePct: pct })],
  ];
  for (const [what, make] of shares) {
    kept(`${what} of all of it`, make(100), { sizePct: 100, sizeUsd: null });
    refused(`${what} of a hundredth over all of it`, make(100.01), "INVALID_SIZE", SIZE_COPY.badShare);
    refused(`${what} of twice all of it`, make(200), "INVALID_SIZE", SIZE_COPY.badShare);
    refused(`${what} of nothing`, make(0), "INVALID_SIZE", SIZE_COPY.badShare);
    refused(`${what} of less than nothing`, make(-25), "INVALID_SIZE", SIZE_COPY.badShare);
    kept(`${what} of the smallest share`, make(1), { sizePct: 1 });
    refused(`${what} of under one percent`, make(0.4), "INVALID_SIZE", SIZE_COPY.badShare);
    refused(`${what} of a share the engines would round`, make(12.5), "INVALID_SIZE", SIZE_COPY.badShare);
    refused(`${what} of a third`, make(100 / 3), "INVALID_SIZE", SIZE_COPY.badShare);
    refused(`${what} of a hair under all of it`, make(99.999), "INVALID_SIZE", SIZE_COPY.badShare);
    for (const chip of [25, 50, 75, 100]) kept(`${what} at the chart's ${chip}% chip`, make(chip), { sizePct: chip });
    kept(`${what} of a quarter`, make(25), { sizePct: 25 });
  }

  // A take profit and a stop loss sell a share; dollars are not theirs.
  for (const kind of ["take-profit", "stop-loss"] as const) {
    refused(`${kind} sized in dollars`, exit(kind, { sizeUsd: 250 }), "INVALID_SIZE", SIZE_COPY.exitIsAShare);
    refused(`${kind} sized both ways`, exit(kind, { sizeUsd: 250, sizePct: 50 }), "INVALID_SIZE", SIZE_COPY.exitIsAShare);
    kept(`${kind} with both sizes null is all of it`, exit(kind, { sizeUsd: null, sizePct: null }), { sizePct: 100, sizeUsd: null });
    refused(`${kind} whose share is text`, exit(kind, { sizePct: "50" }), "INVALID_SIZE", GENERIC);
  }

  // What the column's own rule asks (prisma/sql, "the size fits the kind"),
  // over everything kept above: a buy has dollars and no share, a limit sell
  // exactly one, a take profit and a stop a share and no dollars.
  const fits = (kind: OrderKind, v: CheckedPlacement) =>
    kind === "limit-buy"
      ? v.sizeUsd !== null && v.sizePct === null
      : kind === "limit-sell"
        ? (v.sizeUsd === null) !== (v.sizePct === null)
        : v.sizeUsd === null && v.sizePct !== null;
  const sized: Body[] = [
    buy(),
    buy({ sizeUsd: MAX_ORDER_USD }),
    sell(),
    sell({ sizePct: undefined, sizeUsd: 250 }),
    exit("take-profit"),
    exit("take-profit", { sizePct: 10 }),
    exit("stop-loss"),
    exit("stop-loss", { sizePct: 1 }),
  ];
  check(
    "every kept placement is sized the one way its kind allows",
    sized.every((body) => {
      const r = checkPlacement(body, "launch", NOW);
      return r.ok && fits(r.value.kind, r.value) && (r.value.sizeUsd === null || r.value.sizeUsd > 0) && (r.value.sizePct === null || (r.value.sizePct > 0 && r.value.sizePct <= 100));
    })
  );
}

// ─────────────────────────── Slippage ───────────────────────────
{
  kept("what the chart showed, where the page says", buy({ seenPriceUsd: 101.5 }), { seenPriceUsd: 101.5 });
  for (const none of [undefined, null]) kept(`... and nothing where it does not (${none})`, buy({ seenPriceUsd: none }), { seenPriceUsd: null });
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "101", true, {}]) refused(`a chart cannot have shown ${String(bad)}`, buy({ seenPriceUsd: bad }), "INVALID_BODY");

  // Whether that was too long ago is the service's to say, by its own clock.
  for (const sentAt of [NOW, NOW - 60_000, NOW + 60_000, 0]) kept(`when it was sent, where the page says (${sentAt})`, buy({ sentAt }), { sentAt });
  for (const none of [undefined, null]) kept(`... and nothing where it does not (${none})`, buy({ sentAt: none }), { sentAt: null });
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "just now", "1766700000000", true, {}]) refused(`it cannot have been sent at ${String(bad)}`, buy({ sentAt: bad }), "INVALID_BODY");
  for (const askedAt of [NOW, NOW - 60_000, NOW + 60_000, 0]) kept(`when its owner asked for it, where the page says (${askedAt})`, buy({ askedAt, sentAt: NOW }), { askedAt, sentAt: NOW });
  for (const none of [undefined, null]) kept(`... and nothing where it does not (${none})`, buy({ askedAt: none, sentAt: NOW }), { askedAt: null, sentAt: NOW });
  for (const bad of [Number.NaN, Number.NEGATIVE_INFINITY, "just now", "1766700000000", true, []]) refused(`nobody asked for it at ${String(bad)}`, buy({ askedAt: bad }), "INVALID_BODY");

  // Sigma sets what an order may slip by. A request that names a figure is read
  // as if it had not, whatever it named.
  for (const slippageBps of [0, 1, 500, 10_000, -1, "1%", null, {}]) {
    const r = checkPlacement(buy({ slippageBps }), "launch", NOW);
    check(`what a request says of slippage is not heard (${show(slippageBps)})`, r.ok && !("slippageBps" in r.value) && eq(r, checkPlacement(buy(), "launch", NOW)));
  }

  // The wallet it is for. A launch needs one: it pays, or holds what is sold.
  kept("the wallet its page trades with", buy(), { wallet: WALLET });
  kept("... without the spaces round it", buy({ wallet: `  ${WALLET} ` }), { wallet: WALLET });
  for (const none of [undefined, null, "", "   ", 7, {}, [WALLET]]) refused(`no wallet named (${show(none)})`, buy({ wallet: none }), "NO_WALLET");
  refused("no wallet at all", without(buy(), "wallet"), "NO_WALLET");
  for (const kind of ["take-profit", "stop-loss"] as const) refused(`a ${kind} needs one too`, exit(kind, { wallet: null }), "NO_WALLET");
  for (const bad of ["not-an-address", EVM_WALLET, `${WALLET}${WALLET}`, "0OIl1111111111111111111111111111111111111111"]) {
    const r = checkPlacement(buy({ wallet: bad }), "launch", NOW);
    check(`what is no address on this chain is nobody's wallet (${bad.slice(0, 14)})`, !r.ok && r.refusal.code === "WALLET_NOT_LINKED" && r.refusal.message === WALLET_NOT_YOURS, show(r));
  }
  const rh = { chain: "robinhood", address: "0x2222222222222222222222222222222222222222" };
  kept("on Robinhood it is kept as the record spells it, in lower case", buy({ asset: rh, wallet: EVM_WALLET }), { wallet: EVM_WALLET.toLowerCase() });
  for (const bad of [WALLET, EVM_WALLET.slice(0, -1), `${EVM_WALLET}0`, EVM_WALLET.slice(2)]) refused(`no address there (${bad.slice(0, 14)})`, buy({ asset: rh, wallet: bad }), "WALLET_NOT_LINKED");
  check("the two kinds of address are told apart", walletOn("solana", WALLET) === WALLET && walletOn("solana", EVM_WALLET) === null && walletOn("robinhood", WALLET) === null && walletOn("robinhood", EVM_WALLET) === EVM_WALLET.toLowerCase());
  // A stock is paid for from the balance: which wallet is named there, if any,
  // says nothing.
  for (const wallet of [undefined, null, "", WALLET, EVM_WALLET, "nonsense"]) kept(`a stock is for no wallet (${show(wallet)})`, buy({ wallet, sizeUsd: 25 }), { wallet: null }, "stock");
}

// ─────────────────────────── The exits a limit buy carries ───────────────────────────
{
  const generic = refusal("INVALID_EXITS").message;
  kept("a buy that carries both", buy({ tpPct: 50, slPct: -20 }), { tpPct: 50, slPct: -20, levelUsd: 90, sizeUsd: 25, sizePct: null });
  kept("a take profit alone", buy({ tpPct: 50 }), { tpPct: 50, slPct: null });
  kept("a stop alone, the other given as null", buy({ tpPct: null, slPct: -20 }), { tpPct: null, slPct: -20 });
  kept("both given as null: none", buy({ tpPct: null, slPct: null }), { tpPct: null, slPct: null });
  // Every figure the phone's own drawer can send: 5 to 1000 and -5 to -90.
  let sent = 0;
  for (let pct = 5; pct <= 1000; pct += 5) {
    const r = checkPlacement(buy({ tpPct: pct, slPct: -Math.max(5, Math.min(90, pct)) }), "launch", NOW);
    if (r.ok && r.value.tpPct === pct && r.value.slPct === -Math.max(5, Math.min(90, pct))) sent += 1;
  }
  check("every gain the phone's drawer can set is kept as it was set", sent === 200, String(sent));

  kept("the smallest gain", buy({ tpPct: MIN_TAKE_PROFIT_PCT }), { tpPct: MIN_TAKE_PROFIT_PCT });
  kept("the largest gain", buy({ levelUsd: 1, tpPct: MAX_TAKE_PROFIT_PCT }), { tpPct: MAX_TAKE_PROFIT_PCT });
  kept("the deepest stop", buy({ slPct: MIN_STOP_LOSS_PCT }), { slPct: MIN_STOP_LOSS_PCT });
  kept("the nearest stop", buy({ slPct: MAX_STOP_LOSS_PCT }), { slPct: MAX_STOP_LOSS_PCT });
  kept("kept to the hundredth of a percent, as its column keeps it", buy({ tpPct: 12.3456, slPct: -7.891 }), { tpPct: 12.35, slPct: -7.89 });
  refused("a gain that is none, to the hundredth", buy({ tpPct: 0.004 }), "INVALID_EXITS", EXIT_COPY.badTakeProfit);
  refused("a loss that is none, to the hundredth", buy({ slPct: -0.004 }), "INVALID_EXITS", EXIT_COPY.badStopLoss);
  for (const [what, tpPct] of [
    ["no gain at all", 0],
    ["a loss", -5],
    ["over the largest", MAX_TAKE_PROFIT_PCT + 1],
    ["not a number", Number.NaN],
    ["without end", Number.POSITIVE_INFINITY],
    ["text", "50"],
    ["true", true],
    ["a list", [50]],
  ] as [string, unknown][]) {
    refused(`a take profit that is ${what}`, buy({ tpPct, slPct: -20 }), "INVALID_EXITS", EXIT_COPY.badTakeProfit);
  }
  for (const [what, slPct] of [
    ["no loss at all", 0],
    ["a gain", 5],
    ["all of it", -100],
    ["more than all of it", -150],
    ["not a number", Number.NaN],
    ["without end", Number.NEGATIVE_INFINITY],
    ["text", "-20"],
  ] as [string, unknown][]) {
    refused(`a stop that is ${what}`, buy({ tpPct: 50, slPct }), "INVALID_EXITS", EXIT_COPY.badStopLoss);
  }
  for (const [kind, body] of [
    ["limit-sell", sell({ tpPct: 50 })],
    ["take-profit", exit("take-profit", { slPct: -20 })],
    ["stop-loss", exit("stop-loss", { tpPct: 50, slPct: -20 })],
  ] as [string, Body][]) {
    refused(`a ${kind} carries none of its own`, body, "INVALID_EXITS", EXIT_COPY.buysOnly);
  }
  kept("a sell that names them as null asks for none", sell({ tpPct: null, slPct: null }), { tpPct: null, slPct: null });
  // Their levels are settled here, where they can still be refused: once the
  // buy has filled nothing may stand in their way.
  refused("a gain that would put its level past the largest there is", buy({ levelUsd: MAX_LEVEL_USD / 2, tpPct: 150 }), "INVALID_EXITS", generic);
  refused("a loss that would put its level under the least there is", buy({ levelUsd: MIN_LEVEL_USD, slPct: -50 }), "INVALID_EXITS", generic);
  kept("the least level with a gain on it", buy({ levelUsd: MIN_LEVEL_USD, tpPct: 5 }), { tpPct: 5 });
  // Each exit of every buy that is kept has a level that can be kept, on its
  // own side of the price bought at.
  let exits = 0;
  let wrong = "";
  for (const level of [MIN_LEVEL_USD, 3.1e-9, 0.000042, 0.31, 7.77, 90, 64_000, MAX_LEVEL_USD * 0.99]) {
    for (const tpPct of [null, 0.01, 5, 33.33, 1000, MAX_TAKE_PROFIT_PCT]) {
      for (const slPct of [null, -0.01, -5, -33.33, -90, -99.99]) {
        const r = checkPlacement(buy({ levelUsd: level, tpPct, slPct }), "launch", NOW);
        if (!r.ok) {
          if (r.refusal.code !== "INVALID_EXITS") wrong = `refused as ${r.refusal.code}`;
          continue;
        }
        for (const [pct, above] of [[r.value.tpPct, true], [r.value.slPct, false]] as const) {
          if (pct === null) continue;
          exits += 1;
          const at = exitLevel(r.value.levelUsd, pct);
          if (!(at >= MIN_LEVEL_USD) || !(at < MAX_LEVEL_USD) || (above ? !(at > r.value.levelUsd) : !(at < r.value.levelUsd))) wrong = `${level} ${pct} -> ${at}`;
        }
      }
    }
  }
  check("every exit of a buy that is kept has a level that can be kept, over it for a gain and under it for a loss", wrong === "" && exits > 250, `${wrong} (${exits})`);

  check("a body asks for exits when it gives either", asksForExits({ tpPct: 1 }) && asksForExits({ slPct: "x" }) && !asksForExits({}) && !asksForExits({ tpPct: null }) && !asksForExits(null) && !asksForExits("x"));
  const has = { tpPct: 12.35, slPct: -20 };
  check("sent again, it asks for the exits it was kept with", asksForSameExits({ tpPct: 12.3456, slPct: -20 }, has) && asksForSameExits({}, { tpPct: null, slPct: null }) && asksForSameExits({ tpPct: null, slPct: -20 }, { tpPct: null, slPct: -20 }));
  check(
    "other exits, or none, or some where none were kept, are another order",
    !asksForSameExits({ tpPct: 13, slPct: -20 }, has) && !asksForSameExits({ tpPct: 12.35 }, has) && !asksForSameExits({}, has) && !asksForSameExits({ tpPct: 5 }, { tpPct: null, slPct: null }) && !asksForSameExits({ tpPct: "12.35", slPct: -20 }, has) && !asksForSameExits(null, has)
  );
}

// ─────────────────────────── The end date ───────────────────────────
{
  // A limit order nobody ended ends by itself; a take profit and a stop loss
  // stand until they are taken down.
  for (const none of [{}, { expiresAt: null }]) {
    const how = "expiresAt" in none ? "an end date of null" : "no end date";
    kept(`${how}: a limit buy ends after its time`, buy(none), { expiresAt: NOW + LIMIT_ORDER_LASTS_MS });
    kept(`${how}: a limit sell too`, sell(none), { expiresAt: NOW + LIMIT_ORDER_LASTS_MS });
    kept(`${how}: a take profit is good until cancelled`, exit("take-profit", none), { expiresAt: null });
    kept(`${how}: a stop loss too`, exit("stop-loss", none), { expiresAt: null });
  }
  check("a limit order's own end is one that could be asked for", LIMIT_ORDER_LASTS_MS >= MIN_EXPIRY_AHEAD_MS && LIMIT_ORDER_LASTS_MS <= MAX_EXPIRY_AHEAD_MS);
  kept("a take profit with an end date keeps it", exit("take-profit", { expiresAt: NOW + 86_400_000 }), { expiresAt: NOW + 86_400_000 });
  kept("the soonest end date, exactly", buy({ expiresAt: NOW + MIN_EXPIRY_AHEAD_MS }), { expiresAt: NOW + MIN_EXPIRY_AHEAD_MS });
  refused("a millisecond sooner", buy({ expiresAt: NOW + MIN_EXPIRY_AHEAD_MS - 1 }), "INVALID_EXPIRY");
  refused("now", buy({ expiresAt: NOW }), "INVALID_EXPIRY");
  refused("the past", buy({ expiresAt: NOW - 86_400_000 }), "INVALID_EXPIRY");
  refused("zero", buy({ expiresAt: 0 }), "INVALID_EXPIRY");
  kept("the furthest end date, exactly", buy({ expiresAt: NOW + MAX_EXPIRY_AHEAD_MS }), { expiresAt: NOW + MAX_EXPIRY_AHEAD_MS });
  refused("a millisecond further", buy({ expiresAt: NOW + MAX_EXPIRY_AHEAD_MS + 1 }), "INVALID_EXPIRY");
  refused("ten years on", buy({ expiresAt: NOW + 10 * 366 * 86_400_000 }), "INVALID_EXPIRY");

  const dayOn = NOW + 86_400_000;
  kept("an end date written as a time", buy({ expiresAt: new Date(dayOn).toISOString() }), { expiresAt: dayOn });
  kept("the soonest end date, written as a time", buy({ expiresAt: new Date(NOW + MIN_EXPIRY_AHEAD_MS).toISOString() }), { expiresAt: NOW + MIN_EXPIRY_AHEAD_MS });
  refused("a time already past, written out", buy({ expiresAt: new Date(NOW - 1).toISOString() }), "INVALID_EXPIRY");
  refused("words that are not a time", buy({ expiresAt: "next tuesday" }), "INVALID_EXPIRY");
  refused("an empty time", buy({ expiresAt: "" }), "INVALID_EXPIRY");
  refused("milliseconds given as text", buy({ expiresAt: String(dayOn) }), "INVALID_EXPIRY");
  // Seconds where milliseconds are meant would be a date in 1970: refused as
  // the past, never kept as an order that ends at once.
  refused("seconds where milliseconds are meant", buy({ expiresAt: Math.floor(dayOn / 1000) }), "INVALID_EXPIRY");
  refused("a time that is not a number", buy({ expiresAt: Number.NaN }), "INVALID_EXPIRY");
  refused("a time without end", buy({ expiresAt: Number.POSITIVE_INFINITY }), "INVALID_EXPIRY");
  refused("a time that is true", buy({ expiresAt: true }), "INVALID_EXPIRY");
  refused("a time that is an object", buy({ expiresAt: { at: dayOn } }), "INVALID_EXPIRY");
  kept("a part of a millisecond is dropped", buy({ expiresAt: dayOn + 0.75 }), { expiresAt: dayOn });
  check("an end date can be asked for at all", MIN_EXPIRY_AHEAD_MS > 0 && MIN_EXPIRY_AHEAD_MS < MAX_EXPIRY_AHEAD_MS);
}

// ─────────────────────────── The order it takes the place of ───────────────────────────
{
  for (const kind of ORDER_KINDS) {
    const body = kind === "limit-buy" ? buy : kind === "limit-sell" ? sell : (over: Body) => exit(kind as "take-profit" | "stop-loss", over);
    kept(`${kind}: an order it names`, body({ replaces: "cmh3x0z9q0001ab12" }), { replaces: "cmh3x0z9q0001ab12" });
    kept(`${kind}: none`, body({ replaces: null }), { replaces: null });
  }
  kept("left out", buy({ replaces: undefined }), { replaces: null });
  kept("an id of 64 characters", buy({ replaces: "a".repeat(64) }), { replaces: "a".repeat(64) });
  kept("with the signs an id may have", buy({ replaces: "3f2b-8c1e_9" }), { replaces: "3f2b-8c1e_9" });
  for (const [what, id] of [
    ["empty", ""],
    ["of 65 characters", "a".repeat(65)],
    ["that is a number", 7],
    ["that is a list", ["cmh3x0z9q0001ab12"]],
    ["that is an object", { not: null }],
    ["with a space", "cmh3x 0z9q"],
    ["with a line break at its end", "cmh3x0z9q\n"],
    ["with a dot", "cmh3.x0z9q"],
  ] as [string, unknown][]) {
    refused(`the id of an order to replace, ${what}`, buy({ replaces: id }), "INVALID_BODY");
  }
}

// ─────────────────────────── The caller's key ───────────────────────────
{
  refused("no key", without(buy(), "idempotencyKey"), "INVALID_KEY");
  refused("a key of null", buy({ idempotencyKey: null }), "INVALID_KEY");
  refused("a key that is a number", buy({ idempotencyKey: 12345678 }), "INVALID_KEY");
  refused("a key of seven characters", buy({ idempotencyKey: "a".repeat(7) }), "INVALID_KEY");
  kept("a key of eight", buy({ idempotencyKey: "a".repeat(8) }), { idempotencyKey: "a".repeat(8) });
  kept("a key of 128", buy({ idempotencyKey: "a".repeat(128) }), { idempotencyKey: "a".repeat(128) });
  refused("a key of 129", buy({ idempotencyKey: "a".repeat(129) }), "INVALID_KEY");
  kept("letters, figures and _ . -", buy({ idempotencyKey: "Az09_.-Az09" }), { idempotencyKey: "Az09_.-Az09" });
  // No colon: the key is kept as `${account}:${key}`, and that join must
  // split one way only, or two accounts' keys could spell the same kept key.
  refused("a key with a colon", buy({ idempotencyKey: "x:abcdefgh" }), "INVALID_KEY");
  refused("a key that is all colons", buy({ idempotencyKey: "::::::::" }), "INVALID_KEY");
  kept("a key shaped like the ids the browser makes", buy({ idempotencyKey: "3f2b8c1e-9a4d-4e7f-8b21-5c6d7e8f9a0b" }));
  for (const [what, key] of [
    ["a space", "key 0000001"],
    ["a slash", "key/0000001"],
    ["a line break at its end", "key-0000001\n"],
    ["a line break inside", "key-0000\n0001"],
    ["a letter outside the alphabet", "kéy-0000001"],
    ["a quote", 'key-"0000001'],
    ["only spaces", "        "],
  ] as [string, string][]) {
    refused(`a key with ${what}`, buy({ idempotencyKey: key }), "INVALID_KEY");
  }
}

// ─────────────────────────── Which refusal comes first ───────────────────────────
{
  // A request wrong in everything is told about one thing, and always the
  // same one: the asset, then the kind, the level, what its chart showed, the
  // size, the exits it carries, the wallet, the end date, the order it takes the
  // place of, the key.
  const allWrong: Body = { asset: null, kind: "nope", levelUsd: -1, seenPriceUsd: -1, sentAt: "never", askedAt: "never", sizeUsd: -1, tpPct: -1, slPct: 1, wallet: "", expiresAt: 1, replaces: 1, idempotencyKey: "x" };
  const order: [string, unknown, OrderRefusalCode][] = [
    ["asset", ASSET, "INVALID_ASSET"],
    ["kind", "limit-buy", "INVALID_KIND"],
    ["levelUsd", 90, "INVALID_LEVEL"],
    ["seenPriceUsd", 100, "INVALID_BODY"],
    ["sentAt", NOW, "INVALID_BODY"],
    ["askedAt", NOW, "INVALID_BODY"],
    ["sizeUsd", 25, "INVALID_SIZE"],
    ["tpPct", 50, "INVALID_EXITS"],
    ["slPct", -20, "INVALID_EXITS"],
    ["wallet", WALLET, "NO_WALLET"],
    ["expiresAt", NOW + 86_400_000, "INVALID_EXPIRY"],
    ["replaces", "cmh3x0z9q0001ab12", "INVALID_BODY"],
    ["idempotencyKey", KEY, "INVALID_KEY"],
  ];
  const body = { ...allWrong };
  for (const [field, good, code] of order) {
    const r = checkPlacement(body, "launch", NOW);
    check(`with everything before it mended, ${field} is the one refused`, !r.ok && r.refusal.code === code, r.ok ? "kept" : r.refusal.code);
    body[field] = good;
  }
  check("and with all of them mended it is kept", checkPlacement(body, "launch", NOW).ok);
}

// ─────────────────────────── What its owner has asked for since ───────────────────────────
{
  // Two of a kind: the one that was asked for later is the later word, by
  // however little. (No two taps on one page are of one moment: client.ts
  // `tapTime`.)
  const at = (ms: number) => ({ askedAt: NOW + ms });
  check("one that was asked for later, by ten minutes or by a millisecond", askedAgain(at(-600_000), at(0)) && askedAgain(at(0), at(1)));
  check("... and not one of the same moment, nor an earlier one", [0, -1, -600_000].every((ms) => !askedAgain(at(0), at(ms))));
  check("so of two that are not of one moment, one is the later word, and never each", [1, 1_999, 600_000].every((ms) => askedAgain(at(0), at(ms)) && !askedAgain(at(ms), at(0))));

  // A limit order names one, whose place it is to take. That one has been
  // changed already, or taken down since; or it ended some other way.
  const named = (closeReason: OrderRecord["closeReason"], ms: number) => ({ closeReason, askedAt: NOW + ms });
  check("one that has been changed already has been, whichever was asked for first", [-600_000, 0, 600_000].every((ms) => changedSince(at(0), named("replaced", ms))));
  check("one that was taken down later than this was asked for", changedSince(at(0), named("user", 1)));
  check("... and not one that was taken down before, or just then", [0, -1, -600_000].every((ms) => !changedSince(at(0), named("user", ms))));
  check("one that stands, or ended by itself, says nothing of the kind", ([null, "expired", "partner-filled", "unconfirmed"] as const).every((why) => !changedSince(at(0), named(why, 600_000))));
}

// ─────────────────────────── The side of the price ───────────────────────────
{
  for (const kind of ORDER_KINDS) {
    const above = ORDER_WAITS_ABOVE[kind];
    const wrong = above ? "LEVEL_NOT_OVER_PRICE" : "LEVEL_NOT_UNDER_PRICE";
    check(`${kind}: stands on its own side of the price`, sideProblem(kind, above ? 110 : 90, 100) === null);
    check(`${kind}: does not stand on the other side`, sideProblem(kind, above ? 90 : 110, 100) === wrong);
    check(`${kind}: does not stand AT the price`, sideProblem(kind, 100, 100) === wrong);
    check(`${kind}: one step of a double on its own side stands`, sideProblem(kind, above ? 100.00000000000001 : 99.99999999999999, 100) === null);

    const ok = checkSide(kind, above ? 110 : 90, 100);
    check(`${kind}: no refusal for a level that may stand`, ok === null);
    const no = checkSide(kind, 100, 100);
    check(
      `${kind}: the refusal carries the price it was judged against, and nothing a caller cannot use`,
      !!no && eq(no, { code: wrong, status: 422, message: above ? "Set it over today's price" : "Set it under today's price", priceUsd: 100 }),
      show(no)
    );
    // A figure that is not a number never stands.
    check(`${kind}: a level that is not a number never stands`, sideProblem(kind, Number.NaN, 100) === wrong);
    check(`${kind}: nothing stands against a price that is not a number`, sideProblem(kind, 100, Number.NaN) === wrong);
  }
}

// ─────────────────────────── The same rule as the phone chart's ───────────────────────────
// The screen decides whether a level's button may be pressed (orderMath.ts
// `levelProblem`); the server decides whether the order is kept. If the two
// ever differed, a screen would offer a level the server refuses, or grey out
// one it would have kept. Compared here over a grid, a ring of near-ties and
// a seeded scatter: the same verdict, and the same sentence.
{
  let compared = 0;
  const mismatches: string[] = [];
  const compare = (kind: OrderKind, level: number, price: number) => {
    compared += 1;
    const server = sideProblem(kind, level, price);
    const screen = levelProblem(kind, level, price);
    const sentence = server === null ? null : refusal(server).message;
    const viaCheck = checkSide(kind, level, price);
    if ((server === null) !== (screen === null) || sentence !== screen || (viaCheck === null ? null : viaCheck.message) !== screen) {
      mismatches.push(`${kind} level ${level} price ${price}: server ${String(sentence)}, screen ${String(screen)}`);
    }
  };

  const grid = [
    MIN_LEVEL_USD, 5e-10, 0.00000031, 0.00000042, 0.000042, 0.01, 0.5, 0.999999, 0.9999999999999999, 1, 1.0000000000000002, 1.000001, 2, 99.99,
    100, 100.01, 1400, MAX_ORDER_USD, 99_999.5, 1e9, MAX_LEVEL_USD - 1,
  ];
  for (const kind of ORDER_KINDS) for (const level of grid) for (const price of grid) compare(kind, level, price);

  // Near-ties: the price, and the few doubles either side of it.
  const step = (x: number, n: number) => {
    const buf = new Float64Array([x]);
    const bits = new BigInt64Array(buf.buffer);
    bits[0] += BigInt(n);
    return buf[0];
  };
  for (const kind of ORDER_KINDS) {
    for (const price of [0.00000031, 0.1, 1, 3.14159, 100, 1400.5, 1e9]) {
      for (const n of [-3, -2, -1, 0, 1, 2, 3]) compare(kind, step(price, n), price);
    }
  }

  // A seeded scatter across twenty orders of magnitude, so a failure repeats.
  const SEED = 0x5ee0d;
  let state = SEED;
  const rand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < 4_000; i += 1) {
    const kind = ORDER_KINDS[Math.floor(rand() * ORDER_KINDS.length)];
    const price = 10 ** (rand() * 20 - 10);
    // Half of them close to the price, where the verdict turns.
    const level = rand() < 0.5 ? price * (1 + (rand() - 0.5) * 1e-6) : 10 ** (rand() * 20 - 10);
    compare(kind, level, price);
  }
  check(
    `the side rule gives the chart's own verdict and the chart's own sentence (${compared} cases)`,
    mismatches.length === 0,
    `seed ${SEED}: ${mismatches.slice(0, 3).join(" | ")}`
  );
  check("the comparison is not an empty one", compared > 5_000);

  // The two sentences themselves, as the chart's button says them.
  check("the refusal for a level that must go under is the chart's sentence", refusal("LEVEL_NOT_UNDER_PRICE").message === levelProblem("limit-buy", 110, 100) && refusal("LEVEL_NOT_UNDER_PRICE").message === levelProblem("stop-loss", 100, 100));
  check("the refusal for a level that must go over is the chart's sentence", refusal("LEVEL_NOT_OVER_PRICE").message === levelProblem("limit-sell", 90, 100) && refusal("LEVEL_NOT_OVER_PRICE").message === levelProblem("take-profit", 100, 100));
  // Where the chart has nothing to say yet (no level typed, no price drawn)
  // it says nothing; the server is never asked that question, because a
  // placement's level is checked first and its price is the server's own.
  check("the chart is silent with no level or no price", levelProblem("limit-buy", null, 100) === null && levelProblem("limit-buy", 90, null) === null);
  check("a placement with no level never reaches the side rule", !checkPlacement(buy({ levelUsd: null }), "launch", NOW).ok && !checkPlacement(buy({ levelUsd: 0 }), "launch", NOW).ok);
}

// ── A placement sent again: is it for the size that was kept? ──
{
  const asks = (over: Record<string, unknown>, sizeUsd: number | null, sizePct: number | null) => asksForSize({ ...over }, { sizeUsd, sizePct });
  // Every size a placement can be kept with is the size it asked for.
  let same = 0;
  for (const [kind, sizes] of [
    ["limit-buy", [{ sizeUsd: 2 }, { sizeUsd: 100.1 }, { sizeUsd: 0.1 + 99.2 }, { sizeUsd: 100.1234567 }, { sizeUsd: 4321.000001, sizePct: null }]],
    ["limit-sell", [{ sizeUsd: 33.33 }, { sizePct: 25 }, { sizePct: 100, sizeUsd: null }]],
    ["take-profit", [{}, { sizePct: null }, { sizePct: 40 }]],
    ["stop-loss", [{}, { sizePct: 100 }]],
  ] as const) {
    for (const size of sizes) {
      const body = { asset: { chain: "solana", address: "M" }, kind, levelUsd: 1, wallet: WALLET, idempotencyKey: KEY, ...size };
      const kept = checkPlacement(body, "launch", NOW);
      if (kept.ok && asksForSize(body, kept.value)) same += 1;
      else check(`a ${kind} of ${JSON.stringify(size)} sent again asks for the size it was kept with`, false, JSON.stringify(kept));
    }
  }
  check("a placement sent again asks for the size it was kept with", same === 13, String(same));
  check("other dollars are another order", !asks({ sizeUsd: 101 }, 100, null) && !asks({ sizeUsd: 100.000001 }, 100, null) && !asks({}, 100, null) && !asks({ sizeUsd: "100" }, 100, null));
  check("another share is another order", !asks({ sizePct: 50 }, null, 100) && !asks({}, null, 50) && !asks({ sizePct: "50" }, null, 50));
  check("dollars are not a share, and a share is not dollars", !asks({ sizeUsd: 100 }, null, 100) && !asks({ sizePct: 100 }, 100, null) && !asks({ sizeUsd: 100, sizePct: 100 }, 100, null) && !asks({ sizeUsd: 100, sizePct: 100 }, null, 100));
  check("nothing at all asks for nothing kept in dollars, and throws nothing", !asksForSize(null, { sizeUsd: 5, sizePct: null }) && !asksForSize(undefined, { sizeUsd: 5, sizePct: null }) && !asksForSize("x", { sizeUsd: 5, sizePct: null }));
}

console.log(`rules: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
