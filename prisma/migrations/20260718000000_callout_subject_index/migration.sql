-- Per-subject callout read: "who called this mint, newest first".
-- Backs GET /api/callouts?mint= (the expanded trade view's chart bubbles).
-- Callout.subjectId is a loose string (no FK to TokenLaunch), so without this
-- index a per-mint lookup is a sequential scan over every callout ever made.
CREATE INDEX "Callout_subjectKind_subjectId_createdAt_idx" ON "Callout"("subjectKind", "subjectId", "createdAt");
