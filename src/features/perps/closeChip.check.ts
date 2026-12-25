// Self-check for the single-market close (founder, 2026-11-23): the close
// route's market-name check (hl/exec.ts parseCloseCoin), WHICH positions a
// close sends for (positionsToClose), closeAllPositions with a market filter
// against a FAKE context that signs nothing (its exchange throws on use, so
// every attempted close is recorded as a failure on its own market), and the
// chart close chip's two-press decision (closeChip.ts). Run:
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/perps/closeChip.check.ts
import { TransportError, type ExchangeClient, type InfoClient } from "@nktkas/hyperliquid";
import { closeAllPositions, parseCloseCoin, positionsToClose, type ExecContext } from "./hl/exec";
import { testnetTransport } from "./hl/testnetClients";
import { closeChipKey, closeChipPress, nextChipsFit } from "./closeChip";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

// ── parseCloseCoin ─────────────────────────────────────────────────────
eq("absent → every position", parseCloseCoin(undefined), { ok: true, coin: null });
eq("plain market", parseCloseCoin("BTC"), { ok: true, coin: "BTC" });
eq("lower-case prefix market", parseCloseCoin("kPEPE"), { ok: true, coin: "kPEPE" });
eq("builder market", parseCloseCoin("xyz:TSLA"), { ok: true, coin: "xyz:TSLA" });
eq("null refused", parseCloseCoin(null).ok, false);
eq("empty refused", parseCloseCoin("").ok, false);
eq("number refused", parseCloseCoin(7).ok, false);
eq("array refused", parseCloseCoin(["BTC"]).ok, false);
eq("space refused", parseCloseCoin("BTC ETH").ok, false);
eq("two prefixes refused", parseCloseCoin("a:b:c").ok, false);
eq("path refused", parseCloseCoin("../BTC").ok, false);
eq("too long refused", parseCloseCoin("A".repeat(21)).ok, false);
eq("refusal wording", parseCloseCoin("<x>"), { ok: false, error: "Unknown market." });

// ── positionsToClose ───────────────────────────────────────────────────
const rows = [
  { coin: "BTC", szi: "0.01" },
  { coin: "ETH", szi: "-1.5" },
  { coin: "SOL", szi: "0" },
  { coin: "DOGE", szi: "0.0" },
];
const coins = (r: { close: { coin: string }[]; missing: boolean }) => ({ coins: r.close.map((x) => x.coin), missing: r.missing });
eq("all: every non-zero row", coins(positionsToClose(rows)), { coins: ["BTC", "ETH"], missing: false });
eq("all with null coin", coins(positionsToClose(rows, null)), { coins: ["BTC", "ETH"], missing: false });
eq("one coin", coins(positionsToClose(rows, "ETH")), { coins: ["ETH"], missing: false });
eq("coin with no position", coins(positionsToClose(rows, "AVAX")), { coins: [], missing: true });
eq("zero-size row is no position", coins(positionsToClose(rows, "SOL")), { coins: [], missing: true });
eq("zero-size decimal row", coins(positionsToClose(rows, "DOGE")), { coins: [], missing: true });
eq("flat account, all", coins(positionsToClose([])), { coins: [], missing: false });

// ── closeAllPositions with a filter, against a fake context ────────────
async function runClose(coin?: string | null, answer?: (market: number) => unknown) {
  let signs = 0;
  const ctx: ExecContext = {
    exchange: () => {
      signs++;
      if (!answer) throw new Error("fake: nothing is signed here");
      const order = async ({ orders }: { orders: { a: number }[] }) => ({ response: { data: { statuses: [answer(orders[0].a)] } } });
      return { config_: { transport: testnetTransport() }, order } as unknown as ExchangeClient;
    },
    info: {
      clearinghouseState: async () => ({
        assetPositions: rows.map((position) => ({ position })),
      }),
      metaAndAssetCtxs: async () => [{}, [{ midPx: "90000", oraclePx: "90000" }, { midPx: "3000", oraclePx: "3000" }, { midPx: "150" }, { midPx: "0.2" }]],
    } as unknown as InfoClient,
    user: () => "0x0000000000000000000000000000000000000001",
    isHalted: () => false,
    setHalted: () => {},
    universe: async () => [
      { name: "BTC", szDecimals: 5, maxLeverage: 40 },
      { name: "ETH", szDecimals: 4, maxLeverage: 25 },
      { name: "SOL", szDecimals: 2, maxLeverage: 20 },
      { name: "DOGE", szDecimals: 0, maxLeverage: 10 },
    ],
    storeUniverse: () => {},
  };
  const results = await closeAllPositions(ctx, coin === undefined ? undefined : { coin });
  return { results: results.map((r) => ({ coin: r.coin, ok: r.ok, ...(r.ok ? {} : { error: r.error }) })), signs, rows: results };
}
const SIGN_ERR = "fake: nothing is signed here";
const said = ({ results, signs }: Awaited<ReturnType<typeof runClose>>) => ({ results, signs });

async function main() {
  eq("close all attempts every open market", said(await runClose()), {
    results: [
      { coin: "BTC", ok: false, error: SIGN_ERR },
      { coin: "ETH", ok: false, error: SIGN_ERR },
    ],
    signs: 2,
  });
  eq("close one market attempts only it", said(await runClose("ETH")), {
    results: [{ coin: "ETH", ok: false, error: SIGN_ERR }],
    signs: 1,
  });
  eq("close a flat market: one failure, nothing signed", said(await runClose("AVAX")), {
    results: [{ coin: "AVAX", ok: false, error: "No open position on this market." }],
    signs: 0,
  });
  eq("close a zero-size row: one failure, nothing signed", said(await runClose("SOL")), {
    results: [{ coin: "SOL", ok: false, error: "No open position on this market." }],
    signs: 0,
  });

  // ── an answer that never comes, and one that is not the whole of it ──
  const none = () => {
    throw new TransportError("timed out");
  };
  const thrown = await runClose("ETH", none).then(() => null, (e: unknown) => e);
  eq("one market, no answer: thrown, for the caller to find out", thrown instanceof TransportError, true);
  const all = await runClose(null, (market) => (market === 0 ? none() : { filled: { oid: 7, avgPx: "3001", totalSz: "1.5" } })).catch(() => null);
  eq("every market, one with no answer: its own line, and the rest go on", all?.rows.map((r) => r.ok), [false, true]);
  eq("a close says which order it was", all?.rows[1].oid, 7);
  const part = await runClose("ETH", () => ({ filled: { oid: 8, avgPx: "3001", totalSz: "0.5" } }));
  eq("part of it: not closed, and how much went", part.rows.map(({ ok, oid, size, filled }) => ({ ok, oid, size, filled })), [{ ok: false, oid: 8, size: "1.5", filled: "0.5" }]);

  // ── closeChipPress ───────────────────────────────────────────────────
  const base = { armed: false, locked: false, canClose: true, detail: 1 };
  eq("first press arms", closeChipPress(base), "arm");
  eq("second press sends", closeChipPress({ ...base, armed: true }), "send");
  eq("keyboard press (detail 0) arms", closeChipPress({ ...base, detail: 0 }), "arm");
  eq("keyboard press confirms", closeChipPress({ ...base, armed: true, detail: 0 }), "send");
  eq("double-click tail dropped (armed)", closeChipPress({ ...base, armed: true, detail: 2 }), "drop");
  eq("double-click tail dropped (rest)", closeChipPress({ ...base, detail: 2 }), "drop");
  eq("lock held drops", closeChipPress({ ...base, armed: true, locked: true }), "drop");
  eq("trading off drops", closeChipPress({ ...base, armed: true, canClose: false }), "drop");
  eq("size change changes the key", closeChipKey("SOL", 2) === closeChipKey("SOL", 1.5), false);
  eq("market change changes the key", closeChipKey("SOL", 2) === closeChipKey("BTC", 2), false);
  eq("same position, same key", closeChipKey("SOL", 2) === closeChipKey("SOL", 2), true);


  // ── nextChipsFit ─────────────────────────────────────────────────────
  eq("fits: stays full", nextChipsFit(0, false), 0);
  eq("overflow: drop the figures", nextChipsFit(0, true), 1);
  eq("overflow: pencil only", nextChipsFit(1, true), 2);
  eq("overflow: hide the chips", nextChipsFit(2, true), 3);
  eq("overflow at the least: stays hidden", nextChipsFit(3, true), 3);
  eq("fits after a step: holds, never climbs", nextChipsFit(2, false), 2);

  console.log(failed ? `\n${failed} FAILED` : "\nall pass");
  process.exitCode = failed ? 1 : 0;
}
void main();
