// Cross-language equivalence: prints the client quote outputs for the SAME
// vectors as the Rust test `swap_output_vectors` (programs/sigma-dex/src/lib.rs).
// Diff this script's "VEC ..." lines against the Rust test's to prove the client
// quote math is bit-identical to the on-chain swap. Run: npx tsx scripts/dex-quote-xcheck.ts
import { quoteDexBuy, quoteDexSell } from "../src/lib/solana/dexPoolDecode";

const vectors: [bigint, bigint, bigint, boolean][] = [
  [100_000_000_000n, 1_000_000_000_000n, 1_000_000_000n, false],
  [100_000_000_000n, 1_000_000_000_000n, 5_000_000_000n, true],
  [250_000_000_000n, 3_141_592_653_589n, 777_777_777n, false],
  [10_000_000_000n, 1_000_000_000_000n, 333n, false],
  [999_999_999_999n, 123_456_789_012n, 49n, true],
];

for (const [solRes, tokRes, amount, large] of vectors) {
  const pool = { solReserves: solRes, tokenReserves: tokRes, largeCap: large };
  const buy = quoteDexBuy(pool, amount);
  const sell = quoteDexSell(pool, amount);
  console.log(`VEC ${solRes} ${tokRes} ${amount} ${large} BUY ${buy} SELL ${sell}`);
}
