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
// The match is CASE-INSENSITIVE (we lowercase the pubkey before the
// endsWith check), which is what makes grinding tractable. For the
// default "sigma" suffix, base58 has both cases of s/g/m/a but only
// lowercase i (uppercase I is excluded from the alphabet), so 16
// case-variants of the suffix match: expected cost is 58^5 / 16
// ≈ 41M attempts per hit. With Node's ed25519 keypair gen at ~30k/s
// per core that's ~20-25 minutes per match per core. (A case-
// SENSITIVE match would be 58^5 ≈ 6.6e8 attempts — roughly 6 CPU-
// hours per hit — which is why we don't do that.) The grind runs in
// a tight loop on the main thread; CPU-bound, no I/O until a match.
//
// Consequence of case-insensitivity: the stored mint address ends in
// a case-VARIANT of the suffix (e.g. "...SiGma" or "...sigMA"), not
// necessarily the exact lowercase string.
//
// In production we run multiple instances of this script in
// parallel (one per CPU core — strongly recommended; 8 cores brings
// a hit down to ~3 minutes wall-clock) and the DB-side `publicKey`
// unique constraint deduplicates collisions.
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
// SUFFIX is already lowercased and matched case-insensitively against the
// pubkey, so validate against the case-FOLDED matchable alphabet, not raw
// base58: every lowercase letter a–z is grindable ('l' via uppercase 'L',
// 'i' via lowercase 'i', 'o' via lowercase 'o' — only their excluded case
// twins are gone), and of the digits only '0' is impossible.
if (!/^[1-9a-z]{1,8}$/.test(SUFFIX)) {
  console.error(
    "--suffix must be 1–8 characters, matched case-insensitively against base58 (letters a–z and digits 1–9; digit 0 is impossible)"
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
    // Case-insensitive suffix match — SUFFIX is already lowercased at
    // parse time; see the Performance block for why (16x cheaper for
    // "sigma" than an exact-case match).
    if (pk.toLowerCase().endsWith(SUFFIX)) {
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
