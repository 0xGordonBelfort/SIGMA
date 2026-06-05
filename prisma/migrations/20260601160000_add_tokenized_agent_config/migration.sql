-- Tokenized Agent config + control state on TokenLaunch.
-- Only meaningful when "tokenizedAgent" = true. agentDepositAddress is a
-- real, unique Solana pubkey for RECEIVING funds; the pause/buyback%
-- state is authoritative; the fund-moving actions (buyback/burn/withdraw)
-- are non-executing seams (see src/lib/launchpad/agent.ts).

ALTER TABLE "TokenLaunch"
  ADD COLUMN "agentDepositAddress" TEXT,
  ADD COLUMN "agentPaused" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "agentBuybackPct" INTEGER NOT NULL DEFAULT 50,
  ADD COLUMN "agentReceivedLamports" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "agentBurnedRaw" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "agentLastRunAt" TIMESTAMP(3);

-- One deposit address per launch; multiple NULLs are allowed in Postgres.
CREATE UNIQUE INDEX "TokenLaunch_agentDepositAddress_key"
  ON "TokenLaunch"("agentDepositAddress");
