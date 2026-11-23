#!/usr/bin/env tsx
// Sigma Perps — READ-ONLY check of the CCTP deposit calldata against the LIVE
// Arbitrum Sepolia contracts. Sends NOTHING: every chain call is eth_call /
// eth_estimateGas. Uses only the throwaway e2e account under ~/.sigma-perps/
// (key never printed) to sign an off-chain ReceiveWithAuthorization that
// expires in 2 minutes, so the simulation can run as that address.
//
//   npx tsx scripts/perps-deposit-verify.ts [--amount 6] [--key-file <path>]
//
// What it shows: the route's on-chain pins (extension.token() == pinned USDC,
// decimals 6), the fee endpoint, the throwaway's balances, then the app's own
// calldata (hl/deposit.ts buildDepositCall + assertDepositCall) simulated from
// the throwaway — and, for contrast, the same call with a corrupted signature.
// With no faucet funds on the throwaway the real call must revert at the
// token transfer (balance), not at decoding or the signature.
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BaseError, createPublicClient, encodeAbiParameters, http, keccak256, numberToHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { checkedSignature } from "../src/features/perps/hl/approvals";
import {
  AUTH_TTL_S,
  assertDepositCall,
  buildDepositCall,
  buildReceiveAuth,
  cctpRoute,
  depositMaxFee,
  fetchForwardFee,
  readDepositReadiness,
  unitsToUsd,
  usdToUnits,
  verifyRouteOnChain,
} from "../src/features/perps/hl/deposit";

const argv = process.argv.slice(2);
const dir = join(homedir(), ".sigma-perps");
const ki = argv.indexOf("--key-file");
const keyFile = ki >= 0 ? argv[ki + 1] : join(dir, readdirSync(dir).find((f) => f.startsWith("e2e-throwaway-"))!);
const saved = JSON.parse(readFileSync(keyFile, "utf8")) as { network: string; address: Hex; key: Hex };
if (saved.network !== "testnet") throw new Error("Key file is not a test-network throwaway.");
const account = privateKeyToAccount(saved.key);
const ai = argv.indexOf("--amount");
const amount = ai >= 0 ? argv[ai + 1] : "6";

const reason = (e: unknown) => {
  if (e instanceof BaseError) {
    const r = e.walk() as { reason?: string; shortMessage?: string; details?: string } | null;
    return r?.reason ?? r?.details ?? e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
};

async function main() {
  const route = cctpRoute();
  const user = saved.address.toLowerCase() as Hex;
  console.log(`Route: ${route.chainName} (${route.chainId}) → domain ${route.destinationDomain}`);
  await verifyRouteOnChain();
  console.log("on-chain pins: extension.token() == pinned USDC, USDC decimals() == 6 — OK");
  const quote = await fetchForwardFee();
  console.log(`fee row (Fast Transfer): forwarding $${unitsToUsd(quote.forwardUnits)}, protocol ${Number(quote.protocolMilliBps) / 1000} bps`);
  const r = await readDepositReadiness(user);
  console.log(`throwaway ${user}: gas ${r.gasWei} wei, dollars $${unitsToUsd(r.usdcUnits)}`);

  const units = usdToUnits(amount);
  if (units === null) throw new Error("bad --amount");
  const fee = depositMaxFee(units, quote);
  console.log(`maxFee for \$${unitsToUsd(units)}: \$${unitsToUsd(fee)}`);
  const nowS = Math.floor(Date.now() / 1000);
  // validBefore = now + 120 s: the off-chain authorisation dies in 2 minutes.
  const auth = buildReceiveAuth(user, units, nowS - AUTH_TTL_S + 120);
  const sig = await account.signTypedData({
    domain: auth.domain,
    types: auth.types,
    primaryType: auth.primaryType,
    message: auth.message as unknown as Record<string, unknown>,
  });
  const parts = await checkedSignature(auth, sig, user);
  const call = buildDepositCall(auth.message, parts, fee);
  assertDepositCall(call, user, units);
  console.log(`calldata built + asserted: ${(call.data.length - 2) / 2} bytes, selector ${call.data.slice(0, 10)}`);

  const c = createPublicClient({ transport: http(route.rpc) });
  try {
    await c.call({ account: user, to: call.to, data: call.data });
    console.log("eth_call (real signature): SUCCEEDED (the throwaway holds enough dollars)");
  } catch (e) {
    console.log(`eth_call (real signature): reverted — ${reason(e)}`);
  }
  try {
    const gas = await c.estimateGas({ account: user, to: call.to, data: call.data });
    console.log(`estimateGas: ${gas}`);
  } catch (e) {
    console.log(`estimateGas: reverted — ${reason(e)}`);
  }
  // The same call with the throwaway's token balance overridden IN THE
  // SIMULATION ONLY (FiatToken v2.2 keeps balances in storage slot 9), so the
  // burn, the CCTP message and the hook data are exercised end to end.
  const slotKey = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [user, 9n]));
  try {
    await c.call({
      account: user,
      to: call.to,
      data: call.data,
      stateOverride: [{ address: route.usdc, stateDiff: [{ slot: slotKey, value: numberToHex(units, { size: 32 }) }] }],
    });
    console.log(`eth_call (real signature, simulated $${unitsToUsd(units)} balance): SUCCEEDED`);
  } catch (e) {
    console.log(`eth_call (real signature, simulated balance): reverted — ${reason(e)}`);
  }
  const bad = buildDepositCall(auth.message, { ...parts, s: `0x${"11".repeat(32)}` as Hex }, fee);
  try {
    await c.call({ account: user, to: bad.to, data: bad.data });
    console.log("eth_call (corrupted signature): SUCCEEDED (unexpected)");
  } catch (e) {
    console.log(`eth_call (corrupted signature): reverted — ${reason(e)}`);
  }
}

main().catch((e) => {
  console.error(`FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
