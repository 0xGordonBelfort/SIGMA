// A trade that did not happen says so in plain words: no code, no maybe.
//
// Run: npx tsx src/lib/solana/tradeFailureWords.check.ts

import { tradeFailureWords } from "./describeTxError";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

const thrown = (code: string, message: string, programError?: { programId: string; code: number; name?: string }) =>
  Object.assign(new Error(message), { code, programError });

// What the node or the wallet said is never what the buyer reads.
const RAW = "failed to send: 0x1771 blockhash at RPC https://node.example";
const DEX = "SigmaDex1111111111111111111111111111111111";
const cases: [string, unknown][] = [
  ["the wallet closed without signing", thrown("SIGN_REJECTED", RAW)],
  ["the node could not be read", thrown("RPC_FAILED", RAW)],
  ["refused before it was sent", thrown("SEND_FAILED", RAW)],
  ["mined and failed", thrown("TX_ERROR", RAW)],
  ["never landed", thrown("NOT_LANDED", RAW)],
  ["the price moved past the limit", thrown("SEND_FAILED", RAW, { programId: DEX, code: 6011, name: "SlippageExceeded" })],
  ["trading paused", thrown("TX_ERROR", RAW, { programId: DEX, code: 6000, name: "Paused" })],
  ["something with no words of its own", {}],
  ["nothing at all", null],
];
for (const [what, e] of cases) {
  const said = tradeFailureWords(e);
  check(`${what}: says nothing was traded`, /nothing was traded/i.test(said), said);
  check(`${what}: no code, no address, no node text`, !/[A-Z]{3,}_|0x|https?:|RPC|blockhash/.test(said), said);
  check(`${what}: no maybe`, !/\bmay\b|might|check your|explorer|before retrying|unconfirmed/i.test(said), said);
}

// A refusal already worded for the buyer keeps its words.
const own = "This token's pool is empty. Nothing was traded.";
check("an engine's own sentence is kept", tradeFailureWords(new Error(own)) === own);
check("so is a coded one", tradeFailureWords(thrown("POOL_EMPTY", own)) === own);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
