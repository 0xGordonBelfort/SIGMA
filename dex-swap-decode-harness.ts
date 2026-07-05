// Harness (a): SwapEvent borsh round-trip through the indexer's decoder.
//
// Builds the event buffer INDEPENDENTLY of the repo helpers (raw node:crypto
// sha256 + hand-written little-endian borsh in the exact Rust field order from
// programs/sigma-dex/src/events.rs), then feeds it through the real
// parseSwapEventsFromLogs/decodeSwapEvent exported by scripts/sigma-indexer.ts
// (INDEXER_HARNESS=1 keeps the worker from starting).
//
// Also verifies the referrer account index programmatically: builds a swap
// instruction via the client's buildSwapInstruction and asserts the referrer
// lands at keys[8] (and that Anchor-None encodes as the program id there).

import { createHash } from "node:crypto";
import { Keypair, PublicKey } from "@solana/web3.js";

process.env.INDEXER_HARNESS = "1";

function u64le(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
}

let pass = 0;
let fail = 0;
function assert(cond: boolean, label: string) {
  if (cond) {
    pass++;
    console.log(`PASS ${label}`);
  } else {
    fail++;
    console.error(`FAIL ${label}`);
  }
}

async function main() {
  const indexer = await import(
    "/Users/maxgains/Documents/Claude/Projects/sigma app 1/scripts/sigma-indexer"
  );
  const dex = await import(
    "/Users/maxgains/Documents/Claude/Projects/sigma app 1/src/lib/solana/dexPrograms"
  );

  // ── Build the borsh buffer by hand, exact Rust field order ──
  const disc = createHash("sha256").update("event:SwapEvent").digest().subarray(0, 8);

  const pool = Keypair.generate().publicKey;
  const trader = Keypair.generate().publicKey;
  const fields = {
    solToToken: true,
    amountIn: 1_234_567_890_123n, // SOL side (buy)
    amountOut: 987_654_321_000_000n, // token side
    solReserves: 55_000_000_000n,
    tokenReserves: 777_000_000_000_000n,
    creatorFee: 5_555_555n,
    referralFee: 1_851_851n,
    houseFee: 3_703_703n,
    lpFee: 11_111_111n,
  };
  const buf = Buffer.concat([
    disc,
    pool.toBuffer(),
    trader.toBuffer(),
    Buffer.from([1]), // sol_to_token = true
    u64le(fields.amountIn),
    u64le(fields.amountOut),
    u64le(fields.solReserves),
    u64le(fields.tokenReserves),
    u64le(fields.creatorFee),
    u64le(fields.referralFee),
    u64le(fields.houseFee),
    u64le(fields.lpFee),
  ]);
  assert(buf.length === 8 + 129, `buffer length is 137 (got ${buf.length})`);

  // ── decodeSwapEvent round-trip ──
  const ev = indexer.decodeSwapEvent(buf);
  assert(ev !== null, "decodeSwapEvent returns non-null for a valid buffer");
  if (ev) {
    assert(ev.pool === pool.toBase58(), "pool round-trips");
    assert(ev.trader === trader.toBase58(), "trader round-trips");
    assert(ev.solToToken === true, "sol_to_token round-trips");
    assert(ev.amountIn === fields.amountIn, "amount_in round-trips");
    assert(ev.amountOut === fields.amountOut, "amount_out round-trips");
    assert(ev.solReserves === fields.solReserves, "sol_reserves round-trips");
    assert(ev.tokenReserves === fields.tokenReserves, "token_reserves round-trips");
    assert(ev.creatorFee === fields.creatorFee, "creator_fee round-trips");
    assert(ev.referralFee === fields.referralFee, "referral_fee round-trips");
    assert(ev.houseFee === fields.houseFee, "house_fee round-trips");
    assert(ev.lpFee === fields.lpFee, "lp_fee round-trips");
  }

  // ── sell-side flag ──
  const sellBuf = Buffer.from(buf);
  sellBuf[72] = 0;
  const sellEv = indexer.decodeSwapEvent(sellBuf);
  assert(sellEv?.solToToken === false, "sol_to_token=false decodes as sell");

  // ── rejection paths ──
  assert(
    indexer.decodeSwapEvent(buf.subarray(0, 136)) === null,
    "truncated buffer (136B) rejected"
  );
  const foreign = Buffer.from(buf);
  foreign[0] ^= 0xff;
  assert(indexer.decodeSwapEvent(foreign) === null, "foreign discriminator rejected");

  // ── log-line walk + multi-event ordering (eventIndex pairing) ──
  const buf2 = Buffer.from(buf);
  buf2.set(Keypair.generate().publicKey.toBuffer(), 40); // different trader
  const logs = [
    "Program 11111111111111111111111111111111 invoke [1]",
    `Program data: ${buf.toString("base64")}`,
    "Program data: not-valid-base64!!!",
    `Program data: ${buf2.toString("base64")}`,
    "Program 11111111111111111111111111111111 success",
  ];
  const parsed = indexer.parseSwapEventsFromLogs(logs);
  assert(parsed.length === 2, `parseSwapEventsFromLogs finds 2 events (got ${parsed.length})`);
  assert(
    parsed[0]?.trader === trader.toBase58() &&
      parsed[1]?.trader !== trader.toBase58(),
    "event order preserved (index 0 = first log line)"
  );

  // ── referrer account index: build a real swap ix and inspect keys[8] ──
  const user = Keypair.generate().publicKey;
  const referrer = Keypair.generate().publicKey;
  const mkIx = (ref: PublicKey | null) =>
    dex.buildSwapInstruction({
      mint: Keypair.generate().publicKey,
      user,
      userToken: Keypair.generate().publicKey,
      treasury: Keypair.generate().publicKey,
      creator: Keypair.generate().publicKey,
      referrer: ref,
      amountIn: 1n,
      minOut: 0n,
      solToToken: true,
    });
  const ixWith = mkIx(referrer);
  assert(
    ixWith.keys[8].pubkey.equals(referrer),
    "buildSwapInstruction places referrer at account index 8"
  );
  const ixWithout = mkIx(null);
  assert(
    ixWithout.keys[8].pubkey.equals(dex.DEX_PROGRAM_ID),
    "omitted referrer encodes as the program id at index 8 (Anchor None)"
  );
  const ixDisc = createHash("sha256").update("global:swap").digest().subarray(0, 8);
  assert(
    Buffer.from(ixWith.data.subarray(0, 8)).equals(ixDisc),
    "swap instruction data starts with sha256('global:swap')[0..8]"
  );

  console.log(`\n${fail === 0 ? "ALL PASS" : "FAILURES"}: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 1 - 1 : 1);
}

main().catch((e) => {
  console.error("harness fatal:", e);
  process.exit(1);
});
