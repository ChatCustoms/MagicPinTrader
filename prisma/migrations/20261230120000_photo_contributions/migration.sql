-- Photo contributions (Add many, "Contribute this photo to the catalog"):
-- a collector's photo offered for an approved pin's gallery waits here
-- until a moderator approves it, which creates the normal Photo row.
-- Adds one table and one enum; changes no existing table or row.
-- Rollback: prisma/rollback/20261230120000_photo_contributions.sql
BEGIN;

-- CreateEnum
CREATE TYPE "PhotoContributionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "PhotoContribution" (
    "id" TEXT NOT NULL,
    "pinId" TEXT NOT NULL,
    "contributorId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "model" TEXT,
    "embedding" vector(512),
    "status" "PhotoContributionStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "photoId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhotoContribution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PhotoContribution_url_key" ON "PhotoContribution"("url");

-- CreateIndex
CREATE UNIQUE INDEX "PhotoContribution_photoId_key" ON "PhotoContribution"("photoId");

-- CreateIndex
CREATE INDEX "PhotoContribution_status_createdAt_idx" ON "PhotoContribution"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PhotoContribution_pinId_status_idx" ON "PhotoContribution"("pinId", "status");

-- CreateIndex
CREATE INDEX "PhotoContribution_contributorId_idx" ON "PhotoContribution"("contributorId");

-- AddForeignKey
ALTER TABLE "PhotoContribution" ADD CONSTRAINT "PhotoContribution_pinId_fkey" FOREIGN KEY ("pinId") REFERENCES "Pin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhotoContribution" ADD CONSTRAINT "PhotoContribution_contributorId_fkey" FOREIGN KEY ("contributorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhotoContribution" ADD CONSTRAINT "PhotoContribution_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhotoContribution" ADD CONSTRAINT "PhotoContribution_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "Photo"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Supabase exposes public tables through its Data API: block that, as
-- for every other table (the app connects as the owner, which bypasses RLS)
ALTER TABLE "PhotoContribution" ENABLE ROW LEVEL SECURITY;

COMMIT;
