-- Connected Apps: the Grok and Claude API keys — 2026-12-21.
-- Founder, 2026-12-21: the welcome tour's Connected Apps slide. A MAXX AI
-- member (admins only, until Max AI checkout ships) pastes a Grok or Claude
-- API key; the server checks it with the provider, encrypts it
-- (src/lib/connected-apps/keyCrypto.ts, `sgaik.v1.` envelope bound to the
-- row's userId and provider) and stores it here. The browser only ever sees
-- the last four characters.
--
-- ⚠️ NOT YET APPLIED. Needs the founder's explicit yes before it runs against
-- any database. NEVER via `prisma db push`.
--
-- Lifted VERBATIM from `prisma migrate diff --from-schema-datamodel <HEAD copy>
-- --to-schema-datamodel prisma/schema.prisma --script` (datamodel → datamodel,
-- no database was opened). The diff wanted nothing destructive: it drops
-- nothing and alters no existing table, column or enum, so nothing had to be
-- removed. "User" is referenced as the foreign key's target and is otherwise
-- untouched (the schema's new back-relation field, User.aiProviderKeys, is
-- Prisma-side only and emits no SQL).
-- Added by hand after the generated part, both on the NEW table only:
--   • the CHECK holding "provider" to 'grok' | 'claude' (the schema cannot
--     declare it; the baseline snapshot does not cover it);
--   • row-level security ON, with NO policies. See ROW-LEVEL SECURITY below.
-- And one setting before it all: SET LOCAL lock_timeout = '3s'. See LOCKS.
--
-- Additive only (founder rule, 2026-10-16). Contents: 1 table, 1 unique index
-- (plus the primary key's), 1 foreign key, 1 CHECK, row-level security on the
-- new table. Nothing else. Nothing existing is altered, dropped, truncated or
-- deleted. Re-running this file fails on the CREATE TABLE and rolls back — by
-- design.
--
-- Apply (only on the founder's yes):
--   npx prisma db execute --file prisma/sql/2026-12-21-ai-provider-keys.sql --schema prisma/schema.prisma
--
-- Read back afterwards (all read-only):
--   a. Owner and row-level security (one row):
--        SELECT pg_get_userbyid(relowner) AS owner, relrowsecurity AS rls,
--               relforcerowsecurity AS rls_forced, relacl
--          FROM pg_class WHERE oid = 'public."AiProviderKey"'::regclass;
--      owner is the app's role (the owner of "User"); rls true; rls_forced
--      false.
--   b. The constraints (three rows on PostgreSQL 17; a later major also lists
--      each NOT NULL):
--        SELECT conname, contype, pg_get_constraintdef(oid) AS def
--          FROM pg_constraint
--         WHERE conrelid = 'public."AiProviderKey"'::regclass
--         ORDER BY conname;
--          AiProviderKey_pkey           | p | PRIMARY KEY (id)
--          AiProviderKey_provider_check | c | CHECK ((provider = ANY (ARRAY['grok'::text, 'claude'::text])))
--          AiProviderKey_userId_fkey    | f | FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE
--   c. The indexes (two rows: the primary key's, and the unique one on
--      "userId", provider):
--        SELECT indexname, indexdef FROM pg_indexes
--         WHERE schemaname = 'public' AND tablename = 'AiProviderKey';
--   d. No policies (zero rows):
--        SELECT policyname FROM pg_policies
--         WHERE schemaname = 'public' AND tablename = 'AiProviderKey';
-- Insert no test row.
--
-- AFTER IT IS APPLIED to a database, say so at the top of this file and in the
-- banner above `model AiProviderKey` in prisma/schema.prisma.
--
-- ── WHAT A ROW IS ───────────────────────────────────────────────────────────
-- One per (account, provider). Saving again replaces the key in place (an
-- upsert on the unique key: encryptedKey, keyHint, validatedAt, revokedAt
-- back to NULL). Removing it is a soft revoke: revokedAt stamped and
-- encryptedKey set to ''. The app never deletes a row; deleting the ACCOUNT
-- deletes its rows (ON DELETE CASCADE, as for XAccount).
--   provider      'grok' | 'claude' (the CHECK).
--   encryptedKey  AES-256-GCM envelope `sgaik.v1.<iv>.<tag>.<ciphertext>`
--                 under AI_KEY_ENCRYPTION_KEY, with the row's userId and
--                 provider as associated data, so a value copied to another
--                 row does not decrypt; '' once revoked.
--   keyHint       the key's last four characters.
--   validatedAt   when the provider last accepted the key.
--
-- WHO WRITES IT: POST / DELETE /api/me/ai-keys/[provider]
-- (src/lib/connected-apps/store.ts). WHO READS IT: GET /api/me/connected-apps,
-- which selects provider and keyHint only, never encryptedKey.
-- ON A DATABASE WITHOUT THE TABLE: store.ts probes with pgTableExistsStrict;
-- a save answers 503 NOT_MIGRATED, a removal answers ok (nothing can be
-- stored), and for an account MAXX AI unlocks the slide reads storage
-- "not_migrated". Nothing else changes.
--
-- ── ROW-LEVEL SECURITY ──────────────────────────────────────────────────────
-- ENABLE, not FORCE, and no policy. The app's own role owns the table and is
-- not subject to it, so the app reads and writes as it does any table.
-- Every other role that is not a superuser or BYPASSRLS reads no rows and is
-- refused every write: the hosted data API's roles (anon, authenticated) get
-- nothing even if a grant ever reaches this table.
-- NOTE: this is the first table in the schema with row-level security on
-- (2026-12-07-perps-fill-ledger.sql records, from the live catalog, that no
-- table had it on and that the schema's default privileges give preview_app
-- read and write on every new table). preview_app is therefore refused here:
-- a deployment connecting as preview_app sees every key as not connected,
-- and a save there fails (500 SERVER_ERROR) after the provider has accepted
-- the key. That is deliberate for a table of credentials; turning it off
-- later would itself be an ALTER of an existing table, so decide before
-- applying.
--
-- ── LOCKS ───────────────────────────────────────────────────────────────────
-- The foreign key's ALTER needs a lock on "User" that waits for every write to
-- "User" still open, and while it waits every NEW write to "User" waits behind
-- it. lock_timeout makes it give up after three seconds instead: the
-- transaction then rolls back, nothing has been made, and the file can be run
-- again at a quieter moment.
--
-- Column, key and index names follow Prisma's generator exactly (schema.prisma
-- model AiProviderKey). Timestamps are TIMESTAMP(3) to match Prisma's DateTime.

BEGIN;

SET LOCAL lock_timeout = '3s';

-- CreateTable
CREATE TABLE "AiProviderKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "encryptedKey" TEXT NOT NULL,
    "keyHint" TEXT NOT NULL,
    "validatedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiProviderKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AiProviderKey_userId_provider_key" ON "AiProviderKey"("userId", "provider");

-- AddForeignKey
ALTER TABLE "AiProviderKey" ADD CONSTRAINT "AiProviderKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Added by hand: the provider CHECK (see the header).
ALTER TABLE "AiProviderKey" ADD CONSTRAINT "AiProviderKey_provider_check" CHECK ("provider" IN ('grok', 'claude'));

-- Added by hand: row-level security on, no policies (see the header).
ALTER TABLE "AiProviderKey" ENABLE ROW LEVEL SECURITY;

COMMIT;
