-- Quote-first 📣 Call flow: the caller's thesis, written in the call
-- composer BEFORE the call is recorded.
--
-- The Call button used to POST /api/callouts on click, so the timestamp,
-- the called-at market-cap baseline, the +100 reward and the 6h cooldown all
-- started with no chance to say anything. The composer now opens first and
-- the call is recorded on submit — createdAt therefore still marks the real
-- call moment. Nullable: legacy rows (and quote-less calls) keep NULL.

-- AlterTable
ALTER TABLE "Callout" ADD COLUMN     "quote" TEXT;
