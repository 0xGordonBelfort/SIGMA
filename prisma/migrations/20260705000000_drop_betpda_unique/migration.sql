-- Drop the unique constraint on PredictionBet.betPda.
--
-- betPda is the parimutuel Position PDA, derived from (market, user, side) —
-- a user's SECOND bet on the same side of the same market legitimately
-- produces the same PDA, so a unique index makes the bets mirror route fail
-- (P2002) on any repeat same-side bet. Idempotency is carried by the unique
-- depositTxHash (one row per on-chain place_bet signature), not by betPda.
-- Keep a plain index for the claim mirror's per-position lookups.
--
-- ⚠️ NOT APPLIED YET — flagged for the orchestrator to run (db push / migrate
-- deploy is out of scope for this task's session).

DROP INDEX "PredictionBet_betPda_key";

CREATE INDEX "PredictionBet_betPda_idx" ON "PredictionBet"("betPda");
