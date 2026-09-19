#!/usr/bin/env tsx
// recover-skipped-deposits — credit REAL on-chain deposits the cold-start
// guard deliberately skipped.
//
// ⚠️ SOLANA ONLY, DESPITE THE GENERAL NAME. Everything below is hardcoded to
// Solana: chainType "SOLANA", assetFor("solana"), a web3.js Connection, and a
// pre/postTokenBalances diff. There is NO EVM equivalent anywhere in this repo.
//
// An EVM deposit can need the same recovery for two reasons, both documented in
// scripts/usdc-deposit-watcher.ts: a wallet linked AFTER the chain-level cursor
// had already passed its funding block (see watchedEvmAddresses), or a poll the
// operator decides should not have been credited/skipped. Recovering one means
// writing a new script — eth_getLogs over the funding range, then the same
// creditDepositPending/finalizeDeposit calls with the watcher's own natural key
// `dep:<caip2>:<txHash>:<logIndex>` so re-observation stays idempotent. Do not
// point this script at an EVM chain; it will silently find nothing.
//
//   SOLANA_RPC_URL=https://api.mainnet-beta.solana.com \
//     npx tsx scripts/recover-skipped-deposits.ts
//
// ── WHY THIS EXISTS ──
// The watcher's cold-start rule is: on first sight of an address, checkpoint
// forward and credit NOTHING. That rule is load-bearing — without it, linking
// any address would credit its entire prior USDC history as spendable balance,
// which is a money-fabrication path. But it means a deposit that arrives BEFORE
// the watcher first sees the address is skipped permanently, and that is
// exactly what happened here: two real deposits landed while the watcher was
// (unknowingly) polling devnet.
//
// ── WHY THIS IS NOT A FABRICATED CREDIT ──
// Nothing here invents a number. Each deposit is re-read from the chain, and
// the amount is derived the same way the watcher derives it — by diffing
// pre/postTokenBalances. It then calls the watcher's OWN functions with the
// watcher's OWN natural key (`dep:<caip2>:<signature>:<accountIndex>`), so:
//
//   • the credit is byte-identical to what a live catch would have produced
//   • if the watcher ever re-observes these signatures, the idempotency key
//     makes it a no-op rather than a double credit
//   • the audit trail records the real signature and slot, not a backdate
//
// SAFE TO RE-RUN. Every credit is idempotent on its natural key.

import { Connection, PublicKey } from "@solana/web3.js";
import { PrismaClient } from "@prisma/client";
import {
  creditDepositPending,
  finalizeDeposit,
} from "../src/lib/ledger/deposits";
import { assetFor } from "../src/lib/ledger/assets";

/** Wallet owner whose skipped deposits are being recovered. */
const OWNER = process.env.RECOVER_OWNER ?? "BzqmuSECsS7VCAdMZ9aMTFtQTVGinUVGLDo5G9rp3n8c";

const prisma = new PrismaClient();

async function main() {
  const rpc = process.env.SOLANA_RPC_URL;
  if (!rpc || rpc.includes("devnet")) {
    throw new Error(
      `SOLANA_RPC_URL must be a MAINNET endpoint (got ${rpc ?? "unset"}). ` +
        `Scanning devnet for a mainnet address silently finds nothing — that is ` +
        `the exact failure this script exists to clean up after.`
    );
  }

  const connection = new Connection(rpc, "confirmed");
  const asset = assetFor("solana");
  const mint = asset.address;

  const wallet = await prisma.wallet.findFirst({
    where: { address: OWNER, chainType: "SOLANA" },
    select: { userId: true },
  });
  if (!wallet) throw new Error(`no Wallet row for ${OWNER}`);

  // Derive the ATA rather than hardcoding it.
  const { getAssociatedTokenAddressSync } = await import("@solana/spl-token");
  const ata = getAssociatedTokenAddressSync(
    new PublicKey(mint),
    new PublicKey(OWNER),
    true
  );
  console.log(`owner ${OWNER}\nata   ${ata.toBase58()}\n`);

  const sigs = await connection.getSignaturesForAddress(ata, { limit: 50 }, "confirmed");
  console.log(`${sigs.length} signature(s) on the token account\n`);

  let credited = 0n;
  let skipped = 0;

  // Oldest first, so PENDING → FINALIZE runs in chain order.
  for (const s of [...sigs].reverse()) {
    if (s.err) continue;
    const tx = await connection.getTransaction(s.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx?.meta) continue;

    const pre = tx.meta.preTokenBalances ?? [];
    const post = tx.meta.postTokenBalances ?? [];

    for (const p of post) {
      if (p.mint !== mint || p.owner !== OWNER) continue;
      const before = pre.find((b) => b.accountIndex === p.accountIndex);
      const delta =
        BigInt(p.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount ?? "0");
      if (delta <= 0n) continue; // outbound or unchanged

      // The observation the watcher itself would have constructed.
      const obs = {
        chain: "solana" as const,
        userId: wallet.userId,
        txId: s.signature,
        index: p.accountIndex,
        rawAmount: delta,
        blockNumber: BigInt(s.slot),
      };

      const credit = await creditDepositPending(obs);
      const human = (Number(delta) / 1e6).toFixed(6);
      if (credit.status === "credited") {
        const fin = await finalizeDeposit(obs);
        credited += delta;
        console.log(
          `  + ${human} USDC  slot ${s.slot}  ${s.signature.slice(0, 16)}…  ` +
            `credited, finalize=${fin.status}`
        );
      } else {
        skipped++;
        console.log(
          `    ${human} USDC  ${s.signature.slice(0, 16)}…  ${credit.status} (no-op)`
        );
      }
    }
  }

  console.log(
    `\nrecovered ${(Number(credited) / 1e6).toFixed(6)} USDC ` +
      `(${skipped} already-credited, left untouched)`
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("FAILED:", e);
  await prisma.$disconnect();
  process.exit(1);
});
