// Self-check for the take profit and the stop a limit buy carries (exits.ts).
// Run:
//   npx tsx src/lib/orders/exits.check.ts
// Pure: fetches nothing, stores nothing. What the two stores do with what
// comes out of here is held in service.check.ts and server/prismaStore.check.ts.
import { isDeepStrictEqual } from "node:util";
import { drawnOrders, gainLevel, gainPlaces } from "@/components/token/phone/orderMath";
import { FOUND_TRADE_ALL_OF_IT, MAX_LEVEL_USD, MAX_ORDER_USD, MAX_STOP_LOSS_PCT, MAX_TAKE_PROFIT_PCT, MIN_LEVEL_USD, MIN_ORDER_USD, MIN_STOP_LOSS_PCT, MIN_TAKE_PROFIT_PCT, REQUEST_RUNS_MS } from "./constants";
import { boughtBy, boughtTokens, carriedExits, countOf, exitKey, exitLevel, exitsOf, goneWith, isHeld, leftNothing, outlives, overMeanwhile, overWith, salesToAskAgain, sellsAll, setAside, wasBought } from "./exits";
import { planFill } from "./fill";
import type { NewOrder } from "./ports";
import { isPlacementKey } from "./rules";
import { ORDER_KINDS, ORDER_SIDE, ORDER_STATUSES, type OrderKind, type OrderRecord } from "./types";
import { toChartOrder, toView } from "./view";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail: unknown = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail !== "" ? `: ${typeof detail === "string" ? detail : show(detail)}` : ""}`);
  }
}
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
const near = (a: number, b: number, share = 1e-12) => Math.abs(a - b) <= Math.abs(b) * share;

const T0 = 1_800_000_000_000;

/** An order as it stands once it is kept. */
function kept({ placedPriceAt, ...order }: NewOrder, { id, now }: { id: string; now: number }): OrderRecord {
  return {
    ...order,
    id,
    status: "open",
    linkId: null,
    pendingSince: null,
    pendingPriceUsd: null,
    lastCheckedAt: null,
    lastPriceUsd: order.placedPriceUsd,
    lastPriceAt: placedPriceAt,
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
    createdAt: now,
    updatedAt: now,
  };
}

/** A limit buy of $25 at $100 that carries +50% and -20%, as it was placed. */
const placed: OrderRecord = kept(
  {
    userId: "user-1",
    assetKind: "launch",
    chain: "solana",
    evmChainId: null,
    cluster: "devnet",
    address: "Mint1111111111111111111111111111111111111111",
    label: "DOGE",
    kind: "limit-buy",
    levelUsd: 100,
    sizeUsd: 25,
    sizePct: null,
    sizeTokens: null,
    tpPct: 50,
    slPct: -20,
    parentId: null,
    slippageBps: 700,
    wallet: "Wallet-A",
    payMostRaw: 125_000_000n,
    swappedRaw: 100_000_000n,
    placedPriceUsd: 120,
    sharesPerToken: null,
    placedPriceAt: T0 - 2_000,
    executor: "notify",
    expiresAt: T0 + 9_000,
    askedAt: T0 - 700,
  },
  { id: "buy-1", now: T0 }
);
/** ... and with its fill written. */
const bought: OrderRecord = {
  ...placed,
  status: "filled",
  fillRef: "sig:x",
  filledAt: T0 + 5_000,
  filledPriceUsd: 98,
  filledTokens: 0.255,
  triggeredPriceUsd: 99,
  closedAt: T0 + 6_000,
};

// ─────────────────────────── the level a gain comes to ───────────────────────────
{
  check("half as much again on $100 is $150", exitLevel(100, 50) === 150, exitLevel(100, 50));
  check("a fifth less is $80", exitLevel(100, -20) === 80, exitLevel(100, -20));

  // The phone draws a waiting buy's two lines from the same two gains, by its
  // own arithmetic. The order that begins must stand where its line stood.
  const gains = [...new Set([...gainPlaces("take-profit", 1, 1), ...gainPlaces("stop-loss", 1, 1), MIN_TAKE_PROFIT_PCT, MAX_TAKE_PROFIT_PCT, MIN_STOP_LOSS_PCT, MAX_STOP_LOSS_PCT, 12.34, -56.78])];
  const bases = [MIN_LEVEL_USD, 3.17e-9, 0.000012345678, 0.0421, 0.666, 1, 99.99, 1234.5678, 250_000];
  const apart: unknown[] = [];
  for (const base of bases) {
    for (const gain of gains) {
      const ours = exitLevel(base, gain);
      // Exact, or to the eighteenth place, which is where the column ends.
      if (!(near(ours, gainLevel(base, gain)) || Math.abs(ours - gainLevel(base, gain)) <= 0.5e-18)) apart.push([base, gain, ours, gainLevel(base, gain)]);
      if (Number(ours.toFixed(18)) !== ours) apart.push(["more places than the column keeps", base, gain, ours]);
    }
  }
  check(`it is the level the phone draws, for ${bases.length * gains.length} levels and gains`, gains.length > 25 && apart.length === 0, apart.slice(0, 4));

  const drawn = drawnOrders([toChartOrder(toView(placed))]);
  const begun = exitsOf({ ...bought, filledTokens: 1 });
  check(
    "the lines drawn with a waiting buy are where its orders begin",
    eq(drawn.slice(1).map((o) => [o.kind, o.priceUsd]), begun.map((o) => [o.kind, o.levelUsd])) && begun.length === 2,
    [drawn, begun]
  );
}

// ─────────────────────────── what a buy carries ───────────────────────────
{
  const pick = (over: Partial<OrderRecord>) => carriedExits({ ...placed, ...over }).map((e) => [e.kind, e.gainPct, e.levelUsd]);
  check("both", eq(pick({}), [["take-profit", 50, 150], ["stop-loss", -20, 80]]), pick({}));
  check("a take profit alone", eq(pick({ slPct: null }), [["take-profit", 50, 150]]));
  check("a stop alone", eq(pick({ tpPct: null }), [["stop-loss", -20, 80]]));
  check("neither", eq(pick({ tpPct: null, slPct: null }), []));
  for (const kind of ORDER_KINDS.filter((k) => k !== "limit-buy")) check(`a ${kind} carries none, whatever its row says`, eq(pick({ kind }), []));

  // Counted from the order's own level: what its owner chose, and the lines
  // they were shown. Not from what the trade came to, nor from any other price.
  const late = exitsOf({ ...bought, filledPriceUsd: 60, triggeredPriceUsd: 61, placedPriceUsd: 300 });
  check("its gains are on the level it was set at, whatever the trade came to", eq(late.map((o) => o.levelUsd), [150, 80]), late.map((o) => o.levelUsd));
}

// ─────────────────────────── the key an exit is kept under ───────────────────────────
{
  const keys = ["buy-1", "buy-2"].flatMap((id) => [exitKey(id, "take-profit"), exitKey(id, "stop-loss")]);
  check("one to a buy and a kind", new Set(keys).size === 4 && keys[0] === "exit:buy-1:take-profit", keys);
  check("no caller can spell one: a key they may send holds no colon", keys.every((k) => !isPlacementKey(k)) && isPlacementKey("exit-buy-1-take-profit"));
  // A caller's is kept as "their account:their key". Whatever the account's
  // id, that has one colon where these have two.
  check("...nor can an account and a key come to one", keys.every((k) => k.split(":").length === 3) && `${"exit"}:${"buy-1.take-profit"}`.split(":").length === 2);
}

// ─────────────────────────── how many tokens it brought in ───────────────────────────
{
  const of = (over: Partial<OrderRecord>) => boughtTokens({ ...bought, ...over });
  check("what the proof says", of({}) === 0.255);
  check("where it says nothing, the dollars at the price it was made at", of({ filledTokens: null }) === Number((25 / 98).toFixed(18)), of({ filledTokens: null }));
  check("...or at the price it became ready at", of({ filledTokens: null, filledPriceUsd: null }) === Number((25 / 99).toFixed(18)));
  check("...or at its level", of({ filledTokens: null, filledPriceUsd: null, triggeredPriceUsd: null }) === 0.25);
  for (const [what, tokens] of [
    ["none", 0],
    ["fewer than none", -3],
    ["not a number", NaN],
    ["without end", Infinity],
    ["fewer than the column can keep", 1e-19],
    ["more than it can keep", 1e22],
  ] as const) {
    check(`tokens that are ${what} are not taken from a proof`, of({ filledTokens: tokens }) === Number((25 / 98).toFixed(18)), of({ filledTokens: tokens }));
  }
  check("nothing to go by is nothing", of({ filledTokens: null, sizeUsd: null }) === null);
  check("nor is a price of nothing one", of({ filledTokens: null, filledPriceUsd: 0, triggeredPriceUsd: -1, levelUsd: 0 }) === null);
  check("the dearest token there can be still comes to some", (of({ filledTokens: null, filledPriceUsd: null, triggeredPriceUsd: null, levelUsd: MAX_LEVEL_USD / 1.0001, sizeUsd: MIN_ORDER_USD }) ?? 0) > 0);
  const most = of({ filledTokens: null, filledPriceUsd: null, triggeredPriceUsd: null, levelUsd: MIN_LEVEL_USD, sizeUsd: MAX_ORDER_USD });
  check("and the cheapest to no more than can be kept", most !== null && most <= 1e21, most);
}

// ─────────────────────────── a count of tokens ───────────────────────────
{
  check("a count is kept to eighteen places", countOf(1 / 3) === Number((1 / 3).toFixed(18)) && countOf(1_000_000) === 1_000_000 && countOf(1e-18) === 1e-18);
  check("... and one the column could not keep is none", [0, -1, NaN, Infinity, 1e-19, 1e22].every((n) => countOf(n) === null));
}

// ─────────────────────────── whose tokens are whose ───────────────────────────
{
  const exit = (parentId: string | null, sizeTokens: number | null, wallet: string | null = "A") => ({ parentId, sizeTokens, wallet });
  check("nothing waits: nothing is set aside", setAside([], "A") === 0);
  check("the asset's own take profit and stop, and a limit sell, set nothing aside", setAside([exit(null, null), exit(null, null)], "A") === 0);
  check("a buy's take profit and its stop are for the same tokens, which count once", setAside([exit("buy-1", 40), exit("buy-1", 40)], "A") === 40);
  check("two buys' are for their own", setAside([exit("buy-1", 40), exit("buy-2", 2.5), exit("buy-1", 40)], "A") === 42.5);
  check("one that has only its stop left still has all of its tokens", setAside([exit("buy-1", 40)], "A") === 40);
  check("what is in another wallet is not in this one", setAside([exit("buy-1", 40, "B"), exit("buy-2", 3, "A")], "A") === 3 && setAside([exit("buy-1", 40, "B")], "A") === 0);
  check("where a wallet is not known it counts: too few are sold then, and never another plan's", setAside([exit("buy-1", 40, null)], "A") === 40 && setAside([exit("buy-1", 40, "B")], null) === 40);

  check("a buy's tokens went to the wallet its proof names", boughtBy({ ...bought, filledWallet: "proof", fillWallet: "slide" }) === "proof");
  check("... or else to the one its slide said", boughtBy({ ...bought, filledWallet: null, fillWallet: "slide" }) === "slide");
  check("... or else to the one it was placed for", boughtBy({ ...bought, filledWallet: null, fillWallet: null }) === "Wallet-A");
  check("... and its take profit and stop are for that one", exitsOf({ ...bought, filledWallet: "proof" }).every((o) => o.wallet === "proof") && exitsOf(bought).every((o) => o.wallet === "Wallet-A"));
}

// ─────────────────────────── held ───────────────────────────
{
  const wrong: string[] = [];
  let held = 0;
  for (const kind of ORDER_KINDS) {
    for (const assetKind of ["launch", "stock"] as const) {
      for (const status of ORDER_STATUSES) {
        for (const putAwayAt of [null, T0]) {
          const o = { ...placed, kind, assetKind, status, putAwayAt };
          const filled = kind === "limit-buy" && assetKind === "launch" && status === "filled";
          if (wasBought(o) !== filled || isHeld(o) !== (filled && putAwayAt === null)) wrong.push([kind, assetKind, status, putAwayAt].join());
          if (isHeld(o)) held += 1;
          // Nothing but a bought order starts anything; and one that was put
          // away since has still been bought.
          if (exitsOf({ ...bought, ...o }).length !== (filled ? 2 : 0)) wrong.push(`starts: ${[kind, assetKind, status, putAwayAt].join()}`);
        }
      }
    }
  }
  check("held is one thing only: a limit buy of a launch that filled and was not put away", wrong.length === 0 && held === 1, [held, wrong]);
}

// ─────────────────────────── a sale of everything ───────────────────────────
{
  const left = (shareLeft: number | null) => ({ usd: 10, tokens: 1, shareSold: 0.5, shareLeft });
  const wrong: string[] = [];
  for (const kind of ORDER_KINDS) {
    for (const sizePct of [null, 1, 50, 99, 100]) {
      for (const fillTokens of [null, 12.5]) {
        for (const proof of [null, undefined, left(null), left(0), left(1 - FOUND_TRADE_ALL_OF_IT), left(0.01), left(0.5), left(1)]) {
          // By what was left, where the proof says it. By what was asked only
          // where it does not, and not where the slide was told to leave the
          // tokens of another plan.
          const known = proof?.shareLeft ?? null;
          const gone = known === null ? sizePct === 100 && fillTokens === null : known <= 1 - FOUND_TRADE_ALL_OF_IT;
          if (sellsAll({ kind, sizePct, fillTokens }, proof) !== (ORDER_SIDE[kind] === "sell" && gone)) wrong.push(show([kind, sizePct, fillTokens, proof]));
        }
      }
    }
  }
  check("a sale that left nothing sold all of it, whatever it asked for; one that left some did not", wrong.length === 0, wrong.slice(0, 4));
  check("so a buy's own exit counts, though it is sized in tokens, when nothing was left", sellsAll({ kind: "stop-loss", sizePct: null, fillTokens: null }, left(0)) && !sellsAll({ kind: "stop-loss", sizePct: null, fillTokens: null }, left(0.2)));
  check("a crumb is nothing: what is left of a whole sale by rounding", leftNothing(0) && leftNothing(0.004) && !leftNothing(0.006));
}

// ─────────────────────────── what goes with a sale ───────────────────────────
{
  const T = T0 + 60_000;
  const buy = (filledAt: number | null, filledWallet: string | null) => ({ filledAt, filledWallet });
  const sale = (soldAll: boolean, filledAt: number | null, filledWallet: string | null) => ({ soldAll, filledAt, filledWallet });
  check("a buy goes with a whole sale made after it", goneWith(buy(T, "w"), sale(true, T + 1, "w")));
  check("not with one that left some", !goneWith(buy(T, "w"), sale(false, T + 1, "w")));
  check("not with one made before it, nor with one of the same second: a chain's time has no smaller parts, and which came first is not known", !goneWith(buy(T, "w"), sale(true, T - 1, "w")) && !goneWith(buy(T, "w"), sale(true, T, "w")));
  check("not with one out of another of the owner's wallets", !goneWith(buy(T, "w"), sale(true, T + 1, "x")));
  check("with one where either's wallet is not known", goneWith(buy(T, null), sale(true, T + 1, "x")) && goneWith(buy(T, "w"), sale(true, T + 1, null)) && goneWith(buy(T, null), sale(true, T + 1, null)));
  check("not where either has no time", !goneWith(buy(null, "w"), sale(true, T, "w")) && !goneWith(buy(T, "w"), sale(true, null, "w")));

  // The asset's own take profit and stop go with it as well.
  const own = (kind: OrderKind, parentId: string | null = null) => ({ kind, parentId, createdAt: T });
  const pair = ["take-profit", "stop-loss"] as const;
  check("the asset's own take profit and stop go with a whole sale made after they were placed, whatever wallet it was out of", pair.every((k) => overWith(own(k), sale(true, T + 1, "w")) && overWith(own(k), sale(true, T + 1, null))));
  check("... not with one that left some", pair.every((k) => !overWith(own(k), sale(false, T + 1, "w"))));
  check("... nor with one made before that, in the same instant, or at no known time", pair.every((k) => [T - 1, T, null].every((at) => !overWith(own(k), sale(true, at, "w")))));
  check("one that a buy carried goes with that buy, and not by this", pair.every((k) => !overWith(own(k, "buy-1"), sale(true, T + 1, "w"))));
  check("a limit order is for a price, and stands", (["limit-buy", "limit-sell"] as const).every((k) => !overWith(own(k), sale(true, T + 1, "w"))));

  // ... unless a buy of theirs outlives it. That is asked of every state a buy
  // can be in, each against a sale out of its own wallet, of another, and of one
  // that is not known, before it and after it.
  const all = (at: number | null, wallet: string | null) => ({ ...sale(true, at, wallet), parentId: null as string | null });
  const held = { id: "buy-1", assetKind: "launch", kind: "limit-buy", status: "filled", putAwayAt: null, filledAt: T, filledWallet: "w" } as const;
  check("a buy that is held outlives a sale made before it, or of the same second", outlives(held, all(T - 1, "w")) && outlives(held, all(T, "w")) && outlives(held, all(T - 1, null)));
  check("... and not one made after it, from its wallet or from one that nobody can name", !outlives(held, all(T + 1, "w")) && !outlives(held, all(T + 1, null)) && !outlives({ ...held, filledWallet: null }, all(T + 1, "x")));
  check("... but one out of another wallet, whenever that was made", outlives(held, all(T + 1, "x")) && outlives(held, all(T - 1, "x")));
  check("a sale by the buy's own exit takes it, though the two are of one second", !outlives(held, { ...all(T, "w"), parentId: "buy-1" }) && outlives(held, { ...all(T, "w"), parentId: "buy-2" }));
  check("a buy that was put away outlives nothing", !outlives({ ...held, putAwayAt: T + 1 }, all(T - 1, "w")) && !outlives({ ...held, putAwayAt: T + 1 }, all(T + 1, "x")));
  // Mid-slide: when it will trade is not known, and it may be after that sale,
  // whenever its slide began and whatever wallet it is from.
  const slides = { ...held, status: "filling", filledAt: null, filledWallet: null } as const;
  check("one that is being made may outlive any sale", [T - 600_000, T, T + 600_000].every((at) => ["w", "x", null].every((wallet) => outlives(slides, all(at, wallet)))));
  check(
    "nothing else does: no other kind of order, no stock's, none that waits or has ended",
    (["limit-sell", "take-profit", "stop-loss"] as const).every((kind) => !outlives({ ...held, kind }, all(T - 1, "x")) && !outlives({ ...slides, kind }, all(T - 1, "x"))) &&
      !outlives({ ...held, assetKind: "stock" }, all(T - 1, "x")) &&
      !outlives({ ...slides, assetKind: "stock" }, all(T - 1, "x")) &&
      (["open", "triggered", "failed", "cancelled", "expired"] as const).every((status) => !outlives({ ...slides, status }, all(T - 1, "x")) && !outlives({ ...held, status }, all(T - 1, "x")))
  );

  // One of the two that is mid-slide as that sale is written is asked about when
  // its slide comes to nothing: only by the sales that were written since that
  // began, less the minute that a request may run.
  const flying = (began: number | null) => ({ ...own("stop-loss"), fillStartedAt: began });
  const written = (closedAt: number | null, soldAll = true) => ({ ...sale(soldAll, T + 1, "w"), closedAt });
  const began = T + 600_000;
  check("a sale that was written since the slide began, or by a request that was under way then", [began + 1, began, began - REQUEST_RUNS_MS].every((ms) => overMeanwhile(flying(began), written(ms))));
  check("... and not one from before that: it was asked about as it was written", [began - REQUEST_RUNS_MS - 1, T + 1, null].every((ms) => !overMeanwhile(flying(began), written(ms))));
  check("... nor one that left some, nor any that is not over by `overWith`", !overMeanwhile(flying(began), written(began, false)) && !overMeanwhile({ ...flying(began), parentId: "buy-1" }, written(began)) && !overMeanwhile({ ...flying(began), kind: "limit-sell" }, written(began)));
  check("one whose slide has no known beginning is held to them all", overMeanwhile(flying(null), written(T + 1)));

  // And what a slide has kept from being said of a sale is said when it is over:
  // of the sales that were written since that slide began, once more.
  const slid = { assetKind: "launch", kind: "limit-buy", status: "filled", soldAll: false, attention: null, fillStartedAt: began } as const;
  const from = began - REQUEST_RUNS_MS;
  check("a buy that was made, and one whose slide came to nothing", salesToAskAgain(slid) === from && salesToAskAgain({ ...slid, status: "triggered" }) === from && salesToAskAgain({ ...slid, status: "open" }) === from);
  check("... not one of which nobody knows whether it has traded", (["triggered", "open", "failed"] as const).every((status) => salesToAskAgain({ ...slid, status, attention: "unconfirmed-attempt" }) === null));
  check("a sale of everything, proved only now: it has sold what another sale may have been held to have left", (["limit-sell", "take-profit", "stop-loss"] as const).every((kind) => salesToAskAgain({ ...slid, kind, soldAll: true }) === from));
  check("... not one that left some, nor a sell whose slide came to nothing", (["limit-sell", "take-profit", "stop-loss"] as const).every((kind) => salesToAskAgain({ ...slid, kind }) === null && salesToAskAgain({ ...slid, kind, status: "triggered" }) === null));
  check("and a stock's buy is none that anything here can sell", salesToAskAgain({ ...slid, assetKind: "stock" }) === null && salesToAskAgain({ ...slid, assetKind: "stock", status: "triggered" }) === null);
  check("no time is before there were clocks", salesToAskAgain({ ...slid, fillStartedAt: 5 }) === 0 && salesToAskAgain({ ...slid, fillStartedAt: null }) === 0);
}

// ─────────────────────────── the orders themselves ───────────────────────────
{
  const [tp, sl] = exitsOf(bought);
  check(
    "a take profit, whole",
    eq(tp, {
      userId: "user-1",
      assetKind: "launch",
      chain: "solana",
      evmChainId: null,
      cluster: "devnet",
      address: placed.address,
      label: "DOGE",
      kind: "take-profit",
      levelUsd: 150,
      sizeUsd: null,
      sizePct: null,
      sizeTokens: 0.255,
      tpPct: null,
      slPct: null,
      parentId: "buy-1",
      slippageBps: 700,
      wallet: "Wallet-A",
      // (It pays with tokens. What was swapped for the buy stays the buy's.)
      payMostRaw: null,
      swappedRaw: null,
      placedPriceUsd: 98,
      sharesPerToken: null,
      placedPriceAt: T0 + 5_000,
      executor: "notify",
      expiresAt: null,
      askedAt: T0 - 700,
    }),
    tp
  );
  check("the stop is the same but for its kind and its level", eq(sl, { ...tp, kind: "stop-loss", levelUsd: 80 }), sl);
  check("neither has the buy's end date: a stop that ended by itself would be none", tp.expiresAt === null && sl.expiresAt === null && bought.expiresAt !== null);
  const evm = exitsOf({ ...bought, chain: "robinhood", evmChainId: 46_630, cluster: null });
  check("on Robinhood they are of that network", evm.every((o) => o.chain === "robinhood" && o.evmChainId === 46_630 && o.cluster === null));
  check("the price they were placed at is the trade's, else the one it was ready at, else its level", eq([{}, { filledPriceUsd: null }, { filledPriceUsd: null, triggeredPriceUsd: null }].map((o) => exitsOf({ ...bought, ...o })[0].placedPriceUsd), [98, 99, 100]));

  check("... and no reading from before the trade was made is news about them", exitsOf({ ...bought, filledAt: T0 + 1 })[0].placedPriceAt === T0 + 1);

  const was = show(bought);
  exitsOf(Object.freeze({ ...bought }));
  check("the buy itself is not touched", show(bought) === was);

  // Never in the way of a fill: whatever its row holds, this answers.
  const odd = [null, undefined, 0, -1, NaN, Infinity, -Infinity, 1e-30, 1e30, "7", {}] as const;
  const bad: string[] = [];
  let tried = 0;
  for (const field of ["levelUsd", "sizeUsd", "tpPct", "slPct", "filledTokens", "filledPriceUsd", "triggeredPriceUsd"] as const) {
    for (const value of odd) {
      for (const also of [{}, { filledTokens: null }, { filledTokens: null, filledPriceUsd: null, triggeredPriceUsd: null }]) {
        tried += 1;
        try {
          const out = exitsOf({ ...bought, ...also, [field]: value } as OrderRecord);
          // What does come out could be kept.
          for (const o of out) {
            const sound = Number.isFinite(o.levelUsd) && o.levelUsd > 0 && o.levelUsd < MAX_LEVEL_USD && typeof o.sizeTokens === "number" && o.sizeTokens >= 1e-18 && o.sizeTokens <= 1e21 && Number.isFinite(o.placedPriceUsd) && o.placedPriceUsd > 0;
            if (!sound) bad.push(show([field, String(value), also, o]) ?? "");
          }
        } catch (e) {
          bad.push(`${field} = ${String(value)} threw ${(e as Error).message}`);
        }
      }
    }
  }
  check(`it never throws, and gives only what can be kept (${tried} odd rows)`, bad.length === 0, bad.slice(0, 4));
  const high = exitsOf({ ...bought, levelUsd: 9e10 });
  check("a take profit past the last level that can be kept is left out, and the stop is not lost with it", eq(high.map((o) => o.kind), ["stop-loss"]), high);
}

// ─────────────────────────── and what its slide is handed ───────────────────────────
{
  const stop = kept(exitsOf(bought)[1], { id: "exit-1", now: T0 });
  const plan = planFill(stop, 79);
  check("its slide sells what that buy brought in: so many tokens, whatever they are worth now", eq(plan, { side: "sell", sizing: { tokens: 0.255 }, slippagePct: 7, levelUsd: 80, priceUsd: 79 }), plan);
}

console.log(`exits: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
