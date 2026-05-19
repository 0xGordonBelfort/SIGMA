#!/usr/bin/env tsx
// grind-sigma-mints — background script that generates Solana
// keypairs until enough of them have a base58 pubkey ending in the
// configured suffix (default "sigma"), then dumps them into the
// GrindedMint table.
//
// Usage:
//   tsx scripts/grind-sigma-mints.ts [--target=N] [--suffix=sigma]
//
// Default target is 50 — keeps the pool comfortably above zero. The
// script runs until the available pool reaches the target, then
// exits. Run it on a cron schedule (every few minutes is plenty).
//
// Performance
// -----------
// Each base58 character is ~5.9 bits of entropy; matching a 5-char
// suffix takes ~2^29 attempts (~5e8 keypairs). That's heavy. We run
// the grind in a tight loop on the main thread; CPU-bound, no I/O
// until we hit a match. With Node's ed25519 keypair gen at ~30k/s
// per core, one match every ~5 hours is a reasonable expectation.
//
// In production we run multiple instances of this script in
// parallel (one per CPU core) and the DB-side `publicKey` unique
// constraint deduplicates collisions.
//
// Security
// --------
// The secretKey is stored base64'd in the DB. We never log it.
// stdout only shows the public key + a running rate. Keep an eye
// on the host's memory: we keep generated keypairs in memory just
// long enough to write them, then drop the reference.

import { Keypair } from "@solana/web3.js";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const args = parseArgs(process.argv.slice(2));
const SUFFIX = (args.suffix ?? "sigma").toLowerCase();
const TARGET = Number(args.target ?? "50");

if (!Number.isFinite(TARGET) || TARGET <= 0 || TARGET > 5000) {
  console.error("--target must be a positive integer ≤ 5000");
  process.exit(1);
}
if (!/^[1-9A-HJ-NP-Za-km-z]{1,8}$/.test(SUFFIX)) {
  console.error(
    "--suffix must be 1–8 base58 characters (no 0, O, I, l)"
  );
  process.exit(1);
}

async function main() {
  console.log(`[grind] target=${TARGET} suffix="${SUFFIX}"`);

  // Quick exit if the pool is already at or above target.
  const initialAvailable = await prisma.grindedMint.count({
    where: { claimedBy: null, secretKey: { not: null }, suffix: SUFFIX },
  });
  console.log(`[grind] initial available=${initialAvailable}`);
  if (initialAvailable >= TARGET) {
    console.log(`[grind] already at target; nothing to do.`);
    await prisma.$disconnect();
    return;
  }
  const toGrind = TARGET - initialAvailable;
  console.log(`[grind] need ${toGrind} more keypairs.`);

  let attempts = 0;
  let matched = 0;
  const startTime = Date.now();
  const RATE_TICK_MS = 5_000;
  let lastRateReport = startTime;

  while (matched < toGrind) {
    const kp = Keypair.generate();
    attempts++;
    const pk = kp.publicKey.toBase58();
    if (pk.endsWith(SUFFIX)) {
      // Insert the row. The unique constraint on publicKey would
      // throw on collision (cosmically unlikely but worth catching).
      try {
        await prisma.grindedMint.create({
          data: {
            publicKey: pk,
            secretKey: Buffer.from(kp.secretKey).toString("base64"),
            suffix: SUFFIX,
          },
        });
        matched++;
        console.log(
          `[grind] match ${matched}/${toGrind}: ${pk} (after ${attempts} attempts)`
        );
      } catch (e) {
        // P2002 = unique constraint. Re-grind silently.
        if (!(e as { code?: string }).code?.includes("P2002")) {
          console.error(`[grind] insert failed:`, e);
        }
      }
    }

    // Periodic rate report so an operator watching tail-f can tell
    // the worker is alive even when matches are minutes apart.
    if (Date.now() - lastRateReport > RATE_TICK_MS) {
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = attempts / Math.max(1, elapsed);
      console.log(
        `[grind] attempts=${attempts} matches=${matched} rate=${rate.toFixed(0)}/s`
      );
      lastRateReport = Date.now();
    }
  }

  const elapsed = (Date.now() - startTime) / 1000;
  console.log(
    `[grind] done. matched=${matched} attempts=${attempts} elapsed=${elapsed.toFixed(1)}s`
  );
  await prisma.$disconnect();
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of argv) {
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

main().catch((e) => {
  console.error("[grind] fatal:", e);
  process.exit(1);
});
