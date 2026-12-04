-- Pin / CollectionItem split, step 1 of 2 (expand).
-- Only adds tables and columns and copies data; the previous app version
-- keeps working against this schema. Step 2 (prisma/pending/split_contract.sql)
-- removes the old columns once the new code is live.

-- pgvector, in Supabase's "extensions" schema (on the connection's search_path)
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- CreateEnum
CREATE TYPE "CollectionItemKind" AS ENUM ('OWNED', 'WISHLIST');
CREATE TYPE "ItemCondition" AS ENUM ('NEW', 'EXCELLENT', 'GOOD', 'FAIR', 'POOR');
CREATE TYPE "ReportReason" AS ENUM ('DUPLICATE', 'WRONG_INFO', 'INAPPROPRIATE', 'SPAM', 'OTHER');
CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- AlterTable: new nullable columns
ALTER TABLE "Photo" ADD COLUMN "uploadedById" TEXT;
ALTER TABLE "Pin" ADD COLUMN "duplicateOfId" TEXT;
ALTER TABLE "TradeListing" ADD COLUMN "collectionItemId" TEXT;
-- The new code no longer writes these; they are dropped in step 2
ALTER TABLE "TradeListing" ALTER COLUMN "pinId" DROP NOT NULL;
ALTER TABLE "TradeListing" ALTER COLUMN "userId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "CollectionItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pinId" TEXT NOT NULL,
    "kind" "CollectionItemKind" NOT NULL DEFAULT 'OWNED',
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "condition" "ItemCondition",
    "notes" TEXT,
    "photoUrl" TEXT,
    "source" TEXT,
    "location" TEXT,
    "acquiredAt" TIMESTAMP(3),
    "pricePaid" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CollectionItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PinFingerprint" (
    "id" TEXT NOT NULL,
    "pinId" TEXT NOT NULL,
    "photoId" TEXT,
    "model" TEXT NOT NULL,
    "embedding" vector(512) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PinFingerprint_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Report" (
    "id" TEXT NOT NULL,
    "pinId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reason" "ReportReason" NOT NULL,
    "details" TEXT,
    "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CollectionItem_pinId_idx" ON "CollectionItem"("pinId");
CREATE UNIQUE INDEX "CollectionItem_userId_pinId_kind_key" ON "CollectionItem"("userId", "pinId", "kind");
CREATE INDEX "PinFingerprint_pinId_idx" ON "PinFingerprint"("pinId");
CREATE INDEX "Report_status_idx" ON "Report"("status");
CREATE UNIQUE INDEX "Report_pinId_reporterId_key" ON "Report"("pinId", "reporterId");
CREATE INDEX "Pin_duplicateOfId_idx" ON "Pin"("duplicateOfId");
CREATE INDEX "TradeListing_collectionItemId_idx" ON "TradeListing"("collectionItemId");

-- AddForeignKey
ALTER TABLE "Pin" ADD CONSTRAINT "Pin_duplicateOfId_fkey" FOREIGN KEY ("duplicateOfId") REFERENCES "Pin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TradeListing" ADD CONSTRAINT "TradeListing_collectionItemId_fkey" FOREIGN KEY ("collectionItemId") REFERENCES "CollectionItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CollectionItem" ADD CONSTRAINT "CollectionItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CollectionItem" ADD CONSTRAINT "CollectionItem_pinId_fkey" FOREIGN KEY ("pinId") REFERENCES "Pin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PinFingerprint" ADD CONSTRAINT "PinFingerprint_pinId_fkey" FOREIGN KEY ("pinId") REFERENCES "Pin"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PinFingerprint" ADD CONSTRAINT "PinFingerprint_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Report" ADD CONSTRAINT "Report_pinId_fkey" FOREIGN KEY ("pinId") REFERENCES "Pin"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Report" ADD CONSTRAINT "Report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Report" ADD CONSTRAINT "Report_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Keep the new tables out of Supabase's Data API (see 20261203120000_enable_rls)
ALTER TABLE "CollectionItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PinFingerprint" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Report" ENABLE ROW LEVEL SECURITY;

-- Copy data. Every statement is safe to run more than once.
-- 1. Each existing pin becomes its creator's collection item, with any acquisition details.
INSERT INTO "CollectionItem" ("id", "userId", "pinId", "kind", "source", "location", "acquiredAt", "pricePaid", "notes", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, p."createdById", p."id", 'OWNED',
       a."source", a."location", a."date", a."pricePaid", a."notes", p."createdAt", now()
FROM "Pin" p
LEFT JOIN "Acquisition" a ON a."id" = p."acquisitionId"
ON CONFLICT ("userId", "pinId", "kind") DO NOTHING;

-- 2. Photos record who uploaded them (the pin's creator, before this change).
UPDATE "Photo" ph SET "uploadedById" = p."createdById"
FROM "Pin" p
WHERE p."id" = ph."pinId" AND ph."uploadedById" IS NULL;

-- 3. Trade listings point at the lister's collection item, created if missing.
INSERT INTO "CollectionItem" ("id", "userId", "pinId", "kind", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, t."userId", t."pinId", 'OWNED', now(), now()
FROM (SELECT DISTINCT "userId", "pinId" FROM "TradeListing"
      WHERE "collectionItemId" IS NULL AND "userId" IS NOT NULL AND "pinId" IS NOT NULL) t
ON CONFLICT ("userId", "pinId", "kind") DO NOTHING;

UPDATE "TradeListing" t SET "collectionItemId" = ci."id"
FROM "CollectionItem" ci
WHERE ci."userId" = t."userId" AND ci."pinId" = t."pinId" AND ci."kind" = 'OWNED'
  AND t."collectionItemId" IS NULL;
