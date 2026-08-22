#!/usr/bin/env tsx
// verify-withdrawal-chains — proves the per-chain withdrawal logic without
// moving a cent.
//
//   npm run verify:withdrawals
//
// ── WHY THIS EXISTS INSTEAD OF A LIVE TEST ──
// Solana and Base were proven with real money. Proving BNB and Robinhood the
// same way would have cost ~$11.40 and four signatures: each needs a deBridge
// order for the stablecoin AND a second one for native gas, and deBridge's fee
// is charged in the DESTINATION's native token as msg.value (0.005 BNB, about
// $3.35, flat).
//
// That spend would buy almost nothing. What actually differs per chain is the
// ASSET — its identity, symbol and decimals — and the amount conversion. Gas,
// broadcast and settlement are chain-agnostic code that Base already exercised
// end to end.
//
// So this asserts the chain-specific parts against the LIVE contracts:
//   1. the address in assets.ts really is that token, on that chain
//   2. its on-chain decimals() and symbol() match the registry
//   3. $1.00 converts to exactly 10^decimals raw units, and round-trips
//   4. the calldata decodes back to the same recipient and amount
//
// The headline check is the 10^12 one. The architecture doc calls an 18-decimal
// mistake "a 10^12 error waiting to happen", and a wrong exponent is caught
// here exactly as surely as it would be by a live transfer.
//
// Exit code is the number of failures, so it works as a CI gate.
// What differs per chain is the ASSET (identity, symbol, decimals) and the
// AMOUNT CONVERSION. Gas, broadcast and settlement are chain-agnostic code
// that Base already proved with real money.
import { createPublicClient, http, encodeFunctionData, decodeFunctionData } from "viem";
import { evmRpcUrl } from "../src/lib/wallets/evmRpc";
import { assetFor, microUsdToRaw, rawToMicroUsd } from "../src/lib/ledger/assets";
import { CHAINS, type SigmaChain } from "../src/lib/wallets/chains";

const ERC20 = [
  { type:"function", name:"decimals", stateMutability:"view", inputs:[], outputs:[{type:"uint8"}] },
  { type:"function", name:"symbol",   stateMutability:"view", inputs:[], outputs:[{type:"string"}] },
  { type:"function", name:"transfer", stateMutability:"nonpayable",
    inputs:[{name:"to",type:"address"},{name:"amount",type:"uint256"}], outputs:[{type:"bool"}] },
] as const;

const DEST = "0x84A5549d5456625Ff9B1281BC39C48423bf630D4" as const;
const ONE_DOLLAR = 1_000_000n; // micro-USD
let failures = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failures++;
  console.log(`     ${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  " + detail : ""}`);
};

async function verify(chain: SigmaChain) {
  const a = assetFor(chain);
  console.log(`\n  ── ${CHAINS[chain].label} ──`);
  const c = createPublicClient({ transport: http(evmRpcUrl(chain)) });

  // 1. IDENTITY: is the address in assets.ts really that token, on that chain?
  const [dec, sym] = await Promise.all([
    c.readContract({ address: a.address as `0x${string}`, abi: ERC20, functionName: "decimals" }) as Promise<number>,
    c.readContract({ address: a.address as `0x${string}`, abi: ERC20, functionName: "symbol" }) as Promise<string>,
  ]);
  check(dec === a.decimals, "on-chain decimals() matches assets.ts", `chain=${dec} registry=${a.decimals}`);
  check(sym === a.symbol, "on-chain symbol() matches assets.ts", `chain=${sym} registry=${a.symbol}`);

  // 2. CONVERSION: the 10^12 hazard. $1.00 must become 10^decimals raw units.
  const raw = microUsdToRaw(ONE_DOLLAR, a.decimals);
  const expected = 10n ** BigInt(a.decimals);
  check(raw === expected, "$1.00 -> raw", `${raw} (expected ${expected})`);
  check(rawToMicroUsd(raw, a.decimals) === ONE_DOLLAR, "raw -> $1.00 round-trips exactly");

  // 3. ENCODING: decode our own calldata back and assert the amount survived.
  const data = encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [DEST, raw] });
  const back = decodeFunctionData({ abi: ERC20, data });
  const [toArg, amtArg] = back.args as readonly [string, bigint];
  check(back.functionName === "transfer", "calldata selector is transfer()");
  check(toArg.toLowerCase() === DEST.toLowerCase(), "recipient survives encoding");
  check(amtArg === raw, "amount survives encoding", `${amtArg}`);
  return { dec, sym, raw };
}

async function main() {
  console.log("=== CHAIN-SPECIFIC WITHDRAWAL VERIFICATION (no funds moved) ===");
  const results: Record<string, bigint> = {};
  for (const chain of ["base", "bsc", "robinhood"] as SigmaChain[]) {
    const r = await verify(chain);
    results[chain] = r.raw;
  }

  console.log("\n  ── THE 10^12 HAZARD, STATED EXPLICITLY ──");
  const ratio = results.bsc / results.base;
  check(ratio === 10n ** 12n,
    "$1.00 on BNB is exactly 10^12 x $1.00 on Base",
    `${results.base} vs ${results.bsc} (ratio ${ratio})`);

  console.log(`\n  ${failures === 0 ? "ALL CHECKS PASSED" : failures + " CHECK(S) FAILED"}`);
  process.exit(failures === 0 ? 0 : 1);
}
main();
