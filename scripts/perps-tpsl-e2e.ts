#!/usr/bin/env tsx
// Sigma Perps — live proof of the per-position TP/SL save on the TEST network.
// Uses the throwaway e2e account kept under ~/.sigma-perps/ (never a real
// person's wallet; key never printed). Signs with the throwaway itself, through
// the same shared core the app uses (hl/exec.ts), on test-network clients only.
//
//   npx tsx scripts/perps-tpsl-e2e.ts --i-approve-testnet-send [--key-file <path>]
//
// Steps: open a $12 BTC market long → set TP and SL on the position → read the
// triggers → change only the TP (replace the shown TP) → read again → clear
// both → Close All → flat and nothing resting. Prints a pass/fail table.
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { ExchangeClient } from "@nktkas/hyperliquid";
import { testnetInfo, testnetTransport, assertTestnetClient } from "../src/features/perps/hl/testnetClients";
import {
  universeCache,
  placeOrder,
  setPositionTpsl,
  closeAllPositions,
  type ExecContext,
} from "../src/features/perps/hl/exec";

if (!process.argv.includes("--i-approve-testnet-send")) {
  console.error("REFUSED: this script SENDS to the test network. Re-run with --i-approve-testnet-send.");
  process.exit(1);
}

type Hex = `0x${string}`;
const dir = join(homedir(), ".sigma-perps");
const arg = process.argv.indexOf("--key-file");
const keyFile = arg > 0 ? process.argv[arg + 1] : join(dir, readdirSync(dir).find((f) => f.startsWith("e2e-throwaway-"))!);
const saved = JSON.parse(readFileSync(keyFile, "utf8")) as { network: string; address: Hex; key: Hex };
if (saved.network !== "testnet") throw new Error("Key file is not a test-network throwaway.");

const results: { step: string; ok: boolean; detail: string }[] = [];
const check = (step: string, ok: boolean, detail = "") => {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const info = testnetInfo();
  const exchange = new ExchangeClient({ transport: testnetTransport(), wallet: privateKeyToAccount(saved.key) });
  assertTestnetClient(exchange);
  const uni = universeCache(info);
  let halted = false;
  const ctx: ExecContext = {
    exchange: () => exchange,
    info,
    user: () => saved.address,
    isHalted: () => halted,
    setHalted: (on) => (halted = on),
    ...uni,
  } as ExecContext;
  console.log(`Throwaway (public): ${saved.address}`);

  const triggers = async () =>
    (await info.frontendOpenOrders({ user: saved.address })).filter((o) => o.coin === "BTC" && o.isTrigger);

  // 1. open
  const opened = await placeOrder(ctx, { coin: "BTC", side: "buy", type: "market", price: null, sizeUsd: 12 });
  check("open $12 BTC long", opened.status === "filled", `${opened.status} ${JSON.stringify(opened).slice(0, 120)}`);
  await sleep(2000);
  const st = await info.clearinghouseState({ user: saved.address });
  const pos = st.assetPositions.find((p) => p.position.coin === "BTC")?.position;
  check("position present", !!pos && Number(pos.szi) > 0, `size ${pos?.szi} entry ${pos?.entryPx}`);
  const entry = Number(pos?.entryPx ?? 0);

  try {
    // 2. set TP and SL
    const tp1 = Math.round(entry * 1.05);
    const sl1 = Math.round(entry * 0.95);
    const set1 = await setPositionTpsl(ctx, { coin: "BTC", takeProfit: tp1, stopLoss: sl1 });
    check("set TP and SL", set1.set.length === 2 && set1.set.every((s) => s.ok), JSON.stringify(set1));
    await sleep(1500);
    let t = await triggers();
    const tpOrder = t.find((o) => o.orderType.toLowerCase().includes("take profit"));
    const slOrder = t.find((o) => o.orderType.toLowerCase().includes("stop"));
    check(
      "both triggers resting, reduce-only, closing side, full size",
      t.length === 2 && t.every((o) => o.reduceOnly && o.side === "A" && o.isPositionTpsl === true),
      t.map((o) => `${o.orderType} @${o.triggerPx} sz ${o.sz} ro=${o.reduceOnly} pos=${o.isPositionTpsl}`).join(" | "),
    );

    // 3. change only the TP
    const tp2 = Math.round(entry * 1.06);
    const set2 = await setPositionTpsl(ctx, {
      coin: "BTC",
      takeProfit: tp2,
      stopLoss: sl1,
      replace: [tpOrder?.oid, slOrder?.oid].filter((x): x is number => typeof x === "number"),
    });
    check("move TP", set2.set.every((s) => s.ok) && !set2.cancelError, JSON.stringify(set2));
    await sleep(1500);
    t = await triggers();
    check(
      "exactly one TP (new level) and one SL",
      t.length === 2 && t.some((o) => Number(o.triggerPx) === tp2) && t.some((o) => Number(o.triggerPx) === sl1),
      t.map((o) => `${o.orderType} @${o.triggerPx}`).join(" | "),
    );

    // 4. clear both
    const set3 = await setPositionTpsl(ctx, {
      coin: "BTC",
      takeProfit: null,
      stopLoss: null,
      replace: t.map((o) => o.oid),
    });
    await sleep(1500);
    t = await triggers();
    check("clear both", t.length === 0, `${JSON.stringify(set3)} | resting ${t.length}`);
  } finally {
    // 5. close
    const closed = await closeAllPositions(ctx);
    await sleep(2000);
    const after = await info.clearinghouseState({ user: saved.address });
    const open = await info.frontendOpenOrders({ user: saved.address });
    check(
      "Close All, flat, nothing resting",
      after.assetPositions.length === 0 && open.length === 0,
      `${closed.map((c) => `${c.coin}:${c.ok ? "closed" : c.error}`).join(",")} | value ${after.marginSummary.accountValue}`,
    );
  }

  console.log("\nstep | result | detail");
  for (const r of results) console.log(`${r.step} | ${r.ok ? "PASS" : "FAIL"} | ${r.detail}`);
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
