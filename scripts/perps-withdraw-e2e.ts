#!/usr/bin/env tsx
// Sigma Perps — live proof of the tester WITHDRAW on the TEST network.
// Uses ONLY the throwaway e2e account kept under ~/.sigma-perps/ (never a real
// person's wallet; the key is never printed). The typed data comes from the
// SAME builder and assert the app's Privy bridge uses (hl/withdraw.ts), the
// signature is checked with the same recovery (hl/approvals.ts
// checkedSignature), and it is posted through the same test-network-only
// poster (hl/testnetClients.ts postTestnetWithdraw).
//
//   npx tsx scripts/perps-withdraw-e2e.ts --i-approve-testnet-send [--amount 2] [--key-file <path>]
//
// Steps: read withdrawable + the venue ledger → build/assert/sign a $2 withdraw
// to the throwaway's OWN address → post → read withdrawable + ledger again.
// The Arbitrum Sepolia leg (3–5 minutes later) is read with --after-only.
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { PERPS_SIGNATURE_CHAIN_ID } from "../src/features/perps/config";
import { checkedSignature } from "../src/features/perps/hl/approvals";
import { buildTestnetWithdraw, readTestnetWithdrawable } from "../src/features/perps/hl/withdraw";
import { postTestnetWithdraw, testnetInfo } from "../src/features/perps/hl/testnetClients";

type Hex = `0x${string}`;
const argv = process.argv.slice(2);
const afterOnly = argv.includes("--after-only");
if (!afterOnly && !argv.includes("--i-approve-testnet-send")) {
  console.error("REFUSED: this script SENDS a withdraw on the test network. Re-run with --i-approve-testnet-send.");
  process.exit(1);
}
if (argv.includes("--mainnet")) {
  console.error("REFUSED: test network only.");
  process.exit(1);
}
const dir = join(homedir(), ".sigma-perps");
const ki = argv.indexOf("--key-file");
const keyFile = ki >= 0 ? argv[ki + 1] : join(dir, readdirSync(dir).find((f) => f.startsWith("e2e-throwaway-"))!);
const saved = JSON.parse(readFileSync(keyFile, "utf8")) as { network: string; address: Hex; key: Hex };
if (saved.network !== "testnet") throw new Error("Key file is not a test-network throwaway.");
const account = privateKeyToAccount(saved.key);
if (account.address.toLowerCase() !== saved.address.toLowerCase()) throw new Error("Key file address mismatch.");
const ai = argv.indexOf("--amount");
const amount = ai >= 0 ? argv[ai + 1] : "2";

async function ledger(user: Hex) {
  const info = testnetInfo();
  const rows = await info.userNonFundingLedgerUpdates({ user, startTime: Date.now() - 7 * 86_400_000 });
  return rows
    .filter((r) => r.delta.type === "withdraw" || r.delta.type === "deposit")
    .slice(-5)
    .map((r) => ({ time: new Date(r.time).toISOString(), hash: r.hash, delta: r.delta }));
}

async function main() {
  const user = saved.address.toLowerCase() as Hex;
  console.log(`Throwaway (public): ${user}`);
  console.log(`Signature chain: ${PERPS_SIGNATURE_CHAIN_ID}`);
  const before = await readTestnetWithdrawable(user);
  console.log(`withdrawable before: $${before}`);
  console.log("ledger before (last withdraw/deposit rows):", JSON.stringify(await ledger(user)));
  if (afterOnly) return;

  // Same as the bridge: re-read just before building, destination = signer.
  const live = await readTestnetWithdrawable(user);
  const { action, typedData } = buildTestnetWithdraw({ amount }, user, live);
  const sig = await account.signTypedData({
    domain: typedData.domain,
    types: typedData.types,
    primaryType: typedData.primaryType,
    message: typedData.message,
  });
  const signature = await checkedSignature(typedData, sig, user);
  console.log(`built: withdraw3 amount=${action.amount} destination=${action.destination} time=${action.time}`);
  try {
    await postTestnetWithdraw({ action, signature, nonce: action.time });
    console.log("POST: accepted (status ok)");
  } catch (e) {
    console.log(`POST: refused — ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 2;
    return;
  }
  await new Promise((r) => setTimeout(r, 3000));
  console.log(`withdrawable after: $${await readTestnetWithdrawable(user)}`);
  console.log("ledger after (last withdraw/deposit rows):", JSON.stringify(await ledger(user)));
}

main().catch((e) => {
  console.error(`FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
