-- 2026-08-30-trait-engine.sql — generative collection tables.
--
--   npx prisma db execute --file ./prisma/sql/2026-08-30-trait-engine.sql --schema ./prisma/schema.prisma
--   npx prisma generate
--
-- Additive and idempotent. Three new tables, nothing dropped, no existing row
-- touched.
--
-- Names follow Prisma's convention so a future `db push` sees the objects it
-- expects rather than proposing duplicates.

CREATE TABLE IF NOT EXISTS "TraitLayer" (
  "id"           TEXT NOT NULL,
  "collectionId" TEXT NOT NULL,
  "name"         TEXT NOT NULL,
  "zIndex"       INTEGER NOT NULL,
  "required"     BOOLEAN NOT NULL DEFAULT true,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TraitLayer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TraitLayer_collectionId_name_key"   ON "TraitLayer" ("collectionId", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "TraitLayer_collectionId_zIndex_key" ON "TraitLayer" ("collectionId", "zIndex");
CREATE INDEX        IF NOT EXISTS "TraitLayer_collectionId_zIndex_idx" ON "TraitLayer" ("collectionId", "zIndex");

CREATE TABLE IF NOT EXISTS "TraitValue" (
  "id"        TEXT NOT NULL,
  "layerId"   TEXT NOT NULL,
  "name"      TEXT NOT NULL,
  "imageUrl"  TEXT NOT NULL,
  "weight"    INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TraitValue_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TraitValue_layerId_name_key" ON "TraitValue" ("layerId", "name");
CREATE INDEX        IF NOT EXISTS "TraitValue_layerId_idx"      ON "TraitValue" ("layerId");

CREATE TABLE IF NOT EXISTS "GeneratedItem" (
  "id"           TEXT NOT NULL,
  "collectionId" TEXT NOT NULL,
  "index"        INTEGER NOT NULL,
  "traits"       JSONB NOT NULL,
  "rarityScore"  DOUBLE PRECISION NOT NULL,
  "rarityRank"   INTEGER NOT NULL,
  "imageUrl"     TEXT,
  "metadataUrl"  TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GeneratedItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GeneratedItem_collectionId_index_key"     ON "GeneratedItem" ("collectionId", "index");
CREATE INDEX        IF NOT EXISTS "GeneratedItem_collectionId_rarityRank_idx" ON "GeneratedItem" ("collectionId", "rarityRank");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TraitLayer_collectionId_fkey') THEN
    ALTER TABLE "TraitLayer" ADD CONSTRAINT "TraitLayer_collectionId_fkey"
      FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TraitValue_layerId_fkey') THEN
    ALTER TABLE "TraitValue" ADD CONSTRAINT "TraitValue_layerId_fkey"
      FOREIGN KEY ("layerId") REFERENCES "TraitLayer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'GeneratedItem_collectionId_fkey') THEN
    ALTER TABLE "GeneratedItem" ADD CONSTRAINT "GeneratedItem_collectionId_fkey"
      FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- A zero or negative weight can NEVER be selected. Carrying an unselectable
-- option silently is worse than refusing it at write time.
ALTER TABLE "TraitValue" DROP CONSTRAINT IF EXISTS "TraitValue_weight_positive_ck";
ALTER TABLE "TraitValue" ADD CONSTRAINT "TraitValue_weight_positive_ck" CHECK ("weight" > 0);

-- Index is 0-based; rank is 1-based (1 = rarest). Both are non-negative and a
-- rank of 0 would mean "rarer than the rarest".
ALTER TABLE "GeneratedItem" DROP CONSTRAINT IF EXISTS "GeneratedItem_ordinals_sane_ck";
ALTER TABLE "GeneratedItem" ADD CONSTRAINT "GeneratedItem_ordinals_sane_ck"
  CHECK ("index" >= 0 AND "rarityRank" >= 1 AND "rarityScore" >= 0);
