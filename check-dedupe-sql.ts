// READ-ONLY sanity check: run the migration's new SpeakRequest dedupe rank
// predicate as a SELECT count against the dev DB to prove the SQL parses and
// type-checks (boolean ordering + enum-vs-literal comparison).
import { PrismaClient } from "@prisma/client";
const p = new PrismaClient();
(async () => {
  const r = await p.$queryRawUnsafe(`
    SELECT count(*)::int AS doomed FROM "SpeakRequest" sr
    JOIN "SpeakRequest" keeper
      ON keeper."streamId" = sr."streamId"
     AND keeper."userId"   = sr."userId"
     AND keeper."kind"     = sr."kind"
     AND keeper."id"      <> sr."id"
     AND (
       (keeper."status" = 'PROMOTED') > (sr."status" = 'PROMOTED')
       OR (
         (keeper."status" = 'PROMOTED') = (sr."status" = 'PROMOTED')
         AND (keeper."createdAt" > sr."createdAt"
              OR (keeper."createdAt" = sr."createdAt" AND keeper."id" > sr."id"))
       )
     )`);
  console.log("predicate OK, rows a fresh dedupe would delete:", JSON.stringify(r));
  await p.$disconnect();
})().catch((e) => {
  console.error("SQL FAILED:", e.message);
  process.exit(1);
});
