-- Cue-card ♥ ledger — the locked-grammar cards' heart economy.
--
-- Hearts were localStorage-only, so counts reverted on reload across every
-- cue surface (Terminal grids, timeline cards, dock modules, communities).
-- One row per heart, keyed by a loose `subjectId` (a mint, a market id, a
-- space id — the cue cards' own id space, no FK), which is why the read
-- index is on subjectId rather than a relation.
--
-- The app-standard 1h-per-subject cooldown is enforced server-side off this
-- table (POST /api/cue-hearts → 429 + remainingMs), so the localStorage
-- stamp is now a fast path, not the source of truth.

-- CreateTable
CREATE TABLE "CueHeart" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CueHeart_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- Batch hydrate: total hearts per subject for a page of cards.
CREATE INDEX "CueHeart_subjectId_idx" ON "CueHeart"("subjectId");

-- CreateIndex
-- Cooldown check: this caller's most recent heart on this subject.
CREATE INDEX "CueHeart_userId_subjectId_createdAt_idx" ON "CueHeart"("userId", "subjectId", "createdAt");

-- AddForeignKey
ALTER TABLE "CueHeart" ADD CONSTRAINT "CueHeart_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
