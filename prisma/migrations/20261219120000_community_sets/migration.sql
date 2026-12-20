-- Community sets (additive; one transaction).
--   Set: moderation status, contributor, moderator, category, cover pin.
--        The 8 existing sets become APPROVED with no recorded contributor;
--        sets created from now on start PENDING.
--   Set names: the site-wide unique name becomes unique among approved sets
--        (ignoring case) plus unique per contributor, so people's pending
--        submissions can't block each other. No data changes.
--   PinOnSet.position: order within a set; existing sets ordered by pin title.
--   UserSet: "My Sets". Pre-filled with each user's sets where they own at
--        least one pin. Collection and wishlist records are not touched.
-- Rollback: prisma/rollback/20261219120000_community_sets.sql

BEGIN;

-- CreateEnum
CREATE TYPE "SetStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'NEEDS_REVISION', 'ARCHIVED');
CREATE TYPE "SetCategory" AS ENUM ('DISNEY_PARKS', 'DISNEY_RESORTS', 'HIDDEN_MICKEY', 'LIMITED_EDITION', 'OPEN_EDITION', 'MYSTERY', 'CHARACTER', 'MOVIE', 'HOLIDAY', 'EVENT_EXCLUSIVE', 'OTHER');

-- Existing sets are approved: add the column defaulting to APPROVED, then
-- switch the default for new sets to PENDING
ALTER TABLE "Set" ADD COLUMN "status" "SetStatus" NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "Set" ALTER COLUMN "status" SET DEFAULT 'PENDING';

ALTER TABLE "Set" ADD COLUMN "category" "SetCategory",
ADD COLUMN "coverPinId" TEXT,
ADD COLUMN "createdById" TEXT,
ADD COLUMN "moderatedAt" TIMESTAMP(3),
ADD COLUMN "moderatedById" TEXT,
ADD COLUMN "moderationNotes" TEXT;

-- Names: replace the site-wide unique index (existing names already
-- satisfy both new rules, so this can't fail on current data)
CREATE UNIQUE INDEX "Set_approved_name_key" ON "Set" (lower("name")) WHERE "status" = 'APPROVED';
CREATE UNIQUE INDEX "Set_createdById_name_key" ON "Set"("createdById", "name");
DROP INDEX "Set_name_key";

CREATE INDEX "Set_status_idx" ON "Set"("status");
CREATE INDEX "Set_createdById_idx" ON "Set"("createdById");
CREATE INDEX "Set_coverPinId_idx" ON "Set"("coverPinId");

ALTER TABLE "Set" ADD CONSTRAINT "Set_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Set" ADD CONSTRAINT "Set_moderatedById_fkey" FOREIGN KEY ("moderatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Set" ADD CONSTRAINT "Set_coverPinId_fkey" FOREIGN KEY ("coverPinId") REFERENCES "Pin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Order within a set: existing sets by pin title (1, 2, 3...)
ALTER TABLE "PinOnSet" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
UPDATE "PinOnSet" ps SET "position" = o.n
FROM (
  SELECT ps2."pinId", ps2."setId",
         row_number() OVER (PARTITION BY ps2."setId" ORDER BY p."title", p."id") AS n
  FROM "PinOnSet" ps2 JOIN "Pin" p ON p."id" = ps2."pinId"
) o
WHERE ps."pinId" = o."pinId" AND ps."setId" = o."setId";

-- My Sets
CREATE TABLE "UserSet" (
    "userId" TEXT NOT NULL,
    "setId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSet_pkey" PRIMARY KEY ("userId","setId")
);
CREATE INDEX "UserSet_setId_idx" ON "UserSet"("setId");
ALTER TABLE "UserSet" ADD CONSTRAINT "UserSet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserSet" ADD CONSTRAINT "UserSet_setId_fkey" FOREIGN KEY ("setId") REFERENCES "Set"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserSet" ENABLE ROW LEVEL SECURITY;

-- Pre-fill: every set where the user owns at least one (unmerged) pin.
-- Reads collection items only; writes nothing to them.
INSERT INTO "UserSet" ("userId", "setId")
SELECT DISTINCT ci."userId", ps."setId"
FROM "CollectionItem" ci
JOIN "PinOnSet" ps ON ps."pinId" = ci."pinId"
JOIN "Pin" p ON p."id" = ci."pinId"
WHERE ci."kind" = 'OWNED' AND p."duplicateOfId" IS NULL;

COMMIT;
