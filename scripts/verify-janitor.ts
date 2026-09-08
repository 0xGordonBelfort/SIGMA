#!/usr/bin/env tsx
/**
 * The janitor may not reap a row whose definitive signal is absent.
 *
 * ── THE FAILURE MODE ──
 * flipStalePending flipped PENDING -> FAILED on ELAPSED TIME ALONE, and FAILED
 * is recoverable by nobody: metadata/route.ts 409s "metadata is frozen" on every
 * retry. So a creator whose launch actually confirmed on chain lost it.
 *
 * And the losing path is ordinary, not exotic. The metadata route DELIBERATELY
 * writes PENDING when verifyCreateLaunch hits an RPC error — its own comment
 * says "An RPC outage is not a failed launch" — and the indexer is a hand-run
 * sidecar that can start late with a cleared slot cache and skip catch-up
 * entirely. The janitor's first tick then reaps a live market.
 *
 * A clock is not evidence. The Market PDA existing is.
 *
 * Usage: npx tsx scripts/verify-janitor.ts
 */
import { PublicKey } from "@solana/web3.js";

import {
  flipStalePending,
  resolveStalePendingMs,
  STALE_PENDING_DEFAULT_MS,
  STALE_PENDING_FLOOR_MS,
} from "../src/lib/launchpad/janitor";
import { MARKET_ACCOUNT_DISCRIMINATOR } from "../src/lib/solana/marketDecode";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const MINTS = [
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
];

/** A decodable Market account. */
function goodMarket() {
  const b = Buffer.alloc(8 + 190);
  Buffer.from(MARKET_ACCOUNT_DISCRIMINATOR).copy(b, 0);
  return { data: b };
}
/** Right size, wrong discriminator — exists but does not decode. */
function garbageAccount() {
  return { data: Buffer.alloc(8 + 190) };
}

function fakePrisma(rows: { id: string; mint: string }[]) {
  const writes: { ids: string[]; status: string }[] = [];
  return {
    writes,
    client: {
      tokenLaunch: {
        findMany: async () => rows,
        updateMany: async ({ where, data }: never) => {
          const w = where as { id: { in: string[] } };
          writes.push({ ids: w.id.in, status: (data as { status: string }).status });
          return { count: w.id.in.length };
        },
      },
    } as never,
  };
}

async function main() {
  console.log("\n── 1. A live Market on chain is PROMOTED, never reaped ──");
  {
    const rows = MINTS.slice(0, 1).map((m, i) => ({ id: `r${i}`, mint: m }));
    const p = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [goodMarket()] } as never;
    const failed = await flipStalePending(p.client, conn);
    check(failed === 0, "nothing is flipped to FAILED", `got ${failed}`);
    check(
      p.writes.some((w) => w.status === "LIVE" && w.ids.includes("r0")),
      "and the row is healed to LIVE — the chain is right, the row was wrong",
      JSON.stringify(p.writes)
    );
  }

  console.log("\n── 2. No Market account at all IS the definitive signal ──");
  {
    const rows = MINTS.slice(0, 1).map((m, i) => ({ id: `r${i}`, mint: m }));
    const p = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [null] } as never;
    const failed = await flipStalePending(p.client, conn);
    check(failed === 1, "the row is flipped to FAILED", `got ${failed}`);
    check(
      p.writes.some((w) => w.status === "FAILED" && w.ids.includes("r0")),
      "because the create demonstrably never landed"
    );
  }

  console.log("\n── 3. An account that exists but does not decode is left alone ──");
  {
    const rows = MINTS.slice(0, 1).map((m, i) => ({ id: `r${i}`, mint: m }));
    const p = fakePrisma(rows);
    const conn = { getMultipleAccountsInfo: async () => [garbageAccount()] } as never;
    const failed = await flipStalePending(p.client, conn);
    check(failed === 0, "not reaped");
    check(p.writes.length === 0, "and not promoted — ambiguity is not a licence to act");
  }

  console.log("\n── 4. Mixed batch: each row judged on its own signal ──");
  {
    const rows = MINTS.map((m, i) => ({ id: `r${i}`, mint: m }));
    const p = fakePrisma(rows);
    const conn = {
      getMultipleAccountsInfo: async () => [goodMarket(), null, garbageAccount()],
    } as never;
    const failed = await flipStalePending(p.client, conn);
    check(failed === 1, "exactly one FAILED", `got ${failed}`);
    const live = p.writes.find((w) => w.status === "LIVE");
    const dead = p.writes.find((w) => w.status === "FAILED");
    check(live?.ids.join() === "r0", "the live one promoted", JSON.stringify(live));
    check(dead?.ids.join() === "r1", "the absent one failed", JSON.stringify(dead));
    check(
      !p.writes.some((w) => w.ids.includes("r2")),
      "the ambiguous one untouched — one bad row does not sweep its neighbours"
    );
  }

  console.log("\n── 5. The window cannot be misconfigured into reaping early ──");
  for (const [raw, want, why] of [
    [undefined, STALE_PENDING_DEFAULT_MS, "unset"],
    ["", STALE_PENDING_DEFAULT_MS, 'dotenv turns a bare `STALE_PENDING_MS=` into "" — Number("") is 0'],
    ["   ", STALE_PENDING_DEFAULT_MS, "whitespace"],
    ["5m", STALE_PENDING_DEFAULT_MS, "NaN would make an Invalid Date and throw"],
    ["0", STALE_PENDING_DEFAULT_MS, "zero reaps every PENDING row instantly"],
    ["1000", STALE_PENDING_DEFAULT_MS, "under the floor"],
    ["600000", 600_000, "a real value is honoured"],
  ] as const) {
    check(
      resolveStalePendingMs(raw) === want,
      `${JSON.stringify(raw)} -> ${want}  (${why})`,
      `got ${resolveStalePendingMs(raw)}`
    );
  }
  check(STALE_PENDING_FLOOR_MS >= 60_000, "and the floor is at least a minute");

  console.log(
    failures === 0
      ? "\nThe janitor reaps only what the chain says never existed.\n"
      : `\n${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
