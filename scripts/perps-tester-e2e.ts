#!/usr/bin/env tsx
// Sigma Perps — end-to-end proof of per-tester trading on the TEST network.
// NOT RUN BY ANY CI OR BUILD. It SENDS to the test network, so it refuses to
// start without --i-approve-testnet-send (the founder approves each run).
//
//   npx tsx --env-file=.env.local scripts/perps-tester-e2e.ts --i-approve-testnet-send
//
// What it does, with a THROWAWAY master generated for this run (its key is
// never printed; it is kept 0600 under ~/.sigma-perps/ so a crashed run can be
// recovered; only its address is shown):
//   0. prints the throwaway's address and waits for it to be funded — fund it
//      with the funding tool from another terminal:
//        npx tsx --env-file=.env.local scripts/perps-testnet-fund.ts --amount 15 --to <address>   (dry run)
//        … --send                                                                                 (founder)
//   1. snapshots the shared test wallet (HL_TESTNET_USER_ADDRESS) and the builder;
//   2. the throwaway signs approveBuilderFee and approveAgent with EXACTLY the
//      typed data the app's bridge builds (hl/approvals.ts), and posts them;
//   3. a $MIN market long with Take Profit and Stop Loss through the shared
//      core (hl/exec.ts placeOrder) signed by the new agent;
//   4. reads the throwaway's account: the position, the fills (fee token
//      USDC, builderFee > 0) and the open TP/SL triggers;
//   5. an unapproved key and an agent-signed usdSend must both be REFUSED;
//   6. Close All (hl/exec.ts closeAllPositions) and cancel any leftovers;
//   7. re-reads the shared wallet and the builder: the shared wallet must be
//      unchanged; the builder may move only by the builder fee;
//   and prints a pass/fail table. Exit code 1 on any failure.
//
// Test network only: every client comes from hl/testnetClients.ts.
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { signUserSignedAction } from "@nktkas/hyperliquid/signing";
import { UsdSendTypes } from "@nktkas/hyperliquid/api/exchange";
import { BUILDER_ADDRESS, BUILDER_FEE_TENTHS_BP, PERPS_AGENT_TTL_DAYS } from "../src/features/perps/config";
import { buildTestnetApproval, checkedSignature, type TestnetApprovalRequest } from "../src/features/perps/hl/approvals";
import * as exec from "../src/features/perps/hl/exec";
import { agentExchange, postTestnetApproval, testnetInfo, testnetTransport } from "../src/features/perps/hl/testnetClients";

type Hex = `0x${string}`;
const COIN = "BTC";
const SIZE_USD = 12;
const FUND_WAIT_MS = 15 * 60_000;
const KEY_DIR = join(homedir(), ".sigma-perps");

if (!process.argv.includes("--i-approve-testnet-send")) {
  console.error("REFUSED: this script SENDS to the test network. Re-run with --i-approve-testnet-send once the founder has approved this run.");
  process.exit(1);
}

const results: { step: string; ok: boolean; detail: string }[] = [];
const check = (step: string, ok: boolean, detail = "") => {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const info = testnetInfo();
  const masterKey = generatePrivateKey();
  const master = privateKeyToAccount(masterKey);
  const user = master.address.toLowerCase() as Hex;
  // Kept (never printed) so a crashed run's funds and position can be
  // recovered: 0600 in a 0700 folder outside every worktree. Test network only.
  mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
  const keyFile = join(KEY_DIR, `e2e-throwaway-${user}.json`);
  writeFileSync(keyFile, JSON.stringify({ network: "testnet", address: user, key: masterKey, at: new Date().toISOString() }), { mode: 0o600 });
  console.log(`Throwaway key kept for recovery at ${keyFile} (not printed). Delete it once the run is clean.`);
  const shared = (process.env.HL_TESTNET_USER_ADDRESS?.toLowerCase() ?? null) as Hex | null;
  const builder = BUILDER_ADDRESS as Hex | null;
  console.log(`Throwaway master (public): ${user}`);
  console.log(`Fund it now from another terminal with scripts/perps-testnet-fund.ts (--amount 15 --to ${user}).`);

  // 0. wait for funds
  const t0 = Date.now();
  let funded = false;
  while (Date.now() - t0 < FUND_WAIT_MS) {
    const [perp, spot] = await Promise.all([
      info.clearinghouseState({ user }).catch(() => null),
      info.spotClearinghouseState({ user }).catch(() => null),
    ]);
    const v = Number(perp?.marginSummary.accountValue ?? 0) + Number(spot?.balances.find((b) => b.coin === "USDC")?.total ?? 0);
    if (v > 0) {
      funded = true;
      check("funded", true, `perps ${perp?.marginSummary.accountValue ?? "?"}, spot USDC ${spot?.balances.find((b) => b.coin === "USDC")?.total ?? "0"}`);
      break;
    }
    await sleep(10_000);
  }
  if (!funded) {
    check("funded", false, "no test USDC arrived within 15 minutes");
    return;
  }

  // 1. snapshots
  const snap = async (a: Hex | null) =>
    a
      ? {
          value: Number((await info.clearinghouseState({ user: a })).marginSummary.accountValue),
          fills: (await info.userFills({ user: a })).length,
          orders: (await info.frontendOpenOrders({ user: a })).length,
        }
      : null;
  const sharedBefore = await snap(shared);
  const builderBefore = await snap(builder);

  // 2. approvals, signed by the throwaway as master with the bridge's typed data
  const signAndPost = async (request: TestnetApprovalRequest) => {
    const { action, typedData } = buildTestnetApproval(request);
    const sig = await master.signTypedData({
      domain: typedData.domain,
      types: typedData.types,
      primaryType: typedData.primaryType,
      message: typedData.message,
    });
    await postTestnetApproval({ action, signature: await checkedSignature(typedData, sig, user), nonce: action.nonce });
  };
  if (builder) {
    try {
      await signAndPost({ kind: "approveBuilderFee" });
      const max = Number(await info.maxBuilderFee({ user, builder }));
      check("approveBuilderFee", max >= BUILDER_FEE_TENTHS_BP, `maxBuilderFee ${max} tenths bp`);
    } catch (e) {
      check("approveBuilderFee", false, exec.errorMessage(e));
    }
  } else {
    check("approveBuilderFee", false, "NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS is not set");
  }
  const agentKey = generatePrivateKey();
  const agentAddress = privateKeyToAccount(agentKey).address.toLowerCase() as Hex;
  try {
    await signAndPost({
      kind: "approveAgent",
      agentAddress,
      slot: "sigma-1",
      validUntil: Date.now() + PERPS_AGENT_TTL_DAYS * 86_400_000,
    });
    const agents = await info.extraAgents({ user });
    const mine = agents.find((a) => a.address.toLowerCase() === agentAddress);
    check("approveAgent", !!mine, mine ? `listed as "${mine.name}", validUntil ${mine.validUntil}` : "not listed");
  } catch (e) {
    check("approveAgent", false, exec.errorMessage(e));
  }

  // 3. order with TP/SL through the shared core, signed by the agent
  let halted = false;
  const cache = exec.universeCache(info);
  const ctxFor = (key: Hex): exec.ExecContext => {
    const ex = agentExchange(key);
    return {
      exchange: () => ex,
      info,
      user: () => user,
      isHalted: () => halted,
      setHalted: (on) => {
        halted = on;
      },
      universe: cache.universe,
      storeUniverse: cache.storeUniverse,
    };
  };
  const ctx = ctxFor(agentKey);
  let fills: Awaited<ReturnType<typeof info.userFills>> = [];
  // From here an order may be resting or filled: whatever throws, step 6
  // (Close All and the cancel sweep) runs in the finally.
  try {
    const [, ctxs] = await info.metaAndAssetCtxs();
    const uni = await cache.universe();
    const asset = uni.findIndex((u) => u.name === COIN);
    const mid = Number(ctxs[asset]?.midPx ?? ctxs[asset]?.markPx);
    let oid: number | null = null;
    try {
      const r = await exec.placeOrder(ctx, {
        coin: COIN,
        side: "buy",
        type: "market",
        price: null,
        sizeUsd: SIZE_USD,
        takeProfit: mid * 1.2,
        stopLoss: mid * 0.8,
      });
      oid = r.oid;
      check(
        "market order with TP/SL (agent-signed)",
        r.status === "filled" && (r.attached ?? []).every((a) => a.ok),
        `${r.status} ${r.size} @ ${r.avgPx ?? r.price}; attached ${(r.attached ?? []).map((a) => `${a.kind}:${a.ok ? "ok" : a.error}`).join(", ")}`
      );
    } catch (e) {
      check("market order with TP/SL (agent-signed)", false, exec.errorMessage(e));
    }
    await sleep(3000);

    // 4. the throwaway's own account
    const acct = await exec.readAccount(ctx);
    const pos = acct?.account.positions.find((p) => p.coin === COIN);
    check("position in the throwaway's account", !!pos && pos.size > 0, pos ? `size ${pos.size}` : "none");
    fills = await info.userFills({ user });
    const fill = fills.find((f) => f.oid === oid);
    check("fill recorded", !!fill, fill ? `px ${fill.px} sz ${fill.sz}` : "no fill for the order id");
    check("fee token is USDC", fill?.feeToken === "USDC", `feeToken ${fill?.feeToken ?? "?"}`);
    const bfee = fill && "builderFee" in fill && fill.builderFee != null ? Number(fill.builderFee) : 0;
    check("builder fee charged", bfee > 0, `builderFee ${bfee}`);
    const triggers = (await info.frontendOpenOrders({ user })).filter((o) => o.isTrigger);
    check("TP/SL triggers resting", triggers.length >= 2, `${triggers.length} trigger(s)`);

    // 5. refusals
    try {
      await exec.placeOrder(ctxFor(generatePrivateKey()), { coin: COIN, side: "buy", type: "market", price: null, sizeUsd: SIZE_USD });
      check("unapproved key refused", false, "the venue ACCEPTED an order from an unapproved key");
    } catch (e) {
      check("unapproved key refused", true, exec.errorMessage(e));
    }
    try {
      const nonce = Date.now();
      const action = {
        type: "usdSend" as const,
        signatureChainId: "0x66eee" as Hex,
        hyperliquidChain: "Testnet" as const,
        destination: (shared ?? user) as Hex,
        amount: "1",
        time: nonce,
      };
      const signature = await signUserSignedAction({ wallet: privateKeyToAccount(agentKey), action, types: UsdSendTypes });
      const res = await testnetTransport().request<{ status?: unknown; response?: unknown }>("exchange", { action, signature, nonce });
      check("agent cannot move funds", res?.status !== "ok", JSON.stringify(res).slice(0, 160));
    } catch (e) {
      check("agent cannot move funds", true, exec.errorMessage(e));
    }
  } catch (e) {
    check("steps 3-5", false, exec.errorMessage(e));
  } finally {
    // 6. close all and sweep — always, once an order may exist.
    try {
      const closed = await exec.closeAllPositions(ctx);
      check("Close All", closed.every((c) => c.ok), closed.map((c) => `${c.coin}:${c.ok ? "closed" : c.error}`).join(", ") || "nothing open");
    } catch (e) {
      check("Close All", false, exec.errorMessage(e));
    }
    try {
      const left = await info.frontendOpenOrders({ user });
      for (const o of left) {
        try {
          await exec.cancelOrder(ctx, o.coin, o.oid);
        } catch {
          // Reported below.
        }
      }
      await sleep(2000);
      const after = await exec.readAccount(ctx);
      check(
        "flat and nothing resting",
        (after?.account.positions.length ?? 1) === 0 && (after?.account.orders.length ?? 1) === 0,
        `${after?.account.positions.length ?? "?"} position(s), ${after?.account.orders.length ?? "?"} order(s)`
      );
    } catch (e) {
      check("flat and nothing resting", false, `${exec.errorMessage(e)} — recover with the key file named at the start`);
    }
  }

  // 7. the shared wallet untouched; the builder moved only by the fee
  const sharedAfter = await snap(shared);
  if (sharedBefore && sharedAfter) {
    check(
      "shared test wallet untouched",
      sharedAfter.fills === sharedBefore.fills && sharedAfter.orders === sharedBefore.orders,
      `fills ${sharedBefore.fills}→${sharedAfter.fills}, orders ${sharedBefore.orders}→${sharedAfter.orders}, value ${sharedBefore.value}→${sharedAfter.value}`
    );
  } else check("shared test wallet untouched", false, "HL_TESTNET_USER_ADDRESS not set");
  const builderAfter = await snap(builder);
  if (builderBefore && builderAfter) {
    const delta = builderAfter.value - builderBefore.value;
    const fees = fills.reduce((s, f) => s + ("builderFee" in f && f.builderFee != null ? Number(f.builderFee) : 0), 0);
    check(
      "builder moved only by the builder fee",
      builderAfter.fills === builderBefore.fills && delta >= -1e-9 && delta <= fees + 1e-6,
      `value Δ ${delta.toFixed(6)} vs fees ${fees.toFixed(6)} (fees may accrue as claimable rewards, not balance)`
    );
  } else check("builder moved only by the builder fee", false, "no builder configured");
}

main()
  .catch((e) => check("run", false, exec.errorMessage(e)))
  .finally(() => {
    console.log("\nstep | result | detail");
    for (const r of results) console.log(`${r.step} | ${r.ok ? "PASS" : "FAIL"} | ${r.detail}`);
    process.exit(results.every((r) => r.ok) && results.length > 0 ? 0 : 1);
  });
