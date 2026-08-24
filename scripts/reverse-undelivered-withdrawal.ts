// Undo a withdrawal that was booked as delivered but never moved the money.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THIS EXISTS
// ══════════════════════════════════════════════════════════════════════════
// One withdrawal on this branch transferred USDC from the user's own associated
// token account TO THAT SAME ACCOUNT — source and destination identical. It
// succeeded, produced a real signature, and the watcher correctly saw a
// confirmed transaction, so it settled: $1.00 left the ledger and nothing left
// the wallet. On-chain custody was therefore $1.00 higher than the ledger said
// anyone owned, which is precisely the surplus the reconciler had been warning
// about every five minutes.
//
// The user is not out of pocket — the money is in their wallet — but their
// spendable balance under-reports it, and only a ledger correction fixes that.
//
// Recurrence is already prevented: /api/withdrawals refuses a destination that
// is the user's own wallet (DESTINATION_IS_YOUR_OWN_WALLET). This script cleans
// up the one row that predates that guard.
//
// ── ONE TRANSFER, NOT TWO ──
// A withdrawal is TWO ledger transfers: WITHDRAWAL_LOCK moves USER_AVAILABLE ->
// USER_LOCKED, and WITHDRAWAL_SETTLE moves USER_LOCKED -> EXTERNAL_WORLD.
// Undoing only the settle would park the dollar in USER_LOCKED, where the user
// still could not spend it.
//
// So both are netted into a SINGLE balanced transfer, for the reason
// reverseDeposit already documents at src/lib/ledger/deposits.ts:258 — two
// separate reversals are not atomic, the first can fail while the second
// succeeds, and postTransfer REPORTS insufficient funds in its return value
// rather than throwing, so a rejected clawback reads as a completed one unless
// the caller checks. This checks.
//
//   npx tsx scripts/reverse-undelivered-withdrawal.ts <withdrawalId>
//   npx tsx scripts/reverse-undelivered-withdrawal.ts <withdrawalId> --apply

import { PrismaClient } from "@prisma/client";
import { postTransfer } from "../src/lib/ledger/postTransfer";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const ID = process.argv.find((a) => !a.startsWith("-") && a.length > 20 && !a.includes("/"));

async function main() {
  if (!ID) {
    console.error("usage: reverse-undelivered-withdrawal.ts <withdrawalId> [--apply]");
    process.exit(1);
  }

  const w = await prisma.withdrawal.findUnique({ where: { id: ID } });
  if (!w) throw new Error(`no withdrawal ${ID}`);
  console.log(`withdrawal ${w.id}`);
  console.log(`  state  ${w.state}   $${(Number(w.amountMicroUsd) / 1e6).toFixed(6)}`);
  console.log(`  txId   ${w.txId}`);

  if (!w.lockTransferId || !w.settleTransferId) {
    throw new Error("withdrawal has no lock/settle pair — nothing to undo");
  }

  const transfers = await prisma.ledgerTransfer.findMany({
    where: { id: { in: [w.lockTransferId, w.settleTransferId] } },
    include: { entries: true },
  });
  const live = transfers.filter((t) => t.status === "POSTED");
  if (live.length === 0) {
    console.log("  both transfers already reversed — nothing to do");
    return;
  }

  // Net the two transfers' entries. A DEBIT is undone by a CREDIT, and any
  // account touched by both nets out instead of producing two opposing legs.
  const net = new Map<string, bigint>();
  for (const t of live) {
    for (const e of t.entries) {
      const delta = e.direction === "DEBIT" ? -e.amountMicroUsd : e.amountMicroUsd;
      net.set(e.accountId, (net.get(e.accountId) ?? 0n) + delta);
    }
  }
  const legs = [...net.entries()]
    .filter(([, d]) => d !== 0n)
    .map(([accountId, d]) => ({
      accountId,
      direction: d > 0n ? ("DEBIT" as const) : ("CREDIT" as const),
      amountMicroUsd: d > 0n ? d : -d,
    }));

  console.log(`\n  reversing ${live.map((t) => t.kind).join(" + ")} as ONE transfer:`);
  for (const l of legs) {
    console.log(`    ${l.direction.padEnd(6)} ${l.accountId}  $${(Number(l.amountMicroUsd) / 1e6).toFixed(6)}`);
  }

  if (!APPLY) {
    console.log("\n  dry run — re-run with --apply");
    return;
  }

  const res = await postTransfer({
    kind: "REVERSAL:WITHDRAWAL_UNDELIVERED",
    naturalKey: null,
    idempotencyKey: `wrev:undelivered:${w.id}`,
    reversalOfId: w.settleTransferId,
    markReversed: live.map((t) => t.id),
    metadata: {
      reason:
        "Withdrawal transferred to the user's own associated token account " +
        "(source == destination), so it confirmed on-chain without moving any " +
        "value. Ledger debited; custody unchanged.",
      withdrawalId: w.id,
      txId: w.txId,
    },
    legs,
  });

  // postTransfer REPORTS failure; it does not throw. Checking is the whole
  // point of the pattern this follows.
  if (res.status === "insufficient_funds") {
    console.error(
      `\n  REFUSED: the floor guard rejected this on account ${res.accountId}. ` +
        `Nothing was written. That means the balance cannot absorb the correction — ` +
        `investigate rather than retrying.`
    );
    process.exit(2);
  }
  console.log(`\n  posted ${res.status} transfer ${res.transferId}`);

  // The withdrawal did not deliver. Say so, rather than leaving a CONFIRMED row
  // that contradicts the reversal sitting next to it.
  await prisma.withdrawal.updateMany({
    where: { id: w.id, state: "CONFIRMED" },
    data: { state: "FAILED", failureCode: "SELF_TRANSFER_NOT_DELIVERED" },
  });
  console.log("  withdrawal marked FAILED / SELF_TRANSFER_NOT_DELIVERED");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
