// Self-check for what a perps order hands the after-trade screens
// (fillPostTrade.ts). Run:
//   npx tsx src/features/perps/fillPostTrade.check.ts
import { fillPostTrade, type FillAnswer } from "./fillPostTrade";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const filled: FillAnswer = { status: "filled", oid: 77, size: "0.01", avgPx: "50000" };
const order = { ok: true, order: filled, coin: "BTC", buy: true, ownAccount: true, priorSize: 0, leverage: 10 };
const tp = (triggerPx: string, ok = true) => ({ kind: "tp" as const, ok, triggerPx });
const sl = { kind: "sl" as const, ok: true, triggerPx: "46000" };

const long = fillPostTrade({ ...order, order: { ...filled, attached: [tp("56000"), sl] } });
eq("a long: what was traded", [long?.asset.name, long?.asset.ticker, long?.asset.chain, long?.id], ["Bitcoin", "BTC-PERP", "hyperevm", "hl-testnet:77"]);
eq("…and the trade, with its take profit", long?.fill, {
  venue: "hl-testnet", oid: 77, coin: "BTC", side: "LONG", entryUsd: 50000, sizeUsd: 500, leverage: 10, takeProfitUsd: 56000,
});
const short = fillPostTrade({ ...order, coin: "ETH", buy: false, leverage: 5, order: { ...filled, size: "1", avgPx: "1500", attached: [tp("1400")] } });
eq("a short", [short?.side, short?.fill?.side, short?.fill?.leverage, short?.fill?.takeProfitUsd, short?.fill?.sizeUsd], ["SHORT", "SHORT", 5, 1400, 1500]);

eq("no take profit: no exit", long && fillPostTrade(order)?.fill?.takeProfitUsd, null);
eq("only a stop: no exit", fillPostTrade({ ...order, order: { ...filled, attached: [sl] } })?.fill?.takeProfitUsd, null);
eq("one the venue refused: no exit", fillPostTrade({ ...order, order: { ...filled, attached: [tp("56000", false)] } })?.fill?.takeProfitUsd, null);
eq("no leverage on the ticket: none said", fillPostTrade({ ...order, leverage: null })?.fill?.leverage, null);
eq("filled in part: the part", fillPostTrade({ ...order, order: { ...filled, partFilled: "0.004" } })?.fill?.sizeUsd, 200);

eq("a resting order: nothing", fillPostTrade({ ...order, order: { ...filled, status: "resting" } }), null);
eq("one that closed a short: nothing", fillPostTrade({ ...order, priorSize: -0.02 }), null);
eq("one that added to a long", fillPostTrade({ ...order, priorSize: 0.02 })?.side, "LONG");
eq("the shared test wallet: nothing", fillPostTrade({ ...order, ownAccount: false }), null);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
