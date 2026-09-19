-- TokenTrade: (txHash) -> (txHash, eventIndex)
--
-- WHY. txHash alone was doing double duty as the replay-dedupe key AND the row
-- identity. Those are different things: one transaction can legitimately carry
-- TWO curve fills (a sniper bundle, an atomic buy-then-sell arb — lib.rs has no
-- once-per-tx guard), and the second TradeEvent collided with the first.
--
-- The collision did more than lose a row. handleTrade returns early on
-- `inserted.count === 0`, so it ALSO skipped that fill's raisedLamports and
-- circulatingRaw increments — and those two have no reconciliation path, unlike
-- virtualSol/TokenRaw which the aggregate sweep re-reads from chain. The
-- launch's market cap stayed permanently understated with nothing to repair it.
--
-- The sibling DexSwap leg already uses @@unique([txSig, eventIndex]).
--
-- SAFETY. Additive column with a DEFAULT so every existing row satisfies the
-- new key unchanged; the new unique index is created BEFORE the old one is
-- dropped, so the table is never without a dedupe guarantee. Dropping
-- TokenTrade_txHash_key is REQUIRED for the fix — while it stands, two fills in
-- one transaction still collide. No rows and no tables are deleted.

ALTER TABLE "TokenTrade" ADD COLUMN IF NOT EXISTS "eventIndex" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS "TokenTrade_txHash_eventIndex_key"
  ON "TokenTrade" ("txHash", "eventIndex");

DROP INDEX IF EXISTS "TokenTrade_txHash_key";
