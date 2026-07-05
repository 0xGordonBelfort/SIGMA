-- SpeakRequest / CoHostInvite lifecycle fix: status used to be part of each
-- table's unique key, so the SECOND raise→cancel cycle (or a repeat
-- invite→decline) collided with the first cycle's terminal row and blew up
-- with Prisma P2002. New design: ONE row per identity — status mutates in
-- place, the create endpoints upsert back to PENDING with a fresh createdAt.
-- (Applied to the shared dev DB via `prisma db push` after a keep-newest
-- dedupe; the SpeakRequest dedupe below has since been hardened to rank
-- PROMOTED rows first — see its comment. This file is for fresh
-- environments provisioned with `prisma migrate deploy`.)

-- DropIndex — the old status-including uniques
DROP INDEX IF EXISTS "SpeakRequest_streamId_userId_kind_status_key";
DROP INDEX IF EXISTS "CoHostInvite_streamId_invitedUserId_status_key";

-- Dedupe SpeakRequest — one row per new identity key, but rank PROMOTED
-- above everything else regardless of age: a kind=SPEAK status=PROMOTED row
-- is the durable private-space ACCESS grant (see token/route.ts), so a
-- keep-newest-only dedupe would silently revoke access for anyone whose
-- grant predates a later canceled/dismissed re-request. Rank: PROMOTED
-- first, then newest createdAt, tie-break id.
DELETE FROM "SpeakRequest" sr
USING "SpeakRequest" keeper
WHERE keeper."streamId" = sr."streamId"
  AND keeper."userId"   = sr."userId"
  AND keeper."kind"     = sr."kind"
  AND keeper."id"      <> sr."id"
  AND (
    (keeper."status" = 'PROMOTED') > (sr."status" = 'PROMOTED')
    OR (
      (keeper."status" = 'PROMOTED') = (sr."status" = 'PROMOTED')
      AND (keeper."createdAt" > sr."createdAt"
           OR (keeper."createdAt" = sr."createdAt" AND keeper."id" > sr."id"))
    )
  );

-- Dedupe CoHostInvite — keep-newest is safe here: an accepted invite's
-- durable effect lives in StreamHost, so no invite row doubles as a grant.
DELETE FROM "CoHostInvite" ci
USING "CoHostInvite" newer
WHERE newer."streamId"      = ci."streamId"
  AND newer."invitedUserId" = ci."invitedUserId"
  AND (newer."createdAt" > ci."createdAt"
       OR (newer."createdAt" = ci."createdAt" AND newer."id" > ci."id"));

-- CreateIndex — one row per identity, status no longer part of the key
CREATE UNIQUE INDEX "SpeakRequest_streamId_userId_kind_key" ON "SpeakRequest"("streamId", "userId", "kind");
CREATE UNIQUE INDEX "CoHostInvite_streamId_invitedUserId_key" ON "CoHostInvite"("streamId", "invitedUserId");
