#!/usr/bin/env tsx
// check-gas-config — report what gas abstraction is actually configured.
//
//   npm run check:gas
//
// EVERY failure mode in this layer is a RUNTIME one. `tsc` cannot see a Privy
// dashboard, and neither can this script — what it can do is show you exactly
// which switches are set locally, which are not, and what to verify by hand,
// so "gasless" is a checked claim rather than an assumption.
//
// The expensive failure is a chain with no paymaster: a 4337 smart account
// holds no native token, so an unsponsored UserOperation does not fall back to
// charging the user — it simply fails at signing time, in front of them.

import {
  ATA_RENT_LAMPORTS,
  SOLANA_BASE_FEE_LAMPORTS,
  paymasterContext,
  paymasterCoverage,
  solanaSponsorshipEnabled,
} from "../src/lib/gas/policy";
import { CHAINS, EVM_CHAINS } from "../src/lib/wallets/chains";

function line(label: string, value: string) {
  console.log(`  ${label.padEnd(34)} ${value}`);
}

async function main() {
  console.log("\n═══ SOLANA ═══");
  const sponsored = solanaSponsorshipEnabled();
  line("NEXT_PUBLIC_SOLANA_SPONSOR", sponsored ? "1 (sponsorship ATTEMPTED)" : "unset → USER PAYS");
  line("base fee per tx", `${SOLANA_BASE_FEE_LAMPORTS} lamports (~0.000005 SOL)`);
  line("ATA rent (first SPL token)", `${ATA_RENT_LAMPORTS} lamports (~0.00204 SOL)`);
  if (!sponsored) {
    console.log(
      "\n  ⚠︎  Users must hold SOL. A brand-new account with 0 SOL CANNOT trade:\n" +
        "     deBridge makes the user the fee payer, so preflight rejects and the\n" +
        "     intent fails at broadcast. Set NEXT_PUBLIC_SOLANA_SPONSOR=1 AND enable\n" +
        "     + FUND gas sponsorship in the Privy dashboard (Wallets → Solana)."
    );
  } else {
    console.log(
      "\n  Sponsorship is ATTEMPTED, not guaranteed. The client falls back to\n" +
        "  user-pays if Privy rejects — a disabled sponsor and an UNFUNDED one look\n" +
        "  identical from the browser. Confirm the sponsor account holds SOL."
    );
  }

  console.log("\n═══ EVM (Base · BNB · Robinhood) ═══");
  const ctx = paymasterContext();
  const hasPolicy = Object.keys(ctx).length > 0;
  line("NEXT_PUBLIC_PAYMASTER_PROVIDER", process.env.NEXT_PUBLIC_PAYMASTER_PROVIDER ?? "unset (assumes pimlico shape)");
  line("NEXT_PUBLIC_PAYMASTER_POLICY_ID", hasPolicy ? "set" : "UNSET → no policy sent");
  line("paymasterContext sent", hasPolicy ? JSON.stringify(ctx) : "{} (empty)");

  console.log("\n  Per-chain coverage:");
  for (const r of paymasterCoverage()) {
    const mark = r.covered === null ? "?" : r.covered ? "✓" : "✗";
    line(`  ${mark} ${r.chain} (${r.chainId})`, r.note ?? "");
  }

  console.log(
    "\n  ? means UNVERIFIED — not 'supported'. These cannot be probed from here:\n" +
      "  the bundler and paymaster URLs live in the Privy dashboard, per chain.\n" +
      "\n  VERIFY BY HAND, per chain id " +
      EVM_CHAINS.map((c) => CHAINS[c].evmChainId).join(" / ") +
      ":\n" +
      "    1. Privy Dashboard → Smart wallets → enabled, account type chosen\n" +
      "    2. A bundler URL set FOR THAT CHAIN\n" +
      "    3. A paymaster URL set FOR THAT CHAIN\n" +
      "    4. The sponsorship policy funded and not rate-limited\n" +
      "\n  Provider coverage is the real constraint, not our code: Coinbase's\n" +
      "  paymaster is Base-only and Circle's does not cover BNB, so one provider\n" +
      "  spanning all three means Pimlico or Alchemy. Robinhood Chain (4663)\n" +
      "  launched 2026-07-01 — confirm support explicitly rather than assuming.\n" +
      "\n  Runtime symptom of a missing chain: getClientForChain({id}) returns\n" +
      "  undefined and useSignAndSubmit reports NO_SMART_WALLET_FOR_CHAIN:<id>.\n"
  );
}

main().catch((e) => {
  console.error("check-gas-config failed:", e);
  process.exit(1);
});
