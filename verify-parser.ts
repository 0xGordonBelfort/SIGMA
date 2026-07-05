// Harness: verify frame-scoped SwapEvent parsing in scripts/sigma-indexer.ts
// Run: NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID=... INDEXER_HARNESS=1 npx tsx verify-parser.ts
import { parseSwapEventsFromLogs } from "/Users/maxgains/Documents/Claude/Projects/sigma app 1/scripts/sigma-indexer";
import { eventDiscriminator } from "/Users/maxgains/Documents/Claude/Projects/sigma app 1/src/lib/solana/programs";
import { DEX_PROGRAM_ID } from "/Users/maxgains/Documents/Claude/Projects/sigma app 1/src/lib/solana/dexPrograms";
import { PublicKey, Keypair } from "@solana/web3.js";

const DEX = DEX_PROGRAM_ID.toBase58();
const WRAPPER = Keypair.generate().publicKey.toBase58();
const POOL_A = Keypair.generate().publicKey;
const POOL_B = Keypair.generate().publicKey;
const TRADER = Keypair.generate().publicKey;

function makeSwapEventB64(pool: PublicKey, amountIn: bigint): string {
  const disc = eventDiscriminator("SwapEvent");
  const buf = Buffer.alloc(8 + 129);
  Buffer.from(disc).copy(buf, 0);
  pool.toBuffer().copy(buf, 8);
  TRADER.toBuffer().copy(buf, 40);
  buf[72] = 1; // solToToken
  buf.writeBigUInt64LE(amountIn, 73); // amount_in
  buf.writeBigUInt64LE(2n, 81); // amount_out
  buf.writeBigUInt64LE(3n, 89); // sol_reserves
  buf.writeBigUInt64LE(4n, 97); // token_reserves
  buf.writeBigUInt64LE(5n, 105); // creator_fee
  buf.writeBigUInt64LE(6n, 113); // referral_fee
  buf.writeBigUInt64LE(7n, 121); // house_fee
  buf.writeBigUInt64LE(8n, 129); // lp_fee
  return buf.toString("base64");
}

let failures = 0;
function check(name: string, cond: boolean) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) failures++;
}

// 1. Forged event logged by a FOREIGN program frame must be ignored;
//    real event inside the DEX frame must decode. Execution order kept.
const logs1 = [
  `Program ${WRAPPER} invoke [1]`,
  `Program log: attacker wrapper`,
  `Program data: ${makeSwapEventB64(POOL_A, 111n)}`, // FORGED (wrapper frame)
  `Program ${WRAPPER} success`,
  `Program ${DEX} invoke [1]`,
  `Program data: ${makeSwapEventB64(POOL_B, 222n)}`, // real
  `Program ${DEX} success`,
];
const ev1 = parseSwapEventsFromLogs(logs1);
check("forged foreign-frame event ignored", ev1.length === 1);
check("real event decoded with right pool", ev1[0]?.pool === POOL_B.toBase58());
check("real event amountIn", ev1[0]?.amountIn === 222n);

// 2. CPI-invoked DEX swap (wrapper → DEX at depth 2) IS decoded, and a
//    forged line logged by the wrapper AFTER the CPI returns is ignored.
const logs2 = [
  `Program ${WRAPPER} invoke [1]`,
  `Program ${DEX} invoke [2]`,
  `Program data: ${makeSwapEventB64(POOL_A, 333n)}`, // real, CPI depth 2
  `Program ${DEX} success`,
  `Program data: ${makeSwapEventB64(POOL_B, 999n)}`, // FORGED (back in wrapper frame)
  `Program ${WRAPPER} success`,
  `Program ${DEX} invoke [1]`,
  `Program data: ${makeSwapEventB64(POOL_B, 444n)}`, // real, top-level
  `Program ${DEX} success`,
];
const ev2 = parseSwapEventsFromLogs(logs2);
check("CPI swap event decoded + wrapper forgery dropped", ev2.length === 2);
check("execution order preserved (CPI first)", ev2[0]?.amountIn === 333n && ev2[1]?.amountIn === 444n);

// 3. Inner CPI (e.g. DEX → token program) doesn't confuse attribution:
//    emit! happens in the DEX frame around the nested invoke.
const TOKEN_PROG = Keypair.generate().publicKey.toBase58();
const logs3 = [
  `Program ${DEX} invoke [1]`,
  `Program ${TOKEN_PROG} invoke [2]`,
  `Program log: Instruction: Transfer`,
  `Program ${TOKEN_PROG} success`,
  `Program data: ${makeSwapEventB64(POOL_A, 555n)}`,
  `Program ${DEX} success`,
];
const ev3 = parseSwapEventsFromLogs(logs3);
check("event after nested CPI still attributed to DEX frame", ev3.length === 1 && ev3[0].amountIn === 555n);

// 4. Non-event Program data / junk resilience.
const logs4 = [
  `Program ${DEX} invoke [1]`,
  `Program data: aGVsbG8=`, // junk, short
  `Program data: ${makeSwapEventB64(POOL_A, 666n)}`,
  `Program ${DEX} failed: custom program error: 0x1`,
];
const ev4 = parseSwapEventsFromLogs(logs4);
check("junk data skipped, failed-pop handled", ev4.length === 1 && ev4[0].amountIn === 666n);

// 5. Gross-sell reconstruction arithmetic (mirrors the processDexTx write).
const sell = { solToToken: false, amountIn: 0n, amountOut: 990n, creatorFee: 3n, referralFee: 2n, houseFee: 3n, lpFee: 2n };
const gross = sell.solToToken ? sell.amountIn : sell.amountOut + sell.creatorFee + sell.referralFee + sell.houseFee + sell.lpFee;
check("sell gross = net + all four fee legs", gross === 1000n);

process.exit(failures === 0 ? 0 : 1);
