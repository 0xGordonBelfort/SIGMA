// sync-market-tokens — run the DexScreener sweep by hand.
//
//   npm run sync:market-tokens
//
// Env comes from Node's --env-file (see package.json) rather than a new
// dotenv dependency.
//
// Same code path the cron route calls, so a manual run and a scheduled
// run cannot diverge. Safe to run repeatedly: the sweep upserts by
// (chain, tokenAddress) and never deletes on an empty/failed fetch.

import { runMarketTokenSync } from "../src/lib/marketTokens/sync";

async function main() {
  const started = Date.now();
  const result = await runMarketTokenSync();
  console.log(
    `[sync:market-tokens] ${JSON.stringify(result)} in ${Math.round(
      (Date.now() - started) / 1000
    )}s`
  );
  if (result.degraded) {
    console.warn(
      "[sync:market-tokens] DEGRADED — upstream returned nothing; existing rows left untouched."
    );
    process.exitCode = 1;
  }
}

main()
  .catch((e) => {
    console.error("[sync:market-tokens] failed:", e);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { prisma } = await import("../src/lib/prisma");
    await prisma.$disconnect();
  });
