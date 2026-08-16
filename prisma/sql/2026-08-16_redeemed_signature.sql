-- Cross-surface USDC redemption ledger — closes the check-then-act race where
-- one on-chain signature could be credited on several payment surfaces at once.
--
-- ⚠️ APPLY WITH `prisma db execute`, NEVER `migrate deploy` / `migrate dev`.
-- This database has no `_prisma_migrations` table, so the migrate commands
-- would try to baseline it and are unsafe here permanently.
--
-- Additive: one new table plus a backfill that only INSERTs. Nothing is
-- dropped or rewritten, and every statement is idempotent.

CREATE TABLE IF NOT EXISTS "RedeemedSignature" (
    "id"        TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "surface"   TEXT NOT NULL,
    "userId"    TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RedeemedSignature_pkey" PRIMARY KEY ("id")
);

-- THE MUTUAL EXCLUSION. Concurrent inserts of the same signature are
-- serialized by Postgres and exactly one wins; the losers raise 23505, which
-- the application maps to 409 SIGNATURE_ALREADY_USED.
CREATE UNIQUE INDEX IF NOT EXISTS "RedeemedSignature_signature_key"
    ON "RedeemedSignature" ("signature");

CREATE INDEX IF NOT EXISTS "RedeemedSignature_userId_idx"
    ON "RedeemedSignature" ("userId");
CREATE INDEX IF NOT EXISTS "RedeemedSignature_surface_idx"
    ON "RedeemedSignature" ("surface");

-- ── BACKFILL ────────────────────────────────────────────────────────────
-- Without this the table starts empty, so a signature ALREADY redeemed before
-- this deploy would claim cleanly and could be credited a second time — the
-- new guard would have opened the exact hole it exists to close for every
-- historical payment. Sourced from the three per-surface ledgers the old probe
-- consulted.
--
-- ON CONFLICT DO NOTHING makes it re-runnable and absorbs any signature that
-- legitimately appears in more than one source table.
--
-- gen_random_uuid() is used for ids rather than cuid (unavailable in SQL);
-- these rows are never addressed by id, only by signature.

INSERT INTO "RedeemedSignature" ("id", "signature", "surface", "userId", "createdAt")
SELECT gen_random_uuid()::text, p."externalId", 'backfill_payment', p."userId", p."createdAt"
FROM "Payment" p
WHERE p."externalId" IS NOT NULL AND p."externalId" <> ''
ON CONFLICT ("signature") DO NOTHING;

-- Only PAID super chats own their signature; a PENDING row that never
-- confirmed has not consumed anything, and burning it here would strand a
-- payer who is still mid-confirm.
INSERT INTO "RedeemedSignature" ("id", "signature", "surface", "userId", "createdAt")
SELECT gen_random_uuid()::text, s."txHash", 'backfill_super_chat', s."senderId", s."createdAt"
FROM "SuperChat" s
WHERE s."txHash" IS NOT NULL AND s."txHash" <> '' AND s."status" = 'PAID'
ON CONFLICT ("signature") DO NOTHING;

INSERT INTO "RedeemedSignature" ("id", "signature", "surface", "userId", "createdAt")
SELECT gen_random_uuid()::text, c."txSignature", 'backfill_creator_sub', NULL, c."createdAt"
FROM "CreatorSubPayment" c
WHERE c."txSignature" IS NOT NULL AND c."txSignature" <> ''
ON CONFLICT ("signature") DO NOTHING;
