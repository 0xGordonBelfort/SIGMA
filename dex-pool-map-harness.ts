// Harness (b): pool→mint map resolution against the REAL DB launches.
//
// Loads every TokenLaunch mint from the dev DB, builds the indexer's
// buildDexPoolMap, and independently re-derives each pool PDA with raw
// PublicKey.findProgramAddressSync(["pool", mint], DEX_PROGRAM_ID) to prove
// the reverse lookup (pool base58 → mint) is exact for every launch.
// Run from the repo root so .env (DATABASE_URL, NEXT_PUBLIC_SIGMA_DEX_
// PROGRAM_ID) is loaded via tsx --env-file.

import { PublicKey } from "@solana/web3.js";
import { PrismaClient } from "@prisma/client";

process.env.INDEXER_HARNESS = "1";

async function main() {
  const indexer = await import(
    "/Users/maxgains/Documents/Claude/Projects/sigma app 1/scripts/sigma-indexer"
  );
  const { DEX_PROGRAM_ID } = await import(
    "/Users/maxgains/Documents/Claude/Projects/sigma app 1/src/lib/solana/dexPrograms"
  );

  if (DEX_PROGRAM_ID.equals(PublicKey.default)) {
    console.error("FAIL NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID not loaded — run with --env-file=.env from the repo root");
    process.exit(1);
  }
  console.log(`dex program: ${DEX_PROGRAM_ID.toBase58()}`);

  const prisma = new PrismaClient();
  const launches = await prisma.tokenLaunch.findMany({ select: { mint: true } });
  await prisma.$disconnect();
  console.log(`launches in DB: ${launches.length}`);

  const mints = launches.map((l) => l.mint);
  const map: Map<string, string> = indexer.buildDexPoolMap(mints);

  let pass = 0;
  let fail = 0;
  for (const mint of mints) {
    let expected: string;
    try {
      // Independent derivation — seeds mirror programs/sigma-dex/src/constants.rs.
      const [pool] = PublicKey.findProgramAddressSync(
        [Buffer.from("pool"), new PublicKey(mint).toBuffer()],
        DEX_PROGRAM_ID
      );
      expected = pool.toBase58();
    } catch {
      console.log(`SKIP ${mint} (malformed mint in DB — buildDexPoolMap must also skip it)`);
      if (map.size === mints.length) fail++; // it should have been skipped
      continue;
    }
    const resolved = map.get(expected);
    if (resolved === mint) {
      pass++;
    } else {
      fail++;
      console.error(`FAIL pool ${expected} resolved to ${resolved ?? "MISS"} expected ${mint}`);
    }
  }
  console.log(`PASS ${pass}/${mints.length} pool PDAs reverse-resolve to their mint`);
  console.log(`map size: ${map.size} (unique pools)`);

  // Unknown pool must miss (this is the lazy-refresh trigger path).
  const bogus = PublicKey.unique().toBase58();
  const miss = map.get(bogus);
  console.log(
    miss === undefined
      ? "PASS unknown pool misses the map (lazy-refresh path would engage)"
      : "FAIL unknown pool unexpectedly resolved"
  );
  if (miss !== undefined) fail++;

  console.log(`\n${fail === 0 ? "ALL PASS" : "FAILURES"}: ${pass + (miss === undefined ? 1 : 0)} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("harness fatal:", e);
  process.exit(1);
});
