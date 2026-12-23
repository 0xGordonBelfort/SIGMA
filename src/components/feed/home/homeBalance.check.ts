// Self-check for the phone homepage's balance figure (homeBalance.ts).
// Run:
//   npx tsx src/components/feed/home/homeBalance.check.ts
// Pure: fetches nothing, stores nothing. The answers below are shaped like the
// perps account route's (GET /api/perps/account?what=state).
import { accountTotal, testFundsAnswer, walletUsd } from "./homeBalance";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}
const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 0.005;

/** The venue's account state, as the route passes it on. */
const state = (accountValue: unknown, withdrawable = "46.99106") => ({
  user: "0x00000000000000000000000000000000000000aa",
  state: { marginSummary: { accountValue }, assetPositions: [], withdrawable },
});

// ── The Sigma Wallet's SOL ──────────────────────────────────────────────────
check("SOL at the price", near(walletUsd({ solBalance: 0.1694632, solUsd: 59.25, noWallet: false }), 10.04), walletUsd({ solBalance: 0.1694632, solUsd: 59.25, noWallet: false }));
check("a balance with no price yet is not known", walletUsd({ solBalance: 0.5, solUsd: null, noWallet: false }) === null, walletUsd({ solBalance: 0.5, solUsd: null, noWallet: false }));
check("an empty wallet is zero without a price", walletUsd({ solBalance: 0, solUsd: null, noWallet: false }) === 0, walletUsd({ solBalance: 0, solUsd: null, noWallet: false }));
check("a wallet that has not answered is not known", walletUsd({ solBalance: null, solUsd: 59.25, noWallet: false }) === null, walletUsd({ solBalance: null, solUsd: 59.25, noWallet: false }));
check("an account with no wallet is a known zero", walletUsd({ solBalance: null, solUsd: null, noWallet: true }) === 0, walletUsd({ solBalance: null, solUsd: null, noWallet: true }));
check("a balance that did answer outranks 'no wallet'", near(walletUsd({ solBalance: 1, solUsd: 60, noWallet: true }), 60), walletUsd({ solBalance: 1, solUsd: 60, noWallet: true }));

// ── The perps test account ──────────────────────────────────────────────────
{
  const a = testFundsAnswer(200, state("47.604868"));
  check("the account's value, not what can be withdrawn", a.kind === "known" && near(a.usd, 47.6), a);
}
{
  const a = testFundsAnswer(200, state("0.0", "0.0"));
  check("an account holding nothing is a known zero", a.kind === "known" && a.usd === 0, a);
}
{
  const a = testFundsAnswer(404, { error: "no-wallet" });
  check("no perps account: a known zero", a.kind === "known" && a.usd === 0, a);
}
{
  const a = testFundsAnswer(404, null);
  check("perps off in this build (404, no body): a known zero", a.kind === "known" && a.usd === 0, a);
}
check("signed out is not a balance", testFundsAnswer(401, { error: "signed-out" }).kind === "signed-out", testFundsAnswer(401, { error: "signed-out" }));
check("a failed read is not a zero", testFundsAnswer(502, { error: "failed" }).kind === "unreadable", testFundsAnswer(502, { error: "failed" }));
check("too many reads is not a zero", testFundsAnswer(429, null).kind === "unreadable", testFundsAnswer(429, null));
check("a 200 that is not an account is not a zero", testFundsAnswer(200, { user: "0x", orders: [] }).kind === "unreadable", testFundsAnswer(200, { user: "0x", orders: [] }));
check("a 200 with no body is not a zero", testFundsAnswer(200, null).kind === "unreadable", testFundsAnswer(200, null));
check("a missing value is not a zero", testFundsAnswer(200, state(undefined)).kind === "unreadable", testFundsAnswer(200, state(undefined)));
check("an empty value is not a zero", testFundsAnswer(200, state("")).kind === "unreadable", testFundsAnswer(200, state("")));
check("a null value is not a zero", testFundsAnswer(200, state(null)).kind === "unreadable", testFundsAnswer(200, state(null)));
check("words are not a figure", testFundsAnswer(200, state("NaN")).kind === "unreadable", testFundsAnswer(200, state("NaN")));
{
  const a = testFundsAnswer(200, state(12.5));
  check("a number is taken as it is", a.kind === "known" && a.usd === 12.5, a);
}

// ── The figure ──────────────────────────────────────────────────────────────
// The Max account, as measured on 2026-12-22: 0.1694632 SOL at $59.25, $5.63
// in the USD ledger, $47.60 in the perps test account.
{
  const wallet = walletUsd({ solBalance: 0.1694632, solUsd: 59.25, noWallet: false });
  const tests = testFundsAnswer(200, state("47.604868"));
  const total = accountTotal([wallet, 5.62959, tests.kind === "known" ? tests.usd : null]);
  check("the Max account: SOL + USD balance + test funds", near(total, 63.275), total);
}
{
  // A tester: no SOL, nothing in the ledger, $26 from the airdrop.
  const tests = testFundsAnswer(200, state("26.0"));
  const total = accountTotal([walletUsd({ solBalance: 0, solUsd: null, noWallet: false }), 0, tests.kind === "known" ? tests.usd : null]);
  check("a tester holding only the airdrop reads the airdrop", total === 26, total);
}
{
  // An account with no wallet, no ledger balance and no perps account.
  const tests = testFundsAnswer(404, { error: "no-wallet" });
  const total = accountTotal([walletUsd({ solBalance: null, solUsd: null, noWallet: true }), 0, tests.kind === "known" ? tests.usd : null]);
  check("an account with nothing anywhere still shows a price: zero", total === 0, total);
}
check("one part not known: no figure, whatever the others hold", accountTotal([10.04, null, 47.6]) === null, accountTotal([10.04, null, 47.6]));
check("the test funds not known: no figure", accountTotal([10.04, 5.63, null]) === null, accountTotal([10.04, 5.63, null]));
check("a part that is not a number: no figure", accountTotal([10.04, Number.NaN, 47.6]) === null, accountTotal([10.04, Number.NaN, 47.6]));
check("all parts zero is a figure", accountTotal([0, 0, 0]) === 0, accountTotal([0, 0, 0]));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
