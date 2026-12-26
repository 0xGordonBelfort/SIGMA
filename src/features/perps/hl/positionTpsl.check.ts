// Self-check for a position's Take Profit / Stop Loss order building
// (exec.ts buildPositionTpsl, positionTriggers). Run:
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/perps/hl/positionTpsl.check.ts
// Pure: it builds orders and reads nothing. It never signs, never fetches,
// never sends — the setPositionTpsl cases run against a FAKE client that only
// records the calls it is handed and answers from a script (its transport is
// constructed, never used). Prints one line per case and exits non-zero on
// any failure.
import { ApiRequestError, TransportError, type ExchangeClient, type InfoClient } from "@nktkas/hyperliquid";
import {
  buildOrders,
  buildPositionTpsl,
  closeAllPositions,
  positionTriggers,
  setPositionTpsl,
  triggersToReplace,
  type ExecContext,
} from "./exec";
import { testnetTransport } from "./testnetClients";

let failed = 0;
function check(name: string, ok: boolean, got: string) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}
function refuses(name: string, fn: () => unknown, match: RegExp) {
  try {
    fn();
    check(name, false, "did not throw");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    check(name, match.test(msg), msg);
  }
}
type Trig = { trigger: { isMarket: boolean; triggerPx: string; tpsl: "tp" | "sl" } };

// ── A long: SOL 5.2 at mark 69.66 ─────────────────────────────────────────
const SOL = { asset: 5, szDecimals: 2 };
{
  const r = buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, takeProfit: 75, stopLoss: 65 });
  check("long: grouping is positionTpsl", r.grouping === "positionTpsl", r.grouping);
  check("long: two orders, tp then sl", r.kinds.join(",") === "tp,sl" && r.orders.length === 2, r.kinds.join(","));
  check("long: both sell (close side)", r.orders.every((o) => o.b === false), r.orders.map((o) => o.b).join(","));
  check("long: both reduce-only", r.orders.every((o) => o.r === true), r.orders.map((o) => o.r).join(","));
  check("long: size is the position's own", r.orders.every((o) => o.s === "5.2"), r.orders.map((o) => o.s).join(","));
  check("long: asset index", r.orders.every((o) => o.a === 5), String(r.orders[0].a));
  const [tp, sl] = r.orders.map((o) => (o.t as Trig).trigger);
  check("long: tp trigger", tp.tpsl === "tp" && tp.isMarket && tp.triggerPx === "75", JSON.stringify(tp));
  check("long: sl trigger", sl.tpsl === "sl" && sl.isMarket && sl.triggerPx === "65", JSON.stringify(sl));
  // A sell's worst price: 10% under the trigger.
  check("long: tp limit 10% under", r.orders[0].p === "67.5", String(r.orders[0].p));
  check("long: sl limit 10% under", r.orders[1].p === "58.5", String(r.orders[1].p));
}
{
  const r = buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, takeProfit: 75, stopLoss: null });
  check("long: only a tp", r.kinds.join(",") === "tp" && r.orders.length === 1, r.kinds.join(","));
  const none = buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66 });
  check("long: none asked, no orders (clears)", none.orders.length === 0 && none.kinds.length === 0, String(none.orders.length));
}
refuses("long: tp below the mark", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, takeProfit: 60 }), /Take Profit must be above the mark price for a long/);
refuses("long: sl above the mark", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, stopLoss: 72 }), /Stop Loss must be below the mark price for a long/);
refuses("long: tp at the mark", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, takeProfit: 69.66 }), /above the mark/);
refuses("long: tp far away", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, takeProfit: 700 }), /too far from the mark/);
refuses("long: tp NaN", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, takeProfit: Number.NaN }), /price above zero/);
refuses("long: sl negative", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, stopLoss: -1 }), /price above zero/);
refuses("long: sl a string", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 69.66, stopLoss: "65" as unknown as number }), /price above zero/);
refuses("flat position", () => buildPositionTpsl({ ...SOL, szi: "0.0", markPx: 69.66, takeProfit: 75 }), /No open position/);
refuses("no mark", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: 0, takeProfit: 75 }), /No price/);
refuses("mark NaN", () => buildPositionTpsl({ ...SOL, szi: "5.2", markPx: Number.NaN, takeProfit: 75 }), /No price/);

// ── A short: BTC −0.006 at mark 60,847 ──────────────────────────────────
const BTC = { asset: 0, szDecimals: 5 };
{
  const r = buildPositionTpsl({ ...BTC, szi: "-0.006", markPx: 60847, takeProfit: 58000, stopLoss: 63000 });
  check("short: both buy (close side)", r.orders.every((o) => o.b === true), r.orders.map((o) => o.b).join(","));
  check("short: size sign dropped", r.orders.every((o) => o.s === "0.006"), r.orders.map((o) => o.s).join(","));
  check("short: reduce-only", r.orders.every((o) => o.r === true), "");
  // A buy's worst price: 10% over the trigger.
  check("short: tp limit 10% over", r.orders[0].p === "63800", String(r.orders[0].p));
  check("short: sl limit 10% over", r.orders[1].p === "69300", String(r.orders[1].p));
  const tp = (r.orders[0].t as Trig).trigger;
  check("short: tp trigger", tp.tpsl === "tp" && tp.triggerPx === "58000", JSON.stringify(tp));
}
refuses("short: tp above the mark", () => buildPositionTpsl({ ...BTC, szi: "-0.006", markPx: 60847, takeProfit: 62000 }), /Take Profit must be below the mark price for a short/);
refuses("short: sl below the mark", () => buildPositionTpsl({ ...BTC, szi: "-0.006", markPx: 60847, stopLoss: 59000 }), /Stop Loss must be above the mark price for a short/);
// Rounding happens before the side check: 60847.4 rounds to the mark itself.
refuses("short: tp rounding onto the mark", () => buildPositionTpsl({ ...BTC, szi: "-0.006", markPx: 60847, takeProfit: 60847.4 }), /below the mark/);

// ── Size rounding: the venue's own string, formatted to the market ──────
{
  const r = buildPositionTpsl({ ...SOL, szi: "1.239", markPx: 69.66, stopLoss: 65 });
  check("size formatted to szDecimals (truncated)", r.orders[0].s === "1.23", String(r.orders[0].s));
}

// ── Which open orders are the position's TP / SL ────────────────────────
{
  const open = [
    { coin: "SOL", side: "A", isTrigger: true, reduceOnly: true, oid: 1 }, // long's tp/sl
    { coin: "SOL", side: "B", isTrigger: true, reduceOnly: true, oid: 2 }, // wrong side for a long
    { coin: "SOL", side: "A", isTrigger: false, reduceOnly: true, oid: 3 }, // a plain limit
    { coin: "SOL", side: "A", isTrigger: true, reduceOnly: false, oid: 4 }, // not reduce-only
    { coin: "BTC", side: "A", isTrigger: true, reduceOnly: true, oid: 5 }, // other market
  ];
  check("triggers: long keeps sell reduce-only triggers", positionTriggers(open, "SOL", true).map((o) => o.oid).join(",") === "1", positionTriggers(open, "SOL", true).map((o) => o.oid).join(","));
  check("triggers: short keeps buy ones", positionTriggers(open, "SOL", false).map((o) => o.oid).join(",") === "2", positionTriggers(open, "SOL", false).map((o) => o.oid).join(","));
  check("triggers: other market", positionTriggers(open, "BTC", true).map((o) => o.oid).join(",") === "5", "");
}

// ── A resting limit order's own pair, which the venue lists beside it too ──
const CARRIED = [
  { coin: "SOL", side: "B", isTrigger: false, reduceOnly: false, oid: 20, orderType: "Limit", isPositionTpsl: false, children: [{ oid: 21 }, { oid: 22 }] },
  { coin: "SOL", side: "A", isTrigger: true, reduceOnly: true, oid: 21, orderType: "Take Profit Market", isPositionTpsl: false, children: [] },
  { coin: "SOL", side: "A", isTrigger: true, reduceOnly: true, oid: 22, orderType: "Stop Market", isPositionTpsl: false, children: [] },
  { coin: "SOL", side: "A", isTrigger: true, reduceOnly: true, oid: 1, orderType: "Stop Market", isPositionTpsl: false, children: [] },
];
{
  const ids = positionTriggers(CARRIED, "SOL", true).map((o) => o.oid).join(",");
  check("triggers: not those a resting order carries", ids === "1", ids);
}

// ── buildOrders unchanged by the shared helper ──────────────────────────
{
  const r = buildOrders({ asset: 5, szDecimals: 2, isBuy: true, type: "market", p: "71.05", s: "1.4", reduceOnly: false, refPx: 69.66, takeProfit: 75, stopLoss: 65 });
  check("buildOrders: normalTpsl + parent first", r.grouping === "normalTpsl" && r.orders.length === 3, r.grouping);
  check("buildOrders: children sized as parent", r.orders[1].s === "1.4" && r.orders[2].s === "1.4", "");
  refuses("buildOrders: limit sl vs market", () => buildOrders({ asset: 5, szDecimals: 2, isBuy: true, type: "limit", p: "72", s: "1", reduceOnly: false, refPx: 72, marketPx: 69.66, stopLoss: 70 }), /Stop Loss must be below the current price for a long/);
  refuses("buildOrders: limit tp side", () => buildOrders({ asset: 5, szDecimals: 2, isBuy: true, type: "limit", p: "72", s: "1", reduceOnly: false, refPx: 72, takeProfit: 71 }), /Take Profit must be above the limit price for a long/);
  refuses("buildOrders: reduce-only takes none", () => buildOrders({ asset: 5, szDecimals: 2, isBuy: true, type: "market", p: "72", s: "1", reduceOnly: true, refPx: 70, takeProfit: 75 }), /reduce-only order takes no Take Profit/);
}

// ── Which earlier triggers a new setting replaces ───────────────────────
{
  const trig = [
    { oid: 10, orderType: "Take Profit Market", isPositionTpsl: false },
    { oid: 11, orderType: "Take Profit Market", isPositionTpsl: false },
    { oid: 12, orderType: "Stop Market", isPositionTpsl: true },
    { oid: 13, orderType: "Stop Market", isPositionTpsl: false },
  ];
  const ids = (xs: { oid: number }[]) => xs.map((x) => x.oid).join(",");
  check("replace: all tp when nothing shown is given", ids(triggersToReplace(trig, "tp")) === "10,11", ids(triggersToReplace(trig, "tp")));
  check("replace: only the shown tp", ids(triggersToReplace(trig, "tp", [10])) === "10", ids(triggersToReplace(trig, "tp", [10])));
  check("replace: position-level sl even unseen", ids(triggersToReplace(trig, "sl", [])) === "12", ids(triggersToReplace(trig, "sl", [])));
  check("replace: shown sl plus position-level", ids(triggersToReplace(trig, "sl", [13])) === "12,13", ids(triggersToReplace(trig, "sl", [13])));
}

// ── setPositionTpsl against a fake client: what is sent, in what order ──
type Call = { kind: "order" | "cancel"; body: unknown };
function fakeCtx(o: {
  orderAnswer?: (body: unknown) => unknown;
  cancelAnswer?: (body: unknown) => unknown;
  halted?: () => boolean;
  szi?: string;
  open?: unknown[];
}) {
  const calls: Call[] = [];
  const ex = {
    config_: { transport: testnetTransport() },
    order: async (body: unknown) => {
      calls.push({ kind: "order", body });
      return o.orderAnswer ? o.orderAnswer(body) : { response: { data: { statuses: [{ resting: { oid: 900 } }, { resting: { oid: 901 } }] } } };
    },
    cancel: async (body: unknown) => {
      calls.push({ kind: "cancel", body });
      return o.cancelAnswer ? o.cancelAnswer(body) : { response: { data: { statuses: ["success", "success", "success"] } } };
    },
  } as unknown as ExchangeClient;
  const info = {
    clearinghouseState: async () => ({ assetPositions: [{ position: { coin: "SOL", szi: o.szi ?? "0.17" } }] }),
    metaAndAssetCtxs: async () => [{}, [{ markPx: "69.66" }]],
    frontendOpenOrders: async () => o.open ?? [
      { coin: "SOL", side: "A", isTrigger: true, reduceOnly: true, oid: 1, orderType: "Take Profit Market", isPositionTpsl: true },
      { coin: "SOL", side: "A", isTrigger: true, reduceOnly: true, oid: 2, orderType: "Stop Market", isPositionTpsl: true },
      { coin: "SOL", side: "A", isTrigger: true, reduceOnly: true, oid: 3, orderType: "Stop Market", isPositionTpsl: false },
    ],
  } as unknown as InfoClient;
  const ctx: ExecContext = {
    exchange: () => ex,
    info,
    user: () => "0x0000000000000000000000000000000000000001",
    isHalted: o.halted ?? (() => false),
    setHalted: () => {},
    universe: async () => [{ name: "SOL", szDecimals: 2, maxLeverage: 20 }] as never,
    storeUniverse: () => {},
  };
  return { ctx, calls };
}
const cancelled = (c: Call) => (c.body as { cancels: { o: number }[] }).cancels.map((x) => x.o).join(",");
async function rejects(name: string, p: Promise<unknown>, test: (e: unknown) => boolean) {
  try {
    await p;
    check(name, false, "did not throw");
  } catch (e) {
    check(name, test(e), e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  }
}

async function sendCases() {
  {
    // Both accepted: placed FIRST, then the shown earlier ones removed.
    const { ctx, calls } = fakeCtx({});
    const r = await setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, stopLoss: 65, replace: [1, 2] });
    check("send: order first, cancel second", calls.map((c) => c.kind).join(",") === "order,cancel", calls.map((c) => c.kind).join(","));
    check("send: removes shown + position-level, not the unseen fixed one", cancelled(calls[1]) === "1,2", cancelled(calls[1]));
    check("send: result", r.cancelled === 2 && r.set.every((x) => x.ok) && !r.cancelError, JSON.stringify(r));
  }
  {
    // SL refused, TP accepted: only the earlier TP goes; the earlier SLs stay.
    const { ctx, calls } = fakeCtx({
      orderAnswer: () => {
        throw new ApiRequestError({ status: "ok", response: { type: "order", data: { statuses: [{ resting: { oid: 900 } }, { error: "Order price too far." }] } } } as never);
      },
    });
    const r = await setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, stopLoss: 65, replace: [1, 2, 3] });
    check("partial: only the accepted kind's predecessor removed", calls.length === 2 && cancelled(calls[1]) === "1", calls.length > 1 ? cancelled(calls[1]) : "no cancel");
    const sl = r.set.find((x) => x.kind === "sl");
    check("partial: refusal says the earlier one stays", !!sl && !sl.ok && /still in place/.test(sl.error ?? ""), sl?.error ?? "");
  }
  {
    // Whole action refused: nothing removed, and it says so.
    const { ctx, calls } = fakeCtx({
      orderAnswer: () => {
        throw new ApiRequestError({ status: "err", response: "Insufficient margin." } as never);
      },
    });
    await rejects("refused: throws, earlier unchanged", setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, stopLoss: 65, replace: [1, 2] }), (e) => e instanceof Error && /unchanged/.test(e.message));
    check("refused: no cancel sent", calls.map((c) => c.kind).join(",") === "order", calls.map((c) => c.kind).join(","));
  }
  {
    // No reply on the placement: the transport error comes back as it was.
    const { ctx, calls } = fakeCtx({
      orderAnswer: () => {
        throw new TransportError("timed out");
      },
    });
    await rejects("no reply: TransportError rethrown", setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, replace: [1] }), (e) => e instanceof TransportError);
    check("no reply: no cancel sent", calls.length === 1, String(calls.length));
  }
  {
    // A removal that partly fails after a good placement: reported, not thrown.
    const { ctx } = fakeCtx({
      cancelAnswer: () => {
        throw new ApiRequestError({ status: "ok", response: { type: "cancel", data: { statuses: ["success", { error: "Order was never placed, already canceled, or filled." }, { error: "Rate limited." }] } } } as never);
      },
    });
    const r = await setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, stopLoss: 65, replace: [1, 2, 3] });
    check("cancel partly fails: gone ones counted", r.cancelled === 2, String(r.cancelled));
    check("cancel partly fails: names what is left", /earlier Stop Loss could not be removed: Rate limited/.test(r.cancelError ?? ""), r.cancelError ?? "");
  }
  {
    // Clearing both: cancel only, nothing placed.
    const { ctx, calls } = fakeCtx({});
    const r = await setPositionTpsl(ctx, { coin: "SOL", takeProfit: null, stopLoss: null, replace: [1, 2, 3] });
    check("clear: cancel only", calls.map((c) => c.kind).join(",") === "cancel" && cancelled(calls[0]) === "1,2,3", calls.map((c) => c.kind).join(","));
    check("clear: nothing set", r.set.length === 0 && r.cancelled === 3, JSON.stringify(r));
  }
  {
    // Beside a limit order that waits with its own pair: only the position's go.
    const { ctx, calls } = fakeCtx({ open: CARRIED });
    await setPositionTpsl(ctx, { coin: "SOL", takeProfit: null, stopLoss: null });
    check("clear: a waiting order keeps its own pair", calls.length === 1 && cancelled(calls[0]) === "1", calls.map(cancelled).join(" / "));
  }
  {
    // The same after a close: the leftover goes, the waiting order's pair stays.
    const { ctx, calls } = fakeCtx({ open: CARRIED, orderAnswer: () => ({ response: { data: { statuses: [{ filled: { oid: 900, avgPx: "69.6", totalSz: "0.17" } }] } } }) });
    const [r] = await closeAllPositions(ctx, { coin: "SOL" });
    check("close: sweeps only what was left behind", r.ok && r.triggersCancelled === 1 && cancelled(calls[1]) === "1", JSON.stringify(r));
  }
  {
    // A halt that lands after the reads: nothing at all is sent.
    let n = 0;
    const { ctx, calls } = fakeCtx({ halted: () => n++ > 0 });
    await rejects("halt before the send", setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, replace: [] }), (e) => e instanceof Error && /halted/.test(e.message));
    check("halt: nothing sent", calls.length === 0, String(calls.length));
  }
  {
    // A halt that lands between placement and removal: the new level stands.
    let n = 0;
    const { ctx, calls } = fakeCtx({ halted: () => n++ > 1 });
    const r = await setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, replace: [1] });
    check("halt mid-way: no cancel, said so", calls.length === 1 && /halted/.test(r.cancelError ?? ""), r.cancelError ?? "");
  }
  {
    const { ctx, calls } = fakeCtx({ szi: "0.0" });
    await rejects("flat: refused", setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75 }), (e) => e instanceof Error && /No open position/.test(e.message));
    check("flat: nothing sent", calls.length === 0, String(calls.length));
  }
  {
    const { ctx, calls } = fakeCtx({});
    await rejects("bad replace ids refused", setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, replace: ["1"] as unknown as number[] }), (e) => e instanceof Error && /not order ids/.test(e.message));
    check("bad replace: nothing sent", calls.length === 0, String(calls.length));
  }
  {
    // The exact action for a 0.17 SOL long, TP 75 / SL 65.
    const { ctx, calls } = fakeCtx({});
    await setPositionTpsl(ctx, { coin: "SOL", takeProfit: 75, stopLoss: 65, replace: [] });
    const body = calls[0].body as { orders: unknown[]; grouping: string };
    console.log(`      action: ${JSON.stringify({ orders: body.orders, grouping: body.grouping })}`);
    check("0.17 SOL: grouping positionTpsl, size 0.17", body.grouping === "positionTpsl" && JSON.stringify(body.orders).includes('"s":"0.17"'), body.grouping);
  }
}

void sendCases().then(
  () => {
    if (failed) {
      console.log(`\n${failed} failed`);
      process.exit(1);
    }
    console.log("\nall passed");
  },
  (e) => {
    console.log(`FAIL  send cases threw — ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
);
