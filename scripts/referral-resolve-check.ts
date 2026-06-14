// Pure decision-table check for referral payout-wallet selection
// (chooseReferrerWallet / payoutWallet in src/lib/referralCore.ts). No DB, no
// RPC — mirrors the repo's tsx self-test convention (cf. dex-sdk-check.ts).
// Run: npx tsx scripts/referral-resolve-check.ts
import { Keypair } from "@solana/web3.js";
import { chooseReferrerWallet, payoutWallet } from "../src/lib/referralCore";

let failures = 0;
function ok(label: string, cond: boolean, extra = "") {
  if (cond) console.log(`  ✓ ${label}`);
  else {
    failures++;
    console.error(`  ✗ ${label}${extra ? ` — ${extra}` : ""}`);
  }
}

const TRADER = "user_trader";
const A = Keypair.generate().publicKey.toBase58(); // valid embedded wallet
const B = Keypair.generate().publicKey.toBase58(); // valid legacy wallet
const BAD = "0OIl-not-base58"; // invalid (0,O,I,l are outside base58)

const cand = (id: string, embedded: string | null, legacy: string | null) => ({
  id,
  embeddedWalletAddress: embedded,
  walletAddress: legacy,
});

console.log("[payoutWallet]");
ok("prefers embedded over legacy", payoutWallet(cand("x", A, B)) === A);
ok("falls back to legacy when no embedded", payoutWallet(cand("x", null, B)) === B);
ok("null when neither set", payoutWallet(cand("x", null, null)) === null);
ok("null when only address is invalid", payoutWallet(cand("x", BAD, null)) === null);
ok("invalid embedded falls back to valid legacy", payoutWallet(cand("x", BAD, B)) === B);

console.log("\n[chooseReferrerWallet precedence]");
ok("no ref, no signup → null", chooseReferrerWallet(TRADER, null, null) === null);
ok(
  "no ref, signup payable → signup wallet",
  chooseReferrerWallet(TRADER, null, cand("ref1", A, null)) === A
);
ok(
  "no ref, signup legacy-only → legacy wallet",
  chooseReferrerWallet(TRADER, null, cand("ref1", null, B)) === B
);
ok(
  "no ref, signup wallet-less → null",
  chooseReferrerWallet(TRADER, null, cand("ref1", null, null)) === null
);
ok(
  "ref payable overrides signup",
  chooseReferrerWallet(TRADER, cand("refUrl", A, null), cand("refSignup", B, null)) === A
);
ok(
  "ref present but wallet-less → falls through to signup",
  chooseReferrerWallet(TRADER, cand("refUrl", null, null), cand("refSignup", B, null)) === B
);
ok(
  "ref == trader (self) → skipped, falls to signup",
  chooseReferrerWallet(TRADER, cand(TRADER, A, null), cand("refSignup", B, null)) === B
);
ok(
  "signup == trader (self) → skipped → null",
  chooseReferrerWallet(TRADER, null, cand(TRADER, A, null)) === null
);
ok(
  "both self → null",
  chooseReferrerWallet(TRADER, cand(TRADER, A, null), cand(TRADER, B, null)) === null
);

console.log(
  `\n${failures === 0 ? "✅ ALL REFERRAL RESOLVE CHECKS PASSED" : `❌ ${failures} CHECK(S) FAILED`}`
);
process.exit(failures === 0 ? 0 : 1);
