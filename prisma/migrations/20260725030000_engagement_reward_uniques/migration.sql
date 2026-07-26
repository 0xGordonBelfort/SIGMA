-- Two DB-level integrity backstops the audit flagged.
--
-- 1) CalloutReward — one reward row per (callout, multiple) tier.
--    The resolver cron awards the delta when a call's realized multiple
--    climbs past lastMultipleAwarded. A crash-replay, or two cron runs
--    overlapping, could otherwise both award the SAME multiple and
--    double-mint Diamond Points. The route already guards this in a
--    transaction; this is the durable backstop.
--
-- 2) MarketEngagement — one row per (market, user, kind) for the TOGGLE
--    kinds only. HEART / REPOST / BOOKMARK are toggles (presence = on),
--    while REPLY / QUOTE / SHARE are ACTION kinds where every POST is a
--    new row — a user can reply many times. A blanket unique across all
--    kinds would therefore break replies, so this is a PARTIAL index.
--
--    ⚠️ Prisma's schema language cannot express partial indexes, so this
--    index is intentionally invisible to schema.prisma. A future
--    `prisma migrate dev` will want to DROP it. Keep it, or re-add it
--    in the follow-up migration. See prisma/migrations/README.md.
--
-- Both are safe to apply: a duplicate check on the dev database found 0
-- offending groups. The pre-dedupe steps below make the migration
-- idempotent for any environment that DOES have historical duplicates —
-- they keep the OLDEST row of each group, which is the one whose counter
-- increment the app already reflected.

-- Dedupe CalloutReward (keep oldest per callout+multiple).
DELETE FROM "CalloutReward" a
USING "CalloutReward" b
WHERE a."calloutId" = b."calloutId"
  AND a."multiple" = b."multiple"
  AND (a."createdAt" > b."createdAt"
       OR (a."createdAt" = b."createdAt" AND a."id" > b."id"));

-- CreateIndex
CREATE UNIQUE INDEX "CalloutReward_calloutId_multiple_key" ON "CalloutReward"("calloutId", "multiple");

-- Dedupe MarketEngagement toggles (keep oldest per market+user+kind).
DELETE FROM "MarketEngagement" a
USING "MarketEngagement" b
WHERE a."marketId" = b."marketId"
  AND a."userId" = b."userId"
  AND a."kind" = b."kind"
  AND a."kind" IN ('HEART', 'REPOST', 'BOOKMARK')
  AND b."kind" IN ('HEART', 'REPOST', 'BOOKMARK')
  AND (a."createdAt" > b."createdAt"
       OR (a."createdAt" = b."createdAt" AND a."id" > b."id"));

-- CreateIndex (PARTIAL — toggle kinds only, see the note above)
CREATE UNIQUE INDEX "MarketEngagement_toggle_unique"
  ON "MarketEngagement"("marketId", "userId", "kind")
  WHERE "kind" IN ('HEART', 'REPOST', 'BOOKMARK');
