-- Add optional structured attachment (e.g. shared PnL card) to direct messages
ALTER TABLE "DirectMessage" ADD COLUMN "attachment" JSONB;
