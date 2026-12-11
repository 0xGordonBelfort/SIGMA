// Self-check for what the order ticket hands the post-trade prompt after a
// fill (fillThesisPrompt.ts). The figures are made up, in the venue's shape.
//   npx tsx src/features/perps/fillThesisPrompt.check.ts
import { fillLeverage, fillThesisPrompt, type FillAnswer } from "./fillThesisPrompt";
import { exitFromPrefill, sanitizeTradePrefill } from "@/lib/thesis/prefill";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const filledOrder = (o: Partial<FillAnswer> = {}): FillAnswer => ({
  status: "filled",
  oid: 4242,
  size: "0.002",
  avgPx: "50000",
  ...o,
});
type In = Parameters<typeof fillThesisPrompt>[0];
/** A long of 0.002 BTC at $50,000 from the action button, on the tester's own
 *  flat account, with no levels. */
const input = (o: Partial<In> = {}): In => ({
  ok: true,
  order: filledOrder(),
  coin: "BTC",
  buy: true,
  fromActionButton: true,
  ownAccount: true,
  priorSize: 0,
  takeProfit: null,
  stopLoss: null,
  ...o,
});
const prompts = (o: Partial<In> = {}) => fillThesisPrompt(input(o)) !== null;

async function main() {
  // ── what goes to the prompt ───────────────────────────────────────────────
  eq("a long that opens a position: the prefill", fillThesisPrompt(input()), {
    source: "perp",
    asset: { assetClass: "PERP", key: "BTC" },
    entryUsd: 50000,
    sizeUsd: 100,
    side: "LONG",
    leverage: null,
    takeProfitUsd: null,
    stopLossUsd: null,
    trade: { venue: "hl-testnet", oid: 4242 },
  });
  eq("a short that opens one: the side is SHORT", fillThesisPrompt(input({ buy: false }))?.side, "SHORT");
  eq("a part fill: the size is what the venue filled", fillThesisPrompt(input({ order: filledOrder({ partFilled: "0.0005" }) }))?.sizeUsd, 25);
  eq("the prompt's own cleaner takes it whole", sanitizeTradePrefill(fillThesisPrompt(input())) !== null, true);

  // ── whether a fill prompts at all (the ticket's rules since 2026-12-07) ───
  eq("opens: flat before a long", prompts({ priorSize: 0, buy: true }), true);
  eq("opens: flat before a short", prompts({ priorSize: 0, buy: false }), true);
  eq("adds: long before a long", prompts({ priorSize: 0.01, buy: true }), true);
  eq("adds: short before a short", prompts({ priorSize: -0.01, buy: false }), true);
  eq("reduces, closes or flips a long: nothing", prompts({ priorSize: 0.01, buy: false }), false);
  eq("reduces, closes or flips a short: nothing", prompts({ priorSize: -0.01, buy: true }), false);
  eq("the account was not read before the send: nothing", prompts({ priorSize: null }), false);
  eq("a resting order: nothing", prompts({ order: filledOrder({ status: "resting" }) }), false);
  eq("a refused order: nothing", prompts({ ok: false }), false);
  eq("no answer about the order: nothing", prompts({ order: undefined }), false);
  eq("no fill price: nothing", prompts({ order: filledOrder({ avgPx: undefined }) }), false);
  eq("an instant-buy chip: nothing", prompts({ fromActionButton: false }), false);
  eq("the shared test wallet: nothing", prompts({ ownAccount: false }), false);
  eq("a part fill the venue did not size: nothing", prompts({ order: filledOrder({ partFilled: null }) }), false);
  eq("a fill of nothing: nothing", prompts({ order: filledOrder({ size: "0" }) }), false);
  eq("a fill price that is not a number: nothing", prompts({ order: filledOrder({ avgPx: "n/a" }) }), false);
  eq("an order id that is not one: nothing", prompts({ order: filledOrder({ oid: 0 }) }), false);
  eq("an order id with a fraction: nothing", prompts({ order: filledOrder({ oid: 1.5 }) }), false);

  // ── which take-profit and stop-loss ───────────────────────────────────────
  const levels = (o: Partial<In>) => {
    const p = fillThesisPrompt(input(o));
    return p ? [p.takeProfitUsd, p.stopLossUsd] : "no prompt";
  };
  const both = { takeProfit: 55000, stopLoss: 48000 };
  eq(
    "both sent, both accepted: both",
    levels({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: true }, { kind: "sl", ok: true }] }) }),
    [55000, 48000]
  );
  eq(
    "the venue refused the take-profit: the stop-loss only",
    levels({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: false }, { kind: "sl", ok: true }] }) }),
    [null, 48000]
  );
  eq(
    "the venue refused the stop-loss: the take-profit only",
    levels({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: true }, { kind: "sl", ok: false }] }) }),
    [55000, null]
  );
  eq(
    "both refused: neither, and the fill still prompts",
    levels({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: false }, { kind: "sl", ok: false }] }) }),
    [null, null]
  );
  eq("levels sent, the answer lists none: neither", levels(both), [null, null]);
  eq(
    "an accepted level with no price in the answer and none sent: not taken",
    levels({ takeProfit: null, stopLoss: null, order: filledOrder({ attached: [{ kind: "tp", ok: true }] }) }),
    [null, null]
  );
  eq(
    "the price is the venue's: the typed level rounded to the market's step",
    levels({
      takeProfit: 55000.123,
      stopLoss: 47999.96,
      order: filledOrder({ attached: [{ kind: "tp", ok: true, triggerPx: "55000" }, { kind: "sl", ok: true, triggerPx: "48000" }] }),
    }),
    [55000, 48000]
  );
  eq(
    "an accepted level whose answer has no price: the level as typed",
    levels({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: true, triggerPx: "" }, { kind: "sl", ok: true }] }) }),
    [55000, 48000]
  );
  eq(
    "a refused level is not taken even with a price in the answer",
    levels({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: false, triggerPx: "55000" }, { kind: "sl", ok: true, triggerPx: "48000" }] }) }),
    [null, 48000]
  );
  eq(
    "only a take-profit sent and accepted",
    levels({ takeProfit: 55000, order: filledOrder({ attached: [{ kind: "tp", ok: true }] }) }),
    [55000, null]
  );
  eq(
    "a level of zero is no level",
    levels({ takeProfit: 0, stopLoss: 48000, order: filledOrder({ attached: [{ kind: "tp", ok: true }, { kind: "sl", ok: true }] }) }),
    [null, 48000]
  );

  // An answer of the wrong shape never throws: this runs inside the ticket's
  // send, where a throw would be reported as "no reply" about a filled order.
  const odd = (attached: unknown, order: unknown = undefined) => {
    try {
      const p = fillThesisPrompt(input({ ...both, order: (order ?? { ...filledOrder(), attached }) as FillAnswer }));
      return p ? [p.takeProfitUsd, p.stopLossUsd] : "no prompt";
    } catch {
      return "THREW";
    }
  };
  eq("levels listed as null: neither, no throw", odd(null), [null, null]);
  eq("levels listed as an object: neither, no throw", odd({ tp: true }), [null, null]);
  eq("levels listed with a null entry: the real one still counts", odd([null, { kind: "sl", ok: true }]), [null, 48000]);
  eq("`ok` that is not exactly true does not count", odd([{ kind: "tp", ok: "yes" }, { kind: "sl", ok: 1 }]), [null, null]);
  eq("an answer that is a string: no prompt, no throw", odd(undefined, "filled"), "no prompt");
  eq("an answer that is a number: no prompt, no throw", odd(undefined, 7), "no prompt");

  // The exit price the modal pre-fills from them (the prompt's own rule):
  // the take-profit, else the stop-loss, and none when the venue took neither.
  const exit = (o: Partial<In>) => {
    const p = fillThesisPrompt(input(o));
    return p ? exitFromPrefill(p) : "no prompt";
  };
  eq("exit: the accepted take-profit", exit({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: true }, { kind: "sl", ok: true }] }) }), 55000);
  eq("exit: the stop-loss when the take-profit was refused", exit({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: false }, { kind: "sl", ok: true }] }) }), 48000);
  eq("exit: none when both were refused", exit({ ...both, order: filledOrder({ attached: [{ kind: "tp", ok: false }, { kind: "sl", ok: false }] }) }), null);

  // ── the leverage ──────────────────────────────────────────────────────────
  let asked = 0;
  const reads = (v: number | null) => async () => {
    asked++;
    return v;
  };
  eq("an open position's own leverage is used", await fillLeverage(10, reads(3)), 10);
  eq("and the venue is not asked for it", asked, 0);
  eq("no position before: the account's setting is asked for", await fillLeverage(null, reads(20)), 20);
  eq("asked once", asked, 1);
  eq("not held, and the read answers nothing: none", await fillLeverage(undefined, reads(null)), null);
  eq("not held, and the read answers zero: none", await fillLeverage(null, reads(0)), null);
  eq("a held figure that is not one falls back to the read", await fillLeverage(0, reads(5)), 5);
  eq(
    "a read that fails: none, never a rejection",
    await fillLeverage(null, async () => {
      throw new Error("no reply");
    }),
    null
  );

  console.log(failed === 0 ? "\nall checks passed" : `\n${failed} check(s) FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
