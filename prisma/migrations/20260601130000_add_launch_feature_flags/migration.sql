-- Creator feature toggles captured at launch creation from the Create
-- New Coin cue cards. Each gates a downstream mechanic built separately.
-- All default false so existing rows + non-opted launches stay off.
ALTER TABLE "TokenLaunch" ADD COLUMN "tokenizedAgent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TokenLaunch" ADD COLUMN "cashback" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TokenLaunch" ADD COLUMN "pairUsdc" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TokenLaunch" ADD COLUMN "bigRedButton" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TokenLaunch" ADD COLUMN "goldenHour" BOOLEAN NOT NULL DEFAULT false;
