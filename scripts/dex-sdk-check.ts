// Pure-logic verification of the sigma-dex client SDK (no validator/RPC):
//   1. Quote math (quoteDexBuy / quoteDexSell) mirrors the on-chain SOL-skim
//      swap exactly (independently recomputed with bigint).
//   2. Pool decode round-trips a known byte layout at the right offsets.
//   3. The swap builder emits the correct account order + encodes optional
//      creator/referrer per Anchor's ABI (program-id sentinel when omitted).
// Run: npx tsx scripts/dex-sdk-check.ts
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { accountDiscriminator, instructionDiscriminator } from "../src/lib/solana/programs";
import {
  DEX_PROGRAM_ID,
  buildSwapInstruction,
  buildAddLiquidityInstruction,
} from "../src/lib/solana/dexPrograms";
import {
  decodePoolAccount,
  quoteDexBuy,
  quoteDexSell,
  dexTotalBps,
  applySlippage,
} from "../src/lib/solana/dexPoolDecode";

let failures = 0;
const ok = (label: string, cond: boolean, extra = "") => {
  if (!cond) failures++;
  console.log(`   ${cond ? "✓" : "✗ FAIL"} ${label}${extra ? " — " + extra : ""}`);
};
const eqBig = (a: bigint, b: bigint) => a === b;

// ── 1. Quote math vs an independent bigint reference ──
console.log("\n[1] quote math (SOL-skim) mirrors the on-chain swap");
const pool = {
  solReserves: 100_000_000_000n, // 100 SOL
  tokenReserves: 1_000_000_000_000n, // 1,000,000 tokens @ 6 dp
  largeCap: false,
};
// Reference (recomputed inline, identical formula to lib.rs::swap):
function refBuy(solIn: bigint, total: number) {
  const fee = (solIn * BigInt(total)) / 10_000n;
  const principal = solIn - fee;
  return (pool.tokenReserves * principal) / (pool.solReserves + principal);
}
function refSell(tokenIn: bigint, total: number) {
  const gross = (pool.solReserves * tokenIn) / (pool.tokenReserves + tokenIn);
  const fee = (gross * BigInt(total)) / 10_000n;
  return gross - fee;
}
const solIn = 1_000_000_000n; // 1 SOL
ok("STANDARD total = 130 bps", dexTotalBps(false) === 130);
ok("LARGE total = 30 bps", dexTotalBps(true) === 30);
ok("quoteDexBuy matches reference (STD)", eqBig(quoteDexBuy(pool, solIn), refBuy(solIn, 130)),
  `${quoteDexBuy(pool, solIn)}`);
const tokIn = 5_000_000_000n; // 5,000 tokens
ok("quoteDexSell matches reference (STD)", eqBig(quoteDexSell(pool, tokIn), refSell(tokIn, 130)),
  `${quoteDexSell(pool, tokIn)}`);
const largePool = { ...pool, largeCap: true };
ok("quoteDexBuy matches reference (LARGE)", eqBig(quoteDexBuy(largePool, solIn), refBuy(solIn, 30)));
ok("quoteDexSell matches reference (LARGE)", eqBig(quoteDexSell(largePool, tokIn), refSell(tokIn, 30)));
// Sanity: a larger fee tier returns fewer tokens on a buy.
ok("STANDARD buy yields fewer tokens than a hypothetical 0-fee", quoteDexBuy(pool, solIn) < (pool.tokenReserves * solIn) / (pool.solReserves + solIn));
// Slippage min-out is below the quote and >= 0.
const q = quoteDexBuy(pool, solIn);
ok("applySlippage(1%) < quote and > 0", applySlippage(q, 1) < q && applySlippage(q, 1) > 0n);
ok("applySlippage(0%) == quote", eqBig(applySlippage(q, 0), q));

// ── 2. Pool decode round-trip ──
console.log("\n[2] Pool account decode round-trips a known layout");
const mintPk = new PublicKey("So11111111111111111111111111111111111111112");
const lpPk = PublicKey.unique();
const creatorPk = PublicKey.unique();
const buf = Buffer.alloc(8 + 126);
Buffer.from(accountDiscriminator("Pool")).copy(buf, 0);
mintPk.toBuffer().copy(buf, 8);
lpPk.toBuffer().copy(buf, 40);
buf.writeBigUInt64LE(100_000_000_000n, 72); // sol_reserves
buf.writeBigUInt64LE(1_000_000_000_000n, 80); // token_reserves
buf.writeBigUInt64LE(777n, 88); // lp_supply
buf.writeUInt16LE(30, 96); // fee_bps
buf[98] = 1; // graduated
creatorPk.toBuffer().copy(buf, 99);
buf[131] = 1; // large_cap
buf[132] = 254; // auth_bump
buf[133] = 253; // bump
const decoded = decodePoolAccount(buf);
ok("decodes (discriminator + length pass)", decoded !== null);
ok("tokenMint", decoded?.tokenMint === mintPk.toBase58());
ok("creator", decoded?.creator === creatorPk.toBase58());
ok("solReserves", decoded?.solReserves === 100_000_000_000n);
ok("tokenReserves", decoded?.tokenReserves === 1_000_000_000_000n);
ok("lpSupply", decoded?.lpSupply === 777n);
ok("feeBps", decoded?.feeBps === 30);
ok("graduated", decoded?.graduated === true);
ok("largeCap", decoded?.largeCap === true);
ok("rejects a too-short buffer", decodePoolAccount(buf.subarray(0, 100)) === null);

// ── 3. Swap builder: account order + optional-account ABI ──
console.log("\n[3] swap builder — account order + optional creator/referrer");
const userPk = Keypair.generate().publicKey; // on-curve (real wallet) for ATA derivation
const userTok = PublicKey.unique();
const treasuryPk = PublicKey.unique();
const referrerPk = PublicKey.unique();

const withBoth = buildSwapInstruction({
  mint: mintPk, user: userPk, userToken: userTok, treasury: treasuryPk,
  creator: creatorPk, referrer: referrerPk, amountIn: 123n, minOut: 45n, solToToken: true,
});
// ⚠️ 11 -> 19: Phase I added the quote side (slots 11-18). Updated
// deliberately, with the new shape stated rather than the number bumped:
// slot 11 `pool_quote` is REQUIRED and always sent — the program reads its
// EMPTINESS to decide SOL vs quote — and 12-18 are optional, sent as the
// program-id sentinel on a SOL pool. The per-slot assertions below (user at 4,
// treasury at 6, creator at 7, referrer at 8) are unchanged BECAUSE the new
// accounts were appended, not inserted; if they ever move, those lines fail
// and that is the point of checking indices rather than only the count.
ok("19 accounts (11 original + 8 quote)", withBoth.keys.length === 19);
ok("slot 11 is pool_quote and always present", !!withBoth.keys[11]);
ok(
  "and slots 12-18 are the program-id sentinel on a SOL pool",
  withBoth.keys.slice(12, 19).every((k) => k.pubkey.equals(withBoth.programId))
);
ok("user is signer+writable (idx 4)", withBoth.keys[4]!.isSigner && withBoth.keys[4]!.isWritable);
ok("treasury at idx 6, writable", withBoth.keys[6]!.pubkey.equals(treasuryPk) && withBoth.keys[6]!.isWritable);
ok("creator at idx 7, writable", withBoth.keys[7]!.pubkey.equals(creatorPk) && withBoth.keys[7]!.isWritable);
ok("referrer at idx 8, writable", withBoth.keys[8]!.pubkey.equals(referrerPk) && withBoth.keys[8]!.isWritable);
ok("token_program at idx 9", withBoth.keys[9]!.pubkey.equals(TOKEN_PROGRAM_ID));
ok("system_program at idx 10", withBoth.keys[10]!.pubkey.equals(SystemProgram.programId));
// data: disc(8) + u64 amountIn + u64 minOut + u8 solToToken = 25 bytes
const d = withBoth.data;
ok("data length 25", d.length === 25);
ok("disc == global:swap", Buffer.from(instructionDiscriminator("swap")).equals(d.subarray(0, 8)));
ok("amountIn encoded", d.readBigUInt64LE(8) === 123n);
ok("minOut encoded", d.readBigUInt64LE(16) === 45n);
ok("solToToken byte = 1", d[24] === 1);

const withNone = buildSwapInstruction({
  mint: mintPk, user: userPk, userToken: userTok, treasury: treasuryPk,
  amountIn: 1n, minOut: 0n, solToToken: false,
});
ok("omitted creator → program-id sentinel (Anchor None)", withNone.keys[7]!.pubkey.equals(DEX_PROGRAM_ID) && !withNone.keys[7]!.isWritable);
ok("omitted referrer → program-id sentinel (Anchor None)", withNone.keys[8]!.pubkey.equals(DEX_PROGRAM_ID) && !withNone.keys[8]!.isWritable);
ok("solToToken byte = 0 for sell", withNone.data[24] === 0);

// ── 4. add_liquidity builder shape ──
console.log("\n[4] add_liquidity builder shape");
const addIx = buildAddLiquidityInstruction({
  mint: mintPk, user: userPk, userToken: userTok, solIn: 10n, maxTokenIn: 20n, minLpOut: 1n,
});
// 11 -> 16: ModifyLiquidity gained the quote side (slots 11-15). Stated, not
// bumped: slot 11 pool_quote always present, 12-15 sentinel on a SOL pool.
ok("16 accounts (ModifyLiquidity: 11 + 5 quote)", addIx.keys.length === 16);
ok("slot 11 is pool_quote and always present", !!addIx.keys[11]);
ok("data length 32 (disc + u64x3)", addIx.data.length === 32);
ok("disc == global:add_liquidity", Buffer.from(instructionDiscriminator("add_liquidity")).equals(addIx.data.subarray(0, 8)));

console.log(`\n${failures === 0 ? "✅ ALL DEX SDK CHECKS PASSED" : `❌ ${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
