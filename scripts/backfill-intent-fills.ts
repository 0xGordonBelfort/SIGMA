// Backfill buyFilledRaw / destTxId on FILLED intents that predate the provider
// reporting them. Idempotent: only touches rows where the field is still null,
// and never changes an intent's STATE — a row already settled stays settled.
//
//   npx tsx scripts/backfill-intent-fills.ts          # dry run
//   npx tsx scripts/backfill-intent-fills.ts --apply
import { PrismaClient } from "@prisma/client";
import { providerFor } from "../src/lib/execution/router";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");

async function main() {
  const rows = await prisma.crossChainIntent.findMany({
    where: {
      state: "FILLED",
      OR: [{ buyFilledRaw: null }, { destTxId: null }],
      providerOrderId: { not: null },
    },
    select: { id: true, provider: true, providerOrderId: true, buyMinRaw: true,
              sourceTxId: true, buyFilledRaw: true, destTxId: true },
  });
  console.log(`${rows.length} FILLED intent(s) missing fulfilment detail${APPLY ? "" : "  (dry run)"}`);

  for (const r of rows) {
    const st = await providerFor(r.provider).status(r.providerOrderId!, r.sourceTxId ?? "");
    if (st.filledRaw == null && st.destTxId == null) {
      console.log(`  ${r.id}: provider returned nothing — left as-is`);
      continue;
    }
    // A row whose real delivery came in UNDER the minimum should never be
    // silently "fixed" to look clean — flag it for a human instead.
    if (st.filledRaw != null && st.filledRaw < r.buyMinRaw) {
      console.log(`  ${r.id}: ⚠︎ delivered ${st.filledRaw} < min ${r.buyMinRaw} — NOT auto-updated, needs review`);
      continue;
    }
    console.log(`  ${r.id}: filled=${st.filledRaw} destTx=${st.destTxId?.slice(0, 16)}…`);
    if (APPLY) {
      await prisma.crossChainIntent.updateMany({
        where: { id: r.id, state: "FILLED" },
        data: {
          ...(r.buyFilledRaw == null && st.filledRaw != null ? { buyFilledRaw: st.filledRaw } : {}),
          ...(r.destTxId == null && st.destTxId != null ? { destTxId: st.destTxId } : {}),
        },
      });
    }
  }
  console.log(APPLY ? "applied" : "dry run — re-run with --apply");
}
main().finally(() => prisma.$disconnect());
