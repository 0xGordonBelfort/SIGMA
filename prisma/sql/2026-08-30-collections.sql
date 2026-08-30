-- 2026-08-30-collections.sql — the Collection + CollectionHeart tables.
--
-- WHY HAND-WRITTEN INSTEAD OF `prisma db push`
--   The run order in 001-wallet.sql (push, then db execute) predates the
--   hand-written partial indexes and CHECK constraints this database now
--   carries — `Wallet_one_primary_per_user_chain`, `Alert_active_condition_key`,
--   the Wallet CHECKs, and everything in 2026-08-30-indexes.sql. None of them
--   exist in schema.prisma, so `db push` reads them as drift and proposes to
--   DROP them. This file is therefore the whole migration: purely additive DDL,
--   no push step, nothing dropped.
--
--   npx prisma db execute --file ./prisma/sql/2026-08-30-collections.sql --schema ./prisma/schema.prisma
--   npx prisma generate      # regenerate the client from schema.prisma
--
-- Idempotent: safe to re-run. Every statement is IF NOT EXISTS or guarded.
--
-- NAMES ARE LOAD-BEARING. Prisma addresses these objects by its own naming
-- convention (`Collection_slug_key`, `Collection_createdById_fkey`,
-- `Collection_status_mintEndsAt_idx`). If a name here drifts from what
-- schema.prisma implies, the next `db push` anyone runs will see the object as
-- missing and try to create a duplicate.

-- ── Enums ────────────────────────────────────────────────────────────────
-- CREATE TYPE has no IF NOT EXISTS, so both are guarded on pg_type.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CollectionCurrency') THEN
    CREATE TYPE "CollectionCurrency" AS ENUM ('SOL', 'DIAMONDS');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CollectionStatus') THEN
    CREATE TYPE "CollectionStatus" AS ENUM ('UPCOMING', 'LIVE', 'SOLD_OUT');
  END IF;
END $$;

-- ── Collection ───────────────────────────────────────────────────────────
-- mintPrice is BIGINT base units (lamports for SOL, whole diamonds for
-- DIAMONDS) — the same convention Auction.startPrice uses. Display units are
-- the serializer's job; a float here would round a lamport price.
--
-- "updatedAt" carries a DEFAULT now() even though Prisma's @updatedAt is
-- application-level: without it, an INSERT from psql or a backfill script
-- fails on a NOT NULL with no default.
CREATE TABLE IF NOT EXISTS "Collection" (
  "id"                 TEXT NOT NULL,
  "slug"               TEXT NOT NULL,
  "name"               TEXT NOT NULL,
  "symbol"             TEXT NOT NULL,
  "description"        TEXT,
  "bannerUrl"          TEXT,
  "avatarUrl"          TEXT,
  "glyph"              TEXT NOT NULL DEFAULT '◆',
  "tier"               TEXT,
  "currency"           "CollectionCurrency" NOT NULL,
  "mintPrice"          BIGINT NOT NULL,
  "supply"             INTEGER NOT NULL,
  "minted"             INTEGER NOT NULL DEFAULT 0,
  "status"             "CollectionStatus" NOT NULL DEFAULT 'UPCOMING',
  "mintStartsAt"       TIMESTAMP(3),
  "mintEndsAt"         TIMESTAMP(3),
  "hearts"             INTEGER NOT NULL DEFAULT 0,
  "diamonds"           INTEGER NOT NULL DEFAULT 0,
  "verified"           BOOLEAN NOT NULL DEFAULT false,
  "onChain"            BOOLEAN NOT NULL DEFAULT false,
  "collectionMint"     TEXT,
  "merkleTree"         TEXT,
  "compressed"         BOOLEAN NOT NULL DEFAULT true,
  "mintAuthority"      TEXT,
  "authorityRevokedAt" TIMESTAMP(3),
  "createTxSig"        TEXT,
  "createdById"        TEXT NOT NULL,
  "createdAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Collection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Collection_slug_key"           ON "Collection" ("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "Collection_collectionMint_key" ON "Collection" ("collectionMint");
CREATE UNIQUE INDEX IF NOT EXISTS "Collection_createTxSig_key"    ON "Collection" ("createTxSig");
CREATE INDEX IF NOT EXISTS "Collection_status_mintEndsAt_idx"     ON "Collection" ("status", "mintEndsAt");
CREATE INDEX IF NOT EXISTS "Collection_createdById_createdAt_idx" ON "Collection" ("createdById", "createdAt");
CREATE INDEX IF NOT EXISTS "Collection_status_createdAt_idx"      ON "Collection" ("status", "createdAt");

-- ── CollectionHeart ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "CollectionHeart" (
  "id"           TEXT NOT NULL,
  "collectionId" TEXT NOT NULL,
  "userId"       TEXT NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CollectionHeart_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CollectionHeart_collectionId_createdAt_idx" ON "CollectionHeart" ("collectionId", "createdAt");
CREATE INDEX IF NOT EXISTS "CollectionHeart_userId_createdAt_idx"       ON "CollectionHeart" ("userId", "createdAt");

-- ── Foreign keys ─────────────────────────────────────────────────────────
-- ADD CONSTRAINT has no IF NOT EXISTS; each is guarded on pg_constraint.
-- Deliberately NOT wrapped in DROP-then-ADD (the pattern 001-wallet.sql uses
-- for CHECKs): dropping an FK on a live table is a destructive step, and these
-- never need to change shape.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Collection_createdById_fkey') THEN
    ALTER TABLE "Collection" ADD CONSTRAINT "Collection_createdById_fkey"
      FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CollectionHeart_collectionId_fkey') THEN
    ALTER TABLE "CollectionHeart" ADD CONSTRAINT "CollectionHeart_collectionId_fkey"
      FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CollectionHeart_userId_fkey') THEN
    ALTER TABLE "CollectionHeart" ADD CONSTRAINT "CollectionHeart_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ── One heart per user per collection per hour ───────────────────────────
-- Prisma cannot express a time-bucketed unique index. The route enforces the
-- rolling cooldown by reading the latest row; this index is the durable floor
-- that a concurrent double-submit cannot slip past. date_trunc is IMMUTABLE
-- for 'hour' over timestamp, so it is indexable.
CREATE UNIQUE INDEX IF NOT EXISTS "CollectionHeart_user_collection_hour_key"
  ON "CollectionHeart" ("userId", "collectionId", (date_trunc('hour', "createdAt")));

-- ── Supply sanity ────────────────────────────────────────────────────────
-- minted can never exceed supply, and neither can go negative. Enforced in the
-- database so a concurrent mint increment cannot oversell the collection even
-- if the application check races.
ALTER TABLE "Collection" DROP CONSTRAINT IF EXISTS "Collection_minted_within_supply_ck";
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_minted_within_supply_ck"
  CHECK ("minted" >= 0 AND "supply" > 0 AND "minted" <= "supply");
